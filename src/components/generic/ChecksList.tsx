// LES CONTRÔLES DU MOIS, EN UNE SEULE LISTE. Le même composant sert dans Données › Vérifier (onglet « Écarts »), dans la
// relecture avant envoi et à l'étape « Recoupements » de l'audit approfondi : mêmes lignes, mêmes mots, mêmes notes.
// Par défaut, la liste montre ce qu'il reste « à traiter » (écart au-dessus du seuil, écart sans montant, variation, tant
// que l'équipe ne l'a pas expliqué). Chaque écart porte son geste sur place (règle (b)) : trancher le chiffre à côté de
// sa pièce, demander la pièce au client, ou écrire l'explication ici même, sans changer d'écran.
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, FileQuestion, FileText, Link2, MessageSquare, Scale } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isOpenCheck, isVariation, staleNote, type AuditPatch, type AuditReview, type CheckSource, type CheckStatus, type CrossCheck } from '../../../supabase/functions/_shared/audit';
import { CYCLE_LABELS, CYCLE_ORDER, GESTURE_LABELS, NATURE_LABELS, type AuditConclusion, type AuditCoverage, type CheckNature } from '../../../supabase/functions/_shared/auditPlan';
import { checkNote } from '../../../supabase/functions/_shared/verdict';
import { KIND_LABELS as DOC_KIND_LABELS, isDocKind } from '../../../supabase/functions/_shared/docKinds';
import { dateFr } from './RowDecision';
import { Segmented } from './Segmented';
import { SourceDocViewer } from './SourceDocViewer';

const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
const fmt = (v: number | null | undefined, unit?: string) => {
  if (v == null || !isFinite(v)) return '—';
  if (unit === '%') return `${nf(v, 1)} %`;
  return `${nf(v, Math.abs(v) < 100 ? 2 : 0)}${unit ? ` ${unit}` : ''}`;
};

/** Couleur du score de fiabilité (cible 90). */
export const reliabilityTone = (s: number) => (s >= 90 ? 'text-good bg-good/[0.07] border-good/30' : s >= 70 ? 'text-warn bg-warn/[0.07] border-warn/30' : 'text-bad bg-bad/[0.07] border-bad/30');

const CHECK: Record<CheckStatus, { cls: string; label: string }> = {
  ok: { cls: 'bg-good/[0.07] text-good border-good/30', label: 'concorde' },
  minor: { cls: 'bg-warn/[0.07] text-warn border-warn/30', label: 'écart mineur' },
  material: { cls: 'bg-bad/[0.07] text-bad border-bad/30', label: 'écart significatif' },
  na: { cls: 'bg-muted text-muted-foreground border-border', label: 'non contrôlable' },
};
// Une variation d'un mois à l'autre n'est pas un écart de recoupement : elle s'explique, elle ne se corrige pas.
// Libellé d'après la note du verdict unique : une variation « à expliquer », un écart sans montant « à trancher ».
const checkLabel = (c: CrossCheck) => (isVariation(c) && c.status === 'minor' ? 'à expliquer' : c.grade === 'open' ? 'à trancher' : CHECK[c.status].label);
const CONCLUSION_TONE: Record<string, string> = {
  sans_ecart: 'border-good/30 bg-good/[0.07] text-good', ecarts_mineurs: 'bg-muted/40 text-foreground',
  a_trancher: 'border-warn/30 bg-warn/[0.07] text-warn', ecarts_significatifs: 'border-bad/30 bg-bad/[0.07] text-bad',
};

/** stale : la note porte sur un chiffre qui a changé depuis ; elle ne compte plus (à revoir). */
export type SavedNote = { note?: string; value?: number; by?: string; at?: string; stale?: boolean } | undefined;

export function Pill({ n, label, cls }: { n: number; label: string; cls: string }) {
  return <span className={`inline-flex items-baseline gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap ${n ? cls : 'bg-muted/40 text-muted-foreground border-border'}`}><b className="num text-sm">{n}</b>{label}</span>;
}

