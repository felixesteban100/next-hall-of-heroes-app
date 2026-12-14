"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, LoaderCircle, PackagePlus, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Proportions = {
    overallBodyWidth: number;
    stature: number;
    torsoWidth: number;
    shoulderWidth: number;
    hipWidth: number;
    upperArmWidth: number;
    forearmWidth: number;
    thighWidth: number;
    lowerLegWidth: number;
    armLength: number;
    legLength: number;
    headSize: number;
    neckWidth: number;
    handSize: number;
    footSize: number;
};
type RigConfig = {
    bodyType: "male" | "female";
    bodySize: "tiny" | "small" | "normal" | "large";
    proportions?: Partial<Proportions>;
  floorOffset?: number;
};
export type RigCharacter = {
    id: number;
    name: string;
    image?: string;
    slug: string;
    gender: string;
    modelUrl: string;
    modelConfig: RigConfig | null;
    appearanceConfig: Record<string, unknown> | null;
    equipment?: EquipmentAttachment[];
    powers?: Array<{ id: number; name: string }>;
    equipmentPowerActions?: EquipmentPowerAction[];
    appearanceProfile: {
        build: string; bodyFat: string; muscleMass: string; bodyFrame: string; stature: string;
        shoulderShape: string; waistShape: string; hipShape: string; torsoShape: string;
        legProportion: string; armProportion: string; headScale: string; neckBuild: string;
        handScale: string; footScale: string; limbDefinition: string; anatomyType: string;
        confidence: number; source: string; status: "draft" | "approved" | "rejected";
        needsReview: boolean; anatomyNotes: string; specialFeatures: string[]; reviewNotes?: string;
    } | null;
};

type EquipmentAttachment = { objectId: string; attachmentPoint: string; position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number]; object?: LibraryItem };

const VALID_EQUIPMENT_ATTACHMENT_POINTS = new Set(["left-hand", "right-hand", "left-forearm", "right-forearm", "back", "chest", "head", "custom"]);

function readPreviewCustomParts(value: string): Array<{ id: string; label: string }> {
    try {
        const config = JSON.parse(value || "{}") as { customParts?: unknown };
        if (!Array.isArray(config.customParts)) return [];
        return config.customParts.flatMap((part: any, index: number) => {
            if (!part || typeof part !== "object" || typeof part.id !== "string" || !part.id) return [];
            const description = [part.assetId, part.geometry, part.attachment].filter((item) => typeof item === "string" && item.length > 0).join(" · ");
            return [{ id: part.id, label: description || `Part ${index + 1}` }];
        });
    } catch { return []; }
}

function normalizeEquipmentAttachments(value: unknown): EquipmentAttachment[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const normalized: EquipmentAttachment[] = [];
    for (const raw of value) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Partial<EquipmentAttachment>;
        if (typeof item.objectId !== "string" || !item.objectId.trim() || seen.has(item.objectId)) continue;
        seen.add(item.objectId);
        const vector = (input: unknown, fallback: [number, number, number], min: number, max: number): [number, number, number] => {
            if (!Array.isArray(input) || input.length !== 3) return fallback;
            return input.map((part, index) => {
                const number = typeof part === "number" && Number.isFinite(part) ? part : fallback[index];
                return Math.min(max, Math.max(min, number));
            }) as [number, number, number];
        };
        normalized.push({
            objectId: item.objectId,
            attachmentPoint: typeof item.attachmentPoint === "string" && VALID_EQUIPMENT_ATTACHMENT_POINTS.has(item.attachmentPoint)
                ? item.attachmentPoint : "right-hand",
            position: vector(item.position, [0, 0, 0], -5, 5),
            rotation: vector(item.rotation, [0, 0, 0], -360, 360),
            scale: vector(item.scale, [1, 1, 1], 0.05, 5),
        });
    }
    return normalized.slice(0, 12);
}
type LibraryItem = { id: string; name: string; category: string; modelUrl?: string; geometry: Record<string, unknown>; materials: Record<string, unknown>; abilities?: Array<{ id: string; name: string; description: string; kind: "active" | "passive" | "ultimate"; target: "self" | "single-enemy" | "multiple-enemies" | "ally" | "area"; range: number | "battlefield"; energyCost: number; cooldownTurns: number; damage: number; statusEffect?: string }>; behavior?: Record<string, unknown> };
type EquipmentPowerAction = { powerId: number; equipmentObjectId: string | null; action: "none" | "throw" | "throw-return" | "ricochet" | "block" | "melee" | "energy-projection" | "return" | "passive" };

type PreviewPartInspectorProps = {
    part: Record<string, any> | null;
    parts: Array<{ id: string; label: string }>;
    selectedId: string;
    onSelect: (id: string) => void;
    onAdd: () => void;
    onRemove: () => void;
    onUpdate: (patch: Record<string, unknown>) => void;
};

function PreviewPartInspector({ part, parts, selectedId, onSelect, onAdd, onRemove, onUpdate }: PreviewPartInspectorProps) {
    const material = part?.material ?? {};
    const effect = part?.effect ?? {};
    const vector = (key: "position" | "rotation" | "scale", fallback: [number, number, number]) =>
        Array.isArray(part?.[key]) && part[key].length === 3 ? part[key] as number[] : fallback;
    const position = vector("position", [0, 0, 0]);
    const rotation = vector("rotation", [0, 0, 0]);
    const scale = vector("scale", [1, 1, 1]);
    const setVector = (key: "position" | "rotation" | "scale", axis: number, value: number) => {
        const next = [...(key === "position" ? position : key === "rotation" ? rotation : scale)];
        next[axis] = value;
        onUpdate({ [key]: next });
    };
    const range = (label: string, value: number, min: number, max: number, step: number, change: (value: number) => void, suffix = "") => (
        <label className="block space-y-1 text-[11px]">
            <span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums text-muted-foreground">{Number(value).toFixed(2)}{suffix}</span></span>
            <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => change(Number(event.target.value))} className="w-full accent-primary" />
        </label>
    );
    const field = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
    return (
        <aside className="absolute right-3 top-3 bottom-3 z-10 flex w-[min(360px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 text-white shadow-2xl backdrop-blur">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
                <div><p className="text-xs font-semibold">3D part inspector</p><p className="text-[10px] text-slate-400">Changes update the live model</p></div>
                <button type="button" onClick={onAdd} className="rounded-md border border-white/20 px-2 py-1 text-[11px] hover:bg-white/10">+ Add part</button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                <label className="block space-y-1 text-[11px]"><span className="text-slate-300">Selected part</span>
                    <select className={field} value={selectedId} onChange={(event) => onSelect(event.target.value)}>
                        <option value="">Choose a part…</option>{parts.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                </label>
                {!part ? <p className="rounded-md bg-white/5 p-3 text-xs text-slate-300">Add a 3D part or select one to edit its properties here.</p> : <>
                    <div className="flex items-center justify-between gap-2"><span className="truncate text-xs font-semibold">{String(part.id)}</span><button type="button" onClick={onRemove} className="text-[11px] text-rose-300 hover:text-rose-200">Remove</button></div>
                    <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[11px]"><span>Shape / effect</span><select className={field} value={String(part.assetId ?? "armor_plate")} onChange={(event) => {
                            const assetId = event.target.value;
                            const isEffect = ["fire", "electricity", "chaos_magic", "invisibility"].includes(assetId);
                            onUpdate({ assetId, geometry: isEffect ? "vfx" : "primitive" });
                        }}>
                            {["fire","electricity","chaos_magic","invisibility","cape","armor_plate","chest_plate","shoulder_armor","helmet","mask","gauntlet","boot","shield","box","sphere","rounded_detail","capsule","cylinder","cone","torus"].map((item) => <option key={item} value={item}>{item.replaceAll("_"," ")}</option>)}
                        </select></label>
                        <label className="space-y-1 text-[11px]"><span>Attach to</span><select className={field} value={String(part.attachment ?? "chest")} onChange={(event) => onUpdate({ attachment: event.target.value })}>
                            {["head","neck","chest","spine","left_shoulder","right_shoulder","left_upper_arm","right_upper_arm","left_forearm","right_forearm","left_hand","right_hand","waist","left_thigh","right_thigh","left_foot","right_foot"].map((item) => <option key={item} value={item}>{item.replaceAll("_"," ")}</option>)}
                        </select></label>
                    </div>
                    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={part.visible !== false} onChange={(event) => onUpdate({ visible: event.target.checked })} /> Visible in preview and combat</label>
                    <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Transform · local attachment space</p>
                        {(["position","rotation","scale"] as const).map((key) => <div key={key} className="space-y-1"><p className="text-[10px] uppercase tracking-wide text-slate-400">{key}</p><div className="grid grid-cols-3 gap-2">{(["X","Y","Z"] as const).map((axis, index) => <label key={axis} className="space-y-1 text-[10px]"><span>{axis}</span><input className={field} type="number" step={key === "rotation" ? "0.05" : "0.01"} value={Number((key === "position" ? position : key === "rotation" ? rotation : scale)[index] ?? (key === "scale" ? 1 : 0))} onChange={(event) => setVector(key,index,Number(event.target.value))} /></label>)}</div></div>)}
                    </section>
                    <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Material & surface</p>
                        <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1 text-[10px]"><span>Primary color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.color ?? "#596579")} onChange={(event) => onUpdate({ material: { ...material, color: event.target.value } })} /></label>
                            <label className="space-y-1 text-[10px]"><span>Secondary / FX color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.secondaryColor ?? "#8edcff")} onChange={(event) => onUpdate({ material: { ...material, secondaryColor: event.target.value } })} /></label>
                            <label className="space-y-1 text-[10px]"><span>Texture</span><select className={field} value={String(material.textureId ?? "solid")} onChange={(event) => onUpdate({ material: { ...material, textureId: event.target.value } })}>{["solid","fabric","leather","rubber","metal","brushed_metal","carbon_fiber","scale","chainmail","stone","marble","wood","camo","hex","stripes","stars","damask","energy","circuit"].map((item) => <option key={item} value={item}>{item.replaceAll("_"," ")}</option>)}</select></label>
                            <div>{range("Metallic",Number(material.metallic ?? 0.15),0,1,0.01,(value)=>onUpdate({material:{...material,metallic:value}}))}</div>
                            <div>{range("Roughness",Number(material.roughness ?? 0.65),0,1,0.01,(value)=>onUpdate({material:{...material,roughness:value}}))}</div>
                            <div>{range("Opacity",Number(material.opacity ?? 1),0,1,0.01,(value)=>onUpdate({material:{...material,opacity:value}}))}</div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1 text-[10px]"><span>Emissive color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.emissiveColor ?? "#ffffff")} onChange={(event) => onUpdate({material:{...material,emissiveColor:event.target.value}})} /></label>
                            <div>{range("Emissive intensity",Number(material.emissiveIntensity ?? 0),0,5,0.05,(value)=>onUpdate({material:{...material,emissiveIntensity:value}}))}</div>
                        </div>
                    </section>
                    {part.assetId === "cape" && <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Cape geometry & drape</p>
                        {range("Top width",Number(part.capeTopWidth ?? 1),0.45,2.2,0.05,(value)=>onUpdate({capeTopWidth:value}),"×")}
                        {range("Bottom width",Number(part.capeBottomWidth ?? 1.55),0.55,2.8,0.05,(value)=>onUpdate({capeBottomWidth:value}),"×")}
                        {range("Length",Number(part.capeLength ?? 1),0.65,2,0.05,(value)=>onUpdate({capeLength:value}),"×")}
                        {range("Shoulder coverage",Number(part.capeShoulderCoverage ?? 0.7),0,1,0.05,(value)=>onUpdate({capeShoulderCoverage:value}))}
                        {range("Fold intensity",Number(part.capeFoldIntensity ?? 1),0,2,0.05,(value)=>onUpdate({capeFoldIntensity:value}))}
                        {range("Drape curvature",Number(part.curvature ?? 0.4),0,1,0.05,(value)=>onUpdate({curvature:value}))}
                        {(["Top","Center","Bottom"] as const).map((region) => <div key={region} className="grid grid-cols-2 gap-2 border-t border-white/10 pt-2">
                            {(["Horizontal","Vertical"] as const).map((axis) => { const key = `cape${region}${axis}Curvature`; return <div key={key}>{range(`${region} ${axis}`,Number(part[key] ?? 0),-1,1,0.05,(value)=>onUpdate({[key]:value}))}</div>; })}
                        </div>)}
                    </section>}
                    {["fire","electricity","chaos_magic","invisibility"].includes(String(part.assetId)) && <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Effect behavior</p>
                        {range("Intensity",Number(effect.intensity ?? 1),0.2,2.5,0.05,(value)=>onUpdate({effect:{...effect,kind:part.assetId,intensity:value}}))}
                        {part.assetId !== "invisibility" && range("Emission rate",Number(effect.emissionRate ?? 150),0,500,5,(value)=>onUpdate({effect:{...effect,kind:part.assetId,emissionRate:value}}))}
                        {part.assetId === "invisibility" && <>
                            {range("Minimum opacity",Number(effect.minOpacity ?? 0.2),0,0.8,0.05,(value)=>onUpdate({effect:{...effect,kind:"invisibility",minOpacity:value}}))}
                            {range("Pulse speed",Number(effect.pulseSpeed ?? 1),0.1,4,0.1,(value)=>onUpdate({effect:{...effect,kind:"invisibility",pulseSpeed:value}}))}
                        </>}
                    </section>}
                    {part.geometry === "glb_asset" && <p className="rounded bg-amber-950/50 p-2 text-[10px] text-amber-200">GLB custom-part rendering is not yet supported by the appearance renderer.</p>}
                </>}
            </div>
        </aside>
    );
}

