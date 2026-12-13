import { describe, expect, it } from 'vitest';
import { SAMPLE_TEMPLATES } from '../../data/presets';
import type { FloorPlanDocument, FurnitureItem, WallSegment } from '../../types/floorplan';
import { computeClearances } from '../clearances';
import { evaluateAllConflicts } from '../conflicts';
import { obbIntersectsDoorSwing, obbIntersectsObb } from '../obb';
import {
  azimuthToDirectionName,
  computeHouseCenter,
  computeRefAzimuthFromTop,
  computeTopAzimuthFromCanvasDeg,
  computeTopAzimuthFromReference,
  computeWallOutwardNormal,
  getBaguaRotationDeg,
  getPageEdgeAzimuths,
} from '../orientation';
import { detectClosedRooms, polygonAreaMm2 } from '../rooms';
import { snapFurniturePosition, snapWallPoint } from '../snap';
import { formatArea, formatLength, parseLengthInput } from '../units';

function makeItem(partial: Partial<FurnitureItem>): FurnitureItem {
  return {
    id: partial.id ?? 'item-1',
    name: partial.name ?? '测试家具',
    category: partial.category ?? 'custom',
    x: partial.x ?? 1000,
    y: partial.y ?? 1000,
    width: partial.width ?? 1000,
    depth: partial.depth ?? 600,
    rotation: partial.rotation ?? 0,
    layer: partial.layer ?? 'solid',
    allowsTuckUnder: partial.allowsTuckUnder,
    allowOverlap: partial.allowOverlap ?? false,
    color: '#ECE6DA',
    strokeColor: '#8C7A64',
  };
}

describe('units', () => {
  it('formats and parses mm / cm / m accurately', () => {
    expect(formatLength(3800, 'cm')).toBe('380 cm');
    expect(formatLength(1255, 'cm')).toBe('125.5 cm');
    expect(formatLength(3800, 'm')).toBe('3.80 m');
    expect(formatLength(855, 'mm')).toBe('855 mm');

    expect(parseLengthInput('380', 'cm')).toBe(3800);
    expect(parseLengthInput('1.8', 'm')).toBe(1800);
    expect(parseLengthInput('600', 'mm')).toBe(600);
    expect(parseLengthInput('-5', 'cm')).toBeNull();
    expect(formatArea(3800 * 3400)).toBe('12.92 m²');
  });
});

describe('OBB collision & tolerance', () => {
  it('treats flush-snapped furniture (0mm gap) as non-overlapping', () => {
    const bed = makeItem({ id: 'bed', x: 1500, y: 1000, width: 1800, depth: 2000 });
    // Left edge of bed is 600; nightstand right edge is 600 -> 0mm gap
    const nightstand = makeItem({ id: 'ns', x: 350, y: 200, width: 500, depth: 400 });
    expect(obbIntersectsObb(bed, nightstand, 2)).toBe(false);
  });

  it('detects true overlap even when rotated', () => {
    const a = makeItem({ id: 'a', x: 1000, y: 1000, width: 1400, depth: 600, rotation: 0 });
    const b = makeItem({ id: 'b', x: 1100, y: 1200, width: 1000, depth: 600, rotation: 45 });
    expect(obbIntersectsObb(a, b, 2)).toBe(true);
  });
});

describe('layered conflict rules', () => {
  it('allows tuckable chairs under desks/tables, but flags tuckable overlapping beds', () => {
    const desk = makeItem({
      id: 'desk',
      name: '书桌',
      x: 2000,
      y: 2000,
      width: 1400,
      depth: 700,
      allowsTuckUnder: true,
    });
    const chair = makeItem({
      id: 'chair',
      name: '办公椅',
      x: 2000,
      y: 1650,
      width: 550,
      depth: 550,
      layer: 'tuckable',
    });
    const bed = makeItem({
      id: 'bed',
      name: '双人床',
      x: 2000,
      y: 1400,
      width: 1800,
      depth: 2000,
    });

    const docOk: FloorPlanDocument = {
      schemaVersion: 1,
      unit: 'cm',
      walls: [],
      openings: [],
      furniture: [desk, chair],
      underlay: null,
    };
    const resOk = evaluateAllConflicts(docOk, []);
    expect(resOk.chair.hasWarning).toBe(false);
    expect(resOk.desk.hasWarning).toBe(false);

    const docBad: FloorPlanDocument = {
      schemaVersion: 1,
      unit: 'cm',
      walls: [],
      openings: [],
      furniture: [bed, chair],
      underlay: null,
    };
    const resBad = evaluateAllConflicts(docBad, []);
    expect(resBad.chair.hasWarning).toBe(true);
    expect(resBad.chair.reasons[0]).toContain('双人床');
  });

  it('keeps floor-layer rugs non-blocking under solid furniture', () => {
    const rug = makeItem({
      id: 'rug',
      name: '地毯',
      x: 2000,
      y: 2000,
      width: 2400,
      depth: 1600,
      layer: 'floor',
    });
    const bed = makeItem({
      id: 'bed',
      name: '双人床',
      x: 2000,
      y: 2000,
      width: 1800,
      depth: 2000,
      layer: 'solid',
    });
    const doc: FloorPlanDocument = {
      schemaVersion: 1,
      unit: 'cm',
      walls: [],
      openings: [],
      furniture: [rug, bed],
      underlay: null,
    };
    const res = evaluateAllConflicts(doc, []);
    expect(res.rug.hasWarning).toBe(false);
    expect(res.bed.hasWarning).toBe(false);
  });

  it('detects swing door arc obstruction cleanly', () => {
    const wall: WallSegment = { id: 'w1', a: { x: 0, y: 3000 }, b: { x: 3000, y: 3000 } };
    const opening = {
      id: 'd1',
      wallId: 'w1',
      type: 'swing-door' as const,
      offset: 400,
      width: 900,
      swingSide: -1 as const, // left normal of +X is (0,1), * -1 -> (0,-1) upward into y < 3000
      hinge: 'start' as const,
    };
    const blockingCabinet = makeItem({
      id: 'cab',
      x: 800,
      y: 2500,
      width: 600,
      depth: 400,
    });
    const clearCabinet = makeItem({
      id: 'cab2',
      x: 2200,
      y: 2500,
      width: 600,
      depth: 400,
    });

    expect(obbIntersectsDoorSwing(blockingCabinet, wall, opening)).toBe(true);
    expect(obbIntersectsDoorSwing(clearCabinet, wall, opening)).toBe(false);
  });
});

