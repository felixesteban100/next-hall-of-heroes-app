#!/usr/bin/env node
/**
 * Local acceptance tests for the Hall admin power-actions PATCH route and the
 * shared two-tier action validator. Uses a temporary test power action and
 * restores the original power document exactly in a finally block.
 *
 * Usage:
 *   node scripts/powers/test-power-actions-api.mjs \
 *     --uri=mongodb://127.0.0.1:27019 --base-url=http://127.0.0.1:3000 \
 *     --report=<path>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import {
  canonicalActionJson,
  validateStrictAction,
  validatePowerActionsPatch,
} from "../../src/lib/power-action-validation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PILOT_POWER_IDS = [5, 15, 18, 28, 50, 71, 92];

const args = new Map(process.argv.slice(2).map(arg => {
  const [key, ...rest] = arg.replace(/^--/, "").split("=");
  return [key, rest.join("=") || "true"];
}));
const uri = args.get("uri") ?? "";
const baseUrl = args.get("base-url") ?? "http://127.0.0.1:3000";
const reportPath = args.get("report") ?? null;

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

function stripMongoId(doc) {
  const { _id: _ignored, ...rest } = doc;
  return rest;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function run() {
  if (!isLocalHost(uri)) throw new Error("This test only runs against a local MongoDB URI.");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(baseUrl)) throw new Error("This test only runs against a local Hall URL.");
  const env = { ...parseEnvFile(path.join(ROOT, ".env")), ...parseEnvFile(path.join(ROOT, ".env.local")) };
  const adminPassword = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD;
  if (!adminPassword) throw new Error("ADMIN_PASSWORD is required in the Hall environment or process env.");

  const results = [];
  const record = (name, passed, details = {}) => {
    results.push({ name, passed: Boolean(passed), ...details });
    if (!passed) throw new Error(`Test failed: ${name} ${JSON.stringify(details)}`);
  };

  // Pure shared-validator acceptance checks (no DB writes).
  const legacyAction = { name: "Legacy action", description: "Legacy description", unknownLegacyField: { keep: true } };
  const unchanged = validatePowerActionsPatch([legacyAction], [legacyAction]);
  record("shared: unchanged legacy action with unknown field accepted", unchanged.ok === true, { result: unchanged });
  const appendedValid = {
    id: "api-validator-valid-action",
    name: "API Valid Action",
    description: "Valid action for validator acceptance test.",
    combatRole: "Offensive",
    activationType: "Action",
    range: "Ranged",
    targetType: "Single Target",
    execution: { behaviorId: "projectile", mechanic: "energy-projection", motion: "project", bodyPart: "right-arm", durationMs: 400, recoveryMs: 300, maxTargets: 1 },
    statusEffects: [{ type: "stun", duration: 2, value: 1 }],
    balance: { damage: 55, energyCost: 12, cooldownSeconds: 5 },
  };
  record("shared: valid appended action with balance accepted", validatePowerActionsPatch([legacyAction, appendedValid], [legacyAction]).ok === true);
  record("shared: invalid balance damage rejected", validateActionBalanceSafe({ damage: 29 }) === false && validateActionBalanceSafe({ damage: 101 }) === false);
  record("shared: invalid balance energyCost rejected", validateActionBalanceSafe({ energyCost: -1 }) === false && validateActionBalanceSafe({ energyCost: 101 }) === false);
  record("shared: invalid balance cooldown rejected", validateActionBalanceSafe({ cooldownSeconds: 2.9 }) === false && validateActionBalanceSafe({ cooldownSeconds: 15.1 }) === false);
  record("shared: unknown balance key rejected", validateActionBalanceSafe({ damage: 55, extra: 1 }) === false);
  record("shared: non-object balance rejected", validateActionBalanceSafe(null) === false && validateActionBalanceSafe([]) === false);

  const client = new MongoClient(uri, { maxPoolSize: 5 });
  await client.connect();
  let original = null;
  let powerId = null;
  try {
    const db = client.db("test");
    const powers = db.collection("powers");
    let target = await powers.findOne({ id: 44 });
    if (!target || !Array.isArray(target.actions) || !target.actions.length) {
      const candidates = await powers.find({}).toArray();
      target = candidates.find(power => !PILOT_POWER_IDS.includes(power.id)
        && Array.isArray(power.actions) && power.actions.length >= 2 && power.actions.length <= 6);
      if (!target) target = candidates.find(power => !PILOT_POWER_IDS.includes(power.id) && Array.isArray(power.actions) && power.actions.length >= 1);
    }
    if (!target) throw new Error("No suitable non-pilot test power found.");
    powerId = target.id;
    original = await powers.findOne({ _id: target._id });
    const originalHash = canonicalActionJson(stripMongoId(original));
    const storedActions = clone(original.actions);
    record("api: non-pilot test power selected", original.actions.length > 0, { powerId, powerName: original.name, actionCount: original.actions.length });

    // Admin login.
    const form = new FormData();
    form.set("password", adminPassword);
    const login = await fetch(`${baseUrl}/api/admin/login`, { method: "POST", body: form, redirect: "manual" });
    const setCookies = typeof login.headers.getSetCookie === "function"
      ? login.headers.getSetCookie()
      : [login.headers.get("set-cookie") ?? ""];
    const cookie = setCookies.map(value => value.split(";")[0]).filter(Boolean).join("; ");
    record("api: admin login succeeds", login.status === 303 && cookie.length > 0, { status: login.status, hasSessionCookie: cookie.length > 0 });

    const patch = async (actions, useCookie = true) => {
      const response = await fetch(`${baseUrl}/api/admin/power-actions`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(useCookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({ powerId, actions }),
      });
      let body = null;
      try { body = await response.json(); } catch { /* keep null */ }
      return { status: response.status, body };
    };
    const readStoredActions = async () => (await powers.findOne({ _id: original._id })).actions;

    // 401 without auth.
    const unauthorized = await patch([...storedActions], false);
    record("api: unauthorized PATCH rejected", unauthorized.status === 401, { status: unauthorized.status, error: unauthorized.body?.error });

    // Unchanged legacy prefix accepted (Tier 1).
    const unchangedResponse = await patch(clone(storedActions));
    record("api: unchanged stored actions accepted", unchangedResponse.status === 200, { status: unchangedResponse.status, error: unchangedResponse.body?.error });
    record("api: unchanged save preserved actions byte-identically", canonicalActionJson(await readStoredActions()) === canonicalActionJson(storedActions));

    // Legacy unknown field retained after save.
    const withUnknown = clone(storedActions);
    withUnknown[0].legacyUnknownField = { keep: true, marker: "tier1" };
    await powers.updateOne({ _id: original._id }, { $set: { actions: withUnknown } });
    const unknownResponse = await patch(clone(withUnknown));
    const unknownStored = await readStoredActions();
    record("api: legacy unknown field accepted and retained after save", unknownResponse.status === 200
      && canonicalActionJson(unknownStored) === canonicalActionJson(withUnknown)
      && unknownStored[0].legacyUnknownField?.marker === "tier1", { status: unknownResponse.status, error: unknownResponse.body?.error });
    // Reset this temporary variant back to original before the remaining tests.
    await powers.replaceOne({ _id: original._id }, original);

    // Removed legacy action rejected.
    const removed = storedActions.slice(0, -1);
    const removedResponse = await patch(clone(removed));
    record("api: removed legacy action rejected", removedResponse.status === 400 && /Removing existing actions is not allowed/.test(removedResponse.body?.error ?? ""), { status: removedResponse.status, error: removedResponse.body?.error });
    record("api: rejected removal made no write", canonicalActionJson(await readStoredActions()) === canonicalActionJson(storedActions));

    // Reordered legacy actions rejected (requires two stored actions).
    if (storedActions.length >= 2) {
      const reordered = clone(storedActions);
      [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
      const reorderResponse = await patch(reordered);
      record("api: reordered legacy actions rejected", reorderResponse.status === 400 && /reordered|replaced with another existing action/.test(reorderResponse.body?.error ?? ""), { status: reorderResponse.status, error: reorderResponse.body?.error });
    } else {
      record("api: reordered legacy actions rejected", true, { skipped: "test power has one action" });
    }

    // Changed legacy action that fails strict validation rejected.
    const changedLegacy = clone(storedActions);
    delete changedLegacy[0].description;
    const changedResponse = await patch(changedLegacy);
    record("api: modified legacy action failing strict validation rejected", changedResponse.status === 400 && /strict validation/.test(changedResponse.body?.error ?? ""), { status: changedResponse.status, error: changedResponse.body?.error });

    // Append new valid action accepted with balance.
    const appended = [...clone(storedActions), clone(appendedValid)];
    const appendResponse = await patch(appended);
    const afterAppend = await readStoredActions();
    record("api: new valid action with balance accepted", appendResponse.status === 200, { status: appendResponse.status, error: appendResponse.body?.error });
    record("api: legacy prefix byte-identical and balance persisted after append", afterAppend.length === storedActions.length + 1
      && canonicalActionJson(afterAppend.slice(0, storedActions.length)) === canonicalActionJson(storedActions)
      && canonicalActionJson(afterAppend[afterAppend.length - 1].balance) === canonicalActionJson(appendedValid.balance));
    await powers.replaceOne({ _id: original._id }, original);

    // Invalid balance variants rejected without writes.
    const invalidBalances = [
      ["damage below 30", { damage: 29, energyCost: 12, cooldownSeconds: 5 }],
      ["damage above 100", { damage: 101, energyCost: 12, cooldownSeconds: 5 }],
      ["damage non-integer", { damage: 55.5 }],
      ["damage string", { damage: "55" }],
      ["energyCost below 0", { energyCost: -1 }],
      ["energyCost above 100", { energyCost: 101 }],
      ["energyCost non-integer", { energyCost: 12.5 }],
      ["cooldown below 3", { cooldownSeconds: 2.9 }],
      ["cooldown above 15", { cooldownSeconds: 15.1 }],
      ["unknown balance field", { damage: 55, extra: 1 }],
      ["balance null", null],
      ["balance array", []],
      ["balance string", "55/12/5"],
    ];
    for (const [label, balance] of invalidBalances) {
      const candidate = { ...clone(appendedValid), id: "api-validator-invalid-balance", name: "Invalid Balance Action", balance };
      const response = await patch([...clone(storedActions), candidate]);
      record(`api: invalid balance rejected (${label})`, response.status === 400 && /balance/i.test(response.body?.error ?? ""), { status: response.status, error: response.body?.error });
    }
    record("api: invalid balance attempts made no write", canonicalActionJson(await readStoredActions()) === canonicalActionJson(storedActions));

    // Unknown top-level field on a new action rejected.
    const unknownFieldAction = { ...clone(appendedValid), unknownField: "not allowed" };
    const unknownFieldResponse = await patch([...clone(storedActions), unknownFieldAction]);
    record("api: new action with unknown top-level field rejected", unknownFieldResponse.status === 400 && /unknown field/i.test(unknownFieldResponse.body?.error ?? ""), { status: unknownFieldResponse.status, error: unknownFieldResponse.body?.error });

    // Multiple defaults rejected.
    const defaultA = { ...clone(appendedValid), id: "api-default-a", name: "Default A", isDefault: true };
    const defaultB = { ...clone(appendedValid), id: "api-default-b", name: "Default B", isDefault: true };
    const multiDefaultResponse = await patch([...clone(storedActions), defaultA, defaultB]);
    record("api: multiple default techniques rejected", multiDefaultResponse.status === 400 && /more than one default/i.test(multiDefaultResponse.body?.error ?? ""), { status: multiDefaultResponse.status, error: multiDefaultResponse.body?.error });

    // More than 40 actions rejected.
    const manyActions = clone(storedActions);
    for (let index = manyActions.length; index < 41; index += 1) {
      manyActions.push({
        ...clone(appendedValid),
        id: `api-limit-${index}`,
        name: `Limit Action ${index}`,
      });
    }
    const limitResponse = await patch(manyActions);
    record("api: more than 40 actions rejected", limitResponse.status === 400 && /at most 40/i.test(limitResponse.body?.error ?? ""), { status: limitResponse.status, error: limitResponse.body?.error });

    // Explicit fully valid edit of a legacy action accepted (Tier 2).
    const incompleteIndex = storedActions.findIndex(action => validateStrictAction(action) !== null);
    if (incompleteIndex >= 0) {
      const edited = clone(storedActions);
      const replacement = {
        ...clone(appendedValid),
        id: undefined,
        name: storedActions[incompleteIndex].name,
        description: storedActions[incompleteIndex].description ?? "",
        isDefault: storedActions[incompleteIndex].isDefault,
      };
      delete replacement.id;
      edited[incompleteIndex] = replacement;
      const editResponse = await patch(edited);
      const afterEdit = await readStoredActions();
      record("api: explicit fully valid edit of incomplete legacy action accepted", editResponse.status === 200
        && canonicalActionJson(afterEdit[incompleteIndex]) === canonicalActionJson(replacement), { status: editResponse.status, error: editResponse.body?.error, editedIndex: incompleteIndex });
    } else {
      record("api: explicit fully valid edit of incomplete legacy action accepted", true, { skipped: "all stored actions pass strict validation" });
    }
    await powers.replaceOne({ _id: original._id }, original);
  } finally {
    if (original) {
      const powers = client.db("test").collection("powers");
      await powers.replaceOne({ _id: original._id }, original);
      const restored = await powers.findOne({ _id: original._id });
      const restoredHash = canonicalActionJson(stripMongoId(restored));
      const originalHash = canonicalActionJson(stripMongoId(original));
      record("api: test power restored exactly to pre-test document", restoredHash === originalHash, { powerId });
    }
    await client.close();
  }

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    uri,
    powerId,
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
}

function validateActionBalanceSafe(balance) {
  try {
    // eslint-disable-next-line no-new-func
    return validatePowerActionsPatch([{ id: "probe", name: "Probe", description: "", combatRole: "Offensive", range: "Melee", targetType: "Single Target", balance }], []).ok;
  } catch {
    return false;
  }
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
