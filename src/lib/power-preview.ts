import type { PowerAction, PowerVisualProfile, PowerVisualType } from "@/types";

export type PreviewPose = "idle" | "attack" | "hit" | "knockout" | "guard" | "raise" | "beam" | "aim" | "grab" | "pull" | "sweep" | "leap" | "receive";
export type PreviewMovementBehavior = "dash" | "teleport" | "jump" | "flight" | "knockback" | "pull" | "grab-throw";
export type PreviewStagePoint = { x: number; z: number };
export type PreviewArmSide = "L" | "R";
export type PreviewBoneDelta = [number, number, number];
export type PreviewForcedMovementPose = Record<string, PreviewBoneDelta>;

export type PreviewExecution = {
    behaviorId?: string;
    mechanic: string;
    motion?: string;
    bodyPart: string;
    extensionMultiplier: number;
    durationMs: number;
    recoveryMs: number;
    maxTargets: number;
};

export type PreviewMovementPlan = {
    behavior: PreviewMovementBehavior;
    mover: "actor" | "target";
    from: PreviewStagePoint;
    to: PreviewStagePoint;
    steps: number;
    durationMs: number;
};

/**
 * Choreography separates the body animation from the visual delivery type.
 * A beam is not an animation identity: its origin anchor and configured
 * body part decide whether the actor aims with the eyes or with an arm.
 */
export type PreviewChoreography = {
    pose: PreviewPose;
    aimSides: PreviewArmSide[];
    headAiming: boolean;
    contactMs: number;
    source: "explicit" | "origin" | "behavior" | "mechanic" | "default";
    bodyPart: string;
    motion: string;
    rapidStrikes: boolean;
};

export type PreviewProfileKind = "delivery" | "destination" | "origin" | "self";

export type PreviewProfileTiming = {
    profile: PowerVisualProfile;
    kind: PreviewProfileKind;
    authoredStartMs: number;
    durationMs: number;
    effectiveStartMs: number;
    arrivalMs: number | null;
};

export type PreviewReactionEvent = {
    atMs: number;
    kind: "contact" | "hit" | "landing" | "support";
    reactionPose: PreviewPose;
};

export type PreviewTimeline = {
    profileTimings: PreviewProfileTiming[];
    reactionEvents: PreviewReactionEvent[];
    /** Earliest time the actor or target may start moving; never before contact. */
    movementStartMs: number | null;
};

/** Preview stage spacing mirrors the battlefield grid scale used by the humanoid preview. */
export const PREVIEW_HEX_DISTANCE = 1.82;
/** Minimum battlefield action lock wait before a movement event is presented. */
export const PREVIEW_MOVEMENT_DELAY_MS = 1450;
/** The preview ground mesh is 9 × 5 world units centered on the origin. */
export const PREVIEW_GROUND_HALF_WIDTH = 4.5;
export const PREVIEW_GROUND_HALF_DEPTH = 2.5;
/** Fighter footprint, landing recoil and clearance used to keep movement endpoints on the stage. */
export const PREVIEW_FIGHTER_RADIUS = 0.5;
export const PREVIEW_LANDING_RECOIL = 0.25;
export const PREVIEW_LANDING_SCALE = 1.16;
export const PREVIEW_STAGE_CLEARANCE = 0.35;
export const PREVIEW_GRAB_THROW_DISTANCE = 2.4;
export const PREVIEW_KNOCKBACK_DISTANCE = 1.5;
/** Procedural forced-movement poses used when a rig has no displacement clip. */
export const PREVIEW_FORCED_MOVEMENT_POSES: Record<"pull" | "knockback" | "grab-throw", PreviewForcedMovementPose> = {
    pull: {
        chest: [0.22, 0.08, 0], spine: [0.14, 0.04, 0], head: [-0.12, 0, 0],
        "upperArm.L": [1.05, -0.1, 0.25], "lowerArm.L": [0.45, 0, 0], "hand.L": [0.08, 0, 0],
        "upperArm.R": [1.05, 0.1, -0.25], "lowerArm.R": [0.45, 0, 0], "hand.R": [0.08, 0, 0],
        "upperLeg.R": [-0.3, 0, 0], "upperLeg.L": [0.15, 0, 0],
    },
    knockback: {
        chest: [-0.32, 0, 0], spine: [-0.2, 0, 0], head: [0.18, 0, 0],
        "upperArm.R": [0.55, 0.1, -0.55], "lowerArm.R": [0.35, 0, 0], "hand.R": [0.08, 0, 0],
        "upperArm.L": [0.55, -0.1, 0.55], "lowerArm.L": [0.35, 0, 0], "hand.L": [0.08, 0, 0],
        "upperLeg.R": [0.45, 0, 0], "lowerLeg.R": [0.3, 0, 0], "upperLeg.L": [0.25, 0, 0],
    },
    "grab-throw": {
        chest: [-0.4, 0.08, 0], spine: [-0.25, 0.04, 0], head: [0.2, 0, 0],
        "upperArm.R": [0.85, 0.15, -0.45], "lowerArm.R": [0.5, 0, 0], "hand.R": [0.08, 0, 0],
        "upperArm.L": [0.85, -0.15, 0.45], "lowerArm.L": [0.5, 0, 0], "hand.L": [0.08, 0, 0],
        "upperLeg.R": [-0.35, 0, 0], "upperLeg.L": [0.35, 0, 0],
    },
};
export type PreviewStageOptions = {
    fighterRadius?: number;
    landingRecoil?: number;
    landingScale?: number;
    clearance?: number;
};
/** Safe endpoint extents that keep a fighter and its landing recoil inside the ground. */
export function getPreviewStageSafeExtents(options: PreviewStageOptions = {}) {
    const radius = Math.max(0, options.fighterRadius ?? PREVIEW_FIGHTER_RADIUS);
    const recoil = Math.max(0, options.landingRecoil ?? PREVIEW_LANDING_RECOIL);
    const scale = Math.max(1, options.landingScale ?? PREVIEW_LANDING_SCALE);
    const clearance = Math.max(0, options.clearance ?? PREVIEW_STAGE_CLEARANCE);
    return {
        halfWidth: Math.max(0, PREVIEW_GROUND_HALF_WIDTH - (radius * scale + recoil + clearance)),
        halfDepth: Math.max(0, PREVIEW_GROUND_HALF_DEPTH - (radius + recoil + clearance)),
    };
}
/** Farthest occupied stage coordinate after the landing reaction recoil and scale. */
export function getPreviewStageLandingExtent(point: PreviewStagePoint, options: PreviewStageOptions = {}) {
    const radius = Math.max(0, options.fighterRadius ?? PREVIEW_FIGHTER_RADIUS);
    const recoil = Math.max(0, options.landingRecoil ?? PREVIEW_LANDING_RECOIL);
    const scale = Math.max(1, options.landingScale ?? PREVIEW_LANDING_SCALE);
    return {
        x: Math.abs(point.x) + radius * scale + recoil,
        z: Math.abs(point.z) + radius + recoil,
    };
}
/** Contact frame (in milliseconds at 30 fps) for each rig pose. */
export const PREVIEW_POSE_CONTACT_MS: Record<PreviewPose, number> = {
    idle: 0,
    attack: 500,   // frame 15
    aim: 400,      // frame 12
    beam: 333,     // frame 10
    raise: 1000,   // frame 30
    guard: 0,
    grab: 400,     // frame 12
    pull: 400,     // frame 12
    sweep: 400,    // frame 12
    leap: 400,     // frame 12
    hit: 333,      // frame 10
    knockout: 467, // frame 14
    receive: 333,  // frame 10
};
export const PREVIEW_POSE_END_FRAMES: Record<PreviewPose, number> = {
    idle: 0,
    attack: 34,
    guard: 18,
    raise: 42,
    knockout: 54,
    beam: 36,
    // Aim and reach poses hold through a full default beam/projectile before relaxing.
    aim: 42,
    grab: 40,
    pull: 40,
    sweep: 38,
    leap: 38,
    hit: 36,
    receive: 30,
};
/** H3D alternating ten-punch flurry: each punch peaks at frames 1, 4, ... 28. */
export const PREVIEW_RAPID_HIT_FRAMES = [1, 4, 7, 10, 13, 16, 19, 22, 25, 28];
export const PREVIEW_RAPID_HIT_TIMES_MS = PREVIEW_RAPID_HIT_FRAMES.map(frame => frame * 1000 / 30);

