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
            modelConfig?: { bodyType?: string; bodySize?: string } | null;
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

        const modelConfig: CharacterModelConfig = {
            bodyType: bodyType as CharacterModelConfig["bodyType"],
            bodySize: bodySize as CharacterModelConfig["bodySize"],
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
