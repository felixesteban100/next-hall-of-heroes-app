import type { StatusEffectType } from "@/lib/matchup/combat/types/types";

export type {
    CharacterAppearanceConfig,
    CharacterAppearanceStatus,
    CharacterAppearanceSource,
    CharacterAttachmentPoint,
    CharacterPartGeometry,
    CharacterPartConfig,
    CharacterMaterialConfig,
    CharacterFaceConfig,
    CharacterHairConfig,
    CharacterOutfitConfig,
    CharacterArmorConfig,
    CharacterAccessoryConfig,
} from "./character-appearance";
import type { CharacterAppearanceConfig } from "./character-appearance";

export type SizeManipulationActionMode = "growth" | "shrinking";
export type SizeManipulationMode = "normal" | "growth" | "shrinking";

export type SizeManipulationConfig = {
    schemaVersion: 1;
    growthScale: number;
    shrinkingScale: number;
    transitionDurationMs: number;
};

export type CharacterSizeManipulationOverride = {
    schemaVersion: 1;
    powerId: number;
    growthScale?: number;
    shrinkingScale?: number;
    transitionDurationMs?: number;
};

export type CharacterModelConfig = {
    bodyType: "male" | "female";
    bodySize: "tiny" | "small" | "normal" | "large";
    proportions?: Partial<{
        overallBodyWidth: number;
        stature: number;
        torsoWidth: number;
        shoulderWidth: number;
        hipWidth: number;
        upperArmWidth: number;
        forearmWidth: number;
        thighWidth: number;
        lowerLegWidth: number;
        armLength: number;
        legLength: number;
        headSize: number;
        neckWidth: number;
        handSize: number;
        footSize: number;
    }>;
    floorOffset?: number;
};

export type CharacterAppearanceProfile = {
    build: "very_slim" | "slim" | "average" | "athletic" | "muscular" | "bulky" | "heavy" | "unknown";
    bodyFat: "very_low" | "low" | "average" | "high" | "very_high" | "unknown";
    muscleMass: "low" | "average" | "high" | "very_high" | "unknown";
    bodyFrame: "narrow" | "average" | "broad" | "unknown";
    stature: "very_short" | "short" | "average" | "tall" | "very_tall" | "unknown";
    shoulderShape: "narrow" | "average" | "broad" | "sloped" | "unknown";
    waistShape: "narrow" | "average" | "wide" | "unknown";
    hipShape: "narrow" | "average" | "wide" | "unknown";
    torsoShape: "short" | "average" | "long" | "barrel" | "tapered" | "unknown";
    legProportion: "short" | "average" | "long" | "unknown";
    armProportion: "short" | "average" | "long" | "unknown";
    headScale: "small" | "average" | "large" | "unknown";
    neckBuild: "thin" | "average" | "thick" | "unknown";
    handScale: "small" | "average" | "large" | "unknown";
    footScale: "small" | "average" | "large" | "unknown";
    limbDefinition: "soft" | "defined" | "highly_defined" | "unknown";
    anatomyType: "human" | "humanoid" | "alien" | "robotic" | "animal" | "hybrid" | "supernatural" | "unknown";
    specialFeatures: string[];
    anatomyNotes: string;
    confidence: number;
    source: "image_analysis" | "description" | "manual" | "mixed";
    status: "draft" | "approved" | "rejected";
    needsReview: boolean;
    reviewNotes?: string;
    generatedAt?: string;
    profileVersion: number;
};

