import type { ApiResponse } from '@/types/api';
import { resolveApiBaseUrl, type ApiUrlEnv } from './apiUrl';

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type TokenProvider = () => Promise<string | null>;

export class ApiClient {
  private baseUrl: string;
  private tokenProvider: TokenProvider | null = null;

  constructor(envOverride?: ApiUrlEnv) {
    // URL configurable par variable d'environnement (priorité VITE_API_URL, fallback staging V2 en build PROD, localhost en dev)
    const hasImportMetaEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
    const runtimeEnv: ApiUrlEnv = envOverride ?? {
      PROD: hasImportMetaEnv ? Boolean(import.meta.env.PROD) : false,
      VITE_API_URL: hasImportMetaEnv ? import.meta.env.VITE_API_URL : undefined,
    };
    this.baseUrl = resolveApiBaseUrl(runtimeEnv);
  }

  /**
   * Enregistre le fournisseur de jeton d'authentification Clerk.
   */
  public setTokenProvider(provider: TokenProvider): void {
    this.tokenProvider = provider;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * Effectue un appel HTTP générique typé avec injection du jeton d'authentification.
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}${cleanEndpoint}`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers as Record<string, string>),
    };

    // Injection automatique du jeton Bearer Clerk si disponible
    if (this.tokenProvider) {
      try {
        const token = await this.tokenProvider();
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
      } catch (tokenErr) {
        // eslint-disable-next-line no-console
        console.warn('[ApiClient] Impossible de récupérer le jeton Clerk:', tokenErr);
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        headers,
      });
    } catch (networkErr: unknown) {
      const msg = networkErr instanceof Error ? networkErr.message : 'Échec de connexion au serveur API';
      throw new ApiError(
        `Impossible de contacter le serveur MIKXALINK (${this.baseUrl}). Vérifiez que le backend est en cours d'exécution.`,
        0,
        'NETWORK_UNAVAILABLE',
        msg
      );
    }

    // Extraction du payload JSON
    let payload: unknown;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    } else {
      payload = await response.text();
    }

    if (!response.ok) {
      const typedPayload = payload as { error?: { message?: string; code?: string; details?: unknown }; message?: string };
      const errorMessage =
        typedPayload?.error?.message ||
        typedPayload?.message ||
        `Erreur HTTP ${response.status} (${response.statusText})`;
      const errorCode = typedPayload?.error?.code || `HTTP_${response.status}`;
      const retryAfterHeader = response.headers.get('retry-after');
      const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
      let errorDetails = typedPayload?.error?.details;
      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
        errorDetails =
          errorDetails && typeof errorDetails === 'object'
            ? { ...(errorDetails as Record<string, unknown>), retryAfterSeconds: retryAfterSec }
            : { retryAfterSeconds: retryAfterSec };
      }

      if (response.status === 401) {
        throw new ApiError(
          errorMessage || 'Session expirée ou non autorisée. Veuillez vous reconnecter.',
          401,
          'UNAUTHORIZED',
          errorDetails
        );
      }

      if (response.status === 403) {
        throw new ApiError(
          errorMessage || 'Accès refusé. Vous ne disposez pas des privilèges requis pour cette action.',
          403,
          'FORBIDDEN',
          errorDetails
        );
      }

      throw new ApiError(errorMessage, response.status, errorCode, errorDetails);
    }

    // Gestion du standard ApiResponse { success: true, data: ... }
    if (payload && typeof payload === 'object' && 'data' in payload) {
      return (payload as ApiResponse<T>).data;
    }

    return payload as T;
  }

  public async get<T>(endpoint: string, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, { method: 'GET', headers });
  }

  public async post<T>(endpoint: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      headers,
    });
  }

  public async patch<T>(endpoint: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      headers,
    });
  }

  public async put<T>(endpoint: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      headers,
    });
  }

  public async delete<T>(endpoint: string, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, { method: 'DELETE', headers });
  }

  public async downloadBlob(endpoint: string): Promise<{ blob: Blob; fileName?: string }> {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}${cleanEndpoint}`;

    const headers: Record<string, string> = {
      Accept: '*/*',
    };

    if (this.tokenProvider) {
      try {
        const token = await this.tokenProvider();
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
      } catch {
        // Ignorer
      }
    }

    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      let errorMsg = `Erreur de téléchargement (${response.status})`;
      try {
        const json = await response.json();
        errorMsg = json?.error?.message || json?.message || errorMsg;
      } catch {
        // Ignorer
      }
      throw new ApiError(errorMsg, response.status, 'DOWNLOAD_FAILED');
    }

    const disposition = response.headers.get('content-disposition') || '';
    let fileName: string | undefined;
    const match = disposition.match(/filename="?([^";]+)"?/);
    if (match && match[1]) {
      try {
        fileName = decodeURIComponent(match[1]);
      } catch {
        fileName = match[1];
      }
    }

    const blob = await response.blob();
    return { blob, fileName };
  }
}

export const apiClient = new ApiClient();
