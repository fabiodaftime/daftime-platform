// Tons d'état de la charte (règle 6) : quatre couleurs de sens, les mêmes partout, en clair comme en sombre.
//   good = bon / fait · warn = à surveiller / en attente · bad = problème / à refaire · info = information / en cours
// Les couleurs viennent des jetons --good / --warn / --bad / --info (index.css) : jamais de emerald-600 ou amber-50 en dur.
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';

/** Pastille : fond léger, texte et bord dans le ton. */
export const TONE_BADGE: Record<Tone, string> = {
  good: 'bg-good/10 text-good border-good/25',
  warn: 'bg-warn/10 text-warn border-warn/25',
  bad: 'bg-bad/10 text-bad border-bad/25',
  info: 'bg-info/10 text-info border-info/25',
  neutral: 'bg-muted text-muted-foreground border-border',
};

/** Bandeau ou encadré : fond très léger, bord dans le ton, texte courant lisible. */
export const TONE_BANNER: Record<Tone, string> = {
  good: 'bg-good/[0.06] border-good/30',
  warn: 'bg-warn/[0.07] border-warn/30',
  bad: 'bg-bad/[0.06] border-bad/30',
  info: 'bg-info/[0.06] border-info/30',
  neutral: 'bg-muted/50 border-border',
};

/** Texte ou icône seuls. */
export const TONE_TEXT: Record<Tone, string> = {
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  info: 'text-info',
  neutral: 'text-muted-foreground',
};

/** Point de couleur (pastille ronde devant un libellé). */
export const TONE_DOT: Record<Tone, string> = {
  good: 'bg-good',
  warn: 'bg-warn',
  bad: 'bg-bad',
  info: 'bg-info',
  neutral: 'bg-muted-foreground/50',
};

export function StatusBadge({ tone = 'neutral', icon, children, className, title }: {
  tone?: Tone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span title={title}
      className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium', TONE_BADGE[tone], className)}>
      {icon}
      {children}
    </span>
  );
}
