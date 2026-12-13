// Landing page publique Daftime — première page à l'arrivée sur le site (visiteur non connecté).
// Charte graphique d'octobre 2026 : le bleu nuit domine (barre du haut, promesse, pied), les contenus se posent
// dans une grille de filets, le bleu ciel sert de respiration (bandeau de rendez-vous). Tutoiement (doctrine).
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, LineChart, ShieldCheck,
  ShoppingBag, Building2, GraduationCap, Cloud, UtensilsCrossed, Briefcase, Network, Rocket, Megaphone,
} from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { BoutonCharte, Etiquette } from '@/components/brand/charte';
import { WorldMap } from '@/components/landing/WorldMap';
import { BrandLockup } from '@/components/layout/BrandLockup';
import { BookingModal } from '@/components/booking/BookingModal';
import { ProductPreview, Reveal } from '@/components/landing/lp';

const FEATURES = [
  { icon: Users, title: "Accompagnement d'experts", desc: 'Un conseiller qui connaît ton métier, à tes côtés chaque mois.' },
  { icon: LineChart, title: 'Une vision claire', desc: 'Un rapport lisible chaque mois : ta vraie marge, ta trésorerie, les 3 points à regarder.' },
  { icon: ShieldCheck, title: 'Ton espace sécurisé', desc: 'Tes rapports et tes échanges au même endroit, accessibles en toute confiance.' },
];

const SECTORS = [
  { icon: ShoppingBag, label: 'E-commerce' },
  { icon: Building2, label: 'Immobilier' },
  { icon: GraduationCap, label: 'Formation' },
  { icon: Cloud, label: 'SaaS & Tech' },
  { icon: UtensilsCrossed, label: 'Restauration & Hôtellerie' },
  { icon: Briefcase, label: 'Conseil & Services' },
  { icon: Network, label: 'Holdings & Groupes' },
  { icon: Rocket, label: 'Startups' },
  { icon: Megaphone, label: 'Agences & Médias' },
];

const H2 = 'titre text-[2.25rem] lg:text-[3rem]';

