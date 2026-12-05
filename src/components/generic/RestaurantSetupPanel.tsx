// Onboarding RESTAURATION : paramètres STABLES de l'établissement, donnés une fois.
// Écrit dans clients.cost_params.restaurant (+ soldes bancaires de référence dans cost_params.bank_anchors).
// Places, effectif et loyer du bail complètent un mois où le document manque (un document prime toujours) ; les heures
// de service par jour donnent une estimation des heures de service du mois (jours d'ouverture lus × heures par jour) :
// voir establishmentFallbacks dans supabase/functions/_shared/standardizeCore.ts.
// Rien à retaper : ce que le dossier sait déjà (contexte, site, documents du mois, carte des flux) est proposé en tête,
// et chaque établissement peut porter ses propres champs libres (cost_params.restaurant.custom), transmis à la lecture
// des documents et à l'analyse du tableau de bord.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Plus, X, Loader2, Save, Check, Sparkles, ArrowDownToLine } from 'lucide-react';
import { cleanCustom, establishmentSuggestions, type CustomField, type FieldSuggestion, type CustomSuggestion } from '../../../supabase/functions/_shared/establishment';

type Establishment = {
  seats?: number; headcount?: number; rent?: number; open_days_per_week?: number; service_hours_per_day?: number;
  services?: string; service_charge_pct?: number; concept?: string;
  custom?: CustomField[];
};
// Idées de champs libres : un clic ajoute la ligne, il reste à saisir la valeur.
const IDEAS = ['Terrasse', 'Salle privatisable', 'Licence d\'alcool', 'Fermeture annuelle', 'Ticket moyen visé', 'Horaires', 'Plateformes de livraison', 'Fournisseur principal', 'Logiciel de caisse'];
const ESTABLISHMENT_SOURCE = "paramètres de l'établissement (saisis à l'onboarding)";
const show = (v: number | string) => (typeof v === 'number' ? v.toLocaleString('fr-FR') : v);
type Anchor = { account: string; date: string; balance: number };
type Costs = { restaurant?: Establishment; bank_anchors?: Anchor[] } & Record<string, unknown>;

const num = (v: string): number | undefined => { const n = parseFloat(v.replace(',', '.')); return isFinite(n) ? n : undefined; };
const S = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-xs"><span className="text-muted-foreground">{label}</span><div className="mt-1">{children}</div>
    {hint && <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span>}</label>
);
const inputCls = 'h-8 w-full rounded border bg-background px-2 text-sm';

