import {
  clampLineToBounds,
  clampPointToBounds,
  isPointInsideBounds,
  rotateLocalToWorld,
  rotateWorldToLocal,
} from "./bounds";
import { getColliderIndex } from "./colliders";
import type { ArenaBounds, RealtimeEnvironmentDefinition, Vec2 } from "./types";

/**
 * Shared pure 2D collision helpers for characters, enemies and field objects.
 * Colliders live on the XZ ground plane. Characters are circles with a body
 * radius. Box and convex polygon colliders rotate by a world yaw angle.
 */

export type CircleCollider = {
  id: string;
  shape: "circle";
  x: number;
  z: number;
  radius: number;
  blocksMovement: boolean;
};

export type BoxCollider = {
  id: string;
  shape: "box";
  x: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
  rotation: number;
  blocksMovement: boolean;
};

export type PolygonCollider = {
  id: string;
  shape: "polygon";
  x: number;
  z: number;
  /** Convex polygon points in world-scale local space around the collider origin. */
  points: Vec2[];
  rotation: number;
  blocksMovement: boolean;
};

export type Collider2D = CircleCollider | BoxCollider | PolygonCollider;

export type MovementResult = {
  position: Vec2;
  blocked: boolean;
  hitBoundary: boolean;
  hitCollider: boolean;
};

/** Backwards-compatible circle obstacle shape used by the old runtime code. */
export type LegacyObstacle = { id?: string; x: number; z: number; radius: number };

function candidateColliders(colliders: ReadonlyArray<Collider2D>, minX: number, minZ: number, maxX: number, maxZ: number): ReadonlyArray<Collider2D> {
  const index = getColliderIndex(colliders);
  return index ? index.query(minX, minZ, maxX, maxZ) : colliders;
}

/**
 * Build world-space colliders from visible scenery with an enabled collider.
 * Object scale is applied per local axis; compound collider local offset and
 * rotation are transformed by the object transform, matching the Babylon mesh.
 * Gameplay collision does not depend on editor-only hidden/locked flags.
 */
export function collidersFromDefinition(definition: RealtimeEnvironmentDefinition): Collider2D[] {
  const colliders: Collider2D[] = [];
  const items = Array.isArray(definition.scenery) ? definition.scenery : [];
  for (const item of items) {
    const list = Array.isArray(item.colliders) && item.colliders.length ? item.colliders : [item.collider];
    const yaw = item.rotation[1];
    for (let colliderIndex = 0; colliderIndex < list.length; colliderIndex += 1) {
      const collider = list[colliderIndex];
      if (!collider || !collider.enabled || !collider.blocksMovement) continue;
      const id = `${item.id}:${colliderIndex}`;
      const offset = collider.offset ?? [0, 0];
      const offsetX = offset[0] * item.scale[0];
      const offsetZ = offset[1] * item.scale[2];
      const worldOffset = rotateLocalToWorld(offsetX, offsetZ, yaw);
      const x = item.position[0] + worldOffset.x;
      const z = item.position[2] + worldOffset.z;
      if (collider.shape === "box") {
        const width = Math.max(0.01, collider.width ?? 1);
        const depth = Math.max(0.01, collider.depth ?? 1);
        colliders.push({
          id,
          shape: "box",
          x,
          z,
          halfWidth: (width * Math.abs(item.scale[0])) / 2,
          halfDepth: (depth * Math.abs(item.scale[2])) / 2,
          rotation: yaw + (collider.rotation ?? 0),
          blocksMovement: true,
        });
      } else if (collider.shape === "polygon" && Array.isArray(collider.points) && collider.points.length >= 3) {
        const points = collider.points.map(([px, pz]) => ({
          x: px * Math.abs(item.scale[0]),
          z: pz * Math.abs(item.scale[2]),
        }));
        colliders.push({
          id,
          shape: "polygon",
          x,
          z,
          points,
          rotation: yaw + (collider.rotation ?? 0),
          blocksMovement: true,
        });
      } else {
        const radius = Math.max(0.01, collider.radius ?? item.collisionRadius ?? 0.75);
        colliders.push({
          id,
          shape: "circle",
          x,
          z,
          radius: radius * Math.max(Math.abs(item.scale[0]), Math.abs(item.scale[2])),
          blocksMovement: true,
        });
      }
    }
  }
  return colliders;
}

