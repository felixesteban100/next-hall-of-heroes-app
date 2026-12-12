export type PowerBehaviorId =
    | "direct-attack"
    | "projectile"
    | "area-explosion"
    | "dash"
    | "flight"
    | "grab-throw"
    | "defensive-shield"
    | "damage-over-time"
    | "restraint"
    | "healing"
    | "battlefield-barrier";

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
    { id: "flight", name: "Flight", description: "Enable aerial movement or a flight state.", role: "Utility", mechanic: "flight", motion: "leap", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Movement state belongs to the action behavior, not decorative effects." },
    { id: "grab-throw", name: "Grab & Throw", description: "Grab a valid target and move or throw it to a legal destination.", role: "Control", mechanic: "strength", motion: "grab", bodyPart: "both-arms", targetType: "Single Target", range: "Melee", note: "Validate target and landing hex; resolve damage/status once through Combat Resolution." },
    { id: "defensive-shield", name: "Defensive Shield", description: "Create a defensive state that mitigates incoming damage.", role: "Defensive", mechanic: "force-field", motion: "guard", bodyPart: "whole-body", targetType: "Self", range: "Self", note: "Shield visuals do not independently reduce damage; the combat outcome owns mitigation." },
    { id: "damage-over-time", name: "Damage Over Time", description: "Apply a defined damage status over subsequent turns.", role: "Offensive", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", targetType: "Single Target", range: "Ranged", note: "Status duration and tick resolution belong to Combat Resolution." },
    { id: "restraint", name: "Restraint", description: "Restrict a target's movement or actions with a control effect.", role: "Control", mechanic: "restraint", motion: "grab", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Use explicit status-effect definitions and durations." },
    { id: "healing", name: "Healing", description: "Restore health to a valid ally or self.", role: "Utility", mechanic: "healing", motion: "guard", bodyPart: "both-arms", targetType: "Single Target", range: "Ranged", note: "Healing amount is resolved once; animation and glow are presentation only." },
    { id: "battlefield-barrier", name: "Battlefield Barrier", description: "Create a temporary barrier or controlled zone on selected hexes.", role: "Control", mechanic: "force-field", motion: "extend", bodyPart: "both-arms", targetType: "Area of Effect (AoE)", range: "Global", note: "The gameplay barrier must be represented in battlefield state; VFX alone cannot block movement." },
];

export function getPowerBehavior(id?: string | null): PowerBehaviorPreset | undefined {
    return POWER_BEHAVIOR_LIBRARY.find(behavior => behavior.id === id);
}
