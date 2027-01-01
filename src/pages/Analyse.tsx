// Page publique /analyse/<jeton> (tunnel « Prospection ») : l'analyse d'un restaurant, préparée sans qu'il l'ait
// demandée, que son patron ouvre depuis un e-mail ou le QR code de la version papier. Il remplace quatre de nos
// hypothèses par ses chiffres (couverts, ticket moyen, loyer, salaires) et les quatre pages se recalculent ; trois
// boutons : prendre rendez-vous, déposer son rapport de caisse, demander à être rappelé.
// Tout passe par l'edge function prospect-analysis : la page ne parle jamais à la base. Page privée : ni indexée,
// ni suivie par le pixel ou Clarity (voir index.html). Rédaction : vouvoiement (prospection à froid), pas de tiret long.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { BoutonCharte, LienCharte } from '@/components/brand/charte';
import { usePageTitle } from '@/components/layout/RouteTitle';
import { BOOKINGS } from '@/lib/config';
import { AnalyseDocument, analyseDates, lastMonthLabel } from '@/analyse/AnalyseDocument';
import { DEPOSIT_EXTENSIONS, DEPOSIT_MAX_BYTES, DEPOSIT_MAX_FILES, analyseApi, putFile } from '@/analyse/api';
import { downloadAnalysisPdf } from '@/analyse/pdf';
import {
  ADJUSTABLE_KEYS, MORE_ADJUSTABLE_KEYS, analysisOf, cleanAdjusted, money,
  type ProspectAdjusted, type PublicProspect,
} from '../../supabase/functions/_shared/prospects';
import { breakEvenPhrase, otherFixedOf } from '../../supabase/functions/_shared/prospectAnalysis';

type Key = keyof ProspectAdjusted;
type Draft = Record<Key, string>;
const EMPTY: Draft = { covers: '', ticket: '', rent: '', staff: '', seats: '', otherFixed: '', ownerPay: '' };

