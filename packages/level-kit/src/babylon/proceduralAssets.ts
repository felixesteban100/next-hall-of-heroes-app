import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
} from "@babylonjs/core";

/**
 * Original project-owned procedural city assets. These cover the first NYC
 * production kit without paid or external downloads. Each asset builds a
 * normal scene graph under a root TransformNode and can be instanced through
 * the same placement pipeline as GLB scenery.
 */

export type ProceduralAssetRuntime = {
  root: TransformNode;
  meshes: Mesh[];
  dispose: () => void;
};

function facadeMaterial(
  scene: Scene,
  name: string,
  base: string,
  window: string,
  rows: number,
  cols: number,
  brickLines = true,
): PBRMaterial {
  const texture = new DynamicTexture(`${name}-texture`, { width: 256, height: 512 }, scene, false);
  const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 512);
  if (brickLines) {
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = 1;
    for (let y = 0; y < 512; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
  }
  const marginX = 16;
  const gapX = 10;
  const gapY = 18;
  const cellW = (256 - marginX * 2 - gapX * (cols - 1)) / cols;
  const cellH = (512 - 32 - gapY * (rows - 1)) / rows;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = marginX + col * (cellW + gapX);
      const y = 20 + row * (cellH + gapY);
      ctx.fillStyle = window;
      ctx.fillRect(x, y, cellW, cellH);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(x + 2, y + 2, cellW - 4, Math.max(2, cellH * 0.22));
      ctx.strokeStyle = "rgba(20,24,30,0.85)";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, cellW, cellH);
      ctx.beginPath();
      ctx.moveTo(x + cellW / 2, y);
      ctx.lineTo(x + cellW / 2, y + cellH);
      ctx.stroke();
    }
  }
  texture.update();
  const material = new PBRMaterial(name, scene);
  material.albedoTexture = texture;
  material.metallic = 0.05;
  material.roughness = 0.78;
  return material;
}

function flatMaterial(scene: Scene, name: string, color: string, roughness = 0.8, metallic = 0.05, emissive?: string): PBRMaterial {
  const material = new PBRMaterial(name, scene);
  material.albedoColor = Color3.FromHexString(color);
  material.roughness = roughness;
  material.metallic = metallic;
  if (emissive) {
    material.emissiveColor = Color3.FromHexString(emissive);
    material.emissiveIntensity = 1.2;
  }
  return material;
}

function makeBox(scene: Scene, root: TransformNode, name: string, size: [number, number, number], position: [number, number, number], material: PBRMaterial): Mesh {
  const box = MeshBuilder.CreateBox(name, { width: size[0], height: size[1], depth: size[2] }, scene);
  box.position.set(position[0], position[1], position[2]);
  box.material = material;
  box.parent = root;
  return box;
}

function makeCylinder(scene: Scene, root: TransformNode, name: string, height: number, diameter: number, position: [number, number, number], material: PBRMaterial): Mesh {
  const mesh = MeshBuilder.CreateCylinder(name, { height, diameter, tessellation: 16 }, scene);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.material = material;
  mesh.parent = root;
  return mesh;
}

