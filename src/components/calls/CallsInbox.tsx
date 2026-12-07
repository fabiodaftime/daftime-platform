// Calls clients (phase 57), vue d'équipe : brancher ses calls (Google Meet / Gemini, ou Plaud), classer les calls que la plateforme n'a pas su rattacher
// seule, et voir les derniers calls reçus. Le détail (retours du client, analyse) vit dans l'onglet « Calls » du dossier.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { Copy, Inbox, KeyRound, Loader2, Mic } from 'lucide-react';
import { geminiScript } from '@/lib/geminiScript';
import { CALL_COLUMNS, KIND_LABELS, KIND_SHORT, MATCH_LABELS, STATUS_INFO, fmtDateTime, fmtDuration, isPending, staffNames, type CallKind, type CallRow } from '@/lib/calls';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { rowAction } from '@/lib/a11y';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tables de la phase 57, absentes des types générés
const sb = supabase as any;

export function CallsInbox() {
  const navigate = useNavigate();
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, cl] = await Promise.all([
      sb.from('client_calls').select(`${CALL_COLUMNS}, clients:client_id(name), leads:lead_id(name, company)`).neq('status', 'ignore').order('created_at', { ascending: false }).limit(150),
      sb.from('clients').select('id, name').order('name'),
    ]);
    // Une lecture refusée ne doit pas s'afficher comme « Rien à classer » : on garde la dernière liste et on le dit.
    setLoadError(c.error ? `Calls non chargés : ${c.error.message}` : null);
    if (c.error) { setLoaded(true); return; }
    const rows = (c.data ?? []) as CallRow[];
    setCalls(rows); setClients(((cl.data ?? []) as unknown) as { id: string; name: string }[]); setLoaded(true);
    setNames(await staffNames(rows.map((r) => r.recorded_by)));
  }, []);
  useEffect(() => { load(); }, [load]);
  const pending = calls.some(isPending);
  useEffect(() => { if (!pending) return; const t = setInterval(load, 8000); return () => clearInterval(t); }, [pending, load]);

  const unsorted = calls.filter((c) => c.status === 'a_classer');
  // Un call non reconnu qui ressemble à un call client (dossiers suggérés, prospect connu, rendu de rapport) passe
  // devant ; les premiers échanges commerciaux et les réunions restent à part, repliés : ils servent le jour où le
  // prospect devient client (son premier call nourrit alors le contexte du dossier).
  const toSort = unsorted.filter(looksLikeClientCall);
  const others = unsorted.filter((c) => !looksLikeClientCall(c));
  const recent = calls.filter((c) => c.status !== 'a_classer').slice(0, 40);
  const clientName = useMemo(() => Object.fromEntries(clients.map((c) => [c.id, c.name])), [clients]);

  return (
    <div className="space-y-5">
      {loadError && <div className="border border-destructive text-destructive rounded-lg px-4 py-2 text-sm">{loadError}</div>}
      <div>
        <span className="eyebrow">Pilotage</span>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Calls clients</h1>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Chaque call enregistré arrive ici tout seul. La plateforme le rattache au dossier, lit la transcription en entier,
          met à jour le contexte du client et relève tous ses retours sur le rapport : ils sont appliqués aux rapports suivants.
        </p>
      </div>

      <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_minmax(360px,460px)]">
        <div className="space-y-5 min-w-0">
          <section className="surface p-5 sm:p-6">
            <div className="flex items-start gap-2.5 mb-4">
              <span className="h-8 w-8 grid place-items-center rounded-lg bg-amber-100 text-amber-800 shrink-0"><Inbox className="w-4 h-4" /></span>
              <div className="flex-1">
                <h2 className="font-semibold leading-8">À classer <span className="num text-muted-foreground font-normal">({toSort.length})</span></h2>
                <p className="text-xs text-muted-foreground">Calls clients dont le dossier n'a pas été reconnu : choisis-le, l'analyse part aussitôt.</p>
              </div>
            </div>
            {!loaded ? <p className="text-sm text-muted-foreground">Chargement…</p>
              : !toSort.length ? <p className="text-sm text-muted-foreground">Rien à classer.</p>
              : <ul className="divide-y">{toSort.map((c) => <SortLine key={c.id} c={c} by={c.recorded_by ? names[c.recorded_by] : undefined} clients={clients} clientName={clientName} onDone={load} />)}</ul>}
            {others.length > 0 && (
              <details className="mt-4 border-t pt-3">
                <summary className="text-sm font-medium cursor-pointer select-none">
                  Premiers échanges et autres calls <span className="num text-muted-foreground font-normal">({others.length})</span>
                </summary>
                <p className="text-xs text-muted-foreground mt-1">
                  Prospects pas encore clients, réunions. Rattache le premier échange quand le prospect devient client : il nourrit le contexte de son dossier.
                </p>
                <ul className="divide-y">{others.map((c) => <SortLine key={c.id} c={c} by={c.recorded_by ? names[c.recorded_by] : undefined} clients={clients} clientName={clientName} onDone={load} />)}</ul>
              </details>
            )}
          </section>

          <section className="surface p-5 sm:p-6">
            <h2 className="font-semibold mb-3">Derniers calls</h2>
            {!recent.length ? <p className="text-sm text-muted-foreground">Aucun call reçu pour l'instant.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground text-left">
                    <tr><th className="py-2 pr-3 font-medium">Date</th><th className="py-2 pr-3 font-medium">Dossier</th><th className="py-2 pr-3 font-medium">Call</th><th className="py-2 pr-3 font-medium">Type</th><th className="py-2 pr-3 font-medium">Par</th><th className="py-2 font-medium">Analyse</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {recent.map((c) => {
                      const st = STATUS_INFO[c.status];
                      return (
                        <tr key={c.id} className="hover:bg-muted/40 cursor-pointer" {...rowAction(c.client_id ? () => navigate(`/admin/clients/${c.client_id}?tab=calls`) : undefined)}>
                          <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{fmtDateTime(c.started_at ?? c.created_at)}</td>
                          <td className="py-2 pr-3 font-medium">{c.clients?.name ?? '—'}</td>
                          <td className="py-2 pr-3 max-w-[320px] truncate" title={c.title ?? ''}>{c.title || '—'}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">{KIND_SHORT[c.kind ?? 'autre']}</td>
                          <td className="py-2 pr-3">{c.recorded_by ? names[c.recorded_by] ?? '—' : '—'}</td>
                          <td className="py-2 whitespace-nowrap">
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium inline-flex items-center gap-1 ${st.tone}`}>{isPending(c) && <Loader2 className="w-3 h-3 animate-spin" />}{st.label}</span>
                            {c.status === 'analyse' && <span className="ml-2 text-xs text-muted-foreground">{c.analysis?.items ?? 0} retour{(c.analysis?.items ?? 0) > 1 ? 's' : ''}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <CallsSetup />
      </div>
    </div>
  );
}

const CLIENT_CALL_WORDS = /dashboard|rapport|reporting|mensuel|restitution|bilan|review|revue|tableau de bord/i;
const looksLikeClientCall = (c: CallRow) =>
  (c.analysis?.candidates?.length ?? 0) > 0 || !!c.lead_id || CLIENT_CALL_WORDS.test(c.title ?? '');

function SortLine({ c, by, clients, clientName, onDone }: {
  c: CallRow; by?: string; clients: { id: string; name: string }[]; clientName: Record<string, string>; onDone: () => void;
}) {
  const cands = c.analysis?.candidates ?? [];
  const [clientId, setClientId] = useState(cands.length === 1 ? cands[0] : '');
  const [kind, setKind] = useState<CallKind | ''>('');
  const [busy, setBusy] = useState(false);
  const go = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try { await invokeFn('calls', { action: 'assign', call_id: c.id, ...body }); toast.success(ok); onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <li className="py-3 space-y-2">
      <div>
        <div className="text-sm font-medium">{c.title || 'Call sans titre'}</div>
        <div className="text-xs text-muted-foreground">
          {fmtDateTime(c.started_at ?? c.created_at)}{c.duration_s ? ` · ${fmtDuration(c.duration_s)}` : ''}{by ? ` · ${by}` : ''}
          {c.leads ? ` · prospect reconnu (${MATCH_LABELS[c.match_by ?? ''] ?? 'lead'}) : ${[c.leads.name, c.leads.company].filter(Boolean).join(', ')}` : ''}
          {cands.length > 1 ? ` · dossiers possibles : ${cands.map((id) => clientName[id]).filter(Boolean).join(', ')}` : ''}
        </div>
        {c.summary && <p className="text-xs text-muted-foreground mt-1 line-clamp-2 max-w-3xl">{c.summary}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="border rounded-md bg-background px-2 py-1.5 text-sm min-w-[220px]">
          <option value="">Dossier du call…</option>
          {cands.length > 0 && <optgroup label="Suggérés">{cands.map((id) => <option key={`s${id}`} value={id}>{clientName[id]}</option>)}</optgroup>}
          <optgroup label="Tous les dossiers">{clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as CallKind | '')} className="border rounded-md bg-background px-2 py-1.5 text-sm">
          <option value="">Type : deviné</option>
          {(Object.keys(KIND_LABELS) as CallKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
        <Button size="sm" disabled={busy || !clientId} onClick={() => go({ client_id: clientId, kind: kind || undefined }, 'Call rattaché : analyse en cours.')}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Rattacher et analyser'}
        </Button>
        <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => go({ ignore: true }, 'Call ignoré.')}>Pas un call client</Button>
      </div>
    </li>
  );
}

function CallsSetup() {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!(await askConfirm({
      title: 'Créer ton adresse personnelle d’envoi ?',
      description: 'Si tu en avais déjà une, elle cessera de fonctionner : il faudra réinstaller le script (et changer l’adresse dans Zapier si tu utilises Plaud).',
      confirmLabel: 'Créer l’adresse',
    }))) return;
    setBusy(true);
    try { const r = await invokeFn<{ url: string }>('calls', { action: 'token' }); setLink(r.url); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const copy = (text: string, ok: string) => { navigator.clipboard.writeText(text); toast.success(ok); };
  return (
    <section className="surface p-5 sm:p-6 xl:sticky xl:top-20">
      <div className="flex items-start gap-2.5 mb-3">
        <span className="h-8 w-8 grid place-items-center rounded-lg bg-muted text-primary shrink-0"><Mic className="w-4 h-4" /></span>
        <div>
          <h2 className="font-semibold leading-8">Brancher tes calls</h2>
          <p className="text-xs text-muted-foreground">Une fois, pour chaque membre de l'équipe qui fait des calls. Ensuite, plus rien à faire.</p>
        </div>
      </div>

      <h3 className="text-sm font-medium">Google Meet, notes Gemini</h3>
      <ol className="mt-2 text-sm space-y-2.5 list-decimal pl-5">
        <li>
          Dans Meet, active <strong>« Prendre des notes avec Gemini »</strong> avec la <strong>transcription</strong> : c'est
          la transcription complète qui est analysée, pas le résumé.
        </li>
        <li>
          Crée ton adresse personnelle d'envoi : elle dit à la plateforme que les calls viennent de toi.
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={create} disabled={busy}>{busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5 mr-1.5" />}Créer mon adresse</Button>
          </div>
        </li>
        <li>
          Copie ton script, puis sur <a className="underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com</a>,
          dans un nouveau projet, remplace tout le code par le script.
          <div className="mt-2">
            <Button size="sm" variant="outline" disabled={!link} onClick={() => link && copy(geminiScript(link), 'Script copié : colle-le dans le nouveau projet.')}><Copy className="w-3.5 h-3.5 mr-1.5" />Copier mon script</Button>
            {!link && <p className="text-[11px] text-muted-foreground mt-1">Crée d'abord ton adresse : le script la contient.</p>}
            {link && <p className="text-[11px] text-amber-700 mt-1">Ton adresse est dans le script et ne sera plus affichée : copie-le maintenant, et garde-le pour toi.</p>}
          </div>
        </li>
        <li>
          Choisis la fonction <code>installer</code> dans la barre du haut, clique sur <strong>Exécuter</strong> et autorise l'accès
          (Drive et Docs en lecture, envoi vers la plateforme). Tes calls des 30 derniers jours arrivent à gauche, puis chaque
          nouveau call 5 à 20 minutes après sa fin.
        </li>
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        Le dossier est reconnu par l'e-mail d'un invité (compte ou invitation du client, prospect), le rendez-vous cal.com à la
        même heure, le nom du prospect, ou le nom du client dans le titre (« Point mensuel Le Colvert »). Sinon le call attend
        dans « À classer ». Les réunions dont le titre contient « hebdo », « weekly » ou « interne » ne sont pas envoyées.
      </p>

      <details className="mt-4 border-t pt-3 group">
        <summary className="text-sm font-medium cursor-pointer select-none">Plaud, par Zapier</summary>
        <ol className="mt-2 text-sm space-y-2 list-decimal pl-5">
          <li>
            Crée ton adresse (ci-dessus) et garde-la.
            {link && <Button size="sm" variant="ghost" className="h-7 ml-1 text-xs" onClick={() => copy(link, 'Adresse copiée.')}><Copy className="w-3.5 h-3.5 mr-1" />Copier l'adresse</Button>}
          </li>
          <li>Dans Zapier : déclencheur <strong>Plaud → Transcript &amp; Summary Ready</strong>.</li>
          <li>
            Action <strong>Webhooks by Zapier → POST</strong> vers ton adresse, type <em>JSON</em>, avec <code>transcript</code> (la
            transcription complète), <code>title</code>, <code>start_time</code>, <code>id</code> ; <code>summary</code> et
            <code> duration</code> sont facultatifs.
          </li>
        </ol>
      </details>
    </section>
  );
}
