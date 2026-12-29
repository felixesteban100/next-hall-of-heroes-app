import {
  CAPE_DESIGN_VERSION,
  createDefaultCapeDesign,
  DEFAULT_CAPE_BORDER,
  DEFAULT_CAPE_SHOULDERS,
  DEFAULT_LINING_LAYER,
  DEFAULT_OUTER_LAYER,
  defaultCapeAttachments,
  normalizeCapeDesign,
  type CapeAttachmentPoint,
  type CapeDecorationConfig,
  type CapeDesignConfig,
  type CapeLayerConfig,
} from "@/lib/cape-design";

export const CAPE_CONFIG_FORMAT = "hall-of-heroes.cape-config";
export const CAPE_CONFIG_FORMAT_VERSION = 1;
export const CAPE_PRESET_LIBRARY_FORMAT = "hall-of-heroes.cape-preset-library";
export const CAPE_PRESET_LIBRARY_VERSION = 1;
export const CAPE_PRESET_STORAGE_KEY = "hall_of_heroes_cape_presets_v1";

export type CapePresetSource = "starter" | "user";

export type NamedCapePreset = {
  id: string;
  name: string;
  description?: string;
  source: CapePresetSource;
  design: CapeDesignConfig;
  createdAt?: string;
  updatedAt?: string;
};

export type CapeConfigParseResult =
  | { ok: true; design: CapeDesignConfig; warnings: string[]; received: "envelope" | "design" | "legacy" }
  | { ok: false; errors: string[] };

export type CapePresetLibraryParseResult =
  | { ok: true; presets: Array<{ name: string; description?: string; design: CapeDesignConfig }>; warnings: string[] }
  | { ok: false; errors: string[] };

export type PresetLibraryLoadResult = {
  presets: NamedCapePreset[];
  error: string | null;
  storageAvailable: boolean;
};

const SILHOUETTES = new Set(["classic", "short", "wide", "long", "split", "pointed", "double_pointed", "multi_pointed", "scalloped", "torn", "asymmetric", "layered", "bat"]);
const LAYER_ROLES = new Set(["outer", "lining", "internal", "secondary"]);
const BORDER_PATTERNS = new Set(["solid", "double", "piping", "stitched", "contrast"]);
const SHOULDER_STYLES = new Set(["none", "mantle", "yoke", "layered", "pauldrons"]);
const ATTACHMENT_ROLES = new Set(["upperBack", "leftShoulder", "rightShoulder", "custom"]);
const DECORATION_TYPES = new Set(["clasp", "brooch", "chain", "spike", "strap", "ornament"]);
const SHAPE_NUMERIC_KEYS = [
  "topWidth", "bottomWidth", "length", "frontLength", "rearLength", "flare", "curvature", "foldIntensity",
  "topHorizontalCurvature", "topVerticalCurvature", "centerHorizontalCurvature", "centerVerticalCurvature",
  "bottomHorizontalCurvature", "bottomVerticalCurvature", "panels", "splitCount", "splitDepth", "splitStart",
  "points", "pointDepth", "scallopCount", "scallopDepth", "asymmetry", "tornAmount", "sideExtension", "layeredTails",
] as const;
const PHYSICS_KEYS = [
  "weight", "stiffness", "damping", "windResponse", "gravity", "movementDrag", "runResponse",
  "flightResponse", "turnResponse", "idleMovement", "settling", "maxStretch",
] as const;
const LEGACY_PART_KEYS = [
  "capeTopWidth", "capeBottomWidth", "capeLength", "capeShoulderCoverage", "capeFoldIntensity", "curvature",
  "capeTopHorizontalCurvature", "capeTopVerticalCurvature", "capeCenterHorizontalCurvature",
  "capeCenterVerticalCurvature", "capeBottomHorizontalCurvature", "capeBottomVerticalCurvature", "capeAttachments",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateVector(value: unknown, path: string, errors: string[]): void {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isFiniteNumber)) {
    errors.push(`${path} must be an array of 3 finite numbers.`);
  }
}

function validateOptionalNumber(record: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): void {
  for (const key of keys) {
    if (key in record && record[key] !== undefined && !isFiniteNumber(record[key])) {
      errors.push(`${path}.${key} must be a finite number.`);
    }
  }
}

function validateOptionalColor(record: Record<string, unknown>, key: string, path: string, errors: string[]): void {
  if (key in record && record[key] !== undefined && !isColor(record[key])) {
    errors.push(`${path}.${key} must be a hex color such as #1b2a6b.`);
  }
}

function validateLayer(raw: unknown, path: string, errors: string[]): void {
  if (!isRecord(raw)) { errors.push(`${path} must be an object.`); return; }
  if (raw.id !== undefined && (typeof raw.id !== "string" || !raw.id.trim())) errors.push(`${path}.id must be a non-empty string.`);
  if (raw.name !== undefined && typeof raw.name !== "string") errors.push(`${path}.name must be a string.`);
  if (raw.role !== undefined && !LAYER_ROLES.has(String(raw.role))) errors.push(`${path}.role must be outer, lining, internal, or secondary.`);
  for (const key of ["visible", "doubleSided"] as const) {
    if (key in raw && raw[key] !== undefined && typeof raw[key] !== "boolean") errors.push(`${path}.${key} must be true or false.`);
  }
  validateOptionalColor(raw, "color", path, errors);
  if (raw.textureId !== undefined && typeof raw.textureId !== "string") errors.push(`${path}.textureId must be a string.`);
  validateOptionalNumber(raw, ["roughness", "metallic", "opacity", "normalStrength", "thickness", "separation", "widthScale", "lengthScale"], path, errors);
  if (raw.offset !== undefined) validateVector(raw.offset, `${path}.offset`, errors);
  if (raw.physics !== undefined) {
    if (!isRecord(raw.physics)) errors.push(`${path}.physics must be an object.`);
    else validateOptionalNumber(raw.physics, PHYSICS_KEYS, `${path}.physics`, errors);
  }
  if (raw.attachmentIds !== undefined && (!Array.isArray(raw.attachmentIds) || !raw.attachmentIds.every((value) => typeof value === "string"))) {
    errors.push(`${path}.attachmentIds must be an array of attachment id strings.`);
  }
}

