// Commercial → Prospection (phase 93) : des restaurateurs contactés à froid à Lisbonne, Dubaï et Hong Kong. Chaque
// fiche arrive préparée (faits publics, hypothèses, mail, page d'analyse /analyse/<jeton>) : l'équipe valide en un
// clic, l'envoi et les relances partent seuls, puis elle traite les rappels demandés et les Z déposés. Rien ne part
// sans le clic de validation.
//
// Six vues, choisies par `vue` dans l'adresse (/?view=prospection&vue=a-traiter) : recherche (demander de nouvelles
// fiches, phase 96), à valider, en cours, à traiter, tournée papier, résultats. La fiche d'un restaurant s'ouvre dans un volet à droite (ProspectSheet).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { BoutonCharte, LienCharte } from '@/components/brand/charte';
import { StatusBadge, TONE_BANNER } from '@/components/common/StatusBadge';
import { MISSING } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  MARKET_LABEL, PROSPECT_STEP_LABEL, PUBLIC_SITE_URL, analysisUrl, emailDraft, prospectStats, prospectStep,
  type EmailDraft, type ProspectMarket, type ProspectRow, type ProspectStats,
} from '../../../supabase/functions/_shared/prospects';
import {
  MARKETS, PILOT_TARGETS, STEP_TONE, SUB_VIEWS, SUB_VIEW_LABEL, adjustedLines, awaitsSending, breakEvenOf, inProgress, marketOf, paperChannel, paperGroups, pilotActuals, placeLabel, requestOf,
  subViewCounts, subViewOf, toHandle, toValidate, totalStats, type CorrectionPatch, type SubView,
} from './prospectionView';
import {
  depositLinks,
  KNOWN_KEY, PROSPECTS_KEY, discardProspect, eventsKey, markHandled, markPaperGiven, markSent, saveCorrections, useKnownMatches, useProspects, validateProspects, type ActionResult,
} from './prospectsApi';
import { KNOWN_SCOPE, knownBadge, knownByProspect, type KnownMatch } from './knownContacts';
import { ProspectSheet } from './ProspectSheet';
import { SearchView } from './SearchView';
import { useSearches } from './searchApi';
import { depositedCount, pendingItems } from './searchRows';
import { WorkTable, type Column } from './WorkTable';

/**
 * Aucun outil d'envoi automatique n'est branché. Une fiche validée attend au statut « validé » : son mail s'ouvre
 * tout prêt dans la boîte Gmail de la personne connectée, qui l'envoie puis le note sur la fiche (« Le mail est parti »).
 */
const SENDING_CONNECTED = false;

const tool = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 h-9 bg-card';
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : MISSING);
const dayTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : MISSING);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const toggled = (set: Set<string>, key: string) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next; };
const empty = (text: ReactNode) => <p className="surface p-6 text-sm text-muted-foreground">{text}</p>;

const restaurantCell = (p: ProspectRow) => (
  <>
    <div className="font-medium">{p.restaurant}</div>
    {p.district && <div className="text-xs font-normal text-muted-foreground">{p.district}</div>}
  </>
);
const breakEvenCell = (p: ProspectRow) => {
  const b = breakEvenOf(p);
  return b.ok ? b.text : <><span className="font-medium text-warn">{b.text}</span><div className="text-xs text-muted-foreground">{b.reason}</div></>;
};
const COL_RESTAURANT: Column<ProspectRow> = { key: 'restaurant', head: 'Restaurant', cell: restaurantCell };
/** Où en est le contrôle « déjà connu de Daftime ? ». */
export type KnownState = 'ok' | 'loading' | 'error';
const NO_MATCH: KnownMatch[] = [];
const COL_PLACE: Column<ProspectRow> = { key: 'ville', head: 'Ville', cell: placeLabel, className: 'whitespace-nowrap' };