export type Character = {
    _id: { $oid: string };
    id: number;
    name: string;
    slug: string;
    powerstats: {
        intelligence: number;
        strength: number;
        speed: number;
        durability: number;
        power: number;
        combat: number;
        total: number;
    };
    appearance: {
        gender: string;
        race: string;
        height: [string, string];
        weight: [string, string];
        eyeColor: string;
        hairColor: string;
        age: string;
        description: string;
    };
    biography: {
        fullName: string;
        alterEgos: string;
        aliases: string[];
        placeOfBirth: string;
        firstAppearance: string;
        publisher: string;
        alignment: string;
        origin: string;
    };
    work: {
        occupation: string;
        base: string;
    };
    connections: {
        groupAffiliation: (number | string)[];
        relatives: string;
        enemies: string[];
    };
    images: {
        xs: string;
        sm: string;
        md: string;
        lg: string;
    };
    powers: (number | string | { id?: number; name?: string })[];
    /** Authoritative ordered skill ID references from the shared skills collection. */
    skills?: (string | number | { skillId?: string | number; id?: string | number; slot?: number })[];
    class: number;
    logo: string;
    tier: number;
    weaknesses: string[];
    character_type: string; // anime, cartoon, comic, game, movie, novel, real, tv
    imageFocus: string;
    overall: number;
    /** Optional GLB model path served by the game frontend. */
    modelUrl?: string;
    /** Optional generic base-rig selection and body-size preset. */
    modelConfig?: CharacterModelConfig;
    /** Structured physical traits used to derive generic rig proportions. */
    appearanceProfile?: CharacterAppearanceProfile;
    /** Approved visual identity configuration; absent on legacy characters. */
    appearanceConfig?: CharacterAppearanceConfig;
    /** Optional character-specific Size Manipulation overrides keyed by assigned power. */
    sizeManipulationOverrides?: CharacterSizeManipulationOverride[];
}

export type Universe = {
    _id: { $oid: string };
    value: string;
    name: string;
    comics: string[];
    logo: string;
    id: number;
    description: string;
    background: string;
    type: string;
}

// export type Enemy = Omit<Character, "biography.publisher" | "connections" | "powers">[]
export type Enemy = { name: string, id: string, image: string, alignment: string, imageFocus: string }

export type CharacterWithJoinTeamUniversePowerEnemies = Omit<Character, "biography.publisher" | "connections" | "powers"> & {
    biography: {
        publisher: Omit<Universe, "teams">;
    };
    connections: {
        groupAffiliation: /* TeamWithJoinCharacterUniverse[] */ (Omit<Team, "universe"> | FallbackItem)[];
        relatives: string;
        enemies: (Enemy | FallbackItem)[]/* Enemy */;
    };
    powers: (Power | FallbackItem)[],
}

export type Team = {
    _id: string;
    id: number;
    name: string,
    value: string,
    description: string,
    // universe: { name: string, value: string, logo: string }, // OLD
    universe: number;
    logo: string,
    comics: string[]

    // Base Metadata
    leaders: (number | string)[]
    baseOfOperations?: string;
    alignment: "good" | "bad" | "neutral";
    status?: "active" | "disbanded" | "reformed";
    firstAppearance?: string; // e.g. "The Avengers #1 (Sept. 1963)" or "Ben 10: Alien Force S1E1"

    // Leadership & Relationships
    enemyTeamIds?: number[];
}

export type PowerStatusEffect = {
    type: StatusEffectType;
    duration: number;
    value: number;
};

type PowerTargetType = "Self" | "Single Target" | "Area of Effect (AoE)" | "Single Target / AoE" | "Self / AoE"

export type PowerActionMultiHitConfig = {
    hitCount: number;
    hitIntervalMs: number;
    damagePerHit: number[];
};

export type PowerActionExecution = {
    behaviorId?: import("@/lib/power-behaviors").PowerBehaviorId;
    mechanic: "elasticity" | "energy-projection" | "force-field" | "flight" | "teleport" | "strength" | "restraint" | "healing" | "generic";
    motion?: "strike" | "grab" | "whip" | "leap" | "extend" | "pull" | "sweep" | "guard" | "project";
    bodyPart?: "left-arm" | "right-arm" | "both-arms" | "left-leg" | "right-leg" | "both-legs" | "torso" | "whole-body";
    extensionMultiplier?: number;
    durationMs?: number;
    recoveryMs?: number;
    maxTargets?: number;
    multiHit?: PowerActionMultiHitConfig;
};

