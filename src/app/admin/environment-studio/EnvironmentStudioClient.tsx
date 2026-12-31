"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  Copy,
  Eye,
  EyeOff,
  Grid3X3,
  Layers,
  Lock,
  Maximize,
  Move,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Trash2,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import type { EnvironmentAssetRecord, PrefabChild, RealtimeEnvironmentSurface, ValidationIssue } from "@heroes3d/level-kit";
import {
  DEFAULT_REALTIME_ENVIRONMENT,
  LIGHTING_PRESETS,
  PROCEDURAL_ASSETS,
  REALTIME_ENVIRONMENT_KIND,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  SURFACE_PRESETS,
  applyLightingPreset,
  applySurfacePreset,
  boundsExtentRadius,
  buildNavigationGrid,
  collidersFromDefinition,
  createDefaultBoss,
  createDefaultCollider,
  createDefaultMission,
  expandPrefab,
  findGridPath,
  normalizeRealtimeEnvironmentDocument,
  proceduralAssetUrl,
  validateLevelDocument,
  type EnvironmentIdentityInput,
  type MissionDefinition,
  type RealtimeEnvironmentDefinition,
  type RealtimeEnvironmentDocument,
  type RealtimeEnvironmentGroup,
  type RealtimeEnvironmentScenery,
  type RealtimeSpawnPoint,
  type SceneryCollider,
  type Vec2Tuple,
  type Vec3Tuple,
} from "@heroes3d/level-kit";
import { BabylonEnvironmentPreview, type EditorTool } from "./BabylonEnvironmentPreview";
import { MissionEditorPanel } from "./MissionEditorPanel";

export type Environment = RealtimeEnvironmentDocument;

const H3D_ASSET_ORIGIN = (process.env.NEXT_PUBLIC_H3D_ASSET_ORIGIN || "http://localhost:3001").replace(/\/+$/, "");

function resolveAssetUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith("procedural://") || url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  return `${H3D_ASSET_ORIGIN}${url.startsWith("/") ? "" : "/"}${url}`;
}

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function freshDocument(): RealtimeEnvironmentDocument {
  const realtime = cloneValue(DEFAULT_REALTIME_ENVIRONMENT);
  return {
    id: "",
    slug: "new-battlefield",
    name: "New Battlefield",
    description: "",
    category: "earth",
    status: "draft",
    availability: "hidden",
    published: false,
    thumbnail: "",
    schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
    environmentKind: REALTIME_ENVIRONMENT_KIND,
    realtime,
    revision: 0,
    createdAt: "",
    updatedAt: "",
  };
}

function identityOf(doc: RealtimeEnvironmentDocument): EnvironmentIdentityInput {
  return {
    name: doc.name,
    slug: doc.slug,
    description: doc.description,
    category: doc.category,
    status: doc.status,
    availability: doc.availability,
    thumbnail: doc.thumbnail,
  };
}

type BuiltInAsset = {
  id: string;
  name: string;
  category: string;
  tags: string[];
  description: string;
  url: string;
  license: string;
  source: string;
  author: string;
  version: string;
  procIndex?: number;
};

function builtInAssets(): BuiltInAsset[] {
  return PROCEDURAL_ASSETS.map((asset, index) => ({
    id: asset.id,
    name: asset.name,
    category: asset.category,
    tags: asset.tags,
    description: asset.description,
    url: proceduralAssetUrl(asset.id),
    license: "Project-owned (original procedural asset)",
    source: "Hall of Heroes shared level-kit",
    author: "Heroes 3D Combat / Hall of Heroes",
    version: "v1",
    procIndex: index,
  }));
}

function colliderForNewScenery(asset: BuiltInAsset | EnvironmentAssetRecord): SceneryCollider[] {
  if ("procIndex" in asset && asset.procIndex != null) {
    const builtIn = PROCEDURAL_ASSETS[asset.procIndex];
    return builtIn.defaultColliders.map(collider => ({ ...collider, offset: [...collider.offset] as Vec2Tuple }));
  }
  const record = asset as EnvironmentAssetRecord;
  const colliders = record.defaultColliders?.length
    ? record.defaultColliders
    : [createDefaultCollider()];
  return colliders.map(collider => ({
    ...collider,
    offset: [...collider.offset] as Vec2Tuple,
    points: collider.points ? collider.points.map(point => [...point] as Vec2Tuple) : undefined,
  }));
}

function newSceneryFromAsset(asset: BuiltInAsset | EnvironmentAssetRecord, position: Vec3Tuple): RealtimeEnvironmentScenery {
  const isProc = "procIndex" in asset;
  const record = isProc ? null : asset as EnvironmentAssetRecord;
  const colliders = colliderForNewScenery(asset);
  const scale: Vec3Tuple = isProc ? [1, 1, 1] : documentAssetScale(record);
  return {
    id: newId("scenery"),
    name: asset.name,
    kind: isProc ? asset.category : record!.kind === "model" ? asset.category : record!.category,
    category: asset.category,
    layer: "default",
    url: resolveAssetUrl(asset.url),
    assetId: asset.id,
    position: [Number(position[0].toFixed(2)), 0, Number(position[2].toFixed(2))],
    rotation: isProc ? [0, 0, 0] : [...(record?.defaultRotation ?? [0, 0, 0])],
    scale,
    visible: true,
    editorHidden: false,
    locked: false,
    tags: [...asset.tags],
    snapMode: "none",
    castShadows: isProc ? true : record?.defaultCastShadows ?? true,
    receiveShadows: isProc ? true : record?.defaultReceiveShadows ?? true,
    groundSnap: true,
    colliders,
    collider: colliders[0],
    collision: colliders[0].enabled && colliders[0].blocksMovement,
    collisionRadius: colliders[0].radius ?? 0.75,
    source: asset.source,
    author: asset.author,
    license: asset.license,
    notes: isProc ? asset.description : record?.notes ?? asset.description,
  };
}

function documentAssetScale(record: EnvironmentAssetRecord | null): Vec3Tuple {
  if (!record) return [1, 1, 1];
  const s = record.defaultScale ?? [1, 1, 1];
  return [s[0] || 1, s[1] || 1, s[2] || 1];
}

function makeEmptyGroup(name: string): RealtimeEnvironmentGroup {
  return { id: newId("group"), name, visible: true, locked: false };
}

function parsePointsText(text: string): Vec2Tuple[] | null {
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    const points = parsed.filter(entry => Array.isArray(entry) && entry.length >= 2).map(entry => [Number(entry[0]), Number(entry[1])] as Vec2Tuple);
    if (points.some(point => !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) return null;
    return points;
  } catch {
    return null;
  }
}

function pointsToText(points: Vec2Tuple[]): string {
  return JSON.stringify(points.map(point => [Number(point[0].toFixed(2)), Number(point[1].toFixed(2))]));
}

function radToDeg(value: number): number {
  return Number(((value * 180) / Math.PI).toFixed(2));
}
function degToRad(value: number): number {
  return Number(((value * Math.PI) / 180).toFixed(6));
}

