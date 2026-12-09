// Sources CONNECTÉES d'un dossier : état des connexions + bouton pour en brancher une, rangées par famille (banques en
// direct, logiciels comptables, caisses, boutiques). Noms, familles et guides : src/lib/connectorCatalog.ts ; le lien
// « Guide » de chaque carte ouvre la marche à suivre (ConnectorGuide), côté cabinet et côté client.
// Par Nango (le jeton OAuth ne transite jamais par nous ; le webhook nango-webhook enregistre la connexion à la fin du
// parcours) ou en DIRECT pour les sources absentes de Nango (Foodics : jeton dans Supabase Vault, parcours sur les pages
// /connect/foodics ; Airwallex : clé API en lecture seule ou compte relié en OAuth ; Loyverse : jeton collé par le
// restaurant). Banques des Émirats (Lean) et de Hong Kong (Finverse) : cartes à part, plusieurs banques par dossier.
import { useCallback, useEffect, useState } from 'react';
import Nango from '@nangohq/frontend';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { startFoodicsConnect } from '@/lib/foodicsConnect';
import { startAirwallexConnect } from '@/lib/airwallexConnect';
import { startCloudbedsConnect } from '@/lib/cloudbedsConnect';
import { LOYVERSE_TOKEN_PAGE } from '@/lib/loyverse';
import { LeanBankCard, type LeanConn } from '@/components/generic/LeanBankCard';
import { FinverseBankCard } from '@/components/generic/FinverseBankCard';
import { ConnectorGuide } from '@/components/generic/ConnectorGuide';
import { CONNECTORS, KIND_LABELS, KIND_ORDER, connectorTitle, type ConnectorDoc } from '@/lib/connectorCatalog';
import { askConfirm } from '@/components/common/ConfirmDialog';

type Conn = LeanConn & { updated_at?: string | null };
// Le NOM, la famille et le guide de chaque connexion viennent du catalogue (src/lib/connectorCatalog.ts) ; ici, seulement
// son comportement. sync : fonction appelée par « Synchroniser » (défaut `${key}-sync`) ; body : champs ajoutés à l'appel ;
// direct : branchement hors Nango (page de l'éditeur, puis retour sur /connect/<key>/callback).
// grant : la source donne accès depuis SON portail (Eats365) ; l'équipe rattache ensuite le restaurant au dossier.
// token : le restaurant crée un jeton dans son logiciel et le colle ici (Loyverse) ; il est gardé chiffré côté serveur.
// bank : banque en direct (Airwallex) ; removable : bouton « Délier » (mouvements, ventes et soldes lus retirés du dossier).
type Behaviour = { sync?: string; body?: Record<string, unknown>; direct?: boolean; grant?: boolean; token?: boolean; bank?: boolean; removable?: boolean };
type Provider = Behaviour & { key: string; short: string; doc: ConnectorDoc };
const BANK_VIA_ACCOUNTING = { sync: 'accounting-bank-sync' };
const BEHAVIOUR: Record<string, Behaviour> = {
  lean: { direct: true },
  finverse: { direct: true },
  airwallex: { direct: true, bank: true, removable: true, token: true },
  xero: { ...BANK_VIA_ACCOUNTING, body: { provider: 'xero' } },
  quickbooks: { ...BANK_VIA_ACCOUNTING, body: { provider: 'quickbooks' } },
  'zoho-books': { ...BANK_VIA_ACCOUNTING, body: { provider: 'zoho-books' } },
  foodics: { direct: true },
  eats365: { direct: true, grant: true },
  loyverse: { direct: true, token: true },
  cloudbeds: { direct: true, removable: true },
};
const PROVIDERS: Provider[] = CONNECTORS.map((c) => ({ key: c.key, short: c.short, doc: c, ...(BEHAVIOUR[c.key] ?? {}) }));
type Pending = { id: string; provider: string; shop: string | null; nango_connection_id: string; created_at: string };
const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'connectée', cls: 'bg-good/15 text-good' },
  pending: { label: 'en attente', cls: 'bg-warn/15 text-warn' },
  error: { label: 'erreur', cls: 'bg-bad/15 text-bad' },
  revoked: { label: 'révoquée', cls: 'bg-muted text-muted-foreground' },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

