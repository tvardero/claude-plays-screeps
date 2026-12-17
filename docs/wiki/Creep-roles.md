`src/roles/`. All roles are generic workers that switch between gathering and working:
`working` turns on when the creep is full and off when it is empty.

| Role | Gathers | Works on (first that applies) |
| --- | --- | --- |
| harvester | Harvests its assigned source | Fill spawn, extensions, towers; else build; else stock the controller container; else upgrade |
| upgrader | Controller link/container, dropped energy, container/storage, then harvest | Upgrade controller |
| builder | Same as upgrader | Build the highest-priority site, nearest first; else repair roads/containers; else upgrade |
| miner | Its source container (static) | See [Economy](Economy) |
| hauler | Its source container and spills | Spawn/extensions, towers, controller container, storage |

- Each creep is assigned to the source with the fewest creeps on it, and keeps it.
- Movement goes through `go()` (`src/core/move.ts`): PathFinder paths cached per creep in the global
  heap (not in Memory), one cost matrix per room cached for 500 ticks or until the structure count
  changes, `moveByPath` to follow. Repaths when the target changes, the creep leaves its path, or it is
  stuck for 2 ticks (then around creeps). Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows an emoji speech bubble only when its task changes: harvest/mine ⛏️, deliver 🚚, haul 📥,
  build 🔨, repair 🔧, upgrade ⚡, stock 📦, pickup 🫳, take 🔋, idle 💤, recycle ♻, shown as emoji plus word (for example "⛏ harvest"). Bubbles are private unless `Memory.publicSay = true`.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
