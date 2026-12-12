import type { Unit } from '../types/floorplan';

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function normalizeAngle(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  return mod === 360 ? 0 : mod;
}

export function formatLength(mm: number, unit: Unit, includeUnit = true): string {
  const suffix = includeUnit ? ` ${unit}` : '';
  if (unit === 'mm') {
    return `${Math.round(mm)}${suffix}`;
  }
  if (unit === 'cm') {
    const cmVal = Number((mm / 10).toFixed(1));
    return `${cmVal}${suffix}`;
  }
  return `${(mm / 1000).toFixed(2)}${suffix}`;
}

export function formatNumberForInput(mm: number, unit: Unit): string {
  if (unit === 'mm') {
    return String(Math.round(mm));
  }
  if (unit === 'cm') {
    return String(Number((mm / 10).toFixed(1)));
  }
  return String(Number((mm / 1000).toFixed(3)));
}

export function parseLengthInput(raw: string, unit: Unit): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const val = Number(trimmed);
  if (!Number.isFinite(val) || val <= 0) return null;
  if (unit === 'mm') return Math.round(val);
  if (unit === 'cm') return Math.round(val * 10);
  return Math.round(val * 1000);
}

export function parseLengthNonNegative(raw: string, unit: Unit): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const val = Number(trimmed);
  if (!Number.isFinite(val) || val < 0) return null;
  if (unit === 'mm') return Math.round(val);
  if (unit === 'cm') return Math.round(val * 10);
  return Math.round(val * 1000);
}

export function formatArea(mm2: number): string {
  return `${(mm2 / 1_000_000).toFixed(2)} m²`;
}
