import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { azimuthToDirectionName } from '../geometry/orientation';
import { normalizeAngle } from '../geometry/units';

interface CompassDialSliderProps {
  valueDeg: number;
  label: string;
  onChange: (nextDeg: number, live?: boolean) => void;
  onCommit?: () => void;
}

const PX_PER_DEG = 2.8;

const CARDINAL_BADGES: Record<number, { text: string; color: string }> = {
  0: { text: '北', color: '#C9403A' },
  90: { text: '东', color: '#C9403A' },
  180: { text: '南', color: '#C9403A' },
  270: { text: '西', color: '#C9403A' },
};

function cleanDeg(deg: number): number {
  const r = Math.round(normalizeAngle(deg) * 10) / 10;
  return r >= 360 ? 0 : r;
}

export function CompassDialSlider({
  valueDeg,
  label,
  onChange,
  onCommit,
}: CompassDialSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(248);
  const [inputText, setInputText] = useState(() => String(cleanDeg(valueDeg)));
  const [isEditing, setIsEditing] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startDeg: number;
  } | null>(null);

  const latestRef = useRef({ valueDeg, onChange, onCommit });
  latestRef.current = { valueDeg, onChange, onCommit };

  useEffect(() => {
    if (!isEditing) {
      setInputText(String(cleanDeg(valueDeg)));
    }
  }, [isEditing, valueDeg]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const updateW = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setTrackWidth(w);
    };
    updateW();
    const ro = new ResizeObserver(updateW);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Non-passive wheel support so spinning dial doesn't scroll parent panel
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 5 : 1;
      const dir = e.deltaY > 0 || e.deltaX > 0 ? 1 : -1;
      const next = cleanDeg(latestRef.current.valueDeg + dir * step);
      latestRef.current.onChange(next, false);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startDeg: valueDeg,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    let next = normalizeAngle(d.startDeg - dx / PX_PER_DEG);
    if (!e.shiftKey) {
      const nearest45 = Math.round(next / 45) * 45;
      if (Math.abs(next - nearest45) <= 1.5) {
        next = normalizeAngle(nearest45);
      }
    }
    onChange(cleanDeg(next), true);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onCommit?.();
  };

  const commitInput = () => {
    setIsEditing(false);
    const val = Number(inputText.trim());
    if (!inputText.trim() || !Number.isFinite(val)) {
      setInputText(String(cleanDeg(valueDeg)));
      return;
    }
    onChange(cleanDeg(val), false);
  };

  const center = trackWidth / 2;
  const spanDeg = Math.ceil(trackWidth / (2 * PX_PER_DEG)) + 6;
  const startTick = Math.floor((valueDeg - spanDeg) / 2) * 2;
  const endTick = Math.ceil((valueDeg + spanDeg) / 2) * 2;

  const ticks: number[] = [];
  for (let t = startTick; t <= endTick; t += 2) {
    ticks.push(t);
  }

  const displayVal = cleanDeg(valueDeg);

  return (
    <div className="compass-dial-box">
      <div className="compass-dial-header">
        <span className="field-label">{label}</span>
        <span className="compass-dial-readout mono">
          {azimuthToDirectionName(displayVal)} {displayVal}°
        </span>
      </div>

      <div
        ref={trackRef}
        className="compass-dial-track"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="左右拖动或滚轮滑动旋转罗盘刻度（按住 Shift 取消 45° 吸附）"
      >
        <svg width={trackWidth} height={54} style={{ display: 'block', pointerEvents: 'none' }}>
          {ticks.map((rawDeg) => {
            const x = center + (rawDeg - valueDeg) * PX_PER_DEG;
            const norm = ((rawDeg % 360) + 360) % 360;
            const isMajor30 = norm % 30 === 0;
            const isMed10 = norm % 10 === 0;
            const cardinal = CARDINAL_BADGES[norm];
            const tickTop = cardinal ? 26 : isMajor30 ? 30 : isMed10 ? 36 : 41;
            const tickBottom = 50;

            return (
              <g key={rawDeg}>
                <line
                  x1={x}
                  y1={tickTop}
                  x2={x}
                  y2={tickBottom}
                  stroke={cardinal ? cardinal.color : isMajor30 ? '#1F2421' : '#8A928D'}
                  strokeWidth={cardinal ? 1.8 : isMajor30 ? 1.4 : 1}
                  strokeOpacity={cardinal ? 0.95 : isMajor30 ? 0.85 : 0.6}
                />
                {cardinal ? (
                  <text
                    x={x}
                    y={15}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={cardinal.color}
                    fontSize={12}
                    fontWeight={700}
                  >
                    {cardinal.text} {norm}°
                  </text>
                ) : isMajor30 ? (
                  <text
                    x={x}
                    y={17}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#5C6460"
                    fontSize={10.5}
                    fontFamily="var(--font-mono)"
                    fontWeight={600}
                  >
                    {norm}°
                  </text>
                ) : null}
              </g>
            );
          })}

          {/* Fixed center crimson needle */}
          <line
            x1={center}
            y1={2}
            x2={center}
            y2={53}
            stroke="#C9403A"
            strokeWidth={2}
          />
          <polygon
            points={`${center - 5},2 ${center + 5},2 ${center},8`}
            fill="#C9403A"
          />
        </svg>
      </div>

      <div className="compass-dial-controls">
        <button
          type="button"
          className="btn btn-sm mono"
          onClick={() => onChange(cleanDeg(valueDeg - 1), false)}
          title="逆时针 -1°"
        >
          −1°
        </button>
        <div className="input-with-unit" style={{ flex: 1 }}>
          <input
            className="input"
            style={{ height: 30, fontSize: 12.5 }}
            inputMode="decimal"
            value={inputText}
            onFocus={() => setIsEditing(true)}
            onChange={(e) => setInputText(e.target.value)}
            onBlur={commitInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitInput();
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
          />
          <span className="input-unit-tag">°</span>
        </div>
        <button
          type="button"
          className="btn btn-sm mono"
          onClick={() => onChange(cleanDeg(valueDeg + 1), false)}
          title="顺时针 +1°"
        >
          +1°
        </button>
      </div>
    </div>
  );
}
