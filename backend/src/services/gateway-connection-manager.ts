import { WebSocket } from 'ws';
import crypto from 'node:crypto';
import { IGatewayAgentRepository } from '../repositories/interfaces/gateway-agent.repository.interface';
import { IRouterGatewayLeaseRepository } from '../repositories/interfaces/router-gateway-lease.repository.interface';
import { GatewayAgentEntity } from '../domain/types';
import {
  GatewayRpcMessage,
  gatewayRpcMessageSchema,
  deserializeRouterOSSentence,
  GATEWAY_PROTOCOL_VERSION,
  MAX_GATEWAY_MESSAGE_SIZE_BYTES,
} from '../domain/schemas/gateway-rpc.schema';
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import {
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikCommandRejectedError,
  GatewayAgentDisconnectedError,
} from '../network/mikrotik/mikrotik.errors';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError';
import { RouterOSRawSentence } from '../network/mikrotik/routeros-binary.adapter';

export interface ConnectedAgentSession {
  agentId: string;
  agent: GatewayAgentEntity;
  ws: WebSocket;
  connectedAt: Date;
  lastPingAt: Date;
  isAlive: boolean;
  assignedRouterIds: Set<string>;
  remoteAddress?: string;
}

interface PendingRpc {
  correlationId: string;
  agentId: string;
  routerId: string;
  commandPath: string;
  resolve: (sentences: RouterOSRawSentence[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  isFinalized?: boolean;
}

export class GatewayConnectionManager {
  private readonly sessions = new Map<string, ConnectedAgentSession>(); // agentId -> session
  private readonly routerOwners = new Map<string, string>(); // routerId -> agentId
  private readonly pendingRpcs = new Map<string, PendingRpc>(); // correlationId -> PendingRpc
  private heartbeatIntervalTimer: NodeJS.Timeout | null = null;
  public readonly instanceId: string;
  public readonly leaseTtlMs: number;

  constructor(
    private readonly agentRepo: IGatewayAgentRepository,
    private readonly leaseRepo?: IRouterGatewayLeaseRepository,
    private readonly options?: {
      rpcTimeoutMs?: number;
      heartbeatIntervalMs?: number;
      leaseTtlMs?: number;
      instanceId?: string;
    }
  ) {
    this.instanceId = options?.instanceId || process.env.FLY_ALLOC_ID || crypto.randomUUID();
    this.leaseTtlMs = options?.leaseTtlMs ?? 60000;
  }

  /**
   * Enregistre une nouvelle session WebSocket active pour un agent authentifié.
   * Garantit l'exclusivité des routeurs de manière distribuée via baux atomiques Firestore.
   */
  async registerConnection(agent: GatewayAgentEntity, ws: WebSocket, remoteAddress?: string): Promise<ConnectedAgentSession> {
    const existingSession = this.sessions.get(agent.id);
    if (existingSession && existingSession.ws !== ws) {
      // Déconnexion propre de l'ancienne session locale concurrente
      try {
        existingSession.ws.close(4000, 'Remplacé par une nouvelle session active');
      } catch {}
      this.handleDisconnect(agent.id, 'Nouvelle session concurrente');
    }

    // 1. Contrôle strict d'unicité et acquisition distribuée des baux de routeurs
    if (this.leaseRepo) {
      const acquiredRouters: string[] = [];
      for (const routerId of agent.assignedRouterIds) {
        const leaseResult = await this.leaseRepo.acquireLease(
          routerId,
          agent.id,
          this.instanceId,
          this.leaseTtlMs
        );

        if (!leaseResult.acquired) {
          // Relâcher les baux acquis jusqu'ici avant d'échouer
          await this.leaseRepo.releaseLeases(agent.id, acquiredRouters);
          throw new ConflictError(
            `Conflit de routage distribué : le routeur "${routerId}" est déjà activement pris en charge par l'agent "${leaseResult.currentOwner}"`
          );
        }
        acquiredRouters.push(routerId);
      }
    } else {
      // Vérification locale en mémoire (si leaseRepo non configuré)
      for (const routerId of agent.assignedRouterIds) {
        const currentOwner = this.routerOwners.get(routerId);
        if (currentOwner && currentOwner !== agent.id && this.sessions.has(currentOwner)) {
          throw new ConflictError(
            `Conflit de routage : le routeur "${routerId}" est déjà activement pris en charge par l'agent "${currentOwner}"`
          );
        }
      }
    }

    // 2. Création de la session en mémoire
    const session: ConnectedAgentSession = {
      agentId: agent.id,
      agent,
      ws,
      connectedAt: new Date(),
      lastPingAt: new Date(),
      isAlive: true,
      assignedRouterIds: new Set(agent.assignedRouterIds),
      remoteAddress,
    };

    this.sessions.set(agent.id, session);

    // 3. Enregistrement de la propriété locale
    for (const routerId of agent.assignedRouterIds) {
      this.routerOwners.set(routerId, agent.id);
    }

    // 4. Configuration des écouteurs WebSocket
    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('message', async (data: Buffer | string) => {
      await this.handleIncomingMessage(session, data);
    });

    ws.on('close', (code, reason) => {
      this.handleDisconnect(agent.id, `WebSocket fermé (${code}: ${reason.toString()})`, ws);
    });

    ws.on('error', (err) => {
      this.handleDisconnect(agent.id, `Erreur WebSocket: ${err.message}`, ws);
    });

    // 5. Mise à jour de présence dans Firestore
    await this.agentRepo.update(agent.id, {
      lastSeenAt: new Date(),
      ipAddress: remoteAddress || null,
    });

    return session;
  }

  /**
   * Traitement d'un message entrant sur la socket d'un agent.
   */
  async handleIncomingMessage(session: ConnectedAgentSession, rawData: Buffer | string): Promise<void> {
    // 0. Vérification que la session est active et la socket ouverte
    if (!this.sessions.has(session.agentId) || this.sessions.get(session.agentId) !== session) {
      // Session déjà invalidée ou déconnectée : ignorer tout message tardif
      return;
    }

    if (session.ws.readyState !== WebSocket.OPEN) {
      // Socket fermée ou en cours de fermeture : ignorer tout message tardif
      return;
    }

    // 1. Vérification de la taille maximale
    const byteLength = Buffer.isBuffer(rawData) ? rawData.length : Buffer.byteLength(rawData, 'utf8');
    if (byteLength > MAX_GATEWAY_MESSAGE_SIZE_BYTES) {
      this.sendError(session.ws, 'PAYLOAD_TOO_LARGE', 'Message trop volumineux (> 1 Mo)');
      return;
    }

    // 2. Parsing JSON avec rejet des trames binaires non UTF-8
    let parsedJson: unknown;
    try {
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      parsedJson = JSON.parse(text);
    } catch {
      this.sendError(session.ws, 'INVALID_JSON', 'Trame JSON invalide');
      return;
    }

    // 3. Validation stricte du schéma Zod
    const validation = gatewayRpcMessageSchema.safeParse(parsedJson);
    if (!validation.success) {
      this.sendError(
        session.ws,
        'SCHEMA_VALIDATION_ERROR',
        `Message non conforme au protocole : ${validation.error.issues.map((i) => i.message).join(', ')}`
      );
      return;
    }

    const message = validation.data;

    // 4. Vérification de l'identité de l'émetteur
    if (message.agentId !== session.agentId) {
      this.sendError(session.ws, 'AGENT_ID_MISMATCH', 'Identifiant agent non concordant avec la session authentifiée');
      return;
    }

    // 5. Aiguillage selon le type de message
    switch (message.type) {
      case 'agent_hello': {
        const payload = message.payload;

        // Contrôle strict de l'autorité serveur sur les routeurs
        // L'agent ne peut revendiquer que des routeurs qui lui sont explicitement assignés par le serveur
        const unauthorizedClaimed = payload.claimedRouterIds.filter(
          (rId) => !session.assignedRouterIds.has(rId)
        );

        if (unauthorizedClaimed.length > 0) {
          this.sendError(
            session.ws,
            'UNAUTHORIZED_ROUTER_CLAIM',
            `Revendication non autorisée : l'agent "${session.agentId}" a revendiqué des routeurs non assignés par le serveur : [${unauthorizedClaimed.join(', ')}]`
          );
          session.ws.close(
            4003,
            `Routeurs non assignés : ${unauthorizedClaimed.slice(0, 3).join(', ')}`.slice(0, 100)
          );
          this.handleDisconnect(session.agentId, 'Revendication de routeurs non assignés');
          return;
        }

        await this.agentRepo.update(session.agentId, {
          version: payload.version,
          osInfo: `${payload.os}${payload.hostname ? ` (${payload.hostname})` : ''}`,
          lastSeenAt: new Date(),
        });
        break;
      }

      case 'agent_heartbeat': {
        session.isAlive = true;
        await this.agentRepo.update(session.agentId, {
          lastSeenAt: new Date(),
        });
        break;
      }

      case 'command_result': {
        const { correlationId, payload } = message;
        if (!correlationId) return;

        const pending = this.pendingRpcs.get(correlationId);
        if (!pending || pending.isFinalized) {
          // RPC déjà finalisé (ex: rejeté par déconnexion, timeout, ou annulé)
          // Ne jamais traiter deux fois ni écraser l'erreur de déconnexion
          return;
        }

        // Nettoyage immédiat du timer et suppression atomique de la map
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(correlationId);
        pending.isFinalized = true;

        if (!payload.success) {
          if (payload.errorCode === 'ROUTER_TIMEOUT') {
            pending.reject(
              new MikrotikTimeoutError(
                payload.errorMessage || `Délai d'attente dépassé pour la commande sur le routeur "${payload.routerId}"`
              )
            );
          } else if (payload.errorCode === 'AGENT_DISCONNECTED' || payload.errorCode === 'GATEWAY_AGENT_DISCONNECTED') {
            pending.reject(
              new GatewayAgentDisconnectedError(
                payload.errorMessage || `L'agent passerelle s'est déconnecté pendant l'exécution de la commande`
              )
            );
          } else if (payload.errorCode === 'COMMAND_REJECTED' || payload.errorCode === 'MIKROTIK_COMMAND_REJECTED') {
            pending.reject(
              new MikrotikCommandRejectedError(
                payload.errorMessage || `Commande rejetée sur le routeur "${payload.routerId}"`,
                { commandPath: payload.commandPath, errorCode: payload.errorCode }
              )
            );
          } else if (payload.errorCode === 'ROUTER_UNREACHABLE') {
            pending.reject(
              new MikrotikUnreachableError(
                payload.errorMessage || `Routeur "${payload.routerId}" injoignable via l'agent passerelle`
              )
            );
          } else {
            // Toute autre erreur locale de transport ou d'exécution locale (ROUTER_ERROR, TCP_ERROR, SOCKET_CLOSED...)
            // est une inaccessibilité du routeur et NON un rejet RouterOS (!trap)
            pending.reject(
              new MikrotikUnreachableError(
                payload.errorMessage || `Erreur de communication avec le routeur "${payload.routerId}" via l'agent passerelle (${payload.errorCode || 'UNKNOWN'})`
              )
            );
          }
          return;
        }

        // Désérialisation fidèle des sentences brutes et des données binaires (Base64 -> Buffer)
        const rawSentences: RouterOSRawSentence[] = (payload.sentences || []).map((s) =>
          deserializeRouterOSSentence(s)
        );

        // Détection de rejet officiel RouterOS (!trap)
        const trapSentence = rawSentences.find((s) => s.replyType === '!trap');
        if (trapSentence) {
          pending.reject(
            new MikrotikCommandRejectedError(
              trapSentence.attributes?.message || `Commande rejetée par le routeur "${payload.routerId}" (!trap)`,
              { commandPath: payload.commandPath }
            )
          );
          return;
        }

        pending.resolve(rawSentences.length > 0 ? rawSentences : [{ replyType: '!done', attributes: {} }]);
        break;
      }

      case 'agent_status':
      case 'agent_error': {
        break;
      }

      default:
        break;
    }
  }

  /**
   * Émet une commande RouterOS vers l'agent responsable du routeur et attend le résultat de manière asynchrone.
   */
  async executeRouterCommand(
    routerId: string,
    commandPath: string,
    params?: Record<string, string | number>,
    timeoutMsOverride?: number
  ): Promise<RouterOSRawSentence[]> {
    // 1. Validation de sécurité de la commande (Whitelist)
    GatewayCommandGuard.validate(commandPath, params);

    // 2. Recherche de l'agent assigné au routeur
    const agentId = this.routerOwners.get(routerId);
    if (!agentId) {
      throw new NotFoundError(
        `Aucun agent passerelle n'est actuellement en ligne pour le routeur "${routerId}"`
      );
    }

    const session = this.sessions.get(agentId);
    if (!session || session.ws.readyState !== WebSocket.OPEN) {
      throw new MikrotikUnreachableError(
        `L'agent passerelle "${agentId}" assigné au routeur "${routerId}" est déconnecté`
      );
    }

    // 3. Contrôle de périmètre de sécurité
    if (!session.assignedRouterIds.has(routerId)) {
      throw new ForbiddenError(
        `Le routeur "${routerId}" ne fait pas partie des équipements autorisés pour l'agent "${agentId}"`
      );
    }

    // 4. Génération des identifiants RPC idempotents
    const correlationId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    const timeoutMs = timeoutMsOverride ?? this.options?.rpcTimeoutMs ?? 10000;

    const requestMessage: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId,
      correlationId,
      agentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: {
        routerId,
        commandPath,
        params,
      },
    };

    return new Promise<RouterOSRawSentence[]>((resolve, reject) => {
      const pendingEntry: PendingRpc = {
        correlationId,
        agentId,
        routerId,
        commandPath,
        resolve,
        reject,
        timer: null as any,
        isFinalized: false,
      };

      const timer = setTimeout(() => {
        if (!pendingEntry.isFinalized) {
          pendingEntry.isFinalized = true;
          this.pendingRpcs.delete(correlationId);
          reject(
            new MikrotikTimeoutError(
              `Délai d'attente dépassé (${timeoutMs}ms) pour la commande "${commandPath}" sur le routeur "${routerId}" via l'agent "${agentId}"`
            )
          );
        }
      }, timeoutMs);

      pendingEntry.timer = timer;
      this.pendingRpcs.set(correlationId, pendingEntry);

      session.ws.send(JSON.stringify(requestMessage), (err) => {
        if (err && !pendingEntry.isFinalized) {
          pendingEntry.isFinalized = true;
          clearTimeout(timer);
          this.pendingRpcs.delete(correlationId);
          reject(
            new GatewayAgentDisconnectedError(
              `Échec d'envoi WebSocket vers l'agent passerelle "${agentId}" : ${err.message}`
            )
          );
        }
      });
    });
  }

  /**
   * Traite la déconnexion d'un agent et libère les baux distribués.
   */
  handleDisconnect(agentId: string, reason: string, closedWs?: WebSocket): void {
    const session = this.sessions.get(agentId);
    if (!session) return;

    // Si une socket spécifique est fournie (ex: événement close ou error asynchrone),
    // vérifier qu'il s'agit bien de la socket active et non d'une socket antérieure déjà remplacée
    if (closedWs && session.ws !== closedWs) {
      return;
    }

    this.sessions.delete(agentId);

    // Libération de la table des propriétaires de routeurs locaux
    for (const routerId of session.assignedRouterIds) {
      if (this.routerOwners.get(routerId) === agentId) {
        this.routerOwners.delete(routerId);
      }
    }

    // Libération distribuée des baux Firestore
    if (this.leaseRepo) {
      this.leaseRepo.releaseLeases(agentId, Array.from(session.assignedRouterIds)).catch(() => {});
    }

    // Rejet immédiat de toutes les promesses RPC en attente pour cet agent
    for (const [correlationId, pending] of this.pendingRpcs.entries()) {
      if (pending.agentId === agentId) {
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(correlationId);
        if (!pending.isFinalized) {
          pending.isFinalized = true;
          pending.reject(
            new GatewayAgentDisconnectedError(
              `L'agent passerelle "${agentId}" s'est déconnecté pendant l'exécution de la commande (${reason})`
            )
          );
        }
      }
    }
  }

  /**
   * Révoque immédiatement un agent, interrompt toute session active et nettoie les baux associés.
   */
  async revokeAgent(agentId: string): Promise<void> {
    await this.agentRepo.update(agentId, {
      status: 'revoked',
      revokedAt: new Date(),
    });

    const session = this.sessions.get(agentId);
    if (session) {
      try {
        session.ws.close(4003, 'Agent révoqué par l\'administrateur');
      } catch {}
      this.handleDisconnect(agentId, 'Révocation administrative');
    }
  }

  /**
   * Vérifie si un agent est actuellement en ligne.
   */
  isAgentOnline(agentId: string): boolean {
    const session = this.sessions.get(agentId);
    return Boolean(session && session.ws.readyState === WebSocket.OPEN);
  }

  /**
   * Vérifie si un routeur est joignable via un agent actuellement en ligne.
   */
  isRouterOnline(routerId: string): boolean {
    const agentId = this.routerOwners.get(routerId);
    return Boolean(agentId && this.isAgentOnline(agentId));
  }

  /**
   * Retourne la session d'un agent.
   */
  getSession(agentId: string): ConnectedAgentSession | undefined {
    return this.sessions.get(agentId);
  }

  /**
   * Démarre la surveillance active du heartbeat Ping/Pong et le renouvellement périodique des baux distribués.
   */
  startHeartbeat(intervalMs = 30000): void {
    if (this.heartbeatIntervalTimer) return;

    this.heartbeatIntervalTimer = setInterval(async () => {
      // 1. Renouvellement distribué des baux Firestore pour tous les agents actifs
      if (this.leaseRepo) {
        for (const [agentId, session] of this.sessions.entries()) {
          if (session.assignedRouterIds.size > 0) {
            await this.leaseRepo.renewLeases(agentId, Array.from(session.assignedRouterIds), this.leaseTtlMs);
          }
        }
      }

      // 2. Contrôle des sockets locales
      for (const [agentId, session] of this.sessions.entries()) {
        if (!session.isAlive) {
          try {
            session.ws.terminate();
          } catch {}
          this.handleDisconnect(agentId, 'Session morte (absence de réponse Pong)');
          continue;
        }

        session.isAlive = false;
        try {
          session.ws.ping();
        } catch {
          this.handleDisconnect(agentId, 'Erreur envoi Ping');
        }
      }
    }, intervalMs);
  }

  /**
   * Arrête le heartbeat et ferme toutes les sessions.
   */
  stop(): void {
    if (this.heartbeatIntervalTimer) {
      clearInterval(this.heartbeatIntervalTimer);
      this.heartbeatIntervalTimer = null;
    }

    for (const [agentId, session] of this.sessions.entries()) {
      try {
        session.ws.close(1000, 'Arrêt du serveur Gateway Hub');
      } catch {}
      this.handleDisconnect(agentId, 'Arrêt serveur');
    }
  }

  private sendError(ws: WebSocket, code: string, message: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(
          JSON.stringify({
            protocolVersion: GATEWAY_PROTOCOL_VERSION,
            messageId: crypto.randomUUID(),
            agentId: 'server',
            timestamp: new Date().toISOString(),
            type: 'agent_error',
            payload: { code, message },
          })
        );
      } catch {}
    }
  }
}
