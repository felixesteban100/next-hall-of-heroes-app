"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArcRotateCamera,
  Color3,
  Color4,
  Engine,
  HemisphericLight,
  MeshBuilder,
  Scene,
  SceneLoader,
  StandardMaterial,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";

export function proxyModelUrl(url: string): string {
  return url.trim() ? `/api/admin/model-proxy?url=${encodeURIComponent(url.trim())}` : "";
}

export function missionModelLabel(url: string, scale: number, rotation: number): string {
  if (!url.trim()) return "PLACEHOLDER RIG — no URL assigned (H3D uses labeled generic fallback)";
  return `Rig scale ${scale.toFixed(2)}× · yaw ${Math.round((rotation * 180) / Math.PI)}°`;
}

export function MissionModelPreview({
  url,
  name,
  scale,
  rotation,
  refreshKey = 0,
}: {
  url: string;
  name: string;
  scale: number;
  rotation: number;
  refreshKey?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<{ kind: "placeholder" | "loading" | "ready" | "error"; message: string }>({ kind: "placeholder", message: "" });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    let engine: Engine | null = null;
    let scene: Scene | null = null;
    try {
      engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, antialias: true });
      scene = new Scene(engine);
      const activeScene: Scene = scene;
      activeScene.clearColor = new Color4(0.05, 0.07, 0.1, 1);
      const camera = new ArcRotateCamera("mission-model-preview-camera", -Math.PI / 2 - 0.45, 1.2, 4.2, new Vector3(0, 0.95, 0), scene);
      camera.lowerRadiusLimit = 1.6;
      camera.upperRadiusLimit = 14;
      camera.wheelPrecision = 32;
      camera.fov = 0.72;
      camera.attachControl(canvas, true);
      const light = new HemisphericLight("mission-model-preview-light", new Vector3(0.3, 1, 0.2), scene);
      light.intensity = 1.15;
      light.groundColor = new Color3(0.16, 0.18, 0.22);
      const fill = new HemisphericLight("mission-model-preview-fill", new Vector3(-0.5, 0.4, -0.6), scene);
      fill.intensity = 0.4;

      const placeholder = () => {
        const root = new TransformNode("mission-model-placeholder", activeScene);
        const mat = new StandardMaterial("mission-model-placeholder-mat", activeScene);
        mat.diffuseColor = new Color3(0.28, 0.34, 0.42);
        mat.emissiveColor = new Color3(0.08, 0.1, 0.14);
        const accent = new StandardMaterial("mission-model-placeholder-accent", activeScene);
        accent.diffuseColor = new Color3(0.95, 0.55, 0.2);
        accent.emissiveColor = new Color3(0.3, 0.14, 0.03);
        const parts = [
          MeshBuilder.CreateCylinder("placeholder-torso", { height: 1.05 * scale, diameterTop: 0.56 * scale, diameterBottom: 0.46 * scale }, activeScene),
          MeshBuilder.CreateSphere("placeholder-head", { diameter: 0.38 * scale }, activeScene),
          MeshBuilder.CreateCylinder("placeholder-arm-l", { height: 0.8 * scale, diameter: 0.16 * scale }, activeScene),
          MeshBuilder.CreateCylinder("placeholder-arm-r", { height: 0.8 * scale, diameter: 0.16 * scale }, activeScene),
          MeshBuilder.CreateCylinder("placeholder-leg-l", { height: 0.8 * scale, diameter: 0.18 * scale }, activeScene),
          MeshBuilder.CreateCylinder("placeholder-leg-r", { height: 0.8 * scale, diameter: 0.18 * scale }, activeScene),
        ];
        parts[0].position.y = 1.15 * scale;
        parts[1].position.y = 1.88 * scale;
        parts[2].position.set(-0.42 * scale, 1.14 * scale, 0);
        parts[3].position.set(0.42 * scale, 1.14 * scale, 0);
        parts[4].position.set(-0.16 * scale, 0.4 * scale, 0);
        parts[5].position.set(0.16 * scale, 0.4 * scale, 0);
        parts.forEach((part, index) => {
          part.parent = root;
          part.material = index === 0 ? accent : mat;
        });
        root.rotation.y = rotation;
        camera.setTarget(new Vector3(0, 1.0 * scale, 0));
        camera.radius = 4.2 + scale;
        setState({ kind: "placeholder", message: "No rig URL assigned. This is a labeled placeholder, not a production character model." });
      };

      if (!url.trim()) {
        placeholder();
      } else {
        setState({ kind: "loading", message: "Loading rig model preview…" });
        const proxyUrl = proxyModelUrl(url);
        void (async () => {
          try {
            const validationResponse = await fetch(`${proxyUrl}&validate=1`, { cache: "no-store" });
            const validation = await validationResponse.json() as { ok?: boolean; format?: string; message?: string; error?: string };
            if (disposed) return;
            if (!validation.ok) throw new Error(validation.message ?? validation.error ?? "Model validation failed.");
            const pluginExtension = validation.format === "gltf" ? ".gltf" : ".glb";
            const result = await SceneLoader.ImportMeshAsync("", "", proxyUrl, activeScene, undefined, pluginExtension);
            if (disposed || activeScene.isDisposed) return;
            const meshes = result.meshes.filter(mesh => mesh.getTotalVertices() > 0);
            if (!meshes.length) throw new Error("The model contains no visible meshes.");
            const root = new TransformNode("mission-model-preview-root", activeScene);
            for (const mesh of result.meshes) {
              if (!mesh.parent) mesh.parent = root;
            }
            root.computeWorldMatrix(true);
            const bounds = root.getHierarchyBoundingVectors(true);
            const height = Math.max(0.01, bounds.max.y - bounds.min.y);
            const normalized = (1.8 * Math.max(0.1, scale)) / height;
            root.scaling.setAll(normalized);
            root.position.y = -bounds.min.y * normalized;
            root.rotation.y = rotation;
            camera.setTarget(new Vector3(0, 0.95 * Math.max(0.6, scale), 0));
            camera.radius = 4.0 + Math.max(0.6, scale) * 1.1;
            setState({ kind: "ready", message: `Model loaded · ${meshes.length} mesh${meshes.length === 1 ? "" : "es"} · ${(bounds.max.y - bounds.min.y).toFixed(2)} m source height` });
          } catch (error) {
            if (disposed) return;
            const message = error instanceof Error ? error.message : String(error);
            setState({ kind: "error", message: `Model failed to load: ${message}` });
          }
        })();
      }

      engine.runRenderLoop(() => {
        if (!disposed && scene) scene.render();
      });
      const resize = () => engine?.resize();
      window.addEventListener("resize", resize);
      resize();
      return () => {
        disposed = true;
        window.removeEventListener("resize", resize);
        try { scene?.dispose(); } catch { /* teardown */ }
        try { engine?.dispose(); } catch { /* teardown */ }
      };
    } catch (error) {
      return () => {
        disposed = true;
        try { scene?.dispose(); } catch { /* teardown */ }
        try { engine?.dispose(); } catch { /* teardown */ }
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, scale, rotation, refreshKey]);

  const badge = state.kind === "placeholder" ? "PLACEHOLDER RIG"
    : state.kind === "loading" ? "LOADING MODEL…"
      : state.kind === "error" ? "MODEL ERROR"
        : "RIG PREVIEW";
  return (
    <div className="overflow-hidden rounded border bg-black">
      <div className="flex items-center justify-between border-b border-white/10 px-2 py-1 text-[10px] text-white">
        <span className="font-semibold">{badge} · {name || "Unnamed"}</span>
        <span className={state.kind === "error" ? "text-red-300" : state.kind === "placeholder" ? "text-amber-300" : "text-emerald-300"}>{state.kind}</span>
      </div>
      <canvas ref={canvasRef} className="block h-[200px] w-full touch-none" />
      <div className="px-2 py-1 text-[10px] text-white/70">{state.message || missionModelLabel(url, scale, rotation)}</div>
    </div>
  );
}
