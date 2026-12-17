export enum LogLevel {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3,
}

const LABELS = ["DEBUG", "INFO", "WARN", "ERROR"];
const COLORS = ["#888888", "#cccccc", "#ffcc00", "#ff5555"];

function threshold(): number {
  return Memory.logLevel ?? LogLevel.Info;
}

function write(level: LogLevel, scope: string, message: string): void {
  if (level < threshold()) return;
  const text = `[${Game.time}] ${LABELS[level]} ${scope}: ${message}`;
  console.log(`<span style="color:${COLORS[level]}">${text}</span>`);
}

export const log = {
  debug: (scope: string, msg: string) => write(LogLevel.Debug, scope, msg),
  info: (scope: string, msg: string) => write(LogLevel.Info, scope, msg),
  warn: (scope: string, msg: string) => write(LogLevel.Warn, scope, msg),
  error: (scope: string, msg: string) => write(LogLevel.Error, scope, msg),
};

export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  return String(err);
}
