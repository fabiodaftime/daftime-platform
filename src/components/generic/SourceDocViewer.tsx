// Origine d'un chiffre : les pièces qui l'ont donné, cliquables, et un panneau qui ouvre la pièce à côté du tableau
// (PDF à la bonne page, image, tableur avec la ligne surlignée). Le collaborateur vérifie sans quitter la fiche.
// Les références viennent de rows[].refs (moteur) ou, pour un mois lu avant, sont retrouvées depuis les traces.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Papa from 'papaparse';
import { ExternalLink, FileText, Loader2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { supabase } from '@/integrations/supabase/client';
import { workbookToText } from '../../../supabase/functions/_shared/xlsxText';
import { refsFor, type FileLite, type SourceRef } from '../../../supabase/functions/_shared/provenance';

const BUCKET = 'client-files';
const ROLE: Record<SourceRef['role'], { label: string; cls: string }> = {
  retenu: { label: 'retenu', cls: 'bg-good/[0.07] text-good border-good/30' },
  controle: { label: 'contrôle', cls: 'bg-info/[0.07] text-info border-info/30' },
  remplace: { label: 'remplacé', cls: 'bg-muted text-muted-foreground border-border line-through' },
};
const nf = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const extOf = (n: string) => (n.split('.').pop() ?? '').toLowerCase();
// Nombre lu dans une cellule : « 12 345,60 », « 12,345.60 », « (1 200) », « HK$ 3,400 ».
function toNum(c: unknown): number | null {
  let t = String(c ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/[^\d,.()-]/g, '');
  if (!/\d/.test(t)) return null;
  const neg = /^\(.*\)$/.test(t); t = t.replace(/[()]/g, '');
  const lc = t.lastIndexOf(','), ld = t.lastIndexOf('.');
  if (lc > -1 && ld > -1) t = lc > ld ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (lc > -1) t = /,\d{3}$/.test(t) && t.split(',').length > 1 && !/,\d{1,2}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
const where = (r: SourceRef) => [r.page ? `p. ${r.page}` : '', r.sheet ? `feuille ${r.sheet}` : '', r.line ? `ligne ${r.line}` : ''].filter(Boolean).join(', ');

export type RowLike = { label?: string; value?: number | string | null; unit?: string | null; refs?: SourceRef[]; trace?: { src: string; value?: number }[]; candidates?: { file?: string; loc?: string; value?: number; retained?: boolean }[] };

/** Références documentaires d'une ligne (celles du moteur, sinon retrouvées depuis ses traces). */
export function rowRefs(row: RowLike, files: FileLite[]): SourceRef[] {
  return row.refs?.length ? row.refs : refsFor(row.trace, row.candidates, files);
}

/** Pastilles cliquables « fichier · p. 2 » ; un clic ouvre la pièce dans le panneau. */
export function SourceRefChips({ row, files, className = '', onOpen }: { row: RowLike; files: FileLite[]; className?: string; onOpen?: (refs: SourceRef[], index: number) => void }) {
  const refs = useMemo(() => rowRefs(row, files), [row, files]);
  const [open, setOpen] = useState<number | null>(null);
  if (!refs.length) return null;
  return (
    <>
      {/* min-w-0 : la pastille se coupe dans sa cellule au lieu d'élargir le tableau (nom de pièce ou de feuille long). */}
      <span className={`flex flex-wrap gap-1 min-w-0 ${className}`}>
        {refs.map((r, i) => (
          <button key={i} type="button" onClick={(e) => { e.stopPropagation(); if (onOpen) onOpen(refs, i); else setOpen(i); }} title={`Ouvrir ${r.file}${where(r) ? ` (${where(r)})` : ''}${r.loc ? ` : ${r.loc}` : ''}`}
            className={`inline-flex max-w-full min-w-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:ring-2 hover:ring-primary/25 ${ROLE[r.role].cls}`}>
            <FileText className="w-3 h-3 shrink-0" />
            <span className="truncate max-w-[14rem]">{r.file}</span>
            {where(r) && <span className="truncate opacity-80">· {where(r)}</span>}
            {typeof r.value === 'number' && refs.length > 1 && <b className="shrink-0 tabular-nums">{nf(r.value)}</b>}
          </button>
        ))}
      </span>
      {!onOpen && <SourceDocViewer open={open !== null} onOpenChange={(o) => !o && setOpen(null)} refs={refs} index={open ?? 0} title={row.label} value={typeof row.value === 'number' ? row.value : null} unit={row.unit ?? null} />}
    </>
  );
}

type FileMeta = { id: string; original_name: string | null; storage_path: string | null };
type Loaded = { kind: 'pdf' | 'image' | 'table' | 'other'; url: string; rows?: string[][]; sheets?: { name: string; start: number }[] };

/** Panneau latéral (tiroir) : la pièce elle-même, à l'endroit d'où vient le chiffre. */
export function SourceDocViewer({ open, onOpenChange, refs, index, title, value, unit }: {
  open: boolean; onOpenChange: (o: boolean) => void; refs: SourceRef[]; index: number; title?: string; value?: number | null; unit?: string | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-[min(56rem,62vw)] p-0 flex flex-col gap-0">
        <SheetHeader className="sr-only">
          <SheetTitle>{title ?? 'Origine du chiffre'}</SheetTitle>
          <SheetDescription>La pièce d'où vient ce chiffre. Vérifie le montant à l'endroit indiqué.</SheetDescription>
        </SheetHeader>
        {open && <SourceDocPane refs={refs} index={index} title={title} value={value} unit={unit} className="flex-1" />}
      </SheetContent>
    </Sheet>
  );
}

/** La pièce, dans la page (vue Vérifier) ou dans le tiroir. `actions` : boutons ajoutés sous le titre (corriger, suivant). */
export function SourceDocPane({ refs, index = 0, title, value, unit, actions, className = '', empty }: {
  refs: SourceRef[]; index?: number; title?: string; value?: number | null; unit?: string | null;
  actions?: ReactNode; className?: string; empty?: ReactNode;
}) {
  const [cur, setCur] = useState(index);
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const hitRef = useRef<HTMLTableRowElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setCur(index); }, [index, refs]);
  const ref = refs[cur];

  useEffect(() => {
    if (!ref) { setDoc(null); setError(null); setLoading(false); return; }
    let gone = false;
    setDoc(null); setError(null); setLoading(true);
    (async () => {
      const { data: f, error: fe } = await supabase.from('files' as never).select('id, original_name, storage_path').eq('id', ref.file_id).maybeSingle();
      const meta = f as unknown as FileMeta | null;
      if (fe || !meta?.storage_path) throw new Error('Pièce introuvable : elle a peut-être été supprimée du dossier.');
      const { data: signed, error: se } = await supabase.storage.from(BUCKET).createSignedUrl(meta.storage_path, 600);
      if (se || !signed?.signedUrl) throw new Error('Pièce illisible dans le stockage : redépose-la.');
      const ext = extOf(meta.original_name ?? meta.storage_path);
      if (ext === 'pdf') return { kind: 'pdf', url: signed.signedUrl } as Loaded;
      if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return { kind: 'image', url: signed.signedUrl } as Loaded;
      if (['csv', 'txt', 'xls', 'xlsx', 'xlsm'].includes(ext)) {
        const { data: blob } = await supabase.storage.from(BUCKET).download(meta.storage_path);
        if (!blob) throw new Error('Téléchargement impossible.');
        const text = ext.startsWith('xls') ? workbookToText(await import('xlsx'), new Uint8Array(await blob.arrayBuffer())) : await blob.text();
        const rows = (Papa.parse<string[]>(text, { skipEmptyLines: false }).data ?? []).slice(0, 3000);
        const sheets = rows.map((r, i) => ({ r, i })).filter(({ r }) => /^# Feuille:/i.test(r[0] ?? '')).map(({ r, i }) => ({ name: (r[0] ?? '').replace(/^# Feuille:\s*/i, ''), start: i }));
        return { kind: 'table', url: signed.signedUrl, rows, sheets } as Loaded;
      }
      return { kind: 'other', url: signed.signedUrl } as Loaded;
    })().then((d) => { if (!gone) setDoc(d); }).catch((e) => { if (!gone) setError(e instanceof Error ? e.message : String(e)); }).finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [ref]);

  // Lignes à surligner dans un tableur : la ligne citée (dans sa feuille), sinon les cellules égales au montant.
  const hits = useMemo(() => {
    const out = new Set<number>();
    if (!doc?.rows || !ref) return out;
    if (ref.line) {
      const sheet = ref.sheet ? doc.sheets?.find((s) => s.name.toLowerCase() === ref.sheet!.toLowerCase()) : undefined;
      const idx = (sheet ? sheet.start : 0) + ref.line - (sheet ? 0 : 1);
      if (idx >= 0 && idx < doc.rows.length) out.add(idx);
    }
    if (!out.size && typeof ref.value === 'number' && ref.value !== 0) {
      const target = Math.abs(Math.round(ref.value * 100));
      doc.rows.forEach((r, i) => {
        if (r.some((c) => { const n = toNum(c); return n != null && Math.abs(Math.round(n * 100)) === target; })) out.add(i);
      });
    }
    return out;
  }, [doc, ref]);
  // Fait défiler la pièce seule jusqu'à la ligne surlignée (scrollIntoView ferait aussi défiler toute la page).
  useEffect(() => {
    if (!hits.size) return;
    setTimeout(() => {
      const box = boxRef.current, row = hitRef.current;
      if (!box || !row) return;
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      box.scrollTop = Math.max(0, top - box.clientHeight / 2);
    }, 50);
  }, [hits]);
  const firstHit = hits.size ? Math.min(...hits) : -1;

  return (
    <div className={`flex flex-col min-h-0 ${className}`}>
      {/* En-tête court : la place va à la pièce. Avec plusieurs pièces, les pastilles disent déjà fichier, endroit et montant. */}
      <div className="px-4 py-2.5 border-b space-y-1.5 text-left">
        <div className="flex items-baseline gap-3">
          <div className="min-w-0 text-base font-semibold">{title ?? 'Origine du chiffre'}{typeof value === 'number' && <span className="ml-2 tabular-nums">{nf(value)}{unit ? ` ${unit}` : ''}</span>}</div>
          {doc && <a href={doc.url} target="_blank" rel="noopener noreferrer" className="ml-auto shrink-0 inline-flex items-center gap-1 text-xs underline text-muted-foreground hover:text-foreground"><ExternalLink className="w-3 h-3" /> Ouvrir dans un onglet</a>}
        </div>
        {refs.length > 1 ? (
          <div className="flex flex-wrap gap-1">
            {refs.map((r, i) => (
              <button key={i} type="button" onClick={() => setCur(i)}
                className={`rounded border px-2 py-0.5 text-[11px] ${i === cur ? 'border-primary ring-2 ring-primary/20' : ''} ${ROLE[r.role].cls}`}>
                {r.file}{where(r) ? ` · ${where(r)}` : ''}{typeof r.value === 'number' ? ` · ${nf(r.value)}` : ''} ({ROLE[r.role].label})
              </button>
            ))}
          </div>
        ) : ref && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <span className="font-medium inline-flex items-center gap-1"><FileText className="w-3.5 h-3.5" />{ref.file}</span>
            {where(ref) && <span className="text-muted-foreground">{where(ref)}</span>}
            {typeof ref.value === 'number' && <span>montant lu : <b className="tabular-nums">{nf(ref.value)}</b></span>}
          </div>
        )}
        {ref?.loc && <p className="text-xs text-muted-foreground">Lu : {ref.loc}</p>}
        {actions}
      </div>
      {/* Un PDF défile dans son propre lecteur : il remplit la zone au pixel près, sans seconde barre autour. */}
      <div ref={boxRef} className={`relative flex-1 min-h-0 bg-muted/30 ${doc?.kind === 'pdf' ? 'overflow-hidden' : 'overflow-auto'}`}>
        {!ref && <div className="p-5 text-sm text-muted-foreground">{empty ?? 'Ce chiffre ne vient pas d\'une pièce.'}</div>}
        {loading && <p className="p-5 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Ouverture de la pièce…</p>}
        {error && <p className="p-5 text-sm text-destructive">{error}</p>}
        {doc?.kind === 'pdf' && <iframe key={`${doc.url}-${ref?.page ?? 1}`} title={ref?.file} src={`${doc.url}#page=${ref?.page ?? 1}`} className="absolute inset-0 w-full h-full bg-background" />}
        {doc?.kind === 'image' && <div className="p-4"><img src={doc.url} alt={ref?.file} className="max-w-full mx-auto rounded border bg-background" /></div>}
        {doc?.kind === 'other' && <p className="p-5 text-sm">Aperçu impossible pour ce format. <a href={doc.url} target="_blank" rel="noopener noreferrer" className="underline">Ouvrir la pièce</a></p>}
        {doc?.kind === 'table' && (
          <div className="p-3">
            {!hits.size && ref && (ref.line || typeof ref.value === 'number') && (
              <p className="mb-2 text-xs text-warn">Montant introuvable tel quel dans le fichier : c'est sans doute un total calculé à partir de plusieurs lignes ({ref.loc ?? 'voir le détail de la lecture'}).</p>
            )}
            <table className="text-[12px] border-collapse bg-background">
              <tbody>
                {doc.rows!.map((r, i) => (
                  <tr key={i} ref={i === firstHit ? hitRef : undefined} className={hits.has(i) ? 'bg-warn/15 outline outline-2 outline-warn/60' : /^# Feuille:/i.test(r[0] ?? '') ? 'bg-muted font-semibold' : ''}>
                    <td className="sticky left-0 bg-inherit px-2 py-0.5 text-right text-muted-foreground border-r select-none">{i + 1}</td>
                    {r.map((c, j) => <td key={j} className="px-2 py-0.5 border-b border-r whitespace-nowrap max-w-[22rem] truncate">{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {doc.rows!.length >= 3000 && <p className="mt-2 text-xs text-muted-foreground">Aperçu limité aux 3 000 premières lignes : ouvre la pièce pour la suite.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
