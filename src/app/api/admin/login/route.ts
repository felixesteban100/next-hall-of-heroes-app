import { NextRequest, NextResponse } from "next/server";
import {
    ADMIN_SESSION_COOKIE,
    createAdminSessionToken,
    verifyAdminPassword,
} from "@/lib/admin-auth";

const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;

export async function POST(request: NextRequest) {
    let password = "";

    try {
        const formData = await request.formData();
        const value = formData.get("password");
        if (typeof value === "string") password = value;

        if (!verifyAdminPassword(password)) {
            return NextResponse.redirect(new URL("/admin-login?error=1", request.url), 303);
        }
    } catch {
        return new NextResponse("Admin login is not configured correctly.", { status: 503 });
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
}
