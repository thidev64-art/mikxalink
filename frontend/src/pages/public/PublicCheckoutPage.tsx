import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  Gauge,
  Phone,
  ShieldCheck,
  AlertCircle,
  MapPin,
  RefreshCw,
  CheckCircle2,
  FlaskConical,
  Wallet,
  KeyRound,
} from 'lucide-react';
import { recallWalletPin, rememberWalletPin } from '@/utils/walletPin';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { customerPhoneErrorMessage, normalizeCustomerPhone } from '@/utils/customerPhone';
import { Badge } from '@/components/ui/Badge';
import {
  publicBuyService,
  PublicPlanDto,
  PublicZoneDto,
  formatPlanDuration,
  formatDataLimit,
  formatPriceXOF,
  generateIdempotencyKey,
  ONLINE_MIN_PAYMENT_XOF,
  onlinePaymentForPlan,
} from '@/services/publicBuyService';


export function PublicCheckoutPage(): React.JSX.Element {
  const navigate = useNavigate();

  const [plan, setPlan] = useState<PublicPlanDto | null>(null);
  const [zones, setZones] = useState<PublicZoneDto[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(
    () => publicBuyService.getContext().zoneId
  );
  const [selectedZoneName, setSelectedZoneName] = useState<string | null>(
    () => publicBuyService.getContext().zoneName
  );
  const [loadingPlan, setLoadingPlan] = useState<boolean>(true);
  const [planError, setPlanError] = useState<string | null>(null);

  const [phoneNumber, setPhoneNumber] = useState<string>('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [testingPayment, setTestingPayment] = useState<boolean>(false);
  const [testModeEnabled, setTestModeEnabled] = useState<boolean>(false);
  // Paiement avec le solde du client (reste des paiements relevés au minimum de 200 F)
  const [showBalancePay, setShowBalancePay] = useState<boolean>(false);
  const [walletPin, setWalletPin] = useState<string>('');
  const [walletPinError, setWalletPinError] = useState<string | null>(null);
  const [payingWithBalance, setPayingWithBalance] = useState<boolean>(false);

  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey('idem_order'));

  const ctx = publicBuyService.getContext();
  const selectedPlanId = ctx.selectedPlanId;

  const fetchSelectedPlanAndZones = useCallback(async () => {
    if (!selectedPlanId) {
      setLoadingPlan(false);
      setPlanError('Aucun forfait sélectionné. Veuillez choisir un forfait dans le catalogue.');
      return;
    }

    setLoadingPlan(true);
    setPlanError(null);
    try {
      const [officialPlan, activeZones] = await Promise.all([
        publicBuyService.getPublicPlanById(selectedPlanId),
        publicBuyService.listPublicZones().catch(() => [] as PublicZoneDto[]),
      ]);
      setPlan(officialPlan);
      setZones(activeZones);

      const currentCtx = publicBuyService.getContext();
      if (!currentCtx.routerId && !currentCtx.zoneId && activeZones.length === 1) {
        setSelectedZoneId(activeZones[0].id);
        setSelectedZoneName(activeZones[0].name);
        publicBuyService.setHotspotContext({
          zoneId: activeZones[0].id,
          zoneName: activeZones[0].name,
        });
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Ce forfait est actuellement indisponible à la vente en ligne.';
      setPlanError(msg);
      setPlan(null);
    } finally {
      setLoadingPlan(false);
    }
  }, [selectedPlanId]);

  useEffect(() => {
    fetchSelectedPlanAndZones();
  }, [fetchSelectedPlanAndZones]);

  useEffect(() => {
    let active = true;
    publicBuyService.getPaymentTestModeStatus().then(({ enabled }) => {
      if (active) setTestModeEnabled(enabled);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectZoneOnCheckout = (zone: PublicZoneDto) => {
    setSelectedZoneId(zone.id);
    setSelectedZoneName(zone.name);
    if (submitError) setSubmitError(null);
    publicBuyService.setHotspotContext({
      zoneId: zone.id,
      zoneName: zone.name,
    });
    idempotencyKeyRef.current = generateIdempotencyKey('idem_order');
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPhoneNumber(val);
    if (phoneError) setPhoneError(null);
    if (submitError) setSubmitError(null);
    idempotencyKeyRef.current = generateIdempotencyKey('idem_order');
  };

  const validateAndCreateOrder = async () => {
    if (!plan) return null;

    const currentCtx = publicBuyService.getContext();
    const effectiveZoneId = selectedZoneId || currentCtx.zoneId || undefined;
    const effectiveRouterId = currentCtx.routerId || undefined;

    // Si plusieurs zones sont actives et qu'aucun routeur/zone n'est sélectionné, bloquer la commande
    if (zones.length > 1 && !effectiveZoneId && !effectiveRouterId) {
      setSubmitError(
        'Veuillez sélectionner votre zone Wi-Fi ci-dessus avant de confirmer votre commande.'
      );
      return null;
    }

    const normalizedPhone = normalizeCustomerPhone(phoneNumber);
    if (!normalizedPhone) {
      setPhoneError(customerPhoneErrorMessage(phoneNumber));
      return null;
    }

    return publicBuyService.createOrder({
      planId: plan.id,
      routerId: effectiveRouterId,
      zoneId: effectiveZoneId,
      phoneNumber: normalizedPhone,
      idempotencyKey: idempotencyKeyRef.current,
      linkLoginOnly: currentCtx.linkLoginOnly || undefined,
    });
  };

  const handleConfirmOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);

    try {
      const created = await validateAndCreateOrder();
      if (created) {
        navigate('/buy/payment');
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Impossible de créer votre commande pour le moment. Veuillez réessayer.';
      setSubmitError(msg);
      idempotencyKeyRef.current = generateIdempotencyKey('idem_order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleBalancePay = () => {
    const next = !showBalancePay;
    setShowBalancePay(next);
    setWalletPinError(null);
    if (next && !walletPin) {
      const phoneKey = normalizeCustomerPhone(phoneNumber);
      if (phoneKey) setWalletPin(recallWalletPin(phoneKey));
    }
  };

  const handlePayWithBalance = async () => {
    setSubmitError(null);
    const pin = walletPin.trim();
    if (!/^[0-9]{4}$/.test(pin)) {
      setWalletPinError('Le code solde a 4 chiffres : il est écrit sur le reçu de votre recharge.');
      return;
    }
    setWalletPinError(null);
    setPayingWithBalance(true);
    try {
      const created = await validateAndCreateOrder();
      if (!created) return;
      await publicBuyService.payWithBalance(created.orderReference, created.orderSecretToken, pin);
      const phoneKey = normalizeCustomerPhone(phoneNumber);
      if (phoneKey) rememberWalletPin(phoneKey, pin);
      navigate(`/buy/order/${encodeURIComponent(created.orderReference)}`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Impossible de payer avec votre solde pour le moment.';
      setSubmitError(msg);
      idempotencyKeyRef.current = generateIdempotencyKey('idem_order');
    } finally {
      setPayingWithBalance(false);
    }
  };

  const handleTestPayment = async () => {
    if (!testModeEnabled) return;
    setTestingPayment(true);
    setSubmitError(null);

    try {
      const created = await validateAndCreateOrder();
      if (!created) return;

      await publicBuyService.simulateDevelopmentPayment(
        created.orderReference,
        created.orderSecretToken,
        'confirmed'
      );

      navigate(`/buy/order/${encodeURIComponent(created.orderReference)}`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Impossible de simuler le paiement de test pour le moment.';
      setSubmitError(msg);
      idempotencyKeyRef.current = generateIdempotencyKey('idem_order');
    } finally {
      setTestingPayment(false);
    }
  };

  if (loadingPlan) {
    return (
      <Card
        role="status"
        data-testid="checkout-loading"
        className="p-8 text-center space-y-3"
      >
        <RefreshCw className="w-6 h-6 animate-spin text-brand-cobalt mx-auto" />
        <p className="text-sm font-medium text-ink-secondary">
          Vérification du forfait sélectionné auprès du serveur...
        </p>
      </Card>
    );
  }

  if (planError || !plan) {
    return (
      <Card
        role="alert"
        data-testid="checkout-plan-unavailable"
        className="p-6 text-center space-y-4 border-rose-200 bg-rose-50/50"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Forfait indisponible</h1>
          <p className="text-sm text-rose-700 max-w-md mx-auto">
            {planError || 'Ce forfait ne peut plus être commandé actuellement.'}
          </p>
        </div>
        <Button
          variant="black"
          size="md"
          onClick={() => navigate('/buy')}
          leftIcon={<ArrowLeft className="w-4 h-4" />}
        >
          Retourner aux forfaits
        </Button>
      </Card>
    );
  }

  const dataCap = formatDataLimit(plan.dataLimitBytes);
  const online = onlinePaymentForPlan(plan);
  const chargeXOF = online.amountXOF;
  const topUpXOF = online.walletTopUpXOF;
  const feeXOF = online.feeXOF;
  const busy = submitting || testingPayment || payingWithBalance;

  return (
    <div className="space-y-5" data-testid="checkout-page">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/buy')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-brand-cobalt transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Changer de forfait</span>
        </button>

        {selectedZoneName && (
          <Badge variant="info" size="sm" className="gap-1" data-testid="checkout-zone-badge">
            <MapPin className="w-3 h-3" />
            <span>{selectedZoneName}</span>
          </Badge>
        )}
      </div>

      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink-primary tracking-tight">
          Confirmez votre commande
        </h1>
        <p className="text-sm text-ink-secondary">
          Vérifiez le forfait choisi et indiquez votre numéro de téléphone pour passer au paiement.
        </p>
      </div>

      {/* Récapitulatif du forfait lu depuis le backend */}
      <div className="hero-orange-card rounded-[22px] p-5 text-white space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-white/85">
              Forfait sélectionné
            </span>
            <h2 className="font-display text-lg font-bold text-white mt-0.5" data-testid="checkout-plan-name">
              {plan.name}
            </h2>
            {plan.description && (
              <p className="text-xs text-white/85 mt-0.5">{plan.description}</p>
            )}
          </div>
          <div className="text-right shrink-0">
            <span className="text-[11px] text-white/80 block">Montant officiel</span>
            <span
              className="font-display text-xl font-bold text-white tabular-nums"
              data-testid="checkout-plan-price"
            >
              {formatPriceXOF(plan.priceAmountXOF)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-white/20 text-xs text-white/95">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <Clock className="w-3.5 h-3.5 text-[#FFC247]" />
            <span>Durée : {formatPlanDuration(plan.durationMinutes)}</span>
          </span>
          {plan.rateLimit && (
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Gauge className="w-3.5 h-3.5 text-[#FFC247]" />
              <span>Débit : {plan.rateLimit}</span>
            </span>
          )}
          {dataCap && <span className="font-medium">• Volume : {dataCap}</span>}
        </div>
      </div>

      {/* Sélecteur de zone de secours si plusieurs zones sont actives et qu'aucune n'a encore été choisie */}
      {zones.length > 1 && !ctx.routerId && (
        <Card
          data-testid="checkout-zone-selector"
          className="p-4 sm:p-5 border-surface-border bg-white space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-brand-cobalt shrink-0" />
              <h2 className="text-sm font-bold text-ink-primary">
                Zone Wi-Fi de connexion
              </h2>
            </div>
            {!selectedZoneId && (
              <Badge variant="warning" size="sm">
                Sélection requise
              </Badge>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {zones.map((zone) => {
              const isSelected = selectedZoneId === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => handleSelectZoneOnCheckout(zone)}
                  data-testid={`checkout-select-zone-${zone.id}`}
                  className={`text-left p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-brand-navy text-white border-brand-navy font-bold shadow-navy'
                      : 'bg-surface-canvas text-ink-primary border-surface-border hover:border-brand-cobalt/60'
                  }`}
                >
                  <span className="text-xs sm:text-sm">{zone.name}</span>
                  {isSelected && <CheckCircle2 className="w-4 h-4 text-[#FFC247] shrink-0" />}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Formulaire de commande */}
      <Card className="p-5 sm:p-6">
        <form onSubmit={handleConfirmOrder} className="space-y-4" noValidate>
          <Input
            id="buyer-phone"
            label="Votre numéro de téléphone (Mobile Money / Contact)"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Ex : 90 11 22 33"
            maxLength={20}
            value={phoneNumber}
            onChange={handlePhoneChange}
            error={phoneError || undefined}
            helperText="Les 8 chiffres de votre numéro T-Money ou Moov, sans le montant."
            leftIcon={<Phone className="w-4 h-4" />}
            required
            disabled={submitting}
            data-testid="checkout-phone-input"
          />

          {submitError && (
            <div
              role="alert"
              data-testid="checkout-submit-error"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{submitError}</span>
            </div>
          )}

          {topUpXOF > 0 && (
            <div
              data-testid="checkout-topup-info"
              className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900"
            >
              <Wallet className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Le paiement Mobile Money commence à <strong>{formatPriceXOF(ONLINE_MIN_PAYMENT_XOF)}</strong>.
                Vous recevez ce ticket tout de suite, et les{' '}
                <strong>{formatPriceXOF(topUpXOF)} restants</strong> sont gardés sur votre solde pour
                votre prochain ticket, sans repayer.
              </span>
            </div>
          )}

          {(feeXOF > 0 || topUpXOF > 0) && (
            <div
              data-testid="checkout-amount-breakdown"
              className="p-3.5 rounded-xl bg-white border border-surface-border text-xs text-ink-secondary space-y-1.5"
            >
              <div className="flex justify-between">
                <span>Ticket {plan.name}</span>
                <span className="tabular-nums">{formatPriceXOF(plan.priceAmountXOF)}</span>
              </div>
              {topUpXOF > 0 && (
                <div className="flex justify-between">
                  <span>Ajouté à votre solde</span>
                  <span className="tabular-nums">{formatPriceXOF(topUpXOF)}</span>
                </div>
              )}
              {feeXOF > 0 && (
                <div className="flex justify-between" data-testid="checkout-fee-line">
                  <span>Frais Mobile Money</span>
                  <span className="tabular-nums">{formatPriceXOF(feeXOF)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-surface-border font-bold text-ink-primary">
                <span>Total à payer</span>
                <span className="tabular-nums">{formatPriceXOF(chargeXOF)}</span>
              </div>
              {feeXOF > 0 && (
                <p className="text-[11px] text-ink-muted pt-0.5">
                  Pas de frais en payant avec votre solde ou chez un vendeur.
                </p>
              )}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start gap-2.5 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Aucun compte n&apos;est requis. Après confirmation du paiement, votre ticket Wi-Fi
              s&apos;affichera directement sur votre écran.
            </span>
          </div>

          <div className="pt-2 flex flex-col gap-2.5">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={submitting}
              disabled={busy && !submitting}
              rightIcon={<ArrowRight className="w-4 h-4" />}
              data-testid="checkout-submit-btn"
              className="w-full rounded-full font-bold"
            >
              Payer {formatPriceXOF(chargeXOF)}
            </Button>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60">
              <button
                type="button"
                onClick={handleToggleBalancePay}
                disabled={busy}
                data-testid="checkout-balance-toggle"
                className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-emerald-800 cursor-pointer"
              >
                <Wallet className="w-4 h-4" />
                J&apos;ai un solde : payer avec mon solde
              </button>
              {showBalancePay && (
                <div className="px-4 pb-4 space-y-3" data-testid="checkout-balance-panel">
                  <Input
                    id="wallet-pin"
                    label="Votre code solde (4 chiffres)"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="••••"
                    maxLength={4}
                    value={walletPin}
                    onChange={(e) => {
                      setWalletPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                      if (walletPinError) setWalletPinError(null);
                    }}
                    error={walletPinError || undefined}
                    helperText="Écrit sur le reçu de votre recharge. Oublié ? Demandez-le au vendeur."
                    leftIcon={<KeyRound className="w-4 h-4" />}
                    disabled={busy}
                    data-testid="checkout-wallet-pin"
                  />
                  <Button
                    type="button"
                    variant="black"
                    size="md"
                    isLoading={payingWithBalance}
                    disabled={busy && !payingWithBalance}
                    onClick={handlePayWithBalance}
                    data-testid="checkout-balance-pay-btn"
                    className="w-full rounded-full font-bold"
                  >
                    Payer {formatPriceXOF(plan.priceAmountXOF)} avec mon solde
                  </Button>
                </div>
              )}
            </div>

            {testModeEnabled && (
              <Button
                type="button"
                variant="outline"
                size="md"
                isLoading={testingPayment}
                disabled={submitting}
                onClick={handleTestPayment}
                leftIcon={<FlaskConical className="w-4 h-4 text-[#F07824]" />}
                data-testid="checkout-test-pay-btn"
                className="w-full rounded-full border-dashed border-[#FBC9A2] bg-[#FFF4EB] text-[#171717] hover:bg-[#FFE4CE] font-semibold"
              >
                Tester le paiement
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => navigate('/buy')}
              disabled={submitting || testingPayment}
              className="w-full"
            >
              Retour
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export default PublicCheckoutPage;
