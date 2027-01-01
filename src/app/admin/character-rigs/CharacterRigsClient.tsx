"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, LoaderCircle, PackagePlus, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { CharacterSizeManipulationOverride, SizeManipulationActionMode, SizeManipulationConfig } from "@/types";
import {
    getSizeManipulationOverride,
    resolveSizeManipulationConfig,
    validateCharacterSizeManipulationOverrides,
} from "@/lib/size-manipulation";
import { SizeManipulationPreview } from "@/app/admin/powers/SizeManipulationPreview";
import { CapeEditor, type CapeLivePreviewSession, type RigNodeInfo } from "@/app/admin/character-rigs/CapeEditor";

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
export type RigCharacterPower = {
    id: number;
    name: string;
    sizeManipulation?: SizeManipulationConfig | null;
    sizeManipulationModes?: SizeManipulationActionMode[];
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
    powers?: RigCharacterPower[];
    equipmentPowerActions?: EquipmentPowerAction[];
    sizeManipulationOverrides?: CharacterSizeManipulationOverride[];
    appearanceProfile: {
        build: string; bodyFat: string; muscleMass: string; bodyFrame: string; stature: string;
        shoulderShape: string; waistShape: string; hipShape: string; torsoShape: string;
        legProportion: string; armProportion: string; headScale: string; neckBuild: string;
        handScale: string; footScale: string; limbDefinition: string; anatomyType: string;
        confidence: number; source: string; status: "draft" | "approved" | "rejected";
        needsReview: boolean; anatomyNotes: string; specialFeatures: string[]; reviewNotes?: string;
    } | null;
};

type EquipmentAttachment = { objectId: string; attachmentPoint: string; placement?: { mode: "bone" | "surface"; parentNodeName?: string }; position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number]; object?: LibraryItem };

const VALID_EQUIPMENT_ATTACHMENT_POINTS = new Set(["left-hand", "right-hand", "left-forearm", "right-forearm", "back", "chest", "head", "custom"]);

function readPreviewCustomParts(value: string): Array<{ id: string; label: string }> {
    try {
        const config = JSON.parse(value || "{}") as { customParts?: unknown };
        if (!Array.isArray(config.customParts)) return [];
        return config.customParts.flatMap((part: any, index: number) => {
            if (!part || typeof part !== "object" || typeof part.id !== "string" || !part.id) return [];
            const description = [part.assetId === "cape" && part.capeDesign?.preset ? `cape · ${String(part.capeDesign.preset)}` : part.assetId, part.assetId === "cape" ? undefined : part.geometry, part.assetId === "cape" ? undefined : part.attachment].filter((item) => typeof item === "string" && item.length > 0).join(" · ");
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
            ...(item.placement && (item.placement.mode === "bone" || item.placement.mode === "surface")
                ? { placement: { mode: item.placement.mode, ...(typeof item.placement.parentNodeName === "string" ? { parentNodeName: item.placement.parentNodeName } : {}) } }
                : {}),
            position: vector(item.position, [0, 0, 0], -5, 5),
            rotation: vector(item.rotation, [0, 0, 0], -360, 360),
            scale: vector(item.scale, [1, 1, 1], 0.05, 5),
        });
    }
    return normalized.slice(0, 12);
}
type LibraryItem = { id: string; name: string; category: string; modelUrl?: string; geometry: Record<string, unknown>; materials: Record<string, unknown>; abilities?: Array<{ id: string; name: string; description: string; kind: "active" | "passive" | "ultimate"; target: "self" | "single-enemy" | "multiple-enemies" | "ally" | "area"; range: number | "battlefield"; energyCost: number; cooldownTurns: number; damage: number; statusEffect?: string }>; behavior?: Record<string, unknown> };
type EquipmentPowerAction = { powerId: number; equipmentObjectId: string | null; action: "none" | "throw" | "throw-return" | "ricochet" | "block" | "melee" | "energy-projection" | "return" | "passive" };

type SizeOverrideField = "growthScale" | "shrinkingScale" | "transitionDurationMs";
const SIZE_OVERRIDE_FIELDS: Array<{ key: SizeOverrideField; label: string; suffix: string; step: number; min: number; max: number }> = [
    { key: "growthScale", label: "Growth scale", suffix: "×", step: 0.05, min: 0.3, max: 3 },
    { key: "shrinkingScale", label: "Shrinking scale", suffix: "×", step: 0.05, min: 0.3, max: 3 },
    { key: "transitionDurationMs", label: "Transition duration", suffix: " ms", step: 1, min: 0, max: 2000 },
];
function isSizeCapablePower(power: RigCharacterPower): boolean {
    return Boolean(power.sizeManipulation) || (power.sizeManipulationModes?.length ?? 0) > 0;
}

type EquipmentSnapshotWait = {
    characterId: number;
    startBarrierId: string;
    endBarrierId: string;
    expected: Set<number>;
    seen: Set<number>;
    phase: "starting" | "collecting";
    settled: boolean;
    resolve: () => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
};

type PreviewTransformSpace = "local" | "world";
type PreviewMotionMode = "rest" | "idle" | "walk" | "run" | "turn" | "flight";

type CapeLivePreviewTransaction = {
    id: string;
    characterId: number;
    partId: string;
    baselineJson: string;
};

type PreviewPartInspectorProps = {
    part: Record<string, any> | null;
    parts: Array<{ id: string; label: string }>;
    selectedId: string;
    onSelect: (id: string) => void;
    onAdd: () => void;
    onRemove: () => void;
    onUpdate: (patch: Record<string, unknown>) => void;
    livePreview: CapeLivePreviewSession | null;
    onStartLivePreview: (label: string, patch: Record<string, unknown>) => void;
    onUpdateLivePreview: (transactionId: string, patch: Record<string, unknown>) => void;
    onKeepLivePreview: (transactionId: string) => void;
    onCancelLivePreview: (transactionId: string) => void;
    onStartSurfacePick: () => void;
    availableRigNodes?: string[];
    rigNodes?: RigNodeInfo[];
    previewReady?: boolean;
    surfaceActive?: boolean;
    onConfirmSurface?: () => void;
    onCancelSurface?: () => void;
    transformSpace?: PreviewTransformSpace;
    motionMode?: PreviewMotionMode;
    onTransformSpaceChange?: (space: PreviewTransformSpace) => void;
    onMotionModeChange?: (mode: PreviewMotionMode) => void;
    postPreview?: (type: string, extra?: Record<string, unknown>) => void;
};

