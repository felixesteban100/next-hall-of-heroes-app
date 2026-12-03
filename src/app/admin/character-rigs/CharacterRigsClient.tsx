"use client";

import { useState } from "react";
import { Check, LoaderCircle, Search, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type BodySize = "tiny" | "small" | "normal" | "large";
type ProportionKey = "stature" | "torsoWidth" | "shoulderWidth" | "hipWidth" | "armLength" | "legLength" | "headScale" | "neckWidth" | "handScale" | "footScale";
type ProportionValues = Record<ProportionKey, number>;
type RigConfig = { bodyType: "male" | "female"; bodySize: BodySize; proportions?: Partial<ProportionValues> };

const SIZE_DEFAULTS: Record<BodySize, ProportionValues> = {
    tiny: { stature: 0.72, torsoWidth: 0.82, shoulderWidth: 0.82, hipWidth: 0.84, armLength: 0.88, legLength: 0.84, headScale: 1, neckWidth: 1, handScale: 1, footScale: 1 },
    small: { stature: 0.86, torsoWidth: 0.9, shoulderWidth: 0.9, hipWidth: 0.92, armLength: 0.94, legLength: 0.92, headScale: 1, neckWidth: 1, handScale: 1, footScale: 1 },
    normal: { stature: 1, torsoWidth: 1, shoulderWidth: 1, hipWidth: 1, armLength: 1, legLength: 1, headScale: 1, neckWidth: 1, handScale: 1, footScale: 1 },
    large: { stature: 1.25, torsoWidth: 1.14, shoulderWidth: 1.14, hipWidth: 1.12, armLength: 1.1, legLength: 1.12, headScale: 1, neckWidth: 1, handScale: 1, footScale: 1 },
};

const PROPORTION_CONTROLS: { key: ProportionKey; label: string }[] = [
    { key: "stature", label: "Overall stature" },
    { key: "torsoWidth", label: "Torso width" },
    { key: "shoulderWidth", label: "Shoulder width" },
    { key: "hipWidth", label: "Hip width" },
    { key: "armLength", label: "Arm length" },
    { key: "legLength", label: "Leg length" },
    { key: "headScale", label: "Head size" },
    { key: "neckWidth", label: "Neck width" },
    { key: "handScale", label: "Hand size" },
    { key: "footScale", label: "Foot size" },
];
export type RigCharacter = {
    id: number;
    name: string;
    slug: string;
    gender: string;
    modelUrl: string;
    modelConfig: RigConfig | null;
};

type Props = { characters: RigCharacter[]; query: string };
type Draft = { bodyType: string; bodySize: string; proportions: Partial<ProportionValues> };

function inferredBodyType(gender: string) {
    const value = gender.trim().toLowerCase();
    return value === "male" || value === "female" ? value : "";
}

export function CharacterRigsClient({ characters, query }: Props) {
    const [drafts, setDrafts] = useState<Record<number, Draft>>(() => Object.fromEntries(
        characters.map((character) => [character.id, {
            bodyType: character.modelConfig?.bodyType ?? inferredBodyType(character.gender),
            bodySize: character.modelConfig?.bodySize ?? "normal",
            proportions: character.modelConfig?.proportions ?? {},
        }])
    ));
    const [saved, setSaved] = useState<Record<number, string>>({});
    const [saving, setSaving] = useState<number | null>(null);
    const [errors, setErrors] = useState<Record<number, string>>({});

    function updateDraft(id: number, key: "bodyType" | "bodySize", value: string) {
        setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
        setSaved((current) => ({ ...current, [id]: "" }));
        setErrors((current) => ({ ...current, [id]: "" }));
    }

    function updateProportion(id: number, key: ProportionKey, value: number) {
        setDrafts((current) => ({ ...current, [id]: { ...current[id], proportions: { ...current[id]?.proportions, [key]: value } } }));
        setSaved((current) => ({ ...current, [id]: "" }));
        setErrors((current) => ({ ...current, [id]: "" }));
    }

    async function save(character: RigCharacter) {
        const draft = drafts[character.id];
        if (!draft.bodyType || !draft.bodySize) {
            setErrors((current) => ({ ...current, [character.id]: "Choose a base rig and body size." }));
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
                    modelConfig: { bodyType: draft.bodyType, bodySize: draft.bodySize, proportions: draft.proportions },
                }),
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to save.");
            setSaved((current) => ({ ...current, [character.id]: "Saved" }));
        } catch (error) {
            setErrors((current) => ({
                ...current,
                [character.id]: error instanceof Error ? error.message : "Unable to save.",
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
                    proportions: {},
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
                    Choose a reusable base rig, body-size preset, and individual body proportions for each character.
                    Characters without an override continue to use the automatic gender-based default.
                </p>
            </header>

            <Card>
                <CardHeader>
                    <CardTitle>Generic rig settings</CardTitle>
                    <CardDescription>
                        Size presets provide a starting point; sliders let you customize all major proportions. A character-specific GLB always takes priority and is never modified here.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <form action="/admin/character-rigs" method="get" className="flex gap-2">
                        <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                            <Input name="q" defaultValue={query} placeholder="Search characters…" className="pl-9" />
                        </div>
                        <Button type="submit" variant="secondary">Search</Button>
                    </form>

                    <div className="space-y-3">
                        {characters.map((character) => {
                            const draft = drafts[character.id] ?? {
                                bodyType: inferredBodyType(character.gender),
                                bodySize: "normal",
                                proportions: {},
                            };
                            const hasCustomModel = Boolean(character.modelUrl.trim());
                            return (
                                <div key={character.id} className="rounded-xl border p-3 sm:p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="font-medium">{character.name}</p>
                                            <p className="text-xs text-muted-foreground">#{character.id} · Gender: {character.gender || "Unknown"}</p>
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            {hasCustomModel
                                                ? <Badge variant="secondary">Custom GLB takes priority</Badge>
                                                : character.modelConfig
                                                    ? <Badge variant="outline">Manual override</Badge>
                                                    : <Badge variant="outline">Automatic default</Badge>}
                                        </div>
                                    </div>

                                    {hasCustomModel ? (
                                        <p className="mt-3 text-sm text-muted-foreground">
                                            This character has its own model file. Its generic rig settings are intentionally disabled so the custom model stays unchanged.
                                        </p>
                                    ) : (
                                        <>
                                            <div className="mt-4 grid gap-3 sm:grid-cols-2">
                                                <label className="space-y-1.5 text-sm">
                                                    <span className="font-medium">Base rig</span>
                                                    <select
                                                        value={draft.bodyType}
                                                        onChange={(event) => updateDraft(character.id, "bodyType", event.target.value)}
                                                        className="h-9 w-full rounded-lg border border-input bg-background px-3"
                                                    >
                                                        <option value="">Select manually</option>
                                                        <option value="male">Male</option>
                                                        <option value="female">Female</option>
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
                                            <section className="mt-5 rounded-lg border p-3 sm:p-4">
                                                <div className="mb-3 flex items-center justify-between gap-2">
                                                    <div>
                                                        <h3 className="text-sm font-medium">Custom proportions</h3>
                                                        <p className="text-xs text-muted-foreground">Values are multipliers. The size preset supplies defaults; custom slider values override individual proportions.</p>
                                                    </div>
                                                </div>
                                                <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                                                    {PROPORTION_CONTROLS.map(({ key, label }) => {
                                                        const value = draft.proportions[key] ?? SIZE_DEFAULTS[draft.bodySize as BodySize]?.[key] ?? 1;
                                                        return (
                                                            <label key={key} className="space-y-1.5 text-sm">
                                                                <span className="flex items-center justify-between gap-2">
                                                                    <span className="font-medium">{label}</span>
                                                                    <span className="tabular-nums text-xs text-muted-foreground">{Math.round(value * 100)}%</span>
                                                                </span>
                                                                <input
                                                                    type="range"
                                                                    min="0.5"
                                                                    max="1.5"
                                                                    step="0.05"
                                                                    value={value}
                                                                    onChange={(event) => updateProportion(character.id, key, Number(event.target.value))}
                                                                    className="w-full accent-primary"
                                                                />
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            </section>
                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                <Button size="sm" onClick={() => save(character)} disabled={saving !== null}>
                                                    {saving === character.id
                                                        ? <><LoaderCircle className="size-4 animate-spin" /> Saving…</>
                                                        : <><Check className="size-4" /> Save settings</>}
                                                </Button>
                                                <Button size="sm" variant="outline" onClick={() => reset(character)} disabled={saving !== null}>
                                                    Reset to automatic
                                                </Button>
                                                {saved[character.id] && <span className="text-xs text-emerald-600">{saved[character.id]}</span>}
                                                {errors[character.id] && <span className="text-xs text-destructive">{errors[character.id]}</span>}
                                            </div>
                                        </>
                                    )}
                                </div>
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
        </main>
    );
}
