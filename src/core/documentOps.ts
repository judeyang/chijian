import { FURNITURE_PRESETS, FURNITURE_SWATCHES, SAMPLE_TEMPLATES } from '../data/presets';
import { degToRad, normalizeAngle } from '../geometry/units';
import type {
  CollisionLayer,
  FloorPlanDocument,
  FurnitureCategory,
  FurnitureItem,
  OpeningType,
  OrientationConfig,
  Point,
  UnderlayConfig,
  Unit,
  WallOpening,
  WallSegment,
} from '../types/floorplan';

export type DocumentOp =
  | {
      type: 'create-rect-room';
      widthMm: number;
      depthMm: number;
      originX?: number;
      originY?: number;
      replaceWalls?: boolean;
      clearFurniture?: boolean;
    }
  | {
      type: 'add-wall';
      ax: number;
      ay: number;
      bx: number;
      by: number;
      id?: string;
    }
  | {
      type: 'update-wall';
      id: string;
      a?: Point;
      b?: Point;
      lengthMm?: number;
      angleDeg?: number;
    }
  | {
      type: 'move-wall';
      id: string;
      dx: number;
      dy: number;
    }
  | {
      type: 'delete-wall';
      id: string;
    }
  | {
      type: 'add-opening';
      wallId: string;
      openingType: OpeningType;
      offsetMm: number;
      widthMm?: number;
      swingSide?: 1 | -1;
      hinge?: 'start' | 'end';
      id?: string;
    }
  | {
      type: 'update-opening';
      id: string;
      openingType?: OpeningType;
      offsetMm?: number;
      widthMm?: number;
      swingSide?: 1 | -1;
      hinge?: 'start' | 'end';
    }
  | {
      type: 'delete-opening';
      id: string;
    }
  | {
      type: 'add-furniture';
      presetId?: string;
      name?: string;
      widthMm?: number;
      depthMm?: number;
      x: number;
      y: number;
      rotation?: number;
      layer?: CollisionLayer;
      allowsTuckUnder?: boolean;
      allowOverlap?: boolean;
      swatchIndex?: number;
      category?: FurnitureCategory;
      id?: string;
    }
  | {
      type: 'update-furniture';
      id: string;
      name?: string;
      x?: number;
      y?: number;
      widthMm?: number;
      depthMm?: number;
      rotation?: number;
      layer?: CollisionLayer;
      allowsTuckUnder?: boolean;
      allowOverlap?: boolean;
      swatchIndex?: number;
    }
  | {
      type: 'delete-furniture';
      id: string;
    }
  | {
      type: 'set-orientation';
      orientation: OrientationConfig | null;
    }
  | {
      type: 'set-unit';
      unit: Unit;
    }
  | {
      type: 'load-sample';
      templateId: string;
    }
  | {
      type: 'clear';
      keepUnderlay?: boolean;
    };

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function asFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asUnit(val: unknown): Unit {
  if (val === 'mm' || val === 'cm' || val === 'm') return val;
  return 'cm';
}

export function createEmptyDocument(unit: Unit = 'cm'): FloorPlanDocument {
  return {
    schemaVersion: 1,
    unit,
    walls: [],
    openings: [],
    furniture: [],
    underlay: null,
    orientation: null,
  };
}

