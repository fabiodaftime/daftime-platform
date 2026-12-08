// Création d'un dossier dans une fenêtre, ouverte depuis le Portefeuille (charte, règle 9 : une création dans une
// fenêtre). Remplace l'ancienne page « Clients — pipeline IA » : il n'y a plus qu'une liste de clients.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CURRENCIES } from '@/lib/currencies';
import { LOCATIONS } from '@/lib/staff';
import { COUNTRY_DEFAULTS, TIMEZONES } from '@/lib/clientProfile';

const SELECT = 'w-full h-10 rounded-md border bg-background px-3 text-sm';

function slugify(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function NewClientDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const [activityTypes, setActivityTypes] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState('');
  const [activityTypeId, setActivityTypeId] = useState('');
  // Pays, devise et fuseau : choisis à la création, jamais posés par défaut (audit C21). Le pays propose sa devise et
  // son fuseau, que l'équipe peut changer (comptes tenus en dollars, par exemple).
  const [currency, setCurrency] = useState('');
  const [location, setLocation] = useState('');
  const [timezone, setTimezone] = useState('');
  const [requiresSupervision, setRequiresSupervision] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || activityTypes.length) return;
    supabase.from('activity_types' as never).select('id, name').eq('is_active', true).order('name')
      .then(({ data }) => setActivityTypes((data as { id: string; name: string }[] | null) ?? []));
  }, [open, activityTypes.length]);

  const pickCountry = (loc: string) => {
    setLocation(loc);
    const d = COUNTRY_DEFAULTS[loc];
    if (d) { setCurrency(d.currency); setTimezone(d.timezone); }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !currency || !location || !timezone) return;
    setBusy(true); setError(null);
    const { data, error } = await supabase.from('clients' as never).insert({
      name: name.trim(),
      slug: slugify(name),
      activity_type_id: activityTypeId || null,
      currency,
      location,
      timezone,
      requires_supervision: requiresSupervision,
    } as never).select('id').single();
    setBusy(false);
    if (error) { setError(error.message); return; }
    onOpenChange(false);
    navigate(`/admin/clients/${(data as { id: string }).id}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Portail hors de la coque : la classe v2 lui redonne la charte. */}
      <DialogContent className="v2 rounded-2xl sm:max-w-lg">
        <form onSubmit={create}>
          <DialogHeader>
            <DialogTitle>Nouveau client</DialogTitle>
            <DialogDescription>Le dossier s'ouvre aussitôt créé : tu y déposes ses pièces du mois.</DialogDescription>
          </DialogHeader>
          <div className="grid sm:grid-cols-2 gap-4 py-5">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="nc-name">Nom</Label>
              <Input id="nc-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Le Bistrot" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-act">Type d'activité</Label>
              <select id="nc-act" className={SELECT} value={activityTypeId} onChange={(e) => setActivityTypeId(e.target.value)}>
                <option value="">Non défini</option>
                {activityTypes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-loc">Implantation</Label>
              <select id="nc-loc" className={SELECT} value={location} required onChange={(e) => pickCountry(e.target.value)}>
                <option value="" disabled>Choisis le pays</option>
                {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.flag} {l.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-cur">Devise</Label>
              <select id="nc-cur" className={SELECT} value={currency} required onChange={(e) => setCurrency(e.target.value)}>
                <option value="" disabled>Choisis la devise</option>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-tz">Fuseau horaire</Label>
              <select id="nc-tz" className={SELECT} value={timezone} required onChange={(e) => setTimezone(e.target.value)}>
                <option value="" disabled>Choisis le fuseau</option>
                {TIMEZONES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </div>
            <p className="sm:col-span-2 -mt-2 text-xs text-muted-foreground">Le pays propose sa devise et son fuseau ; change-les si les comptes sont tenus autrement. Le fuseau décide du mois de chaque vente et de chaque mouvement bancaire lus en direct.</p>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={requiresSupervision} onChange={(e) => setRequiresSupervision(e.target.checked)} />
              Supervision avant publication
            </label>
            {error && <div role="alert" className="sm:col-span-2 rounded-lg border border-[hsl(var(--bad)/0.3)] bg-[hsl(var(--bad)/0.06)] px-3 py-2 text-sm text-[hsl(var(--bad))]">{error}</div>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
            <Button type="submit" disabled={busy || !name.trim() || !currency || !location || !timezone}>{busy ? 'Création…' : 'Créer le dossier'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
