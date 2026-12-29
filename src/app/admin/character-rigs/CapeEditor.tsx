"use client";

import { useEffect, useMemo, useState } from "react";
import {
    DEFAULT_CAPE_BORDER,
    DEFAULT_CAPE_PHYSICS,
    DEFAULT_CAPE_SHAPE,
    DEFAULT_CAPE_SHOULDERS,
    DEFAULT_LINING_LAYER,
    DEFAULT_OUTER_LAYER,
    applyCapePreset,
    createDefaultCapeDesign,
    defaultCapeAttachments,
    getCapeDesignPresets,
    normalizeCapeDesign,
    syncLegacyCapeFields,
    type CapeAttachmentPoint,
    type CapeDecorationConfig,
    type CapeDecorationType,
    type CapeDesignConfig,
    type CapeLayerConfig,
    type CapeShapeConfig,
    type CapeSilhouetteId,
} from "@/lib/cape-design";
import {
    loadCapePresetLibrary,
    makePresetId,
    parseCapeConfigJson,
    parseCapePresetsJson,
    restoreMissingStarterPresets,
    saveCapePresetLibrary,
    serializeCapeConfig,
    serializeCapePresetLibrary,
    uniquePresetName,
    type NamedCapePreset,
} from "@/lib/cape-presets";

export type RigNodeInfo = {
    name: string;
    parent?: string | null;
    depth?: number;
    aliases?: string[];
    semantic?: string;
    isBone?: boolean;
    hasChildren?: boolean;
};

type TransformSpace = "local" | "world";
type MotionMode = "rest" | "idle" | "walk" | "run" | "turn" | "flight";
type SectionId = "overall" | "shoulders" | "layers" | "shape" | "decorations" | "attachments" | "materials" | "physics" | "advanced";
type CapeDialog =
    | { kind: "library" }
    | { kind: "import" }
    | { kind: "importPresets" }
    | { kind: "export" }
    | { kind: "configPreview"; design: CapeDesignConfig; warnings: string[] }
    | { kind: "presetPreview"; preset: NamedCapePreset };
export type CapeLivePreviewSession = { id: string; label: string };

type CapeEditorProps = {
    part: Record<string, any>;
    rigNodes: RigNodeInfo[];
    rigNames: string[];
    previewReady: boolean;
    surfaceActive: boolean;
    transformSpace: TransformSpace;
    motionMode: MotionMode;
    onTransformSpaceChange: (space: TransformSpace) => void;
    onMotionModeChange: (mode: MotionMode) => void;
    onUpdate: (patch: Record<string, unknown>) => void;
    livePreview: CapeLivePreviewSession | null;
    onStartLivePreview: (label: string, patch: Record<string, unknown>) => void;
    onUpdateLivePreview: (transactionId: string, patch: Record<string, unknown>) => void;
    onKeepLivePreview: (transactionId: string) => void;
    onCancelLivePreview: (transactionId: string) => void;
    onStartSurfacePick: () => void;
    onConfirmSurface: () => void;
    onCancelSurface: () => void;
    postPreview: (type: string, extra?: Record<string, unknown>) => void;
};

const SILHOUETTES: Array<{ id: CapeSilhouetteId; label: string }> = [
    { id: "classic", label: "Classic" },
    { id: "short", label: "Short" },
    { id: "wide", label: "Wide" },
    { id: "long", label: "Long" },
    { id: "split", label: "Split" },
    { id: "pointed", label: "Pointed" },
    { id: "double_pointed", label: "Double pointed" },
    { id: "multi_pointed", label: "Multi pointed" },
    { id: "scalloped", label: "Scalloped" },
    { id: "torn", label: "Torn / damaged" },
    { id: "asymmetric", label: "Asymmetric" },
    { id: "layered", label: "Layered" },
    { id: "bat", label: "Bat-inspired" },
];
const TEXTURES = ["fabric", "leather", "rubber", "metal", "brushed_metal", "carbon_fiber", "scale", "chainmail", "stone", "marble", "wood", "camo", "hex", "stripes", "stars", "damask", "energy", "circuit", "solid"];
const BORDER_PATTERNS = ["solid", "double", "piping", "stitched", "contrast"] as const;
const SHOULDER_STYLES = ["none", "mantle", "yoke", "layered", "pauldrons"] as const;
const DECORATION_TYPES: CapeDecorationType[] = ["clasp", "brooch", "chain", "spike", "strap", "ornament"];
const MOTION_MODES: Array<{ id: MotionMode; label: string; hint: string }> = [
    { id: "rest", label: "Rest", hint: "Authored rest pose (A-pose)." },
    { id: "idle", label: "Idle", hint: "Idle animation or rest pose with gentle fabric sway." },
    { id: "walk", label: "Walk", hint: "Walk clip and moderate cape drag." },
    { id: "run", label: "Run", hint: "Run clip and strong trailing airflow." },
    { id: "turn", label: "Turn", hint: "Turning motion for lateral cape response." },
    { id: "flight", label: "Flight", hint: "Airborne lift and flight response." },
];
const SUGGESTED_NODE_NAMES = ["chest", "upperBack", "spine", "Spine02", "Spine01", "neck", "Neck", "shoulder.L", "shoulder.R", "LeftShoulder", "RightShoulder"];

const fieldClass = "h-8 w-full rounded-md border border-white/15 bg-slate-900 px-2 text-xs text-white";
const numberFieldClass = "h-7 w-full rounded border border-white/15 bg-slate-900 px-1.5 text-[11px] text-white";

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function formatNumber(value: number, digits = 2): string {
    return Number.isFinite(value) ? value.toFixed(digits) : "0";
}

function vectorValue(value: unknown, fallback: [number, number, number]): [number, number, number] {
    if (!Array.isArray(value) || value.length !== 3) return fallback;
    return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0];
}

function RangeField({ label, value, min, max, step = 0.01, suffix = "", hint, onChange }: {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    suffix?: string;
    hint?: string;
    onChange: (value: number) => void;
}) {
    const safeValue = Number.isFinite(value) ? value : min;
    return <label className="block space-y-0.5 text-[10px]" title={hint}>
        <span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums text-slate-400">{formatNumber(safeValue)}{suffix}</span></span>
        <input aria-label={label} type="range" min={min} max={max} step={step} value={safeValue} onChange={(event) => onChange(Number(event.target.value))} className="w-full accent-sky-400" />
        {hint && <span className="block text-[9px] leading-tight text-slate-500">{hint}</span>}
    </label>;
}

function VectorField({ label, value, onChange, step = 0.01, min = -10, max = 10, suffix }: {
    label: string;
    value: unknown;
    onChange: (value: [number, number, number]) => void;
    step?: number;
    min?: number;
    max?: number;
    suffix?: string;
}) {
    const vector = vectorValue(value, [0, 0, 0]);
    return <div className="space-y-0.5 text-[10px]">
        <span>{label}{suffix ? ` (${suffix})` : ""}</span>
        <div className="grid grid-cols-3 gap-1">
            {(["X", "Y", "Z"] as const).map((axis, index) => <input key={axis} aria-label={`${label} ${axis}`} type="number" step={step} min={min} max={max} value={vector[index]} onChange={(event) => {
                const next: [number, number, number] = [...vector];
                next[index] = Number(event.target.value);
                onChange(next);
            }} className={numberFieldClass} />)}
        </div>
    </div>;
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    return <label className="block space-y-0.5 text-[10px]"><span>{label}</span>
        <input aria-label={label} type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#808080"} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded border border-white/15 bg-transparent p-1" />
    </label>;
}

function SelectField({ label, value, options, onChange }: {
    label: string;
    value: string;
    options: Array<{ value: string; label: string }>;
    onChange: (value: string) => void;
}) {
    return <label className="block space-y-0.5 text-[10px]"><span>{label}</span>
        <select aria-label={label} className={fieldClass} value={value} onChange={(event) => onChange(event.target.value)}>
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
    </label>;
}

function EditorSection({ id, title, subtitle, open, onToggle, onReset, children }: {
    id: SectionId;
    title: string;
    subtitle: string;
    open: boolean;
    onToggle: () => void;
    onReset?: () => void;
    children: React.ReactNode;
}) {
    const [confirmingReset, setConfirmingReset] = useState(false);
    return <section className="rounded-md border border-white/10 bg-white/[0.02]" data-testid={`cape-section-${id}`}>
        <div className="flex items-center gap-1 px-2 py-1.5">
            <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left">
                <span className="min-w-0">
                    <span className="block text-[11px] font-semibold text-slate-100">{title}</span>
                    <span className="block text-[9px] leading-tight text-slate-400">{subtitle}</span>
                </span>
                <span className="shrink-0 text-slate-400">{open ? "▾" : "▸"}</span>
            </button>
            {onReset && (confirmingReset ? <span className="flex shrink-0 items-center gap-1">
                <button type="button" data-testid={`confirm-reset-${id}`} onClick={(event) => { event.stopPropagation(); setConfirmingReset(false); onReset(); }} className="rounded border border-amber-300/50 bg-amber-500/20 px-1.5 py-0.5 text-[9px] text-amber-100 hover:bg-amber-500/30" title={`Confirm reset of ${title}`}>Confirm reset</button>
                <button type="button" data-testid={`cancel-reset-${id}`} onClick={(event) => { event.stopPropagation(); setConfirmingReset(false); }} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Cancel</button>
            </span> : <button type="button" data-testid={`reset-section-${id}`} onClick={(event) => { event.stopPropagation(); setConfirmingReset(true); }} className="shrink-0 rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10" title={`Reset ${title} to defaults (asks for confirmation)`}>Reset</button>)}
        </div>
        {open && <div className="space-y-2 border-t border-white/10 p-2">{children}</div>}
    </section>;
}

function CapeDialogShell({ title, wide = false, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
    return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title} data-testid="cape-modal">
        <div className={`my-6 w-full ${wide ? "max-w-2xl" : "max-w-xl"} rounded-xl border border-white/15 bg-slate-950 p-3 text-slate-100 shadow-2xl`}>
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
                <button type="button" aria-label="Close dialog" onClick={onClose} className="rounded border border-white/15 px-2 py-0.5 text-xs text-slate-300 hover:bg-white/10">Close</button>
            </div>
            <div className="max-h-[75vh] space-y-3 overflow-y-auto pr-1">{children}</div>
        </div>
    </div>;
}

function CapeConfigSummary({ design }: { design: CapeDesignConfig }) {
    const outer = design.layers.find((layer) => layer.role === "outer");
    const lining = design.layers.find((layer) => layer.role === "lining");
    const activeMotion = design.physics.flightResponse > 1.25 && design.physics.gravity < 0.7 ? "floating / flight-friendly" : design.physics.weight > 1.2 ? "heavy" : "balanced";
    return <div className="space-y-2 rounded-md border border-sky-400/20 bg-slate-900/60 p-2 text-[10px] text-slate-300" data-testid="cape-config-summary">
        <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white/5 px-1.5 py-0.5">Silhouette: <b className="text-slate-100">{design.shape.silhouette}</b></span>
            <span className="rounded bg-white/5 px-1.5 py-0.5">Length {formatNumber(design.shape.length)}× · width {formatNumber(design.shape.bottomWidth)}×</span>
            <span className="rounded bg-white/5 px-1.5 py-0.5">{design.layers.length} fabric layer{design.layers.length === 1 ? "" : "s"}</span>
            <span className="rounded bg-white/5 px-1.5 py-0.5">{design.attachments.length} rig attachment{design.attachments.length === 1 ? "" : "s"}</span>
            <span className="rounded bg-white/5 px-1.5 py-0.5">{design.decorations.length} rigid decoration{design.decorations.length === 1 ? "" : "s"}</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border border-white/10 bg-white/[0.03] p-1.5">
                <p className="mb-1 font-semibold text-slate-200">Fabric and trim</p>
                <div className="space-y-1">
                    {design.layers.map((layer) => <p key={layer.id} className="flex items-center gap-1.5"><span className="inline-block size-3 shrink-0 rounded-sm border border-white/30" style={{ backgroundColor: layer.color }} /><span className="truncate">{layer.name} · {layer.role} · {layer.color} · {layer.textureId}</span></p>)}
                    <p className="flex items-center gap-1.5"><span className="inline-block size-3 shrink-0 rounded-sm border border-white/30" style={{ backgroundColor: design.border.color }} />Border: {design.border.enabled ? `${design.border.color} · ${design.border.pattern} · ${design.border.edgeSides}` : "disabled"}</p>
                </div>
                {outer && lining && outer.color.toLowerCase() !== lining.color.toLowerCase() && <p className="mt-1 text-[9px] text-slate-400">Outer {outer.color} and lining {lining.color} are independent materials.</p>}
            </div>
            <div className="rounded border border-white/10 bg-white/[0.03] p-1.5">
                <p className="mb-1 font-semibold text-slate-200">Structure and physics</p>
                <p>Shoulders: {design.shoulders.enabled ? `${design.shoulders.style} (${design.shoulders.color})` : "disabled"} · Collar: {design.shoulders.collar.enabled ? "on" : "off"} · Clasps: {design.shoulders.clasps.enabled ? design.shoulders.clasps.count : "off"} · Straps: {design.shoulders.straps.enabled ? "on" : "off"}</p>
                <p className="mt-1">Attachments: {design.attachments.map((point) => `${point.label ?? point.role} → ${point.nodeName ?? `${point.role} fallback`} (${point.space ?? "local"})`).join("; ")}</p>
                <p className="mt-1">Physics: weight {formatNumber(design.physics.weight)} · stiffness {formatNumber(design.physics.stiffness)} · damping {formatNumber(design.physics.damping)} · wind {formatNumber(design.physics.windResponse)} · gravity {formatNumber(design.physics.gravity)} · flight {formatNumber(design.physics.flightResponse)} · {activeMotion}</p>
                {design.decorations.length > 0 && <p className="mt-1">Decorations: {design.decorations.map((item) => `${item.name} (${item.type})`).join(", ")}</p>}
            </div>
        </div>
    </div>;
}

