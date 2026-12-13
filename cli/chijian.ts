import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyDocumentOps,
  createEmptyDocument,
  sanitizeDocument,
  type DocumentOp,
} from '../src/core/documentOps';
import { inspectFloorPlan, type FloorPlanReport } from '../src/core/inspect';
import { FURNITURE_PRESETS, SAMPLE_TEMPLATES } from '../src/data/presets';
import { parseRoomConnectionInput } from '../src/core/roomLink';
import type {
  CollisionLayer,
  FloorPlanDocument,
  OpeningType,
  Unit,
} from '../src/types/floorplan';

const DEFAULT_SERVER = 'https://chijian.judeyang.com';
const CONFIG_DIR = path.join(os.homedir(), '.chijian');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

interface CliConfig {
  mode: 'remote' | 'file';
  server: string;
  roomId?: string;
  token?: string;
  filePath?: string;
}

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function isNegativeNumberToken(tok: string): boolean {
  return /^-\d+(\.\d+)?(mm|cm|m)?$/i.test(tok);
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith('--')) {
      const eqIdx = tok.indexOf('=');
      if (eqIdx !== -1) {
        flags[tok.slice(2, eqIdx)] = tok.slice(eqIdx + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && (!next.startsWith('-') || isNegativeNumberToken(next))) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    if (tok.startsWith('-') && tok.length > 1 && !isNegativeNumberToken(tok)) {
      const key = tok.slice(1);
      const next = argv[i + 1];
      if (next !== undefined && (!next.startsWith('-') || isNegativeNumberToken(next))) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(tok);
  }

  return { positionals, flags };
}

function parseLengthMm(raw: unknown, label = '长度'): number {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new Error(`缺少有效的${label}参数`);
  }
  const s = String(raw).trim().toLowerCase();
  const match = s.match(/^(-?\d+(?:\.\d+)?)\s*(mm|cm|m)?$/);
  if (!match) {
    throw new Error(`无法解析${label}: "${raw}"（支持例如 3800 / 3800mm / 380cm / 3.8m）`);
  }
  const num = Number(match[1]);
  const unit = match[2] ?? 'mm';
  if (!Number.isFinite(num)) {
    throw new Error(`无效数字: "${raw}"`);
  }
  if (unit === 'cm') return Math.round(num * 10);
  if (unit === 'm') return Math.round(num * 1000);
  return Math.round(num);
}

function parsePointArg(raw: string): { x: number; y: number } {
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length !== 2) {
    throw new Error(`无效坐标 "${raw}"，应为 "x,y"（例如 380cm,0 或 3800,0）`);
  }
  return {
    x: parseLengthMm(parts[0], 'X 坐标'),
    y: parseLengthMm(parts[1], 'Y 坐标'),
  };
}

function parseBooleanFlag(val: unknown): boolean | undefined {
  if (val === undefined) return undefined;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  throw new Error(`无效布尔值: ${val}`);
}

function flagStr(flags: Record<string, string | boolean>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = flags[k];
    if (typeof v === 'string') return v;
  }
  return undefined;
}

function loadConfig(): CliConfig {
  let stored: Partial<CliConfig> = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      stored = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<CliConfig>;
    }
  } catch {
    stored = {};
  }
  return {
    mode: stored.mode === 'file' ? 'file' : 'remote',
    server: normalizeServerUrl(stored.server || DEFAULT_SERVER),
    roomId: stored.roomId,
    token: stored.token,
    filePath: stored.filePath,
  };
}

function saveConfig(cfg: CliConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
}

function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

interface ResolvedTarget {
  mode: 'remote' | 'file';
  server: string;
  roomId?: string;
  token?: string;
  filePath?: string;
}