function NumField({ label, value, onChange, step = 0.1, disabled, min, max }: { label: string; value: number; onChange: (value: number) => void; step?: number; disabled?: boolean; min?: number; max?: number }) {
  return (
    <label className="block text-[11px] text-muted-foreground">
      {label}
      <input
        className="mt-0.5 h-8 w-full rounded border bg-background px-2 text-xs text-foreground disabled:opacity-50"
        type="number"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        value={Number.isFinite(value) ? value : 0}
        onChange={event => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function TextField({ label, value, onChange, placeholder, disabled }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; disabled?: boolean }) {
  return (
    <label className="block text-[11px] text-muted-foreground">
      {label}
      <input
        className="mt-0.5 h-8 w-full rounded border bg-background px-2 text-xs text-foreground disabled:opacity-50"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={event => onChange(event.target.value)}
      />
    </label>
  );
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function EnvironmentStudioClient({ initial, initialAssets = [] }: { initial: Environment[]; initialAssets?: EnvironmentAssetRecord[] }) {
  const [items, setItems] = useState<Environment[]>(initial);
  const [assets, setAssets] = useState<EnvironmentAssetRecord[]>(initialAssets);
  const [id, setId] = useState<string | null>(initial[0]?.id ?? null);
  const [d, setD] = useState<Environment>(() => initial[0] ?? freshDocument());
  const [past, setPast] = useState<Environment[]>([]);
  const [future, setFuture] = useState<Environment[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tool, setTool] = useState<EditorTool>("select");
  const [snapPosition, setSnapPosition] = useState(0.5);
  const [snapRotation, setSnapRotation] = useState(15);
  const [snapScale, setSnapScale] = useState(0.1);
  const [showGrid, setShowGrid] = useState(true);
  const [showBounds, setShowBounds] = useState(true);
  const [showColliders, setShowColliders] = useState(true);
  const [showNavGrid, setShowNavGrid] = useState(false);
  const [walkTest, setWalkTest] = useState(false);
  const [walkStatus, setWalkStatus] = useState<{ x: number; z: number; blocked: boolean; hitCollider: boolean; hitBoundary: boolean } | null>(null);
  const [leftTab, setLeftTab] = useState<"outliner" | "mission" | "assets">("outliner");
  const [rightTab, setRightTab] = useState<"object" | "world" | "surfaces" | "spawns" | "mission" | "environment" | "diagnostics">("object");
  const [missionSelection, setMissionSelection] = useState<{ kind: string; id: string } | null>(null);
  const [missionDraftPoints, setMissionDraftPoints] = useState<Vec2Tuple[]>([]);
  const [assetSearch, setAssetSearch] = useState("");
  const [assetCategory, setAssetCategory] = useState("all");
  const [assetFormOpen, setAssetFormOpen] = useState(false);
  const [assetDraft, setAssetDraft] = useState({ name: "", url: "", license: "", source: "", author: "", version: "v1", category: "prop", description: "", tags: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [draftPoints, setDraftPoints] = useState<Vec2Tuple[]>([]);
  const [pendingSpawnTeam, setPendingSpawnTeam] = useState<"hero" | "enemy">("enemy");
  const [surfaceDraftPreset, setSurfaceDraftPreset] = useState("asphalt");
  const lastSavedKey = useRef<string>(JSON.stringify({ identity: identityOf(initial[0] ?? freshDocument()), realtime: initial[0]?.realtime ?? freshDocument().realtime }));
  const saveRef = useRef<() => Promise<void>>(async () => undefined);

  const realtime = d.realtime;
  const missionTree = realtime.mission ?? createDefaultMission();
  const selectMissionEntity = (kind: string, id: string) => {
    setMissionSelection({ kind, id });
    setRightTab("mission");
    setTool("select");
  };
  const selectedItems = useMemo(
    () => realtime.scenery.filter(item => selectedIds.includes(item.id)),
    [realtime.scenery, selectedIds],
  );
  const primary = selectedItems[0] ?? null;
  const issues: ValidationIssue[] = useMemo(() => validateLevelDocument(identityOf(d), realtime), [d]);
  const errorCount = issues.filter(issue => issue.severity === "error").length;
  const navStats = useMemo(() => {
    if (!showNavGrid && rightTab !== "diagnostics") return null;
    try {
      const grid = buildNavigationGrid(realtime.arena.bounds, collidersFromDefinition(realtime), { cellSize: 1.5, actorRadius: 0.45 });
      const walkable = Array.from(grid.walkable).filter(value => value === 1).length;
      const heroPoint = (realtime.arena.spawns.heroPoints ?? []).find(point => point.enabled !== false);
      const enemyPoint = (realtime.arena.spawns.enemyPoints ?? []).find(point => point.enabled !== false);
      let pathWaypoints: number | null = null;
      let pathLength: number | null = null;
      if (heroPoint && enemyPoint) {
        const path = findGridPath(grid, { x: heroPoint.x, z: heroPoint.z }, { x: enemyPoint.x, z: enemyPoint.z });
        pathWaypoints = path.length;
        if (path.length > 1) {
          let total = 0;
          for (let index = 1; index < path.length; index += 1) {
            total += Math.hypot(path[index].x - path[index - 1].x, path[index].z - path[index - 1].z);
          }
          pathLength = Math.round(total * 10) / 10;
        }
      }
      return { cols: grid.cols, rows: grid.rows, cellSize: grid.cellSize, walkable, total: grid.walkable.length, pathWaypoints, pathLength };
    } catch {
      return null;
    }
  }, [realtime, showNavGrid, rightTab]);

  const allAssets: Array<BuiltInAsset | EnvironmentAssetRecord> = useMemo(() => [...builtInAssets(), ...assets], [assets]);
  const categories = useMemo(() => ["all", ...Array.from(new Set(allAssets.map(asset => asset.category))).sort()], [allAssets]);
  const visibleAssets = useMemo(() => {
    const query = assetSearch.trim().toLowerCase();
    return allAssets.filter(asset => {
      if (assetCategory !== "all" && asset.category !== assetCategory) return false;
      if (!query) return true;
      return [asset.name, asset.category, asset.description, asset.id, ...asset.tags].some(value => String(value ?? "").toLowerCase().includes(query));
    });
  }, [allAssets, assetCategory, assetSearch]);

  const dirty = useMemo(() => JSON.stringify({ identity: identityOf(d), realtime: d.realtime }) !== lastSavedKey.current, [d]);

  const pushHistory = useCallback((snapshot: Environment) => {
    setPast(history => [...history.slice(-59), cloneValue(snapshot)]);
    setFuture([]);
  }, []);

  const updateDoc = useCallback((mutator: (draft: RealtimeEnvironmentDefinition, doc: Environment) => void, options: { history?: boolean } = {}) => {
    setD(prev => {
      if (options.history !== false) pushHistory(prev);
      const next = cloneValue(prev);
      mutator(next.realtime, next);
      // Keep legacy mirror fields synced for the first collider.
      for (const item of next.realtime.scenery) {
        const colliders = item.colliders?.length ? item.colliders : [item.collider];
        item.colliders = colliders;
        item.collider = colliders[0];
        item.collision = Boolean(colliders[0]?.enabled && colliders[0]?.blocksMovement);
        item.collisionRadius = colliders[0]?.radius ?? 0.75;
      }
      return next;
    });
    setMsg("");
  }, [pushHistory]);

  const setRealtime = useCallback((mutator: (draft: RealtimeEnvironmentDefinition, doc: Environment) => void, options?: { history?: boolean }) => updateDoc(mutator, options), [updateDoc]);
  const updateMission = useCallback((mutator: (mission: MissionDefinition) => void) => {
    setRealtime(draft => {
      const mission = draft.mission ?? createDefaultMission();
      mutator(mission);
      draft.mission = mission;
    });
  }, [setRealtime]);

  const undo = useCallback(() => {
    if (!past.length) return;
    setPast(history => history.slice(0, -1));
    setFuture(stack => [...stack, cloneValue(d)]);
    setD(past[past.length - 1]);
    setMsg("Undo");
  }, [past, d]);

  const redo = useCallback(() => {
    if (!future.length) return;
    setFuture(stack => stack.slice(0, -1));
    setPast(history => [...history, cloneValue(d)]);
    setD(future[future.length - 1]);
    setMsg("Redo");
  }, [future, d]);

  function updateIdentity(key: keyof EnvironmentIdentityInput, value: string) {
    setD(prev => {
      const next = { ...prev } as Environment;
      (next as unknown as Record<string, unknown>)[key] = value;
      if (key === "status") {
        const status = value as EnvironmentIdentityInput["status"];
        next.availability = status === "published" ? "public" : "hidden";
        next.published = status === "published";
      }
      return next;
    });
  }

  async function refreshList(selectId?: string) {
    try {
      const response = await fetch("/api/admin/environment-studio", { cache: "no-store" });
      if (!response.ok) return;
      const payload = await response.json() as { environments?: unknown[] };
      const list = (payload.environments ?? []).map(item => normalizeRealtimeEnvironmentDocument(item));
      setItems(list);
      if (selectId) {
        const latest = list.find(item => item.id === selectId);
        if (latest) {
          setId(latest.id);
          setD(latest);
          setSelectedIds([]);
          setPast([]);
          setFuture([]);
          lastSavedKey.current = JSON.stringify({ identity: identityOf(latest), realtime: latest.realtime });
        }
      }
    } catch {
      // Keep the local copy when the refresh fails.
    }
  }

  async function selectEnvironment(doc: Environment) {
    if (dirty && !confirm("Discard unsaved changes in the current environment?")) return;
    setBusy(true);
    try {
      await refreshList(doc.id);
      setId(doc.id);
      setD(doc);
      setSelectedIds([]);
      setPast([]);
      setFuture([]);
      lastSavedKey.current = JSON.stringify({ identity: identityOf(doc), realtime: doc.realtime });
      setTool("select");
      setLeftTab("outliner");
      setRightTab("object");
      setMsg("");
    } finally {
      setBusy(false);
    }
  }

  function newEnvironment() {
    if (dirty && !confirm("Discard unsaved changes and start a new environment?")) return;
    if (!confirm("Create a new empty draft environment?")) return;
    const doc = freshDocument();
    setId(null);
    setD(doc);
    setSelectedIds([]);
    setPast([]);
    setFuture([]);
    setMsg("New draft. Add surfaces and assets, then save.");
    setLeftTab("outliner");
    setRightTab("environment");
  }

  async function save() {
    setBusy(true);
    try {
      const payload = id
        ? { id, revision: d.revision, identity: identityOf(d), realtime: d.realtime }
        : { identity: identityOf(d), realtime: d.realtime };
      const response = await fetch("/api/admin/environment-studio", {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "Save failed");
      const saved = normalizeRealtimeEnvironmentDocument(result.environment);
      setItems(prev => [saved, ...prev.filter(item => item.id !== saved.id)]);
      setId(saved.id);
      setD(saved);
      lastSavedKey.current = JSON.stringify({ identity: identityOf(saved), realtime: saved.realtime });
      setMsg(`Saved revision ${saved.revision}.`);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }
  saveRef.current = save;

  async function archive() {
    if (!id || !confirm("Archive this environment? It will be hidden from combat but kept for recovery.")) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/environment-studio?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "Archive failed");
      const archived = result.environment
        ? normalizeRealtimeEnvironmentDocument(result.environment)
        : { ...d, status: "archived" as const, availability: "hidden" as const, published: false };
      setItems(prev => prev.map(item => (item.id === archived.id ? archived : item)));
      setD(archived);
      setMsg("Archived. The record is hidden and kept for recovery.");
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Archive failed");
    } finally {
      setBusy(false);
    }
  }

  const refreshAssets = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/level-assets", { cache: "no-store" });
      if (!response.ok) return;
      const payload = await response.json() as { assets?: EnvironmentAssetRecord[] };
      setAssets(payload.assets ?? []);
    } catch {
      // Keep built-ins and any already-loaded records.
    }
  }, []);

  async function createAssetRecord() {
    if (!assetDraft.name.trim() || !assetDraft.url.trim() || !assetDraft.license.trim()) {
      setMsg("Asset name, URL and license are required.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/admin/level-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: assetDraft.name,
          kind: "model",
          category: assetDraft.category || "prop",
          url: assetDraft.url,
          license: assetDraft.license,
          source: assetDraft.source,
          author: assetDraft.author,
          version: assetDraft.version || "v1",
          description: assetDraft.description,
          tags: assetDraft.tags.split(",").map(tag => tag.trim()).filter(Boolean),
          defaultColliders: [{ ...createDefaultCollider(), enabled: true, shape: "box", width: 1.5, depth: 1.5, blocksMovement: true }],
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "Asset create failed");
      setAssets(prev => [...prev, result.asset as EnvironmentAssetRecord].sort((a, b) => a.name.localeCompare(b.name)));
      setAssetFormOpen(false);
      setAssetDraft({ name: "", url: "", license: "", source: "", author: "", version: "v1", category: "prop", description: "", tags: "" });
      setMsg(`Asset "${result.asset.name}" added to the library.`);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Asset create failed");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAsset(asset: EnvironmentAssetRecord) {
    if (!confirm(`Delete asset "${asset.name}" from the library? Placed objects keep their URLs.`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/level-assets?id=${encodeURIComponent(asset.id)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "Delete failed");
      setAssets(prev => prev.filter(item => item.id !== asset.id));
      setMsg("Asset deleted.");
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  const selectObject = useCallback((assetId: string | null, additive: boolean) => {
    if (!assetId) {
      if (!additive) setSelectedIds([]);
      return;
    }
    setSelectedIds(prev => {
      if (!additive) return [assetId];
      return prev.includes(assetId) ? prev.filter(item => item !== assetId) : [...prev, assetId];
    });
    setRightTab("object");
  }, []);

  const placeAssetAt = useCallback((assetId: string, point: Vec3Tuple) => {
    const asset = allAssets.find(entry => entry.id === assetId);
    if (!asset) return;
    const isBuiltIn = "procIndex" in asset;
    const record = isBuiltIn ? null : asset as EnvironmentAssetRecord;
    if (record && record.kind === "prefab") {
      const group = makeEmptyGroup(`${record.name} prefab`);
      const origin: Vec3Tuple = [Number(point[0].toFixed(2)), 0, Number(point[2].toFixed(2))];
      const expanded = expandPrefab(record, origin, 0, group.id, newId).scenery;
      updateDoc(draft => {
        draft.groups.push(group);
        draft.scenery.push(...expanded);
      });
      setSelectedIds(expanded.map(item => item.id));
      setMsg(`Placed prefab "${record.name}" (${expanded.length} objects).`);
      return;
    }
    const scenery = newSceneryFromAsset(asset, point);
    updateDoc(draft => {
      draft.scenery.push(scenery);
    });
    setSelectedIds([scenery.id]);
    setRightTab("object");
    setMsg(`Placed "${asset.name}".`);
  }, [allAssets, updateDoc]);

  const handleTransform = useCallback((assetId: string, position: Vec3Tuple, rotation: Vec3Tuple, scale: Vec3Tuple) => {
    updateDoc(draft => {
      const item = draft.scenery.find(entry => entry.id === assetId);
      if (!item || item.locked) return;
      item.position = position;
      item.rotation = rotation;
      item.scale = scale;
    });
  }, [updateDoc]);

  const addSurfaceRect = useCallback((center: Vec2Tuple = [0, 0], presetId = surfaceDraftPreset) => {
    const preset = SURFACE_PRESETS.find(entry => entry.id === presetId) ?? SURFACE_PRESETS[0];
    const surface: RealtimeEnvironmentSurface = applySurfacePreset({
      id: newId("surface"),
      name: `${preset.label} ${realtime.arena.surfaces.length + 1}`,
      shape: "rect",
      center: [Number(center[0].toFixed(2)), Number(center[1].toFixed(2))],
      width: 12,
      depth: 6,
      rotation: 0,
      kind: preset.kind,
      enabled: true,
      layer: 1,
      elevation: preset.elevation,
      thickness: preset.thickness,
      color: preset.color,
      textureUrl: "",
      textureScale: preset.textureScale,
      metallic: preset.metallic,
      roughness: preset.roughness,
      emissiveColor: preset.emissiveColor,
      emissiveIntensity: preset.emissiveIntensity,
    }, preset.id);
    updateDoc(draft => { draft.arena.surfaces.push(surface); });
    setRightTab("surfaces");
    setMsg(`Added ${preset.label}.`);
  }, [realtime.arena.surfaces.length, surfaceDraftPreset, updateDoc]);

  function finishPolygonSurface() {
    if (draftPoints.length < 3) {
      setMsg("A polygon surface needs at least 3 clicked points.");
      return;
    }
    const preset = SURFACE_PRESETS.find(entry => entry.id === surfaceDraftPreset) ?? SURFACE_PRESETS[0];
    const cx = draftPoints.reduce((sum, point) => sum + point[0], 0) / draftPoints.length;
    const cz = draftPoints.reduce((sum, point) => sum + point[1], 0) / draftPoints.length;
    const local = draftPoints.map(point => [Number((point[0] - cx).toFixed(3)), Number((point[1] - cz).toFixed(3))] as Vec2Tuple);
    const surface: RealtimeEnvironmentSurface = applySurfacePreset({
      id: newId("surface"),
      name: `${preset.label} polygon ${realtime.arena.surfaces.length + 1}`,
      shape: "polygon",
      center: [Number(cx.toFixed(2)), Number(cz.toFixed(2))],
      points: local,
      kind: preset.kind,
      enabled: true,
      layer: 1,
      elevation: preset.elevation,
      thickness: preset.thickness,
      color: preset.color,
      textureUrl: "",
      textureScale: preset.textureScale,
      metallic: preset.metallic,
      roughness: preset.roughness,
      emissiveColor: preset.emissiveColor,
      emissiveIntensity: preset.emissiveIntensity,
    }, preset.id);
    updateDoc(draft => { draft.arena.surfaces.push(surface); });
    setDraftPoints([]);
    setTool("select");
    setRightTab("surfaces");
    setMsg(`Added polygon surface with ${local.length} points.`);
  }

  const handleGroundClick = useCallback((point: [number, number, number], additive: boolean) => {
    void additive;
    const snapXZ = (x: number, z: number): Vec2Tuple => snapPosition > 0
      ? [Number((Math.round(x / snapPosition) * snapPosition).toFixed(2)), Number((Math.round(z / snapPosition) * snapPosition).toFixed(2))]
      : [Number(x.toFixed(2)), Number(z.toFixed(2))];
    if (tool === "mission-boss") {
      const id = newId("boss");
      const [x, z] = snapXZ(point[0], point[2]);
      updateMission(mission => {
        mission.enabled = true;
        const boss = createDefaultBoss(id, `Boss ${mission.bosses.length + 1}`);
        boss.position = [x, z];
        mission.bosses.push(boss);
      });
      setMissionSelection({ kind: "boss", id });
      setRightTab("mission");
      setMsg(`Placed boss at (${x}, ${z}). Assign its rig URL in Mission.`);
      return;
    }
    if (tool === "mission-enemy") {
      const [x, z] = snapXZ(point[0], point[2]);
      const type = realtime.mission?.enemyTypes[0];
      if (!type) { setMsg("Add an enemy type in Mission before placing enemies."); return; }
      const id = newId("enemy-placement");
      updateMission(mission => {
        mission.enabled = true;
        const enemyType = mission.enemyTypes[0];
        mission.enemyPlacements.push({
          id, name: `${enemyType?.name ?? "Enemy"} ${mission.enemyPlacements.length + 1}`, enemyTypeId: enemyType?.id ?? "",
          spawnGroupId: enemyType?.spawnGroupId ?? "", waveId: "", x, z, heading: 0, patrolRouteId: "",
        });
      });
      setMissionSelection({ kind: "placement", id });
      setRightTab("mission");
      setMsg(`Placed individual enemy at (${x}, ${z}).`);
      return;
    }
    if (tool === "mission-zone") {
      const [x, z] = snapXZ(point[0], point[2]);
      const id = newId("zone");
      updateMission(mission => {
        mission.enabled = true;
        mission.spawnZones.push({
          id, name: `Spawn zone ${mission.spawnZones.length + 1}`, center: [x, z], radius: 4, color: "#f59e0b",
          enemyTypeIds: mission.enemyTypes[0] ? [mission.enemyTypes[0].id] : [], defaultCount: 2, notes: "",
        });
      });
      setMissionSelection({ kind: "zone", id });
      setRightTab("mission");
      setMsg(`Placed spawn zone at (${x}, ${z}).`);
      return;
    }
    if (tool === "mission-walkable" || tool === "mission-restricted") {
      const [x, z] = snapXZ(point[0], point[2]);
      const kind = tool === "mission-walkable" ? "walkable" : "restricted";
      const id = newId(`${kind}-area`);
      updateMission(mission => {
        mission.enabled = true;
        const list = kind === "walkable" ? mission.navigation.walkableAreas : mission.navigation.restrictedAreas;
        list.push({
          id, name: `${kind === "walkable" ? "Walkable" : "Restricted"} area ${list.length + 1}`, enabled: true, shape: "circle",
          center: [x, z], radius: 6, width: 12, depth: 12, rotation: 0, points: [],
          color: kind === "walkable" ? "#38bdf8" : "#ef4444", notes: "",
        });
      });
      setMissionSelection({ kind, id });
      setRightTab("mission");
      setMsg(`Placed ${kind} area at (${x}, ${z}). Adjust shape/size in Mission.`);
      return;
    }
    if (tool === "mission-patrol") {
      const [x, z] = snapXZ(point[0], point[2]);
      setMissionDraftPoints(prev => [...prev, [x, z]]);
      setMsg(`Added patrol waypoint (${x}, ${z}). Click Finish patrol route when done.`);
      return;
    }
    if (tool === "surface-rect") {
      addSurfaceRect([point[0], point[2]]);
      return;
    }
    if (tool === "surface-polygon") {
      const next: Vec2Tuple = [Number(point[0].toFixed(2)), Number(point[2].toFixed(2))];
      const snapped: Vec2Tuple = snapPosition > 0
        ? [Math.round(next[0] / snapPosition) * snapPosition, Math.round(next[1] / snapPosition) * snapPosition]
        : next;
      setDraftPoints(prev => [...prev, snapped]);
      return;
    }
    if (tool === "spawn") {
      const spawn: RealtimeSpawnPoint = {
        id: newId("spawn"),
        name: `${pendingSpawnTeam === "hero" ? "Hero" : "Enemy"} spawn ${(pendingSpawnTeam === "hero" ? realtime.arena.spawns.heroPoints.length : realtime.arena.spawns.enemyPoints.length) + 1}`,
        team: pendingSpawnTeam,
        enabled: true,
        x: Number(point[0].toFixed(2)),
        z: Number(point[2].toFixed(2)),
        heading: 0,
      };
      updateDoc(draft => {
        if (pendingSpawnTeam === "hero") draft.arena.spawns.heroPoints.push(spawn);
        else draft.arena.spawns.enemyPoints.push(spawn);
      });
      setRightTab("spawns");
      setMsg(`Added ${pendingSpawnTeam} spawn at ${spawn.x}, ${spawn.z}.`);
    }
  }, [tool, addSurfaceRect, snapPosition, pendingSpawnTeam, realtime.arena.spawns.enemyPoints.length, realtime.arena.spawns.heroPoints.length, realtime.mission, updateDoc, updateMission]);

  const finishMissionPatrol = useCallback(() => {
    if (missionDraftPoints.length < 2) {
      setMsg("A patrol route needs at least 2 viewport waypoints.");
      return;
    }
    const id = newId("patrol");
    updateMission(mission => {
      mission.enabled = true;
      mission.navigation.patrolRoutes.push({
        id, name: `Patrol route ${mission.navigation.patrolRoutes.length + 1}`, loop: true, waitSeconds: 1,
        points: missionDraftPoints.map(point => [point[0], point[1]] as Vec2Tuple),
        assignedEnemyTypeIds: [], assignedSpawnGroupIds: [], assignedBossIds: [], color: "#22d3ee", notes: "",
      });
    });
    setMissionDraftPoints([]);
    setTool("select");
    setMissionSelection({ kind: "patrol", id });
    setRightTab("mission");
    setMsg(`Created patrol route with ${missionDraftPoints.length} waypoints.`);
  }, [missionDraftPoints, newId, updateMission]);

  const duplicateSelected = useCallback(() => {
    if (!selectedItems.length) return;
    const createdIds: string[] = [];
    updateDoc(draft => {
      for (const item of selectedItems) {
        const copy = cloneValue(item);
        copy.id = newId("scenery");
        copy.name = `${item.name} copy`;
        copy.position = [item.position[0] + (snapPosition || 0.5), item.position[1], item.position[2] + (snapPosition || 0.5)];
        draft.scenery.push(copy);
        createdIds.push(copy.id);
      }
    });
    setSelectedIds(createdIds);
    setMsg(`Duplicated ${createdIds.length} object(s).`);
  }, [selectedItems, snapPosition, updateDoc]);

  const deleteSelected = useCallback(() => {
    const removable = selectedItems.filter(item => !item.locked).map(item => item.id);
    if (!removable.length) {
      if (selectedItems.length) setMsg("Selected object(s) are locked.");
      return;
    }
    updateDoc(draft => {
      draft.scenery = draft.scenery.filter(item => !removable.includes(item.id));
      for (const group of draft.groups) {
        if (!draft.scenery.some(item => item.groupId === group.id)) group.visible = group.visible;
      }
    });
    setSelectedIds([]);
    setMsg(`Deleted ${removable.length} object(s).`);
  }, [selectedItems, updateDoc]);

  const groupSelected = useCallback(() => {
    if (selectedItems.length < 1) return;
    const group = makeEmptyGroup(`Group ${realtime.groups.length + 1}`);
    updateDoc(draft => {
      draft.groups.push(group);
      for (const item of draft.scenery) {
        if (selectedIds.includes(item.id)) item.groupId = group.id;
      }
    });
    setMsg(`Grouped ${selectedItems.length} object(s).`);
  }, [selectedItems, realtime.groups.length, selectedIds, updateDoc]);

  const ungroupSelected = useCallback(() => {
    updateDoc(draft => {
      for (const item of draft.scenery) {
        if (selectedIds.includes(item.id)) delete item.groupId;
      }
    });
    setMsg("Removed group membership.");
  }, [selectedIds, updateDoc]);

  const saveSelectionAsPrefab = useCallback(async () => {
    if (!selectedItems.length) return;
    const name = prompt("Prefab name", `${selectedItems[0].name} prefab`);
    if (!name?.trim()) return;
    const license = prompt("License / source note", "Project-owned assembly") || "Project-owned";
    const first = selectedItems[0];
    const children: PrefabChild[] = selectedItems.map(item => ({
      name: item.name,
      url: item.url,
      kind: item.kind,
      category: item.category,
      position: [item.position[0] - first.position[0], item.position[1], item.position[2] - first.position[2]],
      rotation: [...item.rotation],
      scale: [...item.scale],
      colliders: item.colliders ?? [item.collider],
      castShadows: item.castShadows,
      receiveShadows: item.receiveShadows,
      source: item.source,
      author: item.author,
      license: item.license,
      notes: item.notes,
    }));
    setBusy(true);
    try {
      const response = await fetch("/api/admin/level-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          kind: "prefab",
          category: first.category || "prefab",
          url: "procedural://prefab",
          license,
          source: "Editor selection assembly",
          author: first.author || "Hall of Heroes editor",
          version: "v1",
          description: `Prefab made from ${children.length} placed object(s).`,
          tags: ["prefab"],
          prefabItems: children,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "Prefab save failed");
      setAssets(prev => [...prev, result.asset as EnvironmentAssetRecord].sort((a, b) => a.name.localeCompare(b.name)));
      setLeftTab("assets");
      setAssetCategory("all");
      setMsg(`Prefab "${name.trim()}" saved to the asset library.`);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Prefab save failed");
    } finally {
      setBusy(false);
    }
  }, [selectedItems]);

  // Keyboard shortcuts. Inputs keep normal editing behavior.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveRef.current();
      } else if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedIds.length) {
          event.preventDefault();
          deleteSelected();
        }
      } else if (event.key === "Escape") {
        setSelectedIds([]);
        setDraftPoints([]);
        if (tool !== "select") setTool("select");
      } else if (event.key.toLowerCase() === "w") setTool("move");
      else if (event.key.toLowerCase() === "e") setTool("rotate");
      else if (event.key.toLowerCase() === "r") setTool("scale");
      else if (event.key.toLowerCase() === "q") setTool("select");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [redo, undo, duplicateSelected, deleteSelected, selectedIds.length, tool]);

  const updateScenery = (assetId: string, patch: Partial<RealtimeEnvironmentScenery>, history = true) => {
    setRealtime(draft => {
      draft.scenery = draft.scenery.map(item => (item.id === assetId ? { ...item, ...patch } : item));
    }, { history });
  };
  const updateSceneryVector = (assetId: string, field: "position" | "rotation" | "scale", axis: number, value: number) => {
    setRealtime(draft => {
      draft.scenery = draft.scenery.map(item => item.id === assetId
        ? { ...item, [field]: item[field].map((n, index) => (index === axis ? value : n)) as Vec3Tuple }
        : item);
    });
  };
  const updateSceneryCollider = (assetId: string, index: number, patch: Partial<SceneryCollider>) => {
    setRealtime(draft => {
      draft.scenery = draft.scenery.map(item => {
        if (item.id !== assetId) return item;
        const colliders = (item.colliders?.length ? item.colliders : [item.collider]).map(entry => ({ ...entry }));
        if (!colliders[index]) return item;
        colliders[index] = { ...colliders[index], ...patch };
        return { ...item, colliders, collider: colliders[0] };
      });
    });
  };
  const addSceneryCollider = (assetId: string) => {
    setRealtime(draft => {
      draft.scenery = draft.scenery.map(item => {
        if (item.id !== assetId) return item;
        const colliders = [...(item.colliders?.length ? item.colliders : [item.collider]), { ...createDefaultCollider(), enabled: true, shape: "box" as const, width: 1, depth: 1 }];
        return { ...item, colliders, collider: colliders[0] };
      });
    });
  };
  const removeSceneryCollider = (assetId: string, index: number) => {
    setRealtime(draft => {
      draft.scenery = draft.scenery.map(item => {
        if (item.id !== assetId) return item;
        const colliders = (item.colliders?.length ? item.colliders : [item.collider]).filter((_, colliderIndex) => colliderIndex !== index);
        if (!colliders.length) colliders.push(createDefaultCollider());
        return { ...item, colliders, collider: colliders[0] };
      });
    });
  };

  const bounds = realtime.arena.bounds;
  const grass = realtime.arena.ground;
  const sky = realtime.atmosphere.sky;
  const fog = realtime.atmosphere.fog;
  const lighting = realtime.lighting;
  const effects = realtime.effects;
  const spawns = realtime.arena.spawns;

  const range = (label: string, value: number, change: (n: number) => void, min = 0, max = 2, step = 0.01) => (
    <label className="block space-y-1 text-xs text-muted-foreground">
      <span className="flex justify-between"><span>{label}</span><b className="text-foreground">{value.toFixed(2)}</b></span>
      <input className="w-full accent-primary" type="range" min={min} max={max} step={step} value={value} onChange={event => change(Number(event.target.value))} />
    </label>
  );

  const toolButton = (value: EditorTool, label: string, icon?: React.ReactNode, extra?: () => void) => (
    <button
      key={value}
      type="button"
      onClick={() => { setTool(value); extra?.(); }}
      className={"inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-medium transition " + (tool === value ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}
      title={`${label} tool`}
    >
      {icon}{label}
    </button>
  );

  const surfaceToWorldPoints = (surface: RealtimeEnvironmentSurface): Vec2Tuple[] => {
    if (surface.shape === "rect") {
      const hw = surface.width / 2;
      const hd = surface.depth / 2;
      const cos = Math.cos(surface.rotation);
      const sin = Math.sin(surface.rotation);
      return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [surface.center[0] + x * cos + z * sin, surface.center[1] - x * sin + z * cos] as Vec2Tuple);
    }
    return surface.points.map(point => [surface.center[0] + point[0], surface.center[1] + point[1]] as Vec2Tuple);
  };

  return (
    <main className="mx-auto max-w-[1900px] space-y-3 p-3 lg:p-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
        <div className="min-w-[220px]">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold">3D Level Editor</h1>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">SCHEMA v4</span>
            {dirty && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600">UNSAVED</span>}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {d.name} · {d.status} · revision {d.revision || "new"} · {realtime.scenery.length} objects · {realtime.arena.surfaces.length} surfaces
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="h-8 max-w-[220px] rounded border bg-background px-2 text-xs" value={id ?? ""} onChange={event => {
            const next = items.find(item => item.id === event.target.value);
            if (next) void selectEnvironment(next);
          }}>
            <option value="">— Unsaved draft —</option>
            {items.map(item => <option key={item.id} value={item.id}>{item.name} ({item.status})</option>)}
          </select>
          <button type="button" className="rounded border px-2 py-1.5 text-xs hover:bg-muted" onClick={newEnvironment}>New</button>
          <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs hover:bg-muted disabled:opacity-40" disabled={!past.length} onClick={undo}><Undo2 className="h-3.5 w-3.5" />Undo</button>
          <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs hover:bg-muted disabled:opacity-40" disabled={!future.length} onClick={redo}><Undo2 className="h-3.5 w-3.5 rotate-180" />Redo</button>
          <span className={"inline-flex items-center gap-1 rounded px-2 py-1 text-xs " + (errorCount ? "bg-red-500/15 text-red-600" : "bg-emerald-500/15 text-emerald-600")}>
            {errorCount ? <AlertTriangle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}{errorCount ? `${errorCount} error${errorCount === 1 ? "" : "s"}` : "Valid"}
          </span>
          {id && d.status !== "archived" && <button type="button" className="rounded border border-red-300 px-2 py-1.5 text-xs text-red-600 hover:bg-red-50" disabled={busy} onClick={() => void archive()}>Archive</button>}
          <button type="button" className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50" disabled={busy || !d.name.trim() || !d.slug.trim()} onClick={() => void save()}>
            <Save className="h-3.5 w-3.5" />{d.status === "published" ? "Save & publish" : "Save"}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-card px-3 py-2">
        <div className="mr-2 flex flex-wrap gap-1">
          {toolButton("select", "Select", <Move className="h-3.5 w-3.5" />)}
          {toolButton("move", "Move", <Move className="h-3.5 w-3.5" />)}
          {toolButton("rotate", "Rotate", <RotateCw className="h-3.5 w-3.5" />)}
          {toolButton("scale", "Scale", <Maximize className="h-3.5 w-3.5" />)}
        </div>
        <span className="mx-1 h-5 w-px bg-border" />
        <div className="flex flex-wrap gap-1">
          {toolButton("surface-rect", "Place surface", <Layers className="h-3.5 w-3.5" />)}
          {toolButton("surface-polygon", "Polygon surface", <Layers className="h-3.5 w-3.5" />, () => setSurfaceDraftPreset(surfaceDraftPreset))}
          {toolButton("spawn", `Place ${pendingSpawnTeam} spawn`)}
          {toolButton("nav", "Nav preview", <Grid3X3 className="h-3.5 w-3.5" />, () => setShowNavGrid(true))}
          <button
            type="button"
            onClick={() => { setWalkTest(value => !value); setSelectedIds([]); setDraftPoints([]); if (tool !== "select") setTool("select"); }}
            className={"inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-medium transition " + (walkTest ? "border-emerald-500 bg-emerald-500 text-white" : "bg-background hover:bg-muted")}
            title="Walk test with WASD and shared collision"
          >
            {walkTest ? "Stop walk test" : "Walk test"}
          </button>
        </div>
        {tool === "surface-polygon" && (
          <div className="flex flex-wrap items-center gap-1 rounded bg-amber-500/10 px-2 py-1 text-xs">
            <span>{draftPoints.length} points</span>
            <button type="button" className="rounded bg-primary px-2 py-0.5 text-primary-foreground" onClick={finishPolygonSurface}>Finish polygon</button>
            <button type="button" className="rounded border px-2 py-0.5" onClick={() => setDraftPoints([])}>Clear</button>
          </div>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Snap:
          <label className="flex items-center gap-1">Move<input className="h-7 w-16 rounded border bg-background px-1" type="number" step={0.1} min={0} value={snapPosition} onChange={event => setSnapPosition(Math.max(0, Number(event.target.value)))} /></label>
          <label className="flex items-center gap-1">Rotate<input className="h-7 w-14 rounded border bg-background px-1" type="number" step={5} min={0} value={snapRotation} onChange={event => setSnapRotation(Math.max(0, Number(event.target.value)))} /></label>
          <label className="flex items-center gap-1">Scale<input className="h-7 w-14 rounded border bg-background px-1" type="number" step={0.05} min={0} value={snapScale} onChange={event => setSnapScale(Math.max(0, Number(event.target.value)))} /></label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showGrid} onChange={event => setShowGrid(event.target.checked)} />Grid</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showBounds} onChange={event => setShowBounds(event.target.checked)} />Bounds</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showColliders} onChange={event => setShowColliders(event.target.checked)} />Colliders</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showNavGrid} onChange={event => setShowNavGrid(event.target.checked)} />Nav grid</label>
        </span>
      </div>

      <div className="grid min-h-[680px] gap-3 xl:grid-cols-[300px_minmax(0,1fr)_370px]">
        {/* Left: outliner / asset library */}
        <aside className="flex max-h-[calc(100vh-180px)] min-h-[520px] flex-col overflow-hidden rounded-xl border bg-card">
          <div className="flex border-b text-[11px] font-semibold">
            <button type="button" className={"flex-1 px-2 py-2 " + (leftTab === "outliner" ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => setLeftTab("outliner")}>Outliner ({realtime.scenery.length})</button>
            <button type="button" className={"flex-1 px-2 py-2 " + (leftTab === "mission" ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => setLeftTab("mission")}>Mission ({missionTree.bosses.length + missionTree.enemyTypes.length + missionTree.waves.length})</button>
            <button type="button" className={"flex-1 px-2 py-2 " + (leftTab === "assets" ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => setLeftTab("assets")}>Assets ({allAssets.length})</button>
          </div>
          {leftTab === "outliner" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap gap-1 border-b p-2 text-xs">
                <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted disabled:opacity-40" disabled={!selectedItems.length} onClick={duplicateSelected}><Copy className="h-3 w-3" />Duplicate</button>
                <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-1 text-red-600 hover:bg-red-50 disabled:opacity-40" disabled={!selectedItems.length} onClick={deleteSelected}><Trash2 className="h-3 w-3" />Delete</button>
                <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted disabled:opacity-40" disabled={!selectedItems.length} onClick={groupSelected}><Layers className="h-3 w-3" />Group</button>
                <button type="button" className="rounded border px-2 py-1 hover:bg-muted disabled:opacity-40" disabled={!selectedItems.length} onClick={ungroupSelected}>Ungroup</button>
                <button type="button" className="rounded border px-2 py-1 hover:bg-muted disabled:opacity-40" disabled={!selectedItems.length} onClick={() => void saveSelectionAsPrefab()}>Save prefab</button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {realtime.groups.length > 0 && (
                  <div className="mb-2 space-y-1">
                    {realtime.groups.map(group => (
                      <div key={group.id} className="flex items-center gap-1 rounded bg-muted/50 px-2 py-1 text-xs">
                        <Layers className="h-3 w-3" />
                        <input
                          className="min-w-0 flex-1 bg-transparent font-medium outline-none"
                          value={group.name}
                          onChange={event => setRealtime(draft => { const g = draft.groups.find(entry => entry.id === group.id); if (g) g.name = event.target.value; })}
                        />
                        <button type="button" title="Select group" className="rounded px-1 hover:bg-background" onClick={() => { setSelectedIds(realtime.scenery.filter(item => item.groupId === group.id).map(item => item.id)); setRightTab("object"); }}>{realtime.scenery.filter(item => item.groupId === group.id).length}</button>
                        <button type="button" title="Toggle group visibility" className="rounded px-1 hover:bg-background" onClick={() => setRealtime(draft => { const g = draft.groups.find(entry => entry.id === group.id); if (g) g.visible = !g.visible; })}>{group.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}</button>
                        <button type="button" title="Delete group only" className="rounded px-1 text-red-500 hover:bg-background" onClick={() => setRealtime(draft => { draft.groups = draft.groups.filter(entry => entry.id !== group.id); for (const item of draft.scenery) if (item.groupId === group.id) delete item.groupId; })}><X className="h-3 w-3" /></button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-1">
                  {realtime.scenery.map(item => {
                    const selected = selectedIds.includes(item.id);
                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={event => event.dataTransfer.setData("text/plain", item.id)}
                        onClick={event => selectObject(item.id, event.shiftKey || event.ctrlKey || event.metaKey)}
                        className={"flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1.5 text-xs " + (selected ? "border-primary bg-primary/10" : "hover:bg-muted/50")}
                      >
                        <Box className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate" title={item.url}>{item.name}</span>
                        {item.assetId && <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">LIB</span>}
                        {item.locked && <Lock className="h-3 w-3 text-amber-600" />}
                        <button type="button" title={item.editorHidden ? "Show in editor" : "Hide in editor"} onClick={event => { event.stopPropagation(); updateScenery(item.id, { editorHidden: !item.editorHidden }); }}>{item.editorHidden ? <EyeOff className="h-3 w-3 text-muted-foreground" /> : <Eye className="h-3 w-3" />}</button>
                        <button type="button" title={item.locked ? "Unlock" : "Lock"} onClick={event => { event.stopPropagation(); updateScenery(item.id, { locked: !item.locked }); }}>{item.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3 text-muted-foreground" />}</button>
                      </div>
                    );
                  })}
                  {!realtime.scenery.length && <p className="rounded border border-dashed p-4 text-xs text-muted-foreground">No placed objects. Open the Assets tab and click or drag an asset into the viewport.</p>}
                </div>
              </div>
            </div>
          ) : leftTab === "mission" ? (
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2 text-xs">
              <div className="rounded border bg-muted/30 p-2">
                <div className="font-semibold">{missionTree.title || "Untitled mission"}</div>
                <div className="text-[10px] text-muted-foreground">{missionTree.enabled ? "Mission enabled" : "Mission disabled"} · {missionTree.difficulty}</div>
                <button type="button" className="mt-1 w-full rounded border px-2 py-1 text-[11px] hover:bg-muted" onClick={() => setRightTab("mission")}>Open Mission inspector</button>
              </div>
              {([
                ["Bosses / villains", "boss", missionTree.bosses.map(item => ({ id: item.id, label: `${item.name}${item.rigModelUrl.trim() ? "" : " · placeholder rig"}` }))],
                ["Enemy types", "enemy", missionTree.enemyTypes.map(item => ({ id: item.id, label: `${item.name} (${item.role})${item.rigModelUrl.trim() ? "" : " · placeholder rig"}` }))],
                ["Spawn zones", "zone", missionTree.spawnZones.map(item => ({ id: item.id, label: item.name }))],
                ["Spawn groups", "group", missionTree.spawnGroups.map(item => ({ id: item.id, label: `${item.name} (${item.count}×)` }))],
                ["Individual enemy placements", "placement", missionTree.enemyPlacements.map(item => ({ id: item.id, label: `${item.name} @ ${item.x}, ${item.z}` }))],
                ["Waves", "wave", missionTree.waves.map(item => ({ id: item.id, label: `${item.order}. ${item.name}` }))],
                ["Patrol routes", "patrol", missionTree.navigation.patrolRoutes.map(item => ({ id: item.id, label: `${item.name} (${item.points.length} pts)` }))],
                ["Walkable areas", "walkable", missionTree.navigation.walkableAreas.map(item => ({ id: item.id, label: item.name }))],
                ["Restricted areas", "restricted", missionTree.navigation.restrictedAreas.map(item => ({ id: item.id, label: item.name }))],
                ["Objectives", "objective", missionTree.objectives.map(item => ({ id: item.id, label: item.name }))],
              ] as Array<[string, string, Array<{ id: string; label: string }>]>).map(([heading, kind, items]) => (
                <div key={kind + heading} className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{heading} ({items.length})</div>
                  {items.map(item => (
                    <button key={item.id} type="button" onClick={() => selectMissionEntity(kind, item.id)} className={"block w-full truncate rounded border px-2 py-1 text-left text-[11px] hover:bg-muted " + (missionSelection?.kind === kind && missionSelection.id === item.id ? "border-primary bg-primary/10" : "")}>
                      {item.label}
                    </button>
                  ))}
                  {!items.length && <div className="px-1 text-[10px] text-muted-foreground">None</div>}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="space-y-2 border-b p-2">
                <div className="flex gap-1">
                  <input className="h-8 min-w-0 flex-1 rounded border bg-background px-2 text-xs" placeholder="Search assets…" value={assetSearch} onChange={event => setAssetSearch(event.target.value)} />
                  <button type="button" title="Refresh library" className="rounded border px-2 hover:bg-muted" onClick={() => void refreshAssets()}><RefreshCw className="h-3.5 w-3.5" /></button>
                  <button type="button" title="Add hosted asset record" className="rounded border px-2 hover:bg-muted" onClick={() => setAssetFormOpen(open => !open)}><Plus className="h-3.5 w-3.5" /></button>
                </div>
                <select className="h-7 w-full rounded border bg-background px-2 text-xs" value={assetCategory} onChange={event => setAssetCategory(event.target.value)}>
                  {categories.map(category => <option key={category} value={category}>{category === "all" ? "All categories" : category}</option>)}
                </select>
                {assetFormOpen && (
                  <div className="space-y-1.5 rounded border bg-muted/30 p-2">
                    <TextFields
                      values={assetDraft}
                      onChange={patch => setAssetDraft(prev => ({ ...prev, ...patch }))}
                      fields={[
                        ["name", "Name"], ["url", "URL (/models/environments/… or https://…)"], ["license", "License"], ["source", "Source"], ["author", "Author"], ["category", "Category"], ["tags", "Tags (comma separated)"], ["version", "Version"], ["description", "Description"],
                      ]}
                    />
                    <button type="button" className="w-full rounded bg-primary px-2 py-1 text-xs text-primary-foreground disabled:opacity-40" disabled={busy} onClick={() => void createAssetRecord()}>Save asset record</button>
                    <p className="text-[10px] text-muted-foreground">Hosted files belong in H3D <code>public/models/environments/</code> with immutable versioned filenames.</p>
                  </div>
                )}
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
                {visibleAssets.map(asset => {
                  const isBuiltIn = "procIndex" in asset;
                  const record = isBuiltIn ? null : asset as EnvironmentAssetRecord;
                  const isPrefab = record?.kind === "prefab";
                  return (
                    <div
                      key={asset.id}
                      draggable
                      onDragStart={event => {
                        event.dataTransfer.setData("application/x-level-asset", asset.id);
                        event.dataTransfer.setData("text/plain", asset.id);
                      }}
                      className="group rounded-lg border p-2 hover:border-primary"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold">{asset.name}</div>
                          <div className="text-[10px] text-muted-foreground">{asset.category} · {isBuiltIn ? "procedural" : record?.kind} · {asset.version}</div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          {!isBuiltIn && record && (
                            <button type="button" title="Delete asset record" className="rounded border px-1 text-red-500 hover:bg-red-50" onClick={() => void deleteAsset(record)}><Trash2 className="h-3 w-3" /></button>
                          )}
                          <button
                            type="button"
                            className="rounded bg-primary px-2 py-0.5 text-[10px] text-primary-foreground"
                            onClick={() => placeAssetAt(asset.id, [realtime.arena.bounds.center[0], 0, realtime.arena.bounds.center[1]])}
                          >
                            {isPrefab ? "Place prefab" : "Place"}
                          </button>
                        </div>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{asset.description || (isPrefab ? `${record?.prefabItems.length ?? 0} prefab objects` : asset.url)}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {asset.tags.slice(0, 4).map(tag => <span key={tag} className="rounded bg-muted px-1 text-[9px]">{tag}</span>)}
                      </div>
                      <div className="mt-1 text-[9px] text-muted-foreground">License: {asset.license || "Unspecified"}</div>
                    </div>
                  );
                })}
                {!visibleAssets.length && <p className="p-3 text-xs text-muted-foreground">No assets match this search.</p>}
              </div>
              <p className="border-t p-2 text-[10px] text-muted-foreground">Click Place, or drag an asset onto the 3D viewport to drop it on the ground at your pointer.</p>
            </div>
          )}
        </aside>

        {/* Center: viewport */}
        <div className="min-h-[520px] min-w-0">
          <BabylonEnvironmentPreview
            environment={realtime}
            selectedIds={selectedIds}
            tool={tool}
            snapPosition={snapPosition}
            snapRotation={snapRotation}
            snapScale={snapScale}
            showBounds={showBounds}
            showColliders={showColliders}
            showGrid={showGrid}
            showNavGrid={showNavGrid}
            showSpawnMarkers
            onSelect={selectObject}
            onTransform={handleTransform}
            onGroundClick={handleGroundClick}
            onDropAsset={placeAssetAt}
            draftPoints={tool === "mission-patrol" ? missionDraftPoints : draftPoints}
            walkTest={walkTest}
            onWalkStatus={setWalkStatus}
          />
        </div>

        {/* Right: inspector tabs */}
        <aside className="flex max-h-[calc(100vh-180px)] min-h-[520px] flex-col overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap border-b text-[11px] font-semibold">
            {([
              ["object", "Object"], ["world", "World"], ["surfaces", "Surfaces"], ["spawns", "Spawns"], ["mission", "Mission"], ["environment", "Env"], ["diagnostics", "Check"],
            ] as const).map(([tab, label]) => (
              <button key={tab} type="button" className={"flex-1 px-2 py-2 " + (rightTab === tab ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => setRightTab(tab)}>{label}</button>
            ))}
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {rightTab === "object" && (
              primary ? (
                <>
                  <Section title={`Object · ${selectedItems.length > 1 ? `${selectedItems.length} selected` : primary.kind}`}>
                    {selectedItems.length > 1 && (
                      <div className="space-y-1 rounded border bg-muted/40 p-2 text-xs">
                        <p>Primary: <b>{primary.name}</b>. Gizmo edits the primary object; bulk actions apply to all selected.</p>
                        <div className="flex flex-wrap gap-1">
                          <button type="button" className="rounded border px-2 py-1 hover:bg-background" onClick={groupSelected}>Group selected</button>
                          <button type="button" className="rounded border px-2 py-1 hover:bg-background" onClick={ungroupSelected}>Ungroup</button>
                          <button type="button" className="rounded border px-2 py-1 hover:bg-background" onClick={duplicateSelected}>Duplicate</button>
                          <button type="button" className="rounded border px-2 py-1 text-red-600 hover:bg-background" onClick={deleteSelected}>Delete</button>
                        </div>
                      </div>
                    )}
                    <TextField label="Name" value={primary.name} onChange={value => updateScenery(primary.id, { name: value })} />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-[11px] text-muted-foreground">Kind
                        <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={primary.kind} onChange={event => updateScenery(primary.id, { kind: event.target.value, category: event.target.value })}>
                          {Array.from(new Set(["building", "prop", "vehicle", "streetlight", "barrier", "vegetation", "floor", "other", primary.kind])).map(value => <option key={value} value={value}>{value}</option>)}
                        </select>
                      </label>
                      <label className="block text-[11px] text-muted-foreground">Layer
                        <input className="mt-0.5 h-8 w-full rounded border bg-background px-2 text-xs" value={primary.layer} onChange={event => updateScenery(primary.id, { layer: event.target.value })} />
                      </label>
                    </div>
                    <TextField label="Asset URL" value={primary.url} onChange={value => updateScenery(primary.id, { url: value })} />
                    <TextField label="Tags (comma separated)" value={(primary.tags ?? []).join(", ")} onChange={value => updateScenery(primary.id, { tags: value.split(",").map(tag => tag.trim()).filter(Boolean) })} />
                    <label className="block text-[11px] text-muted-foreground">Group
                      <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={primary.groupId ?? ""} onChange={event => {
                        const value = event.target.value;
                        updateScenery(primary.id, { groupId: value || undefined });
                      }}>
                        <option value="">No group</option>
                        {realtime.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                      </select>
                    </label>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <label className="flex items-center gap-1"><input type="checkbox" checked={primary.visible} onChange={event => updateScenery(primary.id, { visible: event.target.checked })} />Visible</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(primary.editorHidden)} onChange={event => updateScenery(primary.id, { editorHidden: event.target.checked })} />Hide in editor</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(primary.locked)} onChange={event => updateScenery(primary.id, { locked: event.target.checked })} />Locked</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={primary.castShadows} onChange={event => updateScenery(primary.id, { castShadows: event.target.checked })} />Cast shadows</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={primary.receiveShadows} onChange={event => updateScenery(primary.id, { receiveShadows: event.target.checked })} />Receive shadows</label>
                    </div>
                  </Section>
                  <Section title="Transform">
                    {(["position", "rotation", "scale"] as const).map(field => (
                      <div key={field} className="grid grid-cols-3 gap-2">
                        {primary[field].map((value, axis) => (
                          <NumField
                            key={axis}
                            label={`${field} ${["X", "Y", "Z"][axis]}`}
                            value={field === "rotation" ? radToDeg(value) : value}
                            step={field === "scale" ? 0.05 : field === "rotation" ? 1 : 0.25}
                            disabled={Boolean(primary.locked)}
                            onChange={next => updateSceneryVector(
                              primary.id,
                              field,
                              axis,
                              field === "rotation" ? degToRad(next) : field === "scale" ? Math.max(0.01, next) : next,
                            )}
                          />
                        ))}
                      </div>
                    ))}
                    <label className="block text-[11px] text-muted-foreground">Vertical snap
                      <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={primary.snapMode ?? "none"} onChange={event => updateScenery(primary.id, { snapMode: event.target.value as RealtimeEnvironmentScenery["snapMode"], groundSnap: event.target.value === "ground" })}>
                        <option value="none">None (free Y)</option>
                        <option value="ground">Ground Y = 0</option>
                        <option value="surface">Surface elevation (current Y)</option>
                      </select>
                    </label>
                    <p className="text-[10px] text-muted-foreground">Source: {primary.source || "—"} · Author: {primary.author || "—"} · License: {primary.license || "—"} · Version/notes: {primary.notes || "—"}</p>
                  </Section>
                  <Section title={`Colliders (${primary.colliders?.length ?? 1})`} action={<button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] hover:bg-muted" onClick={() => addSceneryCollider(primary.id)}><Plus className="h-3 w-3" />Add</button>}>
                    {(primary.colliders?.length ? primary.colliders : [primary.collider]).map((collider, index) => (
                      <div key={index} className="space-y-2 rounded border bg-muted/20 p-2">
                        <div className="flex items-center gap-2 text-xs">
                          <label className="flex items-center gap-1"><input type="checkbox" checked={collider.enabled} onChange={event => updateSceneryCollider(primary.id, index, { enabled: event.target.checked })} />Enabled</label>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={collider.blocksMovement} onChange={event => updateSceneryCollider(primary.id, index, { blocksMovement: event.target.checked })} />Blocks movement</label>
                          <button type="button" className="ml-auto rounded border px-1 text-red-500 hover:bg-red-50" title="Remove collider" onClick={() => removeSceneryCollider(primary.id, index)}><X className="h-3 w-3" /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="block text-[11px] text-muted-foreground">Shape
                            <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={collider.shape} onChange={event => updateSceneryCollider(primary.id, index, { shape: event.target.value as SceneryCollider["shape"] })}>
                              <option value="circle">Circle</option>
                              <option value="box">Box</option>
                              <option value="polygon">Convex polygon</option>
                            </select>
                          </label>
                          <NumField label="Yaw offset (deg)" value={radToDeg(collider.rotation ?? 0)} step={5} onChange={next => updateSceneryCollider(primary.id, index, { rotation: degToRad(next) })} />
                          <NumField label="Offset X (m)" value={collider.offset[0]} step={0.1} onChange={next => updateSceneryCollider(primary.id, index, { offset: [next, collider.offset[1]] })} />
                          <NumField label="Offset Z (m)" value={collider.offset[1]} step={0.1} onChange={next => updateSceneryCollider(primary.id, index, { offset: [collider.offset[0], next] })} />
                          {collider.shape === "circle" && <NumField label="Radius (m)" value={collider.radius ?? 0.75} step={0.05} min={0.01} onChange={next => updateSceneryCollider(primary.id, index, { radius: next })} />}
                          {collider.shape === "box" && <NumField label="Width X (m)" value={collider.width ?? 1} step={0.1} min={0.01} onChange={next => updateSceneryCollider(primary.id, index, { width: next })} />}
                          {collider.shape === "box" && <NumField label="Depth Z (m)" value={collider.depth ?? 1} step={0.1} min={0.01} onChange={next => updateSceneryCollider(primary.id, index, { depth: next })} />}
                          {collider.shape === "polygon" && (
                            <label className="col-span-2 block text-[11px] text-muted-foreground">Local points JSON
                              <input
                                className="mt-0.5 h-8 w-full rounded border bg-background px-2 text-xs"
                                defaultValue={pointsToText(collider.points ?? [[-1, -1], [1, -1], [1, 1], [-1, 1]])}
                                key={(collider.points ?? []).length + ":" + JSON.stringify(collider.points ?? [])}
                                onBlur={event => { const parsed = parsePointsText(event.target.value); if (parsed) updateSceneryCollider(primary.id, index, { points: parsed }); }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    ))}
                    <p className="text-[10px] text-muted-foreground">Collider values are local to the object and scale with its transform. Collision works at Y=0 in Phase 2.</p>
                  </Section>
                  <Section title="Legacy compatibility">
                    <p className="text-[10px] text-muted-foreground">collision={String(primary.collision)} · collisionRadius={primary.collisionRadius} · collider is mirrored from the first compound collider.</p>
                  </Section>
                </>
              ) : (
                <div className="space-y-3">
                  <Section title="No object selected">
                    <p className="text-xs text-muted-foreground">Click an object in the viewport or outliner. Use Shift/Ctrl to multi-select. Keyboard: W move, E rotate, R scale, Q select, Delete remove, Ctrl+D duplicate, Ctrl+Z undo.</p>
                  </Section>
                  <Section title="Environment identity">
                    <TextField label="Name" value={d.name} onChange={value => updateIdentity("name", value)} />
                    <TextField label="Slug" value={d.slug} onChange={value => updateIdentity("slug", value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} />
                    <label className="block text-[11px] text-muted-foreground">Description
                      <textarea className="mt-0.5 min-h-16 w-full rounded border bg-background p-2 text-xs" value={d.description} onChange={event => updateIdentity("description", event.target.value)} />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-[11px] text-muted-foreground">World
                        <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={d.category} onChange={event => updateIdentity("category", event.target.value)}>
                          {["earth", "alien", "space", "fantasy", "custom"].map(value => <option key={value}>{value}</option>)}
                        </select>
                      </label>
                      <label className="block text-[11px] text-muted-foreground">Status
                        <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={d.status} onChange={event => updateIdentity("status", event.target.value as Environment["status"])}>
                          <option value="draft">Draft</option>
                          <option value="published">Published</option>
                          {d.status === "archived" && <option value="archived">Archived</option>}
                        </select>
                      </label>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Published environments are available in combat. Drafts stay private.</p>
                  </Section>
                </div>
              )
            )}

            {rightTab === "world" && (
              <>
                <Section title="Playable bounds" action={
                  <div className="flex gap-1 text-[11px]">
                    {(["circle", "rect", "polygon"] as const).map(shape => (
                      <button key={shape} type="button" className={"rounded border px-1.5 py-0.5 " + (bounds.shape === shape ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => setRealtime(draft => {
                        const b = draft.arena.bounds;
                        if (shape === "circle" && b.shape !== "circle") draft.arena.bounds = { shape: "circle", center: b.center, radius: 24 };
                        if (shape === "rect" && b.shape !== "rect") draft.arena.bounds = { shape: "rect", center: b.center, width: 44, depth: 44, rotation: 0 };
                        if (shape === "polygon" && b.shape !== "polygon") draft.arena.bounds = { shape: "polygon", center: b.center, points: [[-22, -22], [22, -22], [22, 22], [-22, 22]] };
                      })}>{shape}</button>
                    ))}
                  </div>
                }>
                  <div className="grid grid-cols-2 gap-2">
                    <NumField label="Center X" value={bounds.center[0]} step={0.5} onChange={next => setRealtime(draft => { draft.arena.bounds.center = [next, draft.arena.bounds.center[1]]; })} />
                    <NumField label="Center Z" value={bounds.center[1]} step={0.5} onChange={next => setRealtime(draft => { draft.arena.bounds.center = [draft.arena.bounds.center[0], next]; })} />
                    {bounds.shape === "circle" && <NumField label="Radius (m)" value={bounds.radius} step={0.5} min={2} max={160} onChange={next => setRealtime(draft => { if (draft.arena.bounds.shape === "circle") draft.arena.bounds.radius = Math.max(2, Math.min(160, next)); })} />}
                    {bounds.shape === "rect" && (
                      <>
                        <NumField label="Width (m)" value={bounds.width} step={0.5} min={2} max={400} onChange={next => setRealtime(draft => { if (draft.arena.bounds.shape === "rect") draft.arena.bounds.width = Math.max(2, Math.min(400, next)); })} />
                        <NumField label="Depth (m)" value={bounds.depth} step={0.5} min={2} max={400} onChange={next => setRealtime(draft => { if (draft.arena.bounds.shape === "rect") draft.arena.bounds.depth = Math.max(2, Math.min(400, next)); })} />
                        <NumField label="Rotation (deg)" value={radToDeg(bounds.rotation)} step={1} onChange={next => setRealtime(draft => { if (draft.arena.bounds.shape === "rect") draft.arena.bounds.rotation = degToRad(next); })} />
                      </>
                    )}
                  </div>
                  {bounds.shape === "polygon" && (
                    <label className="block text-[11px] text-muted-foreground">Polygon points JSON (world XZ, relative to center)
                      <textarea
                        key={JSON.stringify(bounds.points)}
                        className="mt-0.5 min-h-20 w-full rounded border bg-background p-2 font-mono text-[10px]"
                        defaultValue={pointsToText(bounds.points)}
                        onBlur={event => { const parsed = parsePointsText(event.target.value); if (parsed && parsed.length >= 3) setRealtime(draft => { if (draft.arena.bounds.shape === "polygon") draft.arena.bounds.points = parsed; }); else setMsg("Bounds polygon needs at least 3 numeric points."); }}
                      />
                    </label>
                  )}
                  <p className="text-[10px] text-muted-foreground">Extent radius: {boundsExtentRadius(bounds).toFixed(1)} m · boundary foreground is not walkable beyond these bounds.</p>
                </Section>
                <Section title="Ground base">
                  <label className="block text-[11px] text-muted-foreground">Ground shape
                    <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={grass.shape} onChange={event => setRealtime(draft => { draft.arena.ground.shape = event.target.value as typeof grass.shape; })}>
                      <option value="circle">Circle</option><option value="rect">Rectangle</option><option value="polygon">Polygon</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {grass.shape === "circle" && <NumField label="Diameter (m)" value={grass.diameter} step={1} onChange={next => setRealtime(draft => { draft.arena.ground.diameter = Math.max(4, next); })} />}
                    {grass.shape === "rect" && (
                      <>
                        <NumField label="Width (m)" value={grass.width} step={1} onChange={next => setRealtime(draft => { draft.arena.ground.width = Math.max(4, next); })} />
                        <NumField label="Depth (m)" value={grass.depth} step={1} onChange={next => setRealtime(draft => { draft.arena.ground.depth = Math.max(4, next); })} />
                      </>
                    )}
                    <NumField label="Thickness (m)" value={grass.thickness} step={0.1} onChange={next => setRealtime(draft => { draft.arena.ground.thickness = Math.max(0.05, next); })} />
                    <label className="flex items-center justify-between text-[11px] text-muted-foreground">Color<input type="color" value={grass.color} onChange={event => setRealtime(draft => { draft.arena.ground.color = event.target.value; })} /></label>
                    <NumField label="Roughness" value={grass.roughness} step={0.05} min={0} max={1} onChange={next => setRealtime(draft => { draft.arena.ground.roughness = next; })} />
                    <NumField label="Metallic" value={grass.metallic} step={0.05} min={0} max={1} onChange={next => setRealtime(draft => { draft.arena.ground.metallic = next; })} />
                  </div>
                  {grass.shape === "polygon" && (
                    <label className="block text-[11px] text-muted-foreground">Ground polygon points JSON (local XZ)
                      <textarea
                        key={JSON.stringify(grass.points ?? [])}
                        className="mt-0.5 min-h-20 w-full rounded border bg-background p-2 font-mono text-[10px]"
                        defaultValue={pointsToText(grass.points ?? [[-20, -20], [20, -20], [20, 20], [-20, 20]])}
                        onBlur={event => { const parsed = parsePointsText(event.target.value); if (parsed && parsed.length >= 3) setRealtime(draft => { draft.arena.ground.points = parsed; }); else setMsg("Ground polygon needs at least 3 numeric points."); }}
                      />
                    </label>
                  )}
                </Section>
                <Section title="Ground snaps">
                  <button type="button" className="rounded border px-2 py-1 text-xs hover:bg-muted" onClick={() => {
                    setRealtime(draft => {
                      const cx = draft.arena.bounds.center[0];
                      const cz = draft.arena.bounds.center[1];
                      const radius = boundsExtentRadius(draft.arena.bounds) + 8;
                      if (draft.arena.ground.shape === "rect") { draft.arena.ground.width = radius * 2; draft.arena.ground.depth = radius * 2; }
                      else if (draft.arena.ground.shape === "circle") draft.arena.ground.diameter = radius * 2;
                      draft.arena.spawns.centerX = cx;
                      draft.arena.spawns.centerZ = cz;
                      draft.arena.boundary.radius = draft.arena.bounds.shape === "circle" ? draft.arena.bounds.radius : draft.arena.boundary.radius;
                    });
                    setMsg("Ground and spawn center fitted to bounds.");
                  }}>Fit ground and spawn center to bounds</button>
                </Section>
              </>
            )}

            {rightTab === "surfaces" && (
              <>
                <Section title="Add surface">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[11px] text-muted-foreground">Preset
                      <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={surfaceDraftPreset} onChange={event => setSurfaceDraftPreset(event.target.value)}>
                        {SURFACE_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
                      </select>
                    </label>
                    <div className="flex items-end gap-1">
                      <button type="button" className="flex-1 rounded border px-2 py-1.5 text-xs hover:bg-muted" onClick={() => addSurfaceRect()}>Add rect</button>
                      <button type="button" className="flex-1 rounded border px-2 py-1.5 text-xs hover:bg-muted" onClick={() => { setTool("surface-polygon"); setDraftPoints([]); setMsg("Click ground points in the viewport, then Finish polygon."); }}>Draw polygon</button>
                    </div>
                  </div>
                  <button type="button" disabled={tool !== "surface-rect"} className="w-full rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" onClick={() => setMsg("Surface placement mode active: click the viewport ground to place the selected preset.")}>Place rect on ground (tool)</button>
                </Section>
                <Section title={`Surfaces (${realtime.arena.surfaces.length})`}>
                  {realtime.arena.surfaces.map((surface, index) => (
                    <div key={surface.id} className="space-y-2 rounded border bg-muted/20 p-2">
                      <div className="flex items-center gap-2">
                        <input className="h-7 min-w-0 flex-1 rounded border bg-background px-2 text-xs font-semibold" value={surface.name} onChange={event => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.name = event.target.value; })} />
                        <span className="rounded bg-muted px-1 text-[10px]">{surface.shape}</span>
                        <button type="button" className="rounded border px-1 text-xs hover:bg-muted" title="Duplicate surface" onClick={() => setRealtime(draft => {
                          const source = draft.arena.surfaces.find(entry => entry.id === surface.id);
                          if (!source) return;
                          const copy = cloneValue(source);
                          copy.id = newId("surface");
                          copy.name = `${source.name} copy`;
                          copy.center = [source.center[0] + 2, source.center[1] + 2];
                          copy.layer = source.layer + 1;
                          draft.arena.surfaces.push(copy);
                        })}><Copy className="h-3 w-3" /></button>
                        <button type="button" className="rounded border px-1 text-red-500 hover:bg-red-50" title="Delete surface" onClick={() => setRealtime(draft => { draft.arena.surfaces = draft.arena.surfaces.filter(entry => entry.id !== surface.id); })}><Trash2 className="h-3 w-3" /></button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <label className="flex items-center gap-1"><input type="checkbox" checked={surface.enabled} onChange={event => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.enabled = event.target.checked; })} />Enabled</label>
                        <label className="flex items-center gap-1">Preset
                          <select className="h-7 rounded border bg-background px-1 text-[11px]" value={surface.presetId ?? "custom"} onChange={event => setRealtime(draft => {
                            const idx = draft.arena.surfaces.findIndex(entry => entry.id === surface.id);
                            if (idx < 0 || event.target.value === "custom") return;
                            draft.arena.surfaces[idx] = applySurfacePreset(draft.arena.surfaces[idx], event.target.value);
                          })}>
                            <option value="custom">Custom</option>
                            {SURFACE_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
                          </select>
                        </label>
                        <label className="flex items-center gap-1">Color<input type="color" value={surface.color} onChange={event => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.color = event.target.value; })} /></label>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <NumField label="Center X" value={surface.center[0]} step={0.5} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.center = [next, s.center[1]]; })} />
                        <NumField label="Center Z" value={surface.center[1]} step={0.5} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.center = [s.center[0], next]; })} />
                        <NumField label="Elevation Y" value={surface.elevation} step={0.01} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.elevation = next; })} />
                        {surface.shape === "rect" && (
                          <>
                            <NumField label="Width" value={surface.width} step={0.5} min={0.1} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s && s.shape === "rect") s.width = Math.max(0.1, next); })} />
                            <NumField label="Depth" value={surface.depth} step={0.5} min={0.1} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s && s.shape === "rect") s.depth = Math.max(0.1, next); })} />
                            <NumField label="Rotation deg" value={radToDeg(surface.rotation)} step={1} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s && s.shape === "rect") s.rotation = degToRad(next); })} />
                          </>
                        )}
                        <NumField label="Thickness" value={surface.thickness} step={0.01} min={0.005} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.thickness = Math.max(0.005, next); })} />
                        <NumField label="Roughness" value={surface.roughness} step={0.05} min={0} max={1} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.roughness = next; })} />
                        <NumField label="Layer" value={surface.layer} step={1} min={0} max={5} onChange={next => setRealtime(draft => { const s = draft.arena.surfaces.find(entry => entry.id === surface.id); if (s) s.layer = Math.max(0, Math.min(5, Math.round(next))); })} />
                      </div>
                      {surface.shape === "polygon" && (
                        <label className="block text-[11px] text-muted-foreground">World points JSON (XZ)
                          <textarea
                            key={JSON.stringify(surface.points)}
                            className="mt-0.5 min-h-16 w-full rounded border bg-background p-2 font-mono text-[10px]"
                            defaultValue={pointsToText(surfaceToWorldPoints(surface))}
                            onBlur={event => {
                              const parsed = parsePointsText(event.target.value);
                              if (!parsed || parsed.length < 3) { setMsg("Surface polygon needs at least 3 numeric points."); return; }
                              const cx = parsed.reduce((sum, point) => sum + point[0], 0) / parsed.length;
                              const cz = parsed.reduce((sum, point) => sum + point[1], 0) / parsed.length;
                              setRealtime(draft => {
                                const s = draft.arena.surfaces.find(entry => entry.id === surface.id);
                                if (!s || s.shape !== "polygon") return;
                                s.center = [Number(cx.toFixed(3)), Number(cz.toFixed(3))];
                                s.points = parsed.map(point => [Number((point[0] - cx).toFixed(3)), Number((point[1] - cz).toFixed(3))] as Vec2Tuple);
                              });
                            }}
                          />
                        </label>
                      )}
                      <p className="text-[10px] text-muted-foreground">Kind: {surface.kind} · #{index + 1} · elevation {surface.elevation.toFixed(2)} m</p>
                    </div>
                  ))}
                  {!realtime.arena.surfaces.length && <p className="rounded border border-dashed p-4 text-xs text-muted-foreground">No surfaces yet. Add asphalt roads, sidewalks, curbs, crosswalks and markings.</p>}
                </Section>
              </>
            )}

            {rightTab === "world" && null}

            {rightTab === "spawns" && (
              <>
                <Section title="Spawn defaults">
                  <div className="grid grid-cols-2 gap-2">
                    <NumField label="Center X" value={spawns.centerX} step={0.5} onChange={next => setRealtime(draft => { draft.arena.spawns.centerX = next; })} />
                    <NumField label="Center Z" value={spawns.centerZ} step={0.5} onChange={next => setRealtime(draft => { draft.arena.spawns.centerZ = next; })} />
                    <NumField label="Hero formation side" value={spawns.heroFormationSide} step={0.25} onChange={next => setRealtime(draft => { draft.arena.spawns.heroFormationSide = next; })} />
                    <NumField label="Hero formation back" value={spawns.heroFormationBack} step={0.25} onChange={next => setRealtime(draft => { draft.arena.spawns.heroFormationBack = next; })} />
                    <NumField label="Enemy spawn distance" value={spawns.enemySpawnDistance} step={0.5} onChange={next => setRealtime(draft => { draft.arena.spawns.enemySpawnDistance = next; })} />
                  </div>
                </Section>
                <Section title="Spawn placement tool">
                  <div className="flex gap-1">
                    {(["hero", "enemy"] as const).map(team => (
                      <button key={team} type="button" className={"flex-1 rounded border px-2 py-1 text-xs " + (tool === "spawn" && pendingSpawnTeam === team ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => { setPendingSpawnTeam(team); setTool("spawn"); setMsg(`Click the viewport ground to add a ${team} spawn.`); }}>Place {team} spawn</button>
                    ))}
                  </div>
                  <p className="text-[10px] text-muted-foreground">H3D uses explicit hero points when at least one enabled hero point exists (cycles for 3 heroes). Enemy points are used cyclically. Disabled points are ignored.</p>
                </Section>
                {(["heroPoints", "enemyPoints"] as const).map(field => (
                  <Section key={field} title={`${field === "heroPoints" ? "Hero" : "Enemy"} spawns (${spawns[field].length})`} action={
                    <button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] hover:bg-muted" onClick={() => setRealtime(draft => {
                      const list = draft.arena.spawns[field];
                      list.push({ id: newId("spawn"), name: `${field === "heroPoints" ? "Hero" : "Enemy"} spawn ${list.length + 1}`, team: field === "heroPoints" ? "hero" : "enemy", enabled: true, x: draft.arena.spawns.centerX, z: draft.arena.spawns.centerZ + (field === "heroPoints" ? 3 : -3), heading: 0 });
                    })}><Plus className="h-3 w-3" />Add</button>
                  }>
                    {spawns[field].map(spawn => (
                      <div key={spawn.id} className="space-y-2 rounded border bg-muted/20 p-2">
                        <div className="flex items-center gap-2">
                          <input className="h-7 min-w-0 flex-1 rounded border bg-background px-2 text-xs font-semibold" value={spawn.name ?? ""} onChange={event => setRealtime(draft => { const s = draft.arena.spawns[field].find(entry => entry.id === spawn.id); if (s) s.name = event.target.value; })} />
                          <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={spawn.enabled !== false} onChange={event => setRealtime(draft => { const s = draft.arena.spawns[field].find(entry => entry.id === spawn.id); if (s) s.enabled = event.target.checked; })} />Enabled</label>
                          <button type="button" className="rounded border px-1 text-red-500" onClick={() => setRealtime(draft => { draft.arena.spawns[field] = draft.arena.spawns[field].filter(entry => entry.id !== spawn.id); })}><Trash2 className="h-3 w-3" /></button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <NumField label="X" value={spawn.x} step={0.5} onChange={next => setRealtime(draft => { const s = draft.arena.spawns[field].find(entry => entry.id === spawn.id); if (s) s.x = next; })} />
                          <NumField label="Z" value={spawn.z} step={0.5} onChange={next => setRealtime(draft => { const s = draft.arena.spawns[field].find(entry => entry.id === spawn.id); if (s) s.z = next; })} />
                          <NumField label="Heading deg" value={radToDeg(spawn.heading)} step={5} onChange={next => setRealtime(draft => { const s = draft.arena.spawns[field].find(entry => entry.id === spawn.id); if (s) s.heading = degToRad(next); })} />
                        </div>
                      </div>
                    ))}
                    {!spawns[field].length && <p className="text-[10px] text-muted-foreground">No explicit points: H3D falls back to the formation defaults above.</p>}
                  </Section>
                ))}
              </>
            )}

            {rightTab === "mission" && (
              <MissionEditorPanel
                realtime={realtime}
                update={updateMission}
                newId={newId}
                selection={missionSelection}
                onSelect={setMissionSelection}
                tool={tool}
                onTool={nextTool => { setTool(nextTool); setRightTab("mission"); if (nextTool !== "mission-patrol") setMissionDraftPoints([]); }}
                patrolDraftCount={missionDraftPoints.length}
                onFinishPatrol={finishMissionPatrol}
                onClearPatrol={() => setMissionDraftPoints([])}
                issues={issues}
              />
            )}

            {rightTab === "environment" && (
              <>
                <Section title="Lighting & atmosphere presets">
                  <div className="grid grid-cols-2 gap-1">
                    {LIGHTING_PRESETS.map(preset => (
                      <button key={preset.id} type="button" className="rounded border px-2 py-1.5 text-xs hover:bg-muted" onClick={() => { updateDoc(draft => { applyLightingPreset(draft, preset.id); }); setMsg(`Applied lighting preset "${preset.label}".`); }}>{preset.label}</button>
                    ))}
                  </div>
                </Section>
                <Section title="Sky">
                  <div className="grid grid-cols-2 gap-2">
                    {(["topColor", "horizonColor", "groundColor"] as const).map(key => (
                      <label key={key} className="flex items-center justify-between text-[11px] text-muted-foreground">{key.replace("Color", "")}<input type="color" value={sky[key]} onChange={event => setRealtime(draft => { draft.atmosphere.sky[key] = event.target.value; })} /></label>
                    ))}
                    {range("Cloud coverage", sky.cloudiness, n => setRealtime(draft => { draft.atmosphere.sky.cloudiness = n; }), 0, 1)}
                    {range("Sun intensity", sky.sunIntensity, n => setRealtime(draft => { draft.atmosphere.sky.sunIntensity = n; }), 0, 3)}
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={sky.stars} onChange={event => setRealtime(draft => { draft.atmosphere.sky.stars = event.target.checked; })} />Stars</label>
                    <div className="col-span-2"><TextField label="Background texture URL" value={sky.backgroundUrl} onChange={value => setRealtime(draft => { draft.atmosphere.sky.backgroundUrl = value; })} /></div>
                  </div>
                </Section>
                <Section title="Fog">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <label className="flex items-center gap-1"><input type="checkbox" checked={fog.enabled} onChange={event => setRealtime(draft => { draft.atmosphere.fog.enabled = event.target.checked; })} />Enabled</label>
                    <label className="flex items-center gap-1">Mode
                      <select className="h-7 rounded border bg-background px-1 text-xs" value={fog.mode} onChange={event => setRealtime(draft => { draft.atmosphere.fog.mode = event.target.value as typeof fog.mode; })}><option value="exponential">Exponential</option><option value="linear">Linear</option></select>
                    </label>
                    <label className="flex items-center gap-1">Color<input type="color" value={fog.color} onChange={event => setRealtime(draft => { draft.atmosphere.fog.color = event.target.value; })} /></label>
                  </div>
                  {range("Density", fog.density, n => setRealtime(draft => { draft.atmosphere.fog.density = n; }), 0, 0.08, 0.001)}
                  <div className="grid grid-cols-2 gap-2">
                    <NumField label="Start (m)" value={fog.start} step={1} onChange={next => setRealtime(draft => { draft.atmosphere.fog.start = next; })} />
                    <NumField label="End (m)" value={fog.end} step={5} onChange={next => setRealtime(draft => { draft.atmosphere.fog.end = next; })} />
                  </div>
                </Section>
                <Section title="Lighting">
                  {range("Exposure", lighting.exposure, n => setRealtime(draft => { draft.lighting.exposure = n; }), 0.3, 2)}
                  {range("Ambient intensity", lighting.ambientIntensity, n => setRealtime(draft => { draft.lighting.ambientIntensity = n; }), 0, 2)}
                  {range("Sun azimuth", lighting.sunAzimuth, n => setRealtime(draft => { draft.lighting.sunAzimuth = n; }), 0, 360, 1)}
                  {range("Sun elevation", lighting.sunElevation, n => setRealtime(draft => { draft.lighting.sunElevation = n; }), 0, 90, 1)}
                  {range("Sun intensity", lighting.sunIntensity, n => setRealtime(draft => { draft.lighting.sunIntensity = n; }), 0, 4)}
                  {range("Fill intensity", lighting.fillIntensity, n => setRealtime(draft => { draft.lighting.fillIntensity = n; }), 0, 2)}
                  {range("Shadow intensity", lighting.shadowIntensity, n => setRealtime(draft => { draft.lighting.shadowIntensity = n; }), 0, 1)}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <label className="flex items-center gap-1"><input type="checkbox" checked={lighting.shadowsEnabled} onChange={event => setRealtime(draft => { draft.lighting.shadowsEnabled = event.target.checked; })} />Shadows enabled</label>
                    {(["ambientColor", "ambientGroundColor", "sunColor", "fillColor"] as const).map(key => (
                      <label key={key} className="flex items-center gap-1">{key.replace("Color", "")}<input type="color" value={lighting[key]} onChange={event => setRealtime(draft => { draft.lighting[key] = event.target.value; })} /></label>
                    ))}
                  </div>
                </Section>
                <Section title="Weather & effects">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[11px] text-muted-foreground">Weather
                      <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={effects.weather} onChange={event => setRealtime(draft => { draft.effects.weather = event.target.value as typeof effects.weather; })}>
                        {["clear", "rain", "snow", "fog", "storm"].map(value => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="block text-[11px] text-muted-foreground">Ambient particles
                      <select className="mt-0.5 h-8 w-full rounded border bg-background px-1 text-xs" value={effects.ambientParticles} onChange={event => setRealtime(draft => { draft.effects.ambientParticles = event.target.value as typeof effects.ambientParticles; })}>
                        {["none", "dust", "embers", "snow", "rain"].map(value => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                  </div>
                  {range("Intensity", effects.intensity, n => setRealtime(draft => { draft.effects.intensity = n; }), 0, 1)}
                  {range("Wind", effects.wind, n => setRealtime(draft => { draft.effects.wind = n; }), 0, 1)}
                  {range("Ambient particle density", effects.ambientParticleDensity, n => setRealtime(draft => { draft.effects.ambientParticleDensity = n; }), 0, 1)}
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={effects.lightning} onChange={event => setRealtime(draft => { draft.effects.lightning = event.target.checked; })} />Lightning flashes</label>
                </Section>
                <Section title={`Point lights (${realtime.lights.length})`} action={<button type="button" className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] hover:bg-muted" onClick={() => setRealtime(draft => { draft.lights.push({ id: newId("light"), name: `Light ${draft.lights.length + 1}`, enabled: true, position: [0, 5, 0], color: "#ffd9a0", intensity: 0.8, range: 12, castShadows: false }); })}><Plus className="h-3 w-3" />Add</button>}>
                  {realtime.lights.map(light => (
                    <div key={light.id} className="space-y-2 rounded border bg-muted/20 p-2">
                      <div className="flex items-center gap-2">
                        <input className="h-7 min-w-0 flex-1 rounded border bg-background px-2 text-xs" value={light.name} onChange={event => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.name = event.target.value; })} />
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={light.enabled} onChange={event => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.enabled = event.target.checked; })} />On</label>
                        <input type="color" value={light.color} onChange={event => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.color = event.target.value; })} />
                        <button type="button" className="rounded border px-1 text-red-500" onClick={() => setRealtime(draft => { draft.lights = draft.lights.filter(entry => entry.id !== light.id); })}><Trash2 className="h-3 w-3" /></button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {light.position.map((value, axis) => (
                          <NumField key={axis} label={`${["X", "Y", "Z"][axis]}`} value={value} step={0.5} onChange={next => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.position[axis] = next; })} />
                        ))}
                        <NumField label="Intensity" value={light.intensity} step={0.1} min={0} onChange={next => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.intensity = Math.max(0, next); })} />
                        <NumField label="Range (m)" value={light.range} step={1} min={1} onChange={next => setRealtime(draft => { const l = draft.lights.find(entry => entry.id === light.id); if (l) l.range = Math.max(1, next); })} />
                      </div>
                    </div>
                  ))}
                </Section>
              </>
            )}

            {rightTab === "diagnostics" && (
              <>
                <Section title={`Validation (${issues.length})`}>
                  {issues.length === 0 && <p className="flex items-center gap-1 text-xs text-emerald-600"><Check className="h-3.5 w-3.5" />Level document is valid.</p>}
                  <div className="space-y-1">
                    {issues.map((issue, index) => (
                      <div key={index} className={"rounded border px-2 py-1.5 text-[11px] " + (issue.severity === "error" ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800")}>
                        <b>{issue.severity}</b> · {issue.message}
                        <div className="font-mono text-[10px] opacity-70">{issue.path}</div>
                      </div>
                    ))}
                  </div>
                </Section>
                <Section title="Navigation preview">
                  <p className="text-xs text-muted-foreground">Shared A* grid sampled at 1.5 m with a 0.45 m actor radius. This uses the same collider geometry as H3D movement.</p>
                  {navStats ? (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>Grid: {navStats.cols} × {navStats.rows}</div>
                      <div>Cell: {navStats.cellSize} m</div>
                      <div>Walkable: {navStats.walkable}</div>
                      <div>Blocked: {navStats.total - navStats.walkable} ({Math.round(((navStats.total - navStats.walkable) / Math.max(1, navStats.total)) * 100)}%)</div>
                      <div className="col-span-2">Hero→enemy route: {navStats.pathWaypoints != null && navStats.pathWaypoints > 0 ? `${navStats.pathWaypoints} waypoints · ${navStats.pathLength ?? 0} m` : "no path found from authored spawns"}</div>
                    </div>
                  ) : <p className="text-xs text-muted-foreground">No navigation summary.</p>}
                  <button type="button" className="rounded border px-2 py-1 text-xs hover:bg-muted" onClick={() => setShowNavGrid(value => !value)}>{showNavGrid ? "Hide" : "Show"} navigation grid</button>
                </Section>
                <Section title="Level summary">
                  <div className="space-y-1 text-xs">
                    <div>Scenery objects: {realtime.scenery.length} ({realtime.scenery.filter(item => item.visible && !item.editorHidden).length} visible in editor)</div>
                    <div>Compound colliders: {realtime.scenery.reduce((sum, item) => sum + (item.colliders?.length ?? 1), 0)}</div>
                    <div>Surfaces: {realtime.arena.surfaces.length}</div>
                    <div>Hero spawns: {realtime.arena.spawns.heroPoints.length} · enemy spawns: {realtime.arena.spawns.enemyPoints.length}</div>
                    <div>Groups: {realtime.groups.length} · Point lights: {realtime.lights.length}</div>
                    <div>Schema v{realtime.schemaVersion} · environment kind {realtime.kind}</div>
                  </div>
                </Section>
              </>
            )}
          </div>
        </aside>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-xs">
        <span role="status" className="text-muted-foreground">
          {msg || "Ready."}
          {walkTest && walkStatus && ` · Walk test actor at (${walkStatus.x.toFixed(2)}, ${walkStatus.z.toFixed(2)})${walkStatus.hitCollider ? " · collider contact" : ""}${walkStatus.hitBoundary ? " · bounds contact" : ""}${walkStatus.blocked ? " · blocked" : ""}`}
        </span>
        <span className="text-muted-foreground">Selection: {selectedIds.length ? selectedIds.map(selectedId => realtime.scenery.find(item => item.id === selectedId)?.name ?? selectedId).join(", ") : "none"} · Tool: {walkTest ? "walk-test" : tool}</span>
      </footer>
    </main>
  );
}

function TextFields({
  values,
  fields,
  onChange,
}: {
  values: Record<string, string>;
  fields: Array<[string, string]>;
  onChange: (patch: Record<string, string>) => void;
}) {
  return (
    <div className="space-y-1.5">
      {fields.map(([key, label]) => (
        <label key={key} className="block text-[10px] text-muted-foreground">
          {label}
          <input
            className="mt-0.5 h-7 w-full rounded border bg-background px-2 text-xs text-foreground"
            value={values[key] ?? ""}
            onChange={event => onChange({ [key]: event.target.value })}
          />
        </label>
      ))}
    </div>
  );
}
