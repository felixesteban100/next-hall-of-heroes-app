import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { CharacterSizeManipulationOverride, SizeManipulationConfig, SizeManipulationMode } from "../../src/types";

type PreviewSizeState = {
    active: boolean;
    mapped: boolean;
    mode: SizeManipulationMode;
    targetScale: number;
    currentScale: number;
    peakScale: number;
    troughScale: number;
    minObservedScale: number;
    maxObservedScale: number;
    reachedTarget: boolean;
    transitionDurationMs: number;
    resolvedConfig: SizeManipulationConfig;
    characterOverrideApplied: boolean;
    characterId: number | null;
    baseFeetY: number;
    currentFeetY: number;
    baseHeight: number;
    targetObservedScale: number | null;
    targetFeetY: number | null;
    targetHeight: number | null;
    resetting: boolean;
    transitionCount: number;
};

type PreviewState = {
    phase: "loading" | "running" | "complete" | "error";
    restored: boolean;
    sequence: number;
    actorX: number;
    actorY: number;
    actorZ: number;
    actorScaleX: number;
    actorScaleY: number;
    actorScaleZ: number;
    actorSizeScale: number;
    actorBaseFeetY: number;
    actorFeetY: number;
    targetScaleX: number;
    targetScaleY: number;
    sizeManipulation: PreviewSizeState;
    error?: string;
};

const POWER_ID = 6;
const GROWTH_PREVIEW = "action-preview-6-0";
const SHRINK_PREVIEW = "action-preview-6-1";
const RAPID_SCALE_PREVIEW = "action-preview-6-2";
const DEFAULT_SIZE_CONFIG: SizeManipulationConfig = {
    schemaVersion: 1,
    growthScale: 3,
    shrinkingScale: 0.3,
    transitionDurationMs: 300,
};

function readAdminPassword(): string {
    if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
    const envPath = path.resolve(process.cwd(), ".env.local");
    const line = fs.readFileSync(envPath, "utf8").split(/\r?\n/).find(item => item.startsWith("ADMIN_PASSWORD="));
    if (!line) throw new Error("ADMIN_PASSWORD is missing from .env.local");
    return line.slice("ADMIN_PASSWORD=".length).trim().replace(/^"|"$/g, "");
}

async function login(page: Page) {
    await page.goto("/admin-login");
    const response = await page.request.post("/api/admin/login", {
        form: { password: readAdminPassword() },
        maxRedirects: 0,
    });
    if (response.status() !== 303) {
        throw new Error(`Admin login failed with status ${response.status()}.`);
    }
}

function patchCharacterOverrideInRsc(
    body: string,
    characterId: number,
    characterName: string,
    override: CharacterSizeManipulationOverride,
): string {
    const marker = `"id":${characterId},"name":"${characterName}"`;
    const markerIndex = body.indexOf(marker);
    if (markerIndex < 0) {
        throw new Error(`Could not find preview character ${characterName} in the RSC payload.`);
    }
    const key = '"sizeManipulationOverrides":[]';
    const keyIndex = body.indexOf(key, markerIndex);
    const objectEnd = body.indexOf("}", markerIndex);
    if (keyIndex < 0 || (objectEnd >= 0 && keyIndex > objectEnd)) {
        throw new Error(`Could not find an empty Size override list for ${characterName}.`);
    }
    return body.slice(0, keyIndex)
        + '"sizeManipulationOverrides":'
        + JSON.stringify([override])
        + body.slice(keyIndex + key.length);
}

