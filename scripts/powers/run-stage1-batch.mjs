#!/usr/bin/env node
/**
 * Run the local-only safeguards for one Stage 1 batch R1-R6:
 * rehearsal clone -> dry-run -> apply -> idempotent re-run -> stale-hash
 * rejection -> parent-conflict rejection -> rollback -> apply local test.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { assertLocalMongoUri } from "./local-db-guard.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const MIGRATE = path.join(HERE, "migrate-lore-batch.mjs");
const CLONE = path.join(HERE, "clone-local-db.mjs");
const URI = "mongodb://127.0.0.1:27019";
assertLocalMongoUri(URI);
const SOURCE_DB = "test";
const REHEARSAL_DB = "test_p6_rehearsal";

function parseArgs(argv) {
  const options = { batchId: null, catalogDir: null };
  for (const arg of argv) {
    if (arg.startsWith("--batch=")) options.batchId = arg.slice("--batch=".length);
    else if (arg.startsWith("--catalog-dir=")) options.catalogDir = arg.slice("--catalog-dir=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!/^R[1-6]$/.test(options.batchId ?? "")) throw new Error("Missing/invalid --batch=R1..R6");
  if (!options.catalogDir) throw new Error("Missing --catalog-dir=<H3D test-results/p6-lore-catalog>");
  return options;
}

const { batchId, catalogDir } = parseArgs(process.argv.slice(2));
const batchDir = path.join(catalogDir, "batches", batchId);
fs.mkdirSync(batchDir, { recursive: true });
const manifestPath = path.join(catalogDir, "batches", `${batchId}.json`);
const catalogPath = path.join(catalogDir, "proposed-power-catalog.json");
const batchesPath = path.join(catalogDir, "implementation-batches.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const stamp = `${Date.now()}`;
const backupRoot = path.join(os.tmpdir(), "heroes-p6-batch-backups");

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function migrateArgs(database, extra = []) {
  return [
    `--uri=${URI}`, `--database=${database}`,
    `--manifest=${manifestPath}`, `--catalog=${catalogPath}`, `--batches=${batchesPath}`,
    ...extra,
  ];
}

function reportPath(name) {
  return path.join(batchDir, name);
}

const GENERATED_REPORTS = [
  "rehearsal-dry-run.json", "rehearsal-apply.json", "rehearsal-second-dry-run.json",
  "rehearsal-second-apply.json", "rehearsal-stale-conflict.json", "rehearsal-parent-conflict.json",
  "rehearsal-rollback.json", "dry-run.json", "apply.json", "second-dry-run.json",
  "second-apply.json", "safeguards-summary.json",
];
for (const name of GENERATED_REPORTS) fs.rmSync(reportPath(name), { force: true });
const results = [];
let summaryWritten = false;
function record(name, run, reportName, options = {}) {
  let report = null;
  const reportFile = reportPath(reportName);
  if (fs.existsSync(reportFile)) report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  const entry = {
    step: name,
    exitCode: run.status,
    report: reportName,
    reportSuccess: report?.success ?? null,
    errors: report?.errors ?? [],
  };
  results.push(entry);
  console.log(JSON.stringify({
    step: name,
    exitCode: run.status,
    reportSuccess: entry.reportSuccess,
    errors: entry.errors,
    countsBefore: report?.countsBefore ?? null,
    countsAfter: report?.countsAfter ?? null,
    plannedChanges: report?.plannedChanges ?? null,
    checks: report?.checks ?? null,
    report: reportFile,
  }));
  if (run.status !== 0 && !options.expectFailure) {
    if (run.stderr) console.error(run.stderr.trim());
    throw new Error(`${batchId} ${name} failed (exit ${run.status}): ${entry.errors.join(" | ") || run.stderr.trim()}`);
  }
  if (options.expectFailure && run.status === 0) {
    throw new Error(`${batchId} ${name} was expected to fail but exited 0`);
  }
  if (!options.expectFailure) {
    if (!report) throw new Error(`${batchId} ${name} did not write ${reportName}`);
    if (report.success !== true) throw new Error(`${batchId} ${name} report success is not true`);
  }
}

function readReport(name) {
  return JSON.parse(fs.readFileSync(reportPath(name), "utf8"));
}

try {
// 1. Fresh rehearsal clone from the current local test state.
const cloneRun = runNode(CLONE, [`--uri=${URI}`, `--source=${SOURCE_DB}`, `--target=${REHEARSAL_DB}`]);
if (cloneRun.status !== 0) throw new Error(`Rehearsal clone failed: ${cloneRun.stderr || cloneRun.stdout}`);
let cloneSummary;
try { cloneSummary = JSON.parse(cloneRun.stdout); } catch { cloneSummary = null; }
if (!cloneSummary?.ok || cloneSummary.source !== SOURCE_DB || cloneSummary.target !== REHEARSAL_DB) {
  throw new Error(`Rehearsal clone output did not confirm ${SOURCE_DB} -> ${REHEARSAL_DB}`);
}
console.log(cloneRun.stdout.trim());

// 2. Rehearsal dry-run.
record("rehearsal-dry-run", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [`--report=${reportPath("rehearsal-dry-run.json")}`])), "rehearsal-dry-run.json");
const rehearsalDryReport = readReport("rehearsal-dry-run.json");
if (rehearsalDryReport.success !== true || rehearsalDryReport.countsBefore.actions !== manifest.meta.counts.actionCountBefore) {
  throw new Error(`${batchId}: rehearsal dry-run counts do not match manifest`);
}

// 3. Rehearsal apply.
const rehearsalBackup = path.join(backupRoot, `${batchId}-rehearsal-${stamp}`);
record("rehearsal-apply", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [
  `--dry-run-report=${reportPath("rehearsal-dry-run.json")}`,
  `--backup-dir=${rehearsalBackup}`,
  "--apply",
  `--report=${reportPath("rehearsal-apply.json")}`,
])), "rehearsal-apply.json");
const rehearsalApply = readReport("rehearsal-apply.json");

// 4-5. Rehearsal idempotent second dry-run and no-op apply.
record("rehearsal-second-dry-run", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [
  `--report=${reportPath("rehearsal-second-dry-run.json")}`,
])), "rehearsal-second-dry-run.json");
const rehearsalSecondDry = readReport("rehearsal-second-dry-run.json");
if (rehearsalSecondDry.hasChanges !== false || rehearsalSecondDry.powerPlans.some(power => power.insertedActionIds.length > 0)) {
  throw new Error(`${batchId}: rehearsal second dry-run is not a no-op`);
}
record("rehearsal-second-apply", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [
  `--dry-run-report=${reportPath("rehearsal-second-dry-run.json")}`,
  "--apply",
  `--report=${reportPath("rehearsal-second-apply.json")}`,
])), "rehearsal-second-apply.json");
const rehearsalSecondApply = readReport("rehearsal-second-apply.json");
if (rehearsalSecondApply.noOpSecondApply !== true || rehearsalSecondApply.backupCreated !== false) {
  throw new Error(`${batchId}: rehearsal second apply was not a no-op`);
}

// 6. Stale dry-run hash must abort without writing.
record("rehearsal-stale-hash-conflict", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [
  `--dry-run-report=${reportPath("rehearsal-dry-run.json")}`,
  "--apply",
  `--report=${reportPath("rehearsal-stale-conflict.json")}`,
])), "rehearsal-stale-conflict.json", { expectFailure: true });
const staleReport = readReport("rehearsal-stale-conflict.json");
if (staleReport.success !== false || !staleReport.errors.some(message => message.includes("Concurrent change detected"))) {
  throw new Error(`${batchId}: stale dry-run hash conflict was not rejected`);
}

// 7. Parent value conflict must abort validation with a clear error.
const conflictPowerId = manifest.actions[0].powerId;
const conflictExpected = manifest.powerLevels[String(conflictPowerId)];
const mongo = new MongoClient(URI, { maxPoolSize: 2 });
let parentConflictReport;
try {
  await mongo.connect();
  const collection = mongo.db(REHEARSAL_DB).collection("powers");
  const bad = await collection.updateOne({ id: conflictPowerId }, { $set: { energyCost: 999 } });
  if (bad.matchedCount !== 1) throw new Error(`Rehearsal conflict power ${conflictPowerId} missing`);
  try {
    record("rehearsal-parent-conflict", runNode(MIGRATE, migrateArgs(REHEARSAL_DB, [
      `--report=${reportPath("rehearsal-parent-conflict.json")}`,
    ])), "rehearsal-parent-conflict.json", { expectFailure: true });
    parentConflictReport = readReport("rehearsal-parent-conflict.json");
    if (parentConflictReport.success !== false || !parentConflictReport.errors.some(message => message.includes("energyCost conflict"))) {
      throw new Error(`${batchId}: parent level conflict was not rejected`);
    }
  } finally {
    // Restore the post-apply value so rollback against the original backup can verify exact hashes.
    const restored = await collection.updateOne({ id: conflictPowerId }, { $set: { energyCost: conflictExpected.energyCost } });
    if (restored.matchedCount !== 1) throw new Error("Failed to restore rehearsal conflict field");
  }
} finally {
  await mongo.close();
}

// 8. Rollback rehearsal and verify exact pre-image restoration.
record("rehearsal-rollback", runNode(MIGRATE, [
  "--rollback", `--uri=${URI}`, `--database=${REHEARSAL_DB}`,
  `--backup-dir=${rehearsalBackup}`,
  `--report=${reportPath("rehearsal-rollback.json")}`,
]), "rehearsal-rollback.json");
const rollbackReport = readReport("rehearsal-rollback.json");
if (rollbackReport.afterHashes.preImageHash !== rehearsalDryReport.preImageHash || rollbackReport.afterHashes.counts.actions !== rehearsalDryReport.countsBefore.actions) {
  throw new Error(`${batchId}: rehearsal rollback did not restore the pre-image`);
}

// 9. Dry-run and apply to the local test database, then prove idempotency.
record("test-dry-run", runNode(MIGRATE, migrateArgs(SOURCE_DB, [
  `--report=${reportPath("dry-run.json")}`,
])), "dry-run.json");
const testDry = readReport("dry-run.json");
if (testDry.success !== true || testDry.preImageHash !== rehearsalDryReport.preImageHash) {
  throw new Error(`${batchId}: test dry-run pre-image does not match rehearsal pre-image (test changed unexpectedly)`);
}
const testBackup = path.join(backupRoot, `${batchId}-apply-${stamp}`);
record("test-apply", runNode(MIGRATE, migrateArgs(SOURCE_DB, [
  `--dry-run-report=${reportPath("dry-run.json")}`,
  `--backup-dir=${testBackup}`,
  "--apply",
  `--report=${reportPath("apply.json")}`,
])), "apply.json");
const testApply = readReport("apply.json");
if (testApply.success !== true || testApply.countsAfter.actions !== manifest.meta.counts.actionCountAfter) {
  throw new Error(`${batchId}: test apply did not reach expected action count ${manifest.meta.counts.actionCountAfter}`);
}
record("test-second-dry-run", runNode(MIGRATE, migrateArgs(SOURCE_DB, [
  `--report=${reportPath("second-dry-run.json")}`,
])), "second-dry-run.json");
const testSecondDry = readReport("second-dry-run.json");
if (testSecondDry.hasChanges !== false) throw new Error(`${batchId}: test second dry-run is not a no-op`);
record("test-second-apply", runNode(MIGRATE, migrateArgs(SOURCE_DB, [
  `--dry-run-report=${reportPath("second-dry-run.json")}`,
  "--apply",
  `--report=${reportPath("second-apply.json")}`,
])), "second-apply.json");
const testSecondApply = readReport("second-apply.json");
if (testSecondApply.noOpSecondApply !== true || testSecondApply.backupCreated !== false) {
  throw new Error(`${batchId}: test second apply was not a no-op`);
}

const summary = {
  generatedAt: new Date().toISOString(),
  batchId,
  title: manifest.title,
  manifest: { path: manifestPath },
  expected: manifest.meta.counts,
  backups: { rehearsal: rehearsalBackup, test: testBackup },
  results,
  checks: {
    rehearsalDryRunZeroWrites: rehearsalDryReport.checks?.zeroWritesPerformed === true,
    rehearsalApplyReachedExpectedCount: rehearsalApply.countsAfter.actions === manifest.meta.counts.actionCountAfter,
    rehearsalApplyAllChecksPassed: Boolean(rehearsalApply.checks) && Object.values(rehearsalApply.checks).every(value => value === true),
    rehearsalSecondApplyNoOp: rehearsalSecondApply.noOpSecondApply === true && rehearsalSecondApply.checks?.noOpStateUnchanged === true,
    staleDryRunHashRejected: staleReport.success === false && staleReport.errors.some(message => message.includes("Concurrent change detected")),
    parentValueConflictRejected: parentConflictReport.success === false && parentConflictReport.errors.some(message => message.includes("energyCost conflict")),
    rehearsalRollbackExactPreImage: rollbackReport.checks.preImageHashRestored === true
      && rollbackReport.checks.fullPowersHashRestored === true
      && rollbackReport.checks.fullCharactersHashRestored === true,
    testDryRunZeroWrites: testDry.checks?.zeroWritesPerformed === true,
    testApplyReachedExpectedCount: testApply.countsAfter.actions === manifest.meta.counts.actionCountAfter,
    testApplyAllChecksPassed: Boolean(testApply.checks) && Object.values(testApply.checks).every(value => value === true),
    testSecondApplyNoOp: testSecondApply.noOpSecondApply === true && testSecondApply.checks?.noOpStateUnchanged === true,
    legacyAndExistingActionsPreserved: testApply.checks?.existingActionsPreserved === true
      && testApply.checks?.untouchedPowersUnchanged === true
      && testApply.checks?.charactersUnchanged === true,
    noD1OrStage2Actions: testApply.checks?.noDeferredD1Actions === true && testApply.checks?.noStage2ActionsPresent === true,
    parentLevelsApplied: testApply.checks?.parentLevelsApplied === true,
    noStandalonePower111: testApply.checks?.power111Absent === true,
  },
  testCountsAfter: testApply.countsAfter,
};
if (Object.values(summary.checks).some(value => value !== true)) {
  summary.safeguardsPassed = false;
  fs.writeFileSync(reportPath("safeguards-summary.json"), JSON.stringify(summary, null, 2));
  summaryWritten = true;
  throw new Error(`${batchId}: one or more safeguard checks failed: ${JSON.stringify(summary.checks)}`);
}
summary.safeguardsPassed = true;
fs.writeFileSync(reportPath("safeguards-summary.json"), JSON.stringify(summary, null, 2));
summaryWritten = true;
console.log(JSON.stringify({ batchId, safeguardsPassed: true, testCountsAfter: testApply.countsAfter, checks: summary.checks, summary: reportPath("safeguards-summary.json") }, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (!summaryWritten) {
    fs.writeFileSync(reportPath("safeguards-summary.json"), JSON.stringify({
      generatedAt: new Date().toISOString(),
      batchId,
      title: manifest.title,
      safeguardsPassed: false,
      error: message,
      results,
      checks: null,
    }, null, 2));
  }
  console.error(message);
  process.exitCode = 1;
}
