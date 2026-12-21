// Formulaire de téléchargement en deux temps (le second ne demande que des clics) :
//   1. prénom, e-mail, pays du restaurant (une ligne si le lien de la pub le donne), WhatsApp ou téléphone
//      (obligatoire pour tout le monde, sans mention dessous) ; la couverture et un visage encadrent ce premier écran ;
//   2. rôle, établissements, CA mensuel (dans la devise du pays), souhait d'être rappelé.
// Un seul envoi, à la fin, vers l'edge function ebook-intake : elle note le lead et prévient l'équipe.
// Conversion Meta « Lead » au téléchargement réussi (c'est l'événement à optimiser pour cette campagne).
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Lock } from 'lucide-react';
import { track, trackLead } from '@/lib/tracking';
import { COUNTRIES, INTAKE_URL, LINKS, PDF, countryOf, utmOf, type Country, type EbookKey, type Market } from './config';
import { EBOOKS, FORM, PROOF, SUCCESS } from './content';
import { CalEmbed } from './CalEmbed';
import { BTN_CONTOUR, BTN_PRINCIPAL, BoutonLibelle } from './ui';
// Même règle que l'edge function : un numéro refusé ici le serait aussi par le serveur.
import { intlDigits } from '../../supabase/functions/_shared/ebookScore';

type Answers = {
  firstName: string; email: string; country: Country | '';
  company: string; role: string; sites: string; revenue: string; recontact: string; phone: string; website: string;
};
type Reply = { ok?: boolean; error?: string; download_url?: string };

