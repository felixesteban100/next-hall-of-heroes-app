import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { CharacterAppearanceProfile } from "@/types";

export const runtime = "nodejs";

const fields = {
    build: ["very_slim", "slim", "average", "athletic", "muscular", "bulky", "heavy", "unknown"],
    bodyFat: ["very_low", "low", "average", "high", "very_high", "unknown"],
    muscleMass: ["low", "average", "high", "very_high", "unknown"],
    bodyFrame: ["narrow", "average", "broad", "unknown"],
    stature: ["very_short", "short", "average", "tall", "very_tall", "unknown"],
    shoulderShape: ["narrow", "average", "broad", "sloped", "unknown"],
    waistShape: ["narrow", "average", "wide", "unknown"],
    hipShape: ["narrow", "average", "wide", "unknown"],
    torsoShape: ["short", "average", "long", "barrel", "tapered", "unknown"],
    legProportion: ["short", "average", "long", "unknown"],
    armProportion: ["short", "average", "long", "unknown"],
    headScale: ["small", "average", "large", "unknown"],
    neckBuild: ["thin", "average", "thick", "unknown"],
    handScale: ["small", "average", "large", "unknown"],
    footScale: ["small", "average", "large", "unknown"],
    limbDefinition: ["soft", "defined", "highly_defined", "unknown"],
    anatomyType: ["human", "humanoid", "alien", "robotic", "animal", "hybrid", "supernatural", "unknown"],
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function validateProfile(value: unknown): { profile?: CharacterAppearanceProfile; error?: string } {
    if (!isRecord(value)) return { error: "profile must be an object." };

    for (const [key, allowed] of Object.entries(fields)) {
        if (!allowed.includes(value[key] as never)) {
            return { error: `profile.${key} has an invalid or missing value.` };
        }
    }
    if (!Array.isArray(value.specialFeatures)
        || value.specialFeatures.length > 30
        || !value.specialFeatures.every((item) => typeof item === "string" && item.trim().length > 0 && item.length <= 160)) {
        return { error: "profile.specialFeatures must be an array of up to 30 short strings." };
    }
    if (typeof value.anatomyNotes !== "string" || value.anatomyNotes.length > 2000) {
        return { error: "profile.anatomyNotes must be a string of 2,000 characters or fewer." };
    }
    if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 100) {
        return { error: "profile.confidence must be a number from 0 to 100." };
    }
    if (!["image_analysis", "description", "manual", "mixed"].includes(value.source as string)) {
        return { error: "profile.source is invalid." };
    }

    return {
        profile: {
            ...(Object.fromEntries(Object.keys(fields).map((key) => [key, value[key]])) as Pick<CharacterAppearanceProfile, keyof typeof fields>),
            specialFeatures: value.specialFeatures.map((item: string) => item.trim()),
            anatomyNotes: value.anatomyNotes.trim(),
            confidence: value.confidence,
            source: value.source as CharacterAppearanceProfile["source"],
            status: "draft",
            needsReview: true,
            generatedAt: new Date().toISOString(),
            profileVersion: 1,
        },
    };
}

export async function POST(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body: unknown = await request.json();
        if (!isRecord(body) || !Array.isArray(body.profiles) || body.profiles.length === 0 || body.profiles.length > 500) {
            return NextResponse.json({ error: "Send a profiles array containing between 1 and 500 entries." }, { status: 400 });
        }

        const seenIds = new Set<number>();
        const validated: Array<{ id: number; name: string; profile: CharacterAppearanceProfile }> = [];
        for (let index = 0; index < body.profiles.length; index++) {
            const item = body.profiles[index];
            if (!isRecord(item) || typeof item.id !== "number" || !Number.isInteger(item.id) || item.id < 1
                || typeof item.name !== "string" || !item.name.trim()) {
                return NextResponse.json({ error: `Entry ${index + 1} requires a positive integer id and a name.` }, { status: 400 });
            }
            if (seenIds.has(item.id)) {
                return NextResponse.json({ error: `Duplicate character id ${item.id} in import.` }, { status: 400 });
            }
            seenIds.add(item.id);
            const result = validateProfile(item.profile);
            if (!result.profile) {
                return NextResponse.json({ error: `Entry ${index + 1} (${item.name}): ${result.error}` }, { status: 400 });
            }
            validated.push({ id: item.id, name: item.name.trim(), profile: result.profile });
        }

        const report = { updated: [] as string[], skipped: [] as Array<{ id: number; name: string; reason: string }> };
        for (const item of validated) {
            const character = await collectionCharacters.findOne(
                { id: item.id },
                { projection: { id: 1, name: 1 } }
            );
            if (!character) {
                report.skipped.push({ id: item.id, name: item.name, reason: "Character ID not found." });
                continue;
            }
            if (character.name.trim().toLocaleLowerCase() !== item.name.toLocaleLowerCase()) {
                report.skipped.push({ id: item.id, name: item.name, reason: `Name mismatch; database character is "${character.name}".` });
                continue;
            }

            const updateResult = await collectionCharacters.updateOne(
                { id: item.id, name: character.name },
                { $set: { appearanceProfile: item.profile } }
            );
            if (updateResult.matchedCount) {
                report.updated.push(`${item.name} (#${item.id})`);
            } else {
                report.skipped.push({ id: item.id, name: item.name, reason: "Character changed during import; retry after checking the record." });
            }
        }

        return NextResponse.json({
            success: true,
            total: validated.length,
            updatedCount: report.updated.length,
            skippedCount: report.skipped.length,
            ...report,
        });
    } catch (error) {
        console.error("Failed to import character appearance profiles:", error);
        return NextResponse.json({ error: "Unable to import appearance profiles." }, { status: 500 });
    }
}
