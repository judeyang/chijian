import { getDoorSwingGeometry, getFurnitureCorners } from '../geometry/obb';
import {
  azimuthToCanvasRad,
  BAGUA_CELLS,
  computeBaguaGridSize,
  computeHouseCenter,
  getBaguaRotationDeg,
  getPageEdgeAzimuths,
  getRotatedSquareCorners,
} from '../geometry/orientation';
import { getPolygonCentroid, polygonAreaMm2 } from '../geometry/rooms';
import { degToRad, formatArea, formatLength, normalizeAngle } from '../geometry/units';
import type { ExportMode, FloorPlanDocument, FurnitureItem, Point } from '../types/floorplan';

interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function computeWorldBounds(doc: FloorPlanDocument, extraPoints: Point[] = []): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (p: Point) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };

  for (const w of doc.walls) {
    include(w.a);
    include(w.b);
  }

  for (const f of doc.furniture) {
    for (const c of getFurnitureCorners(f, 0)) {
      include(c);
    }
  }

  for (const ep of extraPoints) {
    include(ep);
  }

  if (doc.underlay && doc.underlay.visible) {
    const u = doc.underlay;
    const uw = u.naturalWidth * u.mmPerPixel;
    const uh = u.naturalHeight * u.mmPerPixel;
    const cx = u.x + uw / 2;
    const cy = u.y + uh / 2;
    const r = Math.hypot(uw / 2, uh / 2);
    include({ x: cx - r, y: cy - r });
    include({ x: cx + r, y: cy + r });
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 4000, maxY: 3000 };
  }

  return { minX, minY, maxX, maxY };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

interface SummaryRow {
  name: string;
  sizeText: string;
  count: number;
  note: string;
}

