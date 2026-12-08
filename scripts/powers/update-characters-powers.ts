import path from "path";
import { MongoClient } from "mongodb";
// @ts-ignore
import { translatePowers, PowerCatalogItem } from "./parse-powers.ts";
import { Character } from "@/types/index.js";

process.loadEnvFile(path.join(import.meta.dirname, "..", "..", ".env"));

const uri = process.env.MONGODB_URI;
if (!uri) {
    throw new Error("Missing MONGODB_URI environment variable");
}

// command to run: npx tsx scripts/powers/update-characters-powers.ts

// Pass the numeric character IDs you want to process
const DEFAULT_CHARACTER_IDS: number[] = [1585, 1193]

function getTargetIds(): number[] {
    const cliIds = process.argv
        .slice(2)
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n));

    return cliIds.length > 0 ? cliIds : DEFAULT_CHARACTER_IDS;
}

async function updateCharacterPowersByIds(characterIds: number[]) {
    const uniqueIds = Array.from(new Set(characterIds));
    if (uniqueIds.length === 0) {
        console.log("No character IDs provided.");
        return;
    }

    const client = new MongoClient(uri!, { maxPoolSize: 10 });
    await client.connect();

    try {
        const db = client.db("test");
        const collectionCharacters = db.collection<Character>("characters");
        const collectionPowers = db.collection<PowerCatalogItem>("powers");

        // 1. Fetch the powers catalog directly from MongoDB!
        console.log("Fetching powers catalog from MongoDB...");
        const powersCatalog = await collectionPowers.find({}).toArray();
        console.log(`Loaded ${powersCatalog.length} powers from database.`);

        // 2. Fetch characters by numeric `id`
        const docs = await collectionCharacters
            .find(
                { id: { $in: uniqueIds } },
                { projection: { _id: 0, id: 1, powers: 1 } }
            )
            .toArray();

        if (docs.length === 0) {
            console.log("No matching characters found in MongoDB.");
            return;
        }

        const operations = [];

        for (const doc of docs) {
            const currentPowers = (doc.powers ?? []) as unknown as Array<number | string>;
            const nextPowers = translatePowers(currentPowers, powersCatalog) as Character["powers"];

            if (JSON.stringify(currentPowers) === JSON.stringify(nextPowers)) {
                console.log(`Skipping character id=${doc.id} (already up to date)`);
                continue;
            }

            operations.push({
                updateOne: {
                    filter: { id: doc.id },
                    update: { $set: { powers: nextPowers } },
                },
            });
        }

        if (operations.length === 0) {
            console.log("Nothing to update.");
            return;
        }

        const result = await collectionCharacters.bulkWrite(operations, {
            ordered: false,
        });

        console.log(
            `Done — matched: ${result.matchedCount}, modified: ${result.modifiedCount}`
        );
    } finally {
        await client.close();
    }
}

updateCharacterPowersByIds(getTargetIds());