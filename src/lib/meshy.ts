import "server-only";

const MESHY_API_BASE = "https://api.meshy.ai/openapi/v1";

export type MeshyTaskStatus = "PENDING" | "IN_PROGRESS" | "SUCCEEDED" | "FAILED" | "CANCELED";

export type MeshyImageTask = {
    id: string;
    status: MeshyTaskStatus;
    progress: number;
    image_urls?: string[];
    task_error?: { message?: string } | null;
};

export type MeshyModelTask = {
    id: string;
    status: MeshyTaskStatus;
    progress: number;
    model_urls?: { glb?: string };
    thumbnail_url?: string;
    expires_at?: number;
    task_error?: { message?: string } | null;
};

function getApiKey(): string {
    const apiKey = process.env.MESHY_API_KEY;
    if (!apiKey) {
        throw new Error("MESHY_API_KEY is not configured.");
    }
    return apiKey;
}

export async function meshyRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${MESHY_API_BASE}${path}`, {
        ...init,
        cache: "no-store",
        headers: {
            Authorization: `Bearer ${getApiKey()}`,
            "Content-Type": "application/json",
            ...init.headers,
        },
    });

    const payload = await response.json().catch(() => null) as (T & { message?: string; error?: string }) | null;

    if (!response.ok) {
        const message = payload && (payload.message || payload.error)
            ? payload.message || payload.error
            : `Meshy request failed with status ${response.status}.`;
        throw new Error(message);
    }

    if (!payload) {
        throw new Error("Meshy returned an empty response.");
    }

    return payload;
}

export function getMeshyErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        if (error.message === "MESHY_API_KEY is not configured.") return error.message;
        return error.message.slice(0, 500);
    }
    return "An unexpected Meshy API error occurred.";
}
