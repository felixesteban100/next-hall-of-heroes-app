/**
 * Shared, backward-compatible cape design schema.
 *
 * Existing cape parts use flat fields such as `capeTopWidth` and
 * `capeAttachments`. New designs store their modular construction under
 * `part.capeDesign`. Both forms normalize to the same `CapeDesignConfig`, so
 * old saved configurations keep rendering while new layers, borders,
 * shoulder construction, silhouettes, decorations and physics remain
 * optional and editable.
 *
 * This file is duplicated as a pure helper in Hall of Heroes so the editor and
 * renderer share the same schema without coupling the two repositories.
 */

export const CAPE_DESIGN_VERSION = 1 as const;

export type CapeVector3 = [number, number, number];
export type CapeAttachmentRole = "upperBack" | "leftShoulder" | "rightShoulder" | "custom";
export type CapeAttachmentSpace = "local" | "world";

export type CapeAttachmentPoint = {
  id: string;
  label?: string;
  role: CapeAttachmentRole;
  nodeName?: string;
  offset?: CapeVector3;
  rotation?: CapeVector3;
  space?: CapeAttachmentSpace;
  /** Normalized position along the cape upper edge (-1 left .. 1 right). */
  edgePosition?: number;
  weight?: number;
};

export type LegacyCapeAttachment = {
  nodeName?: string;
  offset?: CapeVector3;
  rotation?: CapeVector3;
};

export type CapeAttachmentsConfig = {
  upperBack?: LegacyCapeAttachment;
  leftShoulder?: LegacyCapeAttachment;
  rightShoulder?: LegacyCapeAttachment;
};

export type CapePhysicsConfig = {
  /** Heavier fabric sags more and reacts more slowly. */
  weight: number;
  /** Structural constraint stiffness. */
  stiffness: number;
  /** Velocity damping per second. Higher settles faster. */
  damping: number;
  /** Ambient air current and fold flutter strength. */
  windResponse: number;
  /** Gravity multiplier. */
  gravity: number;
  /** Airflow drag from movement. */
  movementDrag: number;
  /** Extra response during run/walk clips. */
  runResponse: number;
  /** Lift and airflow during flight. */
  flightResponse: number;
  /** Lateral response while turning. */
  turnResponse: number;
  /** Small idle sway amplitude. */
  idleMovement: number;
  /** Restoring pull toward the authored rest shape. */
  settling: number;
  /** Hard maximum length ratio for structural links. */
  maxStretch: number;
};

export type CapeLayerRole = "outer" | "lining" | "internal" | "secondary";

export type CapeLayerConfig = {
  id: string;
  name: string;
  role: CapeLayerRole;
  visible: boolean;
  color: string;
  roughness: number;
  metallic: number;
  opacity: number;
  textureId: string;
  normalStrength: number;
  doubleSided: boolean;
  thickness: number;
  separation: number;
  widthScale: number;
  lengthScale: number;
  offset: CapeVector3;
  physics?: Partial<CapePhysicsConfig>;
  /** Optional subset of attachment ids used by this layer. */
  attachmentIds?: string[];
};

export type CapeBorderPattern = "solid" | "double" | "piping" | "stitched" | "contrast";
export type CapeBorderEdgeSides = "all" | "sides" | "hem";

export type CapeBorderConfig = {
  enabled: boolean;
  color: string;
  secondaryColor: string;
  width: number;
  thickness: number;
  roughness: number;
  metallic: number;
  opacity: number;
  textureId: string;
  pattern: CapeBorderPattern;
  edgeSides: CapeBorderEdgeSides;
};

export type CapeShoulderStyle = "none" | "mantle" | "yoke" | "layered" | "pauldrons";

export type CapeShoulderSideConfig = {
  enabled: boolean;
  scale: CapeVector3;
  offset: CapeVector3;
  rotation: CapeVector3;
};

export type CapeShoulderConfig = {
  enabled: boolean;
  style: CapeShoulderStyle;
  coverage: number;
  widthExtension: number;
  rise: number;
  thickness: number;
  color: string;
  secondaryColor: string;
  roughness: number;
  metallic: number;
  textureId: string;
  left: CapeShoulderSideConfig;
  right: CapeShoulderSideConfig;
  collar: {
    enabled: boolean;
    height: number;
    thickness: number;
    color: string;
    roughness: number;
    metallic: number;
  };
  clasps: {
    enabled: boolean;
    count: number;
    size: number;
    color: string;
    metallic: number;
    roughness: number;
    spread: number;
  };
  straps: {
    enabled: boolean;
    width: number;
    color: string;
    metallic: number;
  };
};

export type CapeSilhouetteId =
  | "classic"
  | "short"
  | "wide"
  | "long"
  | "split"
  | "pointed"
  | "double_pointed"
  | "multi_pointed"
  | "scalloped"
  | "torn"
  | "asymmetric"
  | "layered"
  | "bat";

export type CapeShapeConfig = {
  silhouette: CapeSilhouetteId;
  topWidth: number;
  bottomWidth: number;
  length: number;
  frontLength: number;
  rearLength: number;
  flare: number;
  curvature: number;
  foldIntensity: number;
  topHorizontalCurvature: number;
  topVerticalCurvature: number;
  centerHorizontalCurvature: number;
  centerVerticalCurvature: number;
  bottomHorizontalCurvature: number;
  bottomVerticalCurvature: number;
  panels: number;
  splitCount: number;
  splitDepth: number;
  splitStart: number;
  points: number;
  pointDepth: number;
  scallopCount: number;
  scallopDepth: number;
  asymmetry: number;
  tornEdges: boolean;
  tornAmount: number;
  sideExtension: number;
  separateSides: boolean;
  layeredTails: number;
};

export type CapeDecorationType = "clasp" | "brooch" | "chain" | "spike" | "strap" | "ornament";

export type CapeDecorationConfig = {
  id: string;
  name: string;
  type: CapeDecorationType;
  visible: boolean;
  nodeName?: string;
  offset: CapeVector3;
  rotation: CapeVector3;
  scale: CapeVector3;
  color: string;
  metallic: number;
  roughness: number;
  size: number;
  count: number;
  spread: number;
};

export type CapeWrapClosure = "overlap" | "meet";
export type CapeWrapWidthMode = "expand" | "strict";
export type CapeWrapArmPolicy = "auto" | "enclose" | "torso";
export type CapeWrapEasing = "linear" | "smoothstep" | "smootherstep";

export type CapeWrapTransitionConfig = {
  /** Milliseconds to travel from open to fully wrapped. */
  wrapMs: number;
  /** Milliseconds to travel from wrapped back to open. */
  unwrapMs: number;
  easing: CapeWrapEasing;
};

export type CapeWrapClothConfig = {
  /** Restoring pull toward the body-fitted wrap shape. */
  settle: number;
  /** Wind and locomotion airflow scale while wrapped. */
  aeroScale: number;
};

/**
 * Optional, disabled-by-default wrap configuration. `wrapAmount` is runtime
 * state only and is never serialized here.
 */