const PREVIEW_EFFECT_FPS = 30;
export type PreviewEffectKeyframe = { frame: number; value: number };
export type PreviewEffectScaleKey = { frame: number; factor: number };
export type PreviewEffectMeshTiming = {
    index: number;
    /** Stagger offset relative to the effect's own start frame. */
    startFrame: number;
    endFrame: number;
    fadeInEndFrame: number;
    fadeOutStartFrame: number;
    scaleKeys: PreviewEffectScaleKey[];
    visibilityKeys: PreviewEffectKeyframe[];
    rotationKeys: PreviewEffectKeyframe[];
};
export type PreviewEffectTiming = {
    durationMs: number;
    durationFrames: number;
    /** Visible lifetime after the effect starts; disposal waits for this long. */
    lifetimeMs: number;
    animationStartFrame: number;
    animationEndFrame: number;
    meshes: PreviewEffectMeshTiming[];
};

export function getPreviewEffectFrameCount(durationMs: number) {
    return Math.max(3, Math.round(Math.max(80, durationMs) * PREVIEW_EFFECT_FPS / 1000));
}
export function getPreviewEffectLifetimeMs(durationMs: number) {
    return getPreviewEffectFrameCount(durationMs) * 1000 / PREVIEW_EFFECT_FPS;
}
function pushEffectKey(keys: PreviewEffectKeyframe[], frame: number, value: number, endFrame: number) {
    const clamped = Math.max(0, Math.min(endFrame, Math.round(frame)));
    const last = keys[keys.length - 1];
    if (last && clamped <= last.frame) {
        if (clamped === last.frame) last.value = value;
        return;
    }
    keys.push({ frame: clamped, value });
}

/**
 * Build effect-relative keyframes. Frame 0 is always the moment the effect's
 * scheduled start fires; scheduled start delays must not be added again inside
 * the keyframes. Fade-in, pulse, stagger, travel and fade-out all complete by
 * durationFrames, and the returned lifetime covers the complete animation.
 */
export function resolvePreviewEffectTiming(args: {
    type: PowerVisualType;
    cue?: string;
    durationMs: number;
    meshCount: number;
}): PreviewEffectTiming {
    const durationMs = Math.max(80, args.durationMs);
    const durationFrames = getPreviewEffectFrameCount(durationMs);
    const lifetimeMs = durationFrames * 1000 / PREVIEW_EFFECT_FPS;
    const cue = args.cue ?? "pulse";
    const meshCount = Math.max(1, Math.round(args.meshCount));
    const endScale = cue === "pulse" ? 1.12 : cue === "rise" ? 1.65 : 1.5;
    const staticScale = ["fade", "travel", "orbit", "flicker"].includes(cue);
    const fadeOutFrames = Math.min(Math.max(1, durationFrames - 2), Math.max(1, Math.round(durationFrames * 0.2)));
    const fadeOutStartFrame = Math.max(0, durationFrames - fadeOutFrames);
    const fadeInFrames = Math.max(1, Math.min(2, Math.max(1, fadeOutStartFrame)));
    const staggerWindow = Math.max(0, fadeOutStartFrame - fadeInFrames);
    const meshes: PreviewEffectMeshTiming[] = [];
    for (let index = 0; index < meshCount; index += 1) {
        const startFrame = args.type === "chains" && meshCount > 1
            ? Math.round((index / meshCount) * staggerWindow)
            : 0;
        const fadeInEndFrame = Math.min(fadeOutStartFrame, startFrame + fadeInFrames);
        const visibilityKeys: PreviewEffectKeyframe[] = [];
        if (cue === "flicker") {
            pushEffectKey(visibilityKeys, 0, 0, durationFrames);
            pushEffectKey(visibilityKeys, startFrame, 0, durationFrames);
            pushEffectKey(visibilityKeys, startFrame + 2, 1, durationFrames);
            pushEffectKey(visibilityKeys, startFrame + 5, 0.18, durationFrames);
            pushEffectKey(visibilityKeys, startFrame + 8, 1, durationFrames);
            pushEffectKey(visibilityKeys, startFrame + 11, 0.25, durationFrames);
            pushEffectKey(visibilityKeys, durationFrames, 0, durationFrames);
        } else {
            pushEffectKey(visibilityKeys, 0, 0, durationFrames);
            pushEffectKey(visibilityKeys, startFrame, 0, durationFrames);
            pushEffectKey(visibilityKeys, fadeInEndFrame, 1, durationFrames);
            pushEffectKey(visibilityKeys, fadeOutStartFrame, 1, durationFrames);
            pushEffectKey(visibilityKeys, durationFrames, 0, durationFrames);
        }
        const scaleKeys: PreviewEffectScaleKey[] = staticScale
            ? [{ frame: 0, factor: 1 }, { frame: durationFrames, factor: 1 }]
            : [
                { frame: 0, factor: 0.55 },
                { frame: Math.max(1, Math.min(durationFrames, Math.round(durationFrames * 0.72))), factor: endScale },
                { frame: durationFrames, factor: endScale * 1.08 },
            ];
        const rotationKeys: PreviewEffectKeyframe[] = cue === "orbit"
            ? [
                { frame: 0, value: 0 },
                { frame: startFrame, value: 0 },
                { frame: durationFrames, value: Math.PI * 2 },
            ]
            : [];
        meshes.push({ index, startFrame, endFrame: durationFrames, fadeInEndFrame, fadeOutStartFrame, scaleKeys, visibilityKeys, rotationKeys });
    }
    return {
        durationMs,
        durationFrames,
        lifetimeMs,
        animationStartFrame: 0,
        animationEndFrame: durationFrames,
        meshes,
    };
}

const DEFAULT_VISUAL_COLOR: Record<PowerVisualType, [string, string]> = {
    beam: ["#ff5533", "#fff0aa"],
    projectile: ["#ff7138", "#ffd166"],
    "force-field": ["#49bfff", "#d7f6ff"],
    construct: ["#62d6b5", "#d3fff2"],
    chains: ["#b58cff", "#f0d9ff"],
    aura: ["#69c9ff", "#d6f5ff"],
    shockwave: ["#ffbf5f", "#fff0c4"],
    impact: ["#ffbf5f", "#fff0c4"],
};

