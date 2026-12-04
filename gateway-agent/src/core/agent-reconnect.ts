import { AgentReconnectOptions } from '../types/agent.types';
import { logger } from './agent-logger';

export class AgentReconnectManager {
  private attempt = 0;
  private readonly initialDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly backoffFactor: number;
  private readonly jitterMs: number;
  private timer: NodeJS.Timeout | null = null;
  private isCancelled = false;

  constructor(options?: AgentReconnectOptions) {
    this.initialDelayMs = options?.initialDelayMs ?? 1000;
    this.maxDelayMs = options?.maxDelayMs ?? 30000;
    this.backoffFactor = options?.backoffFactor ?? 2;
    this.jitterMs = options?.jitterMs ?? 500;
  }

  getAttempt(): number {
    return this.attempt;
  }

  getNextDelayMs(): number {
    const exponential = this.initialDelayMs * Math.pow(this.backoffFactor, this.attempt);
    const clamped = Math.min(this.maxDelayMs, exponential);
    const jitter = Math.floor(Math.random() * (this.jitterMs + 1));
    return clamped + jitter;
  }

  recordSuccess(): void {
    this.attempt = 0;
    this.cancel();
  }

  recordFailure(): void {
    this.attempt += 1;
  }

  scheduleReconnect(callback: () => Promise<void>): number {
    this.cancel();
    this.isCancelled = false;
    const delay = this.getNextDelayMs();

    logger.info(`Planification de reconnexion dans ${delay}ms (tentative #${this.attempt + 1})`);

    this.timer = setTimeout(async () => {
      this.timer = null;
      if (!this.isCancelled) {
        try {
          await callback();
        } catch (err: any) {
          logger.error('Échec lors de la tentative de reconnexion', { error: err.message });
        }
      }
    }, delay);

    return delay;
  }

  cancel(): void {
    this.isCancelled = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  reset(): void {
    this.cancel();
    this.attempt = 0;
  }
}

