// Carte « Banque en direct · Portugal (Enable Banking) » de l'onglet Connecteurs (nom et guide : connectorCatalog) :
// plusieurs banques par dossier (Millennium BCP, Caixa Geral, Santander, novobanco, BPI…), chacune avec son état et la
// date de fin de son accord (180 jours au plus : règle européenne). Connecter : choix de la banque, puis sa page ; au
// retour (/connect/enablebanking/callback) les mouvements sont lus.
import { useState, type ReactNode } from 'react';
import { invokeFn } from '@/lib/genericApi';
import { listPtBanks, startEnableBankingConnect, type PtBank } from '@/lib/enableBankingConnect';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { askConfirm } from '@/components/common/ConfirmDialog';

export type EnableBankingConn = {
  id?: string; provider: string; status: string; last_synced_at: string | null; created_at: string; last_error: string | null;
  meta?: { bank_name?: string; aspsp?: string; valid_until?: string | null; accounts?: { id: string; label: string }[] } | null;
};
type SyncRes = { transactions?: number; months?: string[]; banks?: { bank: string; ok: boolean; revoked?: boolean; error?: string }[]; error?: string };

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'short' }) : '—');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const daysLeft = (iso: string | null | undefined) => (iso ? Math.floor((new Date(iso).getTime() - Date.now()) / 86400000) : null);