export type CapeWrapConfig = {
  enabled: boolean;
  /** Radial body-fit multiplier. 1 hugs the body envelope. */
  fit: number;
  /** Fraction of the shoulder-to-floor span covered by the wrap. */
  coverTo: number;
  /** Front overlap as a fraction of the body circumference. */
  overlap: number;
  closure: CapeWrapClosure;
  /** Radial gap between the body envelope and the fabric, in cape local units. */
  clearance: number;
  /** Extra drape volume near the hem. */
  volume: number;
  /** Fabric fold response while wrapped. */
  folds: number;
  widthMode: CapeWrapWidthMode;
  /** Largest accepted fabric expansion when the cape is slightly narrow. */
  maxWidthExpansion: number;
  armPolicy: CapeWrapArmPolicy;
  mantleTuck: number;
  collarLift: number;
  transition: CapeWrapTransitionConfig;
  cloth: CapeWrapClothConfig;
};

export type CapeDesignConfig = {
  version: typeof CAPE_DESIGN_VERSION;
  preset?: string;
  shape: CapeShapeConfig;
  layers: CapeLayerConfig[];
  border: CapeBorderConfig;
  shoulders: CapeShoulderConfig;
  physics: CapePhysicsConfig;
  attachments: CapeAttachmentPoint[];
  decorations: CapeDecorationConfig[];
  /** Optional wrap configuration. Missing means disabled (backward compatible). */
  wrap?: CapeWrapConfig;
};

export type CapePresetId =
  | "classic-long"
  | "short-cape"
  | "wide-cape"
  | "split-cape"
  | "pointed-cape"
  | "layered-cape"
  | "mantle-cape"
  | "complex-multipanel";

export type CapePresetDefinition = {
  id: CapePresetId;
  label: string;
  description: string;
  design: CapeDesignConfig;
};

export const DEFAULT_CAPE_PHYSICS: CapePhysicsConfig = {
  weight: 1,
  stiffness: 1,
  damping: 3,
  windResponse: 1,
  gravity: 1,
  movementDrag: 1,
  runResponse: 1,
  flightResponse: 1,
  turnResponse: 1,
  idleMovement: 1,
  settling: 1,
  maxStretch: 1.035,
};

export const DEFAULT_CAPE_SHAPE: CapeShapeConfig = {
  silhouette: "classic",
  topWidth: 1,
  bottomWidth: 1.55,
  length: 1,
  frontLength: 1,
  rearLength: 1,
  flare: 1,
  curvature: 0.4,
  foldIntensity: 1,
  topHorizontalCurvature: 0,
  topVerticalCurvature: 0,
  centerHorizontalCurvature: 0,
  centerVerticalCurvature: 0,
  bottomHorizontalCurvature: 0,
  bottomVerticalCurvature: 0,
  panels: 1,
  splitCount: 0,
  splitDepth: 0.55,
  splitStart: 0.35,
  points: 0,
  pointDepth: 0.35,
  scallopCount: 0,
  scallopDepth: 0.25,
  asymmetry: 0,
  tornEdges: false,
  tornAmount: 0.35,
  sideExtension: 0,
  separateSides: false,
  layeredTails: 0,
};

export const DEFAULT_CAPE_BORDER: CapeBorderConfig = {
  enabled: false,
  color: "#c9a348",
  secondaryColor: "#7c5a1b",
  width: 0.055,
  thickness: 0.008,
  roughness: 0.55,
  metallic: 0.35,
  opacity: 1,
  textureId: "fabric",
  pattern: "solid",
  edgeSides: "all",
};

export const DEFAULT_OUTER_LAYER: CapeLayerConfig = {
  id: "outer",
  name: "Outer fabric",
  role: "outer",
  visible: true,
  color: "#17181c",
  roughness: 0.9,
  metallic: 0,
  opacity: 1,
  textureId: "fabric",
  normalStrength: 0.35,
  doubleSided: true,
  thickness: 0.016,
  separation: 0,
  widthScale: 1,
  lengthScale: 1,
  offset: [0, 0, 0],
};

export const DEFAULT_LINING_LAYER: CapeLayerConfig = {
  id: "lining",
  name: "Inner lining",
  role: "lining",
  visible: true,
  color: "#6e1018",
  roughness: 0.84,
  metallic: 0,
  opacity: 1,
  textureId: "fabric",
  normalStrength: 0.25,
  doubleSided: true,
  thickness: 0.008,
  separation: 0.008,
  widthScale: 1,
  lengthScale: 1,
  offset: [0, 0, 0],
};

export const DEFAULT_CAPE_WRAP: CapeWrapConfig = {
  enabled: false,
  fit: 1,
  coverTo: 0.9,
  overlap: 0.1,
  closure: "overlap",
  clearance: 0.03,
  volume: 0.5,
  folds: 1,
  widthMode: "expand",
  // Restrained default: capes must not stretch more than 25% without an
  // explicit, isolated configuration override.
  maxWidthExpansion: 0.25,
  armPolicy: "auto",
  mantleTuck: 0.5,
  collarLift: 0,
  transition: { wrapMs: 650, unwrapMs: 600, easing: "smoothstep" },
  cloth: { settle: 1, aeroScale: 0.35 },
};

export const DEFAULT_CAPE_SHOULDERS: CapeShoulderConfig = {
  enabled: false,
  style: "mantle",
  coverage: 0.72,
  widthExtension: 0.28,
  rise: 0.16,
  thickness: 0.022,
  color: "#1b1d22",
  secondaryColor: "#6e1018",
  roughness: 0.88,
  metallic: 0,
  textureId: "fabric",
  left: { enabled: true, scale: [1, 1, 1], offset: [0, 0, 0], rotation: [0, 0, 0] },
  right: { enabled: true, scale: [1, 1, 1], offset: [0, 0, 0], rotation: [0, 0, 0] },
  collar: { enabled: false, height: 0.13, thickness: 0.035, color: "#1b1d22", roughness: 0.82, metallic: 0 },
  clasps: { enabled: false, count: 2, size: 0.055, color: "#c9a348", metallic: 0.85, roughness: 0.3, spread: 0.26 },
  straps: { enabled: false, width: 0.035, color: "#2a1d16", metallic: 0.1 },
};

export function defaultCapeAttachments(): CapeAttachmentPoint[] {
  return [
    { id: "attachment-back", label: "Upper back", role: "upperBack", edgePosition: 0, offset: [0, 0, -0.04], rotation: [0, 0, 0], space: "local", weight: 1 },
    { id: "attachment-left", label: "Left shoulder", role: "leftShoulder", edgePosition: -1, offset: [0, 0, 0], rotation: [0, 0, 0], space: "local", weight: 1 },
    { id: "attachment-right", label: "Right shoulder", role: "rightShoulder", edgePosition: 1, offset: [0, 0, 0], rotation: [0, 0, 0], space: "local", weight: 1 },
  ];
}

