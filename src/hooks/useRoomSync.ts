import { useCallback, useEffect, useRef, useState } from 'react';
import { parseRoomConnectionInput, type RoomCredentials } from '../core/roomLink';
import type { FloorPlanDocument } from '../types/floorplan';

export { parseRoomConnectionInput, type RoomCredentials };

export type RoomSyncStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

interface UseRoomSyncOptions {
  onRemoteDoc: (doc: FloorPlanDocument, meta: { isInitialSync: boolean; source?: string }) => void;
}

const SESSION_KEY = 'chijian_remote_room_v1';

function makeClientId(): string {
  return `web-${Math.random().toString(36).slice(2, 10)}`;
}

function loadInitialCredentials(): RoomCredentials | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const qRoom = params.get('room')?.trim();
    const qToken = params.get('token')?.trim();
    if (qRoom && qToken) {
      return { roomId: qRoom.toLowerCase(), token: qToken };
    }
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RoomCredentials>;
      if (parsed.roomId && parsed.token) {
        return { roomId: parsed.roomId.toLowerCase(), token: parsed.token };
      }
    }
  } catch {
    // Ignore storage/URL parsing errors
  }
  return null;
}

function syncUrlAndSession(creds: RoomCredentials | null): void {
  try {
    const url = new URL(window.location.href);
    if (creds) {
      url.searchParams.set('room', creds.roomId);
      url.searchParams.set('token', creds.token);
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(creds));
    } else {
      url.searchParams.delete('room');
      url.searchParams.delete('token');
      window.sessionStorage.removeItem(SESSION_KEY);
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history/storage errors
  }
}

