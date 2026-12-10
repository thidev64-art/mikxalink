import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  CheckCircle2,
  WarningIcon,
  RefreshIcon,
  ArrowRightIcon,
} from '@/components/icons';
import {
  infrastructureService,
  VerifyInvitationResponse,
} from '@/services/infrastructureService';
import { useAuthUser } from '@/hooks/useAuthUser';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';

export function AcceptInvitationPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const navigate = useNavigate();
  const { isSignedIn, user } = useAuthUser();

  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [verification, setVerification] = useState<VerifyInvitationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("Aucun jeton d'invitation fourni dans l'URL.");
      setLoading(false);
      return;
    }

    const checkToken = async () => {
      setVerifying(true);
      setError(null);
      try {
        const res = await infrastructureService.verifyInvitation(token);
        setVerification(res);
        if (!res.valid) {
          if (res.reason === 'already_used') {
            setError('Cette invitation a déjà été utilisée pour activer un compte vendeur.');
          } else if (res.reason === 'expired') {
            setError('Cette invitation a expiré. Veuillez contacter votre administrateur pour recevoir un nouveau lien.');
          } else if (res.reason === 'revoked') {
            setError('Cette invitation a été révoquée par votre administrateur.');
          } else if (res.reason === 'suspended') {
            setError('Ce compte vendeur est actuellement suspendu. Veuillez contacter votre administrateur.');
          } else {
            setError("Le jeton d'invitation est invalide.");
          }
        }
      } catch (err: any) {
        setError(err?.message || "Impossible de vérifier l'invitation.");
      } finally {
        setVerifying(false);
        setLoading(false);
      }
    };

    checkToken();
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    setAccepting(true);
    setError(null);
    try {
      await infrastructureService.acceptInvitation(token);
      setSuccess(true);
      setTimeout(() => {
        navigate('/vendor/dashboard');
      }, 2000);
    } catch (err: any) {
      setError(err?.message || "Échec de l'activation du compte.");
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center px-4">
        <div className="flex justify-center mb-5">
          <MikxaLinkLogo layout="vertical" size="md" theme="light" />
        </div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[#0B0B0E]">
          Invitation Partenaire Vendeur
        </h2>
        <p className="mt-1.5 text-xs text-[#4B505C]">
          Rejoignez le réseau MIKXALINK et commencez à distribuer des tickets Wi-Fi Hotspot.
        </p>
      </div>

      <div className="relative mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
        <Card className="p-6 sm:p-8 bg-white border border-surface-border shadow-floating rounded-[24px] space-y-6">
          {loading || verifying ? (
            <div className="text-center py-8 space-y-3">
              <RefreshIcon className="w-8 h-8 text-brand-cobalt animate-spin mx-auto" />
              <p className="text-xs text-ink-secondary font-medium">
                Vérification de votre invitation sécurisée...
              </p>
            </div>
          ) : error ? (
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-100">
                <WarningIcon className="w-6 h-6" />
              </div>
              <div className="text-center">
                <h3 className="text-sm font-bold text-ink-primary">Invitation non valide</h3>
                <p className="text-xs text-ink-secondary mt-1">{error}</p>
              </div>
              <div className="pt-2 text-center">
                <Link to="/login">
                  <Button variant="outline" size="sm" className="w-full text-xs rounded-full">
                    Retourner à la page de connexion
                  </Button>
                </Link>
              </div>
            </div>
          ) : success ? (
            <div className="text-center py-4 space-y-3">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="font-display text-base font-bold text-ink-primary">
                Compte activé avec succès !
              </h3>
              <p className="text-xs text-ink-secondary">
                Votre profil vendeur est désormais relié à votre compte. Redirection vers votre tableau de bord...
              </p>
            </div>
          ) : (
            verification?.vendor && (
              <div className="space-y-6">
                <div className="p-4 rounded-2xl bg-[#FFF4EB] border border-[#FBC9A2] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold text-[#C2550E] tracking-wider">
                      Fiche Vendeur Assignée
                    </span>
                    <Badge variant="orange" size="sm">Prêt à activer</Badge>
                  </div>
                  <div className="font-display text-sm font-extrabold text-ink-primary">
                    {verification.vendor.fullName}
                  </div>
                  {verification.vendor.businessName && (
                    <div className="text-xs text-ink-secondary font-medium">
                      Point / Commerce : {verification.vendor.businessName}
                    </div>
                  )}
                  {verification.vendor.email && (
                    <div className="text-xs text-ink-secondary font-mono">
                      Email : {verification.vendor.email}
                    </div>
                  )}
                  <div className="text-xs text-ink-secondary font-mono">
                    Tél : {verification.vendor.phone}
                  </div>
                </div>

                {isSignedIn ? (
                  <div className="space-y-3">
                    <div className="text-xs text-ink-secondary text-center">
                      Vous êtes connecté en tant que{' '}
                      <strong className="text-ink-primary">{user?.email || user?.fullName}</strong>.
                    </div>
                    <Button
                      variant="primary"
                      size="md"
                      onClick={handleAccept}
                      disabled={accepting}
                      className="w-full rounded-full font-bold text-sm py-2.5 flex items-center justify-center gap-2"
                    >
                      {accepting ? (
                        <>
                          <RefreshIcon className="w-4 h-4 animate-spin" />
                          <span>Liaison du compte en cours...</span>
                        </>
                      ) : (
                        <>
                          <span>Lier mon compte et continuer</span>
                          <ArrowRightIcon className="w-4 h-4" />
                        </>
                      )}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <p className="text-xs text-ink-secondary text-center leading-relaxed">
                      Pour finaliser l&apos;activation et accéder à vos lots de tickets Wi-Fi, veuillez vous connecter ou créer votre compte avec l&apos;adresse email associée.
                    </p>
                    <div className="space-y-2.5">
                      <Link
                        to={`/sign-up?redirect_url=${encodeURIComponent(`/accept-invitation?token=${token}`)}`}
                        className="block"
                      >
                        <Button variant="primary" className="w-full rounded-full font-bold text-xs">
                          Créer mon compte vendeur
                        </Button>
                      </Link>
                      <Link
                        to={`/login?redirect_url=${encodeURIComponent(`/accept-invitation?token=${token}`)}`}
                        className="block"
                      >
                        <Button variant="outline" className="w-full rounded-full text-xs">
                          J&apos;ai déjà un compte : Se connecter
                        </Button>
                      </Link>
                    </div>

                    {/* Raccourci environnement de développement local */}
                    {import.meta.env.DEV && (
                      <div className="pt-3 border-t border-surface-border text-center">
                        <button
                          type="button"
                          onClick={handleAccept}
                          disabled={accepting}
                          className="text-[11px] text-brand-cobalt hover:text-brand-cobalt-hover underline font-semibold cursor-pointer"
                        >
                          Tester l&apos;activation immédiate en mode développement local
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          )}
        </Card>
      </div>
    </div>
  );
}

export default AcceptInvitationPage;