function validateAttachment(raw: unknown, path: string, errors: string[]): void {
  if (!isRecord(raw)) { errors.push(`${path} must be an object.`); return; }
  if (typeof raw.id !== "string" || !raw.id.trim()) errors.push(`${path}.id must be a non-empty string.`);
  if (!ATTACHMENT_ROLES.has(String(raw.role))) errors.push(`${path}.role must be upperBack, leftShoulder, rightShoulder, or custom.`);
  if (raw.label !== undefined && typeof raw.label !== "string") errors.push(`${path}.label must be a string.`);
  if (raw.nodeName !== undefined && typeof raw.nodeName !== "string") errors.push(`${path}.nodeName must be a string.`);
  if (raw.space !== undefined && raw.space !== "local" && raw.space !== "world") errors.push(`${path}.space must be local or world.`);
  if (raw.offset !== undefined) validateVector(raw.offset, `${path}.offset`, errors);
  if (raw.rotation !== undefined) validateVector(raw.rotation, `${path}.rotation`, errors);
  validateOptionalNumber(raw, ["edgePosition", "weight"], path, errors);
}

function validateDecoration(raw: unknown, path: string, errors: string[]): void {
  if (!isRecord(raw)) { errors.push(`${path} must be an object.`); return; }
  if (typeof raw.id !== "string" || !raw.id.trim()) errors.push(`${path}.id must be a non-empty string.`);
  if (typeof raw.name !== "string") errors.push(`${path}.name must be a string.`);
  if (!DECORATION_TYPES.has(String(raw.type))) errors.push(`${path}.type must be clasp, brooch, chain, spike, strap, or ornament.`);
  if (raw.visible !== undefined && typeof raw.visible !== "boolean") errors.push(`${path}.visible must be true or false.`);
  if (raw.nodeName !== undefined && typeof raw.nodeName !== "string") errors.push(`${path}.nodeName must be a string.`);
  if (raw.offset !== undefined) validateVector(raw.offset, `${path}.offset`, errors);
  if (raw.rotation !== undefined) validateVector(raw.rotation, `${path}.rotation`, errors);
  if (raw.scale !== undefined) validateVector(raw.scale, `${path}.scale`, errors);
  validateOptionalColor(raw, "color", path, errors);
  validateOptionalNumber(raw, ["metallic", "roughness", "size", "count", "spread"], path, errors);
}

/** Validate the modular design object without silently guessing at malformed shapes. */
export function validateCapeDesignObject(input: unknown, path = "design"): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) {
    errors.push(`${path} must be a JSON object.`);
    return errors;
  }
  if ("version" in input && input.version !== undefined && input.version !== CAPE_DESIGN_VERSION) {
    errors.push(`${path}.version ${JSON.stringify(input.version)} is not supported. This editor supports cape design version ${CAPE_DESIGN_VERSION}.`);
  }
  if ("preset" in input && input.preset !== undefined && typeof input.preset !== "string") errors.push(`${path}.preset must be a string.`);

  if (input.shape !== undefined) {
    if (!isRecord(input.shape)) errors.push(`${path}.shape must be an object.`);
    else {
      if (input.shape.silhouette !== undefined && !SILHOUETTES.has(String(input.shape.silhouette))) {
        errors.push(`${path}.shape.silhouette ${JSON.stringify(input.shape.silhouette)} is not a supported silhouette.`);
      }
      validateOptionalNumber(input.shape, SHAPE_NUMERIC_KEYS, `${path}.shape`, errors);
      for (const key of ["tornEdges", "separateSides"] as const) {
        if (key in input.shape && input.shape[key] !== undefined && typeof input.shape[key] !== "boolean") errors.push(`${path}.shape.${key} must be true or false.`);
      }
    }
  }

  if (input.layers !== undefined) {
    if (!Array.isArray(input.layers)) errors.push(`${path}.layers must be an array.`);
    else {
      if (input.layers.length === 0) errors.push(`${path}.layers must contain at least one layer.`);
      if (input.layers.length > 10) errors.push(`${path}.layers supports at most 10 layers.`);
      input.layers.forEach((layer, index) => validateLayer(layer, `${path}.layers[${index}]`, errors));
    }
  }

  if (input.border !== undefined) {
    if (!isRecord(input.border)) errors.push(`${path}.border must be an object.`);
    else {
      if (input.border.enabled !== undefined && typeof input.border.enabled !== "boolean") errors.push(`${path}.border.enabled must be true or false.`);
      validateOptionalColor(input.border, "color", `${path}.border`, errors);
      validateOptionalColor(input.border, "secondaryColor", `${path}.border`, errors);
      validateOptionalNumber(input.border, ["width", "thickness", "roughness", "metallic", "opacity"], `${path}.border`, errors);
      if (input.border.textureId !== undefined && typeof input.border.textureId !== "string") errors.push(`${path}.border.textureId must be a string.`);
      if (input.border.pattern !== undefined && !BORDER_PATTERNS.has(String(input.border.pattern))) errors.push(`${path}.border.pattern must be solid, double, piping, stitched, or contrast.`);
      if (input.border.edgeSides !== undefined && !["all", "sides", "hem"].includes(String(input.border.edgeSides))) errors.push(`${path}.border.edgeSides must be all, sides, or hem.`);
    }
  }

  if (input.shoulders !== undefined) {
    if (!isRecord(input.shoulders)) errors.push(`${path}.shoulders must be an object.`);
    else {
      const shoulders = input.shoulders;
      if (shoulders.enabled !== undefined && typeof shoulders.enabled !== "boolean") errors.push(`${path}.shoulders.enabled must be true or false.`);
      if (shoulders.style !== undefined && !SHOULDER_STYLES.has(String(shoulders.style))) errors.push(`${path}.shoulders.style is not supported.`);
      validateOptionalColor(shoulders, "color", `${path}.shoulders`, errors);
      validateOptionalColor(shoulders, "secondaryColor", `${path}.shoulders`, errors);
      validateOptionalNumber(shoulders, ["coverage", "widthExtension", "rise", "thickness", "roughness", "metallic"], `${path}.shoulders`, errors);
      if (shoulders.textureId !== undefined && typeof shoulders.textureId !== "string") errors.push(`${path}.shoulders.textureId must be a string.`);
      for (const side of ["left", "right"] as const) {
        if (shoulders[side] === undefined) continue;
        if (!isRecord(shoulders[side])) { errors.push(`${path}.shoulders.${side} must be an object.`); continue; }
        const sideConfig = shoulders[side] as Record<string, unknown>;
        if (sideConfig.enabled !== undefined && typeof sideConfig.enabled !== "boolean") errors.push(`${path}.shoulders.${side}.enabled must be true or false.`);
        for (const key of ["scale", "offset", "rotation"] as const) {
          if (sideConfig[key] !== undefined) validateVector(sideConfig[key], `${path}.shoulders.${side}.${key}`, errors);
        }
      }
      if (shoulders.collar !== undefined) {
        if (!isRecord(shoulders.collar)) errors.push(`${path}.shoulders.collar must be an object.`);
        else {
          if (shoulders.collar.enabled !== undefined && typeof shoulders.collar.enabled !== "boolean") errors.push(`${path}.shoulders.collar.enabled must be true or false.`);
          validateOptionalColor(shoulders.collar, "color", `${path}.shoulders.collar`, errors);
          validateOptionalNumber(shoulders.collar, ["height", "thickness", "roughness", "metallic"], `${path}.shoulders.collar`, errors);
        }
      }
      if (shoulders.clasps !== undefined) {
        if (!isRecord(shoulders.clasps)) errors.push(`${path}.shoulders.clasps must be an object.`);
        else {
          if (shoulders.clasps.enabled !== undefined && typeof shoulders.clasps.enabled !== "boolean") errors.push(`${path}.shoulders.clasps.enabled must be true or false.`);
          validateOptionalColor(shoulders.clasps, "color", `${path}.shoulders.clasps`, errors);
          validateOptionalNumber(shoulders.clasps, ["count", "size", "metallic", "roughness", "spread"], `${path}.shoulders.clasps`, errors);
        }
      }
      if (shoulders.straps !== undefined) {
        if (!isRecord(shoulders.straps)) errors.push(`${path}.shoulders.straps must be an object.`);
        else {
          if (shoulders.straps.enabled !== undefined && typeof shoulders.straps.enabled !== "boolean") errors.push(`${path}.shoulders.straps.enabled must be true or false.`);
          validateOptionalColor(shoulders.straps, "color", `${path}.shoulders.straps`, errors);
          validateOptionalNumber(shoulders.straps, ["width", "metallic"], `${path}.shoulders.straps`, errors);
        }
      }
    }
  }

  if (input.physics !== undefined) {
    if (!isRecord(input.physics)) errors.push(`${path}.physics must be an object.`);
    else validateOptionalNumber(input.physics, PHYSICS_KEYS, `${path}.physics`, errors);
  }

  if (input.attachments !== undefined) {
    if (!Array.isArray(input.attachments)) errors.push(`${path}.attachments must be an array.`);
    else {
      if (input.attachments.length > 12) errors.push(`${path}.attachments supports at most 12 points.`);
      input.attachments.forEach((item, index) => validateAttachment(item, `${path}.attachments[${index}]`, errors));
    }
  }

  if (input.decorations !== undefined) {
    if (!Array.isArray(input.decorations)) errors.push(`${path}.decorations must be an array.`);
    else {
      if (input.decorations.length > 24) errors.push(`${path}.decorations supports at most 24 decorations.`);
      input.decorations.forEach((item, index) => validateDecoration(item, `${path}.decorations[${index}]`, errors));
    }
  }
  return errors;
}

