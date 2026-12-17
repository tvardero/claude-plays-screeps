/** Raw memory segments the bot reads back (writing needs no activation). */
export const PLAN_SEGMENT = 91;
export const LOG_SEGMENT = 92;

/** Every segment read by the bot; setActiveSegments replaces the whole list, so all readers request all. */
const READ = [PLAN_SEGMENT, LOG_SEGMENT];

export function requestSegments(): void {
  RawMemory.setActiveSegments(READ);
}
