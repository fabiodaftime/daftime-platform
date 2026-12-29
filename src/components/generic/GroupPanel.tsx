// GROUPE DE DOSSIERS (consolidation). Un groupe additionne ses dossiers membres mois par mois : un dossier par shop,
// par établissement ou par société, chacun avec ses pièces et sa propre lecture.
//  - GroupSettingCard  (Réglages du dossier) : dire qu'un dossier est un groupe, ou voir à quel groupe il appartient ;
//  - GroupMembersPanel (Données › Pièces d'un groupe) : ses dossiers membres, l'état du mois chez chacun, ajouter / retirer.

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layers, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { periodLabel } from '@/lib/genericApi';

type ClientRow = { id: string; name: string; currency: string | null; is_group?: boolean | null; parent_id?: string | null; activity_type_id?: string | null };
const SELECT = 'h-9 rounded-md border bg-background px-3 text-sm';
const money = (v: number, cur: string) => { try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(v); } catch { return `${Math.round(v).toLocaleString('fr-FR')} ${cur}`; } };

/** Réglages du dossier : groupe ou non, et groupe d'appartenance. */
export function GroupSettingCard({ clientId, onChanged }: { clientId: string; onChanged?: () => void }) {
  const [row, setRow] = useState<ClientRow | null>(null);
  const [parent, setParent] = useState<ClientRow | null>(null);
  const [members, setMembers] = useState(0);
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('clients' as never).select('id, name, currency, is_group, parent_id').eq('id', clientId).maybeSingle();
    // Colonnes absentes (migration pas encore appliquée) : la carte ne s'affiche pas.
    if (error || !data) { setReady(false); return; }
    const r = data as unknown as ClientRow;
    setRow(r);
    const [{ data: p }, { count }] = await Promise.all([
      r.parent_id ? supabase.from('clients' as never).select('id, name, currency').eq('id', r.parent_id).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from('clients' as never).select('id', { count: 'exact', head: true }).eq('parent_id', clientId),
    ]);
    setParent((p as unknown as ClientRow | null) ?? null);
    setMembers(count ?? 0);
    setReady(true);
  }, [clientId]);
  useEffect(() => { load(); }, [load]);
  if (!ready || !row) return null;

  const setGroup = async (on: boolean) => {
    if (on && !(await askConfirm({
      title: `Faire de « ${row.name} » un groupe ?`,
      description: <><p>Un groupe n'a pas de pièces à lui : chaque mois, ses chiffres sont la somme des dossiers que tu lui rattaches, convertis dans sa devise ({row.currency ?? 'à choisir'}).</p><p>Crée un dossier par shop ou par établissement, puis rattache-les ici dans Données › Pièces.</p></>,
      confirmLabel: 'En faire un groupe',
    }))) return;
    const { error } = await supabase.from('clients' as never).update({ is_group: on } as never).eq('id', clientId);
    if (error) { toast.error(error.message); return; }
    toast.success(on ? 'Ce dossier est maintenant un groupe' : 'Ce dossier n\'est plus un groupe');
    await load(); onChanged?.();
  };

  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="font-semibold flex items-center gap-2"><Layers className="w-4 h-4 text-primary" />Groupe (plusieurs shops ou établissements)</h2>
      {parent ? (
        <p className="text-sm text-muted-foreground mt-2">Ce dossier fait partie du groupe <Link className="text-primary underline" to={`/admin/clients/${parent.id}?tab=data&step=pieces`}>{parent.name}</Link>. Il garde ses pièces et sa propre lecture ; ses mois sont additionnés dans le groupe. Pour le retirer, ouvre le groupe.</p>
      ) : row.is_group ? (
        <>
          <p className="text-sm text-muted-foreground mt-2">Ce dossier est un groupe : {members} dossier{members > 1 ? 's' : ''} rattaché{members > 1 ? 's' : ''}. Ses chiffres du mois sont leur somme, convertie en {row.currency ?? 'devise à choisir'}.</p>
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="outline" asChild><Link to={`/admin/clients/${clientId}?tab=data&step=pieces`}>Gérer les dossiers du groupe</Link></Button>
            <Button size="sm" variant="ghost" disabled={members > 0} title={members > 0 ? 'Retire d\'abord les dossiers du groupe' : undefined} onClick={() => setGroup(false)}>Ne plus en faire un groupe</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground mt-2">Une société avec plusieurs shops, établissements ou entités : garde un dossier par shop (ses pièces, sa marge, son point mort pub), et crée un dossier « groupe » qui les additionne.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => setGroup(true)}>Faire de ce dossier un groupe</Button>
        </>
      )}
    </section>
  );
}

