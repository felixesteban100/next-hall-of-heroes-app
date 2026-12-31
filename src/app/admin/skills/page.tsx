import type { Metadata } from "next";
import { connection } from "next/server";
import { collectionCharacters, collectionSkills, db } from "@/db/mongodb";
import { extractCharacterSkillIds, serializeSkillDocument, type SkillDefinition } from "@/lib/skills/types";
import type { PowerVisualProfile } from "@/types";
import { SkillsAdminClient, type SkillCharacterRow } from "./SkillsAdminClient";

export const metadata: Metadata = {
    title: "Skills Engine",
    robots: { index: false, follow: false },
};

export default async function SkillsAdminPage() {
    await connection();
    const [skillDocs, characterDocs, visualProfiles] = await Promise.all([
        collectionSkills.find({}).limit(4000).toArray(),
        collectionCharacters
            .find({}, { projection: { _id: 0, id: 1, name: 1, skills: 1, skillRefs: 1, skillIds: 1, assignedSkills: 1, modelUrl: 1, "images.md": 1, "images.sm": 1, imageFocus: 1 } })
            .sort({ name: 1 })
            .limit(4000)
            .toArray(),
        db.collection<PowerVisualProfile>("powerVisualProfiles").find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray().catch(() => []),
    ]);
    const initialSkills = skillDocs
        .map(document => serializeSkillDocument(document as unknown as Record<string, unknown>))
        .filter((skill): skill is SkillDefinition => Boolean(skill))
        .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    const characters: SkillCharacterRow[] = characterDocs.map(character => {
        const image = character.images?.md && character.images.md !== "-"
            ? character.images.md
            : character.images?.sm ?? "";
        return {
            id: String(character.id),
            name: String(character.name ?? character.id),
            skills: extractCharacterSkillIds(character as unknown as Record<string, unknown>),
            has3dModel: character.modelUrl ?? "",
            image: image !== "-" ? image : "",
            imageFocus: character.imageFocus ?? "",
        };
    });

    return (
        <SkillsAdminClient
            initialSkills={initialSkills}
            characters={characters}
            visualProfiles={visualProfiles.map(profile => ({ id: profile.id, name: profile.name, type: profile.type, primaryColor: profile.primaryColor }))}
        />
    );
}
