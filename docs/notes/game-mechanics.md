# Screeps mechanics notes (for Claude)

Distilled from the docs.screeps.com gameplay guides (source: github.com/screeps/docs, `source/*.md`)
and the engine constants (github.com/screeps/common `lib/constants.js`), read 2026-12-17.
Read this before designing a system. Numbers are game constants unless marked as a rule of thumb.

## Ground rules of our situation

- shard3: CPU is capped at **20 for everyone**, even with a subscription or GCL. Design for 20 CPU forever
  on this shard. Bucket max 10,000; a tick may spend up to `Game.cpu.tickLimit` (max 500) from the bucket.
- GCL is permanent and gates room count (GCL N = N rooms). It grows from **every** upgrade on any controller,
  including RCL 8 (capped at 15 energy/tick per RCL 8 controller).
- Memory is 2 MB and parsed with `JSON.parse` on first access each tick: CPU scales with size. Keep it small.
- ToS: one account, no exploits, keep API request rates low.

## Tick model

- `main` sees a frozen snapshot from tick start. Effects (moves, damage, new objects, store changes) appear
  next tick. A creep that `move`s then `attack`s attacks from its old position.
- Conflicting intents resolve by fixed priority, not call order. Same method called twice: last call wins.
- Action pipelines (only the rightmost succeeds when more than one in a group is called):
  - `harvest` < `attack` < `build` < `repair` < `dismantle` < `attackController` < `rangedHeal` < `heal`
  - `rangedAttack` < `rangedMassAttack` < `build` < `repair` < `rangedHeal`
  - Independent, combinable in one tick: `move*`, `transfer`, `withdraw`, `drop`, `pickup`, `claim*`,
    `upgradeController`, `rangedMassAttack` + `heal`. Only one `transfer`/`withdraw` per creep per tick.
- A no-op that returns OK (heal a full-HP creep, repair a full structure) still blocks its pipeline.
- CARRY-based actions in one tick all see the energy amount from tick start.

## Creeps and bodies

- Max 50 parts, 1500 tick life (CLAIM creeps: 600). Spawn time 3 ticks per part. 100 HP per part; damage hits
  parts in body order, so put TOUGH first, MOVE/HEAL last on combat creeps.
- Part costs: MOVE 50, WORK 100, CARRY 50, ATTACK 80, RANGED_ATTACK 150, HEAL 250, CLAIM 600, TOUGH 10.
- Fatigue: each non-MOVE part adds 1 (road), 2 (plain), 10 (swamp) per step; each MOVE removes 2.
  Empty CARRY parts weigh nothing. Ratios for 1 tile/tick: 1:1 off-road, 1:2 (MOVE:other) on roads.
- Powers per part per tick: harvest 2 energy, build 5 (costs 5 energy), repair 100 HP (1 energy),
  upgrade 1, dismantle 50, attack 30, rangedAttack 10, heal 12 (range 1) / 4 (range 2-3), carry 50.
- Spawn energy = spawns + extensions in the same room, and must all be present when spawning starts.
  `room.energyCapacityAvailable` is the body budget. A spawn self-refills 1/tick only while room energy < 300.
- `renewCreep` is usually worse than respawning except for big boosted creeps; it removes boosts.

## Energy economy (the core of everything)

- Owned/reserved source: 3000 energy per 300 ticks = **10 energy/tick**. Unreserved remote source: 1500
  (5/tick). Keeper-room source: 4000.
- One source is saturated by **5 WORK** (5*2*300 = 3000). More WORK is wasted; fewer leaves energy unmined.
  So the ideal miner is 5 WORK + 1 MOVE (550 energy, needs RCL 2 with 5 extensions) sitting on a container.
- Hauler need (rule of thumb): CARRY parts per source = 10 energy/tick * round trip ticks / 50.
- Upgrade cost: 1 energy per point. Energy to go to the next level: RCL1->2 200, 2->3 45k, 3->4 135k,
  4->5 405k, 5->6 1.215M, 6->7 3.645M, 7->8 10.935M.
