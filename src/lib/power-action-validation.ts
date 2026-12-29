import type { PowerAction } from "@/types";
import {
    canonicalActionJson as canonicalActionJsonShared,
    deriveParentPowerDamage as deriveParentPowerDamageShared,
    resolveActionEffectiveDamage as resolveActionEffectiveDamageShared,
    validateActionBalance as validateActionBalanceShared,
    validateMultiHitConfig as validateMultiHitConfigShared,
    validateStrictAction as validateStrictActionShared,
    validatePowerActionsPatch as validatePowerActionsPatchShared,
} from "./power-action-validation.mjs";

export type { PowerActionsPatchValidationResult } from "./power-action-validation.d.mts";

export function canonicalActionJson(value: unknown): string {
    return canonicalActionJsonShared(value);
}

export function validateActionBalance(value: unknown): string | null {
    return validateActionBalanceShared(value);
}

export function deriveParentPowerDamage(power: unknown): number {
    return deriveParentPowerDamageShared(power);
}

export function resolveActionEffectiveDamage(power: unknown, action: unknown): { totalDamage: number; source: string } {
    return resolveActionEffectiveDamageShared(power, action);
}

export function validateStrictAction(value: unknown, context?: { power?: unknown }): string | null {
    return validateStrictActionShared(value, context);
}

export function validateMultiHitConfig(value: unknown, totalDamage?: number | null): string | null {
    return validateMultiHitConfigShared(value, totalDamage);
}

export function validatePowerActionsPatch(incoming: unknown, storedActions: unknown, context?: { power?: unknown }): { ok: true; actions: PowerAction[] } | { ok: false; error: string } {
    return validatePowerActionsPatchShared(incoming, storedActions, context) as { ok: true; actions: PowerAction[] } | { ok: false; error: string };
}