export function createDefaultCapeDesign(): CapeDesignConfig {
  return {
    version: CAPE_DESIGN_VERSION,
    shape: { ...DEFAULT_CAPE_SHAPE },
    layers: [{ ...DEFAULT_OUTER_LAYER, offset: [...DEFAULT_OUTER_LAYER.offset] }, { ...DEFAULT_LINING_LAYER, offset: [...DEFAULT_LINING_LAYER.offset] }],
    border: { ...DEFAULT_CAPE_BORDER },
    shoulders: cloneValue(DEFAULT_CAPE_SHOULDERS),
    physics: { ...DEFAULT_CAPE_PHYSICS },
    attachments: defaultCapeAttachments(),
    decorations: [],
    wrap: cloneValue(DEFAULT_CAPE_WRAP),
  };
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" && Number.isFinite(value) ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function safeColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) ? trimmed : fallback;
}

function vector3(value: unknown, fallback: CapeVector3, min: number, max: number): CapeVector3 {
  if (!Array.isArray(value) || value.length !== 3) return [...fallback];
  return [
    clampNumber(value[0], fallback[0], min, max),
    clampNumber(value[1], fallback[1], min, max),
    clampNumber(value[2], fallback[2], min, max),
  ];
}

function normalizePhysics(input: unknown, fallback: CapePhysicsConfig = DEFAULT_CAPE_PHYSICS): CapePhysicsConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    weight: clampNumber(raw.weight, fallback.weight, 0.25, 2.5),
    stiffness: clampNumber(raw.stiffness, fallback.stiffness, 0.2, 2),
    damping: clampNumber(raw.damping, fallback.damping, 0.5, 10),
    windResponse: clampNumber(raw.windResponse, fallback.windResponse, 0, 3),
    gravity: clampNumber(raw.gravity, fallback.gravity, 0, 2.5),
    movementDrag: clampNumber(raw.movementDrag, fallback.movementDrag, 0, 3),
    runResponse: clampNumber(raw.runResponse, fallback.runResponse, 0, 3),
    flightResponse: clampNumber(raw.flightResponse, fallback.flightResponse, 0, 3),
    turnResponse: clampNumber(raw.turnResponse, fallback.turnResponse, 0, 3),
    idleMovement: clampNumber(raw.idleMovement, fallback.idleMovement, 0, 3),
    settling: clampNumber(raw.settling, fallback.settling, 0.2, 3),
    maxStretch: clampNumber(raw.maxStretch, fallback.maxStretch, 1.01, 1.25),
  };
}

const LAYER_ROLES: CapeLayerRole[] = ["outer", "lining", "internal", "secondary"];
const SILHOUETTES: CapeSilhouetteId[] = [
  "classic", "short", "wide", "long", "split", "pointed", "double_pointed", "multi_pointed",
  "scalloped", "torn", "asymmetric", "layered", "bat",
];
const BORDER_PATTERNS: CapeBorderPattern[] = ["solid", "double", "piping", "stitched", "contrast"];
const SHOULDER_STYLES: CapeShoulderStyle[] = ["none", "mantle", "yoke", "layered", "pauldrons"];
const DECORATION_TYPES: CapeDecorationType[] = ["clasp", "brooch", "chain", "spike", "strap", "ornament"];
const ATTACHMENT_ROLES: CapeAttachmentRole[] = ["upperBack", "leftShoulder", "rightShoulder", "custom"];

function normalizeWrap(input: unknown, fallback: CapeWrapConfig = DEFAULT_CAPE_WRAP): CapeWrapConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const transition = raw.transition && typeof raw.transition === "object" ? raw.transition as Record<string, unknown> : {};
  const cloth = raw.cloth && typeof raw.cloth === "object" ? raw.cloth as Record<string, unknown> : {};
  const easing = transition.easing === "linear" || transition.easing === "smoothstep" || transition.easing === "smootherstep"
    ? transition.easing as CapeWrapEasing
    : fallback.transition.easing;
  return {
    enabled: raw.enabled === true,
    fit: clampNumber(raw.fit, fallback.fit, 0.75, 1.5),
    coverTo: clampNumber(raw.coverTo, fallback.coverTo, 0.35, 1),
    overlap: clampNumber(raw.overlap, fallback.overlap, 0, 0.5),
    closure: raw.closure === "meet" ? "meet" : raw.closure === "overlap" ? "overlap" : fallback.closure,
    clearance: clampNumber(raw.clearance, fallback.clearance, 0.005, 0.25),
    volume: clampNumber(raw.volume, fallback.volume, 0, 2),
    folds: clampNumber(raw.folds, fallback.folds, 0, 3),
    widthMode: raw.widthMode === "strict" ? "strict" : raw.widthMode === "expand" ? "expand" : fallback.widthMode,
    maxWidthExpansion: clampNumber(raw.maxWidthExpansion, fallback.maxWidthExpansion, 0, 4),
    armPolicy: raw.armPolicy === "enclose" || raw.armPolicy === "torso" || raw.armPolicy === "auto"
      ? raw.armPolicy as CapeWrapArmPolicy
      : fallback.armPolicy,
    mantleTuck: clampNumber(raw.mantleTuck, fallback.mantleTuck, 0, 1),
    collarLift: clampNumber(raw.collarLift, fallback.collarLift, 0, 1),
    transition: {
      wrapMs: clampNumber(transition.wrapMs, fallback.transition.wrapMs, 50, 4000),
      unwrapMs: clampNumber(transition.unwrapMs, fallback.transition.unwrapMs, 50, 4000),
      easing,
    },
    cloth: {
      settle: clampNumber(cloth.settle, fallback.cloth.settle, 0.2, 2.5),
      aeroScale: clampNumber(cloth.aeroScale, fallback.cloth.aeroScale, 0, 1.5),
    },
  };
}

export type CapeWrapReadinessMetrics = {
  /** Fabric width available at the tightest required closure row. */
  availableWidth: number;
  /** Body circumference plus overlap required at that row. */
  requiredWidth: number;
  /** Authored vertical fabric reach in cape local units. */
  availableReach: number;
  /** Shoulder-to-target vertical reach required by `coverTo`. */
  requiredReach: number;
  maxWidthExpansion: number;
  widthMode: CapeWrapWidthMode;
  rigReliable: boolean;
  missingRigNodes?: string[];
  warnings?: string[];
  extraReasons?: string[];
};

export type CapeWrapWidthPolicy = "fits-authored-fabric" | "uses-permitted-expansion" | "rejected";

export type CapeWrapReadiness = {
  ready: boolean;
  reasons: string[];
  warnings: string[];
  missingRigNodes: string[];
  widthRatio: number;
  /** Procedural expansion needed to close with the authored fabric. */
  expansionRatio: number;
  widthAllowed: number;
  /** Actual authored fabric width at the tightest closure row. */
  availableWidth: number;
  authoredFabricWidth: number;
  requiredWidth: number;
  /** Extra authored fabric width needed to wrap with zero expansion. */
  fabricShortfall: number;
  /** Allowed expansion multiplier (1 in strict mode). */
  permittedExpansion: number;
  /** Width reachable with authored fabric plus permitted expansion. */
  permittedWidth: number;
  /** Extra authored fabric width still needed after permitted expansion. */
  additionalFabricForPermittedExpansion: number;
  /** True when closure would stretch the authored fabric beyond permitted. */
  exceedsPermittedExpansion: boolean;
  widthPolicy: CapeWrapWidthPolicy;
  availableReach: number;
  requiredReach: number;
  maxWidthExpansion: number;
  widthMode: CapeWrapWidthMode;
  rigReliable: boolean;
};

