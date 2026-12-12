import { useState, type ChangeEvent } from 'react';
import {
  Armchair,
  Eye,
  EyeOff,
  ImagePlus,
  Lock,
  Move,
  Plus,
  RotateCw,
  Ruler,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  FURNITURE_PRESETS,
  FURNITURE_SWATCHES,
  type FurniturePreset,
} from '../data/presets';
import {
  formatLength,
  formatNumberForInput,
  parseLengthInput,
} from '../geometry/units';
import { compressImageIfNeeded } from '../services/storage';
import type {
  CollisionLayer,
  FurnitureCategory,
  ToolMode,
  UnderlayConfig,
  Unit,
} from '../types/floorplan';

export type SidebarTab = 'furniture' | 'underlay';

interface LeftSidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  unit: Unit;
  onAddPreset: (preset: FurniturePreset) => void;
  onAddCustom: (params: {
    name: string;
    width: number;
    depth: number;
    layer: CollisionLayer;
    allowsTuckUnder: boolean;
    swatchIndex: number;
  }) => void;
  underlay: UnderlayConfig | null;
  onUploadUnderlay: (
    dataUrl: string,
    naturalWidth: number,
    naturalHeight: number,
  ) => Promise<void>;
  onUpdateUnderlay: (patch: Partial<UnderlayConfig>) => void;
  onRemoveUnderlay: () => void;
  onStartCalibrate: () => void;
  toolMode: ToolMode;
  underlayMoveMode: boolean;
  onToggleUnderlayMoveMode: () => void;
  onOpenAiModal: () => void;
}

