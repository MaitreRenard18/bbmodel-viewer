/**
 * Minimal, permissive typings for the Blockbench `.bbmodel` / `.json` project
 * format. The format is loose and evolves across Blockbench versions, so most
 * fields are optional and unknown extras are tolerated.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** A texture reference on a face: numeric index, uuid/id string, or none. */
export type FaceTextureRef = number | string | null | false | undefined;

export interface BBFace {
  /** Per-face UV rectangle in texture pixels: `[u_min, v_min, u_max, v_max]`. */
  uv?: [number, number, number, number];
  /** Texture reference (index into `textures`, or its uuid/id). */
  texture?: FaceTextureRef;
  /** UV rotation in degrees (0 / 90 / 180 / 270). */
  rotation?: number;
}

export interface BBMeshFace {
  /** Ordered vertex keys (3 for a triangle, 4 for a quad). */
  vertices: string[];
  /** Per-vertex UV in texture pixels, keyed by vertex id. */
  uv?: Record<string, Vec2>;
  texture?: FaceTextureRef;
}

export interface BBElement {
  uuid?: string;
  name?: string;
  type?: "cube" | "mesh" | string;
  /** Marker/outliner color index (0-7). */
  color?: number;
  export?: boolean;
  visibility?: boolean;

  // --- cube ---
  from?: Vec3;
  to?: Vec3;
  origin?: Vec3;
  rotation?: Vec3;
  /** Expands the cube on every axis by this many units. */
  inflate?: number;
  box_uv?: boolean;
  uv_offset?: Vec2;
  faces?: Record<string, BBFace>;

  // --- mesh ---
  vertices?: Record<string, Vec3>;
  // (mesh reuses `faces`, but with BBMeshFace shape)
}

export interface BBOutlinerGroup {
  uuid?: string;
  name?: string;
  origin?: Vec3;
  rotation?: Vec3;
  visibility?: boolean;
  export?: boolean;
  children?: BBOutlinerNode[];
}

/** An outliner node is either an element uuid (string) or a nested group. */
export type BBOutlinerNode = string | BBOutlinerGroup;

export interface BBTexture {
  uuid?: string;
  id?: string;
  name?: string;
  path?: string;
  relative_path?: string;
  /** `data:image/...;base64,` payload. Preferred source when present. */
  source?: string;
  width?: number;
  height?: number;
  /** UV coordinate space for this texture (falls back to project resolution). */
  uv_width?: number;
  uv_height?: number;
  render_mode?: string;
}

export interface BBModel {
  meta?: {
    format_version?: string;
    model_format?: string;
    box_uv?: boolean;
    [k: string]: unknown;
  };
  name?: string;
  /** Project UV resolution used to normalize per-face UV coordinates. */
  resolution?: { width: number; height: number };
  elements?: BBElement[];
  outliner?: BBOutlinerNode[];
  /** Blockbench 5.0+ stores groups here; still referenced by the outliner tree. */
  groups?: BBOutlinerGroup[];
  textures?: BBTexture[];
  [k: string]: unknown;
}
