import { NextRequest, NextResponse } from "next/server";
import { collectionSkills, db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
    extractCharacterSkillIds,
    OPTIONAL_SKILL_FIELDS,
    serializeSkillDocument,
    toStoredSkillDocument,
    validateSkillPayload,
} from "@/lib/skills/types";

type RouteContext = { params: Promise<{ skillId: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { skillId } = await params;
    const id = decodeURIComponent(skillId);
    try {
        const stored = await collectionSkills.findOne({ $or: [{ _id: id }, { id }] });
        if (!stored) return NextResponse.json({ error: "Skill not found." }, { status: 404 });
        const skill = serializeSkillDocument(stored as unknown as Record<string, unknown>);
        if (!skill) return NextResponse.json({ error: "Skill record is invalid." }, { status: 500 });
        return NextResponse.json({ skill }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ error: "Unable to load skill." }, { status: 500 });
    }
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { skillId } = await params;
    const id = decodeURIComponent(skillId);
    try {
        const stored = await collectionSkills.findOne({ $or: [{ _id: id }, { id }] });
        if (!stored) return NextResponse.json({ error: "Skill not found." }, { status: 404 });
        const body = await request.json() as Record<string, unknown>;
        // The stable ID is part of the assignment contract and cannot change here.
        const validation = validateSkillPayload({ ...body, id });
        if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
        const skill = validation.skill;
        const requestedProfiles = skill.visualProfileIds ?? [];
        if (requestedProfiles.length) {
            const found = await db.collection("powerVisualProfiles").countDocuments({ id: { $in: requestedProfiles } });
            if (found !== requestedProfiles.length) {
                return NextResponse.json({ error: "One or more selected visual profiles no longer exist. Reload the library and try again." }, { status: 400 });
            }
        }
        const document = toStoredSkillDocument(skill, {
            actorId: "admin",
            existing: stored as unknown as { createdAt?: string; createdBy?: string },
        });
        const $set: Record<string, unknown> = { ...document };
        delete $set._id;
        const $unset: Record<string, ""> = {};
        for (const field of OPTIONAL_SKILL_FIELDS) {
            if (!Object.prototype.hasOwnProperty.call(skill, field)) $unset[field] = "";
        }
        await collectionSkills.updateOne(
            { _id: stored._id },
            {
                $set,
                ...(Object.keys($unset).length ? { $unset } : {}),
            },
        );
        return NextResponse.json({ skill });
    } catch {
        return NextResponse.json({ error: "Unable to save skill." }, { status: 500 });
    }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { skillId } = await params;
    const id = decodeURIComponent(skillId);
    try {
        const stored = await collectionSkills.findOne({ $or: [{ _id: id }, { id }] }, { projection: { _id: 1 } });
        if (!stored) return NextResponse.json({ error: "Skill not found." }, { status: 404 });
        const characters = await db.collection("characters").find(
            {},
            { projection: { _id: 0, id: 1, name: 1, skills: 1, skillRefs: 1, skillIds: 1, assignedSkills: 1 } },
        ).limit(5000).toArray();
        const users = characters.filter(character => extractCharacterSkillIds(character as unknown as Record<string, unknown>).includes(id)).slice(0, 5);
        if (users.length > 0) {
            const names = users.map(character => String((character as { name?: unknown }).name ?? (character as { id?: unknown }).id)).join(", ");
            return NextResponse.json({ error: `This skill is assigned to characters (${names}). Remove those assignments before deleting it.` }, { status: 409 });
        }
        await collectionSkills.deleteOne({ _id: stored._id });
        return NextResponse.json({ success: true });
    } catch {
        return NextResponse.json({ error: "Unable to delete skill." }, { status: 500 });
    }
}
