import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getMeshyErrorMessage, meshyRequest, type MeshyModelTask } from "@/lib/meshy";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ taskId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { taskId } = await params;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(taskId)) {
        return NextResponse.json({ error: "Invalid task ID." }, { status: 400 });
    }

    try {
        const task = await meshyRequest<MeshyModelTask>(`/image-to-3d/${encodeURIComponent(taskId)}`);
        if (task.status !== "SUCCEEDED" || !task.model_urls?.glb) {
            return NextResponse.json({ error: "The GLB is not ready to download." }, { status: 409 });
        }

        const modelUrl = new URL(task.model_urls.glb);
        if (modelUrl.protocol !== "https:" || modelUrl.hostname !== "assets.meshy.ai") {
            return NextResponse.json({ error: "Meshy returned an unexpected download host." }, { status: 502 });
        }

        const asset = await fetch(modelUrl, { cache: "no-store" });
        if (!asset.ok || !asset.body) {
            return NextResponse.json({ error: "Could not retrieve the generated GLB from Meshy." }, { status: 502 });
        }

        const requestedName = new URL(request.url).searchParams.get("name") ?? "character-model";
        const safeName = requestedName
            .replace(/\.glb$/i, "")
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 80) || "character-model";

        return new Response(asset.body, {
            headers: {
                "Content-Type": "model/gltf-binary",
                "Content-Disposition": `attachment; filename="${safeName}.glb"`,
                "Cache-Control": "private, no-store",
            },
        });
    } catch (error) {
        const message = getMeshyErrorMessage(error);
        const status = message === "MESHY_API_KEY is not configured." ? 503 : 502;
        return NextResponse.json({ error: message }, { status });
    }
}