async function openPowersPage(
    page: Page,
    options?: {
        characterOverride?: { id: number; name: string; override: CharacterSizeManipulationOverride };
    },
) {
    await login(page);
    const blockedMutations: string[] = [];
    await page.route("**/api/admin/**", async route => {
        const request = route.request();
        if (request.method() !== "GET") {
            blockedMutations.push(`${request.method()} ${request.url()}`);
            await route.fulfill({
                status: 403,
                contentType: "application/json",
                body: JSON.stringify({ error: "Database mutations are blocked in Size preview tests." }),
            });
            return;
        }
        await route.continue();
    });
    await page.goto("/admin/powers");
    await expect(page.getByRole("heading", { name: "Powers Engine" })).toBeVisible();
    if (options?.characterOverride) {
        const { id, name, override } = options.characterOverride;
        await page.route("**/admin/powers*", async route => {
            const request = route.request();
            if (request.method() !== "GET" || request.resourceType() === "document" || request.headers().rsc !== "1") {
                await route.continue();
                return;
            }
            const response = await route.fetch();
            const body = await response.text();
            if (!body.includes(`"name":"${name}"`)) {
                await route.fulfill({ response, body });
                return;
            }
            const headers = { ...response.headers() };
            delete headers["content-encoding"];
            delete headers["content-length"];
            delete headers["transfer-encoding"];
            await route.fulfill({
                status: response.status(),
                headers,
                body: patchCharacterOverrideInRsc(body, id, name, override),
            });
        });
        await page.getByRole("link", { name: "Character Rigs" }).click();
        await page.waitForURL(/\/admin\/character-rigs$/);
        await page.getByRole("link", { name: "Powers Engine" }).click();
        await page.waitForURL(/\/admin\/powers$/);
        await expect(page.getByRole("heading", { name: "Powers Engine" })).toBeVisible();
    }
    return blockedMutations;
}

async function selectPower(page: Page, query: string, powerId: number) {
    const search = page.locator('input[placeholder^="Search powers"]');
    await search.fill(query);
    await page.locator("aside button").filter({ hasText: `#${powerId} ·` }).first().click();
    await expect(page.locator(`[data-power-size-editor="${powerId}"]`)).toBeVisible();
}

async function selectSizePower(page: Page) {
    await selectPower(page, "Size", POWER_ID);
}

async function readPreviewState(page: Page, previewId: string): Promise<PreviewState | null> {
    return page.evaluate(id => {
        const registry = (window as unknown as {
            __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }>;
        }).__HALL_POWER_PREVIEWS__;
        return (registry?.[id]?.getState() as PreviewState | undefined) ?? null;
    }, previewId);
}

async function waitPreviewReady(page: Page, previewId: string) {
    await page.waitForFunction(id => {
        const registry = (window as unknown as {
            __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => { phase?: string } }>;
        }).__HALL_POWER_PREVIEWS__;
        const phase = registry?.[id]?.getState().phase;
        return !!phase && phase !== "loading";
    }, previewId, { timeout: 90_000, polling: 50 });
    const state = await readPreviewState(page, previewId);
    if (state?.phase === "error") throw new Error(`Preview ${previewId} failed: ${state.error ?? "unknown error"}`);
}

async function waitComplete(page: Page, previewId: string, minSequence = 0): Promise<PreviewState> {
    await page.waitForFunction(payload => {
        const registry = (window as unknown as {
            __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }>;
        }).__HALL_POWER_PREVIEWS__;
        const state = registry?.[payload.previewId]?.getState() as {
            phase?: string;
            sequence?: number;
            restored?: boolean;
        } | undefined;
        return !!state
            && state.phase === "complete"
            && state.restored === true
            && (state.sequence ?? 0) > payload.minSequence;
    }, { previewId, minSequence }, { timeout: 90_000, polling: 50 });
    const state = await readPreviewState(page, previewId);
    if (!state) throw new Error(`Preview ${previewId} has no debug state.`);
    if (state.error) throw new Error(`Preview ${previewId} error: ${state.error}`);
    return state;
}

