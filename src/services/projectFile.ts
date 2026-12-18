import { sanitizeDocument } from '../core/documentOps';
import type { FloorPlanDocument } from '../types/floorplan';

export interface ParsedProjectFile {
  doc: FloorPlanDocument;
  embeddedUnderlayDataUrl: string | null;
}

/**
 * Serializes the floor plan document into an editable `.chijian.json` string.
 * Keeps `FloorPlanDocument` fields at top level so the output stays directly
 * compatible with `chijian` CLI (`chijian push` / `chijian use-file`).
 */
export function serializeProjectFile(
  doc: FloorPlanDocument,
  underlayDataUrl?: string | null,
): string {
  const payload: Record<string, unknown> = {
    schemaVersion: doc.schemaVersion,
    unit: doc.unit,
    walls: doc.walls,
    openings: doc.openings,
    furniture: doc.furniture,
    underlay: doc.underlay,
    orientation: doc.orientation ?? null,
    exportedAt: new Date().toISOString(),
  };

  if (doc.underlay && underlayDataUrl && underlayDataUrl.startsWith('data:image/')) {
    payload.embeddedUnderlayDataUrl = underlayDataUrl;
  }

  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function parseProjectFile(rawText: string): ParsedProjectFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('工程文件不是有效的 JSON 格式');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('工程文件格式无效：根节点必须是 JSON 对象');
  }

  const obj = parsed as Record<string, unknown>;
  const docCandidate =
    obj.doc && typeof obj.doc === 'object' && !Array.isArray(obj.doc) ? obj.doc : obj;

  const doc = sanitizeDocument(docCandidate);
  const rawUnderlay =
    typeof obj.embeddedUnderlayDataUrl === 'string' &&
    obj.embeddedUnderlayDataUrl.startsWith('data:image/')
      ? obj.embeddedUnderlayDataUrl
      : null;

  return {
    doc,
    embeddedUnderlayDataUrl: doc.underlay ? rawUnderlay : null,
  };
}

function formatFilenameTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}`;
}

export function downloadProjectFile(
  doc: FloorPlanDocument,
  underlayDataUrl?: string | null,
): void {
  const jsonText = serializeProjectFile(doc, underlayDataUrl);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `尺间-户型工程-${formatFilenameTimestamp(new Date())}.chijian.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
