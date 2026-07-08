import * as THREE from "three";
import type { BBElement, BBFace, BBMeshFace, Vec2, Vec3 } from "./types";
import type { MaterialLibrary } from "./textures";

type Corner = [number, number, number];

interface FaceCorners {
  /** top-left, top-right, bottom-left, bottom-right, as seen from outside. */
  tl: Corner;
  tr: Corner;
  bl: Corner;
  br: Corner;
}

/**
 * Cube face corners in a right-handed, Y-up space, relative to the element
 * origin. Winding is consistent (outward normals) so a single triangle order
 * works for every face. Derived from Minecraft/Blockbench face orientation:
 * north=-Z, south=+Z, east=+X, west=-X, up=+Y (north to top), down=-Y.
 */
function cubeFaceCorners(
  dir: string,
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
): FaceCorners | null {
  switch (dir) {
    case "south": // +Z
      return { tl: [x1, y2, z2], tr: [x2, y2, z2], bl: [x1, y1, z2], br: [x2, y1, z2] };
    case "north": // -Z
      return { tl: [x2, y2, z1], tr: [x1, y2, z1], bl: [x2, y1, z1], br: [x1, y1, z1] };
    case "east": // +X
      return { tl: [x2, y2, z2], tr: [x2, y2, z1], bl: [x2, y1, z2], br: [x2, y1, z1] };
    case "west": // -X
      return { tl: [x1, y2, z1], tr: [x1, y2, z2], bl: [x1, y1, z1], br: [x1, y1, z2] };
    case "up": // +Y
      return { tl: [x1, y2, z1], tr: [x2, y2, z1], bl: [x1, y2, z2], br: [x2, y2, z2] };
    case "down": // -Y
      return { tl: [x1, y1, z2], tr: [x2, y1, z2], bl: [x1, y1, z1], br: [x2, y1, z1] };
    default:
      return null;
  }
}

const CUBE_FACE_ORDER = ["north", "east", "south", "west", "up", "down"] as const;

/** Standard Minecraft box-UV layout, used only when a face lacks its own uv. */
function boxUvRect(
  dir: string,
  u: number,
  v: number,
  sx: number,
  sy: number,
  sz: number,
): [number, number, number, number] | null {
  switch (dir) {
    case "up":
      return [u + sz, v, u + sz + sx, v + sz];
    case "down":
      return [u + sz + sx, v, u + sz + 2 * sx, v + sz];
    case "east":
      return [u, v + sz, u + sz, v + sz + sy];
    case "north":
      return [u + sz, v + sz, u + sz + sx, v + sz + sy];
    case "west":
      return [u + sz + sx, v + sz, u + 2 * sz + sx, v + sz + sy];
    case "south":
      return [u + 2 * sz + sx, v + sz, u + 2 * sz + 2 * sx, v + sz + sy];
    default:
      return null;
  }
}

/** Corner UVs (v pointing up, as three.js expects) from a pixel-space rect. */
function rectToCornerUvs(
  rect: [number, number, number, number],
  uvWidth: number,
  uvHeight: number,
  rotation = 0,
): { tl: Vec2; tr: Vec2; bl: Vec2; br: Vec2 } {
  const [u1, v1, u2, v2] = rect;
  const uMin = u1 / uvWidth;
  const uMax = u2 / uvWidth;
  const vTop = 1 - v1 / uvHeight;
  const vBot = 1 - v2 / uvHeight;

  let corners = {
    tl: [uMin, vTop] as Vec2,
    tr: [uMax, vTop] as Vec2,
    bl: [uMin, vBot] as Vec2,
    br: [uMax, vBot] as Vec2,
  };

  // Apply UV rotation in 90° clockwise steps.
  const steps = (((rotation / 90) % 4) + 4) % 4;
  for (let i = 0; i < steps; i++) {
    corners = { tl: corners.bl, tr: corners.tl, br: corners.tr, bl: corners.br };
  }
  return corners;
}

/**
 * Accumulates triangles grouped by material into a single indexed-free
 * BufferGeometry, producing a ready-to-render Mesh.
 */
class MeshAssembler {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly materialIndex = new Map<THREE.Material, number>();
  private readonly groups: { start: number; count: number; index: number }[] = [];
  private vertexCount = 0;

  private indexOf(material: THREE.Material): number {
    let idx = this.materialIndex.get(material);
    if (idx === undefined) {
      idx = this.materials.length;
      this.materials.push(material);
      this.materialIndex.set(material, idx);
    }
    return idx;
  }

  addQuad(c: FaceCorners, uv: { tl: Vec2; tr: Vec2; bl: Vec2; br: Vec2 }, material: THREE.Material) {
    const start = this.vertexCount;
    // Two triangles: (tl, bl, tr) and (tr, bl, br) — outward winding.
    this.pushVertex(c.tl, uv.tl);
    this.pushVertex(c.bl, uv.bl);
    this.pushVertex(c.tr, uv.tr);
    this.pushVertex(c.tr, uv.tr);
    this.pushVertex(c.bl, uv.bl);
    this.pushVertex(c.br, uv.br);
    this.groups.push({ start, count: 6, index: this.indexOf(material) });
  }

