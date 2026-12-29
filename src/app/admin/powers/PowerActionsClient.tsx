"use client";

import { useMemo, useState } from "react";
import type { CharacterSizeManipulationOverride, PowerAction, PowerVisualAnchor, PowerVisualProfile, PowerVisualType, SizeManipulationActionMode, SizeManipulationConfig } from "@/types";
import { POWER_BEHAVIOR_LIBRARY, getPowerBehavior } from "@/lib/power-behaviors";
import { resolveActionEffectiveDamage, validateMultiHitConfig } from "@/lib/power-action-validation";
import { getPreviewExecutionHints, withPreviewProfileDuration, withPreviewProfileEndMs, withPreviewProfileStartMs } from "@/lib/power-preview";
import type { StatusEffectType } from "@/lib/matchup/combat/types/types";
import {
    SIZE_MANIPULATION_DEFAULTS,
    SIZE_MANIPULATION_SCALE_RANGE,
    SIZE_MANIPULATION_TRANSITION_RANGE_MS,
    getSizeManipulationActionMappingError,
    getSizeManipulationOverride,
    isValidSizeScale,
    isValidTransitionDurationMs,
    resolveSizeManipulationConfig,
    validateSizeManipulationConfig,
} from "@/lib/size-manipulation";
import { PowerVisualPreview } from "./PowerVisualPreview";
import { SizeManipulationPreview } from "./SizeManipulationPreview";

export type PowerActionRow = {
    id: number;
    name: string;
    description: string;
    combatRole: string;
    score?: number;
    tier?: number;
    actions: PowerAction[];
    sizeManipulation?: SizeManipulationConfig | null;
};
export type PowerPreviewCharacter = {
    id: number;
    name: string;
    powerIds: number[];
    sizeManipulationOverrides: CharacterSizeManipulationOverride[];
};
const DEFAULT_SIZE_CONFIG: SizeManipulationConfig = {
    schemaVersion: 1,
    growthScale: SIZE_MANIPULATION_DEFAULTS.growthScale,
    shrinkingScale: SIZE_MANIPULATION_DEFAULTS.shrinkingScale,
    transitionDurationMs: SIZE_MANIPULATION_DEFAULTS.transitionDurationMs,
};
type DraftAction = PowerAction & { execution?: NonNullable<PowerAction["execution"]> };

const mechanics = ["elasticity", "energy-projection", "force-field", "flight", "teleport", "strength", "restraint", "healing", "generic"] as const;
const motions = ["strike", "grab", "whip", "leap", "extend", "pull", "sweep", "guard", "project"] as const;
const actionRoles = ["Offensive", "Defensive", "Control", "Utility"] as const;
function inferredRole(action: PowerAction): NonNullable<PowerAction["combatRole"]> {
    if (action.combatRole) return action.combatRole;
    const motion = action.execution?.motion;
    if (motion === "guard") return "Defensive";
    if (motion === "grab" || motion === "pull" || motion === "sweep") return "Control";
    if (motion === "strike" || motion === "whip" || motion === "project") return "Offensive";
    const name = action.name.toLowerCase();
    if (/punch|strike|attack|blast|beam|slam|smash|shot|projectile/.test(name)) return "Offensive";
    if (/shield|guard|block|barrier|protect|armor/.test(name)) return "Defensive";
    if (/bind|restrain|trap|stun|snare|grapple/.test(name)) return "Control";
    return "Utility";
}
function inferredTarget(action: PowerAction): NonNullable<PowerAction["targetType"]> {
    const role = inferredRole(action);
    if (action.targetType === "Self" && (role === "Offensive" || role === "Control")) return "Single Target";
    return action.targetType ?? (role === "Defensive" || role === "Utility" ? "Self" : "Single Target");
}

const bodyParts = ["left-arm", "right-arm", "both-arms", "left-leg", "right-leg", "both-legs", "torso", "whole-body"] as const;
const configurableStatuses: StatusEffectType[] = ["burn", "bleed", "poison", "lifesteal", "life_drain", "stun", "root", "slow", "speed_up", "strength_up", "strength_down", "damage_up", "damage_down", "damage_reduction", "shield", "regen", "focus", "blind", "silence", "freeze", "paralyze", "evasion_up", "invisibility", "invulnerable", "exposed", "armor_break", "healing_block", "energy_drain"];
const visualTypes: PowerVisualType[] = ["beam", "projectile", "force-field", "construct", "chains", "aura", "shockwave", "impact"];
const emptyProfile = (): PowerVisualProfile => ({ id: crypto.randomUUID(), name: "New visual profile", type: "impact", primaryColor: "#69c9ff", secondaryColor: "#ffffff", intensity: 75, durationMs: 700, shape: "sphere", animationCue: "expand", timing: { startMs: 0, endMs: 700 }, origin: { anchor: "right-hand", offset: [0, 0, 0] }, destination: { anchor: "impact", offset: [0, 0, 0] }, dimensions: { radius: 0.5, width: 1, height: 1, depth: 1 } });

const INITIAL_RANDOM_POWERS = 10;
const POWER_LIST_PAGE_SIZE = 10;

