// Cadre des pages de retour de connexion (caisse, banque, boutique) : même barre du haut que la plateforme,
// colonne calée à gauche (charte, règles 1 et 2), mode sombre suivi. Le contenu change d'état pendant la
// connexion : la zone est annoncée aux lecteurs d'écran (aria-live).
import type { ReactNode } from 'react';
import daftimeLogo from '@/assets/daftime-logo-trans.png';
import { useV2Theme } from '@/components/layout/theme';

export function ConnectFrame({ provider, children }: { provider: string; children: ReactNode }) {
  useV2Theme();
  return (
    <div className="v2 min-h-screen">
      <header className="glass sticky top-0 z-30 border-b">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center gap-3">
          <img src={daftimeLogo} alt="Daftime" className="logo-auto h-[20px] w-auto shrink-0" />
          <div className="font-medium text-sm md:text-[15px] border-l pl-3 truncate text-foreground/90">Connexion · {provider}</div>
        </div>
      </header>
      <main className="px-4 sm:px-6 lg:px-8 pt-6 pb-10">
        <div className="max-w-lg surface p-6 space-y-3">
          <h1 className="text-xl font-semibold tracking-tight">Daftime × {provider}</h1>
          <div className="space-y-3" aria-live="polite">{children}</div>
        </div>
      </main>
    </div>
  );
}
