import { isPointInsideBounds } from "./bounds";
import { isCircleBlocked, type Collider2D } from "./collision";
import type { ArenaBounds, Vec2 } from "./types";

/**
 * Shared walkable grid and A* pathfinding for larger environments such as
 * streets with buildings. Grid cells are world-space squares. Blocked cells
 * include bounds edges and movement-blocking colliders expanded by actor radius.
 */

export type NavigationGrid = {
  cellSize: number;
  minX: number;
  minZ: number;
  cols: number;
  rows: number;
  walkable: Uint8Array;
  bounds: ArenaBounds;
  colliders: ReadonlyArray<Collider2D>;
  actorRadius: number;
};

export type GridPoint = { col: number; row: number };

export function buildNavigationGrid(
  bounds: ArenaBounds,
  colliders: ReadonlyArray<Collider2D>,
  options: { cellSize?: number; actorRadius?: number; maxCells?: number } = {},
): NavigationGrid {
  const actorRadius = Math.max(0.05, options.actorRadius ?? 0.45);
  let cellSize = Math.max(0.25, options.cellSize ?? 1);
  let minX = 0;
  let minZ = 0;
  let maxX = 0;
  let maxZ = 0;
  if (bounds.shape === "circle") {
    minX = bounds.center[0] - bounds.radius;
    maxX = bounds.center[0] + bounds.radius;
    minZ = bounds.center[1] - bounds.radius;
    maxZ = bounds.center[1] + bounds.radius;
  } else if (bounds.shape === "rect") {
    const cos = Math.abs(Math.cos(bounds.rotation));
    const sin = Math.abs(Math.sin(bounds.rotation));
    const halfX = cos * bounds.width / 2 + sin * bounds.depth / 2;
    const halfZ = sin * bounds.width / 2 + cos * bounds.depth / 2;
    minX = bounds.center[0] - halfX;
    maxX = bounds.center[0] + halfX;
    minZ = bounds.center[1] - halfZ;
    maxZ = bounds.center[1] + halfZ;
  } else {
    let bx0 = bounds.center[0] + (bounds.points[0]?.[0] ?? 0);
    let bx1 = bx0;
    let bz0 = bounds.center[1] + (bounds.points[0]?.[1] ?? 0);
    let bz1 = bz0;
    for (const [x, z] of bounds.points) {
      const wx = bounds.center[0] + x;
      const wz = bounds.center[1] + z;
      bx0 = Math.min(bx0, wx);
      bx1 = Math.max(bx1, wx);
      bz0 = Math.min(bz0, wz);
      bz1 = Math.max(bz1, wz);
    }
    minX = bx0;
    maxX = bx1;
    minZ = bz0;
    maxZ = bz1;
  }
  const maxCells = options.maxCells ?? 25000;
  const rawCols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
  const rawRows = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
  while (rawCols * rawRows > maxCells) {
    cellSize *= 1.25;
    // Recompute conservative cell counts in one step until under budget.
    const cols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    const rows = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
    if (cols * rows <= maxCells) break;
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
  const walkable = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = minX + (col + 0.5) * cellSize;
      const z = minZ + (row + 0.5) * cellSize;
      const inside = isPointInsideBounds(bounds, { x, z }, actorRadius);
      const blocked = inside && isCircleBlocked({ x, z }, actorRadius, colliders);
      walkable[row * cols + col] = inside && !blocked ? 1 : 0;
    }
  }
  return { cellSize, minX, minZ, cols, rows, walkable, bounds, colliders, actorRadius };
}

export function worldToGrid(grid: NavigationGrid, point: Vec2): GridPoint {
  return {
    col: Math.max(0, Math.min(grid.cols - 1, Math.floor((point.x - grid.minX) / grid.cellSize))),
    row: Math.max(0, Math.min(grid.rows - 1, Math.floor((point.z - grid.minZ) / grid.cellSize))),
  };
}

export function gridToWorld(grid: NavigationGrid, point: GridPoint): Vec2 {
  return {
    x: grid.minX + (point.col + 0.5) * grid.cellSize,
    z: grid.minZ + (point.row + 0.5) * grid.cellSize,
  };
}

export function isGridWalkable(grid: NavigationGrid, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return false;
  return grid.walkable[row * grid.cols + col] === 1;
}

export function findNearestWalkableCell(grid: NavigationGrid, point: Vec2, maxRadius = 8): GridPoint | null {
  const start = worldToGrid(grid, point);
  if (isGridWalkable(grid, start.col, start.row)) return start;
  for (let radius = 1; radius <= maxRadius; radius += 1) {
    for (let dc = -radius; dc <= radius; dc += 1) {
      for (let dr = -radius; dr <= radius; dr += 1) {
        if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
        if (isGridWalkable(grid, start.col + dc, start.row + dr)) {
          return { col: start.col + dc, row: start.row + dr };
        }
      }
    }
  }
  return null;
}