async function waitForCompletedSize(
    page: Page,
    previewId: string,
    options: {
        mode: SizeManipulationMode;
        targetScale: number;
        minSequence?: number;
        config?: SizeManipulationConfig;
    },
): Promise<PreviewState> {
    const args = {
        previewId,
        mode: options.mode,
        targetScale: options.targetScale,
        minSequence: options.minSequence ?? 0,
        config: options.config ?? null,
    };
    await page.waitForFunction(payload => {
        const registry = (window as unknown as {
            __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }>;
        }).__HALL_POWER_PREVIEWS__;
        const state = registry?.[payload.previewId]?.getState() as {
            phase?: string;
            sequence?: number;
            restored?: boolean;
            sizeManipulation?: {
                mapped?: boolean;
                mode?: string;
                targetScale?: number;
                currentScale?: number;
                reachedTarget?: boolean;
                transitionDurationMs?: number;
                targetObservedScale?: number | null;
                resolvedConfig?: SizeManipulationConfig;
            };
        } | undefined;
        if (!state || state.phase !== "complete" || state.restored !== true) return false;
        if ((state.sequence ?? 0) <= payload.minSequence) return false;
        const size = state.sizeManipulation;
        if (!size?.mapped || size.mode !== payload.mode || !size.reachedTarget) return false;
        if (Math.abs((size.targetScale ?? 0) - payload.targetScale) > 0.0001) return false;
        if (size.targetObservedScale == null || Math.abs(size.targetObservedScale - payload.targetScale) > 0.02) return false;
        if (size.currentScale == null || Math.abs(size.currentScale - payload.targetScale) > 0.02) return false;
        if (payload.config) {
            const resolved = size.resolvedConfig;
            if (!resolved) return false;
            if (Math.abs(resolved.growthScale - payload.config.growthScale) > 0.0001) return false;
            if (Math.abs(resolved.shrinkingScale - payload.config.shrinkingScale) > 0.0001) return false;
            if (resolved.transitionDurationMs !== payload.config.transitionDurationMs) return false;
            if (size.transitionDurationMs !== payload.config.transitionDurationMs) return false;
        }
        return true;
    }, args, { timeout: 90_000, polling: 50 });
    const state = await readPreviewState(page, previewId);
    if (!state) throw new Error(`Preview ${previewId} has no debug state.`);
    if (state.error) throw new Error(`Preview ${previewId} error: ${state.error}`);
    return state;
}

function expectGroundedAtBase(state: PreviewState) {
    expect(Math.abs(state.actorFeetY - state.actorBaseFeetY)).toBeLessThan(0.002);
    expect(Math.abs(state.sizeManipulation.currentFeetY - state.actorBaseFeetY)).toBeLessThan(0.02);
    expect(Math.abs(state.sizeManipulation.baseFeetY - state.actorBaseFeetY)).toBeLessThan(0.002);
    expect(state.sizeManipulation.targetFeetY).not.toBeNull();
    expect(Math.abs(state.sizeManipulation.targetFeetY! - state.actorBaseFeetY)).toBeLessThan(0.02);
}

function expectScaledGeometry(state: PreviewState, targetScale: number) {
    expect(state.sizeManipulation.targetObservedScale).not.toBeNull();
    expect(state.sizeManipulation.targetObservedScale!).toBeCloseTo(targetScale, 2);
    expect(state.sizeManipulation.baseHeight).toBeGreaterThan(0.1);
    expect(state.sizeManipulation.targetHeight).not.toBeNull();
    const heightRatio = state.sizeManipulation.targetHeight! / state.sizeManipulation.baseHeight;
    expect(heightRatio).toBeGreaterThan(targetScale * 0.75);
    expect(heightRatio).toBeLessThan(targetScale * 1.25);
    expect(Math.abs(state.actorFeetY - state.actorBaseFeetY)).toBeLessThan(0.002);
}

