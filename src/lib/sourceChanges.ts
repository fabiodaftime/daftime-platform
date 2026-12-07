// Mois modifiés par une source connectée depuis la dernière lecture (chantier connecteurs, lot 7) : partie sans
// écran de « Sources modifiées depuis la dernière lecture » (src/components/generic/SourcesChangedNotice.tsx).
// Les lignes viennent de la table source_month_changes, tenue par les fonctions d'écriture des connecteurs.

import { CONNECTORS, connectorTitle } from '@/lib/connectorCatalog';

export type SourceChange = { source: string; kind: 'faits' | 'banque'; changed_at: string };

const KINDS = ['faits', 'banque'] as const;
const KIND_LABEL: Record<SourceChange['kind'], string> = { faits: 'chiffres du mois', banque: 'mouvements bancaires' };

/** xero_api → « Comptabilité · Xero », lean_api → « Banque en direct · Émirats (Lean) » ; sinon le nom brut. */
export function sourceTitle(source: string): string {
  const key = source.replace(/_api$/, '').replace(/_/g, '-');
  const c = CONNECTORS.find((x) => x.key === key);
  return c ? connectorTitle(c, 'team') : source;
}

/** Sources modifiées après la lecture, regroupées par source : « Comptabilité · Zoho Books (chiffres du mois, mouvements bancaires) ». */
export function changedSources(rows: SourceChange[], readAt: string): string[] {
  const t = new Date(readAt).getTime();
  const by = new Map<string, Set<SourceChange['kind']>>();
  for (const r of rows) {
    if (!(new Date(r.changed_at).getTime() > t)) continue;
    if (!by.has(r.source)) by.set(r.source, new Set());
    by.get(r.source)!.add(r.kind);
  }
  return [...by.entries()].map(([s, kinds]) => `${sourceTitle(s)} (${KINDS.filter((k) => kinds.has(k)).map((k) => KIND_LABEL[k]).join(', ')})`);
}
