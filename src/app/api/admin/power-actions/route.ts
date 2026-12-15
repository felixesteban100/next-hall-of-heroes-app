import { NextRequest, NextResponse } from "next/server";
import { collectionPowers, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { PowerAction } from "@/types";
import { POWER_BEHAVIOR_LIBRARY } from "@/lib/power-behaviors";

const roles = ["Offensive", "Defensive", "Control", "Utility"];
const mechanics = ["elasticity", "energy-projection", "force-field", "flight", "teleport", "strength", "restraint", "healing", "generic"];
const motions = ["strike", "grab", "whip", "leap", "extend", "pull", "sweep", "guard", "project"];
const bodyParts = ["left-arm", "right-arm", "both-arms", "left-leg", "right-leg", "both-legs", "torso", "whole-body"];
const activationTypes = ["Instant", "Action", "Passive", "Channeled"];
const ranges = ["Self", "Touch", "Melee", "Ranged", "Global"];
const targets = ["Self", "Single Target", "Area of Effect (AoE)", "Single Target / AoE", "Self / AoE"];
const statusTypes = ["burn", "bleed", "poison", "lifesteal", "life_drain", "stun", "root", "slow", "speed_up", "strength_up", "strength_down", "damage_up", "damage_down", "damage_reduction", "shield", "regen", "focus", "blind", "silence", "freeze", "paralyze", "evasion_up", "invisibility", "invulnerable", "exposed", "armor_break", "healing_block", "energy_drain"];

function validateActions(value: unknown): value is PowerAction[] {
    if (!Array.isArray(value) || value.length > 40) return false;
    let defaults = 0;
    for (const item of value) {
        if (!item || typeof item !== "object") return false;
        const action = item as Record<string, unknown>;
        if (typeof action.name !== "string" || !action.name.trim() || action.name.length > 80) return false;
        if (typeof action.description !== "string" || action.description.length > 1200) return false;
        if (!roles.includes(String(action.combatRole))) return false;
        if (action.id !== undefined && (typeof action.id !== "string" || action.id.length > 100)) return false;
        if (action.activationType !== undefined && !activationTypes.includes(String(action.activationType))) return false;
        if (!ranges.includes(String(action.range))) return false;
        if (!targets.includes(String(action.targetType))) return false;
        if (action.isDefault === true) defaults++;
        if (action.isDefault !== undefined && typeof action.isDefault !== "boolean") return false;
        if (action.visualProfileIds !== undefined && (!Array.isArray(action.visualProfileIds) || action.visualProfileIds.length > 12 || !action.visualProfileIds.every(id => typeof id === "string" && /^[\w-]{1,100}$/.test(id)))) return false;
        if (action.characterAnimation !== undefined) {
            if (!action.characterAnimation || typeof action.characterAnimation !== "object") return false;
            const animation = action.characterAnimation as Record<string, unknown>;
            if (Object.values(animation).some(value => typeof value !== "string" || value.length > 100)) return false;
        }
        for (const field of ["reactionAnimation", "impactPresentation", "soundCue"] as const) {
            if (action[field] !== undefined && (typeof action[field] !== "string" || action[field].length > 200)) return false;
        }
        if (action.statusEffects !== undefined) {
            if (!Array.isArray(action.statusEffects) || action.statusEffects.length > 12) return false;
            for (const effect of action.statusEffects) {
                if (!effect || typeof effect !== "object") return false;
                const status = effect as Record<string, unknown>;
                if (typeof status.type !== "string" || !statusTypes.includes(status.type)) return false;
                if (typeof status.duration !== "number" || !Number.isInteger(status.duration) || status.duration < 1 || status.duration > 20) return false;
                if (typeof status.value !== "number" || !Number.isFinite(status.value) || status.value < 0 || status.value > 1000) return false;
            }
        }
        if (action.execution !== undefined) {
            if (!action.execution || typeof action.execution !== "object") return false;
            const execution = action.execution as Record<string, unknown>;
            if (!mechanics.includes(String(execution.mechanic))) return false;
            if (execution.behaviorId !== undefined && !POWER_BEHAVIOR_LIBRARY.some(behavior => behavior.id === execution.behaviorId)) return false;
            if (execution.motion !== undefined && !motions.includes(String(execution.motion))) return false;
            if (execution.bodyPart !== undefined && !bodyParts.includes(String(execution.bodyPart))) return false;
            for (const key of ["extensionMultiplier", "durationMs", "recoveryMs", "maxTargets"]) {
                if (execution[key] !== undefined && (typeof execution[key] !== "number" || !Number.isFinite(execution[key] as number))) return false;
            }
            if (typeof execution.extensionMultiplier === "number" && (execution.extensionMultiplier < 1 || execution.extensionMultiplier > 3)) return false;
            if (typeof execution.durationMs === "number" && (execution.durationMs < 100 || execution.durationMs > 5000)) return false;
            if (typeof execution.recoveryMs === "number" && (execution.recoveryMs < 100 || execution.recoveryMs > 5000)) return false;
            if (typeof execution.maxTargets === "number" && (!Number.isInteger(execution.maxTargets) || execution.maxTargets < 1 || execution.maxTargets > 12)) return false;
        }
    }
    return defaults <= 1;
}

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as { powerId?: number; actions?: unknown };
        if (!Number.isInteger(body.powerId) || (body.powerId ?? 0) < 1) {
            return NextResponse.json({ error: "A valid powerId is required." }, { status: 400 });
        }
        if (!validateActions(body.actions)) {
            return NextResponse.json({ error: "Actions contain invalid fields or more than one default technique." }, { status: 400 });
        }
        const requestedProfileIds = [...new Set(body.actions.flatMap(action => action.visualProfileIds ?? []))];
        if (requestedProfileIds.length) {
            const found = await db.collection("powerVisualProfiles").countDocuments({ id: { $in: requestedProfileIds } });
            if (found !== requestedProfileIds.length) return NextResponse.json({ error: "One or more selected visual profiles no longer exist. Reload the library and try again." }, { status: 400 });
        }
        const result = await collectionPowers.updateOne(
            { id: body.powerId },
            { $set: { actions: body.actions } },
        );
        if (!result.matchedCount) return NextResponse.json({ error: "Power not found." }, { status: 404 });
        return NextResponse.json({ success: true, powerId: body.powerId, actions: body.actions });
    } catch {
        return NextResponse.json({ error: "Unable to save power actions." }, { status: 500 });
    }
}
