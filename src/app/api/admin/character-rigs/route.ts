import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { CharacterModelConfig } from "@/types";
import type { CharacterAppearanceConfig } from "@/types/character-appearance";

type EquipmentAttachment = {
    objectId: string;
    attachmentPoint: string;
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
};

const objectLibrary = db.collection<{ id: string }>("objectLibrary");
const validVector = (value: unknown, min: number, max: number): value is [number, number, number] =>
    Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max);

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json() as {
            characterId?: number;
            appearanceProfileAction?: "approve" | "reject" | "save_notes";
            appearanceConfigAction?: "save_draft" | "approve" | "reject";
            appearanceConfig?: unknown;
            reviewNotes?: string;
            equipmentConfigAction?: "save";
            equipment?: EquipmentAttachment[];
            equipmentPowerActionsConfigAction?: "save";
            equipmentPowerActions?: Array<{ powerId: number; equipmentObjectId: string | null; action: string }>;
            modelConfig?: {
                bodyType?: string;
                bodySize?: string;
                proportions?: Partial<{
                    overallBodyWidth: number; stature: number; torsoWidth: number; shoulderWidth: number; hipWidth: number;
                    upperArmWidth: number; forearmWidth: number; thighWidth: number; lowerLegWidth: number;
                    armLength: number; legLength: number; headSize: number; neckWidth: number;
                    handSize: number; footSize: number;
                }>;
                floorOffset?: number;
            } | null;
        };

        if (typeof body.characterId !== "number" || !Number.isInteger(body.characterId) || body.characterId < 1) {
            return NextResponse.json({ error: "A valid characterId is required." }, { status: 400 });
        }

        if (body.equipmentPowerActionsConfigAction !== undefined) {
            const allowedActions = ["none", "throw", "throw-return", "ricochet", "block", "melee", "energy-projection", "return", "passive"];
            if (body.equipmentPowerActionsConfigAction !== "save" || !Array.isArray(body.equipmentPowerActions) || body.equipmentPowerActions.length > 100) {
                return NextResponse.json({ error: "Power actions must be an array containing no more than 100 mappings." }, { status: 400 });
            }
            const character = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, powers: 1, equipment: 1 } });
            if (!character) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const linkedPowerIds = new Set((Array.isArray(character.powers) ? character.powers : []).map((power: unknown) => String(power && typeof power === "object" ? (power as { id?: unknown }).id : power)));
            const seenPowerIds = new Set<number>();
            const objectIds = new Set<string>();
            for (const mapping of body.equipmentPowerActions) {
                if (!mapping || !Number.isInteger(mapping.powerId) || !linkedPowerIds.has(String(mapping.powerId)) || seenPowerIds.has(mapping.powerId)
                    || !allowedActions.includes(mapping.action)
                    || (mapping.equipmentObjectId !== null && (typeof mapping.equipmentObjectId !== "string" || !mapping.equipmentObjectId.trim()))
                    || (mapping.action !== "none" && !mapping.equipmentObjectId)
                    || (mapping.action === "none" && mapping.equipmentObjectId !== null)) {
                    return NextResponse.json({ error: "A power action contains an invalid power, equipment object, or action." }, { status: 400 });
                }
                seenPowerIds.add(mapping.powerId);
                if (mapping.equipmentObjectId) objectIds.add(mapping.equipmentObjectId);
            }
            if (objectIds.size) {
                const existingObjects = await objectLibrary.find({ id: { $in: [...objectIds] } }, { projection: { _id: 0, id: 1 } }).toArray();
                if (existingObjects.length !== objectIds.size) return NextResponse.json({ error: "One or more selected equipment objects no longer exist." }, { status: 400 });
                const equippedIds = new Set(((character as { equipment?: Array<{ objectId: string }> }).equipment ?? []).map((item) => item.objectId));
                if ([...objectIds].some((id) => !equippedIds.has(id))) return NextResponse.json({ error: "Only equipment currently attached to this character can be assigned to a power." }, { status: 400 });
            }
            const equipmentPowerActions = body.equipmentPowerActions.map((mapping) => ({ powerId: mapping.powerId, equipmentObjectId: mapping.equipmentObjectId, action: mapping.action }));
            await collectionCharacters.updateOne({ id: body.characterId }, { $set: { equipmentPowerActions } });
            return NextResponse.json({ success: true, equipmentPowerActions });
        }

        if (body.equipmentConfigAction !== undefined) {
            if (body.equipmentConfigAction !== "save" || !Array.isArray(body.equipment) || body.equipment.length > 12) {
                return NextResponse.json({ error: "Equipment must be an array containing no more than 12 objects." }, { status: 400 });
            }
            const attachmentPoints = ["left-hand", "right-hand", "left-forearm", "right-forearm", "back", "chest", "head", "custom"];
            const ids = new Set<string>();
            for (const item of body.equipment) {
                if (!item || typeof item.objectId !== "string" || !item.objectId.trim() || ids.has(item.objectId)
                    || !attachmentPoints.includes(item.attachmentPoint)
                    || !validVector(item.position, -5, 5)
                    || !validVector(item.rotation, -360, 360)
                    || !validVector(item.scale, 0.05, 5)) {
                    return NextResponse.json({ error: "An equipment item has invalid attachment settings." }, { status: 400 });
                }
                ids.add(item.objectId);
            }
            const existing = await objectLibrary.find({ id: { $in: [...ids] } }, { projection: { _id: 0, id: 1 } }).toArray();
            if (existing.length !== ids.size) {
                return NextResponse.json({ error: "One or more selected objects no longer exist in the Object Library." }, { status: 400 });
            }
            const equipment = body.equipment.map((item) => ({
                objectId: item.objectId, attachmentPoint: item.attachmentPoint,
                position: item.position, rotation: item.rotation, scale: item.scale,
            }));
            const result = await collectionCharacters.updateOne({ id: body.characterId }, { $set: { equipment } });
            if (!result.matchedCount) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const persisted = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, equipment: 1 } });
            if (!persisted || JSON.stringify(persisted.equipment ?? []) !== JSON.stringify(equipment)) {
                return NextResponse.json({ error: "Equipment write did not persist. The database read-back did not match the submitted equipment." }, { status: 500 });
            }
            return NextResponse.json({ success: true, verified: true, equipment: persisted.equipment });
        }
        if (body.appearanceConfigAction !== undefined) {
            if (!["save_draft", "approve", "reject"].includes(body.appearanceConfigAction)) {
                return NextResponse.json({ error: "Invalid appearance configuration action." }, { status: 400 });
            }
            const config = body.appearanceConfig;
            if (!config || typeof config !== "object" || Array.isArray(config)) {
                return NextResponse.json({ error: "A valid appearance configuration object is required." }, { status: 400 });
            }
            const value = config as Record<string, unknown>;
            if (value.schemaVersion !== 1
                || !["manual", "reference_analysis", "description", "mixed"].includes(String(value.source))
                || typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 100
                || typeof value.needsReview !== "boolean") {
                return NextResponse.json({ error: "Configuration must use schemaVersion 1, a valid source, confidence from 0–100, and needsReview." }, { status: 400 });
            }
            for (const key of ["face", "hair", "outfit", "armor", "accessories", "materials"]) {
                if (value[key] !== undefined && (!value[key] || typeof value[key] !== "object" || Array.isArray(value[key]))) {
                    return NextResponse.json({ error: `The ${key} field must be an object.` }, { status: 400 });
                }
            }
            for (const key of ["customParts", "referenceImages"]) {
                if (value[key] !== undefined && (!Array.isArray(value[key]) || value[key].length > 100)) {
                    return NextResponse.json({ error: `${key} must be an array containing no more than 100 entries.` }, { status: 400 });
                }
            }
            if (JSON.stringify(config).length > 50000) {
                return NextResponse.json({ error: "Appearance configuration exceeds the 50 KB limit." }, { status: 413 });
            }
            const action = body.appearanceConfigAction;
            const appearanceConfig = {
                ...value,
                schemaVersion: 1,
                status: action === "approve" ? "approved" : action === "reject" ? "rejected" : "draft",
                needsReview: action !== "approve",
                updatedAt: new Date().toISOString(),
            } as CharacterAppearanceConfig;
            const result = await collectionCharacters.updateOne(
                { id: body.characterId },
                { $set: { appearanceConfig } }
            );
            if (!result.matchedCount) {
                return NextResponse.json({ error: "Character not found." }, { status: 404 });
            }
            const persisted = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, appearanceConfig: 1 } });
            if (!persisted?.appearanceConfig || JSON.stringify(persisted.appearanceConfig) !== JSON.stringify(appearanceConfig)) {
                return NextResponse.json({ error: "Appearance configuration write did not persist. The database read-back did not match the submitted configuration." }, { status: 500 });
            }
            return NextResponse.json({ success: true, verified: true, appearanceConfig: persisted.appearanceConfig });
        }

        if (body.appearanceProfileAction !== undefined) {
            if (body.appearanceProfileAction !== "approve" && body.appearanceProfileAction !== "reject" && body.appearanceProfileAction !== "save_notes") {
                return NextResponse.json({ error: "Invalid appearance profile action." }, { status: 400 });
            }
            const update: Record<string, unknown> = {};
            if (body.appearanceProfileAction === "approve") {
                update["appearanceProfile.status"] = "approved";
                update["appearanceProfile.needsReview"] = false;
                update["appearanceProfile.reviewNotes"] = typeof body.reviewNotes === "string" ? body.reviewNotes.slice(0, 1000) : "";
            } else if (body.appearanceProfileAction === "reject") {
                update["appearanceProfile.status"] = "rejected";
                update["appearanceProfile.needsReview"] = true;
                update["appearanceProfile.reviewNotes"] = typeof body.reviewNotes === "string" ? body.reviewNotes.slice(0, 1000) : "";
            } else {
                if (typeof body.reviewNotes !== "string" || body.reviewNotes.length > 1000) {
                    return NextResponse.json({ error: "Review notes must be 1,000 characters or fewer." }, { status: 400 });
                }
                update["appearanceProfile.reviewNotes"] = body.reviewNotes;
            }
            const result = await collectionCharacters.updateOne(
                { id: body.characterId, appearanceProfile: { $exists: true } },
                { $set: update }
            );
            if (!result.matchedCount) {
                return NextResponse.json({ error: "Character or appearance profile not found." }, { status: 404 });
            }
            return NextResponse.json({ success: true, action: body.appearanceProfileAction });
        }

        if (body.modelConfig === null) {
            const result = await collectionCharacters.updateOne(
                { id: body.characterId },
                { $unset: { modelConfig: "" } }
            );
            if (!result.matchedCount) {
                return NextResponse.json({ error: "Character not found or has a custom GLB model." }, { status: 404 });
            }
            return NextResponse.json({ success: true, modelConfig: null });
        }

        const bodyType = body.modelConfig?.bodyType;
        const bodySize = body.modelConfig?.bodySize;
        if ((bodyType !== "male" && bodyType !== "female")
            || (bodySize !== "tiny" && bodySize !== "small" && bodySize !== "normal" && bodySize !== "large")) {
            return NextResponse.json({ error: "Choose a valid base rig and body size." }, { status: 400 });
        }

        const floorOffset = body.modelConfig?.floorOffset ?? 0;
        if (typeof floorOffset !== "number" || !Number.isFinite(floorOffset) || floorOffset < -1 || floorOffset > 1) {
            return NextResponse.json({ error: "Character floor offset must be between -1 and 1." }, { status: 400 });
        }

        const allowedProportions = [
            "overallBodyWidth", "stature", "torsoWidth", "shoulderWidth", "hipWidth",
            "upperArmWidth", "forearmWidth", "thighWidth", "lowerLegWidth",
            "armLength", "legLength", "headSize", "neckWidth", "handSize", "footSize",
        ] as const;
        const suppliedProportions = body.modelConfig?.proportions ?? {};
        for (const [key, value] of Object.entries(suppliedProportions)) {
            const maximum = ["neckWidth", "overallBodyWidth", "upperArmWidth", "forearmWidth", "thighWidth", "lowerLegWidth"].includes(key) ? 2.25 : 1.5;
            if (!allowedProportions.includes(key as typeof allowedProportions[number])
                || typeof value !== "number" || !Number.isFinite(value) || value < 0.65 || value > maximum) {
                return NextResponse.json({ error: key === "neckWidth"
                    ? "Neck width must be between 0.65 and 2.25."
                    : key === "overallBodyWidth"
                        ? "Overall body width must be between 0.65 and 2.25."
                        : "Proportion values must be between 0.65 and 1.5." }, { status: 400 });
            }
        }

        const modelConfig: CharacterModelConfig = {
            bodyType: bodyType as CharacterModelConfig["bodyType"],
            bodySize: bodySize as CharacterModelConfig["bodySize"],
            ...(Object.keys(suppliedProportions).length > 0 ? { proportions: suppliedProportions } : {}),
            floorOffset,
        };
        const result = await collectionCharacters.updateOne(
            { id: body.characterId },
            { $set: { modelConfig } }
        );

        if (!result.matchedCount) {
            return NextResponse.json({ error: "Character not found or has a custom GLB model." }, { status: 404 });
        }
        const persisted = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, modelConfig: 1 } });
        if (!persisted?.modelConfig || JSON.stringify(persisted.modelConfig) !== JSON.stringify(modelConfig)) {
            return NextResponse.json({ error: "Character rig write did not persist. The database read-back did not match the submitted rig configuration." }, { status: 500 });
        }

        return NextResponse.json({ success: true, verified: true, modelConfig: persisted.modelConfig });
    } catch (error) {
        console.error("Failed to update character rig configuration:", error);
        return NextResponse.json({ error: "Unable to save the character configuration." }, { status: 500 });
    }
}
