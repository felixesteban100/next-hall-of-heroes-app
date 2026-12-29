import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { expect, test, type Frame, type Locator, type Page } from "playwright/test";

const BASE_URL = process.env.HALL_TEST_BASE_URL || "http://localhost:3000";
const EVIDENCE_DIR = "test-results/cape-evidence";

type Vector3Tuple = [number, number, number];
type PreviewSnapshot = {
    ready: boolean;
    parts: Array<{ id: string; partId: string | null; assetId: string; geometry: string; materialColor: [number, number, number] | null; capeIngredientKind: string | null }>;
    capes: Array<{ partId: string | null; layerId: string | null; layerRole: string | null; disposed: boolean }>;
    motion: { mode: string; animationGroupCount: number };
    selected: { target: string; partId: string | null; attachment: { partId?: string; attachmentId?: string } | null; transformSpace: string };
};

function sessionToken(): string {
    const envText = fs.readFileSync(path.resolve(process.cwd(), ".env.local"), "utf8");
    const line = envText.split(/\r?\n/).find((item) => item.startsWith("ADMIN_SESSION_SECRET="));
    if (!line) throw new Error("ADMIN_SESSION_SECRET is missing from .env.local");
    const secret = line.slice("ADMIN_SESSION_SECRET=".length).trim().replace(/^"|"$/g, "");
    const timestamp = Math.floor(Date.now() / 1000).toString();
    return `${timestamp}.${createHmac("sha256", secret).update(timestamp).digest("hex")}`;
}

async function click(locator: Locator) {
    await locator.evaluate((element) => (element as HTMLElement).click());
}

async function setNativeValue(locator: Locator, value: string) {
    await locator.evaluate((element, nextValue) => {
        const target = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
        const prototype = target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        setter?.call(target, nextValue);
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
}

async function pollUntil<T>(label: string, fn: () => Promise<T | null | undefined | false>, timeout = 45_000, interval = 250): Promise<T> {
    const deadline = Date.now() + timeout;
    let lastError: unknown;
    while (Date.now() < deadline) {
        try {
            const value = await fn();
            if (value) return value;
        } catch (error) { lastError = error; }
        await new Promise((resolve) => setTimeout(resolve, interval));
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError instanceof Error ? lastError.message : String(lastError)}` : ""}`);
}

async function ensureSectionOpen(page: Page, id: string) {
    const section = page.locator(`[data-testid="cape-section-${id}"]`).first();
    await section.waitFor({ state: "attached" });
    const toggle = section.locator("button").first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await click(toggle);
    return section;
}

async function readRawAppearance(page: Page): Promise<any> {
    const raw = await page.locator("details").filter({ hasText: "Advanced configuration · Raw JSON" }).locator("textarea").first().inputValue();
    return JSON.parse(raw);
}

async function readCapeConfig(page: Page, capeId: string): Promise<any> {
    const config = await readRawAppearance(page);
    return (config.customParts ?? []).find((part: any) => part.id === capeId);
}

async function waitCapeConfig(page: Page, capeId: string, predicate: (cape: any) => boolean, label: string, timeout = 30_000): Promise<any> {
    return pollUntil(label, async () => {
        const cape = await readCapeConfig(page, capeId);
        return predicate(cape) ? cape : null;
    }, timeout);
}

async function editCapeField(page: Page, capeId: string, label: string, locatorFactory: () => Locator, value: string, predicate: (cape: any) => boolean) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        await setNativeValue(locatorFactory(), value);
        try {
            await pollUntil(label, async () => {
                const cape = await readCapeConfig(page, capeId);
                return predicate(cape) ? true : null;
            }, 2_500, 150);
            return;
        } catch (error) {
            lastError = error;
            await page.waitForTimeout(200);
        }
    }
    throw lastError instanceof Error ? lastError : new Error(`Unable to save ${label}`);
}

