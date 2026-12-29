import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "playwright/test";
import { POWER_BEHAVIOR_LIBRARY } from "../../src/lib/power-behaviors";
import {
    bodyPartArmSides,
    bodyPartLegSides,
    bodyPartPreviewAnchor,
    getPreviewAimPoseTuning,
    getPreviewChoreography,
    getPreviewEffectFrameCount,
    getPreviewExecutionHints,
    getPreviewGuardPoseTuning,
    getPreviewEffectLifetimeMs,
    getPreviewProfileDurationMs,
    getPreviewReactionPose,
    getPreviewStageLandingExtent,
    getPreviewStageSafeExtents,
    normalizePreviewProfile,
    PREVIEW_FORCED_MOVEMENT_POSES,
    PREVIEW_GROUND_HALF_WIDTH,
    PREVIEW_STAGE_CLEARANCE,
    resolvePreviewEffectTiming,
    resolvePreviewMovement,
    resolvePreviewOriginAnchor,
    resolvePreviewTimeline,
    resolvePreviewVisualProfiles,
    withPreviewProfileDuration,
    withPreviewProfileEndMs,
    withPreviewProfileStartMs,
} from "../../src/lib/power-preview";

function readAdminPassword(): string {
    if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
    const envPath = path.resolve(process.cwd(), ".env.local");
    const line = fs.readFileSync(envPath, "utf8").split(/\r?\n/).find(item => item.startsWith("ADMIN_PASSWORD="));
    if (!line) throw new Error("ADMIN_PASSWORD is missing from .env.local");
    return line.slice("ADMIN_PASSWORD=".length).trim().replace(/^"|"$/g, "");
}

type PreviewState = {
    phase: string;
    restored: boolean;
    sequence: number;
    mechanic: string;
    behaviorId?: string;
    pose: string;
    reactionPose: string;
    choreography: { pose: string; aimSides: string[]; headAiming: boolean; contactMs: number; source: string; bodyPart?: string; motion?: string; rapidStrikes?: boolean };
    animatedBones: string[];
    targetAnimatedBones: string[];
    poseMetrics?: {
        model: string; pose: string; bodyPart: string; motion: string;
        hands: { right: { x: number; y: number; z: number } | null; left: { x: number; y: number; z: number } | null };
        feet: { right: { x: number; y: number; z: number } | null; left: { x: number; y: number; z: number } | null };
        head?: { x: number; y: number; z: number } | null;
        torso?: { x: number; y: number; z: number } | null;
    };
    targetScaleRange: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
    profiles: Array<{ id: string; type: string; originAnchor: string; destinationAnchor: string; startMs: number; effectiveStartMs: number; arrivalMs: number | null; durationMs: number; kind: string }>;
    renderedProfiles: Array<{ id: string; type: string; originAnchor: string; destinationAnchor: string; target: string; scheduledAtMs: number; startedAtMs: number; originX?: number; originY?: number; originZ?: number; meshCount?: number; animationStartFrame?: number; animationEndFrame?: number; lifetimeMs?: number; animationEndsAtMs?: number; staggerCompleteFrame?: number; staggerCompleteAtMs?: number; disposedAtMs?: number }>;
    reactionEvents: Array<{ kind: string; atMs: number; triggeredAtMs?: number; reactionPose: string }>;
    effectMeshCount: number;
    activeEffectMeshCount: number;
    initialUpperScaleY?: number;
    peakUpperScaleY?: number;
    primaryUpperName?: string;
    elasticityApplied: boolean;
    rapidStrikesApplied: boolean;
    movement: { behavior: string; mover: string; fromX: number; toX: number; durationMs: number; steps: number; started: boolean; completed: boolean; visualMode?: string; usesLocomotionClip?: boolean; proceduralBones?: string[]; plannedLiftY?: number; plannedTiltX?: number; peakLiftY?: number; peakTiltX?: number; minScaleX?: number; endX?: number; trace?: number[]; rigBonesResetBeforeLanding?: boolean; rigResetDeviation?: number; peakHeadingDeviationRad?: number } | null;
    actorX: number;
    actorRotationY: number;
    actorScaleX: number;
    actorScaleY: number;
    targetX: number;
    targetRotationX: number;
    targetRotationY: number;
    targetScaleX: number;
    targetScaleY: number;
    upperArmScaleY?: number;
    error?: string;
};

async function login(page: Page) {
    await page.goto("/admin-login");
    await page.locator('input[name="password"]').fill(readAdminPassword());
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL("**/admin/model-generator");
}

async function openPowersPage(page: Page) {
    await login(page);
    const blockedMutations: string[] = [];
    await page.route("**/api/admin/**", async route => {
        const request = route.request();
        if (request.method() === "PUT" && request.url().includes("/api/admin/power-visual-profiles")) {
            const body = request.postDataJSON() as { profile: unknown };
            await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ profile: body.profile }) });
            return;
        }
        if (request.method() !== "GET") {
            blockedMutations.push(`${request.method()} ${request.url()}`);
            await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Database mutations are blocked in preview tests." }) });
            return;
        }
        await route.continue();
    });
    await page.goto("/admin/powers");
    await expect(page.getByRole("heading", { name: "Powers Engine" })).toBeVisible();
    return blockedMutations;
}

async function selectPower(page: Page, query: string) {
    const search = page.locator('input[placeholder^="Search powers"]');
    await search.fill(query);
    const button = page.locator("aside button").filter({ hasText: query }).first();
    await button.click();
}

function previewContainer(page: Page, previewId: string) {
    return page.locator(`[data-preview-id="${previewId}"]`);
}

function actionArticle(page: Page, previewId: string) {
    return previewContainer(page, previewId).locator("xpath=ancestor::article");
}

async function readState(page: Page, previewId: string): Promise<PreviewState | null> {
    return page.evaluate(id => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }> }).__HALL_POWER_PREVIEWS__;
        return (registry?.[id]?.getState() as PreviewState | undefined) ?? null;
    }, previewId);
}

async function waitReady(page: Page, previewId: string) {
    await page.waitForFunction(id => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }> }).__HALL_POWER_PREVIEWS__;
        const state = registry?.[id]?.getState() as { phase?: string } | undefined;
        return !!state && state.phase !== "loading" && state.phase !== "error";
    }, previewId, { timeout: 90_000 });
}

async function waitComplete(page: Page, previewId: string, afterSequence = 0): Promise<PreviewState> {
    await page.waitForFunction((args: [string, number]) => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }> }).__HALL_POWER_PREVIEWS__;
        const state = registry?.[args[0]]?.getState() as { sequence?: number; phase?: string; restored?: boolean; error?: string } | undefined;
        return !!state && (state.sequence ?? 0) > args[1] && state.phase === "complete" && state.restored === true;
    }, [previewId, afterSequence] as [string, number], { timeout: 90_000, polling: 50 });
    const state = await readState(page, previewId);
    if (!state) throw new Error(`Preview ${previewId} has no debug state`);
    if (state.error) throw new Error(`Preview ${previewId} error: ${state.error}`);
    return state;
}

function expectedElasticityImpactMs(durationMs: number, recoveryMs: number) {
    const extensionFrames = Math.max(6, Math.round(durationMs * 30 / 1000));
    const windupFrames = Math.max(4, Math.round(extensionFrames * 0.35));
    const impactFrames = windupFrames + extensionFrames;
    return impactFrames * 1000 / 30;
}

function expectRestoredBaseline(state: PreviewState) {
    expect(state.restored).toBe(true);
    expect(state.activeEffectMeshCount).toBe(0);
    expect(state.actorX).toBeCloseTo(-2, 3);
    expect(state.targetX).toBeCloseTo(2, 3);
    expect(state.actorRotationY).toBeCloseTo(Math.PI / 2, 3);
    expect(state.actorScaleX).toBeCloseTo(1, 3);
    expect(state.actorScaleY).toBeCloseTo(1, 3);
    expect(state.targetRotationX).toBeCloseTo(0, 3);
    expect(state.targetRotationY).toBeCloseTo(Math.PI * 1.5, 3);
    expect(state.targetScaleX).toBeCloseTo(1, 3);
    expect(state.targetScaleY).toBeCloseTo(1, 3);
}

test("Heat Vision keeps eye-origin beam choreography and an impact-synchronized reaction", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Heat Vision");
    const previewId = "action-preview-28-3";
    await waitReady(page, previewId);
    const state = await waitComplete(page, previewId);

    expect(state.behaviorId).toBe("beam");
    expect(state.profiles.map(profile => profile.type)).toEqual(["beam", "impact"]);
    const beamProfile = state.profiles.find(profile => profile.type === "beam")!;
    expect(beamProfile.originAnchor).toBe("eyes");
    expect(state.choreography.pose).toBe("beam");
    expect(state.choreography.headAiming).toBe(true);
    expect(state.choreography.source).toBe("origin");
    expect(state.pose).toBe("beam");
    expect(state.animatedBones).toEqual(expect.arrayContaining(["head", "neck", "chest", "spine"]));
    expect(state.reactionEvents).toHaveLength(1);
    expect(state.reactionEvents[0].kind).toBe("contact");
    expect(state.reactionEvents[0].reactionPose).toBe("hit");
    expect(state.reactionEvents[0].atMs).toBeGreaterThanOrEqual(333);
    expect(state.reactionEvents[0].atMs).toBeLessThan(334);
    const impact = state.renderedProfiles.find(profile => profile.type === "impact")!;
    const beam = state.renderedProfiles.find(profile => profile.type === "beam")!;
    expect(beam.scheduledAtMs).toBeGreaterThanOrEqual(333);
    expect(impact.scheduledAtMs).toBeGreaterThanOrEqual(333);
    expect(beam.animationStartFrame).toBe(0);
    expect(beam.animationEndFrame).toBe(getPreviewEffectFrameCount(700));
    expect(beam.lifetimeMs).toBeCloseTo(getPreviewEffectLifetimeMs(700), 1);
    expect(beam.disposedAtMs!).toBeGreaterThanOrEqual(beam.startedAtMs + beam.lifetimeMs! - 25);
    expect(impact.animationStartFrame).toBe(0);
    expect(impact.disposedAtMs!).toBeGreaterThanOrEqual(impact.startedAtMs + impact.lifetimeMs! - 25);
    expect(state.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(impact.startedAtMs - 5);
    expectRestoredBaseline(state);
    expect(blocked).toEqual([]);
});

