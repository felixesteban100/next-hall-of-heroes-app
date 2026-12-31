"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArcRotateCamera,
  Color3,
  Engine,
  GizmoManager,
  LinesMesh,
  Matrix,
  MeshBuilder,
  Plane,
  PointerEventTypes,
  Scene,
  StandardMaterial,
  Vector3,
  type AbstractMesh,
  type TransformNode,
} from "@babylonjs/core";
import {
  boundsExtentRadius,
  buildMissionNavigationGrid,
  buildNavigationGrid,
  clampCircleToWorld,
  colliderWorldPoints,
  collidersFromDefinition,
  findGridPath,
  missionHasRuntimeEncounter,
  missionSpawnPosition,
  moveCircleWithCollisions,
  polygonWorldPoints,
  type MissionNavArea,
  type RealtimeEnvironmentDefinition,
  type Vec3Tuple,
} from "@heroes3d/level-kit";
import {
  applyPreviewCameraView,
  createRealtimeEnvironment,
  getEnvironmentPreviewSummary,
  PREVIEW_CAMERA_VIEWS,
  type PreviewCameraView,
  type RealtimeEnvironmentRuntime,
} from "@heroes3d/level-kit/renderer";

export type EditorTool = "select" | "move" | "rotate" | "scale" | "collider" | "bounds" | "spawn" | "surface-rect" | "surface-polygon" | "nav"
  | "mission-boss" | "mission-enemy" | "mission-zone" | "mission-walkable" | "mission-restricted" | "mission-patrol";

