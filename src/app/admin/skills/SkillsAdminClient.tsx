"use client";

import { useMemo, useState } from "react";
import { CharacterImage } from "@/components/shared/CharacterImage";
import { POWER_BEHAVIOR_LIBRARY } from "@/lib/power-behaviors";
import { MAX_SKILLS_PER_CHARACTER, validateSkillPayload, type SkillDefinition, type SkillExecutionStep, type SkillStatusEffect } from "@/lib/skills/types";

export type SkillCharacterRow = { id: string; name: string; skills: string[], has3dModel: string; image?: string; imageFocus?: string };
type VisualProfileOption = { id: string; name: string; type: string; primaryColor: string };

const BUFF_BEHAVIOR_PRESETS = [
    { id: "super-speed", name: "Super Speed", description: "Boost movement speed for a duration.", role: "Utility", mechanic: "generic", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Movement speed multiplier applies while the buff is active." },
    { id: "growth", name: "Growth", description: "Increase the character's size for a duration.", role: "Utility", mechanic: "generic", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Scale transition applies while the buff is active." },
    { id: "regeneration", name: "Regeneration", description: "Restore health over a duration.", role: "Utility", mechanic: "healing", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Health per second applies while the buff is active." },
] as const;

const BEHAVIOR_PRESETS = [...POWER_BEHAVIOR_LIBRARY, ...BUFF_BEHAVIOR_PRESETS];
const MECHANICS = ["elasticity", "energy-projection", "force-field", "flight", "teleport", "strength", "restraint", "healing", "generic"];
const MOTIONS = ["strike", "grab", "whip", "leap", "extend", "pull", "sweep", "guard", "project"];
const BODY_PARTS = ["left-arm", "right-arm", "both-arms", "left-leg", "right-leg", "both-legs", "torso", "whole-body"];
const TARGET_MODES = ["single-target", "self", "area", "cone", "chain", "multi-target"];
const AREA_SHAPES = ["sphere", "cone", "line", "chain", "circle"];
const ANIMATIONS = ["idle", "walk", "run", "dash", "hover", "fly", "takeoff", "start", "grab-hold", "brake", "turn", "attack", "cast-beam", "cast-projectile", "dodge", "hit", "stagger", "knockout", "recovery"];
const STATUS_TYPES = ["burn", "bleed", "poison", "lifesteal", "life_drain", "stun", "root", "slow", "speed_up", "strength_up", "strength_down", "damage_up", "damage_down", "damage_reduction", "shield", "regen", "focus", "blind", "silence", "freeze", "paralyze", "evasion_up", "invisibility", "invulnerable", "exposed", "armor_break", "healing_block", "energy_drain"];
const BUFF_TYPES = ["super-speed", "growth", "shrinking", "regeneration", "shield", "invisibility", "evasion", "damage-reduction", "invulnerable", "damage-up", "focus", "cleanse"];
const RANGE_LABELS = ["Self", "Touch", "Melee", "Ranged", "Global"];
const SCALING_STATS = ["strength", "speed", "energy", "durability", "intelligence", "combat"];

function emptySkill(): SkillDefinition {
    return {
        schemaVersion: 1,
        id: `skill-${Date.now().toString(36)}`,
        name: "",
        description: "",
        category: "attack",
        behaviorId: "direct-attack",
        execution: { behaviorId: "direct-attack", mechanic: "strength", motion: "strike", bodyPart: "right-arm", durationMs: 350, recoveryMs: 400, maxTargets: 1 },
        targeting: { mode: "single-target", targetType: "Single Target", range: "Melee", maxTargets: 1 },
        damage: { amount: 40 },
        timing: { startupMs: 350, activeMs: 180, recoveryMs: 400 },
        cooldownSeconds: 4,
        resourceCost: { resource: "energy", amount: 10 },
    };
}

function numberOrUndefined(value: string): number | undefined {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function StatusEffectEditor({ effects, onChange, title }: { effects: SkillStatusEffect[]; onChange: (next: SkillStatusEffect[]) => void; title: string }) {
    return (
        <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">{title}</h4>
                <button type="button" onClick={() => onChange([...effects, { type: "burn", durationSeconds: 3, value: 10 }])} className="rounded-md border px-2 py-1 text-xs hover:bg-muted">+ Add effect</button>
            </div>
            {effects.length === 0 && <p className="text-xs text-muted-foreground">No status effects configured.</p>}
            {effects.map((effect, index) => (
                <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px_110px_auto]">
                    <label className="space-y-1 text-xs"><span>Status</span>
                        <select value={effect.type} onChange={event => onChange(effects.map((item, i) => i === index ? { ...item, type: event.target.value } : item))} className="w-full rounded-md border bg-background px-2 py-2">
                            {[effect.type, ...STATUS_TYPES.filter(type => type !== effect.type)].map(type => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1 text-xs"><span>Duration (s)</span>
                        <input type="number" min="0.1" step="0.1" value={effect.durationSeconds ?? effect.duration ?? 3} onChange={event => onChange(effects.map((item, i) => i === index ? { ...item, durationSeconds: Number(event.target.value) } : item))} className="w-full rounded-md border bg-background px-2 py-2" />
                    </label>
                    <label className="space-y-1 text-xs"><span>Value</span>
                        <input type="number" min="0" step="0.1" value={effect.value} onChange={event => onChange(effects.map((item, i) => i === index ? { ...item, value: Number(event.target.value) } : item))} className="w-full rounded-md border bg-background px-2 py-2" />
                    </label>
                    <button type="button" onClick={() => onChange(effects.filter((_, i) => i !== index))} className="self-end rounded-md border px-2 py-2 text-xs text-destructive">Remove</button>
                </div>
            ))}
        </div>
    );
}

export function SkillsAdminClient({ initialSkills, characters: initialCharacters, visualProfiles }: { initialSkills: SkillDefinition[]; characters: SkillCharacterRow[]; visualProfiles: VisualProfileOption[] }) {
    const [skills, setSkills] = useState<SkillDefinition[]>(initialSkills);
    const [characters, setCharacters] = useState<SkillCharacterRow[]>(initialCharacters);
    const [selectedId, setSelectedId] = useState<string | null>(initialSkills[0]?.id ?? null);
    const [creating, setCreating] = useState(false);
    const [draft, setDraft] = useState<SkillDefinition | null>(null);
    const [query, setQuery] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("");
    const [message, setMessage] = useState("");
    const [saving, setSaving] = useState(false);
    const [characterQuery, setCharacterQuery] = useState("");
    const [selectedCharacterId, setSelectedCharacterId] = useState<string>(initialCharacters[0]?.id ?? "");
    const [assignmentDraft, setAssignmentDraft] = useState<string[]>(initialCharacters[0]?.skills ?? []);
    const [assignmentMessage, setAssignmentMessage] = useState("");
    const [assignmentSaving, setAssignmentSaving] = useState(false);
    const [sequenceText, setSequenceText] = useState("");

    const skillsById = useMemo(() => new Map(skills.map(skill => [skill.id, skill])), [skills]);
    const filteredSkills = useMemo(() => {
        const term = query.trim().toLowerCase();
        return skills.filter(skill => {
            if (categoryFilter && skill.category !== categoryFilter) return false;
            if (!term) return true;
            return skill.name.toLowerCase().includes(term) || skill.id.toLowerCase().includes(term) || (skill.behaviorId ?? "").toLowerCase().includes(term);
        });
    }, [skills, query, categoryFilter]);
    const usage = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const character of characters) {
            for (const skillId of character.skills) {
                const list = map.get(skillId) ?? [];
                list.push(character.name);
                map.set(skillId, list);
            }
        }
        return map;
    }, [characters]);
    const filteredCharacters = useMemo(() => {
        const term = characterQuery.trim().toLowerCase();
        if (!term) return characters;
        return characters.filter(character => character.name.toLowerCase().includes(term) || character.id.includes(term));
    }, [characters, characterQuery]);
    const selectedCharacter = characters.find(character => character.id === selectedCharacterId) ?? null;

    const selectSkill = (skill: SkillDefinition) => {
        setSelectedId(skill.id);
        setCreating(false);
        setDraft({ ...skill });
        setSequenceText(skill.execution?.sequence?.length ? JSON.stringify(skill.execution.sequence, null, 2) : "");
        setMessage("");
    };

    const startNewSkill = () => {
        const fresh = emptySkill();
        setCreating(true);
        setSelectedId(null);
        setDraft(fresh);
        setSequenceText("");
        setMessage("");
    };

    const patch = (updates: Partial<SkillDefinition>) => setDraft(current => current ? { ...current, ...updates } : current);
    const patchExecution = (updates: Partial<NonNullable<SkillDefinition["execution"]>>) => setDraft(current => current ? { ...current, execution: { ...(current.execution ?? {}), ...updates } } : current);
    const patchTargeting = (updates: Partial<NonNullable<SkillDefinition["targeting"]>>) => setDraft(current => current ? { ...current, targeting: { ...(current.targeting ?? {}), ...updates } } : current);
    const patchArea = (updates: Partial<NonNullable<SkillDefinition["area"]>>) => setDraft(current => current ? { ...current, area: { ...(current.area ?? {}), ...updates } } : current);
    const patchDamage = (updates: Partial<NonNullable<SkillDefinition["damage"]>>) => setDraft(current => current ? { ...current, damage: { ...(current.damage ?? {}), ...updates } } : current);
    const patchHealing = (updates: Partial<NonNullable<SkillDefinition["healing"]>>) => setDraft(current => current ? { ...current, healing: { ...(current.healing ?? {}), ...updates } } : current);
    const patchBuff = (updates: Partial<NonNullable<SkillDefinition["buff"]>>) => setDraft(current => current ? { ...current, buff: { ...(current.buff ?? {}), ...updates } } : current);
    const patchDebuff = (updates: Partial<NonNullable<SkillDefinition["debuff"]>>) => setDraft(current => current ? { ...current, debuff: { ...(current.debuff ?? {}), ...updates } } : current);
    const patchTiming = (updates: Partial<NonNullable<SkillDefinition["timing"]>>) => setDraft(current => current ? { ...current, timing: { ...(current.timing ?? {}), ...updates } } : current);
    const patchMovement = (updates: Partial<NonNullable<SkillDefinition["movement"]>>) => setDraft(current => current ? { ...current, movement: { ...(current.movement ?? {}), ...updates } } : current);
    const patchAnimations = (updates: Partial<NonNullable<SkillDefinition["animations"]>>) => setDraft(current => current ? { ...current, animations: { ...(current.animations ?? {}), ...updates } } : current);

    const applyBehaviorPreset = (behaviorId: string) => {
        const preset = BEHAVIOR_PRESETS.find(item => item.id === behaviorId);
        if (!preset || !draft) {
            patchExecution({ behaviorId: behaviorId || undefined });
            patch({ behaviorId: behaviorId || undefined });
            return;
        }
        const isBuff = preset.role === "Utility" && ["defensive-shield", "stealth", "cleanse", "healing", "growth", "super-speed", "regeneration"].includes(preset.id);
        const buffType = preset.id === "healing" ? "regeneration" : preset.id === "defensive-shield" ? "shield" : preset.id === "stealth" ? "invisibility" : preset.id;
        patch({
            behaviorId: preset.id,
            category: isBuff ? "buff" : draft.category,
            ...(isBuff ? { buff: { ...(draft.buff ?? {}), type: buffType, durationSeconds: draft.buff?.durationSeconds ?? 5 } } : {}),
            targeting: {
                ...(draft.targeting ?? {}),
                mode: preset.targetType === "Self" ? "self" : preset.targetType.includes("AoE") ? "area" : "single-target",
                targetType: preset.targetType,
                range: preset.range,
            },
        });
        patchExecution({ behaviorId: preset.id, mechanic: preset.mechanic, motion: preset.motion, bodyPart: preset.bodyPart });
    };

    const saveSkill = async () => {
        if (!draft) return;
        let sequence: SkillExecutionStep[] | undefined = undefined;
        if (sequenceText.trim()) {
            try {
                const parsed: unknown = JSON.parse(sequenceText);
                if (!Array.isArray(parsed)) throw new Error("Sequence must be a JSON array.");
                sequence = parsed as SkillExecutionStep[];
            } catch (error) {
                setMessage(error instanceof Error ? error.message : "Sequence must be valid JSON.");
                return;
            }
        }
        const payload: SkillDefinition = {
            ...draft,
            execution: draft.execution || sequence ? { ...(draft.execution ?? {}), ...(sequence ? { sequence } : {}) } : undefined,
        };
        if (sequence === undefined && payload.execution) delete payload.execution.sequence;
        const validation = validateSkillPayload(payload);
        if (!validation.ok) { setMessage(validation.error); return; }
        setSaving(true);
        setMessage("");
        try {
            const endpoint = creating ? "/api/admin/skills" : `/api/admin/skills/${encodeURIComponent(validation.skill.id)}`;
            const response = await fetch(endpoint, {
                method: creating ? "POST" : "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(validation.skill),
            });
            const result = await response.json() as { skill?: SkillDefinition; error?: string };
            if (!response.ok || !result.skill) throw new Error(result.error || "Unable to save skill.");
            const saved = result.skill;
            setSkills(current => [...current.filter(skill => skill.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
            setSelectedId(saved.id);
            setCreating(false);
            setDraft({ ...saved });
            setMessage("Saved to the shared skills collection.");
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Unable to save skill.");
        } finally {
            setSaving(false);
        }
    };

    const deleteSkill = async () => {
        if (!draft || creating) return;
        if (!window.confirm(`Delete skill "${draft.name}"?`)) return;
        setSaving(true);
        setMessage("");
        try {
            const response = await fetch(`/api/admin/skills/${encodeURIComponent(draft.id)}`, { method: "DELETE" });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || "Unable to delete skill.");
            setSkills(current => current.filter(skill => skill.id !== draft.id));
            setDraft(null);
            setSelectedId(null);
            setMessage("Skill deleted.");
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Unable to delete skill.");
        } finally {
            setSaving(false);
        }
    };

    const chooseCharacter = (characterId: string) => {
        setSelectedCharacterId(characterId);
        setAssignmentDraft(characters.find(character => character.id === characterId)?.skills ?? []);
        setAssignmentMessage("");
    };

    const saveAssignments = async () => {
        if (!selectedCharacter) return;
        setAssignmentSaving(true);
        setAssignmentMessage("");
        try {
            const response = await fetch(`/api/admin/characters/${encodeURIComponent(selectedCharacter.id)}/skills`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ skills: assignmentDraft }),
            });
            const result = await response.json() as { skills?: string[]; error?: string };
            if (!response.ok || !Array.isArray(result.skills)) throw new Error(result.error || "Unable to save skill assignments.");
            const saved = result.skills;
            setCharacters(current => current.map(character => character.id === selectedCharacter.id ? { ...character, skills: saved } : character));
            setAssignmentDraft(saved);
            setAssignmentMessage("Saved character skill assignments.");
        } catch (error) {
            setAssignmentMessage(error instanceof Error ? error.message : "Unable to save skill assignments.");
        } finally {
            setAssignmentSaving(false);
        }
    };

    const toggleAssignment = (skillId: string, checked: boolean) => {
        setAssignmentDraft(current => {
            if (checked) {
                if (current.includes(skillId)) return current;
                if (current.length >= MAX_SKILLS_PER_CHARACTER) {
                    setAssignmentMessage(`A character can have at most ${MAX_SKILLS_PER_CHARACTER} skills.`);
                    return current;
                }
                return [...current, skillId];
            }
            return current.filter(id => id !== skillId);
        });
        setAssignmentMessage("");
    };

    const moveAssignment = (index: number, delta: number) => {
        setAssignmentDraft(current => {
            const target = index + delta;
            if (target < 0 || target >= current.length) return current;
            const next = [...current];
            [next[index], next[target]] = [next[target], next[index]];
            return next;
        });
    };

    const preset = BEHAVIOR_PRESETS.find(item => item.id === (draft?.behaviorId ?? draft?.execution?.behaviorId));
    const selectedUsage = draft ? usage.get(draft.id) ?? [] : [];

    return (
        <main className="mx-auto grid w-full max-w-7xl gap-5 p-4 sm:p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="space-y-3">
                <div>
                    <h1 className="text-xl font-semibold">Skills Engine</h1>
                    <p className="text-sm text-muted-foreground">Shared authoritative combat skills. Characters store only ordered skill IDs.</p>
                </div>
                <button type="button" onClick={startNewSkill} className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">+ New skill</button>
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search skills…" className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
                <select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)} aria-label="Filter by category" className="w-full rounded-lg border bg-background px-3 py-2 text-sm">
                    <option value="">All categories</option>
                    <option value="attack">Attack</option>
                    <option value="buff">Buff</option>
                </select>
                <p className="px-1 text-xs text-muted-foreground">Showing {filteredSkills.length} of {skills.length} skill{skills.length === 1 ? "" : "s"}</p>
                <div className="max-h-[55vh] space-y-1 overflow-y-auto rounded-xl border p-2">
                    {filteredSkills.map(skill => (
                        <button type="button" key={skill.id} onClick={() => selectSkill(skill)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${!creating && selectedId === skill.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                            <span className="block font-medium">{skill.name}</span>
                            <span className="block text-xs opacity-70">{skill.category} · {skill.behaviorId ?? "no behavior"} · used by {(usage.get(skill.id) ?? []).length}</span>
                        </button>
                    ))}
                    {filteredSkills.length === 0 && <p className="p-3 text-sm text-muted-foreground">No matching skills.</p>}
                </div>
            </aside>

            <section className="min-w-0 space-y-5">
                {draft ? (
                    <section className="space-y-4 rounded-xl border p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
                            <div>
                                <h2 className="text-2xl font-semibold">{creating ? "New skill" : draft.name || "Untitled skill"}</h2>
                                <p className="text-xs text-muted-foreground">Stable ID: <code>{draft.id}</code>{creating ? " · locked after creation" : " · ID cannot change"}</p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={() => void saveSkill()} disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save skill"}</button>
                                {!creating && <button type="button" onClick={() => void deleteSkill()} disabled={saving} className="rounded-lg border px-4 py-2 text-sm text-destructive disabled:opacity-50">Delete skill</button>}
                            </div>
                        </div>
                        {message && <p role="status" className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{message}</p>}

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            <label className="space-y-1 text-sm"><span>Skill ID</span><input value={draft.id} disabled={!creating} onChange={event => patch({ id: event.target.value })} placeholder="e.g. spider-web-shot" className="w-full rounded-md border bg-background px-3 py-2 disabled:opacity-60" /></label>
                            <label className="space-y-1 text-sm"><span>Name</span><input value={draft.name} onChange={event => patch({ name: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            <label className="space-y-1 text-sm"><span>Category</span><select value={draft.category} onChange={event => patch({ category: event.target.value === "buff" ? "buff" : "attack" })} className="w-full rounded-md border bg-background px-3 py-2"><option value="attack">Attack</option><option value="buff">Buff</option></select></label>
                            <label className="space-y-1 text-sm"><span>Icon</span><input value={draft.icon ?? ""} onChange={event => patch({ icon: event.target.value || undefined })} placeholder="Icon name or URL" className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            <label className="space-y-1 text-sm"><span>Tags (comma-separated)</span><input value={(draft.tags ?? []).join(", ")} onChange={event => patch({ tags: event.target.value.split(",").map(item => item.trim()).filter(Boolean) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                        </div>
                        <label className="block space-y-1 text-sm"><span>Description</span><textarea value={draft.description} onChange={event => patch({ description: event.target.value })} rows={2} className="w-full rounded-md border bg-background px-3 py-2" /></label>

                        <div className="space-y-3 rounded-lg bg-muted/40 p-3">
                            <h3 className="font-semibold">Behavior preset and execution</h3>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="space-y-1 text-sm"><span>Behavior preset</span>
                                    <select value={draft.behaviorId ?? draft.execution?.behaviorId ?? ""} onChange={event => applyBehaviorPreset(event.target.value)} className="w-full rounded-md border bg-background px-3 py-2">
                                        <option value="">Custom behavior</option>
                                        {BEHAVIOR_PRESETS.map(item => <option key={item.id} value={item.id}>{item.name} ({item.role})</option>)}
                                    </select>
                                </label>
                                <label className="space-y-1 text-sm"><span>Behavior ID</span><input value={draft.behaviorId ?? draft.execution?.behaviorId ?? ""} onChange={event => { patch({ behaviorId: event.target.value || undefined }); patchExecution({ behaviorId: event.target.value || undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            </div>
                            {preset && <p className="text-xs text-muted-foreground">{preset.description} {preset.note}</p>}
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <label className="space-y-1 text-sm"><span>Mechanic</span><select value={draft.execution?.mechanic ?? "generic"} onChange={event => patchExecution({ mechanic: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2">{MECHANICS.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Motion</span><select value={draft.execution?.motion ?? "strike"} onChange={event => patchExecution({ motion: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2">{MOTIONS.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Body part</span><select value={draft.execution?.bodyPart ?? "right-arm"} onChange={event => patchExecution({ bodyPart: event.target.value })} className="w-full rounded-md border bg-background px-3 py-2">{BODY_PARTS.map(value => <option key={value}>{value}</option>)}</select></label>
                                <label className="space-y-1 text-sm"><span>Extension multiplier</span><input type="number" min="1" max="10" step="0.05" value={draft.execution?.extensionMultiplier ?? ""} onChange={event => patchExecution({ extensionMultiplier: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Execution duration (ms)</span><input type="number" min="10" step="10" value={draft.execution?.durationMs ?? ""} onChange={event => patchExecution({ durationMs: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Recovery (ms)</span><input type="number" min="10" step="10" value={draft.execution?.recoveryMs ?? ""} onChange={event => patchExecution({ recoveryMs: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                <label className="space-y-1 text-sm"><span>Max targets</span><input type="number" min="1" max="20" step="1" value={draft.execution?.maxTargets ?? ""} onChange={event => patchExecution({ maxTargets: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <label className="space-y-1 text-xs"><span>Multi-hit count</span><input type="number" min="1" max="12" value={draft.execution?.multiHit?.hitCount ?? ""} onChange={event => { const count = numberOrUndefined(event.target.value); const current = draft.execution?.multiHit; patchExecution({ multiHit: count && count > 1 ? { hitCount: count, hitIntervalMs: current?.hitIntervalMs ?? 180, damagePerHit: current?.damagePerHit?.length === count ? current.damagePerHit : Array.from({ length: count }, () => Math.max(1, Math.round((draft.damage?.amount ?? 40) / count))) } : undefined }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Hit interval (ms)</span><input type="number" min="40" step="10" value={draft.execution?.multiHit?.hitIntervalMs ?? ""} onChange={event => { const current = draft.execution?.multiHit; const value = numberOrUndefined(event.target.value); if (current && value) patchExecution({ multiHit: { ...current, hitIntervalMs: value } }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                                <label className="space-y-1 text-xs"><span>Damage per hit</span><input value={draft.execution?.multiHit?.damagePerHit?.join(", ") ?? ""} onChange={event => { const current = draft.execution?.multiHit; if (!current) return; const values = event.target.value.split(",").map(part => Number(part.trim())).filter(Number.isFinite); patchExecution({ multiHit: { ...current, damagePerHit: values } }); }} className="w-full rounded-md border bg-background px-2 py-2" /></label>
                            </div>
                            <label className="block space-y-1 text-xs"><span>Execution sequence (optional JSON array of steps)</span><textarea value={sequenceText} onChange={event => setSequenceText(event.target.value)} rows={3} placeholder='[{"atMs":0,"type":"visual","visualProfileIds":["..."]}]' className="w-full rounded-md border bg-background px-2 py-2 font-mono" /></label>
                        </div>

                        <div className="grid gap-4 lg:grid-cols-2">
                            <div className="space-y-3 rounded-lg border p-3">
                                <h3 className="font-semibold">Targeting and area</h3>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <label className="space-y-1 text-sm"><span>Target mode</span><select value={draft.targeting?.mode ?? "single-target"} onChange={event => patchTargeting({ mode: event.target.value as NonNullable<SkillDefinition["targeting"]>["mode"] })} className="w-full rounded-md border bg-background px-3 py-2">{TARGET_MODES.map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Target type</span><input value={draft.targeting?.targetType ?? ""} onChange={event => patchTargeting({ targetType: event.target.value || undefined })} placeholder="Self / Single Target / AoE" className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Range</span><input value={String(draft.targeting?.range ?? "")} onChange={event => patchTargeting({ range: event.target.value || undefined })} placeholder="Self, Melee, Ranged, Global" className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Range (meters)</span><input type="number" min="0" step="0.1" value={draft.targeting?.rangeMeters ?? ""} onChange={event => patchTargeting({ rangeMeters: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Facing half-angle (radians)</span><input type="number" min="0" max="3.1416" step="0.01" value={draft.targeting?.facingHalfAngleRadians ?? ""} onChange={event => patchTargeting({ facingHalfAngleRadians: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Target max targets</span><input type="number" min="1" step="1" value={draft.targeting?.maxTargets ?? ""} onChange={event => patchTargeting({ maxTargets: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Area shape</span><select value={draft.area?.shape ?? ""} onChange={event => patchArea({ shape: (event.target.value || undefined) as NonNullable<SkillDefinition["area"]>["shape"] })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Not set</option>{AREA_SHAPES.map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Area radius (m)</span><input type="number" min="0" step="0.1" value={draft.area?.radiusMeters ?? ""} onChange={event => patchArea({ radiusMeters: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Area angle (radians)</span><input type="number" min="0" max="6.2832" step="0.01" value={draft.area?.angleRadians ?? ""} onChange={event => patchArea({ angleRadians: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Area max targets</span><input type="number" min="1" step="1" value={draft.area?.maxTargets ?? ""} onChange={event => patchArea({ maxTargets: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Area falloff (0–1)</span><input type="number" min="0" max="1" step="0.05" value={draft.area?.falloff ?? ""} onChange={event => patchArea({ falloff: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                </div>
                            </div>

                            <div className="space-y-3 rounded-lg border p-3">
                                <h3 className="font-semibold">Damage, healing, buff, and debuff</h3>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <label className="space-y-1 text-sm"><span>Damage amount</span><input type="number" min="0" step="1" value={draft.damage?.amount ?? ""} onChange={event => patchDamage({ amount: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Damage mechanic</span><select value={draft.damage?.mechanic ?? ""} onChange={event => patchDamage({ mechanic: event.target.value || undefined })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Not set</option>{MECHANICS.map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Scaling stat</span><select value={draft.damage?.scalingStat ?? ""} onChange={event => patchDamage({ scalingStat: event.target.value || undefined })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Not set</option>{SCALING_STATS.map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Scaling multiplier</span><input type="number" min="0" step="0.05" value={draft.damage?.scalingMultiplier ?? ""} onChange={event => patchDamage({ scalingMultiplier: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Crit chance</span><input type="number" min="0" max="1" step="0.01" value={draft.damage?.critChance ?? ""} onChange={event => patchDamage({ critChance: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Life drain percent</span><input type="number" min="0" max="100" step="1" value={draft.damage?.lifeDrainPercent ?? ""} onChange={event => patchDamage({ lifeDrainPercent: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(draft.damage?.canMiss)} onChange={event => patchDamage({ canMiss: event.target.checked || undefined })} />Damage can miss</label>
                                    <label className="space-y-1 text-sm"><span>Healing amount</span><input type="number" min="0" step="1" value={draft.healing?.amount ?? ""} onChange={event => patchHealing({ amount: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Healing percent max HP</span><input type="number" min="0" max="100" step="1" value={draft.healing?.percentMaxHp ?? ""} onChange={event => patchHealing({ percentMaxHp: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Healing duration (s)</span><input type="number" min="0" step="0.5" value={draft.healing?.durationSeconds ?? ""} onChange={event => patchHealing({ durationSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Healing tick interval (s)</span><input type="number" min="0" step="0.1" value={draft.healing?.tickIntervalSeconds ?? ""} onChange={event => patchHealing({ tickIntervalSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(draft.healing?.overTime)} onChange={event => patchHealing({ overTime: event.target.checked || undefined })} />Healing over time</label>
                                    <label className="space-y-1 text-sm"><span>Buff type</span><select value={draft.buff?.type ?? ""} onChange={event => patchBuff({ type: event.target.value || undefined })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">None</option>{BUFF_TYPES.map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Buff duration (s)</span><input type="number" min="0" step="0.5" value={draft.buff?.durationSeconds ?? ""} onChange={event => patchBuff({ durationSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Speed multiplier</span><input type="number" min="0.1" step="0.05" value={draft.buff?.speedMultiplier ?? draft.speed?.multiplier ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patchBuff({ speedMultiplier: value }); patch({ speed: value != null ? { ...(draft.speed ?? {}), multiplier: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Growth/shrink scale</span><input type="number" min="0.1" max="5" step="0.05" value={draft.buff?.scale ?? draft.growth?.scale ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patchBuff({ scale: value }); patch({ growth: value != null ? { ...(draft.growth ?? {}), scale: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Scale transition (ms)</span><input type="number" min="0" step="25" value={draft.buff?.transitionMs ?? draft.growth?.transitionMs ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patchBuff({ transitionMs: value }); patch({ growth: value != null ? { ...(draft.growth ?? {}), transitionMs: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Regen HP per second</span><input type="number" min="0" step="0.5" value={draft.buff?.healthPerSecond ?? draft.regeneration?.healthPerSecond ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patchBuff({ healthPerSecond: value }); patch({ regeneration: value != null ? { ...(draft.regeneration ?? {}), healthPerSecond: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Regen total healing</span><input type="number" min="0" step="1" value={draft.buff?.totalHealing ?? draft.regeneration?.totalHealing ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patchBuff({ totalHealing: value }); patch({ regeneration: value != null ? { ...(draft.regeneration ?? {}), totalHealing: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Buff movement animation</span><select value={draft.buff?.movementAnimation ?? draft.speed?.animation ?? ""} onChange={event => { const value = event.target.value || undefined; patchBuff({ movementAnimation: value }); patch({ speed: value ? { ...(draft.speed ?? {}), animation: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Default</option>{["run", "sprint", "dash", "walk"].map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Debuff duration (s)</span><input type="number" min="0" step="0.5" value={draft.debuff?.durationSeconds ?? ""} onChange={event => patchDebuff({ durationSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                </div>
                            </div>
                        </div>

                        <div className="grid gap-4 lg:grid-cols-2">
                            <StatusEffectEditor title="Skill status effects" effects={draft.statusEffects ?? []} onChange={next => patch({ statusEffects: next.length ? next : undefined })} />
                            <StatusEffectEditor title="Buff status effects" effects={draft.buff?.statusEffects ?? []} onChange={next => patchBuff({ statusEffects: next.length ? next : undefined })} />
                            <StatusEffectEditor title="Debuff status effects" effects={draft.debuff?.statusEffects ?? []} onChange={next => patchDebuff({ statusEffects: next.length ? next : undefined })} />
                            <div className="space-y-3 rounded-lg border p-3">
                                <h3 className="font-semibold">Timing, cooldown, resource cost, and movement</h3>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <label className="space-y-1 text-sm"><span>Startup (ms)</span><input type="number" min="0" step="10" value={draft.timing?.startupMs ?? ""} onChange={event => patchTiming({ startupMs: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Active (ms)</span><input type="number" min="0" step="10" value={draft.timing?.activeMs ?? ""} onChange={event => patchTiming({ activeMs: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Recovery (ms)</span><input type="number" min="0" step="10" value={draft.timing?.recoveryMs ?? ""} onChange={event => patchTiming({ recoveryMs: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Duration (s)</span><input type="number" min="0" step="0.5" value={draft.durationSeconds ?? ""} onChange={event => patch({ durationSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Cooldown (s)</span><input type="number" min="0" max="600" step="0.5" value={draft.cooldownSeconds ?? ""} onChange={event => patch({ cooldownSeconds: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Resource cost (energy)</span><input type="number" min="0" max="1000" step="1" value={draft.resourceCost?.amount ?? ""} onChange={event => { const value = numberOrUndefined(event.target.value); patch({ resourceCost: value != null ? { resource: "energy", amount: value } : undefined }); }} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Movement behavior</span><select value={draft.movement?.behavior ?? ""} onChange={event => patchMovement({ behavior: (event.target.value || undefined) as NonNullable<SkillDefinition["movement"]>["behavior"] })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">None</option>{["dash", "teleport", "jump", "charge", "pull", "push"].map(value => <option key={value}>{value}</option>)}</select></label>
                                    <label className="space-y-1 text-sm"><span>Movement max distance (m)</span><input type="number" min="0" step="0.5" value={draft.movement?.maxDistanceMeters ?? ""} onChange={event => patchMovement({ maxDistanceMeters: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Jump/leap arc height (m)</span><input type="number" min="0" step="0.1" value={draft.movement?.arcHeightMeters ?? ""} onChange={event => patchMovement({ arcHeightMeters: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Movement speed</span><input type="number" min="0" step="0.1" value={draft.movement?.speed ?? ""} onChange={event => patchMovement({ speed: numberOrUndefined(event.target.value) })} className="w-full rounded-md border bg-background px-3 py-2" /></label>
                                    <label className="space-y-1 text-sm"><span>Movement direction</span><select value={draft.movement?.direction ?? ""} onChange={event => patchMovement({ direction: (event.target.value || undefined) as NonNullable<SkillDefinition["movement"]>["direction"] })} className="w-full rounded-md border bg-background px-3 py-2"><option value="">Not set</option><option value="self">Self</option><option value="toward-target">Toward target</option><option value="away-from-target">Away from target</option></select></label>
                                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(draft.movement?.teleport)} onChange={event => patchMovement({ teleport: event.target.checked || undefined })} />Teleport movement</label>
                                </div>
                            </div>
                        </div>

                        <div className="grid gap-4 lg:grid-cols-2">
                            <div className="space-y-3 rounded-lg border p-3">
                                <h3 className="font-semibold">Animations and sound cues</h3>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {(["cast", "movement", "recovery"] as const).map(cue => (
                                        <label key={cue} className="space-y-1 text-sm"><span>{cue} animation</span>
                                            <input list={`animations-${cue}`} value={draft.animations?.[cue] ?? ""} onChange={event => patchAnimations({ [cue]: event.target.value || undefined })} placeholder="e.g. attack" className="w-full rounded-md border bg-background px-3 py-2" />
                                            <datalist id={`animations-${cue}`}>{ANIMATIONS.map(value => <option key={value} value={value} />)}</datalist>
                                        </label>
                                    ))}
                                    {(["reaction", "impact", "soundCue"] as const).map(cue => (
                                        <label key={cue} className="space-y-1 text-sm"><span>{cue === "soundCue" ? "Sound cue" : `${cue} animation`}</span>
                                            <input value={draft.animations?.[cue] ?? ""} onChange={event => patchAnimations({ [cue]: event.target.value || undefined })} placeholder={cue === "soundCue" ? "Sound cue id" : "Animation cue"} className="w-full rounded-md border bg-background px-3 py-2" />
                                        </label>
                                    ))}
                                </div>
                            </div>
                            <div className="space-y-3 rounded-lg border p-3">
                                <h3 className="font-semibold">Visual effects</h3>
                                <p className="text-xs text-muted-foreground">Reference reusable visual profiles from the Hall library. H3D falls back to behavior-derived effects when none are configured.</p>
                                <div className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
                                    {visualProfiles.map(profile => {
                                        const checked = (draft.visualProfileIds ?? []).includes(profile.id);
                                        return (
                                            <label key={profile.id} className={`flex cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-xs ${checked ? "border-primary bg-primary/10" : "hover:bg-muted"}`}>
                                                <input type="checkbox" checked={checked} onChange={event => patch({ visualProfileIds: event.target.checked ? [...(draft.visualProfileIds ?? []), profile.id] : (draft.visualProfileIds ?? []).filter(id => id !== profile.id) })} />
                                                <span className="h-3 w-3 shrink-0 rounded-full border" style={{ backgroundColor: profile.primaryColor }} />
                                                <span className="min-w-0 truncate font-medium">{profile.name}</span>
                                                <span className="ml-auto text-muted-foreground">{profile.type}</span>
                                            </label>
                                        );
                                    })}
                                    {visualProfiles.length === 0 && <p className="text-xs text-muted-foreground">No visual profiles found in the Hall library.</p>}
                                </div>
                                {(draft.visualProfileIds ?? []).length > 0 && (
                                    <div className="space-y-1">
                                        <h4 className="text-xs font-semibold">Sequence order</h4>
                                        {(draft.visualProfileIds ?? []).map((profileId, index) => {
                                            const profile = visualProfiles.find(item => item.id === profileId);
                                            return (
                                                <div key={profileId} className="flex items-center gap-2 rounded border px-2 py-1 text-xs">
                                                    <span className="w-5 text-muted-foreground">{index + 1}.</span>
                                                    <span className="flex-1 truncate">{profile?.name ?? profileId}</span>
                                                    <button type="button" disabled={index === 0} onClick={() => { const ids = [...(draft.visualProfileIds ?? [])];[ids[index - 1], ids[index]] = [ids[index], ids[index - 1]]; patch({ visualProfileIds: ids }); }} className="rounded border px-2 py-0.5 disabled:opacity-40">↑</button>
                                                    <button type="button" disabled={index === (draft.visualProfileIds?.length ?? 0) - 1} onClick={() => { const ids = [...(draft.visualProfileIds ?? [])];[ids[index + 1], ids[index]] = [ids[index], ids[index + 1]]; patch({ visualProfileIds: ids }); }} className="rounded border px-2 py-0.5 disabled:opacity-40">↓</button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>

                        <section className="rounded-lg border p-3">
                            <h3 className="font-semibold">Characters using this skill</h3>
                            {selectedUsage.length === 0 ? (
                                <p className="mt-1 text-sm text-muted-foreground">{creating ? "Save the skill before assigning it to characters." : "No character uses this skill yet."}</p>
                            ) : (
                                /* selectedUsage.join(", ") */
                                <p className="mt-1 text-sm">{selectedUsage.length} character{selectedUsage.length === 1 ? "" : "s"}: {" "}
                                    {selectedUsage.map((character, i) => (
                                        <span key={`${character}-${i}`} className={characters.find(c => c.name === character)?.has3dModel != "" ? "font-semibold text-primary" : ""}>{character} {i < selectedUsage.length - 1 ? ", " : ""}</span>
                                    ))}
                                </p>
                            )}
                        </section>
                    </section>
                ) : (
                    <div className="rounded-xl border p-8 text-sm text-muted-foreground">Select a skill or create a new one to configure its behavior, targeting, effects, timing, and visuals.</div>
                )}

                <section className="space-y-3 rounded-xl border p-4">
                    <div>
                        <h2 className="text-xl font-semibold">Character skill assignments</h2>
                        <p className="text-sm text-muted-foreground">Assign reusable skill IDs to a character. The order is the character's skill button order. A skill can be shared by many characters.</p>
                    </div>
                    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
                        <div className="space-y-2">
                            <input value={characterQuery} onChange={event => setCharacterQuery(event.target.value)} placeholder="Search characters…" className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
                            <div className="max-h-80 space-y-1 overflow-y-auto rounded-lg border p-2">
                                {filteredCharacters.map(character => (
                                    <button type="button" key={character.id} onClick={() => chooseCharacter(character.id)} className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm ${selectedCharacterId === character.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                                        <CharacterImage
                                            src={character.image}
                                            alt=""
                                            fallbackLabel={character.name}
                                            imageFocus={character.imageFocus}
                                            className="size-10 shrink-0 rounded-lg border bg-background"
                                        />
                                        <span className="min-w-0">
                                            <span className="block truncate font-medium">{character.name}</span>
                                            <span className="block text-xs opacity-70">#{character.id} · {character.skills.length} skill{character.skills.length === 1 ? "" : "s"}</span>
                                        </span>
                                    </button>
                                ))}
                                {filteredCharacters.length === 0 && <p className="p-3 text-sm text-muted-foreground">No matching characters.</p>}
                            </div>
                        </div>
                        <div className="space-y-3">
                            {selectedCharacter ? (
                                <>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex min-w-0 items-center gap-3">
                                            <CharacterImage
                                                src={selectedCharacter.image}
                                                alt=""
                                                fallbackLabel={selectedCharacter.name}
                                                imageFocus={selectedCharacter.imageFocus}
                                                className="size-12 shrink-0 rounded-lg border bg-background"
                                            />
                                            <div className="min-w-0">
                                                <h3 className="truncate font-semibold">{selectedCharacter.name}</h3>
                                                <p className="text-xs text-muted-foreground">Assigned skills: {assignmentDraft.length} / {MAX_SKILLS_PER_CHARACTER}</p>
                                            </div>
                                        </div>
                                        <button type="button" onClick={() => void saveAssignments()} disabled={assignmentSaving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{assignmentSaving ? "Saving…" : "Save assignments"}</button>
                                    </div>
                                    {assignmentDraft.length > 0 && (
                                        <div className="space-y-1 rounded-lg border p-2">
                                            <h4 className="text-xs font-semibold">Skill button order</h4>
                                            {assignmentDraft.map((skillId, index) => (
                                                <div key={skillId} className="flex items-center gap-2 rounded border px-2 py-1.5 text-sm">
                                                    <span className="w-5 text-xs text-muted-foreground">{index + 1}.</span>
                                                    <span className="flex-1">{skillsById.get(skillId)?.name ?? skillId} <span className="text-xs text-muted-foreground">({skillId})</span></span>
                                                    <button type="button" disabled={index === 0} onClick={() => moveAssignment(index, -1)} className="rounded border px-2 py-0.5 text-xs disabled:opacity-40">↑</button>
                                                    <button type="button" disabled={index === assignmentDraft.length - 1} onClick={() => moveAssignment(index, 1)} className="rounded border px-2 py-0.5 text-xs disabled:opacity-40">↓</button>
                                                    <button type="button" onClick={() => toggleAssignment(skillId, false)} className="rounded border px-2 py-0.5 text-xs text-destructive">Remove</button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    <div className="space-y-1 rounded-lg border p-2">
                                        <h4 className="text-xs font-semibold">All skills</h4>
                                        <div className="max-h-64 space-y-1 overflow-y-auto">
                                            {skills.map(skill => {
                                                const checked = assignmentDraft.includes(skill.id);
                                                return (
                                                    <label key={skill.id} className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm ${checked ? "bg-primary/10" : "hover:bg-muted"}`}>
                                                        <input type="checkbox" checked={checked} onChange={event => toggleAssignment(skill.id, event.target.checked)} />
                                                        <span className="flex-1">{skill.name} <span className="text-xs text-muted-foreground">({skill.category} · {skill.id})</span></span>
                                                        <span className="text-xs text-muted-foreground">used by {(usage.get(skill.id) ?? []).length}</span>
                                                    </label>
                                                );
                                            })}
                                            {skills.length === 0 && <p className="p-2 text-sm text-muted-foreground">Create skills before assigning them.</p>}
                                        </div>
                                    </div>
                                    {assignmentMessage && <p role="status" className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{assignmentMessage}</p>}
                                </>
                            ) : (
                                <p className="text-sm text-muted-foreground">Select a character to manage assigned skills.</p>
                            )}
                        </div>
                    </div>
                </section>
            </section>
        </main>
    );
}
