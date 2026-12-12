import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";

type AbilityKind = "active" | "passive" | "ultimate";
type AbilityTarget = "self" | "single-enemy" | "multiple-enemies" | "ally" | "area";
type AbilityVisualEffect = { type: "beam" | "projectile" | "force-field" | "construct" | "chains" | "aura" | "shockwave" | "impact"; color: string; secondaryColor: string; intensity: number; duration: number; shape?: string };
type AbilityAnimation = { cast: string; movement: string; impact: string };
type AbilityDefinition = {
    id: string;
    name: string;
    description: string;
    kind: AbilityKind;
    target: AbilityTarget;
    range: number | "battlefield";
    energyCost: number;
    cooldownTurns: number;
    damage: number;
    statusEffect?: string;
    visualEffect?: AbilityVisualEffect;
    animation?: AbilityAnimation;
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
    geometry: { type: "concentric-shield" | "mjolnir-hammer" | "infinity-gauntlet" | "lantern-ring"; diameter: number; depth: number; rimWidth: number; starSize: number; handleLength: number; headWidth: number; fingerCount: number };
    materials: { rim: string; red: string; white: string; blue: string; metalness: number; roughness: number; brightness?: number };
    abilities: AbilityDefinition[];
    behavior: ObjectBehavior;
    createdAt: string;
    updatedAt: string;
};

