import { apiClient } from './apiClient';
import type { HealthCheckResponse } from '@/types/api';

/**
 * Service interrogeant le endpoint de santé réel du backend (/api/v1/health).
 */
export const healthService = {
  async checkHealth(): Promise<HealthCheckResponse> {
    return apiClient.get<HealthCheckResponse>('/health');
  },
};
