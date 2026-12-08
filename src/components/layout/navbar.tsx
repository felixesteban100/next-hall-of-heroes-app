
"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { NavbarActiveLinks } from "./NavbarActiveLinks";
import { ModeToggle } from "./toggle-mode";
import { PanelLeftClose, PanelLeftOpen, X, Settings2 } from "lucide-react";

export function Navbar() {
    const [collapsed, setCollapsed] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [modelStats, setModelStats] = useState<{ withModels: number; total: number } | null>(null);

    useEffect(() => {
        let active = true;
        fetch("/api/characters/model-stats", { cache: "no-store" })
            .then((response) => response.ok ? response.json() : null)
            .then((data: { withModels?: number; total?: number } | null) => {
                if (active && typeof data?.withModels === "number" && typeof data.total === "number") {
                    setModelStats({ withModels: data.withModels, total: data.total });
                }
            })
            .catch(() => undefined);
        return () => { active = false; };
    }, []);

    const modelCount = modelStats ? `${modelStats.withModels.toLocaleString()} / ${modelStats.total.toLocaleString()}` : "— / —";
    const modelCountTitle = `${modelStats?.withModels ?? "Loading"} characters with 3D models / ${modelStats?.total ?? "loading"} total characters`;

    return (
        <>
            {/* Mobile top bar */}
            <header className="lg:hidden sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border/50 bg-background/90 px-4 backdrop-blur-xl">
                <button
                    onClick={() => setMobileOpen(true)}
                    className="rounded-lg p-2 hover:bg-accent transition-colors flex gap-2 items-center"
                    aria-label="Open navigation"
                >
                    <PanelLeftOpen className="h-5 w-5" />
                    <span className="font-bold tracking-tight">
                        Hall of Heroes
                    </span>
                    <span title={modelCountTitle} aria-label={modelCountTitle} className="rounded-md border border-primary/20 bg-primary/5 px-2 py-1 text-[10px] font-semibold tabular-nums text-primary">
                        {modelCount}
                    </span>
                </button>



                {/* <ModeToggle /> */}
            </header>

            {/* Mobile backdrop */}
            {mobileOpen && (
                <button
                    aria-label="Close navigation"
                    onClick={() => setMobileOpen(false)}
                    className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm lg:hidden"
                />
            )}

            {/* Sidebar */}
            <aside
                className={`
    fixed inset-y-0 left-0 z-[60]
    flex flex-col
    border-r border-border/50
    bg-background/95 backdrop-blur-xl
    transition-all duration-300 ease-in-out
    lg:sticky lg:top-0 lg:z-40 lg:h-[100dvh] lg:shrink-0
    ${collapsed ? "lg:w-[76px]" : "lg:w-64"}
    ${mobileOpen
                        ? "w-64 translate-x-0"
                        : "w-64 -translate-x-full lg:translate-x-0"
                    }
`}
            >
                {/* Brand */}
                <div className="flex h-16 items-center justify-between border-b border-border/50 px-4">
                    <div className="flex items-center gap-3 overflow-hidden">
                        <div className="shrink-0 rounded-xl bg-primary/10 p-2 text-primary">
                            <span className="text-xl">✦</span>
                        </div>

                        {!collapsed && (
                            <span className="whitespace-nowrap font-bold text-lg tracking-tight">
                                Hall of Heroes
                            </span>
                        )}
                        <span title={modelCountTitle} aria-label={modelCountTitle} className={"rounded-md border border-primary/20 bg-primary/5 px-1.5 py-1 text-[10px] font-semibold tabular-nums text-primary " + (collapsed ? "text-center" : "ml-1")}>
                            {modelCount}
                        </span>
                    </div>

                    {/* Desktop collapse */}
                    <button
                        onClick={() => setCollapsed(!collapsed)}
                        className="hidden lg:block rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
                        aria-label="Toggle sidebar"
                    >
                        {collapsed
                            ? <PanelLeftOpen size={18} />
                            : <PanelLeftClose size={18} />
                        }
                    </button>

                    {/* Mobile close */}
                    <button
                        onClick={() => setMobileOpen(false)}
                        className="lg:hidden rounded-lg p-2 text-muted-foreground hover:bg-accent"
                        aria-label="Close navigation"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Navigation */}
                <div className="flex-1 overflow-y-auto px-3 py-5">
                    <Suspense
                        fallback={
                            <div className="space-y-3">
                                {[1, 2, 3, 4, 5, 6].map((item) => (
                                    <div
                                        key={item}
                                        className="h-11 animate-pulse rounded-xl bg-muted/40"
                                    />
                                ))}
                            </div>
                        }
                    >
                        <NavbarActiveLinks
                            collapsed={collapsed}
                            onNavigate={() => setMobileOpen(false)}
                        />
                    </Suspense>
                </div>

                {/* Direct access to character and equipment administration */}
                <div className="space-y-2 px-3 pb-3">
                    <Link
                        href="/admin/character-rigs"
                        onClick={() => setMobileOpen(false)}
                        title="Character Rig Admin"
                        className={`flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3 py-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 ${collapsed ? "justify-center" : ""}`}
                    >
                        <Settings2 className="h-5 w-5 shrink-0" />
                        {!collapsed && <span>Character Rig Admin</span>}
                    </Link>
                    <Link
                        href="/admin/object-library"
                        onClick={() => setMobileOpen(false)}
                        title="Object Library"
                        className={`flex items-center gap-3 rounded-xl border border-border px-3 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-accent ${collapsed ? "justify-center" : ""}`}
                    >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">◈</span>
                        {!collapsed && <span>Object Library</span>}
                    </Link>
                </div>

                {/* Sidebar footer */}
                <div className="border-t border-border/50 p-4">
                    <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between"}`}>
                        {!collapsed && (
                            <div className="min-w-0">
                                <p className="text-xs font-semibold">Appearance</p>
                                <p className="text-[11px] text-muted-foreground">
                                    Customize your experience
                                </p>
                            </div>
                        )}
                        <ModeToggle />
                    </div>
                </div>
            </aside>
        </>
    );
}