function expectHeldSize(state: PreviewState, heldScale: number) {
    expect(state.phase).toBe("complete");
    expect(state.restored).toBe(true);
    expect(state.actorScaleX).toBeCloseTo(heldScale, 2);
    expect(state.actorScaleY).toBeCloseTo(heldScale, 2);
    expect(state.actorScaleZ).toBeCloseTo(heldScale, 2);
    expect(state.actorSizeScale).toBeCloseTo(heldScale, 2);
    expect(state.sizeManipulation.currentScale).toBeCloseTo(heldScale, 2);
    expect(state.sizeManipulation.resetting).toBe(false);
    expect(Math.abs(state.actorFeetY - state.actorBaseFeetY)).toBeLessThan(0.002);
    expect(Math.abs(state.sizeManipulation.currentFeetY - state.actorBaseFeetY)).toBeLessThan(0.02);
}

async function expectStillHeldAfterWait(page: Page, previewId: string, state: PreviewState, heldScale: number) {
    await page.waitForTimeout(1200);
    const later = await readPreviewState(page, previewId);
    expect(later).not.toBeNull();
    expect(later!.sequence).toBe(state.sequence);
    expectHeldSize(later!, heldScale);
}

test("Giant Growth holds 3.0× and grounding after the sequence finishes", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);

    const completed = await waitComplete(page, GROWTH_PREVIEW, 0);
    expect(completed.sizeManipulation.active).toBe(true);
    expect(completed.sizeManipulation.mapped).toBe(true);
    expect(completed.sizeManipulation.mode).toBe("growth");
    expect(completed.sizeManipulation.targetScale).toBe(3);
    expect(completed.sizeManipulation.resolvedConfig).toEqual(DEFAULT_SIZE_CONFIG);
    expect(completed.sizeManipulation.transitionDurationMs).toBe(300);
    expect(completed.sizeManipulation.characterOverrideApplied).toBe(false);
    expect(completed.sizeManipulation.characterId).toBeNull();
    expect(completed.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expect(completed.sizeManipulation.reachedTarget).toBe(true);
    expectHeldSize(completed, 3);
    expectScaledGeometry(completed, 3);
    expect(completed.actorX).toBeCloseTo(-2, 2);
    await expectStillHeldAfterWait(page, GROWTH_PREVIEW, completed, 3);
    expect(blocked).toEqual([]);
});

test("Micro Shrink holds 0.3× and grounding after the sequence finishes", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, SHRINK_PREVIEW);

    const completed = await waitComplete(page, SHRINK_PREVIEW, 0);
    expect(completed.sizeManipulation.active).toBe(true);
    expect(completed.sizeManipulation.mapped).toBe(true);
    expect(completed.sizeManipulation.mode).toBe("shrinking");
    expect(completed.sizeManipulation.targetScale).toBe(0.3);
    expect(completed.sizeManipulation.resolvedConfig).toEqual(DEFAULT_SIZE_CONFIG);
    expect(completed.sizeManipulation.transitionDurationMs).toBe(300);
    expect(completed.sizeManipulation.characterOverrideApplied).toBe(false);
    expect(completed.sizeManipulation.minObservedScale).toBeCloseTo(0.3, 2);
    expect(completed.sizeManipulation.reachedTarget).toBe(true);
    expectHeldSize(completed, 0.3);
    expectScaledGeometry(completed, 0.3);
    await expectStillHeldAfterWait(page, SHRINK_PREVIEW, completed, 0.3);
    expect(blocked).toEqual([]);
});

