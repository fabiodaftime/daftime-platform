// Données attendues d'un dossier (phase 59) : la liste de ce qu'on attend du prospect ou du client, son lien de dépôt
// sans compte et les relances. La liste part de l'aide-mémoire de l'activité, puis le directeur financier la règle
// librement (ajouter, retirer, rendre obligatoire). Un élément passe « reçu » quand le prospect le dépose par son lien,
// quand un fichier reconnu de même nature arrive au dossier, ou quand l'équipe le coche.
// Phase 61 : après un call, l'IA propose ce qu'elle a entendu (ajouter, préciser, pas disponible), avec la phrase du
// prospect ; rien ne bouge dans la liste tant que le directeur financier n'a pas accepté.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Copy, ExternalLink, FileQuestion, Link2, Mail, MessageCircle, Pencil, Plus, RefreshCw, Sparkles, Star, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { DOC_CHECKLIST } from '@/lib/docChecklist';
import {
  STATUS_LABEL, acceptSuggestion, addAsks, addRequest, askRequest, autoRemindPatch, createLink, deleteRequest, depotUrl, initFromTemplate, leadOf, loadLink, loadRequests,
  loadSuggestions, noteManualReminder, rejectSuggestion, updateLink, updateRequest, type DocRequest, type DocStatus, type DocSuggestion, type LeadContact,
  type UploadLink,
} from '@/lib/docRequests';
import { MAX_REMINDERS, isMissing, missingItems, progress, reminderText } from '../../../supabase/functions/_shared/docRequests';
import { useGmailCompose } from '@/lib/gmail';
import type { PieceAsk } from '../../../supabase/functions/_shared/reliability';
import { askConfirm } from '@/components/common/ConfirmDialog';

const VIA: Record<string, string> = { lien: 'déposé par le lien', espace: 'déposé depuis son espace', auto: 'fichier reconnu', equipe: "coché par l'équipe" };
const STATUS_TONE: Record<DocStatus, string> = {
  attendu: 'border-warn/40 bg-warn/[0.07] text-warn',
  recu: 'border-good/40 bg-good/[0.07] text-good',
  a_refaire: 'border-bad/40 bg-bad/[0.07] text-bad',
  non_dispo: 'border-border bg-muted text-muted-foreground',
};
const ACTION: Record<DocSuggestion['action'], { label: string; tone: string }> = {
  ajouter: { label: 'Ajouter', tone: 'bg-info/15 text-info' },
  preciser: { label: 'Préciser', tone: 'bg-primary/10 text-primary' },
  pas_dispo: { label: 'Pas disponible', tone: 'bg-muted text-muted-foreground' },
};
const mmss = (s: number | null) => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
const callDay = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '');

