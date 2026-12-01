import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isAdminAuthenticated } from "@/lib/admin-auth";

export const metadata: Metadata = {
    robots: {
        index: false,
        follow: false,
    },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
    if (!(await isAdminAuthenticated())) {
        redirect("/admin-login");
    }

    return (
        <div className="min-h-screen bg-background">
            <header className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
                <span className="text-sm font-semibold">Hall of Heroes · Admin</span>
                <form action="/api/admin/logout" method="post">
                    <button
                        type="submit"
                        className="rounded-lg border px-3 py-1.5 text-sm hover:bg-muted"
                    >
                        Log out
                    </button>
                </form>
            </header>
            {children}
        </div>
    );
}
