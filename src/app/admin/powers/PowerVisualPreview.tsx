"use client";

import { useEffect, useRef, useState } from "react";
import type { PowerVisualProfile } from "@/types";

declare global { interface Window { BABYLON?: any } }
let babylon: Promise<any> | null = null;
function loadBabylon() {
    if (window.BABYLON?.Engine) return Promise.resolve(window.BABYLON);
    if (!babylon) babylon = new Promise<void>((resolve, reject) => {
        const load = (url: string) => new Promise<void>((ok, fail) => {
            const existing = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
            if (existing) { existing.addEventListener("load", () => ok(), { once: true }); existing.addEventListener("error", () => fail(new Error("Babylon.js preview unavailable")), { once: true }); return; }
            const script = document.createElement("script"); script.src = url; script.async = true; script.onload = () => ok(); script.onerror = () => fail(new Error("Babylon.js preview unavailable")); document.head.appendChild(script);
        });
        void load("https://cdn.babylonjs.com/babylon.js").then(() => load("https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js")).then(resolve, reject);
    }).then(() => window.BABYLON).catch(error => { babylon = null; throw error; });
    return babylon;
}

function normalizeProfile(profile: PowerVisualProfile): PowerVisualProfile {
    const clamp = (value: unknown, fallback: number, min: number, max: number) => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    const fallbackColors: Record<PowerVisualProfile["type"], [string, string]> = {
        beam: ["#ff5533", "#fff0aa"], projectile: ["#ff7138", "#ffd166"], "force-field": ["#49bfff", "#d7f6ff"],
        construct: ["#62d6b5", "#d3fff2"], chains: ["#b58cff", "#f0d9ff"], aura: ["#69c9ff", "#d6f5ff"],
        shockwave: ["#ffbf5f", "#fff0c4"], impact: ["#ffbf5f", "#fff0c4"],
    };
    const [primary, secondary] = fallbackColors[profile.type];
    const color = (value: string | undefined, fallback: string) => /^#[\da-f]{6}$/i.test(value ?? "") ? value! : fallback;
    return {
        ...profile,
        id: profile.id?.trim() || "preview-profile",
        name: profile.name?.trim() || `${profile.type} effect`,
        primaryColor: color(profile.primaryColor, primary), secondaryColor: color(profile.secondaryColor, secondary),
        intensity: clamp(profile.intensity, 60, 0, 100), durationMs: clamp(profile.durationMs, 600, 80, 10000),
        dimensions: profile.dimensions ? {
            width: clamp(profile.dimensions.width, 1, 0.05, 20), height: clamp(profile.dimensions.height, 1, 0.05, 20),
            depth: clamp(profile.dimensions.depth, 1, 0.05, 20), radius: clamp(profile.dimensions.radius, 0.65, 0.05, 20),
        } : undefined,
        timing: profile.timing ? {
            startMs: clamp(profile.timing.startMs, 0, 0, 10000), endMs: clamp(profile.timing.endMs, profile.durationMs, 80, 20000),
        } : undefined,
    };
}

function aimCylinder(B: any, mesh: any, from: any, to: any) {
    const direction = to.subtract(from), length = direction.length();
    mesh.position.copyFrom(from.add(to).scale(0.5)); mesh.scaling.y = length;
    if (length > 0.001) {
        const unit = direction.normalize(), axis = B.Vector3.Cross(B.Vector3.Up(), unit);
        const dot = Math.max(-1, Math.min(1, B.Vector3.Dot(B.Vector3.Up(), unit)));
        mesh.rotationQuaternion = axis.lengthSquared() > 1e-6 ? B.Quaternion.RotationAxis(axis.normalize(), Math.acos(dot)) : dot < 0 ? B.Quaternion.RotationAxis(B.Vector3.Right(), Math.PI) : null;
    }
}

