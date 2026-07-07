import * as THREE from "three";
import type { BBElement, BBModel, BBOutlinerGroup, BBOutlinerNode, Vec3 } from "./types";
import { buildElementMesh } from "./geometry";
import { MaterialLibrary } from "./textures";

const EULER_ORDER = "ZYX" as const; // Blockbench applies rotations as Rz·Ry·Rx.
const ORIGIN: Vec3 = [0, 0, 0];

/**
 * Turns a parsed bbmodel plus its materials into a three.js object graph that
 * mirrors the Blockbench outliner (bones with pivots, nested rotations).
 */
export function buildModelObject(model: BBModel, library: MaterialLibrary): THREE.Group {
  const root = new THREE.Group();
  root.name = model.name ?? "bbmodel";

  const elementsByUuid = new Map<string, BBElement>();
  for (const el of model.elements ?? []) {
    if (el.uuid) elementsByUuid.set(el.uuid, el);
  }

  const groupsByUuid = new Map<string, BBOutlinerGroup>();
  for (const g of model.groups ?? []) {
    if (g.uuid) groupsByUuid.set(g.uuid, g);
  }

  const usedElements = new Set<string>();
  const visitedGroups = new Set<string>();

  const outliner = model.outliner ?? [];
  for (const node of outliner) {
    const built = buildNode(node, ORIGIN);
    if (built) root.add(built);
  }

  // Any element not referenced by the outliner is added at the root.
  for (const el of model.elements ?? []) {
    if (el.uuid && usedElements.has(el.uuid)) continue;
    const built = buildElementNode(el, ORIGIN);
    if (built) root.add(built);
  }

  return root;

  function buildNode(node: BBOutlinerNode, parentOrigin: Vec3): THREE.Object3D | null {
    if (typeof node === "string") {
      const element = elementsByUuid.get(node);
      if (element) {
        usedElements.add(node);
        return buildElementNode(element, parentOrigin);
      }
      const group = groupsByUuid.get(node);
      if (group) return buildGroupNode(group, parentOrigin);
      return null;
    }
    return buildGroupNode(node, parentOrigin);
  }

  function buildGroupNode(group: BBOutlinerGroup, parentOrigin: Vec3): THREE.Object3D | null {
    if (group.visibility === false) return null;
    if (group.uuid) {
      if (visitedGroups.has(group.uuid)) return null;
      visitedGroups.add(group.uuid);
    }

    const origin = group.origin ?? parentOrigin;
    const node = new THREE.Group();
    node.name = group.name ?? "group";
    applyTransform(node, origin, parentOrigin, group.rotation);

    for (const child of group.children ?? []) {
      const built = buildNode(child, origin);
      if (built) node.add(built);
    }
    return node;
  }

  function buildElementNode(element: BBElement, parentOrigin: Vec3): THREE.Object3D | null {
    if (element.visibility === false) return null;
    const mesh = buildElementMesh(element, library);
    if (!mesh) return null;

    const origin = element.origin ?? parentOrigin;
    const node = new THREE.Group();
    node.name = element.name ?? "element";
    applyTransform(node, origin, parentOrigin, element.rotation);
    node.add(mesh);
    return node;
  }
}

/** Positions a node at its pivot (relative to the parent pivot) and rotates it. */
function applyTransform(
  node: THREE.Object3D,
  origin: Vec3,
  parentOrigin: Vec3,
  rotation?: Vec3,
): void {
  node.position.set(
    origin[0] - parentOrigin[0],
    origin[1] - parentOrigin[1],
    origin[2] - parentOrigin[2],
  );
  if (rotation) {
    node.rotation.set(
      THREE.MathUtils.degToRad(rotation[0]),
      THREE.MathUtils.degToRad(rotation[1]),
      THREE.MathUtils.degToRad(rotation[2]),
      EULER_ORDER,
    );
  }
}
