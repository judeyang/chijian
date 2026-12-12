import type { FloorPlanDocument, Point, WallSegment } from '../types/floorplan';
import { getFurnitureCorners } from './obb';
import { getPolygonCentroid, polygonAreaMm2 } from './rooms';
import { degToRad, normalizeAngle } from './units';

export interface DirectionLabel {
  deg: number;
  label: string;
}

export interface BaguaCell {
  row: 0 | 1 | 2;
  col: 0 | 1 | 2;
  num: number;
  gua: string;
  element: string;
  dir: string;
  tint: string;
  accent: string;
}

/**
 * Standard Later Heaven Bagua (后天八卦九宫):
 * Unrotated chart has South (9 离) at top (-Y), North (1 坎) at bottom (+Y),
 * East (3 震) on the left (-X), West (7 兑) on the right (+X).
 */
export const BAGUA_CELLS: BaguaCell[] = [
  {
    row: 0,
    col: 0,
    num: 4,
    gua: '巽',
    element: '木',
    dir: '东南',
    tint: 'rgba(77, 115, 88, 0.08)',
    accent: '#3F6E4E',
  },
  {
    row: 0,
    col: 1,
    num: 9,
    gua: '离',
    element: '火',
    dir: '正南',
    tint: 'rgba(201, 64, 58, 0.08)',
    accent: '#B53832',
  },
  {
    row: 0,
    col: 2,
    num: 2,
    gua: '坤',
    element: '土',
    dir: '西南',
    tint: 'rgba(184, 134, 45, 0.08)',
    accent: '#9A6E1C',
  },
  {
    row: 1,
    col: 0,
    num: 3,
    gua: '震',
    element: '木',
    dir: '正东',
    tint: 'rgba(77, 115, 88, 0.08)',
    accent: '#3F6E4E',
  },
  {
    row: 1,
    col: 1,
    num: 5,
    gua: '中宫',
    element: '土',
    dir: '中心',
    tint: 'rgba(184, 134, 45, 0.07)',
    accent: '#8D6720',
  },
  {
    row: 1,
    col: 2,
    num: 7,
    gua: '兑',
    element: '金',
    dir: '正西',
    tint: 'rgba(104, 118, 130, 0.08)',
    accent: '#53626E',
  },
  {
    row: 2,
    col: 0,
    num: 8,
    gua: '艮',
    element: '土',
    dir: '东北',
    tint: 'rgba(184, 134, 45, 0.08)',
    accent: '#9A6E1C',
  },
  {
    row: 2,
    col: 1,
    num: 1,
    gua: '坎',
    element: '水',
    dir: '正北',
    tint: 'rgba(29, 91, 102, 0.09)',
    accent: '#1D5B66',
  },
  {
    row: 2,
    col: 2,
    num: 6,
    gua: '乾',
    element: '金',
    dir: '西北',
    tint: 'rgba(104, 118, 130, 0.08)',
    accent: '#53626E',
  },
];

const DIRECTION_NAMES = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'] as const;

export function azimuthToDirectionName(deg: number): string {
  const norm = normalizeAngle(deg);
  const idx = Math.floor((norm + 22.5) / 45) % 8;
  return DIRECTION_NAMES[idx];
}

export function formatAzimuthSummary(deg: number): string {
  const norm = Math.round(normalizeAngle(deg) * 10) / 10;
  const rounded = Number.isInteger(norm) ? String(norm) : norm.toFixed(1);
  return `${azimuthToDirectionName(norm)} ${rounded}°`;
}

export function computeTopAzimuthFromCanvasDeg(
  refCanvasDeg: number,
  measuredAzimuthDeg: number,
): number {
  const top = normalizeAngle(measuredAzimuthDeg + (270 - refCanvasDeg));
  const rounded = Math.round(top * 10) / 10;
  return rounded >= 360 ? 0 : rounded;
}

export function computeRefAzimuthFromTop(
  refCanvasDeg: number,
  topAzimuthDeg: number,
): number {
  const ref = normalizeAngle(topAzimuthDeg + (refCanvasDeg - 270));
  const rounded = Math.round(ref * 10) / 10;
  return rounded >= 360 ? 0 : rounded;
}

export function computeWallOutwardNormal(
  wall: WallSegment,
  houseCenter: Point,
): { mid: Point; normalDeg: number } {
  const mid = {
    x: Math.round((wall.a.x + wall.b.x) / 2),
    y: Math.round((wall.a.y + wall.b.y) / 2),
  };
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) {
    return { mid, normalDeg: 270 };
  }
  const tx = dx / len;
  const ty = dy / len;
  // Two unit normal candidates perpendicular to the wall
  const n1 = { x: -ty, y: tx };
  const n2 = { x: ty, y: -tx };
  const outVec = { x: mid.x - houseCenter.x, y: mid.y - houseCenter.y };
  const dot1 = outVec.x * n1.x + outVec.y * n1.y;
  const dot2 = outVec.x * n2.x + outVec.y * n2.y;
  const chosen = dot1 >= dot2 ? n1 : n2;
  const normalDeg = Math.round(normalizeAngle((Math.atan2(chosen.y, chosen.x) * 180) / Math.PI) * 10) / 10;
  return {
    mid,
    normalDeg: normalDeg >= 360 ? 0 : normalDeg,
  };
}

/**
 * Given a user-drawn reference vector p1 -> p2 in canvas coordinates (+X right, +Y down)
 * whose real-world compass bearing is `measuredAzimuthDeg` (0=N, 90=E, 180=S, 270=W),
 * returns the real-world azimuth corresponding to canvas TOP (-Y, i.e. canvas angle 270 deg).
 */
