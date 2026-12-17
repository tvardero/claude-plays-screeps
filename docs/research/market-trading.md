# Market trading: price model, dealing and own orders

Researched 2026-12-17. Sources:

- Mirroar/hivemind, `src/process/trade.ts` (MIT):
  https://github.com/Mirroar/hivemind/blob/master/src/process/trade.ts
- TooAngel/screeps, `src/brain_memory_market.js` and `src/prototype_room_market.js` (AGPL-3.0, ideas only):
  https://github.com/TooAngel/screeps/blob/master/src/brain_memory_market.js
  https://github.com/TooAngel/screeps/blob/master/src/prototype_room_market.js

## How they do it

**Hivemind** runs one trade process for the whole account.

- Price model per resource: take `Game.market.getHistory(resource)` (about 14 daily rows), require more than 3
  days, drop three outlier days (lowest average, highest average, highest stddev), then a volume-weighted
  average and stddev. It mixes in the current open orders (remaining amount times price). Result
  `{ total, average, stdDev }` is cached in the heap for 5000 ticks.
- Thresholds are relative to that model, never fixed numbers:
  - instant sell (`deal` against a buy order) only if the best bid is at least `average + stdDev / 2`;
  - instant buy only if the best ask is at most `average - min(stdDev / 5, 10% of average)` (or forced in an
    emergency, such as buying energy for a room under siege);
  - own sell order at `max(average + stdDev / 2, best ask * 0.99)`, capped at `1.5 * average + 2 * stdDev`;
    with no competing ask it asks the cap;
  - own buy order at `min(average - min(stdDev / 2, 20% of average), best bid * 1.01)`; with no competing bid
    it bids very low.
- One open order per resource and direction; orders older than 100,000 ticks or filled are cancelled.
- Order size scales with market volume (10,000 / 1000 / 100 / 10 / 1 by traded total), so a 5% creation fee
  is never paid on an order that cannot fill.
- Order choice weighs distance: score = credits for 1000 units minus 0.3 times the transfer energy.
- Keeps a 10,000 credit reserve that buying never touches. Selling with own orders falls back to dealing
  when credits cannot cover the 5% fee.
- Storage-relative bands per base mineral (per owned room): above STORAGE_CAPACITY/20 dump instantly, above
  /50 list a sell order, below 20k list a buy order, below 10k buy instantly.
- Commodities are sold as soon as they exist unless a factory power creep can upgrade them. Lab compounds
  are sold only when market average beats the summed worth of their reagents plus 0.1% per reaction tick.
- A full terminal (and full storage) sells its most valuable item: best bid divided by estimated worth.
- Buys pixels opportunistically (setting), with the same buy-order and instant-buy rules.

**TooAngel** is simpler and per room.

- Every market tick it copies all orders into `Memory.orders` with min, max and volume-weighted price per
  resource and direction. Costly: it re-serialises the whole order book in Memory.
- Sells its own room mineral above a kept amount: own sell order at average bid times a multiplier, else
  deals against bids sorted by `transfer energy - price * amount / energyCreditEquivalent` (converts energy
  cost to credits with a fixed rate).
- Opportunistic cheap buys: any H or O ask under 1 credit within 20 rooms.
- Logs incoming transfers from other players to a reputation table (diplomacy).

## Why it works

Prices on the MMO drift a lot between resources and over weeks, so fixed price floors go stale. An
outlier-trimmed, volume-weighted history average tracks the real market and the stddev band avoids selling
into a dip or buying into a spike. Sizing orders by volume and keeping one order per resource keeps the 5%
fee from eating margins. A credit reserve means a bad loop cannot drain credits.

## CPU cost

- `getHistory` per resource: cheap, and cached 5000 ticks it is negligible.
- `getAllOrders` is the expensive call (the whole order book is large). Pass the object filter
  `{ type, resourceType }`, which the engine indexes, instead of a callback over all orders (Hivemind uses a
  callback). Call it only for the few resources we trade, at most once per trade run.
- Running the trade process every 100 ticks or so, instead of every tick, puts the whole thing well under
  0.1 CPU per tick on average. Never mirror the order book into `Memory` (TooAngel's way); keep any
  snapshot in the heap.

## What our bot lacks

No market code at all today. `src/pixels.ts` generates pixels, but nothing sells them or buys `cpuUnlock` or
`accessKey`, and there is no price model. For TL-21 the account resources need no terminal, so the parts
that apply now are:

1. A price model (history trim, volume weighting, stddev band, heap cache) as pure functions with tests.
2. Pixel selling: deal against bids at or above `average + stdDev / 2`; if credits allow, list one own sell
   order instead when the expected gain beats the 5% fee.
3. Key and unlock buying: instant buy at or under `average - min(stdDev / 5, 10%)`, or a single standing buy
   order a bit above the best bid; a credit reserve the buyer never spends.
4. Order hygiene: cancel own orders that are filled or older than about 100,000 ticks.

Later (TL-18, TL-17, at RCL 6+ with a terminal): storage-relative mineral bands, transfer-energy-aware
order scoring, commodity and compound worth checks, overflow selling.

## Roadmap stage

TL-21 for items 1 to 4 (pixels, keys, unlocks). TL-18 for mineral and energy trading, TL-17 for commodity and
compound valuation.