export function useRoomSync({ onRemoteDoc }: UseRoomSyncOptions) {
  const [credentials, setCredentials] = useState<RoomCredentials | null>(loadInitialCredentials);
  const [status, setStatus] = useState<RoomSyncStatus>(() =>
    loadInitialCredentials() ? 'connecting' : 'disconnected',
  );
  const [connectedClients, setConnectedClients] = useState(0);
  const [version, setVersion] = useState(0);
  const [lastRemoteUpdateAt, setLastRemoteUpdateAt] = useState<number | null>(null);
  const [lastRemoteSource, setLastRemoteSource] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clientIdRef = useRef<string>(makeClientId());
  const wsRef = useRef<WebSocket | null>(null);
  const onRemoteDocRef = useRef(onRemoteDoc);
  onRemoteDocRef.current = onRemoteDoc;

  const lastSyncedJsonRef = useRef<string | null>(null);
  const pushTimerRef = useRef<number | null>(null);
  const justCreatedRoomRef = useRef<string | null>(null);

  useEffect(() => {
    if (!credentials) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStatus('disconnected');
      setConnectedClients(0);
      setVersion(0);
      return;
    }

    syncUrlAndSession(credentials);

    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      setErrorMessage(null);

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${window.location.host}/api/rooms/${encodeURIComponent(
        credentials.roomId,
      )}/ws?token=${encodeURIComponent(credentials.token)}&clientId=${encodeURIComponent(
        clientIdRef.current,
      )}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setStatus('connected');
        setErrorMessage(null);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (disposed || typeof event.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'presence') {
          if (typeof msg.connectedClients === 'number') {
            setConnectedClients(msg.connectedClients);
          }
          return;
        }

        if (msg.type === 'ack') {
          if (typeof msg.version === 'number') setVersion(msg.version);
          return;
        }

        if (msg.type === 'sync' && msg.doc) {
          const remoteDoc = msg.doc as FloorPlanDocument;
          const remoteJson = JSON.stringify(remoteDoc);
          if (typeof msg.version === 'number') setVersion(msg.version);
          if (typeof msg.connectedClients === 'number') {
            setConnectedClients(msg.connectedClients);
          }
          lastSyncedJsonRef.current = remoteJson;
          const skipInitialOverwrite = justCreatedRoomRef.current === credentials.roomId;
          justCreatedRoomRef.current = null;
          if (!skipInitialOverwrite) {
            onRemoteDocRef.current(remoteDoc, { isInitialSync: true, source: 'sync' });
          }
          return;
        }

        if (msg.type === 'doc_update' && msg.doc) {
          if (msg.clientId === clientIdRef.current) return;
          const remoteDoc = msg.doc as FloorPlanDocument;
          const remoteJson = JSON.stringify(remoteDoc);
          if (typeof msg.version === 'number') setVersion(msg.version);
          if (remoteJson === lastSyncedJsonRef.current) return;
          lastSyncedJsonRef.current = remoteJson;
          setLastRemoteUpdateAt(Date.now());
          setLastRemoteSource(typeof msg.source === 'string' ? msg.source : 'remote');
          onRemoteDocRef.current(remoteDoc, {
            isInitialSync: false,
            source: typeof msg.source === 'string' ? msg.source : 'remote',
          });
        }
      };

      ws.onerror = () => {
        // Handled by onclose retry
      };

      ws.onclose = (ev) => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (disposed) return;

        // 1008 or 4401 custom unauthorized close
        if (ev.code === 1008) {
          setStatus('error');
          setErrorMessage('房间口令无效或房间不存在');
          return;
        }

        attempt += 1;
        setStatus('reconnecting');
        const delay = Math.min(10_000, 1000 * Math.pow(1.6, Math.min(attempt - 1, 5)));
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [credentials]);

  const createRoom = useCallback(async (initialDoc: FloorPlanDocument): Promise<boolean> => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: initialDoc }),
      });
      const data = (await res.json()) as {
        roomId?: string;
        token?: string;
        doc?: FloorPlanDocument;
        error?: string;
      };
      if (!res.ok || !data.roomId || !data.token) {
        setErrorMessage(data.error ?? `创建房间失败 (${res.status})`);
        setStatus('error');
        return false;
      }
      lastSyncedJsonRef.current = JSON.stringify(data.doc ?? initialDoc);
      justCreatedRoomRef.current = data.roomId;
      setCredentials({ roomId: data.roomId, token: data.token });
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '网络错误，无法连接同步服务');
      setStatus('error');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const connectRoom = useCallback(
    async (rawInput: string, explicitToken?: string): Promise<boolean> => {
      const parsed = parseRoomConnectionInput(rawInput, explicitToken);
      if (!parsed) {
        setErrorMessage('请输入有效的协作链接，或房间号与口令');
        return false;
      }
      setBusy(true);
      setErrorMessage(null);
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(parsed.roomId)}?token=${encodeURIComponent(
            parsed.token,
          )}`,
        );
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          doc?: FloorPlanDocument;
        };
        if (!res.ok) {
          setErrorMessage(data.error ?? `无法加入房间 (${res.status})`);
          setStatus('error');
          return false;
        }
        justCreatedRoomRef.current = null;
        if (data.doc) {
          lastSyncedJsonRef.current = JSON.stringify(data.doc);
          onRemoteDocRef.current(data.doc, { isInitialSync: true, source: 'join' });
        }
        setCredentials(parsed);
        return true;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '网络错误，无法加入房间');
        setStatus('error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const disconnect = useCallback(() => {
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    syncUrlAndSession(null);
    lastSyncedJsonRef.current = null;
    justCreatedRoomRef.current = null;
    setCredentials(null);
    setErrorMessage(null);
    setStatus('disconnected');
  }, []);

  const pushLocalDoc = useCallback(
    (doc: FloorPlanDocument) => {
      if (!credentials) return;
      const serialized = JSON.stringify(doc);
      if (serialized === lastSyncedJsonRef.current) return;

      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
      }

      pushTimerRef.current = window.setTimeout(() => {
        pushTimerRef.current = null;
        if (serialized === lastSyncedJsonRef.current) return;
        lastSyncedJsonRef.current = serialized;

        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'push_doc',
              clientId: clientIdRef.current,
              doc,
            }),
          );
          return;
        }

        // Fallback to HTTP PUT if socket is reconnecting
        void fetch(`/api/rooms/${encodeURIComponent(credentials.roomId)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credentials.token}`,
          },
          body: JSON.stringify({
            doc,
            source: 'browser',
            clientId: clientIdRef.current,
          }),
        });
      }, 240);
    },
    [credentials],
  );

  const shareUrl = credentials
    ? `${window.location.origin}/?room=${encodeURIComponent(
        credentials.roomId,
      )}&token=${encodeURIComponent(credentials.token)}`
    : null;

  const cliCommand = shareUrl ? `npx -y chijian-cli connect "${shareUrl}"` : null;

  return {
    credentials,
    status,
    connectedClients,
    version,
    lastRemoteUpdateAt,
    lastRemoteSource,
    errorMessage,
    busy,
    shareUrl,
    cliCommand,
    createRoom,
    connectRoom,
    disconnect,
    pushLocalDoc,
  };
}
