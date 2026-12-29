import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters, collectionSkills } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { extractCharacterSkillIds } from "@/lib/skills/types";

type RouteContext = { params: Promise<{ skillId: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { skillId } = await params;
    const id = decodeURIComponent(skillId);
    try {
        const stored = await collectionSkills.findOne({ $or: [{ _id: id }, { id }] }, { projection: { _id: 1 } });
        if (!stored) return NextResponse.json({ error: "Skill not found." }, { status: 404 });
        const characters = await collectionCharacters.find(
            {},
            { projection: { _id: 0, id: 1, name: 1, skills: 1, skillRefs: 1, skillIds: 1, assignedSkills: 1 } },
        ).limit(5000).toArray();
        const users: Array<{ id: string; name: string; slot?: number }> = [];
        for (const character of characters) {
            const ids = extractCharacterSkillIds(character as unknown as Record<string, unknown>);
            const slot = ids.indexOf(id);
            if (slot < 0) continue;
            const record = character as { id?: unknown; name?: unknown };
            users.push({
                id: String(record.id ?? ""),
                name: String(record.name ?? record.id ?? "Unknown character"),
                slot,
            });
        }
        users.sort((left, right) => left.name.localeCompare(right.name));
        return NextResponse.json(
            { skillId: id, characters: users, count: users.length },
            { headers: { "Cache-Control": "no-store" } },
        );
    } catch {
        return NextResponse.json({ error: "Unable to load skill usage." }, { status: 500 });
    }
}