test("custom power defaults change both action previews and hold their target scales", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);
    await waitPreviewReady(page, SHRINK_PREVIEW);
    const growthInitial = await waitComplete(page, GROWTH_PREVIEW, 0);
    const shrinkInitial = await waitComplete(page, SHRINK_PREVIEW, 0);
    expectHeldSize(growthInitial, 3);
    expectHeldSize(shrinkInitial, 0.3);
    const editor = page.locator(`[data-power-size-editor="${POWER_ID}"]`);
    const custom: SizeManipulationConfig = {
        schemaVersion: 1,
        growthScale: 2.2,
        shrinkingScale: 0.45,
        transitionDurationMs: 120,
    };
    await editor.getByLabel("Growth scale").fill(String(custom.growthScale));
    await editor.getByLabel("Shrinking scale").fill(String(custom.shrinkingScale));
    await editor.getByLabel("Transition duration in milliseconds").fill(String(custom.transitionDurationMs));

    const growth = await waitForCompletedSize(page, GROWTH_PREVIEW, {
        mode: "growth",
        targetScale: custom.growthScale,
        minSequence: growthInitial.sequence,
        config: custom,
    });
    const shrink = await waitForCompletedSize(page, SHRINK_PREVIEW, {
        mode: "shrinking",
        targetScale: custom.shrinkingScale,
        minSequence: shrinkInitial.sequence,
        config: custom,
    });
    expect(growth.sizeManipulation.resolvedConfig).toEqual(custom);
    expect(shrink.sizeManipulation.resolvedConfig).toEqual(custom);
    expect(growth.sizeManipulation.transitionDurationMs).toBe(120);
    expect(shrink.sizeManipulation.transitionDurationMs).toBe(120);
    expectHeldSize(growth, custom.growthScale);
    expectHeldSize(shrink, custom.shrinkingScale);
    expectScaledGeometry(growth, custom.growthScale);
    expectScaledGeometry(shrink, custom.shrinkingScale);
    expect(blocked).toEqual([]);
});

test("power defaults apply without a selected character and a selected character override takes priority", async ({ page }) => {
    test.setTimeout(180_000);
    const override: CharacterSizeManipulationOverride = {
        schemaVersion: 1,
        powerId: POWER_ID,
        growthScale: 2.4,
        shrinkingScale: 0.5,
        transitionDurationMs: 600,
    };
    const overrideConfig: SizeManipulationConfig = {
        schemaVersion: 1,
        growthScale: 2.4,
        shrinkingScale: 0.5,
        transitionDurationMs: 600,
    };
    const blocked = await openPowersPage(page, {
        characterOverride: { id: 30, name: "Ant-Man", override },
    });
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);
    await waitPreviewReady(page, SHRINK_PREVIEW);

    const defaultGrowth = await waitComplete(page, GROWTH_PREVIEW, 0);
    const defaultShrink = await waitComplete(page, SHRINK_PREVIEW, 0);
    expect(defaultGrowth.sizeManipulation.characterOverrideApplied).toBe(false);
    expect(defaultGrowth.sizeManipulation.characterId).toBeNull();
    expect(defaultGrowth.sizeManipulation.resolvedConfig).toEqual(DEFAULT_SIZE_CONFIG);
    expect(defaultGrowth.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expect(defaultShrink.sizeManipulation.characterOverrideApplied).toBe(false);
    expect(defaultShrink.sizeManipulation.resolvedConfig).toEqual(DEFAULT_SIZE_CONFIG);
    expect(defaultShrink.sizeManipulation.minObservedScale).toBeCloseTo(0.3, 2);
    expectHeldSize(defaultGrowth, 3);
    expectHeldSize(defaultShrink, 0.3);
    expectScaledGeometry(defaultGrowth, 3);

    const selector = page.getByLabel("Preview character");
    await expect(selector).toHaveValue("");
    await selector.selectOption("30");
    await expect(page.getByText("Using Ant-Man's Size Manipulation override for this power.")).toBeVisible();

    const withCharacter = await waitForCompletedSize(page, GROWTH_PREVIEW, {
        mode: "growth",
        targetScale: 2.4,
        minSequence: defaultGrowth.sequence,
        config: overrideConfig,
    });
    expect(withCharacter.sizeManipulation.characterOverrideApplied).toBe(true);
    expect(withCharacter.sizeManipulation.characterId).toBe(30);
    expect(withCharacter.sizeManipulation.transitionDurationMs).toBe(600);
    expectHeldSize(withCharacter, 2.4);
    expectScaledGeometry(withCharacter, 2.4);

    const shrinkWithCharacter = await waitForCompletedSize(page, SHRINK_PREVIEW, {
        mode: "shrinking",
        targetScale: 0.5,
        minSequence: defaultShrink.sequence,
        config: overrideConfig,
    });
    expect(shrinkWithCharacter.sizeManipulation.characterOverrideApplied).toBe(true);
    expect(shrinkWithCharacter.sizeManipulation.characterId).toBe(30);
    expect(shrinkWithCharacter.sizeManipulation.transitionDurationMs).toBe(600);
    expectHeldSize(shrinkWithCharacter, 0.5);
    expectScaledGeometry(shrinkWithCharacter, 0.5);
    expect(blocked).toEqual([]);
});

