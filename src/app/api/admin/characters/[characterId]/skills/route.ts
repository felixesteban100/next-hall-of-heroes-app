import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters, collectionSkills } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { extractCharacterSkillIds, MAX_SKILLS_PER_CHARACTER, normalizeSkillId } from "@/lib/skills/types";

type RouteContext = { params: Promise<{ characterId: string }> };

function characterFilter(characterId: string): Record<string, unknown> {
    const trimmed = characterId.trim();
    const numeric = Number(trimmed);
    if (/^\d+$/.test(trimmed) && Number.isSafeInteger(numeric)) return { id: numeric };
    return { id: trimmed };
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { characterId } = await params;
    try {
        const character = await collectionCharacters.findOne(characterFilter(characterId), {
            projection: { _id: 0, id: 1, name: 1, skills: 1, skillRefs: 1, skillIds: 1, assignedSkills: 1 },
        });
        if (!character) return NextResponse.json({ error: "Character not found." }, { status: 404 });
        const skills = extractCharacterSkillIds(character as unknown as Record<string, unknown>);
        return NextResponse.json({ characterId: String(character.id), skills }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ error: "Unable to load character skills." }, { status: 500 });
    }
}

/** Replace one character's ordered skill ID references. Never stores definitions. */
export async function PUT(request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { characterId } = await params;
    try {
        const character = await collectionCharacters.findOne(characterFilter(characterId), { projection: { _id: 1, id: 1 } });
        if (!character) return NextResponse.json({ error: "Character not found." }, { status: 404 });
        const body = await request.json() as { skills?: unknown };
        if (!Array.isArray(body.skills)) {
            return NextResponse.json({ error: "skills must be an array of skill IDs." }, { status: 400 });
        }
        const seen = new Set<string>();
        const ids: string[] = [];
        for (const item of body.skills) {
            const id = normalizeSkillId(item);
            if (!id) return NextResponse.json({ error: "Each assigned skill must be a stable skill ID." }, { status: 400 });
            if (seen.has(id)) continue;
            seen.add(id);
            ids.push(id);
        }
        if (ids.length > MAX_SKILLS_PER_CHARACTER) {
            return NextResponse.json({ error: `A character can have at most ${MAX_SKILLS_PER_CHARACTER} skills.` }, { status: 400 });
        }
        if (ids.length > 0) {
            const existing = await collectionSkills.find(
                { $or: [{ _id: { $in: ids } }, { id: { $in: ids } }] },
                { projection: { _id: 1, id: 1 } },
            ).toArray();
            const existingIds = new Set<string>();
            for (const document of existing) {
                if (typeof document._id === "string") existingIds.add(document._id);
                if (typeof document.id === "string") existingIds.add(document.id);
            }
            const missing = ids.filter(id => !existingIds.has(id));
            if (missing.length > 0) {
                return NextResponse.json({ error: `Unknown skill ID(s): ${missing.join(", ")}.` }, { status: 400 });
            }
        }
        await collectionCharacters.updateOne({ _id: character._id }, { $set: { skills: ids } });
        return NextResponse.json({ characterId: String(character.id), skills: ids });
    } catch {
        return NextResponse.json({ error: "Unable to save character skills." }, { status: 500 });
    }
}
