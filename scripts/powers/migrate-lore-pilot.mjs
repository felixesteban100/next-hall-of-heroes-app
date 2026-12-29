#!/usr/bin/env node
/**
 * P6 lore-catalog pilot migration tool (local-only pilot implementation).
 *
 * Default mode is a read-only dry run. Writes require --apply, an explicit
 * --uri and (for this local pilot) --local-retirement. Rollback is driven by a
 * verified backup created by --apply.
 *
 * Usage:
 *   node scripts/powers/migrate-lore-pilot.mjs \
 *     --uri=mongodb://127.0.0.1:27019 --manifest=<pilot-batch.json> \
 *     --catalog=<proposed-power-catalog.json> --baseline-snapshot=<snapshot.json> \
 *     --local-retirement --report=<dry-run-report.json>
 *
 *   node scripts/powers/migrate-lore-pilot.mjs ... --apply \
 *     [--backup-dir=<outside-repo-folder>] [--dry-run-report=<dry-run-report.json>]
 *
 *   node scripts/powers/migrate-lore-pilot.mjs --rollback --uri=... \
 *     --backup-dir=<backup-folder> --report=<rollback-report.json>
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { EJSON } from "bson";
import {
  canonicalActionJson,
  validateActionBalance,
  validatePowerActionsPatch,
} from "../../src/lib/power-action-validation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PILOT_POWER_IDS = [5, 15, 18, 28, 50, 71, 92];
const GRAB_ACTION_ID = "grab-and-throw";
const SOURCE_POWER_ID = 111;
const TARGET_GRAB_POWER_ID = 15;
const TARGET_CHARACTER_IDS = [156, 332, 644, 659];
const EXPECTED_BALANCE = { damage: 65, energyCost: 22, cooldownSeconds: 4 };
const EXPECTED_PARENT_VALUES = {
  5: { energyCost: 24, cooldown: 11 },
  15: { energyCost: 18, cooldown: 8 },
  18: { energyCost: 10, cooldown: 6 },
  28: { energyCost: 18, cooldown: 7 },
  50: { energyCost: 16, cooldown: 8 },
  71: { energyCost: 20, cooldown: 8 },
  92: { energyCost: 14, cooldown: 6 },
};

function parseArgs(argv) {
  const options = {
    apply: false,
    rollback: false,
    uri: null,
    database: "test",
    manifest: null,
    catalog: null,
    baselineSnapshot: null,
    backupDir: null,
    report: null,
    dryRunReport: null,
    localRetirement: false,
    allowRemote: false,
  };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--rollback") options.rollback = true;
    else if (arg === "--local-retirement") options.localRetirement = true;
    else if (arg === "--allow-remote") options.allowRemote = true;
    else if (arg.startsWith("--uri=")) options.uri = arg.slice("--uri=".length);
    else if (arg.startsWith("--database=")) options.database = arg.slice("--database=".length);
    else if (arg.startsWith("--manifest=")) options.manifest = arg.slice("--manifest=".length);
    else if (arg.startsWith("--catalog=")) options.catalog = arg.slice("--catalog=".length);
    else if (arg.startsWith("--baseline-snapshot=")) options.baselineSnapshot = arg.slice("--baseline-snapshot=".length);
    else if (arg.startsWith("--backup-dir=")) options.backupDir = arg.slice("--backup-dir=".length);
    else if (arg.startsWith("--report=")) options.report = arg.slice("--report=".length);
    else if (arg.startsWith("--dry-run-report=")) options.dryRunReport = arg.slice("--dry-run-report=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.apply && options.rollback) throw new Error("Choose either --apply or --rollback, not both.");
  return options;
}

function isLocalHost(uri) {
  try {
    const host = new URL(uri).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function readJson(filePath, label) {
  return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
}

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}

function sha256File(filePath) {
  return sha256Text(fs.readFileSync(filePath));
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

function hashValue(value) {
  return sha256Text(canonicalActionJson(value));
}

function fileDigest(filePath) {
  return sha256File(path.resolve(filePath));
}

function sortById(items) {
  return [...items].sort((a, b) => Number(a.id) - Number(b.id));
}

function computeStateHashes(allPowers, allCharacters) {
  const powers = sortById(allPowers);
  const characters = sortById(allCharacters);
  const powerHashes = Object.fromEntries(powers.map(power => [String(power.id), hashDoc(power)]));
  const affectedCharacterHashes = Object.fromEntries(
    characters.filter(character => TARGET_CHARACTER_IDS.includes(character.id))
      .map(character => [String(character.id), hashDoc(character)]),
  );
  const fullPowersHash = hashValue(powers.map(power => ({ id: power.id, hash: powerHashes[String(power.id)] })));
  const fullCharactersHash = hashValue(characters.map(character => ({ id: character.id, hash: hashDoc(character) })));
  return {
    preImageHash: hashValue({
      fullPowersHash,
      fullCharactersHash,
      powerCount: powers.length,
      characterCount: characters.length,
      affectedCharactersHash: hashValue(affectedCharacterHashes),
    }),
    fullPowersHash,
    fullCharactersHash,
    powerHashes,
    affectedCharacterHashes,
    counts: {
      powers: powers.length,
      characters: characters.length,
      actions: powers.reduce((sum, power) => sum + (Array.isArray(power.actions) ? power.actions.length : 0), 0),
    },
  };
}

function hasTargetPowerReference(reference, powerId = SOURCE_POWER_ID) {
  if (typeof reference === "number") return reference === powerId;
  if (reference && typeof reference === "object") {
    return Number(reference.id) === powerId || Number(reference.powerId) === powerId;
  }
  return false;
}

function normalizeCharacterLists(character) {
  const powers = Array.isArray(character.powers) ? character.powers : [];
  const hasPowerRefs = Object.prototype.hasOwnProperty.call(character, "powerRefs");
  const powerRefs = hasPowerRefs && Array.isArray(character.powerRefs) ? character.powerRefs : null;
  return { powers, hasPowerRefs, powerRefs };
}

function validatePilotManifest(pilot, catalog) {
  const errors = [];
  const actions = Array.isArray(pilot.pilotActions) ? pilot.pilotActions : [];
  if (actions.length !== 9) errors.push(`pilot manifest must contain exactly 9 actions, found ${actions.length}`);
  const newActions = actions.filter(action => action.actionId !== GRAB_ACTION_ID);
  const grabActions = actions.filter(action => action.actionId === GRAB_ACTION_ID);
  if (newActions.length !== 8) errors.push(`pilot manifest must contain exactly 8 new actions, found ${newActions.length}`);
  if (grabActions.length !== 1) errors.push(`pilot manifest must contain exactly 1 integrated Grab and Throw action, found ${grabActions.length}`);
  if (grabActions[0]?.powerId !== TARGET_GRAB_POWER_ID) errors.push("Grab and Throw must target power 15");
  const powerIds = [...new Set(actions.map(action => action.powerId))].sort((a, b) => a - b);
  if (JSON.stringify(powerIds) !== JSON.stringify(PILOT_POWER_IDS)) {
    errors.push(`pilot power ids ${powerIds.join(",")} do not match approved [${PILOT_POWER_IDS.join(",")}]`);
  }
  const catalogPowers = new Map((catalog.powers ?? []).map(power => [power.id, power]));
  const desiredByPower = new Map(PILOT_POWER_IDS.map(id => [id, []]));
  const seenActionIds = new Set();
  const pilotNewActionIds = [];
  for (const entry of newActions) {
    const action = entry.action;
    if (!action || typeof action !== "object") { errors.push(`${entry.actionId}: missing action object`); continue; }
    if (entry.actionId !== action.id) errors.push(`action id mismatch: manifest row ${entry.actionId} vs action ${action.id}`);
    if (seenActionIds.has(action.id)) errors.push(`duplicate action id in pilot manifest: ${action.id}`);
    seenActionIds.add(action.id);
    pilotNewActionIds.push(action.id);
    const strictError = validatePowerActionsPatch([action], []).error;
    if (strictError) errors.push(`${action.id}: strict validation failed: ${strictError}`);
    const catalogPower = catalogPowers.get(entry.powerId);
    const catalogAction = catalogPower?.actions?.find(candidate => candidate.id === action.id);
    if (!catalogPower || !catalogAction) {
      errors.push(`${action.id}: not found in proposed catalog power ${entry.powerId}`);
    } else if (canonicalActionJson(catalogAction) !== canonicalActionJson(action)) {
      errors.push(`${action.id}: pilot manifest action differs from proposed catalog action`);
    }
    const expectedParent = EXPECTED_PARENT_VALUES[entry.powerId];
    if (!expectedParent) {
      errors.push(`${action.id}: unexpected pilot power ${entry.powerId}`);
    } else {
      if (entry.proposedPowerEnergyCost !== expectedParent.energyCost || entry.proposedPowerCooldown !== expectedParent.cooldown) {
        errors.push(`${action.id}: parent values do not match approved pilot parent values`);
      }
      if (catalogPower.energyCost !== expectedParent.energyCost || catalogPower.cooldown !== expectedParent.cooldown) {
        errors.push(`power ${entry.powerId}: proposed catalog parent values do not match approved pilot values`);
      }
    }
    const catalogIndex = catalogPower?.actions?.findIndex(candidate => candidate.id === action.id) ?? -1;
    if (catalogIndex >= 0) desiredByPower.get(entry.powerId).push({ kind: "new-stage1", action, catalogIndex });
  }
  for (const [powerId, list] of desiredByPower.entries()) {
    list.sort((a, b) => a.catalogIndex - b.catalogIndex);
  }
  const grabEntry = grabActions[0];
  if (grabEntry) {
    const baseGrab = grabEntry.action;
    const catalogPower = catalogPowers.get(TARGET_GRAB_POWER_ID);
    const catalogGrab = catalogPower?.actions?.find(candidate => candidate.id === GRAB_ACTION_ID);
    if (!baseGrab || !catalogGrab) {
      errors.push("Grab and Throw baseline action missing from pilot manifest or proposed catalog");
    } else {
      if (canonicalActionJson(baseGrab) !== canonicalActionJson(catalogGrab)) errors.push("Grab and Throw manifest action differs from proposed catalog action");
      const manifestBalance = grabEntry.expected?.balanceOverrideRequired;
      if (canonicalActionJson(manifestBalance) !== canonicalActionJson(EXPECTED_BALANCE)) {
        errors.push(`Grab and Throw manifest override differs from approved ${JSON.stringify(EXPECTED_BALANCE)}`);
      }
      const balanceError = validateActionBalance(EXPECTED_BALANCE);
      if (balanceError) errors.push(`approved Grab and Throw balance invalid: ${balanceError}`);
      const catalogIndex = catalogPower.actions.findIndex(candidate => candidate.id === GRAB_ACTION_ID);
      desiredByPower.get(TARGET_GRAB_POWER_ID).unshift({
        kind: "integrated-existing-from-111",
        baseAction: baseGrab,
        action: { ...baseGrab, balance: { ...EXPECTED_BALANCE } },
        catalogIndex,
      });
      for (const list of desiredByPower.values()) list.sort((a, b) => a.catalogIndex - b.catalogIndex);
    }
  }
  const forbiddenPilotIds = [
    ...(pilot.deferredMultiHit?.actionIds ?? []),
    "p44-feral-flurry", "p47-saber-flurry", "p88-biting-swarm", "p99-blade-tempo",
  ];
  for (const id of forbiddenPilotIds) {
    if (desiredByPower.get(44)?.some(item => item.action.id === id) || seenActionIds.has(id)) {
      errors.push(`deferred multi-hit action ${id} must not be in the pilot batch`);
    }
  }
  return {
    errors,
    desiredByPower,
    pilotNewActionIds,
    grab: {
      baseAction: grabEntry?.action ?? null,
      balance: EXPECTED_BALANCE,
      targetAction: grabEntry?.action ? { ...grabEntry.action, balance: { ...EXPECTED_BALANCE } } : null,
    },
    parentValues: EXPECTED_PARENT_VALUES,
  };
}

function validateBaselineSnapshot(baseline, currentPowers, currentCharacters, pilotSetup, localRetirement) {
  const errors = [];
  const baselinePowers = baseline?.data?.powers;
  const baselineCharacters = baseline?.data?.characters;
  if (!Array.isArray(baselinePowers) || baselinePowers.length !== 111) {
    return ["baseline snapshot must contain 111 local powers"];
  }
  if (!Array.isArray(baselineCharacters) || baselineCharacters.length !== 1404) {
    return ["baseline snapshot must contain 1404 characters"];
  }
  const currentPowersById = new Map(currentPowers.map(power => [power.id, power]));
  const baselinePowersById = new Map(baselinePowers.map(power => [power.id, power]));
  const desiredByPower = pilotSetup.desiredByPower;
  for (const baselinePower of baselinePowers) {
    const current = currentPowersById.get(baselinePower.id);
    if (baselinePower.id === SOURCE_POWER_ID && localRetirement && !current) continue; // already retired (idempotent re-run)
    if (!current) { errors.push(`baseline power ${baselinePower.id} is missing from the target database`); continue; }
    if (baselinePower.id === SOURCE_POWER_ID) {
      if (localRetirement && canonicalDoc(current) !== canonicalDoc(baselinePower)) {
        errors.push("power 111 differs from the approved baseline snapshot; refusing local retirement");
      }
      if (!localRetirement && canonicalDoc(current) !== canonicalDoc(baselinePower)) {
        errors.push("power 111 differs from the approved baseline snapshot");
      }
      continue;
    }
    if (PILOT_POWER_IDS.includes(baselinePower.id)) {
      const baseActions = Array.isArray(baselinePower.actions) ? baselinePower.actions : [];
      const currentActions = Array.isArray(current.actions) ? current.actions : [];
      if (currentActions.length < baseActions.length) {
        errors.push(`power ${baselinePower.id}: baseline legacy prefix is missing`);
        continue;
      }
      for (let index = 0; index < baseActions.length; index += 1) {
        if (canonicalActionJson(currentActions[index]) !== canonicalActionJson(baseActions[index])) {
          errors.push(`power ${baselinePower.id}: legacy action ${index + 1} differs from approved baseline`);
          break;
        }
      }
      const desired = desiredByPower.get(baselinePower.id) ?? [];
      const trailing = currentActions.slice(baseActions.length);
      if (trailing.length > desired.length) {
        errors.push(`power ${baselinePower.id}: has unexpected extra actions beyond the pilot batch`);
      } else {
        for (let index = 0; index < trailing.length; index += 1) {
          if (canonicalActionJson(trailing[index]) !== canonicalActionJson(desired[index].action)) {
            errors.push(`power ${baselinePower.id}: existing migrated action ${index + 1} conflicts with the pilot manifest`);
            break;
          }
        }
      }
    } else if (canonicalDoc(current) !== canonicalDoc(baselinePower)) {
      errors.push(`power ${baselinePower.id}: non-pilot power differs from approved baseline`);
    }
  }
  const currentCharactersById = new Map(currentCharacters.map(character => [character.id, character]));
  const baselineCharactersById = new Map(baselineCharacters.map(character => [character.id, character]));
  if (currentCharacters.length !== baselineCharacters.length) {
    errors.push(`character count ${currentCharacters.length} differs from baseline ${baselineCharacters.length}`);
  }
  for (const characterId of TARGET_CHARACTER_IDS) {
    const baselineCharacter = baselineCharactersById.get(characterId);
    const current = currentCharactersById.get(characterId);
    if (!baselineCharacter || !current) { errors.push(`target character ${characterId} missing from baseline or target`); continue; }
    const baselineRefs = Array.isArray(baselineCharacter.powerRefs) ? baselineCharacter.powerRefs : baselineCharacter.powers;
    const baselineWithout111 = (Array.isArray(baselineRefs) ? baselineRefs : []).filter(ref => !hasTargetPowerReference(ref));
    const lists = normalizeCharacterLists(current);
    const currentRefs = lists.hasPowerRefs ? lists.powers : lists.powers;
    const matchesBaseline = canonicalActionJson(currentRefs) === canonicalActionJson(baselineRefs);
    const matchesRetired = localRetirement && canonicalActionJson(currentRefs) === canonicalActionJson(baselineWithout111)
      && (!lists.hasPowerRefs || canonicalActionJson(lists.powerRefs) === canonicalActionJson(baselineWithout111));
    if (!matchesBaseline && !matchesRetired) {
      errors.push(`character ${characterId}: raw power references differ from approved baseline`);
    }
  }
  const baselineIds = new Set(baselinePowers.map(power => power.id));
  for (const current of currentPowers) {
    if (!baselineIds.has(current.id)) errors.push(`unexpected power ${current.id} exists outside the approved baseline`);
  }
  return errors;
}

function analyzeMigration({ currentPowers, currentCharacters, pilotSetup, localRetirement }) {
  const errors = [];
  const powersById = new Map(currentPowers.map(power => [power.id, power]));
  const charactersById = new Map(currentCharacters.map(character => [character.id, character]));
  const powerPlans = [];
  const counts = {
    actionsToInsert: 0,
    actionsSkipped: 0,
    powersToUpdateActions: 0,
    powerFieldsToUpdate: 0,
    powersAlreadyEqual: 0,
    charactersToClean: 0,
    power111Retire: 0,
  };
  for (const powerId of PILOT_POWER_IDS) {
    const current = powersById.get(powerId);
    if (!current) { errors.push(`pilot power ${powerId} is missing`); continue; }
    const desired = pilotSetup.desiredByPower.get(powerId) ?? [];
    const currentActions = Array.isArray(current.actions) ? current.actions : [];
    // The caller validates the baseline legacy prefix separately. Here we detect
    // how many desired actions are already present at the tail (idempotency).
    // Baseline validation guarantees the legacy prefix and that any trailing
    // actions are a prefix of desiredByPower. Count that trailing prefix from
    // the end of the known desired list, in order.
    const desiredPrefix = [];
    for (const item of desired) {
      const found = currentActions.some(action => canonicalActionJson(action) === canonicalActionJson(item.action));
      if (!found) break;
      desiredPrefix.push(item);
    }
    const desiredAlready = desiredPrefix.length;
    const nextActions = [...currentActions];
    const toInsert = desired.slice(desiredAlready);
    for (const item of toInsert) {
      const sameId = nextActions.find(action => action.id === item.action.id);
      if (sameId) {
        errors.push(`power ${powerId}: conflicting action id ${item.action.id}`);
        continue;
      }
      const sameName = nextActions.find(action => typeof action.name === "string"
        && action.name.trim().toLowerCase() === item.action.name.trim().toLowerCase());
      if (sameName) {
        errors.push(`power ${powerId}: action name conflict for "${item.action.name}"`);
        continue;
      }
      nextActions.push(item.action);
      counts.actionsToInsert += 1;
    }
    counts.actionsSkipped += desiredAlready;
    const expectedValues = pilotSetup.parentValues[powerId];
    const nextEnergyCost = current.energyCost === undefined ? expectedValues.energyCost : current.energyCost;
    const nextCooldown = current.cooldown === undefined ? expectedValues.cooldown : current.cooldown;
    if (current.energyCost !== undefined && current.energyCost !== expectedValues.energyCost) {
      errors.push(`power ${powerId}: energyCost conflict (stored ${current.energyCost}, expected ${expectedValues.energyCost})`);
    }
    if (current.cooldown !== undefined && current.cooldown !== expectedValues.cooldown) {
      errors.push(`power ${powerId}: cooldown conflict (stored ${current.cooldown}, expected ${expectedValues.cooldown})`);
    }
    if (current.energyCost === undefined) counts.powerFieldsToUpdate += 1;
    if (current.cooldown === undefined) counts.powerFieldsToUpdate += 1;
    const actionsChanged = nextActions.length !== currentActions.length || canonicalActionJson(nextActions) !== canonicalActionJson(currentActions);
    const fieldsChanged = nextEnergyCost !== current.energyCost || nextCooldown !== current.cooldown;
    if (actionsChanged) counts.powersToUpdateActions += 1;
    if (!actionsChanged && !fieldsChanged) counts.powersAlreadyEqual += 1;
    if (!errors.length) {
      const shared = validatePowerActionsPatch(nextActions, currentActions);
      if (!shared.ok) errors.push(`power ${powerId}: shared validator rejected planned actions: ${shared.error}`);
    }
    powerPlans.push({
      powerId,
      currentDoc: current,
      nextActions,
      nextEnergyCost,
      nextCooldown,
      actionsChanged,
      fieldsChanged,
      insertedActionIds: toInsert.map(item => item.action.id),
      skippedActionIds: desiredPrefix.map(item => item.action.id),
    });
  }
  const power15Plan = powerPlans.find(plan => plan.powerId === TARGET_GRAB_POWER_ID);
  let retirePower111 = false;
  if (localRetirement) {
    const current111 = powersById.get(SOURCE_POWER_ID);
    const grabDesired = pilotSetup.grab.targetAction;
    if (current111) {
      const sourceActions = Array.isArray(current111.actions) ? current111.actions : [];
      if (sourceActions.length !== 1 || canonicalActionJson(sourceActions[0]) !== canonicalActionJson(pilotSetup.grab.baseAction)) {
        errors.push("power 111 does not contain the expected single verbatim Grab and Throw action");
      } else {
        const expectedMoved = { ...sourceActions[0], balance: { ...pilotSetup.grab.balance } };
        if (canonicalActionJson(expectedMoved) !== canonicalActionJson(grabDesired)) {
          errors.push("moved Grab and Throw with balance override does not match the approved manifest");
        }
      }
      if (!power15Plan || !power15Plan.nextActions.some(action => canonicalActionJson(action) === canonicalActionJson(grabDesired))) {
        errors.push("local retirement blocked: Grab and Throw with balance override is not present on power 15");
      } else {
        retirePower111 = true;
        counts.power111Retire = 1;
      }
    } else {
      // Already retired (idempotent re-run): power 15 must contain the desired grab action.
      if (!power15Plan || !power15Plan.nextActions.some(action => canonicalActionJson(action) === canonicalActionJson(grabDesired))) {
        errors.push("power 111 is absent and Grab and Throw is missing from power 15; cannot continue");
      }
    }
    const assigned111 = currentCharacters.filter(character => {
      const lists = normalizeCharacterLists(character);
      return lists.powers.some(ref => hasTargetPowerReference(ref))
        || (lists.powerRefs ? lists.powerRefs.some(ref => hasTargetPowerReference(ref)) : false);
    }).map(character => character.id).sort((a, b) => a - b);
    const expectedAssigned = [...TARGET_CHARACTER_IDS].sort((a, b) => a - b);
    const unexpectedAssigned = assigned111.filter(id => !TARGET_CHARACTER_IDS.includes(id));
    if (unexpectedAssigned.length) {
      errors.push(`power 111 has unexpected local character references: ${unexpectedAssigned.join(", ")}`);
    }
    // A partially cleaned local state may already have some target refs removed;
    // that is allowed for idempotent reruns if no unexpected refs remain.
  } else if (powersById.has(SOURCE_POWER_ID)) {
    errors.push("power 111 exists on the target but --local-retirement was not supplied; refusing to modify it");
  }
  const charPlans = [];
  for (const characterId of TARGET_CHARACTER_IDS) {
    const current = charactersById.get(characterId);
    if (!current) { errors.push(`target character ${characterId} is missing`); continue; }
    const lists = normalizeCharacterLists(current);
    if (!lists.powers.some(ref => hasTargetPowerReference(ref, TARGET_GRAB_POWER_ID))) {
      errors.push(`character ${characterId} does not have power 15`);
    }
    if (!localRetirement) continue;
    const nextPowers = lists.powers.filter(ref => !hasTargetPowerReference(ref));
    const nextPowerRefs = lists.powerRefs ? lists.powerRefs.filter(ref => !hasTargetPowerReference(ref)) : null;
    const powersChanged = canonicalActionJson(nextPowers) !== canonicalActionJson(lists.powers);
    const refsChanged = lists.powerRefs ? canonicalActionJson(nextPowerRefs) !== canonicalActionJson(lists.powerRefs) : false;
    if (powersChanged) counts.charactersToClean += 1;
    charPlans.push({
      characterId,
      currentDoc: current,
      nextPowers,
      hasPowerRefs: lists.hasPowerRefs,
      nextPowerRefs,
      changed: powersChanged || refsChanged,
    });
  }
  // Ensure every desired action on each power is present and the resulting list
  // has no duplicates by id/name (shared validator checks new items, this checks full state).
  for (const plan of powerPlans) {
    const ids = new Set();
    const names = new Set();
    for (const action of plan.nextActions) {
      if (action.id) {
        if (ids.has(action.id)) errors.push(`power ${plan.powerId}: duplicate action id ${action.id}`);
        ids.add(action.id);
      }
      const name = typeof action.name === "string" ? action.name.trim().toLowerCase() : "";
      if (name) {
        if (names.has(name)) errors.push(`power ${plan.powerId}: duplicate action name "${action.name}"`);
        names.add(name);
      }
    }
    const desired = pilotSetup.desiredByPower.get(plan.powerId) ?? [];
    for (const item of desired) {
      if (!plan.nextActions.some(action => canonicalActionJson(action) === canonicalActionJson(item.action))) {
        errors.push(`power ${plan.powerId}: desired action ${item.action.id} is not present after planned migration`);
      }
    }
    // Ensure no extra actions were appended beyond the desired batch when the
    // baseline already had extra trailing actions (caught in baseline validation).
  }
  const hasChanges = counts.actionsToInsert > 0
    || counts.powerFieldsToUpdate > 0
    || counts.charactersToClean > 0
    || retirePower111;
  return { errors, powerPlans, charPlans, retirePower111, counts, hasChanges };
}

async function backupState({ powersCollection, charactersCollection, allPowers, allCharacters, hashes, options, setup }) {
  let backupDir;
  if (options.backupDir) {
    backupDir = path.resolve(options.backupDir);
    const relative = path.relative(ROOT, backupDir);
    if (!relative || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      throw new Error(`Backup directory must be outside the repository/git tree: ${backupDir}`);
    }
    if (fs.existsSync(backupDir)) throw new Error(`Backup directory already exists and backups are immutable: ${backupDir}`);
    fs.mkdirSync(backupDir, { recursive: false });
  } else {
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "heroes-p6-lore-pilot-"));
  }
  const relative = path.relative(ROOT, backupDir);
  if (!relative || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    throw new Error(`Backup directory must be outside the repository/git tree: ${backupDir}`);
  }
  const affectedCharacters = allCharacters.filter(character => TARGET_CHARACTER_IDS.includes(character.id));
  const touchedPowerIds = [...PILOT_POWER_IDS, ...(options.localRetirement && powers650Has111(allPowers) ? [SOURCE_POWER_ID] : [])];
  const state = {
    generatedAt: new Date().toISOString(),
    batch: "p6-lore-pilot",
    localRetirement: options.localRetirement,
    uriHost: new URL(options.uri).host,
    database: options.database,
    manifest: {
      path: path.resolve(options.manifest),
      sha256: fileDigest(options.manifest),
    },
    catalog: {
      path: path.resolve(options.catalog),
      sha256: fileDigest(options.catalog),
    },
    baselineSnapshot: options.baselineSnapshot ? {
      path: path.resolve(options.baselineSnapshot),
      sha256: fileDigest(options.baselineSnapshot),
    } : null,
    preImageHash: hashes.preImageHash,
    fullPowersHash: hashes.fullPowersHash,
    fullCharactersHash: hashes.fullCharactersHash,
    counts: hashes.counts,
    powerHashes: hashes.powerHashes,
    affectedCharacterHashes: hashes.affectedCharacterHashes,
    touchedPowerIds,
    restorePowerIds: [...new Set([...PILOT_POWER_IDS, SOURCE_POWER_ID])],
    affectedCharacterIds: TARGET_CHARACTER_IDS,
    actions: {
      pilotNewActionIds: setup.pilotNewActionIds,
      movedActionId: GRAB_ACTION_ID,
      balanceOverride: EXPECTED_BALANCE,
      parentValues: EXPECTED_PARENT_VALUES,
    },
  };
  const powersFile = path.join(backupDir, "powers.json");
  const charsFile = path.join(backupDir, "characters-affected.json");
  const manifestFile = path.join(backupDir, "manifest.json");
  const sumsFile = path.join(backupDir, "SHA256SUMS");
  fs.writeFileSync(powersFile, EJSON.stringify(allPowers, null, 2));
  fs.writeFileSync(charsFile, EJSON.stringify(affectedCharacters, null, 2));
  fs.writeFileSync(manifestFile, JSON.stringify(state, null, 2));
  const sums = [
    `${sha256File(powersFile)}  powers.json`,
    `${sha256File(charsFile)}  characters-affected.json`,
    `${sha256File(manifestFile)}  manifest.json`,
    "",
  ].join("\n");
  fs.writeFileSync(sumsFile, sums);
  verifyBackupChecksums(backupDir);
  for (const [fileName, expected] of [["powers.json", sha256File(powersFile)], ["characters-affected.json", sha256File(charsFile)], ["manifest.json", sha256File(manifestFile)]]) {
    if (!expected) throw new Error(`Backup checksum missing for ${fileName}`);
  }
  return { backupDir, manifest: state };
}

function powers650Has111(allPowers) {
  return allPowers.some(power => power.id === SOURCE_POWER_ID);
}

function verifyBackupChecksums(backupDir) {
  const sumsPath = path.join(backupDir, "SHA256SUMS");
  const lines = fs.readFileSync(sumsPath, "utf8").split(/\r?\n/).filter(Boolean);
  const expected = new Map();
  for (const line of lines) {
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
    if (!match) throw new Error(`Invalid SHA256SUMS line in ${backupDir}`);
    expected.set(match[2], match[1]);
  }
  for (const fileName of ["powers.json", "characters-affected.json", "manifest.json"]) {
    const filePath = path.join(backupDir, fileName);
    if (!fs.existsSync(filePath)) throw new Error(`Backup file missing: ${filePath}`);
    const actual = sha256File(filePath);
    if (expected.get(fileName) !== actual) throw new Error(`Backup checksum mismatch for ${fileName}`);
  }
  // Verify EJSON parse and readability.
  const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8"));
  const powers = EJSON.parse(fs.readFileSync(path.join(backupDir, "powers.json"), "utf8"));
  const chars = EJSON.parse(fs.readFileSync(path.join(backupDir, "characters-affected.json"), "utf8"));
  if (!Array.isArray(powers) || !Array.isArray(chars)) throw new Error("Backup JSON did not parse to arrays");
  for (const doc of [...powers, ...chars]) {
    if (!doc?._id) throw new Error("Backup document is missing _id");
  }
  for (const doc of powers) {
    const expectedHash = manifest.powerHashes?.[String(doc.id)];
    if (expectedHash && hashDoc(doc) !== expectedHash) throw new Error(`Backup power ${doc.id} hash mismatch`);
  }
  for (const doc of chars) {
    const expectedHash = manifest.affectedCharacterHashes?.[String(doc.id)];
    if (expectedHash && hashDoc(doc) !== expectedHash) throw new Error(`Backup character ${doc.id} hash mismatch`);
  }
  return { manifest, powers, chars };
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

function characterCondition(doc) {
  const lists = normalizeCharacterLists(doc);
  return {
    _id: doc._id,
    id: doc.id,
    powers: lists.powers,
    ...(lists.hasPowerRefs ? { powerRefs: lists.powerRefs } : { powerRefs: { $exists: false } }),
  };
}

function writeReport(options, report) {
  if (!options.report) return null;
  const outputPath = path.resolve(process.cwd(), options.report);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  return outputPath;
}

async function runRollback({ client, options, envReportBase }) {
  if (!options.backupDir) throw new Error("--rollback requires --backup-dir=<backup-folder>");
  const backupDir = path.resolve(options.backupDir);
  if (!fs.existsSync(backupDir)) throw new Error(`Backup directory not found: ${backupDir}`);
  const { manifest, powers: backupPowers, chars: backupChars } = verifyBackupChecksums(backupDir);
  if (manifest.database !== options.database) {
    throw new Error(`Backup database ${manifest.database} does not match requested database ${options.database}`);
  }
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const allPowersBefore = await powersCollection.find({}).toArray();
  const allCharactersBefore = await charactersCollection.find({}).toArray();
  const beforeHashes = computeStateHashes(allPowersBefore, allCharactersBefore);
  const restorePowerIds = new Set(manifest.restorePowerIds ?? [...PILOT_POWER_IDS, SOURCE_POWER_ID]);
  const restoreCharacters = backupChars;
  const restoredPowers = [];
  for (const doc of backupPowers) {
    if (!restorePowerIds.has(doc.id)) continue;
    const result = await powersCollection.replaceOne({ _id: doc._id }, doc, { upsert: true });
    if (!result.acknowledged || (result.matchedCount !== 1 && result.upsertedCount !== 1)) {
      throw new Error(`Rollback failed to restore power ${doc.id}`);
    }
    restoredPowers.push(doc.id);
  }
  const restoredCharacters = [];
  for (const doc of restoreCharacters) {
    const result = await charactersCollection.replaceOne({ _id: doc._id }, doc, { upsert: true });
    if (!result.acknowledged || (result.matchedCount !== 1 && result.upsertedCount !== 1)) {
      throw new Error(`Rollback failed to restore character ${doc.id}`);
    }
    restoredCharacters.push(doc.id);
  }
  const allPowersAfter = await powersCollection.find({}).toArray();
  const allCharactersAfter = await charactersCollection.find({}).toArray();
  const afterHashes = computeStateHashes(allPowersAfter, allCharactersAfter);
  const errors = [];
  if (afterHashes.preImageHash !== manifest.preImageHash) errors.push(`post-rollback pre-image hash mismatch: expected ${manifest.preImageHash}, got ${afterHashes.preImageHash}`);
  if (afterHashes.fullPowersHash !== manifest.fullPowersHash) errors.push("post-rollback full powers hash mismatch");
  if (afterHashes.fullCharactersHash !== manifest.fullCharactersHash) errors.push("post-rollback full characters hash mismatch");
  if (afterHashes.counts.powers !== manifest.counts.powers) errors.push(`post-rollback power count mismatch: expected ${manifest.counts.powers}, got ${afterHashes.counts.powers}`);
  if (afterHashes.counts.actions !== manifest.counts.actions) errors.push(`post-rollback action count mismatch: expected ${manifest.counts.actions}, got ${afterHashes.counts.actions}`);
  if (afterHashes.counts.characters !== manifest.counts.characters) errors.push(`post-rollback character count mismatch`);
  const afterPower111 = allPowersAfter.find(power => power.id === SOURCE_POWER_ID);
  if (manifest.localRetirement && !afterPower111) errors.push("power 111 was not restored by rollback");
  if (!manifest.localRetirement && afterPower111) errors.push("power 111 exists after non-local rollback");
  const report = {
    ...envReportBase,
    mode: "rollback",
    success: errors.length === 0,
    backup: {
      backupDir,
      preImageHash: manifest.preImageHash,
      generatedAt: manifest.generatedAt,
      database: manifest.database,
      counts: manifest.counts,
    },
    restored: { powerIds: restoredPowers, characterIds: restoredCharacters },
    beforeHashes: { preImageHash: beforeHashes.preImageHash, counts: beforeHashes.counts },
    afterHashes: { preImageHash: afterHashes.preImageHash, counts: afterHashes.counts },
    checks: {
      preImageHashRestored: afterHashes.preImageHash === manifest.preImageHash,
      fullPowersHashRestored: afterHashes.fullPowersHash === manifest.fullPowersHash,
      fullCharactersHashRestored: afterHashes.fullCharactersHash === manifest.fullCharactersHash,
      powerCountRestored: afterHashes.counts.powers === manifest.counts.powers,
      actionCountRestored: afterHashes.counts.actions === manifest.counts.actions,
      characterCountRestored: afterHashes.counts.characters === manifest.counts.characters,
      power111StateRestored: manifest.localRetirement ? Boolean(afterPower111) : !afterPower111,
    },
    errors,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: report.mode,
    success: report.success,
    backupDir,
    restored: report.restored,
    counts: report.afterHashes.counts,
    checks: report.checks,
    errors,
    reportPath,
  }, null, 2));
  if (!report.success) process.exitCode = 1;
}

async function runMigration({ client, options, pilot, catalog, baseline, envReportBase }) {
  const setup = validatePilotManifest(pilot, catalog);
  if (setup.errors.length) {
    const report = { ...envReportBase, mode: options.apply ? "apply" : "dry-run", success: false, stage: "manifest-validation", errors: setup.errors };
    writeReport(options, report);
    throw new Error(`Pilot manifest validation failed:\n- ${setup.errors.join("\n- ")}`);
  }
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const currentPowers = await powersCollection.find({}).toArray();
  const currentCharacters = await charactersCollection.find({}).toArray();
  const hashesBefore = computeStateHashes(currentPowers, currentCharacters);

  if (options.localRetirement && !envReportBase.environment.localDatabase) {
    throw new Error("--local-retirement is only allowed on a local MongoDB host");
  }
  if (envReportBase.environment.localDatabase && !options.localRetirement) {
    const has111 = currentPowers.some(power => power.id === SOURCE_POWER_ID);
    if (has111) throw new Error("Local target contains power 111. Rerun with --local-retirement for the approved local-only pilot.");
  }
  if (!options.localRetirement && envReportBase.environment.localDatabase) {
    // Production-shape dry-run on a local DB without power 111 is allowed.
    if (currentPowers.some(power => power.id === SOURCE_POWER_ID)) {
      throw new Error("Power 111 exists on the local target; use --local-retirement.");
    }
  }

  const errors = [...setup.errors];
  if (baseline) errors.push(...validateBaselineSnapshot(baseline, currentPowers, currentCharacters, setup, options.localRetirement));
  else errors.push("--baseline-snapshot is required for the local pilot migration");

  const analysis = analyzeMigration({ currentPowers, currentCharacters, pilotSetup: setup, localRetirement: options.localRetirement });
  errors.push(...analysis.errors);

  let expectedPreImageHash = null;
  if (options.dryRunReport) {
    const dryReport = readJson(options.dryRunReport, "dry-run report");
    expectedPreImageHash = dryReport.preImageHash ?? dryReport.hashes?.preImageHash ?? null;
    if (!expectedPreImageHash) errors.push("Dry-run report does not contain preImageHash");
    else if (expectedPreImageHash !== hashesBefore.preImageHash) {
      errors.push(`Concurrent change detected: stored pre-image hash ${hashesBefore.preImageHash} differs from dry-run report hash ${expectedPreImageHash}`);
    }
  }

  const baseReport = {
    ...envReportBase,
    mode: options.apply ? "apply" : "dry-run",
    batch: "p6-lore-pilot",
    localRetirement: options.localRetirement,
    manifest: {
      path: path.resolve(options.manifest),
      sha256: fileDigest(options.manifest),
      pilotActionCount: pilot.pilotActions.length,
      newActionIds: setup.pilotNewActionIds,
      movedActionId: GRAB_ACTION_ID,
      grabBalanceOverride: EXPECTED_BALANCE,
      parentValues: EXPECTED_PARENT_VALUES,
    },
    baselineSnapshot: {
      path: path.resolve(options.baselineSnapshot),
      sha256: fileDigest(options.baselineSnapshot),
    },
    preImageHash: hashesBefore.preImageHash,
    hashes: hashesBefore,
    expectedDryRunPreImageHash: expectedPreImageHash,
    countsBefore: hashesBefore.counts,
    plannedChanges: analysis.counts,
    hasChanges: analysis.hasChanges,
    powerPlans: analysis.powerPlans.map(plan => ({
      powerId: plan.powerId,
      insertedActionIds: plan.insertedActionIds,
      skippedActionIds: plan.skippedActionIds,
      actionsChanged: plan.actionsChanged,
      fieldsChanged: plan.fieldsChanged,
      nextEnergyCost: plan.nextEnergyCost,
      nextCooldown: plan.nextCooldown,
    })),
    characterPlans: analysis.charPlans.map(plan => ({
      characterId: plan.characterId,
      changed: plan.changed,
      nextPowers: plan.nextPowers,
      hasPowerRefs: plan.hasPowerRefs,
      nextPowerRefs: plan.nextPowerRefs,
    })),
    retirePower111: analysis.retirePower111,
  };

  if (errors.length) {
    const report = { ...baseReport, success: false, stage: "validation", errors };
    writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, success: false, stage: "validation", errors, reportPath: writeReport(options, report) }, null, 2));
    process.exitCode = 1;
    return;
  }

  if (!options.apply) {
    const report = {
      ...baseReport,
      success: true,
      note: "Dry run only. No database write was performed. Re-run with --apply (and --dry-run-report for the concurrency guard) to migrate.",
      checks: {
        zeroWritesPerformed: true,
        legacyPrefixesMatchBaseline: true,
        noStage2OrDeferredMultiHitActionsPlanned: true,
        pilotActionsExactlyNine: true,
        pilotPowersExactlySeven: true,
        power44Untouched: true,
      },
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({
      mode: report.mode,
      success: report.success,
      environment: report.environment,
      countsBefore: report.countsBefore,
      plannedChanges: report.plannedChanges,
      hasChanges: report.hasChanges,
      preImageHash: report.preImageHash,
      powerPlans: report.powerPlans,
      characterPlans: report.characterPlans,
      retirePower111: report.retirePower111,
      reportPath,
      note: report.note,
    }, null, 2));
    return;
  }

  let backup = null;
  let workingSnapshot = { powers: currentPowers, characters: currentCharacters, hashes: hashesBefore, analysis };
  if (analysis.hasChanges) {
    backup = await backupState({
      powersCollection,
      charactersCollection,
      allPowers: currentPowers,
      allCharacters: currentCharacters,
      hashes: hashesBefore,
      options,
      setup,
    });
    // Re-read immediately before writes and re-check against the backup hash.
    const afterBackupPowers = await powersCollection.find({}).toArray();
    const afterBackupCharacters = await charactersCollection.find({}).toArray();
    const hashesAfterBackup = computeStateHashes(afterBackupPowers, afterBackupCharacters);
    if (hashesAfterBackup.preImageHash !== backup.manifest.preImageHash) {
      const message = "Concurrent change detected after backup and before writes; aborting without writing.";
      const report = { ...baseReport, success: false, stage: "post-backup-guard", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: [message] };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, success: false, errors: [message], reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    if (expectedPreImageHash && backup.manifest.preImageHash !== expectedPreImageHash) {
      const message = "Backup pre-image hash differs from dry-run report; aborting without writing.";
      const report = { ...baseReport, success: false, stage: "backup-guard", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: [message] };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, success: false, errors: [message], reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    const reanalysis = analyzeMigration({ currentPowers: afterBackupPowers, currentCharacters: afterBackupCharacters, pilotSetup: setup, localRetirement: options.localRetirement });
    const reanalysisErrors = [...(baseline ? validateBaselineSnapshot(baseline, afterBackupPowers, afterBackupCharacters, setup, options.localRetirement) : [])];
    if (reanalysis.errors.length || reanalysisErrors.length) {
      const allErrors = [...reanalysisErrors, ...reanalysis.errors];
      const report = { ...baseReport, success: false, stage: "reanalysis", backup: { backupDir: backup.backupDir, manifest: backup.manifest }, errors: allErrors };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, success: false, errors: allErrors, reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
    workingSnapshot = { powers: afterBackupPowers, characters: afterBackupCharacters, hashes: hashesAfterBackup, analysis: reanalysis };
  }

  const applied = {
    powerUpdates: [],
    actionsInserted: 0,
    actionsSkipped: workingSnapshot.analysis.counts.actionsSkipped,
    powerFieldsUpdated: 0,
    charactersCleaned: [],
    power111Retired: false,
  };
  try {
    for (const plan of workingSnapshot.analysis.powerPlans) {
      if (!plan.actionsChanged && !plan.fieldsChanged) continue;
      const result = await powersCollection.updateOne(
        powerCondition(plan.currentDoc),
        { $set: { actions: plan.nextActions, energyCost: plan.nextEnergyCost, cooldown: plan.nextCooldown } },
      );
      if (result.matchedCount !== 1) throw new Error(`Conditional update failed for power ${plan.powerId}; a concurrent change was detected`);
      applied.powerUpdates.push(plan.powerId);
      applied.actionsInserted += plan.insertedActionIds.length;
      applied.powerFieldsUpdated += (plan.currentDoc.energyCost === undefined ? 1 : 0) + (plan.currentDoc.cooldown === undefined ? 1 : 0);
    }
    for (const plan of workingSnapshot.analysis.charPlans) {
      if (!plan.changed) continue;
      const lists = normalizeCharacterLists(plan.currentDoc);
      const update = { $set: { powers: plan.nextPowers } };
      if (lists.hasPowerRefs) update.$set.powerRefs = plan.nextPowerRefs;
      const result = await charactersCollection.updateOne(characterCondition(plan.currentDoc), update);
      if (result.matchedCount !== 1) throw new Error(`Conditional character update failed for ${plan.characterId}`);
      applied.charactersCleaned.push(plan.characterId);
    }
    if (workingSnapshot.analysis.retirePower111) {
      const current111 = workingSnapshot.powers.find(power => power.id === SOURCE_POWER_ID);
      const power15After = await powersCollection.findOne({ id: TARGET_GRAB_POWER_ID });
      const grabOn15 = power15After?.actions?.find(action => action.id === GRAB_ACTION_ID);
      if (!grabOn15 || canonicalActionJson(grabOn15.balance ?? null) !== canonicalActionJson(EXPECTED_BALANCE)) {
        throw new Error("Local retirement blocked: power 15 does not have Grab and Throw with the approved balance override");
      }
      const result = await powersCollection.deleteOne({
        _id: current111._id,
        id: SOURCE_POWER_ID,
        actions: current111.actions,
      });
      if (result.deletedCount !== 1) throw new Error("Conditional power 111 retirement failed; a concurrent change was detected");
      applied.power111Retired = true;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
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
      note: "A write failed. The tool is idempotent; inspect the error and rerun with the same target or roll back from the backup.",
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, success: false, stage: "write", errors: [message], backup: report.backup, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }

  // Post-apply verification.
  const afterPowers = await powersCollection.find({}).toArray();
  const afterCharacters = await charactersCollection.find({}).toArray();
  const hashesAfter = computeStateHashes(afterPowers, afterCharacters);
  const afterPowersById = new Map(afterPowers.map(power => [power.id, power]));
  const afterCharactersById = new Map(afterCharacters.map(character => [character.id, character]));
  const postErrors = [];
  const baselinePowers = baseline.data.powers;
  const baselinePowersById = new Map(baselinePowers.map(power => [power.id, power]));
  const baselineCharactersById = new Map(baseline.data.characters.map(character => [character.id, character]));
  const desiredByPower = setup.desiredByPower;
  const checks = {};

  const expectedPowerCount = options.localRetirement ? 110 : 110;
  checks.powerCountIs110 = afterPowers.length === 110;
  checks.power111Absent = !afterPowersById.has(SOURCE_POWER_ID);
  if (afterPowers.length !== expectedPowerCount) postErrors.push(`power count is ${afterPowers.length}, expected ${expectedPowerCount}`);
  if (afterPowersById.has(SOURCE_POWER_ID)) postErrors.push("power 111 is still present after migration");

  // Preserve all baseline actions on every power 1-110; non-pilot powers unchanged.
  checks.nonPilotPowersUnchanged = true;
  checks.preservedLegacyPrefixes = true;
  checks.power44Unchanged = true;
  checks.power15ActionOrderCorrect = false;
  checks.pilotActionsExactlyPresent = true;
  checks.noUnplannedActions = true;
  let preservedActionCount = 0;
  let expectedActionsCount = 0;
  for (const baselinePower of baselinePowers) {
    if (baselinePower.id === SOURCE_POWER_ID) continue;
    const after = afterPowersById.get(baselinePower.id);
    if (!after) { postErrors.push(`power ${baselinePower.id} is missing after migration`); checks.nonPilotPowersUnchanged = false; continue; }
    const baseActions = Array.isArray(baselinePower.actions) ? baselinePower.actions : [];
    const afterActions = Array.isArray(after.actions) ? after.actions : [];
    for (let index = 0; index < baseActions.length; index += 1) {
      if (index >= afterActions.length || canonicalActionJson(afterActions[index]) !== canonicalActionJson(baseActions[index])) {
        checks.preservedLegacyPrefixes = false;
        postErrors.push(`power ${baselinePower.id}: preserved legacy action ${index + 1} changed`);
      }
    }
    if (PILOT_POWER_IDS.includes(baselinePower.id)) {
      const desired = desiredByPower.get(baselinePower.id) ?? [];
      const expectedActions = [...baseActions, ...desired.map(item => item.action)];
      expectedActionsCount += expectedActions.length;
      preservedActionCount += baseActions.length;
      if (canonicalActionJson(afterActions) !== canonicalActionJson(expectedActions)) {
        checks.pilotActionsExactlyPresent = false;
        postErrors.push(`power ${baselinePower.id}: final actions do not equal baseline prefix + approved pilot actions`);
      }
      const expectedValues = setup.parentValues[baselinePower.id];
      if (after.energyCost !== expectedValues.energyCost || after.cooldown !== expectedValues.cooldown) {
        postErrors.push(`power ${baselinePower.id}: parent values are not ${expectedValues.energyCost}/${expectedValues.cooldown}`);
      }
      const extraIds = afterActions
        .map(action => action.id)
        .filter(id => id && !baseActions.some(action => action.id === id) && !desired.some(item => item.action.id === id));
      if (extraIds.length) {
        checks.noUnplannedActions = false;
        postErrors.push(`power ${baselinePower.id}: unplanned action id(s) ${extraIds.join(", ")}`);
      }
    } else {
      preservedActionCount += baseActions.length;
      expectedActionsCount += baseActions.length;
      if (canonicalDoc(after) !== canonicalDoc(baselinePower)) {
        checks.nonPilotPowersUnchanged = false;
        postErrors.push(`power ${baselinePower.id}: non-pilot power document changed`);
      }
      if (baselinePower.id === 44) {
        const after44 = afterPowersById.get(44);
        const baseline44 = baselinePower;
        checks.power44Unchanged = Boolean(after44) && canonicalDoc(after44) === canonicalDoc(baseline44);
      }
    }
  }
  const p15After = afterPowersById.get(TARGET_GRAB_POWER_ID);
  const p15ExpectedIds = ["Heavy Strike", "Ground Slam", "Power Lift", GRAB_ACTION_ID, "p15-thunderous-charge"];
  checks.power15ActionOrderCorrect = Boolean(p15After) && canonicalActionJson((p15After.actions ?? []).map(action => action.id ?? action.name)) === canonicalActionJson(p15ExpectedIds);
  if (!checks.power15ActionOrderCorrect) postErrors.push("power 15 action order is not legacy prefix + Grab and Throw + Thunderous Charge");
  checks.allPilotNewActionsPresent = true;
  for (const actionId of setup.pilotNewActionIds) {
    const found = afterPowers.some(power => (power.actions ?? []).some(action => action.id === actionId));
    if (!found) { checks.allPilotNewActionsPresent = false; postErrors.push(`pilot action ${actionId} is missing after migration`); }
  }
  const grabAfter = p15After?.actions?.find(action => action.id === GRAB_ACTION_ID);
  checks.grabThrowPresentOnPower15 = Boolean(grabAfter);
  checks.grabThrowBalanceOverride = canonicalActionJson(grabAfter?.balance) === canonicalActionJson(EXPECTED_BALANCE);
  if (!checks.grabThrowPresentOnPower15) postErrors.push("Grab and Throw is missing from power 15");
  if (!checks.grabThrowBalanceOverride) postErrors.push("Grab and Throw balance override is missing or incorrect");
  checks.grabThrowExecutionPreserved = Boolean(grabAfter)
    && canonicalActionJson({ ...grabAfter, balance: undefined }) === canonicalActionJson(setup.grab.baseAction);
  if (!checks.grabThrowExecutionPreserved) postErrors.push("Grab and Throw original action fields changed");
  checks.power15SiblingThunderousCharge = canonicalActionJson(p15After?.actions?.find(action => action.id === "p15-thunderous-charge")?.balance ?? null) === "null";
  // Local pilot: 319 baseline actions + 1 moved + 8 new = 328; expectedActionsCount
  // above counts pilot power finals (base+desired) and non-pilot baseline = 328.
  checks.preservedActionCountIs319 = preservedActionCount === 319;
  checks.expectedActionCountIs328 = hashesAfter.counts.actions === 328;
  checks.expectedActionCountPlanMatches = hashesAfter.counts.actions === expectedActionsCount;
  checks.actionCountMatchesExpected = checks.expectedActionCountIs328;
  if (preservedActionCount !== 319) postErrors.push(`preserved legacy action count is ${preservedActionCount}, expected 319`);
  if (hashesAfter.counts.actions !== 328) postErrors.push(`action count is ${hashesAfter.counts.actions}, expected 328`);

  // Characters: exactly the four target records lose 111 refs, keep power 15 and all other fields.
  checks.charactersCleanedExactlyFour = true;
  checks.characterPower15Preserved = true;
  checks.characterOtherFieldsUnchanged = true;
  checks.charactersWith111Absent = !afterCharacters.some(character => {
    const lists = normalizeCharacterLists(character);
    return lists.powers.some(ref => hasTargetPowerReference(ref)) || (lists.powerRefs ?? []).some(ref => hasTargetPowerReference(ref));
  });
  if (!checks.charactersWith111Absent) postErrors.push("a character still references power 111 after local retirement");
  const stillHas111 = afterCharacters.filter(character => {
    const lists = normalizeCharacterLists(character);
    return lists.powers.some(ref => hasTargetPowerReference(ref));
  }).length;
  if (stillHas111 !== 0) postErrors.push(`${stillHas111} character(s) still reference power 111`);
  for (const characterId of TARGET_CHARACTER_IDS) {
    const before = currentCharacters.find(character => character.id === characterId);
    const after = afterCharactersById.get(characterId);
    if (!after) { postErrors.push(`target character ${characterId} missing after migration`); checks.charactersCleanedExactlyFour = false; continue; }
    const afterLists = normalizeCharacterLists(after);
    if (!afterLists.powers.some(ref => hasTargetPowerReference(ref, TARGET_GRAB_POWER_ID))) {
      checks.characterPower15Preserved = false;
      postErrors.push(`character ${characterId} lost power 15`);
    }
    const beforeLists = normalizeCharacterLists(before);
    const expectedPowers = beforeLists.powers.filter(ref => !hasTargetPowerReference(ref));
    if (canonicalActionJson(afterLists.powers) !== canonicalActionJson(expectedPowers)) {
      checks.charactersCleanedExactlyFour = false;
      postErrors.push(`character ${characterId}: raw powers array changed beyond removing power 111`);
    }
    if (beforeLists.hasPowerRefs && afterLists.hasPowerRefs) {
      const expectedRefs = beforeLists.powerRefs.filter(ref => !hasTargetPowerReference(ref));
      if (canonicalActionJson(afterLists.powerRefs) !== canonicalActionJson(expectedRefs)) {
        checks.charactersCleanedExactlyFour = false;
        postErrors.push(`character ${characterId}: powerRefs changed beyond removing power 111`);
      }
    }
    const beforeOther = { ...before, powers: undefined, powerRefs: undefined };
    const afterOther = { ...after, powers: undefined, powerRefs: undefined };
    if (canonicalActionJson(beforeOther) !== canonicalActionJson(afterOther)) {
      checks.characterOtherFieldsUnchanged = false;
      postErrors.push(`character ${characterId}: unrelated fields changed`);
    }
  }
  const nonTargetBeforeHash = hashValue(sortById(currentCharacters.filter(character => !TARGET_CHARACTER_IDS.includes(character.id)).map(character => ({ id: character.id, hash: hashDoc(character) }))));
  const nonTargetAfterHash = hashValue(sortById(afterCharacters.filter(character => !TARGET_CHARACTER_IDS.includes(character.id)).map(character => ({ id: character.id, hash: hashDoc(character) }))));
  checks.nonTargetCharactersUnchanged = nonTargetBeforeHash === nonTargetAfterHash;
  if (!checks.nonTargetCharactersUnchanged) postErrors.push("a character outside the four target records changed");
  checks.characterCountUnchanged = afterCharacters.length === currentCharacters.length;
  if (!checks.characterCountUnchanged) postErrors.push(`character count changed from ${currentCharacters.length} to ${afterCharacters.length}`);
  checks.noNewPowerAssignments = afterCharacters.every(character => {
    const before = currentCharacters.find(item => item.id === character.id);
    if (!before) return false;
    const beforeLists = normalizeCharacterLists(before);
    const afterLists = normalizeCharacterLists(character);
    const beforeIds = beforeLists.powers.map(ref => (typeof ref === "object" ? ref.id ?? ref.powerId : ref));
    const afterIds = afterLists.powers.map(ref => (typeof ref === "object" ? ref.id ?? ref.powerId : ref));
    const allowedRemoved = TARGET_CHARACTER_IDS.includes(character.id) ? [SOURCE_POWER_ID] : [];
    const beforeFiltered = beforeIds.filter(id => !allowedRemoved.includes(id));
    return canonicalActionJson(beforeFiltered) === canonicalActionJson(afterIds);
  });
  if (!checks.noNewPowerAssignments) postErrors.push("a character power assignment was added or removed unexpectedly");
  checks.localPower111Retired = options.localRetirement ? !afterPowersById.has(SOURCE_POWER_ID) : true;

  // Ensure no deferred multi-hit or non-pilot proposed action IDs exist.
  const allProposedNewIds = new Set();
  for (const catalogPower of catalog.powers ?? []) {
    const baselinePower = baselinePowersById.get(catalogPower.id);
    const baselineIds = new Set((baselinePower?.actions ?? []).map(action => action.id).filter(Boolean));
    for (const action of catalogPower.actions ?? []) {
      if (action.id && !baselineIds.has(action.id) && action.id !== GRAB_ACTION_ID) allProposedNewIds.add(action.id);
    }
  }
  const allowedNewIds = new Set(setup.pilotNewActionIds);
  const presentUnplanned = [];
  for (const power of afterPowers) {
    for (const action of power.actions ?? []) {
      if (action.id && allProposedNewIds.has(action.id) && !allowedNewIds.has(action.id)) presentUnplanned.push(action.id);
    }
  }
  const deferredIds = ["p44-feral-flurry", "p47-saber-flurry", "p88-biting-swarm", "p99-blade-tempo"];
  const presentDeferred = deferredIds.filter(id => afterPowers.some(power => (power.actions ?? []).some(action => action.id === id)));
  checks.noStage2OrNonPilotProposedActions = presentUnplanned.length === 0;
  checks.noDeferredMultiHitActions = presentDeferred.length === 0;
  if (presentUnplanned.length) postErrors.push(`unplanned proposed actions present: ${presentUnplanned.join(", ")}`);
  if (presentDeferred.length) postErrors.push(`deferred multi-hit actions present: ${presentDeferred.join(", ")}`);

  const report = {
    ...baseReport,
    success: postErrors.length === 0,
    backup: backup ? { backupDir: backup.backupDir, manifest: backup.manifest } : null,
    applied,
    countsAfter: hashesAfter.counts,
    afterHashes: { preImageHash: hashesAfter.preImageHash, counts: hashesAfter.counts },
    checks: { ...checks, actionCountMatchesExpected: checks.expectedActionCountIs328 },
    postApplyErrors: postErrors,
    errors: postErrors,
    backupCreated: Boolean(backup),
    noOpSecondApply: !analysis.hasChanges,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: report.mode,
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
  if (!options.uri) throw new Error("Missing explicit --uri (for the local pilot use --uri=mongodb://127.0.0.1:27019)");
  const local = isLocalHost(options.uri);
  if (!options.rollback) {
    if (!options.manifest) throw new Error("Missing --manifest=<pilot-batch.json>");
    if (!options.catalog) throw new Error("Missing --catalog=<proposed-power-catalog.json>");
    if (!options.baselineSnapshot) throw new Error("Missing --baseline-snapshot=<hall-bootstrap-after-local.json>");
  }
  if (!local && !options.allowRemote) {
    throw new Error("Refusing non-local MongoDB host without --allow-remote (production writes require separate approval).");
  }
  if (!local && options.localRetirement) {
    throw new Error("--local-retirement is only allowed on a local MongoDB host");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(options.database)) throw new Error("Invalid database name.");
  const envReportBase = {
    generatedAt: new Date().toISOString(),
    tool: "Hall scripts/powers/migrate-lore-pilot.mjs",
    environment: {
      host: new URL(options.uri).host,
      database: options.database,
      localDatabase: local,
      productionWriteRequiresApproval: !local,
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
    const pilot = readJson(options.manifest, "pilot manifest");
    const catalog = readJson(options.catalog, "proposed catalog");
    const baseline = readJson(options.baselineSnapshot, "baseline snapshot");
    await runMigration({ client, options, pilot, catalog, baseline, envReportBase });
  } finally {
    await client.close();
  }
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
