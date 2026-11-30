
"use client";

import { AnimatePresence, motion } from "framer-motion";

type CombatPopupProps = {
    value: number | null | undefined;
    type: "damage" | "heal" | "fatigue" | null;
    isSkipped?: boolean;
};

const popupStyles = {
    damage: {
        color: "text-red-500",
        format: (value: number) => `(-${value} HP)`,
    },
    heal: {
        color: "text-emerald-400",
        format: (value: number) => `(+${value} HP)`,
    },
    fatigue: {
        color: "text-orange-400",
        format: (value: number) => `(+${value} FAT)`,
    },
};

export default function CombatPopup({
    value,
    type,
    isSkipped = false,
}: CombatPopupProps) {
    if (!type || value == null || value <= 0) return null;

    const style = popupStyles[type];

    return (
        <AnimatePresence>
            {value != null && value > 0 && (
                <motion.span
                    key={type}
                    initial={{ opacity: 0, y: 10, scale: 0.5 }}
                    animate={{ opacity: 1, y: -10, scale: 1 }}
                    exit={{ opacity: 0, y: -35, scale: 0.8 }}
                    transition={{ duration: isSkipped ? 0 : 1 }}
                    className={`pointer-events-none absolute left-1/2 z-[40] -translate-x-1/2 whitespace-nowrap text-[9px] font-black drop-shadow-md sm:text-xs ${style.color}`}
                >
                    {style.format(value)}
                </motion.span>
            )}
        </AnimatePresence>
    );
}
