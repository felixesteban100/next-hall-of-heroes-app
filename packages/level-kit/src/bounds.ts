import type { ArenaBounds, RealtimeEnvironmentDefinition, Vec2, Vec2Tuple } from "./types";

/**
 * Shared pure 2D bounds helpers. The playable area is the inside of the
 * bounds shape in world XZ space. Margins are measured inward from the edge
 * and usually equal the character body radius.
 */

export function rotateLocalToWorld(x: number, z: number, yaw: number): Vec2 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // Matches Babylon Y rotation used by H3D headings: local +Z -> (sin, cos).
  return { x: x * cos + z * sin, z: -x * sin + z * cos };
}

export function rotateWorldToLocal(x: number, z: number, yaw: number): Vec2 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return { x: x * cos - z * sin, z: x * sin + z * cos };
}

export function normalizeBoundsCenter(bounds: ArenaBounds): { x: number; z: number } {
  return { x: bounds.center[0], z: bounds.center[1] };
}

export function polygonWorldPoints(bounds: Extract<ArenaBounds, { shape: "polygon" }>): Vec2[] {
  return bounds.points.map(([x, z]) => ({ x: bounds.center[0] + x, z: bounds.center[1] + z }));
}

/** Largest distance from the bounds center to any edge or vertex. */
export function boundsExtentRadius(bounds: ArenaBounds): number {
  if (bounds.shape === "circle") return bounds.radius;
  if (bounds.shape === "rect") return Math.hypot(bounds.width / 2, bounds.depth / 2);
  return bounds.points.reduce((max, [x, z]) => Math.max(max, Math.hypot(x, z)), 0);
}

export function boundsCenter(bounds: ArenaBounds): Vec2 {
  return { x: bounds.center[0], z: bounds.center[1] };
}

function pointInPolygon(point: Vec2, polygon: Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[index];
    const b = polygon[previous];
    const intersects = (a.z > point.z) !== (b.z > point.z)
      && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z || 1e-12) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonSignedArea(polygon: Vec2[]): number {
  let area = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function closestPointOnSegment(point: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-12) return { point: { x: a.x, z: a.z }, t: 0 };
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return { point: { x: a.x + dx * t, z: a.z + dz * t }, t };
}

function distanceToPolygonEdge(point: Vec2, polygon: Vec2[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const closest = closestPointOnSegment(point, a, b).point;
    best = Math.min(best, Math.hypot(point.x - closest.x, point.z - closest.z));
  }
  return best;
}

/**
 * Clamp a point inside the bounds shape with an inward margin. Points already
 * inside the margin return unchanged. Circle bounds use the exact radial
 * clamp used by the original H3D arena.
 */
export function clampPointToBounds(bounds: ArenaBounds, position: Vec2, margin = 0): Vec2 {
  if (bounds.shape === "circle") {
    const maxRadius = Math.max(0, bounds.radius - margin);
    const dx = position.x - bounds.center[0];
    const dz = position.z - bounds.center[1];
    const radial = Math.hypot(dx, dz);
    if (radial <= maxRadius + 1e-9 || radial < 1e-6) return { x: position.x, z: position.z };
    const scale = maxRadius / radial;
    return { x: bounds.center[0] + dx * scale, z: bounds.center[1] + dz * scale };
  }

  if (bounds.shape === "rect") {
    const halfWidth = Math.max(0, bounds.width / 2 - margin);
    const halfDepth = Math.max(0, bounds.depth / 2 - margin);
    const dx = position.x - bounds.center[0];
    const dz = position.z - bounds.center[1];
    const local = rotateWorldToLocal(dx, dz, bounds.rotation);
    const localX = Math.max(-halfWidth, Math.min(halfWidth, local.x));
    const localZ = Math.max(-halfDepth, Math.min(halfDepth, local.z));
    if (localX === local.x && localZ === local.z) return { x: position.x, z: position.z };
    const world = rotateLocalToWorld(localX, localZ, bounds.rotation);
    return { x: bounds.center[0] + world.x, z: bounds.center[1] + world.z };
  }

  const local = { x: position.x - bounds.center[0], z: position.z - bounds.center[1] };
  const polygon = polygonWorldPoints(bounds).map(point => ({
    x: point.x - bounds.center[0],
    z: point.z - bounds.center[1],
  }));
  if (polygon.length < 3) return { x: bounds.center[0], z: bounds.center[1] };
  const inside = pointInPolygon(local, polygon);
  if (inside && (margin <= 0 || distanceToPolygonEdge(local, polygon) >= margin)) {
    return { x: position.x, z: position.z };
  }
  const orientation = polygonSignedArea(polygon) >= 0 ? 1 : -1;
  let bestPoint: Vec2 | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const closest = closestPointOnSegment(local, a, b);
    const distance = Math.hypot(local.x - closest.point.x, local.z - closest.point.z);
    if (distance >= bestDistance) continue;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const length = Math.hypot(ex, ez) || 1;
    // Interior is on the left side of each edge for counter-clockwise polygons
    // in X/Z coordinates where positive area follows (x*z' - x'*z).
    const nx = (-ez / length) * orientation;
    const nz = (ex / length) * orientation;
    bestPoint = {
      x: closest.point.x + nx * margin,
      z: closest.point.z + nz * margin,
    };
    bestDistance = distance;
  }
  if (!bestPoint) return { x: bounds.center[0], z: bounds.center[1] };
  return { x: bounds.center[0] + bestPoint.x, z: bounds.center[1] + bestPoint.z };
}

