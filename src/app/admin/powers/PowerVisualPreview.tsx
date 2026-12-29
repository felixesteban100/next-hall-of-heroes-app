"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CharacterSizeManipulationOverride, PowerAction, PowerVisualProfile, PowerVisualType, SizeManipulationConfig, SizeManipulationMode } from "@/types";
import {
    bodyPartArmSides,
    bodyPartIncludesTorso,
    bodyPartLegSides,
    getElasticityArmNodes,
    getElasticityBodyPartConfig,
    getElasticityTiming,
    getPreviewAimPoseTuning,
    getPreviewChoreography,
    getPreviewEffectLifetimeMs,
    getPreviewGuardPoseTuning,
    getPreviewExecution,
    getPreviewReactionPose,
    getPreviewSignature,
    isArmBodyPart,
    isSelfTargetAction,
    isSupportAction,
    normalizePreviewProfile,
    PREVIEW_FORCED_MOVEMENT_POSES,
    PREVIEW_MOVEMENT_DELAY_MS,
    PREVIEW_POSE_END_FRAMES,
    resolvePreviewEffectTiming,
    resolvePreviewOriginAnchor,
    resolvePreviewMovement,
    resolvePreviewTimeline,
    resolvePreviewVisualProfiles,
    type PreviewChoreography,
    type PreviewExecution,
    type PreviewPose,
    type PreviewReactionEvent,
} from "@/lib/power-preview";
import { resolveSizeManipulationActionPreview } from "@/lib/size-manipulation";
import {
    attachFootAnchoredSizeRoot,
    clampSizePreviewTransitionMs,
    createSizePreviewTween,
} from "@/lib/size-preview";

declare global {
    interface Window {
        BABYLON?: any;
        __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => Record<string, any> }>;
    }
}
let babylon: Promise<any> | null = null;
function loadBabylon() {
    if (window.BABYLON?.Engine) return Promise.resolve(window.BABYLON);
    if (!babylon) babylon = new Promise<void>((resolve, reject) => {
        const load = (url: string) => new Promise<void>((ok, fail) => {
            const existing = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
            if (existing) { existing.addEventListener("load", () => ok(), { once: true }); existing.addEventListener("error", () => fail(new Error("Babylon.js preview unavailable")), { once: true }); return; }
            const script = document.createElement("script"); script.src = url; script.async = true; script.onload = () => ok(); script.onerror = () => fail(new Error("Babylon.js preview unavailable")); document.head.appendChild(script);
        });
        void load("https://cdn.babylonjs.com/babylon.js").then(() => load("https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js")).then(resolve, reject);
    }).then(() => window.BABYLON).catch(error => { babylon = null; throw error; });
    return babylon;
}

function aimCylinder(B: any, mesh: any, from: any, to: any) {
    const direction = to.subtract(from), length = direction.length();
    mesh.position.copyFrom(from.add(to).scale(0.5)); mesh.scaling.y = length;
    if (length > 0.001) {
        const unit = direction.normalize(), axis = B.Vector3.Cross(B.Vector3.Up(), unit);
        const dot = Math.max(-1, Math.min(1, B.Vector3.Dot(B.Vector3.Up(), unit)));
        mesh.rotationQuaternion = axis.lengthSquared() > 1e-6 ? B.Quaternion.RotationAxis(axis.normalize(), Math.acos(dot)) : dot < 0 ? B.Quaternion.RotationAxis(B.Vector3.Right(), Math.PI) : null;
    }
}

function offsetPoint(base: any, x: number, y: number, z: number) {
    const point = base.clone();
    point.x += x; point.y += y; point.z += z;
    return point;
}

const PREVIEW_CHARACTER_URL = process.env.NEXT_PUBLIC_POWER_PREVIEW_HUMANOID_URL?.trim()
    || "/models/characters/generic/man-base-character-rigged_old.glb";
const PREVIEW_SOURCE_X = -2;
const PREVIEW_TARGET_X = 2;
/** Debug registry and movement trace are available in development and tests only. */
const PREVIEW_DIAGNOSTICS_ENABLED = process.env.NODE_ENV !== "production";

/** Match the battlefield facing rule; these rigs use local +Z forward. */
function previewFacingRotationY(fromX: number, towardX: number) {
    return Math.atan2(0, towardX - fromX) + Math.PI / 2;
}

function makeArticulatedFallback(B: any, scene: any, name: string, x: number, facingX: number, color: string): PreviewModel {
    const root = new B.TransformNode(`${name}-fallback-root`, scene);
    root.position.x = x;
    root.rotation.y = previewFacingRotationY(x, facingX);
    const material = new B.StandardMaterial(`${name}-fallback-material`, scene);
    material.diffuseColor = B.Color3.FromHexString(color);
    material.emissiveColor = material.diffuseColor.scale(0.12);
    const pieces: any[] = [];
    const add = (mesh: any, at: [number, number, number]) => { mesh.parent = root; mesh.position.set(...at); mesh.material = material; pieces.push(mesh); };
    add(B.MeshBuilder.CreateBox(`${name}-torso`, { width: 0.48, height: 0.68, depth: 0.24 }, scene), [0, 1.08, 0]);
    add(B.MeshBuilder.CreateSphere(`${name}-head`, { diameter: 0.32, segments: 12 }, scene), [0, 1.62, 0]);
    for (const side of [-1, 1]) {
        add(B.MeshBuilder.CreateCylinder(`${name}-arm-${side}`, { height: 0.58, diameter: 0.14, tessellation: 10 }, scene), [side * 0.36, 1.12, 0]);
        add(B.MeshBuilder.CreateSphere(`${name}-hand-${side}`, { diameter: 0.15, segments: 8 }, scene), [side * 0.38, 0.81, 0.04]);
        add(B.MeshBuilder.CreateCylinder(`${name}-leg-${side}`, { height: 0.72, diameter: 0.18, tessellation: 10 }, scene), [side * 0.14, 0.38, 0]);
        add(B.MeshBuilder.CreateBox(`${name}-foot-${side}`, { width: 0.16, height: 0.1, depth: 0.3 }, scene), [side * 0.14, 0.04, 0.07]);
    }
    return { root, nodes: [] as any[], nodeMap: new Map<string, any>(), fallbackMeshes: pieces, animationGroups: [] as any[], skeletons: [] as any[], meshes: [] as any[], idleAnimation: undefined, baseline: undefined };
}

function resolvePreviewAnimation(animationGroups: any[], cue?: string) {
    const requested = cue?.trim().toLowerCase();
    if (!requested) return undefined;
    const words = (value: string) => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const compact = (value: string) => words(value).join("");
    const requestedCompact = compact(requested);
    if (!requestedCompact) return undefined;
    const groups = animationGroups.filter((group: any) => typeof group.name === "string" && group.name.trim());
    const exact = groups.find((group: any) => compact(group.name) === requestedCompact);
    if (exact) return exact;
    const requestedWords = words(requested);
    return groups.find((group: any) => {
        const groupWords = words(group.name);
        const groupCompact = compact(group.name);
        return requestedWords.some(word => groupWords.includes(word)
            || (word.length >= 3 && groupCompact.length >= 3 && (word.startsWith(groupCompact) || groupCompact.startsWith(word))));
    });
}

function resolveIdleAnimation(animationGroups: any[]) {
    return animationGroups.find((group: any) => typeof group.name === "string" && /^idle$/i.test(group.name))
        ?? animationGroups.find((group: any) => typeof group.name === "string" && /idle/i.test(group.name));
}

type NodeTransformSnapshot = { node: any; rotation: any; rotationQuaternion: any | null; scaling: any };
type ModelBaseline = {
    rootPosition: any;
    rootRotation: any;
    rootScaling: any;
    rootRotationQuaternion: any | null;
    nodes: NodeTransformSnapshot[];
};
type PreviewModel = {
    root: any;
    nodes: any[];
    nodeMap: Map<string, any>;
    fallbackMeshes: any[];
    animationGroups: any[];
    skeletons: any[];
    meshes: any[];
    idleAnimation?: any;
    baseline?: ModelBaseline;
};

function snapshotNodeTransform(node: any): NodeTransformSnapshot {
    return {
        node,
        rotation: node.rotation.clone(),
        rotationQuaternion: node.rotationQuaternion ? node.rotationQuaternion.clone() : null,
        scaling: node.scaling.clone(),
    };
}

function restoreNodeTransform(snapshot: NodeTransformSnapshot) {
    const { node } = snapshot;
    node.rotationQuaternion = snapshot.rotationQuaternion ? snapshot.rotationQuaternion.clone() : null;
    node.rotation.copyFrom(snapshot.rotation);
    node.scaling.copyFrom(snapshot.scaling);
}

function snapshotModelBaseline(model: PreviewModel): ModelBaseline {
    return {
        rootPosition: model.root.position.clone(),
        rootRotation: model.root.rotation.clone(),
        rootScaling: model.root.scaling.clone(),
        rootRotationQuaternion: model.root.rotationQuaternion ? model.root.rotationQuaternion.clone() : null,
        nodes: model.nodes.map(node => snapshotNodeTransform(node)),
    };
}

function findBaselineSnapshot(model: PreviewModel, node: any): NodeTransformSnapshot | undefined {
    const snapshot = model.baseline?.nodes.find(item => item.node === node);
    return snapshot ?? undefined;
}

function findBaselineNode(model: PreviewModel, node: any) {
    return findBaselineSnapshot(model, node) ?? snapshotNodeTransform(node);
}

function restoreModelBaseline(scene: any, model: PreviewModel) {
    const baseline = model.baseline;
    if (!baseline) return;
    model.animationGroups.forEach((group: any) => group.stop?.());
    baseline.nodes.forEach(snapshot => scene.stopAnimation?.(snapshot.node));
    scene.stopAnimation?.(model.root);
    baseline.nodes.forEach(restoreNodeTransform);
    model.root.position.copyFrom(baseline.rootPosition);
    model.root.rotation.copyFrom(baseline.rootRotation);
    model.root.scaling.copyFrom(baseline.rootScaling);
    model.root.rotationQuaternion = baseline.rootRotationQuaternion ? baseline.rootRotationQuaternion.clone() : null;
    model.root.computeWorldMatrix?.(true);
    model.meshes.forEach((mesh: any) => mesh.computeWorldMatrix?.(true));
}

function resetPreviewPose(model: { animationGroups?: any[]; skeletons?: any[]; meshes?: any[] }) {
    (model.animationGroups ?? []).forEach((group: any) => group.stop?.());
    (model.skeletons ?? []).forEach((skeleton: any) => skeleton.bones?.forEach((bone: any) => bone.returnToRest?.()));
    (model.meshes ?? []).forEach((mesh: any) => mesh.computeWorldMatrix?.(true));
}
/** Reset rig bones to rest without moving the model root. */
function resetModelRigBones(scene: any, model: PreviewModel) {
    model.animationGroups.forEach((group: any) => group.stop?.());
    if (!model.baseline) return;
    model.baseline.nodes.forEach(snapshot => {
        if (!scene.isDisposed) scene.stopAnimation?.(snapshot.node);
        restoreNodeTransform(snapshot);
    });
    model.meshes.forEach((mesh: any) => mesh.computeWorldMatrix?.(true));
}
/** Largest remaining bone rotation/scale offset from the rest baseline. */
function measureModelRigDeviation(model: PreviewModel) {
    if (!model.baseline) return 0;
    let deviation = 0;
    model.baseline.nodes.forEach(snapshot => {
        const node = snapshot.node;
        if (!node) return;
        deviation = Math.max(
            deviation,
            Math.abs(node.rotation.x - snapshot.rotation.x),
            Math.abs(node.rotation.y - snapshot.rotation.y),
            Math.abs(node.rotation.z - snapshot.rotation.z),
            Math.abs(node.scaling.x - snapshot.scaling.x),
            Math.abs(node.scaling.y - snapshot.scaling.y),
            Math.abs(node.scaling.z - snapshot.scaling.z),
        );
    });
    return deviation;
}

async function loadPreviewHumanoid(B: any, scene: any, name: string, x: number, facingX: number, color: string): Promise<PreviewModel> {
    try {
        const url = new URL(PREVIEW_CHARACTER_URL, window.location.href);
        const fileName = decodeURIComponent(url.pathname.split("/").pop() ?? "");
        if (!fileName) throw new Error("Humanoid model URL has no file name");
        const imported = await B.SceneLoader.ImportMeshAsync("", url.href.slice(0, url.href.lastIndexOf("/") + 1), fileName + url.search, scene);
        const meshes = imported.meshes ?? [];
        const nodes = [...(imported.transformNodes ?? []), ...meshes];
        const importedRoots = nodes.filter((node: any) => !node.parent);
        if (!meshes.length || importedRoots.length === 0) throw new Error("Humanoid model has no root node");
        const root = new B.TransformNode(`${name}-preview-root`, scene);
        root.position.x = x;
        root.rotation.y = previewFacingRotationY(x, facingX);
        importedRoots.forEach((node: any) => { node.parent = root; });
        const animationGroups = imported.animationGroups ?? [];
        const skeletons = imported.skeletons ?? [];
        meshes.forEach((mesh: any) => { mesh.isPickable = false; });
        // Start in the rig's authored rest pose. Stopping a clip can leave its last
        // sampled frame applied, so restore every skeleton bone to rest afterwards.
        const model: PreviewModel = {
            root, nodes, nodeMap: new Map(nodes.filter((node: any) => typeof node.name === "string").map((node: any) => [node.name, node])),
            fallbackMeshes: [], animationGroups, skeletons, meshes,
            idleAnimation: resolveIdleAnimation(animationGroups), baseline: undefined,
        };
        resetPreviewPose(model);
        model.baseline = snapshotModelBaseline(model);
        return model;
    } catch {
        const fallback = makeArticulatedFallback(B, scene, name, x, facingX, color);
        fallback.baseline = snapshotModelBaseline(fallback);
        return fallback;
    }
}

function createAnchors(B: any, actorModel: PreviewModel, targetModel: PreviewModel) {
    const actorRoot = actorModel.root, targetRoot = targetModel.root;
    actorRoot.computeWorldMatrix?.(true); targetRoot.computeWorldMatrix?.(true);
    const actor = actorRoot.getAbsolutePosition().clone(), target = targetRoot.getAbsolutePosition().clone();
    const nodePosition = (model: PreviewModel, names: string[], fallback: () => any) => {
        const node = names.map(name => model.nodeMap.get(name)).find(Boolean);
        if (!node) return fallback();
        node.computeWorldMatrix?.(true);
        return node.getAbsolutePosition?.().clone() ?? fallback();
    };
    const headPosition = nodePosition(actorModel, ["head", "Head"], () => offsetPoint(actor, 0, 1.62, 0));
    const impact = nodePosition(targetModel, ["head", "Head"], () => offsetPoint(target, 0, 1.05, 0));
    const actorAnchor = offsetPoint(actor, 0, 1.05, 0);
    const leftHand = nodePosition(actorModel, ["hand.L", "leftHand", "LeftHand"], () => offsetPoint(actor, -0.28, 1.05, 0.15));
    const rightHand = nodePosition(actorModel, ["hand.R", "rightHand", "RightHand"], () => offsetPoint(actor, 0.28, 1.05, 0.15));
    const leftFoot = nodePosition(actorModel, ["foot.L", "Foot.L", "leftFoot", "LeftFoot", "lowerLeg.L"], () => offsetPoint(actor, -0.14, 0.08, 0.07));
    const rightFoot = nodePosition(actorModel, ["foot.R", "Foot.R", "rightFoot", "RightFoot", "lowerLeg.R"], () => offsetPoint(actor, 0.14, 0.08, 0.07));
    const torso = nodePosition(actorModel, ["chest", "spine"], () => offsetPoint(actor, 0, 1.15, 0));
    return {
        actor, target,
        points: {
            actor: actorAnchor, eyes: offsetPoint(headPosition, 0, 0.08, 0.045), head: headPosition,
            "left-hand": leftHand,
            "right-hand": rightHand,
            "both-hands": B.Vector3.Lerp(leftHand, rightHand, 0.5),
            "left-foot": leftFoot,
            "right-foot": rightFoot,
            "both-feet": B.Vector3.Lerp(leftFoot, rightFoot, 0.5),
            torso,
            target: offsetPoint(target, 0, 1, 0), impact,
            midpoint: B.Vector3.Lerp(actorAnchor, impact, 0.5),
        } as Record<string, any>,
    };
}

