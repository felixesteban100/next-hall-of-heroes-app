import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";

export const metadata: Metadata = {
    title: "Admin Login",
    robots: {
        index: false,
        follow: false,
    },
};

type Props = {
    searchParams: Promise<{ error?: string }>;
};

export default async function AdminLoginPage({ searchParams }: Props) {
    if (await isAdminAuthenticated()) {
        redirect("/admin/model-generator");
    }

    const params = await searchParams;
    const hasError = params.error === "1";

    return (
        <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
            <div className="w-full max-w-sm rounded-2xl border bg-card p-6 shadow-sm">
                <div className="mb-6">
                    <p className="text-sm font-medium text-muted-foreground">Hall of Heroes</p>
                    <h1 className="mt-2 text-2xl font-semibold">Admin sign in</h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        Enter the administrator password to continue.
                    </p>
                </div>

                {hasError && (
                    <p role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                        Incorrect password. Please try again.
                    </p>
                )}

                <form action="/api/admin/login" method="post" className="space-y-4">
                    <label className="block space-y-2">
                        <span className="text-sm font-medium">Administrator password</span>
                        <input
                            type="password"
                            name="password"
                            autoComplete="current-password"
                            required
                            autoFocus
                            className="h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                    </label>
                    <button
                        type="submit"
                        className="h-10 w-full rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
                    >
                        Sign in
                    </button>
                </form>
            </div>
        </main>
    );
}