function gridLineClear(grid: NavigationGrid, a: GridPoint, b: GridPoint): boolean {
  let col = a.col;
  let row = a.row;
  const dCol = Math.abs(b.col - a.col);
  const dRow = Math.abs(b.row - a.row);
  const stepCol = a.col < b.col ? 1 : -1;
  const stepRow = a.row < b.row ? 1 : -1;
  let error = dCol - dRow;
  let guard = 0;
  while (guard < grid.cols + grid.rows + 4) {
    guard += 1;
    if (!isGridWalkable(grid, col, row)) return false;
    if (col === b.col && row === b.row) return true;
    const doubled = error * 2;
    if (doubled > -dRow) {
      error -= dRow;
      col += stepCol;
    }
    if (doubled < dCol) {
      error += dCol;
      row += stepRow;
    }
  }
  return false;
}

/** 2D line of sight from a to b tested through walkable grid cells. */
export function hasWalkableLineOfSight(grid: NavigationGrid, a: Vec2, b: Vec2): boolean {
  const start = findNearestWalkableCell(grid, a);
  const end = findNearestWalkableCell(grid, b);
  if (!start || !end) return false;
  return gridLineClear(grid, start, end);
}

/** A* path on the navigation grid. Returns smoothed world-space waypoints. */
export function findGridPath(
  grid: NavigationGrid,
  startPoint: Vec2,
  endPoint: Vec2,
  maxExpansions = 12000,
): Vec2[] {
  const start = findNearestWalkableCell(grid, startPoint);
  const end = findNearestWalkableCell(grid, endPoint);
  if (!start || !end) return [];
  if (start.col === end.col && start.row === end.row) return [gridToWorld(grid, end)];
  const total = grid.cols * grid.rows;
  const startIndex = start.row * grid.cols + start.col;
  const endIndex = end.row * grid.cols + end.col;
  const gScore = new Float32Array(total).fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open: number[] = [startIndex];
  const fScore = new Float32Array(total).fill(Number.POSITIVE_INFINITY);
  gScore[startIndex] = 0;
  const heuristic = (index: number) => {
    const col = index % grid.cols;
    const row = Math.floor(index / grid.cols);
    const dc = Math.abs(col - end.col);
    const dr = Math.abs(row - end.row);
    return Math.max(dc, dr) + 0.4142 * Math.min(dc, dr);
  };
  fScore[startIndex] = heuristic(startIndex);
  let expansions = 0;
  while (open.length && expansions < maxExpansions) {
    expansions += 1;
    let bestPosition = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (fScore[open[i]] < fScore[open[bestPosition]]) bestPosition = i;
    }
    const current = open.splice(bestPosition, 1)[0];
    if (current === endIndex) {
      const cells: GridPoint[] = [];
      let cursor = current;
      let guard = 0;
      while (cursor !== -1 && guard < total) {
        guard += 1;
        cells.push({ col: cursor % grid.cols, row: Math.floor(cursor / grid.cols) });
        cursor = cameFrom[cursor];
      }
      cells.reverse();
      return smoothPath(grid, cells.map(cell => gridToWorld(grid, cell)));
    }
    if (closed[current]) continue;
    closed[current] = 1;
    const col = current % grid.cols;
    const row = Math.floor(current / grid.cols);
    for (let dc = -1; dc <= 1; dc += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        if (dc === 0 && dr === 0) continue;
        const nc = col + dc;
        const nr = row + dr;
        if (!isGridWalkable(grid, nc, nr)) continue;
        if (dc !== 0 && dr !== 0) {
          if (!isGridWalkable(grid, col + dc, row) || !isGridWalkable(grid, col, row + dr)) continue;
        }
        const neighbor = nr * grid.cols + nc;
        if (closed[neighbor]) continue;
        const stepCost = dc !== 0 && dr !== 0 ? 1.4142 : 1;
        const tentative = gScore[current] + stepCost;
        if (tentative < gScore[neighbor]) {
          cameFrom[neighbor] = current;
          gScore[neighbor] = tentative;
          fScore[neighbor] = tentative + heuristic(neighbor);
          open.push(neighbor);
        }
      }
    }
  }
  return [];
}

function smoothPath(grid: NavigationGrid, points: Vec2[]): Vec2[] {
  if (points.length <= 2) return points;
  const cells = points.map(point => worldToGrid(grid, point));
  const result: Vec2[] = [points[0]];
  let anchor = 0;
  while (anchor < points.length - 1) {
    let furthest = anchor + 1;
    for (let probe = points.length - 1; probe > anchor + 1; probe -= 1) {
      if (gridLineClear(grid, cells[anchor], cells[probe])) {
        furthest = probe;
        break;
      }
    }
    result.push(points[furthest]);
    anchor = furthest;
  }
  return result;
}
