import { isPointInsideBounds } from "./bounds";
import { collidersFromDefinition, isCircleBlocked, type Collider2D } from "./collision";
import {
  buildNavigationGrid,
  findGridPath,
  isGridWalkable,
  worldToGrid,
  type NavigationGrid,
} from "./navigation";
import {
  REALTIME_ENVIRONMENT_KIND,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  type RealtimeEnvironmentDefinition,
  type Vec2Tuple,
} from "./types";
import { bool, clamp01, cloneValue, color, finite, isRecord, text, vec2 } from "./util";

export type MissionDifficulty = "easy" | "normal" | "hard" | "nightmare";
export type MissionAbilityId =
  | "power-strike"
  | "burn-strike"
  | "stun-slam"
  | "slow-field"
  | "knockback"
  | "regeneration"
  | "armor-plating";

export type MissionAbilityDefinition = {
  id: MissionAbilityId;
  label: string;
  description: string;
};

/** Abilities executed by H3D using its existing damage, status and knockback systems. */
export const MISSION_ABILITY_CATALOG: MissionAbilityDefinition[] = [
  { id: "power-strike", label: "Power Strike", description: "Next attack deals 60% bonus damage." },
  { id: "burn-strike", label: "Burn Strike", description: "Attacks apply the existing Burn status." },
  { id: "stun-slam", label: "Stun Slam", description: "Heavy hit can apply the existing Stun status." },
  { id: "slow-field", label: "Slow Field", description: "Attacks apply the existing Slow status." },
  { id: "knockback", label: "Knockback", description: "Attacks stagger the hero with the existing Stun status." },
  { id: "regeneration", label: "Regeneration", description: "Recovers 3% maximum health per second while alive." },
  { id: "armor-plating", label: "Armor Plating", description: "Adds 50% effective defense while alive." },
];

export type MissionBossPhase = {
  id: string;
  name: string;
  /** Fraction of maximum health (0..1) at or below which this phase starts. */
  healthThreshold: number;
  abilities: MissionAbilityId[];
  damageMultiplier: number;
  defenseMultiplier: number;
  moveSpeedMultiplier: number;
  attackCooldownMultiplier: number;
  dialogue: string;
};

export type MissionBoss = {
  id: string;
  name: string;
  title: string;
  rigModelUrl: string;
  modelScale: number;
  /** Extra yaw correction in radians applied by the editor/runtime presentation. */
  modelRotation: number;
  health: number;
  startingHealth: number;
  damage: number;
  defense: number;
  moveSpeed: number;
  turnRate: number;
  radius: number;
  detectionRange: number;
  attackRange: number;
  attackCooldown: number;
  attackStartup: number;
  attackActive: number;
  attackRecovery: number;
  abilities: MissionAbilityId[];
  difficulty: MissionDifficulty;
  position: Vec2Tuple;
  heading: number;
  phases: MissionBossPhase[];
  patrolRouteId: string;
  activeFromStart: boolean;
  waveId: string;
  defeatCondition: "on-defeat" | "on-all-enemies";
  completionBehavior: "complete-mission" | "unlock-wave" | "unlock-objective";
  nextWaveId: string;
  notes: string;
};

export type MissionEnemyType = {
  id: string;
  name: string;
  role: "minion" | "elite" | "ranged" | "brute";
  rigModelUrl: string;
  modelScale: number;
  modelRotation: number;
  health: number;
  startingHealth: number;
  damage: number;
  defense: number;
  moveSpeed: number;
  turnRate: number;
  radius: number;
  detectionRange: number;
  attackRange: number;
  attackCooldown: number;
  attackStartup: number;
  attackActive: number;
  attackRecovery: number;
  abilities: MissionAbilityId[];
  aiBehavior: "chase" | "guard" | "patrol";
  patrolRouteId: string;
  spawnGroupId: string;
  description: string;
};

export type MissionEnemyPlacement = {
  id: string;
  name: string;
  enemyTypeId: string;
  spawnGroupId: string;
  waveId: string;
  x: number;
  z: number;
  heading: number;
  patrolRouteId: string;
};

export type MissionSpawnZone = {
  id: string;
  name: string;
  center: Vec2Tuple;
  radius: number;
  color: string;
  enemyTypeIds: string[];
  defaultCount: number;
  notes: string;
};

export type MissionSpawnGroup = {
  id: string;
  name: string;
  zoneId: string;
  enemyTypeId: string;
  count: number;
  heading: number;
  spawnDelaySeconds: number;
  notes: string;
};

export type MissionWaveTriggerType =
  | "mission-start"
  | "wave-cleared"
  | "timer"
  | "enter-zone"
  | "boss-hp-below"
  | "objective-complete";

export type MissionWave = {
  id: string;
  name: string;
  order: number;
  enabled: boolean;
  triggerType: MissionWaveTriggerType;
  triggerDelaySeconds: number;
  triggerZoneId: string;
  triggerThreshold: number;
  triggerTargetId: string;
  simultaneous: boolean;
  spawnDelaySeconds: number;
  spawnIntervalSeconds: number;
  maxActiveEnemies: number;
  entries: Array<{
    id: string;
    enemyTypeId: string;
    spawnGroupId: string;
    zoneId: string;
    count: number;
    delaySeconds: number;
  }>;
  notes: string;
};

export type MissionNavArea = {
  id: string;
  name: string;
  enabled: boolean;
  shape: "circle" | "rect" | "polygon";
  center: Vec2Tuple;
  radius: number;
  width: number;
  depth: number;
  rotation: number;
  points: Vec2Tuple[];
  color: string;
  notes: string;
};

export type MissionPatrolRoute = {
  id: string;
  name: string;
  loop: boolean;
  waitSeconds: number;
  points: Vec2Tuple[];
  assignedEnemyTypeIds: string[];
  assignedSpawnGroupIds: string[];
  assignedBossIds: string[];
  color: string;
  notes: string;
};

export type MissionObjective = {
  id: string;
  name: string;
  description: string;
  type:
    | "defeat-boss"
    | "defeat-enemy-type"
    | "defeat-all-enemies"
    | "complete-wave"
    | "reach-zone"
    | "survive-seconds"
    | "complete-objective";
  targetId: string;
  targetCount: number;
  required: boolean;
  order: number;
  notes: string;
};

