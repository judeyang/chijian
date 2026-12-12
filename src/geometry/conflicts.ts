import type { FloorPlanDocument, Point } from '../types/floorplan';
import {
  getFurnitureCorners,
  obbIntersectsDoorSwing,
  obbIntersectsObb,
  segmentIntersectsPolygon,
} from './obb';
import { isItemInsideAnyRoom } from './rooms';

export interface ConflictInfo {
  itemId: string;
  overlappingIds: string[];
  overlappingNames: string[];
  crossesWall: boolean;
  outOfBounds: boolean;
  blockingDoorIds: string[];
  hasWarning: boolean;
  reasons: string[];
}

export function canItemsOverlapByLayer(
  a: FloorPlanDocument['furniture'][number],
  b: FloorPlanDocument['furniture'][number],
): boolean {
  if (a.layer === 'floor' || b.layer === 'floor') return true;
  if (a.allowOverlap || b.allowOverlap) return true;
  if (a.layer === 'tuckable' && b.allowsTuckUnder) return true;
  if (b.layer === 'tuckable' && a.allowsTuckUnder) return true;
  return false;
}

export function evaluateAllConflicts(
  doc: FloorPlanDocument,
  rooms: Point[][],
): Record<string, ConflictInfo> {
  const result: Record<string, ConflictInfo> = {};
  const wallMap = new Map(doc.walls.map((w) => [w.id, w]));

  for (const item of doc.furniture) {
    result[item.id] = {
      itemId: item.id,
      overlappingIds: [],
      overlappingNames: [],
      crossesWall: false,
      outOfBounds: false,
      blockingDoorIds: [],
      hasWarning: false,
      reasons: [],
    };
  }

  // Pairwise furniture overlap
  for (let i = 0; i < doc.furniture.length; i++) {
    const a = doc.furniture[i];
    for (let j = i + 1; j < doc.furniture.length; j++) {
      const b = doc.furniture[j];
      if (canItemsOverlapByLayer(a, b)) continue;
      if (obbIntersectsObb(a, b, 2)) {
        result[a.id].overlappingIds.push(b.id);
        result[a.id].overlappingNames.push(b.name);
        result[b.id].overlappingIds.push(a.id);
        result[b.id].overlappingNames.push(a.name);
      }
    }
  }

  // Individual wall crossing, out-of-bounds, and swing-door arc checks
  for (const item of doc.furniture) {
    const info = result[item.id];
    if (item.allowOverlap) {
      continue;
    }

    if (rooms.length > 0 && !isItemInsideAnyRoom(item, rooms)) {
      info.outOfBounds = true;
    }

    if (item.layer !== 'floor') {
      const insetPoly = getFurnitureCorners(item, 2);

      for (const wall of doc.walls) {
        if (segmentIntersectsPolygon(wall.a, wall.b, insetPoly)) {
          info.crossesWall = true;
          break;
        }
      }

      for (const opening of doc.openings) {
        if (opening.type !== 'swing-door') continue;
        const wall = wallMap.get(opening.wallId);
        if (!wall) continue;
        if (obbIntersectsDoorSwing(item, wall, opening)) {
          info.blockingDoorIds.push(opening.id);
        }
      }
    }
  }

  // Build user-facing reasons
  for (const item of doc.furniture) {
    const info = result[item.id];
    const reasons: string[] = [];

    if (info.overlappingNames.length > 0) {
      const uniqueNames = Array.from(new Set(info.overlappingNames));
      reasons.push(`与「${uniqueNames.join('、')}」重叠`);
    }
    if (info.blockingDoorIds.length > 0) {
      reasons.push('阻挡平开门开启');
    }
    if (info.crossesWall) {
      reasons.push('压到墙体线');
    }
    if (info.outOfBounds) {
      reasons.push('超出房间边界');
    }

    info.reasons = reasons;
    info.hasWarning = reasons.length > 0;
  }

  return result;
}
