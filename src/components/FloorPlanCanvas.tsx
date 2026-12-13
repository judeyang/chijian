import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  Check,
  Compass,
  Copy,
  Maximize2,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { computeClearances } from '../geometry/clearances';
import type { ConflictInfo } from '../geometry/conflicts';
import { getDoorSwingGeometry, getFurnitureCorners } from '../geometry/obb';
import {
  azimuthToCanvasRad,
  azimuthToDirectionName,
  BAGUA_CELLS,
  computeBaguaGridSize,
  computeHouseCenter,
  computeRefAzimuthFromTop,
  computeWallOutwardNormal,
  getBaguaRotationDeg,
} from '../geometry/orientation';
import { getPolygonCentroid, polygonAreaMm2 } from '../geometry/rooms';
import {
  snapFurniturePosition,
  snapWallPoint,
  type SnapGuide,
} from '../geometry/snap';
import {
  degToRad,
  formatArea,
  formatLength,
  normalizeAngle,
  parseLengthInput,
} from '../geometry/units';
import type {
  FloorPlanDocument,
  FurnitureItem,
  OverlayMode,
  Point,
  Selection,
  ToolMode,
  Viewport,
  WallOpening,
  WallSegment,
} from '../types/floorplan';

interface FloorPlanCanvasProps {
  doc: FloorPlanDocument;
  rooms: Point[][];
  conflicts: Record<string, ConflictInfo>;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  toolMode: ToolMode;
  onChangeToolMode: (mode: ToolMode) => void;
  snapEnabled: boolean;
  underlayDataUrl: string | null;
  underlayMoveMode: boolean;
  onFinishUnderlayMove: () => void;
  viewport: Viewport;
  onViewportChange: (next: Viewport | ((prev: Viewport) => Viewport)) => void;
  fitTrigger: number;
  onUpdateLive: (updater: (prev: FloorPlanDocument) => FloorPlanDocument) => void;
  onCommitSnapshot: (snapshot: FloorPlanDocument) => void;
  onAddWall: (a: Point, b: Point) => string | null;
  onAddOpening: (wallId: string, type: 'swing-door' | 'window', offset: number) => void;
  onCalibrateUnderlay: (p1: Point, p2: Point, realLengthMm: number) => boolean;
  overlayMode: OverlayMode;
  compassRingInteractive: boolean;
  pinnedOverlay: OverlayMode;
  onCyclePinnedOverlay: () => void;
  exportPanelOpen: boolean;
  onCloseExportPanel: () => void;
  onPickOrientationReference: (ref: {
    point: Point;
    canvasDeg: number;
    note: string;
  }) => void;
  onRotate90: (id: string) => void;
  onDuplicateFurniture: (id: string) => void;
  onDeleteSelected: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenInspectorMobile: () => void;
  onFocusFurnitureName?: () => void;
  onSvgSizeChange?: (size: { width: number; height: number }) => void;
}

type DragState =
  | { kind: 'pan'; startClientX: number; startClientY: number; startPanX: number; startPanY: number; moved: boolean }
  | { kind: 'pinch'; p1Id: number; p2Id: number; prevDist: number; prevMidX: number; prevMidY: number }
  | { kind: 'furniture'; itemId: string; offsetX: number; offsetY: number; snapshot: FloorPlanDocument; moved: boolean }
  | { kind: 'rotate'; itemId: string; cx: number; cy: number; snapshot: FloorPlanDocument }
  | { kind: 'wall-endpoint'; wallId: string; which: 'a' | 'b'; snapshot: FloorPlanDocument }
  | { kind: 'wall-body'; wallId: string; startWorldX: number; startWorldY: number; startA: Point; startB: Point; snapshot: FloorPlanDocument }
  | { kind: 'opening'; openingId: string; wallId: string; halfWidth: number; snapshot: FloorPlanDocument }
  | { kind: 'underlay'; startWorldX: number; startWorldY: number; startUX: number; startUY: number; snapshot: FloorPlanDocument }
  | { kind: 'compass-ring'; cx: number; cy: number; startAngleDeg: number; startTopAzimuth: number; snapshot: FloorPlanDocument };

const MIN_SCALE = 0.0005;
const MAX_SCALE = 5.0;

function computeAdaptiveDotStep(scale: number): number {
  const raw = 44 / Math.max(MIN_SCALE, scale);
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const frac = raw / base;
  const mult = frac <= 1.5 ? 1 : frac <= 3.5 ? 2 : frac <= 7 ? 5 : 10;
  return Math.max(50, base * mult);
}

function projectPointToWall(
  pt: Point,
  wall: WallSegment,
): { offset: number; dist: number; wallLen: number; closest: Point } {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const wallLen = Math.hypot(dx, dy);
  if (wallLen < 1) {
    return { offset: 0, dist: Math.hypot(pt.x - wall.a.x, pt.y - wall.a.y), wallLen: 0, closest: wall.a };
  }
  const t = Math.max(0, Math.min(1, ((pt.x - wall.a.x) * dx + (pt.y - wall.a.y) * dy) / (wallLen * wallLen)));
  const closest = { x: wall.a.x + dx * t, y: wall.a.y + dy * t };
  return {
    offset: t * wallLen,
    dist: Math.hypot(pt.x - closest.x, pt.y - closest.y),
    wallLen,
    closest,
  };
}