const objects = db.collection<ObjectRecord>("objectLibrary");
const starterPresets: Omit<ObjectRecord, "createdAt" | "updatedAt">[] = [{"id":"preset-captain-america-shield","name":"Captain America Shield","category":"shield","description":"A vibranium-style defensive shield built for blocking, throwing, and ricochet attacks.","schemaVersion":2,"geometry":{"type":"concentric-shield","diameter":1,"depth":0.12,"rimWidth":0.075,"starSize":0.22,"handleLength":0,"headWidth":0,"fingerCount":0},"materials":{"rim":"#c8d0dc","red":"#c92832","white":"#e8edf4","blue":"#174a91","metalness":0.92,"roughness":0.24},"abilities":[{"id":"shield-block","name":"Shield Block","description":"Brace behind the shield to reduce incoming damage.","kind":"active","target":"self","range":0,"energyCost":10,"cooldownTurns":1,"damage":0,"statusEffect":"damage-reduction"},{"id":"shield-throw","name":"Shield Throw","description":"Throw the shield at a target; it returns to its owner.","kind":"active","target":"single-enemy","range":4,"energyCost":15,"cooldownTurns":1,"damage":28},{"id":"ricochet","name":"Ricochet","description":"Bounce the shield between multiple enemies.","kind":"active","target":"multiple-enemies","range":4,"energyCost":25,"cooldownTurns":2,"damage":20},{"id":"shield-bash","name":"Shield Bash","description":"Strike an adjacent enemy and push them back.","kind":"active","target":"single-enemy","range":1,"energyCost":12,"cooldownTurns":1,"damage":22,"statusEffect":"knockback"}],"behavior":{"activation":"manual","returnsToOwner":true,"canRicochet":true,"maxTargets":4,"grantsFlight":false,"compatibility":[]}},{"id":"preset-mjolnir","name":"Mjolnir","category":"hammer","description":"An enchanted hammer that commands lightning, returns when summoned, and empowers its wielder.","schemaVersion":2,"geometry":{"type":"mjolnir-hammer","diameter":0.42,"depth":0.3,"rimWidth":0.08,"starSize":0,"handleLength":0.9,"headWidth":0.65,"fingerCount":0},"materials":{"rim":"#d9e0e9","red":"#555f6c","white":"#e9eef5","blue":"#263d58","metalness":0.96,"roughness":0.18},"abilities":[{"id":"lightning-strike","name":"Lightning Strike","description":"Call lightning down on a target.","kind":"active","target":"single-enemy","range":5,"energyCost":22,"cooldownTurns":2,"damage":38,"statusEffect":"shocked"},{"id":"hammer-throw","name":"Hammer Throw","description":"Hurl Mjolnir at an enemy; it returns after impact.","kind":"active","target":"single-enemy","range":5,"energyCost":18,"cooldownTurns":1,"damage":32},{"id":"thunderclap","name":"Thunderclap","description":"Release a thunderous area shockwave around the wielder.","kind":"active","target":"area","range":2,"energyCost":28,"cooldownTurns":3,"damage":26,"statusEffect":"stagger"},{"id":"worthy-flight","name":"Worthy Flight","description":"Channel Mjolnir to lift and propel its worthy wielder.","kind":"active","target":"self","range":0,"energyCost":20,"cooldownTurns":2,"damage":0,"statusEffect":"flight"}],"behavior":{"activation":"manual","returnsToOwner":true,"canRicochet":false,"maxTargets":1,"grantsFlight":true,"compatibility":["worthiness"]}},{"id":"preset-infinity-gauntlet","name":"Infinity Gauntlet","category":"gauntlet","description":"A cosmic gauntlet housing six stones, each granting a distinct battlefield power.","schemaVersion":2,"geometry":{"type":"infinity-gauntlet","diameter":0.55,"depth":0.22,"rimWidth":0.08,"starSize":0,"handleLength":0,"headWidth":0.5,"fingerCount":5},"materials":{"rim":"#d5a52b","red":"#b72e32","white":"#e8d9b7","blue":"#3159b4","metalness":0.86,"roughness":0.28},"abilities":[{"id":"power-stone","name":"Power Stone","description":"Unleash overwhelming cosmic force against one enemy.","kind":"active","target":"single-enemy","range":5,"energyCost":35,"cooldownTurns":3,"damage":65},{"id":"space-stone","name":"Space Stone","description":"Teleport the wielder or an ally to a chosen position.","kind":"active","target":"ally","range":5,"energyCost":20,"cooldownTurns":2,"damage":0,"statusEffect":"teleport"},{"id":"reality-stone","name":"Reality Stone","description":"Distort a zone, weakening enemies caught inside.","kind":"active","target":"area","range":4,"energyCost":30,"cooldownTurns":3,"damage":20,"statusEffect":"weaken"},{"id":"time-stone","name":"Time Stone","description":"Slow enemies in an area, reducing their action tempo.","kind":"active","target":"area","range":4,"energyCost":28,"cooldownTurns":3,"damage":0,"statusEffect":"slow"},{"id":"mind-stone","name":"Mind Stone","description":"Disrupt an enemy's focus and prevent its next special action.","kind":"active","target":"single-enemy","range":4,"energyCost":25,"cooldownTurns":2,"damage":8,"statusEffect":"disrupt"},{"id":"soul-stone","name":"Soul Stone","description":"Drain vitality from an enemy and restore the wielder.","kind":"active","target":"single-enemy","range":3,"energyCost":30,"cooldownTurns":3,"damage":24,"statusEffect":"life-drain"},{"id":"infinity-snap","name":"Infinity Snap","description":"Attempt a devastating ultimate that can change the battle outcome.","kind":"ultimate","target":"area","range":5,"energyCost":100,"cooldownTurns":8,"damage":100,"statusEffect":"snap"}],"behavior":{"activation":"manual","returnsToOwner":false,"canRicochet":false,"maxTargets":6,"grantsFlight":false,"compatibility":["six-stones-required"]}},{"id":"preset-lantern-ring","name":"Lantern Ring","category":"ring","description":"An emerald energy ring that channels willpower into hard-light constructs, beams, restraints, barriers, and flight.","schemaVersion":2,"geometry":{"type":"lantern-ring","diameter":0.18,"depth":0.08,"rimWidth":0.025,"starSize":0,"handleLength":0,"headWidth":0.12,"fingerCount":0},"materials":{"rim":"#d7c18a","red":"#0b8f3a","white":"#dffff0","blue":"#19e65b","metalness":0.72,"roughness":0.2},"abilities":[{"id":"energy-blast","name":"Energy Blast","description":"Fire a focused emerald energy bolt at one enemy.","kind":"active","target":"single-enemy","range":5,"energyCost":15,"cooldownTurns":1,"damage":28,"visualEffect":{"type":"projectile","color":"#24ff68","secondaryColor":"#effff4","intensity":1.25,"duration":1.1,"shape":"orb"},"animation":{"cast":"hand-cast","movement":"projectile","impact":"burst"}},{"id":"construct-shield","name":"Construct Shield","description":"Create a hard-light barrier that protects the wielder or an ally.","kind":"active","target":"ally","range":3,"energyCost":20,"cooldownTurns":2,"damage":0,"statusEffect":"damage-reduction","visualEffect":{"type":"force-field","color":"#19e65b","secondaryColor":"#eaffef","intensity":1.1,"duration":2.5,"shape":"shield"},"animation":{"cast":"raise-arm","movement":"follow-owner","impact":"shield-flash"}},{"id":"giant-fist","name":"Giant Fist","description":"Form a massive emerald fist and smash a target.","kind":"active","target":"single-enemy","range":4,"energyCost":25,"cooldownTurns":2,"damage":42,"visualEffect":{"type":"construct","color":"#16dc57","secondaryColor":"#eaffef","intensity":1.4,"duration":1.6,"shape":"giant-fist"},"animation":{"cast":"hand-cast","movement":"projectile","impact":"burst"}},{"id":"energy-restraint","name":"Energy Restraint","description":"Bind an enemy in glowing emerald energy bands.","kind":"active","target":"single-enemy","range":4,"energyCost":22,"cooldownTurns":2,"damage":8,"statusEffect":"restrained","visualEffect":{"type":"chains","color":"#16dc57","secondaryColor":"#eaffef","intensity":1.15,"duration":2.8,"shape":"energy-bands"},"animation":{"cast":"channel","movement":"orbit","impact":"bind"}},{"id":"willpower-flight","name":"Willpower Flight","description":"Surround the wielder with an emerald aura and propel them through the battlefield.","kind":"active","target":"self","range":0,"energyCost":18,"cooldownTurns":2,"damage":0,"statusEffect":"flight","visualEffect":{"type":"aura","color":"#16dc57","secondaryColor":"#effff4","intensity":1.1,"duration":2,"shape":"flight-trail"},"animation":{"cast":"raise-arm","movement":"flight","impact":"none"}},{"id":"energy-pulse","name":"Energy Pulse","description":"Release an expanding wave of emerald energy around the wielder.","kind":"active","target":"area","range":2,"energyCost":28,"cooldownTurns":3,"damage":24,"statusEffect":"knockback","visualEffect":{"type":"shockwave","color":"#16dc57","secondaryColor":"#effff4","intensity":1.3,"duration":1.2,"shape":"radial-ring"},"animation":{"cast":"slam","movement":"none","impact":"pulse"}},{"id":"giant-construct","name":"Giant Construct","description":"Manifest a towering emerald construct to strike a group of enemies.","kind":"ultimate","target":"area","range":5,"energyCost":100,"cooldownTurns":8,"damage":70,"visualEffect":{"type":"construct","color":"#0fe65a","secondaryColor":"#effff4","intensity":1.7,"duration":3.2,"shape":"giant-guardian"},"animation":{"cast":"channel","movement":"projectile","impact":"burst"}}],"behavior":{"activation":"manual","returnsToOwner":false,"canRicochet":false,"maxTargets":1,"grantsFlight":true,"compatibility":[]}}];