/** Explication d'un ratio ou d'un écart : à écrire (zone de saisie), écrite (texte lisible, modifiable), ou sans objet.
 *  offer : l'explication est facultative, la zone ne s'ouvre qu'à la demande. Ctrl/Cmd + Entrée enregistre, Échap referme. */
export function Explain({ noteKey, st, saved, notes, setNotes, busy, onSubmit, placeholder = 'Pourquoi ce ratio ? Hausse réelle, saison, événement…', offer }: {
  /** Clé du brouillon dans `notes` (un brouillon survit au changement d'étape). */
  noteKey: string; st: 'todo' | 'done' | 'none'; saved: SavedNote; notes: Record<string, string>;
  setNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>; busy?: boolean;
  /** Le texte à enregistrer, ou null pour retirer l'explication. */
  onSubmit: (note: string | null) => Promise<void> | void;
  placeholder?: string; offer?: string;
}) {
  const draft = notes[noteKey];
  const close = () => setNotes((n) => { const { [noteKey]: _drop, ...rest } = n; return rest; });
  if (st === 'done' && draft === undefined) return (
    <div>
      <p className="text-xs whitespace-pre-wrap text-foreground">{saved?.note}</p>
      <div className="mt-0.5 text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-2">
        <span className="inline-flex items-center gap-1 text-good"><CheckCircle2 className="w-3 h-3" />expliqué</span>
        <span>{saved?.by ?? ''}{saved?.at ? ` le ${dateFr(saved.at)}` : ''}</span>
        <Button variant="link" size="sm" className="h-auto p-0 text-[11px]" onClick={() => setNotes((n) => ({ ...n, [noteKey]: saved?.note ?? '' }))}>Modifier</Button>
      </div>
    </div>
  );
  if (st === 'none' && draft === undefined) return offer
    ? <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setNotes((n) => ({ ...n, [noteKey]: '' }))}><MessageSquare className="w-3.5 h-3.5 mr-1.5" />{offer}</Button>
    : <span className="text-xs text-muted-foreground/70">—</span>;
  const val = draft ?? '';
  const canCancel = !!saved || (!!offer && st === 'none');
  const submit = async () => { if (busy || (!val.trim() && !saved)) return; await onSubmit(val.trim() ? val : null); close(); };
  return (
    <div>
      {saved?.stale && draft === undefined && <p className="mb-1 text-[11px] text-warn">À revoir : « {saved.note} »{saved.by ? ` (${saved.by}${saved.at ? `, ${dateFr(saved.at)}` : ''})` : ''} portait sur une autre valeur, qui a changé depuis.</p>}
      <textarea rows={2} value={val} autoFocus={draft !== undefined && st !== 'todo'} onChange={(e) => setNotes((n) => ({ ...n, [noteKey]: e.target.value }))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); }
          else if (e.key === 'Escape' && canCancel) { e.preventDefault(); close(); }
        }}
        placeholder={placeholder} aria-label="Explication" className="w-full bg-background border rounded px-2 py-1 text-xs text-foreground resize-y" />
      <div className="mt-1 flex items-center gap-2">
        <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy || (!val.trim() && !saved)} onClick={() => void submit()} title="Ctrl ou Cmd + Entrée">Enregistrer</Button>
        {canCancel && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={close}>Annuler</Button>}
      </div>
    </div>
  );
}

// Téléphone : étiquette, libellé (l'écart passe sous le libellé), lien ; à partir de la tablette, les trois montants en colonnes.
const CHECK_GRID = 'grid gap-x-3 grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[124px_minmax(0,1fr)_repeat(3,108px)_52px]';
const NATURE_ORDER: CheckNature[] = ['croise', 'interne', 'historique', 'plausibilite'];
const NATURE_CLS: Record<CheckNature, string> = {
  croise: 'bg-info/[0.07] text-info border-info/30', interne: 'bg-primary/[0.06] text-primary border-primary/25',
  historique: 'bg-muted text-muted-foreground border-border', plausibilite: 'bg-muted text-muted-foreground border-border',
};
const sourceLabel = (s: CheckSource) => (isDocKind(s.kind) ? `${DOC_KIND_LABELS[s.kind]} · ${s.file}` : s.file);
const LINK = 'h-auto p-0 text-xs font-normal whitespace-normal text-left break-all gap-0.5';