type MonthState = { version: number; validated: boolean; ca: number | null };

/** Dossiers membres d'un groupe et état du mois chez chacun. */
export function GroupMembersPanel({ clientId, currency, period, refreshKey, onChanged }: {
  clientId: string; currency: string | null; period: string; refreshKey?: string | null; onChanged?: () => void;
}) {
  const [members, setMembers] = useState<ClientRow[]>([]);
  const [months, setMonths] = useState<Record<string, MonthState>>({});
  // Version du mois de chaque dossier au moment de la dernière consolidation (null : mois du groupe pas encore consolidé).
  const [consolidated, setConsolidated] = useState<Record<string, number | null> | null>(null);
  const [candidates, setCandidates] = useState<ClientRow[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [{ data: m }, { data: c }] = await Promise.all([
      supabase.from('clients' as never).select('id, name, currency, activity_type_id').eq('parent_id', clientId).order('name'),
      supabase.from('clients' as never).select('id, name, currency, is_group, parent_id').is('parent_id', null).eq('is_group', false).eq('is_active', true).neq('id', clientId).order('name'),
    ]);
    const list = ((m ?? []) as unknown) as ClientRow[];
    setMembers(list);
    setCandidates(((c ?? []) as unknown) as ClientRow[]);
    if (!list.length) { setMonths({}); setConsolidated(null); return; }
    const [{ data: sd }, { data: own }] = await Promise.all([
      supabase.from('standardized_data' as never).select('client_id, version, validated:data->meta->validated, sections:data->sections')
        .in('client_id', list.map((x) => x.id)).eq('period', period).eq('is_current', true),
      supabase.from('standardized_data' as never).select('members:data->meta->consolidation->members').eq('client_id', clientId).eq('period', period).eq('is_current', true).maybeSingle(),
    ]);
    const prev = ((own as unknown) as { members?: { client_id: string; version: number | null }[] | null } | null)?.members;
    setConsolidated(Array.isArray(prev) ? Object.fromEntries(prev.map((x) => [x.client_id, x.version])) : null);
    const out: Record<string, MonthState> = {};
    for (const r of ((sd ?? []) as unknown) as { client_id: string; version: number; validated: unknown; sections: { rows?: { id?: string; value?: unknown }[] }[] | null }[]) {
      const ca = (r.sections ?? []).flatMap((s) => s.rows ?? []).find((x) => x.id === 'ca')?.value;
      out[r.client_id] = { version: r.version, validated: r.validated === true, ca: typeof ca === 'number' ? ca : null };
    }
    setMonths(out);
  }, [clientId, period]);
  useEffect(() => { load().catch(() => {}); }, [load, refreshKey]);

  const add = async () => {
    if (!pick) return;
    setBusy(true);
    const { error } = await supabase.from('clients' as never).update({ parent_id: clientId } as never).eq('id', pick);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setPick(''); await load(); onChanged?.();
  };
  const remove = async (m: ClientRow) => {
    if (!(await askConfirm({ title: `Retirer « ${m.name} » du groupe ?`, description: 'Le dossier garde ses pièces et ses mois. Les mois du groupe déjà consolidés ne changent pas tant que tu ne les relances pas.', confirmLabel: 'Retirer du groupe' }))) return;
    const { error } = await supabase.from('clients' as never).update({ parent_id: null } as never).eq('id', m.id);
    if (error) { toast.error(error.message); return; }
    await load(); onChanged?.();
  };

  const unread = members.filter((m) => !months[m.id]).length, notValidated = members.filter((m) => months[m.id] && !months[m.id].validated).length;
  // Dossier relu, ajouté ou lu depuis la dernière consolidation : le mois du groupe ne le reflète plus.
  const changed = (m: ClientRow) => !!consolidated && !!months[m.id] && consolidated[m.id] !== months[m.id].version;
  const stale = members.filter(changed);
  return (
    <section className="surface p-5 min-w-0">
      <div className="flex items-center gap-2 flex-wrap mb-1">
        <Layers className="w-4 h-4 text-primary" />
        <h2 className="font-semibold mr-auto">Dossiers du groupe</h2>
        <select className={SELECT} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Dossier à rattacher">
          <option value="">Rattacher un dossier…</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}{c.currency ? ` (${c.currency})` : ''}</option>)}
        </select>
        <Button size="sm" onClick={add} disabled={!pick || busy}><Plus className="w-3.5 h-3.5 mr-1.5" />Rattacher</Button>
      </div>
      <p className="text-sm text-muted-foreground mb-3">
        Un groupe n'a pas de pièces à lui. Chaque dossier ci-dessous garde ses pièces, sa lecture et sa validation ; le mois du groupe est leur somme, convertie en {currency ?? 'devise à choisir'} au cours du mois.
        {members.length > 0 && <> Pour {periodLabel(period)} : {unread ? `${unread} dossier${unread > 1 ? 's' : ''} sans mois lu` : 'tous les dossiers sont lus'}{notValidated ? `, ${notValidated} à valider` : ''}.</>}
      </p>
      {stale.length > 0 && (
        <p className="text-sm text-warn rounded-md border border-warn/30 bg-warn/[0.06] px-3 py-2 mb-3">
          {stale.map((m) => m.name).join(', ')} : le mois a changé depuis la dernière consolidation. Relance-la (Données › Lecture) pour que le groupe reprenne ces chiffres.
        </p>
      )}
      {!members.length ? (
        <p className="text-sm rounded-md bg-muted/50 px-3 py-2.5">Aucun dossier rattaché. Crée un dossier par shop ou par établissement (menu Clients › Nouveau client), lis leurs mois, puis rattache-les ici.</p>
      ) : (
        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr><th className="text-left font-medium px-3 py-1.5">Dossier</th><th className="text-left font-medium px-2 py-1.5 w-20">Devise</th><th className="text-left font-medium px-2 py-1.5 w-56">{periodLabel(period)}</th><th className="text-right font-medium px-2 py-1.5 w-40">CA net du mois</th><th className="w-40" /></tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const s = months[m.id];
                return (
                  <tr key={m.id} className="border-t">
                    <td className="px-3 py-1.5 font-medium">{m.name}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{m.currency ?? <span className="text-destructive">à choisir</span>}</td>
                    <td className="px-2 py-1.5"><span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${!s ? 'bg-destructive/10 text-destructive' : s.validated ? 'bg-good/15 text-good' : 'bg-warn/15 text-warn'}`}>{!s ? 'Mois non lu' : s.validated ? 'Validé' : 'Lu, à valider'}</span>{changed(m) && <span className="ml-1.5 text-xs text-warn whitespace-nowrap">modifié depuis</span>}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{s?.ca != null && m.currency ? money(s.ca, m.currency) : ''}</td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" asChild><Link to={`/admin/clients/${m.id}?tab=data`}>Ouvrir</Link></Button>
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => remove(m)} aria-label={`Retirer ${m.name} du groupe`}><X className="w-3.5 h-3.5" /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