export function legacyObstaclesFromColliders(colliders: ReadonlyArray<Collider2D>): LegacyObstacle[] {
  return colliders
    .filter((collider): collider is CircleCollider => collider.shape === "circle")
    .map(collider => ({ id: collider.id, x: collider.x, z: collider.z, radius: collider.radius }));
}

/** Approximate radius of a collider for steering and debug helpers. */
export function colliderBoundingRadius(collider: Collider2D): number {
  if (collider.shape === "circle") return collider.radius;
  if (collider.shape === "box") return Math.hypot(collider.halfWidth, collider.halfDepth);
  return collider.points.reduce((max, point) => Math.max(max, Math.hypot(point.x, point.z)), 0);
}

function transformPolygonPoint(collider: PolygonCollider, point: Vec2): Vec2 {
  const world = rotateLocalToWorld(point.x, point.z, collider.rotation);
  return { x: collider.x + world.x, z: collider.z + world.z };
}

function pointInPolygonLocal(point: Vec2, points: ReadonlyArray<Vec2>): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    const intersects = (a.z > point.z) !== (b.z > point.z)
      && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z || 1e-12) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function closestPointOnPolygon(collider: PolygonCollider, localPoint: Vec2): { point: Vec2; edgeIndex: number; inside: boolean } {
  const points = collider.points;
  let bestPoint: Vec2 = { x: points[0].x, z: points[0].z };
  let bestDistance = Number.POSITIVE_INFINITY;
  let edgeIndex = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    let t = 0;
    if (lengthSquared > 1e-12) {
      t = Math.max(0, Math.min(1, ((localPoint.x - a.x) * dx + (localPoint.z - a.z) * dz) / lengthSquared));
    }
    const point = { x: a.x + dx * t, z: a.z + dz * t };
    const distance = Math.hypot(localPoint.x - point.x, localPoint.z - point.z);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestPoint = point;
      edgeIndex = index;
    }
  }
  return { point: bestPoint, edgeIndex, inside: pointInPolygonLocal(localPoint, points) };
}

function polygonOutwardNormal(collider: PolygonCollider, edgeIndex: number, localPoint: Vec2): Vec2 {
  const points = collider.points;
  const a = points[edgeIndex];
  const b = points[(edgeIndex + 1) % points.length];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  let nx = dz / length;
  let nz = -dx / length;
  // Ensure the normal points from the edge toward the outside.
  const centerInsideTest = { x: localPoint.x + nx * 0.001, z: localPoint.z + nz * 0.001 };
  if (pointInPolygonLocal(centerInsideTest, points)) {
    nx = -nx;
    nz = -nz;
  }
  return { x: nx, z: nz };
}

/** True when the circle at position overlaps the collider. */
export function circleHitsCollider(position: Vec2, radius: number, collider: Collider2D): boolean {
  if (!collider.blocksMovement) return false;
  if (collider.shape === "circle") {
    const clearance = collider.radius + radius;
    return Math.hypot(position.x - collider.x, position.z - collider.z) < clearance - 1e-4;
  }
  if (collider.shape === "box") {
    const local = rotateWorldToLocal(position.x - collider.x, position.z - collider.z, collider.rotation);
    const clampedX = Math.max(-collider.halfWidth, Math.min(collider.halfWidth, local.x));
    const clampedZ = Math.max(-collider.halfDepth, Math.min(collider.halfDepth, local.z));
    const dx = local.x - clampedX;
    const dz = local.z - clampedZ;
    return dx * dx + dz * dz < Math.max(0, radius - 1e-4) ** 2;
  }
  const local = rotateWorldToLocal(position.x - collider.x, position.z - collider.z, collider.rotation);
  if (pointInPolygonLocal(local, collider.points)) return true;
  const closest = closestPointOnPolygon(collider, local);
  return Math.hypot(local.x - closest.point.x, local.z - closest.point.z) < Math.max(0, radius - 1e-4);
}

export function isCircleBlocked(
  position: Vec2,
  radius: number,
  colliders: ReadonlyArray<Collider2D>,
): boolean {
  const nearby = candidateColliders(colliders, position.x - radius, position.z - radius, position.x + radius, position.z + radius);
  for (const collider of nearby) {
    if (circleHitsCollider(position, radius, collider)) return true;
  }
  return false;
}

