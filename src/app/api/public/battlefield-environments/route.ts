import { NextResponse } from "next/server";
import { db } from "@/db/mongodb";
import {
  PUBLIC_ENVIRONMENT_API_VERSION,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  normalizeRealtimeEnvironmentDocument,
  publicEnvironmentFromDocument,
} from "@heroes3d/level-kit";

const normalizedPublished = (field: string) => ({
  $expr: {
    $eq: [{ $toLower: { $trim: { input: { $ifNull: [`$${field}`, ""] } } } }, "published"],
  },
});

// Read-only public data. The query is only a broad candidate filter; the
// shared normalizer enforces the canonical published + public rule.
const publishedFilter = {
  $or: [
    normalizedPublished("status"),
    normalizedPublished("publicationStatus"),
    normalizedPublished("visibility"),
    { published: true },
    { isPublished: true },
  ],
};

const baseHeaders = {
  "Access-Control-Allow-Origin": "*",
};

const cacheHeaders = {
  ...baseHeaders,
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
};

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

export async function GET() {
  try {
    const raw = await db.collection("battlefieldEnvironments")
      .find(publishedFilter, { projection: { _id: 0 } })
      .sort({ updatedAt: -1 })
      .limit(100)
      .toArray();
    const environments = raw
      .map(item => publicEnvironmentFromDocument(normalizeRealtimeEnvironmentDocument(serializeValue(item))))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const body = {
      apiVersion: PUBLIC_ENVIRONMENT_API_VERSION,
      schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
      environments,
    };
    return NextResponse.json(body, { headers: cacheHeaders });
  } catch {
    return NextResponse.json(
      { error: "Unable to load environments" },
      { status: 500, headers: { "Cache-Control": "no-store", ...baseHeaders } },
    );
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...baseHeaders,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}
