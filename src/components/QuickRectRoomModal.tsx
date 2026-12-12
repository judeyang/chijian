import { useEffect, useState } from 'react';
import { Square, X } from 'lucide-react';
import { formatNumberForInput, parseLengthInput } from '../geometry/units';
import type { Unit } from '../types/floorplan';

interface QuickRectRoomModalProps {
  open: boolean;
  unit: Unit;
  hasExistingWalls: boolean;
  hasExistingFurniture: boolean;
  onClose: () => void;
  onCreate: (
    widthMm: number,
    depthMm: number,
    replaceWalls: boolean,
    clearFurniture: boolean,
  ) => void;
}

const ROOM_PRESETS = [
  { label: '主卧', widthMm: 3800, depthMm: 3400 },
  { label: '次卧 / 书房', widthMm: 3200, depthMm: 2800 },
  { label: '厨房', widthMm: 3000, depthMm: 2200 },
];

export function QuickRectRoomModal({
  open,
  unit,
  hasExistingWalls,
  hasExistingFurniture,
  onClose,
  onCreate,
}: QuickRectRoomModalProps) {
  const [widthRaw, setWidthRaw] = useState(() => formatNumberForInput(3800, unit));
  const [depthRaw, setDepthRaw] = useState(() => formatNumberForInput(3400, unit));
  const [replaceWalls, setReplaceWalls] = useState(true);
  const [clearFurniture, setClearFurniture] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setWidthRaw(formatNumberForInput(3800, unit));
      setDepthRaw(formatNumberForInput(3400, unit));
      setError(null);
    }
  }, [open, unit]);

  if (!open) return null;

  const handleSubmit = () => {
    const wMm = parseLengthInput(widthRaw, unit);
    const dMm = parseLengthInput(depthRaw, unit);
    if (!wMm || !dMm || wMm < 400 || dMm < 400) {
      setError('请输入大于 40 cm 的有效房间长宽数值。');
      return;
    }
    onCreate(wMm, dMm, replaceWalls, replaceWalls && clearFurniture);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rect-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id="rect-modal-title" className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Square size={17} style={{ color: 'var(--accent)' }} />
            一键生成矩形房间
          </h3>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-group">
            <span className="field-label">常用房间快捷尺寸</span>
            <div className="chip-row">
              {ROOM_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="chip-btn"
                  onClick={() => {
                    setWidthRaw(formatNumberForInput(p.widthMm, unit));
                    setDepthRaw(formatNumberForInput(p.depthMm, unit));
                  }}
                >
                  {p.label} ({formatNumberForInput(p.widthMm, unit)}×
                  {formatNumberForInput(p.depthMm, unit)} {unit})
                </button>
              ))}
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label className="field-label" htmlFor="rect-width-input">
                房间开间（宽）
              </label>
              <div className="input-with-unit">
                <input
                  id="rect-width-input"
                  className="input"
                  inputMode="decimal"
                  value={widthRaw}
                  onChange={(e) => setWidthRaw(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSubmit();
                  }}
                />
                <span className="input-unit-tag">{unit}</span>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="rect-depth-input">
                房间进深（高）
              </label>
              <div className="input-with-unit">
                <input
                  id="rect-depth-input"
                  className="input"
                  inputMode="decimal"
                  value={depthRaw}
                  onChange={(e) => setDepthRaw(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSubmit();
                  }}
                />
                <span className="input-unit-tag">{unit}</span>
              </div>
            </div>
          </div>

          {hasExistingWalls && (
            <div className="field-group">
              <span className="field-label">生成方式</span>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip-btn ${replaceWalls ? 'active' : ''}`}
                  onClick={() => setReplaceWalls(true)}
                >
                  替换现有墙体
                </button>
                <button
                  type="button"
                  className={`chip-btn ${!replaceWalls ? 'active' : ''}`}
                  onClick={() => setReplaceWalls(false)}
                >
                  在右侧追加新房间
                </button>
              </div>
            </div>
          )}

          {hasExistingWalls && replaceWalls && hasExistingFurniture && (
            <label className="toggle-row" style={{ fontSize: 13 }}>
              <span>同时清空当前画布中的家具</span>
              <input
                type="checkbox"
                checked={clearFurniture}
                onChange={(e) => setClearFurniture(e.target.checked)}
              />
            </label>
          )}

          {error && <div className="status-banner danger">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            id="btn-confirm-rect-room"
            type="button"
            className="btn btn-primary"
            onClick={handleSubmit}
          >
            生成房间线框
          </button>
        </div>
      </div>
    </div>
  );
}
