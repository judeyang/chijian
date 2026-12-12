import { FURNITURE_SWATCHES } from '../data/presets';
import type {
  CollisionLayer,
  FurnitureItem,
  OpeningType,
  Point,
  WallOpening,
  WallSegment,
} from '../types/floorplan';

export interface RecognizedWall {
  a: Point;
  b: Point;
}

export interface RecognizedOpening {
  wallIndex: number;
  type: OpeningType;
  offset: number;
  width: number;
  swingSide?: 1 | -1;
  hinge?: 'start' | 'end';
}

export interface RecognizedFurniture {
  name: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  rotation?: number;
  layer?: CollisionLayer;
  allowsTuckUnder?: boolean;
}

/**
 * V2 预留标准协议：
 * 任意视觉识别后端或前端适配器，只要输出此结构的 JSON，即可直接导入画布进行手动微调。
 * 所有坐标与尺寸单位统一为 mm。
 */
export interface RecognizedFloorPlan {
  schemaVersion: 1;
  walls: RecognizedWall[];
  openings?: RecognizedOpening[];
  furniture?: RecognizedFurniture[];
  notes?: string;
}

export interface RecognizeOptions {
  knownScaleMmPerPixel?: number;
  hintUnit?: 'mm' | 'cm' | 'm';
}

export interface FloorPlanRecognizer {
  id: string;
  name: string;
  recognize(image: File | Blob, options?: RecognizeOptions): Promise<RecognizedFloorPlan>;
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function isFinitePoint(pt: unknown): pt is Point {
  if (!pt || typeof pt !== 'object') return false;
  const candidate = pt as Record<string, unknown>;
  return (
    typeof candidate.x === 'number' &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === 'number' &&
    Number.isFinite(candidate.y)
  );
}

export function parseRecognizedFloorPlanJson(raw: string): RecognizedFloorPlan {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('JSON 语法解析失败，请检查引号、逗号或括号是否完整。');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('导入内容必须是一个 JSON 对象。');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error('schemaVersion 必须为 1。');
  }

  if (!Array.isArray(obj.walls) || obj.walls.length === 0) {
    throw new Error('walls 字段必须是非空数组，至少包含 1 条墙体线段。');
  }

  const walls: RecognizedWall[] = obj.walls.map((w, idx) => {
    if (!w || typeof w !== 'object') {
      throw new Error(`第 ${idx + 1} 条墙体数据格式无效。`);
    }
    const wallObj = w as Record<string, unknown>;
    if (!isFinitePoint(wallObj.a) || !isFinitePoint(wallObj.b)) {
      throw new Error(`第 ${idx + 1} 条墙体缺少有效的起点 a 或终点 b 坐标。`);
    }
    return {
      a: { x: wallObj.a.x, y: wallObj.a.y },
      b: { x: wallObj.b.x, y: wallObj.b.y },
    };
  });

  let openings: RecognizedOpening[] | undefined;
  if (obj.openings !== undefined) {
    if (!Array.isArray(obj.openings)) {
      throw new Error('openings 字段必须是数组。');
    }
    openings = obj.openings.map((op, idx) => {
      if (!op || typeof op !== 'object') {
        throw new Error(`第 ${idx + 1} 个门窗格式无效。`);
      }
      const o = op as Record<string, unknown>;
      if (
        typeof o.wallIndex !== 'number' ||
        o.wallIndex < 0 ||
        o.wallIndex >= walls.length
      ) {
        throw new Error(`第 ${idx + 1} 个门窗的 wallIndex 超出墙体索引范围。`);
      }
      const type = o.type;
      if (type !== 'swing-door' && type !== 'sliding-door' && type !== 'window') {
        throw new Error(`第 ${idx + 1} 个门窗类型不支持（需为 swing-door / sliding-door / window）。`);
      }
      if (
        typeof o.offset !== 'number' ||
        !Number.isFinite(o.offset) ||
        typeof o.width !== 'number' ||
        !Number.isFinite(o.width) ||
        o.width <= 0
      ) {
        throw new Error(`第 ${idx + 1} 个门窗的 offset 或 width 数值无效。`);
      }
      return {
        wallIndex: o.wallIndex,
        type,
        offset: o.offset,
        width: o.width,
        swingSide: o.swingSide === -1 ? -1 : 1,
        hinge: o.hinge === 'end' ? 'end' : 'start',
      };
    });
  }