const parse = (s: string): number | null => {
  const t = s.replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const toDraft = (a: ProspectAdjusted | null): Draft => {
  const out = { ...EMPTY };
  for (const k of ADJUSTABLE_KEYS) if (a?.[k] != null) out[k] = String(a[k]);
  return out;
};
/** Chiffres où zéro est une vraie réponse (pas de loyer, pas de rémunération comptée) ; les autres doivent être positifs. */
const ZERO_OK: Key[] = ['rent', 'staff', 'otherFixed', 'ownerPay'];
const WHOLE: Key[] = ['covers', 'seats'];
const unit = (currency: string) => (currency === 'EUR' ? '€' : currency);

/** Lien de rendez-vous : l'origine « prospection » suit la réservation jusqu'au suivi commercial, sans jeton ni nom. */
function bookingUrl(p: PublicProspect): string {
  const u = new URL((p.language === 'en' ? BOOKINGS.en : BOOKINGS.default).fullUrl);
  const origin = `prospection-${p.market}`;
  u.searchParams.set('metadata[origin]', origin);
  for (const [k, v] of Object.entries({ utm_source: 'prospection', utm_medium: 'analyse', utm_campaign: origin })) {
    u.searchParams.set(k, v);
    u.searchParams.set(`metadata[${k}]`, v);
  }
  return u.toString();
}

// ── « Vos chiffres » ──────────────────────────────────────────────────────────────────────────────────────
function Panneau({ prospect, draft, setDraft, live, dirty, saving, savedOnce, deposited, error, onSave }: {
  prospect: PublicProspect; draft: Draft; setDraft: (d: Draft) => void; live: ProspectAdjusted | null;
  dirty: boolean; saving: boolean; savedOnce: boolean; deposited: boolean; error: string | null; onSave: (e: FormEvent) => void;
}) {
  const h = prospect.hypotheses;
  const a = analysisOf({ hypotheses: h, sources: prospect.sources, adjusted: live });
  // « J'ai lu » quand le chiffre vient d'une source publique, « J'ai supposé » sinon.
  const said = (k: 'ticket' | 'rent' | 'staff' | 'seats') => (prospect.sources[k]?.kind === 'vu' ? 'J’ai lu' : 'J’ai supposé');
  type Field = { key: Key; label: string; hint: string; suffix: string };
  const fields: Field[] = [
    { key: 'covers', label: 'Vos couverts par jour', hint: 'En moyenne, midi et soir réunis.', suffix: 'par jour' },
    { key: 'ticket', label: 'Votre ticket moyen', hint: `${said('ticket')} ${money(h.ticket, h.currency)}.`, suffix: unit(h.currency) },
    { key: 'rent', label: 'Votre loyer par mois', hint: `${said('rent')} ${money(h.rent, h.currency)}.`, suffix: unit(h.currency) },
    { key: 'staff', label: 'Vos salaires par mois', hint: `Charges comprises. ${said('staff')} ${money(h.staff, h.currency)}.`, suffix: unit(h.currency) },
  ];
  const other = otherFixedOf(h);
  const more: Field[] = [
    { key: 'seats', label: 'Vos places assises', hint: h.seats ? `${said('seats')} ${h.seats} places.` : 'Je ne les connais pas : avec elles, je vous dis combien de fois remplir votre salle.', suffix: 'places' },
    { key: 'otherFixed', label: 'Vos autres charges par mois', hint: `Énergie, assurance, comptable, entretien, marketing. J’ai compté ${money(other, h.currency)}.`, suffix: unit(h.currency) },
    { key: 'ownerPay', label: 'Ce que vous voulez vous verser par mois', hint: h.ownerPay ? `J’ai pris ${money(h.ownerPay, h.currency)}, un repère du métier. Mettez 0 si vous êtes déjà compté dans les salaires.` : 'En plus de l’équipe : je vous donne alors le nombre de couverts qui vous paie aussi.', suffix: unit(h.currency) },
  ];
  const input = (f: Field) => (
    <div className="ana-champ" key={f.key}>
      <label htmlFor={`ana-${f.key}`}>{f.label}</label>
      <div className="ana-saisie">
        <input
          id={`ana-${f.key}`} inputMode="decimal" autoComplete="off" value={draft[f.key]}
          onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
        />
        <span>{f.suffix}</span>
      </div>
      <small>{f.hint}</small>
    </div>
  );
  return (
    <form className="ana-cadre" onSubmit={onSave} noValidate>
      <h2 className="titre ana-cadre-titre">Vos chiffres</h2>
      {!(savedOnce && !dirty) && <p className="ana-petit">Remplacez ce que vous connaissez. Un seul chiffre suffit, les quatre pages se recalculent pendant que vous tapez.</p>}
      {fields.map(input)}
      {/* Ouvert d'office quand le patron y a déjà mis un chiffre : il doit le retrouver sans chercher. */}
      <details className="ana-plus" open={MORE_ADJUSTABLE_KEYS.some((k) => draft[k].trim() !== '') || undefined}>
        <summary>Plus de précision : votre salle, vos autres charges, votre rémunération</summary>
        {more.map(input)}
      </details>
      {a.ok && (
        <div className="ana-resume" aria-live="polite">
          <span className="legende">Votre point mort</span>
          <span className="chiffre">{a.range.exact ? a.range.low : `${a.range.low} à ${a.range.high}`}</span>
          <span className="ana-petit">couverts par jour{a.range.exact ? '' : ' : donnez votre loyer et vos salaires pour un seul chiffre'}</span>
          {a.ownerPay && (
            <span className="ana-petit">
              Et {a.ownerPay.range.exact ? a.ownerPay.range.low : `${a.ownerPay.range.low} à ${a.ownerPay.range.high}`} pour vous verser aussi {money(a.ownerPay.pay, h.currency)} par mois.
            </span>
          )}
        </div>
      )}
      {error && <p className="ana-erreur" role="alert">{error}</p>}
      {/* Une fois les chiffres enregistrés, le bouton laisse la place à l'étape suivante ; il revient dès qu'un chiffre change. */}
      {savedOnce && !dirty && !error ? (
        <div className="ana-ok ana-ok--suite">
          <p>C’est enregistré, votre analyse est recalculée.</p>
          {!deposited && (
            <>
              <p><strong>L’étape suivante :</strong> votre Z {lastMonthLabel()}. Vous recevez votre mois complet sous 48 h.</p>
              <LienCharte href="#depot" variante="contour" petit>Déposez votre Z</LienCharte>
              <a className="ana-lien ana-petit" href="#pdf">Ou gardez votre analyse en PDF</a>
            </>
          )}
        </div>
      ) : (
        <>
          <BoutonCharte type="submit" disabled={!dirty || saving} fleche={saving ? 'attente' : 'avance'}>Enregistrer mes chiffres</BoutonCharte>
          <p className="ana-petit">En enregistrant, vos chiffres nous sont transmis pour préparer votre analyse. On ne vous rappelle que si vous le demandez.</p>
        </>
      )}
    </form>
  );
}

// ── Dépôt du rapport de caisse ────────────────────────────────────────────────────────────────────────────
function Depot({ token, preview, already, askEmail, onDone }: { token: string; preview: boolean; already: boolean; askEmail: boolean; onDone: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'attente' | 'envoi' | 'fait'>(already ? 'fait' : 'attente');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = (list: FileList | null) => {
    if (!list) return;
    setError(null);
    const next = [...files];
    for (const f of Array.from(list)) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      if (!DEPOSIT_EXTENSIONS.includes(ext)) { setError(`« ${f.name} » : envoyez une photo, un PDF ou un export de votre caisse (Excel, CSV).`); continue; }
      if (f.size > DEPOSIT_MAX_BYTES) { setError(`« ${f.name} » dépasse 25 Mo.`); continue; }
      if (next.length >= DEPOSIT_MAX_FILES) { setError(`${DEPOSIT_MAX_FILES} fichiers au plus.`); break; }
      next.push(f);
    }
    setFiles(next);
    if (input.current) input.current.value = '';
  };

  const send = async () => {
    if (!files.length || state === 'envoi') return;
    const mail = email.trim();
    if (askEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) { setError('Donnez un e-mail où vous envoyer votre premier jet.'); return; }
    setState('envoi'); setError(null); setProgress(0);
    const start = await analyseApi.depositStart(token, files.map((f) => ({ name: f.name, size: f.size, type: f.type })));
    if (start.ok === false) { setError(start.error); setState('attente'); return; }
    const paths: string[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const slot = start.uploads[i];
      if (!slot) break;
      const ok = await putFile(slot.signedUrl, files[i], (r) => setProgress((i + r) / files.length));
      if (!ok) { setError(`« ${files[i].name} » n’est pas passé. Réessayez.`); setState('attente'); return; }
      paths.push(slot.path);
    }
    const done = await analyseApi.depositComplete(token, paths, askEmail ? mail : undefined);
    if (done.ok === false) { setError(done.error); setState('attente'); return; }
    setState('fait'); setFiles([]); onDone();
  };

  if (state === 'fait') {
    return <p className="ana-ok">Bien reçu. On prépare votre mois complet et on vous l’envoie sous 48 h. Rien d’autre à faire de votre côté.</p>;
  }
  return (
    <div className="ana-suite" style={{ borderTop: 0, paddingTop: 0 }}>
      <input ref={input} type="file" multiple hidden accept={DEPOSIT_EXTENSIONS.map((e) => `.${e}`).join(',')} onChange={(e) => add(e.target.files)} />
      {files.length > 0 && (
        <ul className="ana-fichiers">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span>{f.name}</span>
              <button type="button" className="ana-lien" onClick={() => setFiles(files.filter((_, j) => j !== i))} disabled={state === 'envoi'}>Retirer</button>
            </li>
          ))}
        </ul>
      )}
      {askEmail && files.length > 0 && (
        <div className="ana-champ ana-formulaire">
          <label htmlFor="ana-mail">Où vous envoyer votre premier jet ?</label>
          <div className="ana-saisie"><input id="ana-mail" type="email" autoComplete="email" inputMode="email" placeholder="votre@e-mail" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        </div>
      )}
      {error && <p className="ana-erreur" role="alert">{error}</p>}
      {files.length === 0
        ? <BoutonCharte onClick={() => input.current?.click()}>Déposez votre Z {lastMonthLabel()}</BoutonCharte>
        : (
          <>
            <BoutonCharte onClick={send} disabled={state === 'envoi' || preview} fleche={state === 'envoi' ? 'attente' : 'avance'}>
              {state === 'envoi' ? `Envoi en cours, ${Math.round(progress * 100)} %` : files.length > 1 ? `Envoyer mes ${files.length} fichiers` : 'Envoyer mon Z'}
            </BoutonCharte>
            <button type="button" className="ana-lien" onClick={() => input.current?.click()} disabled={state === 'envoi'}>Ajouter un fichier</button>
          </>
        )}
      <ul className="ana-rassure">
        <li><strong>Deux minutes.</strong> Une photo du ticket suffit, depuis votre téléphone. Un PDF ou l’export de votre caisse marchent aussi.</li>
        <li><strong>Où le trouver.</strong> Sur votre caisse, c’est le rapport Z ou la clôture du mois.</li>
        <li><strong>Gratuit, sans engagement.</strong> Votre Z n’est lu que par notre équipe, pour préparer votre analyse.</li>
      </ul>
      {preview && <p className="ana-petit">Aperçu d’équipe : l’envoi est désactivé.</p>}
    </div>
  );
}

