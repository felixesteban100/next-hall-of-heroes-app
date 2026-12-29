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
    capes: Array<{ partId: string | null; layerId: string | null; layerRole: string | null; averageUpdateMs: number; disposed: boolean; state: string; flight: boolean; updateCount: number }>;
    rigHierarchy: Array<{ name: string; parent: string | null; semantic: string; aliases: string[] }>;
    markers: Array<{ partId: string; attachmentId: string; nodeName: string; space: string; selected: boolean }>;
    motion: { mode: string; animationGroupCount: number };
    camera: { alpha: number; beta: number; radius: number; target: Vector3Tuple };
    selected: { target: string; partId: string | null; attachment: { partId?: string; attachmentId?: string } | null; transformSpace: string; transformMode: string };
    placement: { active: boolean; staged: boolean; partId: string | null; surfaceNodeName: string | null; parentNodeName: string | null };
};
type AnchorTransform = { partId: string | null; parent: string | null; placement: "bone" | "surface"; position: Vector3Tuple; rotation: Vector3Tuple; scale: Vector3Tuple; worldPosition: Vector3Tuple };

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
        const target = element as HTMLInputElement | HTMLSelectElement;
        const prototype = target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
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

function openSection(page: Page, id: string) {
    return page.locator(`[data-testid="cape-section-${id}"]`);
}

