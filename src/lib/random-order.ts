import "server-only";

import { randomInt } from "node:crypto";

/** Return a shuffled copy of the input without changing the original array. */
export function randomOrder<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
        const swapIndex = randomInt(index + 1);
        [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
    }
    return copy;
}
