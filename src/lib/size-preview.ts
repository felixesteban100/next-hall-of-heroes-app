import {
    SIZE_MANIPULATION_DEFAULTS,
    SIZE_MANIPULATION_SCALE_RANGE,
    SIZE_MANIPULATION_TRANSITION_RANGE_MS,
} from "./size-manipulation";

function clampScale(value: number): number {
    if (!Number.isFinite(value)) return SIZE_MANIPULATION_DEFAULTS.normalScale;
    return Math.max(SIZE_MANIPULATION_SCALE_RANGE.min, Math.min(SIZE_MANIPULATION_SCALE_RANGE.max, value));
}

export function clampSizePreviewTransitionMs(value: number): number {
    if (!Number.isFinite(value)) return SIZE_MANIPULATION_DEFAULTS.transitionDurationMs;
    return Math.max(
        SIZE_MANIPULATION_TRANSITION_RANGE_MS.min,
        Math.min(SIZE_MANIPULATION_TRANSITION_RANGE_MS.max, value),
    );
}

export type SizePreviewTween = {
    readonly currentScale: number;
    readonly targetScale: number;
    readonly durationMs: number;
    setTarget: (nextScale: number, nextDurationMs: number, now?: number) => void;
    snapTo: (scale: number) => void;
    update: (now?: number) => number;
};

/** Shared absolute-scale tween used by both Hall Size previews. */
export function createSizePreviewTween(initialScale = SIZE_MANIPULATION_DEFAULTS.normalScale): SizePreviewTween {
    let currentScale = clampScale(initialScale);
    let from = currentScale;
    let to = currentScale;
    let startedAt = 0;
    let durationMs = 0;

    return {
        get currentScale() {
            return currentScale;
        },
        get targetScale() {
            return to;
        },
        get durationMs() {
            return durationMs;
        },
        setTarget(nextScale, nextDurationMs, now = performance.now()) {
            from = currentScale;
            to = clampScale(nextScale);
            startedAt = now;
            durationMs = clampSizePreviewTransitionMs(nextDurationMs);
        },
        snapTo(scale) {
            currentScale = from = to = clampScale(scale);
            startedAt = performance.now();
            durationMs = 0;
        },
        update(now = performance.now()) {
            if (Math.abs(to - currentScale) < 0.0001) {
                currentScale = to;
            } else if (durationMs <= 0) {
                currentScale = to;
            } else {
                const progress = Math.max(0, Math.min(1, (now - startedAt) / durationMs));
                const eased = 1 - Math.pow(1 - progress, 3);
                currentScale = from + (to - from) * eased;
                if (progress >= 1) currentScale = to;
            }
            return currentScale;
        },
    };
}

export type FootAnchoredSizeRoot = {
    sizeRoot: any;
    feetLocalY: number;
    baselineFeetWorldY: number;
    baselineHeight: number;
};

/**
 * Inserts a size root between the model root and its visible child nodes.
 * The size root is placed at the actual bounding-box feet, in model-root local
 * space, so uniform scaling never lifts or sinks the character.
 */
export function attachFootAnchoredSizeRoot(
    B: any,
    scene: any,
    modelRoot: any,
    modelNodes: any[],
    name = "preview-size-root",
): FootAnchoredSizeRoot {
    modelRoot.computeWorldMatrix?.(true);
    const bounds = modelRoot.getHierarchyBoundingVectors?.(true);
    const min = bounds?.min ?? new B.Vector3(0, 0, 0);
    const max = bounds?.max ?? new B.Vector3(0, 0, 0);
    const feetWorld = new B.Vector3((min.x + max.x) / 2, min.y, (min.z + max.z) / 2);
    const rootWorld = modelRoot.getWorldMatrix ? modelRoot.getWorldMatrix().clone() : B.Matrix.Identity();
    const feetLocal = B.Vector3.TransformCoordinates(feetWorld, B.Matrix.Invert(rootWorld));

    const sizeRoot = new B.TransformNode(name, scene);
    sizeRoot.parent = modelRoot;
    sizeRoot.position.copyFrom(feetLocal);
    sizeRoot.scaling.setAll(1);

    const directChildren = Array.from(new Set((modelNodes ?? []).filter(Boolean)))
        .filter((node: any) => node !== modelRoot && node !== sizeRoot && node.parent === modelRoot);
    for (const child of directChildren) {
        if (typeof child.setParent === "function") {
            child.setParent(sizeRoot);
            continue;
        }
        const world = child.getWorldMatrix ? child.getWorldMatrix().clone() : null;
        child.parent = sizeRoot;
        sizeRoot.computeWorldMatrix?.(true);
        if (world) {
            const local = world.multiply(B.Matrix.Invert(sizeRoot.getWorldMatrix()));
            const scale = new B.Vector3();
            const rotation = new B.Quaternion();
            const position = new B.Vector3();
            local.decompose(scale, rotation, position);
            child.position.copyFrom(position);
            child.rotationQuaternion = rotation;
            child.scaling.copyFrom(scale);
        }
    }

    modelRoot.computeWorldMatrix?.(true);
    sizeRoot.computeWorldMatrix?.(true);
    const groundedBounds = modelRoot.getHierarchyBoundingVectors?.(true);
    const groundedMinY = groundedBounds?.min?.y ?? min.y;
    const groundedMaxY = groundedBounds?.max?.y ?? max.y;
    return {
        sizeRoot,
        feetLocalY: feetLocal.y,
        baselineFeetWorldY: groundedMinY,
        baselineHeight: Math.max(0.01, groundedMaxY - groundedMinY),
    };
}
