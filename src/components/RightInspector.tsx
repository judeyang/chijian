import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { FURNITURE_SWATCHES, SAMPLE_TEMPLATES } from '../data/presets';
import { computeClearances, type ClearanceDirection } from '../geometry/clearances';
import type { ConflictInfo } from '../geometry/conflicts';
import { polygonAreaMm2 } from '../geometry/rooms';
import {
  formatArea,
  formatLength,
  formatNumberForInput,
  normalizeAngle,
  parseLengthInput,
} from '../geometry/units';
import type {
  CollisionLayer,
  FloorPlanDocument,
  FurnitureItem,
  OpeningType,
  Point,
  Selection,
  Unit,
  WallOpening,
} from '../types/floorplan';

interface RightInspectorProps {
  open: boolean;
  onCloseMobile: () => void;
  doc: FloorPlanDocument;
  rooms: Point[][];
  conflicts: Record<string, ConflictInfo>;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  onUpdateFurniture: (
    id: string,
    patch: Partial<Omit<FurnitureItem, 'id'>>,
  ) => void;
  onRotate90: (id: string) => void;
  onDuplicateFurniture: (id: string) => void;
  onDeleteFurniture: (id: string) => void;
  onUpdateWallLength: (wallId: string, newLengthMm: number) => void;
  onUpdateWallAngle: (wallId: string, newAngleDeg: number) => void;
  onDeleteWall: (wallId: string) => void;
  onUpdateOpening: (
    openingId: string,
    patch: Partial<Omit<WallOpening, 'id' | 'wallId'>>,
  ) => void;
  onDeleteOpening: (openingId: string) => void;
  onLoadSample: (id: string) => void;
}

const DIR_LABELS: Record<ClearanceDirection, string> = {
  top: '上方净距',
  bottom: '下方净距',
  left: '左侧净距',
  right: '右侧净距',
};

