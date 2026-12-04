import crypto from 'node:crypto';
import { IGatewayAgentRepository } from '../repositories/interfaces/gateway-agent.repository.interface';
import { IRouterRepository } from '../repositories/interfaces/repository.interfaces';
import { GatewayConnectionManager } from './gateway-connection-manager';
import { GatewayAuthService } from './gateway-auth.service';
import { GatewayAgentEntity } from '../domain/types';
import {
  CreateGatewayAgentDto,
  createGatewayAgentSchema,
} from '../domain/schemas/gateway-admin.schema';
import { NotFoundError, BadRequestError, ForbiddenError } from '../errors/AppError';

export interface SanitizedGatewayAgent {
  id: string;
  name: string;
  status: string;
  assignedRouterIds: string[];
  secretHash: string;
  secondarySecretHash: string | null;
  version: string | null;
  osInfo: string | null;
  ipAddress: string | null;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  notes?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface AgentCreationResult {
  agent: SanitizedGatewayAgent;
  rawSecretKey: string;
  warning: string;
}

export interface SecretRotationResult {
  agentId: string;
  newRawSecretKey: string;
  warning: string;
}

export class GatewayProvisioningService {
  constructor(
    private readonly agentRepo: IGatewayAgentRepository,
    private readonly routerRepo?: IRouterRepository,
    private readonly connectionManager?: GatewayConnectionManager,
    private readonly masterKeyHexOverride?: string
  ) {}

