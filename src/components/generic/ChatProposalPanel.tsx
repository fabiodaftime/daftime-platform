// Données › Compléter : ce que l'assistant propose après un message du conseiller. Rien n'est enregistré avant la
// confirmation : chaque proposition montre sa valeur et d'où vient le chiffre (ton message ou une pièce) ; celles dont
// le chiffre est introuvable sont écartées, avec la raison (audit de production C19, _shared/chatProposal.ts).
import { useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ProposalItem } from '../../../supabase/functions/_shared/chatProposal';

export interface ChatProposal { items: ProposalItem[]; signature: string | null }

export function ChatProposalPanel({ proposal, busy, onApply, onDismiss }: {
  proposal: ChatProposal; busy?: boolean;
  onApply: (keep: string[]) => void; onDismiss: () => void;
}) {
  const usable = proposal.items.filter((x) => !x.refused);
  const [keep, setKeep] = useState<Set<string>>(() => new Set(usable.map((x) => x.key)));
  const toggle = (k: string) => setKeep((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  if (!proposal.items.length) return null;
  return (
    <div className="mt-3 rounded-lg border text-sm">
      <div className="flex items-center gap-2 px-3 py-2 border-b bg-muted/40">
        <Sparkles className="w-4 h-4 text-primary shrink-0" />
        <span className="font-medium mr-auto">Proposé par l'assistant, à confirmer</span>
        <button type="button" onClick={onDismiss} disabled={busy} aria-label="Ignorer la proposition" className="text-muted-foreground hover:text-foreground disabled:opacity-50"><X className="w-4 h-4" /></button>
      </div>
      <ul className="divide-y">
        {proposal.items.map((x) => (
          <li key={x.key} className="px-3 py-2 flex items-start gap-2.5">
            {x.refused
              ? <X className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" aria-label="écartée" />
              : <input type="checkbox" className="mt-1 shrink-0" checked={keep.has(x.key)} onChange={() => toggle(x.key)} disabled={busy} aria-label={x.label} />}
            <span className="min-w-0">
              <span className={x.refused ? 'text-muted-foreground line-through' : ''}>{x.label}</span>
              {x.refused
                ? <span className="block text-xs text-warn">Écartée : {x.refused}.</span>
                : x.found ? <span className="block text-xs text-muted-foreground">Chiffre trouvé dans {x.found}.</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {usable.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 border-t">
          <Button size="sm" disabled={busy || !keep.size} onClick={() => onApply([...keep])}>
            <Check className="w-4 h-4 mr-1" />Appliquer {keep.size > 1 ? `ces ${keep.size} modifications` : 'cette modification'}
          </Button>
          <span className="text-xs text-muted-foreground">Enregistré à ton nom ; le mois est recalculé ensuite.</span>
        </div>
      )}
    </div>
  );
}
