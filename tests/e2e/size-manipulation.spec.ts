import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
    SIZE_MANIPULATION_DEFAULTS,
    SIZE_MANIPULATION_SCALE_RANGE,
    SIZE_MANIPULATION_TRANSITION_RANGE_MS,
    getSizeManipulationActionMappingError,
    getSizeManipulationOverride,
    getSizeManipulationScaleForMode,
    isSizeManipulationPower,
    resolveSizeManipulationActionPreview,
    resolveSizeManipulationConfig,
    validateCharacterSizeManipulationOverrides,
    validateSizeManipulationConfig,
} from "../../src/lib/size-manipulation";
import { clampSizePreviewTransitionMs, createSizePreviewTween } from "../../src/lib/size-preview";
import type { CharacterSizeManipulationOverride, PowerAction } from "../../src/types";

type SizePreviewState = {
    phase: "loading" | "ready" | "error";
    mode: "normal" | "growth" | "shrinking";
    sequence: "idle" | "playing" | "complete";
    sequenceStep: string;
    targetScale: number;
    currentScale: number;
    transitionDurationMs: number;
    modelUrl: string;
    usingFallback: boolean;
    footprintHexCount: number;
    footprintScale: number;
};

type SizeSequenceTraceEntry = {
    step: string;
    targetScale: number;
    sequence: string;
    at: number;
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

async function openPowersPage(page: Page) {
    await login(page);
    const blockedMutations: string[] = [];
    await page.route("**/api/admin/**", async route => {
        const request = route.request();
        if (request.method() !== "GET") {
            blockedMutations.push(`${request.method()} ${request.url()}`);
            await route.fulfill({
                status: 403,
                contentType: "application/json",
                body: JSON.stringify({ error: "Database mutations are blocked in Stage 2 tests." }),
            });
            return;
        }
        await route.continue();
    });
    await page.goto("/admin/powers");
    await expect(page.getByRole("heading", { name: "Powers Engine" })).toBeVisible();
    return blockedMutations;
}

async function selectPower(page: Page, query: string, id?: number) {
    const search = page.locator('input[placeholder^="Search powers"]');
    await search.fill(query);
    const button = id === undefined
        ? page.locator("aside button").filter({ hasText: query }).first()
        : page.locator("aside button").filter({ hasText: `#${id} ·` }).first();
    await button.click();
}

async function readSizePreviewState(page: Page, previewId: string): Promise<SizePreviewState | null> {
    return page.evaluate(id => {
        const registry = (window as unknown as {
            __HALL_SIZE_PREVIEWS__?: Record<string, { getState: () => unknown }>;
        }).__HALL_SIZE_PREVIEWS__;
        return (registry?.[id]?.getState() as SizePreviewState | undefined) ?? null;
    }, previewId);
}

async function waitForSizePreviewReady(page: Page, previewId: string, timeout = 90_000) {
    await expect.poll(async () => (await readSizePreviewState(page, previewId))?.phase, { timeout }).toBe("ready");
}

test("Size Manipulation defaults and validation enforce the approved contract", () => {
    expect(SIZE_MANIPULATION_DEFAULTS).toEqual({
        normalScale: 1,
        growthScale: 3,
        shrinkingScale: 0.3,
        transitionDurationMs: 300,
    });
    expect(SIZE_MANIPULATION_SCALE_RANGE).toEqual({ min: 0.3, max: 3 });
    expect(SIZE_MANIPULATION_TRANSITION_RANGE_MS).toEqual({ min: 0, max: 2000 });

    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 300 })).toEqual({
        ok: true,
        value: { schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 300 },
    });
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 0.3, shrinkingScale: 3, transitionDurationMs: 0 }).ok).toBe(true);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 2000 }).ok).toBe(true);

    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 0.29, shrinkingScale: 0.3, transitionDurationMs: 300 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3.01, shrinkingScale: 0.3, transitionDurationMs: 300 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: Number.NaN, shrinkingScale: 0.3, transitionDurationMs: 300 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3, shrinkingScale: Number.POSITIVE_INFINITY, transitionDurationMs: 300 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 1.5 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 2001 }).ok).toBe(false);
    expect(validateSizeManipulationConfig({ schemaVersion: 2, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 300 }).ok).toBe(false);
    expect(validateSizeManipulationConfig(null).ok).toBe(false);
});

