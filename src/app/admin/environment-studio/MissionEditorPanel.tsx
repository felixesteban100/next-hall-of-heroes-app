"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import {
  MISSION_ABILITY_CATALOG,
  buildMissionNavigationGrid,
  createDefaultBoss,
  createDefaultEnemyType,
  createDefaultMission,
  findGridPath,
  missionSpawnPosition,
  type MissionAbilityId,
  type MissionBoss,
  type MissionDefinition,
  type MissionEnemyType,
  type MissionNavArea,
  type MissionObjective,
  type MissionPatrolRoute,
  type MissionSpawnGroup,
  type MissionSpawnZone,
  type MissionWave,
  type RealtimeEnvironmentDefinition,
  type ValidationIssue,
  type Vec2Tuple,
} from "@heroes3d/level-kit";
import type { EditorTool } from "./BabylonEnvironmentPreview";
import { MissionModelPreview } from "./MissionModelPreview";

type Selection = { kind: string; id: string } | null;

function Num({ label, value, onChange, step = 0.25, min, max }: { label: string; value: number; onChange: (value: number) => void; step?: number; min?: number; max?: number }) {
  return (
    <label className="block text-[10px] text-muted-foreground">
      {label}
      <input
        className="mt-0.5 h-7 w-full rounded border bg-background px-1.5 text-[11px] text-foreground"
        type="number"
        step={step}
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : 0}
        onChange={event => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function Txt({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  return (
    <label className="block text-[10px] text-muted-foreground">
      {label}
      <input
        className="mt-0.5 h-7 w-full rounded border bg-background px-1.5 text-[11px] text-foreground"
        value={value}
        placeholder={placeholder}
        onChange={event => onChange(event.target.value)}
      />
    </label>
  );
}

function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <label className="block text-[10px] text-muted-foreground">
      {label}
      <select className="mt-0.5 h-7 w-full rounded border bg-background px-1 text-[11px] text-foreground" value={value} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function Btn({ children, onClick, danger, active, title }: { children: React.ReactNode; onClick: () => void; danger?: boolean; active?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={"inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] transition "
        + (danger ? "text-red-600 hover:bg-red-50 " : "hover:bg-muted ")
        + (active ? "border-primary bg-primary text-primary-foreground" : "")}
    >
      {children}
    </button>
  );
}

function Card({ title, subtitle, selected, onSelect, onRemove, children }: {
  title: string;
  subtitle?: string;
  selected?: boolean;
  onSelect?: () => void;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={"space-y-2 rounded border p-2 " + (selected ? "border-primary bg-primary/5" : "bg-muted/20")}>
      <div className="flex items-start gap-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onSelect}>
          <div className="truncate text-xs font-semibold">{title}</div>
          {subtitle && <div className="truncate text-[10px] text-muted-foreground">{subtitle}</div>}
        </button>
        {onRemove && (
          <button type="button" title="Remove" className="rounded border px-1 py-0.5 text-red-500 hover:bg-red-50" onClick={onRemove}>
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

function AbilityChecks({ value, onChange }: { value: MissionAbilityId[]; onChange: (value: MissionAbilityId[]) => void }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] font-medium text-muted-foreground">Supported abilities (H3D combat status/damage systems)</div>
      <div className="grid gap-1">
        {MISSION_ABILITY_CATALOG.map(ability => {
          const checked = value.includes(ability.id);
          return (
            <label key={ability.id} className="flex items-start gap-1.5 text-[10px]" title={ability.description}>
              <input
                type="checkbox"
                checked={checked}
                onChange={event => onChange(event.target.checked ? [...value, ability.id] : value.filter(id => id !== ability.id))}
              />
              <span><b>{ability.label}</b> — {ability.description}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function RigField({ name, url, scale, rotation, onUrl, onScale, onRotation }: {
  name: string;
  url: string;
  scale: number;
  rotation: number;
  onUrl: (value: string) => void;
  onScale: (value: number) => void;
  onRotation: (value: number) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const validate = async () => {
    if (!url.trim()) {
      setResult({ ok: false, message: "No rig URL assigned. This is a clearly labeled placeholder, not a production rig." });
      return;
    }
    setChecking(true);
    try {
      const response = await fetch(`/api/admin/model-proxy?validate=1&url=${encodeURIComponent(url.trim())}`, { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; message?: string; error?: string };
      setResult({ ok: Boolean(payload.ok), message: payload.message ?? payload.error ?? "Validation finished." });
      if (payload.ok) setRefreshKey(key => key + 1);
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : "Validation request failed." });
    } finally {
      setChecking(false);
    }
  };
  const placeholder = !url.trim();
  return (
    <div className="space-y-1.5 rounded border bg-background/60 p-2">
      <div className={`rounded border px-2 py-1 text-[10px] ${placeholder ? "border-amber-400 bg-amber-500/10 text-amber-700" : "border-emerald-400 bg-emerald-500/10 text-emerald-700"}`}>
        {placeholder
          ? "PLACEHOLDER RIG — empty URL. H3D loads a labeled generic fallback until you supply the real model URL."
          : "Rig URL assigned. Validate and preview before publishing."}
      </div>
      <Txt label="3D rig model URL (GLB / glTF 2.0)" value={url} onChange={value => { onUrl(value); setResult(null); }} placeholder="/models/characters/my-character.glb or https://…" />
      <div className="flex flex-wrap items-center gap-1.5">
        <Btn onClick={() => void validate()} title="Fetch the model and check glTF/GLB validity">{checking ? "Validating…" : "Validate & preview"}</Btn>
        <Btn onClick={() => setRefreshKey(key => key + 1)} title="Reload model preview">Reload preview</Btn>
        <span className="text-[10px] text-muted-foreground">Placement: X/Z in inspector · yaw & scale below</span>
      </div>
      {result && (
        <div className={`rounded border px-2 py-1 text-[10px] ${result.ok ? "border-emerald-400 text-emerald-700" : "border-red-300 text-red-700"}`}>
          {result.message}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Num label="Model scale" value={scale} step={0.05} min={0.1} max={10} onChange={value => { onScale(Math.max(0.1, Math.min(10, value))); setRefreshKey(key => key + 1); }} />
        <Num label="Model yaw correction (deg)" value={Number(((rotation * 180) / Math.PI).toFixed(1))} step={5} onChange={value => { onRotation((value * Math.PI) / 180); setRefreshKey(key => key + 1); }} />
      </div>
      <MissionModelPreview url={url} name={name} scale={scale} rotation={rotation} refreshKey={refreshKey} />
    </div>
  );
}

export function MissionEditorPanel({
  realtime,
  update,
  newId,
  selection,
  onSelect,
  tool,
  onTool,
  patrolDraftCount,
  onFinishPatrol,
  onClearPatrol,
  issues,
}: {
  realtime: RealtimeEnvironmentDefinition;
  update: (mutator: (mission: MissionDefinition) => void) => void;
  newId: (prefix: string) => string;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  tool: EditorTool;
  onTool: (tool: EditorTool) => void;
  patrolDraftCount: number;
  onFinishPatrol: () => void;
  onClearPatrol: () => void;
  issues: ValidationIssue[];
}) {
  const mission = realtime.mission ?? createDefaultMission();
  const missionIssues = useMemo(() => issues.filter(issue => issue.path.startsWith("realtime.mission")), [issues]);
  const heroSpawn = (realtime.arena.spawns.heroPoints ?? []).find(point => point.enabled !== false)
    ?? { x: realtime.arena.spawns.centerX, z: realtime.arena.spawns.centerZ };
  const center = realtime.arena.bounds.center;
  const navSummary = useMemo(() => {
    if (!mission.enabled) return null;
    try {
      const grid = buildMissionNavigationGrid(realtime);
      const walkable = Array.from(grid.walkable).filter(value => value === 1).length;
      const targets: Array<{ label: string; point: Vec2Tuple }> = [
        ...mission.bosses.map(boss => ({ label: `Boss ${boss.name}`, point: boss.position as Vec2Tuple })),
        ...mission.enemyPlacements.map(placement => ({ label: `Enemy ${placement.name}`, point: [placement.x, placement.z] as Vec2Tuple })),
        ...mission.spawnZones.map(zone => ({ label: `Zone ${zone.name}`, point: zone.center as Vec2Tuple })),
        ...mission.navigation.patrolRoutes.flatMap(route => route.points.map((point, index) => ({ label: `${route.name} #${index + 1}`, point }))),
      ];
      const failures = targets.filter(target => findGridPath(grid, { x: target.point[0], z: target.point[1] }, { x: heroSpawn.x, z: heroSpawn.z }).length === 0);
      return { cols: grid.cols, rows: grid.rows, walkable, total: grid.walkable.length, targets: targets.length, failures };
    } catch {
      return null;
    }
  }, [mission, realtime, heroSpawn.x, heroSpawn.z]);

  const typeOptions = [{ value: "", label: "— none —" }, ...mission.enemyTypes.map(type => ({ value: type.id, label: `${type.name} (${type.role})` }))];
  const zoneOptions = [{ value: "", label: "— none —" }, ...mission.spawnZones.map(zone => ({ value: zone.id, label: zone.name }))];
  const groupOptions = [{ value: "", label: "— none —" }, ...mission.spawnGroups.map(group => ({ value: group.id, label: group.name }))];
  const routeOptions = [{ value: "", label: "— none —" }, ...mission.navigation.patrolRoutes.map(route => ({ value: route.id, label: route.name }))];
  const waveOptions = [{ value: "", label: "— start immediately —" }, ...mission.waves.map(wave => ({ value: wave.id, label: `${wave.order}. ${wave.name}` }))];

  const updateBoss = (id: string, patch: Partial<MissionBoss>) => update(draft => {
    const boss = draft.bosses.find(item => item.id === id);
    if (boss) Object.assign(boss, patch);
  });
  const updateType = (id: string, patch: Partial<MissionEnemyType>) => update(draft => {
    const type = draft.enemyTypes.find(item => item.id === id);
    if (type) Object.assign(type, patch);
  });
  const updateZone = (id: string, patch: Partial<MissionSpawnZone>) => update(draft => {
    const zone = draft.spawnZones.find(item => item.id === id);
    if (zone) Object.assign(zone, patch);
  });
  const updateGroup = (id: string, patch: Partial<MissionSpawnGroup>) => update(draft => {
    const group = draft.spawnGroups.find(item => item.id === id);
    if (group) Object.assign(group, patch);
  });
  const updateWave = (id: string, patch: Partial<MissionWave>) => update(draft => {
    const wave = draft.waves.find(item => item.id === id);
    if (wave) Object.assign(wave, patch);
  });
  const updateRoute = (id: string, patch: Partial<MissionPatrolRoute>) => update(draft => {
    const route = draft.navigation.patrolRoutes.find(item => item.id === id);
    if (route) Object.assign(route, patch);
  });

  const addBoss = (at?: Vec2Tuple) => {
    const id = newId("boss");
    const base = createDefaultBoss(id, `Boss ${mission.bosses.length + 1}`);
    base.position = at ?? [center[0], center[1] - 8];
    update(draft => { draft.enabled = true; draft.bosses.push(base); });
    onSelect({ kind: "boss", id });
  };
  const addEnemyType = () => {
    const id = newId("enemy");
    update(draft => { draft.enabled = true; draft.enemyTypes.push(createDefaultEnemyType(id, `Enemy type ${draft.enemyTypes.length + 1}`)); });
    onSelect({ kind: "enemy", id });
  };
  const addZone = (at?: Vec2Tuple) => {
    const id = newId("zone");
    update(draft => {
      draft.enabled = true;
      draft.spawnZones.push({
        id, name: `Spawn zone ${draft.spawnZones.length + 1}`, center: at ?? [center[0], center[1] - 6], radius: 4,
        color: "#f59e0b", enemyTypeIds: draft.enemyTypes[0] ? [draft.enemyTypes[0].id] : [], defaultCount: 2, notes: "",
      });
    });
    onSelect({ kind: "zone", id });
  };
  const addPlacement = (at?: Vec2Tuple) => {
    const type = mission.enemyTypes[0];
    if (!type) return;
    const id = newId("enemy-placement");
    update(draft => {
      draft.enabled = true;
      draft.enemyPlacements.push({
        id, name: `${type.name} ${draft.enemyPlacements.length + 1}`, enemyTypeId: type.id, spawnGroupId: type.spawnGroupId,
        waveId: "", x: at ? at[0] : center[0] - 4, z: at ? at[1] : center[1] - 4, heading: 0, patrolRouteId: "",
      });
    });
    onSelect({ kind: "placement", id });
  };
  const addArea = (kind: "walkable" | "restricted", at?: Vec2Tuple) => {
    const id = newId(`${kind}-area`);
    update(draft => {
      draft.enabled = true;
      const list = kind === "walkable" ? draft.navigation.walkableAreas : draft.navigation.restrictedAreas;
      list.push({
        id, name: `${kind === "walkable" ? "Walkable" : "Restricted"} area ${list.length + 1}`, enabled: true, shape: "circle",
        center: at ?? [center[0], center[1]], radius: 6, width: 12, depth: 12, rotation: 0, points: [],
        color: kind === "walkable" ? "#38bdf8" : "#ef4444", notes: "",
      });
    });
    onSelect({ kind: kind === "walkable" ? "walkable" : "restricted", id });
  };
  const addGroup = () => {
    const id = newId("spawn-group");
    update(draft => {
      draft.enabled = true;
      draft.spawnGroups.push({
        id, name: `Spawn group ${draft.spawnGroups.length + 1}`, zoneId: draft.spawnZones[0]?.id ?? "",
        enemyTypeId: draft.enemyTypes[0]?.id ?? "", count: 2, heading: 0, spawnDelaySeconds: 0, notes: "",
      });
    });
    onSelect({ kind: "group", id });
  };
  const addWave = () => {
    const id = newId("wave");
    update(draft => {
      draft.enabled = true;
      const order = draft.waves.length + 1;
      const firstType = draft.enemyTypes[0];
      draft.waves.push({
        id, name: `Wave ${order}`, order, enabled: true,
        triggerType: order === 1 ? "mission-start" : "wave-cleared", triggerDelaySeconds: 0, triggerZoneId: "",
        triggerThreshold: 0.5, triggerTargetId: "",
        simultaneous: true, spawnDelaySeconds: 0, spawnIntervalSeconds: 0.75, maxActiveEnemies: 6,
        entries: firstType ? [{
          id: newId("wave-entry"), enemyTypeId: firstType.id,
          spawnGroupId: firstType.spawnGroupId || draft.spawnGroups[0]?.id || "",
          zoneId: draft.spawnZones[0]?.id || "", count: 2, delaySeconds: 0,
        }] : [],
        notes: "",
      });
    });
  };
  const addObjective = () => {
    const id = newId("objective");
    update(draft => {
      draft.enabled = true;
      draft.objectives.push({
        id, name: `Objective ${draft.objectives.length + 1}`, description: "", type: "defeat-all-enemies",
        targetId: "", targetCount: 1, required: true, order: draft.objectives.length + 1, notes: "",
      });
    });
  };
  const addRouteAtCenter = () => {
    const id = newId("patrol");
    update(draft => {
      draft.enabled = true;
      draft.navigation.patrolRoutes.push({
        id, name: `Patrol route ${draft.navigation.patrolRoutes.length + 1}`, loop: true, waitSeconds: 1,
        points: [[center[0] - 6, center[1] - 4], [center[0] + 6, center[1] - 4]],
        assignedEnemyTypeIds: [], assignedSpawnGroupIds: [], assignedBossIds: [], color: "#22d3ee", notes: "",
      });
    });
    onSelect({ kind: "patrol", id });
  };

  return (
    <div className="space-y-3">
      <section className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mission & encounter</h3>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={mission.enabled} onChange={event => update(draft => { draft.enabled = event.target.checked; })} />
            Mission enabled
          </label>
        </div>
        <p className="text-[10px] text-muted-foreground">Hall authors and validates the encounter. H3D executes waves, AI, A* navigation, combat and objectives from this shared mission contract.</p>
        <Txt label="Mission title" value={mission.title} onChange={value => update(draft => { draft.title = value; })} />
        <label className="block text-[10px] text-muted-foreground">Briefing
          <textarea className="mt-0.5 min-h-16 w-full rounded border bg-background p-2 text-[11px]" value={mission.briefing} onChange={event => update(draft => { draft.briefing = event.target.value; })} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Sel label="Mission difficulty" value={mission.difficulty} onChange={value => update(draft => { draft.difficulty = value as MissionDefinition["difficulty"]; })} options={["easy", "normal", "hard", "nightmare"].map(value => ({ value, label: value }))} />
          <Sel label="Victory condition" value={mission.completion.successCondition} onChange={value => update(draft => { draft.completion.successCondition = value as MissionDefinition["completion"]["successCondition"]; })} options={[
            { value: "all-required-objectives", label: "All required objectives" },
            { value: "defeat-boss", label: "Defeat all bosses" },
            { value: "defeat-all-enemies", label: "Defeat all enemies and waves" },
            { value: "survive", label: "Survive timer" },
          ]} />
          <Num label="Survive timer (seconds)" value={mission.completion.timerSeconds} step={5} min={0} onChange={value => update(draft => { draft.completion.timerSeconds = Math.max(0, value); })} />
          <Txt label="Next level slug (optional)" value={mission.completion.nextLevelSlug} onChange={value => update(draft => { draft.completion.nextLevelSlug = value; })} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Txt label="Victory text" value={mission.completion.victoryText} onChange={value => update(draft => { draft.completion.victoryText = value; })} />
          <Txt label="Defeat text" value={mission.completion.defeatText} onChange={value => update(draft => { draft.completion.defeatText = value; })} />
        </div>
        <div className="grid grid-cols-4 gap-1 text-center text-[10px] text-muted-foreground">
          <div className="rounded bg-muted/40 p-1"><b className="block text-xs text-foreground">{mission.bosses.length}</b>Bosses</div>
          <div className="rounded bg-muted/40 p-1"><b className="block text-xs text-foreground">{mission.enemyTypes.length}</b>Types</div>
          <div className="rounded bg-muted/40 p-1"><b className="block text-xs text-foreground">{mission.waves.length}</b>Waves</div>
          <div className="rounded bg-muted/40 p-1"><b className="block text-xs text-foreground">{mission.objectives.length}</b>Objectives</div>
        </div>
        {missionIssues.length > 0 && (
          <div className="space-y-1">
            {missionIssues.slice(0, 8).map((issue, index) => (
              <div key={index} className={`rounded border px-2 py-1 text-[10px] ${issue.severity === "error" ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
                <AlertTriangle className="mr-1 inline h-3 w-3" />{issue.message}
              </div>
            ))}
            {missionIssues.length > 8 && <div className="text-[10px] text-muted-foreground">+{missionIssues.length - 8} more in Check tab</div>}
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Authoring tools</h3>
        <div className="flex flex-wrap gap-1.5">
          <Btn onClick={() => addBoss()}><Plus className="h-3 w-3" />Add boss</Btn>
          <Btn onClick={addEnemyType}><Plus className="h-3 w-3" />Add enemy type</Btn>
          <Btn onClick={addZone}><Plus className="h-3 w-3" />Add spawn zone</Btn>
          <Btn onClick={addGroup}><Plus className="h-3 w-3" />Add spawn group</Btn>
          <Btn onClick={addWave}><Plus className="h-3 w-3" />Add wave</Btn>
          <Btn onClick={addObjective}><Plus className="h-3 w-3" />Add objective</Btn>
          <Btn onClick={addRouteAtCenter}><Plus className="h-3 w-3" />Add patrol route</Btn>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Btn active={tool === "mission-boss"} onClick={() => onTool("mission-boss")}>Place boss in viewport</Btn>
          <Btn active={tool === "mission-enemy"} onClick={() => onTool("mission-enemy")}>Place enemy in viewport</Btn>
          <Btn active={tool === "mission-zone"} onClick={() => onTool("mission-zone")}>Place spawn zone</Btn>
          <Btn active={tool === "mission-walkable"} onClick={() => onTool("mission-walkable")}>Place walkable area</Btn>
          <Btn active={tool === "mission-restricted"} onClick={() => onTool("mission-restricted")}>Place restricted area</Btn>
          <Btn active={tool === "mission-patrol"} onClick={() => onTool("mission-patrol")}>Draw patrol route</Btn>
        </div>
        {tool === "mission-patrol" && (
          <div className="flex flex-wrap items-center gap-2 rounded bg-amber-500/10 px-2 py-1 text-[11px]">
            <span>{patrolDraftCount} waypoint{patrolDraftCount === 1 ? "" : "s"} clicked</span>
            <Btn onClick={onFinishPatrol}>Finish patrol route</Btn>
            <Btn onClick={onClearPatrol}>Clear points</Btn>
          </div>
        )}
        <p className="text-[10px] text-muted-foreground">Spawn zones, bosses, enemy placements, walkable/restricted areas and patrol routes appear as viewport overlays. Mission spawn previews use deterministic ring positions around each zone.</p>
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bosses / villains ({mission.bosses.length})</h3>
        {mission.bosses.map(boss => (
          <details key={boss.id} open={selection?.kind === "boss" && selection.id === boss.id} className="rounded border">
            <summary className="cursor-pointer px-2 py-1.5 text-xs font-semibold" onClick={() => onSelect({ kind: "boss", id: boss.id })}>
              {boss.name} · {boss.title} · {boss.difficulty} · {boss.health} HP {boss.rigModelUrl.trim() ? "· rig URL" : "· PLACEHOLDER RIG"}
            </summary>
            <div className="space-y-2 border-t p-2">
              <div className="grid grid-cols-2 gap-2">
                <Txt label="Name" value={boss.name} onChange={value => updateBoss(boss.id, { name: value })} />
                <Txt label="Title" value={boss.title} onChange={value => updateBoss(boss.id, { title: value })} />
              </div>
              <RigField
                name={boss.name}
                url={boss.rigModelUrl}
                scale={boss.modelScale}
                rotation={boss.modelRotation}
                onUrl={value => updateBoss(boss.id, { rigModelUrl: value })}
                onScale={value => updateBoss(boss.id, { modelScale: value })}
                onRotation={value => updateBoss(boss.id, { modelRotation: value })}
              />
              <div className="grid grid-cols-3 gap-2">
                <Num label="Max health" value={boss.health} step={10} min={1} onChange={value => updateBoss(boss.id, { health: Math.max(1, value), startingHealth: Math.min(boss.startingHealth, Math.max(1, value)) })} />
                <Num label="Starting health" value={boss.startingHealth} step={10} min={1} max={boss.health} onChange={value => updateBoss(boss.id, { startingHealth: Math.max(1, Math.min(boss.health, value)) })} />
                <Sel label="Difficulty" value={boss.difficulty} onChange={value => updateBoss(boss.id, { difficulty: value as MissionBoss["difficulty"] })} options={["easy", "normal", "hard", "nightmare"].map(value => ({ value, label: value }))} />
                <Num label="Damage" value={boss.damage} step={1} min={0} onChange={value => updateBoss(boss.id, { damage: Math.max(0, value) })} />
                <Num label="Defense" value={boss.defense} step={1} min={0} onChange={value => updateBoss(boss.id, { defense: Math.max(0, value) })} />
                <Num label="Move speed" value={boss.moveSpeed} step={0.1} min={0.1} onChange={value => updateBoss(boss.id, { moveSpeed: value })} />
                <Num label="Turn rate" value={boss.turnRate} step={0.5} min={0.1} onChange={value => updateBoss(boss.id, { turnRate: value })} />
                <Num label="Radius" value={boss.radius} step={0.05} min={0.15} onChange={value => updateBoss(boss.id, { radius: value })} />
                <Num label="Detection range" value={boss.detectionRange} step={0.5} min={1} onChange={value => updateBoss(boss.id, { detectionRange: value })} />
                <Num label="Attack range" value={boss.attackRange} step={0.1} min={0.5} onChange={value => updateBoss(boss.id, { attackRange: value })} />
                <Num label="Attack cooldown (s)" value={boss.attackCooldown} step={0.1} min={0.05} onChange={value => updateBoss(boss.id, { attackCooldown: value })} />
                <Num label="Startup / active / recovery" value={boss.attackStartup} step={0.02} min={0.01} onChange={value => updateBoss(boss.id, { attackStartup: value })} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Num label="Position X" value={boss.position[0]} step={0.5} onChange={value => updateBoss(boss.id, { position: [value, boss.position[1]] })} />
                <Num label="Position Z" value={boss.position[1]} step={0.5} onChange={value => updateBoss(boss.id, { position: [boss.position[0], value] })} />
                <Num label="Heading deg" value={Number(((boss.heading * 180) / Math.PI).toFixed(1))} step={5} onChange={value => updateBoss(boss.id, { heading: (value * Math.PI) / 180 })} />
              </div>
              <AbilityChecks value={boss.abilities} onChange={value => updateBoss(boss.id, { abilities: value })} />
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium text-muted-foreground">Boss phases ({boss.phases.length}) — thresholds descend from 1.0</span>
                  <Btn onClick={() => update(draft => {
                    const target = draft.bosses.find(item => item.id === boss.id);
                    if (!target) return;
                    target.phases.push({ id: newId("boss-phase"), name: `Phase ${target.phases.length + 1}`, healthThreshold: 0.25, abilities: [], damageMultiplier: 1.2, defenseMultiplier: 1, moveSpeedMultiplier: 1.1, attackCooldownMultiplier: 0.9, dialogue: "" });
                  })}><Plus className="h-3 w-3" />Phase</Btn>
                </div>
                {boss.phases.map((phase, phaseIndex) => (
                  <div key={phase.id} className="space-y-1.5 rounded border bg-background/50 p-1.5">
                    <div className="flex items-end gap-1.5">
                      <div className="flex-1"><Txt label={`Phase ${phaseIndex + 1} name`} value={phase.name} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.name = value; })} /></div>
                      <div className="w-20"><Num label="HP ≤ frac" value={phase.healthThreshold} step={0.05} min={0} max={1} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.healthThreshold = Math.max(0, Math.min(1, value)); })} /></div>
                      <button type="button" className="rounded border px-1 py-1 text-red-500" title="Remove phase" onClick={() => update(draft => { const target = draft.bosses.find(item => item.id === boss.id); if (target) target.phases = target.phases.filter((_, index) => index !== phaseIndex); })}><Trash2 className="h-3 w-3" /></button>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <Num label="Damage ×" value={phase.damageMultiplier} step={0.05} min={0.1} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.damageMultiplier = value; })} />
                      <Num label="Defense ×" value={phase.defenseMultiplier} step={0.05} min={0.1} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.defenseMultiplier = value; })} />
                      <Num label="Speed ×" value={phase.moveSpeedMultiplier} step={0.05} min={0.1} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.moveSpeedMultiplier = value; })} />
                      <Num label="Cooldown ×" value={phase.attackCooldownMultiplier} step={0.05} min={0.1} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.attackCooldownMultiplier = value; })} />
                    </div>
                    <Txt label="Phase dialogue / announcement" value={phase.dialogue} onChange={value => update(draft => { const target = draft.bosses.find(item => item.id === boss.id)?.phases[phaseIndex]; if (target) target.dialogue = value; })} />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Sel label="Patrol / approach route" value={boss.patrolRouteId} onChange={value => updateBoss(boss.id, { patrolRouteId: value })} options={routeOptions} />
                <Sel label="Spawns on wave" value={boss.waveId} onChange={value => updateBoss(boss.id, { waveId: value })} options={waveOptions} />
                <Sel label="Defeat condition" value={boss.defeatCondition} onChange={value => updateBoss(boss.id, { defeatCondition: value as MissionBoss["defeatCondition"] })} options={[{ value: "on-defeat", label: "On boss defeat" }, { value: "on-all-enemies", label: "On all enemies defeated" }]} />
                <Sel label="On defeat" value={boss.completionBehavior} onChange={value => updateBoss(boss.id, { completionBehavior: value as MissionBoss["completionBehavior"] })} options={[{ value: "complete-mission", label: "Complete mission" }, { value: "unlock-wave", label: "Unlock next wave" }, { value: "unlock-objective", label: "Unlock objective" }]} />
                <Sel label="Next wave after defeat" value={boss.nextWaveId} onChange={value => updateBoss(boss.id, { nextWaveId: value })} options={waveOptions} />
                <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={boss.activeFromStart} onChange={event => updateBoss(boss.id, { activeFromStart: event.target.checked })} />Active from mission start</label>
              </div>
              <div className="flex gap-1.5">
                <Btn onClick={() => onTool("mission-boss")}>Place new boss in viewport</Btn>
                <Btn danger onClick={() => { update(draft => { draft.bosses = draft.bosses.filter(item => item.id !== boss.id); }); onSelect(null); }}><Trash2 className="h-3 w-3" />Remove boss</Btn>
              </div>
            </div>
          </details>
        ))}
        {!mission.bosses.length && <p className="text-[11px] text-muted-foreground">No boss configured. Add a boss or place one in the viewport.</p>}
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Enemy types ({mission.enemyTypes.length})</h3>
        {mission.enemyTypes.map(type => (
          <details key={type.id} open={selection?.kind === "enemy" && selection.id === type.id} className="rounded border">
            <summary className="cursor-pointer px-2 py-1.5 text-xs font-semibold" onClick={() => onSelect({ kind: "enemy", id: type.id })}>
              {type.name} · {type.role} · {type.health} HP · {type.aiBehavior} {type.rigModelUrl.trim() ? "· rig URL" : "· PLACEHOLDER RIG"}
            </summary>
            <div className="space-y-2 border-t p-2">
              <div className="grid grid-cols-2 gap-2">
                <Txt label="Name" value={type.name} onChange={value => updateType(type.id, { name: value })} />
                <Txt label="Identifier (id)" value={type.id} onChange={value => {
                  const oldId = type.id;
                  const next = value.trim().replace(/[^a-zA-Z0-9_-]/g, "-");
                  if (!next) return;
                  update(draft => {
                    const target = draft.enemyTypes.find(item => item.id === oldId);
                    if (!target) return;
                    target.id = next;
                    for (const zone of draft.spawnZones) zone.enemyTypeIds = zone.enemyTypeIds.map(id => id === oldId ? next : id);
                    for (const group of draft.spawnGroups) if (group.enemyTypeId === oldId) group.enemyTypeId = next;
                    for (const wave of draft.waves) for (const entry of wave.entries) if (entry.enemyTypeId === oldId) entry.enemyTypeId = next;
                    for (const placement of draft.enemyPlacements) if (placement.enemyTypeId === oldId) placement.enemyTypeId = next;
                    for (const route of draft.navigation.patrolRoutes) route.assignedEnemyTypeIds = route.assignedEnemyTypeIds.map(id => id === oldId ? next : id);
                    for (const objective of draft.objectives) if (objective.type === "defeat-enemy-type" && objective.targetId === oldId) objective.targetId = next;
                  });
                  onSelect({ kind: "enemy", id: next });
                }} />
              </div>
              <RigField
                name={type.name}
                url={type.rigModelUrl}
                scale={type.modelScale}
                rotation={type.modelRotation}
                onUrl={value => updateType(type.id, { rigModelUrl: value })}
                onScale={value => updateType(type.id, { modelScale: value })}
                onRotation={value => updateType(type.id, { modelRotation: value })}
              />
              <div className="grid grid-cols-3 gap-2">
                <Sel label="Role" value={type.role} onChange={value => updateType(type.id, { role: value as MissionEnemyType["role"] })} options={["minion", "elite", "ranged", "brute"].map(value => ({ value, label: value }))} />
                <Num label="Max health" value={type.health} step={10} min={1} onChange={value => updateType(type.id, { health: Math.max(1, value), startingHealth: Math.min(type.startingHealth, Math.max(1, value)) })} />
                <Num label="Starting health" value={type.startingHealth} step={10} min={1} max={type.health} onChange={value => updateType(type.id, { startingHealth: Math.max(1, Math.min(type.health, value)) })} />
                <Num label="Damage" value={type.damage} step={1} min={0} onChange={value => updateType(type.id, { damage: Math.max(0, value) })} />
                <Num label="Defense" value={type.defense} step={1} min={0} onChange={value => updateType(type.id, { defense: Math.max(0, value) })} />
                <Num label="Move speed" value={type.moveSpeed} step={0.1} min={0.1} onChange={value => updateType(type.id, { moveSpeed: value })} />
                <Num label="Turn rate" value={type.turnRate} step={0.5} min={0.1} onChange={value => updateType(type.id, { turnRate: value })} />
                <Num label="Radius" value={type.radius} step={0.05} min={0.15} onChange={value => updateType(type.id, { radius: value })} />
                <Num label="Detection range" value={type.detectionRange} step={0.5} min={1} onChange={value => updateType(type.id, { detectionRange: value })} />
                <Num label="Attack range" value={type.attackRange} step={0.1} min={0.5} onChange={value => updateType(type.id, { attackRange: value })} />
                <Num label="Attack cooldown (s)" value={type.attackCooldown} step={0.1} min={0.05} onChange={value => updateType(type.id, { attackCooldown: value })} />
                <Num label="Startup (s)" value={type.attackStartup} step={0.02} min={0.01} onChange={value => updateType(type.id, { attackStartup: value })} />
              </div>
              <AbilityChecks value={type.abilities} onChange={value => updateType(type.id, { abilities: value })} />
              <div className="grid grid-cols-3 gap-2">
                <Sel label="AI behavior" value={type.aiBehavior} onChange={value => updateType(type.id, { aiBehavior: value as MissionEnemyType["aiBehavior"] })} options={[{ value: "chase", label: "Chase with A* navigation" }, { value: "guard", label: "Guard position" }, { value: "patrol", label: "Patrol route" }]} />
                <Sel label="Default patrol route" value={type.patrolRouteId} onChange={value => updateType(type.id, { patrolRouteId: value })} options={routeOptions} />
                <Sel label="Default spawn group" value={type.spawnGroupId} onChange={value => updateType(type.id, { spawnGroupId: value })} options={groupOptions} />
              </div>
              <div className="flex gap-1.5">
                <Btn onClick={() => { onTool("mission-enemy"); }}>Place individual in viewport</Btn>
                <Btn danger onClick={() => { update(draft => {
                  draft.enemyTypes = draft.enemyTypes.filter(item => item.id !== type.id);
                  for (const zone of draft.spawnZones) zone.enemyTypeIds = zone.enemyTypeIds.filter(id => id !== type.id);
                  for (const route of draft.navigation.patrolRoutes) route.assignedEnemyTypeIds = route.assignedEnemyTypeIds.filter(id => id !== type.id);
                }); onSelect(null); }}><Trash2 className="h-3 w-3" />Remove type</Btn>
              </div>
            </div>
          </details>
        ))}
        {!mission.enemyTypes.length && <p className="text-[11px] text-muted-foreground">No enemy types yet. Add at least one mini-enemy type.</p>}
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Spawn zones ({mission.spawnZones.length})</h3>
        {mission.spawnZones.map(zone => (
          <Card
            key={zone.id}
            title={zone.name}
            subtitle={`center ${zone.center[0]}, ${zone.center[1]} · radius ${zone.radius} · preview ${zone.defaultCount} enemies`}
            selected={selection?.kind === "zone" && selection.id === zone.id}
            onSelect={() => onSelect({ kind: "zone", id: zone.id })}
            onRemove={() => update(draft => { draft.spawnZones = draft.spawnZones.filter(item => item.id !== zone.id); for (const group of draft.spawnGroups) if (group.zoneId === zone.id) group.zoneId = ""; for (const wave of draft.waves) { if (wave.triggerZoneId === zone.id) wave.triggerZoneId = ""; for (const entry of wave.entries) if (entry.zoneId === zone.id) entry.zoneId = ""; } })}
          >
            <div className="grid grid-cols-3 gap-2">
              <Txt label="Name" value={zone.name} onChange={value => updateZone(zone.id, { name: value })} />
              <Num label="Center X" value={zone.center[0]} step={0.5} onChange={value => updateZone(zone.id, { center: [value, zone.center[1]] })} />
              <Num label="Center Z" value={zone.center[1]} step={0.5} onChange={value => updateZone(zone.id, { center: [zone.center[0], value] })} />
              <Num label="Radius" value={zone.radius} step={0.5} min={0.5} onChange={value => updateZone(zone.id, { radius: Math.max(0.5, value) })} />
              <Num label="Preview count" value={zone.defaultCount} step={1} min={0} onChange={value => updateZone(zone.id, { defaultCount: Math.max(0, Math.round(value)) })} />
              <label className="block text-[10px] text-muted-foreground">Color<input className="mt-0.5 h-7 w-full rounded border bg-background px-1" type="color" value={zone.color} onChange={event => updateZone(zone.id, { color: event.target.value })} /></label>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] text-muted-foreground">Enemy types assigned to this zone</div>
              <div className="flex flex-wrap gap-1.5">
                {mission.enemyTypes.map(type => (
                  <label key={type.id} className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]">
                    <input type="checkbox" checked={zone.enemyTypeIds.includes(type.id)} onChange={event => updateZone(zone.id, { enemyTypeIds: event.target.checked ? [...zone.enemyTypeIds, type.id] : zone.enemyTypeIds.filter(id => id !== type.id) })} />
                    {type.name}
                  </label>
                ))}
                {!mission.enemyTypes.length && <span className="text-[10px] text-muted-foreground">Add enemy types first.</span>}
              </div>
            </div>
          </Card>
        ))}
        <Btn onClick={() => onTool("mission-zone")}><Plus className="h-3 w-3" />Place spawn zone in viewport</Btn>
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Spawn groups ({mission.spawnGroups.length}) & individual placements ({mission.enemyPlacements.length})</h3>
        {mission.spawnGroups.map(group => (
          <Card key={group.id} title={group.name} subtitle={`${group.count}× ${mission.enemyTypes.find(type => type.id === group.enemyTypeId)?.name ?? "missing type"}`} selected={selection?.kind === "group" && selection.id === group.id} onSelect={() => onSelect({ kind: "group", id: group.id })} onRemove={() => update(draft => { draft.spawnGroups = draft.spawnGroups.filter(item => item.id !== group.id); for (const wave of draft.waves) for (const entry of wave.entries) if (entry.spawnGroupId === group.id) entry.spawnGroupId = ""; })}>
            <div className="grid grid-cols-3 gap-2">
              <Txt label="Name" value={group.name} onChange={value => updateGroup(group.id, { name: value })} />
              <Sel label="Spawn zone" value={group.zoneId} onChange={value => updateGroup(group.id, { zoneId: value })} options={zoneOptions} />
              <Sel label="Enemy type" value={group.enemyTypeId} onChange={value => updateGroup(group.id, { enemyTypeId: value })} options={typeOptions} />
              <Num label="Count" value={group.count} step={1} min={0} onChange={value => updateGroup(group.id, { count: Math.max(0, Math.round(value)) })} />
              <Num label="Heading deg" value={Number(((group.heading * 180) / Math.PI).toFixed(1))} step={5} onChange={value => updateGroup(group.id, { heading: (value * Math.PI) / 180 })} />
              <Num label="Spawn delay (s)" value={group.spawnDelaySeconds} step={0.25} min={0} onChange={value => updateGroup(group.id, { spawnDelaySeconds: Math.max(0, value) })} />
            </div>
          </Card>
        ))}
        <Btn onClick={addGroup}><Plus className="h-3 w-3" />Add spawn group</Btn>
        {mission.enemyPlacements.map(placement => (
          <Card key={placement.id} title={placement.name} subtitle={`${mission.enemyTypes.find(type => type.id === placement.enemyTypeId)?.name ?? "missing type"} · (${placement.x}, ${placement.z})`} selected={selection?.kind === "placement" && selection.id === placement.id} onSelect={() => onSelect({ kind: "placement", id: placement.id })} onRemove={() => update(draft => { draft.enemyPlacements = draft.enemyPlacements.filter(item => item.id !== placement.id); })}>
            <div className="grid grid-cols-3 gap-2">
              <Txt label="Name" value={placement.name} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.name = value; })} />
              <Sel label="Enemy type" value={placement.enemyTypeId} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.enemyTypeId = value; })} options={typeOptions} />
              <Sel label="Spawn group (optional)" value={placement.spawnGroupId} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.spawnGroupId = value; })} options={groupOptions} />
              <Num label="X" value={placement.x} step={0.5} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.x = value; })} />
              <Num label="Z" value={placement.z} step={0.5} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.z = value; })} />
              <Num label="Heading deg" value={Number(((placement.heading * 180) / Math.PI).toFixed(1))} step={5} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.heading = (value * Math.PI) / 180; })} />
              <Sel label="Wave (optional)" value={placement.waveId} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.waveId = value; })} options={waveOptions} />
              <Sel label="Patrol route" value={placement.patrolRouteId} onChange={value => update(draft => { const item = draft.enemyPlacements.find(entry => entry.id === placement.id); if (item) item.patrolRouteId = value; })} options={routeOptions} />
            </div>
          </Card>
        ))}
        <Btn onClick={() => onTool("mission-enemy")}><Plus className="h-3 w-3" />Place individual enemy in viewport</Btn>
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Waves ({mission.waves.length})</h3>
        {mission.waves.map((wave, waveIndex) => (
          <Card key={wave.id} title={`${wave.order}. ${wave.name}`} subtitle={`${wave.entries.reduce((sum, entry) => sum + entry.count, 0)} enemies · trigger ${wave.triggerType} · max ${wave.maxActiveEnemies} active · ${wave.simultaneous ? "simultaneous" : "sequential"}`} selected={selection?.kind === "wave" && selection.id === wave.id} onSelect={() => onSelect({ kind: "wave", id: wave.id })} onRemove={() => update(draft => { draft.waves = draft.waves.filter(item => item.id !== wave.id); })}>
            <div className="grid grid-cols-3 gap-2">
              <Txt label="Name" value={wave.name} onChange={value => updateWave(wave.id, { name: value })} />
              <Num label="Order" value={wave.order} step={1} min={0} onChange={value => updateWave(wave.id, { order: Math.max(0, Math.round(value)) })} />
              <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={wave.enabled} onChange={event => updateWave(wave.id, { enabled: event.target.checked })} />Enabled</label>
              <Sel label="Next-wave trigger" value={wave.triggerType} onChange={value => updateWave(wave.id, { triggerType: value as MissionWave["triggerType"] })} options={[
                { value: "mission-start", label: "Mission start" },
                { value: "wave-cleared", label: "Previous wave cleared" },
                { value: "timer", label: "Timer from mission start" },
                { value: "enter-zone", label: "Heroes enter zone" },
                { value: "boss-hp-below", label: "Boss HP below threshold" },
                { value: "objective-complete", label: "Objective complete" },
              ]} />
              <Num label="Trigger delay (s)" value={wave.triggerDelaySeconds} step={0.5} min={0} onChange={value => updateWave(wave.id, { triggerDelaySeconds: Math.max(0, value) })} />
              {wave.triggerType === "enter-zone" && <Sel label="Trigger zone" value={wave.triggerZoneId} onChange={value => updateWave(wave.id, { triggerZoneId: value })} options={zoneOptions} />}
              {wave.triggerType === "boss-hp-below" && (
                <>
                  <Sel label="Target boss" value={wave.triggerTargetId} onChange={value => updateWave(wave.id, { triggerTargetId: value })} options={[{ value: "", label: "Any boss" }, ...mission.bosses.map(boss => ({ value: boss.id, label: boss.name }))]} />
                  <label className="block text-[10px] text-muted-foreground">HP fraction threshold ({wave.triggerThreshold.toFixed(2)})
                    <input className="mt-1 w-full" type="range" min={0} max={1} step={0.05} value={wave.triggerThreshold} onChange={event => updateWave(wave.id, { triggerThreshold: Number(event.target.value) })} />
                  </label>
                </>
              )}
              {wave.triggerType === "objective-complete" && <Sel label="Target objective" value={wave.triggerTargetId} onChange={value => updateWave(wave.id, { triggerTargetId: value })} options={[{ value: "", label: "Any objective" }, ...mission.objectives.map(objective => ({ value: objective.id, label: objective.name }))]} />}
              <Num label="Wave spawn delay (s)" value={wave.spawnDelaySeconds} step={0.25} min={0} onChange={value => updateWave(wave.id, { spawnDelaySeconds: Math.max(0, value) })} />
              <Num label="Sequential interval (s)" value={wave.spawnIntervalSeconds} step={0.25} min={0.05} onChange={value => updateWave(wave.id, { spawnIntervalSeconds: Math.max(0.05, value) })} />
              <Num label="Max active enemies" value={wave.maxActiveEnemies} step={1} min={1} onChange={value => updateWave(wave.id, { maxActiveEnemies: Math.max(1, Math.round(value)) })} />
              <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={wave.simultaneous} onChange={event => updateWave(wave.id, { simultaneous: event.target.checked })} />Simultaneous spawning</label>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-muted-foreground">
                <span>Entries ({wave.entries.length})</span>
                <Btn onClick={() => update(draft => {
                  const target = draft.waves.find(item => item.id === wave.id);
                  if (!target) return;
                  target.entries.push({ id: newId("wave-entry"), enemyTypeId: draft.enemyTypes[0]?.id ?? "", spawnGroupId: draft.spawnGroups[0]?.id ?? "", zoneId: target.triggerZoneId || draft.spawnZones[0]?.id || "", count: 2, delaySeconds: 0 });
                })}><Plus className="h-3 w-3" />Entry</Btn>
              </div>
              {wave.entries.map((entry, entryIndex) => (
                <div key={entry.id} className="grid grid-cols-3 gap-1.5 rounded border bg-background/50 p-1.5">
                  <Sel label="Enemy type" value={entry.enemyTypeId} onChange={value => update(draft => { const item = draft.waves.find(w => w.id === wave.id)?.entries[entryIndex]; if (item) item.enemyTypeId = value; })} options={typeOptions} />
                  <Sel label="Spawn group" value={entry.spawnGroupId} onChange={value => update(draft => { const item = draft.waves.find(w => w.id === wave.id)?.entries[entryIndex]; if (item) item.spawnGroupId = value; })} options={groupOptions} />
                  <Sel label="Spawn zone" value={entry.zoneId} onChange={value => update(draft => { const item = draft.waves.find(w => w.id === wave.id)?.entries[entryIndex]; if (item) item.zoneId = value; })} options={zoneOptions} />
                  <Num label="Count" value={entry.count} step={1} min={0} onChange={value => update(draft => { const item = draft.waves.find(w => w.id === wave.id)?.entries[entryIndex]; if (item) item.count = Math.max(0, Math.round(value)); })} />
                  <Num label="Entry delay (s)" value={entry.delaySeconds} step={0.25} min={0} onChange={value => update(draft => { const item = draft.waves.find(w => w.id === wave.id)?.entries[entryIndex]; if (item) item.delaySeconds = Math.max(0, value); })} />
                  <div className="flex items-end">
                    <Btn danger onClick={() => update(draft => { const target = draft.waves.find(w => w.id === wave.id); if (target) target.entries = target.entries.filter((_, index) => index !== entryIndex); })}><Trash2 className="h-3 w-3" />Remove</Btn>
                  </div>
                </div>
              ))}
              {!wave.entries.length && <p className="text-[10px] text-muted-foreground">No entries: this wave clears immediately.</p>}
              {wave.entries.length > 0 && (
                <div className="rounded bg-muted/30 p-1.5 text-[10px] text-muted-foreground">
                  Spawn preview: {wave.entries.slice(0, 4).map(entry => {
                    const group = mission.spawnGroups.find(item => item.id === entry.spawnGroupId);
                    const zone = mission.spawnZones.find(item => item.id === (entry.zoneId || group?.zoneId));
                    const centerPoint = zone?.center ?? [center[0], center[1] - 6] as Vec2Tuple;
                    const point = missionSpawnPosition(centerPoint, 0, Math.max(1, entry.count), 2.2);
                    return `${entry.count}× at (${point[0]}, ${point[1]})`;
                  }).join(" · ")}{wave.entries.length > 4 ? " · …" : ""}
                </div>
              )}
            </div>
            <div className="text-[10px] text-muted-foreground">Order #{waveIndex + 1} in runtime queue</div>
          </Card>
        ))}
        <Btn onClick={addWave}><Plus className="h-3 w-3" />Add wave</Btn>
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Navigation, walkable areas & patrol routes</h3>
        <div className="grid grid-cols-2 gap-2">
          <Num label="Nav grid cell size (m)" value={mission.navigation.cellSize} step={0.05} min={0.4} max={4} onChange={value => update(draft => { draft.navigation.cellSize = Math.max(0.4, Math.min(4, value)); })} />
          <Num label="Enemy nav radius (m)" value={mission.navigation.actorRadius} step={0.05} min={0.15} max={2} onChange={value => update(draft => { draft.navigation.actorRadius = Math.max(0.15, Math.min(2, value)); })} />
        </div>
        {navSummary && (
          <div className={`rounded border p-2 text-[10px] ${navSummary.failures.length ? "border-amber-400 bg-amber-50 text-amber-800" : "border-emerald-400 bg-emerald-50 text-emerald-700"}`}>
            A* grid {navSummary.cols}×{navSummary.rows} · {navSummary.walkable}/{navSummary.total} walkable cells · {navSummary.targets} authored targets checked against squad spawn.
            {navSummary.failures.length > 0
              ? ` ${navSummary.failures.length} target(s) cannot reach the squad: ${navSummary.failures.slice(0, 4).map(item => item.label).join(", ")}.`
              : " All spawn, boss and patrol targets connect to the squad."}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <Btn active={tool === "mission-walkable"} onClick={() => onTool("mission-walkable")}>Place walkable area</Btn>
          <Btn active={tool === "mission-restricted"} onClick={() => onTool("mission-restricted")}>Place restricted area</Btn>
        </div>
        {(["walkable", "restricted"] as const).map(kind => {
          const list = kind === "walkable" ? mission.navigation.walkableAreas : mission.navigation.restrictedAreas;
          return (
            <div key={kind} className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-muted-foreground">
                <span>{kind === "walkable" ? "Walkable areas" : "Restricted areas"} ({list.length})</span>
                <Btn onClick={() => addArea(kind, [center[0], center[1]])}><Plus className="h-3 w-3" />Add</Btn>
              </div>
              {list.map(area => (
                <AreaCard key={area.id} area={area} kind={kind} selected={selection?.id === area.id} onSelect={() => onSelect({ kind, id: area.id })} onChange={patch => update(draft => { const target = (kind === "walkable" ? draft.navigation.walkableAreas : draft.navigation.restrictedAreas).find(item => item.id === area.id); if (target) Object.assign(target, patch); })} onRemove={() => update(draft => { if (kind === "walkable") draft.navigation.walkableAreas = draft.navigation.walkableAreas.filter(item => item.id !== area.id); else draft.navigation.restrictedAreas = draft.navigation.restrictedAreas.filter(item => item.id !== area.id); })} />
              ))}
              {!list.length && <p className="text-[10px] text-muted-foreground">{kind === "walkable" ? "Optional: when any walkable area exists, enemies can only path inside these areas (plus bounds/colliders)." : "Restricted areas block enemy navigation and pathfinding. Scenery colliders already act as obstacles."}</p>}
            </div>
          );
        })}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-medium text-muted-foreground">
            <span>Patrol / approach routes ({mission.navigation.patrolRoutes.length})</span>
            <Btn active={tool === "mission-patrol"} onClick={() => onTool("mission-patrol")}><Plus className="h-3 w-3" />Draw in viewport</Btn>
          </div>
          {mission.navigation.patrolRoutes.map(route => (
            <Card key={route.id} title={route.name} subtitle={`${route.points.length} waypoints · ${route.loop ? "loop" : "one-way"} · wait ${route.waitSeconds}s`} selected={selection?.kind === "patrol" && selection.id === route.id} onSelect={() => onSelect({ kind: "patrol", id: route.id })} onRemove={() => update(draft => { draft.navigation.patrolRoutes = draft.navigation.patrolRoutes.filter(item => item.id !== route.id); for (const type of draft.enemyTypes) if (type.patrolRouteId === route.id) type.patrolRouteId = ""; for (const boss of draft.bosses) if (boss.patrolRouteId === route.id) boss.patrolRouteId = ""; })}>
              <div className="grid grid-cols-3 gap-2">
                <Txt label="Name" value={route.name} onChange={value => updateRoute(route.id, { name: value })} />
                <Num label="Waypoint wait (s)" value={route.waitSeconds} step={0.5} min={0} onChange={value => updateRoute(route.id, { waitSeconds: Math.max(0, value) })} />
                <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={route.loop} onChange={event => updateRoute(route.id, { loop: event.target.checked })} />Loop route</label>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] text-muted-foreground">Ordered waypoints (world X/Z). Edit values or draw in viewport.</div>
                {route.points.map((point, pointIndex) => (
                  <div key={pointIndex} className="flex items-end gap-1.5">
                    <div className="w-16 text-[10px] text-muted-foreground">#{pointIndex + 1}</div>
                    <div className="flex-1"><Num label="X" value={point[0]} step={0.5} onChange={value => updateRoute(route.id, { points: route.points.map((item, index) => index === pointIndex ? [value, item[1]] : item) })} /></div>
                    <div className="flex-1"><Num label="Z" value={point[1]} step={0.5} onChange={value => updateRoute(route.id, { points: route.points.map((item, index) => index === pointIndex ? [item[0], value] : item) })} /></div>
                    <button type="button" className="rounded border px-1 py-1 text-red-500" onClick={() => updateRoute(route.id, { points: route.points.filter((_, index) => index !== pointIndex) })}><Trash2 className="h-3 w-3" /></button>
                  </div>
                ))}
                <Btn onClick={() => updateRoute(route.id, { points: [...route.points, [center[0], center[1]]] })}><Plus className="h-3 w-3" />Add waypoint</Btn>
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10px]">
                <div>
                  <div className="font-medium text-muted-foreground">Assign enemy types</div>
                  {mission.enemyTypes.map(type => (
                    <label key={type.id} className="flex items-center gap-1">
                      <input type="checkbox" checked={route.assignedEnemyTypeIds.includes(type.id)} onChange={event => updateRoute(route.id, { assignedEnemyTypeIds: event.target.checked ? [...route.assignedEnemyTypeIds, type.id] : route.assignedEnemyTypeIds.filter(id => id !== type.id) })} />
                      {type.name}
                    </label>
                  ))}
                </div>
                <div>
                  <div className="font-medium text-muted-foreground">Assign spawn groups</div>
                  {mission.spawnGroups.map(group => (
                    <label key={group.id} className="flex items-center gap-1">
                      <input type="checkbox" checked={route.assignedSpawnGroupIds.includes(group.id)} onChange={event => updateRoute(route.id, { assignedSpawnGroupIds: event.target.checked ? [...route.assignedSpawnGroupIds, group.id] : route.assignedSpawnGroupIds.filter(id => id !== group.id) })} />
                      {group.name}
                    </label>
                  ))}
                </div>
                <div>
                  <div className="font-medium text-muted-foreground">Assign bosses</div>
                  {mission.bosses.map(boss => (
                    <label key={boss.id} className="flex items-center gap-1">
                      <input type="checkbox" checked={route.assignedBossIds.includes(boss.id)} onChange={event => updateRoute(route.id, { assignedBossIds: event.target.checked ? [...route.assignedBossIds, boss.id] : route.assignedBossIds.filter(id => id !== boss.id) })} />
                      {boss.name}
                    </label>
                  ))}
                </div>
              </div>
            </Card>
          ))}
          {!mission.navigation.patrolRoutes.length && <p className="text-[10px] text-muted-foreground">No patrol routes. Draw one in the viewport or add one here, then assign it to enemy types, spawn groups or bosses.</p>}
        </div>
      </section>

      <section className="space-y-2 rounded-lg border p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Objectives ({mission.objectives.length})</h3>
        {mission.objectives.map((objective, index) => (
          <ObjectiveCard
            key={objective.id}
            objective={objective}
            mission={mission}
            selected={selection?.kind === "objective" && selection.id === objective.id}
            onSelect={() => onSelect({ kind: "objective", id: objective.id })}
            onChange={patch => update(draft => { const target = draft.objectives.find(item => item.id === objective.id); if (target) Object.assign(target, patch); })}
            onRemove={() => update(draft => { draft.objectives = draft.objectives.filter(item => item.id !== objective.id); })}
            index={index}
          />
        ))}
        <Btn onClick={addObjective}><Plus className="h-3 w-3" />Add objective</Btn>
        <p className="text-[10px] text-muted-foreground">Required objectives drive the default "all required objectives" victory condition. Wave triggers can also wait for an objective to complete.</p>
      </section>
    </div>
  );
}

function AreaCard({ area, kind, selected, onSelect, onChange, onRemove }: {
  area: MissionNavArea;
  kind: "walkable" | "restricted";
  selected?: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<MissionNavArea>) => void;
  onRemove: () => void;
}) {
  return (
    <Card title={area.name} subtitle={`${area.shape} · center ${area.center[0]}, ${area.center[1]} · ${area.shape === "circle" ? `r=${area.radius}` : area.shape === "rect" ? `${area.width}×${area.depth}` : `${area.points.length} points`} ${area.enabled ? "" : "· disabled"}`} selected={selected} onSelect={onSelect} onRemove={onRemove}>
      <div className="grid grid-cols-3 gap-2">
        <Txt label="Name" value={area.name} onChange={value => onChange({ name: value })} />
        <Sel label="Shape" value={area.shape} onChange={value => onChange({ shape: value as MissionNavArea["shape"] })} options={[{ value: "circle", label: "Circle" }, { value: "rect", label: "Rectangle" }, { value: "polygon", label: "Polygon" }]} />
        <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={area.enabled} onChange={event => onChange({ enabled: event.target.checked })} />Enabled</label>
        <Num label="Center X" value={area.center[0]} step={0.5} onChange={value => onChange({ center: [value, area.center[1]] })} />
        <Num label="Center Z" value={area.center[1]} step={0.5} onChange={value => onChange({ center: [area.center[0], value] })} />
        {area.shape === "circle" && <Num label="Radius" value={area.radius} step={0.5} min={0.25} onChange={value => onChange({ radius: Math.max(0.25, value) })} />}
        {area.shape === "rect" && (
          <>
            <Num label="Width" value={area.width} step={0.5} min={0.25} onChange={value => onChange({ width: Math.max(0.25, value) })} />
            <Num label="Depth" value={area.depth} step={0.5} min={0.25} onChange={value => onChange({ depth: Math.max(0.25, value) })} />
            <Num label="Rotation deg" value={Number(((area.rotation * 180) / Math.PI).toFixed(1))} step={5} onChange={value => onChange({ rotation: (value * Math.PI) / 180 })} />
          </>
        )}
      </div>
      {area.shape === "polygon" && (
        <label className="block text-[10px] text-muted-foreground">Polygon points JSON (local XZ around center)
          <textarea
            key={JSON.stringify(area.points)}
            className="mt-0.5 min-h-14 w-full rounded border bg-background p-1.5 font-mono text-[10px]"
            defaultValue={JSON.stringify(area.points)}
            onBlur={event => {
              try {
                const parsed = JSON.parse(event.target.value);
                if (Array.isArray(parsed) && parsed.length >= 3) onChange({ points: parsed.map((point: number[]) => [Number(point[0]), Number(point[1])] as Vec2Tuple) });
              } catch { /* keep previous valid points */ }
            }}
          />
        </label>
      )}
      <p className="text-[10px] text-muted-foreground">{kind === "walkable" ? "Enemy A* path cells are limited to enabled walkable areas." : "Enemy A* path cells inside restricted areas are blocked."}</p>
    </Card>
  );
}

function ObjectiveCard({ objective, mission, selected, onSelect, onChange, onRemove, index }: {
  objective: MissionObjective;
  mission: MissionDefinition;
  selected?: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<MissionObjective>) => void;
  onRemove: () => void;
  index: number;
}) {
  const targets = objective.type === "defeat-boss"
    ? mission.bosses.map(boss => ({ value: boss.id, label: boss.name }))
    : objective.type === "defeat-enemy-type"
      ? mission.enemyTypes.map(type => ({ value: type.id, label: type.name }))
      : objective.type === "complete-wave"
        ? mission.waves.map(wave => ({ value: wave.id, label: `${wave.order}. ${wave.name}` }))
        : objective.type === "complete-objective"
          ? mission.objectives.filter(other => other.id !== objective.id).map(other => ({ value: other.id, label: other.name }))
          : objective.type === "reach-zone"
            ? mission.spawnZones.map(zone => ({ value: zone.id, label: zone.name }))
            : [];
  return (
    <Card title={objective.name} subtitle={`${objective.type} · ${objective.required ? "required" : "optional"} · target ${objective.type === "survive-seconds" ? `${objective.targetCount}s` : objective.targetCount}`} selected={selected} onSelect={onSelect} onRemove={onRemove}>
      <div className="grid grid-cols-2 gap-2">
        <Txt label="Name" value={objective.name} onChange={value => onChange({ name: value })} />
        <Sel label="Type" value={objective.type} onChange={value => onChange({ type: value as MissionObjective["type"], targetId: "" })} options={[
          { value: "defeat-boss", label: "Defeat boss" },
          { value: "defeat-enemy-type", label: "Defeat enemy type" },
          { value: "defeat-all-enemies", label: "Defeat all enemies" },
          { value: "complete-wave", label: "Complete wave" },
          { value: "reach-zone", label: "Heroes reach zone" },
          { value: "survive-seconds", label: "Survive seconds" },
          { value: "complete-objective", label: "Complete another objective" },
        ]} />
      </div>
      {targets.length > 0 && (
        <Sel label="Target" value={objective.targetId} onChange={value => onChange({ targetId: value })} options={[{ value: "", label: "— select —" }, ...targets]} />
      )}
      <div className="grid grid-cols-3 gap-2">
        <Num label={objective.type === "survive-seconds" ? "Seconds" : "Count"} value={objective.targetCount} step={1} min={1} onChange={value => onChange({ targetCount: Math.max(1, Math.round(value)) })} />
        <Num label="Order" value={objective.order} step={1} min={0} onChange={value => onChange({ order: Math.max(0, Math.round(value)) })} />
        <label className="mt-4 flex items-center gap-1 text-[11px]"><input type="checkbox" checked={objective.required} onChange={event => onChange({ required: event.target.checked })} />Required</label>
      </div>
      <label className="block text-[10px] text-muted-foreground">Description
        <textarea className="mt-0.5 min-h-12 w-full rounded border bg-background p-1.5 text-[11px]" value={objective.description} onChange={event => onChange({ description: event.target.value })} />
      </label>
      <div className="text-[10px] text-muted-foreground">Objective #{index + 1}</div>
    </Card>
  );
}