export type MissionNavigation = {
  cellSize: number;
  actorRadius: number;
  walkableAreas: MissionNavArea[];
  restrictedAreas: MissionNavArea[];
  patrolRoutes: MissionPatrolRoute[];
};

export type MissionCompletion = {
  successCondition: "all-required-objectives" | "defeat-boss" | "defeat-all-enemies" | "survive";
  failureCondition: "heroes-defeated";
  timerSeconds: number;
  nextLevelSlug: string;
  victoryText: string;
  defeatText: string;
};

export type MissionDefinition = {
  enabled: boolean;
  title: string;
  briefing: string;
  difficulty: MissionDifficulty;
  bosses: MissionBoss[];
  enemyTypes: MissionEnemyType[];
  enemyPlacements: MissionEnemyPlacement[];
  spawnZones: MissionSpawnZone[];
  spawnGroups: MissionSpawnGroup[];
  waves: MissionWave[];
  navigation: MissionNavigation;
  objectives: MissionObjective[];
  completion: MissionCompletion;
};

const ABILITY_IDS = new Set<string>(MISSION_ABILITY_CATALOG.map(item => item.id));
const DIFFICULTIES: MissionDifficulty[] = ["easy", "normal", "hard", "nightmare"];
const ROLES: MissionEnemyType["role"][] = ["minion", "elite", "ranged", "brute"];
const AI_BEHAVIORS: MissionEnemyType["aiBehavior"][] = ["chase", "guard", "patrol"];
const TRIGGERS: MissionWaveTriggerType[] = [
  "mission-start", "wave-cleared", "timer", "enter-zone", "boss-hp-below", "objective-complete",
];
const OBJECTIVE_TYPES: MissionObjective["type"][] = [
  "defeat-boss", "defeat-enemy-type", "defeat-all-enemies", "complete-wave", "reach-zone", "survive-seconds", "complete-objective",
];
const SUCCESS_CONDITIONS: MissionCompletion["successCondition"][] = [
  "all-required-objectives", "defeat-boss", "defeat-all-enemies", "survive",
];

export function createMissionAbilities(): MissionAbilityId[] {
  return [];
}

export function createDefaultMission(): MissionDefinition {
  return {
    enabled: false,
    title: "",
    briefing: "",
    difficulty: "normal",
    bosses: [],
    enemyTypes: [],
    enemyPlacements: [],
    spawnZones: [],
    spawnGroups: [],
    waves: [],
    navigation: {
      cellSize: 1.25,
      actorRadius: 0.45,
      walkableAreas: [],
      restrictedAreas: [],
      patrolRoutes: [],
    },
    objectives: [],
    completion: {
      successCondition: "all-required-objectives",
      failureCondition: "heroes-defeated",
      timerSeconds: 0,
      nextLevelSlug: "",
      victoryText: "Mission complete.",
      defeatText: "The squad was defeated.",
    },
  };
}

export function createDefaultEnemyType(id: string, name: string): MissionEnemyType {
  return {
    id,
    name,
    role: "minion",
    rigModelUrl: "",
    modelScale: 1,
    modelRotation: 0,
    health: 100,
    startingHealth: 100,
    damage: 10,
    defense: 0,
    moveSpeed: 2.1,
    turnRate: 7,
    radius: 0.45,
    detectionRange: 7,
    attackRange: 1.7,
    attackCooldown: 1.5,
    attackStartup: 0.36,
    attackActive: 0.12,
    attackRecovery: 0.3,
    abilities: [],
    aiBehavior: "chase",
    patrolRouteId: "",
    spawnGroupId: "",
    description: "",
  };
}

export function createDefaultBoss(id: string, name: string): MissionBoss {
  return {
    id,
    name,
    title: "Boss",
    rigModelUrl: "",
    modelScale: 1.15,
    modelRotation: 0,
    health: 600,
    startingHealth: 600,
    damage: 24,
    defense: 12,
    moveSpeed: 2.3,
    turnRate: 5.5,
    radius: 0.75,
    detectionRange: 18,
    attackRange: 2.2,
    attackCooldown: 1.8,
    attackStartup: 0.5,
    attackActive: 0.16,
    attackRecovery: 0.42,
    abilities: ["power-strike"],
    difficulty: "hard",
    position: [0, -12],
    heading: 0,
    phases: [
      { id: `${id}-phase-1`, name: "Phase 1", healthThreshold: 1, abilities: [], damageMultiplier: 1, defenseMultiplier: 1, moveSpeedMultiplier: 1, attackCooldownMultiplier: 1, dialogue: "" },
      { id: `${id}-phase-2`, name: "Phase 2 — Enraged", healthThreshold: 0.5, abilities: ["power-strike"], damageMultiplier: 1.25, defenseMultiplier: 1.1, moveSpeedMultiplier: 1.15, attackCooldownMultiplier: 0.85, dialogue: "Enough games!" },
    ],
    patrolRouteId: "",
    activeFromStart: true,
    waveId: "",
    defeatCondition: "on-defeat",
    completionBehavior: "complete-mission",
    nextWaveId: "",
    notes: "",
  };
}

function sanitizeAbilities(raw: unknown): MissionAbilityId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: MissionAbilityId[] = [];
  for (const entry of raw) {
    const id = String(entry ?? "").trim();
    if (!ABILITY_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id as MissionAbilityId);
  }
  return result;
}

function sanitizeStringList(raw: unknown, max = 48): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map(entry => text(entry, "", 120)).filter(Boolean))).slice(0, max);
}