export function LeftSidebar({
  open,
  onCloseMobile,
  activeTab,
  onTabChange,
  unit,
  onAddPreset,
  onAddCustom,
  underlay,
  onUploadUnderlay,
  onUpdateUnderlay,
  onRemoveUnderlay,
  onStartCalibrate,
  toolMode,
  underlayMoveMode,
  onToggleUnderlayMoveMode,
  onOpenAiModal,
}: LeftSidebarProps) {
  const [catFilter, setCatFilter] = useState<'all' | Exclude<FurnitureCategory, 'custom'>>(
    'all',
  );
  const [customExpanded, setCustomExpanded] = useState(false);
  const [customName, setCustomName] = useState('定制柜');
  const [customWidthRaw, setCustomWidthRaw] = useState(() =>
    formatNumberForInput(1200, unit),
  );
  const [customDepthRaw, setCustomDepthRaw] = useState(() =>
    formatNumberForInput(500, unit),
  );
  const [customLayer, setCustomLayer] = useState<CollisionLayer>('solid');
  const [customTuckUnder, setCustomTuckUnder] = useState(false);
  const [customSwatch, setCustomSwatch] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const filteredPresets =
    catFilter === 'all'
      ? FURNITURE_PRESETS
      : FURNITURE_PRESETS.filter((p) => p.category === catFilter);

  const handleOpenCustom = () => {
    setCustomExpanded((prev) => {
      if (!prev) {
        setCustomWidthRaw(formatNumberForInput(1200, unit));
        setCustomDepthRaw(formatNumberForInput(500, unit));
      }
      return !prev;
    });
  };

  const handleCreateCustom = () => {
    const wMm = parseLengthInput(customWidthRaw, unit);
    const dMm = parseLengthInput(customDepthRaw, unit);
    if (!wMm || !dMm) return;
    onAddCustom({
      name: customName.trim() || '自定义方块',
      width: wMm,
      depth: dMm,
      layer: customLayer,
      allowsTuckUnder: customLayer === 'solid' && customTuckUnder,
      swatchIndex: customSwatch,
    });
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      const result = await compressImageIfNeeded(file, 2560);
      await onUploadUnderlay(
        result.dataUrl,
        result.naturalWidth,
        result.naturalHeight,
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '底图上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <aside className={`sidebar-left ${open ? 'open' : ''}`}>
      <div className="panel-header" style={{ paddingBottom: 8 }}>
        <h2 className="panel-title">素材与底图</h2>
        <button
          type="button"
          className="btn btn-icon btn-sm panel-close-mobile"
          onClick={onCloseMobile}
          aria-label="关闭侧栏"
        >
          <X size={16} />
        </button>
      </div>

      <div className="panel-tabs">
        <button
          id="tab-furniture"
          type="button"
          className={`panel-tab ${activeTab === 'furniture' ? 'active' : ''}`}
          onClick={() => onTabChange('furniture')}
        >
          <Armchair size={15} />
          <span>家具库</span>
        </button>
        <button
          id="tab-underlay"
          type="button"
          className={`panel-tab ${activeTab === 'underlay' ? 'active' : ''}`}
          onClick={() => onTabChange('underlay')}
        >
          <ImagePlus size={15} />
          <span>底图与识图</span>
        </button>
      </div>

      <div className="panel-scroll">
        {activeTab === 'furniture' ? (
          <>
            <button
              id="btn-toggle-custom-creator"
              type="button"
              className="btn btn-soft"
              style={{ width: '100%', justifyContent: 'space-between' }}
              onClick={handleOpenCustom}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Plus size={15} />
                自定义尺寸方块
              </span>
              <span style={{ fontSize: 11, opacity: 0.8 }}>
                {customExpanded ? '收起' : '展开'}
              </span>
            </button>

            {customExpanded && (
              <div className="card-box">
                <div className="field-group">
                  <label className="field-label" htmlFor="custom-furn-name">
                    名称标签
                  </label>
                  <input
                    id="custom-furn-name"
                    className="input"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="例如：扫地机基站、鱼缸、厨面"
                  />
                </div>

                <div className="field-row-2">
                  <div className="field-group">
                    <label className="field-label" htmlFor="custom-furn-width">
                      宽度
                    </label>
                    <div className="input-with-unit">
                      <input
                        id="custom-furn-width"
                        className="input"
                        inputMode="decimal"
                        value={customWidthRaw}
                        onChange={(e) => setCustomWidthRaw(e.target.value)}
                      />
                      <span className="input-unit-tag">{unit}</span>
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="custom-furn-depth">
                      进深
                    </label>
                    <div className="input-with-unit">
                      <input
                        id="custom-furn-depth"
                        className="input"
                        inputMode="decimal"
                        value={customDepthRaw}
                        onChange={(e) => setCustomDepthRaw(e.target.value)}
                      />
                      <span className="input-unit-tag">{unit}</span>
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <span className="field-label">摆放层级</span>
                  <div className="chip-row">
                    {(
                      [
                        ['solid', '常规实体'],
                        ['tuckable', '可塞桌下'],
                        ['floor', '地面垫底'],
                      ] as Array<[CollisionLayer, string]>
                    ).map(([layerKey, label]) => (
                      <button
                        key={layerKey}
                        type="button"
                        className={`chip-btn ${customLayer === layerKey ? 'active' : ''}`}
                        onClick={() => setCustomLayer(layerKey)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {customLayer === 'solid' && (
                  <label className="toggle-row" style={{ fontSize: 12, padding: '2px 0' }}>
                    <span>允许椅子推入下方（如桌/台面）</span>
                    <input
                      type="checkbox"
                      checked={customTuckUnder}
                      onChange={(e) => setCustomTuckUnder(e.target.checked)}
                    />
                  </label>
                )}

                <div className="swatch-row">
                  {FURNITURE_SWATCHES.map((sw, idx) => (
                    <button
                      key={sw.id}
                      type="button"
                      className={`swatch-btn ${customSwatch === idx ? 'active' : ''}`}
                      style={{ background: sw.color, borderColor: customSwatch === idx ? '#1F2421' : sw.strokeColor }}
                      title={sw.label}
                      onClick={() => setCustomSwatch(idx)}
                    />
                  ))}
                </div>

                <button
                  id="btn-add-custom"
                  type="button"
                  className="btn btn-primary"
                  onClick={handleCreateCustom}
                >
                  <Plus size={15} />
                  添加到画布中心
                </button>
              </div>
            )}

            <div className="category-pills">
              {(
                ['all', 'bedroom', 'living', 'kitchen', 'floor'] as const
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`cat-pill ${catFilter === cat ? 'active' : ''}`}
                  onClick={() => setCatFilter(cat)}
                >
                  {cat === 'all' ? '全部' : CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>

            <div className="preset-grid">
              {filteredPresets.map((preset) => {
                const sw = FURNITURE_SWATCHES[preset.swatchIndex] ?? FURNITURE_SWATCHES[0];
                const wText = formatLength(preset.width, unit, false);
                const dText = formatLength(preset.depth, unit, false);
                return (
                  <button
                    key={preset.id}
                    id={`preset-${preset.id}`}
                    type="button"
                    className="preset-card"
                    onClick={() => onAddPreset(preset)}
                    title={`点击添加 ${preset.name}`}
                  >
                    <div className="preset-card-top">
                      <span
                        className="preset-swatch"
                        style={{ background: sw.color, borderColor: sw.strokeColor }}
                      />
                      <span className="preset-name">{preset.name}</span>
                    </div>
                    <span className="preset-dim">
                      {wText} × {dText} {unit}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="card-box-white">
              <div className="section-label">
                <span>1. 户型底图与比例尺</span>
              </div>

              <label
                htmlFor="underlay-file-input"
                className="btn btn-primary"
                style={{ cursor: 'pointer' }}
              >
                <ImagePlus size={15} />
                <span>{uploading ? '处理图片中…' : underlay ? '更换平面底图' : '上传平面底图'}</span>
              </label>
              <input
                id="underlay-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/*"
                style={{ display: 'none' }}
                onChange={handleFileChange}
              />

              {uploadError && (
                <div className="status-banner danger">{uploadError}</div>
              )}

              {underlay ? (
                <>
                  <div
                    className={`status-banner ${underlay.calibrated ? 'ok' : 'warn'}`}
                  >
                    <span style={{ fontWeight: 600 }}>
                      {underlay.calibrated
                        ? '已标定真实比例尺'
                        : '尚未标定比例尺'}
                    </span>
                    <span style={{ fontSize: 11.5 }}>
                      {underlay.calibrated
                        ? `当前换算：1 像素 ≈ ${underlay.mmPerPixel.toFixed(2)} mm`
                        : '点击下方按钮在底图上点选一条已知墙长，即可精准锁定比例。'}
                    </span>
                  </div>

                  <button
                    id="btn-calibrate-scale"
                    type="button"
                    className={`btn ${
                      toolMode === 'calibrate-scale' ? 'btn-primary' : 'btn-soft'
                    }`}
                    onClick={onStartCalibrate}
                  >
                    <Ruler size={15} />
                    <span>
                      {toolMode === 'calibrate-scale'
                        ? '正在标定（请点击底图两端）'
                        : '两点定比例尺'}
                    </span>
                  </button>

                  <div className="field-group">
                    <div className="section-label">
                      <span>底图透明度</span>
                      <span className="mono">{Math.round(underlay.opacity * 100)}%</span>
                    </div>
                    <input
                      id="underlay-opacity-slider"
                      type="range"
                      className="range-slider"
                      min={10}
                      max={100}
                      value={Math.round(underlay.opacity * 100)}
                      onChange={(e) =>
                        onUpdateUnderlay({ opacity: Number(e.target.value) / 100 })
                      }
                    />
                  </div>

                  <div className="field-group">
                    <div className="section-label">
                      <span>旋转矫正</span>
                      <span className="mono">{Math.round(underlay.rotation)}°</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="range"
                        className="range-slider"
                        min={0}
                        max={359}
                        value={Math.round(underlay.rotation)}
                        onChange={(e) =>
                          onUpdateUnderlay({ rotation: Number(e.target.value) })
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          onUpdateUnderlay({ rotation: (underlay.rotation + 90) % 360 })
                        }
                        title="顺时针旋转 90°"
                      >
                        <RotateCw size={13} />
                        90°
                      </button>
                    </div>
                  </div>

                  <div className="field-row-2">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onUpdateUnderlay({ visible: !underlay.visible })}
                    >
                      {underlay.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                      <span>{underlay.visible ? '隐藏底图' : '显示底图'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onUpdateUnderlay({ locked: !underlay.locked })}
                    >
                      {underlay.locked ? <Lock size={14} /> : <Unlock size={14} />}
                      <span>{underlay.locked ? '已锁定' : '未锁定'}</span>
                    </button>
                  </div>

                  {!underlay.locked && underlay.visible && (
                    <button
                      type="button"
                      className={`btn btn-sm ${underlayMoveMode ? 'btn-soft' : ''}`}
                      onClick={onToggleUnderlayMoveMode}
                    >
                      <Move size={14} />
                      <span>
                        {underlayMoveMode ? '完成移动底图' : '拖拽对齐底图位置'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    onClick={onRemoveUnderlay}
                  >
                    <Trash2 size={14} />
                    <span>移除底图</span>
                  </button>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)' }}>
                  支持上传户型彩图、开发商图纸或手机拍摄草图（JPG/PNG/WebP）。上传后可两点标定真实比例尺，直接沿底图描出墙体线框。
                </p>
              )}
            </div>

            <div className="card-box-white">
              <div className="section-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                  2. AI 自动识图（V2 预留接口）
                </span>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)' }}>
                已定义标准化 <span className="mono">FloorPlanRecognizer</span> 协议。支持导入外部视觉大模型生成的户型 JSON，或先试跑模拟识图查看一键生成并微调效果。
              </p>
              <button
                id="btn-open-ai-modal"
                type="button"
                className="btn btn-soft"
                onClick={onOpenAiModal}
              >
                <Sparkles size={14} />
                <span>导入识图 JSON / 试跑模拟识图</span>
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