const defaults = {
    category: "shield",
    description: "A reusable, layered circular shield with metallic rim and star centerpiece.",
    geometry: { type: "concentric-shield" as const, diameter: 1, depth: 0.12, rimWidth: 0.075, starSize: 0.22, handleLength: 1, headWidth: 0.5, fingerCount: 5 },
    materials: { rim: "#c8d0dc", red: "#c92832", white: "#e8edf4", blue: "#174a91", metalness: 0.92, roughness: 0.24, brightness: 1 },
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

function validateAbilities(value: unknown): string | null {
    if (!Array.isArray(value)) return "Abilities must be a list.";
    if (value.length > 24) return "You can configure up to 24 abilities per object.";
    const ids = new Set<string>();
    for (const [index, ability] of value.entries()) {
        const item = ability && typeof ability === "object" ? ability as Record<string, unknown> : null;
        const label = typeof item?.name === "string" && item.name.trim() ? item.name.trim() : `Ability ${index + 1}`;
        const fail = (field: string, rule: string) => `${label}: ${field} ${rule}.`;
        if (!item) return fail("definition", "is missing or invalid");
        if (typeof item.id !== "string" || !item.id.trim()) return fail("ID", "is required");
        if (ids.has(item.id)) return fail("ID", "must be unique");
        if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 60) return fail("name", "is required and must be 60 characters or fewer");
        if (typeof item.description !== "string" || item.description.length > 300) return fail("description", "must be 300 characters or fewer");
        if (!["active", "passive", "ultimate"].includes(String(item.kind))) return fail("type", "must be Active, Passive, or Ultimate");
        if (!["self", "single-enemy", "multiple-enemies", "ally", "area"].includes(String(item.target))) return fail("target", "is invalid");
        if (item.range !== "battlefield" && (typeof item.range !== "number" || !Number.isFinite(item.range) || item.range < 0)) return fail("range", "must be a non-negative hex distance or Entire Battlefield");
        if (typeof item.energyCost !== "number" || !Number.isFinite(item.energyCost) || item.energyCost < 0 || item.energyCost > 100) return fail("energy cost", "must be between 0 and 100");
        if (typeof item.cooldownTurns !== "number" || !Number.isInteger(item.cooldownTurns) || item.cooldownTurns < 0 || item.cooldownTurns > 20) return fail("cooldown", "must be a whole number between 0 and 20");
        if (typeof item.damage !== "number" || !Number.isFinite(item.damage) || item.damage < 0 || item.damage > 10000) return fail("damage", "must be between 0 and 10000");
        if (item.statusEffect !== undefined && (typeof item.statusEffect !== "string" || item.statusEffect.length > 60)) return fail("status effect", "must be 60 characters or fewer");
        if (item.visualEffect !== undefined) {
            if (!item.visualEffect || typeof item.visualEffect !== "object") return fail("visual effect", "is invalid");
            const effect = item.visualEffect as Record<string, unknown>;
            if (!["beam", "projectile", "force-field", "construct", "chains", "aura", "shockwave", "impact"].includes(String(effect.type))) return fail("visual effect type", "is invalid");
            if (!validHex(effect.color) || !validHex(effect.secondaryColor)) return fail("visual effect colors", "must be valid six-digit hex colors");
            if (typeof effect.intensity !== "number" || !Number.isFinite(effect.intensity) || effect.intensity < 0.1 || effect.intensity > 3) return fail("visual effect intensity", "must be between 0.1 and 3");
            if (typeof effect.duration !== "number" || !Number.isFinite(effect.duration) || effect.duration < 0.1 || effect.duration > 20) return fail("visual effect duration", "must be between 0.1 and 20 seconds");
            if (effect.shape !== undefined && (typeof effect.shape !== "string" || effect.shape.length > 40)) return fail("construct / shape", "must be 40 characters or fewer");
        }
        if (item.animation !== undefined) {
            if (!item.animation || typeof item.animation !== "object") return fail("character animation", "is invalid");
            const animation = item.animation as Record<string, unknown>;
            if (!["hand-cast", "raise-arm", "channel", "slam"].includes(String(animation.cast))) return fail("character pose", "is invalid");
            if (!["none", "projectile", "beam", "orbit", "follow-owner", "flight"].includes(String(animation.movement))) return fail("choreography", "is invalid");
            if (!["none", "burst", "pulse", "bind", "shield-flash"].includes(String(animation.impact))) return fail("reaction pose", "is invalid");
        }
        ids.add(item.id);
    }
    return null;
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
    return ["concentric-shield", "mjolnir-hammer", "infinity-gauntlet", "lantern-ring"].includes(geometry?.type)
        && [geometry.diameter, geometry.depth, geometry.rimWidth, geometry.starSize, geometry.handleLength, geometry.headWidth, geometry.fingerCount].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 5)
        && [materials.rim, materials.red, materials.white, materials.blue].every(validHex)
        && typeof materials.metalness === "number" && materials.metalness >= 0 && materials.metalness <= 1
        && typeof materials.roughness === "number" && materials.roughness >= 0 && materials.roughness <= 1
        && (materials.brightness === undefined || (typeof materials.brightness === "number" && Number.isFinite(materials.brightness) && materials.brightness >= 0 && materials.brightness <= 2));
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
        const materials = { ...(body.materials ?? defaults.materials), brightness: body.materials?.brightness ?? 1 };
        const abilities = body.abilities ?? defaults.abilities;
        const behavior = body.behavior ?? defaults.behavior;
        if (!validGeometryAndMaterials(geometry, materials)) {
            return NextResponse.json({ error: "Invalid geometry or material values. Check the geometry type, numeric dimensions, color values, metalness, and roughness." }, { status: 400 });
        }
        const abilityError = validateAbilities(abilities);
        if (abilityError) {
            return NextResponse.json({ error: abilityError }, { status: 400 });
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
        const materials = { ...(body.materials ?? current.materials), brightness: body.materials?.brightness ?? current.materials?.brightness ?? 1 };
        const abilities = body.abilities ?? current.abilities ?? [];
        const behavior = body.behavior ?? current.behavior ?? defaults.behavior;
        if (!name) return NextResponse.json({ error: "Object name is required." }, { status: 400 });
        if (!validGeometryAndMaterials(geometry, materials)) {
            return NextResponse.json({ error: "Invalid geometry or material values. Check the geometry type, numeric dimensions, color values, metalness, and roughness." }, { status: 400 });
        }
        const abilityError = validateAbilities(abilities);
        if (abilityError) {
            return NextResponse.json({ error: abilityError }, { status: 400 });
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
