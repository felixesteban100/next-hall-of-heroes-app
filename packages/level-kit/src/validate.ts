import { isPointInsideBounds } from "./bounds";
import { collidersFromDefinition, isCircleBlocked } from "./collision";
import { polygonArea, polygonIsConvex } from "./geometry";
import {
  REALTIME_ENVIRONMENT_KIND,
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  type EnvironmentIdentityInput,
  type RealtimeEnvironmentDefinition,
  type ValidationIssue,
} from "./types";
import { validateMission } from "./mission";
import { HEX_COLOR, isRecord } from "./util";

export const LEVEL_VALIDATION_LIMITS = {
  maxSurfaces: 400,
  maxScenery: 1200,
  maxLights: 64,
  maxCollidersPerObject: 16,
  maxGroups: 256,
  maxHeroSpawns: 12,
  maxEnemySpawns: 32,
  maxPolygonPoints: 256,
  minPolygonPoints: 3,
  maxBoundsCircleRadius: 160,
  maxBoundsRectSize: 400,
  spawnBodyRadius: 0.4,
} as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

function validAssetUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 2000) return false;
  if (value === "") return true;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  if (value.startsWith("procedural://")) return /^procedural:\/\/[a-z0-9/_-]+$/i.test(value);
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function validateIdentity(identity: EnvironmentIdentityInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (path: string, message: string) => issues.push({ path, message, severity: "error" });
  if (!identity.name || identity.name.length > 200) error("identity.name", "Name is required and must be at most 200 characters.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(identity.slug)) error("identity.slug", "Slug must use lowercase letters, numbers and single hyphens.");
  if (identity.description.length > 4000) error("identity.description", "Description must be at most 4000 characters.");
  if (!identity.category || identity.category.length > 80) error("identity.category", "Category is required.");
  if (!["draft", "published", "archived"].includes(identity.status)) error("identity.status", "Status must be draft, published or archived.");
  if (!["public", "hidden"].includes(identity.availability)) error("identity.availability", "Availability must be public or hidden.");
  if (identity.status === "archived" && identity.availability !== "hidden") error("identity.availability", "Archived levels must be hidden.");
  if (!validAssetUrl(identity.thumbnail)) error("identity.thumbnail", "Thumbnail must be an empty value, a site path, a procedural:// path or an http(s) URL.");
  return issues;
}

function validatePolygonPoints(points: unknown, path: string, error: (path: string, message: string) => void, minPoints = 3): void {
  if (!Array.isArray(points) || points.length < minPoints || points.length > LEVEL_VALIDATION_LIMITS.maxPolygonPoints) {
    error(path, `Polygon needs ${minPoints} to ${LEVEL_VALIDATION_LIMITS.maxPolygonPoints} points.`);
    return;
  }
  if (!points.every((point: unknown) => Array.isArray(point) && point.length === 2 && point.every(isFiniteNumber))) {
    error(path, "Polygon points must be finite [x, z] pairs.");
    return;
  }
  if (Math.abs(polygonArea(points as Array<[number, number]>)) < 1e-4) {
    error(path, "Polygon must enclose an area.");
  }
}

function validateColliderShape(collider: Record<string, unknown>, path: string, error: (path: string, message: string) => void): void {
  if (!collider.enabled) return;
  if (!Array.isArray(collider.offset) || collider.offset.length !== 2 || !collider.offset.every(isFiniteNumber)) {
    error(`${path}.offset`, "Collider offset must be two finite numbers.");
  }
  if (collider.shape === "circle") {
    if (!isFiniteNumber(collider.radius) || collider.radius <= 0) error(`${path}.radius`, "Circle collider radius must be positive.");
  } else if (collider.shape === "box") {
    if (!isFiniteNumber(collider.width) || collider.width <= 0) error(`${path}.width`, "Box collider width must be positive.");
    if (!isFiniteNumber(collider.depth) || collider.depth <= 0) error(`${path}.depth`, "Box collider depth must be positive.");
    if (collider.rotation != null && !isFiniteNumber(collider.rotation)) error(`${path}.rotation`, "Box collider rotation must be finite.");
  } else if (collider.shape === "polygon") {
    if (!Array.isArray(collider.points) || collider.points.length < 3) {
      error(`${path}.points`, "Polygon collider needs at least 3 points.");
    } else {
      const points = collider.points.filter((point: unknown): point is [number, number] => Array.isArray(point) && point.length === 2 && point.every(isFiniteNumber));
      if (points.length !== collider.points.length) {
        error(`${path}.points`, "Polygon collider points must be finite [x, z] pairs.");
      } else if (!polygonIsConvex(points)) {
        error(`${path}.points`, "Polygon collider must be convex. Split complex shapes into multiple colliders.");
      }
      if (collider.rotation != null && !isFiniteNumber(collider.rotation)) error(`${path}.rotation`, "Polygon collider rotation must be finite.");
    }
  } else {
    error(`${path}.shape`, "Collider shape must be circle, box or polygon.");
  }
}

export function validateRealtimeEnvironment(raw: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (path: string, message: string) => issues.push({ path, message, severity: "error" });
  const warning = (path: string, message: string) => issues.push({ path, message, severity: "warning" });
  if (!isRecord(raw)) {
    error("realtime", "Environment definition must be an object.");
    return issues;
  }
  if (raw.schemaVersion !== REALTIME_ENVIRONMENT_SCHEMA_VERSION) error("realtime.schemaVersion", "Environment schema must be version 4.");
  if (raw.kind !== REALTIME_ENVIRONMENT_KIND) error("realtime.kind", "Environment kind must be realtime-combat.");
  const arena = isRecord(raw.arena) ? raw.arena : null;
  if (!arena) {
    error("realtime.arena", "Arena is required.");
    return issues;
  }
  const bounds = isRecord(arena.bounds) ? arena.bounds : null;
  if (!bounds) {
    error("realtime.arena.bounds", "Arena bounds are required.");
  } else {
    const center = bounds.center;
    if (!Array.isArray(center) || center.length !== 2 || !center.every(isFiniteNumber)) {
      error("realtime.arena.bounds.center", "Bounds center must be two finite numbers [x, z].");
    }
    if (bounds.shape === "circle") {
      if (!isFiniteNumber(bounds.radius) || bounds.radius < 3 || bounds.radius > LEVEL_VALIDATION_LIMITS.maxBoundsCircleRadius) {
        error("realtime.arena.bounds.radius", `Circle radius must be between 3 and ${LEVEL_VALIDATION_LIMITS.maxBoundsCircleRadius} metres.`);
      }
    } else if (bounds.shape === "rect") {
      if (!isFiniteNumber(bounds.width) || bounds.width < 3 || bounds.width > LEVEL_VALIDATION_LIMITS.maxBoundsRectSize) error("realtime.arena.bounds.width", `Rectangle width must be between 3 and ${LEVEL_VALIDATION_LIMITS.maxBoundsRectSize} metres.`);
      if (!isFiniteNumber(bounds.depth) || bounds.depth < 3 || bounds.depth > LEVEL_VALIDATION_LIMITS.maxBoundsRectSize) error("realtime.arena.bounds.depth", `Rectangle depth must be between 3 and ${LEVEL_VALIDATION_LIMITS.maxBoundsRectSize} metres.`);
      if (!isFiniteNumber(bounds.rotation)) error("realtime.arena.bounds.rotation", "Rectangle rotation must be a finite number.");
    } else if (bounds.shape === "polygon") {
      validatePolygonPoints(bounds.points, "realtime.arena.bounds.points", error, LEVEL_VALIDATION_LIMITS.minPolygonPoints);
    } else {
      error("realtime.arena.bounds.shape", "Bounds shape must be circle, rect or polygon.");
    }
  }

  const ground = isRecord(arena.ground) ? arena.ground : null;
  if (!ground) error("realtime.arena.ground", "Ground is required.");
  else {
    if (ground.shape !== "circle" && ground.shape !== "rect" && ground.shape !== "polygon") error("realtime.arena.ground.shape", "Ground shape must be circle, rect or polygon.");
    if (ground.shape === "polygon") validatePolygonPoints(ground.points, "realtime.arena.ground.points", error, 3);
    if (!isFiniteNumber(ground.thickness) || ground.thickness <= 0) error("realtime.arena.ground.thickness", "Ground thickness must be positive.");
    if (!isHex(ground.color)) error("realtime.arena.ground.color", "Ground color must be a hex color.");
    if (!validAssetUrl(ground.textureUrl)) error("realtime.arena.ground.textureUrl", "Ground texture URL is invalid.");
  }

  const surfaces = Array.isArray(arena.surfaces) ? arena.surfaces : null;
  if (!surfaces) error("realtime.arena.surfaces", "Surfaces must be an array.");
  else {
    if (surfaces.length > LEVEL_VALIDATION_LIMITS.maxSurfaces) error("realtime.arena.surfaces", `At most ${LEVEL_VALIDATION_LIMITS.maxSurfaces} surfaces are allowed.`);
    const seenIds = new Set<string>();
    surfaces.forEach((surface, index) => {
      const path = `realtime.arena.surfaces[${index}]`;
      if (!isRecord(surface)) {
        error(path, "Surface must be an object.");
        return;
      }
      if (typeof surface.id !== "string" || !surface.id.trim()) error(`${path}.id`, "Surface id is required.");
      else if (seenIds.has(surface.id)) error(`${path}.id`, "Surface id must be unique.");
      else seenIds.add(surface.id);
      if (!["road", "sidewalk", "curb", "marking", "patch", "other"].includes(String(surface.kind))) error(`${path}.kind`, "Unknown surface kind.");
      if (!isFiniteNumber(surface.elevation)) error(`${path}.elevation`, "Elevation must be finite.");
      if (!isFiniteNumber(surface.thickness) || surface.thickness <= 0) error(`${path}.thickness`, "Thickness must be positive.");
      if (!isHex(surface.color)) error(`${path}.color`, "Surface color must be a hex color.");
      if (!validAssetUrl(surface.textureUrl)) error(`${path}.textureUrl`, "Surface texture URL is invalid.");
      if (surface.shape === "rect") {
        if (!isFiniteNumber(surface.width) || surface.width <= 0) error(`${path}.width`, "Surface width must be positive.");
        if (!isFiniteNumber(surface.depth) || surface.depth <= 0) error(`${path}.depth`, "Surface depth must be positive.");
        if (!isFiniteNumber(surface.rotation)) error(`${path}.rotation`, "Surface rotation must be finite.");
      } else if (surface.shape === "polygon") {
        if (!Array.isArray(surface.points) || surface.points.length < 3) error(`${path}.points`, "Polygon surface needs at least 3 points.");
        else if (surface.points.length > LEVEL_VALIDATION_LIMITS.maxPolygonPoints) error(`${path}.points`, "Polygon surface has too many points.");
      } else {
        error(`${path}.shape`, "Surface shape must be rect or polygon.");
      }
    });
  }

  const groups = Array.isArray(raw.groups) ? raw.groups : [];
  const groupIds = new Set<string>();
  if (Array.isArray(raw.groups)) {
    if (groups.length > LEVEL_VALIDATION_LIMITS.maxGroups) error("realtime.groups", `At most ${LEVEL_VALIDATION_LIMITS.maxGroups} groups are allowed.`);
    groups.forEach((group, index) => {
      const path = `realtime.groups[${index}]`;
      if (!isRecord(group)) {
        error(path, "Group must be an object.");
        return;
      }
      if (typeof group.id !== "string" || !group.id.trim()) error(`${path}.id`, "Group id is required.");
      else if (groupIds.has(group.id)) error(`${path}.id`, "Group id must be unique.");
      else groupIds.add(group.id);
      if (typeof group.name !== "string" || !group.name.trim()) error(`${path}.name`, "Group name is required.");
    });
    groups.forEach((group, index) => {
      if (!isRecord(group) || group.parentGroupId == null || group.parentGroupId === "") return;
      if (!groupIds.has(String(group.parentGroupId))) error(`realtime.groups[${index}].parentGroupId`, "Parent group does not exist.");
      if (group.parentGroupId === group.id) error(`realtime.groups[${index}].parentGroupId`, "A group cannot be its own parent.");
    });
  }

  const scenery = Array.isArray(raw.scenery) ? raw.scenery : null;
  if (!scenery) error("realtime.scenery", "Scenery must be an array.");
  else {
    if (scenery.length > LEVEL_VALIDATION_LIMITS.maxScenery) error("realtime.scenery", `At most ${LEVEL_VALIDATION_LIMITS.maxScenery} scenery objects are allowed.`);
    const seenScenery = new Set<string>();
    const seenLights = new Set<string>();
    scenery.forEach((item, index) => {
      const path = `realtime.scenery[${index}]`;
      if (!isRecord(item)) {
        error(path, "Scenery object must be an object.");
        return;
      }
      if (typeof item.id !== "string" || !item.id.trim()) error(`${path}.id`, "Scenery id is required.");
      else if (seenScenery.has(item.id)) error(`${path}.id`, "Scenery id must be unique.");
      else seenScenery.add(item.id);
      if (typeof item.name !== "string" || !item.name.trim()) error(`${path}.name`, "Scenery name is required.");
      if (!validAssetUrl(item.url)) error(`${path}.url`, "Asset URL must be empty, a site path, a procedural:// path or an http(s) URL.");
      if (!Array.isArray(item.position) || item.position.length !== 3 || !item.position.every(isFiniteNumber)) error(`${path}.position`, "Position must be three finite numbers.");
      if (!Array.isArray(item.rotation) || item.rotation.length !== 3 || !item.rotation.every(isFiniteNumber)) error(`${path}.rotation`, "Rotation must be three finite numbers.");
      if (!Array.isArray(item.scale) || item.scale.length !== 3 || !item.scale.every((value: unknown) => isFiniteNumber(value) && value > 0 && value <= 1000)) {
        error(`${path}.scale`, "Scale must be three positive finite numbers.");
      }
      if (item.groupId != null && item.groupId !== "" && !groupIds.has(String(item.groupId))) {
        error(`${path}.groupId`, "Scenery references a group that does not exist.");
      }
      const colliders = Array.isArray(item.colliders)
        ? item.colliders
        : (isRecord(item.collider) ? [item.collider] : null);
      if (!colliders) {
        error(`${path}.colliders`, "Scenery collider definition is required.");
      } else {
        if (colliders.length > LEVEL_VALIDATION_LIMITS.maxCollidersPerObject) {
          error(`${path}.colliders`, `At most ${LEVEL_VALIDATION_LIMITS.maxCollidersPerObject} colliders are allowed per object.`);
        }
        colliders.forEach((collider, colliderIndex) => {
          if (!isRecord(collider)) {
            error(`${path}.colliders[${colliderIndex}]`, "Collider must be an object.");
            return;
          }
          validateColliderShape(collider, `${path}.colliders[${colliderIndex}]`, error);
        });
      }
    });

    const lights = Array.isArray(raw.lights) ? raw.lights : null;
    if (!lights) error("realtime.lights", "Lights must be an array.");
    else {
      if (lights.length > LEVEL_VALIDATION_LIMITS.maxLights) error("realtime.lights", `At most ${LEVEL_VALIDATION_LIMITS.maxLights} point lights are allowed.`);
      lights.forEach((light, index) => {
        const path = `realtime.lights[${index}]`;
        if (!isRecord(light)) {
          error(path, "Light must be an object.");
          return;
        }
        if (typeof light.id !== "string" || !light.id.trim()) error(`${path}.id`, "Light id is required.");
        else if (seenLights.has(light.id)) error(`${path}.id`, "Light id must be unique.");
        else seenLights.add(light.id);
        if (!Array.isArray(light.position) || light.position.length !== 3 || !light.position.every(isFiniteNumber)) error(`${path}.position`, "Light position must be three finite numbers.");
        if (!isHex(light.color)) error(`${path}.color`, "Light color must be a hex color.");
        if (!isFiniteNumber(light.intensity) || light.intensity < 0) error(`${path}.intensity`, "Light intensity must be zero or positive.");
        if (!isFiniteNumber(light.range) || light.range <= 0) error(`${path}.range`, "Light range must be positive.");
      });
    }
  }

  const spawns = isRecord(arena.spawns) ? arena.spawns : null;
  if (!spawns) error("realtime.arena.spawns", "Spawns are required.");
  else {
    const validatePoints = (key: "heroPoints" | "enemyPoints", max: number) => {
      const points = Array.isArray(spawns[key]) ? spawns[key] as unknown[] : null;
      if (!points) {
        error(`realtime.arena.spawns.${key}`, `${key} must be an array.`);
        return;
      }
      if (points.length > max) error(`realtime.arena.spawns.${key}`, `At most ${max} points are allowed.`);
      const seen = new Set<string>();
      points.forEach((point, index) => {
        const path = `realtime.arena.spawns.${key}[${index}]`;
        if (!isRecord(point)) {
          error(path, "Spawn point must be an object.");
          return;
        }
        if (typeof point.id !== "string" || !point.id.trim()) error(`${path}.id`, "Spawn id is required.");
        else if (seen.has(point.id)) error(`${path}.id`, "Spawn id must be unique.");
        else seen.add(point.id);
        if (!isFiniteNumber(point.x) || !isFiniteNumber(point.z)) error(path, "Spawn coordinates must be finite numbers.");
        if (!isFiniteNumber(point.heading)) error(`${path}.heading`, "Spawn heading must be finite.");
      });
    };
    validatePoints("heroPoints", LEVEL_VALIDATION_LIMITS.maxHeroSpawns);
    validatePoints("enemyPoints", LEVEL_VALIDATION_LIMITS.maxEnemySpawns);
  }

  const lighting = isRecord(raw.lighting) ? raw.lighting : null;
  if (!lighting) error("realtime.lighting", "Lighting is required.");
  else {
    if (!isHex(lighting.ambientColor)) error("realtime.lighting.ambientColor", "Ambient color must be a hex color.");
    if (!isHex(lighting.sunColor)) error("realtime.lighting.sunColor", "Sun color must be a hex color.");
    if (!isFiniteNumber(lighting.sunElevation) || lighting.sunElevation < 0.1 || lighting.sunElevation > 89.9) error("realtime.lighting.sunElevation", "Sun elevation must be between 0.1 and 89.9 degrees.");
  }

  const atmosphere = isRecord(raw.atmosphere) ? raw.atmosphere : null;
  if (!atmosphere) error("realtime.atmosphere", "Atmosphere is required.");
  else {
    const sky = isRecord(atmosphere.sky) ? atmosphere.sky : null;
    if (!sky) error("realtime.atmosphere.sky", "Sky is required.");
    else if (![sky.topColor, sky.horizonColor, sky.groundColor].every(isHex)) error("realtime.atmosphere.sky", "Sky colors must be hex colors.");
    const fog = isRecord(atmosphere.fog) ? atmosphere.fog : null;
    if (!fog) error("realtime.atmosphere.fog", "Fog is required.");
    else if (!isHex(fog.color)) error("realtime.atmosphere.fog.color", "Fog color must be a hex color.");
  }

  const effects = isRecord(raw.effects) ? raw.effects : null;
  if (!effects) error("realtime.effects", "Effects are required.");
  else if (!["clear", "rain", "snow", "fog", "storm"].includes(String(effects.weather))) error("realtime.effects.weather", "Unknown weather type.");

  if (issues.every(issue => issue.severity !== "error")) {
    // Spawn points are validated in world space against normalized bounds and colliders.
    const normalized = raw as unknown as RealtimeEnvironmentDefinition;
    if (bounds && Array.isArray(bounds.center) && spawns) {
      let colliders: ReturnType<typeof collidersFromDefinition> = [];
      try {
        colliders = collidersFromDefinition(normalized);
      } catch {
        colliders = [];
      }
      const checkPoints = (key: "heroPoints" | "enemyPoints") => {
        const points = Array.isArray(spawns[key]) ? spawns[key] as unknown[] : [];
        points.forEach((point, index) => {
          const path = `realtime.arena.spawns.${key}[${index}]`;
          if (!isRecord(point) || !isFiniteNumber(point.x) || !isFiniteNumber(point.z)) return;
          if (point.enabled === false) return;
          const position = { x: point.x, z: point.z };
          if (!isPointInsideBounds(normalized.arena.bounds, position, LEVEL_VALIDATION_LIMITS.spawnBodyRadius)) {
            error(path, "Spawn point is outside arena bounds.");
          } else if (isCircleBlocked(position, LEVEL_VALIDATION_LIMITS.spawnBodyRadius, colliders)) {
            error(path, "Spawn point is inside a movement-blocking collider.");
          }
        });
      };
      checkPoints("heroPoints");
      checkPoints("enemyPoints");
    }
    if (Array.isArray(raw.lights) && raw.lights.length > 16) warning("realtime.lights", "More than 16 point lights can reduce game frame rate.");
    if (Array.isArray(raw.scenery) && raw.scenery.length > 150) warning("realtime.scenery", "More than 150 scenery objects can increase load time.");
  }
  validateMission(raw as unknown as RealtimeEnvironmentDefinition, (path, message, severity = "error") => {
    issues.push({ path, message, severity });
  });
  return issues;
}

export function validateLevelDocument(identity: EnvironmentIdentityInput, realtime: RealtimeEnvironmentDefinition): ValidationIssue[] {
  return [...validateIdentity(identity), ...validateRealtimeEnvironment(realtime)];
}

export function errorsOnly(issues: ValidationIssue[]): ValidationIssue[] {
  return issues.filter(issue => issue.severity === "error");
}
