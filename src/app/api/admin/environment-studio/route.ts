import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Document } from "mongodb";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  DEFAULT_ENVIRONMENT_IDENTITY,
  REALTIME_ENVIRONMENT_KIND,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  buildLegacyV2Archive,
  detectEnvironmentSchemaVersion,
  errorsOnly,
  legacyCompatibilityFromRealtime,
  normalizeRealtimeEnvironmentDocument,
  sanitizeEnvironmentIdentity,
  sanitizeRealtimeEnvironment,
  validateLevelDocument,
  type EnvironmentIdentityInput,
  type LegacyHexArchive,
  type RealtimeEnvironmentDocument,
} from "@heroes3d/level-kit";

const COLLECTION = "battlefieldEnvironments";
const noStore = { "Cache-Control": "no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function serializeValue(value: unknown): unknown {
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === "object") {
    const bson = value as { _bsontype?: string; toHexString?: () => string; toString?: () => string };
    if (typeof bson._bsontype === "string") {
      if (typeof bson.toHexString === "function") return bson.toHexString();
      if (typeof bson.toString === "function") return bson.toString();
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "__v") continue;
      output[key] = serializeValue(item);
    }
    return output;
  }
  return value;
}

function serializeDocument(raw: Document): Record<string, unknown> {
  const serialized = serializeValue(raw);
  return isRecord(serialized) ? serialized : {};
}

function normalize(raw: Document | Record<string, unknown>): RealtimeEnvironmentDocument {
  const doc = normalizeRealtimeEnvironmentDocument(serializeDocument(raw));
  delete doc._id;
  return doc;
}

function identityOf(doc: RealtimeEnvironmentDocument): EnvironmentIdentityInput {
  return {
    name: doc.name,
    slug: doc.slug,
    description: doc.description,
    category: doc.category,
    status: doc.status,
    availability: doc.availability,
    thumbnail: doc.thumbnail,
  };
}

async function ensureUniqueSlug(slug: string, excludeId?: unknown): Promise<boolean> {
  const collection = db.collection(COLLECTION);
  const query: Record<string, unknown> = excludeId != null ? { slug, _id: { $ne: excludeId } } : { slug };
  const duplicate = await collection.findOne(query, { projection: { _id: 1 } });
  return !duplicate;
}