/** Mirrors the battlefield behavior-to-visual fallback table in H3D powersEngine.ts. */
export const PREVIEW_BEHAVIOR_VISUALS: Record<string, PowerVisualType[]> = {
    "direct-attack": ["impact"],
    projectile: ["projectile", "impact"],
    "area-explosion": ["shockwave", "impact"],
    dash: ["aura"],
    jump: ["aura", "impact"],
    flight: ["aura"],
    "grab-throw": ["chains", "impact"],
    "defensive-shield": ["force-field"],
    "damage-over-time": ["aura"],
    "battlefield-barrier": ["construct"],
    healing: ["aura"],
    restraint: ["chains"],
    beam: ["beam", "impact"],
    "cone-attack": ["beam", "impact"],
    "chain-attack": ["chains", "impact"],
    "multi-hit": ["impact"],
    teleport: ["shockwave"],
    knockback: ["shockwave", "impact"],
    pull: ["chains", "impact"],
    counter: ["impact"],
    "damage-reflection": ["force-field", "beam"],
    "life-drain": ["beam", "aura"],
    "ally-buff": ["aura"],
    "enemy-debuff": ["impact", "aura"],
    stealth: ["aura"],
    cleanse: ["shockwave", "aura"],
    revive: ["aura"],
    summon: ["construct", "shockwave"],
    "trap-zone": ["construct"],
    aura: ["aura"],
    transformation: ["aura", "shockwave"],
    scan: ["beam", "shockwave"],
};

const SUPPORT_BEHAVIORS = new Set(["healing", "ally-buff", "cleanse", "revive", "defensive-shield", "aura"]);
const GUARD_BEHAVIORS = new Set(["defensive-shield", "counter", "damage-reflection", "stealth"]);
const RAISE_BEHAVIORS = new Set(["healing", "ally-buff", "cleanse", "revive", "summon", "battlefield-barrier", "trap-zone", "transformation", "aura"]);
const AIM_BEHAVIORS = new Set(["cone-attack", "chain-attack", "pull", "grab-throw", "knockback", "restraint", "enemy-debuff", "life-drain", "scan", "damage-over-time"]);
const MELEE_BEHAVIORS = new Set(["direct-attack", "multi-hit", "area-explosion"]);
const MOVEMENT_BEHAVIORS = new Set(["dash", "teleport", "jump", "flight"]);

const clamp = (value: unknown, fallback: number, min: number, max: number) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

/** Mirrors normalizePowerVisualProfile in the battlefield renderer. */
export function normalizePreviewProfile(profile: PowerVisualProfile, index = 0): PowerVisualProfile {
    const [defaultPrimary, defaultSecondary] = DEFAULT_VISUAL_COLOR[profile.type] ?? ["#69c9ff", "#d6f5ff"];
    const color = (value: string | undefined, fallback: string) => /^#[\da-f]{6}$/i.test(value ?? "") ? value! : fallback;
    const durationMs = clamp(profile.durationMs, 600, 80, 10000);
    const startMs = clamp(profile.timing?.startMs, 0, 0, 10000);
    return {
        ...profile,
        id: profile.id?.trim() || `visual-${index}`,
        name: profile.name?.trim() || `${profile.type} effect`,
        primaryColor: color(profile.primaryColor, defaultPrimary),
        secondaryColor: color(profile.secondaryColor, defaultSecondary),
        intensity: clamp(profile.intensity, 60, 0, 100),
        durationMs,
        dimensions: profile.dimensions ? {
            width: clamp(profile.dimensions.width, 1, 0.05, 20),
            height: clamp(profile.dimensions.height, 1, 0.05, 20),
            depth: clamp(profile.dimensions.depth, 1, 0.05, 20),
            radius: clamp(profile.dimensions.radius, 0.65, 0.05, 20),
        } : undefined,
        timing: profile.timing ? {
            startMs,
            endMs: clamp(profile.timing.endMs, startMs + durationMs, 80, 20000),
        } : undefined,
    };
}

function previewProfileStartMs(profile: PowerVisualProfile) {
    const start = Number(profile.timing?.startMs ?? 0);
    return Number.isFinite(start) ? Math.max(0, Math.min(10000, start)) : 0;
}
/** Effective preview duration shared by the timeline and the profile editor. */
export function getPreviewProfileDurationMs(profile: PowerVisualProfile): number {
    const startMs = previewProfileStartMs(profile);
    const rawDuration = Number(profile.durationMs ?? 600);
    const durationMs = Number.isFinite(rawDuration) ? rawDuration : 600;
    const rawEnd = profile.timing?.endMs;
    const endMs = Number.isFinite(Number(rawEnd)) && rawEnd != null ? Number(rawEnd) : startMs + durationMs;
    return Math.max(80, Math.min(durationMs, endMs - startMs));
}
/** Update Duration and move End timing with it so both fields stay in sync. */
export function withPreviewProfileDuration(profile: PowerVisualProfile, durationMs: number): PowerVisualProfile {
    const rawDuration = Number(durationMs);
    const duration = Math.max(80, Math.min(10000, Number.isFinite(rawDuration) ? Math.round(rawDuration) : profile.durationMs ?? 600));
    const startMs = previewProfileStartMs(profile);
    return { ...profile, durationMs: duration, timing: { startMs, endMs: startMs + duration } };
}
/** Update End timing; Duration follows as the single effective duration value. */
export function withPreviewProfileEndMs(profile: PowerVisualProfile, endMs: number): PowerVisualProfile {
    const startMs = previewProfileStartMs(profile);
    const rawEnd = Number(endMs);
    const maxEnd = Math.min(20000, startMs + 10000);
    const fallback = startMs + (Number(profile.durationMs ?? 600) || 600);
    const end = Math.max(startMs + 80, Math.min(maxEnd, Number.isFinite(rawEnd) ? Math.round(rawEnd) : fallback));
    return { ...profile, durationMs: end - startMs, timing: { startMs, endMs: end } };
}
/** Keep the effective duration when Start timing moves by shifting End timing with it. */
export function withPreviewProfileStartMs(profile: PowerVisualProfile, startMs: number): PowerVisualProfile {
    const rawStart = Number(startMs);
    const start = Math.max(0, Math.min(10000, Number.isFinite(rawStart) ? Math.round(rawStart) : 0));
    const duration = getPreviewProfileDurationMs(profile);
    return { ...profile, durationMs: duration, timing: { startMs: start, endMs: start + duration } };
}

export function bodyPartArmSides(bodyPart?: string): PreviewArmSide[] {
    switch (bodyPart) {
        case "left-arm": return ["L"];
        case "right-arm": return ["R"];
        case "both-arms": return ["L", "R"];
        case "whole-body": return ["L", "R"];
        default: return [];
    }
}

export function bodyPartLegSides(bodyPart?: string): PreviewArmSide[] {
    switch (bodyPart) {
        case "left-leg": return ["L"];
        case "right-leg": return ["R"];
        case "both-legs": return ["L", "R"];
        case "whole-body": return ["L", "R"];
        default: return [];
    }
}

export function isArmBodyPart(bodyPart?: string) {
    return bodyPart === "left-arm" || bodyPart === "right-arm" || bodyPart === "both-arms";
}

export function bodyPartIncludesTorso(bodyPart?: string) {
    return bodyPart === "torso" || bodyPart === "whole-body";
}

