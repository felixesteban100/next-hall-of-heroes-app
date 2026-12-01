import { NextRequest, NextResponse } from "next/server";
import { collectionCharacters } from "@/db/mongodb";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getMeshyErrorMessage, meshyRequest } from "@/lib/meshy";

export const runtime = "nodejs";

const STYLE_PROMPT = [
    "Create a polished, unified cartoon 3D character reference for a stylized turn-based video game.",
    "Preserve the character's recognizable identity, face, body type, species, costume design, exact main colors, patterns, emblem shapes, hairstyle, and distinctive accessories from the reference.",
    "Use appealing slightly exaggerated animated proportions and clean, readable shapes, like a high-quality stylized 3D game character.",
    "Show exactly one complete character from head to toe, centered, with the entire head, both hands, both arms, both legs, and both feet visible.",
    "Use a neutral A-pose: standing upright, facing forward with a slight three-quarter turn, feet comfortably apart, arms gently angled down and away from the torso.",
    "Keep the character's silhouette clear and separate from the body; do not crop, hide, merge, or omit limbs or accessories.",
    "Use clean, even studio lighting and a simple unobtrusive background.",
    "Do not add text, logos, labels, extra characters, weapons, props, scenery, or costume details that are not present in the reference."
].join(" ");

export async function POST(request: NextRequest) {
    if (!(await isAdminAuthenticated())) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json() as { characterId?: number };
        const characterId = Number(body.characterId);
        if (!Number.isSafeInteger(characterId) || characterId <= 0) {
            return NextResponse.json({ error: "A valid characterId is required." }, { status: 400 });
        }

        const character = await collectionCharacters.findOne(
            { id: characterId },
            { projection: { _id: 0, id: 1, name: 1, images: 1 } }
        );

        if (!character) {
            return NextResponse.json({ error: "Character not found." }, { status: 404 });
        }

        const imageUrl = character.images?.md && character.images.md !== "-"
            ? character.images.md
            : character.images?.sm;

        if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
            return NextResponse.json({ error: "This character does not have a publicly accessible reference image." }, { status: 400 });
        }

        const prompt = `Character: ${character.name}. ${STYLE_PROMPT}`;
        const task = await meshyRequest<{ result: string }>("/image-to-image", {
            method: "POST",
            body: JSON.stringify({
                ai_model: "nano-banana-2-lite",
                prompt,
                reference_image_urls: [imageUrl],
                aspect_ratio: "3:4",
                remove_background: true,
            }),
        });

        return NextResponse.json({
            taskId: task.result,
            characterId,
            characterName: character.name,
        });
    } catch (error) {
        const message = getMeshyErrorMessage(error);
        const status = message === "MESHY_API_KEY is not configured." ? 503 : 502;
        return NextResponse.json({ error: message }, { status });
    }
}
