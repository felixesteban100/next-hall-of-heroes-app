import { DEFAULT_ENVIRONMENT_IDENTITY, DEFAULT_REALTIME_ENVIRONMENT } from "./defaults";
import { sanitizeMission } from "./mission";
import {
  REALTIME_ENVIRONMENT_KIND,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  type ArenaBounds,
  type EnvironmentAvailability,
  type EnvironmentIdentityInput,
  type EnvironmentStatus,
  type RealtimeEnvironmentGroup,
  type LegacyEnvironmentAsset,
  type LegacyHexArchive,
  type LegacyV2Archive,
  type PublicEnvironmentV3,
  type RealtimeEnvironmentDefinition,
  type RealtimeEnvironmentDocument,
  type RealtimeEnvironmentScenery,
  type RealtimeEnvironmentSurface,
  type RealtimePointLight,
  type RealtimeSpawnPoint,
  type SceneryCollider,
  type SurfaceKind,
  type Vec2Tuple,
  type Vec3Tuple,
} from "./types";
import {
  bool,
  clamp01,
  cloneValue,
  color,
  finite,
  isRecord,
  statusValue,
  text,
  vec2,
  vec3,
} from "./util";

const WEATHER_VALUES = ["clear", "rain", "snow", "fog", "storm"] as const;
const PARTICLE_VALUES = ["none", "dust", "embers", "snow", "rain"] as const;
const SURFACE_KINDS: SurfaceKind[] = ["road", "sidewalk", "curb", "marking", "patch", "other"];

function weatherValue(value: unknown, fallback: RealtimeEnvironmentDefinition["effects"]["weather"]) {
  return typeof value === "string" && (WEATHER_VALUES as readonly string[]).includes(value)
    ? (value as RealtimeEnvironmentDefinition["effects"]["weather"])
    : fallback;
}

function particleValue(value: unknown, fallback: RealtimeEnvironmentDefinition["effects"]["ambientParticles"]) {
  return typeof value === "string" && (PARTICLE_VALUES as readonly string[]).includes(value)
    ? (value as RealtimeEnvironmentDefinition["effects"]["ambientParticles"])
    : fallback;
}

function availabilityFromStatus(status: EnvironmentStatus, current: unknown): EnvironmentAvailability {
  if (current === "public" || current === "hidden") return current;
  return status === "published" ? "public" : "hidden";
}

function sanitizePolygonPoints(raw: unknown): Vec2Tuple[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(Array.isArray)
    .slice(0, 128)
    .map(point => vec2(point, [0, 0]))
    .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
}

function sanitizeBounds(arenaInput: Record<string, unknown>, boundaryRadius: number): ArenaBounds {
  const raw = isRecord(arenaInput.bounds) ? arenaInput.bounds : null;
  if (raw) {
    if (raw.shape === "circle") {
      return {
        shape: "circle",
        center: vec2(raw.center, [0, 0]),
        radius: finite(raw.radius, boundaryRadius, 3, 160),
      };
    }
    if (raw.shape === "rect") {
      return {
        shape: "rect",
        center: vec2(raw.center, [0, 0]),
        width: finite(raw.width, 28, 3, 400),
        depth: finite(raw.depth, 28, 3, 400),
        rotation: finite(raw.rotation, 0, -Math.PI * 4, Math.PI * 4),
      };
    }
    if (raw.shape === "polygon") {
      const points = sanitizePolygonPoints(raw.points);
      if (points.length >= 3) {
        return {
          shape: "polygon",
          center: vec2(raw.center, [0, 0]),
          points,
        };
      }
    }
  }
  // v2 documents have no bounds object. The old gameplay clamps were always
  // centred on world origin, so this exact circle preserves their behavior.
  return { shape: "circle", center: [0, 0], radius: boundaryRadius };
}

