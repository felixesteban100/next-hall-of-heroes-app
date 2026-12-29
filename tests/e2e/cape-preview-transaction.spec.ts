import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { expect, test, type Frame, type Locator, type Page } from "playwright/test";

const BASE_URL = process.env.HALL_TEST_BASE_URL || "http://localhost:3000";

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

async function pollUntil<T>(label: string, fn: () => Promise<T | null | undefined | false>, timeout = 45_000, interval = 200): Promise<T> {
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
            }, 3_000, 150);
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

async function setupHall(page: Page) {
    const state = {
        blockedMutations: [] as string[],
        pageErrors: [] as string[],
        patchBodies: [] as any[],
        allowSave: false,
    };
    page.on("pageerror", (error) => state.pageErrors.push(error.message));
    await page.context().addCookies([{ name: "hoh_admin_session", value: sessionToken(), url: BASE_URL }]);
    await page.route("**/api/admin/**", async (route) => {
        const request = route.request();
        if (request.method() === "GET") {
            await route.continue();
            return;
        }
        if (request.method() === "PATCH" && request.url().includes("/api/admin/character-rigs") && state.allowSave) {
            const body = request.postDataJSON() as any;
            state.patchBodies.push(body);
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    verified: true,
                    equipment: body?.saveAll?.equipment ?? [],
                    appearanceConfig: body?.saveAll?.appearanceConfig,
                }),
            });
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
    return { preview, capeId: String(cape.id), frame: preview.frame as Frame };
}

async function openLibrary(page: Page) {
    if (!(await page.locator('[data-testid="cape-modal"]').count())) {
        await click(page.locator('[data-testid="open-cape-presets"]'));
    }
    await page.locator('[data-testid="cape-modal"]').waitFor({ state: "visible", timeout: 10_000 });
    return page.locator('[data-testid="cape-modal"]');
}

