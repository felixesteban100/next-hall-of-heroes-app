import type {
  AbstractMesh,
  AnimationGroup,
  AssetContainer,
  Node,
  Skeleton,
  TransformNode,
} from "@babylonjs/core";
import { Scene, SceneLoader } from "@babylonjs/core";
import type { Scene as BabylonScene } from "@babylonjs/core";
import "@babylonjs/loaders/glTF";

/**
 * Scene-scoped GLB/GLTF AssetContainer cache.
 *
 * One container is loaded per absolute URL + version per scene. Each placement
 * gets its own cloned nodes, skeletons and animation groups through
 * AssetContainer.instantiateModelsToScene. Geometry, textures and default
 * materials stay shared and read-only. Removing one instance never disposes
 * shared container resources. A record is evictable only when no instance,
 * pin or waiter uses it.
 */

export type LevelAssetInstance = {
  url: string;
  key: string;
  rootNodes: Node[];
  meshes: AbstractMesh[];
  transformNodes: TransformNode[];
  skeletons: Skeleton[];
  animationGroups: AnimationGroup[];
  dispose: () => void;
};

type CacheOwner = object;

type AssetRecord = {
  key: string;
  url: string;
  version: string;
  promise: Promise<AssetContainer>;
  container: AssetContainer | null;
  state: "loading" | "ready" | "error";
  instances: Set<LevelAssetInstance>;
  owners: Set<CacheOwner>;
  pinnedBy: Set<CacheOwner>;
  waiters: number;
  bytes: number;
  lastUsed: number;
  evicted: boolean;
};

type SceneBucket = {
  scene: BabylonScene;
  records: Map<string, AssetRecord>;
  disposeObserver: ReturnType<Scene["onDisposeObservable"]["add"]> | null;
};

const sceneBuckets = new WeakMap<BabylonScene, SceneBucket>();
const activeBuckets = new Set<SceneBucket>();

const MAX_CONTAINERS_PER_SCENE = 64;
const MAX_CACHED_ESTIMATED_BYTES = 256 * 1024 * 1024;

let activeInstanceCount = 0;

function getSceneBucket(scene: BabylonScene): SceneBucket {
  const existing = sceneBuckets.get(scene);
  if (existing) return existing;
  const bucket: SceneBucket = { scene, records: new Map(), disposeObserver: null };
  sceneBuckets.set(scene, bucket);
  activeBuckets.add(bucket);
  try {
    bucket.disposeObserver = scene.onDisposeObservable.add(() => {
      disposeBucket(bucket);
    });
  } catch {
    // Scene observables may already be gone during teardown.
  }
  return bucket;
}

function splitModelUrl(modelUrl: string): { absoluteUrl: string; rootUrl: string; fileName: string; extension: string } {
  const base = typeof window !== "undefined" ? window.location.href : "http://localhost/";
  const parsed = new URL(modelUrl, base);
  const pathName = parsed.pathname.slice(parsed.pathname.lastIndexOf("/") + 1);
  const fileName = decodeURIComponent(pathName) + parsed.search;
  const rootUrl = parsed.href.slice(0, parsed.href.lastIndexOf("/") + 1);
  const extension = parsed.pathname.toLowerCase().endsWith(".gltf") ? ".gltf" : ".glb";
  return { absoluteUrl: parsed.href, rootUrl, fileName, extension };
}

function disposeRecordContainer(record: AssetRecord): void {
  const container = record.container;
  record.container = null;
  if (!container) return;
  try {
    container.dispose();
  } catch {
    // Disposal is idempotent during scene teardown.
  }
}

function evictRecord(bucket: SceneBucket, record: AssetRecord): boolean {
  if (record.instances.size > 0 || record.pinnedBy.size > 0 || record.waiters > 0) return false;
  bucket.records.delete(record.key);
  record.evicted = true;
  record.state = "error";
  for (const owner of [...record.owners]) {
    bucket.records.delete(record.key);
    ownerHandles.get(owner)?.delete(record.key);
  }
  record.owners.clear();
  disposeRecordContainer(record);
  return true;
}

const ownerHandles = new WeakMap<CacheOwner, Set<string>>();

function pruneBucket(bucket: SceneBucket): void {
  const ready = [...bucket.records.values()]
    .filter(record => record.state === "ready" && record.container && !record.evicted && record.waiters === 0)
    .sort((a, b) => a.lastUsed - b.lastUsed);
  let count = bucket.records.size;
  let bytes = ready.reduce((sum, record) => sum + record.bytes, 0);
  for (const record of ready) {
    if (count <= MAX_CONTAINERS_PER_SCENE && bytes <= MAX_CACHED_ESTIMATED_BYTES) break;
    if (record.instances.size > 0 || record.pinnedBy.size > 0) continue;
    if (evictRecord(bucket, record)) {
      count -= 1;
      bytes -= record.bytes;
    }
  }
}