function sanitizeNavArea(raw: unknown, index: number, prefix: string): MissionNavArea | null {
  if (!isRecord(raw)) return null;
  const shape = raw.shape === "rect" || raw.shape === "polygon" ? raw.shape : "circle";
  const points = Array.isArray(raw.points)
    ? raw.points.filter(Array.isArray).slice(0, 128).map(point => vec2(point, [0, 0]))
    : [];
  if (shape === "polygon" && points.length < 3) return null;
  return {
    id: text(raw.id, `${prefix}-${index + 1}`, 120),
    name: text(raw.name, `${prefix === "walkable" ? "Walkable area" : "Restricted area"} ${index + 1}`, 160),
    enabled: bool(raw.enabled, true),
    shape,
    center: vec2(raw.center, [0, 0]),
    radius: finite(raw.radius, 6, 0.25, 400),
    width: finite(raw.width, 12, 0.25, 400),
    depth: finite(raw.depth, 12, 0.25, 400),
    rotation: finite(raw.rotation, 0, -Math.PI * 4, Math.PI * 4),
    points,
    color: color(raw.color, prefix === "walkable" ? "#38bdf8" : "#ef4444"),
    notes: text(raw.notes, "", 1000),
  };
}

function sanitizeBoss(raw: unknown, index: number): MissionBoss | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id, `boss-${index + 1}`, 120);
  const base = createDefaultBoss(id, text(raw.name, `Boss ${index + 1}`, 160));
  const health = finite(raw.health, base.health, 1, 100000);
  const phases: MissionBossPhase[] = Array.isArray(raw.phases)
    ? raw.phases.filter(isRecord).slice(0, 8).map((entry, phaseIndex) => ({
        id: text(entry.id, `${id}-phase-${phaseIndex + 1}`, 120),
        name: text(entry.name, `Phase ${phaseIndex + 1}`, 120),
        healthThreshold: clamp01(entry.healthThreshold, phaseIndex === 0 ? 1 : 0.5),
        abilities: sanitizeAbilities(entry.abilities),
        damageMultiplier: finite(entry.damageMultiplier, 1, 0.1, 10),
        defenseMultiplier: finite(entry.defenseMultiplier, 1, 0.1, 10),
        moveSpeedMultiplier: finite(entry.moveSpeedMultiplier, 1, 0.1, 10),
        attackCooldownMultiplier: finite(entry.attackCooldownMultiplier, 1, 0.1, 10),
        dialogue: text(entry.dialogue, "", 500),
      }))
    : base.phases;
  if (!phases.length) phases.push(...base.phases);
  return {
    ...base,
    id,
    name: text(raw.name, base.name, 160),
    title: text(raw.title, "Boss", 160),
    rigModelUrl: text(raw.rigModelUrl, "", 2000),
    modelScale: finite(raw.modelScale, 1, 0.1, 10),
    modelRotation: finite(raw.modelRotation, 0, -Math.PI * 4, Math.PI * 4),
    health,
    startingHealth: finite(raw.startingHealth, health, 1, health),
    damage: finite(raw.damage, base.damage, 0, 10000),
    defense: finite(raw.defense, base.defense, 0, 10000),
    moveSpeed: finite(raw.moveSpeed, base.moveSpeed, 0.1, 40),
    turnRate: finite(raw.turnRate, base.turnRate, 0.1, 40),
    radius: finite(raw.radius, base.radius, 0.15, 4),
    detectionRange: finite(raw.detectionRange, base.detectionRange, 1, 200),
    attackRange: finite(raw.attackRange, base.attackRange, 0.5, 30),
    attackCooldown: finite(raw.attackCooldown, base.attackCooldown, 0.05, 30),
    attackStartup: finite(raw.attackStartup, base.attackStartup, 0.01, 10),
    attackActive: finite(raw.attackActive, base.attackActive, 0.01, 10),
    attackRecovery: finite(raw.attackRecovery, base.attackRecovery, 0.01, 10),
    abilities: sanitizeAbilities(raw.abilities),
    difficulty: DIFFICULTIES.includes(raw.difficulty as MissionDifficulty)
      ? raw.difficulty as MissionDifficulty
      : base.difficulty,
    position: vec2(raw.position, base.position),
    heading: finite(raw.heading, 0, -Math.PI * 4, Math.PI * 4),
    phases,
    patrolRouteId: text(raw.patrolRouteId, "", 120),
    activeFromStart: bool(raw.activeFromStart, true),
    waveId: text(raw.waveId, "", 120),
    defeatCondition: raw.defeatCondition === "on-all-enemies" ? "on-all-enemies" : "on-defeat",
    completionBehavior: raw.completionBehavior === "unlock-wave" || raw.completionBehavior === "unlock-objective"
      ? raw.completionBehavior
      : "complete-mission",
    nextWaveId: text(raw.nextWaveId, "", 120),
    notes: text(raw.notes, "", 1000),
  };
}

function sanitizeEnemyType(raw: unknown, index: number): MissionEnemyType | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id, `enemy-type-${index + 1}`, 120);
  const base = createDefaultEnemyType(id, text(raw.name, `Enemy type ${index + 1}`, 160));
  const health = finite(raw.health, base.health, 1, 100000);
  return {
    ...base,
    id,
    name: text(raw.name, base.name, 160),
    role: ROLES.includes(raw.role as MissionEnemyType["role"]) ? raw.role as MissionEnemyType["role"] : base.role,
    rigModelUrl: text(raw.rigModelUrl, "", 2000),
    modelScale: finite(raw.modelScale, 1, 0.1, 10),
    modelRotation: finite(raw.modelRotation, 0, -Math.PI * 4, Math.PI * 4),
    health,
    startingHealth: finite(raw.startingHealth, health, 1, health),
    damage: finite(raw.damage, base.damage, 0, 10000),
    defense: finite(raw.defense, 0, 0, 10000),
    moveSpeed: finite(raw.moveSpeed, base.moveSpeed, 0.1, 40),
    turnRate: finite(raw.turnRate, base.turnRate, 0.1, 40),
    radius: finite(raw.radius, base.radius, 0.15, 4),
    detectionRange: finite(raw.detectionRange, base.detectionRange, 1, 200),
    attackRange: finite(raw.attackRange, base.attackRange, 0.5, 30),
    attackCooldown: finite(raw.attackCooldown, base.attackCooldown, 0.05, 30),
    attackStartup: finite(raw.attackStartup, base.attackStartup, 0.01, 10),
    attackActive: finite(raw.attackActive, base.attackActive, 0.01, 10),
    attackRecovery: finite(raw.attackRecovery, base.attackRecovery, 0.01, 10),
    abilities: sanitizeAbilities(raw.abilities),
    aiBehavior: AI_BEHAVIORS.includes(raw.aiBehavior as MissionEnemyType["aiBehavior"])
      ? raw.aiBehavior as MissionEnemyType["aiBehavior"]
      : base.aiBehavior,
    patrolRouteId: text(raw.patrolRouteId, "", 120),
    spawnGroupId: text(raw.spawnGroupId, "", 120),
    description: text(raw.description, "", 1000),
  };
}