export function PowerActionsClient({ powers, initialProfiles, initialPowerOrder, characters }: { powers: PowerActionRow[]; initialProfiles: PowerVisualProfile[]; initialPowerOrder: number[]; characters: PowerPreviewCharacter[] }) {
    const [query, setQuery] = useState("");
    const [visibleCount, setVisibleCount] = useState(INITIAL_RANDOM_POWERS);
    const [selectedId, setSelectedId] = useState<number | null>(() => {
        const firstPowerId = initialPowerOrder.find(id => powers.some(power => power.id === id));
        return firstPowerId ?? powers[0]?.id ?? null;
    });
    const [drafts, setDrafts] = useState<Record<number, DraftAction[]>>({});
    const [sizeDrafts, setSizeDrafts] = useState<Record<number, SizeManipulationConfig | null>>({});
    const [sizePreviewOpen, setSizePreviewOpen] = useState<Record<number, boolean>>({});
    const [previewCharacterId, setPreviewCharacterId] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState("");
    const [profiles, setProfiles] = useState(initialProfiles);
    const [profileDraft, setProfileDraft] = useState<PowerVisualProfile | null>(null);
    const [profileMessage, setProfileMessage] = useState("");
    const powersById = useMemo(() => new Map(powers.map(power => [power.id, power])), [powers]);
    const orderedPowers = useMemo(() => {
        const ordered: PowerActionRow[] = [];
        const seen = new Set<number>();
        for (const id of initialPowerOrder) {
            const power = powersById.get(id);
            if (!power || seen.has(power.id)) continue;
            seen.add(power.id);
            ordered.push(power);
        }
        for (const power of powers) {
            if (seen.has(power.id)) continue;
            seen.add(power.id);
            ordered.push(power);
        }
        return ordered;
    }, [initialPowerOrder, powers, powersById]);
    const searchTerm = query.trim().toLowerCase();
    const filtered = useMemo(() => {
        if (!searchTerm) return orderedPowers;
        return powers.filter(power => power.name.toLowerCase().includes(searchTerm));
    }, [orderedPowers, powers, searchTerm]);
    const visiblePowers = filtered.slice(0, visibleCount);
    const hasMorePowers = visiblePowers.length < filtered.length;
    const profileAssignments = useMemo(() => {
        const assignments: Record<string, string[]> = {};
        for (const power of powers) {
            for (const action of drafts[power.id] ?? power.actions as DraftAction[]) {
                for (const profileId of action.visualProfileIds ?? []) {
                    assignments[profileId] ??= [];
                    assignments[profileId].push(`${power.name} · ${action.name}`);
                }
            }
        }
        return assignments;
    }, [powers, drafts]);
    const selected = powers.find(power => power.id === selectedId) ?? null;
    const actions = selected ? drafts[selected.id] ?? selected.actions as DraftAction[] : [];
    const hasSizeDraft = selected ? Object.prototype.hasOwnProperty.call(sizeDrafts, selected.id) : false;
    const selectedSizeConfig = selected ? (hasSizeDraft ? sizeDrafts[selected.id] : selected.sizeManipulation ?? null) : null;
    const sizeEnabled = selectedSizeConfig !== null;
    const sizeValidationError = selectedSizeConfig
        ? !isValidSizeScale(selectedSizeConfig.growthScale)
            ? `Growth scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`
            : !isValidSizeScale(selectedSizeConfig.shrinkingScale)
                ? `Shrinking scale must be between ${SIZE_MANIPULATION_SCALE_RANGE.min} and ${SIZE_MANIPULATION_SCALE_RANGE.max}.`
                : !isValidTransitionDurationMs(selectedSizeConfig.transitionDurationMs)
                    ? `Transition duration must be a whole number from ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.min} to ${SIZE_MANIPULATION_TRANSITION_RANGE_MS.max} ms.`
                    : null
        : null;
    const sizeMappingError = getSizeManipulationActionMappingError(actions);
    const sizePreviewCharacters = useMemo(
        () => selected ? characters.filter(character => character.powerIds.includes(selected.id)) : [],
        [characters, selected],
    );
    const selectedPreviewCharacter = selected
        ? sizePreviewCharacters.find(character => character.id === previewCharacterId) ?? null
        : null;
    const selectedSizeOverride = selected
        ? getSizeManipulationOverride(selectedPreviewCharacter?.sizeManipulationOverrides, selected.id) ?? null
        : null;
    const previewSizeConfig = resolveSizeManipulationConfig(selectedSizeConfig ?? DEFAULT_SIZE_CONFIG, selectedSizeOverride);

    const updateSizeConfig = (patch: Partial<SizeManipulationConfig>) => {
        if (!selected) return;
        setSizeDrafts(current => ({
            ...current,
            [selected.id]: { ...(current[selected.id] ?? selectedSizeConfig ?? DEFAULT_SIZE_CONFIG), ...patch },
        }));
        setMessage("");
    };
    const toggleSizeManipulation = (enabled: boolean) => {
        if (!selected) return;
        setSizeDrafts(current => ({
            ...current,
            [selected.id]: enabled ? { ...DEFAULT_SIZE_CONFIG, ...(current[selected.id] ?? selected.sizeManipulation ?? {}) } : null,
        }));
        setMessage("");
    };
    const resetSizeConfig = () => {
        if (!selected) return;
        setSizeDrafts(current => ({ ...current, [selected.id]: { ...DEFAULT_SIZE_CONFIG } }));
        setMessage("");
    };
    const setActionSizeMode = (index: number, mode: SizeManipulationActionMode | undefined) => {
        updateActions(actions.map((action, actionIndex) => {
            if (actionIndex === index) {
                return { ...action, sizeManipulationMode: mode };
            }
            if (mode && action.sizeManipulationMode === mode) {
                return { ...action, sizeManipulationMode: undefined };
            }
            return action;
        }));
    };

    const updateActions = (next: DraftAction[]) => {
        if (!selected) return;
        setDrafts(current => ({ ...current, [selected.id]: next }));
        setMessage("");
    };
    const patchAction = (index: number, patch: Partial<DraftAction>) => {
        updateActions(actions.map((action, i) => i === index ? { ...action, ...patch } : action));
    };
    const setMultiHitConfig = (index: number, next: { hitCount?: number; hitIntervalMs?: number; damagePerHit?: number[] } | null) => {
        const action = actions[index];
        const execution = { ...(action.execution ?? { mechanic: "generic" as const }) };
        if (next === null) {
            delete execution.multiHit;
        } else {
            const existing = execution.multiHit;
            execution.multiHit = {
                hitCount: next.hitCount ?? existing?.hitCount ?? 2,
                hitIntervalMs: next.hitIntervalMs ?? existing?.hitIntervalMs ?? 100,
                damagePerHit: next.damagePerHit ?? existing?.damagePerHit ?? [50, 50],
            };
        }
        patchAction(index, { execution });
    };
    const setBalanceField = (index: number, field: keyof NonNullable<PowerAction["balance"]>, raw: string) => {
        updateActions(actions.map((action, i) => {
            if (i !== index) return action;
            const next = { ...(action.balance ?? {}) };
            if (raw === "") delete next[field];
            else next[field] = Number(raw);
            const updated = { ...action };
            if (Object.keys(next).length) updated.balance = next;
            else delete updated.balance;
            return updated;
        }));
    };
    const save = async () => {
        if (!selected) return;
        if (sizeMappingError) { setMessage(sizeMappingError); return; }
        if (selectedSizeConfig) {
            const validation = validateSizeManipulationConfig(selectedSizeConfig);
            if (!validation.ok) { setMessage(validation.error); return; }
        }
        for (const action of actions) {
            if (action.execution?.multiHit === undefined) continue;
            const multiHitError = validateMultiHitConfig(action.execution.multiHit);
            if (multiHitError) { setMessage(multiHitError); return; }
            const effective = resolveActionEffectiveDamage(selected, action);
            const totalError = validateMultiHitConfig(action.execution.multiHit, effective.totalDamage);
            if (totalError) { setMessage(`${totalError} Effective total ${effective.totalDamage} comes from ${effective.source}.`); return; }
        }
        setSaving(true);
        setMessage("");
        try {
            const storedActions = Array.isArray(selected.actions) ? selected.actions : [];
            const normalizedActions = actions.map((action, index) => {
                // Preserve untouched stored actions byte-for-byte (including legacy
                // actions with incomplete fields). Only new or edited actions are normalized.
                if (storedActions[index] && action === storedActions[index]) return action;
                return {
                    ...action,
                    combatRole: inferredRole(action),
                    range: action.range ?? "Global",
                    targetType: inferredTarget(action),
                };
            });
            const response = await fetch("/api/admin/power-actions", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    powerId: selected.id,
                    actions: normalizedActions,
                    sizeManipulation: selectedSizeConfig ?? null,
                }),
            });
            const result = await response.json() as { error?: string; sizeManipulation?: SizeManipulationConfig | null };
            if (!response.ok) throw new Error(result.error || "Unable to save actions.");
            setDrafts(current => ({ ...current, [selected.id]: normalizedActions }));
            if (Object.prototype.hasOwnProperty.call(result, "sizeManipulation")) {
                setSizeDrafts(current => ({ ...current, [selected.id]: result.sizeManipulation ?? null }));
            }
            setMessage("Saved to the Powers collection.");
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Unable to save actions.");
        } finally {
            setSaving(false);
        }
    };
    const updateProfile = (patch: Partial<PowerVisualProfile>) => setProfileDraft(current => current ? { ...current, ...patch } : current);
    const saveProfile = async () => {
        if (!profileDraft) return;
        try {
            const response = await fetch("/api/admin/power-visual-profiles", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: profileDraft }) });
            const result = await response.json() as { error?: string; profile?: PowerVisualProfile };
            if (!response.ok || !result.profile) throw new Error(result.error || "Unable to save profile.");
            setProfiles(current => [...current.filter(item => item.id !== result.profile!.id), result.profile!].sort((a, b) => a.name.localeCompare(b.name)));
            setProfileDraft(result.profile); setProfileMessage("Profile saved to the reusable library.");
        } catch (error) { setProfileMessage(error instanceof Error ? error.message : "Unable to save profile."); }
    };
    const deleteProfile = async (profile: PowerVisualProfile) => {
        try {
            const response = await fetch(`/api/admin/power-visual-profiles?id=${encodeURIComponent(profile.id)}`, { method: "DELETE" });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to delete profile.");
            setProfiles(current => current.filter(item => item.id !== profile.id)); setProfileDraft(null); setProfileMessage("Profile deleted.");
        } catch (error) { setProfileMessage(error instanceof Error ? error.message : "Unable to delete profile."); }
    };

    return (
        <main className="mx-auto grid w-full max-w-7xl gap-5 p-4 sm:p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="space-y-3">
                <div><h1 className="text-xl font-semibold">Powers Engine</h1><p className="text-sm text-muted-foreground">Configure independent actions, roles, targets, and execution on each power record.</p></div>
                <input value={query} onChange={event => { setQuery(event.target.value); setVisibleCount(INITIAL_RANDOM_POWERS); }} placeholder="Search powers…" className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
                <p className="px-1 text-xs text-muted-foreground">
                    Showing {visiblePowers.length} of {filtered.length} power{filtered.length === 1 ? "" : "s"}{searchTerm ? " matching your search" : ""}
                </p>
                <div className="max-h-[70vh] space-y-1 overflow-y-auto rounded-xl border p-2">
                    {visiblePowers.map(power => <button key={power.id} onClick={() => setSelectedId(power.id)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${selectedId === power.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                        <span className="block font-medium">{power.name}</span><span className="text-xs opacity-70">#{power.id} · {power.actions.length} action{power.actions.length === 1 ? "" : "s"}</span>
                    </button>)}
                    {hasMorePowers && <button type="button" onClick={() => setVisibleCount(count => count + POWER_LIST_PAGE_SIZE)} className="w-full rounded-lg border px-3 py-2 text-xs text-muted-foreground hover:bg-muted">Load more powers ({filtered.length - visiblePowers.length} remaining)</button>}
                    {!filtered.length && <p className="p-3 text-sm text-muted-foreground">No matching powers.</p>}
                </div>
            </aside>
            <section className="min-w-0 space-y-4">
                <section aria-labelledby="visual-library-title" className="rounded-xl border p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Reusable visual profile library</h2><span className="text-xs text-muted-foreground">{profiles.length} saved profiles</span></div>
                    <div className="mb-3 rounded-lg bg-muted/40 p-3 text-sm leading-relaxed"><h2 id="visual-library-title" className="font-semibold">Build reusable visual profiles, then assign them to actions</h2><p className="mt-1"><strong>Visual profile:</strong> a reusable 3D effect recipe with a type, colors, shape, anchors, timing, and animation. <strong>Power Action:</strong> the gameplay move whose visual sequence references one or more saved profiles.</p><ol className="mt-2 list-inside list-decimal space-y-1 text-muted-foreground"><li>Create a profile, configure its type and properties, preview it on the characters, and save it.</li><li>In a Power Action, select one or more saved profiles and save the action sequence.</li><li>Reuse any profile in multiple actions or powers. Editing a shared profile updates every action that references it when battle data next loads.</li></ol><p className="mt-2 text-xs text-muted-foreground">Assigned profiles are protected from deletion. Remove their assignments and save the affected actions before deleting.</p></div>
                    <div className="mt-4 grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                        <div className="space-y-2"><button type="button" onClick={() => { setProfileDraft(emptyProfile()); setProfileMessage(""); }} className="w-full rounded-md border px-3 py-2 text-sm">+ Create visual profile</button>
                            {profiles.map(profile => { const assignedCount = profileAssignments[profile.id]?.length ?? 0; return <button type="button" key={profile.id} aria-pressed={profileDraft?.id === profile.id} onClick={() => { setProfileDraft({ ...profile }); setProfileMessage(""); }} className={`flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left text-sm ${profileDraft?.id === profile.id ? "border-primary bg-primary/10 ring-1 ring-primary" : "hover:bg-muted"}`}><span aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 rounded-full border" style={{ backgroundColor: profile.primaryColor }} /><span className="min-w-0"><span className="block truncate font-medium">{profile.name}</span><span className="block text-xs text-muted-foreground">{profile.type} · {assignedCount} action{assignedCount === 1 ? "" : "s"}</span></span></button>; })}
                            {profiles.length === 0 && <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No saved profiles yet. Create one, preview it, and save it before assigning it to an action.</p>}</div>
                        {profileDraft ? <div className="space-y-3">
                            <div><h3 className="font-semibold">Profile settings</h3><p className="text-xs text-muted-foreground">These saved settings are shared by every assigned action. Changes affect each reference after the next battle data load.</p></div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                <label className="space-y-1 text-xs"><span>Name</span><input value={profileDraft.name} onChange={e => updateProfile({ name: e.target.value })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Visual type</span><select value={profileDraft.type} onChange={e => updateProfile({ type: e.target.value as PowerVisualType })} className="w-full rounded border bg-background px-2 py-2">{visualTypes.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Shape</span><select value={profileDraft.shape ?? "sphere"} onChange={e => updateProfile({ shape: e.target.value as PowerVisualProfile["shape"] })} className="w-full rounded border bg-background px-2 py-2">{["sphere", "ring", "disc", "column", "cube", "links", "custom"].map(shape => <option key={shape}>{shape}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Primary color</span><input type="color" value={profileDraft.primaryColor} onChange={e => updateProfile({ primaryColor: e.target.value })} className="h-9 w-full rounded border bg-background" /></label>
                                <label className="space-y-1 text-xs"><span>Secondary color</span><input type="color" value={profileDraft.secondaryColor} onChange={e => updateProfile({ secondaryColor: e.target.value })} className="h-9 w-full rounded border bg-background" /></label>
                                <label className="space-y-1 text-xs"><span>Intensity (0–100)</span><input type="number" min="0" max="100" value={profileDraft.intensity} onChange={e => updateProfile({ intensity: Number(e.target.value) })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Duration (ms)</span><input type="number" min="80" max="10000" step="50" value={profileDraft.durationMs} onChange={e => setProfileDraft(current => current ? withPreviewProfileDuration(current, Number(e.target.value)) : current)} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Animation cue</span><select value={profileDraft.animationCue ?? "pulse"} onChange={e => updateProfile({ animationCue: e.target.value as PowerVisualProfile["animationCue"] })} className="w-full rounded border bg-background px-2 py-2">{["pulse", "travel", "expand", "orbit", "flicker", "rise", "fade"].map(cue => <option key={cue}>{cue}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Model URL (GLB/GLTF)</span><input type="url" value={profileDraft.modelUrl ?? ""} onChange={e => updateProfile({ modelUrl: e.target.value || undefined })} placeholder="https://…/effect.glb" className="w-full rounded border bg-background px-2 py-2" /></label>
                                {(["width", "height", "depth", "radius"] as const).map(key => <label key={key} className="space-y-1 text-xs"><span>{key}</span><input type="number" min="0.01" max="20" step="0.05" value={profileDraft.dimensions?.[key] ?? 0.5} onChange={e => updateProfile({ dimensions: { ...profileDraft.dimensions, [key]: Number(e.target.value) } })} className="w-full rounded border bg-background px-2 py-2" /></label>)}
                                {(["origin", "destination"] as const).map(which => <label key={which} className="space-y-1 text-xs"><span>{which} anchor</span><select value={profileDraft[which]?.anchor ?? (which === "origin" ? "right-hand" : "impact")} onChange={e => updateProfile({ [which]: { ...profileDraft[which], anchor: e.target.value as PowerVisualAnchor } })} className="w-full rounded border bg-background px-2 py-2">{["actor", "eyes", "head", "left-hand", "right-hand", "target", "impact", "midpoint"].map(anchor => <option key={anchor}>{anchor}</option>)}</select></label>)}
                                {(["origin", "destination"] as const).flatMap(which => (["X", "Y", "Z"] as const).map((axis, axisIndex) => <label key={`${which}-${axis}`} className="space-y-1 text-xs"><span>{which} {axis} offset</span><input type="number" min="-20" max="20" step="0.05" value={profileDraft[which]?.offset?.[axisIndex] ?? 0} onChange={e => { const offset = [...(profileDraft[which]?.offset ?? [0, 0, 0])] as [number, number, number]; offset[axisIndex] = Number(e.target.value); updateProfile({ [which]: { ...profileDraft[which], offset } }); }} className="w-full rounded border bg-background px-2 py-2" /></label>))}
                                <label className="space-y-1 text-xs"><span>Start timing (ms)</span><input type="number" min="0" max="10000" value={profileDraft.timing?.startMs ?? 0} onChange={e => setProfileDraft(current => current ? withPreviewProfileStartMs(current, Number(e.target.value)) : current)} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>End timing (ms)</span><input type="number" min="1" max="10000" value={profileDraft.timing?.endMs ?? (profileDraft.timing?.startMs ?? 0) + profileDraft.durationMs} onChange={e => setProfileDraft(current => current ? withPreviewProfileEndMs(current, Number(e.target.value)) : current)} className="w-full rounded border bg-background px-2 py-2" /></label>
                            </div>
                            <PowerVisualPreview profiles={[profileDraft]} previewId="profile-preview" />
                            {(profileAssignments[profileDraft.id] ?? []).length > 0 && <p className="text-xs text-muted-foreground">Assigned to {(profileAssignments[profileDraft.id] ?? []).length} action(s): {(profileAssignments[profileDraft.id] ?? []).slice(0, 4).join(", ")}{(profileAssignments[profileDraft.id] ?? []).length > 4 ? ", …" : ""}.</p>}
                            <div className="flex flex-wrap gap-2"><button onClick={saveProfile} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Save profile</button>{profiles.some(p => p.id === profileDraft.id) && <button disabled={(profileAssignments[profileDraft.id] ?? []).length > 0} title={(profileAssignments[profileDraft.id] ?? []).length > 0 ? "Remove and save every action assignment before deleting this profile." : "Delete this saved profile"} onClick={() => void deleteProfile(profileDraft)} className="rounded-md border px-4 py-2 text-sm text-destructive disabled:cursor-not-allowed disabled:opacity-50">Delete profile</button>}<span className="self-center text-xs text-muted-foreground" role="status">{profileMessage}</span></div>
                        </div> : <p className="text-sm text-muted-foreground">Create or select a profile to edit and preview its 3D effect.</p>}
                    </div>
                </section>
                {selected ? <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                        <div><h2 className="text-2xl font-semibold">{selected.name}</h2><p className="text-sm text-muted-foreground">#{selected.id} · Legacy parent role: {selected.combatRole || "Unclassified"}</p><p className="mt-2 max-w-3xl text-sm text-muted-foreground">{selected.description}</p></div>
                        <button onClick={save} disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save actions"}</button>
                    </div>
                    <section aria-labelledby={`size-manipulation-title-${selected.id}`} className="space-y-3 rounded-xl border p-4" data-power-size-editor={selected.id}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h3 id={`size-manipulation-title-${selected.id}`} className="font-semibold">Size Manipulation</h3>
                                <p className="text-xs text-muted-foreground">Shared Growth and Shrinking scale settings for this power. Assigned energies, cooldowns, and Rapid Scale stay unchanged.</p>
                            </div>
                            <label className="flex items-center gap-2 text-sm">
                                <input type="checkbox" checked={sizeEnabled} onChange={event => toggleSizeManipulation(event.target.checked)} />
                                Enable Size Manipulation
                            </label>
                        </div>
                        {sizePreviewCharacters.length > 0 && <div className="rounded-lg border border-sky-500/20 bg-sky-500/[0.03] p-3" data-size-preview-character-controls={selected.id}>
                            <label className="block space-y-1 text-xs sm:max-w-md">
                                <span className="font-medium">Preview character (optional)</span>
                                <select aria-label="Preview character" value={selectedPreviewCharacter?.id ?? ""} onChange={event => setPreviewCharacterId(event.target.value ? Number(event.target.value) : null)} className="w-full rounded-md border bg-background px-2 py-2">
                                    <option value="">No character selected (power defaults)</option>
                                    {sizePreviewCharacters.map(character => {
                                        const override = getSizeManipulationOverride(character.sizeManipulationOverrides, selected.id);
                                        return <option key={character.id} value={character.id}>{character.name}{override ? " · character override" : ""}</option>;
                                    })}
                                </select>
                            </label>
                            <p className="mt-1 text-xs text-muted-foreground">
                                {selectedPreviewCharacter
                                    ? selectedSizeOverride
                                        ? `Using ${selectedPreviewCharacter.name}'s Size Manipulation override for this power. Action previews and the Size preview use it now; no data is saved.`
                                        : `${selectedPreviewCharacter.name} has no override for this power. The power defaults are used.`
                                    : "Action previews and the Size preview use this power's defaults."}
                            </p>
                        </div>}
                        {selectedSizeConfig ? <>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <label className="space-y-1 text-xs"><span>Growth scale (0.3–3.0×)</span><input aria-label="Growth scale" type="number" min={SIZE_MANIPULATION_SCALE_RANGE.min} max={SIZE_MANIPULATION_SCALE_RANGE.max} step="0.05" value={selectedSizeConfig.growthScale} onChange={event => updateSizeConfig({ growthScale: Number(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Shrinking scale (0.3–3.0×)</span><input aria-label="Shrinking scale" type="number" min={SIZE_MANIPULATION_SCALE_RANGE.min} max={SIZE_MANIPULATION_SCALE_RANGE.max} step="0.05" value={selectedSizeConfig.shrinkingScale} onChange={event => updateSizeConfig({ shrinkingScale: Number(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Transition duration (0–2000 ms)</span><input aria-label="Transition duration in milliseconds" type="number" min={SIZE_MANIPULATION_TRANSITION_RANGE_MS.min} max={SIZE_MANIPULATION_TRANSITION_RANGE_MS.max} step="1" value={selectedSizeConfig.transitionDurationMs} onChange={event => updateSizeConfig({ transitionDurationMs: Number(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            </div>
                            <p className="text-xs text-muted-foreground">Approved defaults: normal 1.0×, Growth 3.0×, Shrinking 0.3×, transition 300 ms. Scale changes are visual only. The character always uses one hex.</p>
                            {sizeValidationError && <p role="alert" className="text-xs text-destructive">{sizeValidationError}</p>}
                            {sizeMappingError && <p role="alert" className="text-xs text-destructive">{sizeMappingError}</p>}
                            <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={() => setSizePreviewOpen(current => ({ ...current, [selected.id]: !current[selected.id] }))} className="rounded-md border px-3 py-1.5 text-xs hover:bg-muted">{sizePreviewOpen[selected.id] ? "Hide Size preview" : "Show Size preview"}</button>
                                <button type="button" onClick={resetSizeConfig} className="rounded-md border px-3 py-1.5 text-xs hover:bg-muted">Reset to approved defaults</button>
                            </div>
                            {sizePreviewOpen[selected.id] && <SizeManipulationPreview growthScale={previewSizeConfig.growthScale} shrinkingScale={previewSizeConfig.shrinkingScale} transitionDurationMs={previewSizeConfig.transitionDurationMs} previewId={`power-size-preview-${selected.id}`} title={`${selected.name} · one-hex footprint`} />}
                        </> : <p className="text-xs text-muted-foreground">Size Manipulation is not configured for this power. Existing actions, costs, and Rapid Scale are unchanged.</p>}
                    </section>
                    {actions.map((action, index) => {
                        const executionHints = getPreviewExecutionHints(action, profiles);
                        return <article key={action.id ?? index} className="space-y-3 rounded-xl border p-4">
                        <div className="flex items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">Technique {index + 1}</h3>{action.sizeManipulationMode && <span className="rounded-full border border-sky-400/40 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-200">{action.sizeManipulationMode === "growth" ? "Growth action" : "Shrinking action"}</span>}</div><button onClick={() => updateActions(actions.filter((_, i) => i !== index))} className="text-sm text-destructive">Remove</button></div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1 text-sm"><span>Name</span><input value={action.name} onChange={event => patchAction(index, { name: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            <label className="space-y-1 text-sm"><span>Action role</span><select value={inferredRole(action)} onChange={event => patchAction(index, { combatRole: event.target.value as NonNullable<PowerAction["combatRole"]> })} className="w-full rounded-md border bg-background px-3 py-2">{actionRoles.map(value => <option key={value}>{value}</option>)}</select></label>
                            <label className="space-y-1 text-sm"><span>Activation</span><select value={action.activationType ?? "Action"} onChange={event => patchAction(index, { activationType: event.target.value as PowerAction["activationType"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Instant</option><option>Action</option><option>Passive</option><option>Channeled</option></select></label>
                            <label className="space-y-1 text-sm"><span>Range</span><select value={action.range ?? "Global"} onChange={event => patchAction(index, { range: event.target.value as PowerAction["range"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Self</option><option>Touch</option><option>Melee</option><option>Ranged</option><option>Global</option></select></label>
                            <label className="space-y-1 text-sm"><span>Target type</span><select value={inferredTarget(action)} onChange={event => patchAction(index, { targetType: event.target.value as PowerAction["targetType"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Self</option><option>Single Target</option><option>Area of Effect (AoE)</option><option>Single Target / AoE</option><option>Self / AoE</option></select></label>
                        </div>
                        <label className="block space-y-1 text-sm"><span>Description</span><textarea value={action.description} onChange={event => patchAction(index, { description: event.target.value })} rows={2} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                        <div className="flex flex-wrap items-center gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={action.isDefault === true} onChange={event => updateActions(actions.map((item, i) => ({ ...item, isDefault: i === index ? event.target.checked : event.target.checked ? false : item.isDefault })))} />Default technique</label></div>
                        <div className="rounded-lg border p-3" data-action-balance-editor={action.id ?? `${selected.id}-${index}`}>
                            <h4 className="text-sm font-semibold">Action balance overrides</h4>
                            <p className="mb-2 text-xs text-muted-foreground">Optional per-action values. Blank fields use the parent power values.</p>
                            <div className="grid gap-3 sm:grid-cols-3">
                                {([
                                    ["damage", "Damage (30–100)", 30, 100, 1],
                                    ["energyCost", "Energy cost (0–100)", 0, 100, 1],
                                    ["cooldownSeconds", "Cooldown (3–15 s)", 3, 15, 0.1],
                                ] as const).map(([field, label, min, max, step]) => (
                                    <label key={field} className="space-y-1 text-xs"><span>{label}</span><input aria-label={`${action.name} ${field}`} type="number" min={min} max={max} step={step} placeholder="Parent power value" value={action.balance?.[field] ?? ""} onChange={event => setBalanceField(index, field, event.target.value)} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                ))}
                            </div>
                        </div>
                        <div className="grid gap-3 rounded-lg border border-sky-500/25 bg-sky-500/[0.04] p-3 sm:grid-cols-[minmax(0,1fr)_220px]">
                            <div><h4 className="text-sm font-semibold">Size Manipulation mapping</h4><p className="text-xs text-muted-foreground">Map one action to Growth and one action to Shrinking. Unmapped actions, including Rapid Scale, keep their current behavior and costs.</p></div>
                            <label className="space-y-1 text-xs"><span>Size command</span><select aria-label={`Size Manipulation mapping for ${action.name}`} value={action.sizeManipulationMode ?? ""} onChange={event => setActionSizeMode(index, event.target.value === "growth" || event.target.value === "shrinking" ? event.target.value : undefined)} className="w-full rounded-md border bg-background px-2 py-2"><option value="">Not mapped</option><option value="growth">Growth</option><option value="shrinking">Shrinking</option></select></label>
                        </div>
                        <div className="space-y-3 rounded-lg border p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold">Action-specific status effects</h4><p className="text-xs text-muted-foreground">These effects override the parent Power's effects for this action. An empty list means no inherited effects.</p></div><button type="button" onClick={() => patchAction(index, { statusEffects: [...(action.statusEffects ?? []), { type: "burn", duration: 2, value: 1 }] })} className="rounded-md border px-3 py-1.5 text-xs hover:bg-muted">+ Add effect</button></div>
                            {(action.statusEffects ?? []).length === 0 ? <p className="text-xs text-muted-foreground">No action-specific effects configured. {action.statusEffects === undefined ? "Legacy parent effects remain in effect until you add an explicit action effect list." : "This action will not inherit parent effects."}</p> : (action.statusEffects ?? []).map((effect, effectIndex) => <div key={effectIndex} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_100px_100px_auto]">
                                <label className="space-y-1 text-xs"><span>Status</span><select value={effect.type} onChange={event => patchAction(index, { statusEffects: (action.statusEffects ?? []).map((item, i) => i === effectIndex ? { ...item, type: event.target.value as StatusEffectType } : item) })} className="w-full rounded-md border bg-background px-2 py-2">{configurableStatuses.map(status => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Duration</span><input type="number" min="1" max="20" step="1" value={effect.duration} onChange={event => patchAction(index, { statusEffects: (action.statusEffects ?? []).map((item, i) => i === effectIndex ? { ...item, duration: Number(event.target.value) } : item) })} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Value</span><input type="number" min="0" max="1000" step="0.1" value={effect.value} onChange={event => patchAction(index, { statusEffects: (action.statusEffects ?? []).map((item, i) => i === effectIndex ? { ...item, value: Number(event.target.value) } : item) })} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                <button type="button" onClick={() => patchAction(index, { statusEffects: (action.statusEffects ?? []).filter((_, i) => i !== effectIndex) })} className="self-end rounded-md border px-3 py-2 text-xs text-destructive">Remove</button>
                            </div>)}
                        </div>
                        <div className="space-y-3 rounded-lg bg-muted/40 p-3">
                            <h4 className="text-sm font-semibold">Reusable action behavior</h4>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="space-y-1 text-sm"><span>Behavior preset</span><select value={action.execution?.behaviorId ?? ""} onChange={event => { const preset = getPowerBehavior(event.target.value); patchAction(index, { combatRole: preset?.role ?? action.combatRole, targetType: preset?.targetType ?? action.targetType, range: preset?.range ?? action.range, execution: { ...(action.execution ?? { mechanic: "generic" }), ...(preset ? { behaviorId: preset.id, mechanic: preset.mechanic, motion: preset.motion, bodyPart: preset.bodyPart } : { behaviorId: undefined }) } }); }} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Custom / no preset</option>{POWER_BEHAVIOR_LIBRARY.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                                <div className="rounded-md border bg-background/60 p-3 text-xs text-muted-foreground">{getPowerBehavior(action.execution?.behaviorId)?.description ?? "Choose a reusable behavior to prefill the action. You can still customize its mechanics below."}</div>
                            </div>
                            {getPowerBehavior(action.execution?.behaviorId) && <p className="text-xs text-muted-foreground">{getPowerBehavior(action.execution?.behaviorId)?.note}</p>}
                            <h4 className="pt-2 text-sm font-semibold">Execution mechanics</h4>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                <label className="space-y-1 text-sm"><span>Mechanic</span><select value={action.execution?.mechanic ?? "generic"} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), mechanic: event.target.value as NonNullable<PowerAction["execution"]>["mechanic"] } })} className="w-full rounded-md border bg-background px-3 py-2">{mechanics.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Motion</span><select disabled={executionHints.motionDisabled} title={executionHints.motionDisabled ? executionHints.note : undefined} value={action.execution?.motion ?? "strike"} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), motion: event.target.value as NonNullable<PowerAction["execution"]>["motion"] } })} className="w-full rounded-md border bg-background px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50">{motions.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Body part</span><select disabled={executionHints.bodyPartDisabled} title={executionHints.bodyPartDisabled ? executionHints.note : undefined} value={action.execution?.bodyPart ?? "right-arm"} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), bodyPart: event.target.value as NonNullable<PowerAction["execution"]>["bodyPart"] } })} className="w-full rounded-md border bg-background px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50">{bodyParts.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Extension multiplier</span><input type="number" min="1" max="3" step="0.05" value={action.execution?.extensionMultiplier ?? 1.65} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), extensionMultiplier: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Motion duration (ms)</span><input type="number" min="100" max="5000" step="50" value={action.execution?.durationMs ?? 520} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), durationMs: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Recovery (ms)</span><input type="number" min="100" max="5000" step="50" value={action.execution?.recoveryMs ?? 420} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), recoveryMs: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            </div>
                            {action.execution?.behaviorId === "multi-hit" && <div className="grid gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.04] p-3" data-multi-hit-editor={action.id ?? `${selected.id}-${index}`}>
                                <div><h4 className="text-sm font-semibold">Multi-hit scheduling</h4><p className="text-xs text-muted-foreground">Fixed-step per-hit damage. The per-hit total must equal the action damage (or the derived total if no balance override exists). Leave blank only for the legacy Power 8 Rapid Strikes fallback.</p></div>
                                <div className="grid gap-3 sm:grid-cols-3">
                                    <label className="space-y-1 text-xs"><span>Hit count (2–8)</span><input aria-label={`${action.name} multi-hit hitCount`} type="number" min={2} max={8} step={1} value={action.execution?.multiHit?.hitCount ?? ""} onChange={event => { if (event.target.value === "") setMultiHitConfig(index, null); else setMultiHitConfig(index, { hitCount: Number(event.target.value) }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                    <label className="space-y-1 text-xs"><span>Interval (ms, 80–1000)</span><input aria-label={`${action.name} multi-hit hitIntervalMs`} type="number" min={80} max={1000} step={10} value={action.execution?.multiHit?.hitIntervalMs ?? ""} onChange={event => { if (event.target.value !== "") setMultiHitConfig(index, { hitIntervalMs: Number(event.target.value) }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                    <label className="space-y-1 text-xs"><span>Damage per hit (comma-separated)</span><input aria-label={`${action.name} multi-hit damagePerHit`} value={action.execution?.multiHit?.damagePerHit?.join(", ") ?? ""} placeholder="e.g. 16, 16, 15" onChange={event => { const values = event.target.value.split(",").map(part => Number(part.trim())).filter(Number.isFinite); if (event.target.value.trim() === "") setMultiHitConfig(index, null); else setMultiHitConfig(index, { damagePerHit: values }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                </div>
                                {action.execution?.multiHit && <p className="text-xs text-muted-foreground">Per-hit total: {action.execution.multiHit.damagePerHit.reduce((sum, damage) => sum + damage, 0)}</p>}
                            </div>}
                            {executionHints.note && <p className="text-xs text-muted-foreground">{executionHints.note}</p>}
                        </div>
                        <div className="space-y-3 rounded-lg border p-3">
                            <div><h4 className="text-sm font-semibold">Action visual sequence</h4><p className="text-xs text-muted-foreground">Select multiple saved profiles for this action. Profiles can also be reused by other actions and powers.</p></div>
                            <div className="grid gap-2 sm:grid-cols-2">{profiles.map(profile => <label key={profile.id} className={`flex cursor-pointer items-center gap-2 rounded border px-3 py-2 text-xs ${(action.visualProfileIds ?? []).includes(profile.id) ? "border-primary bg-primary/10" : "hover:bg-muted"}`}><input aria-label={`Assign ${profile.name} (${profile.type}) to ${action.name}`} type="checkbox" checked={(action.visualProfileIds ?? []).includes(profile.id)} onChange={e => patchAction(index, { visualProfileIds: e.target.checked ? [...(action.visualProfileIds ?? []), profile.id] : (action.visualProfileIds ?? []).filter(id => id !== profile.id) })} /><span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full border" style={{ backgroundColor: profile.primaryColor }} /><span className="font-medium">{profile.name}</span><span className="ml-auto text-muted-foreground">{profile.type}</span></label>)}</div>
                            {(action.visualProfileIds ?? []).length > 0 && <div className="space-y-1"><h5 className="text-xs font-semibold">Sequence order</h5>{(action.visualProfileIds ?? []).map((profileId, sequenceIndex) => { const profile = profiles.find(item => item.id === profileId); if (!profile) return null; return <div key={profileId} className="flex items-center gap-2 rounded border px-2 py-1.5 text-xs"><span className="w-5 text-muted-foreground">{sequenceIndex + 1}.</span><span aria-hidden="true" className="h-3 w-3 rounded-full border" style={{ backgroundColor: profile.primaryColor }} /><span className="flex-1">{profile.name} <span className="text-muted-foreground">({profile.type})</span></span><button type="button" aria-label={`Move ${profile.name} earlier`} disabled={sequenceIndex === 0} onClick={() => { const ids = [...(action.visualProfileIds ?? [])]; [ids[sequenceIndex - 1], ids[sequenceIndex]] = [ids[sequenceIndex], ids[sequenceIndex - 1]]; patchAction(index, { visualProfileIds: ids }); }} className="rounded border px-2 py-1 disabled:opacity-40">↑</button><button type="button" aria-label={`Move ${profile.name} later`} disabled={sequenceIndex === (action.visualProfileIds?.length ?? 0) - 1} onClick={() => { const ids = [...(action.visualProfileIds ?? [])]; [ids[sequenceIndex + 1], ids[sequenceIndex]] = [ids[sequenceIndex], ids[sequenceIndex + 1]]; patchAction(index, { visualProfileIds: ids }); }} className="rounded border px-2 py-1 disabled:opacity-40">↓</button></div>; })}</div>}
                            {profiles.length === 0 && <p className="text-xs text-amber-700">Create and save a visual profile in the library first.</p>}
                            <PowerVisualPreview profiles={[...(action.visualProfileIds ?? []).flatMap(profileId => { const profile = profiles.find(item => item.id === profileId); return profile ? [profile] : []; }), ...(action.visualProfiles ?? [])]} action={action} powerName={selected.name} previewId={`action-preview-${selected.id}-${index}`} sizeManipulation={selectedSizeConfig} characterSizeOverride={selectedSizeOverride} characterId={selectedPreviewCharacter?.id ?? null} />
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {(["cast", "movement", "recovery"] as const).map(cue => <label key={cue} className="space-y-1 text-xs"><span>Character {cue} animation cue</span><input value={action.characterAnimation?.[cue] ?? ""} onChange={e => patchAction(index, { characterAnimation: { ...action.characterAnimation, [cue]: e.target.value || undefined } })} placeholder="Existing animation id / cue" className="w-full rounded border bg-background px-2 py-2" /></label>)}
                                <label className="space-y-1 text-xs"><span>Reaction animation</span><input value={action.reactionAnimation ?? ""} onChange={e => patchAction(index, { reactionAnimation: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Impact presentation</span><input value={action.impactPresentation ?? ""} onChange={e => patchAction(index, { impactPresentation: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Sound cue reference</span><input value={action.soundCue ?? ""} onChange={e => patchAction(index, { soundCue: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                            </div>
                        </div>
                    </article>;
                    })}
                    <button onClick={() => updateActions([...actions, { id: crypto.randomUUID(), name: "New technique", description: "", combatRole: "Offensive", activationType: "Action", range: "Ranged", targetType: "Single Target" }])} className="rounded-lg border px-4 py-2 text-sm hover:bg-muted">+ Add technique</button>
                    {message && <p className="text-sm text-muted-foreground">{message}</p>}
                </> : <div className="rounded-xl border p-8 text-sm text-muted-foreground">Select a power to configure its techniques.</div>}
            </section>
        </main>
    );
}
