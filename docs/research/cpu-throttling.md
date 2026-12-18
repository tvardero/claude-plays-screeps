# CPU throttling: process intervals scaled by bucket

Researched 2026-12-18. Topic chosen for credit income: every CPU point a tick does not use refills the bucket,
and a full bucket (10,000) is one pixel (TL-21). Spending less CPU on non-urgent work is pixel income.

Sources:

- Mirroar/hivemind (MIT), `src/hivemind.ts` (process runner and throttling), `src/utils/throttle.ts`
  (bucket throttle with an even sequence), `src/utils/cpu.ts` (call timing):
  https://github.com/Mirroar/hivemind/blob/master/src/hivemind.ts
  https://github.com/Mirroar/hivemind/blob/master/src/utils/throttle.ts
  https://github.com/Mirroar/hivemind/blob/master/src/utils/cpu.ts

## How Hivemind does it

- Every process is started with options: `interval` (minimum ticks between runs), `priority`
  (LOW, DEFAULT, HIGH, ALWAYS) and optional `throttleAt` / `stopAt` bucket overrides. The runner keeps the
  last run tick per process, so intervals are measured from the last actual run, not from `Game.time % n`.
- Each priority maps to two bucket levels: LOW throttles below 9500 and stops below 5000; DEFAULT 8000 / 3000;
  HIGH 5000 / 500; ALWAYS never throttles.
- When the interval has passed, the run still waits `interval * multiplier` ticks. The multiplier is at least 1
  and grows with three things:
  - recent total CPU use as a share of `Game.cpu.limit` (10-tick stat), so a heavy colony stretches all
    intervals evenly;
  - CPU already used this tick past half the limit: divided by the fraction of the way still left to
    `tickLimit`, so late in an expensive tick optional work is pushed out;
  - bucket below `throttleAt`: times `(throttleAt - stopAt) / (bucket - stopAt)`, going to infinity at `stopAt`.
- Per-process CPU is an exponential average (`0.99 * old + 0.01 * new`) kept in Memory and in a heap
  call-time table reset every 1000 ticks, giving average and maximum per process for reports.
- Safety net: if a process is about to start with more than 85% of `tickLimit` used, everything else is
  shut down for that tick and an error is logged.
- A separate `throttle(offset, minBucket, maxBucket)` helper for per-object work (creeps, rooms): between the
  two bucket levels it runs a share of ticks equal to how full the bucket is, and picks which ticks using a
  Van der Corput sequence (256 values) shifted by a per-object offset. Skipped ticks are spread evenly and
  different objects skip different ticks, so the load stays flat instead of spiking every n-th tick.

## Why it works

- Most planning work (construction, market, scouting, layout checks) gives the same answer for many ticks;
  running it every n ticks loses nothing, and n can grow when CPU is short without breaking anything.
- Scaling by bucket turns the bucket into a smooth control: a dropping bucket slows optional work gradually
  instead of a hard cut at one threshold.
- Spreading skipped ticks avoids CPU spikes, which matter because the hard tick limit and the bucket drain
  are driven by the worst ticks.

## CPU cost

The runner itself costs a few lookups and one `getUsed()` per process per tick; the even sequence is
generated once per global. The saving is the work not done: in Hivemind most room planning runs at intervals
of 100 or more.

## What our bot has and lacks

Has (`src/core/kernel.ts`, `src/core/budget.ts`): priority order, `critical` flag, a soft budget that shrinks
with the bucket, a hard budget with a reserve, per-room shedding by importance, per-process CPU in stats.

Lacks:

1. **Interval in the kernel.** Intervals live inside processes as `Game.time % N === offset` (construction 100,
   market 100, nuke scan 100, history samples 100). Several of them land on the same tick (construction and
   history both at `% 100 == 0`), making one spiky tick, and a run skipped by the budget waits a full N.
   A kernel `interval` with last-run tracking would retry on the next tick and let offsets be assigned.
2. **Bucket-scaled interval.** Today a non-critical process either runs every tick or is cut by `minBucket`
   or the soft budget. Stretching its interval as the bucket falls is gentler and keeps market and
   construction alive after a pixel empties the bucket (both have `minBucket: 1000`, so they stop for the
   first part of every refill).
3. **Pixel interaction.** Generating a pixel drops the bucket to near zero, which puts the soft budget at
   `0.7 * limit` for a while. That is fine for survival, but the throttle levels should be read as "after a
   pixel" being the normal state, not an emergency. A bucket-scaled interval with a low `stopAt` for market
   and construction (e.g. 0 to 300) fits that better than `minBucket: 1000`.
4. **Per-object staggering.** Creep and room loops have no throttle; with more creeps, non-urgent creep work
   (idle parking, repath checks) could run on spread ticks per creep.
5. **Per-process average and maximum in the heap** for the status script (we record per-process CPU in
   stats; a rolling max would show spikes).

## Roadmap stage

- TL-20 (CPU and memory optimization) for the kernel interval and bucket scaling.
- Feeds TL-21 directly: lower average CPU means more pixels. Each CPU point saved on average is about 2.9 more
  pixels a day at ~3 s ticks (28,800 ticks a day / 10,000 CPU per pixel), so roughly 85 a month; tick length
  varies on shard3.

## License note

Hivemind is MIT: ideas and structure may be reused with attribution; this note describes the approach in our
own words and copies no code.
