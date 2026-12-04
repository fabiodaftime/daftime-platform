// Onboarding RESTAURATION : paramètres STABLES de l'établissement, donnés une fois.
// Écrit dans clients.cost_params.restaurant (+ soldes bancaires de référence dans cost_params.bank_anchors).
// Places, effectif et loyer du bail complètent un mois où le document manque (un document prime toujours) :
// voir establishmentFallbacks dans supabase/functions/_shared/standardizeCore.ts.
import { useState, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Plus, X, Loader2, Save, Check } from 'lucide-react';

type Establishment = {
  seats?: number; headcount?: number; rent?: number; open_days_per_week?: number;
  services?: string; service_charge_pct?: number; concept?: string;
};
type Anchor = { account: string; date: string; balance: number };
type Costs = { restaurant?: Establishment; bank_anchors?: Anchor[] } & Record<string, unknown>;

const num = (v: string): number | undefined => { const n = parseFloat(v.replace(',', '.')); return isFinite(n) ? n : undefined; };
const S = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-xs"><span className="text-muted-foreground">{label}</span><div className="mt-1">{children}</div>
    {hint && <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span>}</label>
);
const inputCls = 'h-8 w-full rounded border bg-background px-2 text-sm';

export function RestaurantSetupPanel({ clientId, currency, initialCosts, bankAccounts, onSaved }: {
  clientId: string; currency: string; initialCosts: Costs; bankAccounts?: string[]; onSaved?: (c: Costs) => void;
}) {
  const [c, setC] = useState<Costs>(initialCosts ?? {});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const e = c.restaurant ?? {};
  const setE = (patch: Partial<Establishment>) => setC((prev) => ({ ...prev, restaurant: { ...(prev.restaurant ?? {}), ...patch } }));
  const anchors = c.bank_anchors ?? [];
  const setAnchor = (i: number, patch: Partial<Anchor>) => setC((prev) => ({ ...prev, bank_anchors: (prev.bank_anchors ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const undetected = (bankAccounts ?? []).filter((a) => !anchors.some((x) => x.account === a));

  const save = async () => {
    setSaving(true); setErr(null); setSaved(false);
    // Soldes de référence incomplets (compte, date ou montant manquant) : jamais enregistrés.
    const cc: Costs = { ...c, bank_anchors: anchors.filter((a) => a.account?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && Number.isFinite(a.balance)) };
    const { error } = await supabase.from('clients' as never).update({ cost_params: cc } as never).eq('id', clientId);
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setSaved(true); onSaved?.(cc); setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground max-w-2xl">Ce qui ne change pas d'un mois à l'autre, demandé <b>une seule fois</b> au restaurateur. Places, effectif et loyer complètent le mois quand la pièce manque ; un document déposé prime toujours.</p>
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : saved ? <Check className="w-4 h-4 mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
          {saved ? 'Enregistré' : 'Enregistrer'}
        </Button>
      </div>
      {err && <p className="text-xs text-destructive">Erreur : {err}</p>}

      <section className="border rounded-lg p-4">
        <h3 className="text-sm font-medium mb-3">1 · La salle <span className="text-xs text-muted-foreground">— → rotation des places, CA par place et par heure de service</span></h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <S label="Places assises"><input className={inputCls} type="number" value={e.seats ?? ''} onChange={(ev) => setE({ seats: num(ev.target.value) })} placeholder="ex. 60" /></S>
          <S label="Jours d'ouverture par semaine" hint="Contexte : les jours réels du mois viennent du rapport de caisse."><input className={inputCls} type="number" value={e.open_days_per_week ?? ''} onChange={(ev) => setE({ open_days_per_week: num(ev.target.value) })} placeholder="ex. 6" /></S>
          <S label="Services"><input className={inputCls} value={e.services ?? ''} onChange={(ev) => setE({ services: ev.target.value })} placeholder="ex. déjeuner + dîner" /></S>
          <S label="Concept"><input className={inputCls} value={e.concept ?? ''} onChange={(ev) => setE({ concept: ev.target.value })} placeholder="ex. bistrot français, bar à vin" /></S>
        </div>
      </section>

      <section className="border rounded-lg p-4">
        <h3 className="text-sm font-medium mb-3">2 · Charges fixes <span className="text-xs text-muted-foreground">— → résultat d'exploitation et point mort en couverts par jour</span></h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <S label={`Loyer et charges locatives par mois (${currency})`} hint="Montant du bail. Sans loyer, le résultat d'exploitation n'est pas calculé."><input className={inputCls} type="number" value={e.rent ?? ''} onChange={(ev) => setE({ rent: num(ev.target.value) })} /></S>
          <S label="Effectif habituel" hint="Équivalent temps plein, salle et cuisine."><input className={inputCls} type="number" value={e.headcount ?? ''} onChange={(ev) => setE({ headcount: num(ev.target.value) })} placeholder="ex. 22" /></S>
          <S label="Service charge facturé (%)" hint="Ex. 10 % à Hong Kong. Dis au conseiller s'il est reversé à l'équipe."><input className={inputCls} type="number" value={e.service_charge_pct ?? ''} onChange={(ev) => setE({ service_charge_pct: num(ev.target.value) })} /></S>
        </div>
      </section>

      <section className="border rounded-lg p-4">
        <h3 className="text-sm font-medium mb-1">3 · Soldes bancaires de référence <span className="text-xs text-muted-foreground">— → trésorerie de fin de mois et prévision à 13 semaines</span></h3>
        <p className="text-[11px] text-muted-foreground mb-2">Un solde connu par compte, à une date (lu dans l'appli bancaire). Si le relevé n'a pas de colonne de solde, la trésorerie de fin de mois est reconstituée à partir de ce point et des mouvements.</p>
        <datalist id="resto-bank-accounts">{(bankAccounts ?? []).map((a) => <option key={a} value={a} />)}</datalist>
        <div className="space-y-1.5">
          {anchors.map((a, i) => (
            <div key={i} className="grid grid-cols-[2fr_1fr_1fr_auto] gap-2 items-center">
              <input className={inputCls} list="resto-bank-accounts" value={a.account} placeholder="Nom du compte (tel qu'il apparaît dans le relevé)" onChange={(ev) => setAnchor(i, { account: ev.target.value })} />
              <input className={inputCls} type="date" value={a.date} onChange={(ev) => setAnchor(i, { date: ev.target.value })} />
              <input className={inputCls} type="number" value={Number.isFinite(a.balance) ? a.balance : ''} placeholder={`Solde (${currency})`} onChange={(ev) => setAnchor(i, { balance: num(ev.target.value) ?? NaN })} />
              <button onClick={() => setC((p) => ({ ...p, bank_anchors: (p.bank_anchors ?? []).filter((_, j) => j !== i) }))} className="text-muted-foreground hover:text-destructive" aria-label="Retirer"><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setC((p) => ({ ...p, bank_anchors: [...(p.bank_anchors ?? []), { account: '', date: '', balance: NaN }] }))}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Ajouter un solde
          </Button>
          {undetected.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setC((p) => ({ ...p, bank_anchors: [...(p.bank_anchors ?? []), ...undetected.map((a) => ({ account: a, date: '', balance: NaN }))] }))}>
              Ajouter les comptes détectés ({undetected.length})
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
