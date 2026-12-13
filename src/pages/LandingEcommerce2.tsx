// Landing E-COMMERCE v2 — orientée CONVERSION CLASSIQUE / attention faible.
// Distincte de /ecommerce : simple, émotionnelle, gros CTA, zéro jargon technique.
// Même funnel (call-first cal.com), même offre (1er dashboard offert). Ton direct, tutoiement.
// Habillage v2 (28/09/2026) : mêmes textes, même tracking ; ordre mobile inchangé, ordinateur en 2 colonnes
// avec l'aperçu de l'espace client ; animations en CSS pur (components/landing/lp.tsx) pour rester légère.
// Charte Daftime (octobre 2026) : le bleu nuit ouvre et ferme la page, les contenus se posent dans une grille de
// filets (plus de cartes arrondies ombrées), le bleu ciel porte le dernier appel ; bouton de la charte partout.
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Check, ShieldCheck, Percent, Megaphone, Wallet, Clock, Lock,
} from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { BoutonCharte, Etiquette } from '@/components/brand/charte';
import { BookingModal } from '@/components/booking/BookingModal';
import { trackLead, trackViewContent, trackFaqOpen } from '@/lib/tracking';
import { initCalTracking } from '@/lib/cal';
import { resolveBooking } from '@/lib/config';
import { ProductPreview, Reveal } from '@/components/landing/lp';

const CTA = 'Recevoir mon audit gratuit';

const PAINS = [
  '« Mon CA monte, mais mon compte en banque suit pas. »',
  '« Mes pubs tournent… mais elles me font gagner ou perdre ? Aucune idée. »',
  '« Ma vraie marge, une fois tout payé ? Je saurais pas te dire. »',
  '« Mes chiffres sont éclatés entre Shopify, Stripe, la pub, la banque… »',
];

const BENEFITS = [
  { icon: Percent, t: 'Ta vraie marge', d: 'Après pub, frais de paiement, livraison. Ce qu’il te reste vraiment dans la poche.' },
  { icon: Megaphone, t: 'Tes pubs, rentables ou pas', d: 'On relie ton ROAS à ta marge réelle. On te dit si tu gagnes… ou si tu brûles du cash.' },
  { icon: Wallet, t: 'Ton cash', d: 'Combien tu as, combien tu vas avoir, et quand ça va serrer. Fini les surprises.' },
];

const STEPS = [
  { n: 1, t: 'Tu réserves ton call', d: '20 min pour faire le point sur ton shop.' },
  { n: 2, t: 'On branche tes outils', d: 'Shopify, Stripe, Meta Ads, banque. On te guide, 5 min.' },
  { n: 3, t: 'Tu reçois ton audit', d: 'Livré sous 2 jours + 1h avec un expert pour tout t’expliquer.' },
];

const FAQ = [
  { q: 'Ça coûte combien ?', a: 'Ton audit financier est offert. Ensuite, à partir de 700 $/mois si tu veux un suivi continu (ton directeur financier externalisé) — sans engagement.' },
  { q: 'C’est offert, c’est quoi le piège ?', a: 'Aucun. On t’offre l’audit pour te prouver la valeur — tu repars avec, quoi qu’il arrive. Tu continues seulement si ça t’apporte quelque chose.' },
  { q: 'Je sais sortir le même dashboard avec l’IA. Pourquoi payer ?', a: [
    'Et tu as raison — la visualisation, c’est la couche facile.',
    'Le vrai enjeu est en dessous : réconcilier tes différentes sources, mapper ta structure comme il faut et sortir une data consolidée correcte et propre. Une réconciliation approximative ou un mauvais mapping, et l’IA te sort une visualisation impeccable… basée sur du faux.',
    'Ce que tu paies, c’est un expert qui structure ta data pour qu’elle soit cohérente, puis l’analyse, la comprend et te l’explique — en te recommandant ce qui compte vraiment de suivre.',
    'Il situe ta marge, ton ROAS et ton AOV face à ton secteur, et te propose les bons leviers : si c’est l’emailing, TikTok Shop ou Google Ads, il t’oriente vers le spécialiste adéquat.',
    'Bref : de l’expertise, du temps, de l’interprétation, du conseil et de l’aide au pilotage. Le travail d’un directeur financier — pour le prix de moins d’une journée du sien, par mois.',
  ] },
  { q: 'Ça me prend combien de temps ?', a: '1 à 2h par mois en call avec ton expert, plus des points ponctuels si besoin de clarifier ou d’un coup de main. On gère tout le reste.' },
  { q: 'Mes chiffres sont un bordel, c’est grave ?', a: 'Non. C’est le cas de 90 % des shops qu’on reprend.' },
  { q: 'Je dois changer d’outils ?', a: 'Non. On s’adapte à ce que tu utilises déjà.' },
  { q: 'C’est pour moi ?', a: 'Si tu fais au moins 1 000 $/jour de CA et que tu fais de la pub, oui.' },
];

