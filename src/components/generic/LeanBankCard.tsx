// Carte « Banque en direct · Émirats (Lean) » de l'onglet Connecteurs (nom et guide : connectorCatalog) : plusieurs banques par dossier, chacune avec son
// état (accord actif, à reconnecter, expiré). Connecter ouvre la fenêtre Lean ; à la fin, les banques reliées sont
// relues chez Lean puis leurs mouvements lus. Lean continue seul : quand il a fini de rassembler les données d'une
// banque, il prévient la plateforme (lean-webhook), qui les lit sans action de l'équipe.
import { useState, type ReactNode } from 'react';
import { invokeFn } from '@/lib/genericApi';
import { startLeanConnect, type LeanResult } from '@/lib/leanConnect';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { askConfirm } from '@/components/common/ConfirmDialog';

export type LeanConn = {
  provider: string; status: string; external_account_id: string | null; last_synced_at: string | null; created_at: string; last_error: string | null;
  meta?: { bank_name?: string; bank_identifier?: string; accounts?: { id: string; label: string }[]; reconnect_id?: string | null; consent_expires?: string | null } | null;
};
type SyncRes = { ok?: boolean; transactions?: number; months?: string[]; banks?: { bank: string; ok: boolean; pending?: boolean; reconnect?: boolean; revoked?: boolean; refresh?: string | null; error?: string }[]; error?: string };

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'short' }) : '—');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function LeanBankCard({ clientId, clientMode, conns, title, hint, guide, onChanged }: { clientId: string; clientMode: boolean; conns: LeanConn[]; title: string; hint: string; guide?: ReactNode; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const active = conns.filter((c) => c.status === 'active');

  // Résumé d'une lecture, banque par banque.
  const summary = (r: SyncRes) => {
    const parts = (r.banks ?? []).map((b) => b.revoked ? `${b.bank} : accord expiré, à reconnecter`
      : b.reconnect ? `${b.bank} : la banque demande de se reconnecter`
      : b.pending ? `${b.bank} : Lean rassemble encore les données, elles arrivent toutes seules dans quelques minutes`
      : b.error ? `${b.bank} : ${b.error}`
      : `${b.bank} : lue${b.refresh === 'started' ? ', nouvelle lecture demandée à la banque' : b.refresh === 'limit' ? ' (limite de 2 lectures par jour atteinte chez Lean)' : ''}`);
    const ms = r.months ?? [];
    return `${parts.join(' · ')}${ms.length ? `. ${r.transactions ?? 0} mouvements sur ${ms.length} mois (${ms[0].slice(0, 7)} → ${ms[ms.length - 1].slice(0, 7)}).` : '.'}`;
  };

  const read = async (refresh: boolean) => {
    const r = await invokeFn<SyncRes>('lean-sync', { client_id: clientId, refresh });
    if (r?.error) throw new Error(r.error);
    return r;
  };

  // Fin de la fenêtre Lean (banques hors open finance ; sinon c'est la page /connect/lean/callback qui finit).
  const afterConnect = async (res: LeanResult) => {
    if (res?.status !== 'SUCCESS') {
      setBusy(null);
      setMsg(res?.status === 'CANCELLED' ? null : { kind: 'err', text: `Connexion non aboutie${res?.message ? ` : ${res.message}` : ''}.` });
      return;
    }
    try {
      setMsg({ kind: 'ok', text: 'Banque reliée. Lecture des comptes…' });
      await invokeFn('lean-connect', { action: 'banks', client_id: clientId });
      await onChanged();
      setMsg({ kind: 'ok', text: summary(await read(false)) });
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); await onChanged(); }
  };

  const connect = async (reconnectId?: string | null) => {
    setBusy('connect'); setMsg(null);
    try { await startLeanConnect(clientId, window.location.pathname + window.location.search, afterConnect, reconnectId); }
    catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null); }
  };

  const sync = async () => {
    setBusy('sync'); setMsg(null);
    try {
      await invokeFn('lean-connect', { action: 'banks', client_id: clientId });
      setMsg({ kind: 'ok', text: summary(await read(true)) });
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); await onChanged(); }
  };

  const remove = async (c: LeanConn) => {
    const bank = c.meta?.bank_name ?? 'cette banque';
    if (!(await askConfirm({ title: `Délier ${bank} ?`, description: 'Ses mouvements et soldes lus par Lean seront retirés du dossier.', confirmLabel: 'Délier', danger: true }))) return;
    setBusy(`remove:${c.external_account_id}`); setMsg(null);
    try {
      const r = await invokeFn<{ ok?: boolean; error?: string }>('lean-connect', { action: 'remove', client_id: clientId, entity_id: c.external_account_id });
      if (!r?.ok) throw new Error(r?.error ?? 'Suppression refusée.');
      setMsg({ kind: 'ok', text: `${bank} déliée.` });
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); await onChanged(); }
  };

  return (
    <li className={`border rounded-lg p-3 flex flex-col gap-1.5 text-sm ${active.length ? 'bg-good/[0.03] border-good/30' : 'bg-background'}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{title}</span>
        <span className="flex flex-1 items-center gap-2 whitespace-nowrap">
          <span className={`text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap ${active.length ? 'bg-good/15 text-good' : 'bg-muted text-muted-foreground'}`}>
            {active.length ? `${active.length} banque${active.length > 1 ? 's' : ''} reliée${active.length > 1 ? 's' : ''}` : 'non connectée'}
          </span>
          {guide}
        </span>
      </div>
      <span className="text-xs text-muted-foreground">{hint}</span>
      {conns.length > 0 && (
        <ul className="flex flex-col gap-1">
          {conns.map((c) => {
            const reconnect = c.meta?.reconnect_id;
            const revoked = c.status === 'revoked';
            return (
              <li key={c.external_account_id ?? c.created_at} className="rounded border bg-background/70 px-2 py-1.5 flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-xs">{c.meta?.bank_name ?? 'Banque'}</span>
                  <span className={`text-[10px] px-1 rounded ${revoked || reconnect ? 'bg-warn/15 text-warn' : 'bg-good/15 text-good'}`}>{revoked ? 'accord expiré' : reconnect ? 'à reconnecter' : 'active'}</span>
                  <button type="button" className="ml-auto text-[11px] text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => remove(c)}>
                    {busy === `remove:${c.external_account_id}` ? 'Suppression…' : 'Délier'}
                  </button>
                </div>
                {!!c.meta?.accounts?.length && <span className="text-[11px] text-muted-foreground">{c.meta.accounts.map((a) => a.label).join(' · ')}</span>}
                <span className="text-[11px] text-muted-foreground">{clientMode ? 'reliée' : 'depuis'} le {day(c.created_at)} · dernière lecture {when(c.last_synced_at)}{c.meta?.consent_expires ? ` · accord jusqu'au ${day(c.meta.consent_expires)}` : ''}</span>
                {c.last_error && <span className="text-[11px] text-destructive break-words">{clientMode && !revoked && !reconnect ? 'Un souci de lecture : ton conseiller est prévenu.' : c.last_error}</span>}
                {(revoked || reconnect) && (
                  <Button size="sm" variant="outline" className="h-6 self-start text-[11px]" disabled={!!busy} onClick={() => connect(revoked ? null : reconnect)}>
                    {clientMode ? 'Reconnecter ma banque' : 'Reconnecter'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-auto pt-1.5 flex items-center gap-2">
        {active.length > 0 && !clientMode && (
          <Button size="sm" className="h-7" disabled={!!busy} onClick={sync}>
            {busy === 'sync' ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Synchro…</> : 'Synchroniser'}
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7" disabled={!!busy} onClick={() => connect()}>
          {busy === 'connect' ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Connexion…</> : conns.length ? 'Ajouter une banque' : clientMode ? 'Connecter ma banque' : 'Connecter'}
        </Button>
      </div>
      {msg && <p className={`text-xs ${msg.kind === 'err' ? 'text-destructive' : 'text-good'}`}>{msg.text}</p>}
    </li>
  );
}
