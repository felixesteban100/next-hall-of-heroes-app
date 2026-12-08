import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";

type ObjectRecord = {
    id: string;
    name: string;
    category: string;
    description: string;
    schemaVersion: 1;
    geometry: { type: "concentric-shield"; diameter: number; depth: number; rimWidth: number; starSize: number };
    materials: { rim: string; red: string; white: string; blue: string; metalness: number; roughness: number };
    createdAt: string;
    updatedAt: string;
};

const objects = db.collection<ObjectRecord>("objectLibrary");
const defaults = {
    category: "shield",
    description: "A reusable, layered circular shield with metallic rim and star centerpiece.",
    schemaVersion: 1 as const,
    geometry: { type: "concentric-shield" as const, diameter: 1, depth: 0.12, rimWidth: 0.075, starSize: 0.22 },
    materials: { rim: "#c8d0dc", red: "#c92832", white: "#e8edf4", blue: "#174a91", metalness: 0.92, roughness: 0.24 },
};

function validHex(value: unknown): value is string {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

export async function GET() {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const rows = await objects.find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(200).toArray();
        return NextResponse.json({ objects: rows });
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
        if (geometry.type !== "concentric-shield"
            || ![geometry.diameter, geometry.depth, geometry.rimWidth, geometry.starSize].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 5)
            || ![materials.rim, materials.red, materials.white, materials.blue].every(validHex)
            || typeof materials.metalness !== "number" || materials.metalness < 0 || materials.metalness > 1
            || typeof materials.roughness !== "number" || materials.roughness < 0 || materials.roughness > 1) {
            return NextResponse.json({ error: "The object geometry or material settings are invalid." }, { status: 400 });
        }
        const now = new Date().toISOString();
        const record: ObjectRecord = {
            id: crypto.randomUUID(),
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : defaults.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : defaults.description,
            schemaVersion: 1,
            geometry,
            materials,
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
        if (!name || geometry.type !== "concentric-shield"
            || ![geometry.diameter, geometry.depth, geometry.rimWidth, geometry.starSize].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 5)
            || ![materials.rim, materials.red, materials.white, materials.blue].every(validHex)
            || typeof materials.metalness !== "number" || materials.metalness < 0 || materials.metalness > 1
            || typeof materials.roughness !== "number" || materials.roughness < 0 || materials.roughness > 1) {
            return NextResponse.json({ error: "The object geometry or material settings are invalid." }, { status: 400 });
        }
        const updated: ObjectRecord = {
            ...current,
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : current.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : current.description,
            geometry,
            materials,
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