/**
 * Pure readiness check shared by runtime diagnostics and tests. The wrap never
 * silently stretches a narrow cape beyond `maxWidthExpansion` (or any at all
 * in strict mode), and never stretches one that has too little vertical fabric.
 */
export function evaluateCapeWrapReadiness(metrics: CapeWrapReadinessMetrics): CapeWrapReadiness {
  const reasons: string[] = [];
  const warnings = [...(metrics.warnings ?? [])];
  const missingRigNodes = [...(metrics.missingRigNodes ?? [])];
  if (!metrics.rigReliable || missingRigNodes.length > 0) reasons.push("rig-unreliable");
  for (const reason of metrics.extraReasons ?? []) if (!reasons.includes(reason)) reasons.push(reason);
  const availableWidth = Number.isFinite(metrics.availableWidth) ? metrics.availableWidth : 0;
  const requiredWidth = Number.isFinite(metrics.requiredWidth) ? metrics.requiredWidth : 0;
  const availableReach = Number.isFinite(metrics.availableReach) ? metrics.availableReach : 0;
  const requiredReach = Number.isFinite(metrics.requiredReach) ? metrics.requiredReach : 0;
  const maxWidthExpansion = Math.max(0, Number.isFinite(metrics.maxWidthExpansion) ? metrics.maxWidthExpansion : 0);
  const permittedExpansion = metrics.widthMode === "strict" ? 0 : maxWidthExpansion;
  const widthAllowed = 1 + permittedExpansion;
  const widthRatio = requiredWidth > 1e-6 ? availableWidth / requiredWidth : 1;
  const expansionRatio = availableWidth > 1e-6 && requiredWidth > 0 ? Math.max(0, requiredWidth / availableWidth - 1) : (requiredWidth > 0 ? Number.POSITIVE_INFINITY : 0);
  const permittedWidth = availableWidth * widthAllowed;
  const fabricShortfall = Math.max(0, requiredWidth - availableWidth);
  const additionalFabricForPermittedExpansion = Math.max(0, requiredWidth - permittedWidth);
  const exceedsPermittedExpansion = requiredWidth > permittedWidth + 1e-6;
  if (!(availableWidth > 0)) reasons.push("width-unavailable");
  else if (exceedsPermittedExpansion) reasons.push("width-insufficient");
  if (!(availableReach > 0)) reasons.push("reach-unavailable");
  else if (requiredReach > availableReach + 1e-6) reasons.push("vertical-reach-insufficient");
  if (fabricShortfall > 1e-6) warnings.push("authored-fabric-shortfall");
  if (exceedsPermittedExpansion && availableWidth > 0) warnings.push("additional-authored-fabric-or-explicit-expansion-required");
  if (metrics.widthMode !== "strict" && expansionRatio > 0.35 && reasons.length === 0) {
    warnings.push("high-width-expansion");
  }
  const widthPolicy: CapeWrapWidthPolicy = !(availableWidth > 0) || exceedsPermittedExpansion
    ? "rejected"
    : fabricShortfall <= 1e-6
      ? "fits-authored-fabric"
      : "uses-permitted-expansion";
  return {
    ready: reasons.length === 0,
    reasons,
    warnings: [...new Set(warnings)],
    missingRigNodes,
    widthRatio: Number.isFinite(widthRatio) ? widthRatio : 0,
    expansionRatio: Number.isFinite(expansionRatio) ? expansionRatio : 99,
    widthAllowed,
    availableWidth,
    authoredFabricWidth: availableWidth,
    requiredWidth,
    fabricShortfall,
    permittedExpansion,
    permittedWidth,
    additionalFabricForPermittedExpansion,
    exceedsPermittedExpansion,
    widthPolicy,
    availableReach,
    requiredReach,
    maxWidthExpansion,
    widthMode: metrics.widthMode,
    rigReliable: metrics.rigReliable,
  };
}

function normalizeLayer(input: unknown, index: number, fallback: Partial<CapeLayerConfig> = {}): CapeLayerConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const fallbackRole: CapeLayerRole = fallback.role ?? (index === 0 ? "outer" : "secondary");
  const role = LAYER_ROLES.includes(raw.role as CapeLayerRole) ? raw.role as CapeLayerRole : fallbackRole;
  const color = safeColor(raw.color, fallback.color ?? (role === "lining" ? DEFAULT_LINING_LAYER.color : DEFAULT_OUTER_LAYER.color));
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : fallback.id ?? `${role}-${index}`;
  return {
    id,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : fallback.name ?? (role === "lining" ? "Inner lining" : role === "outer" ? "Outer fabric" : `Fabric layer ${index + 1}`),
    role,
    visible: raw.visible !== false,
    color,
    roughness: clampNumber(raw.roughness, fallback.roughness ?? 0.88, 0, 1),
    metallic: clampNumber(raw.metallic, fallback.metallic ?? 0, 0, 1),
    opacity: clampNumber(raw.opacity, fallback.opacity ?? 1, 0.05, 1),
    textureId: typeof raw.textureId === "string" && raw.textureId ? raw.textureId : fallback.textureId ?? "fabric",
    normalStrength: clampNumber(raw.normalStrength, fallback.normalStrength ?? 0.3, 0, 2),
    doubleSided: raw.doubleSided !== false && (fallback.doubleSided ?? true),
    thickness: clampNumber(raw.thickness, fallback.thickness ?? 0.012, 0.001, 0.12),
    separation: clampNumber(raw.separation, fallback.separation ?? 0, 0, 0.2),
    widthScale: clampNumber(raw.widthScale, fallback.widthScale ?? (role === "lining" ? 0.985 : 0.92), 0.3, 1.35),
    lengthScale: clampNumber(raw.lengthScale, fallback.lengthScale ?? 0.94, 0.25, 1.35),
    offset: vector3(raw.offset, fallback.offset ?? [0, 0, 0], -2.5, 2.5),
    ...(raw.physics && typeof raw.physics === "object" ? { physics: normalizePhysics(raw.physics, { ...DEFAULT_CAPE_PHYSICS, ...(fallback.physics ?? {}) }) } : fallback.physics ? { physics: fallback.physics } : {}),
    ...(Array.isArray(raw.attachmentIds) ? { attachmentIds: raw.attachmentIds.filter((value): value is string => typeof value === "string").slice(0, 12) } : fallback.attachmentIds ? { attachmentIds: [...fallback.attachmentIds] } : {}),
  };
}

