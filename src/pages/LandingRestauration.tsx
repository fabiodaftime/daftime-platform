// ═══════════════════════════════════════════════════════════════════════════
//  Landing DAFTIME ADVISORY « restauration » — une page pour les quatre pubs
//  hospitality (restaurants, cafés, hôtels ; aucun marché annoncé : bureaux à
//  Dubaï, Paris, Lisbonne et Hong Kong).
//
//    /restauration          `?a=1..8` change UNIQUEMENT le titre du hero, pour
//                           que chaque pub retrouve sa promesse à l'arrivée
//                           (1 à 4 : vidéos ; 5 à 8 : statiques, aussi reconnues
//                           par leur identifiant Meta, voir config.ts).
//    /restauration-en       la même page en anglais (flyers imprimés). Même composant :
//                           seuls les textes changent (src/landing-restauration/locale.ts).
//
//  DEUX actions, comme annoncé dans les vidéos (« vous avez deux options ») :
//    1. prendre rendez-vous  → section #reserver  (cal.com, RDV découverte 30 min)
//    2. envoyer ses documents → section #documents (formulaire + dépôt de fichiers)
//  Et une porte de sortie pour qui n'est prêt à aucune des deux (22 déc. 2026) : l'e-book gratuit,
//  en lien sous les boutons du hero, en ligne sous les deux options et après la FAQ. Il mène à la
//  landing e-book (/ebook/…), qui garde la pub d'origine. Page française seulement.
//  Textes dans src/landing-restauration/content.ts, valeurs dans config.ts.
//
//  PAGE COURTE (retours de Fabio, 3 déc. 2026) : hero, preuve, les deux options,
//  puis directement le calendrier et le formulaire ; l'offre et la FAQ passent après.
//  6 déc. 2026, recette de la page Hong Kong Émirats : visage dans le hero, calendrier
//  préchargé et remonté avant l'offre, accroches des quatre pubs statiques (?a=5..8).
//  Plus de tableau comparatif ni de liste d'objections : ils retardaient l'action.
//  Les deux boutons SUIVENT le visiteur : dans l'en-tête collant sur ordinateur,
//  dans une barre en bas d'écran sur téléphone.
//
//  Même doctrine éditoriale que les landings Portugal et Hong Kong, à la charte
//  Daftime (marque nocturne : en-tête, hero et pied en bleu nuit, lecture sur coton) :
//   1. Un seul objet éditorial encadré en bleu nuit : le bloc offre.
//   2. Aucune série de blocs jumeaux : des listes, des filets.
//   3. Aucun carré d'icône teinté ; les icônes ponctuent, ne décorent pas.
//   Pas d'apparition au scroll : l'essentiel du trafic arrive par la webview
//   Instagram, le contenu doit être visible sans qu'aucun effet ne s'exécute.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOpenOnAnchor } from '@/lib/landingAnchor';
import { ArrowRight, Check, Stamp } from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { Etiquette, LienCharte } from '@/components/brand/charte';

import {
  CAL, EBOOK_COVER, EXAMPLE_IMAGES, FLAGS, HOST, KPI_ON_PHONE, LEGAL, LINKS, PAGE_KEY, ebookForVariant, ebookUrl, heroVariantOf,
  whatsappUrl, type EbookKey,
} from '@/landing-restauration/config';
import {
  ADVISOR, BOOKING, CTA_REASSURANCE, DOCS, DOC_TITLE, EBOOK, EXAMPLE, FAQ, HEADER_LABEL,
  HERO_REASSURANCE, HERO_SUBTITLE, HERO_VARIANTS, KPI_PREVIEW, OFFER, OPTIONS, PROOF, UI, WHATSAPP,
} from '@/landing-restauration/content';
import { BOOKING_ANCHOR, CtaButtons, DOCS_ANCHOR } from '@/landing-restauration/CtaButtons';
import { CalEmbed } from '@/landing-restauration/CalEmbed';
import { DocsForm } from '@/landing-restauration/DocsForm';
import { track, trackFaqOpen, trackViewContent } from '@/lib/tracking';

