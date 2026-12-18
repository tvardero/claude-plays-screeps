
export { cleanTraffic, go } from "../core/move";

export const TASK_ICONS: Record<string, string> = {
  harvest: "⛏",
  infinite_mine: "⛏",
  infinite_upgrade: "⚡",
  deliver: "🚚",
  haul: "📥",
  build: "🔨",
  repair: "🔧",
  upgrade_controller: "⚡",
  emergency_deliver: "🚨",
  stockpile: "📦",
  pickup: "🫳",
  take: "🔋",
  idle: "💤",
  recycle_self: "♻",
  defend: "⚔",
};

/** Short bubble words for long task names. */
const LABELS: Record<string, string> = { upgrade_controller: "upgrade", infinite_mine: "mine", infinite_upgrade: "upgrade", recycle_self: "recycle", emergency_deliver: "urgent" };

/** Bubble text: emoji plus task name, cut to say()'s 10-character limit. */
export function bubble(name: string): string {
  const icon = TASK_ICONS[name];
  const label = LABELS[name] ?? name;
  return (icon ? `${icon} ${label}` : label).slice(0, 10);
}
