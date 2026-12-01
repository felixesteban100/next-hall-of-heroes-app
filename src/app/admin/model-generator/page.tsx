import type { Metadata } from "next";
import { collectionCharacters } from "@/db/mongodb";
import { ModelGeneratorClient } from "./ModelGeneratorClient";

export const metadata: Metadata = {
    title: "Character Model Generator",
    description: "Prepare character batches for the Heroes of Hall cartoon 3D model pipeline.",
};

const PAGE_SIZE = 24;

type SearchParams = Promise<{
    q?: string;
    status?: string;
    page?: string;
}>;

function escapeRegex(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default async function ModelGeneratorPage({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    const query = (params.q ?? "").trim().slice(0, 80);
    const status = params.status === "missing" || params.status === "assigned" ? params.status : "all";
    const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);

    const filter: Record<string, unknown> = {};
    if (query) {
        const expression = new RegExp(escapeRegex(query), "i");
        filter.name = expression;
    }
    if (status === "missing") {
        filter.$or = [{ modelUrl: { $exists: false } }, { modelUrl: "" }, { modelUrl: null }];
    } else if (status === "assigned") {
        filter.modelUrl = { $exists: true, $nin: ["", null] };
    }

    const [total, totalCharacters, assignedCharacters] = await Promise.all([
        collectionCharacters.countDocuments(filter),
        collectionCharacters.countDocuments({}),
        collectionCharacters.countDocuments({ modelUrl: { $exists: true, $nin: ["", null] } }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, totalPages);
    const rows = await collectionCharacters.find(filter, {
        projection: {
            _id: 0,
            id: 1,
            name: 1,
            slug: 1,
            character_type: 1,
            images: 1,
            modelUrl: 1,
        },
    }).sort({ name: 1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();

    const characters = rows.map((character) => ({
        id: character.id,
        name: character.name,
        slug: character.slug,
        characterType: character.character_type ?? "",
        image: character.images?.md && character.images.md !== "-" ? character.images.md : character.images?.sm ?? "",
        modelUrl: character.modelUrl,
    }));

    return (
        <ModelGeneratorClient
            characters={characters}
            total={total}
            page={page}
            pageSize={PAGE_SIZE}
            query={query}
            status={status}
            totalCharacters={totalCharacters}
            assignedCharacters={assignedCharacters}
        />
    );
}
