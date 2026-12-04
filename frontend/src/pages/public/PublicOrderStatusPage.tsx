import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Wifi,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  Clock,
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  KeyRound,
  ArrowLeft,
  ArrowRight,
  LogIn,
  ServerCog,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  publicBuyService,
  PublicOrderStatusDto,
  PublicOrderTicketDeliveryDto,
  PublicDeliveredTicketCredentialsDto,
  PublicOrderStatus,
  formatPriceXOF,
  formatPlanDuration,
  formatDataLimit,
} from '@/services/publicBuyService';
import { ApiError } from '@/services/apiClient';

interface StatusMeta {
  label: string;
  badgeVariant: 'yellow' | 'black' | 'default' | 'success' | 'warning' | 'error';
  description: string;
}

const ORDER_STATUS_META: Record<PublicOrderStatus, StatusMeta> = {
  pending_payment: {
    label: 'En attente de paiement',
    badgeVariant: 'warning',
    description:
      "Votre commande est enregistrée et attend son règlement. Vous disposez de 15 minutes après la création pour finaliser le paiement.",
  },
  payment_processing: {
    label: 'Paiement en cours de confirmation',
    badgeVariant: 'warning',
    description:
      'Votre session de paiement est active. Nous attendons la confirmation sécurisée du serveur.',
  },
  paid: {
    label: 'Paiement confirmé • Préparation du ticket',
    badgeVariant: 'yellow',
    description:
      'Votre paiement a été validé ! Votre ticket Wi-Fi est en cours de génération et de synchronisation avec le routeur.',
  },
  ticket_provisioning: {
    label: 'Activation du ticket en cours',
    badgeVariant: 'yellow',
    description:
      'Votre ticket est en cours de préparation et de synchronisation sur le routeur Wi-Fi MikroTik. Veuillez patienter quelques instants...',
  },
  completed: {
    label: 'Ticket Wi-Fi prêt et activé',
    badgeVariant: 'success',
    description:
      'Votre ticket Wi-Fi est synchronisé et actif sur le point d’accès Hotspot. Vous pouvez vous connecter immédiatement.',
  },
  expired: {
    label: 'Commande expirée',
    badgeVariant: 'error',
    description:
      "Le délai de règlement de 15 minutes est dépassé. Aucun montant n'a été débité pour cette commande.",
  },
  cancelled: {
    label: 'Commande annulée',
    badgeVariant: 'default',
    description: 'Cette commande a été annulée et ne peut plus être traitée.',
  },
  failed: {
    label: 'Échec du paiement',
    badgeVariant: 'error',
    description:
      "Le paiement de cette commande n'a pas pu aboutir. Vous pouvez relancer un nouvel achat.",
  },
};