export type PreviewResolvedAnchor = "left-hand" | "right-hand" | "both-hands" | "left-foot" | "right-foot" | "both-feet" | "torso" | "eyes" | "head" | "actor" | "target" | "impact" | "midpoint";

export function bodyPartOriginAnchor(bodyPart?: string): "left-hand" | "right-hand" | "actor" {
    if (bodyPart === "left-arm") return "left-hand";
    if (bodyPart === "right-arm" || bodyPart === "both-arms") return "right-hand";
    return "actor";
}

/** Preview anchor point that matches each supported Body part. */
export function bodyPartPreviewAnchor(bodyPart?: string): PreviewResolvedAnchor {
    switch (bodyPart) {
        case "left-arm": return "left-hand";
        case "right-arm": return "right-hand";
        case "both-arms": return "both-hands";
        case "left-leg": return "left-foot";
        case "right-leg": return "right-foot";
        case "both-legs": return "both-feet";
        case "torso": return "torso";
        case "whole-body": return "torso";
        default: return "torso";
    }
}

/**
 * Resolve the origin point of a delivery profile in the preview.
 * Explicit eye/head anchors always keep an eye beam. For beams with a
 * configured Body part, the Body part is authoritative over the profile's
 * hand anchor so the selected part always controls the beam origin.
 */
export function resolvePreviewOriginAnchor(profile: PowerVisualProfile, action?: PowerAction | null): PreviewResolvedAnchor {
    const configured = profile.origin?.anchor;
    if (profile.type === "beam") {
        if (isEyeAnchor(configured)) return configured as PreviewResolvedAnchor;
        const bodyPart = action?.execution?.bodyPart;
        if (bodyPart) return bodyPartPreviewAnchor(bodyPart);
    }
    return (configured ?? "right-hand") as PreviewResolvedAnchor;
}

/** Motion-specific aim values shared by the renderer and regression tests. */
export type PreviewMotionPoseTuning = {
    chest: PreviewBoneDelta;
    spine: PreviewBoneDelta;
    head?: PreviewBoneDelta;
    arm: { shoulder: PreviewBoneDelta; upperArm: PreviewBoneDelta; lowerArm: PreviewBoneDelta; hand: PreviewBoneDelta } | null;
    legs: { upperX: number; lowerX: number; upperZ: number; upperY: number } | null;
};

export function getPreviewAimPoseTuning(bodyPart: string, motion: string): PreviewMotionPoseTuning {
    const armBody = isArmBodyPart(bodyPart) || bodyPart === "whole-body";
    const legsSelected = bodyPartLegSides(bodyPart).length > 0;
    const extend = motion === "extend";
    const whip = motion === "whip";
    const arm = armBody ? {
        shoulder: extend ? [0.24, 0, -0.10] as PreviewBoneDelta : whip ? [0.16, 0, -0.12] as PreviewBoneDelta : [0.18, 0, -0.08] as PreviewBoneDelta,
        upperArm: extend ? [1.34, 0.02, -0.05] as PreviewBoneDelta : whip ? [1.12, 0.04, -0.12] as PreviewBoneDelta : [1.18, 0.02, -0.03] as PreviewBoneDelta,
        lowerArm: extend ? [0.02, 0, 0] as PreviewBoneDelta : whip ? [0.14, 0, 0] as PreviewBoneDelta : [0.06, 0, 0] as PreviewBoneDelta,
        hand: extend ? [0.08, 0, 0] as PreviewBoneDelta : whip ? [0.02, 0, 0] as PreviewBoneDelta : [0.04, 0, 0] as PreviewBoneDelta,
    } : null;
    const legs = legsSelected ? (
        extend ? { upperX: 0.78, lowerX: 0.5, upperZ: 0.06, upperY: 0 }
            : whip ? { upperX: 0.48, lowerX: 0.3, upperZ: 0.14, upperY: 0.1 }
                : { upperX: 0.55, lowerX: 0.35, upperZ: 0, upperY: 0 }
    ) : null;
    if (bodyPart === "torso") {
        return {
            chest: extend ? [0.3, 0.04, 0] : whip ? [0.06, 0.44, 0] : [0.12, 0.08, 0],
            spine: extend ? [0.2, 0.02, 0] : whip ? [0.03, 0.26, 0] : [0.07, 0.04, 0],
            head: extend ? [-0.12, 0, 0] : whip ? [0, -0.12, 0] : [-0.06, 0, 0],
            arm: null,
            legs: null,
        };
    }
    if (!armBody) {
        return {
            chest: extend ? [0.10, 0.14, 0] : whip ? [0.04, 0.24, 0] : [0.02, 0.12, 0],
            spine: extend ? [0.06, 0.08, 0] : whip ? [0.02, 0.14, 0] : [0.015, 0.05, 0],
            arm: null,
            legs,
        };
    }
    return {
        chest: extend ? [0.10, 0.14, 0] : whip ? [0.04, 0.24, 0] : [0.02, 0.12, 0],
        spine: extend ? [0.06, 0.08, 0] : whip ? [0.02, 0.14, 0] : [0.015, 0.05, 0],
        arm,
        legs,
    };
}

export function getPreviewGuardPoseTuning(bodyPart: string): PreviewMotionPoseTuning {
    if (bodyPart === "torso") {
        return {
            chest: [-0.3, 0.04, 0], spine: [-0.18, 0.02, 0], head: [0.1, 0, 0],
            arm: null, legs: null,
        };
    }
    const armBody = isArmBodyPart(bodyPart) || bodyPart === "whole-body";
    const legsSelected = bodyPartLegSides(bodyPart).length > 0;
    if (!armBody) {
        return {
            chest: [-0.1, 0, 0], spine: [-0.06, 0, 0], head: [0.03, 0, 0],
            arm: null,
            legs: legsSelected ? { upperX: 0.45, lowerX: 0.6, upperZ: 0.12, upperY: 0 } : null,
        };
    }
    return {
        chest: [-0.04, 0, 0], spine: [-0.025, 0, 0],
        arm: {
            shoulder: [0.08, 0.02, 0], upperArm: [0.24, 0.22, 0],
            lowerArm: [1.48, 0, 0], hand: [0.16, 0, 0],
        },
        legs: legsSelected ? { upperX: 0.35, lowerX: 0.25, upperZ: 0, upperY: 0 } : null,
    };
}

/** Default motion when the editor has not explicitly selected one. */
export function resolvePreviewMotion(mechanic: string, motion: string | undefined, behaviorId?: string): string {
    if (motion) return motion;
    switch (behaviorId) {
        case "grab-throw": return "grab";
        case "pull": return "pull";
        case "knockback": return "sweep";
        case "dash": case "teleport": case "jump": case "flight": return "leap";
        case "projectile": case "beam": case "cone-attack": case "chain-attack":
        case "area-explosion": case "damage-over-time": case "life-drain": case "enemy-debuff": case "scan":
            return "project";
        case "defensive-shield": case "counter": case "damage-reflection": case "stealth":
        case "healing": case "ally-buff": case "cleanse": case "revive": case "aura":
            return "guard";
        default: break;
    }
    switch (mechanic) {
        case "energy-projection": return "project";
        case "restraint": return "grab";
        case "elasticity": return "extend";
        case "force-field": case "healing": return "guard";
        case "teleport": case "flight": return "leap";
        default: return "strike";
    }
}

