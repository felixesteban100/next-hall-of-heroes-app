import type { Metadata } from "next";
import { Suspense } from "react";
import { collectionCharacters, collectionPowers } from "@/db/mongodb";
import { CharacterRigsClient, type RigCharacter } from "./CharacterRigsClient";

export const metadata: Metadata = {
    title: "Character Rig Configuration",
    robots: { index: false, follow: false },
};

type SearchParams = Promise<{ q?: string }>;

function escapeRegex(value: string) {
    return value.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
}

async function CharacterRigsData({ searchParams }: { searchParams: SearchParams }) {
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
            powers: 1,
            equipmentPowerActions: 1,
        },
    }).sort({ name: 1 }).limit(100).toArray();

    const allPowers = await collectionPowers.find({}, { projection: { _id: 0, id: 1, name: 1 } }).toArray();
    const powersById = new Map(allPowers.map((power) => [String(power.id), { id: power.id, name: power.name }]));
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
        // Character records can contain repeated references to the same power.
        // Keep the first occurrence so each rendered power row has one stable ID/key.
        powers: (() => {
            const seenPowerIds = new Set<number>();
            return (Array.isArray(character.powers) ? character.powers : [])
                .map((power) => powersById.get(String(typeof power === "object" && power !== null ? power.id : power)))
                .filter((power): power is { id: number; name: string } => {
                    if (!power || seenPowerIds.has(power.id)) return false;
                    seenPowerIds.add(power.id);
                    return true;
                });
        })(),
        equipmentPowerActions: (character as typeof character & { equipmentPowerActions?: NonNullable<RigCharacter["equipmentPowerActions"]> }).equipmentPowerActions ?? [],
    }));

    return <CharacterRigsClient characters={characters} query={query} />;
}

function CharacterRigsFallback() {
    return (
        <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-white/10 bg-black/20 text-sm text-white/60">
            Loading character rigs…
        </div>
    );
}

export default function CharacterRigsPage({ searchParams }: { searchParams: SearchParams }) {
    return (
        <Suspense fallback={<CharacterRigsFallback />}>
            <CharacterRigsData searchParams={searchParams} />
        </Suspense>
    );
}
