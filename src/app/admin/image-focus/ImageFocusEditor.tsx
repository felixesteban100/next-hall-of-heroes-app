"use client";

import Image from "next/image";
import { useMemo, useRef, useState } from "react";
import { Check, LoaderCircle, RotateCcw, Search, ZoomIn, ZoomOut } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type ImageFocusCharacter = {
    id: number;
    name: string;
    slug: string;
    image: string;
    imageFocus: string;
};

function parseFocus(value: string) {
    const parts = value.trim().split(/\s+/);
    const x = Number.parseFloat(parts[0] ?? "");
    const y = Number.parseFloat(parts[1] ?? "");
    const zoom = Number.parseFloat(parts[2] ?? "");
    return {
        x: Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 50,
        y: Number.isFinite(y) ? Math.max(0, Math.min(100, y)) : 18,
        zoom: Number.isFinite(zoom) ? Math.max(1, Math.min(4, zoom)) : 1,
    };
}

const INITIAL_RANDOM_CHARACTERS = 10;
const CHARACTER_LIST_PAGE_SIZE = 10;

export function ImageFocusEditor({ characters, initialCharacterOrder }: { characters: ImageFocusCharacter[]; initialCharacterOrder: number[] }) {
    const charactersById = useMemo(() => new Map(characters.map(character => [character.id, character])), [characters]);
    const orderedCharacters = useMemo(() => {
        const ordered: ImageFocusCharacter[] = [];
        const seen = new Set<number>();
        for (const id of initialCharacterOrder) {
            const character = charactersById.get(id);
            if (!character || seen.has(character.id)) continue;
            seen.add(character.id);
            ordered.push(character);
        }
        for (const character of characters) {
            if (seen.has(character.id)) continue;
            seen.add(character.id);
            ordered.push(character);
        }
        return ordered;
    }, [characters, charactersById, initialCharacterOrder]);
    const initialSelected = orderedCharacters[0] ?? characters[0] ?? null;
    const [query, setQuery] = useState("");
    const [visibleCount, setVisibleCount] = useState(INITIAL_RANDOM_CHARACTERS);
    const [selectedId, setSelectedId] = useState<number | null>(initialSelected?.id ?? null);
    const [draft, setDraft] = useState(() => parseFocus(initialSelected?.imageFocus ?? ""));
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState("");
    const stageRef = useRef<HTMLDivElement>(null);

    const searchTerm = query.trim().toLowerCase();
    const filtered = useMemo(() => {
        return searchTerm ? characters.filter((character) =>
            character.name.toLowerCase().includes(searchTerm) || String(character.id) === searchTerm
        ) : orderedCharacters;
    }, [characters, orderedCharacters, searchTerm]);
    const visibleCharacters = filtered.slice(0, visibleCount);
    const hasMoreCharacters = visibleCharacters.length < filtered.length;

    const selected = characters.find((character) => character.id === selectedId) ?? null;

    const chooseCharacter = (character: ImageFocusCharacter) => {
        setSelectedId(character.id);
        setDraft(parseFocus(character.imageFocus));
        setMessage("");
    };

    const setPoint = (event: React.MouseEvent<HTMLDivElement>) => {
        const bounds = stageRef.current?.getBoundingClientRect();
        if (!bounds) return;
        setDraft((current) => ({
            ...current,
            x: Math.round(Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100))),
            y: Math.round(Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100))),
        }));
    };

    const focusString = draft.zoom > 1
        ? `${draft.x}% ${draft.y}% ${draft.zoom.toFixed(2)}`
        : `${draft.x}% ${draft.y}%`;

    const save = async () => {
        if (!selected) return;
        setSaving(true);
        setMessage("");
        try {
            const response = await fetch("/api/admin/image-focus", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ characterId: selected.id, imageFocus: focusString }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to save image focus.");
            selected.imageFocus = focusString;
            setMessage("Saved directly to MongoDB.");
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Unable to save image focus.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-8">
            <header>
                <h1 className="text-2xl font-bold tracking-tight">Character Image Focus</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                    Select a character, click the image to set its focal point, adjust zoom, and save imageFocus directly to MongoDB.
                </p>
            </header>

            <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
                <aside className="overflow-hidden rounded-xl border bg-card">
                    <div className="border-b p-3">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(INITIAL_RANDOM_CHARACTERS); }} placeholder="Search name or ID..." className="pl-9" />
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">Showing {visibleCharacters.length.toLocaleString()} of {filtered.length.toLocaleString()} character{filtered.length === 1 ? "" : "s"}{searchTerm ? " matching" : ""}</p>
                    </div>
                    <div className="max-h-[70vh] overflow-y-auto">
                        {visibleCharacters.map((character) => (
                            <button key={character.id} type="button" onClick={() => chooseCharacter(character)}
                                className={`flex w-full items-center gap-3 border-b p-2.5 text-left transition-colors hover:bg-muted ${selectedId === character.id ? "bg-muted" : ""}`}>
                                <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-muted">
                                    <Image src={character.image} alt="" fill unoptimized sizes="48px" className="object-cover" />
                                </div>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{character.name}</span>
                                    <span className="text-xs text-muted-foreground">ID {character.id}</span>
                                </span>
                                {selectedId === character.id && <Check className="h-4 w-4 text-primary" />}
                            </button>
                        ))}
                        {hasMoreCharacters && <button type="button" onClick={() => setVisibleCount((count) => count + CHARACTER_LIST_PAGE_SIZE)} className="w-full p-2.5 text-sm text-muted-foreground hover:bg-muted">Load more characters ({filtered.length - visibleCharacters.length} remaining)</button>}
                        {!filtered.length && <p className="p-6 text-center text-sm text-muted-foreground">No matching characters.</p>}
                    </div>
                </aside>

                {selected ? (
                    <section className="min-w-0 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h2 className="text-lg font-semibold">{selected.name}</h2>
                                <p className="text-xs text-muted-foreground">Character ID: {selected.id} · {selected.slug}</p>
                            </div>
                            <span className="rounded-md border px-2.5 py-1 font-mono text-xs">{focusString}</span>
                        </div>

                        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_220px]">
                            <div className="space-y-2">
                                <div ref={stageRef} onClick={setPoint}
                                    className="relative h-[min(68vh,680px)] min-h-[360px] cursor-crosshair overflow-hidden rounded-xl border bg-neutral-950">
                                    <Image src={selected.image} alt={selected.name} fill unoptimized sizes="(max-width: 1280px) 100vw, 900px"
                                        className="pointer-events-none object-contain"
                                        style={{ transform: `scale(${draft.zoom})` }} />
                                    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2"
                                        style={{ left: `${draft.x}%`, top: `${draft.y}%` }}>
                                        <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-red-500/40 shadow-[0_0_0_2px_rgba(0,0,0,.5)]">
                                            <span className="h-2 w-2 rounded-full bg-white" />
                                        </div>
                                    </div>
                                    <div className="absolute bottom-3 left-3 rounded-md bg-black/65 px-2 py-1 text-xs text-white">Click to position focal point</div>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
                                    <span className="text-sm text-muted-foreground">Zoom · {Math.round(draft.zoom * 100)}%</span>
                                    <div className="flex items-center gap-1">
                                        <Button type="button" variant="outline" size="icon" onClick={() => setDraft((v) => ({ ...v, zoom: Math.max(1, +(v.zoom - 0.25).toFixed(2)) }))}><ZoomOut className="h-4 w-4" /></Button>
                                        <Button type="button" variant="outline" size="icon" onClick={() => setDraft((v) => ({ ...v, zoom: 1, x: 50, y: 18 }))}><RotateCcw className="h-4 w-4" /></Button>
                                        <Button type="button" variant="outline" size="icon" onClick={() => setDraft((v) => ({ ...v, zoom: Math.min(4, +(v.zoom + 0.25).toFixed(2)) }))}><ZoomIn className="h-4 w-4" /></Button>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-4 rounded-xl border bg-card p-4">
                                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Live avatar crop</h3>
                                <div className="relative mx-auto h-40 w-40 overflow-hidden rounded-full border-2 border-primary bg-muted">
                                    <Image src={selected.image} alt={selected.name} fill unoptimized sizes="160px"
                                        className="object-cover"
                                        style={{ objectPosition: `${draft.x}% ${draft.y}%`, transform: `scale(${draft.zoom})`, transformOrigin: `${draft.x}% ${draft.y}%` }} />
                                </div>
                                <div className="space-y-1 text-sm">
                                    <p className="flex justify-between"><span className="text-muted-foreground">Horizontal</span><strong>{draft.x}%</strong></p>
                                    <input aria-label="Horizontal focal position" type="range" min="0" max="100" value={draft.x} onChange={(event) => setDraft((v) => ({ ...v, x: Number(event.target.value) }))} className="w-full" />
                                    <p className="flex justify-between"><span className="text-muted-foreground">Vertical</span><strong>{draft.y}%</strong></p>
                                    <input aria-label="Vertical focal position" type="range" min="0" max="100" value={draft.y} onChange={(event) => setDraft((v) => ({ ...v, y: Number(event.target.value) }))} className="w-full" />
                                </div>
                                <div className="rounded-md bg-muted p-2 font-mono text-xs break-all">{focusString}</div>
                                <Button type="button" className="w-full" onClick={save} disabled={saving}>
                                    {saving ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                                    {saving ? "Saving..." : "Save to database"}
                                </Button>
                                {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
                            </div>
                        </div>
                    </section>
                ) : <div className="rounded-xl border p-10 text-center text-sm text-muted-foreground">Select a character to edit its image focus.</div>}
            </div>
        </main>
    );
}
