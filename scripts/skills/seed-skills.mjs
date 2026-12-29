/**
 * Prepared, non-destructive skills seed for Hall of Heroes.
 *
 * It builds the initial reusable `skills` catalog from each existing power
 * action (attack and buff categories, behavior, execution, targeting, damage,
 * healing, status effects, timings, cooldowns, costs, animation cues, and VFX)
 * and assigns the matching stable skill IDs to every character that already
 * has that power. Existing skills and existing character skill assignments are
 * preserved. Nothing is deleted or overwritten.
 *
 * Dry run by default. Set RUN_SKILLS_SEED=1 to write. Ensure MONGODB_URI is set.
 * Optional: MONGODB_DB_NAME (defaults to "test", matching Hall's connection).
 */
import { createHash } from "node:crypto";

const BUFF_BEHAVIORS = new Set(["defensive-shield", "stealth", "cleanse", "healing", "super-speed", "growth", "regeneration"]);
// H3D exposes five direct skill buttons per character; extra catalog skills stay reusable in Hall.
const MAX_ASSIGNED_SKILLS = 5;

function stableSkillId(powerId, actionId, actionName, index) {
    const key = actionId && String(actionId).trim()
        ? String(actionId).trim()
        : `${slug(actionName || "action")}-${index}`;
    return `skill:p${powerId}:${key}`;
}

function slug(value) {
    return String(value).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "skill";
}

