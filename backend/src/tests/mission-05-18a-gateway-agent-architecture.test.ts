import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
  MikrotikClientConnectionConfig,
  MikrotikUnreachableError,
  MikrotikCommandRejectedError,
  RouterOSBinaryClientAdapter,
} from '../network/mikrotik';

/**
 * -----------------------------------------------------------------------------
 * 1. DÉFINITION DES TYPES ET CONTRATS DU PROTOCOLE AGENT PASSERELLE (MISSION 05.18-A)
 * -----------------------------------------------------------------------------
 */

export interface GatewayRpcRequest {
  id: string; // Correlation ID (UUID v4)
  type: 'execute_command' | 'test_connection' | 'ping';
  agentId: string;
  routerId: string;
  commandPath: string;
  params?: Record<string, string | number>;
  timestamp: string;
}

export interface GatewayRpcResponse {
  id: string; // Correspond au correlation ID de la requête
  success: boolean;
  sentences?: RouterOSRawSentence[];
  errorCode?: string;
  errorMessage?: string;
  timestamp: string;
}

/**
 * Liste blanche stricte des commandes RouterOS autorisées à travers la passerelle.
 */
export const ALLOWED_ROUTEROS_COMMAND_PREFIXES = [
  '/login',
  '/system/identity/print',
  '/system/resource/print',
  '/system/routerboard/print',
  '/ip/hotspot/print',
  '/ip/hotspot/profile/print',
  '/ip/hotspot/profile/add',
  '/ip/hotspot/profile/set',
  '/ip/hotspot/user/print',
  '/ip/hotspot/user/add',
  '/ip/hotspot/user/set',
  '/ip/hotspot/user/remove',
  '/ip/hotspot/user/enable',
  '/ip/hotspot/user/disable',
  '/ip/hotspot/active/print',
  '/ip/hotspot/active/remove',
  '/ip/hotspot/host/print',
  '/ip/hotspot/walled-garden/print',
  '/ip/hotspot/walled-garden/add',
  '/ip/hotspot/walled-garden/remove',
  '/ip/hotspot/walled-garden/ip/print',
  '/ip/hotspot/walled-garden/ip/add',
  '/ip/hotspot/walled-garden/ip/remove',
  '/interface/print',
  '/interface/monitor-traffic',
  '/file/print',
];

export function isCommandAllowed(commandPath: string): boolean {
  const normalized = commandPath.trim();
  return ALLOWED_ROUTEROS_COMMAND_PREFIXES.some(
    (allowed) => normalized === allowed || normalized.startsWith(`${allowed}/`)
  );
}

/**
 * -----------------------------------------------------------------------------
 * 2. IMPLÉMENTATION DE RÉFÉRENCE : GatewayAgentRouterOSTransport
 * -----------------------------------------------------------------------------
 * Implémente IRouterOSBinaryTransport en relayant les phrases au travers d'un
 * canal applicatif bidirectionnel (WebSocket / RPC) vers l'agent local.
 */
export class GatewayAgentRouterOSTransport implements IRouterOSBinaryTransport {
  constructor(
    private readonly agentId: string,
    private readonly routerId: string,
    private readonly sendRpcMessage: (req: GatewayRpcRequest) => Promise<GatewayRpcResponse>,
    private readonly timeoutMs: number = 8000
  ) {}

  async connectAndAuthenticate(_config: MikrotikClientConnectionConfig): Promise<void> {
    // Dans l'architecture passerelle, l'agent local maintient le pool de connexions vers le MikroTik.
    // Le test d'accessibilité est vérifié au travers d'un ping/check applicatif vers l'agent.
    const res = await this.sendRpcMessage({
      id: `chk-${Date.now()}`,
      type: 'test_connection',
      agentId: this.agentId,
      routerId: this.routerId,
      commandPath: '/system/identity/print',
      timestamp: new Date().toISOString(),
    });

    if (!res.success) {
      throw new MikrotikUnreachableError(
        `L'agent passerelle "${this.agentId}" n'a pas pu joindre le routeur "${this.routerId}" : ${res.errorMessage}`
      );
    }
  }

  async executeCommand(
    commandPath: string,
    params?: Record<string, string | number>
  ): Promise<RouterOSRawSentence[]> {
    // 1. Filtrage et validation de sécurité stricte par liste blanche
    if (!isCommandAllowed(commandPath)) {
      throw new MikrotikCommandRejectedError(
        `Commande RouterOS interdite par la politique de sécurité de la passerelle : "${commandPath}"`,
        { commandPath }
      );
    }

    // 2. Transmission de la requête RPC à l'agent local
    const reqId = `cmd-${Math.random().toString(36).substring(2, 9)}`;
    const response = await this.sendRpcMessage({
      id: reqId,
      type: 'execute_command',
      agentId: this.agentId,
      routerId: this.routerId,
      commandPath,
      params,
      timestamp: new Date().toISOString(),
    });

    if (!response.success) {
      if (response.errorCode === 'ROUTER_UNREACHABLE') {
        throw new MikrotikUnreachableError(response.errorMessage || 'Routeur injoignable via l\'agent passerelle');
      }
      throw new MikrotikCommandRejectedError(
        response.errorMessage || 'Commande rejetée par le routeur',
        { commandPath }
      );
    }

    return response.sentences || [{ replyType: '!done', attributes: {} }];
  }

  async close(): Promise<void> {
    // Rien à détruire sur le socket local côté Cloud (socket multiplexée WSS persistante gérée au niveau global)
  }
}

