export const ACTION_BALANCE_LIMITS: {
    damage: { min: number; max: number };
    energyCost: { min: number; max: number };
    cooldownSeconds: { min: number; max: number };
};
export const MULTI_HIT_LIMITS: {
    minHitCount: number;
    maxHitCount: number;
    minIntervalMs: number;
    maxIntervalMs: number;
    minDamagePerHit: number;
    maxDamagePerHit: number;
};
export const ALLOWED_ACTION_FIELDS: Set<string>;
export function deriveParentPowerDamage(power: unknown): number;
export function resolveActionEffectiveDamage(power: unknown, action: unknown): { totalDamage: number; source: string };
export function validateMultiHitConfig(value: unknown, totalDamage?: number | null): string | null;
export function canonicalActionJson(value: unknown): string;
export function validateActionBalance(value: unknown): string | null;
export function validateStrictAction(value: unknown, context?: { power?: unknown }): string | null;
export type PowerActionsPatchValidationResult =
    | { ok: true; actions: unknown[] }
    | { ok: false; error: string };
export function validatePowerActionsPatch(incoming: unknown, storedActions: unknown, context?: { power?: unknown }): PowerActionsPatchValidationResult;