function resolveTarget(flags: Record<string, string | boolean>, cfg: CliConfig): ResolvedTarget {
  const explicitFile = flagStr(flags, 'file', 'f') ?? process.env.CHIJIAN_FILE;
  if (explicitFile) {
    return {
      mode: 'file',
      server: cfg.server,
      filePath: path.resolve(explicitFile),
    };
  }

  const server = normalizeServerUrl(
    flagStr(flags, 'server', 's') ?? process.env.CHIJIAN_SERVER ?? cfg.server ?? DEFAULT_SERVER,
  );
  const roomId = flagStr(flags, 'room', 'r') ?? process.env.CHIJIAN_ROOM;
  const token = flagStr(flags, 'token', 't') ?? process.env.CHIJIAN_TOKEN;

  if (roomId && token) {
    return { mode: 'remote', server, roomId: roomId.toLowerCase(), token };
  }

  if (cfg.mode === 'file' && cfg.filePath) {
    return { mode: 'file', server, filePath: cfg.filePath };
  }

  if (cfg.roomId && cfg.token) {
    return {
      mode: 'remote',
      server,
      roomId: roomId?.toLowerCase() ?? cfg.roomId,
      token: token ?? cfg.token,
    };
  }

  throw new Error(
    '尚未连接到远程房间或本地文件。\n请先运行:\n  chijian room create --empty\n或:\n  chijian connect "<网页端复制的协作链接>"\n或:\n  chijian use-file ./plan.chijian.json',
  );
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`服务器返回非 JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

function readLocalDoc(filePath: string): FloorPlanDocument {
  if (!fs.existsSync(filePath)) {
    return createEmptyDocument('cm');
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
  return sanitizeDocument(raw);
}

function writeLocalDoc(filePath: string, doc: FloorPlanDocument): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

async function fetchCurrentDoc(target: ResolvedTarget): Promise<{
  doc: FloorPlanDocument;
  version?: number;
  connectedClients?: number;
}> {
  if (target.mode === 'file') {
    return { doc: readLocalDoc(target.filePath!) };
  }
  const res = await apiJson<{
    roomId: string;
    version: number;
    connectedClients: number;
    doc: FloorPlanDocument;
  }>(`${target.server}/api/rooms/${encodeURIComponent(target.roomId!)}`, {
    headers: { Authorization: `Bearer ${target.token!}` },
  });
  return {
    doc: res.doc,
    version: res.version,
    connectedClients: res.connectedClients,
  };
}

async function commitOps(
  target: ResolvedTarget,
  ops: DocumentOp[],
): Promise<{
  doc: FloorPlanDocument;
  results: Array<Record<string, unknown>>;
  report: FloorPlanReport;
  version?: number;
}> {
  if (target.mode === 'file') {
    const prev = readLocalDoc(target.filePath!);
    const applied = applyDocumentOps(prev, ops);
    writeLocalDoc(target.filePath!, applied.doc);
    return {
      doc: applied.doc,
      results: applied.results,
      report: inspectFloorPlan(applied.doc),
    };
  }

  const res = await apiJson<{
    roomId: string;
    version: number;
    results: Array<Record<string, unknown>>;
    doc: FloorPlanDocument;
    report?: FloorPlanReport;
  }>(`${target.server}/api/rooms/${encodeURIComponent(target.roomId!)}/ops`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${target.token!}`,
    },
    body: JSON.stringify({
      ops,
      source: 'cli',
      includeReport: true,
    }),
  });

  return {
    doc: res.doc,
    results: res.results,
    version: res.version,
    report: res.report ?? inspectFloorPlan(res.doc),
  };
}

function formatClearanceLine(m: FloorPlanReport['furniture'][number]['clearances']['top']): string {
  if (!m) return '-';
  return `${Math.round(m.distanceMm)}mm (${m.targetLabel ?? m.targetKind})`;
}

