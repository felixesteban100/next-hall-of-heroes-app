/**
 * Canonical Heroes 3D level schema (v4).
 *
 * Coordinates use X/Z for the ground plane and Y for height. Units are metres
 * and radians. Heading follows the H3D convention:
 * forward = (sin(heading), cos(heading)).
 *
 * v4 is additive over v3. It adds editor metadata (groups, locks, editor
 * visibility, asset references), compound colliders and polygon ground. v3
 * documents are normalized into v4 in memory and are never rewritten by a read.
 *
 * This module is pure data types and contains no Babylon imports.
 */

import type { MissionDefinition } from "./mission";

export const REALTIME_ENVIRONMENT_SCHEMA_VERSION = 4;
export const REALTIME_ENVIRONMENT_KIND = "realtime-combat";
/** Public feed API version stays backward compatible. */
export const PUBLIC_ENVIRONMENT_API_VERSION = 1;

export type Vec2Tuple = [number, number];
export type Vec3Tuple = [number, number, number];
export type EnvironmentStatus = "published" | "draft" | "archived";
export type EnvironmentAvailability = "public" | "hidden";
export type WeatherType = "clear" | "rain" | "snow" | "fog" | "storm";
export type AmbientParticleType = "none" | "dust" | "embers" | "snow" | "rain";
export type SurfaceKind = "road" | "sidewalk" | "curb" | "marking" | "patch" | "other";
export type SnapMode = "none" | "ground" | "surface";
export type ColliderShape = "circle" | "box" | "polygon";
export type GroundShape = "circle" | "rect" | "polygon";

/** World-space XZ position helper used by gameplay and collision code. */
export type Vec2 = { x: number; z: number };

export type ArenaBounds =
  | { shape: "circle"; center: Vec2Tuple; radius: number }
  | { shape: "rect"; center: Vec2Tuple; width: number; depth: number; rotation: number }
  | { shape: "polygon"; center: Vec2Tuple; points: Vec2Tuple[] };

export type RealtimeEnvironmentSky = {
  topColor: string;
  horizonColor: string;
  groundColor: string;
  sunIntensity: number;
  cloudiness: number;
  stars: boolean;
  backgroundUrl: string;
};

export type RealtimeEnvironmentFog = {
  enabled: boolean;
  mode: "exponential" | "linear";
  color: string;
  density: number;
  start: number;
  end: number;
};

export type RealtimeEnvironmentLighting = {
  exposure: number;
  ambientIntensity: number;
  ambientColor: string;
  ambientGroundColor: string;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  sunColor: string;
  fillIntensity: number;
  fillColor: string;
  shadowIntensity: number;
  shadowsEnabled: boolean;
};

export type RealtimeEnvironmentGround = {
  shape: GroundShape;
  diameter: number;
  width: number;
  depth: number;
  /** World-space polygon points used when shape is polygon. */
  points?: Vec2Tuple[];
  thickness: number;
  color: string;
  textureUrl: string;
  textureScale: number;
  metallic: number;
  roughness: number;
  emissiveColor: string;
  emissiveIntensity: number;
};

export type RealtimeEnvironmentBoundary = {
  /** Legacy circular playable radius, mirrored from bounds for circle levels. */
  radius: number;
  stageDiameter: number;
  trimDiameter: number;
  innerRingDiameter: number;
  trimColor: string;
  trimEmissiveColor: string;
  showBoundary: boolean;
  showInnerRing: boolean;
  showSectorPads: boolean;
  sectorPadRadius: number;
  sectorPadDiameter: number;
};

export type RealtimeSpawnPoint = {
  id: string;
  name?: string;
  team?: "hero" | "enemy";
  enabled?: boolean;
  x: number;
  z: number;
  heading: number;
};

export type RealtimeEnvironmentSpawns = {
  centerX: number;
  centerZ: number;
  heroFormationBack: number;
  heroFormationSide: number;
  enemySpawnDistance: number;
  heroPoints: RealtimeSpawnPoint[];
  enemyPoints: RealtimeSpawnPoint[];
};

export type SceneryCollider = {
  enabled: boolean;
  shape: ColliderShape;
  /** Local XZ offset from the object origin, in metres before object scale. */
  offset: Vec2Tuple;
  /** Circle radius in local metres before object scale. */
  radius?: number;
  /** Box local X size before object scale. */
  width?: number;
  /** Box local Z size before object scale. */
  depth?: number;
  /** Convex polygon points in local metres before object scale. */
  points?: Vec2Tuple[];
  /** Extra local yaw offset in radians. Total yaw = object Y rotation + this value. */
  rotation?: number;
  blocksMovement: boolean;
};

export type RealtimeEnvironmentScenery = {
  id: string;
  name: string;
  kind: string;
  category: string;
  layer: string;
  url: string;
  /** Optional asset library record link. Runtime does not need the library. */
  assetId?: string;
  position: Vec3Tuple;
  rotation: Vec3Tuple;
  scale: Vec3Tuple;
  visible: boolean;
  /** Editor-only hide flag. It never disables gameplay collision. */
  editorHidden?: boolean;
  /** Editor-only lock flag. */
  locked?: boolean;
  tags?: string[];
  snapMode?: SnapMode;
  /** Optional group membership id. Runtime uses world transforms. */
  groupId?: string;
  castShadows: boolean;
  receiveShadows: boolean;
  groundSnap: boolean;
  /** Compound colliders. Legacy `collider` mirrors the first item. */
  colliders?: SceneryCollider[];
  collider: SceneryCollider;
  /** Legacy v2 mirrors retained for compatibility. */
  collision: boolean;
  collisionRadius: number;
  source: string;
  author: string;
  license: string;
  notes: string;
};