function buildFurnitureSummary(doc: FloorPlanDocument): SummaryRow[] {
  const map = new Map<string, SummaryRow>();
  for (const f of doc.furniture) {
    const wText = formatLength(f.width, doc.unit, false);
    const dText = formatLength(f.depth, doc.unit, false);
    const sizeText = `${wText} × ${dText} ${doc.unit}`;
    const note =
      f.layer === 'floor'
        ? '地面层'
        : f.layer === 'tuckable'
          ? '可塞入桌下'
          : f.allowsTuckUnder
            ? '可容纳入座/内嵌'
            : '常规实体';
    const key = `${f.name}|${sizeText}|${note}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { name: f.name, sizeText, count: 1, note });
    }
  }
  return Array.from(map.values());
}

export async function exportFloorPlanToPng(
  doc: FloorPlanDocument,
  underlayImg: HTMLImageElement | null,
  rooms: Point[][],
  mode: ExportMode = 'plain',
): Promise<void> {
  const canvasWidth = 2000;
  const headerHeight = 132;
  const sideMargin = 64;
  const summaryRows = buildFurnitureSummary(doc);
  const cols = 2;
  const rowsPerCol = Math.ceil(summaryRows.length / cols);
  const tableRowH = 44;
  const footerHeight =
    summaryRows.length === 0 ? 72 : 124 + Math.max(1, rowsPerCol) * tableRowH;

  const showOri = mode === 'orientation' || mode === 'bagua';
  const topAzimuthDeg = doc.orientation?.topAzimuthDeg ?? 0;
  const centerInfo = computeHouseCenter(doc, rooms);
  const baguaRotDeg = getBaguaRotationDeg(topAzimuthDeg);
  const baguaGridSize =
    mode === 'bagua'
      ? computeBaguaGridSize(doc, centerInfo.center, baguaRotDeg)
      : 0;
  const extraBoundsPts =
    mode === 'bagua'
      ? getRotatedSquareCorners(centerInfo.center, baguaGridSize, baguaRotDeg)
      : [];

  const bounds = computeWorldBounds(doc, extraBoundsPts);
  const worldPad = showOri ? 920 : 560;
  const worldW = Math.max(1000, bounds.maxX - bounds.minX + worldPad * 2);
  const worldH = Math.max(800, bounds.maxY - bounds.minY + worldPad * 2);

  const drawAreaW = canvasWidth - sideMargin * 2;
  const rawDrawH = Math.round((drawAreaW * worldH) / worldW);
  const drawAreaH = Math.max(showOri ? 920 : 760, Math.min(1480, rawDrawH));

  const scale = Math.min(drawAreaW / worldW, drawAreaH / worldH);
  const actualPlanW = worldW * scale;
  const actualPlanH = worldH * scale;
  const offsetX = sideMargin + (drawAreaW - actualPlanW) / 2 - (bounds.minX - worldPad) * scale;
  const offsetY =
    headerHeight + (drawAreaH - actualPlanH) / 2 - (bounds.minY - worldPad) * scale;

  const toCanvas = (p: Point): Point => ({
    x: p.x * scale + offsetX,
    y: p.y * scale + offsetY,
  });

  const canvasHeight = headerHeight + drawAreaH + footerHeight;
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持 Canvas 导出');
  }

  // 1. Crisp background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // 2. Top Blueprint Header
  ctx.fillStyle = '#FAF9F6';
  ctx.fillRect(0, 0, canvasWidth, headerHeight);
  ctx.strokeStyle = '#E5E2DA';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, headerHeight);
  ctx.lineTo(canvasWidth, headerHeight);
  ctx.stroke();

  ctx.fillStyle = '#1F2421';
  ctx.font = '700 36px "Noto Sans SC", "Plus Jakarta Sans", sans-serif';
  ctx.textBaseline = 'top';
  const headerTitle =
    mode === 'bagua'
      ? '尺间 · 户型九宫八卦方位图'
      : mode === 'orientation'
        ? '尺间 · 户型方向示意图'
        : '尺间 · 室内平面布局图';
  ctx.fillText(headerTitle, sideMargin, 28);

  const totalArea = rooms.reduce((sum, r) => sum + polygonAreaMm2(r), 0);
  const summarySubtitle = [
    rooms.length > 0 ? `封闭空间 ${rooms.length} 个 · 面积 ${formatArea(totalArea)}` : '开放平面草图',
    `墙体 ${doc.walls.length} 段`,
    `家具 ${doc.furniture.length} 件`,
    `单位 ${doc.unit}`,
  ].join('   |   ');

  ctx.fillStyle = '#5C6460';
  ctx.font = '500 20px "Noto Sans SC", sans-serif';
  ctx.fillText(summarySubtitle, sideMargin, 80);

  // Right side: date & graphic scale bar (1000mm = 1m)
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#5C6460';
  ctx.font = '500 20px "JetBrains Mono", monospace';
  ctx.fillText(`导出日期 ${dateStr}`, canvasWidth - sideMargin, 30);

  const scaleBarMm = 1000;
  const scaleBarPx = Math.max(60, Math.min(280, scaleBarMm * scale));
  const barRight = canvasWidth - sideMargin;
  const barLeft = barRight - scaleBarPx;
  const barY = 92;

  ctx.strokeStyle = '#1F2421';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(barLeft, barY - 8);
  ctx.lineTo(barLeft, barY);
  ctx.lineTo(barRight, barY);
  ctx.lineTo(barRight, barY - 8);
  ctx.stroke();

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1F2421';
  ctx.font = '600 18px "JetBrains Mono", "Noto Sans SC", sans-serif';
  ctx.fillText(`比例尺 ${formatLength(scaleBarMm, doc.unit)}`, barRight, 62);
  ctx.textAlign = 'left';

  // 3. Plan Drawing Viewport Frame
  ctx.save();
  drawRoundedRect(ctx, sideMargin, headerHeight + 16, drawAreaW, drawAreaH - 32, 12);
  ctx.fillStyle = '#FCFBF8';
  ctx.fill();
  ctx.strokeStyle = '#E5E2DA';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.clip();

  // 3a. Underlay image if visible
  if (doc.underlay && doc.underlay.visible && underlayImg) {
    const u = doc.underlay;
    const uw = u.naturalWidth * u.mmPerPixel * scale;
    const uh = u.naturalHeight * u.mmPerPixel * scale;
    const topLeft = toCanvas({ x: u.x, y: u.y });
    const cx = topLeft.x + uw / 2;
    const cy = topLeft.y + uh / 2;

    ctx.save();
    ctx.globalAlpha = u.opacity;
    ctx.translate(cx, cy);
    ctx.rotate(degToRad(u.rotation));
    ctx.drawImage(underlayImg, -uw / 2, -uh / 2, uw, uh);
    ctx.restore();
  }

  // 3b. Closed room fills
  for (const room of rooms) {
    if (room.length < 3) continue;
    ctx.beginPath();
    const p0 = toCanvas(room[0]);
    ctx.moveTo(p0.x, p0.y);
    for (let i = 1; i < room.length; i++) {
      const pi = toCanvas(room[i]);
      ctx.lineTo(pi.x, pi.y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fill();

    const centroid = toCanvas(getPolygonCentroid(room));
    const areaText = formatArea(polygonAreaMm2(room));
    ctx.fillStyle = 'rgba(92, 100, 96, 0.55)';
    ctx.font = '600 22px "JetBrains Mono", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(areaText, centroid.x, centroid.y);
  }

  // 3c. Furniture sorted floor -> solid -> tuckable
  const layerOrder: Record<FurnitureItem['layer'], number> = {
    floor: 0,
    solid: 1,
    tuckable: 2,
  };
  const sortedFurniture = [...doc.furniture].sort(
    (a, b) => layerOrder[a.layer] - layerOrder[b.layer],
  );

  for (const item of sortedFurniture) {
    const center = toCanvas({ x: item.x, y: item.y });
    const wPx = item.width * scale;
    const dPx = item.depth * scale;

    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(degToRad(item.rotation));

    ctx.fillStyle = item.color;
    ctx.strokeStyle = item.strokeColor;
    ctx.lineWidth = item.layer === 'floor' ? 2 : 2.5;
    if (item.layer === 'floor') {
      ctx.setLineDash([8, 6]);
    }

    drawRoundedRect(ctx, -wPx / 2, -dPx / 2, wPx, dPx, Math.min(8, wPx * 0.08, dPx * 0.08));
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // Upright text orientation
    const normRot = normalizeAngle(item.rotation);
    if (normRot > 90 && normRot <= 270) {
      ctx.rotate(Math.PI);
    }

    const maxTextW = Math.max(24, wPx - 12);
    const nameSize = Math.max(11, Math.min(20, Math.min(wPx / 5.5, dPx / 3.2)));
    const dimSize = Math.max(10, Math.min(15, nameSize * 0.8));

    ctx.fillStyle = '#1F2421';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(nameSize)}px "Noto Sans SC", sans-serif`;

    const dimLabel = `${formatLength(item.width, doc.unit, false)}×${formatLength(
      item.depth,
      doc.unit,
      false,
    )}`;

    if (dPx >= 40) {
      ctx.fillText(item.name, 0, -dimSize * 0.65, maxTextW);
      ctx.fillStyle = '#5C6460';
      ctx.font = `500 ${Math.round(dimSize)}px "JetBrains Mono", sans-serif`;
      ctx.fillText(dimLabel, 0, nameSize * 0.65, maxTextW);
    } else {
      ctx.fillText(item.name, 0, 0, maxTextW);
    }

    ctx.restore();
  }

  // 3d. Walls
  const wallStrokePx = Math.max(5, Math.min(10, 90 * scale));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1F2421';
  ctx.lineWidth = wallStrokePx;

  for (const wall of doc.walls) {
    const a = toCanvas(wall.a);
    const b = toCanvas(wall.b);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // 3e. Openings (doors & windows)
  const wallMap = new Map(doc.walls.map((w) => [w.id, w]));
  for (const op of doc.openings) {
    const wall = wallMap.get(op.wallId);
    if (!wall) continue;
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 20) continue;
    const tx = dx / len;
    const ty = dy / len;
    const sOff = Math.max(0, Math.min(op.offset, len));
    const eOff = Math.max(sOff, Math.min(op.offset + op.width, len));

    const pStart = toCanvas({ x: wall.a.x + tx * sOff, y: wall.a.y + ty * sOff });
    const pEnd = toCanvas({ x: wall.a.x + tx * eOff, y: wall.a.y + ty * eOff });

    // Clear wall gap
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = wallStrokePx + 4;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(pStart.x, pStart.y);
    ctx.lineTo(pEnd.x, pEnd.y);
    ctx.stroke();

    if (op.type === 'window') {
      ctx.strokeStyle = '#1D5B66';
      ctx.lineWidth = 3;
      const nx = -ty * 3;
      const ny = tx * 3;
      ctx.beginPath();
      ctx.moveTo(pStart.x + nx, pStart.y + ny);
      ctx.lineTo(pEnd.x + nx, pEnd.y + ny);
      ctx.moveTo(pStart.x - nx, pStart.y - ny);
      ctx.lineTo(pEnd.x - nx, pEnd.y - ny);
      ctx.stroke();
    } else if (op.type === 'sliding-door') {
      ctx.strokeStyle = '#1D5B66';
      ctx.lineWidth = 3.5;
      const midX = (pStart.x + pEnd.x) / 2;
      const midY = (pStart.y + pEnd.y) / 2;
      const nx = -ty * 3;
      const ny = tx * 3;
      ctx.beginPath();
      ctx.moveTo(pStart.x + nx, pStart.y + ny);
      ctx.lineTo(midX + nx, midY + ny);
      ctx.moveTo(midX - nx, midY - ny);
      ctx.lineTo(pEnd.x - nx, pEnd.y - ny);
      ctx.stroke();
    } else {
      const swing = getDoorSwingGeometry(wall, op);
      if (swing) {
        const hPt = toCanvas(swing.hingePoint);
        const lPt = toCanvas(swing.latchPoint);
        const oPt = toCanvas(swing.openTipPoint);
        const rPx = swing.width * scale;

        ctx.save();
        ctx.fillStyle = 'rgba(29, 91, 102, 0.08)';
        ctx.strokeStyle = '#1D5B66';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);

        const aStart = Math.atan2(lPt.y - hPt.y, lPt.x - hPt.x);
        const aEnd = Math.atan2(oPt.y - hPt.y, oPt.x - hPt.x);
        const cross =
          (lPt.x - hPt.x) * (oPt.y - hPt.y) - (lPt.y - hPt.y) * (oPt.x - hPt.x);
        const anticlockwise = cross < 0;

        ctx.beginPath();
        ctx.moveTo(hPt.x, hPt.y);
        ctx.arc(hPt.x, hPt.y, rPx, aStart, aEnd, anticlockwise);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        // Door leaf
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(hPt.x, hPt.y);
        ctx.lineTo(oPt.x, oPt.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 3f. Wall length labels
  ctx.font = '600 17px "JetBrains Mono", "Noto Sans SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const wall of doc.walls) {
    const lenMm = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    if (lenMm < 80) continue;
    const a = toCanvas(wall.a);
    const b = toCanvas(wall.b);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const pxLen = Math.hypot(dx, dy);
    if (pxLen < 35) continue;

    const label = formatLength(lenMm, doc.unit);
    const tw = ctx.measureText(label).width + 16;
    const th = 28;
    const outNx = dy / pxLen;
    const outNy = -dx / pxLen;
    const offsetDist = Math.abs(outNx) * (tw / 2 + 12) + Math.abs(outNy) * (th / 2 + 10);
    const lx = mx + outNx * offsetDist;
    const ly = my + outNy * offsetDist;

    drawRoundedRect(ctx, lx - tw / 2, ly - th / 2, tw, th, 6);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#D6D2C9';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#1F2421';
    ctx.fillText(label, lx, ly);
  }

  // 3g. Bagua 9-grid overlay & Orientation annotations
  if (mode === 'bagua' && baguaGridSize > 0) {
    const centerPx = toCanvas(centerInfo.center);
    const gridPx = baguaGridSize * scale;
    const halfPx = gridPx / 2;
    const cellPx = gridPx / 3;
    const rotRad = degToRad(baguaRotDeg);
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);

    ctx.save();
    ctx.translate(centerPx.x, centerPx.y);
    ctx.rotate(rotRad);
    for (const cell of BAGUA_CELLS) {
      const x0 = -halfPx + cell.col * cellPx;
      const y0 = -halfPx + cell.row * cellPx;
      ctx.fillStyle = cell.tint;
      ctx.fillRect(x0, y0, cellPx, cellPx);
      ctx.strokeStyle = 'rgba(31, 36, 33, 0.36)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, y0, cellPx, cellPx);
    }
    ctx.strokeStyle = 'rgba(31, 36, 33, 0.62)';
    ctx.lineWidth = 3;
    ctx.strokeRect(-halfPx, -halfPx, gridPx, gridPx);
    ctx.restore();

    const numSize = Math.max(18, Math.min(28, Math.round(cellPx * 0.11)));
    const guaSize = Math.max(24, Math.min(38, Math.round(cellPx * 0.16)));
    const dirSize = Math.max(14, Math.min(18, Math.round(cellPx * 0.08)));

    for (const cell of BAGUA_CELLS) {
      const lx = -halfPx + (cell.col + 0.5) * cellPx;
      const ly = -halfPx + (cell.row + 0.5) * cellPx;
      const wx = centerPx.x + lx * cosR - ly * sinR;
      const wy = centerPx.y + lx * sinR + ly * cosR;

      ctx.save();
      ctx.translate(wx, wy);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';

      ctx.font = `700 ${numSize}px "JetBrains Mono", "Noto Sans SC", sans-serif`;
      ctx.lineWidth = 5;
      ctx.strokeText(`${cell.num} · ${cell.element}`, 0, -guaSize * 0.78);
      ctx.fillStyle = cell.accent;
      ctx.fillText(`${cell.num} · ${cell.element}`, 0, -guaSize * 0.78);

      ctx.font = `700 ${guaSize}px "Noto Sans SC", sans-serif`;
      ctx.lineWidth = 6;
      ctx.strokeText(cell.gua, 0, guaSize * 0.14);
      ctx.fillStyle = cell.accent;
      ctx.fillText(cell.gua, 0, guaSize * 0.14);

      ctx.font = `600 ${dirSize}px "Noto Sans SC", sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeText(cell.dir, 0, guaSize * 0.98);
      ctx.fillStyle = '#3C423E';
      ctx.fillText(cell.dir, 0, guaSize * 0.98);
      ctx.restore();
    }
  }

  if (showOri) {
    const vpLeft = sideMargin;
    const vpTop = headerHeight + 16;
    const vpW = drawAreaW;
    const vpH = drawAreaH - 32;
    const vpCx = vpLeft + vpW / 2;
    const vpCy = vpTop + vpH / 2;
    const edges = getPageEdgeAzimuths(topAzimuthDeg);

    // 4 Page-edge azimuth pills
    const drawEdgePill = (x: number, y: number, line1: string, line2?: string) => {
      ctx.save();
      ctx.font = '600 18px "Noto Sans SC", "JetBrains Mono", sans-serif';
      const w1 = ctx.measureText(line1).width;
      const w2 = line2 ? ctx.measureText(line2).width : 0;
      const pw = Math.max(w1, w2) + 28;
      const ph = line2 ? 54 : 34;
      drawRoundedRect(ctx, x - pw / 2, y - ph / 2, pw, ph, 8);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.strokeStyle = '#D6D2C9';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#1F2421';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (line2) {
        ctx.fillText(line1, x, y - 11);
        ctx.fillStyle = '#1D5B66';
        ctx.fillText(line2, x, y + 12);
      } else {
        ctx.fillText(line1, x, y);
      }
      ctx.restore();
    };

    drawEdgePill(vpCx, vpTop + 28, `页面上方 ≈ ${edges.top.label}`);
    drawEdgePill(vpCx, vpTop + vpH - 28, `页面下方 ≈ ${edges.bottom.label}`);
    drawEdgePill(vpLeft + 88, vpCy, '页面左侧', `≈ ${edges.left.label}`);
    drawEdgePill(vpLeft + vpW - 88, vpCy, '页面右侧', `≈ ${edges.right.label}`);

    // 4 Cardinal Direction Arrows (N / E / S / W) positioned along viewport perimeter
    const cardinals = [
      { az: 0, label: '北' },
      { az: 90, label: '东' },
      { az: 180, label: '南' },
      { az: 270, label: '西' },
    ];
    const safeHalfW = vpW / 2 - 140;
    const safeHalfH = vpH / 2 - 95;
    for (const c of cardinals) {
      const rad = azimuthToCanvasRad(c.az, topAzimuthDeg);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const tMaxX = Math.abs(ux) > 1e-4 ? safeHalfW / Math.abs(ux) : Infinity;
      const tMaxY = Math.abs(uy) > 1e-4 ? safeHalfH / Math.abs(uy) : Infinity;
      const tTip = Math.min(tMaxX, tMaxY);
      const tipX = vpCx + ux * tTip;
      const tipY = vpCy + uy * tTip;
      const baseX = tipX - ux * 54;
      const baseY = tipY - uy * 54;

      ctx.save();
      ctx.strokeStyle = '#C9403A';
      ctx.fillStyle = '#C9403A';
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      const hl = 16;
      const hs = 9;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - ux * hl - uy * hs, tipY - uy * hl + ux * hs);
      ctx.lineTo(tipX - ux * hl + uy * hs, tipY - uy * hl - ux * hs);
      ctx.closePath();
      ctx.fill();

      const lblX = tipX + ux * 26;
      const lblY = tipY + uy * 26;
      ctx.font = '700 30px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.strokeText(c.label, lblX, lblY);
      ctx.fillText(c.label, lblX, lblY);
      ctx.restore();
    }

    // House Center Point marker
    const centerPx = toCanvas(centerInfo.center);
    const centerLabel = centerInfo.isCustom ? '全屋中心点' : '全屋中心点（估算）';
    ctx.save();
    ctx.fillStyle = 'rgba(201, 64, 58, 0.16)';
    ctx.beginPath();
    ctx.arc(centerPx.x, centerPx.y, 20, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#C9403A';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(centerPx.x, centerPx.y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const badgeCx = centerPx.x + 115;
    const badgeCy = centerPx.y - 46;
    ctx.strokeStyle = '#C9403A';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(centerPx.x + 8, centerPx.y - 8);
    ctx.lineTo(badgeCx - 64, badgeCy + 14);
    ctx.stroke();

    ctx.font = '700 18px "Noto Sans SC", sans-serif';
    const bW = ctx.measureText(centerLabel).width + 24;
    const bH = 34;
    drawRoundedRect(ctx, badgeCx - bW / 2, badgeCy - bH / 2, bW, bH, 7);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    ctx.strokeStyle = '#C9403A';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#C9403A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(centerLabel, badgeCx, badgeCy);
    ctx.restore();

    // Bottom-right Legend Card
    const refBasisText = doc.orientation?.referenceNote
      ? `2. 方向依据：${doc.orientation.referenceNote}，页面上方 ≈ ${edges.top.label}`
      : doc.orientation
        ? `2. 方向依据：实测校准后页面上方 ≈ ${edges.top.label}`
        : '2. 方向依据：默认按上北下南（0°）绘制，可在导出前校准实测方位';
    const line1 = `1. 红点为全屋中心点（${centerInfo.basis}）`;
    const line2 = mode === 'bagua' ? `${refBasisText}（后天八卦九宫）` : refBasisText;

    ctx.save();
    ctx.font = '500 15px "Noto Sans SC", sans-serif';
    const boxW = Math.min(540, Math.max(320, Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 32));
    const boxH = 82;
    const boxX = vpLeft + vpW - boxW - 18;
    const boxY = vpTop + vpH - boxH - 18;
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#D6D2C9';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#1F2421';
    ctx.font = '700 15px "Noto Sans SC", sans-serif';
    ctx.fillText('说明：', boxX + 14, boxY + 12);
    ctx.fillStyle = '#5C6460';
    ctx.font = '400 14px "Noto Sans SC", sans-serif';
    ctx.fillText(line1, boxX + 14, boxY + 34, boxW - 28);
    ctx.fillText(line2, boxX + 14, boxY + 56, boxW - 28);
    ctx.restore();
  }

  ctx.restore();

  // 4. Bottom Furniture Schedule Table
  const footerTop = headerHeight + drawAreaH;
  ctx.fillStyle = '#FAF9F6';
  ctx.fillRect(0, footerTop, canvasWidth, footerHeight);
  ctx.strokeStyle = '#E5E2DA';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, footerTop);
  ctx.lineTo(canvasWidth, footerTop);
  ctx.stroke();

  if (summaryRows.length === 0) {
    ctx.fillStyle = '#5C6460';
    ctx.font = '500 20px "Noto Sans SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('暂无家具清单（可在画布中添加家具方块后导出完整尺寸清单）', sideMargin, footerTop + 36);
  } else {
    ctx.fillStyle = '#1F2421';
    ctx.font = '700 22px "Noto Sans SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('家具尺寸清单', sideMargin, footerTop + 24);

    const colGap = 40;
    const colWidth = (canvasWidth - sideMargin * 2 - colGap) / cols;
    const tableStartY = footerTop + 66;

    for (let c = 0; c < cols; c++) {
      const colX = sideMargin + c * (colWidth + colGap);
      // Table column header
      ctx.fillStyle = '#ECEAE3';
      drawRoundedRect(ctx, colX, tableStartY, colWidth, 36, 6);
      ctx.fill();

      ctx.fillStyle = '#5C6460';
      ctx.font = '600 16px "Noto Sans SC", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('名称', colX + 16, tableStartY + 18);
      ctx.fillText('尺寸 (宽 × 深)', colX + colWidth * 0.42, tableStartY + 18);
      ctx.fillText('数量', colX + colWidth * 0.74, tableStartY + 18);
      ctx.fillText('属性', colX + colWidth * 0.85, tableStartY + 18);
    }

    summaryRows.forEach((row, idx) => {
      const c = Math.floor(idx / rowsPerCol);
      const r = idx % rowsPerCol;
      const colX = sideMargin + c * (colWidth + colGap);
      const rowY = tableStartY + 42 + r * tableRowH;

      ctx.strokeStyle = '#EAE7DF';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(colX, rowY + tableRowH - 2);
      ctx.lineTo(colX + colWidth, rowY + tableRowH - 2);
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1F2421';
      ctx.font = '600 17px "Noto Sans SC", sans-serif';
      ctx.fillText(row.name, colX + 16, rowY + tableRowH / 2, colWidth * 0.38);

      ctx.font = '500 16px "JetBrains Mono", sans-serif';
      ctx.fillText(row.sizeText, colX + colWidth * 0.42, rowY + tableRowH / 2);

      ctx.fillStyle = '#1D5B66';
      ctx.font = '600 16px "JetBrains Mono", sans-serif';
      ctx.fillText(`×${row.count}`, colX + colWidth * 0.74, rowY + tableRowH / 2);

      ctx.fillStyle = '#5C6460';
      ctx.font = '400 15px "Noto Sans SC", sans-serif';
      ctx.fillText(row.note, colX + colWidth * 0.85, rowY + tableRowH / 2);
    });
  }

  // Trigger download
  const prefix =
    mode === 'bagua'
      ? '户型九宫八卦图'
      : mode === 'orientation'
        ? '户型方向示意图'
        : '室内平面布局';
  const fileName = `${prefix}_${dateStr.replace(/-/g, '')}.png`;
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png'),
  );

  const url = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (blob) {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
