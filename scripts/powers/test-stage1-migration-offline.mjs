#!/usr/bin/env node
/**
 * Offline self-test for Stage 1 R1-R6 migration infrastructure.
 * No database client is imported or created. No migration or Playwright runs.
 * Existing dry-run report checks prove report integrity, environment/source
 * binding and top-level/nested pre-image consistency only. They do not prove
 * that the live database still matches the reported pre-image. That needs an
 * authorized database comparison during a rehearsal.
 *
 * Run from the Hall repository root:
 *   node scripts/powers/test-stage1-migration-offline.mjs --catalog-dir="D:/felix-Programmer/projects/REACT JS and TypeScript/AI/heroes-3d-combat/test-results/p6-lore-catalog"
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertLocalMongoUri,
  assertStage1DatabaseName,
  isLocalMongoUri,
} from "./local-db-guard.mjs";
import {
  APPROVED_GRAB_BALANCE,
  GRAB_ACTION_ID,
  catalogActionMatchesExisting,
  fileDigest,
  validateDryRunReport,
  validateManifest,
} from "./stage1-migration-core.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BATCH_IDS = ["R1", "R2", "R3", "R4", "R5", "R6"];
const SOURCE_NAMES = [
  "implementation-batches.json",
  "implementation-manifest-stage1.json",
  "implementation-manifest-stage2.json",
  "proposed-power-catalog.json",
];
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = /^--([^=]+)=(.*)$/.exec(arg);
  if (!match) throw new Error(`Unknown argument: ${arg}`);
  return [match[1], match[2]];
}));
const catalogDir = args["catalog-dir"];
if (!catalogDir) throw new Error("Missing --catalog-dir=<H3D test-results/p6-lore-catalog>");
const catalogRoot = path.resolve(catalogDir);
const batchesRoot = path.join(catalogRoot, "batches");

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const clone = value => structuredClone(value);

function canonical(value) {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
    }
    return item;
  });
}
function assert(condition, message) {
  if (!condition) throw new Error(message || "Assertion failed");
}
function expectErrorIncludes(result, fragment, label) {
  assert(result.errors.length > 0, `${label}: expected rejection but validation passed`);
  assert(result.errors.some(message => message.includes(fragment)),
    `${label}: expected error including "${fragment}", got ${JSON.stringify(result.errors)}`);
}
function expectThrows(fn, label) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, `${label}: expected rejection`);
}

const catalog = readJson(path.join(catalogRoot, "proposed-power-catalog.json"));
const batches = readJson(path.join(catalogRoot, "implementation-batches.json"));
const stage2Manifest = readJson(path.join(catalogRoot, "implementation-manifest-stage2.json"));
const sourceFiles = {
  implementationBatches: path.join(catalogRoot, "implementation-batches.json"),
  stage1Manifest: path.join(catalogRoot, "implementation-manifest-stage1.json"),
  stage2Manifest: path.join(catalogRoot, "implementation-manifest-stage2.json"),
  proposedPowerCatalog: path.join(catalogRoot, "proposed-power-catalog.json"),
};
const manifests = Object.fromEntries(BATCH_IDS.map(id => [id, readJson(path.join(batchesRoot, `${id}.json`))]));
const approvedById = new Map(batches.remainingBatches.map(batch => [batch.id, batch]));

function validateMutated(batchId, mutate) {
  const copy = clone(manifests[batchId]);
  mutate(copy);
  return validateManifest(copy, catalog, batches, sourceFiles, stage2Manifest);
}

function readApprovedRunConfig() {
  const source = fs.readFileSync(path.join(HERE, "run-stage1-batch.mjs"), "utf8");
  const extract = name => {
    const match = new RegExp(`const ${name} = "([^"]+)";`).exec(source);
    assert(match, `run-stage1-batch.mjs: missing ${name}`);
    return match[1];
  };
  const uri = extract("URI");
  const database = extract("SOURCE_DB");
  const rehearsalDatabase = extract("REHEARSAL_DB");
  assertLocalMongoUri(uri);
  assertStage1DatabaseName(database);
  assertStage1DatabaseName(rehearsalDatabase);
  return { uri, database, rehearsalDatabase, host: new URL(uri).host };
}

function displayPath(file) {
  return path.resolve(file).split(path.sep).join("/");
}

// Offline only: use the report's nested pre-image hash as the stored-state stand-in.
// This checks report field consistency, not whether the live database matches.
function offlineDryRunArgsFor(batchId, dryReport, config = readApprovedRunConfig()) {
  return {
    dryReport,
    manifest: manifests[batchId],
    hashesBefore: { preImageHash: dryReport?.hashes?.preImageHash },
    manifestSha256: fileDigest(path.join(batchesRoot, `${batchId}.json`)),
    catalogSha256: fileDigest(sourceFiles.proposedPowerCatalog),
    batchesSha256: fileDigest(sourceFiles.implementationBatches),
    database: config.database,
    host: config.host,
  };
}

const SHA256_HEX = /^[a-f0-9]{64}$/;
function inspectExistingDryRunReport(batchId) {
  const reportPath = path.join(batchesRoot, batchId, "dry-run.json");
  assert(fs.existsSync(reportPath), `${batchId}: missing existing dry-run report ${reportPath}`);
  const dryReport = readJson(reportPath);
  const config = readApprovedRunConfig();
  const args = offlineDryRunArgsFor(batchId, dryReport, config);
  const validation = validateDryRunReport(args);
  const manifestErrors = validateManifest(manifests[batchId], catalog, batches, sourceFiles, stage2Manifest).errors;
  const sourceHashesOk = manifestErrors.length === 0
    && dryReport.manifest?.sha256 === args.manifestSha256
    && dryReport.catalog?.sha256 === args.catalogSha256
    && dryReport.batches?.sha256 === args.batchesSha256;
  const topPreImageHash = typeof dryReport.preImageHash === "string" ? dryReport.preImageHash : "";
  const nestedPreImageHash = typeof dryReport.hashes?.preImageHash === "string" ? dryReport.hashes.preImageHash : "";
  const topOk = SHA256_HEX.test(topPreImageHash) && topPreImageHash === nestedPreImageHash;
  const nestedOk = SHA256_HEX.test(nestedPreImageHash) && nestedPreImageHash === topPreImageHash;
  const bindings = [
    { name: "batchId", ok: dryReport.batchId === batchId && manifests[batchId].batchId === batchId },
    { name: "targetDatabase", ok: dryReport.environment?.database === config.database },
    { name: "targetHost", ok: dryReport.environment?.host === config.host },
    { name: "approvedSourceHashes", ok: sourceHashesOk },
    { name: "topLevelPreImageHashConsistent", ok: topOk },
    { name: "nestedHashesPreImageHashConsistent", ok: nestedOk },
    { name: "successfulDryRunStatus", ok: dryReport.success === true && dryReport.mode === "dry-run" },
  ];
  const errors = [...validation.errors, ...manifestErrors.map(message => `manifest: ${message}`)];
  return { batchId, reportPath, config, bindings, errors };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("R1-R6 orchestrator local URI and database names pass the local guard", () => {
  const config = readApprovedRunConfig();
  assert(config.database === "test", `expected SOURCE_DB test, got ${config.database}`);
  assert(config.rehearsalDatabase === "test_p6_rehearsal", `expected REHEARSAL_DB test_p6_rehearsal, got ${config.rehearsalDatabase}`);
  assertLocalMongoUri(config.uri);
  assertStage1DatabaseName(config.database);
  assertStage1DatabaseName(config.rehearsalDatabase);
});

test("Migration scripts use shared local guards before creating clients and do not read URI from env", () => {
  for (const file of ["migrate-lore-batch.mjs", "clone-local-db.mjs", "run-stage1-batch.mjs", "verify-stage1-final.mjs"]) {
    const source = fs.readFileSync(path.join(HERE, file), "utf8");
    assert(source.includes("local-db-guard.mjs"), `${file} does not import local-db-guard.mjs`);
    assert(!/process\.env|MONGODB_URI/.test(source), `${file} reads URI configuration from the environment`);
    const guardAt = source.indexOf("assertLocalMongoUri(");
    const clientAt = source.indexOf("new " + "Mongo" + "Client(");
    assert(guardAt >= 0 && clientAt > guardAt, `${file} must call assertLocalMongoUri before creating a client`);
    if (file !== "run-stage1-batch.mjs") {
      const databaseGuardAt = source.indexOf("assertStage1DatabaseName(");
      assert(databaseGuardAt >= 0 && clientAt > databaseGuardAt, `${file} must call assertStage1DatabaseName before creating a client`);
    }
  }
});

test("Local guard accepts loopback hostnames with mongodb://", () => {
  for (const uri of ["mongodb://[::1]:27019/test", "mongodb://localhost:27019/test", "mongodb://127.0.0.1:27019/test"]) {
    assert(isLocalMongoUri(uri), `local URI should pass: ${uri}`);
    assertLocalMongoUri(uri);
  }
  assertStage1DatabaseName("test");
  assertStage1DatabaseName("test_p6_rehearsal");
});

test("Local guard rejects remote and non-mongodb URIs", () => {
  const bad = [
    "mongodb://example.com:27019",
    "mongodb://user@127.0.0.1@example.com/test",
    "mongodb://127.0.0.1:27019,example.com:27017/test",
    "mongodb+srv://127.0.0.1/test",
    "http://127.0.0.1:27019",
    "mongodb://10.0.0.5:27019",
    "mongodb://127.0.0.2:27019",
    "mongodb://localhost.evil.com:27019",
    "mongodb://127.0.0.1.evil.com:27019",
    "mongodb://[::1]:27019@evil.com/test",
    "mongodb://127.0.0.1:27019@evil.com/test",
    "mongodb://127.0.0.1:27019,127.0.0.1:27020/test",
    "mongodb://127.0.0.1:27019/test,evil.com:27019",
    "MONGODB://127.0.0.1:27019/test",
    " mongodb://127.0.0.1:27019/test",
    "",
  ];
  for (const uri of bad) {
    assert(!isLocalMongoUri(uri), `should reject URI ${uri}`);
    expectThrows(() => assertLocalMongoUri(uri), `URI ${uri}`);
  }
});

test("Local guard rejects production and non-test database names", () => {
  for (const database of [
    "admin", "production", "heroes", "test_prod", "test_p6_", "", "TEST",
    `test${String.fromCharCode(10)}`, `test${String.fromCharCode(13)}`, "test/../production",
    "test_p6_rehearsal.other", "test_p6_a b",
  ]) {
    expectThrows(() => assertStage1DatabaseName(database), `database ${JSON.stringify(database)}`);
  }
});

for (const batchId of BATCH_IDS) {
  test(`Manifest ${batchId} matches approved catalog, batch definition, order, powers and counts`, () => {
    const manifest = manifests[batchId];
    const result = validateManifest(manifest, catalog, batches, sourceFiles, stage2Manifest);
    assert(result.errors.length === 0, `${batchId}: ${result.errors.join(" | ")}`);
    const approved = approvedById.get(batchId);
    assert(canonical(manifest.actions.map(action => action.actionId)) === canonical(approved.actionIds),
      `${batchId}: action ids or order differ from approved batch`);
    assert(new Set(manifest.actions.map(action => action.actionId)).size === manifest.actions.length,
      `${batchId}: duplicate action ids`);
    const approvedRows = new Map(approved.actions.map(row => [row.actionId, row]));
    for (const action of manifest.actions) {
      const row = approvedRows.get(action.actionId);
      assert(row && row.powerId === action.powerId,
        `${batchId}/${action.actionId}: parent power id differs from approved batch`);
      assert(manifest.powerLevels[String(action.powerId)],
        `${batchId}/${action.actionId}: missing parent power level data`);
    }
    assert(manifest.meta.counts.actionsInBatch === manifest.actions.length,
      `${batchId}: action count mismatch`);
  });
}

test("R1-R6 action IDs are unique, ordered, and total 99", () => {
  const approvedIds = batches.remainingBatches.flatMap(batch => batch.actionIds);
  const manifestIds = BATCH_IDS.flatMap(id => manifests[id].actions.map(action => action.actionId));
  assert(canonical(manifestIds) === canonical(approvedIds), "R1-R6 action ids/order differ from approved batches");
  assert(manifestIds.length === 99 && new Set(manifestIds).size === 99, `expected 99 unique actions, found ${new Set(manifestIds).size}`);
});

test("All six exclusion lists equal pilot + D1 + Stage 2 IDs", () => {
  const expectedForbidden = [...new Set([
    ...batches.pilot.actionIds,
    ...batches.deferredBatches.flatMap(batch => batch.actionIds),
    ...stage2Manifest.actions.map(entry => entry.action.id),
  ])].sort();
  assert(expectedForbidden.length === 217, `expected 217 forbidden ids, found ${expectedForbidden.length}`);
  for (const batchId of BATCH_IDS) {
    const manifest = manifests[batchId];
    assert(canonical([...manifest.forbiddenActionIds].sort()) === canonical(expectedForbidden),
      `${batchId}: exclusion list differs from approved pilot/D1/Stage 2 ids`);
    for (const action of manifest.actions) {
      assert(!expectedForbidden.includes(action.actionId),
        `${batchId}/${action.actionId}: batch contains a forbidden action`);
    }
  }
});

test("Approved Grab and Throw balance exception is accepted", () => {
  const power15 = catalog.powers.find(power => power.id === 15);
  const catalogGrab = power15?.actions?.find(action => action.id === GRAB_ACTION_ID);
  assert(catalogGrab, "catalog Grab and Throw action is missing");
  const existing = { ...catalogGrab, balance: { ...APPROVED_GRAB_BALANCE } };
  assert(catalogActionMatchesExisting(existing, catalogGrab) === true, "approved Grab balance override should match");
});

test("Wrong Grab and Throw balance exception is rejected", () => {
  const power15 = catalog.powers.find(power => power.id === 15);
  const catalogGrab = power15?.actions?.find(action => action.id === GRAB_ACTION_ID);
  assert(catalogGrab, "catalog Grab and Throw action is missing");
  const wrong = { ...catalogGrab, balance: { ...APPROVED_GRAB_BALANCE, damage: 99 } };
  assert(catalogActionMatchesExisting(wrong, catalogGrab) === false, "wrong Grab balance should not match");
});

test("Balance exception does not apply to a non-Grab action", () => {
  const action = catalog.powers.flatMap(power => power.actions ?? [])
    .find(item => item.id && item.id !== GRAB_ACTION_ID && !item.balance);
  assert(action, "no non-Grab catalog action without balance found");
  const withBalance = { ...action, balance: { ...APPROVED_GRAB_BALANCE } };
  assert(catalogActionMatchesExisting(withBalance, action) === false, "non-Grab balance override should not match");
});

test("Generated manifests match approved manifests ignoring timestamps", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stage1-offline-selftest-"));
  try {
    const tempCatalog = path.join(tempRoot, "catalog");
    const tempBatches = path.join(tempCatalog, "batches");
    fs.mkdirSync(tempBatches, { recursive: true });
    for (const name of SOURCE_NAMES) {
      fs.copyFileSync(path.join(catalogRoot, name), path.join(tempCatalog, name));
    }
    const generatorSource = path.join(batchesRoot, "build-stage1-batch-manifests.mjs");
    fs.copyFileSync(generatorSource, path.join(tempBatches, "build-stage1-batch-manifests.mjs"));
    const run = spawnSync(process.execPath, [path.join(tempBatches, "build-stage1-batch-manifests.mjs")], { encoding: "utf8" });
    assert(run.status === 0, `temp generator failed (${run.status}): ${run.stderr || run.stdout}`);
    for (const batchId of BATCH_IDS) {
      const generated = readJson(path.join(tempBatches, `${batchId}.json`));
      const approved = clone(manifests[batchId]);
      delete generated.meta.generatedAt;
      delete approved.meta.generatedAt;
      assert(canonical(generated) === canonical(approved), `${batchId}: generated manifest differs from approved manifest`);
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

const validDryReport = {
  success: true,
  mode: "dry-run",
  batchId: "R1",
  environment: { host: "127.0.0.1:27019", database: "test", localDatabase: true, productionTouched: false },
  manifest: { sha256: "manifest-sha" },
  catalog: { sha256: "catalog-sha" },
  batches: { sha256: "batches-sha" },
  preImageHash: "state-hash",
  hashes: { preImageHash: "state-hash" },
};
function dryArgs(overrides = {}) {
  return {
    dryReport: clone(validDryReport),
    manifest: manifests.R1,
    hashesBefore: { preImageHash: "state-hash" },
    manifestSha256: "manifest-sha",
    catalogSha256: "catalog-sha",
    batchesSha256: "batches-sha",
    database: "test",
    host: "127.0.0.1:27019",
    ...overrides,
  };
}

test("Dry-run report for the same batch, sources and state is accepted", () => {
  const result = validateDryRunReport(dryArgs());
  assert(result.errors.length === 0, `unexpected dry-run errors: ${result.errors.join(" | ")}`);
  assert(result.expectedPreImageHash === "state-hash", "unexpected expectedPreImageHash");
});

test("Missing dry-run report is rejected", () => {
  const result = validateDryRunReport(dryArgs({ dryReport: null }));
  expectErrorIncludes(result, "--dry-run-report", "missing dry-run report");
});

test("Mismatched dry-run batch, source hashes, mode and failed report are rejected", () => {
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, batchId: "R2" } })),
    "differs from manifest batch", "batch mismatch");
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, mode: "apply" } })),
    "mode is apply, expected dry-run", "dry-run mode mismatch");
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, success: false } })),
    "not a successful dry-run", "failed dry-run report");
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, manifest: { sha256: "other" } } })),
    "Manifest changed since dry-run", "manifest hash mismatch");
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, catalog: { sha256: "other" } } })),
    "Catalog changed since dry-run", "catalog hash mismatch");
  expectErrorIncludes(validateDryRunReport(dryArgs({ dryReport: { ...validDryReport, batches: { sha256: "other" } } })),
    "Approved batches file changed since dry-run", "batches hash mismatch");
});

test("Dry-run report for a different target database or host is rejected", () => {
  expectErrorIncludes(validateDryRunReport(dryArgs({
    dryReport: { ...validDryReport, environment: { ...validDryReport.environment, database: "test_p6_rehearsal" } },
  })), "differs from target database", "dry-run database mismatch");
  expectErrorIncludes(validateDryRunReport(dryArgs({
    dryReport: { ...validDryReport, environment: { ...validDryReport.environment, host: "127.0.0.1:27018" } },
  })), "differs from target host", "dry-run host mismatch");
});

test("Dry-run report with inconsistent pre-image hashes is rejected", () => {
  const result = validateDryRunReport(dryArgs({
    dryReport: { ...validDryReport, hashes: { preImageHash: "other-state-hash" } },
  }));
  expectErrorIncludes(result, "preImageHash does not match hashes.preImageHash", "inconsistent pre-image hashes");
});

test("Stale dry-run pre-image hash is rejected", () => {
  const result = validateDryRunReport(dryArgs({
    dryReport: { ...validDryReport, preImageHash: "old-state-hash", hashes: { preImageHash: "old-state-hash" } },
  }));
  expectErrorIncludes(result, "Concurrent change detected", "stale pre-image hash");
});

for (const batchId of BATCH_IDS) {
  test(`Existing dry-run report ${batchId} passes offline binding checks (live database state not checked)`, () => {
    const result = inspectExistingDryRunReport(batchId);
    const bindingText = result.bindings.map(binding => `${binding.name}=${binding.ok ? "PASS" : "FAIL"}`).join(" | ");
    console.log(`DRY-RUN REPORT ${batchId} | file=${displayPath(result.reportPath)} | expectedDatabase=${result.config.database} | expectedHost=${result.config.host} | liveDatabaseState=NOT_CHECKED | ${bindingText}`);
    const failedBindings = result.bindings.filter(binding => !binding.ok).map(binding => binding.name);
    assert(failedBindings.length === 0 && result.errors.length === 0,
      `${batchId}: offline binding check failed [${failedBindings.join(", ")}] in ${result.reportPath}; errors: ${result.errors.join(" | ")}`);
  });
}

test("Existing R1 dry-run report offline binding mutations are rejected for database, host, source hashes, both pre-image hashes and success", () => {
  const reportPath = path.join(batchesRoot, "R1", "dry-run.json");
  const base = readJson(reportPath);
  const baseline = validateDryRunReport(offlineDryRunArgsFor("R1", clone(base)));
  assert(baseline.errors.length === 0, `R1 baseline report invalid: ${baseline.errors.join(" | ")}`);
  const cases = [
    ["database change", report => { report.environment.database = "test_p6_rehearsal"; }, "differs from target database"],
    ["host change", report => { report.environment.host = "127.0.0.1:27018"; }, "differs from target host"],
    ["manifest source hash change", report => { report.manifest.sha256 = "0".repeat(64); }, "Manifest changed since dry-run report"],
    ["catalog source hash change", report => { report.catalog.sha256 = "0".repeat(64); }, "Catalog changed since dry-run report"],
    ["approved batches source hash change", report => { report.batches.sha256 = "0".repeat(64); }, "Approved batches file changed since dry-run report"],
    ["top-level preImageHash change", report => { report.preImageHash = "f".repeat(64); }, "preImageHash does not match hashes.preImageHash"],
    ["nested hashes.preImageHash change", report => { report.hashes.preImageHash = "e".repeat(64); }, "preImageHash does not match hashes.preImageHash"],
    ["success status change", report => { report.success = false; }, "not a successful dry-run report"],
  ];
  for (const [label, mutate, expectedError] of cases) {
    const mutated = clone(base);
    mutate(mutated);
    const result = validateDryRunReport(offlineDryRunArgsFor("R1", mutated));
    expectErrorIncludes(result, expectedError, label);
    console.log(`MUTATION ${label} | file=${displayPath(reportPath)} | REJECTED | errorContains=${expectedError}`);
  }
});

test("Duplicate action id in a manifest is rejected", () => {
  const result = validateMutated("R1", manifest => {
    manifest.actions.push(clone(manifest.actions[0]));
  });
  expectErrorIncludes(result, `duplicate action id ${manifests.R1.actions[0].actionId}`, "duplicate action id");
});

test("Reordered action ids in a manifest are rejected", () => {
  const result = validateMutated("R1", manifest => {
    [manifest.actions[0], manifest.actions[1]] = [manifest.actions[1], manifest.actions[0]];
  });
  expectErrorIncludes(result, "action ids/order do not match approved", "reordered actions");
});

test("Modified action content in a manifest is rejected", () => {
  const result = validateMutated("R1", manifest => {
    manifest.actions[0].action.description = "tampered description";
  });
  expectErrorIncludes(result, "manifest action differs from proposed catalog action", "modified action content");
});

test("Tampered approvedActionIds in a manifest is rejected", () => {
  const result = validateMutated("R1", manifest => {
    [manifest.approvedActionIds[0], manifest.approvedActionIds[1]] = [manifest.approvedActionIds[1], manifest.approvedActionIds[0]];
  });
  expectErrorIncludes(result, "approvedActionIds does not match the approved batch action order", "approvedActionIds tamper");
});

test("Manifest action count arithmetic error is rejected", () => {
  const result = validateMutated("R1", manifest => {
    manifest.meta.counts.actionCountAfter += 1;
  });
  expectErrorIncludes(result, "manifest action count arithmetic does not match actionsInBatch", "action count arithmetic");
});

test("Incorrect parent power assignment for an action is rejected", () => {
  const originalPower = manifests.R1.actions[0].powerId;
  const wrongPower = originalPower === 2 ? 3 : 2;
  const result = validateMutated("R1", manifest => {
    manifest.actions[0].powerId = wrongPower;
  });
  expectErrorIncludes(result, `missing from catalog power ${wrongPower}`, "wrong parent power");
});

test("Incorrect parent power level values are rejected", () => {
  const powerId = manifests.R1.actions[0].powerId;
  const result = validateMutated("R1", manifest => {
    manifest.powerLevels[String(powerId)].energyCost += 1;
  });
  expectErrorIncludes(result, "manifest parent levels differ from proposed catalog", "wrong parent power levels");
});

test("Forbidden pilot action in a batch manifest is rejected", () => {
  const forbiddenId = batches.pilot.actionIds[0];
  const result = validateMutated("R1", manifest => {
    manifest.actions[0].actionId = forbiddenId;
    manifest.actions[0].action = { ...manifest.actions[0].action, id: forbiddenId };
  });
  expectErrorIncludes(result, `${forbiddenId} is forbidden in R1-R6`, "forbidden pilot action");
});

test("Forbidden D1 deferred action in a batch manifest is rejected", () => {
  const forbiddenId = batches.deferredBatches[0].actionIds[0];
  const result = validateMutated("R1", manifest => {
    manifest.actions[0].actionId = forbiddenId;
    manifest.actions[0].action = { ...manifest.actions[0].action, id: forbiddenId };
  });
  expectErrorIncludes(result, `${forbiddenId} is forbidden in R1-R6`, "forbidden D1 action");
});

test("Forbidden Stage 2 action in a batch manifest is rejected", () => {
  const forbiddenId = stage2Manifest.actions[0].action.id;
  const result = validateMutated("R1", manifest => {
    manifest.actions[0].actionId = forbiddenId;
    manifest.actions[0].action = { ...manifest.actions[0].action, id: forbiddenId };
  });
  expectErrorIncludes(result, `${forbiddenId} is forbidden in R1-R6`, "forbidden Stage 2 action");
});

test("Missing or unexpected id in an exclusion list is rejected", () => {
  const missingId = stage2Manifest.actions[0].action.id;
  const result = validateMutated("R1", manifest => {
    manifest.forbiddenActionIds = manifest.forbiddenActionIds.filter(id => id !== missingId);
  });
  expectErrorIncludes(result, `manifest forbiddenActionIds is missing ${missingId}`, "missing exclusion id");
  const extra = validateMutated("R1", manifest => {
    manifest.forbiddenActionIds.push("unexpected-action-id");
  });
  expectErrorIncludes(extra, "has unexpected id unexpected-action-id", "unexpected exclusion id");
});

test("Manifest with a stale approved source hash is rejected", () => {
  const result = validateMutated("R2", manifest => {
    manifest.meta.source.proposedPowerCatalog.sha256 = "0".repeat(64);
  });
  expectErrorIncludes(result, "does not match the current source file", "stale source hash");
});

test("Executed infrastructure files contain no MongoDB or BSON imports or client use", () => {
  const files = [
    path.join(HERE, "local-db-guard.mjs"),
    path.join(HERE, "stage1-migration-core.mjs"),
    path.join(HERE, "..", "..", "src", "lib", "power-action-validation.mjs"),
    path.join(batchesRoot, "build-stage1-batch-manifests.mjs"),
    fileURLToPath(import.meta.url),
  ];
  const moduleSpecifier = /(?:from|import|require)\s*(?:\(\s*)?["'](?:mongodb|bson)(?:\/[^"']*)?["']/;
  const clientToken = new RegExp("\\b" + "Mongo" + "Client\\b");
  for (const file of files) {
    const source = fs.readFileSync(path.resolve(file), "utf8");
    assert(!moduleSpecifier.test(source), `${file}: imports or requires mongodb or bson`);
    assert(!clientToken.test(source), `${file}: references a MongoDB client`);
  }
});

let passed = 0;
let failed = 0;
for (const [index, entry] of tests.entries()) {
  const label = String(index + 1).padStart(2, "0");
  try {
    entry.fn();
    passed += 1;
    console.log(`PASS ${label} ${entry.name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${label} ${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`\nTOTAL: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
