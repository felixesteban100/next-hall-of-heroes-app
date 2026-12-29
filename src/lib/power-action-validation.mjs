/**
 * Shared pure action validation used by the Hall admin PATCH route and the
 * migration tooling. Keep this module dependency-free so both Node scripts and
 * the Next.js server use the exact same rules.
 */
export const ACTION_BALANCE_LIMITS = {
    damage: { min: 30, max: 100 },
    energyCost: { min: 0, max: 100 },
    cooldownSeconds: { min: 3, max: 15 },
};

const roles = ["Offensive", "Defensive", "Control", "Utility"];
const mechanics = ["elasticity", "energy-projection", "force-field", "flight", "teleport", "strength", "restraint", "healing", "generic"];
const motions = ["strike", "grab", "whip", "leap", "extend", "pull", "sweep", "guard", "project"];
const bodyParts = ["left-arm", "right-arm", "both-arms", "left-leg", "right-leg", "both-legs", "torso", "whole-body"];
const activationTypes = ["Instant", "Action", "Passive", "Channeled"];
const ranges = ["Self", "Touch", "Melee", "Ranged", "Global"];
const targets = ["Self", "Single Target", "Area of Effect (AoE)", "Single Target / AoE", "Self / AoE"];
const statusTypes = ["burn", "bleed", "poison", "lifesteal", "life_drain", "stun", "root", "slow", "speed_up", "strength_up", "strength_down", "damage_up", "damage_down", "damage_reduction", "shield", "regen", "focus", "blind", "silence", "freeze", "paralyze", "evasion_up", "invisibility", "invulnerable", "exposed", "armor_break", "healing_block", "energy_drain"];
const beneficialStatusTypes = new Set(["damage_reduction", "shield", "evasion_up", "invulnerable", "regen", "invisibility"]);
// H3D-supported status types (including Stage 2C burn). Multi-target attack
// contracts reject unsupported Hall-only types in both Hall and H3D.
const supportedCombatStatusTypes = new Set([
    "damage_reduction", "shield", "evasion_up", "invulnerable", "regen", "invisibility",
    "damage_down", "slow", "silence", "strength_down", "exposed", "root", "stun",
    "freeze", "blind", "armor_break", "energy_drain", "burn",
]);
const multiTargetMechanics = {
    "area-explosion": new Set(["strength", "energy-projection", "force-field", "generic"]),
    "cone-attack": new Set(["energy-projection", "strength", "force-field", "generic"]),
    "chain-attack": new Set(["energy-projection", "force-field", "generic"]),
};
const multiTargetMinTargets = 2;
const multiTargetMaxTargets = 6;
function lifeDrainMechanicsAllowed(mechanic) {
    return mechanic === "energy-projection" || mechanic === "generic";
}
const reactiveDefenseMechanics = {
    counter: new Set(["strength", "generic"]),
    "damage-reflection": new Set(["force-field"]),
};
const reactiveDefenseStatusTypes = new Set(["damage_reduction", "evasion_up"]);
const reactiveDefenseBodyParts = new Set(["whole-body", "right-arm", "both-arms"]);
const reactiveDefenseStatusFields = new Set(["type", "duration", "value"]);
// Stage 2E hybrid jump contracts mirror the H3D runtime catalog gates.
const jumpMechanics = new Set(["energy-projection", "strength", "generic"]);
const jumpStatusTypes = new Set(["evasion_up"]);
const jumpStatusFields = new Set(["type", "duration", "value"]);
// Stage 2F scan contracts mirror the H3D runtime catalog gates.
const scanMechanics = new Set(["generic"]);
const scanStatusTypes = new Set(["exposed", "focus"]);
const scanStatusFields = new Set(["type", "duration", "value"]);
// Stage 2G life-drain contracts mirror the H3D runtime catalog gates.
const lifeDrainStatusTypes = new Set(["life_drain", "bleed", "energy_drain"]);
const lifeDrainStatusFields = new Set(["type", "duration", "value"]);
const behaviorIds = [
    "direct-attack", "projectile", "area-explosion", "dash", "jump", "flight", "grab-throw",
    "defensive-shield", "damage-over-time", "restraint", "healing", "battlefield-barrier", "beam",
    "cone-attack", "chain-attack", "multi-hit", "knockback", "pull", "teleport", "counter",
    "damage-reflection", "life-drain", "ally-buff", "enemy-debuff", "stealth", "cleanse", "revive",
    "summon", "trap-zone", "aura", "transformation", "scan",
];

