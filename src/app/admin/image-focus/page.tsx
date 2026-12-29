import type { Metadata } from "next";
import { connection } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { randomOrder } from "@/lib/random-order";
import { ImageFocusEditor, type ImageFocusCharacter } from "./ImageFocusEditor";

export const metadata: Metadata = {
    title: "Image Focus Editor",
    robots: { index: false, follow: false },
};

export default async function ImageFocusPage() {
    await connection();
    const rows = await collectionCharacters.find(
        { "images.md": { $exists: true, $nin: ["", null, "-"] } },
        { projection: { _id: 0, id: 1, name: 1, slug: 1, imageFocus: 1, "images.md": 1 } }
    ).sort({ name: 1 }).limit(5000).toArray();

    const characters: ImageFocusCharacter[] = rows.map((character) => ({
        id: character.id,
        name: character.name,
        slug: character.slug,
        image: character.images?.md ?? "",
        imageFocus: character.imageFocus ?? "",
    }));

    const initialCharacterOrder = randomOrder([...new Set(characters.map(character => character.id))]);
    return <ImageFocusEditor characters={characters} initialCharacterOrder={initialCharacterOrder} />;
}
