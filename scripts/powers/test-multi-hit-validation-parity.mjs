#!/usr/bin/env node
/**
 * Focused D1 multi-hit validation parity tests for Hall.
 * Pure validator checks always run. With --uri and --base-url it also verifies
 * the admin PATCH route against a temporary edit of Power 44 and restores the
 * exact original power document in a finally block.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import {
  canonicalActionJson,
  deriveParentPowerDamage,
  resolveActionEffectiveDamage,
  validateMultiHitConfig,
  validatePowerActionsPatch,
  validateStrictAction,
} from "../../src/lib/power-action-validation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = new Map(process.argv.slice(2).map(arg => {
  const [key, ...rest] = arg.replace(/^--/, "").split("=");
  return [key, rest.join("=") || "true"];
}));
const uri = args.get("uri") ?? "";
const baseUrl = args.get("base-url") ?? "http://127.0.0.1:3000";
const reportPath = args.get("report") ?? null;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function stripMongoId(doc) {
  const { _id: _ignored, ...rest } = doc;
  return rest;
}
function parseEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs.readFileSync(file, "utf8").split(/\r?\n/)
      .filter(line => line && !line.trim().startsWith("#") && line.includes("="))
      .map(line => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1).trim().replace(/^"|"$/g, "")];
      }),
  );
}
function isLocalHost(value) {
  try {
    const host = new URL(value).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

const results = [];
function record(name, passed, details = {}) {
  results.push({ name, passed: Boolean(passed), ...details });
  if (!passed) throw new Error(`Test failed: ${name} ${JSON.stringify(details)}`);
}
function actionWithMultiHit(perHit, extra = {}) {
  return {
    id: "qa-multi-hit-parity",
    name: "QA Multi-Hit Parity",
    description: "Focused validation parity action.",
    combatRole: "Offensive",
    activationType: "Action",
    range: "Melee",
    targetType: "Single Target",
    isDefault: false,
    execution: {
      behaviorId: "multi-hit",
      mechanic: "strength",
      motion: "strike",
      bodyPart: "both-arms",
      durationMs: 420,
      recoveryMs: 400,
      maxTargets: 1,
      multiHit: { hitCount: perHit.length, hitIntervalMs: 100, damagePerHit: perHit },
    },
    ...extra,
  };
}

async function runPureTests() {
  // H3D derivation: clamp(round(38 + normalizedScore*0.25 + safeTier*4), 30, 100)
  record("derive: score 18000 tier 1 -> 47 (D1 Power 44)", deriveParentPowerDamage({ score: 18000, tier: 1 }) === 47);
  record("derive: score 45000 tier 3 -> 61 (D1 Powers 47/99)", deriveParentPowerDamage({ score: 45000, tier: 3 }) === 61);
  record("derive: score 30000 tier 2 -> 54 (D1 Power 88)", deriveParentPowerDamage({ score: 30000, tier: 2 }) === 54);
  record("derive: missing score/tier -> neutral 55", deriveParentPowerDamage({}) === 55, { value: deriveParentPowerDamage({}) });
  record("derive: zero score uses neutral, high tier clamps", deriveParentPowerDamage({ score: 0, tier: 20 }) === 91);
  record("derive: high score clamps at 100", deriveParentPowerDamage({ score: 999999, tier: 10 }) === 100);
  record("derive: score 18000 tier 1 override -> explicit 60", resolveActionEffectiveDamage({ score: 18000, tier: 1 }, { balance: { damage: 60 } }).totalDamage === 60);
  record("effective damage falls back to parent when no override", resolveActionEffectiveDamage({ score: 18000, tier: 1 }, {}).totalDamage === 47);

  const power44 = { id: 44, score: 18000, tier: 1 };
  const power47 = { id: 47, score: 45000, tier: 3 };
  const power88 = { id: 88, score: 30000, tier: 2 };
  const d1 = [
    { power: power44, perHit: [16, 16, 15], total: 47 },
    { power: power47, perHit: [21, 20, 20], total: 61 },
    { power: power88, perHit: [14, 14, 13, 13], total: 54 },
    { power: power47, perHit: [21, 20, 20], total: 61 },
  ];
  for (const [index, entry] of d1.entries()) {
    const action = actionWithMultiHit(entry.perHit);
    record(`D1 approved action ${index + 1}: inherited total accepted`, validateStrictAction(action, { power: entry.power }) === null, { error: validateStrictAction(action, { power: entry.power }) });
  }

  const inheritedMismatch = validateStrictAction(actionWithMultiHit([10, 10, 10]), { power: power44 });
  record("inherited mismatch rejected with effective total", Boolean(inheritedMismatch && inheritedMismatch.includes("30") && inheritedMismatch.includes("47") && inheritedMismatch.includes("parent power derivation")), { error: inheritedMismatch });
  const overrideMismatch = validateStrictAction(actionWithMultiHit([10, 10, 10], { balance: { damage: 47 } }), { power: power44 });
  record("explicit override mismatch rejected", Boolean(overrideMismatch && overrideMismatch.includes("30") && overrideMismatch.includes("47") && overrideMismatch.includes("balance.damage")), { error: overrideMismatch });
  record("explicit override match accepted", validateStrictAction(actionWithMultiHit([20, 20, 20], { balance: { damage: 60 } }), { power: power44 }) === null);
  record("explicit override replaces inherited total", validateStrictAction(actionWithMultiHit([16, 16, 15], { balance: { damage: 60 } }), { power: power44 }) !== null);
  record("standalone explicit override mismatch rejected without parent", validateStrictAction(actionWithMultiHit([10, 10, 10], { balance: { damage: 47 } })) !== null);

  record("missing damagePerHit rejected", validateMultiHitConfig({ hitCount: 3, hitIntervalMs: 100 }) !== null);
  record("empty damagePerHit rejected", validateMultiHitConfig({ hitCount: 3, hitIntervalMs: 100, damagePerHit: [] }) !== null);
  record("non-integer damagePerHit rejected", validateMultiHitConfig({ hitCount: 2, hitIntervalMs: 100, damagePerHit: [21.5, 20] }) !== null);
  record("negative total rejected", validateMultiHitConfig({ hitCount: 2, hitIntervalMs: 100, damagePerHit: [10, 10] }, 0) !== null);
  record("NaN total rejected", validateMultiHitConfig({ hitCount: 2, hitIntervalMs: 100, damagePerHit: [10, 10] }, Number.NaN) !== null);
  record("missing balance damage falls back to parent for strict validation", validateStrictAction(actionWithMultiHit([16, 16, 15], { balance: { energyCost: 12 } }), { power: power44 }) === null);

  const fakePower = { id: 999, score: 18000, tier: 1, actions: [] };
  const patchBadInherited = validatePowerActionsPatch([actionWithMultiHit([10, 10, 10])], [], { power: fakePower });
  record("patch validation rejects inherited mismatch", patchBadInherited.ok === false && /parent power derivation/.test(patchBadInherited.error), { result: patchBadInherited });
  const patchGoodOverride = validatePowerActionsPatch([actionWithMultiHit([20, 20, 20], { balance: { damage: 60 } })], [], { power: fakePower });
  record("patch validation accepts matching override", patchGoodOverride.ok === true);

  // Legacy compatibility: untouched legacy action with no multiHit remains valid Tier 1.
  const legacyRapidStrikes = {
    name: "Rapid Strikes",
    description: "Deliver a flurry of hundreds of punches in the span of a single second.",
    activationType: "Instant",
    range: "Melee",
    targetType: "Single Target",
    combatRole: "Offensive",
    execution: { mechanic: "strength", behaviorId: "multi-hit", motion: "strike", bodyPart: "both-arms" },
  };
  const legacyPatch = validatePowerActionsPatch([clone(legacyRapidStrikes)], [legacyRapidStrikes], { power: { id: 8, score: 65000, tier: 4 } });
  record("legacy Rapid Strikes untouched remains accepted", legacyPatch.ok === true, { result: legacyPatch });
}

async function runApiTests() {
  if (!isLocalHost(uri)) throw new Error("API parity tests require a local MongoDB URI.");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(baseUrl)) throw new Error("API parity tests require a local Hall URL.");
  const env = { ...parseEnvFile(path.join(ROOT, ".env")), ...parseEnvFile(path.join(ROOT, ".env.local")) };
  const adminPassword = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD;
  if (!adminPassword) throw new Error("ADMIN_PASSWORD is required for API parity tests.");
  const client = new MongoClient(uri, { maxPoolSize: 5 });
  await client.connect();
  let original = null;
  try {
    const powers = client.db("test").collection("powers");
    original = await powers.findOne({ id: 44 });
    if (!original) throw new Error("Power 44 is missing from the local test database.");
    const originalHash = canonicalActionJson(stripMongoId(original));
    const storedActions = clone(original.actions);
    const actionIndex = storedActions.findIndex(action => action.id === "p44-feral-flurry");
    if (actionIndex < 0) throw new Error("Power 44 action p44-feral-flurry is missing.");
    const originalAction = clone(storedActions[actionIndex]);

    const form = new FormData();
    form.set("password", adminPassword);
    const login = await fetch(`${baseUrl}/api/admin/login`, { method: "POST", body: form, redirect: "manual" });
    const setCookies = typeof login.headers.getSetCookie === "function"
      ? login.headers.getSetCookie()
      : [login.headers.get("set-cookie") ?? ""];
    const cookie = setCookies.map(value => value.split(";")[0]).filter(Boolean).join("; ");
    record("api: admin login succeeds", login.status === 303 && cookie.length > 0, { status: login.status });
    const patch = async (powerId, actions) => {
      const response = await fetch(`${baseUrl}/api/admin/power-actions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ powerId, actions }),
      });
      let body = null;
      try { body = await response.json(); } catch { /* keep null */ }
      return { status: response.status, body };
    };
    const readPower = async id => powers.findOne({ id });

    // Inherited mismatch must be rejected before any write.
    const badInheritedActions = clone(storedActions);
    badInheritedActions[actionIndex].execution.multiHit.damagePerHit = [10, 10, 10];
    delete badInheritedActions[actionIndex].balance;
    const badInherited = await patch(44, badInheritedActions);
    record("api: inherited mismatch rejected", badInherited.status === 400 && /parent power derivation/.test(badInherited.body?.error ?? ""), { status: badInherited.status, error: badInherited.body?.error });
    record("api: rejected inherited mismatch made no write", canonicalActionJson(stripMongoId(await readPower(44))) === originalHash);

    // Explicit override mismatch must be rejected.
    const badOverrideActions = clone(storedActions);
    badOverrideActions[actionIndex].balance = { ...(badOverrideActions[actionIndex].balance ?? {}), damage: 47 };
    badOverrideActions[actionIndex].execution.multiHit.damagePerHit = [10, 10, 10];
    const badOverride = await patch(44, badOverrideActions);
    record("api: explicit override mismatch rejected", badOverride.status === 400 && /balance\.damage/.test(badOverride.body?.error ?? ""), { status: badOverride.status, error: badOverride.body?.error });
    record("api: rejected override mismatch made no write", canonicalActionJson(stripMongoId(await readPower(44))) === originalHash);

    // Valid explicit override with matching total is accepted.
    const goodOverrideActions = clone(storedActions);
    goodOverrideActions[actionIndex] = { ...clone(originalAction), balance: { ...(originalAction.balance ?? {}), damage: 60 } };
    goodOverrideActions[actionIndex].execution.multiHit.damagePerHit = [20, 20, 20];
    const goodOverride = await patch(44, goodOverrideActions);
    const afterOverride = await readPower(44);
    record("api: explicit override match accepted and persisted", goodOverride.status === 200 && canonicalActionJson(afterOverride.actions[actionIndex]) === canonicalActionJson(goodOverrideActions[actionIndex]), { status: goodOverride.status, error: goodOverride.body?.error });
    await powers.replaceOne({ _id: original._id }, original);

    // Valid inherited configuration unchanged is accepted.
    const unchanged = await patch(44, clone(storedActions));
    record("api: approved inherited D1 config unchanged accepted", unchanged.status === 200, { status: unchanged.status, error: unchanged.body?.error });

    // Legacy power 8 untouched save accepted byte-identically.
    const legacyPower = await readPower(8);
    const legacyActions = clone(legacyPower.actions);
    const legacyResponse = await patch(8, legacyActions);
    const legacyAfter = await readPower(8);
    record("api: legacy Power 8 unchanged save accepted and preserved", legacyResponse.status === 200 && canonicalActionJson(legacyAfter.actions) === canonicalActionJson(legacyActions), { status: legacyResponse.status, error: legacyResponse.body?.error });

    // Valid explicit override rejected when sum still matches inherited but not override.
    const oldTotalActions = clone(storedActions);
    oldTotalActions[actionIndex] = { ...clone(originalAction), balance: { ...(originalAction.balance ?? {}), damage: 60 } };
    const oldTotal = await patch(44, oldTotalActions);
    record("api: override total mismatch against old per-hit sum rejected", oldTotal.status === 400 && /60/.test(oldTotal.body?.error ?? ""), { status: oldTotal.status, error: oldTotal.body?.error });
  } finally {
    if (original) {
      await client.db("test").collection("powers").replaceOne({ _id: original._id }, original);
      const restored = await client.db("test").collection("powers").findOne({ _id: original._id });
      record("api: Power 44 restored exactly after tests", canonicalActionJson(stripMongoId(restored)) === canonicalActionJson(stripMongoId(original)));
    }
    await client.close();
  }
}

try {
  await runPureTests();
  if (uri) await runApiTests();
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: uri ? baseUrl : null,
    total: results.length,
    passed: results.filter(result => result.passed).length,
    failed: results.filter(result => !result.passed).length,
    success: results.every(result => result.passed),
    results,
  };
  if (reportPath) {
    const outputPath = path.resolve(process.cwd(), reportPath);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