function normalizeShape(input: unknown, fallback: CapeShapeConfig = DEFAULT_CAPE_SHAPE): CapeShapeConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const silhouette = SILHOUETTES.includes(raw.silhouette as CapeSilhouetteId) ? raw.silhouette as CapeSilhouetteId : fallback.silhouette;
  const range = (key: keyof CapeShapeConfig, min: number, max: number) => clampNumber(raw[key], fallback[key] as number, min, max);
  return {
    silhouette,
    topWidth: range("topWidth", 0.35, 2.8),
    bottomWidth: range("bottomWidth", 0.4, 3.4),
    length: range("length", 0.35, 2.8),
    frontLength: range("frontLength", 0.35, 2.8),
    rearLength: range("rearLength", 0.35, 2.8),
    flare: range("flare", 0.3, 2.5),
    curvature: range("curvature", 0, 1),
    foldIntensity: range("foldIntensity", 0, 3),
    topHorizontalCurvature: range("topHorizontalCurvature", -1, 1),
    topVerticalCurvature: range("topVerticalCurvature", -1, 1),
    centerHorizontalCurvature: range("centerHorizontalCurvature", -1, 1),
    centerVerticalCurvature: range("centerVerticalCurvature", -1, 1),
    bottomHorizontalCurvature: range("bottomHorizontalCurvature", -1, 1),
    bottomVerticalCurvature: range("bottomVerticalCurvature", -1, 1),
    panels: Math.round(range("panels", 1, 8)),
    splitCount: Math.round(range("splitCount", 0, 6)),
    splitDepth: range("splitDepth", 0, 0.9),
    splitStart: range("splitStart", 0, 0.95),
    points: Math.round(range("points", 0, 8)),
    pointDepth: range("pointDepth", 0, 0.8),
    scallopCount: Math.round(range("scallopCount", 0, 14)),
    scallopDepth: range("scallopDepth", 0, 0.7),
    asymmetry: range("asymmetry", -1, 1),
    tornEdges: raw.tornEdges === true,
    tornAmount: range("tornAmount", 0, 1),
    sideExtension: range("sideExtension", 0, 1.2),
    separateSides: raw.separateSides === true,
    layeredTails: Math.round(range("layeredTails", 0, 5)),
  };
}

function normalizeBorder(input: unknown, fallback: CapeBorderConfig = DEFAULT_CAPE_BORDER): CapeBorderConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    enabled: raw.enabled === true,
    color: safeColor(raw.color, fallback.color),
    secondaryColor: safeColor(raw.secondaryColor, fallback.secondaryColor),
    width: clampNumber(raw.width, fallback.width, 0, 0.28),
    thickness: clampNumber(raw.thickness, fallback.thickness, 0.001, 0.08),
    roughness: clampNumber(raw.roughness, fallback.roughness, 0, 1),
    metallic: clampNumber(raw.metallic, fallback.metallic, 0, 1),
    opacity: clampNumber(raw.opacity, fallback.opacity, 0.05, 1),
    textureId: typeof raw.textureId === "string" && raw.textureId ? raw.textureId : fallback.textureId,
    pattern: BORDER_PATTERNS.includes(raw.pattern as CapeBorderPattern) ? raw.pattern as CapeBorderPattern : fallback.pattern,
    edgeSides: raw.edgeSides === "sides" || raw.edgeSides === "hem" ? raw.edgeSides : "all",
  };
}

function normalizeSide(input: unknown, fallback: CapeShoulderSideConfig): CapeShoulderSideConfig {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    enabled: raw.enabled !== false && fallback.enabled,
    scale: vector3(raw.scale, fallback.scale, 0.15, 3),
    offset: vector3(raw.offset, fallback.offset, -2, 2),
    rotation: vector3(raw.rotation, fallback.rotation, -360, 360),
  };
}

function normalizeShoulders(input: unknown): CapeShoulderConfig {
  const fallback = DEFAULT_CAPE_SHOULDERS;
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const collar = raw.collar && typeof raw.collar === "object" ? raw.collar as Record<string, unknown> : {};
  const clasps = raw.clasps && typeof raw.clasps === "object" ? raw.clasps as Record<string, unknown> : {};
  const straps = raw.straps && typeof raw.straps === "object" ? raw.straps as Record<string, unknown> : {};
  return {
    enabled: raw.enabled === true,
    style: SHOULDER_STYLES.includes(raw.style as CapeShoulderStyle) ? raw.style as CapeShoulderStyle : fallback.style,
    coverage: clampNumber(raw.coverage, fallback.coverage, 0, 1.25),
    widthExtension: clampNumber(raw.widthExtension, fallback.widthExtension, 0, 1.2),
    rise: clampNumber(raw.rise, fallback.rise, 0, 0.8),
    thickness: clampNumber(raw.thickness, fallback.thickness, 0.004, 0.12),
    color: safeColor(raw.color, fallback.color),
    secondaryColor: safeColor(raw.secondaryColor, fallback.secondaryColor),
    roughness: clampNumber(raw.roughness, fallback.roughness, 0, 1),
    metallic: clampNumber(raw.metallic, fallback.metallic, 0, 1),
    textureId: typeof raw.textureId === "string" && raw.textureId ? raw.textureId : fallback.textureId,
    left: normalizeSide(raw.left, fallback.left),
    right: normalizeSide(raw.right, fallback.right),
    collar: {
      enabled: collar.enabled === true,
      height: clampNumber(collar.height, fallback.collar.height, 0.03, 0.4),
      thickness: clampNumber(collar.thickness, fallback.collar.thickness, 0.005, 0.12),
      color: safeColor(collar.color, fallback.collar.color),
      roughness: clampNumber(collar.roughness, fallback.collar.roughness, 0, 1),
      metallic: clampNumber(collar.metallic, fallback.collar.metallic, 0, 1),
    },
    clasps: {
      enabled: clasps.enabled === true,
      count: Math.round(clampNumber(clasps.count, fallback.clasps.count, 1, 6)),
      size: clampNumber(clasps.size, fallback.clasps.size, 0.015, 0.16),
      color: safeColor(clasps.color, fallback.clasps.color),
      metallic: clampNumber(clasps.metallic, fallback.clasps.metallic, 0, 1),
      roughness: clampNumber(clasps.roughness, fallback.clasps.roughness, 0, 1),
      spread: clampNumber(clasps.spread, fallback.clasps.spread, 0.05, 0.8),
    },
    straps: {
      enabled: straps.enabled === true,
      width: clampNumber(straps.width, fallback.straps.width, 0.008, 0.12),
      color: safeColor(straps.color, fallback.straps.color),
      metallic: clampNumber(straps.metallic, fallback.straps.metallic, 0, 1),
    },
  };
}

function normalizeAttachment(input: unknown, index: number): CapeAttachmentPoint | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const role = ATTACHMENT_ROLES.includes(raw.role as CapeAttachmentRole) ? raw.role as CapeAttachmentRole : "custom";
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : `attachment-${index + 1}`;
  const nodeName = typeof raw.nodeName === "string" && raw.nodeName.trim() ? raw.nodeName.trim() : undefined;
  const defaultEdge = role === "leftShoulder" ? -1 : role === "rightShoulder" ? 1 : 0;
  return {
    id,
    role,
    label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 80) : undefined,
    ...(nodeName ? { nodeName } : {}),
    offset: vector3(raw.offset, [0, 0, 0], -2.5, 2.5),
    rotation: vector3(raw.rotation, [0, 0, 0], -360, 360),
    space: raw.space === "world" ? "world" : "local",
    edgePosition: clampNumber(raw.edgePosition, defaultEdge, -1.25, 1.25),
    weight: clampNumber(raw.weight, 1, 0.05, 3),
  };
}