test("arm-origin Energy Beam aims with the configured Body part and keeps the head neutral", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Heat Vision");

    const thermalId = "action-preview-28-0";
    await waitReady(page, thermalId);
    const thermal = await waitComplete(page, thermalId);
    expect(thermal.behaviorId).toBe("beam");
    expect(thermal.profiles.find(profile => profile.type === "beam")!.originAnchor).toBe("both-hands");
    expect(thermal.renderedProfiles.find(profile => profile.type === "beam")!.originAnchor).toBe("both-hands");
    expect(thermal.choreography.pose).toBe("aim");
    expect(thermal.choreography.headAiming).toBe(false);
    expect(thermal.choreography.source).toBe("origin");
    expect(thermal.choreography.aimSides).toEqual(["L", "R"]);
    expect(thermal.pose).toBe("aim");
    expect(thermal.animatedBones).toEqual(expect.arrayContaining(["upperArm.R", "lowerArm.R", "hand.R", "upperArm.L", "lowerArm.L", "hand.L"]));
    expect(thermal.animatedBones).not.toContain("head");
    expect(thermal.animatedBones).not.toContain("neck");
    const thermalReaction = thermal.reactionEvents[0];
    expect(thermalReaction.atMs).toBeGreaterThanOrEqual(400);
    expect(thermalReaction.triggeredAtMs!).toBeGreaterThanOrEqual(400 - 10);
    const thermalBeam = thermal.renderedProfiles.find(profile => profile.type === "beam")!;
    expect(thermalBeam.originAnchor).toBe("both-hands");
    expect(thermalBeam.scheduledAtMs).toBe(400);
    expect(thermalBeam.startedAtMs).toBeGreaterThanOrEqual(400 - 10);
    expect(thermalBeam.animationStartFrame).toBe(0);
    expect(thermalBeam.animationEndFrame).toBe(getPreviewEffectFrameCount(700));
    expect(thermalBeam.lifetimeMs).toBeCloseTo(getPreviewEffectLifetimeMs(700), 1);
    expect(thermalBeam.disposedAtMs!).toBeGreaterThanOrEqual(thermalBeam.startedAtMs + thermalBeam.lifetimeMs! - 25);
    expectRestoredBaseline(thermal);

    // An assigned arm beam profile turns the Heat Vision action into an arm
    // beam. Its configured Body part (both-arms) stays authoritative over the
    // profile's right-hand anchor.
    const library = page.locator('section[aria-labelledby="visual-library-title"]');
    await library.getByRole("button", { name: "+ Create visual profile" }).click();
    await library.getByLabel("Name").fill("Arm Beam Test");
    await library.getByLabel("Visual type").selectOption("beam");
    await library.getByLabel("origin anchor").selectOption("right-hand");
    await library.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByRole("button", { name: /Arm Beam Test/ })).toBeVisible();

    const heatVisionId = "action-preview-28-3";
    const beforeAssignment = await readState(page, heatVisionId);
    const article = actionArticle(page, heatVisionId);
    const assignCheckbox = article.locator('input[type="checkbox"][aria-label="Assign Arm Beam Test (beam) to Heat Vision"]');
    await expect(assignCheckbox).toBeVisible();
    await assignCheckbox.check();
    const configured = await waitComplete(page, heatVisionId, beforeAssignment!.sequence);
    expect(configured.behaviorId).toBe("beam");
    expect(configured.profiles).toHaveLength(1);
    expect(configured.profiles[0].type).toBe("beam");
    expect(configured.profiles[0].originAnchor).toBe("both-hands");
    expect(configured.choreography.pose).toBe("aim");
    expect(configured.choreography.headAiming).toBe(false);
    expect(configured.choreography.source).toBe("origin");
    expect(configured.animatedBones).toEqual(expect.arrayContaining(["upperArm.R", "lowerArm.R", "hand.R", "upperArm.L", "lowerArm.L", "hand.L"]));
    expect(configured.animatedBones).not.toContain("head");
    expect(configured.animatedBones).not.toContain("neck");
    expect(configured.renderedProfiles).toHaveLength(1);
    expect(configured.renderedProfiles[0].originAnchor).toBe("both-hands");
    expect(configured.renderedProfiles[0].startedAtMs).toBeGreaterThanOrEqual(400 - 10);
    expect(configured.reactionEvents[0].atMs).toBeGreaterThanOrEqual(400);
    expect(configured.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(400 - 10);
    expect(configured.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(configured.renderedProfiles[0].startedAtMs - 5);
    expect(configured.renderedProfiles[0].animationStartFrame).toBe(0);
    expect(configured.renderedProfiles[0].disposedAtMs!).toBeGreaterThanOrEqual(configured.renderedProfiles[0].startedAtMs + configured.renderedProfiles[0].lifetimeMs! - 25);
    expectRestoredBaseline(configured);
    expect(blocked).toEqual([]);
});

test("projectile travel and target reaction are synchronized with arrival", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    const initial = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);
    await article.getByLabel("Behavior preset").selectOption("projectile");
    const state = await waitComplete(page, previewId, initial.sequence);

    expect(state.behaviorId).toBe("projectile");
    expect(state.choreography.pose).toBe("attack");
    expect(state.choreography.contactMs).toBe(500);
    expect(state.profiles.map(profile => profile.type)).toEqual(["projectile", "impact"]);
    const projectile = state.profiles.find(profile => profile.type === "projectile")!;
    expect(projectile.effectiveStartMs).toBe(500);
    expect(projectile.arrivalMs).toBe(1200);
    expect(projectile.durationMs).toBe(700);
    expect(projectile.originAnchor).toBe("right-hand");
    const impact = state.profiles.find(profile => profile.type === "impact")!;
    expect(impact.effectiveStartMs).toBe(1200);

    expect(state.reactionEvents).toHaveLength(1);
    expect(state.reactionEvents[0].kind).toBe("contact");
    expect(state.reactionEvents[0].atMs).toBe(1200);
    expect(state.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(1200 - 15);
    expect(state.reactionEvents[0].reactionPose).toBe("hit");

    const renderedProjectile = state.renderedProfiles.find(profile => profile.type === "projectile")!;
    const renderedImpact = state.renderedProfiles.find(profile => profile.type === "impact")!;
    expect(renderedProjectile.scheduledAtMs).toBe(500);
    expect(renderedProjectile.startedAtMs).toBeGreaterThanOrEqual(490);
    expect(renderedProjectile.animationStartFrame).toBe(0);
    expect(renderedProjectile.animationEndFrame).toBe(getPreviewEffectFrameCount(700));
    expect(renderedProjectile.lifetimeMs).toBeCloseTo(getPreviewEffectLifetimeMs(700), 1);
    expect(renderedProjectile.disposedAtMs!).toBeGreaterThanOrEqual(renderedProjectile.startedAtMs + renderedProjectile.lifetimeMs! - 25);
    expect(renderedImpact.scheduledAtMs).toBe(1200);
    expect(renderedImpact.startedAtMs).toBeGreaterThanOrEqual(1185);
    expect(renderedImpact.animationStartFrame).toBe(0);
    expect(renderedImpact.disposedAtMs!).toBeGreaterThanOrEqual(renderedImpact.startedAtMs + renderedImpact.lifetimeMs! - 25);
    expect(state.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(renderedImpact.startedAtMs - 5);
    expectRestoredBaseline(state);
    expect(blocked).toEqual([]);
});

test("cone and chain attacks use forward casting and arrival-synchronized impact", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    const initial = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);

    await article.getByLabel("Behavior preset").selectOption("cone-attack");
    const cone = await waitComplete(page, previewId, initial.sequence);
    expect(cone.behaviorId).toBe("cone-attack");
    expect(cone.profiles.map(profile => profile.type)).toEqual(["beam", "impact"]);
    expect(cone.choreography.pose).toBe("aim");
    expect(cone.choreography.headAiming).toBe(false);
    expect(cone.choreography.aimSides).toEqual(["L", "R"]);
    expect(cone.animatedBones).toEqual(expect.arrayContaining(["upperArm.L", "upperArm.R"]));
    expect(cone.animatedBones).not.toContain("head");
    expect(cone.animatedBones).not.toContain("neck");
    const coneBeam = cone.profiles.find(profile => profile.type === "beam")!;
    expect(coneBeam.effectiveStartMs).toBeGreaterThanOrEqual(400);
    expect(coneBeam.arrivalMs).toBe(coneBeam.effectiveStartMs);
    const coneImpact = cone.profiles.find(profile => profile.type === "impact")!;
    expect(coneImpact.effectiveStartMs).toBe(coneBeam.effectiveStartMs);
    expect(cone.reactionEvents[0].atMs).toBe(coneBeam.effectiveStartMs);
    const renderedConeImpact = cone.renderedProfiles.find(profile => profile.type === "impact")!;
    expect(cone.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(renderedConeImpact.startedAtMs - 5);

    await article.getByLabel("Behavior preset").selectOption("chain-attack");
    const chain = await waitComplete(page, previewId, cone.sequence);
    expect(chain.behaviorId).toBe("chain-attack");
    expect(chain.profiles.map(profile => profile.type)).toEqual(["chains", "impact"]);
    expect(chain.choreography.pose).toBe("aim");
    expect(chain.choreography.headAiming).toBe(false);
    expect(chain.choreography.aimSides).toEqual(["R"]);
    const chains = chain.profiles.find(profile => profile.type === "chains")!;
    expect(chains.effectiveStartMs).toBeGreaterThanOrEqual(400);
    expect(chains.durationMs).toBe(600);
    expect(chains.arrivalMs).toBe(chains.effectiveStartMs + 600);
    const chainImpact = chain.profiles.find(profile => profile.type === "impact")!;
    expect(chainImpact.effectiveStartMs).toBe(chains.arrivalMs);
    expect(chain.reactionEvents).toHaveLength(1);
    expect(chain.reactionEvents[0].atMs).toBe(chains.arrivalMs);
    const renderedChains = chain.renderedProfiles.find(profile => profile.type === "chains")!;
    const renderedChainImpact = chain.renderedProfiles.find(profile => profile.type === "impact")!;
    expect(renderedChains.scheduledAtMs).toBe(chains.effectiveStartMs);
    expect(renderedChains.animationStartFrame).toBe(0);
    expect(renderedChains.animationEndFrame).toBe(getPreviewEffectFrameCount(600));
    expect(renderedChains.lifetimeMs).toBeCloseTo(getPreviewEffectLifetimeMs(600), 1);
    expect(renderedChains.staggerCompleteFrame!).toBeLessThan(renderedChains.animationEndFrame!);
    expect(renderedChains.staggerCompleteAtMs!).toBeLessThan(renderedChains.disposedAtMs!);
    expect(renderedChains.disposedAtMs!).toBeGreaterThanOrEqual(renderedChains.startedAtMs + renderedChains.lifetimeMs! - 25);
    expect(renderedChainImpact.scheduledAtMs).toBe(chains.arrivalMs);
    expect(renderedChainImpact.animationStartFrame).toBe(0);
    expect(renderedChainImpact.disposedAtMs!).toBeGreaterThanOrEqual(renderedChainImpact.startedAtMs + renderedChainImpact.lifetimeMs! - 25);
    expect(chain.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(renderedChainImpact.startedAtMs - 5);
    expectRestoredBaseline(chain);
    expect(blocked).toEqual([]);
});

test("rapid strikes produce one synchronized reaction per actual punch", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Superhuman Speed");
    const previewId = "action-preview-8-1";
    await waitReady(page, previewId);
    const state = await waitComplete(page, previewId);

    expect(state.behaviorId).toBe("multi-hit");
    expect(state.rapidStrikesApplied).toBe(true);
    expect(state.pose).toBe("rapid-strikes");
    expect(state.animatedBones).toEqual(expect.arrayContaining(["upperArm.L", "lowerArm.L", "hand.L", "upperArm.R", "lowerArm.R", "hand.R", "chest"]));
    expect(state.profiles.find(profile => profile.type === "impact")!.effectiveStartMs).toBeGreaterThanOrEqual(33);
    const expectedFrames = [1, 4, 7, 10, 13, 16, 19, 22, 25, 28];
    expect(state.reactionEvents).toHaveLength(expectedFrames.length);
    state.reactionEvents.forEach((event, index) => {
        const expectedMs = expectedFrames[index] * 1000 / 30;
        expect(event.kind).toBe("hit");
        expect(event.reactionPose).toBe("hit");
        expect(event.atMs).toBeCloseTo(expectedMs, 3);
        expect(event.triggeredAtMs!).toBeGreaterThanOrEqual(expectedMs - 15);
        if (index > 0) expect(event.triggeredAtMs!).toBeGreaterThanOrEqual(state.reactionEvents[index - 1].triggeredAtMs!);
    });
    expect(state.reactionPose).toBe("hit");
    expectRestoredBaseline(state);
    expect(blocked).toEqual([]);
});