/** Map a mechanic + explicit motion to the actor's cast pose. */
export function resolvePreviewMotionPose(mechanic: string, motion: string, behaviorId?: string): PreviewPose {
    if (mechanic === "elasticity") return "attack";
    if (mechanic === "force-field") return "guard";
    if (mechanic === "healing") return "raise";
    if (mechanic === "teleport" || mechanic === "flight") return "idle";
    if (mechanic === "energy-projection") {
        if ((behaviorId === "beam" || behaviorId === "cone-attack" || behaviorId === "chain-attack")
            && (motion === "project" || motion === "extend" || motion === "whip")) return "aim";
        if (behaviorId === "projectile" && (motion === "project" || motion === "extend")) return "attack";
    }
    switch (motion) {
        case "guard": return "guard";
        case "grab": return "grab";
        case "pull": return "pull";
        case "sweep": case "whip": return "sweep";
        case "leap": return "leap";
        case "project": case "extend": return "aim";
        case "strike": default: return "attack";
    }
}

function isEyeAnchor(anchor?: string) {
    return anchor === "eyes" || anchor === "head";
}

export function isHandAnchor(anchor?: string): anchor is "left-hand" | "right-hand" {
    return anchor === "left-hand" || anchor === "right-hand";
}

/**
 * Resolve the previewed visual sequence with the same precedence as the
 * battlefield: assigned library profiles, inline action profiles, and finally
 * the behavior's reusable default visual recipe.
 */
export function resolvePreviewVisualProfiles(
    profiles: PowerVisualProfile[] | undefined,
    action?: PowerAction | null,
    powerName?: string,
): PowerVisualProfile[] {
    const requested = (profiles ?? []).filter(Boolean);
    if (requested.length > 0) return requested.map((profile, index) => normalizePreviewProfile(profile, index));

    const inline = Array.isArray(action?.visualProfiles) ? action.visualProfiles : [];
    if (inline.length > 0) return inline.map((profile, index) => normalizePreviewProfile(profile, index));

    const behavior = action?.execution?.behaviorId;
    if (!behavior || !Object.prototype.hasOwnProperty.call(PREVIEW_BEHAVIOR_VISUALS, behavior)) return [];
    const actionName = action?.name ?? powerName ?? "Power";
    const eyeProjection = /vision|eye/i.test(actionName);
    const configuredBodyPart = action?.execution?.bodyPart;
    const bodyAnchor = bodyPartOriginAnchor(configuredBodyPart);
    const beamAnchor = configuredBodyPart ? bodyPartPreviewAnchor(configuredBodyPart) : bodyAnchor;
    return PREVIEW_BEHAVIOR_VISUALS[behavior].map((type, index) => {
        const [primaryColor, secondaryColor] = DEFAULT_VISUAL_COLOR[type];
        // Preview-only anchors such as both-hands and feet are resolved by the
        // preview runtime, not saved back through the profile API.
        const originAnchor = (type === "beam"
            ? eyeProjection ? "eyes" : beamAnchor
            : type === "projectile" || type === "chains" ? bodyAnchor : "right-hand") as NonNullable<PowerVisualProfile["origin"]>["anchor"];
        return normalizePreviewProfile({
            id: `behavior-${behavior}-${index}`,
            name: `${actionName} ${type}`,
            type,
            primaryColor,
            secondaryColor,
            intensity: 62,
            durationMs: type === "beam" || type === "projectile" ? 700 : type === "chains" && behavior === "chain-attack" ? 600 : 520,
            animationCue: type === "beam" || type === "projectile" || type === "chains" ? "travel" : "expand",
            origin: { anchor: originAnchor },
            destination: { anchor: "impact" },
        }, index);
    });
}

/** Mirrors resolvePowerExecutionPlan clamps for the fields that affect presentation. */
export function getPreviewExecution(action?: PowerAction | null): PreviewExecution {
    const execution = action?.execution;
    return {
        behaviorId: execution?.behaviorId,
        mechanic: execution?.mechanic ?? "generic",
        motion: execution?.motion,
        bodyPart: execution?.bodyPart ?? "right-arm",
        extensionMultiplier: clamp(execution?.extensionMultiplier, 1.65, 1, 3),
        durationMs: clamp(execution?.durationMs, 520, 100, 5000),
        recoveryMs: clamp(execution?.recoveryMs, 420, 100, 5000),
        maxTargets: clamp(execution?.maxTargets, 1, 1, 12),
    };
}

/** Mirrors getElasticityTiming in GameCanvas.tsx. */
export function getElasticityTiming(durationMs: number, recoveryMs: number) {
    const extensionFrames = Math.max(6, Math.round(durationMs * 30 / 1000));
    const recoveryFrames = Math.max(6, Math.round(recoveryMs * 30 / 1000));
    const windupFrames = Math.max(4, Math.round(extensionFrames * 0.35));
    const holdFrames = Math.max(2, Math.round(extensionFrames * 0.18));
    const returnFrames = Math.max(4, Math.round(extensionFrames * 0.35));
    const impactFrames = windupFrames + extensionFrames;
    return {
        windupFrames,
        extensionFrames,
        holdFrames,
        recoveryFrames,
        returnFrames,
        impactFrames,
        totalFrames: impactFrames + holdFrames + recoveryFrames + returnFrames,
    };
}

/** Mirrors getElasticityBodyPartConfig in GameCanvas.tsx. */
export function getElasticityBodyPartConfig(bodyPart: string): { armSides: Array<"L" | "R">; fallbackNames: string[] } {
    switch (bodyPart) {
        case "left-arm": return { armSides: ["L"], fallbackNames: [] };
        case "right-arm": return { armSides: ["R"], fallbackNames: [] };
        case "both-arms": return { armSides: ["L", "R"], fallbackNames: [] };
        case "left-leg": return { armSides: [], fallbackNames: ["upperLeg.L", "lowerLeg.L"] };
        case "right-leg": return { armSides: [], fallbackNames: ["upperLeg.R", "lowerLeg.R"] };
        case "both-legs": return { armSides: [], fallbackNames: ["upperLeg.L", "lowerLeg.L", "upperLeg.R", "lowerLeg.R"] };
        case "torso": return { armSides: [], fallbackNames: ["spine", "chest"] };
        case "whole-body": return { armSides: ["L", "R"], fallbackNames: ["spine", "chest", "upperLeg.L", "lowerLeg.L", "upperLeg.R", "lowerLeg.R"] };
        default: return { armSides: [], fallbackNames: ["upperArm.L", "lowerArm.L", "upperArm.R", "lowerArm.R", "upperLeg.L", "lowerLeg.L", "upperLeg.R", "lowerLeg.R", "spine", "chest"] };
    }
}

export function getElasticityArmNodes<T>(nodes: Map<string, T>, side: "L" | "R") {
    const upperArm = nodes.get("upperArm." + side);
    const lowerArm = nodes.get("lowerArm." + side);
    const hand = nodes.get("hand." + side);
    return upperArm && lowerArm && hand ? { upperArm, lowerArm, hand } : null;
}

/**
 * Resolve actor choreography in this order:
 * 1. explicit character cast cue;
 * 2. self-target presets (guard, raise, movement idle);
 * 3. fixed mechanic poses (healing, force-field, elasticity, teleport/flight);
 * 4. eye/head-origin beams (head beam pose regardless of motion);
 * 5. energy-projection delivery poses (projectile, cone, chain, arm beam);
 * 6. behavior guard/raise defaults for the generic mechanic;
 * 7. rapid strikes for multi-hit strength actions;
 * 8. explicit motion mapped to a pose.
 * Explicit profile hand origins override the body-part preset for arm poses.
 * Generated fallback profiles do not override a configured body part.
 */