export function sanitizeMission(raw: unknown): MissionDefinition {
  const base = createDefaultMission();
  if (!isRecord(raw)) return base;
  const enemyTypes = Array.isArray(raw.enemyTypes)
    ? raw.enemyTypes.map((entry, index) => sanitizeEnemyType(entry, index))
        .filter((entry): entry is MissionEnemyType => Boolean(entry)).slice(0, 48)
    : [];
  const enemyTypeIds = new Set(enemyTypes.map(item => item.id));
  const bosses = Array.isArray(raw.bosses)
    ? raw.bosses.map((entry, index) => sanitizeBoss(entry, index))
        .filter((entry): entry is MissionBoss => Boolean(entry)).slice(0, 12)
    : [];
  const spawnZonesRaw = Array.isArray(raw.spawnZones) ? raw.spawnZones : [];
  const spawnZones: MissionSpawnZone[] = spawnZonesRaw.filter(isRecord).slice(0, 48).map((entry, index) => ({
    id: text(entry.id, `spawn-zone-${index + 1}`, 120),
    name: text(entry.name, `Spawn zone ${index + 1}`, 160),
    center: vec2(entry.center, [0, 0]),
    radius: finite(entry.radius, 4, 0.5, 80),
    color: color(entry.color, "#f59e0b"),
    enemyTypeIds: sanitizeStringList(entry.enemyTypeIds).filter(id => enemyTypeIds.has(id)),
    defaultCount: Math.round(finite(entry.defaultCount, 2, 0, 100)),
    notes: text(entry.notes, "", 1000),
  }));
  const zoneIds = new Set(spawnZones.map(zone => zone.id));
  const spawnGroups: MissionSpawnGroup[] = Array.isArray(raw.spawnGroups)
    ? raw.spawnGroups.filter(isRecord).slice(0, 96).map((entry, index) => ({
        id: text(entry.id, `spawn-group-${index + 1}`, 120),
        name: text(entry.name, `Spawn group ${index + 1}`, 160),
        zoneId: text(entry.zoneId, spawnZones[0]?.id ?? "", 120),
        enemyTypeId: text(entry.enemyTypeId, enemyTypes[0]?.id ?? "", 120),
        count: Math.round(finite(entry.count, 2, 0, 100)),
        heading: finite(entry.heading, 0, -Math.PI * 4, Math.PI * 4),
        spawnDelaySeconds: finite(entry.spawnDelaySeconds, 0, 0, 600),
        notes: text(entry.notes, "", 1000),
      }))
    : [];
  const groupIds = new Set(spawnGroups.map(group => group.id));
  const waves: MissionWave[] = Array.isArray(raw.waves)
    ? raw.waves.filter(isRecord).slice(0, 32).map((entry, index) => ({
        id: text(entry.id, `wave-${index + 1}`, 120),
        name: text(entry.name, `Wave ${index + 1}`, 160),
        order: Math.round(finite(entry.order, index + 1, 0, 999)),
        enabled: bool(entry.enabled, true),
        triggerType: TRIGGERS.includes(entry.triggerType as MissionWaveTriggerType)
          ? entry.triggerType as MissionWaveTriggerType
          : index === 0 ? "mission-start" : "wave-cleared",
        triggerDelaySeconds: finite(entry.triggerDelaySeconds, 0, 0, 600),
        triggerZoneId: text(entry.triggerZoneId, "", 120),
        triggerThreshold: clamp01(entry.triggerThreshold, 0.5),
        triggerTargetId: text(entry.triggerTargetId, "", 120),
        simultaneous: bool(entry.simultaneous, true),
        spawnDelaySeconds: finite(entry.spawnDelaySeconds, 0, 0, 600),
        spawnIntervalSeconds: finite(entry.spawnIntervalSeconds, 0.75, 0.05, 120),
        maxActiveEnemies: Math.round(finite(entry.maxActiveEnemies, 6, 1, 64)),
        entries: Array.isArray(entry.entries)
          ? entry.entries.filter(isRecord).slice(0, 32).map((item, itemIndex) => ({
              id: text(item.id, `${text(entry.id, `wave-${index + 1}`, 120)}-entry-${itemIndex + 1}`, 120),
              enemyTypeId: text(item.enemyTypeId, "", 120),
              spawnGroupId: text(item.spawnGroupId, "", 120),
              zoneId: text(item.zoneId, "", 120),
              count: Math.round(finite(item.count, 1, 0, 100)),
              delaySeconds: finite(item.delaySeconds, 0, 0, 600),
            }))
          : [],
        notes: text(entry.notes, "", 1000),
      })).sort((a, b) => a.order - b.order)
    : [];
  const waveIds = new Set(waves.map(wave => wave.id));
  const enemyPlacements: MissionEnemyPlacement[] = Array.isArray(raw.enemyPlacements)
    ? raw.enemyPlacements.filter(isRecord).slice(0, 128).map((entry, index) => ({
        id: text(entry.id, `enemy-placement-${index + 1}`, 120),
        name: text(entry.name, `Enemy ${index + 1}`, 160),
        enemyTypeId: text(entry.enemyTypeId, enemyTypes[0]?.id ?? "", 120),
        spawnGroupId: text(entry.spawnGroupId, "", 120),
        waveId: text(entry.waveId, "", 120),
        x: finite(entry.x, 0, -2000, 2000),
        z: finite(entry.z, 0, -2000, 2000),
        heading: finite(entry.heading, 0, -Math.PI * 4, Math.PI * 4),
        patrolRouteId: text(entry.patrolRouteId, "", 120),
      }))
    : [];
  const navRaw = isRecord(raw.navigation) ? raw.navigation : {};
  const patrolRoutes: MissionPatrolRoute[] = Array.isArray(navRaw.patrolRoutes)
    ? navRaw.patrolRoutes.filter(isRecord).slice(0, 64).map((entry, index) => {
        const points = Array.isArray(entry.points)
          ? entry.points.filter(Array.isArray).slice(0, 64).map(point => vec2(point, [0, 0]))
          : [];
        return {
          id: text(entry.id, `patrol-${index + 1}`, 120),
          name: text(entry.name, `Patrol route ${index + 1}`, 160),
          loop: bool(entry.loop, true),
          waitSeconds: finite(entry.waitSeconds, 1, 0, 120),
          points,
          assignedEnemyTypeIds: sanitizeStringList(entry.assignedEnemyTypeIds),
          assignedSpawnGroupIds: sanitizeStringList(entry.assignedSpawnGroupIds),
          assignedBossIds: sanitizeStringList(entry.assignedBossIds),
          color: color(entry.color, "#22d3ee"),
          notes: text(entry.notes, "", 1000),
        };
      })
    : [];
  const routeIds = new Set(patrolRoutes.map(route => route.id));
  for (const type of enemyTypes) {
    if (type.patrolRouteId && !routeIds.has(type.patrolRouteId)) type.patrolRouteId = "";
    if (type.spawnGroupId && !groupIds.has(type.spawnGroupId)) type.spawnGroupId = "";
  }
  for (const boss of bosses) {
    if (boss.patrolRouteId && !routeIds.has(boss.patrolRouteId)) boss.patrolRouteId = "";
    if (boss.waveId && !waveIds.has(boss.waveId)) boss.waveId = "";
    if (boss.nextWaveId && !waveIds.has(boss.nextWaveId)) boss.nextWaveId = "";
  }
  for (const group of spawnGroups) {
    if (!zoneIds.has(group.zoneId)) group.zoneId = spawnZones[0]?.id ?? "";
    if (!enemyTypeIds.has(group.enemyTypeId)) group.enemyTypeId = enemyTypes[0]?.id ?? "";
  }
  for (const wave of waves) {
    if (wave.triggerZoneId && !zoneIds.has(wave.triggerZoneId)) wave.triggerZoneId = "";
    if (wave.triggerTargetId && wave.triggerType === "objective-complete" && !Array.isArray(raw.objectives)) wave.triggerTargetId = "";
    for (const entry of wave.entries) {
      if (entry.zoneId && !zoneIds.has(entry.zoneId)) entry.zoneId = "";
      if (entry.spawnGroupId && !groupIds.has(entry.spawnGroupId)) entry.spawnGroupId = "";
      if (!enemyTypeIds.has(entry.enemyTypeId)) {
        const group = spawnGroups.find(item => item.id === entry.spawnGroupId);
        entry.enemyTypeId = group?.enemyTypeId ?? "";
      }
    }
  }
  for (const placement of enemyPlacements) {
    if (!enemyTypeIds.has(placement.enemyTypeId)) placement.enemyTypeId = enemyTypes[0]?.id ?? "";
    if (placement.spawnGroupId && !groupIds.has(placement.spawnGroupId)) placement.spawnGroupId = "";
    if (placement.waveId && !waveIds.has(placement.waveId)) placement.waveId = "";
    if (placement.patrolRouteId && !routeIds.has(placement.patrolRouteId)) placement.patrolRouteId = "";
  }
  const objectives: MissionObjective[] = Array.isArray(raw.objectives)
    ? raw.objectives.filter(isRecord).slice(0, 24).map((entry, index) => ({
        id: text(entry.id, `objective-${index + 1}`, 120),
        name: text(entry.name, `Objective ${index + 1}`, 200),
        description: text(entry.description, "", 1000),
        type: OBJECTIVE_TYPES.includes(entry.type as MissionObjective["type"])
          ? entry.type as MissionObjective["type"]
          : "defeat-all-enemies",
        targetId: text(entry.targetId, "", 120),
        targetCount: Math.round(finite(entry.targetCount, 1, 1, 1000)),
        required: bool(entry.required, true),
        order: Math.round(finite(entry.order, index + 1, 0, 999)),
        notes: text(entry.notes, "", 1000),
      })).sort((a, b) => a.order - b.order)
    : [];
  const completionRaw = isRecord(raw.completion) ? raw.completion : {};
  const completion: MissionCompletion = {
    successCondition: SUCCESS_CONDITIONS.includes(completionRaw.successCondition as MissionCompletion["successCondition"])
      ? completionRaw.successCondition as MissionCompletion["successCondition"]
      : "all-required-objectives",
    failureCondition: "heroes-defeated",
    timerSeconds: finite(completionRaw.timerSeconds, 0, 0, 7200),
    nextLevelSlug: text(completionRaw.nextLevelSlug, "", 160),
    victoryText: text(completionRaw.victoryText, "Mission complete.", 500),
    defeatText: text(completionRaw.defeatText, "The squad was defeated.", 500),
  };
  return {
    enabled: bool(raw.enabled, false),
    title: text(raw.title, "", 200),
    briefing: text(raw.briefing, "", 4000),
    difficulty: DIFFICULTIES.includes(raw.difficulty as MissionDifficulty)
      ? raw.difficulty as MissionDifficulty
      : "normal",
    bosses,
    enemyTypes,
    enemyPlacements,
    spawnZones,
    spawnGroups,
    waves,
    navigation: {
      cellSize: finite(navRaw.cellSize, 1.25, 0.4, 4),
      actorRadius: finite(navRaw.actorRadius, 0.45, 0.15, 2),
      walkableAreas: Array.isArray(navRaw.walkableAreas)
        ? navRaw.walkableAreas.map((entry, index) => sanitizeNavArea(entry, index, "walkable"))
            .filter((entry): entry is MissionNavArea => Boolean(entry)).slice(0, 32)
        : [],
      restrictedAreas: Array.isArray(navRaw.restrictedAreas)
        ? navRaw.restrictedAreas.map((entry, index) => sanitizeNavArea(entry, index, "restricted"))
            .filter((entry): entry is MissionNavArea => Boolean(entry)).slice(0, 64)
        : [],
      patrolRoutes,
    },
    objectives,
    completion,
  };
}

