// Liste de travail de l'onglet Prospection : un tableau sur ordinateur, une pile de blocs sur téléphone (même
// contenu, mêmes colonnes : la première sert de titre au bloc). Une ligne ouvre la fiche dans le volet de droite.
import { Fragment, type MouseEvent, type ReactNode } from 'react';
import { rowAction } from '@/lib/a11y';
import { cn } from '@/lib/utils';

export interface Column<T> {
  key: string;
  head: string;
  cell: (row: T) => ReactNode;
  /** Chiffre : aligné à droite dans le tableau. */
  num?: boolean;
  /** Contient un bouton ou un lien : un clic dedans n'ouvre pas la fiche. */
  action?: boolean;
  className?: string;
}

export interface Selection<T> {
  selected: Set<string>;
  onToggle: (key: string) => void;
  /** Coche ou décoche toutes les lignes cochables du tableau. */
  onToggleAll: (keys: string[], on: boolean) => void;
  /** Ligne non cochable (fiche dont le calcul est impossible, par exemple). */
  can?: (row: T) => boolean;
  label: (row: T) => string;
}

const stop = (e: MouseEvent) => e.stopPropagation();
const box = 'h-4 w-4 accent-[hsl(var(--primary))] disabled:opacity-40';

export function WorkTable<T>({ rows, columns, rowKey, caption, onOpen, openKey, selection, strong }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  /** Nom du tableau, lu par les lecteurs d'écran. */
  caption: string;
  onOpen?: (row: T) => void;
  openKey?: string | null;
  selection?: Selection<T>;
  /** Ligne mise en avant (total). */
  strong?: (row: T) => boolean;
}) {
  const selectable = selection ? rows.filter((r) => selection.can?.(r) ?? true).map(rowKey) : [];
  const allOn = selectable.length > 0 && selectable.every((k) => selection!.selected.has(k));
  const check = (row: T, extra = '') => {
    const k = rowKey(row);
    return (
      <input type="checkbox" className={cn(box, extra)} aria-label={`Sélectionner ${selection!.label(row)}`} checked={selection!.selected.has(k)}
        disabled={!(selection!.can?.(row) ?? true)} onChange={() => selection!.onToggle(k)} onClick={stop} />
    );
  };
  const [first, ...rest] = columns;

  return (
    <>
      <div className="surface hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              {selection && (
                <th className="w-10 px-4 py-2.5">
                  <input type="checkbox" className={box} aria-label="Tout sélectionner" checked={allOn} disabled={!selectable.length}
                    onChange={() => selection.onToggleAll(selectable, !allOn)} />
                </th>
              )}
              {columns.map((c) => <th key={c.key} scope="col" className={cn('eyebrow whitespace-nowrap px-4 py-2.5 font-normal', c.num && 'text-right')}>{c.head}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const k = rowKey(row);
              return (
                <tr key={k} {...rowAction(onOpen ? () => onOpen(row) : undefined)}
                  className={cn('border-b align-top last:border-0', onOpen && 'cursor-pointer transition-colors hover:bg-muted/40', openKey === k && 'bg-muted/60', strong?.(row) && 'bg-muted/40 font-semibold')}>
                  {selection && <td className="px-4 py-3" onClick={stop}>{check(row)}</td>}
                  {columns.map((c) => (
                    <td key={c.key} onClick={c.action ? stop : undefined} className={cn('px-4 py-3', c.num && 'whitespace-nowrap text-right tabular-nums', c.className)}>{c.cell(row)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 md:hidden" aria-label={caption}>
        {rows.map((row) => {
          const k = rowKey(row);
          return (
            <li key={k} {...rowAction(onOpen ? () => onOpen(row) : undefined)}
              className={cn('surface flex items-start gap-3 p-3 text-sm', onOpen && 'cursor-pointer', openKey === k && 'ring-2 ring-primary/40', strong?.(row) && 'font-semibold')}>
              {selection && check(row, 'mt-0.5 shrink-0')}
              <div className="min-w-0 flex-1">
                <div onClick={first.action ? stop : undefined}>{first.cell(row)}</div>
                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
                  {rest.map((c) => (
                    <Fragment key={c.key}>
                      <dt className="text-muted-foreground">{c.head}</dt>
                      <dd onClick={c.action ? stop : undefined} className={cn('min-w-0', c.num && 'tabular-nums')}>{c.cell(row)}</dd>
                    </Fragment>
                  ))}
                </dl>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