export function RightInspector({
  open,
  onCloseMobile,
  doc,
  rooms,
  conflicts,
  selection,
  onSelect,
  onUpdateFurniture,
  onRotate90,
  onDuplicateFurniture,
  onDeleteFurniture,
  onUpdateWallLength,
  onUpdateWallAngle,
  onDeleteWall,
  onUpdateOpening,
  onDeleteOpening,
  onLoadSample,
}: RightInspectorProps) {
  const unit: Unit = doc.unit;

  const selectedFurniture =
    selection?.kind === 'furniture'
      ? doc.furniture.find((f) => f.id === selection.id) ?? null
      : null;

  const selectedWall =
    selection?.kind === 'wall'
      ? doc.walls.find((w) => w.id === selection.id) ?? null
      : null;

  const selectedOpening =
    selection?.kind === 'opening'
      ? doc.openings.find((o) => o.id === selection.id) ?? null
      : null;

  // Local editable numeric text state synced when selection or unit changes
  const [widthInput, setWidthInput] = useState('');
  const [depthInput, setDepthInput] = useState('');
  const [angleInput, setAngleInput] = useState('');
  const [wallLenInput, setWallLenInput] = useState('');
  const [wallAngleInput, setWallAngleInput] = useState('');
  const [opWidthInput, setOpWidthInput] = useState('');
  const [opOffsetInput, setOpOffsetInput] = useState('');

  useEffect(() => {
    if (selectedFurniture) {
      setWidthInput(formatNumberForInput(selectedFurniture.width, unit));
      setDepthInput(formatNumberForInput(selectedFurniture.depth, unit));
      setAngleInput(String(Math.round(normalizeAngle(selectedFurniture.rotation) * 10) / 10));
    }
  }, [
    selectedFurniture?.id,
    selectedFurniture?.width,
    selectedFurniture?.depth,
    selectedFurniture?.rotation,
    unit,
  ]);

  useEffect(() => {
    if (selectedWall) {
      const len = Math.hypot(
        selectedWall.b.x - selectedWall.a.x,
        selectedWall.b.y - selectedWall.a.y,
      );
      setWallLenInput(formatNumberForInput(len, unit));
      const deg = normalizeAngle(
        (Math.atan2(
          selectedWall.b.y - selectedWall.a.y,
          selectedWall.b.x - selectedWall.a.x,
        ) *
          180) /
          Math.PI,
      );
      const cleanDeg = Math.round(deg * 10) / 10;
      setWallAngleInput(String(cleanDeg >= 360 ? 0 : cleanDeg));
    }
  }, [
    selectedWall?.id,
    selectedWall?.a.x,
    selectedWall?.a.y,
    selectedWall?.b.x,
    selectedWall?.b.y,
    unit,
  ]);

  useEffect(() => {
    if (selectedOpening) {
      setOpWidthInput(formatNumberForInput(selectedOpening.width, unit));
      setOpOffsetInput(formatNumberForInput(selectedOpening.offset, unit));
    }
  }, [selectedOpening?.id, selectedOpening?.width, selectedOpening?.offset, unit]);

  const totalArea = rooms.reduce((sum, r) => sum + polygonAreaMm2(r), 0);
  const warningItems = doc.furniture.filter((f) => conflicts[f.id]?.hasWarning);

  const commitFurnitureDims = () => {
    if (!selectedFurniture) return;
    const wMm = parseLengthInput(widthInput, unit);
    const dMm = parseLengthInput(depthInput, unit);
    const patch: Partial<Omit<FurnitureItem, 'id'>> = {};
    if (wMm && wMm !== selectedFurniture.width) patch.width = wMm;
    if (dMm && dMm !== selectedFurniture.depth) patch.depth = dMm;
    if (Object.keys(patch).length > 0) {
      onUpdateFurniture(selectedFurniture.id, patch);
    } else {
      setWidthInput(formatNumberForInput(selectedFurniture.width, unit));
      setDepthInput(formatNumberForInput(selectedFurniture.depth, unit));
    }
  };

  const commitAngle = () => {
    if (!selectedFurniture) return;
    const parsed = Number(angleInput);
    if (Number.isFinite(parsed)) {
      onUpdateFurniture(selectedFurniture.id, { rotation: normalizeAngle(parsed) });
    } else {
      setAngleInput(String(Math.round(selectedFurniture.rotation)));
    }
  };

  const commitWallLen = () => {
    if (!selectedWall) return;
    const lenMm = parseLengthInput(wallLenInput, unit);
    if (lenMm && lenMm >= 50) {
      onUpdateWallLength(selectedWall.id, lenMm);
    } else {
      const curr = Math.hypot(
        selectedWall.b.x - selectedWall.a.x,
        selectedWall.b.y - selectedWall.a.y,
      );
      setWallLenInput(formatNumberForInput(curr, unit));
    }
  };

  const commitWallAngle = () => {
    if (!selectedWall) return;
    const parsed = Number(wallAngleInput.trim());
    if (wallAngleInput.trim() !== '' && Number.isFinite(parsed)) {
      const clean = Math.round(normalizeAngle(parsed) * 10) / 10;
      const finalDeg = clean >= 360 ? 0 : clean;
      onUpdateWallAngle(selectedWall.id, finalDeg);
      setWallAngleInput(String(finalDeg));
    } else {
      const deg = normalizeAngle(
        (Math.atan2(
          selectedWall.b.y - selectedWall.a.y,
          selectedWall.b.x - selectedWall.a.x,
        ) *
          180) /
          Math.PI,
      );
      const clean = Math.round(deg * 10) / 10;
      setWallAngleInput(String(clean >= 360 ? 0 : clean));
    }
  };

  const alignFurnitureToNearestWall = () => {
    if (!selectedFurniture || doc.walls.length === 0) return;
    let bestWall = doc.walls[0];
    let bestDist = Infinity;
    for (const w of doc.walls) {
      const dx = w.b.x - w.a.x;
      const dy = w.b.y - w.a.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1) continue;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((selectedFurniture.x - w.a.x) * dx + (selectedFurniture.y - w.a.y) * dy) / l2,
        ),
      );
      const d = Math.hypot(
        selectedFurniture.x - (w.a.x + dx * t),
        selectedFurniture.y - (w.a.y + dy * t),
      );
      if (d < bestDist) {
        bestDist = d;
        bestWall = w;
      }
    }
    const baseDeg = normalizeAngle(
      (Math.atan2(bestWall.b.y - bestWall.a.y, bestWall.b.x - bestWall.a.x) * 180) /
        Math.PI,
    );
    let bestRot = baseDeg;
    let minDiff = Infinity;
    for (const k of [0, 90, 180, 270]) {
      const cand = normalizeAngle(baseDeg + k);
      const diff = Math.abs(((selectedFurniture.rotation - cand + 540) % 360) - 180);
      if (diff < minDiff) {
        minDiff = diff;
        bestRot = cand;
      }
    }
    const clean = Math.round(bestRot * 10) / 10;
    onUpdateFurniture(selectedFurniture.id, { rotation: clean >= 360 ? 0 : clean });
  };

  const commitOpeningWidth = () => {
    if (!selectedOpening) return;
    const wMm = parseLengthInput(opWidthInput, unit);
    if (wMm && wMm >= 250) {
      onUpdateOpening(selectedOpening.id, { width: wMm });
    } else {
      setOpWidthInput(formatNumberForInput(selectedOpening.width, unit));
    }
  };

  const commitOpeningOffset = (maxOffset: number) => {
    if (!selectedOpening) return;
    const trimmed = opOffsetInput.trim();
    const rawNum = Number(trimmed);
    let mm: number | null = null;
    if (trimmed !== '' && Number.isFinite(rawNum) && rawNum === 0) {
      mm = 0;
    } else {
      mm = parseLengthInput(trimmed, unit);
    }
    if (mm !== null && mm >= 0) {
      const clamped = Math.max(0, Math.min(maxOffset, Math.round(mm)));
      onUpdateOpening(selectedOpening.id, { offset: clamped });
      setOpOffsetInput(formatNumberForInput(clamped, unit));
    } else {
      setOpOffsetInput(formatNumberForInput(selectedOpening.offset, unit));
    }
  };

  const panelTitle = selectedFurniture
    ? '家具属性'
    : selectedWall
      ? '墙体属性'
      : selectedOpening
        ? '门窗属性'
        : '空间概览';

  return (
    <aside className={`inspector-right ${open ? 'open' : ''}`}>
      <div className="panel-header">
        <h2 className="panel-title">{panelTitle}</h2>
        <button
          type="button"
          className="btn btn-icon btn-sm panel-close-mobile"
          onClick={onCloseMobile}
          aria-label="关闭属性面板"
        >
          <X size={16} />
        </button>
      </div>

      <div className="panel-scroll">
        {!selectedFurniture && !selectedWall && !selectedOpening && (
          <>
            <div className="overview-stat-grid">
              <div className="overview-stat">
                <div className="overview-stat-label">封闭净面积</div>
                <div className="overview-stat-val">
                  {rooms.length > 0 ? formatArea(totalArea) : '未闭合'}
                </div>
              </div>
              <div className="overview-stat">
                <div className="overview-stat-label">空间 / 墙体</div>
                <div className="overview-stat-val">
                  {rooms.length} 间 · {doc.walls.length} 墙
                </div>
              </div>
              <div className="overview-stat">
                <div className="overview-stat-label">门窗数量</div>
                <div className="overview-stat-val">{doc.openings.length} 处</div>
              </div>
              <div className="overview-stat">
                <div className="overview-stat-label">已摆家具</div>
                <div className="overview-stat-val">{doc.furniture.length} 件</div>
              </div>
            </div>

            {warningItems.length > 0 ? (
              <div className="field-group">
                <div className="section-label">
                  <span style={{ color: 'var(--danger)' }}>
                    发现 {warningItems.length} 处摆放提醒（点击定位）
                  </span>
                </div>
                {warningItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="warning-list-item"
                    onClick={() => onSelect({ kind: 'furniture', id: item.id })}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13, color: '#8f231e' }}>
                      {item.name}
                    </span>
                    <span style={{ fontSize: 11.5, color: '#a53731' }}>
                      {conflicts[item.id].reasons.join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            ) : doc.furniture.length > 0 ? (
              <div className="status-banner ok">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <CheckCircle2 size={15} />
                  当前布局无重叠或挡门冲突
                </span>
                <span style={{ fontSize: 11.5 }}>
                  点击画布中任意家具，可查看四向实时净距并修改精确尺寸。
                </span>
              </div>
            ) : null}

            <div className="card-box">
              <div className="section-label">快速操作提示</div>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: 16,
                  fontSize: 12,
                  color: 'var(--ink-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <li>点选家具即可显示到墙面与相邻家具的实时净距标尺</li>
                <li>「画墙」模式下可直接用键盘敲数字 + 回车画出精确墙长</li>
                <li>椅子等「可塞桌下」物品可推入书桌、餐桌或厨面下方</li>
                <li>双指捏合 / 滚轮缩放画布，拖拽空白处平移视角</li>
              </ul>
            </div>

            <div className="field-group">
              <span className="field-label">切换预设样例</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {SAMPLE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="btn btn-sm"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => onLoadSample(tpl.id)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {selectedFurniture && (
          <>
            {(() => {
              const info = conflicts[selectedFurniture.id];
              const clearances = computeClearances(selectedFurniture, doc);
              const normRot = Math.round(normalizeAngle(selectedFurniture.rotation));

              return (
                <>
                  {info?.hasWarning ? (
                    <div id="inspector-conflict-banner" className="status-banner danger">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <AlertTriangle size={15} />
                        空间冲突提醒
                      </span>
                      <span>{info.reasons.join('、')}</span>
                    </div>
                  ) : (
                    <div className="status-banner ok">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <CheckCircle2 size={15} />
                        位置合规 · 无冲突
                      </span>
                    </div>
                  )}

                  <div className="field-group">
                    <label className="field-label" htmlFor="inspector-furn-name">
                      名称文字
                    </label>
                    <input
                      id="inspector-furn-name"
                      className="input"
                      value={selectedFurniture.name}
                      onChange={(e) =>
                        onUpdateFurniture(selectedFurniture.id, { name: e.target.value })
                      }
                    />
                  </div>

                  <div className="field-row-2">
                    <div className="field-group">
                      <label className="field-label" htmlFor="inspector-furn-width">
                        宽度
                      </label>
                      <div className="input-with-unit">
                        <input
                          id="inspector-furn-width"
                          className="input"
                          inputMode="decimal"
                          value={widthInput}
                          onChange={(e) => setWidthInput(e.target.value)}
                          onBlur={commitFurnitureDims}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitFurnitureDims();
                          }}
                        />
                        <span className="input-unit-tag">{unit}</span>
                      </div>
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="inspector-furn-depth">
                        进深
                      </label>
                      <div className="input-with-unit">
                        <input
                          id="inspector-furn-depth"
                          className="input"
                          inputMode="decimal"
                          value={depthInput}
                          onChange={(e) => setDepthInput(e.target.value)}
                          onBlur={commitFurnitureDims}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitFurnitureDims();
                          }}
                        />
                        <span className="input-unit-tag">{unit}</span>
                      </div>
                    </div>
                  </div>

                  <div className="field-group">
                    <span className="field-label">方向与旋转</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        id="btn-rotate-90"
                        type="button"
                        className="btn btn-soft"
                        style={{ flex: 1 }}
                        onClick={() => onRotate90(selectedFurniture.id)}
                      >
                        <RotateCw size={15} />
                        <span>旋转 90°</span>
                      </button>
                      <div className="input-with-unit" style={{ width: 96 }}>
                        <input
                          id="inspector-furn-angle"
                          className="input"
                          inputMode="numeric"
                          value={angleInput}
                          onChange={(e) => setAngleInput(e.target.value)}
                          onBlur={commitAngle}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitAngle();
                          }}
                        />
                        <span className="input-unit-tag">°</span>
                      </div>
                    </div>
                    <div className="chip-row" style={{ marginTop: 4 }}>
                      {[0, 90, 180, 270].map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          className={`chip-btn mono ${normRot === deg ? 'active' : ''}`}
                          onClick={() =>
                            onUpdateFurniture(selectedFurniture.id, { rotation: deg })
                          }
                        >
                          {deg}°
                        </button>
                      ))}
                      {doc.walls.length > 0 && (
                        <button
                          id="btn-align-nearest-wall"
                          type="button"
                          className="chip-btn"
                          title="将家具旋转角度对齐到距离最近的墙体"
                          onClick={alignFurnitureToNearestWall}
                        >
                          对齐最近墙体
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="field-group">
                    <span className="field-label">摆放层级规则</span>
                    <div className="chip-row">
                      {(
                        [
                          ['solid', '常规实体'],
                          ['tuckable', '可塞桌下'],
                          ['floor', '地面铺垫'],
                        ] as Array<[CollisionLayer, string]>
                      ).map(([layerKey, label]) => (
                        <button
                          key={layerKey}
                          type="button"
                          className={`chip-btn ${
                            selectedFurniture.layer === layerKey ? 'active' : ''
                          }`}
                          onClick={() =>
                            onUpdateFurniture(selectedFurniture.id, { layer: layerKey })
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {selectedFurniture.layer === 'solid' && (
                      <label className="toggle-row" style={{ fontSize: 12.5 }}>
                        <span>允许椅子推入下方（桌/台面）</span>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedFurniture.allowsTuckUnder)}
                          onChange={(e) =>
                            onUpdateFurniture(selectedFurniture.id, {
                              allowsTuckUnder: e.target.checked,
                            })
                          }
                        />
                      </label>
                    )}

                    <label className="toggle-row" style={{ fontSize: 12.5 }}>
                      <span>允许重叠（忽略碰撞与挡门提示）</span>
                      <input
                        id="inspector-allow-overlap"
                        type="checkbox"
                        checked={selectedFurniture.allowOverlap}
                        onChange={(e) =>
                          onUpdateFurniture(selectedFurniture.id, {
                            allowOverlap: e.target.checked,
                          })
                        }
                      />
                    </label>
                  </div>

                  <div className="field-group">
                    <span className="field-label">方块配色</span>
                    <div className="swatch-row">
                      {FURNITURE_SWATCHES.map((sw) => (
                        <button
                          key={sw.id}
                          type="button"
                          className={`swatch-btn ${
                            selectedFurniture.color === sw.color ? 'active' : ''
                          }`}
                          style={{
                            background: sw.color,
                            borderColor:
                              selectedFurniture.color === sw.color
                                ? '#1F2421'
                                : sw.strokeColor,
                          }}
                          title={sw.label}
                          onClick={() =>
                            onUpdateFurniture(selectedFurniture.id, {
                              color: sw.color,
                              strokeColor: sw.strokeColor,
                            })
                          }
                        />
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <span className="field-label">实时四向净距</span>
                    {clearances.length > 0 ? (
                      <div className="clearance-grid">
                        {clearances.map((c) => (
                          <div
                            key={c.direction}
                            className={`clearance-cell ${
                              c.severity === 'tight'
                                ? 'tight'
                                : c.severity === 'narrow'
                                  ? 'narrow'
                                  : ''
                            }`}
                          >
                            <span className="clearance-dir">
                              {DIR_LABELS[c.direction]} ·{' '}
                              {c.targetKind === 'wall' ? '至墙面' : `至${c.targetLabel}`}
                            </span>
                            <span className="clearance-val">
                              {formatLength(c.distanceMm, unit)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        四边均已贴墙/贴齐或周围暂无参照物
                      </span>
                    )}
                  </div>

                  <div className="field-row-2" style={{ marginTop: 4 }}>
                    <button
                      id="btn-duplicate-item"
                      type="button"
                      className="btn"
                      onClick={() => onDuplicateFurniture(selectedFurniture.id)}
                    >
                      <Copy size={14} />
                      <span>复制</span>
                    </button>
                    <button
                      id="btn-delete-item"
                      type="button"
                      className="btn btn-danger-outline"
                      onClick={() => onDeleteFurniture(selectedFurniture.id)}
                    >
                      <Trash2 size={14} />
                      <span>删除</span>
                    </button>
                  </div>
                </>
              );
            })()}
          </>
        )}

        {selectedWall && (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="inspector-wall-length">
                墙体净长
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <div className="input-with-unit" style={{ flex: 1 }}>
                  <input
                    id="inspector-wall-length"
                    className="input"
                    inputMode="decimal"
                    value={wallLenInput}
                    onChange={(e) => setWallLenInput(e.target.value)}
                    onBlur={commitWallLen}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitWallLen();
                    }}
                  />
                  <span className="input-unit-tag">{unit}</span>
                </div>
                <button type="button" className="btn btn-soft" onClick={commitWallLen}>
                  应用
                </button>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="inspector-wall-angle">
                墙体角度（绕起点旋转）
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm mono"
                  title="逆时针 -1°"
                  onClick={() => {
                    const curr = Number(wallAngleInput) || 0;
                    onUpdateWallAngle(selectedWall.id, normalizeAngle(curr - 1));
                  }}
                >
                  −1°
                </button>
                <div className="input-with-unit" style={{ flex: 1 }}>
                  <input
                    id="inspector-wall-angle"
                    className="input"
                    inputMode="decimal"
                    value={wallAngleInput}
                    onChange={(e) => setWallAngleInput(e.target.value)}
                    onBlur={commitWallAngle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitWallAngle();
                    }}
                  />
                  <span className="input-unit-tag">°</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm mono"
                  title="顺时针 +1°"
                  onClick={() => {
                    const curr = Number(wallAngleInput) || 0;
                    onUpdateWallAngle(selectedWall.id, normalizeAngle(curr + 1));
                  }}
                >
                  +1°
                </button>
                <button type="button" className="btn btn-soft" onClick={commitWallAngle}>
                  应用
                </button>
              </div>
            </div>

            <div className="card-box">
              <div className="section-label">坐标与角度</div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                起点 ({formatLength(selectedWall.a.x, unit, false)},{' '}
                {formatLength(selectedWall.a.y, unit, false)})
                <br />
                终点 ({formatLength(selectedWall.b.x, unit, false)},{' '}
                {formatLength(selectedWall.b.y, unit, false)})
                <br />
                当前角度 {wallAngleInput}°
              </div>
            </div>

            <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)' }}>
              提示：在画布中直接拖拽选中墙体两端的白色圆点，即可调整连接位置并自动吸附闭合。
            </p>

            <button
              id="btn-delete-wall"
              type="button"
              className="btn btn-danger-outline"
              onClick={() => onDeleteWall(selectedWall.id)}
            >
              <Trash2 size={14} />
              <span>删除此墙体及附属门窗</span>
            </button>
          </>
        )}

        {selectedOpening && (
          <>
            <div className="field-group">
              <span className="field-label">门窗类型</span>
              <div className="chip-row">
                {(
                  [
                    ['swing-door', '平开门'],
                    ['sliding-door', '推拉门'],
                    ['window', '窗户'],
                  ] as Array<[OpeningType, string]>
                ).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    className={`chip-btn ${selectedOpening.type === t ? 'active' : ''}`}
                    onClick={() => onUpdateOpening(selectedOpening.id, { type: t })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="inspector-opening-width">
                门洞 / 窗宽
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <div className="input-with-unit" style={{ flex: 1 }}>
                  <input
                    id="inspector-opening-width"
                    className="input"
                    inputMode="decimal"
                    value={opWidthInput}
                    onChange={(e) => setOpWidthInput(e.target.value)}
                    onBlur={commitOpeningWidth}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitOpeningWidth();
                    }}
                  />
                  <span className="input-unit-tag">{unit}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={commitOpeningWidth}
                >
                  应用
                </button>
              </div>
            </div>

            {(() => {
              const wall = doc.walls.find((w) => w.id === selectedOpening.wallId);
              const wallLen = wall
                ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)
                : 3000;
              const maxOffset = Math.max(0, Math.round(wallLen - selectedOpening.width));
              const remainOtherSide = Math.max(0, maxOffset - selectedOpening.offset);
              return (
                <div className="field-group">
                  <div className="section-label">
                    <label htmlFor="inspector-opening-offset">沿墙位置偏移</label>
                    <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      距另一端 {formatLength(remainOtherSide, unit)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <div className="input-with-unit" style={{ flex: 1 }}>
                      <input
                        id="inspector-opening-offset"
                        className="input"
                        inputMode="decimal"
                        value={opOffsetInput}
                        onChange={(e) => setOpOffsetInput(e.target.value)}
                        onBlur={() => commitOpeningOffset(maxOffset)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitOpeningOffset(maxOffset);
                        }}
                      />
                      <span className="input-unit-tag">{unit}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={() => commitOpeningOffset(maxOffset)}
                    >
                      应用
                    </button>
                  </div>
                  <input
                    type="range"
                    className="range-slider"
                    min={0}
                    max={maxOffset}
                    value={Math.min(selectedOpening.offset, maxOffset)}
                    onChange={(e) =>
                      onUpdateOpening(selectedOpening.id, {
                        offset: Number(e.target.value),
                      })
                    }
                  />
                </div>
              );
            })()}

            {selectedOpening.type === 'swing-door' && (
              <div className="field-row-2">
                <button
                  id="btn-flip-door-side"
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateOpening(selectedOpening.id, {
                      swingSide: selectedOpening.swingSide === 1 ? -1 : 1,
                    })
                  }
                >
                  <FlipVertical2 size={14} />
                  <span>翻转内外开</span>
                </button>
                <button
                  id="btn-flip-door-hinge"
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateOpening(selectedOpening.id, {
                      hinge: selectedOpening.hinge === 'start' ? 'end' : 'start',
                    })
                  }
                >
                  <FlipHorizontal2 size={14} />
                  <span>翻转左右开</span>
                </button>
              </div>
            )}

            <button
              id="btn-delete-opening"
              type="button"
              className="btn btn-danger-outline"
              onClick={() => onDeleteOpening(selectedOpening.id)}
            >
              <Trash2 size={14} />
              <span>删除此门窗</span>
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
