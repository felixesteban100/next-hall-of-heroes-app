import type { Vec2, Vec2Tuple } from "./types";

/** Ground-plane geometry helpers shared by the renderer, editor and collision. */

export function polygonArea(points: ReadonlyArray<Vec2Tuple>): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

export function polygonSignedAreaVec(points: ReadonlyArray<Vec2>): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

export function polygonIsConvex(points: ReadonlyArray<Vec2Tuple>): boolean {
  if (points.length < 3) return false;
  const orientation = Math.sign(polygonArea(points));
  if (orientation === 0) return false;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const c = points[(index + 2) % points.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross * orientation < -1e-9) return false;
  }
  return true;
}

function pointInTriangle(p: Vec2Tuple, a: Vec2Tuple, b: Vec2Tuple, c: Vec2Tuple): boolean {
  const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
  const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

/**
 * Ear-clipping triangulation for simple concave polygons. Returns point
 * triples in the input coordinate space. Works regardless of winding.
 */
export function triangulatePolygon(points: ReadonlyArray<Vec2Tuple>): Vec2Tuple[][] {
  if (points.length < 3) return [];
  const cleaned: Vec2Tuple[] = [];
  for (const point of points) {
    const last = cleaned[cleaned.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) {
      cleaned.push([point[0], point[1]]);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-7) cleaned.pop();
  }
  if (cleaned.length < 3) return [];
  const indices = cleaned.map((_, index) => index);
  if (polygonArea(cleaned) < 0) indices.reverse();
  const triangles: Vec2Tuple[][] = [];
  let guard = 0;
  while (indices.length > 3 && guard < cleaned.length * cleaned.length + 64) {
    guard += 1;
    let clipped = false;
    for (let i = 0; i < indices.length; i += 1) {
      const ia = indices[(i + indices.length - 1) % indices.length];
      const ib = indices[i];
      const ic = indices[(i + 1) % indices.length];
      const a = cleaned[ia];
      const b = cleaned[ib];
      const c = cleaned[ic];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-10) continue;
      let containsOther = false;
      for (const otherIndex of indices) {
        if (otherIndex === ia || otherIndex === ib || otherIndex === ic) continue;
        if (pointInTriangle(cleaned[otherIndex], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (containsOther) continue;
      triangles.push([a, b, c]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Degenerate polygon fallback: fan the remaining points so geometry is visible.
      for (let i = 1; i < indices.length - 1; i += 1) {
        triangles.push([cleaned[indices[0]], cleaned[indices[i]], cleaned[indices[i + 1]]]);
      }
      indices.length = 0;
      break;
    }
  }
  if (indices.length === 3) {
    triangles.push([cleaned[indices[0]], cleaned[indices[1]], cleaned[indices[2]]]);
  }
  return triangles;
}

export function polygonBounds(points: ReadonlyArray<Vec2Tuple>): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const [x, z] of points) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
  return { minX, minZ, maxX, maxZ };
}

/** Remove duplicate points and closing duplicates. */
export function cleanPolygon(points: ReadonlyArray<Vec2Tuple>): Vec2Tuple[] {
  const result: Vec2Tuple[] = [];
  for (const point of points) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    const last = result[result.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) result.push([point[0], point[1]]);
  }
  if (result.length > 2) {
    const first = result[0];
    const last = result[result.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-7) result.pop();
  }
  return result;
}
