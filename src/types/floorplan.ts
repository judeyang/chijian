export type Unit = 'mm' | 'cm' | 'm';

export type CollisionLayer = 'solid' | 'tuckable' | 'floor';

export type FurnitureCategory = 'bedroom' | 'living' | 'kitchen' | 'floor' | 'custom';

export type OpeningType = 'swing-door' | 'sliding-door' | 'window';

export type ToolMode =
  | 'select'
  | 'draw-wall'
  | 'place-door'
  | 'place-window'
  | 'calibrate-scale'
  | 'calibrate-orientation';

export type ExportMode = 'plain' | 'orientation' | 'bagua';

export type OverlayMode = 'none' | 'orientation' | 'bagua';

export interface OrientationConfig {
  /** Azimuth (0-359.9 deg; 0=N, 90=E, 180=S, 270=W) corresponding to canvas TOP (-Y) */
  topAzimuthDeg: number;
  /** Optional user note describing the measured wall/window, e.g. "南侧窗户" */
  referenceNote?: string;
  /** Optional raw measured azimuth in degrees */
  referenceAzimuthDeg?: number;
  /** Canvas angle in degrees (0=+X, 90=+Y, 180=-X, 270=-Y) of picked wall/window outward normal */
  referenceCanvasDeg?: number;
  /** World anchor point of the picked wall/window midpoint */
  referencePoint?: Point | null;
  /** Optional user-adjusted house center in world mm */
  customCenter?: Point | null;
}

/** Canonical world coordinates in millimeters (+X right, +Y down) */
export interface Point {
  x: number;
  y: number;
}

export interface WallSegment {
  id: string;
  a: Point;
  b: Point;
}

export interface WallOpening {
  id: string;
  wallId: string;
  type: OpeningType;
  /** Distance in mm from wall.a along tangent toward wall.b to the opening start edge */
  offset: number;
  /** Opening width in mm */
  width: number;
  /** Normal direction for swing door arc (+1 = left normal (-ty, tx), -1 = right normal) */
  swingSide: 1 | -1;
  /** Which jamb carries the hinge */
  hinge: 'start' | 'end';
}

export interface FurnitureItem {
  id: string;
  name: string;
  category: FurnitureCategory;
  /** Center X in world mm */
  x: number;
  /** Center Y in world mm */
  y: number;
  /** Local width in mm (along local +X axis at rotation=0) */
  width: number;
  /** Local depth in mm (along local +Y axis at rotation=0) */
  depth: number;
  /** Clockwise rotation angle in degrees */
  rotation: number;
  layer: CollisionLayer;
  /** True for desks, dining tables, kitchen counters where chairs/stools can tuck underneath */
  allowsTuckUnder?: boolean;
  /** Per-item override to suppress overlap/boundary/door warnings */
  allowOverlap: boolean;
  color: string;
  strokeColor: string;
}

export interface UnderlayConfig {
  imageId: string;
  naturalWidth: number;
  naturalHeight: number;
  /** Top-left position of unrotated image in world mm */
  x: number;
  y: number;
  /** World mm represented by 1 image pixel */
  mmPerPixel: number;
  calibrated: boolean;
  /** Rotation in degrees around image center */
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

export interface FloorPlanDocument {
  schemaVersion: 1;
  unit: Unit;
  walls: WallSegment[];
  openings: WallOpening[];
  furniture: FurnitureItem[];
  underlay: UnderlayConfig | null;
  orientation?: OrientationConfig | null;
}

export type Selection =
  | { kind: 'furniture'; id: string }
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | null;

export interface Viewport {
  panX: number;
  panY: number;
  /** Screen px per world mm */
  scale: number;
}
