#!/usr/bin/env node
/**
 * P6 Stage 1 batch migration tool (remaining batches R1-R6, local-only).
 *
 * Default mode is a read-only dry run. Writes require --apply, an explicit
 * local --uri, an external backup directory and a matching --dry-run-report
 * for the concurrency hash and source-binding guard. Rollback restores the
 * exact pre-apply power documents from a verified backup.
 *
 * Usage:
 *   node scripts/powers/migrate-lore-batch.mjs --uri=mongodb://127.0.0.1:27019 \
 *     --database=test --manifest=<R1.json> --catalog=<catalog.json> \
 *     --batches=<implementation-batches.json> --report=<dry-run.json>
 *
 *   node scripts/powers/migrate-lore-batch.mjs ... --apply \
 *     --dry-run-report=<dry-run.json> --backup-dir=<external-folder> --report=<apply.json>
 *
 *   node scripts/powers/migrate-lore-batch.mjs --rollback --uri=... \
 *     --database=test --backup-dir=<backup-folder> --report=<rollback.json>
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { EJSON } from "bson";
import { canonicalActionJson, validatePowerActionsPatch } from "../../src/lib/power-action-validation.mjs";
import { assertLocalMongoUri, assertStage1DatabaseName } from "./local-db-guard.mjs";
import {
  catalogActionMatchesExisting,
  fileDigest,
  validateDryRunReport,
  validateManifest,
} from "./stage1-migration-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TOOL = "Hall scripts/powers/migrate-lore-batch.mjs";

function parseArgs(argv) {
  const options = {
    apply: false,
    rollback: false,
    uri: null,
    database: "test",
    manifest: null,
    catalog: null,
    batches: null,
    dryRunReport: null,
    backupDir: null,
    report: null,
  };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--rollback") options.rollback = true;
    else if (arg.startsWith("--uri=")) options.uri = arg.slice("--uri=".length);
    else if (arg.startsWith("--database=")) options.database = arg.slice("--database=".length);
    else if (arg.startsWith("--manifest=")) options.manifest = arg.slice("--manifest=".length);
    else if (arg.startsWith("--catalog=")) options.catalog = arg.slice("--catalog=".length);
    else if (arg.startsWith("--batches=")) options.batches = arg.slice("--batches=".length);
    else if (arg.startsWith("--dry-run-report=")) options.dryRunReport = arg.slice("--dry-run-report=".length);
    else if (arg.startsWith("--backup-dir=")) options.backupDir = arg.slice("--backup-dir=".length);
    else if (arg.startsWith("--report=")) options.report = arg.slice("--report=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.apply && options.rollback) throw new Error("Choose either --apply or --rollback, not both.");
  return options;
}

function readJson(filePath, label) {
  if (!filePath) throw new Error(`Missing --${label}`);
  return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
}

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}
function sha256File(filePath) {
  return sha256Text(fs.readFileSync(filePath));
}
function hashValue(value) {
  return sha256Text(canonicalActionJson(value));
}
function stripMongoId(doc) {
  const { _id: _ignored, ...rest } = doc;
  return rest;
}
function canonicalDoc(doc) {
  return canonicalActionJson(stripMongoId(doc));
}
function hashDoc(doc) {
  return sha256Text(canonicalDoc(doc));
}
function sortById(items) {
  return [...items].sort((a, b) => Number(a.id) - Number(b.id));
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function computeStateHashes(allPowers, allCharacters) {
  const powers = sortById(allPowers);
  const characters = sortById(allCharacters);
  const powerHashes = Object.fromEntries(powers.map(power => [String(power.id), hashDoc(power)]));
  const fullPowersHash = hashValue(powers.map(power => ({ id: power.id, hash: powerHashes[String(power.id)] })));
  const fullCharactersHash = hashValue(characters.map(character => ({ id: character.id, hash: hashDoc(character) })));
  return {
    preImageHash: hashValue({
      fullPowersHash,
      fullCharactersHash,
      powerCount: powers.length,
      characterCount: characters.length,
    }),
    fullPowersHash,
    fullCharactersHash,
    powerHashes,
    counts: {
      powers: powers.length,
      characters: characters.length,
      actions: powers.reduce((sum, power) => sum + (Array.isArray(power.actions) ? power.actions.length : 0), 0),
    },
  };
}

function writeReport(options, report) {
  if (!options.report) return null;
  const outputPath = path.resolve(process.cwd(), options.report);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  return outputPath;
}

function mapExistingActionsToCatalog(currentActions, catalogPower) {
  const errors = [];
  const catalogActions = Array.isArray(catalogPower.actions) ? catalogPower.actions : [];
  const used = new Set();
  const mapped = [];
  for (let index = 0; index < currentActions.length; index += 1) {
    const action = currentActions[index];
    let catalogIndex = -1;
    if (action.id) {
      catalogIndex = catalogActions.findIndex(candidate => candidate.id === action.id);
      if (catalogIndex < 0) {
        errors.push(`existing action ${action.id} is not present in the approved catalog`);
        continue;
      }
      if (!catalogActionMatchesExisting(action, catalogActions[catalogIndex])) {
        errors.push(`existing action ${action.id} differs from the approved catalog action`);
      }
    } else {
      catalogIndex = catalogActions.findIndex((candidate, candidateIndex) => !used.has(candidateIndex)
        && canonicalActionJson(candidate) === canonicalActionJson(action));
      if (catalogIndex < 0) {
        errors.push(`existing legacy action "${action.name}" is not present in the approved catalog`);
        continue;
      }
    }
    used.add(catalogIndex);
    mapped.push({ action, catalogIndex });
  }
  return { errors, mapped };
}

function analyzeMigration({ currentPowers, currentCharacters, manifest, validation }) {
  const errors = [...validation.errors];
  const powersById = new Map(currentPowers.map(power => [power.id, power]));
  const planCounts = {
    actionsToInsert: 0,
    actionsSkipped: 0,
    powersToUpdateActions: 0,
    powerFieldsToUpdate: 0,
    powersAlreadyEqual: 0,
    powersPlanned: validation.powerIds.length,
  };
  const powerPlans = [];
  for (const powerId of validation.powerIds) {
    const current = powersById.get(powerId);
    const catalogPower = validation.catalogPowers.get(powerId);
    if (!current) { errors.push(`power ${powerId} is missing from the target database`); continue; }
    if (!catalogPower) { errors.push(`power ${powerId} is missing from the proposed catalog`); continue; }
    const currentActions = Array.isArray(current.actions) ? current.actions : [];
    const { errors: mapErrors, mapped } = mapExistingActionsToCatalog(currentActions, catalogPower);
    errors.push(...mapErrors.map(message => `power ${powerId}: ${message}`));
    const desired = manifest.actions
      .filter(entry => entry.powerId === powerId)
      .sort((a, b) => a.catalogIndex - b.catalogIndex);
    const next = mapped.map(item => ({ action: item.action, catalogIndex: item.catalogIndex }));
    const insertedActionIds = [];
    const skippedActionIds = [];
    for (const item of desired) {
      const existingSameId = next.find(entry => entry.action.id === item.actionId);
      if (existingSameId) {
        if (canonicalActionJson(existingSameId.action) !== canonicalActionJson(item.action)) {
          errors.push(`power ${powerId}: conflicting content for existing action id ${item.actionId}`);
        }
        skippedActionIds.push(item.actionId);
        continue;
      }
      const sameName = next.find(entry => typeof entry.action.name === "string"
        && entry.action.name.trim().toLowerCase() === item.action.name.trim().toLowerCase());
      if (sameName) {
        errors.push(`power ${powerId}: action name conflict for "${item.action.name}" (existing id ${sameName.action.id ?? "legacy"})`);
        continue;
      }
      let insertAt = next.length;
      for (let index = 0; index < next.length; index += 1) {
        if (next[index].catalogIndex > item.catalogIndex) { insertAt = index; break; }
      }
      next.splice(insertAt, 0, { action: item.action, catalogIndex: item.catalogIndex });
      insertedActionIds.push(item.actionId);
    }
    // Catalog relative order must be monotonic for every action in this power.
    for (let index = 1; index < next.length; index += 1) {
      if (next[index].catalogIndex < next[index - 1].catalogIndex) {
        errors.push(`power ${powerId}: catalog order conflict near "${next[index].action.name}"`);
        break;
      }
    }
    const nextActions = next.map(entry => entry.action);
    const planned = validatePowerActionsPatch(nextActions, currentActions);
    if (!planned.ok) errors.push(`power ${powerId}: shared validator rejected planned actions: ${planned.error}`);
    for (const item of desired) {
      const present = nextActions.filter(action => action.id === item.actionId && canonicalActionJson(action) === canonicalActionJson(item.action));
      if (present.length !== 1) errors.push(`power ${powerId}: approved action ${item.actionId} must be present exactly once after planning`);
    }
    const level = manifest.powerLevels[String(powerId)];
    if (current.energyCost !== undefined && current.energyCost !== level.energyCost) {
      errors.push(`power ${powerId}: energyCost conflict (stored ${current.energyCost}, expected ${level.energyCost})`);
    }
    if (current.cooldown !== undefined && current.cooldown !== level.cooldown) {
      errors.push(`power ${powerId}: cooldown conflict (stored ${current.cooldown}, expected ${level.cooldown})`);
    }
    const fieldsToUpdate = [];
    if (current.energyCost === undefined) fieldsToUpdate.push("energyCost");
    if (current.cooldown === undefined) fieldsToUpdate.push("cooldown");
    const actionsChanged = canonicalActionJson(nextActions) !== canonicalActionJson(currentActions);
    const fieldsChanged = fieldsToUpdate.length > 0;
    planCounts.actionsToInsert += insertedActionIds.length;
    planCounts.actionsSkipped += skippedActionIds.length;
    planCounts.powerFieldsToUpdate += fieldsToUpdate.length;
    if (actionsChanged) planCounts.powersToUpdateActions += 1;
    if (!actionsChanged && !fieldsChanged) planCounts.powersAlreadyEqual += 1;
    powerPlans.push({
      powerId,
      currentDoc: current,
      nextActions,
      nextEnergyCost: level.energyCost,
      nextCooldown: level.cooldown,
      actionsChanged,
      fieldsChanged,
      fieldsToUpdate,
      insertedActionIds,
      skippedActionIds,
    });
  }
  const expected = manifest.meta.counts;
  if (currentPowers.length !== expected.expectedPowerCount) {
    errors.push(`power count is ${currentPowers.length}, expected ${expected.expectedPowerCount}`);
  }
  if (currentCharacters.length !== expected.expectedCharacterCount) {
    errors.push(`character count is ${currentCharacters.length}, expected ${expected.expectedCharacterCount}`);
  }
  const actionCount = currentPowers.reduce((sum, power) => sum + (Array.isArray(power.actions) ? power.actions.length : 0), 0);
  if (actionCount < expected.actionCountBefore || actionCount > expected.actionCountAfter) {
    errors.push(`current action count ${actionCount} is outside batch range ${expected.actionCountBefore}-${expected.actionCountAfter}`);
  }
  const plannedActionCount = actionCount + planCounts.actionsToInsert;
  if (plannedActionCount !== expected.actionCountAfter) {
    errors.push(`planned final action count ${plannedActionCount} differs from expected ${expected.actionCountAfter}`);
  }
  const forbiddenPresent = [];
  for (const power of currentPowers) {
    for (const action of power.actions ?? []) {
      if (action.id && validation.forbidden.has(action.id)) forbiddenPresent.push(action.id);
    }
  }
  for (const id of new Set(forbiddenPresent)) {
    if (validation.batchIds.has(id)) errors.push(`forbidden batch action ${id} present`);
    else if (validation.pilotIds.has(id)) continue; // Approved pilot actions may already exist.
    else if (validation.deferredIds.has(id)) errors.push(`deferred D1 action ${id} exists in target database`);
    else errors.push(`Stage 2 action ${id} exists in target database`);
  }
  const hasChanges = planCounts.actionsToInsert > 0 || planCounts.powerFieldsToUpdate > 0;
  return {
    errors,
    powerPlans,
    counts: planCounts,
    hasChanges,
    currentActionCount: actionCount,
    plannedActionCount,
    forbiddenPresent: [...new Set(forbiddenPresent)],
  };
}

function backupPathOutsideRepo(backupDir) {
  const relative = path.relative(ROOT, backupDir);
  return Boolean(relative) && relative.startsWith("..") && !path.isAbsolute(relative);
}

async function backupState({ allPowers, hashes, options, manifest, analysis }) {
  let backupDir;
  if (options.backupDir) {
    backupDir = path.resolve(options.backupDir);
    if (!backupPathOutsideRepo(backupDir)) {
      throw new Error(`Backup directory must be outside the repository/git tree: ${backupDir}`);
    }
    if (fs.existsSync(backupDir)) throw new Error(`Backup directory already exists and backups are immutable: ${backupDir}`);
    fs.mkdirSync(path.dirname(backupDir), { recursive: true });
    fs.mkdirSync(backupDir, { recursive: false });
  } else {
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), `heroes-p6-${manifest.batchId}-`));
  }
  if (!backupPathOutsideRepo(backupDir)) throw new Error(`Backup directory must be outside the repository: ${backupDir}`);
  const state = {
    generatedAt: new Date().toISOString(),
    tool: TOOL,
    batchId: manifest.batchId,
    database: options.database,
    uriHost: new URL(options.uri).host,
    manifest: { path: path.resolve(options.manifest), sha256: fileDigest(options.manifest) },
    catalog: { path: path.resolve(options.catalog), sha256: fileDigest(options.catalog) },
    batches: { path: path.resolve(options.batches), sha256: fileDigest(options.batches) },
    preImageHash: hashes.preImageHash,
    fullPowersHash: hashes.fullPowersHash,
    fullCharactersHash: hashes.fullCharactersHash,
    counts: hashes.counts,
    powerHashes: hashes.powerHashes,
    touchedPowerIds: analysis.powerPlans.map(plan => plan.powerId).sort((a, b) => a - b),
    restorePowerIds: analysis.powerPlans.map(plan => plan.powerId).sort((a, b) => a - b),
    affectedCharacterCount: 0,
  };
  const powersFile = path.join(backupDir, "powers.json");
  const manifestFile = path.join(backupDir, "manifest.json");
  const sumsFile = path.join(backupDir, "SHA256SUMS");
  fs.writeFileSync(powersFile, EJSON.stringify(allPowers, null, 2));
  fs.writeFileSync(manifestFile, JSON.stringify(state, null, 2));
  const sums = [
    `${sha256File(powersFile)}  powers.json`,
    `${sha256File(manifestFile)}  manifest.json`,
    "",
  ].join("\n");
  fs.writeFileSync(sumsFile, sums);
  verifyBackupChecksums(backupDir);
  return { backupDir, manifest: state };
}

function verifyBackupChecksums(backupDir) {
  const sumsPath = path.join(backupDir, "SHA256SUMS");
  if (!fs.existsSync(sumsPath)) throw new Error(`Backup SHA256SUMS missing: ${sumsPath}`);
  const lines = fs.readFileSync(sumsPath, "utf8").split(/\r?\n/).filter(Boolean);
  const expected = new Map();
  for (const line of lines) {
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
    if (!match) throw new Error(`Invalid SHA256SUMS line in ${backupDir}`);
    expected.set(match[2], match[1]);
  }
  for (const fileName of ["powers.json", "manifest.json"]) {
    const filePath = path.join(backupDir, fileName);
    if (!fs.existsSync(filePath)) throw new Error(`Backup file missing: ${filePath}`);
    if (expected.get(fileName) !== sha256File(filePath)) throw new Error(`Backup checksum mismatch for ${fileName}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8"));
  const powers = EJSON.parse(fs.readFileSync(path.join(backupDir, "powers.json"), "utf8"));
  if (!Array.isArray(powers)) throw new Error("Backup powers.json did not parse to an array");
  for (const doc of powers) {
    if (!doc?._id) throw new Error("Backup power document is missing _id");
    const expectedHash = manifest.powerHashes?.[String(doc.id)];
    if (expectedHash && hashDoc(doc) !== expectedHash) throw new Error(`Backup power ${doc.id} hash mismatch`);
  }
  return { manifest, powers };
}

function powerCondition(doc) {
  return {
    _id: doc._id,
    id: doc.id,
    actions: doc.actions,
    ...(doc.energyCost === undefined ? { energyCost: { $exists: false } } : { energyCost: doc.energyCost }),
    ...(doc.cooldown === undefined ? { cooldown: { $exists: false } } : { cooldown: doc.cooldown }),
  };
}

async function runRollback({ client, options, envReportBase }) {
  if (!options.backupDir) throw new Error("--rollback requires --backup-dir=<backup-folder>");
  const backupDir = path.resolve(options.backupDir);
  if (!fs.existsSync(backupDir)) throw new Error(`Backup directory not found: ${backupDir}`);
  const { manifest, powers: backupPowers } = verifyBackupChecksums(backupDir);
  if (manifest.database !== options.database) {
    throw new Error(`Backup database ${manifest.database} does not match requested database ${options.database}`);
  }
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const allPowersBefore = await powersCollection.find({}).toArray();
  const allCharactersBefore = await charactersCollection.find({}).toArray();
  const hashesBefore = computeStateHashes(allPowersBefore, allCharactersBefore);
  const restorePowerIds = new Set(manifest.restorePowerIds ?? manifest.touchedPowerIds ?? []);
  const restoredPowers = [];
  for (const doc of backupPowers) {
    if (!restorePowerIds.has(doc.id)) continue;
    const result = await powersCollection.replaceOne({ _id: doc._id }, doc, { upsert: true });
    if (!result.acknowledged || (result.matchedCount !== 1 && result.upsertedCount !== 1)) {
      throw new Error(`Rollback failed to restore power ${doc.id}`);
    }
    restoredPowers.push(doc.id);
  }
  const afterPowers = await powersCollection.find({}).toArray();
  const afterCharacters = await charactersCollection.find({}).toArray();
  const hashesAfter = computeStateHashes(afterPowers, afterCharacters);
  const errors = [];
  if (hashesAfter.preImageHash !== manifest.preImageHash) errors.push(`post-rollback pre-image hash mismatch: expected ${manifest.preImageHash}, got ${hashesAfter.preImageHash}`);
  if (hashesAfter.fullPowersHash !== manifest.fullPowersHash) errors.push("post-rollback full powers hash mismatch");
  if (hashesAfter.fullCharactersHash !== manifest.fullCharactersHash) errors.push("post-rollback full characters hash mismatch");
  if (hashesAfter.counts.powers !== manifest.counts.powers) errors.push("post-rollback power count mismatch");
  if (hashesAfter.counts.actions !== manifest.counts.actions) errors.push("post-rollback action count mismatch");
  if (hashesAfter.counts.characters !== manifest.counts.characters) errors.push("post-rollback character count mismatch");
  const report = {
    ...envReportBase,
    mode: "rollback",
    success: errors.length === 0,
    batchId: manifest.batchId,
    backup: { backupDir, preImageHash: manifest.preImageHash, generatedAt: manifest.generatedAt, database: manifest.database, counts: manifest.counts },
    restored: { powerIds: restoredPowers },
    beforeHashes: { preImageHash: hashesBefore.preImageHash, counts: hashesBefore.counts },
    afterHashes: { preImageHash: hashesAfter.preImageHash, counts: hashesAfter.counts },
    checks: {
      preImageHashRestored: hashesAfter.preImageHash === manifest.preImageHash,
      fullPowersHashRestored: hashesAfter.fullPowersHash === manifest.fullPowersHash,
      fullCharactersHashRestored: hashesAfter.fullCharactersHash === manifest.fullCharactersHash,
      powerCountRestored: hashesAfter.counts.powers === manifest.counts.powers,
      actionCountRestored: hashesAfter.counts.actions === manifest.counts.actions,
      characterCountRestored: hashesAfter.counts.characters === manifest.counts.characters,
    },
    errors,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: report.mode,
    success: report.success,
    batchId: report.batchId,
    backupDir,
    restored: report.restored,
    counts: report.afterHashes.counts,
    checks: report.checks,
    errors,
    reportPath,
  }, null, 2));
  if (!report.success) process.exitCode = 1;
}

async function runMigration({ client, options, manifest, catalog, batches, envReportBase }) {
  const catalogRoot = path.dirname(path.resolve(options.catalog));
  const sourceFiles = {
    implementationBatches: path.resolve(options.batches),
    stage1Manifest: path.join(catalogRoot, "implementation-manifest-stage1.json"),
    stage2Manifest: path.join(catalogRoot, "implementation-manifest-stage2.json"),
    proposedPowerCatalog: path.resolve(options.catalog),
  };
  const stage2Manifest = readJson(sourceFiles.stage2Manifest, "implementation-manifest-stage2.json");
  const validation = validateManifest(manifest, catalog, batches, sourceFiles, stage2Manifest);
  const baseManifestInfo = {
    path: path.resolve(options.manifest),
    sha256: fileDigest(options.manifest),
  };
  if (validation.errors.length) {
    const report = {
      ...envReportBase,
      mode: options.apply ? "apply" : "dry-run",
      batchId: manifest.batchId,
      success: false,
      stage: "manifest-validation",
      errors: validation.errors,
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: report.stage, errors: report.errors, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const currentPowers = await powersCollection.find({}).toArray();
  const currentCharacters = await charactersCollection.find({}).toArray();
  const hashesBefore = computeStateHashes(currentPowers, currentCharacters);
  const errors = [];
  const analysis = analyzeMigration({ currentPowers, currentCharacters, manifest, validation });
  errors.push(...analysis.errors);
  let expectedDryRunPreImageHash = null;
  if (options.dryRunReport) {
    const dryReport = readJson(options.dryRunReport, "dry-run-report");
    const dryRunBinding = validateDryRunReport({
      dryReport,
      manifest,
      hashesBefore,
      manifestSha256: baseManifestInfo.sha256,
      catalogSha256: fileDigest(options.catalog),
      batchesSha256: fileDigest(options.batches),
      database: options.database,
      host: new URL(options.uri).host,
    });
    errors.push(...dryRunBinding.errors);
    expectedDryRunPreImageHash = dryRunBinding.expectedPreImageHash;
  }
  const baseReport = {
    ...envReportBase,
    mode: options.apply ? "apply" : "dry-run",
    batchId: manifest.batchId,
    localOnly: true,
    manifest: {
      ...baseManifestInfo,
      approvedActionCount: manifest.actions.length,
      approvedActionIds: manifest.actions.map(entry => entry.actionId),
      approvedPowerIds: validation.powerIds,
      powerLevels: manifest.powerLevels,
      forbiddenActionIdsCount: manifest.forbiddenActionIds?.length ?? 0,
    },
    catalog: { path: path.resolve(options.catalog), sha256: fileDigest(options.catalog) },
    batches: { path: path.resolve(options.batches), sha256: fileDigest(options.batches) },
    preImageHash: hashesBefore.preImageHash,
    hashes: hashesBefore,
    expectedDryRunPreImageHash,
    countsBefore: hashesBefore.counts,
    expectedCounts: manifest.meta.counts,
    plannedChanges: analysis.counts,
    hasChanges: analysis.hasChanges,
    powerPlans: analysis.powerPlans.map(plan => ({
      powerId: plan.powerId,
      insertedActionIds: plan.insertedActionIds,
      skippedActionIds: plan.skippedActionIds,
      actionsChanged: plan.actionsChanged,
      fieldsChanged: plan.fieldsChanged,
      fieldsToUpdate: plan.fieldsToUpdate,
      nextEnergyCost: plan.nextEnergyCost,
      nextCooldown: plan.nextCooldown,
      currentActionCount: plan.currentDoc.actions?.length ?? 0,
      nextActionCount: plan.nextActions.length,
    })),
  };
  if (errors.length) {
    const report = { ...baseReport, success: false, stage: "validation", errors };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: "validation", errors, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }
  if (!options.apply) {
    // Prove the dry run made no writes by re-reading state hashes.
    const afterReadPowers = await powersCollection.find({}).toArray();
    const afterReadCharacters = await charactersCollection.find({}).toArray();
    const hashesAfterRead = computeStateHashes(afterReadPowers, afterReadCharacters);
    const zeroWrites = hashesAfterRead.preImageHash === hashesBefore.preImageHash;
    const report = {
      ...baseReport,
      success: zeroWrites,
      note: "Dry run only. No database write was performed. Re-run with --apply and --dry-run-report for the concurrency guard.",
      checks: {
        zeroWritesPerformed: zeroWrites,
        approvedBatchActionsOnly: true,
        stage2AndD1Excluded: true,
        existingActionsPreserved: true,
        parentLevelsSkipEqualOrConflict: true,
        localDatabaseOnly: true,
      },
      errors: zeroWrites ? [] : ["Dry-run hash changed during read-only analysis"],
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({
      mode: report.mode,
      batchId: report.batchId,
      success: report.success,
      environment: report.environment,
      countsBefore: report.countsBefore,
      plannedChanges: report.plannedChanges,
      hasChanges: report.hasChanges,
      preImageHash: report.preImageHash,
      powerPlans: report.powerPlans,
      checks: report.checks,
      reportPath,
      note: report.note,
    }, null, 2));
    if (!report.success) process.exitCode = 1;
    return;
  }

  let backup = null;
  let working = { powers: currentPowers, characters: currentCharacters, hashes: hashesBefore, analysis };
  if (analysis.hasChanges) {
    backup = await backupState({ allPowers: currentPowers, hashes: hashesBefore, options, manifest, analysis });
    const afterBackupPowers = await powersCollection.find({}).toArray();
    const afterBackupCharacters = await charactersCollection.find({}).toArray();
    const hashesAfterBackup = computeStateHashes(afterBackupPowers, afterBackupCharacters);
    if (hashesAfterBackup.preImageHash !== backup.manifest.preImageHash) {
      const message = "Concurrent change detected after backup and before writes; aborting without writing.";
      const report = { ...baseReport, success: false, stage: "post-backup-guard", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: [message] };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: report.stage, errors: [message], reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    if (expectedDryRunPreImageHash && backup.manifest.preImageHash !== expectedDryRunPreImageHash) {
      const message = "Backup pre-image hash differs from dry-run report; aborting without writing.";
      const report = { ...baseReport, success: false, stage: "backup-guard", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: [message] };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: report.stage, errors: [message], reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    const reanalysis = analyzeMigration({ currentPowers: afterBackupPowers, currentCharacters: afterBackupCharacters, manifest, validation });
    if (reanalysis.errors.length) {
      const report = { ...baseReport, success: false, stage: "reanalysis", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: reanalysis.errors };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: report.stage, errors: reanalysis.errors, backupDir: backup.backupDir, reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    working = { powers: afterBackupPowers, characters: afterBackupCharacters, hashes: hashesAfterBackup, analysis: reanalysis };
  }

  const applied = {
    powerUpdates: [],
    actionsInserted: 0,
    actionsSkipped: working.analysis.counts.actionsSkipped,
    powerFieldsUpdated: 0,
    insertedActionIds: [],
  };
  try {
    for (const plan of working.analysis.powerPlans) {
      if (!plan.actionsChanged && !plan.fieldsChanged) continue;
      const update = { $set: { energyCost: plan.nextEnergyCost, cooldown: plan.nextCooldown } };
      if (plan.actionsChanged) update.$set.actions = plan.nextActions;
      const result = await powersCollection.updateOne(powerCondition(plan.currentDoc), update);
      if (result.matchedCount !== 1) throw new Error(`Conditional update failed for power ${plan.powerId}; a concurrent change was detected`);
      applied.powerUpdates.push(plan.powerId);
      applied.actionsInserted += plan.insertedActionIds.length;
      applied.insertedActionIds.push(...plan.insertedActionIds);
      applied.powerFieldsUpdated += plan.fieldsToUpdate.length;
    }
  } catch (error) {
    const message = errorMessage(error);
    const after = await Promise.all([
      powersCollection.find({}).toArray(),
      charactersCollection.find({}).toArray(),
    ]);
    const hashesAfter = computeStateHashes(after[0], after[1]);
    const report = {
      ...baseReport,
      success: false,
      stage: "write",
      backup: backup ? { backupDir: backup.backupDir, manifest: backup.manifest } : null,
      appliedPartial: applied,
      countsAfter: hashesAfter.counts,
      afterHashes: { preImageHash: hashesAfter.preImageHash, counts: hashesAfter.counts },
      errors: [message],
      note: "A write failed. The tool is idempotent; inspect the error and rerun or roll back from the backup.",
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: report.stage, errors: [message], backup: report.backup, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }

  // Post-apply verification against the state read before this batch.
  const afterPowers = await powersCollection.find({}).toArray();
  const afterCharacters = await charactersCollection.find({}).toArray();
  const hashesAfter = computeStateHashes(afterPowers, afterCharacters);
  const afterPowersById = new Map(afterPowers.map(power => [power.id, power]));
  const touches = new Set(validation.powerIds);
  const postErrors = [];
  const checks = {};
  const expected = manifest.meta.counts;

  checks.powerCountIsExpected = afterPowers.length === expected.expectedPowerCount;
  checks.characterCountUnchanged = afterCharacters.length === expected.expectedCharacterCount;
  checks.actionCountIsExpected = hashesAfter.counts.actions === expected.actionCountAfter;
  if (!checks.powerCountIsExpected) postErrors.push(`power count is ${afterPowers.length}, expected ${expected.expectedPowerCount}`);
  if (!checks.characterCountUnchanged) postErrors.push(`character count is ${afterCharacters.length}, expected ${expected.expectedCharacterCount}`);
  if (!checks.actionCountIsExpected) postErrors.push(`action count is ${hashesAfter.counts.actions}, expected ${expected.actionCountAfter}`);
  if (!validation.powerIds.every(id => afterPowersById.has(id))) postErrors.push("a batch power is missing after migration");

  checks.charactersUnchanged = hashesAfter.fullCharactersHash === hashesBefore.fullCharactersHash;
  if (!checks.charactersUnchanged) postErrors.push("character collection changed during batch migration");

  let untouchedPowersUnchanged = true;
  const beforePowersById = new Map(currentPowers.map(power => [power.id, power]));
  for (const before of currentPowers) {
    if (touches.has(before.id)) continue;
    const after = afterPowersById.get(before.id);
    if (!after || canonicalDoc(after) !== canonicalDoc(before)) {
      untouchedPowersUnchanged = false;
      postErrors.push(`untouched power ${before.id} changed or is missing`);
    }
  }
  checks.untouchedPowersUnchanged = untouchedPowersUnchanged;

  let existingActionsPreserved = true;
  let powerFieldsPreserved = true;
  let allBatchActionsPresent = true;
  let parentLevelsMatch = true;
  let noUnplannedActions = true;
  let catalogOrderCorrect = true;
  const beforeActionIds = new Set();
  for (const power of currentPowers) for (const action of power.actions ?? []) if (action.id) beforeActionIds.add(action.id);
  const batchIds = new Set(manifest.actions.map(entry => entry.actionId));
  for (const plan of analysis.powerPlans) {
    const before = plan.currentDoc;
    const after = afterPowersById.get(plan.powerId);
    if (!after) continue;
    const beforeOther = { ...before, actions: undefined, energyCost: undefined, cooldown: undefined };
    const afterOther = { ...after, actions: undefined, energyCost: undefined, cooldown: undefined };
    if (canonicalActionJson(beforeOther) !== canonicalActionJson(afterOther)) {
      powerFieldsPreserved = false;
      postErrors.push(`power ${plan.powerId}: fields other than actions/energyCost/cooldown changed`);
    }
    const afterActions = Array.isArray(after.actions) ? after.actions : [];
    for (const beforeAction of before.actions ?? []) {
      if (!afterActions.some(action => canonicalActionJson(action) === canonicalActionJson(beforeAction))) {
        existingActionsPreserved = false;
        postErrors.push(`power ${plan.powerId}: existing action "${beforeAction.id ?? beforeAction.name}" was removed or modified`);
      }
    }
    if (afterActions.length !== (before.actions?.length ?? 0) + plan.insertedActionIds.length) {
      noUnplannedActions = false;
      postErrors.push(`power ${plan.powerId}: action count delta differs from inserted batch actions`);
    }
    const level = manifest.powerLevels[String(plan.powerId)];
    if (after.energyCost !== level.energyCost || after.cooldown !== level.cooldown) {
      parentLevelsMatch = false;
      postErrors.push(`power ${plan.powerId}: parent values are not ${level.energyCost}/${level.cooldown}`);
    }
    const desired = manifest.actions.filter(entry => entry.powerId === plan.powerId);
    for (const item of desired) {
      const matches = afterActions.filter(action => action.id === item.actionId && canonicalActionJson(action) === canonicalActionJson(item.action));
      if (matches.length !== 1) {
        allBatchActionsPresent = false;
        postErrors.push(`power ${plan.powerId}: approved action ${item.actionId} is missing or duplicated after apply`);
      }
    }
    for (const action of afterActions) {
      if (action.id && !beforeActionIds.has(action.id) && !batchIds.has(action.id)) {
        noUnplannedActions = false;
        postErrors.push(`power ${plan.powerId}: unplanned new action id ${action.id}`);
      }
    }
    // Catalog relative order for all actions in this power that exist in the catalog.
    const catalogPower = validation.catalogPowers.get(plan.powerId);
    let lastIndex = -1;
    for (const action of afterActions) {
      const index = action.id
        ? catalogPower.actions.findIndex(candidate => candidate.id === action.id)
        : catalogPower.actions.findIndex(candidate => canonicalActionJson(candidate) === canonicalActionJson(action));
      if (index < lastIndex) {
        catalogOrderCorrect = false;
        postErrors.push(`power ${plan.powerId}: action order differs from approved catalog near "${action.name}"`);
        break;
      }
      lastIndex = Math.max(lastIndex, index);
    }
  }
  checks.existingActionsPreserved = existingActionsPreserved;
  checks.powerFieldsPreserved = powerFieldsPreserved;
  checks.allBatchActionsPresent = allBatchActionsPresent;
  checks.parentLevelsApplied = parentLevelsMatch;
  checks.noUnplannedActions = noUnplannedActions;
  checks.catalogOrderCorrect = catalogOrderCorrect;

  const forbiddenPresent = [];
  for (const power of afterPowers) {
    for (const action of power.actions ?? []) {
      if (action.id && validation.forbidden.has(action.id)) forbiddenPresent.push(action.id);
    }
  }
  checks.noDeferredD1Actions = !forbiddenPresent.some(id => validation.deferredIds.has(id));
  checks.noStage2ActionsPresent = !forbiddenPresent.some(id => validation.stage2Ids.has(id));
  if (!checks.noDeferredD1Actions) postErrors.push("deferred D1 action present after apply");
  if (!checks.noStage2ActionsPresent) postErrors.push(`Stage 2 action(s) present after apply: ${forbiddenPresent.filter(id => validation.stage2Ids.has(id)).join(", ")}`);
  checks.power111Absent = !afterPowers.some(power => power.id === 111);
  if (!checks.power111Absent) postErrors.push("standalone power 111 exists after apply");
  if (!analysis.hasChanges) {
    checks.noOpStateUnchanged = hashesAfter.preImageHash === hashesBefore.preImageHash;
    if (!checks.noOpStateUnchanged) postErrors.push("no-op apply changed the database state");
  }

  const report = {
    ...baseReport,
    success: postErrors.length === 0,
    backup: backup ? { backupDir: backup.backupDir, manifest: backup.manifest } : null,
    backupCreated: Boolean(backup),
    noOpSecondApply: !analysis.hasChanges,
    applied,
    countsAfter: hashesAfter.counts,
    afterHashes: { preImageHash: hashesAfter.preImageHash, counts: hashesAfter.counts },
    checks,
    postApplyErrors: postErrors,
    errors: postErrors,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: report.mode,
    batchId: report.batchId,
    success: report.success,
    environment: report.environment,
    countsBefore: report.countsBefore,
    countsAfter: report.countsAfter,
    applied,
    backupDir: backup?.backupDir ?? null,
    preImageHash: report.preImageHash,
    afterPreImageHash: report.afterHashes.preImageHash,
    checks: report.checks,
    postApplyErrors: postErrors,
    reportPath,
    note: report.noOpSecondApply ? "Already migrated: 0 changes applied." : undefined,
  }, null, 2));
  if (!report.success) process.exitCode = 1;
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  assertLocalMongoUri(options.uri);
  assertStage1DatabaseName(options.database);
  if (options.apply && !options.dryRunReport) throw new Error("--apply requires --dry-run-report=<dry-run.json> for the current local state");
  if (options.rollback && !options.backupDir) throw new Error("--rollback requires --backup-dir=<backup-folder>");
  const envReportBase = {
    generatedAt: new Date().toISOString(),
    tool: TOOL,
    environment: {
      host: new URL(options.uri).host,
      database: options.database,
      localDatabase: true,
      productionTouched: false,
    },
  };
  const client = new MongoClient(options.uri, { maxPoolSize: 5 });
  try {
    await client.connect();
    if (options.rollback) {
      await runRollback({ client, options, envReportBase });
      return;
    }
    const manifest = readJson(options.manifest, "manifest");
    const catalog = readJson(options.catalog, "catalog");
    const batches = readJson(options.batches, "batches");
    await runMigration({ client, options, manifest, catalog, batches, envReportBase });
  } finally {
    await client.close();
  }
}

run().catch(error => {
  console.error(errorMessage(error));
  process.exit(1);
});