/** D'où vient un contrôle : ce qu'il compare, les pièces à son origine et les chiffres du mois en jeu.
 *  Une pièce s'ouvre dans le tiroir ; un chiffre s'ouvre à côté de sa pièce : c'est là qu'un écart se corrige. */
function Origin({ c, onOpenRow, hasFile, onOpenFile }: { c: CrossCheck; onOpenRow: (id: string, file?: string) => void; hasFile: (name: string) => boolean; onOpenFile: (name: string) => void }) {
  if (!c.nature) return null;
  const nat = NATURE_LABELS[c.nature], sources = c.sources ?? [], rows = c.rows ?? [];
  // « Des sources indépendantes disent la même chose » ne s'écrit que si deux sources au moins ont été retrouvées
  // (une saisie à la main ou une échéance notée au dossier compte comme une source).
  const proven = c.status === 'ok' && !(c.nature === 'croise' && sources.length < 2);
  return (
    <div className="mt-1 rounded border bg-background/70 px-2 py-1.5 space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${NATURE_CLS[c.nature]}`} title={nat.hint}>{nat.label}</span>
        <span>{proven ? nat.proves : nat.what}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-foreground">{sources.length > 1 ? 'Sources' : 'Source'} :</span>
        {!sources.length && <span>aucune pièce rattachée, le contrôle repose sur les chiffres lus.</span>}
        {sources.map((s, i) => hasFile(s.file)
          ? <Button key={i} variant="link" className={LINK} onClick={() => onOpenFile(s.file)} title="Ouvrir la pièce"><FileText className="w-3 h-3 shrink-0" />{sourceLabel(s)}</Button>
          : s.rowId
          ? <Button key={i} variant="link" className={LINK} onClick={() => onOpenRow(s.rowId!, s.file)} title={s.kind === 'dossier' ? 'Ouvrir le chiffre saisi' : 'Ouvrir la pièce à côté du chiffre'}>{sourceLabel(s)}<ArrowRight className="w-3 h-3 shrink-0" /></Button>
          : <span key={i} className="break-all">{sourceLabel(s)}</span>).reduce<React.ReactNode[]>((acc, x, i) => (i ? [...acc, <span key={`s${i}`} className="text-muted-foreground/50">·</span>, x] : [x]), [])}
        {c.nature === 'croise' && sources.length === 1 && <span>(seule source retrouvée ce mois pour ce contrôle)</span>}
      </div>
      {c.ai_read?.length ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-warn">
          <span>Repère lu par l'IA, à confirmer :</span>
          {c.ai_read.map((f) => hasFile(f)
            ? <Button key={f} variant="link" className={LINK} onClick={() => onOpenFile(f)} title="Ouvrir la pièce"><FileText className="w-3 h-3 shrink-0" />{f}</Button>
            : <span key={f} className="break-all">{f}</span>)}
        </div>
      ) : null}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-foreground">{rows.length > 1 ? 'Chiffres en jeu' : 'Chiffre en jeu'} :</span>
          {rows.map((r) => <Button key={r.id} variant="link" className={LINK} onClick={() => onOpenRow(r.id)} title="Ouvrir le chiffre à côté de sa pièce, pour le vérifier ou le corriger">{r.label}<ArrowRight className="w-3 h-3 shrink-0" /></Button>)}
        </div>
      )}
    </div>
  );
}

