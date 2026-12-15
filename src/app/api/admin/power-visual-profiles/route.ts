import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import type { PowerVisualProfile } from "@/types";

const profiles = db.collection<PowerVisualProfile>("powerVisualProfiles");
const types = ["beam", "projectile", "force-field", "construct", "chains", "aura", "shockwave", "impact"];
const anchors = ["actor", "eyes", "head", "left-hand", "right-hand", "target", "impact", "midpoint"];
const shapes = ["sphere", "ring", "disc", "column", "cube", "links", "custom"];
const cues = ["pulse", "travel", "expand", "orbit", "flicker", "rise", "fade"];
const hex = /^#[\da-f]{6}$/i;

function validProfile(value: unknown): value is PowerVisualProfile {
    if (!value || typeof value !== "object") return false;
    const p = value as Record<string, unknown>;
    if (typeof p.id !== "string" || !/^[\w-]{1,100}$/.test(p.id) || typeof p.name !== "string" || !p.name.trim() || p.name.length > 100) return false;
    if (!types.includes(String(p.type)) || typeof p.primaryColor !== "string" || !hex.test(p.primaryColor) || typeof p.secondaryColor !== "string" || !hex.test(p.secondaryColor)) return false;
    if (typeof p.intensity !== "number" || !Number.isFinite(p.intensity) || p.intensity < 0 || p.intensity > 100 || typeof p.durationMs !== "number" || !Number.isInteger(p.durationMs) || p.durationMs < 80 || p.durationMs > 10000) return false;
    if (p.shape !== undefined && !shapes.includes(String(p.shape))) return false;
    if (p.animationCue !== undefined && !cues.includes(String(p.animationCue))) return false;
    if (p.modelUrl !== undefined && (typeof p.modelUrl !== "string" || p.modelUrl.length > 2048 || (p.modelUrl.length > 0 && !/^https?:\/\//i.test(p.modelUrl)))) return false;
    for (const key of ["origin", "destination"] as const) {
        if (p[key] === undefined) continue;
        if (!p[key] || typeof p[key] !== "object") return false;
        const point = p[key] as Record<string, unknown>;
        if (point.anchor !== undefined && !anchors.includes(String(point.anchor))) return false;
        if (point.offset !== undefined && (!Array.isArray(point.offset) || point.offset.length !== 3 || !point.offset.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 20))) return false;
    }
    if (p.dimensions !== undefined) {
        if (!p.dimensions || typeof p.dimensions !== "object") return false;
        if (Object.values(p.dimensions as Record<string, unknown>).some(n => typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n > 20)) return false;
    }
    if (p.timing !== undefined) {
        if (!p.timing || typeof p.timing !== "object") return false;
        const timing = p.timing as Record<string, unknown>;
        if ([timing.startMs, timing.endMs].some(n => n !== undefined && (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 10000))) return false;
        if (typeof timing.startMs === "number" && typeof timing.endMs === "number" && timing.endMs <= timing.startMs) return false;
    }
    return true;
}

export async function GET() {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const data = await profiles.find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray();
    return NextResponse.json({ profiles: data }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const body = await request.json() as { profile?: unknown };
        if (!validProfile(body.profile)) return NextResponse.json({ error: "Visual profile is invalid." }, { status: 400 });
        const profile = body.profile;
        await profiles.updateOne({ id: profile.id }, { $set: profile }, { upsert: true });
        return NextResponse.json({ success: true, profile });
    } catch {
        return NextResponse.json({ error: "Unable to save visual profile." }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest) {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const id = request.nextUrl.searchParams.get("id");
    if (!id || !/^[\w-]{1,100}$/.test(id)) return NextResponse.json({ error: "A valid profile id is required." }, { status: 400 });
    const inUse = await db.collection("powers").findOne({ "actions.visualProfileIds": id }, { projection: { _id: 1 } });
    if (inUse) return NextResponse.json({ error: "This profile is assigned to a power action. Remove its assignments before deleting it." }, { status: 409 });
    await profiles.deleteOne({ id });
    return NextResponse.json({ success: true });
}