test("action mapping allows one Growth, one Shrinking, and keeps Rapid Scale unmapped", () => {
    const actions: PowerAction[] = [
        { name: "Giant Growth", description: "", sizeManipulationMode: "growth" },
        { name: "Micro Shrink", description: "", sizeManipulationMode: "shrinking" },
        { name: "Rapid Scale", description: "" },
    ];
    expect(getSizeManipulationActionMappingError(actions)).toBeNull();
    expect(actions.find(action => action.name === "Rapid Scale")?.sizeManipulationMode).toBeUndefined();

    expect(getSizeManipulationActionMappingError([
        ...actions,
        { name: "Second Growth", description: "", sizeManipulationMode: "growth" },
    ])).toMatch(/Only one action may map to Growth/);
    expect(getSizeManipulationActionMappingError([
        ...actions,
        { name: "Second Shrink", description: "", sizeManipulationMode: "shrinking" },
    ])).toMatch(/Only one action may map to Shrinking/);
    expect(getSizeManipulationActionMappingError([
        { name: "Bad Mapping", description: "", sizeManipulationMode: "rapid" as never },
    ])).toMatch(/invalid Size Manipulation mode/);
});

test("effective config merges override, power default, and fallback field by field", () => {
    const fallback = resolveSizeManipulationConfig(null, null);
    expect(fallback).toEqual({ schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 300 });

    const powerOnly = resolveSizeManipulationConfig({ schemaVersion: 1, growthScale: 2.5, shrinkingScale: 0.3, transitionDurationMs: 500 });
    expect(powerOnly).toEqual({ schemaVersion: 1, growthScale: 2.5, shrinkingScale: 0.3, transitionDurationMs: 500 });

    const override: CharacterSizeManipulationOverride = { schemaVersion: 1, powerId: 6, growthScale: 2.25 };
    const effective = resolveSizeManipulationConfig(
        { schemaVersion: 1, growthScale: 2.5, shrinkingScale: 0.4, transitionDurationMs: 500 },
        override,
    );
    expect(effective).toEqual({ schemaVersion: 1, growthScale: 2.25, shrinkingScale: 0.4, transitionDurationMs: 500 });
    expect(resolveSizeManipulationConfig(null, override)).toEqual({
        schemaVersion: 1,
        growthScale: 2.25,
        shrinkingScale: 0.3,
        transitionDurationMs: 300,
    });
});

test("action preview resolution applies power defaults, custom defaults, and character overrides per mapped mode", () => {
    const defaultsConfig = resolveSizeManipulationConfig(null, null);
    expect(getSizeManipulationScaleForMode("normal", defaultsConfig)).toBe(1);
    expect(getSizeManipulationScaleForMode("growth", defaultsConfig)).toBe(3);
    expect(getSizeManipulationScaleForMode("shrinking", defaultsConfig)).toBe(0.3);

    const growthDefault = resolveSizeManipulationActionPreview({ sizeManipulationMode: "growth" }, null, null);
    expect(growthDefault).toEqual({ active: true, mode: "growth", targetScale: 3, config: defaultsConfig });
    const shrinkDefault = resolveSizeManipulationActionPreview({ sizeManipulationMode: "shrinking" }, null, null);
    expect(shrinkDefault).toEqual({ active: true, mode: "shrinking", targetScale: 0.3, config: defaultsConfig });

    const powerConfig = { schemaVersion: 1 as const, growthScale: 2.4, shrinkingScale: 0.45, transitionDurationMs: 500 };
    expect(resolveSizeManipulationActionPreview({ sizeManipulationMode: "growth" }, powerConfig)).toMatchObject({
        active: true,
        mode: "growth",
        targetScale: 2.4,
        config: powerConfig,
    });
    expect(resolveSizeManipulationActionPreview({ sizeManipulationMode: "shrinking" }, powerConfig)).toMatchObject({
        active: true,
        mode: "shrinking",
        targetScale: 0.45,
        config: powerConfig,
    });

    const partialOverride: CharacterSizeManipulationOverride = { schemaVersion: 1, powerId: 6, growthScale: 2.1 };
    expect(resolveSizeManipulationActionPreview({ sizeManipulationMode: "growth" }, powerConfig, partialOverride)).toEqual({
        active: true,
        mode: "growth",
        targetScale: 2.1,
        config: { schemaVersion: 1, growthScale: 2.1, shrinkingScale: 0.45, transitionDurationMs: 500 },
    });
    expect(resolveSizeManipulationActionPreview({ sizeManipulationMode: "shrinking" }, powerConfig, partialOverride)).toEqual({
        active: true,
        mode: "shrinking",
        targetScale: 0.45,
        config: { schemaVersion: 1, growthScale: 2.1, shrinkingScale: 0.45, transitionDurationMs: 500 },
    });

    const unmapped = resolveSizeManipulationActionPreview({}, null, null);
    expect(unmapped).toEqual({ active: false, mode: "normal", targetScale: 1, config: defaultsConfig });
    const invalidMode = resolveSizeManipulationActionPreview({ sizeManipulationMode: "rapid" as never }, null, null);
    expect(invalidMode.active).toBe(false);
    expect(invalidMode.mode).toBe("normal");
});

