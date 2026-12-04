#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const [inputPath, ...args] = process.argv.slice(2);
const baseUrlArg = args.find((arg) => arg.startsWith("--url="))?.slice(6);
const baseUrl = (baseUrlArg || process.env.HOH_ADMIN_URL || "http://localhost:3000").replace(/\/$/, "");
const password = process.env.ADMIN_PASSWORD;
const vercelBypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
// Send the bypass header on every request. Do not request a bypass cookie:
 // Vercel responds to x-vercel-set-bypass-cookie with a redirect, which this
 // API script intentionally handles manually for the app's own login redirect.
const vercelHeaders = vercelBypassSecret
    ? { "x-vercel-protection-bypass": vercelBypassSecret }
    : {};

if (!inputPath || !password) {
    console.error("Usage: ADMIN_PASSWORD=... node scripts/import-character-appearance-profiles.mjs <profiles.json> [--url=https://your-app.vercel.app]");
    process.exit(1);
}

let payload;
try {
    payload = JSON.parse(await readFile(resolve(inputPath), "utf8"));
} catch (error) {
    console.error("Could not read valid JSON input:", error instanceof Error ? error.message : "Unknown error");
    process.exit(1);
}

if (!payload || !Array.isArray(payload.profiles) || payload.profiles.length === 0) {
    console.error('Input JSON must contain a non-empty "profiles" array.');
    process.exit(1);
}

const loginForm = new FormData();
loginForm.set("password", password);

let loginResponse;
try {
    loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
        method: "POST",
        headers: vercelHeaders,
        body: loginForm,
        redirect: "manual",
    });
} catch (error) {
    console.error("Could not reach the admin app:", error instanceof Error ? error.message : "Unknown error");
    process.exit(1);
}

const setCookies = typeof loginResponse.headers.getSetCookie === "function"
    ? loginResponse.headers.getSetCookie()
    : [loginResponse.headers.get("set-cookie") || ""];
const cookie = setCookies
    .map((value) => value.split(";")[0].trim())
    .find((value) => value.startsWith("hoh_admin_session="));
if (!cookie || loginResponse.status < 300 || loginResponse.status >= 400) {
    const location = loginResponse.headers.get("location") || "(none)";
    const cookieNames = setCookies
        .map((value) => value.split(";")[0].split("=")[0].trim())
        .filter(Boolean);
    console.error("Admin login did not establish a session.");
    console.error("  HTTP status:", loginResponse.status);
    console.error("  Redirect location:", location);
    console.error("  Session cookie received:", cookie ? "yes" : "no");
    console.error("  Cookie names received:", cookieNames.length ? cookieNames.join(", ") : "(none)");
    console.error("  Check that ADMIN_PASSWORD matches this deployment's configured password.");
    process.exit(1);
}

const batches = [];
for (let i = 0; i < payload.profiles.length; i += 500) {
    batches.push(payload.profiles.slice(i, i + 500));
}

const totals = { updated: 0, skipped: 0 };
for (let index = 0; index < batches.length; index++) {
    const response = await fetch(`${baseUrl}/api/admin/character-rig-profiles/import`, {
        method: "POST",
        headers: {
            ...vercelHeaders,
            "Content-Type": "application/json",
            Cookie: cookie,
        },
        body: JSON.stringify({ profiles: batches[index] }),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        console.error(`Batch ${index + 1}/${batches.length} failed (HTTP ${response.status}):`, result.error || "Unknown API error");
        if (response.status === 401 && !vercelBypassSecret) {
            console.error("This may be Vercel Deployment Protection. Set VERCEL_AUTOMATION_BYPASS_SECRET from your Vercel project settings and retry.");
        }
        process.exit(1);
    }

    totals.updated += result.updatedCount || 0;
    totals.skipped += result.skippedCount || 0;
    console.log(`Batch ${index + 1}/${batches.length}: ${result.updatedCount || 0} updated, ${result.skippedCount || 0} skipped`);

    for (const item of result.skipped || []) {
        console.log(`  SKIPPED #${item.id} ${item.name}: ${item.reason}`);
    }
}

console.log(`Import complete: ${totals.updated} updated, ${totals.skipped} skipped, ${payload.profiles.length} submitted.`);