export function RestaurantSetupPanel({ clientId, currency, initialCosts, bankAccounts, context, rows, period, onSaved }: {
  clientId: string; currency: string; initialCosts: Costs; bankAccounts?: string[]; onSaved?: (c: Costs) => void;
  context?: Record<string, unknown> | null;                                  // contexte du dossier (call, site)
  rows?: { id?: string; value?: unknown; source?: string }[];                // lignes standardisées du mois affiché
  period?: string;
}) {
  const [c, setC] = useState<Costs>(initialCosts ?? {});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [flowMap, setFlowMap] = useState<Record<string, unknown> | null>(null);
  const edit = (fn: (prev: Costs) => Costs) => { setC(fn); setDirty(true); setSaved(false); };
  const e = c.restaurant ?? {};
  const setE = (patch: Partial<Establishment>) => edit((prev) => ({ ...prev, restaurant: { ...(prev.restaurant ?? {}), ...patch } }));
  const anchors = c.bank_anchors ?? [];
  const setAnchor = (i: number, patch: Partial<Anchor>) => edit((prev) => ({ ...prev, bank_anchors: (prev.bank_anchors ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const custom = e.custom ?? [];
  const setCustom = (next: CustomField[]) => setE({ custom: next });

  // Carte des flux du dossier (la version publiée fait foi, sinon le brouillon) : loyer, plateformes, comptes.
  useEffect(() => {
    let alive = true;
    supabase.from('client_flow_maps' as never).select('status, data').eq('client_id', clientId).then(({ data }) => {
      if (!alive) return;
      const list = (data ?? []) as unknown as { status: string; data: Record<string, unknown> }[];
      setFlowMap((list.find((r) => r.status === 'published') ?? list.find((r) => r.status === 'draft'))?.data ?? null);
    });
    return () => { alive = false; };
  }, [clientId]);

  const sug = useMemo(() => establishmentSuggestions({
    current: (c.restaurant ?? {}) as never, context, rows, period, flowMap,
    anchors: (c.bank_anchors ?? []).map((a) => a.account), establishmentSource: ESTABLISHMENT_SOURCE,
  }), [c, context, rows, period, flowMap]);
  const undetected = [...new Set([...(bankAccounts ?? []), ...sug.accounts])].filter((a) => !anchors.some((x) => x.account === a));
  const takeField = (f: FieldSuggestion) => setE({ [f.key]: f.value } as Partial<Establishment>);
  const takeCustom = (x: CustomSuggestion) => setCustom([...custom, { label: x.label, value: x.value, ...(x.unit ? { unit: x.unit } : {}) }]);
  // « Tout reprendre » ne remplit que les cases vides : une valeur déjà saisie n'est jamais écrasée en lot.
  const empties = sug.fields.filter((f) => f.current == null);
  const takeAll = () => edit((prev) => {
    const r = { ...(prev.restaurant ?? {}) } as Establishment;
    for (const f of empties) (r as Record<string, unknown>)[f.key] = f.value;
    r.custom = [...(r.custom ?? []), ...sug.custom.map((x) => ({ label: x.label, value: x.value, ...(x.unit ? { unit: x.unit } : {}) }))];
    return { ...prev, restaurant: r };
  });

  const save = async () => {
    setSaving(true); setErr(null); setSaved(false);
    // Soldes de référence incomplets (compte, date ou montant manquant) : jamais enregistrés.
    const cc: Costs = {
      ...c,
      restaurant: { ...(c.restaurant ?? {}), custom: cleanCustom(custom) },
      bank_anchors: anchors.filter((a) => a.account?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && Number.isFinite(a.balance)),
    };
    const { error } = await supabase.from('clients' as never).update({ cost_params: cc } as never).eq('id', clientId);
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setC(cc); setDirty(false); setSaved(true); onSaved?.(cc); setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground max-w-2xl">Ce qui ne change pas d'un mois à l'autre, demandé <b>une seule fois</b> au restaurateur. Places, effectif et loyer complètent le mois quand la pièce manque ; un document déposé prime toujours.</p>
        <div className="flex items-center gap-2 shrink-0">
          {dirty && !saving && <span className="text-[11px] text-amber-700">Modifications non enregistrées</span>}
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : saved ? <Check className="w-4 h-4 mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
            {saved ? 'Enregistré' : 'Enregistrer'}
          </Button>
        </div>
      </div>
      {err && <p className="text-xs text-destructive">Erreur : {err}</p>}

      {(sug.fields.length > 0 || sug.custom.length > 0) && (
        <section className="rounded-lg border border-primary/30 bg-primary/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-sm font-medium flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-primary" />Déjà connu dans le dossier <span className="text-xs font-normal text-muted-foreground">— rien à retaper</span></h3>
            {(empties.length + sug.custom.length) > 1 && (
              <Button size="sm" variant="outline" onClick={takeAll}><ArrowDownToLine className="w-3.5 h-3.5 mr-1.5" />Tout reprendre ({empties.length + sug.custom.length})</Button>
            )}
          </div>
          <ul className="grid md:grid-cols-2 gap-1.5">
            {sug.fields.map((f) => (
              <li key={f.key} className="flex items-center justify-between gap-2 rounded border bg-background px-2.5 py-1.5 text-xs">
                <span className="min-w-0">
                  <span className="text-muted-foreground">{f.label} : </span><b>{show(f.value)}</b>
                  <span className="block text-[11px] text-muted-foreground truncate">d'après {f.source}{f.current != null ? ` — saisi ici : ${show(f.current)}` : ''}</span>
                </span>
                <button onClick={() => takeField(f)} className="shrink-0 text-primary underline">{f.current != null ? 'Remplacer' : 'Reprendre'}</button>
              </li>
            ))}
            {sug.custom.map((x) => (
              <li key={x.label} className="flex items-center justify-between gap-2 rounded border bg-background px-2.5 py-1.5 text-xs">
                <span className="min-w-0">
                  <span className="text-muted-foreground">{x.label} : </span><b>{x.value}</b>
                  <span className="block text-[11px] text-muted-foreground truncate">d'après {x.source} — champ libre</span>
                </span>
                <button onClick={() => takeCustom(x)} className="shrink-0 text-primary underline">Ajouter</button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">Ce sont des propositions : rien n'est écrit tant que tu n'as pas repris la valeur puis enregistré.</p>
        </section>
      )}

      <section className="border rounded-lg p-4">
        <h3 className="text-sm font-medium mb-3">1 · La salle <span className="text-xs text-muted-foreground">— → rotation des places, CA par place et par heure de service</span></h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <S label="Places assises"><input className={inputCls} type="number" value={e.seats ?? ''} onChange={(ev) => setE({ seats: num(ev.target.value) })} placeholder="ex. 60" /></S>
          <S label="Jours d'ouverture par semaine" hint="Contexte : les jours réels du mois viennent du rapport de caisse."><input className={inputCls} type="number" value={e.open_days_per_week ?? ''} onChange={(ev) => setE({ open_days_per_week: num(ev.target.value) })} placeholder="ex. 6" /></S>
          <S label="Heures de service par jour" hint="Heures d'ouverture au public par jour d'ouverture (ex. 12-15 h + 18-22 h = 7). Sert à estimer les heures de service du mois quand la caisse ne les donne pas."><input className={inputCls} type="number" step="0.5" value={e.service_hours_per_day ?? ''} onChange={(ev) => setE({ service_hours_per_day: num(ev.target.value) })} placeholder="ex. 7" /></S>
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
        <h3 className="text-sm font-medium mb-1">3 · Ce qui est propre à cet établissement <span className="text-xs text-muted-foreground">— champs libres</span></h3>
        <p className="text-[11px] text-muted-foreground mb-2">Tout ce qui compte pour ce restaurant et n'a pas de case ci-dessus. Ces informations sont transmises à la lecture des documents et à l'analyse du tableau de bord.</p>
        <div className="space-y-1.5">
          {custom.map((x, i) => (
            <div key={i} className="grid grid-cols-[1.2fr_2fr_0.7fr_auto] gap-2 items-center">
              <input className={inputCls} value={x.label} placeholder="Intitulé (ex. Terrasse)" onChange={(ev) => setCustom(custom.map((y, j) => (j === i ? { ...y, label: ev.target.value } : y)))} />
              <input className={inputCls} value={x.value} placeholder="Valeur (ex. 20 places, ouverte d'avril à octobre)" onChange={(ev) => setCustom(custom.map((y, j) => (j === i ? { ...y, value: ev.target.value } : y)))} />
              <input className={inputCls} value={x.unit ?? ''} placeholder="Unité" onChange={(ev) => setCustom(custom.map((y, j) => (j === i ? { ...y, unit: ev.target.value } : y)))} />
              <button onClick={() => setCustom(custom.filter((_, j) => j !== i))} className="text-muted-foreground hover:text-destructive" aria-label="Retirer"><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setCustom([...custom, { label: '', value: '' }])}><Plus className="w-3.5 h-3.5 mr-1" /> Ajouter un champ</Button>
          {IDEAS.filter((l) => !custom.some((x) => x.label.trim().toLowerCase() === l.toLowerCase())).map((l) => (
            <button key={l} onClick={() => setCustom([...custom, { label: l, value: '' }])} className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/50">+ {l}</button>
          ))}
        </div>
      </section>

      <section className="border rounded-lg p-4">
        <h3 className="text-sm font-medium mb-1">4 · Soldes bancaires de référence <span className="text-xs text-muted-foreground">— → trésorerie de fin de mois et prévision à 13 semaines</span></h3>
        <p className="text-[11px] text-muted-foreground mb-2">Un solde connu par compte, à une date (lu dans l'appli bancaire). Si le relevé n'a pas de colonne de solde, la trésorerie de fin de mois est reconstituée à partir de ce point et des mouvements.</p>
        <datalist id="resto-bank-accounts">{(bankAccounts ?? []).map((a) => <option key={a} value={a} />)}</datalist>
        <div className="space-y-1.5">
          {anchors.map((a, i) => (
            <div key={i} className="grid grid-cols-[2fr_1fr_1fr_auto] gap-2 items-center">
              <input className={inputCls} list="resto-bank-accounts" value={a.account} placeholder="Nom du compte (tel qu'il apparaît dans le relevé)" onChange={(ev) => setAnchor(i, { account: ev.target.value })} />
              <input className={inputCls} type="date" value={a.date} onChange={(ev) => setAnchor(i, { date: ev.target.value })} />
              <input className={inputCls} type="number" value={Number.isFinite(a.balance) ? a.balance : ''} placeholder={`Solde (${currency})`} onChange={(ev) => setAnchor(i, { balance: num(ev.target.value) ?? NaN })} />
              <button onClick={() => edit((p) => ({ ...p, bank_anchors: (p.bank_anchors ?? []).filter((_, j) => j !== i) }))} className="text-muted-foreground hover:text-destructive" aria-label="Retirer"><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => edit((p) => ({ ...p, bank_anchors: [...(p.bank_anchors ?? []), { account: '', date: '', balance: NaN }] }))}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Ajouter un solde
          </Button>
          {undetected.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => edit((p) => ({ ...p, bank_anchors: [...(p.bank_anchors ?? []), ...undetected.map((a) => ({ account: a, date: '', balance: NaN }))] }))}>
              Ajouter les comptes détectés ({undetected.length})
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