describe('room polygon detection', () => {
  it('detects a closed rectangular room and computes exact area', () => {
    const sample1 = SAMPLE_TEMPLATES[0].createDocument();
    const rooms = detectClosedRooms(sample1.walls);
    expect(rooms.length).toBe(1);
    expect(Math.round(polygonAreaMm2(rooms[0]))).toBe(3800 * 3400);

    const conflicts = evaluateAllConflicts(sample1, rooms);
    for (const item of sample1.furniture) {
      expect(conflicts[item.id].hasWarning).toBe(false);
    }
  });

  it('handles internal T-junction divider stub and sample 2 cleanly', () => {
    const sample2 = SAMPLE_TEMPLATES[1].createDocument();
    const rooms = detectClosedRooms(sample2.walls);
    expect(rooms.length).toBe(1);
    expect(Math.round(polygonAreaMm2(rooms[0]))).toBe(5600 * 4500);

    const conflicts = evaluateAllConflicts(sample2, rooms);
    for (const item of sample2.furniture) {
      expect(conflicts[item.id].hasWarning).toBe(false);
    }
  });

  it('splits into 2 rooms when a full partition wall divides a rectangle', () => {
    const walls: WallSegment[] = [
      { id: '1', a: { x: 0, y: 0 }, b: { x: 5000, y: 0 } },
      { id: '2', a: { x: 5000, y: 0 }, b: { x: 5000, y: 3000 } },
      { id: '3', a: { x: 5000, y: 3000 }, b: { x: 0, y: 3000 } },
      { id: '4', a: { x: 0, y: 3000 }, b: { x: 0, y: 0 } },
      { id: '5', a: { x: 2000, y: 0 }, b: { x: 2000, y: 3000 } },
    ];
    const rooms = detectClosedRooms(walls);
    expect(rooms.length).toBe(2);
    const areas = rooms.map((r) => Math.round(polygonAreaMm2(r))).sort((a, b) => a - b);
    expect(areas).toEqual([6_000_000, 9_000_000]);
  });

  it('returns empty array for open unclosed walls', () => {
    const walls: WallSegment[] = [
      { id: '1', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 } },
      { id: '2', a: { x: 3000, y: 0 }, b: { x: 3000, y: 3000 } },
    ];
    expect(detectClosedRooms(walls)).toEqual([]);
  });
});

