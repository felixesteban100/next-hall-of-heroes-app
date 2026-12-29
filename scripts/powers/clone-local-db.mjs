#!/usr/bin/env node
/** Clone one local MongoDB database into a disposable local rehearsal database. */
import { MongoClient } from "mongodb";
import { assertLocalMongoUri, assertStage1DatabaseName } from "./local-db-guard.mjs";

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = /^--([^=]+)=(.*)$/.exec(arg);
  if (!match) throw new Error(`Unknown argument: ${arg}`);
  return [match[1], match[2]];
}));
const uri = args.uri;
const sourceName = args.source ?? "test";
const targetName = args.target;
assertLocalMongoUri(uri);
assertStage1DatabaseName(sourceName);
if (sourceName !== "test") throw new Error("Rehearsal clone source must be the local test database.");
assertStage1DatabaseName(targetName);
if (!targetName || targetName === "test" || !targetName.startsWith("test_p6_")) {
  throw new Error("Rehearsal clone target must be a local test_p6_* database (for example test_p6_rehearsal).");
}
if (sourceName === targetName) throw new Error("Source and target database must differ.");

const client = new MongoClient(uri, { maxPoolSize: 5 });
try {
  await client.connect();
  const source = client.db(sourceName);
  const target = client.db(targetName);
  await target.dropDatabase();
  const collections = (await source.listCollections().toArray()).map(item => item.name);
  for (const name of collections) {
    const docs = await source.collection(name).find({}).toArray();
    if (docs.length) await target.collection(name).insertMany(docs);
  }
  const summary = {};
  for (const name of collections) summary[name] = await target.collection(name).countDocuments();
  console.log(JSON.stringify({ ok: true, source: sourceName, target: targetName, collections: summary }, null, 2));
} finally {
  await client.close();
}
