// ═══════════════════════════════════════════════════════════════════════════
//  Landing COURTE « Émirats → Hong Kong » — /hong-kong/emirats (pubs hk3320, v3342).
//
//  Remplace, pour cet angle seulement, le gabarit long LandingHongKong (toujours
//  servi sur /hong-kong et /hong-kong/portugal, qui convertissent). Même URL,
//  même event cal.com, même pixel : seule la page change.
//
//  Recette de /consultation-ecommerce, la LP « dashboards » qui convertit :
//   - hero bleu nuit (charte Daftime), accroche de la pub (?a=1|2) avec la fin en
//     bleu ciel, le visage de Fabio : on réserve avec une personne, pas avec un cabinet ;
//   - le bouton fait défiler jusqu'au calendrier intégré, préchargé, sur tous les
//     appareils (6 déc. 2026 : sortir vers cal.com à part convertissait moins) ;
//   - cinq lignes « ça te parle ? », trois bénéfices, trois étapes, puis LE
//     CALENDRIER en position 4 ; qui est derrière, FAQ courte et CTA de fin après ;
//   - plus de tableau comparatif ni de liste d'objections : ils retardaient l'action.
//  Textes : src/landing-hong-kong/emirats-content.ts. Valeurs : config.ts.
//  Suivi : Lead au clic, Schedule à la confirmation cal.com (CalEmbed),
//  ViewContent à mi-page, faq_open ; utm_* / fbclid transmis à cal.com.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarCheck, Check } from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { Etiquette, LienCharte } from '@/components/brand/charte';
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

/** `?a=1|2` → accroche de la pub. Absent ou inconnu → variante 1. */
function useHero() {
  return useMemo(() => {
    const n = Number(new URLSearchParams(window.location.search).get('a'));
    return HERO_VARIANTS[n] ?? HERO_VARIANTS[1];
  }, []);
}

/** Le CTA unique : fait défiler jusqu'au calendrier intégré, sur tous les appareils
 *  (retour Fabio du 6 déc. 2026 : sortir vers cal.com à part convertit moins). Le href
 *  cal.com reste en secours : sans JS, appui long, ou si l'ancre manque.
 *  Forme : le bouton de la charte ; sa couleur vient de la surface où il est posé. */