function normalizeDecoration(input: unknown, index: number): CapeDecorationConfig | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const type = DECORATION_TYPES.includes(raw.type as CapeDecorationType) ? raw.type as CapeDecorationType : "ornament";
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : `decoration-${index + 1}`;
  const nodeName = typeof raw.nodeName === "string" && raw.nodeName.trim() ? raw.nodeName.trim() : undefined;
  return {
    id,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : type.replaceAll("_", " "),
    type,
    visible: raw.visible !== false,
    ...(nodeName ? { nodeName } : {}),
    offset: vector3(raw.offset, [0, 0.02, 0.05], -2.5, 2.5),
    rotation: vector3(raw.rotation, [0, 0, 0], -360, 360),
    scale: vector3(raw.scale, [1, 1, 1], 0.1, 4),
    color: safeColor(raw.color, "#c9a348"),
    metallic: clampNumber(raw.metallic, 0.75, 0, 1),
    roughness: clampNumber(raw.roughness, 0.35, 0, 1),
    size: clampNumber(raw.size, 0.07, 0.01, 0.5),
    count: Math.round(clampNumber(raw.count, 1, 1, 8)),
    spread: clampNumber(raw.spread, 0.2, 0, 1.5),
  };
}

function legacyAttachmentsToPoints(legacy: unknown): CapeAttachmentPoint[] | null {
  if (!legacy || typeof legacy !== "object") return null;
  const raw = legacy as CapeAttachmentsConfig;
  const points: CapeAttachmentPoint[] = [];
  const add = (role: CapeAttachmentRole, value: LegacyCapeAttachment | undefined, id: string, label: string) => {
    if (!value) return;
    if (!value.nodeName && !value.offset && !value.rotation) return;
    points.push({
      id,
      role,
      label,
      ...(value.nodeName ? { nodeName: value.nodeName } : {}),
      offset: value.offset ? vector3(value.offset, [0, 0, 0], -2.5, 2.5) : [0, 0, 0],
      rotation: value.rotation ? vector3(value.rotation, [0, 0, 0], -360, 360) : [0, 0, 0],
      space: "local",
      edgePosition: role === "leftShoulder" ? -1 : role === "rightShoulder" ? 1 : 0,
      weight: 1,
    });
  };
  add("upperBack", raw.upperBack, "attachment-back", "Upper back");
  add("leftShoulder", raw.leftShoulder, "attachment-left", "Left shoulder");
  add("rightShoulder", raw.rightShoulder, "attachment-right", "Right shoulder");
  return points.length ? points : null;
}

type LegacyCapeCapablePart = {
  capeDesign?: unknown;
  capeTopWidth?: number;
  capeBottomWidth?: number;
  capeLength?: number;
  capeShoulderCoverage?: number;
  capeFoldIntensity?: number;
  curvature?: number;
  capeTopHorizontalCurvature?: number;
  capeTopVerticalCurvature?: number;
  capeCenterHorizontalCurvature?: number;
  capeCenterVerticalCurvature?: number;
  capeBottomHorizontalCurvature?: number;
  capeBottomVerticalCurvature?: number;
  capeAttachments?: unknown;
  material?: { color?: string; secondaryColor?: string; roughness?: number; metallic?: number; opacity?: number; textureId?: string };
};

/**
 * Normalize a saved cape part into the modular design. Legacy flat fields are
 * used when the nested design is missing, so existing Hall records keep the
 * same silhouette, attachment anchors, transforms and colors.
 */
export function normalizeCapeDesign(part?: LegacyCapeCapablePart | null): CapeDesignConfig {
  const base = createDefaultCapeDesign();
  const legacyShape: Partial<CapeShapeConfig> | null = part ? {
    topWidth: part.capeTopWidth,
    bottomWidth: part.capeBottomWidth,
    length: part.capeLength,
    curvature: part.curvature,
    foldIntensity: part.capeFoldIntensity,
    topHorizontalCurvature: part.capeTopHorizontalCurvature,
    topVerticalCurvature: part.capeTopVerticalCurvature,
    centerHorizontalCurvature: part.capeCenterHorizontalCurvature,
    centerVerticalCurvature: part.capeCenterVerticalCurvature,
    bottomHorizontalCurvature: part.capeBottomHorizontalCurvature,
    bottomVerticalCurvature: part.capeBottomVerticalCurvature,
  } as Partial<CapeShapeConfig> : null;
  const legacyColors = part?.material;
  if (legacyColors?.color) base.layers[0].color = safeColor(legacyColors.color, base.layers[0].color);
  if (legacyColors?.secondaryColor) base.layers[1].color = safeColor(legacyColors.secondaryColor, base.layers[1].color);
  if (typeof legacyColors?.roughness === "number") base.layers[0].roughness = clampNumber(legacyColors.roughness, base.layers[0].roughness, 0, 1);
  if (typeof legacyColors?.metallic === "number") base.layers[0].metallic = clampNumber(legacyColors.metallic, base.layers[0].metallic, 0, 1);
  if (typeof legacyColors?.opacity === "number") base.layers[0].opacity = clampNumber(legacyColors.opacity, base.layers[0].opacity, 0.05, 1);
  if (legacyColors?.textureId) base.layers[0].textureId = legacyColors.textureId;
  base.shape = normalizeShape(legacyShape, base.shape);
  if (typeof part?.capeShoulderCoverage === "number") {
    base.shoulders.coverage = clampNumber(part.capeShoulderCoverage, base.shoulders.coverage, 0, 1.25);
  }
  const legacyPoints = legacyAttachmentsToPoints(part?.capeAttachments);
  if (legacyPoints) base.attachments = legacyPoints;

  const raw = part?.capeDesign && typeof part.capeDesign === "object" ? part.capeDesign as Record<string, unknown> : null;
  if (!raw) {
    // Legacy saved capes were rendered as one closed fabric shell. Keep that
    // exact one-layer construction so old configurations and diagnostics do
    // not silently gain extra simulated meshes until a second layer is added.
    base.layers = [base.layers[0]];
    return base;
  }
  const shape = normalizeShape(raw.shape, base.shape);
  const physics = normalizePhysics(raw.physics, base.physics);
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : null;
  let layers = base.layers;
  if (rawLayers && rawLayers.length) {
    const normalized = rawLayers.slice(0, 10).map((layer, index) => normalizeLayer(layer, index, base.layers[index] ?? { role: index === 0 ? "outer" : "secondary" }));
    const hasOuter = normalized.some(layer => layer.role === "outer");
    if (!hasOuter) normalized.unshift(normalizeLayer(base.layers[0], 0));
    layers = normalized;
  }
  const normalizedAttachments = Array.isArray(raw.attachments)
    ? raw.attachments.map(normalizeAttachment).filter((item): item is CapeAttachmentPoint => Boolean(item)).slice(0, 12)
    : base.attachments;
  const decorations = Array.isArray(raw.decorations)
    ? raw.decorations.map(normalizeDecoration).filter((item): item is CapeDecorationConfig => Boolean(item)).slice(0, 24)
    : [];
  return {
    version: CAPE_DESIGN_VERSION,
    ...(typeof raw.preset === "string" && raw.preset ? { preset: raw.preset.slice(0, 60) } : base.preset ? { preset: base.preset } : {}),
    shape,
    layers,
    border: normalizeBorder(raw.border, base.border),
    shoulders: normalizeShoulders(raw.shoulders ?? base.shoulders),
    physics,
    attachments: normalizedAttachments.length ? normalizedAttachments : defaultCapeAttachments(),
    decorations,
    wrap: normalizeWrap(raw.wrap, base.wrap),
  };
}

