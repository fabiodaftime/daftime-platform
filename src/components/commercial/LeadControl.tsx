// Vue « Contrôle » du suivi des leads : les leads arrivés sur une période ont-ils été contactés, et à temps ?
// Faite d'abord pour le téléphone : la réponse tient sur le premier écran, un chiffre touché filtre la liste.
// Les repères du haut (à recontacter, rien de prévu) viennent de LeadPipeline et portent sur TOUS les leads : `only`
// dit lequel est touché, la liste montre alors ces leads-là, quelle que soit leur date d'arrivée.
import { useMemo, useState } from 'react';
import { Check, Clock, TriangleAlert } from 'lucide-react';
import { bookingToConfirm, followUpLabel, hasUpcomingBooking, isDue, nothingPlanned, originLabel, relativeDay, stageLabel, type Lead } from '@/lib/leads';
import { CONTROL_PERIODS, controlOf, controlRow, inFilter, periodStart, type ControlFilter, type ControlPeriod, type ControlRow } from '@/lib/leadControl';

const PERIOD_KEY = 'daftime.leads.controle';
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
const plural = (n: number, one: string, many = `${one}s`) => (n > 1 ? many : one);

export function LeadControl({ leads, only, onClearOnly, onOpen, openId }: {
  leads: Lead[]; only: 'due' | 'idle' | null; onClearOnly: () => void; onOpen: (id: string) => void; openId: string | null;
}) {
  const [period, setPeriod] = useState<ControlPeriod>(() => {
    try { const s = localStorage.getItem(PERIOD_KEY); if (CONTROL_PERIODS.some((p) => p.key === s)) return s as ControlPeriod; } catch { /* stockage indisponible */ }
    return '7j';
  });
  const [filter, setFilter] = useState<ControlFilter>('tous');
  const choose = (p: ControlPeriod) => { setPeriod(p); onClearOnly(); try { localStorage.setItem(PERIOD_KEY, p); } catch { /* stockage indisponible */ } };

  const c = useMemo(() => controlOf(leads, period), [leads, period]);
  const rows = only
    ? leads.filter((l) => (only === 'due' ? isDue(l) : nothingPlanned(l))).map((l) => controlRow(l))
    : c.rows.filter((r) => inFilter(r, filter));
  const from = periodStart(period);
  const since = from ? `depuis le ${shortDay(from)}` : 'depuis le début';
  const listTitle = only === 'due' ? 'À recontacter, toutes dates d’arrivée' : only === 'idle' ? 'Rien de prévu, toutes dates d’arrivée'
    : filter === 'a_contacter' ? `Pas encore contactés, arrivés ${since}` : filter === 'rdv' ? `Étape RDV ou plus loin, arrivés ${since}` : `Arrivés ${since}`;
  const pct = c.arrived ? Math.round((c.contacted / c.arrived) * 100) : 0;

  const tile = (key: ControlFilter, value: number, label: string, sub: string, tone: string) => (
    <button type="button" onClick={() => { setFilter(!only && filter === key ? 'tous' : key); onClearOnly(); }} aria-pressed={!only && filter === key}
      className={`surface surface-hover flex flex-col items-start p-3 text-left ${!only && filter === key ? 'ring-2 ring-primary/40' : ''}`}>
      <span className={`num block text-2xl font-semibold leading-none ${value ? tone : ''}`}>{value}</span>
      <span className="mt-1.5 block text-xs leading-tight">{label}</span>
      {sub && <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{sub}</span>}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1" role="group" aria-label="Période">
        {CONTROL_PERIODS.map((p) => (
          <button key={p.key} type="button" onClick={() => choose(p.key)} aria-pressed={!only && period === p.key}
            className={`h-9 whitespace-nowrap rounded-full border px-3.5 text-[13px] transition ${!only && period === p.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
            {p.label}
          </button>
        ))}
      </div>

      {/* Un repère du haut est touché : sa liste prend la place du bilan, sinon elle s'ouvrirait sous l'écran. */}
      {!only && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="surface p-4">
            <p className="text-xs text-muted-foreground">Arrivés {since}</p>
            <p className="mt-1 text-lg font-semibold leading-tight">
              <span className="num">{c.contacted}</span> {plural(c.contacted, 'lead contacté', 'leads contactés')} sur <span className="num">{c.arrived}</span>
            </p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Leads contactés">
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {c.judged ? <>Premier contact sous 24 h : <span className="num font-medium text-foreground">{c.onTime} sur {c.judged}</span></> : 'Aucun délai à juger sur cette période.'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            {tile('a_contacter', c.waiting, 'Pas encore contactés', c.waitingLate ? `dont ${c.waitingLate} en retard` : '', c.waitingLate ? 'text-destructive' : 'text-warn')}
            {tile('rdv', c.meetings, 'Étape RDV ou plus loin', '', 'text-good')}
          </div>
        </div>
      )}

      <p className="flex items-baseline justify-between gap-3 text-[13px] font-medium">
        <span>{listTitle} <span className="num text-muted-foreground">({rows.length})</span></span>
        {only && <button type="button" onClick={onClearOnly} className="shrink-0 rounded text-primary underline underline-offset-2">Revenir au bilan</button>}
      </p>
      {rows.length === 0
        ? <p className="surface p-5 text-sm text-muted-foreground">Aucun lead dans ce cas.</p>
        : <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">{rows.map((r) => <li key={r.lead.id} className="min-w-0"><Row r={r} open={openId === r.lead.id} onOpen={onOpen} /></li>)}</ul>}
    </div>
  );
}

function Row({ r, open, onOpen }: { r: ControlRow; open: boolean; onOpen: (id: string) => void }) {
  const l = r.lead;
  const n = l.contact_count ?? 0;
  const plan = followUpLabel(l);
  const state = r.contacted
    ? { Icon: Check, tone: 'text-good', text: r.firstOn ? `Contacté ${r.firstOn === r.arrived ? 'le jour même' : shortDay(r.firstOn)}${r.onTime === false ? ', après 24 h' : ''}` : 'Contacté, date non notée' }
    : { Icon: r.late ? TriangleAlert : Clock, tone: r.late ? 'text-destructive' : 'text-warn', text: 'Pas encore contacté' };
  return (
    <button type="button" onClick={() => onOpen(l.id)}
      className={`surface surface-hover h-full w-full p-3 text-left ${open ? 'ring-2 ring-primary/40' : ''}`}>
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate font-medium">{l.name || l.company || l.email}</span>
          <span className="block truncate text-xs text-muted-foreground">{[l.name ? l.company : null, l.city, originLabel(l.origin)].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">arrivé {shortDay(r.arrived)}</span>
      </span>
      <span className="mt-2 flex flex-col gap-0.5 text-[13px]">
        <span className={`inline-flex items-center gap-1.5 font-medium ${state.tone}`}><state.Icon className="h-3.5 w-3.5 shrink-0" /> {state.text}{r.contacted && n > 1 ? ` · ${n} contacts` : ''}</span>
        {l.stage !== 'nouveau' && l.stage !== 'contacte' && <span>{hasUpcomingBooking(l) ? `RDV ${relativeDay(l.booking_start!)}` : stageLabel(l.stage)}{l.stage === 'perdu' && l.lost_reason ? ` · ${l.lost_reason}` : ''}</span>}
        {bookingToConfirm(l) && <span className="font-medium text-warn">RDV passé {relativeDay(l.booking_start!)} : a-t-il eu lieu ?</span>}
        {plan && <span className={r.late ? 'text-destructive' : isDue(l) ? 'text-warn' : 'text-muted-foreground'}>{plan}</span>}
      </span>
    </button>
  );
}
