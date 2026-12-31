import {
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  ParticleSystem,
  PointLight,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from "@babylonjs/core";
import type { AbstractMesh } from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import {
  boundsCenter,
  boundsExtentRadius,
  polygonWorldPoints,
} from "../bounds";
import {
  collidersFromDefinition,
  legacyObstaclesFromColliders,
  type Collider2D,
  type LegacyObstacle,
} from "../collision";
import { triangulatePolygon } from "../geometry";
import {
  REALTIME_ENVIRONMENT_SCHEMA_VERSION,
  type ArenaBounds,
  type RealtimeEnvironmentDefinition,
  type RealtimeEnvironmentScenery,
  type RealtimeSpawnPoint,
  type Vec2,
} from "../types";
import {
  instantiateLevelAsset,
  releaseLevelAssetOwner,
  type LevelAssetInstance,
} from "./assetCache";
import { buildProceduralAsset, type ProceduralAssetRuntime } from "./proceduralAssets";

export type RealtimeEnvironmentRuntime = {
  root: TransformNode;
  ambient: HemisphericLight;
  key: DirectionalLight;
  fill: DirectionalLight;
  pointLights: PointLight[];
  shadowGenerator: ShadowGenerator;
  bounds: ArenaBounds;
  /** Legacy circular-radius view. For non-circle bounds this is the extent radius. */
  arenaRadius: number;
  spawnCenter: { x: number; z: number };
  colliders: Collider2D[];
  /** Legacy circle obstacle list derived from colliders. */
  obstacles: LegacyObstacle[];
  /** Editor hook: live scenery roots by scenery id. */
  sceneryNodes: Map<string, AbstractMesh | TransformNode>;
  /** Editor hook: place/update/remove one live scenery object without rebuilding. */
  updateSceneryTransform: (id: string, item: RealtimeEnvironmentScenery) => boolean;
  dispose: () => void;
};

export type RealtimeEnvironmentRenderOptions = {
  shadowsEnabled?: boolean;
  shadowMapSize?: number;
  shadowBlurKernel?: number;
  showSpawnMarkers?: boolean;
  /** Particle density multiplier for reduced mobile/performance tiers. Values >= 0.5 keep full density. */
  particleScale?: number;
  /** Enable pointer picking metadata on scenery meshes for the editor. */
  pickableScenery?: boolean;
  /** Hide editor-only hidden scenery in the editor preview. */
  respectEditorHidden?: boolean;
  /** Optional callback used by the studio to attach gizmos to loaded roots. */
  onSceneryLoaded?: (id: string, root: AbstractMesh | TransformNode) => void;
  onSceneryError?: (id: string, error: unknown) => void;
};

type DisposableMaterial = { dispose: () => void };

function color(value: string, fallback = "#ffffff"): Color3 {
  try {
    return Color3.FromHexString(value);
  } catch {
    return Color3.FromHexString(fallback);
  }
}

function toUpper(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function buildSpawnPoints(
  spawns: RealtimeEnvironmentDefinition["arena"]["spawns"],
  team: "hero" | "enemy",
  count: number,
): Array<{ x: number; z: number; heading: number }> {
  const all = team === "hero" ? spawns.heroPoints : spawns.enemyPoints;
  const explicit = all.filter(point => point.enabled !== false);
  if (explicit.length > 0) {
    return Array.from({ length: count }, (_, index) => {
      const point: RealtimeSpawnPoint | undefined = explicit[index % explicit.length];
      return {
        x: point?.x ?? spawns.centerX,
        z: point?.z ?? spawns.centerZ,
        heading: point?.heading ?? 0,
      };
    });
  }
  if (team === "hero") {
    return Array.from({ length: count }, (_, index) => {
      if (index === 0) return { x: spawns.centerX, z: spawns.centerZ, heading: 0 };
      const sideIndex = index === 1 ? -1 : 1;
      return {
        x: spawns.centerX + sideIndex * spawns.heroFormationSide,
        z: spawns.centerZ - spawns.heroFormationBack,
        heading: 0,
      };
    });
  }
  const angles = [0, (Math.PI * 2) / 3, -(Math.PI * 2) / 3, Math.PI / 3, -(Math.PI * 2) / 3, Math.PI, Math.PI / 2];
  return Array.from({ length: count }, (_, index) => {
    const angle = angles[index % angles.length] ?? 0;
    const x = spawns.centerX + Math.sin(angle) * spawns.enemySpawnDistance;
    const z = spawns.centerZ + Math.cos(angle) * spawns.enemySpawnDistance;
    return {
      x,
      z,
      heading: Math.atan2(spawns.centerX - x, spawns.centerZ - z),
    };
  });
}

function boundsBoundaryPoints(bounds: ArenaBounds): Vec2[] {
  if (bounds.shape === "rect") {
    const hw = bounds.width / 2;
    const hd = bounds.depth / 2;
    const corners: Array<[number, number]> = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
    const cos = Math.cos(bounds.rotation);
    const sin = Math.sin(bounds.rotation);
    return corners.map(([x, z]) => ({
      x: bounds.center[0] + x * cos + z * sin,
      z: bounds.center[1] - x * sin + z * cos,
    }));
  }
  if (bounds.shape === "polygon") {
    return polygonWorldPoints(bounds);
  }
  return [];
}

/**
 * Build a flat mesh from a polygon using ear clipping so concave shapes render
 * correctly. Points are in the mesh's local XZ space.
 */
function createFlatPolygonMesh(
  name: string,
  points: Array<[number, number]>,
  scene: Scene,
  material?: DisposableMaterial,
): Mesh {
  const mesh = new Mesh(name, scene);
  const triangles = triangulatePolygon(points);
  if (!triangles.length) return mesh;
  const vertexMap = new Map<string, number>();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const keyOf = (point: [number, number]) => `${point[0].toFixed(5)}:${point[1].toFixed(5)}`;
  const vertexIndex = (point: [number, number]) => {
    const key = keyOf(point);
    const existing = vertexMap.get(key);
    if (existing != null) return existing;
    const index = positions.length / 3;
    vertexMap.set(key, index);
    positions.push(point[0], 0, point[1]);
    uvs.push(point[0] * 0.05, point[1] * 0.05);
    return index;
  };
  for (const triangle of triangles) {
    // Winding chosen so normals face +Y in Babylon's left-handed scene.
    const a = vertexIndex(triangle[0]);
    const b = vertexIndex(triangle[2]);
    const c = vertexIndex(triangle[1]);
    indices.push(a, b, c);
  }
  const normals = new Array(positions.length).fill(0);
  for (let index = 0; index < positions.length; index += 3) {
    normals[index + 1] = 1;
  }
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.uvs = uvs;
  vertexData.applyToMesh(mesh);
  if (material) mesh.material = material as unknown as PBRMaterial;
  return mesh;
}

function applySceneryTransform(root: AbstractMesh | TransformNode, item: RealtimeEnvironmentScenery, snapMode: string | undefined): void {
  const useGroundSnap = snapMode ? snapMode === "ground" : item.groundSnap;
  root.position.set(
    item.position[0],
    useGroundSnap ? 0 : item.position[1],
    item.position[2],
  );
  root.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
  root.scaling.set(item.scale[0], item.scale[1], item.scale[2]);
  root.computeWorldMatrix(true);
}

export function createRealtimeEnvironment(
  scene: Scene,
  environment: RealtimeEnvironmentDefinition,
  options: RealtimeEnvironmentRenderOptions = {},
): RealtimeEnvironmentRuntime {
  const root = new TransformNode("realtime-environment-root", scene);
  const ownedMeshes: AbstractMesh[] = [];
  const ownedMaterials: DisposableMaterial[] = [];
  const ownedTextures: Array<{ dispose: () => void }> = [];
  const particleSystems: ParticleSystem[] = [];
  const sceneryInstances: LevelAssetInstance[] = [];
  const proceduralAssets: ProceduralAssetRuntime[] = [];
  const sceneryNodes = new Map<string, AbstractMesh | TransformNode>();
  const cacheOwner = {};
  const pointLights: PointLight[] = [];
  const observers: Array<{ remove: () => void }> = [];

  let disposed = false;
  const sky = environment.atmosphere.sky;
  const fog = environment.atmosphere.fog;
  const lighting = environment.lighting;
  const groundConfig = environment.arena.ground;
  const boundaryConfig = environment.arena.boundary;
  const bounds = environment.arena.bounds;
  const center = boundsCenter(bounds);
  const extentRadius = boundsExtentRadius(bounds);
  const spawns = environment.arena.spawns;
  const colliders = collidersFromDefinition(environment);

  // Scene background, exposure and fog.
  const clear = color(sky.groundColor, "#101827");
  scene.clearColor = new Color4(clear.r, clear.g, clear.b, 1);
  scene.imageProcessingConfiguration.exposure = lighting.exposure;
  scene.imageProcessingConfiguration.contrast = 1.08;
  if (fog.enabled) {
    scene.fogMode = fog.mode === "linear" ? Scene.FOGMODE_LINEAR : Scene.FOGMODE_EXP2;
    scene.fogColor = color(fog.color, sky.horizonColor);
    scene.fogDensity = fog.density;
    scene.fogStart = fog.start;
    scene.fogEnd = Math.max(fog.start + 1, fog.end, extentRadius * 2.2);
  } else {
    scene.fogMode = Scene.FOGMODE_NONE;
  }
  scene.fogEnabled = fog.enabled;

  // Main lights and shadows.
  const ambient = new HemisphericLight("environment-ambient", new Vector3(0, 1, 0), scene);
  ambient.intensity = lighting.ambientIntensity;
  ambient.diffuse = color(lighting.ambientColor, "#dcecff");
  ambient.groundColor = color(lighting.ambientGroundColor, "#1c2433");
  ambient.parent = root;

  const azimuth = (lighting.sunAzimuth * Math.PI) / 180;
  const elevation = (lighting.sunElevation * Math.PI) / 180;
  const sunDirection = new Vector3(
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.cos(azimuth),
  );
  const key = new DirectionalLight("environment-sun", sunDirection.scale(-1), scene);
  key.position = sunDirection.scale(Math.max(14, extentRadius * 1.2));
  key.intensity = lighting.sunIntensity;
  key.diffuse = color(lighting.sunColor, "#fff2db");
  key.parent = root;

  const fill = new DirectionalLight("environment-fill", new Vector3(0.6, -0.4, -0.6), scene);
  fill.position = new Vector3(-5, 5, 5);
  fill.intensity = lighting.fillIntensity;
  fill.diffuse = color(lighting.fillColor, "#8cb8ff");
  fill.parent = root;

  for (const light of environment.lights ?? []) {
    if (!light.enabled) continue;
    const point = new PointLight(`environment-point-light-${light.id}`, new Vector3(...light.position), scene);
    point.diffuse = color(light.color, "#ffd9a0");
    point.intensity = light.intensity;
    point.range = light.range;
    point.parent = root;
    pointLights.push(point);
  }

  const shadowsEnabled = options.shadowsEnabled ?? lighting.shadowsEnabled;
  const shadowGenerator = new ShadowGenerator(options.shadowMapSize ?? 1024, key);
  shadowGenerator.useBlurExponentialShadowMap = true;
  shadowGenerator.blurKernel = options.shadowBlurKernel ?? 16;
  shadowGenerator.setDarkness(shadowsEnabled ? Math.max(0.15, 0.65 - lighting.shadowIntensity * 0.5) : 1);
  scene.shadowsEnabled = shadowsEnabled;

  // Sky dome: gradient + clouds + stars, or an optional equirectangular image.
  const skyDiameter = Math.max(180, extentRadius * 3.2 + 90);
  const skyDome = MeshBuilder.CreateSphere(
    "environment-sky-dome",
    { diameter: skyDiameter, segments: 32 },
    scene,
  );
  skyDome.infiniteDistance = true;
  skyDome.isPickable = false;
  skyDome.parent = root;
  ownedMeshes.push(skyDome);
  const skyMaterial = new StandardMaterial("environment-sky-material", scene);
  skyMaterial.disableLighting = true;
  skyMaterial.backFaceCulling = false;
  skyMaterial.diffuseColor = Color3.Black();
  const skyTexture = new DynamicTexture("environment-sky-texture", { width: 1024, height: 512 }, scene, false);
  const ctx = skyTexture.getContext() as unknown as CanvasRenderingContext2D;
  const gradient = ctx.createLinearGradient(0, 0, 0, 512);
  gradient.addColorStop(0, sky.topColor);
  gradient.addColorStop(0.58, sky.horizonColor);
  gradient.addColorStop(1, sky.groundColor);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1024, 512);
  const cloudCount = Math.round(4 + sky.cloudiness * 36);
  for (let index = 0; index < cloudCount; index += 1) {
    const x = (index * 173 + 61) % 1024;
    const y = 235 + ((index * 47) % 120);
    const width = 70 + (index % 5) * 24;
    const height = 12 + (index % 4) * 8;
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (sky.stars) {
    for (let index = 0; index < 150; index += 1) {
      const x = (index * 137 + 29) % 1024;
      const y = (index * 83 + 17) % 250;
      ctx.fillStyle = index % 7 === 0 ? "rgba(255,255,255,0.95)" : "rgba(210,225,255,0.62)";
      ctx.beginPath();
      ctx.arc(x, y, index % 7 === 0 ? 1.8 : 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  skyTexture.update();
  skyMaterial.emissiveTexture = skyTexture;
  ownedTextures.push(skyTexture);
  if (sky.backgroundUrl) {
    try {
      const backgroundTexture = new Texture(sky.backgroundUrl, scene);
      backgroundTexture.wrapU = 1;
      skyMaterial.emissiveTexture = backgroundTexture;
      ownedTextures.push(backgroundTexture);
    } catch (error) {
      console.warn("Unable to load sky background texture:", error);
    }
  }
  skyDome.material = skyMaterial;
  ownedMaterials.push(skyMaterial);

  // Arena ground, boundary trim, inner ring and sector pads.
  const groundColor = color(groundConfig.color, "#131b29");
  const groundMaterial = new PBRMaterial("environment-arena-ground-material", scene);
  groundMaterial.albedoColor = groundColor;
  groundMaterial.metallic = groundConfig.metallic;
  groundMaterial.roughness = groundConfig.roughness;
  groundMaterial.emissiveColor = color(groundConfig.emissiveColor, "#000000");
  groundMaterial.emissiveIntensity = groundConfig.emissiveIntensity;
  if (groundConfig.textureUrl) {
    try {
      const groundTexture = new Texture(groundConfig.textureUrl, scene);
      groundTexture.uScale = groundConfig.textureScale;
      groundTexture.vScale = groundConfig.textureScale;
      groundMaterial.albedoTexture = groundTexture;
      ownedTextures.push(groundTexture);
    } catch (error) {
      console.warn("Unable to load arena ground texture:", error);
    }
  }
  ownedMaterials.push(groundMaterial);
  if (groundConfig.shape === "polygon" && Array.isArray(groundConfig.points) && groundConfig.points.length >= 3) {
    const ground = createFlatPolygonMesh("environment-arena-ground", groundConfig.points, scene, groundMaterial);
    ground.position.set(center.x, 0, center.z);
    ground.receiveShadows = true;
    ground.isPickable = false;
    ground.parent = root;
    ownedMeshes.push(ground);
  } else {
    const ground = groundConfig.shape === "rect"
      ? MeshBuilder.CreateBox(
          "environment-arena-ground",
          { width: groundConfig.width, height: groundConfig.thickness, depth: groundConfig.depth },
          scene,
        )
      : MeshBuilder.CreateCylinder(
          "environment-arena-ground",
          {
            height: groundConfig.thickness,
            diameter: groundConfig.diameter,
            tessellation: 96,
          },
          scene,
        );
    ground.position.y = -groundConfig.thickness / 2;
    ground.receiveShadows = true;
    ground.isPickable = false;
    ground.parent = root;
    ground.material = groundMaterial;
    ownedMeshes.push(ground);
  }

  // Flat layered surfaces (roads, sidewalks, curbs, markings, patches).
  for (const surface of environment.arena.surfaces ?? []) {
    if (!surface.enabled) continue;
    const material = new PBRMaterial(`environment-surface-material-${surface.id}`, scene);
    material.albedoColor = color(surface.color, "#23262d");
    material.metallic = surface.metallic;
    material.roughness = surface.roughness;
    material.emissiveColor = color(surface.emissiveColor, "#000000");
    material.emissiveIntensity = surface.emissiveIntensity;
    if (surface.textureUrl) {
      try {
        const surfaceTexture = new Texture(surface.textureUrl, scene);
        surfaceTexture.uScale = surface.textureScale;
        surfaceTexture.vScale = surface.textureScale;
        material.albedoTexture = surfaceTexture;
        ownedTextures.push(surfaceTexture);
      } catch (error) {
        console.warn(`Unable to load surface texture for "${surface.name}":`, error);
      }
    }
    ownedMaterials.push(material);
    let mesh: Mesh;
    if (surface.shape === "polygon") {
      mesh = createFlatPolygonMesh(`environment-surface-${surface.id}`, surface.points, scene, material);
      mesh.position.set(surface.center[0], surface.elevation, surface.center[1]);
    } else {
      mesh = MeshBuilder.CreateBox(
        `environment-surface-${surface.id}`,
        { width: surface.width, height: surface.thickness, depth: surface.depth },
        scene,
      );
      mesh.position.set(
        surface.center[0],
        surface.elevation - surface.thickness / 2,
        surface.center[1],
      );
      mesh.rotation.y = surface.rotation;
    }
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.material = material;
    mesh.parent = root;
    ownedMeshes.push(mesh);
  }

  if (bounds.shape === "circle") {
    // Preserve the original circular boundary, inner ring and sector pads.
    if (boundaryConfig.showBoundary) {
      const trim = MeshBuilder.CreateTorus(
        "environment-arena-boundary-trim",
        { diameter: Math.max(0.5, boundaryConfig.trimDiameter), thickness: 0.06, tessellation: 128 },
        scene,
      );
      trim.position.set(center.x, 0.005, center.z);
      trim.isPickable = false;
      trim.parent = root;
      ownedMeshes.push(trim);
      const trimMaterial = new StandardMaterial("environment-arena-boundary-trim-material", scene);
      trimMaterial.diffuseColor = color(boundaryConfig.trimColor, "#0f1c30");
      trimMaterial.emissiveColor = color(boundaryConfig.trimEmissiveColor, "#14385a");
      trim.material = trimMaterial;
      ownedMaterials.push(trimMaterial);
    }

    if (boundaryConfig.showInnerRing && boundaryConfig.innerRingDiameter > 0) {
      const ring = MeshBuilder.CreateTorus(
        "environment-arena-inner-ring",
        { diameter: boundaryConfig.innerRingDiameter, thickness: 0.035, tessellation: 96 },
        scene,
      );
      ring.position.set(center.x, 0.012, center.z);
      ring.isPickable = false;
      ring.receiveShadows = false;
      ring.parent = root;
      ownedMeshes.push(ring);
      const ringMaterial = new StandardMaterial("environment-arena-inner-ring-material", scene);
      ringMaterial.emissiveColor = color(boundaryConfig.trimEmissiveColor, "#14385a");
      ringMaterial.diffuseColor = color(boundaryConfig.trimColor, "#0f1c30");
      ringMaterial.alpha = 0.55;
      ring.material = ringMaterial;
      ownedMaterials.push(ringMaterial);
    }

    if (boundaryConfig.showSectorPads) {
      const padMaterial = new PBRMaterial("environment-arena-sector-pad-material", scene);
      padMaterial.albedoColor = groundColor.scale(0.65);
      padMaterial.metallic = 0.45;
      padMaterial.roughness = 0.5;
      padMaterial.emissiveColor = groundColor.scale(0.18);
      ownedMaterials.push(padMaterial);
      for (let index = 0; index < 4; index += 1) {
        const angle = (index * Math.PI) / 2;
        const pad = MeshBuilder.CreateCylinder(
          `environment-arena-sector-pad-${index}`,
          {
            height: 0.035,
            diameter: boundaryConfig.sectorPadDiameter,
            tessellation: 24,
          },
          scene,
        );
        pad.position.set(
          center.x + Math.cos(angle) * boundaryConfig.sectorPadRadius,
          -0.02,
          center.z + Math.sin(angle) * boundaryConfig.sectorPadRadius,
        );
        pad.material = padMaterial;
        pad.isPickable = false;
        pad.receiveShadows = false;
        pad.parent = root;
        ownedMeshes.push(pad);
      }
    }
  } else if (boundaryConfig.showBoundary) {
    // Rect and polygon boundaries use flat edge strips in the same trim colors.
    const points = boundsBoundaryPoints(bounds);
    const stripMaterial = new StandardMaterial("environment-arena-bounds-strip-material", scene);
    stripMaterial.diffuseColor = color(boundaryConfig.trimColor, "#0f1c30");
    stripMaterial.emissiveColor = color(boundaryConfig.trimEmissiveColor, "#14385a");
    ownedMaterials.push(stripMaterial);
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-4) continue;
      const strip = MeshBuilder.CreateBox(
        `environment-arena-bounds-strip-${index}`,
        { width: length, height: 0.06, depth: 0.08 },
        scene,
      );
      strip.position.set((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
      strip.rotation.y = Math.atan2(-dz, dx);
      strip.isPickable = false;
      strip.parent = root;
      strip.material = stripMaterial;
      ownedMeshes.push(strip);
    }
  }

  if (options.showSpawnMarkers) {
    const explicitHeroes = (spawns.heroPoints ?? []).filter(point => point.enabled !== false);
    const explicitEnemies = (spawns.enemyPoints ?? []).filter(point => point.enabled !== false);
    const spawnMarkerMeshes: Array<{ x: number; z: number; team: "hero" | "enemy" }> = [
      ...(explicitHeroes.length
        ? explicitHeroes.map(point => ({ x: point.x, z: point.z, team: "hero" as const }))
        : buildSpawnPoints(spawns, "hero", 3).map(point => ({ ...point, team: "hero" as const }))),
      ...(explicitEnemies.length
        ? explicitEnemies.map(point => ({ x: point.x, z: point.z, team: "enemy" as const }))
        : buildSpawnPoints(spawns, "enemy", 1).map(point => ({ ...point, team: "enemy" as const }))),
    ];
    for (let markerIndex = 0; markerIndex < spawnMarkerMeshes.length; markerIndex += 1) {
      const marker = spawnMarkerMeshes[markerIndex];
      const ring = MeshBuilder.CreateTorus(
        `environment-spawn-marker-${marker.team}-${markerIndex}`,
        { diameter: marker.team === "hero" ? 1.15 : 1.4, thickness: 0.055, tessellation: 40 },
        scene,
      );
      ring.position.set(marker.x, 0.04, marker.z);
      ring.isPickable = false;
      ring.parent = root;
      ownedMeshes.push(ring);
      const material = new StandardMaterial(
        `environment-spawn-marker-material-${marker.team}-${ring.uniqueId}`,
        scene,
      );
      material.disableLighting = true;
      material.emissiveColor = marker.team === "hero" ? new Color3(0.12, 0.9, 1) : new Color3(1, 0.22, 0.16);
      material.alpha = 0.85;
      ring.material = material;
      ownedMaterials.push(material);
    }
  }

  const markMeshes = (id: string, meshes: AbstractMesh[], rootNode: AbstractMesh | TransformNode) => {
    for (const mesh of meshes) {
      mesh.isPickable = Boolean(options.pickableScenery);
      mesh.checkCollisions = false;
      mesh.metadata = {
        ...(mesh.metadata ?? {}),
        environmentSceneryId: id,
      };
    }
    rootNode.metadata = {
      ...(rootNode.metadata ?? {}),
      environmentSceneryId: id,
    };
  };

  // Scenery models are loaded from their preserved URLs with placement,
  // rotation, per-axis scale, visibility, shadow and collision metadata.
  const loadScenery = async (item: RealtimeEnvironmentScenery) => {
    if (disposed || !item.url) return;
    if (!item.visible) return;
    if (options.respectEditorHidden && item.editorHidden) return;
    if (item.kind === "sky" || item.kind === "hdri" || item.kind === "texture") return;
    if (item.url.startsWith("procedural://")) {
      const procedural = buildProceduralAsset(scene, item.url, item.id, item.name);
      if (!procedural) return;
      if (disposed || scene.isDisposed) {
        procedural.dispose();
        return;
      }
      proceduralAssets.push(procedural);
      procedural.root.position.set(
        item.position[0],
        item.snapMode === "ground" || (item.snapMode !== "surface" && item.groundSnap) ? 0 : item.position[1],
        item.position[2],
      );
      procedural.root.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
      procedural.root.scaling.set(item.scale[0], item.scale[1], item.scale[2]);
      procedural.root.name = `environment-scenery-${item.id}`;
      procedural.root.computeWorldMatrix(true);
      for (const mesh of procedural.meshes) {
        mesh.receiveShadows = item.receiveShadows;
        mesh.isPickable = Boolean(options.pickableScenery);
        mesh.metadata = { ...(mesh.metadata ?? {}), environmentSceneryId: item.id };
        if (item.castShadows) shadowGenerator.addShadowCaster(mesh);
        mesh.parent = procedural.root;
      }
      procedural.root.metadata = { ...(procedural.root.metadata ?? {}), environmentSceneryId: item.id };
      sceneryNodes.set(item.id, procedural.root);
      options.onSceneryLoaded?.(item.id, procedural.root);
      return;
    }
    try {
      const instance = await instantiateLevelAsset(scene, item.url, {
        owner: cacheOwner,
        isCancelled: () => disposed || scene.isDisposed,
      });
      if (disposed || scene.isDisposed) {
        instance.dispose();
        return;
      }
      sceneryInstances.push(instance);
      const rootNode = (instance.rootNodes[0] as AbstractMesh | TransformNode | undefined)
        ?? instance.meshes[0]
        ?? instance.transformNodes[0];
      if (rootNode) {
        rootNode.position.set(
          item.position[0],
          item.snapMode === "ground" || (item.snapMode !== "surface" && item.groundSnap) ? 0 : item.position[1],
          item.position[2],
        );
        rootNode.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
        rootNode.scaling.set(item.scale[0], item.scale[1], item.scale[2]);
        rootNode.name = `environment-scenery-${item.id}`;
        rootNode.computeWorldMatrix(true);
        markMeshes(item.id, instance.meshes, rootNode);
        sceneryNodes.set(item.id, rootNode);
        options.onSceneryLoaded?.(item.id, rootNode);
      } else {
        markMeshes(item.id, instance.meshes, new TransformNode(`environment-scenery-${item.id}`, scene));
      }
      for (const mesh of instance.meshes) {
        mesh.receiveShadows = item.receiveShadows;
        if (item.castShadows) shadowGenerator.addShadowCaster(mesh);
      }
    } catch (error) {
      if (!disposed && !scene.isDisposed) {
        console.warn(`Unable to load environment scenery "${item.name}":`, error);
        options.onSceneryError?.(item.id, error);
      }
    }
  };
  for (const item of environment.scenery) void loadScenery(item);

  const obstacles = legacyObstaclesFromColliders(colliders);

  // Supported weather and ambient particle effects.
  // Reduced density applies only to the performance tier so desktop visuals keep their full look.
  const particleDensity = options.particleScale != null && options.particleScale < 0.5
    ? Math.max(0.1, options.particleScale)
    : 1;
  const particleTexture = (name: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const texture = new DynamicTexture(name, { width: 32, height: 32 }, scene, false);
    const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
    draw(ctx);
    texture.hasAlpha = true;
    texture.update();
    ownedTextures.push(texture);
    return texture;
  };
  const coverageSpread = Math.max(10, extentRadius + 4);
  const createRain = (intensity: number, wind: number) => {
    const texture = particleTexture("environment-rain-texture", ctx => {
      const line = ctx.createLinearGradient(0, 0, 0, 32);
      line.addColorStop(0, "rgba(205,225,255,0)");
      line.addColorStop(0.4, "rgba(220,235,255,0.7)");
      line.addColorStop(1, "rgba(235,245,255,0.95)");
      ctx.fillStyle = line;
      ctx.fillRect(12, 0, 6, 32);
    });
    const rain = new ParticleSystem("environment-rain", Math.max(200, Math.round(3000 * particleDensity)), scene);
    rain.particleTexture = texture;
    rain.emitter = new Vector3(center.x, 9, center.z);
    rain.minEmitBox = new Vector3(-coverageSpread, 2, -coverageSpread);
    rain.maxEmitBox = new Vector3(coverageSpread, 9, coverageSpread);
    rain.color1 = new Color4(0.78, 0.88, 1, 0.95);
    rain.color2 = new Color4(0.94, 0.97, 1, 1);
    rain.colorDead = new Color4(0.82, 0.9, 1, 0);
    rain.direction1 = new Vector3(-0.12 - wind * 0.55, -1, 0.08 + wind * 0.18);
    rain.direction2 = new Vector3(-0.08 - wind * 0.75, -1, 0.18 + wind * 0.28);
    rain.minLifeTime = 0.8;
    rain.maxLifeTime = 1.25;
    rain.minEmitPower = 12;
    rain.maxEmitPower = 16;
    rain.emitRate = Math.round((200 + Math.max(0, Math.min(1, intensity)) * 1800) * particleDensity);
    rain.minSize = 0.2;
    rain.maxSize = 0.3;
    rain.gravity = new Vector3(0, -2, 0);
    rain.updateSpeed = 0.012;
    rain.start();
    particleSystems.push(rain);
  };
  const createSnow = (intensity: number, wind: number) => {
    const texture = particleTexture("environment-snow-texture", ctx => {
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.beginPath();
      ctx.arc(16, 16, 6, 0, Math.PI * 2);
      ctx.fill();
    });
    const snow = new ParticleSystem("environment-snow", Math.max(150, Math.round(1800 * particleDensity)), scene);
    snow.particleTexture = texture;
    snow.emitter = new Vector3(center.x, 8, center.z);
    snow.minEmitBox = new Vector3(-coverageSpread, 1, -coverageSpread);
    snow.maxEmitBox = new Vector3(coverageSpread, 8, coverageSpread);
    snow.color1 = new Color4(1, 1, 1, 0.9);
    snow.color2 = new Color4(0.88, 0.94, 1, 0.9);
    snow.colorDead = new Color4(1, 1, 1, 0);
    snow.direction1 = new Vector3(-wind * 0.8 - 0.08, -0.5, -wind * 0.2);
    snow.direction2 = new Vector3(-wind * 0.5 + 0.08, -0.3, wind * 0.2);
    snow.minLifeTime = 2.2;
    snow.maxLifeTime = 4;
    snow.minEmitPower = 0.5;
    snow.maxEmitPower = 1.1;
    snow.emitRate = Math.round((80 + Math.max(0, Math.min(1, intensity)) * 520) * particleDensity);
    snow.minSize = 0.12;
    snow.maxSize = 0.26;
    snow.gravity = new Vector3(0, -0.35, 0);
    snow.updateSpeed = 0.01;
    snow.start();
    particleSystems.push(snow);
  };
  const createAmbientParticles = (type: "dust" | "embers" | "snow" | "rain", density: number) => {
    if (type === "rain") {
      createRain(density, environment.effects.wind);
      return;
    }
    if (type === "snow") {
      createSnow(density, environment.effects.wind);
      return;
    }
    const colorValue = type === "embers" ? "rgba(255,150,70,0.85)" : "rgba(200,215,235,0.55)";
    const texture = particleTexture(`environment-${type}-texture`, ctx => {
      ctx.fillStyle = colorValue;
      ctx.beginPath();
      ctx.arc(16, 16, 5, 0, Math.PI * 2);
      ctx.fill();
    });
    const particles = new ParticleSystem(`environment-${type}`, Math.max(100, Math.round(600 * particleDensity)), scene);
    particles.particleTexture = texture;
    particles.emitter = new Vector3(center.x, 1.2, center.z);
    const spread = Math.max(8, extentRadius * 0.75);
    particles.minEmitBox = new Vector3(-spread, 0.2, -spread);
    particles.maxEmitBox = new Vector3(spread, 4, spread);
    particles.color1 = type === "embers" ? new Color4(1, 0.55, 0.2, 0.85) : new Color4(0.7, 0.78, 0.9, 0.45);
    particles.color2 = type === "embers" ? new Color4(1, 0.32, 0.1, 0.7) : new Color4(0.85, 0.9, 1, 0.4);
    particles.colorDead = new Color4(0.5, 0.5, 0.5, 0);
    particles.direction1 = new Vector3(-0.2, type === "embers" ? 0.5 : 0.08, -0.2);
    particles.direction2 = new Vector3(0.2, type === "embers" ? 0.9 : 0.22, 0.2);
    particles.minLifeTime = 2;
    particles.maxLifeTime = 5;
    particles.minEmitPower = 0.08;
    particles.maxEmitPower = 0.25;
    particles.emitRate = Math.round((20 + density * 160) * particleDensity);
    particles.minSize = type === "embers" ? 0.05 : 0.07;
    particles.maxSize = type === "embers" ? 0.14 : 0.16;
    particles.start();
    particleSystems.push(particles);
  };

  const weather = environment.effects.weather;
  const effectsIntensity = environment.effects.intensity;
  if (weather === "rain" || weather === "storm") createRain(effectsIntensity, environment.effects.wind);
  if (weather === "snow") createSnow(effectsIntensity, environment.effects.wind);
  if (environment.effects.ambientParticles !== "none") {
    createAmbientParticles(environment.effects.ambientParticles, environment.effects.ambientParticleDensity);
  }

  if (environment.effects.lightning) {
    let flashRemaining = 0;
    let flashCooldown = 2.5;
    let baseSunIntensity = key.intensity;
    const observer = scene.onBeforeRenderObservable.add(() => {
      const dt = scene.getEngine().getDeltaTime() / 1000;
      if (!Number.isFinite(dt) || dt <= 0) return;
      if (flashRemaining > 0) {
        flashRemaining = Math.max(0, flashRemaining - dt);
        key.intensity = flashRemaining > 0 ? baseSunIntensity * 2.5 : baseSunIntensity;
        return;
      }
      flashCooldown -= dt;
      if (flashCooldown <= 0) {
        baseSunIntensity = lighting.sunIntensity;
        flashRemaining = 0.09;
        flashCooldown = 2.6 + Math.random() * 3.2;
        key.intensity = baseSunIntensity * 2.5;
      }
    });
    observers.push({ remove: () => scene.onBeforeRenderObservable.remove(observer) });
  }

  const updateSceneryTransform = (id: string, item: RealtimeEnvironmentScenery): boolean => {
    const node = sceneryNodes.get(id);
    if (!node) return false;
    node.setEnabled(item.visible && !(options.respectEditorHidden && item.editorHidden));
    applySceneryTransform(node, item, item.snapMode);
    return true;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const observer of observers) {
      try {
        observer.remove();
      } catch {
        // Scene teardown may already remove observers.
      }
    }
    observers.length = 0;
    for (const system of particleSystems) {
      try {
        system.stop();
        system.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    particleSystems.length = 0;
    for (const instance of sceneryInstances) {
      try {
        instance.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    sceneryInstances.length = 0;
    for (const procedural of proceduralAssets) {
      try {
        procedural.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    proceduralAssets.length = 0;
    sceneryNodes.clear();
    for (const mesh of ownedMeshes) {
      try {
        if (!mesh.isDisposed()) mesh.dispose(false, false);
      } catch {
        // Disposal is idempotent.
      }
    }
    ownedMeshes.length = 0;
    for (const material of ownedMaterials) {
      try {
        material.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    ownedMaterials.length = 0;
    for (const texture of ownedTextures) {
      try {
        texture.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    ownedTextures.length = 0;
    try {
      shadowGenerator.dispose();
    } catch {
      // Disposal is idempotent.
    }
    for (const light of [ambient, key, fill, ...pointLights]) {
      try {
        light.dispose();
      } catch {
        // Disposal is idempotent.
      }
    }
    try {
      if (!root.isDisposed()) root.dispose();
    } catch {
      // Disposal is idempotent.
    }
    releaseLevelAssetOwner(scene, cacheOwner);
  };

  return {
    root,
    ambient,
    key,
    fill,
    pointLights,
    shadowGenerator,
    bounds,
    arenaRadius: bounds.shape === "circle" ? bounds.radius : extentRadius,
    spawnCenter: { x: spawns.centerX, z: spawns.centerZ },
    colliders,
    obstacles,
    sceneryNodes,
    updateSceneryTransform,
    dispose,
  };
}

export {
  applyPreviewCameraView,
  PREVIEW_CAMERA_VIEWS,
  type PreviewCameraView,
} from "./previewCamera";

export function describeEnvironmentRenderMode(environment: RealtimeEnvironmentDefinition): string {
  return `Sky ${environment.atmosphere.sky.topColor} · ${toUpper(environment.effects.weather)} · ${environment.scenery.length} scenery`;
}

function boundsSummary(bounds: ArenaBounds): string {
  if (bounds.shape === "circle") return `${(bounds.radius * 2).toFixed(1)} m diameter`;
  if (bounds.shape === "rect") return `${bounds.width.toFixed(1)} × ${bounds.depth.toFixed(1)} m`;
  return `${bounds.points.length} point polygon`;
}

/** Convenience metadata for the studio preview status line. */
export function getEnvironmentPreviewSummary(environment: RealtimeEnvironmentDefinition): Array<{ label: string; value: string }> {
  const groundValue = environment.arena.ground.shape === "polygon"
    ? `${(environment.arena.ground.points ?? []).length} point polygon`
    : `${environment.arena.ground.shape === "circle" ? environment.arena.ground.diameter : environment.arena.ground.width} m`;
  return [
    { label: "Playable bounds", value: `${toUpper(environment.arena.bounds.shape)} · ${boundsSummary(environment.arena.bounds)}` },
    { label: "Ground", value: `${toUpper(environment.arena.ground.shape)} · ${groundValue}` },
    { label: "Weather", value: toUpper(environment.effects.weather) },
    { label: "Scenery", value: `${environment.scenery.filter(item => item.visible).length} visible` },
    { label: "Shadows", value: environment.lighting.shadowsEnabled ? "On" : "Off" },
    { label: "Fog", value: environment.atmosphere.fog.enabled ? environment.atmosphere.fog.mode : "Off" },
    { label: "Schema", value: `v${REALTIME_ENVIRONMENT_SCHEMA_VERSION}` },
  ];
}

export { disposeSceneAssetCache, getLevelAssetCacheStats, pinLevelAsset } from "./assetCache";
export { buildProceduralAsset } from "./proceduralAssets";