/** Keep legacy flat fields in sync for older readers while new fields stay authoritative. */
export function syncLegacyCapeFields(design: CapeDesignConfig): Record<string, unknown> {
  const outer = design.layers.find(layer => layer.role === "outer") ?? design.layers[0];
  const lining = design.layers.find(layer => layer.role === "lining");
  const attach = (role: CapeAttachmentRole): LegacyCapeAttachment | undefined => {
    const point = design.attachments.find(item => item.role === role);
    if (!point) return undefined;
    return {
      ...(point.nodeName ? { nodeName: point.nodeName } : {}),
      offset: [...(point.offset ?? [0, 0, 0])] as CapeVector3,
      rotation: [...(point.rotation ?? [0, 0, 0])] as CapeVector3,
    };
  };
  return {
    capeTopWidth: design.shape.topWidth,
    capeBottomWidth: design.shape.bottomWidth,
    capeLength: design.shape.length,
    capeShoulderCoverage: design.shoulders.coverage,
    capeFoldIntensity: design.shape.foldIntensity,
    curvature: design.shape.curvature,
    capeTopHorizontalCurvature: design.shape.topHorizontalCurvature,
    capeTopVerticalCurvature: design.shape.topVerticalCurvature,
    capeCenterHorizontalCurvature: design.shape.centerHorizontalCurvature,
    capeCenterVerticalCurvature: design.shape.centerVerticalCurvature,
    capeBottomHorizontalCurvature: design.shape.bottomHorizontalCurvature,
    capeBottomVerticalCurvature: design.shape.bottomVerticalCurvature,
    capeAttachments: {
      ...(attach("upperBack") ? { upperBack: attach("upperBack") } : {}),
      ...(attach("leftShoulder") ? { leftShoulder: attach("leftShoulder") } : {}),
      ...(attach("rightShoulder") ? { rightShoulder: attach("rightShoulder") } : {}),
    },
    material: {
      color: outer?.color ?? design.border.color,
      secondaryColor: lining?.color ?? outer?.color ?? design.border.color,
      roughness: outer?.roughness ?? 0.9,
      metallic: outer?.metallic ?? 0,
      opacity: outer?.opacity ?? 1,
      textureId: outer?.textureId ?? "fabric",
    },
    capeDesign: cloneValue(design),
  };
}