test("Elastic Punch uses the configured body part, extension peak, timing, and restores the rig", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Elasticity");
    const previewId = "action-preview-92-3";
    await waitReady(page, previewId);
    const state = await waitComplete(page, previewId);
    const defaultImpact = expectedElasticityImpactMs(520, 420);

    expect(state.mechanic).toBe("elasticity");
    expect(state.elasticityApplied).toBe(true);
    expect(state.primaryUpperName).toBe("upperArm.R");
    expect(state.initialUpperScaleY).toBeCloseTo(1, 2);
    expect(state.peakUpperScaleY!).toBeGreaterThan(state.initialUpperScaleY! * 1.3);
    expect(state.reactionEvents).toHaveLength(1);
    expect(state.reactionEvents[0].atMs).toBeCloseTo(defaultImpact, 2);
    expect(state.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(defaultImpact - 15);
    expect(state.upperArmScaleY!).toBeCloseTo(state.initialUpperScaleY!, 2);
    expectRestoredBaseline(state);

    const article = actionArticle(page, previewId);
    await article.getByLabel("Motion duration (ms)").fill("800");
    const longer = await waitComplete(page, previewId, state.sequence);
    const longerImpact = expectedElasticityImpactMs(800, 420);
    expect(longer.elasticityApplied).toBe(true);
    expect(longer.peakUpperScaleY!).toBeGreaterThan(longer.initialUpperScaleY! * 1.3);
    expect(longer.reactionEvents[0].atMs).toBeCloseTo(longerImpact, 2);
    expect(longer.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(longerImpact - 15);
    expectRestoredBaseline(longer);

    await article.getByLabel("Body part").selectOption("left-arm");
    const leftArm = await waitComplete(page, previewId, longer.sequence);
    expect(leftArm.elasticityApplied).toBe(true);
    expect(leftArm.primaryUpperName).toBe("upperArm.L");
    expect(leftArm.peakUpperScaleY!).toBeGreaterThan(leftArm.initialUpperScaleY! * 1.3);
    expect(leftArm.reactionEvents[0].atMs).toBeCloseTo(longerImpact, 2);
    expectRestoredBaseline(leftArm);
    expect(blocked).toEqual([]);
});

test("movement abilities move the correct fighter, keep teleport distinct from walking, and restore the stage", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Superhuman Speed");
    const dashId = "action-preview-8-0";
    await waitReady(page, dashId);
    const dash = await waitComplete(page, dashId);
    expect(dash.behaviorId).toBe("dash");
    expect(dash.movement).not.toBeNull();
    expect(dash.movement!.behavior).toBe("dash");
    expect(dash.movement!.mover).toBe("actor");
    expect(dash.movement!.started).toBe(true);
    expect(dash.movement!.completed).toBe(true);
    expect(dash.movement!.visualMode).toBe("run-clip");
    expect(dash.movement!.toX).toBeGreaterThan(dash.movement!.fromX);
    expect(dash.movement!.toX).toBeLessThan(2);
    expect(dash.movement!.endX!).toBeCloseTo(dash.movement!.toX, 2);
    expect(Array.isArray(dash.movement!.trace)).toBe(true);
    expectRestoredBaseline(dash);
    expect(dash.actorX).toBeCloseTo(-2, 3);

    const dashArticle = actionArticle(page, dashId);
    await dashArticle.getByLabel("Behavior preset").selectOption("teleport");
    const teleport = await waitComplete(page, dashId, dash.sequence);
    expect(teleport.behaviorId).toBe("teleport");
    expect(teleport.movement).not.toBeNull();
    expect(teleport.movement!.behavior).toBe("teleport");
    expect(teleport.movement!.mover).toBe("actor");
    expect(teleport.movement!.started).toBe(true);
    expect(teleport.movement!.completed).toBe(true);
    expect(teleport.movement!.visualMode).toBe("teleport-vanish");
    expect(teleport.movement!.minScaleX!).toBeLessThanOrEqual(0.001);
    expect(teleport.movement!.toX).toBeGreaterThan(teleport.movement!.fromX);
    expect(teleport.movement!.toX).toBeLessThan(2);
    expect(teleport.movement!.endX!).toBeCloseTo(teleport.movement!.toX, 2);
    expectRestoredBaseline(teleport);
    expect(teleport.actorX).toBeCloseTo(-2, 3);

    await selectPower(page, "Energy ⚡");
    const forceBeamId = "action-preview-3-0";
    await waitReady(page, forceBeamId);
    const initial = await waitComplete(page, forceBeamId);
    const forceArticle = actionArticle(page, forceBeamId);

    await forceArticle.getByLabel("Behavior preset").selectOption("knockback");
    const knockback = await waitComplete(page, forceBeamId, initial.sequence);
    expect(knockback.movement?.behavior).toBe("knockback");
    expect(knockback.movement?.mover).toBe("target");
    expect(knockback.movement?.completed).toBe(true);
    expect(knockback.movement?.visualMode).toBe("procedural-knockback");
    expect(knockback.movement?.usesLocomotionClip).toBe(false);
    expect(knockback.movement?.proceduralBones).toEqual(expect.arrayContaining(["chest", "spine", "upperArm.R", "upperArm.L"]));
    expect(knockback.movement?.plannedLiftY).toBeGreaterThan(0.2);
    expect(knockback.movement?.plannedTiltX).toBeGreaterThan(0.2);
    // Measured animation peaks prove the root actually lifted, tilted, and kept facing.
    expect(knockback.movement?.peakLiftY).toBeGreaterThan(0.1);
    expect(knockback.movement?.peakTiltX).toBeGreaterThan(0.15);
    expect(knockback.movement?.peakLiftY).toBeLessThanOrEqual(knockback.movement!.plannedLiftY! + 0.01);
    expect(knockback.movement?.peakTiltX).toBeLessThanOrEqual(knockback.movement!.plannedTiltX! + 0.01);
    expect(knockback.movement?.peakHeadingDeviationRad).toBeLessThan(1e-3);
    expect(knockback.movement?.minScaleX).toBeCloseTo(1, 3);
    expect(knockback.movement!.endX!).toBeCloseTo(knockback.movement!.toX, 2);
    expect(knockback.movement!.fromX).toBeCloseTo(2, 2);
    expect(knockback.movement!.toX).toBeGreaterThan(3);
    expect(knockback.reactionEvents.map(event => event.kind)).toEqual(["contact", "landing"]);
    expect(knockback.reactionEvents[0].kind).toBe("contact");
    expect(knockback.reactionEvents[0].atMs).toBe(400);
    expect(knockback.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(400 - 15);
    expect(knockback.reactionEvents[1].atMs).toBeCloseTo(knockback.reactionEvents[0].atMs + knockback.movement!.durationMs, 2);
    expect(knockback.movement?.rigBonesResetBeforeLanding).toBe(true);
    expect(knockback.movement?.rigResetDeviation).toBeLessThan(1e-3);
    expect(knockback.targetScaleRange.minX).toBeCloseTo(1, 3);
    expect(knockback.targetScaleRange.maxX).toBeCloseTo(1, 3);
    expect(knockback.targetScaleRange.minY).toBeCloseTo(1, 3);
    expect(knockback.targetScaleRange.maxY).toBeCloseTo(1, 3);
    expectRestoredBaseline(knockback);
    expect(knockback.targetX).toBeCloseTo(2, 3);

    await forceArticle.getByLabel("Behavior preset").selectOption("pull");
    const pull = await waitComplete(page, forceBeamId, knockback.sequence);
    expect(pull.movement?.behavior).toBe("pull");
    expect(pull.movement?.mover).toBe("target");
    expect(pull.movement?.completed).toBe(true);
    expect(pull.movement?.visualMode).toBe("procedural-pull");
    expect(pull.movement?.usesLocomotionClip).toBe(false);
    expect(pull.movement?.proceduralBones).toEqual(expect.arrayContaining(["chest", "spine", "upperArm.R", "upperArm.L", "upperLeg.R"]));
    expect(pull.movement?.peakLiftY).toBeGreaterThan(0.02);
    expect(pull.movement?.peakTiltX).toBeGreaterThan(0.03);
    expect(pull.movement?.peakHeadingDeviationRad).toBeLessThan(1e-3);
    expect(pull.movement?.minScaleX).toBeCloseTo(1, 3);
    expect(pull.movement!.fromX).toBeCloseTo(2, 2);
    expect(pull.movement!.toX).toBeLessThan(0);
    expect(pull.movement!.endX!).toBeCloseTo(pull.movement!.toX, 2);
    expect(pull.reactionEvents.map(event => event.kind)).toEqual(["contact", "landing"]);
    expect(pull.reactionEvents[0].atMs).toBeLessThan(1450);
    expect(pull.reactionEvents[1].atMs).toBeCloseTo(pull.reactionEvents[0].atMs + pull.movement!.durationMs, 2);
    expect(pull.movement?.rigBonesResetBeforeLanding).toBe(true);
    expect(pull.movement?.rigResetDeviation).toBeLessThan(1e-3);
    expect(pull.targetScaleRange.minX).toBeCloseTo(1, 3);
    expect(pull.targetScaleRange.maxX).toBeCloseTo(1, 3);
    expectRestoredBaseline(pull);

    await forceArticle.getByLabel("Behavior preset").selectOption("grab-throw");
    const grabThrow = await waitComplete(page, forceBeamId, pull.sequence);
    expect(grabThrow.movement?.behavior).toBe("grab-throw");
    expect(grabThrow.movement?.mover).toBe("target");
    expect(grabThrow.movement?.completed).toBe(true);
    expect(grabThrow.movement?.visualMode).toBe("procedural-throw");
    expect(grabThrow.movement?.usesLocomotionClip).toBe(false);
    expect(grabThrow.movement?.proceduralBones).toEqual(expect.arrayContaining(["chest", "spine", "upperArm.R", "upperArm.L", "upperLeg.R"]));
    expect(grabThrow.movement?.plannedLiftY).toBeGreaterThan(0.7);
    expect(grabThrow.movement?.plannedTiltX).toBeGreaterThan(0.7);
    expect(grabThrow.movement?.peakLiftY).toBeGreaterThan(0.2);
    expect(grabThrow.movement?.peakTiltX).toBeGreaterThan(0.3);
    expect(grabThrow.movement?.peakLiftY).toBeLessThanOrEqual(grabThrow.movement!.plannedLiftY! + 0.01);
    expect(grabThrow.movement?.peakTiltX).toBeLessThanOrEqual(grabThrow.movement!.plannedTiltX! + 0.01);
    expect(grabThrow.movement?.peakHeadingDeviationRad).toBeLessThan(1e-3);
    expect(grabThrow.movement?.minScaleX).toBeCloseTo(1, 3);
    expect(grabThrow.movement!.endX!).toBeCloseTo(grabThrow.movement!.toX, 2);
    expect(grabThrow.movement!.toX).toBeGreaterThan(grabThrow.movement!.fromX);
    expect(grabThrow.reactionEvents.map(event => event.kind)).toEqual(["contact", "landing"]);
    const [contact, landing] = grabThrow.reactionEvents;
    const grabChains = grabThrow.profiles.find(profile => profile.type === "chains")!;
    expect(grabChains.arrivalMs).not.toBeNull();
    expect(contact.atMs).toBeCloseTo(grabChains.arrivalMs!, 2);
    expect(contact.triggeredAtMs!).toBeGreaterThanOrEqual(contact.atMs - 15);
    const expectedLanding = contact.atMs + grabThrow.movement!.durationMs;
    expect(landing.atMs).toBeCloseTo(expectedLanding, 2);
    expect(contact.atMs).toBeLessThan(1450);
    expect(landing.triggeredAtMs!).toBeGreaterThanOrEqual(expectedLanding - 20);
    expect(landing.triggeredAtMs!).toBeGreaterThanOrEqual(contact.triggeredAtMs!);
    const safeStage = getPreviewStageSafeExtents();
    expect(grabThrow.movement!.toX).toBeLessThanOrEqual(safeStage.halfWidth + 1e-6);
    expect(grabThrow.movement!.rigBonesResetBeforeLanding).toBe(true);
    expect(grabThrow.movement!.rigResetDeviation!).toBeLessThan(1e-3);
    expect(getPreviewStageLandingExtent({ x: grabThrow.movement!.toX, z: 0 }).x)
        .toBeLessThanOrEqual(PREVIEW_GROUND_HALF_WIDTH - PREVIEW_STAGE_CLEARANCE + 1e-6);
    expect(grabThrow.targetAnimatedBones).toEqual(expect.arrayContaining(["chest", "spine", "head"]));
    expect(grabThrow.targetScaleRange.minX).toBeCloseTo(1, 3);
    expect(grabThrow.targetScaleRange.maxX).toBeCloseTo(1, 3);
    expectRestoredBaseline(grabThrow);
    expect(grabThrow.targetX).toBeCloseTo(2, 3);
    expect(blocked).toEqual([]);
});

test("Execution Mechanic and Motion controls change the preview pose while irrelevant controls are disabled and explained", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    const initial = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);
    const control = (scope: typeof article, label: string) => scope.locator("label").filter({ has: page.locator(`span:text-is("${label}")`) }).locator("select");

    // Initial generic/strike/right-arm fallback uses a forward right punch.
    expect(initial.pose).toBe("attack");
    expect(initial.animatedBones).toContain("upperArm.R");
    expect(initial.animatedBones).not.toContain("upperArm.L");
    expect(initial.poseMetrics?.hands.right?.z).toBeGreaterThan(0.2);
    expectRestoredBaseline(initial);

    await control(article, "Body part").selectOption("both-arms");
    const bothArms = await waitComplete(page, previewId, initial.sequence);
    expect(bothArms.animatedBones).toEqual(expect.arrayContaining(["upperArm.L", "upperArm.R"]));
    expect(bothArms.poseMetrics?.hands.left?.z).toBeGreaterThan(0.15);
    expect(bothArms.poseMetrics?.hands.right?.z).toBeGreaterThan(0.2);
    expectRestoredBaseline(bothArms);

    // Mechanic controls the pose; Motion is clearly disabled when irrelevant.
    await control(article, "Mechanic").selectOption("healing");
    const healing = await waitComplete(page, previewId, bothArms.sequence);
    expect(healing.pose).toBe("raise");
    expect(healing.choreography.source).toBe("mechanic");
    expect(await control(article, "Motion").isDisabled()).toBe(true);
    expect(await control(article, "Body part").isDisabled()).toBe(false);
    expect(healing.poseMetrics?.hands.right?.y).toBeGreaterThan(1.5);
    expect(healing.poseMetrics?.hands.left?.y).toBeGreaterThan(1.5);
    // Raised arms stay forward/up, never rotated behind the back.
    expect(healing.poseMetrics?.hands.right?.z).toBeGreaterThan(-0.1);
    expect(healing.poseMetrics?.hands.left?.z).toBeGreaterThan(-0.1);
    expect(await article.getByText(/Healing uses a raise pose/).isVisible()).toBe(true);
    expectRestoredBaseline(healing);

    await control(article, "Mechanic").selectOption("force-field");
    const guard = await waitComplete(page, previewId, healing.sequence);
    expect(guard.pose).toBe("guard");
    expect(guard.poseMetrics?.hands.right?.z).toBeGreaterThan(0.05);
    expect(guard.poseMetrics?.hands.left?.z).toBeGreaterThan(0.05);
    expect(guard.poseMetrics?.hands.right?.y).toBeGreaterThan(0.9);
    expect(guard.poseMetrics?.hands.left?.y).toBeGreaterThan(0.9);
    expectRestoredBaseline(guard);

    await control(article, "Mechanic").selectOption("strength");
    const strength = await waitComplete(page, previewId, guard.sequence);
    expect(strength.pose).toBe("attack");
    expect(await control(article, "Motion").isDisabled()).toBe(false);
    expectRestoredBaseline(strength);

    // Motion explicitly redirects the pose when the mechanic allows variants.
    await control(article, "Motion").selectOption("guard");
    const motionGuard = await waitComplete(page, previewId, strength.sequence);
    expect(motionGuard.pose).toBe("guard");
    expect(motionGuard.choreography.motion).toBe("guard");
    expectRestoredBaseline(motionGuard);

    await control(article, "Motion").selectOption("grab");
    const motionGrab = await waitComplete(page, previewId, motionGuard.sequence);
    expect(motionGrab.pose).toBe("grab");
    expect(motionGrab.choreography.motion).toBe("grab");
    expect(motionGrab.animatedBones).toEqual(expect.arrayContaining(["upperArm.L", "upperArm.R"]));
    expectRestoredBaseline(motionGrab);

    await control(article, "Motion").selectOption("strike");
    const motionStrike = await waitComplete(page, previewId, motionGrab.sequence);
    expect(motionStrike.pose).toBe("attack");
    expectRestoredBaseline(motionStrike);
    expect(blocked).toEqual([]);
});