async function ensureSectionOpen(page: Page, id: string) {
    const section = openSection(page, id);
    await section.first().waitFor({ state: "attached" });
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

async function anchorTransform(frame: Frame, partId: string): Promise<AnchorTransform> {
    const value = await frame.evaluate((id) => (window as any).__H3D_APPEARANCE_PREVIEW__.getAnchorTransform(id), partId);
    expect(value).toBeTruthy();
    return value;
}

function expectVectorClose(actual: Vector3Tuple, expected: Vector3Tuple, tolerance = 1e-4) {
    for (let index = 0; index < 3; index += 1) expect(actual[index]).toBeCloseTo(expected[index], Math.max(0, Math.round(-Math.log10(tolerance))));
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
    allowSave: boolean;
    pageErrors: string[];
};

async function setupHall(page: Page): Promise<HallTestState> {
    const state: HallTestState = { patchBodies: [], blockedMutations: [], allowSave: false, pageErrors: [] };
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

async function stageSurfaceInIframe(page: Page, preview: Awaited<ReturnType<typeof getPreview>>) {
    const box = await preview.frameEl.boundingBox();
    expect(box).toBeTruthy();
    const candidates: Vector3Tuple[] = [[0, 1.15, 0], [0, 1.25, 0], [0, 1.05, 0], [0.08, 1.15, 0], [-0.08, 1.15, 0]];
    for (const point of candidates) {
        const screen = await preview.frame.evaluate((world) => (window as any).__H3D_APPEARANCE_PREVIEW__.projectWorldPoint(world), point) as [number, number] | null;
        if (!screen) continue;
        await page.mouse.move(box!.x + screen[0], box!.y + screen[1]);
        await page.waitForTimeout(350);
        await page.mouse.click(box!.x + screen[0], box!.y + screen[1]);
        await page.waitForTimeout(700);
        if ((await snapshot(preview.frame)).placement.staged) return;
    }
    throw new Error("Could not stage a surface from the Hall iframe.");
}

test("Hall cape editor: rig hierarchy, attachments, colors, borders, complex layered cape, undo/redo, screenshots", async ({ page }) => {
    test.setTimeout(300_000);
    const state = await setupHall(page);
    const { preview, capeId } = await openBatmanEditor(page);

    // Legacy Batman editor.
    const sections = page.locator('[data-testid^="cape-section-"]');
    expect(await sections.count()).toBe(9);
    const initialSnapshot = await snapshot(preview.frame);
    expect(initialSnapshot.rigHierarchy.length).toBeGreaterThan(15);
    expect(initialSnapshot.markers).toHaveLength(3);
    expect(initialSnapshot.parts.some((part) => part.assetId === "cape" && part.materialColor)).toBe(true);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-batman.png` });

    // Toolbar local/world space and motion preview reach the H3D preview.
    await click(page.getByRole("button", { name: "World", exact: true }));
    await pollUntil("world gizmo space", async () => (await snapshot(preview.frame)).selected.transformSpace === "world");
    await click(page.getByRole("button", { name: "Local", exact: true }));
    await pollUntil("local gizmo space", async () => (await snapshot(preview.frame)).selected.transformSpace === "local");
    await page.getByLabel("Preview motion").selectOption("walk");
    await pollUntil("walk motion preview", async () => (await snapshot(preview.frame)).motion.mode === "walk");
    await page.getByLabel("Preview motion").selectOption("rest");
    await pollUntil("rest motion preview", async () => (await snapshot(preview.frame)).motion.mode === "rest");

    // Attachment hierarchy: search the real rig, select a node, add a second point with a world-space offset.
    const attachmentsSection = await ensureSectionOpen(page, "attachments");
    const search = attachmentsSection.locator('[aria-label="Search rig hierarchy for attachment node"]');
    await pollUntil("rig hierarchy nodes in picker", async () => (await attachmentsSection.locator('[role="option"]').count()) > 5, 60_000);
    await setNativeValue(search, "spine");
    await page.waitForTimeout(250);
    const spineOption = attachmentsSection.locator('[role="option"]').filter({ hasText: /spine/i }).first();
    await spineOption.waitFor({ state: "visible" });
    const spineText = (await spineOption.innerText()).trim();
    await click(spineOption);
    const afterNode = await waitCapeConfig(page, capeId, (cape) => Boolean(cape.capeDesign?.attachments?.[0]?.nodeName), "attachment node saved");
    expect(spineText.toLowerCase()).toContain(String(afterNode.capeDesign.attachments[0].nodeName).toLowerCase());
    const chosenNode = afterNode.capeDesign.attachments[0].nodeName;
    await pollUntil("marker moved to searched rig node", async () => {
        const markers = (await snapshot(preview.frame)).markers;
        return markers[0]?.nodeName === chosenNode;
    });

    await click(attachmentsSection.locator('[data-testid="add-cape-attachment"]'));
    const addedCape = await waitCapeConfig(page, capeId, (cape) => cape.capeDesign?.attachments?.length === 4, "second attachment point added");
    const addedAttachment = addedCape.capeDesign.attachments[3];
    await setNativeValue(search, "shoulder");
    await page.waitForTimeout(250);
    const shoulderOption = attachmentsSection.locator('[role="option"]').filter({ hasText: /shoulder/i }).first();
    await shoulderOption.waitFor({ state: "visible" });
    await click(shoulderOption);
    const spaceSelect = attachmentsSection.getByLabel("Offset coordinate space");
    await setNativeValue(spaceSelect, "world");
    const offsetX = attachmentsSection.getByLabel("Attachment offset X");
    await setNativeValue(offsetX, "0.05");
    const afterSecond = await waitCapeConfig(page, capeId, (cape) => {
        const point = cape.capeDesign?.attachments?.find((item: any) => item.id === addedAttachment.id);
        return Boolean(point?.nodeName && /shoulder/i.test(point.nodeName) && point.space === "world" && Math.abs(point.offset?.[0] - 0.05) < 1e-6);
    }, "second attachment updated");
    const secondPoint = afterSecond.capeDesign.attachments.find((item: any) => item.id === addedAttachment.id);
    await pollUntil("four attachment markers", async () => {
        const markers = (await snapshot(preview.frame)).markers;
        return markers.length === 4 && markers.some((marker) => marker.attachmentId === secondPoint.id && marker.space === "world" && marker.nodeName === secondPoint.nodeName);
    });

    // Independent outer and inner lining colors plus a contrasting enabled border.
    const layersSection = await ensureSectionOpen(page, "layers");
    const addLiningButton = layersSection.getByRole("button", { name: "+ Add inner lining", exact: true });
    if (await addLiningButton.count()) {
        await click(addLiningButton);
        await waitCapeConfig(page, capeId, (cape) => Boolean(cape.capeDesign?.layers?.some((layer: any) => layer.role === "lining")), "inner lining layer added to legacy cape");
    }
    await editCapeField(page, capeId, "outer color", () => layersSection.locator('[aria-label="Outer color"]'), "#1b2a6b", (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#1b2a6b");
    await editCapeField(page, capeId, "inner lining color", () => layersSection.locator('[aria-label="Inner lining color (independent)"]'), "#d4af37", (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "lining")?.color).toLowerCase() === "#d4af37");
    const coloredCape = await waitCapeConfig(page, capeId, (cape) => {
        const outer = cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer");
        const lining = cape.capeDesign?.layers?.find((layer: any) => layer.role === "lining");
        return String(outer?.color).toLowerCase() === "#1b2a6b" && String(lining?.color).toLowerCase() === "#d4af37" && String(cape.material?.color).toLowerCase() === "#1b2a6b" && String(cape.material?.secondaryColor).toLowerCase() === "#d4af37";
    }, "contrasting outer and inner colors saved");

    const decorationsSection = await ensureSectionOpen(page, "decorations");
    const borderToggle = decorationsSection.locator("label").filter({ hasText: "Enable border / trim around silhouette" }).locator('input[type="checkbox"]');
    if (!(await borderToggle.isChecked())) {
        await click(borderToggle);
        await waitCapeConfig(page, capeId, (cape) => Boolean(cape.capeDesign?.border?.enabled), "border enabled");
    }
    await editCapeField(page, capeId, "border color", () => decorationsSection.locator('[aria-label="Border color"]'), "#b81d24", (cape) => String(cape.capeDesign?.border?.color).toLowerCase() === "#b81d24" && Boolean(cape.capeDesign?.border?.enabled));
    await editCapeField(page, capeId, "border accent", () => decorationsSection.locator('[aria-label="Border accent color"]'), "#f5d76e", (cape) => String(cape.capeDesign?.border?.secondaryColor).toLowerCase() === "#f5d76e");
    await editCapeField(page, capeId, "border width", () => decorationsSection.locator('[aria-label="Border width"]'), "0.06", (cape) => Math.abs(Number(cape.capeDesign?.border?.width) - 0.06) < 1e-6);
    await editCapeField(page, capeId, "border pattern", () => decorationsSection.locator('[aria-label="Border pattern"]'), "contrast", (cape) => String(cape.capeDesign?.border?.pattern) === "contrast" && String(cape.capeDesign?.border?.color).toLowerCase() === "#b81d24");
    await waitCapeConfig(page, capeId, (cape) => Boolean(cape.capeDesign?.border?.enabled && String(cape.capeDesign.border.color).toLowerCase() === "#b81d24" && String(cape.capeDesign.border.pattern) === "contrast" && Math.abs(Number(cape.capeDesign.border.width) - 0.06) < 1e-6), "border settings saved");

    await pollUntil("preview renders contrasting layers and border", async () => {
        const snap = await snapshot(preview.frame);
        const capeParts = snap.parts.filter((part) => part.partId === capeId);
        const layerColors = capeParts.filter((part) => part.capeIngredientKind === "layer").map((part) => part.materialColor);
        const borderColors = capeParts.filter((part) => part.capeIngredientKind === "border").map((part) => part.materialColor);
        return colorPresent(layerColors, "#1b2a6b") && colorPresent(layerColors, "#d4af37") && borderColors.length > 0 && colorPresent(borderColors, "#b81d24");
    }, 30_000);
    await layersSection.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-contrasting-colors.png` });
    await preview.frameEl.screenshot({ path: `${EVIDENCE_DIR}/hall-geometry-contrasting-colors.png` });

    // Spawn-inspired complex layered preset: torn layered panels, raised shoulders, trim, clasps, chains, spikes.
    await ensureSectionOpen(page, "overall");
    await click(page.locator('[data-testid="cape-preset-complex-multipanel"]'));
    const complexCape = await waitCapeConfig(page, capeId, (cape) => {
        const design = cape.capeDesign;
        return Boolean(design && design.decorations?.length === 6 && design.layers?.length >= 4 && design.shoulders?.enabled && design.shoulders?.style === "layered" && design.border?.enabled && design.shape?.tornEdges);
    }, "complex preset saved as nested capeDesign");
    expect(complexCape.capeDesign.layers.map((layer: any) => layer.role)).toEqual(expect.arrayContaining(["outer", "lining", "internal"]));
    expect(complexCape.capeDesign.attachments.map((point: any) => point.role)).toEqual(expect.arrayContaining(["upperBack", "leftShoulder", "rightShoulder"]));
    await pollUntil("complex preset geometry rendered", async () => {
        const snap = await snapshot(preview.frame);
        const capeParts = snap.parts.filter((part) => part.partId === capeId);
        const kinds = new Set(capeParts.map((part) => part.capeIngredientKind));
        return Boolean(snap.capes.length >= 4 && kinds.has("layer") && kinds.has("border") && kinds.has("shoulder") && kinds.has("decoration") && snap.capes.every((item) => !item.disposed));
    }, 30_000);
    const topSection = await ensureSectionOpen(page, "overall");
    await topSection.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${EVIDENCE_DIR}/hall-editor-spawn-complex.png` });
    await preview.frameEl.screenshot({ path: `${EVIDENCE_DIR}/hall-geometry-spawn-complex.png` });

    // Undo restores the colored border design; redo restores the complex preset.
    await page.waitForTimeout(450);
    await click(page.getByRole("button", { name: "Undo", exact: true }));
    await waitCapeConfig(page, capeId, (cape) => cape.capeDesign?.decorations?.length === 0 && String(cape.capeDesign?.border?.color).toLowerCase() === "#b81d24" && String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#1b2a6b", "undo restores colored design");
    await click(page.getByRole("button", { name: "Redo", exact: true }));
    await waitCapeConfig(page, capeId, (cape) => cape.capeDesign?.decorations?.length === 6 && cape.capeDesign?.shoulders?.style === "layered", "redo restores complex preset");
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});

test("Hall cape editor: surface placement, save payload with mocked PATCH, and reopen", async ({ page }) => {
    test.setTimeout(300_000);
    const state = await setupHall(page);
    const { preview, capeId } = await openBatmanEditor(page);
    const original = await readCapeConfig(page, capeId);
    const originalAnchor = await anchorTransform(preview.frame, capeId);

    // Apply an editable design so save/reopen checks a nontrivial payload.
    await ensureSectionOpen(page, "overall");
    await click(page.locator('[data-testid="cape-preset-complex-multipanel"]'));
    await waitCapeConfig(page, capeId, (cape) => cape.capeDesign?.decorations?.length === 6, "complex preset applied");
    await ensureSectionOpen(page, "layers");
    await editCapeField(page, capeId, "outer color after preset", () => page.locator('[data-testid="cape-section-layers"] [aria-label="Outer color"]'), "#202a5c", (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#202a5c");
    const designedCape = await waitCapeConfig(page, capeId, (cape) => String(cape.capeDesign?.layers?.find((layer: any) => layer.role === "outer")?.color).toLowerCase() === "#202a5c", "design edit saved");
    const beforePlacementConfig = await readCapeConfig(page, capeId);
    await page.waitForTimeout(800);
    await pollUntil("design rendered before placement", async () => (await snapshot(preview.frame)).capes.length >= 4);

    const attachmentsSection = await ensureSectionOpen(page, "attachments");
    const cameraBefore = (await snapshot(preview.frame)).camera;

    // Save All is blocked while placement is active.
    await click(attachmentsSection.locator('[data-testid="start-surface-placement"]'));
    await pollUntil("placement mode active", async () => (await snapshot(preview.frame)).placement.active === true);
    expect(await page.getByRole("button", { name: /Save All/ }).isDisabled()).toBe(true);
    expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);

    // Stage, then cancel: staging is preview-only and cancel restores the original placement.
    await stageSurfaceInIframe(page, preview);
    const stagedSnapshot = await snapshot(preview.frame);
    expect(stagedSnapshot.placement.staged).toBe(true);
    expect(stagedSnapshot.placement.parentNodeName).toBeTruthy();
    expect(stagedSnapshot.camera.alpha).toBeCloseTo(cameraBefore.alpha, 6);
    expect(stagedSnapshot.camera.beta).toBeCloseTo(cameraBefore.beta, 6);
    expect(stagedSnapshot.camera.radius).toBeCloseTo(cameraBefore.radius, 6);
    const stagedAnchor = await anchorTransform(preview.frame, capeId);
    expect(stagedAnchor.placement).toBe("surface");
    expect(stagedAnchor.parent).toBe(stagedSnapshot.placement.parentNodeName);
    expectVectorClose(stagedAnchor.scale, originalAnchor.scale, 1e-6);
    const draftDuringStage = await readCapeConfig(page, capeId);
    expect(draftDuringStage.placement).toEqual(original.placement);
    expect(await page.getByRole("button", { name: /Save All/ }).isDisabled()).toBe(true);
    await click(attachmentsSection.locator('[data-testid="cancel-surface-placement"]'));
    await pollUntil("placement cancelled", async () => (await snapshot(preview.frame)).placement.active === false);
    await pollUntil("cancel status", async () => (await page.getByRole("status").innerText()).includes("Surface placement cancelled"), 15_000);
    const cancelledConfig = await readCapeConfig(page, capeId);
    expect(cancelledConfig.placement).toEqual(original.placement);
    expectVectorClose(cancelledConfig.position, original.position, 1e-5);
    expectVectorClose(cancelledConfig.rotation, original.rotation, 1e-4);
    expectVectorClose(cancelledConfig.scale, original.scale, 1e-6);
    const restoredAnchor = await anchorTransform(preview.frame, capeId);
    expect(restoredAnchor.placement).toBe(originalAnchor.placement);
    expect(restoredAnchor.parent).toBe(originalAnchor.parent);
    expectVectorClose(restoredAnchor.position, originalAnchor.position, 1e-5);
    expectVectorClose(restoredAnchor.rotation, originalAnchor.rotation, 1e-4);
    expectVectorClose(restoredAnchor.scale, originalAnchor.scale, 1e-6);
    await pollUntil("Save All enabled after cancel", async () => !(await page.getByRole("button", { name: /Save All/ }).isDisabled()));

    // Stage again and confirm; only confirm writes the surface placement and transform to the draft.
    await click(attachmentsSection.locator('[data-testid="start-surface-placement"]'));
    await pollUntil("placement mode active again", async () => (await snapshot(preview.frame)).placement.active === true);
    await stageSurfaceInIframe(page, preview);
    const stagedAgainSnapshot = await snapshot(preview.frame);
    const confirmedParent = stagedAgainSnapshot.placement.parentNodeName;
    expect(confirmedParent).toBeTruthy();
    const stagedAgainAnchor = await anchorTransform(preview.frame, capeId);
    expect(stagedAgainAnchor.parent).toBe(confirmedParent);
    expectVectorClose(stagedAgainAnchor.scale, originalAnchor.scale, 1e-6);
    await click(attachmentsSection.locator('[data-testid="confirm-surface-placement"]'));
    await pollUntil("placement confirmed", async () => {
        const snap = await snapshot(preview.frame);
        return snap.placement.active === false && snap.placement.staged === false;
    });
    const confirmedCape = await waitCapeConfig(page, capeId, (cape) => cape.placement?.mode === "surface" && cape.placement?.parentNodeName === confirmedParent, "confirmed placement persisted in draft", 20_000);
    expectVectorClose(confirmedCape.position, stagedAgainAnchor.position, 1e-4);
    expectVectorClose(confirmedCape.rotation, stagedAgainAnchor.rotation, 1e-3);
    expectVectorClose(confirmedCape.scale, original.scale, 1e-6);
    const confirmedAnchor = await anchorTransform(preview.frame, capeId);
    expect(confirmedAnchor.placement).toBe("surface");
    expect(confirmedAnchor.parent).toBe(confirmedParent);
    expectVectorClose(confirmedAnchor.position, stagedAgainAnchor.position, 1e-5);
    expectVectorClose(confirmedAnchor.rotation, stagedAgainAnchor.rotation, 1e-4);
    await pollUntil("confirmed status", async () => (await page.getByRole("status").innerText()).includes("Surface placement confirmed"), 15_000);
    expect(state.patchBodies).toHaveLength(0);

    // Save All with mocked PATCH: inspect the exact payload that would be written.
    state.allowSave = true;
    await click(page.getByRole("button", { name: /Save All/ }));
    const savedBody = await pollUntil("Save All PATCH request", async () => state.patchBodies[0], 30_000);
    await pollUntil("saved status", async () => (await page.getByRole("status").innerText()).includes("All changes saved to the database."), 15_000);
    expect(savedBody.saveAllConfigAction).toBe("save");
    expect(Array.isArray(savedBody.saveAll.equipment)).toBe(true);
    expect(savedBody.saveAll.modelConfig).toBeTruthy();
    const savedCape = (savedBody.saveAll.appearanceConfig.customParts ?? []).find((part: any) => part.id === capeId);
    expect(savedCape).toBeTruthy();
    expect(savedCape.capeDesign).toBeTruthy();
    expect(savedCape.capeDesign.decorations).toHaveLength(6);
    expect(savedCape.capeDesign.layers.find((layer: any) => layer.role === "outer").color.toLowerCase()).toBe("#202a5c");
    expect(savedCape.capeDesign.shoulders.style).toBe("layered");
    expect(savedCape.placement).toEqual({ mode: "surface", parentNodeName: confirmedParent });
    expectVectorClose(savedCape.position, stagedAgainAnchor.position, 1e-4);
    expectVectorClose(savedCape.rotation, stagedAgainAnchor.rotation, 1e-3);
    expectVectorClose(savedCape.scale, original.scale, 1e-6);
    expect(savedCape.material.color.toLowerCase()).toBe("#202a5c");
    expect(savedCape.material.secondaryColor).toBeTruthy();
    expect(state.blockedMutations).toEqual([]);

    // Close and reopen the preview from the saved client draft (no database write).
    await click(page.getByRole("button", { name: "Close preview" }));
    await page.locator("#character-appearance-preview-frame").waitFor({ state: "detached", timeout: 30_000 });
    const openButton = page.getByRole("button", { name: "Open 3D part editor" });
    await openButton.waitFor({ state: "visible" });
    await click(openButton);
    const reopened = await getPreview(page);
    const reopenedCape = await waitCapeConfig(page, capeId, (cape) => cape.placement?.mode === "surface" && cape.placement?.parentNodeName === confirmedParent && cape.capeDesign?.decorations?.length === 6, "reopened draft still holds saved design");
    expect(reopenedCape.capeDesign.layers.find((layer: any) => layer.role === "outer").color.toLowerCase()).toBe("#202a5c");
    await pollUntil("reopened preview renders saved design and placement", async () => {
        const snap = await snapshot(reopened.frame);
        const capeParts = snap.parts.filter((part) => part.partId === capeId);
        const kinds = new Set(capeParts.map((part) => part.capeIngredientKind));
        const markers = snap.markers;
        return Boolean(snap.capes.length >= 4 && kinds.has("decoration") && kinds.has("shoulder") && kinds.has("border") && markers.length >= 3);
    }, 60_000);
    const reopenedAnchor = await anchorTransform(reopened.frame, capeId);
    expect(reopenedAnchor.placement).toBe("surface");
    expect(reopenedAnchor.parent).toBe(confirmedParent);
    expectVectorClose(reopenedAnchor.position, stagedAgainAnchor.position, 1e-4);
    expectVectorClose(reopenedAnchor.rotation, stagedAgainAnchor.rotation, 1e-3);
    expectVectorClose(reopenedAnchor.scale, original.scale, 1e-6);
    expect(state.patchBodies).toHaveLength(1);
    expect(state.blockedMutations).toEqual([]);
    expect(state.pageErrors).toEqual([]);
});