/** True when the circle is blocked by bounds or any collider. */
export function isCirclePositionBlocked(
  position: Vec2,
  radius: number,
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
): boolean {
  return !isPointInsideBounds(bounds, position, radius) || isCircleBlocked(position, radius, colliders);
}

/**
 * Push a circle out of one collider. Returns the new position and whether a
 * push happened. The tie-break for a circle exactly at a center is
 * deterministic so characters never become stuck on an exact overlap.
 */
export function pushCircleOutOfCollider(
  position: Vec2,
  radius: number,
  collider: Collider2D,
): { position: Vec2; pushed: boolean } {
  if (!collider.blocksMovement) return { position: { x: position.x, z: position.z }, pushed: false };
  if (collider.shape === "circle") {
    const minimum = collider.radius + radius;
    let dx = position.x - collider.x;
    let dz = position.z - collider.z;
    let distance = Math.hypot(dx, dz);
    if (distance >= minimum - 1e-6) return { position: { x: position.x, z: position.z }, pushed: false };
    if (distance < 1e-6) {
      dx = 1;
      dz = 0;
      distance = 1;
    }
    return {
      position: {
        x: collider.x + (dx / distance) * minimum,
        z: collider.z + (dz / distance) * minimum,
      },
      pushed: true,
    };
  }
  if (collider.shape === "box") {
    const local = rotateWorldToLocal(position.x - collider.x, position.z - collider.z, collider.rotation);
    const closestX = Math.max(-collider.halfWidth, Math.min(collider.halfWidth, local.x));
    const closestZ = Math.max(-collider.halfDepth, Math.min(collider.halfDepth, local.z));
    const dx = local.x - closestX;
    const dz = local.z - closestZ;
    const distance = Math.hypot(dx, dz);
    if (distance >= radius - 1e-6) return { position: { x: position.x, z: position.z }, pushed: false };
    let nextX = local.x;
    let nextZ = local.z;
    if (distance > 1e-6) {
      nextX = closestX + (dx / distance) * radius;
      nextZ = closestZ + (dz / distance) * radius;
    } else {
      const toLeft = local.x + collider.halfWidth;
      const toRight = collider.halfWidth - local.x;
      const toTop = local.z + collider.halfDepth;
      const toBottom = collider.halfDepth - local.z;
      const minimum = Math.min(toLeft, toRight, toTop, toBottom);
      if (minimum === toLeft) nextX = -collider.halfWidth - radius;
      else if (minimum === toRight) nextX = collider.halfWidth + radius;
      else if (minimum === toTop) nextZ = -collider.halfDepth - radius;
      else nextZ = collider.halfDepth + radius;
    }
    const world = rotateLocalToWorld(nextX, nextZ, collider.rotation);
    return {
      position: { x: collider.x + world.x, z: collider.z + world.z },
      pushed: true,
    };
  }
  // Convex polygon collider.
  const local = rotateWorldToLocal(position.x - collider.x, position.z - collider.z, collider.rotation);
  const closest = closestPointOnPolygon(collider, local);
  const distance = Math.hypot(local.x - closest.point.x, local.z - closest.point.z);
  if (!closest.inside && distance >= radius - 1e-6) {
    return { position: { x: position.x, z: position.z }, pushed: false };
  }
  let nextLocal: Vec2;
  if (closest.inside) {
    const normal = polygonOutwardNormal(collider, closest.edgeIndex, local);
    nextLocal = {
      x: closest.point.x + normal.x * radius,
      z: closest.point.z + normal.z * radius,
    };
  } else if (distance > 1e-6) {
    nextLocal = {
      x: closest.point.x + ((local.x - closest.point.x) / distance) * radius,
      z: closest.point.z + ((local.z - closest.point.z) / distance) * radius,
    };
  } else {
    const normal = polygonOutwardNormal(collider, closest.edgeIndex, local);
    nextLocal = {
      x: closest.point.x + normal.x * radius,
      z: closest.point.z + normal.z * radius,
    };
  }
  const world = rotateLocalToWorld(nextLocal.x, nextLocal.z, collider.rotation);
  return {
    position: { x: collider.x + world.x, z: collider.z + world.z },
    pushed: true,
  };
}

/**
 * Resolve bounds and collider overlap for a character circle. Runs a few
 * deterministic iterations so corners and touching colliders settle cleanly.
 */
