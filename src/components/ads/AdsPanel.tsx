// Commercial → Publicités (phase 56, repris de Marketing → Publicités du hub Daftime Portugal) : ce que Meta dit des
// campagnes « dashboard » (dépense, diffusion, clics, résultats) et ce que la plateforme en a reçu (leads rattachés
// par le lien de la publicité, rendez-vous, propositions, clients gagnés), sur une période. Lecture seule : rien ne
// part vers Meta. Sans compte connecté, le super admin voit le formulaire de connexion et la marche à suivre.
//
// Pas de tâche planifiée sur ce backend : l'écran relance lui-même un relevé quand le dernier a plus de 3 heures.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { currencyLabel } from '@/lib/format';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { byDay, customRange, CUSTOM_MAX_DAYS, groupBy, LEVELS, PERIODS, periodRange, rates, resultKind, sumRows, type Level, type Period, type ResultKind, type Totals } from '../../../supabase/functions/_shared/metaAds';
import { adLeads, costPer, dubaiDay, entityOf, type AdLead } from '@/lib/adLeads';
import { ADVISORY_ADS, type AdsHub } from './adsHub';
import { useAdEntities, useAdInsights, useAdReach, useDeleteMetaAccount, useMetaAccount, useRecentLeads, useSaveMetaAccount, useSyncMeta, type MetaAccount } from './adsApi';
import { askConfirm } from '@/components/common/ConfirmDialog';

const pill = 'rounded-full border px-2.5 py-1 text-xs transition';
const pillOn = 'border-primary bg-primary/10 text-primary';
const pillOff = 'text-muted-foreground hover:text-foreground';
const STALE_MS = 3 * 3_600_000;

const PERIOD_LABEL: Record<Period, string> = { '7d': '7 jours', '30d': '30 jours', '90d': '90 jours', month: 'Ce mois-ci', last_month: 'Mois dernier' };
const LEVEL_LABEL: Record<Level, string> = { campaign: 'Campagne', adset: 'Ensemble', ad: 'Publicité' };
const RESULT_LABEL: Record<ResultKind, string> = { schedule: 'Rendez-vous pris (Meta)', lead: 'Prospects (Meta)', contact: 'Contacts', message: 'Conversations', landing: 'Vues de la page', link: 'Clics sur le lien' };
const RESULT_SHORT: Record<ResultKind, string> = { schedule: 'rendez-vous', lead: 'prospects', contact: 'contacts', message: 'conversations', landing: 'vues de page', link: 'clics' };
const ERRORS: Record<string, string> = {
  token_invalid: 'Meta refuse le jeton (expiré ou révoqué) : il faut en coller un nouveau dans Réglages.',
  permission: 'Le jeton n’a pas le droit de lire ce compte publicitaire (droit ads_read manquant).',
  rate_limited: 'Meta limite les appels pour le moment : réessaie dans quelques minutes.',
  bad_account: 'Ce compte publicitaire est introuvable pour ce jeton.',
  bad_account_id: 'L’identifiant du compte publicitaire n’est pas valable (des chiffres, avec ou sans « act_ »).',
  token_required: 'Il faut coller un jeton d’accès.',
  meta_unreachable: 'Meta ne répond pas : réessaie plus tard.',
  super_admin_required: 'Seul un super admin peut changer le compte publicitaire.',
  generic: 'Le relevé a échoué.',
};
const reasonKey = (r: string | null | undefined) => { const k = (r ?? '').split(':')[0].trim(); return k in ERRORS ? k : 'generic'; };
const metaDetail = (e: unknown): string | undefined => (e && typeof e === 'object' && 'detail' in e && typeof (e as { detail: unknown }).detail === 'string' ? (e as { detail: string }).detail : undefined);

const todayDubai = () => dubaiDay(new Date().toISOString());
const dateFr = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
const dateTimeFr = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function useFormat(currency: string) {
  return useMemo(() => {
    const money = (n: number | null, digits = 2) => (n == null ? '—' : `${n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currencyLabel(currency)}`);
    const int = (n: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n);
    const pct = (n: number | null) => (n == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n));
    const dec = (n: number | null) => (n == null ? '—' : new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n));
    return { money, int, pct, dec };
  }, [currency]);
}

