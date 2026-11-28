
"use client";

import { Navbar } from "@/components/layout/navbar";
import { Suspense } from "react";
import { usePathname } from "next/navigation";

function LayoutContent({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();

    const isLockedRoute = [
        "/characters",
        "/powers",
        "/universes",
        "/random",
        "/teams",
        "/matchup",
    ].includes(pathname);

    return (
        <div
            className={`
                relative isolate flex min-h-[100dvh] w-full
                max-w-full flex-col lg:flex-row
                overflow-x-clip bg-background
                ${isLockedRoute
                    ? "h-[100dvh] overflow-y-hidden sm:h-auto sm:min-h-[100dvh] sm:overflow-y-visible"
                    : ""
                }
            `}
        >
            {/* Background effects */}
            <div
                className="
                    animate-pulse fixed top-[-10%] left-1/2
                    -translate-x-1/2 w-[1000px] h-[500px]
                    bg-gradient-to-tr from-primary/10 via-primary/10 to-primary/10
                    dark:from-primary blur-[140px] rounded-full
                    pointer-events-none -z-10
                "
            />

            <div
                className="
                    animate-pulse fixed bottom-[-10%] right-[-5%]
                    w-[600px] h-[400px] bg-secondary/10
                    dark:bg-secondary/20 blur-[130px]
                    rounded-full pointer-events-none -z-10
                "
            />

            <Suspense fallback={null}>
                <Navbar />
            </Suspense>

            <main
                className={`
        relative min-w-0 w-full flex-1 flex flex-col
        ${isLockedRoute
                        ? "max-w-5xl mx-auto py-0 px-4 sm:px-6 lg:px-8 md:py-6 min-h-0 mt-4"
                        : ""
                    }
    `}
                data-page-content
            >
                {children}
            </main>
        </div>
    );
}

export default function MainLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <Suspense
            fallback={
                <div className="min-h-[100dvh] w-full bg-background" />
            }
        >
            <LayoutContent>{children}</LayoutContent>
        </Suspense>
    );
}