export function BabylonEnvironmentPreview({
  environment,
  selectedIds = [],
  tool = "select",
  snapPosition = 0.5,
  snapRotation = 15,
  snapScale = 0.1,
  showBounds = true,
  showColliders = true,
  showGrid = true,
  showNavGrid = false,
  showSpawnMarkers = true,
  onSelect,
  onTransform,
  onGroundClick,
  onDropAsset,
  onAssetTransform,
  draftPoints = [],
  walkTest = false,
  onWalkStatus,
}: {
  environment: RealtimeEnvironmentDefinition;
  selectedIds?: string[];
  tool?: EditorTool;
  snapPosition?: number;
  snapRotation?: number;
  snapScale?: number;
  showBounds?: boolean;
  showColliders?: boolean;
  showGrid?: boolean;
  showNavGrid?: boolean;
  showSpawnMarkers?: boolean;
  onSelect?: (id: string | null, additive: boolean) => void;
  onTransform?: (id: string, position: Vec3Tuple, rotation: Vec3Tuple, scale: Vec3Tuple) => void;
  onGroundClick?: (point: [number, number, number], additive: boolean) => void;
  onDropAsset?: (assetId: string, point: [number, number, number]) => void;
  onAssetTransform?: (id: string, position: Vec3Tuple, rotation: Vec3Tuple, scale: Vec3Tuple) => void;
  draftPoints?: Array<[number, number]>;
  walkTest?: boolean;
  onWalkStatus?: (status: { x: number; z: number; blocked: boolean; hitCollider: boolean; hitBoundary: boolean }) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const runtimeRef = useRef<RealtimeEnvironmentRuntime | null>(null);
  const gizmoRef = useRef<GizmoManager | null>(null);
  const saveGizmoTransformRef = useRef<(() => void) | null>(null);
  const rootsRef = useRef<Map<string, AbstractMesh | TransformNode>>(new Map());
  const overlaysRef = useRef<{ bounds?: LinesMesh; colliders?: LinesMesh; grid?: LinesMesh; nav?: LinesMesh; draft?: LinesMesh }>({});
  const missionOverlaysRef = useRef<AbstractMesh[]>([]);
  const propsRef = useRef({ environment, selectedIds, tool, snapPosition, snapRotation, snapScale, showBounds, showColliders, showGrid, showNavGrid, showSpawnMarkers, onSelect, onTransform, onGroundClick, onDropAsset, onAssetTransform, walkTest, onWalkStatus });
  propsRef.current = { environment, selectedIds, tool, snapPosition, snapRotation, snapScale, showBounds, showColliders, showGrid, showNavGrid, showSpawnMarkers, onSelect, onTransform, onGroundClick, onDropAsset, onAssetTransform, walkTest, onWalkStatus };
  const [cameraView, setCameraView] = useState<PreviewCameraView>("overview");
  const [status, setStatus] = useState("Starting 3D editor viewport…");
  const [sceneReady, setSceneReady] = useState(false);

  const structureKey = useMemo(() => JSON.stringify({
    schemaVersion: environment.schemaVersion,
    arena: {
      ground: environment.arena.ground,
      boundary: environment.arena.boundary,
      bounds: environment.arena.bounds,
      surfaces: environment.arena.surfaces,
      spawns: environment.arena.spawns,
    },
    atmosphere: environment.atmosphere,
    lighting: environment.lighting,
    lights: environment.lights,
    effects: environment.effects,
    groups: environment.groups,
    scenery: environment.scenery.map(item => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      url: item.url,
      visible: item.visible,
      editorHidden: item.editorHidden,
      groundSnap: item.groundSnap,
      snapMode: item.snapMode,
      castShadows: item.castShadows,
      receiveShadows: item.receiveShadows,
    })),
    showSpawnMarkers,
  }), [environment, showSpawnMarkers]);

  const summary = useMemo(() => getEnvironmentPreviewSummary(environment), [environment]);

  const groundPointFromPointer = (scene: Scene, camera: ArcRotateCamera): [number, number, number] | null => {
    try {
      const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, Matrix.Identity(), camera);
      const plane = new Plane(0, 1, 0, 0);
      const distance = ray.intersectsPlane(plane);
      if (distance == null || !Number.isFinite(distance) || distance < 0) return null;
      const point = ray.origin.add(ray.direction.scale(distance));
      return [Number(point.x.toFixed(3)), 0, Number(point.z.toFixed(3))];
    } catch {
      return null;
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, antialias: true });
    const scene = new Scene(engine);
    scene.metadata = { ...(scene.metadata ?? {}), levelEditorViewport: true };
    const camera = new ArcRotateCamera(
      "environment-preview-camera",
      Math.PI / 2 - 0.55,
      1.05,
      20,
      new Vector3(0, 1.15, 0),
      scene,
    );
    camera.fov = 0.75;
    camera.lowerRadiusLimit = 2;
    camera.upperRadiusLimit = 260;
    camera.wheelPrecision = 3;
    camera.panningSensibility = 80;
    camera.attachControl(canvas, true);
    applyPreviewCameraView(camera, "overview", propsRef.current.environment);
    sceneRef.current = scene;
    cameraRef.current = camera;
    setSceneReady(true);

    const gizmoManager = new GizmoManager(scene);
    gizmoManager.usePointerToAttachGizmos = false;
    gizmoManager.positionGizmoEnabled = false;
    gizmoManager.rotationGizmoEnabled = false;
    gizmoManager.scaleGizmoEnabled = false;
    gizmoRef.current = gizmoManager;

    const saveGizmoTransform = () => {
      // Procedural scenery roots are TransformNodes, which GizmoManager records
      // on attachedNode rather than attachedMesh. Read whichever is attached.
      const managerState = gizmoManager as unknown as {
        attachedMesh?: AbstractMesh | null;
        attachedNode?: AbstractMesh | TransformNode | null;
      };
      const attached = managerState.attachedMesh ?? managerState.attachedNode ?? null;
      const assetId = (attached?.metadata as { environmentSceneryId?: string } | undefined)?.environmentSceneryId;
      if (!attached || !assetId) return;
      const state = propsRef.current;
      const root = rootsRef.current.get(assetId) ?? attached;
      const snap = (value: number, step: number) => (step > 0 ? Math.round(value / step) * step : value);
      const position: Vec3Tuple = [
        snap(root.position.x, state.snapPosition),
        Number(root.position.y.toFixed(3)),
        snap(root.position.z, state.snapPosition),
      ];
      const rotationDeg = 180 / Math.PI;
      const rotation: Vec3Tuple = [
        Number((root.rotation.x * rotationDeg).toFixed(2)),
        Number((Math.round((root.rotation.y * rotationDeg) / Math.max(1, state.snapRotation)) * Math.max(1, state.snapRotation)).toFixed(2)),
        Number((root.rotation.z * rotationDeg).toFixed(2)),
      ];
      const scale: Vec3Tuple = [
        snap(root.scaling.x, state.snapScale),
        snap(root.scaling.y, state.snapScale),
        snap(root.scaling.z, state.snapScale),
      ];
      // Convert snapped transform back to radians for stored scenery values.
      const snappedRotation: Vec3Tuple = [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180];
      root.position.set(position[0], position[1], position[2]);
      root.rotation.set(snappedRotation[0], snappedRotation[1], snappedRotation[2]);
      root.scaling.set(scale[0], scale[1], scale[2]);
      if (state.onTransform) state.onTransform(assetId, position, snappedRotation, scale);
      else state.onAssetTransform?.(assetId, position, snappedRotation, scale);
    };
    // Gizmos are created lazily when their enabled flag is first set, so the
    // drag-end listeners are bound in the selection effect after creation.
    saveGizmoTransformRef.current = saveGizmoTransform;

    const pickObserver = scene.onPointerObservable.add(pointer => {
      if (pointer.type !== PointerEventTypes.POINTERPICK) return;
      const state = propsRef.current;
      if (state.walkTest) return;
      const picked = pointer.pickInfo?.pickedMesh;
      const assetId = (picked?.metadata as { environmentSceneryId?: string } | undefined)?.environmentSceneryId;
      const additive = Boolean((pointer.event as PointerEvent | undefined)?.shiftKey || (pointer.event as PointerEvent | undefined)?.ctrlKey);
      if (state.tool.startsWith("mission-")) {
        const groundPoint = groundPointFromPointer(scene, camera);
        if (groundPoint) state.onGroundClick?.(groundPoint, additive);
        return;
      }
      if (assetId) {
        state.onSelect?.(assetId, additive);
        return;
      }
      if (state.tool === "surface-polygon" || state.tool === "surface-rect" || state.tool === "spawn" || state.tool === "bounds") {
        const groundPoint = groundPointFromPointer(scene, camera);
        if (groundPoint) state.onGroundClick?.(groundPoint, additive);
        return;
      }
      state.onSelect?.(null, additive);
    });

    engine.runRenderLoop(() => {
      if (!scene.isDisposed) scene.render();
    });
    const resize = () => {
      engine.resize();
      const width = engine.getRenderWidth();
      const height = engine.getRenderHeight();
      const aspect = height > 0 ? width / height : 1;
      camera.fov = aspect < 1 ? Math.min(1.15, 0.75 / Math.max(aspect, 0.45)) : 0.75;
    };
    window.addEventListener("resize", resize);
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (canvas.parentElement) resizeObserver?.observe(canvas.parentElement);
    resize();

    return () => {
      window.removeEventListener("resize", resize);
      resizeObserver?.disconnect();
      if (pickObserver) scene.onPointerObservable.remove(pickObserver);
      runtimeRef.current?.dispose();
      runtimeRef.current = null;
      rootsRef.current.clear();
      for (const overlay of Object.values(overlaysRef.current)) {
        try { overlay?.dispose(); } catch { /* teardown */ }
      }
      overlaysRef.current = {};
      if (gizmoRef.current === gizmoManager) gizmoRef.current = null;
      saveGizmoTransformRef.current = null;
      gizmoManager.dispose();
      cameraRef.current = null;
      if (sceneRef.current === scene) sceneRef.current = null;
      scene.dispose();
      engine.dispose();
    };
  }, []);

  // Create or rebuild the shared runtime when structural data changes. Model
  // containers are cached by the shared asset cache, so repeated rebuilds do
  // not re-download or re-parse unchanged GLBs.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !sceneReady) return;
    runtimeRef.current?.dispose();
    runtimeRef.current = null;
    rootsRef.current.clear();
    gizmoRef.current?.attachToMesh(null);
    const current = propsRef.current.environment;
    const runtime = createRealtimeEnvironment(scene, current, {
      shadowsEnabled: current.lighting.shadowsEnabled,
      shadowMapSize: 1024,
      shadowBlurKernel: 16,
      showSpawnMarkers: propsRef.current.showSpawnMarkers,
      pickableScenery: true,
      respectEditorHidden: true,
      onSceneryLoaded: (id, root) => {
        rootsRef.current.set(id, root);
        const item = current.scenery.find(scenery => scenery.id === id);
        if (item) {
          root.position.set(item.position[0], item.groundSnap || item.snapMode === "ground" ? 0 : item.position[1], item.position[2]);
          root.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
          root.scaling.set(item.scale[0], item.scale[1], item.scale[2]);
          root.computeWorldMatrix(true);
        }
      },
      onSceneryError: (id, error) => {
        console.warn("Scenery load failed", id, error);
        setStatus(`Model failed to load: ${id}`);
      },
    });
    runtimeRef.current = runtime;
    applySelectionOutline(rootsRef.current, propsRef.current.selectedIds);
    setStatus(`3D EDITOR · ${current.scenery.filter(item => item.visible && item.url).length} placed objects · click to select`);
    return () => {
      runtime.dispose();
      if (runtimeRef.current === runtime) runtimeRef.current = null;
      rootsRef.current.clear();
      gizmoRef.current?.attachToMesh(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey, sceneReady]);

  // Apply object transforms without rebuilding.
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    for (const item of environment.scenery) {
      if (rootsRef.current.has(item.id)) {
        runtime.updateSceneryTransform(item.id, item);
      } else {
        const root = rootsRef.current.get(item.id);
        if (root) {
          root.position.set(item.position[0], item.groundSnap || item.snapMode === "ground" ? 0 : item.position[1], item.position[2]);
          root.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
          root.scaling.set(item.scale[0], item.scale[1], item.scale[2]);
        }
      }
    }
  }, [environment.scenery]);

  // Selection outline, gizmo attach and gizmo mode.
  useEffect(() => {
    const manager = gizmoRef.current;
    const selectedId = selectedIds[0] ?? null;
    const root = selectedId ? rootsRef.current.get(selectedId) ?? null : null;
    applySelectionOutline(rootsRef.current, selectedIds);
    if (!manager) return;
    const toolMode = tool === "rotate" ? "rotation" : tool === "scale" ? "scale" : tool === "move" || tool === "collider" ? "position" : null;
    manager.positionGizmoEnabled = toolMode === "position";
    manager.rotationGizmoEnabled = toolMode === "rotation";
    manager.scaleGizmoEnabled = toolMode === "scale";
    const bindDragEnd = (gizmo: { onDragEndObservable?: { add: (callback: () => void) => unknown } } | null | undefined) => {
      if (!gizmo?.onDragEndObservable) return;
      const tagged = gizmo as { __hohDragEndBound?: boolean };
      if (tagged.__hohDragEndBound) return;
      tagged.__hohDragEndBound = true;
      gizmo.onDragEndObservable.add(() => saveGizmoTransformRef.current?.());
    };
    bindDragEnd(manager.gizmos.positionGizmo);
    bindDragEnd(manager.gizmos.rotationGizmo);
    bindDragEnd(manager.gizmos.scaleGizmo);
    if (root && toolMode && root.getClassName?.() !== "TransformNode") {
      manager.attachToMesh(root as AbstractMesh);
    } else if (root) {
      try { manager.attachToNode(root); } catch { manager.attachToMesh(null); }
    } else {
      manager.attachToMesh(null);
    }
  }, [selectedIds, tool, structureKey, sceneReady]);

  // Editor overlays for bounds, colliders, grid and navigation grid.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !sceneReady) return;
    const existing = overlaysRef.current;
    for (const key of Object.keys(existing) as Array<keyof typeof existing>) {
      try { existing[key]?.dispose(); } catch { /* ignore */ }
      delete existing[key];
    }
    const makeLines = (name: string, lines: Vector3[][], color: Color3, alpha = 0.8) => {
      if (!lines.length) return undefined;
      const mesh = MeshBuilder.CreateLineSystem(name, { lines }, scene);
      mesh.color = color;
      mesh.alpha = alpha;
      mesh.isPickable = false;
      return mesh;
    };
    const ext = Math.max(5, boundsExtentRadius(environment.arena.bounds));
    const center = environment.arena.bounds.center;
    if (showGrid) {
      const lines: Vector3[][] = [];
      const step = environment.arena.bounds.shape === "circle" ? 5 : 5;
      const minX = Math.floor((center[0] - ext) / step) * step;
      const maxX = Math.ceil((center[0] + ext) / step) * step;
      const minZ = Math.floor((center[1] - ext) / step) * step;
      const maxZ = Math.ceil((center[1] + ext) / step) * step;
      for (let x = minX; x <= maxX; x += step) lines.push([new Vector3(x, 0.015, minZ), new Vector3(x, 0.015, maxZ)]);
      for (let z = minZ; z <= maxZ; z += step) lines.push([new Vector3(minX, 0.015, z), new Vector3(maxX, 0.015, z)]);
      existing.grid = makeLines("editor-grid", lines, new Color3(0.35, 0.45, 0.55), 0.35);
    }
    if (showBounds) {
      const bounds = environment.arena.bounds;
      let points: Array<{ x: number; z: number }> = [];
      if (bounds.shape === "circle") {
        points = Array.from({ length: 72 }, (_, index) => {
          const angle = (index / 72) * Math.PI * 2;
          return { x: bounds.center[0] + Math.cos(angle) * bounds.radius, z: bounds.center[1] + Math.sin(angle) * bounds.radius };
        });
      } else if (bounds.shape === "rect") {
        const hw = bounds.width / 2;
        const hd = bounds.depth / 2;
        const cos = Math.cos(bounds.rotation);
        const sin = Math.sin(bounds.rotation);
        points = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => ({
          x: bounds.center[0] + x * cos + z * sin,
          z: bounds.center[1] - x * sin + z * cos,
        }));
      } else {
        points = polygonWorldPoints(bounds);
      }
      const loop = [...points, points[0]].map(point => new Vector3(point.x, 0.16, point.z));
      existing.bounds = makeLines("editor-bounds", [loop], new Color3(1, 0.82, 0.2), 0.95);
    }
    if (showColliders) {
      const colliders = collidersFromDefinition(environment);
      const lines: Vector3[][] = [];
      for (const collider of colliders) {
        const points = colliderWorldPoints(collider);
        if (!points.length) continue;
        lines.push([...points, points[0]].map(point => new Vector3(point.x, 0.11, point.z)));
      }
      existing.colliders = makeLines("editor-colliders", lines, new Color3(1, 0.25, 0.2), 0.9);
    }
    if (showNavGrid) {
      const grid = buildNavigationGrid(environment.arena.bounds, collidersFromDefinition(environment), { cellSize: 1.5, actorRadius: 0.45 });
      const lines: Vector3[][] = [];
      for (let col = 0; col <= grid.cols; col += 1) {
        const x = grid.minX + col * grid.cellSize;
        lines.push([new Vector3(x, 0.08, grid.minZ), new Vector3(x, 0.08, grid.minZ + grid.rows * grid.cellSize)]);
      }
      for (let row = 0; row <= grid.rows; row += 1) {
        const z = grid.minZ + row * grid.cellSize;
        lines.push([new Vector3(grid.minX, 0.08, z), new Vector3(grid.minX + grid.cols * grid.cellSize, 0.08, z)]);
      }
      const walkable = Array.from(grid.walkable).filter(value => value === 1).length;
      existing.nav = makeLines("editor-nav-grid", lines, new Color3(0.2, 0.9, 0.6), 0.35);
      setStatus(`Navigation grid · ${grid.cols}×${grid.rows} cells · ${walkable} walkable (${Math.round((walkable / Math.max(1, grid.walkable.length)) * 100)}%)`);
    }
    if (draftPoints.length > 0) {
      const points = [...draftPoints, draftPoints[0]];
      existing.draft = makeLines(
        "editor-surface-draft",
        [points.map(point => new Vector3(point[0], 0.22, point[1]))],
        new Color3(1, 0.55, 0.1),
        1,
      );
    }
  }, [environment, showBounds, showColliders, showGrid, showNavGrid, sceneReady, structureKey, draftPoints]);

  // Mission overlays: bosses, placements, spawn zones, wave spawn previews,
  // walkable/restricted areas, patrol routes and A* reachability paths.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !sceneReady) return;
    for (const mesh of missionOverlaysRef.current) {
      try { mesh.dispose(false, true); } catch { /* ignore */ }
    }
    missionOverlaysRef.current = [];
    const mission = environment.mission;
    if (!mission) return;
    const meshes = missionOverlaysRef.current;
    const addLine = (points: Array<[number, number]>, color: Color3, alpha = 0.9, y = 0.13) => {
      if (points.length < 2) return;
      const mesh = MeshBuilder.CreateLineSystem(`mission-overlay-line-${meshes.length}`, {
        lines: [points.map(point => new Vector3(point[0], y, point[1]))],
      }, scene);
      mesh.color = color;
      mesh.alpha = alpha;
      mesh.isPickable = false;
      meshes.push(mesh);
    };
    const addDisc = (x: number, z: number, radius: number, color: Color3, alpha = 0.55, y = 0.115) => {
      const disc = MeshBuilder.CreateDisc(`mission-overlay-disc-${meshes.length}`, { radius, tessellation: 28 }, scene);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(x, y, z);
      disc.isPickable = false;
      const material = new StandardMaterial(`mission-overlay-disc-mat-${meshes.length}`, scene);
      material.disableLighting = true;
      material.emissiveColor = color;
      material.diffuseColor = color;
      material.alpha = alpha;
      disc.material = material;
      meshes.push(disc);
    };
    const circlePoints = (x: number, z: number, radius: number, segments = 36): Array<[number, number]> => Array.from({ length: segments + 1 }, (_, index) => {
      const angle = (index / segments) * Math.PI * 2;
      return [x + Math.cos(angle) * radius, z + Math.sin(angle) * radius];
    });
    const areaOutline = (area: MissionNavArea): Array<[number, number]> => {
      if (area.shape === "circle") return circlePoints(area.center[0], area.center[1], area.radius);
      if (area.shape === "rect") {
        const hw = area.width / 2;
        const hd = area.depth / 2;
        const cos = Math.cos(area.rotation);
        const sin = Math.sin(area.rotation);
        const corners: Array<[number, number]> = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
        const world = corners.map(([x, z]) => [area.center[0] + x * cos + z * sin, area.center[1] - x * sin + z * cos] as [number, number]);
        return [...world, world[0]];
      }
      if (area.points.length < 3) return [];
      const world = area.points.map(point => [area.center[0] + point[0], area.center[1] + point[1]] as [number, number]);
      return [...world, world[0]];
    };
    if (missionHasRuntimeEncounter(mission)) {
      for (const area of mission.navigation.walkableAreas) {
        if (!area.enabled) continue;
        addLine(areaOutline(area), new Color3(0.22, 0.74, 0.97), 0.9, 0.14);
        if (area.shape === "circle") addDisc(area.center[0], area.center[1], area.radius, new Color3(0.1, 0.55, 0.85), 0.07, 0.09);
      }
      for (const area of mission.navigation.restrictedAreas) {
        if (!area.enabled) continue;
        addLine(areaOutline(area), new Color3(0.94, 0.27, 0.27), 0.95, 0.145);
        if (area.shape === "circle") addDisc(area.center[0], area.center[1], area.radius, new Color3(0.9, 0.15, 0.15), 0.16, 0.095);
      }
      for (const zone of mission.spawnZones) {
        addLine(circlePoints(zone.center[0], zone.center[1], zone.radius), new Color3(0.96, 0.62, 0.04), 1, 0.15);
        addDisc(zone.center[0], zone.center[1], zone.radius, new Color3(0.96, 0.62, 0.04), 0.1, 0.1);
        const count = Math.max(1, Math.min(12, zone.defaultCount || 1));
        for (let index = 0; index < count; index += 1) {
          const point = missionSpawnPosition(zone.center, index, count, Math.min(2.2, zone.radius * 0.65));
          addDisc(point[0], point[1], 0.28, new Color3(1, 0.86, 0.15), 0.95, 0.16);
        }
      }
      for (const group of mission.spawnGroups) {
        const zone = mission.spawnZones.find(item => item.id === group.zoneId);
        if (!zone) continue;
        const count = Math.max(1, Math.min(10, group.count));
        for (let index = 0; index < count; index += 1) {
          const point = missionSpawnPosition(zone.center, index + 6, count, Math.min(3.2, zone.radius * 0.85));
          addDisc(point[0], point[1], 0.2, new Color3(1, 0.45, 0.1), 0.9, 0.165);
        }
      }
      for (const boss of mission.bosses) {
        addDisc(boss.position[0], boss.position[1], 1, new Color3(0.95, 0.12, 0.2), 0.55, 0.17);
        addLine(circlePoints(boss.position[0], boss.position[1], 1.1), new Color3(1, 0.2, 0.25), 1, 0.18);
        addLine([[boss.position[0] - 0.45, boss.position[1]], [boss.position[0] + 0.45, boss.position[1]]], new Color3(1, 0.9, 0.9), 1, 0.2);
        addLine([[boss.position[0], boss.position[1] - 0.45], [boss.position[0], boss.position[1] + 0.45]], new Color3(1, 0.9, 0.9), 1, 0.2);
      }
      for (const placement of mission.enemyPlacements) {
        addDisc(placement.x, placement.z, 0.48, new Color3(0.85, 0.3, 0.95), 0.7, 0.17);
        addLine(circlePoints(placement.x, placement.z, 0.55, 20), new Color3(0.95, 0.5, 1), 0.9, 0.18);
      }
      for (const route of mission.navigation.patrolRoutes) {
        if (route.points.length < 2) continue;
        const line = route.loop ? [...route.points, route.points[0]] : route.points;
        addLine(line.map(point => [point[0], point[1]] as [number, number]), new Color3(0.13, 0.83, 0.93), 1, 0.19);
        route.points.forEach((point, index) => {
          addDisc(point[0], point[1], 0.36, new Color3(0.13, 0.83, 0.93), 0.85, 0.18);
          if (index > 0) {
            const prev = route.points[index - 1];
            const midX = (prev[0] + point[0]) / 2;
            const midZ = (prev[1] + point[1]) / 2;
            const angle = Math.atan2(point[1] - prev[1], point[0] - prev[0]);
            addLine([[midX - Math.cos(angle - 0.5) * 0.35, midZ - Math.sin(angle - 0.5) * 0.35], [midX, midZ], [midX - Math.cos(angle + 0.5) * 0.35, midZ - Math.sin(angle + 0.5) * 0.35]], new Color3(0.6, 1, 1), 0.95, 0.2);
          }
        });
      }
      try {
        const grid = buildMissionNavigationGrid(environment);
        const hero = (environment.arena.spawns.heroPoints ?? []).find(point => point.enabled !== false)
          ?? { x: environment.arena.spawns.centerX, z: environment.arena.spawns.centerZ };
        const targets: Array<{ x: number; z: number }> = [
          ...mission.bosses.map(boss => ({ x: boss.position[0], z: boss.position[1] })),
          ...mission.enemyPlacements.map(placement => ({ x: placement.x, z: placement.z })),
          ...mission.spawnZones.map(zone => ({ x: zone.center[0], z: zone.center[1] })),
          ...mission.navigation.patrolRoutes.flatMap(route => route.points.map(point => ({ x: point[0], z: point[1] }))),
        ].slice(0, 32);
        for (const target of targets) {
          const path = findGridPath(grid, target, { x: hero.x, z: hero.z });
          if (path.length > 1) {
            addLine(path.map(point => [point.x, point.z] as [number, number]), new Color3(0.35, 0.95, 0.55), 0.55, 0.12);
          } else {
            addLine(circlePoints(target.x, target.z, 0.85, 16), new Color3(1, 0.1, 0.1), 1, 0.21);
            addLine([[target.x - 0.6, target.z - 0.6], [target.x + 0.6, target.z + 0.6]], new Color3(1, 0.1, 0.1), 1, 0.22);
            addLine([[target.x - 0.6, target.z + 0.6], [target.x + 0.6, target.z - 0.6]], new Color3(1, 0.1, 0.1), 1, 0.22);
          }
        }
      } catch { /* keep base overlays when nav cannot build */ }
    }
    return () => {
      for (const mesh of missionOverlaysRef.current) {
        try { mesh.dispose(false, true); } catch { /* ignore */ }
      }
      missionOverlaysRef.current = [];
    };
  }, [environment.mission, environment.arena.bounds, environment.arena.spawns, environment.scenery, sceneReady]);

  useEffect(() => {
    const camera = cameraRef.current;
    if (camera) applyPreviewCameraView(camera, cameraView, propsRef.current.environment);
  }, [cameraView, sceneReady, structureKey]);

  // Walk test: move a 0.45 m radius test actor with WASD using the same shared
  // collision solver as H3D. This checks bounds, compound colliders and sliding.
  useEffect(() => {
    if (!walkTest) return;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!scene || !camera) return;
    const current = propsRef.current.environment;
    const colliders = collidersFromDefinition(current);
    const bounds = current.arena.bounds;
    const heroSpawn = (current.arena.spawns.heroPoints ?? []).find(point => point.enabled !== false);
    const start = heroSpawn ? { x: heroSpawn.x, z: heroSpawn.z } : { x: bounds.center[0], z: bounds.center[1] };
    let position = clampCircleToWorld(start, 0.45, bounds, colliders);
    const avatar = MeshBuilder.CreateCapsule("editor-walk-test-avatar", { radius: 0.4, height: 1.7 }, scene);
    avatar.position.set(position.x, 0.85, position.z);
    avatar.isPickable = false;
    const material = new StandardMaterial("editor-walk-test-material", scene);
    material.emissiveColor = new Color3(0.15, 0.85, 1);
    material.diffuseColor = new Color3(0.1, 0.5, 0.8);
    avatar.material = material;
    const previousTarget = camera.target.clone();
    camera.target.copyFrom(avatar.position);
    const keys = new Set<string>();
    let lastReport = 0;
    let lastReported = { x: position.x, z: position.z };
    const keyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight"].includes(event.code)) {
        event.preventDefault();
        keys.add(event.code);
      }
    };
    const keyUp = (event: KeyboardEvent) => { keys.delete(event.code); };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    const observer = scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);
      let forwardX = 0;
      let forwardZ = 0;
      const toTargetX = camera.target.x - camera.position.x;
      const toTargetZ = camera.target.z - camera.position.z;
      const length = Math.hypot(toTargetX, toTargetZ) || 1;
      forwardX = toTargetX / length;
      forwardZ = toTargetZ / length;
      const rightX = -forwardZ;
      const rightZ = forwardX;
      let inputX = 0;
      let inputZ = 0;
      if (keys.has("KeyW")) { inputX += forwardX; inputZ += forwardZ; }
      if (keys.has("KeyS")) { inputX -= forwardX; inputZ -= forwardZ; }
      if (keys.has("KeyD")) { inputX += rightX; inputZ += rightZ; }
      if (keys.has("KeyA")) { inputX -= rightX; inputZ -= rightZ; }
      if (inputX === 0 && inputZ === 0) return;
      const inputLength = Math.hypot(inputX, inputZ) || 1;
      const speed = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 7.5 : 4.2;
      const delta = { x: (inputX / inputLength) * speed * dt, z: (inputZ / inputLength) * speed * dt };
      const result = moveCircleWithCollisions(position, delta, 0.45, bounds, colliders, 0.08);
      position = result.position;
      avatar.position.set(position.x, 0.85, position.z);
      camera.target.set(position.x, 1.15, position.z);
      const now = performance.now();
      if (now - lastReport > 90 || Math.hypot(position.x - lastReported.x, position.z - lastReported.z) > 0.2) {
        lastReport = now;
        lastReported = { x: position.x, z: position.z };
        propsRef.current.onWalkStatus?.({ x: position.x, z: position.z, blocked: result.blocked, hitCollider: result.hitCollider, hitBoundary: result.hitBoundary });
      }
    });
    propsRef.current.onWalkStatus?.({ x: position.x, z: position.z, blocked: false, hitCollider: false, hitBoundary: false });
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      scene.onBeforeRenderObservable.remove(observer);
      camera.target.copyFrom(previousTarget);
      try { avatar.dispose(false, false); } catch { /* ignore */ }
      try { material.dispose(); } catch { /* ignore */ }
    };
  }, [walkTest, sceneReady, structureKey]);

  const handleDrop = (event: React.DragEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const assetId = event.dataTransfer.getData("application/x-level-asset") || event.dataTransfer.getData("text/plain");
    if (!assetId) return;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!scene || !camera) return;
    const rect = event.currentTarget.getBoundingClientRect();
    scene.pointerX = event.clientX - rect.left;
    scene.pointerY = event.clientY - rect.top;
    const point = groundPointFromPointer(scene, camera) ?? [0, 0, 0];
    propsRef.current.onDropAsset?.(assetId, point);
  };

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-xl border bg-black">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-xs text-white">
        <strong>3D VIEWPORT · {walkTest ? "WALK TEST (WASD · Shift run)" : tool.toUpperCase()}</strong>
        <div className="flex flex-wrap gap-1">
          {PREVIEW_CAMERA_VIEWS.map(view => (
            <button
              key={view.id}
              type="button"
              onClick={() => setCameraView(view.id)}
              className={"rounded px-2 py-1 " + (cameraView === view.id ? "bg-white text-black" : "bg-white/10 text-white")}
            >
              {view.label}
            </button>
          ))}
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="block min-h-0 w-full flex-1 touch-pan-y"
        onDragOver={event => event.preventDefault()}
        onDrop={handleDrop}
      />
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-white/10 px-3 py-2 text-xs text-white/70" role="status">
        <span>{status}</span>
        {summary.map(item => (
          <span key={item.label}><strong>{item.label}</strong> {item.value}</span>
        ))}
      </div>
    </div>
  );
}

function applySelectionOutline(roots: Map<string, AbstractMesh | TransformNode>, selectedIds: string[]): void {
  const selected = new Set(selectedIds);
  for (const [id, root] of roots) {
    const isSelected = selected.has(id);
    const nodes = root.getDescendants ? root.getDescendants() : [];
    const meshes: AbstractMesh[] = [];
    if ("renderOutline" in root) meshes.push(root as AbstractMesh);
    for (const node of nodes) {
      if ("renderOutline" in node) meshes.push(node as AbstractMesh);
    }
    for (const mesh of meshes) {
      mesh.renderOutline = isSelected;
      mesh.outlineColor = Color3.Yellow();
      mesh.outlineWidth = 0.04;
    }
  }
}
