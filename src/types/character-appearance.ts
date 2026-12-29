/**
 * Versioned, character-specific visual configuration.
 *
 * This data is deliberately separate from CharacterAppearanceProfile:
 * the latter describes anatomy for inference, while this config describes
 * the actual visual parts/materials that a renderer can build or attach.
 */

export type CharacterAppearanceStatus = "draft" | "approved" | "rejected";
export type CharacterAppearanceSource =
    | "manual"
    | "reference_analysis"
    | "description"
    | "mixed";

export type CharacterAttachmentPoint =
    | "head"
    | "neck"
    | "chest"
    | "spine"
    | "left_shoulder"
    | "right_shoulder"
    | "left_upper_arm"
    | "right_upper_arm"
    | "left_forearm"
    | "right_forearm"
    | "left_hand"
    | "right_hand"
    | "waist"
    | "left_thigh"
    | "right_thigh"
    | "left_foot"
    | "right_foot";

import type { CapeDesignConfig } from "@/lib/cape-design";

export type CharacterPartGeometry =
    | "procedural"
    | "glb_asset"
    | "primitive"
    | "vfx";

export type CharacterCapeAnchorConfig = {
    /** Exact TransformNode/Bone name exposed by the loaded character rig. */
    nodeName?: string;
    /** Offset in the selected node's local coordinate space. */
    offset?: [number, number, number];
    rotation?: [number, number, number];
};

export type CharacterPartConfig = {
    /** Stable key within this character's appearance profile. */
    id: string;
    /** Renderer-owned geometry recipe or registered asset key. */
    assetId: string;
    geometry: CharacterPartGeometry;
    attachment: CharacterAttachmentPoint;
    /** Optional visible-surface parent. Bone mode preserves semantic rig attachment. */
    placement?: { mode: "bone" | "surface"; parentNodeName?: string };
    visible: boolean;
    /** Local transform relative to the attachment bone. */
    position?: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
    /** Independent skeleton anchors for the cape upper edge. Existing profiles fall back to semantic shoulder/chest nodes. */
    capeAttachments?: {
        upperBack?: CharacterCapeAnchorConfig;
        leftShoulder?: CharacterCapeAnchorConfig;
        rightShoulder?: CharacterCapeAnchorConfig;
    };
    /** Cape-specific cloth shaping controls. */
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
    /** Modular cape construction. Legacy flat cape fields remain supported. */
    capeDesign?: CapeDesignConfig;
    /** Runtime particle effect settings for renderer-supported VFX parts. */
    effect?: { kind: "fire" | "electricity" | "chaos_magic" | "invisibility"; intensity?: number; emissionRate?: number; minOpacity?: number; pulseSpeed?: number };
    material?: CharacterMaterialConfig;
};

export type CharacterMaterialConfig = {
    color?: string;
    secondaryColor?: string;
    metallic?: number;
    roughness?: number;
    opacity?: number;
    emissiveColor?: string;
    emissiveIntensity?: number;
    textureId?: string;
};

export type CharacterFaceConfig = {
    headShape?: "oval" | "round" | "square" | "long" | "heart" | "angular" | "custom";
    jawShape?: "soft" | "narrow" | "square" | "wide" | "angular" | "custom";
    eyeShape?: "round" | "almond" | "narrow" | "large" | "glowing" | "custom";
    eyeColor?: string;
    eyebrowStyle?: "thin" | "thick" | "arched" | "straight" | "none" | "custom";
    noseShape?: "small" | "straight" | "wide" | "aquiline" | "none" | "custom";
    mouthShape?: "neutral" | "wide" | "full" | "small" | "custom";
    facialHair?: "none" | "stubble" | "mustache" | "goatee" | "short_beard" | "full_beard" | "custom";
    skinColor?: string;
    /** Extra geometry parts allow distinctive non-human faces without forcing human anatomy. */
    details?: CharacterPartConfig[];
};

export type CharacterHairConfig = {
    style:
        | "none"
        | "bald"
        | "short"
        | "medium"
        | "long"
        | "ponytail"
        | "spiky"
        | "curly"
        | "mohawk"
        | "braided"
        | "tentacles"
        | "custom";
    color: string;
    secondaryColor?: string;
    length?: "none" | "short" | "medium" | "long";
    parts?: CharacterPartConfig[];
};

export type CharacterOutfitConfig = {
    top?: CharacterPartConfig;
    bottom?: CharacterPartConfig;
    footwear?: CharacterPartConfig;
    gloves?: CharacterPartConfig;
    /** Named costume pieces such as tunics, coats, dresses, uniforms, or bodysuits. */
    pieces?: CharacterPartConfig[];
};

export type CharacterArmorConfig = {
    helmet?: CharacterPartConfig;
    chest?: CharacterPartConfig;
    shoulders?: CharacterPartConfig[];
    arms?: CharacterPartConfig[];
    legs?: CharacterPartConfig[];
    shield?: CharacterPartConfig;
    pieces?: CharacterPartConfig[];
};

export type CharacterAccessoryConfig = {
    parts: CharacterPartConfig[];
};

export type CharacterAppearanceConfig = {
    /** Increment when the persisted shape changes incompatibly. */
    schemaVersion: 1;
    status: CharacterAppearanceStatus;
    source: CharacterAppearanceSource;
    /** Confidence is 0-100; low-confidence details should remain reviewable. */
    confidence: number;
    needsReview: boolean;
    reviewNotes?: string;
    referenceImages?: Array<{
        url: string;
        view?: "front" | "side" | "back" | "three_quarter" | "unknown";
        notes?: string;
    }>;
    face?: CharacterFaceConfig;
    hair?: CharacterHairConfig;
    outfit?: CharacterOutfitConfig;
    armor?: CharacterArmorConfig;
    accessories?: CharacterAccessoryConfig;
    /** Character-wide material overrides keyed by renderer material slot. */
    materials?: Record<string, CharacterMaterialConfig>;
    /** Additional renderer-specific parts for unusual anatomy or signature features. */
    customParts?: CharacterPartConfig[];
    updatedAt?: string;
};
