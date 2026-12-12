import type {
  FloorPlanDocument,
  FurnitureItem,
  Point,
} from '../types/floorplan';
import { canItemsOverlapByLayer } from './conflicts';
import { getFurnitureCorners } from './obb';
import { degToRad } from './units';

export type ClearanceDirection = 'top' | 'bottom' | 'left' | 'right';

export type ClearanceSeverity = 'tight' | 'narrow' | 'comfortable';

export interface ClearanceMeasurement {
  direction: ClearanceDirection;
  from: Point;
  to: Point;
  distanceMm: number;
  targetKind: 'wall' | 'furniture';
  targetLabel?: string;
  severity: ClearanceSeverity;
}

function raySegmentIntersect(
  origin: Point,
  dir: Point,
  segA: Point,
  segB: Point,
): number | null {
  const sx = segB.x - segA.x;
  const sy = segB.y - segA.y;
  const denom = dir.x * sy - dir.y * sx;
  if (Math.abs(denom) < 1e-7) return null;

  const qpx = segA.x - origin.x;
  const qpy = segA.y - origin.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dir.y - qpy * dir.x) / denom;

  if (t >= -0.5 && u >= -1e-4 && u <= 1 + 1e-4) {
    return Math.max(0, t);
  }
  return null;
}

const RAY_OFFSETS = [-0.84, -0.42, 0, 0.42, 0.84];

export function computeClearances(
  target: FurnitureItem,
  doc: FloorPlanDocument,
): ClearanceMeasurement[] {
  const rad = degToRad(target.rotation);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotateVec = (lx: number, ly: number): Point => ({
    x: lx * cos - ly * sin,
    y: lx * sin + ly * cos,
  });

  const hw = target.width / 2;
  const hd = target.depth / 2;

  const faces: Array<{
    direction: ClearanceDirection;
    normal: Point;
    tangent: Point;
    faceOffset: number;
    edgeHalf: number;
  }> = [
    {
      direction: 'top',
      normal: rotateVec(0, -1),
      tangent: rotateVec(1, 0),
      faceOffset: hd,
      edgeHalf: hw,
    },
    {
      direction: 'bottom',
      normal: rotateVec(0, 1),
      tangent: rotateVec(1, 0),
      faceOffset: hd,
      edgeHalf: hw,
    },
    {
      direction: 'left',
      normal: rotateVec(-1, 0),
      tangent: rotateVec(0, 1),
      faceOffset: hw,
      edgeHalf: hd,
    },
    {
      direction: 'right',
      normal: rotateVec(1, 0),
      tangent: rotateVec(0, 1),
      faceOffset: hw,
      edgeHalf: hd,
    },
  ];

  // Precompute obstacle edges
  const otherFurnitureEdges: Array<{
    a: Point;
    b: Point;
    name: string;
  }> = [];

  for (const other of doc.furniture) {
    if (other.id === target.id) continue;
    if (other.layer === 'floor') continue;
    if (canItemsOverlapByLayer(target, other)) continue;
    const corners = getFurnitureCorners(other, 0);
    for (let i = 0; i < 4; i++) {
      otherFurnitureEdges.push({
        a: corners[i],
        b: corners[(i + 1) % 4],
        name: other.name,
      });
    }
  }

  const results: ClearanceMeasurement[] = [];

  for (const face of faces) {
    let bestHit: {
      distanceMm: number;
      from: Point;
      to: Point;
      targetKind: 'wall' | 'furniture';
      targetLabel?: string;
    } | null = null;

    for (const u of RAY_OFFSETS) {
      const origin: Point = {
        x: target.x + face.normal.x * face.faceOffset + face.tangent.x * (face.edgeHalf * u),
        y: target.y + face.normal.y * face.faceOffset + face.tangent.y * (face.edgeHalf * u),
      };

      let rayMinDist = Infinity;
      let rayKind: 'wall' | 'furniture' = 'wall';
      let rayLabel: string | undefined;

      for (const wall of doc.walls) {
        const d = raySegmentIntersect(origin, face.normal, wall.a, wall.b);
        if (d !== null && d < rayMinDist) {
          rayMinDist = d;
          rayKind = 'wall';
          rayLabel = undefined;
        }
      }

      for (const edge of otherFurnitureEdges) {
        const d = raySegmentIntersect(origin, face.normal, edge.a, edge.b);
        if (d !== null && d < rayMinDist) {
          rayMinDist = d;
          rayKind = 'furniture';
          rayLabel = edge.name;
        }
      }

      // Skip flush rays (< 1mm) so partial flush items (like a nightstand next to a bed)
      // still report the real clearance along the open side of the edge.
      if (rayMinDist >= 1 && rayMinDist < 25000) {
        if (!bestHit || rayMinDist < bestHit.distanceMm) {
          bestHit = {
            distanceMm: rayMinDist,
            from: origin,
            to: {
              x: origin.x + face.normal.x * rayMinDist,
              y: origin.y + face.normal.y * rayMinDist,
            },
            targetKind: rayKind,
            targetLabel: rayLabel,
          };
        }
      }
    }

    if (bestHit) {
      const d = Math.round(bestHit.distanceMm);
      const severity: ClearanceSeverity =
        d < 100 ? 'tight' : d < 600 ? 'narrow' : 'comfortable';
      const worldDir: ClearanceDirection =
        Math.abs(face.normal.x) > Math.abs(face.normal.y)
          ? face.normal.x >= 0
            ? 'right'
            : 'left'
          : face.normal.y >= 0
            ? 'bottom'
            : 'top';
      results.push({
        direction: worldDir,
        from: bestHit.from,
        to: bestHit.to,
        distanceMm: d,
        targetKind: bestHit.targetKind,
        targetLabel: bestHit.targetLabel,
        severity,
      });
    }
  }

  const order: Record<ClearanceDirection, number> = {
    top: 0,
    bottom: 1,
    left: 2,
    right: 3,
  };
  results.sort((a, b) => order[a.direction] - order[b.direction]);
  return results;
}
