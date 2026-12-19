Manual switches the bot reads from `Memory`. Set them in the game console (shard3).
All are optional; leaving one unset gives the default. Changes apply on the next tick.

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `Memory.logLevel` | number 0-3 | `1` (info) | Lowest console log level shown: 0 debug, 1 info, 2 warn, 3 error |
| `Memory.disabledFeatures` | string[] | `[]` | Features listed here are off in every room, whatever the RCL |
| `Memory.allies` | string[] | `[]` | Players whose creeps are friendly: towers never shoot them and heal them. An ally that attacks the controller or damages a non-decaying structure is removed automatically. `Memory.allies = ["name"]` |
| `Memory.visualizePaths` | boolean | `false` | Draws creep paths with RoomVisual. Costs CPU |
| `Memory.disablePixels` | boolean | `false` | Stops turning a full CPU bucket into a pixel (`Memory.disablePixels = true`) |
| `Memory.disablePixelSales` | boolean | `false` | Stops selling pixels to market buy orders, so they pile up (`Memory.disablePixelSales = true`) |
| `Memory.barrierLines` | number 1+ | `2` | Barrier lines per room, outer included; a change replans defense (`Memory.barrierLines = 3`) |
| `Memory.replanRooms` | string[] | unset | Rooms (owned or remote) to replan from scratch at the current planner version; each name is removed once replanned. Needed for a room on an older major version (`Memory.replanRooms = ["E6S27"]`). See [Construction](Construction#planner-versions) |
| `Memory.remoteRooms` | object | unset | Remote mining: home room -> neighbor rooms to mine, needs RCL 4 (`Memory.remoteRooms = { E6S27: ["E7S27"] }`). See [Economy](Economy#remote-mining) |
| `Memory.publicSay` | boolean | `false` | Task speech bubbles are visible to other players too |
| `Memory.sayEveryTick` | boolean | `false` | Creeps show their task bubble every tick, not only when the task changes (`Memory.sayEveryTick = true`) |
| `Memory.scoutRoom` | string | unset | Creeps of role `scout` walk there and stand near the center; arrival and damage go to the WARN log (`Memory.scoutRoom = "E7S28"`, then `Game.spawns.Spawn1.spawnCreep([MOVE], "scout1", { memory: { role: "scout", homeRoom: "E6S27" } })`) |
| `Memory.raid` | `{ room, home, size?, rally?, notBefore?, ignoreSafeMode? }` | unset | `home` spawns `size` (default 2) melee raiders once its own and remote needs are met; they gather in `rally` (default `home`), launch together at or after `notBefore` (they spawn from 400 ticks before it), kill creeps and smash every structure not under a rampart in `room`. They pull back to `rally` for 300 ticks while towers there have energy or the owner can still safe mode (unless `ignoreSafeMode`; a safe mode that is on always sends them back), and a raider under 40% hits goes home to be recycled. The bot sets `launched`, `holdUntil` and `done`; no more raiders spawn after launch. `delete Memory.raid` calls them home. Example: `Memory.raid = { room: "E7S28", home: "E6S27", rally: "E7S27", size: 2 }` |
| `Memory.creeps[name].currentTask` = `{ type: "recycle_self", since: Game.time }` | task | unset | That creep walks to the nearest spawn and is recycled |

## Log level

```js
Memory.logLevel = 0      // debug
delete Memory.logLevel   // back to info
```

## Disabled features

Feature names come from `src/core/features.ts`. A disabled feature stops placing new
construction sites (and, for `staticMining` and `links`, stops the behavior). Structures
that already exist stay and are still used.

| Name | Stage | Min RCL | What turns off |
| --- | --- | --- | --- |
| `extensions` | 1 | 2 | Extension sites around the spawn |
| `sourceContainers` | 1 | 2 | Container next to each source |
| `controllerContainer` | 1 | 2 | Container in the controller's upgrade area (range 3) |
| `towers` | 1 | 3 | Tower sites next to the spawn |
| `roads` | 1 | 2 | Roads from the spawn to sources and controller, after extensions and containers |
| `staticMining` | 2 | 2 | Static miners and haulers; workers harvest instead |
| `storage` | 2 | 4 | Storage site next to the spawn |
| `links` | 2 | 5 | Link sites and link transfers |
| `remoteRoads` | 5 | 4 | Road sites to remote containers (haulers still build and repair existing ones) |
| `remoteMining` | 5 | 4 | Remote miners, haulers and reservers (no new spawns; living ones keep working) |

```js
Memory.disabledFeatures = ["roads"]           // turn roads off
Memory.disabledFeatures.push("links")         // add one more
delete Memory.disabledFeatures                // everything back on
```

## Path visuals

```js
Memory.visualizePaths = true
delete Memory.visualizePaths
```

## Public speech bubbles

```js
Memory.publicSay = true
delete Memory.publicSay
```

## Recycle one creep

The spawn logic also gives this task on its own to retire outdated creeps. Without a `target`, the closest
own spawn is used.

```js
Memory.creeps["h1abc"].currentTask = { type: "recycle_self", since: Game.time }
```

## Do not edit

`Memory.version`, `Memory.rooms[room].rcl`, `Memory.rooms[room].nukes` and creep `role`, `homeRoom` and
`currentTask`/`nextTask` (other than the recycle task above) are bot state, not toggles. Changing them by hand triggers migrations, wrong level-up logs or confused
creeps. To send a creep back to its free pool, `delete Memory.creeps[name].currentTask` (and `nextTask`) is safe.
