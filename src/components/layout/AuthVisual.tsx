// Panneau de marque des pages d'accès (connexion, bienvenue) : promesse Daftime + aperçu animé du produit.
// Chiffres ILLUSTRATIFS (aucun client réel).
import { BrandLockup } from '@/components/layout/BrandLockup';
import { CountUp, motion, useReducedMotion } from '@/components/motion';

const PILLARS = [
  { t: 'Ta vraie marge', d: 'Du chiffre d\'affaires à ce qu\'il te reste après produits, logistique et pub.' },
  { t: 'Ta pub face à son point mort', d: 'Ce que rapporte 1 € investi, comparé à ce qu\'il faut pour être rentable.' },
  { t: 'Ta trésorerie à 13 semaines', d: 'Le point bas à venir, et les délais à négocier pour le relever.' },
];

export function AuthVisual({ headline = 'Pilote ta marge,\npas ton chiffre d\'affaires.' }: { headline?: string }) {
  const reduce = useReducedMotion();
  const eur = (v: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v);
  const bars = [62, 48, 71, 55, 83, 77, 94];
  return (
    <div className="brand-panel !rounded-none h-full min-h-screen p-10 xl:p-14 flex flex-col justify-between">
      <div className="relative z-[1]"><BrandLockup variant="light" center={false} /></div>

      <div className="relative z-[1] grid gap-10">
        <motion.h1 initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="titre text-5xl xl:text-6xl whitespace-pre-line">{headline}</motion.h1>

        {/* Aperçu produit (illustratif) */}
        <motion.div initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-md border border-marine bg-nuit/70 p-5">
          <div className="legende flex items-center justify-between text-coton/55">
            <span>Ce mois-ci</span><span className="bg-ciel px-2 py-1 text-nuit">Nouveau rapport</span>
          </div>
          <div className="mt-4 text-coton/65 text-sm">Marge après pub</div>
          <CountUp value={28450} format={eur} duration={1.6} className="chiffre block text-5xl mt-1" />
          <div className="mt-4 flex items-end gap-1.5 h-16">
            {bars.map((h, i) => (
              <motion.div key={i} className={`flex-1 ${i === bars.length - 1 ? 'bg-ciel' : 'bg-marine'}`}
                initial={reduce ? false : { height: 0 }} animate={{ height: `${h}%` }} transition={{ duration: 0.8, delay: 0.4 + i * 0.06, ease: [0.22, 1, 0.36, 1] }} />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            <span className="border border-good/40 text-good px-2.5 py-1">Pub au-dessus du point mort</span>
            <span className="border border-marine text-coton/80 px-2.5 py-1">Point bas tréso : 64 k€</span>
          </div>
        </motion.div>

        <ul className="grid gap-4 max-w-md">
          {PILLARS.map((p, i) => (
            <motion.li key={p.t} initial={reduce ? false : { opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, delay: 0.5 + i * 0.1 }} className="flex gap-3">
              <span className="mt-2 h-1.5 w-1.5 bg-ciel shrink-0" />
              <div><div className="font-medium">{p.t}</div><div className="text-sm text-coton/65">{p.d}</div></div>
            </motion.li>
          ))}
        </ul>
      </div>

      <p className="legende relative z-[1] text-coton/45">© {new Date().getFullYear()} Daftime Advisory · Aperçu illustratif</p>
    </div>
  );
}
