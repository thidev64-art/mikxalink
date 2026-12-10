import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Phone,
  ReceiptText,
  ArrowLeft,
  AlertCircle,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { publicBuyService } from '@/services/publicBuyService';

const PHONE_REGEX = /^\+?[0-9]{8,15}$/;

export function PublicRecoverTicketPage(): React.JSX.Element {
  const navigate = useNavigate();

  const [orderReference, setOrderReference] = useState<string>('');
  const [phoneNumber, setPhoneNumber] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanRef = orderReference.trim().toUpperCase();
    const cleanPhone = phoneNumber.replace(/\s+/g, '').trim();

    if (cleanRef.length < 3) {
      setError('Veuillez saisir votre référence de commande (ex: CMD-2026-A1B2C3D4).');
      return;
    }

    if (!PHONE_REGEX.test(cleanPhone)) {
      setError(
        'Veuillez saisir le numéro de téléphone utilisé lors de l’achat (8 à 15 chiffres, ex: 90112233 ou +22890112233).'
      );
      return;
    }

    setSubmitting(true);
    try {
      const recovered = await publicBuyService.recoverOrder(cleanRef, cleanPhone);
      navigate(`/buy/order/${encodeURIComponent(recovered.orderReference)}`, { replace: true });
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de retrouver cette commande. Vérifiez la référence et le numéro de téléphone.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="recover-ticket-page">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/buy')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-brand-cobalt transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Retour aux forfaits</span>
        </button>
      </div>

      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink-primary tracking-tight">
          Retrouver mon ticket Wi-Fi
        </h1>
        <p className="text-sm text-ink-secondary">
          La page s&apos;est fermée après votre paiement ? Saisissez votre référence de commande et
          le numéro de téléphone utilisé lors de l&apos;achat pour réafficher votre reçu.
        </p>
      </div>

      <Card className="p-5 sm:p-6">
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            id="recover-order-reference"
            label="Référence de commande"
            placeholder="Ex: CMD-2026-A1B2C3D4"
            value={orderReference}
            onChange={(e) => {
              setOrderReference(e.target.value.toUpperCase());
              if (error) setError(null);
            }}
            leftIcon={<ReceiptText className="w-4 h-4" />}
            disabled={submitting}
            required
            data-testid="recover-reference-input"
          />

          <Input
            id="recover-phone-number"
            label="Numéro de téléphone utilisé à l'achat"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Ex: +22890112233 ou 90112233"
            value={phoneNumber}
            onChange={(e) => {
              setPhoneNumber(e.target.value);
              if (error) setError(null);
            }}
            leftIcon={<Phone className="w-4 h-4" />}
            disabled={submitting}
            required
            data-testid="recover-phone-input"
          />

          {error && (
            <div
              role="alert"
              data-testid="recover-error"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start gap-2.5 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Vérification sécurisée : la combinaison référence + téléphone garantit que seul
              l&apos;acheteur peut réafficher et télécharger son ticket Wi-Fi.
            </span>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={submitting}
            leftIcon={<Search className="w-4 h-4" />}
            rightIcon={<ArrowRight className="w-4 h-4" />}
            data-testid="recover-submit-btn"
            className="w-full rounded-full font-bold"
          >
            Retrouver mon ticket
          </Button>
        </form>
      </Card>
    </div>
  );
}

export default PublicRecoverTicketPage;
