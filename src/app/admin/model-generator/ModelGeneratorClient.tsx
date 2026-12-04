"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight, ClipboardList, Download, Layers3, LoaderCircle, Plus, Search, Trash2, Users, WandSparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type CharacterOption = {
    id: number;
    name: string;
    slug: string;
    characterType: string;
    image: string;
    modelUrl?: string;
};

type GenerationRecord = {
    stage: "preparing" | "image_processing" | "model_processing" | "ready" | "failed";
    imageTaskId?: string;
    modelTaskId?: string;
    progress?: number;
    error?: string;
};

type DraftBatch = {
    id: string;
    createdAt: string;
    characters: CharacterOption[];
    generations?: Record<number, GenerationRecord>;
};

type Props = {
    characters: CharacterOption[];
    total: number;
    page: number;
    pageSize: number;
    query: string;
    status: "all" | "missing" | "assigned";
    totalCharacters: number;
    assignedCharacters: number;
};

const STORAGE_KEY = "heroes-model-generator-draft-batches-v1";

export function ModelGeneratorClient({
    characters,
    total,
    page,
    pageSize,
    query,
    status,
    totalCharacters,
    assignedCharacters,
}: Props) {
    const [selected, setSelected] = useState<number[]>([]);
    const [batchSize, setBatchSize] = useState<10 | 20>(10);
    const [batches, setBatches] = useState<DraftBatch[]>([]);
    const [hydrated, setHydrated] = useState(false);
    const [runningBatchId, setRunningBatchId] = useState<string | null>(null);

    useEffect(() => {
        setSelected([]);
    }, [characters]);

    useEffect(() => {
        try {
            const saved = window.localStorage.getItem(STORAGE_KEY);
            if (saved) {
                const parsed = JSON.parse(saved) as DraftBatch[];
                if (Array.isArray(parsed)) setBatches(parsed);
            }
        } catch {
            // Ignore an invalid local draft and let the user start a fresh queue.
        }
        setHydrated(true);
    }, []);

    useEffect(() => {
        if (hydrated) {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(batches));
        }
    }, [batches, hydrated]);

    const selectedOnPage = useMemo(
        () => characters.filter((character) => selected.includes(character.id)),
        [characters, selected]
    );

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const queuedIds = useMemo(
        () => new Set(batches.flatMap((batch) => batch.characters.map((character) => character.id))),
        [batches]
    );

    const selectableCharacters = characters.filter((character) => Boolean(character.modelUrl?.trim()));

    function toggleCharacter(id: number) {
        const character = characters.find((item) => item.id === id);
        if (!character?.modelUrl?.trim()) return;
        setSelected((current) => current.includes(id)
            ? current.filter((value) => value !== id)
            : [...current, id]);
    }

    function toggleVisible() {
        const visibleIds = selectableCharacters.map((character) => character.id);
        const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
        setSelected((current) => allSelected
            ? current.filter((id) => !visibleIds.includes(id))
            : Array.from(new Set([...current, ...visibleIds])));
    }

    function createBatch() {
        const available = selectedOnPage.filter((character) => Boolean(character.modelUrl?.trim()) && !queuedIds.has(character.id));
        const batchCharacters = available.slice(0, batchSize);
        if (!batchCharacters.length) return;

        setBatches((current) => [{
            id: `draft-${Date.now()}`,
            createdAt: new Date().toISOString(),
            characters: batchCharacters,
        }, ...current]);
        setSelected((current) => current.filter((id) => !batchCharacters.some((character) => character.id === id)));
    }

    function removeBatch(batchId: string) {
        setBatches((current) => current.filter((batch) => batch.id !== batchId));
    }

    function updateGeneration(batchId: string, characterId: number, generation: GenerationRecord) {
        setBatches((current) => current.map((batch) => batch.id === batchId
            ? { ...batch, generations: { ...batch.generations, [characterId]: generation } }
            : batch));
    }

    async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
        const response = await fetch(url, { ...init, credentials: "same-origin" });
        const payload = await response.json().catch(() => ({})) as T & { error?: string };
        if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
        return payload;
    }

    async function waitForTask(url: string, maxAttempts: number) {
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const task = await requestJson<{
                status: string;
                progress: number;
                taskError?: string | null;
            }>(url);

            if (task.status === "SUCCEEDED") return task;
            if (task.status === "FAILED" || task.status === "CANCELED") {
                throw new Error(task.taskError || `Meshy task ${task.status.toLowerCase()}.`);
            }
            await new Promise((resolve) => window.setTimeout(resolve, 5000));
        }
        throw new Error("Generation is taking longer than expected. Retry this character.");
    }

    async function generateCharacter(
        batchId: string,
        character: CharacterOption,
        previous?: GenerationRecord
    ) {
        try {
            let imageTaskId = previous?.stage === "image_processing" || previous?.stage === "model_processing"
                ? previous.imageTaskId
                : undefined;
            let modelTaskId = previous?.stage === "model_processing"
                ? previous.modelTaskId
                : undefined;

            if (modelTaskId) {
                await waitForTask(
                    `/api/admin/model-generator/model-task/${encodeURIComponent(modelTaskId)}`,
                    90
                );
            } else {
                if (!imageTaskId) {
                    updateGeneration(batchId, character.id, { stage: "preparing", progress: 0 });
                    const imageTask = await requestJson<{ taskId: string }>(
                        "/api/admin/model-generator/image-task",
                        {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ characterId: character.id }),
                        }
                    );
                    imageTaskId = imageTask.taskId;
                    updateGeneration(batchId, character.id, {
                        stage: "image_processing",
                        imageTaskId,
                        progress: 0,
                    });
                }

                await waitForTask(
                    `/api/admin/model-generator/image-task/${encodeURIComponent(imageTaskId)}`,
                    60
                );

                const modelTask = await requestJson<{ taskId: string }>(
                    "/api/admin/model-generator/model-task",
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ imageTaskId }),
                    }
                );
                modelTaskId = modelTask.taskId;
                updateGeneration(batchId, character.id, {
                    stage: "model_processing",
                    imageTaskId,
                    modelTaskId,
                    progress: 0,
                });

                await waitForTask(
                    `/api/admin/model-generator/model-task/${encodeURIComponent(modelTaskId)}`,
                    90
                );
            }

            updateGeneration(batchId, character.id, {
                stage: "ready",
                imageTaskId,
                modelTaskId,
                progress: 100,
            });
        } catch (error) {
            updateGeneration(batchId, character.id, {
                stage: "failed",
                error: error instanceof Error ? error.message : "Generation failed.",
            });
        }
    }

    async function startSingleCharacterGeneration(batchId: string, characterId: number) {
        const batch = batches.find((item) => item.id === batchId);
        const character = batch?.characters.find((item) => item.id === characterId);
        if (!batch || !character || runningBatchId || batch.generations?.[characterId]?.stage === "ready") return;

        setRunningBatchId(batchId);
        try {
            await generateCharacter(batchId, character, batch.generations?.[characterId]);
        } finally {
            setRunningBatchId(null);
        }
    }

    async function startBatchGeneration(batchId: string) {
        const batch = batches.find((item) => item.id === batchId);
        if (!batch || runningBatchId) return;

        setRunningBatchId(batchId);
        try {
            for (const character of batch.characters) {
                const previous = batch.generations?.[character.id];
                if (previous?.stage === "ready") continue;
                await generateCharacter(batchId, character, previous);
            }
        } finally {
            setRunningBatchId(null);
        }
    }

    const selectedAvailableCount = selectedOnPage.filter((character) => Boolean(character.modelUrl?.trim()) && !queuedIds.has(character.id)).length;

    return (
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
            <header className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Layers3 className="size-4" />
                    Hall of Heroes / Administration
                </div>
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-semibold tracking-tight">Character Model Generator</h1>
                        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                            Prepare character batches, generate unified cartoon-style reference images and GLB models with Meshy, then download approved files to your computer.
                        </p>
                    </div>
                    <Badge variant="outline" className="h-6">Phase 1 · Batch preparation</Badge>
                </div>
            </header>

            <section className="grid gap-3 sm:grid-cols-3">
                <Card>
                    <CardContent className="flex items-center justify-between p-4">
                        <div>
                            <p className="text-sm text-muted-foreground">Characters in database</p>
                            <p className="mt-1 text-2xl font-semibold tabular-nums">{totalCharacters.toLocaleString()}</p>
                        </div>
                        <Users className="size-5 text-muted-foreground" />
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="flex items-center justify-between p-4">
                        <div>
                            <p className="text-sm text-muted-foreground">Already assigned a model</p>
                            <p className="mt-1 text-2xl font-semibold tabular-nums">{assignedCharacters.toLocaleString()}</p>
                        </div>
                        <Check className="size-5 text-emerald-500" />
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="flex items-center justify-between p-4">
                        <div>
                            <p className="text-sm text-muted-foreground">Draft batches on this browser</p>
                            <p className="mt-1 text-2xl font-semibold tabular-nums">{batches.length}</p>
                        </div>
                        <ClipboardList className="size-5 text-muted-foreground" />
                    </CardContent>
                </Card>
            </section>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,0.9fr)]">
                <Card>
                    <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <CardTitle>Choose characters</CardTitle>
                                <CardDescription className="mt-1">
                                    Search the roster and select characters for a generation batch.
                                </CardDescription>
                            </div>
                            <Badge variant="secondary">{total.toLocaleString()} results</Badge>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <form className="grid gap-2 sm:grid-cols-[1fr_160px_auto]" action="/admin/model-generator" method="get">
                            <div className="relative">
                                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                                <Input name="q" defaultValue={query} placeholder="Search character name…" className="pl-9" />
                            </div>
                            <select
                                name="status"
                                defaultValue={status}
                                className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm"
                            >
                                <option value="all">All characters</option>
                                <option value="missing">Missing model</option>
                                <option value="assigned">Model assigned</option>
                            </select>
                            <Button type="submit" variant="secondary"><Search className="size-4" /> Search</Button>
                        </form>

                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2">
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="checkbox"
                                    checked={selectableCharacters.length > 0 && selectableCharacters.every((character) => selected.includes(character.id))}
                                    onChange={toggleVisible}
                                    className="size-4 accent-primary"
                                />
                                Select all {selectableCharacters.length} eligible characters on this page
                            </label>
                            <span className="text-xs text-muted-foreground">{selectedOnPage.filter((character) => selected.includes(character.id) && Boolean(character.modelUrl?.trim())).length} selected on this page</span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                            {characters.map((character) => {
                                const isSelected = selected.includes(character.id);
                                const isQueued = queuedIds.has(character.id);
                                const hasModel = Boolean(character.modelUrl?.trim());
                                return (
                                    <button
                                        type="button"
                                        key={character.id}
                                        onClick={() => toggleCharacter(character.id)}
                                        disabled={isQueued || !hasModel}
                                        className={`flex min-w-0 items-center gap-3 rounded-xl border p-2 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60 ${isSelected ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border"}`}
                                    >
                                        <span className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                                            {character.image ? (
                                                // eslint-disable-next-line @next/next/no-img-element
                                                <img src={character.image} alt="" className="size-full object-cover" loading="lazy" />
                                            ) : (
                                                <span className="flex size-full items-center justify-center text-xs text-muted-foreground">No image</span>
                                            )}
                                            <span className={`absolute right-1 top-1 flex size-4 items-center justify-center rounded-full ${isSelected ? "bg-primary text-primary-foreground" : "bg-background/90 text-transparent"}`}>
                                                <Check className="size-3" />
                                            </span>
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium">{character.name}</span>
                                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                                #{character.id} · {character.characterType || "Unclassified"}
                                            </span>
                                            <span className="mt-1 block">
                                                {isQueued
                                                    ? <Badge variant="secondary">In draft batch</Badge>
                                                    : hasModel
                                                        ? <Badge variant="outline">Model assigned · Selectable</Badge>
                                                        : <Badge variant="outline">No model URL · Not selectable</Badge>}
                                            </span>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

                        {characters.length === 0 && (
                            <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
                                No characters match these filters.
                            </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                            <p className="text-xs text-muted-foreground">
                                Page {page} of {totalPages}
                            </p>
                            <div className="flex items-center gap-2">
                                <Button variant="outline" size="sm" disabled={page <= 1} asChild>
                                    <Link href={page <= 2 ? buildHref(query, status, 1) : buildHref(query, status, page - 1)}>
                                        <ChevronLeft className="size-4" /> Previous
                                    </Link>
                                </Button>
                                <Button variant="outline" size="sm" disabled={page >= totalPages} asChild>
                                    <Link href={buildHref(query, status, page + 1)}>
                                        Next <ChevronRight className="size-4" />
                                    </Link>
                                </Button>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/40 p-3">
                            <div className="flex items-center gap-2">
                                <label htmlFor="batch-size" className="text-sm font-medium">Batch size</label>
                                <select
                                    id="batch-size"
                                    value={batchSize}
                                    onChange={(event) => setBatchSize(Number(event.target.value) as 10 | 20)}
                                    className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
                                >
                                    <option value={10}>10 characters</option>
                                    <option value={20}>20 characters</option>
                                </select>
                            </div>
                            <Button onClick={createBatch} disabled={selectedAvailableCount === 0}>
                                <Plus className="size-4" /> Create draft batch ({Math.min(selectedAvailableCount, batchSize)})
                            </Button>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Draft batches</CardTitle>
                        <CardDescription>
                            These are saved in this browser only. No AI credits are used and MongoDB is not changed.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {!hydrated && <p className="text-sm text-muted-foreground">Loading local drafts…</p>}
                        {hydrated && batches.length === 0 && (
                            <div className="rounded-xl border border-dashed p-8 text-center">
                                <ClipboardList className="mx-auto size-8 text-muted-foreground" />
                                <p className="mt-3 text-sm font-medium">No batches yet</p>
                                <p className="mt-1 text-xs text-muted-foreground">Select characters and create your first draft batch.</p>
                            </div>
                        )}
                        {batches.map((batch, index) => (
                            <div key={batch.id} className="rounded-xl border p-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <p className="text-sm font-semibold">Batch {batches.length - index}</p>
                                            <Badge variant="outline">Draft</Badge>
                                        </div>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {batch.characters.length} characters · {new Date(batch.createdAt).toLocaleString()}
                                        </p>
                                    </div>
                                    <Button variant="ghost" size="icon" aria-label="Delete draft batch" onClick={() => removeBatch(batch.id)}>
                                        <Trash2 className="size-4" />
                                    </Button>
                                </div>
                                <div className="mt-3 flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        onClick={() => startBatchGeneration(batch.id)}
                                        disabled={runningBatchId !== null || batch.characters.every((character) => batch.generations?.[character.id]?.stage === "ready")}
                                    >
                                        {runningBatchId === batch.id
                                            ? <><LoaderCircle className="size-4 animate-spin" /> Generating batch…</>
                                            : <><WandSparkles className="size-4" /> Generate with Meshy</>}
                                    </Button>
                                    {batch.characters.every((character) => batch.generations?.[character.id]?.stage === "ready") && (
                                        <Badge variant="secondary">All models ready</Badge>
                                    )}
                                </div>
                                <div className="mt-3 space-y-2">
                                    {batch.characters.map((character) => {
                                        const generation = batch.generations?.[character.id];
                                        return (
                                            <div key={character.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
                                                <div className="min-w-0">
                                                    <p className="truncate text-xs font-medium">{character.name}</p>
                                                    <p className="text-xs text-muted-foreground">
                                                        {!generation ? "Waiting to generate" :
                                                            generation.stage === "preparing" ? "Preparing reference image…" :
                                                            generation.stage === "image_processing" ? "Creating cartoon reference image…" :
                                                            generation.stage === "model_processing" ? "Generating 3D model…" :
                                                            generation.stage === "ready" ? "GLB ready to download" :
                                                            generation.error || "Generation failed"}
                                                    </p>
                                                </div>
                                                {generation?.stage === "ready" && generation.modelTaskId ? (
                                                    <a
                                                        href={`/api/admin/model-generator/download/${encodeURIComponent(generation.modelTaskId)}`}
                                                        download={`${character.slug || character.name}.glb`}
                                                        className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-background"
                                                    >
                                                        <Download className="size-3.5" /> Download GLB
                                                    </a>
                                                ) : (
                                                    <div className="flex items-center gap-2">
                                                        {generation?.stage === "failed" && (
                                                            <Badge variant="destructive">Failed</Badge>
                                                        )}
                                                        {generation && generation.stage !== "failed" && (
                                                            <Badge variant="secondary">{generation.stage.replace("_", " ")}</Badge>
                                                        )}
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            disabled={runningBatchId !== null}
                                                            onClick={() => startSingleCharacterGeneration(batch.id, character.id)}
                                                        >
                                                            {generation?.stage === "failed" ? "Retry" : "Generate"}
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                        {batches.length > 0 && (
                            <Button variant="outline" className="w-full" onClick={() => setBatches([])}>
                                Clear all draft batches
                            </Button>
                        )}
                    </CardContent>
                </Card>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                <p className="font-medium">Prototype safety note</p>
                <p className="mt-1 text-muted-foreground">
                    Generation uses Meshy API credits: currently about 18 credits per character (3 for reference-image preparation + 15 for textured Smart Topology), or about 180 credits for 10 characters. Download each GLB promptly: Meshy deletes API-generated assets after 3 days. Files download to your computer; this pilot does not upload files to cloud storage or change character records in MongoDB. Failed characters can be retried.
                </p>
            </div>
        </div>
    );
}

function buildHref(query: string, status: string, page: number) {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (status !== "all") params.set("status", status);
    params.set("page", String(page));
    return `/admin/model-generator?${params.toString()}`;
}