type Props = { characters: RigCharacter[]; query: string };
const HEROES_3D_COMBAT_URL = (
    process.env.NEXT_PUBLIC_HEROES_3D_COMBAT_URL ||
    (process.env.NODE_ENV === "development" ? "http://localhost:5173" : "https://heroes-3d-combat.vercel.app")
).replace(/\/+$/, "");
const HEROES_3D_COMBAT_ORIGIN = HEROES_3D_COMBAT_URL ? new URL(HEROES_3D_COMBAT_URL).origin : "";
type Draft = { bodyType: string; bodySize: string; proportions: Proportions; floorOffset: number };

const DEFAULT_PROPORTIONS: Proportions = {
    overallBodyWidth: 1, stature: 1, torsoWidth: 1, shoulderWidth: 1, hipWidth: 1,
    upperArmWidth: 1, forearmWidth: 1, thighWidth: 1, lowerLegWidth: 1,
    armLength: 1, legLength: 1, headSize: 1, neckWidth: 1, handSize: 1, footSize: 1,
};
const BODY_SIZE_PRESETS: Record<RigConfig["bodySize"], Proportions> = {
    tiny: { ...DEFAULT_PROPORTIONS, stature: 0.72, torsoWidth: 0.82, shoulderWidth: 0.82, hipWidth: 0.84, armLength: 0.88, legLength: 0.84 },
    small: { ...DEFAULT_PROPORTIONS, stature: 0.86, torsoWidth: 0.9, shoulderWidth: 0.9, hipWidth: 0.92, armLength: 0.94, legLength: 0.92 },
    normal: { ...DEFAULT_PROPORTIONS },
    large: { ...DEFAULT_PROPORTIONS, stature: 1.25, torsoWidth: 1.14, shoulderWidth: 1.14, hipWidth: 1.12, armLength: 1.1, legLength: 1.12 },
};
// Approximate Earth-616 comic reference heights. These are editable per character;
// Iron Man uses the commonly listed armored height.
const COMIC_REFERENCE_HEIGHTS_CM: Record<string, number> = {
    "captain america": 188, "steve rogers": 188,
    "wolverine": 160, "logan": 160,
    "spider-man": 178, "spiderman": 178, "peter parker": 178,
    "thor": 198, "thanos": 201,
    "iron man": 198, "tony stark": 198,
};
const BASELINE_HEIGHT_CM = 170;
function heightLabel(cm: number) {
    const totalInches = Math.round(cm / 2.54);
    return `${Math.floor(totalInches / 12)}′${totalInches % 12}″`;
}
function comicReferenceHeight(name: string) {
    const normalized = name.toLowerCase().replace(/\s*\([^)]*\)\s*/g, " ").trim();
    return COMIC_REFERENCE_HEIGHTS_CM[normalized] ??
        Object.entries(COMIC_REFERENCE_HEIGHTS_CM).find(([key]) => normalized.includes(key))?.[1] ?? null;
}

const PROFILE_TRAIT_FIELDS: { key: string; label: string }[] = [
    { key: "build", label: "Build" },
    { key: "bodyFat", label: "Body fat" },
    { key: "muscleMass", label: "Muscle mass" },
    { key: "bodyFrame", label: "Body frame" },
    { key: "stature", label: "Stature" },
    { key: "shoulderShape", label: "Shoulder shape" },
    { key: "waistShape", label: "Waist shape" },
    { key: "hipShape", label: "Hip shape" },
    { key: "torsoShape", label: "Torso shape" },
    { key: "legProportion", label: "Leg proportion" },
    { key: "armProportion", label: "Arm proportion" },
    { key: "headScale", label: "Head scale" },
    { key: "neckBuild", label: "Neck build" },
    { key: "handScale", label: "Hand scale" },
    { key: "footScale", label: "Foot scale" },
    { key: "limbDefinition", label: "Limb definition" },
    { key: "anatomyType", label: "Anatomy type" },
];

const PROPORTION_CONTROLS: { key: keyof Proportions; label: string }[] = [
    { key: "overallBodyWidth", label: "Overall body scale (entire character)" },
    { key: "stature", label: "Overall stature" },
    { key: "torsoWidth", label: "Torso width" },
    { key: "shoulderWidth", label: "Shoulder width" },
    { key: "hipWidth", label: "Hip width" },
    { key: "upperArmWidth", label: "Upper-arm width" },
    { key: "forearmWidth", label: "Forearm width" },
    { key: "thighWidth", label: "Thigh width" },
    { key: "lowerLegWidth", label: "Lower-leg width" },
    { key: "armLength", label: "Arm length" },
    { key: "legLength", label: "Leg length" },
    { key: "headSize", label: "Head size" },
    { key: "neckWidth", label: "Neck width" },
    { key: "handSize", label: "Hand size" },
    { key: "footSize", label: "Foot size" },
];

function inferredBodyType(gender: string) {
    const value = gender.trim().toLowerCase();
    return value === "male" || value === "female" ? value : "";
}

type AppearanceProfile = NonNullable<RigCharacter["appearanceProfile"]>;

function suggestProportions(profile: AppearanceProfile): Proportions | null {
    // Generic suggestions are intentionally conservative: profile labels are
    // descriptive, not measurements, and should not globally shrink a character.
    if (!["human", "humanoid"].includes(profile.anatomyType)) return null;

    const result = { ...DEFAULT_PROPORTIONS };
    const set = (key: keyof Proportions, value: number) => {
        result[key] = Math.max(0.65, Math.min(2.25, Math.round(value * 20) / 20));
    };

    const build: Record<string, number> = {
        very_slim: 0.9, slim: 0.95, average: 1, athletic: 1.04,
        muscular: 1.1, bulky: 1.16, heavy: 1.12,
    };
    const buildFactor = build[profile.build] ?? 1;

    // Overall body scale stays neutral. Body shape belongs in regional controls.
    set("overallBodyWidth", 1);
    set("stature", ({ very_short: 0.9, short: 0.95, average: 1, tall: 1.05, very_tall: 1.1 } as Record<string, number>)[profile.stature] ?? 1);

    const bodyFat: Record<string, number> = { very_low: 0.98, low: 0.99, average: 1, high: 1.04, very_high: 1.08 };
    const waist: Record<string, number> = { narrow: 0.94, average: 1, wide: 1.06 };
    const torsoShape: Record<string, number> = { average: 1, barrel: 1.06 };
    // Blend signals instead of multiplying several reductions together.
    const torsoFactor =
        1 + (buildFactor - 1) * 0.35 +
        ((bodyFat[profile.bodyFat] ?? 1) - 1) * 0.35 +
        ((waist[profile.waistShape] ?? 1) - 1) * 0.2 +
        ((torsoShape[profile.torsoShape] ?? 1) - 1) * 0.1;
    set("torsoWidth", torsoFactor);

    const frame: Record<string, number> = { narrow: 0.95, average: 1, broad: 1.08 };
    const shoulders: Record<string, number> = { narrow: 0.95, average: 1, broad: 1.08, sloped: 0.97 };
    set("shoulderWidth", 1 + ((frame[profile.bodyFrame] ?? 1) - 1) * 0.55 + ((shoulders[profile.shoulderShape] ?? 1) - 1) * 0.45);

    const hips: Record<string, number> = { narrow: 0.95, average: 1, wide: 1.08 };
    set("hipWidth", 1 + ((frame[profile.bodyFrame] ?? 1) - 1) * 0.35 + ((hips[profile.hipShape] ?? 1) - 1) * 0.65);

    const muscle: Record<string, number> = { low: 0.97, average: 1, high: 1.05, very_high: 1.1 };
    const limbFactor = 1 + (buildFactor - 1) * 0.6 + ((muscle[profile.muscleMass] ?? 1) - 1) * 0.4;
    set("upperArmWidth", limbFactor);
    set("forearmWidth", limbFactor);
    set("thighWidth", limbFactor);
    set("lowerLegWidth", 1 + (limbFactor - 1) * 0.7);

    const legLength: Record<string, number> = { short: 0.95, average: 1, long: 1.05 };
    const armLength: Record<string, number> = { short: 0.95, average: 1, long: 1.05 };
    set("legLength", legLength[profile.legProportion] ?? 1);
    set("armLength", armLength[profile.armProportion] ?? 1);

    const head: Record<string, number> = { small: 0.95, average: 1, large: 1.08 };
    const neck: Record<string, number> = { thin: 0.95, average: 1, thick: 1.08 };
    const hands: Record<string, number> = { small: 0.95, average: 1, large: 1.08 };
    const feet: Record<string, number> = { small: 0.95, average: 1, large: 1.08 };
    set("headSize", head[profile.headScale] ?? 1);
    set("neckWidth", neck[profile.neckBuild] ?? 1);
    set("handSize", hands[profile.handScale] ?? 1);
    set("footSize", feet[profile.footScale] ?? 1);

    return result;
}

