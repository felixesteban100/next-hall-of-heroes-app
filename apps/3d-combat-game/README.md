# Heroes — 3D Combat

Standalone browser-based 3D tactical combat prototype. This app lives in its own folder so the existing Next.js Hall of Heroes application remains unchanged.

## Stack

- React + TypeScript + Vite
- Babylon.js for the 3D battlefield
- Responsive React/CSS HUD
- Planned: extracted Hall of Heroes combat rules, shared humanoid skeletons, GLB character assets, cinematic action presentation

## Run locally

```bash
cd apps/3d-combat-game
npm install
npm run dev
```

## Current prototype

The first milestone provides an isometric-style hex battlefield, six selectable placeholder fighters, team/round HUD, a command dock, and a combat event feed. The controls are presentation placeholders; they are not connected to the authoritative combat engine yet.

## Architecture principles

1. Combat rules remain authoritative and independent of rendering.
2. Babylon.js renders the arena, models, camera, animation and effects.
3. React renders the HUD and input controls.
4. Combat events are translated into presentation sequences; animations never calculate game outcomes.
5. Character art is loaded from modular GLB assets sharing compatible skeleton conventions.