test("shared action preview tween uses absolute scale targets and does not accumulate Growth and Shrinking", () => {
    const tween = createSizePreviewTween(1);
    tween.setTarget(3, 0, 0);
    expect(tween.update(0)).toBe(3);

    tween.setTarget(0.3, 100, 10);
    expect(tween.update(10)).toBeCloseTo(3, 4);
    expect(tween.update(110)).toBeCloseTo(0.3, 4);

    tween.setTarget(3, 100, 120);
    expect(tween.update(170)).toBeGreaterThan(0.3);
    expect(tween.update(220)).toBeCloseTo(3, 4);

    tween.snapTo(1);
    expect(tween.currentScale).toBe(1);
    expect(clampSizePreviewTransitionMs(-10)).toBe(0);
    expect(clampSizePreviewTransitionMs(5000)).toBe(2000);
    expect(clampSizePreviewTransitionMs(Number.NaN)).toBe(SIZE_MANIPULATION_DEFAULTS.transitionDurationMs);
});

test("character overrides accept only assigned Size-capable powers and reject duplicate or empty entries", () => {
    const allowed = new Set([6, 12]);
    const accepted = validateCharacterSizeManipulationOverrides([
        { schemaVersion: 1, powerId: 6, growthScale: 2.5 },
        { schemaVersion: 1, powerId: 12, shrinkingScale: 0.5, transitionDurationMs: 0 },
    ], allowed);
    expect(accepted).toEqual({
        ok: true,
        value: [
            { schemaVersion: 1, powerId: 6, growthScale: 2.5 },
            { schemaVersion: 1, powerId: 12, shrinkingScale: 0.5, transitionDurationMs: 0 },
        ],
    });

    expect(validateCharacterSizeManipulationOverrides([{ schemaVersion: 1, powerId: 99, growthScale: 2 }], allowed).ok).toBe(false);
    expect(validateCharacterSizeManipulationOverrides([
        { schemaVersion: 1, powerId: 6, growthScale: 2 },
        { schemaVersion: 1, powerId: 6, shrinkingScale: 0.5 },
    ], allowed).ok).toBe(false);
    expect(validateCharacterSizeManipulationOverrides([{ schemaVersion: 1, powerId: 6 }], allowed).ok).toBe(false);
    expect(validateCharacterSizeManipulationOverrides([{ schemaVersion: 1, powerId: 6, growthScale: 3.1 }], allowed).ok).toBe(false);
    expect(validateCharacterSizeManipulationOverrides([{ schemaVersion: 1, powerId: 6, transitionDurationMs: 2.5 }], allowed).ok).toBe(false);
    expect(validateCharacterSizeManipulationOverrides(null, allowed).ok).toBe(false);

    expect(isSizeManipulationPower({ sizeManipulation: { schemaVersion: 1, growthScale: 3, shrinkingScale: 0.3, transitionDurationMs: 300 } })).toBe(true);
    expect(isSizeManipulationPower({ actions: [{ name: "Grow", description: "", sizeManipulationMode: "growth" }] })).toBe(true);
    expect(isSizeManipulationPower({ actions: [{ name: "Rapid Scale", description: "" }] })).toBe(false);
    const overrides: CharacterSizeManipulationOverride[] = [{ schemaVersion: 1, powerId: 6, growthScale: 2.5 }];
    expect(getSizeManipulationOverride(overrides, 6)).toEqual(overrides[0]);
    expect(getSizeManipulationOverride(overrides, 7)).toBeUndefined();
});