function disposeBucket(bucket: SceneBucket): void {
  if (bucket.disposeObserver) {
    try {
      bucket.scene.onDisposeObservable.remove(bucket.disposeObserver);
    } catch {
      // Ignore teardown errors.
    }
    bucket.disposeObserver = null;
  }
  for (const record of [...bucket.records.values()]) {
    for (const instance of [...record.instances]) {
      try {
        instance.dispose();
      } catch {
        // Best effort during scene teardown.
      }
    }
    record.instances.clear();
    record.evicted = true;
    disposeRecordContainer(record);
    record.owners.clear();
    record.pinnedBy.clear();
  }
  bucket.records.clear();
  activeBuckets.delete(bucket);
  sceneBuckets.delete(bucket.scene);
}

function ensureRecord(
  scene: BabylonScene,
  modelUrl: string,
  version = "auto",
  owner?: CacheOwner,
): AssetRecord {
  const bucket = getSceneBucket(scene);
  const { absoluteUrl, rootUrl, fileName, extension } = splitModelUrl(modelUrl);
  const cleanVersion = version.trim() || "auto";
  const key = `${absoluteUrl}|${cleanVersion}`;
  let record = bucket.records.get(key);
  if (record?.evicted) {
    bucket.records.delete(key);
    record = undefined;
  }
  if (record) {
    record.waiters += 1;
    record.lastUsed = Date.now();
    if (owner) {
      record.owners.add(owner);
      let handles = ownerHandles.get(owner);
      if (!handles) {
        handles = new Set();
        ownerHandles.set(owner, handles);
      }
      handles.add(key);
    }
    return record;
  }
  const created: AssetRecord = {
    key,
    url: absoluteUrl,
    version: cleanVersion,
    promise: Promise.resolve(null as unknown as AssetContainer),
    container: null,
    state: "loading",
    instances: new Set(),
    owners: new Set(owner ? [owner] : []),
    pinnedBy: new Set(),
    waiters: 1,
    bytes: 0,
    lastUsed: Date.now(),
    evicted: false,
  };
  if (owner) {
    let handles = ownerHandles.get(owner);
    if (!handles) {
      handles = new Set();
      ownerHandles.set(owner, handles);
    }
    handles.add(key);
  }
  record = created;
  bucket.records.set(key, record);
  const loadPromise = (async () => {
    if (scene.isDisposed) throw new Error("Scene is disposed.");
    try {
      const container = await SceneLoader.LoadAssetContainerAsync(
        rootUrl,
        fileName,
        scene,
        undefined,
        extension,
      );
      return container;
    } catch (error) {
      throw error;
    }
  })();
  record.promise = loadPromise;
  loadPromise.then(
    container => {
      if (created.evicted || scene.isDisposed) {
        try {
          container.dispose();
        } catch {
          // Teardown best effort.
        }
        return;
      }
      created.container = container;
      created.state = "ready";
      created.lastUsed = Date.now();
      let estimate = 0;
      for (const mesh of container.meshes) {
        try {
          const vertices = mesh.getTotalVertices();
          estimate += Math.max(1024, vertices * 64);
        } catch {
          estimate += 1024;
        }
      }
      for (const texture of container.textures) {
        try {
          const size = texture.getSize();
          estimate += Math.max(4096, size.width * size.height * 4);
        } catch {
          estimate += 4096;
        }
      }
      created.bytes = estimate;
      pruneBucket(bucket);
    },
    () => {
      if (created.evicted) return;
      created.state = "error";
      created.evicted = true;
      bucket.records.delete(key);
      for (const ownerItem of created.owners) {
        ownerHandles.get(ownerItem)?.delete(key);
      }
    },
  );
  return record;
}