function sanitizeSurface(raw: unknown, index: number): RealtimeEnvironmentSurface | null {
  if (!isRecord(raw)) return null;
  const shape = raw.shape === "polygon" ? "polygon" : "rect";
  const base = {
    id: text(raw.id, `surface-${index + 1}`, 120),
    name: text(raw.name, `Surface ${index + 1}`, 200),
    kind: (typeof raw.kind === "string" && (SURFACE_KINDS as string[]).includes(raw.kind)
      ? raw.kind
      : "other") as SurfaceKind,
    presetId: text(raw.presetId, "", 80),
    enabled: bool(raw.enabled, true),
    layer: finite(raw.layer, finite(raw.drawOrder, index, -100, 100), -100, 100),
    elevation: finite(raw.elevation, 0, -5, 50),
    thickness: finite(raw.thickness, 0.04, 0.001, 5),
    color: color(raw.color, "#23262d"),
    textureUrl: text(raw.textureUrl, "", 2000),
    textureScale: finite(raw.textureScale, 1, 0.01, 100),
    metallic: clamp01(raw.metallic, 0),
    roughness: clamp01(raw.roughness, 0.85),
    emissiveColor: color(raw.emissiveColor, "#000000"),
    emissiveIntensity: finite(raw.emissiveIntensity, 0, 0, 10),
  };
  if (shape === "polygon") {
    const points = sanitizePolygonPoints(raw.points);
    if (points.length < 3) return null;
    return { ...base, shape: "polygon", center: vec2(raw.center, [0, 0]), points };
  }
  return {
    ...base,
    shape: "rect",
    center: vec2(raw.center, [0, 0]),
    width: finite(raw.width, 4, 0.01, 1000),
    depth: finite(raw.depth, 4, 0.01, 1000),
    rotation: finite(raw.rotation, 0, -Math.PI * 4, Math.PI * 4),
  };
}

function sanitizeColliderSource(
  collider: Record<string, unknown>,
  item: Record<string, unknown>,
  fallbackEnabled?: boolean,
): SceneryCollider {
  const legacyCollision = fallbackEnabled ?? bool(item.collision, false);
  const legacyRadius = finite(item.collisionRadius, 0.75, 0.01, 200);
  const shape = collider.shape === "box" || collider.shape === "polygon" ? collider.shape : "circle";
  const enabled = bool(collider.enabled, legacyCollision);
  const points = sanitizePolygonPoints(collider.points);
  return {
    enabled,
    shape,
    offset: vec2(collider.offset, [0, 0]),
    radius: finite(collider.radius, legacyRadius, 0.01, 200),
    width: finite(collider.width, 1, 0.01, 400),
    depth: finite(collider.depth, 1, 0.01, 400),
    points: shape === "polygon" ? (points.length >= 3 ? points : [[-1, -1], [1, -1], [1, 1], [-1, 1]]) : undefined,
    rotation: finite(collider.rotation, 0, -Math.PI * 4, Math.PI * 4),
    blocksMovement: bool(collider.blocksMovement, enabled),
  };
}

function sanitizeColliders(raw: Record<string, unknown>): SceneryCollider[] {
  const legacyCollision = bool(raw.collision, false);
  // v3 and older skipped colliders for invisible scenery. Keep that behavior
  // for old records that have no explicit collider array.
  const legacyVisibilityDisabled = raw.visible === false && !Array.isArray(raw.colliders);
  if (Array.isArray(raw.colliders)) {
    const list = raw.colliders
      .filter(isRecord)
      .slice(0, 16)
      .map(entry => sanitizeColliderSource(entry, raw));
    if (list.length) return list;
  }
  if (isRecord(raw.collider)) {
    return [sanitizeColliderSource(raw.collider, raw, legacyVisibilityDisabled ? false : undefined)];
  }
  return [
    {
      enabled: legacyVisibilityDisabled ? false : legacyCollision,
      shape: "circle",
      offset: [0, 0],
      radius: finite(raw.collisionRadius, 0.75, 0.01, 200),
      width: 1,
      depth: 1,
      rotation: 0,
      blocksMovement: legacyVisibilityDisabled ? false : legacyCollision,
    },
  ];
}

