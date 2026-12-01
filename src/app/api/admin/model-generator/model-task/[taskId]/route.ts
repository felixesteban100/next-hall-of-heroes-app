import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getMeshyErrorMessage, meshyRequest, type MeshyModelTask } from "@/lib/meshy";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ taskId: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { taskId } = await params;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(taskId)) {
        return NextResponse.json({ error: "Invalid task ID." }, { status: 400 });
    }

    try {
        const task = await meshyRequest<MeshyModelTask>(`/image-to-3d/${encodeURIComponent(taskId)}`);
        return NextResponse.json({
            taskId: task.id,
            status: task.status,
            progress: task.progress,
            glbUrl: task.model_urls?.glb ?? null,
            thumbnailUrl: task.thumbnail_url ?? null,
            expiresAt: task.expires_at ?? null,
            taskError: task.task_error?.message ?? null,
        });
    } catch (error) {
        const message = getMeshyErrorMessage(error);
        const status = message === "MESHY_API_KEY is not configured." ? 503 : 502;
        return NextResponse.json({ error: message }, { status });
    }
}
