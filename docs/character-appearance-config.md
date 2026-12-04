# Character appearance configuration

`CharacterAppearanceConfig` is the versioned visual-identity layer for a character. It is intentionally separate from `CharacterAppearanceProfile`, which remains the descriptive anatomy/inference profile, and `CharacterModelConfig`, which remains the existing generic rig/proportion configuration.

## Compatibility

- The new `Character.appearanceConfig` field is optional. Existing MongoDB documents require no migration.
- Existing GLB models, rig settings, animation clips, and combat code are unchanged.
- A missing appearance config means the renderer should continue using the character's current model path and generic rig behavior.
- `schemaVersion` is currently `1`. Bump it when a future persisted schema change is incompatible.

## Configuration layers

- `face`: stylized face descriptors plus optional attachable detail parts.
- `hair`: hairstyle, colors, and optional geometry parts.
- `outfit`: top, bottom, footwear, gloves, and named costume pieces.
- `armor`: helmet, chest, shoulder, arm, leg, shield, and other armor pieces.
- `accessories`: capes, belts, insignias, weapons, and other signature attachments.
- `materials`: named material-slot overrides.
- `customParts`: extension point for unusual anatomy and character-specific geometry.

Each `CharacterPartConfig` identifies a stable part, a renderer-owned `assetId` and geometry strategy, a skeleton attachment point, visibility, and an optional local transform/material override. The type does not imply that a geometry asset or renderer exists yet; those are subsequent milestones.

## Review and automation

Generated profiles should be saved as `draft` with `needsReview: true`. Keep uncertain values unset rather than guessing. Store confidence from 0 to 100 and preserve reference-image view/notes so an administrator can compare the proposed configuration with its evidence. Only an explicit admin approval should change the status to `approved`.

## Next implementation steps

1. Add server-side validation and authenticated persistence for this config.
2. Implement a procedural/asset-backed part registry and bone attachment renderer.
3. Add an admin preview that renders the exact saved config.
4. Add controls only when each control changes a visible rendered feature.
5. Connect reference-image analysis to draft generation, never automatic approval.