/** `?a=1..8`, ou la pub statique reconnue par son identifiant → variante de hero.
 *  Paramètre absent ou invalide → titre générique. `kpiOnPhone` : l'écran de caisse est le visuel de
 *  cette arrivée, on le montre aussi sur téléphone (voir KPI_ON_PHONE). */
function useHeroVariant() {
  return useMemo(() => {
    const asked = heroVariantOf();
    const n = asked in HERO_VARIANTS ? asked : 0;
    return { ...HERO_VARIANTS[n], kpiOnPhone: KPI_ON_PHONE.has(n) };
  }, []);
}

/** L'e-book proposé à ce visiteur (celui qui suit l'accroche de sa pub) et son lien, ou `null` si la langue
 *  servie n'a pas d'e-book. */
function useEbook() {
  return useMemo(() => {
    if (!EBOOK) return null;
    const key = ebookForVariant(heroVariantOf());
    return { key, href: ebookUrl(key), cover: EBOOK_COVER[key], ...EBOOK.books[key] };
  }, []);
}
/** Clic vers la landing e-book : événement personnalisé. Le « Lead » part de la landing e-book, formulaire validé. */
const onEbookClick = (placement: string, ebook: EbookKey) => track('ebook_option_click', { page: PAGE_KEY, placement, ebook });
/** Clic vers WhatsApp : événement personnalisé (ni « Lead » ni « Schedule », réservés aux deux actions de la page). */
const onWhatsappClick = (placement: string) => track('whatsapp_click', { page: PAGE_KEY, placement });
/** Lien discret sur fond nuit (hero) : zone de toucher de 44 px. */
const softLink =
  'inline-flex min-h-[44px] items-center gap-1.5 font-medium text-foreground underline decoration-ciel underline-offset-4 hover:text-ciel';

/** Titre de section — une seule échelle typographique sur toute la page. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="titre max-w-2xl text-[32px] sm:text-[44px]">
      {children}
    </h2>
  );
}

/** Le visuel du hero : l'écran de caisse de la pub, une seule ligne allumée (en rouille).
 *  Une carte coton posée sur le bleu nuit du hero : filets, ni ombre ni arrondi. */