function PreviewPartInspector({ part, parts, selectedId, onSelect, onAdd, onRemove, onUpdate, livePreview, onStartLivePreview, onUpdateLivePreview, onKeepLivePreview, onCancelLivePreview, onStartSurfacePick, availableRigNodes = [], rigNodes = [], previewReady = false, surfaceActive = false, onConfirmSurface, onCancelSurface, transformSpace = "local", motionMode = "rest", onTransformSpaceChange, onMotionModeChange, postPreview }: PreviewPartInspectorProps) {
    const [collapsed, setCollapsed] = useState(false);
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
    const field = "h-8 w-full rounded-md border border-white/20 bg-slate-900 px-2 text-xs text-slate-100";
    return (
        <aside className={collapsed ? "absolute right-3 top-3 z-10 flex w-[min(430px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 text-white shadow-2xl backdrop-blur" : "absolute right-3 top-3 bottom-3 z-10 flex w-[min(430px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 text-white shadow-2xl backdrop-blur"} data-testid="part-inspector">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
                <div><p className="text-xs font-semibold">3D part inspector</p><p className="text-[10px] text-slate-400">Changes update the live model</p></div>
                <button type="button" onClick={() => setCollapsed((value) => !value)} className="rounded-md border border-white/20 px-2 py-1 text-[11px] hover:bg-white/10">{collapsed ? "Expand" : "Hide"}</button>
                <button type="button" onClick={onAdd} className="rounded-md border border-white/20 px-2 py-1 text-[11px] hover:bg-white/10">+ Add part</button>
            </div>
            {!collapsed && <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                <label className="block space-y-1 text-[11px]"><span className="text-slate-300">Selected part</span>
                    <select className={field} value={selectedId} onChange={(event) => onSelect(event.target.value)} onFocus={() => { if (selectedId) onSelect(selectedId); }} onPointerDown={() => { if (selectedId) onSelect(selectedId); }}>
                        <option value="">Choose a part…</option>{parts.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                </label>
                {!part ? <p className="rounded-md bg-white/5 p-3 text-xs text-slate-300">Add a 3D part or select one to edit its properties here.</p> : <>
                    <div className="flex items-center justify-between gap-2"><span className="truncate text-xs font-semibold">{String(part.id)}</span><button type="button" onClick={onRemove} className="text-[11px] text-rose-300 hover:text-rose-200">Remove</button></div>
                    {part.assetId !== "cape" && <section className="space-y-2 rounded-md border border-emerald-400/30 p-2">
                        <div><p className="text-[11px] font-semibold text-emerald-200">Direct surface placement</p><p className="text-[10px] text-slate-400">Choose a visible spot on the model. The selected mesh becomes the attachment parent; you can switch back to the semantic bone below.</p></div>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={onStartSurfacePick} className="rounded-md border border-emerald-300/50 bg-emerald-500/15 px-2 py-1.5 text-[11px] text-emerald-100 hover:bg-emerald-500/25">Click model to place</button>
                            <button type="button" onClick={() => onUpdate({ placement: { mode: "bone" } })} className="rounded-md border border-white/20 px-2 py-1.5 text-[11px] hover:bg-white/10">Use bone parent</button>
                        </div>
                        <p className="text-[10px] text-slate-400">Current parent: {part.placement?.mode === "surface" ? String(part.placement.parentNodeName ?? "surface") : "semantic bone"}</p>
                    </section>}
                    <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[11px]"><span>Shape / effect</span><select className={field} value={String(part.assetId ?? "armor_plate")} onChange={(event) => {
                            const assetId = event.target.value;
                            const isEffect = ["fire", "electricity", "chaos_magic", "invisibility"].includes(assetId);
                            const defaults: Record<string, Record<string, unknown>> = {
                                cape: { attachment: "chest", position: [0, 0, -0.18], scale: [1, 1, 1], capeTopWidth: 1, capeBottomWidth: 1.55, capeLength: 1, capeShoulderCoverage: 0.7, capeFoldIntensity: 1, curvature: 0.4 },
                                fire: { attachment: "chest", effect: { kind: "fire", intensity: 1, emissionRate: 180 }, material: { ...material, color: "#ffb12e", secondaryColor: "#ff3b08" } },
                                electricity: { attachment: "chest", effect: { kind: "electricity", intensity: 1, emissionRate: 150 }, material: { ...material, color: "#8edcff", secondaryColor: "#287bff" } },
                                chaos_magic: { attachment: "chest", effect: { kind: "chaos_magic", intensity: 1, emissionRate: 190 }, material: { ...material, color: "#ff4b9a", secondaryColor: "#8d35ff" } },
                                invisibility: { attachment: "chest", effect: { kind: "invisibility", intensity: 1, emissionRate: 0, minOpacity: 0.2, pulseSpeed: 1.15 } },
                            };
                            onUpdate({ assetId, geometry: isEffect ? "vfx" : "primitive", ...(defaults[assetId] ?? {}) });
                        }}>
                            {["fire", "electricity", "chaos_magic", "invisibility", "cape", "armor_plate", "chest_plate", "shoulder_armor", "helmet", "mask", "gauntlet", "boot", "shield", "box", "sphere", "rounded_detail", "capsule", "cylinder", "cone", "torus"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                        </select></label>
                        {part.assetId !== "cape" && <label className="space-y-1 text-[11px]"><span>Attach to</span><select className={field} value={String(part.attachment ?? "chest")} onChange={(event) => onUpdate({ attachment: event.target.value })}>
                            {["head", "neck", "chest", "spine", "left_shoulder", "right_shoulder", "left_upper_arm", "right_upper_arm", "left_forearm", "right_forearm", "left_hand", "right_hand", "waist", "left_thigh", "right_thigh", "left_foot", "right_foot"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                        </select></label>}
                    </div>
                    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={part.visible !== false} onChange={(event) => onUpdate({ visible: event.target.checked })} /> Visible in preview and combat</label>
                    {part.assetId !== "cape" && <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Transform · local attachment space</p>
                        {(["position", "rotation", "scale"] as const).map((key) => <div key={key} className="space-y-1"><p className="text-[10px] uppercase tracking-wide text-slate-400">{key}</p><div className="grid grid-cols-3 gap-2">{(["X", "Y", "Z"] as const).map((axis, index) => <label key={axis} className="space-y-1 text-[10px]"><span>{axis}</span><input className={field} type="number" step={key === "rotation" ? "1" : "0.01"} value={Number((key === "position" ? position : key === "rotation" ? rotation : scale)[index] ?? (key === "scale" ? 1 : 0)) * (key === "rotation" ? 180 / Math.PI : 1)} onChange={(event) => setVector(key, index, Number(event.target.value) * (key === "rotation" ? Math.PI / 180 : 1))} /></label>)}</div></div>)}
                    </section>}
                    {part.assetId !== "cape" && <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">{["fire", "electricity", "chaos_magic", "invisibility"].includes(String(part.assetId)) ? "Effect colors" : "Material & surface"}</p>
                        <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1 text-[10px]"><span>Primary color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.color ?? "#596579")} onChange={(event) => onUpdate({ material: { ...material, color: event.target.value } })} /></label>
                            {["fire", "electricity", "chaos_magic"].includes(String(part.assetId)) && <label className="space-y-1 text-[10px]"><span>Secondary / FX color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.secondaryColor ?? "#8edcff")} onChange={(event) => onUpdate({ material: { ...material, secondaryColor: event.target.value } })} /></label>}
                            {!["fire", "electricity", "chaos_magic", "invisibility"].includes(String(part.assetId)) && <>
                                <label className="space-y-1 text-[10px]"><span>Texture</span><select className={field} value={String(material.textureId ?? "solid")} onChange={(event) => onUpdate({ material: { ...material, textureId: event.target.value } })}>{["solid", "fabric", "leather", "rubber", "metal", "brushed_metal", "carbon_fiber", "scale", "chainmail", "stone", "marble", "wood", "camo", "hex", "stripes", "stars", "damask", "energy", "circuit"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
                                <div>{range("Metallic", Number(material.metallic ?? 0.15), 0, 1, 0.01, (value) => onUpdate({ material: { ...material, metallic: value } }))}</div>
                                <div>{range("Roughness", Number(material.roughness ?? 0.65), 0, 1, 0.01, (value) => onUpdate({ material: { ...material, roughness: value } }))}</div>
                                <div>{range("Opacity", Number(material.opacity ?? 1), 0, 1, 0.01, (value) => onUpdate({ material: { ...material, opacity: value } }))}</div>
                                <label className="space-y-1 text-[10px]"><span>Emissive color</span><input type="color" className="h-8 w-full rounded border border-white/20 bg-transparent p-1" value={String(material.emissiveColor ?? "#ffffff")} onChange={(event) => onUpdate({ material: { ...material, emissiveColor: event.target.value } })} /></label>
                                <div>{range("Emissive intensity", Number(material.emissiveIntensity ?? 0), 0, 5, 0.05, (value) => onUpdate({ material: { ...material, emissiveIntensity: value } }))}</div>
                            </>}
                        </div>
                    </section>}
                    {part.assetId === "cape" && <CapeEditor
                        part={part}
                        rigNodes={rigNodes}
                        rigNames={availableRigNodes}
                        previewReady={previewReady}
                        surfaceActive={surfaceActive}
                        transformSpace={transformSpace}
                        motionMode={motionMode}
                        onTransformSpaceChange={(space) => onTransformSpaceChange?.(space)}
                        onMotionModeChange={(mode) => onMotionModeChange?.(mode)}
                        onUpdate={onUpdate}
                        livePreview={livePreview}
                        onStartLivePreview={onStartLivePreview}
                        onUpdateLivePreview={onUpdateLivePreview}
                        onKeepLivePreview={onKeepLivePreview}
                        onCancelLivePreview={onCancelLivePreview}
                        onStartSurfacePick={onStartSurfacePick}
                        onConfirmSurface={() => onConfirmSurface?.()}
                        onCancelSurface={() => onCancelSurface?.()}
                        postPreview={(type, extra) => postPreview?.(type, extra)}
                    />}
                    {["fire", "electricity", "chaos_magic", "invisibility"].includes(String(part.assetId)) && <section className="space-y-2 rounded-md border border-white/10 p-2">
                        <p className="text-[11px] font-semibold text-slate-200">Effect behavior</p>
                        {part.assetId !== "invisibility" && range("Intensity", Number(effect.intensity ?? 1), 0.2, 2.5, 0.05, (value) => onUpdate({ effect: { ...effect, kind: part.assetId, intensity: value } }))}
                        {part.assetId !== "invisibility" && range("Emission rate", Number(effect.emissionRate ?? 150), 0, 500, 5, (value) => onUpdate({ effect: { ...effect, kind: part.assetId, emissionRate: value } }))}
                        {part.assetId === "invisibility" && <>
                            {range("Minimum opacity", Number(effect.minOpacity ?? 0.2), 0, 0.8, 0.05, (value) => onUpdate({ effect: { ...effect, kind: "invisibility", minOpacity: value } }))}
                            {range("Pulse speed", Number(effect.pulseSpeed ?? 1), 0.1, 4, 0.1, (value) => onUpdate({ effect: { ...effect, kind: "invisibility", pulseSpeed: value } }))}
                        </>}
                    </section>}
                    {part.geometry === "glb_asset" && <p className="rounded bg-amber-950/50 p-2 text-[10px] text-amber-200">GLB custom-part rendering is not yet supported by the appearance renderer.</p>}
                </>}
            </div>}
        </aside>
    );
}


type PreviewRigInspectorProps = {
    character: RigCharacter; draft: Draft; hasCustomModel: boolean;
    onUpdateDraft: (key: "bodyType" | "bodySize", value: string) => void;
    onUpdateProportion: (key: keyof Proportions, value: number) => void;
    onUpdateFloorOffset: (value: number) => void; onReset: () => void;
};
function PreviewRigInspector({ character, draft, hasCustomModel, onUpdateDraft, onUpdateProportion, onUpdateFloorOffset, onReset }: PreviewRigInspectorProps) {
    // Keep the 3D viewport open by default; rig controls remain one click away.
    const [collapsed, setCollapsed] = useState(true);
    const heightCm = BASELINE_HEIGHT_CM * draft.proportions.stature;
    const referenceHeight = comicReferenceHeight(character.name);
    const field = "h-8 w-full rounded-md border border-white/15 bg-slate-900 px-2 text-xs text-white";
    return <aside className={collapsed ? "absolute left-3 top-3 z-10 flex w-[min(340px,95%)] flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 text-white shadow-2xl backdrop-blur" : "absolute left-3 top-3 bottom-3 z-10 flex w-[min(340px,95%)] flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 text-white shadow-2xl backdrop-blur"}>
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2"><div><p className="text-xs font-semibold">Generic rig & proportions</p><p className="text-[10px] text-slate-400">Live character body controls</p></div><button type="button" onClick={() => setCollapsed(v => !v)} className="rounded-md border border-white/20 px-2 py-1 text-[11px]">{collapsed ? "Expand" : "Hide"}</button></div>
        {!collapsed && <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            <p className="text-[10px] text-slate-300">Changes update the model immediately and remain unsaved until Save all changes.</p>
            <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[10px]"><span>Base rig</span><select className={field} value={hasCustomModel ? "custom" : draft.bodyType} disabled={hasCustomModel} onChange={e => onUpdateDraft("bodyType", e.target.value)}>{hasCustomModel ? <option value="custom">Custom model</option> : <><option value="">Select manually</option><option value="male">Male</option><option value="female">Female</option></>}</select></label>
                <label className="space-y-1 text-[10px]"><span>Body size preset</span><select className={field} value={draft.bodySize} onChange={e => onUpdateDraft("bodySize", e.target.value)}><option value="tiny">Tiny</option><option value="small">Small</option><option value="normal">Normal</option><option value="large">Large</option></select></label>
            </div>
            {hasCustomModel && <p className="text-[10px] text-amber-200">The base rig is supplied by this custom model. Individual controls can still affect matching skeleton bones.</p>}
            <section className="space-y-2 rounded-md border border-white/10 p-2"><div className="flex justify-between text-[11px] font-semibold"><span>Body height</span><span className="tabular-nums">{heightCm.toFixed(1)} cm</span></div><input aria-label="Character height in centimeters" type="range" min="120" max="300" step="0.1" value={Math.min(300, Math.max(120, heightCm))} onChange={e => onUpdateProportion("stature", Number(e.target.value) / BASELINE_HEIGHT_CM)} className="w-full accent-sky-400" /><div className="flex justify-between text-[10px] text-slate-300"><span>{heightLabel(heightCm)}</span>{referenceHeight !== null && <button type="button" className="text-sky-300" onClick={() => onUpdateProportion("stature", referenceHeight / BASELINE_HEIGHT_CM)}>Comic ref: {referenceHeight} cm</button>}</div><p className="text-[9px] text-slate-400">Scales the whole character from a 170 cm baseline.</p></section>
            <section className="space-y-2 rounded-md border border-white/10 p-2"><div className="flex justify-between text-[11px] font-semibold"><span>Floor offset</span><span className="tabular-nums">{draft.floorOffset.toFixed(2)}</span></div><input aria-label="Character floor offset" type="range" min="-1" max="1" step="0.01" value={draft.floorOffset} onChange={e => onUpdateFloorOffset(Number(e.target.value))} className="w-full accent-sky-400" /><p className="text-[9px] text-slate-400">Negative lowers the model; positive raises it relative to the floor.</p></section>
            <section className="space-y-2 rounded-md border border-white/10 p-2"><p className="text-[11px] font-semibold">Individual body controls</p>{PROPORTION_CONTROLS.filter(({ key }) => key !== "stature").map(({ key, label }) => <label key={key} className="block space-y-1 text-[10px]"><span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums text-slate-300">{Math.round(draft.proportions[key] * 100)}%</span></span><input type="range" min="0.65" max={["neckWidth", "overallBodyWidth", "upperArmWidth", "forearmWidth", "thighWidth", "lowerLegWidth"].includes(key) ? "2.25" : "1.5"} step="0.05" value={draft.proportions[key]} onChange={e => onUpdateProportion(key, Number(e.target.value))} className="w-full accent-sky-400" /></label>)}</section>
            <button type="button" onClick={onReset} className="w-full rounded-md border border-white/20 px-3 py-2 text-xs hover:bg-white/10">Reset to automatic proportions</button>
        </div>}
    </aside>;
}

type Props = { characters: RigCharacter[]; query: string };
const HEROES_3D_COMBAT_URL = (
    process.env.NEXT_PUBLIC_HEROES_3D_COMBAT_URL ||
    (process.env.NODE_ENV === "development" ? "http://localhost:3001"/* "http://localhost:5173" */ : /* "https://heroes-3d-combat.vercel.app" */"https://heroes-3d-combat-api.netlify.app")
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
    const [availableRigNodes, setAvailableRigNodes] = useState<string[]>([]);
    const [rigNodes, setRigNodes] = useState<RigNodeInfo[]>([]);
    const [previewTransformMode, setPreviewTransformMode] = useState<"position" | "rotation" | "scale">("rotation");
    const [previewTransformSpace, setPreviewTransformSpace] = useState<PreviewTransformSpace>("local");
    const [previewMotionMode, setPreviewMotionMode] = useState<PreviewMotionMode>("rest");
    const [surfacePlacementActive, setSurfacePlacementActive] = useState(false);
    const [, bumpHistoryVersion] = useState(0);
    const appearanceUndoRef = useRef<Record<number, string[]>>({});
    const appearanceRedoRef = useRef<Record<number, string[]>>({});
    const lastHistoryAtRef = useRef<Record<number, number>>({});
    const capePreviewTransactionRef = useRef<CapeLivePreviewTransaction | null>(null);
    const capePreviewSequenceRef = useRef(0);
    // A Save All transform flush is part of the accepted preview edit, not a
    // separate history step.
    const coalesceCapePreviewSaveRef = useRef<number | null>(null);
    const [capePreview, setCapePreview] = useState<CapeLivePreviewSession & { characterId: number; partId: string } | null>(null);
    const [previewEquipmentIndex, setPreviewEquipmentIndex] = useState(0);
    const [previewCustomPartId, setPreviewCustomPartId] = useState("");
    // Tracks which preview target owns the Babylon gizmo. The preview iframe
    // defaults to equipment, so never send a part message unless a part is active.
    const [previewActiveTarget, setPreviewActiveTarget] = useState<"equipment" | "part" | "">("");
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
    const [sizeOverrideDrafts, setSizeOverrideDrafts] = useState<Record<number, CharacterSizeManipulationOverride[]>>(() => Object.fromEntries(characters.map((character) => [character.id, character.sizeManipulationOverrides ?? []])));
    const [sizePreviewOpen, setSizePreviewOpen] = useState<Record<string, boolean>>({});
    // Keep the latest transform draft synchronously available to Save All. A final
    // gizmo drag message and an immediate click can otherwise race React state commits.
    const equipmentDraftsRef = useRef(equipmentDrafts);
    const [exportError, setExportError] = useState("");
    const [errors, setErrors] = useState<Record<number, string>>({});
    const [appearanceJson, setAppearanceJson] = useState<Record<number, string>>(() => Object.fromEntries(
        characters.map((character) => [character.id, character.appearanceConfig ? JSON.stringify(character.appearanceConfig, null, 2) : JSON.stringify({ schemaVersion: 1, status: "draft", source: "manual", confidence: 0, needsReview: true, face: {}, hair: { style: "none", color: "#808080" }, outfit: {}, armor: {}, accessories: { parts: [] }, customParts: [] }, null, 2)])
    ));
    // Keep the latest appearance draft synchronous with 3D gizmo messages. A final
    // transform event can arrive immediately before Save All is clicked; React's
    // queued state update must not let the save read the previous transform.
    const appearanceJsonRef = useRef(appearanceJson);
    const pendingPreviewFlushesRef = useRef(new Map<string, { resolve: () => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> }>());
    const equipmentSnapshotWaitRef = useRef<EquipmentSnapshotWait | null>(null);
    const previewRequestSequenceRef = useRef(0);
    const lastPreviewPayloadRef = useRef<{ characterId: number; payload: Record<string, unknown> } | null>(null);
    function writePreviewPartPatch(characterId: number, partId: string, patch: Record<string, unknown>): boolean {
        try {
            const config = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
            if (!Array.isArray(config.customParts)) return false;
            const index = config.customParts.findIndex((part: any) => part && part.id === partId);
            if (index < 0) return false;
            config.customParts[index] = { ...config.customParts[index], ...patch };
            const next = { ...appearanceJsonRef.current, [characterId]: JSON.stringify(config, null, 2) };
            appearanceJsonRef.current = next;
            setAppearanceJson(next);
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
            bumpHistoryVersion((value) => value + 1);
            return true;
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before editing 3D parts." }));
            return false;
        }
    }

    function cancelCapePreviewForCharacter(characterId: number): boolean {
        const transaction = capePreviewTransactionRef.current;
        return transaction && transaction.characterId === characterId ? cancelCapePreview(transaction.id) : false;
    }

    function startCapePreview(characterId: number, partId: string, label: string, patch: Record<string, unknown>) {
        const existing = capePreviewTransactionRef.current;
        if (existing && existing.characterId === characterId && existing.partId === partId) {
            // A second preview request updates the same transaction and baseline.
            if (writePreviewPartPatch(characterId, partId, patch)) {
                setCapePreview({ id: existing.id, characterId, partId, label });
            }
            return;
        }
        if (existing) cancelCapePreview(existing.id);
        const baselineJson = appearanceJsonRef.current[characterId] ?? "";
        const id = `cape-preview-${++capePreviewSequenceRef.current}`;
        capePreviewTransactionRef.current = { id, characterId, partId, baselineJson };
        // One undo entry for the whole preview session. Redo and the edit
        // timestamp stay untouched until Keep or Cancel resolves the session.
        const undo = appearanceUndoRef.current[characterId] ?? [];
        undo.push(baselineJson);
        if (undo.length > 60) undo.shift();
        appearanceUndoRef.current[characterId] = undo;
        if (!writePreviewPartPatch(characterId, partId, patch)) {
            const rolledBackUndo = appearanceUndoRef.current[characterId] ?? [];
            if (rolledBackUndo[rolledBackUndo.length - 1] === baselineJson) rolledBackUndo.pop();
            appearanceUndoRef.current[characterId] = rolledBackUndo;
            capePreviewTransactionRef.current = null;
            setCapePreview(null);
            return;
        }
        setCapePreview({ id, characterId, partId, label });
    }

    function updateCapePreview(transactionId: string, patch: Record<string, unknown>) {
        const transaction = capePreviewTransactionRef.current;
        if (!transaction || transaction.id !== transactionId) return;
        writePreviewPartPatch(transaction.characterId, transaction.partId, patch);
    }

    function keepCapePreview(transactionId: string) {
        const transaction = capePreviewTransactionRef.current;
        if (!transaction || transaction.id !== transactionId) return;
        capePreviewTransactionRef.current = null;
        setCapePreview(null);
        // Accepting keeps the already-recorded baseline undo entry and ends the
        // branch, so redo history is cleared like any normal edit.
        appearanceRedoRef.current[transaction.characterId] = [];
        lastHistoryAtRef.current[transaction.characterId] = 0;
        bumpHistoryVersion((value) => value + 1);
    }

    function cancelCapePreview(transactionId?: string): boolean {
        const transaction = capePreviewTransactionRef.current;
        if (!transaction) return false;
        if (transactionId !== undefined && transaction.id !== transactionId) return false;
        capePreviewTransactionRef.current = null;
        setCapePreview(null);
        const undo = appearanceUndoRef.current[transaction.characterId] ?? [];
        if (undo[undo.length - 1] === transaction.baselineJson) undo.pop();
        appearanceUndoRef.current[transaction.characterId] = undo;
        const next = { ...appearanceJsonRef.current, [transaction.characterId]: transaction.baselineJson };
        appearanceJsonRef.current = next;
        setAppearanceJson(next);
        setSaved((current) => ({ ...current, [transaction.characterId]: "" }));
        setErrors((current) => ({ ...current, [transaction.characterId]: "" }));
        bumpHistoryVersion((value) => value + 1);
        return true;
    }

    function updateAppearanceJson(updater: (current: Record<number, string>) => Record<number, string>) {
        let previous = appearanceJsonRef.current;
        let next = updater(previous);
        if (next === previous) return;
        const activePreview = capePreviewTransactionRef.current;
        if (activePreview && next[activePreview.characterId] !== previous[activePreview.characterId]) {
            // A non-preview edit ends the preview first, so Cancel can never
            // overwrite that edit or its history entry later.
            cancelCapePreview(activePreview.id);
            previous = appearanceJsonRef.current;
            next = updater(previous);
            if (next === previous) return;
        }
        const now = Date.now();
        let changed = false;
        for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
            const id = Number(key);
            if (!Number.isFinite(id)) continue;
            if (next[id] === previous[id]) continue;
            changed = true;
            const undo = appearanceUndoRef.current[id] ?? [];
            const oldValue = previous[id] ?? "";
            // Coalesce rapid slider/gizmo updates into one undo step.
            if (coalesceCapePreviewSaveRef.current !== id && undo[undo.length - 1] !== oldValue && (!undo.length || now - (lastHistoryAtRef.current[id] ?? 0) > 300)) {
                undo.push(oldValue);
                if (undo.length > 60) undo.shift();
                appearanceUndoRef.current[id] = undo;
            }
            appearanceRedoRef.current[id] = [];
            lastHistoryAtRef.current[id] = now;
        }
        appearanceJsonRef.current = next;
        setAppearanceJson(next);
        if (changed) bumpHistoryVersion((value) => value + 1);
    }
    function applyAppearanceHistory(characterId: number, direction: "undo" | "redo") {
        if (capePreviewTransactionRef.current) cancelCapePreview(capePreviewTransactionRef.current.id);
        if (surfacePlacementActive) return;
        const source = direction === "undo" ? appearanceUndoRef.current : appearanceRedoRef.current;
        const target = direction === "undo" ? appearanceRedoRef.current : appearanceUndoRef.current;
        const from = source[characterId] ?? [];
        if (!from.length) return;
        const current = appearanceJsonRef.current[characterId] ?? "";
        const value = from.pop()!;
        target[characterId] = [...(target[characterId] ?? []), current].slice(-60);
        const next = { ...appearanceJsonRef.current, [characterId]: value };
        appearanceJsonRef.current = next;
        setAppearanceJson(next);
        setSaved((currentSaved) => ({ ...currentSaved, [characterId]: "" }));
        setErrors((currentErrors) => ({ ...currentErrors, [characterId]: "" }));
        bumpHistoryVersion((currentVersion) => currentVersion + 1);
    }
    function postPreviewMessage(type: string, extra: Record<string, unknown> = {}) {
        if (!HEROES_3D_COMBAT_ORIGIN) return;
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        frame?.contentWindow?.postMessage({ type, ...extra }, HEROES_3D_COMBAT_ORIGIN);
    }
    function finishEquipmentSnapshot(wait: EquipmentSnapshotWait, error?: Error) {
        if (wait.settled) return;
        wait.settled = true;
        clearTimeout(wait.timeout);
        if (equipmentSnapshotWaitRef.current === wait) equipmentSnapshotWaitRef.current = null;
        if (error) wait.reject(error);
        else wait.resolve();
    }
    function cancelEquipmentTransformSnapshot(message: string) {
        const wait = equipmentSnapshotWaitRef.current;
        if (wait) finishEquipmentSnapshot(wait, new Error(message));
    }
    function nextPreviewRequestId(label: string): string {
        previewRequestSequenceRef.current += 1;
        return `${label}-${previewRequestSequenceRef.current}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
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
    const previewEquipment = previewCharacter ? equipmentDrafts[previewCharacter.id] ?? previewCharacter.equipment ?? [] : [];
    const previewEquipmentCount = previewEquipment.length;

    function closePreview() {
        if (capePreviewTransactionRef.current) cancelCapePreview(capePreviewTransactionRef.current.id);
        cancelSurfacePlacement();
        setPreviewCharacterId(null);
        setPreviewFrameReady(false);
        setPreviewActiveTarget("");
        setSurfacePlacementActive(false);
        setAvailableRigNodes([]);
        setRigNodes([]);
    }

    function cancelSurfacePlacement() {
        if (!surfacePlacementActive) return;
        postPreviewMessage("HEROES_APPEARANCE_PREVIEW_SURFACE_PICK_MODE", { enabled: false });
        setSurfacePlacementActive(false);
    }

    function selectPreviewPart(id: string) {
        if (capePreviewTransactionRef.current && capePreviewTransactionRef.current.partId !== id) cancelCapePreview(capePreviewTransactionRef.current.id);
        cancelSurfacePlacement();
        setPreviewCustomPartId(id);
        // With no part selected, give the gizmo back to equipment when one exists.
        setPreviewActiveTarget(id ? "part" : previewEquipmentCount > 0 ? "equipment" : "part");
    }

    function activatePreviewEquipment() {
        cancelSurfacePlacement();
        if (previewEquipmentCount > 0) setPreviewActiveTarget("equipment");
    }

    function activatePreviewPart() {
        if (previewCustomPartId) setPreviewActiveTarget("part");
    }

    function openPreview(character: RigCharacter, preferredTarget: "equipment" | "part" = "equipment") {
        if (capePreviewTransactionRef.current) cancelCapePreview(capePreviewTransactionRef.current.id);
        cancelEquipmentTransformSnapshot("The 3D preview changed before every equipment transform was confirmed. Nothing was saved; try again.");
        cancelSurfacePlacement();
        setAvailableRigNodes([]);
        setRigNodes([]);
        const firstPartId = readPreviewCustomParts(appearanceJsonRef.current[character.id] ?? "")[0]?.id ?? "";
        const hasEquipment = (equipmentDraftsRef.current[character.id] ?? character.equipment ?? []).length > 0;
        setPreviewCharacterId(character.id);
        setPreviewEquipmentIndex(0);
        setPreviewCustomPartId(firstPartId);
        setPreviewActiveTarget(preferredTarget === "part" && firstPartId ? "part" : hasEquipment ? "equipment" : firstPartId ? "part" : "");
        setPreviewFrameReady(false);
    }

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
                frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_SPACE", space: previewTransformSpace }, HEROES_3D_COMBAT_ORIGIN);
                frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_MOTION", mode: previewMotionMode }, HEROES_3D_COMBAT_ORIGIN);
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_PREVIEW_RIG_NODES") {
                const names = event.data.payload?.names;
                const nodes = event.data.payload?.nodes;
                if (Array.isArray(nodes)) {
                    const cleanNodes: RigNodeInfo[] = nodes.flatMap((node: any) => {
                        if (!node || typeof node !== "object" || typeof node.name !== "string" || !node.name) return [];
                        return [{
                            name: node.name,
                            parent: typeof node.parent === "string" ? node.parent : null,
                            depth: Number.isInteger(node.depth) ? node.depth : undefined,
                            aliases: Array.isArray(node.aliases) ? node.aliases.filter((alias: unknown): alias is string => typeof alias === "string") : undefined,
                            semantic: typeof node.semantic === "string" ? node.semantic : undefined,
                            isBone: node.isBone === true,
                            hasChildren: node.hasChildren === true,
                        }];
                    });
                    setRigNodes(cleanNodes);
                }
                if (Array.isArray(names) && names.every((name: unknown) => typeof name === "string")) {
                    setAvailableRigNodes([...new Set(names)].sort((left, right) => left.localeCompare(right)));
                } else if (Array.isArray(nodes)) {
                    setAvailableRigNodes([...new Set(nodes.map((node: any) => node?.name).filter((name: unknown): name is string => typeof name === "string" && name.length > 0))].sort((left, right) => left.localeCompare(right)));
                }
                return;
            }

            if (event.data?.type === "HEROES_APPEARANCE_PART_NOT_EDITABLE") {
                const partId = event.data.payload?.id;
                setErrors((current) => ({ ...current, ...(previewCharacterId === null ? {} : { [previewCharacterId]: `Part ${partId} is not currently supported by the 3D placement editor (GLB custom-part loading is not enabled yet).` }) }));
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_SURFACE_PICKED") {
                const characterId = previewCharacterId;
                const payload = event.data.payload;
                const validVector = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part));
                if (characterId === null || !payload || typeof payload.id !== "string" || typeof payload.parentNodeName !== "string"
                    || !validVector(payload.position) || !validVector(payload.rotation) || !validVector(payload.scale)) return;
                updateAppearanceJson((current) => {
                    try {
                        const config = JSON.parse(current[characterId] ?? "{}") as Record<string, any>;
                        if (!Array.isArray(config.customParts)) return current;
                        const index = config.customParts.findIndex((part: any) => part?.id === payload.id);
                        if (index < 0) return current;
                        config.customParts[index] = {
                            ...config.customParts[index],
                            placement: payload.placement && (payload.placement.mode === "bone" || payload.placement.mode === "surface")
                                ? payload.placement
                                : { mode: "surface", parentNodeName: payload.parentNodeName },
                            position: payload.position, rotation: payload.rotation, scale: payload.scale,
                        };
                        return { ...current, [characterId]: JSON.stringify(config, null, 2) };
                    } catch { return current; }
                });
                setSaved((current) => ({ ...current, [characterId]: "" }));
                setErrors((current) => ({ ...current, [characterId]: "" }));
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_SURFACE_CONFIRMED") {
                setSurfacePlacementActive(false);
                const characterId = previewCharacterId;
                if (characterId !== null) {
                    setSaved((current) => ({ ...current, [characterId]: "Surface placement confirmed. Use the transform gizmos for fine adjustment, then Save All." }));
                    setErrors((current) => ({ ...current, [characterId]: "" }));
                }
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_SURFACE_CANCELLED") {
                setSurfacePlacementActive(false);
                const characterId = previewCharacterId;
                const reason = typeof event.data.payload?.reason === "string" ? event.data.payload.reason : "";
                if (characterId !== null) {
                    if (reason) setErrors((current) => ({ ...current, [characterId]: reason }));
                    else setSaved((current) => ({ ...current, [characterId]: "Surface placement cancelled. The original placement was restored." }));
                }
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_PREVIEW_TRANSFORMS_FLUSHED" ||
                event.data?.type === "HEROES_APPEARANCE_PREVIEW_TRANSFORMS_FLUSH_FAILED") {
                const requestId = event.data.requestId;
                if (typeof requestId !== "string") return;
                // Snapshot barriers reuse the preview's requestId response. They
                // delimit which equipment echoes belong to the current snapshot.
                const snapshot = equipmentSnapshotWaitRef.current;
                if (snapshot && snapshot.characterId === previewCharacterId) {
                    if (requestId === snapshot.startBarrierId) {
                        if (snapshot.phase === "starting") snapshot.phase = "collecting";
                        return;
                    }
                    if (requestId === snapshot.endBarrierId) {
                        const missing = [...snapshot.expected].filter((itemIndex) => !snapshot.seen.has(itemIndex));
                        if (missing.length > 0) {
                            finishEquipmentSnapshot(snapshot, new Error("The 3D preview did not confirm every equipment transform (" + snapshot.seen.size + " of " + snapshot.expected.size + " received). Nothing was saved; try again."));
                        } else {
                            finishEquipmentSnapshot(snapshot);
                        }
                        return;
                    }
                }
                const pending = pendingPreviewFlushesRef.current.get(requestId);
                if (!pending) return;
                clearTimeout(pending.timeout);
                pendingPreviewFlushesRef.current.delete(requestId);
                if (event.data.type === "HEROES_APPEARANCE_PREVIEW_TRANSFORMS_FLUSH_FAILED") {
                    pending.reject(new Error(typeof event.data.reason === "string" ? event.data.reason : "The 3D preview could not confirm its final transform."));
                    return;
                }
                const characterId = previewCharacterId;
                const payload = event.data.payload;
                const validVector = (value: unknown): value is [number, number, number] =>
                    Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part));
                if (characterId === null || !payload || typeof payload.id !== "string" ||
                    !validVector(payload.position) || !validVector(payload.rotation) || !validVector(payload.scale)) {
                    pending.reject(new Error("The 3D preview returned an invalid custom-part transform. Nothing was saved."));
                    return;
                }
                updateAppearanceJson((current) => {
                    try {
                        const config = JSON.parse(current[characterId] ?? "{}") as Record<string, any>;
                        if (!Array.isArray(config.customParts)) return current;
                        const index = config.customParts.findIndex((part: any) => part?.id === payload.id);
                        if (index < 0) return current;
                        config.customParts[index] = {
                            ...config.customParts[index],
                            ...(payload.placement && (payload.placement.mode === "bone" || payload.placement.mode === "surface")
                                ? { placement: payload.placement }
                                : {}),
                            position: payload.position, rotation: payload.rotation, scale: payload.scale,
                        };
                        return { ...current, [characterId]: JSON.stringify(config, null, 2) };
                    } catch { return current; }
                });
                pending.resolve();
                return;
            }
            if (event.data?.type === "HEROES_APPEARANCE_PART_TRANSFORM_CHANGE") {
                const characterId = previewCharacterId;
                const payload = event.data.payload;
                const validVector = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part));
                if (characterId === null || !payload || typeof payload.id !== "string" || !validVector(payload.position) || !validVector(payload.rotation) || !validVector(payload.scale)) return;
                const placement = payload.placement && (payload.placement.mode === "bone" || payload.placement.mode === "surface")
                    ? payload.placement as EquipmentAttachment["placement"]
                    : undefined;
                try {
                    const existingConfig = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
                    const existingPart = Array.isArray(existingConfig.customParts)
                        ? existingConfig.customParts.find((part: any) => part?.id === payload.id)
                        : null;
                    if (existingPart) {
                        const sameVector = (left: unknown, right: unknown) =>
                            Array.isArray(left) && Array.isArray(right) && left.length === 3 && right.length === 3 &&
                            left.every((value, axis) => typeof value === "number" && typeof right[axis] === "number" && Math.abs(value - right[axis]) < 1e-6);
                        const existingPlacement = existingPart.placement as EquipmentAttachment["placement"];
                        const placementMatches = !placement || (
                            existingPlacement?.mode === placement.mode &&
                            (existingPlacement?.parentNodeName ?? "") === (placement.parentNodeName ?? "")
                        );
                        if (sameVector(existingPart.position, payload.position)
                            && sameVector(existingPart.rotation, payload.rotation)
                            && sameVector(existingPart.scale, payload.scale)
                            && placementMatches) return;
                    }
                } catch {
                    // Invalid in-progress JSON is handled by the updater below.
                }
                updateAppearanceJson((current) => {
                    try {
                        const config = JSON.parse(current[characterId] ?? "{}") as Record<string, any>;
                        if (!Array.isArray(config.customParts)) return current;
                        const index = config.customParts.findIndex((part: any) => part?.id === payload.id);
                        if (index < 0) return current;
                        config.customParts[index] = {
                            ...config.customParts[index],
                            ...(payload.placement && (payload.placement.mode === "bone" || payload.placement.mode === "surface")
                                ? { placement: payload.placement }
                                : {}),
                            position: payload.position, rotation: payload.rotation, scale: payload.scale,
                        };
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
            const snapshot = equipmentSnapshotWaitRef.current;
            if (snapshot) {
                if (snapshot.characterId !== characterId) return;
                // Echoes before the start barrier ack were produced for an earlier
                // UPDATE request. Ignore them so a delayed echo cannot satisfy this
                // snapshot or overwrite the current draft.
                if (snapshot.phase !== "collecting") return;
                if (!snapshot.expected.has(payload.index)) return;
                snapshot.seen.add(payload.index);
            }
            const placement = payload.placement && (payload.placement.mode === "bone" || payload.placement.mode === "surface")
                ? payload.placement as EquipmentAttachment["placement"]
                : undefined;
            // The preview echoes the live equipment transform on every UPDATE whose
            // equipment transform is unchanged. Updating the draft for an identical
            // echo would send another UPDATE and loop forever, so ignore no-op echoes.
            const currentItem = (equipmentDraftsRef.current[characterId] ?? [])[payload.index];
            if (currentItem) {
                const sameVector = (left: unknown, right: unknown) =>
                    Array.isArray(left) && Array.isArray(right) && left.length === 3 && right.length === 3 &&
                    left.every((value, axis) => typeof value === "number" && typeof right[axis] === "number" && Math.abs(value - right[axis]) < 1e-6);
                const currentPlacement = currentItem.placement;
                const placementMatches = !placement || (
                    (currentPlacement?.mode ?? "bone") === placement.mode &&
                    (placement.mode !== "surface" || (currentPlacement?.parentNodeName ?? "") === (placement.parentNodeName ?? ""))
                );
                if (sameVector(currentItem.position, payload.position) && sameVector(currentItem.rotation, payload.rotation)
                    && sameVector(currentItem.scale, payload.scale) && placementMatches) return;
            }

            updateEquipment(characterId, payload.index, {
                ...(placement ? { placement } : {}),
                position: payload.position,
                rotation: payload.rotation,
                scale: payload.scale,
            });
        };
        window.addEventListener("message", onPreviewMessage);
        return () => window.removeEventListener("message", onPreviewMessage);
    }, [previewCharacterId, previewTransformMode, previewTransformSpace, previewMotionMode]);

    useEffect(() => {
        setAvailableRigNodes([]);
        setRigNodes([]);
        setSurfacePlacementActive(false);
    }, [previewCharacterId]);

    useEffect(() => () => {
        // Clear the pending timer and block Save All if the preview changes or
        // the page unmounts before the equipment snapshot is complete.
        cancelEquipmentTransformSnapshot("The 3D preview closed before every equipment transform was confirmed. Nothing was saved; try again.");
    }, [previewCharacterId]);

    useEffect(() => {
        if (!HEROES_3D_COMBAT_ORIGIN || previewCharacterId === null || !previewFrameReady) return;
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        if (!frame?.contentWindow) return;
        // Send exactly one selection message for the active target so the
        // equipment and custom-part selectors cannot overwrite each other.
        if (previewActiveTarget === "part") {
            frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_PART", id: previewCustomPartId }, HEROES_3D_COMBAT_ORIGIN);
        } else if (previewActiveTarget === "equipment" && previewEquipmentCount > 0) {
            frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_SELECT_EQUIPMENT", index: previewEquipmentIndex }, HEROES_3D_COMBAT_ORIGIN);
        }
    }, [previewCharacterId, previewFrameReady, previewActiveTarget, previewCustomPartId, previewEquipmentCount, previewEquipmentIndex]);

    function postPreviewUpdate(characterId: number): boolean {
        if (!HEROES_3D_COMBAT_ORIGIN) return false;
        const character = characters.find((item) => item.id === characterId);
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        if (!character || !frame?.contentWindow) return false;
        const draft = drafts[characterId];
        const modelConfig = draft?.bodyType === "male" || draft?.bodyType === "female"
            ? {
                bodyType: draft.bodyType,
                bodySize: (draft.bodySize in BODY_SIZE_PRESETS ? draft.bodySize : "normal") as RigConfig["bodySize"],
                proportions: draft.proportions,
                floorOffset: draft.floorOffset,
            }
            : character.modelConfig ?? undefined;
        let appearanceConfig: Record<string, unknown> = {};
        try {
            // The synchronous ref is authoritative during the short interval
            // between a gizmo message and React committing its queued render.
            // Other state changes (including Save All completion) can trigger
            // this effect during that interval; never echo an older render snapshot
            // back into the live 3D preview.
            const parsed = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) appearanceConfig = parsed;
        } catch {
            // Invalid in-progress JSON is omitted until corrected.
        }
        const payload: Record<string, unknown> = {
            name: character.name,
            gender: character.gender,
            modelUrl: character.modelUrl || undefined,
            modelConfig,
            appearanceConfig,
            equipment: (equipmentDraftsRef.current[characterId] ?? character.equipment ?? []).map((attachment) => ({ ...attachment, object: libraryObjects.find((item) => item.id === attachment.objectId) })),
        };
        lastPreviewPayloadRef.current = { characterId, payload };
        frame.contentWindow.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_UPDATE", payload }, HEROES_3D_COMBAT_ORIGIN);
        return true;
    }

    // The preview only publishes transforms for the gizmo that existed when its
    // scene was created. For equipment, send an unchanged UPDATE and wait for the
    // preview's live-anchor echo (HEROES_EQUIPMENT_TRANSFORM_CHANGE) so Save All
    // also captures move/scale edits that were not published during the drag.
    //
    // Each snapshot is bracketed by requestId barriers handled by the preview:
    //   start barrier -> UPDATE -> end barrier
    // The preview responds to barriers in order with the same requestId.
    // Echoes before the start ack belong to earlier requests and are ignored.
    // Echoes between the start ack and end ack belong to this UPDATE only. The
    // end ack proves no more echoes are pending, so a missing expected transform
    // rejects instead of resolving with stale draft values.
    function flushEquipmentTransformSnapshot(characterId: number): Promise<void> {
        if (previewCharacterId !== characterId) return Promise.resolve();
        const equipment = equipmentDraftsRef.current[characterId] ?? [];
        if (!equipment.length) return Promise.resolve();
        if (!HEROES_3D_COMBAT_ORIGIN || !previewFrameReady) {
            return Promise.reject(new Error("The 3D preview is not ready to confirm every equipment transform. Nothing was saved; wait for the preview to finish loading and try again."));
        }
        const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
        if (!frame?.contentWindow) {
            return Promise.reject(new Error("The 3D preview frame is not available to confirm every equipment transform. Nothing was saved; reopen the preview and try again."));
        }
        const lastPayload = lastPreviewPayloadRef.current;
        if (!lastPayload || lastPayload.characterId !== characterId) {
            return Promise.reject(new Error("The 3D preview has not received this character's current draft. Nothing was saved; wait for the preview to update and try again."));
        }
        const payloadEquipment = Array.isArray(lastPayload.payload.equipment)
            ? lastPayload.payload.equipment as Array<Record<string, unknown>>
            : [];
        if (payloadEquipment.length !== equipment.length ||
            equipment.some((item, index) => payloadEquipment[index]?.objectId !== item.objectId)) {
            return Promise.reject(new Error("The 3D preview equipment does not match the current equipment draft. Nothing was saved; wait for the preview to update and try again."));
        }
        const previousWait = equipmentSnapshotWaitRef.current;
        if (previousWait) {
            finishEquipmentSnapshot(previousWait, new Error("The earlier equipment transform snapshot was cancelled because a newer save request started. Nothing was saved for the earlier request."));
        }
        const startBarrierId = nextPreviewRequestId("equipment-snapshot-start");
        const endBarrierId = nextPreviewRequestId("equipment-snapshot-end");
        return new Promise<void>((resolve, reject) => {
            const expected = new Set(equipment.map((_, index) => index));
            const wait: EquipmentSnapshotWait = {
                characterId,
                startBarrierId,
                endBarrierId,
                expected,
                seen: new Set<number>(),
                phase: "starting",
                settled: false,
                resolve,
                reject,
                timeout: setTimeout(() => {
                    finishEquipmentSnapshot(wait, new Error("The 3D preview did not confirm every equipment transform before the snapshot timeout (" + wait.seen.size + " of " + expected.size + " received). Nothing was saved; try again."));
                }, 3000),
            };
            equipmentSnapshotWaitRef.current = wait;
            // Re-send the exact payload the preview already has. H3D sees no
            // structural or transform difference and echoes each equipment
            // anchor's live transform back instead of rebuilding the scene.
            frame.contentWindow!.postMessage({
                type: "HEROES_APPEARANCE_PREVIEW_FLUSH_CUSTOM_PART_TRANSFORM",
                requestId: startBarrierId,
            }, HEROES_3D_COMBAT_ORIGIN);
            frame.contentWindow!.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_UPDATE", payload: lastPayload.payload }, HEROES_3D_COMBAT_ORIGIN);
            frame.contentWindow!.postMessage({
                type: "HEROES_APPEARANCE_PREVIEW_FLUSH_CUSTOM_PART_TRANSFORM",
                requestId: endBarrierId,
            }, HEROES_3D_COMBAT_ORIGIN);
        });
    }

    useEffect(() => {
        if (!HEROES_3D_COMBAT_ORIGIN || !previewCharacter || !previewFrameReady) return;
        postPreviewUpdate(previewCharacter.id);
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

    function updateSizeOverrideField(character: RigCharacter, power: RigCharacterPower, field: SizeOverrideField, enabled: boolean, rawValue?: number) {
        setSizeOverrideDrafts((current) => {
            const entries = current[character.id] ?? [];
            const existing = getSizeManipulationOverride(entries, power.id);
            const effective = resolveSizeManipulationConfig(power.sizeManipulation ?? null, existing);
            const nextEntry: CharacterSizeManipulationOverride = {
                schemaVersion: 1,
                powerId: power.id,
                ...(existing ?? {}),
            };
            if (enabled) {
                const fallback = field === "growthScale" ? effective.growthScale : field === "shrinkingScale" ? effective.shrinkingScale : effective.transitionDurationMs;
                nextEntry[field] = rawValue !== undefined && Number.isFinite(rawValue) ? rawValue : fallback;
            } else {
                delete nextEntry[field];
            }
            const hasValue = nextEntry.growthScale !== undefined || nextEntry.shrinkingScale !== undefined || nextEntry.transitionDurationMs !== undefined;
            const nextEntries = entries.filter((entry) => entry.powerId !== power.id);
            if (hasValue) nextEntries.push(nextEntry);
            return { ...current, [character.id]: nextEntries };
        });
        setSaved((current) => ({ ...current, [character.id]: "" }));
        setErrors((current) => ({ ...current, [character.id]: "" }));
    }

    function addSizeOverride(character: RigCharacter, power: RigCharacterPower) {
        setSizeOverrideDrafts((current) => {
            const entries = current[character.id] ?? [];
            if (getSizeManipulationOverride(entries, power.id)) return current;
            const effective = resolveSizeManipulationConfig(power.sizeManipulation ?? null);
            return {
                ...current,
                [character.id]: [...entries, { schemaVersion: 1, powerId: power.id, growthScale: effective.growthScale }],
            };
        });
        setSaved((current) => ({ ...current, [character.id]: "" }));
        setErrors((current) => ({ ...current, [character.id]: "" }));
    }

    function removeSizeOverride(character: RigCharacter, powerId: number) {
        setSizeOverrideDrafts((current) => ({
            ...current,
            [character.id]: (current[character.id] ?? []).filter((entry) => entry.powerId !== powerId),
        }));
        setSaved((current) => ({ ...current, [character.id]: "" }));
        setErrors((current) => ({ ...current, [character.id]: "" }));
    }

    async function saveSizeOverrides(character: RigCharacter) {
        const sizePowers = (character.powers ?? []).filter(isSizeCapablePower);
        const validation = validateCharacterSizeManipulationOverrides(
            sizeOverrideDrafts[character.id] ?? [],
            new Set(sizePowers.map((power) => power.id)),
        );
        if (!validation.ok) {
            setErrors((current) => ({ ...current, [character.id]: validation.error }));
            return;
        }
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({
                    characterId: character.id,
                    sizeManipulationOverridesConfigAction: "save",
                    sizeManipulationOverrides: validation.value,
                }),
            });
            const result = await response.json() as { error?: string; sizeManipulationOverrides?: CharacterSizeManipulationOverride[] };
            if (!response.ok) throw new Error(result.error || "Unable to save size overrides.");
            setSizeOverrideDrafts((current) => ({ ...current, [character.id]: result.sizeManipulationOverrides ?? [] }));
            setSaved((current) => ({ ...current, [character.id]: "Size overrides saved" }));
        } catch (error) {
            setErrors((current) => ({ ...current, [character.id]: error instanceof Error ? error.message : "Unable to save size overrides." }));
        } finally {
            setSaving(null);
        }
    }

    async function savePowerActions(character: RigCharacter) {
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
                body: JSON.stringify({ characterId: character.id, equipmentPowerActionsConfigAction: "save", equipmentPowerActions: powerActionDrafts[character.id] ?? [] })
            });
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
            const parsed = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}");
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, any> : {};
        } catch {
            return {};
        }
    }

    function updateAppearanceField(characterId: number, path: string[], value: string | number) {
        cancelCapePreviewForCharacter(characterId);
        try {
            const config = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
            let target: Record<string, any> = config;
            for (const key of path.slice(0, -1)) {
                if (!target[key] || typeof target[key] !== "object" || Array.isArray(target[key])) target[key] = {};
                target = target[key] as Record<string, any>;
            }
            target[path[path.length - 1]] = value;
            updateAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before using the visual fields." }));
        }
    }

    function addCustomPart(characterId: number) {
        cancelCapePreviewForCharacter(characterId);
        try {
            const config = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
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
            if (characterId === previewCharacterId) selectPreviewPart(newPart.id);
            updateAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before adding a 3D part." }));
        }
    }

    function updateCustomPart(characterId: number, index: number, update: Record<string, unknown>) {
        cancelCapePreviewForCharacter(characterId);
        try {
            const config = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
            if (!Array.isArray(config.customParts) || !config.customParts[index]) return;
            config.customParts[index] = { ...config.customParts[index], ...update };
            updateAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before editing 3D parts." }));
        }
    }

    function removeCustomPart(characterId: number, index: number) {
        cancelCapePreviewForCharacter(characterId);
        try {
            const config = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, any>;
            if (!Array.isArray(config.customParts)) return;
            config.customParts = config.customParts.filter((_: unknown, partIndex: number) => partIndex !== index);
            updateAppearanceJson((current) => ({ ...current, [characterId]: JSON.stringify(config, null, 2) }));
            setSaved((current) => ({ ...current, [characterId]: "" }));
            setErrors((current) => ({ ...current, [characterId]: "" }));
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Fix the JSON in Advanced configuration before removing 3D parts." }));
        }
    }

    async function saveCharacterAppearance(character: RigCharacter, action: "save_draft" | "approve" | "reject") {
        if (capePreviewTransactionRef.current?.characterId === character.id) keepCapePreview(capePreviewTransactionRef.current.id);
        setSaving(character.id);
        setErrors((current) => ({ ...current, [character.id]: "" }));
        try {
            let config: unknown;
            try {
                config = JSON.parse(appearanceJsonRef.current[character.id] ?? "");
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
        const characterId = character.id;
        if (surfacePlacementActive) {
            setErrors((current) => ({ ...current, [characterId]: "Confirm or cancel Direct Surface Placement before saving." }));
            return;
        }
        const activePreview = capePreviewTransactionRef.current;
        if (activePreview && activePreview.characterId === characterId) keepCapePreview(activePreview.id);
        const draft = drafts[characterId] ?? { bodyType: inferredBodyType(character.gender), bodySize: "normal", proportions: { ...DEFAULT_PROPORTIONS }, floorOffset: 0 };
        let appearanceConfig: Record<string, unknown>;
        try {
            const parsed = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
            appearanceConfig = JSON.parse(JSON.stringify(parsed)) as Record<string, unknown>;
        } catch {
            setErrors((current) => ({ ...current, [characterId]: "Appearance configuration must be a valid JSON object before saving." }));
            return;
        }
        if (!draft.bodyType || !draft.bodySize) {
            setErrors((current) => ({ ...current, [characterId]: "Choose a base rig and body size before saving." }));
            return;
        }
        setSaving(characterId);
        setSaved((current) => ({ ...current, [characterId]: "" }));
        setErrors((current) => ({ ...current, [characterId]: "" }));
        try {
            // Require an explicit final transform snapshot from the live 3D preview.
            // Only custom parts have a flush handshake; when equipment owns the
            // gizmo, H3D publishes equipment transforms through
            // HEROES_EQUIPMENT_TRANSFORM_CHANGE instead and the flush request would reject.
            if (previewCharacterId === characterId && previewActiveTarget === "part" && previewCustomPartId) {
                const frame = document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement | null;
                if (!HEROES_3D_COMBAT_ORIGIN || !frame?.contentWindow || !previewFrameReady) {
                    throw new Error("The 3D preview is not ready to confirm the selected custom part. Nothing was saved.");
                }
                const requestId = `custom-part-flush-${Date.now()}-${Math.random().toString(36).slice(2)}`;
                coalesceCapePreviewSaveRef.current = characterId;
                try {
                    await new Promise<void>((resolve, reject) => {
                        const timeout = setTimeout(() => {
                            pendingPreviewFlushesRef.current.delete(requestId);
                            reject(new Error("The 3D preview did not confirm the latest custom-part transform. Nothing was saved; try again."));
                        }, 3000);
                        pendingPreviewFlushesRef.current.set(requestId, { resolve, reject, timeout });
                        frame.contentWindow!.postMessage({
                            type: "HEROES_APPEARANCE_PREVIEW_FLUSH_CUSTOM_PART_TRANSFORM",
                            requestId,
                        }, HEROES_3D_COMBAT_ORIGIN);
                    });
                } finally {
                    coalesceCapePreviewSaveRef.current = null;
                }
                appearanceConfig = JSON.parse(appearanceJsonRef.current[characterId] ?? "{}") as Record<string, unknown>;
            }
            await flushEquipmentTransformSnapshot(characterId);
            const response = await fetch("/api/admin/character-rigs", {
                method: "PATCH", headers: { "Content-Type": "application/json" },
                credentials: "same-origin", cache: "no-store",
                body: JSON.stringify({
                    characterId, saveAllConfigAction: "save",
                    saveAll: {
                        modelConfig: { bodyType: draft.bodyType, bodySize: draft.bodySize, proportions: draft.proportions, floorOffset: draft.floorOffset },
                        equipment: normalizeEquipmentAttachments(equipmentDraftsRef.current[characterId] ?? []),
                        appearanceConfig,
                        ...(character.appearanceProfile ? { reviewNotes: reviewNotes[characterId] ?? "" } : {}),
                    },
                }),
            });
            const raw = await response.text();
            let result: Record<string, any> = {};
            try { result = raw ? JSON.parse(raw) as Record<string, any> : {}; }
            catch { throw new Error("Save All: server returned an unreadable response (HTTP " + response.status + ")."); }
            if (!response.ok || result.success !== true || result.verified !== true || !Array.isArray(result.equipment)) {
                const failedSections = result.verification && typeof result.verification === "object"
                    ? Object.entries(result.verification).filter(([, matches]) => matches === false).map(([section]) => section)
                    : [];
                const detail = failedSections.length ? " Failed sections: " + failedSections.join(", ") + "." : "";
                throw new Error("Save All: " + (typeof result.error === "string" ? result.error : "database verification failed (HTTP " + response.status + ").") + detail);
            }
            // The submitted draft is already the authoritative client state.
            // Replacing it with the API's normalized read-back here would trigger
            // the preview-update effect immediately after Save All and could echo
            // a stale React render snapshot over the live gizmo transform.
            setSaved((current) => ({ ...current, [characterId]: "All changes saved to the database." }));
        } catch (error) {
            setErrors((current) => ({ ...current, [characterId]: error instanceof Error ? error.message : "Unable to save all changes. Please try again." }));
        } finally { setSaving(null); }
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
                        {characters.length} {query ? "matching" : "random"} character{characters.length === 1 ? "" : "s"} shown{query ? "" : " · Use search to find any character"} · Select a character to expand its settings. Export includes every match, up to 10,000.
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
                                                <Button type="button" size="sm" variant="outline" onClick={() => openPreview(character)}>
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
                                                                    <label className="space-y-1 text-xs"><span>Attachment point</span><select value={item.attachmentPoint} onChange={(event) => updateEquipment(character.id, index, { attachmentPoint: event.target.value, ...(item.placement?.mode === "bone" ? { placement: { mode: "bone" } } : {}) })} className="h-9 w-full rounded-md border border-input bg-background px-2"><option value="left-hand">Left hand</option><option value="right-hand">Right hand</option><option value="left-forearm">Left forearm</option><option value="right-forearm">Right forearm</option><option value="back">Back</option><option value="chest">Chest</option><option value="head">Head</option><option value="custom">Custom bone</option></select></label>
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
                                                            {(character.appearanceConfig.referenceImages as Array<{ url?: string; notes?: string }>).slice(0, 4).map((image, index) => image.url ? (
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
                                                        <div className="rounded-md border border-dashed p-3">
                                                            <div className="flex flex-wrap items-center justify-between gap-3">
                                                                <div>
                                                                    <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">3D parts · Geometry and effects</p>
                                                                    <p className="mt-1 text-xs text-muted-foreground">All part settings now live inside the 3D preview. Select a part to edit its shape, attachment, transform, visibility, material, cape geometry, and effect behavior while seeing the result on the model.</p>
                                                                    <p className="mt-1 text-xs text-muted-foreground">{Array.isArray(readAppearanceConfig(character.id).customParts) ? readAppearanceConfig(character.id).customParts.length : 0} custom parts configured.</p>
                                                                </div>
                                                                <Button type="button" size="sm" onClick={() => openPreview(character, "part")}>Open 3D part editor</Button>
                                                            </div>
                                                        </div>
                                                        <details className="rounded-md border p-3">
                                                            <summary className="cursor-pointer text-sm font-semibold text-slate-700 dark:text-slate-200">Advanced configuration · Raw JSON</summary>
                                                            <p className="mb-2 mt-2 text-xs text-muted-foreground">Use this for costume pieces, armor, accessories, reference images, materials, and custom geometry not yet covered by the visual controls.</p>
                                                            <textarea
                                                                value={appearanceJson[character.id] ?? ""}
                                                                onChange={(event) => updateAppearanceJson((current) => ({ ...current, [character.id]: event.target.value.slice(0, 50000) }))}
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
                                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold hover:bg-muted/40 [&::-webkit-details-marker]:hidden"><span>Size Manipulation<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Optional character overrides for assigned Size-capable powers. Power defaults are never changed.</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground" /></summary>
                                            <div className="space-y-4 border-t p-3 sm:p-4" data-character-size-overrides={character.id}>
                                                {(() => {
                                                    const sizePowers = (character.powers ?? []).filter(isSizeCapablePower);
                                                    const overrideEntries = sizeOverrideDrafts[character.id] ?? [];
                                                    const unassignedOverrides = overrideEntries.filter((entry) => !sizePowers.some((power) => power.id === entry.powerId));
                                                    return <>
                                                        <p className="text-xs text-muted-foreground">Only assigned Size-capable powers appear here. Each value inherits its power default unless overridden. Normal scale is always 1.0×. Footprint is always one hex.</p>
                                                        {sizePowers.length ? sizePowers.map((power) => {
                                                            const override = getSizeManipulationOverride(overrideEntries, power.id);
                                                            const defaults = resolveSizeManipulationConfig(power.sizeManipulation ?? null);
                                                            const effective = resolveSizeManipulationConfig(power.sizeManipulation ?? null, override);
                                                            const previewKey = `${character.id}-${power.id}`;
                                                            return <div key={power.id} className="space-y-3 rounded-lg border p-3" data-character-size-power={power.id}>
                                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                                    <div>
                                                                        <p className="text-sm font-semibold">{power.name}</p>
                                                                        <p className="text-xs text-muted-foreground">Power ID: {power.id}</p>
                                                                    </div>
                                                                    <div className="flex flex-wrap gap-1.5">
                                                                        {(power.sizeManipulationModes ?? []).map((mode) => <Badge key={mode} variant="outline">{mode === "growth" ? "Growth action" : "Shrinking action"}</Badge>)}
                                                                        {!(power.sizeManipulationModes?.length) && <Badge variant="outline">No mapped actions</Badge>}
                                                                    </div>
                                                                </div>
                                                                <div className="grid gap-2 text-xs sm:grid-cols-2">
                                                                    <p className="rounded-md bg-muted/50 px-3 py-2"><strong>Power defaults:</strong> Growth {defaults.growthScale}× · Shrinking {defaults.shrinkingScale}× · {defaults.transitionDurationMs} ms</p>
                                                                    <p className="rounded-md bg-muted/50 px-3 py-2"><strong>Effective for this character:</strong> Growth {effective.growthScale}× · Shrinking {effective.shrinkingScale}× · {effective.transitionDurationMs} ms</p>
                                                                </div>
                                                                {override ? <div className="space-y-2">
                                                                    {SIZE_OVERRIDE_FIELDS.map((field) => {
                                                                        const overridden = override[field.key] !== undefined;
                                                                        return <div key={field.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">
                                                                            <label className="flex min-h-9 items-center gap-2 text-xs">
                                                                                <input type="checkbox" aria-label={`Use custom ${field.label.toLowerCase()} for ${power.name}`} checked={overridden} onChange={(event) => updateSizeOverrideField(character, power, field.key, event.target.checked)} />
                                                                                <span>{field.label}</span>
                                                                                {!overridden && <span className="text-muted-foreground">Inherited ({defaults[field.key]}{field.suffix})</span>}
                                                                            </label>
                                                                            <label className="space-y-1 text-xs">
                                                                                <input aria-label={`${field.label} override for ${power.name}`} type="number" min={field.min} max={field.max} step={field.step} disabled={!overridden} value={override[field.key] ?? effective[field.key]} onChange={(event) => updateSizeOverrideField(character, power, field.key, true, Number(event.target.value))} className="h-9 w-full rounded-md border border-input bg-background px-2 disabled:opacity-50" />
                                                                            </label>
                                                                        </div>;
                                                                    })}
                                                                </div> : <div className="flex flex-wrap items-center gap-2">
                                                                    <Button type="button" size="sm" variant="outline" onClick={() => addSizeOverride(character, power)}>Add character override</Button>
                                                                    <span className="text-xs text-muted-foreground">Currently inherits all power defaults.</span>
                                                                </div>}
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    {override && <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => removeSizeOverride(character, power.id)}>Remove override</Button>}
                                                                    <Button type="button" size="sm" variant="outline" onClick={() => setSizePreviewOpen((current) => ({ ...current, [previewKey]: !current[previewKey] }))}>{sizePreviewOpen[previewKey] ? "Hide size preview" : "Show size preview"}</Button>
                                                                </div>
                                                                {sizePreviewOpen[previewKey] && <SizeManipulationPreview
                                                                    growthScale={effective.growthScale}
                                                                    shrinkingScale={effective.shrinkingScale}
                                                                    transitionDurationMs={effective.transitionDurationMs}
                                                                    modelUrl={character.modelUrl || undefined}
                                                                    previewId={`character-size-preview-${previewKey}`}
                                                                    title={`${character.name} · ${power.name}`}
                                                                />}
                                                            </div>;
                                                        }) : <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No assigned Size-capable powers. Configure Size Manipulation in Powers Engine first. No override values are invented for existing characters.</p>}
                                                        {unassignedOverrides.length > 0 && <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                                                            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Overrides exist for powers that are not assigned or not Size-capable. Remove them before saving.</p>
                                                            {unassignedOverrides.map((entry) => <div key={entry.powerId} className="flex items-center justify-between gap-2 text-xs">
                                                                <span>Power ID {entry.powerId}</span>
                                                                <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => removeSizeOverride(character, entry.powerId)}>Remove override</Button>
                                                            </div>)}
                                                        </div>}
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <Button type="button" size="sm" onClick={() => void saveSizeOverrides(character)} disabled={saving !== null || (!sizePowers.length && !overrideEntries.length)}>Save size overrides</Button>
                                                            <span className="text-xs text-muted-foreground">Saving an override does not change the power defaults. Removing an override restores inheritance.</span>
                                                        </div>
                                                    </>;
                                                })()}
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
                            <div className="min-w-0"><p className="font-semibold">Live 3D preview</p><p className="text-xs text-muted-foreground">{previewCharacter.name} · {saved[previewCharacter.id] === "All changes saved to the database." ? "All changes saved" : saved[previewCharacter.id] && !errors[previewCharacter.id] ? saved[previewCharacter.id] : surfacePlacementActive ? "Placement mode — confirm or cancel" : "Unsaved editor changes"}</p></div>
                            <div className="flex items-center gap-2">
                                <span className="mr-1 hidden text-xs text-muted-foreground sm:inline">3D part:</span>
                                <select aria-label="Select 3D part to edit" value={previewCustomPartId} onFocus={activatePreviewPart} onPointerDown={activatePreviewPart} onChange={(event) => selectPreviewPart(event.target.value)} disabled={readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "").length === 0} className="h-9 max-w-44 rounded-md border border-input bg-background px-2 text-xs">
                                    <option value="">Select part…</option>
                                    {readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "").map((part) => <option key={part.id} value={part.id}>{part.label}</option>)}
                                </select>
                                <span className="mr-1 hidden text-xs text-muted-foreground sm:inline">Equipment:</span>
                                <select aria-label="Select equipment to edit" value={previewEquipmentIndex} onFocus={activatePreviewEquipment} onPointerDown={activatePreviewEquipment} onChange={(event) => { setPreviewEquipmentIndex(Number(event.target.value)); setPreviewActiveTarget("equipment"); }} disabled={previewEquipmentCount === 0} className="h-9 max-w-40 rounded-md border border-input bg-background px-2 text-xs">
                                    {previewEquipment.map((item, index) => <option key={item.objectId} value={index}>{libraryObjects.find((object) => object.id === item.objectId)?.name ?? item.objectId}</option>)}
                                </select>
                                <Button type="button" size="sm" variant={previewTransformMode === "position" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("position"); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: "position" }, HEROES_3D_COMBAT_ORIGIN); }}>↔ Move</Button>
                                <Button type="button" size="sm" variant={previewTransformMode === "rotation" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("rotation"); document.getElementById("character-appearance-preview-frame") && (document.getElementById("character-appearance-preview-frame") as HTMLIFrameElement).contentWindow?.postMessage({ type: "HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", mode: "rotation" }, HEROES_3D_COMBAT_ORIGIN); }}>⟳ Rotate</Button>
                                <Button type="button" size="sm" variant={previewTransformMode === "scale" ? "default" : "outline"} onClick={() => { setPreviewTransformMode("scale"); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_TRANSFORM_MODE", { mode: "scale" }); }}>⤢ Scale</Button>
                                <span className="mx-1 h-5 w-px bg-border" />
                                <Button type="button" size="sm" variant={previewTransformSpace === "local" ? "default" : "outline"} onClick={() => { setPreviewTransformSpace("local"); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_TRANSFORM_SPACE", { space: "local" }); }} title="Gizmo axes follow the selected part's parent bone">Local</Button>
                                <Button type="button" size="sm" variant={previewTransformSpace === "world" ? "default" : "outline"} onClick={() => { setPreviewTransformSpace("world"); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_TRANSFORM_SPACE", { space: "world" }); }} title="Gizmo axes follow the world">World</Button>
                                <span className="mx-1 h-5 w-px bg-border" />
                                <select aria-label="Preview motion" value={previewMotionMode} onChange={(event) => { const mode = event.target.value as PreviewMotionMode; setPreviewMotionMode(mode); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_MOTION", { mode }); }} className="h-8 rounded-md border border-input bg-background px-2 text-xs" title="Preview how the cape follows the character's motion">
                                    <option value="rest">Rest</option>
                                    <option value="idle">Idle</option>
                                    <option value="walk">Walk</option>
                                    <option value="run">Run</option>
                                    <option value="turn">Turn</option>
                                    <option value="flight">Flight</option>
                                </select>
                                <Button type="button" size="sm" variant="outline" onClick={() => applyAppearanceHistory(previewCharacter.id, "undo")} disabled={surfacePlacementActive || !(appearanceUndoRef.current[previewCharacter.id]?.length)} title="Undo last appearance or cape edit">Undo</Button>
                                <Button type="button" size="sm" variant="outline" onClick={() => applyAppearanceHistory(previewCharacter.id, "redo")} disabled={surfacePlacementActive || !(appearanceRedoRef.current[previewCharacter.id]?.length)} title="Redo appearance or cape edit">Redo</Button>
                                <Button type="button" size="sm" onClick={() => saveAllCharacter(previewCharacter)} disabled={saving !== null || surfacePlacementActive}>{saving === previewCharacter.id ? <><LoaderCircle className="size-4 animate-spin" /> Saving…</> : <><Check className="size-4" /> Save All</>}</Button>
                                <Button type="button" variant="outline" size="sm" onClick={closePreview}>Close preview</Button>
                            </div>
                        </div>
                        {(errors[previewCharacter.id] || saved[previewCharacter.id]) && (
                            <div role="status" aria-live="polite" className={"border-b px-4 py-2 text-xs " + (errors[previewCharacter.id] ? "border-red-500/40 bg-red-950/50 text-red-200" : "border-emerald-500/30 bg-emerald-950/30 text-emerald-200")}>
                                {errors[previewCharacter.id] || saved[previewCharacter.id]}
                            </div>
                        )}
                        {HEROES_3D_COMBAT_URL ? (
                            <div className="relative min-h-0 w-full flex-1 overflow-hidden bg-[#090f1b]">
                                <iframe id="character-appearance-preview-frame" title={`3D character preview: ${previewCharacter.name}`} src={`${HEROES_3D_COMBAT_URL}/?appearancePreview=1`} className="absolute inset-0 h-full w-full bg-[#090f1b]" style={{ overscrollBehavior: "none", touchAction: "none" }} allow="fullscreen" />
                                <PreviewRigInspector
                                    character={previewCharacter}
                                    draft={drafts[previewCharacter.id]}
                                    hasCustomModel={Boolean(previewCharacter.modelUrl)}
                                    onUpdateDraft={(key, value) => updateDraft(previewCharacter.id, key, value)}
                                    onUpdateProportion={(key, value) => updateProportion(previewCharacter.id, key, value)}
                                    onUpdateFloorOffset={(value) => {
                                        setDrafts((current) => ({ ...current, [previewCharacter.id]: { ...current[previewCharacter.id], floorOffset: value } }));
                                        setSaved((current) => ({ ...current, [previewCharacter.id]: "" }));
                                        setErrors((current) => ({ ...current, [previewCharacter.id]: "" }));
                                    }}
                                    onReset={() => reset(previewCharacter)}
                                />
                                <PreviewPartInspector
                                    part={selectedPreviewPart}
                                    livePreview={capePreview && capePreview.characterId === previewCharacter.id && capePreview.partId === selectedPreviewPart?.id ? { id: capePreview.id, label: capePreview.label } : null}
                                    onStartLivePreview={(label, patch) => {
                                        if (!selectedPreviewPart || previewCustomPartId !== selectedPreviewPart.id) return;
                                        startCapePreview(previewCharacter.id, String(selectedPreviewPart.id), label, patch);
                                    }}
                                    onUpdateLivePreview={updateCapePreview}
                                    onKeepLivePreview={keepCapePreview}
                                    onCancelLivePreview={(transactionId) => { cancelCapePreview(transactionId); }}
                                    parts={readPreviewCustomParts(appearanceJson[previewCharacter.id] ?? "")}
                                    selectedId={previewCustomPartId}
                                    onSelect={selectPreviewPart}
                                    onAdd={() => addCustomPart(previewCharacter.id)}
                                    onRemove={() => {
                                        const remaining = previewAppearanceParts.filter((part) => part.id !== previewCustomPartId);
                                        removeCustomPart(previewCharacter.id, selectedPreviewPartIndex);
                                        selectPreviewPart(remaining[0]?.id ?? "");
                                    }}
                                    onUpdate={(patch) => updateCustomPart(previewCharacter.id, selectedPreviewPartIndex, patch)}
                                    onStartSurfacePick={() => {
                                        // Surface picking edits the selected custom part, so make it the active preview target first.
                                        activatePreviewPart();
                                        setSurfacePlacementActive(true);
                                        postPreviewMessage("HEROES_APPEARANCE_PREVIEW_SURFACE_PICK_MODE", { enabled: true });
                                        setErrors((current) => ({ ...current, [previewCharacter.id]: "" }));
                                        setSaved((current) => ({ ...current, [previewCharacter.id]: "Direct Surface Placement: hover the model, click a visible surface to stage the part, then Confirm (Enter) or Cancel (Esc). Camera orbit is paused." }));
                                    }}
                                    onConfirmSurface={() => postPreviewMessage("HEROES_APPEARANCE_PREVIEW_SURFACE_CONFIRM")}
                                    onCancelSurface={() => postPreviewMessage("HEROES_APPEARANCE_PREVIEW_SURFACE_CANCEL")}
                                    availableRigNodes={availableRigNodes}
                                    rigNodes={rigNodes}
                                    previewReady={previewFrameReady}
                                    surfaceActive={surfacePlacementActive}
                                    transformSpace={previewTransformSpace}
                                    motionMode={previewMotionMode}
                                    onTransformSpaceChange={(space) => { setPreviewTransformSpace(space); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_TRANSFORM_SPACE", { space }); }}
                                    onMotionModeChange={(mode) => { setPreviewMotionMode(mode); postPreviewMessage("HEROES_APPEARANCE_PREVIEW_MOTION", { mode }); }}
                                    postPreview={postPreviewMessage}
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
