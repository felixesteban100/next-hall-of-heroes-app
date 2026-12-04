import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { CharacterModelConfig } from "@/types";

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json() as {
            characterId?: number;
            modelConfig?: {
                bodyType?: string;
                bodySize?: string;
                proportions?: Partial<{
                    overallBodyWidth: number; stature: number; torsoWidth: number; shoulderWidth: number; hipWidth: number;
                    upperArmWidth: number; forearmWidth: number; thighWidth: number; lowerLegWidth: number;
                    armLength: number; legLength: number; headSize: number; neckWidth: number;
                    handSize: number; footSize: number;
                }>;
            } | null;
        };

        if (typeof body.characterId !== "number" || !Number.isInteger(body.characterId) || body.characterId < 1) {
            return NextResponse.json({ error: "A valid characterId is required." }, { status: 400 });
        }

        if (body.modelConfig === null) {
            const result = await collectionCharacters.updateOne(
                { id: body.characterId, $or: [{ modelUrl: { $exists: false } }, { modelUrl: "" }] },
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
        };
        const result = await collectionCharacters.updateOne(
            { id: body.characterId, $or: [{ modelUrl: { $exists: false } }, { modelUrl: "" }] },
            { $set: { modelConfig } }
        );

        if (!result.matchedCount) {
            return NextResponse.json({ error: "Character not found or has a custom GLB model." }, { status: 404 });
        }

        return NextResponse.json({ success: true, modelConfig });
    } catch (error) {
        console.error("Failed to update character rig configuration:", error);
        return NextResponse.json({ error: "Unable to save the character configuration." }, { status: 500 });
    }
}
