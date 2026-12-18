import { describe, expect, it } from "vitest";
import { minSellPrice, pickSale, planPixelOrder, priceModel, sellOrderPrice } from "../src/market";

const day = (avgPrice: number, volume: number, stddevPrice = 100): PriceHistory => ({
  resourceType: "pixel" as MarketResourceConstant,
  date: "",
  transactions: 1,
  volume,
  avgPrice,
  stddevPrice,
});

describe("priceModel", () => {
  it("needs 4 days", () => {
    expect(priceModel([day(1, 1), day(1, 1), day(1, 1)])).toBeNull();
  });
  it("drops the low, high and noisiest days and weights by volume", () => {
    const m = priceModel([day(100, 10), day(5000, 10), day(1000, 10), day(2000, 30), day(1500, 10, 9999)]);
    expect(m).not.toBeNull();
    expect(m!.average).toBeCloseTo((1000 * 10 + 2000 * 30) / 40);
    expect(m!.stdDev).toBeCloseTo(100);
  });
});

describe("pickSale", () => {
  const model = { average: 1000, stdDev: 200, days: 14 };
  it("floor is average plus half stddev", () => {
    expect(minSellPrice(model)).toBe(1100);
  });
  it("takes the best bid above the floor, capped by stock and order size", () => {
    const bids = [
      { id: "a", price: 1050, remainingAmount: 100 },
      { id: "b", price: 1200, remainingAmount: 3 },
      { id: "c", price: 1150, remainingAmount: 100 },
    ];
    expect(pickSale(bids, model, 15)).toEqual({ id: "b", price: 1200, amount: 3 });
  });
  it("none under the floor or with nothing to sell", () => {
    expect(pickSale([{ id: "a", price: 1050, remainingAmount: 9 }], model, 5)).toBeNull();
    expect(pickSale([{ id: "b", price: 1200, remainingAmount: 9 }], model, 0)).toBeNull();
  });
});

describe("pixel sell order", () => {
  const model = { average: 1000, stdDev: 200, days: 14 };
  it("prices 1% under the best ask, between the floor and average + 2 stddev", () => {
    expect(sellOrderPrice(model, 1200)).toBe(1188);
    expect(sellOrderPrice(model, 900)).toBe(1100);
    expect(sellOrderPrice(model, 99999)).toBe(1400);
    expect(sellOrderPrice(model, null)).toBe(1400);
  });
  it("creates an order for all owned pixels when the fee fits", () => {
    expect(planPixelOrder(null, 10, model, 1200, 1e6)).toEqual({ kind: "create", price: 1188, amount: 10 });
    expect(planPixelOrder(null, 10, model, 1200, 100)).toBeNull();
    expect(planPixelOrder(null, 0, model, 1200, 1e6)).toBeNull();
  });
  it("reprices only on a move above 2%, then extends for new pixels", () => {
    const own = { id: "o", price: 1188, remainingAmount: 5 };
    expect(planPixelOrder(own, 5, model, 1200, 1e6)).toBeNull();
    expect(planPixelOrder(own, 8, model, 1200, 1e6)).toEqual({ kind: "extend", id: "o", amount: 3 });
    expect(planPixelOrder(own, 5, model, 1150, 1e6)).toEqual({ kind: "reprice", id: "o", price: 1139 });
  });
});