export function sanitizeDocument(raw: unknown): FloorPlanDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('无效的户型文档：必须是 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  const unit = asUnit(obj.unit);

  const walls: WallSegment[] = Array.isArray(obj.walls)
    ? obj.walls
        .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
        .map((w) => {
          const aObj = (w.a ?? {}) as Record<string, unknown>;
          const bObj = (w.b ?? {}) as Record<string, unknown>;
          return {
            id: typeof w.id === 'string' && w.id ? w.id : makeId('w'),
            a: {
              x: Math.round(asFiniteNumber(aObj.x, 0)),
              y: Math.round(asFiniteNumber(aObj.y, 0)),
            },
            b: {
              x: Math.round(asFiniteNumber(bObj.x, 0)),
              y: Math.round(asFiniteNumber(bObj.y, 0)),
            },
          };
        })
    : [];

  const wallIds = new Set(walls.map((w) => w.id));

  const openings: WallOpening[] = Array.isArray(obj.openings)
    ? obj.openings
        .filter((op): op is Record<string, unknown> => Boolean(op && typeof op === 'object'))
        .filter((op) => typeof op.wallId === 'string' && wallIds.has(op.wallId))
        .map((op) => {
          const type: OpeningType =
            op.type === 'sliding-door' || op.type === 'window' ? op.type : 'swing-door';
          return {
            id: typeof op.id === 'string' && op.id ? op.id : makeId('op'),
            wallId: op.wallId as string,
            type,
            offset: Math.max(0, Math.round(asFiniteNumber(op.offset, 0))),
            width: Math.max(250, Math.round(asFiniteNumber(op.width, 850))),
            swingSide: op.swingSide === -1 ? -1 : 1,
            hinge: op.hinge === 'end' ? 'end' : 'start',
          };
        })
    : [];

  const furniture: FurnitureItem[] = Array.isArray(obj.furniture)
    ? obj.furniture
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => {
          const layer: CollisionLayer =
            f.layer === 'tuckable' || f.layer === 'floor' ? f.layer : 'solid';
          const category: FurnitureCategory =
            f.category === 'bedroom' ||
            f.category === 'living' ||
            f.category === 'kitchen' ||
            f.category === 'floor'
              ? f.category
              : 'custom';
          const defaultSwatch = FURNITURE_SWATCHES[0];
          return {
            id: typeof f.id === 'string' && f.id ? f.id : makeId('furn'),
            name: typeof f.name === 'string' && f.name.trim() ? f.name : '家具',
            category,
            x: Math.round(asFiniteNumber(f.x, 0)),
            y: Math.round(asFiniteNumber(f.y, 0)),
            width: Math.max(80, Math.round(asFiniteNumber(f.width, 600))),
            depth: Math.max(80, Math.round(asFiniteNumber(f.depth, 600))),
            rotation: normalizeAngle(asFiniteNumber(f.rotation, 0)),
            layer,
            allowsTuckUnder: Boolean(f.allowsTuckUnder),
            allowOverlap: Boolean(f.allowOverlap),
            color: typeof f.color === 'string' && f.color ? f.color : defaultSwatch.color,
            strokeColor:
              typeof f.strokeColor === 'string' && f.strokeColor
                ? f.strokeColor
                : defaultSwatch.strokeColor,
          };
        })
    : [];

  let underlay: UnderlayConfig | null = null;
  if (obj.underlay && typeof obj.underlay === 'object') {
    const u = obj.underlay as Record<string, unknown>;
    if (typeof u.imageId === 'string' && u.imageId) {
      underlay = {
        imageId: u.imageId,
        naturalWidth: Math.max(1, Math.round(asFiniteNumber(u.naturalWidth, 1000))),
        naturalHeight: Math.max(1, Math.round(asFiniteNumber(u.naturalHeight, 1000))),
        x: Math.round(asFiniteNumber(u.x, 0)),
        y: Math.round(asFiniteNumber(u.y, 0)),
        mmPerPixel: Math.max(0.05, asFiniteNumber(u.mmPerPixel, 5)),
        calibrated: Boolean(u.calibrated),
        rotation: normalizeAngle(asFiniteNumber(u.rotation, 0)),
        opacity: Math.max(0, Math.min(1, asFiniteNumber(u.opacity, 0.5))),
        visible: u.visible !== false,
        locked: Boolean(u.locked),
      };
    }
  }

  let orientation: OrientationConfig | null = null;
  if (obj.orientation && typeof obj.orientation === 'object') {
    const o = obj.orientation as Record<string, unknown>;
    const topAzimuthDeg = normalizeAngle(asFiniteNumber(o.topAzimuthDeg, 0));
    const refPt =
      o.referencePoint && typeof o.referencePoint === 'object'
        ? {
            x: Math.round(asFiniteNumber((o.referencePoint as Record<string, unknown>).x, 0)),
            y: Math.round(asFiniteNumber((o.referencePoint as Record<string, unknown>).y, 0)),
          }
        : null;
    const customCenter =
      o.customCenter && typeof o.customCenter === 'object'
        ? {
            x: Math.round(asFiniteNumber((o.customCenter as Record<string, unknown>).x, 0)),
            y: Math.round(asFiniteNumber((o.customCenter as Record<string, unknown>).y, 0)),
          }
        : null;
    orientation = {
      topAzimuthDeg: topAzimuthDeg >= 360 ? 0 : topAzimuthDeg,
      referenceNote: typeof o.referenceNote === 'string' ? o.referenceNote : undefined,
      referenceAzimuthDeg:
        typeof o.referenceAzimuthDeg === 'number' && Number.isFinite(o.referenceAzimuthDeg)
          ? normalizeAngle(o.referenceAzimuthDeg)
          : undefined,
      referenceCanvasDeg:
        typeof o.referenceCanvasDeg === 'number' && Number.isFinite(o.referenceCanvasDeg)
          ? normalizeAngle(o.referenceCanvasDeg)
          : undefined,
      referencePoint: refPt,
      customCenter,
    };
  }

  return {
    schemaVersion: 1,
    unit,
    walls,
    openings,
    furniture,
    underlay,
    orientation,
  };
}

