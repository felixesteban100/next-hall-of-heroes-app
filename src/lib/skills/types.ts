export const SKILLS_SCHEMA_VERSION = 1;
export const SKILLS_COLLECTION_NAME = "skills";
export const MAX_SKILLS_PER_CHARACTER = 12;

export type SkillCategory = "attack" | "buff";

export type SkillStatusEffect = {
    type: string;
    durationSeconds?: number;
    duration?: number;
    value: number;
};

export type SkillMultiHitConfig = {
    hitCount: number;
    hitIntervalMs: number;
    damagePerHit: number[];
};

export type SkillExecutionStep = {
    atMs?: number;
    type?: "animation" | "visual" | "hit" | "buff" | "move";
    animation?: string;
    visualProfileIds?: string[];
    damageMultiplier?: number;
    label?: string;
};

export type SkillDefinition = {
    schemaVersion?: number;
    id: string;
    name: string;
    description: string;
    category: SkillCategory;
    icon?: string;
    behaviorId?: string;
    statusEffects?: SkillStatusEffect[];
    execution?: {
        behaviorId?: string;
        mechanic?: string;
        motion?: string;
        bodyPart?: string;
        extensionMultiplier?: number;
        durationMs?: number;
        recoveryMs?: number;
        maxTargets?: number;
        multiHit?: SkillMultiHitConfig;
        sequence?: SkillExecutionStep[];
        [key: string]: unknown;
    };
    targeting?: {
        mode?: "single-target" | "self" | "area" | "cone" | "chain" | "multi-target";
        targetType?: string;
        range?: string | number;
        rangeMeters?: number;
        facingHalfAngleRadians?: number;
        maxTargets?: number;
    };
    area?: {
        shape?: "sphere" | "cone" | "line" | "chain" | "circle";
        radiusMeters?: number;
        angleRadians?: number;
        maxTargets?: number;
        falloff?: number;
    };
    damage?: {
        amount?: number;
        mechanic?: string;
        scalingStat?: string;
        scalingMultiplier?: number;
        canMiss?: boolean;
        critChance?: number;
        lifeDrainPercent?: number;
        multiHit?: SkillMultiHitConfig;
    };
    healing?: {
        amount?: number;
        percentMaxHp?: number;
        overTime?: boolean;
        durationSeconds?: number;
        tickIntervalSeconds?: number;
    };
    buff?: {
        type?: string;
        durationSeconds?: number;
        speedMultiplier?: number;
        movementAnimation?: string;
        scale?: number;
        transitionMs?: number;
        healthPerSecond?: number;
        totalHealing?: number;
        statusEffects?: SkillStatusEffect[];
        modifiers?: Record<string, number | string | boolean>;
    };
    debuff?: {
        statusEffects?: SkillStatusEffect[];
        durationSeconds?: number;
    };
    timing?: {
        startupMs?: number;
        activeMs?: number;
        recoveryMs?: number;
        durationMs?: number;
        recoveryDurationMs?: number;
    };
    durationSeconds?: number;
    cooldownSeconds?: number;
    resourceCost?: { resource?: "energy"; amount: number };
    movement?: {
        behavior?: "dash" | "teleport" | "jump" | "charge" | "pull" | "push";
        maxDistanceMeters?: number;
        arcHeightMeters?: number;
        teleport?: boolean;
        speed?: number;
        direction?: "self" | "toward-target" | "away-from-target";
    };
    growth?: { scale?: number; transitionMs?: number };
    speed?: { multiplier?: number; animation?: string };
    regeneration?: { healthPerSecond?: number; totalHealing?: number; durationSeconds?: number };
    visualProfileIds?: string[];
    visuals?: Array<Record<string, unknown>>;
    animations?: {
        cast?: string;
        movement?: string;
        recovery?: string;
        reaction?: string;
        impact?: string;
        soundCue?: string;
    };
    tags?: string[];
    source?: string;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
};

export type StoredSkillDocument = SkillDefinition & {
    _id: string;
    schemaVersion: number;
    createdAt?: string;
    updatedAt?: string;
    createdBy?: string;
    updatedBy?: string;
};

export type CharacterSkillRef =
    | string
    | number
    | { skillId?: string | number; id?: string | number; slot?: number; unlocked?: boolean; level?: number };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
    const number = finiteNumber(value);
    return number != null && number >= 0 ? number : undefined;
}

function positiveNumber(value: unknown): number | undefined {
    const number = finiteNumber(value);
    return number != null && number > 0 ? number : undefined;
}