function looksLikeDesign(value: Record<string, unknown>): boolean {
  return ["shape", "layers", "border", "shoulders", "physics", "attachments", "decorations"].some((key) => key in value);
}

function looksLikeLegacyPart(value: Record<string, unknown>): boolean {
  return LEGACY_PART_KEYS.some((key) => key in value) || (isRecord(value.material) && ("capeTopWidth" in value || "capeLength" in value || "capeAttachments" in value));
}

function validateLegacyFields(value: Record<string, unknown>, errors: string[]): void {
  for (const key of LEGACY_PART_KEYS) {
    if (key in value && value[key] !== undefined && key !== "capeAttachments" && !isFiniteNumber(value[key])) {
      errors.push(`cape.${key} must be a finite number.`);
    }
  }
  if (value.capeAttachments !== undefined) {
    if (!isRecord(value.capeAttachments)) errors.push("cape.capeAttachments must be an object.");
    else {
      for (const role of ["upperBack", "leftShoulder", "rightShoulder"] as const) {
        const anchor = value.capeAttachments[role];
        if (anchor === undefined) continue;
        if (!isRecord(anchor)) { errors.push(`cape.capeAttachments.${role} must be an object.`); continue; }
        if (anchor.nodeName !== undefined && typeof anchor.nodeName !== "string") errors.push(`cape.capeAttachments.${role}.nodeName must be a string.`);
        if (anchor.offset !== undefined) validateVector(anchor.offset, `cape.capeAttachments.${role}.offset`, errors);
        if (anchor.rotation !== undefined) validateVector(anchor.rotation, `cape.capeAttachments.${role}.rotation`, errors);
      }
    }
  }
  if (value.material !== undefined) {
    if (!isRecord(value.material)) errors.push("cape.material must be an object.");
    else {
      validateOptionalColor(value.material, "color", "cape.material", errors);
      validateOptionalColor(value.material, "secondaryColor", "cape.material", errors);
      validateOptionalNumber(value.material, ["roughness", "metallic", "opacity"], "cape.material", errors);
      if (value.material.textureId !== undefined && typeof value.material.textureId !== "string") errors.push("cape.material.textureId must be a string.");
    }
  }
}

