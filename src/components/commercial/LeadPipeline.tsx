// Suivi commercial : la liste des leads, par étape. Composant de PRÉSENTATION : il ne parle pas à
// Supabase (voir LeadPipelineContainer), ce qui permet de l'afficher avec des données d'exemple.
//
// Parti pris : une liste filtrée par étape plutôt qu'un tableau à colonnes glissables. On classe un
// lead avec un menu, on voit d'un coup d'œil ce qui est prévu (rendez-vous, prochaine action) et ce
// qui ne l'est pas (« rien de prévu »), et ça reste utilisable sur téléphone.
import { useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, FileText, Mail, Phone, Plus, Search, Trash2, TriangleAlert, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  CLOSED, STAGES, SOURCE_LABEL, adLabel, hasUpcomingBooking, isOverdue, needsAttention, originLabel, relativeDay, sortLeads, stageLabel,
  type Lead, type LeadEvent, type LeadPatch, type LeadStage, type NewLead,
} from '@/lib/leads';

type Filter = 'ouverts' | LeadStage;

const STAGE_TONE: Record<LeadStage, string> = {
  nouveau: 'bg-amber-100 text-amber-800',
  rdv_pris: 'bg-blue-100 text-blue-800',
  rdv_fait: 'bg-indigo-100 text-indigo-800',
  diagnostic: 'bg-violet-100 text-violet-800',
  proposition: 'bg-primary text-primary-foreground',
  gagne: 'bg-emerald-100 text-emerald-800',
  perdu: 'bg-muted text-muted-foreground',
};
const field = 'h-10 w-full rounded-lg border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25';
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function LeadPipeline({
  leads, eventsByLead, advisors, loading, error, canDelete,
  onOpen, onUpdate, onNote, onCreate, onDelete, onOpenDocuments,
}: {
  leads: Lead[];
  /** Historique chargé à l'ouverture d'un lead (absent = pas encore chargé). */
  eventsByLead: Record<string, LeadEvent[] | undefined>;
  advisors: { id: string; name: string }[];
  loading?: boolean;
  error?: string | null;
  canDelete?: boolean;
  onOpen: (id: string) => void;
  onUpdate: (id: string, patch: LeadPatch) => Promise<void> | void;
  onNote: (id: string, text: string) => Promise<void> | void;
  onCreate: (lead: NewLead) => Promise<string | null> | string | null; // renvoie un message d'erreur, ou null
  onDelete: (id: string) => Promise<void> | void;
  /** Absent quand l'utilisateur n'a pas accès aux fichiers des prospects (un collaborateur). */
  onOpenDocuments?: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('ouverts');
  const [origin, setOrigin] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<NewLead>({ email: '', name: '', company: '', phone: '', origin: 'restauration' });
  const [addError, setAddError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = { ouverts: 0 };
    for (const s of STAGES) c[s.key] = 0;
    for (const l of leads) { c[l.stage]++; if (!CLOSED.includes(l.stage)) c.ouverts++; }
    return c;
  }, [leads]);
  const origins = useMemo(() => [...new Set(leads.map((l) => l.origin).filter(Boolean) as string[])].sort(), [leads]);
  const upcoming = leads.filter((l) => hasUpcomingBooking(l)).length;
  const idle = leads.filter((l) => needsAttention(l)).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sortLeads(leads.filter((l) =>
      (filter === 'ouverts' ? !CLOSED.includes(l.stage) : l.stage === filter) &&
      (!origin || l.origin === origin) &&
      (!needle || [l.name, l.company, l.email, l.phone, l.city, ...(l.alt_emails ?? [])].some((v) => v?.toLowerCase().includes(needle))),
    ));
  }, [leads, filter, origin, q]);

  const toggle = (id: string) => {
    setNote('');
    setConfirmDelete(null);
    if (openId === id) { setOpenId(null); return; }
    setOpenId(id);
    onOpen(id);
  };
  const create = async () => {
    const email = draft.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setAddError('Un e-mail valide est nécessaire : c’est lui qui identifie le lead.'); return; }
    const err = await onCreate({ ...draft, email });
    if (err) { setAddError(err); return; }
    setAddError(null);
    setAdding(false);
    setDraft({ email: '', name: '', company: '', phone: '', origin: draft.origin });
  };
  const tab = (key: Filter, label: string, title?: string) => (
    <button key={key} title={title} onClick={() => setFilter(key)} aria-pressed={filter === key}
      className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm transition ${filter === key ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
      {label} <span className={`ml-1 tabular-nums ${filter === key ? 'opacity-80' : 'text-muted-foreground'}`}>{counts[key] ?? 0}</span>
    </button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="eyebrow">Commercial</span>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Suivi des leads</h1>
          <p className="text-sm text-muted-foreground">
            {counts.ouverts} lead{counts.ouverts > 1 ? 's' : ''} en cours · {upcoming} rendez-vous à venir
            {idle > 0 && <span className="text-amber-700"> · {idle} sans rien de prévu</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onOpenDocuments && <Button variant="outline" size="sm" onClick={onOpenDocuments}><FileText className="mr-1.5 h-4 w-4" /> Envois de documents</Button>}
          <Button size="sm" onClick={() => { setAdding((v) => !v); setAddError(null); }}><Plus className="mr-1.5 h-4 w-4" /> Ajouter un lead</Button>
        </div>
      </div>

      {adding && (
        <div className="surface p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input className={field} placeholder="E-mail *" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <input className={field} placeholder="Nom" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className={field} placeholder="Établissement / société" value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />
            <input className={field} placeholder="Téléphone / WhatsApp" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            <select className={field} value={draft.origin} onChange={(e) => setDraft({ ...draft, origin: e.target.value })} aria-label="Origine">
              {['restauration', 'advisory', 'ecommerce', 'hong-kong', 'autre'].map((o) => <option key={o} value={o}>{originLabel(o)}</option>)}
            </select>
          </div>
          {addError && <p className="mt-3 text-sm text-destructive">{addError}</p>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={create}>Ajouter</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Annuler</Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="-mx-1 flex flex-1 gap-2 overflow-x-auto px-1 pb-1">
          {tab('ouverts', 'En cours', 'Tous les leads ni gagnés ni perdus')}
          {STAGES.map((s) => tab(s.key, s.label, s.hint))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, établissement, e-mail…" className={`${field} pl-9`} />
        </div>
        {origins.length > 1 && (
          <select className={field.replace('w-full', 'w-auto')} value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Filtrer par origine">
            <option value="">Toutes les origines</option>
            {origins.map((o) => <option key={o} value={o}>{originLabel(o)}</option>)}
          </select>
        )}
      </div>

      {error && <div className="rounded-lg border border-destructive px-4 py-2 text-sm text-destructive">{error}</div>}
      {!loading && shown.length === 0 && (
        <p className="surface p-6 text-sm text-muted-foreground">
          {leads.length === 0
            ? 'Aucun lead pour le moment. Ils arrivent ici dès qu’un prospect prend rendez-vous ou envoie ses documents depuis une landing.'
            : 'Aucun lead ne correspond à ce filtre.'}
        </p>
      )}

      <ul className="space-y-2.5">
        {shown.map((l) => {
          const open = openId === l.id;
          const ad = adLabel(l);
          const events = eventsByLead[l.id];
          const tel = l.phone?.replace(/[^0-9]/g, '');
          const overdue = isOverdue(l);
          return (
            <li key={l.id} className="surface overflow-hidden">
              <button onClick={() => toggle(l.id)} aria-expanded={open} className="flex w-full items-start gap-3 p-4 text-left sm:p-5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {l.company || l.name || l.email}
                    {l.company && l.name && <span className="font-normal text-muted-foreground"> · {l.name}</span>}
                  </p>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">
                    {[SOURCE_LABEL[l.source], originLabel(l.origin), ad ? `pub « ${ad} »` : null, l.kind, l.city].filter(Boolean).join(' · ')}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                    {hasUpcomingBooking(l) && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-blue-800"><CalendarClock className="h-4 w-4" /> RDV {relativeDay(l.booking_start!)}, {dateTime(l.booking_start!)}</span>
                    )}
                    {l.booking_status === 'cancelled' && !CLOSED.includes(l.stage) && <span className="text-amber-700">Rendez-vous annulé</span>}
                    {l.submission_id && <span className="inline-flex items-center gap-1.5 text-muted-foreground"><FileText className="h-4 w-4" /> Documents reçus</span>}
                    {l.next_action && (
                      <span className={overdue ? 'font-medium text-destructive' : 'text-foreground'}>
                        À faire : {l.next_action}{l.next_action_at ? ` (${relativeDay(l.next_action_at)})` : ''}
                      </span>
                    )}
                    {needsAttention(l) && !l.next_action && (
                      <span className="inline-flex items-center gap-1.5 text-amber-700"><TriangleAlert className="h-4 w-4" /> Rien de prévu</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_TONE[l.stage]}`}>{stageLabel(l.stage)}</span>
                  <span className="text-[11px] text-muted-foreground">{relativeDay(l.last_event_at)}</span>
                  <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
                </div>
              </button>

              {open && (
                <div className="border-t bg-muted/30 p-4 sm:p-5">
                  <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                    <a href={`mailto:${l.email}`} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Mail className="h-4 w-4" /> {l.email}</a>
                    {(l.alt_emails ?? []).map((alt) => (
                      <a key={alt} href={`mailto:${alt}`} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Mail className="h-4 w-4" /> {alt}</a>
                    ))}
                    {l.phone && (
                      <a href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                        <Phone className="h-4 w-4" /> {l.phone}
                      </a>
                    )}
                    {hasUpcomingBooking(l) && l.booking_url && (
                      <a href={l.booking_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                        <Video className="h-4 w-4" /> Lien de visio
                      </a>
                    )}
                    {l.submission_id && onOpenDocuments && (
                      <button onClick={onOpenDocuments} className="inline-flex items-center gap-1.5 text-primary hover:underline"><FileText className="h-4 w-4" /> Voir ses documents</button>
                    )}
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="text-[13px] font-medium">Étape
                      <select className={`${field} mt-1`} value={l.stage} onChange={(e) => onUpdate(l.id, { stage: e.target.value as LeadStage })}>
                        {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                      </select>
                    </label>
                    <label className="text-[13px] font-medium">Suivi par
                      <select className={`${field} mt-1`} value={l.advisor_id ?? ''} onChange={(e) => onUpdate(l.id, { advisor_id: e.target.value || null })}>
                        <option value="">Personne</option>
                        {advisors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </label>
                    <label className="text-[13px] font-medium">Prochaine action
                      <input className={`${field} mt-1`} defaultValue={l.next_action ?? ''} placeholder="Relancer, envoyer la proposition…"
                        onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.next_action) onUpdate(l.id, { next_action: v }); }} />
                    </label>
                    <label className="text-[13px] font-medium">Pour le
                      <input type="date" className={`${field} mt-1`} value={l.next_action_at ?? ''} onChange={(e) => onUpdate(l.id, { next_action_at: e.target.value || null })} />
                    </label>
                  </div>
                  {l.stage === 'perdu' && (
                    <label className="mt-3 block text-[13px] font-medium">Raison de la perte
                      <input className={`${field} mt-1`} defaultValue={l.lost_reason ?? ''} placeholder="Trop cher, pas le bon moment, injoignable…"
                        onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.lost_reason) onUpdate(l.id, { lost_reason: v }); }} />
                    </label>
                  )}
                  <label className="mt-3 block text-[13px] font-medium">Notes
                    <textarea className={`${field} mt-1 h-20 py-2`} defaultValue={l.notes ?? ''} placeholder="Contexte, taille de l’établissement, ce qui a été dit…"
                      onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.notes) onUpdate(l.id, { notes: v }); }} />
                  </label>

                  <div className="mt-5">
                    <p className="eyebrow">Historique</p>
                    <div className="mt-2 flex gap-2">
                      <input className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ajouter une ligne à l’historique (appel passé, message envoyé…)"
                        onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) { onNote(l.id, note.trim()); setNote(''); } }} />
                      <Button variant="outline" size="sm" className="h-10" disabled={!note.trim()} onClick={() => { onNote(l.id, note.trim()); setNote(''); }}>Ajouter</Button>
                    </div>
                    {events === undefined ? (
                      <p className="mt-3 text-sm text-muted-foreground">Chargement…</p>
                    ) : events.length === 0 ? (
                      <p className="mt-3 text-sm text-muted-foreground">Rien dans l’historique.</p>
                    ) : (
                      <ol className="mt-3 space-y-2 border-l pl-4">
                        {events.map((ev) => (
                          <li key={ev.id} className="text-sm">
                            <span className="text-muted-foreground">{dateTime(ev.created_at)}</span> · {ev.detail ?? ev.kind}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  {canDelete && (
                    <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4 text-sm">
                      {confirmDelete === l.id ? (
                        <>
                          <span className="text-destructive">Supprimer ce lead et son historique ?{l.submission_id ? ' Ses documents ne sont pas supprimés.' : ''}</span>
                          <Button variant="destructive" size="sm" onClick={() => { onDelete(l.id); setConfirmDelete(null); setOpenId(null); }}>Oui, supprimer</Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>Annuler</Button>
                        </>
                      ) : (
                        <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirmDelete(l.id)}>
                          <Trash2 className="mr-1 h-4 w-4" /> Supprimer le lead
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