export type RealtimeEnvironmentGroup = {
  id: string;
  name: string;
  parentGroupId?: string;
  visible: boolean;
  locked: boolean;
};

export type SurfaceShape =
  | { shape: "rect"; center: Vec2Tuple; width: number; depth: number; rotation: number }
  | { shape: "polygon"; center: Vec2Tuple; points: Vec2Tuple[] };

export type RealtimeEnvironmentSurface = SurfaceShape & {
  id: string;
  name: string;
  kind: SurfaceKind;
  presetId?: string;
  enabled: boolean;
  layer: number;
  elevation: number;
  thickness: number;
  color: string;
  textureUrl: string;
  textureScale: number;
  metallic: number;
  roughness: number;
  emissiveColor: string;
  emissiveIntensity: number;
};

export type RealtimePointLight = {
  id: string;
  name: string;
  enabled: boolean;
  position: Vec3Tuple;
  color: string;
  intensity: number;
  range: number;
  castShadows: boolean;
};

export type RealtimeEnvironmentEffects = {
  weather: WeatherType;
  intensity: number;
  wind: number;
  lightning: boolean;
  ambientParticles: AmbientParticleType;
  ambientParticleDensity: number;
};

export type RealtimeEnvironmentAtmosphere = {
  sky: RealtimeEnvironmentSky;
  fog: RealtimeEnvironmentFog;
};

export type RealtimeEnvironmentArena = {
  ground: RealtimeEnvironmentGround;
  boundary: RealtimeEnvironmentBoundary;
  bounds: ArenaBounds;
  surfaces: RealtimeEnvironmentSurface[];
  spawns: RealtimeEnvironmentSpawns;
};

export type RealtimeEnvironmentDefinition = {
  schemaVersion: typeof REALTIME_ENVIRONMENT_SCHEMA_VERSION;
  kind: typeof REALTIME_ENVIRONMENT_KIND;
  arena: RealtimeEnvironmentArena;
  atmosphere: RealtimeEnvironmentAtmosphere;
  lighting: RealtimeEnvironmentLighting;
  lights: RealtimePointLight[];
  scenery: RealtimeEnvironmentScenery[];
  groups: RealtimeEnvironmentGroup[];
  effects: RealtimeEnvironmentEffects;
  /** Optional mission/encounter authoring data. Absent on legacy documents. */
  mission?: MissionDefinition;
};

export type LegacyEnvironmentAsset = {
  id: string;
  name: string;
  kind: string;
  url: string;
  source: string;
  author: string;
  license: string;
  notes: string;
  position: number[];
  rotation: number[];
  scale: number;
};

export type LegacyHexArchive = {
  schemaVersion: 1;
  archivedAt: string;
  obsoleteHexOnlyFields: string[];
  fields: {
    sky?: Record<string, unknown>;
    weather?: Record<string, unknown>;
    lighting?: Record<string, unknown>;
    assets?: LegacyEnvironmentAsset[];
  };
};

/**
 * Exact copy of a v2 document before its first explicit v3/v4 save. This
 * archive is written once by Hall and is never modified or exposed publicly.
 */
export type LegacyV2Archive = {
  schemaVersion: 2;
  archivedAt: string;
  realtime: Record<string, unknown>;
  topLevel: {
    sky?: Record<string, unknown>;
    weather?: Record<string, unknown>;
    lighting?: Record<string, unknown>;
    assets?: unknown[];
  };
};

export type EnvironmentMigrationMetadata = {
  migrationId: string;
  fromSchemaVersion: number;
  toSchemaVersion: number;
  migratedAt: string;
  backupCollection: string;
  sourceHash: string;
  originalUpdatedAt: string | null;
};

export type EnvironmentIdentityInput = {
  name: string;
  slug: string;
  description: string;
  category: string;
  status: EnvironmentStatus;
  availability: EnvironmentAvailability;
  thumbnail: string;
};

export type RealtimeEnvironmentDocument = {
  _id?: unknown;
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  status: EnvironmentStatus;
  availability: EnvironmentAvailability;
  published: boolean;
  thumbnail: string;
  schemaVersion: typeof REALTIME_ENVIRONMENT_SCHEMA_VERSION;
  environmentKind: typeof REALTIME_ENVIRONMENT_KIND;
  realtime: RealtimeEnvironmentDefinition;
  revision: number;
  createdAt?: string;
  updatedAt?: string;
  publishedAt?: string;
  legacyHex?: LegacyHexArchive;
  legacyV2?: LegacyV2Archive;
  migration?: EnvironmentMigrationMetadata;
  /** Compatibility projection for the legacy hex battlefield only. */
  sky?: Record<string, unknown>;
  weather?: Record<string, unknown>;
  lighting?: Record<string, unknown>;
  assets?: LegacyEnvironmentAsset[];
  [key: string]: unknown;
};

/** Public API document. Contains no drafts, archives or admin metadata. */
export type PublicEnvironmentV3 = {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  thumbnail: string;
  status: "published";
  availability: "public";
  schemaVersion: typeof REALTIME_ENVIRONMENT_SCHEMA_VERSION;
  environmentKind: typeof REALTIME_ENVIRONMENT_KIND;
  updatedAt: string | null;
  publishedAt: string | null;
  realtime: RealtimeEnvironmentDefinition;
};

export type PublicEnvironmentFeed = {
  apiVersion: typeof PUBLIC_ENVIRONMENT_API_VERSION;
  schemaVersion: typeof REALTIME_ENVIRONMENT_SCHEMA_VERSION;
  environments: PublicEnvironmentV3[];
};

export type ValidationIssue = {
  path: string;
  message: string;
  severity: "error" | "warning";
};
