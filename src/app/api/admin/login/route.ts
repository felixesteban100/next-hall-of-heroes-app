import { NextRequest, NextResponse } from "next/server";
import {
    ADMIN_SESSION_COOKIE,
    createAdminSessionToken,
    verifyAdminPassword,
} from "@/lib/admin-auth";

const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;

export async function POST(request: NextRequest) {
    try {
        const formData = await request.formData();
        const value = formData.get("password");
        const password = typeof value === "string" ? value : "";

        if (!verifyAdminPassword(password)) {
            return NextResponse.redirect(new URL("/admin-login?error=1", request.url), 303);
        }

        const response = NextResponse.redirect(new URL("/admin/model-generator", request.url), 303);
        response.cookies.set({
            name: ADMIN_SESSION_COOKIE,
            value: createAdminSessionToken(),
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict",
            path: "/",
            maxAge: SESSION_DURATION_SECONDS,
        });

        return response;
    } catch (error) {
        // Log the diagnostic message only; never log passwords or environment variable values.
        console.error(
            "[admin-login] Login setup failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return new NextResponse("Admin login is not configured correctly. Check ADMIN_PASSWORD and ADMIN_SESSION_SECRET.", { status: 503 });
    }
}
