// ═══════════════════════════════════════════════════════════════════════════
//  Landings DAFTIME HONG KONG — trois angles, un seul gabarit.
//
//    /hong-kong/emirats   angle="emirats"    e-commerçants aux Émirats
//    /hong-kong/portugal  angle="portugal"   entrepreneurs au Portugal
//    /hong-kong           angle="structure"  résidents Émirats / France / Portugal
//
//  Une seule action par page : réserver 20 minutes. `?a=1|2` change UNIQUEMENT
//  le titre du hero pour que chaque vidéo retrouve sa promesse à l'arrivée.
//  Textes dans src/landing-hong-kong/content.ts, valeurs dans config.ts.
//
//  Même doctrine éditoriale que la landing Portugal de la plateforme :
//   1. Un seul objet encadré sur la page : le bloc offre, en navy. Le reste est
//      séparé par des filets, pas par des conteneurs.
//   2. Aucune série de blocs jumeaux : des listes, des hairlines.
//   3. Aucun carré d'icône teinté ; les icônes ponctuent, ne décorent pas.
//   Pas d'apparition au scroll : l'essentiel du trafic arrive par la webview
//   Instagram, le contenu doit être visible sans qu'aucun effet ne s'exécute.
//
//  Spécifique Hong Kong : le tableau « avant / après » ou « A / B » juste
//  après la preuve. C'est l'argument central des trois vidéos (LLC US vs HK,
//  liste noire avant / après, seul vs accompagné) ; il mérite d'être lisible
//  d'un coup d'œil, en deux colonnes et des filets.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, ShieldCheck, Stamp } from 'lucide-react';
import daftimeLogo from '@/assets/daftime-logo-trans.png';
import daftimeLogoWhite from '@/assets/daftime-logo-white-en.png';
import { Button } from '@/components/ui/button';
import { WorldMap } from '@/components/landing/WorldMap';

import { type Angle, FLAGS, HOST, LEGAL, LINKS, PRICING, calFor } from '@/landing-hong-kong/config';
import { BOOKING, CONTENT, CTA_REASSURANCE, HERO_REASSURANCE, PRICE_LINE } from '@/landing-hong-kong/content';
import { BOOKING_ANCHOR, CtaButton } from '@/landing-hong-kong/CtaButton';
import { CalEmbed } from '@/landing-hong-kong/CalEmbed';
import { trackFaqOpen, trackViewContent } from '@/lib/tracking';

/** `?a=1|2` → variante de hero. Paramètre absent ou invalide → variante 1. */
function useHeroVariant(angle: Angle) {
  return useMemo(() => {
    const variants = CONTENT[angle].hero.variants;
    const n = Number(new URLSearchParams(window.location.search).get('a'));
    return variants[n] ?? variants[1];
  }, [angle]);
}

