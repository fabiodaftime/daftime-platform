// GUIDE D'UNE CONNEXION : le lien « Guide » de chaque carte de l'onglet Connecteurs ouvre un panneau à droite avec la
// marche à suivre (catalogue : src/lib/connectorCatalog.ts). Côté cabinet : le guide de l'équipe, et celui du client
// dans un second onglet, avec un bouton pour le copier et l'envoyer. Côté client : son guide seul.
import { useRef, useState } from 'react';
import { BookOpen, Check, Copy } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { KIND_LABELS, connectorDoc, connectorTitle, guideText, type Audience, type Guide } from '@/lib/connectorCatalog';

function GuideBody({ g, client }: { g: Guide; client: boolean }) {
  const h = 'text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
  return (
    <div className="space-y-5 text-sm">
      <p className="rounded-lg border bg-muted/40 px-3 py-2.5">{g.who}</p>
      {g.need.length > 0 && (
        <section>
          <h3 className={h}>À avoir sous la main</h3>
          <ul className="mt-1.5 space-y-1 list-disc pl-5">{g.need.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
      )}
      <section>
        <h3 className={h}>Les étapes</h3>
        <ol className="mt-2 space-y-2.5">
          {g.steps.map((x, i) => (
            <li key={x} className="flex gap-3">
              <span className="w-6 h-6 shrink-0 rounded-full bg-primary/10 text-primary grid place-items-center text-xs font-medium num">{i + 1}</span>
              <span className="pt-0.5">{x}</span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3 className={h}>Ensuite</h3>
        <p className="mt-1.5">{g.after}</p>
      </section>
      <section>
        <h3 className={h}>{client ? 'Couper l\'accès quand tu veux' : 'Couper l\'accès'}</h3>
        <p className="mt-1.5">{g.stop}</p>
      </section>
      {!!g.watch?.length && (
        <section className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5">
          <h3 className={`${h} text-amber-800`}>À savoir</h3>
          <ul className="mt-1.5 space-y-1.5 list-disc pl-5">{g.watch.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

export function ConnectorGuide({ provider, clientMode }: { provider: string; clientMode: boolean }) {
  const c = connectorDoc(provider);
  const [view, setView] = useState<Audience>('team');
  // Copie : 'yes' quand le texte est dans le presse-papiers ; 'manual' quand le navigateur refuse (le texte s'affiche, à sélectionner).
  const [copied, setCopied] = useState<'no' | 'yes' | 'manual'>('no');
  const box = useRef<HTMLDivElement>(null);
  if (!c) return null;
  const audience: Audience = clientMode ? 'client' : view;
  const g = audience === 'client' ? c.guide.client : c.guide.team;
  const copy = async () => {
    const text = guideText(c, 'client');
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* refusé : on essaie l'ancienne méthode */ }
    if (!ok && box.current) {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'absolute'; t.style.opacity = '0';
      box.current.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    setCopied(ok ? 'yes' : 'manual');
    if (ok) window.setTimeout(() => setCopied('no'), 2500);
  };
  return (
    <Sheet onOpenChange={(o) => { if (!o) { setView('team'); setCopied('no'); } }}>
      <SheetTrigger asChild>
        <button type="button" className="ml-auto shrink-0 inline-flex items-center gap-1 text-[11px] text-primary hover:underline" aria-label={`Guide : ${connectorTitle(c, clientMode ? 'client' : 'team')}`}>
          <BookOpen className="w-3.5 h-3.5" />Guide
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader className="text-left">
          <span className="eyebrow">{clientMode ? KIND_LABELS[c.kind].client : KIND_LABELS[c.kind].team}</span>
          <SheetTitle>{connectorTitle(c, clientMode ? 'client' : 'team')}</SheetTitle>
          <SheetDescription>{clientMode ? c.clientHint ?? c.hint : c.hint}</SheetDescription>
        </SheetHeader>
        {!clientMode && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {c.guide.client ? (
              <div className="inline-flex rounded-md border p-0.5 text-xs" role="tablist" aria-label="Qui fait la connexion">
                {([['team', 'Si tu connectes'], ['client', 'Si le client connecte']] as [Audience, string][]).map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
                    className={`px-2.5 py-1 rounded whitespace-nowrap ${view === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{l}</button>
                ))}
              </div>
            ) : <span className="text-xs text-muted-foreground">Connexion faite par le cabinet : le client n'a rien à faire dans son espace.</span>}
            {c.guide.client && view === 'client' && (
              <Button size="sm" variant="outline" className="h-7 ml-auto" onClick={copy}>
                {copied === 'yes' ? <><Check className="w-3.5 h-3.5 mr-1" />Copié</> : <><Copy className="w-3.5 h-3.5 mr-1" />Copier le guide pour le client</>}
              </Button>
            )}
          </div>
        )}
        {!clientMode && view === 'client' && c.guide.client && (
          <p className="mt-3 text-xs text-muted-foreground">Ce que le client lit dans son espace, onglet « Mes connexions », sur la carte « {c.clientLabel} ». Le bouton copie ce texte pour un mail ou un message.</p>
        )}
        {!clientMode && view === 'client' && copied === 'manual' && (
          <div className="mt-3">
            <p className="text-xs text-amber-800">Le navigateur refuse la copie automatique : sélectionne ce texte et copie-le.</p>
            <textarea readOnly value={guideText(c, 'client')} rows={10} onFocus={(e) => e.currentTarget.select()}
              className="mt-1.5 w-full rounded border bg-background p-2 text-xs font-mono" />
          </div>
        )}
        <div ref={box} className="mt-4 pb-6">{g && <GuideBody g={g} client={audience === 'client'} />}</div>
      </SheetContent>
    </Sheet>
  );
}
