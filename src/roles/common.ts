
export { cleanTraffic, go } from "../core/move";

export const TASK_ICONS: Record<string, string> = {
  harvest: "⛏",
  infinite_mine: "⛏",
  deliver: "🚚",
  haul: "📥",
  build: "🔨",
  repair: "🔧",
  upgrade_controller: "⚡",
  stock: "📦",
  pickup: "🫳",
  take: "🔋",
  idle: "💤",
  wait: "⏳",
  recycle_self: "♻",
};

/** Short bubble words for long task names. */
const LABELS: Record<string, string> = { upgrade_controller: "upgrade", infinite_mine: "mine", recycle_self: "recycle" };

/** Bubble text: emoji plus task name, cut to say()'s 10-character limit. */
export function bubble(name: string): string {
  const icon = TASK_ICONS[name];
  const label = LABELS[name] ?? name;
  return (icon ? `${icon} ${label}` : label).slice(0, 10);
}
