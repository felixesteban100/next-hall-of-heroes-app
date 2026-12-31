import type { EnvironmentStatus, Vec3Tuple } from "./types";

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function finite(value: unknown, fallback: number, min = -1e6, max = 1e6): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function clamp01(value: unknown, fallback: number): number {
  return finite(value, fallback, 0, 1);
}

export function text(value: unknown, fallback = "", maxLength = 500): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

export function color(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return HEX_COLOR.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function vec3(value: unknown, fallback: Vec3Tuple): Vec3Tuple {
  if (!Array.isArray(value)) return [...fallback] as Vec3Tuple;
  return [
    finite(value[0], fallback[0], -10000, 10000),
    finite(value[1], fallback[1], -10000, 10000),
    finite(value[2], fallback[2], -10000, 10000),
  ];
}

export function vec2(value: unknown, fallback: [number, number]): [number, number] {
  if (!Array.isArray(value)) return [...fallback] as [number, number];
  return [
    finite(value[0], fallback[0], -10000, 10000),
    finite(value[1], fallback[1], -10000, 10000),
  ];
}

export function statusValue(value: unknown, fallback: EnvironmentStatus): EnvironmentStatus {
  return value === "published" || value === "draft" || value === "archived" ? value : fallback;
}

export function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