async function send(ebook: EbookKey, a: Answers, market: Market | null): Promise<{ ok: boolean; data: Reply }> {
  const res = await fetch(INTAKE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ebook, first_name: a.firstName.trim(), email: a.email.trim(), country: a.country, company: a.company.trim(),
      role: a.role, sites: a.sites, revenue: a.revenue, recontact: a.recontact,
      phone: a.phone.trim(), market, utm: utmOf(), website: a.website,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Reply;
  return { ok: res.ok && !!data.ok, data };
}

function startDownload(href: string) {
  try {
    const a = document.createElement('a');
    a.href = href;
    a.download = href.split('/').pop() ?? 'ebook-daftime.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch { /* le bouton reste là */ }
}

const field =
  'mt-1.5 block h-12 w-full rounded-[4px] border border-[#14374B]/35 bg-[#F2ECE9] px-3.5 text-base text-[#030E15] placeholder:text-[#030E15]/45 ' +
  'focus:outline-none focus:ring-2 focus:ring-[#79A5BE] focus:border-[#14374B] disabled:opacity-60';
const label = 'block text-[13.5px] font-medium text-[#030E15]';

function Chips<T extends string>({ value, options, onChange, cols = 2, name }: {
  value: string; options: readonly { key: T; label: string }[]; onChange: (k: T) => void; cols?: 2 | 3 | 4 | 5; name: string;
}) {
  const grid = { 2: 'grid-cols-2', 3: 'grid-cols-1 min-[420px]:grid-cols-3', 4: 'grid-cols-2 sm:grid-cols-4', 5: 'grid-cols-3 sm:grid-cols-5' }[cols];
  return (
    <div role="radiogroup" aria-label={name} className={`mt-1.5 grid gap-2 ${grid}`}>
      {options.map((o) => {
        const on = value === o.key;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.key)}
            className={
              'min-h-[44px] touch-manipulation rounded-[4px] border px-2.5 py-2 text-[14px] leading-tight transition-colors ' +
              (on ? 'border-[#14374B] bg-[#14374B] font-medium text-[#F2ECE9]' : 'border-[#14374B]/35 bg-[#F2ECE9] text-[#030E15] hover:border-[#14374B]')
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function EbookFormSteps({ ebook, market, onDone, top }: { ebook: EbookKey; market: Market | null; onDone?: () => void; top: React.RefObject<HTMLDivElement> }) {
  const [a, setA] = useState<Answers>({
    firstName: '', email: '', country: market ?? '', company: '', role: '', sites: '', revenue: '', recontact: '', phone: '', website: '',
  });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<string>(PDF[ebook]);
  const [other, setOther] = useState<'idle' | 'sending' | 'done'>('idle');
  const [countryOpen, setCountryOpen] = useState(false); // pays donné par le lien : replié sur une ligne
  const set = (k: keyof Answers) => (v: string) => setA((cur) => ({ ...cur, [k]: v }));
  const country = a.country ? countryOf(a.country) : null;

  // Le WhatsApp commence par l'indicatif du pays choisi (modifiable).
  useEffect(() => {
    if (!country) return;
    setA((cur) => (cur.phone.trim() === '' || COUNTRIES.some((c) => cur.phone.trim() === c.dial) ? { ...cur, phone: country.dial === '+' ? '+' : `${country.dial} ` } : cur));
  }, [country]);

  const scrollTop = () => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    if (a.firstName.trim().length < 2) return setError(FORM.errors.firstName);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email.trim())) return setError(FORM.errors.email);
    if (!a.country) return setError(FORM.errors.country);
    if (!intlDigits(a.phone, a.country)) return setError(FORM.errors.phone);
    setError(null);
    setStep(2);
    track('ebook_step1', { ebook, country: a.country });
    window.setTimeout(scrollTop, 50);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (!a.role || !a.sites || !a.revenue || !a.recontact) return setError(FORM.errors.answers);
    if (!a.country || !intlDigits(a.phone, a.country)) { setStep(1); return setError(FORM.errors.phone); }
    setError(null);
    setSending(true);
    try {
      const { ok, data } = await send(ebook, a, market);
      if (!ok) { setError(data.error || FORM.errors.generic); setSending(false); return; }
      const href = data.download_url ? new URL(data.download_url).pathname : PDF[ebook];
      setPdf(href);
      trackLead(`ebook_${ebook}`);
      track('ebook_download', { ebook, country: a.country, recontact: a.recontact });
      setStep(3);
      onDone?.();
      startDownload(href);
      window.setTimeout(scrollTop, 50);
    } catch {
      setError(FORM.errors.generic);
    }
    setSending(false);
  };

  const sendOther = async () => {
    if (other !== 'idle') return;
    setOther('sending');
    const key = EBOOKS[ebook].other.key;
    try {
      const { ok } = await send(key, a, market);
      if (ok) { setOther('done'); track('ebook_download', { ebook: key, cross_sell: true }); startDownload(PDF[key]); }
      else setOther('idle');
    } catch {
      setOther('idle');
    }
  };

  const errorBox = error ? (
    <p role="alert" className="mt-4 border border-[#6E3329]/50 bg-[#C28467]/15 px-3.5 py-2.5 text-[14px] text-[#6E3329]">{error}</p>
  ) : null;

  // ───────────────────────────────────────────────────────────── Succès ──
  if (step === 3) {
    const otherEbook = EBOOKS[EBOOKS[ebook].other.key];
    return (
      <div role="status">
        <span className="flex h-9 w-12 items-center justify-center rounded-[8px] bg-[#79A5BE] text-[#030E15]">
          <Check className="h-5 w-5" strokeWidth={2} aria-hidden />
        </span>
        <h2 className="mt-4 font-display text-[34px] leading-[1.08] text-[#030E15]">{SUCCESS.title(a.firstName.trim().split(' ')[0])}</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-[#030E15]/70">{SUCCESS.ready}</p>
        <a
          href={pdf}
          download
          className={`mt-4 h-12 w-full text-[16px] sm:w-auto ${BTN_PRINCIPAL}`}
          onClick={() => track('ebook_pdf_click', { ebook })}
        >
          <BoutonLibelle fleche="telecharge">{SUCCESS.download}</BoutonLibelle>
        </a>
        <p className="mt-3 text-[13.5px] leading-relaxed text-[#030E15]/65">{SUCCESS.email}</p>

        {a.recontact !== 'non' && (
          <div className="mt-6 border-t border-[#14374B]/20 pt-5">
            <p className="text-[15px] leading-relaxed text-[#030E15]">{a.recontact === 'semaine' ? SUCCESS.callSoon : SUCCESS.callLater}</p>
            <p className="mt-4 font-display text-[24px] leading-tight text-[#030E15]">{SUCCESS.pickSlot}</p>
            <p className="mt-1 text-[14px] text-[#030E15]/65">{SUCCESS.pickSlotHint}</p>
            <div className="mt-4">
              <CalEmbed ebook={ebook} market={market} />
            </div>
          </div>
        )}

        <div className="mt-6 border border-[#14374B]/25 bg-[#F2ECE9] p-4">
          <p className="font-mono text-[10.5px] text-[#14374B]">{SUCCESS.otherTitle}</p>
          <p className="mt-2 text-[15px] font-medium text-[#030E15]">{otherEbook.title.join(' ')}</p>
          <p className="mt-1 text-[13.5px] text-[#030E15]/65">{EBOOKS[ebook].other.pitch}</p>
          {other === 'done' ? (
            <p className="mt-3 text-[14px] text-[#14374B]">
              {SUCCESS.otherDone}{' '}
              <a className="font-medium underline" href={PDF[EBOOKS[ebook].other.key]} download>{otherEbook.label}</a>
            </p>
          ) : (
            <button
              type="button"
              onClick={sendOther}
              disabled={other === 'sending'}
              className={`mt-3 h-11 text-[14.5px] ${BTN_CONTOUR}`}
            >
              <BoutonLibelle fleche={other === 'sending' ? 'attente' : 'telecharge'} discret petit>{SUCCESS.otherCta}</BoutonLibelle>
            </button>
          )}
        </div>
      </div>
    );
  }

  // ───────────────────────────────────────────────────────────── Étape 2 ──
  if (step === 2 && country) {
    const bands = FORM.revenueBands[country.currency];
    const revenueOptions = [...bands.map((l, i) => ({ key: `t${i + 1}`, label: l })), { key: 'nsp', label: FORM.revenueNsp }];
    return (
      <form onSubmit={submit} noValidate>
        <div className="flex items-center justify-between">
          <p className="font-mono text-[10.5px] text-[#14374B]">Étape 2 sur 2</p>
          <button type="button" onClick={() => { setStep(1); setError(null); }} className="inline-flex items-center gap-1 text-[13px] text-[#030E15]/65 hover:text-[#030E15]">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {FORM.back}
          </button>
        </div>
        <h2 className="mt-1.5 font-display text-[30px] leading-[1.08] text-[#030E15]">{FORM.step2Title}</h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[#030E15]/65">{FORM.step2Hint}</p>

        <div className="mt-5 space-y-4">
          <label className={label}>
            {FORM.company} <span className="font-normal text-[#030E15]/55">({FORM.companyOptional})</span>
            <input className={field} value={a.company} onChange={(e) => set('company')(e.target.value)} autoComplete="organization" maxLength={160} disabled={sending} />
          </label>
          <div>
            <span className={label}>{FORM.role}</span>
            <Chips name={FORM.role} value={a.role} options={FORM.roles} onChange={set('role')} cols={2} />
          </div>
          <div>
            <span className={label}>{FORM.sites}</span>
            <Chips name={FORM.sites} value={a.sites} options={FORM.sitesOptions} onChange={set('sites')} cols={4} />
          </div>
          <div>
            <span className={label}>{FORM.revenue}</span>
            <Chips name={FORM.revenue} value={a.revenue} options={revenueOptions} onChange={set('revenue')} cols={2} />
          </div>
          <div className="border border-[#14374B]/25 bg-[#79A5BE]/20 p-3.5">
            <span className="block text-[14.5px] font-medium text-[#030E15]">{FORM.recontactTitle}</span>
            <span className="mt-0.5 block text-[13px] text-[#030E15]/70">{FORM.recontactHint}</span>
            <Chips name={FORM.recontactTitle} value={a.recontact} options={FORM.recontact} onChange={set('recontact')} cols={3} />
          </div>
        </div>

        {errorBox}
        <button
          type="submit"
          disabled={sending}
          className={`mt-5 h-14 w-full text-[17px] ${BTN_PRINCIPAL}`}
        >
          <BoutonLibelle fleche={sending ? 'attente' : 'telecharge'}>{FORM.submit}</BoutonLibelle>
        </button>
        <p className="mt-3 text-[11.5px] leading-relaxed text-[#030E15]/55">
          {FORM.consent}{' '}
          <a href={LINKS.privacy} className="underline" target="_blank" rel="noopener noreferrer">confidentialité</a>.
        </p>
      </form>
    );
  }

  // ───────────────────────────────────────────────────────────── Étape 1 ──
  return (
    <form onSubmit={next} noValidate>
      {/* Le produit sous les yeux (téléphone : la grande couverture est plus bas dans la page). */}
      <div className="flex items-center gap-3.5">
        <img src={EBOOKS[ebook].cover} alt="" width={46} height={82} className="w-[46px] flex-shrink-0 border border-[#14374B]/40 lg:hidden" />
        <div>
          <p className="font-mono text-[10.5px] text-[#14374B]">E-book offert · Étape 1 sur 2</p>
          <h2 className="mt-1.5 font-display text-[27px] leading-[1.05] text-[#030E15] sm:text-[30px]">{FORM.step1Title}</h2>
        </div>
      </div>
      <p className="mt-1.5 hidden text-[14px] leading-relaxed text-[#030E15]/65 sm:block">{FORM.step1Hint}</p>
      <div className="mt-4 grid gap-3.5 sm:mt-5 sm:grid-cols-2 sm:gap-4">
        <label className={label}>
          {FORM.firstName}
          <input className={field} value={a.firstName} onChange={(e) => set('firstName')(e.target.value)} autoComplete="given-name" maxLength={80} required />
        </label>
        <label className={label}>
          {FORM.email}
          <input className={field} type="email" inputMode="email" value={a.email} onChange={(e) => set('email')(e.target.value)} autoComplete="email" maxLength={160} required />
        </label>
      </div>
      {countryOpen || !market || !country ? (
        <div className="mt-3.5 sm:mt-4">
          <span className={label}>{FORM.country}</span>
          <Chips name={FORM.country} value={a.country} options={COUNTRIES.map((c) => ({ key: c.key, label: c.label }))} onChange={set('country')} cols={5} />
        </div>
      ) : (
        // Le pays est connu par le lien de la pub : une ligne suffit, modifiable d'un geste.
        <p className="mt-3.5 text-[13.5px] text-[#030E15]/75 sm:mt-4">
          {FORM.countryKnown} <span className="font-medium text-[#030E15]">{country.label}</span>
          {' · '}
          <button type="button" onClick={() => setCountryOpen(true)} className="underline underline-offset-2 hover:text-[#030E15]">{FORM.countryChange}</button>
        </p>
      )}
      <label className={`${label} mt-3.5 sm:mt-4`}>
        {FORM.phone}
        <input className={field} type="tel" inputMode="tel" value={a.phone} onChange={(e) => set('phone')(e.target.value)} autoComplete="tel" maxLength={40} placeholder="Indicatif + numéro" required />
      </label>
      {/* Champ piège pour les robots : hors écran, hors tabulation, ignoré des lecteurs d'écran. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Site web<input tabIndex={-1} autoComplete="off" value={a.website} onChange={(e) => set('website')(e.target.value)} /></label>
      </div>
      {errorBox}
      <button
        type="submit"
        className={`mt-4 h-14 w-full text-[17px] sm:mt-5 ${BTN_PRINCIPAL}`}
      >
        <BoutonLibelle>{FORM.next}</BoutonLibelle>
      </button>
      <p className="mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-[#030E15]/65">
        <Lock className="h-3.5 w-3.5 flex-shrink-0" aria-hidden /> {FORM.trust}
      </p>

      {/* Un visage derrière l'e-book. */}
      <div className="mt-4 flex items-center gap-3.5 border-t border-[#14374B]/20 pt-4">
        <img src={PROOF.photo} alt="Fabio, Daftime Advisory" width={56} height={56} loading="lazy" className="h-14 w-14 flex-shrink-0 border border-[#14374B]/40 object-cover" style={{ filter: 'brightness(1.15) saturate(1.06)' }} />
        <div>
          <p className="text-[13.5px] leading-snug text-[#030E15]">« {PROOF.quote[ebook]} »</p>
          <p className="mt-1.5 font-mono text-[10px] text-[#14374B]">{PROOF.name}</p>
        </div>
      </div>
    </form>
  );
}

export function EbookForm(props: { ebook: EbookKey; market: Market | null; onDone?: () => void }) {
  const top = useRef<HTMLDivElement>(null); // haut du bloc : on y revient à chaque étape (mobile)
  return (
    <div ref={top} className="scroll-mt-24">
      <EbookFormSteps {...props} top={top} />
    </div>
  );
}