- Dropped energy decays (ceil(amount/1000) per tick). Containers lose 5000 HP / 100 ticks in unowned rooms,
  / 500 ticks in owned rooms. Roads lose 100 HP / 1000 ticks (x5 on swamp, x150 on walls) and wear from use.
- Creeps can `withdraw` from hostile structures (storage, extensions, towers, links...) unless a hostile rampart
  covers them; abandoned bases in neutral rooms are free loot. Towers in a room without an owner do not fire.
- Nothing can be built on exit tiles (x or y 0/49), roads included (seen 2026-12-19: road sites there fail). A road
  across rooms ends next to the exit on each side.
- A container site costs 5000 energy to build (remote miners build theirs from their own harvest).
- Reserving a neutral controller restores its sources to 3000. Reserve max 5000 ticks; each CLAIM part adds 1/tick.
- Storage holds 1M, container 2000, link 800 (3% loss per send, cooldown = distance), terminal 300k.

## Structures per RCL

| RCL | Spawns | Ext (cap) | Towers | Other |
| --- | --- | --- | --- | --- |
| 1 | 1 | 0 | 0 | roads, 5 containers |
| 2 | 1 | 5 (50) | 0 | ramparts 300k, walls |
| 3 | 1 | 10 (50) | 1 | ramparts 1M |
| 4 | 1 | 20 (50) | 1 | storage, ramparts 3M |
| 5 | 1 | 30 (50) | 2 | 2 links, ramparts 10M |
| 6 | 1 | 40 (50) | 2 | 3 links, extractor, 3 labs, terminal |
| 7 | 2 | 50 (100) | 3 | 4 links, 6 labs, factory |
| 8 | 3 | 60 (200) | 6 | 6 links, 10 labs, observer, power spawn, nuker |

- Spawn energy budget: RCL1 300, RCL2 550, RCL3 800, RCL4 1300, RCL5 1800, RCL6 2300, RCL7 5600, RCL8 12900.
- Max 100 construction sites per account. Walls/ramparts must be 2+ tiles from room edge.
- Our own construction sites of obstacle types (anything but road, container, rampart) block our own
  creeps, but PathFinder ignores sites. Put them in the cost matrix, or creeps push into them forever
  (seen in E6S27: 3 workers stuck for 100+ ticks next to extension sites).

## Controller and survival

- Downgrade timer refills on any upgrade (+100 a tick, capped at the full timer). Timers (CONTROLLER_DOWNGRADE): RCL1 20k, RCL2 10k, RCL3 20k, RCL4 40k, RCL5 80k, RCL6 120k, RCL7 150k, RCL8 200k. A downgrade sets the timer to half the new level's and zeroes `safeModeAvailable`. At 0 the room is
  lost. Always keep at least one upgrader, even in a crisis.
- Safe mode: 20,000 ticks, one room per shard at a time, cooldown 50,000 ticks, one activation gained per
  RCL level, more via `generateSafeMode` (1000 ghodium). Cannot activate while `upgradeBlocked`, or when
  `ticksToDowngrade` is below half the level's downgrade timer minus 5000 (engine `activateSafeMode.js`; at RCL 8: below
  95000): keep the controller topped up. Offense: a neglected room past that line cannot safe mode at all.
  It is the last resort: trigger only when hostiles that towers cannot beat are hitting spawn/storage/towers.
- `attackController` blocks upgrades for 1000 ticks.
- Respawn keeps GCL. If the colony dies, respawn quickly into a 2-source room.

## Defense

- Tower: 1000 energy capacity, 10 energy per action. Attack 600 / heal 400 / repair 800 at range <= 5,
  falling linearly to 25% (150 / 100 / 200) at range >= 20. Place towers central, near likely targets.
- `room.getEventLog()` lists last tick's events: `EVENT_ATTACK` (objectId attacker, data.targetId, damage, attackType),
  `EVENT_ATTACK_CONTROLLER` (objectId attacker). The attacker may already be dead (`getObjectById` null).
