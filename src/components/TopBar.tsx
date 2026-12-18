import { useEffect, useRef, useState } from 'react';
import {
  BoxSelect,
  ChevronDown,
  Compass,
  DoorOpen,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Magnet,
  Menu,
  MousePointer2,
  Pencil,
  Redo2,
  Ruler,
  Save,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Undo2,
} from 'lucide-react';
import { SAMPLE_TEMPLATES } from '../data/presets';
import type { RoomSyncStatus } from '../hooks/useRoomSync';
import type { ToolMode, Unit } from '../types/floorplan';

interface TopBarProps {
  toolMode: ToolMode;
  onSelectTool: (mode: ToolMode) => void;
  unit: Unit;
  onChangeUnit: (unit: Unit) => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  saveStatus: 'saved' | 'saving';
  onOpenRectModal: () => void;
  onOpenUnderlayTab: () => void;
  hasOrientation: boolean;
  onExportPng: () => void;
  isExporting: boolean;
  roomSyncStatus: RoomSyncStatus;
  onOpenRemoteModal: () => void;
  onSaveProject: () => void;
  onImportProjectFile: (file: File) => void;
  onLoadSample: (id: string) => void;
  onClearCanvas: () => void;
  onToggleLeftDrawer: () => void;
  onToggleRightDrawer: () => void;
}

