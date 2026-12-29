"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { SizeManipulationMode } from "@/types";
import { clampSizePreviewTransitionMs, createSizePreviewTween } from "@/lib/size-preview";

declare global {
    interface Window {
        BABYLON?: any;
        __HALL_SIZE_PREVIEWS__?: Record<string, { getState: () => Record<string, unknown> }>;
    }
}

let babylon: Promise<any> | null = null;
function loadBabylon() {
    if (window.BABYLON?.Engine) return Promise.resolve(window.BABYLON);
    if (!babylon) babylon = new Promise<void>((resolve, reject) => {
        const load = (url: string) => new Promise<void>((ok, fail) => {
            const existing = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
            if (existing) {
                existing.addEventListener("load", () => ok(), { once: true });
                existing.addEventListener("error", () => fail(new Error("Babylon.js preview unavailable")), { once: true });
                return;
            }
            const script = document.createElement("script");
            script.src = url;
            script.async = true;
            script.onload = () => ok();
            script.onerror = () => fail(new Error("Babylon.js preview unavailable"));
            document.head.appendChild(script);
        });
        void load("https://cdn.babylonjs.com/babylon.js")
            .then(() => load("https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js"))
            .then(resolve, reject);
    }).then(() => window.BABYLON).catch(error => { babylon = null; throw error; });
    return babylon;
}

const DEFAULT_MODEL_URL = process.env.NEXT_PUBLIC_POWER_PREVIEW_HUMANOID_URL?.trim() || "";
const DIAGNOSTICS_ENABLED = process.env.NODE_ENV !== "production";
const START_HOLD_MS = 450;
const MODE_HOLD_MS = 750;

type SizePreviewDebugState = {
    phase: "loading" | "ready" | "error";
    mode: SizeManipulationMode;
    sequence: "idle" | "playing" | "complete";
    sequenceStep: string;
    targetScale: number;
    currentScale: number;
    transitionDurationMs: number;
    modelUrl: string;
    usingFallback: boolean;
    footprintHexCount: 1;
    footprintScale: number;
};

function makeFallback(B: any, scene: any): { root: any; meshes: any[] } {
    const root = new B.TransformNode("size-preview-fallback-root", scene);
    const material = new B.StandardMaterial("size-preview-fallback-material", scene);
    material.diffuseColor = B.Color3.FromHexString("#69c9ff");
    material.emissiveColor = material.diffuseColor.scale(0.12);
    const pieces: any[] = [];
    const add = (mesh: any, at: [number, number, number]) => {
        mesh.parent = root;
        mesh.position.set(...at);
        mesh.material = material;
        mesh.isPickable = false;
        pieces.push(mesh);
    };
    add(B.MeshBuilder.CreateBox("size-preview-fallback-torso", { width: 0.48, height: 0.68, depth: 0.24 }, scene), [0, 1.08, 0]);
    add(B.MeshBuilder.CreateSphere("size-preview-fallback-head", { diameter: 0.32, segments: 12 }, scene), [0, 1.62, 0]);
    for (const side of [-1, 1]) {
        add(B.MeshBuilder.CreateCylinder(`size-preview-fallback-arm-${side}`, { height: 0.58, diameter: 0.14, tessellation: 10 }, scene), [side * 0.36, 1.12, 0]);
        add(B.MeshBuilder.CreateCylinder(`size-preview-fallback-leg-${side}`, { height: 0.72, diameter: 0.18, tessellation: 10 }, scene), [side * 0.14, 0.38, 0]);
    }
    return { root, meshes: pieces };
}

