/**
 * Équipe d'administration : comptes nommés admin opérationnel ou super admin.
 *
 * - Seul un super admin peut nommer, changer ou retirer un rôle.
 * - Les comptes fondateurs (SUPER_ADMIN_EMAILS / ADMIN_EMAILS de la configuration) sont affichés
 *   mais verrouillés : on ne peut pas les retirer depuis l'interface.
 * - Personne ne peut changer son propre rôle (évite de se retirer l'accès par erreur).
 * - Le rôle s'applique à l'adresse e-mail vérifiée du compte Clerk : on peut nommer quelqu'un
 *   avant même qu'il ait créé son compte.
 */
import * as admin from 'firebase-admin';
import { z } from 'zod';
import { getDb } from '../config/firebase';
import { env } from '../config/env';
import { IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { ExecutionContext } from './interfaces/context.interface';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError';

export type StaffRole = 'admin' | 'super_admin';

export interface StaffRoleEntity {
  /** Adresse e-mail en minuscules (sert aussi d'identifiant). */
  email: string;
  role: StaffRole;
  grantedById: string;
  grantedByEmail: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffMemberDto {
  email: string;
  role: StaffRole;
  /** Compte fondateur défini dans la configuration du serveur : non modifiable ici. */
  locked: boolean;
  grantedByEmail: string | null;
  updatedAt: string | null;
}

export interface IStaffRoleRepository {
  findByEmail(email: string): Promise<StaffRoleEntity | null>;
  list(): Promise<StaffRoleEntity[]>;
  upsert(entity: StaffRoleEntity): Promise<StaffRoleEntity>;
  delete(email: string): Promise<void>;
}

const toDate = (v: unknown): Date => {
  if (v instanceof Date) return v;
  if (v && typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  return new Date(String(v));
};

/** Identifiant de document Firestore sûr pour une adresse e-mail. */
const docIdFor = (email: string) => encodeURIComponent(email);

export class FirestoreStaffRoleRepository implements IStaffRoleRepository {
  constructor(private customDb?: admin.firestore.Firestore) {}

  private get collection(): admin.firestore.CollectionReference {
    return (this.customDb || getDb()).collection('staff_roles');
  }

  private map(data: admin.firestore.DocumentData): StaffRoleEntity {
    return {
      email: String(data.email),
      role: data.role === 'super_admin' ? 'super_admin' : 'admin',
      grantedById: String(data.grantedById || ''),
      grantedByEmail: data.grantedByEmail ?? null,
      createdAt: toDate(data.createdAt),
      updatedAt: toDate(data.updatedAt),
    };
  }

  async findByEmail(email: string): Promise<StaffRoleEntity | null> {
    const snap = await this.collection.doc(docIdFor(email)).get();
    return snap.exists ? this.map(snap.data()!) : null;
  }

  async list(): Promise<StaffRoleEntity[]> {
    const snap = await this.collection.limit(500).get();
    return snap.docs.map((d) => this.map(d.data()));
  }

  async upsert(entity: StaffRoleEntity): Promise<StaffRoleEntity> {
    await this.collection.doc(docIdFor(entity.email)).set(entity);
    return entity;
  }

  async delete(email: string): Promise<void> {
    await this.collection.doc(docIdFor(email)).delete();
  }
}

export class InMemoryStaffRoleRepository implements IStaffRoleRepository {
  private items = new Map<string, StaffRoleEntity>();
  async findByEmail(email: string) {
    return this.items.get(email) ?? null;
  }
  async list() {
    return Array.from(this.items.values());
  }
  async upsert(entity: StaffRoleEntity) {
    this.items.set(entity.email, { ...entity });
    return entity;
  }
  async delete(email: string) {
    this.items.delete(email);
  }
}

// -------------------------------------------------------------
// Lecture des rôles par le contrôle d'accès (cache court, vidé à chaque changement)
// -------------------------------------------------------------
const ROLE_CACHE_TTL_MS = 30_000;
let registryRepo: IStaffRoleRepository | null = null;
const roleCache = new Map<string, { role: StaffRole | null; at: number }>();

const getRegistryRepo = (): IStaffRoleRepository => {
  if (!registryRepo) registryRepo = new FirestoreStaffRoleRepository();
  return registryRepo;
};

/** Pour les tests : remplace le registre utilisé par le contrôle d'accès. */
export const setStaffRoleRepository = (repo: IStaffRoleRepository | null): void => {
  registryRepo = repo;
  roleCache.clear();
};

export const invalidateStaffRoleCache = (): void => roleCache.clear();

/** Rôle d'équipe nommé pour une adresse e-mail (null s'il n'y en a pas, ou si la base ne répond pas). */
export const resolveStaffRole = async (email: string | null | undefined): Promise<StaffRole | null> => {
  const key = (email || '').trim().toLowerCase();
  if (!key) return null;
  const hit = roleCache.get(key);
  if (hit && Date.now() - hit.at < ROLE_CACHE_TTL_MS) return hit.role;
  try {
    const entry = await getRegistryRepo().findByEmail(key);
    const role = entry?.role ?? null;
    roleCache.set(key, { role, at: Date.now() });
    return role;
  } catch {
    // Base injoignable : aucun droit d'administration accordé par défaut
    return hit?.role ?? null;
  }
};

const splitEmails = (raw: string | undefined) =>
  (raw || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/** Comptes fondateurs définis dans la configuration du serveur. */
export const founderRoles = (): Map<string, StaffRole> => {
  const supers = splitEmails(env.SUPER_ADMIN_EMAILS);
  const admins = splitEmails(env.ADMIN_EMAILS).filter((e) => !supers.includes(e));
  const map = new Map<string, StaffRole>();
  supers.forEach((e) => map.set(e, 'super_admin'));
  admins.forEach((e) => map.set(e, 'admin'));
  return map;
};

export const grantStaffRoleSchema = z.object({
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(254),
  role: z.enum(['admin', 'super_admin']),
});

export class StaffRoleService {
  constructor(
    private repo: IStaffRoleRepository,
    private auditLogRepo: IAuditLogRepository,
    /** Appelé après chaque changement (vidage des caches d'accès, nettoyage des métadonnées Clerk). */
    private onRoleChanged: (email: string) => Promise<void> = async () => undefined
  ) {}

  private requireSuperAdmin(context: ExecutionContext) {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul un super admin peut gérer les rôles de l’équipe.');
    }
  }

  private guardTarget(email: string, context: ExecutionContext) {
    if (founderRoles().has(email)) {
      throw new BadRequestError(
        'Ce compte fondateur est défini dans la configuration du serveur : il ne peut pas être modifié ici.'
      );
    }
    if ((context.actorEmail || '').trim().toLowerCase() === email) {
      throw new BadRequestError('Vous ne pouvez pas modifier votre propre rôle.');
    }
  }

  async list(context: ExecutionContext): Promise<StaffMemberDto[]> {
    this.requireSuperAdmin(context);
    const founders = founderRoles();
    const members: StaffMemberDto[] = Array.from(founders.entries()).map(([email, role]) => ({
      email,
      role,
      locked: true,
      grantedByEmail: null,
      updatedAt: null,
    }));
    for (const e of await this.repo.list()) {
      if (founders.has(e.email)) continue;
      members.push({
        email: e.email,
        role: e.role,
        locked: false,
        grantedByEmail: e.grantedByEmail,
        updatedAt: e.updatedAt.toISOString(),
      });
    }
    const rank = (m: StaffMemberDto) => (m.locked ? 0 : 1) * 10 + (m.role === 'super_admin' ? 0 : 1);
    return members.sort((a, b) => rank(a) - rank(b) || a.email.localeCompare(b.email));
  }

  async grant(input: unknown, context: ExecutionContext): Promise<StaffMemberDto> {
    this.requireSuperAdmin(context);
    const { email, role } = grantStaffRoleSchema.parse(input);
    this.guardTarget(email, context);
    const existing = await this.repo.findByEmail(email);
    const now = new Date();
    const saved = await this.repo.upsert({
      email,
      role,
      grantedById: context.actorId,
      grantedByEmail: context.actorEmail ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    invalidateStaffRoleCache();
    await this.onRoleChanged(email);
    await this.auditLogRepo.createLog({
      action: existing ? 'staff_role.change' : 'staff_role.grant',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'staff_roles',
      targetId: email,
      changes: { before: existing ? { role: existing.role } : null, after: { role } } as any,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    return {
      email: saved.email,
      role: saved.role,
      locked: false,
      grantedByEmail: saved.grantedByEmail,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async revoke(rawEmail: string, context: ExecutionContext): Promise<{ email: string; revoked: true }> {
    this.requireSuperAdmin(context);
    const email = String(rawEmail || '').trim().toLowerCase();
    this.guardTarget(email, context);
    const existing = await this.repo.findByEmail(email);
    if (!existing) throw new NotFoundError('Ce compte n’a pas de rôle d’administration.');
    await this.repo.delete(email);
    invalidateStaffRoleCache();
    await this.onRoleChanged(email);
    await this.auditLogRepo.createLog({
      action: 'staff_role.revoke',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'staff_roles',
      targetId: email,
      changes: { before: { role: existing.role }, after: null } as any,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    return { email, revoked: true };
  }
}
