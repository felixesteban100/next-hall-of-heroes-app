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
    modelUrl?: string;
    geometry: { type: "concentric-shield" | "mjolnir-hammer" | "infinity-gauntlet"; diameter: number; depth: number; rimWidth: number; starSize: number; handleLength: number; headWidth: number; fingerCount: number };
    materials: { rim: string; red: string; white: string; blue: string; metalness: number; roughness: number };
    abilities: AbilityDefinition[];
    behavior: ObjectBehavior;
    createdAt: string;
    updatedAt: string;
};

const objects = db.collection<ObjectRecord>("objectLibrary");
const starterPresets: Omit<ObjectRecord, "createdAt" | "updatedAt">[] = [{"id":"preset-captain-america-shield","name":"Captain America Shield","category":"shield","description":"A vibranium-style defensive shield built for blocking, throwing, and ricochet attacks.","schemaVersion":2,"geometry":{"type":"concentric-shield","diameter":1,"depth":0.12,"rimWidth":0.075,"starSize":0.22,"handleLength":0,"headWidth":0,"fingerCount":0},"materials":{"rim":"#c8d0dc","red":"#c92832","white":"#e8edf4","blue":"#174a91","metalness":0.92,"roughness":0.24},"abilities":[{"id":"shield-block","name":"Shield Block","description":"Brace behind the shield to reduce incoming damage.","kind":"active","target":"self","range":0,"energyCost":10,"cooldownTurns":1,"damage":0,"statusEffect":"damage-reduction"},{"id":"shield-throw","name":"Shield Throw","description":"Throw the shield at a target; it returns to its owner.","kind":"active","target":"single-enemy","range":4,"energyCost":15,"cooldownTurns":1,"damage":28},{"id":"ricochet","name":"Ricochet","description":"Bounce the shield between multiple enemies.","kind":"active","target":"multiple-enemies","range":4,"energyCost":25,"cooldownTurns":2,"damage":20},{"id":"shield-bash","name":"Shield Bash","description":"Strike an adjacent enemy and push them back.","kind":"active","target":"single-enemy","range":1,"energyCost":12,"cooldownTurns":1,"damage":22,"statusEffect":"knockback"}],"behavior":{"activation":"manual","returnsToOwner":true,"canRicochet":true,"maxTargets":4,"grantsFlight":false,"compatibility":[]}},{"id":"preset-mjolnir","name":"Mjolnir","category":"hammer","description":"An enchanted hammer that commands lightning, returns when summoned, and empowers its wielder.","schemaVersion":2,"geometry":{"type":"mjolnir-hammer","diameter":0.42,"depth":0.3,"rimWidth":0.08,"starSize":0,"handleLength":0.9,"headWidth":0.65,"fingerCount":0},"materials":{"rim":"#d9e0e9","red":"#555f6c","white":"#e9eef5","blue":"#263d58","metalness":0.96,"roughness":0.18},"abilities":[{"id":"lightning-strike","name":"Lightning Strike","description":"Call lightning down on a target.","kind":"active","target":"single-enemy","range":5,"energyCost":22,"cooldownTurns":2,"damage":38,"statusEffect":"shocked"},{"id":"hammer-throw","name":"Hammer Throw","description":"Hurl Mjolnir at an enemy; it returns after impact.","kind":"active","target":"single-enemy","range":5,"energyCost":18,"cooldownTurns":1,"damage":32},{"id":"thunderclap","name":"Thunderclap","description":"Release a thunderous area shockwave around the wielder.","kind":"active","target":"area","range":2,"energyCost":28,"cooldownTurns":3,"damage":26,"statusEffect":"stagger"},{"id":"worthy-flight","name":"Worthy Flight","description":"Channel Mjolnir to lift and propel its worthy wielder.","kind":"active","target":"self","range":0,"energyCost":20,"cooldownTurns":2,"damage":0,"statusEffect":"flight"}],"behavior":{"activation":"manual","returnsToOwner":true,"canRicochet":false,"maxTargets":1,"grantsFlight":true,"compatibility":["worthiness"]}},{"id":"preset-infinity-gauntlet","name":"Infinity Gauntlet","category":"gauntlet","description":"A cosmic gauntlet housing six stones, each granting a distinct battlefield power.","schemaVersion":2,"geometry":{"type":"infinity-gauntlet","diameter":0.55,"depth":0.22,"rimWidth":0.08,"starSize":0,"handleLength":0,"headWidth":0.5,"fingerCount":5},"materials":{"rim":"#d5a52b","red":"#b72e32","white":"#e8d9b7","blue":"#3159b4","metalness":0.86,"roughness":0.28},"abilities":[{"id":"power-stone","name":"Power Stone","description":"Unleash overwhelming cosmic force against one enemy.","kind":"active","target":"single-enemy","range":5,"energyCost":35,"cooldownTurns":3,"damage":65},{"id":"space-stone","name":"Space Stone","description":"Teleport the wielder or an ally to a chosen position.","kind":"active","target":"ally","range":5,"energyCost":20,"cooldownTurns":2,"damage":0,"statusEffect":"teleport"},{"id":"reality-stone","name":"Reality Stone","description":"Distort a zone, weakening enemies caught inside.","kind":"active","target":"area","range":4,"energyCost":30,"cooldownTurns":3,"damage":20,"statusEffect":"weaken"},{"id":"time-stone","name":"Time Stone","description":"Slow enemies in an area, reducing their action tempo.","kind":"active","target":"area","range":4,"energyCost":28,"cooldownTurns":3,"damage":0,"statusEffect":"slow"},{"id":"mind-stone","name":"Mind Stone","description":"Disrupt an enemy's focus and prevent its next special action.","kind":"active","target":"single-enemy","range":4,"energyCost":25,"cooldownTurns":2,"damage":8,"statusEffect":"disrupt"},{"id":"soul-stone","name":"Soul Stone","description":"Drain vitality from an enemy and restore the wielder.","kind":"active","target":"single-enemy","range":3,"energyCost":30,"cooldownTurns":3,"damage":24,"statusEffect":"life-drain"},{"id":"infinity-snap","name":"Infinity Snap","description":"Attempt a devastating ultimate that can change the battle outcome.","kind":"ultimate","target":"area","range":5,"energyCost":100,"cooldownTurns":8,"damage":100,"statusEffect":"snap"}],"behavior":{"activation":"manual","returnsToOwner":false,"canRicochet":false,"maxTargets":6,"grantsFlight":false,"compatibility":["six-stones-required"]}}];

