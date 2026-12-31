import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import Link from "next/link";

export const metadata: Metadata = {
    robots: {
        index: false,
        follow: false,
    },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
    // Authentication reads request cookies, so opt this route out of prerendering.
    await connection();
    if (!(await isAdminAuthenticated())) {
        redirect("/admin-login");
    }

    return (
        <div className="min-h-screen bg-background">
            <header className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
                <div className="flex flex-wrap items-center gap-4">
                    <span className="text-sm font-semibold">Hall of Heroes · Admin</span>
                    <nav className="flex items-center gap-3 text-sm text-muted-foreground">
                        <Link href="/admin/model-generator" className="hover:text-foreground">Model Generator</Link>
                        <Link href="/admin/character-rigs" className="hover:text-foreground">Character Rigs</Link>
                        <Link href="/admin/skills" className="hover:text-foreground">Skills</Link>
                        {/* <Link href="/admin/powers" className="hover:text-foreground">Powers Engine</Link> */}
                        {/* <Link href="/admin/powers/behaviors" className="hover:text-foreground">Behavior Library</Link> */}
                        <Link href="/admin/object-library" className="hover:text-foreground">Object Library</Link>
                        <Link href="/admin/environment-studio" className="hover:text-foreground">Environment Studio</Link>
                        <Link href="/admin/focal-picker" className="hover:text-foreground">Focal Picker</Link>
                        <Link href="/admin/image-focus" className="hover:text-foreground">Image Focus</Link>
                    </nav>
                </div>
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
