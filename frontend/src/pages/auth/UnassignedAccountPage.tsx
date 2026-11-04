import React, { useState } from 'react';
import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useNavigate } from 'react-router-dom';
import { useAuthUser } from '@/hooks/useAuthUser';
import {
  WarningIcon,
  RefreshIcon,
  ArrowRightIcon,
  VendorIcon,
} from '@/components/icons';

export function UnassignedAccountPage(): React.JSX.Element {
  const { user, signOut } = useAuthUser();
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
    <div className="min-h-screen bg-slate-950 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-yellow-400 text-slate-950 font-black text-2xl shadow-lg mb-4">
          TW
        </div>
        <h2 className="text-2xl font-black tracking-tight text-white">
          Bienvenue sur TikWiFi
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Plateforme de gestion commerciale et automatisation de vente Wi-Fi Hotspot.
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-lg px-4 sm:px-0">
        <Card className="p-6 sm:p-8 bg-white border border-slate-200 shadow-xl rounded-2xl space-y-6">
          {/* En-tête statut */}
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
              <WarningIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="inline-block mb-1.5">
                <Badge variant="outline" size="sm" className="bg-amber-50 text-amber-800 border-amber-200 font-semibold">
                  Compte en attente d'affectation
                </Badge>
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                Bonjour, {user?.fullName || user?.email}
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Votre compte est authentifié avec succès via Clerk, mais aucun rôle opérationnel ne lui est encore assigné.
              </p>
            </div>
          </div>

          {/* Explication de sécurité */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
            <div className="font-semibold text-slate-800">
              Pourquoi cette étape ?
            </div>
            <p className="leading-relaxed">
              Pour des raisons de sécurité commerciale, l'accès aux espaces <strong>Super Admin</strong>, <strong>Admin Opérationnel</strong> et <strong>Vendeur Partenaire</strong> requiert une habilitation préalable par l'administrateur de votre réseau TikWiFi.
            </p>
          </div>

          {/* Formulaire de liaison par jeton d'invitation */}
          <div className="p-4 rounded-xl border border-yellow-200 bg-yellow-50/50 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <VendorIcon className="w-4 h-4 text-yellow-600" />
              <span>Vous êtes un vendeur partenaire ?</span>
            </div>
            <p className="text-xs text-slate-600">
              Si votre administrateur vous a transmis un code ou un jeton d'invitation, saisissez-le ci-dessous pour lier immédiatement votre compte à votre point de vente.
            </p>
            <form onSubmit={handleValidateInvitation} className="space-y-2 pt-1">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Collez votre code d'invitation ici..."
                  value={invitationToken}
                  onChange={(e) => setInvitationToken(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
                />
                <Button
                  type="submit"
                  disabled={!invitationToken.trim()}
                  size="sm"
                  className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs shrink-0"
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
              className="flex-1 text-xs justify-center"
            >
              <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
              Actualiser mon statut
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={signOut}
              className="flex-1 text-xs justify-center bg-slate-100 hover:bg-slate-200 text-slate-700"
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