test("Body part selections drive limbs across valid body parts, arm-origin Thermal Beam, and eye-origin Heat Vision", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    const state = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);
    const control = (scope: typeof article, label: string) => scope.locator("label").filter({ has: page.locator(`span:text-is("${label}")`) }).locator("select");

    await control(article, "Body part").selectOption("left-arm");
    const leftArm = await waitComplete(page, previewId, state.sequence);
    expect(leftArm.choreography.bodyPart).toBe("left-arm");
    expect(leftArm.animatedBones).toContain("upperArm.L");
    expect(leftArm.animatedBones).not.toContain("upperArm.R");
    expect(leftArm.poseMetrics?.hands.left?.z).toBeGreaterThan(0.2);
    expectRestoredBaseline(leftArm);

    await control(article, "Body part").selectOption("left-leg");
    const leftLeg = await waitComplete(page, previewId, leftArm.sequence);
    expect(leftLeg.choreography.bodyPart).toBe("left-leg");
    expect(leftLeg.animatedBones).toEqual(expect.arrayContaining(["upperLeg.L", "lowerLeg.L"]));
    expect(leftLeg.animatedBones).not.toContain("upperArm.L");
    expect(leftLeg.animatedBones).not.toContain("upperArm.R");
    expect(leftLeg.poseMetrics?.feet.left?.z).toBeGreaterThan(-0.05);
    expectRestoredBaseline(leftLeg);

    await control(article, "Body part").selectOption("torso");
    const torso = await waitComplete(page, previewId, leftLeg.sequence);
    expect(torso.animatedBones).toEqual(expect.arrayContaining(["chest", "spine"]));
    expect(torso.animatedBones).not.toContain("upperArm.R");
    expect(torso.animatedBones).not.toContain("upperLeg.R");
    expectRestoredBaseline(torso);

    await control(article, "Body part").selectOption("whole-body");
    const wholeBody = await waitComplete(page, previewId, torso.sequence);
    expect(wholeBody.animatedBones).toEqual(expect.arrayContaining(["upperArm.R", "upperArm.L", "upperLeg.R", "upperLeg.L", "chest"]));
    expectRestoredBaseline(wholeBody);

    // Second power: arm-origin Thermal Beam keeps its beam distinct from Heat Vision.
    await selectPower(page, "Heat Vision");
    const thermalId = "action-preview-28-0";
    await waitReady(page, thermalId);
    const thermalInitial = await waitComplete(page, thermalId);
    const thermalArticle = actionArticle(page, thermalId);
    expect(thermalInitial.choreography.pose).toBe("aim");
    expect(thermalInitial.choreography.headAiming).toBe(false);
    expect(thermalInitial.choreography.aimSides).toEqual(["L", "R"]);
    expect(thermalInitial.poseMetrics?.hands.right?.z).toBeGreaterThan(0.25);
    expect(thermalInitial.poseMetrics?.hands.left?.z).toBeGreaterThan(0.25);
    await control(thermalArticle, "Body part").selectOption("left-arm");
    const thermalLeft = await waitComplete(page, thermalId, thermalInitial.sequence);
    expect(thermalLeft.choreography.pose).toBe("aim");
    expect(thermalLeft.choreography.aimSides).toEqual(["L"]);
    expect(thermalLeft.animatedBones).toContain("upperArm.L");
    expect(thermalLeft.animatedBones).not.toContain("upperArm.R");
    expectRestoredBaseline(thermalLeft);

    // Heat Vision still uses the eye beam and explains the irrelevant Body part control.
    const heatVisionId = "action-preview-28-3";
    await waitReady(page, heatVisionId);
    const heatVision = await waitComplete(page, heatVisionId);
    expect(heatVision.choreography.pose).toBe("beam");
    expect(heatVision.choreography.headAiming).toBe(true);
    const heatVisionArticle = actionArticle(page, heatVisionId);
    expect(await control(heatVisionArticle, "Body part").isDisabled()).toBe(true);
    expect(await heatVisionArticle.getByText(/Eye\/head beams use the head pose/).isVisible()).toBe(true);
    expectRestoredBaseline(heatVision);
    expect(blocked).toEqual([]);
});

