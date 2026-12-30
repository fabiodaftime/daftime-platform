// Réglages d'un dossier (nom, activité, devise, implantation, conseiller, catégorie, cadence, supervision, logo),
// affichés dans le menu du dossier (onglet « Réglages » du cockpit). La suppression du dossier vit ici, dans une
// zone à part et confirmée dans une fenêtre (charte, règle 10) : plus de corbeille dans la barre du haut.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Save, Trash2 } from 'lucide-react';
import { LOCATIONS } from '@/lib/staff';
import { currencyOptions } from '@/lib/currencies';
import { timezoneOptions } from '@/lib/clientProfile';
import { deleteClient } from '@/lib/genericApi';
import { useConfirm } from '@/components/common/ConfirmDialog';
import { GroupSettingCard } from '@/components/generic/GroupPanel';

const MONTHS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];
const CATEGORIES = [
  { key: 'a_categoriser', label: 'À classer' },
  { key: 'production', label: 'Production (réel)' },
  { key: 'test', label: 'Test / fictif' },
  { key: 'ponctuel', label: 'Ponctuel' },
];
// Catégories posées par le suivi commercial (pas au choix ici) : affichées telles quelles si le dossier en a une.
const COMMERCIAL_CATEGORIES: Record<string, string> = { essai: 'Essai prospect (suivi commercial)', perdu: 'Prospect perdu (suivi commercial)' };
const SELECT = 'w-full h-10 rounded-md border bg-background px-3 text-sm';

type Form = {
  name: string; activity_type_id: string; currency: string; shop_currency: string; location: string; timezone: string; advisor_id: string;
  requires_supervision: boolean; logo_url: string; category: string; cadence: string; cadence_months: number[];
};
type Row = Partial<Form> & { name?: string | null; cadence_months?: number[] | null };

