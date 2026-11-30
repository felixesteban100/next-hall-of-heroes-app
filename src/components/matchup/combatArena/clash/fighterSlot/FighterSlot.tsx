"use client"

import { AnimatePresence, motion } from "framer-motion";
import type { Power, PowerRole } from "@/types";
import type { CombatPhase } from "../types";
import { CharacterImage } from "@/components/shared/CharacterImage";
import { cn } from "@/lib/utils";
import { Skull } from "lucide-react";
import type { CombatFighter } from "@/lib/matchup/combat/types/types";
import PowerOverlay, { type CombatActionType, } from "@/components/shared/powerOverlay/PowerOverlay";
import FighterResourceBar from "@/components/matchup/combatArena/team/FighterResourceBar";
import CombatPopup from "./CombatPopup";
import StatusEffectPopup from "./StatusEffectPopup";
import type { StatusEffect } from "@/lib/matchup/combat/types/types";
import HitImpactOverlay from "./HitImpactOverlay";

interface FighterSlotProps {
    fighter?: CombatFighter;
    roleLabel: string;
    isTeamA: boolean;
    isKO?: boolean;
    action?: CombatActionType;
    showOverlay?: boolean;
    isDefender?: boolean;
    badgeColorClass?: string;
    activePower: Power | { name: string; combatRole: PowerRole } | undefined;
    damagePopup?: number | null;
    healPopup?: number | null;
    fatiguePopup?: number | null;
    prevHp?: number;
    phase: CombatPhase;
    isShielded?: boolean;
    isSkipped?: boolean;
    statusEventId?: number;
    statusPopups?: StatusEffect[];
    removedStatusPopups?: StatusEffect[];
}

export default function FighterSlot({ fighter, roleLabel, isTeamA, isKO = false, action, showOverlay = false, isDefender = false, badgeColorClass, activePower, damagePopup, healPopup, fatiguePopup, prevHp, phase, isShielded = false, isSkipped = false, statusPopups, statusEventId, removedStatusPopups }: FighterSlotProps) {
    if (!fighter) return <div className="w-full max-w-36" />;
    const isStunned =
        fighter.status?.some(
            (status) => status.type === "stun" && status.duration > 0
        ) ?? false;

    const teamTextClass = isTeamA ? "text-primary" : "text-secondary";

    const teamBorderClass = isTeamA
        ? "border-primary shadow-primary/40"
        : "border-secondary shadow-secondary/40";

    const showHitImpact = isDefender && phase >= 2 && (damagePopup ?? 0) > 0;
    const showKO = isKO && phase >= 3;

    const showDamagePopup = phase >= 2 && !isShielded;
    const showHealPopup = phase >= 2;
    const showFatiguePopup = phase >= 2 && !isDefender;

    return (
        <div className="relative flex w-full min-w-0 max-w-36 flex-col items-center gap-1.5 sm:gap-2">
            {/* Damage / Healing / Fatigue Popups */}
            <CombatPopup
                type={
                    showDamagePopup && damagePopup! > 0 ? "damage" :
                        showHealPopup && healPopup! > 0 ? "heal" :
                            showFatiguePopup && fatiguePopup! > 0 ? "fatigue" :
                                null
                }
                value={damagePopup ?? healPopup ?? fatiguePopup}
                isSkipped={isSkipped}
            />

            {/* Fighter Role */}
            <span className={cn("flex min-h-4 max-w-full items-center justify-center text-center", "text-[8px] font-black uppercase tracking-wider sm:text-[10px]", badgeColorClass ?? teamTextClass)}>
                {roleLabel}
            </span>

            {/* Character Image */}
            <div className="relative aspect-square w-full shrink-0 overflow-visible">
                <StatusEffectPopup
                    statuses={statusPopups}
                    removedStatuses={removedStatusPopups}
                    eventId={statusEventId}
                    isSkipped={isSkipped}
                />
                <div
                    className={cn(
                        "relative z-0 h-full w-full overflow-hidden rounded-lg border-2 shadow-md",
                        "transition-colors duration-300 sm:rounded-xl",
                        showKO
                            ? "border-white shadow-black/60"
                            : teamBorderClass
                    )}
                >
                    <motion.div
                        className="relative h-full w-full"
                        initial={{
                            filter: "grayscale(0%) contrast(100%)",
                        }}
                        animate={
                            showKO
                                ? {
                                    filter: "grayscale(100%) contrast(125%)",
                                }
                                : isStunned && !isSkipped
                                    ? {
                                        filter: [
                                            "saturate(100%)",
                                            "saturate(60%)",
                                            "saturate(100%)",
                                        ],
                                        x: [0, -2, 2, -2, 2, 0],
                                    }
                                    : {
                                        filter: "grayscale(0%) contrast(100%)",
                                        x: 0,
                                    }
                        }
                        transition={
                            isSkipped
                                ? { duration: 0 }
                                : isStunned && !showKO
                                    ? {
                                        duration: 1.8,
                                        repeat: Infinity,
                                        ease: "easeInOut",
                                    }
                                    : { duration: 0.35 }
                        }
                    >
                        <CharacterImage
                            src={fighter.image}
                            alt={fighter.name}
                            imageFocus={fighter.imageFocus}
                            height={500}
                            width={500}
                            fill
                            className="h-full w-full object-cover"
                        />
                    </motion.div>
                </div>

                {/* Power Overlay */}
                {showOverlay && !isDefender && action && (
                    <div className="pointer-events-none absolute inset-0 z-[15] overflow-visible">
                        <PowerOverlay
                            action={action}
                            powerName={activePower?.name}
                            side={isTeamA ? "left" : "right"}
                            visible={true}
                            isSkipped={isSkipped}
                        />
                    </div>
                )}

                {/* Impact Effect */}
                <HitImpactOverlay visible={showHitImpact} isSkipped={isSkipped} />

                {/* Knockout Overlay */}
                <AnimatePresence>
                    {showKO && (
                        <motion.div
                            key="ko-overlay"
                            initial={{
                                scale: 2.2,
                                opacity: 0,
                                rotate: -15,
                            }}
                            animate={{
                                scale: 0.95,
                                opacity: 1,
                                rotate: 0,
                            }}
                            exit={{ opacity: 0 }}
                            transition={
                                isSkipped
                                    ? { duration: 0 }
                                    : {
                                        type: "spring",
                                        stiffness: 300,
                                        damping: 20,
                                    }
                            }
                            className="absolute inset-0 z-[30] flex flex-col items-center justify-center rounded-lg bg-black/75 backdrop-blur-[2px]"
                        >
                            <Skull className="size-8 text-white/80 drop-shadow-[0_0_8px_rgba(251,146,60,0.8)] sm:size-10" />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            {/* Fighter Name */}
            <span
                title={fighter.name}
                className={cn(
                    "w-full min-w-0 truncate text-center",
                    "text-[10px] font-bold sm:text-xs",
                    teamTextClass
                )}
            >
                {fighter.name}
            </span>

            {/* Health Bar */}
            <div className="w-full min-w-0">
                <FighterResourceBar
                    size={128}
                    current={fighter.currentHp}
                    previous={prevHp}
                    max={fighter.maxHp}
                    label="HP"
                    variant={isTeamA ? "primary" : "secondary"}
                    colorMode="health"
                    hold={isDefender}
                    ready={phase >= 2}
                />
            </div>
        </div>
    );
}