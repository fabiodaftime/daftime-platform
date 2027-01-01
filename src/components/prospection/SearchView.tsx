// Prospection → Recherche (phase 96) : l'équipe demande ici de nouvelles fiches. Elle donne des noms de restaurants,
// ou laisse la recherche en trouver dans une ville ou dans tout un pays ; la fonction prospect-research lit le web
// restaurant par restaurant et dépose les fiches dans « À valider ». L'écran relit l'avancement tout seul.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BoutonCharte } from '@/components/brand/charte';
import { StatusBadge, TONE_BANNER } from '@/components/common/StatusBadge';
import { cn } from '@/lib/utils';
import { DAILY_CAP, MARKET_PARAMS, MAX_PER_SEARCH, cleanNames, isWholeCountry, zoneOf, type SearchMode } from '../../../supabase/functions/_shared/prospectResearch';
import { MARKET_LABEL, type ProspectMarket } from '../../../supabase/functions/_shared/prospects';
import { MARKETS } from './prospectionView';
import { SEARCHES_KEY, resumeSearch, startSearch } from './searchApi';
import { ITEM_STATUS_LABEL, ITEM_TONE, askLine, canResume, hasActive, progressLine, type SearchItem, type SearchRow } from './searchRows';
import { WorkTable, type Column } from './WorkTable';

