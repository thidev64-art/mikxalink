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
  Download,
  Printer,
  Share2,
  Phone,
  Ticket,
  MapPin,
  ReceiptText,
  Wallet,
} from 'lucide-react';
import { rememberWalletPin } from '@/utils/walletPin';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { customerPhoneErrorMessage, normalizeCustomerPhone } from '@/utils/customerPhone';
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
import {
  downloadTicketReceiptPng,
  resolveDeliveredVoucherMode,
} from '@/utils/ticketReceiptDownload';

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
      'Votre session de paiement est active. Nous vérifions automatiquement la confirmation sécurisée du serveur.',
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

function formatDisplayDate(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function PublicOrderStatusPage(): React.JSX.Element {
  const { reference } = useParams<{ reference: string }>();
  const navigate = useNavigate();

  const orderReference = reference?.trim() || '';
  const [secretToken, setSecretToken] = useState<string | null>(() =>
    orderReference ? publicBuyService.getOrderToken(orderReference) : null
  );
  const [manualTokenInput, setManualTokenInput] = useState<string>('');
  const [recoveryPhone, setRecoveryPhone] = useState<string>('');
  const [recoveringByPhone, setRecoveringByPhone] = useState<boolean>(false);
  const [phoneRecoveryError, setPhoneRecoveryError] = useState<string | null>(null);

  const [statusData, setStatusData] = useState<PublicOrderStatusDto | null>(null);
  const [deliveryData, setDeliveryData] = useState<PublicOrderTicketDeliveryDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ticketFetchError, setTicketFetchError] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<'code' | 'username' | 'password' | 'ref' | null>(
    null
  );
  const [downloadingPng, setDownloadingPng] = useState<boolean>(false);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);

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
          "Votre session temporaire a été réinitialisée (par exemple après fermeture de l'onglet du portail captif). Saisissez simplement le numéro de téléphone utilisé lors de l'achat pour réafficher votre ticket."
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

  const handleCopy = async (value: string, field: 'code' | 'username' | 'password' | 'ref') => {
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

  const handlePhoneRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderReference) return;
    const cleanPhone = normalizeCustomerPhone(recoveryPhone);
    if (!cleanPhone) {
      setPhoneRecoveryError(
        customerPhoneErrorMessage(recoveryPhone)
      );
      return;
    }

    setRecoveringByPhone(true);
    setPhoneRecoveryError(null);
    try {
      const recovered = await publicBuyService.recoverOrder(orderReference, cleanPhone);
      if (!isMountedRef.current) return;
      setSecretToken(recovered.orderSecretToken);
      setErrorStatus(null);
      setErrorMessage(null);
      setLoading(true);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setPhoneRecoveryError(
        err instanceof Error
          ? err.message
          : 'Numéro de téléphone non reconnu pour cette commande.'
      );
    } finally {
      if (isMountedRef.current) {
        setRecoveringByPhone(false);
      }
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

  const isVoucherMode = deliveredTicket
    ? resolveDeliveredVoucherMode(deliveredTicket) === 'vc'
    : true;

  // Code solde reçu avec une recharge : gardé sur ce téléphone pour pré-remplir le prochain achat
  const deliveredWalletPin = deliveredTicket?.wallet?.pin ?? null;
  useEffect(() => {
    if (!deliveredWalletPin) return;
    const phone = publicBuyService.getOrderSession(orderReference)?.phoneNumber;
    const phoneKey = phone ? normalizeCustomerPhone(phone) : null;
    if (phoneKey) rememberWalletPin(phoneKey, deliveredWalletPin);
  }, [deliveredWalletPin, orderReference]);

  const handleDownloadReceipt = async () => {
    if (!deliveredTicket || !statusData) return;
    setDownloadingPng(true);
    setDownloadFeedback(null);
    try {
      const filename = await downloadTicketReceiptPng({
        orderReference: statusData.orderReference,
        amountXOF: statusData.amountXOF,
        paidAt: statusData.paidAt || deliveryData?.paidAt,
        completedAt: statusData.completedAt || deliveryData?.completedAt,
        ticket: deliveredTicket,
      });
      if (isMountedRef.current) {
        setDownloadFeedback(`Reçu téléchargé (${filename})`);
      }
    } catch {
      if (isMountedRef.current) {
        setDownloadFeedback(
          'Téléchargement bloqué par ce navigateur. Utilisez « Imprimer / PDF » ou faites une capture d’écran.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setDownloadingPng(false);
      }
    }
  };

  const handleShareTicket = async () => {
    if (!deliveredTicket || !statusData || typeof navigator === 'undefined' || !navigator.share) {
      return;
    }
    const text = isVoucherMode
      ? `Ticket Wi-Fi MIKXALINK (${deliveredTicket.planName})\nCode Voucher : ${deliveredTicket.code}\nRéf. commande : ${statusData.orderReference}`
      : `Ticket Wi-Fi MIKXALINK (${deliveredTicket.planName})\nIdentifiant : ${deliveredTicket.username}\nMot de passe : ${deliveredTicket.password}\nRéf. commande : ${statusData.orderReference}`;
    try {
      await navigator.share({
        title: `Ticket Wi-Fi MIKXALINK - ${statusData.orderReference}`,
        text,
      });
    } catch {
      // Annulé par l'utilisateur
    }
  };

  // 1. Chargement initial
  if (loading) {
    return (
      <Card
        role="status"
        data-testid="order-status-loading"
        className="p-8 text-center space-y-3"
      >
        <RefreshCw className="w-6 h-6 animate-spin text-brand-cobalt mx-auto" />
        <p className="text-sm font-medium text-ink-secondary">
          Vérification sécurisée de votre commande {orderReference}...
        </p>
      </Card>
    );
  }

  // 2. Erreur 403 (session perdue / jeton manquant) ou 404 ou erreur réseau
  if (errorMessage) {
    const isForbiddenOrMissingToken = errorStatus === 403;
    const isNotFound = errorStatus === 404;

    return (
      <Card
        role="alert"
        data-testid={`order-error-${errorStatus || 'network'}`}
        className="p-6 space-y-5 border-surface-border bg-white"
      >
        <div className="text-center space-y-2">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
              isForbiddenOrMissingToken
                ? 'bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2]'
                : 'bg-rose-100 text-rose-600'
            }`}
          >
            {isForbiddenOrMissingToken ? (
              <Ticket className="w-6 h-6" />
            ) : (
              <AlertCircle className="w-6 h-6" />
            )}
          </div>
          <h1 className="font-display text-lg font-extrabold text-ink-primary">
            {isForbiddenOrMissingToken
              ? 'Retrouvez votre ticket Wi-Fi'
              : isNotFound
                ? 'Commande introuvable (404)'
                : 'Erreur de connexion'}
          </h1>
          <p className="text-xs sm:text-sm text-ink-secondary max-w-md mx-auto">{errorMessage}</p>
        </div>

        {(isForbiddenOrMissingToken || isNotFound) && orderReference && (
          <form
            onSubmit={handlePhoneRecoverySubmit}
            className="p-4 rounded-2xl bg-[#FFF4EB] border border-[#FBC9A2] space-y-3"
            data-testid="order-phone-recovery-form"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#171717]">Commande :</span>
              <span className="font-mono font-bold text-[#171717] bg-white px-2.5 py-0.5 rounded-full border border-[#FBC9A2]">
                {orderReference}
              </span>
            </div>

            <Input
              id="order-phone-recovery"
              label="Numéro de téléphone utilisé lors du paiement"
              type="tel"
              inputMode="tel"
              placeholder="Ex: +22890112233 ou 90112233"
              value={recoveryPhone}
              onChange={(e) => {
                setRecoveryPhone(e.target.value);
                if (phoneRecoveryError) setPhoneRecoveryError(null);
              }}
              leftIcon={<Phone className="w-4 h-4" />}
              disabled={recoveringByPhone}
              data-testid="order-recovery-phone-input"
            />

            {phoneRecoveryError && (
              <p className="text-xs font-medium text-rose-700" role="alert">
                {phoneRecoveryError}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={recoveringByPhone}
              disabled={!recoveryPhone.trim()}
              data-testid="order-recovery-phone-submit-btn"
              className="w-full font-bold"
            >
              Réafficher mon ticket
            </Button>
          </form>
        )}

        {(isForbiddenOrMissingToken || isNotFound) && (
          <details className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-600 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Option avancée : saisir une clé de session X-Order-Token</span>
            </summary>
            <form onSubmit={handleManualTokenSubmit} className="mt-3 space-y-3">
              <Input
                id="order-token-recovery"
                label="Clé de récupération de commande"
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
          </details>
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
  const formattedPaidDate = formatDisplayDate(
    statusData.completedAt || statusData.paidAt || deliveryData?.completedAt || deliveryData?.paidAt
  );
  const dataCap = deliveredTicket ? formatDataLimit(deliveredTicket.dataLimitBytes) : null;
  const locationLabel = deliveredTicket
    ? [deliveredTicket.zoneName, deliveredTicket.routerName].filter(Boolean).join(' • ')
    : '';
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="space-y-4" data-testid="order-status-page">
      {/* Barre supérieure compacte (masquée à l'impression) */}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-500">Réf.</span>
          <button
            type="button"
            onClick={() => handleCopy(statusData.orderReference, 'ref')}
            title="Copier la référence de commande"
            className="inline-flex items-center gap-1.5 font-mono font-bold text-xs text-ink-primary bg-white px-3 py-1.5 rounded-full border border-surface-border hover:border-brand-cobalt cursor-pointer transition-colors"
            data-testid="order-reference-badge"
          >
            <span>{statusData.orderReference}</span>
            {copiedField === 'ref' ? (
              <Check className="w-3 h-3 text-emerald-600" />
            ) : (
              <Copy className="w-3 h-3 text-slate-400" />
            )}
          </button>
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

      {/* ===================================================================== */}
      {/* REÇU DE TICKET STRUCTURÉ & ENCADRÉ — AFFICHÉ APRÈS COMPLETED + SYNCED */}
      {/* ===================================================================== */}
      {deliveredTicket ? (
        <div className="space-y-4" data-testid={`order-state-${statusData.status}`}>
          <div
            data-testid="ticket-delivered-card"
            className="rounded-[26px] border-2 border-[#171717] bg-white shadow-bento overflow-hidden"
          >
            {/* 1. En-tête officiel Noir #171717 + Orange #F07824 du ticket */}
            <div className="bg-[#171717] text-white px-5 pt-5 pb-4 border-b-4 border-[#F07824]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-[#F07824] text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
                    TW
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-[#FFC247]">
                      Reçu officiel Wi-Fi
                    </p>
                    <h1 className="font-display text-base sm:text-lg font-bold text-white leading-tight">
                      {deliveredTicket.planName}
                    </h1>
                  </div>
                </div>

                <span
                  data-testid="order-status-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Payé &amp; Activé</span>
                </span>
              </div>

              {locationLabel && (
                <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-neutral-300">
                  <MapPin className="w-3.5 h-3.5 text-[#FFC247] shrink-0" />
                  <span className="truncate">{locationLabel}</span>
                </div>
              )}
            </div>

            {/* 2. Corps du code Voucher ou Identifiant + Mot de passe */}
            <div className="p-5 space-y-4">
              {isVoucherMode ? (
                <div
                  data-testid="ticket-voucher-block"
                  className="rounded-[20px] bg-[#171717] text-white p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[#FFC247]">
                      <Ticket className="w-3.5 h-3.5" />
                      <span>Code Voucher Wi-Fi</span>
                    </span>
                    <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-white/10 text-neutral-200">
                      Code unique
                    </span>
                  </div>

                  <div className="rounded-xl bg-[#0F0F0F] border border-[#F07824]/60 px-3 py-4 text-center">
                    <span
                      className="font-mono text-2xl sm:text-3xl font-black tracking-widest text-[#FFC247] select-all break-all block"
                      data-testid="delivered-ticket-code"
                    >
                      {deliveredTicket.code}
                    </span>
                  </div>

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
                    className="w-full rounded-full font-bold"
                  >
                    {copiedField === 'code' ? 'Code copié dans le presse-papiers !' : 'Copier le code voucher'}
                  </Button>
                </div>
              ) : (
                <div data-testid="ticket-userpass-block" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-secondary">
                      <KeyRound className="w-3.5 h-3.5 text-brand-cobalt" />
                      <span>Identifiants de connexion Hotspot</span>
                    </span>
                    <Badge variant="info" size="sm">
                      Compte Wi-Fi
                    </Badge>
                  </div>

                  <div className="rounded-2xl bg-brand-navy text-white p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#FFC247] block">
                        Nom d&apos;utilisateur (Login)
                      </span>
                      <span
                        className="font-mono text-lg sm:text-xl font-black tracking-wider text-white select-all break-all"
                        data-testid="delivered-ticket-username"
                      >
                        {deliveredTicket.username}
                      </span>
                      <span className="sr-only" data-testid="delivered-ticket-code">
                        {deliveredTicket.code}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => handleCopy(deliveredTicket.username, 'username')}
                      leftIcon={
                        copiedField === 'username' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )
                      }
                      data-testid="copy-ticket-username-btn"
                      className="shrink-0 font-bold"
                    >
                      {copiedField === 'username' ? 'Copié' : 'Copier'}
                    </Button>
                  </div>

                  <div className="rounded-2xl bg-surface-canvas border-2 border-surface-border p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary block">
                        Mot de passe Hotspot
                      </span>
                      <span
                        className="font-mono text-lg sm:text-xl font-black tracking-wider text-ink-primary select-all break-all"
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
                      className="shrink-0 font-semibold"
                    >
                      {copiedField === 'password' ? 'Copié' : 'Copier'}
                    </Button>
                  </div>
                </div>
              )}

              {/* Actions prioritaires : Connexion automatique 1-clic + Téléchargement PNG */}
              <div className="space-y-2.5 pt-1 print:hidden">
                {deliveredTicket.hotspotLoginForm &&
                deliveredTicket.hotspotLoginForm.actionUrl &&
                publicBuyService.getContext().fromMikxalinkPortal ? (
                  // Achat lancé depuis un portail Mikxalink : retour au portail du routeur, qui se
                  // connecte lui-même (mot de passe haché en CHAP). Le fragment # ne quitte pas le téléphone.
                  <Button
                    type="button"
                    variant="black"
                    size="lg"
                    leftIcon={<LogIn className="w-4 h-4 text-white" />}
                    className="w-full rounded-full font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                    data-testid="hotspot-portal-return-login"
                    onClick={() => {
                      const form = deliveredTicket.hotspotLoginForm!;
                      window.location.href = `${form.actionUrl.split('#')[0]}#mx-u=${encodeURIComponent(
                        deliveredTicket.username
                      )}&mx-p=${encodeURIComponent(deliveredTicket.password)}`;
                    }}
                  >
                    Se connecter automatiquement au Wi-Fi
                  </Button>
                ) : deliveredTicket.hotspotLoginForm && deliveredTicket.hotspotLoginForm.actionUrl ? (
                  <form
                    method="POST"
                    action={deliveredTicket.hotspotLoginForm.actionUrl}
                    data-testid="hotspot-post-login-form"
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
                      leftIcon={<LogIn className="w-4 h-4 text-white" />}
                      className="w-full rounded-full font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                    >
                      Se connecter automatiquement au Wi-Fi
                    </Button>
                  </form>
                ) : null}

                <Button
                  type="button"
                  variant={deliveredTicket.hotspotLoginForm ? 'outline' : 'black'}
                  size="lg"
                  isLoading={downloadingPng}
                  onClick={handleDownloadReceipt}
                  leftIcon={<Download className="w-4 h-4" />}
                  data-testid="download-ticket-png-btn"
                  className={`w-full rounded-full font-bold ${
                    deliveredTicket.hotspotLoginForm
                      ? 'border-[#171717] text-[#171717] hover:bg-[#FFF4EB]'
                      : ''
                  }`}
                >
                  Télécharger le reçu ticket (Image PNG)
                </Button>

                {downloadFeedback && (
                  <div
                    role="status"
                    data-testid="download-ticket-feedback"
                    className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium text-center"
                  >
                    {downloadFeedback}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => window.print()}
                    leftIcon={<Printer className="w-3.5 h-3.5" />}
                    className="w-full"
                  >
                    Imprimer / PDF
                  </Button>
                  {canNativeShare ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleShareTicket}
                      leftIcon={<Share2 className="w-3.5 h-3.5" />}
                      className="w-full"
                    >
                      Partager
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleCopy(statusData.orderReference, 'ref')}
                      leftIcon={
                        copiedField === 'ref' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <ReceiptText className="w-3.5 h-3.5" />
                        )
                      }
                      className="w-full"
                    >
                      {copiedField === 'ref' ? 'Réf. copiée' : 'Copier réf.'}
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* 3. Séparateur perforé avec encoches de ticket */}
            <div className="relative flex items-center py-1" aria-hidden="true">
              <div className="w-5 h-5 rounded-full bg-surface-canvas border-2 border-brand-navy -ml-3 shrink-0" />
              <div className="flex-1 border-t-2 border-dashed border-slate-300 mx-1" />
              <div className="w-5 h-5 rounded-full bg-surface-canvas border-2 border-brand-navy -mr-3 shrink-0" />
            </div>

            {/* 4. Détails structurés du reçu officiel */}
            <div className="px-5 pt-3 pb-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Forfait</span>
                <span className="font-bold text-slate-900">{deliveredTicket.planName}</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Durée</span>
                <span className="font-bold text-slate-900">
                  {formatPlanDuration(deliveredTicket.durationMinutes)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Montant payé</span>
                <span className="font-extrabold text-emerald-700">
                  {formatPriceXOF(statusData.amountXOF)}
                </span>
              </div>
              {deliveredTicket.rateLimit && (
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500 font-medium">Débit max</span>
                  <span className="font-semibold text-slate-900">{deliveredTicket.rateLimit}</span>
                </div>
              )}
              {dataCap && (
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500 font-medium">Volume inclus</span>
                  <span className="font-semibold text-slate-900">{dataCap}</span>
                </div>
              )}
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Référence commande</span>
                <span className="font-mono font-bold text-slate-900">
                  {statusData.orderReference}
                </span>
              </div>
              {formattedPaidDate && (
                <div className="flex items-center justify-between py-1">
                  <span className="text-slate-500 font-medium">Date d&apos;activation</span>
                  <span className="font-semibold text-slate-700">{formattedPaidDate}</span>
                </div>
              )}

              {/* Rappel de sauvegarde anti-perte sur mobile */}
              <div className="mt-3 p-3.5 rounded-2xl bg-[#FFF4EB] border border-[#FBC9A2] text-[11px] text-[#171717] leading-relaxed flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#F07824] shrink-0 mt-0.5" />
                <span>
                  <strong>Astuce mobile :</strong> téléchargez l&apos;image de votre ticket
                  ci-dessus. Si cette page se ferme, vous pourrez toujours la réafficher via{' '}
                  <strong>« Retrouver mon ticket »</strong> avec la référence{' '}
                  <strong className="font-mono">{statusData.orderReference}</strong> et votre
                  numéro de téléphone.
                </span>
              </div>
            </div>
          </div>

          {/* Solde du client : recharge (reste du paiement minimum) ou achat payé avec le solde */}
          {deliveredTicket.wallet && (
            <div
              data-testid="delivered-wallet"
              className="p-4 rounded-[20px] bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2"
            >
              <div className="flex items-center gap-1.5 font-bold text-sm">
                <Wallet className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Votre solde : {formatPriceXOF(deliveredTicket.wallet.balanceXOF)}
                </span>
              </div>
              {deliveredTicket.wallet.creditedXOF > 0 && (
                <p>
                  {formatPriceXOF(deliveredTicket.wallet.creditedXOF)} de votre paiement ont été gardés
                  pour votre prochain ticket. Au prochain achat, choisissez{' '}
                  <strong>« Payer avec mon solde »</strong> : pas besoin de repayer.
                </p>
              )}
              {deliveredTicket.wallet.debitedXOF > 0 && (
                <p>
                  Ce ticket a été payé avec votre solde ({formatPriceXOF(deliveredTicket.wallet.debitedXOF)}).
                </p>
              )}
              {deliveredTicket.wallet.pin && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-emerald-200">
                  <span className="font-semibold">Votre code solde (gardez-le) :</span>
                  <strong
                    className="font-mono text-lg tracking-[0.3em] text-emerald-800"
                    data-testid="delivered-wallet-pin"
                  >
                    {deliveredTicket.wallet.pin}
                  </strong>
                </div>
              )}
            </div>
          )}

          {/* Instructions d'accès Hotspot lorsque l'URL de connexion auto n'est pas disponible */}
          {!deliveredTicket.hotspotLoginForm?.actionUrl && (
            <div
              data-testid="direct-hotspot-instructions"
              className="p-4 rounded-[20px] bg-white border border-surface-border text-xs text-ink-secondary leading-relaxed space-y-2 shadow-bento print:hidden"
            >
              <div className="flex items-center gap-1.5 font-bold text-ink-primary">
                <Wifi className="w-4 h-4 text-brand-cobalt shrink-0" />
                <span>Comment vous connecter au Wi-Fi Hotspot :</span>
              </div>
              <ol className="space-y-1 list-decimal list-inside text-slate-600">
                <li>
                  Téléchargez d&apos;abord votre reçu ou copiez votre{' '}
                  {isVoucherMode ? 'code voucher' : 'identifiant et mot de passe'}.
                </li>
                <li>
                  Rejoignez le réseau Wi-Fi <strong>MIKXALINK Hotspot</strong> de votre zone : le
                  portail captif s&apos;ouvrira automatiquement.
                </li>
                <li>
                  {isVoucherMode ? (
                    <>
                      Saisissez votre code voucher unique{' '}
                      <strong className="font-mono text-slate-900">{deliveredTicket.code}</strong>{' '}
                      et validez.
                    </>
                  ) : (
                    <>
                      Saisissez l&apos;identifiant{' '}
                      <strong className="font-mono text-slate-900">
                        {deliveredTicket.username}
                      </strong>{' '}
                      et le mot de passe{' '}
                      <strong className="font-mono text-slate-900">
                        {deliveredTicket.password}
                      </strong>
                      .
                    </>
                  )}
                </li>
              </ol>
            </div>
          )}

          <div className="flex justify-center pt-1 print:hidden">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => navigate('/buy')}
            >
              Acheter un autre forfait
            </Button>
          </div>
        </div>
      ) : (
        /* ===================================================================== */
        /* ÉTATS AVANT LIVRAISON : pending / processing / provisioning / failed  */
        /* ===================================================================== */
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
              <h1 className="font-display text-lg sm:text-xl font-extrabold text-ink-primary pt-1">
                {statusData.planName}
              </h1>
              <p className="text-xs sm:text-sm text-ink-secondary">{currentMeta.description}</p>
            </div>

            <div className="text-right bg-surface-canvas px-3.5 py-2.5 rounded-2xl border border-surface-border shrink-0">
              <span className="text-[11px] text-ink-muted block">Montant</span>
              <span className="font-display text-lg font-black text-brand-navy tabular-nums">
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

          {/* CAS 3 : paid / ticket_provisioning */}
          {(statusData.status === 'paid' ||
            statusData.status === 'ticket_provisioning' ||
            (statusData.status === 'completed' && !deliveredTicket)) && (
            <div
              role="status"
              aria-live="polite"
              data-testid="state-ticket-provisioning"
              className="p-5 rounded-2xl bg-[#FFF4EB] border border-[#FBC9A2] space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-[#F07824] text-white flex items-center justify-center shrink-0">
                  <ServerCog className="w-5 h-5 animate-spin" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm sm:text-base font-bold text-brand-navy">
                    Votre ticket Wi-Fi est en cours de préparation
                  </h2>
                  <p className="text-xs sm:text-sm text-ink-secondary leading-relaxed">
                    {deliveryData?.message ||
                      'Paiement confirmé ! Nous synchronisons actuellement votre compte Hotspot sur le routeur MikroTik. Votre reçu apparaîtra ici dès la confirmation du routeur.'}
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

              <div className="flex items-center justify-between pt-1 text-xs text-ink-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand-cobalt" />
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
                <span>{deliveryData?.message || currentMeta.description}</span>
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
      )}
    </div>
  );
}

export default PublicOrderStatusPage;
