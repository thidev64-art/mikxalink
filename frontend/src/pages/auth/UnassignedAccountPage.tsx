import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useNavigate } from 'react-router-dom';
import { useAuthUser } from '@/hooks/useAuthUser';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';
import {
  WarningIcon,
  RefreshIcon,
  ArrowRightIcon,
  VendorIcon,
} from '@/components/icons';

export function UnassignedAccountPage(): React.JSX.Element {
  const { user, role, isSignedIn, isLoaded, signOut } = useAuthUser();
  const navigate = useNavigate();
  const [invitationToken, setInvitationToken] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Redirection automatique immédiate si le compte possède ou acquiert un rôle opérationnel
  useEffect(() => {
    if (isLoaded && isSignedIn && role) {
      if (role === 'super_admin') {
        navigate('/super-admin/dashboard', { replace: true });
      } else if (role === 'admin') {
        navigate('/admin/dashboard', { replace: true });
      } else if (role === 'vendor') {
        navigate('/vendor/dashboard', { replace: true });
      }
    }
  }, [isLoaded, isSignedIn, role, navigate]);

  const handleValidateInvitation = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanToken = invitationToken.trim();
    if (!cleanToken) return;
    navigate(`/accept-invitation?token=${encodeURIComponent(cleanToken)}`);
  };

  const handleRefreshStatus = () => {
    setRefreshing(true);
    window.location.reload();
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center px-4">
        <div className="flex justify-center mb-5">
          <MikxaLinkLogo layout="vertical" size="md" theme="light" />
        </div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[#0B0B0E]">
          Bienvenue sur MIKXALINK
        </h2>
        <p className="mt-1.5 text-xs text-[#4B505C]">
          Plateforme de gestion commerciale et automatisation de vente Wi-Fi Hotspot.
        </p>
      </div>

      <div className="relative mt-8 sm:mx-auto sm:w-full sm:max-w-lg px-4 sm:px-0">
        <Card className="p-6 sm:p-8 bg-white border border-surface-border shadow-floating rounded-[24px] space-y-6">
          {/* En-tête statut */}
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200/70 flex items-center justify-center mx-auto">
              <WarningIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="inline-block mb-1.5">
                <Badge variant="warning" size="sm" dot>
                  Compte en attente d&apos;affectation
                </Badge>
              </div>
              <h3 className="font-display text-lg font-extrabold text-ink-primary">
                Bonjour, {user?.fullName || user?.email}
              </h3>
              <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                Votre compte est authentifié avec succès via Clerk, mais aucun rôle opérationnel ne lui est encore assigné.
              </p>
            </div>
          </div>

          {/* Explication de sécurité */}
          <div className="p-4 rounded-2xl bg-surface-canvas border border-surface-border text-xs text-ink-secondary space-y-1.5">
            <div className="font-bold text-ink-primary">
              Pourquoi cette étape ?
            </div>
            <p className="leading-relaxed">
              Pour des raisons de sécurité commerciale, l&apos;accès aux espaces <strong>Super Admin</strong>, <strong>Admin Opérationnel</strong> et <strong>Vendeur Partenaire</strong> requiert une habilitation préalable par l&apos;administrateur de votre réseau MIKXALINK.
            </p>
          </div>

          {/* Formulaire de liaison par jeton d'invitation */}
          <div className="p-4 rounded-2xl border border-[#FBC9A2] bg-[#FFF4EB] space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#171717]">
              <VendorIcon className="w-4 h-4 text-[#F07824]" />
              <span>Vous êtes un vendeur partenaire ?</span>
            </div>
            <p className="text-xs text-ink-secondary">
              Si votre administrateur vous a transmis un code ou un jeton d&apos;invitation, saisissez-le ci-dessous pour lier immédiatement votre compte à votre point de vente.
            </p>
            <form onSubmit={handleValidateInvitation} className="space-y-2 pt-1">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Collez votre code d'invitation ici..."
                  value={invitationToken}
                  onChange={(e) => setInvitationToken(e.target.value)}
                  className="flex-1 px-3.5 py-2 text-xs rounded-xl border border-surface-border focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 focus:border-brand-cobalt bg-white text-ink-primary"
                />
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!invitationToken.trim()}
                  size="sm"
                  className="rounded-xl font-bold text-xs shrink-0"
                >
                  <span>Lier</span>
                  <ArrowRightIcon className="w-3.5 h-3.5 ml-1" />
                </Button>
              </div>
            </form>
          </div>

          {/* Actions */}
          <div className="pt-2 flex flex-col sm:flex-row gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshStatus}
              disabled={refreshing}
              className="flex-1 text-xs justify-center rounded-full"
            >
              <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
              Actualiser mon statut
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={signOut}
              className="flex-1 text-xs justify-center rounded-full"
            >
              Se déconnecter
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

export default UnassignedAccountPage;
