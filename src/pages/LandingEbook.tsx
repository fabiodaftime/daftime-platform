// ═══════════════════════════════════════════════════════════════════════════
//  Landings DAFTIME ADVISORY « e-book » — campagne Meta restaurateurs (Émirats, Hong Kong, Portugal)
//
//    /ebook/10-chiffres     /ebook/tresorerie       `?m=ae|hk|pt` : accroche et devise du marché
//
//  Une seule action : télécharger l'e-book (formulaire en deux temps, puis rendez-vous proposé à ceux
//  qui veulent être rappelés). Univers graphique des e-books : bleu nuit, papier crème, Instrument Serif.
//  Textes dans src/landing-ebook/content.ts, valeurs dans config.ts.
//  Pas d'apparition au scroll : le trafic arrive surtout par la webview Instagram / Facebook.
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Download, MapPin } from 'lucide-react';
import daftimeLogoWhite from '@/assets/daftime-logo-white-en.png';
import { trackFaqOpen, trackViewContent } from '@/lib/tracking';
import { FX, HOST, LEGAL, LINKS, ebookFromPath, marketFromSearch, type EbookKey } from '@/landing-ebook/config';
import { ABOUT, EBOOKS, FAQ, MARKETS, currencyFor, money } from '@/landing-ebook/content';
import { EbookForm } from '@/landing-ebook/EbookForm';
import '@/landing-ebook/ebook.css';