  addTriangle(p: [Corner, Corner, Corner], uv: [Vec2, Vec2, Vec2], material: THREE.Material) {
    const start = this.vertexCount;
    this.pushVertex(p[0], uv[0]);
    this.pushVertex(p[1], uv[1]);
    this.pushVertex(p[2], uv[2]);
    this.groups.push({ start, count: 3, index: this.indexOf(material) });
  }

  private pushVertex(pos: Corner, uv: Vec2) {
    this.positions.push(pos[0], pos[1], pos[2]);
    this.uvs.push(uv[0], uv[1]);
    this.vertexCount++;
  }

  build(name: string): THREE.Mesh | null {
    if (this.vertexCount === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    for (const g of this.groups) geometry.addGroup(g.start, g.count, g.index);
    geometry.computeVertexNormals();

    const material = this.materials.length === 1 ? this.materials[0] : this.materials;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

/**
 * Builds a renderable Mesh for a cube or mesh element, with geometry expressed
 * relative to the element's own origin (the caller places the origin pivot).
 */
export function buildElementMesh(
  element: BBElement,
  library: MaterialLibrary,
): THREE.Mesh | null {
  if (element.type === "mesh" && element.vertices) {
    return buildMeshElement(element, library);
  }
  return buildCubeElement(element, library);
}

function buildCubeElement(element: BBElement, library: MaterialLibrary): THREE.Mesh | null {
  const from = element.from ?? [0, 0, 0];
  const to = element.to ?? [0, 0, 0];
  const origin = element.origin ?? [0, 0, 0];
  const inflate = element.inflate ?? 0;

  // Absolute cube bounds, expanded by inflate, then made relative to origin.
  const x1 = Math.min(from[0], to[0]) - inflate - origin[0];
  const x2 = Math.max(from[0], to[0]) + inflate - origin[0];
  const y1 = Math.min(from[1], to[1]) - inflate - origin[1];
  const y2 = Math.max(from[1], to[1]) + inflate - origin[1];
  const z1 = Math.min(from[2], to[2]) - inflate - origin[2];
  const z2 = Math.max(from[2], to[2]) + inflate - origin[2];

  const sx = Math.abs(to[0] - from[0]);
  const sy = Math.abs(to[1] - from[1]);
  const sz = Math.abs(to[2] - from[2]);
  const uvOffset = element.uv_offset ?? [0, 0];

  const faces = element.faces ?? {};
  const assembler = new MeshAssembler();

  for (const dir of CUBE_FACE_ORDER) {
    const face = faces[dir] as BBFace | undefined;
    const corners = cubeFaceCorners(dir, x1, y1, z1, x2, y2, z2);
    if (!corners) continue;
    // A face is skipped only when explicitly absent; some models omit `faces`
    // entirely, in which case we still draw all six sides.
    if (element.faces && !face) continue;

    const texMeta = library.resolve(face?.texture);
    // A face with no texture is transparent (hidden) unless the model has no
    // textures at all, or the caller opted into drawing untextured faces.
    if (!texMeta && !library.renderUntextured()) continue;
    const material = texMeta ? texMeta.material : library.colorMaterial(element.color ?? 0);
    const uvWidth = texMeta ? texMeta.uvWidth : library.fallbackUvSpace.width;
    const uvHeight = texMeta ? texMeta.uvHeight : library.fallbackUvSpace.height;

    const rect =
      face?.uv ??
      boxUvRect(dir, uvOffset[0], uvOffset[1], sx, sy, sz) ??
      [0, 0, uvWidth, uvHeight];

    const uv = rectToCornerUvs(rect, uvWidth, uvHeight, face?.rotation ?? 0);
    assembler.addQuad(corners, uv, material);
  }

  return assembler.build(element.name ?? "cube");
}

function buildMeshElement(element: BBElement, library: MaterialLibrary): THREE.Mesh | null {
  const vertices = element.vertices ?? {};
  const faces = (element.faces ?? {}) as Record<string, BBMeshFace>;
  const assembler = new MeshAssembler();

  const posOf = (key: string): Corner | null => {
    const v = vertices[key] as Vec3 | undefined;
    return v ? [v[0], v[1], v[2]] : null;
  };

  for (const face of Object.values(faces)) {
    const keys = face.vertices ?? [];
    if (keys.length < 3) continue;

    const texMeta = library.resolve(face.texture);
    if (!texMeta && !library.renderUntextured()) continue;
    const material = texMeta ? texMeta.material : library.colorMaterial(element.color ?? 0);
    const uvWidth = texMeta ? texMeta.uvWidth : library.fallbackUvSpace.width;
    const uvHeight = texMeta ? texMeta.uvHeight : library.fallbackUvSpace.height;

    const uvOf = (key: string): Vec2 => {
      const raw = face.uv?.[key];
      if (!raw) return [0, 0];
      return [raw[0] / uvWidth, 1 - raw[1] / uvHeight];
    };

    // Fan-triangulate tris and quads (Blockbench mesh faces are 3 or 4 verts).
    for (let i = 1; i < keys.length - 1; i++) {
      const a = posOf(keys[0]);
      const b = posOf(keys[i]);
      const c = posOf(keys[i + 1]);
      if (!a || !b || !c) continue;
      assembler.addTriangle(
        [a, b, c],
        [uvOf(keys[0]), uvOf(keys[i]), uvOf(keys[i + 1])],
        material,
      );
    }
  }

  return assembler.build(element.name ?? "mesh");
}