// ── Le pas léger : son analyse en PDF contre son e-mail ───────────────────────────────────────────────────
function Telecharger({ token, prospect, adjusted, already }: { token: string; prospect: PublicProspect; adjusted: ProspectAdjusted | null; already: boolean }) {
  const [email, setEmail] = useState('');
  const [known, setKnown] = useState(already);
  const [state, setState] = useState<'attente' | 'envoi' | 'fait'>('attente');
  const [error, setError] = useState<string | null>(null);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (state === 'envoi') return;
    const mail = email.trim();
    if (!known && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) { setError('Donnez votre e-mail pour télécharger votre analyse.'); return; }
    setState('envoi'); setError(null);
    if (!known) {
      const r = await analyseApi.pdf(token, mail);
      if (r.ok === false) { setError(r.error); setState('attente'); return; }
      setKnown(true);
    }
    const ok = await downloadAnalysisPdf(prospect, adjusted, `${window.location.origin}${window.location.pathname}`);
    if (!ok) { setError('Le PDF n’a pas pu être préparé. En bas de page, « Imprimer cette analyse » permet aussi de l’enregistrer.'); setState('attente'); return; }
    setState('fait');
  };

  return (
    <form onSubmit={run} className="ana-leger" id="pdf" noValidate>
      <p className="legende">Ou, sans votre Z</p>
      <h4 className="titre ana-leger-titre">Gardez votre analyse en PDF.</h4>
      <p className="ana-leger-texte">
        Les quatre pages, avec vos chiffres si vous les avez donnés. À relire au calme, ou à montrer à votre associé ou à votre comptable.
      </p>
      <div className="ana-leger-ligne">
        {!known && (
          <div className="ana-champ">
            <label htmlFor="ana-pdf-mail" className="sr-only">Votre e-mail</label>
            <div className="ana-saisie"><input id="ana-pdf-mail" type="email" autoComplete="email" inputMode="email" placeholder="votre@e-mail" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          </div>
        )}
        <BoutonCharte type="submit" variante="contour" disabled={state === 'envoi'} fleche={state === 'envoi' ? 'attente' : 'avance'}>
          {state === 'envoi' ? 'Préparation du PDF' : state === 'fait' ? 'Téléchargez-la à nouveau' : 'Téléchargez votre analyse'}
        </BoutonCharte>
      </div>
      {error && <p className="ana-erreur" role="alert">{error}</p>}
      {state === 'fait'
        ? <p className="ana-ok">C’est téléchargé. Quand vous avez votre Z sous la main, déposez-le juste au-dessus : vous recevez votre mois complet sous 48 h.</p>
        : !known && <p className="ana-petit">Votre e-mail, c’est tout ce qu’on vous demande. Il nous sert à reprendre contact avec vous au sujet de cette analyse, rien d’autre.</p>}
    </form>
  );
}

