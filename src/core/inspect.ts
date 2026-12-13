import {
  computeClearances,
  type ClearanceDirection,
  type ClearanceMeasurement,
} from '../geometry/clearances';
import { evaluateAllConflicts, type ConflictInfo } from '../geometry/conflicts';
import {
  computeHouseCenter,
  formatAzimuthSummary,
  getPageEdgeAzimuths,
} from '../geometry/orientation';
import { getPolygonCentroid, polygonAreaMm2 } from '../geometry/rooms';
import { detectClosedRooms } from '../geometry/rooms';
import { normalizeAngle } from '../geometry/units';
import type {
  FloorPlanDocument,
  FurnitureItem,
  Point,
  WallOpening,
  WallSegment,
} from '../types/floorplan';

export interface InspectIssue {
  severity: 'error' | 'warn';
  kind:
    | 'overlap'
    | 'blocking-door'
    | 'crosses-wall'
    | 'out-of-bounds'
    | 'tight-clearance'
    | 'narrow-clearance';
  itemId: string;
  itemName: string;
  message: string;
  distanceMm?: number;
  direction?: ClearanceDirection;
  targetLabel?: string;
}

export interface InspectedRoom {
  index: number;
  areaM2: number;
  centroid: Point;
  bounds: { minX: number; minY: number; maxX: number; maxY: number; widthMm: number; depthMm: number };
  vertices: Point[];
}

export interface InspectedWall {
  id: string;
  a: Point;
  b: Point;
  lengthMm: number;
  angleDeg: number;
}

export interface InspectedFurniture {
  id: string;
  name: string;
  x: number;
  y: number;
  widthMm: number;
  depthMm: number;
  rotationDeg: number;
  layer: FurnitureItem['layer'];
  allowOverlap: boolean;
  allowsTuckUnder: boolean;
  conflict: ConflictInfo;
  clearances: Record<ClearanceDirection, ClearanceMeasurement | null>;
}

export interface FloorPlanReport {
  summary: {
    unit: FloorPlanDocument['unit'];
    roomCount: number;
    totalAreaM2: number;
    wallCount: number;
    openingCount: number;
    furnitureCount: number;
    errorCount: number;
    warnCount: number;
    passed: boolean;
    houseCenter: Point;
    orientation: {
      topAzimuthDeg: number;
      topLabel: string;
      rightLabel: string;
      bottomLabel: string;
      leftLabel: string;
      referenceNote?: string;
    } | null;
  };
  rooms: InspectedRoom[];
  walls: InspectedWall[];
  openings: WallOpening[];
  furniture: InspectedFurniture[];
  issues: InspectIssue[];
}

const DIRECTION_CN: Record<ClearanceDirection, string> = {
  top: '上方',
  bottom: '下方',
  left: '左侧',
  right: '右侧',
};

