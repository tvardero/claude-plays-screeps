export enum LogLevel {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3,
}

const LABELS = ["DEBUG", "INFO", "WARN", "ERROR"];

function threshold(): number {
  return Memory.logLevel ?? LogLevel.Info;
}

function write(level: LogLevel, scope: string, message: string): void {
  if (level < threshold()) return;
  console.log(`[${Game.time}] ${LABELS[level]} ${scope}: ${message}`);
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
