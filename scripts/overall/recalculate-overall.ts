
import { MongoClient } from "mongodb";
import dotenv from "dotenv";

// Load environment variables from .env
dotenv.config({ path: ".env" });

import {
    buildUniverseLookup,
    buildPowersLookup,
    buildEnemiesLookup,
} from "@/lib/character_utilsAggregationPipelines";

import { computeMatchScore } from "@/lib/matchup/scoringUtils";

// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

const MONGODB_URI = process.env.MONGODB_URI;

const BATCH_SIZE = 500;

// Usage:
// npx tsx scripts/overall/recalculate-overall.ts --all
// npx tsx scripts/overall/recalculate-overall.ts --all --write
// npx tsx scripts/overall/recalculate-overall.ts --ids="620,621,622"
// npx tsx scripts/overall/recalculate-overall.ts --ids="1569,90,55,80" --write

const args = process.argv.slice(2);

const writeToDatabase = args.includes("--write");
const allCharacters = args.includes("--all");

const idsArgument = args.find((arg) => arg.startsWith("--ids="));

const selectedIds = idsArgument
    ? idsArgument
        .replace("--ids=", "")
        .split(",")
        .map(Number)
        .filter(Number.isFinite)
    : [];

if (!MONGODB_URI) {
    throw new Error("Missing MONGODB_URI in .env.local");
}

if (!allCharacters && selectedIds.length === 0) {
    throw new Error(
        "Specify --all or --ids=620,621,622"
    );
}

if (allCharacters && selectedIds.length > 0) {
    throw new Error("Use --all OR --ids, not both.");
}

// --------------------------------------------------
// MAIN
// --------------------------------------------------

async function recalculateOverall() {
    const client = new MongoClient(MONGODB_URI!);

    try {
        await client.connect();

        const db = client.db();

        const characters = db.collection("characters");

        console.log("\nConnected to MongoDB.");

        console.log(
            writeToDatabase
                ? "MODE: SAVING SCORES"
                : "MODE: PREVIEW ONLY"
        );

        const matchStage = allCharacters
            ? {}
            : { id: { $in: selectedIds } };

        // These are the same lookups used by your app.
        const pipeline = [
            { $match: matchStage },
            ...buildUniverseLookup(),
            ...buildPowersLookup(),
            ...buildEnemiesLookup(),
            {
                $project: {
                    _id: 1,
                    id: 1,
                    name: 1,
                    tier: 1,
                    class: 1,
                    powerstats: 1,
                    powers: 1,
                    weaknesses: 1,
                    connections: 1,
                },
            },
        ];

        const cursor = characters.aggregate(pipeline, {
            allowDiskUse: true,
        });

        let processed = 0;
        let updated = 0;

        let operations: any[] = [];

        for await (const character of cursor) {
            const breakdown = computeMatchScore(character as any);

            const overall = breakdown.overall;

            processed++;

            console.log(
                `${character.id} - ${character.name}: ${overall}`
            );

            if (writeToDatabase) {
                operations.push({
                    updateOne: {
                        filter: { _id: character._id },
                        update: {
                            $set: { overall },
                        },
                    },
                });
            }

            if (operations.length >= BATCH_SIZE) {
                const result = await characters.bulkWrite(
                    operations,
                    { ordered: false }
                );

                updated += result.modifiedCount;
                operations = [];

                console.log(`Saved ${updated} characters...`);
            }
        }

        // Save remaining operations.
        if (writeToDatabase && operations.length > 0) {
            const result = await characters.bulkWrite(
                operations,
                { ordered: false }
            );

            updated += result.modifiedCount;
        }

        console.log("\n------------------------------");
        console.log("RECALCULATION COMPLETE");
        console.log("------------------------------");
        console.log(`Processed: ${processed}`);
        console.log(`Updated: ${writeToDatabase ? updated : 0}`);

        if (!writeToDatabase) {
            console.log("\nPreview only. Nothing was saved.");
            console.log("Add --write to save these scores.");
        }
    } finally {
        await client.close();
    }
}

recalculateOverall().catch((error) => {
    console.error("Recalculation failed:", error);
    process.exitCode = 1;
});
