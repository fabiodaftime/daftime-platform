// Cadre des écrans d'accès hors connexion (connexion, mot de passe oublié, nouveau mot de passe) : visuel v2 de la
// page de connexion, illustration à gauche sur grand écran, formulaire à droite. Un seul cadre pour ces écrans,
// pour que le client ne change pas de « site » entre la connexion et la réinitialisation de son mot de passe.
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { AuthVisual } from './AuthVisual';
import { BrandLockup } from './BrandLockup';

export function AuthFrame({ eyebrow = 'Espace Daftime Advisory', title, intro, children }: {
  eyebrow?: string;
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="v2 min-h-screen grid lg:grid-cols-[1.05fr_1fr]">
      <div className="hidden lg:block"><AuthVisual /></div>
      <div className="flex items-center justify-center p-6 sm:p-10">
        <motion.div className="w-full max-w-sm" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
          <div className="lg:hidden mb-8 flex justify-center"><BrandLockup /></div>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="text-3xl font-semibold tracking-tight mt-2">{title}</h1>
          {intro && <p className="text-muted-foreground mt-2 text-sm">{intro}</p>}
          <div className="mt-8">{children}</div>
        </motion.div>
      </div>
    </div>
  );
}
