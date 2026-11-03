import { UserRole } from '../../domain/types';

export interface ExecutionContext {
  actorId: string;
  actorRole: UserRole;
  actorEmail?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}