/**
 * -----------------------------------------------------------------------------
 * 3. SUITE DE TESTS CIBLÉS — VALIDATION ARCHITECTURALE (MISSION 05.18-A)
 * -----------------------------------------------------------------------------
 */
describe('MISSION 05.18-A : Architecture de l\'Agent Passerelle TikWiFi', () => {
  const mockAgentId = 'AGT-7d8a9b1c';
  const mockRouterId = 'RTR-230a61aeaabe413b';

  it('1. Autorise les commandes légitimes du catalogue de gestion Hotspot', () => {
    expect(isCommandAllowed('/login')).toBe(true);
    expect(isCommandAllowed('/system/resource/print')).toBe(true);
    expect(isCommandAllowed('/ip/hotspot/user/add')).toBe(true);
    expect(isCommandAllowed('/ip/hotspot/active/print')).toBe(true);
    expect(isCommandAllowed('/ip/hotspot/walled-garden/ip/add')).toBe(true);
  });

  it('2. Bloque catégoriquement les commandes sensibles ou destructives', () => {
    expect(isCommandAllowed('/system/reset-configuration')).toBe(false);
    expect(isCommandAllowed('/system/reboot')).toBe(false);
    expect(isCommandAllowed('/user/add')).toBe(false);
    expect(isCommandAllowed('/tool/fetch')).toBe(false);
    expect(isCommandAllowed('/file/remove')).toBe(false);
  });

  it('3. Rejette immédiatement une commande non autorisée avant toute émission réseau', async () => {
    const mockRpcSender = vi.fn();
    const transport = new GatewayAgentRouterOSTransport(mockAgentId, mockRouterId, mockRpcSender);

    await expect(
      transport.executeCommand('/system/reset-configuration')
    ).rejects.toThrow(MikrotikCommandRejectedError);

    // Vérification que le RPC sender n'a JAMAIS été appelé
    expect(mockRpcSender).not.toHaveBeenCalled();
  });

  it('4. Relaye une commande autorisée avec succès et retourne les phrases brutes', async () => {
    const mockRpcSender = vi.fn().mockResolvedValue({
      id: 'cmd-test',
      success: true,
      sentences: [
        {
          replyType: '!re',
          attributes: {
            '.id': '*1',
            name: 'THIBDEV',
          },
        },
        {
          replyType: '!done',
          attributes: {},
        },
      ],
      timestamp: new Date().toISOString(),
    });

    const transport = new GatewayAgentRouterOSTransport(mockAgentId, mockRouterId, mockRpcSender);

    const sentences = await transport.executeCommand('/system/identity/print');

    expect(mockRpcSender).toHaveBeenCalledTimes(1);
    expect(mockRpcSender).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'execute_command',
        agentId: mockAgentId,
        routerId: mockRouterId,
        commandPath: '/system/identity/print',
      })
    );
    expect(sentences).toHaveLength(2);
    expect(sentences[0].attributes.name).toBe('THIBDEV');
  });

  it('5. Convertit une erreur de connectivité de l\'agent en MikrotikUnreachableError standard', async () => {
    const mockRpcSender = vi.fn().mockResolvedValue({
      id: 'cmd-unreachable',
      success: false,
      errorCode: 'ROUTER_UNREACHABLE',
      errorMessage: 'Socket TCP 10.0.0.2:8728 refusée (routeur éteint)',
      timestamp: new Date().toISOString(),
    });

    const transport = new GatewayAgentRouterOSTransport(mockAgentId, mockRouterId, mockRpcSender);

    await expect(
      transport.executeCommand('/ip/hotspot/user/print')
    ).rejects.toThrow(MikrotikUnreachableError);
  });

  it('6. Intégration transparente avec RouterOSBinaryClientAdapter sans modifier le code existant', async () => {
    const mockRpcSender = vi.fn().mockImplementation(async (req: GatewayRpcRequest) => {
      if (req.commandPath === '/system/resource/print') {
        return {
          id: req.id,
          success: true,
          sentences: [
            {
              replyType: '!re',
              attributes: {
                uptime: '2d5h30m',
                version: '6.49.6 (stable)',
                'free-memory': '58720256',
                'total-memory': '134217728',
                'cpu-load': '8',
                'free-hdd-space': '104857600',
                'total-hdd-space': '134217728',
                'board-name': 'RB951Ui-2HnD',
                architecture: 'mipsbe',
              },
            },
            { replyType: '!done', attributes: {} },
          ],
          timestamp: new Date().toISOString(),
        };
      }
      if (req.commandPath === '/system/identity/print') {
        return {
          id: req.id,
          success: true,
          sentences: [
            { replyType: '!re', attributes: { name: 'THIBDEV' } },
            { replyType: '!done', attributes: {} },
          ],
          timestamp: new Date().toISOString(),
        };
      }
      return { id: req.id, success: true, sentences: [{ replyType: '!done', attributes: {} }] };
    });

    const transport = new GatewayAgentRouterOSTransport(mockAgentId, mockRouterId, mockRpcSender);

    // Instanciation directe de l'adaptateur de production TikWiFi avec le transport passerelle
    const client = new RouterOSBinaryClientAdapter(
      {
        routerId: mockRouterId,
        host: '10.0.0.2',
        port: 8728,
        username: 'admin',
        password: 'password',
        expectedRosVersion: 'v6',
      },
      transport
    );

    const identity = await client.getSystemIdentity();
    expect(identity.name).toBe('THIBDEV');

    const resources = await client.getSystemResources();
    expect(resources.boardName).toBe('RB951Ui-2HnD');
    expect(resources.cpuLoad).toBe(8);
    expect(resources.rosMajorVersion).toBe('v6');
  });
});
