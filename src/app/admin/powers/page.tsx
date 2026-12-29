import type { Metadata } from "next";
import { connection } from "next/server";
import { collectionCharacters, collectionPowers } from "@/db/mongodb";
import { randomOrder } from "@/lib/random-order";
import { isSizeManipulationPower } from "@/lib/size-manipulation";
import { PowerActionsClient, type PowerActionRow, type PowerPreviewCharacter } from "./PowerActionsClient";
import type { PowerVisualProfile } from "@/types";
import { db } from "@/db/mongodb";

export const metadata: Metadata = {
    title: "Power Actions",
    robots: { index: false, follow: false },
};

export default async function PowerActionsPage() {
    await connection();
    const powers = await collectionPowers.find({}, {
        projection: { _id: 0, id: 1, name: 1, actions: 1, description: 1, combatRole: 1, score: 1, tier: 1, sizeManipulation: 1 },
    }).sort({ name: 1 }).limit(2000).toArray();
    const rows: PowerActionRow[] = powers.map(power => ({
        id: power.id,
        name: power.name,
        description: power.description ?? "",
        combatRole: power.combatRole ?? "",
        score: typeof power.score === "number" ? power.score : undefined,
        tier: typeof power.tier === "number" ? power.tier : undefined,
        actions: Array.isArray(power.actions) ? power.actions : [],
        sizeManipulation: power.sizeManipulation ?? null,
    }));
    const sizePowerIds = rows.filter(power => isSizeManipulationPower(power)).map(power => power.id);
    const [visualProfiles, characterRows] = await Promise.all([
        db.collection<PowerVisualProfile>("powerVisualProfiles").find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray(),
        sizePowerIds.length
            ? collectionCharacters.find(
                { $or: [{ "powers.id": { $in: sizePowerIds } }, { powers: { $in: sizePowerIds } }] },
                { projection: { _id: 0, id: 1, name: 1, powers: 1, sizeManipulationOverrides: 1 } },
            ).sort({ name: 1 }).limit(500).toArray()
            : Promise.resolve([]),
    ]);
    const characters: PowerPreviewCharacter[] = characterRows.map(character => {
        const rawPowers = Array.isArray(character.powers) ? character.powers as unknown[] : [];
        const powerIds = [...new Set(rawPowers.map(reference => {
            if (typeof reference === "number") return reference;
            if (typeof reference === "string") return Number(reference);
            if (reference && typeof reference === "object" && "id" in reference) return Number((reference as { id?: unknown }).id);
            return Number.NaN;
        }).filter(Number.isInteger))];
        const storedOverrides = (character as typeof character & {
            sizeManipulationOverrides?: PowerPreviewCharacter["sizeManipulationOverrides"];
        }).sizeManipulationOverrides;
        return {
            id: character.id,
            name: character.name,
            powerIds,
            sizeManipulationOverrides: Array.isArray(storedOverrides) ? storedOverrides : [],
        };
    });
    const initialPowerOrder = randomOrder([...new Set(rows.map(power => power.id))]);
    return <PowerActionsClient powers={rows} initialProfiles={visualProfiles} initialPowerOrder={initialPowerOrder} characters={characters} />;
}
