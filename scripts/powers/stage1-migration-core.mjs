/**
 * Pure Stage 1 migration validation rules. No MongoDB or BSON imports.
 * Used by migrate-lore-batch.mjs and the offline self-test.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  canonicalActionJson,
  validatePowerActionsPatch,
} from "../../src/lib/power-action-validation.mjs";

export const GRAB_ACTION_ID = "grab-and-throw";
export const APPROVED_GRAB_BALANCE = { damage: 65, energyCost: 22, cooldownSeconds: 4 };

export function fileDigest(filePath) {
  return createHash("sha256").update(fs.readFileSync(path.resolve(filePath))).digest("hex");
}

export function validateDryRunReport({
  dryReport,
  manifest,
  hashesBefore,
  manifestSha256,
  catalogSha256,
  batchesSha256,
  database,
  host,
}) {
  const errors = [];
  if (!dryReport) {
    errors.push("Missing --dry-run-report=<dry-run.json> for the current local state");
    return { errors, expectedPreImageHash: null };
  }
  const expectedPreImageHash = dryReport.preImageHash ?? null;
  if (dryReport.success !== true) errors.push("Dry-run report is not a successful dry-run report");
  if (dryReport.mode !== "dry-run") errors.push(`Dry-run report mode is ${dryReport.mode}, expected dry-run`);
  if (dryReport.batchId !== manifest.batchId) errors.push(`Dry-run report batch ${dryReport.batchId} differs from manifest batch ${manifest.batchId}`);
  if (!database) errors.push("Missing target database for dry-run report validation");
  else if (dryReport.environment?.database !== database) {
    errors.push(`Dry-run report database ${dryReport.environment?.database} differs from target database ${database}`);
  }
  if (!host) errors.push("Missing target host for dry-run report validation");
  else if (dryReport.environment?.host !== host) {
    errors.push(`Dry-run report host ${dryReport.environment?.host} differs from target host ${host}`);
  }
  if (dryReport.manifest?.sha256 !== manifestSha256) errors.push("Manifest changed since dry-run report; run a fresh dry-run before apply");
  if (dryReport.catalog?.sha256 !== catalogSha256) errors.push("Catalog changed since dry-run report; run a fresh dry-run before apply");
  if (dryReport.batches?.sha256 !== batchesSha256) errors.push("Approved batches file changed since dry-run report; run a fresh dry-run before apply");
  if (!expectedPreImageHash) errors.push("Dry-run report does not contain preImageHash");
  else {
    if (dryReport.hashes?.preImageHash !== expectedPreImageHash) {
      errors.push("Dry-run report preImageHash does not match hashes.preImageHash");
    }
    if (expectedPreImageHash !== hashesBefore?.preImageHash) {
      errors.push(`Concurrent change detected: stored pre-image hash ${hashesBefore?.preImageHash} differs from dry-run report hash ${expectedPreImageHash}`);
    }
  }
  return { errors, expectedPreImageHash };
}

export function validateManifest(manifest, catalog, batches, sourceFiles, stage2Manifest) {
  const errors = [];
  const batchId = manifest.batchId;
  if (!/^R[1-6]$/.test(String(batchId))) errors.push(`invalid batch id ${batchId}`);
  if (manifest.meta?.batchId !== batchId) errors.push("manifest meta.batchId mismatch");
  const sourceHashes = manifest.meta?.source ?? {};
  for (const [key, filePath] of Object.entries(sourceFiles)) {
    const expected = sourceHashes[key]?.sha256;
    if (!expected) errors.push(`manifest meta.source.${key}.sha256 is missing`);
    else if (expected !== fileDigest(filePath)) errors.push(`manifest meta.source.${key}.sha256 does not match the current source file`);
  }
  const approvedBatch = (batches.remainingBatches ?? []).find(batch => batch.id === batchId);
  if (!approvedBatch) errors.push(`${batchId} is not an approved remaining Stage 1 batch`);
  const actions = Array.isArray(manifest.actions) ? manifest.actions : [];
  if (!actions.length) errors.push("manifest has no actions");
  const counts = manifest.meta?.counts ?? {};
  if (actions.length !== counts.actionsInBatch) errors.push(`action count ${actions.length} differs from meta ${counts.actionsInBatch}`);
  if (![counts.actionCountBefore, counts.actionCountAfter, counts.actionsInBatch, counts.powersInBatch, counts.expectedPowerCount, counts.expectedCharacterCount].every(Number.isInteger)) {
    errors.push("manifest meta.counts contains non-integer values");
  }
  if (counts.actionCountAfter !== counts.actionCountBefore + actions.length) {
    errors.push("manifest action count arithmetic does not match actionsInBatch");
  }
  if (counts.existingActionsPreserved !== counts.actionCountBefore) errors.push("manifest existingActionsPreserved differs from actionCountBefore");
  const approvedIds = approvedBatch?.actionIds ?? [];
  const manifestIds = actions.map(entry => entry.actionId);
  if (canonicalActionJson(manifestIds) !== canonicalActionJson(approvedIds)) {
    errors.push(`${batchId} action ids/order do not match approved implementation-batches.json`);
  }
  if (canonicalActionJson(manifest.approvedActionIds ?? null) !== canonicalActionJson(approvedIds)) {
    errors.push(`${batchId} approvedActionIds does not match the approved batch action order`);
  }
  const pilotIds = new Set(batches.pilot?.actionIds ?? []);
  const deferredIds = new Set((batches.deferredBatches ?? []).flatMap(batch => batch.actionIds ?? []));
  const stage2Ids = new Set((stage2Manifest?.actions ?? []).map(entry => entry.action?.id).filter(Boolean));
  if (pilotIds.size !== 9) errors.push(`expected 9 approved pilot action ids, found ${pilotIds.size}`);
  if (deferredIds.size !== 4) errors.push(`expected 4 deferred D1 action ids, found ${deferredIds.size}`);
  if (stage2Ids.size !== 204 || stage2Ids.size !== stage2Manifest?.count) errors.push(`expected 204 Stage 2 action ids, found ${stage2Ids.size}`);
  for (const id of pilotIds) if (deferredIds.has(id) || stage2Ids.has(id)) errors.push(`forbidden action group overlap: ${id}`);
  for (const id of deferredIds) if (stage2Ids.has(id)) errors.push(`forbidden action group overlap: ${id}`);
  const forbiddenList = Array.isArray(manifest.forbiddenActionIds) ? manifest.forbiddenActionIds : [];
  const forbidden = new Set(forbiddenList);
  if (forbiddenList.length !== forbidden.size) errors.push("manifest forbiddenActionIds contains duplicate ids");
  const expectedForbidden = new Set([...pilotIds, ...deferredIds, ...stage2Ids]);
  if (forbidden.size !== expectedForbidden.size) errors.push(`manifest forbiddenActionIds count ${forbidden.size} differs from approved ${expectedForbidden.size}`);
  for (const id of expectedForbidden) if (!forbidden.has(id)) errors.push(`manifest forbiddenActionIds is missing ${id}`);
  for (const id of forbidden) if (!expectedForbidden.has(id)) errors.push(`manifest forbiddenActionIds has unexpected id ${id}`);
  const catalogPowers = new Map((catalog.powers ?? []).map(power => [power.id, power]));
  const seen = new Set();
  for (const entry of actions) {
    const aid = entry.actionId;
    if (seen.has(aid)) errors.push(`duplicate action id ${aid}`);
    seen.add(aid);
    if (forbidden.has(aid)) errors.push(`${aid} is forbidden in R1-R6 (D1/Stage2/pilot)`);
    const action = entry.action;
    if (!action || typeof action !== "object") { errors.push(`${aid}: missing action object`); continue; }
    if (action.id !== aid) errors.push(`${aid}: action.id ${action.id} differs`);
    if (action.name !== entry.actionName) errors.push(`${aid}: action name differs`);
    if ((action.execution?.behaviorId ?? null) !== (entry.behaviorId ?? null)) errors.push(`${aid}: behaviorId differs`);
    const strict = validatePowerActionsPatch([action], []).error;
    if (strict) errors.push(`${aid}: strict validator rejected action: ${strict}`);
    const catalogPower = catalogPowers.get(entry.powerId);
    const catalogAction = catalogPower?.actions?.find(candidate => candidate.id === aid);
    if (!catalogPower || !catalogAction) { errors.push(`${aid}: missing from catalog power ${entry.powerId}`); continue; }
    if (canonicalActionJson(catalogAction) !== canonicalActionJson(action)) {
      errors.push(`${aid}: manifest action differs from proposed catalog action`);
    }
    const catalogIndex = catalogPower.actions.findIndex(candidate => candidate.id === aid);
    if (entry.catalogIndex !== catalogIndex) errors.push(`${aid}: catalogIndex mismatch`);
    const approvedRow = approvedBatch?.actions?.find(row => row.actionId === aid);
    if (!approvedRow || approvedRow.powerId !== entry.powerId) {
      errors.push(`${aid}: not approved under power ${entry.powerId}`);
    } else {
      if ((approvedRow.behaviorId ?? null) !== (entry.behaviorId ?? null)) errors.push(`${aid}: approved behaviorId differs`);
      if (approvedRow.actionName !== entry.actionName) errors.push(`${aid}: approved actionName differs`);
    }
  }
  const powerIds = [...new Set(actions.map(entry => entry.powerId))].sort((a, b) => a - b);
  if (counts.powersInBatch !== powerIds.length) errors.push(`power count ${powerIds.length} differs from meta ${counts.powersInBatch}`);
  const approvedPowerIds = [...new Set(approvedBatch?.powerIds ?? [])].sort((a, b) => a - b);
  if (canonicalActionJson(powerIds) !== canonicalActionJson(approvedPowerIds)) {
    errors.push("manifest power ids do not match approved batch powerIds");
  }
  if (canonicalActionJson(manifest.approvedPowerIds ?? null) !== canonicalActionJson(approvedPowerIds)) {
    errors.push("manifest approvedPowerIds does not match approved batch powerIds");
  }
  const levels = manifest.powerLevels ?? {};
  const levelKeys = Object.keys(levels).map(Number).sort((a, b) => a - b);
  if (canonicalActionJson(levelKeys) !== canonicalActionJson(powerIds)) errors.push("manifest powerLevels keys do not match batch powers");
  for (const powerId of powerIds) {
    const level = levels[String(powerId)];
    const catalogPower = catalogPowers.get(powerId);
    if (!level || !catalogPower) { errors.push(`power ${powerId}: missing power level data`); continue; }
    if (level.energyCost !== catalogPower.energyCost || level.cooldown !== catalogPower.cooldown) {
      errors.push(`power ${powerId}: manifest parent levels differ from proposed catalog`);
    }
    if (typeof level.energyCost !== "number" || !Number.isFinite(level.energyCost) || level.energyCost < 0) {
      errors.push(`power ${powerId}: invalid energyCost`);
    }
    if (typeof level.cooldown !== "number" || !Number.isFinite(level.cooldown) || level.cooldown <= 0) {
      errors.push(`power ${powerId}: invalid cooldown`);
    }
  }
  return { errors, powerIds, catalogPowers, approvedBatch, forbidden, pilotIds, deferredIds, stage2Ids, batchIds: seen };
}

export function catalogActionMatchesExisting(existing, catalogAction) {
  if (canonicalActionJson(existing) === canonicalActionJson(catalogAction)) return true;
  // The approved pilot added one explicit balance override to Grab and Throw.
  if (existing?.id === GRAB_ACTION_ID && existing.balance && !catalogAction.balance) {
    if (canonicalActionJson(existing.balance) !== canonicalActionJson(APPROVED_GRAB_BALANCE)) return false;
    const stripped = { ...existing, balance: undefined };
    return canonicalActionJson(stripped) === canonicalActionJson(catalogAction);
  }
  return false;
}