export const ALLOWED_ACTION_FIELDS = new Set([
    "id", "name", "description", "combatRole", "activationType", "range", "targetType",
    "isDefault", "execution", "sizeManipulationMode", "visualProfileIds", "visualProfiles",
    "characterAnimation", "reactionAnimation", "impactPresentation", "soundCue",
    "statusEffects", "balance",
]);
export const MULTI_HIT_LIMITS = {
    minHitCount: 2,
    maxHitCount: 8,
    minIntervalMs: 80,
    maxIntervalMs: 1000,
    minDamagePerHit: 1,
    maxDamagePerHit: 100,
};
const ALLOWED_EXECUTION_FIELDS = new Set([
    "behaviorId", "mechanic", "motion", "bodyPart", "extensionMultiplier",
    "durationMs", "recoveryMs", "maxTargets", "multiHit",
]);
const ALLOWED_MULTI_HIT_FIELDS = new Set(["hitCount", "hitIntervalMs", "damagePerHit"]);
const ALLOWED_BALANCE_FIELDS = new Set(["damage", "energyCost", "cooldownSeconds"]);
const ALLOWED_CHARACTER_ANIMATION_FIELDS = new Set(["cast", "movement", "recovery"]);

function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Deterministic JSON for byte-identical legacy prefix preservation (keys sorted, array order kept). */
export function canonicalActionJson(value) {
    if (Array.isArray(value)) {
        return `[${value.map(item => canonicalActionJson(item)).join(",")}]`;
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
        return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalActionJson(value[key])}`).join(",")}}`;
    }
    if (typeof value === "number" && !Number.isFinite(value)) return "null";
    return JSON.stringify(value ?? null);
}

function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

/**
 * Same parent power damage derivation as H3D realtime combat powerCatalog.
 * Hall records use the 18,000-100,000 score scale, divided by 1,000.
 */
export function deriveParentPowerDamage(power) {
    const record = isPlainObject(power) ? power : {};
    const score = typeof record.score === "number" && Number.isFinite(record.score) ? record.score : null;
    const tier = typeof record.tier === "number" && Number.isFinite(record.tier) ? record.tier : null;
    const normalizedScore = score == null || score <= 0 ? 50 : clampNumber(score / 1000, 0, 100);
    const safeTier = tier == null ? 1 : clampNumber(Math.round(tier), 1, 10);
    return clampNumber(Math.round(38 + normalizedScore * 0.25 + safeTier * 4), 30, 100);
}

/** Effective action damage used by H3D multi-hit validation (override, then parent). */
export function resolveActionEffectiveDamage(power, action) {
    const balance = isPlainObject(action?.balance) ? action.balance : null;
    if (balance && typeof balance.damage === "number" && Number.isInteger(balance.damage)
        && balance.damage >= ACTION_BALANCE_LIMITS.damage.min
        && balance.damage <= ACTION_BALANCE_LIMITS.damage.max) {
        return { totalDamage: balance.damage, source: "balance.damage" };
    }
    return { totalDamage: deriveParentPowerDamage(power), source: "parent power derivation" };
}

export function validateMultiHitConfig(value, totalDamage) {
    if (!isPlainObject(value)) return "execution.multiHit must be a plain object.";
    const unknown = Object.keys(value).filter(key => !ALLOWED_MULTI_HIT_FIELDS.has(key));
    if (unknown.length) return `execution.multiHit has unknown field(s): ${unknown.join(", ")}.`;
    const { minHitCount, maxHitCount, minIntervalMs, maxIntervalMs, minDamagePerHit, maxDamagePerHit } = MULTI_HIT_LIMITS;
    if (!Number.isInteger(value.hitCount) || value.hitCount < minHitCount || value.hitCount > maxHitCount) {
        return `execution.multiHit.hitCount must be an integer from ${minHitCount} to ${maxHitCount}.`;
    }
    if (typeof value.hitIntervalMs !== "number" || !Number.isFinite(value.hitIntervalMs)
        || value.hitIntervalMs < minIntervalMs || value.hitIntervalMs > maxIntervalMs) {
        return `execution.multiHit.hitIntervalMs must be a finite number from ${minIntervalMs} to ${maxIntervalMs}.`;
    }
    if (!Array.isArray(value.damagePerHit) || value.damagePerHit.length !== value.hitCount) {
        return "execution.multiHit.damagePerHit must be an array with one value per hit.";
    }
    for (const damage of value.damagePerHit) {
        if (!Number.isInteger(damage) || damage < minDamagePerHit || damage > maxDamagePerHit) {
            return `execution.multiHit.damagePerHit values must be integers from ${minDamagePerHit} to ${maxDamagePerHit}.`;
        }
    }
    if (totalDamage != null) {
        if (typeof totalDamage !== "number" || !Number.isFinite(totalDamage) || totalDamage <= 0) {
            return "Multi-hit action total damage must be a positive number.";
        }
        const sum = value.damagePerHit.reduce((total, damage) => total + damage, 0);
        if (sum !== totalDamage) {
            return `execution.multiHit.damagePerHit total ${sum} must equal the action total damage ${totalDamage}.`;
        }
    }
    return null;
}