function sanitizeSceneryItem(raw: unknown, index: number): RealtimeEnvironmentScenery | null {
  if (!isRecord(raw)) return null;
  const url = text(raw.url, "", 2000);
  const kind = text(raw.kind, "prop", 60);
  const name = text(raw.name, `Scenery ${index + 1}`, 200);
  const colliders = sanitizeColliders(raw);
  const collider = colliders[0];
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === "string").map(tag => tag.trim()).filter(Boolean).slice(0, 24)
    : [];
  const snapMode = raw.snapMode === "ground" || raw.snapMode === "surface" || raw.snapMode === "none"
    ? raw.snapMode
    : "none";
  let scale: Vec3Tuple;
  if (Array.isArray(raw.scale)) {
    const parsed = vec3(raw.scale, [1, 1, 1]);
    scale = [
      finite(parsed[0], 1, 0.001, 1000),
      finite(parsed[1], 1, 0.001, 1000),
      finite(parsed[2], 1, 0.001, 1000),
    ];
  } else {
    const uniform = finite(raw.scale, 1, 0.001, 1000);
    scale = [uniform, uniform, uniform];
  }
  const collisionRadius = collider.radius ?? finite(raw.collisionRadius, 0.75, 0, 200);
  return {
    id: text(raw.id, `scenery-${index + 1}`, 120),
    name,
    kind,
    category: text(raw.category, kind, 60),
    layer: text(raw.layer, "default", 80),
    url,
    assetId: text(raw.assetId, "", 160),
    position: vec3(raw.position, [0, 0, 0]),
    rotation: vec3(raw.rotation, [0, 0, 0]),
    scale,
    visible: bool(raw.visible, true),
    editorHidden: bool(raw.editorHidden, false),
    locked: bool(raw.locked, false),
    tags,
    snapMode,
    groupId: text(raw.groupId, "", 120) || undefined,
    castShadows: bool(raw.castShadows, true),
    receiveShadows: bool(raw.receiveShadows, true),
    groundSnap: bool(raw.groundSnap, false),
    colliders,
    collider,
    collision: collider.enabled,
    collisionRadius,
    source: text(raw.source, "", 300),
    author: text(raw.author, "", 300),
    license: text(raw.license, "", 300),
    notes: text(raw.notes, "", 1000),
  };
}

function sanitizeSpawnPoints(raw: unknown, team: "hero" | "enemy"): RealtimeSpawnPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((entry, index) => ({
    id: text(entry.id, `${team}-spawn-${index + 1}`, 120),
    name: text(entry.name, `${team === "hero" ? "Hero" : "Enemy"} spawn ${index + 1}`, 160),
    team: entry.team === "hero" || entry.team === "enemy" ? entry.team : team,
    enabled: bool(entry.enabled, true),
    x: finite(entry.x, 0, -2000, 2000),
    z: finite(entry.z, 0, -2000, 2000),
    heading: finite(entry.heading, 0, -Math.PI * 4, Math.PI * 4),
  }));
}

function sanitizeGroups(raw: unknown): RealtimeEnvironmentGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).slice(0, 256).map((entry, index) => ({
    id: text(entry.id, `group-${index + 1}`, 120),
    name: text(entry.name, `Group ${index + 1}`, 160),
    parentGroupId: text(entry.parentGroupId, "", 120) || undefined,
    visible: bool(entry.visible, true),
    locked: bool(entry.locked, false),
  }));
}

function sanitizePointLight(raw: unknown, index: number): RealtimePointLight | null {
  if (!isRecord(raw)) return null;
  return {
    id: text(raw.id, `light-${index + 1}`, 120),
    name: text(raw.name, `Light ${index + 1}`, 200),
    enabled: bool(raw.enabled, true),
    position: vec3(raw.position, [0, 3, 0]),
    color: color(raw.color, "#ffd9a0"),
    intensity: finite(raw.intensity, 1.2, 0, 50),
    range: finite(raw.range, 8, 0.1, 100),
    castShadows: bool(raw.castShadows, false),
  };
}

/**
 * Sanitize a v2 or v3 realtime definition into canonical v3 shape. Missing
 * v3 fields receive defaults; all v2 fields keep their existing values.
 */
