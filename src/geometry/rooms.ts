import type { FurnitureItem, Point, WallSegment } from '../types/floorplan';
import { getFurnitureCorners, pointInConvexOrSimplePolygon } from './obb';

export function polygonAreaMm2(poly: Point[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function signedArea2(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

export function pointInPolygon(pt: Point, poly: Point[]): boolean {
  return pointInConvexOrSimplePolygon(pt, poly);
}

export function getPolygonCentroid(poly: Point[]): Point {
  if (poly.length === 0) return { x: 0, y: 0 };
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area2) < 1e-3) {
    const avgX = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    const avgY = poly.reduce((s, p) => s + p.y, 0) / poly.length;
    return { x: avgX, y: avgY };
  }
  return { x: cx / (3 * area2), y: cy / (3 * area2) };
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function projectPointToSegment(
  p: Point,
  a: Point,
  b: Point,
): { t: number; closest: Point; distance: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) {
    return { t: 0, closest: a, distance: dist(p, a) };
  }
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  const clamped = Math.max(0, Math.min(1, t));
  const closest = { x: a.x + dx * clamped, y: a.y + dy * clamped };
  return { t, closest, distance: dist(p, closest) };
}

interface RawSegment {
  a: Point;
  b: Point;
}

function segmentIntersectionParams(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): { t: number; u: number; point: Point } | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999) {
    return {
      t,
      u,
      point: { x: a1.x + t * rx, y: a1.y + t * ry },
    };
  }
  return null;
}

/**
 * Extract closed bounded room polygons from an arbitrary set of wall segments.
 * Handles endpoint clustering, T-junctions, crossing partitions, and peels dead-end stubs.
 */
