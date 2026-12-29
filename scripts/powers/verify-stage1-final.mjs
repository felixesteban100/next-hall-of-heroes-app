#!/usr/bin/env node
/**
 * Verify the final local test DB after Stage 1 R1-R6 against the pre-R1 state,
 * approved manifests, catalog, and preserved character assignments.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";
import { EJSON } from "bson";
import { canonicalActionJson } from "../../src/lib/power-action-validation.mjs";
import { assertLocalMongoUri, assertStage1DatabaseName } from "./local-db-guard.mjs";

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = /^--([^=]+)=(.*)$/.exec(arg);
  if (!match) throw new Error(`Unknown argument: ${arg}`);
  return [match[1], match[2]];
}));
const catalogDir = args["catalog-dir"];
if (!catalogDir) throw new Error("Missing --catalog-dir=<H3D test-results/p6-lore-catalog>");
const URI = "mongodb://127.0.0.1:27019";
const DB = "test";
const batchesDir = path.join(catalogDir, "batches");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}
function stripMongoId(doc) {
  const { _id: _ignored, ...rest } = doc;
  return rest;
}
function hashDoc(doc) {
  return sha256Text(canonicalActionJson(stripMongoId(doc)));
}
function sortById(items) {
  return [...items].sort((a, b) => Number(a.id) - Number(b.id));
}

const r1Summary = readJson(path.join(batchesDir, "R1", "safeguards-summary.json"));
const r1Dry = readJson(path.join(batchesDir, "R1", "dry-run.json"));
const backupDir = r1Summary.backups.test;
const preR1Powers = EJSON.parse(fs.readFileSync(path.join(backupDir, "powers.json"), "utf8"));
const catalog = readJson(path.join(catalogDir, "proposed-power-catalog.json"));
const stage2 = readJson(path.join(catalogDir, "implementation-manifest-stage2.json"));
const batches = readJson(path.join(catalogDir, "implementation-batches.json"));
const manifests = {};
const batchActionIds = new Set();
const batchPowerLevels = new Map();
for (const batchId of ["R1", "R2", "R3", "R4", "R5", "R6"]) {
  const manifest = readJson(path.join(batchesDir, `${batchId}.json`));
  manifests[batchId] = manifest;
  manifest.actions.forEach(action => batchActionIds.add(action.actionId));
  for (const [powerId, level] of Object.entries(manifest.powerLevels)) batchPowerLevels.set(Number(powerId), level);
}
const deferredIds = (batches.deferredBatches ?? []).flatMap(batch => batch.actionIds ?? []);
const pilotIds = batches.pilot?.actionIds ?? [];
const stage2Ids = stage2.actions.map(entry => entry.action.id);
assertLocalMongoUri(URI);
assertStage1DatabaseName(DB);

const client = new MongoClient(URI, { maxPoolSize: 5 });
let powers;
let characters;
try {
  await client.connect();
  powers = await client.db(DB).collection("powers").find({}).toArray();
  characters = await client.db(DB).collection("characters").find({}).toArray();
} finally {
  await client.close();
}

const errors = [];
const checks = {};
const powersById = new Map(powers.map(power => [power.id, power]));
const prePowersById = new Map(preR1Powers.map(power => [power.id, power]));
const catalogPowers = new Map(catalog.powers.map(power => [power.id, power]));

if (stage2Ids.length !== 204 || stage2.count !== 204) errors.push(`Stage 2 manifest must contain 204 actions, found ${stage2Ids.length}`);
if (deferredIds.length !== 4) errors.push(`Approved deferred D1 list must contain 4 actions, found ${deferredIds.length}`);
if (pilotIds.length !== 9) errors.push(`Approved pilot list must contain 9 actions, found ${pilotIds.length}`);
checks.powerCountIs110 = powers.length === 110;
checks.characterCountIs1404 = characters.length === 1404;
checks.actionCountIs427 = powers.reduce((sum, power) => sum + (power.actions?.length ?? 0), 0) === 427;
checks.power111Absent = !powersById.has(111);
if (!checks.powerCountIs110) errors.push(`power count ${powers.length}`);
if (!checks.characterCountIs1404) errors.push(`character count ${characters.length}`);
if (!checks.actionCountIs427) errors.push(`action count ${powers.reduce((sum, power) => sum + (power.actions?.length ?? 0), 0)}`);
if (!checks.power111Absent) errors.push("power 111 present");

// Verify the pre-R1 backup checksum and match it to the recorded pre-R1 dry-run hash.
const backupSums = fs.readFileSync(path.join(backupDir, "SHA256SUMS"), "utf8").split(/\r?\n/).filter(Boolean);
const backupExpected = new Map();
for (const line of backupSums) {
  const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
  if (match) backupExpected.set(match[2], match[1]);
}
const backupPowersSha = createHash("sha256").update(fs.readFileSync(path.join(backupDir, "powers.json"))).digest("hex");
const backupManifestSha = createHash("sha256").update(fs.readFileSync(path.join(backupDir, "manifest.json"))).digest("hex");
checks.preR1BackupChecksumValid = backupExpected.get("powers.json") === backupPowersSha
  && backupExpected.get("manifest.json") === backupManifestSha;
if (!checks.preR1BackupChecksumValid) errors.push("pre-R1 backup SHA256SUMS does not match backup files");
const sortedPreR1Powers = [...preR1Powers].sort((a, b) => Number(a.id) - Number(b.id));
const preR1FullPowersHash = sha256Text(canonicalActionJson(sortedPreR1Powers.map(power => ({ id: power.id, hash: hashDoc(power) }))));
checks.preR1BackupMatchesDryRunPowersHash = preR1FullPowersHash === r1Dry.hashes.fullPowersHash;
if (!checks.preR1BackupMatchesDryRunPowersHash) errors.push("pre-R1 backup powers hash differs from R1 dry-run report");
if (r1Dry.success !== true || r1Dry.batchId !== "R1") errors.push("R1 dry-run report is not a successful R1 dry run");

// All 328 pre-R1 actions (authentic pre-R1 backup) are preserved exactly.
let preservedActions = 0;
let preservedActionMismatches = 0;
let preR1PowersMissing = 0;
let powerCoreFieldsChanged = 0;
let untouchedPowersChanged = 0;
const allActionIds = new Set();
const duplicateActionIds = [];
for (const power of powers) {
  for (const action of power.actions ?? []) {
    if (action.id) {
      if (allActionIds.has(action.id)) duplicateActionIds.push(action.id);
      allActionIds.add(action.id);
    }
  }
}
for (const prePower of preR1Powers) {
  const current = powersById.get(prePower.id);
  if (!current) { preR1PowersMissing += 1; continue; }
  const currentCanon = (current.actions ?? []).map(canonicalActionJson);
  for (const action of prePower.actions ?? []) {
    if (!currentCanon.includes(canonicalActionJson(action))) {
      preservedActionMismatches += 1;
      errors.push(`power ${prePower.id}: pre-R1 action ${action.id ?? action.name} changed or removed`);
    } else {
      preservedActions += 1;
    }
  }
  const preOther = { ...prePower, actions: undefined, energyCost: undefined, cooldown: undefined };
  const curOther = { ...current, actions: undefined, energyCost: undefined, cooldown: undefined };
  if (canonicalActionJson(preOther) !== canonicalActionJson(curOther)) {
    powerCoreFieldsChanged += 1;
    errors.push(`power ${prePower.id}: core fields other than actions/energyCost/cooldown changed`);
  }
  if (!batchPowerLevels.has(prePower.id) && canonicalActionJson(stripMongoId(prePower)) !== canonicalActionJson(stripMongoId(current))) {
    untouchedPowersChanged += 1;
    errors.push(`power ${prePower.id}: power untouched by R1-R6 changed`);
  }
}
checks.preR1ActionsPreserved = preservedActions === r1Dry.countsBefore.actions && preservedActionMismatches === 0;
checks.preR1PowersAllPresent = preR1PowersMissing === 0;
checks.corePowerFieldsPreserved = powerCoreFieldsChanged === 0;
checks.untouchedPowersIdentical = untouchedPowersChanged === 0;
checks.noDuplicateActionIds = duplicateActionIds.length === 0;
if (duplicateActionIds.length) errors.push(`duplicate action ids: ${duplicateActionIds.join(", ")}`);

// Every R1-R6 approved action is present exactly once with approved content.
let allBatchActionsPresent = true;
let newActionCount = 0;
for (const batchId of Object.keys(manifests)) {
  for (const entry of manifests[batchId].actions) {
    let matches = 0;
    for (const power of powers) {
      for (const action of power.actions ?? []) {
        if (action.id === entry.actionId) {
          matches += 1;
          if (power.id !== entry.powerId || canonicalActionJson(action) !== canonicalActionJson(entry.action)) {
            allBatchActionsPresent = false;
            errors.push(`${entry.actionId}: content or parent power differs from approved batch manifest`);
          }
        }
      }
    }
    if (matches !== 1) {
      allBatchActionsPresent = false;
      errors.push(`${entry.actionId}: found ${matches} times`);
    }
  }
}
const preActionIds = new Set();
for (const power of preR1Powers) for (const action of power.actions ?? []) if (action.id) preActionIds.add(action.id);
for (const id of allActionIds) if (!preActionIds.has(id)) newActionCount += 1;
checks.all99BatchActionsPresentExactlyOnce = allBatchActionsPresent;
checks.only99NewActionIds = newActionCount === 99 && [...batchActionIds].every(id => allActionIds.has(id));
if (!checks.only99NewActionIds) errors.push(`new action id count ${newActionCount}, approved batch ids ${batchActionIds.size}`);

// D1 and Stage 2 remain absent.
const presentDeferred = deferredIds.filter(id => allActionIds.has(id));
const presentStage2 = stage2Ids.filter(id => allActionIds.has(id));
checks.noDeferredD1Actions = presentDeferred.length === 0;
checks.noStage2Actions = presentStage2.length === 0;
if (presentDeferred.length) errors.push(`D1 actions present: ${presentDeferred.join(", ")}`);
if (presentStage2.length) errors.push(`Stage 2 actions present: ${presentStage2.slice(0, 10).join(", ")}`);

// Parent balance values match approved catalog for every touched power.
let parentLevelsMatch = true;
for (const [powerId, level] of batchPowerLevels.entries()) {
  const current = powersById.get(powerId);
  if (!current || current.energyCost !== level.energyCost || current.cooldown !== level.cooldown) {
    parentLevelsMatch = false;
    errors.push(`power ${powerId}: parent levels ${current?.energyCost}/${current?.cooldown} expected ${level.energyCost}/${level.cooldown}`);
  }
}
checks.parentLevelsMatchCatalog = parentLevelsMatch;

// Final action order matches approved catalog order filtered to existing + R1-R6 actions.
let catalogOrderMatches = true;
for (const power of powers) {
  const catalogPower = catalogPowers.get(power.id);
  if (!catalogPower) { catalogOrderMatches = false; continue; }
  const present = new Set();
  for (const action of power.actions ?? []) present.add(action.id ?? `legacy:${canonicalActionJson(action)}`);
  const expectedLabels = [];
  for (const action of catalogPower.actions ?? []) {
    const key = action.id ?? `legacy:${canonicalActionJson(action)}`;
    if (present.has(key)) expectedLabels.push(action.id ?? action.name);
  }
  const actualLabels = (power.actions ?? []).map(action => action.id ?? action.name);
  if (canonicalActionJson(actualLabels) !== canonicalActionJson(expectedLabels)) {
    catalogOrderMatches = false;
    errors.push(`power ${power.id}: action order differs from approved catalog order`);
  }
}
checks.catalogOrderMatches = catalogOrderMatches;

// Character assignment preservation across all R1-R6 (same hash as pre-R1 dry-run).
const sortedChars = sortById(characters);
const fullCharactersHash = sha256Text(canonicalActionJson(sortedChars.map(character => ({ id: character.id, hash: hashDoc(character) }))));
checks.characterHashUnchangedFromPreR1 = fullCharactersHash === r1Dry.hashes.fullCharactersHash;
if (!checks.characterHashUnchangedFromPreR1) errors.push("character collection hash changed since pre-R1");

// Grab and Throw still present under power 15 with its balance override.
const power15 = powersById.get(15);
const grab = power15?.actions?.find(action => action.id === "grab-and-throw");
checks.grabThrowStillOnPower15 = Boolean(grab);
checks.grabThrowBalancePreserved = canonicalActionJson(grab?.balance) === canonicalActionJson({ damage: 65, energyCost: 22, cooldownSeconds: 4 });
if (!checks.grabThrowStillOnPower15) errors.push("Grab and Throw missing from power 15");
if (!checks.grabThrowBalancePreserved) errors.push("Grab and Throw balance changed");

const report = {
  generatedAt: new Date().toISOString(),
  database: { uriHost: "127.0.0.1:27019", database: DB, localOnly: true, productionTouched: false },
  preR1Backup: backupDir,
  counts: {
    powers: powers.length,
    characters: characters.length,
    actions: powers.reduce((sum, power) => sum + (power.actions?.length ?? 0), 0),
    preservedPreR1Actions: preservedActions,
    newR1ToR6Actions: newActionCount,
    powersWithNewActions: batchPowerLevels.size,
  },
  checks,
  errors,
  success: errors.length === 0,
};
const reportPath = path.join(batchesDir, "final-db-verification.json");
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.success) process.exitCode = 1;
