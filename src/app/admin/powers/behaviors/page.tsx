import type { Metadata } from "next";
import Link from "next/link";
import { POWER_BEHAVIOR_LIBRARY } from "@/lib/power-behaviors";

export const metadata: Metadata = { title: "Power Behavior Library", robots: { index: false, follow: false } };

export default function PowerBehaviorLibraryPage() {
    return <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Powers Engine</p><h1 className="text-2xl font-semibold">Power Behavior Library</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">Reusable behavior presets for individual Power Actions. Select a preset from an action in Powers Engine, then customize its role, target, range, and execution settings.</p></div>
            <Link href="/admin/powers" className="rounded-lg border px-3 py-2 text-sm hover:bg-muted">← Back to Powers Engine</Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {POWER_BEHAVIOR_LIBRARY.map(item => <article key={item.id} className="space-y-3 rounded-xl border p-4">
                <div className="flex items-start justify-between gap-2"><h2 className="font-semibold">{item.name}</h2><span className="rounded-full bg-muted px-2 py-1 text-xs">{item.role}</span></div>
                <p className="text-sm text-muted-foreground">{item.description}</p>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div><dt className="text-muted-foreground">Mechanic</dt><dd className="font-medium">{item.mechanic}</dd></div>
                    <div><dt className="text-muted-foreground">Motion</dt><dd className="font-medium">{item.motion}</dd></div>
                    <div><dt className="text-muted-foreground">Target</dt><dd className="font-medium">{item.targetType}</dd></div>
                    <div><dt className="text-muted-foreground">Range</dt><dd className="font-medium">{item.range}</dd></div>
                </dl>
                <p className="border-t pt-3 text-xs text-muted-foreground">{item.note}</p>
            </article>)}
        </div>
        <p className="rounded-lg border p-3 text-xs text-muted-foreground">These are starting presets, not independent damage or movement scripts. Gameplay outcomes remain owned by the combat engine; visual effects remain decorative. Some advanced behaviors require their dedicated combat runtime implementation before they can be considered fully playable.</p>
    </main>;
}
