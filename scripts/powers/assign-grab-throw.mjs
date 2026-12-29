#!/usr/bin/env node
/**
 * Create the dedicated "Grab and Throw" power and assign it to Hulk, Superman,
 * Shazam and Thor without changing any existing power assignment.
 *
 * The default mode is a read-only dry run. Writes require --apply. Writing to
 * a non-local MongoDB host also requires the explicit --allow-remote flag.
 *
 * Usage:
 *   node scripts/powers/assign-grab-throw.mjs
 *   node scripts/powers/assign-grab-throw.mjs --apply
 *   node scripts/powers/assign-grab-throw.mjs --apply --allow-remote
 *   node scripts/powers/assign-grab-throw.mjs --report=path/to/report.json
 *   node scripts/powers/assign-grab-throw.mjs --uri=mongodb://127.0.0.1:27019 --apply
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DB_NAME = "test";
const POWER_ID_FALLBACK = 111;
const POWER_NAME = "Grab and Throw";
const POWER_VALUE = "Grab and Throw";
const ACTION_ID = "grab-and-throw";
const POWER_DEFINITION = {
  value: POWER_VALUE,
  name: POWER_NAME,
  img: "https://media3.giphy.com/media/D7z8JfNANqahW/200w.gif?cid=6c09b9529helgbe2c9mv8fsl57f0bh2nfpvihhxp400qzkwb&ep=v1_gifs_search&rid=200w.gif&ct=g",
  description: "Grab one nearby living target, hold it in a two-handed grip, and throw it to a legal destination.",
  score: 60000,
  tier: 3,
  logo: "",
  activationType: "Action",
  duration: "Instantaneous",
  range: "Melee",
  staminaCost: "",
  targetType: "Single Target",
  combatRole: "Control",
  energyCost: 22,
  cooldown: 4,
  actions: [
    {
      id: ACTION_ID,
      name: "Grab and Throw",
      description: "Grab a valid target, hold it, and throw it to a legal destination.",
      combatRole: "Control",
      activationType: "Action",
      range: "Melee",
      targetType: "Single Target",
      isDefault: true,
      execution: {
        behaviorId: "grab-throw",
        mechanic: "strength",
        motion: "grab",
        bodyPart: "both-arms",
        durationMs: 600,
        recoveryMs: 400,
        maxTargets: 1,
      },
    },
  ],
};
const TARGET_HEROES = [
  { id: 332, name: "Hulk", slug: "332-hulk/Marvel Comics" },
  { id: 644, name: "Superman", slug: "644-superman/DC Comics" },
  { id: 156, name: "Shazam", slug: "156-Shazam/DC Comics" },
  { id: 659, name: "Thor", slug: "659-thor/Marvel Comics" },
];

function parseEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs.readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter(line => line && !line.startsWith("#") && line.includes("="))
      .map(line => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1).trim().replace(/^"|"$/g, "")];
      }),
  );
}

function parseArgs(argv) {
  const options = { apply: false, allowRemote: false, report: null, uri: null };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--allow-remote") options.allowRemote = true;
    else if (arg.startsWith("--report=")) options.report = arg.slice("--report=".length);
    else if (arg.startsWith("--uri=")) options.uri = arg.slice("--uri=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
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

function canonicalHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function powerMatchesDefinition(power) {
  if (!power) return false;
  if (power.name !== POWER_NAME || power.value !== POWER_VALUE) return false;
  if (power.combatRole !== "Control" || power.range !== "Melee" || power.targetType !== "Single Target") return false;
  if (power.energyCost !== 22 || power.cooldown !== 4 || power.score !== 60000 || power.tier !== 3) return false;
  const actions = Array.isArray(power.actions) ? power.actions : [];
  if (actions.length !== 1) return false;
  const action = actions[0];
  if (action.id !== ACTION_ID || action.name !== "Grab and Throw" || action.isDefault !== true) return false;
  if (action.combatRole !== "Control" || action.range !== "Melee" || action.targetType !== "Single Target") return false;
  const execution = action.execution ?? {};
  return execution.behaviorId === "grab-throw"
    && execution.mechanic === "strength"
    && execution.motion === "grab"
    && execution.bodyPart === "both-arms"
    && execution.durationMs === 600
    && execution.recoveryMs === 400
    && execution.maxTargets === 1;
}

function hasPowerReference(powers, powerId, powerName) {
  if (!Array.isArray(powers)) return false;
  return powers.some(reference => {
    if (typeof reference === "number") return reference === powerId;
    if (typeof reference === "string") return reference.trim().toLowerCase() === powerName.toLowerCase();
    if (reference && typeof reference === "object") {
      return reference.id === powerId || (typeof reference.name === "string" && reference.name.trim().toLowerCase() === powerName.toLowerCase());
    }
    return false;
  });
}

function summarizePowers(powers) {
  return Array.isArray(powers) ? powers : [];
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  const env = {
    ...parseEnvFile(path.join(ROOT, ".env")),
    ...parseEnvFile(path.join(ROOT, ".env.local")),
  };
  const uri = options.uri || process.env.MONGODB_URI || env.MONGODB_URI;
  if (!uri) throw new Error("Missing MONGODB_URI. Set it in .env.local or pass --uri=.");
  const local = isLocalHost(uri);
  if (options.apply && !local && !options.allowRemote) {
    throw new Error("Refusing to write to a non-local database without --allow-remote.");
  }
  let host = "unknown";
  try { host = new URL(uri).host; } catch { /* keep unknown */ }

  const client = new MongoClient(uri, { maxPoolSize: 5 });
  await client.connect();
  try {
    const db = client.db(DB_NAME);
    const characters = db.collection("characters");
    const powers = db.collection("powers");

    const beforePowers = await powers.find({}).toArray();
    const beforeHeroes = await characters.find({ id: { $in: TARGET_HEROES.map(hero => hero.id) } }).toArray();
    const byId = new Map(beforeHeroes.map(hero => [hero.id, hero]));
    for (const target of TARGET_HEROES) {
      const hero = byId.get(target.id);
      if (!hero) throw new Error(`Missing target hero #${target.id} ${target.name}.`);
      if (hero.name !== target.name || hero.slug !== target.slug) {
        throw new Error(`Hero #${target.id} identity mismatch: found ${hero.name} / ${hero.slug}.`);
      }
    }

    const existingDedicated = beforePowers.filter(power => (
      power.name === POWER_NAME
      || power.value === POWER_VALUE
      || (Array.isArray(power.actions) && power.actions.some(action => action?.id === ACTION_ID))
      || (Array.isArray(power.actions) && power.actions.some(action => action?.execution?.behaviorId === "grab-throw"))
    ));
    if (existingDedicated.length > 1) {
      throw new Error("More than one power matches Grab and Throw or grab-throw; review before changing anything.");
    }
    let dedicated = existingDedicated[0] ?? null;
    if (dedicated && !powerMatchesDefinition(dedicated)) {
      throw new Error(`Existing power #${dedicated.id} matches the name or action but not the approved configuration. Review before changing anything.`);
    }
    const maxPowerId = beforePowers.reduce((max, power) => Math.max(max, Number(power.id) || 0), 0);
    const targetPowerId = dedicated ? dedicated.id : Math.max(maxPowerId + 1, POWER_ID_FALLBACK);
    if (!dedicated && beforePowers.some(power => power.id === targetPowerId)) {
      throw new Error(`Power id ${targetPowerId} is already in use.`);
    }
    if (beforePowers.some(power => power.id !== targetPowerId && hasPowerReference([power.id], targetPowerId, POWER_NAME))) {
      throw new Error(`Power id ${targetPowerId} is already referenced.`);
    }

    const alreadyAssignedOutsideTargets = await characters.find(
      { powers: targetPowerId, id: { $nin: TARGET_HEROES.map(hero => hero.id) } },
      { projection: { _id: 0, id: 1, name: 1, powers: 1 } },
    ).toArray();
    if (dedicated && alreadyAssignedOutsideTargets.length) {
      throw new Error(`Power #${targetPowerId} is already assigned outside the approved four heroes: ${alreadyAssignedOutsideTargets.map(hero => hero.id).join(", ")}.`);
    }

    const unassignedVariants = await characters.find(
      {
        id: { $nin: TARGET_HEROES.map(hero => hero.id) },
        name: { $regex: "hulk|superman|shazam|thor", $options: "i" },
      },
      { projection: { _id: 0, id: 1, name: 1, powers: 1 } },
    ).sort({ name: 1 }).toArray();

    const plannedAssignments = TARGET_HEROES.map(target => {
      const hero = byId.get(target.id);
      const before = summarizePowers(hero.powers);
      const already = hasPowerReference(before, targetPowerId, POWER_NAME);
      const after = already ? [...before] : [...before, targetPowerId];
      return {
        id: hero.id,
        name: hero.name,
        slug: hero.slug,
        alreadyAssigned: already,
        before,
        after,
      };
    });

    const report = {
      generatedAt: new Date().toISOString(),
      mode: options.apply ? "apply" : "dry-run",
      environment: {
        host,
        database: DB_NAME,
        localDatabase: local,
        productionWriteRequiresApproval: !local,
      },
      power: {
        existing: Boolean(dedicated),
        id: targetPowerId,
        name: POWER_NAME,
        actionId: ACTION_ID,
        configuration: POWER_DEFINITION,
      },
      heroAssignments: plannedAssignments,
      unrelatedMatchingHeroRecordsNotAssigned: unassignedVariants.map(hero => ({
        id: hero.id,
        name: hero.name,
        powers: hero.powers,
      })),
      preservation: {
        beforePowerCount: beforePowers.length,
        beforeCharacterCount: await characters.countDocuments({}),
        powerIdsExcludingDedicatedHashBefore: canonicalHash(
          beforePowers.filter(power => power.id !== targetPowerId).sort((a, b) => a.id - b.id),
        ),
        characterIdsOutsideTargetsHashBefore: canonicalHash(
          await characters.find(
            { id: { $nin: TARGET_HEROES.map(hero => hero.id) } },
            { projection: { _id: 0 } },
          ).sort({ id: 1 }).toArray(),
        ),
      },
    };

    if (options.apply) {
      if (!dedicated) {
        const insert = await powers.insertOne({ ...POWER_DEFINITION, id: targetPowerId });
        dedicated = { ...POWER_DEFINITION, id: targetPowerId, _id: insert.insertedId };
        report.power.created = true;
      } else {
        report.power.created = false;
      }
      for (const assignment of plannedAssignments) {
        const hero = byId.get(assignment.id);
        if (assignment.alreadyAssigned) continue;
        const result = await characters.updateOne(
          { _id: hero._id, id: hero.id, name: hero.name, slug: hero.slug },
          { $addToSet: { powers: targetPowerId } },
        );
        if (result.matchedCount !== 1) {
          throw new Error(`Assignment update for ${hero.name} #${hero.id} did not match exactly one record.`);
        }
      }

      const afterPower = await powers.findOne({ id: targetPowerId });
      if (!powerMatchesDefinition(afterPower)) throw new Error("Stored power does not match the approved configuration after apply.");
      const afterHeroes = await characters.find({ id: { $in: TARGET_HEROES.map(hero => hero.id) } }).toArray();
      const afterById = new Map(afterHeroes.map(hero => [hero.id, hero]));
      for (const assignment of plannedAssignments) {
        const afterHero = afterById.get(assignment.id);
        const after = summarizePowers(afterHero.powers);
        const idCount = after.filter(reference => reference === targetPowerId).length;
        if (idCount !== 1) throw new Error(`${assignment.name} has ${idCount} references to power ${targetPowerId}; expected exactly 1.`);
        for (const existing of assignment.before) {
          const preserved = after.filter(reference => JSON.stringify(reference) === JSON.stringify(existing)).length >= assignment.before.filter(reference => JSON.stringify(reference) === JSON.stringify(existing)).length;
          if (!preserved) throw new Error(`${assignment.name} lost an existing power reference.`);
        }
        assignment.afterStored = after;
      }
      const assignedAnywhere = await characters.find(
        { powers: targetPowerId },
        { projection: { _id: 0, id: 1, name: 1 } },
      ).toArray();
      const assignedIds = assignedAnywhere.map(hero => hero.id).sort((a, b) => a - b);
      const targetIds = TARGET_HEROES.map(hero => hero.id).sort((a, b) => a - b);
      if (JSON.stringify(assignedIds) !== JSON.stringify(targetIds)) {
        throw new Error(`Power ${targetPowerId} assignment set is ${assignedIds.join(",")}; expected ${targetIds.join(",")}.`);
      }
      const afterPowers = await powers.find({}).toArray();
      const afterOtherPowers = afterPowers.filter(power => power.id !== targetPowerId).sort((a, b) => a.id - b.id);
      const afterOtherCharacters = await characters.find(
        { id: { $nin: TARGET_HEROES.map(hero => hero.id) } },
        { projection: { _id: 0 } },
      ).sort({ id: 1 }).toArray();
      report.preservation.afterPowerCount = afterPowers.length;
      report.preservation.afterCharacterCount = await characters.countDocuments({});
      report.preservation.powerIdsExcludingDedicatedHashAfter = canonicalHash(afterOtherPowers);
      report.preservation.characterIdsOutsideTargetsHashAfter = canonicalHash(afterOtherCharacters);
      report.preservation.otherPowersUnchanged = report.preservation.powerIdsExcludingDedicatedHashBefore === report.preservation.powerIdsExcludingDedicatedHashAfter;
      report.preservation.unrelatedCharactersUnchanged = report.preservation.characterIdsOutsideTargetsHashBefore === report.preservation.characterIdsOutsideTargetsHashAfter;
      if (!report.preservation.otherPowersUnchanged) throw new Error("Another power record changed unexpectedly.");
      if (!report.preservation.unrelatedCharactersUnchanged) throw new Error("A character outside the target four changed unexpectedly.");
      report.storedPower = await powers.findOne({ id: targetPowerId }, { projection: { _id: 0 } });
      report.assignedCharacters = assignedAnywhere.sort((a, b) => a.id - b.id);
      report.success = true;
    } else {
      report.success = true;
      report.note = options.apply
        ? "No changes applied."
        : (local
          ? "Dry run only. Re-run with --apply to write to this local database."
          : "Dry run only. This is a non-local database; report the proposal and get approval before using --apply --allow-remote.");
    }

    if (options.report) {
      const outputPath = path.resolve(process.cwd(), options.report);
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
    }
    console.log(JSON.stringify({
      mode: report.mode,
      success: report.success,
      environment: report.environment,
      power: { existing: report.power.existing, created: report.power.created ?? false, id: report.power.id, actionId: report.power.actionId },
      heroes: report.heroAssignments.map(hero => ({
        id: hero.id,
        name: hero.name,
        before: hero.before,
        after: hero.afterStored ?? hero.after,
        changed: hero.afterStored ? JSON.stringify(hero.before) !== JSON.stringify(hero.afterStored) : undefined,
      })),
      preservation: report.preservation,
      reportPath: options.report ? path.resolve(process.cwd(), options.report) : null,
      note: report.note ?? null,
    }, null, 2));
  } finally {
    await client.close();
  }
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
