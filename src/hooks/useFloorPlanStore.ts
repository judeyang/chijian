import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FURNITURE_SWATCHES,
  SAMPLE_TEMPLATES,
  type FurniturePreset,
} from '../data/presets';
import { evaluateAllConflicts } from '../geometry/conflicts';
import { computeTopAzimuthFromReference } from '../geometry/orientation';
import { detectClosedRooms } from '../geometry/rooms';
import { degToRad, normalizeAngle } from '../geometry/units';
import {
  convertRecognizedToDocumentPart,
  type RecognizedFloorPlan,
} from '../services/recognizer';
import {
  deleteUnderlayBlob,
  loadDocument,
  loadUnderlayBlob,
  saveDocument,
  saveUnderlayBlob,
} from '../services/storage';
import type {
  CollisionLayer,
  FloorPlanDocument,
  FurnitureCategory,
  FurnitureItem,
  OpeningType,
  OrientationConfig,
  Point,
  Selection,
  UnderlayConfig,
  Unit,
  WallOpening,
  WallSegment,
} from '../types/floorplan';

const MAX_HISTORY = 50;

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function createInitialDoc(): FloorPlanDocument {
  const saved = loadDocument();
  if (saved) return saved;
  return SAMPLE_TEMPLATES[0].createDocument();
}