export function EnableBankingCard({ clientId, clientMode, conns, title, hint, guide, onChanged }: { clientId: string; clientMode: boolean; conns: EnableBankingConn[]; title: string; hint: string; guide?: ReactNode; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [banks, setBanks] = useState<PtBank[] | null>(null);
  const [pick, setPick] = useState('');
  const active = conns.filter((c) => c.status === 'active');
  const fail = (e: unknown) => setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });

  const open = async () => {
    setBusy('banks'); setMsg(null);
    try { setBanks(await listPtBanks(clientId)); setPick(''); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const start = async (bank: string) => {
    setBusy('connect'); setMsg(null);
    try { await startEnableBankingConnect(clientId, bank, window.location.pathname + window.location.search); }
    catch (e) { fail(e); setBusy(null); }
  };
  const sync = async () => {
    setBusy('sync'); setMsg(null);
    try {
      const r = await invokeFn<SyncRes>('enablebanking-sync', { client_id: clientId });
      if (r?.error) throw new Error(r.error);
      const ms = r?.months ?? [];
      const parts = (r?.banks ?? []).map((b) => `${b.bank} : ${b.revoked ? 'accord expiré, à reconnecter' : b.error ?? 'lue'}`);
      setMsg({ kind: r?.banks?.some((b) => b.ok) ? 'ok' : 'err', text: `${parts.join(' · ')}${ms.length ? `. ${r?.transactions ?? 0} mouvements sur ${ms.length} mois (${ms[0].slice(0, 7)} → ${ms[ms.length - 1].slice(0, 7)}).` : '.'}` });
    } catch (e) { fail(e); }
    finally { setBusy(null); await onChanged(); }
  };
  const remove = async (c: EnableBankingConn) => {
    const bank = c.meta?.bank_name ?? 'cette banque';
    if (!(await askConfirm({ title: `Délier ${bank} ?`, description: 'Ses mouvements et soldes lus en direct seront retirés du dossier.', confirmLabel: 'Délier', danger: true }))) return;
    setBusy(`remove:${c.id}`); setMsg(null);
    try {
      const r = await invokeFn<{ ok?: boolean; error?: string }>('enablebanking-connect', { action: 'remove', client_id: clientId, connection_id: c.id });
      if (!r?.ok) throw new Error(r?.error ?? 'Suppression refusée.');
      setMsg({ kind: 'ok', text: `${bank} déliée.` });
    } catch (e) { fail(e); }
    finally { setBusy(null); await onChanged(); }
  };

  return (
    <li className={`border rounded-lg p-3 flex flex-col gap-1.5 text-sm ${active.length ? 'bg-good/[0.03] border-good/30' : 'bg-background'}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{title}</span>
        <span className="flex flex-1 items-center gap-2 whitespace-nowrap">
          <span className={`text-xs px-1.5 py-0.5 rounded whitespace-nowrap ${active.length ? 'bg-good/15 text-good' : 'bg-muted text-muted-foreground'}`}>
            {active.length ? `${active.length} banque${active.length > 1 ? 's' : ''} reliée${active.length > 1 ? 's' : ''}` : 'non connectée'}
          </span>
          {guide}
        </span>
      </div>
      <span className="text-xs text-muted-foreground">{hint}</span>
      {conns.length > 0 && (
        <ul className="flex flex-col gap-1">
          {conns.map((c) => {
            const revoked = c.status === 'revoked', left = daysLeft(c.meta?.valid_until), soon = !revoked && left !== null && left <= 14;
            return (
              <li key={c.id ?? c.created_at} className="rounded border bg-background/70 px-2 py-1.5 flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-xs">{c.meta?.bank_name ?? 'Banque'}</span>
                  <span className={`text-xs px-1 rounded ${revoked || soon ? 'bg-warn/15 text-warn' : 'bg-good/15 text-good'}`}>{revoked ? 'à reconnecter' : soon ? 'accord bientôt fini' : 'active'}</span>
                  <button type="button" className="ml-auto text-xs text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => remove(c)}>
                    {busy === `remove:${c.id}` ? 'Suppression…' : 'Délier'}
                  </button>
                </div>
                {!!c.meta?.accounts?.length && <span className="text-xs text-muted-foreground">{c.meta.accounts.map((a) => a.label).join(' · ')}</span>}
                <span className="text-xs text-muted-foreground">{clientMode ? 'reliée' : 'depuis'} le {day(c.created_at)} · dernière lecture {when(c.last_synced_at)}{c.meta?.valid_until && !revoked ? ` · accord valable jusqu'au ${day(c.meta.valid_until)}` : ''}</span>
                {c.last_error && <span className="text-xs text-destructive break-words">{!clientMode ? c.last_error : revoked ? 'Ton accord avec la banque est terminé : reconnecte-la pour que tes chiffres restent à jour.' : 'Un souci de lecture : ton conseiller est prévenu.'}</span>}
                {(revoked || soon) && c.meta?.aspsp && (
                  <Button size="sm" variant="outline" className="h-6 self-start text-xs" disabled={!!busy} onClick={() => void start(c.meta!.aspsp!)}>
                    {soon ? "Renouveler l'accord" : clientMode ? 'Reconnecter ma banque' : 'Reconnecter'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {banks && (
        <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-1.5">
          <label className="block space-y-1">
            <span>{clientMode ? 'Ta banque' : 'Banque du client'}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="w-full h-7 rounded border bg-background px-2 text-xs">
              <option value="">Choisir…</option>
              {banks.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <Button size="sm" className="h-7" disabled={!!busy || !pick} onClick={() => void start(pick)}>
              {busy === 'connect' ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Ouverture…</> : 'Aller sur la page de la banque'}
            </Button>
            <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setBanks(null)}>Annuler</button>
          </div>
          <p className="text-muted-foreground">La banque n'est pas dans la liste ? {clientMode ? 'Dépose ton relevé comme avant' : 'Le relevé déposé dans Données reste lu comme avant'}.</p>
        </div>
      )}
      <div className="mt-auto pt-1.5 flex items-center gap-2">
        {active.length > 0 && !clientMode && (
          <Button size="sm" className="h-7" disabled={!!busy} onClick={sync}>
            {busy === 'sync' ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Synchro…</> : 'Synchroniser'}
          </Button>
        )}
        {!banks && (
          <Button size="sm" variant="outline" className="h-7" disabled={!!busy} onClick={open}>
            {busy === 'banks' ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Connexion…</> : conns.length ? 'Ajouter une banque' : clientMode ? 'Connecter ma banque' : 'Connecter'}
          </Button>
        )}
      </div>
      {msg && <p className={`text-xs ${msg.kind === 'err' ? 'text-destructive' : 'text-good'}`}>{msg.text}</p>}
    </li>
  );
}
