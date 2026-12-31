import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Document } from "mongodb";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { createDefaultCollider, type EnvironmentAssetRecord, type PrefabChild, type SceneryCollider } from "@heroes3d/level-kit";

const COLLECTION = "levelAssets";
const noStore = { "Cache-Control": "no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, fallback = "", max = 500): string {
  return typeof value === "string" ? value.trim().slice(0, max) : fallback;
}

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function vec3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value)) return [...fallback];
  return [num(value[0], fallback[0]), num(value[1], fallback[1]), num(value[2], fallback[2])];
}

function sanitizeColliders(value: unknown): SceneryCollider[] {
  if (!Array.isArray(value)) return [createDefaultCollider()];
  const list: SceneryCollider[] = value.filter(isRecord).slice(0, 16).map(entry => {
    const base = createDefaultCollider();
    const shape: SceneryCollider["shape"] = entry.shape === "box" || entry.shape === "polygon" ? entry.shape : "circle";
    const points = Array.isArray(entry.points)
      ? entry.points.filter(item => Array.isArray(item) && item.length >= 2).slice(0, 256).map(item => [num(item[0], 0), num(item[1], 0)] as [number, number])
      : undefined;
    return {
      ...base,
      enabled: Boolean(entry.enabled),
      shape,
      offset: Array.isArray(entry.offset) ? [num(entry.offset[0], 0), num(entry.offset[1], 0)] as [number, number] : [0, 0] as [number, number],
      radius: num(entry.radius, 0.75),
      width: num(entry.width, 1),
      depth: num(entry.depth, 1),
      points,
      rotation: num(entry.rotation, 0),
      blocksMovement: Boolean(entry.blocksMovement),
    };
  });
  return list.length ? list : [createDefaultCollider()];
}

function sanitizePrefabItems(value: unknown): PrefabChild[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).slice(0, 200).map(entry => ({
    name: text(entry.name, "Prefab item", 160),
    url: text(entry.url, "", 2000),
    kind: text(entry.kind, "prop", 60),
    category: text(entry.category, "prop", 60),
    position: vec3(entry.position, [0, 0, 0]),
    rotation: vec3(entry.rotation, [0, 0, 0]),
    scale: vec3(entry.scale, [1, 1, 1]),
    colliders: sanitizeColliders(entry.colliders),
    castShadows: entry.castShadows !== false,
    receiveShadows: entry.receiveShadows !== false,
    source: text(entry.source, "", 300),
    author: text(entry.author, "", 300),
    license: text(entry.license, "", 300),
    notes: text(entry.notes, "", 1000),
  }));
}

function sanitizeAsset(body: Record<string, unknown>, existing?: EnvironmentAssetRecord): EnvironmentAssetRecord & { id: string } {
  const fallback = existing;
  const kindRaw = text(body.kind, fallback?.kind ?? "model", 20);
  const kind = kindRaw === "prefab" || kindRaw === "material" || kindRaw === "sky" ? kindRaw : "model";
  const url = text(body.url, fallback?.url ?? "", 2000);
  if (kind === "model" && !url) throw new Error("Model URL is required.");
  const license = text(body.license, fallback?.license ?? "", 300);
  if (!license) throw new Error("License is required for new assets.");
  return {
    id: fallback?.id ?? text(body.id, "", 120) ?? "",
    name: text(body.name, fallback?.name ?? "Untitled asset", 160) || "Untitled asset",
    kind,
    category: text(body.category, fallback?.category ?? "prop", 60) || "prop",
    tags: Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === "string").map(tag => tag.trim()).filter(Boolean).slice(0, 24)
      : fallback?.tags ?? [],
    description: text(body.description, fallback?.description ?? "", 2000),
    url,
    thumbnail: text(body.thumbnail, fallback?.thumbnail ?? "", 2000),
    version: text(body.version, fallback?.version ?? "v1", 40) || "v1",
    source: text(body.source, fallback?.source ?? "", 300),
    author: text(body.author, fallback?.author ?? "", 300),
    license,
    licenseUrl: text(body.licenseUrl, fallback?.licenseUrl ?? "", 300),
    notes: text(body.notes, fallback?.notes ?? "", 1000),
    defaultScale: vec3(body.defaultScale, fallback?.defaultScale ?? [1, 1, 1]),
    defaultRotation: vec3(body.defaultRotation, fallback?.defaultRotation ?? [0, 0, 0]),
    pivotOffset: vec3(body.pivotOffset, fallback?.pivotOffset ?? [0, 0, 0]),
    floorOffset: num(body.floorOffset, fallback?.floorOffset ?? 0),
    defaultCastShadows: body.defaultCastShadows !== false,
    defaultReceiveShadows: body.defaultReceiveShadows !== false,
    defaultColliders: sanitizeColliders(body.defaultColliders ?? fallback?.defaultColliders),
    prefabItems: sanitizePrefabItems(body.prefabItems ?? fallback?.prefabItems),
  };
}

async function listAssets(): Promise<EnvironmentAssetRecord[]> {
  const docs = await db.collection(COLLECTION).find({}, { projection: { _id: 0 } }).sort({ name: 1 }).limit(500).toArray();
  return docs as unknown as EnvironmentAssetRecord[];
}

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  try {
    return NextResponse.json({ assets: await listAssets() }, { headers: noStore });
  } catch (error) {
    console.error("Level asset list failed:", error);
    return NextResponse.json({ error: "Unable to load level assets." }, { status: 500, headers: noStore });
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    if (!isRecord(body)) return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400, headers: noStore });
    const asset = sanitizeAsset(body);
    const id = asset.id || randomUUID();
    const now = new Date().toISOString();
    const record = { ...asset, id, createdAt: now, updatedAt: now };
    const existing = await db.collection(COLLECTION).findOne({ id });
    if (existing) return NextResponse.json({ error: "An asset with this id already exists." }, { status: 409, headers: noStore });
    await db.collection(COLLECTION).insertOne(record as unknown as Document);
    return NextResponse.json({ asset: record }, { status: 201, headers: noStore });
  } catch (error) {
    console.error("Level asset create failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Create failed." }, { status: 400, headers: noStore });
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    const id = text(body.id, "", 120);
    if (!id) return NextResponse.json({ error: "Asset id is required." }, { status: 400, headers: noStore });
    const existingRaw = await db.collection(COLLECTION).findOne({ id });
    if (!existingRaw) return NextResponse.json({ error: "Asset not found." }, { status: 404, headers: noStore });
    const existing = existingRaw as unknown as EnvironmentAssetRecord;
    const asset = sanitizeAsset(body, existing);
    const now = new Date().toISOString();
    const record = { ...asset, id, createdAt: existing.createdAt, updatedAt: now };
    await db.collection(COLLECTION).updateOne({ id }, { $set: record as unknown as Document });
    return NextResponse.json({ asset: record }, { headers: noStore });
  } catch (error) {
    console.error("Level asset update failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Update failed." }, { status: 400, headers: noStore });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "Asset id is required." }, { status: 400, headers: noStore });
  try {
    const result = await db.collection(COLLECTION).deleteOne({ id });
    if (!result.deletedCount) return NextResponse.json({ error: "Asset not found." }, { status: 404, headers: noStore });
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) {
    console.error("Level asset delete failed:", error);
    return NextResponse.json({ error: "Delete failed." }, { status: 500, headers: noStore });
  }
}
