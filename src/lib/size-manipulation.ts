import type {
    CharacterSizeManipulationOverride,
    PowerAction,
    SizeManipulationActionMode,
    SizeManipulationConfig,
    SizeManipulationMode,
} from "@/types";

export const SIZE_MANIPULATION_SCHEMA_VERSION = 1 as const;

export const SIZE_MANIPULATION_DEFAULTS = {
    normalScale: 1,
    growthScale: 3,
    shrinkingScale: 0.3,
    transitionDurationMs: 300,
} as const;

export const SIZE_MANIPULATION_SCALE_RANGE = {
    min: 0.3,
    max: 3,
} as const;

export const SIZE_MANIPULATION_TRANSITION_RANGE_MS = {
    min: 0,
    max: 2000,
} as const;

export type ValidationResult<T> =
    | { ok: true; value: T }
    | { ok: false; error: string };

export function isValidSizeScale(value: unknown): value is number {
    return typeof value === "number"
        && Number.isFinite(value)
        && value >= SIZE_MANIPULATION_SCALE_RANGE.min
        && value <= SIZE_MANIPULATION_SCALE_RANGE.max;
}

export function isValidTransitionDurationMs(value: unknown): value is number {
    return typeof value === "number"
        && Number.isInteger(value)
        && value >= SIZE_MANIPULATION_TRANSITION_RANGE_MS.min
        && value <= SIZE_MANIPULATION_TRANSITION_RANGE_MS.max;
}

export function isValidSizeManipulationActionMode(value: unknown): value is SizeManipulationActionMode {
    return value === "growth" || value === "shrinking";
}

export function validateSizeManipulationConfig(value: unknown): ValidationResult<SizeManipulationConfig> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, error: "Size Manipulation defaults must be a JSON object." };
    }
    const config = value as Record<string, unknown>;
    if (config.schemaVersion !== SIZE_MANIPULATION_SCHEMA_VERSION) {
        return { ok: false, error: "Size Manipulation defaults must use schemaVersion 1." };
    }
    if (!isValidSizeScale(config.growthScale)) {
        return {
            ok: false,
            error: `Growth scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`,
        };
    }
    if (!isValidSizeScale(config.shrinkingScale)) {
        return {
            ok: false,
            error: `Shrinking scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`,
        };
    }
    if (!isValidTransitionDurationMs(config.transitionDurationMs)) {
        return {
            ok: false,
            error: `Transition duration must be a whole number from ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.min} to ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.max} ms.`,
        };
    }
    return {
        ok: true,
        value: {
            schemaVersion: SIZE_MANIPULATION_SCHEMA_VERSION,
            growthScale: config.growthScale,
            shrinkingScale: config.shrinkingScale,
            transitionDurationMs: config.transitionDurationMs,
        },
    };
}

export function getSizeManipulationActionMappingError(actions: readonly PowerAction[]): string | null {
    const seen = new Set<SizeManipulationActionMode>();
    for (const action of actions) {
        const mode = action.sizeManipulationMode;
        if (mode === undefined) continue;
        if (!isValidSizeManipulationActionMode(mode)) {
            return "An action has an invalid Size Manipulation mode.";
        }
        if (seen.has(mode)) {
            return `Only one action may map to ${mode === "growth" ? "Growth" : "Shrinking"}.`;
        }
        seen.add(mode);
    }
    return null;
}

export function validateCharacterSizeManipulationOverrides(
    value: unknown,
    allowedPowerIds: ReadonlySet<number>,
): ValidationResult<CharacterSizeManipulationOverride[]> {
    if (!Array.isArray(value) || value.length > 50) {
        return { ok: false, error: "Size Manipulation overrides must be an array with at most 50 entries." };
    }
    const seenPowerIds = new Set<number>();
    const normalized: CharacterSizeManipulationOverride[] = [];
    for (const item of value) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            return { ok: false, error: "Each Size Manipulation override must be a JSON object." };
        }
        const override = item as Record<string, unknown>;
        if (override.schemaVersion !== SIZE_MANIPULATION_SCHEMA_VERSION) {
            return { ok: false, error: "Size Manipulation overrides must use schemaVersion 1." };
        }
        if (typeof override.powerId !== "number" || !Number.isInteger(override.powerId) || override.powerId < 1) {
            return { ok: false, error: "Each Size Manipulation override needs a valid powerId." };
        }
        if (!allowedPowerIds.has(override.powerId)) {
            return { ok: false, error: "Overrides are only allowed for assigned Size Manipulation powers." };
        }
        if (seenPowerIds.has(override.powerId)) {
            return { ok: false, error: "A character can have only one override per Size power." };
        }
        seenPowerIds.add(override.powerId);

        const fields: Pick<CharacterSizeManipulationOverride, "growthScale" | "shrinkingScale" | "transitionDurationMs"> = {};
        if (override.growthScale !== undefined) {
            if (!isValidSizeScale(override.growthScale)) {
                return {
                    ok: false,
                    error: `Growth scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`,
                };
            }
            fields.growthScale = override.growthScale;
        }
        if (override.shrinkingScale !== undefined) {
            if (!isValidSizeScale(override.shrinkingScale)) {
                return {
                    ok: false,
                    error: `Shrinking scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`,
                };
            }
            fields.shrinkingScale = override.shrinkingScale;
        }
        if (override.transitionDurationMs !== undefined) {
            if (!isValidTransitionDurationMs(override.transitionDurationMs)) {
                return {
                    ok: false,
                    error: `Transition duration must be a whole number from ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.min} to ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.max} ms.`,
                };
            }
            fields.transitionDurationMs = override.transitionDurationMs;
        }
        if (Object.keys(fields).length === 0) {
            return { ok: false, error: "Each character override must set at least one Size Manipulation value." };
        }
        normalized.push({
            schemaVersion: SIZE_MANIPULATION_SCHEMA_VERSION,
            powerId: override.powerId,
            ...fields,
        });
    }
    return { ok: true, value: normalized };
}

