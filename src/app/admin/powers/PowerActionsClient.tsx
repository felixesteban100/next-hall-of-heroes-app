"use client";

import { useMemo, useState } from "react";
import type { PowerAction, PowerVisualAnchor, PowerVisualProfile, PowerVisualType } from "@/types";
import { POWER_BEHAVIOR_LIBRARY, getPowerBehavior } from "@/lib/power-behaviors";
import type { StatusEffectType } from "@/lib/matchup/combat/types/types";
import { PowerVisualPreview } from "./PowerVisualPreview";

export type PowerActionRow = { id: number; name: string; description: string; combatRole: string; actions: PowerAction[] };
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

export function PowerActionsClient({ powers, initialProfiles }: { powers: PowerActionRow[]; initialProfiles: PowerVisualProfile[] }) {
    const [query, setQuery] = useState("");
    const [selectedId, setSelectedId] = useState<number | null>(powers[0]?.id ?? null);
    const [drafts, setDrafts] = useState<Record<number, DraftAction[]>>({});
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState("");
    const [profiles, setProfiles] = useState(initialProfiles);
    const [profileDraft, setProfileDraft] = useState<PowerVisualProfile | null>(null);
    const [profileMessage, setProfileMessage] = useState("");
    const filtered = useMemo(() => powers.filter(power => power.name.toLowerCase().includes(query.toLowerCase())).slice(0, 300), [powers, query]);
    const selected = powers.find(power => power.id === selectedId) ?? null;
    const actions = selected ? drafts[selected.id] ?? selected.actions as DraftAction[] : [];

    const updateActions = (next: DraftAction[]) => {
        if (!selected) return;
        setDrafts(current => ({ ...current, [selected.id]: next }));
        setMessage("");
    };
    const patchAction = (index: number, patch: Partial<DraftAction>) => {
        updateActions(actions.map((action, i) => i === index ? { ...action, ...patch } : action));
    };
    const save = async () => {
        if (!selected) return;
        setSaving(true);
        setMessage("");
        try {
            const normalizedActions = actions.map(action => ({
                ...action,
                combatRole: inferredRole(action),
                range: action.range ?? "Global",
                targetType: inferredTarget(action),
            }));
            const response = await fetch("/api/admin/power-actions", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ powerId: selected.id, actions: normalizedActions }),
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to save actions.");
            setDrafts(current => ({ ...current, [selected.id]: normalizedActions }));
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
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search powersâ€¦" className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
                <div className="max-h-[70vh] space-y-1 overflow-y-auto rounded-xl border p-2">
                    {filtered.map(power => <button key={power.id} onClick={() => setSelectedId(power.id)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${selectedId === power.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                        <span className="block font-medium">{power.name}</span><span className="text-xs opacity-70">#{power.id} Â· {power.actions.length} actions</span>
                    </button>)}
                </div>
            </aside>
            <section className="min-w-0 space-y-4">
                <details className="rounded-xl border p-4">
                    <summary className="cursor-pointer font-semibold">Reusable visual profile library <span className="text-xs font-normal text-muted-foreground">{profiles.length} profiles Â· save here, then assign to actions</span></summary>
                    <div className="mt-4 grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                        <div className="space-y-2"><button type="button" onClick={() => { setProfileDraft(emptyProfile()); setProfileMessage(""); }} className="w-full rounded-md border px-3 py-2 text-sm">+ New profile</button>
                            {profiles.map(profile => <button type="button" key={profile.id} onClick={() => { setProfileDraft({ ...profile }); setProfileMessage(""); }} className={`block w-full rounded-md px-3 py-2 text-left text-sm ${profileDraft?.id === profile.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{profile.name}<span className="block text-xs opacity-70">{profile.type} Â· {profile.id}</span></button>)}</div>
                        {profileDraft ? <div className="space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                <label className="space-y-1 text-xs"><span>Name</span><input value={profileDraft.name} onChange={e => updateProfile({ name: e.target.value })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Visual type</span><select value={profileDraft.type} onChange={e => updateProfile({ type: e.target.value as PowerVisualType })} className="w-full rounded border bg-background px-2 py-2">{visualTypes.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Shape</span><select value={profileDraft.shape ?? "sphere"} onChange={e => updateProfile({ shape: e.target.value as PowerVisualProfile["shape"] })} className="w-full rounded border bg-background px-2 py-2">{["sphere", "ring", "disc", "column", "cube", "links", "custom"].map(shape => <option key={shape}>{shape}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Primary color</span><input type="color" value={profileDraft.primaryColor} onChange={e => updateProfile({ primaryColor: e.target.value })} className="h-9 w-full rounded border bg-background" /></label>
                                <label className="space-y-1 text-xs"><span>Secondary color</span><input type="color" value={profileDraft.secondaryColor} onChange={e => updateProfile({ secondaryColor: e.target.value })} className="h-9 w-full rounded border bg-background" /></label>
                                <label className="space-y-1 text-xs"><span>Intensity (0â€“100)</span><input type="number" min="0" max="100" value={profileDraft.intensity} onChange={e => updateProfile({ intensity: Number(e.target.value) })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Duration (ms)</span><input type="number" min="80" max="10000" step="50" value={profileDraft.durationMs} onChange={e => updateProfile({ durationMs: Number(e.target.value) })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Animation cue</span><select value={profileDraft.animationCue ?? "pulse"} onChange={e => updateProfile({ animationCue: e.target.value as PowerVisualProfile["animationCue"] })} className="w-full rounded border bg-background px-2 py-2">{["pulse", "travel", "expand", "orbit", "flicker", "rise", "fade"].map(cue => <option key={cue}>{cue}</option>)}</select></label>
                                <label className="space-y-1 text-xs"><span>Model URL (GLB/GLTF)</span><input type="url" value={profileDraft.modelUrl ?? ""} onChange={e => updateProfile({ modelUrl: e.target.value || undefined })} placeholder="https://â€¦/effect.glb" className="w-full rounded border bg-background px-2 py-2" /></label>
                                {(["width", "height", "depth", "radius"] as const).map(key => <label key={key} className="space-y-1 text-xs"><span>{key}</span><input type="number" min="0.01" max="20" step="0.05" value={profileDraft.dimensions?.[key] ?? 0.5} onChange={e => updateProfile({ dimensions: { ...profileDraft.dimensions, [key]: Number(e.target.value) } })} className="w-full rounded border bg-background px-2 py-2" /></label>)}
                                {(["origin", "destination"] as const).map(which => <label key={which} className="space-y-1 text-xs"><span>{which} anchor</span><select value={profileDraft[which]?.anchor ?? (which === "origin" ? "right-hand" : "impact")} onChange={e => updateProfile({ [which]: { ...profileDraft[which], anchor: e.target.value as PowerVisualAnchor } })} className="w-full rounded border bg-background px-2 py-2">{["actor", "eyes", "head", "left-hand", "right-hand", "target", "impact", "midpoint"].map(anchor => <option key={anchor}>{anchor}</option>)}</select></label>)}
                                {(["origin", "destination"] as const).flatMap(which => (["X", "Y", "Z"] as const).map((axis, axisIndex) => <label key={`${which}-${axis}`} className="space-y-1 text-xs"><span>{which} {axis} offset</span><input type="number" min="-20" max="20" step="0.05" value={profileDraft[which]?.offset?.[axisIndex] ?? 0} onChange={e => { const offset = [...(profileDraft[which]?.offset ?? [0, 0, 0])] as [number, number, number]; offset[axisIndex] = Number(e.target.value); updateProfile({ [which]: { ...profileDraft[which], offset } }); }} className="w-full rounded border bg-background px-2 py-2" /></label>))}
                                <label className="space-y-1 text-xs"><span>Start timing (ms)</span><input type="number" min="0" max="10000" value={profileDraft.timing?.startMs ?? 0} onChange={e => updateProfile({ timing: { ...profileDraft.timing, startMs: Number(e.target.value) } })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>End timing (ms)</span><input type="number" min="1" max="10000" value={profileDraft.timing?.endMs ?? profileDraft.durationMs} onChange={e => updateProfile({ timing: { ...profileDraft.timing, endMs: Number(e.target.value) } })} className="w-full rounded border bg-background px-2 py-2" /></label>
                            </div>
                            <PowerVisualPreview profiles={[profileDraft]} />
                            <div className="flex flex-wrap gap-2"><button onClick={saveProfile} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Save profile</button>{profiles.some(p => p.id === profileDraft.id) && <button onClick={() => void deleteProfile(profileDraft)} className="rounded-md border px-4 py-2 text-sm text-destructive">Delete profile</button>}<span className="self-center text-xs text-muted-foreground" role="status">{profileMessage}</span></div>
                        </div> : <p className="text-sm text-muted-foreground">Create or select a profile to edit and preview its 3D effect.</p>}
                    </div>
                </details>
                {selected ? <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                        <div><h2 className="text-2xl font-semibold">{selected.name}</h2><p className="text-sm text-muted-foreground">#{selected.id} Â· Legacy parent role: {selected.combatRole || "Unclassified"}</p><p className="mt-2 max-w-3xl text-sm text-muted-foreground">{selected.description}</p></div>
                        <button onClick={save} disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Savingâ€¦" : "Save actions"}</button>
                    </div>
                    {actions.map((action, index) => <article key={action.id ?? index} className="space-y-3 rounded-xl border p-4">
                        <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Technique {index + 1}</h3><button onClick={() => updateActions(actions.filter((_, i) => i !== index))} className="text-sm text-destructive">Remove</button></div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1 text-sm"><span>Name</span><input value={action.name} onChange={event => patchAction(index, { name: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            <label className="space-y-1 text-sm"><span>Action role</span><select value={inferredRole(action)} onChange={event => patchAction(index, { combatRole: event.target.value as NonNullable<PowerAction["combatRole"]> })} className="w-full rounded-md border bg-background px-3 py-2">{actionRoles.map(value => <option key={value}>{value}</option>)}</select></label>
                            <label className="space-y-1 text-sm"><span>Activation</span><select value={action.activationType ?? "Action"} onChange={event => patchAction(index, { activationType: event.target.value as PowerAction["activationType"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Instant</option><option>Action</option><option>Passive</option><option>Channeled</option></select></label>
                            <label className="space-y-1 text-sm"><span>Range</span><select value={action.range ?? "Global"} onChange={event => patchAction(index, { range: event.target.value as PowerAction["range"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Self</option><option>Touch</option><option>Melee</option><option>Ranged</option><option>Global</option></select></label>
                            <label className="space-y-1 text-sm"><span>Target type</span><select value={inferredTarget(action)} onChange={event => patchAction(index, { targetType: event.target.value as PowerAction["targetType"] })} className="w-full rounded-md border bg-background px-3 py-2"><option>Self</option><option>Single Target</option><option>Area of Effect (AoE)</option><option>Single Target / AoE</option><option>Self / AoE</option></select></label>
                        </div>
                        <label className="block space-y-1 text-sm"><span>Description</span><textarea value={action.description} onChange={event => patchAction(index, { description: event.target.value })} rows={2} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                        <div className="flex flex-wrap items-center gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={action.isDefault === true} onChange={event => updateActions(actions.map((item, i) => ({ ...item, isDefault: i === index ? event.target.checked : event.target.checked ? false : item.isDefault })))} />Default technique</label></div>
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
                                <label className="space-y-1 text-sm"><span>Motion</span><select value={action.execution?.motion ?? "strike"} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), motion: event.target.value as NonNullable<PowerAction["execution"]>["motion"] } })} className="w-full rounded-md border bg-background px-3 py-2">{motions.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Body part</span><select value={action.execution?.bodyPart ?? "right-arm"} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), bodyPart: event.target.value as NonNullable<PowerAction["execution"]>["bodyPart"] } })} className="w-full rounded-md border bg-background px-3 py-2">{bodyParts.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Extension multiplier</span><input type="number" min="1" max="3" step="0.05" value={action.execution?.extensionMultiplier ?? 1.65} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), extensionMultiplier: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Motion duration (ms)</span><input type="number" min="100" max="5000" step="50" value={action.execution?.durationMs ?? 520} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), durationMs: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Recovery (ms)</span><input type="number" min="100" max="5000" step="50" value={action.execution?.recoveryMs ?? 420} onChange={event => patchAction(index, { execution: { ...(action.execution ?? { mechanic: "generic" }), recoveryMs: Number(event.target.value) } })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            </div>
                        </div>
                        <div className="space-y-3 rounded-lg border p-3">
                            <div><h4 className="text-sm font-semibold">Action visual sequence</h4><p className="text-xs text-muted-foreground">The selected library profiles are passed by ID to the battle renderer, in sequence order.</p></div>
                            <div className="grid gap-2 sm:grid-cols-2">{profiles.map(profile => <label key={profile.id} className="flex items-center gap-2 rounded border px-3 py-2 text-xs"><input type="checkbox" checked={(action.visualProfileIds ?? []).includes(profile.id)} onChange={e => patchAction(index, { visualProfileIds: e.target.checked ? [...(action.visualProfileIds ?? []), profile.id] : (action.visualProfileIds ?? []).filter(id => id !== profile.id) })} /><span className="font-medium">{profile.name}</span><span className="ml-auto text-muted-foreground">{profile.type}</span></label>)}</div>
                            {profiles.length === 0 && <p className="text-xs text-amber-700">Create and save a visual profile in the library first.</p>}
                            <PowerVisualPreview profiles={profiles.filter(profile => (action.visualProfileIds ?? []).includes(profile.id))} />
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {(["cast", "movement", "recovery"] as const).map(cue => <label key={cue} className="space-y-1 text-xs"><span>Character {cue} animation cue</span><input value={action.characterAnimation?.[cue] ?? ""} onChange={e => patchAction(index, { characterAnimation: { ...action.characterAnimation, [cue]: e.target.value || undefined } })} placeholder="Existing animation id / cue" className="w-full rounded border bg-background px-2 py-2" /></label>)}
                                <label className="space-y-1 text-xs"><span>Reaction animation</span><input value={action.reactionAnimation ?? ""} onChange={e => patchAction(index, { reactionAnimation: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Impact presentation</span><input value={action.impactPresentation ?? ""} onChange={e => patchAction(index, { impactPresentation: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Sound cue reference</span><input value={action.soundCue ?? ""} onChange={e => patchAction(index, { soundCue: e.target.value || undefined })} className="w-full rounded border bg-background px-2 py-2" /></label>
                            </div>
                        </div>
                    </article>)}
                    <button onClick={() => updateActions([...actions, { id: crypto.randomUUID(), name: "New technique", description: "", combatRole: "Offensive", activationType: "Action", range: "Ranged", targetType: "Single Target" }])} className="rounded-lg border px-4 py-2 text-sm hover:bg-muted">+ Add technique</button>
                    {message && <p className="text-sm text-muted-foreground">{message}</p>}
                </> : <div className="rounded-xl border p-8 text-sm text-muted-foreground">Select a power to configure its techniques.</div>}
            </section>
        </main>
    );
}