// Aperçu du livrable (preuve de valeur). On montre l'ANALYSE d'un expert (verdict + recos chiffrées), pas de la data brute.
const DOT: Record<string, string> = { red: 'bg-[hsl(var(--bad))]', amber: 'bg-[hsl(var(--warn))]', emerald: 'bg-[hsl(var(--good))]' };
const VERDICT = 'Résultat : −2 700 €/mois. Et ce n’est pas ton CA le problème — chaque vente supplémentaire te coûte plus qu’elle ne te rapporte.';
const AUDIT_ACTIONS = [
  { c: 'red', t: 'Ton point mort pub, c’est un ROAS de 2,4. Deux campagnes Meta tournent à 1,8 depuis 3 semaines : elles achètent du CA à perte.', g: 'Coupe-les, bascule le budget sur ton retargeting (ROAS 4,1) → ≈ +1 800 €/mois' },
  { c: 'amber', t: 'Ta gamme lin dégage 3× la marge du coton, mais capte à peine 20 % de ton budget pub. Tu pousses tes produits les moins rentables.', g: 'Rééquilibre le mix → +5 pts de marge, à CA constant' },
  { c: 'emerald', t: 'Tu encaisses à J+3 mais paies tes fournisseurs comptant : chaque grosse commande te met dans le rouge avant de rapporter.', g: 'Négocie 30 j fournisseur → 3 semaines de trésorerie regagnées' },
];

const H2 = 'titre text-[2.25rem] lg:text-[3rem]';

