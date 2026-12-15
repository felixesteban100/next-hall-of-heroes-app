"use client";

import { useEffect, useRef, useState } from "react";
import type { PowerVisualProfile } from "@/types";

declare global { interface Window { BABYLON?: any } }
let babylon: Promise<any> | null = null;
function loadBabylon() {
    if (window.BABYLON?.Engine) return Promise.resolve(window.BABYLON);
    if (!babylon) babylon = new Promise<void>((resolve, reject) => {
        const load = (url: string) => new Promise<void>((ok, fail) => {
            const current = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
            if (current) { current.addEventListener("load", () => ok(), { once: true }); current.addEventListener("error", () => fail(new Error("Babylon.js preview unavailable")), { once: true }); return; }
            const script = document.createElement("script"); script.src = url; script.async = true; script.onload = () => ok(); script.onerror = () => fail(new Error("Babylon.js preview unavailable")); document.head.appendChild(script);
        });
        void load("https://cdn.babylonjs.com/babylon.js").then(() => load("https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js")).then(resolve, reject);
    }).then(() => window.BABYLON).catch(error => { babylon = null; throw error; });
    return babylon;
}

const point = (profile: PowerVisualProfile, which: "origin" | "destination", actor: any, target: any, midpoint: any, B: any) => {
    const config = profile[which];
    const anchor = config?.anchor;
    const base = anchor === "target" || anchor === "impact" ? target : anchor === "midpoint" ? midpoint : actor;
    const y = anchor === "eyes" ? 1.55 : anchor === "head" ? 1.35 : anchor === "left-hand" || anchor === "right-hand" ? 0.9 : base.y;
    const offset = config?.offset ?? [0, 0, 0];
    return new B.Vector3(base.x + offset[0], y + offset[1], base.z + offset[2]);
};