export function validateActionBalance(value) {
    if (!isPlainObject(value)) return "must be a plain object.";
    const unknown = Object.keys(value).filter(key => !ALLOWED_BALANCE_FIELDS.has(key));
    if (unknown.length) return `has unknown field(s): ${unknown.join(", ")}.`;
    if (value.damage !== undefined) {
        if (typeof value.damage !== "number" || !Number.isInteger(value.damage)
            || value.damage < ACTION_BALANCE_LIMITS.damage.min || value.damage > ACTION_BALANCE_LIMITS.damage.max) {
            return `damage must be an integer from ${ACTION_BALANCE_LIMITS.damage.min} to ${ACTION_BALANCE_LIMITS.damage.max}.`;
        }
    }
    if (value.energyCost !== undefined) {
        if (typeof value.energyCost !== "number" || !Number.isInteger(value.energyCost)
            || value.energyCost < ACTION_BALANCE_LIMITS.energyCost.min || value.energyCost > ACTION_BALANCE_LIMITS.energyCost.max) {
            return `energyCost must be an integer from ${ACTION_BALANCE_LIMITS.energyCost.min} to ${ACTION_BALANCE_LIMITS.energyCost.max}.`;
        }
    }
    if (value.cooldownSeconds !== undefined) {
        if (typeof value.cooldownSeconds !== "number" || !Number.isFinite(value.cooldownSeconds)
            || value.cooldownSeconds < ACTION_BALANCE_LIMITS.cooldownSeconds.min || value.cooldownSeconds > ACTION_BALANCE_LIMITS.cooldownSeconds.max) {
            return `cooldownSeconds must be a finite number from ${ACTION_BALANCE_LIMITS.cooldownSeconds.min} to ${ACTION_BALANCE_LIMITS.cooldownSeconds.max}.`;
        }
    }
    return null;
}

