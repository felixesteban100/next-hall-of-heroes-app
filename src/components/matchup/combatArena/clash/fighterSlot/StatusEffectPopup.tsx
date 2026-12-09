
"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { StatusEffect } from "@/lib/matchup/combat/types/types";

interface StatusEffectPopupProps {
    statuses?: StatusEffect[];
    removedStatuses?: StatusEffect[];
    eventId?: number;
    isSkipped?: boolean;
}

const STATUS_STYLES: Record<string, string> = {
    stun: "border-purple-300 bg-purple-600 text-white",
    burn: "border-orange-300 bg-orange-600 text-white",
    poison: "border-green-300 bg-green-600 text-white",
    freeze: "border-cyan-300 bg-cyan-600 text-white",
    bleed: "border-red-300 bg-red-600 text-white",
    shield: "border-blue-300 bg-blue-600 text-white",
    focus: "border-green-200 bg-green-500 text-black",
    regen: "border-emerald-300 bg-emerald-600 text-white",
    stun_immune: "border-indigo-300 bg-indigo-600 text-white",
};

export default function StatusEffectPopup({
    statuses = [],
    removedStatuses = [],
    eventId,
    isSkipped = false,
}: StatusEffectPopupProps) {
    return (
        <div className="pointer-events-none absolute -right-2 top-2 z-[45] flex flex-col items-end gap-1">
            <AnimatePresence>
                {statuses.map((effect, index) => (
                    <motion.div
                        key={`${eventId}-applied-${effect.id}`}
                        initial={{ opacity: 0, x: -12, scale: 0.7 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, x: -8, scale: 0.8 }}
                        transition={{
                            duration: isSkipped ? 0 : 0.3,
                            delay: isSkipped ? 0 : index * 0.06,
                        }}
                        className={`
                            rounded-md border px-2 py-1
                            text-[8px] font-black uppercase tracking-wide
                            shadow-lg backdrop-blur-sm sm:text-[10px]
                            ${STATUS_STYLES[effect.type] ??
                            "border-white/20 bg-black/80 text-white"}
                        `}
                    >
                        {effect.name}
                    </motion.div>
                ))}

                {removedStatuses.map((effect, index) => (
                    <motion.div
                        key={`${eventId}-removed-${effect.id}`}
                        initial={{ opacity: 0, x: -12, scale: 0.7 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, x: -8, scale: 0.8 }}
                        transition={{
                            duration: isSkipped ? 0 : 0.3,
                            delay: isSkipped
                                ? 0
                                : (statuses.length + index) * 0.06,
                        }}
                        className="
                            rounded-md border border-white/20
                            bg-zinc-800/90 px-2 py-1
                            text-[8px] font-black uppercase tracking-wide
                            text-zinc-300 shadow-lg backdrop-blur-sm
                            sm:text-[10px]
                        "
                    >
                        <span className="mr-1 text-zinc-500">REMOVED</span>
                        <span className="line-through">{effect.name}</span>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}
