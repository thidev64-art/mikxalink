import { UserRole } from '../../domain/types';

export interface ExecutionContext {
  actorId: string;
  actorRole: UserRole;
  ipAddress?: string | null;
  userAgent?: string | null;
}
