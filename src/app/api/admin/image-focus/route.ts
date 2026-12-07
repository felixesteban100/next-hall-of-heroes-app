import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json() as { characterId?: number; imageFocus?: string };
        if (typeof body.characterId !== "number" || !Number.isInteger(body.characterId) || body.characterId < 1) {
            return NextResponse.json({ error: "A valid characterId is required." }, { status: 400 });
        }
        if (typeof body.imageFocus !== "string" || body.imageFocus.length > 40) {
            return NextResponse.json({ error: "A valid imageFocus value is required." }, { status: 400 });
        }

        const match = body.imageFocus.trim().match(/^(\\d{1,3})%\\s+(\\d{1,3})%(?:\\s+([1-4](?:\\.\\d{1,2})?))?$/);
        if (!match) {
            return NextResponse.json({ error: "Use the format “X% Y%” with optional zoom from 1 to 4." }, { status: 400 });
        }
        const x = Number(match[1]);
        const y = Number(match[2]);
        const zoom = match[3] === undefined ? 1 : Number(match[3]);
        if (x > 100 || y > 100 || zoom < 1 || zoom > 4) {
            return NextResponse.json({ error: "Position must be 0–100% and zoom must be 1–4." }, { status: 400 });
        }

        const imageFocus = zoom > 1 ? `${x}% ${y}% ${zoom.toFixed(2)}` : `${x}% ${y}%`;
        const result = await collectionCharacters.updateOne(
            { id: body.characterId },
            { $set: { imageFocus } }
        );
        if (!result.matchedCount) {
            return NextResponse.json({ error: "Character not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, characterId: body.characterId, imageFocus });
    } catch (error) {
        console.error("Failed to update character image focus:", error);
        return NextResponse.json({ error: "Unable to save character image focus." }, { status: 500 });
    }
}
