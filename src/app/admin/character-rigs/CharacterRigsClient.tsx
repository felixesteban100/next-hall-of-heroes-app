"use client";

import { useState } from "react";
import { Check, LoaderCircle, Search, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type RigConfig = { bodyType: "male" | "female"; bodySize: "small" | "normal" | "large" };
export type RigCharacter = {
    id: number;
    name: string;
    slug: string;
    gender: string;
    modelUrl: string;
    modelConfig: RigConfig | null;
};

type Props = { characters: RigCharacter[]; query: string };
type Draft = { bodyType: string; bodySize: string };

function inferredBodyType(gender: string) {
    const value = gender.trim().toLowerCase();
    return value === "male" || value === "female" ? value : "";
}

export function CharacterRigsClient({ characters, query }: Props) {
    const [drafts, setDrafts] = useState<Record<number, Draft>>(() => Object.fromEntries(
        characters.map((character) => [character.id, {
            bodyType: character.modelConfig?.bodyType ?? inferredBodyType(character.gender),
            bodySize: character.modelConfig?.bodySize ?? "normal",
        }])
    ));
    const [saved, setSaved] = useState<Record<number, string>>({});
    const [saving, setSaving] = useState<number | null>(null);
    const [errors, setErrors] = useState<Record<number, string>>({});

    function updateDraft(id: number, key: keyof Draft, value: string) {
        setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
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
                    modelConfig: { bodyType: draft.bodyType, bodySize: draft.bodySize },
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
                        Small, normal, and large presets adjust the proportions of the generic rig. A character-specific GLB always takes priority and is never modified here.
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
                                                        <option value="small">Small</option>
                                                        <option value="normal">Normal</option>
                                                        <option value="large">Large</option>
                                                    </select>
                                                </label>
                                            </div>
                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                <Button size="sm" onClick={() => save(character)} disabled={saving !== null}>
                                                    {saving === character.id
                                                        ? <><LoaderCircle className="size-4 animate-spin" /> Saving…</>
                                                        : <><Check className="size-4" /> Save settings</>}
                                                </Button>
                                                {character.modelConfig && (
                                                    <Button size="sm" variant="outline" onClick={() => reset(character)} disabled={saving !== null}>
                                                        Reset to automatic
                                                    </Button>
                                                )}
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