test("Multi-combo Hit keeps the opponent scale unchanged through every hit, replay, and interruption", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Superhuman Speed");
    const previewId = "action-preview-8-1";
    await waitReady(page, previewId);
    const state = await waitComplete(page, previewId);
    expect(state.behaviorId).toBe("multi-hit");
    expect(state.rapidStrikesApplied).toBe(true);
    expect(state.reactionEvents).toHaveLength(10);
    for (const range of [state.targetScaleRange]) {
        expect(range.minX).toBeCloseTo(1, 3); expect(range.maxX).toBeCloseTo(1, 3);
        expect(range.minY).toBeCloseTo(1, 3); expect(range.maxY).toBeCloseTo(1, 3);
        expect(range.minZ).toBeCloseTo(1, 3); expect(range.maxZ).toBeCloseTo(1, 3);
    }
    expectRestoredBaseline(state);

    // Replay from complete and verify scale again across the whole flurry.
    await previewContainer(page, previewId).getByRole("button", { name: "Replay" }).click();
    const replayed = await waitComplete(page, previewId, state.sequence);
    expect(replayed.rapidStrikesApplied).toBe(true);
    expect(replayed.targetScaleRange.minX).toBeCloseTo(1, 3);
    expect(replayed.targetScaleRange.maxX).toBeCloseTo(1, 3);
    expect(replayed.targetScaleRange.minY).toBeCloseTo(1, 3);
    expect(replayed.targetScaleRange.maxY).toBeCloseTo(1, 3);
    expect(replayed.targetScaleRange.minZ).toBeCloseTo(1, 3);
    expect(replayed.targetScaleRange.maxZ).toBeCloseTo(1, 3);
    expectRestoredBaseline(replayed);

    // Interrupt mid-flurry with Replay: no accumulated scale or stale hits leak.
    type ScaleRange = { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
    const interruption = await page.evaluate(pid => new Promise<{ runningScale: ScaleRange; sequence: number }>(resolve => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => { sequence?: number; phase?: string; targetScaleRange?: ScaleRange } }> }).__HALL_POWER_PREVIEWS__;
        const container = document.querySelector(`[data-preview-id="${pid}"]`);
        const button = Array.from(container?.querySelectorAll("button") ?? []).find(item => item.textContent?.trim() === "Replay") as HTMLButtonElement | undefined;
        const empty = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
        if (!button) { resolve({ runningScale: empty, sequence: 0 }); return; }
        button.click();
        setTimeout(() => {
            const running = registry?.[pid]?.getState();
            const scale = running?.targetScaleRange ?? empty;
            const sequence = running?.sequence ?? 0;
            button.click();
            resolve({ runningScale: scale, sequence });
        }, 80);
    }), previewId);
    for (const key of ["minX", "maxX", "minY", "maxY", "minZ", "maxZ"] as const) {
        expect(interruption.runningScale[key]).toBeCloseTo(1, 3);
    }
    const interrupted = await waitComplete(page, previewId, interruption.sequence);
    expect(interrupted.rapidStrikesApplied).toBe(true);
    for (const key of ["minX", "maxX", "minY", "maxY", "minZ", "maxZ"] as const) {
        expect(interrupted.targetScaleRange[key]).toBeCloseTo(1, 3);
    }
    expectRestoredBaseline(interrupted);
    expect(blocked).toEqual([]);
});

test("configuration changes, replay, interruption, unmount cleanup, and restoration work deterministically", async ({ page }) => {
    const blocked = await openPowersPage(page);
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    const initial = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);
    await article.getByLabel("Behavior preset").selectOption("projectile");
    const projectile = await waitComplete(page, previewId, initial.sequence);
    expectRestoredBaseline(projectile);
    expect(projectile.reactionEvents).toHaveLength(1);

    // Replay from a completed preview.
    await previewContainer(page, previewId).getByRole("button", { name: "Replay" }).click();
    const replayed = await waitComplete(page, previewId, projectile.sequence);
    expect(replayed.sequence).toBeGreaterThan(projectile.sequence);
    expect(replayed.profiles.map(profile => profile.type)).toEqual(["projectile", "impact"]);
    expect(replayed.renderedProfiles.map(profile => profile.type)).toEqual(["projectile", "impact"]);
    expect(replayed.reactionEvents).toHaveLength(1);
    expect(replayed.reactionEvents[0].atMs).toBe(1200);
    expectRestoredBaseline(replayed);

    // Configuration change: reaction pose and cast choreography/timing update.
    await article.getByLabel("Reaction animation").fill("knockout");
    const knockout = await waitComplete(page, previewId, replayed.sequence);
    expect(knockout.reactionPose).toBe("knockout");
    expect(knockout.reactionEvents[0].reactionPose).toBe("knockout");
    expect(knockout.reactionEvents[0].atMs).toBe(1200);
    expectRestoredBaseline(knockout);

    await article.getByLabel("Character cast animation cue").fill("raise");
    const raised = await waitComplete(page, previewId, knockout.sequence);
    expect(raised.choreography.pose).toBe("raise");
    expect(raised.choreography.source).toBe("explicit");
    expect(raised.choreography.contactMs).toBe(1000);
    expect(raised.pose).toBe("raise");
    expect(raised.profiles.find(profile => profile.type === "projectile")!.effectiveStartMs).toBe(1000);
    expect(raised.profiles.find(profile => profile.type === "projectile")!.arrivalMs).toBe(1700);
    expect(raised.reactionEvents[0].atMs).toBe(1700);
    expect(raised.renderedProfiles.find(profile => profile.type === "projectile")!.scheduledAtMs).toBe(1000);
    const raisedImpact = raised.renderedProfiles.find(profile => profile.type === "impact")!;
    expect(raised.reactionEvents[0].triggeredAtMs!).toBeGreaterThanOrEqual(raisedImpact.startedAtMs - 10);
    expectRestoredBaseline(raised);

    // Interrupt a running grab/throw sequence with Replay: stale effects and
    // reactions from the interrupted sequence must not leak into the new one.
    await article.getByLabel("Reaction animation").fill("");
    const clearedReaction = await waitComplete(page, previewId, raised.sequence);
    await article.getByLabel("Character cast animation cue").fill("");
    const clearedCast = await waitComplete(page, previewId, clearedReaction.sequence);
    await article.getByLabel("Behavior preset").selectOption("grab-throw");
    const grab = await waitComplete(page, previewId, clearedCast.sequence);
    expect(grab.reactionEvents.map(event => event.kind)).toEqual(["contact", "landing"]);
    expectRestoredBaseline(grab);

    const interruption = await page.evaluate(pid => new Promise<{ running: boolean; sequence: number; before: number }>(resolve => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, { getState: () => unknown }> }).__HALL_POWER_PREVIEWS__;
        const container = document.querySelector(`[data-preview-id="${pid}"]`);
        const button = Array.from(container?.querySelectorAll("button") ?? []).find(item => item.textContent?.trim() === "Replay") as HTMLButtonElement | undefined;
        if (!button) { resolve({ running: false, sequence: 0, before: 0 }); return; }
        const before = (registry?.[pid]?.getState() as { sequence?: number } | undefined)?.sequence ?? 0;
        button.click();
        // The 50ms timer runs before the sequence's finish timer even when
        // headless rendering blocks the main thread for several seconds.
        setTimeout(() => {
            const state = registry?.[pid]?.getState() as { phase?: string; sequence?: number } | undefined;
            const running = state?.phase === "running";
            const sequence = state?.sequence ?? 0;
            button.click();
            resolve({ running, sequence, before });
        }, 50);
    }), previewId);
    expect(interruption.running).toBe(true);
    expect(interruption.sequence).toBeGreaterThan(interruption.before);
    const interrupted = await waitComplete(page, previewId, interruption.sequence);
    expect(interrupted.sequence).toBeGreaterThanOrEqual(interruption.sequence + 1);
    expect(interrupted.profiles.map(profile => profile.type)).toEqual(["chains", "impact"]);
    expect(interrupted.renderedProfiles.map(profile => profile.type)).toEqual(["chains", "impact"]);
    expect(interrupted.reactionEvents.map(event => event.kind)).toEqual(["contact", "landing"]);
    expect(interrupted.movement?.completed).toBe(true);
    expect(interrupted.movement!.endX!).toBeCloseTo(interrupted.movement!.toX, 2);
    expectRestoredBaseline(interrupted);

    // Unmount cleanup: leaving the page removes the preview registry entry.
    await page.goto("/admin/model-generator");
    await page.waitForFunction(id => {
        const registry = (window as unknown as { __HALL_POWER_PREVIEWS__?: Record<string, unknown> }).__HALL_POWER_PREVIEWS__;
        return !registry || !(id in registry);
    }, previewId, { timeout: 30_000 });
    expect(blocked).toEqual([]);
});

test("preview timeline rules keep movement after contact, preserve explicit origins, and model support reactions", () => {
    type PreviewAction = NonNullable<Parameters<typeof getPreviewChoreography>[0]>;
    const actor = { x: -2, z: 0 };
    const target = { x: 2, z: 0 };

    // Dash and teleport stop adjacent on the mover's side of the target.
    const dash = resolvePreviewMovement("dash", actor, target)!;
    const teleport = resolvePreviewMovement("teleport", actor, target)!;
    expect(dash.mover).toBe("actor");
    expect(dash.to.x).toBeGreaterThan(actor.x);
    expect(dash.to.x).toBeLessThan(target.x);
    expect(teleport.to.x).toBeGreaterThan(actor.x);
    expect(teleport.to.x).toBeLessThan(target.x);
    expect(teleport.to.x).toBeCloseTo(dash.to.x, 5);
    // Knockback, pull and grab/throw displace the target in the expected direction.
    expect(resolvePreviewMovement("knockback", actor, target)!.to.x).toBeGreaterThan(target.x);
    expect(resolvePreviewMovement("pull", actor, target)!.to.x).toBeLessThan(target.x);
    expect(resolvePreviewMovement("grab-throw", actor, target)!.to.x).toBeGreaterThan(target.x);

    // A long chain delivery delays grab contact, displacement and landing.
    const longChain = normalizePreviewProfile({
        id: "long-chain", name: "Long Chain", type: "chains", primaryColor: "#b58cff", secondaryColor: "#f0d9ff",
        intensity: 60, durationMs: 2000, origin: { anchor: "left-hand" }, destination: { anchor: "impact" },
    });
    const grabAction = {
        name: "Long Grab", description: "", targetType: "Single Target",
        execution: { behaviorId: "grab-throw", mechanic: "strength", bodyPart: "both-arms" },
    } as unknown as PreviewAction;
    const grabCast = getPreviewChoreography(grabAction, [longChain], { explicitProfiles: true });
    expect(grabCast).toMatchObject({ pose: "grab", aimSides: ["L"], headAiming: false, contactMs: 400 });
    const grab = resolvePreviewMovement("grab-throw", actor, target)!;
    const grabTimeline = resolvePreviewTimeline({
        action: grabAction, profiles: [longChain], cast: grabCast, reactionPose: "hit",
        selfTarget: false, isSupport: false, movement: grab,
    });
    expect(grabTimeline.profileTimings[0]).toMatchObject({ effectiveStartMs: 400, arrivalMs: 2400 });
    expect(grabTimeline.reactionEvents[0]).toMatchObject({ kind: "contact", atMs: 2400 });
    expect(grabTimeline.movementStartMs).toBe(2400);
    expect(grabTimeline.reactionEvents.find(event => event.kind === "landing")!.atMs).toBe(2400 + grab.durationMs);

    // Explicit profile origins override body-part/preset defaults; generated
    // fallback profiles do not override a configured body part.
    const pullAction = {
        name: "Pull", description: "", targetType: "Single Target",
        execution: { behaviorId: "pull", mechanic: "strength", bodyPart: "both-arms" },
    } as unknown as PreviewAction;
    const pullFallbackProfiles = resolvePreviewVisualProfiles([], pullAction);
    expect(pullFallbackProfiles.find(profile => profile.type === "chains")!.origin!.anchor).toBe("right-hand");
    expect(getPreviewChoreography(pullAction, pullFallbackProfiles, { explicitProfiles: false })).toMatchObject({ pose: "pull", aimSides: ["L", "R"] });
    expect(getPreviewChoreography(pullAction, [longChain], { explicitProfiles: true }).aimSides).toEqual(["L"]);

    const projectile = normalizePreviewProfile({
        id: "left-bolt", name: "Left Bolt", type: "projectile", primaryColor: "#ff7138", secondaryColor: "#ffd166",
        intensity: 60, durationMs: 700, origin: { anchor: "left-hand" }, destination: { anchor: "impact" },
    });
    const projectileAction = {
        name: "Bolt", description: "", targetType: "Single Target",
        execution: { behaviorId: "projectile", mechanic: "energy-projection", bodyPart: "right-arm" },
    } as unknown as PreviewAction;
    expect(getPreviewChoreography(projectileAction, [projectile], { explicitProfiles: true })).toMatchObject({ pose: "attack", aimSides: ["L"] });

    // Support actions raise and give the recipient a receive reaction at cast contact.
    const supportAction = {
        name: "Mend", description: "", targetType: "Single Target",
        execution: { behaviorId: "healing", mechanic: "healing", bodyPart: "both-arms" },
    } as unknown as PreviewAction;
    const supportProfiles = resolvePreviewVisualProfiles([], supportAction);
    const supportCast = getPreviewChoreography(supportAction, supportProfiles, { explicitProfiles: false });
    const supportReaction = getPreviewReactionPose(supportAction, true);
    const supportTimeline = resolvePreviewTimeline({
        action: supportAction, profiles: supportProfiles, cast: supportCast, reactionPose: supportReaction,
        selfTarget: false, isSupport: true,
    });
    expect(supportCast.pose).toBe("raise");
    expect(supportReaction).toBe("receive");
    expect(supportTimeline.profileTimings[0]).toMatchObject({ effectiveStartMs: 1000 });
    expect(supportTimeline.reactionEvents).toHaveLength(1);
    expect(supportTimeline.reactionEvents[0]).toMatchObject({ kind: "support", reactionPose: "receive", atMs: 1000 });
});

