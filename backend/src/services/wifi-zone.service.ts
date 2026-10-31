import { IWifiZoneRepository, IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { WifiZoneEntity } from '../domain/types';
import {
  createWifiZoneSchema,
  updateWifiZoneSchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export class WifiZoneService {
  constructor(
    private zoneRepo: IWifiZoneRepository,
    private auditLogRepo: IAuditLogRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à gérer les zones Wi-Fi');
    }
  }

  async createZone(input: unknown, context: ExecutionContext): Promise<WifiZoneEntity> {
    this.requireSuperAdmin(context);
    const validated = createWifiZoneSchema.parse(input);

    const zoneId = generateEntityId('ZON');
    const newZone = await this.zoneRepo.create(
      {
        ...validated,
        description: validated.description ?? null,
      },
      zoneId
    );

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: newZone.id,
      changes: { after: newZone as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newZone;
  }

  async updateZone(id: string, input: unknown, context: ExecutionContext): Promise<WifiZoneEntity> {
    this.requireSuperAdmin(context);
    const validated = updateWifiZoneSchema.parse(input);

    const existing = await this.zoneRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }

    const updated = await this.zoneRepo.update(id, validated);

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: id,
      changes: {
        before: existing as unknown as Record<string, unknown>,
        after: updated as unknown as Record<string, unknown>,
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async getZoneById(id: string): Promise<WifiZoneEntity> {
    const zone = await this.zoneRepo.findById(id);
    if (!zone) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }
    return zone;
  }

  async listActiveZones(): Promise<WifiZoneEntity[]> {
    return this.zoneRepo.findActive();
  }

  async listAllZones(context: ExecutionContext): Promise<WifiZoneEntity[]> {
    this.requireSuperAdmin(context);
    return this.zoneRepo.findAll(200);
  }
}
