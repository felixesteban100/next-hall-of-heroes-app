import type { Metadata } from "next";
import { db } from "@/db/mongodb";
import { EnvironmentStudioClient, type EnvironmentRecord } from "./EnvironmentStudioClient";
export const metadata: Metadata = { title: "Environment Studio", robots: { index: false, follow: false } };
export default async function EnvironmentStudioPage() {
 const rows = await db.collection<EnvironmentRecord>("battlefieldEnvironments").find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(100).toArray();
 return <EnvironmentStudioClient initialEnvironments={rows}/>;
}
