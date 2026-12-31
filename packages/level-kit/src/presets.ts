import type { RealtimeEnvironmentDefinition, RealtimeEnvironmentSurface, SurfaceKind } from "./types";

export type SurfacePreset = {
  id: string;
  label: string;
  kind: SurfaceKind;
  elevation: number;
  thickness: number;
  color: string;
  textureScale: number;
  metallic: number;
  roughness: number;
  emissiveColor: string;
  emissiveIntensity: number;
};

export const SURFACE_PRESETS: SurfacePreset[] = [
  { id: "asphalt", label: "Asphalt road", kind: "road", elevation: 0.01, thickness: 0.04, color: "#2a2d31", textureScale: 1, metallic: 0.04, roughness: 0.92, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "sidewalk", label: "Sidewalk concrete", kind: "sidewalk", elevation: 0.12, thickness: 0.12, color: "#8a8d90", textureScale: 1, metallic: 0.02, roughness: 0.88, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "curb", label: "Curb", kind: "curb", elevation: 0.14, thickness: 0.14, color: "#b9bdc0", textureScale: 1, metallic: 0.02, roughness: 0.8, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "crosswalk", label: "Crosswalk paint", kind: "marking", elevation: 0.03, thickness: 0.02, color: "#e8e8e2", textureScale: 1, metallic: 0, roughness: 0.78, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "lane-marking", label: "Lane marking", kind: "marking", elevation: 0.028, thickness: 0.018, color: "#d8b64a", textureScale: 1, metallic: 0, roughness: 0.7, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "plaza", label: "Plaza stone", kind: "other", elevation: 0.08, thickness: 0.08, color: "#77706a", textureScale: 1, metallic: 0.03, roughness: 0.85, emissiveColor: "#000000", emissiveIntensity: 0 },
  { id: "patch", label: "Road patch", kind: "patch", elevation: 0.012, thickness: 0.03, color: "#1f2225", textureScale: 1, metallic: 0.02, roughness: 0.95, emissiveColor: "#000000", emissiveIntensity: 0 },
];

export function surfacePresetById(id: string): SurfacePreset | undefined {
  return SURFACE_PRESETS.find(preset => preset.id === id);
}

export function applySurfacePreset(surface: RealtimeEnvironmentSurface, presetId: string): RealtimeEnvironmentSurface {
  const preset = surfacePresetById(presetId);
  if (!preset) return { ...surface, presetId };
  return {
    ...surface,
    presetId,
    kind: preset.kind,
    elevation: preset.elevation,
    thickness: preset.thickness,
    color: preset.color,
    textureScale: preset.textureScale,
    metallic: preset.metallic,
    roughness: preset.roughness,
    emissiveColor: preset.emissiveColor,
    emissiveIntensity: preset.emissiveIntensity,
  };
}

export type LightingPreset = {
  id: string;
  label: string;
  sky: RealtimeEnvironmentDefinition["atmosphere"]["sky"];
  fog: RealtimeEnvironmentDefinition["atmosphere"]["fog"];
  lighting: RealtimeEnvironmentDefinition["lighting"];
  effects: RealtimeEnvironmentDefinition["effects"];
};

const base = {
  sky: { topColor: "#16243d", horizonColor: "#314866", groundColor: "#101827", sunIntensity: 1, cloudiness: 0.15, stars: false, backgroundUrl: "" },
  fog: { enabled: false, mode: "exponential" as const, color: "#314866", density: 0.008, start: 18, end: 95 },
  lighting: { exposure: 1.05, ambientIntensity: 0.72, ambientColor: "#dcecff", ambientGroundColor: "#1c2433", sunAzimuth: 215, sunElevation: 48, sunIntensity: 1.55, sunColor: "#fff2db", fillIntensity: 0.55, fillColor: "#8cb8ff", shadowIntensity: 0.58, shadowsEnabled: true },
  effects: { weather: "clear" as const, intensity: 0.4, wind: 0.1, lightning: false, ambientParticles: "none" as const, ambientParticleDensity: 0.25 },
};