export default function Landing() {
  const navigate = useNavigate();
  const [bookingOpen, setBookingOpen] = useState(false);

  return (
    <div className="v2 min-h-screen">
      {/* Barre du haut */}
      <header className="sur-nuit sticky top-0 z-30 border-b !bg-nuit/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-3">
          <BrandLockup center={false} variant="light" logoClass="h-[20px]" />
          <div className="flex items-center gap-2">
            <button onClick={() => navigate('/auth')} className="h-10 px-3 text-sm font-medium text-coton/80 hover:text-coton transition-colors">Accéder à mon espace</button>
            <BoutonCharte petit onClick={() => setBookingOpen(true)} className="hidden sm:inline-flex">Prendre rendez-vous</BoutonCharte>
          </div>
        </div>
      </header>

      {/* Hero — la promesse + la carte des implantations, sur le fond de la marque */}
      <section className="sur-nuit trame border-b">
        <div className="max-w-6xl mx-auto px-5 pt-14 pb-16 lg:pt-24 lg:pb-28 grid lg:grid-cols-[1fr_1.05fr] gap-10 lg:gap-14 items-center">
          <div className="lp-rise text-center lg:text-left">
            <Etiquette>Direction financière externalisée</Etiquette>
            <h1 className="mt-6 titre text-[2.75rem] sm:text-6xl lg:text-[4.5rem] !leading-[1.04]">
              Des experts et de la vision, <span className="text-ciel">pour piloter ton activité.</span>
            </h1>
            <p className="text-lg text-muted-foreground mt-6 max-w-xl mx-auto lg:mx-0 leading-relaxed">
              Un expert qui suit tes chiffres chaque mois, et un espace clair pour les lire&nbsp;: où tu gagnes, où tu perds, et quoi décider.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 mt-9 justify-center lg:justify-start">
              <BoutonCharte onClick={() => setBookingOpen(true)}>Prendre rendez-vous gratuitement</BoutonCharte>
              <BoutonCharte variante="contour" onClick={() => navigate('/auth')}>Accéder à mon espace</BoutonCharte>
            </div>
          </div>
          <div className="lp-rise [animation-delay:.12s]">
            <WorldMap />
            <p className="mt-3 text-center legende text-ciel">Paris · Lisbonne · Dubaï</p>
          </div>
        </div>
      </section>

      {/* Atouts — trois cases de la grille de filets */}
      <section className="border-b">
        <div className="max-w-6xl mx-auto md:px-5 grid md:grid-cols-3 divide-y md:divide-y-0 md:divide-x md:border-x">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={i * 90} className="px-6 py-10 lg:px-9 lg:py-14">
              <f.icon className="w-6 h-6 text-primary" />
              <h3 className="titre text-[1.75rem] mt-6">{f.title}</h3>
              <p className="text-muted-foreground text-[15px] mt-3 leading-relaxed">{f.desc}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Passerelle e-commerce : le produit tel que le client le voit */}
      <section className="sur-nuit trame border-b">
        <div className="max-w-6xl mx-auto px-5 py-16 lg:py-24 grid lg:grid-cols-[1fr_1fr] gap-12 items-center">
          <Reveal className="text-center lg:text-left">
            <Etiquette>Marques e-commerce</Etiquette>
            <h2 className={`mt-5 ${H2}`}>Ton shop fait du CA. <span className="text-ciel">Mais toi, tu gagnes combien&nbsp;?</span></h2>
            <p className="mt-5 text-muted-foreground text-lg leading-relaxed">
              Ta vraie marge après pub, ta pub face à son point mort, ta trésorerie à 13 semaines. Ton audit financier est offert.
            </p>
            <BoutonCharte variante="secondaire" onClick={() => navigate('/ecommerce-2')} className="mt-8">Découvrir l'offre e-commerce</BoutonCharte>
          </Reveal>
          <div>
            <ProductPreview className="max-w-[440px] mx-auto lg:ml-auto lg:mr-0" />
            <p className="mt-4 text-center legende text-muted-foreground">Exemple sur données anonymisées</p>
          </div>
        </div>
      </section>

      {/* Secteurs — pictogrammes dans la grille, libellés en mono */}
      <section className="max-w-6xl mx-auto px-5 py-16 lg:py-24">
        <Reveal className="max-w-2xl">
          <Etiquette>Secteurs</Etiquette>
          <h2 className={`mt-5 ${H2}`}>Une expertise multi-secteurs</h2>
          <p className="text-muted-foreground mt-4 text-lg">Des indicateurs adaptés à chaque métier.</p>
        </Reveal>
        <ul className="mt-10 grid grid-cols-2 sm:grid-cols-3 border-l border-t">
          {SECTORS.map((s, i) => (
            <Reveal as="li" key={s.label} delay={i * 40} className="border-r border-b px-4 py-8 flex flex-col items-center justify-center gap-4 text-center">
              <s.icon className="w-6 h-6" />
              <span className="legende text-muted-foreground">{s.label}</span>
            </Reveal>
          ))}
        </ul>
      </section>

      {/* Bandeau RDV — un grand aplat bleu ciel, la respiration de la page */}
      <section className="sur-ciel trame">
        <Reveal className="max-w-3xl mx-auto px-5 py-20 lg:py-24 flex flex-col items-center text-center gap-6">
          <Etiquette>Rendez-vous offert</Etiquette>
          <h2 className={H2}>Parlons de ton activité</h2>
          <p className="text-lg max-w-lg text-nuit/80">
            Échange gratuitement avec un expert Daftime pour voir comment piloter ton activité plus sereinement.
          </p>
          <BoutonCharte onClick={() => setBookingOpen(true)}>Prendre rendez-vous gratuitement</BoutonCharte>
        </Reveal>
      </section>

      {/* Pied de page */}
      <footer className="sur-nuit border-t text-muted-foreground">
        <div className="max-w-6xl mx-auto px-5 py-9 flex flex-col sm:flex-row items-center justify-between gap-4">
          <DaftimeLogo className="h-6 w-auto text-coton" />
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs">
            <button onClick={() => navigate('/mentions-legales')} className="hover:text-coton transition-colors">Mentions légales</button>
            <button onClick={() => navigate('/confidentialite')} className="hover:text-coton transition-colors">Politique de confidentialité</button>
          </nav>
          <p className="text-xs">© {new Date().getFullYear()} Daftime Advisory. Tous droits réservés.</p>
        </div>
      </footer>

      {/* Modale RDV (partagée) — filet de sécurité in-app inclus. */}
      <BookingModal open={bookingOpen} onClose={() => setBookingOpen(false)} />
    </div>
  );
}
