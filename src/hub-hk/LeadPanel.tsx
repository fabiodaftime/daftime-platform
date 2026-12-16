// Fiche d'un lead : volet à droite. Chaque champ s'enregistre en le quittant.
import { useState, type ReactNode } from 'react';
import { Mail, MessageCircle, Trash2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { useAuth } from '@/hooks/useAuth';
import { useGmailCompose } from '@/lib/gmail';
import { relativeDay } from '@/lib/leads';
import { HK_CHANNELS, HK_STAGES, callDay, hasUpcomingCall, hkTitle, needsOutcome, noShowMessage, originKey, stagePatch, dayOf, type HkLead, type HkPatch, type HkStage } from '@/lib/hkLeads';
import { useHkActions, useHkEvents } from './api';
import { callTime, dateTime, field, StageBadge } from './ui';

type TextKey = 'name' | 'company' | 'email' | 'phone' | 'source' | 'situation' | 'offer' | 'next_action' | 'notes' | 'lost_reason' | 'channel';

export function LeadPanel({ lead, onClose, onMove }: { lead: HkLead | null; onClose: () => void; onMove: (l: HkLead, s: HkStage) => void }) {
  return (
    <Sheet open={!!lead} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="v2 flex w-full flex-col gap-0 bg-background p-0 sm:max-w-[560px]">
        {lead && <Body key={lead.id} lead={lead} onClose={onClose} onMove={onMove} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({ lead: l, onClose, onMove }: { lead: HkLead; onClose: () => void; onMove: (l: HkLead, s: HkStage) => void }) {
  const { isSuperAdmin } = useAuth();
  const { update, note, remove } = useHkActions();
  const events = useHkEvents(l.id);
  const gmail = useGmailCompose();
  const [text, setText] = useState('');
  const save = (patch: HkPatch) => void update(l, patch);

  const input = (k: TextKey, label: string, opts: { rows?: number; placeholder?: string; list?: string; type?: string } = {}) => {
    const onBlur = (e: { target: HTMLInputElement | HTMLTextAreaElement }) => {
      const v = e.target.value.trim() || null;
      if (v === (l[k] ?? null)) return;
      if (k === 'lost_reason' && !v) { e.target.value = l.lost_reason ?? ''; return; }
      save({ [k]: k === 'email' ? v?.toLowerCase() ?? null : v });
    };
    return (
      <label className="block text-[13px] font-medium">{label}
        {opts.rows
          ? <textarea rows={opts.rows} className={`${field} mt-1 h-auto py-2 font-normal`} defaultValue={l[k] ?? ''} placeholder={opts.placeholder} onBlur={onBlur} />
          : <input type={opts.type ?? 'text'} list={opts.list} className={`${field} mt-1 font-normal`} defaultValue={l[k] ?? ''} placeholder={opts.placeholder} onBlur={onBlur} />}
      </label>
    );
  };
  const date = (k: 'next_action_at' | 'last_contact_on' | 'call_on', label: string): ReactNode => (
    <label className="block text-[13px] font-medium">{label}<input type="date" className={`${field} mt-1 font-normal`} value={l[k] ?? ''} onChange={(e) => save({ [k]: e.target.value || null })} /></label>
  );
  const addNote = async () => { const t = text.trim(); if (t && (await note(l, t))) setText(''); };

  const mail = l.stage === 'no_show' ? noShowMessage(l) : null;
  const wa = l.phone?.replace(/\D/g, '');
  const day = callDay(l), time = callTime(l);
  return (
    <>
      <header className="border-b px-5 py-4 pr-12">
        <StageBadge stage={l.stage} />
        <SheetTitle className="mt-2 truncate text-lg font-semibold tracking-tight">{hkTitle(l)}</SheetTitle>
        <SheetDescription className="truncate">{[l.name && l.company, l.source, l.origin && originKey(l)].filter(Boolean).join(' · ') || 'Source non renseignée'}</SheetDescription>
        <div className="mt-3 flex flex-wrap gap-2">
          {wa && <Button asChild size="sm" variant="outline" className="h-8"><a href={`https://wa.me/${wa}${mail ? `?text=${encodeURIComponent(mail.body)}` : ''}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" /> WhatsApp</a></Button>}
          {l.email && <Button asChild size="sm" variant="outline" className="h-8"><a href={gmail({ to: l.email, ...(mail ?? {}) })} target="_blank" rel="noopener noreferrer"><Mail className="mr-1.5 h-4 w-4" /> {mail ? 'Relancer par mail' : 'Écrire'}</a></Button>}
          {l.booking_url && hasUpcomingCall(l) && <Button asChild size="sm" variant="outline" className="h-8"><a href={l.booking_url} target="_blank" rel="noopener noreferrer"><Video className="mr-1.5 h-4 w-4" /> Rejoindre le call</a></Button>}
        </div>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {day && (
          <div className="surface flex flex-wrap items-center justify-between gap-2 p-3.5 text-sm">
            <span>Call {relativeDay(day)}{time ? ` à ${time} (Dubaï)` : ''}{l.booking_status === 'cancelled' ? ', annulé' : l.call_outcome === 'held' ? ', a eu lieu' : l.call_outcome === 'no_show' ? ', absent' : ''}</span>
            {needsOutcome(l) && <span className="flex gap-2"><Button size="sm" className="h-8" onClick={() => save(stagePatch(l, 'en_discussion'))}>Venu</Button><Button size="sm" variant="outline" className="h-8" onClick={() => save(stagePatch(l, 'no_show'))}>No-show</Button></span>}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[13px] font-medium">Étape
            <select className={`${field} mt-1 font-normal`} value={l.stage} onChange={(e) => onMove(l, e.target.value as HkStage)}>{HK_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          </label>
          {date('next_action_at', 'Date de relance')}
        </div>
        {input('next_action', 'Prochaine action', { rows: 2, placeholder: 'Relancer sur WhatsApp, envoyer le devis…' })}
        {l.stage === 'perdu' && input('lost_reason', 'Motif de la perte')}
        {input('situation', 'Situation', { rows: 3, placeholder: 'Activité, pays de résidence, chiffre d’affaires, ce qu’il cherche…' })}
        {input('offer', 'Offre posée', { rows: 3, placeholder: 'Création, comptabilité, options, délai' })}
        <label className="block text-[13px] font-medium">Valeur de la première année (HKD)
          <input type="number" min={0} step={50} inputMode="numeric" className={`${field} mt-1 font-normal`} defaultValue={l.amount_hkd ?? ''} placeholder="Pour chiffrer les dossiers gagnés"
            onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== (l.amount_hkd == null ? null : Number(l.amount_hkd)) && (v === null || v >= 0)) save({ amount_hkd: v }); }} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {date('last_contact_on', 'Dernier contact')}
          {input('channel', 'Canal', { list: 'hk-canaux' })}
          <datalist id="hk-canaux">{HK_CHANNELS.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        {input('notes', 'Notes', { rows: 3 })}

        <details className="surface p-3.5">
          <summary className="cursor-pointer text-sm font-medium">Coordonnées</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {input('name', 'Nom')}{input('company', 'Société')}{input('email', 'E-mail', { type: 'email' })}{input('phone', 'Téléphone')}{input('source', 'Source')}{!l.booking_start && date('call_on', 'Date du call')}
          </div>
          {!!l.alt_emails?.length && <p className="mt-2 text-xs text-muted-foreground">Autres adresses : {l.alt_emails.join(', ')}</p>}
        </details>

        <section>
          <h3 className="eyebrow">Historique</h3>
          <div className="mt-2 flex gap-2">
            <input className={field} value={text} onChange={(e) => setText(e.target.value)} placeholder="Appel passé, message envoyé…" aria-label="Ajouter une note" onKeyDown={(e) => { if (e.key === 'Enter') void addNote(); }} />
            <Button variant="outline" className="h-10" disabled={!text.trim()} onClick={() => void addNote()}>Ajouter</Button>
          </div>
          <button type="button" className="mt-2 text-xs text-primary hover:underline" onClick={() => save({ last_contact_on: dayOf(new Date()) })}>Contacté aujourd’hui</button>
          {events.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Chargement…</p> : events.error ? <p className="mt-3 text-sm text-destructive">Historique non chargé.</p> : (
            <ol className="mt-4 space-y-3 border-l pl-4">
              {events.data?.map((ev) => (
                <li key={ev.id} className="relative text-sm"><span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary ring-4 ring-background" />
                  <div className="whitespace-pre-wrap break-words">{ev.detail ?? ev.kind}</div><div className="mt-0.5 text-xs text-muted-foreground">{dateTime(ev.created_at)}</div></li>
              ))}
            </ol>
          )}
        </section>
        {isSuperAdmin && (
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={async () => {
            if (await askConfirm({ title: `Supprimer ${hkTitle(l)} ?`, description: 'La fiche et son historique sont effacés pour de bon.', confirmLabel: 'Supprimer', danger: true })) { onClose(); void remove(l.id); }
          }}><Trash2 className="mr-1 h-4 w-4" /> Supprimer le lead</Button>
        )}
      </div>
    </>
  );
}
