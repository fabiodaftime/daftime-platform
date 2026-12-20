// ═══════════════════════════════════════════════════════════════════════════
//  Landing CONSULTATION E-COMMERCE — 20 min offertes avec Fabio (campagne Meta Ads).
//  Route : /consultation-ecommerce (entrée HTML autonome, cf. vite.config.ts).
//  Une seule action : réserver. Valeurs à renseigner : src/landing-consultation/config.ts.
//  Textes : src/landing-consultation/content.ts.
//
//  Charte Daftime (octobre 2026, marque nocturne) : hero et pied en bleu nuit, lecture
//  sur coton, bande bleu marine pour « qui est derrière », aplat bleu ciel pour le
//  dernier appel. Le bleu ciel n'est JAMAIS du texte sur fond clair (illisible) :
//  sur coton, l'accent est le bleu marine (primary). Titres en display (.titre),
//  libellés en mono capitales (.legende), bouton de la charte (aplat + pastille).
//
//  Suivi Meta : PageView seulement (head). Schedule = serveur (Make → API Conversions).
//
//  Mobile d'abord (90 % du trafic = webview Meta) : pas d'animation conditionnant
//  l'affichage, pas de librairie lourde, images locales de quelques ko.
//
//  Conversion (22/10, ~300 visites → 2 RDV) :
//   - sur mobile / webview Instagram-Facebook, le bouton ouvre DIRECTEMENT la page cal.com
//     (avant : long défilement jusqu'à une iframe montée tard, souvent bridée en webview) ;
//   - le calendrier est remonté juste après « Comment ça se passe » ;
//   - le titre du hero reprend l'accroche de la pub (?a=structure|question|clean|gratuit|tiktok|expat) ;
//   - le visage de Fabio dans le hero : on réserve avec une personne, pas avec un cabinet.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOpenOnAnchor } from '@/lib/landingAnchor';
import { ArrowRight, CalendarCheck, Check } from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { Etiquette, LienCharte } from '@/components/brand/charte';
import { ADVISOR, CAL, FLAGS, LEGAL, LINKS } from '@/landing-consultation/config';
import { withForwardParams } from '@/landing-consultation/params';
import { isInAppBrowser } from '@/lib/inApp';
import {
  ABOUT, BOOKING, COUNTRIES, CTA_LABEL, FAQ, FINAL_CTA, HERO, HERO_VARIANTS, PAINS, STEPS, type HeroVariantKey,
} from '@/landing-consultation/content';
import { CalEmbed } from '@/landing-consultation/CalEmbed';

const BOOKING_ANCHOR = 'reserver';

/** Mobile ou webview : on réserve sur la page cal.com elle-même (fiable, rapide, bouton retour natif). */
const directBooking = () =>
  isInAppBrowser() || (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches);

/** `?a=<clé>` (ou clé contenue dans utm_content) → accroche de la pub reprise dans le hero. */
function useHero() {
  return useMemo(() => {
    const sp = new URLSearchParams(window.location.search);
    const keys = Object.keys(HERO_VARIANTS) as HeroVariantKey[];
    const a = (sp.get('a') ?? '').toLowerCase();
    const uc = (sp.get('utm_content') ?? '').toLowerCase();
    const key = keys.find((k) => k === a) ?? keys.find((k) => uc.includes(k));
    return key ? HERO_VARIANTS[key] : { title: HERO.title, highlight: HERO.titleHighlight };
  }, []);
}

/** Le CTA unique. Un vrai lien vers cal.com (marche sans JS, appui long, webview) ;
 *  sur ordinateur, il fait défiler jusqu'au calendrier intégré. */
function Cta({ className = '' }: { className?: string }) {
  const href = useMemo(() => withForwardParams(CAL.fullUrl), []);
  const go = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (directBooking()) return; // navigation normale vers cal.com
    const target = document.getElementById(BOOKING_ANCHOR);
    if (!target) return;
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <LienCharte href={href} onClick={go} className={`min-h-14 w-full sm:min-h-12 sm:w-auto ${className}`}>
      {CTA_LABEL}
    </LienCharte>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="titre text-[32px] sm:text-[44px]">
      {children}
    </h2>
  );
}

