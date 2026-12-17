`src/roles/`. All roles are generic workers that switch between gathering and working:
`working` turns on when the creep is full and off when it is empty.

| Role | Gathers | Works on (first that applies) |
| --- | --- | --- |
| harvester | Harvests its assigned source | Fill spawn, extensions, towers; else build; else stock the controller container; else upgrade |
| upgrader | Dropped energy, then container/storage, then harvest | Upgrade controller |
| builder | Same as upgrader | Build the highest-priority site, nearest first; else upgrade |

- Each creep is assigned to the source with the fewest creeps on it, and keeps it.
- Movement uses `moveTo` with `reusePath: 10`. Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows a speech bubble (`harvest`, `deliver`, `build`, `upgrade`, `stock`, `pickup`, `withdraw`)
  only when its task changes. Bubbles are private unless `Memory.publicSay = true`.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
