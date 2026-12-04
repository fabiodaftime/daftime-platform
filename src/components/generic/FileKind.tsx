// Nature d'un document déposé (rapport de caisse, inventaire, paie…) : affichée et modifiable par fichier,
// avec ce que le moteur en fera. Le classement est fait AVANT la lecture des chiffres (bouton « Classer »).
import { DOC_KINDS, KIND_LABELS, KIND_TREATMENT, isDocKind, type DocKind } from '../../../supabase/functions/_shared/docKinds';

type Detected = { kind?: string; kind_by?: string; kind_note?: string } | null | undefined;
const BY: Record<string, string> = { nom: 'd\'après le nom du fichier', contenu: 'd\'après son contenu', ia: 'par l\'IA', manuel: 'à la main' };
// Pièces qu'un mois de restaurant doit contenir pour être lu en entier (les autres natures sont facultatives).
const EXPECTED: DocKind[] = ['pos', 'bank', 'purchases', 'inventory', 'payroll', 'rent', 'utilities', 'psp'];

/** Liste déroulante de la nature. « Ne pas lire » correspond à l'ancien rôle « Ignorer ». */
export function FileKindSelect({ detected, ignored, disabled, onChange }: {
  detected: Detected; ignored: boolean; disabled?: boolean; onChange: (v: DocKind | 'ignore' | null) => void;
}) {
  const value = ignored ? 'ignore' : isDocKind(detected?.kind) ? detected!.kind! : '';
  return (
    <select value={value} disabled={disabled} title="Nature du document : décide des postes qu'il renseigne et de la source qui fait foi"
      onChange={(e) => onChange(e.target.value === 'ignore' ? 'ignore' : isDocKind(e.target.value) ? e.target.value : null)}
      className={`text-xs border rounded px-1 py-0.5 bg-background ${value ? '' : 'border-amber-400 text-amber-700'}`}>
      <option value="">— à classer —</option>
      {DOC_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
      <option value="ignore">Ne pas lire ce fichier</option>
    </select>
  );
}

/** Ce que le moteur fera du fichier, et d'où vient son classement. */
export function FileKindNote({ detected, ignored }: { detected: Detected; ignored: boolean }) {
  if (ignored) return <p className="basis-full text-[11px] text-muted-foreground pl-3">Ce fichier ne sera pas lu.</p>;
  if (!isDocKind(detected?.kind)) return <p className="basis-full text-[11px] text-amber-700 pl-3">Nature non déterminée : le fichier sera lu sans restriction, donc moins sûrement. Clique sur « Classer les fichiers » ou choisis sa nature.</p>;
  const k = detected!.kind as DocKind;
  return (
    <p className="basis-full text-[11px] text-muted-foreground pl-3">
      {KIND_TREATMENT[k]}
      <span className="opacity-70"> — classé {BY[detected!.kind_by ?? ''] ?? 'automatiquement'}{detected!.kind_note ? ` (${detected!.kind_note})` : ''}</span>
    </p>
  );
}

/** Vue d'ensemble du mois : combien de fichiers par nature, et les pièces attendues qui manquent. */
export function FileKindSummary({ files }: { files: { detected?: Detected; doc_role?: string | null }[] }) {
  const live = files.filter((f) => f.doc_role !== 'ignore');
  if (!live.length) return null;
  const count = new Map<DocKind, number>();
  for (const f of live) if (isDocKind(f.detected?.kind)) count.set(f.detected!.kind as DocKind, (count.get(f.detected!.kind as DocKind) ?? 0) + 1);
  const unknown = live.filter((f) => !isDocKind(f.detected?.kind)).length;
  const missing = EXPECTED.filter((k) => !count.has(k));
  return (
    <div className="mt-3 rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {DOC_KINDS.filter((k) => count.has(k)).map((k) => (
          <span key={k} className={`px-1.5 py-0.5 rounded ${k === 'reference' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'}`}>{KIND_LABELS[k]} · {count.get(k)}</span>
        ))}
        {unknown > 0 && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">À classer · {unknown}</span>}
      </div>
      {missing.length > 0 && (
        <p className="text-muted-foreground">Pièces du mois non déposées : {missing.map((k) => KIND_LABELS[k].toLowerCase()).join(', ')}. Les postes correspondants viendront d'une source moins sûre, ou resteront vides.</p>
      )}
    </div>
  );
}