test("Power 6 Size editor validates scales and prevents duplicate action mappings without writes", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectPower(page, "Size", 6);
    const editor = page.locator('[data-power-size-editor="6"]');
    await expect(editor).toBeVisible();
    if (await editor.getByLabel("Growth scale").count() === 0) {
        await expect(editor.getByText("Size Manipulation is not configured for this power.")).toBeVisible();
        await editor.getByLabel("Enable Size Manipulation").check({ force: true });
    }
    await expect(editor.getByLabel("Growth scale")).toHaveValue("3");
    await expect(editor.getByLabel("Shrinking scale")).toHaveValue("0.3");
    await expect(editor.getByLabel("Transition duration in milliseconds")).toHaveValue("300");

    await editor.getByLabel("Growth scale").fill("3.5", { force: true });
    await expect(editor.getByRole("alert")).toContainText("Growth scale must be between 0.3 and 3");
    await editor.getByLabel("Growth scale").fill("3", { force: true });
    await editor.getByLabel("Transition duration in milliseconds").fill("750", { force: true });

    const growthSelect = page.getByLabel("Size Manipulation mapping for Giant Growth");
    const shrinkSelect = page.getByLabel("Size Manipulation mapping for Micro Shrink");
    const rapidScaleSelect = page.getByLabel("Size Manipulation mapping for Rapid Scale");
    await expect(rapidScaleSelect).toHaveValue("");
    await growthSelect.selectOption("growth", { force: true });
    await shrinkSelect.selectOption("shrinking", { force: true });
    await expect(rapidScaleSelect).toHaveValue("");
    await expect(page.getByText("Growth action")).toBeVisible();
    await expect(page.getByText("Shrinking action")).toBeVisible();

    // Selecting an already-used mode clears the previous mapping and prevents duplicates.
    await shrinkSelect.selectOption("growth", { force: true });
    await expect(growthSelect).toHaveValue("");
    await expect(shrinkSelect).toHaveValue("growth");
    await growthSelect.selectOption("growth", { force: true });
    await expect(shrinkSelect).toHaveValue("");
    await shrinkSelect.selectOption("shrinking", { force: true });
    await rapidScaleSelect.selectOption("shrinking", { force: true });
    await expect(shrinkSelect).toHaveValue("");
    await expect(rapidScaleSelect).toHaveValue("shrinking");
    await rapidScaleSelect.selectOption("", { force: true });
    await shrinkSelect.selectOption("shrinking", { force: true });
    await expect(rapidScaleSelect).toHaveValue("");
    expect(blocked).toEqual([]);
});

