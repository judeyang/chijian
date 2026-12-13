import { DurableObject } from 'cloudflare:workers';
import {
  applyDocumentOps,
  createEmptyDocument,
  sanitizeDocument,
  type DocumentOp,
} from '../src/core/documentOps';
import { inspectFloorPlan } from '../src/core/inspect';
import type { FloorPlanDocument } from '../src/types/floorplan';

interface SqlCursor<T = Record<string, unknown>> {
  toArray(): T[];
}

interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursor<T>;
}

interface DurableObjectStateLike {
  storage: {
    sql: SqlStorageLike;
  };
  blockConcurrencyWhile<T>(cb: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
}

interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  ROOMS: DurableObjectNamespaceLike;
}

interface RoomRow {
  room_id: string;
  token: string;
  version: number;
  doc_json: string;
  updated_at: number;
}

declare const WebSocketPair: {
  new (): { 0: WebSocket; 1: WebSocket };
};

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function errorResponse(message: string, status: number): Response {
  return jsonResponse({ error: message }, status);
}

function withCors(res: Response): Response {
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function extractToken(request: Request, url: URL): string {
  const auth = request.headers.get('Authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return (url.searchParams.get('token') ?? '').trim();
}

function randomRoomId(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function randomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class FloorPlanRoom extends DurableObject<Env> {
  declare protected ctx: DurableObjectStateLike;

  constructor(ctx: DurableObjectStateLike, env: Env) {
    super(ctx as never, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          room_id TEXT NOT NULL,
          token TEXT NOT NULL,
          version INTEGER NOT NULL,
          doc_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    });
  }

  private loadRow(): RoomRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoomRow>(
        'SELECT room_id, token, version, doc_json, updated_at FROM room_state WHERE id = 1',
      )
      .toArray();
    return rows[0] ?? null;
  }

  private saveRow(
    roomId: string,
    token: string,
    version: number,
    doc: FloorPlanDocument,
    updatedAt = Date.now(),
  ): void {
    this.ctx.storage.sql.exec(
      `
        INSERT INTO room_state (id, room_id, token, version, doc_json, updated_at)
        VALUES (1, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          room_id = excluded.room_id,
          token = excluded.token,
          version = excluded.version,
          doc_json = excluded.doc_json,
          updated_at = excluded.updated_at
      `,
      roomId,
      token,
      version,
      JSON.stringify(doc),
      updatedAt,
    );
  }

  private broadcast(payload: unknown, excludeWs?: WebSocket): void {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) continue;
      try {
        ws.send(text);
      } catch {
        // Ignore stale sockets; close handler cleans them up
      }
    }
  }

  private requireAuth(
    request: Request,
    url: URL,
  ): { row: RoomRow } | { error: Response } {
    const row = this.loadRow();
    if (!row) {
      return { error: errorResponse('房间不存在或尚未初始化', 404) };
    }
    const provided = extractToken(request, url);
    if (!provided || provided !== row.token) {
      return { error: errorResponse('房间口令 (token) 无效', 401) };
    }
    return { row };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'POST' && path === '/init') {
      const existing = this.loadRow();
      if (existing) {
        return errorResponse('房间已存在', 409);
      }
      const body = (await request.json().catch(() => ({}))) as {
        roomId?: string;
        token?: string;
        doc?: unknown;
      };
      const roomId = body.roomId?.trim() || randomRoomId();
      const token = body.token?.trim() || randomToken();
      const doc = body.doc ? sanitizeDocument(body.doc) : createEmptyDocument('cm');
      const now = Date.now();
      this.saveRow(roomId, token, 1, doc, now);
      return jsonResponse({
        roomId,
        token,
        version: 1,
        updatedAt: now,
        doc,
      });
    }

    const auth = this.requireAuth(request, url);
    if ('error' in auth) return auth.error;
    const { row } = auth;

    if (request.method === 'GET' && path === '/ws') {
      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return errorResponse('Expected Upgrade: websocket', 426);
      }
      const clientId = (url.searchParams.get('clientId') ?? 'browser').slice(0, 48);
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server, [clientId]);

      const connectedClients = this.ctx.getWebSockets().length;
      const doc = JSON.parse(row.doc_json) as FloorPlanDocument;
      server.send(
        JSON.stringify({
          type: 'sync',
          roomId: row.room_id,
          version: row.version,
          updatedAt: row.updated_at,
          connectedClients,
          doc,
        }),
      );
      this.broadcast(
        {
          type: 'presence',
          roomId: row.room_id,
          connectedClients,
        },
        server,
      );

      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'GET' && path === '/state') {
      const doc = JSON.parse(row.doc_json) as FloorPlanDocument;
      return jsonResponse({
        roomId: row.room_id,
        version: row.version,
        updatedAt: row.updated_at,
        connectedClients: this.ctx.getWebSockets().length,
        doc,
      });
    }

    if (request.method === 'PUT' && path === '/state') {
      let body: { doc?: unknown; source?: string; clientId?: string };
      try {
        body = (await request.json()) as { doc?: unknown; source?: string; clientId?: string };
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }
      let nextDoc: FloorPlanDocument;
      try {
        nextDoc = sanitizeDocument(body.doc);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : '文档格式无效', 400);
      }
      const nextVersion = row.version + 1;
      const now = Date.now();
      this.saveRow(row.room_id, row.token, nextVersion, nextDoc, now);
      this.broadcast({
        type: 'doc_update',
        roomId: row.room_id,
        version: nextVersion,
        updatedAt: now,
        source: body.source ?? 'api',
        clientId: body.clientId ?? null,
        doc: nextDoc,
      });
      return jsonResponse({
        roomId: row.room_id,
        version: nextVersion,
        updatedAt: now,
        doc: nextDoc,
      });
    }

    if (request.method === 'POST' && path === '/ops') {
      let body: {
        ops?: DocumentOp[];
        source?: string;
        clientId?: string;
        includeReport?: boolean;
        minPassageMm?: number;
      };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }
      if (!Array.isArray(body.ops) || body.ops.length === 0) {
        return errorResponse('ops 必须是非空操作数组', 400);
      }

      const currentDoc = JSON.parse(row.doc_json) as FloorPlanDocument;
      let applied: { doc: FloorPlanDocument; results: Array<Record<string, unknown>> };
      try {
        applied = applyDocumentOps(currentDoc, body.ops);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : '执行画图指令失败', 400);
      }

      const nextVersion = row.version + 1;
      const now = Date.now();
      this.saveRow(row.room_id, row.token, nextVersion, applied.doc, now);

      this.broadcast({
        type: 'doc_update',
        roomId: row.room_id,
        version: nextVersion,
        updatedAt: now,
        source: body.source ?? 'cli',
        clientId: body.clientId ?? null,
        doc: applied.doc,
      });

      return jsonResponse({
        roomId: row.room_id,
        version: nextVersion,
        updatedAt: now,
        connectedClients: this.ctx.getWebSockets().length,
        results: applied.results,
        doc: applied.doc,
        report: body.includeReport
          ? inspectFloorPlan(applied.doc, { minPassageMm: body.minPassageMm })
          : undefined,
      });
    }

    return errorResponse('Not Found', 404);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(message) as Record<string, unknown>;
    } catch {
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON frame' }));
      return;
    }

    if (payload.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }

    if (payload.type === 'push_doc') {
      const row = this.loadRow();
      if (!row) return;
      let nextDoc: FloorPlanDocument;
      try {
        nextDoc = sanitizeDocument(payload.doc);
      } catch (err) {
        ws.send(
          JSON.stringify({
            type: 'error',
            message: err instanceof Error ? err.message : 'Invalid document',
          }),
        );
        return;
      }
      const nextVersion = row.version + 1;
      const now = Date.now();
      this.saveRow(row.room_id, row.token, nextVersion, nextDoc, now);
      this.broadcast(
        {
          type: 'doc_update',
          roomId: row.room_id,
          version: nextVersion,
          updatedAt: now,
          source: 'browser',
          clientId: typeof payload.clientId === 'string' ? payload.clientId : null,
          doc: nextDoc,
        },
        ws,
      );
      ws.send(
        JSON.stringify({
          type: 'ack',
          roomId: row.room_id,
          version: nextVersion,
          updatedAt: now,
        }),
      );
    }
  }

  async webSocketClose(): Promise<void> {
    const row = this.loadRow();
    if (!row) return;
    this.broadcast({
      type: 'presence',
      roomId: row.room_id,
      connectedClients: this.ctx.getWebSockets().length,
    });
  }

  async webSocketError(): Promise<void> {
    const row = this.loadRow();
    if (!row) return;
    this.broadcast({
      type: 'presence',
      roomId: row.room_id,
      connectedClients: this.ctx.getWebSockets().length,
    });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (request.method === 'POST' && url.pathname === '/api/rooms') {
        const body = (await request.json().catch(() => ({}))) as { doc?: unknown };
        const roomId = randomRoomId();
        const token = randomToken();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
        const res = await stub.fetch('https://room.internal/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, token, doc: body.doc }),
        });
        return withCors(res);
      }

      const roomMatch = url.pathname.match(
        /^\/api\/rooms\/([a-zA-Z0-9_-]{3,48})(\/ops|\/ws)?$/,
      );
      if (roomMatch) {
        const roomId = roomMatch[1].toLowerCase();
        const suffix = roomMatch[2] ?? '';
        const internalPath = suffix || '/state';
        const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));

        const forwardUrl = new URL(`https://room.internal${internalPath}`);
        forwardUrl.search = url.search;

        const forwardedRequest = new Request(forwardUrl.toString(), request);
        const res = await stub.fetch(forwardedRequest);
        return withCors(res);
      }

      return errorResponse('API endpoint not found', 404);
    }

    return env.ASSETS.fetch(request);
  },
};