export async function instantiateLevelAsset(
  scene: BabylonScene,
  modelUrl: string,
  options: { version?: string; owner?: CacheOwner; isCancelled?: () => boolean } = {},
): Promise<LevelAssetInstance> {
  if (scene.isDisposed) throw new Error("Scene is disposed.");
  const record = ensureRecord(scene, modelUrl, options.version, options.owner);
  let container: AssetContainer;
  try {
    container = await record.promise;
  } catch (error) {
    record.waiters = Math.max(0, record.waiters - 1);
    if (record.instances.size === 0 && record.pinnedBy.size === 0 && record.waiters === 0) {
      const bucket = getSceneBucket(scene);
      if (bucket.records.get(record.key) === record) evictRecord(bucket, record);
    }
    throw error;
  }
  record.waiters = Math.max(0, record.waiters - 1);
  if (record.evicted || scene.isDisposed || !record.container) {
    throw new Error("Environment asset was disposed before it could be used.");
  }
  if (options.isCancelled?.()) {
    record.lastUsed = Date.now();
    pruneBucket(getSceneBucket(scene));
    throw new DOMException("Asset load cancelled.", "AbortError");
  }
  const entries = container.instantiateModelsToScene(name => name, false, { doNotInstantiate: true });
  const allNodes: Node[] = [];
  const seen = new Set<number>();
  const addNode = (node: Node) => {
    if (seen.has(node.uniqueId)) return;
    seen.add(node.uniqueId);
    allNodes.push(node);
  };
  for (const root of entries.rootNodes) {
    addNode(root);
    for (const node of root.getDescendants()) addNode(node);
  }
  const meshes = allNodes.filter((node): node is AbstractMesh => node instanceof Object && (node as AbstractMesh).getClassName?.() !== "TransformNode" && "getTotalVertices" in node) as AbstractMesh[];
  const transformNodes = allNodes.filter((node): node is TransformNode => !(node as unknown as AbstractMesh).getTotalVertices && "getChildren" in node) as TransformNode[];
  const instance: LevelAssetInstance = {
    url: record.url,
    key: record.key,
    rootNodes: entries.rootNodes,
    meshes,
    transformNodes,
    skeletons: entries.skeletons,
    animationGroups: entries.animationGroups,
    dispose: () => undefined,
  };
  let disposed = false;
  instance.dispose = () => {
    if (disposed) return;
    disposed = true;
    record.instances.delete(instance);
    activeInstanceCount = Math.max(0, activeInstanceCount - 1);
    for (const group of instance.animationGroups) {
      try {
        group.stop();
        group.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    for (const skeleton of instance.skeletons) {
      try {
        skeleton.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    try {
      entries.dispose();
    } catch {
      // Entries may already be disposed by scene teardown.
    }
    for (const mesh of instance.meshes) {
      try {
        if (!mesh.isDisposed()) mesh.dispose(false, false);
      } catch {
        // Best effort.
      }
    }
    for (const node of instance.transformNodes) {
      try {
        if (!node.isDisposed()) node.dispose(false);
      } catch {
        // Best effort.
      }
    }
    record.lastUsed = Date.now();
    if (!record.evicted) pruneBucket(getSceneBucket(scene));
  };
  record.instances.add(instance);
  activeInstanceCount += 1;
  record.lastUsed = Date.now();
  return instance;
}

/** Keep a container warm while a prefab/tool expects to reuse it. */
export function pinLevelAsset(scene: BabylonScene, modelUrl: string, version = "auto", owner: CacheOwner = {}): () => void {
  const record = ensureRecord(scene, modelUrl, version, owner);
  record.waiters = Math.max(0, record.waiters - 1);
  record.pinnedBy.add(owner);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    record.pinnedBy.delete(owner);
    if (!record.evicted) pruneBucket(getSceneBucket(scene));
  };
}

export function releaseLevelAssetOwner(scene: BabylonScene, owner: CacheOwner): void {
  const bucket = sceneBuckets.get(scene);
  if (!bucket) return;
  const keys = ownerHandles.get(owner);
  if (keys) {
    for (const key of [...keys]) {
      const record = bucket.records.get(key);
      if (!record) continue;
      record.owners.delete(owner);
      record.pinnedBy.delete(owner);
      if (record.instances.size === 0 && record.owners.size === 0 && record.pinnedBy.size === 0 && record.waiters === 0) {
        // Keep ready containers for reuse; LRU budget handles eviction.
        record.lastUsed = Date.now();
      }
    }
    keys.clear();
  }
  pruneBucket(bucket);
}

export function disposeSceneAssetCache(scene: BabylonScene): void {
  const bucket = sceneBuckets.get(scene);
  if (bucket) disposeBucket(bucket);
}

export function getLevelAssetCacheStats(): { scenes: number; records: number; instances: number } {
  let records = 0;
  for (const bucket of activeBuckets) records += bucket.records.size;
  return { scenes: activeBuckets.size, records, instances: activeInstanceCount };
}
