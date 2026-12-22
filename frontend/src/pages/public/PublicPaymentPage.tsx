import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard,
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  FlaskConical,
  CheckCircle2,
  XCircle,
  ExternalLink,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  publicBuyService,
  InitiateOrderPaymentResponseDto,
  PublicOrderStatusDto,
  formatPriceXOF,
  formatPlanDuration,
} from '@/services/publicBuyService';
import { ApiError } from '@/services/apiClient';

function sanitizeExternalCheckoutUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowHttp =
      typeof import.meta !== 'undefined' && import.meta.env ? !import.meta.env.PROD : false;
    if (parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function PublicPaymentPage(): React.JSX.Element {
  const navigate = useNavigate();

  const session = publicBuyService.getOrderSession();
  const orderReference = session?.orderReference || null;
  const orderSecretToken = session?.orderSecretToken || null;

  const [paymentData, setPaymentData] = useState<InitiateOrderPaymentResponseDto | null>(
    session?.paymentSession || null
  );
  const [orderStatus, setOrderStatus] = useState<PublicOrderStatusDto | null>(null);
  const [initializing, setInitializing] = useState<boolean>(!session?.paymentSession);
  const [initError, setInitError] = useState<string | null>(null);
  const [redirectingCheckout, setRedirectingCheckout] = useState<boolean>(false);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simMessage, setSimMessage] = useState<string | null>(null);
  const [testModeEnabled, setTestModeEnabled] = useState<boolean>(false);

  const hasAutoRedirectedRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  useEffect(() => {
    isMountedRef.current = true;
    publicBuyService.getPaymentTestModeStatus().then(({ enabled }) => {
      if (isMountedRef.current) {
        setTestModeEnabled(enabled);
      }
    });
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Initialisation du paiement via POST /api/v1/public/orders/:reference/pay
  const initPayment = useCallback(async () => {
    if (!orderReference || !orderSecretToken) {
      setInitializing(false);
      return;
    }

    setInitializing(true);
    setInitError(null);

    try {
      const returnUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/buy/order/${encodeURIComponent(orderReference)}`
          : `/buy/order/${encodeURIComponent(orderReference)}`;

      const result = await publicBuyService.initiatePayment(
        orderReference,
        orderSecretToken,
        returnUrl
      );
      if (!isMountedRef.current) return;
      setPaymentData(result);

      const safeCheckoutUrl = sanitizeExternalCheckoutUrl(result.checkoutUrl);
      if (
        result.provider !== 'simulator' &&
        safeCheckoutUrl &&
        !hasAutoRedirectedRef.current &&
        typeof window !== 'undefined'
      ) {
        hasAutoRedirectedRef.current = true;
        setRedirectingCheckout(true);
        try {
          window.location.assign(safeCheckoutUrl);
        } catch {
          // Si le navigateur bloque la redirection automatique, le bouton manuel reste affiché
        }
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      if (err instanceof ApiError && err.message.includes('déjà été payée')) {
        navigate(`/buy/order/${encodeURIComponent(orderReference)}`, { replace: true });
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "Impossible d'initialiser le paiement pour cette commande.";
      setInitError(msg);
    } finally {
      if (isMountedRef.current) {
        setInitializing(false);
      }
    }
  }, [orderReference, orderSecretToken, navigate]);

  useEffect(() => {
    initPayment();
  }, [initPayment]);

  // Vérification régulière du statut réel côté backend (attente confirmation webhook)
  const checkBackendStatus = useCallback(async () => {
    if (!orderReference || !orderSecretToken) return;

    try {
      const statusDto = await publicBuyService.getOrderStatus(orderReference, orderSecretToken);
      if (!isMountedRef.current) return;
      setOrderStatus(statusDto);

      // Dès que le backend confirme le paiement (ou l'expiration / échec), rediriger vers la page de suivi / livraison
      if (
        statusDto.status === 'paid' ||
        statusDto.status === 'ticket_provisioning' ||
        statusDto.status === 'completed' ||
        statusDto.status === 'expired' ||
        statusDto.status === 'cancelled' ||
        statusDto.status === 'failed'
      ) {
        navigate(`/buy/order/${encodeURIComponent(orderReference)}`, { replace: true });
      }
    } catch {
      // Ignorer les erreurs réseau transitoires de polling
    }
  }, [orderReference, orderSecretToken, navigate]);

  useEffect(() => {
    if (!orderReference || !orderSecretToken || initializing || initError) return;

    checkBackendStatus();
    const timer = setInterval(checkBackendStatus, 2500);
    return () => clearInterval(timer);
  }, [orderReference, orderSecretToken, initializing, initError, checkBackendStatus]);

  // Action du simulateur de paiement (contrôlé exclusivement par le backend)
  const handleSimulateWebhook = async (outcome: 'confirmed' | 'pending' | 'failed') => {
    if (!orderReference || !orderSecretToken) return;

    setSimulating(true);
    setSimError(null);
    setSimMessage(null);

    try {
      const whResult = await publicBuyService.simulateDevelopmentPayment(
        orderReference,
        orderSecretToken,
        outcome
      );
      if (!isMountedRef.current) return;
      setSimMessage(
        whResult.message || 'Notification webhook reçue par le serveur. Vérification du statut...'
      );
      // Relecture immédiate du statut officiel côté backend (ne jamais inventer la confirmation côté frontend)
      await checkBackendStatus();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      if (err instanceof ApiError && err.statusCode === 403) {
        setSimError(
          'Le simulateur de paiement est strictement interdit en production. Veuillez utiliser un moyen de paiement réel.'
        );
      } else {
        setSimError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du déclenchement du paiement simulé.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setSimulating(false);
      }
    }
  };

  if (!orderReference || !orderSecretToken) {
    return (
      <Card
        role="alert"
        data-testid="payment-no-session"
        className="p-6 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-2xl bg-[#FFF4EB] text-[#F07824] flex items-center justify-center mx-auto border border-[#FBC9A2]">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Aucune commande en cours</h1>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Votre session de commande est introuvable. Veuillez sélectionner un forfait pour
            démarrer votre achat.
          </p>
        </div>
        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/buy')}
          leftIcon={<ArrowLeft className="w-4 h-4" />}
        >
          Choisir un forfait Wi-Fi
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-5" data-testid="payment-page">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate(`/buy/order/${encodeURIComponent(orderReference)}`)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-brand-cobalt transition-colors cursor-pointer"
        >
          <span>Suivi de la commande {orderReference}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>

        <Badge variant="default" size="sm" className="font-mono">
          {orderReference}
        </Badge>
      </div>

      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink-primary tracking-tight">
          Règlement de votre commande
        </h1>
        <p className="text-sm text-ink-secondary">
          Votre ticket Wi-Fi sera généré et activé automatiquement dès la confirmation du paiement
          par le serveur.
        </p>
      </div>

      {/* Résumé de la commande à régler */}
      <Card className="p-5 border-surface-border bg-white space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Forfait commandé
            </span>
            <h2 className="font-display text-base font-extrabold text-ink-primary">
              {session?.planName || orderStatus?.planName || 'Pass Wi-Fi Hotspot'}
            </h2>
            {session?.durationMinutes ? (
              <span className="inline-flex items-center gap-1 text-xs text-ink-secondary mt-0.5">
                <Clock className="w-3.5 h-3.5 text-brand-cobalt" />
                <span>Durée : {formatPlanDuration(session.durationMinutes)}</span>
              </span>
            ) : null}
          </div>

          <div className="text-right">
            <span className="text-[11px] text-ink-muted block">Total à payer</span>
            <span
              className="font-display text-xl font-black text-brand-navy tabular-nums"
              data-testid="payment-amount-xof"
            >
              {formatPriceXOF(
                paymentData?.paymentAmountXOF ??
                  session?.paymentAmountXOF ??
                  paymentData?.amountXOF ??
                  session?.amountXOF ??
                  0
              )}
            </span>
            {(session?.walletTopUpXOF ?? 0) > 0 && (
              <span className="text-[11px] text-emerald-700 font-semibold block" data-testid="payment-topup-note">
                dont {formatPriceXOF(session?.walletTopUpXOF ?? 0)} sur votre solde
              </span>
            )}
            {(session?.paymentFeeXOF ?? 0) > 0 && (
              <span className="text-[11px] text-ink-muted block" data-testid="payment-fee-note">
                dont {formatPriceXOF(session?.paymentFeeXOF ?? 0)} de frais Mobile Money
              </span>
            )}
          </div>
        </div>

        {paymentData && (
          <div className="pt-2.5 border-t border-surface-border/70 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <span>
              Réf. paiement :{' '}
              <strong className="font-mono text-ink-primary">{paymentData.paymentReference}</strong>
            </span>
            <Badge variant="warning" size="sm" dot>
              En attente de confirmation serveur
            </Badge>
          </div>
        )}
      </Card>

      {/* État d'initialisation */}
      {initializing && (
        <Card
          role="status"
          data-testid="payment-initializing"
          className="p-6 text-center space-y-3"
        >
          <RefreshCw className="w-6 h-6 animate-spin text-brand-cobalt mx-auto" />
          <p className="text-sm font-medium text-ink-primary">
            Initialisation sécurisée de votre session de paiement...
          </p>
        </Card>
      )}

      {/* Erreur lors de l'initialisation (ex: commande expirée ou refusée en production) */}
      {!initializing && initError && (
        <Card
          role="alert"
          data-testid="payment-init-error"
          className="p-6 border-rose-200 bg-rose-50/60 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              Paiement indisponible pour cette commande
            </h2>
            <p className="text-sm text-rose-700 max-w-md mx-auto">{initError}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="outline"
              size="md"
              onClick={() => navigate('/buy')}
              leftIcon={<ArrowLeft className="w-4 h-4" />}
            >
              Nouvelle commande
            </Button>
            <Button
              variant="black"
              size="md"
              onClick={initPayment}
              leftIcon={<RefreshCw className="w-4 h-4" />}
            >
              Réessayer
            </Button>
          </div>
        </Card>
      )}

      {/* Attente de confirmation réelle du webhook côté backend */}
      {!initializing && !initError && paymentData && (() => {
        const safeCheckoutUrl = sanitizeExternalCheckoutUrl(paymentData.checkoutUrl);
        const isExternalProvider = paymentData.provider !== 'simulator' && Boolean(safeCheckoutUrl);
        return (
        <Card className="p-5 sm:p-6 space-y-4" data-testid="payment-awaiting-webhook">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2] flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-ink-primary">
                {isExternalProvider
                  ? redirectingCheckout
                    ? 'Redirection vers la page de paiement MoneyFusion...'
                    : 'Finalisez votre paiement sur MoneyFusion'
                  : 'En attente de la confirmation du paiement'}
              </h2>
              <p className="text-xs sm:text-sm text-ink-secondary">
                {isExternalProvider
                  ? "Vous allez être redirigé vers l'interface sécurisée MoneyFusion. Après règlement, vous serez automatiquement renvoyé vers votre page de suivi pour recevoir votre ticket."
                  : 'Ne fermez pas cette page. Dès que le serveur MIKXALINK reçoit la confirmation sécurisée du paiement, vous serez automatiquement redirigé vers votre ticket Wi-Fi.'}
              </p>
            </div>
          </div>

          {isExternalProvider && safeCheckoutUrl && (
            <div
              data-testid="moneyfusion-checkout-panel"
              className="p-4 rounded-2xl border border-[#FBC9A2] bg-[#FFF4EB] space-y-3"
            >
              <a
                href={safeCheckoutUrl}
                rel="noopener noreferrer"
                data-testid="moneyfusion-checkout-link"
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-full bg-[#F07824] text-white font-semibold text-sm hover:bg-[#DC6514] transition-colors"
              >
                <span>Payer sur MoneyFusion</span>
                <ExternalLink className="w-4 h-4 text-[#FFC247]" />
              </a>
              <p className="text-[11px] text-brand-navy/80 text-center">
                Si la redirection automatique ne démarre pas sous quelques secondes, cliquez sur le
                bouton ci-dessus.
              </p>
            </div>
          )}

          <div className="flex items-center justify-between p-3 rounded-2xl bg-surface-canvas border border-surface-border text-xs text-ink-secondary">
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-brand-cobalt shrink-0" />
              <span>Vérification automatique auprès du serveur...</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={checkBackendStatus}
              data-testid="payment-check-status-btn"
            >
              Vérifier maintenant
            </Button>
          </div>

          {/* Panneau de test — visible UNIQUEMENT lorsque le backend confirme testModeEnabled=true */}
          {testModeEnabled && (
            <div
              data-testid="dev-payment-simulator"
              className="mt-4 p-4 rounded-2xl border-2 border-dashed border-[#FBC9A2] bg-[#FFF4EB] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-brand-navy font-bold text-xs uppercase tracking-wider">
                  <FlaskConical className="w-4 h-4 text-brand-cobalt shrink-0" />
                  <span>Mode test activé (Local / Staging uniquement)</span>
                </div>
                <Badge variant="info" size="sm">
                  Sandbox HMAC
                </Badge>
              </div>

              <p className="text-xs text-brand-navy/80 leading-relaxed">
                Simule un événement de paiement côté serveur dans le même pipeline métier que
                MoneyFusion (contrôles, idempotence et provisionnement MikroTik réel).
              </p>

              {simMessage && (
                <div
                  role="status"
                  className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium"
                >
                  {simMessage}
                </div>
              )}

              {simError && (
                <div
                  role="alert"
                  data-testid="dev-simulator-error"
                  className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
                >
                  {simError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="black"
                  size="md"
                  isLoading={simulating}
                  onClick={() => handleSimulateWebhook('confirmed')}
                  leftIcon={<CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                  data-testid="simulate-payment-confirm-btn"
                  className="flex-1"
                >
                  Tester le paiement
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={simulating}
                  onClick={() => handleSimulateWebhook('pending')}
                  leftIcon={<Clock className="w-4 h-4 text-amber-600" />}
                  data-testid="simulate-payment-pending-btn"
                >
                  Pending
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={simulating}
                  onClick={() => handleSimulateWebhook('failed')}
                  leftIcon={<XCircle className="w-4 h-4 text-rose-500" />}
                  data-testid="simulate-payment-fail-btn"
                >
                  Échec
                </Button>
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center justify-between text-xs text-ink-secondary">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Validation exclusivement côté serveur</span>
            </span>
            <button
              type="button"
              onClick={() => navigate(`/buy/order/${encodeURIComponent(orderReference)}`)}
              className="font-semibold text-brand-cobalt underline hover:text-brand-cobalt-hover cursor-pointer"
            >
              Accéder à la page de suivi
            </button>
          </div>
        </Card>
        );
      })()}
    </div>
  );
}

export default PublicPaymentPage;