export function getPreviewChoreography(
    action?: PowerAction | null,
    profiles: PowerVisualProfile[] = [],
    options: { explicitProfiles?: boolean } = {},
): PreviewChoreography {
    const execution = getPreviewExecution(action);
    const selfTarget = isSelfTargetAction(action);
    const behavior = execution.behaviorId;
    const bodyPart = execution.bodyPart;
    const bodySides = bodyPartArmSides(bodyPart);
    const beams = profiles.filter(profile => profile.type === "beam");
    const configuredBodyPart = action?.execution?.bodyPart;
    const eyeBeam = beams.some(profile => isEyeAnchor(resolvePreviewOriginAnchor(profile, action)));
    const beamUsesBodyPart = beams.length > 0 && Boolean(configuredBodyPart) && !eyeBeam;
    const deliveryProfiles = profiles.filter(profile => ["beam", "projectile", "chains"].includes(profile.type));
    const handAnchors = deliveryProfiles
        .filter(profile => !(profile.type === "beam" && beamUsesBodyPart))
        .map(profile => profile.type === "beam" ? resolvePreviewOriginAnchor(profile, action) : profile.origin?.anchor)
        .filter(isHandAnchor);
    // A configured Body part is authoritative for arm beams. Otherwise an
    // explicit profile origin overrides the body-part preset for arm poses.
    // Generated fallback profiles must not override an explicit choice.
    const originSides: PreviewArmSide[] = options.explicitProfiles === false ? [] : handAnchors
        .map(anchor => anchor === "left-hand" ? "L" : "R")
        .filter((side, index, all) => all.indexOf(side) === index);
    const armBody = isArmBodyPart(bodyPart) || bodyPart === "whole-body";
    const preferredSides: PreviewArmSide[] = armBody
        ? originSides.length > 0 ? originSides : bodySides.length > 0 ? bodySides : ["R"]
        : [];
    const motion = resolvePreviewMotion(execution.mechanic, execution.motion, behavior);
    const armPoses = new Set<PreviewPose>(["aim", "attack", "grab", "pull", "sweep", "leap", "guard", "raise", "receive", "hit"]);
    const resolveSides = (pose: PreviewPose, sides: PreviewArmSide[]) => {
        if (!armPoses.has(pose)) return [];
        return sides.length > 0 ? sides : preferredSides;
    };
    const explicit = (pose: PreviewPose, aimSides: PreviewArmSide[] = [], headAiming = false): PreviewChoreography => ({
        pose, aimSides: resolveSides(pose, aimSides), headAiming,
        contactMs: PREVIEW_POSE_CONTACT_MS[pose], source: "explicit", bodyPart, motion, rapidStrikes: false,
    });
    const fromDefault = (pose: PreviewPose, aimSides: PreviewArmSide[] = [], headAiming = false, source: PreviewChoreography["source"] = "behavior"): PreviewChoreography => ({
        pose, aimSides: resolveSides(pose, aimSides), headAiming,
        contactMs: PREVIEW_POSE_CONTACT_MS[pose], source, bodyPart, motion, rapidStrikes: false,
    });
    const cue = action?.characterAnimation?.cast?.trim().toLowerCase() ?? "";

    // 1. Explicit character cast cue.
    if (cue) {
        if (/beam|vision|eye|lazer|laser/.test(cue)) {
            return explicit(eyeBeam ? "beam" : "aim", preferredSides, eyeBeam);
        }
        if (/aim|point|palm|hand|finger/.test(cue)) return explicit("aim", preferredSides, false);
        if (/raise|overhead|weapon|summon/.test(cue)) return explicit("raise", preferredSides);
        if (/guard|block|brace|shield/.test(cue)) return explicit("guard", preferredSides);
        if (/heal|bless|support/.test(cue)) return explicit("raise", preferredSides);
        if (/strike|punch|attack|throw|project|launch/.test(cue)) return explicit("attack", preferredSides);
    }

    if (selfTarget) {
        if (GUARD_BEHAVIORS.has(behavior ?? "") || execution.mechanic === "force-field"
            || action?.statusEffects?.some(effect => effect.type === "shield")) {
            return fromDefault("guard", preferredSides);
        }
        if (RAISE_BEHAVIORS.has(behavior ?? "") || execution.mechanic === "healing"
            || action?.statusEffects?.some(effect => ["heal", "regen", "shield", "damage_reduction", "strength_up", "speed_up", "focus", "invisibility", "invulnerable"].includes(effect.type))) {
            return fromDefault("raise", preferredSides);
        }
        if (MOVEMENT_BEHAVIORS.has(behavior ?? "") || execution.mechanic === "teleport" || execution.mechanic === "flight") {
            return fromDefault("idle");
        }
        return fromDefault("idle", [], false, "default");
    }

    // 2. Explicit execution mechanic takes precedence over behavior defaults.
    if (execution.mechanic === "healing") return fromDefault("raise", preferredSides, false, "mechanic");
    if (execution.mechanic === "force-field") return fromDefault("guard", preferredSides, false, "mechanic");
    if (execution.mechanic === "elasticity") return fromDefault("attack", preferredSides, false, "mechanic");
    if (execution.mechanic === "teleport" || execution.mechanic === "flight") {
        return fromDefault("idle", [], false, "mechanic");
    }

    // Resolved eye/head origin keeps the beam pose regardless of mechanic
    // (apart from the fixed mechanics above). Arm-origin beams use the normal
    // energy-projection motion mapping below.
    if (eyeBeam) return fromDefault("beam", [], true, "origin");
    if (execution.mechanic === "energy-projection" && (behavior === "beam" || behavior === "cone-attack" || behavior === "chain-attack")
        && (motion === "project" || motion === "extend" || motion === "whip")) {
        return fromDefault("aim", preferredSides, false, "origin");
    }
    if (execution.mechanic === "energy-projection" && behavior === "projectile" && motion === "project") {
        return fromDefault("attack", preferredSides, false, "behavior");
    }

    // Support/guard presets keep their default pose when the mechanic is still
    // generic; changing Motion is still able to select another pose.
    if (execution.mechanic === "generic" && RAISE_BEHAVIORS.has(behavior ?? "") && motion === "guard") {
        return fromDefault("raise", preferredSides, false, "behavior");
    }
    if (execution.mechanic === "generic" && GUARD_BEHAVIORS.has(behavior ?? "") && motion === "guard") {
        return fromDefault("guard", preferredSides, false, "behavior");
    }

    const rapidStrikes = behavior === "multi-hit"
        && (execution.mechanic === "strength" || execution.mechanic === "generic")
        && motion === "strike"
        && !selfTarget;
    if (rapidStrikes) {
        return {
            pose: "attack", aimSides: preferredSides, headAiming: false,
            contactMs: PREVIEW_RAPID_HIT_TIMES_MS[0], source: "behavior",
            bodyPart, motion, rapidStrikes: true,
        };
    }

    const pose = resolvePreviewMotionPose(execution.mechanic, motion, behavior);
    const source: PreviewChoreography["source"] = behavior && pose !== "attack" ? "behavior" : execution.mechanic !== "generic" ? "mechanic" : behavior ? "behavior" : "default";
    const choreography = fromDefault(pose, preferredSides, false, source);
    choreography.motion = motion;
    return choreography;
}

