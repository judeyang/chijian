import { describe, expect, it } from 'vitest';
import { parseProjectFile, serializeProjectFile } from '../../services/projectFile';
import { applyDocumentOps, createEmptyDocument, sanitizeDocument } from '../documentOps';
import { inspectFloorPlan } from '../inspect';

describe('core documentOps & inspect', () => {
  it('builds a clean bedroom layout via ops and passes inspection', () => {
    const start = createEmptyDocument('cm');
    const { doc, results } = applyDocumentOps(start, [
      { type: 'create-rect-room', widthMm: 3800, depthMm: 3400, replaceWalls: true },
      { type: 'add-furniture', id: 'bed', presetId: 'bed-180', x: 1900, y: 1000 },
      { type: 'add-furniture', id: 'ns-left', presetId: 'nightstand', x: 750, y: 200 },
      { type: 'add-furniture', id: 'ns-right', presetId: 'nightstand', x: 3050, y: 200 },
      { type: 'set-orientation', orientation: { topAzimuthDeg: 180, referenceNote: '南向窗' } },
    ]);

    expect(results).toHaveLength(5);
    expect(doc.walls).toHaveLength(4);
    expect(doc.furniture).toHaveLength(3);
    expect(doc.orientation?.topAzimuthDeg).toBe(180);

    const wallId = doc.walls[2].id; // bottom wall (3800,3400) -> (0,3400)
    const { doc: withDoor } = applyDocumentOps(doc, [
      {
        type: 'add-opening',
        id: 'door-1',
        wallId,
        openingType: 'swing-door',
        offsetMm: 2700,
        widthMm: 850,
        swingSide: 1,
      },
    ]);

    const report = inspectFloorPlan(withDoor, { minPassageMm: 500 });
    expect(report.summary.roomCount).toBe(1);
    expect(report.summary.totalAreaM2).toBe(12.92);
    expect(report.summary.errorCount).toBe(0);
    expect(report.summary.warnCount).toBe(0);
    expect(report.summary.passed).toBe(true);
    expect(report.summary.orientation?.topLabel).toContain('南');
  });

  it('supports oblique walls, move-wall, and catches overlaps/tight gaps', () => {
    const start = createEmptyDocument('cm');
    const { doc } = applyDocumentOps(start, [
      { type: 'add-wall', id: 'w1', ax: 0, ay: 0, bx: 4000, by: 0 },
      { type: 'update-wall', id: 'w1', angleDeg: 15, lengthMm: 4000 },
      { type: 'move-wall', id: 'w1', dx: 100, dy: 200 },
      { type: 'create-rect-room', widthMm: 3000, depthMm: 3000, replaceWalls: true },
      { type: 'add-furniture', id: 'f1', presetId: 'sofa-2', x: 1500, y: 500 },
      { type: 'add-furniture', id: 'f2', name: '茶几', widthMm: 1200, depthMm: 600, x: 1500, y: 900 },
      // gap between f1 (y bottom = 925) and f2 (y top = 600) -> overlap!
      { type: 'add-furniture', id: 'f3', name: '边几', widthMm: 400, depthMm: 400, x: 250, y: 200 },
      // f3 left edge is 50mm from wall x=0 -> tight-clearance (<100mm)
    ]);

    const report = inspectFloorPlan(doc);
    expect(report.summary.passed).toBe(false);
    expect(report.issues.some((i) => i.kind === 'overlap')).toBe(true);
    expect(report.issues.some((i) => i.kind === 'tight-clearance')).toBe(true);
  });

  it('sanitizes incoming JSON documents safely', () => {
    const clean = sanitizeDocument({
      unit: 'm',
      walls: [{ id: 'w1', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 } }],
      openings: [
        { id: 'op1', wallId: 'w1', type: 'window', offset: 500, width: 1200 },
        { id: 'op-orphan', wallId: 'missing', type: 'window', offset: 0, width: 1000 },
      ],
      furniture: [{ name: '桌', x: 500, y: 500, width: 1000, depth: 600 }],
    });
    expect(clean.unit).toBe('m');
    expect(clean.openings).toHaveLength(1);
    expect(clean.furniture[0].layer).toBe('solid');
  });

  it('round-trips editable .chijian.json project files with optional embedded underlay', () => {
    const start = createEmptyDocument('cm');
    const { doc } = applyDocumentOps(start, [
      { type: 'create-rect-room', widthMm: 3600, depthMm: 3000, replaceWalls: true },
      { type: 'add-furniture', id: 'sofa', presetId: 'sofa-2', x: 1800, y: 1200 },
    ]);

    const plainText = serializeProjectFile(doc);
    const parsedPlain = parseProjectFile(plainText);
    expect(parsedPlain.doc.walls).toHaveLength(4);
    expect(parsedPlain.doc.furniture[0].id).toBe('sofa');
    expect(parsedPlain.embeddedUnderlayDataUrl).toBeNull();

    const docWithUnderlay = {
      ...doc,
      underlay: {
        imageId: 'img-test1',
        naturalWidth: 800,
        naturalHeight: 600,
        x: 0,
        y: 0,
        mmPerPixel: 5,
        calibrated: true,
        rotation: 0,
        opacity: 0.5,
        visible: true,
        locked: false,
      },
    };
    const fakeDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const withImgText = serializeProjectFile(docWithUnderlay, fakeDataUrl);
    const parsedWithImg = parseProjectFile(withImgText);
    expect(parsedWithImg.doc.underlay?.imageId).toBe('img-test1');
    expect(parsedWithImg.embeddedUnderlayDataUrl).toBe(fakeDataUrl);

    const parsedWrapped = parseProjectFile(
      JSON.stringify({ doc: docWithUnderlay, embeddedUnderlayDataUrl: fakeDataUrl }),
    );
    expect(parsedWrapped.doc.walls).toHaveLength(4);
    expect(parsedWrapped.embeddedUnderlayDataUrl).toBe(fakeDataUrl);

    expect(() => parseProjectFile('not json')).toThrow();
  });
});
