/** Raw memory segments the bot reads back (writing needs no activation). */
export const PLAN_SEGMENT = 91;
export const LOG_SEGMENT = 92;

/** Every segment read by the bot; setActiveSegments replaces the whole list, so all readers request all. */
const READ = [PLAN_SEGMENT, LOG_SEGMENT];
/** Extra segments wanted until their reader drops them (history pages after a global reset). */
const extra = new Set<number>();

export function wantSegment(id: number): void {
  extra.add(id);
}

export function dropSegment(id: number): void {
  extra.delete(id);
}

export function requestSegments(): void {
  RawMemory.setActiveSegments([...READ, ...extra].slice(0, 10));
}