export default function LandingEcommerce2({ advisor }: { advisor?: string } = {}) {
  const navigate = useNavigate();
  const [booking, setBooking] = useState(false);
  const [showSticky, setShowSticky] = useState(false);

  const openLead = (source: string) => { trackLead(advisor ? `${source}_${advisor}` : source); setBooking(true); };

  useEffect(() => { initCalTracking(resolveBooking(advisor).url); }, [advisor]);
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setShowSticky(y > window.innerHeight * 0.6);
      if (h > 0 && y / h >= 0.5) trackViewContent({ page: 'ecommerce-2' });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="v2 min-h-screen">
      {/* HEADER — ordinateur seulement : sur mobile (trafic pub), pas de bandeau, le logo est dans le haut de page */}
      <header className="hidden md:block sur-nuit sticky top-0 z-30 border-b !bg-nuit/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <DaftimeLogo title="Daftime Advisory" className="h-[20px] w-auto text-coton" />
          <div className="flex items-center gap-5">
            <button onClick={() => navigate('/auth')} className="text-[13px] text-coton/80 hover:text-coton transition-colors">
              Accéder à mon espace
            </button>
            <BoutonCharte petit onClick={() => openLead('header')} className="hidden md:inline-flex">{CTA}</BoutonCharte>
          </div>
        </div>
      </header>

      {/* HERO — bleu nuit et sa trame ; sur ordinateur, l'espace client à droite */}
      <section className="sur-nuit trame border-b">
        <DaftimeLogo title="Daftime Advisory" className="md:hidden absolute z-[1] top-6 left-1/2 -translate-x-1/2 h-[20px] w-auto text-coton" />
        <div className="relative z-[1] max-w-6xl mx-auto px-5 pt-16 md:pt-10 pb-12 lg:py-20 grid lg:grid-cols-[1.05fr_1fr] gap-12 items-center min-h-[100dvh] md:min-h-[calc(100dvh-4rem)] lg:min-h-0">
          <div className="max-w-lg mx-auto lg:mx-0 flex flex-col items-center text-center lg:items-start lg:text-left">
            <Etiquette>Marques e-commerce</Etiquette>
            <h1 className="titre mt-5 text-[2.5rem] sm:text-[3.25rem] lg:text-[4rem] !leading-[1.04]">
              Ton shop fait du CA.<br />
              Mais <span className="text-ciel">toi</span>, tu gagnes combien&nbsp;?
            </h1>
            <p className="mt-5 text-lg text-muted-foreground leading-relaxed">
              Ton directeur financier externalisé, spécialisé e-commerce&nbsp;: on regarde tes vrais chiffres et on te dit, en clair, où tu gagnes, où tu perds, et quoi changer.
            </p>
            <BoutonCharte onClick={() => openLead('hero')} className="mt-8 min-h-14 w-full sm:w-auto">{CTA}</BoutonCharte>
            <p className="mt-3 text-sm text-muted-foreground">Gratuit · 20 min · zéro pitch de vente</p>
            <p className="legende mt-8 text-muted-foreground flex items-center gap-2">
              <span className="w-1.5 h-1.5 bg-ciel" /> +40 shops accompagnés · 50 M€ de CA suivi
            </p>
          </div>
          <div className="hidden lg:block">
            <ProductPreview className="max-w-[460px] ml-auto" />
            <p className="legende mt-4 max-w-[460px] ml-auto text-center text-muted-foreground">Exemple sur données anonymisées.</p>
          </div>
        </div>
      </section>

      {/* PROBLÈME — agiter : quatre cases de la grille de filets */}
      <section className="px-5 py-16 lg:py-24">
        <div className="max-w-lg lg:max-w-6xl mx-auto grid lg:grid-cols-[0.9fr_1.1fr] gap-8 lg:gap-16 items-start">
          <Reveal>
            <Etiquette>Ça te parle ?</Etiquette>
            <h2 className={`mt-5 ${H2}`}>Le CA, tout le monde le voit. Le reste, personne.</h2>
          </Reveal>
          <div className="grid sm:grid-cols-2 border-l border-t">
            {PAINS.map((p, i) => (
              <Reveal key={p} delay={i * 80} className="border-r border-b p-5 text-[15px] font-medium leading-snug">{p}</Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* LE VERDICT — sur mobile : l'espace client (sur ordinateur, il est déjà dans le haut de page) */}
      <section className="lg:hidden px-5 pb-6">
        <div className="max-w-md mx-auto">
          <ProductPreview />
          <p className="legende mt-4 text-center text-muted-foreground">Exemple sur données anonymisées.</p>
        </div>
      </section>

      {/* SOLUTION — bénéfices simples, trois cases de la grille */}
      <section className="px-5 py-16 lg:py-20">
        <div className="max-w-lg lg:max-w-6xl mx-auto">
          <Reveal className="text-center">
            <h2 className={H2}>Nous, on te sort le vrai chiffre.</h2>
            <p className="mt-3 text-muted-foreground text-lg">Pas 40 métriques. Ce qui compte, en clair.</p>
          </Reveal>
          <div className="mt-10 grid lg:grid-cols-3 border divide-y lg:divide-y-0 lg:divide-x">
            {BENEFITS.map((b, i) => (
              <Reveal key={b.t} delay={i * 90} className="p-6 lg:p-8 flex lg:flex-col gap-4 lg:gap-6 items-start">
                <b.icon className="w-6 h-6 shrink-0 mt-1 lg:mt-0 text-primary" />
                <div>
                  <h3 className="titre text-[1.5rem]">{b.t}</h3>
                  <p className="text-muted-foreground text-[15px] mt-2 leading-relaxed">{b.d}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* CE QUE TU REÇOIS — l'analyse d'un expert (preuve de valeur) */}
      <section className="px-5 pb-16 lg:py-20">
        <div className="max-w-lg lg:max-w-6xl mx-auto grid lg:grid-cols-[0.85fr_1.15fr] gap-10 lg:gap-16 items-center">
          <Reveal className="text-center lg:text-left">
            <Etiquette>Concret</Etiquette>
            <h2 className={`mt-5 ${H2}`}>Voilà ce que tu reçois.</h2>
            <p className="mt-4 text-muted-foreground text-lg">Pas un export de data. L’analyse d’un expert&nbsp;: ce qui cloche, et quoi faire — chiffré.</p>
            <p className="hidden lg:flex mt-6 items-center gap-2 text-sm font-medium"><Check className="w-4 h-4 text-good" /> Lu et expliqué en visio par un expert e-commerce. Jamais un algo.</p>
          </Reveal>

          <Reveal delay={100}>
            <div className="border border-marine bg-card overflow-hidden">
              {/* le verdict — la phrase qu'un expert te dit, posée sur la nuit */}
              <div className="sur-nuit trame px-6 py-7">
                <div className="legende text-ciel">Le verdict · exemple</div>
                <p className="titre mt-3 text-[22px] lg:text-[26px] !leading-[1.2]">« {VERDICT} »</p>
              </div>
              {/* les recommandations chiffrées — la force de proposition */}
              <div className="px-6 py-6">
                <div className="legende text-muted-foreground">Ce qu’on te recommande, ce mois-ci</div>
                <ol className="mt-4 space-y-5">
                  {AUDIT_ACTIONS.map((a, i) => (
                    <li key={a.t} className="flex gap-3.5">
                      <span className="legende relative mt-0.5 w-6 h-6 border grid place-items-center shrink-0">
                        {i + 1}<span className={`absolute -right-1 -top-1 w-2 h-2 rounded-full ring-2 ring-card ${DOT[a.c]}`} />
                      </span>
                      <div>
                        <div className="text-[15px] leading-snug">{a.t}</div>
                        <div className="mt-1.5 text-sm font-medium text-primary leading-snug">{a.g}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="lg:hidden border-t bg-muted/50 px-6 py-3 text-center text-[13px] font-medium text-muted-foreground">
                Lu et expliqué en visio par un expert e-commerce. Jamais un algo.
              </div>
            </div>
            <p className="legende mt-3 text-center text-muted-foreground">Exemple anonymisé. Ton analyse est faite à partir de tes vrais chiffres.</p>
          </Reveal>
        </div>
      </section>

      {/* COMMENT ÇA MARCHE */}
      <section className="sur-beige border-y px-5 py-16 lg:py-20">
        <div className="max-w-lg lg:max-w-5xl mx-auto">
          <Reveal><h2 className={`${H2} text-center`}>Simple comme bonjour.</h2></Reveal>
          <ol className="mt-10 ml-3.5 lg:ml-0 border-l lg:border-l-0 border-marine/40 space-y-7 lg:space-y-0 lg:grid lg:grid-cols-3 lg:gap-6 relative">
            <span aria-hidden className="hidden lg:block absolute top-[14px] left-[16%] right-[16%] h-px bg-marine/40" />
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.n} delay={i * 110} className="relative pl-7 lg:pl-0 lg:text-center">
                <span className="legende absolute -left-[14px] -top-0.5 lg:relative lg:left-auto lg:top-auto lg:mx-auto lg:mb-4 w-7 h-7 bg-primary text-primary-foreground flex items-center justify-center text-[12px] ring-4 ring-background">{s.n}</span>
                <h3 className="font-medium">{s.t}</h3>
                <p className="text-muted-foreground text-sm mt-1">{s.d}</p>
              </Reveal>
            ))}
          </ol>
          <p className="legende mt-8 text-center text-primary flex items-center justify-center gap-2">
            <Clock className="w-4 h-4" /> Ton audit livré sous 2 jours.
          </p>
        </div>
      </section>

      {/* OFFRE + RISK REVERSAL — le seul bloc encadré en bleu nuit : le point de bascule */}
      <section className="px-5 py-16 lg:py-24">
        <Reveal className="sur-nuit trame max-w-xl mx-auto border p-7 sm:p-10 text-center">
          <h2 className="titre text-[2.25rem] lg:text-[2.75rem]">Ton audit financier, offert.</h2>
          <p className="mt-3 text-lg text-muted-foreground">Le suivi continu, c'est <b className="font-medium text-foreground">à partir de 700 $/mois</b>. L'audit est <b className="font-medium text-foreground">gratuit</b>.</p>
          <ul className="mt-6 inline-flex flex-col gap-2.5 text-left">
            {['Ton audit financier complet', '1h de revue de ton audit, en visio avec un expert', 'Tu repars avec, quoi qu’il arrive'].map((x) => (
              <li key={x} className="flex items-center gap-3 text-[15px]"><Check className="w-5 h-5 text-ciel shrink-0" /> {x}</li>
            ))}
          </ul>
          <BoutonCharte onClick={() => openLead('offer')} className="mt-8 min-h-14 w-full">{CTA}</BoutonCharte>
          <p className="mt-4 text-sm text-muted-foreground">
            Tu continues à partir de 700 $/mois <b className="font-medium text-foreground">seulement si ça t’aide</b>. Sinon, tu ne dois rien.
          </p>
        </Reveal>
      </section>

      {/* FONDATEUR — l'humain */}
      <section className="sur-beige border-y px-5 py-14 lg:py-16">
        <Reveal className="max-w-md lg:max-w-3xl mx-auto flex flex-col lg:flex-row items-center gap-5 lg:gap-10 text-center lg:text-left">
          <Avatar />
          <div>
            <div className="titre text-[26px]">Fabio Vieira</div>
            <div className="legende mt-1.5 text-muted-foreground">Founder · Daftime Advisory</div>
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
              C’est un humain qui connaît l’e-commerce — moi ou un de nos analystes — qui regarde tes chiffres et te les explique. Jamais un algo.
            </p>
            <p className="titre mt-4 text-[22px] !leading-[1.25]">« Un founder, sa place c’est sur son produit. Pas dans un tableur. »</p>
          </div>
        </Reveal>
      </section>

      {/* FAQ — des filets, pas des cartes */}
      <section className="px-5 py-16 lg:py-20">
        <div className="max-w-lg lg:max-w-2xl mx-auto">
          <h2 className={`${H2} text-center mb-8`}>Les questions qui reviennent.</h2>
          <div className="border-t">
            {FAQ.map((f) => (
              <details key={f.q} onToggle={(e) => { if (e.currentTarget.open) trackFaqOpen(f.q, 'ecommerce2'); }} className="group border-b">
                <summary className="flex items-start justify-between gap-3 cursor-pointer touch-manipulation py-5 font-medium leading-snug list-none [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <ArrowRight className="w-4 h-4 mt-1 text-muted-foreground shrink-0 transition-transform group-open:rotate-90" />
                </summary>
                {Array.isArray(f.a)
                  ? <div className="pb-5 pr-7 space-y-2.5">{f.a.map((p, i) => <p key={i} className="text-muted-foreground text-[15px] leading-relaxed">{p}</p>)}</div>
                  : <p className="text-muted-foreground text-[15px] pb-5 pr-7 leading-relaxed">{f.a}</p>}
              </details>
            ))}
          </div>
          {/* CTA au pic d'intention : juste après la levée d'objections. */}
          <BoutonCharte onClick={() => openLead('faq')} className="mt-8 min-h-14 w-full">{CTA}</BoutonCharte>
          <p className="mt-3 text-center text-sm text-muted-foreground">Gratuit · 20 min · zéro pitch · tu repars avec ton audit.</p>
        </div>
      </section>

      {/* CTA FINAL — l'aplat bleu ciel, la respiration de la page */}
      <section className="sur-ciel trame px-5 py-20">
        <Reveal className="relative z-[1] max-w-lg mx-auto flex flex-col items-center text-center gap-4">
          <ShieldCheck className="w-9 h-9" />
          <h2 className={H2}>Arrête de piloter à l’aveugle.</h2>
          <p className="text-foreground/80 text-lg">On te livre ton vrai bilan, gratuitement. Tu verras enfin où va ton argent.</p>
          <BoutonCharte onClick={() => openLead('cta_final')} className="mt-2 min-h-14 w-full sm:w-auto">{CTA}</BoutonCharte>
          <p className="text-sm text-foreground/70 flex items-center gap-2"><Lock className="w-3.5 h-3.5" /> Sans engagement · RGPD</p>
        </Reveal>
      </section>

      {/* FOOTER */}
      <footer className="sur-nuit text-muted-foreground pb-24 sm:pb-8">
        <div className="max-w-6xl mx-auto px-5 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-center">
          <DaftimeLogo className="h-[22px] w-auto text-coton" />
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs">
            <button onClick={() => navigate('/mentions-legales')} className="hover:text-foreground transition-colors">Mentions légales</button>
            <button onClick={() => navigate('/confidentialite')} className="hover:text-foreground transition-colors">Politique de confidentialité</button>
            <a href="mailto:fabio@daftime.ae" className="hover:text-foreground transition-colors">Contact</a>
            <button onClick={() => navigate('/auth')} className="md:hidden hover:text-foreground transition-colors">Accéder à mon espace</button>
          </nav>
          <p className="text-xs">© 2026 Daftime Advisory - FZCO · Dubai. Tous droits réservés.</p>
        </div>
      </footer>

      {/* STICKY CTA MOBILE */}
      <div className={`sur-nuit sm:hidden fixed inset-x-0 bottom-0 z-40 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t transition-transform duration-300 ${showSticky ? 'translate-y-0' : 'translate-y-full'}`}>
        <BoutonCharte onClick={() => openLead('sticky')} className="w-full">{CTA}</BoutonCharte>
        <p className="text-center text-[11px] text-muted-foreground mt-1.5">Gratuit · 20 min · zéro pitch de vente</p>
      </div>

      <BookingModal open={booking} onClose={() => setBooking(false)} advisor={advisor} />
    </div>
  );
}

// Photo Fabio (bucket public Supabase) — repli sur initiales.
const FABIO_PHOTO = 'https://emsixhbnlvnhpfleecln.supabase.co/storage/v1/object/public/advisors/fabiophoto.jpeg';
function Avatar() {
  const [err, setErr] = useState(false);
  if (err) return <div className="titre w-24 h-24 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[28px] shrink-0">FV</div>;
  return <img src={FABIO_PHOTO} alt="Fabio Vieira" loading="lazy" onError={() => setErr(true)} className="w-24 h-24 rounded-full object-cover border shrink-0" />;
}