function Cta({ placement, href, className = '' }: { placement: string; href: string; className?: string }) {
  const go = (e: React.MouseEvent<HTMLAnchorElement>) => {
    trackLead(`${PAGE}_${placement}`);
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

export default function LandingHongKongEmirats() {
  const hero = useHero();
  const cal = useMemo(() => calWithParams(calFor('emirats'), 'emirats'), []);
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
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ─────────────────────────────────────────────────────────── 1. Hero ── */}
      <section className="sur-nuit trame border-b">
        <div className="mx-auto max-w-4xl px-5 pb-12 pt-6 sm:pb-20">
          <DaftimeLogo title="Daftime Advisory" className="h-[22px] w-auto text-coton" />

          <p className="mt-10 sm:mt-16">
            <Etiquette>{HERO.eyebrow}</Etiquette>
          </p>
          <h1 className="titre mt-6 max-w-3xl text-[40px] sm:text-[60px]">
            {hero.title}{' '}
            <span className="text-ciel">
              {hero.highlight}
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-foreground/80 sm:text-xl">
            {HERO.subtitle}
          </p>
          <div className="mt-6 flex items-center gap-3">
            <img src={ADVISOR.photo} alt="" width={44} height={44} decoding="async"
              className="h-11 w-11 flex-shrink-0 rounded-full object-cover ring-1 ring-ciel/70" />
            <p className="text-[14px] leading-snug text-foreground/85">
              Avec <span className="font-medium text-foreground">{ADVISOR.name}</span>, {ADVISOR.role} chez Daftime Advisory
            </p>
          </div>
          <div className="mt-6">
            <Cta placement="hero" href={cal.fullUrl} />
          </div>
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
            {HERO.reassurance.map((r) => (
              <li key={r} className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-ciel" aria-hidden />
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

      {/* ──────────────────────────────── 3. Ce que change une société à HK ── */}
      <section className="sur-beige border-y">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <SectionTitle>{BENEFITS.title}</SectionTitle>
          <ul className="mt-8 grid gap-8 sm:grid-cols-3 sm:gap-8">
            {BENEFITS.items.map((b) => (
              <li key={b.title} className="border-t border-marine pt-5">
                <p className="titre text-[24px]">{b.title}</p>
                <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{b.text}</p>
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
                <span aria-hidden className="absolute left-[17px] top-10 h-[calc(100%-2.5rem)] w-px bg-border sm:hidden" />
              )}
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center bg-primary font-mono text-[13px] text-primary-foreground">
                {i + 1}
              </span>
              <div>
                <p className="titre text-[24px]">{s.title}</p>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ──────────────────── 5. Réservation (juste après « comment ça se passe ») ── */}
      <section id={BOOKING_ANCHOR} ref={bookingRef} className="sur-beige scroll-mt-2 border-t">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-16">
          <SectionTitle>{BOOKING.title}</SectionTitle>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.text}</p>
          {booked && (
            <p role="status" className="mt-6 flex items-start gap-2.5 border-l-2 border-good bg-good/10 px-4 py-3 text-[15px] font-medium text-good">
              <CalendarCheck className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-7">
            <CalEmbed cal={cal} page={PAGE} preload onBooked={() => setBooked(true)} />
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────── 6. Qui est derrière ── */}
      <section className="sur-marine">
        <div className="mx-auto max-w-4xl px-5 py-12 sm:py-20">
          <h2 className="titre text-[32px] sm:text-[44px]">
            {ABOUT.title}
          </h2>
          <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-foreground/80">{ABOUT.firm}</p>

          <div className="mt-8 flex items-center gap-4">
            <img src={ADVISOR.photo} alt={ADVISOR.name} width={80} height={80} loading="lazy" decoding="async"
              className="h-20 w-20 flex-shrink-0 rounded-full object-cover ring-1 ring-ciel/70" />
            <div>
              <p className="titre text-[24px]">{ADVISOR.name}</p>
              <p className="legende mt-1.5 text-ciel">{ADVISOR.role} · Daftime Advisory</p>
            </div>
          </div>
          <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-foreground/85">{ABOUT.bio}</p>

          <p className="mt-10 text-[15px] font-medium text-foreground/80">{ABOUT.servicesLead}</p>
          <ul className="mt-3 space-y-2.5">
            {ABOUT.services.map((s) => (
              <li key={s} className="flex items-start gap-2.5 text-[15px] leading-snug">
                <ArrowRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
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
        <div className="mt-7 border-t">
          {FAQ.map((f) => (
            <details
              key={f.q}
              onToggle={(e) => { if (e.currentTarget.open) trackFaqOpen(f.q, PAGE); }}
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
          <h2 className="titre text-[32px] sm:text-[44px]">{FINAL_CTA.title}</h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-foreground/80">{FINAL_CTA.text}</p>
          <div className="mt-7"><Cta placement="final" href={cal.fullUrl} /></div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── Pied ──
          pb-24 sur mobile : la barre collante ne doit pas masquer les mentions. */}
      <footer className="sur-nuit text-muted-foreground">
        <div className="mx-auto max-w-4xl px-5 py-10 pb-24 text-[13px] leading-relaxed sm:pb-10">
          <DaftimeLogo title="Daftime Advisory" className="mb-5 h-[22px] w-auto text-coton" />
          <p className="font-medium text-foreground">{LEGAL.name}</p>
          <p>{LEGAL.qualifier}</p>
          <p>{LEGAL.address} — {LEGAL.country}</p>
          <p>
            <a href={`mailto:${LEGAL.email}`} className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
              {LEGAL.email}
            </a>
          </p>
          <p className="text-[11px] text-muted-foreground/70">Hébergement : {HOST}</p>
          <div className="mt-2 flex flex-wrap gap-x-6">
            <a href="/mentions-legales" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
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
            © {new Date().getFullYear()} {LEGAL.name}. Les informations fiscales de cette page sont données à titre
            indicatif et ne constituent pas un conseil personnalisé.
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
          <Cta placement="sticky" href={cal.fullUrl} />
        </div>
      )}
    </div>
  );
}