const defaults = {
    category: "shield",
    description: "A reusable, layered circular shield with metallic rim and star centerpiece.",
    geometry: { type: "concentric-shield" as const, diameter: 1, depth: 0.12, rimWidth: 0.075, starSize: 0.22, handleLength: 1, headWidth: 0.5, fingerCount: 5 },
    materials: { rim: "#c8d0dc", red: "#c92832", white: "#e8edf4", blue: "#174a91", metalness: 0.92, roughness: 0.24 },
    abilities: [] as AbilityDefinition[],
    behavior: { activation: "manual" as const, returnsToOwner: true, canRicochet: false, maxTargets: 1, grantsFlight: false, compatibility: [] as string[] },
};

function validModelUrl(value: unknown): value is string | undefined {
    if (value === undefined || value === null || value === "") return true;
    if (typeof value !== "string" || value.trim().length > 2048) return false;
    const normalized = value.trim();
    // Signed/CDN model URLs do not always expose a .glb/.gltf file extension.
    // Accept HTTPS asset endpoints and let the preview report unsupported content.
    if (normalized.startsWith("/") && !normalized.startsWith("//")) return true;
    try {
        const url = new URL(normalized);
        return url.protocol === "https:";
    } catch {
        return false;
    }
}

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
    return ["concentric-shield", "mjolnir-hammer", "infinity-gauntlet"].includes(geometry?.type)
        && [geometry.diameter, geometry.depth, geometry.rimWidth, geometry.starSize, geometry.handleLength, geometry.headWidth, geometry.fingerCount].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 5)
        && [materials.rim, materials.red, materials.white, materials.blue].every(validHex)
        && typeof materials.metalness === "number" && materials.metalness >= 0 && materials.metalness <= 1
        && typeof materials.roughness === "number" && materials.roughness >= 0 && materials.roughness <= 1;
}