function nodeDisplayName(node: RigNodeInfo): string {
    const semantic = node.semantic && node.semantic !== node.name ? node.semantic : "";
    return semantic ? `${semantic} · ${node.name}` : node.name;
}

function RigNodePicker({ rigNodes, rigNames, value, onSelect, search, onSearchChange, ariaLabel }: {
    rigNodes: RigNodeInfo[];
    rigNames: string[];
    value: string;
    onSelect: (nodeName: string | undefined) => void;
    search: string;
    onSearchChange: (value: string) => void;
    ariaLabel: string;
}) {
    const nodes = useMemo<RigNodeInfo[]>(() => {
        if (rigNodes.length) return rigNodes;
        return rigNames.map((name) => ({ name, aliases: [] as string[] }));
    }, [rigNodes, rigNames]);
    const query = search.trim().toLowerCase();
    const filtered = useMemo(() => nodes.filter((node) => {
        if (!query) return true;
        const haystack = [node.name, node.semantic ?? "", node.parent ?? "", ...(node.aliases ?? [])].join(" ").toLowerCase();
        return haystack.includes(query);
    }).slice(0, query ? 120 : 220), [nodes, query]);
    const suggested = useMemo(() => {
        const found: RigNodeInfo[] = [];
        for (const wanted of SUGGESTED_NODE_NAMES) {
            const node = nodes.find((item) => item.semantic === wanted || item.aliases?.includes(wanted) || item.name === wanted || item.name.toLowerCase() === wanted.toLowerCase());
            if (node && !found.includes(node)) found.push(node);
        }
        return found.slice(0, 8);
    }, [nodes]);
    return <div className="space-y-1.5" data-testid="rig-node-picker">
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
            <span>Rig node</span>
            {value && <button type="button" onClick={() => onSelect(undefined)} className="text-[9px] text-sky-300 hover:text-sky-200">Use role fallback</button>}
        </div>
        {!nodes.length && <p className="rounded bg-amber-950/40 p-1.5 text-[9px] text-amber-200">Waiting for the character rig to report its hierarchy. You can still type fallback names once it loads.</p>}
        {suggested.length > 0 && <div className="flex flex-wrap gap-1">
            {suggested.map((node) => <button key={node.name} type="button" onClick={() => onSelect(node.name)} title={`Parent: ${node.parent ?? "none"}`} className={"rounded border px-1.5 py-0.5 text-[9px] " + (value === node.name ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10")}>{nodeDisplayName(node)}</button>)}
        </div>}
        <input aria-label={ariaLabel} type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search node, alias, or parent… (neck, chest, shoulder, Spine02)" className={fieldClass} />
        <div className="max-h-44 space-y-0.5 overflow-y-auto rounded border border-white/10 bg-slate-950/70 p-1" role="listbox" aria-label="Available rig hierarchy nodes">
            <button type="button" onClick={() => onSelect(undefined)} className={"block w-full rounded px-1.5 py-1 text-left text-[10px] " + (!value ? "bg-sky-500/20 text-sky-100" : "text-slate-300 hover:bg-white/5")}>Automatic fallback (role default)</button>
            {filtered.map((node) => {
                const selected = value === node.name;
                return <button key={node.name} type="button" role="option" aria-selected={selected} onClick={() => onSelect(node.name)} title={`Node: ${node.name} · Parent: ${node.parent ?? "none"}`} className={"block w-full rounded px-1.5 py-1 text-left text-[10px] " + (selected ? "bg-sky-500/25 text-sky-100" : "text-slate-300 hover:bg-white/5")} style={{ paddingLeft: `${Math.min(24, (node.depth ?? 0) * 5) + 6}px` }}>
                    <span className="font-medium">{node.semantic && node.semantic !== node.name ? `${node.semantic} · ` : ""}{node.name}</span>
                    {node.parent && <span className="ml-1 text-slate-500">parent: {node.parent}</span>}
                </button>;
            })}
            {!filtered.length && <p className="px-1.5 py-1 text-[10px] text-slate-400">No rig node matches “{search}”.</p>}
        </div>
        {value && !nodes.some((node) => node.name === value) && nodes.length > 0 && <p className="text-[9px] text-amber-300">Saved node “{value}” is not present in this character's loaded rig. Pick another node or use fallback.</p>}
    </div>;
}

export function CapeEditor({
    part, rigNodes, rigNames, previewReady, surfaceActive, transformSpace, motionMode,
    onTransformSpaceChange, onMotionModeChange, onUpdate, livePreview,
    onStartLivePreview, onUpdateLivePreview, onKeepLivePreview, onCancelLivePreview,
    onStartSurfacePick, onConfirmSurface, onCancelSurface, postPreview,
}: CapeEditorProps) {
    const design = normalizeCapeDesign(part as Parameters<typeof normalizeCapeDesign>[0]);
    const presets = useMemo(() => getCapeDesignPresets(), []);
    const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
        overall: true, shoulders: false, layers: false, shape: false, decorations: false, attachments: false, materials: false, physics: false, advanced: false,
    });
    const [selectedAttachmentId, setSelectedAttachmentId] = useState(() => design.attachments[0]?.id ?? "");
    const [rigSearch, setRigSearch] = useState("");
    const [selectedPhysicsLayerId, setSelectedPhysicsLayerId] = useState(() => design.layers[0]?.id ?? "outer");
    const [libraryLoad] = useState(() => loadCapePresetLibrary());
    const [libraryPresets, setLibraryPresets] = useState<NamedCapePreset[]>(libraryLoad.presets);
    const [libraryNotice, setLibraryNotice] = useState(libraryLoad.error ?? "");
    const [libraryErrors, setLibraryErrors] = useState<string[]>([]);
    const [newPresetName, setNewPresetName] = useState("");
    const [renamingPresetId, setRenamingPresetId] = useState("");
    const [renamePresetValue, setRenamePresetValue] = useState("");
    const [deletingPresetId, setDeletingPresetId] = useState("");
    const [dialog, setDialog] = useState<CapeDialog | null>(null);
    const [exportKind, setExportKind] = useState<"config" | "presets">("config");
    const [exportText, setExportText] = useState("");
    const [exportNotice, setExportNotice] = useState("");
    const [importText, setImportText] = useState("");
    const [importErrors, setImportErrors] = useState<string[]>([]);
    const [presetImportText, setPresetImportText] = useState("");
    const [presetImportErrors, setPresetImportErrors] = useState<string[]>([]);
    const [presetImportWarnings, setPresetImportWarnings] = useState<string[]>([]);
    const [presetImportPreview, setPresetImportPreview] = useState<Array<{ name: string; description?: string; design: CapeDesignConfig }> | null>(null);
    const [confirmWholeReset, setConfirmWholeReset] = useState(false);

    useEffect(() => {
        const next = normalizeCapeDesign(part as Parameters<typeof normalizeCapeDesign>[0]);
        setSelectedAttachmentId(next.attachments[0]?.id ?? "");
        setRigSearch("");
    }, [part.id]);

    const selectedAttachment = design.attachments.find((item) => item.id === selectedAttachmentId) ?? design.attachments[0] ?? null;
    useEffect(() => {
        if (previewReady && selectedAttachment?.id) {
            postPreview("HEROES_APPEARANCE_PREVIEW_SELECT_ATTACHMENT", { partId: String(part.id), attachmentId: selectedAttachment.id });
        }
        // Only notify when the highlighted attachment identity or readiness changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewReady, part.id, selectedAttachment?.id]);

    const selectedPhysicsLayer = design.layers.find((layer) => layer.id === selectedPhysicsLayerId) ?? design.layers[0] ?? null;

    function capePatch(result: CapeDesignConfig): Record<string, unknown> {
        const normalized = normalizeCapeDesign({ capeDesign: result });
        // Store the modular blueprint as the authoritative field while keeping
        // legacy flat fields in sync for older readers.
        return { ...syncLegacyCapeFields(normalized), capeDesign: normalized };
    }

    function commit(updater: (draft: CapeDesignConfig) => CapeDesignConfig | void) {
        const draft = clone(design);
        const result = updater(draft) ?? draft;
        // Edits during a live preview stay inside the same preview transaction,
        // so Cancel still restores the exact pre-preview baseline.
        if (livePreview) onUpdateLivePreview(livePreview.id, capePatch(result));
        else onUpdate(capePatch(result));
    }

    function toggleSection(id: SectionId) {
        setOpenSections((current) => ({ ...current, [id]: !current[id] }));
    }

    function selectAttachment(id: string) {
        setSelectedAttachmentId(id);
        postPreview("HEROES_APPEARANCE_PREVIEW_SELECT_ATTACHMENT", { partId: String(part.id), attachmentId: id });
    }

    function updateAttachment(patch: Partial<CapeAttachmentPoint>) {
        if (!selectedAttachment) return;
        commit((draft) => {
            const target = draft.attachments.find((item) => item.id === selectedAttachment.id);
            if (target) Object.assign(target, patch);
        });
    }

    function addAttachment() {
        let id = `attachment-${Date.now().toString(36)}`;
        commit((draft) => {
            let index = draft.attachments.length + 1;
            while (draft.attachments.some((item) => item.id === id)) { index += 1; id = `attachment-${Date.now().toString(36)}-${index}`; }
            draft.attachments.push({
                id,
                label: "Custom attachment",
                role: "custom",
                offset: [0, 0, 0.04],
                rotation: [0, 0, 0],
                space: transformSpace,
                edgePosition: 0,
                weight: 1,
            });
        });
        selectAttachment(id);
    }

    function removeAttachment(id: string) {
        if (design.attachments.length <= 1) return;
        commit((draft) => {
            draft.attachments = draft.attachments.filter((item) => item.id !== id);
        });
        const next = design.attachments.find((item) => item.id !== id);
        if (next) selectAttachment(next.id);
    }

    function updateLayer(id: string, patch: Partial<CapeLayerConfig>) {
        commit((draft) => {
            const layer = draft.layers.find((item) => item.id === id);
            if (layer) Object.assign(layer, patch);
        });
    }

    function addLayer(role: "lining" | "internal" | "secondary") {
        commit((draft) => {
            if (role === "lining" && draft.layers.some((layer) => layer.role === "lining")) return;
            let layer: CapeLayerConfig;
            if (role === "lining") {
                layer = clone(DEFAULT_LINING_LAYER);
            } else {
                const base = clone(DEFAULT_OUTER_LAYER);
                let index = 1;
                while (draft.layers.some((item) => item.id === `${role}-${index}`)) index += 1;
                layer = {
                    ...base,
                    id: `${role}-${index}`,
                    name: role === "internal" ? `Internal panel ${index}` : `Secondary layer ${index}`,
                    role,
                    color: role === "internal" ? "#3a0b12" : "#24252d",
                    widthScale: role === "internal" ? 0.78 : 0.84,
                    lengthScale: role === "internal" ? 1.06 : 1.1,
                    separation: role === "internal" ? 0.02 : 0.036,
                    offset: role === "secondary" ? [index % 2 ? 0.35 : -0.35, -0.02, 0.045] : [0, 0, 0],
                    thickness: 0.009,
                };
            }
            draft.layers.push(layer);
        });
    }

    function removeLayer(id: string) {
        const target = design.layers.find((layer) => layer.id === id);
        if (!target || target.role === "outer") return;
        const remaining = design.layers.filter((layer) => layer.id !== id);
        commit((draft) => {
            draft.layers = draft.layers.filter((layer) => layer.id !== id);
        });
        if (selectedPhysicsLayerId === id) setSelectedPhysicsLayerId(remaining[0]?.id ?? "outer");
    }

    function setLayerPhysics(layerId: string, patch: Record<string, number> | null) {
        commit((draft) => {
            const layer = draft.layers.find((item) => item.id === layerId);
            if (!layer) return;
            if (patch === null) {
                delete layer.physics;
                return;
            }
            layer.physics = { ...(layer.physics ?? {}), ...patch };
        });
    }

    function cancelLivePreviewBeforeReplace() {
        if (livePreview) onCancelLivePreview(livePreview.id);
    }

    function applyPreset(presetId: string) {
        if (!presetId) return;
        const next = applyCapePreset(design, presetId);
        // An explicit Load/Apply replaces the cape design. Cancel any active
        // preview first, then record the new design as the next undo step.
        cancelLivePreviewBeforeReplace();
        onUpdate(capePatch(next));
    }

    function applyCapeDesign(next: CapeDesignConfig) {
        cancelLivePreviewBeforeReplace();
        onUpdate(capePatch(next));
    }

    function startLivePreview(label: string, next: CapeDesignConfig) {
        onStartLivePreview(label, capePatch(next));
        setDialog(null);
    }

    function keepLivePreview() {
        if (livePreview) onKeepLivePreview(livePreview.id);
    }

    function cancelLivePreview() {
        if (livePreview) onCancelLivePreview(livePreview.id);
    }

    function persistLibrary(next: NamedCapePreset[], notice: string, errors: string[] = []): boolean {
        const result = saveCapePresetLibrary(next);
        if (!result.ok) {
            setLibraryErrors([result.error ?? "Unable to save the preset library."]);
            return false;
        }
        setLibraryPresets(next);
        setLibraryErrors(errors);
        setLibraryNotice(notice);
        return true;
    }

    function downloadJson(filename: string, text: string) {
        const blob = new Blob([text], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
    }

    async function copyJson(text: string) {
        try {
            await navigator.clipboard.writeText(text);
            setExportNotice("Copied JSON to the clipboard.");
        } catch {
            setExportNotice("Clipboard access is unavailable. Select the JSON text and copy it manually, or use Download JSON.");
        }
    }

    function openExportConfig() {
        setExportKind("config");
        setExportText(serializeCapeConfig(design));
        setExportNotice("");
        setDialog({ kind: "export" });
    }

    function openExportPresets() {
        setExportKind("presets");
        setExportText(serializeCapePresetLibrary(libraryPresets));
        setExportNotice("");
        setDialog({ kind: "export" });
    }

    function validateImportText() {
        const result = parseCapeConfigJson(importText);
        if (!result.ok) {
            setImportErrors(result.errors);
            return;
        }
        setImportErrors([]);
        setDialog({ kind: "configPreview", design: result.design, warnings: result.warnings });
    }

    function saveCurrentAsPreset() {
        const name = newPresetName.trim();
        if (!name) {
            setLibraryErrors(["Enter a preset name before saving."]);
            return;
        }
        if (name.length > 80) {
            setLibraryErrors(["Preset names must be 80 characters or fewer."]);
            return;
        }
        if (libraryPresets.some((preset) => preset.name.trim().toLowerCase() === name.toLowerCase())) {
            setLibraryErrors([`A preset named "${name}" already exists. Rename that preset or choose another name; existing presets are never overwritten silently.`]);
            return;
        }
        const now = new Date().toISOString();
        const preset: NamedCapePreset = { id: makePresetId(libraryPresets), name, source: "user", design: normalizeCapeDesign({ capeDesign: clone(design) }), createdAt: now, updatedAt: now };
        if (persistLibrary([...libraryPresets, preset], `Saved preset "${name}" in this browser. Character records are unchanged until Save all changes.`)) {
            setNewPresetName("");
        }
    }

    function duplicatePreset(preset: NamedCapePreset) {
        const name = uniquePresetName(`${preset.name} copy`, libraryPresets);
        const now = new Date().toISOString();
        const copy: NamedCapePreset = { id: makePresetId(libraryPresets), name, description: preset.description, source: "user", design: normalizeCapeDesign({ capeDesign: clone(preset.design) }), createdAt: now, updatedAt: now };
        persistLibrary([...libraryPresets, copy], `Duplicated "${preset.name}" as "${name}".`);
    }

    function startRenamePreset(preset: NamedCapePreset) {
        setRenamingPresetId(preset.id);
        setRenamePresetValue(preset.name);
        setDeletingPresetId("");
        setLibraryErrors([]);
    }

    function confirmRenamePreset(preset: NamedCapePreset) {
        const name = renamePresetValue.trim();
        if (!name) { setLibraryErrors(["Preset name cannot be empty."]); return; }
        if (name.length > 80) { setLibraryErrors(["Preset names must be 80 characters or fewer."]); return; }
        if (libraryPresets.some((item) => item.id !== preset.id && item.name.trim().toLowerCase() === name.toLowerCase())) {
            setLibraryErrors([`Another preset is already named "${name}". Presets are not overwritten silently.`]);
            return;
        }
        const next = libraryPresets.map((item) => item.id === preset.id ? { ...item, name, source: "user" as const, updatedAt: new Date().toISOString() } : item);
        if (persistLibrary(next, `Renamed preset to "${name}".`)) {
            setRenamingPresetId("");
            setRenamePresetValue("");
        }
    }

    function confirmDeletePreset(preset: NamedCapePreset) {
        const next = libraryPresets.filter((item) => item.id !== preset.id);
        if (persistLibrary(next, `Deleted preset "${preset.name}" from this browser. Starter presets can be restored.`)) {
            setDeletingPresetId("");
        }
    }

    function restoreStarters() {
        const next = restoreMissingStarterPresets(libraryPresets);
        const added = next.length - libraryPresets.length;
        if (!added) { setLibraryNotice("All starter presets are already in the library."); setLibraryErrors([]); return; }
        persistLibrary(next, `Restored ${added} missing starter preset${added === 1 ? "" : "s"}. Existing presets were not changed.`);
    }

    function validatePresetImport() {
        const result = parseCapePresetsJson(presetImportText);
        if (!result.ok) {
            setPresetImportErrors(result.errors);
            setPresetImportWarnings([]);
            setPresetImportPreview(null);
            return;
        }
        setPresetImportErrors([]);
        setPresetImportWarnings(result.warnings);
        setPresetImportPreview(result.presets);
    }

    function confirmPresetImport() {
        if (!presetImportPreview?.length) return;
        const existing = [...libraryPresets];
        const now = new Date().toISOString();
        const imported = presetImportPreview.map((item) => {
            const name = uniquePresetName(item.name, existing);
            const preset: NamedCapePreset = { id: makePresetId(existing), name, description: item.description, source: "user", design: item.design, createdAt: now, updatedAt: now };
            existing.push(preset);
            return preset;
        });
        const renamed = imported.filter((preset, index) => preset.name !== presetImportPreview[index].name);
        const note = renamed.length ? ` Imported copies ${renamed.map((preset) => `"${preset.name}"`).join(", ")} had name collisions; existing presets were kept.` : "";
        if (persistLibrary(existing, `Imported ${imported.length} preset${imported.length === 1 ? "" : "s"} into this browser's library.${note}`)) {
            setPresetImportPreview(null);
            setPresetImportText("");
            setPresetImportErrors([]);
            setPresetImportWarnings([]);
            setDialog({ kind: "library" });
        }
    }

    function closeDialog() {
        setDialog(null);
        setExportNotice("");
    }

    function updateDecoration(index: number, patch: Partial<CapeDecorationConfig>) {
        commit((draft) => {
            const target = draft.decorations[index];
            if (target) Object.assign(target, patch);
        });
    }

    function addDecoration(type: CapeDecorationType) {
        let id = `${type}-${Date.now().toString(36)}`;
        commit((draft) => {
            let index = draft.decorations.length + 1;
            while (draft.decorations.some((item) => item.id === id)) index += 1;
            const nodeName = type === "spike" ? "shoulder.L" : type === "chain" ? "chest" : "chest";
            draft.decorations.push({
                id,
                name: `${type.replaceAll("_", " ")} ${draft.decorations.length + 1}`,
                type,
                visible: true,
                nodeName,
                offset: type === "spike" ? [0, 0.05, 0] : type === "chain" ? [0, 0.12, 0.16] : [0, 0.2, 0.14],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                color: type === "strap" ? "#2b1a15" : "#c9a348",
                metallic: type === "strap" ? 0.1 : 0.85,
                roughness: type === "strap" ? 0.7 : 0.32,
                size: type === "spike" ? 0.11 : type === "chain" ? 0.026 : 0.075,
                count: type === "spike" ? 3 : type === "chain" ? 5 : 1,
                spread: type === "spike" ? 0.14 : type === "chain" ? 0.36 : 0.2,
            });
        });
    }

    function removeDecoration(index: number) {
        commit((draft) => {
            draft.decorations = draft.decorations.filter((_, decorationIndex) => decorationIndex !== index);
        });
    }

    const outerLayer = design.layers.find((layer) => layer.role === "outer") ?? design.layers[0];
    const liningLayer = design.layers.find((layer) => layer.role === "lining");
    const borderLayer = design.border;
    const partPosition = vectorValue(part.position, [0, 0, 0]);
    const partRotation = vectorValue(part.rotation, [0, 0, 0]);
    const partScale = vectorValue(part.scale, [1, 1, 1]);
    const layerOptions = design.layers.map((layer) => ({ value: layer.id, label: `${layer.name} (${layer.role})` }));
    const rigNameOptions = rigNames.length ? rigNames : rigNodes.map((node) => node.name);

    return <div className="space-y-2" data-testid="cape-editor">
        <div className="space-y-1.5 rounded-md border border-sky-400/25 bg-sky-500/10 px-2 py-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div>
                    <p className="text-[11px] font-semibold text-sky-100">Advanced cape authoring</p>
                    <p className="text-[9px] text-slate-300">{design.layers.length} layer{design.layers.length === 1 ? "" : "s"} · {design.attachments.length} attachment{design.attachments.length === 1 ? "" : "s"} · {design.decorations.length} rigid decoration{design.decorations.length === 1 ? "" : "s"}</p>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
                <button type="button" data-testid="open-cape-presets" onClick={() => { setLibraryErrors([]); setDialog({ kind: "library" }); }} className="rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[9px] text-sky-100 hover:bg-sky-500/25" title="Preview, load, save, rename, duplicate, delete or import/export named cape presets (stored in this browser)">Preset library ({libraryPresets.length})</button>
                <button type="button" data-testid="open-cape-import" onClick={() => { setImportErrors([]); setDialog({ kind: "import" }); }} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10" title="Validate and preview a cape configuration from JSON before applying it">Import JSON</button>
                <button type="button" data-testid="open-cape-export" onClick={openExportConfig} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10" title="Export only the current cape configuration as JSON">Export JSON</button>
                {confirmWholeReset ? <span className="flex items-center gap-1">
                    <button type="button" data-testid="confirm-reset-entire-cape" onClick={() => { setConfirmWholeReset(false); applyCapeDesign(createDefaultCapeDesign()); }} className="rounded border border-amber-300/50 bg-amber-500/20 px-1.5 py-0.5 text-[9px] text-amber-100 hover:bg-amber-500/30">Confirm reset all</button>
                    <button type="button" data-testid="cancel-reset-entire-cape" onClick={() => setConfirmWholeReset(false)} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Cancel</button>
                </span> : <button type="button" data-testid="reset-entire-cape" onClick={() => setConfirmWholeReset(true)} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10" title="Reset every cape setting to the default two-layer cape (asks for confirmation)">Reset entire cape</button>}
            </div>
            <p className="text-[9px] leading-tight text-slate-400"><span className="text-sky-200">Outer fabric</span> is the visible outside surface; <span className="text-rose-200">inner lining</span> is the inside layer with its own color/material; <span className="text-amber-200">border</span> trims the silhouette edges; <span className="text-emerald-200">attachment points</span> pin the top edge to rig bones; <span className="text-violet-200">decorations</span> are rigid props attached to bones (not cloth).</p>
        </div>
        {livePreview && <div className="space-y-1 rounded-md border border-amber-300/40 bg-amber-500/10 p-2 text-[10px] text-amber-100" data-testid="cape-live-preview-banner" role="status">
            <p><b>Previewing “{livePreview.label}” in the 3D viewport.</b> This is reversible and is not saved to the character until Save all changes.</p>
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="keep-cape-preview" onClick={keepLivePreview} className="rounded border border-emerald-300/50 bg-emerald-500/20 px-1.5 py-0.5 text-[9px] text-emerald-100 hover:bg-emerald-500/30">Keep in draft</button>
                <button type="button" data-testid="cancel-cape-preview" onClick={cancelLivePreview} className="rounded border border-white/20 px-1.5 py-0.5 text-[9px] text-slate-200 hover:bg-white/10">Cancel preview</button>
            </div>
        </div>}

        <EditorSection id="overall" title="1. Overall Cape" subtitle="Presets, silhouette and primary proportions" open={openSections.overall} onToggle={() => toggleSection("overall")} onReset={() => commit((draft) => { draft.shape = { ...DEFAULT_CAPE_SHAPE }; })}>
            <div className="space-y-1">
                <p className="text-[10px] text-slate-300">Quick structural presets are starting points; every component stays editable. Named character presets and JSON import/export are in the toolbar above.</p>
                <div className="grid grid-cols-2 gap-1">
                    {presets.map((preset) => <button key={preset.id} type="button" title={preset.description} onClick={() => applyPreset(preset.id)} className="rounded border border-white/15 bg-white/5 px-1.5 py-1 text-left text-[9px] text-slate-200 hover:border-sky-400/60 hover:bg-sky-500/15" data-testid={`cape-preset-${preset.id}`}>{preset.label}</button>)}
                </div>
            </div>
            <SelectField label="Silhouette" value={design.shape.silhouette} options={SILHOUETTES.map((item) => ({ value: item.id, label: item.label }))} onChange={(value) => commit((draft) => {
                draft.shape.silhouette = value as CapeSilhouetteId;
                if (value === "split" && draft.shape.splitCount === 0) draft.shape.splitCount = 1;
                if (value === "pointed" && draft.shape.points === 0) { draft.shape.points = 1; draft.shape.pointDepth = 0.4; }
                if (value === "double_pointed") { draft.shape.points = 2; draft.shape.pointDepth = 0.34; draft.shape.scallopCount = 0; }
                if (value === "multi_pointed") { draft.shape.points = 4; draft.shape.pointDepth = 0.3; draft.shape.scallopCount = 0; }
                if (value === "scalloped" && draft.shape.scallopCount === 0) { draft.shape.scallopCount = 5; draft.shape.scallopDepth = 0.24; }
                if (value === "torn") { draft.shape.tornEdges = true; }
                if (value === "bat") { draft.shape.points = 5; draft.shape.scallopCount = 4; draft.shape.pointDepth = 0.34; draft.shape.scallopDepth = 0.22; }
                if (value === "layered" && draft.layers.length === 1) {
                    const layer = { ...clone(DEFAULT_OUTER_LAYER), id: "inner-panel", name: "Internal long panel", role: "internal" as const, color: "#3a0b12", widthScale: 0.76, lengthScale: 1.12, separation: 0.025, offset: [0, 0, 0.04] as [number, number, number], thickness: 0.01 };
                    draft.layers.push(layer);
                }
            })} />
            <div className="grid grid-cols-2 gap-2">
                <RangeField label="Top width" value={design.shape.topWidth} min={0.35} max={2.8} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.topWidth = value; })} />
                <RangeField label="Bottom width" value={design.shape.bottomWidth} min={0.4} max={3.4} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.bottomWidth = value; })} />
                <RangeField label="Length" value={design.shape.length} min={0.35} max={2.8} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.length = value; })} />
                <RangeField label="Folds" value={design.shape.foldIntensity} min={0} max={3} step={0.05} onChange={(value) => commit((draft) => { draft.shape.foldIntensity = value; })} />
                <RangeField label="Drape curvature" value={design.shape.curvature} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shape.curvature = value; })} />
                <RangeField label="Shoulder coverage" value={design.shoulders.coverage} min={0} max={1.25} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.coverage = value; })} />
            </div>
        </EditorSection>

        <EditorSection id="shoulders" title="2. Shoulder and Neck" subtitle="Mantles, yokes, layered shoulders, collar, clasps, straps" open={openSections.shoulders} onToggle={() => toggleSection("shoulders")} onReset={() => commit((draft) => { draft.shoulders = clone(DEFAULT_CAPE_SHOULDERS); })}>
            <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={design.shoulders.enabled} onChange={(event) => commit((draft) => { draft.shoulders.enabled = event.target.checked; })} />Enable shoulder construction</label>
            <SelectField label="Shoulder style" value={design.shoulders.style} options={SHOULDER_STYLES.map((style) => ({ value: style, label: style === "none" ? "None" : style.replaceAll("_", " ") }))} onChange={(value) => commit((draft) => { draft.shoulders.style = value as typeof draft.shoulders.style; })} />
            <div className="grid grid-cols-2 gap-2">
                <RangeField label="Coverage" value={design.shoulders.coverage} min={0} max={1.25} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.coverage = value; })} />
                <RangeField label="Width extension" value={design.shoulders.widthExtension} min={0} max={1.2} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.widthExtension = value; })} />
                <RangeField label="Shoulder rise" value={design.shoulders.rise} min={0} max={0.8} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.rise = value; })} />
                <RangeField label="Thickness" value={design.shoulders.thickness} min={0.004} max={0.12} step={0.002} onChange={(value) => commit((draft) => { draft.shoulders.thickness = value; })} />
                <RangeField label="Roughness" value={design.shoulders.roughness} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.roughness = value; })} />
                <RangeField label="Metallic" value={design.shoulders.metallic} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.metallic = value; })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
                <ColorField label="Shoulder color" value={design.shoulders.color} onChange={(value) => commit((draft) => { draft.shoulders.color = value; })} />
                <ColorField label="Shoulder accent / lining color" value={design.shoulders.secondaryColor} onChange={(value) => commit((draft) => { draft.shoulders.secondaryColor = value; })} />
            </div>
            <SelectField label="Shoulder fabric texture" value={design.shoulders.textureId} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => commit((draft) => { draft.shoulders.textureId = value; })} />
            {(["left", "right"] as const).map((side) => {
                const sideConfig = design.shoulders[side];
                return <div key={side} className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                    <label className="flex items-center gap-2 text-[10px] font-medium capitalize"><input type="checkbox" checked={sideConfig.enabled} onChange={(event) => commit((draft) => { draft.shoulders[side].enabled = event.target.checked; })} />{side} shoulder component</label>
                    <VectorField label={`${side} offset`} value={sideConfig.offset} onChange={(value) => commit((draft) => { draft.shoulders[side].offset = value; })} />
                    <VectorField label={`${side} rotation`} value={sideConfig.rotation} suffix="°" step={1} min={-360} max={360} onChange={(value) => commit((draft) => { draft.shoulders[side].rotation = value; })} />
                    <VectorField label={`${side} scale`} value={sideConfig.scale} step={0.02} min={0.15} max={3} onChange={(value) => commit((draft) => { draft.shoulders[side].scale = value; })} />
                </div>;
            })}
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <label className="flex items-center gap-2 text-[10px] font-medium"><input type="checkbox" checked={design.shoulders.collar.enabled} onChange={(event) => commit((draft) => { draft.shoulders.collar.enabled = event.target.checked; })} />Neck collar structure</label>
                <div className="grid grid-cols-2 gap-2">
                    <RangeField label="Collar height" value={design.shoulders.collar.height} min={0.03} max={0.4} step={0.005} onChange={(value) => commit((draft) => { draft.shoulders.collar.height = value; })} />
                    <RangeField label="Collar thickness" value={design.shoulders.collar.thickness} min={0.005} max={0.12} step={0.002} onChange={(value) => commit((draft) => { draft.shoulders.collar.thickness = value; })} />
                    <RangeField label="Collar roughness" value={design.shoulders.collar.roughness} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.collar.roughness = value; })} />
                    <RangeField label="Collar metallic" value={design.shoulders.collar.metallic} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.collar.metallic = value; })} />
                </div>
                <ColorField label="Collar color" value={design.shoulders.collar.color} onChange={(value) => commit((draft) => { draft.shoulders.collar.color = value; })} />
            </div>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <label className="flex items-center gap-2 text-[10px] font-medium"><input type="checkbox" checked={design.shoulders.clasps.enabled} onChange={(event) => commit((draft) => { draft.shoulders.clasps.enabled = event.target.checked; })} />Clasps / brooches</label>
                <div className="grid grid-cols-2 gap-2">
                    <RangeField label="Clasp count" value={design.shoulders.clasps.count} min={1} max={6} step={1} onChange={(value) => commit((draft) => { draft.shoulders.clasps.count = Math.round(value); })} />
                    <RangeField label="Clasp size" value={design.shoulders.clasps.size} min={0.015} max={0.16} step={0.002} onChange={(value) => commit((draft) => { draft.shoulders.clasps.size = value; })} />
                    <RangeField label="Clasp spread" value={design.shoulders.clasps.spread} min={0.05} max={0.8} step={0.01} onChange={(value) => commit((draft) => { draft.shoulders.clasps.spread = value; })} />
                    <RangeField label="Clasp metallic" value={design.shoulders.clasps.metallic} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.clasps.metallic = value; })} />
                </div>
                <ColorField label="Clasp color" value={design.shoulders.clasps.color} onChange={(value) => commit((draft) => { draft.shoulders.clasps.color = value; })} />
            </div>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <label className="flex items-center gap-2 text-[10px] font-medium"><input type="checkbox" checked={design.shoulders.straps.enabled} onChange={(event) => commit((draft) => { draft.shoulders.straps.enabled = event.target.checked; })} />Attachment straps / harness</label>
                <div className="grid grid-cols-2 gap-2">
                    <RangeField label="Strap width" value={design.shoulders.straps.width} min={0.008} max={0.12} step={0.002} onChange={(value) => commit((draft) => { draft.shoulders.straps.width = value; })} />
                    <RangeField label="Strap metallic" value={design.shoulders.straps.metallic} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shoulders.straps.metallic = value; })} />
                </div>
                <ColorField label="Strap color" value={design.shoulders.straps.color} onChange={(value) => commit((draft) => { draft.shoulders.straps.color = value; })} />
            </div>
        </EditorSection>

        <EditorSection id="layers" title="3. Fabric Layers" subtitle="Outer fabric, independent inner lining, internal panels, secondary layers" open={openSections.layers} onToggle={() => toggleSection("layers")} onReset={() => commit((draft) => { draft.layers = [clone(DEFAULT_OUTER_LAYER), clone(DEFAULT_LINING_LAYER)]; })}>
            <p className="text-[9px] leading-tight text-slate-400">Each layer is a separate simulated cloth surface. <span className="text-sky-200">Outer</span> is the outside fabric; <span className="text-rose-200">lining</span> is the inside face; <span className="text-slate-200">internal / secondary</span> layers add overlapping panels or tails. Each has its own color, texture, thickness and offset.</p>
            <div className="grid grid-cols-2 gap-2 rounded border border-white/10 bg-white/5 p-2">
                <ColorField label="Outer color" value={outerLayer?.color ?? "#17181c"} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { color: value }); }} />
                <ColorField label="Inner lining color (independent)" value={liningLayer?.color ?? "#6e1018"} onChange={(value) => { if (liningLayer) updateLayer(liningLayer.id, { color: value }); }} />
            </div>
            <div className="flex flex-wrap gap-1">
                {!liningLayer && <button type="button" onClick={() => addLayer("lining")} className="rounded border border-sky-400/40 px-1.5 py-0.5 text-[9px] text-sky-200 hover:bg-sky-500/20">+ Add inner lining</button>}
                <button type="button" onClick={() => addLayer("internal")} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">+ Internal panel</button>
                <button type="button" onClick={() => addLayer("secondary")} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">+ Secondary layer</button>
            </div>
            {design.layers.map((layer, index) => <details key={layer.id} className="rounded border border-white/10 bg-white/5 p-2" open={index < 2 ? undefined : false} data-testid={`cape-layer-${layer.id}`}>
                <summary className="flex cursor-pointer items-center justify-between gap-2 text-[10px] font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-sm border border-white/30" style={{ backgroundColor: layer.color }} />{layer.name} <span className="text-slate-500">· {layer.role}</span></span>
                    <span className="text-slate-500">{layer.visible ? "visible" : "hidden"}</span>
                </summary>
                <div className="mt-2 space-y-2">
                    <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={layer.visible} onChange={(event) => updateLayer(layer.id, { visible: event.target.checked })} />Visible</label>
                    <label className="block space-y-0.5 text-[10px]"><span>Layer name</span><input className={fieldClass} value={layer.name} onChange={(event) => updateLayer(layer.id, { name: event.target.value })} /></label>
                    <div className="grid grid-cols-2 gap-2">
                        <ColorField label="Layer color" value={layer.color} onChange={(value) => updateLayer(layer.id, { color: value })} />
                        <SelectField label="Texture" value={layer.textureId} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => updateLayer(layer.id, { textureId: value })} />
                        <RangeField label="Thickness" value={layer.thickness} min={0.001} max={0.12} step={0.001} onChange={(value) => updateLayer(layer.id, { thickness: value })} />
                        <RangeField label="Separation from body" value={layer.separation} min={0} max={0.2} step={0.002} hint="Positive values move this layer closer to the body (+Z); outer layer sits furthest back." onChange={(value) => updateLayer(layer.id, { separation: value })} />
                        <RangeField label="Width scale" value={layer.widthScale} min={0.3} max={1.35} step={0.01} onChange={(value) => updateLayer(layer.id, { widthScale: value })} />
                        <RangeField label="Length scale" value={layer.lengthScale} min={0.25} max={1.35} step={0.01} onChange={(value) => updateLayer(layer.id, { lengthScale: value })} />
                    </div>
                    <VectorField label="Layer offset" value={layer.offset} onChange={(value) => updateLayer(layer.id, { offset: value })} />
                    <div>
                        <p className="text-[9px] text-slate-400">Attachments used by this layer (none selected = all attachments)</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                            {design.attachments.map((attachment) => {
                                const active = layer.attachmentIds?.includes(attachment.id) ?? false;
                                return <button key={attachment.id} type="button" onClick={() => {
                                    const current = new Set(layer.attachmentIds ?? []);
                                    if (active) current.delete(attachment.id); else current.add(attachment.id);
                                    updateLayer(layer.id, { ...(current.size ? { attachmentIds: [...current] } : { attachmentIds: undefined }) });
                                }} className={"rounded border px-1.5 py-0.5 text-[9px] " + (active ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-white/15 text-slate-400 hover:bg-white/10")}>{attachment.label ?? attachment.role}</button>;
                            })}
                        </div>
                    </div>
                    {layer.role !== "outer" && <button type="button" onClick={() => removeLayer(layer.id)} className="text-[9px] text-rose-300 hover:text-rose-200">Remove layer</button>}
                </div>
            </details>)}
        </EditorSection>

        <EditorSection id="shape" title="4. Shape and Panels" subtitle="Lengths, split cape, pointed/torn/scalloped hems, panels, asymmetry, tails" open={openSections.shape} onToggle={() => toggleSection("shape")} onReset={() => commit((draft) => { draft.shape = { ...DEFAULT_CAPE_SHAPE }; })}>
            <SelectField label="Silhouette" value={design.shape.silhouette} options={SILHOUETTES.map((item) => ({ value: item.id, label: item.label }))} onChange={(value) => commit((draft) => { draft.shape.silhouette = value as CapeSilhouetteId; })} />
            <div className="grid grid-cols-2 gap-2">
                <RangeField label="Top width" value={design.shape.topWidth} min={0.35} max={2.8} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.topWidth = value; })} />
                <RangeField label="Bottom width" value={design.shape.bottomWidth} min={0.4} max={3.4} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.bottomWidth = value; })} />
                <RangeField label="Length" value={design.shape.length} min={0.35} max={2.8} step={0.02} suffix="×" onChange={(value) => commit((draft) => { draft.shape.length = value; })} />
                <RangeField label="Flare" value={design.shape.flare} min={0.3} max={2.5} step={0.02} onChange={(value) => commit((draft) => { draft.shape.flare = value; })} />
                <RangeField label="Rear length" value={design.shape.rearLength} min={0.35} max={2.8} step={0.02} hint="Length of the center/rear columns of the cape." onChange={(value) => commit((draft) => { draft.shape.rearLength = value; })} />
                <RangeField label="Front / side length" value={design.shape.frontLength} min={0.35} max={2.8} step={0.02} hint="Length of the outer side columns (wraps toward the front)." onChange={(value) => commit((draft) => { draft.shape.frontLength = value; })} />
                <RangeField label="Folds" value={design.shape.foldIntensity} min={0} max={3} step={0.05} onChange={(value) => commit((draft) => { draft.shape.foldIntensity = value; })} />
                <RangeField label="Drape curvature" value={design.shape.curvature} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shape.curvature = value; })} />
                <RangeField label="Side extension" value={design.shape.sideExtension} min={0} max={1.2} step={0.02} onChange={(value) => commit((draft) => { draft.shape.sideExtension = value; })} />
                <RangeField label="Asymmetry" value={design.shape.asymmetry} min={-1} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shape.asymmetry = value; })} />
                <RangeField label="Panels / seams" value={design.shape.panels} min={1} max={8} step={1} onChange={(value) => commit((draft) => { draft.shape.panels = Math.round(value); })} />
                <RangeField label="Split count" value={design.shape.splitCount} min={0} max={6} step={1} onChange={(value) => commit((draft) => { draft.shape.splitCount = Math.round(value); })} />
                <RangeField label="Split depth" value={design.shape.splitDepth} min={0} max={0.9} step={0.02} onChange={(value) => commit((draft) => { draft.shape.splitDepth = value; })} />
                <RangeField label="Split start height" value={design.shape.splitStart} min={0} max={0.95} step={0.02} onChange={(value) => commit((draft) => { draft.shape.splitStart = value; })} />
                <RangeField label="Hem points" value={design.shape.points} min={0} max={8} step={1} onChange={(value) => commit((draft) => { draft.shape.points = Math.round(value); })} />
                <RangeField label="Point depth" value={design.shape.pointDepth} min={0} max={0.8} step={0.02} onChange={(value) => commit((draft) => { draft.shape.pointDepth = value; })} />
                <RangeField label="Scallop count" value={design.shape.scallopCount} min={0} max={14} step={1} onChange={(value) => commit((draft) => { draft.shape.scallopCount = Math.round(value); })} />
                <RangeField label="Scallop depth" value={design.shape.scallopDepth} min={0} max={0.7} step={0.02} onChange={(value) => commit((draft) => { draft.shape.scallopDepth = value; })} />
                <RangeField label="Layered tails" value={design.shape.layeredTails} min={0} max={5} step={1} hint="Adds up to two automatic layered tail panels at the sides." onChange={(value) => commit((draft) => { draft.shape.layeredTails = Math.round(value); })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={design.shape.separateSides} onChange={(event) => commit((draft) => { draft.shape.separateSides = event.target.checked; })} />Separate left/right sides</label>
                <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={design.shape.tornEdges} onChange={(event) => commit((draft) => { draft.shape.tornEdges = event.target.checked; })} />Torn / damaged edges</label>
            </div>
            {design.shape.tornEdges && <RangeField label="Torn / damage amount" value={design.shape.tornAmount} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.shape.tornAmount = value; })} />}
        </EditorSection>

        <EditorSection id="decorations" title="5. Borders and Decorations" subtitle="Trim follows the silhouette; rigid clasps, chains, spikes, straps" open={openSections.decorations} onToggle={() => toggleSection("decorations")} onReset={() => commit((draft) => { draft.border = { ...DEFAULT_CAPE_BORDER }; draft.decorations = []; })}>
            <label className="flex items-center gap-2 text-[10px] font-medium"><input type="checkbox" checked={design.border.enabled} onChange={(event) => commit((draft) => { draft.border.enabled = event.target.checked; })} />Enable border / trim around silhouette</label>
            <div className="grid grid-cols-2 gap-2">
                <ColorField label="Border color" value={design.border.color} onChange={(value) => commit((draft) => { draft.border.color = value; })} />
                <ColorField label="Border accent color" value={design.border.secondaryColor} onChange={(value) => commit((draft) => { draft.border.secondaryColor = value; })} />
                <RangeField label="Border width" value={design.border.width} min={0} max={0.28} step={0.005} onChange={(value) => commit((draft) => { draft.border.width = value; })} />
                <RangeField label="Border thickness" value={design.border.thickness} min={0.001} max={0.08} step={0.001} onChange={(value) => commit((draft) => { draft.border.thickness = value; })} />
                <SelectField label="Border pattern" value={design.border.pattern} options={BORDER_PATTERNS.map((pattern) => ({ value: pattern, label: pattern.replaceAll("_", " ") }))} onChange={(value) => commit((draft) => { draft.border.pattern = value as typeof draft.border.pattern; })} />
                <SelectField label="Border edges" value={design.border.edgeSides} options={[{ value: "all", label: "All edges" }, { value: "sides", label: "Side edges only" }, { value: "hem", label: "Bottom hem only" }]} onChange={(value) => commit((draft) => { draft.border.edgeSides = value as typeof draft.border.edgeSides; })} />
                <RangeField label="Border roughness" value={design.border.roughness} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.border.roughness = value; })} />
                <RangeField label="Border metallic" value={design.border.metallic} min={0} max={1} step={0.02} onChange={(value) => commit((draft) => { draft.border.metallic = value; })} />
            </div>
            <SelectField label="Border material texture" value={design.border.textureId} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => commit((draft) => { draft.border.textureId = value; })} />
            <div className="border-t border-white/10 pt-2">
                <p className="text-[10px] font-semibold text-slate-200">Rigid decorations</p>
                <p className="mb-1 text-[9px] text-slate-400">Decorations attach rigidly to bones or the cape root — they do not deform like cloth. Chains, spikes and clasps stay crisp.</p>
                <div className="mb-1.5 flex flex-wrap gap-1">
                    {DECORATION_TYPES.map((type) => <button key={type} type="button" onClick={() => addDecoration(type)} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">+ {type.replaceAll("_", " ")}</button>)}
                </div>
                {!design.decorations.length && <p className="rounded bg-white/5 p-1.5 text-[9px] text-slate-400">No rigid decorations yet. Add clasps, brooches, chains, spikes, straps, or ornaments.</p>}
                {design.decorations.map((decoration, index) => <details key={decoration.id} className="mb-1 rounded border border-white/10 bg-white/5 p-2" data-testid={`cape-decoration-${index}`}>
                    <summary className="flex cursor-pointer items-center justify-between gap-2 text-[10px] font-medium"><span>{decoration.name} <span className="text-slate-500">· {decoration.type}</span></span><span className="text-slate-500">{decoration.visible ? "visible" : "hidden"}</span></summary>
                    <div className="mt-2 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                            <label className="block space-y-0.5 text-[10px]"><span>Name</span><input className={fieldClass} value={decoration.name} onChange={(event) => updateDecoration(index, { name: event.target.value })} /></label>
                            <SelectField label="Type" value={decoration.type} options={DECORATION_TYPES.map((type) => ({ value: type, label: type.replaceAll("_", " ") }))} onChange={(value) => updateDecoration(index, { type: value as CapeDecorationType })} />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <SelectField label="Attach to node" value={decoration.nodeName ?? ""} options={[{ value: "", label: "Cape chest / root (default)" }, ...rigNameOptions.map((name) => ({ value: name, label: name }))]} onChange={(value) => updateDecoration(index, { ...(value ? { nodeName: value } : { nodeName: undefined }) })} />
                            <label className="flex items-end gap-2 pb-1 text-[10px]"><input type="checkbox" checked={decoration.visible} onChange={(event) => updateDecoration(index, { visible: event.target.checked })} />Visible</label>
                        </div>
                        <VectorField label="Offset" value={decoration.offset} onChange={(value) => updateDecoration(index, { offset: value })} />
                        <VectorField label="Rotation" value={decoration.rotation} suffix="°" step={1} min={-360} max={360} onChange={(value) => updateDecoration(index, { rotation: value })} />
                        <VectorField label="Scale" value={decoration.scale} step={0.05} min={0.1} max={4} onChange={(value) => updateDecoration(index, { scale: value })} />
                        <div className="grid grid-cols-2 gap-2">
                            <ColorField label="Color" value={decoration.color} onChange={(value) => updateDecoration(index, { color: value })} />
                            <RangeField label="Metallic" value={decoration.metallic} min={0} max={1} step={0.02} onChange={(value) => updateDecoration(index, { metallic: value })} />
                            <RangeField label="Roughness" value={decoration.roughness} min={0} max={1} step={0.02} onChange={(value) => updateDecoration(index, { roughness: value })} />
                            <RangeField label="Size" value={decoration.size} min={0.01} max={0.5} step={0.005} onChange={(value) => updateDecoration(index, { size: value })} />
                            <RangeField label="Count" value={decoration.count} min={1} max={8} step={1} onChange={(value) => updateDecoration(index, { count: Math.round(value) })} />
                            <RangeField label="Spread" value={decoration.spread} min={0} max={1.5} step={0.02} onChange={(value) => updateDecoration(index, { spread: value })} />
                        </div>
                        <button type="button" onClick={() => removeDecoration(index)} className="text-[9px] text-rose-300 hover:text-rose-200">Remove decoration</button>
                    </div>
                </details>)}
            </div>
        </EditorSection>

        <EditorSection id="attachments" title="6. Attachments and Rigging" subtitle="Searchable rig hierarchy, multiple attachment points, local/world transforms, placement, motion preview" open={openSections.attachments} onToggle={() => toggleSection("attachments")} onReset={() => commit((draft) => { draft.attachments = defaultCapeAttachments(); })}>
            <p className="text-[9px] leading-tight text-slate-400"><b className="text-emerald-200">Rig hierarchy attachments</b> pin selected points along the cape's top edge to bones (or automatic role fallbacks), so the cape follows the skeleton. <b className="text-emerald-200">Direct Surface Placement</b> moves the whole cape part onto a picked body surface and records its parent + transform. Rig point edits keep surface placement; the transform buttons below move the entire cape.</p>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Cape component transform (gizmos)</p>
                <p className="text-[9px] text-slate-400">Parent: {part.placement?.mode === "surface" ? `Surface → ${part.placement.parentNodeName ?? "surface"}` : `${part.placement?.parentNodeName ?? part.attachment ?? "chest"} (bone)`}. Rotation and position render relative to the parent; use the gizmo space below to move in local or world axes.</p>
                <div className="flex flex-wrap gap-1">
                    <button type="button" onClick={() => onTransformSpaceChange("local")} className={"rounded border px-2 py-0.5 text-[9px] " + (transformSpace === "local" ? "border-sky-400 bg-sky-500/25 text-sky-100" : "border-white/15 text-slate-300 hover:bg-white/10")} title="Gizmo axes follow the selected parent bone / cape axes">Local space</button>
                    <button type="button" onClick={() => onTransformSpaceChange("world")} className={"rounded border px-2 py-0.5 text-[9px] " + (transformSpace === "world" ? "border-sky-400 bg-sky-500/25 text-sky-100" : "border-white/15 text-slate-300 hover:bg-white/10")} title="Gizmo axes align to character world X/Y/Z">World space</button>
                    <button type="button" onClick={() => onUpdate({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], placement: { mode: "bone" } })} className="ml-auto rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Reset transform / parent</button>
                </div>
                <VectorField label="Part position" value={partPosition} onChange={(value) => onUpdate({ position: value })} />
                <VectorField label="Part rotation" value={partRotation} suffix="°" step={1} min={-360} max={360} onChange={(value) => onUpdate({ rotation: value })} />
                <VectorField label="Part scale" value={partScale} step={0.02} min={0.05} max={6} onChange={(value) => onUpdate({ scale: value })} />
            </div>

            <div className="space-y-1.5 rounded border border-emerald-400/30 bg-emerald-500/5 p-2">
                <p className="text-[10px] font-semibold text-emerald-200">Direct Surface Placement</p>
                <ol className="list-decimal space-y-0.5 pl-4 text-[9px] leading-tight text-slate-300">
                    <li>Activate placement mode — camera orbit is locked.</li>
                    <li>Hover over the character: a ring + normal arrow previews the hit surface.</li>
                    <li>Click the body to stage placement on the nearest rig bone.</li>
                    <li>Press Confirm placement (or Enter), then fine-tune with the gizmos. Esc cancels.</li>
                </ol>
                <div className="flex flex-wrap gap-1.5">
                    {!surfaceActive ? <button type="button" onClick={onStartSurfacePick} className="rounded border border-emerald-300/50 bg-emerald-500/20 px-2 py-1 text-[10px] text-emerald-100 hover:bg-emerald-500/30" data-testid="start-surface-placement">Start Direct Surface Placement</button> : <>
                        <button type="button" onClick={onConfirmSurface} className="rounded bg-emerald-500 px-2 py-1 text-[10px] font-semibold text-slate-950 hover:bg-emerald-400" data-testid="confirm-surface-placement">Confirm placement</button>
                        <button type="button" onClick={onCancelSurface} className="rounded border border-white/25 px-2 py-1 text-[10px] text-white hover:bg-white/10" data-testid="cancel-surface-placement">Cancel</button>
                    </>}
                    <button type="button" onClick={() => onUpdate({ placement: { mode: "bone" } })} className="rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Use bone parent</button>
                </div>
                {surfaceActive && <p className="rounded bg-black/30 p-1.5 text-[9px] text-emerald-100">Placement mode is active. Use the preview panel or Confirm/Cancel here. Hover must be over the character body; no camera movement is allowed.</p>}
                <p className="text-[9px] text-slate-400">Current attachment parent: {part.placement?.mode === "surface" ? `Surface / ${String(part.placement.parentNodeName ?? "rig node")}` : String(part.placement?.parentNodeName ?? part.attachment ?? "chest")}</p>
            </div>

            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Attachment points & rig hierarchy</p>
                <p className="text-[9px] text-slate-400">Each point pins a position along the cape's top edge to any rig node. Markers on the character show the selected point in gold.</p>
                <div className="flex flex-wrap gap-1" role="tablist" aria-label="Cape attachment points">
                    {design.attachments.map((attachment) => <button key={attachment.id} type="button" role="tab" aria-selected={selectedAttachment?.id === attachment.id} onClick={() => selectAttachment(attachment.id)} className={"rounded border px-1.5 py-0.5 text-[9px] " + (selectedAttachment?.id === attachment.id ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-white/15 text-slate-300 hover:bg-white/10")}>{attachment.label || attachment.role}</button>)}
                    <button type="button" onClick={addAttachment} className="rounded border border-dashed border-sky-400/50 px-1.5 py-0.5 text-[9px] text-sky-200 hover:bg-sky-500/15" data-testid="add-cape-attachment">+ Add attachment</button>
                </div>
                {selectedAttachment && <div className="space-y-2 rounded border border-white/10 bg-slate-950/40 p-2">
                    <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-0.5 text-[10px]"><span>Attachment label</span><input className={fieldClass} value={selectedAttachment.label ?? ""} onChange={(event) => updateAttachment({ label: event.target.value })} /></label>
                        <SelectField label="Role / default" value={selectedAttachment.role} options={[{ value: "upperBack", label: "Upper back" }, { value: "leftShoulder", label: "Left shoulder" }, { value: "rightShoulder", label: "Right shoulder" }, { value: "custom", label: "Custom" }]} onChange={(value) => updateAttachment({ role: value as CapeAttachmentPoint["role"] })} />
                    </div>
                    <RigNodePicker rigNodes={rigNodes} rigNames={rigNames} value={selectedAttachment.nodeName ?? ""} onSelect={(nodeName) => updateAttachment({ ...(nodeName ? { nodeName } : { nodeName: undefined }) })} search={rigSearch} onSearchChange={setRigSearch} ariaLabel="Search rig hierarchy for attachment node" />
                    <div className="grid grid-cols-2 gap-2">
                        <RangeField label="Along upper edge (-1 left … 1 right)" value={selectedAttachment.edgePosition ?? 0} min={-1.25} max={1.25} step={0.05} onChange={(value) => updateAttachment({ edgePosition: value })} />
                        <RangeField label="Pin influence" value={selectedAttachment.weight ?? 1} min={0.05} max={3} step={0.05} onChange={(value) => updateAttachment({ weight: value })} />
                        <SelectField label="Offset coordinate space" value={selectedAttachment.space ?? "local"} options={[{ value: "local", label: "Local — node's own axes" }, { value: "world", label: "World — character axes" }]} onChange={(value) => updateAttachment({ space: value as "local" | "world" })} />
                    </div>
                    <VectorField label="Attachment offset" value={selectedAttachment.offset ?? [0, 0, 0]} onChange={(value) => updateAttachment({ offset: value })} />
                    <VectorField label="Attachment rotation" value={selectedAttachment.rotation ?? [0, 0, 0]} suffix="°" step={1} min={-360} max={360} onChange={(value) => updateAttachment({ rotation: value })} />
                    <div className="flex flex-wrap items-center justify-between gap-1">
                        <p className="text-[9px] text-slate-500">{selectedAttachment.space === "world" ? "World offsets stay aligned to global X/Y/Z at the node's world position." : "Local offsets/rotations are applied in the selected node's own coordinate space."}</p>
                        {design.attachments.length > 1 && <button type="button" onClick={() => removeAttachment(selectedAttachment.id)} className="text-[9px] text-rose-300 hover:text-rose-200">Remove point</button>}
                    </div>
                    <p className="text-[9px] text-slate-400">Resolved node: {selectedAttachment.nodeName ? `${selectedAttachment.nodeName}${rigNameOptions.includes(selectedAttachment.nodeName) ? " ✓ present in rig" : " (not reported by this rig)"}` : `Automatic fallback for role “${selectedAttachment.role}”`}. Selected point is highlighted on the 3D character; shown as a blue marker for other points.</p>
                </div>}
            </div>

            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Animation preview</p>
                <p className="text-[9px] text-slate-400">Preview how the cape follows the loaded character. If the model has a matching clip it plays; otherwise preview motion drives the root and locomotion state so cloth physics and pins respond.</p>
                <div className="flex flex-wrap gap-1">
                    {MOTION_MODES.map((item) => <button key={item.id} type="button" title={item.hint} onClick={() => onMotionModeChange(item.id)} className={"rounded border px-2 py-0.5 text-[9px] " + (motionMode === item.id ? "border-sky-400 bg-sky-500/25 text-sky-100" : "border-white/15 text-slate-300 hover:bg-white/10")} data-testid={`motion-${item.id}`}>{item.label}</button>)}
                </div>
                <p className="text-[9px] text-slate-500">Right-drag orbits the camera; left-drag is reserved for gizmos and surface placement. Gizmo space: <span className="font-semibold text-slate-300">{transformSpace}</span>.</p>
            </div>
        </EditorSection>

        <EditorSection id="materials" title="7. Fabric Materials" subtitle="Outer, inner lining and border fabric finish" open={openSections.materials} onToggle={() => toggleSection("materials")} onReset={() => commit((draft) => {
            const outer = draft.layers.find((layer) => layer.role === "outer");
            if (outer) { outer.roughness = DEFAULT_OUTER_LAYER.roughness; outer.metallic = DEFAULT_OUTER_LAYER.metallic; outer.opacity = DEFAULT_OUTER_LAYER.opacity; outer.normalStrength = DEFAULT_OUTER_LAYER.normalStrength; outer.doubleSided = DEFAULT_OUTER_LAYER.doubleSided; outer.textureId = DEFAULT_OUTER_LAYER.textureId; outer.thickness = DEFAULT_OUTER_LAYER.thickness; outer.color = DEFAULT_OUTER_LAYER.color; }
            const lining = draft.layers.find((layer) => layer.role === "lining");
            if (lining) { lining.roughness = DEFAULT_LINING_LAYER.roughness; lining.metallic = DEFAULT_LINING_LAYER.metallic; lining.opacity = DEFAULT_LINING_LAYER.opacity; lining.normalStrength = DEFAULT_LINING_LAYER.normalStrength; lining.doubleSided = DEFAULT_LINING_LAYER.doubleSided; lining.textureId = DEFAULT_LINING_LAYER.textureId; lining.color = DEFAULT_LINING_LAYER.color; }
            draft.border = { ...draft.border, roughness: DEFAULT_CAPE_BORDER.roughness, metallic: DEFAULT_CAPE_BORDER.metallic, opacity: DEFAULT_CAPE_BORDER.opacity, textureId: DEFAULT_CAPE_BORDER.textureId, color: DEFAULT_CAPE_BORDER.color, secondaryColor: DEFAULT_CAPE_BORDER.secondaryColor };
        })}>
            <p className="text-[9px] text-slate-400">Material changes preview live in 3D; nothing is persisted to the character until Save all changes.</p>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Outer fabric</p>
                <div className="grid grid-cols-2 gap-2">
                    <ColorField label="Outer color" value={outerLayer?.color ?? "#17181c"} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { color: value }); }} />
                    <SelectField label="Outer fabric texture" value={outerLayer?.textureId ?? "fabric"} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { textureId: value }); }} />
                    <RangeField label="Outer roughness" value={outerLayer?.roughness ?? 0.9} min={0} max={1} step={0.01} hint="High roughness gives matte superhero fabric instead of plastic shine." onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { roughness: value }); }} />
                    <RangeField label="Outer metallic" value={outerLayer?.metallic ?? 0} min={0} max={1} step={0.01} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { metallic: value }); }} />
                    <RangeField label="Outer opacity" value={outerLayer?.opacity ?? 1} min={0.05} max={1} step={0.01} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { opacity: value }); }} />
                    <RangeField label="Normal / bump detail" value={outerLayer?.normalStrength ?? 0.35} min={0} max={2} step={0.02} hint="Procedural fabric normal detail; 0 is smooth." onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { normalStrength: value }); }} />
                    <RangeField label="Outer thickness" value={outerLayer?.thickness ?? 0.016} min={0.001} max={0.12} step={0.001} onChange={(value) => { if (outerLayer) updateLayer(outerLayer.id, { thickness: value }); }} />
                    <label className="flex items-end gap-2 pb-1 text-[10px]"><input type="checkbox" checked={outerLayer?.doubleSided ?? true} onChange={(event) => { if (outerLayer) updateLayer(outerLayer.id, { doubleSided: event.target.checked }); }} />Double-sided rendering</label>
                </div>
            </div>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Inner lining (independent material)</p>
                {liningLayer ? <>
                    <div className="grid grid-cols-2 gap-2">
                        <ColorField label="Inner lining color" value={liningLayer.color} onChange={(value) => updateLayer(liningLayer.id, { color: value })} />
                        <SelectField label="Inner fabric texture" value={liningLayer.textureId} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => updateLayer(liningLayer.id, { textureId: value })} />
                        <RangeField label="Inner roughness" value={liningLayer.roughness} min={0} max={1} step={0.01} onChange={(value) => updateLayer(liningLayer.id, { roughness: value })} />
                        <RangeField label="Inner metallic" value={liningLayer.metallic} min={0} max={1} step={0.01} onChange={(value) => updateLayer(liningLayer.id, { metallic: value })} />
                        <RangeField label="Inner opacity" value={liningLayer.opacity} min={0.05} max={1} step={0.01} onChange={(value) => updateLayer(liningLayer.id, { opacity: value })} />
                        <RangeField label="Inner normal detail" value={liningLayer.normalStrength} min={0} max={2} step={0.02} onChange={(value) => updateLayer(liningLayer.id, { normalStrength: value })} />
                    </div>
                </> : <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[9px] text-amber-200">No inner lining layer yet. Add one to give the inside of the cape a different color and material.</p><button type="button" onClick={() => addLayer("lining")} className="rounded border border-sky-400/40 px-1.5 py-0.5 text-[9px] text-sky-200 hover:bg-sky-500/20">+ Add inner lining</button></div>}
            </div>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Border / trim material</p>
                <div className="grid grid-cols-2 gap-2">
                    <RangeField label="Border roughness" value={borderLayer.roughness} min={0} max={1} step={0.01} onChange={(value) => commit((draft) => { draft.border.roughness = value; })} />
                    <RangeField label="Border metallic" value={borderLayer.metallic} min={0} max={1} step={0.01} onChange={(value) => commit((draft) => { draft.border.metallic = value; })} />
                    <RangeField label="Border opacity" value={borderLayer.opacity} min={0.05} max={1} step={0.01} onChange={(value) => commit((draft) => { draft.border.opacity = value; })} />
                    <SelectField label="Border texture" value={borderLayer.textureId} options={TEXTURES.map((texture) => ({ value: texture, label: texture.replaceAll("_", " ") }))} onChange={(value) => commit((draft) => { draft.border.textureId = value; })} />
                </div>
            </div>
        </EditorSection>

        <EditorSection id="physics" title="8. Movement and Physics" subtitle="Weight, stiffness, damping, wind, gravity, locomotion response, stretch" open={openSections.physics} onToggle={() => toggleSection("physics")} onReset={() => commit((draft) => { draft.physics = { ...DEFAULT_CAPE_PHYSICS }; draft.layers.forEach((layer) => { delete layer.physics; }); })}>
            <div className="space-y-1.5 rounded border border-emerald-400/25 bg-emerald-500/5 p-2" data-testid="cape-physics-preview">
                <p className="text-[10px] font-semibold text-emerald-200">Live physics preview</p>
                <p className="text-[9px] leading-tight text-slate-400">Physics edits update the 3D viewport immediately. Switch motion modes to test how this fabric rests, moves, runs, turns and flies. If the model has no matching clip, preview motion drives the root and cloth simulation directly.</p>
                <div className="flex flex-wrap gap-1">
                    {MOTION_MODES.map((item) => <button key={item.id} type="button" title={item.hint} onClick={() => onMotionModeChange(item.id)} className={"rounded border px-2 py-0.5 text-[9px] " + (motionMode === item.id ? "border-emerald-300 bg-emerald-500/25 text-emerald-50" : "border-white/15 text-slate-300 hover:bg-white/10")} data-testid={`physics-motion-${item.id}`}>{item.label}</button>)}
                </div>
                <p className="text-[9px] text-slate-500">Active preview motion: <span className="font-semibold text-slate-300">{motionMode}</span>. Per-layer overrides below change that layer's independent cloth simulation.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
                <RangeField label="Weight" value={design.physics.weight} min={0.25} max={2.5} step={0.05} hint="Heavier fabric sags more and reacts less to wind." onChange={(value) => commit((draft) => { draft.physics.weight = value; })} />
                <RangeField label="Stiffness" value={design.physics.stiffness} min={0.2} max={2} step={0.05} hint="How strongly fabric holds its width and length between control points." onChange={(value) => commit((draft) => { draft.physics.stiffness = value; })} />
                <RangeField label="Damping" value={design.physics.damping} min={0.5} max={10} step={0.1} hint="How quickly motion settles; higher feels heavier and less bouncy." onChange={(value) => commit((draft) => { draft.physics.damping = value; })} />
                <RangeField label="Wind response" value={design.physics.windResponse} min={0} max={3} step={0.05} hint="Ambient breeze and flutter strength." onChange={(value) => commit((draft) => { draft.physics.windResponse = value; })} />
                <RangeField label="Gravity influence" value={design.physics.gravity} min={0} max={2.5} step={0.05} hint="Downward pull. Zero gives a floating cape." onChange={(value) => commit((draft) => { draft.physics.gravity = value; })} />
                <RangeField label="Movement drag" value={design.physics.movementDrag} min={0} max={3} step={0.05} hint="Air resistance from actual root motion." onChange={(value) => commit((draft) => { draft.physics.movementDrag = value; })} />
                <RangeField label="Running response" value={design.physics.runResponse} min={0} max={3} step={0.05} hint="Extra airflow/streaming while running or walking." onChange={(value) => commit((draft) => { draft.physics.runResponse = value; })} />
                <RangeField label="Flight response" value={design.physics.flightResponse} min={0} max={3} step={0.05} hint="Lift and aero boost while flying." onChange={(value) => commit((draft) => { draft.physics.flightResponse = value; })} />
                <RangeField label="Turning response" value={design.physics.turnResponse} min={0} max={3} step={0.05} hint="Lateral swing when the character turns." onChange={(value) => commit((draft) => { draft.physics.turnResponse = value; })} />
                <RangeField label="Idle movement" value={design.physics.idleMovement} min={0} max={3} step={0.05} hint="Gentle idle sway while standing still." onChange={(value) => commit((draft) => { draft.physics.idleMovement = value; })} />
                <RangeField label="Settling" value={design.physics.settling} min={0.2} max={3} step= {0.05} hint="How strongly cloth pulls back toward its authored drape." onChange={(value) => commit((draft) => { draft.physics.settling = value; })} />
                <RangeField label="Maximum stretch" value={design.physics.maxStretch} min={1.01} max={1.25} step={0.005} hint="Hard limit on cloth link extension. Lower is firmer." onChange={(value) => commit((draft) => { draft.physics.maxStretch = value; })} />
            </div>
            <div className="space-y-1.5 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Per-section physics override</p>
                <p className="text-[9px] text-slate-400">Use different behavior for loose tails, inner panels or lining. Rigid shoulders and decorations never deform like cloth.</p>
                <SelectField label="Fabric layer" value={selectedPhysicsLayer?.id ?? ""} options={layerOptions} onChange={(value) => setSelectedPhysicsLayerId(value)} />
                {selectedPhysicsLayer && <>
                    <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={Boolean(selectedPhysicsLayer.physics)} onChange={(event) => {
                        if (event.target.checked) setLayerPhysics(selectedPhysicsLayer.id, {
                            weight: design.physics.weight, stiffness: design.physics.stiffness, damping: design.physics.damping, windResponse: design.physics.windResponse, gravity: design.physics.gravity, movementDrag: design.physics.movementDrag, runResponse: design.physics.runResponse, flightResponse: design.physics.flightResponse, turnResponse: design.physics.turnResponse, idleMovement: design.physics.idleMovement, settling: design.physics.settling, maxStretch: design.physics.maxStretch,
                        });
                        else setLayerPhysics(selectedPhysicsLayer.id, null);
                    }} />Override physics for “{selectedPhysicsLayer.name}”</label>
                    {selectedPhysicsLayer.physics && <div className="grid grid-cols-2 gap-2">
                        <RangeField label="Override weight" value={selectedPhysicsLayer.physics.weight ?? design.physics.weight} min={0.25} max={2.5} step={0.05} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { weight: value })} />
                        <RangeField label="Override stiffness" value={selectedPhysicsLayer.physics.stiffness ?? design.physics.stiffness} min={0.2} max={2} step={0.05} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { stiffness: value })} />
                        <RangeField label="Override damping" value={selectedPhysicsLayer.physics.damping ?? design.physics.damping} min={0.5} max={10} step={0.1} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { damping: value })} />
                        <RangeField label="Override wind" value={selectedPhysicsLayer.physics.windResponse ?? design.physics.windResponse} min={0} max={3} step={0.05} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { windResponse: value })} />
                        <RangeField label="Override gravity" value={selectedPhysicsLayer.physics.gravity ?? design.physics.gravity} min={0} max={2.5} step={0.05} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { gravity: value })} />
                        <RangeField label="Override drag" value={selectedPhysicsLayer.physics.movementDrag ?? design.physics.movementDrag} min={0} max={3} step={0.05} onChange={(value) => setLayerPhysics(selectedPhysicsLayer.id, { movementDrag: value })} />
                    </div>}
                </>}
            </div>
        </EditorSection>

        <EditorSection id="advanced" title="9. Advanced Settings" subtitle="Regional drape bending and technical controls" open={openSections.advanced} onToggle={() => toggleSection("advanced")} onReset={() => commit((draft) => {
            draft.shape.topHorizontalCurvature = 0; draft.shape.topVerticalCurvature = 0; draft.shape.centerHorizontalCurvature = 0; draft.shape.centerVerticalCurvature = 0; draft.shape.bottomHorizontalCurvature = 0; draft.shape.bottomVerticalCurvature = 0;
        })}>
            <p className="text-[9px] text-slate-400">Regional bend shapes let the top, center and lower hem curve independently. These are multipliers layered on top of the overall drape curvature.</p>
            {([["top", "Top shoulder region"], ["center", "Center back region"], ["bottom", "Bottom hem region"]] as const).map(([region, label]) => <div key={region} className="space-y-1 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-medium text-slate-200">{label}</p>
                <div className="grid grid-cols-2 gap-2">
                    <RangeField label={`${region} horizontal curvature`} value={design.shape[`${region}HorizontalCurvature` as keyof CapeShapeConfig] as number} min={-1} max={1} step={0.02} onChange={(value) => commit((draft) => { (draft.shape[`${region}HorizontalCurvature` as keyof CapeShapeConfig] as number) = value; })} />
                    <RangeField label={`${region} vertical curvature`} value={design.shape[`${region}VerticalCurvature` as keyof CapeShapeConfig] as number} min={-1} max={1} step={0.02} onChange={(value) => commit((draft) => { (draft.shape[`${region}VerticalCurvature` as keyof CapeShapeConfig] as number) = value; })} />
                </div>
            </div>)}
            <div className="rounded border border-white/10 bg-white/5 p-2 text-[9px] leading-relaxed text-slate-400">
                <p className="font-semibold text-slate-300">Shared simulation notes</p>
                <p>The same cape geometry and cloth simulation render in Hall's preview, Character Selection, and battle. Legacy capes saved with flat fields remain backward compatible; they normalize to the same blueprint and are only upgraded when you edit and save them explicitly.</p>
                <p>Cloth layers, borders, seams and automatic tails are simulated; shoulder construction and rigid decorations follow bones without deforming. The simulation solves a compact 9 × 11 control lattice per cloth mesh and reconstructs the visual mesh from it each frame for three-hero efficiency.</p>
            </div>
        </EditorSection>

        {dialog?.kind === "library" && <CapeDialogShell title="Named cape preset library" wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">Reusable presets are stored in this browser (localStorage), separate from character records. Starter presets are editable starting points, not authoritative claims about every version. Preview or load changes only the unsaved cape draft; unrelated rig, appearance parts and transforms are untouched.</p>
            <div className="space-y-1 rounded border border-white/10 bg-white/5 p-2">
                <p className="text-[10px] font-semibold text-slate-200">Save current cape as a named preset</p>
                <div className="flex gap-1">
                    <input aria-label="New preset name" data-testid="new-preset-name" value={newPresetName} onChange={(event) => setNewPresetName(event.target.value)} placeholder="e.g. Batman — reference 02" className={fieldClass} />
                    <button type="button" data-testid="save-current-preset" onClick={saveCurrentAsPreset} className="shrink-0 rounded border border-sky-400/50 bg-sky-500/20 px-2 py-0.5 text-[10px] text-sky-100 hover:bg-sky-500/30">Save preset</button>
                </div>
            </div>
            {libraryErrors.length > 0 && <ul role="alert" data-testid="cape-library-errors" className="space-y-0.5 rounded border border-rose-400/40 bg-rose-950/40 p-2 text-[10px] text-rose-200">{libraryErrors.map((error) => <li key={error}>{error}</li>)}</ul>}
            {libraryNotice && <p role="status" data-testid="cape-library-notice" className="rounded border border-sky-400/25 bg-sky-500/10 p-2 text-[10px] text-sky-100">{libraryNotice}</p>}
            <div className="space-y-1.5">
                {libraryPresets.map((preset) => <div key={preset.id} data-testid={`cape-library-preset-${preset.id}`} className="rounded border border-white/10 bg-white/[0.03] p-2">
                    {renamingPresetId === preset.id ? <div className="space-y-1">
                        <p className="text-[9px] text-slate-400">Rename “{preset.name}”</p>
                        <div className="flex gap-1">
                            <input aria-label="Rename preset name" data-testid="rename-preset-input" value={renamePresetValue} onChange={(event) => setRenamePresetValue(event.target.value)} className={fieldClass} />
                            <button type="button" data-testid="save-rename-preset" onClick={() => confirmRenamePreset(preset)} className="shrink-0 rounded border border-sky-400/50 bg-sky-500/20 px-1.5 py-0.5 text-[9px] text-sky-100">Save name</button>
                            <button type="button" data-testid="cancel-rename-preset" onClick={() => { setRenamingPresetId(""); setRenamePresetValue(""); }} className="shrink-0 rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300">Cancel</button>
                        </div>
                    </div> : <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate-100"><span data-testid={`cape-preset-name-${preset.id}`}>{preset.name}</span><span className="rounded border border-white/15 px-1 py-0.5 text-[8px] font-normal text-slate-400">{preset.source === "starter" ? "Starter" : "Custom"}</span></p>
                            {preset.description && <p className="mt-0.5 text-[9px] leading-tight text-slate-400">{preset.description}</p>}
                            <p className="mt-0.5 text-[9px] text-slate-500">{preset.design.layers.length} layer{preset.design.layers.length === 1 ? "" : "s"} · {preset.design.shape.silhouette} · {preset.design.attachments.length} attachment{preset.design.attachments.length === 1 ? "" : "s"} · {preset.design.decorations.length} decoration{preset.design.decorations.length === 1 ? "" : "s"}</p>
                        </div>
                        <div className="flex flex-wrap gap-1">
                            <button type="button" data-testid={`preview-preset-${preset.id}`} onClick={() => { setLibraryErrors([]); setDialog({ kind: "presetPreview", preset }); }} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-200 hover:bg-white/10" title={`Preview ${preset.name} before applying`}>Preview</button>
                            <button type="button" data-testid={`load-preset-${preset.id}`} onClick={() => { applyCapeDesign(preset.design); setDialog(null); }} className="rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[9px] text-sky-100 hover:bg-sky-500/25">Load</button>
                            <button type="button" data-testid={`duplicate-preset-${preset.id}`} onClick={() => duplicatePreset(preset)} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Duplicate</button>
                            <button type="button" data-testid={`rename-preset-${preset.id}`} onClick={() => startRenamePreset(preset)} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Rename</button>
                            <button type="button" data-testid={`delete-preset-${preset.id}`} onClick={() => { setDeletingPresetId(preset.id); setRenamingPresetId(""); setLibraryErrors([]); }} className="rounded border border-rose-300/30 px-1.5 py-0.5 text-[9px] text-rose-300 hover:bg-rose-500/15">Delete</button>
                        </div>
                    </div>}
                    {deletingPresetId === preset.id && <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 rounded border border-rose-300/30 bg-rose-950/30 p-1.5 text-[9px] text-rose-100">
                        <span>Delete preset “{preset.name}” from this browser? This cannot be undone.</span>
                        <span className="flex gap-1">
                            <button type="button" data-testid="confirm-delete-preset" onClick={() => confirmDeletePreset(preset)} className="rounded border border-rose-300/50 bg-rose-500/25 px-1.5 py-0.5 text-[9px] text-rose-100">Confirm delete</button>
                            <button type="button" data-testid="cancel-delete-preset" onClick={() => setDeletingPresetId("")} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300">Cancel</button>
                        </span>
                    </div>}
                </div>)}
                {!libraryPresets.length && <p className="rounded bg-white/5 p-2 text-[10px] text-slate-400">No presets in this library. Save the current cape above, import presets JSON, or restore the starter presets.</p>}
            </div>
            <div className="flex flex-wrap gap-1 border-t border-white/10 pt-2">
                <button type="button" data-testid="export-presets" onClick={openExportPresets} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Export library JSON</button>
                <button type="button" data-testid="open-import-presets" onClick={() => { setPresetImportErrors([]); setPresetImportPreview(null); setDialog({ kind: "importPresets" }); }} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Import presets JSON</button>
                <button type="button" data-testid="restore-starter-presets" onClick={restoreStarters} className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Restore starter presets</button>
                <button type="button" onClick={closeDialog} className="ml-auto rounded border border-white/15 px-1.5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10">Done</button>
            </div>
        </CapeDialogShell>}

        {dialog?.kind === "export" && <CapeDialogShell title={exportKind === "config" ? "Export cape configuration JSON" : "Export preset library JSON"} wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">{exportKind === "config" ? "This exports only this cape's design (geometry, layers, border, shoulders, attachments, decorations, physics). It does not include or change the character's transforms, placement, rig or other appearance parts." : "This exports the named preset library stored in this browser. Character records are not included."}</p>
            <textarea aria-label="Cape JSON export" data-testid="cape-json-export" readOnly value={exportText} className="h-64 w-full rounded border border-white/15 bg-slate-900 p-2 font-mono text-[10px] text-slate-100" />
            {exportNotice && <p role="status" className="text-[10px] text-sky-200">{exportNotice}</p>}
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="copy-cape-export" onClick={() => { void copyJson(exportText); }} className="rounded border border-sky-400/40 bg-sky-500/15 px-2 py-1 text-[10px] text-sky-100 hover:bg-sky-500/25">Copy JSON</button>
                <button type="button" data-testid="download-cape-export" onClick={() => downloadJson(exportKind === "config" ? `hall-cape-${String(part.id ?? "config")}.json` : "hall-cape-presets.json", exportText)} className="rounded border border-white/15 px-2 py-1 text-[10px] text-slate-200 hover:bg-white/10">Download JSON</button>
                <button type="button" onClick={closeDialog} className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Close</button>
            </div>
        </CapeDialogShell>}

        {dialog?.kind === "import" && <CapeDialogShell title="Import cape configuration JSON" wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">Paste exported cape JSON, a raw cape design, a saved part with capeDesign, or an older flat-field cape configuration. Validation runs before any preview; nothing changes in the current cape until you apply. Unrelated character rig, appearance parts, equipment, transforms and placement are preserved.</p>
            <div className="flex items-center gap-1">
                <input aria-label="Choose cape JSON file" type="file" accept=".json,application/json" onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    const text = await file.text();
                    setImportText(text);
                    setImportErrors([]);
                    event.target.value = "";
                }} className="block w-full text-[10px] text-slate-300 file:mr-2 file:rounded file:border file:border-white/15 file:bg-white/5 file:px-2 file:py-1 file:text-[10px] file:text-slate-200" />
            </div>
            <textarea aria-label="Cape JSON import" data-testid="cape-json-import" value={importText} onChange={(event) => { setImportText(event.target.value); setImportErrors([]); }} placeholder="Paste cape JSON here…" className="h-56 w-full rounded border border-white/15 bg-slate-900 p-2 font-mono text-[10px] text-slate-100" />
            {importErrors.length > 0 && <div role="alert" data-testid="cape-import-errors" className="rounded border border-rose-400/40 bg-rose-950/40 p-2 text-[10px] text-rose-200"><p className="font-semibold">Cape JSON was rejected; the current cape is unchanged.</p><ul className="mt-1 list-disc space-y-0.5 pl-4">{importErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="validate-cape-import" onClick={validateImportText} className="rounded border border-sky-400/50 bg-sky-500/20 px-2 py-1 text-[10px] text-sky-100 hover:bg-sky-500/30">Validate &amp; preview</button>
                <button type="button" onClick={closeDialog} className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Cancel</button>
            </div>
        </CapeDialogShell>}

        {dialog?.kind === "configPreview" && <CapeDialogShell title="Preview imported cape" wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">Nothing has been applied yet. The existing cape stays unchanged until you apply this preview. Applying replaces only cape design fields on this part (including legacy cape mirror fields) and keeps its transform, placement, attachment parent, id and all unrelated character data.</p>
            {dialog.warnings.length > 0 && <ul data-testid="cape-import-warnings" className="list-disc space-y-0.5 rounded border border-amber-400/30 bg-amber-950/30 p-2 pl-5 text-[10px] text-amber-100">{dialog.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
            <CapeConfigSummary design={dialog.design} />
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="preview-import-in-3d" onClick={() => startLivePreview("imported cape", dialog.design)} className="rounded border border-amber-300/50 bg-amber-500/20 px-2 py-1 text-[10px] text-amber-100 hover:bg-amber-500/30">Preview in 3D (reversible)</button>
                <button type="button" data-testid="apply-imported-cape" onClick={() => { applyCapeDesign(dialog.design); setDialog(null); setImportText(""); setImportErrors([]); }} className="rounded border border-emerald-300/50 bg-emerald-500/20 px-2 py-1 text-[10px] text-emerald-100 hover:bg-emerald-500/30">Apply to cape draft</button>
                <button type="button" data-testid="back-to-cape-import" onClick={() => setDialog({ kind: "import" })} className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Back to JSON</button>
            </div>
        </CapeDialogShell>}

        {dialog?.kind === "presetPreview" && <CapeDialogShell title={`Preview preset: ${dialog.preset.name}`} wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">{dialog.preset.description ?? "Reusable cape preset."} Preview below, show it in 3D reversibly, or apply it to the unsaved cape draft. Unrelated rig, appearance parts, transforms and placement are preserved.</p>
            <CapeConfigSummary design={dialog.preset.design} />
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="preview-preset-in-3d" onClick={() => startLivePreview(dialog.preset.name, dialog.preset.design)} className="rounded border border-amber-300/50 bg-amber-500/20 px-2 py-1 text-[10px] text-amber-100 hover:bg-amber-500/30">Preview in 3D (reversible)</button>
                <button type="button" data-testid="apply-preset-preview" onClick={() => { const preset = dialog.preset; applyCapeDesign(preset.design); setLibraryNotice(`Loaded "${preset.name}" into the unsaved cape draft. Review it in 3D, then Save all changes to persist.`); setDialog(null); }} className="rounded border border-emerald-300/50 bg-emerald-500/20 px-2 py-1 text-[10px] text-emerald-100 hover:bg-emerald-500/30">Apply preset to draft</button>
                <button type="button" data-testid="back-to-preset-library" onClick={() => setDialog({ kind: "library" })} className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Back to library</button>
            </div>
        </CapeDialogShell>}

        {dialog?.kind === "importPresets" && <CapeDialogShell title="Import cape presets JSON" wide onClose={closeDialog}>
            <p className="text-[9px] leading-tight text-slate-400">Import an exported preset library, a single named preset, or an array of named presets. Existing presets are never overwritten: name collisions are imported as copies with a numbered suffix. Presets live in this browser only and never modify character records.</p>
            <input aria-label="Choose preset JSON file" type="file" accept=".json,application/json" onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                setPresetImportText(text);
                setPresetImportErrors([]);
                setPresetImportPreview(null);
                event.target.value = "";
            }} className="block w-full text-[10px] text-slate-300 file:mr-2 file:rounded file:border file:border-white/15 file:bg-white/5 file:px-2 file:py-1 file:text-[10px] file:text-slate-200" />
            <textarea aria-label="Preset JSON import" data-testid="cape-preset-import-text" value={presetImportText} onChange={(event) => { setPresetImportText(event.target.value); setPresetImportErrors([]); setPresetImportPreview(null); }} placeholder="Paste exported preset library JSON here…" className="h-48 w-full rounded border border-white/15 bg-slate-900 p-2 font-mono text-[10px] text-slate-100" />
            {presetImportErrors.length > 0 && <div role="alert" data-testid="cape-preset-import-errors" className="rounded border border-rose-400/40 bg-rose-950/40 p-2 text-[10px] text-rose-200"><p className="font-semibold">Preset JSON was rejected; the library is unchanged.</p><ul className="mt-1 list-disc space-y-0.5 pl-4">{presetImportErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
            {presetImportWarnings.length > 0 && <ul className="list-disc space-y-0.5 rounded border border-amber-400/30 bg-amber-950/30 p-2 pl-5 text-[10px] text-amber-100">{presetImportWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
            {presetImportPreview && <div className="space-y-1 rounded border border-sky-400/25 bg-sky-500/10 p-2" data-testid="cape-preset-import-preview">
                <p className="text-[10px] text-sky-100">Preview: {presetImportPreview.length} preset{presetImportPreview.length === 1 ? "" : "s"} ready to import as copies.</p>
                <ul className="list-disc space-y-0.5 pl-4 text-[9px] text-slate-300">{presetImportPreview.map((item) => <li key={item.name}>{item.name} · {item.design.layers.length} layer{item.design.layers.length === 1 ? "" : "s"} · {item.design.shape.silhouette}</li>)}</ul>
            </div>}
            <div className="flex flex-wrap gap-1">
                <button type="button" data-testid="validate-preset-import" onClick={validatePresetImport} className="rounded border border-sky-400/50 bg-sky-500/20 px-2 py-1 text-[10px] text-sky-100 hover:bg-sky-500/30">Validate presets</button>
                {presetImportPreview && <button type="button" data-testid="confirm-import-presets" onClick={confirmPresetImport} className="rounded border border-emerald-300/50 bg-emerald-500/20 px-2 py-1 text-[10px] text-emerald-100 hover:bg-emerald-500/30">Import {presetImportPreview.length} preset{presetImportPreview.length === 1 ? "" : "s"} as copies</button>}
                <button type="button" data-testid="back-to-preset-library" onClick={() => setDialog({ kind: "library" })} className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10">Back to library</button>
            </div>
        </CapeDialogShell>}
    </div>;
}
