import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";

type AbilityKind = "active" | "passive" | "ultimate";
type AbilityTarget = "self" | "single-enemy" | "multiple-enemies" | "ally" | "area";
type AbilityDefinition = {
    id: string;
    name: string;
    description: string;
    kind: AbilityKind;
    target: AbilityTarget;
    range: number;
    energyCost: number;
    cooldownTurns: number;
    damage: number;
    statusEffect?: string;
};
type ObjectBehavior = {
    activation: "manual" | "passive" | "on-hit" | "on-block";
    returnsToOwner: boolean;
    canRicochet: boolean;
    maxTargets: number;
    grantsFlight: boolean;
    compatibility: string[];
};
type ObjectRecord = {
    id: string;
    name: string;
    category: string;
    description: string;
    schemaVersion: 2;
    geometry: { type: "concentric-shield"; diameter: number; depth: number; rimWidth: number; starSize: number };
    materials: { rim: string; red: string; white: string; blue: string; metalness: number; roughness: number };
    abilities: AbilityDefinition[];
    behavior: ObjectBehavior;
    createdAt: string;
    updatedAt: string;
};

const objects = db.collection<ObjectRecord>("objectLibrary");
const defaults = {
    category: "shield",
    description: "A reusable, layered circular shield with metallic rim and star centerpiece.",
    geometry: { type: "concentric-shield" as const, diameter: 1, depth: 0.12, rimWidth: 0.075, starSize: 0.22 },
    materials: { rim: "#c8d0dc", red: "#c92832", white: "#e8edf4", blue: "#174a91", metalness: 0.92, roughness: 0.24 },
    abilities: [] as AbilityDefinition[],
    behavior: { activation: "manual" as const, returnsToOwner: true, canRicochet: false, maxTargets: 1, grantsFlight: false, compatibility: [] as string[] },
};

function validHex(value: unknown): value is string {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

function validAbilities(value: unknown): value is AbilityDefinition[] {
    if (!Array.isArray(value) || value.length > 24) return false;
    const ids = new Set<string>();
    return value.every((ability) => {
        if (!ability || typeof ability !== "object") return false;
        const item = ability as Record<string, unknown>;
        if (typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)
            || typeof item.name !== "string" || !item.name.trim() || item.name.length > 60
            || typeof item.description !== "string" || item.description.length > 300
            || !["active", "passive", "ultimate"].includes(String(item.kind))
            || !["self", "single-enemy", "multiple-enemies", "ally", "area"].includes(String(item.target))
            || typeof item.range !== "number" || !Number.isFinite(item.range) || item.range < 0 || item.range > 20
            || typeof item.energyCost !== "number" || !Number.isFinite(item.energyCost) || item.energyCost < 0 || item.energyCost > 100
            || typeof item.cooldownTurns !== "number" || !Number.isInteger(item.cooldownTurns) || item.cooldownTurns < 0 || item.cooldownTurns > 20
            || typeof item.damage !== "number" || !Number.isFinite(item.damage) || item.damage < 0 || item.damage > 10000
            || (item.statusEffect !== undefined && (typeof item.statusEffect !== "string" || item.statusEffect.length > 60))) return false;
        ids.add(item.id);
        return true;
    });
}

function validBehavior(value: unknown): value is ObjectBehavior {
    if (!value || typeof value !== "object") return false;
    const item = value as Record<string, unknown>;
    return ["manual", "passive", "on-hit", "on-block"].includes(String(item.activation))
        && typeof item.returnsToOwner === "boolean"
        && typeof item.canRicochet === "boolean"
        && typeof item.maxTargets === "number" && Number.isInteger(item.maxTargets) && item.maxTargets >= 1 && item.maxTargets <= 12
        && typeof item.grantsFlight === "boolean"
        && Array.isArray(item.compatibility)
        && item.compatibility.length <= 30
        && item.compatibility.every((entry) => typeof entry === "string" && entry.length <= 80);
}

function validGeometryAndMaterials(geometry: ObjectRecord["geometry"], materials: ObjectRecord["materials"]) {
    return geometry?.type === "concentric-shield"
        && [geometry.diameter, geometry.depth, geometry.rimWidth, geometry.starSize].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 5)
        && [materials.rim, materials.red, materials.white, materials.blue].every(validHex)
        && typeof materials.metalness === "number" && materials.metalness >= 0 && materials.metalness <= 1
        && typeof materials.roughness === "number" && materials.roughness >= 0 && materials.roughness <= 1;
}

export async function GET() {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const rows = await objects.find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(200).toArray();
        return NextResponse.json({ objects: rows.map((row) => ({
            ...row,
            schemaVersion: 2 as const,
            abilities: row.abilities ?? [],
            behavior: row.behavior ?? defaults.behavior,
        })) });
    } catch {
        return NextResponse.json({ error: "Unable to load the object library." }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as Partial<ObjectRecord>;
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
        if (!name) return NextResponse.json({ error: "Object name is required." }, { status: 400 });
        const geometry = body.geometry ?? defaults.geometry;
        const materials = body.materials ?? defaults.materials;
        const abilities = body.abilities ?? defaults.abilities;
        const behavior = body.behavior ?? defaults.behavior;
        if (!validGeometryAndMaterials(geometry, materials) || !validAbilities(abilities) || !validBehavior(behavior)) {
            return NextResponse.json({ error: "The object geometry, materials, abilities, or behavior settings are invalid." }, { status: 400 });
        }
        const now = new Date().toISOString();
        const record: ObjectRecord = {
            id: crypto.randomUUID(),
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : defaults.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : defaults.description,
            schemaVersion: 2,
            geometry,
            materials,
            abilities,
            behavior,
            createdAt: now,
            updatedAt: now,
        };
        await objects.insertOne(record);
        return NextResponse.json({ success: true, object: record }, { status: 201 });
    } catch {
        return NextResponse.json({ error: "Unable to save the object." }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as Partial<ObjectRecord>;
        if (typeof body.id !== "string" || !body.id) return NextResponse.json({ error: "Object id is required." }, { status: 400 });
        const current = await objects.findOne({ id: body.id });
        if (!current) return NextResponse.json({ error: "Object not found." }, { status: 404 });
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : current.name;
        const geometry = body.geometry ?? current.geometry;
        const materials = body.materials ?? current.materials;
        const abilities = body.abilities ?? current.abilities ?? [];
        const behavior = body.behavior ?? current.behavior ?? defaults.behavior;
        if (!name || !validGeometryAndMaterials(geometry, materials) || !validAbilities(abilities) || !validBehavior(behavior)) {
            return NextResponse.json({ error: "The object geometry, materials, abilities, or behavior settings are invalid." }, { status: 400 });
        }
        const updated: ObjectRecord = {
            ...current,
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : current.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : current.description,
            schemaVersion: 2,
            geometry,
            materials,
            abilities,
            behavior,
            updatedAt: new Date().toISOString(),
        };
        await objects.replaceOne({ id: body.id }, updated);
        return NextResponse.json({ success: true, object: updated });
    } catch {
        return NextResponse.json({ error: "Unable to update the object." }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const id = request.nextUrl.searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Object id is required." }, { status: 400 });
        const result = await objects.deleteOne({ id });
        if (!result.deletedCount) return NextResponse.json({ error: "Object not found." }, { status: 404 });
        return NextResponse.json({ success: true });
    } catch {
        return NextResponse.json({ error: "Unable to delete the object." }, { status: 500 });
    }
}