export function FloorPlanCanvas({
  doc,
  rooms,
  conflicts,
  selection,
  onSelect,
  toolMode,
  onChangeToolMode,
  snapEnabled,
  underlayDataUrl,
  underlayMoveMode,
  onFinishUnderlayMove,
  viewport,
  onViewportChange,
  fitTrigger,
  onUpdateLive,
  onCommitSnapshot,
  onAddWall,
  onAddOpening,
  onCalibrateUnderlay,
  overlayMode,
  compassRingInteractive,
  pinnedOverlay,
  onCyclePinnedOverlay,
  exportPanelOpen,
  onCloseExportPanel,
  onPickOrientationReference,
  onRotate90,
  onDuplicateFurniture,
  onDeleteSelected,
  onUndo,
  onRedo,
  onOpenInspectorMobile,
  onFocusFurnitureName,
  onSvgSizeChange,
}: FloorPlanCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [svgSize, setSvgSize] = useState({ width: 900, height: 640 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  const spaceDownRef = useRef(false);
  const [spacePressed, setSpacePressed] = useState(false);

  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [drawAnchor, setDrawAnchor] = useState<Point | null>(null);
  const [hoverWorld, setHoverWorld] = useState<Point | null>(null);
  const [shiftDown, setShiftDown] = useState(false);
  const [typedWallLength, setTypedWallLength] = useState('');

  // Calibration state
  const [calP1, setCalP1] = useState<Point | null>(null);
  const [calP2, setCalP2] = useState<Point | null>(null);
  const [calLengthInput, setCalLengthInput] = useState('');
  const [calError, setCalError] = useState<string | null>(null);

  const docRef = useRef(doc);
  docRef.current = doc;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  // Observe SVG size
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const next = { width: rect.width, height: rect.height };
        setSvgSize(next);
        onSvgSizeChange?.(next);
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onSvgSizeChange]);

  // Fit view helper
  const fitToContent = useCallback(() => {
    const el = svgRef.current;
    const rect = el?.getBoundingClientRect();
    const w = rect?.width && rect.width > 0 ? rect.width : svgSize.width;
    const h = rect?.height && rect.height > 0 ? rect.height : svgSize.height;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const include = (x: number, y: number) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    for (const wall of docRef.current.walls) {
      include(wall.a.x, wall.a.y);
      include(wall.b.x, wall.b.y);
    }
    for (const f of docRef.current.furniture) {
      const r = Math.hypot(f.width / 2, f.depth / 2);
      include(f.x - r, f.y - r);
      include(f.x + r, f.y + r);
    }
    if (docRef.current.underlay && docRef.current.underlay.visible) {
      const u = docRef.current.underlay;
      include(u.x, u.y);
      include(u.x + u.naturalWidth * u.mmPerPixel, u.y + u.naturalHeight * u.mmPerPixel);
    }

    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 4000;
      maxY = 3400;
    }

    const padMm = 200;
    const worldW = Math.max(1200, maxX - minX + padMm * 2);
    const worldH = Math.max(1000, maxY - minY + padMm * 2);
    const availW = Math.max(160, w - 160);
    const availH = Math.max(160, h - 148);
    const scale = Math.max(MIN_SCALE, Math.min(2.0, Math.min(availW / worldW, availH / worldH)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    onViewportChange({
      scale,
      panX: w / 2 - cx * scale,
      panY: h / 2 - cy * scale,
    });
  }, [onViewportChange, svgSize.height, svgSize.width]);

  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (!didInitialFitRef.current && svgSize.width > 100) {
      didInitialFitRef.current = true;
      fitToContent();
    }
  }, [fitToContent, svgSize.width]);

  useEffect(() => {
    if (fitTrigger > 0) {
      fitToContent();
    }
  }, [fitTrigger, fitToContent]);

  // Clear mode-specific transients on tool change
  useEffect(() => {
    setDrawAnchor(null);
    setTypedWallLength('');
    setSnapGuides([]);
    if (toolMode !== 'calibrate-scale') {
      setCalP1(null);
      setCalP2(null);
      setCalLengthInput('');
      setCalError(null);
    }
  }, [toolMode]);

  const clientToWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    const sx = rect ? clientX - rect.left : clientX;
    const sy = rect ? clientY - rect.top : clientY;
    const v = viewportRef.current;
    return {
      x: (sx - v.panX) / v.scale,
      y: (sy - v.panY) / v.scale,
    };
  }, []);

  // Compute wall preview in draw-wall mode
  const drawSnapResult = useMemo(() => {
    if (toolMode !== 'draw-wall' || !hoverWorld) return null;
    const thresh = 14 / viewport.scale;
    return snapWallPoint(hoverWorld, drawAnchor, doc.walls, thresh, !snapEnabled || shiftDown);
  }, [doc.walls, drawAnchor, hoverWorld, shiftDown, snapEnabled, toolMode, viewport.scale]);

  // Compute opening placement preview
  const openingPreview = useMemo(() => {
    if ((toolMode !== 'place-door' && toolMode !== 'place-window') || !hoverWorld) {
      return null;
    }
    const maxDist = 28 / viewport.scale;
    let best: { wall: WallSegment; offset: number; dist: number; width: number } | null = null;
    const targetW = toolMode === 'place-door' ? 850 : 1400;

    for (const wall of doc.walls) {
      const proj = projectPointToWall(hoverWorld, wall);
      if (proj.wallLen < 350) continue;
      if (proj.dist <= maxDist && (!best || proj.dist < best.dist)) {
        const w = Math.min(targetW, Math.max(300, proj.wallLen - 60));
        const off = Math.max(0, Math.min(proj.offset - w / 2, proj.wallLen - w));
        best = { wall, offset: off, dist: proj.dist, width: w };
      }
    }
    return best;
  }, [doc.walls, hoverWorld, toolMode, viewport.scale]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(true);
      if (e.key === ' ' && !e.repeat) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          spaceDownRef.current = true;
          setSpacePressed(true);
        }
      }

      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      const isEditingText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (isEditingText) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onRedo();
        return;
      }

      if (e.key === 'Escape') {
        if (drawAnchor) {
          setDrawAnchor(null);
          setTypedWallLength('');
        } else if (toolMode !== 'select') {
          onChangeToolMode('select');
        } else if (underlayMoveMode) {
          onFinishUnderlayMove();
        } else if (exportPanelOpen) {
          onCloseExportPanel();
        } else {
          onSelect(null);
        }
        return;
      }

      // Keyboard direct length entry in draw-wall mode
      if (toolMode === 'draw-wall' && drawAnchor) {
        if (/^[0-9.]$/.test(e.key)) {
          e.preventDefault();
          setTypedWallLength((prev) => (prev.length < 10 ? prev + e.key : prev));
          return;
        }
        if (e.key === 'Backspace') {
          if (typedWallLength.length > 0) {
            e.preventDefault();
            setTypedWallLength((prev) => prev.slice(0, -1));
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (typedWallLength.trim().length > 0) {
            const lenMm = parseLengthInput(typedWallLength, docRef.current.unit);
            if (lenMm && lenMm >= 30) {
              const target = drawSnapResult?.point ?? hoverWorld ?? { x: drawAnchor.x + 1000, y: drawAnchor.y };
              const dx = target.x - drawAnchor.x;
              const dy = target.y - drawAnchor.y;
              const rawLen = Math.hypot(dx, dy);
              const ux = rawLen > 1 ? dx / rawLen : 1;
              const uy = rawLen > 1 ? dy / rawLen : 0;
              const nextPt: Point = {
                x: Math.round(drawAnchor.x + ux * lenMm),
                y: Math.round(drawAnchor.y + uy * lenMm),
              };
              onAddWall(drawAnchor, nextPt);
              setDrawAnchor(nextPt);
              setTypedWallLength('');
            }
          } else {
            setDrawAnchor(null);
          }
          return;
        }
      }

      // Select mode shortcuts
      if (toolMode === 'select' && selection) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          onDeleteSelected();
          return;
        }
        if (selection.kind === 'furniture') {
          if (e.key.toLowerCase() === 'r') {
            e.preventDefault();
            onRotate90(selection.id);
            return;
          }
          const step = e.shiftKey ? 1 : 10; // default 1 cm (10mm) nudge
          let dx = 0;
          let dy = 0;
          if (e.key === 'ArrowLeft') dx = -step;
          if (e.key === 'ArrowRight') dx = step;
          if (e.key === 'ArrowUp') dy = -step;
          if (e.key === 'ArrowDown') dy = step;
          if (dx !== 0 || dy !== 0) {
            e.preventDefault();
            const snapBefore = docRef.current;
            onUpdateLive((prev) => ({
              ...prev,
              furniture: prev.furniture.map((f) =>
                f.id === selection.id ? { ...f, x: f.x + dx, y: f.y + dy } : f,
              ),
            }));
            onCommitSnapshot(snapBefore);
          }
        } else if (selection.kind === 'wall') {
          const step = e.shiftKey ? 1 : 10;
          let dx = 0;
          let dy = 0;
          if (e.key === 'ArrowLeft') dx = -step;
          if (e.key === 'ArrowRight') dx = step;
          if (e.key === 'ArrowUp') dy = -step;
          if (e.key === 'ArrowDown') dy = step;
          if (dx !== 0 || dy !== 0) {
            e.preventDefault();
            const snapBefore = docRef.current;
            onUpdateLive((prev) => ({
              ...prev,
              walls: prev.walls.map((w) =>
                w.id === selection.id
                  ? {
                      ...w,
                      a: { x: w.a.x + dx, y: w.a.y + dy },
                      b: { x: w.b.x + dx, y: w.b.y + dy },
                    }
                  : w,
              ),
            }));
            onCommitSnapshot(snapBefore);
          }
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(false);
      if (e.key === ' ') {
        spaceDownRef.current = false;
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    drawAnchor,
    drawSnapResult,
    exportPanelOpen,
    hoverWorld,
    onAddWall,
    onChangeToolMode,
    onCloseExportPanel,
    onCommitSnapshot,
    onDeleteSelected,
    onFinishUnderlayMove,
    onRedo,
    onRotate90,
    onSelect,
    onUndo,
    onUpdateLive,
    selection,
    toolMode,
    typedWallLength,
    underlayMoveMode,
  ]);

  const handleWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;

    onViewportChange((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const actualFactor = nextScale / prev.scale;
      return {
        scale: nextScale,
        panX: sx - (sx - prev.panX) * actualFactor,
        panY: sy - (sy - prev.panY) * actualFactor,
      };
    });
  };

  const zoomAtCenter = (factor: number) => {
    const cx = svgSize.width / 2;
    const cy = svgSize.height / 2;
    onViewportChange((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const actualFactor = nextScale / prev.scale;
      return {
        scale: nextScale,
        panX: cx - (cx - prev.panX) * actualFactor,
        panY: cy - (cy - prev.panY) * actualFactor,
      };
    });
  };

  const handleSvgPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }

    // Two-finger pinch-zoom & pan
    if (activePointersRef.current.size === 2) {
      if (dragRef.current && 'snapshot' in dragRef.current) {
        onUpdateLive(() => (dragRef.current as { snapshot: FloorPlanDocument }).snapshot);
      }
      const entries = Array.from(activePointersRef.current.entries());
      const [id1, p1] = entries[0];
      const [id2, p2] = entries[1];
      dragRef.current = {
        kind: 'pinch',
        p1Id: id1,
        p2Id: id2,
        prevDist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        prevMidX: (p1.x + p2.x) / 2,
        prevMidY: (p1.y + p2.y) / 2,
      };
      setSnapGuides([]);
      return;
    }

    if (e.button === 1 || spaceDownRef.current) {
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: viewport.panX,
        startPanY: viewport.panY,
        moved: false,
      };
      return;
    }

    const worldPt = clientToWorld(e.clientX, e.clientY);

    if (toolMode === 'draw-wall') {
      const thresh = 14 / viewport.scale;
      const snapRes = snapWallPoint(worldPt, drawAnchor, doc.walls, thresh, !snapEnabled || e.shiftKey);
      if (!drawAnchor) {
        setDrawAnchor(snapRes.point);
        setTypedWallLength('');
      } else {
        const len = Math.hypot(snapRes.point.x - drawAnchor.x, snapRes.point.y - drawAnchor.y);
        if (len >= 30) {
          onAddWall(drawAnchor, snapRes.point);
          setTypedWallLength('');
          if (snapRes.snappedToEndpoint) {
            setDrawAnchor(null);
          } else {
            setDrawAnchor(snapRes.point);
          }
        }
      }
      return;
    }

    if (toolMode === 'place-door' || toolMode === 'place-window') {
      const maxDist = 28 / viewport.scale;
      let best: { wall: WallSegment; offset: number; dist: number } | null = null;
      const defaultW = toolMode === 'place-door' ? 850 : 1400;
      for (const wall of doc.walls) {
        const proj = projectPointToWall(worldPt, wall);
        if (proj.wallLen < 350) continue;
        if (proj.dist <= maxDist && (!best || proj.dist < best.dist)) {
          const w = Math.min(defaultW, Math.max(300, proj.wallLen - 60));
          const off = Math.max(0, Math.min(proj.offset - w / 2, proj.wallLen - w));
          best = { wall, offset: off, dist: proj.dist };
        }
      }
      if (best) {
        onAddOpening(
          best.wall.id,
          toolMode === 'place-door' ? 'swing-door' : 'window',
          best.offset,
        );
      }
      return;
    }

    if (toolMode === 'calibrate-scale') {
      if (!calP1 || (calP1 && calP2)) {
        setCalP1(worldPt);
        setCalP2(null);
        setCalLengthInput('');
        setCalError(null);
      } else {
        const screenDist = Math.hypot(worldPt.x - calP1.x, worldPt.y - calP1.y) * viewport.scale;
        if (screenDist >= 10) {
          setCalP2(worldPt);
          setCalError(null);
        }
      }
      return;
    }

    if (toolMode === 'calibrate-orientation') {
      const hit = findOrientationReferenceAt(worldPt);
      if (hit) {
        onPickOrientationReference({
          point: hit.point,
          canvasDeg: hit.normalDeg,
          note: hit.note,
        });
      }
      return;
    }

    // Select mode: underlay move or canvas pan
    if (underlayMoveMode && doc.underlay && !doc.underlay.locked) {
      dragRef.current = {
        kind: 'underlay',
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        startUX: doc.underlay.x,
        startUY: doc.underlay.y,
        snapshot: doc,
      };
      return;
    }

    dragRef.current = {
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: viewport.panX,
      startPanY: viewport.panY,
      moved: false,
    };
  };

  const handleSvgPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const drag = dragRef.current;

    if (drag?.kind === 'pinch') {
      const p1 = activePointersRef.current.get(drag.p1Id);
      const p2 = activePointersRef.current.get(drag.p2Id);
      if (!p1 || !p2) return;
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const rect = svgRef.current?.getBoundingClientRect();
      const sx = rect ? midX - rect.left : midX;
      const sy = rect ? midY - rect.top : midY;
      const factor = dist / drag.prevDist;
      const dMidX = midX - drag.prevMidX;
      const dMidY = midY - drag.prevMidY;

      onViewportChange((prev) => {
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
        const actualFactor = nextScale / prev.scale;
        return {
          scale: nextScale,
          panX: sx - (sx - prev.panX) * actualFactor + dMidX,
          panY: sy - (sy - prev.panY) * actualFactor + dMidY,
        };
      });

      drag.prevDist = dist;
      drag.prevMidX = midX;
      drag.prevMidY = midY;
      return;
    }

    const worldPt = clientToWorld(e.clientX, e.clientY);
    setHoverWorld(worldPt);

    if (!drag) return;

    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      onViewportChange((prev) => ({
        ...prev,
        panX: drag.startPanX + dx,
        panY: drag.startPanY + dy,
      }));
      return;
    }

    if (drag.kind === 'furniture') {
      drag.moved = true;
      const currentDoc = docRef.current;
      const target = currentDoc.furniture.find((f) => f.id === drag.itemId);
      if (!target) return;

      const rawX = worldPt.x - drag.offsetX;
      const rawY = worldPt.y - drag.offsetY;
      const candidate: FurnitureItem = { ...target, x: rawX, y: rawY };

      let finalX = Math.round(rawX);
      let finalY = Math.round(rawY);
      if (snapEnabled && !e.shiftKey) {
        const thresh = 14 / viewportRef.current.scale;
        const snapped = snapFurniturePosition(candidate, currentDoc, thresh);
        finalX = snapped.x;
        finalY = snapped.y;
        setSnapGuides(snapped.guides);
      } else {
        setSnapGuides([]);
      }

      onUpdateLive((prev) => ({
        ...prev,
        furniture: prev.furniture.map((f) =>
          f.id === drag.itemId ? { ...f, x: finalX, y: finalY } : f,
        ),
      }));
      return;
    }

    if (drag.kind === 'rotate') {
      let deg =
        (Math.atan2(worldPt.y - drag.cy, worldPt.x - drag.cx) * 180) / Math.PI + 90;
      deg = normalizeAngle(deg);
      if (snapEnabled && !e.shiftKey) {
        let bestOblique: number | null = null;
        let bestObliqueDiff = 4;
        for (const w of docRef.current.walls) {
          const wx = w.b.x - w.a.x;
          const wy = w.b.y - w.a.y;
          if (Math.hypot(wx, wy) < 80) continue;
          const base = normalizeAngle((Math.atan2(wy, wx) * 180) / Math.PI);
          for (const k of [0, 90, 180, 270]) {
            const cand = normalizeAngle(base + k);
            const diff = Math.abs(((deg - cand + 540) % 360) - 180);
            if (diff < bestObliqueDiff) {
              bestObliqueDiff = diff;
              bestOblique = cand;
            }
          }
        }
        if (bestOblique !== null) {
          deg = Math.round(bestOblique * 10) / 10;
        } else {
          const nearest15 = Math.round(deg / 15) * 15;
          if (Math.abs(deg - nearest15) <= 5.5) {
            deg = normalizeAngle(nearest15);
          } else {
            deg = Math.round(deg);
          }
        }
      } else {
        deg = Math.round(deg);
      }
      onUpdateLive((prev) => ({
        ...prev,
        furniture: prev.furniture.map((f) =>
          f.id === drag.itemId ? { ...f, rotation: normalizeAngle(deg) } : f,
        ),
      }));
      return;
    }

    if (drag.kind === 'wall-endpoint') {
      const otherWalls = docRef.current.walls.filter((w) => w.id !== drag.wallId);
      const thisWall = docRef.current.walls.find((w) => w.id === drag.wallId);
      const anchor = thisWall
        ? drag.which === 'a'
          ? thisWall.b
          : thisWall.a
        : null;
      const thresh = 14 / viewportRef.current.scale;
      const snapped = snapWallPoint(
        worldPt,
        anchor,
        otherWalls,
        thresh,
        !snapEnabled || e.shiftKey,
      );
      setSnapGuides(snapped.guides);

      onUpdateLive((prev) => ({
        ...prev,
        walls: prev.walls.map((w) =>
          w.id === drag.wallId ? { ...w, [drag.which]: snapped.point } : w,
        ),
      }));
      return;
    }

    if (drag.kind === 'wall-body') {
      const dx = worldPt.x - drag.startWorldX;
      const dy = worldPt.y - drag.startWorldY;
      let candA = { x: Math.round(drag.startA.x + dx), y: Math.round(drag.startA.y + dy) };
      let candB = { x: Math.round(drag.startB.x + dx), y: Math.round(drag.startB.y + dy) };

      if (snapEnabled && !e.shiftKey) {
        const thresh = 14 / viewportRef.current.scale;
        let bestDist = thresh;
        let snapDx = 0;
        let snapDy = 0;
        let hasSnap = false;
        for (const other of docRef.current.walls) {
          if (other.id === drag.wallId) continue;
          for (const targetEp of [other.a, other.b]) {
            for (const selfPt of [candA, candB]) {
              const d = Math.hypot(targetEp.x - selfPt.x, targetEp.y - selfPt.y);
              if (d < bestDist) {
                bestDist = d;
                snapDx = targetEp.x - selfPt.x;
                snapDy = targetEp.y - selfPt.y;
                hasSnap = true;
              }
            }
          }
        }
        if (hasSnap) {
          candA = { x: Math.round(candA.x + snapDx), y: Math.round(candA.y + snapDy) };
          candB = { x: Math.round(candB.x + snapDx), y: Math.round(candB.y + snapDy) };
        }
      }

      setSnapGuides([]);
      onUpdateLive((prev) => ({
        ...prev,
        walls: prev.walls.map((w) =>
          w.id === drag.wallId ? { ...w, a: candA, b: candB } : w,
        ),
      }));
      return;
    }

    if (drag.kind === 'opening') {
      const wall = docRef.current.walls.find((w) => w.id === drag.wallId);
      if (!wall) return;
      const proj = projectPointToWall(worldPt, wall);
      onUpdateLive((prev) => ({
        ...prev,
        openings: prev.openings.map((op) => {
          if (op.id !== drag.openingId) return op;
          const maxOff = Math.max(0, proj.wallLen - op.width);
          const nextOff = Math.max(0, Math.min(maxOff, proj.offset - drag.halfWidth));
          return { ...op, offset: Math.round(nextOff) };
        }),
      }));
      return;
    }

    if (drag.kind === 'underlay') {
      const dx = worldPt.x - drag.startWorldX;
      const dy = worldPt.y - drag.startWorldY;
      onUpdateLive((prev) =>
        prev.underlay
          ? {
              ...prev,
              underlay: {
                ...prev.underlay,
                x: Math.round(drag.startUX + dx),
                y: Math.round(drag.startUY + dy),
              },
            }
          : prev,
      );
      return;
    }

    if (drag.kind === 'compass-ring') {
      const currAngleDeg = (Math.atan2(worldPt.y - drag.cy, worldPt.x - drag.cx) * 180) / Math.PI;
      const delta = currAngleDeg - drag.startAngleDeg;
      let nextTop = normalizeAngle(drag.startTopAzimuth - delta);
      if (!e.shiftKey) {
        const nearest45 = Math.round(nextTop / 45) * 45;
        if (Math.abs(nextTop - nearest45) <= 2) {
          nextTop = normalizeAngle(nearest45);
        }
      }
      const rounded = Math.round(nextTop * 10) / 10;
      const cleanTop = rounded >= 360 ? 0 : rounded;
      onUpdateLive((prev) => ({
        ...prev,
        orientation: {
          topAzimuthDeg: cleanTop,
          referenceNote: prev.orientation?.referenceNote,
          referenceCanvasDeg: prev.orientation?.referenceCanvasDeg,
          referencePoint: prev.orientation?.referencePoint ?? null,
          referenceAzimuthDeg:
            prev.orientation?.referenceCanvasDeg !== undefined
              ? computeRefAzimuthFromTop(prev.orientation.referenceCanvasDeg, cleanTop)
              : prev.orientation?.referenceAzimuthDeg,
          customCenter: prev.orientation?.customCenter ?? null,
        },
      }));
    }
  };

  const handleSvgPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.kind === 'pinch') {
      if (activePointersRef.current.size < 2) {
        dragRef.current = null;
      }
      return;
    }

    dragRef.current = null;
    setSnapGuides([]);

    if (drag.kind === 'pan') {
      if (!drag.moved && toolMode === 'select' && !underlayMoveMode) {
        onSelect(null);
      }
      return;
    }

    if ('snapshot' in drag) {
      onCommitSnapshot(drag.snapshot);
    }
  };

  const startChildPointerDown = (
    e: ReactPointerEvent<SVGGElement | SVGCircleElement>,
    setup: () => DragState | null,
  ) => {
    if (toolMode !== 'select' || underlayMoveMode || e.button !== 0 || spaceDownRef.current) {
      return;
    }
    e.stopPropagation();
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const nextDrag = setup();
    if (nextDrag) {
      dragRef.current = nextDrag;
    }
  };

  const handleConfirmCalibration = () => {
    if (!calP1 || !calP2) return;
    const mm = parseLengthInput(calLengthInput, doc.unit);
    if (!mm || mm < 50) {
      setCalError('请输入有效的实际长度数值。');
      return;
    }
    const ok = onCalibrateUnderlay(calP1, calP2, mm);
    if (ok) {
      setCalP1(null);
      setCalP2(null);
      setCalLengthInput('');
      setCalError(null);
      onChangeToolMode('select');
    } else {
      setCalError('两点距离过近，请重新点选。');
    }
  };

  // Screen-constant visual scaling helper
  const inv = 1 / viewport.scale;

  // Dynamic drafting dot step in mm (scales smoothly across any zoom level)
  const dotStepMm = computeAdaptiveDotStep(viewport.scale);

  // Sort furniture so floor rugs are under solid items, and tuckable chairs appear on top of tables
  const sortedFurniture = useMemo(() => {
    const order: Record<FurnitureItem['layer'], number> = {
      floor: 0,
      solid: 1,
      tuckable: 2,
    };
    return [...doc.furniture].sort((a, b) => order[a.layer] - order[b.layer]);
  }, [doc.furniture]);

  const selectedFurniture =
    selection?.kind === 'furniture'
      ? doc.furniture.find((f) => f.id === selection.id) ?? null
      : null;

  const selectedWall =
    selection?.kind === 'wall'
      ? doc.walls.find((w) => w.id === selection.id) ?? null
      : null;

  const clearances = useMemo(() => {
    if (!selectedFurniture) return [];
    return computeClearances(selectedFurniture, doc);
  }, [doc, selectedFurniture]);

  const blockedDoorIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const info of Object.values(conflicts)) {
      for (const did of info.blockingDoorIds) set.add(did);
    }
    return set;
  }, [conflicts]);

  const wallMap = useMemo(
    () => new Map(doc.walls.map((w) => [w.id, w])),
    [doc.walls],
  );

  const cursorStyle = spacePressed
    ? 'grab'
    : toolMode === 'draw-wall' ||
        toolMode === 'calibrate-scale' ||
        toolMode === 'calibrate-orientation'
      ? 'crosshair'
      : toolMode === 'place-door' || toolMode === 'place-window'
        ? 'copy'
        : underlayMoveMode
          ? 'move'
          : 'default';

  const activeTopAzimuthDeg = doc.orientation?.topAzimuthDeg ?? 0;

  const houseCenterInfo = useMemo(
    () =>
      overlayMode !== 'none' || toolMode === 'calibrate-orientation'
        ? computeHouseCenter(doc, rooms)
        : null,
    [doc, overlayMode, rooms, toolMode],
  );

  const findOrientationReferenceAt = useCallback(
    (worldPt: Point) => {
      const center = computeHouseCenter(doc, rooms).center;
      const maxDist = 36 / viewport.scale;
      let best: {
        wall: WallSegment;
        point: Point;
        normalDeg: number;
        note: string;
        dist: number;
      } | null = null;

      for (const wall of doc.walls) {
        const proj = projectPointToWall(worldPt, wall);
        if (proj.wallLen < 20 || proj.dist > maxDist) continue;
        const { normalDeg } = computeWallOutwardNormal(wall, center);
        const dx = wall.b.x - wall.a.x;
        const dy = wall.b.y - wall.a.y;
        const tx = dx / proj.wallLen;
        const ty = dy / proj.wallLen;

        // Check if cursor is near an opening on this wall
        const matchedOp = doc.openings.find(
          (op) =>
            op.wallId === wall.id &&
            proj.offset >= op.offset - 80 &&
            proj.offset <= op.offset + op.width + 80,
        );

        const point = matchedOp
          ? {
              x: Math.round(wall.a.x + tx * (matchedOp.offset + matchedOp.width / 2)),
              y: Math.round(wall.a.y + ty * (matchedOp.offset + matchedOp.width / 2)),
            }
          : {
              x: Math.round(proj.closest.x),
              y: Math.round(proj.closest.y),
            };

        const note = matchedOp
          ? matchedOp.type === 'window'
            ? '参考窗户'
            : matchedOp.type === 'sliding-door'
              ? '参考推拉门'
              : '参考房门'
          : '参考墙面';

        if (!best || proj.dist < best.dist) {
          best = { wall, point, normalDeg, note, dist: proj.dist };
        }
      }
      return best;
    },
    [doc, rooms, viewport.scale],
  );

  const orientationHoverPreview = useMemo(() => {
    if (toolMode !== 'calibrate-orientation' || !hoverWorld) return null;
    return findOrientationReferenceAt(hoverWorld);
  }, [findOrientationReferenceAt, hoverWorld, toolMode]);

  const baguaGridSize = useMemo(() => {
    if (overlayMode !== 'bagua' || !houseCenterInfo) return 0;
    return computeBaguaGridSize(
      doc,
      houseCenterInfo.center,
      getBaguaRotationDeg(activeTopAzimuthDeg),
    );
  }, [activeTopAzimuthDeg, doc, houseCenterInfo, overlayMode]);

  const cardinalAnchorRadius = useMemo(() => {
    if (overlayMode === 'none' || !houseCenterInfo) return 2200;
    let maxR = 1400;
    for (const w of doc.walls) {
      maxR = Math.max(
        maxR,
        Math.hypot(w.a.x - houseCenterInfo.center.x, w.a.y - houseCenterInfo.center.y),
        Math.hypot(w.b.x - houseCenterInfo.center.x, w.b.y - houseCenterInfo.center.y),
      );
    }
    for (const f of doc.furniture) {
      for (const c of getFurnitureCorners(f, 0)) {
        maxR = Math.max(
          maxR,
          Math.hypot(c.x - houseCenterInfo.center.x, c.y - houseCenterInfo.center.y),
        );
      }
    }
    return maxR + 420;
  }, [doc.furniture, doc.walls, houseCenterInfo, overlayMode]);

  const renderOpening = (op: WallOpening, isPreview = false) => {
    const wall = wallMap.get(op.wallId);
    if (!wall) return null;
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 20) return null;

    const tx = dx / len;
    const ty = dy / len;
    const sOff = Math.max(0, Math.min(op.offset, len));
    const eOff = Math.max(sOff, Math.min(op.offset + op.width, len));
    const p1 = { x: wall.a.x + tx * sOff, y: wall.a.y + ty * sOff };
    const p2 = { x: wall.a.x + tx * eOff, y: wall.a.y + ty * eOff };

    const isSelected = !isPreview && selection?.kind === 'opening' && selection.id === op.id;
    const isBlocked = !isPreview && blockedDoorIdSet.has(op.id);
    const strokeClr = isBlocked ? '#C9403A' : isSelected ? '#1D5B66' : '#1D5B66';

    const swing =
      op.type === 'swing-door' ? getDoorSwingGeometry(wall, op) : null;

    const wallStrokeW = Math.min(13 * inv, Math.max(4.5 * inv, 65));

    return (
      <g
        key={isPreview ? 'preview-op' : op.id}
        opacity={isPreview ? 0.6 : 1}
        style={{
          cursor: toolMode === 'select' && !underlayMoveMode ? 'grab' : 'inherit',
          pointerEvents:
            !isPreview && toolMode === 'select' && !underlayMoveMode ? 'auto' : 'none',
        }}
        onPointerDown={
          isPreview
            ? undefined
            : (e) =>
                startChildPointerDown(e, () => {
                  onSelect({ kind: 'opening', id: op.id });
                  return {
                    kind: 'opening',
                    openingId: op.id,
                    wallId: op.wallId,
                    halfWidth: op.width / 2,
                    snapshot: docRef.current,
                  };
                })
        }
      >
        {/* Mask the wall gap */}
        <line
          x1={p1.x}
          y1={p1.y}
          x2={p2.x}
          y2={p2.y}
          stroke="#FFFFFF"
          strokeWidth={wallStrokeW + 3 * inv}
          strokeLinecap="butt"
        />

        {op.type === 'window' && (
          <>
            <line
              x1={p1.x - ty * 2.5 * inv}
              y1={p1.y + tx * 2.5 * inv}
              x2={p2.x - ty * 2.5 * inv}
              y2={p2.y + tx * 2.5 * inv}
              stroke={strokeClr}
              strokeWidth={2 * inv}
            />
            <line
              x1={p1.x + ty * 2.5 * inv}
              y1={p1.y - tx * 2.5 * inv}
              x2={p2.x + ty * 2.5 * inv}
              y2={p2.y - tx * 2.5 * inv}
              stroke={strokeClr}
              strokeWidth={2 * inv}
            />
          </>
        )}

        {op.type === 'sliding-door' && (
          <>
            <line
              x1={p1.x - ty * 2.5 * inv}
              y1={p1.y + tx * 2.5 * inv}
              x2={(p1.x + p2.x) / 2 - ty * 2.5 * inv}
              y2={(p1.y + p2.y) / 2 + tx * 2.5 * inv}
              stroke={strokeClr}
              strokeWidth={2.5 * inv}
            />
            <line
              x1={(p1.x + p2.x) / 2 + ty * 2.5 * inv}
              y1={(p1.y + p2.y) / 2 - tx * 2.5 * inv}
              x2={p2.x + ty * 2.5 * inv}
              y2={p2.y - tx * 2.5 * inv}
              stroke={strokeClr}
              strokeWidth={2.5 * inv}
            />
          </>
        )}

        {swing && (
          <>
            <path
              d={swing.arcPath}
              fill={isBlocked ? 'rgba(201, 64, 58, 0.14)' : 'rgba(29, 91, 102, 0.07)'}
              stroke={strokeClr}
              strokeWidth={1.4 * inv}
              strokeDasharray={`${5 * inv} ${4 * inv}`}
            />
            <line
              x1={swing.hingePoint.x}
              y1={swing.hingePoint.y}
              x2={swing.openTipPoint.x}
              y2={swing.openTipPoint.y}
              stroke={strokeClr}
              strokeWidth={3.2 * inv}
              strokeLinecap="round"
            />
          </>
        )}

        {isSelected && (
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke="#1D5B66"
            strokeWidth={8 * inv}
            strokeOpacity={0.25}
            strokeLinecap="round"
          />
        )}

        {/* Generous touch target */}
        <line
          x1={p1.x}
          y1={p1.y}
          x2={p2.x}
          y2={p2.y}
          stroke="transparent"
          strokeWidth={26 * inv}
        />
      </g>
    );
  };

  return (
    <main className="canvas-stage">
      {/* Contextual Top Banner */}
      {(toolMode !== 'select' || underlayMoveMode) && (
        <div className="canvas-banner-top" role="status">
          {toolMode === 'draw-wall' && (
            <>
              <span>
                {drawAnchor
                  ? typedWallLength
                    ? `输入墙长: ${typedWallLength} ${doc.unit}（按 Enter 确认）`
                    : '点击确定终点（可敲数字+Enter定长，双击或按 Esc 结束）'
                  : '点击画布确定墙体起点（自动正交与端点吸附）'}
              </span>
              {drawAnchor && (
                <button
                  id="btn-finish-wall-draw"
                  type="button"
                  className="btn btn-sm btn-soft"
                  onClick={() => {
                    setDrawAnchor(null);
                    setTypedWallLength('');
                  }}
                >
                  断开重画
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onChangeToolMode('select')}
              >
                <Check size={14} />
                结束画墙
              </button>
            </>
          )}

          {toolMode === 'place-door' && (
            <>
              <span>点击任意墙体放置平开门</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onChangeToolMode('select')}
              >
                完成
              </button>
            </>
          )}

          {toolMode === 'place-window' && (
            <>
              <span>点击任意墙体放置窗户</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onChangeToolMode('select')}
              >
                完成
              </button>
            </>
          )}

          {toolMode === 'calibrate-scale' && (
            <>
              <span>
                {!calP1
                  ? '第 1 步：点击底图上一条已知墙长的起点'
                  : !calP2
                    ? '第 2 步：点击该墙段的终点'
                    : '请在下方输入真实长度完成比例标定'}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onChangeToolMode('select')}
              >
                取消
              </button>
            </>
          )}

          {toolMode === 'calibrate-orientation' && (
            <>
              <span>点击任意墙面或窗户，自动取垂直朝外方向作为罗盘基准</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onChangeToolMode('select')}
              >
                取消
              </button>
            </>
          )}

          {underlayMoveMode && toolMode === 'select' && (
            <>
              <span>拖拽画布以对齐底图位置</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={onFinishUnderlayMove}
              >
                完成对齐
              </button>
            </>
          )}
        </div>
      )}

      {/* Calibration floating input card */}
      {toolMode === 'calibrate-scale' && calP1 && calP2 && (
        <div className="calibrate-float-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13 }}>输入两点之间的实际长度</strong>
            <button
              type="button"
              className="btn btn-icon btn-sm"
              onClick={() => {
                setCalP1(null);
                setCalP2(null);
              }}
              title="重新选点"
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <div className="input-with-unit" style={{ flex: 1 }}>
              <input
                id="calibrate-length-input"
                className="input"
                autoFocus
                inputMode="decimal"
                placeholder={doc.unit === 'mm' ? '例如 3800' : doc.unit === 'cm' ? '例如 380' : '例如 3.8'}
                value={calLengthInput}
                onChange={(e) => setCalLengthInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmCalibration();
                }}
              />
              <span className="input-unit-tag">{doc.unit}</span>
            </div>
            <button
              id="btn-confirm-calibration"
              type="button"
              className="btn btn-primary"
              onClick={handleConfirmCalibration}
            >
              确认标定
            </button>
          </div>
          {calError && (
            <span style={{ fontSize: 12, color: 'var(--danger)' }}>{calError}</span>
          )}
        </div>
      )}

      {/* Core SVG Canvas */}
      <svg
        ref={svgRef}
        id="floorplan-svg"
        className="canvas-svg"
        style={{ cursor: cursorStyle }}
        onWheel={handleWheel}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={handleSvgPointerUp}
        onDoubleClick={() => {
          if (toolMode === 'draw-wall' && drawAnchor) {
            setDrawAnchor(null);
            setTypedWallLength('');
          }
        }}
      >
        <defs>
          <pattern
            id="draft-dots"
            width={dotStepMm}
            height={dotStepMm}
            patternUnits="userSpaceOnUse"
          >
            <circle cx={0} cy={0} r={1.25 * inv} fill="#CBC6BA" />
          </pattern>
        </defs>

        <g transform={`translate(${viewport.panX}, ${viewport.panY}) scale(${viewport.scale})`}>
          {/* Infinite subtle drafting dots covering the visible viewport */}
          <rect
            x={-viewport.panX / viewport.scale}
            y={-viewport.panY / viewport.scale}
            width={svgSize.width / viewport.scale}
            height={svgSize.height / viewport.scale}
            fill="url(#draft-dots)"
            pointerEvents="none"
          />

          {/* 1. Underlay Image */}
          {doc.underlay && doc.underlay.visible && underlayDataUrl && (
            <g pointerEvents="none">
              {(() => {
                const u = doc.underlay;
                const uw = u.naturalWidth * u.mmPerPixel;
                const uh = u.naturalHeight * u.mmPerPixel;
                const cx = u.x + uw / 2;
                const cy = u.y + uh / 2;
                return (
                  <>
                    <image
                      href={underlayDataUrl}
                      x={u.x}
                      y={u.y}
                      width={uw}
                      height={uh}
                      opacity={u.opacity}
                      preserveAspectRatio="none"
                      transform={
                        u.rotation !== 0 ? `rotate(${u.rotation} ${cx} ${cy})` : undefined
                      }
                    />
                    {underlayMoveMode && (
                      <rect
                        x={u.x}
                        y={u.y}
                        width={uw}
                        height={uh}
                        fill="none"
                        stroke="#1D5B66"
                        strokeWidth={2 * inv}
                        strokeDasharray={`${8 * inv} ${5 * inv}`}
                        transform={
                          u.rotation !== 0 ? `rotate(${u.rotation} ${cx} ${cy})` : undefined
                        }
                      />
                    )}
                  </>
                );
              })()}
            </g>
          )}

          {/* 2. Closed Room Floor Fills */}
          <g pointerEvents="none">
            {rooms.map((poly, idx) => {
              const ptsStr = poly.map((p) => `${p.x},${p.y}`).join(' ');
              const centroid = getPolygonCentroid(poly);
              const areaStr = formatArea(polygonAreaMm2(poly));
              return (
                <g key={`room-${idx}`}>
                  <polygon
                    points={ptsStr}
                    fill="#FFFFFF"
                    fillOpacity={doc.underlay?.visible ? 0.55 : 0.92}
                  />
                  <text
                    x={centroid.x}
                    y={centroid.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#8A928D"
                    fillOpacity={0.65}
                    fontSize={13 * inv}
                    fontFamily="var(--font-mono)"
                    fontWeight={600}
                  >
                    {areaStr}
                  </text>
                </g>
              );
            })}
          </g>

          {/* 3 & 4. Furniture Items (floor -> solid -> tuckable) */}
          <g>
            {sortedFurniture.map((item) => {
              const isSelected =
                selection?.kind === 'furniture' && selection.id === item.id;
              const conflict = conflicts[item.id];
              const hasWarning = Boolean(conflict?.hasWarning);
              const normRot = normalizeAngle(item.rotation);
              const flipText = normRot > 90 && normRot <= 270;

              const strokeColor = hasWarning
                ? '#C9403A'
                : isSelected
                  ? '#1D5B66'
                  : item.strokeColor;

              const fontWorld = Math.max(
                44,
                Math.min(125, Math.min(item.width / 5.5, item.depth / 3.4)),
              );
              const subFontWorld = Math.max(36, fontWorld * 0.78);
              const dimStr = `${formatLength(item.width, doc.unit, false)}×${formatLength(
                item.depth,
                doc.unit,
                false,
              )}`;

              return (
                <g
                  key={item.id}
                  data-furniture-id={item.id}
                  transform={`translate(${item.x}, ${item.y}) rotate(${item.rotation})`}
                  style={{
                    cursor:
                      toolMode === 'select' && !underlayMoveMode ? 'grab' : 'inherit',
                    pointerEvents:
                      toolMode === 'select' && !underlayMoveMode ? 'auto' : 'none',
                  }}
                  onPointerDown={(e) =>
                    startChildPointerDown(e, () => {
                      onSelect({ kind: 'furniture', id: item.id });
                      const wPt = clientToWorld(e.clientX, e.clientY);
                      return {
                        kind: 'furniture',
                        itemId: item.id,
                        offsetX: wPt.x - item.x,
                        offsetY: wPt.y - item.y,
                        snapshot: docRef.current,
                        moved: false,
                      };
                    })
                  }
                  onDoubleClick={(e) => {
                    if (toolMode === 'select' && !underlayMoveMode) {
                      e.stopPropagation();
                      onSelect({ kind: 'furniture', id: item.id });
                      onFocusFurnitureName?.();
                    }
                  }}
                >
                  {isSelected && (
                    <rect
                      x={-item.width / 2 - 4 * inv}
                      y={-item.depth / 2 - 4 * inv}
                      width={item.width + 8 * inv}
                      height={item.depth + 8 * inv}
                      rx={Math.min(80, item.width * 0.08)}
                      fill="none"
                      stroke="#1D5B66"
                      strokeOpacity={0.28}
                      strokeWidth={3 * inv}
                    />
                  )}

                  <rect
                    x={-item.width / 2}
                    y={-item.depth / 2}
                    width={item.width}
                    height={item.depth}
                    rx={Math.min(50, item.width * 0.06, item.depth * 0.06)}
                    fill={item.color}
                    fillOpacity={item.layer === 'floor' ? 0.72 : 0.95}
                    stroke={strokeColor}
                    strokeWidth={(isSelected || hasWarning ? 2.4 : 1.6) * inv}
                    strokeDasharray={
                      item.layer === 'floor' ? `${7 * inv} ${5 * inv}` : undefined
                    }
                  />

                  {hasWarning && (
                    <rect
                      x={-item.width / 2}
                      y={-item.depth / 2}
                      width={item.width}
                      height={item.depth}
                      rx={Math.min(50, item.width * 0.06, item.depth * 0.06)}
                      fill="#C9403A"
                      fillOpacity={0.1}
                      pointerEvents="none"
                    />
                  )}

                  {/* Upright readable name + dimensions */}
                  <g transform={flipText ? 'rotate(180)' : undefined} pointerEvents="none">
                    {item.depth * viewport.scale >= 34 && item.width * viewport.scale >= 44 ? (
                      <>
                        <text
                          x={0}
                          y={-subFontWorld * 0.65}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#1F2421"
                          fontSize={fontWorld}
                          fontWeight={600}
                        >
                          {item.name}
                        </text>
                        <text
                          x={0}
                          y={fontWorld * 0.72}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#5C6460"
                          fontSize={subFontWorld}
                          fontFamily="var(--font-mono)"
                          fontWeight={500}
                        >
                          {dimStr}
                        </text>
                      </>
                    ) : (
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#1F2421"
                        fontSize={fontWorld}
                        fontWeight={600}
                      >
                        {item.name}
                      </text>
                    )}
                  </g>
                </g>
              );
            })}
          </g>

          {/* 5. Walls + Wall Dimensions */}
          <g>
            {doc.walls.map((wall) => {
              const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
              const isSelected = selection?.kind === 'wall' && selection.id === wall.id;
              const wallStrokeW = Math.min(13 * inv, Math.max(4.5 * inv, 65));

              const mx = (wall.a.x + wall.b.x) / 2;
              const my = (wall.a.y + wall.b.y) / 2;
              const dx = wall.b.x - wall.a.x;
              const dy = wall.b.y - wall.a.y;
              const label = formatLength(len, doc.unit);
              const pillW = Math.max(46 * inv, (label.length * 7.5 + 14) * inv);
              const pillH = 20 * inv;
              const ux = len > 1 ? dx / len : 1;
              const uy = len > 1 ? dy / len : 0;
              // Normal pointing outward for clockwise rooms: (uy, -ux)
              const outNx = uy;
              const outNy = -ux;
              const offsetDist =
                Math.abs(outNx) * (pillW / 2 + 12 * inv) +
                Math.abs(outNy) * (pillH / 2 + 10 * inv);
              const nx = outNx * offsetDist;
              const ny = outNy * offsetDist;

              return (
                <g key={wall.id}>
                  <line
                    x1={wall.a.x}
                    y1={wall.a.y}
                    x2={wall.b.x}
                    y2={wall.b.y}
                    stroke={isSelected ? '#1D5B66' : '#1F2421'}
                    strokeWidth={isSelected ? wallStrokeW + 2 * inv : wallStrokeW}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />

                  {/* Generous interactive hit line */}
                  <line
                    x1={wall.a.x}
                    y1={wall.a.y}
                    x2={wall.b.x}
                    y2={wall.b.y}
                    stroke="transparent"
                    strokeWidth={24 * inv}
                    style={{
                      cursor:
                        toolMode === 'select' && !underlayMoveMode ? 'grab' : 'inherit',
                      pointerEvents:
                        toolMode === 'select' && !underlayMoveMode ? 'auto' : 'none',
                    }}
                    onPointerDown={(e) =>
                      startChildPointerDown(e, () => {
                        const wPt = clientToWorld(e.clientX, e.clientY);
                        onSelect({ kind: 'wall', id: wall.id });
                        return {
                          kind: 'wall-body',
                          wallId: wall.id,
                          startWorldX: wPt.x,
                          startWorldY: wPt.y,
                          startA: { ...wall.a },
                          startB: { ...wall.b },
                          snapshot: docRef.current,
                        };
                      })
                    }
                  />

                  {/* Wall length pill */}
                  {len * viewport.scale >= 38 && (
                    <g pointerEvents="none" transform={`translate(${mx + nx}, ${my + ny})`}>
                      <rect
                        x={-pillW / 2}
                        y={-pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={5 * inv}
                        fill="rgba(255, 255, 255, 0.94)"
                        stroke={isSelected ? '#1D5B66' : '#D5D0C5'}
                        strokeWidth={1 * inv}
                      />
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill={isSelected ? '#1D5B66' : '#3C423E'}
                        fontSize={11 * inv}
                        fontFamily="var(--font-mono)"
                        fontWeight={600}
                      >
                        {label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* 6. Openings & Placement Preview */}
          <g>
            {doc.openings.map((op) => renderOpening(op, false))}
            {openingPreview &&
              renderOpening(
                {
                  id: 'preview',
                  wallId: openingPreview.wall.id,
                  type: toolMode === 'place-door' ? 'swing-door' : 'window',
                  offset: openingPreview.offset,
                  width: openingPreview.width,
                  swingSide: 1,
                  hinge: 'start',
                },
                true,
              )}
          </g>

          {/* 7. Live 4-Way Clearance Rulers for Selected Furniture */}
          {selectedFurniture && (
            <g pointerEvents="none">
              {clearances.map((c) => {
                const isTight = c.severity === 'tight';
                const isNarrow = c.severity === 'narrow';
                const color = isTight ? '#C9403A' : isNarrow ? '#C87A19' : '#1D5B66';
                const pillFill = isTight
                  ? '#FCECEB'
                  : isNarrow
                    ? '#FEF5E7'
                    : 'rgba(255,255,255,0.95)';
                const mx = (c.from.x + c.to.x) / 2;
                const my = (c.from.y + c.to.y) / 2;
                const dx = c.to.x - c.from.x;
                const dy = c.to.y - c.from.y;
                const distPx = Math.hypot(dx, dy) * viewport.scale;
                if (distPx < 10) return null;

                // Perpendicular end ticks
                const len = Math.max(1, Math.hypot(dx, dy));
                const px = (-dy / len) * 5 * inv;
                const py = (dx / len) * 5 * inv;
                const label = formatLength(c.distanceMm, doc.unit);
                const pillW = Math.max(42 * inv, (label.length * 7.5 + 12) * inv);
                const pillH = 19 * inv;

                return (
                  <g key={c.direction}>
                    <line
                      x1={c.from.x}
                      y1={c.from.y}
                      x2={c.to.x}
                      y2={c.to.y}
                      stroke={color}
                      strokeWidth={1.5 * inv}
                      strokeDasharray={`${4 * inv} ${3 * inv}`}
                    />
                    <line
                      x1={c.from.x - px}
                      y1={c.from.y - py}
                      x2={c.from.x + px}
                      y2={c.from.y + py}
                      stroke={color}
                      strokeWidth={1.6 * inv}
                    />
                    <line
                      x1={c.to.x - px}
                      y1={c.to.y - py}
                      x2={c.to.x + px}
                      y2={c.to.y + py}
                      stroke={color}
                      strokeWidth={1.6 * inv}
                    />
                    {distPx >= 18 && (
                      <g transform={`translate(${mx}, ${my})`}>
                        <rect
                          x={-pillW / 2}
                          y={-pillH / 2}
                          width={pillW}
                          height={pillH}
                          rx={5 * inv}
                          fill={pillFill}
                          stroke={color}
                          strokeWidth={1.1 * inv}
                        />
                        <text
                          x={0}
                          y={0}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={color}
                          fontSize={11 * inv}
                          fontFamily="var(--font-mono)"
                          fontWeight={600}
                        >
                          {label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* 8. Snap Guides, Active Handles, Wall Draw Preview & Calibration Overlay */}
          <g pointerEvents="none">
            {snapGuides.map((g, idx) => (
              <line
                key={`sg-${idx}`}
                x1={g.a.x}
                y1={g.a.y}
                x2={g.b.x}
                y2={g.b.y}
                stroke="#1D5B66"
                strokeWidth={1.2 * inv}
                strokeDasharray={`${5 * inv} ${4 * inv}`}
                strokeOpacity={0.75}
              />
            ))}

            {/* Draw-wall preview */}
            {toolMode === 'draw-wall' && drawSnapResult && (
              <>
                {drawAnchor && (
                  <>
                    <line
                      x1={drawAnchor.x}
                      y1={drawAnchor.y}
                      x2={drawSnapResult.point.x}
                      y2={drawSnapResult.point.y}
                      stroke="#1D5B66"
                      strokeWidth={6 * inv}
                      strokeOpacity={0.7}
                      strokeLinecap="round"
                    />
                    <circle cx={drawAnchor.x} cy={drawAnchor.y} r={5 * inv} fill="#1D5B66" />
                    {(() => {
                      const previewLen = Math.hypot(
                        drawSnapResult.point.x - drawAnchor.x,
                        drawSnapResult.point.y - drawAnchor.y,
                      );
                      if (previewLen * viewport.scale < 24) return null;
                      const mx = (drawAnchor.x + drawSnapResult.point.x) / 2;
                      const my = (drawAnchor.y + drawSnapResult.point.y) / 2 - 18 * inv;
                      const previewDeg = Math.round(
                        normalizeAngle(
                          (Math.atan2(
                            drawSnapResult.point.y - drawAnchor.y,
                            drawSnapResult.point.x - drawAnchor.x,
                          ) *
                            180) /
                            Math.PI,
                        ),
                      );
                      const label = `${formatLength(previewLen, doc.unit)} · ${previewDeg}°`;
                      const pw = (label.length * 8 + 16) * inv;
                      return (
                        <g transform={`translate(${mx}, ${my})`}>
                          <rect
                            x={-pw / 2}
                            y={-11 * inv}
                            width={pw}
                            height={22 * inv}
                            rx={5 * inv}
                            fill="#1D5B66"
                          />
                          <text
                            x={0}
                            y={0}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#FFFFFF"
                            fontSize={11.5 * inv}
                            fontFamily="var(--font-mono)"
                            fontWeight={600}
                          >
                            {label}
                          </text>
                        </g>
                      );
                    })()}
                  </>
                )}
                {drawSnapResult.guides.map((g, idx) => (
                  <line
                    key={`wg-${idx}`}
                    x1={g.a.x}
                    y1={g.a.y}
                    x2={g.b.x}
                    y2={g.b.y}
                    stroke="#1D5B66"
                    strokeWidth={1.1 * inv}
                    strokeDasharray={`${4 * inv} ${4 * inv}`}
                    strokeOpacity={0.65}
                  />
                ))}
                <circle
                  cx={drawSnapResult.point.x}
                  cy={drawSnapResult.point.y}
                  r={(drawSnapResult.snappedToEndpoint ? 8 : 5) * inv}
                  fill={drawSnapResult.snappedToEndpoint ? 'rgba(29,91,102,0.22)' : '#1D5B66'}
                  stroke="#1D5B66"
                  strokeWidth={2 * inv}
                />
              </>
            )}

            {/* Calibration line */}
            {toolMode === 'calibrate-scale' && calP1 && (
              <>
                <circle cx={calP1.x} cy={calP1.y} r={6 * inv} fill="#1D5B66" />
                {(calP2 || hoverWorld) && (
                  <line
                    x1={calP1.x}
                    y1={calP1.y}
                    x2={(calP2 ?? hoverWorld)!.x}
                    y2={(calP2 ?? hoverWorld)!.y}
                    stroke="#1D5B66"
                    strokeWidth={2.5 * inv}
                    strokeDasharray={`${6 * inv} ${4 * inv}`}
                  />
                )}
                {calP2 && <circle cx={calP2.x} cy={calP2.y} r={6 * inv} fill="#1D5B66" />}
              </>
            )}

            {/* 1-Click Wall/Window Orientation Picker Hover Preview */}
            {toolMode === 'calibrate-orientation' && orientationHoverPreview && (() => {
              const { wall, point, normalDeg, note } = orientationHoverPreview;
              const rad = degToRad(normalDeg);
              const ux = Math.cos(rad);
              const uy = Math.sin(rad);
              const len = 72 * inv;
              const endPt = { x: point.x + ux * len, y: point.y + uy * len };
              const hl = 12 * inv;
              const hs = 6.5 * inv;
              const headPts = `${endPt.x},${endPt.y} ${endPt.x - ux * hl - uy * hs},${endPt.y - uy * hl + ux * hs} ${endPt.x - ux * hl + uy * hs},${endPt.y - uy * hl - ux * hs}`;
              const lx = point.x + ux * (len + 28 * inv);
              const ly = point.y + uy * (len + 28 * inv);
              const lbl = `点击锁定：${note}朝外`;
              const pw = (lbl.length * 10 + 16) * inv;
              return (
                <g>
                  <line
                    x1={wall.a.x}
                    y1={wall.a.y}
                    x2={wall.b.x}
                    y2={wall.b.y}
                    stroke="#C9403A"
                    strokeWidth={8 * inv}
                    strokeOpacity={0.35}
                    strokeLinecap="round"
                  />
                  <circle cx={point.x} cy={point.y} r={5.5 * inv} fill="#C9403A" stroke="#FFFFFF" strokeWidth={1.8 * inv} />
                  <line
                    x1={point.x}
                    y1={point.y}
                    x2={endPt.x}
                    y2={endPt.y}
                    stroke="#C9403A"
                    strokeWidth={2.8 * inv}
                    strokeLinecap="round"
                  />
                  <polygon points={headPts} fill="#C9403A" />
                  <g transform={`translate(${lx}, ${ly})`}>
                    <rect
                      x={-pw / 2}
                      y={-11 * inv}
                      width={pw}
                      height={22 * inv}
                      rx={5 * inv}
                      fill="#C9403A"
                    />
                    <text
                      x={0}
                      y={0}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#FFFFFF"
                      fontSize={11 * inv}
                      fontWeight={600}
                    >
                      {lbl}
                    </text>
                  </g>
                </g>
              );
            })()}

            {/* Live Orientation / Bagua Overlay */}
            {overlayMode !== 'none' && houseCenterInfo && (() => {
              const { center, isCustom } = houseCenterInfo;
              const baguaRot = getBaguaRotationDeg(activeTopAzimuthDeg);
              const cellSize = baguaGridSize / 3;
              const halfGrid = baguaGridSize / 2;
              const rotRad = degToRad(baguaRot);
              const cosR = Math.cos(rotRad);
              const sinR = Math.sin(rotRad);
              const cardinalDirs = [
                { az: 0, label: '北' },
                { az: 90, label: '东' },
                { az: 180, label: '南' },
                { az: 270, label: '西' },
              ];

              return (
                <g>
                  {overlayMode === 'bagua' && baguaGridSize > 0 && (
                    <g>
                      {/* Rotated 3x3 Bagua grid cells & borders */}
                      <g transform={`translate(${center.x}, ${center.y}) rotate(${baguaRot})`}>
                        {BAGUA_CELLS.map((cell) => {
                          const x0 = -halfGrid + cell.col * cellSize;
                          const y0 = -halfGrid + cell.row * cellSize;
                          return (
                            <rect
                              key={`bg-${cell.num}`}
                              x={x0}
                              y={y0}
                              width={cellSize}
                              height={cellSize}
                              fill={cell.tint}
                              stroke="#1F2421"
                              strokeOpacity={0.35}
                              strokeWidth={1.6 * inv}
                            />
                          );
                        })}
                        <rect
                          x={-halfGrid}
                          y={-halfGrid}
                          width={baguaGridSize}
                          height={baguaGridSize}
                          fill="none"
                          stroke="#1F2421"
                          strokeOpacity={0.6}
                          strokeWidth={2.4 * inv}
                        />
                      </g>

                      {/* Upright Bagua cell typography */}
                      {BAGUA_CELLS.map((cell) => {
                        const lx = -halfGrid + (cell.col + 0.5) * cellSize;
                        const ly = -halfGrid + (cell.row + 0.5) * cellSize;
                        const wx = center.x + lx * cosR - ly * sinR;
                        const wy = center.y + lx * sinR + ly * cosR;
                        const numSz = Math.max(13 * inv, Math.min(24 * inv, cellSize * 0.11));
                        const guaSz = Math.max(15 * inv, Math.min(28 * inv, cellSize * 0.14));
                        const dirSz = Math.max(10 * inv, Math.min(13 * inv, cellSize * 0.08));
                        return (
                          <g key={`bgt-${cell.num}`} transform={`translate(${wx}, ${wy})`}>
                            <text
                              x={0}
                              y={-guaSz * 0.72}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill={cell.accent}
                              fillOpacity={0.85}
                              fontSize={numSz}
                              fontFamily="var(--font-mono)"
                              fontWeight={700}
                            >
                              {cell.num} · {cell.element}
                            </text>
                            <text
                              x={0}
                              y={guaSz * 0.16}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill={cell.accent}
                              fillOpacity={0.92}
                              fontSize={guaSz}
                              fontWeight={700}
                            >
                              {cell.gua}
                            </text>
                            <text
                              x={0}
                              y={guaSz * 0.95}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill="#3C423E"
                              fillOpacity={0.78}
                              fontSize={dirSz}
                              fontWeight={600}
                            >
                              {cell.dir}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  )}

                  {/* Cardinal Direction Arrows */}
                  {cardinalDirs.map((cd) => {
                    const rad = azimuthToCanvasRad(cd.az, activeTopAzimuthDeg);
                    const ux = Math.cos(rad);
                    const uy = Math.sin(rad);
                    const rBase = cardinalAnchorRadius;
                    const rTip = rBase + 360;
                    const x1 = center.x + ux * rBase;
                    const y1 = center.y + uy * rBase;
                    const x2 = center.x + ux * rTip;
                    const y2 = center.y + uy * rTip;
                    const hl = 12 * inv;
                    const hs = 6.5 * inv;
                    const pts = `${x2},${y2} ${x2 - ux * hl - uy * hs},${y2 - uy * hl + ux * hs} ${x2 - ux * hl + uy * hs},${y2 - uy * hl - ux * hs}`;
                    const lx = center.x + ux * (rTip + 22 * inv);
                    const ly = center.y + uy * (rTip + 22 * inv);
                    return (
                      <g key={`card-${cd.az}`}>
                        <line
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke="#C9403A"
                          strokeWidth={2.8 * inv}
                          strokeLinecap="round"
                        />
                        <polygon points={pts} fill="#C9403A" />
                        <text
                          x={lx}
                          y={ly}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#C9403A"
                          fontSize={16 * inv}
                          fontWeight={700}
                        >
                          {cd.label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Locked Wall/Window Reference Normal Arrow */}
                  {doc.orientation?.referencePoint &&
                    doc.orientation.referenceCanvasDeg !== undefined && (() => {
                      const pt = doc.orientation.referencePoint;
                      const cDeg = doc.orientation.referenceCanvasDeg;
                      const rad = degToRad(cDeg);
                      const ux = Math.cos(rad);
                      const uy = Math.sin(rad);
                      const len = 66 * inv;
                      const ex = pt.x + ux * len;
                      const ey = pt.y + uy * len;
                      const hl = 11 * inv;
                      const hs = 6 * inv;
                      const headPts = `${ex},${ey} ${ex - ux * hl - uy * hs},${ey - uy * hl + ux * hs} ${ex - ux * hl + uy * hs},${ey - uy * hl - ux * hs}`;
                      const refAz = computeRefAzimuthFromTop(cDeg, activeTopAzimuthDeg);
                      const pillTxt = `${azimuthToDirectionName(refAz)} ${refAz}°`;
                      const pw = (pillTxt.length * 8 + 16) * inv;
                      const lx = pt.x + ux * (len + 26 * inv);
                      const ly = pt.y + uy * (len + 26 * inv);
                      return (
                        <g>
                          <circle cx={pt.x} cy={pt.y} r={5 * inv} fill="#C9403A" stroke="#FFFFFF" strokeWidth={1.6 * inv} />
                          <line x1={pt.x} y1={pt.y} x2={ex} y2={ey} stroke="#C9403A" strokeWidth={2.4 * inv} strokeLinecap="round" />
                          <polygon points={headPts} fill="#C9403A" />
                          <g transform={`translate(${lx}, ${ly})`}>
                            <rect
                              x={-pw / 2}
                              y={-10 * inv}
                              width={pw}
                              height={20 * inv}
                              rx={5 * inv}
                              fill="rgba(255, 255, 255, 0.96)"
                              stroke="#C9403A"
                              strokeWidth={1.3 * inv}
                            />
                            <text
                              x={0}
                              y={0}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill="#C9403A"
                              fontSize={11 * inv}
                              fontFamily="var(--font-mono)"
                              fontWeight={700}
                            >
                              {pillTxt}
                            </text>
                          </g>
                        </g>
                      );
                    })()}

                  {/* House Center Marker */}
                  <g transform={`translate(${center.x}, ${center.y})`}>
                    <circle r={12 * inv} fill="rgba(201, 64, 58, 0.16)" />
                    <circle r={6.5 * inv} fill="#C9403A" stroke="#FFFFFF" strokeWidth={2 * inv} />
                    <line
                      x1={5 * inv}
                      y1={-5 * inv}
                      x2={22 * inv}
                      y2={-22 * inv}
                      stroke="#C9403A"
                      strokeWidth={1.5 * inv}
                    />
                    <g transform={`translate(${76 * inv}, ${-32 * inv})`}>
                      <rect
                        x={-54 * inv}
                        y={-11 * inv}
                        width={108 * inv}
                        height={22 * inv}
                        rx={5 * inv}
                        fill="rgba(255, 255, 255, 0.96)"
                        stroke="#C9403A"
                        strokeWidth={1.3 * inv}
                      />
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#C9403A"
                        fontSize={11 * inv}
                        fontWeight={700}
                      >
                        {isCustom ? '全屋中心点' : '全屋中心点（估算）'}
                      </text>
                    </g>
                  </g>
                </g>
              );
            })()}
          </g>

          {/* Interactive 360° Compass Ring (only active while calibrating/exporting) */}
          {compassRingInteractive && houseCenterInfo && toolMode === 'select' && !underlayMoveMode && (() => {
            const { center } = houseCenterInfo;
            const ringR = cardinalAnchorRadius;
            const tickAngles: number[] = [];
            for (let a = 0; a < 360; a += 5) tickAngles.push(a);

            return (
              <g>
                <circle
                  cx={center.x}
                  cy={center.y}
                  r={ringR}
                  fill="none"
                  stroke="#C9403A"
                  strokeOpacity={0.28}
                  strokeWidth={1.6 * inv}
                  strokeDasharray={`${6 * inv} ${4 * inv}`}
                  pointerEvents="none"
                />
                {tickAngles.map((az) => {
                  const rad = azimuthToCanvasRad(az, activeTopAzimuthDeg);
                  const ux = Math.cos(rad);
                  const uy = Math.sin(rad);
                  const isMajor = az % 45 === 0;
                  const is30 = az % 30 === 0;
                  const is15 = az % 15 === 0;
                  const tickLen = (isMajor ? 14 : is15 ? 9 : 5) * inv;
                  const rIn = ringR - tickLen / 2;
                  const rOut = ringR + tickLen / 2;
                  return (
                    <g key={`rt-${az}`} pointerEvents="none">
                      <line
                        x1={center.x + ux * rIn}
                        y1={center.y + uy * rIn}
                        x2={center.x + ux * rOut}
                        y2={center.y + uy * rOut}
                        stroke={isMajor ? '#C9403A' : '#5C6460'}
                        strokeOpacity={isMajor ? 0.85 : is15 ? 0.55 : 0.3}
                        strokeWidth={(isMajor ? 2 : 1.1) * inv}
                      />
                      {is30 && az % 90 !== 0 && (
                        <text
                          x={center.x + ux * (ringR - 18 * inv)}
                          y={center.y + uy * (ringR - 18 * inv)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#5C6460"
                          fillOpacity={0.78}
                          fontSize={10 * inv}
                          fontFamily="var(--font-mono)"
                          fontWeight={600}
                        >
                          {az}°
                        </text>
                      )}
                    </g>
                  );
                })}
                {/* Draggable ring hit target */}
                <circle
                  cx={center.x}
                  cy={center.y}
                  r={ringR}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={32 * inv}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => {
                    const wPt = clientToWorld(e.clientX, e.clientY);
                    const startAngleDeg =
                      (Math.atan2(wPt.y - center.y, wPt.x - center.x) * 180) / Math.PI;
                    startChildPointerDown(e, () => ({
                      kind: 'compass-ring',
                      cx: center.x,
                      cy: center.y,
                      startAngleDeg,
                      startTopAzimuth: activeTopAzimuthDeg,
                      snapshot: docRef.current,
                    }));
                  }}
                />
              </g>
            );
          })()}

          {/* Interactive handles for selected wall or furniture */}
          {selectedWall && toolMode === 'select' && !underlayMoveMode && (
            <g>
              {(['a', 'b'] as const).map((which) => {
                const pt = selectedWall[which];
                return (
                  <circle
                    key={which}
                    cx={pt.x}
                    cy={pt.y}
                    r={8 * inv}
                    fill="#FFFFFF"
                    stroke="#1D5B66"
                    strokeWidth={2.5 * inv}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) =>
                      startChildPointerDown(e, () => ({
                        kind: 'wall-endpoint',
                        wallId: selectedWall.id,
                        which,
                        snapshot: docRef.current,
                      }))
                    }
                  />
                );
              })}
            </g>
          )}

          {selectedFurniture && toolMode === 'select' && !underlayMoveMode && (
            <g
              transform={`translate(${selectedFurniture.x}, ${selectedFurniture.y}) rotate(${selectedFurniture.rotation})`}
            >
              <line
                x1={0}
                y1={-selectedFurniture.depth / 2}
                x2={0}
                y2={-selectedFurniture.depth / 2 - 28 * inv}
                stroke="#1D5B66"
                strokeWidth={1.6 * inv}
              />
              <circle
                cx={0}
                cy={-selectedFurniture.depth / 2 - 28 * inv}
                r={10 * inv}
                fill="#FFFFFF"
                stroke="#1D5B66"
                strokeWidth={2 * inv}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) =>
                  startChildPointerDown(e, () => ({
                    kind: 'rotate',
                    itemId: selectedFurniture.id,
                    cx: selectedFurniture.x,
                    cy: selectedFurniture.y,
                    snapshot: docRef.current,
                  }))
                }
              />
              <circle
                cx={0}
                cy={-selectedFurniture.depth / 2 - 28 * inv}
                r={3 * inv}
                fill="#1D5B66"
                pointerEvents="none"
              />
            </g>
          )}
        </g>
      </svg>

      {/* Mobile Selected Item Quick Action Bar */}
      {selection && toolMode === 'select' && (
        <div className="mobile-quick-bar">
          {selection.kind === 'furniture' && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-soft"
                onClick={() => onRotate90(selection.id)}
              >
                <RotateCw size={14} />
                90°
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onDuplicateFurniture(selection.id)}
              >
                <Copy size={14} />
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={onOpenInspectorMobile}
          >
            <SlidersHorizontal size={14} />
            属性
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger-outline"
            onClick={onDeleteSelected}
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}

      {/* Zoom & Fit Controls */}
      <div className="canvas-controls-br">
        <button
          id="btn-zoom-out"
          type="button"
          className="btn btn-icon btn-sm"
          title="缩小"
          onClick={() => zoomAtCenter(1 / 1.2)}
        >
          <ZoomOut size={15} />
        </button>
        <span className="zoom-label mono">
          {(() => {
            const pct = (viewport.scale * 1000) / 1.4;
            return pct < 1 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
          })()}
        </span>
        <button
          id="btn-zoom-in"
          type="button"
          className="btn btn-icon btn-sm"
          title="放大"
          onClick={() => zoomAtCenter(1.2)}
        >
          <ZoomIn size={15} />
        </button>
        <button
          id="btn-fit-view"
          type="button"
          className="btn btn-sm"
          title="适配居中显示整个平面图"
          onClick={fitToContent}
        >
          <Maximize2 size={14} />
          <span>居中</span>
        </button>
        {!exportPanelOpen && (
          <>
            <span
              style={{
                width: 1,
                height: 18,
                background: 'var(--border-subtle)',
                margin: '0 2px',
              }}
              aria-hidden="true"
            />
            <button
              id="btn-toggle-ref-overlay"
              type="button"
              className={`btn btn-sm ${pinnedOverlay !== 'none' ? 'btn-soft' : ''}`}
              title="切换只读方位 / 九宫八卦参考底纹（不影响拖拽家具）"
              onClick={onCyclePinnedOverlay}
            >
              <Compass size={14} />
              <span>
                {pinnedOverlay === 'bagua'
                  ? '参考: 九宫'
                  : pinnedOverlay === 'orientation'
                    ? '参考: 方位'
                    : '参考: 关'}
              </span>
            </button>
          </>
        )}
      </div>
    </main>
  );
}