test("direct Growth to Shrinking and back starts from the displayed scale and holds the new target", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);

    const initial = await waitComplete(page, GROWTH_PREVIEW, 0);
    expect(initial.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expectHeldSize(initial, 3);

    const growthMapping = page.getByLabel("Size Manipulation mapping for Giant Growth");
    await growthMapping.selectOption("shrinking");
    const shrinking = await waitForCompletedSize(page, GROWTH_PREVIEW, {
        mode: "shrinking",
        targetScale: 0.3,
        minSequence: initial.sequence,
        config: DEFAULT_SIZE_CONFIG,
    });
    expect(shrinking.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expect(shrinking.sizeManipulation.minObservedScale).toBeCloseTo(0.3, 2);
    expectHeldSize(shrinking, 0.3);
    expectScaledGeometry(shrinking, 0.3);

    await growthMapping.selectOption("growth");
    const growingAgain = await waitForCompletedSize(page, GROWTH_PREVIEW, {
        mode: "growth",
        targetScale: 3,
        minSequence: shrinking.sequence,
        config: DEFAULT_SIZE_CONFIG,
    });
    expect(growingAgain.sizeManipulation.minObservedScale).toBeCloseTo(0.3, 2);
    expect(growingAgain.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expectHeldSize(growingAgain, 3);
    expectScaledGeometry(growingAgain, 3);
    expect(blocked).toEqual([]);
});

test("ordinary actions do not reset a held Size transformation", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);

    const growth = await waitComplete(page, GROWTH_PREVIEW, 0);
    expectHeldSize(growth, 3);

    const growthMapping = page.getByLabel("Size Manipulation mapping for Giant Growth");
    await growthMapping.selectOption("");
    const ordinary = await waitComplete(page, GROWTH_PREVIEW, growth.sequence);
    expect(ordinary.phase).toBe("complete");
    expect(ordinary.sizeManipulation.active).toBe(false);
    expect(ordinary.sizeManipulation.mapped).toBe(false);
    expect(ordinary.sizeManipulation.mode).toBe("normal");
    expectHeldSize(ordinary, 3);
    await expectStillHeldAfterWait(page, GROWTH_PREVIEW, ordinary, 3);
    expect(blocked).toEqual([]);
});