export function sanitizeRealtimeEnvironment(raw: unknown): RealtimeEnvironmentDefinition {
  const input = isRecord(raw) ? raw : {};
  const base = cloneValue(DEFAULT_REALTIME_ENVIRONMENT);
  const arenaInput = isRecord(input.arena) ? input.arena : {};
  const groundInput = isRecord(arenaInput.ground) ? arenaInput.ground : {};
  const boundaryInput = isRecord(arenaInput.boundary) ? arenaInput.boundary : {};
  const spawnsInput = isRecord(arenaInput.spawns) ? arenaInput.spawns : {};
  const atmosphereInput = isRecord(input.atmosphere) ? input.atmosphere : {};
  const skyInput = isRecord(atmosphereInput.sky) ? atmosphereInput.sky : {};
  const fogInput = isRecord(atmosphereInput.fog) ? atmosphereInput.fog : {};
  const lightingInput = isRecord(input.lighting) ? input.lighting : {};
  const effectsInput = isRecord(input.effects) ? input.effects : {};

  const groundShape = groundInput.shape === "polygon" ? "polygon" : groundInput.shape === "rect" ? "rect" : "circle";
  const groundPoints = sanitizePolygonPoints(groundInput.points);
  const radius = finite(boundaryInput.radius, base.arena.boundary.radius, 3, 160);
  const stageDiameter = finite(boundaryInput.stageDiameter, base.arena.boundary.stageDiameter, 2, 200);
  const bounds = sanitizeBounds(arenaInput, radius);
  const surfaces = Array.isArray(arenaInput.surfaces)
    ? arenaInput.surfaces
        .map((item, index) => sanitizeSurface(item, index))
        .filter((item): item is RealtimeEnvironmentSurface => Boolean(item))
        .slice(0, 400)
    : [];
  base.schemaVersion = REALTIME_ENVIRONMENT_SCHEMA_VERSION;
  base.kind = REALTIME_ENVIRONMENT_KIND;
  base.arena = {
    ground: {
      shape: groundShape,
      diameter: finite(groundInput.diameter, base.arena.ground.diameter, 2, 400),
      width: finite(groundInput.width, base.arena.ground.width, 2, 400),
      depth: finite(groundInput.depth, base.arena.ground.depth, 2, 400),
      points: groundShape === "polygon" ? groundPoints : [],
      thickness: finite(groundInput.thickness, base.arena.ground.thickness, 0.01, 10),
      color: color(groundInput.color, base.arena.ground.color),
      textureUrl: text(groundInput.textureUrl, "", 2000),
      textureScale: finite(groundInput.textureScale, base.arena.ground.textureScale, 0.01, 100),
      metallic: clamp01(groundInput.metallic, base.arena.ground.metallic),
      roughness: clamp01(groundInput.roughness, base.arena.ground.roughness),
      emissiveColor: color(groundInput.emissiveColor, base.arena.ground.emissiveColor),
      emissiveIntensity: finite(groundInput.emissiveIntensity, base.arena.ground.emissiveIntensity, 0, 10),
    },
    boundary: {
      radius: bounds.shape === "circle" ? bounds.radius : radius,
      stageDiameter: Math.max(stageDiameter, radius * 2),
      trimDiameter: finite(boundaryInput.trimDiameter, base.arena.boundary.trimDiameter, 2, 200),
      innerRingDiameter: finite(boundaryInput.innerRingDiameter, base.arena.boundary.innerRingDiameter, 0, 200),
      trimColor: color(boundaryInput.trimColor, base.arena.boundary.trimColor),
      trimEmissiveColor: color(boundaryInput.trimEmissiveColor, base.arena.boundary.trimEmissiveColor),
      showBoundary: bool(boundaryInput.showBoundary, base.arena.boundary.showBoundary),
      showInnerRing: bool(boundaryInput.showInnerRing, base.arena.boundary.showInnerRing),
      showSectorPads: bool(boundaryInput.showSectorPads, base.arena.boundary.showSectorPads),
      sectorPadRadius: finite(boundaryInput.sectorPadRadius, base.arena.boundary.sectorPadRadius, 0, 100),
      sectorPadDiameter: finite(boundaryInput.sectorPadDiameter, base.arena.boundary.sectorPadDiameter, 0.1, 50),
    },
    bounds,
    surfaces,
    spawns: {
      centerX: finite(spawnsInput.centerX, base.arena.spawns.centerX, -1000, 1000),
      centerZ: finite(spawnsInput.centerZ, base.arena.spawns.centerZ, -1000, 1000),
      heroFormationBack: finite(spawnsInput.heroFormationBack, base.arena.spawns.heroFormationBack, 0, 100),
      heroFormationSide: finite(spawnsInput.heroFormationSide, base.arena.spawns.heroFormationSide, 0, 100),
      enemySpawnDistance: finite(spawnsInput.enemySpawnDistance, base.arena.spawns.enemySpawnDistance, 0, 100),
      heroPoints: sanitizeSpawnPoints(spawnsInput.heroPoints, "hero").slice(0, 12),
      enemyPoints: sanitizeSpawnPoints(spawnsInput.enemyPoints, "enemy").slice(0, 32),
    },
  };
  base.atmosphere = {
    sky: {
      topColor: color(skyInput.topColor, base.atmosphere.sky.topColor),
      horizonColor: color(skyInput.horizonColor, base.atmosphere.sky.horizonColor),
      groundColor: color(skyInput.groundColor, base.atmosphere.sky.groundColor),
      sunIntensity: finite(skyInput.sunIntensity, base.atmosphere.sky.sunIntensity, 0, 10),
      cloudiness: clamp01(skyInput.cloudiness, base.atmosphere.sky.cloudiness),
      stars: bool(skyInput.stars, base.atmosphere.sky.stars),
      backgroundUrl: text(skyInput.backgroundUrl, "", 2000),
    },
    fog: {
      enabled: bool(fogInput.enabled, base.atmosphere.fog.enabled),
      mode: fogInput.mode === "linear" ? "linear" : "exponential",
      color: color(fogInput.color, base.atmosphere.fog.color),
      density: finite(fogInput.density, base.atmosphere.fog.density, 0, 2),
      start: finite(fogInput.start, base.atmosphere.fog.start, 0, 500),
      end: finite(fogInput.end, base.atmosphere.fog.end, 1, 2000),
    },
  };
  base.lighting = {
    exposure: finite(lightingInput.exposure, base.lighting.exposure, 0.05, 5),
    ambientIntensity: finite(lightingInput.ambientIntensity, base.lighting.ambientIntensity, 0, 5),
    ambientColor: color(lightingInput.ambientColor, base.lighting.ambientColor),
    ambientGroundColor: color(lightingInput.ambientGroundColor, base.lighting.ambientGroundColor),
    sunAzimuth: finite(lightingInput.sunAzimuth, base.lighting.sunAzimuth, -720, 720),
    sunElevation: finite(lightingInput.sunElevation, base.lighting.sunElevation, 0.1, 89.9),
    sunIntensity: finite(lightingInput.sunIntensity, base.lighting.sunIntensity, 0, 20),
    sunColor: color(lightingInput.sunColor, base.lighting.sunColor),
    fillIntensity: finite(lightingInput.fillIntensity, base.lighting.fillIntensity, 0, 10),
    fillColor: color(lightingInput.fillColor, base.lighting.fillColor),
    shadowIntensity: clamp01(lightingInput.shadowIntensity, base.lighting.shadowIntensity),
    shadowsEnabled: bool(lightingInput.shadowsEnabled, base.lighting.shadowsEnabled),
  };
  base.lights = Array.isArray(input.lights)
    ? input.lights
        .map((item, index) => sanitizePointLight(item, index))
        .filter((item): item is RealtimePointLight => Boolean(item))
        .slice(0, 64)
    : [];
  base.scenery = Array.isArray(input.scenery)
    ? input.scenery
        .map((item, index) => sanitizeSceneryItem(item, index))
        .filter((item): item is RealtimeEnvironmentScenery => Boolean(item))
        .slice(0, 1200)
    : [];
  base.groups = sanitizeGroups(input.groups);
  base.effects = {
    weather: weatherValue(effectsInput.weather, base.effects.weather),
    intensity: clamp01(effectsInput.intensity, base.effects.intensity),
    wind: finite(effectsInput.wind, base.effects.wind, -2, 2),
    lightning: bool(effectsInput.lightning, base.effects.lightning),
    ambientParticles: particleValue(effectsInput.ambientParticles, base.effects.ambientParticles),
    ambientParticleDensity: clamp01(effectsInput.ambientParticleDensity, base.effects.ambientParticleDensity),
  };
  base.mission = sanitizeMission(input.mission);
  return base;
}