export function useFloorPlanStore() {
  const [doc, setDoc] = useState<FloorPlanDocument>(createInitialDoc);
  const [past, setPast] = useState<FloorPlanDocument[]>([]);
  const [future, setFuture] = useState<FloorPlanDocument[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [underlayDataUrl, setUnderlayDataUrl] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');

  const docRef = useRef(doc);
  docRef.current = doc;

  // Load underlay blob whenever imageId changes
  const underlayImageId = doc.underlay?.imageId ?? null;
  useEffect(() => {
    let active = true;
    if (!underlayImageId) {
      setUnderlayDataUrl(null);
      return;
    }
    loadUnderlayBlob(underlayImageId).then((url) => {
      if (active) setUnderlayDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [underlayImageId]);

  // Debounced auto-save
  useEffect(() => {
    setSaveStatus('saving');
    const timer = window.setTimeout(() => {
      saveDocument(doc);
      setSaveStatus('saved');
    }, 280);
    return () => window.clearTimeout(timer);
  }, [doc]);

  const mutate = useCallback(
    (updater: (prev: FloorPlanDocument) => FloorPlanDocument) => {
      setDoc((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), prev]);
        setFuture([]);
        return next;
      });
    },
    [],
  );

  const updateLive = useCallback(
    (updater: (prev: FloorPlanDocument) => FloorPlanDocument) => {
      setDoc((prev) => updater(prev));
    },
    [],
  );

  const commitHistorySnapshot = useCallback((snapshotBeforeDrag: FloorPlanDocument) => {
    if (snapshotBeforeDrag === docRef.current) return;
    setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), snapshotBeforeDrag]);
    setFuture([]);
  }, []);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [docRef.current, ...f.slice(0, MAX_HISTORY - 1)]);
      setDoc(previous);
      setSelection(null);
      return p.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), docRef.current]);
      setDoc(next);
      setSelection(null);
      return f.slice(1);
    });
  }, []);

  // Derived geometry: closed rooms & conflicts
  const rooms = useMemo(() => detectClosedRooms(doc.walls), [doc.walls]);
  const conflicts = useMemo(
    () => evaluateAllConflicts(doc, rooms),
    [doc, rooms],
  );

  // Unit
  const setUnit = useCallback(
    (unit: Unit) => {
      mutate((prev) => (prev.unit === unit ? prev : { ...prev, unit }));
    },
    [mutate],
  );

  // Walls
  const addWall = useCallback(
    (a: Point, b: Point): string | null => {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 30) return null;
      const id = makeId('w');
      const wall: WallSegment = {
        id,
        a: { x: Math.round(a.x), y: Math.round(a.y) },
        b: { x: Math.round(b.x), y: Math.round(b.y) },
      };
      mutate((prev) => ({ ...prev, walls: [...prev.walls, wall] }));
      return id;
    },
    [mutate],
  );

  const updateWallEndpoint = useCallback(
    (wallId: string, which: 'a' | 'b', point: Point, live = false) => {
      const apply = (prev: FloorPlanDocument): FloorPlanDocument => ({
        ...prev,
        walls: prev.walls.map((w) =>
          w.id === wallId
            ? {
                ...w,
                [which]: { x: Math.round(point.x), y: Math.round(point.y) },
              }
            : w,
        ),
      });
      if (live) updateLive(apply);
      else mutate(apply);
    },
    [mutate, updateLive],
  );

  const updateWallLength = useCallback(
    (wallId: string, newLengthMm: number) => {
      if (newLengthMm < 50) return;
      mutate((prev) => {
        const target = prev.walls.find((w) => w.id === wallId);
        if (!target) return prev;
        const dx = target.b.x - target.a.x;
        const dy = target.b.y - target.a.y;
        const oldLen = Math.hypot(dx, dy);
        if (oldLen < 1) return prev;
        const ux = dx / oldLen;
        const uy = dy / oldLen;
        const newB: Point = {
          x: Math.round(target.a.x + ux * newLengthMm),
          y: Math.round(target.a.y + uy * newLengthMm),
        };
        return {
          ...prev,
          walls: prev.walls.map((w) => (w.id === wallId ? { ...w, b: newB } : w)),
          openings: prev.openings.map((op) => {
            if (op.wallId !== wallId) return op;
            const maxWidth = Math.max(200, newLengthMm);
            const width = Math.min(op.width, maxWidth);
            const offset = Math.max(0, Math.min(op.offset, newLengthMm - width));
            return { ...op, width, offset };
          }),
        };
      });
    },
    [mutate],
  );

  const updateWallAngle = useCallback(
    (wallId: string, newAngleDeg: number) => {
      if (!Number.isFinite(newAngleDeg)) return;
      mutate((prev) => {
        const target = prev.walls.find((w) => w.id === wallId);
        if (!target) return prev;
        const len = Math.hypot(target.b.x - target.a.x, target.b.y - target.a.y);
        if (len < 1) return prev;
        const rad = degToRad(normalizeAngle(newAngleDeg));
        const newB: Point = {
          x: Math.round(target.a.x + Math.cos(rad) * len),
          y: Math.round(target.a.y + Math.sin(rad) * len),
        };
        return {
          ...prev,
          walls: prev.walls.map((w) => (w.id === wallId ? { ...w, b: newB } : w)),
        };
      });
    },
    [mutate],
  );

  const deleteWall = useCallback(
    (wallId: string) => {
      mutate((prev) => ({
        ...prev,
        walls: prev.walls.filter((w) => w.id !== wallId),
        openings: prev.openings.filter((op) => op.wallId !== wallId),
      }));
      setSelection((sel) =>
        sel && sel.kind === 'wall' && sel.id === wallId ? null : sel,
      );
    },
    [mutate],
  );

  const createRectRoom = useCallback(
    (
      widthMm: number,
      depthMm: number,
      replaceExistingWalls: boolean,
      clearFurniture: boolean,
    ) => {
      mutate((prev) => {
        let originX = 0;
        let originY = 0;
        if (!replaceExistingWalls && prev.walls.length > 0) {
          let maxX = -Infinity;
          let minY = Infinity;
          for (const w of prev.walls) {
            maxX = Math.max(maxX, w.a.x, w.b.x);
            minY = Math.min(minY, w.a.y, w.b.y);
          }
          originX = Math.round(maxX + 600);
          originY = Math.round(minY);
        }

        const p1 = { x: originX, y: originY };
        const p2 = { x: originX + widthMm, y: originY };
        const p3 = { x: originX + widthMm, y: originY + depthMm };
        const p4 = { x: originX, y: originY + depthMm };

        const newWalls: WallSegment[] = [
          { id: makeId('w'), a: p1, b: p2 },
          { id: makeId('w'), a: p2, b: p3 },
          { id: makeId('w'), a: p3, b: p4 },
          { id: makeId('w'), a: p4, b: p1 },
        ];

        return {
          ...prev,
          walls: replaceExistingWalls ? newWalls : [...prev.walls, ...newWalls],
          openings: replaceExistingWalls ? [] : prev.openings,
          furniture: replaceExistingWalls && clearFurniture ? [] : prev.furniture,
        };
      });
      setSelection(null);
    },
    [mutate],
  );

  // Openings
  const addOpening = useCallback(
    (
      wallId: string,
      type: OpeningType,
      offset: number,
      width?: number,
    ): string | null => {
      const targetWall = docRef.current.walls.find((w) => w.id === wallId);
      if (!targetWall) return null;
      const wallLen = Math.hypot(
        targetWall.b.x - targetWall.a.x,
        targetWall.b.y - targetWall.a.y,
      );
      if (wallLen < 350) return null;

      const defaultW = type === 'window' ? 1400 : type === 'sliding-door' ? 1500 : 850;
      const finalW = Math.min(width ?? defaultW, Math.max(300, wallLen - 60));
      const clampedOffset = Math.max(0, Math.min(offset, wallLen - finalW));
      const id = makeId('op');

      const opening: WallOpening = {
        id,
        wallId,
        type,
        offset: Math.round(clampedOffset),
        width: Math.round(finalW),
        swingSide: 1,
        hinge: 'start',
      };

      mutate((prev) => ({
        ...prev,
        openings: [...prev.openings, opening],
      }));
      setSelection({ kind: 'opening', id });
      return id;
    },
    [mutate],
  );

  const updateOpening = useCallback(
    (
      openingId: string,
      patch: Partial<Omit<WallOpening, 'id' | 'wallId'>>,
      live = false,
    ) => {
      const apply = (prev: FloorPlanDocument): FloorPlanDocument => {
        const existing = prev.openings.find((o) => o.id === openingId);
        if (!existing) return prev;
        const wall = prev.walls.find((w) => w.id === existing.wallId);
        const wallLen = wall
          ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)
          : 5000;

        const nextWidth = Math.max(
          250,
          Math.min(patch.width ?? existing.width, Math.max(250, wallLen)),
        );
        const nextOffset = Math.max(
          0,
          Math.min(patch.offset ?? existing.offset, Math.max(0, wallLen - nextWidth)),
        );

        return {
          ...prev,
          openings: prev.openings.map((op) =>
            op.id === openingId
              ? {
                  ...op,
                  ...patch,
                  width: Math.round(nextWidth),
                  offset: Math.round(nextOffset),
                }
              : op,
          ),
        };
      };
      if (live) updateLive(apply);
      else mutate(apply);
    },
    [mutate, updateLive],
  );

  const deleteOpening = useCallback(
    (openingId: string) => {
      mutate((prev) => ({
        ...prev,
        openings: prev.openings.filter((o) => o.id !== openingId),
      }));
      setSelection((sel) =>
        sel && sel.kind === 'opening' && sel.id === openingId ? null : sel,
      );
    },
    [mutate],
  );

  // Furniture
  const addFurnitureFromPreset = useCallback(
    (preset: FurniturePreset, center: Point): string => {
      const swatch = FURNITURE_SWATCHES[preset.swatchIndex] ?? FURNITURE_SWATCHES[0];
      const id = makeId('furn');
      const item: FurnitureItem = {
        id,
        name: preset.name,
        category: preset.category,
        x: Math.round(center.x),
        y: Math.round(center.y),
        width: preset.width,
        depth: preset.depth,
        rotation: 0,
        layer: preset.layer,
        allowsTuckUnder: preset.allowsTuckUnder,
        allowOverlap: false,
        color: swatch.color,
        strokeColor: swatch.strokeColor,
      };
      mutate((prev) => ({ ...prev, furniture: [...prev.furniture, item] }));
      setSelection({ kind: 'furniture', id });
      return id;
    },
    [mutate],
  );

  const addCustomFurniture = useCallback(
    (params: {
      name: string;
      width: number;
      depth: number;
      layer: CollisionLayer;
      allowsTuckUnder?: boolean;
      swatchIndex?: number;
      center: Point;
      category?: FurnitureCategory;
    }): string => {
      const swatch = FURNITURE_SWATCHES[params.swatchIndex ?? 0] ?? FURNITURE_SWATCHES[0];
      const id = makeId('furn');
      const item: FurnitureItem = {
        id,
        name: params.name.trim() || '自定义方块',
        category: params.category ?? 'custom',
        x: Math.round(params.center.x),
        y: Math.round(params.center.y),
        width: Math.max(100, Math.round(params.width)),
        depth: Math.max(100, Math.round(params.depth)),
        rotation: 0,
        layer: params.layer,
        allowsTuckUnder: params.allowsTuckUnder,
        allowOverlap: false,
        color: swatch.color,
        strokeColor: swatch.strokeColor,
      };
      mutate((prev) => ({ ...prev, furniture: [...prev.furniture, item] }));
      setSelection({ kind: 'furniture', id });
      return id;
    },
    [mutate],
  );

  const updateFurniture = useCallback(
    (
      itemId: string,
      patch: Partial<Omit<FurnitureItem, 'id'>>,
      live = false,
    ) => {
      const apply = (prev: FloorPlanDocument): FloorPlanDocument => ({
        ...prev,
        furniture: prev.furniture.map((f) => {
          if (f.id !== itemId) return f;
          const nextRot =
            patch.rotation !== undefined ? normalizeAngle(patch.rotation) : f.rotation;
          return {
            ...f,
            ...patch,
            rotation: nextRot,
            width:
              patch.width !== undefined ? Math.max(80, Math.round(patch.width)) : f.width,
            depth:
              patch.depth !== undefined ? Math.max(80, Math.round(patch.depth)) : f.depth,
          };
        }),
      });
      if (live) updateLive(apply);
      else mutate(apply);
    },
    [mutate, updateLive],
  );

  const rotateFurniture90 = useCallback(
    (itemId: string) => {
      mutate((prev) => ({
        ...prev,
        furniture: prev.furniture.map((f) =>
          f.id === itemId
            ? { ...f, rotation: normalizeAngle(Math.round((f.rotation + 90) / 90) * 90) }
            : f,
        ),
      }));
    },
    [mutate],
  );

  const duplicateFurniture = useCallback(
    (itemId: string) => {
      const orig = docRef.current.furniture.find((f) => f.id === itemId);
      if (!orig) return;
      const id = makeId('furn');
      const copy: FurnitureItem = {
        ...orig,
        id,
        x: orig.x + 180,
        y: orig.y + 180,
      };
      mutate((prev) => ({ ...prev, furniture: [...prev.furniture, copy] }));
      setSelection({ kind: 'furniture', id });
    },
    [mutate],
  );

  const deleteFurniture = useCallback(
    (itemId: string) => {
      mutate((prev) => ({
        ...prev,
        furniture: prev.furniture.filter((f) => f.id !== itemId),
      }));
      setSelection((sel) =>
        sel && sel.kind === 'furniture' && sel.id === itemId ? null : sel,
      );
    },
    [mutate],
  );

  // Underlay
  const setUnderlayImage = useCallback(
    async (
      dataUrl: string,
      naturalWidth: number,
      naturalHeight: number,
    ): Promise<void> => {
      const oldId = docRef.current.underlay?.imageId;
      const imageId = makeId('img');
      await saveUnderlayBlob(imageId, dataUrl);
      if (oldId) {
        void deleteUnderlayBlob(oldId);
      }

      // Default initial scale so image spans roughly 6000mm wide centered around existing walls
      const initialMmPerPixel = Math.max(2, Math.min(20, 6000 / Math.max(300, naturalWidth)));
      const wMm = naturalWidth * initialMmPerPixel;
      const hMm = naturalHeight * initialMmPerPixel;

      let centerX = 1900;
      let centerY = 1700;
      if (docRef.current.walls.length > 0) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const w of docRef.current.walls) {
          minX = Math.min(minX, w.a.x, w.b.x);
          minY = Math.min(minY, w.a.y, w.b.y);
          maxX = Math.max(maxX, w.a.x, w.b.x);
          maxY = Math.max(maxY, w.a.y, w.b.y);
        }
        centerX = (minX + maxX) / 2;
        centerY = (minY + maxY) / 2;
      }

      const underlay: UnderlayConfig = {
        imageId,
        naturalWidth,
        naturalHeight,
        x: Math.round(centerX - wMm / 2),
        y: Math.round(centerY - hMm / 2),
        mmPerPixel: initialMmPerPixel,
        calibrated: false,
        rotation: 0,
        opacity: 0.48,
        visible: true,
        locked: false,
      };

      setUnderlayDataUrl(dataUrl);
      mutate((prev) => ({ ...prev, underlay }));
    },
    [mutate],
  );

  const updateUnderlay = useCallback(
    (patch: Partial<UnderlayConfig>, live = false) => {
      const apply = (prev: FloorPlanDocument): FloorPlanDocument => {
        if (!prev.underlay) return prev;
        return {
          ...prev,
          underlay: {
            ...prev.underlay,
            ...patch,
            rotation:
              patch.rotation !== undefined
                ? normalizeAngle(patch.rotation)
                : prev.underlay.rotation,
          },
        };
      };
      if (live) updateLive(apply);
      else mutate(apply);
    },
    [mutate, updateLive],
  );

  const calibrateUnderlayScale = useCallback(
    (p1: Point, p2: Point, realLengthMm: number): boolean => {
      const measured = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (measured < 2 || realLengthMm <= 10) return false;
      mutate((prev) => {
        if (!prev.underlay) return prev;
        const factor = realLengthMm / measured;
        const nextMmPerPixel = prev.underlay.mmPerPixel * factor;
        const nextX = Math.round(p1.x + (prev.underlay.x - p1.x) * factor);
        const nextY = Math.round(p1.y + (prev.underlay.y - p1.y) * factor);
        return {
          ...prev,
          underlay: {
            ...prev.underlay,
            mmPerPixel: nextMmPerPixel,
            x: nextX,
            y: nextY,
            calibrated: true,
          },
        };
      });
      return true;
    },
    [mutate],
  );

  const removeUnderlay = useCallback(() => {
    const oldId = docRef.current.underlay?.imageId;
    if (oldId) {
      void deleteUnderlayBlob(oldId);
    }
    setUnderlayDataUrl(null);
    mutate((prev) => ({ ...prev, underlay: null }));
  }, [mutate]);

  // Compass Orientation
  const setOrientation = useCallback(
    (orientation: OrientationConfig | null) => {
      mutate((prev) => ({ ...prev, orientation }));
    },
    [mutate],
  );

  const calibrateOrientation = useCallback(
    (
      p1: Point,
      p2: Point,
      measuredAzimuthDeg: number,
      referenceNote?: string,
    ): boolean => {
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist < 2 || !Number.isFinite(measuredAzimuthDeg)) return false;
      const topAzimuthDeg = computeTopAzimuthFromReference(p1, p2, measuredAzimuthDeg);
      const cleanRefDeg = Math.round(normalizeAngle(measuredAzimuthDeg) * 10) / 10;
      const cleanNote = referenceNote?.trim();
      mutate((prev) => ({
        ...prev,
        orientation: {
          topAzimuthDeg,
          referenceAzimuthDeg: cleanRefDeg >= 360 ? 0 : cleanRefDeg,
          referenceNote: cleanNote || undefined,
          customCenter: prev.orientation?.customCenter ?? null,
        },
      }));
      return true;
    },
    [mutate],
  );

  // V2 AI recognizer import
  const applyRecognizedFloorPlan = useCallback(
    (plan: RecognizedFloorPlan, mode: 'replace' | 'append') => {
      const part = convertRecognizedToDocumentPart(plan);
      mutate((prev) => {
        if (mode === 'replace') {
          return {
            ...prev,
            walls: part.walls,
            openings: part.openings,
            furniture: part.furniture,
          };
        }
        return {
          ...prev,
          walls: [...prev.walls, ...part.walls],
          openings: [...prev.openings, ...part.openings],
          furniture: [...prev.furniture, ...part.furniture],
        };
      });
      setSelection(null);
    },
    [mutate],
  );

  // Sample / clear
  const loadSample = useCallback(
    (templateId: string) => {
      const tpl = SAMPLE_TEMPLATES.find((t) => t.id === templateId);
      if (!tpl) return;
      const sampleDoc = tpl.createDocument();
      mutate((prev) => ({
        ...sampleDoc,
        unit: prev.unit,
      }));
      setSelection(null);
    },
    [mutate],
  );

  const clearCanvas = useCallback(
    (keepUnderlay = true) => {
      if (!keepUnderlay && docRef.current.underlay?.imageId) {
        void deleteUnderlayBlob(docRef.current.underlay.imageId);
        setUnderlayDataUrl(null);
      }
      mutate((prev) => ({
        ...prev,
        walls: [],
        openings: [],
        furniture: [],
        underlay: keepUnderlay ? prev.underlay : null,
      }));
      setSelection(null);
    },
    [mutate],
  );

  const replaceFromRemote = useCallback((nextDoc: FloorPlanDocument) => {
    setDoc(nextDoc);
    setSelection((sel) => {
      if (!sel) return null;
      if (sel.kind === 'wall' && nextDoc.walls.some((w) => w.id === sel.id)) return sel;
      if (sel.kind === 'opening' && nextDoc.openings.some((o) => o.id === sel.id)) return sel;
      if (sel.kind === 'furniture' && nextDoc.furniture.some((f) => f.id === sel.id)) return sel;
      return null;
    });
  }, []);

  const importProject = useCallback(
    async (
      nextDoc: FloorPlanDocument,
      embeddedUnderlayDataUrl: string | null,
    ): Promise<void> => {
      let finalDoc = nextDoc;
      if (nextDoc.underlay) {
        if (embeddedUnderlayDataUrl) {
          await saveUnderlayBlob(nextDoc.underlay.imageId, embeddedUnderlayDataUrl);
          setUnderlayDataUrl(embeddedUnderlayDataUrl);
        } else {
          const existing = await loadUnderlayBlob(nextDoc.underlay.imageId);
          if (existing) {
            setUnderlayDataUrl(existing);
          } else {
            finalDoc = { ...nextDoc, underlay: null };
            setUnderlayDataUrl(null);
          }
        }
      } else {
        setUnderlayDataUrl(null);
      }

      mutate(() => finalDoc);
      setSelection(null);
    },
    [mutate],
  );

  return {
    doc,
    rooms,
    conflicts,
    selection,
    setSelection,
    underlayDataUrl,
    saveStatus,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    updateLive,
    commitHistorySnapshot,
    replaceFromRemote,
    importProject,
    setUnit,
    addWall,
    updateWallEndpoint,
    updateWallLength,
    updateWallAngle,
    deleteWall,
    createRectRoom,
    addOpening,
    updateOpening,
    deleteOpening,
    addFurnitureFromPreset,
    addCustomFurniture,
    updateFurniture,
    rotateFurniture90,
    duplicateFurniture,
    deleteFurniture,
    setUnderlayImage,
    updateUnderlay,
    calibrateUnderlayScale,
    removeUnderlay,
    setOrientation,
    calibrateOrientation,
    applyRecognizedFloorPlan,
    loadSample,
    clearCanvas,
  };
}
