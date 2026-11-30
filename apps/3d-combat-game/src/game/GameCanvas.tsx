import { useEffect, useRef } from "react";
import { ArcRotateCamera, Color3, Color4, DirectionalLight, Engine, GlowLayer, HemisphericLight, Mesh, MeshBuilder, PBRMaterial, Scene, StandardMaterial, Vector3 } from "@babylonjs/core";

type Props = { selectedId: number; onSelect: (id: number) => void };

export default function GameCanvas({ selectedId, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const selectRef = useRef(onSelect);
  const selectedRef = useRef(selectedId);
  useEffect(() => { selectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, adaptToDeviceRatio: true });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.018, 0.035, 0.065, 1);

    const camera = new ArcRotateCamera("tactical-camera", -Math.PI / 2, 1.05, 19, new Vector3(0, 0, 0), scene);
    camera.lowerRadiusLimit = 13;
    camera.upperRadiusLimit = 25;
    camera.lowerBetaLimit = 0.72;
    camera.upperBetaLimit = 1.28;
    camera.wheelPrecision = 45;
    camera.panningSensibility = 0;
    camera.attachControl(canvas, true);

    const hemi = new HemisphericLight("ambient", new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.75;
    const key = new DirectionalLight("key", new Vector3(-0.5, -1, 0.5), scene);
    key.position = new Vector3(4, 10, -6);
    key.intensity = 1.4;
    const glow = new GlowLayer("battle-glow", scene);
    glow.intensity = 0.45;

    const floorMat = new PBRMaterial("floor", scene);
    floorMat.albedoColor = new Color3(0.035, 0.075, 0.12);
    floorMat.metallic = 0.55;
    floorMat.roughness = 0.62;
    const floor = MeshBuilder.CreateGround("arena-floor", { width: 15, height: 12 }, scene);
    floor.material = floorMat;

    const tileMatA = new StandardMaterial("tile-a", scene);
    tileMatA.diffuseColor = new Color3(0.035, 0.12, 0.18);
    tileMatA.emissiveColor = new Color3(0.015, 0.07, 0.11);
    const tileMatB = new StandardMaterial("tile-b", scene);
    tileMatB.diffuseColor = new Color3(0.045, 0.09, 0.14);
    const tiles: Mesh[] = [];
    const radius = 0.82;
    for (let row = -3; row <= 3; row++) {
      for (let col = -4; col <= 4; col++) {
        const x = col * radius * 1.5;
        const z = (row + (col % 2) * 0.5) * radius * Math.sqrt(3);
        const tile = MeshBuilder.CreateCylinder(`hex-${col}-${row}`, { diameter: radius * 2, height: 0.055, tessellation: 6 }, scene);
        tile.rotation.y = Math.PI / 6;
        tile.position.set(x, 0.045, z);
        tile.material = (row + col) % 2 === 0 ? tileMatA : tileMatB;
        tiles.push(tile);
      }
    }

    const blueMat = new PBRMaterial("ally-armor", scene);
    blueMat.albedoColor = new Color3(0.08, 0.48, 0.95);
    blueMat.metallic = 0.68;
    blueMat.roughness = 0.3;
    blueMat.emissiveColor = new Color3(0.015, 0.09, 0.2);
    const redMat = new PBRMaterial("enemy-armor", scene);
    redMat.albedoColor = new Color3(0.8, 0.12, 0.19);
    redMat.metallic = 0.65;
    redMat.roughness = 0.32;
    redMat.emissiveColor = new Color3(0.14, 0.015, 0.025);
    const darkMat = new StandardMaterial("visor", scene);
    darkMat.diffuseColor = new Color3(0.012, 0.025, 0.04);
    darkMat.emissiveColor = new Color3(0.02, 0.16, 0.23);

    const units = [
      { id: 1, name: "VANGUARD", x: -4.5, z: -2.2, side: "A" },
      { id: 2, name: "AEGIS", x: -4.5, z: 0, side: "A" },
      { id: 3, name: "TITAN", x: -4.5, z: 2.2, side: "A" },
      { id: 4, name: "WRAITH", x: 4.5, z: -2.2, side: "B" },
      { id: 5, name: "OVERLORD", x: 4.5, z: 0, side: "B" },
      { id: 6, name: "DREADNOUGHT", x: 4.5, z: 2.2, side: "B" },
    ];
    const pickables: Mesh[] = [];
    const selectionRings = new Map<number, Mesh>();
    for (const unit of units) {
      const root = new Mesh(`unit-${unit.id}`, scene);
      root.position.set(unit.x, 0.12, unit.z);
      const body = MeshBuilder.CreateCapsule(`body-${unit.id}`, { height: 1.45, radius: 0.36, tessellation: 12 }, scene);
      body.parent = root;
      body.position.y = 0.85;
      body.material = unit.side === "A" ? blueMat : redMat;
      body.isPickable = true;
      body.metadata = { fighterId: unit.id };
      const head = MeshBuilder.CreateSphere(`head-${unit.id}`, { diameter: 0.62, segments: 16 }, scene);
      head.parent = root;
      head.position.y = 1.78;
      head.material = unit.side === "A" ? blueMat : redMat;
      head.isPickable = true;
      head.metadata = { fighterId: unit.id };
      const visor = MeshBuilder.CreateBox(`visor-${unit.id}`, { width: 0.38, height: 0.12, depth: 0.12 }, scene);
      visor.parent = head;
      visor.position.set(0, 0.03, -0.27);
      visor.material = darkMat;
      const ring = MeshBuilder.CreateTorus(`selection-${unit.id}`, { diameter: 1.35, thickness: 0.035, tessellation: 48 }, scene);
      ring.parent = root;
      ring.position.y = 0.08;
      ring.rotation.x = Math.PI / 2;
      ring.material = unit.side === "A" ? blueMat : redMat;
      ring.isVisible = false;
      selectionRings.set(unit.id, ring);
      pickables.push(body, head);
      const shadow = MeshBuilder.CreateDisc(`shadow-${unit.id}`, { radius: 0.58, tessellation: 32 }, scene);
      shadow.parent = root;
      shadow.position.y = 0.025;
      shadow.rotation.x = Math.PI / 2;
      shadow.material = unit.side === "A" ? tileMatA : tileMatB;
      shadow.isPickable = false;
    }

    scene.onPointerObservable.add((pointerInfo) => {
      if (pointerInfo.type !== 1) return;
      const picked = scene.pick(scene.pointerX, scene.pointerY, (mesh) => pickables.includes(mesh as Mesh));
      const id = picked?.pickedMesh?.metadata?.fighterId as number | undefined;
      if (id) selectRef.current(id);
    });

    const updateSelection = () => {
      for (const [id, ring] of selectionRings) ring.isVisible = id === selectedRef.current;
    };
    scene.onBeforeRenderObservable.add(updateSelection);
    let elapsed = 0;
    scene.onBeforeRenderObservable.add(() => {
      elapsed += engine.getDeltaTime() * 0.001;
      for (const [id, ring] of selectionRings) {
        if (id === selectedRef.current) ring.scaling.setAll(1 + Math.sin(elapsed * 3.2) * 0.045);
      }
    });

    engine.runRenderLoop(() => scene.render());
    const resize = () => engine.resize();
    window.addEventListener("resize", resize);
    return () => { window.removeEventListener("resize", resize); scene.dispose(); engine.dispose(); };
  }, []);

  return <canvas ref={canvasRef} className="game-canvas" aria-label="Interactive 3D tactical battlefield" />;
}
