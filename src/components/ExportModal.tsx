import { useEffect, useState } from 'react';
import { Compass, Download, Grid3X3, LayoutTemplate, RotateCcw, X } from 'lucide-react';
import {
  formatAzimuthSummary,
  getPageEdgeAzimuths,
} from '../geometry/orientation';
import { normalizeAngle } from '../geometry/units';
import type { ExportMode, OrientationConfig, OverlayMode } from '../types/floorplan';

interface ExportModalProps {
  open: boolean;
  orientation: OrientationConfig | null | undefined;
  exportMode: ExportMode;
  onChangeExportMode: (mode: ExportMode) => void;
  overlayMode: OverlayMode;
  onChangeOverlayMode: (mode: OverlayMode) => void;
  isExporting: boolean;
  onStartCalibrateOrientation: () => void;
  onUpdateOrientation: (next: OrientationConfig | null) => void;
  onConfirmExport: (mode: ExportMode) => void;
  onClose: () => void;
}

const PRESET_TOP_ANGLES = [
  { label: '上北下南 (0°)', deg: 0 },
  { label: '上南下北 (180°)', deg: 180 },
  { label: '上东下西 (90°)', deg: 90 },
  { label: '上西下东 (270°)', deg: 270 },
];

export function ExportModal({
  open,
  orientation,
  exportMode,
  onChangeExportMode,
  overlayMode,
  onChangeOverlayMode,
  isExporting,
  onStartCalibrateOrientation,
  onUpdateOrientation,
  onConfirmExport,
  onClose,
}: ExportModalProps) {
  const activeTop = orientation?.topAzimuthDeg ?? 0;
  const [angleDraft, setAngleDraft] = useState(() => String(activeTop));
  const [noteDraft, setNoteDraft] = useState(() => orientation?.referenceNote ?? '');
  const [angleError, setAngleError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAngleDraft(String(orientation?.topAzimuthDeg ?? 0));
      setNoteDraft(orientation?.referenceNote ?? '');
      setAngleError(null);
    }
  }, [open, orientation]);

  if (!open) return null;

  const edges = getPageEdgeAzimuths(activeTop);

  const handleApplyManual = () => {
    const num = Number(angleDraft.trim());
    if (!angleDraft.trim() || !Number.isFinite(num) || num < 0 || num >= 360) {
      setAngleError('请输入 0 ~ 359.9 的方位角（0=北，90=东，180=南，270=西）。');
      return;
    }
    const clean = Math.round(normalizeAngle(num) * 10) / 10;
    setAngleError(null);
    onUpdateOrientation({
      topAzimuthDeg: clean >= 360 ? 0 : clean,
      referenceNote: noteDraft.trim() || undefined,
      referenceAzimuthDeg: orientation?.referenceAzimuthDeg,
      customCenter: orientation?.customCenter ?? null,
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3
            id="export-modal-title"
            className="modal-title"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <Download size={17} style={{ color: 'var(--accent)' }} />
            导出平面图与方位 / 九宫八卦图
          </h3>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* 1. Export Mode Selection */}
          <div className="field-group">
            <span className="field-label">1. 选择导出图纸样式</span>
            <div className="export-mode-grid">
              <button
                id="export-mode-plain"
                type="button"
                className={`export-mode-card ${exportMode === 'plain' ? 'active' : ''}`}
                onClick={() => onChangeExportMode('plain')}
              >
                <div className="export-mode-head">
                  <LayoutTemplate size={16} />
                  <span>纯平面图</span>
                </div>
                <span className="export-mode-sub">
                  墙体尺寸、门窗家具与底部尺寸清单，适合发家人核对尺寸
                </span>
              </button>

              <button
                id="export-mode-orientation"
                type="button"
                className={`export-mode-card ${exportMode === 'orientation' ? 'active' : ''}`}
                onClick={() => onChangeExportMode('orientation')}
              >
                <div className="export-mode-head">
                  <Compass size={16} />
                  <span>户型方向示意图</span>
                </div>
                <span className="export-mode-sub">
                  标注全屋中心点、东西南北箭头、四边精确方位与标定依据
                </span>
              </button>

              <button
                id="export-mode-bagua"
                type="button"
                className={`export-mode-card ${exportMode === 'bagua' ? 'active' : ''}`}
                onClick={() => onChangeExportMode('bagua')}
              >
                <div className="export-mode-head">
                  <Grid3X3 size={16} />
                  <span>九宫八卦方位图</span>
                </div>
                <span className="export-mode-sub">
                  以全屋中心为原点，按实测方位叠加后天八卦九宫格与五行标注
                </span>
              </button>
            </div>
          </div>

          {/* 2. Compass Orientation Calibration */}
          <div className="card-box">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span className="field-label" style={{ color: 'var(--ink-primary)' }}>
                  2. 房屋方位校准
                </span>
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {orientation
                    ? `当前方位：页面上方 ≈ ${edges.top.label} · 右 ${edges.right.label} · 下 ${edges.bottom.label} · 左 ${edges.left.label}`
                    : '尚未标定实测方向（当前按默认 上北下南 0° 计算）'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {orientation && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="恢复默认上北下南"
                    onClick={() => onUpdateOrientation(null)}
                  >
                    <RotateCcw size={13} />
                    重置
                  </button>
                )}
                <button
                  id="btn-modal-calibrate-orientation"
                  type="button"
                  className="btn btn-sm btn-soft"
                  onClick={onStartCalibrateOrientation}
                >
                  <Compass size={14} />
                  在画布上点选实测方向
                </button>
              </div>
            </div>

            <div className="chip-row">
              {PRESET_TOP_ANGLES.map((p) => (
                <button
                  key={p.deg}
                  type="button"
                  className={`chip-btn ${
                    Math.abs(activeTop - p.deg) < 0.2 ? 'active' : ''
                  }`}
                  onClick={() =>
                    onUpdateOrientation({
                      topAzimuthDeg: p.deg,
                      referenceNote: noteDraft.trim() || undefined,
                      customCenter: orientation?.customCenter ?? null,
                    })
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="field-row-2">
              <div className="field-group">
                <label className="field-label" htmlFor="modal-top-azimuth">
                  页面上方方位角（0~359°）
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div className="input-with-unit" style={{ flex: 1 }}>
                    <input
                      id="modal-top-azimuth"
                      className="input"
                      inputMode="decimal"
                      value={angleDraft}
                      onChange={(e) => setAngleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleApplyManual();
                      }}
                    />
                    <span className="input-unit-tag">°</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleApplyManual}
                  >
                    应用
                  </button>
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="modal-ori-note">
                  方向依据备注（选填）
                </label>
                <input
                  id="modal-ori-note"
                  className="input"
                  placeholder="如：右下卧室窗户 301°（西北）"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onBlur={() => {
                    if (orientation && noteDraft.trim() !== (orientation.referenceNote ?? '')) {
                      onUpdateOrientation({
                        ...orientation,
                        referenceNote: noteDraft.trim() || undefined,
                      });
                    }
                  }}
                />
              </div>
            </div>
            {angleError && (
              <span style={{ fontSize: 12, color: 'var(--danger)' }}>{angleError}</span>
            )}
            {orientation?.referenceAzimuthDeg !== undefined && (
              <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                最近一次实测参考：
                {orientation.referenceNote ? `${orientation.referenceNote} ` : ''}
                {formatAzimuthSummary(orientation.referenceAzimuthDeg)}
              </span>
            )}
          </div>

          {/* 3. Live Canvas Preview Toggle */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span className="field-label">3. 在画布上实时预览叠加层</span>
            <div className="chip-row">
              {(
                [
                  ['none', '不显示'],
                  ['orientation', '显示方位与中心'],
                  ['bagua', '显示九宫八卦'],
                ] as [OverlayMode, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={`chip-btn ${overlayMode === m ? 'active' : ''}`}
                  onClick={() => onChangeOverlayMode(m)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            id="btn-confirm-export-png"
            type="button"
            className="btn btn-primary"
            disabled={isExporting}
            onClick={() => onConfirmExport(exportMode)}
          >
            <Download size={15} />
            {isExporting ? '正在生成图片…' : '导出高清 PNG'}
          </button>
        </div>
      </div>
    </div>
  );
}
