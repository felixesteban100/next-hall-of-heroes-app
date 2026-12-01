"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight, ClipboardList, Layers3, Plus, Search, Trash2, Users } from "lucide-react";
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

type DraftBatch = {
    id: string;
    createdAt: string;
    characters: CharacterOption[];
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

    function toggleCharacter(id: number) {
        setSelected((current) => current.includes(id)
            ? current.filter((value) => value !== id)
            : [...current, id]);
    }

    function toggleVisible() {
        const visibleIds = characters.map((character) => character.id);
        const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
        setSelected((current) => allSelected
            ? current.filter((id) => !visibleIds.includes(id))
            : Array.from(new Set([...current, ...visibleIds])));
    }

    function createBatch() {
        const available = selectedOnPage.filter((character) => !queuedIds.has(character.id));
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

    const selectedAvailableCount = selectedOnPage.filter((character) => !queuedIds.has(character.id)).length;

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
                            Prepare character batches for the unified cartoon 3D model pipeline.
                            Generation and database updates are intentionally not enabled yet.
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
                                    checked={characters.length > 0 && characters.every((character) => selected.includes(character.id))}
                                    onChange={toggleVisible}
                                    className="size-4 accent-primary"
                                />
                                Select all {characters.length} on this page
                            </label>
                            <span className="text-xs text-muted-foreground">{selected.length} selected on this page</span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                            {characters.map((character) => {
                                const isSelected = selected.includes(character.id);
                                const isQueued = queuedIds.has(character.id);
                                return (
                                    <button
                                        type="button"
                                        key={character.id}
                                        onClick={() => toggleCharacter(character.id)}
                                        disabled={isQueued}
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
                                                    : character.modelUrl
                                                        ? <Badge variant="outline">Model assigned</Badge>
                                                        : <Badge variant="outline">Needs model</Badge>}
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
                                <div className="mt-3 flex flex-wrap gap-1.5">
                                    {batch.characters.map((character) => (
                                        <Badge key={character.id} variant="secondary">{character.name}</Badge>
                                    ))}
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
                    This first milestone only reads public character records and stores draft selections in your browser.
                    Generation, file uploads, and database writes will be added behind server-side admin protection.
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
