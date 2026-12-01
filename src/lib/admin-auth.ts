import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_SESSION_COOKIE = "hoh_admin_session";
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;

function getSessionSecret(): string {
    const secret = process.env.ADMIN_SESSION_SECRET;
    if (!secret || secret.length < 32) {
        throw new Error("ADMIN_SESSION_SECRET must be configured with at least 32 characters.");
    }
    return secret;
}

function signTimestamp(timestamp: string): string {
    return createHmac("sha256", getSessionSecret()).update(timestamp).digest("hex");
}

export function verifyAdminPassword(password: string): boolean {
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected) {
        throw new Error("ADMIN_PASSWORD is not configured.");
    }

    const suppliedBuffer = Buffer.from(password);
    const expectedBuffer = Buffer.from(expected);
    return suppliedBuffer.length === expectedBuffer.length
        && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export function createAdminSessionToken(): string {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    return `${timestamp}.${signTimestamp(timestamp)}`;
}

export async function isAdminAuthenticated(): Promise<boolean> {
    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
    if (!token) return false;

    const [timestamp, signature, extra] = token.split(".");
    if (!timestamp || !signature || extra !== undefined || !/^\d+$/.test(timestamp)) {
        return false;
    }

    const issuedAt = Number(timestamp);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(issuedAt) || issuedAt > now + 60 || now - issuedAt > SESSION_DURATION_SECONDS) {
        return false;
    }

    const expected = Buffer.from(signTimestamp(timestamp));
    const supplied = Buffer.from(signature);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