/** Titre de section — une seule échelle typographique sur toute la page. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="max-w-2xl text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">
      {children}
    </h2>
  );
}

export default function LandingHongKong({ angle }: { angle: Angle }) {
  const c = CONTENT[angle];
  const cal = calFor(angle);
  const hero = useHeroVariant(angle);
  const [booked, setBooked] = useState(false);
  const [showSticky, setShowSticky] = useState(false);

  useEffect(() => {
    document.title = c.docTitle;
  }, [c.docTitle]);

  // Barre CTA mobile + signal d'intérêt à mi-page (convention des LP du repo).
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setShowSticky(y > window.innerHeight * 0.6);
      if (h > 0 && y / h >= 0.5) trackViewContent({ page: c.key });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [c.key]);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ───────────────────────────────────────────────────────── En-tête ── */}
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-5">
          <img src={daftimeLogo} alt="Daftime" width={96} height={22} className="h-[22px] w-auto" />
          <span className="h-4 w-px bg-border" aria-hidden />
          <span className="text-[11px] font-bold uppercase tracking-[0.28em] text-primary">{c.label}</span>
        </div>
      </header>

      {/* ───────────────────────────────────────────────────────────── Hero ──
          Texte à gauche, carte des implantations à droite sur desktop : c'est
          la preuve « on est des deux côtés » que les trois vidéos répètent. */}
      <section className="mx-auto grid max-w-5xl items-center gap-10 px-5 pb-12 pt-12 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14 sm:pb-16 sm:pt-20">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{hero.eyebrow}</p>
          <span className="mt-3.5 block h-1 w-14 rounded-full bg-accent" aria-hidden />
          <h1 className="mt-6 max-w-3xl text-[32px] font-semibold leading-[1.1] tracking-tight sm:text-[46px]">
            {hero.title}
          </h1>
          <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-muted-foreground sm:text-lg">
            {c.hero.subtitle}
          </p>
          <div className="mt-9">
            <CtaButton page={c.key} placement="hero" />
            <p className="mt-3.5 flex items-start gap-2 text-[15px] leading-relaxed text-muted-foreground">
              <Check className="mt-1 h-4 w-4 flex-shrink-0 text-emerald-600" aria-hidden />
              <span>{HERO_REASSURANCE}</span>
            </p>
          </div>
        </div>
        <figure className="mx-auto w-full max-w-md lg:max-w-none">
          <WorldMap cities={c.cities} />
          <figcaption className="mt-2 text-center text-[13px] text-muted-foreground">{c.mapCaption}</figcaption>
        </figure>
      </section>

      {/* ──────────────────────────────────────────── Preuve (position 2) ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-5xl px-5 py-7">
          <ul className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
            {c.proof.map((p) => (
              <li key={p.label}>
                <p className="text-[13px] font-semibold text-accent">{p.label}</p>
                <p className="mt-1.5 text-[13px] leading-snug text-primary-foreground/70">{p.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ────────────────────────────────────────────────────── Comparaison ──
          Deux colonnes et des filets. La colonne de droite (Hong Kong / après /
          avec Daftime) porte le texte plein, la gauche reste en gris. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
        <SectionTitle>{c.comparison.title}</SectionTitle>
        <div className="mt-8 sm:mt-10">
          <div className="hidden grid-cols-[1.1fr_1fr_1fr] gap-x-8 border-b pb-3 sm:grid">
            <span />
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{c.comparison.cols[0]}</span>
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">{c.comparison.cols[1]}</span>
          </div>
          <dl className="border-t sm:border-t-0">
            {c.comparison.rows.map((r) => (
              <div key={r.label} className="grid gap-y-2 border-b py-5 sm:grid-cols-[1.1fr_1fr_1fr] sm:gap-x-8 sm:py-5">
                <dt className="text-[16px] font-medium leading-snug tracking-tight">{r.label}</dt>
                <dd className="text-[15px] leading-relaxed text-muted-foreground">
                  <span className="mr-2 text-[11px] font-bold uppercase tracking-[0.18em] sm:hidden">{c.comparison.cols[0]} ·</span>
                  {r.a}
                </dd>
                <dd className="text-[15px] leading-relaxed text-foreground">
                  <span className="mr-2 text-[11px] font-bold uppercase tracking-[0.18em] text-primary sm:hidden">{c.comparison.cols[1]} ·</span>
                  {r.b}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="mt-6 text-[13px] leading-relaxed text-muted-foreground">{c.comparison.caveat}</p>
      </section>

      {/* ────────────────────────────────────── Friction → réponse (fusionné) ──
          La citation à gauche, la réponse à droite ; empilées sur mobile. */}
      <section className="border-t">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
          <SectionTitle>Ce qu’on entend, et ce qu’on en fait</SectionTitle>
          <ul className="mt-8 border-t sm:mt-10">
            {c.frictions.map((a) => (
              <li key={a.quote} className="grid gap-x-10 gap-y-2.5 border-b py-6 sm:grid-cols-2 sm:py-7">
                <p className="text-[17px] font-medium leading-snug tracking-tight sm:text-lg">{a.quote}</p>
                <p className="text-[15px] leading-relaxed text-muted-foreground">
                  <span className="font-semibold text-foreground">{a.answer}.</span> {a.detail}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ────────────────────────────────────────────────────────────── Équipe ──
          Deux colonnes de texte, pas deux cartes. Le filet jaune remplace le cadre. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
        <SectionTitle>{c.team.title}</SectionTitle>
        <div className="mt-10 grid gap-10 sm:mt-12 sm:grid-cols-2 sm:gap-12">
          {c.team.members.map((m) => (
            <div key={m.label}>
              <h3 className="text-lg font-semibold tracking-tight">{m.label}</h3>
              <span className="mt-3 block h-0.5 w-9 bg-accent" aria-hidden />
              <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">{m.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────── Offre ──
          LE seul objet encadré de la page, en navy : le point de bascule. */}
      <section className="border-y bg-secondary">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
          <SectionTitle>{c.offer.title}</SectionTitle>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{c.offer.intro}</p>

          <div className="mt-10 rounded-2xl bg-primary p-7 text-primary-foreground sm:p-11">
            {PRICING.from ? (
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-[15px] text-primary-foreground/65">À partir de</span>
                <span className="text-[46px] font-semibold leading-none tracking-tight tabular-nums sm:text-[64px]">
                  {PRICING.from} {PRICING.currency}
                </span>
                <span className="text-[15px] text-primary-foreground/65">{PRICING.period}</span>
              </p>
            ) : (
              <p className="text-[22px] font-semibold leading-snug tracking-tight sm:text-[28px]">{PRICE_LINE}</p>
            )}

            <ul className="mt-9 space-y-3.5 border-t border-white/15 pt-8">
              {c.offer.included.map((x) => (
                <li key={x} className="flex items-start gap-3 text-[15px] leading-relaxed">
                  <Check className="mt-1 h-4 w-4 flex-shrink-0 text-accent" aria-hidden />
                  {x}
                </li>
              ))}
            </ul>

            <p className="mt-8 text-[13px] leading-relaxed text-primary-foreground/60">{PRICING.footnote}</p>

            <div className="mt-9">
              <CtaButton page={c.key} placement="offre" variant="secondary" />
              <p className="mt-3.5 text-[15px] leading-relaxed text-primary-foreground/70">{CTA_REASSURANCE}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────────── FAQ ──
          <details> natif : zéro JS, accessible au clavier. L'ouverture est
          instrumentée : c'est la FAQ qui concentre le temps passé. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
        <SectionTitle>Questions fréquentes</SectionTitle>
        <div className="mt-10 border-t">
          {c.faq.map((f) => (
            <details
              key={f.q}
              onToggle={(e) => {
                if (e.currentTarget.open) trackFaqOpen(f.q, c.key);
              }}
              className="group border-b"
            >
              <summary className="flex cursor-pointer touch-manipulation list-none items-start justify-between gap-5 py-5 text-base font-medium leading-snug">
                {f.q}
                <ArrowRight
                  className="mt-1 h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"
                  aria-hidden
                />
              </summary>
              <p className="max-w-2xl pb-6 pr-9 text-[15px] leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>

        {/* CTA après la FAQ : le visiteur vient de lever ses objections. */}
        <div className="mt-12">
          <CtaButton page={c.key} placement="apres_faq" />
          <p className="mt-3.5 text-[15px] leading-relaxed text-muted-foreground">{CTA_REASSURANCE}</p>
        </div>
      </section>

      {/* ────────────────────────────────────────────────── CTA de fin de page ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-5xl flex-col items-start gap-5 px-5 py-12 sm:py-16">
          <ShieldCheck className="h-8 w-8 text-accent" aria-hidden />
          <h2 className="max-w-xl text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">{c.final.title}</h2>
          <p className="max-w-lg text-[15px] leading-relaxed text-primary-foreground/75">{c.final.body}</p>
          <div className="w-full sm:w-auto">
            <CtaButton page={c.key} placement="final" variant="secondary" />
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────── Réservation ── */}
      <section id={BOOKING_ANCHOR} className="border-b bg-secondary scroll-mt-4">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <SectionTitle>{BOOKING.title}</SectionTitle>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.sub}</p>
          {booked && (
            <p role="status" className="mt-6 border-l-2 border-emerald-600 bg-emerald-50 px-4 py-3 text-[15px] font-medium text-emerald-900">
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-8">
            <CalEmbed cal={cal} page={c.key} onBooked={() => setBooked(true)} />
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────────── Pied ──
          pb-24 sur mobile : la barre CTA collante ne doit pas masquer les mentions. */}
      <footer className="bg-primary text-primary-foreground/75">
        <div className="mx-auto max-w-5xl px-5 py-10 pb-24 sm:pb-10">
          <div className="flex flex-col gap-7 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-0.5 text-[13px] leading-relaxed">
              <img src={daftimeLogoWhite} alt="Daftime" width={112} height={28} className="mb-4 h-7 w-auto" />
              <p className="flex items-center gap-1.5 font-semibold text-primary-foreground">
                <Stamp className="h-3.5 w-3.5 text-accent" aria-hidden />
                {LEGAL.name}
              </p>
              <p>{LEGAL.qualifier}</p>
              <p>{LEGAL.address} — {LEGAL.country}</p>
              <p>
                <a href={`mailto:${LEGAL.email}`} className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-primary-foreground">
                  {LEGAL.email}
                </a>
              </p>
              <p className="text-[11px] leading-relaxed text-primary-foreground/50">Hébergement : {HOST}</p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 sm:flex-col sm:items-start">
              <Button asChild variant="secondary" className="h-11 touch-manipulation px-5">
                <a href={LINKS.mainSite} target="_blank" rel="noopener noreferrer">
                  Découvrir Daftime
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden />
                </a>
              </Button>
              <a href={LINKS.privacy} className="inline-flex min-h-[44px] items-center text-[13px] underline underline-offset-2 hover:text-primary-foreground">
                Politique de confidentialité
              </a>
            </div>
          </div>

          <p className="mt-8 border-t border-white/10 pt-5 text-[11px] leading-relaxed text-primary-foreground/50">
            © {new Date().getFullYear()} {LEGAL.name}. Tous droits réservés. Les informations fiscales et
            réglementaires présentées sur cette page sont données à titre indicatif et ne constituent pas un
            conseil personnalisé.
          </p>
        </div>
      </footer>

      {/* ──────────────────────────────────── Barre CTA collante (mobile) ──
          Même libellé, même action : le CTA unique rendu atteignable en
          permanence sur le format où arrive l'essentiel du trafic Meta. */}
      {FLAGS.stickyMobileCta && (
        <div
          aria-hidden={!showSticky}
          className={`fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 p-3 backdrop-blur transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
            showSticky ? 'translate-y-0' : 'invisible translate-y-full'
          }`}
        >
          <CtaButton page={c.key} placement="sticky" />
        </div>
      )}
    </div>
  );
}