export function legacyAssetList(raw: unknown): LegacyEnvironmentAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((asset, index) => {
    const position = Array.isArray(asset.position) ? asset.position : [];
    const rotation = Array.isArray(asset.rotation) ? asset.rotation : [];
    return {
      id: text(asset.id, `legacy-asset-${index + 1}`, 120),
      name: text(asset.name, `Asset ${index + 1}`, 200),
      kind: text(asset.kind, "prop", 60),
      url: text(asset.url, "", 2000),
      source: text(asset.source, "", 300),
      author: text(asset.author, "", 300),
      license: text(asset.license, "", 300),
      notes: text(asset.notes, "", 1000),
      position: position.map(value => finite(value, 0, -10000, 10000)),
      rotation: rotation.map(value => finite(value, 0, -10000, 10000)),
      scale: finite(asset.scale, 1, 0.001, 1000),
    };
  });
}

/** Compatibility projection consumed by the legacy hex battlefield route only. */
export function legacyCompatibilityFromRealtime(realtime: RealtimeEnvironmentDefinition): {
  sky: Record<string, unknown>;
  weather: Record<string, unknown>;
  lighting: Record<string, unknown>;
  assets: LegacyEnvironmentAsset[];
} {
  return {
    sky: {
      topColor: realtime.atmosphere.sky.topColor,
      horizonColor: realtime.atmosphere.sky.horizonColor,
      groundColor: realtime.atmosphere.sky.groundColor,
      sunIntensity: realtime.atmosphere.sky.sunIntensity,
      cloudiness: realtime.atmosphere.sky.cloudiness,
      stars: realtime.atmosphere.sky.stars,
    },
    weather: {
      type: realtime.effects.weather,
      intensity: realtime.effects.intensity,
      wind: realtime.effects.wind,
      lightning: realtime.effects.lightning,
    },
    lighting: {
      exposure: realtime.lighting.exposure,
      ambient: realtime.lighting.ambientIntensity,
      shadowIntensity: realtime.lighting.shadowIntensity,
      sunAzimuth: realtime.lighting.sunAzimuth,
      sunElevation: realtime.lighting.sunElevation,
    },
    assets: realtime.scenery.map(item => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      url: item.url,
      source: item.source,
      author: item.author,
      license: item.license,
      notes: item.notes,
      position: [...item.position],
      rotation: [...item.rotation],
      scale: item.scale[0],
    })),
  };
}