function isRecord(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function numberValue(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function actionCategory(power, action, behaviorId) {
    if (behaviorId && BUFF_BEHAVIORS.has(behaviorId)) return "buff";
    if (action.combatRole === "Utility" && (action.targetType === "Self" || action.range === "Self")) return "buff";
    if (action.combatRole === "Defensive" && action.targetType === "Self") return "buff";
    return "attack";
}

function skillFromAction(power, rawAction, index) {
    const action = isRecord(rawAction) ? rawAction : {};
    const actionName = typeof action.name === "string" && action.name.trim() ? action.name.trim() : power.name;
    const execution = isRecord(action.execution) ? { ...action.execution } : {};
    const behaviorId = typeof execution.behaviorId === "string" ? execution.behaviorId : undefined;
    const category = actionCategory(power, action, behaviorId);
    const balance = isRecord(action.balance) ? action.balance : {};
    const energyCost = numberValue(balance.energyCost ?? power.energyCost);
    const cooldownSeconds = numberValue(balance.cooldownSeconds ?? power.cooldown);
    const damageAmount = numberValue(balance.damage);
    const statusEffects = Array.isArray(action.statusEffects)
        ? action.statusEffects.filter(isRecord).map(effect => ({
            type: effect.type,
            ...(numberValue(effect.durationSeconds ?? effect.duration) != null ? { durationSeconds: numberValue(effect.durationSeconds ?? effect.duration) } : {}),
            value: numberValue(effect.value) ?? 0,
        })).filter(effect => typeof effect.type === "string" && effect.type)
        : [];
    const visualProfileIds = Array.isArray(action.visualProfileIds)
        ? action.visualProfileIds.filter(id => typeof id === "string" && id)
        : [];
    const visuals = Array.isArray(action.visualProfiles) ? action.visualProfiles.filter(isRecord) : [];
    const animation = isRecord(action.characterAnimation) ? action.characterAnimation : {};
    const rangeLabels = new Set(["Self", "Touch", "Melee", "Ranged", "Global"]);
    const targetMode = action.targetType === "Self" || action.range === "Self"
        ? "self"
        : typeof action.targetType === "string" && action.targetType.includes("AoE")
            ? (behaviorId === "cone-attack" ? "cone" : behaviorId === "chain-attack" ? "chain" : "area")
            : "single-target";
    const buff = category === "buff"
        ? {
            type: behaviorId === "defensive-shield" ? "shield"
                : behaviorId === "stealth" ? "invisibility"
                    : behaviorId === "healing" || behaviorId === "regeneration" ? "regeneration"
                        : behaviorId ?? "generic",
            ...(numberValue(action.durationSeconds ?? power.durationSeconds) != null ? { durationSeconds: numberValue(action.durationSeconds ?? power.durationSeconds) } : {}),
            ...(statusEffects.length ? { statusEffects } : {}),
        }
        : undefined;
    const skill = {
        schemaVersion: 1,
        id: stableSkillId(power.id, action.id, actionName, index),
        name: actionName,
        description: typeof action.description === "string" && action.description.trim()
            ? action.description.trim()
            : (typeof power.description === "string" ? power.description : ""),
        category,
        behaviorId,
        execution: {
            ...execution,
            ...(behaviorId ? { behaviorId } : {}),
        },
        targeting: {
            mode: targetMode,
            ...(typeof action.targetType === "string" ? { targetType: action.targetType } : {}),
            ...(typeof action.range === "string" ? { range: action.range } : {}),
            ...(typeof action.range === "number" && Number.isFinite(action.range) ? { rangeMeters: action.range } : {}),
            ...(numberValue(execution.maxTargets) != null ? { maxTargets: numberValue(execution.maxTargets) } : {}),
        },
        ...(damageAmount != null || Number.isFinite(numberValue(action.damage)) ? { damage: { amount: damageAmount ?? numberValue(action.damage) } } : {}),
        ...(statusEffects.length ? { statusEffects } : {}),
        ...(buff ? { buff } : {}),
        ...(action.timing && isRecord(action.timing) ? { timing: action.timing } : {}),
        ...(cooldownSeconds != null ? { cooldownSeconds } : {}),
        ...(energyCost != null ? { resourceCost: { resource: "energy", amount: energyCost } } : {}),
        ...(visualProfileIds.length ? { visualProfileIds } : {}),
        ...(visuals.length ? { visuals } : {}),
        ...(Object.keys(animation).length > 0
            ? {
                animations: {
                    ...(typeof animation.cast === "string" ? { cast: animation.cast } : {}),
                    ...(typeof animation.movement === "string" ? { movement: animation.movement } : {}),
                    ...(typeof animation.recovery === "string" ? { recovery: animation.recovery } : {}),
                    ...(typeof action.reactionAnimation === "string" ? { reaction: action.reactionAnimation } : {}),
                    ...(typeof action.impactPresentation === "string" ? { impact: action.impactPresentation } : {}),
                    ...(typeof action.soundCue === "string" ? { soundCue: action.soundCue } : {}),
                },
            }
            : {}),
        ...(typeof action.sizeManipulationMode === "string" ? { metadata: { sizeManipulationMode: action.sizeManipulationMode } } : {}),
        tags: [power.name, power.combatRole, behaviorId].filter(Boolean).map(String),
        source: "bootstrap",
        metadata: { migratedFromPowerId: power.id, migratedFromActionId: action.id ?? null, sequenceIndex: index },
    };
    if (category === "buff" && buff && skill.buff) {
        if (buff.type === "super-speed") {
            const speed = numberValue(power.sizeManipulation?.speedMultiplier ?? execution.speedMultiplier) ?? numberValue(action.speedMultiplier);
            if (speed != null && speed > 0) skill.buff.speedMultiplier = speed;
        }
        if (buff.type === "growth" || buff.type === "shrinking") {
            const scale = numberValue(execution.scale ?? power.sizeManipulation?.growthScale);
            if (scale != null && scale > 0) skill.buff.scale = scale;
        }
        if (buff.type === "regeneration") {
            const regen = statusEffects.find(effect => effect.type === "regen");
            if (regen && regen.value > 0) {
                skill.buff.healthPerSecond = regen.value;
                skill.buff.durationSeconds = regen.durationSeconds ?? skill.buff.durationSeconds ?? 5;
                skill.buff.totalHealing = regen.value * (skill.buff.durationSeconds ?? 5);
            }
        }
    }
    // Range values that are labels stay labels; numeric range belongs in meters.
    if (skill.targeting && typeof skill.targeting.range === "string" && !rangeLabels.has(skill.targeting.range)) {
        const parsed = Number(skill.targeting.range);
        if (Number.isFinite(parsed) && parsed >= 0) {
            skill.targeting.rangeMeters = parsed;
            delete skill.targeting.range;
        }
    }
    return skill;
}

function skillIdForPowerAction(power, rawAction, index) {
    const action = isRecord(rawAction) ? rawAction : {};
    return stableSkillId(power.id, action.id, action.name || power.name, index);
}

function powerRefId(reference) {
    if (typeof reference === "number" && Number.isFinite(reference)) return reference;
    if (typeof reference === "string" && /^\d+$/.test(reference.trim())) return Number(reference.trim());
    if (isRecord(reference)) {
        const id = reference.id ?? reference.powerId;
        if (typeof id === "number" && Number.isFinite(id)) return id;
        if (typeof id === "string" && /^\d+$/.test(id)) return Number(id);
    }
    return null;
}

function characterSkillIds(character) {
    const candidates = [character.skills, character.skillRefs, character.skillIds, character.assignedSkills];
    for (const candidate of candidates) {
        const raw = Array.isArray(candidate) ? candidate : candidate != null ? [candidate] : [];
        const ids = [];
        for (const item of raw) {
            const id = typeof item === "string" ? item.trim()
                : typeof item === "number" ? String(item)
                    : isRecord(item) ? item.skillId ?? item.id : undefined;
            if (typeof id === "string" && id.trim() && !ids.includes(id.trim())) ids.push(id.trim());
        }
        if (ids.length > 0) return ids;
    }
    return [];
}

async function main() {
    const dryRun = process.env.RUN_SKILLS_SEED !== "1";
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is required.");
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(uri);
    await client.connect();
    try {
        const db = process.env.MONGODB_DB_NAME ? client.db(process.env.MONGODB_DB_NAME) : client.db("test");
        const powers = await db.collection("powers").find({}).toArray();
        const characters = await db.collection("characters").find({}, { projection: { _id: 1, id: 1, name: 1, powers: 1, skills: 1, skillRefs: 1, skillIds: 1, assignedSkills: 1 } }).toArray();
        const existingSkillDocs = await db.collection("skills").find({}, { projection: { _id: 1, id: 1 } }).toArray();
        const existingSkillIds = new Set();
        for (const document of existingSkillDocs) {
            if (typeof document._id === "string") existingSkillIds.add(document._id);
            if (typeof document.id === "string") existingSkillIds.add(document.id);
        }

        const generatedSkills = new Map();
        const powerSkillIds = new Map();
        const powerIds = new Set();
        const powerNameToId = new Map();
        for (const power of powers) {
            if (!power || typeof power.id !== "number" || typeof power.name !== "string" || !power.name.trim()) continue;
            powerIds.add(power.id);
            powerNameToId.set(power.name.trim().toLowerCase(), power.id);
            const actions = Array.isArray(power.actions) ? power.actions : [];
            const eligible = actions
                .map((action, index) => ({ action, index }))
                .filter(({ action }) => !(isRecord(action) && action.activationType === "Passive"));
            const skillIds = [];
            if (eligible.length > 0) {
                for (const { action, index } of eligible) {
                    const skill = skillFromAction(power, action, index);
                    // Idempotent stable contract in case the same action id appears twice.
                    const idHash = createHash("sha1").update(skill.id).digest("hex").slice(0, 6);
                    if (generatedSkills.has(skill.id) && generatedSkills.get(skill.id).metadata?.migratedFromPowerId !== power.id) {
                        skill.id = `${skill.id}:${idHash}`;
                    }
                    if (!generatedSkills.has(skill.id)) generatedSkills.set(skill.id, skill);
                    if (!skillIds.includes(skill.id)) skillIds.push(skill.id);
                }
            } else {
                const skill = skillFromAction(power, { name: power.name, description: power.description, combatRole: power.combatRole, targetType: power.targetType, range: power.range, execution: power.execution }, 0);
                generatedSkills.set(skill.id, skill);
                skillIds.push(skill.id);
            }
            powerSkillIds.set(power.id, skillIds);
        }

        const resolvePowerId = (reference) => {
            const direct = powerRefId(reference);
            if (direct != null && powerIds.has(direct)) return direct;
            if (typeof reference === "string") {
                const byName = powerNameToId.get(reference.trim().toLowerCase());
                if (byName != null) return byName;
            }
            if (isRecord(reference) && typeof reference.name === "string") {
                const byName = powerNameToId.get(reference.name.trim().toLowerCase());
                if (byName != null) return byName;
            }
            return null;
        };

        const generatedIds = new Set(generatedSkills.keys());
        const newSkills = [...generatedSkills.values()].filter(skill => !existingSkillIds.has(skill.id));
        const characterUpdates = [];
        const unassignedCharacters = [];
        for (const character of characters) {
            const existing = characterSkillIds(character);
            const refs = Array.isArray(character.powers) ? character.powers : [];
            const resolvedLists = [];
            const seenPowerIds = new Set();
            for (const reference of refs) {
                const powerId = resolvePowerId(reference);
                if (powerId == null || seenPowerIds.has(powerId)) continue;
                seenPowerIds.add(powerId);
                const ids = powerSkillIds.get(powerId) ?? [];
                if (ids.length > 0) resolvedLists.push(ids);
            }
            // Keep custom skill IDs that were not created by this seed script.
            const preserved = existing.filter(id => !generatedIds.has(id));
            const next = [];
            for (const id of preserved) {
                if (next.length >= MAX_ASSIGNED_SKILLS) break;
                if (!next.includes(id)) next.push(id);
            }
            // Round-robin across the character's resolved powers so one power does not fill every slot.
            for (let actionIndex = 0; next.length < MAX_ASSIGNED_SKILLS; actionIndex += 1) {
                let addedAny = false;
                for (const list of resolvedLists) {
                    const skillId = list[actionIndex];
                    if (!skillId) continue;
                    addedAny = true;
                    if (next.length >= MAX_ASSIGNED_SKILLS) break;
                    if (!next.includes(skillId)) next.push(skillId);
                }
                if (!addedAny || actionIndex > 100) break;
            }
            if (next.length === 0) {
                unassignedCharacters.push({ id: character.id, name: character.name, powers: refs });
            }
            if (next.length > 0 && next.join("|") !== existing.join("|")) {
                characterUpdates.push({ character, skills: next });
            }
        }

        console.log(`[skills-seed] ${dryRun ? "DRY RUN" : "APPLY"}`);
        console.log(`Powers scanned: ${powers.length}`);
        console.log(`Generated skill definitions: ${generatedSkills.size} (new: ${newSkills.length}, existing kept: ${generatedSkills.size - newSkills.length})`);
        console.log(`Characters to update skill assignments: ${characterUpdates.length} of ${characters.length}`);
        console.log(`Characters with no resolvable power or existing skill: ${unassignedCharacters.length}`);
        if (unassignedCharacters.length > 0) {
            console.log("Unassigned sample:", unassignedCharacters.slice(0, 15).map(character => `${character.name} (#${character.id})`).join(", "));
        }
        if (existingSkillIds.size > 0) {
            console.log(`Existing skills preserved: ${existingSkillIds.size}`);
        }
        if (dryRun) {
            console.log("No changes written. Set RUN_SKILLS_SEED=1 to apply this non-destructive seed.");
            return;
        }

        const skillsCollection = db.collection("skills");
        for (const skill of newSkills) {
            const now = new Date().toISOString();
            await skillsCollection.updateOne(
                { _id: skill.id },
                { $setOnInsert: { ...skill, _id: skill.id, createdAt: now, updatedAt: now, createdBy: "skills-seed" } },
                { upsert: true },
            );
        }
        await skillsCollection.createIndex({ category: 1, name: 1 }, { name: "skills_category_name" });
        await skillsCollection.createIndex({ behaviorId: 1 }, { name: "skills_behavior" });
        await skillsCollection.createIndex({ updatedAt: -1 }, { name: "skills_updated_at" });

        for (const { character, skills } of characterUpdates) {
            await db.collection("characters").updateOne({ _id: character._id }, { $set: { skills } });
        }
        console.log(`Inserted ${newSkills.length} new skills. Updated ${characterUpdates.length} character assignment lists.`);
    } finally {
        await client.close();
    }
}

main().catch(error => {
    console.error("[skills-seed] failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