/** Babylon preview for the exact persisted profile shape consumed by the battle renderer. */
export function PowerVisualPreview({ profiles }: { profiles: PowerVisualProfile[] }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [message, setMessage] = useState("Starting preview…");
    useEffect(() => {
        let cancelled = false;
        let engine: any;
        let scene: any;
        const run = async () => {
            try {
                const B = await loadBabylon();
                if (cancelled || !canvas.current) return;
                engine = new B.Engine(canvas.current, true, { antialias: true, adaptToDeviceRatio: true });
                scene = new B.Scene(engine); scene.clearColor = new B.Color4(0.025, 0.035, 0.065, 1);
                const camera = new B.ArcRotateCamera("power-preview-camera", -Math.PI / 2, 1.05, 7, new B.Vector3(0, 0.8, 0), scene); camera.attachControl(canvas.current, true);
                camera.lowerRadiusLimit = 4; camera.upperRadiusLimit = 13;
                new B.HemisphericLight("power-preview-light", new B.Vector3(0, 1, 0), scene).intensity = 1.1;
                const ground = B.MeshBuilder.CreateGround("preview-ground", { width: 9, height: 5 }, scene); ground.position.y = -0.08;
                const groundMat = new B.StandardMaterial("preview-ground-material", scene); groundMat.diffuseColor = new B.Color3(0.08, 0.11, 0.17); ground.material = groundMat;
                const actor = new B.Vector3(-2, 0.8, 0), target = new B.Vector3(2, 0.8, 0), midpoint = B.Vector3.Lerp(actor, target, 0.5);
                for (const [name, pos, color] of [["Actor", actor, "#69c9ff"], ["Target", target, "#ff717a"]] as const) {
                    const body = B.MeshBuilder.CreateCapsule(`preview-${name}`, { height: 1.6, radius: 0.38 }, scene); body.position.copyFrom(pos);
                    const mat = new B.StandardMaterial(`preview-${name}-material`, scene); mat.diffuseColor = B.Color3.FromHexString(color); mat.emissiveColor = mat.diffuseColor.scale(0.35); body.material = mat;
                }
                const all: any[] = [];
                for (const profile of profiles) {
                    const origin = point(profile, "origin", actor, target, midpoint, B), destination = point(profile, "destination", actor, target, midpoint, B);
                    const color = B.Color3.FromHexString(profile.primaryColor), second = B.Color3.FromHexString(profile.secondaryColor);
                    const mat = new B.StandardMaterial(`preview-${profile.id}`, scene); mat.diffuseColor = color; mat.emissiveColor = color.scale(0.4 + profile.intensity / 100); mat.disableLighting = true; mat.alpha = Math.max(0.18, Math.min(0.92, profile.intensity / 100));
                    const radius = profile.dimensions?.radius ?? 0.45, width = profile.dimensions?.width ?? radius * 2, height = profile.dimensions?.height ?? radius * 2, depth = profile.dimensions?.depth ?? radius * 2;
                    const profileMeshes: any[] = [];
                    const track = (mesh: any, at: any) => { mesh.position.copyFrom(at); mesh.material = mat; mesh.isPickable = false; all.push(mesh); profileMeshes.push(mesh); };
                    switch (profile.type) {
                        case "beam": { const m = B.MeshBuilder.CreateCylinder(`preview-${profile.id}`, { height: 1, diameter: Math.max(0.08, width * 0.08), tessellation: 16 }, scene); track(m, B.Vector3.Lerp(origin, destination, 0.5)); m.scaling.y = B.Vector3.Distance(origin, destination); m.rotation.z = Math.PI / 2; break; }
                        case "projectile": { const m = B.MeshBuilder.CreateSphere(`preview-${profile.id}`, { diameter: width, segments: 16 }, scene); track(m, origin); const travel = new B.Animation("travel", "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3); travel.setKeys([{ frame: 0, value: origin }, { frame: 36, value: destination }]); scene.beginDirectAnimation(m, [travel], 0, 36, true); break; }
                        case "chains": for (let i = 0; i < 7; i++) { const m = B.MeshBuilder.CreateTorus(`preview-${profile.id}-${i}`, { diameter: radius, thickness: radius * 0.22, tessellation: 10 }, scene); track(m, B.Vector3.Lerp(origin, destination, (i + 0.5) / 7)); m.material = i % 2 ? new B.StandardMaterial(`preview-${profile.id}-secondary-${i}`, scene) : mat; if (i % 2) { m.material.diffuseColor = second; m.material.emissiveColor = second.scale(0.5); m.material.disableLighting = true; } m.rotation.x = i % 2 ? Math.PI / 2 : 0; } break;
                        case "force-field": case "aura": case "construct": case "shockwave": case "impact": {
                            const targetEffect = profile.type === "construct" || profile.type === "impact";
                            const at = profile.type === "shockwave" ? origin : targetEffect || profile.origin?.anchor === "target" ? destination : origin;
                            const m = profile.shape === "cube" ? B.MeshBuilder.CreateBox(`preview-${profile.id}`, { width, height, depth }, scene) : profile.shape === "ring" || profile.shape === "links" ? B.MeshBuilder.CreateTorus(`preview-${profile.id}`, { diameter: width, thickness: Math.max(0.04, radius * 0.12), tessellation: 32 }, scene) : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-${profile.id}`, { diameter: width, height, tessellation: 24 }, scene) : profile.shape === "disc" ? B.MeshBuilder.CreateCylinder(`preview-${profile.id}`, { diameter: radius * 2, height: 0.08, tessellation: 32 }, scene) : B.MeshBuilder.CreateSphere(`preview-${profile.id}`, { diameter: radius * 2.5, segments: 20 }, scene);
                            track(m, at); if (profile.type === "force-field" || profile.type === "aura") mat.alpha = 0.3; if (profile.type === "aura" && profile.shape === "column") m.position.y += height; break;
                        }
                    }
                    const startFrame = Math.round((profile.timing?.startMs ?? 0) * 30 / 1000);
                    const endFrame = Math.max(startFrame + 3, Math.round((profile.timing?.endMs ?? profile.durationMs) * 30 / 1000));
                    for (const mesh of profileMeshes) {
                        const baseScale = mesh.scaling.clone();
                        const scale = new B.Animation(`preview-scale-${profile.id}`, "scaling", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                        const cueScale = profile.animationCue === "pulse" ? 1.2 : profile.animationCue === "rise" ? 1.6 : profile.animationCue === "expand" ? 1.8 : 1.35;
                        scale.setKeys([{ frame: 0, value: baseScale.scale(0.55) }, { frame: startFrame, value: baseScale.scale(0.55) }, { frame: Math.floor(startFrame + (endFrame - startFrame) * 0.7), value: baseScale.scale(cueScale) }, { frame: endFrame, value: baseScale.scale(cueScale * 1.08) }]);
                        const fade = new B.Animation(`preview-fade-${profile.id}`, "visibility", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                        fade.setKeys(profile.animationCue === "flicker" ? [{ frame: 0, value: 0 }, { frame: startFrame, value: 0 }, { frame: startFrame + 2, value: 1 }, { frame: startFrame + 5, value: 0.2 }, { frame: startFrame + 8, value: 1 }, { frame: endFrame, value: 0 }] : [{ frame: 0, value: 0 }, { frame: startFrame, value: 0 }, { frame: startFrame + 3, value: 1 }, { frame: endFrame, value: 0 }]);
                        mesh.visibility = 0;
                        const animations = [fade];
                        if (!["fade", "travel", "orbit", "flicker"].includes(profile.animationCue ?? "")) animations.push(scale);
                        if (profile.animationCue === "orbit") { const rotation = new B.Animation(`preview-orbit-${profile.id}`, "rotation.y", 30, B.Animation.ANIMATIONTYPE_FLOAT); rotation.setKeys([{ frame: 0, value: mesh.rotation.y }, { frame: endFrame, value: mesh.rotation.y + Math.PI * 2 }]); animations.push(rotation); }
                        scene.beginDirectAnimation(mesh, animations, 0, endFrame, true);
                    }
                    if (profile.modelUrl) {
                        try { const url = new URL(profile.modelUrl); const file = decodeURIComponent(url.pathname.split("/").pop() || ""); if (!file) throw new Error("Missing model filename"); const imported = await B.SceneLoader.ImportMeshAsync("", url.href.slice(0, url.href.lastIndexOf("/") + 1), file, scene); const root = imported.meshes.find((mesh: any) => !mesh.parent); if (root) { root.position.copyFrom(origin); root.scaling.scaleInPlace(radius); all.push(...imported.meshes); } }
                        catch { setMessage(`Preview ready · ${profile.name}: imported model could not load; built-in type preview shown.`); }
                    }
                    void second;
                }
                if (cancelled) { scene.dispose(); engine.dispose(); return; }
                setMessage(`3D sequence preview · ${profiles.length} visual${profiles.length === 1 ? "" : "s"} · drag to orbit`);
                engine.runRenderLoop(() => { if (scene && !scene.isDisposed) scene.render(); });
                const resize = () => engine?.resize(); window.addEventListener("resize", resize);
                return () => window.removeEventListener("resize", resize);
            } catch (error) { if (!cancelled) setMessage(error instanceof Error ? error.message : "3D preview failed"); }
        };
        let removeResize: (() => void) | undefined;
        void run().then(cleanup => { removeResize = cleanup; });
        return () => { cancelled = true; removeResize?.(); if (scene && !scene.isDisposed) scene.dispose(); if (engine) engine.dispose(); };
    }, [profiles]);
    return <div className="overflow-hidden rounded-lg border bg-black"><canvas ref={canvas} className="block aspect-video w-full" style={{ minHeight: 240 }} /><p className="px-3 py-2 text-xs text-muted-foreground" role="status">{message}</p></div>;
}
