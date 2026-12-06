// ═══════════════════════════════════════════════════════════════════════════
//  Landing COURTE « Émirats → Hong Kong » — /hong-kong/emirats (pubs hk3320, v3342).
//
//  Remplace, pour cet angle seulement, le gabarit long LandingHongKong (toujours
//  servi sur /hong-kong et /hong-kong/portugal, qui convertissent). Même URL,
//  même event cal.com, même pixel : seule la page change.
//
//  Recette de /consultation-ecommerce, la LP « dashboards » qui convertit :
//   - hero navy, accroche de la pub (?a=1|2) avec la fin surlignée en jaune,
//     le visage de Fabio : on réserve avec une personne, pas avec un cabinet ;
//   - sur mobile / webview Instagram-Facebook, le bouton ouvre DIRECTEMENT
//     cal.com (un vrai lien) ; sur ordinateur il fait défiler jusqu'au calendrier ;
//   - cinq lignes « ça te parle ? », trois bénéfices, trois étapes, puis LE
//     CALENDRIER en position 4 ; qui est derrière, FAQ courte et CTA de fin après ;
//   - plus de tableau comparatif ni de liste d'objections : ils retardaient l'action.
//  Textes : src/landing-hong-kong/emirats-content.ts. Valeurs : config.ts.
//  Suivi : Lead au clic, Schedule à la confirmation cal.com (CalEmbed),
//  ViewContent à mi-page, faq_open ; utm_* / fbclid transmis à cal.com.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarCheck, Check } from 'lucide-react';
import daftimeLogoWhite from '@/assets/daftime-logo-white-sm.png';
import { isInAppBrowser } from '@/lib/inApp';
import { trackFaqOpen, trackLead, trackViewContent } from '@/lib/tracking';

import { FLAGS, HOST, LEGAL, LINKS, calFor } from '@/landing-hong-kong/config';
import { calWithParams } from '@/landing-hong-kong/params';
import {
  ABOUT, BENEFITS, BOOKING, CTA_LABEL, DOC_TITLE, FAQ, FINAL_CTA, HERO, HERO_VARIANTS, PAINS, STEPS,
} from '@/landing-hong-kong/emirats-content';
import { CalEmbed } from '@/landing-hong-kong/CalEmbed';

const PAGE = 'hk_emirats';
const BOOKING_ANCHOR = 'reserver';
/** Même photo que /consultation-ecommerce (public/consultation/fabio.webp). */
const ADVISOR = { name: 'Fabio Vieira', role: 'Partner', photo: '/consultation/fabio.webp' } as const;

/** Mobile ou webview : on réserve sur la page cal.com elle-même (fiable, rapide, bouton retour natif). */
const directBooking = () =>
  isInAppBrowser() || (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches);

/** `?a=1|2` → accroche de la pub. Absent ou inconnu → variante 1. */
function useHero() {
  return useMemo(() => {
    const n = Number(new URLSearchParams(window.location.search).get('a'));
    return HERO_VARIANTS[n] ?? HERO_VARIANTS[1];
  }, []);
}

/** Le CTA unique : un vrai lien vers cal.com (marche sans JS, appui long, webview) ;
 *  sur ordinateur, il fait défiler jusqu'au calendrier intégré. */
function Cta({ placement, href, className = '' }: { placement: string; href: string; className?: string }) {
  const go = (e: React.MouseEvent<HTMLAnchorElement>) => {
    trackLead(`${PAGE}_${placement}`);
    if (directBooking()) return; // navigation normale vers cal.com
    const target = document.getElementById(BOOKING_ANCHOR);
    if (!target) return;
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <a
      href={href}
      onClick={go}
      className={`inline-flex h-14 w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-accent px-7 text-base font-semibold text-accent-foreground shadow-[0_6px_20px_-8px_rgba(214,211,3,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-primary motion-reduce:transition-none sm:w-auto ${className}`}
    >
      <CalendarCheck className="h-5 w-5" aria-hidden />
      {CTA_LABEL}
    </a>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-balance text-[26px] font-semibold leading-[1.15] tracking-tight text-primary sm:text-[34px]">
      {children}
    </h2>
  );
}