export function applyDocumentOp(
  doc: FloorPlanDocument,
  op: DocumentOp,
): { doc: FloorPlanDocument; result: Record<string, unknown> } {
  switch (op.type) {
    case 'create-rect-room': {
      const widthMm = Math.round(op.widthMm);
      const depthMm = Math.round(op.depthMm);
      if (!Number.isFinite(widthMm) || !Number.isFinite(depthMm) || widthMm < 300 || depthMm < 300) {
        throw new Error('矩形房间宽高必须至少 300 mm (30 cm)');
      }
      const replaceWalls = op.replaceWalls ?? false;
      const clearFurniture = op.clearFurniture ?? false;
      let originX = op.originX !== undefined ? Math.round(op.originX) : 0;
      let originY = op.originY !== undefined ? Math.round(op.originY) : 0;

      if (op.originX === undefined && op.originY === undefined && !replaceWalls && doc.walls.length > 0) {
        let maxX = -Infinity;
        let minY = Infinity;
        for (const w of doc.walls) {
          maxX = Math.max(maxX, w.a.x, w.b.x);
          minY = Math.min(minY, w.a.y, w.b.y);
        }
        originX = Math.round(maxX + 600);
        originY = Math.round(minY);
      }

      const p1 = { x: originX, y: originY };
      const p2 = { x: originX + widthMm, y: originY };
      const p3 = { x: originX + widthMm, y: originY + depthMm };
      const p4 = { x: originX, y: originY + depthMm };

      const newWalls: WallSegment[] = [
        { id: makeId('w'), a: p1, b: p2 },
        { id: makeId('w'), a: p2, b: p3 },
        { id: makeId('w'), a: p3, b: p4 },
        { id: makeId('w'), a: p4, b: p1 },
      ];

      const next: FloorPlanDocument = {
        ...doc,
        walls: replaceWalls ? newWalls : [...doc.walls, ...newWalls],
        openings: replaceWalls ? [] : doc.openings,
        furniture: replaceWalls && clearFurniture ? [] : doc.furniture,
      };
      return {
        doc: next,
        result: {
          op: op.type,
          wallIds: newWalls.map((w) => w.id),
          bounds: { x: originX, y: originY, widthMm, depthMm },
        },
      };
    }

    case 'add-wall': {
      const a = { x: Math.round(op.ax), y: Math.round(op.ay) };
      const b = { x: Math.round(op.bx), y: Math.round(op.by) };
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 30) {
        throw new Error('墙体长度不能小于 30 mm (3 cm)');
      }
      const id = op.id?.trim() || makeId('w');
      if (doc.walls.some((w) => w.id === id)) {
        throw new Error(`墙体 ID 已存在: ${id}`);
      }
      const wall: WallSegment = { id, a, b };
      return {
        doc: { ...doc, walls: [...doc.walls, wall] },
        result: { op: op.type, id, lengthMm: Math.round(len), a, b },
      };
    }

    case 'update-wall': {
      const target = doc.walls.find((w) => w.id === op.id);
      if (!target) throw new Error(`未找到墙体: ${op.id}`);

      let nextA: Point = op.a ? { x: Math.round(op.a.x), y: Math.round(op.a.y) } : { ...target.a };
      let nextB: Point = op.b ? { x: Math.round(op.b.x), y: Math.round(op.b.y) } : { ...target.b };

      if (op.angleDeg !== undefined || op.lengthMm !== undefined) {
        const curDx = nextB.x - nextA.x;
        const curDy = nextB.y - nextA.y;
        const curLen = Math.hypot(curDx, curDy);
        const len = op.lengthMm !== undefined ? Math.round(op.lengthMm) : Math.round(curLen);
        if (len < 50) throw new Error('墙体长度不能小于 50 mm');
        const angleRad =
          op.angleDeg !== undefined
            ? degToRad(normalizeAngle(op.angleDeg))
            : Math.atan2(curDy, curDx);
        nextB = {
          x: Math.round(nextA.x + Math.cos(angleRad) * len),
          y: Math.round(nextA.y + Math.sin(angleRad) * len),
        };
      }

      const finalLen = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);
      if (finalLen < 30) throw new Error('更新后的墙体长度不能小于 30 mm');

      const next: FloorPlanDocument = {
        ...doc,
        walls: doc.walls.map((w) => (w.id === op.id ? { ...w, a: nextA, b: nextB } : w)),
        openings: doc.openings.map((openItem) => {
          if (openItem.wallId !== op.id) return openItem;
          const maxWidth = Math.max(250, Math.round(finalLen));
          const width = Math.min(openItem.width, maxWidth);
          const offset = Math.max(0, Math.min(openItem.offset, Math.round(finalLen) - width));
          return { ...openItem, width, offset };
        }),
      };
      return {
        doc: next,
        result: { op: op.type, id: op.id, a: nextA, b: nextB, lengthMm: Math.round(finalLen) },
      };
    }

    case 'move-wall': {
      const target = doc.walls.find((w) => w.id === op.id);
      if (!target) throw new Error(`未找到墙体: ${op.id}`);
      const dx = Math.round(op.dx);
      const dy = Math.round(op.dy);
      const nextWall: WallSegment = {
        ...target,
        a: { x: target.a.x + dx, y: target.a.y + dy },
        b: { x: target.b.x + dx, y: target.b.y + dy },
      };
      return {
        doc: {
          ...doc,
          walls: doc.walls.map((w) => (w.id === op.id ? nextWall : w)),
        },
        result: { op: op.type, id: op.id, a: nextWall.a, b: nextWall.b },
      };
    }

    case 'delete-wall': {
      if (!doc.walls.some((w) => w.id === op.id)) {
        throw new Error(`未找到墙体: ${op.id}`);
      }
      return {
        doc: {
          ...doc,
          walls: doc.walls.filter((w) => w.id !== op.id),
          openings: doc.openings.filter((openItem) => openItem.wallId !== op.id),
        },
        result: { op: op.type, id: op.id },
      };
    }

    case 'add-opening': {
      const wall = doc.walls.find((w) => w.id === op.wallId);
      if (!wall) throw new Error(`未找到墙体: ${op.wallId}`);
      const wallLen = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      if (wallLen < 350) throw new Error('墙体长度小于 350 mm，无法放置门窗');

      const defaultW =
        op.openingType === 'window' ? 1400 : op.openingType === 'sliding-door' ? 1500 : 850;
      const finalW = Math.max(250, Math.min(Math.round(op.widthMm ?? defaultW), Math.round(wallLen)));
      const clampedOffset = Math.max(0, Math.min(Math.round(op.offsetMm), Math.round(wallLen) - finalW));
      const id = op.id?.trim() || makeId('op');
      if (doc.openings.some((o) => o.id === id)) {
        throw new Error(`门窗 ID 已存在: ${id}`);
      }

      const opening: WallOpening = {
        id,
        wallId: op.wallId,
        type: op.openingType,
        offset: clampedOffset,
        width: finalW,
        swingSide: op.swingSide === -1 ? -1 : 1,
        hinge: op.hinge === 'end' ? 'end' : 'start',
      };
      return {
        doc: { ...doc, openings: [...doc.openings, opening] },
        result: { op: op.type, id, wallId: op.wallId, offset: clampedOffset, width: finalW },
      };
    }

    case 'update-opening': {
      const existing = doc.openings.find((o) => o.id === op.id);
      if (!existing) throw new Error(`未找到门窗: ${op.id}`);
      const wall = doc.walls.find((w) => w.id === existing.wallId);
      const wallLen = wall ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) : 5000;

      const nextWidth = Math.max(
        250,
        Math.min(Math.round(op.widthMm ?? existing.width), Math.max(250, Math.round(wallLen))),
      );
      const nextOffset = Math.max(
        0,
        Math.min(Math.round(op.offsetMm ?? existing.offset), Math.max(0, Math.round(wallLen) - nextWidth)),
      );
      const updated: WallOpening = {
        ...existing,
        type: op.openingType ?? existing.type,
        width: nextWidth,
        offset: nextOffset,
        swingSide: op.swingSide ?? existing.swingSide,
        hinge: op.hinge ?? existing.hinge,
      };
      return {
        doc: {
          ...doc,
          openings: doc.openings.map((o) => (o.id === op.id ? updated : o)),
        },
        result: { op: op.type, id: op.id, offset: nextOffset, width: nextWidth },
      };
    }

    case 'delete-opening': {
      if (!doc.openings.some((o) => o.id === op.id)) {
        throw new Error(`未找到门窗: ${op.id}`);
      }
      return {
        doc: {
          ...doc,
          openings: doc.openings.filter((o) => o.id !== op.id),
        },
        result: { op: op.type, id: op.id },
      };
    }

    case 'add-furniture': {
      const preset = op.presetId
        ? FURNITURE_PRESETS.find((p) => p.id === op.presetId)
        : undefined;
      if (op.presetId && !preset) {
        throw new Error(`未找到预设家具 ID: ${op.presetId}`);
      }
      const id = op.id?.trim() || makeId('furn');
      if (doc.furniture.some((f) => f.id === id)) {
        throw new Error(`家具 ID 已存在: ${id}`);
      }

      const swatch =
        FURNITURE_SWATCHES[op.swatchIndex ?? preset?.swatchIndex ?? 0] ?? FURNITURE_SWATCHES[0];
      const width = Math.max(80, Math.round(op.widthMm ?? preset?.width ?? 600));
      const depth = Math.max(80, Math.round(op.depthMm ?? preset?.depth ?? 600));
      const name = (op.name ?? preset?.name ?? '自定义方块').trim() || '自定义方块';

      const item: FurnitureItem = {
        id,
        name,
        category: op.category ?? preset?.category ?? 'custom',
        x: Math.round(op.x),
        y: Math.round(op.y),
        width,
        depth,
        rotation: normalizeAngle(op.rotation ?? 0),
        layer: op.layer ?? preset?.layer ?? 'solid',
        allowsTuckUnder: op.allowsTuckUnder ?? preset?.allowsTuckUnder ?? false,
        allowOverlap: Boolean(op.allowOverlap),
        color: swatch.color,
        strokeColor: swatch.strokeColor,
      };
      return {
        doc: { ...doc, furniture: [...doc.furniture, item] },
        result: { op: op.type, id, name: item.name, x: item.x, y: item.y, width, depth },
      };
    }

    case 'update-furniture': {
      const existing = doc.furniture.find((f) => f.id === op.id);
      if (!existing) throw new Error(`未找到家具: ${op.id}`);
      const swatch =
        op.swatchIndex !== undefined
          ? (FURNITURE_SWATCHES[op.swatchIndex] ?? null)
          : null;

      const updated: FurnitureItem = {
        ...existing,
        name: op.name !== undefined ? op.name.trim() || existing.name : existing.name,
        x: op.x !== undefined ? Math.round(op.x) : existing.x,
        y: op.y !== undefined ? Math.round(op.y) : existing.y,
        width:
          op.widthMm !== undefined ? Math.max(80, Math.round(op.widthMm)) : existing.width,
        depth:
          op.depthMm !== undefined ? Math.max(80, Math.round(op.depthMm)) : existing.depth,
        rotation:
          op.rotation !== undefined ? normalizeAngle(op.rotation) : existing.rotation,
        layer: op.layer ?? existing.layer,
        allowsTuckUnder:
          op.allowsTuckUnder !== undefined ? op.allowsTuckUnder : existing.allowsTuckUnder,
        allowOverlap:
          op.allowOverlap !== undefined ? op.allowOverlap : existing.allowOverlap,
        color: swatch ? swatch.color : existing.color,
        strokeColor: swatch ? swatch.strokeColor : existing.strokeColor,
      };
      return {
        doc: {
          ...doc,
          furniture: doc.furniture.map((f) => (f.id === op.id ? updated : f)),
        },
        result: {
          op: op.type,
          id: op.id,
          name: updated.name,
          x: updated.x,
          y: updated.y,
          rotation: updated.rotation,
        },
      };
    }

    case 'delete-furniture': {
      if (!doc.furniture.some((f) => f.id === op.id)) {
        throw new Error(`未找到家具: ${op.id}`);
      }
      return {
        doc: {
          ...doc,
          furniture: doc.furniture.filter((f) => f.id !== op.id),
        },
        result: { op: op.type, id: op.id },
      };
    }

    case 'set-orientation': {
      const nextOrientation: OrientationConfig | null = op.orientation
        ? {
            ...op.orientation,
            topAzimuthDeg:
              normalizeAngle(op.orientation.topAzimuthDeg) >= 360
                ? 0
                : Math.round(normalizeAngle(op.orientation.topAzimuthDeg) * 10) / 10,
          }
        : null;
      return {
        doc: { ...doc, orientation: nextOrientation },
        result: { op: op.type, orientation: nextOrientation },
      };
    }

    case 'set-unit': {
      return {
        doc: { ...doc, unit: op.unit },
        result: { op: op.type, unit: op.unit },
      };
    }

    case 'load-sample': {
      const tpl = SAMPLE_TEMPLATES.find((t) => t.id === op.templateId);
      if (!tpl) {
        throw new Error(
          `未找到示例模板: ${op.templateId}（可选: ${SAMPLE_TEMPLATES.map((t) => t.id).join(', ')}）`,
        );
      }
      const sample = tpl.createDocument();
      return {
        doc: { ...sample, unit: doc.unit },
        result: { op: op.type, templateId: tpl.id },
      };
    }

    case 'clear': {
      const keepUnderlay = op.keepUnderlay ?? true;
      return {
        doc: {
          ...doc,
          walls: [],
          openings: [],
          furniture: [],
          underlay: keepUnderlay ? doc.underlay : null,
        },
        result: { op: op.type, keepUnderlay },
      };
    }
  }
}

export function applyDocumentOps(
  doc: FloorPlanDocument,
  ops: DocumentOp[],
): { doc: FloorPlanDocument; results: Array<Record<string, unknown>> } {
  let current = doc;
  const results: Array<Record<string, unknown>> = [];
  for (const op of ops) {
    const step = applyDocumentOp(current, op);
    current = step.doc;
    results.push(step.result);
  }
  return { doc: current, results };
}