export function computeTopAzimuthFromReference(
  p1: Point,
  p2: Point,
  measuredAzimuthDeg: number,
): number {
  const refCanvasDeg = normalizeAngle((Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI);
  return computeTopAzimuthFromCanvasDeg(refCanvasDeg, measuredAzimuthDeg);
}

export function getPageEdgeAzimuths(topAzimuthDeg: number): {
  top: DirectionLabel;
  right: DirectionLabel;
  bottom: DirectionLabel;
  left: DirectionLabel;
} {
  const mk = (offset: number): DirectionLabel => {
    const deg = Math.round(normalizeAngle(topAzimuthDeg + offset) * 10) / 10;
    const clean = deg >= 360 ? 0 : deg;
    return {
      deg: clean,
      label: formatAzimuthSummary(clean),
    };
  };
  return {
    top: mk(0),
    right: mk(90),
    bottom: mk(180),
    left: mk(270),
  };
}

/**
 * Converts a compass azimuth (0=N, 90=E, 180=S, 270=W) into canvas radians
 * (+X right = 0, +Y down = +PI/2, -Y top = 3*PI/2).
 */
export function azimuthToCanvasRad(azimuthDeg: number, topAzimuthDeg: number): number {
  return degToRad(normalizeAngle(270 + (azimuthDeg - topAzimuthDeg)));
}

/**
 * Clockwise SVG/Canvas rotation (in degrees) needed to align the standard Bagua chart
 * (South=top/180°) with the floorplan's orientation.
 */
export function getBaguaRotationDeg(topAzimuthDeg: number): number {
  const rot = Math.round(normalizeAngle(180 - topAzimuthDeg) * 10) / 10;
  return rot >= 360 ? 0 : rot;
}

export function computeHouseCenter(
  doc: FloorPlanDocument,
  rooms: Point[][],
): { center: Point; isCustom: boolean; basis: string } {
  if (doc.orientation?.customCenter) {
    return {
      center: doc.orientation.customCenter,
      isCustom: true,
      basis: '手动指定的全屋中心点',
    };
  }

  if (rooms.length > 0) {
    let totalArea = 0;
    let sumX = 0;
    let sumY = 0;
    for (const poly of rooms) {
      const area = polygonAreaMm2(poly);
      if (area <= 0) continue;
      const c = getPolygonCentroid(poly);
      totalArea += area;
      sumX += c.x * area;
      sumY += c.y * area;
    }
    if (totalArea > 0) {
      return {
        center: {
          x: Math.round(sumX / totalArea),
          y: Math.round(sumY / totalArea),
        },
        isCustom: false,
        basis: '基于封闭户型轮廓的几何重心',
      };
    }
  }

  const includeBounds = (pts: Point[]): Point | null => {
    if (pts.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return {
      x: Math.round((minX + maxX) / 2),
      y: Math.round((minY + maxY) / 2),
    };
  };

  if (doc.walls.length > 0) {
    const wallCenter = includeBounds(doc.walls.flatMap((w) => [w.a, w.b]));
    if (wallCenter) {
      return {
        center: wallCenter,
        isCustom: false,
        basis: '基于墙体轮廓包围盒中心',
      };
    }
  }

  if (doc.furniture.length > 0) {
    const furnCenter = includeBounds(
      doc.furniture.flatMap((f) => getFurnitureCorners(f, 0)),
    );
    if (furnCenter) {
      return {
        center: furnCenter,
        isCustom: false,
        basis: '基于家具分布中心',
      };
    }
  }

  if (doc.underlay && doc.underlay.visible) {
    const u = doc.underlay;
    return {
      center: {
        x: Math.round(u.x + (u.naturalWidth * u.mmPerPixel) / 2),
        y: Math.round(u.y + (u.naturalHeight * u.mmPerPixel) / 2),
      },
      isCustom: false,
      basis: '基于底图中心位置',
    };
  }

  return {
    center: { x: 1900, y: 1700 },
    isCustom: false,
    basis: '默认参考中心点',
  };
}

/**
 * Computes the square side length (mm) for the rotated 3x3 Bagua grid so it
 * comfortably covers all walls and furniture around `center`.
 */
export function computeBaguaGridSize(
  doc: FloorPlanDocument,
  center: Point,
  baguaRotationDeg: number,
): number {
  const pts: Point[] = [];
  for (const w of doc.walls) {
    pts.push(w.a, w.b);
  }
  for (const f of doc.furniture) {
    pts.push(...getFurnitureCorners(f, 0));
  }
  if (pts.length === 0 && doc.underlay && doc.underlay.visible) {
    const u = doc.underlay;
    const uw = u.naturalWidth * u.mmPerPixel;
    const uh = u.naturalHeight * u.mmPerPixel;
    pts.push(
      { x: u.x, y: u.y },
      { x: u.x + uw, y: u.y },
      { x: u.x + uw, y: u.y + uh },
      { x: u.x, y: u.y + uh },
    );
  }

  if (pts.length === 0) return 4800;

  const rad = degToRad(-baguaRotationDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let maxExtent = 0;

  for (const p of pts) {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const rx = Math.abs(dx * cos - dy * sin);
    const ry = Math.abs(dx * sin + dy * cos);
    if (rx > maxExtent) maxExtent = rx;
    if (ry > maxExtent) maxExtent = ry;
  }

  return Math.max(2400, Math.ceil(maxExtent * 2 * 1.15));
}

export function getRotatedSquareCorners(
  center: Point,
  sizeMm: number,
  rotationDeg: number,
): Point[] {
  const half = sizeMm / 2;
  const rad = degToRad(rotationDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rot = (lx: number, ly: number): Point => ({
    x: center.x + lx * cos - ly * sin,
    y: center.y + lx * sin + ly * cos,
  });
  return [rot(-half, -half), rot(half, -half), rot(half, half), rot(-half, half)];
}
