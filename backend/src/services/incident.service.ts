import { IIncidentRepository, IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { IncidentEntity, IncidentStatus, IncidentCategory, IncidentSeverity } from '../domain/types';
import {
  createIncidentInputSchema,
  updateIncidentStatusInputSchema,
  assignIncidentInputSchema,
  closeIncidentInputSchema,
} from '../domain/schemas/incident.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export interface ListIncidentsFilters {
  status?: IncidentStatus;
  category?: IncidentCategory;
  severity?: IncidentSeverity;
  limit?: number;
}

export class IncidentService {
  constructor(
    private incidentRepo: IIncidentRepository,
    private auditLogRepo: IAuditLogRepository
  ) {}

  private requireAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seuls les administrateurs ont accès à la gestion des incidents');
    }
  }

  async listIncidents(
    filters: ListIncidentsFilters = {},
    context: ExecutionContext
  ): Promise<IncidentEntity[]> {
    this.requireAdmin(context);

    let incidents = await this.incidentRepo.findAll(filters.limit || 100);

    if (filters.status) {
      incidents = incidents.filter((i) => i.status === filters.status);
    }
    if (filters.category) {
      incidents = incidents.filter((i) => i.category === filters.category);
    }
    if (filters.severity) {
      incidents = incidents.filter((i) => i.severity === filters.severity);
    }

    return incidents.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async getIncidentById(id: string, context: ExecutionContext): Promise<IncidentEntity> {
    this.requireAdmin(context);
    const incident = await this.incidentRepo.findById(id);
    if (!incident) {
      throw new NotFoundError(`Incident introuvable avec l'identifiant ${id}`);
    }
    return incident;
  }

  async createIncident(input: unknown, context: ExecutionContext): Promise<IncidentEntity> {
    this.requireAdmin(context);
    const validated = createIncidentInputSchema.parse(input);

    const incidentId = generateEntityId('INC');

    const newIncident = await this.incidentRepo.create(
      {
        title: validated.title,
        description: validated.description,
        category: validated.category,
        severity: validated.severity,
        status: 'open',
        source: validated.source,
        assignedTo: null,
        assignedAt: null,
        resolutionNotes: null,
        resolvedAt: null,
        closedAt: null,
      },
      incidentId
    );

    await this.auditLogRepo.createLog({
      action: 'incident.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'incidents',
      targetId: incidentId,
      changes: { after: newIncident as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newIncident;
  }

  async assignIncident(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<IncidentEntity> {
    this.requireAdmin(context);
    const validated = assignIncidentInputSchema.parse(input);

    const existing = await this.getIncidentById(id, context);

    const updated = await this.incidentRepo.update(id, {
      assignedTo: validated.assignedTo,
      assignedAt: new Date().toISOString(),
      status: existing.status === 'open' ? 'investigating' : existing.status,
    });

    await this.auditLogRepo.createLog({
      action: 'incident.assign',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'incidents',
      targetId: id,
      changes: {
        after: {
          assignedTo: validated.assignedTo,
          status: updated.status,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async updateStatus(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<IncidentEntity> {
    this.requireAdmin(context);
    const validated = updateIncidentStatusInputSchema.parse(input);

    const existing = await this.getIncidentById(id, context);

    const patch: Partial<IncidentEntity> = {
      status: validated.status,
    };

    if (validated.resolutionNotes) {
      patch.resolutionNotes = validated.resolutionNotes;
    }

    if (validated.status === 'resolved' && !existing.resolvedAt) {
      patch.resolvedAt = new Date().toISOString();
    }
    if (validated.status === 'closed' && !existing.closedAt) {
      patch.closedAt = new Date().toISOString();
    }

    const updated = await this.incidentRepo.update(id, patch);

    await this.auditLogRepo.createLog({
      action: 'incident.status_update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'incidents',
      targetId: id,
      changes: {
        before: { status: existing.status },
        after: {
          status: updated.status,
          resolutionNotes: validated.resolutionNotes,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async closeIncident(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<IncidentEntity> {
    this.requireAdmin(context);
    const validated = closeIncidentInputSchema.parse(input);

    const existing = await this.getIncidentById(id, context);

    const closedAt = new Date().toISOString();
    const updated = await this.incidentRepo.update(id, {
      status: 'closed',
      resolutionNotes: validated.resolutionNotes,
      resolvedAt: existing.resolvedAt || closedAt,
      closedAt,
    });

    await this.auditLogRepo.createLog({
      action: 'incident.close',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'incidents',
      targetId: id,
      changes: {
        after: {
          closedAt,
          resolutionNotes: validated.resolutionNotes,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }
}