/** Editor flags and message that match the resolved preview choreography. */
export function getPreviewExecutionHints(action: PowerAction | null | undefined, libraryProfiles: PowerVisualProfile[] = []) {
    const execution = getPreviewExecution(action);
    const mechanic = execution.mechanic;
    const behavior = execution.behaviorId;
    const castCue = action?.characterAnimation?.cast?.trim() ?? "";
    const movementDriven = ["dash", "teleport", "jump", "flight"].includes(behavior ?? "")
        || mechanic === "teleport" || mechanic === "flight";
    const fixedMechanicPose = mechanic === "elasticity" || mechanic === "force-field" || mechanic === "healing";
    const assignedProfiles = [
        ...(action?.visualProfileIds ?? []).map(id => libraryProfiles.find(profile => profile.id === id)).filter((profile): profile is PowerVisualProfile => Boolean(profile)),
        ...(action?.visualProfiles ?? []),
    ];
    const hasExplicitProfiles = assignedProfiles.length > 0;
    const previewProfiles = hasExplicitProfiles ? assignedProfiles : resolvePreviewVisualProfiles([], action);
    const choreography = getPreviewChoreography(action, previewProfiles, { explicitProfiles: hasExplicitProfiles });
    // An eye/head beam pose ignores Motion and Body part. Fixed mechanics and
    // movement-driven actions explain their own unused controls first.
    const eyeBeamPose = choreography.headAiming;
    const idlePose = !movementDriven && choreography.pose === "idle";
    const motionDisabled = movementDriven || fixedMechanicPose || eyeBeamPose || idlePose;
    const bodyPartDisabled = movementDriven || eyeBeamPose || idlePose;
    const configuredBodyPart = action?.execution?.bodyPart;
    const beamBodyPartControls = Boolean(configuredBodyPart) && !bodyPartDisabled
        && previewProfiles.some(profile => profile.type === "beam");
    const beamProfileOriginControlsArm = assignedProfiles.some(profile =>
        profile.type === "beam" && isHandAnchor(profile.origin?.anchor) && !configuredBodyPart,
    );
    const otherProfileOriginControlsArm = assignedProfiles.some(profile =>
        ["projectile", "chains"].includes(profile.type) && isHandAnchor(profile.origin?.anchor),
    );
    let note = "";
    if (movementDriven) {
        note = "This movement behavior moves the whole character. Motion and Body part do not change the movement preview.";
    } else if (mechanic === "elasticity") {
        note = "Elasticity stretches the selected Body part. Motion is not used by the stretch.";
    } else if (mechanic === "force-field") {
        note = "Force-field uses a guard pose. Motion is not used; Body part selects the bracing limbs.";
    } else if (mechanic === "healing") {
        note = "Healing uses a raise pose. Motion is not used; Body part selects the raised limbs.";
    } else if (eyeBeamPose) {
        note = "Eye/head beams use the head pose. Motion and Body part do not change the eye-beam pose.";
    } else if (idlePose) {
        note = "This action has no cast pose in the preview. Motion and Body part do not change the idle preview.";
    }
    if (beamBodyPartControls) note = `${note ? note + " " : ""}Body part controls the Energy Beam origin and pose.`;
    if (castCue) note = `${note ? note + " " : ""}The character cast cue overrides the Execution pose controls in the preview.`;
    if (beamProfileOriginControlsArm || otherProfileOriginControlsArm) note = `${note ? note + " " : ""}Assigned profile origin anchors override Body part for delivery direction.`;
    return { motionDisabled, bodyPartDisabled, note };
}

/** Mirrors battlefield reaction pose selection, extended for support recipients. */
export function getPreviewReactionPose(action?: PowerAction | null, support?: boolean): PreviewPose {
    const cue = action?.reactionAnimation?.toLowerCase() ?? "";
    if (/knockout|knock.?down|fall/.test(cue)) return "knockout";
    if (/guard|block|brace|shield/.test(cue)) return "guard";
    if (support ?? isSupportAction(action)) return "receive";
    return "hit";
}

export function isSupportAction(action?: PowerAction | null): boolean {
    const behavior = action?.execution?.behaviorId;
    if (behavior && SUPPORT_BEHAVIORS.has(behavior)) return true;
    if (action?.execution?.mechanic === "healing") return true;
    return false;
}

export function isSelfTargetAction(action?: PowerAction | null): boolean {
    return action?.targetType === "Self";
}

export function isMovementBehavior(behaviorId?: string): behaviorId is PreviewMovementBehavior {
    return behaviorId === "dash" || behaviorId === "teleport" || behaviorId === "jump" || behaviorId === "flight"
        || behaviorId === "knockback" || behaviorId === "pull" || behaviorId === "grab-throw";
}

/**
 * Preview the net displacement that App.resolveBehaviorMovement produces on
 * the battlefield. The preview stage has one actor and one target, so the
 * stage target is the selected destination for self-moves and the displaced
 * fighter target for knockback, pull, and grab-throw.
 */
export function resolvePreviewMovement(
    behaviorId: string | undefined,
    actor: PreviewStagePoint,
    target: PreviewStagePoint,
    stageOptions: PreviewStageOptions = {},
): PreviewMovementPlan | null {
    if (!isMovementBehavior(behaviorId)) return null;
    const dx = target.x - actor.x;
    const dz = target.z - actor.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.001) return null;
    const ux = dx / distance;
    const uz = dz / distance;
    const adjacent = 1.4;
    const selfMove = behaviorId === "dash" || behaviorId === "teleport" || behaviorId === "jump" || behaviorId === "flight";
    const mover: "actor" | "target" = selfMove ? "actor" : "target";
    let to: PreviewStagePoint;
    if (selfMove) {
        if (distance <= adjacent + 0.05) return null;
        // Stop on the mover's side of the target, adjacent to it.
        to = { x: target.x - ux * adjacent, z: target.z - uz * adjacent };
    } else if (behaviorId === "pull") {
        // A target already adjacent to the actor cannot be pulled closer.
        if (distance <= adjacent + 0.05) return null;
        to = { x: actor.x + ux * adjacent, z: actor.z + uz * adjacent };
    } else if (behaviorId === "grab-throw") {
        to = { x: target.x + ux * PREVIEW_GRAB_THROW_DISTANCE, z: target.z + uz * PREVIEW_GRAB_THROW_DISTANCE };
    } else {
        to = { x: target.x + ux * PREVIEW_KNOCKBACK_DISTANCE, z: target.z + uz * PREVIEW_KNOCKBACK_DISTANCE };
    }
    // Keep every destination inside the ground with room for the fighter's
    // footprint, landing scale and recoil, without widening the stage.
    const safe = getPreviewStageSafeExtents(stageOptions);
    to = {
        x: Math.max(-safe.halfWidth, Math.min(safe.halfWidth, to.x)),
        z: Math.max(-safe.halfDepth, Math.min(safe.halfDepth, to.z)),
    };
    const from = mover === "actor" ? actor : target;
    const travelX = to.x - from.x;
    const travelZ = to.z - from.z;
    const travelDistance = Math.hypot(travelX, travelZ);
    if (travelDistance < 0.05) return null;
    // Stage clamping must not reverse the intended displacement direction.
    const directionSign = behaviorId === "pull" ? -1 : 1;
    if ((travelX * ux + travelZ * uz) * directionSign <= 0) return null;
    const maxSteps = behaviorId === "teleport" ? 6 : behaviorId === "dash" || behaviorId === "flight" ? 3 : behaviorId === "grab-throw" ? 3 : 2;
    const steps = Math.max(1, Math.min(maxSteps, Math.ceil(travelDistance / PREVIEW_HEX_DISTANCE)));
    return {
        behavior: behaviorId,
        mover,
        from: { ...from },
        to,
        steps,
        durationMs: steps * 1000,
    };
}

