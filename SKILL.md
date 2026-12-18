---
name: chijian-room-planner
description: Control the 「尺间」(chijian.judeyang.com) indoor floor-plan and furniture layout canvas via the `chijian` CLI. Use whenever the user asks an AI Agent to draw a room, place walls/doors/windows/furniture, verify clearances and door swings, or update a live room remotely.
---

# 尺间 (Chijian) Agent CLI Skill

`chijian` connects AI Agents directly to the user's live browser canvas at `https://chijian.judeyang.com/` (or a local `.chijian.json` file), executing geometric mutations atomically and running exact clearance & collision inspections.

## 1. Connect or Create a Room

You can run commands either directly with `chijian` (if globally installed) or zero-install via `npx -y chijian-cli` on any machine with Node.js >= 18.

- **Join a room opened by the user** (from the「连接 CLI」button in the top bar):
  ```bash
  npx -y chijian-cli connect "https://chijian.judeyang.com/?room=<id>&token=<token>"
  ```
- **Or create a fresh room** and send the printed `browserUrl` to the user so they can watch live:
  ```bash
  npx -y chijian-cli room create --empty
  ```
- **Inspect current connection & layout**:
  ```bash
  chijian status
  chijian inspect --json
  ```

## 2. Coordinate System & Units

- Internal coordinates are in **millimeters (mm)** with **`+X` right** and **`+Y` down**.
- All CLI length arguments support `mm` (default), `cm`, and `m` suffixes (e.g. `3800`, `380cm`, `3.8m`).
- Every furniture item has center `(x, y)`, `width` (along local X), `depth` (along local Y), and clockwise `rotation` degrees (`0`, `90`, `180`, `270`, or arbitrary angle for tilted rooms).

## 3. Core Drawing Workflow

1. **Create rooms / walls**:
   - Rectangular room: `chijian rect 380cm 340cm --replace` (top-left defaults to `(0, 0)`).
   - Custom / oblique walls: `chijian wall add 0 0 380cm 0` / `chijian wall update <id> --angle 15 --length 320cm` / `chijian wall move <id> 0 20cm`.
2. **Place doors & windows** (using wall IDs from `chijian inspect`):
   ```bash
   chijian opening add <wallId> swing-door --offset 30cm --width 85cm --swing 1
   chijian opening add <wallId> window --offset 120cm --width 160cm
   ```
3. **List & place furniture**:
   ```bash
   chijian furniture presets
   chijian furniture add --preset bed-180 --x 190cm --y 105cm
   chijian furniture add --name "定制书桌" --width 160cm --depth 70cm --tuck-under --x 90cm --y 290cm
   ```
4. **Atomic multi-step edits (`batch`)**:
   Prefer `chijian batch` when creating or rearranging an entire room so the browser receives one clean update:
   ```bash
   chijian batch '[
     {"type":"create-rect-room","widthMm":3800,"depthMm":3400,"replaceWalls":true,"clearFurniture":true},
     {"type":"add-furniture","presetId":"bed-180","x":1900,"y":1050},
     {"type":"add-furniture","presetId":"nightstand","x":750,"y":250},
     {"type":"add-furniture","presetId":"wardrobe","x":300,"y":2200,"rotation":90}
   ]'
   ```
5. **Verify layout with `chijian check`**:
   Always inspect geometry before reporting back to the user:
   ```bash
   chijian check --min-passage 60cm --strict
   ```
   - Catches furniture overlaps, blocking swing-door arcs, wall crossings, out-of-bounds items, tight gaps (`< 10 cm`), and narrow passages (`< min-passage`).
   - Adjust coordinates/rotations until `passed: true` (or note intentional trade-offs clearly).