export function resolveSizeManipulationConfig(
    powerConfig?: Partial<SizeManipulationConfig> | null,
    override?: CharacterSizeManipulationOverride | null,
): SizeManipulationConfig {
    const growthScale = [override?.growthScale, powerConfig?.growthScale, SIZE_MANIPULATION_DEFAULTS.growthScale]
        .find((value): value is number => isValidSizeScale(value)) ?? SIZE_MANIPULATION_DEFAULTS.growthScale;
    const shrinkingScale = [override?.shrinkingScale, powerConfig?.shrinkingScale, SIZE_MANIPULATION_DEFAULTS.shrinkingScale]
        .find((value): value is number => isValidSizeScale(value)) ?? SIZE_MANIPULATION_DEFAULTS.shrinkingScale;
    const transitionDurationMs = [override?.transitionDurationMs, powerConfig?.transitionDurationMs, SIZE_MANIPULATION_DEFAULTS.transitionDurationMs]
        .find((value): value is number => isValidTransitionDurationMs(value)) ?? SIZE_MANIPULATION_DEFAULTS.transitionDurationMs;
    return {
        schemaVersion: SIZE_MANIPULATION_SCHEMA_VERSION,
        growthScale,
        shrinkingScale,
        transitionDurationMs,
    };
}

export function getSizeManipulationScaleForMode(
    mode: SizeManipulationMode,
    config: SizeManipulationConfig,
): number {
    if (mode === "growth") return config.growthScale;
    if (mode === "shrinking") return config.shrinkingScale;
    return SIZE_MANIPULATION_DEFAULTS.normalScale;
}

export type SizeManipulationPreviewResolution = {
    active: boolean;
    mode: SizeManipulationMode;
    targetScale: number;
    config: SizeManipulationConfig;
};

export function resolveSizeManipulationActionPreview(
    action: Pick<PowerAction, "sizeManipulationMode"> | null | undefined,
    powerConfig?: Partial<SizeManipulationConfig> | null,
    characterOverride?: CharacterSizeManipulationOverride | null,
): SizeManipulationPreviewResolution {
    const config = resolveSizeManipulationConfig(powerConfig, characterOverride);
    const mappedMode = action && isValidSizeManipulationActionMode(action.sizeManipulationMode)
        ? action.sizeManipulationMode
        : undefined;
    if (!mappedMode) {
        return {
            active: false,
            mode: "normal",
            targetScale: SIZE_MANIPULATION_DEFAULTS.normalScale,
            config,
        };
    }
    return {
        active: true,
        mode: mappedMode,
        targetScale: getSizeManipulationScaleForMode(mappedMode, config),
        config,
    };
}

export function getSizeManipulationActionModes(actions?: readonly PowerAction[]): SizeManipulationActionMode[] {
    const modes: SizeManipulationActionMode[] = [];
    for (const action of actions ?? []) {
        if (isValidSizeManipulationActionMode(action.sizeManipulationMode) && !modes.includes(action.sizeManipulationMode)) {
            modes.push(action.sizeManipulationMode);
        }
    }
    return modes;
}

export function getSizeManipulationAction(
    actions: readonly PowerAction[] | undefined,
    mode: SizeManipulationActionMode,
): PowerAction | undefined {
    return actions?.find(action => action.sizeManipulationMode === mode);
}

export function isSizeManipulationPower(power: {
    sizeManipulation?: unknown;
    actions?: readonly PowerAction[];
}): boolean {
    return Boolean(power.sizeManipulation) || getSizeManipulationActionModes(power.actions).length > 0;
}

export function getSizeManipulationOverride(
    overrides: readonly CharacterSizeManipulationOverride[] | undefined,
    powerId: number,
): CharacterSizeManipulationOverride | undefined {
    return overrides?.find(override => override.powerId === powerId);
}