export async function GET() {
    if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
        const now = new Date().toISOString();
        await Promise.all(starterPresets.map((preset) => objects.updateOne({ id: preset.id }, { $setOnInsert: { ...preset, createdAt: now, updatedAt: now } }, { upsert: true })));
        const rows = await objects.find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(200).toArray();
        return NextResponse.json({ objects: rows.map((row) => ({
            ...row,
            schemaVersion: 2 as const,
            abilities: row.abilities ?? [],
            behavior: row.behavior ?? defaults.behavior,
        })) }, { headers: { "Cache-Control": "no-store, max-age=0" } });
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
        if (!validGeometryAndMaterials(geometry, materials)) {
            return NextResponse.json({ error: "Invalid geometry or material values. Check the geometry type, numeric dimensions, color values, metalness, and roughness." }, { status: 400 });
        }
        if (!validAbilities(abilities)) {
            return NextResponse.json({ error: "One or more ability definitions are invalid." }, { status: 400 });
        }
        if (!validBehavior(behavior)) {
            return NextResponse.json({ error: "The equipment behavior settings are invalid." }, { status: 400 });
        }
        if (!validModelUrl(body.modelUrl)) {
            return NextResponse.json({ error: "Model URL must be a valid HTTPS URL or a same-site asset path." }, { status: 400 });
        }
        const now = new Date().toISOString();
        const record: ObjectRecord = {
            id: crypto.randomUUID(),
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : defaults.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : defaults.description,
            schemaVersion: 2,
            modelUrl: body.modelUrl?.trim() || undefined,
            geometry,
            materials,
            abilities,
            behavior,
            createdAt: now,
            updatedAt: now,
        };
        await objects.insertOne(record);
        const persisted = await objects.findOne({ id: record.id }, { projection: { _id: 0 } });
        if (!persisted) return NextResponse.json({ error: "Object was not found after saving." }, { status: 500 });
        return NextResponse.json({ success: true, object: persisted }, { status: 201, headers: { "Cache-Control": "no-store, max-age=0" } });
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
        if (!name) return NextResponse.json({ error: "Object name is required." }, { status: 400 });
        if (!validGeometryAndMaterials(geometry, materials)) {
            return NextResponse.json({ error: "Invalid geometry or material values. Check the geometry type, numeric dimensions, color values, metalness, and roughness." }, { status: 400 });
        }
        if (!validAbilities(abilities)) {
            return NextResponse.json({ error: "One or more ability definitions are invalid." }, { status: 400 });
        }
        if (!validBehavior(behavior)) {
            return NextResponse.json({ error: "The equipment behavior settings are invalid." }, { status: 400 });
        }
        if (!validModelUrl(body.modelUrl ?? current.modelUrl)) {
            return NextResponse.json({ error: "Model URL must be a valid HTTPS URL or a same-site asset path." }, { status: 400 });
        }
        // MongoDB's immutable _id must never be included in a $set document.
        const { _id: _mongoId, ...currentFields } = current as ObjectRecord & { _id?: unknown };
        const updated: ObjectRecord = {
            ...currentFields,
            name,
            category: typeof body.category === "string" ? body.category.slice(0, 40) : current.category,
            description: typeof body.description === "string" ? body.description.slice(0, 500) : current.description,
            schemaVersion: 2,
            modelUrl: body.modelUrl !== undefined ? (body.modelUrl.trim() || undefined) : current.modelUrl,
            geometry,
            materials,
            abilities,
            behavior,
            updatedAt: new Date().toISOString(),
        };
        await objects.updateOne({ id: body.id }, { $set: updated });
        const persisted = await objects.findOne({ id: body.id }, { projection: { _id: 0 } });
        if (!persisted) return NextResponse.json({ error: "Object was not found after saving." }, { status: 500 });
        return NextResponse.json({ success: true, object: persisted }, { headers: { "Cache-Control": "no-store, max-age=0" } });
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