/** Propositions de l'IA d'après les calls : le directeur financier accepte (au besoin après retouche) ou écarte. */
function Suggestions({ list, busy, onAccept, onReject, templateLabel, listEmpty }: {
  list: DocSuggestion[]; busy: string | null; templateLabel?: string; listEmpty: boolean;
  onAccept: (s: DocSuggestion, edit?: { label?: string; required?: boolean }) => void; onReject: (s: DocSuggestion) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [req, setReq] = useState(false);
  if (!list.length) return null;
  return (
    <div className="rounded-xl border border-primary/25 bg-primary/[0.03] p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium"><Sparkles className="w-4 h-4 text-primary" /> Proposé par l'IA d'après le call <span className="text-muted-foreground font-normal">({list.length})</span></div>
        {list.length > 1 && <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!!busy} onClick={() => list.forEach((s) => onAccept(s))}>Tout accepter</Button>}
      </div>
      <p className="text-xs text-muted-foreground">
        Rien ne change dans la liste tant que tu n'as pas accepté.{listEmpty && templateLabel ? ` Accepter part de l'aide-mémoire ${templateLabel}, puis applique la proposition.` : ''}
      </p>
      <ul className="space-y-2">
        {list.map((s) => (
          <li key={s.id} className="rounded-lg border bg-background px-3 py-2.5 text-sm space-y-1.5">
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5">
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${ACTION[s.action].tone}`}>{ACTION[s.action].label}</span>
              <div className="min-w-[12rem] flex-1">
                {editing === s.id ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input value={draft} onChange={(e) => setDraft(e.target.value)} className="h-8 flex-1 min-w-[180px]" aria-label="Libellé de la donnée" autoFocus />
                    {s.action !== 'pas_dispo' && <label className="flex items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={req} onChange={(e) => setReq(e.target.checked)} /> Obligatoire</label>}
                  </div>
                ) : (
                  <>
                    {s.action === 'preciser' && s.target_label && <span className="text-muted-foreground line-through mr-1.5">{s.target_label}</span>}
                    <span className="font-medium">{s.action === 'pas_dispo' ? (s.target_label ?? s.label) : s.label}</span>
                    {s.required && s.action !== 'pas_dispo' && <Star className="inline w-3.5 h-3.5 ml-1 -mt-0.5 fill-primary text-primary" aria-label="obligatoire" />}
                    {s.note && s.action !== 'pas_dispo' && <span className="block text-xs text-muted-foreground">{s.note}</span>}
                  </>
                )}
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {editing === s.id ? (
                  <>
                    <Button size="sm" className="h-7 px-2 text-xs" disabled={!draft.trim() || !!busy} onClick={() => { onAccept(s, { label: draft, required: req }); setEditing(null); }}><Check className="w-3.5 h-3.5 mr-1" /> Accepter</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditing(null)}>Annuler</Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => onAccept(s)}><Check className="w-3.5 h-3.5 mr-1" /> Accepter</Button>
                    {s.action !== 'pas_dispo' && (
                      <button className="p-1 text-muted-foreground hover:text-foreground" aria-label={`Retoucher ${s.label}`} title="Retoucher avant d'accepter"
                        onClick={() => { setEditing(s.id); setDraft(s.label); setReq(s.required); }}><Pencil className="w-3.5 h-3.5" /></button>
                    )}
                    <button className="p-1 text-muted-foreground hover:text-destructive" aria-label={`Écarter ${s.label}`} title="Écarter" disabled={!!busy} onClick={() => onReject(s)}><X className="w-4 h-4" /></button>
                  </>
                )}
              </div>
            </div>
            {s.quote && (
              <p className="text-xs text-muted-foreground italic border-l-2 border-primary/25 pl-2">
                « {s.quote} »<span className="not-italic"> · call{s.call?.started_at ? ` du ${callDay(s.call.started_at)}` : ''}{s.at_s != null ? ` à ${mmss(s.at_s)}` : ''}</span>
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const ASK_STATE: Record<DocStatus, string> = { attendu: 'Demandée', recu: 'Reçue', a_refaire: 'À refaire', non_dispo: 'Pas disponible' };

/** Pièces qui justifieraient les chiffres fragiles du mois : l'équipe les ajoute à la liste, elles suivent alors le lien et les relances. */
function Asks({ asks, month, items, busy, onAdd }: {
  asks: PieceAsk[]; month?: string; items: DocRequest[]; busy: boolean; onAdd: (list: PieceAsk[]) => void;
}) {
  if (!asks.length) return null;
  const todo = asks.filter((a) => !askRequest(items, a.label));
  return (
    <div className="rounded-xl border border-warn/30 bg-warn/[0.03] p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <FileQuestion className="w-4 h-4 text-warn" /> À demander pour justifier les chiffres{month ? `, ${month}` : ''}
          <span className="text-muted-foreground font-normal">({todo.length ? `${todo.length} à ajouter` : 'tout est demandé'})</span>
        </div>
        {todo.length > 1 && <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => onAdd(todo)}>Tout ajouter</Button>}
      </div>
      <p className="text-xs text-muted-foreground">
        Ces montants sont estimés, déclarés ou sans pièce dans le rapport, ou un contrôle du mois n'a pas pu tourner sans la pièce. Une fois ajoutée, la demande est obligatoire : le client la voit sur son lien de dépôt et elle entre dans les relances.
      </p>
      <ul className="space-y-2">
        {asks.map((a) => {
          const r = askRequest(items, a.label);
          return (
            <li key={a.key} className="rounded-lg border bg-background px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
                <div className="min-w-[12rem] flex-1">
                  <span className="font-medium">{a.label}</span>
                  <span className="block text-xs text-muted-foreground">{a.note}</span>
                  {a.lifts.length > 0 && <span className="block text-xs text-warn mt-0.5">Justifierait : {a.lifts.join(' · ')}</span>}
                  {a.tests?.length ? <span className="block text-xs text-muted-foreground mt-0.5">Ferait tourner : {a.tests.join(' · ')}</span> : null}
                </div>
                {r
                  ? <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-xs font-medium ${STATUS_TONE[r.status]}`}>{ASK_STATE[r.status]}</span>
                  : <Button size="sm" variant="outline" className="h-7 px-2 text-xs shrink-0" disabled={busy} onClick={() => onAdd([a])}><Plus className="w-3.5 h-3.5 mr-1" /> Ajouter à la liste</Button>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '');

export function DocRequestsPanel({ clientId, clientName, activitySlug, userId, onChange, collapsible = false, asks, asksMonth, focusAsks, onAsksShown }: {
  clientId: string; clientName: string; activitySlug?: string | null; userId: string | null; onChange?: () => void;
  /** Pièces qui justifieraient les chiffres fragiles du mois ouvert (et ce mois, en clair). */
  asks?: PieceAsk[]; asksMonth?: string;
  /** Vrai quand on arrive ici pour ces pièces (depuis le contrôle qualité) : le panneau s'ouvre et se montre. */
  focusAsks?: boolean; onAsksShown?: () => void;
  /** Page Données : un bandeau replié (progression des demandes) qui s'ouvre au clic. */
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(!collapsible);
  const [items, setItems] = useState<DocRequest[] | null>(null);
  const [sugg, setSugg] = useState<DocSuggestion[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [link, setLink] = useState<UploadLink | null>(null);
  const [lead, setLead] = useState<LeadContact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newRequired, setNewRequired] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);   // message de relance, modifiable avant envoi
  const gmail = useGmailCompose();
  const [addingAsks, setAddingAsks] = useState(false);
  const root = useRef<HTMLElement>(null);

  const reload = useCallback(async () => {
    try {
      const [r, l, ld, sg] = await Promise.all([loadRequests(clientId), loadLink(clientId), leadOf(clientId), loadSuggestions(clientId).catch(() => [] as DocSuggestion[])]);
      setItems(r); setLink(l); setLead(ld); setSugg(sg); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [clientId]);
  useEffect(() => { reload(); }, [reload]);

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await reload(); onChange?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  // Décisions une à une (« Tout accepter » les enchaîne) : la liste est relue entre deux, une précision vise la bonne ligne.
  const queue = useRef(Promise.resolve());
  const decide = (s: DocSuggestion, fn: () => Promise<unknown>) => {
    queue.current = queue.current.then(async () => {
      setDeciding(s.id);
      try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
      await reload(); onChange?.(); setDeciding(null);
    });
  };
  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 2000); } catch { /* presse-papiers indisponible */ }
  };

  // Arrivée depuis le contrôle qualité : on ouvre le panneau et on l'amène à l'écran, une fois la liste chargée.
  const loaded = items !== null;
  useEffect(() => {
    if (!focusAsks || !loaded) return;
    setOpen(true);
    // Minuterie plutôt que requestAnimationFrame : elle part aussi quand l'onglet n'est pas au premier plan.
    const t = setTimeout(() => { root.current?.scrollIntoView({ block: 'start' }); onAsksShown?.(); }, 60);
    return () => clearTimeout(t);
  }, [focusAsks, loaded, onAsksShown]);
  const asksTodo = useMemo(() => (asks ?? []).filter((a) => !askRequest(items ?? [], a.label)), [asks, items]);
  const addAsk = (list: PieceAsk[]) => { setAddingAsks(true); act(() => addAsks(clientId, list, items ?? [])).finally(() => setAddingAsks(false)); };

  const p = useMemo(() => progress(items ?? []), [items]);
  const groups = useMemo(() => {
    const m = new Map<string, DocRequest[]>();
    for (const r of items ?? []) { const g = r.grp || 'Autres'; m.set(g, [...(m.get(g) ?? []), r]); }
    return [...m.entries()];
  }, [items]);
  const missing = (items ?? []).filter(isMissing);
  const url = link && !link.revoked_at ? depotUrl(link.token) : null;
  const template = activitySlug ? DOC_CHECKLIST[activitySlug] : undefined;
  const draft = url ? reminderText({ firstName: link?.contact_name ?? lead?.name, establishment: clientName, link: url, missing: missingItems(missing) }) : '';
  const text = message ?? draft;
  const phone = (link?.contact_phone ?? lead?.phone ?? '').replace(/[^0-9]/g, '');
  const email = link?.contact_email ?? lead?.email ?? '';

  if (items === null) return <div className="surface p-5 text-sm text-muted-foreground">Chargement des données attendues…</div>;

  return (
    <section ref={root} className="surface p-5 sm:p-6 min-w-0 scroll-mt-24">
      <div className={`flex items-start justify-between gap-3 flex-wrap ${open ? 'mb-4' : ''}`}>
        <div className="min-w-0">
          {collapsible
            ? <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="font-semibold inline-flex items-center gap-1.5 hover:text-primary">
                <ChevronRight className={`w-4 h-4 transition-transform ${open ? 'rotate-90' : ''}`} />Demandes au client, lien de dépôt et relances
                {sugg.length > 0 && <span className="ml-1 text-[11px] font-medium rounded-full px-1.5 py-0.5 bg-primary/10 text-primary">{sugg.length} proposée{sugg.length > 1 ? 's' : ''} par l'IA</span>}
                {asksTodo.length > 0 && <span className="ml-1 text-[11px] font-medium rounded-full px-1.5 py-0.5 bg-warn/15 text-warn">{asksTodo.length} pièce{asksTodo.length > 1 ? 's' : ''} à demander</span>}
              </button>
            : <h2 className="font-semibold">Données attendues</h2>}
          {(open || !collapsible) && <p className="text-sm text-muted-foreground">Ce qu'il nous faut du client pour son tableau de bord. Il dépose par son lien, sans compte ; la liste se coche seule.</p>}
        </div>
        {items.length > 0 && (
          <div className="min-w-[200px]">
            <div className="text-sm"><span className="font-semibold num">{p.requiredDone}/{p.required}</span> obligatoires reçues <span className="text-muted-foreground">· {p.done}/{p.total} au total</span></div>
            <div className="mt-1.5 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-[hsl(var(--good))] transition-all" style={{ width: `${p.required ? (100 * p.requiredDone) / p.required : 0}%` }} /></div>
          </div>
        )}
      </div>
      {error && <p className="mb-3 text-sm text-destructive">{error}</p>}

      {open && <div className="grid gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start">
        {/* ── La liste ── */}
        <div className="min-w-0 space-y-4">
          <Asks asks={asks ?? []} month={asksMonth} items={items} busy={addingAsks} onAdd={addAsk} />
          <Suggestions list={sugg} busy={deciding} templateLabel={template?.label} listEmpty={items.length === 0}
            onAccept={(s, edit) => decide(s, () => acceptSuggestion(s, { clientId, activitySlug, userId }, edit))}
            onReject={(s) => decide(s, () => rejectSuggestion(s.id, userId))} />
          {items.length === 0 ? (
            <div className="rounded-xl border border-dashed p-5 text-sm">
              <p className="text-muted-foreground mb-3">Aucune donnée attendue pour ce dossier.</p>
              <div className="flex flex-wrap gap-2">
                {template && <Button size="sm" onClick={() => act(() => initFromTemplate(clientId, activitySlug!))}>Partir de l'aide-mémoire {template.label}</Button>}
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="w-3.5 h-3.5 mr-1.5" /> Liste vide</Button>
              </div>
              {!template && <p className="mt-2 text-xs text-muted-foreground">Choisis l'activité du dossier dans ses réglages pour partir d'un aide-mémoire.</p>}
            </div>
          ) : groups.map(([g, rows]) => (
            <div key={g}>
              <div className="eyebrow mb-1.5">{g}</div>
              <ul className="divide-y rounded-xl border">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-start gap-3 px-3 py-2.5">
                    <select value={r.status} aria-label={`Statut de ${r.label}`}
                      onChange={(e) => { const status = e.target.value as DocStatus; act(() => updateRequest(r.id, { status, received_via: status === 'recu' ? 'equipe' : null, ...(status !== 'a_refaire' ? { redo_reason: null } : {}) })); }}
                      className={`h-7 shrink-0 rounded-md border px-1.5 text-xs font-medium outline-none ${STATUS_TONE[r.status]}`}>
                      {(Object.keys(STATUS_LABEL) as DocStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                    <div className="min-w-0 flex-1 text-sm">
                      <span className={isMissing(r) ? 'font-medium' : 'text-muted-foreground'}>{r.label}</span>
                      {r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}
                      {r.status === 'a_refaire' && (
                        <Input key={`${r.id}-${r.redo_reason ?? ''}`} defaultValue={r.redo_reason ?? ''} maxLength={500}
                          placeholder="Ce qui ne va pas, en une phrase (le client le lit)" aria-label={`Pourquoi ${r.label} est à refaire`}
                          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (r.redo_reason ?? '')) act(() => updateRequest(r.id, { redo_reason: v || null })); }}
                          className="mt-1.5 h-8 text-xs" />
                      )}
                      {r.status === 'recu' && r.received_via && <span className="block text-[11px] text-[hsl(var(--good))]">{VIA[r.received_via]}</span>}
                    </div>
                    <button onClick={() => act(() => updateRequest(r.id, { required: !r.required }))} title={r.required ? 'Obligatoire (cliquer pour rendre facultatif)' : 'Facultatif (cliquer pour rendre obligatoire)'}
                      aria-label={r.required ? 'Rendre facultatif' : 'Rendre obligatoire'} className="p-1 shrink-0">
                      <Star className={`w-4 h-4 ${r.required ? 'fill-primary text-primary' : 'text-muted-foreground/50'}`} />
                    </button>
                    <button onClick={() => act(() => deleteRequest(r.id))} aria-label={`Retirer ${r.label}`} className="p-1 shrink-0 text-muted-foreground/60 hover:text-destructive">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {(adding || items.length > 0) && (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => {
              e.preventDefault();
              if (!newLabel.trim()) return;
              act(() => addRequest(clientId, newLabel, newRequired, (items.at(-1)?.position ?? items.length) + 1).then(() => setNewLabel('')));
            }}>
              <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Ajouter une donnée attendue (ex. relevé du compte en HKD)" className="h-9 flex-1 min-w-[220px]" />
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={newRequired} onChange={(e) => setNewRequired(e.target.checked)} /> Obligatoire</label>
              <Button type="submit" size="sm" variant="outline" disabled={!newLabel.trim()}><Plus className="w-3.5 h-3.5 mr-1" /> Ajouter</Button>
            </form>
          )}
          <p className="text-xs text-muted-foreground"><Star className="inline w-3 h-3 fill-primary text-primary -mt-0.5" /> obligatoire : c'est ce qui déclenche les relances.</p>
        </div>

        {/* ── Le lien et les relances ── */}
        <div className="min-w-0 space-y-4">
          <div className="rounded-xl border p-4 space-y-3">
            <div className="flex items-center gap-2 font-medium text-sm"><Link2 className="w-4 h-4 text-primary" /> Lien de dépôt sans compte</div>
            {!url ? (
              <>
                <p className="text-[13px] text-muted-foreground">Le client y voit ce qui manque et dépose ses fichiers directement dans ce dossier. Pas de compte à créer.</p>
                <Button size="sm" onClick={() => act(() => createLink(clientId, userId, lead))}>Créer le lien</Button>
              </>
            ) : (
              <>
                <div className="flex gap-2">
                  <Input readOnly value={url} className="h-9 text-xs font-mono" onFocus={(e) => e.currentTarget.select()} />
                  <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => copy('url', url)}>{copied === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}</Button>
                  <Button size="sm" variant="outline" className="h-9 shrink-0" asChild><a href={url} target="_blank" rel="noopener noreferrer" aria-label="Ouvrir la page de dépôt"><ExternalLink className="w-3.5 h-3.5" /></a></Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{link?.last_upload_at ? `Dernier dépôt : ${day(link.last_upload_at)}` : 'Aucun dépôt par ce lien pour l\'instant.'}</span>
                  <button className="inline-flex items-center gap-1 hover:text-foreground" title="L'ancien lien cesse de marcher"
                    onClick={async () => { if (await askConfirm({ title: 'Créer un nouveau lien de dépôt ?', description: 'L’ancien lien cessera de marcher : envoie le nouveau à ton contact.', confirmLabel: 'Créer le lien' })) act(() => createLink(clientId, userId, lead)); }}>
                    <RefreshCw className="w-3 h-3" /> Nouveau lien
                  </button>
                </div>
              </>
            )}
          </div>

          {url && link && (
            <div className="rounded-xl border p-4 space-y-3">
              <div className="font-medium text-sm">Relances</div>
              <div className="grid sm:grid-cols-3 gap-2">
                <Input defaultValue={link.contact_name ?? ''} placeholder="Nom du contact" className="h-9" onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== link.contact_name) act(() => updateLink(clientId, { contact_name: v })); }} />
                <Input defaultValue={link.contact_email ?? ''} placeholder="E-mail" type="email" className="h-9" onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== link.contact_email) act(() => updateLink(clientId, { contact_email: v })); }} />
                <Input defaultValue={link.contact_phone ?? ''} placeholder="WhatsApp" className="h-9" onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== link.contact_phone) act(() => updateLink(clientId, { contact_phone: v })); }} />
              </div>

              {missing.length === 0 ? (
                <p className="text-[13px] text-[hsl(var(--good))]">Tout est reçu : rien à relancer.</p>
              ) : (
                <>
                  <textarea value={text} onChange={(e) => setMessage(e.target.value)} rows={7} aria-label="Message de relance"
                    className="w-full rounded-lg border bg-background px-3 py-2 text-[13px] leading-relaxed outline-none focus:ring-2 focus:ring-primary/25" />
                  <div className="flex flex-wrap gap-2">
                    {phone && (
                      <Button size="sm" asChild onClick={() => noteManualReminder(clientId, 'whatsapp', userId).then(reload)}>
                        <a href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-3.5 h-3.5 mr-1.5" /> WhatsApp</a>
                      </Button>
                    )}
                    {email && (
                      <Button size="sm" variant={phone ? 'outline' : 'default'} asChild onClick={() => noteManualReminder(clientId, 'email', userId).then(reload)}>
                        <a href={gmail({ to: email, subject: `Tes documents pour ${clientName}`, body: text })} target="_blank" rel="noopener noreferrer"><Mail className="w-3.5 h-3.5 mr-1.5" /> E-mail</a>
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => { copy('msg', text); noteManualReminder(clientId, 'copie', userId).then(reload); }}>
                      {copied === 'msg' ? <Check className="w-3.5 h-3.5 mr-1.5" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />} Copier
                    </Button>
                    {message !== null && <Button size="sm" variant="ghost" onClick={() => setMessage(null)}>Texte d'origine</Button>}
                  </div>
                  {link.last_reminded_at && <p className="text-xs text-muted-foreground">Dernière relance : {day(link.last_reminded_at)}</p>}
                </>
              )}

              <div className="flex items-start gap-3 border-t pt-3">
                <Switch checked={link.auto_remind} disabled={!link.contact_email} aria-label="Relances automatiques par e-mail"
                  onCheckedChange={(on) => act(() => updateLink(clientId, autoRemindPatch(link, on)))} />
                <div className="text-[13px]">
                  <div className="font-medium">Relances automatiques par e-mail</div>
                  <div className="text-muted-foreground">
                    {!link.contact_email ? 'Renseigne l\'e-mail du contact pour les activer.'
                      : `${MAX_REMINDERS} e-mails au plus (J+2, J+5, J+10), à la charte Daftime, tant qu'une donnée obligatoire manque.`}
                    {link.auto_remind && (link.next_remind_at
                      ? ` Prochain : ${day(link.next_remind_at)} (${link.reminders_sent}/${MAX_REMINDERS} envoyés).`
                      : ` Terminé (${link.reminders_sent}/${MAX_REMINDERS} envoyés).`)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>}
    </section>
  );
}
