export interface LocalRouterConfig {
  routerId: string;
  name?: string;
  host: string;
  port: number;
  user: string;
  credentialRef: string;
  timeoutMs?: number;
  connectionMode?: 'api' | 'api-ssl';
}

export interface AgentReconnectOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  jitterMs?: number;
}

export interface AgentConfig {
  agentId: string;
  agentName?: string;
  version: string;
  hubUrl: string;
  secretKey?: string;
  credentialStoreType?: 'dpapi' | 'memory' | 'env';
  routers: LocalRouterConfig[];
  heartbeatIntervalMs?: number;
  reconnect?: AgentReconnectOptions;
  rpcTimeoutMs?: number;
  tlsRejectUnauthorized?: boolean;
}

export interface RouterOSRawSentence {
  replyType: '!re' | '!done' | '!trap' | '!fatal';
  attributes: Record<string, string>;
  rawAttributes?: Record<string, Buffer>;
}

export interface RouterStatusInfo {
  isOnline: boolean;
  latencyMs?: number;
  lastCheckedAt?: Date;
  errorMessage?: string;
}

