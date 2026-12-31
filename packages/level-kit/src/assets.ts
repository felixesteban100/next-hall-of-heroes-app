import { createDefaultCollider } from "./defaults";
import type {
  RealtimeEnvironmentScenery,
  SceneryCollider,
  Vec3Tuple,
} from "./types";

/**
 * Shared environment asset metadata. Hall stores asset records in MongoDB and
 * sends resolved URLs/colliders into level documents. H3D only needs the level
 * document and the renderer, never the asset library.
 */

export type EnvironmentAssetKind = "model" | "prefab" | "material" | "sky";

export type PrefabChild = {
  name: string;
  url: string;
  kind?: string;
  category?: string;
  position: Vec3Tuple;
  rotation: Vec3Tuple;
  scale: Vec3Tuple;
  colliders?: SceneryCollider[];
  castShadows?: boolean;
  receiveShadows?: boolean;
  source?: string;
  author?: string;
  license?: string;
  notes?: string;
};

export type EnvironmentAssetRecord = {
  id: string;
  name: string;
  kind: EnvironmentAssetKind;
  category: string;
  tags: string[];
  description: string;
  url: string;
  thumbnail: string;
  version: string;
  source: string;
  author: string;
  license: string;
  licenseUrl: string;
  notes: string;
  defaultScale: Vec3Tuple;
  defaultRotation: Vec3Tuple;
  pivotOffset: Vec3Tuple;
  floorOffset: number;
  defaultCastShadows: boolean;
  defaultReceiveShadows: boolean;
  defaultColliders: SceneryCollider[];
  prefabItems: PrefabChild[];
  createdAt?: string;
  updatedAt?: string;
};

/** Built-in procedural assets authored for this project (no external license). */
export const PROCEDURAL_ASSETS: Array<{ id: string; name: string; category: string; tags: string[]; description: string; defaultColliders: SceneryCollider[]; defaultScale: Vec3Tuple }> = [
  { id: "nyc/brick-building", name: "NYC brick building", category: "building", tags: ["nyc", "building", "brick"], description: "Multi-storey brick building with window grid and roof details.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 10, depth: 10, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/glass-tower", name: "NYC glass tower", category: "building", tags: ["nyc", "building", "glass"], description: "Tall glass facade tower.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 11, depth: 11, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/storefront", name: "NYC storefront", category: "building", tags: ["nyc", "storefront"], description: "Street-level storefront with awning, windows and door.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 8, depth: 4, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/streetlight", name: "Street light", category: "streetlight", tags: ["nyc", "light"], description: "Tall street lamp.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "circle", radius: 0.25, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/traffic-light", name: "Traffic light", category: "streetlight", tags: ["nyc", "traffic"], description: "Traffic signal pole.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "circle", radius: 0.25, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/sedan", name: "Parked sedan", category: "vehicle", tags: ["nyc", "vehicle"], description: "Parked four-door sedan.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 1.9, depth: 4.5, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/taxi", name: "Yellow taxi", category: "vehicle", tags: ["nyc", "vehicle", "taxi"], description: "Yellow NYC taxi.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 1.9, depth: 4.5, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/bench", name: "Street bench", category: "prop", tags: ["nyc", "furniture"], description: "Park bench.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 1.8, depth: 0.6, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/hydrant", name: "Fire hydrant", category: "prop", tags: ["nyc", "furniture"], description: "Red fire hydrant.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "circle", radius: 0.22, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/tree", name: "Street tree", category: "vegetation", tags: ["nyc", "tree"], description: "Street tree in a sidewalk pit.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "circle", radius: 0.35, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/barrier", name: "Street barrier", category: "barrier", tags: ["nyc", "barrier"], description: "Concrete jersey barrier.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 2.4, depth: 0.7, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/scaffold", name: "Sidewalk scaffold", category: "building", tags: ["nyc", "scaffold"], description: "Sidewalk shed scaffold structure.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 6, depth: 2.4, blocksMovement: true }], defaultScale: [1, 1, 1] },
  { id: "nyc/street-sign", name: "Street sign", category: "sign", tags: ["nyc", "sign"], description: "Green street-name sign pole for intersections.", defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "circle", radius: 0.12, blocksMovement: true }], defaultScale: [1, 1, 1] },
];

export function proceduralAssetUrl(assetId: string): string {
  return `procedural://${assetId}`;
}

export function expandPrefab(
  asset: EnvironmentAssetRecord,
  origin: Vec3Tuple,
  rotationY: number,
  groupId: string,
  idFactory: (prefix: string) => string,
): { scenery: RealtimeEnvironmentScenery[] } {
  const scenery: RealtimeEnvironmentScenery[] = [];
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  for (const child of asset.prefabItems) {
    const lx = child.position[0] * (asset.defaultScale?.[0] ?? 1);
    const lz = child.position[2] * (asset.defaultScale?.[2] ?? 1);
    const wx = origin[0] + lx * cos + lz * sin;
    const wz = origin[2] - lx * sin + lz * cos;
    const colliders = child.colliders?.length
      ? child.colliders.map(collider => ({ ...collider, offset: [...collider.offset] as [number, number] }))
      : [createDefaultCollider()];
    scenery.push({
      id: idFactory("scenery"),
      name: child.name || asset.name,
      kind: child.kind ?? "prop",
      category: child.category ?? asset.category,
      layer: "default",
      url: child.url,
      assetId: asset.id,
      position: [wx, origin[1] + child.position[1], wz],
      rotation: [child.rotation[0], child.rotation[1] + rotationY, child.rotation[2]],
      scale: [...child.scale],
      visible: true,
      editorHidden: false,
      locked: false,
      tags: [...asset.tags],
      snapMode: "none",
      groupId,
      castShadows: child.castShadows ?? asset.defaultCastShadows,
      receiveShadows: child.receiveShadows ?? asset.defaultReceiveShadows,
      groundSnap: false,
      colliders,
      collider: colliders[0],
      collision: colliders[0].enabled,
      collisionRadius: colliders[0].radius ?? 0.75,
      source: child.source || asset.source,
      author: child.author || asset.author,
      license: child.license || asset.license,
      notes: child.notes || asset.notes,
    });
  }
  return { scenery };
}