async function getPreview(page: Page) {
    const frameEl = page.locator("#character-appearance-preview-frame");
    await frameEl.waitFor({ state: "visible", timeout: 30_000 });
    const handle = await frameEl.elementHandle();
    const frame = await handle!.contentFrame();
    if (!frame) throw new Error("Preview iframe contentFrame is unavailable.");
    await frame.waitForFunction(() => Boolean((window as any).__H3D_APPEARANCE_PREVIEW__), null, { timeout: 30_000 });
    await frame.waitForFunction(() => {
        const snapshot = (window as any).__H3D_APPEARANCE_PREVIEW__?.getSnapshot?.();
        return Boolean(snapshot?.ready && snapshot.parts?.some((part: any) => part.assetId === "cape"));
    }, null, { timeout: 120_000 });
    return { frameEl, frame };
}

async function snapshot(frame: Frame): Promise<PreviewSnapshot> {
    return frame.evaluate(() => (window as any).__H3D_APPEARANCE_PREVIEW__.getSnapshot());
}

function colorTuple(hex: string): [number, number, number] {
    const value = hex.replace("#", "");
    return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255) as [number, number, number];
}

function colorPresent(colors: Array<[number, number, number] | null>, hex: string): boolean {
    const direct = colorTuple(hex);
    const linear = direct.map((channel) => (channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)));
    return colors.some((color) => {
        if (!color) return false;
        const matches = (target: number[]) => color.every((channel, index) => Math.abs(channel - target[index]) < 0.02);
        return matches(direct) || matches(linear);
    });
}

type HallTestState = {
    patchBodies: any[];
    blockedMutations: string[];
    pageErrors: string[];
};

async function setupHall(page: Page): Promise<HallTestState> {
    const state: HallTestState = { patchBodies: [], blockedMutations: [], pageErrors: [] };
    page.on("pageerror", (error) => state.pageErrors.push(error.message));
    await page.context().addCookies([{ name: "hoh_admin_session", value: sessionToken(), url: BASE_URL }]);
    await page.route("**/api/admin/**", async (route) => {
        const request = route.request();
        if (request.method() === "GET") {
            await route.continue();
            return;
        }
        state.blockedMutations.push(`${request.method()} ${request.url()}`);
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Database mutations are blocked in tests." }) });
    });
    return state;
}

async function openBatmanEditor(page: Page) {
    await page.addInitScript(() => { try { window.localStorage.removeItem("hall_of_heroes_cape_presets_v1"); } catch { /* ignore */ } });
    await page.goto(`${BASE_URL}/admin/character-rigs?q=Batman`, { waitUntil: "domcontentloaded" });
    const characterDetails = page.locator("details").filter({ hasText: "The Batman" }).first();
    await characterDetails.waitFor({ state: "visible", timeout: 30_000 });
    await characterDetails.locator("summary").first().evaluate((element) => (element as HTMLElement).click());
    const appearance = characterDetails.locator("details").filter({ hasText: "Character appearance" }).first();
    await appearance.locator("summary").first().evaluate((element) => (element as HTMLElement).click());
    const openButton = page.getByRole("button", { name: "Open 3D part editor" });
    await openButton.waitFor({ state: "visible" });
    await click(openButton);
    await page.locator('[data-testid="part-inspector"]').waitFor({ state: "visible", timeout: 30_000 });
    const preview = await getPreview(page);
    await page.locator('[data-testid="cape-editor"]').waitFor({ state: "visible", timeout: 30_000 });
    const raw = await readRawAppearance(page);
    const cape = (raw.customParts ?? []).find((part: any) => part.assetId === "cape");
    expect(cape, "Batman has a saved cape part").toBeTruthy();
    return { preview, capeId: String(cape.id) };
}

async function openLibrary(page: Page) {
    if (!(await page.locator('[data-testid="cape-modal"]').count())) {
        await click(page.locator('[data-testid="open-cape-presets"]'));
    }
    await page.locator('[data-testid="cape-modal"]').waitFor({ state: "visible", timeout: 10_000 });
    return page.locator('[data-testid="cape-modal"]');
}

