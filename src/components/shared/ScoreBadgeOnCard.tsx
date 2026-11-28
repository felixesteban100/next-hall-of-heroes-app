
import {
    getCharacterThematicMix,
    getPowerThematicMix,
} from "@/lib/character_utils";

import {
    CharacterWithJoinTeamUniversePowerEnemies,
    Power,
} from "@/types";

import { AnimatePresence, motion } from "framer-motion";

type ScoreBadgeOnCardProps = {
    entity: CharacterWithJoinTeamUniversePowerEnemies | Power;
    score: number | string;
    side: "front" | "back";
    conditionToRender?: boolean;
    animate?: boolean;
};

export default function ScoreBadgeOnCard({
    entity,
    score,
    side,
    conditionToRender = true,
    animate = true,
}: ScoreBadgeOnCardProps) {
    const theme =
        "powerstats" in entity
            ? getCharacterThematicMix(entity)
            : getPowerThematicMix(entity);

    const isFront = side === "front";

    const textStr = String(score);
    const svgFontSize =
        textStr.length > 3 ? "38" :
            textStr.length > 2 ? "42" : "48";

    console.log(textStr.length)

    return (
        <AnimatePresence>
            {conditionToRender && (
                <motion.div
                    key={`score-badge-${entity.name}-${entity.id}`}
                    initial={
                        animate
                            ? {
                                opacity: 0,
                                scale: 0.15,
                                rotate: -35,
                                filter: "blur(8px)",
                            }
                            : false
                    }
                    animate={
                        animate
                            ? {
                                opacity: [0, 0.2, 0.05, 0.8, 1, 1],
                                scale: [0.15, 0.45, 0.65, 1.25, 0.9, 1],
                                rotate: [-35, -20, 10, -8, 4, 0],
                                filter: [
                                    "blur(8px)",
                                    "blur(5px)",
                                    "blur(6px)",
                                    "blur(2px)",
                                    "blur(0px)",
                                    "blur(0px)",
                                ],
                            }
                            : {
                                opacity: 1,
                                scale: 1,
                                rotate: 0,
                                filter: "blur(0px)",
                            }
                    }
                    exit={
                        animate
                            ? {
                                opacity: 0,
                                scale: 0.5,
                                rotate: 20,
                                filter: "blur(5px)",
                            }
                            : undefined
                    }
                    transition={
                        animate
                            ? {
                                duration: 0.8,
                                times: [0, 0.16, 0.32, 0.55, 0.78, 1],
                                ease: "easeInOut",
                            }
                            : { duration: 0 }
                    }
                    className="pointer-events-none absolute rounded-full"
                    style={{
                        top: "-0.5rem",
                        left: isFront ? "-0.5rem" : "auto",
                        right: isFront ? "auto" : "-0.5rem",
                        zIndex: isFront ? 30 : -1,
                        transformOrigin: "center",
                        width: "clamp(1.75rem, 18%, 4.2rem)",
                        aspectRatio: "1 / 1",
                        ...theme,
                    }}
                >
                    {/* <div
                        title={`${entity.name} score`}
                        className="flex h-full w-full items-center justify-center rounded-full border-2 shadow-lg select-none md:border-[3px]"
                        style={{
                            ...theme
                        }}
                    >
                        <svg
                            viewBox="0 0 100 100"
                            className="h-full w-full overflow-visible"
                        >
                            <text
                                x="50"
                                y="52"
                                dominantBaseline="middle"
                                textAnchor="middle"
                                fill="var(--foreground)"
                                fontSize={svgFontSize}
                                className="font-bold tracking-tighter"
                            >
                                {score}
                            </text>
                        </svg>
                    </div> */}

                    <div
                        title={`${entity.name} score`}
                        className="flex h-full w-full items-center justify-center rounded-full border-2 shadow-lg select-none"
                        style={{
                            ...theme,
                        }}
                    >
                        <svg
                            viewBox="0 0 100 100"
                            className="h-full w-full overflow-visible"
                            preserveAspectRatio="xMidYMid meet"
                            aria-label={`Score: ${score}`}
                            role="img"
                        >
                            <text
                                x="50"
                                y="50"
                                textAnchor="middle"
                                dominantBaseline="central"
                                // fill="#FFFFFF"
                                // stroke="#172033"
                                fill={theme.color}
                                stroke="var(--background)"
                                strokeWidth="5"
                                strokeLinejoin="round"
                                paintOrder="stroke fill"
                                fontSize={svgFontSize}
                                fontWeight="900"
                                letterSpacing="-2"
                                textLength={textStr.length > 2 ? "80" : "50"}
                                lengthAdjust="spacingAndGlyphs"
                                style={{
                                    filter: "drop-shadow(0px 1px 2px rgba(0,0,0,0.8))",
                                }}
                            >
                                {isFront ? score : ""}
                            </text>
                        </svg>
                    </div>

                </motion.div>
            )}
        </AnimatePresence>
    );
}