export type PowerBehaviorId =
    | "direct-attack"
    | "projectile"
    | "area-explosion"
    | "dash"
    | "jump"
    | "flight"
    | "grab-throw"
    | "defensive-shield"
    | "damage-over-time"
    | "restraint"
    | "healing"
    | "battlefield-barrier"
    | "beam"
    | "cone-attack"
    | "chain-attack"
    | "multi-hit"
    | "knockback"
    | "pull"
    | "teleport"
    | "counter"
    | "damage-reflection"
    | "life-drain"
    | "ally-buff"
    | "enemy-debuff"
    | "stealth"
    | "cleanse"
    | "revive"
    | "summon"
    | "trap-zone"
    | "aura"
    | "transformation"
    | "scan";

export type PowerBehaviorPreset = {
    id: PowerBehaviorId;
    name: string;
    description: string;
    role: "Offensive" | "Defensive" | "Control" | "Utility";
    mechanic: "elasticity" | "energy-projection" | "force-field" | "flight" | "teleport" | "strength" | "restraint" | "healing" | "generic";
    motion: "strike" | "grab" | "whip" | "leap" | "extend" | "pull" | "sweep" | "guard" | "project";
    bodyPart: "left-arm" | "right-arm" | "both-arms" | "left-leg" | "right-leg" | "both-legs" | "torso" | "whole-body";
    targetType: "Self" | "Single Target" | "Area of Effect (AoE)" | "Single Target / AoE" | "Self / AoE";
    range: "Self" | "Touch" | "Melee" | "Ranged" | "Global";
    note: string;
};