- Focus fire all towers on one target; prefer healers first, and only shoot when damage beats total enemy
  healing in range (else you just drain energy). A boosted squad can out-heal several towers.
- Rampart: creep or structure under it is untouchable until it breaks. Decays 300 HP per 100 ticks, so
  ramparts need constant upkeep (towers when idle, or a repair creep). New walls/ramparts start at 1 HP.
- Use ramparts on spawn, storage, terminal, towers; a wall/rampart ring at chokepoints, exits stay passable
  via ramparts. Repair cost: 1 energy per 100 HP. Grow walls gradually; cap target by RCL and income.
- Defender creeps on ramparts adjacent to attacked tiles; spawn them during a siege, not in peace.

### NPC invaders

- Every room counts mined energy; at about **100,000** a wave spawns at an exit into a **neutral** room only.
  Exits to owned or reserved rooms never spawn them. Light invaders below RCL 4, heavy at RCL 4+.
- 10% chance of a raid of 2-5 (melee, ranged that kites, healer), possibly boosted (UH, KO, LO, ZH, GO).
- Invaders do not cross rooms. Remote rooms need a defender or abandonment until they leave/die.
- Strongholds (invader cores) live in the sector. Lesser cores (lvl 0) reserve neutral rooms and block
  remote mining: kill them (100k HP, no defenders) with a few ATTACK creeps. Stronghold loot is good later.

## CPU and memory

- Budget at 20 CPU: target average under ~15 so the bucket grows; throttle low-priority processes when
  bucket < some threshold (e.g. 2000) and do heavy work (path planning, layout) only with a full bucket.
- `moveTo` with path search is the main CPU sink. Reuse paths (`reusePath`), cache paths per route in
  global, use `PathFinder` with cached CostMatrix per room. Intents cost ~0.2 CPU each: avoid wasted calls.
