export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  meta?: unknown;
}

export class AgentLogger {
  private static instance: AgentLogger | null = null;
  private readonly buffer: LogEntry[] = [];
  private readonly maxBufferSize = 200;
  private isSilent = false;

  private readonly sensitiveKeyPattern = /password|pwd|secret|token|signature|nonce|credential|ticket/i;

  constructor(options?: { silent?: boolean }) {
    this.isSilent = options?.silent ?? false;
  }

  static getInstance(): AgentLogger {
    if (!AgentLogger.instance) {
      AgentLogger.instance = new AgentLogger();
    }
    return AgentLogger.instance;
  }

  setSilent(silent: boolean): void {
    this.isSilent = silent;
  }

  debug(message: string, meta?: unknown): void {
    this.log('debug', message, meta);
  }

  info(message: string, meta?: unknown): void {
    this.log('info', message, meta);
  }

  warn(message: string, meta?: unknown): void {
    this.log('warn', message, meta);
  }

  error(message: string, meta?: unknown): void {
    this.log('error', message, meta);
  }

  private log(level: LogLevel, message: string, meta?: unknown): void {
    const sanitizedMessage = this.sanitizeString(message);
    const sanitizedMeta = meta !== undefined ? this.sanitizeValue(meta) : undefined;

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message: sanitizedMessage,
      meta: sanitizedMeta,
    };

    this.buffer.push(entry);
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
    }

    if (!this.isSilent) {
      const formatted = `[${entry.timestamp}] [${level.toUpperCase()}] [TikWiFi-Agent] ${sanitizedMessage}`;
      if (level === 'error') {
        console.error(formatted, sanitizedMeta ?? '');
      } else if (level === 'warn') {
        console.warn(formatted, sanitizedMeta ?? '');
      } else {
        console.log(formatted, sanitizedMeta ?? '');
      }
    }
  }

  getRecentLogs(): LogEntry[] {
    return [...this.buffer];
  }

  clearLogs(): void {
    this.buffer.length = 0;
  }

  /**
   * Vérifie si les logs récents contiennent une chaîne ou un motif spécifique.
   */
  hasPatternInLogs(pattern: string | RegExp): boolean {
    return this.buffer.some((entry) => {
      const matchMsg = typeof pattern === 'string' ? entry.message.includes(pattern) : pattern.test(entry.message);
      if (matchMsg) return true;
      if (entry.meta) {
        const metaStr = JSON.stringify(entry.meta);
        return typeof pattern === 'string' ? metaStr.includes(pattern) : pattern.test(metaStr);
      }
      return false;
    });
  }

  /**
   * Masque les données sensibles dans les chaînes de texte.
   */
  public sanitizeString(str: string): string {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/(password|pwd|secret|token|signature|nonce)\s*[:=]\s*["']?([^"'\s,;]+)["']?/gi, '$1=[REDACTED]')
      .replace(/x-agent-signature\s*[:=]\s*["']?([^"'\s,;]+)["']?/gi, 'x-agent-signature=[REDACTED]')
      .replace(/x-agent-nonce\s*[:=]\s*["']?([^"'\s,;]+)["']?/gi, 'x-agent-nonce=[REDACTED]');
  }

  /**
   * Masque récursivement les données sensibles dans les objets et tableaux.
   */
  public sanitizeValue(val: unknown): unknown {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') return this.sanitizeString(val);
    if (typeof val === 'number' || typeof val === 'boolean') return val;

    if (Array.isArray(val)) {
      return val.map((item) => this.sanitizeValue(item));
    }

    if (typeof val === 'object') {
      const sanitized: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(val as Record<string, unknown>)) {
        if (this.sensitiveKeyPattern.test(key)) {
          sanitized[key] = '[REDACTED]';
        } else {
          sanitized[key] = this.sanitizeValue(value);
        }
      }
      return sanitized;
    }

    return String(val);
  }
}

export const logger = AgentLogger.getInstance();

