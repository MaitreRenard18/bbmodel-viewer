import * as THREE from "three";
import type { BBModel, BBTexture, FaceTextureRef } from "./types";

/** Approximation of Blockbench's outliner marker colors, used for untextured faces. */
const MARKER_COLORS = [
  "#8f8f8f", // 0 - neutral / none
  "#e0475e", // 1 - red
  "#e0a63f", // 2 - orange
  "#e5d24a", // 3 - yellow
  "#7cd15a", // 4 - green
  "#4b9fe0", // 5 - blue
  "#8054e0", // 6 - purple
  "#e055b0", // 7 - pink
];

export interface MaterialSettings {
  /** Discard fragments whose alpha is below this threshold (crisp pixel edges). */
  alphaTest: number;
  /** Render both sides of every face (safe default for meshes / thin geometry). */
  side: THREE.Side;
  /**
   * When a face has no texture: draw it as a flat color (`true`) or skip it so
   * it stays transparent (`false`). Models with no textures at all always draw
   * colored faces regardless, so their geometry stays visible.
   */
  showUntexturedFaces: boolean;
}

interface TextureMeta {
  material: THREE.MeshLambertMaterial;
  uvWidth: number;
  uvHeight: number;
}

/**
 * Holds every material + texture created for a model. Faces reference a texture
 * through {@link resolve}; untextured faces fall back to a flat color material.
 */
export class MaterialLibrary {
  private readonly byKey = new Map<string, TextureMeta>();
  private readonly colorMaterials = new Map<number, THREE.MeshLambertMaterial>();
  private readonly disposables: (THREE.Material | THREE.Texture)[] = [];
  private readonly fallbackUv: { width: number; height: number };

  constructor(
    private readonly model: BBModel,
    private readonly settings: MaterialSettings,
  ) {
    this.fallbackUv = {
      width: model.resolution?.width || 16,
      height: model.resolution?.height || 16,
    };
  }

  /**
   * Whether faces without a resolvable texture should be drawn as flat color.
   * Untextured faces on a textured model are treated as transparent (hidden)
   * unless `showUntexturedFaces` is enabled.
   */
  renderUntextured(): boolean {
    const hasTextures = (this.model.textures?.length ?? 0) > 0;
    return !hasTextures || this.settings.showUntexturedFaces;
  }

  /**
   * Creates a texture + material per model texture and starts loading their
   * images. Resolves once every image has settled (loaded or failed).
   */
  async load(onProgress?: () => void): Promise<void> {
    const textures = this.model.textures ?? [];
    await Promise.all(
      textures.map((tex, index) => this.createTexture(tex, index, onProgress)),
    );
  }

  private async createTexture(
    tex: BBTexture,
    index: number,
    onProgress?: () => void,
  ): Promise<void> {
    const uvWidth = tex.uv_width || tex.width || this.fallbackUv.width;
    const uvHeight = tex.uv_height || tex.height || this.fallbackUv.height;

    const texture = new THREE.Texture();
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.name = tex.name ?? `texture_${index}`;

    const material = new THREE.MeshLambertMaterial({
      map: texture,
      transparent: true,
      alphaTest: this.settings.alphaTest,
      side: this.settings.side,
    });

    const meta: TextureMeta = { material, uvWidth, uvHeight };

    // Register under every key a face might use to reference this texture.
    this.byKey.set(String(index), meta);
    if (tex.uuid) this.byKey.set(tex.uuid, meta);
    if (tex.id != null) this.byKey.set(String(tex.id), meta);

    this.disposables.push(material, texture);

    const src = tex.source || tex.path || tex.relative_path;
    if (!src) return;

    try {
      const image = await loadImage(src);
      texture.image = image;
      texture.needsUpdate = true;
      onProgress?.();
    } catch {
      // Leave the material colored/blank if the image cannot be decoded.
    }
  }

  /** Resolves a face's texture reference to its material + UV space, if any. */
  resolve(ref: FaceTextureRef): TextureMeta | null {
    if (ref == null || ref === false) return null;
    return this.byKey.get(String(ref)) ?? null;
  }

  /** UV space to use when a face has no resolvable texture. */
  get fallbackUvSpace(): { width: number; height: number } {
    return this.fallbackUv;
  }

  /** Flat color material for untextured faces, keyed by marker color index. */
  colorMaterial(colorIndex = 0): THREE.MeshLambertMaterial {
    const key = colorIndex % MARKER_COLORS.length;
    let material = this.colorMaterials.get(key);
    if (!material) {
      material = new THREE.MeshLambertMaterial({
        color: new THREE.Color(MARKER_COLORS[key]),
        side: this.settings.side,
      });
      this.colorMaterials.set(key, material);
      this.disposables.push(material);
    }
    return material;
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.byKey.clear();
    this.colorMaterials.clear();
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load texture image`));
    img.src = src;
  });
}
