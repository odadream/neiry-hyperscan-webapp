type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export class Logger {
  constructor(private readonly scope: string) {}

  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    const entry = {
      ts: new Date().toISOString(),
      level,
      scope: this.scope,
      message,
      meta: meta ?? null,
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
      return;
    }
    if (level === 'warn') {
      console.warn(line);
      return;
    }
    console.log(line);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log('info', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log('warn', message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.log('error', message, meta);
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    if (process.env.DEBUG !== '1') return;
    this.log('debug', message, meta);
  }
}
