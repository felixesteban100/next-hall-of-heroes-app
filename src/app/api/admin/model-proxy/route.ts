import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";

const H3D_ORIGIN = (process.env.NEXT_PUBLIC_H3D_ASSET_ORIGIN || "http://localhost:3001").replace(/\/+$/, "");
const noStore = { "Cache-Control": "no-store" };

function resolveModelUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith("/")) return new URL(trimmed, H3D_ORIGIN);
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const raw = request.nextUrl.searchParams.get("url") ?? "";
  const target = resolveModelUrl(raw);
  if (!target) {
    return NextResponse.json({ ok: false, error: "Model URL must be an http(s) URL or a site path such as /models/characters/name.glb." }, { status: 400, headers: noStore });
  }
  const validate = request.nextUrl.searchParams.get("validate") === "1";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch(target.toString(), {
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
    });
    if (!upstream.ok) {
      if (validate) {
        return NextResponse.json({
          ok: false,
          resolvedUrl: target.toString(),
          status: upstream.status,
          message: `Model request failed with HTTP ${upstream.status}.`,
        }, { headers: noStore });
      }
      return NextResponse.json({ error: `Model request failed with HTTP ${upstream.status}.` }, { status: 502, headers: noStore });
    }
    const buffer = new Uint8Array(await upstream.arrayBuffer());
    const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
    if (validate) {
      const magic = String.fromCharCode(...buffer.slice(0, 4));
      let format: "glb" | "gltf" | "unknown" = "unknown";
      let valid = false;
      let message = "";
      if (buffer.byteLength >= 12 && magic === "glTF") {
        format = "glb";
        const version = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength).getUint32(4, true);
        valid = version === 2;
        message = valid ? `Valid glTF 2.0 binary (${(buffer.byteLength / 1024).toFixed(1)} KB).` : `Unsupported GLB version ${version}. Use glTF 2.0.`;
      } else {
        try {
          const json = JSON.parse(new TextDecoder().decode(buffer.slice(0, Math.min(buffer.byteLength, 250000)))) as { asset?: { version?: string } };
          if (json && typeof json === "object" && json.asset) {
            format = "gltf";
            valid = String(json.asset.version ?? "").startsWith("2");
            message = valid ? `Valid glTF 2.0 JSON (${(buffer.byteLength / 1024).toFixed(1)} KB).` : "Unsupported glTF version. Use glTF 2.0.";
          } else {
            message = "Response is neither GLB nor glTF JSON.";
          }
        } catch {
          message = buffer.byteLength === 0
            ? "Model URL returned an empty file."
            : `Response is not a GLB/glTF model (content-type: ${contentType}).`;
        }
      }
      return NextResponse.json({
        ok: valid,
        resolvedUrl: target.toString(),
        status: upstream.status,
        contentType,
        bytes: buffer.byteLength,
        format,
        message,
      }, { headers: noStore });
    }
    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "Content-Length": String(buffer.byteLength),
      },
    });
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError"
      ? "Model request timed out."
      : error instanceof Error ? error.message : "Model request failed.";
    if (validate) return NextResponse.json({ ok: false, resolvedUrl: target.toString(), message }, { headers: noStore });
    return NextResponse.json({ error: message }, { status: 502, headers: noStore });
  } finally {
    clearTimeout(timer);
  }
}