function KpiPreview() {
  const k = KPI_PREVIEW;
  return (
    <figure className="mx-auto w-full max-w-md lg:max-w-none">
      <div className="sur-coton border border-marine bg-card p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <span className="legende flex items-center gap-2 text-[12px]">
            <span className="h-2 w-2 bg-rouille" aria-hidden />
            {k.title}
          </span>
          <span className="legende text-muted-foreground">{k.badge}</span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2">
          {k.cells.map(([label, value]) => (
            <div key={label} className="bg-secondary px-3 py-2.5 opacity-55">
              <dt className="legende text-[10px] text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-[15px] font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-2 flex items-center justify-between gap-3 bg-rouille px-3.5 py-3.5 text-coton">
          <span className="legende">{k.hot.label}</span>
          <span className="chiffre whitespace-nowrap text-[26px]">{k.hot.value}</span>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-[13px] leading-relaxed text-muted-foreground">{k.caption}</figcaption>
    </figure>
  );
}

export default function LandingRestauration() {
  const hero = useHeroVariant();
  const ebook = useEbook();
  const whatsapp = useMemo(() => whatsappUrl(WHATSAPP.message), []);
  const [booked, setBooked] = useState(false);
  const [showSticky, setShowSticky] = useState(false);
  const heroCta = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = DOC_TITLE;
  }, []);
  // Lien d'un mail de séquence (« #reserver ») : la page s'ouvre sur le calendrier.
  useOpenOnAnchor(BOOKING_ANCHOR);

  // Barre d'actions mobile + signal d'intérêt à mi-page (convention des LP du repo).
  // La barre apparaît dès que les boutons du hero sortent de l'écran, et s'efface tant que le
  // calendrier ou le formulaire est à l'écran (elle ne doit recouvrir ni l'un ni l'autre).
  useEffect(() => {
    const onScroll = () => {
      const vh = window.innerHeight;
      const h = document.documentElement.scrollHeight - vh;
      if (h > 0 && window.scrollY / h >= 0.5) trackViewContent({ page: PAGE_KEY });
      const heroGone = (heroCta.current?.getBoundingClientRect().bottom ?? 0) < 0;
      const inAction = [BOOKING_ANCHOR, DOCS_ANCHOR].some((id) => {
        const r = document.getElementById(id)?.getBoundingClientRect();
        return !!r && r.top < vh * 0.85 && r.bottom > vh * 0.2;
      });
      setShowSticky(heroGone && !inAction);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ───────────────────────────────────────────────────────── En-tête ──
          Collant. Sur ordinateur il porte les deux actions en permanence ;
          sur téléphone c'est la barre du bas qui prend le relais. */}
      <header className="sur-nuit sticky top-0 z-40 border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-5">
          <DaftimeLogo className="h-[18px] w-auto text-coton" />
          <span className="h-4 w-px bg-border" aria-hidden />
          <span className="legende text-ciel">{HEADER_LABEL}</span>
          <div className="ml-auto hidden sm:block">
            <CtaButtons placement="entete" header />
          </div>
        </div>
      </header>

      {/* ───────────────────────────────────────────────────────────── Hero ──
          Texte et les DEUX actions à gauche ; à droite (sous le texte sur
          mobile), l'écran de caisse de la pub : une seule ligne allumée. */}
      <section className="sur-nuit trame border-b">
      {/* Téléphone : marges et corps resserrés, pour que les deux boutons, la réassurance et le lien e-book
          tiennent sur le premier écran d'un navigateur intégré (environ 660 px de haut). */}
      <div className="mx-auto grid max-w-5xl items-center gap-10 px-5 pb-10 pt-7 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14 sm:pb-16 sm:pt-16">
        <div>
          <Etiquette>{hero.eyebrow}</Etiquette>
          <h1 className="titre mt-5 max-w-3xl text-[35px] sm:mt-6 sm:text-[60px]">
            {hero.title}
          </h1>
          <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-muted-foreground sm:mt-6 sm:text-lg">{hero.sub ?? HERO_SUBTITLE}</p>
          {/* Le visage : on prend rendez-vous avec une personne, pas avec un cabinet. */}
          <div className="mt-4 flex items-center gap-3 sm:mt-6">
            <img src={ADVISOR.photo} alt="" width={44} height={44} decoding="async"
              className="h-11 w-11 flex-shrink-0 rounded-full object-cover ring-1 ring-ciel" />
            <p className="text-[14px] leading-snug text-muted-foreground">
              {UI.advisorBefore}<span className="font-medium text-foreground">{ADVISOR.name}</span>{UI.advisorAfter(ADVISOR.role)}
            </p>
          </div>
          <div className="mt-5 sm:mt-7" ref={heroCta}>
            <CtaButtons placement="hero" />
            <p className="mt-3 flex items-start gap-2 text-[15px] leading-snug text-muted-foreground sm:mt-3.5 sm:leading-relaxed">
              <Check className="mt-1 h-4 w-4 flex-shrink-0 text-good" aria-hidden />
              <span>
                <strong className="font-semibold text-foreground">{HERO_REASSURANCE.strong}</strong>
                {HERO_REASSURANCE.rest}
              </span>
            </p>
            {/* Les portes de sortie, dès le premier écran : des liens, pas un troisième bouton. Avec un numéro
                WhatsApp, les deux partagent la ligne (libellés courts) pour ne pas pousser le premier écran. */}
            {EBOOK && ebook && (
              <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
                {EBOOK.heroBefore}
                {whatsapp ? (
                  <span className="flex items-center gap-x-6">
                    <a href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => onWhatsappClick('hero')} className={softLink}>
                      {WHATSAPP.heroLink}
                      <ArrowRight className="h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                    </a>
                    <a href={ebook.href} onClick={() => onEbookClick('hero', ebook.key)} className={softLink}>
                      {EBOOK.heroLinkShort}
                      <ArrowRight className="h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                    </a>
                  </span>
                ) : (
                  <a href={ebook.href} onClick={() => onEbookClick('hero', ebook.key)} className={softLink}>
                    {EBOOK.heroLink}
                    <ArrowRight className="h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                  </a>
                )}
              </p>
            )}
            {!EBOOK && whatsapp && (
              <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
                {WHATSAPP.footerBefore}
                <a href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => onWhatsappClick('hero')} className={softLink}>
                  {WHATSAPP.link}
                  <ArrowRight className="h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                </a>
              </p>
            )}
          </div>
        </div>
        {/* L'écran de caisse n'est le visuel que d'une pub : pour les autres, sur téléphone, il
            n'occupe pas un écran entier avant la preuve ; sur ordinateur il reste à droite. */}
        <div className={hero.kpiOnPhone ? undefined : 'hidden lg:block'}>
          <KpiPreview />
        </div>
      </div>
      </section>

      {/* ──────────────────────────────────────────── Preuve (position 2) ── */}
      <section className="sur-marine border-b">
        <div className="mx-auto max-w-5xl px-5 py-7">
          <ul className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
            {PROOF.map((p) => (
              <li key={p.label}>
                <p className="legende text-ciel">{p.label}</p>
                <p className="mt-2 text-[13px] leading-snug text-muted-foreground">{p.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ─────────────────────────────────────────────── Exemple de rapport ──
          Ce que le visiteur recevra, montré avant qu'on lui demande un rendez-vous : trois extraits du
          vrai rapport, rendu sur le dossier de démonstration (données fictives, dit sur la page).
          Téléphone : une rangée à faire glisser (défilement natif, la carte suivante dépasse). */}
      {EXAMPLE && (
        <section className="border-b">
          <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
            <Etiquette>{EXAMPLE.eyebrow}</Etiquette>
            <div className="mt-4">
              <SectionTitle>{EXAMPLE.title}</SectionTitle>
            </div>
            <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{EXAMPLE.intro}</p>
            <div className="-mx-5 mt-8 flex snap-x snap-mandatory items-start gap-4 overflow-x-auto px-5 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0">
              {EXAMPLE.items.map((item) => {
                const img = EXAMPLE_IMAGES[item.key];
                return (
                  <figure key={item.key} className="w-[82%] flex-shrink-0 snap-center sm:w-auto">
                    <img src={img.src} alt={item.alt} width={img.width} height={img.height} loading="lazy" decoding="async"
                      className="h-auto w-full" />
                    <figcaption className="mt-3">
                      <p className="legende text-foreground">{item.label}</p>
                      <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">{item.detail}</p>
                    </figcaption>
                  </figure>
                );
              })}
            </div>
            <p className="mt-5 text-[12px] leading-relaxed text-muted-foreground">{EXAMPLE.note}</p>
            <div className="mt-7">
              <CtaButtons placement="exemple" only="booking" />
            </div>
          </div>
        </section>
      )}

      {/* ───────────────────────────────────────── Deux façons de démarrer ──
          La promesse de fin de vidéo, tenue dès le deuxième écran : deux
          colonnes de texte (pas deux cartes), chacune avec SON action. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
        <SectionTitle>{OPTIONS.title}</SectionTitle>
        <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{OPTIONS.intro}</p>
        <div className="mt-9 grid gap-10 sm:grid-cols-2 sm:gap-12">
          {OPTIONS.items.map((o) => (
            <div key={o.label} className="border-t border-marine pt-5">
              <p className="legende text-muted-foreground">{o.step}</p>
              <h3 className="titre mt-2.5 text-[24px]">{o.label}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{o.body}</p>
              <div className="mt-6">
                <CtaButtons placement="options" only={o.cta} />
              </div>
            </div>
          ))}
        </div>
        {/* Ni l'une ni l'autre pour l'instant : l'e-book. Une ligne sous les deux options, pas une
            troisième colonne (il ne donne pas de diagnostic sous 48 heures). */}
        {EBOOK && ebook && (
          <div className="mt-10 flex flex-col gap-6 border-t border-marine pt-6 sm:flex-row sm:items-center sm:gap-8">
            <div className="flex min-w-0 flex-1 items-start gap-5">
              <img src={ebook.cover} alt="" width={72} height={128} loading="lazy" decoding="async"
                className="w-[72px] flex-shrink-0 border border-marine/40" />
              <div className="min-w-0">
                <p className="legende text-muted-foreground">{EBOOK.eyebrow}</p>
                <h3 className="titre mt-2.5 text-[24px]">{EBOOK.title}</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                  <span className="font-medium text-foreground">{ebook.name}.</span> {ebook.pitch}
                </p>
                <p className="legende mt-3 text-[11px] text-muted-foreground">{ebook.meta}</p>
              </div>
            </div>
            <LienCharte variante="contour" href={ebook.href} onClick={() => onEbookClick('options', ebook.key)}
              className="min-h-14 w-full flex-shrink-0 sm:min-h-12 sm:w-auto">
              {EBOOK.cta}
            </LienCharte>
          </div>
        )}
      </section>

      {/* ─────────────────────────────────────────────────────── Réservation ──
          scroll-mt-16 : l'en-tête collant ne doit pas recouvrir le titre à l'arrivée. */}
      <section id={BOOKING_ANCHOR} className="sur-beige scroll-mt-16 border-y">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <Etiquette>{OPTIONS.items[0].step}</Etiquette>
          <div className="mt-4">
            <SectionTitle>{BOOKING.title}</SectionTitle>
          </div>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{BOOKING.sub}</p>
          {booked && (
            <p role="status" className="mt-6 border-l-2 border-good bg-good/10 px-4 py-3 text-[15px] font-medium text-good">
              {BOOKING.confirmed}
            </p>
          )}
          <div className="mt-8">
            <CalEmbed cal={CAL} page={PAGE_KEY} onBooked={() => setBooked(true)} />
          </div>
          {/* Arrivé au calendrier sans créneau qui convient : un message plutôt qu'un départ. */}
          {whatsapp && (
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
              {WHATSAPP.calBefore}
              <a href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => onWhatsappClick('calendrier')}
                className="inline-flex min-h-[44px] items-center gap-1.5 font-medium text-foreground underline decoration-primary underline-offset-4 hover:text-primary">
                {WHATSAPP.link}
                <ArrowRight className="h-4 w-4 flex-shrink-0" aria-hidden />
              </a>
            </p>
          )}
        </div>
      </section>

      {/* ──────────────────────────────────────────── Envoi de documents ── */}
      <section id={DOCS_ANCHOR} className="scroll-mt-16">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <Etiquette>{OPTIONS.items[1].step}</Etiquette>
          <div className="mt-4">
            <SectionTitle>{DOCS.title}</SectionTitle>
          </div>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{DOCS.sub}</p>
          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_0.42fr] lg:gap-12">
            <DocsForm />
            <aside>
              <h3 className="legende text-muted-foreground">{DOCS.checklistTitle}</h3>
              <ul className="mt-4 space-y-3 border-t pt-5">
                {DOCS.checklist.map((x) => (
                  <li key={x} className="flex items-start gap-3 text-[15px] leading-relaxed">
                    <Check className="mt-1 h-4 w-4 flex-shrink-0 text-good" aria-hidden />
                    {x}
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────── Offre ──
          LE seul objet éditorial encadré de la page, en bleu nuit. Placée APRÈS le calendrier et le
          formulaire (6 déc. 2026) : sur téléphone le calendrier était à plus de quatre écrans du haut. */}
      <section className="sur-beige border-y">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
          <SectionTitle>{OFFER.title}</SectionTitle>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{OFFER.intro}</p>

          <div className="sur-nuit trame mt-9 border p-7 sm:p-10">
            <p className="titre text-[26px] sm:text-[34px]">{OFFER.headline}</p>
            <ul className="mt-7 space-y-3.5 border-t pt-7">
              {OFFER.included.map((x) => (
                <li key={x} className="flex items-start gap-3 text-[15px] leading-relaxed">
                  <Check className="mt-1 h-4 w-4 flex-shrink-0 text-ciel" aria-hidden />
                  {x}
                </li>
              ))}
            </ul>
            <p className="mt-7 text-[13px] leading-relaxed text-muted-foreground">{OFFER.footnote}</p>
            <div className="mt-8">
              <CtaButtons placement="offre" onDark />
              <p className="mt-3.5 text-[15px] leading-relaxed text-muted-foreground">{CTA_REASSURANCE}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────────── FAQ ──
          Après les deux actions : elle répond à ceux qui hésitent encore, sans
          retarder ceux qui sont décidés. <details> natif : zéro JS. */}
      <section className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
        <SectionTitle>{UI.faqTitle}</SectionTitle>
        <div className="mt-8 border-t">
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
        <div className="mt-10">
          <CtaButtons placement="apres_faq" />
          {whatsapp && (
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
              {WHATSAPP.footerBefore}
              <a
                href={whatsapp}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onWhatsappClick('apres_faq')}
                className="inline-flex min-h-[44px] items-center gap-1.5 font-medium text-foreground underline decoration-marine underline-offset-4"
              >
                {WHATSAPP.link}
                <ArrowRight className="h-4 w-4 flex-shrink-0" aria-hidden />
              </a>
            </p>
          )}
          {EBOOK && ebook && (
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
              {EBOOK.footerBefore}
              <a
                href={ebook.href}
                onClick={() => onEbookClick('apres_faq', ebook.key)}
                className="inline-flex min-h-[44px] items-center gap-1.5 font-medium text-foreground underline decoration-marine underline-offset-4"
              >
                {EBOOK.cta}
                <ArrowRight className="h-4 w-4 flex-shrink-0" aria-hidden />
              </a>
            </p>
          )}
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────────── Pied ──
          pb-28 sur mobile : la barre d'actions collante ne doit pas masquer les mentions. */}
      <footer className="sur-nuit text-muted-foreground">
        <div className="mx-auto max-w-5xl px-5 py-10 pb-28 sm:pb-10">
          <div className="flex flex-col gap-7 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-0.5 text-[13px] leading-relaxed">
              <DaftimeLogo className="mb-5 h-[22px] w-auto text-coton" />
              <p className="flex items-center gap-1.5 font-medium text-foreground">
                <Stamp className="h-3.5 w-3.5 text-ciel" aria-hidden />
                {LEGAL.name}
              </p>
              <p>{LEGAL.qualifier}</p>
              <p>{LEGAL.address}, {LEGAL.country}</p>
              <p>
                <a href={`mailto:${LEGAL.email}`} className="inline-flex min-h-[44px] items-center underline underline-offset-2 hover:text-foreground">
                  {LEGAL.email}
                </a>
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground/70">{UI.hosting} {HOST}</p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 sm:flex-col sm:items-start">
              <LienCharte variante="contour" petit href={LINKS.mainSite} target="_blank" rel="noopener noreferrer">
                {UI.discover}
              </LienCharte>
              <a href={LINKS.privacy} className="inline-flex min-h-[44px] items-center text-[13px] underline underline-offset-2 hover:text-foreground">
                {UI.privacy}
              </a>
            </div>
          </div>

          <p className="mt-8 border-t pt-5 text-[11px] leading-relaxed text-muted-foreground/70">
            {UI.rights(new Date().getFullYear(), LEGAL.name)}
          </p>
        </div>
      </footer>

      {/* ──────────────────────────────────── Barre d'actions collante (mobile) ──
          Les deux actions, côte à côte, atteignables en permanence sur le
          format où arrive l'essentiel du trafic Meta. */}
      {FLAGS.stickyMobileCta && (
        <div
          aria-hidden={!showSticky}
          className={`sur-nuit fixed inset-x-0 bottom-0 z-40 border-t p-3 transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
            showSticky ? 'translate-y-0' : 'invisible translate-y-full'
          }`}
        >
          <CtaButtons placement="sticky" compact />
        </div>
      )}
    </div>
  );
}
