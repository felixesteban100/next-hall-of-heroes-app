#!/usr/bin/env node
/**
 * Seed a disposable local MongoDB database with the saved local bootstrap
 * snapshot for the P6 lore-catalog pilot rehearsal. Local host only.
 *
 * Usage:
 *   node scripts/powers/seed-local-pilot-db.mjs --snapshot=<path> --uri=mongodb://127.0.0.1:27019 --database=test --confirm-reset
 */
import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";

const args = new Map(process.argv.slice(2).map(arg => {
  const [key, ...rest] = arg.replace(/^--/, "").split("=");
  return [key, rest.join("=") || "true"];
}));

const uri = args.get("uri") ?? "";
const database = args.get("database") ?? "test";
const snapshotPath = args.get("snapshot");
const confirmReset = args.get("confirm-reset") === "true";

if (!snapshotPath) throw new Error("Missing --snapshot=<path>");
let parsed;
try {
  parsed = new URL(uri);
} catch {
  throw new Error("Missing or invalid --uri (local mongodb://127.0.0.1:27019 required)");
}
const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);
if (!["mongodb:", "mongodb+srv:"].includes(parsed.protocol) || !localHosts.has(parsed.hostname)) {
  throw new Error(`Refusing non-local MongoDB URI host: ${parsed.hostname}`);
}
if (!/^[A-Za-z0-9_-]+$/.test(database)) throw new Error("Invalid database name.");
if (!confirmReset) throw new Error("Refusing to reset local collections without --confirm-reset.");

const snapshot = JSON.parse(fs.readFileSync(path.resolve(snapshotPath), "utf8"));
const data = snapshot.data;
if (!data || !Array.isArray(data.powers) || !Array.isArray(data.characters)) {
  throw new Error("Snapshot must contain data.powers and data.characters.");
}

const collections = ["characters", "powers", "teams", "universes", "powerVisualProfiles"];
const client = new MongoClient(uri);
try {
  await client.connect();
  const db = client.db(database);
  for (const name of collections) {
    const docs = Array.isArray(data[name]) ? data[name] : [];
    await db.collection(name).deleteMany({});
    if (docs.length > 0) {
      const sanitized = docs.map(doc => {
        const copy = { ...doc };
        delete copy._id;
        if (name === "characters") {
          // Bootstrap snapshots contain resolved powers/equipment plus the raw
          // powerRefs. Restore the raw database shape: references in `powers`.
          if (Array.isArray(copy.powerRefs)) copy.powers = copy.powerRefs;
          delete copy.powerRefs;
          if (Array.isArray(copy.equipment)) {
            copy.equipment = copy.equipment.map(attachment => {
              if (!attachment || typeof attachment !== "object") return attachment;
              const { object: _resolvedObject, ...rawAttachment } = attachment;
              return rawAttachment;
            });
          }
        }
        return copy;
      });
      await db.collection(name).insertMany(sanitized);
    }
    console.log(`${name}: ${docs.length}`);
  }
  const power111 = await db.collection("powers").findOne({ id: 111 });
  console.log(`power111_present=${Boolean(power111)}`);
  console.log(`characters_with_111=${await db.collection("characters").countDocuments({ powers: 111 })}`);
  console.log(`local_uri=${uri}`);
  console.log(`database=${database}`);
} finally {
  await client.close();
}
