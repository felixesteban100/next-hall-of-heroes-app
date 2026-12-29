import { NextRequest, NextResponse } from "next/server";
import { collectionSkills, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
    normalizeSkillDefinition,
    serializeSkillDocument,
    toStoredSkillDocument,
    validateSkillPayload,
    type StoredSkillDocument,
} from "@/lib/skills/types";

export async function GET(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const search = request.nextUrl.searchParams.get("search")?.trim().toLowerCase() ?? "";
        const category = request.nextUrl.searchParams.get("category");
        const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "500");
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(2000, Math.floor(rawLimit))) : 500;
        const documents = await collectionSkills.find({}).limit(limit).toArray();
        let skills = documents
            .map(document => serializeSkillDocument(document as unknown as Record<string, unknown>))
            .filter((skill): skill is NonNullable<typeof skill> => Boolean(skill));
        if (category === "attack" || category === "buff") {
            skills = skills.filter(skill => skill.category === category);
        }
        if (search) {
            skills = skills.filter(skill => skill.name.toLowerCase().includes(search) || skill.id.toLowerCase().includes(search));
        }
        skills.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
        return NextResponse.json({ skills }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ error: "Unable to load skills." }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as unknown;
        const validation = validateSkillPayload(body);
        if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
        const skill = validation.skill;
        const existing = await collectionSkills.findOne({ $or: [{ _id: skill.id }, { id: skill.id }] }, { projection: { _id: 1 } });
        if (existing) return NextResponse.json({ error: `A skill with ID "${skill.id}" already exists.` }, { status: 409 });
        const requestedProfiles = skill.visualProfileIds ?? [];
        if (requestedProfiles.length) {
            const found = await db.collection("powerVisualProfiles").countDocuments({ id: { $in: requestedProfiles } });
            if (found !== requestedProfiles.length) {
                return NextResponse.json({ error: "One or more selected visual profiles no longer exist. Reload the library and try again." }, { status: 400 });
            }
        }
        const document = toStoredSkillDocument(skill, { actorId: "admin" });
        await collectionSkills.insertOne(document as unknown as StoredSkillDocument);
        return NextResponse.json({ skill: { ...document, _id: undefined } }, { status: 201 });
    } catch {
        return NextResponse.json({ error: "Unable to create skill." }, { status: 500 });
    }
}