export function getCapeDesignPresets(): CapePresetDefinition[] {
  const base = () => createDefaultCapeDesign();
  const classic = base();
  classic.preset = "classic-long";
  classic.shape = { ...classic.shape, silhouette: "classic", topWidth: 1.02, bottomWidth: 1.62, length: 1.38, curvature: 0.5, foldIntensity: 1.1 };
  classic.layers[0].color = "#14151a";
  classic.layers[1].color = "#5c0f17";

  const shortCape = base();
  shortCape.preset = "short-cape";
  shortCape.shape = { ...shortCape.shape, silhouette: "short", topWidth: 0.98, bottomWidth: 1.34, length: 0.58, curvature: 0.36, foldIntensity: 0.9 };
  shortCape.shoulders.enabled = true;
  shortCape.shoulders.style = "mantle";
  shortCape.shoulders.coverage = 0.7;

  const wideCape = base();
  wideCape.preset = "wide-cape";
  wideCape.shape = { ...wideCape.shape, silhouette: "wide", topWidth: 1.18, bottomWidth: 2.35, length: 1.25, curvature: 0.62, foldIntensity: 1.25 };
  wideCape.border.enabled = true;
  wideCape.border.color = "#d4b15a";
  wideCape.border.width = 0.06;

  const splitCape = base();
  splitCape.preset = "split-cape";
  splitCape.shape = { ...splitCape.shape, silhouette: "split", topWidth: 1.05, bottomWidth: 1.9, length: 1.35, splitCount: 1, splitDepth: 0.62, splitStart: 0.42, foldIntensity: 1.15 };
  splitCape.layers[1].color = "#7d1220";

  const pointedCape = base();
  pointedCape.preset = "pointed-cape";
  pointedCape.shape = { ...pointedCape.shape, silhouette: "pointed", topWidth: 1.02, bottomWidth: 1.8, length: 1.3, points: 1, pointDepth: 0.45, foldIntensity: 1.0 };

  const layeredCape = base();
  layeredCape.preset = "layered-cape";
  layeredCape.shape = { ...layeredCape.shape, silhouette: "layered", topWidth: 1.04, bottomWidth: 1.72, length: 1.22, foldIntensity: 1.15 };
  layeredCape.layers.push(
    { ...cloneValue(DEFAULT_OUTER_LAYER), id: "inner-panel", name: "Internal long panel", role: "internal", color: "#3a0b12", widthScale: 0.76, lengthScale: 1.12, separation: 0.025, offset: [0, 0, 0.04], thickness: 0.01 },
    { ...cloneValue(DEFAULT_LINING_LAYER), id: "side-tail-left", name: "Left layered tail", role: "secondary", color: "#8b1520", widthScale: 0.42, lengthScale: 1.2, separation: 0.045, offset: [-0.72, -0.04, 0.05], thickness: 0.008 },
  );
  layeredCape.border.enabled = true;
  layeredCape.border.color = "#b08a3d";
  layeredCape.border.width = 0.05;
  layeredCape.shoulders.enabled = true;
  layeredCape.shoulders.style = "layered";
  layeredCape.shoulders.rise = 0.2;

  const mantleCape = base();
  mantleCape.preset = "mantle-cape";
  mantleCape.shape = { ...mantleCape.shape, silhouette: "classic", topWidth: 1.12, bottomWidth: 1.7, length: 0.92, curvature: 0.56, foldIntensity: 1.1 };
  mantleCape.shoulders = {
    ...mantleCape.shoulders,
    enabled: true, style: "mantle", coverage: 0.92, widthExtension: 0.48, rise: 0.28,
    collar: { ...mantleCape.shoulders.collar, enabled: true, height: 0.16 },
    clasps: { ...mantleCape.shoulders.clasps, enabled: true, count: 2, size: 0.065 },
    straps: { ...mantleCape.shoulders.straps, enabled: true },
  };
  mantleCape.border.enabled = true;

  const complex = base();
  complex.preset = "complex-multipanel";
  complex.shape = {
    ...complex.shape, silhouette: "torn", topWidth: 1.05, bottomWidth: 2.05, length: 1.45,
    curvature: 0.66, foldIntensity: 1.5, splitCount: 3, splitDepth: 0.58, splitStart: 0.38,
    points: 3, pointDepth: 0.42, scallopCount: 5, scallopDepth: 0.18, asymmetry: 0.28,
    tornEdges: true, tornAmount: 0.48, sideExtension: 0.42, layeredTails: 0, panels: 4,
  };
  complex.layers[0].color = "#131318";
  complex.layers[1].color = "#7c0f1c";
  complex.layers.push(
    { ...cloneValue(DEFAULT_OUTER_LAYER), id: "internal-rag", name: "Torn internal panel", role: "internal", color: "#2a161b", widthScale: 0.78, lengthScale: 1.08, separation: 0.02, thickness: 0.01, offset: [0, -0.03, 0.035], normalStrength: 0.5 },
    { ...cloneValue(DEFAULT_OUTER_LAYER), id: "secondary-left", name: "Left layered panel", role: "secondary", color: "#1b1c24", widthScale: 0.46, lengthScale: 1.15, separation: 0.04, thickness: 0.008, offset: [-0.66, -0.04, 0.055] },
    { ...cloneValue(DEFAULT_LINING_LAYER), id: "secondary-right", name: "Right lining tail", role: "secondary", color: "#a91627", widthScale: 0.44, lengthScale: 1.28, separation: 0.06, thickness: 0.006, offset: [0.66, -0.05, 0.07] },
  );
  complex.border = { ...complex.border, enabled: true, color: "#c9a348", secondaryColor: "#5d4318", width: 0.05, pattern: "double", edgeSides: "all" };
  complex.shoulders = {
    ...complex.shoulders,
    enabled: true, style: "layered", coverage: 1.02, widthExtension: 0.62, rise: 0.34,
    color: "#181920", secondaryColor: "#8f1322",
    left: { enabled: true, scale: [1.18, 1.08, 1.2], offset: [-0.04, 0.02, 0], rotation: [0, 0, 18] },
    right: { enabled: true, scale: [1.18, 1.08, 1.2], offset: [0.04, 0.02, 0], rotation: [0, 0, -18] },
    collar: { enabled: true, height: 0.22, thickness: 0.065, color: "#15161c", roughness: 0.6, metallic: 0.25 },
    clasps: { enabled: true, count: 4, size: 0.075, color: "#b58a3b", metallic: 0.9, roughness: 0.28, spread: 0.34 },
    straps: { enabled: true, width: 0.055, color: "#2b1a15", metallic: 0.15 },
  };
  complex.physics = { ...complex.physics, weight: 1.18, stiffness: 0.94, damping: 3.1, windResponse: 1.35, gravity: 1.06, runResponse: 1.2, flightResponse: 1.45, turnResponse: 1.25, idleMovement: 1.2, maxStretch: 1.04 };
  complex.decorations = [
    { id: "deco-clasp-1", name: "Shoulder clasp left", type: "brooch", visible: true, nodeName: "chest", offset: [-0.27, 0.14, 0.16], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#c9a348", metallic: 0.9, roughness: 0.28, size: 0.085, count: 1, spread: 0 },
    { id: "deco-clasp-2", name: "Shoulder clasp right", type: "clasp", visible: true, nodeName: "chest", offset: [0.27, 0.14, 0.16], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#c9a348", metallic: 0.9, roughness: 0.28, size: 0.085, count: 1, spread: 0 },
    { id: "deco-chain-1", name: "Chest chain", type: "chain", visible: true, nodeName: "chest", offset: [0, 0.13, 0.165], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#8b7446", metallic: 0.85, roughness: 0.34, size: 0.025, count: 5, spread: 0.42 },
    { id: "deco-spikes-1", name: "Shoulder spikes", type: "spike", visible: true, nodeName: "shoulder.L", offset: [0.02, 0.06, 0], rotation: [0, 0, -24], scale: [1, 1, 1], color: "#737b88", metallic: 0.9, roughness: 0.3, size: 0.12, count: 3, spread: 0.14 },
    { id: "deco-spikes-2", name: "Shoulder spikes right", type: "spike", visible: true, nodeName: "shoulder.R", offset: [-0.02, 0.06, 0], rotation: [0, 0, 24], scale: [1, 1, 1], color: "#737b88", metallic: 0.9, roughness: 0.3, size: 0.12, count: 3, spread: 0.14 },
    { id: "deco-strap-1", name: "Back harness strap", type: "strap", visible: true, nodeName: "chest", offset: [0, 0.06, 0.07], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#2b1a15", metallic: 0.1, roughness: 0.7, size: 0.16, count: 1, spread: 0 },
  ];
  complex.attachments = defaultCapeAttachments().map(point => (
    point.role === "upperBack"
      ? { ...point, nodeName: "chest", offset: [0, 0.08, 0.04], rotation: [0.04, 0, 0] }
      : { ...point, offset: [0, 0.03, 0] }
  ));

  return [
    { id: "classic-long", label: "Classic long cape", description: "Long single-panel cape with deep folds and a fitted upper edge.", design: classic },
    { id: "short-cape", label: "Short cape", description: "Compact shoulder cape with a small mantle.", design: shortCape },
    { id: "wide-cape", label: "Wide cape", description: "Broad dramatic flare with a contrasting border.", design: wideCape },
    { id: "split-cape", label: "Split cape", description: "Center-split lower silhouette for movement and legs.", design: splitCape },
    { id: "pointed-cape", label: "Pointed cape", description: "Pointed hem with a longer center point.", design: pointedCape },
    { id: "layered-cape", label: "Layered cape", description: "Outer fabric plus internal panel and side tail.", design: layeredCape },
    { id: "mantle-cape", label: "Mantle-style cape", description: "Shoulder mantle, collar, clasps and short body.", design: mantleCape },
    { id: "complex-multipanel", label: "Complex multi-panel cape", description: "Torn layered panels, raised shoulders, trim, clasps, chains and spikes.", design: complex },
  ];
}

export function applyCapePreset(current: CapeDesignConfig, presetId: string): CapeDesignConfig {
  const preset = getCapeDesignPresets().find(item => item.id === presetId);
  if (!preset) return normalizeCapeDesign({ capeDesign: current });
  // Preserve stable component IDs where possible while replacing the structural design.
  return cloneValue(preset.design);
}

/** Default values for section-level reset actions in the editor. */
export const CAPE_SECTION_DEFAULTS = {
  shape: DEFAULT_CAPE_SHAPE,
  border: DEFAULT_CAPE_BORDER,
  shoulders: DEFAULT_CAPE_SHOULDERS,
  physics: DEFAULT_CAPE_PHYSICS,
  outerLayer: DEFAULT_OUTER_LAYER,
  liningLayer: DEFAULT_LINING_LAYER,
  wrap: DEFAULT_CAPE_WRAP,
} as const;
