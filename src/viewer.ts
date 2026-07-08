import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { BBModel } from "./types";
import { buildModelObject } from "./builder";
import { MaterialLibrary } from "./textures";

export interface BBModelViewerOptions {
  /** Scene background. A CSS color, hex number, or `null`/"transparent". */
  background?: string | number | null;
  /** Show a ground grid aligned with the model base. Default `true`. */
  grid?: boolean;
  /** Enable orbit/zoom/pan controls. Default `true`. */
  controls?: boolean;
  /** Continuously spin the model. Default `false`. */
  autoRotate?: boolean;
  /** Auto-rotation speed (three.js OrbitControls units). Default `1.0`. */
  autoRotateSpeed?: number;
  /** Camera vertical field of view in degrees. Default `45`. */
  fov?: number;
  /** Ambient light intensity. Default `0.8`. */
  ambientIntensity?: number;
  /** Key directional light intensity. Default `0.55`. */
  directionalIntensity?: number;
  /** Render both faces of every polygon. Default `true` (robust for meshes). */
  doubleSided?: boolean;
  /** Alpha cutoff for transparent texels. Default `0.02`. */
  alphaTest?: number;
  /**
   * Draw faces that have no texture as a flat color instead of leaving them
   * transparent. Default `false`. (Models with no textures at all are always
   * drawn colored so their geometry stays visible.)
   */
  showUntexturedFaces?: boolean;
  /** MSAA antialiasing. Default `true`. */
  antialias?: boolean;
  /** Device pixel ratio cap. Default `min(devicePixelRatio, 2)`. */
  pixelRatio?: number;
  /** Called after a model finishes loading and is added to the scene. */
  onLoad?: (model: BBModel, object: THREE.Group) => void;
  /** Called when loading/parsing fails. */
  onError?: (error: unknown) => void;
}

const DEFAULTS = {
  background: "#20232a" as string | number | null,
  grid: true,
  controls: true,
  autoRotate: false,
  autoRotateSpeed: 1.0,
  fov: 45,
  ambientIntensity: 0.8,
  directionalIntensity: 0.55,
  doubleSided: true,
  alphaTest: 0.02,
  showUntexturedFaces: false,
  antialias: true,
};

/**
 * Renders Blockbench `.bbmodel` files into a container element with three.js.
 *
 * ```ts
 * const viewer = new BBModelViewer(document.getElementById("app")!);
 * await viewer.load("/models/creeper.bbmodel");
 * ```
 */
