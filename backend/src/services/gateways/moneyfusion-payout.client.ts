/**
 * Client de l'API de retrait (payout) MoneyFusion : envoie l'argent du compte MoneyFusion vers un
 * numéro Mobile Money. Documentation : https://docs.moneyfusion.net/fr/payout
 * MoneyFusion n'accepte ces appels que depuis l'adresse IP déclarée dans son tableau de bord
 * (IP sortante fixe de l'application Fly).
 */
export type PayoutSubmitResult =
  | { ok: true; token: string; message: string | null }
  /** ambiguous : la réponse est perdue (coupure, délai) — MoneyFusion a peut-être exécuté le retrait. */
  | { ok: false; ambiguous: boolean; message: string };

export type PayoutCheckResult = { status: 'pending' | 'success' | 'failed' | 'unknown'; message: string | null };

export interface IMoneyFusionPayoutClient {
  isConfigured(): boolean;
  submit(input: {
    countryCode: string;
    phone: string;
    amountXOF: number;
    withdrawMode: string;
    webhookUrl?: string;
  }): Promise<PayoutSubmitResult>;
  checkStatus(token: string): Promise<PayoutCheckResult>;
}

const DEFAULT_BASE_URL = 'https://pay.moneyfusion.net/api/v1';

export class MoneyFusionPayoutClient implements IMoneyFusionPayoutClient {
  constructor(
    private readonly options: {
      apiKey?: string;
      baseUrl?: string;
      timeoutMs?: number;
      fetchImpl?: typeof fetch;
    } = {}
  ) {}

  private get apiKey(): string {
    return (this.options.apiKey ?? process.env.MONEYFUSION_PAYOUT_API_KEY ?? '').trim();
  }

  private get baseUrl(): string {
    return (this.options.baseUrl ?? process.env.MONEYFUSION_PAYOUT_API_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async request(path: string, init: RequestInit): Promise<{ status: number; body: any }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 20000);
    try {
      const res = await (this.options.fetchImpl ?? fetch)(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          'moneyfusion-private-key': this.apiKey,
          ...(init.headers || {}),
        },
        signal: controller.signal,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { message: text.slice(0, 300) };
      }
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  }

  async submit(input: {
    countryCode: string;
    phone: string;
    amountXOF: number;
    withdrawMode: string;
    webhookUrl?: string;
  }): Promise<PayoutSubmitResult> {
    if (!this.isConfigured()) {
      return { ok: false, ambiguous: false, message: 'Clé de retrait MoneyFusion non configurée sur le serveur' };
    }
    let response: { status: number; body: any };
    try {
      response = await this.request('/withdraw', {
        method: 'POST',
        body: JSON.stringify({
          countryCode: input.countryCode,
          phone: input.phone,
          amount: input.amountXOF,
          withdraw_mode: input.withdrawMode,
          ...(input.webhookUrl ? { webhook_url: input.webhookUrl } : {}),
        }),
      });
    } catch (err: unknown) {
      return {
        ok: false,
        ambiguous: true,
        message: `Réponse de MoneyFusion non reçue (${err instanceof Error ? err.message : 'erreur réseau'})`,
      };
    }
    const body = response.body || {};
    const token = typeof body.tokenPay === 'string' ? body.tokenPay.trim() : '';
    const message = typeof body.message === 'string' ? body.message : null;
    if (body.statut === true && token) {
      return { ok: true, token, message };
    }
    // Erreur serveur MoneyFusion (5xx) : impossible de savoir si le retrait a été pris en compte
    const ambiguous = response.status >= 500;
    return {
      ok: false,
      ambiguous,
      message: message || `Retrait refusé par MoneyFusion (HTTP ${response.status})`,
    };
  }

  async checkStatus(token: string): Promise<PayoutCheckResult> {
    try {
      const { body } = await this.request(`/payout/check-status/${encodeURIComponent(token)}`, { method: 'GET' });
      const raw = typeof body?.data?.status === 'string' ? body.data.status.trim().toLowerCase() : '';
      if (raw === 'success' || raw === 'paid' || raw === 'completed') return { status: 'success', message: null };
      if (raw === 'failed' || raw === 'failure' || raw === 'cancelled') {
        return { status: 'failed', message: typeof body?.message === 'string' ? body.message : null };
      }
      if (raw === 'pending' || raw === 'processing') return { status: 'pending', message: null };
      return { status: 'unknown', message: typeof body?.message === 'string' ? body.message : null };
    } catch {
      return { status: 'unknown', message: null };
    }
  }
}
