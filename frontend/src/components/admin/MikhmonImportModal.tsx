import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  routerService,
  type MikhmonAnalysisDto,
  type MikhmonImportResultDto,
  type MikhmonProfileAnalysisDto,
} from '@/services/routerService';

/** Limite côté serveur (quota gratuit de la base). */
const MAX_TICKETS = 3000;

function formatMinutes(m: number | null): string {
  if (!m) return '—';
  if (m % 1440 === 0) return `${m / 1440} j`;
  if (m % 60 === 0) return `${m / 60} h`;
  return m > 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m} min`;
}

type Choice = { selected: boolean; planName: string; priceXOF: string };

export function MikhmonImportModal({
  routerId,
  routerName,
  onClose,
}: {
  routerId: string;
  routerName: string;
  onClose: () => void;
}): React.JSX.Element {
  const [analysis, setAnalysis] = useState<MikhmonAnalysisDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [include, setInclude] = useState({ unused: true, active: true, finished: false });
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<MikhmonImportResultDto | null>(null);

  useEffect(() => {
    routerService
      .analyzeMikhmonImport(routerId)
      .then((a) => {
        setAnalysis(a);
        const next: Record<string, Choice> = {};
        for (const p of a.profiles) {
          next[p.name] = {
            // Par défaut : profils Mikhmon libres qui ont des tickets à suivre
            selected: Boolean(p.mikhmon) && !p.usedByPlan && p.counts.total > p.counts.alreadyTracked,
            planName: p.suggested.planName,
            priceXOF: String(p.suggested.priceXOF || ''),
          };
        }
        setChoices(next);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Analyse impossible'));
  }, [routerId]);

  const importable = (p: MikhmonProfileAnalysisDto) => !p.usedByPlan || p.usedByPlan.imported;
  const toImport = useMemo(() => {
    if (!analysis) return 0;
    return analysis.profiles
      .filter((p) => choices[p.name]?.selected && importable(p))
      .reduce(
        (n, p) =>
          n +
          (include.unused ? p.counts.unused : 0) +
          (include.active ? p.counts.active : 0) +
          (include.finished ? p.counts.finished + p.counts.disabled : 0),
        0
      );
  }, [analysis, choices, include]);

  const setChoice = (name: string, patch: Partial<Choice>) =>
    setChoices((c) => ({ ...c, [name]: { ...c[name], ...patch } }));

  const runImport = async () => {
    if (!analysis) return;
    setImporting(true);
    setError(null);
    try {
      const profiles = analysis.profiles
        .filter((p) => choices[p.name]?.selected && importable(p))
        .map((p) => ({
          profileName: p.name,
          planName: choices[p.name].planName.trim() || undefined,
          priceXOF: choices[p.name].priceXOF ? Math.max(0, Math.round(Number(choices[p.name].priceXOF))) : undefined,
        }));
      setResult(await routerService.runMikhmonImport(routerId, { profiles, include }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Import impossible');
    } finally {
      setImporting(false);
    }
  };

  const selectedCount = analysis ? analysis.profiles.filter((p) => choices[p.name]?.selected && importable(p)).length : 0;

  return (
    <Modal
      isOpen
      onClose={importing ? () => undefined : onClose}
      title={`Importer depuis Mikhmon — ${routerName}`}
      description="Mikxalink relit les profils et les tickets déjà présents sur le routeur pour les suivre comme les nouveaux. Rien n’est modifié sur le routeur : les clients ne sont pas dérangés."
      size="xl"
      footer={
        result ? (
          <Button type="button" onClick={onClose}>Fermer</Button>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={onClose} disabled={importing}>Annuler</Button>
            <Button
              type="button"
              onClick={() => void runImport()}
              disabled={!analysis || importing || selectedCount === 0 || toImport > MAX_TICKETS}
            >
              {importing ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
              Importer {toImport} ticket{toImport > 1 ? 's' : ''}
            </Button>
          </>
        )
      }
    >
      {error && (
        <div className="mb-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
        </div>
      )}

      {!analysis && !error && (
        <div className="py-10 flex items-center justify-center gap-2 text-sm text-ink-secondary">
          <Loader2 className="w-4 h-4 animate-spin" /> Lecture des profils et des tickets du routeur…
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
            <div className="flex items-center gap-2 font-semibold mb-1">
              <CheckCircle2 className="w-4 h-4" /> Import terminé
            </div>
            <ul className="list-disc ml-5 space-y-0.5">
              <li>{result.plansCreated} forfait{result.plansCreated > 1 ? 's' : ''} importé{result.plansCreated > 1 ? 's' : ''}{result.plansReused ? `, ${result.plansReused} déjà présent${result.plansReused > 1 ? 's' : ''}` : ''}</li>
              <li>{result.ticketsImported.unused} ticket{result.ticketsImported.unused > 1 ? 's' : ''} pas encore utilisé{result.ticketsImported.unused > 1 ? 's' : ''} (stock des vendeurs)</li>
              <li>{result.ticketsImported.active} ticket{result.ticketsImported.active > 1 ? 's' : ''} en cours d’utilisation</li>
              {result.ticketsImported.finished + result.ticketsImported.disabled > 0 && (
                <li>{result.ticketsImported.finished + result.ticketsImported.disabled} ticket(s) terminé(s) ou désactivé(s), pour l’historique</li>
              )}
              {result.skippedAlreadyTracked > 0 && <li>{result.skippedAlreadyTracked} déjà suivi(s) par Mikxalink, ignoré(s)</li>}
            </ul>
          </div>
          {result.errors.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Non importés : {result.errors.join(' · ')}
            </div>
          )}
          <p className="text-xs text-ink-secondary">
            Les forfaits importés apparaissent dans Forfaits avec la mention « importé de Mikhmon ». Ceux qui ont un prix sont
            actifs : ils se vendent en ligne et par lots de tickets, comme vos forfaits Mikxalink. Les tickets sont créés dans
            le profil Mikhmon existant, sans jamais le modifier.
          </p>
        </div>
      )}

      {analysis && !result && (
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary">
            {analysis.totalUsers} utilisateur{analysis.totalUsers > 1 ? 's' : ''} Hotspot sur le routeur. Cochez les profils dont
            les tickets doivent être suivis. Les profils sans marque Mikhmon (comptes d’administration, essais…) sont décochés.
          </p>

          <div className="border border-surface-border rounded-lg divide-y divide-surface-border">
            {analysis.profiles.map((p) => {
              const c = choices[p.name];
              const locked = !importable(p);
              return (
                <div key={p.name} className={`p-3 ${locked ? 'bg-slate-50' : ''}`}>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={locked}
                      checked={Boolean(c?.selected) && !locked}
                      onChange={(e) => setChoice(p.name, { selected: e.target.checked })}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-primary">
                        {p.name}
                        {p.mikhmon ? (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">Mikhmon</span>
                        ) : (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">autre</span>
                        )}
                        {p.usedByPlan && (
                          <span className="text-[11px] font-normal text-ink-secondary">
                            {p.usedByPlan.imported ? `déjà importé (${p.usedByPlan.name})` : `forfait Mikxalink « ${p.usedByPlan.name} » : déjà suivi`}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-secondary mt-0.5">
                        Validité {formatMinutes(p.suggested.validityMinutes)} · durée {formatMinutes(p.suggested.durationMinutes)}
                        {p.rateLimit ? ` · débit ${p.rateLimit}` : ''} — {p.counts.unused} non utilisé{p.counts.unused > 1 ? 's' : ''},{' '}
                        {p.counts.active} en cours, {p.counts.finished + p.counts.disabled} terminé{p.counts.finished + p.counts.disabled > 1 ? 's' : ''}
                        {p.counts.alreadyTracked ? `, ${p.counts.alreadyTracked} déjà suivi${p.counts.alreadyTracked > 1 ? 's' : ''}` : ''}
                      </div>
                    </div>
                  </label>
                  {c?.selected && !locked && !p.usedByPlan && (
                    <div className="mt-2 ml-6 grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-ink-secondary">
                        Nom du forfait dans Mikxalink
                        <input
                          className="mt-0.5 w-full h-8 px-2 rounded-md border border-surface-border text-sm text-ink-primary"
                          value={c.planName}
                          maxLength={80}
                          onChange={(e) => setChoice(p.name, { planName: e.target.value })}
                        />
                      </label>
                      <label className="text-[11px] text-ink-secondary">
                        Prix (FCFA)
                        <input
                          className="mt-0.5 w-full h-8 px-2 rounded-md border border-surface-border text-sm text-ink-primary"
                          inputMode="numeric"
                          value={c.priceXOF}
                          onChange={(e) => setChoice(p.name, { priceXOF: e.target.value.replace(/[^\d]/g, '') })}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={include.unused} onChange={(e) => setInclude({ ...include, unused: e.target.checked })} />
              Tickets pas encore utilisés (stock des vendeurs)
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={include.active} onChange={(e) => setInclude({ ...include, active: e.target.checked })} />
              Tickets en cours
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={include.finished} onChange={(e) => setInclude({ ...include, finished: e.target.checked })} />
              Tickets terminés (historique)
            </label>
          </div>
          {toImport > MAX_TICKETS && (
            <p className="text-xs text-rose-700">
              {toImport} tickets : c’est plus que le maximum d’un import ({MAX_TICKETS}). Décochez les tickets terminés ou importez
              les profils en plusieurs fois.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

export default MikhmonImportModal;