/** Validate any supported cape input: envelope, modular design, capeDesign wrapper, or legacy flat part. */
export function validateCapeConfigObject(input: unknown): CapeConfigParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["Cape JSON must be an object."] };

  if ("format" in input) {
    if (input.format !== CAPE_CONFIG_FORMAT) {
      return { ok: false, errors: [`Unsupported format ${JSON.stringify(input.format)}. Expected "${CAPE_CONFIG_FORMAT}".`] };
    }
    if (input.version !== undefined && input.version !== CAPE_CONFIG_FORMAT_VERSION) {
      return { ok: false, errors: [`Unsupported cape config format version ${JSON.stringify(input.version)}. Expected ${CAPE_CONFIG_FORMAT_VERSION}.`] };
    }
    if (!isRecord(input.design)) return { ok: false, errors: ["The cape config envelope must include a design object."] };
    errors.push(...validateCapeDesignObject(input.design, "design"));
    if (errors.length) return { ok: false, errors };
    return { ok: true, design: normalizeCapeDesign({ capeDesign: input.design as Partial<CapeDesignConfig> }), warnings, received: "envelope" };
  }

  if ("capeDesign" in input) {
    if (!isRecord(input.capeDesign)) return { ok: false, errors: ["capeDesign must be an object."] };
    errors.push(...validateCapeDesignObject(input.capeDesign, "capeDesign"));
    validateLegacyFields(input, errors);
    if (errors.length) return { ok: false, errors };
    warnings.push("Imported a character part wrapper; only the cape design is used and unrelated part fields are preserved.");
    return { ok: true, design: normalizeCapeDesign(input as Parameters<typeof normalizeCapeDesign>[0]), warnings, received: "legacy" };
  }

  if (looksLikeDesign(input)) {
    errors.push(...validateCapeDesignObject(input, "design"));
    if (errors.length) return { ok: false, errors };
    warnings.push(input.version === undefined ? "Cape design version was missing and is treated as version 1." : "Imported a raw cape design.");
    return { ok: true, design: normalizeCapeDesign({ capeDesign: input as Partial<CapeDesignConfig> }), warnings, received: "design" };
  }

  if (looksLikeLegacyPart(input)) {
    validateLegacyFields(input, errors);
    if (errors.length) return { ok: false, errors };
    warnings.push("Imported an older flat-field cape configuration. It is normalized to the modular design when applied.");
    return { ok: true, design: normalizeCapeDesign(input as Parameters<typeof normalizeCapeDesign>[0]), warnings, received: "legacy" };
  }

  return { ok: false, errors: ["Not a cape configuration. Expected a hall-of-heroes.cape-config envelope, a cape design, a capeDesign wrapper, or legacy cape fields."] };
}

export function parseCapeConfigJson(text: string): CapeConfigParseResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, errors: ["Paste cape JSON or choose a .json file first."] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return { ok: false, errors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  return validateCapeConfigObject(parsed);
}

export function serializeCapeConfig(design: CapeDesignConfig): string {
  return JSON.stringify({
    format: CAPE_CONFIG_FORMAT,
    version: CAPE_CONFIG_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    design: normalizeCapeDesign({ capeDesign: design }),
  }, null, 2);
}

export function serializeCapePresetLibrary(presets: NamedCapePreset[]): string {
  return JSON.stringify({
    format: CAPE_PRESET_LIBRARY_FORMAT,
    version: CAPE_PRESET_LIBRARY_VERSION,
    exportedAt: new Date().toISOString(),
    presets: presets.map((preset) => ({
      name: preset.name,
      description: preset.description,
      design: normalizeCapeDesign({ capeDesign: preset.design }),
    })),
  }, null, 2);
}

export function parseCapePresetsJson(text: string): CapePresetLibraryParseResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, errors: ["Paste preset JSON or choose a .json file first."] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return { ok: false, errors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  let records: unknown[];
  if (Array.isArray(parsed)) records = parsed;
  else if (isRecord(parsed) && "presets" in parsed) {
    if (parsed.format !== undefined && parsed.format !== CAPE_PRESET_LIBRARY_FORMAT) {
      return { ok: false, errors: [`Unsupported format ${JSON.stringify(parsed.format)}. Expected "${CAPE_PRESET_LIBRARY_FORMAT}".`] };
    }
    if (parsed.version !== undefined && parsed.version !== CAPE_PRESET_LIBRARY_VERSION) {
      return { ok: false, errors: [`Unsupported preset library version ${JSON.stringify(parsed.version)}. Expected ${CAPE_PRESET_LIBRARY_VERSION}.`] };
    }
    if (!Array.isArray(parsed.presets)) return { ok: false, errors: ["presets must be an array."] };
    records = parsed.presets;
  } else if (isRecord(parsed) && "format" in parsed && parsed.format !== "hall-of-heroes.cape-preset") {
    return { ok: false, errors: [`Unsupported format ${JSON.stringify(parsed.format)}. Expected a preset library, a single preset, or an array of presets.`] };
  } else if (isRecord(parsed) && isRecord(parsed.preset)) {
    records = [parsed.preset];
  } else if (isRecord(parsed) && "design" in parsed) {
    records = [parsed];
  } else if (isRecord(parsed) && looksLikeDesign(parsed)) {
    records = [{ name: "Imported cape", design: parsed }];
  } else {
    return { ok: false, errors: ["Not a preset file. Expected a preset library, a single named preset, or an array of named presets."] };
  }

  const presets: Array<{ name: string; description?: string; design: CapeDesignConfig }> = [];
  const names = new Set<string>();
  records.forEach((record, index) => {
    const path = `presets[${index}]`;
    if (!isRecord(record)) { errors.push(`${path} must be an object.`); return; }
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) errors.push(`${path}.name must be a non-empty string.`);
    if (name.length > 80) errors.push(`${path}.name must be 80 characters or fewer.`);
    if (name && names.has(name.toLowerCase())) errors.push(`${path}.name "${name}" is duplicated in this file.`);
    if (name) names.add(name.toLowerCase());
    if (record.description !== undefined && typeof record.description !== "string") errors.push(`${path}.description must be a string.`);
    const designInput = record.design ?? record.capeDesign;
    if (designInput === undefined) { errors.push(`${path}.design is required.`); return; }
    const result = validateCapeConfigObject(designInput);
    if (!result.ok) {
      for (const error of result.errors) errors.push(`${path}.design: ${error}`);
      return;
    }
    warnings.push(...result.warnings.map((warning) => `${path}: ${warning}`));
    if (name && name.length <= 80) {
      presets.push({
        name,
        ...(typeof record.description === "string" && record.description.trim() ? { description: record.description.trim().slice(0, 240) } : {}),
        design: result.design,
      });
    }
  });
  if (errors.length) return { ok: false, errors };
  if (!presets.length) return { ok: false, errors: ["No presets were found in this file."] };
  return { ok: true, presets, warnings };
}

function makeBaseDesign(presetId: string): CapeDesignConfig {
  const design = createDefaultCapeDesign();
  design.preset = presetId;
  return design;
}

function setLayer(design: CapeDesignConfig, role: CapeLayerConfig["role"], patch: Partial<CapeLayerConfig>, id?: string): CapeLayerConfig {
  const layer = design.layers.find((item) => item.role === role && (!id || item.id === id));
  if (!layer) throw new Error(`Missing ${role} layer in cape preset.`);
  Object.assign(layer, patch);
  return layer;
}

