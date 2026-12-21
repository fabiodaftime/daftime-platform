// ═══════════════════════════════════════════════════════════════════════════
//  Landings DAFTIME ADVISORY « e-book » — campagne Meta restaurateurs (Émirats, Hong Kong, Portugal)
//
//    /ebook/10-chiffres     /ebook/tresorerie       `?m=ae|hk|pt` : accroche et devise du marché
//
//  Une seule action : télécharger l'e-book. Le formulaire le remet dès le premier temps (prénom, e-mail, pays,
//  WhatsApp) ; les questions et le rendez-vous viennent après, facultatifs.
//  `?a=` reprend en titre l'accroche de la pub d'où vient le visiteur (voir HOOKS dans content.ts).
//  Sur téléphone, le premier écran montre la promesse, la couverture et le formulaire : en-tête et titre resserrés.
//  Habillage : charte graphique Daftime V1.0 (logo officiel, palette de 8 couleurs, étiquettes de section,
//  bouton bleu marine à pastille, filets de 1 px, ni ombre ni carte arrondie). Voir ebook.css et ui.tsx.
//  Textes dans src/landing-ebook/content.ts, valeurs dans config.ts.
//  Pas d'apparition au scroll : le trafic arrive surtout par la webview Instagram / Facebook.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, MapPin } from 'lucide-react';
import logoNegative from '@/assets/brand/daftime-logo-negative.svg';
import { trackFaqOpen, trackViewContent } from '@/lib/tracking';
import { FX, HOST, LEGAL, LINKS, ebookFromPath, hookFromSearch, marketFromSearch, type EbookKey } from '@/landing-ebook/config';
import { ABOUT, EBOOKS, FAQ, HOOK_INTRO, MARKETS, currencyFor, hookOf, money } from '@/landing-ebook/content';
import { EbookForm } from '@/landing-ebook/EbookForm';
import { BTN_PRINCIPAL, BoutonLibelle, Etiquette } from '@/landing-ebook/ui';
import '@/landing-ebook/ebook.css';