export function resolveCircleWorld(
  position: Vec2,
  radius: number,
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
): Vec2 {
  let current = { x: position.x, z: position.z };
  for (let iteration = 0; iteration < 3; iteration += 1) {
    let changed = false;
    const nearby = candidateColliders(colliders, current.x - radius, current.z - radius, current.x + radius, current.z + radius);
    for (const collider of nearby) {
      const result = pushCircleOutOfCollider(current, radius, collider);
      if (result.pushed) {
        current = result.position;
        changed = true;
      }
    }
    const clamped = clampPointToBounds(bounds, current, radius);
    if (Math.hypot(clamped.x - current.x, clamped.z - current.z) > 1e-7) {
      current = clamped;
      changed = true;
    }
    if (!changed) break;
  }
  return current;
}

/**
 * Sweep a character circle along a direction until the first collider contact
 * or bounds edge. Returns the maximum safe travel distance. Used by dash and
 * teleport probes; collision is checked in small substeps so thin props are
 * not tunneled through.
 */
export function sweepCircleColliders(
  start: Vec2,
  direction: Vec2,
  maxDistance: number,
  radius: number,
  colliders: ReadonlyArray<Collider2D>,
): number {
  const length = Math.hypot(direction.x, direction.z);
  if (length < 1e-9 || maxDistance <= 0) return 0;
  const dirX = direction.x / length;
  const dirZ = direction.z / length;
  const endX = start.x + dirX * maxDistance;
  const endZ = start.z + dirZ * maxDistance;
  const nearby = candidateColliders(
    colliders,
    Math.min(start.x, endX) - radius,
    Math.min(start.z, endZ) - radius,
    Math.max(start.x, endX) + radius,
    Math.max(start.z, endZ) + radius,
  );
  const blockedAt = (x: number, z: number) => {
    for (const collider of nearby) {
      if (circleHitsCollider({ x, z }, radius, collider)) return true;
    }
    return false;
  };
  const step = 0.04;
  let safe = 0;
  let guard = 0;
  const guardLimit = Math.max(2000, Math.ceil(maxDistance / step) + 64);
  while (safe < maxDistance - 1e-9 && guard < guardLimit) {
    guard += 1;
    const next = Math.min(maxDistance, safe + step);
    const point = { x: start.x + dirX * next, z: start.z + dirZ * next };
    if (blockedAt(point.x, point.z)) {
      let low = safe;
      let high = next;
      for (let iteration = 0; iteration < 8; iteration += 1) {
        const mid = (low + high) / 2;
        if (blockedAt(start.x + dirX * mid, start.z + dirZ * mid)) high = mid;
        else low = mid;
      }
      return Math.max(0, low);
    }
    safe = next;
  }
  return Math.min(maxDistance, safe);
}

/** Maximum safe travel along a direction for a circle against bounds and colliders. */
export function clampLineToWorld(
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
  start: Vec2,
  direction: Vec2,
  maxDistance: number,
  radius: number,
): { distance: number; boundaryLimited: boolean; colliderLimited: boolean } {
  const boundaryDistance = clampLineToBounds(bounds, start, direction, maxDistance, radius);
  const colliderDistance = sweepCircleColliders(start, direction, maxDistance, radius, colliders);
  const distance = Math.min(boundaryDistance, colliderDistance);
  return {
    distance: Math.max(0, distance),
    boundaryLimited: boundaryDistance <= colliderDistance + 1e-6 && boundaryDistance < maxDistance - 1e-4,
    colliderLimited: colliderDistance < boundaryDistance - 1e-6 && colliderDistance < maxDistance - 1e-4,
  };
}

/**
 * Move a character circle with substeps, clamping to bounds, pushing out of
 * colliders and sliding along walls naturally through the push-out response.
 * When a corner blocks forward progress, axis-separated attempts pick the
 * larger safe slide so heroes do not stick on wall seams.
 */
