// LES 3 POINTS DU MOIS — relecture et réécriture par le conseiller avant envoi au client.
// Enregistrer re-rend le rapport (même mise en page) ; « Revenir aux points calculés » remet ceux du moteur.
// Affiché dans le bloc « Les 3 points du mois » de la mise en page : le texte en cours peut être tenu par le parent
// (`draft` / `onDraft`), pour ne pas le perdre quand le bloc se referme ou que la mise en page est appliquée.
import { useEffect, useRef, useState } from 'react';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { Loader2, RotateCcw } from 'lucide-react';

type Tone = 'good' | 'warn' | 'info';
export type Point = { text: string; tone: Tone };
/** Les 3 points du rapport, complétés à 3 lignes. */
type PointsData = { points?: { text?: string; tone?: string }[] | null; points_manual?: boolean } | null | undefined;
export const pointsOf = (dj: PointsData): Point[] => {
  const pts = (dj?.points ?? []).slice(0, 3).map((p) => ({ text: p.text ?? '', tone: (['good', 'warn', 'info'].includes(p.tone ?? '') ? p.tone : 'info') as Tone }));
  while (pts.length < 3) pts.push({ text: '', tone: 'info' });
  return pts;
};
const filled = (pts: Point[]) => JSON.stringify(pts.filter((p) => p.text.trim()));
/** Vrai si le texte en cours diffère de celui du rapport. */
export const pointsDirty = (dj: PointsData, draft: Point[] | null | undefined) => !!draft && filled(draft) !== filled(pointsOf(dj));
const TONES: { k: Tone; label: string; dot: string }[] = [
  { k: 'good', label: 'Positif', dot: 'bg-[hsl(var(--good))]' },
  { k: 'warn', label: 'À surveiller', dot: 'bg-[hsl(var(--warn))]' },
  { k: 'info', label: 'Info', dot: 'bg-sky-400' },
];

export function PointsEditor({ dash, onSaved, draft, onDraft }: {
  dash: { id: string; data_json?: unknown }; onSaved: (d: unknown) => void;
  /** Texte en cours tenu par le parent (null : celui du rapport). Sans ces deux propriétés, l'éditeur le tient lui-même. */
  draft?: Point[] | null; onDraft?: (p: Point[] | null) => void;
}) {
  const dj = (dash.data_json ?? {}) as NonNullable<PointsData>;
  const [own, setOwn] = useState<Point[] | null>(null);
  const cur = onDraft ? draft ?? null : own;
  const setCur = onDraft ?? setOwn;
  const pts = cur ?? pointsOf(dj);
  const setPts = (next: Point[]) => setCur(next);
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Autre version du rapport : le message ne vaut plus. Le texte en cours tenu par le parent est remis par le parent
  // (il survit à une application de la mise en page, qui crée une nouvelle version sans toucher aux points).
  const seen = useRef(dash.id);
  useEffect(() => { if (seen.current === dash.id) return; seen.current = dash.id; setMsg(null); if (!onDraft) setOwn(null); }, [dash.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = pointsDirty(dj, cur);
  const run = async (action: 'set_points' | 'reset_points') => {
    setBusy(action === 'set_points' ? 'save' : 'reset'); setMsg(null);
    try {
      const r = await invokeFn<{ dashboard: { id?: string } | null; summary: string }>('dashboard-chat', { dashboard_id: dash.id, action, ...(action === 'set_points' ? { points: pts.filter((p) => p.text.trim()) } : {}) });
      if (r.dashboard?.id) seen.current = r.dashboard.id; // la version qu'on vient d'enregistrer : son message reste affiché
      setMsg(r.summary); setCur(null); onSaved(r.dashboard);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {dj.points_manual ? 'Points réécrits à la main. ' : 'Points calculés par le moteur (chiffres garantis). '}
        Une ligne chacun : constat chiffré + ce qu'il faut regarder. Une régénération du rapport remet les points calculés.
      </p>
      {pts.map((p, i) => (
        <div key={i} className="flex gap-3">
          <span className="mt-2 h-6 w-6 shrink-0 rounded-full bg-muted grid place-items-center text-xs font-semibold font-mono">{i + 1}</span>
          <div className="flex-1 space-y-1.5">
            <textarea value={p.text} rows={2} onChange={(e) => setPts(pts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              placeholder={i === 0 ? 'Le shop gagne-t-il de l’argent, et où ?' : i === 1 ? 'L’acquisition est-elle rentable ?' : 'Le point à regarder ce mois-ci'}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm leading-snug focus:outline-none focus:ring-2 focus:ring-primary/25" />
            <div className="flex gap-1.5">
              {TONES.map((t) => (
                <button key={t.k} type="button" onClick={() => setPts(pts.map((x, j) => (j === i ? { ...x, tone: t.k } : x)))}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition ${p.tone === t.k ? 'bg-muted font-medium border-foreground/20' : 'text-muted-foreground hover:bg-muted/60'}`}>
                  <span className={`h-2 w-2 rounded-full ${t.dot}`} />{t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" onClick={() => run('set_points')} disabled={!!busy || !dirty || !pts.some((p) => p.text.trim())}>
          {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Enregistrer les 3 points'}
        </Button>
        {dj.points_manual && (
          <Button size="sm" variant="ghost" onClick={() => run('reset_points')} disabled={!!busy}>
            {busy === 'reset' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><RotateCcw className="w-3.5 h-3.5 mr-1.5" />Revenir aux points calculés</>}
          </Button>
        )}
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