async function readJson(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

function readRevision(raw: Record<string, unknown>, normalized: RealtimeEnvironmentDocument): number {
  const value = Number(raw.revision);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : normalized.revision;
}

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  try {
    const docs = await db.collection(COLLECTION).find({}).sort({ updatedAt: -1 }).limit(200).toArray();
    const environments = docs.map(doc => normalize(doc));
    return NextResponse.json({ environments }, { headers: noStore });
  } catch (error) {
    console.error("Environment Studio list failed:", error);
    return NextResponse.json({ error: "Unable to load environments." }, { status: 500, headers: noStore });
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400, headers: noStore });
  try {
    const identity = sanitizeEnvironmentIdentity(body.identity, DEFAULT_ENVIRONMENT_IDENTITY);
    // New records never become public unless explicitly published and public.
    const realtime = sanitizeRealtimeEnvironment(body.realtime);
    const issues = errorsOnly(validateLevelDocument(identity, realtime));
    if (issues.length) {
      return NextResponse.json({ error: issues[0].message, issues }, { status: 400, headers: noStore });
    }
    if (!(await ensureUniqueSlug(identity.slug))) {
      return NextResponse.json({ error: `An environment with slug "${identity.slug}" already exists.` }, { status: 409, headers: noStore });
    }
    const now = new Date().toISOString();
    const id = randomUUID();
    const compat = legacyCompatibilityFromRealtime(realtime);
    const published = identity.status === "published" && identity.availability === "public";
    const record = {
      _id: id,
      id,
      slug: identity.slug,
      name: identity.name,
      description: identity.description,
      category: identity.category,
      status: identity.status,
      availability: identity.availability,
      published,
      thumbnail: identity.thumbnail,
      schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
      environmentKind: REALTIME_ENVIRONMENT_KIND,
      realtime,
      revision: 1,
      ...compat,
      createdAt: now,
      updatedAt: now,
      ...(published ? { publishedAt: now } : {}),
    };
    await db.collection(COLLECTION).insertOne(record as unknown as Document);
    return NextResponse.json({ environment: normalize(record) }, { status: 201, headers: noStore });
  } catch (error) {
    console.error("Environment Studio create failed:", error);
    return NextResponse.json({ error: "Create failed." }, { status: 500, headers: noStore });
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400, headers: noStore });
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return NextResponse.json({ error: "Environment id is required." }, { status: 400, headers: noStore });
  try {
    const collection = db.collection(COLLECTION);
    const currentRaw = await collection.findOne({ id });
    if (!currentRaw) return NextResponse.json({ error: "Environment not found." }, { status: 404, headers: noStore });
    const serialized = serializeDocument(currentRaw);
    const current = normalize(serialized);
    const currentRevision = readRevision(serialized, current);
    const requestedRevision = Number(body.revision);
    if (!Number.isFinite(requestedRevision) || Math.floor(requestedRevision) !== currentRevision) {
      return NextResponse.json(
        { error: "This environment was changed by another save. Reload it before saving again.", currentRevision },
        { status: 409, headers: noStore },
      );
    }

    const identity = sanitizeEnvironmentIdentity(
      body.identity,
      identityOf(current),
    );
    // Status/availability can also arrive as top-level fields for publish actions.
    if (body.status != null) {
      identity.status = body.status === "archived" ? "archived" : body.status === "published" ? "published" : "draft";
      if (body.availability == null) identity.availability = identity.status === "published" ? "public" : "hidden";
    }
    if (body.availability != null) identity.availability = body.availability === "public" ? "public" : "hidden";
    if (identity.status !== "published") identity.availability = "hidden";
    if (identity.status === "archived") identity.availability = "hidden";

    const realtime = body.realtime == null
      ? sanitizeRealtimeEnvironment(current.realtime)
      : sanitizeRealtimeEnvironment(body.realtime);
    const issues = errorsOnly(validateLevelDocument(identity, realtime));
    if (issues.length) {
      return NextResponse.json({ error: issues[0].message, issues }, { status: 400, headers: noStore });
    }
    if (identity.slug !== current.slug && !(await ensureUniqueSlug(identity.slug, currentRaw._id))) {
      return NextResponse.json({ error: `An environment with slug "${identity.slug}" already exists.` }, { status: 409, headers: noStore });
    }

    const now = new Date().toISOString();
    const compat = legacyCompatibilityFromRealtime(realtime);
    const published = identity.status === "published" && identity.availability === "public";
    // Keep the first original v2 snapshot forever. Only an explicit v3 save
    // creates it; reads and public requests never modify stored documents.
    const legacyV2 = detectEnvironmentSchemaVersion(serialized) === 2
      ? buildLegacyV2Archive(serialized, current)
      : current.legacyV2;
    const legacyHex = isRecord(serialized.legacyHex)
      ? (serialized.legacyHex as unknown as LegacyHexArchive)
      : current.legacyHex;
    if (legacyV2) legacyV2.archivedAt = current.legacyV2?.archivedAt ?? legacyV2.archivedAt;
    const publishedAt = published
      ? (typeof serialized.publishedAt === "string" ? serialized.publishedAt : now)
      : (typeof serialized.publishedAt === "string" ? serialized.publishedAt : undefined);

    const update: Record<string, unknown> = {
      name: identity.name,
      slug: identity.slug,
      description: identity.description,
      category: identity.category,
      status: identity.status,
      availability: identity.availability,
      thumbnail: identity.thumbnail,
      published,
      schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
      environmentKind: REALTIME_ENVIRONMENT_KIND,
      realtime,
      revision: currentRevision + 1,
      ...compat,
      updatedAt: now,
    };
    if (publishedAt) update.publishedAt = publishedAt;
    if (legacyHex) update.legacyHex = legacyHex;
    if (legacyV2) update.legacyV2 = legacyV2;
    if (isRecord(serialized.migration)) update.migration = serialized.migration;

    const result = await collection.updateOne(
      { _id: currentRaw._id, ...(currentRaw.revision != null ? { revision: currentRevision } : { revision: { $exists: false } }) },
      { $set: update },
    );
    if (result.matchedCount !== 1) {
      return NextResponse.json(
        { error: "This environment was changed by another save. Reload it before saving again.", currentRevision: currentRevision + 1 },
        { status: 409, headers: noStore },
      );
    }
    const saved = await collection.findOne({ _id: currentRaw._id });
    if (!saved) throw new Error("Saved record could not be read back.");
    return NextResponse.json({ environment: normalize(saved) }, { headers: noStore });
  } catch (error) {
    console.error("Environment Studio save failed:", error);
    return NextResponse.json({ error: "Update failed." }, { status: 500, headers: noStore });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "Environment id is required." }, { status: 400, headers: noStore });
  try {
    const collection = db.collection(COLLECTION);
    const currentRaw = await collection.findOne({ id });
    if (!currentRaw) return NextResponse.json({ error: "Environment not found." }, { status: 404, headers: noStore });
    const current = normalize(currentRaw);
    const currentRevision = readRevision(serializeDocument(currentRaw), current);
    const now = new Date().toISOString();
    // Soft archive preserves the record and all original fields for recovery.
    const result = await collection.updateOne(
      { _id: currentRaw._id },
      {
        $set: {
          status: "archived",
          availability: "hidden",
          published: false,
          revision: currentRevision + 1,
          updatedAt: now,
        },
      },
    );
    if (result.matchedCount !== 1) return NextResponse.json({ error: "Archive failed." }, { status: 500, headers: noStore });
    const saved = await collection.findOne({ _id: currentRaw._id });
    return NextResponse.json({ success: true, archived: true, environment: saved ? normalize(saved) : undefined }, { headers: noStore });
  } catch (error) {
    console.error("Environment Studio archive failed:", error);
    return NextResponse.json({ error: "Archive failed." }, { status: 500, headers: noStore });
  }
}