export function ClientSettingsPanel({ clientId, canDelete = false, onSaved, onDeleted }: {
  clientId: string;
  canDelete?: boolean;                 // suppression : super admin seulement
  onSaved?: () => void;
  onDeleted?: () => void;
}) {
  const [row, setRow] = useState<Row | null>(null);
  const [activityTypes, setActivityTypes] = useState<{ id: string; name: string }[]>([]);
  const [advisors, setAdvisors] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    const [{ data: c }, { data: at }, { data: ad }] = await Promise.all([
      supabase.from('clients' as never).select('*').eq('id', clientId).maybeSingle(),
      supabase.from('activity_types' as never).select('id, name').eq('is_active', true).order('name'),
      supabase.from('advisors' as never).select('id, name').order('name'),
    ]);
    const r = (c ?? {}) as Row;
    setRow(r);
    setActivityTypes((at as { id: string; name: string }[] | null) ?? []);
    setAdvisors((ad as { id: string; name: string }[] | null) ?? []);
    setForm({
      name: r.name ?? '',
      activity_type_id: r.activity_type_id ?? '',
      // Devise et fuseau : jamais supposés (audit C21). Vides, ils restent « à choisir » et le cockpit le signale.
      currency: r.currency ?? '',
      shop_currency: r.shop_currency ?? '',
      location: r.location ?? 'dubai',
      timezone: r.timezone ?? '',
      advisor_id: r.advisor_id ?? '',
      requires_supervision: !!r.requires_supervision,
      logo_url: r.logo_url ?? '',
      category: r.category ?? 'production',
      cadence: r.cadence ?? 'monthly',
      cadence_months: r.cadence_months ?? [],
    });
    setDirty(false);
  }, [clientId]);

  useEffect(() => { load(); }, [load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm((f) => (f ? { ...f, [k]: v } : f)); setDirty(true); };

  const save = async () => {
    if (!form) return;
    setBusy(true); setError(null);
    const { error } = await supabase.from('clients' as never).update({
      name: form.name.trim() || null,
      activity_type_id: form.activity_type_id || null,
      currency: form.currency ? form.currency.toUpperCase() : null,
      // Devise de la boutique : gardée seulement si elle diffère de celle du dossier (sinon vide = la même).
      shop_currency: form.shop_currency && form.shop_currency.toUpperCase() !== form.currency.toUpperCase() ? form.shop_currency.toUpperCase() : null,
      location: form.location || 'dubai',
      timezone: form.timezone || null,
      advisor_id: form.advisor_id || null,
      requires_supervision: form.requires_supervision,
      logo_url: form.logo_url.trim() || null,
      category: form.category || 'production',
      cadence: form.cadence || 'monthly',
      cadence_months: form.cadence === 'quarterly' ? form.cadence_months : null,
    } as never).eq('id', clientId);
    setBusy(false);
    if (error) { setError(error.message); return; }
    toast.success('Réglages enregistrés');
    await load();
    onSaved?.();
  };

  const remove = async () => {
    const name = row?.name ?? 'ce dossier';
    const ok = await confirm({
      title: `Supprimer « ${name} » ?`,
      description: (
        <>
          <p>Le dossier, ses pièces déposées, ses relectures, ses rapports (publiés compris) et les accès de son client sont effacés.</p>
          <p className="font-medium text-foreground">Impossible de revenir en arrière.</p>
        </>
      ),
      confirmLabel: 'Supprimer le dossier',
      danger: true,
    });
    if (!ok) return;
    setError(null);
    try { await deleteClient(clientId); toast.success(`« ${name} » est supprimé`); onDeleted?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  if (!form) return <div className="max-w-3xl space-y-4"><div className="v2-skel h-8 w-64 rounded-md" /><div className="v2-skel h-80 rounded-2xl" /></div>;

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <span className="eyebrow">Dossier</span>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Réglages du dossier</h1>
        <p className="text-sm text-muted-foreground mt-1">Nom, activité, devise, fuseau horaire, implantation, conseiller, cadence de production et supervision.</p>
      </div>

      <section className="surface p-5 sm:p-6 space-y-5">
        <div className="grid sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <Label htmlFor="cs-name">Nom</Label>
            <Input id="cs-name" value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-loc">Implantation</Label>
            <select id="cs-loc" className={SELECT} value={form.location} onChange={(e) => set('location', e.target.value)}>
              {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.flag} {l.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-act">Type d'activité</Label>
            <select id="cs-act" className={SELECT} value={form.activity_type_id} onChange={(e) => set('activity_type_id', e.target.value)}>
              <option value="">Non défini</option>
              {activityTypes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-cur">Devise</Label>
            <select id="cs-cur" className={SELECT} value={form.currency} onChange={(e) => set('currency', e.target.value)}>
              {!form.currency && <option value="" disabled>À choisir</option>}
              {currencyOptions(form.currency).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-shopcur">Devise de la boutique</Label>
            <select id="cs-shopcur" className={SELECT} value={form.shop_currency} onChange={(e) => set('shop_currency', e.target.value)}>
              <option value="">La même que le dossier</option>
              {currencyOptions(form.shop_currency).filter((c) => c.code !== form.currency).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">À régler si la boutique vend dans une autre devise que celle du dossier : les exports Shopify n'indiquent pas la leur, leurs montants sont alors convertis au cours du mois. Change la lecture des mois : ils sont à relire.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-tz">Fuseau horaire</Label>
            <select id="cs-tz" className={SELECT} value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
              {!form.timezone && <option value="" disabled>À choisir</option>}
              {timezoneOptions(form.timezone).map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Il décide du mois de chaque vente et de chaque mouvement bancaire lus en direct.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-adv">Conseiller assigné</Label>
            <select id="cs-adv" className={SELECT} value={form.advisor_id} onChange={(e) => set('advisor_id', e.target.value)}>
              <option value="">Aucun</option>
              {advisors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-logo">Logo (adresse de l'image)</Label>
            <Input id="cs-logo" value={form.logo_url} onChange={(e) => set('logo_url', e.target.value)} placeholder="https://…" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-cat">Catégorie</Label>
            <select id="cs-cat" className={SELECT} value={form.category} onChange={(e) => set('category', e.target.value)}>
              {!CATEGORIES.some((c) => c.key === form.category) && <option value={form.category}>{COMMERCIAL_CATEGORIES[form.category] ?? form.category}</option>}
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cs-cad">Cadence de production</Label>
            <select id="cs-cad" className={SELECT} value={form.cadence} onChange={(e) => set('cadence', e.target.value)}>
              <option value="monthly">Mensuelle</option>
              <option value="quarterly">Trimestrielle / personnalisée</option>
            </select>
          </div>
        </div>

        {form.cadence === 'quarterly' && (
          <div className="space-y-2">
            <Label>Mois de mise à jour</Label>
            <div className="flex flex-wrap gap-1.5">
              {MONTHS.map((m, idx) => {
                const mn = idx + 1;
                const on = form.cadence_months.includes(mn);
                return (
                  <button key={mn} type="button" aria-pressed={on}
                    onClick={() => set('cadence_months', on ? form.cadence_months.filter((x) => x !== mn) : [...form.cadence_months, mn].sort((a, b) => a - b))}
                    className={`px-2.5 py-1 rounded-md text-xs border transition ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted'}`}>
                    {m}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">Le dossier n'entre dans la production que ces mois-là (trimestriel : mars, juin, septembre, décembre).</p>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.requires_supervision} onChange={(e) => set('requires_supervision', e.target.checked)} />
          Étape de supervision requise avant publication
        </label>

        {error && <div role="alert" className="rounded-lg border border-[hsl(var(--bad)/0.3)] bg-[hsl(var(--bad)/0.06)] px-3 py-2 text-sm text-[hsl(var(--bad))]">{error}</div>}

        <div className="flex items-center gap-3 pt-1">
          <Button onClick={save} disabled={busy || !dirty}>
            <Save className="w-4 h-4 mr-1.5" /> {busy ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
          {!dirty && <span className="text-sm text-muted-foreground">Rien à enregistrer</span>}
        </div>
      </section>

      <GroupSettingCard clientId={clientId} onChanged={onSaved} />

      {canDelete && (
        <section className="surface p-5 sm:p-6 border-[hsl(var(--bad)/0.3)]">
          <h2 className="font-semibold">Supprimer le dossier</h2>
          <p className="text-sm text-muted-foreground mt-1">Efface le dossier et tout son contenu, pour l'équipe comme pour le client. Réservé au super admin.</p>
          <Button variant="outline" className="mt-4 text-[hsl(var(--bad))] border-[hsl(var(--bad)/0.4)] hover:bg-[hsl(var(--bad)/0.06)] hover:text-[hsl(var(--bad))]" onClick={remove}>
            <Trash2 className="w-4 h-4 mr-1.5" /> Supprimer le dossier…
          </Button>
        </section>
      )}
      {confirmDialog}
    </div>
  );
}
