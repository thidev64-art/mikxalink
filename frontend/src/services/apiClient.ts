import type { ApiResponse } from '@/types/api';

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

class ApiClient {
  private baseUrl: string;
  private tokenProvider: TokenProvider | null = null;

  constructor() {
    // URL configurable par variable d'environnement (défaut : http://localhost:5000/api/v1)
    this.baseUrl = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1').replace(/\/$/, '');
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
        `Impossible de contacter le serveur TikWiFi (${this.baseUrl}). Vérifiez que le backend est en cours d'exécution.`,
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
      const errorDetails = typedPayload?.error?.details;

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

  public async delete<T>(endpoint: string, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(endpoint, { method: 'DELETE', headers });
  }
}

export const apiClient = new ApiClient();