/** True when the point is inside the bounds with an inward margin. */
export function isPointInsideBounds(bounds: ArenaBounds, position: Vec2, margin = 0): boolean {
  if (bounds.shape === "circle") {
    const dx = position.x - bounds.center[0];
    const dz = position.z - bounds.center[1];
    return Math.hypot(dx, dz) <= Math.max(0, bounds.radius - margin) + 1e-4;
  }
  if (bounds.shape === "rect") {
    const local = rotateWorldToLocal(
      position.x - bounds.center[0],
      position.z - bounds.center[1],
      bounds.rotation,
    );
    return Math.abs(local.x) <= Math.max(0, bounds.width / 2 - margin) + 1e-4
      && Math.abs(local.z) <= Math.max(0, bounds.depth / 2 - margin) + 1e-4;
  }
  const local = { x: position.x - bounds.center[0], z: position.z - bounds.center[1] };
  const polygon = polygonWorldPoints(bounds).map(point => ({
    x: point.x - bounds.center[0],
    z: point.z - bounds.center[1],
  }));
  if (!pointInPolygon(local, polygon)) return false;
  return margin <= 0 || distanceToPolygonEdge(local, polygon) >= margin - 1e-4;
}

/**
 * Maximum travel distance along a normalized direction before leaving the
 * bounds shape. For circle bounds this solves the exact ray/circle exit.
 */
export function clampLineToBounds(
  bounds: ArenaBounds,
  start: Vec2,
  direction: Vec2,
  maxDistance: number,
  margin = 0,
): number {
  const safeMax = Math.max(0, Number.isFinite(maxDistance) ? maxDistance : 0);
  if (safeMax <= 0) return 0;
  if (bounds.shape === "circle") {
    const radius = Math.max(0, bounds.radius - margin);
    const rx = start.x - bounds.center[0];
    const rz = start.z - bounds.center[1];
    const a = direction.x * direction.x + direction.z * direction.z;
    if (a < 1e-12) return 0;
    const b = 2 * (rx * direction.x + rz * direction.z);
    const c = rx * rx + rz * rz - radius * radius;
    const discriminant = b * b - 4 * a * c;
    if (discriminant <= 0) {
      return c <= 0 ? safeMax : 0;
    }
    const sqrt = Math.sqrt(discriminant);
    const exit = (-b + sqrt) / (2 * a);
    if (!Number.isFinite(exit) || exit <= 0) return 0;
    return Math.min(safeMax, exit);
  }

  const step = 0.05;
  let travelled = 0;
  let lastInside = isPointInsideBounds(bounds, start, margin);
  while (travelled < safeMax - 1e-9) {
    const next = Math.min(safeMax, travelled + step);
    const point = { x: start.x + direction.x * next, z: start.z + direction.z * next };
    if (!isPointInsideBounds(bounds, point, margin)) {
      if (!lastInside) return Math.max(0, travelled);
      // Refine the crossing between the last inside sample and this sample.
      let low = travelled;
      let high = next;
      for (let iteration = 0; iteration < 12; iteration += 1) {
        const mid = (low + high) / 2;
        const sample = { x: start.x + direction.x * mid, z: start.z + direction.z * mid };
        if (isPointInsideBounds(bounds, sample, margin)) low = mid;
        else high = mid;
      }
      return Math.max(0, low);
    }
    lastInside = true;
    travelled = next;
  }
  return safeMax;
}

export function boundsFromDefinition(definition: RealtimeEnvironmentDefinition): ArenaBounds {
  return definition.arena.bounds;
}

export function makeCircleBounds(radius: number, center: Vec2Tuple = [0, 0]): ArenaBounds {
  return { shape: "circle", center: [center[0], center[1]], radius: Math.max(0, radius) };
}