async function startPresetPreview(page: Page, presetId: string) {
    const library = await openLibrary(page);
    await click(library.locator(`[data-testid="preview-preset-${presetId}"]`));
    const previewModal = page.locator('[data-testid="cape-modal"]');
    await expect(previewModal).toContainText("Preview preset:");
    await click(previewModal.locator('[data-testid="preview-preset-in-3d"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toBeVisible();
}

async function readRigControls(page: Page): Promise<string[]> {
    const aside = page.locator("aside").filter({ hasText: "Generic rig & proportions" }).first();
    if ((await aside.locator("select, input").count()) === 0) {
        await click(aside.getByRole("button", { name: "Expand", exact: true }));
    }
    await aside.locator("select, input").first().waitFor({ state: "attached" });
    return aside.locator("select, input").evaluateAll((inputs) => inputs.map((input) => {
        const element = input as HTMLInputElement | HTMLSelectElement;
        const label = element.closest("label")?.textContent?.trim().split(/\s+/).slice(0, 3).join(" ") ?? "";
        return `${element.tagName}:${element.getAttribute("aria-label") ?? label}:${element.value}`;
    }));
}

async function readEquipmentControls(page: Page): Promise<string[]> {
    return page.getByLabel("Select equipment to edit").locator("option").evaluateAll((options) => options.map((option) => {
        const element = option as HTMLOptionElement;
        return `${element.value}:${element.textContent ?? ""}`;
    }));
}

function withoutSelectedCape(raw: any, capeId: string) {
    const { customParts = [], ...rest } = raw;
    return { rest, siblings: customParts.filter((part: any) => part.id !== capeId) };
}

async function ensureSiblingPart(page: Page, capeId: string): Promise<{ raw: any; siblingId: string }> {
    let raw = await readRawAppearance(page);
    let sibling = (raw.customParts ?? []).find((part: any) => part.id !== capeId);
    if (!sibling) {
        await click(page.getByRole("button", { name: "+ Add part", exact: true }));
        raw = await pollUntil("sibling part added", async () => {
            const next = await readRawAppearance(page);
            return (next.customParts ?? []).some((part: any) => part.id !== capeId) ? next : null;
        });
        // Selecting a new primitive can normalize its transform in the preview.
        await page.waitForTimeout(700);
        await page.getByLabel("Select 3D part to edit").selectOption(capeId);
        await page.locator('[data-testid="cape-editor"]').waitFor({ state: "visible", timeout: 30_000 });
        await page.waitForTimeout(300);
        raw = await readRawAppearance(page);
        sibling = (raw.customParts ?? []).find((part: any) => part.id !== capeId);
    }
    expect(sibling, "A sibling appearance part exists").toBeTruthy();
    return { raw, siblingId: String(sibling.id) };
}

async function closeCapeModal(page: Page) {
    const modal = page.locator('[data-testid="cape-modal"]');
    if (await modal.count()) {
        await click(modal.locator('button[aria-label="Close dialog"]').first());
        await expect(modal).toHaveCount(0);
    }
}

async function exportCapeJson(page: Page): Promise<string> {
    await click(page.locator('[data-testid="open-cape-export"]'));
    const modal = page.locator('[data-testid="cape-modal"]');
    await modal.waitFor({ state: "visible", timeout: 10_000 });
    const text = await modal.locator('[data-testid="cape-json-export"]').inputValue();
    await closeCapeModal(page);
    return text;
}

test("live cape preview is one undo transaction; cancel, keep and history navigation resolve it safely", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    const initialRaw = await readRawAppearance(page);
    const initialCape = initialRaw.customParts.find((part: any) => part.id === capeId);
    const unrelatedCapeFields = ["id", "assetId", "geometry", "attachment", "visible", "position", "rotation", "scale", "placement"] as const;
    const rigBefore = await readRigControls(page);
    const equipmentBefore = await readEquipmentControls(page);

    const shapeSection = await ensureSectionOpen(page, "shape");
    await editCapeField(page, capeId, "edit one length", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    const afterEditOne = await readCapeConfig(page, capeId);
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "edit two length", () => shapeSection.locator('[aria-label="Length"]'), "0.83", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.83) < 1e-6);
    const afterEditTwo = await readCapeConfig(page, capeId);
    await page.waitForTimeout(450);

    // Leave a redo entry before the preview starts.
    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(afterEditOne.capeDesign), "undo to post-edit-one baseline");
    const baseline = await readCapeConfig(page, capeId);
    await expect(redoButton).toBeEnabled();

    // Start preview, make several adjustments, then cancel.
    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toBeVisible();
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toContainText("Classic Superman");
    const previewBeforeCancel = await readCapeConfig(page, capeId);
    expect(JSON.stringify(previewBeforeCancel.capeDesign)).not.toBe(JSON.stringify(baseline.capeDesign));

    await click(page.locator('[data-testid="cancel-cape-preview"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    const restored = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baseline), "cancel restores exact baseline");
    expect(restored.capeDesign).toEqual(baseline.capeDesign);
    expect(restored.material).toEqual(baseline.material);
    expect(String(restored.capeTopWidth)).toBe(String(baseline.capeTopWidth));

    // The exact review bug: preview -> cancel -> Undo must not resurrect the preview.
    await click(undoButton);
    const undone = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(initialCape.capeDesign), "undo after cancel goes to previous genuine edit");
    expect(JSON.stringify(undone.capeDesign)).not.toBe(JSON.stringify(previewBeforeCancel.capeDesign));
    expect(undone.material).toEqual(initialCape.material);

    // Previously existing redo history survives cancellation.
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(baseline.capeDesign), "redo after undo returns to preview baseline");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(afterEditTwo.capeDesign), "pre-existing redo entry remains usable after cancel");

    // Undo during an active preview resolves the transaction, then navigates history.
    await page.waitForTimeout(450);
    await startPresetPreview(page, "starter-spawn");
    await editCapeField(page, capeId, "preview length during undo", () => shapeSection.locator('[aria-label="Length"]'), "0.61", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.61) < 1e-6);
    const previewDuringUndo = await readCapeConfig(page, capeId);
    await expect(undoButton).toBeEnabled();
    await click(undoButton);
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    const undoneFromPreview = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(baseline.capeDesign), "undo during preview cancels preview before undo");
    expect(JSON.stringify(undoneFromPreview.capeDesign)).not.toBe(JSON.stringify(previewDuringUndo.capeDesign));

    // Restore the post-edit-two state, then leave redo history before another preview.
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(afterEditTwo.capeDesign), "redo back to post-edit-two");
    await page.waitForTimeout(450);
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(baseline.capeDesign), "prepare redo entry before preview");
    await page.waitForTimeout(450);

    // Redo during an active preview also resolves the transaction safely.
    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview top width during redo", () => shapeSection.locator('[aria-label="Top width"]'), "1.39", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.39) < 1e-6);
    await expect(redoButton).toBeEnabled();
    await click(redoButton);
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(afterEditTwo.capeDesign), "redo during preview cancels preview before redo");

    // Keep the preview as exactly one normal undo step.
    await page.waitForTimeout(450);
    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "kept preview length", () => shapeSection.locator('[aria-label="Length"]'), "0.89", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.89) < 1e-6);
    await editCapeField(page, capeId, "kept preview top width", () => shapeSection.locator('[aria-label="Top width"]'), "1.25", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.25) < 1e-6);
    const acceptedPreview = await readCapeConfig(page, capeId);
    await click(page.locator('[data-testid="keep-cape-preview"]'));
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(acceptedPreview), "keep leaves accepted preview in draft");

    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(afterEditTwo), "one undo restores pre-preview baseline");
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baseline), "second undo reaches previous genuine edit, proving one preview entry");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(afterEditTwo), "redo returns to pre-preview baseline");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(acceptedPreview), "redo restores accepted preview");

    // Normal editing and normal undo/redo still work after the preview transactions.
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "normal edit after preview", () => shapeSection.locator('[aria-label="Folds"]'), "1.65", (cape) => Math.abs(Number(cape.capeDesign?.shape?.foldIntensity) - 1.65) < 1e-6);
    await page.waitForTimeout(450);
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(acceptedPreview), "normal undo after preview");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => Math.abs(Number(cape.capeDesign?.shape?.foldIntensity) - 1.65) < 1e-6, "normal redo after preview");

    // Sibling parts, other appearance data, equipment and rig draft stay unchanged.
    const finalRaw = await readRawAppearance(page);
    const finalCape = finalRaw.customParts.find((part: any) => part.id === capeId);
    const initialUnrelated = withoutSelectedCape(initialRaw, capeId);
    const finalUnrelated = withoutSelectedCape(finalRaw, capeId);
    expect(finalUnrelated.siblings).toEqual(initialUnrelated.siblings);
    expect(finalUnrelated.rest).toEqual(initialUnrelated.rest);
    for (const key of unrelatedCapeFields) {
        expect(finalCape[key], `unrelated cape field ${key} preserved`).toEqual(initialCape[key]);
    }
    expect(await readEquipmentControls(page)).toEqual(equipmentBefore);
    expect(await readRigControls(page)).toEqual(rigBefore);
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("switching parts or closing the preview cancels the active preview and restores the baseline", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);

    let raw = await readRawAppearance(page);
    let otherPart = raw.customParts.find((part: any) => part.id !== capeId);
    if (!otherPart) {
        await click(page.getByRole("button", { name: "+ Add part", exact: true }));
        raw = await pollUntil("sibling part added", async () => {
            const next = await readRawAppearance(page);
            const parts = next.customParts ?? [];
            return parts.length >= 2 ? next : null;
        });
        otherPart = raw.customParts.find((part: any) => part.id !== capeId);
        await page.getByLabel("Select 3D part to edit").selectOption(capeId);
        await page.locator('[data-testid="cape-editor"]').waitFor({ state: "visible", timeout: 30_000 });
    }
    const otherPartId = String(otherPart.id);
    const equipmentBefore = await readEquipmentControls(page);
    const beforePreviewRaw = await readRawAppearance(page);
    const beforePreviewCape = beforePreviewRaw.customParts.find((part: any) => part.id === capeId);

    // Make a genuine edit so we can verify that switching cancels only the preview transaction.
    const shapeSection = await ensureSectionOpen(page, "shape");
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "baseline edit before switching", () => shapeSection.locator('[aria-label="Length"]'), "0.79", (capeConfig) => Math.abs(Number(capeConfig.capeDesign?.shape?.length) - 0.79) < 1e-6);
    await page.waitForTimeout(450);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);

    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview edit before switching part", () => shapeSection.locator('[aria-label="Length"]'), "0.93", (capeConfig) => Math.abs(Number(capeConfig.capeDesign?.shape?.length) - 0.93) < 1e-6);
    expect(JSON.stringify((await readCapeConfig(page, capeId)).capeDesign)).not.toBe(JSON.stringify(baselineCape.capeDesign));

    await page.getByLabel("Select 3D part to edit").selectOption(otherPartId);
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="cape-editor"]')).toHaveCount(0);
    await pollUntil("switching part restores pre-preview cape baseline", async () => {
        const restored = await readCapeConfig(page, capeId);
        return JSON.stringify(restored) === JSON.stringify(baselineCape);
    });
    // Selecting a sibling primitive can let the preview normalize that part's
    // transform. Wait for it to settle; it is unrelated to the cape transaction.
    await page.waitForTimeout(700);

    await page.getByLabel("Select 3D part to edit").selectOption(capeId);
    await page.locator('[data-testid="cape-editor"]').waitFor({ state: "visible", timeout: 30_000 });
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    expect(await readCapeConfig(page, capeId)).toEqual(baselineCape);

    // The temporary transaction is gone: history navigation never shows the
    // cancelled preview, and still reaches the genuine edits around it.
    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    let undoCount = 0;
    while (JSON.stringify((await readCapeConfig(page, capeId)).capeDesign) !== JSON.stringify(beforePreviewCape.capeDesign)) {
        if (undoCount >= 2) throw new Error("Undo did not reach the genuine edit before the cancelled preview.");
        await click(undoButton);
        undoCount += 1;
        await page.waitForTimeout(150);
        const current = await readCapeConfig(page, capeId);
        expect(current.capeDesign?.shape?.length).not.toBe(0.93);
    }
    let redoCount = 0;
    while (JSON.stringify((await readCapeConfig(page, capeId)).capeDesign) !== JSON.stringify(baselineCape.capeDesign)) {
        if (redoCount >= 2) throw new Error("Redo did not restore the genuine edit after the cancelled preview.");
        await click(redoButton);
        redoCount += 1;
        await page.waitForTimeout(150);
    }
    await waitCapeConfig(page, capeId, (capeConfig) => JSON.stringify(capeConfig) === JSON.stringify(baselineCape), "history returns to baseline after cancelled preview");

    // Closing the preview while it is active also resolves and removes the transaction.
    await ensureSectionOpen(page, "shape");
    await startPresetPreview(page, "starter-spawn");
    await editCapeField(page, capeId, "preview edit before closing preview", () => shapeSection.locator('[aria-label="Length"]'), "0.65", (capeConfig) => Math.abs(Number(capeConfig.capeDesign?.shape?.length) - 0.65) < 1e-6);
    await click(page.getByRole("button", { name: "Close preview", exact: true }));
    await page.locator("#character-appearance-preview-frame").waitFor({ state: "detached", timeout: 30_000 });
    await click(page.getByRole("button", { name: "Open 3D part editor" }));
    await page.locator('[data-testid="part-inspector"]').waitFor({ state: "visible", timeout: 30_000 });
    await getPreview(page);
    if (!(await page.locator('[data-testid="cape-editor"]').count())) {
        await page.getByLabel("Select 3D part to edit").selectOption(capeId);
    }
    await page.locator('[data-testid="cape-editor"]').waitFor({ state: "visible", timeout: 30_000 });
    await expect(page.locator('[data-testid="cape-live-preview-banner"]')).toHaveCount(0);
    expect(await readCapeConfig(page, capeId)).toEqual(baselineCape);
    expect(await readEquipmentControls(page)).toEqual(equipmentBefore);

    const finalUnrelated = withoutSelectedCape(await readRawAppearance(page), capeId);
    const beforeUnrelated = withoutSelectedCape(beforePreviewRaw, capeId);
    expect(finalUnrelated.rest).toEqual(beforeUnrelated.rest);
    expect(finalUnrelated.siblings.map((part: any) => part.id)).toEqual(beforeUnrelated.siblings.map((part: any) => part.id));
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("Save All during active cape preview saves the preview once and keeps one undo entry", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    await ensureSiblingPart(page, capeId);
    const beforeEditRaw = await readRawAppearance(page);
    const beforeEditCape = beforeEditRaw.customParts.find((part: any) => part.id === capeId);
    const equipmentBefore = await readEquipmentControls(page);
    const rigBefore = await readRigControls(page);
    const banner = page.locator('[data-testid="cape-live-preview-banner"]');

    const shapeSection = await ensureSectionOpen(page, "shape");
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "baseline edit before Save All preview", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    await page.waitForTimeout(450);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);

    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length for Save All", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width for Save All", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    const previewCape = await readCapeConfig(page, capeId);
    expect(JSON.stringify(previewCape.capeDesign)).not.toBe(JSON.stringify(baselineCape.capeDesign));
    await expect(banner).toBeVisible();

    state.allowSave = true;
    await click(page.getByRole("button", { name: /Save All/ }));
    const savedBody = await pollUntil("Save All PATCH request captured", async () => state.patchBodies[0] ?? null, 30_000);
    await expect(page.getByText("All changes saved to the database.", { exact: false })).toBeVisible({ timeout: 30_000 });
    await expect(banner).toHaveCount(0);

    const savedAppearance = savedBody.saveAll?.appearanceConfig;
    expect(savedAppearance).toBeTruthy();
    const savedCape = (savedAppearance.customParts ?? []).find((part: any) => part.id === capeId);
    expect(savedCape, "Saved payload contains the cape part").toBeTruthy();
    expect(savedCape.capeDesign).toEqual(previewCape.capeDesign);
    expect(savedCape.material).toEqual(previewCape.material);
    expect(savedCape.capeDesign?.shape?.length).toBeCloseTo(0.91, 6);
    expect(savedCape.capeDesign?.shape?.topWidth).toBeCloseTo(1.31, 6);

    const savedUnrelated = withoutSelectedCape(savedAppearance, capeId);
    const baselineUnrelated = withoutSelectedCape(baselineRaw, capeId);
    expect(savedUnrelated.siblings).toEqual(baselineUnrelated.siblings);
    expect(savedUnrelated.rest).toEqual(baselineUnrelated.rest);
    expect(state.patchBodies).toHaveLength(1);
    expect(await readEquipmentControls(page)).toEqual(equipmentBefore);
    expect(await readRigControls(page)).toEqual(rigBefore);

    // Save All keeps the preview as one undoable edit and follows normal save history semantics.
    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "undo after Save All restores pre-preview baseline");
    await expect(page.getByText("All changes saved to the database.", { exact: false })).toHaveCount(0);
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(beforeEditCape), "second undo reaches the earlier genuine edit, proving one preview entry despite saving");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo returns to pre-preview baseline after Save All");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape.capeDesign) === JSON.stringify(previewCape.capeDesign) && JSON.stringify(cape.material) === JSON.stringify(previewCape.material), "redo restores the saved preview draft");
    expect(await readEquipmentControls(page)).toEqual(equipmentBefore);
    expect(await readRigControls(page)).toEqual(rigBefore);
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("loading another preset during active preview cancels the preview before loading and records one undo step", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    const initialRaw = await readRawAppearance(page);
    const initialCape = initialRaw.customParts.find((part: any) => part.id === capeId);
    const unrelatedCapeFields = ["id", "assetId", "geometry", "attachment", "visible", "position", "rotation", "scale", "placement"] as const;
    const banner = page.locator('[data-testid="cape-live-preview-banner"]');

    const shapeSection = await ensureSectionOpen(page, "shape");
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "genuine edit before preset load preview", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    await page.waitForTimeout(450);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);

    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length before preset load", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width before preset load", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    const previewCape = await readCapeConfig(page, capeId);
    await expect(banner).toBeVisible();

    const library = await openLibrary(page);
    await click(library.locator('[data-testid="load-preset-starter-spawn"]'));
    await expect(page.locator('[data-testid="cape-modal"]')).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    const spawned = await waitCapeConfig(page, capeId, (cape) => {
        const design = cape.capeDesign;
        return (design?.layers?.length ?? 0) >= 5
            && design?.shoulders?.style === "layered"
            && design?.shoulders?.collar?.enabled === true
            && (design?.decorations?.length ?? 0) === 5
            && design?.shape?.tornEdges === true
            && Math.abs(Number(design?.physics?.windResponse) - 1.72) < 1e-6;
    }, "Spawn preset becomes current draft after resolving the active preview");
    await page.waitForTimeout(350);
    const spawnedStable = await readCapeConfig(page, capeId);
    expect(JSON.stringify(spawned.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));

    // The cancelled preview is not an intermediate undo step: undo goes straight to baseline, then to the genuine edit before it.
    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(undoButton);
    const undoOne = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "undo after loading preset restores pre-preview baseline");
    expect(JSON.stringify(undoOne.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "second undo reaches the genuine edit before the cancelled preview");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo returns to pre-preview baseline");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(spawnedStable), "redo restores the loaded preset without duplicate entries");

    const finalRaw = await readRawAppearance(page);
    const finalCape = finalRaw.customParts.find((part: any) => part.id === capeId);
    const initialUnrelated = withoutSelectedCape(initialRaw, capeId);
    const finalUnrelated = withoutSelectedCape(finalRaw, capeId);
    expect(finalUnrelated.siblings).toEqual(initialUnrelated.siblings);
    expect(finalUnrelated.rest).toEqual(initialUnrelated.rest);
    for (const key of unrelatedCapeFields) {
        expect(finalCape[key], `unrelated cape field ${key} preserved after preset load`).toEqual(initialCape[key]);
    }
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("explicitly applying an imported cape during active preview cancels the preview and applies the import once", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    await ensureSiblingPart(page, capeId);
    const initialRaw = await readRawAppearance(page);
    const beforeEditRaw = await readRawAppearance(page);
    const beforeEditCape = beforeEditRaw.customParts.find((part: any) => part.id === capeId);
    const unrelatedCapeFields = ["id", "assetId", "geometry", "attachment", "visible", "position", "rotation", "scale", "placement"] as const;
    const banner = page.locator('[data-testid="cape-live-preview-banner"]');

    const shapeSection = await ensureSectionOpen(page, "shape");
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "genuine edit before imported cape preview", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    await page.waitForTimeout(450);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);

    const exportText = await exportCapeJson(page);
    const exported = JSON.parse(exportText);
    const importedDesign = exported.design ?? exported;
    const importedOuter = (importedDesign.layers ?? []).find((layer: any) => layer.role === "outer") ?? importedDesign.layers?.[0];
    expect(importedOuter, "Exported cape has an outer layer").toBeTruthy();
    importedOuter.color = "#1b2a6b";
    importedDesign.shape = { ...(importedDesign.shape ?? {}), length: 0.69, topWidth: 1.11 };
    const importedJson = JSON.stringify(exported);

    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length before applying import", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width before applying import", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    const previewCape = await readCapeConfig(page, capeId);
    await expect(banner).toBeVisible();

    const modal = page.locator('[data-testid="cape-modal"]');
    await click(page.locator('[data-testid="open-cape-import"]'));
    await modal.waitFor({ state: "visible", timeout: 10_000 });
    await setNativeValue(modal.locator('[data-testid="cape-json-import"]'), importedJson);
    await click(modal.locator('[data-testid="validate-cape-import"]'));
    const applyButton = modal.locator('[data-testid="apply-imported-cape"]');
    await applyButton.waitFor({ state: "visible", timeout: 10_000 });
    // Repeated apply clicks must not finalize the same preview transaction twice or add duplicate history.
    await applyButton.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
    await expect(modal).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    const importedCape = await waitCapeConfig(page, capeId, (cape) => {
        const outer = (cape.capeDesign?.layers ?? []).find((layer: any) => layer.role === "outer") ?? cape.capeDesign?.layers?.[0];
        return String(outer?.color).toLowerCase() === "#1b2a6b"
            && Math.abs(Number(cape.capeDesign?.shape?.length) - 0.69) < 1e-6
            && Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.11) < 1e-6;
    }, "imported cape configuration becomes the current draft");
    await page.waitForTimeout(350);
    const importedStable = await readCapeConfig(page, capeId);
    expect(JSON.stringify(importedStable.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));

    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(undoButton);
    const undoOne = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "undo after import apply restores pre-preview baseline");
    expect(JSON.stringify(undoOne.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(beforeEditCape), "second undo reaches the earlier genuine edit, proving import added one entry");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo returns to pre-preview baseline after import apply");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(importedStable), "redo restores the applied import without duplicate entries");

    const finalRaw = await readRawAppearance(page);
    const finalCape = finalRaw.customParts.find((part: any) => part.id === capeId);
    const initialUnrelated = withoutSelectedCape(initialRaw, capeId);
    const finalUnrelated = withoutSelectedCape(finalRaw, capeId);
    expect(finalUnrelated.siblings).toEqual(initialUnrelated.siblings);
    expect(finalUnrelated.rest).toEqual(initialUnrelated.rest);
    for (const key of unrelatedCapeFields) {
        expect(finalCape[key], `unrelated cape field ${key} preserved after import apply`).toEqual(baselineCape[key]);
    }
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("failed validation preserves the active preview, and repeated keep or cancel resolves the transaction once", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    const initialRaw = await readRawAppearance(page);
    const initialCape = initialRaw.customParts.find((part: any) => part.id === capeId);
    const banner = page.locator('[data-testid="cape-live-preview-banner"]');

    const shapeSection = await ensureSectionOpen(page, "shape");
    await page.waitForTimeout(450);
    await editCapeField(page, capeId, "genuine edit before validation failure preview", () => shapeSection.locator('[aria-label="Length"]'), "0.77", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.77) < 1e-6);
    await page.waitForTimeout(450);
    const baselineRaw = await readRawAppearance(page);
    const baselineCape = baselineRaw.customParts.find((part: any) => part.id === capeId);

    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length before invalid import", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width before invalid import", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    const previewCape = await readCapeConfig(page, capeId);
    await expect(banner).toBeVisible();

    // Invalid cape import validation fails without touching the active preview or its history.
    const modal = page.locator('[data-testid="cape-modal"]');
    await click(page.locator('[data-testid="open-cape-import"]'));
    await modal.waitFor({ state: "visible", timeout: 10_000 });
    await setNativeValue(modal.locator('[data-testid="cape-json-import"]'), JSON.stringify({ format: "hall-of-heroes.cape-config", version: 99, design: { layers: [] } }));
    await click(modal.locator('[data-testid="validate-cape-import"]'));
    const importErrors = modal.locator('[data-testid="cape-import-errors"]');
    await expect(importErrors).toBeVisible({ timeout: 10_000 });
    await expect(importErrors).toContainText("current cape is unchanged");
    await expect(modal.locator('[data-testid="apply-imported-cape"]')).toHaveCount(0);
    await click(modal.locator('[data-testid="validate-cape-import"]'));
    await expect(importErrors).toBeVisible({ timeout: 10_000 });
    await closeCapeModal(page);
    await expect(banner).toBeVisible();
    expect(await readCapeConfig(page, capeId)).toEqual(previewCape);

    // Invalid preset library import also leaves the active cape preview intact.
    const library = await openLibrary(page);
    await click(library.locator('[data-testid="open-import-presets"]'));
    await modal.waitFor({ state: "visible", timeout: 10_000 });
    await setNativeValue(modal.locator('[data-testid="cape-preset-import-text"]'), "{ not valid preset json");
    await click(modal.locator('[data-testid="validate-preset-import"]'));
    const presetErrors = modal.locator('[data-testid="cape-preset-import-errors"]');
    await expect(presetErrors).toBeVisible({ timeout: 10_000 });
    await expect(presetErrors).toContainText("library is unchanged");
    await closeCapeModal(page);
    await expect(banner).toBeVisible();
    expect(await readCapeConfig(page, capeId)).toEqual(previewCape);

    // The preview transaction is still intact after both validation failures: cancel restores baseline,
    // and history contains only the genuine edits around it.
    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(page.locator('[data-testid="cancel-cape-preview"]'));
    await expect(banner).toHaveCount(0);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "cancel after failed validation restores pre-preview baseline");
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "undo after failed validation preview reaches the earlier genuine edit");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo restores the pre-preview genuine edit");

    // Repeated Cancel clicks resolve the same preview transaction only once.
    await page.waitForTimeout(450);
    await startPresetPreview(page, "starter-spawn");
    await editCapeField(page, capeId, "preview length for repeated cancel", () => shapeSection.locator('[aria-label="Length"]'), "0.65", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.65) < 1e-6);
    const cancelButton = page.locator('[data-testid="cancel-cape-preview"]');
    await cancelButton.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
    await expect(banner).toHaveCount(0);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "repeated cancel restores baseline once");
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "undo after repeated cancel reaches the earlier genuine edit, proving double cancel did not pop twice");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo after repeated cancel returns to baseline");

    // Repeated Keep clicks finalize the same preview transaction only once.
    await page.waitForTimeout(450);
    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length for repeated keep", () => shapeSection.locator('[aria-label="Length"]'), "0.89", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.89) < 1e-6);
    const keptPreview = await readCapeConfig(page, capeId);
    const keepButton = page.locator('[data-testid="keep-cape-preview"]');
    await keepButton.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
    await expect(banner).toHaveCount(0);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(keptPreview), "repeated keep leaves the accepted preview once");
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "undo after repeated keep restores pre-preview baseline");
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "second undo reaches the earlier genuine edit, proving double keep did not add duplicate history");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(baselineCape), "redo returns to pre-preview baseline after repeated keep");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(keptPreview), "redo restores the kept preview without duplicate entries");

    const finalUnrelated = withoutSelectedCape(await readRawAppearance(page), capeId);
    const initialUnrelated = withoutSelectedCape(initialRaw, capeId);
    expect(finalUnrelated.siblings).toEqual(initialUnrelated.siblings);
    expect(finalUnrelated.rest).toEqual(initialUnrelated.rest);
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("external visibility edit during active cape preview cancels the preview before applying the edit", async ({ page }) => {
    test.setTimeout(480_000);
    const state = await setupHall(page);
    const { capeId } = await openBatmanEditor(page);
    await ensureSiblingPart(page, capeId);
    await page.waitForTimeout(450);
    const initialRaw = await readRawAppearance(page);
    const initialCape = initialRaw.customParts.find((part: any) => part.id === capeId);
    const initialUnrelated = withoutSelectedCape(initialRaw, capeId);
    expect(initialUnrelated.siblings.length, "A sibling part exists before the test").toBeGreaterThan(0);
    const equipmentBefore = await readEquipmentControls(page);
    const rigBefore = await readRigControls(page);
    const banner = page.locator('[data-testid="cape-live-preview-banner"]');
    const unrelatedCapeFields = ["id", "assetId", "geometry", "attachment", "position", "rotation", "scale", "placement"] as const;
    const capeWithoutVisibility = (cape: any) => { const { visible, ...rest } = cape; return rest; };

    const shapeSection = await ensureSectionOpen(page, "shape");
    await startPresetPreview(page, "starter-classic-superman");
    await editCapeField(page, capeId, "preview length before external visibility edit", () => shapeSection.locator('[aria-label="Length"]'), "0.91", (cape) => Math.abs(Number(cape.capeDesign?.shape?.length) - 0.91) < 1e-6);
    await editCapeField(page, capeId, "preview top width before external visibility edit", () => shapeSection.locator('[aria-label="Top width"]'), "1.31", (cape) => Math.abs(Number(cape.capeDesign?.shape?.topWidth) - 1.31) < 1e-6);
    await editCapeField(page, capeId, "preview folds before external visibility edit", () => shapeSection.locator('[aria-label="Folds"]'), "1.65", (cape) => Math.abs(Number(cape.capeDesign?.shape?.foldIntensity) - 1.65) < 1e-6);
    const previewCape = await readCapeConfig(page, capeId);
    expect(JSON.stringify(previewCape.capeDesign)).not.toBe(JSON.stringify(initialCape.capeDesign));
    expect(JSON.stringify(previewCape)).not.toBe(JSON.stringify(initialCape));
    await expect(banner).toBeVisible();

    // The visibility checkbox uses the normal custom-part update path, outside the preview transaction.
    const visibleCheckbox = page.getByRole("checkbox", { name: "Visible in preview and combat" });
    const initialVisible = initialCape.visible !== false;
    expect(await visibleCheckbox.isChecked()).toBe(initialVisible);
    await visibleCheckbox.click();
    const expectedVisible = !initialVisible;
    await expect(banner).toHaveCount(0);
    const afterExternal = await waitCapeConfig(page, capeId, (cape) => cape.visible === expectedVisible && JSON.stringify(capeWithoutVisibility(cape)) === JSON.stringify(capeWithoutVisibility(initialCape)), "external edit keeps its value and restores the exact pre-preview baseline");
    expect(afterExternal.visible).toBe(expectedVisible);
    expect(afterExternal.capeDesign).toEqual(initialCape.capeDesign);
    expect(afterExternal.material).toEqual(initialCape.material);
    expect(JSON.stringify(afterExternal.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));
    expect(await visibleCheckbox.isChecked()).toBe(expectedVisible);

    const undoButton = page.getByRole("button", { name: "Undo", exact: true });
    const redoButton = page.getByRole("button", { name: "Redo", exact: true });
    await click(undoButton);
    const undone = await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "undo reverses the external visibility edit");
    expect(undone.visible !== false).toBe(initialVisible);
    expect(JSON.stringify(undone.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));
    expect(await visibleCheckbox.isChecked()).toBe(initialVisible);
    await expect(banner).toHaveCount(0);

    await click(redoButton);
    const redone = await waitCapeConfig(page, capeId, (cape) => cape.visible === expectedVisible && JSON.stringify(capeWithoutVisibility(cape)) === JSON.stringify(capeWithoutVisibility(initialCape)), "redo restores the external visibility edit without the cancelled preview");
    expect(redone.visible).toBe(expectedVisible);
    expect(JSON.stringify(redone.capeDesign)).not.toBe(JSON.stringify(previewCape.capeDesign));
    expect(await visibleCheckbox.isChecked()).toBe(expectedVisible);
    await expect(banner).toHaveCount(0);

    // A second undo/redo cycle confirms there is no hidden preview entry between baseline and external edit.
    await click(undoButton);
    await waitCapeConfig(page, capeId, (cape) => JSON.stringify(cape) === JSON.stringify(initialCape), "second undo returns to baseline");
    await click(redoButton);
    await waitCapeConfig(page, capeId, (cape) => cape.visible === expectedVisible && JSON.stringify(capeWithoutVisibility(cape)) === JSON.stringify(capeWithoutVisibility(initialCape)), "second redo returns to external edit");
    await expect(banner).toHaveCount(0);

    const finalRaw = await readRawAppearance(page);
    const finalCape = finalRaw.customParts.find((part: any) => part.id === capeId);
    const finalUnrelated = withoutSelectedCape(finalRaw, capeId);
    expect(finalUnrelated.siblings).toEqual(initialUnrelated.siblings);
    expect(finalUnrelated.rest).toEqual(initialUnrelated.rest);
    expect(finalCape.placement).toEqual(initialCape.placement);
    for (const key of unrelatedCapeFields) {
        expect(finalCape[key], `unrelated cape field ${key} preserved after external edit`).toEqual(initialCape[key]);
    }
    expect(await readEquipmentControls(page)).toEqual(equipmentBefore);
    expect(await readRigControls(page)).toEqual(rigBefore);
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});
