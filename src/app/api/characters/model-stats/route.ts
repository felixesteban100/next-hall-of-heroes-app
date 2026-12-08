import { NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const modelFilter = {
            modelUrl: { $exists: true, $nin: ["", null] },
        };
        const [total, withModels] = await Promise.all([
            collectionCharacters.countDocuments({}),
            collectionCharacters.countDocuments(modelFilter),
        ]);

        return NextResponse.json(
            { withModels, total },
            { headers: { "Cache-Control": "no-store, max-age=0" } },
        );
    } catch (error) {
        console.error("Failed to load character model counts:", error);
        return NextResponse.json({ error: "Unable to load character model counts." }, { status: 500 });
    }
}