async function loadSizePreviewModel(B: any, scene: any, requestedUrl: string) {
    if (!requestedUrl) {
        const fallback = makeFallback(B, scene);
        return { ...fallback, usingFallback: true };
    }
    try {
        const url = new URL(requestedUrl, window.location.href);
        if (url.protocol !== "https:" && url.protocol !== "http:" && url.origin !== window.location.origin) {
            throw new Error("Unsupported character model URL.");
        }
        const fileName = decodeURIComponent(url.pathname.split("/").pop() ?? "");
        if (!fileName) throw new Error("Character model URL has no file name.");
        const imported = await B.SceneLoader.ImportMeshAsync(
            "",
            url.href.slice(0, url.href.lastIndexOf("/") + 1),
            fileName + url.search,
            scene,
        );
        const meshes = imported.meshes ?? [];
        const nodes = [...(imported.transformNodes ?? []), ...meshes];
        const roots = nodes.filter((node: any) => !node.parent);
        if (!meshes.length || !roots.length) throw new Error("Character model has no root node.");
        const root = new B.TransformNode("size-preview-model-root", scene);
        roots.forEach((node: any) => { node.parent = root; });
        meshes.forEach((mesh: any) => { mesh.isPickable = false; });
        root.computeWorldMatrix(true);
        const bounds = root.getHierarchyBoundingVectors(true);
        const height = bounds.max.y - bounds.min.y;
        if (Number.isFinite(height) && height > 0) {
            root.scaling.setAll(1.7 / height);
            root.computeWorldMatrix(true);
            const grounded = root.getHierarchyBoundingVectors(true).min.y;
            if (Number.isFinite(grounded)) root.position.y -= grounded;
        }
        const animationGroups = imported.animationGroups ?? [];
        animationGroups.forEach((group: any) => { group.reset?.(); group.stop?.(); });
        const idle = animationGroups.find((group: any) => typeof group.name === "string" && /idle/i.test(group.name));
        idle?.start?.(true);
        return { root, meshes, usingFallback: false };
    } catch {
        const fallback = makeFallback(B, scene);
        return { ...fallback, usingFallback: true };
    }
}