const field = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 bg-background disabled:opacity-60';
const pill = (on: boolean) => cn('h-9 whitespace-nowrap rounded-full border px-3.5 text-[13px] transition', on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted');
const dayTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function SearchView({ searches, loading, error, onRetry, onOpenFiche }: {
  searches: SearchRow[]; loading: boolean; error: string | null; onRetry: () => void;
  /** Ouvre la fiche déposée dans le volet de droite. */
  onOpenFiche: (prospectId: string) => void;
}) {
  const qc = useQueryClient();
  const [market, setMarket] = useState<ProspectMarket>('pt');
  const [city, setCity] = useState('');
  const [mode, setMode] = useState<SearchMode>('noms');
  const [names, setNames] = useState('');
  const [wanted, setWanted] = useState(3);
  const [precision, setPrecision] = useState('');
  const [busy, setBusy] = useState<string | null>(null);   // « start », ou l'id de la demande reprise

  const P = MARKET_PARAMS[market];
  const zone = zoneOf(market, city);
  const whole = isWholeCountry(market, zone);
  const outsideRef = P.wholeCountry && !whole && !P.refCity.test(zone.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  const list = cleanNames(names);
  const running = hasActive(searches);
  const tooMany = mode === 'noms' && list.length > MAX_PER_SEARCH;
  const ready = !running && !tooMany && (mode === 'ville' || list.length > 0);

  const refresh = () => { void qc.invalidateQueries({ queryKey: SEARCHES_KEY }); };
  const launch = async () => {
    setBusy('start');
    try {
      await startSearch({ market, city: P.wholeCountry ? city : '', mode, names: list, wanted, precision });
      toast.success('Recherche lancée. Les fiches arriveront dans « À valider ».');
      setNames(''); setPrecision('');
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  };
  const resume = async (s: SearchRow) => {
    setBusy(s.id);
    try { await resumeSearch(s.id); toast.success('Recherche reprise.'); refresh(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const columns: Column<SearchItem>[] = [
    { key: 'restaurant', head: 'Restaurant', cell: (i) => <span className="font-medium">{i.name}</span> },
    { key: 'etat', head: 'État', cell: (i) => <StatusBadge tone={ITEM_TONE[i.status]}>{ITEM_STATUS_LABEL[i.status]}</StatusBadge>, className: 'whitespace-nowrap' },
    { key: 'resultat', head: 'Résultat', cell: (i) => i.detail ?? (i.status === 'a_faire' ? 'Son tour viendra après le restaurant en cours.' : '') },
    { key: 'fiche', head: 'Fiche', action: true, className: 'whitespace-nowrap',
      cell: (i) => (i.prospect_id ? <Button variant="outline" size="sm" onClick={() => onOpenFiche(i.prospect_id!)}>Ouvrir la fiche</Button> : null) },
  ];

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Demande ici de nouvelles fiches. La recherche lit le web, laisse de côté les restaurants qui ont déjà une fiche, et dépose les autres dans « À valider ». Rien ne part sans ta validation.
      </p>

      <section className="surface space-y-4 p-4" aria-label="Nouvelle recherche">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">Pays</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pays">
              {MARKETS.map((m) => (
                <button key={m} type="button" aria-pressed={market === m} className={pill(market === m)} onClick={() => { setMarket(m); setCity(''); }}>{MARKET_LABEL[m]}</button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Ville</span>
            <input className={cn(field, 'h-9 w-56')} list="prospection-villes" disabled={!P.wholeCountry} value={P.wholeCountry ? city : P.city}
              placeholder={`Tout le pays (${P.country})`} onChange={(e) => setCity(e.target.value)} maxLength={60} />
            <datalist id="prospection-villes">{P.cities.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Quels restaurants ?</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quels restaurants">
            <button type="button" aria-pressed={mode === 'noms'} className={pill(mode === 'noms')} onClick={() => setMode('noms')}>Je donne les noms</button>
            <button type="button" aria-pressed={mode === 'ville'} className={pill(mode === 'ville')} onClick={() => setMode('ville')}>Trouve-les pour moi</button>
          </div>
        </div>

        {mode === 'noms' ? (
          <label className="block max-w-xl">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Un restaurant par ligne, {MAX_PER_SEARCH} au plus</span>
            <textarea className={cn(field, 'w-full py-2')} rows={5} value={names} onChange={(e) => setNames(e.target.value)} placeholder={'Le Comptoir\nChez Marcel'} />
            {tooMany && <span className="mt-1 block text-xs text-warn">{list.length} noms : garde les {MAX_PER_SEARCH} premiers, les autres partiront dans une autre demande.</span>}
          </label>
        ) : (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Combien</span>
              <select className={cn(field, 'h-9 w-24')} value={wanted} onChange={(e) => setWanted(Number(e.target.value))}>
                {Array.from({ length: MAX_PER_SEARCH }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="block grow sm:max-w-md">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Précision (facultatif)</span>
              <input className={cn(field, 'h-9 w-full')} value={precision} onChange={(e) => setPrecision(e.target.value)} maxLength={160} placeholder="Un quartier, un type de lieu…" />
            </label>
            <p className="basis-full text-xs text-muted-foreground">La recherche propose des restaurants indépendants tenus par des francophones, chacun avec la page qui le montre.</p>
          </div>
        )}

        {outsideRef && (
          <p className={cn('rounded-lg border px-3 py-2 text-xs text-muted-foreground', TONE_BANNER.neutral)}>
            Hors de {P.city}, les salaires et le loyer supposés restent ceux de {P.city} : la fiche le signale, corrige les deux chiffres si tu connais la ville.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <BoutonCharte disabled={!ready || busy === 'start'} onClick={() => { void launch(); }}>{busy === 'start' ? 'Lancement…' : 'Lancer la recherche'}</BoutonCharte>
          <span className="text-xs text-muted-foreground">
            {running ? 'Une recherche tourne déjà : la suivante pourra partir quand elle sera finie.'
              : `${MAX_PER_SEARCH} restaurants par demande, ${DAILY_CAP} par 24 heures. La recherche tourne en arrière-plan : tu peux quitter l’écran.`}
          </span>
        </div>
      </section>

      <section className="space-y-4" aria-label="Recherches lancées">
        <h2 className="text-base font-semibold">Recherches lancées</h2>
        {error ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive px-4 py-2 text-sm text-destructive">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={onRetry}>Réessayer</Button>
          </div>
        ) : loading ? <p className="surface p-6 text-sm text-muted-foreground">Chargement…</p>
          : searches.length === 0 ? <p className="surface p-6 text-sm text-muted-foreground">Aucune recherche pour l’instant. Lance la première ci-dessus.</p>
          : searches.map((s) => (
            <div key={s.id} className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium">{MARKET_LABEL[s.market]}{isWholeCountry(s.market, s.city) ? ' · tout le pays' : s.city !== MARKET_LABEL[s.market] ? ` · ${s.city}` : ''}</span>
                <span className="text-muted-foreground">{dayTime(s.created_at)}</span>
                <span className="text-muted-foreground">{askLine(s)}</span>
                <StatusBadge tone={s.status === 'terminee' ? 'good' : s.status === 'echec' ? 'bad' : 'info'}>{progressLine(s)}</StatusBadge>
                {canResume(s, Date.now()) && <Button variant="outline" size="sm" disabled={busy === s.id} onClick={() => { void resume(s); }}>{busy === s.id ? 'Reprise…' : 'Reprendre'}</Button>}
              </div>
              {s.error && <p className={cn('rounded-lg border px-3 py-2 text-sm', TONE_BANNER[s.status === 'echec' ? 'bad' : 'warn'])}>{s.error}</p>}
              {s.items.length > 0 && <WorkTable rows={s.items} columns={columns} rowKey={(i) => i.id} caption={`Recherche du ${dayTime(s.created_at)} : restaurants`} />}
            </div>
          ))}
      </section>
    </div>
  );
}
