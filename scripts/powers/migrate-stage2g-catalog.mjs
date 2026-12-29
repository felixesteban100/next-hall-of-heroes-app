#!/usr/bin/env node
/**
 * Stage 2G life-drain catalog migration tool (local-only).
 *
 * Default mode is a read-only dry run. Writes require --apply, an explicit
 * local --uri, a dry-run report bound to the current state hash, and a backup
 * directory outside the repository. Rollback restores the exact pre-apply
 * power documents from a verified backup.
 *
 * Usage:
 *   node scripts/powers/migrate-stage2g-catalog.mjs --uri=mongodb://127.0.0.1:27019 \
 *     --database=test --report=<dry-run.json>
 *
 *   node scripts/powers/migrate-stage2g-catalog.mjs --uri=mongodb://127.0.0.1:27019 \
 *     --database=test --apply --dry-run-report=<dry-run.json> \
 *     --backup-dir=<external-folder> --report=<apply.json>
 *
 *   node scripts/powers/migrate-stage2g-catalog.mjs --rollback \
 *     --uri=mongodb://127.0.0.1:27019 --database=test \
 *     --backup-dir=<backup-folder> --report=<rollback.json>
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { EJSON } from "bson";
import {
  canonicalActionJson,
  validatePowerActionsPatch,
  validateStrictAction,
} from "../../src/lib/power-action-validation.mjs";
import { assertLocalMongoUri, assertStage1DatabaseName } from "./local-db-guard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TOOL = "Hall scripts/powers/migrate-stage2g-catalog.mjs";
const DEFAULT_CONFIG = path.join(ROOT, "scripts", "powers", "stage2g-catalog-config.json");
const STATUS_TYPES = new Set([
  "damage_reduction", "shield", "evasion_up", "invulnerable", "regen", "damage_down",
  "slow", "silence", "strength_down", "exposed", "root", "stun", "freeze", "blind",
  "armor_break", "energy_drain", "invisibility", "burn", "focus",
  "bleed", "life_drain",
]);
const TARGET_BEHAVIORS = new Set(["life-drain"]);
const CONFIG_BEHAVIORS = new Set(["life-drain"]);
const LIFE_DRAIN_STATUS_TYPES = new Set(["life_drain", "bleed", "energy_drain"]);
const BENEFICIAL_TYPES = new Set(["damage_reduction", "shield", "evasion_up", "invulnerable", "regen", "invisibility"]);
const EXPECTED_ACTION_COUNT = 3;
const EXPECTED_POWER_COUNT = 3;
const EXPECTED_BEHAVIOR_COUNTS = { "life-drain": 3 };

function parseArgs(argv) {
  const options = {
    apply: false,
    rollback: false,
    uri: null,
    database: "test",
    config: DEFAULT_CONFIG,
    dryRunReport: null,
    backupDir: null,
    report: null,
  };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--rollback") options.rollback = true;
    else if (arg.startsWith("--uri=")) options.uri = arg.slice("--uri=".length);
    else if (arg.startsWith("--database=")) options.database = arg.slice("--database=".length);
    else if (arg.startsWith("--config=")) options.config = arg.slice("--config=".length);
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
function fileDigest(filePath) {
  return sha256File(path.resolve(filePath));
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
function envReportBase(options) {
  return {
    tool: TOOL,
    generatedAt: new Date().toISOString(),
    environment: {
      uriHost: new URL(options.uri).host,
      database: options.database,
    },
  };
}
function findLegacyRapidStrikes(power) {
  const actions = Array.isArray(power?.actions) ? power.actions : [];
  return actions.filter(action => !action.id && action.name === "Rapid Strikes");
}
function findLegacyElasticBounce(power) {
  const actions = Array.isArray(power?.actions) ? power.actions : [];
  return actions.filter(action => !action.id && action.name === "Elastic Bounce" && action.execution?.behaviorId === "jump");
}
function isLegacyJumpGuardAction(powerId, action, config) {
  return powerId === config.legacyJumpGuard?.powerId
    && canonicalActionJson(action) === canonicalActionJson(config.legacyJumpGuard?.action);
}

function validateConfig(config) {
  const errors = [];
  if (!config || typeof config !== "object" || Array.isArray(config)) return ["Stage 2G config must be an object"];
  if (config.batchId !== "Stage2G-catalog") errors.push("Stage 2G config batchId must be Stage2G-catalog");
  if (config.localOnly !== true) errors.push("Stage 2G config must declare localOnly: true");
  const actions = Array.isArray(config.actions) ? config.actions : [];
  if (actions.length !== EXPECTED_ACTION_COUNT) {
    errors.push(`Stage 2G config must contain exactly ${EXPECTED_ACTION_COUNT} actions`);
  }
  if (config.expectedUniquePowers !== EXPECTED_POWER_COUNT) {
    errors.push(`Stage 2G config expectedUniquePowers must be ${EXPECTED_POWER_COUNT}`);
  }
  if (canonicalActionJson(config.expectedActionsPerBehavior) !== canonicalActionJson(EXPECTED_BEHAVIOR_COUNTS)) {
    errors.push("Stage 2G config expectedActionsPerBehavior must match approved Stage 2G groups");
  }
  const seenIds = new Set();
  const behaviorCounts = {};
  const powerIds = new Set();
  for (const entry of actions) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push("Stage 2G action entries must be objects");
      continue;
    }
    const tag = entry.actionId ?? "(missing action id)";
    if (typeof entry.actionId !== "string" || !entry.actionId) errors.push(`${tag}: missing actionId`);
    if (seenIds.has(entry.actionId)) errors.push(`${tag}: duplicate actionId in config`);
    seenIds.add(entry.actionId);
    if (!Number.isInteger(entry.powerId) || entry.powerId <= 0) errors.push(`${tag}: powerId must be a positive integer`);
    else powerIds.add(entry.powerId);
    if (!CONFIG_BEHAVIORS.has(entry.behaviorId)) errors.push(`${tag}: behaviorId must be life-drain`);
    behaviorCounts[entry.behaviorId] = (behaviorCounts[entry.behaviorId] ?? 0) + 1;
    if (!Number.isInteger(entry.appendIndex) || entry.appendIndex < 0) {
      errors.push(`${tag}: appendIndex must be a non-negative integer`);
    }
    const action = entry.action;
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      errors.push(`${tag}: missing action document`);
      continue;
    }
    if (action.id !== entry.actionId) errors.push(`${tag}: action.id differs from actionId`);
    if (action.name !== entry.actionName) errors.push(`${tag}: action.name differs from actionName`);
    if (action.execution?.behaviorId !== entry.behaviorId) errors.push(`${tag}: action execution.behaviorId differs from entry behaviorId`);
    if (action.combatRole !== "Offensive" || action.targetType !== "Single Target" || (action.range !== "Melee" && action.range !== "Ranged")) {
      errors.push(`${tag}: life-drain must be an Offensive Single Target action with Melee or Ranged range`);
    }
    const approvedShape = action.range === "Ranged"
      ? (action.execution?.mechanic === "energy-projection" && action.execution?.motion === "project" && action.execution?.bodyPart === "right-arm")
      : (action.execution?.mechanic === "energy-projection" && action.execution?.motion === "grab" && action.execution?.bodyPart === "both-arms")
        || (action.execution?.mechanic === "generic" && action.execution?.motion === "grab" && action.execution?.bodyPart === "torso");
    if (!approvedShape) errors.push(`${tag}: life-drain has an unsupported execution shape for its range`);
    if (!Number.isInteger(action.execution?.durationMs) || action.execution.durationMs < 100 || action.execution.durationMs > 5000) {
      errors.push(`${tag}: life-drain execution.durationMs must be an integer from 100 to 5000`);
    }
    if (!Number.isInteger(action.execution?.recoveryMs) || action.execution.recoveryMs < 100 || action.execution.recoveryMs > 5000) {
      errors.push(`${tag}: life-drain execution.recoveryMs must be an integer from 100 to 5000`);
    }
    if (action.execution?.maxTargets !== 1) errors.push(`${tag}: life-drain requires execution.maxTargets 1`);
    const declaredEffects = action.statusEffects;
    if (!Array.isArray(declaredEffects) || declaredEffects.length < 2 || declaredEffects.length > 3) {
      errors.push(`${tag}: life-drain requires 2 or 3 status effects`);
    } else {
      const seenTypes = new Set();
      for (const effect of declaredEffects) {
        if (!effect || typeof effect !== "object" || Array.isArray(effect)) {
          errors.push(`${tag}: life-drain status effect must be an object`);
          continue;
        }
        if (Object.keys(effect).some(key => !["type", "duration", "value"].includes(key))) {
          errors.push(`${tag}: life-drain status effect has unknown fields`);
        }
        if (!LIFE_DRAIN_STATUS_TYPES.has(effect.type)) errors.push(`${tag}: unsupported life-drain status effect ${effect.type}`);
        if (seenTypes.has(effect.type)) errors.push(`${tag}: duplicate life-drain status effect ${effect.type}`);
        seenTypes.add(effect.type);
        if (!Number.isInteger(effect.duration) || effect.duration < 1 || effect.duration > 20) {
          errors.push(`${tag}: status effect duration must be an integer 1-20`);
        }
        if (typeof effect.value !== "number" || !Number.isFinite(effect.value) || effect.value <= 0 || effect.value > 1000) {
          errors.push(`${tag}: status effect value must be finite above 0; max 1000`);
        }
        if ((effect.type === "life_drain" || effect.type === "energy_drain") && effect.value > 100) {
          errors.push(`${tag}: percentage status effect value must be from 0 to 100`);
        }
      }
      if (!seenTypes.has("life_drain")) errors.push(`${tag}: life-drain requires a life_drain status effect`);
      if (!seenTypes.has("bleed") && !seenTypes.has("energy_drain")) errors.push(`${tag}: life-drain requires a bleed or energy_drain status effect`);
    }
    const strictError = validateStrictAction(action);
    if (strictError) errors.push(`${tag}: strict action validation failed: ${strictError}`);
  }
  if (canonicalActionJson(behaviorCounts) !== canonicalActionJson(EXPECTED_BEHAVIOR_COUNTS)) {
    errors.push(`Stage 2G config behavior counts differ from approved groups: ${JSON.stringify(behaviorCounts)}`);
  }
  if (powerIds.size !== EXPECTED_POWER_COUNT) {
    errors.push(`Stage 2G config must cover exactly ${EXPECTED_POWER_COUNT} unique powers (found ${powerIds.size})`);
  }
  const counts = config.expectedCounts ?? {};
  for (const key of ["expectedPowerCount", "expectedCharacterCount", "actionCountBefore", "actionCountAfter"]) {
    if (!Number.isInteger(counts[key])) errors.push(`expectedCounts.${key} must be an integer`);
  }
  if (counts.actionCountAfter !== counts.actionCountBefore + actions.length) {
    errors.push("expectedCounts.actionCountAfter must equal actionCountBefore + actions.length");
  }
  if (counts.expectedPowerCount !== 110 || counts.expectedCharacterCount !== 1404
    || counts.actionCountBefore !== 602 || counts.actionCountAfter !== 605) {
    errors.push("expectedCounts must match the approved Stage 2G transition (110 powers / 1404 characters / 602 -> 605 actions)");
  }
  const levels = config.powerLevels ?? {};
  for (const powerId of powerIds) {
    const level = levels[String(powerId)];
    if (!level) { errors.push(`powerLevels is missing power ${powerId}`); continue; }
    if (!Number.isInteger(level.energyCost) || level.energyCost < 0 || level.energyCost > 100) {
      errors.push(`powerLevels.${powerId}.energyCost must be an integer from 0 to 100`);
    }
    if (typeof level.cooldown !== "number" || !Number.isFinite(level.cooldown) || level.cooldown <= 0 || level.cooldown > 15) {
      errors.push(`powerLevels.${powerId}.cooldown must be a finite number from 0 to 15`);
    }
  }
  const legacy = config.legacyGuard;
  if (!legacy || legacy.powerId !== 8 || !legacy.action || legacy.action.name !== "Rapid Strikes") {
    errors.push("legacyGuard must describe Power 8 Rapid Strikes");
  }
  const legacyJump = config.legacyJumpGuard;
  if (!legacyJump || legacyJump.powerId !== 92 || !legacyJump.action || legacyJump.action.name !== "Elastic Bounce"
    || legacyJump.action.id !== undefined || legacyJump.action.execution?.behaviorId !== "jump") {
    errors.push("legacyJumpGuard must describe Power 92 legacy Elastic Bounce jump action");
  }
  return errors;
}

function analyzeMigration({ currentPowers, currentCharacters, config, configErrors }) {
  const errors = [...configErrors];
  const powersById = new Map(currentPowers.map(power => [power.id, power]));
  const counts = config.expectedCounts;
  const actionCountBefore = currentPowers.reduce((sum, power) => sum + (Array.isArray(power.actions) ? power.actions.length : 0), 0);
  if (currentPowers.length !== counts.expectedPowerCount) {
    errors.push(`power count is ${currentPowers.length}, expected ${counts.expectedPowerCount}`);
  }
  if (currentCharacters.length !== counts.expectedCharacterCount) {
    errors.push(`character count is ${currentCharacters.length}, expected ${counts.expectedCharacterCount}`);
  }
  if (actionCountBefore < counts.actionCountBefore || actionCountBefore > counts.actionCountAfter) {
    errors.push(`current action count ${actionCountBefore} is outside ${counts.actionCountBefore}-${counts.actionCountAfter}`);
  }
  const configuredActions = Array.isArray(config.actions)
    ? config.actions.filter(entry => entry && typeof entry === "object" && !Array.isArray(entry))
    : [];
  const intendedById = new Map(configuredActions.map(entry => [entry.actionId, entry]));
  const intendedIds = new Set(intendedById.keys());

  for (const power of currentPowers) {
    for (const action of power.actions ?? []) {
      const behavior = action?.execution?.behaviorId;
      if (intendedIds.has(action?.id)) {
        const expected = intendedById.get(action.id);
        if (expected && expected.powerId !== power.id) {
          errors.push(`action ${action.id} found in power ${power.id}, expected power ${expected.powerId}`);
        }
      } else if (TARGET_BEHAVIORS.has(behavior)) {
        if (!isLegacyJumpGuardAction(power.id, action, config)) {
          errors.push(`power ${power.id}: unexpected pre-existing ${behavior} action \"${action.id ?? action.name}\"`);
        }
      }
    }
  }

  const legacyPower = powersById.get(config.legacyGuard.powerId);
  if (!legacyPower) {
    errors.push(`legacy power ${config.legacyGuard.powerId} is missing`);
  } else {
    const legacyMatches = findLegacyRapidStrikes(legacyPower);
    if (legacyMatches.length !== 1) {
      errors.push(`legacy power ${config.legacyGuard.powerId} must contain exactly one Rapid Strikes action (found ${legacyMatches.length})`);
    } else {
      if (canonicalActionJson(legacyMatches[0]) !== canonicalActionJson(config.legacyGuard.action)) {
        errors.push("legacy Rapid Strikes action differs from the approved unchanged reference");
      }
      if (Object.prototype.hasOwnProperty.call(legacyMatches[0].execution ?? {}, "multiHit")) {
        errors.push("legacy Rapid Strikes must not have execution.multiHit");
      }
    }
  }

  const legacyJumpPower = powersById.get(config.legacyJumpGuard?.powerId);
  if (!legacyJumpPower) {
    errors.push(`legacy jump power ${config.legacyJumpGuard?.powerId} is missing`);
  } else {
    const legacyJumpMatches = findLegacyElasticBounce(legacyJumpPower);
    if (legacyJumpMatches.length !== 1) {
      errors.push(`legacy jump power ${config.legacyJumpGuard.powerId} must contain exactly one legacy Elastic Bounce action (found ${legacyJumpMatches.length})`);
    } else if (canonicalActionJson(legacyJumpMatches[0]) !== canonicalActionJson(config.legacyJumpGuard.action)) {
      errors.push("legacy Elastic Bounce action differs from the approved unchanged reference");
    }
  }

  const entriesByPower = new Map();
  for (const entry of configuredActions) {
    if (!entriesByPower.has(entry.powerId)) entriesByPower.set(entry.powerId, []);
    entriesByPower.get(entry.powerId).push(entry);
  }
  const powerPlans = [];
  const planCounts = {
    actionsToInsert: 0,
    actionsSkipped: 0,
    powersToUpdateActions: 0,
    powerFieldsToUpdate: 0,
    powersUpdated: 0,
    powersAlreadyEqual: 0,
    powersPlanned: entriesByPower.size,
  };
  for (const [powerId, rawEntries] of entriesByPower) {
    const entries = [...rawEntries].sort((a, b) => a.appendIndex - b.appendIndex || a.actionId.localeCompare(b.actionId));
    const current = powersById.get(powerId);
    const tag = `power ${powerId}`;
    if (!current) { errors.push(`${tag}: power is missing from the target database`); continue; }
    if (!entries.every((entry, index) => index === 0 || entries[index - 1].appendIndex < entry.appendIndex)) {
      errors.push(`${tag}: appendIndex values must be strictly increasing within the power`);
      continue;
    }
    const level = config.powerLevels?.[String(powerId)];
    const nextFields = {};
    const fieldsToUpdate = [];
    if (level) {
      if (current.energyCost !== undefined && current.energyCost !== level.energyCost) {
        errors.push(`${tag}: energyCost conflict (stored ${current.energyCost}, expected ${level.energyCost})`);
      } else if (current.energyCost === undefined) {
        fieldsToUpdate.push("energyCost");
        nextFields.energyCost = level.energyCost;
      }
      if (current.cooldown !== undefined && current.cooldown !== level.cooldown) {
        errors.push(`${tag}: cooldown conflict (stored ${current.cooldown}, expected ${level.cooldown})`);
      } else if (current.cooldown === undefined) {
        fieldsToUpdate.push("cooldown");
        nextFields.cooldown = level.cooldown;
      }
    }
    const fieldsChanged = fieldsToUpdate.length > 0;
    const currentActions = Array.isArray(current.actions) ? current.actions : [];
    const existingTargets = currentActions
      .map((action, index) => ({ action, index }))
      .filter(item => item.action?.id && entries.some(entry => entry.actionId === item.action.id));
    let existingMismatch = false;
    for (const existing of existingTargets) {
      const entry = entries.find(item => item.actionId === existing.action.id);
      if (canonicalActionJson(existing.action) !== canonicalActionJson(entry.action)) {
        errors.push(`${tag} action ${entry.actionId}: conflict — existing action differs from the approved Stage 2G action`);
        existingMismatch = true;
      }
      if (existing.index !== entry.appendIndex) {
        errors.push(`${tag} action ${entry.actionId}: conflict — existing action index ${existing.index} differs from appendIndex ${entry.appendIndex}`);
        existingMismatch = true;
      }
    }
    if (existingMismatch) continue;
    const nextActions = [...currentActions];
    const insertedActionIds = [];
    const skippedActionIds = [];
    for (const entry of entries) {
      const existing = currentActions.find(action => action?.id === entry.actionId);
      if (existing) {
        skippedActionIds.push(entry.actionId);
        continue;
      }
      const sameName = currentActions.find(action => typeof action?.name === "string"
        && action.name.trim().toLowerCase() === entry.actionName.trim().toLowerCase());
      if (sameName) {
        errors.push(`${tag} action ${entry.actionId}: conflict — action name already exists (id ${sameName.id ?? "legacy"})`);
        continue;
      }
      if (entry.appendIndex !== nextActions.length) {
        errors.push(`${tag} action ${entry.actionId}: conflict — appendIndex ${entry.appendIndex} is not the append position ${nextActions.length}`);
        continue;
      }
      nextActions.push(entry.action);
      insertedActionIds.push(entry.actionId);
    }
    const actionsChanged = insertedActionIds.length > 0;
    if (actionsChanged) {
      const planned = validatePowerActionsPatch(nextActions, currentActions, { power: current });
      if (!planned.ok) {
        errors.push(`${tag}: shared validator rejected planned actions: ${planned.error}`);
        continue;
      }
      for (const entry of entries) {
        const matches = nextActions.filter(action => action.id === entry.actionId);
        if (matches.length !== 1 || canonicalActionJson(matches[0]) !== canonicalActionJson(entry.action)) {
          errors.push(`${tag}: approved action ${entry.actionId} must be present exactly once with approved content`);
        }
        if (matches[0] && nextActions.indexOf(matches[0]) !== entry.appendIndex) {
          errors.push(`${tag}: approved action ${entry.actionId} planned index differs from appendIndex`);
        }
      }
      planCounts.actionsToInsert += insertedActionIds.length;
      planCounts.actionsSkipped += skippedActionIds.length;
      planCounts.powersToUpdateActions += 1;
      planCounts.powersUpdated += 1;
      planCounts.powerFieldsToUpdate += fieldsToUpdate.length;
      powerPlans.push({
        powerId,
        currentDoc: current,
        nextActions,
        actionsChanged: true,
        fieldsChanged,
        fieldsToUpdate,
        nextFields,
        insertedActionIds,
        skippedActionIds,
        entries,
      });
    } else {
      planCounts.actionsSkipped += skippedActionIds.length;
      planCounts.powerFieldsToUpdate += fieldsToUpdate.length;
      if (fieldsChanged) planCounts.powersUpdated += 1;
      else planCounts.powersAlreadyEqual += 1;
      powerPlans.push({
        powerId,
        currentDoc: current,
        nextActions: currentActions,
        actionsChanged: false,
        fieldsChanged,
        fieldsToUpdate,
        nextFields,
        insertedActionIds: [],
        skippedActionIds,
        entries,
      });
    }
  }
  const plannedActionCount = actionCountBefore + planCounts.actionsToInsert;
  if (plannedActionCount !== counts.actionCountAfter) {
    errors.push(`planned final action count ${plannedActionCount} differs from expected ${counts.actionCountAfter}`);
  }
  const hasChanges = planCounts.actionsToInsert > 0 || planCounts.powerFieldsToUpdate > 0;
  return {
    errors,
    powerPlans,
    counts: planCounts,
    hasChanges,
    currentActionCount: actionCountBefore,
    plannedActionCount,
    alreadyApplied: !hasChanges && planCounts.actionsSkipped === configuredActions.length,
  };
}

function backupPathOutsideRepo(backupDir) {
  const relative = path.relative(ROOT, backupDir);
  return Boolean(relative) && relative.startsWith("..") && !path.isAbsolute(relative);
}
function verifyBackupChecksums(backupDir) {
  const sumsFile = path.join(backupDir, "SHA256SUMS");
  if (!fs.existsSync(sumsFile)) throw new Error(`Backup SHA256SUMS is missing: ${sumsFile}`);
  const lines = fs.readFileSync(sumsFile, "utf8").split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match) throw new Error(`Malformed SHA256SUMS line: ${line}`);
    const actual = sha256File(path.join(backupDir, match[2]));
    if (actual !== match[1]) throw new Error(`Backup checksum mismatch for ${match[2]}`);
  }
}
function createBackup({ allPowers, hashes, options, config, configSha256, analysis }) {
  if (!options.backupDir) throw new Error("Apply requires --backup-dir=<folder outside the repository>");
  const backupDir = path.resolve(options.backupDir);
  if (!backupPathOutsideRepo(backupDir)) {
    throw new Error(`Backup directory must be outside the repository/git tree: ${backupDir}`);
  }
  if (fs.existsSync(backupDir)) throw new Error(`Backup directory already exists and backups are immutable: ${backupDir}`);
  fs.mkdirSync(path.dirname(backupDir), { recursive: true });
  fs.mkdirSync(backupDir, { recursive: false });
  const state = {
    generatedAt: new Date().toISOString(),
    tool: TOOL,
    batchId: config.batchId,
    database: options.database,
    uriHost: new URL(options.uri).host,
    config: { path: path.resolve(options.config), sha256: configSha256 },
    preImageHash: hashes.preImageHash,
    fullPowersHash: hashes.fullPowersHash,
    fullCharactersHash: hashes.fullCharactersHash,
    counts: hashes.counts,
    powerHashes: hashes.powerHashes,
    touchedPowerIds: analysis.powerPlans.map(plan => plan.powerId).sort((a, b) => a - b),
    restorePowerIds: analysis.powerPlans.filter(plan => plan.actionsChanged || plan.fieldsChanged).map(plan => plan.powerId).sort((a, b) => a - b),
    allPowerCount: allPowers.length,
  };
  const powersFile = path.join(backupDir, "powers.json");
  const manifestFile = path.join(backupDir, "manifest.json");
  const sumsFile = path.join(backupDir, "SHA256SUMS");
  fs.writeFileSync(powersFile, EJSON.stringify(allPowers, null, 2));
  fs.writeFileSync(manifestFile, JSON.stringify(state, null, 2));
  fs.writeFileSync(sumsFile, [
    `${sha256File(powersFile)}  powers.json`,
    `${sha256File(manifestFile)}  manifest.json`,
    "",
  ].join("\n"));
  verifyBackupChecksums(backupDir);
  return { backupDir, manifest: state };
}
function readBackup(backupDir) {
  const resolved = path.resolve(backupDir);
  verifyBackupChecksums(resolved);
  const manifest = JSON.parse(fs.readFileSync(path.join(resolved, "manifest.json"), "utf8"));
  const powers = EJSON.parse(fs.readFileSync(path.join(resolved, "powers.json"), "utf8"));
  const backupPowersHash = hashValue(sortById(powers).map(power => ({ id: power.id, hash: hashDoc(power) })));
  if (backupPowersHash !== manifest.fullPowersHash) {
    throw new Error("Backup powers.json does not match the manifest fullPowersHash");
  }
  return { backupDir: resolved, manifest, powers };
}
function validateDryRunReport({ dryReport, config, configSha256, hashesBefore, database, host }) {
  const errors = [];
  if (!dryReport) return ["Missing --dry-run-report=<dry-run.json> for the current local state"];
  if (dryReport.success !== true) errors.push("Dry-run report is not a successful dry-run report");
  if (dryReport.mode !== "dry-run") errors.push(`Dry-run report mode is ${dryReport.mode}, expected dry-run`);
  if (dryReport.batchId !== config.batchId) errors.push(`Dry-run report batch ${dryReport.batchId} differs from ${config.batchId}`);
  if (dryReport.environment?.database !== database) errors.push("Dry-run report database differs from target database");
  const reportHost = dryReport.environment?.uriHost ?? dryReport.environment?.host;
  if (reportHost !== host) errors.push("Dry-run report host differs from target host");
  if (dryReport.config?.sha256 !== configSha256) errors.push("Stage 2G config changed since dry-run report; run a fresh dry-run before apply");
  const expectedPreImageHash = dryReport.preImageHash ?? null;
  if (!expectedPreImageHash) errors.push("Dry-run report does not contain preImageHash");
  else {
    if (dryReport.hashes?.preImageHash !== expectedPreImageHash) errors.push("Dry-run report preImageHash does not match hashes.preImageHash");
    if (expectedPreImageHash !== hashesBefore?.preImageHash) {
      errors.push(`Concurrent change detected: current pre-image hash ${hashesBefore?.preImageHash} differs from dry-run report hash ${expectedPreImageHash}`);
    }
  }
  return errors;
}
function multiHitActionsSnapshot(powers) {
  return powers.flatMap(power => (power.actions ?? [])
    .filter(action => action?.execution && Object.prototype.hasOwnProperty.call(action.execution, "multiHit"))
    .map(action => ({ powerId: power.id, action })));
}

async function postVerify({ allPowers, allCharacters, currentPowers, hashesBefore, config, analysis, expectedInserted }) {
  const errors = [];
  const afterHashes = computeStateHashes(allPowers, allCharacters);
  const afterById = new Map(allPowers.map(power => [power.id, power]));
  const touchedIds = new Set(config.actions.map(entry => entry.powerId));
  const checks = {};
  checks.powerCountUnchanged = afterHashes.counts.powers === hashesBefore.counts.powers;
  checks.characterCountUnchanged = afterHashes.counts.characters === hashesBefore.counts.characters;
  checks.charactersUnchanged = afterHashes.fullCharactersHash === hashesBefore.fullCharactersHash;
  checks.actionCountIsExpected = afterHashes.counts.actions === config.expectedCounts.actionCountAfter;
  checks.insertedCountExpected = afterHashes.counts.actions === hashesBefore.counts.actions + expectedInserted;
  if (!checks.powerCountUnchanged) errors.push("power count changed");
  if (!checks.characterCountUnchanged) errors.push("character count changed");
  if (!checks.charactersUnchanged) errors.push("character collection changed during Stage 2G migration");
  if (!checks.actionCountIsExpected) errors.push(`final action count ${afterHashes.counts.actions}, expected ${config.expectedCounts.actionCountAfter}`);
  if (!checks.insertedCountExpected) errors.push(`inserted action count differs from planned ${expectedInserted}`);

  let untouchedPowersUnchanged = true;
  for (const before of currentPowers) {
    if (touchedIds.has(before.id)) continue;
    const after = afterById.get(before.id);
    if (!after || canonicalDoc(after) !== canonicalDoc(before)) {
      untouchedPowersUnchanged = false;
      errors.push(`untouched power ${before.id} changed or is missing`);
    }
  }
  checks.untouchedPowersUnchanged = untouchedPowersUnchanged;

  let existingActionsPreserved = true;
  let powerFieldsPreserved = true;
  let powerLevelsApplied = true;
  let allStage2GActionsExact = true;
  for (const plan of analysis.powerPlans) {
    const before = plan.currentDoc;
    const after = afterById.get(plan.powerId);
    if (!after) { errors.push(`touched power ${plan.powerId} missing after apply`); continue; }
    const beforeOther = { ...before, actions: undefined, energyCost: undefined, cooldown: undefined };
    const afterOther = { ...after, actions: undefined, energyCost: undefined, cooldown: undefined };
    if (canonicalActionJson(beforeOther) !== canonicalActionJson(afterOther)) {
      powerFieldsPreserved = false;
      errors.push(`power ${plan.powerId}: fields other than actions/energyCost/cooldown changed`);
    }
    const level = config.powerLevels[String(plan.powerId)];
    if (before.energyCost === undefined) {
      if (after.energyCost !== level.energyCost) { powerLevelsApplied = false; errors.push(`power ${plan.powerId}: energyCost was not set to approved ${level.energyCost}`); }
    } else if (after.energyCost !== before.energyCost) {
      powerFieldsPreserved = false;
      errors.push(`power ${plan.powerId}: existing energyCost changed`);
    }
    if (before.cooldown === undefined) {
      if (after.cooldown !== level.cooldown) { powerLevelsApplied = false; errors.push(`power ${plan.powerId}: cooldown was not set to approved ${level.cooldown}`); }
    } else if (after.cooldown !== before.cooldown) {
      powerFieldsPreserved = false;
      errors.push(`power ${plan.powerId}: existing cooldown changed`);
    }
    const beforeActions = Array.isArray(before.actions) ? before.actions : [];
    const afterActions = Array.isArray(after.actions) ? after.actions : [];
    if (canonicalActionJson(afterActions.slice(0, beforeActions.length)) !== canonicalActionJson(beforeActions)) {
      existingActionsPreserved = false;
      errors.push(`power ${plan.powerId}: existing action array prefix changed`);
    }
    for (const entry of plan.entries) {
      const matches = afterActions
        .map((action, index) => ({ action, index }))
        .filter(item => item.action?.id === entry.actionId);
      if (matches.length !== 1
        || canonicalActionJson(matches[0].action) !== canonicalActionJson(entry.action)
        || matches[0].index !== entry.appendIndex) {
        allStage2GActionsExact = false;
        errors.push(`power ${plan.powerId}: Stage 2G action ${entry.actionId} is missing, differs, or has the wrong index`);
      }
    }
    if (afterActions.length !== beforeActions.length + plan.insertedActionIds.length) {
      errors.push(`power ${plan.powerId}: final action count ${afterActions.length} differs from plan`);
    }
  }
  checks.existingActionsPreserved = existingActionsPreserved;
  checks.powerFieldsPreserved = powerFieldsPreserved;
  checks.powerLevelsApplied = powerLevelsApplied;
  checks.allStage2GActionsExact = allStage2GActionsExact;

  const legacyBeforePower = currentPowers.find(power => power.id === config.legacyGuard.powerId);
  const legacyAfterPower = afterById.get(config.legacyGuard.powerId);
  const legacyBeforeMatches = findLegacyRapidStrikes(legacyBeforePower);
  const legacyAfterMatches = findLegacyRapidStrikes(legacyAfterPower);
  checks.legacyRapidStrikesUnchanged = Boolean(
    legacyBeforePower && legacyAfterPower
    && legacyBeforeMatches.length === 1 && legacyAfterMatches.length === 1
    && canonicalActionJson(legacyAfterMatches[0]) === canonicalActionJson(config.legacyGuard.action)
    && canonicalActionJson(legacyAfterMatches[0]) === canonicalActionJson(legacyBeforeMatches[0])
    && !Object.prototype.hasOwnProperty.call(legacyAfterMatches[0].execution ?? {}, "multiHit"),
  );
  const legacyGuardEvidence = {
    powerId: config.legacyGuard.powerId,
    actionName: config.legacyGuard.action?.name ?? null,
    beforeMatchCount: legacyBeforeMatches.length,
    afterMatchCount: legacyAfterMatches.length,
    beforeHash: legacyBeforeMatches.length === 1 ? hashValue(legacyBeforeMatches[0]) : null,
    afterHash: legacyAfterMatches.length === 1 ? hashValue(legacyAfterMatches[0]) : null,
    approvedReferenceHash: hashValue(config.legacyGuard.action),
    afterHasMultiHit: Boolean(
      legacyAfterMatches[0]
      && Object.prototype.hasOwnProperty.call(legacyAfterMatches[0].execution ?? {}, "multiHit"),
    ),
    comparisonScope: "Power 8 Rapid Strikes action only (Power 8 may append approved Stage 2G actions)",
  };
  if (!checks.legacyRapidStrikesUnchanged) errors.push("legacy Rapid Strikes changed after apply");

  const legacyJumpBeforePower = currentPowers.find(power => power.id === config.legacyJumpGuard?.powerId);
  const legacyJumpAfterPower = afterById.get(config.legacyJumpGuard?.powerId);
  const legacyJumpBeforeMatches = findLegacyElasticBounce(legacyJumpBeforePower);
  const legacyJumpAfterMatches = findLegacyElasticBounce(legacyJumpAfterPower);
  checks.legacyElasticBounceUnchanged = Boolean(
    legacyJumpBeforePower && legacyJumpAfterPower
    && legacyJumpBeforeMatches.length === 1 && legacyJumpAfterMatches.length === 1
    && canonicalActionJson(legacyJumpAfterMatches[0]) === canonicalActionJson(config.legacyJumpGuard.action)
    && canonicalActionJson(legacyJumpAfterMatches[0]) === canonicalActionJson(legacyJumpBeforeMatches[0]),
  );
  const legacyJumpGuardEvidence = {
    powerId: config.legacyJumpGuard?.powerId,
    actionName: config.legacyJumpGuard?.action?.name ?? null,
    beforeMatchCount: legacyJumpBeforeMatches.length,
    afterMatchCount: legacyJumpAfterMatches.length,
    beforeHash: legacyJumpBeforeMatches.length === 1 ? hashValue(legacyJumpBeforeMatches[0]) : null,
    afterHash: legacyJumpAfterMatches.length === 1 ? hashValue(legacyJumpAfterMatches[0]) : null,
    approvedReferenceHash: hashValue(config.legacyJumpGuard?.action),
    comparisonScope: "Power 92 legacy Elastic Bounce action only (preserved unchanged, not a Stage 2G configured action)",
  };
  if (!checks.legacyElasticBounceUnchanged) errors.push("legacy Elastic Bounce changed after apply");

  const beforeMultiHit = multiHitActionsSnapshot(currentPowers);
  const afterMultiHit = multiHitActionsSnapshot(allPowers);
  checks.d1MultiHitActionsPreserved = beforeMultiHit.length === 4
    && canonicalActionJson(beforeMultiHit) === canonicalActionJson(afterMultiHit);
  if (!checks.d1MultiHitActionsPreserved) errors.push("D1 multi-hit actions or power 8 legacy compatibility changed after apply");

  const intendedIds = new Set(config.actions.map(entry => entry.actionId));
  let onlyIntendedStage2GActions = true;
  let configuredCount = 0;
  for (const power of allPowers) {
    for (const action of power.actions ?? []) {
      const behavior = action?.execution?.behaviorId;
      if (TARGET_BEHAVIORS.has(behavior)) {
        if (!intendedIds.has(action.id) && !isLegacyJumpGuardAction(power.id, action, config)) {
          onlyIntendedStage2GActions = false;
          errors.push(`power ${power.id}: unintended ${behavior} action ${action.id ?? action.name}`);
        }
      }
      if (intendedIds.has(action?.id)) {
        const entry = config.actions.find(item => item.actionId === action.id);
        if (entry && entry.powerId === power.id && canonicalActionJson(action) === canonicalActionJson(entry.action)) {
          configuredCount += 1;
        }
      }
    }
  }
  checks.onlyIntendedStage2GActions = onlyIntendedStage2GActions;
  checks.threeStage2GActionsConfigured = configuredCount === EXPECTED_ACTION_COUNT;
  if (!onlyIntendedStage2GActions) errors.push("unexpected Stage 2G behavior actions exist");
  if (!checks.threeStage2GActionsConfigured) errors.push(`expected ${EXPECTED_ACTION_COUNT} configured Stage 2G actions, found ${configuredCount}`);
  return { errors, afterHashes, checks, legacyGuardEvidence, legacyJumpGuardEvidence };
}

async function runMigration({ client, options, config, envReportBase }) {
  const configErrors = validateConfig(config);
  const configSha256 = fileDigest(options.config);
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const currentPowers = await powersCollection.find({}).toArray();
  const currentCharacters = await charactersCollection.find({}).toArray();
  const hashesBefore = computeStateHashes(currentPowers, currentCharacters);
  const analysis = analyzeMigration({ currentPowers, currentCharacters, config, configErrors });
  const errors = [...analysis.errors];
  if (options.apply && !options.dryRunReport) errors.push("Missing --dry-run-report=<dry-run.json> for --apply");
  if (options.dryRunReport) {
    const dryReport = readJson(options.dryRunReport, "dry-run-report");
    errors.push(...validateDryRunReport({
      dryReport,
      config,
      configSha256,
      hashesBefore,
      database: options.database,
      host: new URL(options.uri).host,
    }));
  }
  const baseReport = {
    ...envReportBase,
    mode: options.apply ? "apply" : "dry-run",
    batchId: config.batchId,
    localOnly: true,
    config: { path: path.resolve(options.config), sha256: configSha256 },
    preImageHash: hashesBefore.preImageHash,
    hashes: hashesBefore,
    countsBefore: hashesBefore.counts,
    expectedCounts: config.expectedCounts,
    plannedChanges: analysis.counts,
    hasChanges: analysis.hasChanges,
    alreadyApplied: analysis.alreadyApplied,
    powerPlans: analysis.powerPlans.map(plan => ({
      powerId: plan.powerId,
      insertedActionIds: plan.insertedActionIds,
      skippedActionIds: plan.skippedActionIds,
      actionsChanged: plan.actionsChanged,
      fieldsChanged: plan.fieldsChanged,
      fieldsToUpdate: plan.fieldsToUpdate,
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
        localDatabaseOnly: true,
        approvedStage2GActionsOnly: true,
        existingActionsPreserved: true,
        onlyIntendedStage2GActions: true,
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
      alreadyApplied: report.alreadyApplied,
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
  if (analysis.hasChanges) {
    try {
      backup = createBackup({
        allPowers: currentPowers,
        hashes: hashesBefore,
        options,
        config,
        configSha256,
        analysis,
      });
    } catch (error) {
      const report = { ...baseReport, success: false, stage: "backup", errors: [errorMessage(error)] };
      const reportPath = writeReport(options, report);
      console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: "backup", errors: report.errors, reportPath }, null, 2));
      process.exitCode = 1;
      return;
    }
  }
  const initialById = new Map(currentPowers.map(power => [power.id, power]));
  const appliedIds = [];
  try {
    for (const plan of analysis.powerPlans) {
      if (!plan.actionsChanged && !plan.fieldsChanged) continue;
      const latest = await powersCollection.findOne({ id: plan.powerId });
      if (!latest || hashDoc(latest) !== hashesBefore.powerHashes[String(plan.powerId)]) {
        throw new Error(`Concurrent change detected on power ${plan.powerId} before write`);
      }
      const updateFields = {
        ...(plan.actionsChanged ? { actions: plan.nextActions } : {}),
        ...plan.nextFields,
      };
      const result = await powersCollection.updateOne({ id: plan.powerId }, { $set: updateFields });
      if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
        throw new Error(`Power ${plan.powerId} update did not modify exactly one document`);
      }
      appliedIds.push(plan.powerId);
    }
  } catch (error) {
    for (const powerId of appliedIds) {
      const original = initialById.get(powerId);
      if (original) await powersCollection.replaceOne({ _id: original._id }, original);
    }
    const report = {
      ...baseReport,
      success: false,
      stage: "apply",
      backupDir: backup?.backupDir ?? null,
      appliedPowerIdsBeforeFailure: appliedIds,
      errors: [errorMessage(error)],
    };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: report.mode, batchId: report.batchId, success: false, stage: "apply", errors: report.errors, backupDir: report.backupDir, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }

  const afterPowers = await powersCollection.find({}).toArray();
  const afterCharacters = await charactersCollection.find({}).toArray();
  const expectedInserted = analysis.counts.actionsToInsert;
  const verification = await postVerify({
    allPowers: afterPowers,
    allCharacters: afterCharacters,
    currentPowers,
    hashesBefore,
    config,
    analysis,
    expectedInserted,
  });
  const success = verification.errors.length === 0;
  const report = {
    ...baseReport,
    success,
    stage: verification.errors.length ? "post-verify" : "apply",
    backupDir: backup?.backupDir ?? null,
    appliedPowerLevels: Object.fromEntries(analysis.powerPlans.map(plan => [String(plan.powerId), config.powerLevels[String(plan.powerId)]])),
    insertedActionIds: analysis.powerPlans.flatMap(plan => plan.insertedActionIds),
    skippedActionIds: analysis.powerPlans.flatMap(plan => plan.skippedActionIds),
    appliedPowerIds: appliedIds,
    noOpApply: !analysis.hasChanges,
    afterHashes: verification.afterHashes,
    countsAfter: verification.afterHashes.counts,
    postChecks: verification.checks,
    legacyGuardEvidence: verification.legacyGuardEvidence,
    errors: verification.errors,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: report.mode,
    batchId: report.batchId,
    success: report.success,
    environment: report.environment,
    backupDir: report.backupDir,
    countsBefore: report.countsBefore,
    countsAfter: report.countsAfter,
    plannedChanges: report.plannedChanges,
    insertedActionIds: report.insertedActionIds,
    skippedActionIds: report.skippedActionIds,
    appliedPowerIds: report.appliedPowerIds,
    noOpApply: report.noOpApply,
    postChecks: report.postChecks,
    legacyGuardEvidence: report.legacyGuardEvidence,
    errors: report.errors,
    reportPath,
  }, null, 2));
  if (!success) process.exitCode = 1;
}

async function runRollback({ client, options, config }) {
  if (!options.backupDir) throw new Error("Rollback requires --backup-dir=<verified backup folder>");
  const backup = readBackup(options.backupDir);
  const { manifest, powers: backupPowers } = backup;
  const host = new URL(options.uri).host;
  const errors = [];
  if (manifest.batchId !== config.batchId) errors.push(`Backup batch ${manifest.batchId} differs from ${config.batchId}`);
  if (manifest.database !== options.database) errors.push(`Backup database ${manifest.database} differs from target ${options.database}`);
  if (manifest.uriHost !== host) errors.push(`Backup host ${manifest.uriHost} differs from target ${host}`);
  if (manifest.config?.sha256 !== fileDigest(options.config)) errors.push("Stage 2G config changed since backup; refusing rollback");
  const db = client.db(options.database);
  const powersCollection = db.collection("powers");
  const charactersCollection = db.collection("characters");
  const currentPowers = await powersCollection.find({}).toArray();
  const currentCharacters = await charactersCollection.find({}).toArray();
  const hashesBefore = computeStateHashes(currentPowers, currentCharacters);
  if (errors.length) {
    const report = { ...envReportBase(options), batchId: config.batchId, success: false, stage: "validation", errors, backupDir: backup.backupDir };
    const reportPath = writeReport(options, report);
    console.log(JSON.stringify({ mode: "rollback", batchId: config.batchId, success: false, stage: "validation", errors, backupDir: backup.backupDir, reportPath }, null, 2));
    process.exitCode = 1;
    return;
  }
  const backupById = new Map(backupPowers.map(power => [power.id, power]));
  const restoredPowerIds = [];
  for (const powerId of manifest.restorePowerIds ?? []) {
    const original = backupById.get(powerId);
    if (!original) { errors.push(`Backup is missing power ${powerId}`); continue; }
    const result = await powersCollection.replaceOne({ _id: original._id }, original, { upsert: true });
    if (result.matchedCount > 1) errors.push(`Power ${powerId} rollback matched multiple documents`);
    restoredPowerIds.push(powerId);
  }
  const afterPowers = await powersCollection.find({}).toArray();
  const afterCharacters = await charactersCollection.find({}).toArray();
  const afterHashes = computeStateHashes(afterPowers, afterCharacters);
  const afterById = new Map(afterPowers.map(power => [power.id, power]));
  const checks = {};
  checks.restoredExactPreImage = afterHashes.preImageHash === manifest.preImageHash;
  checks.charactersUnchanged = afterHashes.fullCharactersHash === manifest.fullCharactersHash;
  checks.powerCountRestored = afterHashes.counts.powers === manifest.counts.powers;
  checks.actionCountRestored = afterHashes.counts.actions === manifest.counts.actions;
  checks.characterCountRestored = afterHashes.counts.characters === manifest.counts.characters;
  if (!checks.restoredExactPreImage) errors.push("Post-rollback preImageHash differs from backup pre-image");
  if (!checks.charactersUnchanged) errors.push("Character collection differs from backup pre-image");
  const legacyPower = afterById.get(config.legacyGuard.powerId);
  const legacyMatches = findLegacyRapidStrikes(legacyPower);
  checks.legacyRapidStrikesUnchanged = legacyMatches.length === 1
    && canonicalActionJson(legacyMatches[0]) === canonicalActionJson(config.legacyGuard.action)
    && !Object.prototype.hasOwnProperty.call(legacyMatches[0].execution ?? {}, "multiHit");
  if (!checks.legacyRapidStrikesUnchanged) errors.push("Legacy Rapid Strikes differs after rollback");
  const targetIds = new Set(config.actions.map(entry => entry.actionId));
  let stage2GAbsent = true;
  for (const power of afterPowers) {
    for (const action of power.actions ?? []) {
      if (action?.id && targetIds.has(action.id)) stage2GAbsent = false;
    }
  }
  checks.stage2GActionsAbsent = stage2GAbsent;
  if (!stage2GAbsent) errors.push("Stage 2G actions remain after rollback");
  const success = errors.length === 0;
  const report = {
    ...envReportBase(options),
    mode: "rollback",
    batchId: config.batchId,
    localOnly: true,
    backupDir: backup.backupDir,
    success,
    stage: "rollback",
    restoredPowerIds,
    hashesBefore,
    afterHashes,
    checks,
    errors,
  };
  const reportPath = writeReport(options, report);
  console.log(JSON.stringify({
    mode: "rollback",
    batchId: config.batchId,
    success,
    backupDir: backup.backupDir,
    restoredPowerIds,
    counts: afterHashes.counts,
    checks,
    errors,
    reportPath,
  }, null, 2));
  if (!success) process.exitCode = 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  assertLocalMongoUri(options.uri);
  assertStage1DatabaseName(options.database);
  const config = readJson(options.config, "config");
  const client = new MongoClient(options.uri, { maxPoolSize: 5 });
  try {
    await client.connect();
    if (options.rollback) await runRollback({ client, options, config });
    else await runMigration({ client, options, config, envReportBase: envReportBase(options) });
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