export const POWER_BEHAVIOR_LIBRARY: PowerBehaviorPreset[] = [
    { id: "direct-attack", name: "Direct Attack", description: "A close-range physical or energy strike against one target.", role: "Offensive", mechanic: "strength", motion: "strike", bodyPart: "right-arm", targetType: "Single Target", range: "Melee", note: "Combat Resolution applies the action's damage once; animation may contain multiple visual strikes." },
    { id: "projectile", name: "Projectile", description: "Launch a moving attack toward a selected target.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", targetType: "Single Target", range: "Ranged", note: "Projectile travel and impact visuals are presentation; the action owns the hit result." },
    { id: "area-explosion", name: "Area Explosion", description: "Resolve an attack against eligible targets around a chosen location.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "both-arms", targetType: "Area of Effect (AoE)", range: "Ranged", note: "Target selection and maxTargets remain explicit action settings." },
    { id: "dash", name: "Dash", description: "Move the acting character rapidly to a legal destination.", role: "Utility", mechanic: "teleport", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Global", note: "Must use battlefield movement validation; never place a unit on an occupied hex." },
    { id: "jump", name: "Jump", description: "Leap through a legal battlefield path to a reachable destination.", role: "Utility", mechanic: "strength", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Global", note: "Movement is validated and resolved by the battlefield; the jump arc is character choreography." },
    { id: "flight", name: "Flight", description: "Enable aerial movement or a flight state.", role: "Utility", mechanic: "flight", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Movement state belongs to the action behavior, not decorative effects." },
    { id: "grab-throw", name: "Grab & Throw", description: "Grab a valid target and move or throw it to a legal destination.", role: "Control", mechanic: "strength", motion: "grab", bodyPart: "both-arms", targetType: "Single Target", range: "Melee", note: "Validate target and landing hex; resolve damage/status once through Combat Resolution." },
    { id: "defensive-shield", name: "Defensive Shield", description: "Create a defensive state that mitigates incoming damage.", role: "Defensive", mechanic: "force-field", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Shield visuals do not independently reduce damage; the combat outcome owns mitigation." },
    { id: "damage-over-time", name: "Damage Over Time", description: "Apply a defined damage status over subsequent turns.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", targetType: "Single Target", range: "Ranged", note: "Status duration and tick resolution belong to Combat Resolution." },
    { id: "restraint", name: "Restraint", description: "Restrict a target's movement or actions with a control effect.", role: "Control", mechanic: "restraint", motion: "grab", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Use explicit status-effect definitions and durations." },
    { id: "healing", name: "Healing", description: "Restore health to a valid ally or self.", role: "Utility", mechanic: "healing", motion: "guard", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Healing amount is resolved once; animation and glow are presentation only." },
    { id: "battlefield-barrier", name: "Battlefield Barrier", description: "Create a temporary barrier or controlled zone on selected hexes.", role: "Control", mechanic: "force-field", motion: "extend", bodyPart: "both-arms", targetType: "Area of Effect (AoE)", range: "Global", note: "The gameplay barrier must be represented in battlefield state; VFX alone cannot block movement." },
    { id: "beam", name: "Energy Beam", description: "A sustained or focused line attack.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Beam travel is presentation; resolve its target damage once." },
    { id: "cone-attack", name: "Cone Attack", description: "An attack that affects eligible enemies in a forward cone.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "both-arms", targetType: "Area of Effect (AoE)", range: "Ranged", note: "Requires directional cone targeting in the battlefield before it can be considered fully playable." },
    { id: "chain-attack", name: "Chain Attack", description: "An attack that jumps between multiple valid targets.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", targetType: "Single Target / AoE", range: "Ranged", note: "Each target must be selected or deterministically chained; Combat Resolution owns each hit." },
    { id: "multi-hit", name: "Multi-Hit Combo", description: "A sequence of rapid strikes against one target.", role: "Offensive", mechanic: "strength", motion: "strike", bodyPart: "both-arms", targetType: "Single Target", range: "Melee", note: "Animation may show several strikes; damage count must be explicitly configured and resolved once per intended hit." },
    { id: "knockback", name: "Knockback", description: "Push a target away from the acting character.", role: "Control", mechanic: "strength", motion: "sweep", bodyPart: "both-arms", targetType: "Single Target", range: "Melee", note: "Requires battlefield position state and occupied-hex validation for displacement." },
    { id: "pull", name: "Pull", description: "Draw a target toward the acting character or a chosen hex.", role: "Control", mechanic: "strength", motion: "pull", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Requires battlefield position state and occupied-hex validation for displacement." },
    { id: "teleport", name: "Teleport", description: "Relocate the acting character to a legal destination hex.", role: "Utility", mechanic: "teleport", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Global", note: "Requires destination selection and legal-hex validation; never overlap occupied units." },
    { id: "counter", name: "Counterattack", description: "Prepare a response that triggers when a valid attack is received.", role: "Defensive", mechanic: "strength", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Requires a trigger/reaction window in the combat turn system." },
    { id: "damage-reflection", name: "Damage Reflection", description: "Reflect a defined portion of incoming damage.", role: "Defensive", mechanic: "force-field", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Reflection must be resolved by Combat Resolution and protected against recursive reflection." },
    { id: "life-drain", name: "Life Drain", description: "Damage an enemy and restore health to the user based on the resolved damage.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", targetType: "Single Target", range: "Ranged", note: "Healing amount should derive from actual damage dealt, not attempted damage." },
    { id: "ally-buff", name: "Ally Buff", description: "Apply one or more beneficial status effects to an ally.", role: "Utility", mechanic: "generic", motion: "guard", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Configure action-specific status effects; Combat Resolution applies them." },
    { id: "enemy-debuff", name: "Enemy Debuff", description: "Apply one or more weakening status effects to an enemy.", role: "Control", mechanic: "restraint", motion: "project", bodyPart: "right-arm", targetType: "Single Target", range: "Ranged", note: "Configure action-specific status effects; Combat Resolution applies them." },
    { id: "stealth", name: "Stealth", description: "Make the user harder or impossible to target for a limited duration.", role: "Utility", mechanic: "generic", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Requires targeting rules to honor stealth/untargetable status." },
    { id: "cleanse", name: "Cleanse", description: "Remove specified negative status effects from an ally or self.", role: "Utility", mechanic: "healing", motion: "guard", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Requires explicit status-removal resolution; a visual cleanse alone is not gameplay." },
    { id: "revive", name: "Revive Ally", description: "Restore a defeated ally to the battlefield.", role: "Utility", mechanic: "healing", motion: "guard", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Requires ally-revival rules, revive limits, and a valid defeated target." },
    { id: "summon", name: "Summon", description: "Create or call a controllable or temporary unit.", role: "Utility", mechanic: "generic", motion: "project", bodyPart: "both-arms", targetType: "Self", range: "Global", note: "Requires summon entity lifecycle, team slots, turn order, and cleanup rules." },
    { id: "trap-zone", name: "Trap Zone", description: "Place a persistent hazard or trap on selected hexes.", role: "Control", mechanic: "restraint", motion: "project", bodyPart: "right-arm", targetType: "Area of Effect (AoE)", range: "Ranged", note: "Requires persistent hex occupancy/effect state and trigger resolution." },
    { id: "aura", name: "Aura", description: "Maintain an area effect around the user or an ally.", role: "Utility", mechanic: "force-field", motion: "guard", bodyPart: "whole-body", targetType: "Self / AoE", range: "Self", note: "Requires aura radius, duration, and per-turn recipient resolution." },
    { id: "transformation", name: "Transformation", description: "Change the user's combat form and apply defined form effects.", role: "Utility", mechanic: "generic", motion: "extend", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Requires a form-state system; this preset does not create a new 3D model by itself." },
    { id: "scan", name: "Scan / Reveal", description: "Reveal hidden enemies or expose a target's vulnerabilities.", role: "Utility", mechanic: "generic", motion: "project", bodyPart: "whole-body", targetType: "Single Target / AoE", range: "Global", note: "Requires reveal/visibility rules and target information permissions." },
];

export function getPowerBehavior(id?: string | null): PowerBehaviorPreset | undefined {
    return POWER_BEHAVIOR_LIBRARY.find(behavior => behavior.id === id);
}