test("Size preview controls, one-hex footprint, and full sequence run without writes", async ({ page }) => {
    test.setTimeout(180_000);
    const blocked = await openPowersPage(page);
    await selectPower(page, "Size", 6);
    const editor = page.locator('[data-power-size-editor="6"]');
    await editor.getByLabel("Enable Size Manipulation").check({ force: true });
    await editor.getByLabel("Transition duration in milliseconds").fill("750", { force: true });
    await editor.getByRole("button", { name: "Show Size preview" }).click({ force: true });

    const preview = page.locator('[data-size-preview-id="power-size-preview-6"]');
    await expect(preview).toBeVisible();
    await expect(preview.getByText(/Visual demonstration only/)).toBeVisible();
    await expect(preview.getByText(/one hex/).first()).toBeVisible();
    await waitForSizePreviewReady(page, "power-size-preview-6");

    const ready = await readSizePreviewState(page, "power-size-preview-6");
    expect(ready?.phase).toBe("ready");
    expect(ready?.usingFallback).toBe(true);
    expect(ready?.modelUrl).toBe("generic-fallback");
    expect(ready?.footprintHexCount).toBe(1);
    expect(ready?.transitionDurationMs).toBe(750);
    expect(ready?.currentScale).toBeCloseTo(1, 2);

    await preview.getByRole("button", { name: /^Growth \(/ }).click({ force: true });
    await expect.poll(async () => (await readSizePreviewState(page, "power-size-preview-6"))?.currentScale ?? 0, { timeout: 30_000 }).toBeGreaterThan(2.9);
    const growthState = await readSizePreviewState(page, "power-size-preview-6");
    expect(growthState?.mode).toBe("growth");
    expect(growthState?.targetScale).toBe(3);
    expect(growthState?.currentScale).toBeCloseTo(3, 2);
    expect(growthState?.footprintScale).toBeCloseTo(1, 2);

    await preview.getByRole("button", { name: /^Shrinking \(/ }).click({ force: true });
    await expect.poll(async () => (await readSizePreviewState(page, "power-size-preview-6"))?.currentScale ?? 1, { timeout: 30_000 }).toBeLessThan(0.4);
    const shrinkingState = await readSizePreviewState(page, "power-size-preview-6");
    expect(shrinkingState?.mode).toBe("shrinking");
    expect(shrinkingState?.targetScale).toBe(0.3);
    expect(shrinkingState?.currentScale).toBeCloseTo(0.3, 2);
    expect(shrinkingState?.footprintScale).toBeCloseTo(1, 2);

    await preview.getByRole("button", { name: "Return to Normal" }).click({ force: true });
    await expect.poll(async () => (await readSizePreviewState(page, "power-size-preview-6"))?.currentScale ?? 0, { timeout: 30_000 }).toBeGreaterThan(0.95);
    const normalState = await readSizePreviewState(page, "power-size-preview-6");
    expect(normalState?.mode).toBe("normal");
    expect(normalState?.targetScale).toBe(1);
    expect(normalState?.currentScale).toBeCloseTo(1, 2);

    await page.evaluate(() => {
        const scoped = window as unknown as {
            __HALL_SIZE_PREVIEWS__?: Record<string, { getState: () => unknown }>;
            __HALL_SIZE_SEQUENCE_TRACE__?: SizeSequenceTraceEntry[];
            __HALL_SIZE_SEQUENCE_TIMER__?: number;
        };
        const trace: SizeSequenceTraceEntry[] = [];
        scoped.__HALL_SIZE_SEQUENCE_TRACE__ = trace;
        let lastKey = "";
        scoped.__HALL_SIZE_SEQUENCE_TIMER__ = window.setInterval(() => {
            const state = scoped.__HALL_SIZE_PREVIEWS__?.["power-size-preview-6"]?.getState() as { sequenceStep?: string; targetScale?: number; sequence?: string } | undefined;
            if (!state) return;
            const key = `${state.sequenceStep}|${state.targetScale}|${state.sequence}`;
            if (key === lastKey) return;
            lastKey = key;
            trace.push({
                step: state.sequenceStep ?? "",
                targetScale: state.targetScale ?? 0,
                sequence: state.sequence ?? "",
                at: performance.now(),
            });
        }, 40);
    });
    await preview.getByRole("button", { name: "Play full sequence" }).click({ force: true });
    await expect.poll(async () => {
        const state = await readSizePreviewState(page, "power-size-preview-6");
        return state?.sequence === "complete" && Math.abs(state.currentScale - 1) < 0.01;
    }, { timeout: 60_000 }).toBe(true);
    const completed = await readSizePreviewState(page, "power-size-preview-6");
    expect(completed?.sequence).toBe("complete");
    expect(completed?.sequenceStep).toBe("return-normal");
    expect(completed?.currentScale).toBeCloseTo(1, 2);
    expect(completed?.footprintScale).toBeCloseTo(1, 2);

    const trace = await page.evaluate(() => {
        const scoped = window as unknown as {
            __HALL_SIZE_SEQUENCE_TRACE__?: SizeSequenceTraceEntry[];
            __HALL_SIZE_SEQUENCE_TIMER__?: number;
        };
        if (scoped.__HALL_SIZE_SEQUENCE_TIMER__ !== undefined) {
            window.clearInterval(scoped.__HALL_SIZE_SEQUENCE_TIMER__);
        }
        return scoped.__HALL_SIZE_SEQUENCE_TRACE__ ?? [];
    });
    const growthIndex = trace.findIndex(entry => entry.step === "growth" && entry.sequence === "playing" && Math.abs(entry.targetScale - 3) < 0.001);
    const shrinkingIndex = trace.findIndex(entry => entry.step === "shrinking" && entry.sequence === "playing" && Math.abs(entry.targetScale - 0.3) < 0.001);
    const returnIndex = trace.findIndex(entry => entry.step === "return-normal" && entry.sequence === "complete" && Math.abs(entry.targetScale - 1) < 0.001);
    expect(growthIndex).toBeGreaterThanOrEqual(0);
    expect(shrinkingIndex).toBeGreaterThan(growthIndex);
    expect(returnIndex).toBeGreaterThan(shrinkingIndex);
    expect(trace.some(entry => entry.step === "normal" && entry.sequence === "playing" && Math.abs(entry.targetScale - 1) < 0.001)).toBe(true);
    expect(blocked).toEqual([]);
});

test("Character Rig Configuration page loads with the Size Manipulation section and no existing override mutations", async ({ page }) => {
    const blocked: string[] = [];
    await login(page);
    await page.route("**/api/admin/**", async route => {
        if (route.request().method() !== "GET") {
            blocked.push(`${route.request().method()} ${route.request().url()}`);
            await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Blocked test write." }) });
            return;
        }
        await route.continue();
    });
    await page.goto("/admin/character-rigs");
    await expect(page.getByRole("heading", { name: "Character Rig Configuration" })).toBeVisible();
    await expect(page.getByText("Generic rig settings")).toBeVisible();
    expect(blocked).toEqual([]);
});
