// ÉCHÉANCES DU DOSSIER : ce qui ne tombe pas tous les mois (loyer annuel, assurance, impôt, achat de matériel,
// emprunt trimestriel, rentrée exceptionnelle), noté une fois (table client_cash_events) pour revenir seul dans la
// trésorerie projetée du prévisionnel et dans la trésorerie à 13 semaines du rapport.
// Chaque ajout, correction ou suppression est enregistré tout de suite ; la grille du prévisionnel se recalcule.
// Le calcul est celui du rapport : supabase/functions/_shared/cashEvents.ts.
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Loader2, Pencil, Plus, Trash2, X, Check } from 'lucide-react';
import { cleanEvents, nextOccurrence, rhythmLabel, RHYTHMS, type CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { askConfirm } from '@/components/common/ConfirmDialog';

const COLS = 'id, label, amount, direction, first_date, every_months, until_date, spread_months, note';
const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR');
const dfr = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthEnd = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10);
const field = 'h-9 w-full rounded border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

type Draft = { id?: string; label: string; amount: string; direction: 'out' | 'in'; first_date: string; every_months: number; until_date: string; counted: boolean; spread: string; note: string };
const blank = (date: string): Draft => ({ label: '', amount: '', direction: 'out', first_date: date, every_months: 0, until_date: '', counted: false, spread: '12', note: '' });
const toDraft = (e: CashEvent): Draft => ({ id: e.id, label: e.label, amount: String(e.amount), direction: e.direction, first_date: e.first_date, every_months: e.every_months,
  until_date: e.until_date ?? '', counted: e.spread_months > 0, spread: String(e.spread_months || 12), note: e.note ?? '' });

