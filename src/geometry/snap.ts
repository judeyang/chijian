import type {
  FloorPlanDocument,
  FurnitureItem,
  Point,
  WallSegment,
} from '../types/floorplan';
import { getFurnitureCorners, getPolygonAABB } from './obb';

export interface SnapGuide {
  a: Point;
  b: Point;
}

export function snapFurniturePosition(
  candidate: FurnitureItem,
  doc: FloorPlanDocument,
  thresholdMm: number,
): { x: number; y: number; guides: SnapGuide[] } {
  const aabb = getPolygonAABB(getFurnitureCorners(candidate, 0));
  const candCenterX = (aabb.minX + aabb.maxX) / 2;
  const candCenterY = (aabb.minY + aabb.maxY) / 2;

  interface TargetLine {
    coord: number;
    spanMin: number;
    spanMax: number;
  }

  const xTargets: TargetLine[] = [];
  const yTargets: TargetLine[] = [];

  for (const wall of doc.walls) {
    const minX = Math.min(wall.a.x, wall.b.x);
    const maxX = Math.max(wall.a.x, wall.b.x);
    const minY = Math.min(wall.a.y, wall.b.y);
    const maxY = Math.max(wall.a.y, wall.b.y);

    if (Math.abs(wall.a.x - wall.b.x) < 12) {
      xTargets.push({ coord: (wall.a.x + wall.b.x) / 2, spanMin: minY, spanMax: maxY });
    }
    if (Math.abs(wall.a.y - wall.b.y) < 12) {
      yTargets.push({ coord: (wall.a.y + wall.b.y) / 2, spanMin: minX, spanMax: maxX });
    }
  }

  for (const other of doc.furniture) {
    if (other.id === candidate.id) continue;
    const ob = getPolygonAABB(getFurnitureCorners(other, 0));
    const ocx = (ob.minX + ob.maxX) / 2;
    const ocy = (ob.minY + ob.maxY) / 2;

    xTargets.push(
      { coord: ob.minX, spanMin: ob.minY, spanMax: ob.maxY },
      { coord: ob.maxX, spanMin: ob.minY, spanMax: ob.maxY },
      { coord: ocx, spanMin: ob.minY, spanMax: ob.maxY },
    );
    yTargets.push(
      { coord: ob.minY, spanMin: ob.minX, spanMax: ob.maxX },
      { coord: ob.maxY, spanMin: ob.minX, spanMax: ob.maxX },
      { coord: ocy, spanMin: ob.minX, spanMax: ob.maxX },
    );
  }

  let bestDx = 0;
  let bestXDist = thresholdMm;
  let bestXTarget: TargetLine | null = null;

  for (const candX of [aabb.minX, aabb.maxX, candCenterX]) {
    for (const target of xTargets) {
      const diff = target.coord - candX;
      const absDiff = Math.abs(diff);
      if (absDiff < bestXDist) {
        bestXDist = absDiff;
        bestDx = diff;
        bestXTarget = target;
      }
    }
  }

  let bestDy = 0;
  let bestYDist = thresholdMm;
  let bestYTarget: TargetLine | null = null;

  for (const candY of [aabb.minY, aabb.maxY, candCenterY]) {
    for (const target of yTargets) {
      const diff = target.coord - candY;
      const absDiff = Math.abs(diff);
      if (absDiff < bestYDist) {
        bestYDist = absDiff;
        bestDy = diff;
        bestYTarget = target;
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (bestXTarget) {
    guides.push({
      a: {
        x: bestXTarget.coord,
        y: Math.min(bestXTarget.spanMin, aabb.minY + bestDy) - 200,
      },
      b: {
        x: bestXTarget.coord,
        y: Math.max(bestXTarget.spanMax, aabb.maxY + bestDy) + 200,
      },
    });
  }
  if (bestYTarget) {
    guides.push({
      a: {
        x: Math.min(bestYTarget.spanMin, aabb.minX + bestDx) - 200,
        y: bestYTarget.coord,
      },
      b: {
        x: Math.max(bestYTarget.spanMax, aabb.maxX + bestDx) + 200,
        y: bestYTarget.coord,
      },
    });
  }

  let snappedX = Math.round(candidate.x + bestDx);
  let snappedY = Math.round(candidate.y + bestDy);

  // Angled wall flush snapping when candidate rotation aligns within 2 degrees
  if (bestXTarget === null && bestYTarget === null) {
    const movedCandidate: FurnitureItem = { ...candidate, x: snappedX, y: snappedY };
    const corners = getFurnitureCorners(movedCandidate, 0);

    for (const wall of doc.walls) {
      const wx = wall.b.x - wall.a.x;
      const wy = wall.b.y - wall.a.y;
      const wLen = Math.hypot(wx, wy);
      if (wLen < 100) continue;
      // Skip strictly horizontal/vertical walls already handled above
      if (Math.abs(wx) < 12 || Math.abs(wy) < 12) continue;

      const wallDeg = ((Math.atan2(wy, wx) * 180) / Math.PI + 360) % 90;
      const itemDeg = ((candidate.rotation % 90) + 90) % 90;
      const diffDeg = Math.min(Math.abs(wallDeg - itemDeg), 90 - Math.abs(wallDeg - itemDeg));
      if (diffDeg > 2) continue;

      const tx = wx / wLen;
      const ty = wy / wLen;
      const nx = -ty;
      const ny = tx;

      // Find corner closest to the wall line whose projection falls near the segment
      let bestSignedDist = Infinity;
      for (const c of corners) {
        const vx = c.x - wall.a.x;
        const vy = c.y - wall.a.y;
        const projAlong = vx * tx + vy * ty;
        if (projAlong < -thresholdMm || projAlong > wLen + thresholdMm) continue;
        const signedNormal = vx * nx + vy * ny;
        if (Math.abs(signedNormal) < Math.abs(bestSignedDist)) {
          bestSignedDist = signedNormal;
        }
      }

      if (Math.abs(bestSignedDist) < thresholdMm) {
        snappedX = Math.round(snappedX - nx * bestSignedDist);
        snappedY = Math.round(snappedY - ny * bestSignedDist);
        guides.push({ a: wall.a, b: wall.b });
        break;
      }
    }
  }

  return {
    x: snappedX,
    y: snappedY,
    guides,
  };
}

export function snapWallPoint(
  raw: Point,
  anchor: Point | null,
  existingWalls: WallSegment[],
  thresholdMm: number,
  freeAngle: boolean,
): { point: Point; snappedToEndpoint: boolean; guides: SnapGuide[] } {
  const endpoints: Point[] = [];
  for (const w of existingWalls) {
    endpoints.push(w.a, w.b);
  }

  // 1. Highest priority: snap directly to existing endpoint
  let closestEp: Point | null = null;
  let closestEpDist = thresholdMm;
  for (const ep of endpoints) {
    const d = Math.hypot(raw.x - ep.x, raw.y - ep.y);
    if (d < closestEpDist) {
      closestEpDist = d;
      closestEp = ep;
    }
  }

  if (closestEp) {
    return {
      point: { x: closestEp.x, y: closestEp.y },
      snappedToEndpoint: true,
      guides: [],
    };
  }

  let pt: Point = { x: Math.round(raw.x), y: Math.round(raw.y) };

  // 2. Orthogonal (0/90/180/270) and 45° angle lock relative to anchor (kept narrow so oblique walls stay free)
  if (anchor && !freeAngle) {
    const dx = raw.x - anchor.x;
    const dy = raw.y - anchor.y;
    const len = Math.hypot(dx, dy);
    if (len > 15) {
      const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const cardinals = [0, 90, 180, -180, -90];
      const diagonals = [45, 135, -45, -135];

      let snappedAngle: number | null = null;
      for (const c of cardinals) {
        if (Math.abs(deg - c) <= 6) {
          snappedAngle = c;
          break;
        }
      }
      if (snappedAngle === null) {
        for (const diag of diagonals) {
          if (Math.abs(deg - diag) <= 4) {
            snappedAngle = diag;
            break;
          }
        }
      }

      if (snappedAngle !== null) {
        const rad = (snappedAngle * Math.PI) / 180;
        pt = {
          x: Math.round(anchor.x + Math.cos(rad) * len),
          y: Math.round(anchor.y + Math.sin(rad) * len),
        };
      }
    }
  }

  // 3. Project alignment onto existing endpoints along X and Y (skipped when freeAngle is true)
  const guides: SnapGuide[] = [];
  if (!freeAngle) {
    const alignThresh = thresholdMm * 0.75;

    let alignX: Point | null = null;
    let alignXDist = alignThresh;
    for (const ep of endpoints) {
      const d = Math.abs(pt.x - ep.x);
      if (d < alignXDist) {
        alignXDist = d;
        alignX = ep;
      }
    }

    let alignY: Point | null = null;
    let alignYDist = alignThresh;
    for (const ep of endpoints) {
      const d = Math.abs(pt.y - ep.y);
      if (d < alignYDist) {
        alignYDist = d;
        alignY = ep;
      }
    }

    // Respect orthogonal axis if anchor is horizontal/vertical
    const lockedHoriz = anchor && Math.abs(pt.y - anchor.y) < 1;
    const lockedVert = anchor && Math.abs(pt.x - anchor.x) < 1;

    if (alignX && !lockedVert) {
      pt.x = alignX.x;
      guides.push({ a: alignX, b: pt });
    }
    if (alignY && !lockedHoriz) {
      pt.y = alignY.y;
      guides.push({ a: alignY, b: pt });
    }
  }

  return {
    point: pt,
    snappedToEndpoint: false,
    guides,
  };
}
