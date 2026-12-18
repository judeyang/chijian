import { useCallback, useEffect, useState } from 'react';
import type { FurniturePreset } from './data/presets';
import { AiRecognizerModal } from './components/AiRecognizerModal';
import { ExportStudioPanel } from './components/ExportStudioPanel';
import { FloorPlanCanvas } from './components/FloorPlanCanvas';
import { LeftSidebar, type SidebarTab } from './components/LeftSidebar';
import { QuickRectRoomModal } from './components/QuickRectRoomModal';
import { RemoteControlModal } from './components/RemoteControlModal';
import { RightInspector } from './components/RightInspector';
import { TopBar } from './components/TopBar';
import { computeRefAzimuthFromTop } from './geometry/orientation';
import { useFloorPlanStore } from './hooks/useFloorPlanStore';
import { useRoomSync } from './hooks/useRoomSync';
import { exportFloorPlanToPng } from './services/exportPng';
import { downloadProjectFile, parseProjectFile } from './services/projectFile';
import type {
  ExportMode,
  OverlayMode,
  Point,
  ToolMode,
  Viewport,
} from './types/floorplan';

export function App() {
  const store = useFloorPlanStore();
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('furniture');
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [underlayMoveMode, setUnderlayMoveMode] = useState(false);
  const [rectModalOpen, setRectModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [exportMode, setExportMode] = useState<ExportMode>('plain');
  const [pinnedOverlay, setPinnedOverlay] = useState<OverlayMode>('none');
  const [isExporting, setIsExporting] = useState(false);

  const effectiveOverlayMode: OverlayMode = exportPanelOpen
    ? exportMode === 'plain'
      ? 'none'
      : exportMode
    : pinnedOverlay;
  const compassRingInteractive = exportPanelOpen && effectiveOverlayMode !== 'none';

  const [viewport, setViewport] = useState<Viewport>({
    panX: 160,
    panY: 120,
    scale: 0.14,
  });
  const [svgSize, setSvgSize] = useState({ width: 900, height: 640 });
  const [fitTrigger, setFitTrigger] = useState(0);

  const handleRemoteDoc = useCallback(
    (nextDoc: typeof store.doc, meta: { isInitialSync: boolean }) => {
      store.replaceFromRemote(nextDoc);
      if (meta.isInitialSync && (nextDoc.walls.length > 0 || nextDoc.furniture.length > 0)) {
        setFitTrigger((n) => n + 1);
      }
    },
    [store.replaceFromRemote],
  );

  const roomSync = useRoomSync({ onRemoteDoc: handleRemoteDoc });

  useEffect(() => {
    roomSync.pushLocalDoc(store.doc);
  }, [store.doc, roomSync.pushLocalDoc]);

  const getViewportCenterWorld = useCallback((): Point => {
    return {
      x: Math.round((svgSize.width / 2 - viewport.panX) / viewport.scale),
      y: Math.round((svgSize.height / 2 - viewport.panY) / viewport.scale),
    };
  }, [svgSize.height, svgSize.width, viewport.panX, viewport.panY, viewport.scale]);

  // Open right sheet/drawer automatically when selecting an item on tablet/mobile?
  // Keep user in control on phone so tapping to drag doesn't immediately cover screen,
  // mobile quick bar lets them open Inspector with 1 tap!

  // Turn off underlayMoveMode if tool changes or underlay disappears
  useEffect(() => {
    if (toolMode !== 'select' || !store.doc.underlay) {
      setUnderlayMoveMode(false);
    }
  }, [toolMode, store.doc.underlay]);

  const handleSelectTool = (mode: ToolMode) => {
    setToolMode(mode);
    if (mode !== 'select') {
      setUnderlayMoveMode(false);
      if (mode !== 'calibrate-orientation') {
        setExportPanelOpen(false);
      }
    }
  };

  const handleAddPreset = (preset: FurniturePreset) => {
    const center = getViewportCenterWorld();
    store.addFurnitureFromPreset(preset, center);
    setToolMode('select');
    setLeftDrawerOpen(false);
    setExportPanelOpen(false);
  };

  const handleAddCustom = (params: {
    name: string;
    width: number;
    depth: number;
    layer: 'solid' | 'tuckable' | 'floor';
    allowsTuckUnder: boolean;
    swatchIndex: number;
  }) => {
    const center = getViewportCenterWorld();
    store.addCustomFurniture({
      ...params,
      center,
    });
    setToolMode('select');
    setLeftDrawerOpen(false);
    setExportPanelOpen(false);
  };

  const handleDeleteSelected = () => {
    const sel = store.selection;
    if (!sel) return;
    if (sel.kind === 'furniture') store.deleteFurniture(sel.id);
    else if (sel.kind === 'wall') store.deleteWall(sel.id);
    else if (sel.kind === 'opening') store.deleteOpening(sel.id);
  };

  const handleExportPng = async (mode: ExportMode = exportMode) => {
    setIsExporting(true);
    try {
      let underlayImg: HTMLImageElement | null = null;
      if (store.doc.underlay?.visible && store.underlayDataUrl) {
        underlayImg = await new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = store.underlayDataUrl!;
        });
      }
      await exportFloorPlanToPng(store.doc, underlayImg, store.rooms, mode);
    } finally {
      setIsExporting(false);
    }
  };

  const handleSaveProject = () => {
    downloadProjectFile(store.doc, store.underlayDataUrl);
  };

  const handleImportProjectFile = async (file: File) => {
    try {
      const text = await file.text();
      const { doc, embeddedUnderlayDataUrl } = parseProjectFile(text);
      await store.importProject(doc, embeddedUnderlayDataUrl);
      setToolMode('select');
      setExportPanelOpen(false);
      setFitTrigger((n) => n + 1);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : '导入工程文件失败，请确认文件格式');
    }
  };

  return (
    <div className="app-shell">
      <TopBar
        toolMode={toolMode}
        onSelectTool={(mode) => {
          if (mode === 'calibrate-orientation') {
            setExportPanelOpen(true);
            setLeftDrawerOpen(false);
            setRightDrawerOpen(false);
            setExportMode((prev) => (prev === 'plain' ? 'orientation' : prev));
            handleSelectTool('select');
            return;
          }
          handleSelectTool(mode);
        }}
        unit={store.doc.unit}
        onChangeUnit={store.setUnit}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={store.undo}
        onRedo={store.redo}
        saveStatus={store.saveStatus}
        onOpenRectModal={() => {
          setExportPanelOpen(false);
          setRectModalOpen(true);
        }}
        onOpenUnderlayTab={() => {
          setExportPanelOpen(false);
          setSidebarTab('underlay');
          setLeftDrawerOpen(true);
        }}
        hasOrientation={Boolean(store.doc.orientation)}
        onExportPng={() => {
          setExportPanelOpen(true);
          setLeftDrawerOpen(false);
          setRightDrawerOpen(false);
        }}
        isExporting={isExporting}
        roomSyncStatus={roomSync.status}
        onOpenRemoteModal={() => setRemoteModalOpen(true)}
        onSaveProject={handleSaveProject}
        onImportProjectFile={(file) => {
          void handleImportProjectFile(file);
        }}
        onLoadSample={(id) => {
          store.loadSample(id);
          setToolMode('select');
          setExportPanelOpen(false);
          setFitTrigger((n) => n + 1);
        }}
        onClearCanvas={() => {
          store.clearCanvas(false);
          setToolMode('select');
          setExportPanelOpen(false);
        }}
        onToggleLeftDrawer={() => {
          setLeftDrawerOpen((o) => !o);
          setRightDrawerOpen(false);
          setExportPanelOpen(false);
        }}
        onToggleRightDrawer={() => {
          setRightDrawerOpen((o) => !o);
          setLeftDrawerOpen(false);
          setExportPanelOpen(false);
        }}
      />

      <div className="studio-body">
        <div
          className={`drawer-backdrop ${
            leftDrawerOpen || rightDrawerOpen ? 'open' : ''
          }`}
          onClick={() => {
            setLeftDrawerOpen(false);
            setRightDrawerOpen(false);
          }}
        />

        <LeftSidebar
          open={leftDrawerOpen}
          onCloseMobile={() => setLeftDrawerOpen(false)}
          activeTab={sidebarTab}
          onTabChange={setSidebarTab}
          unit={store.doc.unit}
          onAddPreset={handleAddPreset}
          onAddCustom={handleAddCustom}
          underlay={store.doc.underlay}
          onUploadUnderlay={async (url, w, h) => {
            await store.setUnderlayImage(url, w, h);
            setFitTrigger((n) => n + 1);
          }}
          onUpdateUnderlay={(patch) => store.updateUnderlay(patch)}
          onRemoveUnderlay={store.removeUnderlay}
          onStartCalibrate={() => {
            setToolMode('calibrate-scale');
            setLeftDrawerOpen(false);
          }}
          toolMode={toolMode}
          underlayMoveMode={underlayMoveMode}
          onToggleUnderlayMoveMode={() => {
            setUnderlayMoveMode((m) => !m);
            setToolMode('select');
            setLeftDrawerOpen(false);
          }}
          onOpenAiModal={() => {
            setAiModalOpen(true);
            setLeftDrawerOpen(false);
          }}
        />

        <FloorPlanCanvas
          doc={store.doc}
          rooms={store.rooms}
          conflicts={store.conflicts}
          selection={store.selection}
          onSelect={(sel) => {
            store.setSelection(sel);
            if (sel) {
              setExportPanelOpen(false);
            }
          }}
          toolMode={toolMode}
          onChangeToolMode={handleSelectTool}
          snapEnabled={snapEnabled}
          underlayDataUrl={store.underlayDataUrl}
          underlayMoveMode={underlayMoveMode}
          onFinishUnderlayMove={() => setUnderlayMoveMode(false)}
          viewport={viewport}
          onViewportChange={setViewport}
          fitTrigger={fitTrigger}
          onUpdateLive={store.updateLive}
          onCommitSnapshot={store.commitHistorySnapshot}
          onAddWall={store.addWall}
          onAddOpening={store.addOpening}
          onCalibrateUnderlay={store.calibrateUnderlayScale}
          overlayMode={effectiveOverlayMode}
          compassRingInteractive={compassRingInteractive}
          pinnedOverlay={pinnedOverlay}
          onCyclePinnedOverlay={() =>
            setPinnedOverlay((prev) =>
              prev === 'none' ? 'orientation' : prev === 'orientation' ? 'bagua' : 'none',
            )
          }
          exportPanelOpen={exportPanelOpen}
          onCloseExportPanel={() => {
            setExportPanelOpen(false);
            if (toolMode === 'calibrate-orientation') {
              setToolMode('select');
            }
          }}
          onPickOrientationReference={(ref) => {
            const top = store.doc.orientation?.topAzimuthDeg ?? 0;
            store.setOrientation({
              topAzimuthDeg: top,
              referenceNote: ref.note,
              referenceCanvasDeg: ref.canvasDeg,
              referencePoint: ref.point,
              referenceAzimuthDeg: computeRefAzimuthFromTop(ref.canvasDeg, top),
              customCenter: store.doc.orientation?.customCenter ?? null,
            });
            setToolMode('select');
            setExportPanelOpen(true);
            setExportMode((prev) => (prev === 'plain' ? 'orientation' : prev));
          }}
          onRotate90={store.rotateFurniture90}
          onDuplicateFurniture={store.duplicateFurniture}
          onDeleteSelected={handleDeleteSelected}
          onUndo={store.undo}
          onRedo={store.redo}
          onOpenInspectorMobile={() => setRightDrawerOpen(true)}
          onFocusFurnitureName={() => {
            setRightDrawerOpen(true);
            window.setTimeout(() => {
              const input = document.getElementById('inspector-furn-name') as HTMLInputElement | null;
              input?.focus();
              input?.select();
            }, 40);
          }}
          onSvgSizeChange={setSvgSize}
        />

        {exportPanelOpen ? (
          <ExportStudioPanel
            open={exportPanelOpen}
            doc={store.doc}
            exportMode={exportMode}
            onChangeExportMode={setExportMode}
            toolMode={toolMode}
            onTogglePickOrientation={() =>
              handleSelectTool(
                toolMode === 'calibrate-orientation' ? 'select' : 'calibrate-orientation',
              )
            }
            onUpdateLive={store.updateLive}
            onCommitSnapshot={store.commitHistorySnapshot}
            onUpdateOrientation={store.setOrientation}
            onConfirmExport={(mode) => {
              void handleExportPng(mode);
            }}
            onSaveProject={handleSaveProject}
            isExporting={isExporting}
            onClose={() => {
              setExportPanelOpen(false);
              if (toolMode === 'calibrate-orientation') {
                setToolMode('select');
              }
            }}
          />
        ) : (
          <RightInspector
            open={rightDrawerOpen}
            onCloseMobile={() => setRightDrawerOpen(false)}
            doc={store.doc}
            rooms={store.rooms}
            conflicts={store.conflicts}
            selection={store.selection}
            onSelect={(sel) => {
              store.setSelection(sel);
              setToolMode('select');
            }}
            onUpdateFurniture={(id, patch) => store.updateFurniture(id, patch)}
            onRotate90={store.rotateFurniture90}
            onDuplicateFurniture={store.duplicateFurniture}
            onDeleteFurniture={store.deleteFurniture}
            onUpdateWallLength={store.updateWallLength}
            onUpdateWallAngle={store.updateWallAngle}
            onDeleteWall={store.deleteWall}
            onUpdateOpening={(id, patch) => store.updateOpening(id, patch)}
            onDeleteOpening={store.deleteOpening}
            onLoadSample={(id) => {
              store.loadSample(id);
              setFitTrigger((n) => n + 1);
            }}
          />
        )}
      </div>

      <QuickRectRoomModal
        open={rectModalOpen}
        unit={store.doc.unit}
        hasExistingWalls={store.doc.walls.length > 0}
        hasExistingFurniture={store.doc.furniture.length > 0}
        onClose={() => setRectModalOpen(false)}
        onCreate={(w, d, replaceWalls, clearFurn) => {
          store.createRectRoom(w, d, replaceWalls, clearFurn);
          setToolMode('select');
          setFitTrigger((n) => n + 1);
        }}
      />

      <AiRecognizerModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onApply={(plan, mode) => {
          store.applyRecognizedFloorPlan(plan, mode);
          setToolMode('select');
          setFitTrigger((n) => n + 1);
        }}
      />

      <RemoteControlModal
        open={remoteModalOpen}
        status={roomSync.status}
        roomId={roomSync.credentials?.roomId ?? null}
        roomToken={roomSync.credentials?.token ?? null}
        connectedClients={roomSync.connectedClients}
        version={roomSync.version}
        lastRemoteUpdateAt={roomSync.lastRemoteUpdateAt}
        errorMessage={roomSync.errorMessage}
        busy={roomSync.busy}
        shareUrl={roomSync.shareUrl}
        cliCommand={roomSync.cliCommand}
        onClose={() => setRemoteModalOpen(false)}
        onCreateRoom={() => {
          void roomSync.createRoom(store.doc);
        }}
        onJoinRoom={(input, tok) => roomSync.connectRoom(input, tok)}
        onDisconnect={roomSync.disconnect}
      />
    </div>
  );
}

export default App;