  let furniture: RecognizedFurniture[] | undefined;
  if (obj.furniture !== undefined) {
    if (!Array.isArray(obj.furniture)) {
      throw new Error('furniture 字段必须是数组。');
    }
    furniture = obj.furniture.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        throw new Error(`第 ${idx + 1} 件家具格式无效。`);
      }
      const f = item as Record<string, unknown>;
      if (typeof f.name !== 'string' || !f.name.trim()) {
        throw new Error(`第 ${idx + 1} 件家具缺少名称 name。`);
      }
      if (
        typeof f.x !== 'number' ||
        typeof f.y !== 'number' ||
        typeof f.width !== 'number' ||
        typeof f.depth !== 'number' ||
        f.width <= 0 ||
        f.depth <= 0
      ) {
        throw new Error(`第 ${idx + 1} 件家具「${f.name}」的位置或长宽数值无效。`);
      }
      const layer: CollisionLayer =
        f.layer === 'tuckable' || f.layer === 'floor' ? f.layer : 'solid';
      return {
        name: f.name.trim(),
        x: f.x,
        y: f.y,
        width: f.width,
        depth: f.depth,
        rotation: typeof f.rotation === 'number' && Number.isFinite(f.rotation) ? f.rotation : 0,
        layer,
        allowsTuckUnder: Boolean(f.allowsTuckUnder),
      };
    });
  }

  return {
    schemaVersion: 1,
    walls,
    openings,
    furniture,
    notes: typeof obj.notes === 'string' ? obj.notes : undefined,
  };
}

export function convertRecognizedToDocumentPart(plan: RecognizedFloorPlan): {
  walls: WallSegment[];
  openings: WallOpening[];
  furniture: FurnitureItem[];
} {
  const walls: WallSegment[] = plan.walls.map((w) => ({
    id: makeId('w'),
    a: { x: Math.round(w.a.x), y: Math.round(w.a.y) },
    b: { x: Math.round(w.b.x), y: Math.round(w.b.y) },
  }));

  const openings: WallOpening[] = (plan.openings ?? [])
    .filter((o) => o.wallIndex >= 0 && o.wallIndex < walls.length)
    .map((o) => ({
      id: makeId('op'),
      wallId: walls[o.wallIndex].id,
      type: o.type,
      offset: Math.max(0, Math.round(o.offset)),
      width: Math.max(200, Math.round(o.width)),
      swingSide: o.swingSide ?? 1,
      hinge: o.hinge ?? 'start',
    }));

  const furniture: FurnitureItem[] = (plan.furniture ?? []).map((f, idx) => {
    const swatch = FURNITURE_SWATCHES[idx % FURNITURE_SWATCHES.length];
    return {
      id: makeId('furn'),
      name: f.name,
      category: f.layer === 'floor' ? 'floor' : 'custom',
      x: Math.round(f.x),
      y: Math.round(f.y),
      width: Math.max(100, Math.round(f.width)),
      depth: Math.max(100, Math.round(f.depth)),
      rotation: f.rotation ?? 0,
      layer: f.layer ?? 'solid',
      allowsTuckUnder: f.allowsTuckUnder,
      allowOverlap: false,
      color: swatch.color,
      strokeColor: swatch.strokeColor,
    };
  });

  return { walls, openings, furniture };
}

export const RECOGNIZED_DEMO_PLAN: RecognizedFloorPlan = {
  schemaVersion: 1,
  notes: 'L 型开间模拟识别结果（所有单位 mm）',
  walls: [
    { a: { x: 0, y: 0 }, b: { x: 4600, y: 0 } },
    { a: { x: 4600, y: 0 }, b: { x: 4600, y: 2400 } },
    { a: { x: 4600, y: 2400 }, b: { x: 3000, y: 2400 } },
    { a: { x: 3000, y: 2400 }, b: { x: 3000, y: 4200 } },
    { a: { x: 3000, y: 4200 }, b: { x: 0, y: 4200 } },
    { a: { x: 0, y: 4200 }, b: { x: 0, y: 0 } },
  ],
  openings: [
    { wallIndex: 0, type: 'window', offset: 1200, width: 2000, swingSide: 1, hinge: 'start' },
    { wallIndex: 4, type: 'swing-door', offset: 1800, width: 850, swingSide: 1, hinge: 'start' },
  ],
  furniture: [
    { name: '双人床 1.5m', x: 3600, y: 1200, width: 1500, depth: 2000, rotation: 90, layer: 'solid' },
    { name: '厨面台柜 1.8m', x: 900, y: 300, width: 1800, depth: 600, rotation: 0, layer: 'solid', allowsTuckUnder: true },
    { name: '书桌', x: 700, y: 2600, width: 1400, depth: 700, rotation: 90, layer: 'solid', allowsTuckUnder: true },
  ],
};

export const RECOGNIZER_SCHEMA_EXAMPLE = JSON.stringify(RECOGNIZED_DEMO_PLAN, null, 2);

export class MockDemoRecognizer implements FloorPlanRecognizer {
  id = 'mock-demo';
  name = '模拟 AI 识图适配器 (Demo)';

  async recognize(_image: File | Blob, _options?: RecognizeOptions): Promise<RecognizedFloorPlan> {
    await new Promise((resolve) => setTimeout(resolve, 450));
    return RECOGNIZED_DEMO_PLAN;
  }
}