export default function LandingConsultation() {
  const hero = useHero();
  const [booked, setBooked] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [bookingInView, setBookingInView] = useState(false);
  const bookingRef = useRef<HTMLElement>(null);
  // Lien d'un mail de séquence (« #reserver ») : la page s'ouvre sur le calendrier.
  useOpenOnAnchor(BOOKING_ANCHOR);

  // Barre CTA mobile après le hero.
  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > window.innerHeight * 0.7);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // La barre se retire quand le calendrier est à l'écran : elle masquerait le bas de l'iframe.
  useEffect(() => {
    const el = bookingRef.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setBookingInView(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const showSticky = FLAGS.stickyMobileCta && pastHero && !bookingInView;

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ─────────────────────────────────────────────────────────── 1. Hero ── */}
      <section className="sur-nuit trame border-b">
        <div className="mx-auto max-w-4xl px-5 pb-12 pt-6 sm:pb-20">
          <DaftimeLogo title="Daftime Advisory" className="h-[20px] w-auto text-coton" />

          <div className="mt-10 sm:mt-16">
            <Etiquette>{HERO.eyebrow}</Etiquette>
          </div>
          <h1 className="titre mt-5 max-w-3xl text-[38px] sm:text-[60px]">
            {/* « e-commerce » insécable : sinon le titre se coupe au tiret sur mobile. */}
            {hero.title.split('e-commerce').map((part, i) => (
              <span key={i}>
                {i > 0 && <span className="whitespace-nowrap">e-commerce</span>}
                {part}
              </span>
            ))}{' '}
            <span className="text-ciel">{hero.highlight}</span>
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted-foreground sm:text-xl">
            {HERO.subtitle}
          </p>
          <div className="mt-6 flex items-center gap-3">
            <img src={ADVISOR.photo} alt="" width={44} height={44} decoding="async"
              className="h-11 w-11 flex-shrink-0 rounded-full object-cover ring-1 ring-ciel" />
            <p className="text-[14px] leading-snug text-muted-foreground">
              Avec <span className="font-medium text-foreground">{ADVISOR.name}</span>, {ADVISOR.role} chez Daftime Advisory
            </p>
          </div>
          <div className="mt-6">
            <Cta />
          </div>
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
            {HERO.reassurance.map((r) => (
              <li key={r} className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-good" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────────────────────────────────────────────── 2. Ça te parle ? ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>{PAINS.title}</SectionTitle>
        <ul className="mt-7 border-t">
          {PAINS.items.map((p) => (
            <li key={p} className="flex items-start gap-3.5 border-b py-4">
              <Check className="mt-1 h-4 w-4 flex-shrink-0 text-primary" aria-hidden />
              <span className="text-[16px] leading-snug sm:text-[17px]">{p}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-[15px] font-medium text-muted-foreground">{PAINS.outro}</p>
      </section>

      {/* ──────────────────────────────────────── 3. Comment ça se passe ── */}
      <section className="border-t">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <SectionTitle>{STEPS.title}</SectionTitle>
          {/* Vraie séquence : la numérotation porte l'ordre. */}
          <ol className="mt-8 grid gap-0 sm:grid-cols-3 sm:gap-8">
            {STEPS.items.map((s, i) => (
              <li key={s.title} className="relative flex gap-4 pb-8 last:pb-0 sm:flex-col sm:pb-0">
                {i < STEPS.items.length - 1 && (
                  <span aria-hidden className="absolute left-[17px] top-10 h-[calc(100%-2.5rem)] w-px bg-border sm:hidden" />
                )}
                <span className="legende grid h-9 w-9 flex-shrink-0 place-items-center bg-primary text-[13px] text-primary-foreground">
                  {i + 1}
                </span>
                <div>
                  <p className="text-[17px] font-medium leading-snug">{s.title}</p>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ──────────── 4. Réservation (remontée juste après « comment ça se passe ») ── */}
      <section id={BOOKING_ANCHOR} ref={bookingRef} className="sur-beige scroll-mt-2 border-y">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-16">
          <SectionTitle>{BOOKING.title}</SectionTitle>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.text}</p>
          {booked && (
            <p
              role="status"
              className="mt-6 flex items-start gap-2.5 border-l-2 border-good bg-good/10 px-4 py-3 text-[15px] font-medium text-good"
            >
              <CalendarCheck className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-7">
            <CalEmbed onBooked={() => setBooked(true)} />
          </div>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────── 4. Pays ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>{COUNTRIES.title}</SectionTitle>
        <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-muted-foreground">{COUNTRIES.intro}</p>
        <ul className="mt-8 grid grid-cols-2 border-l border-t sm:grid-cols-4">
          {COUNTRIES.items.map((c) => (
            <li
              key={c}
              className="flex min-h-[56px] items-center border-b border-r px-4 py-3 text-[16px] font-medium"
            >
              {c}
            </li>
          ))}
        </ul>
      </section>

      {/* ───────────────────────────────────────────── 5. Qui est derrière ── */}
      <section className="sur-marine border-y">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <SectionTitle>{ABOUT.title}</SectionTitle>
          <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-muted-foreground">{ABOUT.firm}</p>

          <div className="mt-8 flex items-center gap-4">
            <img
              src={ADVISOR.photo}
              alt={ADVISOR.name}
              width={80}
              height={80}
              loading="lazy"
              decoding="async"
              className="h-20 w-20 flex-shrink-0 rounded-full object-cover ring-1 ring-ciel"
            />
            <div>
              <p className="titre text-[24px]">{ADVISOR.name}</p>
              <p className="legende mt-1.5 text-ciel">{ADVISOR.role} · Daftime Advisory</p>
            </div>
          </div>
          {ADVISOR.bio ? (
            <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-foreground/85">{ADVISOR.bio}</p>
          ) : (
            import.meta.env.DEV && (
              <p className="mt-5 border border-dashed border-ciel/60 px-3 py-2 text-[13px] text-ciel">
                [TEXTE BIO] — à renseigner dans src/landing-consultation/config.ts (masqué en ligne tant que vide)
              </p>
            )
          )}

          <p className="mt-10 text-[15px] font-medium text-foreground/85">{ABOUT.servicesLead}</p>
          <ul className="mt-3 space-y-2.5">
            {ABOUT.services.map((s) => (
              <li key={s} className="flex items-start gap-2.5 text-[15px] leading-snug">
                <ArrowRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                {s}
              </li>
            ))}
          </ul>
          <div className="mt-10">
            <Cta />
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── 6. FAQ ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>Questions fréquentes</SectionTitle>
        <div className="mt-7 border-t">
          {FAQ.map((f) => (
            <details
              key={f.q}
              className="group border-b"
            >
              <summary className="flex min-h-[56px] cursor-pointer touch-manipulation list-none items-center justify-between gap-5 py-4 text-[16px] font-medium leading-snug [&::-webkit-details-marker]:hidden">
                {f.q}
                <ArrowRight
                  className="h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"
                  aria-hidden
                />
              </summary>
              <p className="max-w-2xl pb-5 pr-9 text-[15px] leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ────────────────────────────────────────────────────── CTA de fin ── */}
      <section className="sur-ciel trame">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-16">
          <SectionTitle>{FINAL_CTA.title}</SectionTitle>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-foreground/80">{FINAL_CTA.text}</p>
          <div className="mt-7"><Cta /></div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── Pied ──
          pb-24 sur mobile : la barre collante ne doit pas masquer les mentions. */}
      <footer className="sur-nuit text-muted-foreground">
        <div className="mx-auto max-w-4xl px-5 py-10 pb-24 text-[13px] leading-relaxed sm:pb-10">
          <DaftimeLogo title="Daftime Advisory" className="mb-5 h-[22px] w-auto text-coton" />
          <p className="font-medium text-foreground">{LEGAL.name}</p>
          <p>{LEGAL.address}</p>
          <p>
            <a href={`mailto:${LEGAL.email}`} className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
              {LEGAL.email}
            </a>
          </p>
          <div className="mt-2 flex flex-wrap gap-x-6">
            <a href={LINKS.legal} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
              Mentions légales
            </a>
            <a href={LINKS.privacy} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
              Confidentialité
            </a>
            <a href={LINKS.mainSite} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
              daftime.ae
            </a>
          </div>
          <p className="mt-6 border-t pt-5 text-[11px] text-muted-foreground/70">
            © {new Date().getFullYear()} {LEGAL.name}. Les informations de cette page ne constituent pas un conseil personnalisé.
          </p>
        </div>
      </footer>

      {/* ──────────────────────────────────── Barre CTA collante (mobile) ── */}
      {FLAGS.stickyMobileCta && (
        <div
          aria-hidden={!showSticky}
          className={`sur-nuit fixed inset-x-0 bottom-0 z-40 border-t p-3 transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
            showSticky ? 'translate-y-0' : 'invisible translate-y-full'
          }`}
        >
          <Cta />
        </div>
      )}
    </div>
  );
}
