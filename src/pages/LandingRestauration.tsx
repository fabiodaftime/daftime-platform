// ═══════════════════════════════════════════════════════════════════════════
//  Landing DAFTIME ADVISORY « restauration » — une page pour les quatre pubs
//  hospitality (restaurants, cafés, hôtels ; Dubaï et Émirats d'abord).
//
//    /restauration          `?a=1..4` change UNIQUEMENT le titre du hero, pour
//                           que chaque vidéo retrouve sa promesse à l'arrivée.
//
//  DEUX actions, comme annoncé dans les vidéos (« vous avez deux options ») :
//    1. prendre rendez-vous  → section #reserver  (cal.com, RDV découverte 30 min)
//    2. envoyer ses documents → section #documents (formulaire + dépôt de fichiers)
//  Textes dans src/landing-restauration/content.ts, valeurs dans config.ts.
//
//  Même doctrine éditoriale que les landings Portugal et Hong Kong :
//   1. Un seul objet encadré en navy : le bloc offre. Le reste est séparé par
//      des filets, pas par des conteneurs (le formulaire et le calendrier sont
//      des outils, pas des encadrés éditoriaux).
//   2. Aucune série de blocs jumeaux : des listes, des hairlines.
//   3. Aucun carré d'icône teinté ; les icônes ponctuent, ne décorent pas.
//   Pas d'apparition au scroll : l'essentiel du trafic arrive par la webview
//   Instagram, le contenu doit être visible sans qu'aucun effet ne s'exécute.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, ShieldCheck, Stamp } from 'lucide-react';
import daftimeLogo from '@/assets/daftime-logo-trans.png';
import daftimeLogoWhite from '@/assets/daftime-logo-white-en.png';
import { Button } from '@/components/ui/button';

import { CAL, FLAGS, HOST, LEGAL, LINKS, PAGE_KEY } from '@/landing-restauration/config';
import {
  BOOKING, COMPARISON, CTA_REASSURANCE, DOCS, DOC_TITLE, FAQ, FINAL, FRICTIONS, HEADER_LABEL,
  HERO_REASSURANCE, HERO_SUBTITLE, HERO_VARIANTS, KPI_PREVIEW, OFFER, OPTIONS, PROOF,
} from '@/landing-restauration/content';
import { BOOKING_ANCHOR, CtaButtons, DOCS_ANCHOR } from '@/landing-restauration/CtaButtons';
import { CalEmbed } from '@/landing-restauration/CalEmbed';
import { DocsForm } from '@/landing-restauration/DocsForm';
import { trackFaqOpen, trackViewContent } from '@/lib/tracking';

/** `?a=1..4` → variante de hero. Paramètre absent ou invalide → titre générique. */
function useHeroVariant() {
  return useMemo(() => {
    const n = Number(new URLSearchParams(window.location.search).get('a'));
    return HERO_VARIANTS[n] ?? HERO_VARIANTS[0];
  }, []);
}

