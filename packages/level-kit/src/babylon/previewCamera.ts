import { Vector3, type ArcRotateCamera } from "@babylonjs/core";
import { boundsExtentRadius } from "../bounds";
import type { RealtimeEnvironmentDefinition } from "../types";

export type PreviewCameraView = "combat" | "overview" | "side" | "top";

export const PREVIEW_CAMERA_VIEWS: Array<{ id: PreviewCameraView; label: string }> = [
  { id: "combat", label: "Combat view" },
  { id: "overview", label: "Arena overview" },
  { id: "side", label: "Side" },
  { id: "top", label: "Top" },
];

/**
 * Shared preview camera framing. It uses arena bounds extents and the spawn
 * centre so Hall previews frame circle, rect and polygon levels consistently.
 */
export function applyPreviewCameraView(
  camera: ArcRotateCamera,
  view: PreviewCameraView,
  environment: RealtimeEnvironmentDefinition,
): void {
  const radius = Math.max(3, boundsExtentRadius(environment.arena.bounds));
  const center = environment.arena.bounds.center;
  const spawns = environment.arena.spawns;
  const target = new Vector3(spawns.centerX, 1.15, spawns.centerZ);
  // Keep the camera relative to the bounds center so off-centre levels stay framed.
  target.x = center[0] * 0.35 + spawns.centerX * 0.65;
  target.z = center[1] * 0.35 + spawns.centerZ * 0.65;
  camera.setTarget(target);
  // Rectangular street levels need a street-aligned, closer combat camera. A
  // diagonal overview radius puts the camera behind (or inside) corner blocks.
  const streetLevel = environment.arena.bounds.shape !== "circle" || radius > 20;
  switch (view) {
    case "overview":
      camera.alpha = 0.95;
      camera.beta = 1.05;
      camera.radius = Math.min(110, Math.max(16, radius * 1.55 + 4));
      break;
    case "side":
      camera.alpha = 0;
      camera.beta = 1.32;
      camera.radius = Math.min(100, Math.max(13, radius * 1.3 + 3));
      break;
    case "top":
      camera.alpha = 0;
      camera.beta = 0.16;
      camera.radius = Math.min(120, Math.max(15, radius * 1.45 + 3));
      break;
    case "combat":
    default:
      camera.alpha = streetLevel ? Math.PI / 2 - 0.16 : Math.PI / 2 - 0.55;
      camera.beta = 1.08;
      camera.radius = streetLevel
        ? Math.min(26, Math.max(12, radius * 0.36 + 2))
        : Math.min(32, Math.max(8, radius * 0.78 + 1));
      break;
  }
}