export function missionHasRuntimeEncounter(mission: MissionDefinition | undefined | null): boolean {
  return Boolean(mission?.enabled && (mission.bosses.length > 0 || mission.enemyTypes.length > 0));
}

/** Whether a point is inside one of the authored mission navigation areas. */
export function isPointInMissionArea(area: MissionNavArea, x: number, z: number, margin = 0): boolean {
  const localX = x - area.center[0];
  const localZ = z - area.center[1];
  if (area.shape === "circle") return Math.hypot(localX, localZ) <= Math.max(0, area.radius + margin);
  if (area.shape === "rect") {
    const cos = Math.cos(-area.rotation);
    const sin = Math.sin(-area.rotation);
    const rx = localX * cos - localZ * sin;
    const rz = localX * sin + localZ * cos;
    return Math.abs(rx) <= area.width / 2 + margin && Math.abs(rz) <= area.depth / 2 + margin;
  }
  if (area.points.length < 3) return false;
  let inside = false;
  const points = area.points.map(([px, pz]) => [px + area.center[0], pz + area.center[1]] as const);
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, zi] = points[i];
    const [xj, zj] = points[j];
    const intersects = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Colliders for restricted mission areas. These block enemy navigation only. */
export function missionRestrictedColliders(mission: MissionDefinition): Collider2D[] {
  const colliders: Collider2D[] = [];
  for (const area of mission.navigation.restrictedAreas) {
    if (!area.enabled) continue;
    const id = `mission-restricted-${area.id}`;
    if (area.shape === "circle") {
      colliders.push({ id, shape: "circle", x: area.center[0], z: area.center[1], radius: area.radius, blocksMovement: true });
    } else if (area.shape === "rect") {
      colliders.push({
        id,
        shape: "box",
        x: area.center[0],
        z: area.center[1],
        halfWidth: area.width / 2,
        halfDepth: area.depth / 2,
        rotation: area.rotation,
        blocksMovement: true,
      });
    } else if (area.points.length >= 3) {
      colliders.push({
        id,
        shape: "polygon",
        x: area.center[0],
        z: area.center[1],
        points: area.points.map(point => ({ x: point[0], z: point[1] })),
        rotation: 0,
        blocksMovement: true,
      });
    }
  }
  return colliders;
}