// ── Demande de rappel ─────────────────────────────────────────────────────────────────────────────────────
const MOMENTS = ['Dès que possible', 'Le matin, avant le service', 'Entre 15 h et 17 h', 'En fin de journée'];

function Rappel({ token, preview, already }: { token: string; preview: boolean; already: boolean }) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [moment, setMoment] = useState(MOMENTS[2]);
  const [state, setState] = useState<'attente' | 'envoi' | 'fait'>(already ? 'fait' : 'attente');
  const [error, setError] = useState<string | null>(null);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const clean = phone.trim();
    if (clean.replace(/\D/g, '').length < 7) { setError('Vérifiez votre numéro, avec l’indicatif du pays.'); return; }
    setState('envoi'); setError(null);
    const r = await analyseApi.callback(token, { phone: clean, moment });
    if (r.ok === false) { setError(r.error); setState('attente'); return; }
    setState('fait');
  };

  if (state === 'fait') return <p className="ana-ok">C’est noté. Clément vous appelle au moment que vous avez choisi.</p>;
  return (
    <div className="ana-suite">
      {!open ? (
        <p>Pas le temps de choisir un créneau ? <button type="button" className="ana-lien" onClick={() => setOpen(true)}>Rappelez-moi</button></p>
      ) : (
        <form onSubmit={send} className="ana-formulaire" noValidate>
          <div className="ana-formulaire ana-formulaire--ligne">
            <div className="ana-champ">
              <label htmlFor="ana-tel">Votre numéro</label>
              <div className="ana-saisie"><input id="ana-tel" type="tel" autoComplete="tel" inputMode="tel" placeholder="+351 …" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
            </div>
            <div className="ana-champ">
              <label htmlFor="ana-moment">Quand ?</label>
              <div className="ana-saisie">
                <select id="ana-moment" value={moment} onChange={(e) => setMoment(e.target.value)}>
                  {MOMENTS.map((m) => <option key={m}>{m}</option>)}
                </select>
              </div>
            </div>
          </div>
          {error && <p className="ana-erreur" role="alert">{error}</p>}
          <BoutonCharte type="submit" variante="contour" petit disabled={state === 'envoi' || preview} fleche={state === 'envoi' ? 'attente' : 'avance'}>Rappelez-moi</BoutonCharte>
          <p className="ana-petit">{preview ? 'Aperçu d’équipe : l’envoi est désactivé.' : 'En envoyant, vous nous demandez de vous appeler à ce numéro, une fois, au sujet de cette analyse.'}</p>
        </form>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────────────────────────────────
type Step = 'chargement' | 'pret' | 'invalide' | 'expire' | 'stop';

export default function Analyse() {
  const { token = '' } = useParams();
  const [step, setStep] = useState<Step>('chargement');
  const [message, setMessage] = useState('');
  const [prospect, setProspect] = useState<PublicProspect | null>(null);
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState<ProspectAdjusted | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askStop, setAskStop] = useState(false);
  const [deposited, setDeposited] = useState(false);

  usePageTitle(prospect ? `${prospect.restaurant} : votre point mort` : 'Votre analyse');

  // Le bouton de l'en-tête s'efface quand le bloc de dépôt est à l'écran : un seul bouton principal à la fois.
  const [depotVisible, setDepotVisible] = useState(false);
  useEffect(() => {
    if (step !== 'pret') return undefined;
    const el = document.getElementById('depot');
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => setDepotVisible(entry.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [step]);

  // Page privée : jamais indexée, même si son adresse circule.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);

  const load = useCallback(async () => {
    const r = await analyseApi.info(token);
    if (r.ok === false) { setMessage(r.error); setStep(r.expired ? 'expire' : 'invalide'); return; }
    setProspect(r.prospect); setPreview(r.preview); setDeposited(r.prospect.deposited);
    setSaved(r.prospect.adjusted); setDraft(toDraft(r.prospect.adjusted));
    setStep('pret');
    void analyseApi.seen(token);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  // Chiffres pris en compte à l'écran : ceux déjà enregistrés, remplacés par ce qui est en cours de saisie.
  const live = useMemo<ProspectAdjusted | null>(() => {
    const out: ProspectAdjusted = { ...(saved ?? {}) };
    for (const k of ADJUSTABLE_KEYS) {
      const n = parse(draft[k]);
      if (n !== null && (ZERO_OK.includes(k) ? n >= 0 : n > 0)) out[k] = WHOLE.includes(k) ? Math.round(n) : n;
    }
    return Object.keys(out).length ? out : null;
  }, [saved, draft]);
  const dirty = useMemo(() => ADJUSTABLE_KEYS.some((k) => draft[k].trim() !== toDraft(saved)[k]), [draft, saved]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const typed: Record<string, string> = {};
    for (const k of ADJUSTABLE_KEYS) if (draft[k].trim()) typed[k] = draft[k];
    const clean = cleanAdjusted(typed);
    if (clean.ok === false) { setError(clean.error === 'Aucun chiffre reçu.' ? 'Donnez au moins un chiffre.' : clean.error); return; }
    setSaving(true); setError(null);
    const r = await analyseApi.adjust(token, clean.value);
    setSaving(false);
    if (r.ok === false) { setError(r.error); return; }
    setSaved(r.adjusted); setDraft(toDraft(r.adjusted)); setSavedOnce(true);
  };

  const stop = async () => {
    const r = await analyseApi.stop(token);
    if (r.ok === false) setError(r.error); else setStep('stop');
  };

  if (step !== 'pret' || !prospect) {
    return (
      <div className="v2 sur-coton min-h-screen">
        <header className="flex items-center border-b border-marine px-5 py-4 sm:px-10"><DaftimeLogo className="h-[18px]" /></header>
        <main className="px-5 py-14 sm:px-10">
          {step === 'chargement'
            ? <p className="flex items-center gap-3"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Votre analyse se charge.</p>
            : (
              <div className="max-w-xl space-y-4">
                <h1 className="titre text-4xl">
                  {step === 'stop' ? 'C’est noté, vous ne recevrez plus rien de notre part.' : step === 'expire' ? 'Ce lien n’est plus valable.' : 'Cette analyse est introuvable.'}
                </h1>
                <p>
                  {step === 'stop'
                    ? 'Votre analyse n’est plus accessible et on ne vous écrira plus.'
                    : step === 'expire'
                      ? 'L’analyse reste en ligne 30 jours. Répondez au message que vous avez reçu si vous voulez qu’on vous la renvoie.'
                      : message || 'Vérifiez le lien que vous avez reçu.'}
                </p>
              </div>
            )}
        </main>
      </div>
    );
  }

  const rdv = bookingUrl(prospect);
  const ajuster = (
    <LienCharte href="#vos-chiffres" variante="contour" className="ana-ajuster">Ajustez avec vos chiffres</LienCharte>
  );
  const base = analysisOf({ hypotheses: prospect.hypotheses, sources: prospect.sources, adjusted: live });
  // Rappels du dépôt (page 2, page 4) : ils disparaissent une fois le Z reçu.
  const versDepot = deposited ? undefined : <a className="ana-lien" href="#depot">Déposez votre Z {lastMonthLabel()}</a>;

  return (
    <div className="v2 sur-coton min-h-screen">
      {preview && (
        <p className="sur-marine px-5 py-2 text-sm sm:px-10">
          Aperçu d’équipe : cette analyse n’est pas encore partie. Rien de ce que tu fais ici n’est enregistré.
        </p>
      )}
      <header className="sticky top-0 z-10 flex items-center justify-between gap-x-6 border-b border-marine bg-coton px-5 py-3 sm:px-10">
        <DaftimeLogo className="h-[18px] shrink-0" />
        <p className="legende hidden min-w-0 flex-1 truncate text-center text-marine md:block">
          Analyse préparée pour {prospect.restaurant}, {prospect.city}
          {base.ok && <span className="hidden lg:inline"> · point mort : {breakEvenPhrase(base)}</span>}
        </p>
        {!deposited && <LienCharte href="#depot" petit className={depotVisible ? 'invisible' : ''} aria-hidden={depotVisible} tabIndex={depotVisible ? -1 : undefined}>Déposez votre Z</LienCharte>}
      </header>

      <main className="px-5 pb-16 sm:px-10">
        <AnalyseDocument
          prospect={prospect}
          adjusted={live}
          mode="ecran"
          url={typeof window !== 'undefined' ? window.location.href : ''}
          slots={{
            panneau: <Panneau prospect={prospect} draft={draft} setDraft={setDraft} live={live} dirty={dirty} saving={saving} savedOnce={savedOnce} deposited={deposited} error={error} onSave={save} />,
            ajuster,
            depot: <Depot token={token} preview={preview} already={prospect.deposited} askEmail={!prospect.reachable} onDone={() => setDeposited(true)} />,
            versDepot,
            pdf: <Telecharger token={token} prospect={prospect} adjusted={live} already={prospect.pdfRequested} />,
            rdv: (
              <LienCharte href={rdv} variante="contour" target="_blank" rel="noopener noreferrer" onClick={() => { void analyseApi.book(token); }}>
                Prenez rendez-vous
              </LienCharte>
            ),
            rappel: <Rappel token={token} preview={preview} already={prospect.callbackRequested} />,
            pied: (
              <div className="ana-bas ana-petit">
                <p>
                  Analyse privée, préparée pour {prospect.restaurant}.
                  {prospect.expiresAt ? ` Ce lien reste valable jusqu’au ${analyseDates.longDate(prospect.expiresAt)}.` : ''} Les chiffres
                  que vous enregistrez nous sont transmis pour préparer votre analyse. On ne vous rappelle que si vous le demandez.
                </p>
                <p>
                  <button type="button" className="ana-lien" onClick={() => window.print()}>Imprimer cette analyse</button>
                  {' · '}
                  <a className="ana-lien" href="/confidentialite">Confidentialité</a>
                  {' · '}
                  {!askStop
                    ? <button type="button" className="ana-lien" onClick={() => setAskStop(true)}>Ne plus rien recevoir</button>
                    : (
                      <span>
                        Vous ne recevrez plus aucun message et cette page sera fermée.{' '}
                        <button type="button" className="ana-lien" onClick={stop} disabled={preview}>Confirmer</button>{' · '}
                        <button type="button" className="ana-lien" onClick={() => setAskStop(false)}>Annuler</button>
                      </span>
                    )}
                </p>
              </div>
            ),
          }}
        />
      </main>
    </div>
  );
}