export function CharacterRigsClient({ characters, query }: Props) {
    const [previewCharacterId, setPreviewCharacterId] = useState<number | null>(null);
    const [expandedCharacters, setExpandedCharacters] = useState<Record<number, boolean>>({});
    const [previewFrameReady, setPreviewFrameReady] = useState(false);
    const [previewTransformMode, setPreviewTransformMode] = useState<"position" | "rotation" | "scale">("rotation");
    const [previewEquipmentIndex, setPreviewEquipmentIndex] = useState(0);
    const [previewCustomPartId, setPreviewCustomPartId] = useState("");
    const [drafts, setDrafts] = useState<Record<number, Draft>>(() => Object.fromEntries(
        characters.map((character) => [character.id, {
            bodyType: character.modelConfig?.bodyType ?? inferredBodyType(character.gender),
            bodySize: character.modelConfig?.bodySize ?? "normal",
            proportions: { ...BODY_SIZE_PRESETS[character.modelConfig?.bodySize ?? "normal"], ...character.modelConfig?.proportions },
            floorOffset: character.modelConfig?.floorOffset ?? 0,
        }])
    ));
    const [saved, setSaved] = useState<Record<number, string>>({});
    const [saving, setSaving] = useState<number | null>(null);
    const [exporting, setExporting] = useState(false);
    const [libraryObjects, setLibraryObjects] = useState<LibraryItem[]>([]);
    const [equipmentDrafts, setEquipmentDrafts] = useState<Record<number, EquipmentAttachment[]>>(() => Object.fromEntries(characters.map((character) => [character.id, normalizeEquipmentAttachments(character.equipment)])));
    const [powerActionDrafts, setPowerActionDrafts] = useState<Record<number, EquipmentPowerAction[]>>(() => Object.fromEntries(characters.map((character) => [character.id, character.equipmentPowerActions ?? []])));
    // Keep the latest transform draft synchronously available to Save All. A final
    // gizmo drag message and an immediate click can otherwise race React state commits.
    const equipmentDraftsRef = useRef(equipmentDrafts);
    const [exportError, setExportError] = useState("");
    const [errors, setErrors] = useState<Record<number, string>>({});
    const [appearanceJson, setAppearanceJson] = useState<Record<number, string>>(() => Object.fromEntries(
        characters.map((character) => [character.id, character.appearanceConfig ? JSON.stringify(character.appearanceConfig, null, 2) : JSON.stringify({ schemaVersion: 1, status: "draft", source: "manual", confidence: 0, needsReview: true, face: {}, hair: { style: "none", color: "#808080" }, outfit: {}, armor: {}, accessories: { parts: [] }, customParts: [] }, null, 2)])
    ));
    const [reviewNotes, setReviewNotes] = useState<Record<number, string>>(() => Object.fromEntries(
        characters.filter((character) => character.appearanceProfile).map((character) => [character.id, character.appearanceProfile?.reviewNotes ?? ""])
    ));

    function updateDraft(id: number, key: "bodyType" | "bodySize", value: string) {
        setDrafts((current) => ({
            ...current,
            [id]: {
                ...current[id],
                [key]: value,
                ...(key === "bodySize" && value in BODY_SIZE_PRESETS
                    ? { proportions: { ...BODY_SIZE_PRESETS[value as RigConfig["bodySize"]] } }
                    : {}),
            },
        }));
        setSaved((current) => ({ ...current, [id]: "" }));
        setErrors((current) => ({ ...current, [id]: "" }));
    }

    function updateProportion(id: number, key: keyof Proportions, value: number) {
        setDrafts((current) => ({
            ...current,
            [id]: { ...current[id], proportions: { ...current[id].proportions, [key]: value } },
        }));
        setSaved((current) => ({ ...current, [id]: "" }));
        setErrors((current) => ({ ...current, [id]: "" }));
    }

    const previewCharacter = characters.find((character) => character.id === previewCharacterId) ?? null;
    const previewAppearanceParts = previewCharacter
        ? ((readAppearanceConfig(previewCharacter.id).customParts ?? []) as Array<Record<string, any>>)
        : [];
    const selectedPreviewPartIndex = previewAppearanceParts.findIndex((part) => part.id === previewCustomPartId);
    const selectedPreviewPart = selectedPreviewPartIndex >= 0 ? previewAppearanceParts[selectedPreviewPartIndex] : null;

    useEffect(() => {
        let cancelled = false;
        fetch("/api/admin/object-library", { credentials: "same-origin", cache: "no-store" }).then(async (response) => {
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to load the Object Library.");
            if (!cancelled && Array.isArray(result.objects)) setLibraryObjects(result.objects);
        }).catch((error) => { if (!cancelled) setExportError(error instanceof Error ? error.message : "Unable to load the Object Library."); });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        const onPreviewMessage = (event: MessageEvent) => {
            const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
            if (!HEROES_3D_COMBAT_ORIGIN || event.origin !== HEROES_3D_COMBAT_ORIGIN ||
                !frame?.contentWindow || event.source !== frame.contentWindow) return;

            if (event.data?.type === "HEROES_APPEARANCE_PREVIEW_READY") {
                setPreviewFrameReady(true);
                frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: previewTransformMode }, HEROES_3D_COMBAT_ORIGIN);
                return;
            }

            if (event.data?.type === "HEROES_APPEARANCE_PART_NOT_EDITABLE") {
                const partId = event.data.payload?.id;
                setErrors((current) => ({ ...current, ...(previewCharacterId === null ? {} : { [previewCharacterId]: `Part ${partId} is not currently supported by the 3D placement editor (GLB custom-part loading is not enabled yet).` }) }));
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_PART_TRANSFORM_CHANGE") {
                const characterId = previewCharacterId;
                const payload = event.data.payload;
                const validVector = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part));
                if (characterId === null || !payload || typeof payload.id !== "string" || !validVector(payload.position) || !validVector(payload.rotation) || !validVector(payload.scale)) return;
                setAppearanceJson((current) => {
                    try {
                        const config = JSON.parse(current[characterId] ?? "{}") as Record<string, any>;
                        if (!Array.isArray(config.customParts)) return current;
                        const index = config.customParts.findIndex((part: any) => part?.id === payload.id);
                        if (index < 0) return current;
                        config.customParts[index] = { ...config.customParts[index], position: payload.position, rotation: payload.rotation, scale: payload.scale };
                        return { ...current, [characterId]: JSON.stringify(config, null, 2) };
                    } catch { return current; }
                });
                setSaved((current) => ({ ...current, [characterId]: "" }));
                return;
            }
            if (event.data?.type !== "HEROES_EQUIPMENT_TRANSFORM_CHANGE") return;
            const characterId = previewCharacterId;
            const payload = event.data.payload;
            if (characterId === null || !payload || !Number.isInteger(payload.index) || payload.index < 0) return;
            const validVector = (value: unknown): value is [number, number, number] =>
                Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part));
            if (!validVector(payload.position) || !validVector(payload.rotation) || !validVector(payload.scale)) return;

            updateEquipment(characterId, payload.index, {
                position: payload.position,
                rotation: payload.rotation,
                scale: payload.scale,
            });
        };
        window.addEventListener("message", onPreviewMessage);
        return () => window.removeEventListener("message", onPreviewMessage);
    }, [previewCharacterId, previewTransformMode]);

    useEffect(() => {
        if (!HEROES_3D_COMBAT_ORIGIN || !previewCharacter || !previewFrameReady) return;
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        frame?.contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_EQUIPMENT", index: previewEquipmentIndex }, HEROES_3D_COMBAT_ORIGIN);
    }, [previewCharacterId, previewFrameReady, previewEquipmentIndex]);

    useEffect(() => {
        if (previewCharacterId === null) return;
        const firstPart = readPreviewCustomParts(appearanceJson[previewCharacterId] ?? "")[0];
        setPreviewCustomPartId(firstPart?.id ?? "");
    }, [previewCharacterId]);

    useEffect(() => {
        if (!HEROES_3D_COMBAT_ORIGIN || !previewCharacter || !previewFrameReady) return;
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        frame?.contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_PART", id: previewCustomPartId }, HEROES_3D_COMBAT_ORIGIN);
    }, [previewCharacterId, previewFrameReady, previewCustomPartId]);

    useEffect(() => {
        if (!HEROES_3D_COMBAT_ORIGIN || !previewCharacter || !previewFrameReady) return;
        const draft = drafts[previewCharacter.id];
        const modelConfig = draft?.bodyType === "male" || draft?.bodyType === "female"
            ? {
                bodyType: draft.bodyType,
                bodySize: (draft.bodySize in BODY_SIZE_PRESETS ? draft.bodySize : "normal") as RigConfig["bodySize"],
                proportions: draft.proportions,
                floorOffset: draft.floorOffset,
            }
            : previewCharacter.modelConfig ?? undefined;
        let appearanceConfig: Record<string, unknown> = {};
        try {
            const parsed = JSON.parse(appearanceJson[previewCharacter.id] ?? "{}");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) appearanceConfig = parsed;
        } catch {
            // Invalid in-progress JSON is omitted until corrected.
        }
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        frame?.contentWindow?.postMessage({
            type: "HEROES_APPEARANCE_PREVIEW_UPDATE",
            payload: {
                name: previewCharacter.name,
                gender: previewCharacter.gender,
                modelUrl: previewCharacter.modelUrl || undefined,
                modelConfig,
                appearanceConfig,
                equipment: (equipmentDrafts[previewCharacter.id] ?? previewCharacter.equipment ?? []).map((attachment) => ({ ...attachment, object: libraryObjects.find((item) => item.id === attachment.objectId) })),
            },
        }, HEROES_3D_COMBAT_ORIGIN);
    }, [previewCharacter, previewFrameReady, drafts, appearanceJson, equipmentDrafts, libraryObjects]);



    function addEquipment(characterId: number, objectId: string) {
        if (!objectId) return;
        const current = equipmentDraftsRef.current;
        const existing = current[characterId] ?? [];
        if (existing.some((item) => item.objectId === objectId) || existing.length >= 12) return;
        const next = { ...current, [characterId]: [...existing, { objectId, attachmentPoint: "right-hand", position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }] };
        equipmentDraftsRef.current = next;
        setEquipmentDrafts(next);
        setSaved((current) => ({ ...current, [characterId]: "" }));
    }

    function updateEquipment(characterId: number, index: number, update: Partial<EquipmentAttachment>) {
        const current = equipmentDraftsRef.current;
        const next = { ...current, [characterId]: (current[characterId] ?? []).map((item, itemIndex) => itemIndex === index ? { ...item, ...update } : item) };
        equipmentDraftsRef.current = next;
        setEquipmentDrafts(next);
        setSaved((current) => ({ ...current, [characterId]: "" }));
    }

    function removeEquipment(characterId: number, index: number) {
        const current = equipmentDraftsRef.current;
        const next = { ...current, [characterId]: (current[characterId] ?? []).filter((_, itemIndex) => itemIndex !== index) };
        equipmentDraftsRef.current = next;
        setEquipmentDrafts(next);
        setSaved((current) => ({ ...current, [characterId]: "" }));
    }

    function updatePowerAction(characterId: number, powerId: number, patch: Partial<EquipmentPowerAction>) {
        setPowerActionDrafts((current) => {
            const actions = current[characterId] ?? [];
            const existing = actions.find((item) => item.powerId === powerId);
            const next = existing ? actions.map((item) => item.powerId === powerId ? { ...item, ...patch } : item)
                : [...actions, { powerId, equipmentObjectId: null, action: "none" as const, ...patch }];
            return { ...current, [characterId]: next };
        });
        setSaved((current) => ({ ...current, [characterId]: "" }));
    }

    async function savePowerActions(character: RigCharacter) {
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const response = await fetch("/api/admin/character-rigs", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                body: JSON.stringify({ characterId: character.id, equipmentPowerActionsConfigAction: "save", equipmentPowerActions: powerActionDrafts[character.id] ?? [] }) });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to save equipment power actions.");
            setSaved((current) => ({ ...current, [character.id]: "Power actions saved" }));
            window.location.reload();
        } catch (error) {
            setErrors((current) => ({ ...current, [character.id]: error instanceof Error ? error.message : "Unable to save equipment power actions." }));
        } finally { setSaving(null); }
    }

    async function exportCharacterList() {
        setExporting(true);
        setExportError("");
        try {
            const params = new URLSearchParams();
            if (query) params.set("q", query);
            const response = await fetch(`/api/admin/character-rig-profiles/export?${params.toString()}`, {
                credentials: "same-origin",
                cache: "no-store",
            });
            const result = await response.json() as { characters?: Array<{ id: number; name: string }>; count?: number; error?: string };
            if (!response.ok || !result.characters) {
                throw new Error(result.error || "Unable to export character list.");
            }
            const blob = new Blob([JSON.stringify({ characters: result.characters }, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "hall-of-heroes-character-list.json";
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            URL.revokeObjectURL(url);
        } catch (error) {
            setExportError(error instanceof Error ? error.message : "Unable to export character list.");
        } finally {
            setExporting(false);
        }
    }

    async function updateAppearanceProfile(character: RigCharacter, action: "approve" | "reject" | "save_notes") {
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({
                    characterId: character.id,
                    appearanceProfileAction: action,
                    reviewNotes: reviewNotes[character.id] ?? "",
                }),
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to update appearance profile.");
            setSaved((current) => ({ ...current, [character.id]: action === "approve" ? "Profile approved" : action === "reject" ? "Profile rejected" : "Review notes saved" }));
            window.location.reload();
        } catch (error) {
            setErrors((current) => ({
                ...current,
                [character.id]: error instanceof Error ? error.message : "Unable to update appearance profile.",
            }));
        } finally {
            setSaving(null);
        }
    }

    function readAppearanceConfig(characterId: number): Record<string, any> {
        try {
            const parsed = JSON.parse(appearanceJson[characterId] ?? "{}");
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, any> : {};
        } catch {
            return {};
        }
    }

    function updateAppearanceField(characterId: number, path: string[], value: string | number) {
        try {
            const config = JSON.parse(appearanceJson[characterId] ?? "{}") as Record<string, any>;
            let target: Record<string, any> = config;
            for (const key of path.slice(0, -1)) {
                if (!target[key] || typeof target[key] !== "object" || Array.isArray(target[key])) target[key] = {};
                target = target[key] as Record<string, any>;
            }
            target[path[path.length - 1]] = value;
            setAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before using the visual fields." }));
        }
    }

    function addCustomPart(characterId: number) {
        try {
            const config = JSON.parse(appearanceJson[characterId] ?? "{}") as Record<string, any>;
            const parts = Array.isArray(config.customParts) ? config.customParts : [];
            const newPart = {
                id: `custom-part-${Date.now()}`,
                assetId: "armor_plate",
                geometry: "primitive",
                attachment: "chest",
                visible: true,
                position: [0, 0, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                material: { color: "#596579", metallic: 0.35, roughness: 0.55 },
            };
            config.customParts = [...parts, newPart];
            if (characterId === previewCharacterId) setPreviewCustomPartId(newPart.id);
            setAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before adding a 3D part." }));
        }
    }

    function updateCustomPart(characterId: number, index: number, update: Record<string, unknown>) {
        try {
            const config = JSON.parse(appearanceJson[characterId] ?? "{}") as Record<string, any>;
            if (!Array.isArray(config.customParts) || !config.customParts[index]) return;
            config.customParts[index] = { ...config.customParts[index], ...update };
            setAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before editing 3D parts." }));
        }
    }

    function removeCustomPart(characterId: number, index: number) {
        try {
            const config = JSON.parse(appearanceJson[characterId] ?? "{}") as Record<string, any>;
            if (!Array.isArray(config.customParts)) return;
            config.customParts = config.customParts.filter((_: unknown, partIndex: number) => partIndex !== index);
            setAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before removing 3D parts." }));
        }
    }

    async function saveCharacterAppearance(character: RigCharacter, action: "save_draft" | "approve" | "reject") {
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            let config: unknown;
            try {
                config = JSON.parse(appearanceJson[character.id] ?? "");
            } catch {
                throw new Error("Appearance configuration must be valid JSON.");
            }
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ characterId: character.id, appearanceConfigAction: action, appearanceConfig: config }),
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to save appearance configuration.");
            setSaved((current) => ({ ...current, [character.id]: action === "approve" ? "3D appearance approved" : action === "reject" ? "Appearance rejected" : "Appearance draft saved" }));
            window.location.reload();
        } catch (error) {
            setErrors((current) => ({ ...current, [character.id]: error instanceof Error ? error.message : "Unable to save appearance configuration." }));
        } finally {
            setSaving(null);
        }
    }

    async function saveAllCharacter(character: RigCharacter) {
        const draft = drafts[character.id] ?? {
            bodyType: inferredBodyType(character.gender),
            bodySize: "normal",
            proportions: { ...DEFAULT_PROPORTIONS },
            floorOffset: 0,
        };
        let appearanceConfig: Record<string, unknown>;
        try {
            const parsed = JSON.parse(appearanceJson[character.id] ?? "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
            appearanceConfig = parsed;
        } catch {
            setErrors((current) => ({ ...current, [character.id]: "Appearance configuration must be a valid JSON object before saving." }));
            return;
        }
        if (!draft.bodyType || !draft.bodySize) {
            setErrors((current) => ({ ...current, [character.id]: "Choose a base rig and body size before saving." }));
            return;
        }

        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const requests = [
                fetch("/api/admin/character-rigs", {
                    method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                    body: JSON.stringify({ characterId: character.id, modelConfig: { bodyType: draft.bodyType, bodySize: draft.bodySize, proportions: draft.proportions, floorOffset: draft.floorOffset } }),
                }),
                fetch("/api/admin/character-rigs", {
                    method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                    body: JSON.stringify({ characterId: character.id, equipmentConfigAction: "save", equipment: normalizeEquipmentAttachments(equipmentDraftsRef.current[character.id] ?? []) }),
                }),
                fetch("/api/admin/character-rigs", {
                    method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                    body: JSON.stringify({ characterId: character.id, appearanceConfigAction: "save_draft", appearanceConfig }),
                }),
                ...(character.appearanceProfile ? [fetch("/api/admin/character-rigs", {
                    method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                    body: JSON.stringify({ characterId: character.id, appearanceProfileAction: "save_notes", reviewNotes: reviewNotes[character.id] ?? "" }),
                })] : []),
            ];
            const responses = await Promise.all(requests);
            const results = await Promise.all(responses.map(async (response) => {
                const result = await response.json() as { error?: string; equipment?: Array<Omit<EquipmentAttachment, "object">> };
                if (!response.ok) throw new Error(result.error || "One or more sections could not be saved.");
                return result;
            }));
            if (!Array.isArray(results[1]?.equipment)) throw new Error("The server did not confirm the saved equipment.");
            const savedEquipment = {
                ...equipmentDraftsRef.current,
                [character.id]: (results[1].equipment ?? []).map((item) => ({
                    ...item,
                    object: libraryObjects.find((libraryItem) => libraryItem.id === item.objectId),
                })),
            };
            equipmentDraftsRef.current = savedEquipment;
            setEquipmentDrafts(savedEquipment);
            setSaved((current) => ({ ...current, [character.id]: "All changes saved" }));
        } catch (error) {
            setErrors((current) => ({
                ...current,
                [character.id]: error instanceof Error ? error.message : "Unable to save all changes. Please try again.",
            }));
        } finally {
            setSaving(null);
        }
    }

    async function reset(character: RigCharacter) {
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ characterId: character.id, modelConfig: null }),
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to reset.");
            setDrafts((current) => ({
                ...current,
                [character.id]: {
                    bodyType: inferredBodyType(character.gender),
                    bodySize: "normal",
                    proportions: { ...DEFAULT_PROPORTIONS },
                    floorOffset: 0,
                },
            }));
            setSaved((current) => ({ ...current, [character.id]: "Using automatic default" }));
        } catch (error) {
            setErrors((current) => ({
                ...current,
                [character.id]: error instanceof Error ? error.message : "Unable to reset.",
            }));
        } finally {
            setSaving(null);
        }
    }

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
            <header className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <SlidersHorizontal className="size-4" /> Hall of Heroes / Administration
                </div>
                <h1 className="text-3xl font-semibold tracking-tight">Character Rig Configuration</h1>
                <p className="max-w-3xl text-sm text-muted-foreground">
                    Choose the reusable male or female base rig and a body-size preset for each character.
                    Characters without an override continue to use the automatic gender-based default.
                </p>
            </header>

            <Card>
                <CardHeader>
                    <CardTitle>Generic rig settings</CardTitle>
                    <CardDescription>
                        Choose a body-size preset, then fine-tune each body region. A character-specific GLB always takes priority and is never modified here.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <form action="/admin/character-rigs" method="get" className="flex min-w-0 flex-1 gap-2">
                            <div className="relative flex-1">
                                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                                <Input name="q" defaultValue={query} placeholder="Search characters…" className="pl-9" />
                            </div>
                            <Button type="submit" variant="secondary">Search</Button>
                        </form>
                        <Button type="button" variant="outline" onClick={exportCharacterList} disabled={exporting}>
                            {exporting ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
                            {exporting ? "Exporting…" : "Export IDs + names"}
                        </Button>
                    </div>
                    {exportError && <p role="alert" className="text-sm text-destructive">{exportError}</p>}
                    <p className="text-xs text-muted-foreground">
                        {characters.length} character{characters.length === 1 ? "" : "s"} shown · Select a character to expand its settings. Export includes every match, up to 10,000.
                    </p>

                    <div className="space-y-3">
                        {characters.map((character) => {
                            const draft = drafts[character.id] ?? {
                                bodyType: inferredBodyType(character.gender),
                                bodySize: "normal",
                                proportions: { ...DEFAULT_PROPORTIONS },
                            };
                            const hasCustomModel = Boolean(character.modelUrl.trim());
                            const suggested = character.appearanceProfile
                                ? suggestProportions(character.appearanceProfile)
                                : null;
                            return (
                                <details key={character.id} open={Boolean(expandedCharacters[character.id])} onToggle={(event) => { const isOpen = event.currentTarget.open; setExpandedCharacters((current) => ({ ...current, [character.id]: isOpen })); }} className="group relative max-h-[calc(100dvh-180px)] overflow-y-auto overscroll-contain rounded-xl border bg-card shadow-sm">
                                    <summary className="sticky top-0 z-30 flex cursor-pointer list-none items-center gap-3 rounded-xl border-b border-transparent bg-card p-3 shadow-sm transition-colors hover:bg-muted/40 group-open:rounded-b-none group-open:border-border [&::-webkit-details-marker]:hidden sm:p-4">
                                        <div className="size-14 shrink-0 overflow-hidden rounded-lg border bg-muted">
                                            {character.image ? <img src={character.image} alt="" loading="lazy" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-xl font-semibold text-muted-foreground">{character.name.slice(0, 1)}</div>}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate font-semibold">{character.name}</p>
                                            <p className="text-xs text-muted-foreground">Character #{character.id} · {character.gender || "Gender unknown"} · {hasCustomModel ? "Custom 3D model" : character.modelConfig ? "Manual rig override" : "Automatic rig"}</p>
                                        </div>
                                        <Badge variant={hasCustomModel ? "secondary" : character.modelConfig ? "outline" : "secondary"}>{hasCustomModel ? "Custom GLB" : character.modelConfig ? "Configured" : "Default"}</Badge>
                                        <ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                                    </summary>
                                    <div className="border-t p-3 sm:p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="font-medium">{character.name}</p>
                                            <p className="text-xs text-muted-foreground">#{character.id} · Gender: {character.gender || "Unknown"}</p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button type="button" size="sm" variant="outline" onClick={() => { setPreviewCharacterId(character.id); setPreviewEquipmentIndex(0); setPreviewFrameReady(false); }}>
                                                Live 3D preview
                                            </Button>
                                            {hasCustomModel
                                                ? <Badge variant="secondary">Custom GLB takes priority</Badge>
                                                : character.modelConfig
                                                    ? <Badge variant="outline">Manual override</Badge>
                                                    : <Badge variant="outline">Automatic default</Badge>}
                                        </div>
                                    </div>

<details className="group mt-4 overflow-hidden rounded-xl border bg-background/60">
<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Equipment loadout<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Assign and position reusable objects on this character.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
<div className="border-t p-3 sm:p-4">
                                    <div className="mt-4 rounded-xl border-l-4 border-l-sky-500 border-y border-r border-y-sky-500/20 border-r-sky-500/20 bg-sky-500/[0.045] p-3 sm:p-4">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div><p className="flex items-center gap-2 text-sm font-semibold"><PackagePlus className="size-4" /> Equipment loadout</p><p className="text-xs text-muted-foreground">Attach reusable Object Library items. Each character stores its own position, rotation, and scale.</p></div>
                                            <div className="flex items-center gap-2">
                                                <select aria-label={"Add equipment to " + character.name} defaultValue="" onChange={(event) => { addEquipment(character.id, event.target.value); event.target.value = ""; }} className="h-9 max-w-[220px] rounded-md border border-input bg-background px-2 text-xs">
                                                    <option value="">Add library object…</option>{libraryObjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                                </select>
                                                
                                            </div>
                                        </div>
                                        <div className="mt-3 space-y-2">
                                            {(equipmentDrafts[character.id] ?? []).map((item, index) => {
                                                const libraryItem = libraryObjects.find((object) => object.id === item.objectId);
                                                return <div key={item.objectId} className="rounded-lg border bg-background p-3">
                                                    <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-medium">{libraryItem?.name ?? item.objectId}</p><p className="text-[11px] text-muted-foreground">{libraryItem?.category ?? "Library object"} · {libraryItem?.abilities?.length ?? 0} abilities</p></div><Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => removeEquipment(character.id, index)}><Trash2 className="size-4" /> Remove</Button></div>
                                                    <div className="mt-2 grid gap-2 sm:grid-cols-4">
                                                        <label className="space-y-1 text-xs"><span>Attachment point</span><select value={item.attachmentPoint} onChange={(event) => updateEquipment(character.id, index, { attachmentPoint: event.target.value })} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="left-hand">Left hand</option><option value="right-hand">Right hand</option><option value="left-forearm">Left forearm</option><option value="right-forearm">Right forearm</option><option value="back">Back</option><option value="chest">Chest</option><option value="head">Head</option><option value="custom">Custom bone</option></select></label>
                                                        {(["position", "rotation", "scale"] as const).map((field) => <div key={field} className="space-y-1 text-xs"><span className="capitalize">{field} (X / Y / Z)</span><div className="grid grid-cols-3 gap-1">{item[field].map((value, axis) => <input key={axis} aria-label={field + " " + "XYZ"[axis]} type="number" step={field === "rotation" ? 5 : 0.05} value={value} onChange={(event) => { const next = [...item[field]] as [number, number, number]; next[axis] = Number(event.target.value); updateEquipment(character.id, index, { [field]: next }); }} className="h-8 min-w-0 rounded border border-input bg-background px-1 tabular-nums" />)}</div></div>)}
                                                    </div>
                                                </div>;
                                            })}
                                            {!(equipmentDrafts[character.id] ?? []).length && <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No equipment assigned. Add a shield, Mjolnir, Infinity Gauntlet, or another saved library object.</p>}
                                        </div>
                                        
                                        {errors[character.id] && <p className="mt-2 text-xs text-destructive">{errors[character.id]}</p>}
                                    </div>

</div>
</details>
<details className="mt-4 overflow-hidden rounded-xl border bg-background/60">
<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Character appearance<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Face, hair, costume, armor, accessories, lighting and custom 3D parts.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform [&_details[open]_&]:rotate-180" /></summary>
<div className="border-t p-3 sm:p-4">
                                    <div className="mt-4 rounded-xl border-l-4 border-l-violet-500 border-y border-r border-y-violet-500/20 border-r-violet-500/20 bg-violet-500/[0.045] p-3 sm:p-4">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div>
                                                <p className="text-sm font-semibold text-violet-700 dark:text-violet-300">Character-specific 3D appearance</p>
                                                <p className="text-xs text-muted-foreground">Edit face, hair, costume, armor, accessories, materials, and custom parts. This is a manual configuration workspace, not automatic image analysis.</p>
                                            </div>
                                            <Badge variant={character.appearanceConfig?.status === "approved" ? "default" : "outline"}>
                                                {String(character.appearanceConfig?.status ?? "not configured")}
                                            </Badge>
                                        </div>
                                        {Array.isArray(character.appearanceConfig?.referenceImages) && (
                                            <div className="mt-2 flex flex-wrap gap-2">
                                                {(character.appearanceConfig.referenceImages as Array<{url?: string; notes?: string}>).slice(0, 4).map((image, index) => image.url ? (
                                                    <a key={index} href={image.url} target="_blank" rel="noreferrer" className="text-xs text-primary underline">{image.notes || `Reference ${index + 1}`}</a>
                                                ) : null)}
                                            </div>
                                        )}
                                        <div className="mt-4 space-y-4">
                                            <div className="rounded-lg border p-3">
                                                <p className="border-b border-sky-500/30 pb-2 text-sm font-semibold text-sky-700 dark:text-sky-300">Model brightness · Lighting</p>
                                                <p className="mt-1 text-xs text-muted-foreground">Permanent setting saved with this character and applied in combat.</p>
                                                <div className="mt-3 flex items-center gap-3">
                                                    <input aria-label="Model brightness" type="range" min="0.5" max="4" step="0.05" value={Number(readAppearanceConfig(character.id).modelBrightness ?? 1)} onChange={(event) => updateAppearanceField(character.id, ["modelBrightness"], Number(event.target.value))} className="w-full accent-primary" />
                                                    <span className="w-12 text-right text-xs tabular-nums">{Number(readAppearanceConfig(character.id).modelBrightness ?? 1).toFixed(2)}×</span>
                                                </div>
                                            </div>
                                            <div>
                                                <p className="border-b border-violet-500/30 pb-2 text-sm font-semibold text-violet-700 dark:text-violet-300">Face and head · Facial features</p>
                                                <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Head shape</span><select value={String(readAppearanceConfig(character.id).face?.headShape ?? "oval")} onChange={(event) => updateAppearanceField(character.id, ["face", "headShape"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="oval">Oval</option><option value="round">Round</option><option value="square">Square</option><option value="long">Long</option><option value="heart">Heart</option><option value="angular">Angular</option><option value="custom">Custom</option></select></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Jaw shape</span><select value={String(readAppearanceConfig(character.id).face?.jawShape ?? "soft")} onChange={(event) => updateAppearanceField(character.id, ["face", "jawShape"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="soft">Soft</option><option value="narrow">Narrow</option><option value="square">Square</option><option value="wide">Wide</option><option value="angular">Angular</option><option value="custom">Custom</option></select></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Eye shape</span><select value={String(readAppearanceConfig(character.id).face?.eyeShape ?? "almond")} onChange={(event) => updateAppearanceField(character.id, ["face", "eyeShape"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="round">Round</option><option value="almond">Almond</option><option value="narrow">Narrow</option><option value="large">Large</option><option value="glowing">Glowing</option><option value="custom">Custom</option></select></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Eye color</span><input type="color" value={String(readAppearanceConfig(character.id).face?.eyeColor ?? "#4b6b8a")} onChange={(event) => updateAppearanceField(character.id, ["face", "eyeColor"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background p-1" /></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Skin / face color</span><input type="color" value={String(readAppearanceConfig(character.id).face?.skinColor ?? "#c58f70")} onChange={(event) => updateAppearanceField(character.id, ["face", "skinColor"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background p-1" /></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Facial hair</span><select value={String(readAppearanceConfig(character.id).face?.facialHair ?? "none")} onChange={(event) => updateAppearanceField(character.id, ["face", "facialHair"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="none">None</option><option value="stubble">Stubble</option><option value="mustache">Mustache</option><option value="goatee">Goatee</option><option value="short_beard">Short beard</option><option value="full_beard">Full beard</option><option value="custom">Custom</option></select></label>
                                                </div>
                                            </div>
                                            <div>
                                                <p className="border-b border-fuchsia-500/30 pb-2 text-sm font-semibold text-fuchsia-700 dark:text-fuchsia-300">Hair · Style and color</p>
                                                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Hair style</span><select value={String(readAppearanceConfig(character.id).hair?.style ?? "none")} onChange={(event) => updateAppearanceField(character.id, ["hair", "style"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="none">None</option><option value="bald">Bald</option><option value="short">Short</option><option value="medium">Medium</option><option value="long">Long</option><option value="ponytail">Ponytail</option><option value="spiky">Spiky</option><option value="curly">Curly</option><option value="mohawk">Mohawk</option><option value="braided">Braided</option><option value="tentacles">Tentacles</option><option value="custom">Custom</option></select></label>
                                                    <label className="space-y-1 text-xs"><span className="font-medium">Hair color</span><input type="color" value={String(readAppearanceConfig(character.id).hair?.color ?? "#808080")} onChange={(event) => updateAppearanceField(character.id, ["hair", "color"], event.target.value)} className="h-9 w-full rounded-md border border-input bg-background p-1" /></label>
                                                </div>
                                            </div>
                                            <div className="rounded-md border p-3">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div>
                                                        <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">3D parts · Geometry and effects</p>
                                                        <p className="text-xs text-muted-foreground">Add rig-attached geometry or real-time particle effects. Approved parts appear on the character in combat.</p>
                                                    </div>
                                                    <Button type="button" size="sm" variant="outline" onClick={() => addCustomPart(character.id)}>Add 3D part</Button>
                                                </div>
                                                <div className="mt-3 space-y-3">
                                                    {(Array.isArray(readAppearanceConfig(character.id).customParts) ? readAppearanceConfig(character.id).customParts : []).map((part: Record<string, any>, index: number) => (
                                                        <div key={String(part.id ?? index)} className="rounded-md bg-muted/30 p-3">
                                                            <div className="flex items-center justify-between gap-2">
                                                                <p className="text-xs font-semibold">Part {index + 1} · {String(part.id ?? "unnamed")}</p>
                                                                <Button type="button" size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => removeCustomPart(character.id, index)}>Remove</Button>
                                                            </div>
                                                            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                                                <label className="space-y-1 text-xs"><span className="font-medium">Shape / effect</span><select value={String(part.assetId ?? "armor_plate")} onChange={(event) => { const assetId = event.target.value; updateCustomPart(character.id, index, { assetId, geometry: assetId === "fire" || assetId === "electricity" || assetId === "chaos_magic" || assetId === "invisibility" ? "vfx" : "primitive", ...(assetId === "cape" ? { attachment: "chest", position: [0, 0, -0.18], scale: [1, 1, 1], capeTopWidth: 1, capeBottomWidth: 1.55, capeLength: 1, capeShoulderCoverage: 0.7, capeFoldIntensity: 1, curvature: 0.4, capeTopHorizontalCurvature: 0, capeTopVerticalCurvature: 0, capeCenterHorizontalCurvature: 0, capeCenterVerticalCurvature: 0, capeBottomHorizontalCurvature: 0, capeBottomVerticalCurvature: 0 } : {}), ...(assetId === "fire" ? { attachment: "chest", position: [0, 0, 0], scale: [1, 1, 1], effect: { kind: "fire", intensity: 1, emissionRate: 180 }, material: { ...(part.material ?? {}), color: "#ffb12e", secondaryColor: "#ff3b08" } } : {}), ...(assetId === "electricity" ? { attachment: "chest", position: [0, 0, 0], scale: [1, 1, 1], effect: { kind: "electricity", intensity: 1, emissionRate: 150 }, material: { ...(part.material ?? {}), color: "#8edcff", secondaryColor: "#287bff" } } : {}), ...(assetId === "chaos_magic" ? { attachment: "chest", position: [0, 0, 0], scale: [1, 1, 1], effect: { kind: "chaos_magic", intensity: 1, emissionRate: 190 }, material: { ...(part.material ?? {}), color: "#ff4b9a", secondaryColor: "#8d35ff" } } : {}), ...(assetId === "invisibility" ? { attachment: "chest", position: [0, 0, 0], scale: [1, 1, 1], effect: { kind: "invisibility", intensity: 1, emissionRate: 0 } } : {}) }); }} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="fire">Animated fire / flames</option><option value="electricity">Electricity / lightning arcs</option><option value="chaos_magic">Chaos magic / arcane energy</option><option value="invisibility">Pulsing invisibility / ghost phase</option><option value="cape">Cape / cloth mantle</option><option value="armor_plate">Curved armor plate</option><option value="chest_plate">Chest plate</option><option value="shoulder_armor">Shoulder armor</option><option value="helmet">Helmet dome</option><option value="mask">Face mask</option><option value="gauntlet">Gauntlet</option><option value="boot">Boot shell</option><option value="shield">Shield</option><option value="box">Box</option><option value="sphere">Sphere</option><option value="rounded_detail">Rounded detail</option><option value="capsule">Capsule</option><option value="cylinder">Cylinder</option><option value="cone">Cone</option><option value="torus">Torus</option></select></label>
                                                                <label className="space-y-1 text-xs"><span className="font-medium">Attach to</span><select value={String(part.attachment ?? "chest")} onChange={(event) => { const attachment = event.target.value; updateCustomPart(character.id, index, { attachment, ...(part.assetId === "cape" && attachment === "chest" ? { position: [0, 0, -0.18] } : {}) }); }} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="head">Head</option><option value="neck">Neck</option><option value="chest">Chest</option><option value="spine">Spine</option><option value="left_shoulder">Left shoulder</option><option value="right_shoulder">Right shoulder</option><option value="left_upper_arm">Left upper arm</option><option value="right_upper_arm">Right upper arm</option><option value="left_forearm">Left forearm</option><option value="right_forearm">Right forearm</option><option value="left_hand">Left hand</option><option value="right_hand">Right hand</option><option value="waist">Waist</option><option value="left_thigh">Left thigh</option><option value="right_thigh">Right thigh</option><option value="left_foot">Left foot</option><option value="right_foot">Right foot</option></select></label>
                                                                <label className="space-y-1 text-xs"><span className="font-medium">Part color</span><input type="color" value={String(part.material?.color ?? "#596579")} onChange={(event) => updateCustomPart(character.id, index, { material: { ...(part.material ?? {}), color: event.target.value } })} className="h-9 w-full rounded-md border border-input bg-background p-1" /></label>
                                                                <label className="space-y-1 text-xs"><span className="font-medium">Surface texture</span><select value={String(part.material?.textureId ?? "solid")} onChange={(event) => updateCustomPart(character.id, index, { material: { ...(part.material ?? {}), textureId: event.target.value } })} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="solid">Solid color</option><option value="fabric">Woven fabric</option><option value="leather">Leather</option><option value="rubber">Rubber</option><option value="metal">Metal</option><option value="brushed_metal">Brushed metal</option><option value="carbon_fiber">Carbon fiber</option><option value="scale">Scales</option><option value="chainmail">Chainmail</option><option value="stone">Stone</option><option value="marble">Marble</option><option value="wood">Wood grain</option><option value="camo">Camouflage</option><option value="hex">Hex pattern</option><option value="stripes">Stripes</option><option value="stars">Stars</option><option value="damask">Ornamental</option><option value="energy">Energy pattern</option><option value="circuit">Circuit pattern</option></select></label>
                                                                <label className="flex items-center gap-2 pt-5 text-xs"><input type="checkbox" checked={part.visible !== false} onChange={(event) => updateCustomPart(character.id, index, { visible: event.target.checked })} /> Visible in combat</label>
                                                            </div>
                                                            {(part.assetId === "fire" || part.assetId === "electricity" || part.assetId === "chaos_magic") && (
                                                                <div className="mt-3 flex flex-wrap items-center gap-4 rounded-md border p-3">
                                                                    <label className="flex items-center gap-2 text-xs"><span className="font-medium">{part.assetId === "fire" ? "Inner flame" : part.assetId === "chaos_magic" ? "Magic core" : "Core color"}</span><input type="color" value={String(part.material?.color ?? (part.assetId === "fire" ? "#ffb12e" : part.assetId === "chaos_magic" ? "#ff4b9a" : "#8edcff"))} onChange={(event) => updateCustomPart(character.id, index, { material: { ...(part.material ?? {}), color: event.target.value } })} className="h-8 w-12 rounded border bg-background p-1" /></label>
                                                                    <label className="flex items-center gap-2 text-xs"><span className="font-medium">{part.assetId === "fire" ? "Outer flame" : part.assetId === "chaos_magic" ? "Magic aura" : "Arc color"}</span><input type="color" value={String(part.material?.secondaryColor ?? (part.assetId === "fire" ? "#ff3b08" : part.assetId === "chaos_magic" ? "#8d35ff" : "#287bff"))} onChange={(event) => updateCustomPart(character.id, index, { material: { ...(part.material ?? {}), secondaryColor: event.target.value } })} className="h-8 w-12 rounded border bg-background p-1" /></label>
                                                                </div>
                                                            )}
                                                            {part.assetId === "cape" && (
                                                                <div className="mt-3 grid gap-3 rounded-md border p-3 sm:grid-cols-2">
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Top width / shoulder fit: {Number(part.capeTopWidth ?? 1).toFixed(2)}×</span><input type="range" min="0.45" max="2.2" step="0.05" value={Number(part.capeTopWidth ?? 1)} onChange={(event) => updateCustomPart(character.id, index, { capeTopWidth: Number(event.target.value) })} className="w-full accent-primary" /><span className="text-muted-foreground">Starts fitted to the character's shoulder-bone width; adjust the multiplier here</span></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Bottom width: {Number(part.capeBottomWidth ?? 1.55).toFixed(2)}×</span><input type="range" min="0.55" max="2.8" step="0.05" value={Number(part.capeBottomWidth ?? 1.55)} onChange={(event) => updateCustomPart(character.id, index, { capeBottomWidth: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Cape length: {Number(part.capeLength ?? 1).toFixed(2)}×</span><input type="range" min="0.65" max="2" step="0.05" value={Number(part.capeLength ?? 1)} onChange={(event) => updateCustomPart(character.id, index, { capeLength: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Shoulder coverage: {Math.round(Number(part.capeShoulderCoverage ?? 0.7) * 100)}%</span><input type="range" min="0" max="1" step="0.05" value={Number(part.capeShoulderCoverage ?? 0.7)} onChange={(event) => updateCustomPart(character.id, index, { capeShoulderCoverage: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Cloth folds: {Number(part.capeFoldIntensity ?? 1).toFixed(2)}×</span><input type="range" min="0" max="2" step="0.05" value={Number(part.capeFoldIntensity ?? 1)} onChange={(event) => updateCustomPart(character.id, index, { capeFoldIntensity: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">Drape / curvature: {Number(part.curvature ?? 0.4).toFixed(2)}</span><input type="range" min="0" max="1" step="0.05" value={Number(part.curvature ?? 0.4)} onChange={(event) => updateCustomPart(character.id, index, { curvature: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                    <div className="sm:col-span-2 rounded-md border p-3 space-y-3">
                                                                        <p className="text-xs font-semibold">Regional curvature · independent horizontal and vertical shaping</p>
                                                                        {(["Top", "Center", "Bottom"] as const).map((region) => {
                                                                            const key = region.toLowerCase();
                                                                            const horizontalKey = `cape${region}HorizontalCurvature`;
                                                                            const verticalKey = `cape${region}VerticalCurvature`;
                                                                            return <div key={region} className="grid grid-cols-2 gap-3">
                                                                                <p className="col-span-2 text-xs font-semibold">{region}</p>
                                                                                <label className="space-y-1 text-xs"><span className="font-medium">Horizontal: {Number(part[horizontalKey] ?? 0).toFixed(2)}</span><input type="range" min="-1" max="1" step="0.05" value={Number(part[horizontalKey] ?? 0)} onChange={(event) => updateCustomPart(character.id, index, { [horizontalKey]: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                                <label className="space-y-1 text-xs"><span className="font-medium">Vertical: {Number(part[verticalKey] ?? 0).toFixed(2)}</span><input type="range" min="-1" max="1" step="0.05" value={Number(part[verticalKey] ?? 0)} onChange={(event) => updateCustomPart(character.id, index, { [verticalKey]: Number(event.target.value) })} className="w-full accent-primary" /></label>
                                                                            </div>;
                                                                        })}
                                                                        <p className="text-[11px] text-muted-foreground">Horizontal bends the cape across its width; vertical bends it along its length. Each control affects only its top, center, or bottom region.</p>
                                                                    </div>
                                                                    <div className="sm:col-span-2 border-t pt-3">
                                                                        <p className="mb-2 text-xs font-semibold">Precise cape placement · local transform</p>
                                                                        <div className="grid grid-cols-3 gap-2">
                                                                            {(["X", "Y", "Z"] as const).map((axis, axisIndex) => <label key={`pos-${axis}`} className="space-y-1 text-xs"><span className="font-medium">Position {axis}: {Number(part.position?.[axisIndex] ?? (axisIndex === 2 ? -0.18 : 0)).toFixed(2)}</span><input type="range" min="-1.5" max="1.5" step="0.01" value={Number(part.position?.[axisIndex] ?? (axisIndex === 2 ? -0.18 : 0))} onChange={(event) => { const position = [...(part.position ?? [0, 0, -0.18])] as [number, number, number]; position[axisIndex] = Number(event.target.value); updateCustomPart(character.id, index, { position }); }} className="w-full accent-primary" /></label>)}
                                                                            {(["X", "Y", "Z"] as const).map((axis, axisIndex) => <label key={`rot-${axis}`} className="space-y-1 text-xs"><span className="font-medium">Rotation {axis}: {Math.round(Number(part.rotation?.[axisIndex] ?? 0) * 57.2958)}°</span><input type="range" min="-3.14" max="3.14" step="0.01" value={Number(part.rotation?.[axisIndex] ?? 0)} onChange={(event) => { const rotation = [...(part.rotation ?? [0, 0, 0])] as [number, number, number]; rotation[axisIndex] = Number(event.target.value); updateCustomPart(character.id, index, { rotation }); }} className="w-full accent-primary" /></label>)}
                                                                            {(["Width", "Height", "Depth"] as const).map((axis, axisIndex) => <label key={`scale-${axis}`} className="space-y-1 text-xs"><span className="font-medium">Overall {axis.toLowerCase()}: {Number(part.scale?.[axisIndex] ?? 1).toFixed(2)}×</span><input type="range" min="0.25" max="2.5" step="0.01" value={Number(part.scale?.[axisIndex] ?? 1)} onChange={(event) => { const scale = [...(part.scale ?? [1, 1, 1])] as [number, number, number]; scale[axisIndex] = Number(event.target.value); updateCustomPart(character.id, index, { scale }); }} className="w-full accent-primary" /></label>)}
                                                                        </div>
                                                                        <p className="mt-2 text-[11px] text-muted-foreground">Use position to move the cape onto the back, rotation to align it to the model, and independent width/height/depth to avoid clipping through the torso.</p>
                                                                    </div>
                                                                </div>
                                                            )}
                                                            {part.assetId === "invisibility" && (
                                                                <div className="mt-3 rounded-md border p-3">
                                                                    <label className="block space-y-2 text-xs">
                                                                        <span className="font-semibold">Minimum opacity: {Math.round(Number(part.effect?.minOpacity ?? 0.2) * 100)}% <span className="font-normal text-muted-foreground">→ 100% visible</span></span>
                                                                        <input type="range" min="0" max="0.8" step="0.05" value={Number(part.effect?.minOpacity ?? 0.2)} onChange={(event) => updateCustomPart(character.id, index, { effect: { ...(part.effect ?? { kind: "invisibility" }), kind: "invisibility", minOpacity: Number(event.target.value) } })} className="w-full accent-primary" />
                                                                        <span className="text-muted-foreground">Controls how transparent the character becomes at the invisible point of each pulse</span>
                                                                    </label>
                                                                    <label className="mt-3 block space-y-2 text-xs">
                                                                        <span className="font-semibold">Pulse speed: {Number(part.effect?.pulseSpeed ?? 1.15).toFixed(1)} cycles/sec</span>
                                                                        <input type="range" min="0.1" max="4" step="0.1" value={Number(part.effect?.pulseSpeed ?? 1.15)} onChange={(event) => updateCustomPart(character.id, index, { effect: { ...(part.effect ?? { kind: "invisibility" }), kind: "invisibility", pulseSpeed: Number(event.target.value) } })} className="w-full accent-primary" />
                                                                        <span className="text-muted-foreground">Lower is slower; higher is faster</span>
                                                                    </label>
                                                                </div>
                                                            )}
                                                            {(part.assetId === "fire" || part.assetId === "electricity" || part.assetId === "chaos_magic") && (
                                                                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">{part.assetId === "fire" ? "Flame" : part.assetId === "chaos_magic" ? "Magic" : "Arc"} intensity: {Number(part.effect?.intensity ?? 1).toFixed(1)}×</span><input type="range" min="0.2" max="2.5" step="0.1" value={Number(part.effect?.intensity ?? 1)} onChange={(event) => updateCustomPart(character.id, index, { effect: { ...(part.effect ?? { kind: part.assetId }), kind: part.assetId, intensity: Number(event.target.value) } })} className="w-full accent-primary" /><span className="text-muted-foreground">Controls effect strength and particle size</span></label>
                                                                    <label className="space-y-1 text-xs"><span className="font-semibold">{part.assetId === "fire" ? "Flame" : part.assetId === "chaos_magic" ? "Magic" : "Arc"} density: {Math.round(Number(part.effect?.emissionRate ?? (part.assetId === "fire" ? 180 : part.assetId === "chaos_magic" ? 190 : 150)))} particles/sec</span><input type="range" min="20" max="500" step="10" value={Number(part.effect?.emissionRate ?? (part.assetId === "fire" ? 180 : part.assetId === "chaos_magic" ? 190 : 150))} onChange={(event) => updateCustomPart(character.id, index, { effect: { ...(part.effect ?? { kind: part.assetId }), kind: part.assetId, emissionRate: Number(event.target.value) } })} className="w-full accent-primary" /><span className="text-muted-foreground">Controls how many effect particles are emitted</span></label>
                                                                </div>
                                                            )}
                                                            {part.assetId === "cape" && (
                                                                 <div className="mt-3">
                                                                     <label className="space-y-1 text-xs"><span className="font-semibold">Cape curvature: {Math.round(Number(part.curvature ?? 0.4) * 100)}%</span><input type="range" min="0" max="1" step="0.05" value={Number(part.curvature ?? 0.4)} onChange={(event) => updateCustomPart(character.id, index, { curvature: Number(event.target.value) })} className="w-full accent-primary" /><span className="text-muted-foreground">Flat to dramatic billow</span></label>
                                                                 </div>
                                                             )}
                                                             <div className="mt-3">
                                                                <p className="text-xs font-semibold">Position relative to attachment</p>
                                                                <div className="mt-2 grid grid-cols-3 gap-3">
                                                                    {(["x", "y", "z"] as const).map((axis, axisIndex) => (
                                                                        <label key={axis} className="space-y-1 text-xs"><span className="font-medium">Position {axis.toUpperCase()}: {Number(part.position?.[axisIndex] ?? 0).toFixed(2)}</span><input type="range" min="-1.5" max="1.5" step="0.05" value={Number(part.position?.[axisIndex] ?? 0)} onChange={(event) => { const position = Array.isArray(part.position) ? [...part.position] : [0, 0, 0]; position[axisIndex] = Number(event.target.value); updateCustomPart(character.id, index, { position }); }} className="w-full accent-primary" /></label>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                            <div className="mt-3">
                                                                <p className="text-xs font-semibold">Size</p>
                                                                <div className="mt-2 grid grid-cols-3 gap-3">
                                                                    {(["x", "y", "z"] as const).map((axis, axisIndex) => (
                                                                        <label key={axis} className="space-y-1 text-xs"><span className="font-medium">Size {axis.toUpperCase()}: {Number(part.scale?.[axisIndex] ?? 1).toFixed(2)}</span><input type="range" min="0.1" max="3" step="0.05" value={Number(part.scale?.[axisIndex] ?? 1)} onChange={(event) => { const scale = Array.isArray(part.scale) ? [...part.scale] : [1, 1, 1]; scale[axisIndex] = Number(event.target.value); updateCustomPart(character.id, index, { scale }); }} className="w-full accent-primary" /></label>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                            <div className="mt-3">
                                                                <p className="text-xs font-semibold">Rotation (degrees)</p>
                                                                <div className="mt-2 grid grid-cols-3 gap-3">
                                                                    {(["x", "y", "z"] as const).map((axis, axisIndex) => (
                                                                        <label key={axis} className="space-y-1 text-xs"><span className="font-medium">Rotate {axis.toUpperCase()}: {Math.round(Number(part.rotation?.[axisIndex] ?? 0) * 180 / Math.PI)}°</span><input type="range" min="-180" max="180" step="5" value={Math.round(Number(part.rotation?.[axisIndex] ?? 0) * 180 / Math.PI)} onChange={(event) => { const rotation = Array.isArray(part.rotation) ? [...part.rotation] : [0, 0, 0]; rotation[axisIndex] = Number(event.target.value) * Math.PI / 180; updateCustomPart(character.id, index, { rotation }); }} className="w-full accent-primary" /></label>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    ))}
                                                    {(!Array.isArray(readAppearanceConfig(character.id).customParts) || readAppearanceConfig(character.id).customParts.length === 0) && (
                                                        <p className="text-xs text-muted-foreground">No custom 3D parts yet. Add geometry or an animated effect attached to the character rig.</p>
                                                    )}
                                                </div>
                                            </div>
                                            <details className="rounded-md border p-3">
                                                <summary className="cursor-pointer text-sm font-semibold text-slate-700 dark:text-slate-200">Advanced configuration · Raw JSON</summary>
                                                <p className="mb-2 mt-2 text-xs text-muted-foreground">Use this for costume pieces, armor, accessories, reference images, materials, and custom geometry not yet covered by the visual controls.</p>
                                                <textarea
                                                    value={appearanceJson[character.id] ?? ""}
                                                    onChange={(event) => setAppearanceJson((current) => ({ ...current, [character.id]: event.target.value.slice(0, 50000) }))}
                                                    rows={12}
                                                    spellCheck={false}
                                                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                                                />
                                            </details>
                                        </div>
                                        <p className="mt-1 text-xs text-muted-foreground">Only configurations marked approved and not needing review are applied by the 3D renderer. Save all changes to keep an appearance draft; approve only after checking the result.</p>
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            
                                            <Button size="sm" onClick={() => saveCharacterAppearance(character, "approve")} disabled={saving !== null}>Approve 3D appearance</Button>
                                            <Button size="sm" variant="destructive" onClick={() => saveCharacterAppearance(character, "reject")} disabled={saving !== null}>Reject appearance</Button>
                                        </div>
                                    </div>


</div>
</details>
<details className="mt-4 overflow-hidden rounded-xl border bg-background/60">
<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Equipment actions per power<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Choose the exact equipped object and action each power activates.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground" /></summary>
<div className="space-y-4 border-t p-3 sm:p-4">
{character.powers?.length ? character.powers.map((power) => {
 const configured = (powerActionDrafts[character.id] ?? []).find((item) => item.powerId === power.id) ?? { powerId: power.id, equipmentObjectId: null, action: "none" as const };
 return <div key={power.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
 <div className="min-w-0"><p className="text-sm font-semibold">{power.name}</p><p className="text-xs text-muted-foreground">Power ID: {power.id}</p></div>
 <label className="space-y-1 text-xs"><span className="font-medium">Equipment object</span><select value={configured.equipmentObjectId ?? ""} onChange={(event) => updatePowerAction(character.id, power.id, { equipmentObjectId: event.target.value || null, action: event.target.value ? (configured.action === "none" ? "melee" : configured.action) : "none" })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="">Character power only</option>{(equipmentDrafts[character.id] ?? character.equipment ?? []).map((item) => <option key={item.objectId} value={item.objectId}>{libraryObjects.find((object) => object.id === item.objectId)?.name ?? item.objectId}</option>)}</select></label>
 <label className="space-y-1 text-xs"><span className="font-medium">Equipment action</span><select value={configured.action} onChange={(event) => { const action = event.target.value as EquipmentPowerAction["action"]; updatePowerAction(character.id, power.id, { action, ...(action === "none" ? { equipmentObjectId: null } : {}) }); }} disabled={!configured.equipmentObjectId} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="none">No equipment action</option><option value="throw">Throw</option><option value="throw-return">Throw + Return</option><option value="ricochet">Ricochet</option><option value="block">Block / Guard</option><option value="melee">Melee strike</option><option value="energy-projection">Energy projection</option><option value="return">Recall / Return</option><option value="passive">Passive effect</option></select></label>
 </div>;
}) : <p className="text-sm text-muted-foreground">No linked powers were found for this character.</p>}
<div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => savePowerActions(character)} disabled={saving !== null || !character.powers?.length}>Save power actions</Button><span className="text-xs text-muted-foreground">Mappings use stable Object Library IDs.</span></div>
</div></details>
<details className="mt-4 overflow-hidden rounded-xl border bg-background/60">
<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Appearance profile<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Reference anatomy, review notes and approval status.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform [&_details[open]_&]:rotate-180" /></summary>
<div className="border-t p-3 sm:p-4">
                                    {character.appearanceProfile && (
                                        <div className="mt-4 rounded-xl border-l-4 border-l-amber-500 border-y border-r border-y-amber-500/20 border-r-amber-500/20 bg-amber-500/[0.045] p-3 text-sm">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <p className="font-semibold text-amber-700 dark:text-amber-300">Appearance profile · Reference data</p>
                                                <Badge variant={character.appearanceProfile.status === "approved" ? "default" : "outline"}>
                                                    {character.appearanceProfile.status}{character.appearanceProfile.needsReview ? " · review needed" : ""}
                                                </Badge>
                                            </div>
                                            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                                                {PROFILE_TRAIT_FIELDS.map(({ key, label }) => {
                                                    const value = character.appearanceProfile?.[key as keyof NonNullable<RigCharacter["appearanceProfile"]>];
                                                    return (
                                                        <div key={key} className="rounded-md border bg-background px-3 py-2">
                                                            <p className="text-[11px] text-muted-foreground">{label}</p>
                                                            <p className="text-sm font-medium capitalize">{String(value ?? "Not provided").replaceAll("_", " ")}</p>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                Confidence: {character.appearanceProfile.confidence}% · Source: {character.appearanceProfile.source}
                                            </p>
                                            {character.appearanceProfile.specialFeatures.length > 0 && (
                                                <p className="mt-1 text-xs">Features: {character.appearanceProfile.specialFeatures.join(", ")}</p>
                                            )}
                                            <label className="mt-3 block space-y-1 text-xs">
                                                <span className="font-medium">Admin review notes</span>
                                                <textarea
                                                    value={reviewNotes[character.id] ?? ""}
                                                    onChange={(event) => setReviewNotes((current) => ({ ...current, [character.id]: event.target.value.slice(0, 1000) }))}
                                                    maxLength={1000}
                                                    rows={2}
                                                    placeholder="Record corrections or evidence to revisit…"
                                                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                                />
                                            </label>
                                            <div className="mt-2 flex flex-wrap gap-2">
                                                
                                                <Button size="sm" onClick={() => updateAppearanceProfile(character, "approve")} disabled={saving !== null || character.appearanceProfile.status === "approved"}>Approve profile</Button>
                                                <Button size="sm" variant="destructive" onClick={() => updateAppearanceProfile(character, "reject")} disabled={saving !== null || character.appearanceProfile.status === "rejected"}>Reject profile</Button>
                                            </div>
                                            {character.appearanceProfile.anatomyNotes && (
                                                <p className="mt-1 text-xs text-muted-foreground">{character.appearanceProfile.anatomyNotes}</p>
                                            )}
                                        </div>
                                    )}


</div>
</details>
<details className="mt-4 overflow-hidden rounded-xl border bg-background/60">
<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Generic rig and proportions<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Base rig, body scale, floor offset and individual body controls.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform [&_details[open]_&]:rotate-180" /></summary>
<div className="border-t p-3 sm:p-4">
                                    {character.appearanceProfile && !hasCustomModel && (
                                        <div className="mt-4 rounded-xl border-l-4 border-l-emerald-500 border-y border-r border-y-emerald-500/20 border-r-emerald-500/20 bg-emerald-500/[0.045] p-3 sm:p-4">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div>
                                                    <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">Suggested rig proportions · Profile-based</p>
                                                    <p className="text-xs text-muted-foreground">
                                                        Estimates from the appearance profile. These are starting points, not measured anatomy.
                                                    </p>
                                                </div>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={!suggested || saving !== null}
                                                    onClick={() => {
                                                        if (!suggested) return;
                                                        setDrafts((current) => ({
                                                            ...current,
                                                            [character.id]: {
                                                                ...(current[character.id] ?? {
                                                                    bodyType: inferredBodyType(character.gender),
                                                                    bodySize: "normal",
                                                                    proportions: { ...DEFAULT_PROPORTIONS },
                                                                    floorOffset: 0,
                                                                }),
                                                                proportions: { ...suggested },
                                                            },
                                                        }));
                                                        setSaved((current) => ({ ...current, [character.id]: "" }));
                                                        setErrors((current) => ({ ...current, [character.id]: "" }));
                                                    }}
                                                >
                                                    Use suggested values
                                                </Button>
                                            </div>
                                            {suggested ? (
                                                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                                                    {PROPORTION_CONTROLS.map(({ key, label }) => (
                                                        <div key={key} className="rounded-md border bg-background px-2 py-2">
                                                            <p className="text-[11px] text-muted-foreground">{label}</p>
                                                            <p className="text-sm font-medium tabular-nums">{Math.round(suggested[key] * 100)}%</p>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <p className="mt-2 text-xs text-muted-foreground">
                                                    This anatomy type ({character.appearanceProfile.anatomyType}) is not supported by the human/humanoid base-rig suggestion rules. No values were generated.
                                                </p>
                                            )}
                                            <p className="mt-2 text-xs text-muted-foreground">
                                                Applying suggestions only updates the unsaved sliders below. Select “Save all changes” to persist them.
                                            </p>
                                        </div>
                                    )}

                                    <>
                                            <div className="mt-4 rounded-xl border-l-4 border-l-indigo-500 border-y border-r border-y-indigo-500/20 border-r-indigo-500/20 bg-indigo-500/[0.045] p-3 text-xs text-muted-foreground">
                                                These controls also work with custom GLB models when their skeleton exposes matching body-bone names. Stature and overall width affect the whole model; individual sliders affect matching bones only.
                                            </div>
                                            <div className="mt-4 grid gap-3 sm:grid-cols-2">
                                                <label className="space-y-1.5 text-sm">
                                                    <span className="font-medium">Base rig</span>
                                                    <select
                                                        value={hasCustomModel ? "custom" : draft.bodyType}
                                                        onChange={(event) => updateDraft(character.id, "bodyType", event.target.value)}
                                                        disabled={hasCustomModel}
                                                        className="h-9 w-full rounded-lg border border-input bg-background px-3 disabled:cursor-not-allowed disabled:opacity-70"
                                                    >
                                                        {hasCustomModel ? (
                                                            <option value="custom">Custom</option>
                                                        ) : (
                                                            <>
                                                                <option value="">Select manually</option>
                                                                <option value="male">Male</option>
                                                                <option value="female">Female</option>
                                                            </>
                                                        )}
                                                    </select>
                                                </label>
                                                <label className="space-y-1.5 text-sm">
                                                    <span className="font-medium">Body size</span>
                                                    <select
                                                        value={draft.bodySize}
                                                        onChange={(event) => updateDraft(character.id, "bodySize", event.target.value)}
                                                        className="h-9 w-full rounded-lg border border-input bg-background px-3"
                                                    >
                                                        <option value="tiny">Tiny</option>
                                                        <option value="small">Small</option>
                                                        <option value="normal">Normal</option>
                                                        <option value="large">Large</option>
                                                    </select>
                                                </label>
                                            </div>
                                            <div className="mt-4 rounded-md border border-primary/20 bg-primary/5 p-3">
                                                <label className="block space-y-2 text-sm">
                                                    <span className="flex items-center justify-between gap-3"><span className="font-semibold">Character height above / below floor</span><span className="tabular-nums text-muted-foreground">{draft.floorOffset.toFixed(2)}</span></span>
                                                    <input type="range" min="-1" max="1" step="0.01" value={draft.floorOffset} onChange={(event) => { const floorOffset = Number(event.target.value); setDrafts((current) => ({ ...current, [character.id]: { ...current[character.id], floorOffset } })); setSaved((current) => ({ ...current, [character.id]: "" })); }} className="w-full accent-primary" />
                                                    <span className="text-xs text-muted-foreground">Move the model vertically relative to the preview floor. Negative lowers it; positive raises it. Use “Save all changes” to keep the adjustment.</span>
                                                </label>
                                            </div>
                                            <div className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                                                {PROPORTION_CONTROLS.map(({ key, label }) => key === "stature" ? (() => {
                                                    const heightCm = BASELINE_HEIGHT_CM * draft.proportions.stature;
                                                    const referenceHeight = comicReferenceHeight(character.name);
                                                    return <div key={key} className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm sm:col-span-2">
                                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                                            <div>
                                                                <p className="font-semibold text-indigo-700 dark:text-indigo-300">Actual character height · Scale</p>
                                                                <p className="text-xs text-muted-foreground">Normalized from a 170 cm base model; adjusts the whole character proportionally.</p>
                                                            </div>
                                                            <div className="text-right">
                                                                <p className="text-lg font-bold tabular-nums">{heightCm.toFixed(1)} cm</p>
                                                                <p className="text-xs text-muted-foreground">{heightLabel(heightCm)}</p>
                                                            </div>
                                                        </div>
                                                        <input aria-label="Character height in centimeters" type="range" min="120" max="300" step="0.1" value={Math.min(300, Math.max(120, heightCm))} onChange={(event) => updateProportion(character.id, "stature", Number(event.target.value) / BASELINE_HEIGHT_CM)} className="w-full accent-primary" />
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <label className="flex items-center gap-2 text-xs font-medium">
                                                                Height (cm)
                                                                <input aria-label="Exact character height in centimeters" type="number" min="120" max="300" step="0.1" defaultValue={heightCm.toFixed(1)} key={heightCm.toFixed(1)} onBlur={(event) => {
                                                                    const value = Number(event.currentTarget.value);
                                                                    if (Number.isFinite(value) && value >= 120 && value <= 300) updateProportion(character.id, "stature", value / BASELINE_HEIGHT_CM);
                                                                    else event.currentTarget.value = heightCm.toFixed(1);
                                                                }} className="h-9 w-28 rounded-md border border-input bg-background px-2 text-sm tabular-nums" />
                                                            </label>
                                                            {referenceHeight !== null && <Button type="button" size="sm" variant="outline" onClick={() => updateProportion(character.id, "stature", referenceHeight / BASELINE_HEIGHT_CM)}>Use comic reference: {referenceHeight} cm ({heightLabel(referenceHeight)})</Button>}
                                                        </div>
                                                        <p className="text-[11px] text-muted-foreground">Reference heights are approximate Earth-616 comic values, not movie-actor heights. You can override them for another continuity or version.</p>
                                                    </div>;
                                                })() : <label key={key} className="space-y-1.5 text-sm">
                                                    <span className="flex items-center justify-between gap-3">
                                                        <span className="font-medium">{label}</span>
                                                        <span className="tabular-nums text-muted-foreground">{Math.round(draft.proportions[key] * 100)}%</span>
                                                    </span>
                                                    <input
                                                        type="range"
                                                        min="0.65"
                                                        max={["neckWidth", "overallBodyWidth", "upperArmWidth", "forearmWidth", "thighWidth", "lowerLegWidth"].includes(key) ? "2.25" : "1.5"}
                                                        step="0.05"
                                                        value={draft.proportions[key]}
                                                        onChange={(event) => updateProportion(character.id, key, Number(event.target.value))}
                                                        className="w-full accent-primary"
                                                    />
                                                </label>)}
                                            </div>
                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                <Button size="sm" variant="outline" onClick={() => reset(character)} disabled={saving !== null}>
                                                    Reset to automatic
                                                </Button>
                                                {saved[character.id] && <span className="text-xs text-emerald-600">{saved[character.id]}</span>}
                                                {errors[character.id] && <span className="text-xs text-destructive">{errors[character.id]}</span>}
                                            </div>
                                        </>

</div>
</details>
                                        <div className="sticky bottom-0 z-20 -mx-3 mt-5 flex flex-wrap items-center justify-between gap-3 border-t bg-card/95 px-3 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur sm:-mx-4 sm:px-4">
                                            <div className="min-w-0 text-xs">
                                                {saved[character.id] === "All changes saved" && <span className="font-medium text-emerald-600">All changes saved</span>}
                                                {errors[character.id] && <span role="alert" className="font-medium text-destructive">{errors[character.id]}</span>}
                                                {!saved[character.id] && !errors[character.id] && <span className="text-muted-foreground">Save rig, equipment and appearance changes together.</span>}
                                            </div>
                                            <Button type="button" onClick={() => saveAllCharacter(character)} disabled={saving !== null} className="min-w-40">
                                                {saving === character.id ? <><LoaderCircle className="size-4 animate-spin" /> Saving all…</> : <><Check className="size-4" /> Save all changes</>}
                                            </Button>
                                        </div>
                                    </div>
                                </details>
                            );
                        })}
                        {characters.length === 0 && (
                            <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                                No characters found. Try a different search.
                            </p>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground">Showing up to 100 matching characters. Search by name to narrow the list.</p>
                </CardContent>
            </Card>
            {previewCharacter && (
                <div className="fixed inset-0 z-[100] flex items-stretch justify-stretch overflow-hidden overscroll-none bg-black" style={{ overscrollBehavior: "none", touchAction: "none" }} role="dialog" aria-modal="true" aria-label={`3D preview for ${previewCharacter.name}`}>
                    <div className="flex h-[100dvh] w-full max-w-none flex-col overflow-hidden bg-background">
                        <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
                            <div className="min-w-0"><p className="font-semibold">Live 3D preview</p><p className="text-xs text-muted-foreground">{previewCharacter.name} · Unsaved editor changes</p></div>
                            <div className="flex items-center gap-2">
                                <span className="mr-1 hidden text-xs text-muted-foreground sm:inline">3D part:</span>
                                <select aria-label="Select 3D part to edit" value={previewCustomPartId} onChange={(event) => { const id = event.target.value; setPreviewCustomPartId(id); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_PART", id }, HEROES_3D_COMBAT_ORIGIN); }} disabled={readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "").length === 0} className="h-9 max-w-44 rounded-md border border-input bg-background px-2 text-xs">
                                    <option value="">Select part…</option>
                                    {readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "").map((part) => <option key={part.id} value={part.id}>{part.label}</option>)}
                                </select>
                                <span className="mr-1 hidden text-xs text-muted-foreground sm:inline">Equipment:</span>
                                                <select aria-label="Select equipment to edit" value={previewEquipmentIndex} onChange={(event) => { const index = Number(event.target.value); setPreviewEquipmentIndex(index); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_EQUIPMENT", index }, HEROES_3D_COMBAT_ORIGIN); }} className="h-9 max-w-40 rounded-md border border-input bg-background px-2 text-xs">
                                    {(equipmentDrafts[previewCharacter.id] ?? previewCharacter.equipment ?? []).map((item, index) => <option key={item.objectId} value={index}>{libraryObjects.find((object) => object.id === item.objectId)?.name ?? item.objectId}</option>)}
                                </select>
                                <Button type="button" size="sm" variant={previewTransformMode === "position" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("position"); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: "position" }, HEROES_3D_COMBAT_ORIGIN); }}>↔ Move</Button>
                                <Button type="button" size="sm" variant={previewTransformMode === "rotation" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("rotation"); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: "rotation" }, HEROES_3D_COMBAT_ORIGIN); }}>⟳ Rotate</Button>
                                <Button type="button" size="sm" variant={previewTransformMode === "scale" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("scale"); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: "scale" }, HEROES_3D_COMBAT_ORIGIN); }}>⤢ Scale</Button>
                                <Button type="button" variant="outline" size="sm" onClick={() => { setPreviewCharacterId(null); setPreviewFrameReady(false); }}>Close preview</Button>
                            </div>
                        </div>
                        {HEROES_3D_COMBAT_URL ? (
                            <div className="relative min-h-0 w-full flex-1 overflow-hidden bg-[#090f1b]">
                                <iframe id="character-appearance-preview-frame" title={`3D character preview: ${previewCharacter.name}`} src={`${HEROES_3D_COMBAT_URL}/?appearancePreview=1`} className="absolute inset-0 h-full w-full bg-[#090f1b]" style={{ overscrollBehavior: "none", touchAction: "none" }} allow="fullscreen" />
                                <PreviewPartInspector
                                    part={selectedPreviewPart}
                                    parts={readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "")}
                                    selectedId={previewCustomPartId}
                                    onSelect={setPreviewCustomPartId}
                                    onAdd={() => addCustomPart(previewCharacter.id)}
                                    onRemove={() => {
                                        const remaining = previewAppearanceParts.filter((part) => part.id !== previewCustomPartId);
                                        removeCustomPart(previewCharacter.id, selectedPreviewPartIndex);
                                        setPreviewCustomPartId(remaining[0]?.id ?? "");
                                    }}
                                    onUpdate={(patch) => updateCustomPart(previewCharacter.id, selectedPreviewPartIndex, patch)}
                                />
                            </div>
                        ) : (
                            <div className="flex min-h-0 flex-1 items-center justify-center bg-[#090f1b] px-6 text-center text-sm text-white">
                                Configure NEXT_PUBLIC_HEROES_3D_COMBAT_URL in the Hall of Heroes deployment to enable the live 3D preview.
                            </div>
                        )}
                    </div>
                </div>
            )}
        </main>
    );
}