function text(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** True when a configuration block has at least one meaningful value. */
function hasContent(record: Record<string, unknown>): boolean {
    return Object.values(record).some(value => {
        if (value === undefined || value === null) return false;
        if (typeof value === "string") return value.trim().length > 0;
        if (Array.isArray(value)) return value.length > 0;
        if (isRecord(value)) return hasContent(value);
        return true;
    });
}

export function normalizeSkillId(raw: unknown): string | null {
    if (typeof raw === "string" && raw.trim()) return raw.trim();
    if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
    if (isRecord(raw)) {
        const nested = raw.skillId ?? raw.id ?? raw._id;
        if (typeof nested === "string" && nested.trim()) return nested.trim();
        if (typeof nested === "number" && Number.isFinite(nested)) return String(nested);
    }
    return null;
}

/** Read only stable skill IDs from any supported character assignment field. */
export function extractCharacterSkillIds(raw: Record<string, unknown>): string[] {
    const candidates = [raw.skills, raw.skillRefs, raw.skillIds, raw.assignedSkills];
    for (const candidate of candidates) {
        const list = Array.isArray(candidate) ? candidate : candidate != null ? [candidate] : [];
        const ids: string[] = [];
        const seen = new Set<string>();
        for (const item of list) {
            const id = normalizeSkillId(item);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            ids.push(id);
        }
        if (ids.length > 0) return ids;
    }
    return [];
}

export function normalizeStatusEffects(raw: unknown): SkillStatusEffect[] {
    if (!Array.isArray(raw)) return [];
    const effects: SkillStatusEffect[] = [];
    for (const item of raw) {
        if (!isRecord(item)) continue;
        const type = text(item.type);
        if (!type || !/^[a-z][a-z0-9_]*$/i.test(type)) continue;
        const duration = positiveNumber(item.durationSeconds ?? item.duration);
        const value = nonNegativeNumber(item.value);
        if (duration == null || value == null) continue;
        if (!effects.some(effect => effect.type === type)) effects.push({ type, durationSeconds: duration, value });
    }
    return effects;
}

/** Normalize one admin/API payload into the canonical shared skill shape. */
export function normalizeSkillDefinition(raw: unknown): SkillDefinition | null {
    if (!isRecord(raw)) return null;
    const id = normalizeSkillId(raw);
    const name = text(raw.name);
    if (!id || !name) return null;
    const category: SkillCategory = text(raw.category)?.toLowerCase() === "buff" ? "buff" : "attack";
    const behaviorId = text(raw.behaviorId) ?? text(isRecord(raw.execution) ? raw.execution.behaviorId : undefined);
    const execution = isRecord(raw.execution) ? { ...(raw.execution as NonNullable<SkillDefinition["execution"]>) } : undefined;
    const targeting = isRecord(raw.targeting) ? { ...(raw.targeting as NonNullable<SkillDefinition["targeting"]>) } : undefined;
    const area = isRecord(raw.area) ? { ...(raw.area as NonNullable<SkillDefinition["area"]>) } : undefined;
    const damage = isRecord(raw.damage) ? { ...(raw.damage as NonNullable<SkillDefinition["damage"]>) } : undefined;
    const healing = isRecord(raw.healing) ? { ...(raw.healing as NonNullable<SkillDefinition["healing"]>) } : undefined;
    const buff = isRecord(raw.buff) ? { ...(raw.buff as NonNullable<SkillDefinition["buff"]>) } : undefined;
    const debuff = isRecord(raw.debuff) ? { ...(raw.debuff as NonNullable<SkillDefinition["debuff"]>) } : undefined;
    const timing = isRecord(raw.timing) ? { ...(raw.timing as NonNullable<SkillDefinition["timing"]>) } : undefined;
    const resourceCost = isRecord(raw.resourceCost) ? { ...(raw.resourceCost as NonNullable<SkillDefinition["resourceCost"]>) } : undefined;
    const movement = isRecord(raw.movement) ? { ...(raw.movement as NonNullable<SkillDefinition["movement"]>) } : undefined;
    const growth = isRecord(raw.growth) ? { ...(raw.growth as NonNullable<SkillDefinition["growth"]>) } : undefined;
    const speed = isRecord(raw.speed) ? { ...(raw.speed as NonNullable<SkillDefinition["speed"]>) } : undefined;
    const regeneration = isRecord(raw.regeneration) ? { ...(raw.regeneration as NonNullable<SkillDefinition["regeneration"]>) } : undefined;
    const animations = isRecord(raw.animations) ? { ...(raw.animations as NonNullable<SkillDefinition["animations"]>) } : undefined;
    const statusEffects = normalizeStatusEffects(raw.statusEffects);
    const durationSeconds = nonNegativeNumber(raw.durationSeconds);
    const cooldownSeconds = nonNegativeNumber(raw.cooldownSeconds);
    const visualProfileIds = Array.isArray(raw.visualProfileIds)
        ? raw.visualProfileIds.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map(value => value.trim())
        : undefined;
    const visuals = Array.isArray(raw.visuals) ? raw.visuals.filter(isRecord) as Array<Record<string, unknown>> : undefined;
    const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).map(tag => tag.trim()) : undefined;

    return {
        schemaVersion: SKILLS_SCHEMA_VERSION,
        id,
        name,
        description: text(raw.description) ?? "",
        category,
        ...(text(raw.icon) ? { icon: text(raw.icon) } : {}),
        ...(behaviorId ? { behaviorId } : {}),
        ...(statusEffects.length ? { statusEffects } : {}),
        ...(execution && hasContent(execution) ? { execution } : {}),
        ...(targeting && hasContent(targeting) ? { targeting } : {}),
        ...(area && hasContent(area) ? { area } : {}),
        ...(damage && hasContent(damage) ? { damage } : {}),
        ...(healing && hasContent(healing) ? { healing } : {}),
        ...(buff && hasContent(buff) ? { buff } : {}),
        ...(debuff && hasContent(debuff) ? { debuff } : {}),
        ...(timing && hasContent(timing) ? { timing } : {}),
        ...(durationSeconds != null ? { durationSeconds } : {}),
        ...(cooldownSeconds != null ? { cooldownSeconds } : {}),
        ...(resourceCost && hasContent(resourceCost) ? { resourceCost } : {}),
        ...(movement && hasContent(movement) ? { movement } : {}),
        ...(growth && hasContent(growth) ? { growth } : {}),
        ...(speed && hasContent(speed) ? { speed } : {}),
        ...(regeneration && hasContent(regeneration) ? { regeneration } : {}),
        ...(visualProfileIds && visualProfileIds.length ? { visualProfileIds } : {}),
        ...(visuals && visuals.length ? { visuals } : {}),
        ...(animations && hasContent(animations) ? { animations } : {}),
        ...(tags ? { tags } : {}),
        ...(isRecord(raw.metadata) ? { metadata: { ...raw.metadata } } : {}),
    };
}

