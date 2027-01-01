// Sélecteur à segments : le seul style de bascule entre deux ou trois vues d'une même liste (filtres, étapes d'un écran).
// Le segment choisi est plein ; les autres sont du texte. Un segment peut porter une aide au survol.
export function Segmented<K extends string>({ value, onPick, options, label, size = 'md', className = '' }: {
  value: K; onPick: (k: K) => void;
  /** [clé, libellé, aide au survol] */
  options: readonly (readonly [K, React.ReactNode, string?])[];
  /** Nom du sélecteur, lu par les lecteurs d'écran. */
  label?: string; size?: 'sm' | 'md'; className?: string;
}) {
  return (
    <div className={`inline-flex rounded-lg border bg-background p-0.5 ${size === 'sm' ? 'text-xs' : 'text-sm'} ${className}`} role="tablist" aria-label={label}>
      {options.map(([k, l, title]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} title={title} onClick={() => onPick(k)}
          className={`${size === 'sm' ? 'px-2.5' : 'px-3'} py-1 rounded-md whitespace-nowrap transition-colors ${value === k ? 'bg-primary text-primary-foreground font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}
