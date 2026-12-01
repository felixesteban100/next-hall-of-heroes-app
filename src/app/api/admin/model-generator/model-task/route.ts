import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getMeshyErrorMessage, meshyRequest } from "@/lib/meshy";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json() as { imageTaskId?: string };
        const imageTaskId = body.imageTaskId?.trim();

        if (!imageTaskId || !/^[A-Za-z0-9_-]{8,128}$/.test(imageTaskId)) {
            return NextResponse.json({ error: "A valid imageTaskId is required." }, { status: 400 });
        }

        const task = await meshyRequest<{ result: string }>("/image-to-3d", {
            method: "POST",
            body: JSON.stringify({
                input_task_id: imageTaskId,
                model_type: "smart-topology",
                ai_model: "meshy-t2.5",
                target_polycount: 15000,
                pose_mode: "a-pose",
                target_formats: ["glb"],
            }),
        });

        return NextResponse.json({ taskId: task.result });
    } catch (error) {
        const message = getMeshyErrorMessage(error);
        const status = message === "MESHY_API_KEY is not configured." ? 503 : 502;
        return NextResponse.json({ error: message }, { status });
    }
}