type DebugMovement = {
    behavior: string;
    mover: "actor" | "target";
    fromX: number;
    toX: number;
    durationMs: number;
    steps: number;
    started: boolean;
    completed: boolean;
    visualMode?: "run-clip" | "teleport-clip" | "teleport-vanish"
        | "procedural-pull" | "procedural-knockback" | "procedural-throw"
        | "procedural-jump" | "procedural-flight" | "procedural-dash";
    usesLocomotionClip?: boolean;
    proceduralBones?: string[];
    plannedLiftY?: number;
    plannedTiltX?: number;
    peakLiftY?: number;
    peakTiltX?: number;
    minScaleX?: number;
    endX?: number;
    trace?: number[];
    rigBonesResetBeforeLanding?: boolean;
    rigResetDeviation?: number;
    peakHeadingDeviationRad?: number;
};

type DebugPoseMetrics = {
    model: "actor" | "target";
    pose: PreviewPose;
    bodyPart: string;
    motion: string;
    hands: {
        right: { x: number; y: number; z: number } | null;
        left: { x: number; y: number; z: number } | null;
    };
    feet: {
        right: { x: number; y: number; z: number } | null;
        left: { x: number; y: number; z: number } | null;
    };
    head: { x: number; y: number; z: number } | null;
    torso: { x: number; y: number; z: number } | null;
};

type DebugScaleRange = {
    minX: number; maxX: number;
    minY: number; maxY: number;
    minZ: number; maxZ: number;
};

type DebugRenderedProfile = {
    id: string;
    type: string;
    originAnchor: string;
    destinationAnchor: string;
    target: "actor" | "target";
    scheduledAtMs: number;
    startedAtMs: number;
    originX?: number;
    originY?: number;
    originZ?: number;
    meshCount?: number;
    animationStartFrame?: number;
    animationEndFrame?: number;
    lifetimeMs?: number;
    animationEndsAtMs?: number;
    staggerCompleteFrame?: number;
    staggerCompleteAtMs?: number;
    disposedAtMs?: number;
};

type DebugReactionEvent = {
    kind: PreviewReactionEvent["kind"];
    atMs: number;
    triggeredAtMs?: number;
    reactionPose: string;
};

type DebugSizeManipulation = {
    active: boolean;
    mapped: boolean;
    mode: SizeManipulationMode;
    targetScale: number;
    currentScale: number;
    peakScale: number;
    troughScale: number;
    minObservedScale: number;
    maxObservedScale: number;
    reachedTarget: boolean;
    transitionDurationMs: number;
    resolvedConfig: SizeManipulationConfig;
    characterOverrideApplied: boolean;
    characterId: number | null;
    baseFeetY: number;
    currentFeetY: number;
    baseHeight: number;
    targetObservedScale: number | null;
    targetFeetY: number | null;
    targetHeight: number | null;
    resetting: boolean;
    transitionCount: number;
};

const emptySizeDebugState = (): DebugSizeManipulation => {
    const resolved = resolveSizeManipulationActionPreview(null);
    return {
        active: false,
        mapped: false,
        mode: "normal",
        targetScale: 1,
        currentScale: 1,
        peakScale: 1,
        troughScale: 1,
        minObservedScale: 1,
        maxObservedScale: 1,
        reachedTarget: true,
        transitionDurationMs: resolved.config.transitionDurationMs,
        resolvedConfig: resolved.config,
        characterOverrideApplied: false,
        characterId: null,
        baseFeetY: 0,
        currentFeetY: 0,
        baseHeight: 0,
        targetObservedScale: null,
        targetFeetY: null,
        targetHeight: null,
        resetting: false,
        transitionCount: 0,
    };
};

type DebugState = {
    phase: "loading" | "running" | "complete" | "error";
    restored: boolean;
    mechanic: string;
    behaviorId?: string;
    targetType?: string;
    pose: string;
    reactionPose: string;
    choreography?: PreviewChoreography;
    animatedBones: string[];
    targetAnimatedBones: string[];
    poseMetrics?: DebugPoseMetrics;
    targetScaleRange: DebugScaleRange;
    sizeManipulation: DebugSizeManipulation;
    profiles: Array<{ id: string; type: string; originAnchor: string; destinationAnchor: string; startMs: number; effectiveStartMs: number; arrivalMs: number | null; durationMs: number; kind: string }>;
    renderedProfiles: DebugRenderedProfile[];
    reactionEvents: DebugReactionEvent[];
    effectMeshCount: number;
    activeEffectMeshCount: number;
    initialUpperScaleY?: number;
    peakUpperScaleY?: number;
    primaryUpperNode?: any;
    primaryUpperName?: string;
    elasticityApplied: boolean;
    rapidStrikesApplied: boolean;
    movement: DebugMovement | null;
    usingArticulatedFallback: boolean;
    sequence: number;
    error?: string;
    readLive?: () => Record<string, any>;
};

const emptyDebugState = (): DebugState => ({
    phase: "loading",
    restored: false,
    mechanic: "generic",
    behaviorId: undefined,
    targetType: undefined,
    pose: "idle",
    reactionPose: "idle",
    choreography: undefined,
    animatedBones: [],
    targetAnimatedBones: [],
    poseMetrics: undefined,
    targetScaleRange: { minX: 1, maxX: 1, minY: 1, maxY: 1, minZ: 1, maxZ: 1 },
    sizeManipulation: emptySizeDebugState(),
    profiles: [],
    renderedProfiles: [],
    reactionEvents: [],
    effectMeshCount: 0,
    activeEffectMeshCount: 0,
    initialUpperScaleY: undefined,
    peakUpperScaleY: undefined,
    primaryUpperNode: undefined,
    primaryUpperName: undefined,
    elasticityApplied: false,
    rapidStrikesApplied: false,
    movement: null,
    usingArticulatedFallback: false,
    sequence: 0,
    error: undefined,
    readLive: undefined,
});

const poseEndMs = (pose: PreviewPose) => PREVIEW_POSE_END_FRAMES[pose] * 1000 / 30;