export class BBModelViewer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls?: OrbitControls;

  private readonly container: HTMLElement;
  private readonly options: Required<Omit<BBModelViewerOptions, "onLoad" | "onError" | "pixelRatio">> &
    Pick<BBModelViewerOptions, "onLoad" | "onError">;

  private modelRoot: THREE.Group | null = null;
  private materials: MaterialLibrary | null = null;
  private gridHelper: THREE.GridHelper | null = null;
  private resizeObserver?: ResizeObserver;
  private frameId = 0;
  private disposed = false;
  private loadToken = 0;

  constructor(container: HTMLElement, options: BBModelViewerOptions = {}) {
    this.container = container;
    this.options = { ...DEFAULTS, ...options };

    const { width, height } = this.measure();
    const transparent =
      this.options.background === null || this.options.background === "transparent";

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.options.antialias,
      alpha: transparent,
    });
    this.renderer.setPixelRatio(options.pixelRatio ?? Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";

    if (!transparent) {
      this.scene.background = new THREE.Color(this.options.background as string | number);
    }

    this.camera = new THREE.PerspectiveCamera(this.options.fov, width / height, 0.1, 10000);
    this.camera.position.set(40, 30, 40);

    this.addLights();

    if (this.options.controls) {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.autoRotate = this.options.autoRotate;
      this.controls.autoRotateSpeed = this.options.autoRotateSpeed;
    }

    this.observeResize();
    this.animate();
  }

  /** Fetches a `.bbmodel` file by URL and renders it. */
  async load(url: string, init?: RequestInit): Promise<THREE.Group> {
    try {
      const response = await fetch(url, init);
      if (!response.ok) {
        throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
      }
      const data = (await response.json()) as BBModel;
      return await this.loadModel(data);
    } catch (error) {
      this.options.onError?.(error);
      throw error;
    }
  }

  /** Reads a `File`/`Blob` (e.g. from an `<input type="file">`) and renders it. */
  async loadFile(file: File | Blob): Promise<THREE.Group> {
    try {
      const text = await file.text();
      const data = JSON.parse(text) as BBModel;
      return await this.loadModel(data);
    } catch (error) {
      this.options.onError?.(error);
      throw error;
    }
  }

  /** Renders an already-parsed bbmodel object. */
  async loadModel(data: BBModel): Promise<THREE.Group> {
    const token = ++this.loadToken;
    try {
      const materials = new MaterialLibrary(data, {
        alphaTest: this.options.alphaTest,
        side: this.options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        showUntexturedFaces: this.options.showUntexturedFaces,
      });
      await materials.load();

      // A newer load() started while we were awaiting textures — bail out.
      if (token !== this.loadToken || this.disposed) {
        materials.dispose();
        return this.modelRoot ?? new THREE.Group();
      }

      this.clear();
      this.materials = materials;
      this.modelRoot = buildModelObject(data, materials);
      this.scene.add(this.modelRoot);

      this.frameModel();
      this.options.onLoad?.(data, this.modelRoot);
      return this.modelRoot;
    } catch (error) {
      this.options.onError?.(error);
      throw error;
    }
  }

  /** Removes the current model and frees its GPU resources. */
  clear(): void {
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      this.modelRoot.traverse((obj: THREE.Object3D) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      this.modelRoot = null;
    }
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      (this.gridHelper.material as THREE.Material).dispose();
      this.gridHelper = null;
    }
    this.materials?.dispose();
    this.materials = null;
  }

  /** Recomputes size from the container; call after layout changes if needed. */
  resize(): void {
    const { width, height } = this.measure();
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Frames the camera on the current model's bounding box. */
  frameModel(): void {
    if (!this.modelRoot) return;
    const box = new THREE.Box3().setFromObject(this.modelRoot);
    if (box.isEmpty()) return;

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 16;

    if (this.options.grid) this.addGrid(box, maxDim);

    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const distance = ((maxDim / 2) / Math.tan(fov / 2)) * 1.6;

    const dir = new THREE.Vector3(1, 0.75, 1).normalize();
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.near = Math.max(distance / 100, 0.01);
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();

    if (this.controls) {
      this.controls.target.copy(center);
      this.controls.update();
    } else {
      this.camera.lookAt(center);
    }
  }

  /** Tears down the renderer, listeners and GPU resources. */
  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    this.resizeObserver?.disconnect();
    this.clear();
    this.controls?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // --- internals ---

  private addLights(): void {
    const ambient = new THREE.AmbientLight(0xffffff, this.options.ambientIntensity);
    const key = new THREE.DirectionalLight(0xffffff, this.options.directionalIntensity);
    key.position.set(0.6, 1, 0.8);
    const fill = new THREE.DirectionalLight(0xffffff, this.options.directionalIntensity * 0.45);
    fill.position.set(-0.6, -0.2, -0.8);
    this.scene.add(ambient, key, fill);
  }

  private addGrid(box: THREE.Box3, maxDim: number): void {
    const cells = Math.max(2, Math.ceil(maxDim / 16));
    const size = cells * 16 * 1.5;
    const divisions = Math.round(size / 16);
    const grid = new THREE.GridHelper(size, divisions, 0x666666, 0x3a3a3a);
    grid.position.set(box.getCenter(new THREE.Vector3()).x, box.min.y, box.getCenter(new THREE.Vector3()).z);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    this.scene.add(grid);
    this.gridHelper = grid;
  }

  private observeResize(): void {
    if (typeof ResizeObserver === "undefined") return;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  private measure(): { width: number; height: number } {
    const width = this.container.clientWidth || 300;
    const height = this.container.clientHeight || 150;
    return { width, height };
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.frameId = requestAnimationFrame(this.animate);
    this.controls?.update();
    this.renderer.render(this.scene, this.camera);
  };
}