export function AdsPanel({ hub = ADVISORY_ADS }: { hub?: AdsHub }) {
  const navigate = useNavigate();
  const { isSuperAdmin } = useAuth();
  const today = todayDubai();
  const account = useMetaAccount(hub);
  const acc = account.data ?? null;
  const [period, setPeriod] = useState<Period | 'custom'>('30d');
  // Période personnalisée : la saisie (draft) et la dernière période lisible (custom), qui seule part aux requêtes.
  const [draft, setDraft] = useState<{ since: string; until: string }>({ since: '', until: '' });
  const [custom, setCustom] = useState<{ since: string; until: string } | null>(null);
  const [level, setLevel] = useState<Level>('campaign');
  const [editing, setEditing] = useState(false);
  const range = useMemo(() => (period === 'custom' && custom ? custom : periodRange(period === 'custom' ? '30d' : period, today)), [period, custom, today]);
  const pickCustom = () => { setDraft(range); setCustom(range); setPeriod('custom'); };
  const editCustom = (next: { since: string; until: string }) => { setDraft(next); const ok = customRange(next.since, next.until, today); if (ok) setCustom(ok); };
  const draftBad = period === 'custom' && customRange(draft.since, draft.until, today) === null;

  const insights = useAdInsights(range, acc?.id);
  const entities = useAdEntities(acc?.id);
  const leadsQ = useRecentLeads(hub, range.since, Boolean(acc));
  const reach = useAdReach(hub, range, Boolean(acc));
  const sync = useSyncMeta(hub);

  // Relevé automatique à l'ouverture quand le dernier a plus de 3 heures (une fois par affichage).
  const autoSynced = useRef(false);
  useEffect(() => {
    if (!acc || autoSynced.current || acc.status === 'reauth_required') return;
    if (acc.last_sync_at && Date.now() - new Date(acc.last_sync_at).getTime() < STALE_MS) return;
    autoSynced.current = true;
    sync.mutate();
  }, [acc, sync]);

  const rows = useMemo(() => insights.data ?? [], [insights.data]);
  const currency = acc?.currency || rows.find((r) => r.currency)?.currency || 'AED';
  const fmt = useFormat(currency);
  const totals = useMemo(() => sumRows(rows), [rows]);
  const r = rates(totals);
  const kind = resultKind(totals) ?? undefined;
  const groups = useMemo(() => groupBy(rows, level), [rows, level]);
  const days = useMemo(() => byDay(rows, range), [rows, range]);
  const peak = Math.max(0, ...days.map((d) => d.spend));
  const freq = (id: string): number | null => reach.data?.[`${level}:${id}`]?.frequency ?? null;
  // En tête : seulement quand une seule campagne a tourné. La répétition ne s'additionne pas d'une campagne à l'autre.
  const campaignIds = useMemo(() => [...new Set(rows.map((x) => x.campaign_id))], [rows]);
  const mainFreq = campaignIds.length === 1 ? reach.data?.[`campaign:${campaignIds[0]}`]?.frequency ?? null : null;

  const { matched, unmatched } = useMemo(() => adLeads(leadsQ.data ?? [], entities.data?.campaign ?? [], range), [leadsQ.data, entities.data, range]);
  const funnel = hub.funnel(matched);
  // Leads par entité du niveau affiché (campagne, ensemble ou publicité), par le marqueur du lien.
  const leadsBy = useMemo(() => {
    const m = new Map<string, AdLead[]>();
    const list = entities.data?.[level] ?? [];
    for (const l of matched) { const id = entityOf(l, list); if (id) m.set(id, [...(m.get(id) ?? []), l]); }
    return m;
  }, [matched, entities.data, level]);
  const unplaced = matched.length - [...leadsBy.values()].reduce((s, x) => s + x.length, 0);
  const nameOf = (l: AdLead) => {
    for (const lv of ['ad', 'adset', 'campaign'] as Level[]) { const list = entities.data?.[lv] ?? []; const id = entityOf(l, list); if (id) return list.find((e) => e.id === id)?.name ?? id; }
    return null;
  };

  const header = (
    <div>
      <span className="eyebrow">{hub.group}</span>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Publicités</h1>
      <p className="text-sm text-muted-foreground">{hub.intro}</p>
    </div>
  );

  if (account.isLoading) return <>{header}<p className="text-sm text-muted-foreground">Chargement…</p></>;
  if (account.error) return <>{header}<p className="text-sm text-destructive">Lecture du compte publicitaire impossible : {(account.error as Error).message}</p></>;
  if (!acc || editing) return <>{header}<ConnectCard hub={hub} account={acc} canEdit={isSuperAdmin} onDone={() => setEditing(false)} /></>;

  const rangeLabel = `${dateFr(range.since)} – ${dateFr(range.until)}`;
  const failed = acc.status === 'reauth_required' || acc.status === 'error';
  const tiles: { label: string; value: string; sub?: string }[] = [
    { label: 'Montant dépensé', value: fmt.money(totals.spend) },
    { label: 'Impressions', value: fmt.int(totals.impressions), sub: [mainFreq == null ? null : `Répétition ${fmt.dec(mainFreq)}`, r.cpm == null ? null : `CPM ${fmt.money(r.cpm)}`].filter(Boolean).join('\n') || undefined },
    { label: 'Clics sur un lien', value: fmt.int(totals.link_clicks), sub: `CTR ${fmt.pct(r.ctr)}` },
    { label: 'Coût par clic', value: fmt.money(r.cpc) },
    { label: r.result ? RESULT_LABEL[r.result.kind] : 'Résultats (Meta)', value: r.result ? fmt.int(r.result.value) : '—', sub: r.costPerResult == null ? undefined : `${fmt.money(r.costPerResult)} l’unité` },
  ];
  const steps: { label: string; n: number }[] = [
    { label: 'Leads', n: funnel.leads },
    { label: 'Rendez-vous pris', n: funnel.booked },
    { label: 'Rendez-vous faits', n: funnel.met },
    { label: hub.proposed, n: funnel.proposed },
    { label: 'Clients gagnés', n: funnel.won },
  ];
  const syncNow = () => sync.mutate(undefined, {
    onSuccess: (x) => toast.success(`Relevé fait : ${x.rows ?? 0} ligne${(x.rows ?? 0) > 1 ? 's' : ''} mise${(x.rows ?? 0) > 1 ? 's' : ''} à jour.`),
    onError: (e) => toast.error(ERRORS[reasonKey((e as Error).message)], { description: metaDetail(e) }),
  });

  return (
    <>
      {header}
      <div className="surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-medium truncate">{acc.name ?? `act_${acc.ad_account_id}`}</div>
            <div className="text-xs text-muted-foreground">
              {acc.last_sync_at ? `Relevé le ${dateTimeFr(acc.last_sync_at)}` : 'Jamais relevé'}
              {acc.campaign_filter ? ` · campagnes dont le nom contient « ${acc.campaign_filter} »` : ' · toutes les campagnes du compte'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg text-xs" disabled={sync.isPending} onClick={syncNow}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${sync.isPending ? 'animate-spin' : ''}`} />{sync.isPending ? 'Relevé en cours…' : 'Relever maintenant'}</Button>
            {isSuperAdmin && <Button type="button" variant="ghost" size="sm" className="h-8 rounded-lg text-xs text-muted-foreground" onClick={() => setEditing(true)}>Réglages</Button>}
          </div>
        </div>
        {failed && <p className="rounded-lg bg-destructive/10 text-destructive px-3 py-2 text-sm">{ERRORS[reasonKey(acc.last_error)]}{acc.last_error?.includes(':') ? <span className="block text-xs opacity-80 mt-0.5">{acc.last_error.split(':').slice(1).join(':').trim()}</span> : null}</p>}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Période">
          {PERIODS.map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)} className={`${pill} ${period === p ? pillOn : pillOff}`}>{PERIOD_LABEL[p]}</button>)}
          <button type="button" aria-pressed={period === 'custom'} onClick={pickCustom} className={`${pill} ${period === 'custom' ? pillOn : pillOff}`}>Personnalisée</button>
          {period !== 'custom' && <span className="text-xs text-muted-foreground ml-1">{rangeLabel}</span>}
        </div>
        {period === 'custom' && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-xs text-muted-foreground">Du
                <Input type="date" className="h-8 w-36 text-sm text-foreground" value={draft.since} max={draft.until || today} onChange={(e) => editCustom({ ...draft, since: e.target.value })} />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">Au
                <Input type="date" className="h-8 w-36 text-sm text-foreground" value={draft.until} min={draft.since || undefined} max={today} onChange={(e) => editCustom({ ...draft, until: e.target.value })} />
              </label>
            </div>
            {draftBad && <p className="text-xs text-warn">Période illisible (début après la fin, ou plus de {CUSTOM_MAX_DAYS} jours) : les chiffres restent ceux de la dernière période valable.</p>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {tiles.map((x, i) => (
          <div key={x.label} className={`surface p-4 min-w-0 ${i === 0 ? 'col-span-2 md:col-span-1' : ''}`}>
            <div className="text-xs text-muted-foreground truncate">{x.label}</div>
            <div className="mt-1 text-xl font-semibold num truncate">{insights.isLoading ? '…' : x.value}</div>
            {x.sub && <div className="mt-0.5 text-xs text-muted-foreground whitespace-pre-line">{x.sub}</div>}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-4">
        <section className="surface p-4 min-w-0">
          <h2 className="eyebrow">Dépense par jour</h2>
          {peak > 0 ? (
            <>
              <div className="mt-3 flex items-end gap-px h-28" role="img" aria-label="Dépense par jour">
                {days.map((d) => <div key={d.day} title={`${dateFr(d.day)} · ${fmt.money(d.spend)}`} className="flex-1 min-w-0 rounded-t-sm bg-primary/70 hover:bg-primary" style={{ height: `${Math.max(d.spend ? 4 : 1, (d.spend / peak) * 100)}%` }} />)}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>{dateFr(range.since)}</span><span>Pic : {fmt.money(peak)}</span><span>{dateFr(range.until)}</span></div>
            </>
          ) : insights.error
            ? <p className="mt-2 text-sm text-destructive">Dépenses non chargées : {(insights.error as Error).message ?? String(insights.error)}</p>
            : <p className="mt-2 text-sm text-muted-foreground">{insights.isLoading ? 'Chargement…' : 'Aucune dépense sur la période.'}</p>}
        </section>

        <section className="surface p-4 min-w-0">
          <h2 className="eyebrow">Ce que la plateforme a reçu</h2>
          <ul className="mt-3 space-y-2">
            {steps.map((s) => (
              <li key={s.label} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 text-sm">
                <div className="min-w-0">
                  <div className="flex justify-between gap-2"><span className="truncate">{s.label}</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full rounded-full bg-primary/70" style={{ width: `${funnel.leads ? (s.n / funnel.leads) * 100 : 0}%` }} /></div>
                </div>
                <span className="num font-semibold w-8 text-right">{leadsQ.isLoading ? '…' : s.n}</span>
                <span className="num text-xs text-muted-foreground w-28 text-right">{costPer(totals.spend, s.n) == null ? '—' : `${fmt.money(costPer(totals.spend, s.n), 0)} / u.`}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Leads créés sur la période dont le lien de la publicité porte une campagne suivie. L’étape est celle d’aujourd’hui{hub.key === 'advisory' ? ' ; un lead perdu ne garde que son rendez-vous' : ''}.
            {funnel.lost ? ` ${funnel.lost} perdu${funnel.lost > 1 ? 's' : ''}.` : ''}
            {unmatched.length ? ` ${unmatched.length} autre${unmatched.length > 1 ? 's' : ''} lead${unmatched.length > 1 ? 's' : ''} venu${unmatched.length > 1 ? 's' : ''} de Meta sans campagne suivie (autre bureau ou lien sans marqueur), non comptés.` : ''}
          </p>
        </section>
      </div>

      <section className="surface min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-2">
          <h2 className="eyebrow">Détail</h2>
          <div className="flex flex-wrap gap-1.5">{LEVELS.map((l) => <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)} className={`${pill} ${level === l ? pillOn : pillOff}`}>{LEVEL_LABEL[l]}</button>)}</div>
        </div>
        {insights.isLoading ? <p className="px-4 pb-4 text-sm text-muted-foreground">Chargement…</p> : !groups.length ? <p className="px-4 pb-4 text-sm text-muted-foreground">Aucune publicité suivie n’a tourné sur la période.</p> : (
          <>
            <ul className="md:hidden divide-y border-t">
              {groups.map((g) => <li key={g.id} className="px-4 py-3"><GroupCard name={g.name} parent={g.parent} totals={g.totals} kind={kind} frequency={freq(g.id)} leads={leadsBy.get(g.id)?.length ?? 0} currency={currency} /></li>)}
            </ul>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-muted-foreground border-y">
                  <th className="py-2.5 px-4 font-medium">{LEVEL_LABEL[level]}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{kind ? RESULT_LABEL[kind] : 'Résultats (Meta)'}</th>
                  <th className="py-2.5 px-3 font-medium text-right">Coût par résultat</th>
                  <th className="py-2.5 px-3 font-medium text-right">Leads reçus</th>
                  <th className="py-2.5 px-3 font-medium text-right">Coût par lead</th>
                  <th className="py-2.5 px-3 font-medium text-right">Montant dépensé</th>
                  <th className="py-2.5 px-3 font-medium text-right">Impressions</th>
                  <th className="py-2.5 px-3 font-medium text-right">Répétition</th>
                  <th className="py-2.5 px-3 font-medium text-right">CPM</th>
                  <th className="py-2.5 px-3 font-medium text-right">Clics sur un lien</th>
                  <th className="py-2.5 px-3 font-medium text-right">CPC</th>
                  <th className="py-2.5 px-4 font-medium text-right">CTR</th>
                </tr></thead>
                <tbody>
                  {groups.map((g) => { const x = rates(g.totals, kind); const n = leadsBy.get(g.id)?.length ?? 0; return (
                    <tr key={g.id} className="border-b last:border-b-0">
                      <td className="py-2.5 px-4 max-w-[22rem]"><div className="truncate font-medium" title={g.name}>{g.name}</div>{g.parent && <div className="truncate text-xs text-muted-foreground">{g.parent}</div>}</td>
                      <td className="py-2.5 px-3 text-right num">{x.result ? fmt.int(x.result.value) : '—'}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.money(x.costPerResult)}</td>
                      <td className="py-2.5 px-3 text-right num font-medium">{n || '—'}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.money(costPer(g.totals.spend, n))}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.money(g.totals.spend)}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.int(g.totals.impressions)}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.dec(freq(g.id))}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.money(x.cpm)}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.int(g.totals.link_clicks)}</td>
                      <td className="py-2.5 px-3 text-right num">{fmt.money(x.cpc)}</td>
                      <td className="py-2.5 px-4 text-right num">{fmt.pct(x.ctr)}</td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
            {reach.error && <p className="px-4 py-2 border-t text-[11px] text-warn">Répétition non lue : {ERRORS[reasonKey((reach.error as Error).message)]}</p>}
            {unplaced > 0 && <p className="px-4 py-2 border-t text-[11px] text-muted-foreground">{unplaced} lead{unplaced > 1 ? 's' : ''} de la période sans marqueur à ce niveau (le lien ne porte que la campagne, ou une publicité qui n’a pas tourné sur la période).</p>}
          </>
        )}
      </section>

      <section className="surface min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-2">
          <h2 className="eyebrow">Leads venus des publicités</h2>
          <Button type="button" variant="ghost" size="sm" className="h-8 rounded-lg text-xs" onClick={() => navigate(hub.leadsPath)}>Ouvrir le suivi des leads</Button>
        </div>
        {leadsQ.isLoading ? <p className="px-4 pb-4 text-sm text-muted-foreground">Chargement…</p> : leadsQ.error ? <p className="px-4 pb-4 text-sm text-destructive">Leads non chargés : {(leadsQ.error as Error).message ?? String(leadsQ.error)}</p> : !matched.length ? <p className="px-4 pb-4 text-sm text-muted-foreground">Aucun lead rattaché aux campagnes suivies sur la période.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground border-y">
                <th className="py-2.5 px-4 font-medium">Lead</th><th className="py-2.5 px-3 font-medium">Arrivé le</th><th className="py-2.5 px-3 font-medium">Étape</th><th className="py-2.5 px-4 font-medium">Publicité</th>
              </tr></thead>
              <tbody>
                {matched.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0">
                    <td className="py-2.5 px-4 max-w-[18rem]"><div className="truncate font-medium">{l.name || l.email || '—'}</div><div className="truncate text-xs text-muted-foreground">{l.company || l.email}</div></td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{dateFr(dubaiDay(l.created_at))}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{hub.stageLabel(l.stage)}</td>
                    <td className="py-2.5 px-4 max-w-[22rem] truncate text-muted-foreground">{nameOf(l) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-xs text-muted-foreground">Montants dans la devise du compte publicitaire ({currency}). « N jours » = N jours complets, aujourd’hui exclu, comme dans le gestionnaire de Meta ; Meta corrige ses chiffres pendant quelques jours, chaque relevé reprend la semaine passée.</p>
    </>
  );
}

function GroupCard({ name, parent, totals, kind, frequency, leads, currency }: { name: string; parent: string | null; totals: Totals; kind?: ResultKind; frequency: number | null; leads: number; currency: string }) {
  const fmt = useFormat(currency);
  const x = rates(totals, kind);
  return (
    <>
      <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-medium">{name}</span><span className="shrink-0 num text-sm">{fmt.money(totals.spend)}</span></div>
      {parent && <div className="truncate text-xs text-muted-foreground">{parent}</div>}
      <div className="mt-1 text-xs text-muted-foreground">
        {[x.result ? `${fmt.int(x.result.value)} ${RESULT_SHORT[x.result.kind]}${x.costPerResult == null ? '' : ` (${fmt.money(x.costPerResult)} l’unité)`}` : null, `${leads} lead${leads > 1 ? 's' : ''} reçu${leads > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}
      </div>
      <div className="text-xs text-muted-foreground">
        {[`${fmt.int(totals.impressions)} impressions`, frequency == null ? null : `répétition ${fmt.dec(frequency)}`, x.cpm == null ? null : `CPM ${fmt.money(x.cpm)}`].filter(Boolean).join(' · ')}
      </div>
      <div className="text-xs text-muted-foreground">
        {[`${fmt.int(totals.link_clicks)} clics`, x.cpc == null ? null : `CPC ${fmt.money(x.cpc)}`, `CTR ${fmt.pct(x.ctr)}`].filter(Boolean).join(' · ')}
      </div>
    </>
  );
}

function ConnectCard({ hub, account, canEdit, onDone }: { hub: AdsHub; account: MetaAccount | null; canEdit: boolean; onDone: () => void }) {
  const save = useSaveMetaAccount(hub);
  const remove = useDeleteMetaAccount(hub);
  const [f, setF] = useState({ ad_account_id: account?.ad_account_id ?? '', access_token: '', campaign_filter: account?.campaign_filter ?? hub.filter });
  if (!canEdit) return <p className="surface p-6 text-sm text-muted-foreground">Le compte publicitaire n’est pas encore connecté. Un super admin le fait depuis cet écran.</p>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(f, {
      onSuccess: (x) => { toast.success(`Compte connecté${x.name ? ` : ${x.name}` : ''}. Premier relevé fait.`); onDone(); },
      onError: (err) => toast.error(ERRORS[reasonKey((err as Error).message)], { description: metaDetail(err), duration: 15000 }),
    });
  };
  const inputCls = 'h-10 rounded-lg bg-card';
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl">
      <form onSubmit={submit} className="surface p-5 space-y-3 min-w-0">
        <h2 className="text-base font-semibold">{account ? 'Réglages du compte publicitaire' : 'Connecter le compte publicitaire Meta'}</h2>
        <div className="space-y-1.5"><Label htmlFor="ma_id" className="text-xs text-muted-foreground">Identifiant du compte publicitaire</Label>
          <Input id="ma_id" className={inputCls} inputMode="numeric" autoComplete="off" required value={f.ad_account_id} onChange={(e) => setF({ ...f, ad_account_id: e.target.value })} placeholder="act_1234567890 ou 1234567890" /></div>
        <div className="space-y-1.5"><Label htmlFor="ma_token" className="text-xs text-muted-foreground">Jeton d’accès</Label>
          <Input id="ma_token" type="password" className={inputCls} autoComplete="off" required={!account && hub.key === 'advisory'} value={f.access_token} onChange={(e) => setF({ ...f, access_token: e.target.value })} placeholder={account ? 'Laisser vide pour garder le jeton actuel' : hub.key === 'advisory' ? '' : 'Laisser vide si c’est le compte déjà suivi par Advisory'} />
          <p className="text-[11px] text-muted-foreground">Rangé côté serveur, jamais relu par le navigateur. Le même jeton que celui du hub Portugal convient s’il a accès au compte.</p></div>
        <div className="space-y-1.5"><Label htmlFor="ma_filter" className="text-xs text-muted-foreground">Campagnes suivies (le nom contient…)</Label>
          <Input id="ma_filter" className={inputCls} autoComplete="off" value={f.campaign_filter} onChange={(e) => setF({ ...f, campaign_filter: e.target.value })} placeholder={hub.filter} />
          <p className="text-[11px] text-muted-foreground">Fragments séparés par des virgules, sans casse ni accents. Vide = toutes les campagnes du compte, y compris celles des autres bureaux.</p></div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex gap-2">
            {account && <Button type="button" variant="outline" className="rounded-lg" onClick={onDone}>Annuler</Button>}
            {account && <Button type="button" variant="ghost" className="rounded-lg text-muted-foreground hover:text-destructive" disabled={remove.isPending}
              onClick={async () => { if (await askConfirm({ title: 'Retirer le compte publicitaire ?', description: 'Ses statistiques relevées sont retirées de la plateforme. Rien n’est supprimé chez Meta.', confirmLabel: 'Retirer le compte', danger: true })) remove.mutate(undefined, { onSuccess: () => { toast.success('Compte retiré.'); onDone(); }, onError: () => toast.error(ERRORS.generic) }); }}>Retirer le compte</Button>}
          </div>
          <Button type="submit" className="rounded-lg" disabled={save.isPending}>{save.isPending ? 'Vérification auprès de Meta…' : 'Enregistrer'}</Button>
        </div>
      </form>
      <section className="surface p-5 min-w-0">
        <h2 className="eyebrow">Marche à suivre</h2>
        <ol className="mt-2 space-y-2 text-sm list-decimal pl-5">
          <li>Dans le Business Manager de Meta, ouvrir Paramètres de l’entreprise → Comptes publicitaires, et copier l’identifiant du compte « Daftime Advisory ».</li>
          <li>Paramètres de l’entreprise → Utilisateurs système : choisir (ou créer) un utilisateur système et lui donner le compte publicitaire en lecture.</li>
          <li>« Générer un jeton » pour l’application de l’entreprise, avec le droit <span className="font-mono text-xs">ads_read</span>, sans date d’expiration.</li>
          <li>Coller l’identifiant et le jeton ici. La plateforme les essaie auprès de Meta avant de les garder, puis fait le premier relevé (90 jours).</li>
        </ol>
        <p className="mt-3 text-xs text-muted-foreground">Lecture seule : la plateforme ne crée, ne modifie ni ne met en pause aucune publicité.</p>
      </section>
    </div>
  );
}