  /**
   * Crée un nouvel agent passerelle et génère son secret d'authentification cryptographiquement robuste.
   * La clé secrète brute n'est retournée QU'UNE SEULE FOIS et n'est jamais stockée en clair.
   */
  async createAgent(
    input: CreateGatewayAgentDto,
    adminUserId: string
  ): Promise<AgentCreationResult> {
    const validated = createGatewayAgentSchema.parse(input);

    // 1. Validation de l'existence des routeurs assignés si le repository est disponible
    if (this.routerRepo && validated.assignedRouterIds.length > 0) {
      for (const routerId of validated.assignedRouterIds) {
        // En environnement non-production ou staging, autoriser les routeurs synthétiques de test
        if (
          routerId.startsWith('RTR-STAGING-') &&
          (process.env.APP_ENV === 'staging' || process.env.NODE_ENV !== 'production')
        ) {
          continue;
        }
        const router = await this.routerRepo.findById(routerId);
        if (!router) {
          throw new BadRequestError(
            `Le routeur "${routerId}" assigné à l'agent n'existe pas dans le système`
          );
        }
      }
    }

    // 2. Génération cryptographique de l'agentId (ex: AGT-a1b2c3d4e5f6)
    const agentId = `AGT-${crypto.randomBytes(6).toString('hex').toLowerCase()}`;

    // 3. Génération cryptographique robuste du secret (256 bits d'entropie)
    const rawSecretKey = crypto.randomBytes(32).toString('hex');

    // 4. Chiffrement AES-256-GCM et hachage SHA-256 pour stockage au repos
    const secrets = GatewayAuthService.provisionAgentSecrets(
      rawSecretKey,
      this.masterKeyHexOverride
    );

    const now = new Date();
    const newAgent: GatewayAgentEntity = {
      id: agentId,
      name: validated.name,
      status: 'active',
      secretHash: secrets.secretHash,
      secretEncrypted: secrets.secretEncrypted,
      secondarySecretEncrypted: null,
      secondarySecretHash: null,
      assignedRouterIds: validated.assignedRouterIds,
      notes: validated.notes || null,
      version: null,
      osInfo: null,
      ipAddress: null,
      lastSeenAt: null,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.agentRepo.create(newAgent);

    // Audit administratif sans données sensibles
    // eslint-disable-next-line no-console
    console.log(
      `[GatewayProvisioning] Nouvel agent passerelle créé : "${agentId}" (${validated.name}) par admin "${adminUserId}" avec ${validated.assignedRouterIds.length} routeur(s) assigné(s)`
    );

    return {
      agent: this.sanitizeAgent(newAgent),
      rawSecretKey,
      warning:
        'Conservez précieusement cette clé secrète. Elle ne pourra plus jamais être affichée ou récupérée par le serveur.',
    };
  }

  /**
   * Effectue la rotation du secret d'un agent actif sans interruption de service.
   * L'ancienne clé est basculée en clé secondaire temporaire.
   */
  async rotateSecret(agentId: string, adminUserId: string): Promise<SecretRotationResult> {
    const agent = await this.agentRepo.findById(agentId);
    if (!agent) {
      throw new NotFoundError(`Agent passerelle introuvable : "${agentId}"`);
    }

    if (agent.status === 'revoked') {
      throw new ForbiddenError(
        `Impossible d'effectuer une rotation de secret pour l'agent révoqué "${agentId}"`
      );
    }

    // Génération d'une nouvelle clé secrète de 256 bits
    const newRawSecretKey = crypto.randomBytes(32).toString('hex');

    // Rotation du secret dans l'entité
    const rotationPatch = GatewayAuthService.rotateAgentSecret(
      agent,
      newRawSecretKey,
      this.masterKeyHexOverride
    );

    await this.agentRepo.update(agentId, rotationPatch);

    // Audit administratif sans clé secrète
    // eslint-disable-next-line no-console
    console.log(
      `[GatewayProvisioning] Rotation du secret d'authentification pour l'agent "${agentId}" effectuée par admin "${adminUserId}"`
    );

    return {
      agentId,
      newRawSecretKey,
      warning:
        'Nouvelle clé secrète générée. L\'ancienne clé reste temporairement acceptée pour la transition.',
    };
  }

  /**
   * Révoque immédiatement un agent, interrompt sa session WebSocket et libère ses baux de routeurs.
   */
  async revokeAgent(
    agentId: string,
    adminUserId: string,
    reason?: string
  ): Promise<SanitizedGatewayAgent> {
    const agent = await this.agentRepo.findById(agentId);
    if (!agent) {
      throw new NotFoundError(`Agent passerelle introuvable : "${agentId}"`);
    }

    const updatedNotes = reason
      ? `${agent.notes || ''} [Révocation le ${new Date().toISOString()} par ${adminUserId} : ${reason}]`.trim()
      : agent.notes;

    await this.agentRepo.update(agentId, {
      status: 'revoked',
      revokedAt: new Date(),
      notes: updatedNotes,
    });

    if (this.connectionManager) {
      await this.connectionManager.revokeAgent(agentId);
    }

    // eslint-disable-next-line no-console
    console.log(
      `[GatewayProvisioning] Agent passerelle "${agentId}" révoqué par admin "${adminUserId}" (motif: ${reason || 'aucun'})`
    );

    const refreshed = await this.agentRepo.findById(agentId);
    return this.sanitizeAgent(refreshed || { ...agent, status: 'revoked', revokedAt: new Date() });
  }

  /**
   * Consulte la fiche d'un agent sans révéler les clés chiffrées au repos.
   */
  async getAgent(agentId: string): Promise<SanitizedGatewayAgent> {
    const agent = await this.agentRepo.findById(agentId);
    if (!agent) {
      throw new NotFoundError(`Agent passerelle introuvable : "${agentId}"`);
    }
    return this.sanitizeAgent(agent);
  }

  /**
   * Liste l'ensemble des agents enregistrés.
   */
  async listAgents(): Promise<SanitizedGatewayAgent[]> {
    const agents = await this.agentRepo.list();
    return agents.map((a) => this.sanitizeAgent(a));
  }

  /**
   * Supprime toute trace de secret chiffré avant exposition API.
   */
  private sanitizeAgent(agent: GatewayAgentEntity): SanitizedGatewayAgent {
    return {
      id: agent.id,
      name: agent.name,
      status: agent.status,
      assignedRouterIds: agent.assignedRouterIds || [],
      secretHash: agent.secretHash,
      secondarySecretHash: agent.secondarySecretHash || null,
      version: agent.version,
      osInfo: agent.osInfo,
      ipAddress: agent.ipAddress,
      lastSeenAt: agent.lastSeenAt,
      revokedAt: agent.revokedAt,
      notes: agent.notes,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    };
  }
}