function printHumanReport(report: FloorPlanReport, onlyCheck = false): void {
  const s = report.summary;
  console.log(
    `概览: ${s.roomCount} 间闭合空间 (${s.totalAreaM2} m²) · ${s.wallCount} 堵墙 · ${s.openingCount} 扇门窗 · ${s.furnitureCount} 件家具`,
  );
  if (s.orientation) {
    console.log(
      `方位: 上=${s.orientation.topLabel} | 右=${s.orientation.rightLabel} | 下=${s.orientation.bottomLabel} | 左=${s.orientation.leftLabel}${
        s.orientation.referenceNote ? ` (${s.orientation.referenceNote})` : ''
      }`,
    );
  }

  if (!onlyCheck) {
    if (report.rooms.length > 0) {
      console.log('\n[房间]');
      for (const r of report.rooms) {
        console.log(
          `  #${r.index}: ${r.areaM2} m², 范围 (${r.bounds.minX}, ${r.bounds.minY}) -> (${r.bounds.maxX}, ${r.bounds.maxY}) [${r.bounds.widthMm}x${r.bounds.depthMm} mm], 重心 (${r.centroid.x}, ${r.centroid.y})`,
        );
      }
    }

    if (report.walls.length > 0) {
      console.log('\n[墙体]');
      for (const w of report.walls) {
        console.log(
          `  ${w.id}: (${w.a.x}, ${w.a.y}) -> (${w.b.x}, ${w.b.y}) | 长 ${w.lengthMm}mm | 角度 ${w.angleDeg}°`,
        );
      }
    }

    if (report.openings.length > 0) {
      console.log('\n[门窗]');
      for (const op of report.openings) {
        console.log(
          `  ${op.id}: ${op.type} @ ${op.wallId} | offset ${op.offset}mm | width ${op.width}mm | swing ${op.swingSide} | hinge ${op.hinge}`,
        );
      }
    }

    if (report.furniture.length > 0) {
      console.log('\n[家具与四向净距]');
      for (const f of report.furniture) {
        console.log(
          `  ${f.id} 「${f.name}」 (${f.x}, ${f.y}) ${f.widthMm}x${f.depthMm}mm rot=${f.rotationDeg}° [${f.layer}]`,
        );
        if (f.layer !== 'floor') {
          console.log(
            `    净距 上:${formatClearanceLine(f.clearances.top)} | 下:${formatClearanceLine(
              f.clearances.bottom,
            )} | 左:${formatClearanceLine(f.clearances.left)} | 右:${formatClearanceLine(
              f.clearances.right,
            )}`,
          );
        }
      }
    }
  }

  console.log('\n[空间体检]');
  if (report.issues.length === 0) {
    console.log('  PASS: 无重叠、无挡门、无出界、无过窄过道问题。');
  } else {
    for (const issue of report.issues) {
      const tag = issue.severity === 'error' ? 'ERROR' : 'WARN ';
      console.log(`  [${tag}] ${issue.message}`);
    }
    console.log(`\n共 ${s.errorCount} 个错误，${s.warnCount} 条警告。`);
  }
}

function printHelp(): void {
  console.log(`尺间 (chijian) CLI — Agent 远程控制与户型几何体检工具

用法: chijian <命令> [参数] [--json]

1) 连接与房间管理:
  chijian room create [--empty | --sample <id>] [--server <url>]   创建云端实时房间并自动接入
  chijian connect <url-or-roomId> [--token <tok>] [--server <url>]  接入网页端开启的实时房间
  chijian use-file <path>                                           切换为本地 JSON 文件模式
  chijian status                                                    查看当前连接状态
  chijian pull [outFile]                                            导出当前文档 JSON
  chijian push <inFile>                                             整体覆盖上传文档 JSON

2) 建户型与墙体 (长度支持 mm/cm/m，无后缀默认 mm):
  chijian rect <width> <depth> [--x <n>] [--y <n>] [--replace] [--clear-furniture]
  chijian wall add <ax> <ay> <bx> <by> [--id <id>]
  chijian wall update <id> [--length <n>] [--angle <deg>] [--a <x,y>] [--b <x,y>]
  chijian wall move <id> <dx> <dy>
  chijian wall rm <id>

3) 门窗标记:
  chijian opening add <wallId> <swing-door|sliding-door|window> --offset <n> [--width <n>] [--swing <1|-1>] [--hinge <start|end>]
  chijian opening update <id> [--offset <n>] [--width <n>] [--type <t>] [--swing <1|-1>] [--hinge <start|end>]
  chijian opening rm <id>

4) 家具摆放:
  chijian furniture presets
  chijian furniture add (--preset <id> | --name <label> --width <n> --depth <n>) --x <n> --y <n> [--rot <deg>] [--layer <solid|tuckable|floor>] [--tuck-under] [--allow-overlap] [--swatch <0-5>]
  chijian furniture update <id> [--x <n>] [--y <n>] [--width <n>] [--depth <n>] [--rot <deg>] [--name <label>] [--allow-overlap <true|false>]
  chijian furniture rm <id>

5) 方位、单位与批量执行:
  chijian orientation set <topAzimuthDeg> [--note <text>]
  chijian orientation clear
  chijian unit <mm|cm|m>
  chijian sample <bedroom-basic|open-living>
  chijian clear [--keep-underlay]
  chijian batch [<json-or-file>]                                    批量执行 DocumentOp JSON 数组（或从 stdin 读入）

6) 检查与体检:
  chijian inspect [--json]                                          输出房间、墙体、门窗、家具和四向净距
  chijian check [--min-passage <len>] [--strict] [--json]           检查碰撞、挡门和过窄过道（--strict 遇错返回退出码 2）
`);
}