export type PowerVisualType = "beam" | "projectile" | "force-field" | "construct" | "chains" | "aura" | "shockwave" | "impact";
export type PowerVisualAnchor = "actor" | "eyes" | "head" | "left-hand" | "right-hand" | "target" | "impact" | "midpoint";
export type PowerVisualProfile = {
    id: string; name: string; type: PowerVisualType; primaryColor: string; secondaryColor: string;
    intensity: number; durationMs: number; shape?: "sphere" | "ring" | "disc" | "column" | "cube" | "links" | "custom";
    dimensions?: { width?: number; height?: number; depth?: number; radius?: number };
    animationCue?: "pulse" | "travel" | "expand" | "orbit" | "flicker" | "rise" | "fade";
    timing?: { startMs?: number; endMs?: number };
    origin?: { anchor?: PowerVisualAnchor; offset?: [number, number, number] };
    destination?: { anchor?: PowerVisualAnchor; offset?: [number, number, number] };
    modelUrl?: string;
};

export type PowerActionBalance = {
    damage?: number;
    energyCost?: number;
    cooldownSeconds?: number;
};

export type PowerAction = {
    id?: string;
    name: string;
    description: string;
    combatRole?: Exclude<PowerRole, "Hybrid / Versatile">;
    activationType?: "Instant" | "Action" | "Passive" | "Channeled";
    range?: "Self" | "Touch" | "Melee" | "Ranged" | "Global";
    targetType?: PowerTargetType;
    isDefault?: boolean;
    execution?: PowerActionExecution;
    /** Maps this action to Growth or Shrinking without changing its normal combat fields. */
    sizeManipulationMode?: SizeManipulationActionMode;
    visualProfileIds?: string[];
    visualProfiles?: PowerVisualProfile[];
    characterAnimation?: { cast?: string; movement?: string; recovery?: string };
    reactionAnimation?: string;
    impactPresentation?: string;
    soundCue?: string;
    /** Explicit action-level effects override parent effects; [] means no inherited effects. */
    statusEffects?: PowerStatusEffect[];
    /** Optional per-action balance overrides; missing fields fall back to parent values. */
    balance?: PowerActionBalance;
};

export type PowerRole =
    | "Offensive"      // Direct damage, attacks, and destructive blasts
    | "Defensive"      // Shields, barriers, durability, and damage mitigation
    | "Control"        // Crowd control, stuns, gravity/movement restriction, psychic locks
    | "Utility"        // Movement, sensing, crafting, healing, stealth, and non-combat support
    | "Hybrid / Versatile"; // Powers that shift equally between multiple roles (e.g., Energy Manipulation, Magic)

export type Power = {
    _id: string;
    id: number;
    name: string;
    value: string;
    img: string;
    description: string;
    score: number;
    tier: number;
    logo: string;
    activationType: "Instant" | "Action" | "Passive" | "Channeled";
    range: "Self" | "Touch" | "Melee" | "Ranged" | "Melee / Ranged" | "Global";
    targetType: PowerTargetType;
    duration: "Instantaneous" | "Timed" | "Persistent";
    combatRole: PowerRole
    actions?: PowerAction[]; // Optional list of specific moves
    /** Shared Size Manipulation defaults for this power. */
    sizeManipulation?: SizeManipulationConfig;

    // Energy and cooldown overrides
    energyCost?: number;
    cooldown?: number;

    statusEffects?: PowerStatusEffect[];
};

export interface FallbackItem {
    name: string;
    isFallback: true;
}

export type QueryOptions = {
    id?: number | { $in: number[] }
    name?: { $in: RegExp[] }
    "biography.fullName"?: { $in: RegExp[] }
    "biography.alignment"?: string;
    "biography.publisher.value"?: string;
    "connections.groupAffiliation.value"?: string | RegExp;
    "appearance.gender"?: string;
    "appearance.race"?: string | RegExp;
    "powers.value"?: string | RegExp;
};

export type CharacterOption = {
    id: number;
    name: string;
    slug: string;
    biography?: {
        fullName?: string;
        alterEgos?: string;
        aliases?: string[];
    };
    images: {
        md: string
    },
    imageFocus: string;
    synergyScore?: number; // ← new, 0 when no selected team
}
