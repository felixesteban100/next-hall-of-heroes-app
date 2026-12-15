import type { Metadata } from "next";
import { collectionPowers } from "@/db/mongodb";
import { PowerActionsClient, type PowerActionRow } from "./PowerActionsClient";
import type { PowerVisualProfile } from "@/types";
import { db } from "@/db/mongodb";

export const metadata: Metadata = {
    title: "Power Actions",
    robots: { index: false, follow: false },
};

export default async function PowerActionsPage() {
    const powers = await collectionPowers.find({}, {
        projection: { _id: 0, id: 1, name: 1, actions: 1, description: 1, combatRole: 1 },
    }).sort({ name: 1 }).limit(2000).toArray();
    const rows: PowerActionRow[] = powers.map(power => ({
        id: power.id,
        name: power.name,
        description: power.description ?? "",
        combatRole: power.combatRole ?? "",
        actions: Array.isArray(power.actions) ? power.actions : [],
    }));
    const visualProfiles = await db.collection<PowerVisualProfile>("powerVisualProfiles").find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray();
    return <PowerActionsClient powers={rows} initialProfiles={visualProfiles} />;
}
