// Authors the first production NYC battlefield as a canonical schema v4 level
// and saves it through the Hall Environment Studio admin API.
//
// Usage:
//   node scripts/author-nyc-level.mjs
// Environment:
//   HALL_BASE_URL (default http://127.0.0.1:3000)
//   ADMIN_PASSWORD (read from .env.local when not set)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

function loadEnvLocal() {
  const file = resolve(root, ".env.local");
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!(match[1] in process.env)) process.env[match[1]] = value;
    }
  }
}
loadEnvLocal();

const BASE_URL = (process.env.HALL_BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

// ---------------------------------------------------------------------------
// Surface and scenery authoring helpers (editor canonical v4 format)
// ---------------------------------------------------------------------------

const SURFACE_PRESETS = {
  asphalt: { kind: "road", elevation: 0.01, thickness: 0.04, color: "#25282c", metallic: 0.04, roughness: 0.92 },
  sidewalk: { kind: "sidewalk", elevation: 0.12, thickness: 0.12, color: "#74797d", metallic: 0.02, roughness: 0.88 },
  curb: { kind: "curb", elevation: 0.15, thickness: 0.14, color: "#b3b8bb", metallic: 0.02, roughness: 0.8 },
  crosswalk: { kind: "marking", elevation: 0.035, thickness: 0.02, color: "#eceae0", metallic: 0, roughness: 0.78 },
  lane: { kind: "marking", elevation: 0.03, thickness: 0.018, color: "#d8b64a", metallic: 0, roughness: 0.7 },
  laneWhite: { kind: "marking", elevation: 0.03, thickness: 0.018, color: "#dfe2e0", metallic: 0, roughness: 0.7 },
  patch: { kind: "patch", elevation: 0.014, thickness: 0.03, color: "#1f2225", metallic: 0.02, roughness: 0.95 },
};

const surfaces = [];
let surfaceCounter = 0;

function addSurface(name, presetId, shape, layer = 1) {
  const preset = SURFACE_PRESETS[presetId];
  surfaceCounter += 1;
  const base = {
    id: `nyc-surface-${String(surfaceCounter).padStart(3, "0")}`,
    name,
    presetId,
    kind: preset.kind,
    enabled: true,
    layer,
    elevation: preset.elevation,
    thickness: preset.thickness,
    color: preset.color,
    textureUrl: "",
    textureScale: 1,
    metallic: preset.metallic,
    roughness: preset.roughness,
    emissiveColor: "#000000",
    emissiveIntensity: 0,
    ...shape,
  };
  surfaces.push(base);
  return base;
}

function rectSurface(name, presetId, centerX, centerZ, width, depth, rotation = 0, layer = 1) {
  return addSurface(name, presetId, {
    shape: "rect",
    center: [round(centerX), round(centerZ)],
    width: round(width),
    depth: round(depth),
    rotation: round(rotation),
  }, layer);
}

function polygonSurface(name, presetId, centerX, centerZ, points, layer = 1) {
  return addSurface(name, presetId, {
    shape: "polygon",
    center: [round(centerX), round(centerZ)],
    points: points.map(([x, z]) => [round(x - centerX), round(z - centerZ)]),
  }, layer);
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------
// Procedural NYC asset kit colliders and matching visuals
// ---------------------------------------------------------------------------

const GROUPS = [
  { id: "nyc-group-buildings", name: "City buildings", visible: true, locked: false },
  { id: "nyc-group-storefronts", name: "Storefronts & awnings", visible: true, locked: false },
  { id: "nyc-group-vehicles", name: "Parked vehicles", visible: true, locked: false },
  { id: "nyc-group-furniture", name: "Street furniture", visible: true, locked: false },
  { id: "nyc-group-barriers", name: "Barricades & scaffolds", visible: true, locked: false },
];

const ASSETS = {
  brick: { url: "procedural://nyc/brick-building", name: "NYC brick building", kind: "building", category: "building", collider: box(10, 10), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original procedural brick walk-up authored for the NYC battlefield." },
  glass: { url: "procedural://nyc/glass-tower", name: "NYC glass tower", kind: "building", category: "building", collider: box(11, 11), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original procedural glass tower authored for the NYC skyline." },
  storefront: { url: "procedural://nyc/storefront", name: "NYC storefront", kind: "prop", category: "building", collider: box(8, 4), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Street-level retail frontage with awning and sign." },
  streetlight: { url: "procedural://nyc/streetlight", name: "Street light", kind: "streetlight", category: "streetlight", collider: circle(0.25), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original NYC-style street lamp." },
  trafficLight: { url: "procedural://nyc/traffic-light", name: "Traffic light", kind: "streetlight", category: "streetlight", collider: circle(0.25), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original traffic signal pole with three lamps." },
  streetSign: { url: "procedural://nyc/street-sign", name: "Street sign", kind: "prop", category: "sign", collider: circle(0.12), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original green street-name sign pole." },
  sedan: { url: "procedural://nyc/sedan", name: "Parked sedan", kind: "prop", category: "vehicle", collider: box(1.9, 4.5), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original parked sedan." },
  taxi: { url: "procedural://nyc/taxi", name: "Yellow taxi", kind: "prop", category: "vehicle", collider: box(1.9, 4.5), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original NYC yellow cab." },
  bench: { url: "procedural://nyc/bench", name: "Street bench", kind: "prop", category: "prop", collider: box(1.8, 0.6), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original sidewalk bench." },
  hydrant: { url: "procedural://nyc/hydrant", name: "Fire hydrant", kind: "prop", category: "prop", collider: circle(0.22), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original red fire hydrant." },
  tree: { url: "procedural://nyc/tree", name: "Street tree", kind: "prop", category: "vegetation", collider: circle(0.35), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original street tree." },
  barrier: { url: "procedural://nyc/barrier", name: "Street barrier", kind: "prop", category: "barrier", collider: box(2.4, 0.7), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original concrete jersey barrier." },
  scaffold: { url: "procedural://nyc/scaffold", name: "Sidewalk scaffold", kind: "prop", category: "building", collider: box(6, 2.4), source: "Hall of Heroes level-kit", author: "Heroes 3D Combat / Hall of Heroes", license: "Project-owned original procedural asset", notes: "Original sidewalk shed scaffold." },
};

function box(width, depth) {
  return { enabled: true, shape: "box", offset: [0, 0], width, depth, rotation: 0, blocksMovement: true };
}
function circle(radius) {
  return { enabled: true, shape: "circle", offset: [0, 0], radius, blocksMovement: true };
}

const scenery = [];
let sceneryCounter = 0;

function place(assetKey, name, position, options = {}) {
  if (!Array.isArray(position) || position.length !== 2) {
    throw new Error(`place(${assetKey} "${name}") expects [x, z]; got ${JSON.stringify(position)}`);
  }
  const asset = ASSETS[assetKey];
  const scale = options.scale ?? [1, 1, 1];
  const collider = {
    ...asset.collider,
    offset: [...asset.collider.offset],
    ...(options.colliderRotation != null ? { rotation: options.colliderRotation } : {}),
  };
  sceneryCounter += 1;
  const item = {
    id: options.id ?? `nyc-${assetKey}-${String(sceneryCounter).padStart(3, "0")}`,
    name,
    kind: asset.kind,
    category: asset.category,
    layer: options.groupId === "nyc-group-vehicles" ? "vehicles" : "default",
    url: asset.url,
    assetId: asset.url.replace("procedural://", ""),
    // Authoring coordinates are [x, z] on the ground plane; canonical schema v4
    // scenery transforms are [x, y, z] with ground-snapped scenery at y = 0.
    position: [round(position[0]), 0, round(position[1])],
    rotation: [0, round(options.rotation ?? 0), 0],
    scale: scale.map(value => round(value)),
    visible: true,
    editorHidden: false,
    locked: false,
    tags: ["nyc", asset.category],
    snapMode: "ground",
    ...(options.groupId ? { groupId: options.groupId } : {}),
    castShadows: true,
    receiveShadows: true,
    groundSnap: true,
    colliders: [collider],
    collider: { ...collider },
    collision: true,
    collisionRadius: collider.radius ?? 0.75,
    source: asset.source,
    author: asset.author,
    license: asset.license,
    notes: asset.notes,
  };
  scenery.push(item);
  return item;
}

// ---------------------------------------------------------------------------
// District layout constants (metres, X east / Z north)
// ---------------------------------------------------------------------------

// Streets:
//   North-south: west avenue x=-30 (8 m), center avenue x=0 (12 m), east avenue x=30 (8 m)
//   East-west: south street z=-30 (8 m), cross street z=0 (10 m), north street z=30 (8 m)
const SIDEWALK_X = [
  { center: -42, width: 16 },
  { center: -16, width: 20 },
  { center: 16, width: 20 },
  { center: 42, width: 16 },
];
const SIDEWALK_Z = [
  { center: -42, depth: 16 },
  { center: -15.5, depth: 21 },
  { center: 15.5, depth: 21 },
  { center: 42, depth: 16 },
];

// 1. Asphalt carriageways over the dark asphalt base.
const VERTICAL_ROADS = [
  { x: -30, width: 8, name: "West Avenue" },
  { x: 0, width: 12, name: "Center Avenue" },
  { x: 30, width: 8, name: "East Avenue" },
];
const HORIZONTAL_ROADS = [
  { z: -30, depth: 8, name: "South 30th Street" },
  { z: 0, depth: 10, name: "Cross Street" },
  { z: 30, depth: 8, name: "North 30th Street" },
];
for (const road of VERTICAL_ROADS) {
  rectSurface(`${road.name} asphalt`, "asphalt", road.x, 0, road.width, 100, 0, 1);
}
for (const road of HORIZONTAL_ROADS) {
  rectSurface(`${road.name} asphalt`, "asphalt", 0, road.z, 100, road.depth, 0, 1);
}

// 2. Sidewalks fill every non-road block, including the perimeter strips.
for (const bandX of SIDEWALK_X) {
  for (const bandZ of SIDEWALK_Z) {
    rectSurface(
      `Sidewalk block ${bandX.center}/${bandZ.center}`,
      "sidewalk",
      bandX.center,
      bandZ.center,
      bandX.width,
      bandZ.depth,
      0,
      2,
    );
  }
}

// 3. Concrete curbs along both edges of every street.
for (const road of VERTICAL_ROADS) {
  for (const side of [-1, 1]) {
    rectSurface(`Curb ${road.name} ${side < 0 ? "west" : "east"}`, "curb", road.x + side * (road.width / 2 + 0.15), 0, 0.3, 100, 0, 3);
  }
}
for (const road of HORIZONTAL_ROADS) {
  for (const side of [-1, 1]) {
    rectSurface(`Curb ${road.name} ${side < 0 ? "south" : "north"}`, "curb", 0, road.z + side * (road.depth / 2 + 0.15), 100, 0.3, 0, 3);
  }
}

// 4. Central intersection crosswalks (painted stripe bands).
for (const side of [-1, 1]) {
  // Across Center Avenue, at the north and south sides of the Cross Street.
  for (let index = -4; index <= 4; index += 1) {
    rectSurface(`Crosswalk avenue ${side < 0 ? "south" : "north"} stripe ${index + 5}`, "crosswalk", index * 1.25, side * 6.9, 0.72, 3.0, 0, 4);
  }
  // Across the Cross Street, east and west of Center Avenue.
  for (let index = -3; index <= 3; index += 1) {
    rectSurface(`Crosswalk cross-street ${side < 0 ? "west" : "east"} stripe ${index + 4}`, "crosswalk", side * 6.9, index * 1.25, 3.0, 0.72, 0, 4);
  }
}
// Outer intersection crosswalks at z=+/-30 (solid painted bands for a clean city grid).
for (const z of [-30, 30]) {
  for (const side of [-1, 1]) {
    rectSurface(`Crosswalk outer avenue z${z} side ${side}`, "crosswalk", 0, z + side * 5.6, 10.5, 2.6, 0, 4);
    rectSurface(`Crosswalk outer street z${z} side ${side}`, "crosswalk", side * 5.6, z, 2.6, 7.0, 0, 4);
  }
}

// 5. Lane markings on the avenues and cross street, skipped at intersections.
for (let z = -46; z <= 46; z += 4.5) {
  if (Math.abs(z) < 8 || Math.abs(Math.abs(z) - 30) < 6.5) continue;
  rectSurface(`Center avenue yellow lane dash z${z}`, "lane", 0, z, 0.18, 2.4, 0, 4);
}
for (const x of [-30, 30]) {
  for (let z = -46; z <= 46; z += 4.5) {
    if (Math.abs(z) < 8 || Math.abs(Math.abs(z) - 30) < 6.5) continue;
    rectSurface(`Side avenue lane dash ${x} z${z}`, "laneWhite", x, z, 0.16, 2.2, 0, 4);
  }
}
for (let x = -46; x <= 46; x += 4.5) {
  if (Math.abs(x) < 8 || Math.abs(Math.abs(x) - 30) < 6.5) continue;
  rectSurface(`Cross street lane dash x${x}`, "laneWhite", x, 0, 2.2, 0.16, 0, 4);
}

// 6. Asphalt repair patches and a small plaza moment for visual variety.
rectSurface("Center avenue repair patch", "patch", -2.2, -24, 4.2, 6.5, 0.06, 2);
rectSurface("Cross street repair patch", "patch", 15, 2.3, 5.5, 3.1, -0.04, 2);
polygonSurface("Corner plaza", "sidewalk", 41.5, -40.5, [[35, -48], [49, -48], [49, -34], [35, -34]], 2);

// 7. Buildings: four interior city blocks plus a perimeter skyline ring.
const buildings = [
  // Interior blocks (sidewalk islands).
  { key: "brick", name: "West 31st Brick Walk-up", pos: [-16.5, -17], scale: [1.3, 1.25, 1.3] },
  { key: "glass", name: "31st Street Glass Tower", pos: [16, -17], scale: [1.15, 1.0, 1.15] },
  { key: "brick", name: "Midtown West Loft Building", pos: [-16, 17], scale: [1.25, 1.12, 1.25] },
  { key: "brick", name: "Sixth Avenue Corner Building", pos: [16, 17], scale: [1.3, 1.38, 1.3] },
  // West perimeter.
  { key: "brick", name: "West Perimeter Corner A", pos: [-43, -38], scale: [1.1, 1.05, 1.1] },
  { key: "brick", name: "West Perimeter Block B", pos: [-43, -15.5], scale: [1.2, 1.15, 1.2] },
  { key: "brick", name: "West Perimeter Block C", pos: [-43, 15.5], scale: [1.2, 1.28, 1.2] },
  { key: "brick", name: "West Perimeter Corner D", pos: [-43, 38], scale: [1.1, 1.1, 1.1] },
  // East perimeter.
  { key: "brick", name: "East Perimeter Corner A", pos: [43, -38], scale: [1.1, 1.12, 1.1] },
  { key: "glass", name: "East Perimeter Glass Tower", pos: [43, -15.5], scale: [1.2, 1.12, 1.2] },
  { key: "brick", name: "East Perimeter Block C", pos: [43, 15.5], scale: [1.2, 1.08, 1.2] },
  { key: "brick", name: "East Perimeter Corner D", pos: [43, 38], scale: [1.1, 1.22, 1.1] },
  // South perimeter.
  { key: "brick", name: "South Perimeter Block A", pos: [-15.5, -43], scale: [1.15, 1.1, 1.15] },
  { key: "brick", name: "South Perimeter Block B", pos: [15.5, -43], scale: [1.15, 1.24, 1.15] },
  // North perimeter.
  { key: "brick", name: "North Perimeter Block A", pos: [-15.5, 43], scale: [1.15, 1.16, 1.15] },
  { key: "glass", name: "North Perimeter Glass Tower", pos: [15.5, 43], scale: [1.1, 1.1, 1.1] },
];

for (const building of buildings) {
  place(building.key, building.name, building.pos, {
    id: `nyc-building-${sceneryCounter + 1}`,
    scale: building.scale,
    groupId: "nyc-group-buildings",
  });
}

// 8. Storefronts: cross-street shopfronts plus avenue-facing shops.
const storefronts = [
  // Facing the Cross Street (south blocks face +Z, north blocks face -Z).
  { name: "Corner Deli & Grocery", pos: [-16, -8.1], rotation: 0, scale: [1.05, 1, 1] },
  { name: "Midtown Coffee Shop", pos: [16, -8.1], rotation: 0, scale: [1.05, 1, 1] },
  { name: "Pizza & Bagels", pos: [-16, 8.1], rotation: Math.PI, scale: [1.05, 1, 1] },
  { name: "Newsstand Books & Prints", pos: [16, 8.1], rotation: Math.PI, scale: [1.05, 1, 1] },
  // Facing Center Avenue (west blocks face +X, east blocks face -X).
  { name: "West Avenue Hardware", pos: [-8.0, -16], rotation: Math.PI / 2, scale: [1, 1, 1.0], scaleNote: "avenue" },
  { name: "West Avenue Pharmacy", pos: [-8.0, 16], rotation: Math.PI / 2, scale: [1, 1, 1.0] },
  { name: "East Avenue Flower Market", pos: [7.9, -16], rotation: -Math.PI / 2, scale: [1, 1, 1.0] },
  { name: "East Avenue Barber & Tailor", pos: [7.9, 16], rotation: -Math.PI / 2, scale: [1, 1, 1.0] },
];
for (const shop of storefronts) {
  place("storefront", shop.name, shop.pos, {
    rotation: shop.rotation,
    scale: shop.scale,
    groupId: "nyc-group-storefronts",
  });
}

// 9. Parked vehicles along the curb lanes.
const vehicles = [
  { key: "sedan", name: "Parked grey sedan (south avenue)", pos: [-4.35, -21.5], rotation: 0 },
  { key: "taxi", name: "Yellow cab 4C21", pos: [-4.35, 11.5], rotation: 0 },
  { key: "sedan", name: "Parked blue sedan (north avenue)", pos: [-4.35, 23.5], rotation: 0 },
  { key: "sedan", name: "Parked sedan (east avenue)", pos: [4.35, -10.5], rotation: 0 },
  { key: "taxi", name: "Yellow cab 7T08", pos: [4.35, 17.5], rotation: 0 },
  { key: "taxi", name: "Yellow cab 2K44", pos: [4.35, -25.5], rotation: 0 },
  { key: "sedan", name: "Cross street sedan west", pos: [-17, -3.65], rotation: Math.PI / 2 },
  { key: "taxi", name: "Cross street taxi north", pos: [17, -3.65], rotation: Math.PI / 2 },
  { key: "sedan", name: "Cross street sedan south", pos: [-17, 3.65], rotation: Math.PI / 2 },
  { key: "taxi", name: "Cross street taxi south", pos: [18, 3.65], rotation: Math.PI / 2 },
  { key: "sedan", name: "West avenue parked car", pos: [-31.8, -15], rotation: 0 },
  { key: "taxi", name: "West avenue parked cab", pos: [-31.8, 16], rotation: 0 },
  { key: "sedan", name: "East avenue parked car", pos: [31.8, -16], rotation: 0 },
  { key: "taxi", name: "East avenue parked cab", pos: [31.8, 15], rotation: 0 },
];
for (const vehicle of vehicles) {
  place(vehicle.key, vehicle.name, vehicle.pos, {
    rotation: vehicle.rotation,
    groupId: "nyc-group-vehicles",
  });
}

// 10. Streetlights, traffic lights, signs, trees, benches, hydrants.
const streetlights = [
  { pos: [-6.9, -24], rotation: Math.PI },
  { pos: [-6.9, -10.5], rotation: Math.PI },
  { pos: [-6.9, 10.5], rotation: Math.PI },
  { pos: [-6.9, 24], rotation: Math.PI },
  { pos: [6.9, -24], rotation: 0 },
  { pos: [6.9, -10.5], rotation: 0 },
  { pos: [6.9, 10.5], rotation: 0 },
  { pos: [6.9, 24], rotation: 0 },
  { pos: [-16, 5.7], rotation: Math.PI / 2 },
  { pos: [16, 5.7], rotation: Math.PI / 2 },
  { pos: [-16, -5.7], rotation: -Math.PI / 2 },
  { pos: [16, -5.7], rotation: -Math.PI / 2 },
  { pos: [-30, -6.4], rotation: Math.PI },
  { pos: [30, -6.4], rotation: 0 },
];
for (const light of streetlights) {
  place("streetlight", `Street light ${sceneryCounter + 1}`, light.pos, { rotation: light.rotation, groupId: "nyc-group-furniture" });
}

const trafficLights = [
  { pos: [-6.9, -5.7], rotation: 0 },
  { pos: [6.9, -5.7], rotation: Math.PI },
  { pos: [-6.9, 5.7], rotation: 0 },
  { pos: [6.9, 5.7], rotation: Math.PI },
  { pos: [-35.0, -30], rotation: 0 },
  { pos: [35.0, 30], rotation: Math.PI },
];
for (const light of trafficLights) {
  place("trafficLight", `Traffic light ${sceneryCounter + 1}`, light.pos, { rotation: light.rotation, groupId: "nyc-group-furniture" });
}

for (const sign of [
  { pos: [-7.2, -4.7], rotation: 0 },
  { pos: [7.2, 4.7], rotation: 0 },
  { pos: [-30, 5.8], rotation: Math.PI / 2 },
  { pos: [30, -5.8], rotation: -Math.PI / 2 },
]) {
  place("streetSign", `Street sign ${sceneryCounter + 1}`, sign.pos, { rotation: sign.rotation, groupId: "nyc-group-furniture" });
}

for (const tree of [
  { pos: [-8.2, -24], scale: 1.05 },
  { pos: [8.2, -24], scale: 1.15 },
  { pos: [-8.2, 24], scale: 1.0 },
  { pos: [8.2, 24], scale: 1.1 },
  { pos: [-22.5, -7], scale: 1.0 },
  { pos: [22.5, -7], scale: 1.05 },
  { pos: [-22.5, 7], scale: 1.1 },
  { pos: [22.5, 7], scale: 1.0 },
]) {
  place("tree", `Street tree ${sceneryCounter + 1}`, tree.pos, { scale: [tree.scale, tree.scale, tree.scale], groupId: "nyc-group-furniture" });
}

for (const bench of [
  { pos: [8.4, -21.5], rotation: Math.PI / 2 },
  { pos: [-8.4, 21.5], rotation: Math.PI / 2 },
  { pos: [8.4, 21.5], rotation: Math.PI / 2 },
  { pos: [-8.4, -21.5], rotation: Math.PI / 2 },
]) {
  place("bench", `Street bench ${sceneryCounter + 1}`, bench.pos, { rotation: bench.rotation, groupId: "nyc-group-furniture" });
}

for (const hydrant of [
  { pos: [-7.2, 5.0] },
  { pos: [7.2, -5.0] },
  { pos: [-35.2, 6.5] },
  { pos: [35.2, -6.5] },
]) {
  place("hydrant", `Fire hydrant ${sceneryCounter + 1}`, hydrant.pos, { groupId: "nyc-group-furniture" });
}

// 11. Barricades and sidewalk scaffolding for construction cover.
const barriers = [
  { name: "Center avenue north closure A", pos: [-3.6, 36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "Center avenue north closure B", pos: [0, 36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "Center avenue north closure C", pos: [3.6, 36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "Center avenue south closure A", pos: [-3.6, -36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "Center avenue south closure B", pos: [0, -36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "Center avenue south closure C", pos: [3.6, -36.8], rotation: 0, scale: [1.8, 1, 1] },
  { name: "West avenue lane closure", pos: [-30, 14], rotation: Math.PI / 2, scale: [1.7, 1, 1] },
  { name: "East avenue lane closure", pos: [30, -14], rotation: Math.PI / 2, scale: [1.7, 1, 1] },
  { name: "Cross street west closure", pos: [-24.5, 0], rotation: Math.PI / 2, scale: [1.7, 1, 1] },
  { name: "Cross street east closure", pos: [24.5, 0], rotation: Math.PI / 2, scale: [1.7, 1, 1] },
];
for (const barrier of barriers) {
  place("barrier", barrier.name, barrier.pos, { rotation: barrier.rotation, scale: barrier.scale, groupId: "nyc-group-barriers" });
}

place("scaffold", "Sidewalk shed scaffold (southwest block)", [-7.9, 22.6], {
  rotation: Math.PI / 2,
  scale: [0.9, 1, 0.9],
  groupId: "nyc-group-barriers",
});
place("scaffold", "Sidewalk shed scaffold (northeast block)", [7.9, -22.6], {
  rotation: -Math.PI / 2,
  scale: [0.9, 1, 0.9],
  groupId: "nyc-group-barriers",
});

// ---------------------------------------------------------------------------
// Canonical v4 level document
// ---------------------------------------------------------------------------

const identity = {
  name: "NYC — Midtown Crossroads",
  slug: "nyc-midtown-crossroads",
  description: "A six-intersection Midtown Manhattan street grid: three avenues and three cross streets, flanked by brick walk-ups, a glass tower, storefronts, parked taxis and sedans, street lights, signals, trees, scaffolding and barricades. Authored in the Hall 3D Level Editor with the procedural NYC asset kit.",
  category: "earth",
  status: "published",
  availability: "public",
  thumbnail: "",
};

const realtime = {
  schemaVersion: 4,
  kind: "realtime-combat",
  arena: {
    ground: {
      shape: "rect",
      diameter: 100,
      width: 110,
      depth: 110,
      thickness: 0.6,
      color: "#20242a",
      textureUrl: "",
      textureScale: 10,
      metallic: 0.05,
      roughness: 0.9,
      emissiveColor: "#000000",
      emissiveIntensity: 0,
    },
    boundary: {
      radius: 42,
      stageDiameter: 110,
      trimDiameter: 90,
      innerRingDiameter: 0,
      trimColor: "#30363d",
      trimEmissiveColor: "#d9a43a",
      showBoundary: true,
      showInnerRing: false,
      showSectorPads: false,
      sectorPadRadius: 0,
      sectorPadDiameter: 0,
    },
    bounds: {
      shape: "rect",
      center: [0, 0],
      width: 84,
      depth: 84,
      rotation: 0,
    },
    surfaces,
    spawns: {
      centerX: 0,
      centerZ: 13,
      heroFormationBack: 2.4,
      heroFormationSide: 2.2,
      enemySpawnDistance: 6.5,
      // Lead spawn first: H3D treats the first enabled hero point as the active
      // hero. The enemy lead stands 6.5 m down the avenue, just outside H3D's
      // 5.2 m detection and 4.8 m auto-target ranges, so combat starts when the
      // player advances instead of the companions auto-defeating it at load.
      heroPoints: [
        { id: "nyc-hero-spawn-1", name: "Hero spawn lead", team: "hero", enabled: true, x: 0, z: 16.5, heading: Math.PI },
        { id: "nyc-hero-spawn-2", name: "Hero spawn west", team: "hero", enabled: true, x: -1.9, z: 15.2, heading: Math.PI },
        { id: "nyc-hero-spawn-3", name: "Hero spawn east", team: "hero", enabled: true, x: 1.9, z: 15.2, heading: Math.PI },
      ],
      enemyPoints: [
        { id: "nyc-enemy-spawn-1", name: "Enemy spawn lead", team: "enemy", enabled: true, x: 0, z: 10, heading: 0 },
        { id: "nyc-enemy-spawn-2", name: "Enemy spawn west", team: "enemy", enabled: true, x: -2.2, z: 11, heading: 0 },
        { id: "nyc-enemy-spawn-3", name: "Enemy spawn east", team: "enemy", enabled: true, x: 2.2, z: 11, heading: 0 },
      ],
    },
  },
  atmosphere: {
    sky: {
      topColor: "#3f6ea8",
      horizonColor: "#c6d5e2",
      groundColor: "#2a2f36",
      sunIntensity: 1.25,
      cloudiness: 0.36,
      stars: false,
      backgroundUrl: "",
    },
    fog: {
      enabled: true,
      mode: "linear",
      color: "#c9d6e3",
      density: 0.0012,
      start: 95,
      end: 260,
    },
  },
  lighting: {
    exposure: 1.0,
    ambientIntensity: 0.66,
    ambientColor: "#e8f0fb",
    ambientGroundColor: "#2f353d",
    sunAzimuth: 218,
    sunElevation: 47,
    sunIntensity: 1.55,
    sunColor: "#fff1d6",
    fillIntensity: 0.45,
    fillColor: "#8fb7f0",
    shadowIntensity: 0.6,
    shadowsEnabled: true,
  },
  lights: [
    { id: "nyc-light-deli", name: "Corner deli warm light", enabled: true, position: [-14, 3.4, -5.6], color: "#ffd29a", intensity: 0.55, range: 12, castShadows: false },
    { id: "nyc-light-coffee", name: "Coffee shop warm light", enabled: true, position: [14, 3.4, -5.6], color: "#ffd29a", intensity: 0.55, range: 12, castShadows: false },
    { id: "nyc-light-pizza", name: "Pizzeria warm light", enabled: true, position: [-14, 3.4, 5.6], color: "#ffc98c", intensity: 0.5, range: 12, castShadows: false },
    { id: "nyc-light-books", name: "Bookshop warm light", enabled: true, position: [14, 3.4, 5.6], color: "#ffd29a", intensity: 0.55, range: 12, castShadows: false },
  ],
  scenery,
  groups: GROUPS,
  effects: {
    weather: "clear",
    intensity: 0.25,
    wind: 0.12,
    lightning: false,
    ambientParticles: "dust",
    ambientParticleDensity: 0.1,
  },
  // Complete playable encounter authored through the shared mission contract.
  // Rig URLs stay empty on purpose: Hall labels them as placeholders and H3D
  // loads a labeled generic fallback until production character rigs are assigned.
  mission: {
    enabled: true,
    title: "Midtown Crossroads: Warlord's Last Stand",
    briefing: "Warden Malakai's crew seized the Midtown intersection. Break the crosswalk ambush, push south down Center Avenue, and defeat the Warlord before his reinforcements close the crossroads.",
    difficulty: "hard",
    bosses: [
      {
        id: "boss-malakai",
        name: "Warden Malakai",
        title: "Midtown Warlord",
        rigModelUrl: "",
        modelScale: 1.25,
        modelRotation: 0,
        health: 800,
        startingHealth: 800,
        damage: 26,
        defense: 16,
        moveSpeed: 2.2,
        turnRate: 5.5,
        radius: 0.75,
        detectionRange: 14,
        attackRange: 2.3,
        attackCooldown: 1.7,
        attackStartup: 0.5,
        attackActive: 0.16,
        attackRecovery: 0.4,
        abilities: ["power-strike", "knockback"],
        difficulty: "hard",
        position: [0, -2],
        heading: 0,
        phases: [
          {
            id: "boss-malakai-phase-1",
            name: "Phase 1 — Street Boss",
            healthThreshold: 1,
            abilities: [],
            damageMultiplier: 1,
            defenseMultiplier: 1,
            moveSpeedMultiplier: 1,
            attackCooldownMultiplier: 1,
            dialogue: "",
          },
          {
            id: "boss-malakai-phase-2",
            name: "Phase 2 — Cornered",
            healthThreshold: 0.65,
            abilities: ["burn-strike"],
            damageMultiplier: 1.2,
            defenseMultiplier: 1.1,
            moveSpeedMultiplier: 1.12,
            attackCooldownMultiplier: 0.9,
            dialogue: "You should have stayed uptown.",
          },
          {
            id: "boss-malakai-phase-3",
            name: "Phase 3 — Last Stand",
            healthThreshold: 0.3,
            abilities: ["stun-slam", "regeneration"],
            damageMultiplier: 1.4,
            defenseMultiplier: 1.15,
            moveSpeedMultiplier: 1.2,
            attackCooldownMultiplier: 0.78,
            dialogue: "Midtown is mine!",
          },
        ],
        patrolRouteId: "route-boss-approach",
        activeFromStart: true,
        waveId: "",
        defeatCondition: "on-defeat",
        completionBehavior: "complete-mission",
        nextWaveId: "",
        notes: "Main villain. Guards the intersection at the south end of the combat area.",
      },
    ],
    enemyTypes: [
      {
        id: "street-thug",
        name: "Crosswalk Thug",
        role: "minion",
        rigModelUrl: "",
        modelScale: 1,
        modelRotation: 0,
        health: 85,
        startingHealth: 85,
        damage: 9,
        defense: 0,
        moveSpeed: 2.35,
        turnRate: 7.5,
        radius: 0.42,
        detectionRange: 9.5,
        attackRange: 1.6,
        attackCooldown: 1.4,
        attackStartup: 0.32,
        attackActive: 0.11,
        attackRecovery: 0.26,
        abilities: ["knockback"],
        aiBehavior: "patrol",
        patrolRouteId: "route-crosswalk-overwatch",
        spawnGroupId: "group-crosswalk-thugs",
        description: "Fast melee skirmisher for the opening crosswalk ambush.",
      },
      {
        id: "nyc-enforcer",
        name: "Avenue Enforcer",
        role: "elite",
        rigModelUrl: "",
        modelScale: 1.02,
        modelRotation: 0,
        health: 140,
        startingHealth: 140,
        damage: 14,
        defense: 8,
        moveSpeed: 2.0,
        turnRate: 6.5,
        radius: 0.48,
        detectionRange: 11,
        attackRange: 1.8,
        attackCooldown: 1.7,
        attackStartup: 0.4,
        attackActive: 0.13,
        attackRecovery: 0.32,
        abilities: ["slow-field"],
        aiBehavior: "patrol",
        patrolRouteId: "route-south-avenue",
        spawnGroupId: "group-south-enforcers",
        description: "South Avenue reinforcements that patrol up the avenue after wave 1.",
      },
      {
        id: "armored-brute",
        name: "Armored Brute",
        role: "brute",
        rigModelUrl: "",
        modelScale: 1.2,
        modelRotation: 0,
        health: 240,
        startingHealth: 240,
        damage: 20,
        defense: 18,
        moveSpeed: 1.7,
        turnRate: 4.5,
        radius: 0.62,
        detectionRange: 12,
        attackRange: 2.0,
        attackCooldown: 2.0,
        attackStartup: 0.55,
        attackActive: 0.16,
        attackRecovery: 0.42,
        abilities: ["power-strike", "knockback"],
        aiBehavior: "patrol",
        patrolRouteId: "route-west-cross",
        spawnGroupId: "group-west-bruisers",
        description: "Heavy cross-street bruiser that arrives when the boss drops below 65% health.",
      },
      {
        id: "boss-enforcer",
        name: "Warlord's Elite",
        role: "elite",
        rigModelUrl: "",
        modelScale: 1.05,
        modelRotation: 0,
        health: 170,
        startingHealth: 170,
        damage: 16,
        defense: 10,
        moveSpeed: 2.2,
        turnRate: 7,
        radius: 0.5,
        detectionRange: 13,
        attackRange: 1.85,
        attackCooldown: 1.6,
        attackStartup: 0.36,
        attackActive: 0.12,
        attackRecovery: 0.3,
        abilities: ["burn-strike"],
        aiBehavior: "patrol",
        patrolRouteId: "route-east-cross",
        spawnGroupId: "group-east-elites",
        description: "Boss bodyguards that join the last stand below 30% boss health.",
      },
    ],
    enemyPlacements: [
      {
        id: "placement-thug-lookout",
        name: "Crosswalk lookout",
        enemyTypeId: "street-thug",
        spawnGroupId: "group-crosswalk-thugs",
        waveId: "",
        x: 1.8,
        z: 6.6,
        heading: 0,
        patrolRouteId: "route-crosswalk-overwatch",
      },
      {
        id: "placement-enforcer-escort",
        name: "Warlord escort",
        enemyTypeId: "nyc-enforcer",
        spawnGroupId: "",
        waveId: "",
        x: -2.4,
        z: -4.2,
        heading: 0,
        patrolRouteId: "route-escort-hold",
      },
    ],
    spawnZones: [
      { id: "zone-crosswalk", name: "Crosswalk ambush zone", center: [0, 8.2], radius: 2.5, color: "#f59e0b", enemyTypeIds: ["street-thug"], defaultCount: 3, notes: "Opening wave appears on the Center Avenue crosswalk." },
      { id: "zone-south-avenue", name: "South Avenue spawn zone", center: [0, -18], radius: 4, color: "#ef4444", enemyTypeIds: ["nyc-enforcer"], defaultCount: 4, notes: "South avenue reinforcements path north through the intersection." },
      { id: "zone-west-cross", name: "West Cross Street spawn zone", center: [-14, 0], radius: 2.5, color: "#8b5cf6", enemyTypeIds: ["armored-brute"], defaultCount: 2, notes: "Bruiser flank from the west cross street." },
      { id: "zone-east-cross", name: "East Cross Street spawn zone", center: [14, 0], radius: 2.5, color: "#ec4899", enemyTypeIds: ["boss-enforcer"], defaultCount: 2, notes: "Elite bodyguards arrive from the east cross street." },
    ],
    spawnGroups: [
      { id: "group-crosswalk-thugs", name: "Crosswalk ambush group", zoneId: "zone-crosswalk", enemyTypeId: "street-thug", count: 3, heading: Math.PI, spawnDelaySeconds: 0, notes: "Wave 1 opening group." },
      { id: "group-south-enforcers", name: "South Avenue reinforcement group", zoneId: "zone-south-avenue", enemyTypeId: "nyc-enforcer", count: 4, heading: 0, spawnDelaySeconds: 0, notes: "Wave 2 sequential spawn group." },
      { id: "group-west-bruisers", name: "West Cross bruiser group", zoneId: "zone-west-cross", enemyTypeId: "armored-brute", count: 2, heading: Math.PI / 2, spawnDelaySeconds: 0, notes: "Wave 3 flank group." },
      { id: "group-east-elites", name: "East Cross elite group", zoneId: "zone-east-cross", enemyTypeId: "boss-enforcer", count: 2, heading: -Math.PI / 2, spawnDelaySeconds: 0, notes: "Wave 4 last stand group." },
    ],
    waves: [
      {
        id: "wave-crosswalk-assault",
        name: "Wave 1 — Crosswalk Ambush",
        order: 1,
        enabled: true,
        triggerType: "mission-start",
        triggerDelaySeconds: 0,
        triggerZoneId: "",
        triggerThreshold: 0.5,
        triggerTargetId: "",
        simultaneous: true,
        spawnDelaySeconds: 0.6,
        spawnIntervalSeconds: 0.75,
        maxActiveEnemies: 4,
        entries: [
          { id: "wave-1-entry-thugs", enemyTypeId: "street-thug", spawnGroupId: "group-crosswalk-thugs", zoneId: "zone-crosswalk", count: 3, delaySeconds: 0 },
        ],
        notes: "Starts on mission start and reaches the squad along the crosswalk.",
      },
      {
        id: "wave-south-reinforcements",
        name: "Wave 2 — South Avenue Reinforcements",
        order: 2,
        enabled: true,
        triggerType: "wave-cleared",
        triggerDelaySeconds: 1.5,
        triggerZoneId: "",
        triggerThreshold: 0.5,
        triggerTargetId: "",
        simultaneous: false,
        spawnDelaySeconds: 0,
        spawnIntervalSeconds: 0.85,
        maxActiveEnemies: 4,
        entries: [
          { id: "wave-2-entry-enforcers", enemyTypeId: "nyc-enforcer", spawnGroupId: "group-south-enforcers", zoneId: "zone-south-avenue", count: 4, delaySeconds: 0 },
        ],
        notes: "Sequential spawns; enforcers patrol north up Center Avenue.",
      },
      {
        id: "wave-west-bruisers",
        name: "Wave 3 — West Cross Bruisers",
        order: 3,
        enabled: true,
        triggerType: "boss-hp-below",
        triggerDelaySeconds: 1.0,
        triggerZoneId: "",
        triggerThreshold: 0.65,
        triggerTargetId: "boss-malakai",
        simultaneous: false,
        spawnDelaySeconds: 0.4,
        spawnIntervalSeconds: 1.1,
        maxActiveEnemies: 4,
        entries: [
          { id: "wave-3-entry-brutes", enemyTypeId: "armored-brute", spawnGroupId: "group-west-bruisers", zoneId: "zone-west-cross", count: 2, delaySeconds: 0 },
        ],
        notes: "Boss phase 2 triggers this cross-street flank.",
      },
      {
        id: "wave-east-last-stand",
        name: "Wave 4 — Last Stand",
        order: 4,
        enabled: true,
        triggerType: "boss-hp-below",
        triggerDelaySeconds: 0.5,
        triggerZoneId: "",
        triggerThreshold: 0.3,
        triggerTargetId: "boss-malakai",
        simultaneous: true,
        spawnDelaySeconds: 0.5,
        spawnIntervalSeconds: 0.75,
        maxActiveEnemies: 3,
        entries: [
          { id: "wave-4-entry-elites", enemyTypeId: "boss-enforcer", spawnGroupId: "group-east-elites", zoneId: "zone-east-cross", count: 2, delaySeconds: 0 },
        ],
        notes: "Boss phase 3 triggers the final bodyguard wave.",
      },
    ],
    navigation: {
      cellSize: 1.25,
      actorRadius: 0.45,
      walkableAreas: [
        { id: "walkable-center-avenue", name: "Center Avenue corridor", enabled: true, shape: "rect", center: [0, 0], radius: 7, width: 14, depth: 56, rotation: 0, points: [], color: "#38bdf8", notes: "Main avenue and crosswalk combat corridor." },
        { id: "walkable-cross-street", name: "Cross Street corridor", enabled: true, shape: "rect", center: [0, 0], radius: 7, width: 60, depth: 14, rotation: 0, points: [], color: "#38bdf8", notes: "East-west cross street used by flank spawn zones." },
      ],
      restrictedAreas: [
        { id: "restricted-southeast-scaffold", name: "Southeast scaffold works", enabled: true, shape: "circle", center: [7.9, -22.6], radius: 3.0, width: 6, depth: 6, rotation: 0, points: [], color: "#ef4444", notes: "Construction scaffold obstacle kept out of enemy A* routes." },
        { id: "restricted-southwest-scaffold", name: "Southwest scaffold works", enabled: true, shape: "circle", center: [-7.9, 22.6], radius: 3.0, width: 6, depth: 6, rotation: 0, points: [], color: "#ef4444", notes: "Construction scaffold obstacle kept out of enemy A* routes." },
      ],
      patrolRoutes: [
        { id: "route-boss-approach", name: "Boss intersection hold", loop: false, waitSeconds: 1.5, points: [[0, -2], [0, 0.5]], assignedEnemyTypeIds: [], assignedSpawnGroupIds: [], assignedBossIds: ["boss-malakai"], color: "#f43f5e", notes: "Malakai steps to the intersection center and holds until the squad advances into his detection range." },
        { id: "route-escort-hold", name: "Warlord escort hold", loop: true, waitSeconds: 1.4, points: [[-2.4, -4.2], [-2.8, -2.6], [-2.4, -4.2]], assignedEnemyTypeIds: [], assignedSpawnGroupIds: [], assignedBossIds: [], color: "#fb923c", notes: "Boss escort paces a short guard loop beside the intersection." },
        { id: "route-crosswalk-overwatch", name: "Crosswalk overwatch", loop: true, waitSeconds: 1.2, points: [[0, 7], [0, 12], [-1.2, 12], [-1.2, 7]], assignedEnemyTypeIds: ["street-thug"], assignedSpawnGroupIds: ["group-crosswalk-thugs"], assignedBossIds: [], color: "#fbbf24", notes: "Opening wave patrol around the crosswalk." },
        { id: "route-south-avenue", name: "South Avenue approach", loop: false, waitSeconds: 0.8, points: [[0, -18], [0, -12], [0, -6]], assignedEnemyTypeIds: ["nyc-enforcer"], assignedSpawnGroupIds: ["group-south-enforcers"], assignedBossIds: [], color: "#22d3ee", notes: "Reinforcements path north along the avenue and hold near the intersection." },
        { id: "route-west-cross", name: "West Cross approach", loop: false, waitSeconds: 1.0, points: [[-14, 0], [-9, 0], [-4, 0]], assignedEnemyTypeIds: ["armored-brute"], assignedSpawnGroupIds: ["group-west-bruisers"], assignedBossIds: [], color: "#a78bfa", notes: "Bruisers flank in from the west cross street and hold near the intersection." },
        { id: "route-east-cross", name: "East Cross approach", loop: false, waitSeconds: 1.0, points: [[14, 0], [9, 0], [4, 0]], assignedEnemyTypeIds: ["boss-enforcer"], assignedSpawnGroupIds: ["group-east-elites"], assignedBossIds: [], color: "#f472b6", notes: "Elite bodyguards advance from the east cross street and hold near the intersection." },
      ],
    },
    objectives: [
      { id: "objective-clear-crosswalk", name: "Break the Crosswalk Ambush", description: "Defeat the opening Crosswalk Thug wave.", type: "complete-wave", targetId: "wave-crosswalk-assault", targetCount: 1, required: true, order: 1, notes: "Required. Triggers the next wave." },
      { id: "objective-defeat-boss", name: "Defeat Warden Malakai", description: "Defeat the Midtown Warlord at the intersection and break his crew's hold on the crossroads.", type: "defeat-boss", targetId: "boss-malakai", targetCount: 1, required: true, order: 2, notes: "Required victory objective." },
      { id: "objective-stop-reinforcements", name: "Stop South Avenue Reinforcements", description: "Optional: defeat the Avenue Enforcers arriving from the south.", type: "complete-wave", targetId: "wave-south-reinforcements", targetCount: 1, required: false, order: 3, notes: "Optional progression objective." },
      { id: "objective-break-bruisers", name: "Break the Bruiser Flank", description: "Optional: defeat the Armored Brutes from the west cross street.", type: "defeat-enemy-type", targetId: "armored-brute", targetCount: 2, required: false, order: 4, notes: "Optional boss phase 2 objective." },
      { id: "objective-last-stand", name: "Survive the Last Stand", description: "Optional: defeat the Warlord's Elite bodyguards.", type: "defeat-enemy-type", targetId: "boss-enforcer", targetCount: 2, required: false, order: 5, notes: "Optional boss phase 3 objective." },
    ],
    completion: {
      successCondition: "all-required-objectives",
      failureCondition: "heroes-defeated",
      timerSeconds: 0,
      nextLevelSlug: "",
      victoryText: "Midtown is safe. Warden Malakai is down and the crossroads are clear.",
      defeatText: "The squad fell at the Midtown Crossroads.",
    },
  },
};

const snapshot = {
  identity,
  schemaVersion: 4,
  environmentKind: "realtime-combat",
  realtime,
};

const snapshotDir = resolve(root, "docs", "levels");
mkdirSync(snapshotDir, { recursive: true });
const snapshotPath = resolve(snapshotDir, "nyc-midtown-crossroads.v4.json");
writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2));
console.log(`Authored snapshot: ${snapshotPath}`);
console.log(`Scenery: ${scenery.length} objects; surfaces: ${surfaces.length}; groups: ${GROUPS.length}`);

// ---------------------------------------------------------------------------
// Authenticated save/publish through the Hall Environment Studio API
// ---------------------------------------------------------------------------

async function main() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new Error("ADMIN_PASSWORD is required to authenticate the admin workflow.");
  const loginResponse = await fetch(`${BASE_URL}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }).toString(),
    redirect: "manual",
  });
  const setCookie = loginResponse.headers.getSetCookie?.() ?? [loginResponse.headers.get("set-cookie") ?? ""];
  const cookieHeader = setCookie
    .map(value => value.split(";")[0])
    .filter(value => value.startsWith("hoh_admin_session="))
    .join("; ");
  if (!cookieHeader) {
    throw new Error(`Admin login did not return a session cookie (HTTP ${loginResponse.status}).`);
  }

  const listResponse = await fetch(`${BASE_URL}/api/admin/environment-studio`, {
    headers: { Cookie: cookieHeader },
    cache: "no-store",
  });
  if (!listResponse.ok) throw new Error(`Unable to list environments (HTTP ${listResponse.status}).`);
  const listPayload = await listResponse.json();
  const existing = (listPayload.environments ?? []).find(item => item.slug === identity.slug || item.id === "nyc-midtown-crossroads");
  const isUpdate = Boolean(existing);
  const requestBody = isUpdate
    ? { id: existing.id, revision: existing.revision, identity, realtime }
    : { identity, realtime };
  const saveResponse = await fetch(`${BASE_URL}/api/admin/environment-studio`, {
    method: isUpdate ? "PATCH" : "POST",
    headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
  const saveResult = await saveResponse.json();
  if (!saveResponse.ok) {
    console.error("Save failed:", saveResult);
    process.exitCode = 1;
    return;
  }
  const saved = saveResult.environment;
  const snapshotWithId = { ...snapshot, id: saved.id, revision: saved.revision, updatedAt: saved.updatedAt, publishedAt: saved.publishedAt };
  writeFileSync(snapshotPath, JSON.stringify(snapshotWithId, null, 2));
  console.log(JSON.stringify({
    action: isUpdate ? "updated" : "created",
    id: saved.id,
    slug: saved.slug,
    status: saved.status,
    availability: saved.availability,
    published: saved.published,
    revision: saved.revision,
    schemaVersion: saved.schemaVersion,
    scenery: saved.realtime?.scenery?.length,
    surfaces: saved.realtime?.arena?.surfaces?.length,
  }, null, 2));
}

await main();