export function ProspectionPanel() {
  const { isStaff, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const vue = subViewOf(params.get('vue'));
  const market = marketOf(params.get('marche'));
  const qc = useQueryClient();
  const query = useProspects(isStaff);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  // Recherches de nouveaux restaurateurs : relues toutes seules tant qu'une demande tourne.
  const searchQuery = useSearches(isStaff);
  const searches = useMemo(() => searchQuery.data ?? [], [searchQuery.data]);
  const counts = useMemo(() => subViewCounts(rows, pendingItems(searches)), [rows, searches]);
  // Une fiche vient d'être déposée par une recherche : « À valider » et le rapprochement « déjà connu » se rechargent.
  const deposited = depositedCount(searches);
  const seenDeposited = useRef<number | null>(null);
  useEffect(() => {
    if (!searchQuery.data) return;
    if (seenDeposited.current !== null && deposited > seenDeposited.current) {
      void qc.invalidateQueries({ queryKey: PROSPECTS_KEY });
      void qc.invalidateQueries({ queryKey: KNOWN_KEY });
    }
    seenDeposited.current = deposited;
  }, [deposited, searchQuery.data, qc]);
  // « Déjà connu de Daftime ? » : les fiches rapprochées d'un contact qu'on a déjà. Un échec se dit, sans rien bloquer.
  const knownQuery = useKnownMatches(isStaff);
  const known = useMemo(() => knownByProspect(knownQuery.data ?? []), [knownQuery.data]);
  const knownState: KnownState = knownQuery.error ? 'error' : knownQuery.isLoading ? 'loading' : 'ok';
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);   // fiche (ou « lot ») dont un geste est en cours
  const opened = openId ? rows.find((p) => p.id === openId) ?? null : null;
  const closeSheet = useCallback(() => setOpenId(null), []);

  const setParam = (key: string, value: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set(key, value); return next; });
  const open = (p: ProspectRow) => setOpenId(p.id);

  // Un geste de l'équipe : la fiche rendue par la base remplace celle de la liste ; toute erreur est dite.
  // `done` : le message de réussite (vide : pas de message, un autre geste suit).
  const run = async (key: string, action: () => Promise<ActionResult>, done: (rows: ProspectRow[]) => string): Promise<ProspectRow[] | null> => {
    setBusy(key);
    try {
      const res = await action();
      qc.setQueryData<ProspectRow[]>(PROSPECTS_KEY, (cur) => (cur ?? []).map((r) => res.rows.find((c) => c.id === r.id) ?? r));
      for (const r of res.rows) void qc.invalidateQueries({ queryKey: eventsKey(r.id) });
      void qc.invalidateQueries({ queryKey: KNOWN_KEY });   // une adresse corrigée peut changer le rapprochement
      const message = done(res.rows);
      if (res.warning) toast.warning(res.warning); else if (message) toast.success(message);
      return res.rows;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const waiting = SENDING_CONNECTED ? '' : ' Ouvre chacune dans « En cours » pour envoyer son mail depuis Gmail.';
  /** Le mail figé avec la validation : le texte enregistré, sinon le texte proposé qu'on avait sous les yeux. */
  const mailOf = (p: ProspectRow): EmailDraft | null => {
    if (p.email_subject?.trim() && p.email_body?.trim()) return null;   // déjà enregistré : rien à figer
    const proposed = emailDraft(p, analysisUrl(PUBLIC_SITE_URL, p.token));
    return proposed ? { subject: p.email_subject?.trim() || proposed.subject, body: p.email_body?.trim() || proposed.body } : null;
  };
  const validateMany = async (ids: string[]) => {
    const emails = Object.fromEntries(ids.map((id) => [id, mailOf(rows.find((p) => p.id === id)!)]));
    return !!(await run('lot', () => validateProspects(ids, user?.id, emails), (done) => `${plural(done.length, 'fiche validée', 'fiches validées')}.${waiting}`));
  };
  const validateOne = async (p: ProspectRow, patch: CorrectionPatch, mail: EmailDraft) => {
    // Le mail relu part avec la validation : il n'est pas enregistré deux fois.
    const { email_subject: _s, email_body: _b, ...corrections } = patch;
    if (Object.keys(corrections).length && !(await run(p.id, () => saveCorrections(p.id, corrections), () => ''))) return false;
    const done = await run(p.id, () => validateProspects([p.id], user?.id, { [p.id]: mail }), (rows) => `${p.restaurant} : fiche validée.${!SENDING_CONNECTED && rows.some(awaitsSending) ? ' Envoie son mail depuis Gmail, puis note-le comme parti.' : ''}`);
    // Avec une adresse, la fiche reste ouverte : c'est d'ici que le mail s'envoie et se note comme parti.
    if (done && !(!SENDING_CONNECTED && done.some(awaitsSending))) setOpenId(null);
    return !!done;
  };
  const sent = async (p: ProspectRow) => {
    const ok = !!(await run(p.id, () => markSent(p.id), () => `${p.restaurant} : mail noté comme parti. Son lien est actif.`));
    if (ok) setOpenId(null);
    return ok;
  };
  const handled = async (p: ProspectRow) => {
    const ok = !!(await run(p.id, () => markHandled(p.id, user?.id), () => `${p.restaurant} : demande traitée.`));
    if (ok) setOpenId(null);
    return ok;
  };

  if (!isStaff) return empty('Cet écran est réservé à l’équipe Daftime.');

  return (
    <div className="space-y-4">
      <div>
        <span className="eyebrow">Commercial</span>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Prospection</h1>
        <p className="hidden text-sm text-muted-foreground sm:block">{SENDING_CONNECTED ? 'Des restaurants contactés à froid. Tu valides la fiche, l’envoi et les relances partent seuls.' : 'Des restaurants contactés à froid. Tu valides la fiche, tu envoies son mail depuis ton Gmail, et tu suis ici ce que le patron en fait.'}</p>
      </div>

      {!SENDING_CONNECTED && (
        <p className={cn('rounded-lg border px-4 py-2 text-sm text-muted-foreground', TONE_BANNER.neutral)}>Pas d’envoi automatique : le mail d’une fiche validée s’ouvre tout prêt dans ton Gmail, tu l’envoies, puis tu le notes comme parti sur la fiche.</p>
      )}

      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1" role="tablist" aria-label="Vues de la prospection">
        {SUB_VIEWS.map((v) => (
          <button key={v} type="button" role="tab" aria-selected={vue === v} onClick={() => { setParam('vue', v); setOpenId(null); }}
            className={cn('h-9 whitespace-nowrap rounded-full border px-3.5 text-[13px] transition', vue === v ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted')}>
            {SUB_VIEW_LABEL[v]}{' '}
            {!(v === 'recherche' && counts[v] === 0) && (
              <span className={cn('ml-1 tabular-nums', vue === v ? 'opacity-80' : v === 'a-traiter' && counts[v] > 0 ? 'font-semibold text-warn' : 'text-muted-foreground')}>{counts[v]}</span>
            )}
          </button>
        ))}
      </div>

      {vue === 'recherche' ? (
        <SearchView searches={searches} loading={searchQuery.isLoading} error={searchQuery.error ? (searchQuery.error as Error).message : null}
          onRetry={() => { void searchQuery.refetch(); }} onOpenFiche={setOpenId} />
      ) : query.error ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive px-4 py-2 text-sm text-destructive">
          <span>{(query.error as Error).message}</span>
          <Button variant="outline" size="sm" onClick={() => { void query.refetch(); }}>Réessayer</Button>
        </div>
      ) : query.isLoading ? empty('Chargement…') : rows.length === 0 ? empty('Aucune fiche pour l’instant. Demande-en dans la vue « Recherche ».') : (
        <>
          {vue === 'a-valider' && (
            <ToValidate rows={rows} openId={openId} onOpen={open} busy={busy === 'lot'} onValidate={validateMany}
              known={known} knownState={knownState} knownError={knownQuery.error ? (knownQuery.error as Error).message : null} onRetryKnown={() => { void knownQuery.refetch(); }} />
          )}
          {vue === 'en-cours' && <InProgress rows={rows} openId={openId} onOpen={open} />}
          {vue === 'a-traiter' && <ToHandle rows={rows} openId={openId} onOpen={open} busy={busy} onHandled={handled} />}
          {vue === 'tournee' && (
            <PaperRound rows={rows} market={market} onMarket={(m) => setParam('marche', m)} busy={busy}
              onGiven={(p) => { void run(p.id, () => markPaperGiven(p.id), () => `${p.restaurant} : remise notée.`); }} />
          )}
          {vue === 'resultats' && <Results rows={rows} />}
        </>
      )}

      <AnimatePresence>
        {opened && (
          <ProspectSheet key={opened.id} prospect={opened} busy={busy === opened.id} onClose={closeSheet}
            known={known.get(opened.id) ?? NO_MATCH} knownState={knownState} sender={user?.email ?? null}
            onSent={() => sent(opened)}
            onSave={async (patch) => (await run(opened.id, () => saveCorrections(opened.id, patch), () => 'Corrections enregistrées.'))?.[0] ?? null}
            onValidate={(patch, mail) => validateOne(opened, patch, mail)}
            onDiscard={async () => {
              const ok = !!(await run(opened.id, () => discardProspect(opened.id), () => `${opened.restaurant} : fiche écartée.`));
              if (ok) setOpenId(null);
              return ok;
            }}
            onHandled={() => handled(opened)} />
        )}
      </AnimatePresence>
    </div>
  );
}

// ───────── À valider ─────────

function ToValidate({ rows, openId, onOpen, busy, onValidate, known, knownState, knownError, onRetryKnown }: {
  rows: ProspectRow[]; openId: string | null; onOpen: (p: ProspectRow) => void; busy: boolean; onValidate: (ids: string[]) => Promise<boolean>;
  known: Map<string, KnownMatch[]>; knownState: KnownState; knownError: string | null; onRetryKnown: () => void;
}) {
  const [batch, setBatch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const all = useMemo(() => toValidate(rows), [rows]);
  const batches = useMemo(() => [...new Set(all.map((p) => p.batch))], [all]);
  const list = batch ? all.filter((p) => p.batch === batch) : all;
  // Cochable en lot : calcul possible, et aucun contact déjà connu en face (celles-là se valident depuis leur fiche).
  const ready = (p: ProspectRow) => breakEvenOf(p).ok && !known.has(p.id);
  const flagged = list.filter((p) => known.has(p.id));
  // Seules les fiches visibles et calculables partent : une case cochée puis filtrée ne se valide pas en douce.
  const ids = list.filter((p) => selected.has(p.id) && ready(p)).map((p) => p.id);
  const pickable = list.filter(ready).map((p) => p.id);
  const allOn = pickable.length > 0 && pickable.every((id) => selected.has(id));
  const setAll = (keys: string[], on: boolean) => setSelected((cur) => { const next = new Set(cur); for (const k of keys) { if (on) next.add(k); else next.delete(k); } return next; });

  const columns: Column<ProspectRow>[] = [
    {
      key: 'restaurant', head: 'Restaurant',
      cell: (p) => { const badge = knownBadge(known.get(p.id)); return <>{restaurantCell(p)}{badge && <StatusBadge tone={badge.tone} className="mt-1">{badge.label}</StatusBadge>}</>; },
    },
    COL_PLACE,
    { key: 'patron', head: 'Patron', cell: (p) => p.owner_name || p.owner_first_name || MISSING },
    {
      key: 'email', head: 'Adresse e-mail',
      cell: (p) => (p.email
        ? <><span className="break-all">{p.email}</span>{p.email_kind && <div className="text-xs text-muted-foreground">{p.email_kind === 'patron' ? 'patron' : 'générale'}</div>}</>
        : <span className="text-warn">Pas d’adresse : remise papier seulement</span>),
    },
    { key: 'point-mort', head: 'Point mort', cell: breakEvenCell },
    { key: 'lot', head: 'Lot', cell: (p) => p.batch, className: 'whitespace-nowrap text-muted-foreground' },
  ];

  if (all.length === 0) return empty('Rien à valider. Les prochaines fiches préparées arriveront ici.');
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {batches.length > 1 && (
          <select className={tool} aria-label="Filtrer par lot" value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="">Tous les lots</option>
            {batches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        )}
        <button type="button" className="text-sm text-primary underline underline-offset-2 disabled:opacity-50 md:hidden" disabled={!pickable.length} onClick={() => setAll(pickable, !allOn)}>
          {allOn ? 'Tout décocher' : 'Tout cocher'}
        </button>
        <span className="num text-xs text-muted-foreground">{plural(list.length, 'fiche')} à valider</span>
        <BoutonCharte petit className="ml-auto" disabled={!ids.length || busy} fleche={busy ? 'attente' : 'avance'}
          onClick={async () => { if (await onValidate(ids)) setSelected(new Set()); }}>
          Valider la sélection{ids.length ? ` (${ids.length})` : ''}
        </BoutonCharte>
      </div>
      <p className="text-[13px] text-muted-foreground">Ouvre une fiche pour relire ses hypothèses et son mail, ou coche celles qui sont bonnes et valide-les d’un coup.</p>
      {knownState === 'error' ? (
        <div className={cn('flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2 text-sm', TONE_BANNER.warn)}>
          <span>Le contrôle « déjà connu de Daftime » n’a pas pu tourner{knownError ? ` (${knownError})` : ''} : ces fiches ne sont pas comparées à nos contacts.</span>
          <Button variant="outline" size="sm" onClick={onRetryKnown}>Réessayer</Button>
        </div>
      ) : flagged.length > 0 ? (
        <p className={cn('rounded-lg border px-4 py-2 text-sm', TONE_BANNER.warn)}>
          {plural(flagged.length, 'fiche concerne', 'fiches concernent')} quelqu’un que Daftime connaît peut-être déjà : {flagged.map((p) => p.restaurant).join(', ')}.{' '}
          Ouvre {flagged.length > 1 ? 'chacune' : 'la fiche'} pour voir le rapprochement : {flagged.length > 1 ? 'elles ne se valident' : 'elle ne se valide'} pas en lot.
        </p>
      ) : knownState === 'ok' ? (
        <p className="text-[13px] text-muted-foreground">Aucune de ces fiches ne correspond à un contact déjà connu. {KNOWN_SCOPE}</p>
      ) : null}
      <WorkTable rows={list} columns={columns} rowKey={(p) => p.id} caption="Fiches à valider" onOpen={onOpen} openKey={openId}
        selection={{ selected, onToggle: (k) => setSelected((cur) => toggled(cur, k)), onToggleAll: setAll, can: ready, label: (p) => p.restaurant }} />
    </div>
  );
}

// ───────── En cours ─────────

function InProgress({ rows, openId, onOpen }: { rows: ProspectRow[]; openId: string | null; onOpen: (p: ProspectRow) => void }) {
  const list = useMemo(() => inProgress(rows), [rows]);
  const columns: Column<ProspectRow>[] = [
    COL_RESTAURANT,
    COL_PLACE,
    { key: 'etape', head: 'Étape', cell: (p) => { const s = prospectStep(p); return <StatusBadge tone={STEP_TONE[s]}>{PROSPECT_STEP_LABEL[s]}</StatusBadge>; } },
    { key: 'valide', head: 'Validé le', cell: (p) => day(p.validated_at), className: 'whitespace-nowrap' },
    { key: 'envoye', head: 'Envoyé le', cell: (p) => day(p.sent_at), className: 'whitespace-nowrap' },
    { key: 'ouvert', head: 'Ouvert le', cell: (p) => day(p.opened_at), className: 'whitespace-nowrap' },
    { key: 'ajuste', head: 'Ajusté le', cell: (p) => day(p.adjusted_at), className: 'whitespace-nowrap' },
    { key: 'relances', head: 'Relances', cell: (p) => p.followup_count, num: true },
  ];
  const waitingMail = list.filter(awaitsSending);
  if (list.length === 0) return empty('Aucune fiche en cours. Une fiche validée arrive ici.');
  return (
    <div className="space-y-3">
      {waitingMail.length > 0 ? (
        <p className={cn('rounded-lg border px-4 py-2 text-sm', TONE_BANNER.info)}>
          {plural(waitingMail.length, 'mail attend', 'mails attendent')} ton envoi : {waitingMail.map((p) => p.restaurant).join(', ')}. Ouvre la fiche, envoie le mail depuis Gmail, puis note-le comme parti.
        </p>
      ) : <p className="text-sm text-muted-foreground">Aucun mail en attente d’envoi. La suite se lit ici : ouverture, chiffres ajustés, demandes.</p>}
      <WorkTable rows={list} columns={columns} rowKey={(p) => p.id} caption="Fiches en cours" onOpen={onOpen} openKey={openId} />
    </div>
  );
}

// ───────── À traiter ─────────

function ToHandle({ rows, openId, onOpen, busy, onHandled }: {
  rows: ProspectRow[]; openId: string | null; onOpen: (p: ProspectRow) => void; busy: string | null; onHandled: (p: ProspectRow) => Promise<boolean>;
}) {
  const list = useMemo(() => toHandle(rows), [rows]);
  // Ouvre les fichiers déposés par le patron (un onglet par fichier), ou dit pourquoi ce n'est pas possible.
  const openDeposit = async (p: ProspectRow) => {
    try {
      const files = await depositLinks(p.id);
      if (!files.length) { toast.warning('Aucun fichier trouvé pour ce dépôt.'); return; }
      for (const f of files) window.open(f.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      toast.error(`Le Z n’a pas pu être ouvert : ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const columns: Column<ProspectRow>[] = [
    COL_RESTAURANT,
    COL_PLACE,
    { key: 'demande', head: 'Demande', cell: (p) => <span className="font-medium text-warn">{requestOf(p).label}</span>, className: 'whitespace-nowrap' },
    { key: 'quand', head: 'Quand', cell: (p) => dayTime(requestOf(p).at), className: 'whitespace-nowrap' },
    {
      key: 'telephone', head: 'Téléphone', action: true, className: 'whitespace-nowrap',
      cell: (p) => (p.callback_phone ? <a href={`tel:${p.callback_phone.replace(/[^0-9+]/g, '')}`} className="text-primary hover:underline">{p.callback_phone}</a> : MISSING),
    },
    { key: 'chiffres', head: 'Ses chiffres', cell: (p) => { const lines = adjustedLines(p); return lines.length ? lines.map((l) => <div key={l}>{l}</div>) : <span className="text-muted-foreground">Aucun chiffre donné</span>; } },
    { key: 'point-mort', head: 'Son point mort recalculé', cell: breakEvenCell },
    {
      key: 'actions', head: 'Actions', action: true,
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="outline" size="sm" disabled={busy === p.id} onClick={() => { void onHandled(p); }}>Marquer comme traité</Button>
          {p.deposit_at && <button type="button" onClick={() => { void openDeposit(p); }} className="whitespace-nowrap text-primary underline-offset-2 hover:underline">Ouvrir son Z</button>}
          <a href={`${analysisUrl(window.location.origin, p.token)}?apercu=1`} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-primary underline-offset-2 hover:underline">Voir l’analyse</a>
          {p.lead_id && <Link to={`/?view=commercial&vue=liste&lead=${p.lead_id}`} className="whitespace-nowrap text-primary underline-offset-2 hover:underline">Fiche du lead</Link>}
        </div>
      ),
    },
  ];
  if (list.length === 0) return empty('Personne n’attend de réponse. Une demande de rappel ou un Z déposé arrive ici.');
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Ces patrons ont demandé à être rappelés ou ont déposé leur Z. Le plus ancien est en haut.</p>
      <WorkTable rows={list} columns={columns} rowKey={(p) => p.id} caption="Demandes à traiter" onOpen={onOpen} openKey={openId} />
    </div>
  );
}

// ───────── Tournée papier ─────────

function PaperRound({ rows, market, onMarket, busy, onGiven }: {
  rows: ProspectRow[]; market: ProspectMarket | null; onMarket: (m: ProspectMarket) => void; busy: string | null; onGiven: (p: ProspectRow) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const byMarket = useMemo(() => Object.fromEntries(MARKETS.map((m) => [m, paperGroups(rows, m)])) as Record<ProspectMarket, { only: ProspectRow[]; also: ProspectRow[] }>, [rows]);
  const size = (m: ProspectMarket) => byMarket[m].only.length + byMarket[m].also.length;
  // Sans marché dans l'adresse : le premier qui a des fiches.
  const current = market ?? MARKETS.find((m) => size(m) > 0) ?? MARKETS[0];
  // Deux listes : celles que seul le papier peut joindre, puis celles que le mail a déjà jointes (ou va joindre).
  const { only, also } = byMarket[current];
  const list = [...only, ...also];
  const ticked = list.filter((p) => selected.has(p.id));
  const toPrint = ticked.length ? ticked : list;
  const setAll = (keys: string[], on: boolean) => setSelected((cur) => { const next = new Set(cur); for (const k of keys) { if (on) next.add(k); else next.delete(k); } return next; });

  const columns: Column<ProspectRow>[] = [
    { key: 'restaurant', head: 'Restaurant', cell: (p) => <span className="font-medium">{p.restaurant}</span> },
    { key: 'patron', head: 'Patron', cell: (p) => p.owner_name || p.owner_first_name || MISSING },
    { key: 'adresse', head: 'Adresse', cell: (p) => p.address || MISSING },
    { key: 'quartier', head: 'Quartier', cell: (p) => p.district || MISSING, className: 'whitespace-nowrap' },
    {
      key: 'remise', head: 'Remise', action: true, className: 'whitespace-nowrap',
      cell: (p) => (p.paper_given_at
        ? <span className="text-good">Remise le {day(p.paper_given_at)}</span>
        : <Button variant="outline" size="sm" disabled={busy === p.id} onClick={() => onGiven(p)}>Remise faite</Button>),
    },
  ];
  // Dans la seconde liste, on dit où en est le mail : parti, ou encore à envoyer (le mail d'abord, le papier ensuite).
  const mail: Column<ProspectRow> = {
    key: 'mail', head: 'Mail',
    cell: (p) => (paperChannel(p) === 'mail-envoye'
      ? <span>Envoyé le {day(p.sent_at)}</span>
      : <span className="text-warn">Pas encore parti</span>),
  };
  const alsoColumns = [...columns.slice(0, -1), mail, columns[columns.length - 1]];
  const selection = { selected, onToggle: (k: string) => setSelected((cur) => toggled(cur, k)), onToggleAll: setAll, label: (p: ProspectRow) => p.restaurant };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ville de la tournée">
          {MARKETS.map((m) => (
            <button key={m} type="button" aria-pressed={current === m} onClick={() => { onMarket(m); setSelected(new Set()); }}
              className={cn('h-9 whitespace-nowrap rounded-lg border px-3.5 text-sm transition', current === m ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted')}>
              {MARKET_LABEL[m]} <span className="ml-1 tabular-nums opacity-80">{size(m)}</span>
            </button>
          ))}
        </div>
        <LienCharte petit className="ml-auto" href={`/prospection/impression?ids=${toPrint.map((p) => p.id).join(',')}`} target="_blank" rel="noopener noreferrer"
          aria-disabled={!toPrint.length} tabIndex={toPrint.length ? undefined : -1}>
          Imprimer le lot{toPrint.length ? ` (${toPrint.length})` : ''}
        </LienCharte>
      </div>
      <p className="text-sm text-muted-foreground">À remettre entre 15 h et 17 h, jamais pendant un service.</p>
      {list.length === 0 ? empty(`Aucune fiche validée pour ${MARKET_LABEL[current]}. Une fiche entre dans la tournée dès qu’elle est validée.`) : (
        <>
          <p className="text-[13px] text-muted-foreground">
            {ticked.length ? `L’impression porte sur ${plural(ticked.length, 'fiche cochée', 'fiches cochées')}.` : 'Sans case cochée, l’impression porte sur les deux listes. Coche l’en-tête d’une liste pour n’imprimer qu’elle.'}
          </p>
          <section className="space-y-2" aria-labelledby="tournee-papier-seul">
            <h3 id="tournee-papier-seul" className="text-sm font-semibold">À déposer : papier seulement <span className="ml-1 font-normal tabular-nums text-muted-foreground">{only.length}</span></h3>
            <p className="text-[13px] text-muted-foreground">Pas d’adresse e-mail : le mail n’a pas pu partir. La remise en main propre est leur seul contact, elles passent en premier.</p>
            {only.length === 0 ? empty(`Aucune pour ${MARKET_LABEL[current]} : toutes les fiches validées ont une adresse.`) : (
              <WorkTable rows={only} columns={columns} rowKey={(p) => p.id} caption={`Tournée papier, ${MARKET_LABEL[current]} : papier seulement`} selection={selection} />
            )}
          </section>
          <section className="space-y-2 pt-2" aria-labelledby="tournee-mail">
            <h3 id="tournee-mail" className="text-sm font-semibold">Déjà joints par mail : le papier en plus <span className="ml-1 font-normal tabular-nums text-muted-foreground">{also.length}</span></h3>
            <p className="text-[13px] text-muted-foreground">Ces restaurants ont une adresse e-mail. Le papier vient en relance, si tu passes dans le quartier. Si le mail n’est pas encore parti, envoie-le d’abord.</p>
            {also.length === 0 ? empty(`Aucune pour ${MARKET_LABEL[current]}.`) : (
              <WorkTable rows={also} columns={alsoColumns} rowKey={(p) => p.id} caption={`Tournée papier, ${MARKET_LABEL[current]} : déjà joints par mail`} selection={selection} />
            )}
          </section>
        </>
      )}
    </div>
  );
}

// ───────── Résultats ─────────

function Results({ rows }: { rows: ProspectRow[] }) {
  const stats = useMemo(() => prospectStats(rows), [rows]);
  const lines = stats.length > 1 ? [...stats, totalStats(stats)] : stats;
  const total = stats.length > 1 ? lines[lines.length - 1] : null;
  const a = useMemo(() => pilotActuals(rows), [rows]);
  const pct = (n: number, of: number) => `${Math.round((n / of) * 100)} %`;
  const nothing = 'Rien d’envoyé pour l’instant.';

  const count = (key: keyof Omit<ProspectStats, 'batch'>, head: string): Column<ProspectStats> => ({ key, head, num: true, cell: (s) => s[key] });
  const columns: Column<ProspectStats>[] = [
    { key: 'lot', head: 'Lot', cell: (s) => s.batch, className: 'whitespace-nowrap' },
    count('total', 'Fiches'), count('aValider', 'À valider'), count('envoyes', 'Envoyées'), count('ouverts', 'Ouvertes'), count('ajustes', 'Ajustées'), count('pdfs', 'PDF téléchargés'),
    count('rdv', 'Rendez-vous cliqués'), count('rappels', 'Rappels demandés'), count('depots', 'Z déposés'), count('stops', 'Stops'),
  ];
  const targets: { title: string; value: string | null; detail: string; reached: boolean }[] = [
    {
      title: `Analyses ouvertes : cible ${PILOT_TARGETS.openRate} %`,
      value: a.sent ? pct(a.opened, a.sent) : null,
      detail: a.sent ? `${plural(a.opened, 'analyse ouverte', 'analyses ouvertes')} sur ${plural(a.sent, 'envoyée', 'envoyées')}` : nothing,
      reached: a.sent > 0 && (a.opened / a.sent) * 100 >= PILOT_TARGETS.openRate,
    },
    {
      title: `Ouvreurs qui ajustent un chiffre : cible ${PILOT_TARGETS.adjustRate} %`,
      value: a.opened ? pct(a.adjusted, a.opened) : null,
      detail: !a.sent ? nothing : a.opened ? `${plural(a.adjusted, 'patron a ajusté', 'patrons ont ajusté')} sur ${plural(a.opened, 'ouvreur')}` : 'Aucune analyse ouverte pour l’instant.',
      reached: a.opened > 0 && (a.adjusted / a.opened) * 100 >= PILOT_TARGETS.adjustRate,
    },
    {
      title: `Z déposés ou rendez-vous : cible ${PILOT_TARGETS.converted} sur ${PILOT_TARGETS.convertedOutOf}`,
      value: a.sent ? `${a.converted} sur ${a.sent}` : null,
      detail: a.sent ? 'patrons qui ont déposé leur Z ou cliqué sur le rendez-vous, sur les fiches envoyées' : nothing,
      reached: a.converted >= PILOT_TARGETS.converted,
    },
  ];

  return (
    <div className="space-y-5">
      <WorkTable rows={lines} columns={columns} rowKey={(s) => s.batch} caption="Résultats par lot" strong={(s) => s === total} />
      <div>
        <h2 className="eyebrow">Cibles du pilote</h2>
        <div className="mt-2 grid gap-3 md:grid-cols-3">
          {targets.map((t) => (
            <div key={t.title} className="surface p-4">
              <p className="text-sm">{t.title}</p>
              {t.value && <p className={cn('num mt-2 text-2xl font-semibold leading-none', t.reached && 'text-good')}>{t.value}</p>}
              <p className={cn('text-[13px] text-muted-foreground', t.value ? 'mt-1.5' : 'mt-2')}>{t.detail}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Comptées sur les fiches parties : mail envoyé ou analyse remise en main propre.</p>
      </div>
    </div>
  );
}
