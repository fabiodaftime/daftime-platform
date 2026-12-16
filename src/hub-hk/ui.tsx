// Morceaux partagés par les écrans du hub Hong Kong.
import type { ReactNode } from 'react';
import { CalendarClock, CircleHelp, TriangleAlert } from 'lucide-react';
import { relativeDay } from '@/lib/leads';
import { callDay, hasUpcomingCall, hkStageLabel, isDue, isIdle, isOpen, dayOf, needsOutcome, type HkLead, type HkStage } from '@/lib/hkLeads';

const fieldBase = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25';
export const field = `${fieldBase} h-10 w-full bg-background`;
export const tool = `${fieldBase} h-9 bg-card`;

const TONE: Record<HkStage, string> = {
  rdv_a_venir: 'bg-info/10 text-info', no_show: 'bg-warn/15 text-warn', en_discussion: 'bg-info/25 text-info', offre_envoyee: 'bg-primary text-primary-foreground',
  en_attente: 'bg-primary/10 text-primary', a_relancer: 'bg-warn/15 text-warn', gagne: 'bg-good/15 text-good', perdu: 'bg-muted text-muted-foreground',
};
export const STAGE_DOT: Record<HkStage, string> = {
  rdv_a_venir: 'bg-info/50', no_show: 'bg-warn/60', en_discussion: 'bg-info', offre_envoyee: 'bg-primary', en_attente: 'bg-primary/50', a_relancer: 'bg-warn',
  gagne: 'bg-good', perdu: 'bg-muted-foreground/50',
};
export const StageBadge = ({ stage }: { stage: HkStage }) =>
  <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE[stage]}`}>{hkStageLabel(stage)}</span>;

export const callTime = (l: HkLead) =>
  l.booking_start ? new Date(l.booking_start).toLocaleTimeString('fr-FR', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }) : null;
export const dateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Asia/Dubai', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Ce qui est prévu pour un lead : call, question en suspens, prochaine action, ou l'alerte « rien de prévu ». */
export function Signals({ lead: l, clamp }: { lead: HkLead; clamp?: boolean }) {
  const due = isDue(l), late = due && l.next_action_at! < dayOf(new Date()), time = callTime(l);
  if (!isOpen(l)) return l.lost_reason ? <span className={`text-muted-foreground ${clamp ? 'line-clamp-2' : ''}`}>{l.lost_reason}</span> : null;
  return (
    <>
      {needsOutcome(l) && <span className="inline-flex items-center gap-1 font-medium text-warn"><CircleHelp className="h-3.5 w-3.5 shrink-0" /> Call {relativeDay(callDay(l)!)} : venu ?</span>}
      {hasUpcomingCall(l) && <span className="inline-flex items-center gap-1 font-medium text-info"><CalendarClock className="h-3.5 w-3.5 shrink-0" /> Call {relativeDay(callDay(l)!)}{time ? `, ${time}` : ''}</span>}
      {l.booking_status === 'cancelled' && <span className="text-warn">Rendez-vous annulé</span>}
      {l.next_action_at && <span className={`font-medium ${late ? 'text-destructive' : due ? 'text-warn' : ''}`}>Relance {relativeDay(l.next_action_at)}</span>}
      {l.next_action && !hasUpcomingCall(l) && !needsOutcome(l) && <span className={`text-muted-foreground ${clamp ? 'line-clamp-2' : ''}`}>{l.next_action}</span>}
      {isIdle(l) && <span className="inline-flex items-center gap-1 text-warn"><TriangleAlert className="h-3.5 w-3.5 shrink-0" /> Aucune date de relance</span>}
    </>
  );
}

export function PageHead({ group, title, intro, children }: { group: string; title: string; intro: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <span className="eyebrow">{group}</span>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{intro}</p>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone = '', onClick, pressed }: { label: string; value: ReactNode; sub: string; tone?: string; onClick?: () => void; pressed?: boolean }) {
  const body = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`num mt-1 text-3xl font-semibold ${tone}`}>{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
    </>
  );
  return onClick
    ? <button type="button" onClick={onClick} aria-pressed={pressed} className={`surface surface-hover p-4 text-left ${pressed ? 'ring-2 ring-primary/40' : ''}`}>{body}</button>
    : <div className="surface p-4">{body}</div>;
}
