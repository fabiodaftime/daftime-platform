// Fenêtres du suivi des leads : ajout à la main, motif de perte, reprise du Google Sheet.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { hkTitle, type HkLead } from '@/lib/hkLeads';
import { readHkSheet, sameProspect } from '@/lib/hkImport';
import { useHkActions } from './api';
import { field, StageBadge } from './ui';

const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1CdGvFuYQbJSXzSq14PV7KYEm6gaXM75kC1uUZzIE5Bg/edit';

const BLANK = { name: '', company: '', email: '', phone: '', source: '', call_on: '' };
export function AddDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { create } = useHkActions();
  const [f, setF] = useState(BLANK);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF(BLANK); setError(null); } }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.trim() || null])) as Record<keyof typeof BLANK, string | null>;
    if (!v.name && !v.company) { setError('Il faut au moins un nom ou une société.'); return; }
    if (!v.email && !v.phone) { setError('Il faut un e-mail ou un téléphone pour pouvoir le relancer.'); return; }
    setBusy(true);
    const r = await create({ ...v, email: v.email?.toLowerCase() ?? null, stage: v.call_on ? 'rdv_a_venir' : 'en_discussion' });
    setBusy(false);
    if ('error' in r) setError(r.error); else onCreated(r.id);
  };
  const input = (k: keyof typeof BLANK, label: string, type = 'text') => (
    <label className="text-[13px] font-medium">{label}<input type={type} className={`${field} mt-1`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="v2">
        <DialogHeader><DialogTitle>Ajouter un lead</DialogTitle><DialogDescription>Pour un contact arrivé hors cal.com : recommandation, WhatsApp, réseaux.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {input('name', 'Nom')}{input('company', 'Société')}{input('email', 'E-mail', 'email')}{input('phone', 'Téléphone / WhatsApp', 'tel')}{input('source', 'Source')}{input('call_on', 'Date du call, s’il est prévu', 'date')}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2"><Button type="button" variant="ghost" onClick={onClose}>Annuler</Button><Button type="submit" disabled={busy}>Ajouter</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const REASONS = ['Trop cher', 'Sans réponse', 'No-show', 'Projet abandonné', 'Autre structure choisie', 'Hong Kong pas adapté'];
export function LostDialog({ lead, onClose, onConfirm }: { lead: HkLead | null; onClose: () => void; onConfirm: (l: HkLead, reason: string) => void }) {
  const [reason, setReason] = useState('');
  useEffect(() => { if (lead) setReason(''); }, [lead]);
  return (
    <Dialog open={!!lead} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="v2">
        <DialogHeader><DialogTitle>Pourquoi {lead ? hkTitle(lead) : ''} est perdu ?</DialogTitle><DialogDescription>Le motif sert à comprendre ce qui fait perdre les dossiers. Il reste modifiable sur la fiche.</DialogDescription></DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (lead && reason.trim()) onConfirm(lead, reason); }} className="space-y-4">
          <div className="flex flex-wrap gap-1.5">{REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={`rounded-full border px-3 py-1 text-[13px] ${reason === r ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{r}</button>)}</div>
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ou en une phrase" aria-label="Motif" />
          <DialogFooter className="gap-2"><Button type="button" variant="ghost" onClick={onClose}>Annuler</Button><Button type="submit" disabled={!reason.trim()}>Marquer perdu</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ImportDialog({ open, onClose, leads }: { open: boolean; onClose: () => void; leads: readonly HkLead[] }) {
  const { importRows } = useHkActions();
  const [text, setText] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => { if (open) { setText(''); setOverwrite(false); setFailed([]); } }, [open]);
  const read = useMemo(() => (text.trim() ? readHkSheet(text) : null), [text]);
  const rows = (read?.rows ?? []).map((r) => ({ r, known: leads.some((l) => sameProspect(l, r)) }));
  const fresh = rows.filter((x) => !x.known).length, known = rows.length - fresh;
  const count = fresh + (overwrite ? known : 0);
  const run = async () => {
    setBusy(true);
    const res = await importRows(read!.rows, leads, overwrite);
    setBusy(false);
    setFailed(res.failed);
    if (res.added || res.updated) toast.success([res.added && `${res.added} lead${res.added > 1 ? 's' : ''} ajouté${res.added > 1 ? 's' : ''}`, res.updated && `${res.updated} mis à jour`].filter(Boolean).join(', '));
    if (!res.failed.length) onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="v2 max-h-[90vh] max-w-3xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader><DialogTitle>Reprendre le Google Sheet</DialogTitle>
          <DialogDescription>Ouvre le <a className="underline" href={SHEET_URL} target="_blank" rel="noopener noreferrer">suivi des leads HK</a>, sélectionne tout le tableau, titres compris, copie, puis colle ici. Le Sheet n’est pas modifié.</DialogDescription></DialogHeader>
        <textarea className={`${field} h-28 py-2 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Coller le tableau ici" aria-label="Tableau copié" />
        {read?.error && <p className="text-sm text-destructive">{read.error}</p>}
        {rows.length > 0 && (
          <>
            <p className="text-sm"><b>{fresh}</b> nouveau{fresh > 1 ? 'x' : ''}, <b>{known}</b> déjà dans le hub{read!.merged ? `, ${read!.merged} doublon${read!.merged > 1 ? 's' : ''} réuni${read!.merged > 1 ? 's' : ''}` : ''}.</p>
            <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border text-sm">
              {rows.map(({ r, known: k }, i) => <li key={i} className="flex items-center gap-3 px-3 py-2"><span className="min-w-0 flex-1 truncate">{r.name ?? r.company ?? r.email}</span>{k && <span className="shrink-0 text-xs text-muted-foreground">déjà là</span>}<StageBadge stage={r.stage} /></li>)}
            </ul>
            {known > 0 && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Mettre aussi à jour les fiches déjà là avec ce que dit le Sheet (une cellule vide n’efface rien)</label>}
          </>
        )}
        {[...(read?.warnings ?? []), ...failed].map((w) => <p key={w} className="text-xs text-warn">{w}</p>)}
        <DialogFooter className="gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Annuler</Button><Button disabled={busy || !count} onClick={run}>{busy ? 'Reprise en cours…' : count ? `Reprendre ${count} lead${count > 1 ? 's' : ''}` : 'Reprendre'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