export function detectClosedRooms(
  walls: WallSegment[],
  mergeToleranceMm = 25,
): Point[][] {
  if (walls.length < 3) return [];

  // 1. Cluster nearby endpoints so almost-closed corners connect cleanly
  const allPoints: Point[] = [];
  for (const w of walls) {
    allPoints.push({ x: w.a.x, y: w.a.y }, { x: w.b.x, y: w.b.y });
  }

  const canonicalPts: Point[] = [];
  const snapToCluster = (p: Point): Point => {
    for (const c of canonicalPts) {
      if (dist(p, c) <= mergeToleranceMm) {
        return c;
      }
    }
    const copy = { x: Math.round(p.x), y: Math.round(p.y) };
    canonicalPts.push(copy);
    return copy;
  };

  let segs: RawSegment[] = [];
  for (const w of walls) {
    const a = snapToCluster(w.a);
    const b = snapToCluster(w.b);
    if (dist(a, b) >= 20) {
      segs.push({ a, b });
    }
  }

  // 2. Collect split points on each segment (T-junctions and segment crossings)
  const splitParams: number[][] = segs.map(() => [0, 1]);

  for (let i = 0; i < segs.length; i++) {
    const s1 = segs[i];
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const s2 = segs[j];

      // Check if endpoints of s2 land on the interior of s1 (T-junction)
      for (const ep of [s2.a, s2.b]) {
        const proj = projectPointToSegment(ep, s1.a, s1.b);
        if (proj.t > 0.002 && proj.t < 0.998 && proj.distance <= mergeToleranceMm) {
          splitParams[i].push(proj.t);
        }
      }

      // Check proper crossing
      if (i < j) {
        const hit = segmentIntersectionParams(s1.a, s1.b, s2.a, s2.b);
        if (hit) {
          splitParams[i].push(hit.t);
          splitParams[j].push(hit.u);
        }
      }
    }
  }

  // Materialize split segments and re-snap split vertices
  const splitSegs: RawSegment[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const params = Array.from(new Set(splitParams[i].map((t) => Number(t.toFixed(5))))).sort(
      (x, y) => x - y,
    );
    for (let k = 0; k < params.length - 1; k++) {
      const t0 = params[k];
      const t1 = params[k + 1];
      if (t1 - t0 < 1e-4) continue;
      const pa = snapToCluster({
        x: s.a.x + (s.b.x - s.a.x) * t0,
        y: s.a.y + (s.b.y - s.a.y) * t0,
      });
      const pb = snapToCluster({
        x: s.a.x + (s.b.x - s.a.x) * t1,
        y: s.a.y + (s.b.y - s.a.y) * t1,
      });
      if (dist(pa, pb) >= 20) {
        splitSegs.push({ a: pa, b: pb });
      }
    }
  }

  // 3. Build undirected graph with deduplicated edges
  const vertices: Point[] = [];
  const vertexKeyMap = new Map<string, number>();
  const getVertexId = (p: Point): number => {
    const key = `${Math.round(p.x)}:${Math.round(p.y)}`;
    const existing = vertexKeyMap.get(key);
    if (existing !== undefined) return existing;
    const id = vertices.length;
    vertices.push({ x: Math.round(p.x), y: Math.round(p.y) });
    vertexKeyMap.set(key, id);
    return id;
  };

  const adj = new Map<number, Set<number>>();
  const addEdge = (u: number, v: number) => {
    if (u === v) return;
    if (!adj.has(u)) adj.set(u, new Set());
    if (!adj.has(v)) adj.set(v, new Set());
    adj.get(u)!.add(v);
    adj.get(v)!.add(u);
  };

  for (const s of splitSegs) {
    addEdge(getVertexId(s.a), getVertexId(s.b));
  }

  // 4. Iteratively peel degree <= 1 vertices (dangling internal stubs)
  const queue: number[] = [];
  for (const [v, neighbors] of adj.entries()) {
    if (neighbors.size <= 1) queue.push(v);
  }
  while (queue.length > 0) {
    const v = queue.shift()!;
    const neighbors = adj.get(v);
    if (!neighbors) continue;
    for (const n of neighbors) {
      const nSet = adj.get(n);
      if (nSet) {
        nSet.delete(v);
        if (nSet.size === 1) queue.push(n);
      }
    }
    adj.delete(v);
  }

  // 5. Build angle-sorted outgoing half-edges at each remaining vertex
  interface HalfEdge {
    u: number;
    v: number;
    angle: number;
  }

  const outgoing = new Map<number, HalfEdge[]>();
  const halfEdgeKey = (u: number, v: number) => `${u}->${v}`;
  const allHalfEdges: HalfEdge[] = [];

  for (const [u, neighbors] of adj.entries()) {
    const pu = vertices[u];
    const list: HalfEdge[] = [];
    for (const v of neighbors) {
      const pv = vertices[v];
      const he: HalfEdge = {
        u,
        v,
        angle: Math.atan2(pv.y - pu.y, pv.x - pu.x),
      };
      list.push(he);
      allHalfEdges.push(he);
    }
    list.sort((a, b) => a.angle - b.angle);
    outgoing.set(u, list);
  }

  const visited = new Set<string>();
  const rooms: Point[][] = [];

  for (const startEdge of allHalfEdges) {
    const startKey = halfEdgeKey(startEdge.u, startEdge.v);
    if (visited.has(startKey)) continue;

    const cycleVerts: number[] = [];
    let curr = startEdge;
    let guard = 0;
    let closed = false;

    while (guard < allHalfEdges.length + 5) {
      guard++;
      const k = halfEdgeKey(curr.u, curr.v);
      if (visited.has(k)) {
        closed = curr.u === startEdge.u && curr.v === startEdge.v && cycleVerts.length >= 3;
        break;
      }
      visited.add(k);
      cycleVerts.push(curr.u);

      const listAtV = outgoing.get(curr.v);
      if (!listAtV || listAtV.length === 0) break;

      const revIdx = listAtV.findIndex((he) => he.v === curr.u);
      if (revIdx === -1) break;

      // Predecessor in clockwise-increasing screen angle traces bounded interior faces (+area2)
      const nextIdx = (revIdx - 1 + listAtV.length) % listAtV.length;
      curr = listAtV[nextIdx];
    }

    if (!closed) continue;

    // Ensure simple cycle without repeated vertices (no bridges/pinches)
    if (new Set(cycleVerts).size !== cycleVerts.length) continue;

    const poly = cycleVerts.map((vid) => vertices[vid]);
    const area2 = signedArea2(poly);
    // Bounded interior faces have positive signed area (> 0.04 m² = 40,000 mm²)
    if (area2 > 80_000) {
      rooms.push(simplifyCollinear(poly));
    }
  }

  return rooms;
}

function simplifyCollinear(poly: Point[]): Point[] {
  if (poly.length <= 3) return poly;
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const prev = poly[(i - 1 + poly.length) % poly.length];
    const curr = poly[i];
    const next = poly[(i + 1) % poly.length];
    const ux = curr.x - prev.x;
    const uy = curr.y - prev.y;
    const vx = next.x - curr.x;
    const vy = next.y - curr.y;
    const uLen = Math.hypot(ux, uy);
    const vLen = Math.hypot(vx, vy);
    if (uLen > 1e-3 && vLen > 1e-3) {
      const cross = Math.abs(ux * vy - uy * vx) / (uLen * vLen);
      const dot = (ux * vx + uy * vy) / (uLen * vLen);
      if (cross < 1e-3 && dot > 0) {
        continue;
      }
    }
    out.push(curr);
  }
  return out.length >= 3 ? out : poly;
}

export function isItemInsideAnyRoom(
  item: FurnitureItem,
  rooms: Point[][],
): boolean {
  if (rooms.length === 0) return true;
  const corners = getFurnitureCorners(item, 8);
  return corners.every((pt) => rooms.some((room) => pointInPolygon(pt, room)));
}