async function run(): Promise<void> {
  const { positionals, flags } = parseArgv(process.argv.slice(2));
  const jsonOutput = Boolean(flags.json);
  const cmd = positionals[0] ?? 'help';
  const sub = positionals[1];
  const cfg = loadConfig();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h' || flags.help || flags.h) {
    printHelp();
    return;
  }

  if (cmd === 'furniture' && sub === 'presets') {
    if (jsonOutput) {
      console.log(JSON.stringify(FURNITURE_PRESETS, null, 2));
    } else {
      console.log('内置家具预设:');
      for (const p of FURNITURE_PRESETS) {
        console.log(
          `  ${p.id.padEnd(16)} ${p.name} (${p.width}x${p.depth} mm) [${p.layer}${p.allowsTuckUnder ? ', 可塞下' : ''}]`,
        );
      }
    }
    return;
  }

  if (cmd === 'room' && sub === 'create') {
    const server = normalizeServerUrl(
      flagStr(flags, 'server', 's') ?? process.env.CHIJIAN_SERVER ?? cfg.server ?? DEFAULT_SERVER,
    );
    const sampleId = flagStr(flags, 'sample');
    const isEmpty = Boolean(flags.empty);
    let initialDoc: FloorPlanDocument;
    if (sampleId) {
      const tpl = SAMPLE_TEMPLATES.find((t) => t.id === sampleId);
      if (!tpl) {
        throw new Error(
          `未找到示例模板: ${sampleId}（可选: ${SAMPLE_TEMPLATES.map((t) => t.id).join(', ')}）`,
        );
      }
      initialDoc = tpl.createDocument();
    } else if (isEmpty) {
      initialDoc = createEmptyDocument('cm');
    } else {
      initialDoc = createEmptyDocument('cm');
    }

    const created = await apiJson<{
      roomId: string;
      token: string;
      version: number;
      doc: FloorPlanDocument;
    }>(`${server}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: initialDoc }),
    });

    const nextCfg: CliConfig = {
      mode: 'remote',
      server,
      roomId: created.roomId,
      token: created.token,
    };
    saveConfig(nextCfg);
    const browserUrl = `${server}/?room=${encodeURIComponent(created.roomId)}&token=${encodeURIComponent(
      created.token,
    )}`;

    if (jsonOutput) {
      console.log(
        JSON.stringify({ ...created, server, browserUrl }, null, 2),
      );
    } else {
      console.log(`已创建并接入云端实时房间!`);
      console.log(`  roomId: ${created.roomId}`);
      console.log(`  token:  ${created.token}`);
      console.log(`  浏览器实时观看链接: ${browserUrl}`);
    }
    return;
  }

  if (cmd === 'connect') {
    if (!sub) {
      throw new Error('用法: chijian connect <协作链接或roomId> [--token <tok>]');
    }
    const explicitToken = flagStr(flags, 'token', 't');
    let server = normalizeServerUrl(
      flagStr(flags, 'server', 's') ?? process.env.CHIJIAN_SERVER ?? cfg.server ?? DEFAULT_SERVER,
    );
    if (sub.startsWith('http://') || sub.startsWith('https://')) {
      server = new URL(sub).origin;
    }
    const parsed = parseRoomConnectionInput(sub, explicitToken);
    if (!parsed) {
      throw new Error('无法解析房间号与口令，请提供完整链接或 <roomId> --token <token>');
    }
    const state = await apiJson<{
      roomId: string;
      version: number;
      connectedClients: number;
      doc: FloorPlanDocument;
    }>(`${server}/api/rooms/${encodeURIComponent(parsed.roomId)}`, {
      headers: { Authorization: `Bearer ${parsed.token}` },
    });

    saveConfig({
      mode: 'remote',
      server,
      roomId: parsed.roomId,
      token: parsed.token,
    });

    const browserUrl = `${server}/?room=${encodeURIComponent(parsed.roomId)}&token=${encodeURIComponent(
      parsed.token,
    )}`;
    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            connected: true,
            server,
            roomId: parsed.roomId,
            version: state.version,
            connectedClients: state.connectedClients,
            browserUrl,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `已接入房间 ${parsed.roomId} (版本 v${state.version}, 当前在线 ${state.connectedClients})`,
      );
      console.log(`  浏览器观看链接: ${browserUrl}`);
    }
    return;
  }

  if (cmd === 'use-file') {
    if (!sub) throw new Error('用法: chijian use-file <path>');
    const absPath = path.resolve(sub);
    if (!fs.existsSync(absPath)) {
      writeLocalDoc(absPath, createEmptyDocument('cm'));
    }
    saveConfig({
      ...cfg,
      mode: 'file',
      filePath: absPath,
    });
    console.log(`已切换为本地文件模式: ${absPath}`);
    return;
  }

  const target = resolveTarget(flags, cfg);

  if (cmd === 'status') {
    const state = await fetchCurrentDoc(target);
    const report = inspectFloorPlan(state.doc);
    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            target:
              target.mode === 'remote'
                ? { mode: 'remote', server: target.server, roomId: target.roomId }
                : { mode: 'file', filePath: target.filePath },
            version: state.version,
            connectedClients: state.connectedClients,
            summary: report.summary,
          },
          null,
          2,
        ),
      );
    } else {
      if (target.mode === 'remote') {
        console.log(
          `模式: 云端实时房间 (${target.server}, room=${target.roomId}, v${state.version ?? '?'}, 在线=${state.connectedClients ?? '?'})`,
        );
      } else {
        console.log(`模式: 本地文件 (${target.filePath})`);
      }
      printHumanReport(report, true);
    }
    return;
  }

  if (cmd === 'pull') {
    const state = await fetchCurrentDoc(target);
    const outJson = `${JSON.stringify(state.doc, null, 2)}\n`;
    if (sub) {
      const outPath = path.resolve(sub);
      fs.writeFileSync(outPath, outJson, 'utf8');
      console.log(`已导出文档到 ${outPath}`);
    } else {
      process.stdout.write(outJson);
    }
    return;
  }

  if (cmd === 'push') {
    if (!sub) throw new Error('用法: chijian push <jsonFile>');
    const raw = JSON.parse(fs.readFileSync(path.resolve(sub), 'utf8')) as unknown;
    const clean = sanitizeDocument(raw);
    if (target.mode === 'file') {
      writeLocalDoc(target.filePath!, clean);
      console.log(`已写入本地文件: ${target.filePath}`);
    } else {
      const res = await apiJson<{ version: number }>(
        `${target.server}/api/rooms/${encodeURIComponent(target.roomId!)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${target.token!}`,
          },
          body: JSON.stringify({ doc: clean, source: 'cli' }),
        },
      );
      console.log(`已上传覆盖房间 ${target.roomId} (v${res.version})`);
    }
    return;
  }

  if (cmd === 'inspect') {
    const state = await fetchCurrentDoc(target);
    const minPassageStr = flagStr(flags, 'min-passage');
    const minPassageMm = minPassageStr ? parseLengthMm(minPassageStr, '最小过道宽度') : 600;
    const report = inspectFloorPlan(state.doc, { minPassageMm });
    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report, false);
    }
    return;
  }

  if (cmd === 'check') {
    const state = await fetchCurrentDoc(target);
    const minPassageStr = flagStr(flags, 'min-passage');
    const minPassageMm = minPassageStr ? parseLengthMm(minPassageStr, '最小过道宽度') : 600;
    const report = inspectFloorPlan(state.doc, { minPassageMm });
    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report, true);
    }
    if (flags.strict && !report.summary.passed) {
      process.exitCode = 2;
    }
    return;
  }

  // Build ops array for mutating commands
  const ops: DocumentOp[] = [];

  if (cmd === 'rect') {
    if (positionals.length < 3) {
      throw new Error('用法: chijian rect <width> <depth> [--x <n>] [--y <n>] [--replace] [--clear-furniture]');
    }
    ops.push({
      type: 'create-rect-room',
      widthMm: parseLengthMm(positionals[1], '宽度'),
      depthMm: parseLengthMm(positionals[2], '进深'),
      originX: flagStr(flags, 'x') !== undefined ? parseLengthMm(flagStr(flags, 'x'), 'X') : undefined,
      originY: flagStr(flags, 'y') !== undefined ? parseLengthMm(flagStr(flags, 'y'), 'Y') : undefined,
      replaceWalls: Boolean(flags.replace),
      clearFurniture: Boolean(flags['clear-furniture']),
    });
  } else if (cmd === 'wall') {
    if (sub === 'add') {
      if (positionals.length < 6) {
        throw new Error('用法: chijian wall add <ax> <ay> <bx> <by> [--id <id>]');
      }
      ops.push({
        type: 'add-wall',
        ax: parseLengthMm(positionals[2], 'ax'),
        ay: parseLengthMm(positionals[3], 'ay'),
        bx: parseLengthMm(positionals[4], 'bx'),
        by: parseLengthMm(positionals[5], 'by'),
        id: flagStr(flags, 'id'),
      });
    } else if (sub === 'update') {
      const wallId = positionals[2];
      if (!wallId) throw new Error('用法: chijian wall update <id> [--length <n>] [--angle <deg>] [--a <x,y>] [--b <x,y>]');
      const aStr = flagStr(flags, 'a');
      const bStr = flagStr(flags, 'b');
      const lenStr = flagStr(flags, 'length', 'l');
      const angleStr = flagStr(flags, 'angle', 'deg');
      ops.push({
        type: 'update-wall',
        id: wallId,
        a: aStr ? parsePointArg(aStr) : undefined,
        b: bStr ? parsePointArg(bStr) : undefined,
        lengthMm: lenStr ? parseLengthMm(lenStr, '墙长') : undefined,
        angleDeg: angleStr !== undefined ? Number(angleStr) : undefined,
      });
    } else if (sub === 'move') {
      const wallId = positionals[2];
      if (!wallId || positionals.length < 5) {
        throw new Error('用法: chijian wall move <id> <dx> <dy>');
      }
      ops.push({
        type: 'move-wall',
        id: wallId,
        dx: parseLengthMm(positionals[3], 'dx'),
        dy: parseLengthMm(positionals[4], 'dy'),
      });
    } else if (sub === 'rm' || sub === 'delete') {
      const wallId = positionals[2];
      if (!wallId) throw new Error('用法: chijian wall rm <id>');
      ops.push({ type: 'delete-wall', id: wallId });
    } else {
      throw new Error(`未知 wall 子命令: ${sub ?? '(空)'}`);
    }
  } else if (cmd === 'opening') {
    if (sub === 'add') {
      const wallId = positionals[2];
      const oType = positionals[3] as OpeningType | undefined;
      if (!wallId || !oType || !['swing-door', 'sliding-door', 'window'].includes(oType)) {
        throw new Error(
          '用法: chijian opening add <wallId> <swing-door|sliding-door|window> --offset <n> [--width <n>] [--swing <1|-1>] [--hinge <start|end>]',
        );
      }
      const offsetStr = flagStr(flags, 'offset', 'o') ?? '0';
      const widthStr = flagStr(flags, 'width', 'w');
      const swingStr = flagStr(flags, 'swing');
      const hingeStr = flagStr(flags, 'hinge');
      ops.push({
        type: 'add-opening',
        wallId,
        openingType: oType,
        offsetMm: parseLengthMm(offsetStr, '偏移'),
        widthMm: widthStr ? parseLengthMm(widthStr, '宽度') : undefined,
        swingSide: swingStr === '-1' ? -1 : swingStr === '1' ? 1 : undefined,
        hinge: hingeStr === 'end' ? 'end' : hingeStr === 'start' ? 'start' : undefined,
        id: flagStr(flags, 'id'),
      });
    } else if (sub === 'update') {
      const openingId = positionals[2];
      if (!openingId) throw new Error('用法: chijian opening update <id> [--offset <n>] [--width <n>]');
      const offsetStr = flagStr(flags, 'offset', 'o');
      const widthStr = flagStr(flags, 'width', 'w');
      const typeStr = flagStr(flags, 'type') as OpeningType | undefined;
      const swingStr = flagStr(flags, 'swing');
      const hingeStr = flagStr(flags, 'hinge');
      ops.push({
        type: 'update-opening',
        id: openingId,
        openingType: typeStr,
        offsetMm: offsetStr !== undefined ? parseLengthMm(offsetStr, '偏移') : undefined,
        widthMm: widthStr !== undefined ? parseLengthMm(widthStr, '宽度') : undefined,
        swingSide: swingStr === '-1' ? -1 : swingStr === '1' ? 1 : undefined,
        hinge: hingeStr === 'end' ? 'end' : hingeStr === 'start' ? 'start' : undefined,
      });
    } else if (sub === 'rm' || sub === 'delete') {
      const openingId = positionals[2];
      if (!openingId) throw new Error('用法: chijian opening rm <id>');
      ops.push({ type: 'delete-opening', id: openingId });
    } else {
      throw new Error(`未知 opening 子命令: ${sub ?? '(空)'}`);
    }
  } else if (cmd === 'furniture') {
    if (sub === 'add') {
      const presetId = flagStr(flags, 'preset', 'p');
      const name = flagStr(flags, 'name', 'n');
      const xStr = flagStr(flags, 'x');
      const yStr = flagStr(flags, 'y');
      if (xStr === undefined || yStr === undefined) {
        throw new Error('用法: chijian furniture add (--preset <id> | --name <label> --width <n> --depth <n>) --x <n> --y <n>');
      }
      if (!presetId && !name) {
        throw new Error('请指定 --preset <id> 或 --name <名称>');
      }
      const widthStr = flagStr(flags, 'width', 'w');
      const depthStr = flagStr(flags, 'depth', 'd');
      const rotStr = flagStr(flags, 'rot', 'r');
      const layerStr = flagStr(flags, 'layer') as CollisionLayer | undefined;
      const swatchStr = flagStr(flags, 'swatch');
      ops.push({
        type: 'add-furniture',
        presetId,
        name,
        widthMm: widthStr ? parseLengthMm(widthStr, '宽度') : undefined,
        depthMm: depthStr ? parseLengthMm(depthStr, '进深') : undefined,
        x: parseLengthMm(xStr, 'X 坐标'),
        y: parseLengthMm(yStr, 'Y 坐标'),
        rotation: rotStr !== undefined ? Number(rotStr) : undefined,
        layer: layerStr,
        allowsTuckUnder: parseBooleanFlag(flags['tuck-under']),
        allowOverlap: parseBooleanFlag(flags['allow-overlap']),
        swatchIndex: swatchStr !== undefined ? Number(swatchStr) : undefined,
        id: flagStr(flags, 'id'),
      });
    } else if (sub === 'update') {
      const furnId = positionals[2];
      if (!furnId) throw new Error('用法: chijian furniture update <id> [--x <n>] [--y <n>] [--rot <deg>] ...');
      const xStr = flagStr(flags, 'x');
      const yStr = flagStr(flags, 'y');
      const widthStr = flagStr(flags, 'width', 'w');
      const depthStr = flagStr(flags, 'depth', 'd');
      const rotStr = flagStr(flags, 'rot', 'r');
      const layerStr = flagStr(flags, 'layer') as CollisionLayer | undefined;
      const swatchStr = flagStr(flags, 'swatch');
      ops.push({
        type: 'update-furniture',
        id: furnId,
        name: flagStr(flags, 'name', 'n'),
        x: xStr !== undefined ? parseLengthMm(xStr, 'X') : undefined,
        y: yStr !== undefined ? parseLengthMm(yStr, 'Y') : undefined,
        widthMm: widthStr !== undefined ? parseLengthMm(widthStr, '宽度') : undefined,
        depthMm: depthStr !== undefined ? parseLengthMm(depthStr, '进深') : undefined,
        rotation: rotStr !== undefined ? Number(rotStr) : undefined,
        layer: layerStr,
        allowsTuckUnder: parseBooleanFlag(flags['tuck-under']),
        allowOverlap: parseBooleanFlag(flags['allow-overlap']),
        swatchIndex: swatchStr !== undefined ? Number(swatchStr) : undefined,
      });
    } else if (sub === 'rm' || sub === 'delete') {
      const furnId = positionals[2];
      if (!furnId) throw new Error('用法: chijian furniture rm <id>');
      ops.push({ type: 'delete-furniture', id: furnId });
    } else {
      throw new Error(`未知 furniture 子命令: ${sub ?? '(空)'}`);
    }
  } else if (cmd === 'orientation') {
    if (sub === 'clear') {
      ops.push({ type: 'set-orientation', orientation: null });
    } else if (sub === 'set') {
      const deg = Number(positionals[2]);
      if (!Number.isFinite(deg)) {
        throw new Error('用法: chijian orientation set <topAzimuthDeg> [--note <text>]');
      }
      ops.push({
        type: 'set-orientation',
        orientation: {
          topAzimuthDeg: deg,
          referenceNote: flagStr(flags, 'note'),
        },
      });
    } else {
      throw new Error('用法: chijian orientation <set|clear>');
    }
  } else if (cmd === 'unit') {
    if (sub !== 'mm' && sub !== 'cm' && sub !== 'm') {
      throw new Error('用法: chijian unit <mm|cm|m>');
    }
    ops.push({ type: 'set-unit', unit: sub as Unit });
  } else if (cmd === 'sample') {
    if (!sub) throw new Error('用法: chijian sample <bedroom-basic|open-living>');
    ops.push({ type: 'load-sample', templateId: sub });
  } else if (cmd === 'clear') {
    ops.push({ type: 'clear', keepUnderlay: Boolean(flags['keep-underlay']) });
  } else if (cmd === 'batch') {
    let rawJson = sub;
    if (!rawJson) {
      rawJson = fs.readFileSync(0, 'utf8');
    } else if (!rawJson.trim().startsWith('[') && !rawJson.trim().startsWith('{')) {
      rawJson = fs.readFileSync(path.resolve(rawJson), 'utf8');
    }
    const parsed = JSON.parse(rawJson) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { ops?: unknown }).ops)
        ? (parsed as { ops: unknown[] }).ops
        : null;
    if (!list) {
      throw new Error('batch 输入必须是 DocumentOp 数组或 { ops: [...] } 对象');
    }
    ops.push(...(list as DocumentOp[]));
  } else {
    throw new Error(`未知命令: ${cmd}（运行 chijian help 查看用法）`);
  }

  const out = await commitOps(target, ops);
  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          version: out.version,
          results: out.results,
          summary: out.report.summary,
          issues: out.report.issues,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `已执行 ${out.results.length} 条指令${out.version ? ` (云端版本 v${out.version})` : ''}:`,
    );
    for (const r of out.results) {
      console.log(`  - ${JSON.stringify(r)}`);
    }
    console.log(
      `当前状态: ${out.report.summary.roomCount} 间闭合 (${out.report.summary.totalAreaM2} m²), ${out.report.summary.errorCount} 错误, ${out.report.summary.warnCount} 警告`,
    );
  }
}

run().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`错误: ${msg}`);
  process.exit(1);
});