const ANCHOR = 'recevoir';
const scrollToForm = () => document.getElementById(ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function CtaButton({ label, className = '' }: { label: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={scrollToForm}
      className={`inline-flex h-14 items-center justify-center gap-2 rounded-lg bg-[#C8664A] px-6 text-[17px] font-semibold text-white shadow-[0_8px_24px_-8px_rgba(200,102,74,0.7)] transition-colors hover:bg-[#b35a40] ${className}`}
    >
      <Download className="h-5 w-5" aria-hidden /> {label}
    </button>
  );
}

function Eyebrow({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <p className={`font-mono text-[11.5px] uppercase tracking-[0.16em] ${dark ? 'text-[#E2B08F]' : 'text-[#a3593f]'}`}>{children}</p>
  );
}

/** Carte « menu du lundi » : les 10 chiffres et leur repère, comme sur la pub. */
function MenuCard({ ebook }: { ebook: EbookKey }) {
  const c = EBOOKS[ebook];
  if (!c.menu) return null;
  return (
    <div className="relative mx-auto max-w-[520px] rounded-[4px] bg-[#fbf8f4] p-2 shadow-[0_30px_60px_-30px_rgba(3,14,21,0.45)]">
      <div className="rounded-[2px] border border-[#cfc6ba] px-6 py-8 sm:px-10">
        <p className="text-center font-mono text-[11px] uppercase tracking-[0.2em] text-[#8a3520]">Menu du lundi</p>
        <p className="mt-2 text-center font-display text-[34px] leading-none text-[#030E15] sm:text-[40px]">Les 10 chiffres</p>
        <p className="text-center font-display text-[30px] italic leading-tight text-[#3f7495] sm:text-[36px]">de la semaine</p>
        {c.menu.map((s) => (
          <div key={s.section} className="mt-6">
            <p className="text-center font-mono text-[11px] uppercase tracking-[0.22em] text-[#C8664A]">{s.section}</p>
            <ul className="mt-3 space-y-2.5">
              {s.lines.map((l) => (
                <li key={l.name} className="flex items-end">
                  <span className="font-display text-[22px] leading-none text-[#030E15]">{l.name}</span>
                  <span className="ebook-leader" aria-hidden />
                  <span className="whitespace-nowrap font-mono text-[13.5px] font-medium text-[#030E15]">{l.target}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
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
    return `${v.toLocaleString('fr-FR').replace(/ /g, ' ')} ${currency === 'EUR' ? '€' : currency}`;
  };
  return (
    <figure className="rounded-2xl bg-[#0b1d28] p-5 text-white shadow-[0_30px_60px_-30px_rgba(3,14,21,0.6)] sm:p-7">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#92aab8]">Solde en fin de semaine</span>
        <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#E2B08F]">Seuil {fmt(THRESHOLD_EUR)}</span>
      </figcaption>
      <div className="relative mt-5 flex h-48 items-end gap-1.5 sm:h-56 sm:gap-2">
        <div className="absolute inset-x-0 border-t border-dashed border-[#E2B08F]/60" style={{ bottom: `${(THRESHOLD_EUR / max) * 100}%` }} aria-hidden />
        {FORECAST_EUR.map((v, i) => {
          const low = i === 9;
          return (
            <div key={i} className="relative flex h-full flex-1 flex-col justify-end">
              {low && (
                <span className="absolute -top-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#C8664A] px-2 py-0.5 text-[11px] font-semibold">
                  S10 · {fmt(v)}
                </span>
              )}
              <div
                className={`w-full rounded-t-[3px] ${low ? 'bg-[#C8664A]' : v < THRESHOLD_EUR ? 'bg-[#E2B08F]' : 'bg-[#79A5BE]'}`}
                style={{ height: `${Math.max(2, (v / max) * 100)}%` }}
                title={`S${String(i + 1).padStart(2, '0')} : ${fmt(v)}`}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1.5 sm:gap-2">
        {FORECAST_EUR.map((_, i) => (
          <span key={i} className="flex-1 text-center font-mono text-[9.5px] text-[#92aab8] sm:text-[10.5px]">S{String(i + 1).padStart(2, '0')}</span>
        ))}
      </div>
    </figure>
  );
}

export default function LandingEbook() {
  const ebook = useMemo(() => ebookFromPath(), []);
  const market = useMemo(() => marketFromSearch(), []);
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
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#030E15]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <a href={LINKS.mainSite} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3">
            <img src={daftimeLogoWhite} alt="Daftime" className="h-7 w-auto" width={120} height={28} />
            <span className="hidden font-mono text-[10.5px] uppercase tracking-[0.18em] text-[#92aab8] sm:inline">E-book gratuit</span>
          </a>
          {!done && (
            <button type="button" onClick={scrollToForm} className="hidden h-10 items-center gap-2 rounded-lg bg-[#C8664A] px-4 text-[14.5px] font-semibold text-white hover:bg-[#b35a40] sm:inline-flex">
              <Download className="h-4 w-4" aria-hidden /> {c.cta}
            </button>
          )}
        </div>
      </header>

      {/* ──────────────────────────────────────────────────────────────── Hero ── */}
      <section className="ebook-hero relative overflow-hidden">
        <div className="ebook-grain absolute inset-0" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl gap-8 px-5 pb-14 pt-9 sm:pt-14 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:pb-20">
          <div className="lg:col-start-1 lg:row-start-1">
            <Eyebrow dark>{m.eyebrow}</Eyebrow>
            <h1 className="mt-4 font-display text-[40px] leading-[1.02] text-[#F6F1EE] sm:text-[58px] lg:text-[64px]">
              {c.title[0]} <em className="text-[#E2B08F]">{c.title[1]}</em>
            </h1>
            <p className="mt-5 max-w-xl text-[16.5px] leading-relaxed text-[#cfdde6]/85 sm:text-[18px]">{c.subtitle}</p>
          </div>

          <div id={ANCHOR} ref={formRef} className="scroll-mt-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
            <div className="rounded-2xl bg-[#F6F1EE] p-5 shadow-[0_40px_80px_-30px_rgba(0,0,0,0.7)] ring-1 ring-white/10 sm:p-7">
              <EbookForm ebook={ebook} market={market} onDone={() => setDone(true)} />
            </div>
          </div>

          <div className="lg:col-start-1 lg:row-start-2">
            <div className="flex items-start gap-6">
              <div className="relative hidden w-[150px] flex-shrink-0 sm:block lg:w-[170px]">
                <img src={c.cover} alt={`Couverture de l’e-book « ${c.title.join(' ')} »`} width={170} height={302} className="ebook-cover relative w-full" />
              </div>
              <div>
                <ul className="space-y-3">
                  {c.bullets.map((b) => (
                    <li key={b} className="flex gap-3 text-[15.5px] leading-snug text-[#F6F1EE]">
                      <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#E2B08F]" aria-hidden /> {b}
                    </li>
                  ))}
                </ul>
                <p className="mt-5 max-w-lg border-l-2 border-[#79A5BE] pl-3.5 text-[14px] leading-relaxed text-[#cfdde6]/80">{m.local[ebook]}</p>
                <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.16em] text-[#92aab8]">{c.meta} · Édition décembre 2026</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────── Citation ── */}
      <section className="border-b border-[#e0d8cd]">
        <div className="mx-auto max-w-4xl px-5 py-14 text-center sm:py-20">
          <p className="font-display text-[30px] italic leading-[1.15] text-[#030E15] sm:text-[42px]">{c.quote.text}</p>
          <p className="mx-auto mt-5 max-w-2xl text-[16px] leading-relaxed text-[#3d4a52]">{c.quote.after}</p>
        </div>
      </section>

      {/* ──────────────────────────────────────────────────── Ce qu'il y a dedans ── */}
      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div>
            <Eyebrow>{c.inside.eyebrow}</Eyebrow>
            <h2 className="mt-3 font-display text-[38px] leading-[1.05] sm:text-[48px]">{c.inside.title}</h2>
            <p className="mt-4 max-w-lg text-[16px] leading-relaxed text-[#3d4a52]">{c.inside.intro}</p>
            {c.traps && (
              <ol className="mt-7 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                {c.traps.map((t, i) => (
                  <li key={t} className="flex items-baseline gap-3 border-b border-[#e0d8cd] pb-2.5 text-[15px] text-[#1b2a33]">
                    <span className="font-mono text-[11.5px] text-[#C8664A]">{String(i + 1).padStart(2, '0')}</span> {t}
                  </li>
                ))}
              </ol>
            )}
            {c.menu && (
              <p className="mt-6 max-w-lg text-[15px] leading-relaxed text-[#3d4a52]">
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
                <p className="mb-4 text-[15px] leading-relaxed text-[#3d4a52]">{money(c.forecast.intro, currency)}</p>
                <Forecast currency={currency} />
                <p className="mt-4 text-[14.5px] leading-relaxed text-[#3d4a52]">
                  <strong className="text-[#030E15]">Point bas : {money(c.forecast.low, currency)} en semaine 10.</strong> {money(c.forecast.note, currency)}
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────────────────────── Chiffres ── */}
      <section className="bg-[#0b1d28] text-white">
        <div className="mx-auto grid max-w-6xl divide-y divide-white/10 px-5 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {c.stats.map((s) => (
            <div key={s.label} className="py-8 sm:px-8 sm:py-12 first:sm:pl-0">
              <p className="font-display text-[46px] leading-none text-[#E2B08F]">{money(s.value, currency)}</p>
              <p className="mt-3 max-w-xs text-[14.5px] leading-relaxed text-[#cfdde6]/85">{s.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─────────────────────────────────────────────────────────────── Aperçu ── */}
      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <Eyebrow>Un aperçu</Eyebrow>
        <h2 className="mt-3 font-display text-[38px] leading-[1.05] sm:text-[48px]">Feuillette quelques pages</h2>
        <div className="-mx-5 mt-8 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0">
          {c.previews.map((p) => (
            <figure key={p.src} className="w-[72%] flex-shrink-0 snap-start sm:w-auto">
              <img src={p.src} alt={p.caption} loading="lazy" width={720} height={1278} className="w-full rounded-[4px] border border-[#e0d8cd] shadow-[0_20px_40px_-24px_rgba(3,14,21,0.45)]" />
              <figcaption className="mt-3 text-[14px] leading-snug text-[#3d4a52]">{p.caption}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────── Qui sommes-nous ── */}
      <section className="border-y border-[#e0d8cd] bg-[#f6f1ee]">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-14 sm:py-16 lg:grid-cols-[1fr_1.2fr] lg:items-center">
          <div>
            <Eyebrow>{ABOUT.eyebrow}</Eyebrow>
            <h2 className="mt-3 font-display text-[34px] leading-[1.08] sm:text-[42px]">{ABOUT.title}</h2>
          </div>
          <div>
            <p className="text-[16px] leading-relaxed text-[#3d4a52]">{ABOUT.text}</p>
            <ul className="mt-5 flex flex-wrap gap-2">
              {ABOUT.offices.map((o) => (
                <li key={o} className="inline-flex items-center gap-1.5 rounded-full border border-[#d9d2c8] bg-white px-3 py-1.5 text-[13.5px] text-[#1b2a33]">
                  <MapPin className="h-3.5 w-3.5 text-[#C8664A]" aria-hidden /> {o}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ───────────────────────────────────────────────────────────── Dernier appel ── */}
      {!done && (
        <section className="ebook-hero relative overflow-hidden">
          <div className="ebook-grain absolute inset-0" aria-hidden />
          <div className="relative mx-auto flex max-w-4xl flex-col items-center px-5 py-16 text-center sm:py-20">
            <img src={c.cover} alt="" width={140} height={249} className="ebook-cover relative w-[120px] sm:w-[140px]" loading="lazy" />
            <h2 className="mt-8 font-display text-[36px] leading-[1.05] text-[#F6F1EE] sm:text-[48px]">
              {c.title[0]} <em className="text-[#E2B08F]">{c.title[1]}</em>
            </h2>
            <p className="mt-4 text-[15px] text-[#cfdde6]/80">{c.meta} · Gratuit</p>
            <CtaButton label={c.cta} className="mt-8 w-full sm:w-auto" />
          </div>
        </section>
      )}

      {/* ──────────────────────────────────────────────────────────────────── FAQ ── */}
      <section className="mx-auto max-w-3xl px-5 py-16">
        <h2 className="font-display text-[34px] leading-tight sm:text-[40px]">Questions fréquentes</h2>
        <div className="mt-6 divide-y divide-[#e0d8cd] border-y border-[#e0d8cd]">
          {FAQ.map((f) => (
            <details key={f.q} className="group py-4" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) trackFaqOpen(f.q, `ebook-${ebook}`); }}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-medium text-[#030E15]">
                {f.q}
                <ArrowRight className="h-4 w-4 flex-shrink-0 text-[#C8664A] transition-transform group-open:rotate-90" aria-hidden />
              </summary>
              <p className="mt-3 text-[15px] leading-relaxed text-[#3d4a52]">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ──────────────────────────────────────────────────────────────── Pied ── */}
      <footer className="bg-[#030E15] pb-28 text-[#92aab8] sm:pb-10">
        <div className="mx-auto max-w-6xl px-5 py-10 text-[12.5px] leading-relaxed">
          <img src={daftimeLogoWhite} alt="Daftime" className="h-6 w-auto opacity-90" width={100} height={24} loading="lazy" />
          <p className="mt-4">
            Éditeur : {LEGAL.name}, {LEGAL.qualifier}, {LEGAL.address}, {LEGAL.country}. Contact : clement@daftime.ae.
            Hébergement : {HOST}.
          </p>
          <p className="mt-2">
            Les repères de l’e-book sont des ordres de grandeur indicatifs ; ils ne constituent pas un conseil personnalisé.{' '}
            <a href={LINKS.privacy} className="underline hover:text-white">Politique de confidentialité</a>
          </p>
        </div>
      </footer>

      {/* ─────────────────────────────────────────────────── Barre collante mobile ── */}
      {!done && !formVisible && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#030E15]/95 p-3 backdrop-blur sm:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <CtaButton label={c.cta} className="w-full" />
        </div>
      )}
    </div>
  );
}
