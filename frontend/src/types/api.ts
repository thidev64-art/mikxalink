export interface ApiResponse<T = unknown> {
  success: boolean;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    timestamp?: string;
  };
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ApiErrorPayload {
  message: string;
  code?: string;
  statusCode?: number;
  details?: unknown;
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded' | 'error';
  version?: string;
  timestamp: string;
  environment: string;
  uptime?: number;
  uptimeSeconds?: number;
  system?: {
    nodeVersion: string;
    memoryUsageMB: number;
    platform: string;
  };
  services: {
    firebase?: {
      status: 'connected' | 'disconnected' | 'mock';
      projectId?: string;
    };
    clerk?: {
      status: 'ready' | 'not_configured' | 'error';
      message: string;
    };
    database?: {
      status: string;
      message?: string;
      projectId?: string;
    };
    auth?: {
      status: string;
      message?: string;
    };
    mtlsRelay?: {
      status: 'configured' | 'disabled' | 'incomplete';
      enabled: boolean;
      host: string;
      port: number;
      certsConfigured: boolean;
    };
  };
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
