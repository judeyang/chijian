import { useRef } from 'react';
import {
  Compass,
  Download,
  FlipHorizontal2,
  Grid3X3,
  LayoutTemplate,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import {
  computeRefAzimuthFromTop,
  computeTopAzimuthFromCanvasDeg,
  getPageEdgeAzimuths,
} from '../geometry/orientation';
import { normalizeAngle } from '../geometry/units';
import type {
  ExportMode,
  FloorPlanDocument,
  OrientationConfig,
  ToolMode,
} from '../types/floorplan';
import { CompassDialSlider } from './CompassDialSlider';

interface ExportStudioPanelProps {
  open: boolean;
  doc: FloorPlanDocument;
  exportMode: ExportMode;
  onChangeExportMode: (mode: ExportMode) => void;
  toolMode: ToolMode;
  onTogglePickOrientation: () => void;
  onUpdateLive: (updater: (prev: FloorPlanDocument) => FloorPlanDocument) => void;
  onCommitSnapshot: (snapshot: FloorPlanDocument) => void;
  onUpdateOrientation: (next: OrientationConfig | null) => void;
  onConfirmExport: (mode: ExportMode) => void;
  onSaveProject?: () => void;
  isExporting: boolean;
  onClose: () => void;
}

const PRESET_TOP_ANGLES = [
  { label: '上北 0°', deg: 0 },
  { label: '上南 180°', deg: 180 },
  { label: '上东 90°', deg: 90 },
  { label: '上西 270°', deg: 270 },
];

export function ExportStudioPanel({
  open,
  doc,
  exportMode,
  onChangeExportMode,
  toolMode,
  onTogglePickOrientation,
  onUpdateLive,
  onCommitSnapshot,
  onUpdateOrientation,
  onConfirmExport,
  onSaveProject,
  isExporting,
  onClose,
}: ExportStudioPanelProps) {
  const snapshotBeforeDialRef = useRef<FloorPlanDocument | null>(null);

  if (!open) return null;

  const orientation = doc.orientation ?? null;
  const activeTop = orientation?.topAzimuthDeg ?? 0;
  const hasRefNormal = orientation?.referenceCanvasDeg !== undefined;
  const edges = getPageEdgeAzimuths(activeTop);

  const dialValue = hasRefNormal
    ? computeRefAzimuthFromTop(orientation!.referenceCanvasDeg!, activeTop)
    : activeTop;

  const handleDialChange = (nextDeg: number, live = false) => {
    const nextTop = hasRefNormal
      ? computeTopAzimuthFromCanvasDeg(orientation!.referenceCanvasDeg!, nextDeg)
      : nextDeg;

    const nextOrientation: OrientationConfig = {
      topAzimuthDeg: nextTop,
      referenceNote: orientation?.referenceNote,
      referenceAzimuthDeg: hasRefNormal ? nextDeg : orientation?.referenceAzimuthDeg,
      referenceCanvasDeg: orientation?.referenceCanvasDeg,
      referencePoint: orientation?.referencePoint ?? null,
      customCenter: orientation?.customCenter ?? null,
    };

    if (live) {
      if (!snapshotBeforeDialRef.current) {
        snapshotBeforeDialRef.current = doc;
      }
      onUpdateLive((prev) => ({
        ...prev,
        orientation: nextOrientation,
      }));
    } else {
      snapshotBeforeDialRef.current = null;
      onUpdateOrientation(nextOrientation);
    }
  };

  const handleDialCommit = () => {
    if (snapshotBeforeDialRef.current) {
      const snap = snapshotBeforeDialRef.current;
      snapshotBeforeDialRef.current = null;
      onCommitSnapshot(snap);
    }
  };

  const handleFlipReference180 = () => {
    if (!orientation || orientation.referenceCanvasDeg === undefined) return;
    const flippedCanvasDeg = normalizeAngle(orientation.referenceCanvasDeg + 180);
    const nextRefAz = computeRefAzimuthFromTop(flippedCanvasDeg, orientation.topAzimuthDeg);
    onUpdateOrientation({
      ...orientation,
      referenceCanvasDeg: flippedCanvasDeg,
      referenceAzimuthDeg: nextRefAz,
    });
  };

  const handleClearReference = () => {
    if (!orientation) return;
    onUpdateOrientation({
      topAzimuthDeg: orientation.topAzimuthDeg,
      referenceNote: orientation.referenceNote,
      customCenter: orientation.customCenter ?? null,
    });
  };

  const handleSelectMode = (mode: ExportMode) => {
    onChangeExportMode(mode);
  };

  const exportBtnText = isExporting
    ? '正在生成图片…'
    : exportMode === 'bagua'
      ? '导出九宫八卦 PNG'
      : exportMode === 'orientation'
        ? '导出方向示意图 PNG'
        : '导出纯平面图 PNG';

  return (
    <aside className="inspector-right open export-studio-panel" aria-label="方位与导出">
      <div className="panel-header">
        <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Compass size={16} style={{ color: 'var(--accent)' }} />
          方位校准与导出
        </h2>
        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={onClose}
          aria-label="关闭导出面板"
          title="返回属性面板"
        >
          <X size={15} />
        </button>
      </div>

      <div className="panel-scroll">
        {/* 1. Export Mode Switcher */}
        <div className="field-group">
          <span className="field-label">1. 选择导出样式（画布实时预览）</span>
          <div className="export-mode-stack">
            <button
              id="export-mode-plain"
              type="button"
              className={`export-mode-card ${exportMode === 'plain' ? 'active' : ''}`}
              onClick={() => handleSelectMode('plain')}
            >
              <div className="export-mode-head">
                <LayoutTemplate size={15} />
                <span>纯平面图</span>
              </div>
              <span className="export-mode-sub">墙体净尺寸、门窗家具与底部尺寸清单</span>
            </button>

            <button
              id="export-mode-orientation"
              type="button"
              className={`export-mode-card ${exportMode === 'orientation' ? 'active' : ''}`}
              onClick={() => handleSelectMode('orientation')}
            >
              <div className="export-mode-head">
                <Compass size={15} />
                <span>户型方向示意图</span>
              </div>
              <span className="export-mode-sub">标注全屋中心点、东西南北箭头与四边精确方位</span>
            </button>

            <button
              id="export-mode-bagua"
              type="button"
              className={`export-mode-card ${exportMode === 'bagua' ? 'active' : ''}`}
              onClick={() => handleSelectMode('bagua')}
            >
              <div className="export-mode-head">
                <Grid3X3 size={15} />
                <span>九宫八卦方位图</span>
              </div>
              <span className="export-mode-sub">以全屋中心为原点叠加旋转后天八卦九宫格</span>
            </button>
          </div>
        </div>

        {/* 2. Orientation Calibration */}
        {exportMode === 'plain' ? (
          <div className="card-box">
            <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              当前为纯平面图模式。如需标定手机指南针方位或叠加九宫八卦，请点击上方对应模式，画布将即时预览。
            </span>
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={() => handleSelectMode('orientation')}
            >
              <Compass size={14} />
              切换到方位预览与校准
            </button>
          </div>
        ) : (
          <div className="card-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span className="field-label" style={{ color: 'var(--ink-primary)' }}>
                2. 房屋方位校准
              </span>
              {orientation && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                  onClick={() => onUpdateOrientation(null)}
                >
                  <RotateCcw size={12} />
                  重置
                </button>
              )}
            </div>

            <button
              id="btn-pick-orientation-wall"
              type="button"
              className={`btn ${
                toolMode === 'calibrate-orientation' ? 'btn-primary' : 'btn-soft'
              }`}
              onClick={onTogglePickOrientation}
            >
              <Compass size={15} />
              {toolMode === 'calibrate-orientation'
                ? '请在画布点击参考墙面或窗户…'
                : hasRefNormal
                  ? '重选参考墙面 / 窗户'
                  : '点选墙面 / 窗户取垂直方向'}
            </button>

            {hasRefNormal && (
              <div className="status-banner info" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 12 }}>
                  已锁定：{orientation?.referenceNote || '参考墙面'} 垂直朝外
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, height: 28, fontSize: 11.5 }}
                    onClick={handleFlipReference180}
                  >
                    <FlipHorizontal2 size={13} />
                    翻转 180°
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 28, fontSize: 11.5 }}
                    onClick={handleClearReference}
                  >
                    取消锁定
                  </button>
                </div>
              </div>
            )}

            <CompassDialSlider
              valueDeg={dialValue}
              label={hasRefNormal ? '滑动调节该朝向的指南针度数' : '滑动旋转页面上方朝向'}
              onChange={handleDialChange}
              onCommit={handleDialCommit}
            />

            {!hasRefNormal && (
              <div className="chip-row">
                {PRESET_TOP_ANGLES.map((p) => (
                  <button
                    key={p.deg}
                    type="button"
                    className={`chip-btn ${Math.abs(activeTop - p.deg) < 0.2 ? 'active' : ''}`}
                    onClick={() =>
                      onUpdateOrientation({
                        topAzimuthDeg: p.deg,
                        referenceNote: orientation?.referenceNote,
                        customCenter: orientation?.customCenter ?? null,
                      })
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            <div className="edge-azimuth-grid">
              <div className="edge-azimuth-cell">
                <span>上方</span>
                <strong className="mono">{edges.top.label}</strong>
              </div>
              <div className="edge-azimuth-cell">
                <span>下方</span>
                <strong className="mono">{edges.bottom.label}</strong>
              </div>
              <div className="edge-azimuth-cell">
                <span>左侧</span>
                <strong className="mono">{edges.left.label}</strong>
              </div>
              <div className="edge-azimuth-cell">
                <span>右侧</span>
                <strong className="mono">{edges.right.label}</strong>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="panel-ori-note">
                参考依据备注（选填）
              </label>
              <input
                id="panel-ori-note"
                className="input"
                style={{ height: 30, fontSize: 12.5 }}
                placeholder="如：主卧南窗 301°（西北）"
                value={orientation?.referenceNote ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateLive((prev) => ({
                    ...prev,
                    orientation: {
                      topAzimuthDeg: prev.orientation?.topAzimuthDeg ?? 0,
                      referenceNote: val || undefined,
                      referenceAzimuthDeg: prev.orientation?.referenceAzimuthDeg,
                      referenceCanvasDeg: prev.orientation?.referenceCanvasDeg,
                      referencePoint: prev.orientation?.referencePoint ?? null,
                      customCenter: prev.orientation?.customCenter ?? null,
                    },
                  }));
                }}
              />
            </div>

            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              提示：也可以直接在左侧画布拖动红色罗盘外环旋转校准。
            </span>
          </div>
        )}
      </div>

      <div className="export-panel-footer" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button
          id="btn-confirm-export-png"
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', height: 38 }}
          disabled={isExporting}
          onClick={() => onConfirmExport(exportMode)}
        >
          <Download size={16} />
          {exportBtnText}
        </button>
        {onSaveProject && (
          <button
            id="btn-panel-save-project"
            type="button"
            className="btn"
            style={{ width: '100%', height: 34 }}
            onClick={onSaveProject}
          >
            <Save size={14} />
            保存可编辑工程 (.chijian.json)
          </button>
        )}
      </div>
    </aside>
  );
}