export default function LandingHongKongEmirats() {
  const hero = useHero();
  const cal = useMemo(() => calWithParams(calFor('emirats')), []);
  const [booked, setBooked] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [bookingInView, setBookingInView] = useState(false);
  const bookingRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = DOC_TITLE;
  }, []);

  // Barre CTA mobile après le hero + signal d'intérêt à mi-page.
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setPastHero(y > window.innerHeight * 0.7);
      if (h > 0 && y / h >= 0.5) trackViewContent({ page: PAGE });
    };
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
    <div className="min-h-screen bg-white text-primary antialiased">
      {/* ─────────────────────────────────────────────────────────── 1. Hero ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-4xl px-5 pb-12 pt-6 sm:pb-20">
          <img src={daftimeLogoWhite} alt="Daftime Advisory" width={116} height={32} className="h-8 w-auto" />

          <p className="mt-10 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent sm:mt-16">
            {HERO.eyebrow}
          </p>
          <h1 className="mt-4 max-w-3xl text-balance text-[31px] font-semibold leading-[1.14] tracking-tight sm:text-[50px] sm:leading-[1.08]">
            {hero.title}{' '}
            <span className="box-decoration-clone rounded-md bg-accent px-2 text-accent-foreground">
              {hero.highlight}
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-primary-foreground/80 sm:text-xl">
            {HERO.subtitle}
          </p>
          <div className="mt-6 flex items-center gap-3">
            <img src={ADVISOR.photo} alt="" width={44} height={44} decoding="async"
              className="h-11 w-11 flex-shrink-0 rounded-full object-cover ring-2 ring-accent" />
            <p className="text-[14px] leading-snug text-primary-foreground/85">
              Avec <span className="font-semibold text-primary-foreground">{ADVISOR.name}</span>, {ADVISOR.role} chez Daftime Advisory
            </p>
          </div>
          <div className="mt-6">
            <Cta placement="hero" href={cal.fullUrl} />
          </div>
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-primary-foreground/75">
            {HERO.reassurance.map((r) => (
              <li key={r} className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-accent" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────────────────────────────────────────────── 2. Ça te parle ? ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>{PAINS.title}</SectionTitle>
        <ul className="mt-7 border-t border-primary/10">
          {PAINS.items.map((p) => (
            <li key={p} className="flex items-start gap-3.5 border-b border-primary/10 py-4">
              <span className="mt-0.5 grid h-6 w-6 flex-shrink-0 place-items-center rounded-full bg-accent">
                <Check className="h-3.5 w-3.5 text-accent-foreground" strokeWidth={3} aria-hidden />
              </span>
              <span className="text-[16px] leading-snug sm:text-[17px]">{p}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-[15px] font-medium text-muted-foreground">{PAINS.outro}</p>
      </section>

      {/* ──────────────────────────────── 3. Ce que change une société à HK ── */}
      <section className="bg-secondary">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <SectionTitle>{BENEFITS.title}</SectionTitle>
          <ul className="mt-8 grid gap-8 sm:grid-cols-3 sm:gap-8">
            {BENEFITS.items.map((b) => (
              <li key={b.title}>
                <span className="block h-1 w-10 rounded-full bg-accent" aria-hidden />
                <p className="mt-3 text-[17px] font-semibold leading-snug">{b.title}</p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{b.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ──────────────────────────────────────── 4. Comment ça se passe ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>{STEPS.title}</SectionTitle>
        <ol className="mt-8 grid gap-0 sm:grid-cols-3 sm:gap-8">
          {STEPS.items.map((s, i) => (
            <li key={s.title} className="relative flex gap-4 pb-8 last:pb-0 sm:flex-col sm:pb-0">
              {i < STEPS.items.length - 1 && (
                <span aria-hidden className="absolute left-[17px] top-10 h-[calc(100%-2.5rem)] w-px bg-primary/15 sm:hidden" />
              )}
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-primary text-[15px] font-semibold text-accent">
                {i + 1}
              </span>
              <div>
                <p className="text-[17px] font-semibold leading-snug">{s.title}</p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ──────────────────── 5. Réservation (juste après « comment ça se passe ») ── */}
      <section id={BOOKING_ANCHOR} ref={bookingRef} className="scroll-mt-2 border-t border-primary/10 bg-secondary">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-16">
          <SectionTitle>{BOOKING.title}</SectionTitle>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.text}</p>
          {booked && (
            <p role="status" className="mt-6 flex items-start gap-2.5 rounded-lg bg-accent px-4 py-3 text-[15px] font-medium text-accent-foreground">
              <CalendarCheck className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-7">
            <CalEmbed cal={cal} page={PAGE} preloadDesktop onBooked={() => setBooked(true)} />
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────── 6. Qui est derrière ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <h2 className="text-balance text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">
            {ABOUT.title}
          </h2>
          <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-primary-foreground/80">{ABOUT.firm}</p>

          <div className="mt-8 flex items-center gap-4">
            <img src={ADVISOR.photo} alt={ADVISOR.name} width={80} height={80} loading="lazy" decoding="async"
              className="h-20 w-20 flex-shrink-0 rounded-full object-cover ring-2 ring-accent" />
            <div>
              <p className="text-[18px] font-semibold">{ADVISOR.name}</p>
              <p className="text-[14px] text-primary-foreground/70">{ADVISOR.role} · Daftime Advisory</p>
            </div>
          </div>
          <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-primary-foreground/85">{ABOUT.bio}</p>

          <p className="mt-10 text-[15px] font-medium text-primary-foreground/80">{ABOUT.servicesLead}</p>
          <ul className="mt-3 space-y-2.5">
            {ABOUT.services.map((s) => (
              <li key={s} className="flex items-start gap-2.5 text-[15px] leading-snug">
                <ArrowRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent" aria-hidden />
                {s}
              </li>
            ))}
          </ul>
          <div className="mt-10">
            <Cta placement="about" href={cal.fullUrl} />
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── 7. FAQ ── */}
      <section className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
        <SectionTitle>Questions fréquentes</SectionTitle>
        <div className="mt-7 border-t border-primary/10">
          {FAQ.map((f) => (
            <details
              key={f.q}
              onToggle={(e) => { if (e.currentTarget.open) trackFaqOpen(f.q, PAGE); }}
              className="group border-b border-primary/10"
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
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-16">
          <h2 className="text-balance text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">{FINAL_CTA.title}</h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-primary-foreground/75">{FINAL_CTA.text}</p>
          <div className="mt-7"><Cta placement="final" href={cal.fullUrl} /></div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── Pied ──
          pb-24 sur mobile : la barre collante ne doit pas masquer les mentions. */}
      <footer className="bg-primary text-primary-foreground/70">
        <div className="mx-auto max-w-4xl px-5 py-10 pb-24 text-[13px] leading-relaxed sm:pb-10">
          <img src={daftimeLogoWhite} alt="Daftime Advisory" width={102} height={28} className="mb-4 h-7 w-auto" />
          <p className="font-semibold text-primary-foreground">{LEGAL.name}</p>
          <p>{LEGAL.qualifier}</p>
          <p>{LEGAL.address} — {LEGAL.country}</p>
          <p>
            <a href={`mailto:${LEGAL.email}`} className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-primary-foreground">
              {LEGAL.email}
            </a>
          </p>
          <p className="text-[11px] text-primary-foreground/50">Hébergement : {HOST}</p>
          <div className="mt-2 flex flex-wrap gap-x-6">
            <a href="/mentions-legales" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-primary-foreground">
              Mentions légales
            </a>
            <a href={LINKS.privacy} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-primary-foreground">
              Confidentialité
            </a>
            <a href={LINKS.mainSite} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-primary-foreground">
              daftime.ae
            </a>
          </div>
          <p className="mt-6 border-t border-white/10 pt-5 text-[11px] text-primary-foreground/50">
            © {new Date().getFullYear()} {LEGAL.name}. Les informations fiscales de cette page sont données à titre
            indicatif et ne constituent pas un conseil personnalisé.
          </p>
        </div>
      </footer>

      {/* ──────────────────────────────────── Barre CTA collante (mobile) ── */}
      {FLAGS.stickyMobileCta && (
        <div
          aria-hidden={!showSticky}
          className={`fixed inset-x-0 bottom-0 z-40 border-t border-primary/10 bg-white/95 p-3 backdrop-blur transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
            showSticky ? 'translate-y-0' : 'invisible translate-y-full'
          }`}
        >
          <Cta placement="sticky" href={cal.fullUrl} />
        </div>
      )}
    </div>
  );
}