test("explicit reset restores 1.0× and grounding, and Replay restarts from baseline", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, GROWTH_PREVIEW);

    const growth = await waitComplete(page, GROWTH_PREVIEW, 0);
    expectHeldSize(growth, 3);

    const preview = page.locator(`[data-preview-id="${GROWTH_PREVIEW}"]`);
    await preview.getByRole("button", { name: "Reset", exact: true }).click();
    await page.waitForFunction(payload => {
        const registry = (window as unknown as {
            __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }>;
        }).__HALL_POWER_PREVIEWS__;
        const state = registry?.[payload.previewId]?.getState() as {
            phase?: string;
            sequence?: number;
            actorSizeScale?: number;
        } | undefined;
        return state?.phase === "complete"
            && (state.sequence ?? 0) > payload.minSequence
            && Math.abs((state.actorSizeScale ?? 0) - 1) < 0.02;
    }, { previewId: GROWTH_PREVIEW, minSequence: growth.sequence }, { timeout: 30_000, polling: 50 });

    const reset = await readPreviewState(page, GROWTH_PREVIEW);
    expect(reset).not.toBeNull();
    expect(reset!.phase).toBe("complete");
    expect(reset!.sizeManipulation.active).toBe(false);
    expect(reset!.sizeManipulation.mapped).toBe(false);
    expect(reset!.sizeManipulation.mode).toBe("normal");
    expect(reset!.actorScaleX).toBeCloseTo(1, 2);
    expect(reset!.actorScaleY).toBeCloseTo(1, 2);
    expect(reset!.actorScaleZ).toBeCloseTo(1, 2);
    expect(reset!.actorSizeScale).toBeCloseTo(1, 2);
    expect(reset!.sizeManipulation.currentScale).toBeCloseTo(1, 2);
    expect(Math.abs(reset!.actorFeetY - reset!.actorBaseFeetY)).toBeLessThan(0.002);
    expect(Math.abs(reset!.sizeManipulation.currentFeetY - reset!.actorBaseFeetY)).toBeLessThan(0.02);
    await page.waitForTimeout(800);
    const afterWait = await readPreviewState(page, GROWTH_PREVIEW);
    expect(afterWait!.sequence).toBe(reset!.sequence);
    expect(afterWait!.actorSizeScale).toBeCloseTo(1, 2);

    await preview.getByRole("button", { name: "Replay", exact: true }).click();
    const replayed = await waitForCompletedSize(page, GROWTH_PREVIEW, {
        mode: "growth",
        targetScale: 3,
        minSequence: reset!.sequence,
        config: DEFAULT_SIZE_CONFIG,
    });
    expect(replayed.sizeManipulation.minObservedScale).toBeCloseTo(1, 2);
    expect(replayed.sizeManipulation.maxObservedScale).toBeCloseTo(3, 2);
    expectHeldSize(replayed, 3);
    expectScaledGeometry(replayed, 3);
    expect(blocked).toEqual([]);
});

test("ordinary action previews outside Size Manipulation keep their normal scale and complete normally", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectPower(page, "Heat Vision", 28);
    const previewId = "action-preview-28-3";
    await waitPreviewReady(page, previewId);
    const completed = await waitComplete(page, previewId, 0);
    expect(completed.phase).toBe("complete");
    expect(completed.restored).toBe(true);
    expect(completed.sizeManipulation.active).toBe(false);
    expect(completed.sizeManipulation.mapped).toBe(false);
    expect(completed.sizeManipulation.mode).toBe("normal");
    expect(completed.sizeManipulation.targetScale).toBe(1);
    expect(completed.sizeManipulation.maxObservedScale).toBeCloseTo(1, 2);
    expect(completed.sizeManipulation.minObservedScale).toBeCloseTo(1, 2);
    expectHeldSize(completed, 1);
    expect(blocked).toEqual([]);
});

test("Rapid Scale stays unmapped and unscaled while mapped actions use Size scaling", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectSizePower(page);
    await waitPreviewReady(page, RAPID_SCALE_PREVIEW);
    const rapid = await waitComplete(page, RAPID_SCALE_PREVIEW, 0);
    expect(rapid.sizeManipulation.active).toBe(false);
    expect(rapid.sizeManipulation.mapped).toBe(false);
    expect(rapid.sizeManipulation.mode).toBe("normal");
    expect(rapid.sizeManipulation.targetScale).toBe(1);
    expect(rapid.sizeManipulation.maxObservedScale).toBeCloseTo(1, 2);
    expect(rapid.sizeManipulation.minObservedScale).toBeCloseTo(1, 2);
    expectHeldSize(rapid, 1);

    const rapidSequence = rapid.sequence;
    await page.getByLabel("Preview character").selectOption("30");
    await expect(page.getByLabel("Preview character")).toHaveValue("30");
    const afterCharacter = await readPreviewState(page, RAPID_SCALE_PREVIEW);
    expect(afterCharacter?.sequence).toBe(rapidSequence);
    expect(afterCharacter?.sizeManipulation.mapped).toBe(false);
    expectHeldSize(afterCharacter!, 1);
    expect(blocked).toEqual([]);
});