export function CashEventsPanel({ clientId, currency, period, onChange }: { clientId: string; currency: string; period: string; onChange?: (events: CashEvent[]) => void }) {
  const [events, setEvents] = useState<CashEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const asOf = useMemo(() => monthEnd(period), [period]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setErr(null);
      const { data, error } = await supabase.from('client_cash_events' as never).select(COLS).eq('client_id', clientId);
      if (!alive) return;
      if (error) { if (/client_cash_events|schema cache|does not exist/i.test(error.message)) setMissingTable(true); else setErr(error.message); }
      setEvents(cleanEvents(data ?? [])); setLoading(false);
    })();
    return () => { alive = false; };
  }, [clientId]);
  useEffect(() => { onChange?.(events); }, [events, onChange]);

  // Dans l'ordre où elles tombent : la prochaine échéance d'abord, les échéances passées à la fin.
  const rows = useMemo(() => events.map((e) => ({ e, next: nextOccurrence(e, asOf) }))
    .sort((a, b) => (a.next ?? '9999') < (b.next ?? '9999') ? -1 : (a.next ?? '9999') > (b.next ?? '9999') ? 1 : a.e.label.localeCompare(b.e.label)), [events, asOf]);

  const save = async () => {
    if (!draft) return;
    const amount = Number(draft.amount.replace(/\s/g, '').replace(',', '.'));
    const [clean] = cleanEvents([{ label: draft.label, amount, direction: draft.direction, first_date: draft.first_date, every_months: draft.every_months,
      until_date: draft.every_months > 0 ? draft.until_date : null, spread_months: draft.counted ? (draft.every_months > 0 ? draft.every_months : Number(draft.spread) || 12) : 0, note: draft.note }]);
    if (!clean) { setErr('Il faut un libellé, un montant supérieur à zéro et une date.'); return; }
    setSaving(true); setErr(null);
    const { data: u } = await supabase.auth.getUser();
    const row = { ...clean, client_id: clientId, updated_at: new Date().toISOString(), updated_by: u.user?.id ?? null };
    const res = draft.id
      ? await supabase.from('client_cash_events' as never).update(row as never).eq('id', draft.id).select(COLS).maybeSingle()
      : await supabase.from('client_cash_events' as never).insert(row as never).select(COLS).maybeSingle();
    setSaving(false);
    if (res.error) { setErr(res.error.message); return; }
    const [saved] = cleanEvents([res.data ?? { ...clean, id: draft.id }]);
    setEvents((prev) => (draft.id ? prev.map((x) => (x.id === draft.id ? saved : x)) : [...prev, saved]));
    setDraft(null);
  };
  const remove = async (e: CashEvent) => {
    if (!e.id || !(await askConfirm({ title: `Supprimer l’échéance « ${e.label} » ?`, description: 'Elle disparaît des 13 semaines de trésorerie du dossier.', confirmLabel: 'Supprimer', danger: true }))) return;
    setErr(null);
    const { error } = await supabase.from('client_cash_events' as never).delete().eq('id', e.id);
    if (error) { setErr(error.message); return; }
    setEvents((prev) => prev.filter((x) => x.id !== e.id));
    if (draft?.id === e.id) setDraft(null);
  };

  if (loading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Chargement des échéances…</div>;
  if (missingTable) return <p className="text-sm text-warn">Les échéances ne sont pas encore activées sur cette base (table à créer). Préviens l'équipe technique.</p>;

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  return (
    <div className="space-y-4">
      {err && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}

      {rows.length === 0 && !draft && (
        <p className="rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">
          Aucune échéance notée. Ajoute ici ce qui ne tombe pas tous les mois : un loyer payé à l'année, une assurance, un impôt, un achat de matériel, une échéance d'emprunt.
        </p>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Prochaine date</th>
                <th className="px-3 py-2 font-medium">Échéance</th>
                <th className="px-3 py-2 font-medium">Rythme</th>
                <th className="px-3 py-2 font-medium">Dans les charges du prévisionnel</th>
                <th className="px-3 py-2 text-right font-medium">Montant ({currency})</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, next }) => (
                <tr key={e.id ?? e.label + e.first_date} className={`border-t align-top ${next ? '' : 'text-muted-foreground'} ${draft?.id && draft.id === e.id ? 'bg-primary/5' : ''}`}>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{next ? dfr(next) : 'Passée'}</td>
                  <td className="px-3 py-2 min-w-[180px]">
                    <span className="font-medium text-foreground">{e.label}</span>
                    {e.note && <span className="block text-xs text-muted-foreground">{e.note}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{rhythmLabel(e.every_months)}{e.until_date ? <span className="block text-xs text-muted-foreground">jusqu'au {dfr(e.until_date)}</span> : null}</td>
                  <td className="px-3 py-2">{e.spread_months > 0
                    ? <>Déjà comptée<span className="block text-xs text-muted-foreground">{fmt(e.amount / (e.every_months || e.spread_months))} par mois dans le résultat</span></>
                    : <>En plus des charges<span className="block text-xs text-muted-foreground">sort de la trésorerie à sa date</span></>}</td>
                  <td className={`px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap ${e.direction === 'in' ? 'text-good' : 'text-foreground'}`}>{e.direction === 'in' ? '+' : '−'}{fmt(e.amount)}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap text-right">
                    <Button variant="ghost" size="sm" onClick={() => { setErr(null); setDraft(toDraft(e)); }} title="Corriger" aria-label={`Corriger ${e.label}`}><Pencil className="w-3.5 h-3.5" /></Button>
                    <Button variant="ghost" size="sm" onClick={() => remove(e)} title="Supprimer" aria-label={`Supprimer ${e.label}`}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!draft && (
        <Button variant="outline" size="sm" onClick={() => { setErr(null); setDraft(blank(asOf)); }}><Plus className="w-3.5 h-3.5 mr-1.5" /> Ajouter une échéance</Button>
      )}

      {draft && (
        <div className="rounded-lg border bg-muted/30 p-4 space-y-3" data-cash-event-form>
          <div className="flex items-center justify-between">
            <b className="text-sm">{draft.id ? 'Corriger l\'échéance' : 'Nouvelle échéance'}</b>
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)} aria-label="Fermer"><X className="w-4 h-4" /></Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="space-y-1 text-xs text-muted-foreground xl:col-span-2">Ce que c'est
              <input className={field} value={draft.label} placeholder="Loyer annuel, assurance, impôt, four neuf…" onChange={(e) => set({ label: e.target.value })} autoFocus />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Montant ({currency})
              <input className={`${field} text-right tabular-nums`} inputMode="decimal" value={draft.amount} placeholder="0" onChange={(e) => set({ amount: e.target.value })} />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Sens
              <select className={field} value={draft.direction} onChange={(e) => set({ direction: e.target.value === 'in' ? 'in' : 'out' })}>
                <option value="out">Sortie d'argent</option>
                <option value="in">Entrée d'argent</option>
              </select>
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">{draft.every_months > 0 ? 'Date de la prochaine échéance' : 'Date de l\'échéance'}
              <input type="date" className={field} value={draft.first_date} onChange={(e) => set({ first_date: e.target.value })} />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Rythme
              <select className={field} value={draft.every_months} onChange={(e) => set({ every_months: Number(e.target.value) })}>
                {RHYTHMS.map((r) => <option key={r.months} value={r.months}>{r.label}</option>)}
              </select>
            </label>
            {draft.every_months > 0 && (
              <label className="space-y-1 text-xs text-muted-foreground">Jusqu'au (facultatif)
                <input type="date" className={field} value={draft.until_date} onChange={(e) => set({ until_date: e.target.value })} />
              </label>
            )}
            <label className="space-y-1 text-xs text-muted-foreground xl:col-span-2">Note (facultatif)
              <input className={field} value={draft.note} placeholder="Bail, contrat, référence…" onChange={(e) => set({ note: e.target.value })} />
            </label>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-xs text-muted-foreground">Cette somme est-elle déjà dans les charges mensuelles du prévisionnel ?</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" name="counted" checked={!draft.counted} onChange={() => set({ counted: false })} />
              <span><b>Non, elle s'ajoute aux charges.</b> <span className="text-muted-foreground">Matériel, impôt, échéance d'emprunt, dépôt : la trésorerie baisse du montant entier à la date.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" name="counted" checked={draft.counted} onChange={() => set({ counted: true })} />
              <span><b>Oui, elle est comptée chaque mois dans le résultat.</b> <span className="text-muted-foreground">Loyer ou assurance payés d'avance : la charge reste dans le résultat de chaque mois, la trésorerie ne bouge qu'à la date du paiement. Rien n'est compté deux fois.</span>
                {draft.counted && draft.every_months === 0 && (
                  <span className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">Comptée sur
                    <input aria-label="Nombre de mois couverts" className="h-8 w-16 rounded border bg-background px-2 text-right text-sm" inputMode="numeric" value={draft.spread} onChange={(e) => set({ spread: e.target.value })} /> mois à partir de la date
                  </span>
                )}
              </span>
            </label>
          </fieldset>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={save} disabled={saving}>{saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Check className="w-4 h-4 mr-1.5" />}{draft.id ? 'Enregistrer la correction' : 'Ajouter l\'échéance'}</Button>
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>Annuler</Button>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        Les échéances notées sont reprises dans la trésorerie projetée de la grille du prévisionnel et, à la prochaine génération, dans le rapport : trésorerie à 13 semaines, échéances à venir et trésorerie projetée sur l'exercice.
      </p>
    </div>
  );
}
