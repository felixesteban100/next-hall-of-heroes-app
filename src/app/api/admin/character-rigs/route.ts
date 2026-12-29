import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters, collectionPowers, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { CharacterModelConfig } from "@/types";
import type { CharacterAppearanceConfig } from "@/types/character-appearance";
import {
    getSizeManipulationActionModes,
    validateCharacterSizeManipulationOverrides,
} from "@/lib/size-manipulation";

type EquipmentAttachment = {
    objectId: string;
    attachmentPoint: string;
    placement?: { mode: "bone" | "surface"; parentNodeName?: string };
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
            saveAllConfigAction?: "save";
            saveAll?: { modelConfig: CharacterModelConfig; equipment: EquipmentAttachment[]; appearanceConfig: unknown; reviewNotes?: string };
            appearanceProfileAction?: "approve" | "reject" | "save_notes";
            appearanceConfigAction?: "save_draft" | "approve" | "reject";
            appearanceConfig?: unknown;
            reviewNotes?: string;
            equipmentConfigAction?: "save";
            equipment?: EquipmentAttachment[];
            equipmentPowerActionsConfigAction?: "save";
            equipmentPowerActions?: Array<{ powerId: number; equipmentObjectId: string | null; action: string }>;
            sizeManipulationOverridesConfigAction?: "save";
            sizeManipulationOverrides?: unknown;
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

        // Save every editable rig/appearance/equipment field in one database
        // operation. This prevents a partially successful Save All where one
        // independent PATCH succeeds and a later one fails.
        if (body.saveAllConfigAction !== undefined) {
            if (body.saveAllConfigAction !== "save" || !body.saveAll || typeof body.saveAll !== "object") {
                return NextResponse.json({ error: "A complete Save All payload is required." }, { status: 400 });
            }
            const { modelConfig, equipment: submittedEquipment, appearanceConfig: submittedAppearance } = body.saveAll;
            if (!modelConfig || !["male", "female"].includes(modelConfig.bodyType)
                || !["tiny", "small", "normal", "large"].includes(modelConfig.bodySize)
                || typeof modelConfig.floorOffset !== "number" || !Number.isFinite(modelConfig.floorOffset)
                || modelConfig.floorOffset < -1 || modelConfig.floorOffset > 1) {
                return NextResponse.json({ error: "Character rig settings are invalid." }, { status: 400 });
            }
            if (!Array.isArray(submittedEquipment) || submittedEquipment.length > 12) {
                return NextResponse.json({ error: "Equipment must contain no more than 12 attachments." }, { status: 400 });
            }
            const attachmentPoints = ["left-hand", "right-hand", "left-forearm", "right-forearm", "back", "chest", "head", "custom"];
            const equipmentIds = new Set<string>();
            for (const item of submittedEquipment) {
                if (!item || typeof item.objectId !== "string" || !item.objectId.trim()
                    || equipmentIds.has(item.objectId) || !attachmentPoints.includes(item.attachmentPoint)
                    || !validVector(item.position, -5, 5) || !validVector(item.rotation, -360, 360)
                    || !validVector(item.scale, 0.05, 5)) {
                    return NextResponse.json({ error: "An equipment attachment has invalid transform data." }, { status: 400 });
                }
                equipmentIds.add(item.objectId);
            }
            const libraryMatches = await objectLibrary.find({ id: { $in: [...equipmentIds] } }, { projection: { _id: 0, id: 1 } }).toArray();
            if (libraryMatches.length !== equipmentIds.size) {
                return NextResponse.json({ error: "One or more equipment objects no longer exist in the Object Library." }, { status: 400 });
            }
            if (!submittedAppearance || typeof submittedAppearance !== "object" || Array.isArray(submittedAppearance)) {
                return NextResponse.json({ error: "Appearance configuration must be a JSON object." }, { status: 400 });
            }
            const appearance = submittedAppearance as Record<string, unknown>;
            if (appearance.schemaVersion !== 1
                || !["manual", "reference_analysis", "description", "mixed"].includes(String(appearance.source))
                || typeof appearance.confidence !== "number" || !Number.isFinite(appearance.confidence)
                || appearance.confidence < 0 || appearance.confidence > 100
                || typeof appearance.needsReview !== "boolean"
                || (appearance.customParts !== undefined && (!Array.isArray(appearance.customParts) || appearance.customParts.length > 100))
                || JSON.stringify(submittedAppearance).length > 50000) {
                return NextResponse.json({ error: "Appearance configuration is invalid or exceeds the 50 KB limit." }, { status: 400 });
            }
            const proportions = modelConfig.proportions ?? {};
            for (const [key, value] of Object.entries(proportions)) {
                const maximum = ["neckWidth", "overallBodyWidth", "upperArmWidth", "forearmWidth", "thighWidth", "lowerLegWidth"].includes(key) ? 2.25 : 1.5;
                if (!Number.isFinite(value) || value < 0.65 || value > maximum) {
                    return NextResponse.json({ error: "One or more body proportions are outside the supported range." }, { status: 400 });
                }
            }
            const normalizedModelConfig = {
                bodyType: modelConfig.bodyType, bodySize: modelConfig.bodySize,
                ...(Object.keys(proportions).length ? { proportions } : {}),
                floorOffset: modelConfig.floorOffset,
            };
            const normalizedEquipment = submittedEquipment.map(item => ({
                objectId: item.objectId, attachmentPoint: item.attachmentPoint,
                ...(item.placement && (item.placement.mode === "bone" || item.placement.mode === "surface")
                    ? { placement: { mode: item.placement.mode, ...(typeof item.placement.parentNodeName === "string" ? { parentNodeName: item.placement.parentNodeName } : {}) } }
                    : {}),
                position: item.position, rotation: item.rotation, scale: item.scale,
            }));
            const normalizedAppearance = {
                ...appearance, schemaVersion: 1, status: "draft", needsReview: true,
                updatedAt: new Date().toISOString(),
            } as CharacterAppearanceConfig;
            const setFields: Record<string, unknown> = {
                modelConfig: normalizedModelConfig,
                equipment: normalizedEquipment,
                appearanceConfig: normalizedAppearance,
            };
            if (typeof body.saveAll.reviewNotes === "string") {
                setFields["appearanceProfile.reviewNotes"] = body.saveAll.reviewNotes.slice(0, 1000);
            }
            const write = await collectionCharacters.updateOne({ id: body.characterId }, { $set: setFields });
            if (!write.matchedCount) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const persisted = await collectionCharacters.findOne({ id: body.characterId }, {
                projection: { _id: 0, modelConfig: 1, equipment: 1, appearanceConfig: 1, appearanceProfile: 1 },
            }) as ({ modelConfig?: CharacterModelConfig; equipment?: EquipmentAttachment[]; appearanceConfig?: CharacterAppearanceConfig; appearanceProfile?: { reviewNotes?: string } } | null);
            const verification = {
                modelConfig: Boolean(persisted) && JSON.stringify(persisted?.modelConfig) === JSON.stringify(normalizedModelConfig),
                equipment: Boolean(persisted) && JSON.stringify(persisted?.equipment ?? []) === JSON.stringify(normalizedEquipment),
                appearanceConfig: Boolean(persisted) && JSON.stringify(persisted?.appearanceConfig) === JSON.stringify(normalizedAppearance),
                reviewNotes: typeof body.saveAll.reviewNotes !== "string" || persisted?.appearanceProfile?.reviewNotes === body.saveAll.reviewNotes.slice(0, 1000),
            };
            if (!persisted || Object.values(verification).some((matches) => !matches)) {
                return NextResponse.json({
                    error: "Save All verification failed: database read-back differs from the submitted data.",
                    verification,
                }, { status: 500 });
            }
            return NextResponse.json({
                success: true, verified: true,
                modelConfig: persisted.modelConfig, equipment: persisted.equipment,
                appearanceConfig: persisted.appearanceConfig,
            });
        }

        if (body.sizeManipulationOverridesConfigAction !== undefined) {
            if (body.sizeManipulationOverridesConfigAction !== "save" || !Array.isArray(body.sizeManipulationOverrides)) {
                return NextResponse.json({ error: "Size Manipulation overrides must be an array." }, { status: 400 });
            }
            const character = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, powers: 1 } });
            if (!character) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const assignedPowerIds = [...new Set((Array.isArray(character.powers) ? character.powers : [])
                .map((power: unknown) => typeof power === "object" && power !== null ? (power as { id?: unknown }).id : power)
                .map((powerId: unknown) => Number(powerId))
                .filter((powerId) => Number.isInteger(powerId) && powerId > 0))];
            const assignedPowers = assignedPowerIds.length
                ? await collectionPowers.find(
                    { id: { $in: assignedPowerIds } },
                    { projection: { _id: 0, id: 1, sizeManipulation: 1, actions: 1 } },
                ).toArray()
                : [];
            const allowedSizePowerIds = new Set<number>();
            for (const power of assignedPowers) {
                const actions = Array.isArray(power.actions) ? power.actions : [];
                if (power.sizeManipulation || getSizeManipulationActionModes(actions).length > 0) {
                    allowedSizePowerIds.add(power.id);
                }
            }
            const validation = validateCharacterSizeManipulationOverrides(body.sizeManipulationOverrides, allowedSizePowerIds);
            if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
            const sizeManipulationOverrides = validation.value;
            const result = await collectionCharacters.updateOne(
                { id: body.characterId },
                sizeManipulationOverrides.length > 0
                    ? { $set: { sizeManipulationOverrides } }
                    : { $unset: { sizeManipulationOverrides: "" } },
            );
            if (!result.matchedCount) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const persisted = await collectionCharacters.findOne({ id: body.characterId }, {
                projection: { _id: 0, sizeManipulationOverrides: 1 },
            });
            const persistedOverrides = Array.isArray(persisted?.sizeManipulationOverrides)
                ? persisted.sizeManipulationOverrides
                : [];
            if (JSON.stringify(persistedOverrides) !== JSON.stringify(sizeManipulationOverrides)) {
                return NextResponse.json({
                    error: "Size Manipulation override write did not persist. The database read-back did not match the submitted overrides.",
                }, { status: 500 });
            }
            return NextResponse.json({
                success: true,
                verified: true,
                sizeManipulationOverrides: sizeManipulationOverrides.length > 0 ? persistedOverrides : [],
            });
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
                ...(item.placement && (item.placement.mode === "bone" || item.placement.mode === "surface")
                    ? { placement: { mode: item.placement.mode, ...(typeof item.placement.parentNodeName === "string" ? { parentNodeName: item.placement.parentNodeName } : {}) } }
                    : {}),
                position: item.position, rotation: item.rotation, scale: item.scale,
            }));
            const result = await collectionCharacters.updateOne({ id: body.characterId }, { $set: { equipment } });
            if (!result.matchedCount) return NextResponse.json({ error: "Character not found." }, { status: 404 });
            const persisted = await collectionCharacters.findOne({ id: body.characterId }, { projection: { _id: 0, equipment: 1 } }) as ({ equipment?: EquipmentAttachment[] } | null);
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
