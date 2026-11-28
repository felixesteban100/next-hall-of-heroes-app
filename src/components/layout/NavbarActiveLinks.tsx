
"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";

import {
    Users,
    UsersRound,
    Globe2,
    Zap,
    Sparkles,
    Swords,
    Dices,
    Home,
} from "lucide-react";

import { useParamLoading } from "./ParamLoadingContext";

const ROUTE_KEYS: Record<string, string> = {
    "/characters": "lastParams_characters",
    "/teams": "lastParams_teams",
    "/universes": "lastParams_universes",
    "/powers": "lastParams_powers",
    "/matchup": "lastParams_matchup",
    "/random": "lastParams_random",
};

const navLinks = [
    { name: "Dashboard", href: "/", icon: Home },
    { name: "Characters", href: "/characters", icon: Users },
    { name: "Teams", href: "/teams", icon: UsersRound },
    { name: "Universes", href: "/universes", icon: Globe2 },
    { name: "Powers", href: "/powers", icon: Zap },
    { name: "Random", href: "/random", icon: Dices },
    { name: "Matchup", href: "/matchup", icon: Swords },
];

type NavbarActiveLinksProps = {
    collapsed?: boolean;
    onNavigate?: () => void;
};

export function NavbarActiveLinks({
    collapsed = false,
    onNavigate,
}: NavbarActiveLinksProps) {
    const pathname = usePathname();
    const searchParams = useSearchParams();

    const [savedParams, setSavedParams] = useState<Record<string, string>>({});
    const { navigateRoute } = useParamLoading();

    useEffect(() => {
        const loaded: Record<string, string> = {};

        for (const [route, key] of Object.entries(ROUTE_KEYS)) {
            const stored = localStorage.getItem(key);
            if (stored) loaded[route] = stored;
        }

        setSavedParams(loaded);
    }, []);

    useEffect(() => {
        const matchedBaseRoute = Object.keys(ROUTE_KEYS).find(
            (route) => pathname === route
        );

        if (!matchedBaseRoute) return;

        const key = ROUTE_KEYS[matchedBaseRoute];
        const currentQuery = searchParams.toString();

        if (currentQuery) {
            localStorage.setItem(key, currentQuery);

            setSavedParams((prev) => {
                if (prev[matchedBaseRoute] === currentQuery) return prev;

                return {
                    ...prev,
                    [matchedBaseRoute]: currentQuery,
                };
            });
        } else {
            localStorage.removeItem(key);

            setSavedParams((prev) => {
                if (!prev[matchedBaseRoute]) return prev;

                const next = { ...prev };
                delete next[matchedBaseRoute];
                return next;
            });
        }
    }, [pathname, searchParams]);

    function buildHref(href: string) {
        const stored = savedParams[href];
        return stored ? `${href}?${stored}` : href;
    }

    const handleLinkClick = (
        e: React.MouseEvent<HTMLAnchorElement>,
        targetHref: string
    ) => {
        const fullHref = buildHref(targetHref);

        const currentFull =
            pathname +
            (searchParams.toString()
                ? `?${searchParams.toString()}`
                : "");

        if (currentFull === fullHref) {
            e.preventDefault();
            onNavigate?.();
            return;
        }

        e.preventDefault();
        onNavigate?.();
        navigateRoute(fullHref);
    };

    return (
        <nav className="space-y-1">
            <p
                className={`mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground/60 ${collapsed ? "text-center" : ""
                    }`}
            >
                {collapsed ? "•••" : "Main Menu"}
            </p>

            {navLinks.map((link) => {
                const Icon = link.icon;

                const isActive =
                    link.href === "/"
                        ? pathname === "/"
                        : pathname === link.href ||
                        pathname.startsWith(`${link.href}/`);

                const fullHref = buildHref(link.href);

                return (
                    <Link
                        key={link.href}
                        href={fullHref}
                        title={collapsed ? link.name : undefined}
                        onClick={(e) =>
                            handleLinkClick(e, link.href)
                        }
                        className={`
                            group relative flex items-center gap-3
                            rounded-xl px-3 py-3
                            text-sm font-medium
                            transition-all duration-200
                            ${isActive
                                ? "bg-primary/10 text-primary shadow-sm"
                                : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                            }
                            ${collapsed ? "justify-center" : ""}
                        `}
                    >
                        {isActive && (
                            <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-primary" />
                        )}

                        <Icon
                            size={20}
                            strokeWidth={isActive ? 2.5 : 1.8}
                            className={`shrink-0 transition-transform duration-200 ${isActive
                                    ? "text-primary"
                                    : "group-hover:scale-110"
                                }`}
                        />

                        {!collapsed && (
                            <span className="truncate">
                                {link.name}
                            </span>
                        )}

                        {!collapsed && isActive && (
                            <Sparkles
                                size={13}
                                className="ml-auto shrink-0 text-primary/70"
                            />
                        )}
                    </Link>
                );
            })}
        </nav>
    );
}
