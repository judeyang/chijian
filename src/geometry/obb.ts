import type {
  FurnitureItem,
  Point,
  WallOpening,
  WallSegment,
} from '../types/floorplan';
import { degToRad } from './units';

export interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface DoorSwingGeometry {
  hingePoint: Point;
  latchPoint: Point;
  openTipPoint: Point;
  arcPath: string;
  swingPolygon: Point[];
  width: number;
}

export function getFurnitureCorners(
  item: FurnitureItem,
  insetMm = 0,
): [Point, Point, Point, Point] {
  const hw = Math.max(1, item.width / 2 - insetMm);
  const hd = Math.max(1, item.depth / 2 - insetMm);
  const rad = degToRad(item.rotation);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotateOffset = (lx: number, ly: number): Point => ({
    x: item.x + lx * cos - ly * sin,
    y: item.y + lx * sin + ly * cos,
  });

  return [
    rotateOffset(-hw, -hd),
    rotateOffset(hw, -hd),
    rotateOffset(hw, hd),
    rotateOffset(-hw, hd),
  ];
}

export function getPolygonAABB(pts: Point[]): AABB {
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
  return { minX, minY, maxX, maxY };
}

function aabbOverlap(a: AABB, b: AABB): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

export function polygonsIntersectSAT(polyA: Point[], polyB: Point[]): boolean {
  if (polyA.length < 3 || polyB.length < 3) return false;
  if (!aabbOverlap(getPolygonAABB(polyA), getPolygonAABB(polyB))) {
    return false;
  }

  const checkAxes = (poly: Point[]): boolean => {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const len = Math.hypot(ex, ey);
      if (len < 1e-6) continue;
      const ax = -ey / len;
      const ay = ex / len;

      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of polyA) {
        const proj = p.x * ax + p.y * ay;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }

      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of polyB) {
        const proj = p.x * ax + p.y * ay;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      if (maxA <= minB + 1e-4 || maxB <= minA + 1e-4) {
        return false;
      }
    }
    return true;
  };

  return checkAxes(polyA) && checkAxes(polyB);
}

export function obbIntersectsObb(
  a: FurnitureItem,
  b: FurnitureItem,
  toleranceMm = 2,
): boolean {
  const halfTol = toleranceMm / 2;
  const polyA = getFurnitureCorners(a, halfTol);
  const polyB = getFurnitureCorners(b, halfTol);
  return polygonsIntersectSAT(polyA, polyB);
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point, b: Point, p: Point): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 1e-6 &&
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    p.y >= Math.min(a.y, b.y) - 1e-6 &&
    p.y <= Math.max(a.y, b.y) + 1e-6
  );
}

export function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);

  if (
    ((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6)) &&
    ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6))
  ) {
    return true;
  }

  if (Math.abs(o1) <= 1e-6 && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= 1e-6 && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= 1e-6 && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= 1e-6 && onSegment(b1, b2, a2)) return true;

  return false;
}

export function pointInConvexOrSimplePolygon(pt: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function segmentIntersectsPolygon(a: Point, b: Point, poly: Point[]): boolean {
  if (poly.length < 3) return false;
  if (pointInConvexOrSimplePolygon(a, poly) || pointInConvexOrSimplePolygon(b, poly)) {
    return true;
  }
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    if (segmentsIntersect(a, b, p1, p2)) {
      return true;
    }
  }
  return false;
}

export function getDoorSwingGeometry(
  wall: WallSegment,
  opening: WallOpening,
): DoorSwingGeometry | null {
  if (opening.type !== 'swing-door') return null;

  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 20) return null;

  const startOff = Math.max(0, Math.min(opening.offset, len));
  const endOff = Math.max(startOff, Math.min(opening.offset + opening.width, len));
  const w = endOff - startOff;
  if (w < 40) return null;

  const tx = dx / len;
  const ty = dy / len;
  const nx = -ty * opening.swingSide;
  const ny = tx * opening.swingSide;

  const startPt: Point = {
    x: wall.a.x + tx * startOff,
    y: wall.a.y + ty * startOff,
  };
  const endPt: Point = {
    x: wall.a.x + tx * endOff,
    y: wall.a.y + ty * endOff,
  };

  const hingePoint = opening.hinge === 'start' ? startPt : endPt;
  const latchPoint = opening.hinge === 'start' ? endPt : startPt;
  const dirToLatch: Point =
    opening.hinge === 'start' ? { x: tx, y: ty } : { x: -tx, y: -ty };

  const openTipPoint: Point = {
    x: hingePoint.x + nx * w,
    y: hingePoint.y + ny * w,
  };

  const cross = dirToLatch.x * ny - dirToLatch.y * nx;
  const sweepFlag = cross > 0 ? 1 : 0;
  const arcPath = `M ${hingePoint.x.toFixed(1)} ${hingePoint.y.toFixed(1)} L ${latchPoint.x.toFixed(1)} ${latchPoint.y.toFixed(1)} A ${w.toFixed(1)} ${w.toFixed(1)} 0 0 ${sweepFlag} ${openTipPoint.x.toFixed(1)} ${openTipPoint.y.toFixed(1)} Z`;

  // Inset convex approximation of the quarter-circle swing area to avoid jamb false positives
  const margin = Math.min(8, w * 0.08);
  const r = Math.max(12, w - margin * 2);
  const base: Point = {
    x: hingePoint.x + (dirToLatch.x + nx) * margin,
    y: hingePoint.y + (dirToLatch.y + ny) * margin,
  };

  const swingPolygon: Point[] = [base];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * (Math.PI / 2);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    swingPolygon.push({
      x: base.x + (dirToLatch.x * c + nx * s) * r,
      y: base.y + (dirToLatch.y * c + ny * s) * r,
    });
  }

  return {
    hingePoint,
    latchPoint,
    openTipPoint,
    arcPath,
    swingPolygon,
    width: w,
  };
}

export function obbIntersectsDoorSwing(
  item: FurnitureItem,
  wall: WallSegment,
  opening: WallOpening,
): boolean {
  const geom = getDoorSwingGeometry(wall, opening);
  if (!geom) return false;
  const corners = getFurnitureCorners(item, 2);
  return polygonsIntersectSAT(corners, geom.swingPolygon);
}