/** Titre de section — une seule échelle typographique sur toute la page. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="max-w-2xl text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">
      {children}
    </h2>
  );
}

/** Le visuel du hero : l'écran de caisse de la pub, une seule ligne allumée. */
function KpiPreview() {
  const k = KPI_PREVIEW;
  return (
    <figure className="mx-auto w-full max-w-md lg:max-w-none">
      <div className="rounded-2xl border bg-card p-4 shadow-[0_18px_40px_-18px_rgba(19,18,58,0.35)] sm:p-5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.08em]">
            <span className="h-2.5 w-2.5 rounded-full bg-destructive" aria-hidden />
            {k.title}
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{k.badge}</span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2">
          {k.cells.map(([label, value]) => (
            <div key={label} className="rounded-lg bg-secondary px-3 py-2.5 opacity-55">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 text-[15px] font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-destructive px-3.5 py-3.5 text-destructive-foreground ring-4 ring-destructive/20">
          <span className="text-[12px] font-bold uppercase tracking-[0.04em]">{k.hot.label}</span>
          <span className="whitespace-nowrap text-[19px] font-semibold tabular-nums">{k.hot.value}</span>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-[13px] leading-relaxed text-muted-foreground">{k.caption}</figcaption>
    </figure>
  );
}

export default function LandingRestauration() {
  const hero = useHeroVariant();
  const [booked, setBooked] = useState(false);
  const [showSticky, setShowSticky] = useState(false);

  useEffect(() => {
    document.title = DOC_TITLE;
  }, []);

  // Barre d'actions mobile + signal d'intérêt à mi-page (convention des LP du repo).
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      // Masquée une fois les sections d'action atteintes : elle ne doit pas recouvrir le calendrier ni le formulaire.
      const actionsTop = document.getElementById(BOOKING_ANCHOR)?.getBoundingClientRect().top ?? Infinity;
      setShowSticky(y > window.innerHeight * 0.6 && actionsTop > window.innerHeight * 0.85);
      if (h > 0 && y / h >= 0.5) trackViewContent({ page: PAGE_KEY });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ───────────────────────────────────────────────────────── En-tête ── */}
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-5">
          <img src={daftimeLogo} alt="Daftime" width={96} height={22} className="h-[22px] w-auto" />
          <span className="h-4 w-px bg-border" aria-hidden />
          <span className="text-[11px] font-bold uppercase tracking-[0.28em] text-primary">{HEADER_LABEL}</span>
        </div>
      </header>

      {/* ───────────────────────────────────────────────────────────── Hero ──
          Texte et les DEUX actions à gauche ; à droite (sous le texte sur
          mobile), l'écran de caisse de la pub : une seule ligne allumée. */}
      <section className="mx-auto grid max-w-5xl items-center gap-10 px-5 pb-12 pt-12 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14 sm:pb-16 sm:pt-20">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{hero.eyebrow}</p>
          <span className="mt-3.5 block h-1 w-14 rounded-full bg-accent" aria-hidden />
          <h1 className="mt-6 max-w-3xl text-[32px] font-semibold leading-[1.1] tracking-tight sm:text-[46px]">
            {hero.title}
          </h1>
          <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-muted-foreground sm:text-lg">{HERO_SUBTITLE}</p>
          <div className="mt-9">
            <CtaButtons placement="hero" />
            <p className="mt-3.5 flex items-start gap-2 text-[15px] leading-relaxed text-muted-foreground">
              <Check className="mt-1 h-4 w-4 flex-shrink-0 text-emerald-600" aria-hidden />
              <span>{HERO_REASSURANCE}</span>
            </p>
          </div>
        </div>
        <KpiPreview />
      </section>

      {/* ──────────────────────────────────────────── Preuve (position 2) ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-5xl px-5 py-7">
          <ul className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
            {PROOF.map((p) => (
              <li key={p.label}>
                <p className="text-[13px] font-semibold text-accent">{p.label}</p>
                <p className="mt-1.5 text-[13px] leading-snug text-primary-foreground/70">{p.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────────────────────────────────────── Deux façons de démarrer ──
          La promesse de fin de vidéo, tenue dès le deuxième écran : deux
          colonnes de texte (pas deux cartes), chacune avec SON action. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
        <SectionTitle>{OPTIONS.title}</SectionTitle>
        <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{OPTIONS.intro}</p>
        <div className="mt-10 grid gap-10 sm:mt-12 sm:grid-cols-2 sm:gap-12">
          {OPTIONS.items.map((o) => (
            <div key={o.label}>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{o.step}</p>
              <h3 className="mt-2 text-lg font-semibold tracking-tight">{o.label}</h3>
              <span className="mt-3 block h-0.5 w-9 bg-accent" aria-hidden />
              <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">{o.body}</p>
              <div className="mt-6">
                <CtaButtons placement="options" only={o.cta} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ────────────────────────────────────────────────────── Comparaison ──
          Deux colonnes et des filets. La colonne de droite porte le texte
          plein, la gauche reste en gris. */}
      <section className="border-t">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
          <SectionTitle>{COMPARISON.title}</SectionTitle>
          <div className="mt-8 sm:mt-10">
            <div className="hidden grid-cols-[0.7fr_1fr_1.2fr] gap-x-8 border-b pb-3 sm:grid">
              <span />
              <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{COMPARISON.cols[0]}</span>
              <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">{COMPARISON.cols[1]}</span>
            </div>
            <dl className="border-t sm:border-t-0">
              {COMPARISON.rows.map((r) => (
                <div key={r.label} className="grid gap-y-2 border-b py-5 sm:grid-cols-[0.7fr_1fr_1.2fr] sm:gap-x-8">
                  <dt className="text-[16px] font-medium leading-snug tracking-tight">{r.label}</dt>
                  <dd className="text-[15px] leading-relaxed text-muted-foreground">
                    <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-[0.18em] sm:hidden">{COMPARISON.cols[0]}</span>
                    {r.a}
                  </dd>
                  <dd className="text-[15px] leading-relaxed text-foreground">
                    <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-[0.18em] text-primary sm:hidden">{COMPARISON.cols[1]}</span>
                    {r.b}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <p className="mt-6 text-[13px] leading-relaxed text-muted-foreground">{COMPARISON.caveat}</p>
        </div>
      </section>

      {/* ────────────────────────────────────── Friction → réponse (fusionné) ──
          La citation à gauche, la réponse à droite ; empilées sur mobile. */}
      <section className="border-t">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
          <SectionTitle>Ce qu’on entend, et ce qu’on en fait</SectionTitle>
          <ul className="mt-8 border-t sm:mt-10">
            {FRICTIONS.map((a) => (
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

      {/* ──────────────────────────────────────────────────────────── Offre ──
          LE seul objet éditorial encadré de la page, en navy. */}
      <section className="border-y bg-secondary">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
          <SectionTitle>{OFFER.title}</SectionTitle>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{OFFER.intro}</p>

          <div className="mt-10 rounded-2xl bg-primary p-7 text-primary-foreground sm:p-11">
            <p className="text-[22px] font-semibold leading-snug tracking-tight sm:text-[28px]">{OFFER.headline}</p>
            <ul className="mt-9 space-y-3.5 border-t border-white/15 pt-8">
              {OFFER.included.map((x) => (
                <li key={x} className="flex items-start gap-3 text-[15px] leading-relaxed">
                  <Check className="mt-1 h-4 w-4 flex-shrink-0 text-accent" aria-hidden />
                  {x}
                </li>
              ))}
            </ul>
            <p className="mt-8 text-[13px] leading-relaxed text-primary-foreground/60">{OFFER.footnote}</p>
            <div className="mt-9">
              <CtaButtons placement="offre" onDark />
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
          {FAQ.map((f) => (
            <details
              key={f.q}
              onToggle={(e) => {
                if (e.currentTarget.open) trackFaqOpen(f.q, PAGE_KEY);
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
      </section>

      {/* ────────────────────────────────────────────────── CTA de fin de page ── */}
      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-5xl flex-col items-start gap-5 px-5 py-12 sm:py-16">
          <ShieldCheck className="h-8 w-8 text-accent" aria-hidden />
          <h2 className="max-w-xl text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-[34px]">{FINAL.title}</h2>
          <p className="max-w-lg text-[15px] leading-relaxed text-primary-foreground/75">{FINAL.body}</p>
          <div className="w-full sm:w-auto">
            <CtaButtons placement="final" onDark />
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────── Réservation ── */}
      <section id={BOOKING_ANCHOR} className="scroll-mt-4 border-b bg-secondary">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Option 1</p>
          <div className="mt-2">
            <SectionTitle>{BOOKING.title}</SectionTitle>
          </div>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.sub}</p>
          {booked && (
            <p role="status" className="mt-6 border-l-2 border-emerald-600 bg-emerald-50 px-4 py-3 text-[15px] font-medium text-emerald-900">
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-8">
            <CalEmbed cal={CAL} page={PAGE_KEY} onBooked={() => setBooked(true)} />
          </div>
        </div>
      </section>

      {/* ──────────────────────────────────────────── Envoi de documents ── */}
      <section id={DOCS_ANCHOR} className="scroll-mt-4 border-b">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Option 2</p>
          <div className="mt-2">
            <SectionTitle>{DOCS.title}</SectionTitle>
          </div>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{DOCS.sub}</p>
          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_0.42fr] lg:gap-12">
            <DocsForm />
            <aside className="lg:order-none">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{DOCS.checklistTitle}</h3>
              <ul className="mt-4 space-y-3 border-t pt-5">
                {DOCS.checklist.map((x) => (
                  <li key={x} className="flex items-start gap-3 text-[15px] leading-relaxed">
                    <Check className="mt-1 h-4 w-4 flex-shrink-0 text-emerald-600" aria-hidden />
                    {x}
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────────── Pied ──
          pb-28 sur mobile : la barre d'actions collante ne doit pas masquer les mentions. */}
      <footer className="bg-primary text-primary-foreground/75">
        <div className="mx-auto max-w-5xl px-5 py-10 pb-28 sm:pb-10">
          <div className="flex flex-col gap-7 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-0.5 text-[13px] leading-relaxed">
              <img src={daftimeLogoWhite} alt="Daftime" width={112} height={28} className="mb-4 h-7 w-auto" />
              <p className="flex items-center gap-1.5 font-semibold text-primary-foreground">
                <Stamp className="h-3.5 w-3.5 text-accent" aria-hidden />
                {LEGAL.name}
              </p>
              <p>{LEGAL.qualifier}</p>
              <p>{LEGAL.address}, {LEGAL.country}</p>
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
            © {new Date().getFullYear()} {LEGAL.name}. Tous droits réservés. Les montants cités sur cette page sont des
            exemples et ne constituent ni une promesse de résultat ni un conseil personnalisé.
          </p>
        </div>
      </footer>

      {/* ──────────────────────────────────── Barre d'actions collante (mobile) ──
          Les deux actions, côte à côte, atteignables en permanence sur le
          format où arrive l'essentiel du trafic Meta. */}
      {FLAGS.stickyMobileCta && (
        <div
          aria-hidden={!showSticky}
          className={`fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 p-3 backdrop-blur transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
            showSticky ? 'translate-y-0' : 'invisible translate-y-full'
          }`}
        >
          <CtaButtons placement="sticky" compact />
        </div>
      )}
    </div>
  );
}
