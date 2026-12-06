// Nature d'un document déposé (rapport de caisse, inventaire, paie…) : affichée et modifiable par fichier,
// avec ce que le moteur en fera. Le classement est fait AVANT la lecture des chiffres (bouton « Classer »).
import { DOC_KINDS, KIND_LABELS, KIND_TREATMENT, isDocKind, type DocKind } from '../../../supabase/functions/_shared/docKinds';

type Detected = { kind?: string; kind_by?: string; kind_note?: string } | null | undefined;
const BY: Record<string, string> = { nom: 'd\'après le nom du fichier', contenu: 'd\'après son contenu', ia: 'par l\'IA', manuel: 'à la main' };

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

/** Ce que le moteur fera du fichier, et d'où vient son classement, en une phrase (bulle d'aide de la ligne). */
export function kindNoteText(detected: Detected, ignored: boolean): string {
  if (ignored) return 'Ce fichier ne sera pas lu.';
  if (!isDocKind(detected?.kind)) return 'Nature non déterminée : le fichier sera lu sans restriction, donc moins sûrement. Choisis sa nature ou lance « Classer ».';
  const k = detected!.kind as DocKind;
  return `${KIND_TREATMENT[k]} Classé ${BY[detected!.kind_by ?? ''] ?? 'automatiquement'}${detected!.kind_note ? ` (${detected!.kind_note})` : ''}.`;
}
