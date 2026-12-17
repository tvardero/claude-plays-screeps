/**
 * Pixel generation in peace time: when the CPU bucket is full (PIXEL_CPU_COST) and the average CPU used is
 * under half the limit, spend the bucket on a pixel, unless any owned room is under threat. Off with `Memory.disablePixels = true`.
 */
import { log } from "./core/log";

/** Why the account is not at peace, or null when it is. */
export function threat(): string | null {
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;
    if (room.find(FIND_HOSTILE_CREEPS).length > 0) return `${room.name}: hostiles`;
    if ((Memory.rooms?.[room.name]?.nukes ?? []).length > 0) return `${room.name}: incoming nuke`;
    if (ctrl.ticksToDowngrade < CONTROLLER_DOWNGRADE[ctrl.level] / 2) return `${room.name}: controller downgrading`;
    const own = Object.values(Game.creeps).filter(
      (c) => c.memory.homeRoom === room.name && (c.memory.role === "worker" || c.memory.role === "hauler"),
    );
    if (own.length === 0) return `${room.name}: recovery`;
  }
  return null;
}

/** Rolling average of CPU used per tick (heap; needs `WARMUP` samples after a global reset). */
const cpu = { avg: 0, samples: 0 };
const ALPHA = 0.02; // about the last 50 ticks
const WARMUP = 50;

/** Exponential moving average step. Pure. */
export function ema(avg: number, value: number, samples: number): number {
  return samples === 0 ? value : avg + ALPHA * (value - avg);
}

export function runPixels(): void {
  // Last process of the tick: CPU used so far is close to the tick's total.
  cpu.avg = ema(cpu.avg, Game.cpu.getUsed(), cpu.samples);
  cpu.samples++;
  if (Memory.disablePixels || Game.cpu.bucket < PIXEL_CPU_COST || typeof Game.cpu.generatePixel !== "function") return;
  if (cpu.samples < WARMUP || cpu.avg >= Game.cpu.limit / 2) {
    log.debug("pixels", `bucket full, no pixel: average CPU ${cpu.avg.toFixed(2)} of ${Game.cpu.limit}`);
    return;
  }
  const why = threat();
  if (why) {
    log.debug("pixels", `bucket full, no pixel: ${why}`);
    return;
  }
  if (Game.cpu.generatePixel() === OK) log.info("pixels", `generated a pixel (${(Game.resources?.[PIXEL] ?? 0) + 1} owned)`);
}
