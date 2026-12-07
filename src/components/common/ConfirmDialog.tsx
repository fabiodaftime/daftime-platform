// Fenêtre de confirmation de la charte (règle 10) : remplace window.confirm() pour les gestes lourds (publier,
// retirer, supprimer, délier). Elle nomme ce qui va changer et pour qui ; le bouton d'un geste irréversible est rouge.
//
// Usage :
//   const [confirm, confirmDialog] = useConfirm();
//   if (!(await confirm({ title: 'Supprimer ce dossier ?', description: '…', confirmLabel: 'Supprimer', danger: true }))) return;
//   …
//   return <>{…}{confirmDialog}</>;
//
// Ou, sans rien poser dans le composant (fenêtre unique montée dans App.tsx par <ConfirmHost />) :
//   if (!(await askConfirm({ title: 'Délier cette banque ?', confirmLabel: 'Délier', danger: true }))) return;
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Geste irréversible ou lourd : bouton rouge. */
  danger?: boolean;
}

export function useConfirm(): [(o: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const close = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpts(null);
  }, []);

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => {
    resolver.current?.(false);
    resolver.current = resolve;
    setOpts(o);
  }), []);

  const dialog = (
    <AlertDialog open={!!opts} onOpenChange={(open) => { if (!open) close(false); }}>
      {/* Portail hors de la coque : la classe v2 lui redonne la charte (police, couleurs, mode sombre). */}
      <AlertDialogContent className="v2 rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{opts?.title}</AlertDialogTitle>
          {opts?.description && <AlertDialogDescription asChild><div className="text-sm text-muted-foreground space-y-2">{opts.description}</div></AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => close(false)}>{opts?.cancelLabel ?? 'Annuler'}</AlertDialogCancel>
          <AlertDialogAction onClick={() => close(true)}
            className={opts?.danger ? buttonVariants({ variant: 'destructive' }) : undefined}>
            {opts?.confirmLabel ?? 'Confirmer'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return [confirm, dialog];
}

// Fenêtre unique de l'application : <ConfirmHost /> est monté une fois dans App.tsx, askConfirm() l'ouvre de n'importe où.
let openHost: ((o: ConfirmOptions) => Promise<boolean>) | null = null;

export function ConfirmHost() {
  const [confirm, dialog] = useConfirm();
  useEffect(() => {
    openHost = confirm;
    return () => { if (openHost === confirm) openHost = null; };
  }, [confirm]);
  return <>{dialog}</>;
}

export function askConfirm(o: ConfirmOptions): Promise<boolean> {
  if (openHost) return openHost(o);
  // Filet : hôte absent (ne devrait pas arriver) → fenêtre du navigateur.
  const text = [o.title, o.description].filter((x) => typeof x === 'string').join('\n\n');
  return Promise.resolve(window.confirm(text || 'Confirmer ?'));
}
