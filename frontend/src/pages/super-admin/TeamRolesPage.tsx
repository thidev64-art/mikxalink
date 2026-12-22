import React, { useCallback, useEffect, useState } from 'react';
import { Lock, ShieldCheck, UserCog, UserMinus } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { staffRoleService, StaffMember, StaffRole } from '@/services/staffRoleService';
import { useAuthUser } from '@/hooks/useAuthUser';

const ROLE_LABEL: Record<StaffRole, string> = {
  super_admin: 'Super admin',
  admin: 'Admin opérationnel',
};

const ROLE_HELP: Record<StaffRole, string> = {
  admin: 'Gère les ventes, lots, vendeurs, routeurs et zones. Ne peut pas nommer d’autres comptes.',
  super_admin: 'Tous les droits, y compris la supervision technique et la nomination des autres comptes.',
};

/** Équipe d'administration : seul un super admin nomme, change ou retire un admin. */
export function TeamRolesPage(): React.JSX.Element {
  const { user } = useAuthUser();
  const myEmail = (user?.email || '').trim().toLowerCase();
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('admin');
  const [saving, setSaving] = useState(false);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [toRevoke, setToRevoke] = useState<StaffMember | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMembers(await staffRoleService.list());
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Impossible de charger l’équipe.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = email.trim().toLowerCase();
    if (!target) return;
    setSaving(true);
    setFeedback(null);
    try {
      await staffRoleService.grant(target, role);
      setFeedback({
        type: 'success',
        message: `${target} est maintenant ${ROLE_LABEL[role].toLowerCase()}. Le rôle s’applique à sa prochaine action (adresse e-mail vérifiée obligatoire).`,
      });
      setEmail('');
      await load();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'La nomination a échoué.' });
    } finally {
      setSaving(false);
    }
  };

  const handleChange = async (m: StaffMember, next: StaffRole) => {
    setBusyEmail(m.email);
    setFeedback(null);
    try {
      await staffRoleService.grant(m.email, next);
      setFeedback({ type: 'success', message: `${m.email} est maintenant ${ROLE_LABEL[next].toLowerCase()}.` });
      await load();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Le changement de rôle a échoué.' });
    } finally {
      setBusyEmail(null);
    }
  };

  const handleRevoke = async () => {
    if (!toRevoke) return;
    const m = toRevoke;
    setBusyEmail(m.email);
    setFeedback(null);
    try {
      await staffRoleService.revoke(m.email);
      setFeedback({ type: 'success', message: `${m.email} n’a plus d’accès d’administration.` });
      setToRevoke(null);
      await load();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Le retrait a échoué.' });
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="team-roles-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader
          title="Équipe & rôles"
          description="Nommez les comptes admin opérationnel ou super admin. Seul un super admin peut le faire."
          breadcrumbs={[{ label: 'Accueil', href: '/super-admin/dashboard' }, { label: 'Sécurité' }, { label: 'Équipe & rôles' }]}
        />
        <RefreshButton onClick={load} loading={loading} className="self-start sm:self-auto" />
      </div>

      {feedback && <PageAlert variant={feedback.type} message={feedback.message} onClose={() => setFeedback(null)} />}

      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <UserCog className="w-5 h-5 text-slate-700" />
          <h2 className="text-base font-bold text-slate-900">Nommer un compte</h2>
        </div>
        <form onSubmit={handleGrant} className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-3 md:items-end">
          <Input
            label="Adresse e-mail du compte"
            type="email"
            placeholder="exemple@gmail.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            data-testid="team-email"
          />
          <label className="block">
            <span className="block text-sm font-medium text-slate-700 mb-1">Rôle</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as StaffRole)}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              data-testid="team-role"
            >
              <option value="admin">Admin opérationnel</option>
              <option value="super_admin">Super admin</option>
            </select>
          </label>
          <Button type="submit" isLoading={saving} disabled={!email.trim()} data-testid="team-grant">
            Nommer
          </Button>
        </form>
        <p className="text-xs text-slate-500">{ROLE_HELP[role]}</p>
        <p className="text-xs text-slate-500">
          La personne se connecte avec cette adresse (Google ou e-mail). Si elle n’a pas encore de compte, le rôle
          s’appliquera dès sa première connexion. Son adresse doit être vérifiée.
        </p>
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-slate-600" />
          <h2 className="text-sm font-bold text-slate-900">Comptes d’administration ({members.length})</h2>
        </div>
        {loading && members.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">Chargement…</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {members.map((m) => {
              const isMe = m.email === myEmail;
              const busy = busyEmail === m.email;
              return (
                <li key={m.email} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-3" data-testid="team-member">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {m.email} {isMe && <span className="text-xs font-normal text-slate-500">(vous)</span>}
                    </p>
                    <p className="text-xs text-slate-500">
                      {m.locked
                        ? 'Compte fondateur, défini dans la configuration du serveur'
                        : m.grantedByEmail
                        ? `Nommé par ${m.grantedByEmail}`
                        : 'Nommé depuis la plateforme'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {m.locked || isMe ? (
                      <>
                        <Badge variant={m.role === 'super_admin' ? 'warning' : 'default'}>{ROLE_LABEL[m.role]}</Badge>
                        <Lock className="w-4 h-4 text-slate-400" aria-label="Non modifiable" />
                      </>
                    ) : (
                      <>
                        <select
                          value={m.role}
                          disabled={busy}
                          onChange={(e) => handleChange(m, e.target.value as StaffRole)}
                          className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm"
                          aria-label={`Rôle de ${m.email}`}
                        >
                          <option value="admin">Admin opérationnel</option>
                          <option value="super_admin">Super admin</option>
                        </select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setToRevoke(m)}
                          className="text-rose-700 border-rose-200 hover:bg-rose-50"
                        >
                          <UserMinus className="w-3.5 h-3.5 mr-1" />
                          Retirer
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal
        isOpen={Boolean(toRevoke)}
        onClose={() => (busyEmail ? null : setToRevoke(null))}
        title="Retirer l’accès d’administration ?"
        description={toRevoke ? `${toRevoke.email} redeviendra un simple compte, sans accès à l’administration.` : ''}
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setToRevoke(null)} disabled={Boolean(busyEmail)}>
              Annuler
            </Button>
            <Button onClick={handleRevoke} isLoading={Boolean(busyEmail)} className="bg-rose-600 hover:bg-rose-700">
              Retirer l’accès
            </Button>
          </div>
        }
      >
        <p className="text-sm text-slate-600">Vous pourrez le renommer plus tard si besoin.</p>
      </Modal>
    </div>
  );
}

export default TeamRolesPage;