test("execution resolution maps mechanics, motion, body parts, and forced movement without walking", () => {
    type PreviewAction = NonNullable<Parameters<typeof getPreviewChoreography>[0]>;
    const makeAction = (execution: NonNullable<PreviewAction["execution"]>, extra: Partial<PreviewAction> = {}) => ({
        name: "Test Action", description: "", targetType: "Single Target", execution, ...extra,
    }) as PreviewAction;
    const cast = (execution: NonNullable<PreviewAction["execution"]>, extra: Partial<PreviewAction> = {}) =>
        getPreviewChoreography(makeAction(execution, extra), [], { explicitProfiles: false });

    expect(bodyPartArmSides("left-arm")).toEqual(["L"]);
    expect(bodyPartArmSides("right-arm")).toEqual(["R"]);
    expect(bodyPartArmSides("both-arms")).toEqual(["L", "R"]);
    expect(bodyPartArmSides("whole-body")).toEqual(["L", "R"]);
    expect(bodyPartArmSides("left-leg")).toEqual([]);
    expect(bodyPartLegSides("left-leg")).toEqual(["L"]);
    expect(bodyPartLegSides("right-leg")).toEqual(["R"]);
    expect(bodyPartLegSides("both-legs")).toEqual(["L", "R"]);
    expect(bodyPartLegSides("whole-body")).toEqual(["L", "R"]);
    expect(bodyPartLegSides("torso")).toEqual([]);

    // Body part selection resolves every supported limb group.
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "left-arm" })).toMatchObject({ pose: "attack", aimSides: ["L"], bodyPart: "left-arm" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "right-arm" })).toMatchObject({ pose: "attack", aimSides: ["R"], bodyPart: "right-arm" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "both-arms" })).toMatchObject({ pose: "attack", aimSides: ["L", "R"], bodyPart: "both-arms" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "left-leg" })).toMatchObject({ pose: "attack", aimSides: [], bodyPart: "left-leg" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "right-leg" })).toMatchObject({ pose: "attack", aimSides: [], bodyPart: "right-leg" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "both-legs" })).toMatchObject({ pose: "attack", aimSides: [], bodyPart: "both-legs" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "torso" })).toMatchObject({ pose: "attack", aimSides: [], bodyPart: "torso" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "whole-body" })).toMatchObject({ pose: "attack", aimSides: ["L", "R"], bodyPart: "whole-body" });

    // Mechanic changes drive the pose even when a behavior preset is configured.
    expect(cast({ mechanic: "healing", motion: "strike", bodyPart: "both-arms", behaviorId: "beam" })).toMatchObject({ pose: "raise", source: "mechanic", bodyPart: "both-arms" });
    expect(cast({ mechanic: "force-field", motion: "strike", bodyPart: "both-arms", behaviorId: "beam" })).toMatchObject({ pose: "guard", source: "mechanic" });
    expect(cast({ mechanic: "elasticity", motion: "strike", bodyPart: "left-leg", behaviorId: "beam" })).toMatchObject({ pose: "attack", source: "mechanic", bodyPart: "left-leg" });
    expect(cast({ mechanic: "energy-projection", motion: "project", bodyPart: "both-arms" })).toMatchObject({ pose: "aim", aimSides: ["L", "R"] });

    // An eye/head beam keeps the head beam pose regardless of mechanic or motion.
    const eyeBeam = normalizePreviewProfile({
        id: "eye-beam", name: "Eye Beam", type: "beam", primaryColor: "#ff5533", secondaryColor: "#fff0aa",
        intensity: 60, durationMs: 700, origin: { anchor: "eyes" }, destination: { anchor: "impact" },
    });
    const armBeam = normalizePreviewProfile({
        id: "arm-beam", name: "Arm Beam", type: "beam", primaryColor: "#ff5533", secondaryColor: "#fff0aa",
        intensity: 60, durationMs: 700, origin: { anchor: "right-hand" }, destination: { anchor: "impact" },
    });
    const eyeAction = makeAction({ behaviorId: "beam", mechanic: "strength", motion: "strike", bodyPart: "both-arms" }, { name: "Heat Vision" });
    expect(getPreviewChoreography(eyeAction, [eyeBeam], { explicitProfiles: true })).toMatchObject({ pose: "beam", headAiming: true, source: "origin", aimSides: [] });
    expect(getPreviewChoreography(makeAction({ behaviorId: "beam", mechanic: "generic", motion: "guard", bodyPart: "left-arm" }), [eyeBeam], { explicitProfiles: true })).toMatchObject({ pose: "beam", headAiming: true });
    // Explicit Motion still changes an arm-origin beam pose.
    expect(getPreviewChoreography(makeAction({ behaviorId: "beam", mechanic: "energy-projection", motion: "project", bodyPart: "both-arms" }), [armBeam], { explicitProfiles: true })).toMatchObject({ pose: "aim", headAiming: false });
    expect(getPreviewChoreography(makeAction({ behaviorId: "beam", mechanic: "energy-projection", motion: "guard", bodyPart: "both-arms" }), [armBeam], { explicitProfiles: true })).toMatchObject({ pose: "guard", headAiming: false });

    // Editor hints match the resolved choreography instead of using name rules.
    const eyeHints = getPreviewExecutionHints(eyeAction, []);
    expect(eyeHints.motionDisabled).toBe(true);
    expect(eyeHints.bodyPartDisabled).toBe(true);
    expect(eyeHints.note).toMatch(/Eye\/head beams use the head pose/);
    const armBeamAction = { ...eyeAction, visualProfileIds: [armBeam.id] };
    const armHints = getPreviewExecutionHints(armBeamAction, [armBeam]);
    expect(armHints.motionDisabled).toBe(false);
    expect(armHints.bodyPartDisabled).toBe(false);
    expect(armHints.note).toMatch(/Body part controls the Energy Beam origin and pose/);
    expect(armHints.note).not.toMatch(/Eye\/head beams/);
    expect(armHints.note).not.toMatch(/origin anchors override Body part/);
    const selfHints = getPreviewExecutionHints(makeAction({ mechanic: "generic", motion: "strike", bodyPart: "right-arm" }, { targetType: "Self" }), []);
    expect(selfHints.motionDisabled).toBe(true);
    expect(selfHints.bodyPartDisabled).toBe(true);
    expect(selfHints.note).toMatch(/no cast pose/);
    const healingHints = getPreviewExecutionHints(makeAction({ mechanic: "healing", motion: "strike", bodyPart: "both-arms" }), []);
    expect(healingHints.motionDisabled).toBe(true);
    expect(healingHints.bodyPartDisabled).toBe(false);
    expect(healingHints.note).toMatch(/Healing uses a raise pose/);

    // Motion explicitly changes the pose for mechanics that support variants.
    expect(cast({ mechanic: "strength", motion: "guard", bodyPart: "both-arms" })).toMatchObject({ pose: "guard", motion: "guard" });
    expect(cast({ mechanic: "strength", motion: "grab", bodyPart: "both-arms" })).toMatchObject({ pose: "grab", motion: "grab" });
    expect(cast({ mechanic: "strength", motion: "pull", bodyPart: "both-arms" })).toMatchObject({ pose: "pull", motion: "pull" });
    expect(cast({ mechanic: "strength", motion: "sweep", bodyPart: "both-arms" })).toMatchObject({ pose: "sweep", motion: "sweep" });
    expect(cast({ mechanic: "strength", motion: "leap", bodyPart: "both-arms" })).toMatchObject({ pose: "leap", motion: "leap" });
    expect(cast({ mechanic: "strength", motion: "whip", bodyPart: "both-arms" })).toMatchObject({ pose: "sweep", motion: "whip" });
    expect(cast({ mechanic: "strength", motion: "project", bodyPart: "both-arms" })).toMatchObject({ pose: "aim", motion: "project" });
    expect(cast({ mechanic: "strength", motion: "extend", bodyPart: "both-arms" })).toMatchObject({ pose: "aim", motion: "extend" });
    expect(cast({ mechanic: "strength", motion: "strike", bodyPart: "both-arms" })).toMatchObject({ pose: "attack", motion: "strike" });
    expect(cast({ mechanic: "generic", motion: "project", bodyPart: "right-arm" })).toMatchObject({ pose: "aim", motion: "project" });

    // Forced target movement starts at contact, not at an arbitrary delay, and
    // adds a landing event for pull, knockback, and grab/throw.
    const actor = { x: -2, z: 0 };
    const target = { x: 2, z: 0 };
    for (const behavior of ["pull", "knockback", "grab-throw"] as const) {
        const movement = resolvePreviewMovement(behavior, actor, target)!;
        expect(movement.mover).toBe("target");
        const action = makeAction({ behaviorId: behavior, mechanic: "strength", motion: behavior === "pull" ? "pull" : behavior === "knockback" ? "sweep" : "grab", bodyPart: "both-arms" });
        const profiles = resolvePreviewVisualProfiles([], action);
        const choreography = getPreviewChoreography(action, profiles, { explicitProfiles: false });
        const timeline = resolvePreviewTimeline({
            action, profiles, cast: choreography, reactionPose: "hit",
            selfTarget: false, isSupport: false, movement,
        });
        const contact = timeline.reactionEvents.find(event => event.kind === "contact")!;
        const landing = timeline.reactionEvents.find(event => event.kind === "landing")!;
        expect(timeline.movementStartMs).toBe(contact.atMs);
        expect(timeline.movementStartMs).toBeLessThan(1450);
        expect(landing.atMs).toBeCloseTo(timeline.movementStartMs! + movement.durationMs, 3);
    }
    // Close targets are not pulled away and edge clamping cannot reverse a push.
    expect(resolvePreviewMovement("pull", actor, { x: -1, z: 0 })).toBeNull();
    expect(resolvePreviewMovement("knockback", actor, { x: 3.4, z: 0 })).toBeNull();
    // Diagonal displacements keep their direction for every forced behavior.
    const diagonalTarget = { x: 1.2, z: 0.8 };
    const diagonalPull = resolvePreviewMovement("pull", actor, diagonalTarget)!;
    expect(diagonalPull.to.x).toBeLessThan(diagonalTarget.x);
    expect(diagonalPull.to.z).toBeLessThan(diagonalTarget.z);
    for (const behavior of ["knockback", "grab-throw"] as const) {
        const diagonal = resolvePreviewMovement(behavior, actor, diagonalTarget)!;
        expect(diagonal.to.x).toBeGreaterThan(diagonalTarget.x);
        expect(diagonal.to.z).toBeGreaterThan(diagonalTarget.z);
    }
    expect(resolvePreviewMovement("jump", actor, target)?.mover).toBe("actor");
    expect(resolvePreviewMovement("flight", actor, target)?.mover).toBe("actor");

    // Forced movement poses lift the arms forward, not behind the back.
    for (const pose of Object.values(PREVIEW_FORCED_MOVEMENT_POSES)) {
        expect(pose["upperArm.R"][0]).toBeGreaterThan(0);
        expect(pose["upperArm.L"][0]).toBeGreaterThan(0);
    }
});