function wallAngleDeg(w: WallSegment): number {
  const raw = (Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI;
  const norm = Math.round(normalizeAngle(raw) * 10) / 10;
  return norm >= 360 ? 0 : norm;
}

export function inspectFloorPlan(
  doc: FloorPlanDocument,
  options?: { minPassageMm?: number },
): FloorPlanReport {
  const minPassageMm = Math.max(100, Math.round(options?.minPassageMm ?? 600));
  const rawRooms = detectClosedRooms(doc.walls);
  const conflicts = evaluateAllConflicts(doc, rawRooms);
  const centerInfo = computeHouseCenter(doc, rawRooms);

  const inspectedRooms: InspectedRoom[] = rawRooms.map((poly, idx) => {
    const areaMm2 = polygonAreaMm2(poly);
    const centroid = getPolygonCentroid(poly);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of poly) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    return {
      index: idx + 1,
      areaM2: Number((areaMm2 / 1_000_000).toFixed(2)),
      centroid: { x: Math.round(centroid.x), y: Math.round(centroid.y) },
      bounds: {
        minX: Math.round(minX),
        minY: Math.round(minY),
        maxX: Math.round(maxX),
        maxY: Math.round(maxY),
        widthMm: Math.round(maxX - minX),
        depthMm: Math.round(maxY - minY),
      },
      vertices: poly,
    };
  });

  const inspectedWalls: InspectedWall[] = doc.walls.map((w) => ({
    id: w.id,
    a: w.a,
    b: w.b,
    lengthMm: Math.round(Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y)),
    angleDeg: wallAngleDeg(w),
  }));

  const issues: InspectIssue[] = [];
  const inspectedFurniture: InspectedFurniture[] = doc.furniture.map((item) => {
    const conflict = conflicts[item.id] ?? {
      itemId: item.id,
      overlappingIds: [],
      overlappingNames: [],
      crossesWall: false,
      outOfBounds: false,
      blockingDoorIds: [],
      hasWarning: false,
      reasons: [],
    };

    if (conflict.overlappingIds.length > 0) {
      issues.push({
        severity: 'error',
        kind: 'overlap',
        itemId: item.id,
        itemName: item.name,
        message: `「${item.name}」与「${Array.from(new Set(conflict.overlappingNames)).join('、')}」发生重叠`,
      });
    }
    if (conflict.blockingDoorIds.length > 0) {
      issues.push({
        severity: 'error',
        kind: 'blocking-door',
        itemId: item.id,
        itemName: item.name,
        message: `「${item.name}」压入平开门开启扇区 (${conflict.blockingDoorIds.join(', ')})`,
      });
    }
    if (conflict.crossesWall) {
      issues.push({
        severity: 'error',
        kind: 'crosses-wall',
        itemId: item.id,
        itemName: item.name,
        message: `「${item.name}」穿过墙体线`,
      });
    }
    if (conflict.outOfBounds) {
      issues.push({
        severity: 'error',
        kind: 'out-of-bounds',
        itemId: item.id,
        itemName: item.name,
        message: `「${item.name}」超出封闭房间边界`,
      });
    }

    const clearances: Record<ClearanceDirection, ClearanceMeasurement | null> = {
      top: null,
      bottom: null,
      left: null,
      right: null,
    };

    if (item.layer !== 'floor') {
      const measurements = computeClearances(item, doc);
      for (const m of measurements) {
        clearances[m.direction] = m;
        // Skip 0mm clearances against wall or furniture where flush placement is intentional
        // (<= 2mm is flush; > 2mm and < 100mm is awkward tight gap)
        if (m.distanceMm > 2 && m.distanceMm < 100) {
          issues.push({
            severity: 'error',
            kind: 'tight-clearance',
            itemId: item.id,
            itemName: item.name,
            direction: m.direction,
            distanceMm: m.distanceMm,
            targetLabel: m.targetLabel,
            message: `「${item.name}」${DIRECTION_CN[m.direction]}距${m.targetLabel ?? '障碍物'}仅 ${Math.round(m.distanceMm)} mm (<10 cm 极窄缝隙)`,
          });
        } else if (m.distanceMm >= 100 && m.distanceMm < minPassageMm) {
          issues.push({
            severity: 'warn',
            kind: 'narrow-clearance',
            itemId: item.id,
            itemName: item.name,
            direction: m.direction,
            distanceMm: m.distanceMm,
            targetLabel: m.targetLabel,
            message: `「${item.name}」${DIRECTION_CN[m.direction]}距${m.targetLabel ?? '障碍物'}仅 ${Math.round(m.distanceMm)} mm (小于期望过道 ${minPassageMm} mm)`,
          });
        }
      }
    }

    return {
      id: item.id,
      name: item.name,
      x: item.x,
      y: item.y,
      widthMm: item.width,
      depthMm: item.depth,
      rotationDeg: item.rotation,
      layer: item.layer,
      allowOverlap: item.allowOverlap,
      allowsTuckUnder: Boolean(item.allowsTuckUnder),
      conflict,
      clearances,
    };
  });

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warn').length;
  const totalAreaM2 = Number(
    inspectedRooms.reduce((sum, r) => sum + r.areaM2, 0).toFixed(2),
  );

  let orientationSummary: FloorPlanReport['summary']['orientation'] = null;
  if (doc.orientation) {
    const edges = getPageEdgeAzimuths(doc.orientation.topAzimuthDeg);
    orientationSummary = {
      topAzimuthDeg: doc.orientation.topAzimuthDeg,
      topLabel: formatAzimuthSummary(doc.orientation.topAzimuthDeg),
      rightLabel: edges.right.label,
      bottomLabel: edges.bottom.label,
      leftLabel: edges.left.label,
      referenceNote: doc.orientation.referenceNote,
    };
  }

  return {
    summary: {
      unit: doc.unit,
      roomCount: inspectedRooms.length,
      totalAreaM2,
      wallCount: inspectedWalls.length,
      openingCount: doc.openings.length,
      furnitureCount: inspectedFurniture.length,
      errorCount,
      warnCount,
      passed: errorCount === 0 && warnCount === 0,
      houseCenter: centerInfo.center,
      orientation: orientationSummary,
    },
    rooms: inspectedRooms,
    walls: inspectedWalls,
    openings: doc.openings,
    furniture: inspectedFurniture,
    issues,
  };
}
