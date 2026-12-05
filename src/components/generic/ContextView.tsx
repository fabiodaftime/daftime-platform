// Fiche de CONTEXTE lisible (onglet Contexte) : ce que dit le client (call, notes), ce que dit son site,
// ce qu'on trouve sur le web — chaque source à part, pour toujours savoir d'où vient une information.
// Les données techniques rangées à côté (règles bancaires, corrections) restent consultables, repliées.
import type { ReactNode } from 'react';
import { Building2, Globe, Search, Target, ListChecks, Users, Banknote, CalendarRange, AlertTriangle, HelpCircle, ShoppingBag, FileText, UtensilsCrossed } from 'lucide-react';

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const empty = (v: unknown): boolean => v == null || v === '' || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
const isUrl = (s: unknown): s is string => typeof s === 'string' && /^https?:\/\//i.test(s);
const dateFr = (iso?: unknown) => { const d = typeof iso === 'string' ? new Date(iso) : null; return d && !isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };

const SECTIONS: Record<string, { label: string; icon: ReactNode }> = {
  identity: { label: 'Identité', icon: <Building2 className="w-3.5 h-3.5" /> },
  establishment: { label: 'Établissement', icon: <UtensilsCrossed className="w-3.5 h-3.5" /> },
  offer: { label: 'Offre et canaux', icon: <ShoppingBag className="w-3.5 h-3.5" /> },
  figures: { label: 'Chiffres cités par le client', icon: <Banknote className="w-3.5 h-3.5" /> },
  people: { label: 'Interlocuteurs', icon: <Users className="w-3.5 h-3.5" /> },
  goals: { label: 'Objectifs et attentes', icon: <Target className="w-3.5 h-3.5" /> },
  reading_rules: { label: 'Règles pour lire ses chiffres', icon: <ListChecks className="w-3.5 h-3.5" /> },
  seasonality: { label: 'Saisonnalité', icon: <CalendarRange className="w-3.5 h-3.5" /> },
  watch_points: { label: 'Points de vigilance', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  open_questions: { label: 'À demander au client', icon: <HelpCircle className="w-3.5 h-3.5" /> },
  facts: { label: 'Informations relevées', icon: <FileText className="w-3.5 h-3.5" /> },
  signals: { label: 'Ce que ça suggère pour le pilotage', icon: <Target className="w-3.5 h-3.5" /> },
};
const ORDER = ['identity', 'establishment', 'offer', 'figures', 'goals', 'reading_rules', 'watch_points', 'seasonality', 'people', 'open_questions', 'facts', 'signals'];
const KEY_FR: Record<string, string> = {
  seats: 'Places assises', open_days_per_week: 'Jours d\'ouverture par semaine', service_hours_per_day: 'Heures de service par jour', services: 'Services', concept: 'Concept', cuisine: 'Cuisine',
  address: 'Adresse', opening_hours: 'Horaires', service_charge_pct: 'Service charge (%)', rent: 'Loyer mensuel', headcount: 'Effectif',
  average_ticket: 'Ticket moyen', delivery_platforms: 'Plateformes de livraison',
};
const human = (k: string) => KEY_FR[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function Scalar({ v }: { v: unknown }) {
  if (isUrl(v)) return <a href={v} target="_blank" rel="noopener noreferrer" className="underline break-all">{v}</a>;
  return <>{typeof v === 'number' ? v.toLocaleString('fr-FR') : String(v)}</>;
}
function Pairs({ rows }: { rows: [string, unknown][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,38%)_1fr] gap-x-3 gap-y-1">
      {rows.filter(([, v]) => !empty(v)).map(([k, v], i) => (
        <div key={i} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0"><Value v={v} /></dd></div>
      ))}
    </dl>
  );
}
function Value({ v }: { v: unknown }): JSX.Element | null {
  if (empty(v)) return null;
  if (!Array.isArray(v) && !isObj(v)) return <Scalar v={v} />;
  if (isObj(v)) return <Pairs rows={Object.entries(v).map(([k, x]) => [human(k), x])} />;
  const arr = v as unknown[];
  if (arr.every((x) => !isObj(x) && !Array.isArray(x))) return <ul className="list-disc pl-4 space-y-0.5">{arr.map((x, i) => <li key={i}><Scalar v={x} /></li>)}</ul>;
  // Listes d'objets : { label, value } et { name, role } en deux colonnes ; le reste en « clé : valeur ».
  if (arr.every((x) => isObj(x) && ('label' in x || 'name' in x))) return <Pairs rows={arr.map((x) => { const o = x as Dict; return [String(o.label ?? o.name ?? ''), o.value ?? o.role ?? '']; })} />;
  return <ul className="space-y-1">{arr.map((x, i) => <li key={i}>{isObj(x) ? Object.entries(x).filter(([, y]) => !empty(y)).map(([k, y]) => `${human(k)} : ${typeof y === 'object' ? JSON.stringify(y) : y}`).join(' · ') : String(x)}</li>)}</ul>;
}

function Card({ k, v }: { k: string; v: unknown }) {
  const s = SECTIONS[k];
  return (
    <div className="rounded-lg border bg-background p-3 text-xs break-inside-avoid mb-3">
      <div className="flex items-center gap-1.5 font-semibold text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">{s?.icon}{s?.label ?? human(k)}</div>
      <Value v={v} />
    </div>
  );
}
function Cards({ data, skip = [] }: { data: Dict; skip?: string[] }) {
  const keys = Object.keys(data).filter((k) => !skip.includes(k) && !empty(data[k]));
  keys.sort((a, b) => (ORDER.indexOf(a) < 0 ? 99 : ORDER.indexOf(a)) - (ORDER.indexOf(b) < 0 ? 99 : ORDER.indexOf(b)));
  if (!keys.length) return null;
  return <div className="md:columns-2 gap-3">{keys.map((k) => <Card key={k} k={k} v={data[k]} />)}</div>;
}
function Block({ icon, title, meta, children }: { icon: ReactNode; title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-xl border bg-muted/20 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2.5">
        <span className="h-6 w-6 grid place-items-center rounded-md bg-background border text-primary">{icon}</span>
        <h3 className="font-semibold text-sm">{title}</h3>
        {meta && <span className="text-[11px] text-muted-foreground">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

const READABLE = new Set(['summary', 'fields', 'site', 'web', 'context_sources']);

export function ContextView({ data }: { data: Dict | null | undefined }) {
  if (!data || !Object.keys(data).length) return <p className="mt-3 text-sm text-muted-foreground">Pas encore de contexte. Colle la transcription d'un call ou des notes, lis le site du client, ou lance une recherche sur son nom.</p>;
  const fields = isObj(data.fields) ? data.fields : null;
  const site = isObj(data.site) ? data.site : null;
  const web = isObj(data.web) ? data.web : null;
  const sources = Array.isArray(data.context_sources) ? (data.context_sources as Dict[]) : [];
  const docs = sources.filter((s) => s.type === 'document');
  const technical = Object.fromEntries(Object.entries(data).filter(([k, v]) => !READABLE.has(k) && !empty(v)));
  const findings = web && Array.isArray(web.findings) ? (web.findings as Dict[]) : [];
  const conf = String(web?.confidence ?? '').toLowerCase();

  return (
    <div className="mt-4 space-y-3">
      {(typeof data.summary === 'string' || fields) && (
        <Block icon={<FileText className="w-3.5 h-3.5" />} title="Ce que dit le client"
          meta={docs.length ? `d'après ${docs.length} source${docs.length > 1 ? 's' : ''} du conseiller — dernière : ${String(docs[docs.length - 1].label ?? '')}${dateFr(docs[docs.length - 1].at) ? `, ${dateFr(docs[docs.length - 1].at)}` : ''}` : 'call, notes'}>
          {typeof data.summary === 'string' && data.summary && <p className="text-sm leading-relaxed mb-3">{data.summary}</p>}
          {fields && <Cards data={fields} />}
        </Block>
      )}
      {site && (
        <Block icon={<Globe className="w-3.5 h-3.5" />} title="Ce que dit son site"
          meta={<>{isUrl(site.url) && <a href={site.url} target="_blank" rel="noopener noreferrer" className="underline">{String(site.url).replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>}{Array.isArray(site.pages) ? ` · ${site.pages.length} page${site.pages.length > 1 ? 's' : ''} lue${site.pages.length > 1 ? 's' : ''}` : ''}{dateFr(site.fetched_at) ? ` · ${dateFr(site.fetched_at)}` : ''}</>}>
          {typeof site.summary === 'string' && site.summary && <p className="text-sm leading-relaxed mb-3">{site.summary}</p>}
          <Cards data={site} skip={['summary', 'url', 'pages', 'fetched_at']} />
        </Block>
      )}
      {web && (
        <Block icon={<Search className="w-3.5 h-3.5" />} title="Ce qu'on trouve sur le web"
          meta={<>recherche « {String(web.query ?? '')} »{dateFr(web.searched_at) ? ` · ${dateFr(web.searched_at)}` : ''}{conf && <span className={`ml-2 px-1.5 py-0.5 rounded ${conf.startsWith('haute') ? 'bg-emerald-100 text-emerald-700' : conf.startsWith('faible') ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>confiance {conf}</span>}</>}>
          {typeof web.summary === 'string' && web.summary && <p className="text-sm leading-relaxed mb-3">{web.summary}</p>}
          {findings.length > 0 && (
            <ul className="text-xs space-y-1.5">
              {findings.map((f, i) => (
                <li key={i} className="rounded-lg border bg-background px-3 py-2">
                  {String(f.fact ?? '')}
                  {isUrl(f.source_url) && <a href={f.source_url} target="_blank" rel="noopener noreferrer" className="block text-[11px] text-muted-foreground underline truncate">{String(f.source_title || f.source_url)}</a>}
                </li>
              ))}
            </ul>
          )}
          {typeof web.note === 'string' && web.note && <p className="mt-2 text-[11px] text-muted-foreground">{web.note}</p>}
          <p className="mt-2 text-[11px] text-muted-foreground">Informations publiques, à vérifier avec le client avant de s'en servir : elles ne sont pas utilisées pour lire ses chiffres.</p>
        </Block>
      )}
      {Object.keys(technical).length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Données techniques du dossier ({Object.keys(technical).length}) : règles bancaires, corrections, objectifs chiffrés…</summary>
          <pre className="mt-2 bg-muted/50 rounded p-3 overflow-auto max-h-64">{JSON.stringify(technical, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