export const LIGHTING_PRESETS: LightingPreset[] = [
  { id: "clear-noon", label: "Clear noon", ...base },
  {
    id: "overcast",
    label: "Overcast day",
    sky: { ...base.sky, topColor: "#66788a", horizonColor: "#aeb9c2", groundColor: "#4c5359", sunIntensity: 0.6, cloudiness: 0.85 },
    fog: { ...base.fog, enabled: true, color: "#aeb9c2", density: 0.005, end: 220 },
    lighting: { ...base.lighting, ambientIntensity: 0.95, ambientColor: "#e5edf5", ambientGroundColor: "#51565c", sunIntensity: 0.85, sunColor: "#f1f3f5", shadowIntensity: 0.3 },
    effects: { ...base.effects, weather: "clear" },
  },
  {
    id: "golden-hour",
    label: "Golden hour",
    sky: { ...base.sky, topColor: "#37527c", horizonColor: "#f29b6b", groundColor: "#3a2b2d", sunIntensity: 1.4, cloudiness: 0.3 },
    fog: { ...base.fog, enabled: true, color: "#e7a37c", density: 0.004, end: 190 },
    lighting: { ...base.lighting, ambientIntensity: 0.55, ambientColor: "#ffe0bf", ambientGroundColor: "#2c2228", sunAzimuth: 250, sunElevation: 16, sunIntensity: 2.1, sunColor: "#ffb36b", fillIntensity: 0.35, fillColor: "#7a94c8", shadowIntensity: 0.72, shadowsEnabled: true },
    effects: { ...base.effects, weather: "clear" },
  },
  {
    id: "night",
    label: "Night", 
    sky: { ...base.sky, topColor: "#050914", horizonColor: "#14213a", groundColor: "#04060c", sunIntensity: 0.15, cloudiness: 0.1, stars: true },
    fog: { ...base.fog, enabled: true, color: "#0d172a", density: 0.012, end: 160 },
    lighting: { ...base.lighting, exposure: 1.1, ambientIntensity: 0.25, ambientColor: "#5d7bb0", ambientGroundColor: "#080b12", sunElevation: 35, sunIntensity: 0.25, sunColor: "#9bb8ff", fillIntensity: 0.18, fillColor: "#4b6cff", shadowIntensity: 0.4, shadowsEnabled: true },
    effects: { ...base.effects, weather: "clear" },
  },
  {
    id: "storm",
    label: "Storm",
    sky: { ...base.sky, topColor: "#1d2530", horizonColor: "#4d5a66", groundColor: "#181c21", sunIntensity: 0.3, cloudiness: 1 },
    fog: { ...base.fog, enabled: true, color: "#4d5a66", density: 0.012, end: 150 },
    lighting: { ...base.lighting, ambientIntensity: 0.6, ambientColor: "#c5d0dd", ambientGroundColor: "#242a31", sunElevation: 32, sunIntensity: 0.55, sunColor: "#dfe8f2", fillIntensity: 0.2, fillColor: "#7e93a8", shadowIntensity: 0.35, shadowsEnabled: true },
    effects: { weather: "storm", intensity: 0.8, wind: 0.6, lightning: true, ambientParticles: "rain", ambientParticleDensity: 0.45 },
  },
  {
    id: "alien",
    label: "Alien world",
    sky: { ...base.sky, topColor: "#1d0b35", horizonColor: "#a44bd6", groundColor: "#1a0f2b", sunIntensity: 0.9, cloudiness: 0.35, stars: true },
    fog: { ...base.fog, enabled: true, color: "#8e4bc2", density: 0.01, end: 140 },
    lighting: { ...base.lighting, exposure: 1.1, ambientIntensity: 0.65, ambientColor: "#d6b6ff", ambientGroundColor: "#2a1c3d", sunAzimuth: 130, sunElevation: 40, sunIntensity: 1.3, sunColor: "#ffd3f4", fillIntensity: 0.55, fillColor: "#6cf0d0", shadowIntensity: 0.5, shadowsEnabled: true },
    effects: { weather: "clear", intensity: 0.4, wind: 0.2, lightning: false, ambientParticles: "embers", ambientParticleDensity: 0.3 },
  },
  {
    id: "space",
    label: "Space",
    sky: { ...base.sky, topColor: "#03040a", horizonColor: "#080d1a", groundColor: "#020308", sunIntensity: 0.2, cloudiness: 0, stars: true },
    fog: { ...base.fog, enabled: false, color: "#080d1a", density: 0.002, end: 300 },
    lighting: { ...base.lighting, exposure: 1.2, ambientIntensity: 0.35, ambientColor: "#9db7ff", ambientGroundColor: "#080a10", sunElevation: 25, sunIntensity: 1.9, sunColor: "#ffffff", fillIntensity: 0.25, fillColor: "#5d7bff", shadowIntensity: 0.8, shadowsEnabled: true },
    effects: { weather: "clear", intensity: 0.2, wind: 0, lightning: false, ambientParticles: "dust", ambientParticleDensity: 0.15 },
  },
];

export function lightingPresetById(id: string): LightingPreset | undefined {
  return LIGHTING_PRESETS.find(preset => preset.id === id);
}

export function applyLightingPreset(environment: RealtimeEnvironmentDefinition, presetId: string): boolean {
  const preset = lightingPresetById(presetId);
  if (!preset) return false;
  environment.atmosphere.sky = { ...preset.sky };
  environment.atmosphere.fog = { ...preset.fog };
  environment.lighting = { ...preset.lighting };
  environment.effects = { ...preset.effects };
  return true;
}
