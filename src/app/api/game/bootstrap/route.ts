import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  collectionCharacters,
  collectionPowers,
  collectionSkills,
  collectionTeams,
  collectionUniverses,
  db,
} from "@/db/mongodb";
import { serializeSkillDocument } from "@/lib/skills/types";
import type { Character, Power } from "@/types";


function hasValidApiKey(request: Request): boolean {
  const expected = process.env.GAME_API_KEY;
  const supplied = request.headers.get("x-game-api-key");

  if (!expected || !supplied) return false;

  const expectedBuffer = Buffer.from(expected, "utf8");
  const suppliedBuffer = Buffer.from(supplied, "utf8");

  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

type EquipmentAttachmentRecord = {
  objectId: string;
  attachmentPoint: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
};

type EquipmentObjectRecord = {
  id: string;
  name: string;
  category: string;
  description: string;
  geometry: Record<string, unknown>;
  materials: Record<string, unknown>;
  abilities: Array<{
    id: string; name: string; description: string; kind: "active" | "passive" | "ultimate";
    target: "self" | "single-enemy" | "multiple-enemies" | "ally" | "area";
    range: number; energyCost: number; cooldownTurns: number; damage: number; statusEffect?: string;
  }>;
  behavior?: Record<string, unknown>;
};

function normalizePowerName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

function resolveCharacterPowers(
  references: Character["powers"],
  powersById: Map<number, Power>,
  powersByName: Map<string, Power>,
): Power[] {
  return references.flatMap((reference) => {
    let resolved: Power | undefined;

    if (typeof reference === "number") {
      resolved = powersById.get(reference);
    } else if (typeof reference === "string") {
      resolved = powersByName.get(normalizePowerName(reference));
    } else if (reference && typeof reference === "object") {
      if (typeof reference.id === "number") {
        resolved = powersById.get(reference.id);
      }

      if (!resolved && typeof reference.name === "string") {
        resolved = powersByName.get(normalizePowerName(reference.name));
      }
    }

    return resolved ? [resolved] : [];
  });
}

export async function GET(request: Request) {
  if (!process.env.GAME_API_KEY) {
    return NextResponse.json(
      { error: "Game API is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!hasValidApiKey(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [rawCharacters, powers, rawSkills, teams, universes, powerVisualProfiles] = await Promise.all([
      collectionCharacters.find({}, { projection: { _id: 0 } }).toArray(),
      collectionPowers.find({}, { projection: { _id: 0 } }).toArray(),
      collectionSkills.find({}).toArray(),
      collectionTeams.find({}, { projection: { _id: 0 } }).toArray(),
      collectionUniverses.find({}, { projection: { _id: 0 } }).toArray(),
      db.collection("powerVisualProfiles").find({}, { projection: { _id: 0 } }).toArray(),
    ]);
    const skills = rawSkills
      .map(skill => serializeSkillDocument(skill as unknown as Record<string, unknown>))
      .filter((skill): skill is NonNullable<typeof skill> => Boolean(skill))
      .sort((left, right) => left.id.localeCompare(right.id));

    const equippedObjectIds = [...new Set(rawCharacters.flatMap((character) => {
      const equipment = (character as typeof character & { equipment?: EquipmentAttachmentRecord[] }).equipment;
      return Array.isArray(equipment) ? equipment.map((item) => item.objectId).filter((id) => typeof id === "string") : [];
    }))];
    const equipmentObjects = equippedObjectIds.length
      ? await db.collection<EquipmentObjectRecord>("objectLibrary").find(
          { id: { $in: equippedObjectIds } }, { projection: { _id: 0 } },
        ).toArray()
      : [];
    const equipmentById = new Map(equipmentObjects.map((object) => [object.id, object]));

    const powersById = new Map(powers.map((power) => [power.id, power]));
    const powersByName = new Map(
      powers.map((power) => [normalizePowerName(power.name), power]),
    );

    const characters = rawCharacters.map((character) => {
      const equipment = (character as typeof character & { equipment?: EquipmentAttachmentRecord[] }).equipment ?? [];
      const resolvedEquipment = equipment.flatMap((attachment) => {
        const object = equipmentById.get(attachment.objectId);
        return object ? [{ ...attachment, object }] : [];
      });
      return {
        ...character,
        equipment: resolvedEquipment,
        powerRefs: character.powers,
        powers: resolveCharacterPowers(character.powers, powersById, powersByName),
      };
    });

    return NextResponse.json(
      {
        data: { characters, powers, skills, teams, universes, powerVisualProfiles, skillVisualProfiles: powerVisualProfiles },
        meta: {
          characterCount: characters.length,
          powerCount: powers.length,
          skillCount: skills.length,
          teamCount: teams.length,
          universeCount: universes.length,
          powerVisualProfileCount: powerVisualProfiles.length,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to load game data." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
