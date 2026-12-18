/**
 * Market (TL-21): sells pixels by dealing against buy orders, which needs no terminal and no credits.
 * Runs every `INTERVAL` ticks. A bid is taken only at or above `average + stdDev / 2` of an outlier-trimmed,
 * volume-weighted price history (Hivemind's model, docs/research/market-trading.md), cached in the heap.
 * Off with `Memory.disablePixelSales = true`.
 */
import { log } from "./core/log";

export interface PriceModel {
  average: number;
  stdDev: number;
  days: number;
}

export interface Bid {
  id: string;
  price: number;
  remainingAmount: number;
}

const INTERVAL = 100;
const OFFSET = 37;
const MODEL_TTL = 5000;
/** Days of history needed before trusting the model. */
const MIN_DAYS = 4;

/**
 * Outlier-trimmed, volume-weighted price model from `Game.market.getHistory` rows. Drops the lowest-average,
 * highest-average and highest-stddev days, then weights by volume. Null with fewer than `MIN_DAYS` days. Pure.
 */
export function priceModel(history: readonly PriceHistory[]): PriceModel | null {
  const rows = history.filter((h) => h.volume > 0 && h.avgPrice > 0);
  if (rows.length < MIN_DAYS) return null;
  const drop = new Set<PriceHistory>();
  const by = (f: (a: PriceHistory, b: PriceHistory) => number) => [...rows].filter((r) => !drop.has(r)).sort(f)[0];
  drop.add(by((a, b) => a.avgPrice - b.avgPrice));
  drop.add(by((a, b) => b.avgPrice - a.avgPrice));
  drop.add(by((a, b) => b.stddevPrice - a.stddevPrice));
  const kept = rows.filter((r) => !drop.has(r));
  const volume = kept.reduce((s, r) => s + r.volume, 0);
  if (volume <= 0) return null;
  const average = kept.reduce((s, r) => s + r.avgPrice * r.volume, 0) / volume;
  const stdDev = kept.reduce((s, r) => s + r.stddevPrice * r.volume, 0) / volume;
  return { average, stdDev, days: rows.length };
}

/** Lowest price a sale is worth taking. Pure. */
export function minSellPrice(model: PriceModel): number {
  return model.average + model.stdDev / 2;
}

/** The best bid at or above the floor and how many units to sell to it, or null. Pure. */
export function pickSale(
  bids: readonly Bid[],
  model: PriceModel,
  available: number,
): { id: string; price: number; amount: number } | null {
  if (available <= 0) return null;
  const floor = minSellPrice(model);
  let best: Bid | null = null;
  for (const b of bids) {
    if (b.price < floor || b.remainingAmount <= 0) continue;
    if (!best || b.price > best.price) best = b;
  }
  if (!best) return null;
  return { id: best.id, price: best.price, amount: Math.min(available, best.remainingAmount) };
}

/** Heap cache of price models per resource (rebuilt lazily after a global reset). */
const models: Record<string, { tick: number; model: PriceModel | null }> = {};

function modelFor(resource: MarketResourceConstant): PriceModel | null {
  const cached = models[resource];
  if (cached && Game.time - cached.tick < MODEL_TTL) return cached.model;
  const model = priceModel(Game.market.getHistory(resource));
  models[resource] = { tick: Game.time, model };
  return model;
}

function sellPixels(): void {
  const owned = Game.resources?.[PIXEL] ?? 0;
  if (owned <= 0) return;
  const model = modelFor(PIXEL);
  if (!model) {
    log.debug("market", "pixels: not enough price history");
    return;
  }
  const orders = Game.market.getAllOrders({ type: ORDER_BUY, resourceType: PIXEL });
  const sale = pickSale(orders, model, owned);
  if (!sale) {
    const top = orders.reduce((m, o) => Math.max(m, o.price), 0);
    log.debug("market", `pixels: best bid ${top} under floor ${minSellPrice(model).toFixed(0)}`);
    return;
  }
  const res = Game.market.deal(sale.id, sale.amount);
  if (res === OK) {
    log.info(
      "market",
      `sold ${sale.amount} pixels at ${sale.price} (avg ${model.average.toFixed(0)}, sd ${model.stdDev.toFixed(0)})`,
    );
  } else {
    log.warn("market", `pixel deal ${sale.id} x${sale.amount} at ${sale.price} failed: ${res}`);
  }
}

export function runMarket(): void {
  if (Game.time % INTERVAL !== OFFSET) return;
  if (!Memory.disablePixelSales) sellPixels();
}