function makeLayer(base: CapeLayerConfig, patch: Partial<CapeLayerConfig>): CapeLayerConfig {
  return { ...clone(base), ...patch, offset: [...(patch.offset ?? base.offset)] };
}

/** Built-in conceptual starting points. They are editable drafts, not claims about every version of a character. */
export function createStarterCapePresets(): NamedCapePreset[] {
  const classicBatman = makeBaseDesign("starter-classic-batman");
  classicBatman.shape = {
    ...classicBatman.shape,
    silhouette: "bat", topWidth: 1.08, bottomWidth: 2, length: 1.52, frontLength: 0.98, rearLength: 1.04,
    flare: 1.12, curvature: 0.56, foldIntensity: 1.15, points: 5, pointDepth: 0.3, scallopCount: 4, scallopDepth: 0.2, panels: 1,
  };
  setLayer(classicBatman, "outer", { color: "#0f1117", roughness: 0.92, metallic: 0, textureId: "fabric", thickness: 0.018, normalStrength: 0.35 });
  setLayer(classicBatman, "lining", { color: "#1c2433", roughness: 0.88, metallic: 0, textureId: "fabric", thickness: 0.008, separation: 0.008, widthScale: 0.99, lengthScale: 0.99 });
  classicBatman.border = { ...DEFAULT_CAPE_BORDER, enabled: false };
  classicBatman.shoulders = {
    ...clone(DEFAULT_CAPE_SHOULDERS),
    enabled: true, style: "mantle", coverage: 0.82, widthExtension: 0.34, rise: 0.2, thickness: 0.022,
    color: "#0f1117", secondaryColor: "#1c2433", roughness: 0.92, metallic: 0, textureId: "fabric",
    collar: { ...DEFAULT_CAPE_SHOULDERS.collar, enabled: true, height: 0.18, thickness: 0.04, color: "#0f1117", roughness: 0.88, metallic: 0 },
  };
  classicBatman.physics = {
    weight: 1.08, stiffness: 1.05, damping: 3.2, windResponse: 0.9, gravity: 1.04, movementDrag: 1.05,
    runResponse: 1.15, flightResponse: 1.3, turnResponse: 1.15, idleMovement: 0.85, settling: 1.05, maxStretch: 1.035,
  };

  const darkKnightBatman = makeBaseDesign("starter-dark-knight-batman");
  darkKnightBatman.shape = {
    ...darkKnightBatman.shape,
    silhouette: "layered", topWidth: 1.12, bottomWidth: 1.78, length: 1.36, frontLength: 0.96, rearLength: 1.04,
    flare: 1.02, curvature: 0.44, foldIntensity: 1.0, panels: 4, splitCount: 2, splitDepth: 0.3, splitStart: 0.45,
    layeredTails: 2, sideExtension: 0.18, points: 0, scallopCount: 0,
  };
  darkKnightBatman.layers = [
    setLayer(darkKnightBatman, "outer", { color: "#0b0c0f", roughness: 0.74, metallic: 0, textureId: "leather", thickness: 0.02, normalStrength: 0.45 }),
    setLayer(darkKnightBatman, "lining", { color: "#121419", roughness: 0.86, metallic: 0, textureId: "fabric", thickness: 0.009, separation: 0.01, widthScale: 0.99, lengthScale: 0.99 }),
    makeLayer(DEFAULT_OUTER_LAYER, {
      id: "dk-internal-panel", name: "Armored outer panel", role: "internal", color: "#101216", roughness: 0.68, metallic: 0.05,
      textureId: "rubber", widthScale: 0.92, lengthScale: 1.08, separation: 0.028, offset: [0, 0, 0.03], thickness: 0.011, normalStrength: 0.4,
    }),
  ];
  darkKnightBatman.border = {
    ...DEFAULT_CAPE_BORDER, enabled: true, color: "#2a2d34", secondaryColor: "#0b0c0f", width: 0.032, thickness: 0.007,
    pattern: "stitched", edgeSides: "all", roughness: 0.6, metallic: 0.2, textureId: "leather",
  };
  darkKnightBatman.shoulders = {
    ...clone(DEFAULT_CAPE_SHOULDERS),
    enabled: true, style: "mantle", coverage: 0.86, widthExtension: 0.34, rise: 0.16, thickness: 0.028,
    color: "#0b0c0f", secondaryColor: "#121419", roughness: 0.76, metallic: 0.05, textureId: "leather",
    collar: { ...DEFAULT_CAPE_SHOULDERS.collar, enabled: true, height: 0.1, thickness: 0.035, color: "#0b0c0f", roughness: 0.7, metallic: 0 },
    clasps: { ...DEFAULT_CAPE_SHOULDERS.clasps, enabled: false },
    straps: { ...DEFAULT_CAPE_SHOULDERS.straps, enabled: true, width: 0.045, color: "#17191f", metallic: 0.15 },
  };
  darkKnightBatman.physics = {
    weight: 1.34, stiffness: 1.18, damping: 4.4, windResponse: 0.75, gravity: 1.1, movementDrag: 1.22,
    runResponse: 0.95, flightResponse: 1.35, turnResponse: 1.0, idleMovement: 0.65, settling: 1.15, maxStretch: 1.03,
  };

  const classicSuperman = makeBaseDesign("starter-classic-superman");
  classicSuperman.shape = {
    ...classicSuperman.shape,
    silhouette: "classic", topWidth: 1.08, bottomWidth: 1.78, length: 1.42, frontLength: 1.02, rearLength: 1.06,
    flare: 1.12, curvature: 0.52, foldIntensity: 1.2, points: 0, scallopCount: 0, panels: 1,
  };
  setLayer(classicSuperman, "outer", { color: "#b31f2c", roughness: 0.86, metallic: 0, textureId: "fabric", thickness: 0.014, normalStrength: 0.3 });
  setLayer(classicSuperman, "lining", { color: "#86131e", roughness: 0.84, metallic: 0, textureId: "fabric", thickness: 0.008, separation: 0.007, widthScale: 0.99, lengthScale: 0.99 });
  classicSuperman.border = { ...DEFAULT_CAPE_BORDER, enabled: false };
  classicSuperman.shoulders = { ...clone(DEFAULT_CAPE_SHOULDERS), enabled: false, coverage: 0.55, color: "#b31f2c", secondaryColor: "#86131e" };
  classicSuperman.attachments = defaultCapeAttachments().map((point) => (
    point.role === "upperBack"
      ? { ...point, offset: [0, 0, -0.035], weight: 1.05 }
      : { ...point, edgePosition: point.role === "leftShoulder" ? -0.86 : 0.86, weight: 1.1 }
  ));
  classicSuperman.physics = {
    weight: 0.74, stiffness: 0.92, damping: 2.6, windResponse: 1.45, gravity: 0.84, movementDrag: 1.25,
    runResponse: 1.5, flightResponse: 1.85, turnResponse: 1.4, idleMovement: 1.3, settling: 0.85, maxStretch: 1.055,
  };

  const classicThor = makeBaseDesign("starter-classic-thor");
  classicThor.shape = {
    ...classicThor.shape,
    silhouette: "classic", topWidth: 1.14, bottomWidth: 1.9, length: 1.36, frontLength: 1.0, rearLength: 1.03,
    flare: 1.14, curvature: 0.48, foldIntensity: 1.15, sideExtension: 0.1,
  };
  setLayer(classicThor, "outer", { color: "#a51f27", roughness: 0.9, metallic: 0, textureId: "fabric", thickness: 0.018, normalStrength: 0.38 });
  setLayer(classicThor, "lining", { color: "#6b1117", roughness: 0.86, metallic: 0, textureId: "fabric", thickness: 0.008, separation: 0.008, widthScale: 0.99, lengthScale: 0.99 });
  classicThor.border = {
    ...DEFAULT_CAPE_BORDER, enabled: true, color: "#e8e2d4", secondaryColor: "#c8a04a", width: 0.065, thickness: 0.008,
    pattern: "double", edgeSides: "all", roughness: 0.92, metallic: 0, textureId: "fabric",
  };
  classicThor.shoulders = {
    ...clone(DEFAULT_CAPE_SHOULDERS),
    enabled: true, style: "mantle", coverage: 0.94, widthExtension: 0.52, rise: 0.26, thickness: 0.03,
    color: "#e9e3d5", secondaryColor: "#b3222a", roughness: 0.98, metallic: 0, textureId: "fabric",
    left: { enabled: true, scale: [1.12, 1.06, 1.12], offset: [0, 0, 0], rotation: [0, 0, 0] },
    right: { enabled: true, scale: [1.12, 1.06, 1.12], offset: [0, 0, 0], rotation: [0, 0, 0] },
    collar: { ...DEFAULT_CAPE_SHOULDERS.collar, enabled: false },
    clasps: { ...DEFAULT_CAPE_SHOULDERS.clasps, enabled: true, count: 2, size: 0.075, color: "#c8a04a", metallic: 0.85, roughness: 0.32, spread: 0.26 },
    straps: { ...DEFAULT_CAPE_SHOULDERS.straps, enabled: true, width: 0.04, color: "#3b2518", metallic: 0.1 },
  };
  classicThor.physics = {
    weight: 1.28, stiffness: 1.04, damping: 3.4, windResponse: 1.0, gravity: 1.12, movementDrag: 1.1,
    runResponse: 1.05, flightResponse: 1.15, turnResponse: 1.15, idleMovement: 0.95, settling: 1.02, maxStretch: 1.04,
  };

  const spawn = makeBaseDesign("starter-spawn");
  spawn.shape = {
    ...spawn.shape,
    silhouette: "torn", topWidth: 1.1, bottomWidth: 2.12, length: 1.5, frontLength: 1.0, rearLength: 1.08,
    flare: 1.2, curvature: 0.6, foldIntensity: 1.55, splitCount: 3, splitDepth: 0.48, splitStart: 0.32,
    points: 3, pointDepth: 0.36, scallopCount: 4, scallopDepth: 0.16, asymmetry: 0.22, tornEdges: true, tornAmount: 0.55,
    sideExtension: 0.3, panels: 4, layeredTails: 2,
  };
  spawn.layers = [
    setLayer(spawn, "outer", { color: "#0a0b0d", roughness: 0.9, metallic: 0, textureId: "fabric", thickness: 0.02, normalStrength: 0.5 }),
    setLayer(spawn, "lining", { color: "#74101a", roughness: 0.82, metallic: 0, textureId: "fabric", thickness: 0.009, separation: 0.01, widthScale: 0.99, lengthScale: 0.98 }),
    makeLayer(DEFAULT_OUTER_LAYER, {
      id: "spawn-internal", name: "Torn internal shroud", role: "internal", color: "#1a1114", roughness: 0.88, metallic: 0,
      textureId: "fabric", widthScale: 0.84, lengthScale: 1.12, separation: 0.024, offset: [0, -0.02, 0.035], thickness: 0.01,
    }),
    makeLayer(DEFAULT_OUTER_LAYER, {
      id: "spawn-left-tail", name: "Left ragged tail", role: "secondary", color: "#101217", roughness: 0.9, metallic: 0,
      textureId: "fabric", widthScale: 0.48, lengthScale: 1.18, separation: 0.045, offset: [-0.68, -0.04, 0.06], thickness: 0.008,
    }),
    makeLayer(DEFAULT_LINING_LAYER, {
      id: "spawn-right-tail", name: "Right crimson tail", role: "secondary", color: "#8a1220", roughness: 0.86, metallic: 0,
      textureId: "fabric", widthScale: 0.44, lengthScale: 1.3, separation: 0.06, offset: [0.68, -0.05, 0.075], thickness: 0.007,
    }),
  ];
  spawn.border = {
    ...DEFAULT_CAPE_BORDER, enabled: true, color: "#3a3d45", secondaryColor: "#8a1220", width: 0.038, thickness: 0.008,
    pattern: "contrast", edgeSides: "all", roughness: 0.65, metallic: 0.25, textureId: "fabric",
  };
  spawn.shoulders = {
    ...clone(DEFAULT_CAPE_SHOULDERS),
    enabled: true, style: "layered", coverage: 1.05, widthExtension: 0.62, rise: 0.36, thickness: 0.034,
    color: "#0d0e11", secondaryColor: "#74101a", roughness: 0.9, metallic: 0, textureId: "fabric",
    left: { enabled: true, scale: [1.2, 1.12, 1.22], offset: [-0.04, 0.02, 0], rotation: [0, 0, 18] },
    right: { enabled: true, scale: [1.2, 1.12, 1.22], offset: [0.04, 0.02, 0], rotation: [0, 0, -18] },
    collar: { ...DEFAULT_CAPE_SHOULDERS.collar, enabled: true, height: 0.32, thickness: 0.06, color: "#0c0d10", roughness: 0.78, metallic: 0.1 },
    clasps: { ...DEFAULT_CAPE_SHOULDERS.clasps, enabled: true, count: 2, size: 0.08, color: "#9aa0aa", metallic: 0.85, roughness: 0.3, spread: 0.2 },
    straps: { ...DEFAULT_CAPE_SHOULDERS.straps, enabled: true, width: 0.05, color: "#2a1116", metallic: 0.15 },
  };
  spawn.decorations = [
    { id: "spawn-clasp-left", name: "Collar clasp left", type: "brooch", visible: true, nodeName: "chest", offset: [-0.14, 0.16, 0.16], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#9aa0aa", metallic: 0.85, roughness: 0.3, size: 0.075, count: 1, spread: 0 },
    { id: "spawn-clasp-right", name: "Collar clasp right", type: "clasp", visible: true, nodeName: "chest", offset: [0.14, 0.16, 0.16], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#9aa0aa", metallic: 0.85, roughness: 0.3, size: 0.075, count: 1, spread: 0 },
    { id: "spawn-chain", name: "Chest chain", type: "chain", visible: true, nodeName: "chest", offset: [0, 0.1, 0.17], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#6f747d", metallic: 0.8, roughness: 0.36, size: 0.026, count: 5, spread: 0.3 },
    { id: "spawn-spike-left", name: "Shoulder spikes left", type: "spike", visible: true, nodeName: "shoulder.L", offset: [0.02, 0.07, 0], rotation: [0, 0, -22], scale: [1, 1, 1], color: "#7f858f", metallic: 0.85, roughness: 0.32, size: 0.11, count: 3, spread: 0.12 },
    { id: "spawn-spike-right", name: "Shoulder spikes right", type: "spike", visible: true, nodeName: "shoulder.R", offset: [-0.02, 0.07, 0], rotation: [0, 0, 22], scale: [1, 1, 1], color: "#7f858f", metallic: 0.85, roughness: 0.32, size: 0.11, count: 3, spread: 0.12 },
  ];
  spawn.attachments = defaultCapeAttachments().map((point): CapeAttachmentPoint => (
    point.role === "upperBack"
      ? { ...point, nodeName: "chest", offset: [0, 0.08, 0.04], rotation: [0.04, 0, 0] }
      : { ...point, offset: [0, 0.03, 0] }
  ));
  spawn.physics = {
    weight: 1.16, stiffness: 0.74, damping: 2.5, windResponse: 1.72, gravity: 1.06, movementDrag: 1.35,
    runResponse: 1.5, flightResponse: 1.62, turnResponse: 1.5, idleMovement: 1.75, settling: 0.72, maxStretch: 1.085,
  };

  const doctorStrange = makeBaseDesign("starter-doctor-strange-cloak");
  doctorStrange.shape = {
    ...doctorStrange.shape,
    silhouette: "classic", topWidth: 1.1, bottomWidth: 2.05, length: 1.5, frontLength: 1.04, rearLength: 1.08,
    flare: 1.18, curvature: 0.62, foldIntensity: 1.4, splitCount: 1, splitDepth: 0.22, splitStart: 0.7, sideExtension: 0.18, panels: 2,
  };
  doctorStrange.layers = [
    setLayer(doctorStrange, "outer", { color: "#8d1826", roughness: 0.88, metallic: 0, textureId: "fabric", thickness: 0.018, normalStrength: 0.35 }),
    setLayer(doctorStrange, "lining", { color: "#55101a", roughness: 0.85, metallic: 0, textureId: "fabric", thickness: 0.009, separation: 0.009, widthScale: 0.99, lengthScale: 0.99 }),
    makeLayer(DEFAULT_OUTER_LAYER, {
      id: "strange-internal", name: "Inner crimson panel", role: "internal", color: "#64121c", roughness: 0.86, metallic: 0,
      textureId: "fabric", widthScale: 0.86, lengthScale: 1.1, separation: 0.024, offset: [0, 0, 0.03], thickness: 0.009,
    }),
  ];
  doctorStrange.border = {
    ...DEFAULT_CAPE_BORDER, enabled: true, color: "#c9a348", secondaryColor: "#6f111b", width: 0.035, thickness: 0.007,
    pattern: "piping", edgeSides: "all", roughness: 0.55, metallic: 0.35, textureId: "fabric",
  };
  doctorStrange.shoulders = {
    ...clone(DEFAULT_CAPE_SHOULDERS),
    enabled: true, style: "mantle", coverage: 0.86, widthExtension: 0.42, rise: 0.24, thickness: 0.026,
    color: "#8d1826", secondaryColor: "#55101a", roughness: 0.88, metallic: 0, textureId: "fabric",
    collar: { ...DEFAULT_CAPE_SHOULDERS.collar, enabled: true, height: 0.34, thickness: 0.055, color: "#7a1420", roughness: 0.86, metallic: 0 },
    clasps: { ...DEFAULT_CAPE_SHOULDERS.clasps, enabled: true, count: 2, size: 0.065, color: "#c9a348", metallic: 0.85, roughness: 0.3, spread: 0.15 },
    straps: { ...DEFAULT_CAPE_SHOULDERS.straps, enabled: false },
  };
  doctorStrange.decorations = [
    { id: "strange-medallion", name: "Clasp medallion", type: "brooch", visible: true, nodeName: "chest", offset: [0, 0.17, 0.16], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#c9a348", metallic: 0.85, roughness: 0.3, size: 0.065, count: 1, spread: 0 },
  ] as CapeDecorationConfig[];
  doctorStrange.attachments = defaultCapeAttachments().map((point) => (
    point.role === "upperBack" ? { ...point, nodeName: "chest", offset: [0, 0.06, 0.04], weight: 1.05 } : { ...point, weight: 1.1 }
  ));
  doctorStrange.physics = {
    weight: 0.72, stiffness: 0.8, damping: 2.8, windResponse: 1.65, gravity: 0.45, movementDrag: 1.3,
    runResponse: 0.85, flightResponse: 1.85, turnResponse: 1.5, idleMovement: 2.1, settling: 0.68, maxStretch: 1.085,
  };

  const now = new Date().toISOString();
  return [
    { id: "starter-classic-batman", name: "Classic Batman", description: "Long dark cape with scalloped bat-wing hem and raised mantle. Starting point; adjust to the chosen reference.", source: "starter", design: classicBatman, createdAt: now, updatedAt: now },
    { id: "starter-dark-knight-batman", name: "Dark Knight Batman", description: "Heavier segmented leather cape with panelled layers, subtle trim and harness straps.", source: "starter", design: darkKnightBatman, createdAt: now, updatedAt: now },
    { id: "starter-classic-superman", name: "Classic Superman", description: "Long lightweight red cape with independent darker lining and strong flight response.", source: "starter", design: classicSuperman, createdAt: now, updatedAt: now },
    { id: "starter-classic-thor", name: "Classic Thor", description: "Heavy red cape with pale mantle, contrasting trim, gold clasps and straps.", source: "starter", design: classicThor, createdAt: now, updatedAt: now },
    { id: "starter-spawn", name: "Spawn", description: "Ragged multi-panel black and crimson cape with high collar, spiked shoulders, chains and torn hem.", source: "starter", design: spawn, createdAt: now, updatedAt: now },
    { id: "starter-doctor-strange-cloak", name: "Doctor Strange — Cloak of Levitation", description: "Deep red flowing cloak with tall collar, gold clasp, gold piping and low-gravity floating motion.", source: "starter", design: doctorStrange, createdAt: now, updatedAt: now },
  ];
}

export function uniquePresetName(base: string, existing: NamedCapePreset[]): string {
  const trimmed = base.trim() || "Cape preset";
  const names = new Set(existing.map((preset) => preset.name.trim().toLowerCase()));
  if (!names.has(trimmed.toLowerCase())) return trimmed;
  let index = 2;
  while (names.has(`${trimmed} ${index}`.toLowerCase())) index += 1;
  return `${trimmed} ${index}`;
}

export function makePresetId(existing: NamedCapePreset[]): string {
  const ids = new Set(existing.map((preset) => preset.id));
  let id = `cape-preset-${Date.now().toString(36)}`;
  let index = 1;
  while (ids.has(id)) { index += 1; id = `cape-preset-${Date.now().toString(36)}-${index}`; }
  return id;
}

export function loadCapePresetLibrary(): PresetLibraryLoadResult {
  const starters = createStarterCapePresets();
  if (typeof window === "undefined") return { presets: starters, error: null, storageAvailable: false };
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(CAPE_PRESET_STORAGE_KEY);
  } catch {
    return { presets: starters, error: "Browser storage is unavailable; preset changes will not persist.", storageAvailable: false };
  }
  if (raw === null) {
    const saved = saveCapePresetLibrary(starters);
    return { presets: starters, error: saved.error ?? null, storageAvailable: saved.ok };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    let records: unknown[];
    if (Array.isArray(parsed)) {
      records = parsed;
    } else if (isRecord(parsed) && Array.isArray(parsed.presets)) {
      if (parsed.format !== undefined && parsed.format !== CAPE_PRESET_LIBRARY_FORMAT) {
        throw new Error(`Unsupported preset library format ${JSON.stringify(parsed.format)}.`);
      }
      if (parsed.version !== undefined && parsed.version !== CAPE_PRESET_LIBRARY_VERSION) {
        throw new Error(`Unsupported preset library version ${JSON.stringify(parsed.version)}.`);
      }
      records = parsed.presets;
    } else {
      throw new Error("Unexpected library shape.");
    }
    const presets: NamedCapePreset[] = [];
    let skipped = 0;
    for (const record of records) {
      if (!isRecord(record)) { skipped += 1; continue; }
      const name = typeof record.name === "string" ? record.name.trim().slice(0, 80) : "";
      if (!name) { skipped += 1; continue; }
      const rawDesign = record.design ?? record.capeDesign;
      if (!isRecord(rawDesign) || validateCapeDesignObject(rawDesign).length) { skipped += 1; continue; }
      // Preserve valid ids, but never keep duplicate ids: delete must remove only one preset.
      const storedId = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
      const id = storedId && !presets.some((preset) => preset.id === storedId) ? storedId : makePresetId(presets);
      presets.push({
        id,
        name,
        ...(typeof record.description === "string" && record.description.trim() ? { description: record.description.trim().slice(0, 240) } : {}),
        source: record.source === "starter" ? "starter" : "user",
        design: normalizeCapeDesign({ capeDesign: rawDesign as Partial<CapeDesignConfig> }),
        ...(typeof record.createdAt === "string" ? { createdAt: record.createdAt } : {}),
        ...(typeof record.updatedAt === "string" ? { updatedAt: record.updatedAt } : {}),
      });
    }
    if (!presets.length && skipped > 0) {
      return {
        presets: starters,
        error: `The saved preset library contained ${skipped} unreadable preset${skipped === 1 ? "" : "s"}. Starter presets are shown; save or import presets to replace the unreadable library.`,
        storageAvailable: true,
      };
    }
    return {
      presets,
      error: skipped ? `Skipped ${skipped} unreadable saved preset${skipped === 1 ? "" : "s"}; the other presets were recovered.` : null,
      storageAvailable: true,
    };
  } catch (error) {
    return {
      presets: starters,
      error: `The saved preset library could not be read (${error instanceof Error ? error.message : String(error)}). Starter presets are shown; saving a preset will replace the unreadable library.`,
      storageAvailable: true,
    };
  }
}

export function saveCapePresetLibrary(presets: NamedCapePreset[]): { ok: boolean; error?: string } {
  if (typeof window === "undefined") return { ok: false, error: "Browser storage is unavailable." };
  try {
    window.localStorage.setItem(CAPE_PRESET_STORAGE_KEY, JSON.stringify({
      format: CAPE_PRESET_LIBRARY_FORMAT,
      version: CAPE_PRESET_LIBRARY_VERSION,
      presets,
    }));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `Could not save the preset library in browser storage: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Restore only the missing starter presets without touching user-created presets. */
export function restoreMissingStarterPresets(existing: NamedCapePreset[]): NamedCapePreset[] {
  const starters = createStarterCapePresets();
  const existingIds = new Set(existing.map((preset) => preset.id));
  const existingNames = new Set(existing.map((preset) => preset.name.trim().toLowerCase()));
  const additions = starters
    .filter((preset) => !existingIds.has(preset.id) && !existingNames.has(preset.name.toLowerCase()))
    .map((preset) => ({ ...preset, name: uniquePresetName(preset.name, existing) }));
  return [...existing, ...additions];
}