test("Energy Beam Body part anchors, motion tuning, hints, and preset naming stay aligned", () => {
    type PreviewAction = NonNullable<Parameters<typeof getPreviewChoreography>[0]>;
    const makeAction = (execution: NonNullable<PreviewAction["execution"]>, extra: Partial<PreviewAction> = {}) => ({
        name: "Test Action", description: "", targetType: "Single Target", execution, ...extra,
    }) as PreviewAction;
    const anchors: Array<[NonNullable<PreviewAction["execution"]>["bodyPart"] & string, string]> = [
        ["left-arm", "left-hand"],
        ["right-arm", "right-hand"],
        ["both-arms", "both-hands"],
        ["left-leg", "left-foot"],
        ["right-leg", "right-foot"],
        ["both-legs", "both-feet"],
        ["torso", "torso"],
        ["whole-body", "torso"],
    ];
    for (const [bodyPart, anchor] of anchors) {
        expect(bodyPartPreviewAnchor(bodyPart)).toBe(anchor);
        const action = makeAction(
            { behaviorId: "beam", mechanic: "energy-projection", motion: "project", bodyPart: bodyPart as NonNullable<PreviewAction["execution"]>["bodyPart"] },
            { name: "Energy Beam" },
        );
        const profiles = resolvePreviewVisualProfiles([], action);
        const beam = profiles.find(profile => profile.type === "beam")!;
        expect(beam.origin?.anchor).toBe(anchor);
        expect(resolvePreviewOriginAnchor(beam, action)).toBe(anchor);
        // A configured Body part is authoritative over an explicit profile hand anchor.
        const explicitRight = normalizePreviewProfile({ ...beam, origin: { anchor: "right-hand" } });
        expect(resolvePreviewOriginAnchor(explicitRight, action)).toBe(anchor);
        const cast = getPreviewChoreography(action, profiles, { explicitProfiles: false });
        expect(cast.pose).toBe("aim");
        expect(cast.bodyPart).toBe(bodyPart);
        expect(cast.aimSides).toEqual(bodyPartArmSides(bodyPart));
        const hints = getPreviewExecutionHints(action, []);
        expect(hints.motionDisabled).toBe(false);
        expect(hints.bodyPartDisabled).toBe(false);
        expect(hints.note).toMatch(/Body part controls the Energy Beam origin and pose/);

        const projectTuning = getPreviewAimPoseTuning(bodyPart, "project");
        const extendTuning = getPreviewAimPoseTuning(bodyPart, "extend");
        const guardTuning = getPreviewGuardPoseTuning(bodyPart);
        expect(JSON.stringify(projectTuning)).not.toBe(JSON.stringify(extendTuning));
        expect(JSON.stringify(projectTuning)).not.toBe(JSON.stringify(guardTuning));
        expect(JSON.stringify(extendTuning)).not.toBe(JSON.stringify(guardTuning));
        if (bodyPart === "torso") {
            expect(projectTuning.arm).toBeNull();
            expect(projectTuning.legs).toBeNull();
            expect(projectTuning.chest).not.toEqual(extendTuning.chest);
            expect(projectTuning.spine).not.toEqual(extendTuning.spine);
            expect(guardTuning.head).toBeDefined();
        } else if (bodyPart === "left-leg" || bodyPart === "right-leg" || bodyPart === "both-legs") {
            expect(projectTuning.arm).toBeNull();
            expect(projectTuning.legs).not.toBeNull();
            expect(projectTuning.legs).not.toEqual(extendTuning.legs);
        } else {
            expect(projectTuning.arm).not.toBeNull();
            expect(projectTuning.arm).not.toEqual(extendTuning.arm);
        }
    }

    // Eye/head beams keep the head pose and explain their disabled controls.
    const eyeAction = makeAction(
        { behaviorId: "beam", mechanic: "energy-projection", motion: "project", bodyPart: "both-arms" },
        { name: "Heat Vision" },
    );
    const eyeProfiles = resolvePreviewVisualProfiles([], eyeAction);
    const eyeBeam = eyeProfiles.find(profile => profile.type === "beam")!;
    expect(eyeBeam.origin?.anchor).toBe("eyes");
    expect(resolvePreviewOriginAnchor(eyeBeam, eyeAction)).toBe("eyes");
    const eyeHints = getPreviewExecutionHints(eyeAction, []);
    expect(eyeHints.motionDisabled).toBe(true);
    expect(eyeHints.bodyPartDisabled).toBe(true);
    expect(eyeHints.note).toMatch(/Eye\/head beams use the head pose/);

    // The behavior dropdown lists Energy Beam; Thermal Beam is an action name.
    expect(POWER_BEHAVIOR_LIBRARY.find(item => item.id === "beam")?.name).toBe("Energy Beam");
    expect(POWER_BEHAVIOR_LIBRARY.some(item => item.name === "Thermal Beam")).toBe(false);
});

test("Energy Beam origins and project, extend, guard poses follow every supported Body part", async ({ page }) => {
    test.setTimeout(7 * 60_000);
    const blocked = await openPowersPage(page);
    await selectPower(page, "Heat Vision");
    const previewId = "action-preview-28-0";
    await waitReady(page, previewId);
    let state = await waitComplete(page, previewId);
    let sequence = state.sequence;
    const article = actionArticle(page, previewId);
    const control = (label: string) => article.locator("label").filter({ has: page.locator(`span:text-is("${label}")`) }).locator("select");
    const bodyParts = ["left-arm", "right-arm", "both-arms", "left-leg", "right-leg", "both-legs", "torso", "whole-body"] as const;
    const anchors: Record<(typeof bodyParts)[number], string> = {
        "left-arm": "left-hand", "right-arm": "right-hand", "both-arms": "both-hands",
        "left-leg": "left-foot", "right-leg": "right-foot", "both-legs": "both-feet",
        torso: "torso", "whole-body": "torso",
    };
    type BodyPart = (typeof bodyParts)[number];
    const results: Record<string, Partial<Record<BodyPart, PreviewState>>> = {};
    const record = (motion: string, bodyPart: BodyPart, value: PreviewState) => {
        results[motion] ??= {};
        results[motion][bodyPart] = value;
        expect(value.restored).toBe(true);
        expect(value.choreography.bodyPart).toBe(bodyPart);
        expect(value.choreography.motion).toBe(motion);
        const beamProfile = value.profiles.find(profile => profile.type === "beam")!;
        const beamRendered = value.renderedProfiles.find(profile => profile.type === "beam")!;
        expect(beamProfile.originAnchor).toBe(anchors[bodyPart]);
        expect(beamRendered.originAnchor).toBe(anchors[bodyPart]);
        expect(beamRendered.originX).toBeDefined();
        expect(beamRendered.originY).toBeDefined();
        expect(beamRendered.originZ).toBeDefined();
    };
    // Default preview is both-arms + project. Software rendering is slow, so
    // the browser checks representative parts; the pure test covers all eight.
    record("project", "both-arms", state);
    for (const bodyPart of ["right-arm", "torso", "left-leg", "left-arm"] as const) {
        await control("Body part").selectOption(bodyPart);
        state = await waitComplete(page, previewId, sequence);
        sequence = state.sequence;
        record("project", bodyPart, state);
    }
    await control("Motion").selectOption("extend");
    state = await waitComplete(page, previewId, sequence);
    sequence = state.sequence;
    record("extend", "left-arm", state);

    const signature = (value: PreviewState) => JSON.stringify({
        pose: value.pose, bones: value.animatedBones,
        hands: value.poseMetrics?.hands, feet: value.poseMetrics?.feet,
        head: value.poseMetrics?.head, torso: value.poseMetrics?.torso,
    });
    const leftProject = results.project["left-arm"]!;
    const leftExtend = results.extend["left-arm"]!;
    expect(leftProject.pose).toBe("aim");
    expect(leftExtend.pose).toBe("aim");
    expect(signature(leftProject)).not.toBe(signature(leftExtend));
    for (const bodyPart of ["both-arms", "right-arm", "torso", "left-leg", "left-arm"] as const) {
        const bones = results.project[bodyPart]!.animatedBones;
        if (bodyPart === "left-arm") {
            expect(bones).toContain("upperArm.L");
            expect(bones).not.toContain("upperArm.R");
        } else if (bodyPart === "right-arm") {
            expect(bones).toContain("upperArm.R");
            expect(bones).not.toContain("upperArm.L");
        } else if (bodyPart === "both-arms") {
            expect(bones).toEqual(expect.arrayContaining(["upperArm.L", "upperArm.R", "lowerArm.L", "lowerArm.R"]));
        } else if (bodyPart === "left-leg") {
            expect(bones).toEqual(expect.arrayContaining(["upperLeg.L", "lowerLeg.L"]));
            expect(bones).not.toContain("upperArm.L");
            expect(bones).not.toContain("upperArm.R");
        } else {
            expect(bones).toEqual(expect.arrayContaining(["chest", "spine"]));
            expect(bones).not.toContain("upperArm.L");
            expect(bones).not.toContain("upperArm.R");
            expect(bones).not.toContain("upperLeg.L");
        }
    }
    // Arm origins differ left/right; leg origin sits below torso origin.
    const leftOrigin = results.project["left-arm"]!.renderedProfiles.find(profile => profile.type === "beam")!;
    const rightOrigin = results.project["right-arm"]!.renderedProfiles.find(profile => profile.type === "beam")!;
    const armDistance = Math.hypot(leftOrigin.originX! - rightOrigin.originX!, leftOrigin.originZ! - rightOrigin.originZ!);
    expect(armDistance).toBeGreaterThan(0.1);
    const legOrigin = results.project["left-leg"]!.renderedProfiles.find(profile => profile.type === "beam")!;
    const torsoOrigin = results.project.torso!.renderedProfiles.find(profile => profile.type === "beam")!;
    expect(legOrigin.originY!).toBeLessThan(torsoOrigin.originY!);
    expect(blocked).toEqual([]);
});