export function TopBar({
  toolMode,
  onSelectTool,
  unit,
  onChangeUnit,
  snapEnabled,
  onToggleSnap,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  saveStatus,
  onOpenRectModal,
  onOpenUnderlayTab,
  hasOrientation,
  onExportPng,
  isExporting,
  roomSyncStatus,
  onOpenRemoteModal,
  onSaveProject,
  onImportProjectFile,
  onLoadSample,
  onClearCanvas,
  onToggleLeftDrawer,
  onToggleRightDrawer,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <button
          id="btn-toggle-sidebar"
          type="button"
          className="btn btn-icon mobile-only-btn"
          title="打开家具库与底图面板"
          aria-label="打开家具库与底图面板"
          onClick={onToggleLeftDrawer}
        >
          <Menu size={17} />
        </button>

        <div className="brand-lockup">
          <div className="brand-icon" aria-hidden="true">
            <Ruler size={17} />
          </div>
          <h1 className="brand-title">尺间</h1>
          <span className="save-badge">
            {saveStatus === 'saving' ? '保存中…' : '已自动保存'}
          </span>
        </div>
      </div>

      <div className="topbar-secondary">
        <div className="segmented" role="toolbar" aria-label="绘图工具">
          <button
            id="tool-select"
            type="button"
            className={`seg-btn ${toolMode === 'select' ? 'active' : ''}`}
            onClick={() => onSelectTool('select')}
            title="选择与拖拽移动 (V)"
          >
            <MousePointer2 size={15} />
            <span>选择</span>
          </button>
          <button
            id="tool-draw-wall"
            type="button"
            className={`seg-btn ${toolMode === 'draw-wall' ? 'active' : ''}`}
            onClick={() => onSelectTool('draw-wall')}
            title="绘制墙体线框 (W)"
          >
            <Pencil size={15} />
            <span>画墙</span>
          </button>
          <button
            id="btn-quick-rect"
            type="button"
            className="seg-btn"
            onClick={onOpenRectModal}
            title="输入长宽一键生成矩形房间"
          >
            <Square size={15} />
            <span>矩形房间</span>
          </button>
          <button
            id="tool-place-door"
            type="button"
            className={`seg-btn ${toolMode === 'place-door' ? 'active' : ''}`}
            onClick={() => onSelectTool('place-door')}
            title="在墙体上放置平开门"
          >
            <DoorOpen size={15} />
            <span>门</span>
          </button>
          <button
            id="tool-place-window"
            type="button"
            className={`seg-btn ${toolMode === 'place-window' ? 'active' : ''}`}
            onClick={() => onSelectTool('place-window')}
            title="在墙体上放置窗户"
          >
            <BoxSelect size={15} />
            <span>窗</span>
          </button>
          <button
            id="btn-open-underlay"
            type="button"
            className={`seg-btn ${toolMode === 'calibrate-scale' ? 'active' : ''}`}
            onClick={onOpenUnderlayTab}
            title="上传平面底图与标定比例尺"
          >
            <ImageIcon size={15} />
            <span>底图</span>
          </button>
          <button
            id="tool-calibrate-orientation"
            type="button"
            className={`seg-btn ${toolMode === 'calibrate-orientation' ? 'active' : ''}`}
            onClick={() =>
              onSelectTool(
                toolMode === 'calibrate-orientation' ? 'select' : 'calibrate-orientation',
              )
            }
            title={hasOrientation ? '重新校准房屋方位' : '标定房屋指南针方位'}
          >
            <Compass size={15} />
            <span>方位</span>
          </button>
        </div>

        <div className="topbar-mode-pair">
          <div className="segmented" role="group" aria-label="尺寸单位">
            {(['mm', 'cm', 'm'] as Unit[]).map((u) => (
              <button
                key={u}
                id={`unit-${u}`}
                type="button"
                className={`seg-btn mono ${unit === u ? 'active' : ''}`}
                onClick={() => onChangeUnit(u)}
              >
                {u}
              </button>
            ))}
          </div>

          <button
            id="btn-toggle-snap"
            type="button"
            className={`btn ${snapEnabled ? 'btn-soft' : ''}`}
            onClick={onToggleSnap}
            title="磁性吸附（贴墙、对齐边缘）"
          >
            <Magnet size={15} />
            <span>{snapEnabled ? '吸附开' : '吸附关'}</span>
          </button>
        </div>
      </div>

      <div className="topbar-actions">
        <div className="segmented">
          <button
            id="btn-undo"
            type="button"
            className="seg-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="撤销 (Ctrl+Z)"
            aria-label="撤销"
          >
            <Undo2 size={15} />
          </button>
          <button
            id="btn-redo"
            type="button"
            className="seg-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="重做 (Ctrl+Shift+Z)"
            aria-label="重做"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <button
          id="btn-remote-control"
          type="button"
          className={`btn ${roomSyncStatus === 'connected' ? 'btn-soft' : ''}`}
          onClick={onOpenRemoteModal}
          title="连接 CLI / AI 实时画图"
        >
          <Terminal size={15} />
          <span className="remote-btn-label">
            {roomSyncStatus === 'connected'
              ? 'CLI 已连'
              : roomSyncStatus === 'reconnecting' || roomSyncStatus === 'connecting'
                ? '连接中…'
                : '连接 CLI'}
          </span>
          {roomSyncStatus === 'connected' && <span className="remote-dot-inline" aria-hidden="true" />}
        </button>

        <button
          id="btn-export-png"
          type="button"
          className="btn btn-primary"
          onClick={onExportPng}
          disabled={isExporting}
        >
          <Download size={15} />
          <span className="export-label-full">{isExporting ? '导出中…' : '导出 PNG'}</span>
          <span className="export-label-short">{isExporting ? '导出中' : '导出'}</span>
        </button>

        <div className="menu-anchor" ref={menuRef}>
          <input
            ref={fileInputRef}
            id="input-import-project-file"
            type="file"
            accept=".json,.chijian.json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onImportProjectFile(file);
              }
              e.target.value = '';
            }}
          />
          <button
            id="btn-samples-menu"
            type="button"
            className="btn"
            onClick={() => setMenuOpen((o) => !o)}
            title="保存/打开工程文件 (.chijian.json) 或切换示例"
          >
            <Layers size={15} />
            <span className="samples-label">文件</span>
            <ChevronDown size={14} />
          </button>

          {menuOpen && (
            <div className="dropdown-menu" role="menu">
              <div className="dropdown-section-title">工程文件（可再次编辑）</div>
              <button
                id="menu-save-project"
                type="button"
                className="dropdown-item"
                onClick={() => {
                  onSaveProject();
                  setMenuOpen(false);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Save size={14} />
                  保存工程文件 (.chijian.json)
                </span>
                <span className="dropdown-item-sub">含墙体、家具、方位设置与底图</span>
              </button>
              <button
                id="menu-import-project"
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setMenuOpen(false);
                  fileInputRef.current?.click();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <FolderOpen size={14} />
                  打开工程文件 (.chijian.json)
                </span>
                <span className="dropdown-item-sub">导入之前保存的方案继续编辑</span>
              </button>
              <div className="dropdown-divider" />
              <div className="dropdown-section-title">切换户型示例</div>
              {SAMPLE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  id={`menu-sample-${tpl.id}`}
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    onLoadSample(tpl.id);
                    setMenuOpen(false);
                  }}
                >
                  <span>{tpl.label}</span>
                  <span className="dropdown-item-sub">{tpl.description}</span>
                </button>
              ))}
              <div className="dropdown-divider" />
              <button
                id="menu-clear-canvas"
                type="button"
                className="dropdown-item"
                style={{ color: 'var(--danger)' }}
                onClick={() => {
                  onClearCanvas();
                  setMenuOpen(false);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Trash2 size={14} />
                  清空当前画布
                </span>
                <span className="dropdown-item-sub">清除所有墙体、门窗和家具</span>
              </button>
            </div>
          )}
        </div>

        <button
          id="btn-toggle-inspector"
          type="button"
          className="btn btn-icon mobile-only-btn"
          title="打开属性面板"
          aria-label="打开属性面板"
          onClick={onToggleRightDrawer}
        >
          <SlidersHorizontal size={17} />
        </button>
      </div>
    </header>
  );
}