/**
 * Shared mission navigation grid. Starts from the canonical level collider grid
 * and applies authored walkable and restricted areas. Used by Hall previews,
 * validation and H3D enemy pathfinding.
 */
export function buildMissionNavigationGrid(
  environment: RealtimeEnvironmentDefinition,
  options: { cellSize?: number; actorRadius?: number; maxCells?: number } = {},
): NavigationGrid {
  const mission = environment.mission;
  const nav = mission?.navigation;
  const cellSize = options.cellSize ?? nav?.cellSize ?? 1.25;
  const actorRadius = options.actorRadius ?? nav?.actorRadius ?? 0.45;
  const baseColliders = [
    ...collidersFromDefinition(environment),
    ...(mission ? missionRestrictedColliders(mission) : []),
  ];
  const grid = buildNavigationGrid(environment.arena.bounds, baseColliders, {
    cellSize,
    actorRadius,
    maxCells: options.maxCells,
  });
  const walkableAreas = (nav?.walkableAreas ?? []).filter(area => area.enabled);
  if (!walkableAreas.length) return grid;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      const index = row * grid.cols + col;
      if (grid.walkable[index] !== 1) continue;
      const x = grid.minX + (col + 0.5) * grid.cellSize;
      const z = grid.minZ + (row + 0.5) * grid.cellSize;
      if (!walkableAreas.some(area => isPointInMissionArea(area, x, z))) grid.walkable[index] = 0;
    }
  }
  return grid;
}

export function missionSpawnGroupCenter(mission: MissionDefinition, groupId: string): Vec2Tuple | null {
  const group = mission.spawnGroups.find(item => item.id === groupId);
  if (!group) return null;
  const zone = mission.spawnZones.find(item => item.id === group.zoneId);
  return zone ? zone.center : null;
}

/** Deterministic ring placement around a spawn zone center for a wave entry. */
export function missionSpawnPosition(center: Vec2Tuple, index: number, total: number, radius = 2.2): Vec2Tuple {
  if (total <= 1) return [center[0], center[1]];
  const ring = Math.floor(index / 6);
  const slot = index % 6;
  const r = Math.min(radius + ring * 1.4, radius * 2.4);
  const angle = (slot / 6) * Math.PI * 2 + ring * 0.55;
  return [
    Number((center[0] + Math.cos(angle) * r).toFixed(2)),
    Number((center[1] + Math.sin(angle) * r).toFixed(2)),
  ];
}

export function missionResolvePatrolRoute(
  mission: MissionDefinition,
  assignment: { enemyTypeId?: string; spawnGroupId?: string; bossId?: string; explicitRouteId?: string },
): MissionPatrolRoute | null {
  const routes = mission.navigation.patrolRoutes;
  if (assignment.explicitRouteId) {
    const explicit = routes.find(route => route.id === assignment.explicitRouteId);
    if (explicit) return explicit;
  }
  if (assignment.bossId) {
    const boss = mission.bosses.find(item => item.id === assignment.bossId);
    const byBoss = boss?.patrolRouteId
      ? routes.find(route => route.id === boss.patrolRouteId)
      : null;
    if (byBoss) return byBoss;
  }
  if (assignment.enemyTypeId) {
    const type = mission.enemyTypes.find(item => item.id === assignment.enemyTypeId);
    const byType = type?.patrolRouteId ? routes.find(route => route.id === type.patrolRouteId) : null;
    if (byType) return byType;
  }
  return routes.find(route =>
    (assignment.bossId && route.assignedBossIds.includes(assignment.bossId))
    || (assignment.enemyTypeId && route.assignedEnemyTypeIds.includes(assignment.enemyTypeId))
    || (assignment.spawnGroupId && route.assignedSpawnGroupIds.includes(assignment.spawnGroupId)),
  ) ?? null;
}

