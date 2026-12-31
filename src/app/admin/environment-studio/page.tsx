import type { Metadata } from "next";
import { connection } from "next/server";
import { db } from "@/db/mongodb";
import { normalizeRealtimeEnvironmentDocument } from "@heroes3d/level-kit";
import type { EnvironmentAssetRecord } from "@heroes3d/level-kit";
import { EnvironmentStudioClient, type Environment } from "./EnvironmentStudioClient";

export const metadata: Metadata = { title: "3D Level Editor", robots: { index: false, follow: false } };

function serializeValue(value: unknown): unknown {
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === "object") {
    const bson = value as { _bsontype?: string; toHexString?: () => string };
    if (typeof bson._bsontype === "string" && typeof bson.toHexString === "function") return bson.toHexString();
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "__v") continue;
      output[key] = serializeValue(item);
    }
    return output;
  }
  return value;
}

export default async function Page() {
  await connection();
  const raw = await db.collection("battlefieldEnvironments").find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(200).toArray();
  const environments = raw.map(item => normalizeRealtimeEnvironmentDocument(serializeValue(item)) as unknown as Environment);
  let assets: EnvironmentAssetRecord[] = [];
  try {
    const rawAssets = await db.collection("levelAssets").find({}, { projection: { _id: 0 } }).sort({ name: 1 }).limit(500).toArray();
    assets = rawAssets.map(item => serializeValue(item) as unknown as EnvironmentAssetRecord);
  } catch {
    // The asset library is optional until the first asset record is created.
    assets = [];
  }
  return <EnvironmentStudioClient initial={environments} initialAssets={assets} />;
}
