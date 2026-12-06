// Sources CONNECTÉES d'un dossier : état des connexions + bouton pour en brancher une.
// Par Nango (le jeton OAuth ne transite jamais par nous ; le webhook nango-webhook enregistre la connexion
// à la fin du parcours) ou en DIRECT pour les sources absentes de Nango (Foodics : jeton dans Supabase Vault,
// parcours sur les pages /connect/foodics ; Airwallex : compte relié en OAuth, retour sur /connect/airwallex/callback ;
// Loyverse : jeton collé par le restaurant ; Airwallex peut aussi être relié par une clé API en lecture seule). Banques des Émirats en direct par Lean : carte à part (LeanBankCard),
// plusieurs banques par dossier ; banques de Hong Kong en direct par Finverse : carte à part (FinverseBankCard), même principe.
import { useCallback, useEffect, useState } from 'react';
import Nango from '@nangohq/frontend';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { startFoodicsConnect } from '@/lib/foodicsConnect';
import { startAirwallexConnect } from '@/lib/airwallexConnect';
import { LOYVERSE_TOKEN_PAGE } from '@/lib/loyverse';
import { LeanBankCard, type LeanConn } from '@/components/generic/LeanBankCard';
import { FinverseBankCard } from '@/components/generic/FinverseBankCard';