// Contrôle de lecture des tickets d'une caisse lue ticket par ticket (Eats365, Loyverse), gardé mois par mois sur la
// connexion (meta.read_checks) à chaque synchro. Cohérence d'une pièce : le total de chaque ticket doit se recouper avec
// CA net + taxes (+ arrondi, + pourboires). Équipe seulement.
type MonthCheck = { lus: number; ecarts: number; sans_lignes: number; exemples: string[] };
const monthName = (p: string) => new Date(`${p.slice(0, 7)}-15T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Sites d'une caisse qui en gère plusieurs sous un même compte (constat C9). Loyverse : l'équipe choisit les magasins
// du dossier (tous par défaut) ; la lecture repart du début pour ranger chaque reçu sous son magasin. Foodics : le
// rapport de ventes additionne toutes les branches (pas de filtre par branche) : on le dit tel quel.
type Site = { id: string; name: string };
function PosSites({ provider, meta, clientMode, busy, onSave }: { provider: string; meta: Record<string, unknown> | null | undefined; clientMode: boolean; busy: boolean; onSave: (sites: string[] | null) => void }) {
  const list = (provider === 'loyverse' ? meta?.stores : meta?.branches) as Site[] | undefined;
  const sites = Array.isArray(list) ? list.filter((x) => x && x.id) : [];
  const chosen = Array.isArray(meta?.sites) ? (meta!.sites as string[]).filter((id) => sites.some((x) => x.id === id)) : [];
  const [draft, setDraft] = useState<string[] | null>(null);
  if (!sites.length) return null;
  const names = (ids: string[]) => sites.filter((x) => ids.includes(x.id)).map((x) => x.name).join(', ');
  if (provider === 'foodics') return sites.length === 1
    ? <span className="text-xs text-muted-foreground">Branche lue : {sites[0].name}</span>
    : <div className={`rounded-md border p-2 text-xs ${clientMode ? 'bg-muted/40' : 'border-warn/30 bg-warn/[0.07]'}`}>
        <p className={clientMode ? '' : 'font-medium text-warn'}>{sites.length} branches additionnées : {sites.map((x) => x.name).join(', ')}</p>
        {!clientMode && <p className="text-muted-foreground">Le rapport de ventes Foodics ne se lit pas branche par branche : le dossier reflète le groupe entier. Pour suivre une branche seule, il faut un compte Foodics à part.</p>}
      </div>;
  const all = chosen.length === 0 || chosen.length === sites.length;
  const label = all ? `tous (${sites.length}) : ${sites.map((x) => x.name).join(', ')}` : `${chosen.length} sur ${sites.length} : ${names(chosen)}`;
  if (clientMode || sites.length === 1) return <span className="text-xs text-muted-foreground">{sites.length === 1 ? `Magasin lu : ${sites[0].name}` : `Magasins lus : ${label}`}</span>;
  const cur = draft ?? (all ? sites.map((x) => x.id) : chosen);
  return (
    <details className="text-xs" open={draft !== null}>
      <summary className="cursor-pointer text-muted-foreground">Magasins lus : {label}</summary>
      <div className="mt-1 space-y-1 rounded-md border bg-muted/40 p-2">
        {sites.map((x) => (
          <label key={x.id} className="flex items-center gap-2">
            <input type="checkbox" checked={cur.includes(x.id)} onChange={(e) => setDraft(e.target.checked ? [...cur, x.id] : cur.filter((id) => id !== x.id))} />
            {x.name}
          </label>
        ))}
        <div className="flex items-center gap-2 pt-1">
          <Button size="sm" className="h-7" disabled={busy || draft === null || !cur.length}
            onClick={() => { const pick = cur.length === sites.length ? null : cur; setDraft(null); onSave(pick); }}>Enregistrer et relire</Button>
          {draft !== null && <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setDraft(null)}>Annuler</button>}
        </div>
        <p className="text-muted-foreground">Seuls les reçus des magasins cochés comptent dans les chiffres du dossier. Les 13 mois sont relus puis recalculés avec ce choix.</p>
      </div>
    </details>
  );
}

function TicketChecks({ provider, checks }: { provider: string; checks: Record<string, MonthCheck> | undefined }) {
  const months = Object.entries(checks ?? {}).filter(([, c]) => c && c.lus > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!months.length) return null;
  const tool = provider === 'loyverse' ? 'Loyverse' : 'Eats365';
  const total = months.reduce((n, [, c]) => n + c.lus, 0);
  const gaps = months.filter(([, c]) => c.ecarts > 0);
  const bare = months.reduce((n, [, c]) => n + (c.sans_lignes ?? 0), 0);
  const nature = `Contrôle de cohérence de chaque ticket (pièce ${tool}) : son total = CA net + taxes${provider === 'loyverse' ? ', et le CA net tiré des lignes = celui tiré des totaux' : ' (+ arrondi, + pourboires)'}.`;
  if (!gaps.length) return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">Tickets contrôlés : {total.toLocaleString('fr-FR')} sur {months.length} mois, tous cohérents{bare ? ` (${bare} sans détail de lignes, non vérifiables)` : ''}</summary>
      <p className="mt-1">{nature}</p>
    </details>
  );
  return (
    <div className="rounded-md border border-warn/30 bg-warn/[0.07] p-2 text-xs space-y-1">
      <p className="font-medium text-warn">Tickets à vérifier sur {gaps.length} mois — CA net de ces mois à confirmer</p>
      <p className="text-muted-foreground">{nature}</p>
      <ul className="space-y-0.5">
        {gaps.map(([p, c]) => (
          <li key={p}><span className="capitalize">{monthName(p)}</span> : {c.ecarts} ticket{c.ecarts > 1 ? 's' : ''} sur {c.lus.toLocaleString('fr-FR')} ne se recoupe{c.ecarts > 1 ? 'nt' : ''} pas{c.exemples.length ? <> (n° <span className="font-mono">{c.exemples.join(', ')}</span>{c.ecarts > c.exemples.length ? '…' : ''})</> : null}</li>
        ))}
      </ul>
      <p>À faire : ouvre ces tickets dans le back-office {tool} et compare leur total à leurs lignes (remise, service, taxe incluse). Tant que l'écart dure, le CA net de ces mois reste à confirmer ; la prochaine synchro refait le contrôle.</p>
    </div>
  );
}

export function ConnectorsPanel({ clientId, clientMode = false }: { clientId: string; clientMode?: boolean }) {
  // Espace client : seules les connexions que le client peut faire lui-même (celles qui ont un guide client).
  const providers = clientMode ? PROVIDERS.filter((p) => p.doc.guide.client) : PROVIDERS;
  const audience = clientMode ? 'client' : 'team';
  const groups = KIND_ORDER.map((k) => ({ kind: k, items: providers.filter((p) => p.doc.kind === k) })).filter((g) => g.items.length);
  const [conns, setConns] = useState<Conn[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  // Plusieurs organisations sur la connexion (compte de cabinet) : on demande laquelle correspond à ce dossier.
  const [choose, setChoose] = useState<{ provider: string; orgs: { id: string; name: string; disabled?: boolean }[] } | null>(null);
  // Eats365 : code à saisir par le restaurant dans son portail (« Production Token » de l'appli Daftime).
  const [grantInfo, setGrantInfo] = useState<{ configured: boolean; production_token: string | null } | null>(null);

  // Loyverse : formulaire où le restaurant colle son jeton d'accès.
  const [tokenFor, setTokenFor] = useState<string | null>(null);
  const [tokenValue, setTokenValue] = useState('');
  // Airwallex : identifiant de la clé API (Client ID), la clé elle-même est dans tokenValue.
  const [keyId, setKeyId] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const load = useCallback(async () => {
    const [{ data }, { data: pend }] = await Promise.all([
      supabase.from('src_connections' as never).select('provider, status, external_account_id, meta, last_synced_at, created_at, updated_at, last_error').eq('client_id', clientId),
      clientMode ? Promise.resolve({ data: [] }) // boutiques à rattacher : écran de l'équipe seulement
        : supabase.from('src_pending_connections' as never).select('id, provider, shop, nango_connection_id, created_at').order('created_at', { ascending: false }),
    ]);
    const list = (data ?? []) as Conn[];
    setConns(list);
    setPending((pend ?? []) as Pending[]);
    return list;
  }, [clientId, clientMode]);

  // Boutique installée DEPUIS Shopify (sans dossier) → rattachée à ce dossier.
  const attach = async (p: Pending) => {
    setBusy(`attach:${p.id}`); setMsg(null);
    try {
      const { data: ex } = await supabase.from('src_connections' as never).select('id').eq('client_id', clientId).eq('provider', p.provider).maybeSingle();
      const row = { client_id: clientId, provider: p.provider, nango_connection_id: p.nango_connection_id, external_account_id: p.shop, status: 'active', last_error: null };
      const { error } = ex
        ? await supabase.from('src_connections' as never).update(row as never).eq('id', (ex as { id: string }).id)
        : await supabase.from('src_connections' as never).insert(row as never);
      if (error) throw error;
      await supabase.from('src_pending_connections' as never).delete().eq('id', p.id);
      setMsg({ kind: 'ok', text: `${p.shop ?? 'Boutique'} rattachée à ce dossier. Tu peux synchroniser.` });
      await load();
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  };
  useEffect(() => { load(); }, [load]);

  const startDirect = async (provider: string) => {
    setBusy(provider); setMsg(null);
    const start = provider === 'airwallex' ? startAirwallexConnect : provider === 'cloudbeds' ? startCloudbedsConnect : startFoodicsConnect;
    try { await start(clientId, window.location.pathname + window.location.search); }
    catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null); }
  };

  const connect = async (provider: string) => {
    setBusy(provider); setMsg(null);
    // Eats365 : le restaurant a donné accès depuis son portail → on choisit lequel rattacher à ce dossier.
    if (PROVIDERS.find((x) => x.key === provider)?.grant) {
      try {
        const r = await invokeFn<{ restaurants?: { code: string; name: string; attached_to: string | null }[]; error?: string }>('eats365-connect', { action: 'list' });
        if (r?.error) throw new Error(r.error);
        const list = r?.restaurants ?? [];
        if (!list.length) {
          const i = await invokeFn<{ configured: boolean; production_token: string | null }>('eats365-connect', { action: 'info', client_id: clientId });
          setMsg({ kind: 'err', text: `Aucun restaurant n'a encore donné accès à Daftime. Le restaurant saisit ${i?.production_token ? `le code ${i.production_token}` : 'notre code'} dans son portail Eats365 (Integration → Developer Portal Application → Connect New App), puis reviens ici.` });
        } else setChoose({ provider, orgs: list.map((x) => ({ id: x.code, name: `${x.name}${x.name !== x.code ? ` (${x.code})` : ''}${x.attached_to ? ` · déjà sur ${x.attached_to}` : ''}`, disabled: !!x.attached_to })) });
      } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
      finally { setBusy(null); }
      return;
    }
    // Jeton collé par le restaurant (Loyverse) : on affiche le formulaire.
    if (PROVIDERS.find((x) => x.key === provider)?.token) { setTokenFor(provider); setTokenValue(''); setKeyId(''); setBusy(null); return; }
    // Hors Nango : on part chez l'éditeur ; le retour se fait sur /connect/<provider>/callback puis ici.
    if (PROVIDERS.find((x) => x.key === provider)?.direct) { await startDirect(provider); return; }
    try {
      const res = await invokeFn<{ token: string }>('nango-connect-session', { client_id: clientId, provider });
      if (!res?.token) throw new Error('Session Nango indisponible.');
      const ui = new Nango().openConnectUI({
        lang: 'fr',
        onEvent: (e) => {
          if (e.type === 'connect') {
            const since = Date.now() - 60_000; // marge pour un écart d'horloge avec la base
            if (clientMode) { setMsg({ kind: 'ok', text: 'Connexion établie. Récupération de tes comptes…' }); void syncWhenReady(provider, since); }
            else {
              setMsg({ kind: 'ok', text: 'Connexion établie. Elle apparaît ici dans quelques secondes.' });
              window.setTimeout(load, 2500); window.setTimeout(load, 8000);
            }
          } else if (e.type === 'error') setMsg({ kind: 'err', text: `Connexion refusée : ${e.payload.errorMessage}` });
          else if (e.type === 'close') setBusy(null);
        },
      });
      ui.setSessionToken(res.token);
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null);
    }
  };

  // Espace client : la connexion est enregistrée par le webhook Nango quelques secondes après la fenêtre ;
  // dès qu'elle est là, première lecture des comptes, pour que le client voie tout de suite le résultat.
  const syncWhenReady = async (provider: string, since: number) => {
    const p = PROVIDERS.find((x) => x.key === provider);
    for (let i = 0; i < 10 && p; i++) {
      await new Promise((ok) => window.setTimeout(ok, 2000));
      const c = (await load()).find((x) => x.provider === provider);
      if (c?.status === 'active' && new Date(c.updated_at ?? c.created_at).getTime() >= since) { await sync(p); return; }
    }
    setMsg({ kind: 'ok', text: 'Connexion établie. Tes comptes seront lus dans quelques minutes.' });
    await load();
  };

  // Loyverse : jeton vérifié chez Loyverse et rangé côté serveur, puis première lecture des reçus.
  // Airwallex : identifiant + clé API vérifiés chez Airwallex (lecture des soldes), puis première lecture du compte.
  const saveToken = async (p: Provider) => {
    setBusy(`token:${p.key}`); setMsg(null);
    try {
      const body = p.key === 'airwallex' ? { aw_client_id: keyId.trim(), api_key: tokenValue.trim() } : { token: tokenValue };
      const r = await invokeFn<{ ok?: boolean; merchant?: string; account?: string; stores?: string[]; error?: string }>(`${p.key}-connect`, { action: 'save', client_id: clientId, ...body });
      if (!r?.ok) throw new Error(r?.error ?? (p.key === 'airwallex' ? 'Clé refusée.' : 'Jeton refusé.'));
      setTokenFor(null); setTokenValue(''); setKeyId('');
      setMsg({ kind: 'ok', text: `${r.merchant ?? r.account ?? p.short} relié${r.stores?.length ? ` (${r.stores.join(', ')})` : ''}. ${p.bank ? 'Lecture des mouvements…' : 'Lecture des reçus…'}` });
      await load();
      await sync(p);
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null); }
  };

  const unlink = async (p: Provider) => {
    if (!(await askConfirm({ title: `Délier ${p.short} ?`, description: `${p.bank ? 'Ses mouvements et soldes lus' : p.doc.kind === 'pms' ? 'Ses journées et chiffres lus' : 'Ses ventes lues'} seront retirés du dossier.`, confirmLabel: 'Délier', danger: true }))) return;
    setBusy(`remove:${p.key}`); setMsg(null);
    try {
      const r = await invokeFn<{ ok?: boolean; error?: string }>(`${p.key}-connect`, { action: 'remove', client_id: clientId });
      if (!r?.ok) throw new Error(r?.error ?? 'Suppression refusée.');
      setMsg({ kind: 'ok', text: `${p.short} délié.` });
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); await load(); }
  };

  // Loyverse : magasins retenus pour le dossier (null = tous), puis relecture complète sous ce choix.
  const saveSites = async (p: Provider, sites: string[] | null) => {
    setBusy(`sites:${p.key}`); setMsg(null);
    try {
      const r = await invokeFn<{ ok?: boolean; error?: string }>(`${p.key}-connect`, { action: 'sites', client_id: clientId, sites });
      if (!r?.ok) throw new Error(r?.error ?? 'Choix refusé.');
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null); return; }
    setBusy(null);
    await sync(p);
  };

  const showGrant = async () => {
    try { setGrantInfo(await invokeFn<{ configured: boolean; production_token: string | null }>('eats365-connect', { action: 'info', client_id: clientId })); }
    catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
  };

  // Synchronisation (Shopify : ventes mensuelles → registre ; Pennylane, Xero, QuickBooks, Zoho Books : banque → registre).
  const sync = async (p: Provider, org?: string) => {
    const provider = p.key;
    setBusy(`sync:${provider}`); setMsg(null); setChoose(null);
    try {
      type SyncRes = { ok?: boolean; more?: boolean; read?: number; months?: string[]; facts?: number; error?: string; hint?: string; org?: string | null; choose?: { id: string; name: string }[]; sales_months?: string[]; warnings?: string[] };
      // Eats365 : rattachement du restaurant choisi, puis lecture par lots (« more » tant qu'il reste des ventes).
      if (p.grant && org) {
        const a = await invokeFn<{ ok?: boolean; restaurant?: string; error?: string }>('eats365-connect', { action: 'attach', client_id: clientId, restaurant_code: org });
        if (!a?.ok) throw new Error(a?.error ?? 'Rattachement refusé.');
        await load();
      }
      let r = await invokeFn<SyncRes>(p.sync ?? `${provider}-sync`, { client_id: clientId, ...(p.body ?? {}), ...(org && !p.grant ? { org } : {}) });
      const allMonths = new Set(r?.months ?? []); let read = r?.read ?? 0;
      for (let pass = 1; r?.more && !r?.error && pass < 40; pass++) {
        setMsg({ kind: 'ok', text: p.doc.kind === 'pms' ? `Lecture de l'hôtel… ${allMonths.size} mois lus, ça continue.` : `Lecture des ventes… ${read.toLocaleString('fr-FR')} tickets lus, ça continue.` });
        r = await invokeFn<SyncRes>(p.sync ?? `${provider}-sync`, { client_id: clientId });
        (r?.months ?? []).forEach((m) => allMonths.add(m)); read += r?.read ?? 0;
      }
      if (r && allMonths.size) r.months = [...allMonths].sort();
      if (r?.choose?.length) { setChoose({ provider, orgs: r.choose }); return; }
      if (r?.ok === false || r?.error) throw new Error(`${r.error}${r.hint ? ` — ${r.hint}` : ''}`);
      const ms = r?.months ?? [];
      const who = r?.org ? `${r.org} : ` : '';
      // Logiciel comptable : dit si les ventes du compte de résultat ont été lues (elles recoupent la caisse et la banque).
      const sales = r?.sales_months?.length ? ` ; ventes du compte de résultat lues sur ${r.sales_months.length} mois` : r?.warnings?.length ? ` ; ${r.warnings.find((w) => /ventes/.test(w)) ?? r.warnings[0]}` : '';
      setMsg({ kind: 'ok', text: clientMode
        ? `${who}c'est bon, ${p.bank ? 'ton compte est relié' : p.doc.kind === 'pms' ? 'ton hôtel est relié' : p.direct ? 'ta caisse est reliée' : 'tes comptes sont reliés'}${ms.length ? ` (${ms.length} mois récupérés)` : ''}. Ton conseiller s'en sert pour ton prochain rapport.`
        : who + (ms.length ? `${ms.length} mois synchronisés (${ms[0].slice(0, 7)} → ${ms[ms.length - 1].slice(0, 7)})${sales}. Relance la standardisation d'un mois pour l'utiliser.` : `synchronisé, rien de nouveau sur la période${sales}.`) });
      await load();
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  };

  return (
    <div>
      <div className="space-y-5">
      {groups.map((g) => (
      <section key={g.kind}>
        <div className="flex flex-wrap items-baseline gap-x-3 mb-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide">{KIND_LABELS[g.kind][audience]}</h3>
          <span className="text-xs text-muted-foreground">{KIND_LABELS[g.kind].hint}</span>
        </div>
      <ul className={`grid gap-3 sm:grid-cols-2 xl:grid-cols-3 ${clientMode ? '' : '2xl:grid-cols-4'}`}>
        {g.items.map((p) => {
          const title = connectorTitle(p.doc, audience);
          const hint = clientMode ? p.doc.clientHint ?? p.doc.hint : p.doc.hint;
          const guide = <ConnectorGuide provider={p.key} clientMode={clientMode} />;
          if (p.key === 'lean') return <LeanBankCard key={p.key} clientId={clientId} clientMode={clientMode} conns={conns.filter((x) => x.provider === 'lean')} title={title} hint={hint} guide={guide} onChanged={load} />;
          if (p.key === 'finverse') return <FinverseBankCard key={p.key} clientId={clientId} clientMode={clientMode} conns={conns.filter((x) => x.provider === 'finverse')} title={title} hint={hint} guide={guide} onChanged={load} />;
          const c = conns.find((x) => x.provider === p.key);
          const st = c ? (STATUS[c.status] ?? STATUS.pending) : null;
          return (
            <li key={p.key} className={`border rounded-lg p-3 flex flex-col gap-1.5 text-sm ${c?.status === 'active' ? 'bg-good/[0.03] border-good/30' : 'bg-background'}`}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">{title}</span>
                <span className="flex flex-1 items-center gap-2 whitespace-nowrap">
                  <span className={`text-xs px-1.5 py-0.5 rounded whitespace-nowrap ${st ? st.cls : 'bg-muted text-muted-foreground'}`}>{st ? st.label : 'non connectée'}</span>
                  {guide}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">{hint}</span>
              {c && <span className="text-xs text-muted-foreground">{clientMode ? 'reliée' : 'depuis'} le {when(c.created_at)} · {clientMode ? 'dernière lecture' : 'dernière synchro'} {when(c.last_synced_at)}</span>}
              {c?.last_error && <span className="text-xs text-destructive break-words">{clientMode ? 'Un souci de lecture : ton conseiller est prévenu.' : c.last_error}</span>}
              {c && (p.key === 'loyverse' || p.key === 'foodics') && <PosSites provider={p.key} meta={c.meta as Record<string, unknown> | null} clientMode={clientMode} busy={!!busy} onSave={(sites) => void saveSites(p, sites)} />}
              {c && !clientMode && (p.key === 'eats365' || p.key === 'loyverse') && <TicketChecks provider={p.key} checks={(c.meta as { read_checks?: Record<string, MonthCheck> } | null)?.read_checks} />}
              {clientMode && p.grant && grantInfo && !c && (
                <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-1">
                  {grantInfo.production_token ? <>
                    <p>1. Ouvre ton portail Eats365 (Merchant Portal), menu <b>Integration</b> → <b>Developer Portal Application</b> → <b>Connect New App</b>.</p>
                    <p>2. Saisis ce code : <span className="font-mono font-semibold select-all">{grantInfo.production_token}</span>, vérifie que seule la lecture des ventes est demandée, puis <b>Confirm</b>.</p>
                    <p>3. Préviens ton conseiller : il relie ton restaurant à ton espace.</p>
                  </> : <p>Ton conseiller t'envoie le code à saisir dans ton portail Eats365.</p>}
                </div>
              )}
              {tokenFor === p.key && p.key === 'airwallex' && (
                <form className="rounded-md border bg-muted/40 p-2 text-xs space-y-1.5" onSubmit={(e) => { e.preventDefault(); void saveToken(p); }}>
                  <p>1. {clientMode ? 'Dans ton' : 'Dans le'} compte Airwallex : <b>Settings → Developer → API keys</b>, crée une clé <b>restreinte (scoped)</b> nommée « Daftime ».</p>
                  <p>2. Coche seulement <b>Read</b> sur <b>Balances</b>, rien en Write. Jamais une clé « admin » : elle permettrait de payer et de virer.</p>
                  <p>3. Colle ici l'identifiant (Client ID) et la clé :</p>
                  <input value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Client ID"
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-xs" />
                  <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} type="password" autoComplete="new-password" spellCheck={false} placeholder="Clé API"
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-xs" />
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" className="h-7" disabled={!!busy || !keyId.trim() || tokenValue.trim().length < 20}>
                      {busy === `token:${p.key}` ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Vérification…</> : 'Relier'}
                    </Button>
                    <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setTokenFor(null)}>Annuler</button>
                    <button type="button" className="ml-auto text-xs text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => { setTokenFor(null); void startDirect(p.key); }}>Autoriser chez Airwallex (partenaire)</button>
                  </div>
                  <p className="text-xs text-muted-foreground">La clé est vérifiée auprès d'Airwallex puis gardée chiffrée : elle ne sert qu'à lire les mouvements et les soldes. {clientMode ? 'Tu peux' : 'Le client peut'} la supprimer à tout moment dans Airwallex pour couper l'accès.</p>
                </form>
              )}
              {tokenFor === p.key && p.key !== 'airwallex' && (
                <form className="rounded-md border bg-muted/40 p-2 text-xs space-y-1.5" onSubmit={(e) => { e.preventDefault(); void saveToken(p); }}>
                  <p>1. {clientMode ? 'Dans ton' : 'Dans le'} back-office Loyverse : <a href={LOYVERSE_TOKEN_PAGE} target="_blank" rel="noreferrer" className="underline">Paramètres → Intégrations → Jetons d'accès</a>, bouton <b>+ Ajouter un jeton</b>, nom « Daftime », sans date d'expiration.</p>
                  <p>2. Copie le jeton et colle-le ici :</p>
                  <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Jeton d'accès Loyverse"
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-xs" />
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" className="h-7" disabled={!!busy || tokenValue.trim().length < 20}>
                      {busy === `token:${p.key}` ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Vérification…</> : 'Relier'}
                    </Button>
                    <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setTokenFor(null)}>Annuler</button>
                  </div>
                  <p className="text-xs text-muted-foreground">Le jeton est vérifié auprès de Loyverse puis gardé chiffré : il ne sert qu'à lire les reçus. {clientMode ? 'Tu peux' : 'Le restaurant peut'} le supprimer à tout moment dans Loyverse pour couper l'accès.</p>
                </form>
              )}
              {choose?.provider === p.key && (
                <div className="rounded-md border border-warn/30 bg-warn/[0.04] p-2 flex flex-col gap-1.5">
                  <span className="text-xs">{p.grant ? 'Restaurants qui ont donné accès à Daftime. Lequel est celui de ce dossier ?' : clientMode ? 'Ton compte donne accès à plusieurs entreprises. Laquelle est la tienne ?' : 'Ce compte donne accès à plusieurs organisations. Laquelle est celle de ce dossier ?'}</span>
                  {choose.orgs.map((o) => (
                    <Button key={o.id} size="sm" variant="outline" className="h-7 justify-start" disabled={!!busy || o.disabled} onClick={() => sync(p, o.id)}>{o.name}</Button>
                  ))}
                  <span className="text-xs text-muted-foreground">{p.grant ? 'Le restaurant est rattaché à ce dossier ; ses ventes sont ensuite lues à chaque synchro.' : clientMode ? 'Ton choix est gardé. Pour en changer, clique sur Reconnecter.' : 'Le choix est gardé pour les prochaines synchros. Pour en changer, reconnecte la source.'}</span>
                </div>
              )}
              <div className="mt-auto pt-1.5 flex items-center gap-2">
                {c?.status === 'active' && !clientMode && (
                  <Button size="sm" className="h-7" disabled={!!busy} onClick={() => sync(p)}>
                    {busy === `sync:${p.key}` ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Synchro…</> : 'Synchroniser'}
                  </Button>
                )}
                {clientMode && p.grant ? (!c && (
                  <Button size="sm" variant="outline" className="h-7" disabled={!!busy} onClick={showGrant}>Comment donner l'accès</Button>
                )) : tokenFor === p.key ? null : (
                  <Button size="sm" variant="outline" className="h-7" disabled={!!busy} onClick={() => connect(p.key)}>
                    {busy === p.key ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Connexion…</> : c ? (p.grant ? 'Changer de restaurant' : p.key === 'airwallex' ? 'Changer de clé' : p.token ? 'Changer de jeton' : 'Reconnecter') : 'Connecter'}
                  </Button>
                )}
                {(p.token || p.removable) && c && (
                  <button type="button" className="ml-auto text-xs text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => unlink(p)}>
                    {busy === `remove:${p.key}` ? 'Suppression…' : 'Délier'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      </section>
      ))}
      </div>
      {pending.length > 0 && (
        <div className="mt-3 border-t pt-2">
          <div className="text-xs font-medium mb-1">Installées depuis Shopify, à rattacher à un dossier</div>
          <ul className="space-y-1">
            {pending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span>{p.shop ?? p.provider}</span>
                <span className="text-xs text-muted-foreground">installée le {when(p.created_at)}</span>
                <Button size="sm" variant="outline" className="ml-auto h-7" disabled={!!busy} onClick={() => attach(p)}>
                  {busy === `attach:${p.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Rattacher à ce dossier'}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {msg && <p className={`text-xs mt-2 ${msg.kind === 'err' ? 'text-destructive' : 'text-good'}`}>{msg.text}</p>}
      <p className="text-xs text-muted-foreground mt-2">{clientMode
        ? "Tu te connectes directement chez ta banque ou ton logiciel et tu autorises une lecture seule : Daftime ne voit jamais ton mot de passe et ne peut rien modifier. Tu peux couper l'accès à tout moment. Le lien « Guide » de chaque carte te montre les étapes."
        : "Toutes les connexions sont en lecture seule et aucun mot de passe ne transite par Daftime ; les jetons et les clés sont gardés chiffrés côté serveur. Le lien « Guide » de chaque carte dit qui fait quoi, côté cabinet et côté client, avec un texte prêt à envoyer au client."}</p>
    </div>
  );
}
