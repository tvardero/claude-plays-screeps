
export { cleanTraffic, go } from "../core/move";

export const TASK_ICONS: Record<string, string> = {
  harvest: "⛏",
  mine: "⛏",
  deliver: "🚚",
  haul: "📥",
  build: "🔨",
  repair: "🔧",
  upgrade: "⚡",
  stock: "📦",
  pickup: "🫳",
  take: "🔋",
  idle: "💤",
  wait: "⏳",
  recycle: "♻",
};

/** Bubble text: emoji plus task name, cut to say()'s 10-character limit. */
export function bubble(name: string): string {
  const icon = TASK_ICONS[name];
  return (icon ? `${icon} ${name}` : name).slice(0, 10);
}

/** Records a simple task (miners, haulers, recycling) and shows a speech bubble only when it changes. */
export function task(creep: Creep, name: string): void {
  if (creep.memory.task?.type === name) return;
  creep.memory.task = { type: name, since: Game.time };
  creep.say(bubble(name), Memory.publicSay ?? false);
}