type Conn = LeanConn & { updated_at?: string | null };
// sync : fonction appelée par « Synchroniser » (défaut `${key}-sync`) ; body : champs ajoutés à l'appel ;
// direct : branchement hors Nango (page de l'éditeur, puis retour sur /connect/<key>/callback).
// grant : la source donne accès depuis SON portail (Eats365) ; l'équipe rattache ensuite le restaurant au dossier.
// token : le restaurant crée un jeton dans son logiciel et le colle ici (Loyverse) ; il est gardé chiffré côté serveur.
// bank : banque en direct (Airwallex) ; removable : bouton « Délier » (mouvements, ventes et soldes lus retirés du dossier).
type Provider = { key: string; label: string; hint: string; sync?: string; body?: Record<string, unknown>; direct?: boolean; grant?: boolean; token?: boolean; bank?: boolean; removable?: boolean };
const BANK_VIA_ACCOUNTING = { sync: 'accounting-bank-sync' };
const PROVIDERS: Provider[] = [
  { key: 'lean', label: 'Banque en direct (Lean)', hint: 'banques des Émirats en open finance (Al Tareq) : relevé ligne par ligne et soldes, plusieurs banques par dossier', direct: true },
  { key: 'finverse', label: 'Banques Hong Kong en direct (Finverse)', hint: 'banques de Hong Kong en open banking (HSBC, Hang Seng, Bank of China HK, Standard Chartered, DBS…) : relevé ligne par ligne et soldes, plusieurs banques par dossier', direct: true },
  { key: 'airwallex', label: 'Airwallex', hint: 'compte Airwallex en direct (Hong Kong, Émirats…) : mouvements et soldes de toutes les devises, sans passer par le logiciel comptable', direct: true, bank: true, removable: true, token: true },
  { key: 'xero', label: 'Xero', hint: 'relevés et soldes de tous les comptes bancaires (Hong Kong : HSBC, Hang Seng, DBS, Airwallex…), ventes et charges du compte de résultat pour recouper le mois', ...BANK_VIA_ACCOUNTING, body: { provider: 'xero' } },
  { key: 'quickbooks', label: 'QuickBooks', hint: 'mouvements et soldes bancaires (Émirats : Emirates NBD, FAB, ADCB, DIB, RAKBANK…), ventes et charges du compte de résultat pour recouper le mois', ...BANK_VIA_ACCOUNTING, body: { provider: 'quickbooks' } },
  { key: 'zoho-books', label: 'Zoho Books', hint: 'relevés et soldes bancaires (Émirats : Mashreq, Wio…), ventes et charges du compte de résultat pour recouper le mois, centre de données .ae compris', ...BANK_VIA_ACCOUNTING, body: { provider: 'zoho-books' } },
  { key: 'foodics', label: 'Foodics', hint: 'caisse : CA net, remises, livraison, couverts et jours d\'ouverture, mois par mois (Émirats, Arabie saoudite)', direct: true },
  { key: 'eats365', label: 'Eats365', hint: 'caisse (Hong Kong) : CA net, service charge, livraison, couverts et jours d\'ouverture, recalculés ticket par ticket', direct: true, grant: true },
  { key: 'loyverse', label: 'Loyverse', hint: 'caisse (cafés, petits restaurants, Émirats et Hong Kong) : CA net, remises, livraison et jours d\'ouverture, recalculés reçu par reçu', direct: true, token: true },
  { key: 'pennylane', label: 'Pennylane', hint: 'transactions et soldes bancaires (le client colle un jeton API en lecture)' },
  { key: 'shopify', label: 'Shopify', hint: 'ventes, produits, stock, versements Shopify Payments' },
];
// Espace client : le client branche lui-même son logiciel comptable et sa caisse (les autres sources passent par l'équipe).
const CLIENT_KEYS = new Set(['lean', 'finverse', 'airwallex', 'xero', 'quickbooks', 'zoho-books', 'foodics', 'eats365', 'loyverse']);
const CLIENT_HINT: Record<string, string> = {
  lean: 'ta banque aux Émirats, en direct : mouvements et soldes de tes comptes, sans passer par ton logiciel comptable',
  finverse: 'ta banque à Hong Kong (HSBC, Hang Seng, Bank of China…), en direct : mouvements et soldes de tes comptes, sans passer par ton logiciel comptable',
  airwallex: 'ton compte Airwallex, en direct : mouvements et soldes de toutes tes devises',
  xero: 'ta banque telle qu\'elle est saisie dans Xero (comptes, mouvements, soldes) et ton compte de résultat du mois : ventes et charges',
  quickbooks: 'ta banque telle qu\'elle est saisie dans QuickBooks (comptes, mouvements, soldes) et ton compte de résultat du mois : ventes et charges',
  'zoho-books': 'tes comptes bancaires Zoho Books (mouvements et soldes) et ton compte de résultat du mois : ventes et charges',
  foodics: 'ta caisse Foodics : ventes, couverts et livraison, mois par mois',
  eats365: 'ta caisse Eats365 : ventes, couverts et livraison, mois par mois',
  loyverse: 'ta caisse Loyverse : ventes, remises et livraison, mois par mois',
};
type Pending = { id: string; provider: string; shop: string | null; nango_connection_id: string; created_at: string };
const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'connectée', cls: 'bg-emerald-100 text-emerald-800' },
  pending: { label: 'en attente', cls: 'bg-amber-100 text-amber-800' },
  error: { label: 'erreur', cls: 'bg-red-100 text-red-700' },
  revoked: { label: 'révoquée', cls: 'bg-muted text-muted-foreground' },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function ConnectorsPanel({ clientId, clientMode = false }: { clientId: string; clientMode?: boolean }) {
  const providers = clientMode ? PROVIDERS.filter((p) => CLIENT_KEYS.has(p.key)) : PROVIDERS;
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
    const start = provider === 'airwallex' ? startAirwallexConnect : startFoodicsConnect;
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
      setMsg({ kind: 'ok', text: `${r.merchant ?? r.account ?? p.label} relié${r.stores?.length ? ` (${r.stores.join(', ')})` : ''}. ${p.bank ? 'Lecture des mouvements…' : 'Lecture des reçus…'}` });
      await load();
      await sync(p);
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); setBusy(null); }
  };

  const unlink = async (p: Provider) => {
    if (!window.confirm(`Délier ${p.label} ? ${p.bank ? 'Ses mouvements et soldes lus' : 'Ses ventes lues'} seront retirés du dossier.`)) return;
    setBusy(`remove:${p.key}`); setMsg(null);
    try {
      const r = await invokeFn<{ ok?: boolean; error?: string }>(`${p.key}-connect`, { action: 'remove', client_id: clientId });
      if (!r?.ok) throw new Error(r?.error ?? 'Suppression refusée.');
      setMsg({ kind: 'ok', text: `${p.label} délié.` });
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); await load(); }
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
        setMsg({ kind: 'ok', text: `Lecture des ventes… ${read.toLocaleString('fr-FR')} tickets lus, ça continue.` });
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
        ? `${who}c'est bon, ${p.bank ? 'ton compte est relié' : p.direct ? 'ta caisse est reliée' : 'tes comptes sont reliés'}${ms.length ? ` (${ms.length} mois récupérés)` : ''}. Ton conseiller s'en sert pour ton prochain rapport.`
        : who + (ms.length ? `${ms.length} mois synchronisés (${ms[0].slice(0, 7)} → ${ms[ms.length - 1].slice(0, 7)})${sales}. Relance la standardisation d'un mois pour l'utiliser.` : `synchronisé, rien de nouveau sur la période${sales}.`) });
      await load();
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  };

  return (
    <div>
      <ul className={`grid gap-3 sm:grid-cols-2 xl:grid-cols-3 ${clientMode ? '' : '2xl:grid-cols-4'}`}>
        {providers.map((p) => {
          if (p.key === 'lean') return <LeanBankCard key={p.key} clientId={clientId} clientMode={clientMode} conns={conns.filter((x) => x.provider === 'lean')} hint={clientMode ? CLIENT_HINT.lean : p.hint} onChanged={load} />;
          if (p.key === 'finverse') return <FinverseBankCard key={p.key} clientId={clientId} clientMode={clientMode} conns={conns.filter((x) => x.provider === 'finverse')} hint={clientMode ? CLIENT_HINT.finverse : p.hint} onChanged={load} />;
          const c = conns.find((x) => x.provider === p.key);
          const st = c ? (STATUS[c.status] ?? STATUS.pending) : null;
          return (
            <li key={p.key} className={`border rounded-lg p-3 flex flex-col gap-1.5 text-sm ${c?.status === 'active' ? 'bg-emerald-50/40 border-emerald-200' : 'bg-background'}`}>
              <div className="flex items-center gap-2">
                <span className="font-medium">{p.label}</span>
                <span className={`text-[11px] px-1.5 py-0.5 rounded ${st ? st.cls : 'bg-muted text-muted-foreground'}`}>{st ? st.label : 'non connectée'}</span>
              </div>
              <span className="text-xs text-muted-foreground">{clientMode ? CLIENT_HINT[p.key] ?? p.hint : p.hint}</span>
              {c && <span className="text-xs text-muted-foreground">{clientMode ? 'reliée' : 'depuis'} le {when(c.created_at)} · {clientMode ? 'dernière lecture' : 'dernière synchro'} {when(c.last_synced_at)}</span>}
              {c?.last_error && <span className="text-xs text-destructive break-words">{clientMode ? 'Un souci de lecture : ton conseiller est prévenu.' : c.last_error}</span>}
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
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-[11px]" />
                  <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} type="password" autoComplete="new-password" spellCheck={false} placeholder="Clé API"
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-[11px]" />
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" className="h-7" disabled={!!busy || !keyId.trim() || tokenValue.trim().length < 20}>
                      {busy === `token:${p.key}` ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Vérification…</> : 'Relier'}
                    </Button>
                    <button type="button" className="text-[11px] text-muted-foreground underline" onClick={() => setTokenFor(null)}>Annuler</button>
                    <button type="button" className="ml-auto text-[11px] text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => { setTokenFor(null); void startDirect(p.key); }}>Autoriser chez Airwallex (partenaire)</button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">La clé est vérifiée auprès d'Airwallex puis gardée chiffrée : elle ne sert qu'à lire les mouvements et les soldes. {clientMode ? 'Tu peux' : 'Le client peut'} la supprimer à tout moment dans Airwallex pour couper l'accès.</p>
                </form>
              )}
              {tokenFor === p.key && p.key !== 'airwallex' && (
                <form className="rounded-md border bg-muted/40 p-2 text-xs space-y-1.5" onSubmit={(e) => { e.preventDefault(); void saveToken(p); }}>
                  <p>1. {clientMode ? 'Dans ton' : 'Dans le'} back-office Loyverse : <a href={LOYVERSE_TOKEN_PAGE} target="_blank" rel="noreferrer" className="underline">Paramètres → Intégrations → Jetons d'accès</a>, bouton <b>+ Ajouter un jeton</b>, nom « Daftime », sans date d'expiration.</p>
                  <p>2. Copie le jeton et colle-le ici :</p>
                  <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Jeton d'accès Loyverse"
                    className="w-full h-7 rounded border bg-background px-2 font-mono text-[11px]" />
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" className="h-7" disabled={!!busy || tokenValue.trim().length < 20}>
                      {busy === `token:${p.key}` ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Vérification…</> : 'Relier'}
                    </Button>
                    <button type="button" className="text-[11px] text-muted-foreground underline" onClick={() => setTokenFor(null)}>Annuler</button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Le jeton est vérifié auprès de Loyverse puis gardé chiffré : il ne sert qu'à lire les reçus. {clientMode ? 'Tu peux' : 'Le restaurant peut'} le supprimer à tout moment dans Loyverse pour couper l'accès.</p>
                </form>
              )}
              {choose?.provider === p.key && (
                <div className="rounded-md border border-amber-200 bg-amber-50/60 p-2 flex flex-col gap-1.5">
                  <span className="text-xs">{p.grant ? 'Restaurants qui ont donné accès à Daftime. Lequel est celui de ce dossier ?' : clientMode ? 'Ton compte donne accès à plusieurs entreprises. Laquelle est la tienne ?' : 'Ce compte donne accès à plusieurs organisations. Laquelle est celle de ce dossier ?'}</span>
                  {choose.orgs.map((o) => (
                    <Button key={o.id} size="sm" variant="outline" className="h-7 justify-start" disabled={!!busy || o.disabled} onClick={() => sync(p, o.id)}>{o.name}</Button>
                  ))}
                  <span className="text-[11px] text-muted-foreground">{p.grant ? 'Le restaurant est rattaché à ce dossier ; ses ventes sont ensuite lues à chaque synchro.' : clientMode ? 'Ton choix est gardé. Pour en changer, clique sur Reconnecter.' : 'Le choix est gardé pour les prochaines synchros. Pour en changer, reconnecte la source.'}</span>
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
                  <button type="button" className="ml-auto text-[11px] text-muted-foreground underline disabled:opacity-50" disabled={!!busy} onClick={() => unlink(p)}>
                    {busy === `remove:${p.key}` ? 'Suppression…' : 'Délier'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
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
      {msg && <p className={`text-xs mt-2 ${msg.kind === 'err' ? 'text-destructive' : 'text-emerald-700'}`}>{msg.text}</p>}
      <p className="text-xs text-muted-foreground mt-2">{clientMode
        ? "Tu te connectes directement chez ta banque ou ton logiciel et tu autorises une lecture seule : Daftime ne voit jamais ton mot de passe et ne peut rien modifier. Tu peux couper l'accès à tout moment."
        : "Le client (ou toi avec ses accès) autorise l'accès en lecture dans la fenêtre Nango, dans la fenêtre Lean pour sa banque aux Émirats (il valide dans l'appli de sa banque), chez Airwallex pour son compte Airwallex (ou par une clé API en lecture seule), ou chez Foodics pour la caisse ; un restaurant Eats365 donne l'accès depuis son portail, puis tu le rattaches ici ; un restaurant Loyverse colle un jeton créé dans son back-office. Aucun mot de passe ne transite par Daftime ; les jetons Foodics, Airwallex et Loyverse sont gardés chiffrés côté serveur."}</p>
    </div>
  );
}
