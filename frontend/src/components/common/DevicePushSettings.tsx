import React, { useEffect, useState } from 'react';
import { Bell, Download, Loader2, Smartphone } from 'lucide-react';
import {
  canPromptInstall,
  disablePush,
  enablePush,
  getPushState,
  isIos,
  isStandalone,
  onInstallAvailabilityChange,
  promptInstall,
  sendTestPush,
  type PushState,
} from '@/lib/pwa';

/** Bas du panneau Notifications : recevoir les alertes sur ce téléphone / cet ordinateur, et installer l'application. */
export function DevicePushSettings(): React.JSX.Element | null {
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [installable, setInstallable] = useState(canPromptInstall());

  useEffect(() => {
    getPushState().then(setState).catch(() => setState('unsupported'));
    return onInstallAvailabilityChange(() => setInstallable(canPromptInstall()));
  }, []);

  const run = async (fn: () => Promise<PushState>, ok?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await fn();
      setState(next);
      if (next === 'denied') setMessage('Notifications bloquées : autorisez-les dans les réglages du navigateur pour ce site.');
      else if (ok && next === 'on') setMessage(ok);
    } catch (err: any) {
      setMessage(err?.message || 'Action impossible');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await sendTestPush();
      setMessage(r.sent > 0 ? 'Notification de test envoyée : elle doit apparaître dans quelques secondes.' : 'Aucun appareil abonné trouvé : réactivez les notifications.');
    } catch (err: any) {
      setMessage(err?.message || 'Envoi impossible');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'loading' || state === 'disabled-server') return null;
  const iosNeedsInstall = isIos() && !isStandalone();

  return (
    <div className="px-5 py-3 border-t border-[#F1F2F4] bg-[#FAFAFB] space-y-2 text-[12px]">
      {state === 'unsupported' ? (
        iosNeedsInstall ? (
          <p className="text-[#525252] flex gap-2">
            <Smartphone className="w-4 h-4 shrink-0 text-[#F07824]" />
            Sur iPhone : touchez Partager puis « Sur l’écran d’accueil », ouvrez Mikxalink depuis l’icône, puis activez les notifications ici.
          </p>
        ) : (
          <p className="text-[#9CA3AF]">Ce navigateur ne permet pas les notifications sur l’appareil.</p>
        )
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold text-[#171717]">
            <Bell className="w-3.5 h-3.5 text-[#F07824]" />
            {state === 'on' ? 'Alertes actives sur cet appareil' : 'Recevoir les alertes sur cet appareil'}
          </span>
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#9CA3AF]" />
          ) : state === 'on' ? (
            <span className="flex gap-1.5">
              <button type="button" onClick={() => void test()} className="rounded-full px-2.5 py-1 font-semibold text-[#171717] bg-white border border-[#E8EAED] hover:bg-[#F1F2F4] cursor-pointer">
                Tester
              </button>
              <button type="button" onClick={() => void run(disablePush)} className="rounded-full px-2.5 py-1 font-semibold text-[#6B7280] hover:text-rose-600 cursor-pointer">
                Couper
              </button>
            </span>
          ) : (
            <button
              type="button"
              disabled={state === 'denied'}
              onClick={() => void run(enablePush, 'C’est activé : ventes, paiements et alertes routeur arriveront même application fermée.')}
              className="rounded-full px-3 py-1 font-semibold text-white bg-[#F07824] hover:bg-[#D9661A] disabled:opacity-50 cursor-pointer"
            >
              Activer
            </button>
          )}
        </div>
      )}
      {installable && !isStandalone() && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          className="w-full flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 font-semibold text-[#171717] bg-white border border-[#E8EAED] hover:bg-[#F1F2F4] cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Installer l’application sur cet appareil
        </button>
      )}
      {message && <p className="text-[#525252]">{message}</p>}
    </div>
  );
}