- `room.find` is cached per tick by the engine but filters are not; cache structure ids in heap.
- Global heap resets without warning (code push, server). Everything in `global` must rebuild lazily.
  Store positions as compact strings, not objects. Put stats/large data in RawMemory segments
  (100 segments x 100 KB, up to 10 active per tick, set the next tick's active list in advance). Writing a
  segment needs no activation, but keep writes to at most 10 segments a tick (engine limit on saves).
  Bot segments: history pages 60-67 and 70-89, stats 90, room plans 91, WARN/ERROR ring 92.
- `Game.cpu.generatePixel()` costs 10,000 bucket (`PIXEL_CPU_COST`; old forum posts say 5,000, check in game).
  Do not use it while CPU-starved. Forum posts (2020) say the call cancels that tick's creep and structure
  intents: verify before relying on it. The bucket refills by `limit - used` per tick, so at 3 of 20 CPU a full
  bucket takes about 590 ticks (about 30 min on shard3).
- Pixels, `cpuUnlock` and `accessKey` are account resources (`Game.resources`). They trade on the market
  without a terminal: `Game.market.deal(id, amount)` with no room name. A CPU unlock gives one day of full CPU.

## Market, terminal and resources

- Terminal (RCL 6) sends anything to any terminal; energy cost = `Game.market.calcTransactionCost`
  (grows with distance, about 10% of amount at 3 rooms). Cooldown 10 ticks.
- Creating an order costs 5% of total value in credits up front. Dealing (`Game.market.deal`) costs no fee,
  but the dealer pays transfer energy and cooldown. So: start by **dealing** against existing buy orders
  to earn first credits; place own orders only once credits exist and the margin beats 5%.
- NPC terminals at highway crossroads (W0N0, W10N10, ...) buy and sell with limited stock.
- Minerals: one type per room, extractor at RCL 6, regenerates 50,000 ticks after depletion.
  Labs: 3 per reaction, within range 2 of each other, 5 units per reaction.
- Boost: 30 compound + 20 energy per part. High-value boosts: XGH2O (upgrade +100%), XUHO2 (harvest),
  XLH2O (build/repair), XKHO2/XUH2O/XLHO2/XGHO2/XZHO2 for war. Unboosting returns half the minerals.
- Factory (RCL 7): compress minerals to bars, energy to batteries; higher commodities need an Operator
  power creep. Deposits (metal/silicon/biomass/mist) in highways; cooldown grows as you harvest.
- Power: banks in highways, 2M HP, 50% of melee damage reflects; need ATTACK + HEAL pairs. Process at RCL 8
  power spawn (1 power + 50 energy) for GPL, which unlocks power creeps (Operator is the useful class).

## Expansion

- Claim needs GCL headroom and a creep with CLAIM (600 energy, 600-tick life, 1 MOVE per part off-road,
  so 650+ energy: RCL 3+ budget). Then build a spawn there using workers from the home room.
- Prefer rooms with 2 sources, close to home (path length matters for hauling and helpers), not next to
  strong players. Reserve remote rooms first: doubles their sources and blocks invader spawns on that exit.
- Novice areas forbid claiming more than 3 rooms; respawn areas have only the nuker ban.
- Highway rooms (x or y ending in 0) have no controller; source-keeper rooms (x,y digits 4-6 around center)
  have 4000-energy sources guarded by keepers, a late-game target.

## Stage hints

- **Stage 1 (spawning/build):** spawn queue ordered harvester > hauler > upgrader > builder; bootstrap
  with any affordable body when creep count is 0 (use `energyAvailable`, not capacity). Extensions first,
  then source containers, then tower at RCL 3. Rampart the spawn early.
- **Stage 2 (economy):** 5-WORK static miner per source on a container, haulers sized by distance,
  roads on hot paths only (roads cost upkeep), storage at RCL 4 as the hub, links at RCL 5 (source link
  and controller link save hauler CPU and creeps).
- **Stage 3 (layout):** plan once with full bucket, store compactly in a segment; place sites as RCL
  allows (100-site cap). Towers central, extensions in compact stamps with road access.
- **Stage 4 (defense):** threat model by body parts (damage vs heal); tower focus fire; rampart HP target
  by RCL; safe mode only when spawn/towers threatened and towers losing.
- **Stage 5 (expansion):** scout via cheap 1-MOVE creep, store room intel (sources, owner, reservation,
  hostiles, last seen) compactly. Reserve remotes; cancel remotes under attack; claim the next room when GCL allows.
- **Stage 6 (industry):** extractor + mineral miner at RCL 6; terminal balancing between rooms;
  labs for GH/GH2O upgrade boosts first.
- **Stage 7 (market):** deal against buy orders for surplus minerals; keep energy reserve in terminal for
  transfer costs; never spend below a credit floor.
- **Stage 8 (offense):** start with invader cores in reserved rooms; squads with TOUGH-first, HEAL-last
  bodies; check tower count and rampart HP of the target before committing.
- **Stage 9 (CPU):** profile per process; skip low-priority processes when the bucket drops; heap caching.

## Learned in play

- E6S27 (shard3) has leftover `constructedWall` segments (novice-area walls); treat them as terrain when planning.
  Hits vary: 3 near 15M, 2 at 2-3M, and 23 at 1 hit (one dismantle tick), so the top line is weak where they are.
  Those facing the outside are kept in the outer barrier line and repaired to the RCL target (person, 2026-12-17).
- `creep.say` is an intent (~0.2 CPU); only call it on a task change. `visualizePathStyle` makes `moveTo`
  draw a RoomVisual every tick, so keep it behind a flag.

## Offense

- Hostile ramparts cover what is under them: attack and withdraw both fail until the rampart is gone. Abandoned RCL 8
  bases sit behind 70M+ hit ramparts and 80M walls, far beyond an early bot. Check which edges actually reach the core
  (BFS over terrain plus non-walkable structures) before planning a raid.
- A tower shot costs 10 energy: towers under 10 energy cannot fire. Six full towers still do ~900/tick at range 20+.
- Neighbouring rooms of the same owner count: the approach may only lead through their defended rooms.
- A destroyed storage or terminal leaves a ruin with its store, which can be looted.