function createAnchors(B: any) {
    const actor = new B.Vector3(-2, 0, 0), target = new B.Vector3(2, 0, 0);
    const actorAnchor = actor.add(new B.Vector3(0, 1.05, 0));
    const impact = target.add(new B.Vector3(0, 1.05, 0));
    return {
        actor, target,
        points: {
            actor: actorAnchor, eyes: actor.add(new B.Vector3(0, 1.70, 0.045)), head: actor.add(new B.Vector3(0, 1.62, 0)),
            "left-hand": actor.add(new B.Vector3(-0.28, 1.05, 0.15)), "right-hand": actor.add(new B.Vector3(0.28, 1.05, 0.15)),
            target: target.add(new B.Vector3(0, 1, 0)), impact,
            midpoint: B.Vector3.Lerp(actorAnchor, impact, 0.5),
        },
    };
}

/** Interactive Babylon preview that follows the battle renderer's profile geometry, anchors and timing rules. */
export function PowerVisualPreview({ profiles }: { profiles: PowerVisualProfile[] }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [message, setMessage] = useState("Starting 3D preview…");
    const [replay, setReplay] = useState(0);
    useEffect(() => {
        let cancelled = false, engine: any, scene: any, removeResize: (() => void) | undefined;
        const timers: number[] = [];
        const run = async () => {
            try {
                const B = await loadBabylon();
                if (cancelled || !canvas.current) return;
                engine = new B.Engine(canvas.current, true, { antialias: true, adaptToDeviceRatio: true });
                scene = new B.Scene(engine); scene.clearColor = new B.Color4(0.025, 0.035, 0.065, 1);
                const camera = new B.ArcRotateCamera("power-preview-camera", -Math.PI / 2, 1.05, 7, new B.Vector3(0, 0.8, 0), scene);
                camera.attachControl(canvas.current, true); camera.lowerRadiusLimit = 4; camera.upperRadiusLimit = 13;
                new B.HemisphericLight("power-preview-light", new B.Vector3(0, 1, 0), scene).intensity = 1.1;
                const ground = B.MeshBuilder.CreateGround("preview-ground", { width: 9, height: 5 }, scene); ground.position.y = -0.08;
                const groundMaterial = new B.StandardMaterial("preview-ground-material", scene); groundMaterial.diffuseColor = new B.Color3(0.08, 0.11, 0.17); ground.material = groundMaterial;
                const anchors = createAnchors(B);
                for (const [name, position, hex] of [["Actor", anchors.actor, "#69c9ff"], ["Target", anchors.target, "#ff717a"]] as const) {
                    const body = B.MeshBuilder.CreateCapsule(`preview-${name}`, { height: 1.6, radius: 0.38 }, scene); body.position.copyFrom(position); body.position.y += 0.8;
                    const bodyMaterial = new B.StandardMaterial(`preview-${name}-material`, scene); bodyMaterial.diffuseColor = B.Color3.FromHexString(hex); bodyMaterial.emissiveColor = bodyMaterial.diffuseColor.scale(0.35); body.material = bodyMaterial;
                }
                const all: any[] = [];
                for (let index = 0; index < profiles.length; index++) {
                    const profile = normalizeProfile(profiles[index]);
                    const anchorPoint = (which: "origin" | "destination") => {
                        const config = profile[which], base = anchors.points[config?.anchor ?? (which === "origin" ? "right-hand" : "impact")];
                        const offset = config?.offset ?? [0, 0, 0]; return base.add(new B.Vector3(...offset));
                    };
                    const origin = anchorPoint("origin"), destination = anchorPoint("destination");
                    const startDelay = profile.timing?.startMs ?? 0;
                    const duration = Math.max(80, Math.min(profile.durationMs, (profile.timing?.endMs ?? profile.durationMs) - startDelay));
                    const startFrame = Math.max(0, Math.round(startDelay * 30 / 1000)), animationFrames = Math.max(3, Math.round(duration * 30 / 1000));
                    const endFrame = startFrame + animationFrames;
                    const radius = profile.dimensions?.radius ?? (0.35 + profile.intensity / 220);
                    const width = profile.dimensions?.width ?? radius * 2, height = profile.dimensions?.height ?? radius * 2, depth = profile.dimensions?.depth ?? radius * 2;
                    const primary = B.Color3.FromHexString(profile.primaryColor), secondary = B.Color3.FromHexString(profile.secondaryColor);
                    const material = new B.StandardMaterial(`preview-${index}-${profile.id}`, scene);
                    material.diffuseColor = primary; material.emissiveColor = primary.scale(0.45 + profile.intensity / 100); material.specularColor = secondary; material.disableLighting = true; material.alpha = Math.max(0.12, Math.min(0.96, profile.intensity / 100));
                    const secondaryMaterial = new B.StandardMaterial(`preview-secondary-${index}-${profile.id}`, scene);
                    secondaryMaterial.diffuseColor = secondary; secondaryMaterial.emissiveColor = secondary.scale(0.35 + profile.intensity / 115); secondaryMaterial.specularColor = primary; secondaryMaterial.disableLighting = true; secondaryMaterial.alpha = material.alpha;
                    const profileMeshes: any[] = [], importedMeshes: any[] = [];
                    const track = (mesh: any, at?: any, useSecondary = false) => { if (at) mesh.position.copyFrom(at); mesh.material = useSecondary ? secondaryMaterial : material; mesh.isPickable = false; profileMeshes.push(mesh); all.push(mesh); return mesh; };
                    const addEffectMeshes = () => {
                        switch (profile.type) {
                            case "beam": {
                                const beam = track(B.MeshBuilder.CreateCylinder(`preview-beam-${index}`, { height: 1, diameter: Math.max(0.035, width * 0.08), tessellation: 12 }, scene)); aimCylinder(B, beam, origin, destination);
                                const core = track(B.MeshBuilder.CreateCylinder(`preview-beam-core-${index}`, { height: 1, diameter: Math.max(0.02, width * 0.03), tessellation: 10 }, scene), undefined, true); aimCylinder(B, core, origin, destination); break;
                            }
                            case "projectile": {
                                const projectile = track(B.MeshBuilder.CreateSphere(`preview-projectile-${index}`, { diameter: width, segments: 12 }, scene), origin);
                                const glow = track(B.MeshBuilder.CreateSphere(`preview-projectile-glow-${index}`, { diameter: width * 1.55, segments: 10 }, scene), origin, true);
                                for (const mesh of [projectile, glow]) { const travel = new B.Animation(`preview-projectile-travel-${index}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3); travel.setKeys([{ frame: 0, value: origin }, { frame: animationFrames, value: destination }]); scene.beginDirectAnimation(mesh, [travel], 0, animationFrames, false); } break;
                            }
                            case "force-field": {
                                const shell = profile.shape === "cube" ? B.MeshBuilder.CreateBox(`preview-force-field-${index}`, { width: width || radius * 2.7, height: height || radius * 2.7, depth: depth || radius * 2.7 }, scene) : B.MeshBuilder.CreateSphere(`preview-force-field-${index}`, { diameter: radius * 2.7, segments: 18 }, scene);
                                track(shell, profile.origin?.anchor === "target" ? destination : origin); material.alpha = Math.min(0.38, material.alpha); break;
                            }
                            case "construct": {
                                const construct = profile.shape === "sphere" ? B.MeshBuilder.CreateSphere(`preview-construct-${index}`, { diameter: width, segments: 16 }, scene)
                                    : profile.shape === "ring" ? B.MeshBuilder.CreateTorus(`preview-construct-${index}`, { diameter: width, thickness: Math.max(0.035, radius * 0.12), tessellation: 24 }, scene)
                                    : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-construct-${index}`, { diameter: width, height, tessellation: 16 }, scene)
                                    : B.MeshBuilder.CreateBox(`preview-construct-${index}`, { width, height, depth }, scene);
                                track(construct, destination); if (profile.shape !== "sphere" && profile.shape !== "ring") construct.position.y += height * 0.5; break;
                            }
                            case "chains": {
                                const count = Math.max(3, Math.min(12, Math.ceil(B.Vector3.Distance(origin, destination) * 2)));
                                for (let i = 0; i < count; i++) { const link = track(B.MeshBuilder.CreateTorus(`preview-chain-${index}-${i}`, { diameter: radius * 1.25, thickness: radius * 0.28, tessellation: 8 }, scene), B.Vector3.Lerp(origin, destination, (i + 0.5) / count), i % 2 === 1); link.rotation.x = Math.PI / 2; if (i % 2) link.rotation.y = Math.PI / 2; } break;
                            }
                            case "aura": {
                                const aura = profile.shape === "ring" ? B.MeshBuilder.CreateTorus(`preview-aura-${index}`, { diameter: radius * 2.8, thickness: Math.max(0.035, radius * 0.1), tessellation: 24 }, scene)
                                    : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-aura-${index}`, { diameter: width, height: height * 2.8, tessellation: 16 }, scene)
                                    : B.MeshBuilder.CreateSphere(`preview-aura-${index}`, { diameter: radius * 2.8, segments: 16 }, scene);
                                track(aura, origin); if (profile.shape === "column") aura.position.y += height * 1.4; material.alpha = Math.min(0.32, material.alpha); break;
                            }
                            case "shockwave": case "impact": {
                                const effect = profile.shape === "sphere" ? B.MeshBuilder.CreateSphere(`preview-impact-${index}`, { diameter: radius * 2, segments: 16 }, scene)
                                    : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-impact-${index}`, { diameter: width, height, tessellation: 20 }, scene)
                                    : profile.shape === "cube" ? B.MeshBuilder.CreateBox(`preview-impact-${index}`, { width, height, depth }, scene)
                                    : profile.shape === "disc" ? B.MeshBuilder.CreateCylinder(`preview-impact-${index}`, { diameter: radius * 2, height: Math.max(0.05, depth * 0.08), tessellation: 28 }, scene)
                                    : B.MeshBuilder.CreateTorus(`preview-impact-${index}`, { diameter: radius * 2, thickness: Math.max(0.035, radius * 0.1), tessellation: 28 }, scene);
                                const at = profile.type === "shockwave" ? origin : destination; track(effect, at); effect.position.y = Math.max(0.12, effect.position.y); break;
                            }
                        }
                    };
                    const animate = (meshes: any[]) => {
                        const endScale = profile.animationCue === "pulse" ? 1.12 : profile.animationCue === "rise" ? 1.65 : 1.5;
                        for (const mesh of meshes) {
                            const baseScale = mesh.scaling.clone(), pulse = new B.Animation(`preview-scale-${index}-${mesh.name}`, "scaling", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                            const staticScale = ["fade", "travel", "orbit", "flicker"].includes(profile.animationCue ?? "");
                            pulse.setKeys(staticScale ? [{ frame: 0, value: baseScale }, { frame: startFrame, value: baseScale }, { frame: endFrame, value: baseScale }]
                                : [{ frame: 0, value: baseScale.scale(0.55) }, { frame: startFrame, value: baseScale.scale(0.55) }, { frame: startFrame + Math.floor(animationFrames * 0.72), value: baseScale.scale(endScale) }, { frame: endFrame, value: baseScale.scale(endScale * 1.08) }]);
                            const fade = new B.Animation(`preview-fade-${index}-${mesh.name}`, "visibility", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                            fade.setKeys(profile.animationCue === "flicker" ? [{ frame: 0, value: 0 }, { frame: startFrame, value: 0 }, { frame: startFrame + 2, value: 1 }, { frame: startFrame + 5, value: 0.18 }, { frame: startFrame + 8, value: 1 }, { frame: startFrame + 11, value: 0.25 }, { frame: endFrame, value: 0 }]
                                : [{ frame: 0, value: 0 }, { frame: startFrame, value: 0 }, { frame: startFrame + Math.min(3, animationFrames), value: 1 }, { frame: endFrame, value: 0 }]);
                            mesh.visibility = 0; const animations = [pulse, fade];
                            if (profile.animationCue === "orbit") { const rotation = new B.Animation(`preview-orbit-${index}-${mesh.name}`, "rotation.y", 30, B.Animation.ANIMATIONTYPE_FLOAT); rotation.setKeys([{ frame: 0, value: mesh.rotation.y }, { frame: startFrame, value: mesh.rotation.y }, { frame: endFrame, value: mesh.rotation.y + Math.PI * 2 }]); animations.push(rotation); }
                            scene.beginDirectAnimation(mesh, animations, 0, endFrame, false);
                        }
                    };
                    const start = async () => {
                        if (profile.modelUrl?.trim()) {
                            try {
                                const url = new URL(profile.modelUrl), file = url.pathname.split("/").pop();
                                if (!file) throw new Error("Model URL has no file name");
                                const imported = await B.SceneLoader.ImportMeshAsync("", url.href.slice(0, url.href.lastIndexOf("/") + 1), decodeURIComponent(file) + url.search, scene);
                                if (cancelled || scene.isDisposed) { imported.meshes.forEach((mesh: any) => mesh.dispose()); return; }
                                importedMeshes.push(...imported.meshes); imported.meshes.forEach((mesh: any) => { mesh.isPickable = false; all.push(mesh); });
                                const root = imported.meshes.find((mesh: any) => !mesh.parent);
                                if (root) {
                                    root.position.copyFrom(profile.type === "projectile" || profile.type === "beam" ? origin : destination); root.scaling.scaleInPlace(radius);
                                    if (profile.type === "projectile") { const travel = new B.Animation(`preview-model-travel-${index}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3); travel.setKeys([{ frame: 0, value: origin }, { frame: animationFrames, value: destination }]); scene.beginDirectAnimation(root, [travel], 0, animationFrames, false); }
                                }
                            } catch {
                                if (cancelled || scene.isDisposed) return;
                                track(B.MeshBuilder.CreateSphere(`preview-model-fallback-${index}`, { diameter: width, segments: 12 }, scene), profile.type === "projectile" || profile.type === "beam" ? origin : destination);
                                setMessage(`${profile.name}: imported model unavailable; showing the battle renderer's spherical fallback.`);
                            }
                        } else { addEffectMeshes(); animate(profileMeshes); }
                        const cleanup = window.setTimeout(() => { profileMeshes.forEach((mesh: any) => { if (!mesh.isDisposed()) mesh.dispose(); }); importedMeshes.forEach((mesh: any) => { if (!mesh.isDisposed()) mesh.dispose(); }); material.dispose(); secondaryMaterial.dispose(); }, duration);
                        timers.push(cleanup);
                    };
                    const delay = window.setTimeout(() => { void start(); }, startDelay); timers.push(delay);
                }
                if (cancelled) { scene.dispose(); engine.dispose(); return; }
                setMessage(`3D sequence preview · ${profiles.length} visual${profiles.length === 1 ? "" : "s"} · drag to orbit`);
                engine.runRenderLoop(() => { if (scene && !scene.isDisposed) scene.render(); });
                const resize = () => engine?.resize(); window.addEventListener("resize", resize); removeResize = () => window.removeEventListener("resize", resize);
            } catch (error) { if (!cancelled) setMessage(error instanceof Error ? error.message : "3D preview failed"); }
        };
        void run();
        return () => { cancelled = true; removeResize?.(); timers.forEach(timer => window.clearTimeout(timer)); if (scene && !scene.isDisposed) scene.dispose(); if (engine) engine.dispose(); };
    }, [profiles, replay]);
    return <div className="overflow-hidden rounded-lg border bg-black"><div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs text-white"><strong>3D ACTION PREVIEW</strong><button type="button" onClick={() => setReplay(value => value + 1)} className="rounded border border-white/20 px-2 py-1">Replay</button></div><canvas ref={canvas} className="block aspect-video w-full" style={{ minHeight: 240 }} /><p className="px-3 py-2 text-xs text-muted-foreground" role="status">{message}</p></div>;
}