test("profile Duration drives End timing and a 2000 ms profile previews for its full lifetime", async ({ page }) => {
    // Repeated 2–2.5 s previews are slow under headless software rendering.
    test.setTimeout(9 * 60_000);
    const blocked = await openPowersPage(page);
    const library = page.locator('section[aria-labelledby="visual-library-title"]');
    await library.getByRole("button", { name: "+ Create visual profile" }).click();
    const profilePreviewId = "profile-preview";
    await waitReady(page, profilePreviewId);
    const initial = await readState(page, profilePreviewId);
    const durationInput = library.getByLabel("Duration (ms)");
    const endInput = library.getByLabel("End timing (ms)");
    await library.getByLabel("Name").fill("Long Chain Regression");
    await library.getByLabel("Visual type").selectOption("chains");
    await durationInput.fill("2000");
    await expect(durationInput).toHaveValue("2000");
    await expect(endInput).toHaveValue("2000");
    const state = await waitComplete(page, profilePreviewId, initial!.sequence);
    expect(state.profiles[0].durationMs).toBe(2000);
    expect(state.profiles[0].effectiveStartMs).toBe(0);
    const rendered = state.renderedProfiles.find(profile => profile.type === "chains")!;
    expect(rendered.animationStartFrame).toBe(0);
    expect(rendered.animationEndFrame).toBe(getPreviewEffectFrameCount(2000));
    expect(rendered.lifetimeMs).toBeCloseTo(2000, 1);
    expect(rendered.staggerCompleteAtMs!).toBeLessThan(rendered.disposedAtMs!);
    expect(rendered.disposedAtMs!).toBeGreaterThanOrEqual(rendered.startedAtMs + 1975);

    // Saving keeps the synced timing; assigning the profile to a chain attack
    // makes the long chain arrive and dispose on its configured timeline.
    await library.getByRole("button", { name: "Save profile" }).click();
    await expect(library.getByRole("button", { name: /Long Chain Regression/ })).toBeVisible();
    await selectPower(page, "Energy ⚡");
    const previewId = "action-preview-3-0";
    await waitReady(page, previewId);
    let actionState = await waitComplete(page, previewId);
    const article = actionArticle(page, previewId);
    await article.getByLabel("Behavior preset").selectOption("chain-attack");
    actionState = await waitComplete(page, previewId, actionState.sequence);
    const beforeAssign = actionState.sequence;
    const assignCheckbox = article.locator('input[type="checkbox"][aria-label^="Assign Long Chain Regression (chains)"]');
    await expect(assignCheckbox).toBeVisible();
    await assignCheckbox.check();
    const configured = await waitComplete(page, previewId, beforeAssign);
    expect(configured.profiles).toHaveLength(1);
    expect(configured.profiles[0].type).toBe("chains");
    expect(configured.profiles[0].durationMs).toBe(2000);
    expect(configured.profiles[0].effectiveStartMs).toBe(400);
    expect(configured.profiles[0].arrivalMs).toBe(2400);
    expect(configured.reactionEvents[0].atMs).toBe(2400);
    const configuredChains = configured.renderedProfiles.find(profile => profile.type === "chains")!;
    expect(configuredChains.scheduledAtMs).toBe(400);
    expect(configuredChains.animationStartFrame).toBe(0);
    expect(configuredChains.animationEndFrame).toBe(60);
    expect(configuredChains.lifetimeMs).toBeCloseTo(2000, 1);
    expect(configuredChains.staggerCompleteAtMs!).toBeLessThan(configuredChains.disposedAtMs!);
    expect(configuredChains.disposedAtMs!).toBeGreaterThanOrEqual(configuredChains.startedAtMs + 1975);
    expectRestoredBaseline(configured);
    expect(blocked).toEqual([]);
});

test("effect timing, long profiles, stage margins, and duration editor stay consistent", () => {
    // Effect keyframes are relative to the effect start: no scheduled offset is
    // built into the frames, and disposal covers the full visible lifetime.
    const beam = resolvePreviewEffectTiming({ type: "beam", cue: "travel", durationMs: 700, meshCount: 2 });
    expect(beam.animationStartFrame).toBe(0);
    expect(beam.durationFrames).toBe(21);
    expect(beam.lifetimeMs).toBeCloseTo(700, 3);
    beam.meshes.forEach(mesh => {
        expect(mesh.startFrame).toBe(0);
        expect(mesh.endFrame).toBe(beam.durationFrames);
        expect(mesh.visibilityKeys[0]).toEqual({ frame: 0, value: 0 });
        expect(mesh.visibilityKeys[mesh.visibilityKeys.length - 1]).toEqual({ frame: beam.durationFrames, value: 0 });
        const peak = mesh.visibilityKeys.filter(key => key.value === 1);
        expect(peak.length).toBeGreaterThan(0);
        expect(peak[peak.length - 1].frame).toBeLessThan(beam.durationFrames);
        expect(Math.max(...mesh.scaleKeys.map(key => key.frame))).toBe(beam.durationFrames);
        expect(Math.max(...mesh.visibilityKeys.map(key => key.frame))).toBe(beam.durationFrames);
    });
    // The same duration gives the same relative frames at any sequence offset.
    expect(resolvePreviewEffectTiming({ type: "beam", cue: "travel", durationMs: 700, meshCount: 2 })).toEqual(beam);

    // Chain links stagger and finish revealing before fade-out and disposal.
    const chains = resolvePreviewEffectTiming({ type: "chains", cue: "travel", durationMs: 600, meshCount: 5 });
    expect(chains.lifetimeMs).toBeCloseTo(getPreviewEffectLifetimeMs(600), 3);
    expect(chains.lifetimeMs).toBeGreaterThanOrEqual(600);
    chains.meshes.forEach((mesh, index) => {
        expect(mesh.startFrame).toBeGreaterThanOrEqual(0);
        if (index > 0) expect(mesh.startFrame).toBeGreaterThan(chains.meshes[index - 1].startFrame);
        expect(mesh.fadeInEndFrame).toBeLessThanOrEqual(mesh.fadeOutStartFrame);
        expect(mesh.fadeInEndFrame).toBeLessThan(chains.durationFrames);
        expect(mesh.endFrame).toBe(chains.durationFrames);
        expect(mesh.visibilityKeys.find(key => key.frame === mesh.fadeInEndFrame)?.value).toBe(1);
        expect(mesh.visibilityKeys[mesh.visibilityKeys.length - 1]).toEqual({ frame: chains.durationFrames, value: 0 });
    });
    expect(Math.max(...chains.meshes.map(mesh => mesh.fadeInEndFrame))).toBeLessThan(chains.durationFrames);

    // Non-integer frame durations still keep disposal after the configured time.
    expect(getPreviewEffectLifetimeMs(520)).toBeGreaterThanOrEqual(520);
    expect(getPreviewEffectFrameCount(80)).toBe(3);

    // Long-duration profiles preserve the full configured lifetime.
    const longChainProfile = normalizePreviewProfile({
        id: "long-chain-regression", name: "Long Chain", type: "chains", primaryColor: "#b58cff", secondaryColor: "#f0d9ff",
        intensity: 60, durationMs: 2000, origin: { anchor: "left-hand" }, destination: { anchor: "impact" },
    });
    expect(longChainProfile.durationMs).toBe(2000);
    expect(getPreviewProfileDurationMs(longChainProfile)).toBe(2000);
    const longChainTiming = resolvePreviewEffectTiming({ type: "chains", cue: "travel", durationMs: 2000, meshCount: 6 });
    expect(longChainTiming.durationFrames).toBe(60);
    expect(longChainTiming.lifetimeMs).toBeCloseTo(2000, 3);
    expect(Math.max(...longChainTiming.meshes.map(mesh => mesh.fadeInEndFrame))).toBeLessThan(longChainTiming.durationFrames);

    // Grab/throw endpoint and landing recoil stay inside the ground for
    // different start positions and target sizes.
    const defaultSafe = getPreviewStageSafeExtents();
    expect(PREVIEW_GROUND_HALF_WIDTH).toBe(4.5);
    const actor = { x: -2, z: 0 };
    for (const target of [{ x: 2, z: 0 }, { x: 1.2, z: 0.8 }, { x: 2.6, z: 0 }]) {
        const movement = resolvePreviewMovement("grab-throw", actor, target);
        if (!movement) continue;
        expect(Math.abs(movement.to.x)).toBeLessThanOrEqual(defaultSafe.halfWidth + 1e-6);
        expect(Math.abs(movement.to.z)).toBeLessThanOrEqual(defaultSafe.halfDepth + 1e-6);
        const landing = getPreviewStageLandingExtent(movement.to);
        expect(landing.x).toBeLessThanOrEqual(PREVIEW_GROUND_HALF_WIDTH - PREVIEW_STAGE_CLEARANCE + 1e-6);
        expect(landing.z).toBeLessThanOrEqual(2.5 - PREVIEW_STAGE_CLEARANCE + 1e-6);
    }
    const largeTarget = resolvePreviewMovement("grab-throw", actor, { x: 2, z: 0 }, { fighterRadius: 1.1 });
    expect(largeTarget).not.toBeNull();
    const largeSafe = getPreviewStageSafeExtents({ fighterRadius: 1.1 });
    expect(largeSafe.halfWidth).toBeLessThan(defaultSafe.halfWidth);
    expect(largeTarget!.to.x).toBeLessThanOrEqual(largeSafe.halfWidth + 1e-6);
    expect(getPreviewStageLandingExtent(largeTarget!.to, { fighterRadius: 1.1 }).x)
        .toBeLessThanOrEqual(PREVIEW_GROUND_HALF_WIDTH - PREVIEW_STAGE_CLEARANCE + 1e-6);
    // A target already too close to the edge yields no throw rather than leaving the stage.
    expect(resolvePreviewMovement("grab-throw", actor, { x: 3.3, z: 0 })).toBeNull();

    // Duration is the single editor source of truth and drives End timing.
    const base = normalizePreviewProfile({
        id: "sync", name: "Sync", type: "impact", primaryColor: "#69c9ff", secondaryColor: "#ffffff",
        intensity: 60, durationMs: 700, timing: { startMs: 0, endMs: 700 },
    });
    const longer = withPreviewProfileDuration(base, 2000);
    expect(longer.durationMs).toBe(2000);
    expect(longer.timing).toEqual({ startMs: 0, endMs: 2000 });
    expect(getPreviewProfileDurationMs(longer)).toBe(2000);
    const endEdited = withPreviewProfileEndMs(longer, 1500);
    expect(endEdited.durationMs).toBe(1500);
    expect(endEdited.timing).toEqual({ startMs: 0, endMs: 1500 });
    const startShifted = withPreviewProfileStartMs(endEdited, 300);
    expect(startShifted.timing).toEqual({ startMs: 300, endMs: 1800 });
    expect(getPreviewProfileDurationMs(startShifted)).toBe(1500);
    // Legacy saved profiles keep their existing effective duration.
    const legacy = { ...base, durationMs: 700, timing: { startMs: 0, endMs: 400 } };
    expect(getPreviewProfileDurationMs(legacy)).toBe(400);
});