export function buildProceduralAsset(scene: Scene, url: string, name: string, label?: string): ProceduralAssetRuntime | null {
  if (!url.startsWith("procedural://")) return null;
  const assetId = url.slice("procedural://".length).replace(/^\/+/, "").toLowerCase();
  const root = new TransformNode(`procedural-${name}`, scene);
  const meshes: Mesh[] = [];
  const materials: PBRMaterial[] = [];
  const addBox = (suffix: string, size: [number, number, number], position: [number, number, number], material: PBRMaterial) => {
    if (!materials.includes(material)) materials.push(material);
    const mesh = makeBox(scene, root, `${name}-${suffix}`, size, position, material);
    meshes.push(mesh);
    return mesh;
  };
  const addCylinder = (suffix: string, height: number, diameter: number, position: [number, number, number], material: PBRMaterial) => {
    if (!materials.includes(material)) materials.push(material);
    const mesh = makeCylinder(scene, root, `${name}-${suffix}`, height, diameter, position, material);
    meshes.push(mesh);
    return mesh;
  };

  if (assetId === "nyc/brick-building") {
    const brick = facadeMaterial(scene, `${name}-brick`, "#8a4b3a", "#b9d6e8", 6, 4);
    const roof = flatMaterial(scene, `${name}-roof`, "#3e3a39", 0.9);
    const stone = flatMaterial(scene, `${name}-stone`, "#9b9188", 0.88);
    materials.push(brick, roof, stone);
    addBox("body", [10, 18, 10], [0, 9, 0], brick);
    addBox("base", [10.3, 1.4, 10.3], [0, 0.7, 0], stone);
    addBox("cornice", [10.6, 0.6, 10.6], [0, 18.1, 0], stone);
    addBox("watertank", [2.2, 2.4, 2.2], [2.5, 19.6, 2.0], roof);
    addCylinder("tank-leg", 1.2, 1.7, [2.5, 19.1, 2.0], roof);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/glass-tower") {
    const glass = facadeMaterial(scene, `${name}-glass`, "#2d4358", "#8cc7e8", 10, 5, false);
    const steel = flatMaterial(scene, `${name}-steel`, "#aeb8c2", 0.35, 0.7);
    materials.push(glass, steel);
    addBox("body", [11, 38, 11], [0, 19, 0], glass);
    addBox("crown", [11.4, 1.2, 11.4], [0, 38.4, 0], steel);
    addCylinder("antenna", 5, 0.25, [0, 41.4, 0], steel);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/storefront") {
    const wall = facadeMaterial(scene, `${name}-wall`, "#7a4a3c", "#8bc1d8", 2, 3);
    const awning = flatMaterial(scene, `${name}-awning`, "#9d1f2d", 0.8);
    const door = flatMaterial(scene, `${name}-door`, "#2b2523", 0.6);
    // Painted shop sign board with the storefront's authored name. A plain
    // emissive cream box read as a blank white bar in game and in the editor.
    const signTexture = new DynamicTexture(`${name}-sign-texture`, { width: 512, height: 96 }, scene, false);
    const signCtx = signTexture.getContext() as unknown as CanvasRenderingContext2D;
    signCtx.fillStyle = "#f2dfb6";
    signCtx.fillRect(0, 0, 512, 96);
    signCtx.strokeStyle = "#6a2019";
    signCtx.lineWidth = 8;
    signCtx.strokeRect(6, 6, 500, 84);
    const signText = (label ?? "Midtown Storefront").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 26);
    signCtx.fillStyle = "#5a1713";
    signCtx.font = "700 40px Georgia, 'Times New Roman', serif";
    signCtx.textAlign = "center";
    signCtx.textBaseline = "middle";
    signCtx.fillText(signText, 256, 50, 456);
    // Box side-face UVs run opposite to the canvas origin on both axes in
    // Babylon, so flip U and V to keep the painted lettering upright.
    signTexture.uScale = -1;
    signTexture.uOffset = 1;
    signTexture.vScale = -1;
    signTexture.vOffset = 1;
    signTexture.update();
    const sign = new PBRMaterial(`${name}-sign`, scene);
    sign.albedoTexture = signTexture;
    sign.albedoColor = Color3.White();
    sign.metallic = 0;
    sign.roughness = 0.55;
    sign.emissiveColor = Color3.FromHexString("#3b2418");
    sign.emissiveIntensity = 0.3;
    materials.push(wall, awning, door, sign);
    addBox("body", [8, 5.5, 4], [0, 2.75, 0], wall);
    addBox("awning", [7.2, 0.22, 1.1], [0, 3.4, 2.35], awning);
    addBox("door", [1.3, 2.4, 0.14], [0, 1.2, 2.05], door);
    addBox("sign", [4.6, 0.6, 0.16], [0, 4.35, 2.08], sign);
    addBox("roof", [8.2, 0.35, 4.2], [0, 5.5, 0], flatMaterial(scene, `${name}-roof`, "#3b3837", 0.9));
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/streetlight") {
    const metal = flatMaterial(scene, `${name}-metal`, "#2f3439", 0.45, 0.65);
    const lamp = flatMaterial(scene, `${name}-lamp`, "#fff2c4", 0.3, 0.1, "#ffe7a3");
    materials.push(metal, lamp);
    addCylinder("pole", 6.4, 0.18, [0, 3.2, 0], metal);
    addBox("arm", [1.7, 0.12, 0.12], [0.75, 6.3, 0], metal);
    addBox("lamp", [0.6, 0.12, 0.28], [1.55, 6.2, 0], lamp);
    addBox("base", [0.45, 0.5, 0.45], [0, 0.25, 0], metal);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/traffic-light") {
    const metal = flatMaterial(scene, `${name}-metal`, "#2b3035", 0.5, 0.6);
    const housing = flatMaterial(scene, `${name}-housing`, "#202325", 0.55, 0.4);
    const red = flatMaterial(scene, `${name}-red`, "#d32f2f", 0.3, 0.1, "#ff3322");
    const amber = flatMaterial(scene, `${name}-amber`, "#e0a020", 0.3, 0.1, "#ffb020");
    const green = flatMaterial(scene, `${name}-green`, "#2ecf6a", 0.3, 0.1, "#22ff77");
    materials.push(metal, housing, red, amber, green);
    addCylinder("pole", 5.2, 0.2, [0, 2.6, 0], metal);
    addBox("arm", [2.6, 0.12, 0.12], [1.2, 5.05, 0], metal);
    addBox("housing", [0.55, 1.5, 0.5], [2.4, 4.7, 0], housing);
    addBox("red", [0.3, 0.3, 0.12], [2.4, 5.15, 0.28], red);
    addBox("amber", [0.3, 0.3, 0.12], [2.4, 4.7, 0.28], amber);
    addBox("green", [0.3, 0.3, 0.12], [2.4, 4.25, 0.28], green);
    addBox("base", [0.5, 0.4, 0.5], [0, 0.2, 0], metal);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/sedan" || assetId === "nyc/taxi") {
    const bodyColor = assetId === "nyc/taxi" ? "#e5b520" : "#3d5a73";
    const body = flatMaterial(scene, `${name}-body`, bodyColor, 0.4, 0.35);
    const glass = flatMaterial(scene, `${name}-glass`, "#1a2933", 0.15, 0.2);
    const tire = flatMaterial(scene, `${name}-tire`, "#161819", 0.9);
    const light = flatMaterial(scene, `${name}-lights`, "#fff6d5", 0.3, 0.1, "#fff0bc");
    materials.push(body, glass, tire, light);
    addBox("lower", [1.9, 0.75, 4.5], [0, 0.75, 0], body);
    addBox("cabin", [1.65, 0.72, 2.2], [0, 1.42, -0.15], glass);
    addBox("roof", [1.55, 0.12, 2.0], [0, 1.82, -0.15], body);
    for (const [x, z] of [[-0.93, 1.35], [0.93, 1.35], [-0.93, -1.35], [0.93, -1.35]] as Array<[number, number]>) {
      const wheel = MeshBuilder.CreateCylinder(`${name}-wheel-${x}-${z}`, { height: 0.28, diameter: 0.72, tessellation: 16 }, scene);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.38, z);
      wheel.material = tire;
      wheel.parent = root;
      meshes.push(wheel);
    }
    addBox("headlights", [1.4, 0.16, 0.1], [0, 0.85, 2.26], light);
    if (assetId === "nyc/taxi") addBox("taxi-sign", [0.7, 0.18, 0.28], [0, 1.95, -0.1], light);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/bench") {
    const wood = flatMaterial(scene, `${name}-wood`, "#6b4c33", 0.85);
    const metal = flatMaterial(scene, `${name}-metal`, "#272b2e", 0.5, 0.6);
    materials.push(wood, metal);
    addBox("seat", [1.8, 0.12, 0.55], [0, 0.48, 0], wood);
    addBox("back", [1.8, 0.55, 0.12], [0, 0.85, -0.25], wood);
    addBox("leg-a", [0.12, 0.48, 0.5], [-0.75, 0.24, 0], metal);
    addBox("leg-b", [0.12, 0.48, 0.5], [0.75, 0.24, 0], metal);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/hydrant") {
    const red = flatMaterial(scene, `${name}-red`, "#b32624", 0.6, 0.35);
    const metal = flatMaterial(scene, `${name}-metal`, "#8b9196", 0.5, 0.6);
    materials.push(red, metal);
    addCylinder("body", 0.72, 0.3, [0, 0.36, 0], red);
    addCylinder("cap", 0.14, 0.38, [0, 0.78, 0], metal);
    addBox("side", [0.62, 0.16, 0.16], [0, 0.5, 0], metal);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/tree") {
    const trunk = flatMaterial(scene, `${name}-trunk`, "#574132", 0.95);
    const leaves = flatMaterial(scene, `${name}-leaves`, "#2f6b3a", 0.9);
    materials.push(trunk, leaves);
    addCylinder("trunk", 2.6, 0.32, [0, 1.3, 0], trunk);
    const crown = MeshBuilder.CreateIcoSphere(`${name}-crown`, { radius: 1.5, subdivisions: 1 }, scene);
    crown.position.set(0, 3.3, 0);
    crown.scaling.set(1.1, 1.0, 1.1);
    crown.material = leaves;
    crown.parent = root;
    meshes.push(crown);
    const crown2 = MeshBuilder.CreateIcoSphere(`${name}-crown-2`, { radius: 1.05, subdivisions: 1 }, scene);
    crown2.position.set(0.8, 2.8, 0.3);
    crown2.material = leaves;
    crown2.parent = root;
    meshes.push(crown2);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/street-sign") {
    const metal = flatMaterial(scene, `${name}-metal`, "#3b4045", 0.5, 0.6);
    const green = flatMaterial(scene, `${name}-green`, "#0f5b3a", 0.65);
    const white = flatMaterial(scene, `${name}-white`, "#f3f4ef", 0.6, 0.05, "#f3f4ef");
    materials.push(metal, green, white);
    addCylinder("pole", 3.3, 0.12, [0, 1.65, 0], metal);
    addBox("sign-ns", [1.5, 0.32, 0.08], [0.55, 3.15, 0], green);
    addBox("sign-ew", [0.08, 0.32, 1.3], [0, 2.78, 0.45], green);
    addBox("sign-text-a", [1.15, 0.07, 0.1], [0.55, 3.15, 0], white);
    addBox("sign-text-b", [0.07, 0.07, 0.95], [0, 2.78, 0.45], white);
    addBox("base", [0.35, 0.22, 0.35], [0, 0.11, 0], metal);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/barrier") {
    const concrete = flatMaterial(scene, `${name}-concrete`, "#9b9d9e", 0.9);
    const stripe = flatMaterial(scene, `${name}-stripe`, "#d8a628", 0.75);
    materials.push(concrete, stripe);
    addBox("base", [2.4, 0.55, 0.75], [0, 0.275, 0], concrete);
    addBox("top", [2.4, 0.45, 0.32], [0, 0.78, 0], concrete);
    addBox("stripe", [2.3, 0.16, 0.78], [0, 0.42, 0], stripe);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  if (assetId === "nyc/scaffold") {
    const metal = flatMaterial(scene, `${name}-metal`, "#4b5359", 0.5, 0.65);
    const deck = flatMaterial(scene, `${name}-deck`, "#6b563c", 0.9);
    const green = flatMaterial(scene, `${name}-panel`, "#2f5d43", 0.85);
    materials.push(metal, deck, green);
    addBox("deck", [6, 0.22, 2.4], [0, 3.3, 0], deck);
    addBox("roof", [6, 0.12, 2.6], [0, 5.2, 0], green);
    for (const x of [-2.8, -0.9, 1.0, 2.8]) {
      addCylinder(`post-${x}`, 3.3, 0.14, [x, 1.65, 1.05], metal);
      addCylinder(`post-back-${x}`, 3.3, 0.14, [x, 1.65, -1.05], metal);
    }
    addBox("fence", [6, 1.0, 0.08], [0, 3.9, 1.25], green);
    return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
  }
  // Unknown procedural asset: neutral placeholder box so placement stays visible.
  const fallback = flatMaterial(scene, `${name}-fallback`, "#7a8794", 0.8);
  materials.push(fallback);
  addBox("fallback", [1, 1, 1], [0, 0.5, 0], fallback);
  return { root, meshes, dispose: () => disposeProcedural(root, meshes, materials) };
}

function disposeProcedural(root: TransformNode, meshes: Mesh[], materials: PBRMaterial[]): void {
  for (const mesh of meshes) {
    try {
      if (!mesh.isDisposed()) mesh.dispose(false, false);
    } catch {
      // Disposal is idempotent.
    }
  }
  for (const material of materials) {
    try {
      const texture = material.albedoTexture;
      material.dispose(false, false);
      texture?.dispose();
    } catch {
      // Disposal is idempotent.
    }
  }
  try {
    if (!root.isDisposed()) root.dispose(false);
  } catch {
    // Disposal is idempotent.
  }
}