export function SizeManipulationPreview({
    growthScale,
    shrinkingScale,
    transitionDurationMs,
    modelUrl,
    previewId,
    title = "Size Manipulation preview",
}: {
    growthScale: number;
    shrinkingScale: number;
    transitionDurationMs: number;
    modelUrl?: string;
    previewId?: string;
    title?: string;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const autoId = useId();
    const resolvedPreviewId = previewId ?? autoId.replace(/[^a-zA-Z0-9_-]/g, "");
    const resolvedModelUrl = modelUrl?.trim() || DEFAULT_MODEL_URL;
    const [message, setMessage] = useState("Starting size preview…");
    const [live, setLive] = useState<{ mode: SizeManipulationMode; targetScale: number; currentScale: number; sequence: string }>({
        mode: "normal",
        targetScale: 1,
        currentScale: 1,
        sequence: "idle",
    });
    const configRef = useRef({ growthScale, shrinkingScale, transitionDurationMs });
    configRef.current = { growthScale, shrinkingScale, transitionDurationMs };
    const runtimeRef = useRef<{
        setMode: (mode: SizeManipulationMode, scale: number) => void;
        playSequence: () => void;
        updateConfig: (config: { growthScale: number; shrinkingScale: number; transitionDurationMs: number }) => void;
        getDebug: () => SizePreviewDebugState;
    } | null>(null);
    const debugRef = useRef<SizePreviewDebugState>({
        phase: "loading",
        mode: "normal",
        sequence: "idle",
        sequenceStep: "normal",
        targetScale: 1,
        currentScale: 1,
        transitionDurationMs,
        modelUrl: resolvedModelUrl,
        usingFallback: false,
        footprintHexCount: 1,
        footprintScale: 1,
    });

    useEffect(() => {
        if (!DIAGNOSTICS_ENABLED || typeof window === "undefined") return;
        const registry = window.__HALL_SIZE_PREVIEWS__ ??= {};
        const entry = { getState: () => ({ ...runtimeRef.current?.getDebug() ?? debugRef.current }) };
        registry[resolvedPreviewId] = entry;
        return () => {
            if (registry[resolvedPreviewId] === entry) delete registry[resolvedPreviewId];
        };
    }, [resolvedPreviewId]);

    useEffect(() => {
        runtimeRef.current?.updateConfig({ growthScale, shrinkingScale, transitionDurationMs });
    }, [growthScale, shrinkingScale, transitionDurationMs]);

    useEffect(() => {
        let disposed = false;
        let engine: any;
        let scene: any;
        let removeResize: (() => void) | undefined;
        let footprintMarker: any;
        let sizeRoot: any;
        let targetScale = 1;
        let mode: SizeManipulationMode = "normal";
        const sizeTween = createSizePreviewTween(1);
        let footprintBaseScale = 1;
        const timers = new Set<number>();
        const clearTimers = () => {
            timers.forEach(timer => window.clearTimeout(timer));
            timers.clear();
        };
        const schedule = (callback: () => void, delay: number) => {
            const id = window.setTimeout(() => { timers.delete(id); callback(); }, Math.max(0, delay));
            timers.add(id);
        };
        const applyTarget = (nextMode: SizeManipulationMode, nextScale: number, sequenceStep: string) => {
            const duration = clampSizePreviewTransitionMs(configRef.current.transitionDurationMs);
            mode = nextMode;
            targetScale = nextScale;
            sizeTween.setTarget(targetScale, duration);
            debugRef.current.mode = mode;
            debugRef.current.targetScale = targetScale;
            debugRef.current.sequenceStep = sequenceStep;
            debugRef.current.transitionDurationMs = duration;
            setLive(current => ({
                ...current,
                mode,
                targetScale,
            }));
        };
        const playSequence = () => {
            clearTimers();
            const duration = clampSizePreviewTransitionMs(configRef.current.transitionDurationMs);
            const config = configRef.current;
            debugRef.current.sequence = "playing";
            applyTarget("normal", 1, "normal");
            setLive(current => ({ ...current, sequence: "playing" }));
            schedule(() => {
                applyTarget("growth", config.growthScale, "growth");
                schedule(() => {
                    applyTarget("shrinking", config.shrinkingScale, "shrinking");
                    schedule(() => {
                        applyTarget("normal", 1, "return-normal");
                        debugRef.current.sequence = "complete";
                        setLive(current => ({ ...current, sequence: "complete" }));
                    }, duration + MODE_HOLD_MS);
                }, duration + MODE_HOLD_MS);
            }, START_HOLD_MS + duration);
        };

        const run = async () => {
            try {
                const B = await loadBabylon();
                if (disposed || !canvas.current) return;
                engine = new B.Engine(canvas.current, true, { antialias: true, adaptToDeviceRatio: true });
                scene = new B.Scene(engine);
                scene.clearColor = new B.Color4(0.025, 0.035, 0.065, 1);
                const camera = new B.ArcRotateCamera("size-preview-camera", -Math.PI / 2, 1.2, 10.2, new B.Vector3(0, 2, 0), scene);
                camera.attachControl(canvas.current, true);
                camera.lowerRadiusLimit = 4.5;
                camera.upperRadiusLimit = 18;
                camera.panningSensibility = 0;
                new B.HemisphericLight("size-preview-light", new B.Vector3(0, 1, 0), scene).intensity = 1.1;
                const keyLight = new B.DirectionalLight("size-preview-key-light", new B.Vector3(-0.5, -1, 0.7), scene);
                keyLight.position.set(0, 6, -4);
                keyLight.intensity = 0.75;
                const ground = B.MeshBuilder.CreateGround("size-preview-ground", { width: 10, height: 6 }, scene);
                ground.position.y = -0.04;
                const groundMaterial = new B.StandardMaterial("size-preview-ground-material", scene);
                groundMaterial.diffuseColor = new B.Color3(0.08, 0.11, 0.17);
                ground.material = groundMaterial;
                footprintMarker = B.MeshBuilder.CreateTorus("size-preview-footprint-marker", { diameter: 1.05, thickness: 0.035, tessellation: 32 }, scene);
                footprintMarker.position.y = 0.012;
                const markerMaterial = new B.StandardMaterial("size-preview-footprint-material", scene);
                markerMaterial.diffuseColor = B.Color3.FromHexString("#69c9ff");
                markerMaterial.emissiveColor = markerMaterial.diffuseColor;
                footprintMarker.material = markerMaterial;
                footprintMarker.isPickable = false;
                footprintBaseScale = footprintMarker.scaling.x;

                sizeRoot = new B.TransformNode("size-preview-scale-root", scene);
                sizeRoot.scaling.setAll(1);
                const loaded = await loadSizePreviewModel(B, scene, resolvedModelUrl);
                if (disposed || scene.isDisposed) {
                    scene.dispose();
                    engine.dispose();
                    return;
                }
                loaded.root.parent = sizeRoot;
                debugRef.current.usingFallback = loaded.usingFallback;
                debugRef.current.modelUrl = resolvedModelUrl || "generic-fallback";
                debugRef.current.phase = "ready";
                setMessage(loaded.usingFallback
                    ? resolvedModelUrl
                        ? "The configured character model could not be loaded. Showing a simple humanoid preview."
                        : "Generic humanoid preview. Visual scale preview only. The character always stays on one hex."
                    : "Visual scale preview only. The character always stays on one hex.");

                const updateTween = () => {
                    const currentScale = sizeTween.update();
                    sizeRoot.scaling.setAll(currentScale);
                    footprintMarker.scaling.setAll(footprintBaseScale);
                    debugRef.current.currentScale = currentScale;
                    debugRef.current.footprintScale = footprintMarker.scaling.x;
                };
                scene.onBeforeRenderObservable.add(updateTween);

                runtimeRef.current = {
                    setMode: (nextMode, nextScale) => {
                        clearTimers();
                        debugRef.current.sequence = "idle";
                        setLive(current => ({ ...current, sequence: "idle" }));
                        applyTarget(nextMode, nextScale, nextMode === "normal" ? "return-normal" : nextMode);
                    },
                    playSequence,
                    updateConfig: (config) => {
                        configRef.current = config;
                        if (mode === "growth") applyTarget("growth", config.growthScale, "growth");
                        else if (mode === "shrinking") applyTarget("shrinking", config.shrinkingScale, "shrinking");
                        else applyTarget("normal", 1, debugRef.current.sequenceStep);
                    },
                    getDebug: () => ({ ...debugRef.current, currentScale: sizeTween.currentScale }),
                };
                engine.runRenderLoop(() => {
                    if (scene && !scene.isDisposed) {
                        scene.render();
                    }
                });
                const resize = () => engine?.resize();
                window.addEventListener("resize", resize);
                removeResize = () => window.removeEventListener("resize", resize);
            } catch (error) {
                if (!disposed) {
                    debugRef.current.phase = "error";
                    const errorMessage = error instanceof Error ? error.message : "Size preview failed.";
                    setMessage(errorMessage);
                }
            }
        };
        void run();
        return () => {
            disposed = true;
            clearTimers();
            runtimeRef.current = null;
            removeResize?.();
            debugRef.current.phase = "loading";
            if (scene && !scene.isDisposed) scene.dispose();
            if (engine && !engine.isDisposed) engine.dispose();
        };
    }, [resolvedModelUrl]);

    const setMode = (nextMode: SizeManipulationMode) => {
        const config = configRef.current;
        const scale = nextMode === "growth"
            ? config.growthScale
            : nextMode === "shrinking"
                ? config.shrinkingScale
                : 1;
        runtimeRef.current?.setMode(nextMode, scale);
    };

    return <div data-size-preview-id={resolvedPreviewId} className="space-y-3 rounded-lg border bg-black p-3 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
                <strong className="text-xs tracking-wide">SIZE MANIPULATION PREVIEW</strong>
                <p className="text-[11px] text-slate-400">{title}</p>
            </div>
            <button type="button" onClick={() => runtimeRef.current?.playSequence()} className="rounded border border-white/20 px-3 py-1.5 text-xs hover:bg-white/10">Play full sequence</button>
        </div>
        <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setMode("normal")} className="rounded border border-white/20 px-2.5 py-1.5 text-xs hover:bg-white/10">Normal (1.0×)</button>
            <button type="button" onClick={() => setMode("growth")} className="rounded border border-sky-300/40 bg-sky-400/10 px-2.5 py-1.5 text-xs text-sky-100 hover:bg-sky-400/20">Growth ({growthScale}×)</button>
            <button type="button" onClick={() => setMode("shrinking")} className="rounded border border-fuchsia-300/40 bg-fuchsia-400/10 px-2.5 py-1.5 text-xs text-fuchsia-100 hover:bg-fuchsia-400/20">Shrinking ({shrinkingScale}×)</button>
            <button type="button" onClick={() => setMode("normal")} className="rounded border border-emerald-300/40 bg-emerald-400/10 px-2.5 py-1.5 text-xs text-emerald-100 hover:bg-emerald-400/20">Return to Normal</button>
        </div>
        <canvas ref={canvas} className="block aspect-video w-full" style={{ minHeight: 280 }} />
        <p className="text-xs text-slate-300" role="status">{message}</p>
        <p className="text-[11px] text-amber-200">
            Visual demonstration only. Growth and Shrinking do not change hex occupancy, movement, targeting, or collision. The blue ring marks one hex and does not grow.
        </p>
        <p className="text-[11px] text-slate-400" aria-live="polite">
            Mode: {live.mode} · target {live.targetScale.toFixed(2)}× · current {live.currentScale.toFixed(2)}× · sequence: {live.sequence}
        </p>
        <p className="text-[11px] text-slate-500">
            Sequence: Normal (1.0×) → Growth → hold → Shrinking → hold → Return to Normal (1.0×). Transition duration: {transitionDurationMs} ms.
        </p>
    </div>;
}