/** Interactive Babylon preview that follows the battle renderer's action, rig, movement and profile rules. */
export function PowerVisualPreview({
    profiles,
    action,
    powerName,
    previewId,
    sizeManipulation = null,
    characterSizeOverride = null,
    characterId = null,
}: {
    profiles: PowerVisualProfile[];
    action?: PowerAction | null;
    powerName?: string;
    previewId?: string;
    /** Power-level Size Manipulation defaults. Mapped actions resolve their target from this config. */
    sizeManipulation?: Partial<SizeManipulationConfig> | null;
    /** Character-specific override for the selected preview character, keyed to this power. */
    characterSizeOverride?: CharacterSizeManipulationOverride | null;
    /** Selected preview character id; used for diagnostics only. */
    characterId?: number | null;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [message, setMessage] = useState("Starting 3D preview…");
    const runtimeRef = useRef<{
        replaySequence: () => void;
        refreshSequence: () => void;
        resetPreview: () => void;
    } | null>(null);
    const debugRef = useRef<DebugState>(emptyDebugState());
    const configRef = useRef({ profiles, action, powerName, sizeManipulation, characterSizeOverride, characterId });
    configRef.current = { profiles, action, powerName, sizeManipulation, characterSizeOverride, characterId };
    const autoId = useId();
    const resolvedPreviewId = previewId ?? autoId.replace(/[^a-zA-Z0-9_-]/g, "");
    const basePreviewSignature = getPreviewSignature(profiles, action, powerName);
    const previewSignature = action?.sizeManipulationMode
        ? `${basePreviewSignature}|${JSON.stringify({ sizeManipulation: sizeManipulation ?? null, characterSizeOverride: characterSizeOverride ?? null, characterId: characterId ?? null })}`
        : basePreviewSignature;
    const sequenceIdentity = `${resolvedPreviewId}|${action?.id ?? ""}|${action?.name ?? ""}`;
    const identityRef = useRef(sequenceIdentity);
    const readDebug = () => {
        const state = debugRef.current;
        return {
            phase: state.phase,
            restored: state.restored,
            mechanic: state.mechanic,
            behaviorId: state.behaviorId,
            targetType: state.targetType,
            pose: state.pose,
            reactionPose: state.reactionPose,
            choreography: state.choreography,
            animatedBones: [...state.animatedBones],
            targetAnimatedBones: [...state.targetAnimatedBones],
            poseMetrics: state.poseMetrics ? {
                ...state.poseMetrics,
                hands: { right: state.poseMetrics.hands.right ? { ...state.poseMetrics.hands.right } : null, left: state.poseMetrics.hands.left ? { ...state.poseMetrics.hands.left } : null },
                feet: { right: state.poseMetrics.feet.right ? { ...state.poseMetrics.feet.right } : null, left: state.poseMetrics.feet.left ? { ...state.poseMetrics.feet.left } : null },
                head: state.poseMetrics.head ? { ...state.poseMetrics.head } : null,
                torso: state.poseMetrics.torso ? { ...state.poseMetrics.torso } : null,
            } : undefined,
            targetScaleRange: { ...state.targetScaleRange },
            sizeManipulation: { ...state.sizeManipulation, resolvedConfig: { ...state.sizeManipulation.resolvedConfig } },
            profiles: state.profiles.map(profile => ({ ...profile })),
            renderedProfiles: state.renderedProfiles.map(profile => ({ ...profile })),
            reactionEvents: state.reactionEvents.map(event => ({ ...event })),
            effectMeshCount: state.effectMeshCount,
            activeEffectMeshCount: state.activeEffectMeshCount,
            initialUpperScaleY: state.initialUpperScaleY,
            peakUpperScaleY: state.peakUpperScaleY,
            primaryUpperName: state.primaryUpperName,
            elasticityApplied: state.elasticityApplied,
            rapidStrikesApplied: state.rapidStrikesApplied,
            movement: state.movement ? { ...state.movement, ...(state.movement.trace ? { trace: [...state.movement.trace] } : {}) } : null,
            usingArticulatedFallback: state.usingArticulatedFallback,
            sequence: state.sequence,
            error: state.error,
            ...(state.readLive?.() ?? {}),
        };
    };
    const readDebugRef = useRef(readDebug);
    readDebugRef.current = readDebug;

    useEffect(() => {
        if (!PREVIEW_DIAGNOSTICS_ENABLED || typeof window === "undefined") return;
        const registry = window.__HALL_POWER_PREVIEWS__ ??= {};
        const entry = { getState: () => readDebugRef.current() };
        registry[resolvedPreviewId] = entry;
        return () => {
            if (registry[resolvedPreviewId] === entry) delete registry[resolvedPreviewId];
        };
    }, [resolvedPreviewId]);

    useEffect(() => {
        let disposed = false, engine: any, scene: any, removeResize: (() => void) | undefined;
        let sequence = 0;
        let behaviorCleanups: Array<() => void> = [];
        const modelBehaviorCleanups = new Map<PreviewModel, () => void>();
        const movingModels = new Set<PreviewModel>();
        const timers = new Set<number>();
        const effectCleanups = new Set<() => void>();
        const clearTimers = () => {
            timers.forEach(timer => window.clearTimeout(timer));
            timers.clear();
        };
        const clearVisualEffects = () => {
            Array.from(effectCleanups).forEach(cleanup => cleanup());
            effectCleanups.clear();
        };
        const runBehaviorCleanups = () => {
            const cleanups = behaviorCleanups;
            behaviorCleanups = [];
            cleanups.forEach(cleanup => cleanup());
            modelBehaviorCleanups.clear();
            movingModels.clear();
        };
        const schedule = (callback: () => void, delay: number) => {
            const id = window.setTimeout(() => { timers.delete(id); callback(); }, Math.max(0, delay));
            timers.add(id);
        };
        const run = async () => {
            try {
                const B = await loadBabylon();
                if (disposed || !canvas.current) return;
                engine = new B.Engine(canvas.current, true, { antialias: true, adaptToDeviceRatio: true });
                scene = new B.Scene(engine); scene.clearColor = new B.Color4(0.025, 0.035, 0.065, 1);
                const camera = new B.ArcRotateCamera("power-preview-camera", -Math.PI / 2, 1.12, 7, new B.Vector3(0, 0.9, 0), scene);
                camera.attachControl(canvas.current, true); camera.lowerRadiusLimit = 4.5; camera.upperRadiusLimit = 12; camera.panningSensibility = 0;
                new B.HemisphericLight("power-preview-light", new B.Vector3(0, 1, 0), scene).intensity = 1.1;
                const keyLight = new B.DirectionalLight("power-preview-key-light", new B.Vector3(-0.5, -1, 0.7), scene); keyLight.position.set(0, 5, -4); keyLight.intensity = 0.75;
                const ground = B.MeshBuilder.CreateGround("preview-ground", { width: 9, height: 5 }, scene); ground.position.y = -0.08;
                const groundMaterial = new B.StandardMaterial("preview-ground-material", scene); groundMaterial.diffuseColor = new B.Color3(0.08, 0.11, 0.17); ground.material = groundMaterial;
                const [actorModel, targetModel] = await Promise.all([
                    loadPreviewHumanoid(B, scene, "actor", PREVIEW_SOURCE_X, PREVIEW_TARGET_X, "#69c9ff"),
                    loadPreviewHumanoid(B, scene, "target", PREVIEW_TARGET_X, PREVIEW_SOURCE_X, "#ff717a"),
                ]);
                if (disposed || scene.isDisposed) { if (!scene.isDisposed) scene.dispose(); if (!engine.isDisposed) engine.dispose(); return; }
                const actorFootAnchor = attachFootAnchoredSizeRoot(
                    B,
                    scene,
                    actorModel.root,
                    [...actorModel.nodes, ...actorModel.meshes, ...actorModel.fallbackMeshes],
                    "actor-size-root",
                );
                const actorSizeRoot = actorFootAnchor.sizeRoot;
                const actorBaseFeetY = actorFootAnchor.baselineFeetWorldY;
                const actorBaseHeight = actorFootAnchor.baselineHeight;
                const sizeTween = createSizePreviewTween(1);
                let sizeTransitionCount = 0;
                const applyActorSizeScale = (scale: number) => {
                    actorSizeRoot.scaling.setAll(scale);
                    actorSizeRoot.computeWorldMatrix?.(true);
                    actorModel.root.computeWorldMatrix?.(true);
                };
                const applySizeCamera = (mapped: boolean, targetScale: number) => {
                    if (!camera) return;
                    if (!mapped) {
                        camera.target.set(0, 0.9, 0);
                        camera.radius = 7;
                        return;
                    }
                    const targetHeight = actorBaseHeight * targetScale;
                    const halfFov = Number.isFinite(camera.fov) && camera.fov > 0 ? camera.fov / 2 : 0.4;
                    const fitRadius = (targetHeight * 1.18) / (2 * Math.tan(halfFov));
                    camera.target.set(0, actorBaseFeetY + targetHeight / 2, 0);
                    camera.radius = Math.max(4.5, Math.min(12, Math.max(targetScale < 1 ? 5.2 : 7, fitRadius)));
                };
                const initialAnchors = createAnchors(B, actorModel, targetModel);
                // Babylon tori lie in the XZ plane by default; keep them flat and just above the ground.
                const GROUND_INDICATOR_Y = 0.015;
                const actorMarker = B.MeshBuilder.CreateTorus("preview-source-marker", { diameter: 1.05, thickness: 0.035, tessellation: 28 }, scene);
                actorMarker.position.set(initialAnchors.actor.x, GROUND_INDICATOR_Y, initialAnchors.actor.z);
                const targetMarker = B.MeshBuilder.CreateTorus("preview-target-marker", { diameter: 1.05, thickness: 0.035, tessellation: 28 }, scene);
                targetMarker.position.set(initialAnchors.target.x, GROUND_INDICATOR_Y, initialAnchors.target.z);
                for (const [marker, color] of [[actorMarker, "#69c9ff"], [targetMarker, "#ff717a"]] as const) {
                    const markerMaterial = new B.StandardMaterial(`${marker.name}-material`, scene); markerMaterial.diffuseColor = B.Color3.FromHexString(color); markerMaterial.emissiveColor = markerMaterial.diffuseColor; marker.material = markerMaterial; marker.isPickable = false;
                }
                const usingArticulatedFallback = actorModel.fallbackMeshes.length > 0 || targetModel.fallbackMeshes.length > 0;
                const startIdle = (model: PreviewModel) => {
                    model.idleAnimation?.start(true);
                };
                scene.onBeforeRenderObservable.add(() => {
                    if (!targetModel || scene.isDisposed || targetModel.root.isDisposed?.()) return;
                    const scale = targetModel.root.scaling;
                    const range = debugRef.current.targetScaleRange;
                    range.minX = Math.min(range.minX, scale.x); range.maxX = Math.max(range.maxX, scale.x);
                    range.minY = Math.min(range.minY, scale.y); range.maxY = Math.max(range.maxY, scale.y);
                    range.minZ = Math.min(range.minZ, scale.z); range.maxZ = Math.max(range.maxZ, scale.z);
                });
                scene.onBeforeRenderObservable.add(() => {
                    if (disposed || scene.isDisposed || actorSizeRoot.isDisposed?.()) return;
                    const scale = sizeTween.update();
                    if (Math.abs(actorSizeRoot.scaling.x - scale) > 0.00001) actorSizeRoot.scaling.setAll(scale);
                    const size = debugRef.current.sizeManipulation;
                    size.currentScale = scale;
                    size.minObservedScale = Math.min(size.minObservedScale, scale);
                    size.maxObservedScale = Math.max(size.maxObservedScale, scale);
                    size.peakScale = size.maxObservedScale;
                    size.troughScale = size.minObservedScale;
                    if (size.mapped && Math.abs(scale - size.targetScale) < 0.005) {
                        if (!size.reachedTarget) {
                            size.reachedTarget = true;
                            size.targetObservedScale = scale;
                            try {
                                actorModel.root.computeWorldMatrix?.(true);
                                const bounds = actorModel.root.getHierarchyBoundingVectors?.(true);
                                if (bounds?.min && bounds?.max) {
                                    size.targetFeetY = bounds.min.y;
                                    size.targetHeight = bounds.max.y - bounds.min.y;
                                }
                            } catch {
                                // Geometry measurements are diagnostics only.
                            }
                        }
                    }
                });
                const cancelModelBehavior = (model: PreviewModel) => {
                    const cleanup = modelBehaviorCleanups.get(model);
                    if (cleanup) {
                        cleanup();
                        modelBehaviorCleanups.delete(model);
                    }
                };
                const isSequenceActive = (currentSequence: number) => !disposed && sequence === currentSequence && !scene.isDisposed && debugRef.current.phase === "running";
                const restoreRootRotationBaseline = (model: PreviewModel) => {
                    if (!model.baseline) return;
                    model.root.rotationQuaternion = model.baseline.rootRotationQuaternion ? model.baseline.rootRotationQuaternion.clone() : null;
                    model.root.rotation.copyFrom(model.baseline.rootRotation);
                };
                const registerBehaviorCleanup = (cleanup: () => void, model?: PreviewModel) => {
                    behaviorCleanups.push(cleanup);
                    if (model) modelBehaviorCleanups.set(model, cleanup);
                };
                const activeRecoils = new Map<PreviewModel, { basePosition: any; baseScale: any; active: boolean }>();
                const clearHitRecoil = (model: PreviewModel) => {
                    const state = activeRecoils.get(model);
                    if (!state) return;
                    activeRecoils.delete(model);
                    state.active = false;
                    if (!scene.isDisposed) scene.stopAnimation(model.root);
                    if (!model.root.isDisposed?.()) {
                        model.root.position.copyFrom(state.basePosition);
                        model.root.scaling.copyFrom(state.baseScale);
                    }
                };
                const applyHitRecoil = (model: PreviewModel) => {
                    const root = model.root;
                    // Never animate root scale here: repeated hit callbacks would
                    // capture the previous squashed scale and accumulate shrinkage.
                    const originalScale = model.baseline?.rootScaling?.clone() ?? root.scaling.clone();
                    let start: any;
                    const previous = activeRecoils.get(model);
                    if (previous) {
                        start = previous.basePosition.clone();
                        previous.active = false;
                        activeRecoils.delete(model);
                        if (!scene.isDisposed) scene.stopAnimation(root);
                        root.position.copyFrom(start);
                    } else {
                        if (!scene.isDisposed) scene.stopAnimation(root);
                        start = root.position.clone();
                    }
                    if (!root.isDisposed?.()) root.scaling.copyFrom(originalScale);
                    const state = { basePosition: start.clone(), baseScale: originalScale.clone(), active: true };
                    activeRecoils.set(model, state);
                    const cleanup = () => {
                        if (!state.active) return;
                        activeRecoils.delete(model);
                        state.active = false;
                        if (!scene.isDisposed) scene.stopAnimation(root);
                        if (!root.isDisposed?.()) {
                            root.position.copyFrom(state.basePosition);
                            root.scaling.copyFrom(state.baseScale);
                        }
                    };
                    registerBehaviorCleanup(cleanup);
                    const sign = root.position.x >= actorModel.root.position.x ? 1 : -1;
                    const bounce = new B.Animation(`hit-react-position-${sequence}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                    bounce.setKeys([
                        { frame: 0, value: start.clone() },
                        { frame: 8, value: start.add(new B.Vector3(0.2 * sign, 0, 0.12)) },
                        { frame: 16, value: start.add(new B.Vector3(-0.12 * sign, 0, -0.08)) },
                        { frame: 24, value: start.clone() },
                    ]);
                    scene.beginDirectAnimation(root, [bounce], 0, 24, false);
                };
                const applyRigPose = (
                    model: PreviewModel,
                    pose: PreviewPose,
                    currentSequence: number,
                    options?: { aimSides?: Array<"L" | "R">; bodyPart?: string; motion?: string },
                ): boolean => {
                    if (pose === "idle" || scene.isDisposed || model.fallbackMeshes.length > 0) return false;
                    cancelModelBehavior(model);
                    model.animationGroups.forEach((group: any) => group.stop?.());
                    if (pose === "knockout") {
                        if (model === actorModel) debugRef.current.animatedBones = ["root"];
                        else debugRef.current.targetAnimatedBones = ["root"];
                        restoreRootRotationBaseline(model);
                        scene.stopAnimation(model.root);
                        const start = model.root.rotation.clone();
                        const fall = new B.Animation(`rig-knockout-fall-${currentSequence}-${model === actorModel ? "actor" : "target"}`, "rotation", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                        fall.setKeys([
                            { frame: 0, value: start.clone() },
                            { frame: 14, value: start.add(new B.Vector3(0.22, 0, 0)) },
                            { frame: 54, value: start.add(new B.Vector3(1.38, 0, 0)) },
                        ]);
                        let cleaned = false;
                        const cleanup = () => {
                            if (cleaned) return;
                            cleaned = true;
                            if (!scene.isDisposed) scene.stopAnimation(model.root);
                            restoreRootRotationBaseline(model);
                            if (modelBehaviorCleanups.get(model) === cleanup) modelBehaviorCleanups.delete(model);
                        };
                        registerBehaviorCleanup(cleanup, model);
                        scene.beginDirectAnimation(model.root, [fall], 0, 54, false, 1, () => {
                            if (!isSequenceActive(currentSequence)) return;
                            model.idleAnimation?.stop?.();
                        });
                        return true;
                    }
                    const tracks: Array<{ node: any; delta: any; windup?: any; base: any; snapshot: NodeTransformSnapshot }> = [];
                    const add = (name: string, x: number, y: number, z: number, windup?: any) => {
                        const node = model.nodeMap.get(name);
                        if (!node) return;
                        const snapshot = findBaselineNode(model, node);
                        restoreNodeTransform(snapshot);
                        scene.stopAnimation(node);
                        const base = node.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(node.rotation);
                        tracks.push({ node, delta: new B.Vector3(x, y, z), windup, base, snapshot });
                    };
                    const bodyPart = options?.bodyPart ?? "right-arm";
                    const motion = options?.motion ?? "";
                    const armBody = isArmBodyPart(bodyPart) || bodyPart === "whole-body";
                    const bodyArms = bodyPartArmSides(bodyPart);
                    const armSides: Array<"L" | "R"> = armBody
                        ? (options?.aimSides && options.aimSides.length > 0 ? options.aimSides : bodyArms.length > 0 ? bodyArms : ["R"])
                        : [];
                    const legSides = bodyPartLegSides(bodyPart);
                    const addLegs = (upperX: number, lowerX: number, upperZ = 0, upperY = 0) => {
                        const twoLegs = legSides.length === 2;
                        if (legSides.includes("R")) {
                            add("upperLeg.R", upperX, upperY, upperZ);
                            add("lowerLeg.R", lowerX, 0, 0);
                        }
                        if (legSides.includes("L")) {
                            if (twoLegs) {
                                // Keep the trailing leg near the ground as a supporting
                                // stance so two-leg poses do not lift both feet.
                                add("upperLeg.L", -upperX * 0.12, -upperY * 0.5, -upperZ * 0.5);
                                add("lowerLeg.L", Math.max(0, lowerX * 0.1), 0, 0);
                            } else {
                                add("upperLeg.L", upperX, -upperY, -upperZ);
                                add("lowerLeg.L", lowerX, 0, 0);
                            }
                        }
                    };
                    const applyTuning = (tuning: ReturnType<typeof getPreviewAimPoseTuning>) => {
                        add("chest", tuning.chest[0], tuning.chest[1], tuning.chest[2]);
                        add("spine", tuning.spine[0], tuning.spine[1], tuning.spine[2]);
                        if (tuning.head) add("head", tuning.head[0], tuning.head[1], tuning.head[2]);
                        if (tuning.arm) {
                            if (armSides.includes("R")) {
                                add("shoulder.R", tuning.arm.shoulder[0], tuning.arm.shoulder[1], tuning.arm.shoulder[2]);
                                add("upperArm.R", tuning.arm.upperArm[0], tuning.arm.upperArm[1], tuning.arm.upperArm[2]);
                                add("lowerArm.R", tuning.arm.lowerArm[0], tuning.arm.lowerArm[1], tuning.arm.lowerArm[2]);
                                add("hand.R", tuning.arm.hand[0], tuning.arm.hand[1], tuning.arm.hand[2]);
                            }
                            if (armSides.includes("L")) {
                                add("shoulder.L", tuning.arm.shoulder[0], -tuning.arm.shoulder[1], -tuning.arm.shoulder[2]);
                                add("upperArm.L", tuning.arm.upperArm[0], -tuning.arm.upperArm[1], -tuning.arm.upperArm[2]);
                                add("lowerArm.L", tuning.arm.lowerArm[0], -tuning.arm.lowerArm[1], -tuning.arm.lowerArm[2]);
                                add("hand.L", tuning.arm.hand[0], -tuning.arm.hand[1], -tuning.arm.hand[2]);
                            }
                        }
                        if (tuning.legs) addLegs(tuning.legs.upperX, tuning.legs.lowerX, tuning.legs.upperZ, tuning.legs.upperY);
                    };
                    if (pose === "beam") {
                        // Eye/head projection: forward glare with the head raised.
                        // Body-part selection does not redirect an eye beam.
                        add("chest", 0.14, 0, 0);
                        add("spine", 0.085, 0, 0);
                        add("neck", -0.07, 0, 0);
                        add("head", -0.1, 0, 0);
                    } else if (pose === "aim") {
                        // Aiming uses the selected Body part: arms aim, torso leans
                        // or twists, and legs take a stance. project, extend and
                        // whip each change the reach and lean.
                        applyTuning(getPreviewAimPoseTuning(bodyPart, motion));
                    } else if (pose === "grab") {
                        add("chest", 0.08, 0.05, 0);
                        add("spine", 0.04, 0.02, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.22, 0, -0.04);
                            add("upperArm.R", 1.05, 0.08, -0.22);
                            add("lowerArm.R", 0.35, 0, 0);
                            add("hand.R", 0.08, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.22, 0, 0.04);
                            add("upperArm.L", 1.05, -0.08, 0.22);
                            add("lowerArm.L", 0.35, 0, 0);
                            add("hand.L", 0.08, 0, 0);
                        }
                        addLegs(0.25, 0.2);
                    } else if (pose === "pull") {
                        add("chest", -0.1, 0.06, 0);
                        add("spine", -0.06, 0.03, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.22, 0, -0.04);
                            add("upperArm.R", 1.02, 0.08, -0.2);
                            add("lowerArm.R", 0.55, 0, 0);
                            add("hand.R", 0.08, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.22, 0, 0.04);
                            add("upperArm.L", 1.02, -0.08, 0.2);
                            add("lowerArm.L", 0.55, 0, 0);
                            add("hand.L", 0.08, 0, 0);
                        }
                        addLegs(0.25, 0.2);
                    } else if (pose === "sweep") {
                        const whip = motion === "whip";
                        add("chest", 0.02, whip ? -0.4 : -0.28, 0);
                        add("spine", 0.01, whip ? -0.24 : -0.16, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.15, 0, -0.1);
                            add("upperArm.R", whip ? 1.05 : 0.95, 0.08, -0.65);
                            add("lowerArm.R", whip ? 0.16 : 0.25, 0, 0);
                            add("hand.R", 0.06, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.15, 0, 0.1);
                            add("upperArm.L", whip ? 1.05 : 0.95, -0.08, 0.65);
                            add("lowerArm.L", whip ? 0.16 : 0.25, 0, 0);
                            add("hand.L", 0.06, 0, 0);
                        }
                        addLegs(whip ? 0.42 : 0.35, whip ? 0.3 : 0.25, whip ? 0.1 : 0);
                    } else if (pose === "leap") {
                        add("chest", 0.18, 0, 0);
                        add("spine", 0.1, 0, 0);
                        add("head", -0.08, 0, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.12, 0, 0);
                            add("upperArm.R", 0.55, 0.08, -0.35);
                            add("lowerArm.R", 0.45, 0, 0);
                            add("hand.R", 0.06, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.12, 0, 0);
                            add("upperArm.L", 0.55, -0.08, 0.35);
                            add("lowerArm.L", 0.45, 0, 0);
                            add("hand.L", 0.06, 0, 0);
                        }
                        addLegs(0.55, 0.25);
                    } else if (pose === "receive") {
                        add("chest", 0.04, 0, 0);
                        add("spine", 0.02, 0, 0);
                        add("head", 0.05, 0, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.12, 0, 0);
                            add("upperArm.R", 0.42, 0, -0.32);
                            add("lowerArm.R", 0.35, 0, 0);
                            add("hand.R", 0.06, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.12, 0, 0);
                            add("upperArm.L", 0.42, 0, 0.32);
                            add("lowerArm.L", 0.35, 0, 0);
                            add("hand.L", 0.06, 0, 0);
                        }
                        addLegs(0.2, 0.2);
                    } else if (pose === "raise") {
                        // Overhead-forward raise: positive X pitch lifts both arms
                        // forward, mirrored Z spreads them outward without going behind.
                        add("chest", -0.08, 0.03, 0, new B.Vector3(0.04, -0.02, 0));
                        add("spine", -0.05, 0.02, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.2, 0, 0);
                            add("upperArm.R", 0.85, 0, -1.35);
                            add("lowerArm.R", 0.2, 0, 0);
                            add("hand.R", 0.08, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.2, 0, 0);
                            add("upperArm.L", 0.85, 0, 1.35);
                            add("lowerArm.L", 0.2, 0, 0);
                            add("hand.L", 0.08, 0, 0);
                        }
                        addLegs(0.12, 0.15);
                    } else if (pose === "attack") {
                        add("chest", -0.06, 0.16, 0, new B.Vector3(0.02, -0.08, 0));
                        add("spine", -0.04, 0.09, 0, new B.Vector3(0.02, -0.05, 0));
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.12, 0, -0.06, new B.Vector3(-0.08, 0, -0.12));
                            add("upperArm.R", 0.92, 0.02, -0.03, new B.Vector3(-0.34, 0, -0.04));
                            add("lowerArm.R", 0.16, 0, 0, new B.Vector3(1.05, 0, 0));
                            add("hand.R", 0.06, 0, 0, new B.Vector3(0.12, 0, 0));
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.12, 0, 0.06, new B.Vector3(-0.08, 0, 0.12));
                            add("upperArm.L", 0.92, -0.02, 0.03, new B.Vector3(-0.34, 0, 0.04));
                            add("lowerArm.L", 0.16, 0, 0, new B.Vector3(1.05, 0, 0));
                            add("hand.L", 0.06, 0, 0, new B.Vector3(0.12, 0, 0));
                        }
                        addLegs(1.0, 0.35);
                    } else if (pose === "guard") {
                        applyTuning(getPreviewGuardPoseTuning(bodyPart));
                    } else if (pose === "hit") {
                        add("chest", -0.26, 0, 0);
                        add("spine", -0.15, 0, 0);
                        add("neck", 0.08, 0, 0);
                        add("head", 0.14, 0.04, 0);
                        if (armSides.includes("R")) {
                            add("shoulder.R", 0.12, 0, 0);
                            add("upperArm.R", 0.4, 0.05, -0.35);
                            add("lowerArm.R", 0.3, 0, 0);
                            add("hand.R", 0.08, 0, 0);
                        }
                        if (armSides.includes("L")) {
                            add("shoulder.L", 0.12, 0, 0);
                            add("upperArm.L", 0.4, -0.05, 0.35);
                            add("lowerArm.L", 0.3, 0, 0);
                            add("hand.L", 0.08, 0, 0);
                        }
                        addLegs(0.25, 0.2);
                    }
                    if (tracks.length === 0) {
                        if (!movingModels.has(model)) startIdle(model);
                        return false;
                    }
                    // Measure the real peak hand/foot positions in root-local
                    // space (+Z forward, +Y up) for anatomical regression checks.
                    tracks.forEach(({ node, delta, base }) => {
                        const peakRotation = base.multiply(B.Quaternion.FromEulerVector(delta));
                        if (!node.rotationQuaternion) node.rotationQuaternion = new B.Quaternion();
                        node.rotationQuaternion.copyFrom(peakRotation);
                        node.computeWorldMatrix?.(true);
                    });
                    model.root.computeWorldMatrix?.(true);
                    const inverseRoot = B.Matrix.Invert(model.root.getWorldMatrix());
                    const localPoint = (nodeName: string) => {
                        const node = model.nodeMap.get(nodeName);
                        if (!node) return null;
                        node.computeWorldMatrix?.(true);
                        const world = node.getAbsolutePosition?.();
                        if (!world) return null;
                        const local = B.Vector3.TransformCoordinates(world, inverseRoot);
                        return { x: Number(local.x.toFixed(3)), y: Number(local.y.toFixed(3)), z: Number(local.z.toFixed(3)) };
                    };
                    if (model === actorModel) {
                        debugRef.current.poseMetrics = {
                            model: "actor",
                            pose, bodyPart, motion,
                            hands: { right: localPoint("hand.R"), left: localPoint("hand.L") },
                            feet: { right: localPoint("lowerLeg.R"), left: localPoint("lowerLeg.L") },
                            head: localPoint("head"), torso: localPoint("chest"),
                        };
                    }
                    tracks.forEach(({ snapshot }) => restoreNodeTransform(snapshot));
                    model.meshes.forEach((mesh: any) => mesh.computeWorldMatrix?.(true));
                    const boneNames = tracks.map(track => String(track.node.name));
                    if (model === actorModel) debugRef.current.animatedBones = boneNames;
                    else debugRef.current.targetAnimatedBones = boneNames;
                    const endFrame = PREVIEW_POSE_END_FRAMES[pose] ?? 36;
                    let cleaned = false;
                    let cleanup: () => void;
                    cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        tracks.forEach(({ node }) => {
                            if (!scene.isDisposed) scene.stopAnimation(node);
                            restoreNodeTransform(findBaselineNode(model, node));
                        });
                        if (modelBehaviorCleanups.get(model) === cleanup) modelBehaviorCleanups.delete(model);
                    };
                    registerBehaviorCleanup(cleanup, model);
                    const finish = () => {
                        if (!isSequenceActive(currentSequence)) return;
                        if (pose === "guard") return;
                        cleanup();
                        if (!movingModels.has(model)) startIdle(model);
                    };
                    tracks.forEach(({ node, delta, windup, base: start }, index) => {
                        const offset = B.Quaternion.FromEulerVector(delta);
                        const peak = start.multiply(offset);
                        const holdPose = pose === "aim" || pose === "grab" || pose === "pull" || pose === "sweep" || pose === "leap";
                        const settleFactor = pose === "attack" ? 0.2 : pose === "aim" ? 0.9 : holdPose ? 0.88 : 0.12;
                        const settle = start.multiply(B.Quaternion.FromEulerVector(delta.scale(settleFactor)));
                        const animation = new B.Animation(
                            `rig-${pose}-${currentSequence}-${model === actorModel ? "actor" : "target"}-${index}`,
                            "rotationQuaternion",
                            30,
                            B.Animation.ANIMATIONTYPE_QUATERNION,
                        );
                        if (pose === "attack" && windup) {
                            const pulledBack = start.multiply(B.Quaternion.FromEulerVector(windup));
                            animation.setKeys([
                                { frame: 0, value: start.clone() },
                                { frame: 6, value: pulledBack },
                                { frame: 15, value: peak },
                                { frame: 21, value: settle },
                                { frame: endFrame, value: start.clone() },
                            ]);
                        } else if (holdPose) {
                            const holdFrame = Math.min(endFrame - 6, Math.max(24, Math.round(endFrame * 0.72)));
                            animation.setKeys([
                                { frame: 0, value: start.clone() },
                                { frame: 6, value: start.multiply(B.Quaternion.FromEulerVector(delta.scale(0.35))) },
                                { frame: 12, value: peak },
                                { frame: holdFrame, value: settle },
                                { frame: endFrame, value: start.clone() },
                            ]);
                        } else if (pose === "raise") {
                            animation.setKeys([
                                { frame: 0, value: start.clone() },
                                { frame: 10, value: start.multiply(B.Quaternion.FromEulerVector(delta.scale(0.32))) },
                                { frame: 30, value: peak },
                                { frame: 42, value: peak },
                            ]);
                        } else if (pose === "guard") {
                            animation.setKeys([
                                { frame: 0, value: start.clone() },
                                { frame: 14, value: peak },
                                { frame: endFrame, value: peak },
                            ]);
                        } else {
                            animation.setKeys([
                                { frame: 0, value: start.clone() },
                                { frame: pose === "attack" ? 15 : 10, value: peak },
                                { frame: pose === "attack" ? 21 : 22, value: settle },
                                { frame: endFrame, value: start.clone() },
                            ]);
                        }
                        scene.beginDirectAnimation(node, [animation], 0, endFrame, false, 1, index === tracks.length - 1 ? finish : undefined);
                    });
                    return true;
                };
                const runRapidStrikes = (model: PreviewModel, currentSequence: number, options?: { bodyPart?: string }): boolean => {
                    if (scene.isDisposed || model.fallbackMeshes.length > 0) return false;
                    cancelModelBehavior(model);
                    model.animationGroups.forEach((group: any) => group.stop?.());
                    const bodyPart = options?.bodyPart ?? "both-arms";
                    const armSides = bodyPartArmSides(bodyPart);
                    const legSides = bodyPartLegSides(bodyPart);
                    const torsoSelected = bodyPartIncludesTorso(bodyPart);
                    const tracks: Array<{ node: any; keys: Array<{ frame: number; value: any }>; snapshot: NodeTransformSnapshot }> = [];
                    const addFlurryTrack = (nodeName: string, side: "L" | "R" | "CENTER", punchDelta: any, limbGroup?: "arm" | "leg") => {
                        const node = model.nodeMap.get(nodeName);
                        if (!node) return;
                        const snapshot = findBaselineNode(model, node);
                        restoreNodeTransform(snapshot);
                        scene.stopAnimation(node);
                        const base = node.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(node.rotation);
                        const extended = base.multiply(B.Quaternion.FromEulerVector(punchDelta));
                        const keys: Array<{ frame: number; value: any }> = [];
                        for (let frame = 0; frame <= 30; frame++) {
                            const punchIndex = Math.floor(frame / 3);
                            const isPunchFrame = frame % 3 === 1 && punchIndex < 10;
                            let active = false;
                            if (isPunchFrame) {
                                if (side === "CENTER") active = true;
                                else {
                                    const sides = limbGroup === "leg" ? legSides : armSides;
                                    if (sides.length === 1) active = sides[0] === side;
                                    else if (sides.length > 1) active = (punchIndex % 2 === 0 ? "L" : "R") === side;
                                }
                            }
                            keys.push({ frame, value: active ? extended.clone() : base.clone() });
                        }
                        tracks.push({ node, keys, snapshot });
                    };
                    // Both arms use positive X pitch so punches go forward, not behind the back.
                    if (armSides.includes("L")) {
                        addFlurryTrack("upperArm.L", "L", new B.Vector3(0.92, -0.02, 0.03), "arm");
                        addFlurryTrack("lowerArm.L", "L", new B.Vector3(0.16, 0, 0), "arm");
                        addFlurryTrack("hand.L", "L", new B.Vector3(0.06, 0, 0), "arm");
                    }
                    if (armSides.includes("R")) {
                        addFlurryTrack("upperArm.R", "R", new B.Vector3(0.92, 0.02, -0.03), "arm");
                        addFlurryTrack("lowerArm.R", "R", new B.Vector3(0.16, 0, 0), "arm");
                        addFlurryTrack("hand.R", "R", new B.Vector3(0.06, 0, 0), "arm");
                    }
                    if (legSides.includes("L")) {
                        addFlurryTrack("upperLeg.L", "L", new B.Vector3(0.85, 0, 0), "leg");
                        addFlurryTrack("lowerLeg.L", "L", new B.Vector3(0.35, 0, 0), "leg");
                    }
                    if (legSides.includes("R")) {
                        addFlurryTrack("upperLeg.R", "R", new B.Vector3(0.85, 0, 0), "leg");
                        addFlurryTrack("lowerLeg.R", "R", new B.Vector3(0.35, 0, 0), "leg");
                    }
                    if (armSides.length > 0 || legSides.length > 0 || torsoSelected) {
                        addFlurryTrack("chest", "CENTER", new B.Vector3(0, 0.055, 0));
                    }
                    if (torsoSelected) addFlurryTrack("spine", "CENTER", new B.Vector3(0, 0.035, 0));
                    if (tracks.length === 0) {
                        if (!movingModels.has(model)) startIdle(model);
                        return false;
                    }
                    let cleaned = false;
                    let cleanup: () => void;
                    cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        tracks.forEach(({ node, snapshot }) => {
                            if (!scene.isDisposed) scene.stopAnimation(node);
                            restoreNodeTransform(findBaselineSnapshot(model, node) ?? snapshot);
                        });
                        if (modelBehaviorCleanups.get(model) === cleanup) modelBehaviorCleanups.delete(model);
                    };
                    registerBehaviorCleanup(cleanup, model);
                    tracks.forEach(({ node, keys }, index) => {
                        scene.stopAnimation(node);
                        const animation = new B.Animation(
                            `rig-rapid-strikes-${currentSequence}-${index}`,
                            "rotationQuaternion",
                            30,
                            B.Animation.ANIMATIONTYPE_QUATERNION,
                        );
                        animation.setKeys(keys);
                        scene.beginDirectAnimation(node, [animation], 0, 30, false, 1, index === tracks.length - 1 ? () => {
                            if (!isSequenceActive(currentSequence)) return;
                            cleanup();
                            if (!movingModels.has(model)) startIdle(model);
                        } : undefined);
                    });
                    debugRef.current.animatedBones = tracks.map(track => String(track.node.name));
                    return true;
                };
                const runElasticity = (
                    targetModelForElasticity: PreviewModel | null,
                    execution: PreviewExecution,
                    currentSequence: number,
                ): { applied: boolean; durationMs: number; impactOffsetMs: number } => {
                    if (scene.isDisposed) return { applied: false, durationMs: 0, impactOffsetMs: 0 };
                    const { armSides, fallbackNames } = getElasticityBodyPartConfig(execution.bodyPart);
                    const fallbackNodes = fallbackNames.map(name => actorModel.nodeMap.get(name)).filter(Boolean);
                    const topLevelFallback = fallbackNodes.filter((node: any) => !fallbackNodes.some((other: any) => other !== node && node.parent === other));
                    const armAvailable = armSides.some(side => Boolean(getElasticityArmNodes(actorModel.nodeMap, side)));
                    if (!armAvailable && topLevelFallback.length === 0) return { applied: false, durationMs: 0, impactOffsetMs: 0 };
                    cancelModelBehavior(actorModel);
                    actorModel.animationGroups.forEach((group: any) => group.stop?.());
                    const conflictNodes = new Map<string, any>();
                    const addConflict = (node: any) => {
                        if (!node) return;
                        conflictNodes.set(String(node.uniqueId ?? node.name), node);
                    };
                    if (armAvailable) {
                        addConflict(actorModel.nodeMap.get("spine"));
                        addConflict(actorModel.nodeMap.get("chest"));
                        armSides.forEach(side => {
                            addConflict(actorModel.nodeMap.get("shoulder." + side));
                            addConflict(actorModel.nodeMap.get("upperArm." + side));
                            addConflict(actorModel.nodeMap.get("lowerArm." + side));
                            addConflict(actorModel.nodeMap.get("hand." + side));
                        });
                    }
                    topLevelFallback.forEach(addConflict);
                    const snapshots: NodeTransformSnapshot[] = Array.from(conflictNodes.values()).map(node => {
                        scene.stopAnimation(node);
                        const snapshot = findBaselineNode(actorModel, node);
                        restoreNodeTransform(snapshot);
                        return snapshot;
                    });
                    const state = {
                        cancelled: false,
                        cleaned: false,
                        observer: undefined as any,
                        handCompensations: [] as Array<{ upper: any; hand: any; handOriginalScaleY: number; upperOriginalScaleY: number }>,
                    };
                    const primarySide = armSides[0];
                    const primaryUpper = primarySide ? actorModel.nodeMap.get("upperArm." + primarySide) : topLevelFallback[0];
                    const primaryHand = primarySide ? actorModel.nodeMap.get("hand." + primarySide) : undefined;
                    const primaryLower = primarySide ? actorModel.nodeMap.get("lowerArm." + primarySide) : undefined;
                    debugRef.current.primaryUpperNode = primaryUpper;
                    debugRef.current.primaryUpperName = primaryUpper?.name;

                    let cleaned = false;
                    let cleanup: () => void;
                    cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        state.cleaned = true;
                        state.cancelled = true;
                        if (state.observer) {
                            scene.onBeforeRenderObservable.remove(state.observer);
                            state.observer = undefined;
                        }
                        snapshots.forEach(snapshot => {
                            if (!scene.isDisposed) scene.stopAnimation(snapshot.node);
                            restoreNodeTransform(snapshot);
                        });
                        if (modelBehaviorCleanups.get(actorModel) === cleanup) modelBehaviorCleanups.delete(actorModel);
                    };

                    const timing = getElasticityTiming(execution.durationMs, execution.recoveryMs);
                    let targetPoint: any = null;
                    if (targetModelForElasticity) {
                        targetModelForElasticity.root.computeWorldMatrix?.(true);
                        const targetChest = targetModelForElasticity.nodeMap.get("chest") ?? targetModelForElasticity.nodeMap.get("spine");
                        if (targetChest) {
                            targetChest.computeWorldMatrix?.(true);
                            targetPoint = targetChest.getAbsolutePosition().clone();
                        } else {
                            targetPoint = targetModelForElasticity.root.getAbsolutePosition().add(new B.Vector3(0, 0.35, 0));
                        }
                    }
                    const tasks: Array<{ node: any; animations: any[] }> = [];
                    const peakFrame = timing.impactFrames;
                    const holdEndFrame = peakFrame + timing.holdFrames;
                    const retractEndFrame = holdEndFrame + timing.recoveryFrames;
                    const makeQuaternionAnimation = (name: string, keys: any[]) => {
                        const animation = new B.Animation(`${name}-${currentSequence}`, "rotationQuaternion", 30, B.Animation.ANIMATIONTYPE_QUATERNION);
                        animation.setKeys(keys);
                        return animation;
                    };
                    const makeVectorAnimation = (name: string, property: string, keys: any[]) => {
                        const animation = new B.Animation(`${name}-${currentSequence}`, property, 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                        animation.setKeys(keys);
                        return animation;
                    };
                    const addArmChain = (side: "L" | "R") => {
                        const armNodes = getElasticityArmNodes(actorModel.nodeMap, side);
                        if (!armNodes) return false;
                        const { upperArm, lowerArm, hand } = armNodes;
                        upperArm.computeWorldMatrix?.(true);
                        lowerArm.computeWorldMatrix?.(true);
                        hand.computeWorldMatrix?.(true);
                        const shoulderPosition = upperArm.getAbsolutePosition().clone();
                        const elbowPosition = lowerArm.getAbsolutePosition().clone();
                        const handPosition = hand.getAbsolutePosition().clone();
                        const upperLength = B.Vector3.Distance(shoulderPosition, elbowPosition);
                        const lowerLength = B.Vector3.Distance(elbowPosition, handPosition);
                        const restChainLength = upperLength + lowerLength;
                        if (restChainLength < 0.001) return false;
                        let aimDirection: any;
                        let requiredReach = restChainLength * execution.extensionMultiplier;
                        if (targetPoint) {
                            const toTarget = targetPoint.subtract(shoulderPosition);
                            requiredReach = toTarget.length();
                            aimDirection = requiredReach > 0.001 ? toTarget.scale(1 / requiredReach) : handPosition.subtract(shoulderPosition).normalize();
                        } else {
                            const currentDirection = handPosition.subtract(shoulderPosition);
                            aimDirection = currentDirection.lengthSquared() > 0.001 ? currentDirection.normalize() : actorModel.root.getDirection(B.Vector3.Forward()).normalize();
                        }
                        if (aimDirection.lengthSquared() < 0.001) aimDirection = new B.Vector3(0, 0, 1);
                        const reachScale = Math.max(0.5, Math.min(40, requiredReach / restChainLength));
                        const upperOriginalLocal = upperArm.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(upperArm.rotation);
                        const lowerOriginalLocal = lowerArm.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(lowerArm.rotation);
                        const handOriginalLocal = hand.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(hand.rotation);
                        const upperOriginalScale = upperArm.scaling.clone();
                        const lowerOriginalScale = lowerArm.scaling.clone();
                        const handOriginalScale = hand.scaling.clone();
                        if (side === armSides[0]) {
                            debugRef.current.initialUpperScaleY = upperOriginalScale.y;
                            debugRef.current.peakUpperScaleY = upperOriginalScale.y;
                        }
                        state.handCompensations.push({
                            upper: upperArm,
                            hand,
                            handOriginalScaleY: handOriginalScale.y,
                            upperOriginalScaleY: upperOriginalScale.y,
                        });
                        const upperParent = upperArm.parent as any;
                        upperParent?.computeWorldMatrix?.(true);
                        const upperParentWorldMatrix = upperParent ? upperParent.getWorldMatrix().clone() : B.Matrix.Identity();
                        const aimLocalRotation = (originalLocal: any, parentWorldMatrix: any, direction: any) => {
                            const inverseParent = B.Matrix.Invert(parentWorldMatrix);
                            const aimParent = B.Vector3.TransformNormal(direction, inverseParent).normalize();
                            const currentMatrix = new B.Matrix();
                            originalLocal.toRotationMatrix(currentMatrix);
                            const currentLocalAxis = B.Vector3.TransformNormal(B.Vector3.Up(), currentMatrix).normalize();
                            const delta = B.Quaternion.Identity();
                            B.Quaternion.FromUnitVectorsToRef(currentLocalAxis, aimParent, delta);
                            return delta.multiply(originalLocal);
                        };
                        const upperDesiredLocal = aimLocalRotation(upperOriginalLocal, upperParentWorldMatrix, aimDirection);
                        const upperDesiredLocalMatrix = B.Matrix.Compose(upperOriginalScale, upperDesiredLocal, B.Vector3.Zero());
                        const upperDesiredWorldMatrix = upperDesiredLocalMatrix.multiply(upperParentWorldMatrix);
                        const lowerDesiredLocal = aimLocalRotation(lowerOriginalLocal, upperDesiredWorldMatrix, aimDirection);
                        const lowerDesiredLocalMatrix = B.Matrix.Compose(lowerOriginalScale, lowerDesiredLocal, B.Vector3.Zero());
                        const lowerDesiredWorldMatrix = lowerDesiredLocalMatrix.multiply(upperDesiredWorldMatrix);
                        const handDesiredLocal = aimLocalRotation(handOriginalLocal, lowerDesiredWorldMatrix, aimDirection);
                        const upperWindupScale = upperOriginalScale.clone();
                        upperWindupScale.y = upperOriginalScale.y * 0.85;
                        const upperExtendedScale = upperOriginalScale.clone();
                        upperExtendedScale.y = upperOriginalScale.y * reachScale;
                        if (side === armSides[0]) {
                            debugRef.current.peakUpperScaleY = Math.max(debugRef.current.peakUpperScaleY ?? 0, upperExtendedScale.y);
                        }
                        upperArm.rotationQuaternion = upperOriginalLocal.clone();
                        lowerArm.rotationQuaternion = lowerOriginalLocal.clone();
                        hand.rotationQuaternion = handOriginalLocal.clone();
                        upperArm.scaling.copyFrom(upperOriginalScale);
                        lowerArm.scaling.copyFrom(lowerOriginalScale);
                        hand.scaling.copyFrom(handOriginalScale);
                        const suffix = `${currentSequence}-${side}`;
                        const upperRotation = makeQuaternionAnimation(`power-elasticity-upper-rot-${suffix}`, [
                            { frame: 0, value: upperOriginalLocal },
                            { frame: timing.windupFrames, value: upperDesiredLocal },
                            { frame: holdEndFrame, value: upperDesiredLocal },
                            { frame: retractEndFrame, value: upperDesiredLocal },
                            { frame: timing.totalFrames, value: upperOriginalLocal },
                        ]);
                        const upperScaling = makeVectorAnimation(`power-elasticity-upper-scale-${suffix}`, "scaling", [
                            { frame: 0, value: upperOriginalScale },
                            { frame: timing.windupFrames, value: upperWindupScale },
                            { frame: peakFrame, value: upperExtendedScale },
                            { frame: holdEndFrame, value: upperExtendedScale },
                            { frame: retractEndFrame, value: upperWindupScale },
                            { frame: timing.totalFrames, value: upperOriginalScale },
                        ]);
                        const lowerRotation = makeQuaternionAnimation(`power-elasticity-lower-rot-${suffix}`, [
                            { frame: 0, value: lowerOriginalLocal },
                            { frame: timing.windupFrames, value: lowerDesiredLocal },
                            { frame: holdEndFrame, value: lowerDesiredLocal },
                            { frame: retractEndFrame, value: lowerDesiredLocal },
                            { frame: timing.totalFrames, value: lowerOriginalLocal },
                        ]);
                        const handRotation = makeQuaternionAnimation(`power-elasticity-hand-rot-${suffix}`, [
                            { frame: 0, value: handOriginalLocal },
                            { frame: timing.windupFrames, value: handDesiredLocal },
                            { frame: holdEndFrame, value: handDesiredLocal },
                            { frame: retractEndFrame, value: handDesiredLocal },
                            { frame: timing.totalFrames, value: handOriginalLocal },
                        ]);
                        tasks.push({ node: upperArm, animations: [upperRotation, upperScaling] });
                        tasks.push({ node: lowerArm, animations: [lowerRotation] });
                        tasks.push({ node: hand, animations: [handRotation] });
                        return true;
                    };
                    armSides.forEach(side => { addArmChain(side); });
                    const fallbackFactor = Math.max(1, Math.min(40, execution.extensionMultiplier));
                    topLevelFallback.forEach((node: any, index: number) => {
                        const originalScale = node.scaling.clone();
                        const windupScale = originalScale.clone();
                        windupScale.y = originalScale.y * 0.85;
                        const extendedScale = originalScale.clone();
                        extendedScale.y = originalScale.y * fallbackFactor;
                        node.scaling.copyFrom(originalScale);
                        if (!armAvailable && index === 0) {
                            debugRef.current.initialUpperScaleY = originalScale.y;
                            debugRef.current.peakUpperScaleY = Math.max(debugRef.current.peakUpperScaleY ?? 0, extendedScale.y);
                        }
                        const scaling = makeVectorAnimation(`power-elasticity-fallback-${currentSequence}-${index}`, "scaling", [
                            { frame: 0, value: originalScale },
                            { frame: timing.windupFrames, value: windupScale },
                            { frame: peakFrame, value: extendedScale },
                            { frame: holdEndFrame, value: extendedScale },
                            { frame: retractEndFrame, value: windupScale },
                            { frame: timing.totalFrames, value: originalScale },
                        ]);
                        tasks.push({ node, animations: [scaling] });
                    });
                    if (tasks.length === 0) {
                        snapshots.forEach(restoreNodeTransform);
                        return { applied: false, durationMs: 0, impactOffsetMs: 0 };
                    }
                    registerBehaviorCleanup(cleanup, actorModel);
                    const sampleObserver = scene.onBeforeRenderObservable.add(() => {
                        if (state.cancelled || scene.isDisposed) return;
                        state.handCompensations.forEach(({ upper, hand, handOriginalScaleY, upperOriginalScaleY }) => {
                            if (upper.isDisposed?.() || hand.isDisposed?.()) return;
                            hand.scaling.y = handOriginalScaleY * upperOriginalScaleY / Math.max(1e-4, upper.scaling.y);
                        });
                        if (!primaryUpper || primaryUpper.isDisposed?.()) return;
                        const currentY = primaryUpper.scaling.y;
                        if (debugRef.current.peakUpperScaleY == null || currentY > debugRef.current.peakUpperScaleY) {
                            debugRef.current.peakUpperScaleY = currentY;
                        }
                        if (primaryHand && !primaryHand.isDisposed?.()) primaryHand.computeWorldMatrix?.(true);
                    });
                    state.observer = sampleObserver;
                    const finish = () => {
                        if (state.cancelled || !isSequenceActive(currentSequence)) return;
                        cleanup();
                        if (!movingModels.has(actorModel)) startIdle(actorModel);
                    };
                    tasks.forEach((task, index) => {
                        scene.beginDirectAnimation(task.node, task.animations, 0, timing.totalFrames, false, 1, index === tasks.length - 1 ? finish : undefined);
                    });
                    return {
                        applied: true,
                        durationMs: timing.totalFrames * 1000 / 30,
                        impactOffsetMs: timing.impactFrames * 1000 / 30,
                    };
                };

                const startSequence = () => {
                    if (disposed || scene.isDisposed) return;
                    sequence += 1;
                    const currentSequence = sequence;
                    const sequenceStartedAt = performance.now();
                    const elapsed = () => Math.round((performance.now() - sequenceStartedAt) * 10) / 10;
                    clearTimers();
                    clearVisualEffects();
                    runBehaviorCleanups();
                    restoreModelBaseline(scene, actorModel);
                    restoreModelBaseline(scene, targetModel);
                    startIdle(actorModel);
                    startIdle(targetModel);
                    const activeConfig = configRef.current;
                    const activeAction = activeConfig.action;
                    const activeProfiles = activeConfig.profiles;
                    const sizeResolution = resolveSizeManipulationActionPreview(
                        activeAction,
                        activeConfig.sizeManipulation,
                        activeConfig.characterSizeOverride,
                    );
                    const sizeTransitionDurationMs = clampSizePreviewTransitionMs(sizeResolution.config.transitionDurationMs);
                    const execution = getPreviewExecution(activeAction);
                    const resolvedProfiles = resolvePreviewVisualProfiles(activeProfiles, activeAction, activeConfig.powerName);
                    const targetType = activeAction?.targetType;
                    const selfTarget = isSelfTargetAction(activeAction);
                    const support = isSupportAction(activeAction);
                    const reactionPose = activeAction ? getPreviewReactionPose(activeAction, support) : "idle";
                    const hasExplicitProfiles = (activeProfiles?.length ?? 0) > 0 || (activeAction?.visualProfiles?.length ?? 0) > 0;
                    const baseChoreography: PreviewChoreography = activeAction
                        ? getPreviewChoreography(activeAction, resolvedProfiles, { explicitProfiles: hasExplicitProfiles })
                        : { pose: "idle", aimSides: [], headAiming: false, contactMs: 0, source: "default", bodyPart: "right-arm", motion: "strike", rapidStrikes: false };
                    const elasticityTiming = execution.mechanic === "elasticity" && activeAction
                        ? getElasticityTiming(execution.durationMs, execution.recoveryMs)
                        : null;
                    const elasticityImpactMs = elasticityTiming ? elasticityTiming.impactFrames * 1000 / 30 : undefined;
                    const cast: PreviewChoreography = elasticityImpactMs != null
                        ? { ...baseChoreography, pose: "attack", contactMs: elasticityImpactMs, source: "behavior" }
                        : baseChoreography;
                    const movePlan = activeAction ? resolvePreviewMovement(execution.behaviorId, {
                        x: actorModel.root.position.x, z: actorModel.root.position.z,
                    }, {
                        x: targetModel.root.position.x, z: targetModel.root.position.z,
                    }) : null;
                    const timeline = resolvePreviewTimeline({
                        action: activeAction,
                        profiles: resolvedProfiles,
                        cast,
                        reactionPose,
                        selfTarget: selfTarget || !activeAction,
                        isSupport: support,
                        elasticityImpactMs,
                        multiHit: cast.rapidStrikes && !selfTarget,
                        movement: movePlan,
                    });
                    const currentSizeScale = sizeTween.update();
                    if (sizeResolution.active) {
                        // Direct Growth/Shrinking switches start from the displayed scale.
                        sizeTween.setTarget(sizeResolution.targetScale, sizeTransitionDurationMs);
                        sizeTransitionCount += 1;
                    }
                    // Persistent Size state: an unmapped action never resets a held scale.
                    applyActorSizeScale(currentSizeScale);
                    const cameraScale = sizeResolution.active ? sizeResolution.targetScale : currentSizeScale;
                    applySizeCamera(Math.abs(cameraScale - 1) > 0.001, cameraScale);
                    const startingSizeScale = sizeTween.currentScale;
                    debugRef.current.phase = "running";
                    debugRef.current.restored = false;
                    debugRef.current.mechanic = execution.mechanic;
                    debugRef.current.behaviorId = execution.behaviorId;
                    debugRef.current.targetType = targetType;
                    debugRef.current.pose = "idle";
                    debugRef.current.reactionPose = "idle";
                    debugRef.current.choreography = cast;
                    debugRef.current.animatedBones = [];
                    debugRef.current.targetAnimatedBones = [];
                    debugRef.current.poseMetrics = undefined;
                    debugRef.current.targetScaleRange = {
                        minX: targetModel.root.scaling.x, maxX: targetModel.root.scaling.x,
                        minY: targetModel.root.scaling.y, maxY: targetModel.root.scaling.y,
                        minZ: targetModel.root.scaling.z, maxZ: targetModel.root.scaling.z,
                    };
                    debugRef.current.profiles = timeline.profileTimings.map(timing => ({
                        id: timing.profile.id ?? "",
                        type: timing.profile.type,
                        originAnchor: resolvePreviewOriginAnchor(timing.profile, activeAction),
                        destinationAnchor: timing.profile.destination?.anchor ?? "impact",
                        startMs: timing.authoredStartMs,
                        effectiveStartMs: timing.effectiveStartMs,
                        arrivalMs: timing.arrivalMs,
                        durationMs: timing.durationMs,
                        kind: timing.kind,
                    }));
                    debugRef.current.renderedProfiles = [];
                    debugRef.current.reactionEvents = [];
                    debugRef.current.effectMeshCount = 0;
                    debugRef.current.activeEffectMeshCount = 0;
                    debugRef.current.initialUpperScaleY = undefined;
                    debugRef.current.peakUpperScaleY = undefined;
                    debugRef.current.primaryUpperNode = undefined;
                    debugRef.current.primaryUpperName = undefined;
                    debugRef.current.elasticityApplied = false;
                    debugRef.current.rapidStrikesApplied = false;
                    debugRef.current.movement = null;
                    debugRef.current.sequence = currentSequence;
                    debugRef.current.error = undefined;
                    debugRef.current.usingArticulatedFallback = usingArticulatedFallback;
                    debugRef.current.sizeManipulation = {
                        active: sizeResolution.active,
                        mapped: sizeResolution.active,
                        mode: sizeResolution.mode,
                        targetScale: sizeResolution.active ? sizeResolution.targetScale : 1,
                        currentScale: startingSizeScale,
                        peakScale: startingSizeScale,
                        troughScale: startingSizeScale,
                        minObservedScale: startingSizeScale,
                        maxObservedScale: startingSizeScale,
                        reachedTarget: !sizeResolution.active,
                        transitionDurationMs: sizeTransitionDurationMs,
                        resolvedConfig: { ...sizeResolution.config },
                        characterOverrideApplied: Boolean(activeConfig.characterSizeOverride),
                        characterId: activeConfig.characterId ?? null,
                        baseFeetY: actorBaseFeetY,
                        currentFeetY: actorBaseFeetY,
                        baseHeight: actorBaseHeight,
                        targetObservedScale: null,
                        targetFeetY: null,
                        targetHeight: null,
                        resetting: false,
                        transitionCount: sizeTransitionCount,
                    };

                    if (movePlan) {
                        debugRef.current.movement = {
                            behavior: movePlan.behavior,
                            mover: movePlan.mover,
                            fromX: movePlan.from.x,
                            toX: movePlan.to.x,
                            durationMs: movePlan.durationMs,
                            steps: movePlan.steps,
                            started: false,
                            completed: false,
                        };
                    }
                    let finishAt = 600;
                    if (sizeResolution.active) {
                        // The target scale is held after the sequence finishes.
                        finishAt = Math.max(finishAt, sizeTransitionDurationMs + 120);
                    }
                    let latestEffectEndMs = 0;
                    const behaviorLabel = activeAction
                        ? `${execution.behaviorId ?? execution.mechanic} · ${activeAction.name}`
                        : "profile library";
                    setMessage(`3D preview · ${behaviorLabel} · ${resolvedProfiles.length} visual${resolvedProfiles.length === 1 ? "" : "s"}${targetType === "Self / AoE" ? " per hit target" : ""} · ${usingArticulatedFallback ? "articulated fallback (configure the shared model URL)" : "rigged actor + target"} · drag to orbit`);

                    const hitTargets: Array<{ model: PreviewModel; label: "actor" | "target" }> =
                        activeAction?.targetType === "Self" ? [{ model: actorModel, label: "actor" }]
                            : activeAction?.targetType === "Self / AoE" ? [{ model: actorModel, label: "actor" }, { model: targetModel, label: "target" }]
                                : [{ model: targetModel, label: "target" }];

                    timeline.profileTimings.forEach((profileTiming, profileIndex) => {
                        const profile = profileTiming.profile;
                        const duration = profileTiming.durationMs;
                        finishAt = Math.max(finishAt, profileTiming.effectiveStartMs + getPreviewEffectLifetimeMs(duration));
                        hitTargets.forEach((hitTarget, targetIndex) => {
                            const effectToken = `${currentSequence}-${targetIndex}-${profileIndex}`;
                            const profileAnchors = () => createAnchors(B, actorModel, hitTarget.model);
                            const anchorPoint = (which: "origin" | "destination") => {
                                const config = profile[which];
                                const anchor = which === "origin"
                                    ? resolvePreviewOriginAnchor(profile, activeAction)
                                    : (config?.anchor ?? "impact");
                                const anchors = profileAnchors().points;
                                const base = anchors[anchor] ?? anchors.actor;
                                const offset = config?.offset ?? [0, 0, 0];
                                return offsetPoint(base, offset[0], offset[1], offset[2]);
                            };
                            const startDelayMs = profileTiming.effectiveStartMs;
                            const radius = profile.dimensions?.radius ?? (0.35 + profile.intensity / 220);
                            const width = profile.dimensions?.width ?? radius * 2, height = profile.dimensions?.height ?? radius * 2, depth = profile.dimensions?.depth ?? radius * 2;
                            const primary = B.Color3.FromHexString(profile.primaryColor ?? "#69c9ff"), secondary = B.Color3.FromHexString(profile.secondaryColor ?? "#d6f5ff");
                            const material = new B.StandardMaterial(`preview-${effectToken}-material`, scene);
                            material.diffuseColor = primary; material.emissiveColor = primary.scale(0.45 + (profile.intensity ?? 60) / 100); material.specularColor = secondary; material.disableLighting = true; material.alpha = Math.max(0.12, Math.min(0.96, (profile.intensity ?? 60) / 100));
                            const secondaryMaterial = new B.StandardMaterial(`preview-${effectToken}-secondary`, scene);
                            secondaryMaterial.diffuseColor = secondary; secondaryMaterial.emissiveColor = secondary.scale(0.35 + (profile.intensity ?? 60) / 115); secondaryMaterial.specularColor = primary; secondaryMaterial.disableLighting = true; secondaryMaterial.alpha = material.alpha;
                            const profileMeshes: any[] = [], importedMeshes: any[] = [];
                            let activeMeshCount = 0;
                            let cleaned = false;
                            let renderedEntry: DebugRenderedProfile | undefined;
                            const disposeEffect = () => {
                                if (cleaned) return;
                                cleaned = true;
                                if (renderedEntry && isSequenceActive(currentSequence)) renderedEntry.disposedAtMs = elapsed();
                                effectCleanups.delete(disposeEffect);
                                profileMeshes.forEach((mesh: any) => { if (!mesh.isDisposed()) mesh.dispose(); });
                                importedMeshes.forEach((mesh: any) => { if (!mesh.isDisposed()) mesh.dispose(); });
                                debugRef.current.activeEffectMeshCount = Math.max(0, debugRef.current.activeEffectMeshCount - activeMeshCount);
                                activeMeshCount = 0;
                                material.dispose(); secondaryMaterial.dispose();
                            };
                            effectCleanups.add(disposeEffect);
                            const track = (mesh: any, at?: any, useSecondary = false) => {
                                if (at) mesh.position.copyFrom(at);
                                mesh.material = useSecondary ? secondaryMaterial : material;
                                mesh.isPickable = false;
                                profileMeshes.push(mesh);
                                activeMeshCount += 1;
                                debugRef.current.effectMeshCount += 1;
                                debugRef.current.activeEffectMeshCount += 1;
                                return mesh;
                            };
                            const start = async () => {
                                if (!isSequenceActive(currentSequence)) return;
                                const entry: DebugRenderedProfile = {
                                    id: profile.id ?? "",
                                    type: profile.type,
                                    originAnchor: resolvePreviewOriginAnchor(profile, activeAction),
                                    destinationAnchor: profile.destination?.anchor ?? "impact",
                                    target: hitTarget.label,
                                    scheduledAtMs: profileTiming.effectiveStartMs,
                                    startedAtMs: elapsed(),
                                };
                                renderedEntry = entry;
                                debugRef.current.renderedProfiles.push(entry);
                                const origin = anchorPoint("origin"), destination = anchorPoint("destination");
                                entry.originX = Number(origin.x.toFixed(3));
                                entry.originY = Number(origin.y.toFixed(3));
                                entry.originZ = Number(origin.z.toFixed(3));
                                const chainLinkCount = Math.max(3, Math.min(12, Math.ceil(B.Vector3.Distance(origin, destination) * 2)));
                                const primitiveMeshCount = profile.type === "beam" || profile.type === "projectile" ? 2
                                    : profile.type === "chains" ? chainLinkCount : 1;
                                const effectTiming = resolvePreviewEffectTiming({
                                    type: profile.type,
                                    cue: profile.animationCue,
                                    durationMs: duration,
                                    meshCount: primitiveMeshCount,
                                });
                                entry.meshCount = primitiveMeshCount;
                                entry.animationStartFrame = effectTiming.animationStartFrame;
                                entry.animationEndFrame = effectTiming.animationEndFrame;
                                entry.lifetimeMs = effectTiming.lifetimeMs;
                                entry.animationEndsAtMs = entry.startedAtMs + effectTiming.lifetimeMs;
                                entry.staggerCompleteFrame = Math.max(...effectTiming.meshes.map(mesh => mesh.fadeInEndFrame));
                                entry.staggerCompleteAtMs = entry.startedAtMs + entry.staggerCompleteFrame * 1000 / 30;
                                latestEffectEndMs = Math.max(latestEffectEndMs, elapsed() + effectTiming.lifetimeMs);
                                const addEffectMeshes = () => {
                                    switch (profile.type) {
                                        case "beam": {
                                            const beam = track(B.MeshBuilder.CreateCylinder(`preview-beam-${effectToken}`, { height: 1, diameter: Math.max(0.035, width * 0.08), tessellation: 12 }, scene)); aimCylinder(B, beam, origin, destination);
                                            const core = track(B.MeshBuilder.CreateCylinder(`preview-beam-core-${effectToken}`, { height: 1, diameter: Math.max(0.02, width * 0.03), tessellation: 10 }, scene), undefined, true); aimCylinder(B, core, origin, destination); break;
                                        }
                                        case "projectile": {
                                            const projectile = track(B.MeshBuilder.CreateSphere(`preview-projectile-${effectToken}`, { diameter: width, segments: 12 }, scene), origin);
                                            const glow = track(B.MeshBuilder.CreateSphere(`preview-projectile-glow-${effectToken}`, { diameter: width * 1.55, segments: 10 }, scene), origin, true);
                                            for (const mesh of [projectile, glow]) { const travel = new B.Animation(`preview-projectile-travel-${effectToken}-${mesh.name}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3); travel.setKeys([{ frame: 0, value: origin }, { frame: effectTiming.animationEndFrame, value: destination }]); scene.beginDirectAnimation(mesh, [travel], effectTiming.animationStartFrame, effectTiming.animationEndFrame, false); } break;
                                        }
                                        case "force-field": {
                                            const shell = profile.shape === "cube" ? B.MeshBuilder.CreateBox(`preview-force-field-${effectToken}`, { width: width || radius * 2.7, height: height || radius * 2.7, depth: depth || radius * 2.7 }, scene) : B.MeshBuilder.CreateSphere(`preview-force-field-${effectToken}`, { diameter: radius * 2.7, segments: 18 }, scene);
                                            track(shell, profile.origin?.anchor === "target" ? destination : origin); material.alpha = Math.min(0.38, material.alpha); break;
                                        }
                                        case "construct": {
                                            const construct = profile.shape === "sphere" ? B.MeshBuilder.CreateSphere(`preview-construct-${effectToken}`, { diameter: width, segments: 16 }, scene)
                                                : profile.shape === "ring" ? B.MeshBuilder.CreateTorus(`preview-construct-${effectToken}`, { diameter: width, thickness: Math.max(0.035, radius * 0.12), tessellation: 24 }, scene)
                                                    : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-construct-${effectToken}`, { diameter: width, height, tessellation: 16 }, scene)
                                                        : B.MeshBuilder.CreateBox(`preview-construct-${effectToken}`, { width, height, depth }, scene);
                                            track(construct, destination); if (profile.shape !== "sphere" && profile.shape !== "ring") construct.position.y += height * 0.5; break;
                                        }
                                        case "chains": {
                                            const count = chainLinkCount;
                                            for (let i = 0; i < count; i++) { const link = track(B.MeshBuilder.CreateTorus(`preview-chain-${effectToken}-${i}`, { diameter: radius * 1.25, thickness: radius * 0.28, tessellation: 8 }, scene), B.Vector3.Lerp(origin, destination, (i + 0.5) / count), i % 2 === 1); link.rotation.x = Math.PI / 2; if (i % 2) link.rotation.y = Math.PI / 2; } break;
                                        }
                                        case "aura": {
                                            const aura = profile.shape === "ring" ? B.MeshBuilder.CreateTorus(`preview-aura-${effectToken}`, { diameter: radius * 2.8, thickness: Math.max(0.035, radius * 0.1), tessellation: 24 }, scene)
                                                : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-aura-${effectToken}`, { diameter: width, height: height * 2.8, tessellation: 16 }, scene)
                                                    : B.MeshBuilder.CreateSphere(`preview-aura-${effectToken}`, { diameter: radius * 2.8, segments: 16 }, scene);
                                            track(aura, origin); if (profile.shape === "column") aura.position.y += height * 1.4; material.alpha = Math.min(0.32, material.alpha); break;
                                        }
                                        case "shockwave": case "impact": {
                                            const effect = profile.shape === "sphere" ? B.MeshBuilder.CreateSphere(`preview-impact-${effectToken}`, { diameter: radius * 2, segments: 16 }, scene)
                                                : profile.shape === "column" ? B.MeshBuilder.CreateCylinder(`preview-impact-${effectToken}`, { diameter: width, height, tessellation: 20 }, scene)
                                                    : profile.shape === "cube" ? B.MeshBuilder.CreateBox(`preview-impact-${effectToken}`, { width, height, depth }, scene)
                                                        : profile.shape === "disc" ? B.MeshBuilder.CreateCylinder(`preview-impact-${effectToken}`, { diameter: radius * 2, height: Math.max(0.05, depth * 0.08), tessellation: 28 }, scene)
                                                            : B.MeshBuilder.CreateTorus(`preview-impact-${effectToken}`, { diameter: radius * 2, thickness: Math.max(0.035, radius * 0.1), tessellation: 28 }, scene);
                                            const at = profile.type === "shockwave" ? origin : destination; track(effect, at); effect.position.y = Math.max(0.12, effect.position.y); break;
                                        }
                                    }
                                };
                                const animate = (meshes: any[]) => {
                                    meshes.forEach((mesh, meshIndex) => {
                                        const meshTiming = effectTiming.meshes[Math.min(meshIndex, effectTiming.meshes.length - 1)];
                                        const baseScale = mesh.scaling.clone();
                                        const pulse = new B.Animation(`preview-scale-${effectToken}-${mesh.name}`, "scaling", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                                        pulse.setKeys(meshTiming.scaleKeys.map(key => ({ frame: key.frame, value: baseScale.scale(key.factor) })));
                                        const fade = new B.Animation(`preview-fade-${effectToken}-${mesh.name}`, "visibility", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                                        fade.setKeys(meshTiming.visibilityKeys.map(key => ({ frame: key.frame, value: key.value })));
                                        mesh.visibility = 0;
                                        const animations = [pulse, fade];
                                        if (profile.animationCue === "orbit") {
                                            const rotation = new B.Animation(`preview-orbit-${effectToken}-${mesh.name}`, "rotation.y", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                                            rotation.setKeys(meshTiming.rotationKeys.map(key => ({ frame: key.frame, value: mesh.rotation.y + key.value })));
                                            animations.push(rotation);
                                        }
                                        // Keys are effect-relative: frame 0 is the scheduled start.
                                        scene.beginDirectAnimation(mesh, animations, effectTiming.animationStartFrame, effectTiming.animationEndFrame, false);
                                    });
                                };
                                if (profile.modelUrl?.trim()) {
                                    try {
                                        const url = new URL(profile.modelUrl, window.location.href), file = url.pathname.split("/").pop();
                                        if (!file) throw new Error("Model URL has no file name");
                                        const imported = await B.SceneLoader.ImportMeshAsync("", url.href.slice(0, url.href.lastIndexOf("/") + 1), decodeURIComponent(file) + url.search, scene);
                                        if (!isSequenceActive(currentSequence)) { imported.meshes.forEach((mesh: any) => mesh.dispose()); return; }
                                        importedMeshes.push(...imported.meshes); imported.meshes.forEach((mesh: any) => { mesh.isPickable = false; });
                                        activeMeshCount += imported.meshes.length;
                                        debugRef.current.effectMeshCount += imported.meshes.length;
                                        debugRef.current.activeEffectMeshCount += imported.meshes.length;
                                        const root = imported.meshes.find((mesh: any) => !mesh.parent);
                                        if (root) {
                                            root.position.copyFrom(profile.type === "projectile" || profile.type === "beam" ? origin : destination); root.scaling.scaleInPlace(radius);
                                            if (profile.type === "projectile") { const travel = new B.Animation(`preview-model-travel-${effectToken}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3); travel.setKeys([{ frame: 0, value: origin }, { frame: effectTiming.animationEndFrame, value: destination }]); scene.beginDirectAnimation(root, [travel], effectTiming.animationStartFrame, effectTiming.animationEndFrame, false); }
                                        }
                                    } catch {
                                        if (!isSequenceActive(currentSequence)) return;
                                        track(B.MeshBuilder.CreateSphere(`preview-model-fallback-${effectToken}`, { diameter: width, segments: 12 }, scene), profile.type === "projectile" || profile.type === "beam" ? origin : destination);
                                        setMessage(`${profile.name}: imported model unavailable; showing the battle renderer's spherical fallback.`);
                                    }
                                } else { addEffectMeshes(); animate(profileMeshes); }
                                if (!isSequenceActive(currentSequence)) return;
                                schedule(disposeEffect, effectTiming.lifetimeMs);
                            };
                            schedule(() => { void start(); }, startDelayMs);
                        });
                    });

                    let elasticityApplied = false;
                    if (activeAction) {
                        if (execution.mechanic === "elasticity") {
                            const result = runElasticity(selfTarget ? null : targetModel, execution, currentSequence);
                            if (result.applied) {
                                elasticityApplied = true;
                                debugRef.current.elasticityApplied = true;
                                debugRef.current.pose = "elasticity";
                                finishAt = Math.max(finishAt, result.durationMs);
                            }
                        }
                        if (!elasticityApplied) {
                            if (execution.behaviorId === "multi-hit" && !selfTarget && cast.rapidStrikes) {
                                if (runRapidStrikes(actorModel, currentSequence, { bodyPart: execution.bodyPart })) {
                                    debugRef.current.rapidStrikesApplied = true;
                                    debugRef.current.pose = "rapid-strikes";
                                    finishAt = Math.max(finishAt, 30 * 1000 / 30);
                                }
                            } else if (cast.pose !== "idle") {
                                if (applyRigPose(actorModel, cast.pose, currentSequence, { aimSides: cast.aimSides, bodyPart: cast.bodyPart, motion: cast.motion })) {
                                    debugRef.current.pose = cast.pose;
                                    finishAt = Math.max(finishAt, poseEndMs(cast.pose));
                                }
                            }
                        }
                    }

                    const applyReaction = (event: PreviewReactionEvent, hitIndex = 0): boolean => {
                        if (!isSequenceActive(currentSequence)) return false;
                        debugRef.current.reactionEvents.push({
                            kind: event.kind,
                            atMs: event.atMs,
                            triggeredAtMs: elapsed(),
                            reactionPose: event.reactionPose,
                        });
                        debugRef.current.reactionPose = event.reactionPose;
                        if (event.reactionPose === "idle") return false;
                        if (event.kind === "hit" && hitIndex > 0) {
                            // Later rapid-strike hits produce one recoil per actual punch.
                            if (event.reactionPose !== "knockout" && event.reactionPose !== "receive") {
                                applyHitRecoil(targetModel);
                                return true;
                            }
                            return false;
                        }
                        let handled = false;
                        if (event.reactionPose !== "knockout" && event.reactionPose !== "receive") {
                            applyHitRecoil(targetModel);
                            handled = true;
                        }
                        if (applyRigPose(targetModel, event.reactionPose, currentSequence, { bodyPart: "both-arms", motion: "" })) handled = true;
                        return handled;
                    };

                    if (activeAction && !selfTarget) {
                        timeline.reactionEvents.filter(event => event.kind !== "landing").forEach((event, eventIndex) => {
                            finishAt = Math.max(finishAt, event.atMs + Math.max(800, poseEndMs(event.reactionPose)));
                            schedule(() => {
                                if (!isSequenceActive(currentSequence)) return;
                                if (movingModels.has(targetModel) && event.kind !== "contact") return;
                                applyReaction(event, event.kind === "hit" ? eventIndex : 0);
                            }, event.atMs);
                        });
                        const landingEvent = timeline.reactionEvents.find(event => event.kind === "landing");
                        if (landingEvent) finishAt = Math.max(finishAt, landingEvent.atMs + Math.max(800, poseEndMs(landingEvent.reactionPose)));
                    }

                    if (movePlan) {
                        const movementStartMs = timeline.movementStartMs ?? PREVIEW_MOVEMENT_DELAY_MS;
                        finishAt = Math.max(finishAt, movementStartMs + movePlan.durationMs + 600);
                        schedule(() => {
                            if (!isSequenceActive(currentSequence)) return;
                            const moverModel = movePlan.mover === "actor" ? actorModel : targetModel;
                            cancelModelBehavior(moverModel);
                            clearHitRecoil(moverModel);
                            movingModels.add(moverModel);
                            if (debugRef.current.movement) debugRef.current.movement.started = true;
                            const root = moverModel.root;
                            moverModel.animationGroups.forEach((group: any) => group.stop?.());
                            scene.stopAnimation(root);
                            restoreRootRotationBaseline(moverModel);
                            const baselineY = moverModel.baseline?.rootPosition.y ?? 0;
                            root.position.y = baselineY;
                            const startPos = root.position.clone();
                            const endPos = new B.Vector3(movePlan.to.x, baselineY, movePlan.to.z);
                            const frames = Math.max(15, Math.round(movePlan.durationMs * 30 / 1000));
                            const behavior = movePlan.behavior;
                            const teleporting = behavior === "teleport";
                            const dashing = behavior === "dash";
                            const forced = behavior === "pull" || behavior === "knockback" || behavior === "grab-throw";
                            const forcedTarget = forced && movePlan.mover === "target";
                            const selfArc = behavior === "jump" || behavior === "flight";
                            let moveGroup: any;
                            let visualMode: DebugMovement["visualMode"];
                            let usesLocomotionClip = false;
                            if (teleporting) {
                                moveGroup = resolvePreviewAnimation(moverModel.animationGroups, "teleport");
                                visualMode = moveGroup ? "teleport-clip" : "teleport-vanish";
                            } else if (dashing) {
                                moveGroup = resolvePreviewAnimation(moverModel.animationGroups, "run") ?? resolvePreviewAnimation(moverModel.animationGroups, "walk");
                                visualMode = moveGroup ? "run-clip" : "procedural-dash";
                                usesLocomotionClip = Boolean(moveGroup);
                            } else if (behavior === "jump") {
                                visualMode = "procedural-jump";
                            } else if (behavior === "flight") {
                                visualMode = "procedural-flight";
                            } else if (behavior === "pull") {
                                visualMode = "procedural-pull";
                            } else if (behavior === "knockback") {
                                visualMode = "procedural-knockback";
                            } else {
                                visualMode = "procedural-throw";
                            }
                            let progressAt: (t: number) => number = (t) => t;
                            const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t);
                            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
                            let lift = 0;
                            let tilt = 0;
                            let proceduralPose: Record<string, [number, number, number]> | null = null;
                            if (behavior === "pull") {
                                progressAt = easeOutQuad;
                                lift = 0.14;
                                tilt = -0.16;
                                proceduralPose = PREVIEW_FORCED_MOVEMENT_POSES.pull;
                            } else if (behavior === "knockback") {
                                progressAt = easeOutCubic;
                                lift = 0.42;
                                tilt = 0.5;
                                proceduralPose = PREVIEW_FORCED_MOVEMENT_POSES.knockback;
                            } else if (behavior === "grab-throw") {
                                progressAt = easeOutQuad;
                                lift = 1.0;
                                tilt = 1.05;
                                proceduralPose = PREVIEW_FORCED_MOVEMENT_POSES["grab-throw"];
                            } else if (behavior === "jump") {
                                lift = 0.85;
                                proceduralPose = {
                                    chest: [0.14, 0, 0], spine: [0.08, 0, 0],
                                    "upperArm.L": [0.55, -0.08, 0.35], "upperArm.R": [0.55, 0.08, -0.35],
                                    "lowerArm.L": [0.35, 0, 0], "lowerArm.R": [0.35, 0, 0],
                                    "upperLeg.L": [0.45, 0, 0], "upperLeg.R": [0.45, 0, 0],
                                    "lowerLeg.L": [0.25, 0, 0], "lowerLeg.R": [0.25, 0, 0],
                                };
                            } else if (behavior === "flight") {
                                lift = 0.45;
                                proceduralPose = {
                                    chest: [-0.08, 0, 0], spine: [-0.04, 0, 0],
                                    "upperArm.L": [0.35, -0.05, 0.75], "upperArm.R": [0.35, 0.05, -0.75],
                                    "lowerArm.L": [0.25, 0, 0], "lowerArm.R": [0.25, 0, 0],
                                    "upperLeg.L": [-0.15, 0, 0], "upperLeg.R": [-0.15, 0, 0],
                                };
                            }
                            const dx = endPos.x - startPos.x, dz = endPos.z - startPos.z;
                            const desiredHeading = Math.atan2(-dz, dx) + Math.PI / 2;
                            const currentHeading = root.rotation.y;
                            const shortestTurn = Math.atan2(Math.sin(desiredHeading - currentHeading), Math.cos(desiredHeading - currentHeading));
                            // Forced backward displacement keeps the target facing the source.
                            const heading = forcedTarget ? currentHeading : currentHeading + shortestTurn;
                            const rotation = new B.Animation(`unit-move-facing-${currentSequence}-${movePlan.mover}`, "rotation.y", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                            rotation.setKeys([{ frame: 0, value: heading }, { frame: frames, value: heading }]);
                            const travel = new B.Animation(`unit-move-${currentSequence}-${movePlan.mover}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                            const isProcedural = visualMode === "procedural-pull" || visualMode === "procedural-knockback"
                                || visualMode === "procedural-throw" || visualMode === "procedural-jump"
                                || visualMode === "procedural-flight" || visualMode === "procedural-dash";
                            if (isProcedural && (lift > 0 || forced || selfArc)) {
                                const keys: Array<{ frame: number; value: any }> = [];
                                const sampleCount = Math.max(12, Math.min(frames, 36));
                                for (let i = 0; i <= sampleCount; i += 1) {
                                    const t = i / sampleCount;
                                    const progress = progressAt(t);
                                    const x = startPos.x + (endPos.x - startPos.x) * progress;
                                    const z = startPos.z + (endPos.z - startPos.z) * progress;
                                    const peak = lift > 0 ? Math.pow(Math.sin(Math.PI * t), behavior === "grab-throw" ? 0.85 : 1) : 0;
                                    keys.push({ frame: Math.round(t * frames), value: new B.Vector3(x, baselineY + lift * peak, z) });
                                }
                                keys[keys.length - 1] = { frame: frames, value: endPos.clone() };
                                travel.setKeys(keys);
                            } else {
                                travel.setKeys([{ frame: 0, value: startPos.clone() }, { frame: frames, value: endPos }]);
                            }
                            let tiltAnimation: any = null;
                            if (tilt !== 0 && isProcedural) {
                                const tiltKeys: Array<{ frame: number; value: number }> = [];
                                const sampleCount = Math.max(12, Math.min(frames, 36));
                                for (let i = 0; i <= sampleCount; i += 1) {
                                    const t = i / sampleCount;
                                    tiltKeys.push({ frame: Math.round(t * frames), value: tilt * Math.sin(Math.PI * Math.pow(t, behavior === "pull" ? 1.2 : 0.85)) });
                                }
                                tiltKeys[tiltKeys.length - 1] = { frame: frames, value: 0 };
                                tiltAnimation = new B.Animation(`unit-move-tilt-${currentSequence}-${movePlan.mover}`, "rotation.x", 30, B.Animation.ANIMATIONTYPE_FLOAT);
                                tiltAnimation.setKeys(tiltKeys);
                            }
                            const movementState = debugRef.current.movement;
                            if (movementState) {
                                movementState.visualMode = visualMode;
                                movementState.usesLocomotionClip = usesLocomotionClip;
                                movementState.minScaleX = root.scaling.x;
                                movementState.plannedLiftY = lift;
                                movementState.plannedTiltX = Math.abs(tilt);
                                movementState.peakLiftY = 0;
                                movementState.peakTiltX = 0;
                                movementState.peakHeadingDeviationRad = 0;
                                movementState.proceduralBones = [];
                            }
                            let proceduralSnapshots: NodeTransformSnapshot[] = [];
                            if (proceduralPose) {
                                resetModelRigBones(scene, moverModel);
                                const peakFrame = Math.max(3, Math.round(frames * 0.18));
                                const holdFrame = Math.max(peakFrame + 2, Math.round(frames * 0.8));
                                Object.entries(proceduralPose).forEach(([nodeName, delta]) => {
                                    const node = moverModel.nodeMap.get(nodeName);
                                    if (!node) return;
                                    const snapshot = findBaselineNode(moverModel, node);
                                    restoreNodeTransform(snapshot);
                                    scene.stopAnimation(node);
                                    proceduralSnapshots.push(snapshot);
                                    const base = node.rotationQuaternion?.clone() ?? B.Quaternion.FromEulerVector(node.rotation);
                                    const reach = base.multiply(B.Quaternion.FromEulerVector(new B.Vector3(delta[0], delta[1], delta[2])));
                                    const startQ = base.multiply(B.Quaternion.FromEulerVector(new B.Vector3(delta[0] * 0.25, delta[1] * 0.25, delta[2] * 0.25)));
                                    const animation = new B.Animation(`procedural-${behavior}-${currentSequence}-${nodeName}`, "rotationQuaternion", 30, B.Animation.ANIMATIONTYPE_QUATERNION);
                                    animation.setKeys([
                                        { frame: 0, value: startQ },
                                        { frame: peakFrame, value: reach },
                                        { frame: holdFrame, value: reach },
                                        { frame: frames, value: base.clone() },
                                    ]);
                                    scene.beginDirectAnimation(node, [animation], 0, frames, false);
                                });
                                if (debugRef.current.movement) {
                                    debugRef.current.movement.proceduralBones = proceduralSnapshots.map(snapshot => String(snapshot.node.name));
                                }
                            }
                            let cleaned = false;
                            let cleanup: () => void;
                            const movementObserver = scene.onBeforeRenderObservable.add(() => {
                                const movement = debugRef.current.movement;
                                if (!movement) return;
                                const scaleX = root.scaling.x;
                                movement.minScaleX = movement.minScaleX == null ? scaleX : Math.min(movement.minScaleX, scaleX);
                                movement.peakLiftY = Math.max(movement.peakLiftY ?? 0, root.position.y - baselineY);
                                movement.peakTiltX = Math.max(movement.peakTiltX ?? 0, Math.abs(root.rotation.x));
                                movement.peakHeadingDeviationRad = Math.max(movement.peakHeadingDeviationRad ?? 0, Math.abs(root.rotation.y - heading));
                                if (PREVIEW_DIAGNOSTICS_ENABLED && (movement.trace?.length ?? 0) < 30) {
                                    movement.trace ??= [];
                                    movement.trace.push(Number(root.position.x.toFixed(3)));
                                }
                            });
                            cleanup = () => {
                                if (cleaned) return;
                                cleaned = true;
                                scene.onBeforeRenderObservable.remove(movementObserver);
                                moveGroup?.stop?.();
                                proceduralSnapshots.forEach(snapshot => {
                                    if (!scene.isDisposed) scene.stopAnimation(snapshot.node);
                                    restoreNodeTransform(snapshot);
                                });
                                if (!scene.isDisposed) scene.stopAnimation(root);
                                movingModels.delete(moverModel);
                            };
                            registerBehaviorCleanup(cleanup);
                            const finishMovement = () => {
                                if (!isSequenceActive(currentSequence)) return;
                                moveGroup?.stop?.();
                                movingModels.delete(moverModel);
                                if (!root.isDisposed()) {
                                    root.position.x = endPos.x;
                                    root.position.y = baselineY;
                                    root.position.z = endPos.z;
                                    if (forcedTarget || movePlan.mover === "target" || isProcedural) restoreRootRotationBaseline(moverModel);
                                }
                                if (debugRef.current.movement) {
                                    debugRef.current.movement.completed = true;
                                    debugRef.current.movement.endX = root.position.x;
                                }
                                const landingEvent = timeline.reactionEvents.find(event => event.kind === "landing");
                                let landingHandled = false;
                                if (landingEvent && movePlan.mover === "target") {
                                    // Clear the frozen forced/movement pose before the landing reaction.
                                    resetModelRigBones(scene, moverModel);
                                    if (debugRef.current.movement) {
                                        debugRef.current.movement.rigBonesResetBeforeLanding = true;
                                        debugRef.current.movement.rigResetDeviation = measureModelRigDeviation(moverModel);
                                    }
                                    landingHandled = applyReaction(landingEvent);
                                } else if (isProcedural) {
                                    resetModelRigBones(scene, moverModel);
                                }
                                if (!movingModels.has(moverModel) && !landingHandled) startIdle(moverModel);
                            };
                            if (moveGroup) {
                                const walkAnimation = moveGroup.targetedAnimations?.[0]?.animation;
                                const walkFrameRate = walkAnimation?.framePerSecond ?? 30;
                                const walkCycleDuration = walkGroupDuration(moveGroup, walkFrameRate);
                                const speedRatio = walkCycleDuration > 0 ? walkCycleDuration : 0.5;
                                moveGroup.start(true, speedRatio);
                                const normalTravel = new B.Animation(`unit-move-${currentSequence}-${movePlan.mover}`, "position", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                                normalTravel.setKeys([{ frame: 0, value: startPos.clone() }, { frame: frames, value: endPos }]);
                                scene.beginDirectAnimation(root, [normalTravel, rotation], 0, frames, false, 1, finishMovement);
                            } else if (teleporting) {
                                // No teleport clip: vanish at the origin, stay hidden
                                // while relocating, then reappear at the destination.
                                const vanishFrames = 6;
                                const reappearFrames = 6;
                                const travelKeys = [
                                    { frame: 0, value: startPos.clone() },
                                    { frame: vanishFrames, value: startPos.clone() },
                                    { frame: Math.max(vanishFrames + 1, frames - reappearFrames), value: endPos },
                                    { frame: frames, value: endPos },
                                ];
                                travel.setKeys(travelKeys);
                                const originalScale = root.scaling.clone();
                                const hiddenScale = new B.Vector3(0, 0, 0);
                                if (debugRef.current.movement) {
                                    debugRef.current.movement.minScaleX = Math.min(debugRef.current.movement.minScaleX ?? originalScale.x, hiddenScale.x);
                                }
                                const scaling = new B.Animation(`teleport-scaling-${currentSequence}`, "scaling", 30, B.Animation.ANIMATIONTYPE_VECTOR3);
                                scaling.setKeys([
                                    { frame: 0, value: originalScale },
                                    { frame: vanishFrames, value: hiddenScale },
                                    { frame: Math.max(vanishFrames + 1, frames - reappearFrames), value: hiddenScale },
                                    { frame: frames, value: originalScale },
                                ]);
                                scene.beginDirectAnimation(root, [travel, rotation, scaling], 0, frames, false, 1, () => {
                                    if (!root.isDisposed()) root.scaling.copyFrom(originalScale);
                                    finishMovement();
                                });
                            } else {
                                const animations = [travel, rotation];
                                if (tiltAnimation) animations.push(tiltAnimation);
                                scene.beginDirectAnimation(root, animations, 0, frames, false, 1, finishMovement);
                            }
                        }, movementStartMs);
                    }

                    const completeSequence = () => {
                        if (!isSequenceActive(currentSequence)) return;
                        clearTimers();
                        clearVisualEffects();
                        runBehaviorCleanups();
                        restoreModelBaseline(scene, actorModel);
                        restoreModelBaseline(scene, targetModel);
                        startIdle(actorModel);
                        startIdle(targetModel);
                        // End of an action sequence keeps the held Size transformation.
                        const heldScale = sizeTween.update();
                        applyActorSizeScale(heldScale);
                        applySizeCamera(Math.abs(heldScale - 1) > 0.001, heldScale);
                        const completedSize = debugRef.current.sizeManipulation;
                        completedSize.currentScale = heldScale;
                        completedSize.currentFeetY = actorBaseFeetY;
                        completedSize.resetting = false;
                        debugRef.current.activeEffectMeshCount = 0;
                        debugRef.current.phase = "complete";
                        debugRef.current.restored = true;
                    };
                    const requiredFinishAt = () => Math.max(finishAt, latestEffectEndMs);
                    const scheduleCompletion = () => {
                        schedule(() => {
                            if (!isSequenceActive(currentSequence)) return;
                            const targetAt = requiredFinishAt();
                            if (elapsed() + 10 < targetAt) { scheduleCompletion(); return; }
                            completeSequence();
                        }, Math.max(0, requiredFinishAt() - elapsed()));
                    };
                    scheduleCompletion();
                };
                const walkGroupDuration = (group: any, frameRate: number) => {
                    if (!group || !(frameRate > 0)) return 0;
                    const from = Number(group.from ?? 0), to = Number(group.to ?? 0);
                    return Math.max(0, to - from) / frameRate;
                };
                debugRef.current.readLive = () => {
                    let currentFeetY = actorBaseFeetY;
                    try {
                        actorModel.root.computeWorldMatrix?.(true);
                        actorSizeRoot.computeWorldMatrix?.(true);
                        const bounds = actorModel.root.getHierarchyBoundingVectors?.(true);
                        if (bounds?.min) currentFeetY = bounds.min.y;
                    } catch {
                        // Keep the measured baseline if bounds cannot be read.
                    }
                    const currentSizeScale = sizeTween.currentScale;
                    const sizeState = debugRef.current.sizeManipulation;
                    sizeState.currentScale = currentSizeScale;
                    sizeState.currentFeetY = currentFeetY;
                    return {
                        actorX: actorModel.root.position.x,
                        actorY: actorModel.root.position.y,
                        actorZ: actorModel.root.position.z,
                        actorScaleX: actorModel.root.scaling.x * actorSizeRoot.scaling.x,
                        actorScaleY: actorModel.root.scaling.y * actorSizeRoot.scaling.y,
                        actorScaleZ: actorModel.root.scaling.z * actorSizeRoot.scaling.z,
                        actorSizeScale: actorSizeRoot.scaling.x,
                        actorBaseFeetY,
                        actorFeetY: currentFeetY,
                        targetX: targetModel.root.position.x,
                        targetY: targetModel.root.position.y,
                        targetZ: targetModel.root.position.z,
                        targetScaleX: targetModel.root.scaling.x,
                        targetScaleY: targetModel.root.scaling.y,
                        targetScaleZ: targetModel.root.scaling.z,
                        actorRotationY: actorModel.root.rotation.y,
                        targetRotationX: targetModel.root.rotation.x,
                        targetRotationY: targetModel.root.rotation.y,
                        upperArmScaleY: debugRef.current.primaryUpperNode && !debugRef.current.primaryUpperNode.isDisposed?.() ? debugRef.current.primaryUpperNode.scaling.y : undefined,
                        activeEffectMeshCount: debugRef.current.activeEffectMeshCount,
                        sizeManipulation: {
                            ...sizeState,
                            resolvedConfig: { ...sizeState.resolvedConfig },
                        },
                    };
                };
                const replaySequence = () => {
                    if (disposed || scene.isDisposed) return;
                    // Explicit replay initialization starts again from the baseline scale.
                    sizeTween.snapTo(1);
                    applyActorSizeScale(1);
                    startSequence();
                };
                const refreshSequence = () => {
                    if (disposed || scene.isDisposed) return;
                    startSequence();
                };
                const resetPreview = () => {
                    if (disposed || scene.isDisposed) return;
                    sequence += 1;
                    clearTimers();
                    clearVisualEffects();
                    runBehaviorCleanups();
                    restoreModelBaseline(scene, actorModel);
                    restoreModelBaseline(scene, targetModel);
                    startIdle(actorModel);
                    startIdle(targetModel);
                    sizeTween.snapTo(1);
                    applyActorSizeScale(1);
                    applySizeCamera(false, 1);
                    const reset = emptySizeDebugState();
                    reset.resolvedConfig = { ...debugRef.current.sizeManipulation.resolvedConfig };
                    reset.transitionDurationMs = debugRef.current.sizeManipulation.transitionDurationMs;
                    reset.baseFeetY = actorBaseFeetY;
                    reset.currentFeetY = actorBaseFeetY;
                    reset.baseHeight = actorBaseHeight;
                    debugRef.current.sizeManipulation = reset;
                    debugRef.current.activeEffectMeshCount = 0;
                    debugRef.current.sequence = sequence;
                    debugRef.current.phase = "complete";
                    debugRef.current.restored = true;
                };
                runtimeRef.current = { replaySequence, refreshSequence, resetPreview };
                startSequence();
                engine.runRenderLoop(() => { if (scene && !scene.isDisposed) scene.render(); });
                const resize = () => engine?.resize(); window.addEventListener("resize", resize); removeResize = () => window.removeEventListener("resize", resize);
            } catch (error) {
                if (!disposed) {
                    debugRef.current.phase = "error";
                    debugRef.current.error = error instanceof Error ? error.message : "3D preview failed";
                    setMessage(error instanceof Error ? error.message : "3D preview failed");
                }
            }
        };
        void run();
        return () => {
            disposed = true; sequence += 1;
            runtimeRef.current = null;
            removeResize?.();
            clearTimers();
            clearVisualEffects();
            runBehaviorCleanups();
            debugRef.current.readLive = undefined;
            if (scene && !scene.isDisposed) scene.dispose();
            if (engine && !engine.isDisposed) engine.dispose();
        };
    }, []);
    useEffect(() => {
        const freshIdentity = identityRef.current !== sequenceIdentity;
        identityRef.current = sequenceIdentity;
        // A fresh action starts at baseline; config or mapping changes on the same
        // action transition from the currently displayed scale.
        if (freshIdentity) runtimeRef.current?.replaySequence();
        else runtimeRef.current?.refreshSequence();
    }, [previewSignature, sequenceIdentity]);
    return <div data-preview-id={resolvedPreviewId} className="overflow-hidden rounded-lg border bg-black">
        <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs text-white"><strong>3D ACTION PREVIEW</strong><span className="flex gap-1"><button type="button" onClick={() => runtimeRef.current?.replaySequence()} className="rounded border border-white/20 px-2 py-1">Replay</button><button type="button" onClick={() => runtimeRef.current?.resetPreview()} className="rounded border border-white/20 px-2 py-1">Reset</button></span></div>
        <div className="flex justify-between bg-slate-950 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider"><span className="text-sky-300">Source character</span><span className="text-rose-300">Target character</span></div>
        <canvas ref={canvas} className="block aspect-video w-full" style={{ minHeight: 240 }} />
        <p className="px-3 py-2 text-xs text-muted-foreground" role="status">{message}</p>
    </div>;
}
