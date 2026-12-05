import type { Metadata } from "next";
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
    const params = await searchParams;
    const query = (params.q ?? "").trim().slice(0, 80);
    // Slug prefix lookups are index-friendly; the previous unanchored,
    // case-insensitive name regex forced MongoDB to scan the whole collection.
    await collectionCharacters.createIndex({ slug: 1 }, { name: "character_slug_search" });
    const filter: Record<string, unknown> = {
        modelUrl: { $exists: true, $nin: ["", null] },
    };
    if (query) filter.slug = new RegExp("^" + escapeRegex(query.toLowerCase().replace(/\\s+/g, "-")));

    const rows = await collectionCharacters.find(filter, {
        projection: {
            _id: 0,
            id: 1,
            name: 1,
            slug: 1,
            "appearance.gender": 1,
            modelUrl: 1,
            modelConfig: 1,
            appearanceProfile: 1,
            appearanceConfig: 1,
        },
    }).sort({ slug: 1 }).limit(100).toArray();

    const characters: RigCharacter[] = rows.map((character) => ({
        id: character.id,
        name: character.name,
        slug: character.slug,
        gender: character.appearance?.gender ?? "",
        modelUrl: character.modelUrl ?? "",
        modelConfig: character.modelConfig ?? null,
        appearanceProfile: character.appearanceProfile ?? null,
        appearanceConfig: character.appearanceConfig ?? null,
    }));

    return <CharacterRigsClient characters={characters} query={query} />;
}
