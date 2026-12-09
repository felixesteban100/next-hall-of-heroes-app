import { motion } from "framer-motion";

type HitImpactOverlayProps = {
    visible: boolean;
    isSkipped: boolean;
};

export default function HitImpactOverlay({
    visible,
    isSkipped,
}: HitImpactOverlayProps) {
    if (!visible) return null;

    return (
        <motion.div
            className="pointer-events-none absolute inset-0 z-[25] overflow-hidden rounded-lg"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{
                opacity: isSkipped ? 0 : [0, 1, 0.75, 0],
                scale: isSkipped ? 1 : [0.96, 1.04, 1, 1],
            }}
            transition={{
                duration: isSkipped ? 0 : 0.55,
                times: [0, 0.15, 0.5, 1],
                ease: "easeOut",
            }}
        >
            {/* Combined red/orange impact flash */}
            <div className="absolute inset-0 rounded-lg bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.85)_0%,rgba(255,90,50,0.65)_35%,rgba(220,30,30,0.35)_65%,transparent_100%)]" />

            {/* Bright impact border */}
            <div className="absolute inset-0 rounded-lg border-2 border-orange-200/80 shadow-[inset_0_0_18px_rgba(255,100,50,0.55)]" />

            {/* Light sweep */}
            <motion.div
                className="absolute inset-x-0 top-0 h-full rounded-lg bg-gradient-to-b from-white/50 via-white/10 to-transparent"
                initial={{ y: "-100%" }}
                animate={{ y: isSkipped ? 0 : "200%" }}
                transition={{
                    duration: isSkipped ? 0 : 0.3,
                    ease: "easeIn",
                }}
            />
        </motion.div>
    );
}