export function moveCircleWithCollisions(
  start: Vec2,
  delta: Vec2,
  radius: number,
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
  maxStep = 0.08,
): MovementResult {
  const length = Math.hypot(delta.x, delta.z);
  if (length < 1e-9) {
    const resolved = resolveCircleWorld(start, radius, bounds, colliders);
    return { position: resolved, blocked: false, hitBoundary: false, hitCollider: false };
  }
  const steps = Math.max(1, Math.ceil(length / Math.max(0.02, maxStep)));
  const stepX = delta.x / steps;
  const stepZ = delta.z / steps;
  const stepLength = Math.hypot(stepX, stepZ);
  let position = resolveCircleWorld(start, radius, bounds, colliders);
  let hitBoundary = false;
  let hitCollider = false;
  let blocked = false;

  for (let index = 0; index < steps; index += 1) {
    const candidate = { x: position.x + stepX, z: position.z + stepZ };
    if (isCircleBlocked(candidate, radius, colliders)) hitCollider = true;
    const clamped = clampPointToBounds(bounds, candidate, radius);
    if (Math.hypot(clamped.x - candidate.x, clamped.z - candidate.z) > 1e-6) hitBoundary = true;
    let next = resolveCircleWorld(candidate, radius, bounds, colliders);
    let moved = Math.hypot(next.x - position.x, next.z - position.z);
    if (hitCollider && moved < stepLength * 0.35) {
      // Try sliding along each world axis and keep the larger safe progress.
      const axisCandidates = [
        { x: stepX, z: 0 },
        { x: 0, z: stepZ },
      ];
      for (const axis of axisCandidates) {
        const axisCandidate = { x: position.x + axis.x, z: position.z + axis.z };
        const axisResolved = resolveCircleWorld(axisCandidate, radius, bounds, colliders);
        const axisMoved = Math.hypot(axisResolved.x - position.x, axisResolved.z - position.z);
        if (axisMoved > moved + 1e-4) {
          next = axisResolved;
          moved = axisMoved;
        }
      }
    }
    if (moved < 1e-7) {
      blocked = true;
      next = position;
      break;
    }
    if (moved > stepLength * 1.75 + 1e-4) {
      const ratio = (stepLength * 1.75) / moved;
      next = {
        x: position.x + (next.x - position.x) * ratio,
        z: position.z + (next.z - position.z) * ratio,
      };
      next = clampPointToBounds(bounds, next, radius);
    }
    position = next;
  }
  return { position, blocked, hitBoundary, hitCollider };
}

/** Find a safe nearby teleport destination around a blocked point. */
export function findNearbyClearPosition(
  desired: Vec2,
  radius: number,
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
  maxOffset = 1.6,
): Vec2 | null {
  if (!isCirclePositionBlocked(desired, radius, bounds, colliders)) return { x: desired.x, z: desired.z };
  const rings = [0.35, 0.7, 1.05, 1.4, maxOffset];
  for (const ring of rings) {
    if (ring > maxOffset + 1e-6) break;
    for (let index = 0; index < 12; index += 1) {
      const angle = (index / 12) * Math.PI * 2;
      const candidate = { x: desired.x + Math.cos(angle) * ring, z: desired.z + Math.sin(angle) * ring };
      if (!isCirclePositionBlocked(candidate, radius, bounds, colliders)) return candidate;
    }
  }
  return null;
}

/** Clamp a position to bounds and then push it clear of movement-blocking colliders. */
export function clampCircleToWorld(
  position: Vec2,
  radius: number,
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
): Vec2 {
  return resolveCircleWorld(position, radius, bounds, colliders);
}

export function clampLineToBoundsCompat(
  bounds: ArenaBounds,
  start: Vec2,
  direction: Vec2,
  maxDistance: number,
  radius: number,
): number {
  return clampLineToBounds(bounds, start, direction, maxDistance, radius);
}

/** Convex hull of a collider's points, useful for debug overlays. */
export function colliderWorldPoints(collider: Collider2D): Vec2[] {
  if (collider.shape === "circle") {
    return Array.from({ length: 16 }, (_, index) => {
      const angle = (index / 16) * Math.PI * 2;
      return { x: collider.x + Math.cos(angle) * collider.radius, z: collider.z + Math.sin(angle) * collider.radius };
    });
  }
  if (collider.shape === "box") {
    const corners: Array<[number, number]> = [
      [-collider.halfWidth, -collider.halfDepth],
      [collider.halfWidth, -collider.halfDepth],
      [collider.halfWidth, collider.halfDepth],
      [-collider.halfWidth, collider.halfDepth],
    ];
    return corners.map(([x, z]) => {
      const world = rotateLocalToWorld(x, z, collider.rotation);
      return { x: collider.x + world.x, z: collider.z + world.z };
    });
  }
  return collider.points.map(point => transformPolygonPoint(collider, point));
}