function presetName(scope: Locator, name: string): Locator {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return scope.locator('[data-testid^="cape-preset-name-"]').filter({ hasText: new RegExp(`^${escaped}$`) });
}

test("Hall cape workflow: starter presets, JSON import/export validation and preview, preset library operations, reset confirmation, physics preview and undo/redo", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    console.log("STEP open editor");
    const { preview, capeId } = await openBatmanEditor(page);
    console.log("STEP editor open", capeId);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);
    const otherPartsBefore = baselineRaw.customParts.filter((part: any) => part.id !== capeId);
    const unrelatedBefore = {
        id: baselineCape.id, assetId: baselineCape.assetId, geometry: baselineCape.geometry, attachment: baselineCape.attachment,
        visible: baselineCape.visible, position: baselineCape.position, rotation: baselineCape.rotation, scale: baselineCape.scale,
        placement: baselineCape.placement,
    };

    // Reset confirmation: section reset is not destructive until confirmed.
    console.log("STEP reset section");
    const shapeSection = await ensureSectionOpen(page, "shape");
    await editCapeField(page, capeId, "shape length before reset", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    await click(shapeSection.locator('[data-testid="reset-section-shape"]'));
    await expect(shapeSection.locator('[data-testid="confirm-reset-shape"]')).toBeVisible();
    await click(shapeSection.locator('[data-testid="cancel-reset-shape"]'));
    expect(Math.abs(Number((await readCapeConfig(page, capeId)).capeDesign.shape.length) - 0.77)).toBeLessThan(1e-6);
    await click(shapeSection.locator('[data-testid="reset-section-shape"]'));
    await click(shapeSection.locator('[data-testid="confirm-reset-shape"]'));
    await waitCapeConfig(page, capeId, (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 1) < 1e-6, "shape section reset confirmed");
    await click(page.locator('[data-testid="reset-entire-cape"]'));
    await expect(page.locator('[data-testid="confirm-reset-entire-cape"]')).toBeVisible();
    await click(page.locator('[data-testid="cancel-reset-entire-cape"]'));
    expect((await page.locator('[data-testid="confirm-reset-entire-cape"]').count())).toBe(0);

    // Named starter preset library.
    console.log("STEP open library");
    const library = await openLibrary(page);
    for (const name of ["Classic Batman", "Dark Knight Batman", "Classic Superman", "Classic Thor", "Spawn", "Doctor Strange — Cloak of Levitation"]) {
        await expect(presetName(library, name)).toBeVisible();
    }
    console.log("STEP screenshot library");
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-preset-library.png` });
    console.log("STEP preview preset");

    // Preview a preset in 3D reversibly before applying it.
    const draftBeforePreview = await readCapeConfig(page, capeId);
    await click(library.locator('[data-testid="preview-preset-starter-classic-superman"]'));
    const previewModal = page.locator('[data-testid="cape-modal"]');
    await expect(previewModal).toContainText("Preview preset: Classic Superman");
    const summaryText = await previewModal.locator('[data-testid="cape-config-summary"]').innerText();
    expect(summaryText).toContain("#b31f2c");
    expect(summaryText).toContain("#86131e");
    expect(summaryText).toContain("classic");
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-preset-preview-summary.png` });
    await click(previewModal.locator('[data-testid="preview-preset-in-3d"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toBeVisible();
    await waitCapeConfig(page, capeId, (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#b31f2c", "Superman preview applied to draft");
    await pollUntil("Superman outer/lining layers rendered in live preview", async () => {
        const snap = await snapshot(preview.frame);
        const layerColors = snap.parts.filter((part) => part.partId === capeId && part.capeIngredientKind === "layer").map((part) => part.materialColor);
        return colorPresent(layerColors, "#b31f2c") && colorPresent(layerColors, "#86131e");
    }, 45_000);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-superman-preset.png` });
    await preview.frameEl.screenshot({ path: `${EVIDENCE_DIR}/hall-geometry-superman-preset.png` });
    await click(page.locator('[data-testid="cancel-cape-preview"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    const restored = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(draftBeforePreview.capeDesign), "cancel preview restores previous cape design");
    expect(restored.capeDesign).toEqual(draftBeforePreview.capeDesign);

    // Load Spawn preset, verify complex canonical construction, unrelated fields and preview rendering.
    console.log("STEP load spawn");
    await page.waitForTimeout(450);
    await openLibrary(page);
    await click(page.locator('[data-testid="load-preset-starter-spawn"]'));
    const spawnCape = await waitCapeConfig(page, capeId, (cape) => {
        const design = cape.capeDesign;
        return Boolean(design && design.layers?.length >= 5 && design.shoulders?.style === "layered" && design.shoulders?.collar?.enabled && design.decorations?.length === 5 && design.shape?.tornEdges && design.physics?.windResponse === 1.72);
    }, "Spawn preset loaded into draft");
    expect(spawnCape.capeDesign.layers.map((layer: any) => layer.role)).toEqual(expect.arrayContaining(["outer", "lining", "internal", "secondary"]));
    expect(spawnCape.capeDesign.layers.find((layer: any) => layer.name === "Right crimson tail").color.toLowerCase()).toBe("#8a1220");
    expect(spawnCape.capeDesign.shoulders.collar.height).toBeCloseTo(0.32, 6);
    expect(spawnCape.capeDesign.physics.gravity).toBeCloseTo(1.06, 6);
    expect(spawnCape.capeDesign.border.pattern).toBe("contrast");
    for (const key of Object.keys(unrelatedBefore) as Array<keyof typeof unrelatedBefore>) {
        expect(spawnCape[key], `unrelated cape field ${String(key)} preserved`).toEqual(unrelatedBefore[key]);
    }
    expect(baselineRaw.customParts.filter((part: any) => part.id !== capeId)).toEqual(otherPartsBefore);
    const rawAfterSpawn = await readRawAppearance(page);
    expect(rawAfterSpawn.customParts.filter((part: any) => part.id !== capeId)).toEqual(otherPartsBefore);
    await pollUntil("Spawn multi-layer geometry rendered without disposed capes", async () => {
        const snap = await snapshot(preview.frame);
        const capeParts = snap.parts.filter((part) => part.partId === capeId);
        const kinds = new Set(capeParts.map((part) => part.capeIngredientKind));
        return Boolean(snap.capes.length >= 4 && kinds.has("layer") && kinds.has("border") && kinds.has("shoulder") && kinds.has("decoration") && snap.capes.every((item) => !item.disposed));
    }, 45_000);
    const colors = await snapshot(preview.frame);
    const layerColors = colors.parts.filter((part) => part.partId === capeId && part.capeIngredientKind === "layer").map((part) => part.materialColor);
    const borderColors = colors.parts.filter((part) => part.partId === capeId && part.capeIngredientKind === "border").map((part) => part.materialColor);
    expect(colorPresent(layerColors, "#0a0b0d")).toBe(true);
    expect(colorPresent(layerColors, "#74101a")).toBe(true);
    expect(colorPresent(borderColors, "#3a3d45")).toBe(true);
    const overall = await ensureSectionOpen(page, "overall");
    await overall.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-spawn-complex-preset.png` });
    await preview.frameEl.screenshot({ path: `${EVIDENCE_DIR}/hall-geometry-spawn-complex-preset.png` });

    // Undo/redo around the preset load.
    await page.waitForTimeout(450);
    await click(page.getByRole("button", { name: "Undo", exact: true }));
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(draftBeforePreview.capeDesign), "undo restores cape before Spawn");
    await click(page.getByRole("button", { name: "Redo", exact: true }));
    await waitCapeConfig(page, capeId, (cape) => cape.capeDesign?.decorations?.length === 5 && String(cape.capeDesign?.layers?.[0]?.color).toLowerCase() === "#0a0b0d", "redo restores Spawn preset");

    // Physics preview controls drive the actual 3D preview.
    const physics = await ensureSectionOpen(page, "physics");
    await click(physics.locator('[data-testid="physics-motion-flight"]'));
    await pollUntil("flight motion reaches preview", async () => (await snapshot(preview.frame)).motion.mode === "flight");
    await expect(physics.locator('[data-testid="cape-physics-preview"]')).toContainText("Active preview motion: flight");
    await physics.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-physics-preview.png` });
    await click(physics.locator('[data-testid="physics-motion-rest"]'));
    await pollUntil("rest motion reaches preview", async () => (await snapshot(preview.frame)).motion.mode === "rest");

    // Export current cape JSON.
    await click(page.locator('[data-testid="open-cape-export"]'));
    const exportModal = page.locator('[data-testid="cape-modal"]');
    await expect(exportModal).toBeVisible();
    const exportText = await exportModal.locator('[data-testid="cape-json-export"]').inputValue();
    const exported = JSON.parse(exportText);
    expect(exported.format).toBe("hall-of-heroes.cape-config");
    expect(exported.version).toBe(1);
    expect(exported.design.layers).toHaveLength(5);
    expect(exported.design.physics.windResponse).toBe(1.72);
    expect(exported.design.decorations).toHaveLength(5);
    expect(exported.design.part).toBeUndefined();
    expect(exported.position).toBeUndefined();
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-json-export.png` });
    await click(exportModal.getByRole("button", { name: "Close" }).first());

    // Invalid JSON is rejected with useful errors and leaves the current cape draft unchanged.
    const spawnBeforeImport = await readCapeConfig(page, capeId);
    await click(page.locator('[data-testid="open-cape-import"]'));
    const importModal = page.locator('[data-testid="cape-modal"]');
    await setNativeValue(importModal.locator('[data-testid="cape-json-import"]'), JSON.stringify({ format: "hall-of-heroes.cape-config", version: 99, design: { layers: [] } }));
    await click(importModal.locator('[data-testid="validate-cape-import"]'));
    const importErrors = await importModal.locator('[data-testid="cape-import-errors"]').innerText();
    expect(importErrors).toContain("Unsupported cape config format version");
    expect(importErrors).toContain("current cape is unchanged");
    expect(await readCapeConfig(page, capeId)).toEqual(spawnBeforeImport);
    await setNativeValue(importModal.locator('[data-testid="cape-json-import"]'), "{ not valid json");
    await click(importModal.locator('[data-testid="validate-cape-import"]'));
    expect(await importModal.locator('[data-testid="cape-import-errors"]').innerText()).toContain("Invalid JSON");
    expect(await readCapeConfig(page, capeId)).toEqual(spawnBeforeImport);
    await importModal.getByRole("button", { name: "Close" }).first().click();

    // Valid imported config with contrasting outer, lining and border; preview first, then apply.
    const importedPayload = JSON.parse(exportText);
    importedPayload.design.layers.find((layer: any) => layer.role === "outer").color = "#1b2a6b";
    importedPayload.design.layers.find((layer: any) => layer.role === "lining").color = "#d4af37";
    importedPayload.design.border.color = "#b81d24";
    importedPayload.design.border.secondaryColor = "#f5d76e";
    importedPayload.design.border.pattern = "contrast";
    const importedJson = JSON.stringify(importedPayload);
    await click(page.locator('[data-testid="open-cape-import"]'));
    await setNativeValue(page.locator('[data-testid="cape-json-import"]'), importedJson);
    await click(page.locator('[data-testid="validate-cape-import"]'));
    const previewImport = page.locator('[data-testid="cape-modal"]');
    await expect(previewImport.getByText("Preview imported cape", { exact: true })).toBeVisible();
    const importSummary = await previewImport.locator('[data-testid="cape-config-summary"]').innerText();
    expect(importSummary).toContain("#1b2a6b");
    expect(importSummary).toContain("#d4af37");
    expect(importSummary).toContain("#b81d24");
    expect(await readCapeConfig(page, capeId)).toEqual(spawnBeforeImport);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-json-import-preview.png` });

    // 3D preview is reversible: cancel restores Spawn before the real apply.
    await click(previewImport.locator('[data-testid="preview-import-in-3d"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toBeVisible();
    await waitCapeConfig(page, capeId, (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#1b2a6b", "import preview applied to draft");
    await click(page.locator('[data-testid="cancel-cape-preview"]'));
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(spawnBeforeImport.capeDesign), "import preview cancelled");

    await page.waitForTimeout(450);
    await click(page.locator('[data-testid="open-cape-import"]'));
    await setNativeValue(page.locator('[data-testid="cape-json-import"]'), importedJson);
    await click(page.locator('[data-testid="validate-cape-import"]'));
    await click(page.locator('[data-testid="apply-imported-cape"]'));
    const importedCape = await waitCapeConfig(page, capeId, (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#1b2a6b" && String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "lining")?.color).toLowerCase() === "#d4af37" && String(cape.capeDesign?.border?.color).toLowerCase() === "#b81d24", "imported cape applied to draft");
    expect(String(importedCape.material.color).toLowerCase()).toBe("#1b2a6b");
    for (const key of Object.keys(unrelatedBefore) as Array<keyof typeof unrelatedBefore>) {
        expect(importedCape[key], `unrelated cape field ${String(key)} preserved after import`).toEqual(unrelatedBefore[key]);
    }
    expect((await readRawAppearance(page)).customParts.filter((part: any) => part.id !== capeId)).toEqual(otherPartsBefore);
    await pollUntil("imported contrasting layers and border rendered", async () => {
        const snap = await snapshot(preview.frame);
        const capeParts = snap.parts.filter((part) => part.partId === capeId);
        const layerColors = capeParts.filter((part) => part.capeIngredientKind === "layer").map((part) => part.materialColor);
        const borderColors = capeParts.filter((part) => part.capeIngredientKind === "border").map((part) => part.materialColor);
        return colorPresent(layerColors, "#1b2a6b") && colorPresent(layerColors, "#d4af37") && borderColors.length > 0 && colorPresent(borderColors, "#b81d24");
    }, 45_000);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-contrasting-imported.png` });
    await preview.frameEl.screenshot({ path: `${EVIDENCE_DIR}/hall-geometry-contrasting-imported.png` });

    // Preset library: save, validate duplicates, duplicate, rename, delete confirmation, export/import with collision handling.
    await openLibrary(page);
    const lib = page.locator('[data-testid="cape-modal"]');
    await setNativeValue(lib.locator('[data-testid="new-preset-name"]'), "Classic Batman");
    await click(lib.locator('[data-testid="save-current-preset"]'));
    expect(await lib.locator('[data-testid="cape-library-errors"]').innerText()).toContain("already exists");
    await setNativeValue(lib.locator('[data-testid="new-preset-name"]'), "QA Imported Colors");
    await click(lib.locator('[data-testid="save-current-preset"]'));
    await expect(lib.locator('[data-testid="cape-library-notice"]')).toContainText('Saved preset "QA Imported Colors"');
    await expect(presetName(lib, "QA Imported Colors")).toBeVisible();
    expect(await presetName(lib, "QA Imported Colors").count()).toBe(1);

    await click(lib.locator('[data-testid="duplicate-preset-starter-spawn"]'));
    await expect(lib.locator('[data-testid="cape-library-notice"]')).toContainText("Duplicated");
    const copiedRow = lib.locator('[data-testid^="cape-library-preset-"]').filter({ hasText: "Spawn copy" }).first();
    await expect(copiedRow).toBeVisible();
    const copiedId = (await copiedRow.getAttribute("data-testid"))!.replace("cape-library-preset-", "");
    await click(copiedRow.locator('[data-testid="rename-preset-' + copiedId + '"]'));
    await setNativeValue(copiedRow.locator('[data-testid="rename-preset-input"]'), "QA Renamed Cape");
    await click(copiedRow.locator('[data-testid="save-rename-preset"]'));
    await expect(presetName(lib, "QA Renamed Cape")).toBeVisible();
    const renamedRow = lib.locator('[data-testid^="cape-library-preset-"]').filter({ hasText: "QA Renamed Cape" }).first();
    const renamedId = (await renamedRow.getAttribute("data-testid"))!.replace("cape-library-preset-", "");
    await click(renamedRow.locator('[data-testid="delete-preset-' + renamedId + '"]'));
    await expect(renamedRow.getByText("Delete preset", { exact: false })).toBeVisible();
    await click(renamedRow.locator('[data-testid="cancel-delete-preset"]'));
    await expect(presetName(lib, "QA Renamed Cape")).toBeVisible();
    await click(renamedRow.locator('[data-testid="delete-preset-' + renamedId + '"]'));
    await click(renamedRow.locator('[data-testid="confirm-delete-preset"]'));
    await expect(presetName(lib, "QA Renamed Cape")).toHaveCount(0);

    // Export and import presets JSON: name collision imports a copy instead of overwriting.
    await click(lib.locator('[data-testid="export-presets"]'));
    const presetExportText = await page.locator('[data-testid="cape-json-export"]').inputValue();
    const presetExport = JSON.parse(presetExportText);
    expect(presetExport.format).toBe("hall-of-heroes.cape-preset-library");
    expect(presetExport.version).toBe(1);
    expect(presetExport.presets.some((preset: any) => preset.name === "QA Imported Colors")).toBe(true);
    expect(presetExport.presets.some((preset: any) => preset.name === "Classic Batman")).toBe(true);
    await click(page.locator('[data-testid="cape-modal"]').getByRole("button", { name: "Close" }).first());
    await page.waitForTimeout(200);
    await openLibrary(page);
    await click(page.locator('[data-testid="open-import-presets"]'));
    const presetImportModal = page.locator('[data-testid="cape-modal"]');
    const collisionPayload = { format: "hall-of-heroes.cape-preset-library", version: 1, presets: [{ name: "Classic Batman", description: "Imported copy", design: importedCape.capeDesign }] };
    await setNativeValue(presetImportModal.locator('[data-testid="cape-preset-import-text"]'), JSON.stringify(collisionPayload));
    await click(presetImportModal.locator('[data-testid="validate-preset-import"]'));
    await expect(presetImportModal.locator('[data-testid="cape-preset-import-preview"]')).toContainText("Classic Batman");
    await click(presetImportModal.locator('[data-testid="confirm-import-presets"]'));
    const libAfterImport = page.locator('[data-testid="cape-modal"]');
    await expect(libAfterImport.locator('[data-testid="cape-library-notice"]')).toContainText("Imported 1 preset");
    await expect(presetName(libAfterImport, "Classic Batman 2")).toBeVisible();
    await expect(presetName(libAfterImport, "Classic Batman")).toHaveCount(1);

    // Library persistence is browser localStorage, separate from character records.
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("hall_of_heroes_cape_presets_v1") || "null"));
    expect(stored?.format).toBe("hall-of-heroes.cape-preset-library");
    expect(stored.presets.some((preset: any) => preset.name === "QA Imported Colors" && preset.source === "user")).toBe(true);
    expect(stored.presets.some((preset: any) => preset.name === "Classic Batman 2" && preset.source === "user")).toBe(true);
    expect(stored.presets.some((preset: any) => preset.name === "Classic Batman" && preset.source === "starter" && preset.design.layers.some((layer: any) => String(layer.color).toLowerCase() === "#0f1117"))).toBe(true);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-cape-preset-library-after-import.png` });
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});