/** Full strict validation for new, appended or explicitly modified actions. */
export function validateStrictAction(value, context = {}) {
    if (!isPlainObject(value)) return "action must be a plain object.";
    const unknown = Object.keys(value).filter(key => !ALLOWED_ACTION_FIELDS.has(key));
    if (unknown.length) return `has unknown field(s): ${unknown.join(", ")}.`;
    if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 80) return "name must be a non-empty string up to 80 characters.";
    if (typeof value.description !== "string" || value.description.length > 1200) return "description must be a string up to 1200 characters.";
    if (!roles.includes(String(value.combatRole))) return "combatRole is invalid.";
    if (value.id !== undefined && (typeof value.id !== "string" || !value.id.trim() || value.id.length > 100)) return "id must be a non-empty string up to 100 characters.";
    if (value.sizeManipulationMode !== undefined && value.sizeManipulationMode !== "growth" && value.sizeManipulationMode !== "shrinking") return "sizeManipulationMode is invalid.";
    if (value.activationType !== undefined && !activationTypes.includes(String(value.activationType))) return "activationType is invalid.";
    if (!ranges.includes(String(value.range))) return "range is invalid.";
    if (!targets.includes(String(value.targetType))) return "targetType is invalid.";
    if (value.isDefault !== undefined && typeof value.isDefault !== "boolean") return "isDefault must be a boolean.";
    if (value.visualProfileIds !== undefined && (!Array.isArray(value.visualProfileIds) || value.visualProfileIds.length > 12 || !value.visualProfileIds.every(id => typeof id === "string" && /^[\w-]{1,100}$/.test(id)))) return "visualProfileIds is invalid.";
    if (value.visualProfiles !== undefined && (!Array.isArray(value.visualProfiles) || value.visualProfiles.length > 12)) return "visualProfiles must be an array of up to 12 profiles.";
    if (value.characterAnimation !== undefined) {
        if (!isPlainObject(value.characterAnimation)) return "characterAnimation must be a plain object.";
        const unknownCues = Object.keys(value.characterAnimation).filter(key => !ALLOWED_CHARACTER_ANIMATION_FIELDS.has(key));
        if (unknownCues.length) return `characterAnimation has unknown field(s): ${unknownCues.join(", ")}.`;
        if (Object.values(value.characterAnimation).some(cue => typeof cue !== "string" || cue.length > 100)) return "characterAnimation cues must be strings up to 100 characters.";
    }
    for (const field of ["reactionAnimation", "impactPresentation", "soundCue"]) {
        if (value[field] !== undefined && (typeof value[field] !== "string" || value[field].length > 200)) return `${field} must be a string up to 200 characters.`;
    }
    if (value.statusEffects !== undefined) {
        if (!Array.isArray(value.statusEffects) || value.statusEffects.length > 12) return "statusEffects must be an array of up to 12 effects.";
        for (const effect of value.statusEffects) {
            if (!isPlainObject(effect)) return "each statusEffect must be a plain object.";
            if (typeof effect.type !== "string" || !statusTypes.includes(effect.type)) return "statusEffect type is invalid.";
            if (typeof effect.duration !== "number" || !Number.isInteger(effect.duration) || effect.duration < 1 || effect.duration > 20) return "statusEffect duration must be an integer from 1 to 20.";
            if (typeof effect.value !== "number" || !Number.isFinite(effect.value) || effect.value < 0 || effect.value > 1000) return "statusEffect value must be a finite number from 0 to 1000.";
        }
    }
    // Stage 2B behavior contracts mirror the H3D runtime catalog gates so an
    // invalid role/target/status combination is rejected in Hall and H3D alike.
    const configuredBehavior = value.execution?.behaviorId;
    const stage2bBehavior = ["restraint", "knockback", "stealth", "cleanse"].includes(configuredBehavior)
        || (configuredBehavior === "beam" && value.combatRole === "Control");
    if (stage2bBehavior) {
        const selfSupport = configuredBehavior === "stealth" || configuredBehavior === "cleanse";
        if (selfSupport) {
            if (!["Utility", "Defensive"].includes(value.combatRole) || value.targetType !== "Self") {
                return `${configuredBehavior} requires a Utility or Defensive Self action.`;
            }
        } else {
            if (value.combatRole !== "Control" || value.targetType !== "Single Target") {
                return `${configuredBehavior} requires a Control Single Target action.`;
            }
        }
        const effects = Array.isArray(value.statusEffects) ? value.statusEffects : [];
        if (configuredBehavior !== "cleanse" && effects.length === 0) {
            return `${configuredBehavior} requires at least one status effect.`;
        }
        for (const effect of effects) {
            const beneficial = beneficialStatusTypes.has(effect.type);
            if (selfSupport && !beneficial) return `${configuredBehavior} status effects must be beneficial.`;
            if (!selfSupport && beneficial) return `${configuredBehavior} status effects must be harmful.`;
        }
    }
    if (value.execution !== undefined) {
        if (!isPlainObject(value.execution)) return "execution must be a plain object.";
        const unknownExecution = Object.keys(value.execution).filter(key => !ALLOWED_EXECUTION_FIELDS.has(key));
        if (unknownExecution.length) return `execution has unknown field(s): ${unknownExecution.join(", ")}.`;
        if (!mechanics.includes(String(value.execution.mechanic))) return "execution.mechanic is invalid.";
        if (value.execution.behaviorId !== undefined && !behaviorIds.includes(String(value.execution.behaviorId))) return "execution.behaviorId is invalid.";
        if (value.execution.motion !== undefined && !motions.includes(String(value.execution.motion))) return "execution.motion is invalid.";
        if (value.execution.bodyPart !== undefined && !bodyParts.includes(String(value.execution.bodyPart))) return "execution.bodyPart is invalid.";
        for (const key of ["extensionMultiplier", "durationMs", "recoveryMs", "maxTargets"]) {
            if (value.execution[key] !== undefined && (typeof value.execution[key] !== "number" || !Number.isFinite(value.execution[key]))) return `execution.${key} must be a finite number.`;
        }
        if (typeof value.execution.extensionMultiplier === "number" && (value.execution.extensionMultiplier < 1 || value.execution.extensionMultiplier > 3)) return "execution.extensionMultiplier must be from 1 to 3.";
        if (typeof value.execution.durationMs === "number" && (value.execution.durationMs < 100 || value.execution.durationMs > 5000)) return "execution.durationMs must be from 100 to 5000.";
        if (typeof value.execution.recoveryMs === "number" && (value.execution.recoveryMs < 100 || value.execution.recoveryMs > 5000)) return "execution.recoveryMs must be from 100 to 5000.";
        if (typeof value.execution.maxTargets === "number" && (!Number.isInteger(value.execution.maxTargets) || value.execution.maxTargets < 1 || value.execution.maxTargets > 12)) return "execution.maxTargets must be an integer from 1 to 12.";
        if (value.execution.multiHit !== undefined) {
            if (value.execution.behaviorId !== "multi-hit") return "execution.multiHit requires execution.behaviorId \"multi-hit\".";
            const multiHitError = validateMultiHitConfig(value.execution.multiHit);
            if (multiHitError) return multiHitError;
        }
    }
    // Stage 2C multi-target attack contracts mirror the H3D runtime catalog
    // gates. Damage-only attacks may omit statusEffects or provide an empty array.
    const stage2cBehavior = Object.prototype.hasOwnProperty.call(multiTargetMechanics, String(configuredBehavior))
        ? configuredBehavior
        : null;
    if (stage2cBehavior) {
        if (stage2cBehavior === "chain-attack") {
            if (value.combatRole !== "Offensive" || value.targetType !== "Area of Effect (AoE)") {
                return "chain-attack requires an Offensive Area of Effect (AoE) action.";
            }
        } else if (!["Offensive", "Control"].includes(value.combatRole) || value.targetType !== "Area of Effect (AoE)") {
            return `${stage2cBehavior} requires an Offensive or Control Area of Effect (AoE) action.`;
        }
        if (!["Touch", "Melee", "Ranged", "Global"].includes(value.range)) {
            return `${stage2cBehavior} requires a non-Self range.`;
        }
        if (!multiTargetMechanics[stage2cBehavior].has(value.execution.mechanic)) {
            return `${stage2cBehavior} requires a compatible mechanic.`;
        }
        const durationMs = value.execution.durationMs;
        const recoveryMs = value.execution.recoveryMs;
        if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
            return `${stage2cBehavior} execution.durationMs must be an integer from 100 to 5000.`;
        }
        if (typeof recoveryMs !== "number" || !Number.isInteger(recoveryMs) || recoveryMs < 100 || recoveryMs > 5000) {
            return `${stage2cBehavior} execution.recoveryMs must be an integer from 100 to 5000.`;
        }
        const maxTargets = value.execution.maxTargets;
        if (typeof maxTargets !== "number" || !Number.isInteger(maxTargets) || maxTargets < multiTargetMinTargets || maxTargets > multiTargetMaxTargets) {
            return `${stage2cBehavior} execution.maxTargets must be an integer from ${multiTargetMinTargets} to ${multiTargetMaxTargets}.`;
        }
        const effects = Array.isArray(value.statusEffects) ? value.statusEffects : [];
        for (const effect of effects) {
            if (!supportedCombatStatusTypes.has(effect.type)) {
                return `${stage2cBehavior} has an unsupported status effect.`;
            }
            if (beneficialStatusTypes.has(effect.type)) {
                return `${stage2cBehavior} status effects must be harmful.`;
            }
        }
    }
    // Stage 2D reactive defense contracts mirror the H3D runtime catalog gates.
    // Counter and damage-reflection are strictly Defensive Self guard actions.
    const reactiveBehavior = Object.prototype.hasOwnProperty.call(reactiveDefenseMechanics, String(configuredBehavior))
        ? configuredBehavior
        : null;
    if (reactiveBehavior) {
        if (value.combatRole !== "Defensive" || value.targetType !== "Self" || value.range !== "Self") {
            return `${reactiveBehavior} requires a Defensive Self action with Self range.`;
        }
        if (!reactiveDefenseMechanics[reactiveBehavior].has(value.execution?.mechanic)) {
            return `${reactiveBehavior} requires a compatible mechanic.`;
        }
        if (value.execution?.motion !== "guard") {
            return `${reactiveBehavior} requires execution.motion guard.`;
        }
        if (!reactiveDefenseBodyParts.has(value.execution?.bodyPart)) {
            return `${reactiveBehavior} requires an approved guard bodyPart.`;
        }
        const durationMs = value.execution?.durationMs;
        const recoveryMs = value.execution?.recoveryMs;
        if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
            return `${reactiveBehavior} execution.durationMs must be an integer from 100 to 5000.`;
        }
        if (typeof recoveryMs !== "number" || !Number.isInteger(recoveryMs) || recoveryMs < 100 || recoveryMs > 5000) {
            return `${reactiveBehavior} execution.recoveryMs must be an integer from 100 to 5000.`;
        }
        if (value.execution?.maxTargets !== 1) {
            return `${reactiveBehavior} execution.maxTargets must be exactly 1.`;
        }
        const effects = Array.isArray(value.statusEffects) ? value.statusEffects : [];
        if (effects.length === 0) {
            return `${reactiveBehavior} requires at least one status effect.`;
        }
        for (const effect of effects) {
            if (!isPlainObject(effect)) return `${reactiveBehavior} has an invalid or unsupported status effect.`;
            if (Object.keys(effect).some(key => !reactiveDefenseStatusFields.has(key))) {
                return `${reactiveBehavior} statusEffect has unknown field(s).`;
            }
            if (supportedCombatStatusTypes.has(effect.type) && !beneficialStatusTypes.has(effect.type)) {
                return `${reactiveBehavior} status effects must be beneficial.`;
            }
            if (!reactiveDefenseStatusTypes.has(effect.type)) {
                return `${reactiveBehavior} has an unsupported status effect.`;
            }
        }
    }
    // Stage 2E hybrid jump contract: Utility Self Global actions with approved
    // mechanics/motion/bodyPart, exact integer timing, maxTargets 1 and optional
    // evasion_up-only self status effects (p22 defines none).
    if (configuredBehavior === "jump") {
        // Preserve the one pre-Stage-2E stored jump-shaped action (Power 92
        // "Elastic Bounce") as a valid legacy stored action. It is not an
        // executable Stage 2E jump configuration, so it keeps its original
        // legacy shape and is never promoted to the Stage 2E jump contract.
        const isLegacyElasticBounce = value.id === undefined
            && value.name === "Elastic Bounce"
            && value.combatRole === "Utility"
            && value.targetType === "Self"
            && value.range === "Global"
            && value.execution?.mechanic === "elasticity"
            && value.execution?.motion === "leap"
            && value.execution?.bodyPart === "whole-body"
            && value.execution?.durationMs === undefined
            && value.execution?.recoveryMs === undefined
            && value.execution?.maxTargets === undefined
            && value.statusEffects === undefined;
        if (isLegacyElasticBounce) return null;
        if (value.combatRole !== "Utility" || value.targetType !== "Self" || value.range !== "Global") {
            return "jump requires a Utility Self action with Global range.";
        }
        if (!jumpMechanics.has(value.execution?.mechanic)) {
            return "jump requires a compatible mechanic.";
        }
        if (value.execution?.motion !== "leap") {
            return "jump requires execution.motion leap.";
        }
        if (value.execution?.bodyPart !== "both-legs") {
            return "jump requires execution.bodyPart both-legs.";
        }
        const durationMs = value.execution?.durationMs;
        const recoveryMs = value.execution?.recoveryMs;
        if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
            return "jump execution.durationMs must be an integer from 100 to 5000.";
        }
        if (typeof recoveryMs !== "number" || !Number.isInteger(recoveryMs) || recoveryMs < 100 || recoveryMs > 5000) {
            return "jump execution.recoveryMs must be an integer from 100 to 5000.";
        }
        if (value.execution?.maxTargets !== 1) {
            return "jump execution.maxTargets must be exactly 1.";
        }
        if (value.statusEffects !== undefined && !Array.isArray(value.statusEffects)) {
            return "jump statusEffects must be an array when present.";
        }
        const effects = Array.isArray(value.statusEffects) ? value.statusEffects : [];
        if (effects.length > 12) return "jump has too many status effects.";
        for (const effect of effects) {
            if (!isPlainObject(effect)) return "jump has an invalid or unsupported status effect.";
            if (Object.keys(effect).some(key => !jumpStatusFields.has(key))) {
                return "jump statusEffect has unknown field(s).";
            }
            if (!jumpStatusTypes.has(effect.type)) {
                return "jump has an unsupported status effect.";
            }
            if (typeof effect.duration !== "number" || !Number.isInteger(effect.duration) || effect.duration < 1 || effect.duration > 20) {
                return "jump statusEffect duration must be an integer from 1 to 20.";
            }
            if (typeof effect.value !== "number" || !Number.isFinite(effect.value) || effect.value < 0 || effect.value > 1000) {
                return "jump statusEffect value must be a finite number from 0 to 1000.";
            }
        }
    }
    // Stage 2F scan contract: Utility Single Target Global actions with approved
    // generic/project/whole-body execution, exact integer timing, maxTargets 1,
    // exposed required and optional focus only.
    if (configuredBehavior === "scan") {
        if (value.combatRole !== "Utility" || value.targetType !== "Single Target" || value.range !== "Global") {
            return "scan requires a Utility Single Target action with Global range.";
        }
        if (!scanMechanics.has(value.execution?.mechanic)) {
            return "scan requires a compatible mechanic.";
        }
        if (value.execution?.motion !== "project") {
            return "scan requires execution.motion project.";
        }
        if (value.execution?.bodyPart !== "whole-body") {
            return "scan requires execution.bodyPart whole-body.";
        }
        const durationMs = value.execution?.durationMs;
        const recoveryMs = value.execution?.recoveryMs;
        if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
            return "scan execution.durationMs must be an integer from 100 to 5000.";
        }
        if (typeof recoveryMs !== "number" || !Number.isInteger(recoveryMs) || recoveryMs < 100 || recoveryMs > 5000) {
            return "scan execution.recoveryMs must be an integer from 100 to 5000.";
        }
        if (value.execution?.maxTargets !== 1) {
            return "scan execution.maxTargets must be exactly 1.";
        }
        if (!Array.isArray(value.statusEffects) || value.statusEffects.length === 0 || value.statusEffects.length > 12) {
            return "scan requires 1 to 12 status effects.";
        }
        const seenTypes = new Set();
        for (const effect of value.statusEffects) {
            if (!isPlainObject(effect)) return "scan has an invalid or unsupported status effect.";
            if (Object.keys(effect).some(key => !scanStatusFields.has(key))) {
                return "scan statusEffect has unknown field(s).";
            }
            if (!scanStatusTypes.has(effect.type)) {
                return "scan has an unsupported status effect.";
            }
            if (seenTypes.has(effect.type)) {
                return "scan has a duplicate status effect.";
            }
            seenTypes.add(effect.type);
            if (typeof effect.duration !== "number" || !Number.isInteger(effect.duration) || effect.duration < 1 || effect.duration > 20) {
                return "scan statusEffect duration must be an integer from 1 to 20.";
            }
            if (typeof effect.value !== "number" || !Number.isFinite(effect.value) || effect.value < 0 || effect.value > 1000) {
                return "scan statusEffect value must be a finite number from 0 to 1000.";
            }
        }
        if (!seenTypes.has("exposed")) {
            return "scan requires an exposed status effect.";
        }
    }
    // Stage 2G life-drain contract: Offensive Single Target Action with one of
    // the three approved execution shapes, exact integer timing, maxTargets 1,
    // required life_drain plus bleed or energy_drain only.
    if (configuredBehavior === "life-drain") {
        if (value.combatRole !== "Offensive" || value.targetType !== "Single Target" || !["Melee", "Ranged"].includes(value.range)) {
            return "life-drain requires an Offensive Single Target action with Melee or Ranged range.";
        }
        if (value.activationType !== "Action") {
            return "life-drain requires Action activationType.";
        }
        const rangeShapeOk = value.range === "Ranged"
            ? (value.execution?.mechanic === "energy-projection" && value.execution?.motion === "project" && value.execution?.bodyPart === "right-arm")
            : (value.execution?.motion === "grab" && (
                (value.execution?.mechanic === "energy-projection" && value.execution?.bodyPart === "both-arms")
                || (value.execution?.mechanic === "generic" && value.execution?.bodyPart === "torso")
            ));
        if (!rangeShapeOk) {
            return "life-drain has an unsupported execution shape for its range.";
        }
        if (!lifeDrainMechanicsAllowed(value.execution?.mechanic)) {
            return "life-drain has an incompatible mechanic.";
        }
        const durationMs = value.execution?.durationMs;
        const recoveryMs = value.execution?.recoveryMs;
        if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
            return "life-drain execution.durationMs must be an integer from 100 to 5000.";
        }
        if (typeof recoveryMs !== "number" || !Number.isInteger(recoveryMs) || recoveryMs < 100 || recoveryMs > 5000) {
            return "life-drain execution.recoveryMs must be an integer from 100 to 5000.";
        }
        if (value.execution?.maxTargets !== 1) {
            return "life-drain execution.maxTargets must be exactly 1.";
        }
        if (!Array.isArray(value.statusEffects) || value.statusEffects.length < 2 || value.statusEffects.length > 3) {
            return "life-drain requires 2 or 3 status effects.";
        }
        const seenTypes = new Set();
        for (const effect of value.statusEffects) {
            if (!isPlainObject(effect)) return "life-drain has an invalid or unsupported status effect.";
            if (Object.keys(effect).some(key => !lifeDrainStatusFields.has(key))) {
                return "life-drain statusEffect has unknown field(s).";
            }
            if (!lifeDrainStatusTypes.has(effect.type)) {
                return "life-drain has an unsupported status effect.";
            }
            if (seenTypes.has(effect.type)) {
                return "life-drain has a duplicate status effect.";
            }
            seenTypes.add(effect.type);
            if (typeof effect.duration !== "number" || !Number.isInteger(effect.duration) || effect.duration < 1 || effect.duration > 20) {
                return "life-drain statusEffect duration must be an integer from 1 to 20.";
            }
            if (typeof effect.value !== "number" || !Number.isFinite(effect.value) || effect.value <= 0 || effect.value > 1000) {
                return "life-drain statusEffect value must be a finite number greater than 0.";
            }
            if ((effect.type === "life_drain" || effect.type === "energy_drain") && effect.value > 100) {
                return "life-drain percentage statusEffect value must be from 0 to 100.";
            }
        }
        if (!seenTypes.has("life_drain")) {
            return "life-drain requires a life_drain status effect.";
        }
        if (!seenTypes.has("bleed") && !seenTypes.has("energy_drain")) {
            return "life-drain requires a bleed or energy_drain status effect.";
        }
    }
    if (value.balance !== undefined) {
        const balanceError = validateActionBalance(value.balance);
        if (balanceError) return `balance ${balanceError}`;
    }
    if (value.execution?.multiHit) {
        // Explicit balance.damage is always checked, even without parent context.
        const hasExplicitDamage = isPlainObject(value.balance) && typeof value.balance.damage === "number";
        if (hasExplicitDamage || isPlainObject(context.power)) {
            const effective = resolveActionEffectiveDamage(context.power, value);
            const totalError = validateMultiHitConfig(value.execution.multiHit, effective.totalDamage);
            if (totalError) {
                return `${totalError} Effective total ${effective.totalDamage} comes from ${effective.source}.`;
            }
        }
    }
    return null;
}

