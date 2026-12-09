import { NextResponse } from "next/server";
import { db } from "@/db/mongodb";

// Public, read-only feed consumed by the combat client. Drafts and admin-only
// metadata are never exposed; only published environment configurations ship.
export async function GET() {
    try {
        const rows = await db.collection("battlefieldEnvironments").find(
            { status: "published" },
            { projection: { _id: 0, id: 1, name: 1, slug: 1, description: 1, category: 1, sky: 1, weather: 1, lighting: 1, assets: 1, updatedAt: 1 } },
        ).sort({ updatedAt: -1 }).limit(100).toArray();
        return NextResponse.json({ environments: rows }, {
            headers: {
                "Cache-Control": "no-store, max-age=0",
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, OPTIONS",
            },
        });
    } catch {
        return NextResponse.json({ error: "Unable to load published battlefield environments." }, {
            status: 500,
            headers: { "Access-Control-Allow-Origin": "*" },
        });
    }
}
export async function OPTIONS() {
    return new NextResponse(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    } });
}
