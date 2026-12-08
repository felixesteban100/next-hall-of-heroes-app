export interface PowerCatalogItem {
    id?: number;
    value: string;
    name: string;
    description?: string;
}

interface PhraseHint {
    pattern: RegExp;
    values: string[];
}

const STOP_WORDS = new Set<string>([
    "a", "an", "the", "and", "or", "of", "to", "in", "for", "with", "on", "by",
    "power", "powers", "ability", "user", "users", "manipulation", "mastery",
    "supreme", "co", "creator", "godlike", "mobile", "lab", "navigation",
    "form", "arts", "combat", "skills", "control", "enhanced", "superhuman",
    "physiology", "capabilities", "attributes", "traits",
]);

const PHRASE_HINTS: PhraseHint[] = [
    {
        pattern: /\bnanites?\b|\bnanotechnology\b|\brobotics\b/i,
        values: ["Engineering Genius", "Advanced Technology"],
    },
    {
        pattern: /\bgadgetry\b|\bgadgets?\b|\btech\b/i,
        values: ["Gadgets", "Advanced Technology"],
    },
    {
        pattern: /\bintellect\b|\bintelligence\b/i,
        values: ["Genius-Level Intellect", "Superhuman Intelligence"],
    },
    {
        pattern: /\bspace-?time\b|\bdimension/i,
        values: ["Dimensional Travel", "Temporal Manipulation"],
    },
];

function splitIntoSubPowers(text: string): string[] {
    return text
        .split(/\s*(?:,|;|\band\b|\bor\b)\s*/i)
        .map((part) => part.trim())
        .filter(Boolean);
}

function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
        .split(/[\s-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 2 && !STOP_WORDS.has(t));
}

function matchClause(
    clause: string,
    powersCatalog: PowerCatalogItem[],
    catalogByValue: Map<string, PowerCatalogItem>,
    maxPerClause = 2
): Array<number | string> {
    const scores = new Map<number | string, number>();
    const lowerClause = clause.toLowerCase().trim();
    const cleanClauseTokens = tokenize(clause);

    // 1. Domain phrase hints (fast lookup via catalogByValue)
    for (const hint of PHRASE_HINTS) {
        if (hint.pattern.test(clause)) {
            for (const val of hint.values) {
                const entry = catalogByValue.get(val.toLowerCase());
                if (entry) {
                    const key = entry.id ?? entry.value;
                    scores.set(key, (scores.get(key) ?? 0) + 8);
                }
            }
        }
    }

    for (const power of powersCatalog) {
        const key = power.id ?? power.value;
        const lowerVal = power.value.toLowerCase().trim();

        // 2. Direct match or substring match
        if (
            lowerVal.length > 3 &&
            (lowerClause === lowerVal ||
                lowerClause.includes(lowerVal) ||
                lowerVal.includes(lowerClause))
        ) {
            scores.set(key, (scores.get(key) ?? 0) + 12);
        }

        // 3. Handle slash-separated catalog values (e.g., "Stealth / Camouflage")
        const catalogSubParts = lowerVal
            .split("/")
            .map((p) => p.trim())
            .filter(Boolean);
        for (const part of catalogSubParts) {
            if (
                part.length > 3 &&
                (lowerClause === part ||
                    lowerClause.includes(part) ||
                    part.includes(lowerClause))
            ) {
                scores.set(key, (scores.get(key) ?? 0) + 10);
            }
        }

        // 4. Token overlap against catalog value and name tokens
        const targetTokens = new Set<string>([
            ...tokenize(power.value),
            ...tokenize(power.name),
        ]);

        let overlap = 0;
        for (const token of cleanClauseTokens) {
            if (targetTokens.has(token)) {
                overlap += 1;
            }
        }

        if (overlap >= 1 && overlap >= cleanClauseTokens.length * 0.5) {
            scores.set(key, (scores.get(key) ?? 0) + overlap * 3);
        }
    }

    return Array.from(scores.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxPerClause)
        .map(([key]) => key);
}

export function translatePowers(
    inputArray: Array<number | string>,
    powersCatalog: PowerCatalogItem[]
): Array<number | string> {
    const results: Array<number | string> = [];
    const seen = new Set<number | string>();

    // Build case-insensitive lookup map once per character translation
    const catalogByValue = new Map<string, PowerCatalogItem>(
        powersCatalog.map((p) => [p.value.toLowerCase().trim(), p])
    );

    const existingIds = new Set<number>(
        inputArray.filter((item): item is number => typeof item === "number")
    );

    const pushUnique = (item: number | string) => {
        if (!seen.has(item)) {
            seen.add(item);
            results.push(item);
        }
    };

    for (const entry of inputArray) {
        if (typeof entry === "number") {
            pushUnique(entry);
            continue;
        }

        const subPowers = splitIntoSubPowers(entry);

        for (const sub of subPowers) {
            const matched = matchClause(sub, powersCatalog, catalogByValue);

            if (matched.length === 0) {
                pushUnique(sub);
                continue;
            }

            const matchedNumericIds = matched.filter(
                (id): id is number => typeof id === "number"
            );
            const allAlreadyPresent =
                matchedNumericIds.length > 0 &&
                matchedNumericIds.every((id) => existingIds.has(id));

            if (allAlreadyPresent) {
                pushUnique(sub);
                continue;
            }

            for (const id of matched) {
                if (typeof id === "number") {
                    if (!existingIds.has(id)) {
                        existingIds.add(id);
                        pushUnique(id);
                    }
                } else {
                    pushUnique(id);
                }
            }
        }
    }

    return results;
}