function readIdentity(raw: Record<string, unknown>): EnvironmentIdentityInput & { id: string } {
  const rawId = raw._id != null ? String(raw._id) : "";
  const id = text(raw.id, rawId, 200) || rawId;
  const status = statusValue(raw.status ?? (raw.published === false ? "draft" : "published"), "draft");
  return {
    id,
    slug: text(raw.slug, id, 200),
    name: text(raw.name, id || "Untitled arena", 200),
    description: text(raw.description, "", 4000),
    category: text(raw.category, "earth", 80),
    status,
    availability: availabilityFromStatus(status, raw.availability),
    thumbnail: text(raw.thumbnail ?? raw.thumbnailUrl, "", 2000),
  };
}

function readRevision(raw: Record<string, unknown>): number {
  const value = Number(raw.revision);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

function convertLegacyAssetsToScenery(
  assets: LegacyEnvironmentAsset[],
): RealtimeEnvironmentScenery[] {
  return assets
    .filter(asset => Boolean(asset.url))
    .map(asset => ({
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      category: asset.kind,
      layer: "default",
      url: asset.url,
      assetId: "",
      position: [
        asset.position[0] ?? 0,
        asset.position[1] ?? 0,
        asset.position[2] ?? 0,
      ] as Vec3Tuple,
      rotation: [
        asset.rotation[0] ?? 0,
        asset.rotation[1] ?? 0,
        asset.rotation[2] ?? 0,
      ] as Vec3Tuple,
      scale: [asset.scale, asset.scale, asset.scale] as Vec3Tuple,
      visible: true,
      editorHidden: false,
      locked: false,
      tags: [],
      snapMode: "none",
      castShadows: true,
      receiveShadows: true,
      groundSnap: false,
      colliders: [{
        enabled: false,
        shape: "circle",
        offset: [0, 0],
        radius: 0.75,
        width: 1,
        depth: 1,
        rotation: 0,
        blocksMovement: false,
      }],
      collider: {
        enabled: false,
        shape: "circle",
        offset: [0, 0],
        radius: 0.75,
        width: 1,
        depth: 1,
        rotation: 0,
        blocksMovement: false,
      },
      collision: false,
      collisionRadius: 0.75,
      source: asset.source,
      author: asset.author,
      license: asset.license,
      notes: asset.notes,
    }));
}

/**
 * Convert a legacy hex-era v1 document into canonical v3 in memory without
 * deleting or overwriting any legacy field. An explicit legacyHex archive
 * keeps obsolete hex-only configuration.
 */
export function convertLegacyEnvironment(raw: Record<string, unknown>): RealtimeEnvironmentDocument {
  const identity = readIdentity(raw);
  const realtime = cloneValue(DEFAULT_REALTIME_ENVIRONMENT);
  const oldSky = isRecord(raw.sky) ? raw.sky : {};
  const oldWeather = isRecord(raw.weather) ? raw.weather : {};
  const oldLighting = isRecord(raw.lighting) ? raw.lighting : {};
  const assets = legacyAssetList(raw.assets);

  const sky = {
    topColor: color(oldSky.topColor, realtime.atmosphere.sky.topColor),
    horizonColor: color(oldSky.horizonColor, realtime.atmosphere.sky.horizonColor),
    groundColor: color(oldSky.groundColor, realtime.atmosphere.sky.groundColor),
    sunIntensity: finite(oldSky.sunIntensity, realtime.lighting.sunIntensity, 0, 20),
    cloudiness: clamp01(oldSky.cloudiness, realtime.atmosphere.sky.cloudiness),
    stars: bool(oldSky.stars, false),
    backgroundUrl: "",
  };
  const weatherType = weatherValue(oldWeather.type, "clear");
  const lightning = bool(oldWeather.lightning, false);
  const intensity = clamp01(oldWeather.intensity, realtime.effects.intensity);
  const wind = finite(oldWeather.wind, realtime.effects.wind, -2, 2);
  const fogEnabled = weatherType === "fog";

  realtime.atmosphere = {
    sky,
    fog: {
      enabled: fogEnabled,
      mode: "exponential",
      color: sky.horizonColor,
      density: fogEnabled ? Math.min(0.08, 0.006 + intensity * 0.05) : 0.008,
      start: 18,
      end: 95,
    },
  };
  realtime.lighting = {
    exposure: finite(oldLighting.exposure, realtime.lighting.exposure, 0.05, 5),
    ambientIntensity: finite(oldLighting.ambient, realtime.lighting.ambientIntensity, 0, 5),
    ambientColor: realtime.lighting.ambientColor,
    ambientGroundColor: realtime.lighting.ambientGroundColor,
    sunAzimuth: finite(oldLighting.sunAzimuth, realtime.lighting.sunAzimuth, -720, 720),
    sunElevation: finite(oldLighting.sunElevation, realtime.lighting.sunElevation, 0.1, 89.9),
    sunIntensity: sky.sunIntensity,
    sunColor: realtime.lighting.sunColor,
    fillIntensity: realtime.lighting.fillIntensity,
    fillColor: realtime.lighting.fillColor,
    shadowIntensity: clamp01(oldLighting.shadowIntensity, realtime.lighting.shadowIntensity),
    shadowsEnabled: finite(oldLighting.shadowIntensity, 0.5, 0, 1) > 0.001,
  };
  realtime.effects = {
    weather: lightning && weatherType === "clear" ? "storm" : weatherType,
    intensity,
    wind,
    lightning,
    ambientParticles: "none",
    ambientParticleDensity: 0.25,
  };
  realtime.scenery = convertLegacyAssetsToScenery(assets);

  const archivedFields: LegacyHexArchive["fields"] = {};
  if (isRecord(raw.sky)) archivedFields.sky = { ...raw.sky };
  if (isRecord(raw.weather)) archivedFields.weather = { ...raw.weather };
  if (isRecord(raw.lighting)) archivedFields.lighting = { ...raw.lighting };
  if (Array.isArray(raw.assets)) archivedFields.assets = assets;

  const legacyHex: LegacyHexArchive | undefined = Object.keys(archivedFields).length
    ? {
        schemaVersion: 1,
        archivedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
        obsoleteHexOnlyFields: ["sky", "weather", "lighting", "assets"],
        fields: archivedFields,
      }
    : undefined;

  const archivedLegacyHex = isRecord(raw.legacyHex)
    ? (raw.legacyHex as unknown as LegacyHexArchive)
    : legacyHex;
  const compat = legacyCompatibilityFromRealtime(realtime);
  const doc: RealtimeEnvironmentDocument = {
    ...raw,
    ...identity,
    published: identity.status === "published" && identity.availability === "public",
    schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
    environmentKind: REALTIME_ENVIRONMENT_KIND,
    realtime,
    revision: readRevision(raw),
    ...compat,
    ...(archivedLegacyHex ? { legacyHex: archivedLegacyHex } : {}),
    ...(isRecord(raw.legacyV2) ? { legacyV2: raw.legacyV2 as unknown as LegacyV2Archive } : {}),
    ...(isRecord(raw.migration) ? { migration: raw.migration as unknown as RealtimeEnvironmentDocument["migration"] } : {}),
  };
  return doc;
}

/**
 * Read v1, v2 or v3 documents and return canonical v3 in memory. This function
 * never writes to the database.
 */
export function normalizeRealtimeEnvironmentDocument(raw: unknown): RealtimeEnvironmentDocument {
  const record = isRecord(raw) ? raw : {};
  if (!isRecord(record.realtime)) return convertLegacyEnvironment(record);

  const identity = readIdentity(record);
  const realtime = sanitizeRealtimeEnvironment(record.realtime);
  const compat = legacyCompatibilityFromRealtime(realtime);
  const archivedLegacyV2 = isRecord(record.legacyV2)
    ? (record.legacyV2 as unknown as LegacyV2Archive)
    : undefined;
  const doc: RealtimeEnvironmentDocument = {
    ...record,
    ...identity,
    published: identity.status === "published" && identity.availability === "public",
    schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
    environmentKind: REALTIME_ENVIRONMENT_KIND,
    realtime,
    revision: readRevision(record),
    ...compat,
    ...(isRecord(record.legacyHex) ? { legacyHex: record.legacyHex as unknown as LegacyHexArchive } : {}),
    ...(archivedLegacyV2 ? { legacyV2: archivedLegacyV2 } : {}),
    ...(isRecord(record.migration)
      ? { migration: record.migration as unknown as RealtimeEnvironmentDocument["migration"] }
      : {}),
  };
  return doc;
}

/** Detect the schema version of a raw record before normalization. */
export function detectEnvironmentSchemaVersion(raw: unknown): 1 | 2 | 3 | 4 {
  const record = isRecord(raw) ? raw : {};
  if (record.schemaVersion === 4 || (isRecord(record.realtime) && record.realtime.schemaVersion === 4)) return 4;
  if (record.schemaVersion === 3 || (isRecord(record.realtime) && record.realtime.schemaVersion === 3)) return 3;
  if (isRecord(record.realtime)) return 2;
  return 1;
}

/** Build the public projection. Archives, drafts and admin metadata are excluded. */
export function publicEnvironmentFromDocument(doc: RealtimeEnvironmentDocument): PublicEnvironmentV3 | null {
  if (doc.status !== "published" || doc.availability !== "public") return null;
  return {
    id: doc.id,
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    category: doc.category,
    thumbnail: doc.thumbnail ?? "",
    status: "published",
    availability: "public",
    schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
    environmentKind: REALTIME_ENVIRONMENT_KIND,
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : null,
    publishedAt: typeof doc.publishedAt === "string"
      ? doc.publishedAt
      : typeof doc.updatedAt === "string" ? doc.updatedAt : null,
    realtime: doc.realtime,
  };
}

export function createDefaultRealtimeEnvironmentDocument(): RealtimeEnvironmentDocument {
  const realtime = cloneValue(DEFAULT_REALTIME_ENVIRONMENT);
  const compat = legacyCompatibilityFromRealtime(realtime);
  return {
    id: "default-realtime-arena",
    slug: "default-realtime-arena",
    name: "Default real-time arena",
    description: "Built-in fallback arena used when no published environment is available.",
    category: "earth",
    status: "published",
    availability: "public",
    published: true,
    thumbnail: "",
    schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION,
    environmentKind: REALTIME_ENVIRONMENT_KIND,
    realtime,
    revision: 1,
    ...compat,
  };
}

export function createNewEnvironmentDocumentInput(): {
  identity: EnvironmentIdentityInput;
  realtime: RealtimeEnvironmentDefinition;
} {
  return {
    identity: { ...DEFAULT_ENVIRONMENT_IDENTITY },
    realtime: cloneValue(DEFAULT_REALTIME_ENVIRONMENT),
  };
}

export function sanitizeEnvironmentIdentity(
  raw: unknown,
  fallback: EnvironmentIdentityInput,
): EnvironmentIdentityInput {
  const input = isRecord(raw) ? raw : {};
  const status = statusValue(input.status, fallback.status);
  const rawSlug = text(input.slug, fallback.slug, 120);
  const slug = rawSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || fallback.slug;
  return {
    name: text(input.name, fallback.name, 200) || fallback.name,
    slug,
    description: text(input.description, fallback.description, 4000),
    category: text(input.category, fallback.category, 80) || "earth",
    status,
    availability: availabilityFromStatus(status, input.availability ?? fallback.availability),
    thumbnail: text(input.thumbnail, fallback.thumbnail, 2000),
  };
}

/** Check whether a document should be exposed by the public runtime feed. */
export function isEnvironmentAvailable(doc: RealtimeEnvironmentDocument): boolean {
  if (doc.status !== "published") return false;
  if (doc.availability === "hidden") return false;
  return true;
}

/**
 * Build a one-time archive of the original v2 record before a v3 save.
 * Existing archives are never replaced.
 */
export function buildLegacyV2Archive(
  raw: Record<string, unknown>,
  existing?: RealtimeEnvironmentDocument,
): LegacyV2Archive | undefined {
  if (existing?.legacyV2) return existing.legacyV2;
  if (!isRecord(raw.realtime)) return undefined;
  const topLevel: LegacyV2Archive["topLevel"] = {};
  if (isRecord(raw.sky)) topLevel.sky = cloneValue(raw.sky);
  if (isRecord(raw.weather)) topLevel.weather = cloneValue(raw.weather);
  if (isRecord(raw.lighting)) topLevel.lighting = cloneValue(raw.lighting);
  if (Array.isArray(raw.assets)) topLevel.assets = cloneValue(raw.assets);
  return {
    schemaVersion: 2,
    archivedAt: new Date().toISOString(),
    realtime: cloneValue(raw.realtime),
    topLevel,
  };
}
