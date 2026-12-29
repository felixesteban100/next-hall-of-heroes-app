import { NextRequest, NextResponse } from "next/server";
import { collectionPowers, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { SizeManipulationConfig } from "@/types";
import {
    getSizeManipulationActionMappingError,
    validateSizeManipulationConfig,
} from "@/lib/size-manipulation";
import { validatePowerActionsPatch } from "@/lib/power-action-validation";

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as {
            powerId?: number;
            actions?: unknown;
            sizeManipulation?: unknown;
        };
        if (!Number.isInteger(body.powerId) || (body.powerId ?? 0) < 1) {
            return NextResponse.json({ error: "A valid powerId is required." }, { status: 400 });
        }
        const storedPower = await collectionPowers.findOne({ id: body.powerId }, { projection: { actions: 1, id: 1, name: 1, score: 1, tier: 1 } });
        if (!storedPower) return NextResponse.json({ error: "Power not found." }, { status: 404 });
        const actionsValidation = validatePowerActionsPatch(body.actions, storedPower.actions, { power: storedPower });
        if (!actionsValidation.ok) {
            return NextResponse.json({ error: actionsValidation.error }, { status: 400 });
        }
        const actions = actionsValidation.actions;
        const sizeMappingError = getSizeManipulationActionMappingError(actions);
        if (sizeMappingError) {
            return NextResponse.json({ error: sizeMappingError }, { status: 400 });
        }
        const hasSizeManipulation = Object.prototype.hasOwnProperty.call(body, "sizeManipulation");
        let sizeManipulation: SizeManipulationConfig | undefined;
        if (hasSizeManipulation && body.sizeManipulation !== null) {
            const validation = validateSizeManipulationConfig(body.sizeManipulation);
            if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
            sizeManipulation = validation.value;
        }
        const requestedProfileIds = [...new Set(actions.flatMap(action => action.visualProfileIds ?? []))];
        if (requestedProfileIds.length) {
            const found = await db.collection("powerVisualProfiles").countDocuments({ id: { $in: requestedProfileIds } });
            if (found !== requestedProfileIds.length) return NextResponse.json({ error: "One or more selected visual profiles no longer exist. Reload the library and try again." }, { status: 400 });
        }
        const update: { $set: Record<string, unknown>; $unset?: Record<string, ""> } = {
            $set: { actions },
        };
        if (hasSizeManipulation) {
            if (body.sizeManipulation === null) {
                update.$unset = { sizeManipulation: "" };
            } else {
                update.$set.sizeManipulation = sizeManipulation;
            }
        }
        const result = await collectionPowers.updateOne(
            { id: body.powerId },
            update,
        );
        if (!result.matchedCount) return NextResponse.json({ error: "Power not found." }, { status: 404 });
        return NextResponse.json({
            success: true,
            powerId: body.powerId,
            actions,
            ...(hasSizeManipulation ? { sizeManipulation: sizeManipulation ?? null } : {}),
        });
    } catch {
        return NextResponse.json({ error: "Unable to save power actions." }, { status: 500 });
    }
}
