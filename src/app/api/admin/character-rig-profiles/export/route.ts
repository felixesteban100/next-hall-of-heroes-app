import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";

export const runtime = "nodejs";

function escapeRegex(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const query = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
        const filter = query ? { name: new RegExp(escapeRegex(query), "i") } : {};
        const characters = await collectionCharacters.find(filter, {
            projection: { _id: 0, id: 1, name: 1 },
        }).sort({ name: 1 }).limit(10000).toArray();

        return NextResponse.json({
            characters: characters.map(({ id, name }) => ({ id, name })),
            count: characters.length,
            query,
        }, {
            headers: {
                "Cache-Control": "no-store",
                "Content-Disposition": 'attachment; filename="hall-of-heroes-character-list.json"',
            },
        });
    } catch (error) {
        console.error("Failed to export character ID list:", error);
        return NextResponse.json({ error: "Unable to export character list." }, { status: 500 });
    }
}