export function validateMission(
  environment: RealtimeEnvironmentDefinition,
  push: (path: string, message: string, severity?: "error" | "warning") => void,
): void {
  const mission = environment.mission;
  if (!mission || !mission.enabled) return;
  if (!mission.title.trim()) push("realtime.mission.title", "Mission title is required when the mission is enabled.", "error");
  if (!mission.enemyTypes.length && !mission.bosses.length) {
    push("realtime.mission", "Enabled mission has no enemy types or bosses.", "error");
    return;
  }
  const typeIds = new Set<string>();
  mission.enemyTypes.forEach((type, index) => {
    const path = `realtime.mission.enemyTypes[${index}]`;
    if (!type.id.trim()) push(`${path}.id`, "Enemy type id is required.");
    else if (typeIds.has(type.id)) push(`${path}.id`, "Enemy type id must be unique.");
    else typeIds.add(type.id);
    if (!type.name.trim()) push(`${path}.name`, "Enemy type name is required.");
    if (type.startingHealth > type.health) push(`${path}.startingHealth`, "Starting health cannot exceed maximum health.");
    if (type.attackRange > type.detectionRange + 0.001) push(`${path}.attackRange`, "Attack range is larger than detection range.", "warning");
    if (!type.rigModelUrl.trim()) push(`${path}.rigModelUrl`, `Placeholder rig: no 3D model URL assigned for "${type.name}". H3D uses a labeled generic fallback.`, "warning");
  });
  const bossIds = new Set<string>();
  mission.bosses.forEach((boss, index) => {
    const path = `realtime.mission.bosses[${index}]`;
    if (!boss.id.trim()) push(`${path}.id`, "Boss id is required.");
    else if (bossIds.has(boss.id)) push(`${path}.id`, "Boss id must be unique.");
    else bossIds.add(boss.id);
    if (!boss.name.trim()) push(`${path}.name`, "Boss name is required.");
    if (boss.startingHealth > boss.health) push(`${path}.startingHealth`, "Starting health cannot exceed maximum health.");
    if (!boss.phases.length) push(`${path}.phases`, "Boss needs at least one phase.", "warning");
    boss.phases.forEach((phase, phaseIndex) => {
      if (phase.healthThreshold < 0 || phase.healthThreshold > 1) push(`${path}.phases[${phaseIndex}].healthThreshold`, "Phase health threshold must be between 0 and 1.");
    });
    if (!boss.rigModelUrl.trim()) push(`${path}.rigModelUrl`, `Placeholder rig: no 3D model URL assigned for boss "${boss.name}". H3D uses a labeled generic fallback.`, "warning");
  });
  const zoneIds = new Set(mission.spawnZones.map(zone => zone.id));
  const groupIds = new Set(mission.spawnGroups.map(group => group.id));
  const waveIds = new Set(mission.waves.map(wave => wave.id));
  const routeIds = new Set(mission.navigation.patrolRoutes.map(route => route.id));
  const objectiveIds = new Set(mission.objectives.map(objective => objective.id));
  let spawnCount = 0;
  mission.spawnZones.forEach((zone, index) => {
    const path = `realtime.mission.spawnZones[${index}]`;
    if (!isPointInsideBounds(environment.arena.bounds, { x: zone.center[0], z: zone.center[1] }, 0)) {
      push(`${path}.center`, "Spawn zone center is outside arena bounds.", "warning");
    }
    zone.enemyTypeIds.forEach(id => {
      if (!typeIds.has(id)) push(`${path}.enemyTypeIds`, `Spawn zone references unknown enemy type "${id}".`);
    });
  });
  mission.spawnGroups.forEach((group, index) => {
    const path = `realtime.mission.spawnGroups[${index}]`;
    if (group.zoneId && !zoneIds.has(group.zoneId)) push(`${path}.zoneId`, `Spawn group references unknown zone "${group.zoneId}".`);
    if (group.enemyTypeId && !typeIds.has(group.enemyTypeId)) push(`${path}.enemyTypeId`, `Spawn group references unknown enemy type "${group.enemyTypeId}".`);
    if (!group.enemyTypeId) push(`${path}.enemyTypeId`, "Spawn group needs an enemy type.");
    spawnCount += group.count;
  });
  mission.enemyPlacements.forEach((placement, index) => {
    const path = `realtime.mission.enemyPlacements[${index}]`;
    if (!typeIds.has(placement.enemyTypeId)) push(`${path}.enemyTypeId`, "Enemy placement references unknown enemy type.");
    if (placement.spawnGroupId && !groupIds.has(placement.spawnGroupId)) push(`${path}.spawnGroupId`, "Enemy placement references unknown spawn group.");
    if (placement.waveId && !waveIds.has(placement.waveId)) push(`${path}.waveId`, "Enemy placement references unknown wave.");
    if (placement.patrolRouteId && !routeIds.has(placement.patrolRouteId)) push(`${path}.patrolRouteId`, "Enemy placement references unknown patrol route.");
    if (!isPointInsideBounds(environment.arena.bounds, { x: placement.x, z: placement.z }, 0.35)) push(path, "Enemy placement is outside arena bounds.", "warning");
    spawnCount += 1;
  });
  mission.waves.forEach((wave, index) => {
    const path = `realtime.mission.waves[${index}]`;
    if (wave.triggerType === "enter-zone" && !zoneIds.has(wave.triggerZoneId)) push(`${path}.triggerZoneId`, "Wave enter-zone trigger needs a spawn zone.");
    if (wave.triggerType === "objective-complete" && !objectiveIds.has(wave.triggerTargetId)) push(`${path}.triggerTargetId`, "Wave trigger references an unknown objective.");
    if (wave.triggerType === "boss-hp-below" && !bossIds.has(wave.triggerTargetId)) push(`${path}.triggerTargetId`, "Wave boss-hp-below trigger needs a boss target.");
    if (!wave.entries.length) push(`${path}.entries`, "Wave has no enemy entries.", "warning");
    wave.entries.forEach((entry, entryIndex) => {
      const entryPath = `${path}.entries[${entryIndex}]`;
      if (!typeIds.has(entry.enemyTypeId)) push(`${entryPath}.enemyTypeId`, "Wave entry needs a valid enemy type.", "error");
      if (entry.spawnGroupId && !groupIds.has(entry.spawnGroupId)) push(`${entryPath}.spawnGroupId`, "Wave entry references unknown spawn group.");
      if (entry.zoneId && !zoneIds.has(entry.zoneId)) push(`${entryPath}.zoneId`, "Wave entry references unknown spawn zone.");
      const group = entry.spawnGroupId ? mission.spawnGroups.find(item => item.id === entry.spawnGroupId) : null;
      if (!entry.zoneId && !group) push(entryPath, "Wave entry needs a spawn group or spawn zone.", "warning");
      spawnCount += entry.count;
    });
  });
  if (spawnCount === 0) push("realtime.mission", "Mission has no spawnable enemies. Add spawn groups, waves or individual placements.", "warning");
  const firstWave = mission.waves.find(wave => wave.enabled);
  if (mission.waves.length > 0 && firstWave && firstWave.triggerType !== "mission-start") {
    push("realtime.mission.waves", "The first wave should use the mission-start trigger so the encounter can begin.", "warning");
  }
  mission.waves.forEach((wave, index) => {
    const refs = [wave.triggerTargetId, wave.triggerZoneId].filter(Boolean);
    if (wave.triggerType === "boss-hp-below" && !bossIds.has(wave.triggerTargetId)) {
      push(`realtime.mission.waves[${index}].triggerTargetId`, "Boss health trigger target is missing.", "error");
    }
    void refs;
  });
  mission.navigation.patrolRoutes.forEach((route, index) => {
    const path = `realtime.mission.navigation.patrolRoutes[${index}]`;
    if (route.points.length < 2) push(`${path}.points`, "Patrol route needs at least 2 waypoints.", "warning");
    route.assignedEnemyTypeIds.forEach(id => { if (!typeIds.has(id)) push(`${path}.assignedEnemyTypeIds`, `Unknown enemy type "${id}".`); });
    route.assignedBossIds.forEach(id => { if (!bossIds.has(id)) push(`${path}.assignedBossIds`, `Unknown boss "${id}".`); });
  });
  mission.objectives.forEach((objective, index) => {
    const path = `realtime.mission.objectives[${index}]`;
    if (objective.type === "defeat-boss" && !bossIds.has(objective.targetId)) push(`${path}.targetId`, "Objective needs a boss target.");
    if (objective.type === "defeat-enemy-type" && !typeIds.has(objective.targetId)) push(`${path}.targetId`, "Objective needs an enemy type target.");
    if (objective.type === "complete-wave" && !waveIds.has(objective.targetId)) push(`${path}.targetId`, "Objective needs a wave target.");
    if (objective.type === "complete-objective" && !objectiveIds.has(objective.targetId)) push(`${path}.targetId`, "Objective needs an objective target.");
    if (objective.type === "reach-zone" && !zoneIds.has(objective.targetId)) push(`${path}.targetId`, "Objective needs a zone target.");
  });
  // Navigation preflight: verify authored routes and wave spawn points connect to the squad.
  try {
    const grid = buildMissionNavigationGrid(environment);
    const heroSpawn = (environment.arena.spawns.heroPoints ?? []).find(point => point.enabled !== false)
      ?? { x: environment.arena.spawns.centerX, z: environment.arena.spawns.centerZ - environment.arena.spawns.enemySpawnDistance };
    const target = { x: heroSpawn.x, z: heroSpawn.z };
    const checkPoint = (point: Vec2Tuple, label: string, path: string) => {
      const source = { x: point[0], z: point[1] };
      const cell = worldToGrid(grid, source);
      if (!isGridWalkable(grid, cell.col, cell.row)) {
        const route = findGridPath(grid, source, target);
        if (!route.length) push(path, `${label} is not on a walkable navigation cell and cannot reach the squad.`, "warning");
        else push(path, `${label} is not on a walkable cell; H3D will snap it to the nearest walkable cell.`, "warning");
        return;
      }
      const route = findGridPath(grid, source, target);
      if (!route.length) push(path, `${label} has no navigation path to the squad spawn.`, "warning");
    };
    mission.navigation.patrolRoutes.forEach((route, routeIndex) => {
      route.points.forEach((point, pointIndex) => {
        checkPoint(point, `${route.name} waypoint ${pointIndex + 1}`, `realtime.mission.navigation.patrolRoutes[${routeIndex}].points[${pointIndex}]`);
      });
    });
    mission.spawnZones.forEach((zone, zoneIndex) => checkPoint(zone.center, zone.name, `realtime.mission.spawnZones[${zoneIndex}].center`));
    mission.enemyPlacements.forEach((placement, placementIndex) => checkPoint([placement.x, placement.z], placement.name, `realtime.mission.enemyPlacements[${placementIndex}]`));
    mission.bosses.forEach((boss, bossIndex) => checkPoint(boss.position, boss.name, `realtime.mission.bosses[${bossIndex}].position`));
    mission.navigation.restrictedAreas.forEach((area, areaIndex) => {
      const hostilePoint = area.shape === "circle"
        ? area.center
        : area.center;
      if (!isPointInsideBounds(environment.arena.bounds, { x: hostilePoint[0], z: hostilePoint[1] }, 0)) {
        push(`realtime.mission.navigation.restrictedAreas[${areaIndex}]`, "Restricted area is outside arena bounds.", "warning");
      }
      const blocked = isCircleBlocked({ x: hostilePoint[0], z: hostilePoint[1] }, 0.1, collidersFromDefinition(environment));
      void blocked;
    });
  } catch {
    push("realtime.mission.navigation", "Navigation grid could not be built for this mission.", "warning");
  }
}

export function cloneMission(mission: MissionDefinition): MissionDefinition {
  return cloneValue(mission);
}

export function missionEnemyIdsForSchema(): { schemaVersion: typeof REALTIME_ENVIRONMENT_SCHEMA_VERSION; kind: typeof REALTIME_ENVIRONMENT_KIND } {
  return { schemaVersion: REALTIME_ENVIRONMENT_SCHEMA_VERSION, kind: REALTIME_ENVIRONMENT_KIND };
}
