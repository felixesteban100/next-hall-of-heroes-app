import type { Metadata } from "next";
import { connection } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { CharacterRigsClient, type RigCharacter } from "./CharacterRigsClient";

export const metadata: Metadata = {
    title: "Character Rig Configuration",
    robots: { index: false, follow: false },
};

type SearchParams = Promise<{ q?: string }>;

function escapeRegex(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default async function CharacterRigsPage({ searchParams }: { searchParams: SearchParams }) {
    await connection();
    const params = await searchParams;
    const query = (params.q ?? "").trim().slice(0, 80);
    const filter: Record<string, unknown> = {
        modelUrl: { $exists: true, $nin: ["", null] },
    };
    if (query) filter.name = new RegExp(escapeRegex(query), "i");

    const rows = await collectionCharacters.find(filter, {
        projection: {
            _id: 0,
            id: 1,
            name: 1,
            slug: 1,
            "images.md": 1,
            "appearance.gender": 1,
            modelUrl: 1,
            modelConfig: 1,
            appearanceProfile: 1,
            appearanceConfig: 1,
            equipment: 1,
        },
    }).sort({ name: 1 }).limit(100).toArray();

    const characters: RigCharacter[] = rows.map((character) => ({
        id: character.id,
        name: character.name,
        image: character.images?.md ?? "",
        slug: character.slug,
        gender: character.appearance?.gender ?? "",
        modelUrl: character.modelUrl ?? "",
        modelConfig: character.modelConfig ?? null,
        appearanceProfile: character.appearanceProfile ?? null,
        appearanceConfig: character.appearanceConfig ?? null,
        equipment: (character as typeof character & { equipment?: RigCharacter["equipment"] }).equipment ?? [],
    }));

    return <CharacterRigsClient characters={characters} query={query} />;
}