export function PublicOrderStatusPage(): React.JSX.Element {
  const { reference } = useParams<{ reference: string }>();
  const navigate = useNavigate();

  const orderReference = reference?.trim() || '';
  const [secretToken, setSecretToken] = useState<string | null>(() =>
    orderReference ? publicBuyService.getOrderToken(orderReference) : null
  );
  const [manualTokenInput, setManualTokenInput] = useState<string>('');

  const [statusData, setStatusData] = useState<PublicOrderStatusDto | null>(null);
  const [deliveryData, setDeliveryData] = useState<PublicOrderTicketDeliveryDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ticketFetchError, setTicketFetchError] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<'code' | 'username' | 'password' | null>(null);

  const isMountedRef = useRef<boolean>(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Re-synchroniser le token depuis la session éphémère si la référence change
  useEffect(() => {
    if (orderReference) {
      const savedToken = publicBuyService.getOrderToken(orderReference);
      if (savedToken) {
        setSecretToken(savedToken);
      }
    }
  }, [orderReference]);

  // Récupération de l'état et, si completed, du ticket via l'endpoint dédié
  const fetchOrderAndTicket = useCallback(
    async (isBackgroundPoll = false) => {
      if (!orderReference) {
        setLoading(false);
        setErrorStatus(404);
        setErrorMessage('Référence de commande manquante.');
        return;
      }

      if (!secretToken) {
        setLoading(false);
        setErrorStatus(403);
        setErrorMessage(
          'Accès refusé : jeton de possession absent de cette session. Pour votre sécurité, seul le navigateur ayant créé la commande peut afficher le ticket.'
        );
        return;
      }

      if (!isBackgroundPoll) {
        setRefreshing(true);
      }
      setErrorMessage(null);
      setErrorStatus(null);

      try {
        // 1. Appel GET /api/v1/public/orders/:reference/status
        const currentStatus = await publicBuyService.getOrderStatus(orderReference, secretToken);
        if (!isMountedRef.current) return;
        setStatusData(currentStatus);

        // 2. Appel GET /api/v1/public/orders/:reference/ticket lorsque le paiement est confirmé ou terminé
        if (
          currentStatus.status === 'completed' ||
          currentStatus.status === 'paid' ||
          currentStatus.status === 'ticket_provisioning'
        ) {
          try {
            const ticketResult = await publicBuyService.getOrderTicket(
              orderReference,
              secretToken
            );
            if (!isMountedRef.current) return;
            setDeliveryData(ticketResult);
            setTicketFetchError(null);
          } catch (ticketErr: unknown) {
            if (!isMountedRef.current) return;
            const msg =
              ticketErr instanceof Error
                ? ticketErr.message
                : 'Impossible de récupérer le ticket pour le moment.';
            setTicketFetchError(msg);
          }
        } else {
          setDeliveryData(null);
        }
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        if (err instanceof ApiError) {
          setErrorStatus(err.statusCode);
          setErrorMessage(err.message);
        } else {
          setErrorStatus(0);
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Erreur lors de la consultation de votre commande.'
          );
        }
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [orderReference, secretToken]
  );

  useEffect(() => {
    fetchOrderAndTicket(false);
  }, [fetchOrderAndTicket]);

  // Polling automatique tant que la commande est en cours de traitement / synchronisation MikroTik
  useEffect(() => {
    if (!statusData || errorStatus) return;

    const shouldPoll =
      statusData.status === 'pending_payment' ||
      statusData.status === 'payment_processing' ||
      statusData.status === 'paid' ||
      statusData.status === 'ticket_provisioning' ||
      (statusData.status === 'completed' && !deliveryData?.ready);

    if (!shouldPoll) return;

    const timer = setInterval(() => {
      fetchOrderAndTicket(true);
    }, 2500);

    return () => clearInterval(timer);
  }, [statusData, deliveryData?.ready, errorStatus, fetchOrderAndTicket]);

  const handleCopy = async (value: string, field: 'code' | 'username' | 'password') => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = value;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopiedField(field);
      setTimeout(() => {
        if (isMountedRef.current) {
          setCopiedField((prev) => (prev === field ? null : prev));
        }
      }, 2200);
    } catch {
      // Ignorer si le navigateur bloque le presse-papiers
    }
  };

  const handleManualTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualTokenInput.trim();
    if (!trimmed || !orderReference) return;
    publicBuyService.setOrderToken(orderReference, trimmed);
    setSecretToken(trimmed);
    setLoading(true);
  };

  // RÈGLE ABSOLUE (Section 2 & 3.D) :
  // Les identifiants ne sont affichés QUE si le statut est 'completed' ET la livraison est confirmée ('delivered' / ready === true)
  const deliveredTicket: PublicDeliveredTicketCredentialsDto | null =
    statusData?.status === 'completed' &&
    deliveryData?.ready === true &&
    deliveryData?.deliveryStatus === 'delivered' &&
    deliveryData?.ticket
      ? deliveryData.ticket
      : null;

  // 1. Chargement initial
  if (loading) {
    return (
      <Card
        role="status"
        data-testid="order-status-loading"
        className="p-8 text-center space-y-3"
      >
        <RefreshCw className="w-6 h-6 animate-spin text-amber-500 mx-auto" />
        <p className="text-sm font-medium text-slate-600">
          Vérification sécurisée de votre commande {orderReference}...
        </p>
      </Card>
    );
  }

  // 2. Erreur 403 (jeton manquant) ou 404 (commande introuvable / jeton invalide) ou erreur réseau
  if (errorMessage) {
    const isForbiddenOrMissingToken = errorStatus === 403;
    const isNotFound = errorStatus === 404;

    return (
      <Card
        role="alert"
        data-testid={`order-error-${errorStatus || 'network'}`}
        className="p-6 space-y-5 border-rose-200 bg-white"
      >
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            {isForbiddenOrMissingToken ? (
              <KeyRound className="w-6 h-6" />
            ) : (
              <AlertCircle className="w-6 h-6" />
            )}
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            {isForbiddenOrMissingToken
              ? 'Jeton de commande requis (403)'
              : isNotFound
              ? 'Commande introuvable ou jeton invalide (404)'
              : 'Erreur de connexion'}
          </h1>
          <p className="text-sm text-rose-700 max-w-md mx-auto">{errorMessage}</p>
        </div>

        {(isForbiddenOrMissingToken || isNotFound) && (
          <form
            onSubmit={handleManualTokenSubmit}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
          >
            <Input
              id="order-token-recovery"
              label="Vous disposez de votre clé de récupération de commande ?"
              type="password"
              placeholder="Collez votre jeton de possession X-Order-Token"
              value={manualTokenInput}
              onChange={(e) => setManualTokenInput(e.target.value)}
              data-testid="order-recovery-token-input"
            />
            <Button
              type="submit"
              variant="black"
              size="sm"
              disabled={!manualTokenInput.trim()}
              data-testid="order-recovery-submit-btn"
            >
              Déverrouiller ma commande
            </Button>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button
            variant="outline"
            size="md"
            onClick={() => navigate('/buy')}
            leftIcon={<ArrowLeft className="w-4 h-4" />}
          >
            Retour au catalogue
          </Button>
          {secretToken && (
            <Button
              variant="primary"
              size="md"
              onClick={() => fetchOrderAndTicket(false)}
              leftIcon={<RefreshCw className="w-4 h-4" />}
              data-testid="order-error-retry-btn"
            >
              Réessayer
            </Button>
          )}
        </div>
      </Card>
    );
  }

  if (!statusData) {
    return <></>;
  }

  const currentMeta = ORDER_STATUS_META[statusData.status] || ORDER_STATUS_META.pending_payment;

  return (
    <div className="space-y-5" data-testid="order-status-page">
      {/* Barre supérieure : référence + bouton d'actualisation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">Commande :</span>
          <span
            className="font-mono font-bold text-sm text-tikwifi-black bg-white px-2.5 py-1 rounded-lg border border-slate-200"
            data-testid="order-reference-badge"
          >
            {statusData.orderReference}
          </span>
        </div>

        <Button
          variant="ghost"
          size="sm"
          isLoading={refreshing}
          onClick={() => fetchOrderAndTicket(false)}
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          data-testid="order-refresh-btn"
        >
          Actualiser
        </Button>
      </div>

      {/* Carte d'état principal de la commande */}
      <Card
        className="p-5 sm:p-6 space-y-4"
        data-testid={`order-state-${statusData.status}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <Badge
              variant={currentMeta.badgeVariant}
              size="md"
              data-testid="order-status-badge"
            >
              {currentMeta.label}
            </Badge>
            <h1 className="text-lg sm:text-xl font-extrabold text-tikwifi-black pt-1">
              {statusData.planName}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600">{currentMeta.description}</p>
          </div>

          <div className="text-right bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80 shrink-0">
            <span className="text-[11px] text-slate-500 block">Montant</span>
            <span className="text-lg font-black text-tikwifi-black">
              {formatPriceXOF(statusData.amountXOF)}
            </span>
            <span className="block text-[11px] text-slate-500">
              {formatPlanDuration(statusData.durationMinutes)}
            </span>
          </div>
        </div>

        {/* CAS 1 : pending_payment */}
        {statusData.status === 'pending_payment' && (
          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-800 font-medium">
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Votre commande est prête à être réglée.</span>
            </div>
            <Button
              variant="primary"
              size="md"
              onClick={() => navigate('/buy/payment')}
              rightIcon={<ArrowRight className="w-4 h-4" />}
              data-testid="go-to-payment-btn"
            >
              Procéder au paiement
            </Button>
          </div>
        )}

        {/* CAS 2 : payment_processing */}
        {statusData.status === 'payment_processing' && (
          <div
            role="status"
            data-testid="state-payment-processing"
            className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-600 shrink-0" />
              <div className="text-xs sm:text-sm text-amber-900">
                <p className="font-bold">Vérification du paiement en cours...</p>
                <p className="text-xs text-amber-800">
                  La page se met à jour automatiquement dès réception de la confirmation serveur.
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/buy/payment')}
              leftIcon={<CreditCard className="w-4 h-4" />}
            >
              Page de paiement
            </Button>
          </div>
        )}

        {/* CAS 3 : paid / ticket_provisioning (ou completed mais synchronisation pas encore confirmée) */}
        {(statusData.status === 'paid' ||
          statusData.status === 'ticket_provisioning' ||
          (statusData.status === 'completed' && !deliveredTicket)) && (
          <div
            role="status"
            aria-live="polite"
            data-testid="state-ticket-provisioning"
            className="p-5 rounded-2xl bg-amber-50 border border-amber-300 space-y-3"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-tikwifi-yellow text-tikwifi-black flex items-center justify-center shrink-0">
                <ServerCog className="w-5 h-5 animate-spin" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm sm:text-base font-bold text-tikwifi-black">
                  Votre ticket Wi-Fi est en cours de préparation
                </h2>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                  {deliveryData?.message ||
                    'Paiement confirmé ! Nous synchronisons actuellement votre compte Hotspot sur le routeur MikroTik. Vos identifiants apparaîtront ici dès la confirmation du routeur.'}
                </p>
              </div>
            </div>

            {ticketFetchError && (
              <div
                role="alert"
                data-testid="ticket-fetch-error"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between gap-2"
              >
                <span>{ticketFetchError}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fetchOrderAndTicket(false)}
                  data-testid="retry-ticket-fetch-btn"
                >
                  Réessayer
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between pt-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-600" />
                <span>Synchronisation MikroTik en cours...</span>
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchOrderAndTicket(false)}
                data-testid="provisioning-retry-btn"
              >
                Vérifier maintenant
              </Button>
            </div>
          </div>
        )}

        {/* CAS 4 : expired / cancelled / failed */}
        {(statusData.status === 'expired' ||
          statusData.status === 'cancelled' ||
          statusData.status === 'failed') && (
          <div
            role="alert"
            data-testid={`state-terminal-${statusData.status}`}
            className="p-4 rounded-xl bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-rose-800 text-xs sm:text-sm">
              <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <span>
                {deliveryData?.message || currentMeta.description}
              </span>
            </div>
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                publicBuyService.clearOrderSession(statusData.orderReference);
                navigate('/buy');
              }}
              data-testid="new-order-after-terminal-btn"
            >
              Commander un nouveau forfait
            </Button>
          </div>
        )}
      </Card>

      {/* ===================================================================== */}
      {/* LIVRAISON DU TICKET — AFFICHÉ EXCLUSIVEMENT APRÈS COMPLETED + SYNCED  */}
      {/* ===================================================================== */}
      {deliveredTicket && (
        <Card
          data-testid="ticket-delivered-card"
          className="p-5 sm:p-6 border-2 border-emerald-500 bg-white shadow-md space-y-5"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Synchronisé sur le routeur Wi-Fi
                </span>
                <h2 className="text-lg font-extrabold text-tikwifi-black">
                  Vos identifiants de connexion
                </h2>
              </div>
            </div>
            <Badge variant="success" size="md">
              Actif
            </Badge>
          </div>

          {/* Bloc principal : Code Ticket en grand + bouton Copier */}
          <div className="p-4 sm:p-5 rounded-2xl bg-tikwifi-black text-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                Code de votre Pass Wi-Fi
              </span>
              <span className="text-[11px] text-neutral-400">
                {formatPlanDuration(deliveredTicket.durationMinutes)}
                {deliveredTicket.rateLimit ? ` • ${deliveredTicket.rateLimit}` : ''}
                {formatDataLimit(deliveredTicket.dataLimitBytes)
                  ? ` • ${formatDataLimit(deliveredTicket.dataLimitBytes)}`
                  : ''}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-900 p-3.5 rounded-xl border border-neutral-800">
              <span
                className="font-mono text-2xl sm:text-3xl font-black tracking-widest text-tikwifi-yellow select-all break-all"
                data-testid="delivered-ticket-code"
              >
                {deliveredTicket.code}
              </span>

              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => handleCopy(deliveredTicket.code, 'code')}
                leftIcon={
                  copiedField === 'code' ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )
                }
                data-testid="copy-ticket-code-btn"
                className="font-bold shrink-0"
              >
                {copiedField === 'code' ? 'Code copié !' : 'Copier le code'}
              </Button>
            </div>
          </div>

          {/* Détail explicite : Nom d'utilisateur & Mot de passe */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 block">
                  Nom d&apos;utilisateur (Login)
                </span>
                <span
                  className="font-mono text-base font-bold text-slate-900 select-all"
                  data-testid="delivered-ticket-username"
                >
                  {deliveredTicket.username}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleCopy(deliveredTicket.username, 'username')}
                leftIcon={
                  copiedField === 'username' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )
                }
                data-testid="copy-ticket-username-btn"
              >
                {copiedField === 'username' ? 'Copié' : 'Copier'}
              </Button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 block">
                  Mot de passe Hotspot
                </span>
                <span
                  className="font-mono text-base font-bold text-slate-900 select-all"
                  data-testid="delivered-ticket-password"
                >
                  {deliveredTicket.password}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleCopy(deliveredTicket.password, 'password')}
                leftIcon={
                  copiedField === 'password' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )
                }
                data-testid="copy-ticket-password-btn"
              >
                {copiedField === 'password' ? 'Copié' : 'Copier'}
              </Button>
            </div>
          </div>

          {/* Connexion directe sécurisée par formulaire HTTP POST UNIQUEMENT si link-login-only est présent (Mission 05.14-A.1) */}
          {deliveredTicket.hotspotLoginForm && deliveredTicket.hotspotLoginForm.actionUrl ? (
            <form
              method="POST"
              action={deliveredTicket.hotspotLoginForm.actionUrl}
              data-testid="hotspot-post-login-form"
              className="pt-1"
            >
              <input
                type="hidden"
                name={deliveredTicket.hotspotLoginForm.usernameField}
                value={deliveredTicket.username}
              />
              <input
                type="hidden"
                name={deliveredTicket.hotspotLoginForm.passwordField}
                value={deliveredTicket.password}
              />
              <Button
                type="submit"
                variant="black"
                size="lg"
                leftIcon={<LogIn className="w-4 h-4 text-tikwifi-yellow" />}
                className="w-full font-bold"
              >
                Se connecter automatiquement au Wi-Fi Hotspot
              </Button>
            </form>
          ) : (
            <div
              data-testid="direct-hotspot-instructions"
              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed"
            >
              <strong className="text-tikwifi-black block mb-0.5">
                Achat effectué directement en ligne (hors portail captif) :
              </strong>
              Copiez votre code ci-dessus, puis connectez votre téléphone ou ordinateur au réseau
              Wi-Fi <strong>TikWiFi Hotspot</strong> de votre zone. La fenêtre de connexion
              s&apos;ouvrira automatiquement sur votre appareil pour y coller votre code.
            </div>
          )}

          {/* Instructions simples de connexion Wi-Fi */}
          <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200/80 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
              <Wifi className="w-4 h-4 text-amber-700" />
              <span>Comment vous connecter au Wi-Fi :</span>
            </h3>
            <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside">
              <li>
                Activez le Wi-Fi sur votre téléphone ou ordinateur et rejoignez le réseau{' '}
                <strong>TikWiFi Hotspot</strong>.
              </li>
              <li>
                {deliveredTicket.hotspotLoginForm
                  ? 'Cliquez sur le bouton « Se connecter automatiquement au Wi-Fi Hotspot » ci-dessus, ou ouvrez la page de connexion du portail captif.'
                  : 'Ouvrez la page de connexion du portail captif qui apparaît automatiquement après connexion au réseau Wi-Fi.'}
              </li>
              <li>
                Saisissez votre nom d&apos;utilisateur{' '}
                <strong className="font-mono">{deliveredTicket.username}</strong> et votre mot de
                passe <strong className="font-mono">{deliveredTicket.password}</strong>.
              </li>
            </ol>
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Conservez ou copiez votre code avant de fermer cet onglet.</span>
            </span>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => navigate('/buy')}
            >
              Acheter un autre forfait
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

export default PublicOrderStatusPage;