describe('clearances & magnetic snapping', () => {
  it('computes 4-way clearances including off-center obstacles via multi-ray sweep', () => {
    const sample1 = SAMPLE_TEMPLATES[0].createDocument();
    const bed = sample1.furniture.find((f) => f.id === 'f-bed')!;
    const clearances = computeClearances(bed, sample1);

    const byDir = Object.fromEntries(clearances.map((c) => [c.direction, c]));
    // Bed top is flush against y=0 wall -> omitted
    expect(byDir.top).toBeUndefined();
    // Bed left (x=1350) faces wardrobe (x=600) -> 750mm
    expect(byDir.left.distanceMm).toBe(750);
    expect(byDir.left.targetKind).toBe('furniture');
    expect(byDir.left.severity).toBe('comfortable');
    // Bed right (x=3150) faces right wall (x=3800) -> 650mm
    expect(byDir.right.distanceMm).toBe(650);
    expect(byDir.right.targetKind).toBe('wall');
    // Bed bottom (y=2000) faces office chair (y=2405) -> 405mm (narrow < 600mm)
    expect(byDir.bottom.distanceMm).toBe(405);
    expect(byDir.bottom.severity).toBe('narrow');

    // Rotated 90 deg: top/bottom/left/right still match visual world directions
    const bed90 = { ...bed, rotation: 90 };
    const clearances90 = computeClearances(bed90, sample1);
    const byDir90 = Object.fromEntries(clearances90.map((c) => [c.direction, c]));
    expect(byDir90.top.targetKind).toBe('wall');
    expect(byDir90.top.distanceMm).toBe(100);
    expect(byDir90.bottom.targetKind).toBe('furniture');
  });

  it('snaps furniture edges flush to walls and wall points orthogonally', () => {
    const doc = SAMPLE_TEMPLATES[0].createDocument();
    const desk = doc.furniture.find((f) => f.id === 'f-desk')!;
    const shifted = { ...desk, y: 3060 }; // 40mm away from flush y=3100 against y=3400 wall
    const snapped = snapFurniturePosition(shifted, doc, 80);
    expect(snapped.y).toBe(3100);

    const wallSnap = snapWallPoint(
      { x: 3000, y: 40 },
      { x: 0, y: 0 },
      [{ id: 'w', a: { x: 0, y: 0 }, b: { x: 0, y: 2000 } }],
      80,
      false,
    );
    expect(wallSnap.point.y).toBe(0);
  });

  it('allows oblique walls while preserving endpoint closure and narrow 6 deg snap', () => {
    const walls: WallSegment[] = [{ id: 'w1', a: { x: 0, y: 0 }, b: { x: 0, y: 2000 } }];
    // ~12 deg tilted wall (y=638 at x=3000) should NOT be forced to y=0
    const tilted = snapWallPoint({ x: 3000, y: 638 }, { x: 0, y: 0 }, walls, 80, false);
    expect(tilted.point.y).toBe(638);

    // ~3 deg tilted wall (y=157 at x=3000) still snaps to 0 deg
    const nearFlat = snapWallPoint({ x: 3000, y: 157 }, { x: 0, y: 0 }, walls, 80, false);
    expect(nearFlat.point.y).toBe(0);

    // Even with freeAngle=true, endpoints snap closed onto existing corners
    const closed = snapWallPoint({ x: 20, y: 2020 }, { x: 3000, y: 638 }, walls, 80, true);
    expect(closed.snappedToEndpoint).toBe(true);
    expect(closed.point).toEqual({ x: 0, y: 2000 });
  });
});

describe('orientation & bagua geometry', () => {
  it('computes top azimuth, page edges, and bagua rotation from downward reference ray', () => {
    // Downward ray on canvas (p1=(0,0) -> p2=(0,100)) measured at 301 deg (NW)
    const topAz = computeTopAzimuthFromReference({ x: 0, y: 0 }, { x: 0, y: 100 }, 301);
    expect(topAz).toBe(121);

    const edges = getPageEdgeAzimuths(topAz);
    expect(edges.top.deg).toBe(121);
    expect(edges.right.deg).toBe(211);
    expect(edges.bottom.deg).toBe(301);
    expect(edges.left.deg).toBe(31);

    expect(getBaguaRotationDeg(121)).toBe(59);
  });

  it('maps all 8 compass sectors and boundary wrap around 0/360', () => {
    expect(azimuthToDirectionName(0)).toBe('北');
    expect(azimuthToDirectionName(359)).toBe('北');
    expect(azimuthToDirectionName(22)).toBe('北');
    expect(azimuthToDirectionName(23)).toBe('东北');
    expect(azimuthToDirectionName(90)).toBe('东');
    expect(azimuthToDirectionName(121)).toBe('东南');
    expect(azimuthToDirectionName(180)).toBe('南');
    expect(azimuthToDirectionName(211)).toBe('西南');
    expect(azimuthToDirectionName(270)).toBe('西');
    expect(azimuthToDirectionName(301)).toBe('西北');
  });

  it('computes house center from closed rooms and falls back cleanly', () => {
    const sample1 = SAMPLE_TEMPLATES[0].createDocument();
    const rooms = detectClosedRooms(sample1.walls);
    const res = computeHouseCenter(sample1, rooms);
    expect(res.center).toEqual({ x: 1900, y: 1700 });
    expect(res.isCustom).toBe(false);

    const openDoc: FloorPlanDocument = {
      schemaVersion: 1,
      unit: 'cm',
      walls: [{ id: 'w1', a: { x: 1000, y: 500 }, b: { x: 3000, y: 1500 } }],
      openings: [],
      furniture: [],
      underlay: null,
    };
    const fallbackRes = computeHouseCenter(openDoc, []);
    expect(fallbackRes.center).toEqual({ x: 2000, y: 1000 });
  });

  it('computes wall outward normal and converts between ref and top azimuths', () => {
    const center = { x: 1900, y: 1700 };
    const bottomWall = { id: 'w-b', a: { x: 3800, y: 3400 }, b: { x: 0, y: 3400 } };
    const outward = computeWallOutwardNormal(bottomWall, center);
    expect(outward.mid).toEqual({ x: 1900, y: 3400 });
    // Bottom wall points outward downwards (+Y), which is 90 deg in canvas coordinates
    expect(outward.normalDeg).toBe(90);

    const topAz = computeTopAzimuthFromCanvasDeg(outward.normalDeg, 301);
    expect(topAz).toBe(121);
    expect(computeRefAzimuthFromTop(outward.normalDeg, topAz)).toBe(301);
  });
});