const ANCHOR = 'recevoir';
const scrollToForm = () => document.getElementById(ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** L'action principale de la page (une seule par écran) : aller au formulaire de téléchargement. */
function CtaButton({ label, className = '', petit = false }: { label: string; className?: string; petit?: boolean }) {
  return (
    <button type="button" onClick={scrollToForm} className={`${BTN_PRINCIPAL} ${petit ? 'h-10 text-[14.5px]' : 'h-14 text-[17px]'} ${className}`}>
      <BoutonLibelle fleche="telecharge" petit={petit}>{label}</BoutonLibelle>
    </button>
  );
}

/** Carte « menu du lundi » : les 10 chiffres et leur repère, comme sur la pub. */
function MenuCard({ ebook }: { ebook: EbookKey }) {
  const c = EBOOKS[ebook];
  if (!c.menu) return null;
  return (
    <div className="mx-auto max-w-[520px] border border-[#14374B]/30 bg-[#F2ECE9] px-6 py-8 sm:px-10">
      <p className="text-center font-mono text-[11px] text-[#14374B]">Menu du lundi</p>
      <p className="mt-3 text-center font-display text-[34px] leading-[1.05] text-[#030E15] sm:text-[40px]">
        Les 10 chiffres <span className="text-[#14374B]/70">de la semaine</span>
      </p>
      {c.menu.map((s) => (
        <div key={s.section} className="mt-6 border-t border-[#14374B]/20 pt-4">
          <p className="text-center font-mono text-[11px] text-[#6E3329]">{s.section}</p>
          <ul className="mt-3 space-y-2.5">
            {s.lines.map((l) => (
              <li key={l.name} className="flex items-end">
                <span className="font-display text-[22px] leading-none text-[#030E15]">{l.name}</span>
                <span className="ebook-leader" aria-hidden />
                <span className="whitespace-nowrap font-mono text-[12.5px] text-[#030E15]">{l.target}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Prévision à 13 semaines du restaurant exemple (soldes de fin de semaine), dans la devise du marché. */
const FORECAST_EUR = [38400, 35100, 27800, 30200, 22600, 19800, 14100, 9500, 4300, 200, 6900, 12400, 17800];
const THRESHOLD_EUR = 15000;
function Forecast({ currency }: { currency: 'EUR' | 'AED' | 'HKD' }) {
  const fx = FX[currency];
  const max = FORECAST_EUR[0] * 1.08;
  const fmt = (eur: number) => {
    const v = Math.round((eur * fx) / 100) * 100;
    return `${v.toLocaleString('fr-FR').replace(/ /g, ' ')} ${currency === 'EUR' ? '€' : currency}`;
  };
  return (
    <figure className="border border-[#14374B] bg-[#030E15] p-5 text-[#F2ECE9] sm:p-7">
      <figcaption className="flex items-baseline justify-between gap-3 border-b border-[#14374B] pb-3">
        <span className="font-mono text-[11px] text-[#79A5BE]">Solde en fin de semaine</span>
        <span className="font-mono text-[11px] text-[#C28467]">Seuil {fmt(THRESHOLD_EUR)}</span>
      </figcaption>
      <div className="relative mt-8 flex h-48 items-end gap-1.5 sm:h-56 sm:gap-2">
        <div className="absolute inset-x-0 border-t border-dashed border-[#C28467]/70" style={{ bottom: `${(THRESHOLD_EUR / max) * 100}%` }} aria-hidden />
        {FORECAST_EUR.map((v, i) => {
          const low = i === 9;
          return (
            <div key={i} className="relative flex h-full flex-1 flex-col justify-end">
              {low && (
                <span className="absolute left-1/2 top-[42%] -translate-x-1/2 whitespace-nowrap bg-[#C28467] px-2 py-1 font-mono text-[10.5px] leading-none text-[#030E15]">
                  S10 · {fmt(v)}
                </span>
              )}
              <div
                className={`w-full ${low ? 'bg-[#C28467]' : v < THRESHOLD_EUR ? 'bg-[#CCB6AB]' : 'bg-[#79A5BE]'}`}
                style={{ height: `${Math.max(2, (v / max) * 100)}%` }}
                title={`S${String(i + 1).padStart(2, '0')} : ${fmt(v)}`}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1.5 border-t border-[#14374B] pt-2 sm:gap-2">
        {FORECAST_EUR.map((_, i) => (
          <span key={i} className="flex-1 text-center font-mono text-[9px] text-[#79A5BE] sm:text-[10px]">S{String(i + 1).padStart(2, '0')}</span>
        ))}
      </div>
    </figure>
  );
}

export default function LandingEbook() {
  const ebook = useMemo(() => ebookFromPath(), []);
  const market = useMemo(() => marketFromSearch(), []);
  const hook = useMemo(() => hookOf(hookFromSearch(ebook), market), [ebook, market]);
  const c = EBOOKS[ebook];
  const m = MARKETS[market ?? 'default'];
  const currency = currencyFor(market);
  const [done, setDone] = useState(false);
  const [formVisible, setFormVisible] = useState(true);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => { document.title = c.docTitle; }, [c.docTitle]);

  // Barre collante mobile : visible quand le formulaire n'est plus à l'écran.
  useEffect(() => {
    const el = formRef.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const o = new IntersectionObserver((entries) => setFormVisible(entries.some((e) => e.isIntersecting)), { rootMargin: '0px 0px -10% 0px' });
    o.observe(el);
    return () => o.disconnect();
  }, []);

  // ViewContent Meta à mi-page (une fois).
  useEffect(() => {
    const onScroll = () => {
      const h = document.documentElement;
      if (h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight) > 0.5) {
        trackViewContent({ page: `ebook-${ebook}` });
        window.removeEventListener('scroll', onScroll);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [ebook]);

  return (
    <div className="ebook-page min-h-screen bg-[#F2ECE9] text-[#030E15]">
      {/* ─────────────────────────────────────────────────────────── En-tête ── */}
      <header className="sticky top-0 z-30 border-b border-[#14374B] bg-[#030E15]">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-5 sm:h-16">
          <a href={LINKS.mainSite} target="_blank" rel="noopener noreferrer" className="flex items-center gap-5">
            {/* Logo officiel, déclinaison négative (coton sur bleu nuit) ; 120 px de large au minimum. */}
            <img src={logoNegative} alt="Daftime" className="h-[22px] w-auto sm:h-[26px]" width={147} height={26} />
            <span className="hidden border-l border-[#14374B] pl-5 font-mono text-[10.5px] text-[#79A5BE] sm:inline">E-book gratuit</span>
          </a>
          {!done && <CtaButton label={c.cta} petit className="hidden sm:inline-flex" />}
        </div>
      </header>

      {/* ──────────────────────────────────────────────────────────────── Hero ── */}
      <section className="relative overflow-hidden border-b border-[#14374B] bg-[#030E15]">
        <div className="ebook-trame absolute inset-0" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl gap-6 px-5 pb-14 pt-6 sm:gap-8 sm:pt-14 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:pb-20">
          <div className="lg:col-start-1 lg:row-start-1">
            <Etiquette>{m.eyebrow}</Etiquette>
            {hook ? (
              <>
                {/* L'accroche de la pub, mot pour mot : le visiteur retrouve ce sur quoi il vient de cliquer. */}
                <h1 className="mt-4 font-display text-[40px] leading-[1.04] text-[#F2ECE9] sm:mt-5 sm:text-[58px] lg:text-[64px]">
                  {hook.title[0]} <span className="text-[#79A5BE]">{hook.title[1]}</span>
                </h1>
                {hook.signature && <p className="mt-3 font-mono text-[11px] text-[#79A5BE]">{hook.signature}</p>}
                <p className="mt-4 max-w-xl text-[15.5px] leading-[1.45] text-[#F2ECE9]/80 sm:mt-5 sm:text-[18px]">{HOOK_INTRO[ebook]}</p>
              </>
            ) : (
              <>
                <h1 className="mt-4 font-display text-[34px] leading-[1.06] text-[#F2ECE9] sm:mt-5 sm:text-[58px] lg:text-[64px]">
                  {c.title[0]} <span className="text-[#79A5BE]">{c.title[1]}</span>
                </h1>
                <p className="mt-4 max-w-xl text-[15.5px] leading-[1.45] text-[#F2ECE9]/80 sm:mt-5 sm:text-[18px]">{c.subtitle}</p>
              </>
            )}
          </div>

          <div id={ANCHOR} ref={formRef} className="scroll-mt-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
            <div className="border border-[#14374B] bg-[#EAE0DA] p-4 sm:p-7">
              <EbookForm ebook={ebook} market={market} onDone={() => setDone(true)} />
            </div>
          </div>

          <div className="lg:col-start-1 lg:row-start-2">
            <div className="flex items-start gap-6 border-t border-[#14374B] pt-6">
              <div className="hidden w-[150px] flex-shrink-0 sm:block lg:w-[170px]">
                <img src={c.cover} alt={`Couverture de l’e-book « ${c.title.join(' ')} »`} width={170} height={302} className="w-full border border-[#14374B]" />
              </div>
              <div>
                <ul className="space-y-3">
                  {c.bullets.map((b) => (
                    <li key={b} className="flex gap-3 text-[15.5px] leading-snug text-[#F2ECE9]">
                      <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#79A5BE]" strokeWidth={1.75} aria-hidden /> {b}
                    </li>
                  ))}
                </ul>
                <p className="mt-5 max-w-lg border-l border-[#79A5BE] pl-3.5 text-[14px] leading-[1.5] text-[#F2ECE9]/75">{m.local[ebook]}</p>
                <p className="mt-5 font-mono text-[10.5px] text-[#79A5BE]">{c.meta} · Édition décembre 2026</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── Citation ── */}
      <section className="relative border-b border-[#14374B]/20">
        <div className="ebook-trame-claire absolute inset-0" aria-hidden />
        <div className="relative mx-auto max-w-4xl px-5 py-14 text-center sm:py-20">
          <p className="font-display text-[30px] leading-[1.12] text-[#030E15] sm:text-[42px]">{c.quote.text}</p>
          <p className="mx-auto mt-5 max-w-2xl text-[16px] leading-[1.5] text-[#030E15]/70">{c.quote.after}</p>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────── Ce qu'il y a dedans ── */}
      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div>
            <Etiquette clair>{c.inside.eyebrow}</Etiquette>
            <h2 className="mt-4 font-display text-[38px] leading-[1.08] sm:text-[48px]">{c.inside.title}</h2>
            <p className="mt-4 max-w-lg text-[16px] leading-[1.5] text-[#030E15]/70">{c.inside.intro}</p>
            {c.traps && (
              <ol className="mt-7 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                {c.traps.map((t, i) => (
                  <li key={t} className="flex items-baseline gap-3 border-b border-[#14374B]/20 pb-2.5 text-[15px] text-[#030E15]">
                    <span className="font-mono text-[11px] text-[#14374B]">{String(i + 1).padStart(2, '0')}</span> {t}
                  </li>
                ))}
              </ol>
            )}
            {c.menu && (
              <p className="mt-6 max-w-lg text-[15px] leading-[1.5] text-[#030E15]/70">
                Pour chaque chiffre : la formule, le repère sain, un cas chiffré et ce que tu fais lundi s’il est hors cible.
                Puis le rituel du lundi en 30 minutes et les trois zones de décision : solide, vigilance, décision.
              </p>
            )}
            <CtaButton label={c.cta} className="mt-8 w-full sm:w-auto" />
          </div>
          <div>
            {c.menu && <MenuCard ebook={ebook} />}
            {c.forecast && (
              <div>
                <p className="mb-4 text-[15px] leading-[1.5] text-[#030E15]/70">{money(c.forecast.intro, currency)}</p>
                <Forecast currency={currency} />
                <p className="mt-4 text-[14.5px] leading-[1.5] text-[#030E15]/70">
                  <span className="font-medium text-[#030E15]">Point bas : {money(c.forecast.low, currency)} en semaine 10.</span> {money(c.forecast.note, currency)}
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────────────────────── Chiffres ── */}
      <section className="border-y border-[#14374B] bg-[#030E15] text-[#F2ECE9]">
        <div className="mx-auto grid max-w-6xl divide-y divide-[#14374B] px-5 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {c.stats.map((s) => (
            <div key={s.label} className="py-8 sm:px-8 sm:py-12 first:sm:pl-0">
              <p className="font-display text-[46px] leading-none text-[#79A5BE]">{money(s.value, currency)}</p>
              <p className="mt-3 max-w-xs text-[14.5px] leading-[1.5] text-[#F2ECE9]/80">{s.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────────── Aperçu ── */}
      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <Etiquette clair>Un aperçu</Etiquette>
        <h2 className="mt-4 font-display text-[38px] leading-[1.08] sm:text-[48px]">Feuillette quelques pages</h2>
        <div className="-mx-5 mt-8 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0">
          {c.previews.map((p) => (
            <figure key={p.src} className="w-[72%] flex-shrink-0 snap-start sm:w-auto">
              <img src={p.src} alt={p.caption} loading="lazy" width={720} height={1278} className="w-full border border-[#14374B]/30" />
              <figcaption className="mt-3 text-[14px] leading-snug text-[#030E15]/70">{p.caption}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────── Qui sommes-nous ── */}
      <section className="border-y border-[#14374B]/20 bg-[#EAE0DA]">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-14 sm:py-16 lg:grid-cols-[1fr_1.2fr] lg:items-center">
          <div>
            <Etiquette clair>{ABOUT.eyebrow}</Etiquette>
            <h2 className="mt-4 font-display text-[34px] leading-[1.1] sm:text-[42px]">{ABOUT.title}</h2>
          </div>
          <div>
            <p className="text-[16px] leading-[1.5] text-[#030E15]/75">{ABOUT.text}</p>
            <ul className="mt-5 flex flex-wrap gap-2">
              {ABOUT.offices.map((o) => (
                <li key={o} className="inline-flex items-center gap-1.5 border border-[#14374B]/30 px-3 py-1.5 text-[13.5px] text-[#030E15]">
                  <MapPin className="h-3.5 w-3.5 text-[#14374B]" strokeWidth={1.75} aria-hidden /> {o}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────────────────────── Dernier appel ── */}
      {!done && (
        <section className="bg-[#79A5BE]">
          {/* Grand aplat bleu ciel : le bouton reste bleu marine, la pastille se lit à l'intérieur du bouton. */}
          <div className="mx-auto flex max-w-4xl flex-col items-center px-5 py-16 text-center sm:py-20">
            <img src={c.cover} alt="" width={140} height={249} className="w-[120px] border border-[#030E15]/30 sm:w-[140px]" loading="lazy" />
            <h2 className="mt-8 font-display text-[36px] leading-[1.08] text-[#030E15] sm:text-[48px]">
              {c.title[0]} {c.title[1]}
            </h2>
            <p className="mt-4 font-mono text-[11px] text-[#030E15]">{c.meta} · Gratuit</p>
            <CtaButton label={c.cta} className="mt-8 w-full sm:w-auto" />
          </div>
        </section>
      )}

      {/* ──────────────────────────────────────────────────────────────────── FAQ ── */}
      <section className="mx-auto max-w-3xl px-5 py-16">
        <h2 className="font-display text-[34px] leading-[1.1] sm:text-[40px]">Questions fréquentes</h2>
        <div className="mt-6 divide-y divide-[#14374B]/20 border-y border-[#14374B]/20">
          {FAQ.map((f) => (
            <details key={f.q} className="group py-4" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) trackFaqOpen(f.q, `ebook-${ebook}`); }}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-medium text-[#030E15]">
                {f.q}
                <ArrowRight className="h-4 w-4 flex-shrink-0 text-[#14374B] transition-transform group-open:rotate-90" aria-hidden />
              </summary>
              <p className="mt-3 text-[15px] leading-[1.5] text-[#030E15]/70">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────────── Pied ── */}
      <footer className="border-t border-[#14374B] bg-[#030E15] pb-28 text-[#F2ECE9]/60 sm:pb-10">
        <div className="mx-auto max-w-6xl px-5 py-10 text-[12.5px] leading-[1.5]">
          <img src={logoNegative} alt="Daftime" className="h-[22px] w-auto" width={125} height={22} loading="lazy" />
          <p className="mt-6">
            Éditeur : {LEGAL.name}, {LEGAL.qualifier}, {LEGAL.address}, {LEGAL.country}. Contact : clement@daftime.ae.
            Hébergement : {HOST}.
          </p>
          <p className="mt-2">
            Les repères de l’e-book sont des ordres de grandeur indicatifs ; ils ne constituent pas un conseil personnalisé.{' '}
            <a href={LINKS.privacy} className="underline hover:text-[#F2ECE9]">Politique de confidentialité</a>
          </p>
        </div>
      </footer>

      {/* ─────────────────────────────────────────────────── Barre collante mobile ── */}
      {!done && !formVisible && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#14374B] bg-[#030E15] p-3 sm:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <CtaButton label={c.cta} className="w-full" />
        </div>
      )}
    </div>
  );
}