export const OPTIONAL_SKILL_FIELDS = [
    "icon", "behaviorId", "statusEffects", "execution", "targeting", "area", "damage",
    "healing", "buff", "debuff", "timing", "durationSeconds", "cooldownSeconds",
    "resourceCost", "movement", "growth", "speed", "regeneration", "visualProfileIds",
    "visuals", "animations", "tags", "metadata",
] as const;

export type SkillValidationResult =
    | { ok: true; skill: SkillDefinition }
    | { ok: false; error: string };

const SKILL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{1,119}$/;

export function validateSkillPayload(raw: unknown): SkillValidationResult {
    if (!isRecord(raw)) return { ok: false, error: "Skill payload must be a JSON object." };
    const id = normalizeSkillId(raw);
    if (!id) return { ok: false, error: "A stable skill ID is required." };
    if (!SKILL_ID_PATTERN.test(id) || id.includes("$") || id.includes(".")) {
        return { ok: false, error: "Skill ID must be 2-120 characters using letters, numbers, colon, underscore or hyphen." };
    }
    const name = text(raw.name);
    if (!name) return { ok: false, error: "Skill name is required." };
    if (name.length > 120) return { ok: false, error: "Skill name must be 120 characters or fewer." };
    const category = text(raw.category)?.toLowerCase();
    if (category !== "attack" && category !== "buff") {
        return { ok: false, error: "Skill category must be attack or buff." };
    }
    const skill = normalizeSkillDefinition({ ...raw, id, name, category });
    if (!skill) return { ok: false, error: "Skill payload is not valid." };
    if (skill.cooldownSeconds != null && skill.cooldownSeconds > 600) {
        return { ok: false, error: "Cooldown must be 600 seconds or less." };
    }
    if ((skill.resourceCost?.amount ?? 0) < 0 || (skill.resourceCost?.amount ?? 0) > 1000) {
        return { ok: false, error: "Resource cost must be between 0 and 1000." };
    }
    if (skill.damage?.amount != null && (skill.damage.amount < 0 || skill.damage.amount > 10000)) {
        return { ok: false, error: "Damage amount must be between 0 and 10000." };
    }
    if (skill.healing?.amount != null && (skill.healing.amount < 0 || skill.healing.amount > 10000)) {
        return { ok: false, error: "Healing amount must be between 0 and 10000." };
    }
    if (skill.visualProfileIds && skill.visualProfileIds.length > 24) {
        return { ok: false, error: "A skill can reference at most 24 visual profiles." };
    }
    return { ok: true, skill };
}

export function toStoredSkillDocument(
    skill: SkillDefinition,
    options: { actorId?: string; now?: Date; existing?: Partial<StoredSkillDocument> } = {},
): StoredSkillDocument {
    const now = options.now ?? new Date();
    const existing = options.existing;
    const createdBy = existing?.createdBy ?? options.actorId;
    return {
        ...skill,
        _id: skill.id,
        schemaVersion: SKILLS_SCHEMA_VERSION,
        createdAt: existing?.createdAt ?? now.toISOString(),
        updatedAt: now.toISOString(),
        ...(createdBy ? { createdBy } : {}),
        ...(options.actorId ? { updatedBy: options.actorId } : {}),
    };
}

export function serializeSkillDocument(raw: Record<string, unknown>): SkillDefinition | null {
    const normalized = normalizeSkillDefinition({ ...raw, id: raw.id ?? raw._id });
    return normalized;
}