function actionLabel(action, index) {
    const name = isPlainObject(action) && typeof action.name === "string" && action.name.trim() ? ` ("${action.name.trim()}")` : "";
    return `Action ${index + 1}${name}`;
}

/**
 * Two-tier validation:
 * - Tier 1: stored actions at their stored positions are accepted without strict
 *   validation only when canonical JSON is byte-identical to the stored action.
 * - Tier 2: appended actions and explicitly modified stored actions must pass full
 *   strict validation. Removing or reordering stored actions is rejected.
 */
export function validatePowerActionsPatch(incoming, storedActions, context = {}) {
    if (!Array.isArray(incoming)) return { ok: false, error: "Actions must be an array." };
    if (incoming.length > 40) return { ok: false, error: "A power can have at most 40 actions." };
    const stored = Array.isArray(storedActions) ? storedActions : [];
    if (incoming.length < stored.length) {
        return { ok: false, error: `Removing existing actions is not allowed. Expected at least ${stored.length} action(s), received ${incoming.length}.` };
    }
    const storedCanonical = stored.map(canonicalActionJson);
    const incomingCanonical = incoming.map(canonicalActionJson);
    for (let index = 0; index < stored.length; index += 1) {
        if (incomingCanonical[index] === storedCanonical[index]) continue;
        const movedFrom = storedCanonical.findIndex((canonical, storedIndex) => storedIndex !== index && canonical === incomingCanonical[index]);
        if (movedFrom >= 0) {
            return { ok: false, error: `${actionLabel(incoming[index], index)} cannot be reordered or replaced with another existing action.` };
        }
    }
    let defaults = 0;
    for (let index = 0; index < incoming.length; index += 1) {
        const action = incoming[index];
        if (isPlainObject(action) && action.isDefault === true) defaults += 1;
        if (index < stored.length && incomingCanonical[index] === storedCanonical[index]) continue;
        const error = validateStrictAction(action, context);
        if (error) {
            return {
                ok: false,
                error: index < stored.length
                    ? `${actionLabel(action, index)} modifies an existing action but does not pass strict validation: ${error}`
                    : `${actionLabel(action, index)}: ${error}`,
            };
        }
    }
    if (defaults > 1) return { ok: false, error: "Actions contain more than one default technique." };
    return { ok: true, actions: incoming };
}
