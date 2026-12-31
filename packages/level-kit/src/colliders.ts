import type { Collider2D } from "./collision";

/**
 * Uniform-grid spatial hash for 2D colliders. Built lazily once per collider
 * array and reused by movement, sweep, spawn and navigation code.
 */
export class ColliderIndex {
  private readonly cells = new Map<string, Collider2D[]>();
  private readonly seen = new Set<Collider2D>();

  constructor(
    readonly colliders: ReadonlyArray<Collider2D>,
    readonly cellSize = 6,
  ) {
    for (const collider of colliders) {
      const bounds = colliderBounds(collider);
      const minX = Math.floor(bounds.minX / this.cellSize);
      const maxX = Math.floor(bounds.maxX / this.cellSize);
      const minZ = Math.floor(bounds.minZ / this.cellSize);
      const maxZ = Math.floor(bounds.maxZ / this.cellSize);
      const cellCount = Math.max(1, (maxX - minX + 1) * (maxZ - minZ + 1));
      if (cellCount > 4096) {
        // Very large collider: keep it in a fallback list queried every time.
        this.large.push(collider);
        continue;
      }
      for (let x = minX; x <= maxX; x += 1) {
        for (let z = minZ; z <= maxZ; z += 1) {
          const key = `${x}:${z}`;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(collider);
          else this.cells.set(key, [collider]);
        }
      }
    }
  }

  private readonly large: Collider2D[] = [];

  query(minX: number, minZ: number, maxX: number, maxZ: number): Collider2D[] {
    this.seen.clear();
    const result: Collider2D[] = [];
    const add = (collider: Collider2D) => {
      if (this.seen.has(collider)) return;
      this.seen.add(collider);
      result.push(collider);
    };
    for (const collider of this.large) add(collider);
    const cellMinX = Math.floor(minX / this.cellSize);
    const cellMaxX = Math.floor(maxX / this.cellSize);
    const cellMinZ = Math.floor(minZ / this.cellSize);
    const cellMaxZ = Math.floor(maxZ / this.cellSize);
    if ((cellMaxX - cellMinX + 1) * (cellMaxZ - cellMinZ + 1) > 256) {
      for (const collider of this.colliders) add(collider);
      return result;
    }
    for (let x = cellMinX; x <= cellMaxX; x += 1) {
      for (let z = cellMinZ; z <= cellMaxZ; z += 1) {
        const bucket = this.cells.get(`${x}:${z}`);
        if (!bucket) continue;
        for (const collider of bucket) add(collider);
      }
    }
    return result;
  }

  queryCircle(x: number, z: number, radius: number): Collider2D[] {
    return this.query(x - radius, z - radius, x + radius, z + radius);
  }
}

export type ColliderBounds = { minX: number; minZ: number; maxX: number; maxZ: number };

export function colliderBounds(collider: Collider2D): ColliderBounds {
  if (collider.shape === "circle") {
    return {
      minX: collider.x - collider.radius,
      minZ: collider.z - collider.radius,
      maxX: collider.x + collider.radius,
      maxZ: collider.z + collider.radius,
    };
  }
  if (collider.shape === "box") {
    const cos = Math.abs(Math.cos(collider.rotation));
    const sin = Math.abs(Math.sin(collider.rotation));
    const halfX = cos * collider.halfWidth + sin * collider.halfDepth;
    const halfZ = sin * collider.halfWidth + cos * collider.halfDepth;
    return {
      minX: collider.x - halfX,
      minZ: collider.z - halfZ,
      maxX: collider.x + halfX,
      maxZ: collider.z + halfZ,
    };
  }
  const cos = Math.cos(collider.rotation);
  const sin = Math.sin(collider.rotation);
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const point of collider.points) {
    const wx = collider.x + point.x * cos + point.z * sin;
    const wz = collider.z - point.x * sin + point.z * cos;
    minX = Math.min(minX, wx);
    maxX = Math.max(maxX, wx);
    minZ = Math.min(minZ, wz);
    maxZ = Math.max(maxZ, wz);
  }
  if (!Number.isFinite(minX)) return { minX: collider.x, minZ: collider.z, maxX: collider.x, maxZ: collider.z };
  return { minX, minZ, maxX, maxZ };
}

const indexCache = new WeakMap<ReadonlyArray<Collider2D>, ColliderIndex>();

export function getColliderIndex(colliders: ReadonlyArray<Collider2D>): ColliderIndex | null {
  if (colliders.length <= 16) return null;
  const cached = indexCache.get(colliders);
  if (cached) return cached;
  const index = new ColliderIndex(colliders);
  indexCache.set(colliders, index);
  return index;
}