export function ChecksList({ checks, review, busy, onSave, onOpenRow, onAsk, files, coverage, conclusion, title = 'Contrôles du mois', hint, embedded = false, notes: notesIn, setNotes: setNotesIn }: {
  /** Les contrôles notés du mois, mis en forme par crossChecksOf (verdict unique). */
  checks: CrossCheck[];
  /** Notes de l'équipe pour le mois : l'explication d'un écart y est lue, avec le montant qu'elle jugeait. */
  review: AuditReview | null;
  busy?: boolean;
  onSave: (patch: AuditPatch) => Promise<void> | void;
  /** Ouvrir un chiffre à côté de sa pièce (geste « Trancher »). */
  onOpenRow: (id: string, file?: string) => void;
  /** Aller aux pièces à demander au client (geste « Demander la pièce »). */
  onAsk?: () => void;
  /** Pièces déposées du mois : une pièce citée par un contrôle s'ouvre dans le tiroir, sans quitter l'écran. */
  files?: { id: string; original_name: string | null }[];
  /** Tests non réalisés faute de pièce et cycles qui n'ont pas tourné, dits sous leur cycle. */
  coverage?: AuditCoverage | null;
  conclusion?: AuditConclusion | null;
  title?: string; hint?: React.ReactNode;
  /** Dans une carte qui a déjà son titre (Vérifier) : sans cadre ni titre. */
  embedded?: boolean;
  /** Brouillons d'explication tenus par l'écran parent (ils survivent au changement d'étape de l'audit). */
  notes?: Record<string, string>; setNotes?: React.Dispatch<React.SetStateAction<Record<string, string>>>;
}) {
  const [ownNotes, setOwnNotes] = useState<Record<string, string>>({});
  const notes = notesIn ?? ownNotes, setNotes = setNotesIn ?? setOwnNotes;
  const [doc, setDoc] = useState<{ file_id: string; file: string } | null>(null);
  const fileId = (name: string) => files?.find((f) => f.original_name === name)?.id;
  const hasFile = (name: string) => !!fileId(name);
  const openFile = (name: string) => { const id = fileId(name); if (id) setDoc({ file_id: id, file: name }); };

  const saved = (c: CrossCheck): SavedNote => { const n = checkNote(review, c.id); return n ? { ...n, ...(staleNote(n, c.gap) ? { stale: true } : {}) } : undefined; };
  const told = (c: CrossCheck) => !!c.explained || (!!saved(c)?.note?.trim() && !saved(c)?.stale);
  const isGap = (c: CrossCheck) => c.status === 'material' || c.status === 'minor';
  const open = (c: CrossCheck) => isOpenCheck(c) && !told(c);
  const todo = checks.filter(open);
  // Un écart traité depuis l'ouverture reste dans « À traiter » jusqu'à ce qu'on quitte l'écran : il ne disparaît pas sous la main.
  const [seen, setSeen] = useState<Set<string>>(() => new Set(todo.map((c) => c.id)));
  const todoIds = todo.map((c) => c.id).join('|');
  useEffect(() => {
    setSeen((s) => (todo.every((c) => s.has(c.id)) ? s : new Set([...s, ...todo.map((c) => c.id)])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todoIds]);
  const [show, setShow] = useState<'todo' | 'all'>(todo.length ? 'todo' : 'all');
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [allOpen, setAllOpen] = useState(false);
  const rank: Record<CheckStatus, number> = { material: 0, minor: 1, na: 2, ok: 3 };
  const list = (show === 'todo' ? checks.filter((c) => open(c) || seen.has(c.id)) : checks).slice()
    .sort((a, b) => Number(told(a)) - Number(told(b)) || rank[a.status] - rank[b.status]);
  const missingOf = (cycle: string) => (show === 'all' ? (coverage?.not_covered ?? []).filter((x) => x.cycle === cycle) : []);
  const failedOf = (cycle: string) => (coverage?.failed ?? []).find((f) => f.cycle === cycle);
  const known = (c: CrossCheck) => !!c.cycle && c.cycle in CYCLE_LABELS;
  const groups = [...CYCLE_ORDER.map((k) => ({ key: k as string, label: CYCLE_LABELS[k], items: list.filter((c) => c.cycle === k) })),
    { key: 'autres', label: 'Autres contrôles', items: list.filter((c) => !known(c)) }]
    .filter((g) => g.items.length || missingOf(g.key).length || failedOf(g.key));
  const n = (f: (c: CrossCheck) => boolean) => checks.filter(f).length;
  const toggle = (id: string) => setOpened((s) => { const t = new Set(s); if (t.has(id)) t.delete(id); else t.add(id); return t; });
  const cell = (c: CrossCheck, x: number | null) => (c.kind === 'engine' || c.kind === 'variation' || x == null ? '' : fmt(x, c.unit));
  const gapOf = (c: CrossCheck) => (c.gap == null || Math.abs(c.gap) < 0.005 ? '' : `${c.gap > 0 ? '+' : '−'}${fmt(Math.abs(c.gap), c.unit)}`);
  const main = (c: CrossCheck) => c.rowId ?? c.rows?.[0]?.id;
  const summary = (items: CrossCheck[]) => {
    const g = items.filter(isGap).length, na = items.filter((c) => c.status === 'na').length, ok = items.length - g - na;
    return [g ? `${g} en écart` : '', na ? `${na} non contrôlable${na > 1 ? 's' : ''}` : '', ok ? (g || na ? `${ok} concorde${ok > 1 ? 'nt' : ''}` : 'tout concorde') : ''].filter(Boolean).join(' · ');
  };
  const notCovered = coverage?.not_covered ?? [];
  const toldCount = n((c) => isGap(c) && told(c));
  const filter = <Segmented<'todo' | 'all'> size="sm" label="Contrôles affichés" value={show} onPick={setShow}
    options={[['todo', `À traiter (${todo.length})`, 'Écarts au-dessus du seuil, écarts à trancher et variations, pas encore expliqués'], ['all', `Tous (${checks.length})`]]} />;

  const body = (
    <>
      {conclusion && (
        <details className={`mb-3 rounded-md border px-3 py-2 text-sm ${CONCLUSION_TONE[conclusion.level] ?? ''}`}>
          <summary className="cursor-pointer font-semibold">Conclusion du mois : {conclusion.title}.</summary>
          <p className="mt-1 text-xs">{conclusion.text}</p>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {/* Un écart expliqué sort de son compteur : il est compté à part, « expliqué ». */}
        <Pill n={n((c) => c.status === 'material' && !told(c))} label="écart significatif" cls={CHECK.material.cls} />
        <Pill n={n((c) => c.status === 'minor' && !isVariation(c) && !told(c))} label="écart mineur" cls={CHECK.minor.cls} />
        <Pill n={n((c) => c.status === 'minor' && isVariation(c) && !told(c))} label="à expliquer" cls={CHECK.minor.cls} />
        <Pill n={n((c) => c.status === 'na')} label="non contrôlable" cls="bg-muted/40 text-foreground border-border" />
        <Pill n={n((c) => c.status === 'ok')} label={n((c) => c.status === 'ok') > 1 ? 'concordent' : 'concorde'} cls={CHECK.ok.cls} />
        {toldCount > 0 && <span className="text-xs text-good inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{toldCount} expliqué{toldCount > 1 ? 's' : ''}</span>}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {show === 'all' && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { setAllOpen((v) => !v); setOpened(new Set()); }}>{allOpen ? 'Replier les détails' : 'Déplier les détails'}</Button>}
          {embedded && filter}
        </span>
      </div>
      {/* Ce que les contrôles du mois prouvent : combien croisent vraiment deux sources, combien ne sont qu'un calcul refait. */}
      {show === 'all' && (
        <p className="mt-2 text-xs text-muted-foreground flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span>Ce qu'ils comparent :</span>
          {NATURE_ORDER.filter((k) => n((c) => c.nature === k) > 0).map((k) => (
            <span key={k} title={NATURE_LABELS[k].hint} className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${NATURE_CLS[k]}`}><b className="num">{n((c) => c.nature === k)}</b> {NATURE_LABELS[k].label}</span>
          ))}
          <span>Seul « entre sources » confirme un chiffre par une autre pièce.</span>
        </p>
      )}
      {!list.length && (
        <p className="mt-3 text-sm text-good flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{show === 'todo' ? 'Rien à traiter : aucun écart au-dessus du seuil, aucune variation à expliquer.' : 'Aucun contrôle n\'a tourné ce mois.'}</span>
          {show === 'todo' && checks.length > 0 && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-foreground" onClick={() => setShow('all')}>Voir les {checks.length} contrôles<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>}
        </p>
      )}
      {/* Écran très large : deux colonnes équilibrées en hauteur (un cycle long ne laisse pas de vide à côté de lui). */}
      <div className={`mt-3 gap-4 ${embedded ? '' : 'min-[2100px]:columns-2'}`}>
        {groups.map((g) => {
          const missing = missingOf(g.key), failed = failedOf(g.key);
          return (
            <section key={g.key} className="border rounded-lg overflow-hidden min-w-0 mb-4 last:mb-0 break-inside-avoid">
              <div className={`${CHECK_GRID} items-baseline px-3 py-1.5 bg-muted/40 border-b text-xs`}>
                <span className="col-span-2 flex flex-wrap items-baseline gap-x-3 min-w-0">
                  <span className="font-semibold uppercase tracking-wide">{g.label}</span>
                  <span className="text-muted-foreground">{[summary(g.items), missing.length ? `${missing.length} non couvert${missing.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</span>
                </span>
                {['Attendu', 'Constaté', 'Écart'].map((h) => <span key={h} className="hidden sm:block text-right text-[11px] uppercase tracking-wide text-muted-foreground">{h}</span>)}
                <span />
              </div>
              {/* Cycle qui n'a pas tourné (erreur du moteur, C30) : dit sous son titre, jamais passé sous silence. */}
              {failed && (
                <p className="px-3 py-2 text-xs text-bad bg-bad/[0.05] border-b flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Ce cycle n'a pas tourné : erreur du moteur ({failed.error}). Ses tests manquent ce mois ; les autres cycles sont là. Relance la lecture du mois, et signale l'erreur si elle revient.</span>
                </p>
              )}
              <ul className="divide-y text-sm">
                {g.items.map((c) => {
                  const fold = c.status === 'ok', isOpen = !fold || allOpen || opened.has(c.id);
                  const done = told(c), rowId = main(c), rowLabel = c.rows?.find((r) => r.id === rowId)?.label;
                  const key = `c:${c.id}`, writing = notes[key] !== undefined;
                  // L'explication s'ouvre d'elle-même quand elle est le geste attendu ; sinon elle se propose à côté du geste.
                  const st = done ? 'done' : isOpenCheck(c) && (c.gesture === 'expliquer' || isVariation(c) || (!rowId && c.gesture !== 'piece')) ? 'todo' : 'none';
                  const act = isGap(c) && !done;
                  return (
                    <li key={c.id} id={`check-${c.id}`} className={`px-3 py-1.5 ${done ? '' : c.status === 'material' ? 'bg-bad/[0.03]' : c.status === 'minor' ? 'bg-warn/[0.03]' : ''}`}>
                      <div className={`${CHECK_GRID} items-baseline`}>
                        <span><span className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${done && isGap(c) ? CHECK.ok.cls : CHECK[c.status].cls}`}>{done && isGap(c) ? (isVariation(c) ? 'expliquée' : 'écart expliqué') : checkLabel(c)}</span></span>
                        {fold
                          ? <button type="button" onClick={() => toggle(c.id)} aria-expanded={isOpen} className="text-left min-w-0 inline-flex items-center gap-1 hover:text-primary">
                              <ChevronRight className={`w-3.5 h-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} /><span className="min-w-0">{c.label}</span>
                            </button>
                          : <span className="min-w-0 font-medium">{c.label}{gapOf(c) && <span className="sm:hidden block text-xs num">Écart {gapOf(c)}</span>}</span>}
                        <span className="hidden sm:block text-right num text-muted-foreground whitespace-nowrap">{cell(c, c.expected)}</span>
                        <span className="hidden sm:block text-right num whitespace-nowrap">{cell(c, c.actual)}</span>
                        <span className={`hidden sm:block text-right num whitespace-nowrap ${fold ? 'text-muted-foreground' : 'font-medium'}`}>{gapOf(c)}</span>
                        <span className="text-right">{rowId && !act && <Button variant="link" className="h-auto p-0 text-xs" onClick={() => onOpenRow(rowId)} title="Ouvrir le chiffre à côté de sa pièce">Voir<ArrowRight className="w-3 h-3 ml-1" /></Button>}</span>
                      </div>
                      {isOpen && (
                        <div className="mt-0.5 sm:pl-[136px] sm:pr-[64px] text-xs text-muted-foreground">
                          {c.detail}
                          {c.action && <div className="text-warn mt-0.5">À faire : {c.action}</div>}
                          <Origin c={c} onOpenRow={onOpenRow} hasFile={hasFile} onOpenFile={openFile} />
                          {isGap(c) && (
                            <div className="mt-1.5 flex flex-wrap items-start gap-x-2 gap-y-1.5">
                              {act && c.gesture !== 'expliquer' && rowId && (
                                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs text-foreground" title="Ouvrir le chiffre à côté de sa pièce, pour choisir entre les sources ou le corriger"
                                  onClick={() => onOpenRow(rowId, c.sources?.find((s) => s.rowId === rowId)?.file)}>
                                  <Scale className="w-3.5 h-3.5 mr-1.5" />{GESTURE_LABELS.trancher}{rowLabel ? ` : ${rowLabel}` : ''}<ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                                </Button>
                              )}
                              {act && c.gesture === 'piece' && onAsk && (
                                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs text-foreground" onClick={onAsk}><FileQuestion className="w-3.5 h-3.5 mr-1.5" />{GESTURE_LABELS.piece}</Button>
                              )}
                              <div className={st !== 'none' || writing ? 'w-full' : ''}>
                                <Explain noteKey={key} st={st} saved={saved(c)} notes={notes} setNotes={setNotes} busy={busy}
                                  onSubmit={(note) => onSave({ checks: { [c.id]: note ? { note, ...(c.gap != null ? { value: c.gap } : {}) } : null } })}
                                  placeholder="L'écart ne se corrige pas ? Dis pourquoi : décalage de date, pièce à venir, erreur de la pièce…" offer="Expliquer l'écart" />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {missing.length > 0 && (
                <details className="px-3 py-1.5 text-xs text-muted-foreground border-t">
                  <summary className="cursor-pointer">Tests non réalisés faute de pièce ({missing.length}) : sans effet sur le score de fiabilité</summary>
                  <ul className="mt-1 space-y-0.5">
                    {missing.map((x, i) => (
                      <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                        <span><span className="text-foreground">{x.test}</span> : {x.missing}</span>
                        {onAsk && <Button variant="link" className="h-auto p-0 text-xs" onClick={onAsk}><FileQuestion className="w-3 h-3 mr-1" />Demander cette pièce</Button>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </div>
      {show === 'todo' && notCovered.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground flex flex-wrap items-baseline gap-x-2">
          <span>{notCovered.length} test{notCovered.length > 1 ? 's' : ''} non réalisé{notCovered.length > 1 ? 's' : ''} faute de pièce, sans effet sur le score.</span>
          <Button variant="link" className="h-auto p-0 text-xs" onClick={() => setShow('all')}>Les voir</Button>
        </p>
      )}
      <SourceDocViewer open={!!doc} onOpenChange={(o) => !o && setDoc(null)} refs={doc ? [{ ...doc, role: 'retenu' }] : []} index={0} title={doc?.file} />
    </>
  );
  if (embedded) return <div className="min-w-0">{body}</div>;
  return (
    <section className="surface p-5 min-w-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h2 className="font-semibold flex items-center gap-2"><Link2 className="w-4 h-4" />{title}</h2>
          {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
        </div>
        {filter}
      </div>
      <div className="mt-3">{body}</div>
    </section>
  );
}
