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
  timestamp: string;
  environment: string;
  uptime: number;
  services: {
    firebase: {
      status: 'connected' | 'disconnected' | 'mock';
      projectId?: string;
    };
    clerk: {
      status: 'ready' | 'not_configured' | 'error';
      message: string;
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