function classifyProfile(profile: PowerVisualProfile, selfTarget: boolean): PreviewProfileKind {
    if (selfTarget) return "self";
    if (["projectile", "beam", "chains"].includes(profile.type)) return "delivery";
    if (["impact", "shockwave", "force-field", "construct"].includes(profile.type)) return "destination";
    return "origin";
}

/**
 * Build a timing plan from actual action timing:
 * - actor windup ends at the cast pose contact frame;
 * - delivery effects launch no earlier than contact and arrive at their real
 *   travel completion (projectile/chain duration, beam start);
 * - destination impact effects and enemy reactions never begin before arrival;
 * - melee reactions begin at actual cast contact;
 * - rapid strikes produce one reaction per real punch;
 * - elasticity reactions begin at the arm extension peak.
 */
export function resolvePreviewTimeline(args: {
    action?: PowerAction | null;
    profiles: PowerVisualProfile[];
    cast: PreviewChoreography;
    reactionPose: PreviewPose;
    selfTarget: boolean;
    isSupport: boolean;
    elasticityImpactMs?: number;
    multiHit?: boolean;
    movement?: PreviewMovementPlan | null;
}): PreviewTimeline {
    const { action, profiles, cast, reactionPose, selfTarget, isSupport, elasticityImpactMs, multiHit, movement } = args;
    const behavior = action?.execution?.behaviorId;
    const launchFloorMs = selfTarget ? 0
        : elasticityImpactMs != null ? elasticityImpactMs
            : multiHit ? PREVIEW_RAPID_HIT_TIMES_MS[0]
                : cast.contactMs;

    const kinds = profiles.map(profile => classifyProfile(profile, selfTarget));
    const raw = profiles.map((profile, index) => {
        const authoredStartMs = profile.timing?.startMs ?? 0;
        const durationMs = getPreviewProfileDurationMs(profile);
        const kind = kinds[index];
        return { profile, kind, authoredStartMs, durationMs };
    });

    // Delivery starts no earlier than the actor's cast contact frame.
    const delivery = raw.filter(item => item.kind === "delivery").map(item => {
        const effectiveStartMs = Math.max(item.authoredStartMs, launchFloorMs);
        const arrivalMs = item.profile.type === "beam" ? effectiveStartMs : effectiveStartMs + item.durationMs;
        return { ...item, effectiveStartMs, arrivalMs };
    });
    const deliveryArrivalMs = delivery.length > 0 ? Math.min(...delivery.map(item => item.arrivalMs)) : null;

    // Destination effects cannot land before delivery arrival/contact. When any
    // destination effect is authored too early, shift the whole destination
    // group so authored relative offsets stay intact.
    const destination = raw.filter(item => item.kind === "destination");
    const baseImpactMs = deliveryArrivalMs ?? launchFloorMs;
    const earliestDestinationStart = destination.length > 0 ? Math.min(...destination.map(item => item.authoredStartMs)) : null;
    const destinationShiftMs = earliestDestinationStart != null ? Math.max(0, baseImpactMs - earliestDestinationStart) : 0;
    const firstDestinationMs = earliestDestinationStart != null ? earliestDestinationStart + destinationShiftMs : null;
    const contactMs = firstDestinationMs != null ? Math.max(baseImpactMs, firstDestinationMs) : baseImpactMs;

    const profileTimings: PreviewProfileTiming[] = raw.map(item => {
        if (item.kind === "delivery") {
            const resolved = delivery.find(entry => entry.profile === item.profile)!;
            return {
                profile: item.profile,
                kind: item.kind,
                authoredStartMs: item.authoredStartMs,
                durationMs: item.durationMs,
                effectiveStartMs: resolved.effectiveStartMs,
                arrivalMs: resolved.arrivalMs,
            };
        }
        if (item.kind === "destination") {
            return {
                profile: item.profile,
                kind: item.kind,
                authoredStartMs: item.authoredStartMs,
                durationMs: item.durationMs,
                effectiveStartMs: item.authoredStartMs + destinationShiftMs,
                arrivalMs: null,
            };
        }
        if (item.kind === "origin") {
            return {
                profile: item.profile,
                kind: item.kind,
                authoredStartMs: item.authoredStartMs,
                durationMs: item.durationMs,
                effectiveStartMs: Math.max(item.authoredStartMs, launchFloorMs),
                arrivalMs: null,
            };
        }
        return {
            profile: item.profile,
            kind: item.kind,
            authoredStartMs: item.authoredStartMs,
            durationMs: item.durationMs,
            effectiveStartMs: item.authoredStartMs,
            arrivalMs: null,
        };
    });

    const reactionEvents: PreviewReactionEvent[] = [];
    const contactAtMs = behavior === "grab-throw" ? Math.max(contactMs, cast.contactMs) : contactMs;
    // Forced target displacement begins at contact; self-moves keep the action
    // lock delay. No arbitrary extra delay is inserted before a pull/throw.
    const movementStartMs = movement
        ? movement.mover === "target" ? Math.max(contactMs, cast.contactMs) : PREVIEW_MOVEMENT_DELAY_MS
        : null;
    if (!selfTarget) {
        if (multiHit) {
            for (const atMs of PREVIEW_RAPID_HIT_TIMES_MS) {
                reactionEvents.push({ atMs, kind: "hit", reactionPose });
            }
        } else if (behavior === "grab-throw") {
            const contactPose: PreviewPose = reactionPose === "knockout" ? "hit" : reactionPose;
            reactionEvents.push({ atMs: contactAtMs, kind: "contact", reactionPose: contactPose });
        } else if (cast.pose !== "idle") {
            reactionEvents.push({ atMs: contactMs, kind: isSupport ? "support" : "contact", reactionPose });
        }
        if (!multiHit && movement && movement.mover === "target" && movementStartMs != null) {
            reactionEvents.push({
                atMs: movementStartMs + movement.durationMs,
                kind: "landing",
                reactionPose,
            });
        }
    }

    return { profileTimings, reactionEvents, movementStartMs };
}

/** Preview-only fingerprint of the action data that changes presentation. */
export function getPreviewSignature(profiles: PowerVisualProfile[], action?: PowerAction | null, powerName?: string): string {
    return JSON.stringify({
        profiles,
        powerName: powerName ?? "",
        action: action ? {
            name: action.name,
            targetType: action.targetType,
            reactionAnimation: action.reactionAnimation,
            impactPresentation: action.impactPresentation,
            characterAnimation: action.characterAnimation,
            execution: action.execution,
            sizeManipulationMode: action.sizeManipulationMode,
            visualProfileIds: action.visualProfileIds,
            visualProfiles: action.visualProfiles,
            statusEffects: action.statusEffects,
        } : null,
    });
}
