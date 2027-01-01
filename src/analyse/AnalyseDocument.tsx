// L’analyse d’un restaurant prospecté, en quatre pages : (1) son point mort, face à sa salle et à ce qu’il veut se
// verser, (2) ce qu’il lui reste selon ses couverts et le détail de ses autres charges, (3) trois leviers chiffrés
// et ce que l’analyse ne voit pas, (4) la suite avec ses vrais chiffres.
// Un seul contenu, deux versions : « ecran » (page privée /analyse/<jeton>, où quatre chiffres se modifient) et
// « papier » (feuilles A4 à imprimer, où chaque bouton devient un QR code vers la version en ligne).
// Calcul : doctrine restauration (supabase/functions/_shared/prospectAnalysis.ts). Rédaction pour un patron de
// restaurant : vouvoiement (prospection à froid, décision de Fabio du 1er janv. 2027 ; le reste de la plateforme
// tutoie), mots du métier, pas de tiret long, chaque chiffre dit d'où il vient.
import type { ReactNode } from 'react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { Etiquette } from '@/components/brand/charte';
import { Qr } from './Qr';
import {
  HYPOTHESIS_KEYS, HYPOTHESIS_LABEL, PROVENANCE_LABEL, analysisOf, effectiveHypotheses, formalNote, money,
  type HypothesisKey, type HypothesisSource, type ProspectAdjusted, type PublicProspect,
} from '../../supabase/functions/_shared/prospects';
import {
  REPERES_RESTAURATION, breakEvenPhrase, roomPhrase, type ProspectAnalysis, type ProspectHypotheses,
} from '../../supabase/functions/_shared/prospectAnalysis';
import './analyse.css';

export type AnalyseMode = 'ecran' | 'papier';

/** Ce que la version en ligne branche dans les pages (la version papier met un QR code à la place). */
export interface AnalyseSlots {
  /** Bloc « Vos chiffres », posé après la page 1 (colonne de droite sur grand écran). */
  panneau?: ReactNode;
  /** Bouton des pages 1 et 2 : mène au bloc « Vos chiffres ». */
  ajuster?: ReactNode;
  /** Page 3 : dépôt du rapport de caisse. */
  depot?: ReactNode;
  /** Rappels du dépôt ailleurs dans la page (page 2, page 4) : un lien vers le bloc de dépôt. */
  versDepot?: ReactNode;
  /** Le pas léger, sous le dépôt du Z : télécharger son analyse en PDF contre son e-mail (écran seulement). */
  pdf?: ReactNode;
  /** Page 4 : prise de rendez-vous, puis demande de rappel. */
  rdv?: ReactNode;
  rappel?: ReactNode;
  /** Bas de page : validité du lien, ce qui nous est transmis, ne plus rien recevoir. */
  pied?: ReactNode;
}

interface Props {
  prospect: PublicProspect;
  /** Chiffres du patron pris en compte (enregistrés, ou en cours de saisie à l'écran). */
  adjusted: ProspectAdjusted | null;
  mode: AnalyseMode;
  /** Adresse de la version en ligne (QR code de la version papier). */
  url: string;
  slots?: AnalyseSlots;
}

// ── Écritures ─────────────────────────────────────────────────────────────────────────────────────────────
const unit = (currency: string) => (currency === 'EUR' ? '€' : currency);
/** Montant avec centimes (ce que laisse un couvert), à la française. */
const cents = (n: number, currency: string) =>
  `${n < 0 ? '\u2212' : ''}${Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0${unit(currency)}`;
/** Prix : sans centimes quand il est rond. */
const price = (n: number, currency: string) => (Number.isInteger(n) ? money(n, currency) : cents(n, currency));
const signed = (n: number, currency: string) => `${n < 0 ? '\u2212' : '+'}${money(Math.abs(n), currency)}`;
const pct = (n: number) => `${Math.round(n) < 0 ? '\u2212' : ''}${Math.abs(Math.round(n))}\u00a0%`;
const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** Arrondit des parts en entiers dont la somme fait l'arrondi du total (58 + 14 + 15 = 87). */
export function wholeParts(values: number[]): number[] {
  const total = Math.round(values.reduce((s, v) => s + v, 0));
  const floors = values.map((v) => Math.floor(v));
  let left = total - floors.reduce((s, v) => s + v, 0);
  const order = values.map((v, i) => ({ i, rest: v - Math.floor(v) })).sort((a, b) => b.rest - a.rest);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors;
}

function hypothesisValue(key: HypothesisKey, h: ProspectHypotheses): string {
  switch (key) {
    case 'ticket': return price(h.ticket, h.currency);
    case 'openDays': return `${h.openDays} jours par mois`;
    case 'foodCostPct': return `${h.foodCostPct.toLocaleString('fr-FR')}\u00a0% du ticket`;
    case 'paymentPct': return `${(h.paymentPct ?? 0).toLocaleString('fr-FR')}\u00a0% du ticket`;
    case 'seats': return `${h.seats ?? 0} places`;
    default: return `${money(h[key] ?? 0, h.currency)} par mois`;
  }
}

/** Étiquette de provenance d'un chiffre : « vu · votre carte », « repère · 4 % des ventes », « votre chiffre ». */
function Tag({ source }: { source: HypothesisSource | undefined }) {
  const s = source ?? { kind: 'suppose' as const };
  return <span className={`ana-tag ana-tag--${s.kind}`}>{PROVENANCE_LABEL[s.kind]}{s.note && s.kind !== 'declare' ? ` · ${formalNote(s.note)}` : ''}</span>;
}

/** Lignes du tableau « Mes hypothèses » : les six du calcul, puis les frais de carte et les places quand la fiche les a. */
function hypothesisRows(h: ProspectHypotheses): HypothesisKey[] {
  const extra: HypothesisKey[] = [];
  if ((h.paymentPct ?? 0) > 0) extra.push('paymentPct');
  if ((h.seats ?? 0) >= 1) extra.push('seats');
  return [...HYPOTHESIS_KEYS, ...extra];
}

/** « à partir de votre carte et de vos horaires » : ce qui a été vu, d'après les sources des hypothèses. */
function seenFrom(prospect: PublicProspect): string {
  const notes = ([...HYPOTHESIS_KEYS, 'seats'] as HypothesisKey[])
    .map((k) => prospect.sources[k])
    .filter((s) => s?.kind === 'vu' && s.note)
    .map((s) => formalNote(s!.note as string));
  const unique = [...new Set(notes)];
  if (!unique.length) return 'à partir de ce qui se voit de l\u2019extérieur';
  if (unique.length === 1) return `à partir de ${unique[0]}`;
  return `à partir de ${unique.slice(0, -1).join(', de ')} et de ${unique[unique.length - 1]}`;
}

/** « de décembre », « d’avril » : le dernier mois complet, celui dont on demande le Z. */
export function lastMonthLabel(now: Date = new Date()): string {
  const name = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString('fr-FR', { month: 'long' });
  return `${/^[aeiouéèh]/i.test(name) ? 'd\u2019' : 'de '}${name}`;
}

/** Ce que l'analyse sait aujourd'hui des ventes du restaurant : trois lignes, d'après la provenance de chaque chiffre. */
function knownToday(prospect: PublicProspect, a: ProspectAnalysis, sources: PublicProspect['sources']): string[] {
  const ticket = sources.ticket;
  return [
    ticket?.kind === 'declare'
      ? 'Votre ticket moyen, donné par vous'
      : ticket?.kind === 'vu' ? `Votre ticket moyen, lu sur ${formalNote(ticket.note) || 'ce qui se voit en ligne'}` : 'Votre ticket moyen, supposé',
    a.coversDeclared ? 'Vos couverts, donnés par vous de tête' : 'Vos couverts\u00a0: je ne les connais pas',
    'Vos remises et vos offerts\u00a0: invisibles de l\u2019extérieur',
  ];
}
const Z_SHOWS = [
  'Vos ventes du mois, telles que votre caisse les a enregistrées',
  'Vos couverts et votre ticket moyen réels',
  'Vos remises et vos offerts, ligne par ligne',
];

// ── Cadre d'une page ──────────────────────────────────────────────────────────────────────────────────────
function Page({ n, id, titre, prospect, mode, dense, children }: {
  n: number; id: string; titre: ReactNode; prospect: PublicProspect; mode: AnalyseMode; dense?: boolean; children: ReactNode;
}) {
  return (
    <section className={`ana-page ana-page--${n}${dense ? ' ana-page--dense' : ''}`} id={mode === 'ecran' ? id : undefined} aria-labelledby={mode === 'ecran' ? `${id}-titre` : undefined}>
      {mode === 'papier' && (
        <header className="ana-entete">
          <DaftimeLogo className="ana-logo" />
          <span className="legende">Pré-diagnostic · {prospect.restaurant}, {prospect.city}</span>
        </header>
      )}
      <div className="ana-corps">
        <Etiquette>Pré-diagnostic · {n} sur 4</Etiquette>
        <h2 className="titre ana-titre" id={mode === 'ecran' ? `${id}-titre` : undefined}>{titre}</h2>
        {children}
      </div>
      {mode === 'papier' && (
        <footer className="ana-pied-feuille legende">
          <span>Daftime Advisory</span>
          <span>Analyse préparée pour {prospect.restaurant}</span>
          <span>Page {n} sur 4</span>
        </footer>
      )}
    </section>
  );
}

/** Version papier : le bouton devient un QR code vers la version en ligne. */
function Scan({ url, titre, texte }: { url: string; titre: string; texte: string }) {
  return (
    <div className="ana-scan">
      <Qr value={url} className="ana-qr" />
      <div>
        <p className="ana-scan-titre">{titre}</p>
        <p className="ana-petit">{texte}</p>
      </div>
    </div>
  );
}

// ── Page 1 : ton point mort ───────────────────────────────────────────────────────────────────────────────
function PageUn({ prospect, a, h, mode, url, slots, sources }: Inner) {
  const prenom = prospect.firstName?.trim();
  const phrase = breakEvenPhrase(a);
  const [team, rent, other] = wholeParts([a.coversFor.staff, a.coversFor.rent, a.coversFor.other]);
  const total = team + rent + other;
  const bars = [
    { key: 'equipe', label: 'Votre équipe', covers: team },
    { key: 'loyer', label: 'Votre loyer', covers: rent },
    { key: 'autres', label: 'Vos autres charges', covers: other },
  ];
  const gap = Math.ceil(a.breakEvenCovers) - a.referenceCovers;
  // Sur la feuille, les deux seuils prennent de la place : la légende des charges passe alors sur une ligne.
  const compact = mode === 'papier' && !!(a.room || a.ownerPay);

  return (
    <Page n={1} id="page-1" prospect={prospect} mode={mode} dense={compact} titre={(
      <>
        {prenom ? `${prenom}, il vous faut ` : 'Il vous faut '}
        <span className="ana-fort">{phrase}</span> pour couvrir vos charges.
        {a.coversDeclared && <> Vous en faites {a.referenceCovers}.</>}
      </>
    )}>
      <p className="ana-chapo">
        {mode === 'papier'
          ? <>J’ai chiffré {prospect.restaurant} vu de l’extérieur, {seenFrom(prospect)}. {a.range.exact ? 'Le calcul part de vos chiffres.' : 'Votre loyer et vos salaires, je les ai supposés : le détail est dans ces quatre pages.'}{compact ? '' : ' Le QR code ouvre la version en ligne, où vos vrais chiffres corrigent tout le calcul en 30 secondes.'}</>
          : <>J’ai chiffré {prospect.restaurant} vu de l’extérieur, {seenFrom(prospect)}. {a.range.exact ? 'Le point mort ci-dessus est calculé avec votre loyer et vos salaires.' : 'Votre loyer et vos salaires, je les ai supposés : c’est pour ça que je vous donne une fourchette. Avec vos chiffres, elle devient un seul nombre.'}</>}
        <span className="ana-signature">Fabio Vieira, cofondateur, Daftime Advisory</span>
      </p>

      {a.coversDeclared && (
        <p className="ana-constat">
          {a.safetyMargin !== null && a.safetyMargin >= 0
            ? <>Vous êtes {pct(a.safetyMargin * 100)} au-dessus de votre point mort{a.range.exact ? '.' : ', avec le loyer et les salaires que je vous suppose.'}</>
            : <>Il vous manque {Math.max(1, gap)} couverts par jour pour couvrir vos charges{a.range.exact ? '.' : ', avec le loyer et les salaires que je vous suppose.'}</>}
        </p>
      )}

      {(a.room || a.ownerPay) && (
        <div className={`ana-seuils${a.ownerPay ? ' ana-seuils--deux' : ''}`}>
          <div className="ana-seuil">
            <p className="legende">Pour couvrir vos charges</p>
            <p className="ana-seuil-chiffre"><span className="chiffre">{a.range.exact ? a.range.low : `${a.range.low} à ${a.range.high}`}</span> couverts par jour</p>
            {a.room && <p className="ana-petit">Soit {roomPhrase(a.room.seats, a.room)}.</p>}
          </div>
          {a.ownerPay && (
            <div className="ana-seuil ana-seuil--paie">
              <p className="legende">Pour vous verser aussi {money(a.ownerPay.pay, h.currency)} par mois</p>
              <p className="ana-seuil-chiffre"><span className="chiffre">{a.ownerPay.range.exact ? a.ownerPay.range.low : `${a.ownerPay.range.low} à ${a.ownerPay.range.high}`}</span> couverts par jour</p>
              {a.room && a.ownerPay.room && <p className="ana-petit">Soit {roomPhrase(a.room.seats, a.ownerPay.room)}.</p>}
              <p className="ana-petit">
                {sources.ownerPay?.kind === 'declare'
                  ? 'Le montant est le vôtre, en plus de l’équipe comptée.'
                  : mode === 'papier'
                    ? <>Un repère{sources.ownerPay?.note ? ` (${formalNote(sources.ownerPay.note)})` : ''}, en plus de l’équipe comptée.</>
                    : <>Montant pris sur un repère{sources.ownerPay?.note ? ` (${formalNote(sources.ownerPay.note)})` : ''}, en plus de l’équipe comptée. Mettez le vôtre.</>}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Ce que chaque charge vous demande, en couverts par jour</h3>
        <div className="ana-barre" role="img" aria-label={`${total} couverts par jour : ${bars.map((b) => `${b.label.toLowerCase()} ${b.covers}`).join(', ')}`}>
          {bars.map((b) => (
            <span key={b.key} className={`ana-seg ana-seg--${b.key}`} style={{ flexGrow: Math.max(b.covers, 0.5) }} />
          ))}
        </div>
        <ul className={`ana-legendes${compact ? ' ana-legendes--ligne ana-legendes--charges' : ''}`}>
          {bars.map((b) => (
            <li key={b.key}>
              <span className={`ana-puce ana-seg--${b.key}`} />
              <span>{b.label}</span>
              <strong className="chiffre">{b.covers}</strong>
            </li>
          ))}
          <li className="ana-total">
            <span />
            <span>Votre point mort</span>
            <strong className="chiffre">{total}</strong>
          </li>
        </ul>
      </div>

      <div className="ana-deux">
        {prospect.facts.length > 0 && (
          <div className="ana-bloc">
            <h3 className="legende ana-sous">Ce que j’ai vu</h3>
            <dl className="ana-faits">
              {prospect.facts.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}<span className="ana-source">{f.source}</span></dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <div className="ana-bloc">
          <h3 className="legende ana-sous">Mes hypothèses</h3>
          <table className="ana-table">
            <tbody>
              {hypothesisRows(h).map((k) => (
                <tr key={k}>
                  <th scope="row">{HYPOTHESIS_LABEL[k]}</th>
                  <td className="ana-num">{hypothesisValue(k, h)}</td>
                  <td><Tag source={sources[k]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="ana-petit">
        Le calcul : un couvert vous laisse {cents(a.marginPerCover, h.currency)} une fois les matières{a.paymentPct > 0 ? ' et les frais de carte' : ''} payés. Vos charges
        fixes du mois, {money(a.fixedCosts, h.currency)}, se divisent par cette marge, puis par vos {h.openDays} jours
        d’ouverture. Votre équipe est comptée comme une charge fixe : c’est prudent. Si vous employez beaucoup d’extras,
        votre point mort réel est plus bas.
      </p>

      {mode === 'papier'
        ? <Scan url={url} titre="Ajustez avec vos chiffres" texte="Scannez ce code : vous remplacez mes hypothèses par vos couverts, votre ticket moyen, votre loyer et vos salaires, et les quatre pages se recalculent." />
        : slots?.ajuster}
    </Page>
  );
}

// ── Page 2 : ce qu'il te reste selon tes couverts ─────────────────────────────────────────────────────────
function PageDeux({ prospect, a, h, mode, url, slots, sources }: Inner) {
  const max = Math.max(...a.scenarios.map((s) => Math.abs(s.result)), 1);
  const even = a.fixedCosts * 0.005;
  const labels = ['Un mois creux', a.coversDeclared ? 'Vos couverts' : 'Votre point mort', 'Un bon mois'];
  const ref = a.scenarios[1];
  const p = a.perCover;
  const split = [
    { key: 'matieres', label: 'Matières', value: p.materials },
    { key: 'equipe', label: 'Équipe', value: p.staff },
    { key: 'autres', label: 'Autres charges', value: p.other },
    { key: 'loyer', label: 'Loyer', value: p.rent },
    // Au point mort arrondi, le reste n'est pas « −0,05 € » : c'est l'équilibre, comme le dit le scénario du dessus.
    { key: 'reste', label: 'Il vous reste', value: Math.abs(ref.result) <= even ? 0 : p.rest },
  ];
  const R = REPERES_RESTAURATION;
  const ratios = [
    { label: 'Matières', value: a.ratios.materials, repere: `${R.materials.low} à ${R.materials.high}\u00a0%` },
    { label: 'Équipe', value: a.ratios.staff, repere: `${R.staff.low} à ${R.staff.high}\u00a0%` },
    { label: 'Matières + équipe', value: a.ratios.primeCost, repere: `${R.primeCost.high}\u00a0% au plus` },
    { label: 'Loyer', value: a.ratios.rent, repere: `${R.rent.low} à ${R.rent.high}\u00a0%, plus en centre-ville cher` },
    { label: 'Résultat', value: a.ratios.result, repere: `${R.result.low} à ${R.result.high}\u00a0%` },
  ];

  return (
    <Page n={2} id="page-2" prospect={prospect} mode={mode} titre="Ce qu’il vous reste à la fin du mois, selon votre fréquentation.">
      <div className="ana-scenarios">
        {a.scenarios.map((s, i) => {
          const flat = Math.abs(s.result) <= even;
          const ratio = Math.min(1, Math.abs(s.result) / max);
          return (
            <div key={labels[i]} className={`ana-scenario${s.reference ? ' ana-scenario--ref' : ''}`}>
              <p className="legende">{labels[i]}</p>
              <p className="ana-couverts"><span className="chiffre">{s.covers}</span> couverts par jour</p>
              <div className="ana-jauge" aria-hidden>
                <span className="ana-jauge-haut">{!flat && s.result > 0 && <i style={{ height: `${ratio * 100}%` }} />}</span>
                <span className="ana-jauge-bas">{!flat && s.result < 0 && <i style={{ height: `${ratio * 100}%` }} />}</span>
              </div>
              <p className={`chiffre ana-resultat${!flat && s.result < 0 ? ' ana-resultat--moins' : ''}`}>
                {flat ? `0\u00a0${unit(h.currency)}` : signed(s.result, h.currency)}
              </p>
              <p className="ana-petit">{flat ? 'À l’équilibre : vos charges sont couvertes, rien de plus.' : s.result < 0 ? 'Il manque cette somme pour couvrir le mois.' : 'Ce qu’il vous reste, loyer payé.'}</p>
            </div>
          );
        })}
      </div>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Où part un ticket de {price(p.ticket, h.currency)}, à {a.referenceCovers} couverts par jour</h3>
        <div className="ana-barre" aria-hidden>
          {split.map((s) => s.value > 0.005 && (
            <span key={s.key} className={`ana-seg ana-seg--${s.key}`} style={{ flexGrow: s.value }} />
          ))}
        </div>
        <ul className="ana-legendes ana-legendes--ligne">
          {split.map((s) => (
            <li key={s.key}>
              <span className={`ana-puce ana-seg--${s.key}`} />
              <span>{s.label}</span>
              <strong>{Math.abs(s.value) < 0.05 ? cents(0, h.currency) : cents(s.value, h.currency)}</strong>
            </li>
          ))}
        </ul>
      </div>

      {a.otherDetail && (
        <div className="ana-bloc">
          <h3 className="legende ana-sous">Le détail de vos autres charges, par mois</h3>
          <table className="ana-table">
            <tbody>
              {a.otherDetail.map((l) => (
                <tr key={l.key}>
                  <th scope="row">{HYPOTHESIS_LABEL[l.key]}</th>
                  <td className="ana-num">{money(l.amount, h.currency)}</td>
                  <td><Tag source={sources[l.key] ?? { kind: 'repere' }} /></td>
                </tr>
              ))}
              <tr className="ana-somme">
                <th scope="row">Vos autres charges fixes</th>
                <td className="ana-num">{money(a.otherFixed, h.currency)}</td>
                <td>{a.paymentPct > 0 ? `Les frais de carte, ${a.paymentPct.toLocaleString('fr-FR')}\u00a0% des ventes, s’y ajoutent selon vos couverts.` : ''}</td>
              </tr>
            </tbody>
          </table>
          <p className="ana-petit">
            Ce sont des repères publiés du métier, relevés à l’étranger faute de chiffres publiés pour votre ville et rapportés à vos ventes au point mort : pas vos factures. Si vous connaissez
            votre total, il remplace ces lignes{mode === 'papier' ? ' dans la version en ligne' : ' dans « Vos chiffres », sous « Plus de précision »'}.
          </p>
        </div>
      )}

      {a.coversDeclared ? (
        <div className="ana-deux">
          <div className="ana-bloc">
            <h3 className="legende ana-sous">Votre mois, d’après vos chiffres</h3>
            <table className="ana-table ana-cascade">
              <tbody>
                <tr><th scope="row">Vos ventes du mois</th><td className="ana-num">{money(ref.revenue, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Matières</th><td className="ana-num">{signed(-ref.materials, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste après matières</th><td className="ana-num">{money(ref.afterMaterials, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Votre équipe</th><td className="ana-num">{signed(-h.staff, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste après équipe</th><td className="ana-num">{money(ref.afterStaff, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">{a.paymentPct > 0 ? 'Autres charges et frais de carte' : 'Autres charges'}</th><td className="ana-num">{signed(-ref.other, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste avant loyer</th><td className="ana-num">{money(ref.beforeRent, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Loyer</th><td className="ana-num">{signed(-h.rent, h.currency)}</td></tr>
                <tr className="ana-final"><th scope="row">Résultat du mois</th><td className="ana-num">{ref.result < 0 ? signed(ref.result, h.currency) : money(ref.result, h.currency)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="ana-bloc">
            <h3 className="legende ana-sous">En part de vos ventes, face aux repères du métier</h3>
            <table className="ana-table">
              <thead><tr><th scope="col">Poste</th><th scope="col" className="ana-num">Vous</th><th scope="col">Repère</th></tr></thead>
              <tbody>
                {ratios.map((r) => (
                  <tr key={r.label}><th scope="row">{r.label}</th><td className="ana-num">{pct(r.value)}</td><td>{r.repere}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="ana-petit">Un repère pose une question, il ne rend pas un verdict : il dépend de votre concept, de votre ville et de votre bail.</p>
          </div>
          {mode === 'ecran' && slots?.versDepot && (
            <p className="ana-relance">
              Ce mois est reconstruit à partir de vos chiffres donnés de tête et de mes hypothèses. Votre Z le remplace par
              ce que votre caisse a vraiment enregistré. {slots.versDepot}
            </p>
          )}
        </div>
      ) : (
        <p className="ana-invite">
          Donnez vos couverts par jour : cette page vous montre alors votre mois complet, de vos ventes à votre résultat,
          et le compare aux repères du métier.
        </p>
      )}

      {mode === 'papier'
        ? <Scan url={url} titre="Regardez votre mois complet" texte="Scannez ce code et donnez vos couverts par jour : la version en ligne déroule votre mois, de vos ventes à votre résultat." />
        : slots?.ajuster}
    </Page>
  );
}

// ── Page 3 : trois leviers, et ce que l'analyse ne voit pas ───────────────────────────────────────────────
function PageTrois({ prospect, a, h, mode, url, slots, sources }: Inner) {
  const step = price(a.levers.ticketStep, h.currency);
  const levers = [
    { titre: `${step} de plus sur le ticket moyen`, gain: a.levers.ticket, note: 'À portions inchangées : vous touchez au prix, pas à l’assiette.' },
    { titre: '1 point de matières en moins', gain: a.levers.materialsPoint, note: 'Achats, fiches techniques, pertes : un point, pas une révolution.' },
    { titre: '5 couverts de plus par jour', gain: a.levers.fiveCovers, note: 'Ce que laissent cinq couverts une fois leurs matières payées.' },
  ];
  const blind = [
    { titre: 'Vos matières réelles', texte: `J’ai pris le repère du métier, ${h.foodCostPct.toLocaleString('fr-FR')}\u00a0%. Un point d’écart déplace tout le calcul.` },
    { titre: 'Votre planning', texte: 'Les extras, les heures en trop, les services creux.' },
    { titre: 'La livraison', texte: 'Les plateformes prennent 20 à 30\u00a0% des ventes livrées.' },
    { titre: 'Vos remises et vos offerts', texte: 'Ils se voient sur votre rapport de caisse, pas depuis la rue.' },
    { titre: 'Votre trésorerie', texte: 'Ce qui arrive sur votre compte, et quand.' },
  ];

  return (
    <Page n={3} id="page-3" prospect={prospect} mode={mode} titre="Trois leviers, et ce que chacun rapporte par mois.">
      <ol className="ana-leviers">
        {levers.map((l) => (
          <li key={l.titre}>
            <div>
              <p className="ana-levier-titre">{l.titre}</p>
              <p className="ana-petit">{l.note}</p>
            </div>
            <p className="chiffre ana-gain">{signed(l.gain, h.currency)}<span>par mois</span></p>
          </li>
        ))}
      </ol>
      <p className="ana-petit">
        Calculé à {a.referenceCovers} couverts par jour{a.coversDeclared ? ', votre fréquentation' : ', votre point mort'}. Ce sont des
        ordres de grandeur, pas des conseils : le bon levier dépend de votre carte et de votre salle.
      </p>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Ce que cette analyse ne voit pas</h3>
        <ul className="ana-angles">
          {blind.map((b) => (
            <li key={b.titre}><strong>{b.titre}.</strong> {b.texte}</li>
          ))}
        </ul>
      </div>

      <div className="ana-offre ana-offre--depot" id={mode === 'ecran' ? 'depot' : undefined}>
        <p className="legende">L’étape suivante · gratuite</p>
        <h3 className="titre ana-offre-titre">
          {mode === 'papier'
            ? 'Envoyez le Z de votre dernier mois, recevez votre mois complet sous 48 h.'
            : `Envoyez votre Z ${lastMonthLabel()}, recevez votre mois complet sous 48 h.`}
        </h3>
        <div className="ana-avant-apres">
          <div>
            <p className="legende">Ce que je vois aujourd’hui</p>
            <ul>{knownToday(prospect, a, sources).map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
          <div className="ana-avant-apres--z">
            <p className="legende">Ce que votre Z montre</p>
            <ul>{Z_SHOWS.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        </div>
        <p className="ana-recu">
          <strong>Ce que vous recevez.</strong> Votre mois sur une page, de vos ventes à votre résultat, votre point mort face à
          vos vrais couverts, et les trois points à regarder en premier.
          {mode === 'ecran' && ' Chaque ligne dit d’où elle vient : lue sur votre caisse, donnée par vous, ou reprise d’un repère du métier.'}
        </p>
        {mode === 'papier'
          ? <Scan url={url} titre="Déposez votre Z" texte="Scannez ce code : deux minutes depuis votre téléphone, une photo du ticket suffit. Sur votre caisse, c’est le rapport Z ou la clôture du mois. Votre Z n’est lu que par notre équipe." />
          : slots?.depot}
        {mode === 'ecran' && slots?.pdf}
      </div>
    </Page>
  );
}

// ── Page 4 : la suite avec tes vrais chiffres ─────────────────────────────────────────────────────────────
function PageQuatre({ prospect, mode, url, slots }: Inner) {
  const monthly = [
    { titre: 'Les 3 points du mois', texte: 'Trois lignes : ce qu’il faut regarder, et rien d’autre.' },
    { titre: 'Votre mois, de vos ventes à votre résultat', texte: 'Ce que laissent votre carte, votre équipe et votre bail, avec vos vrais chiffres.' },
    { titre: 'Votre point mort en couverts par jour', texte: 'Recalculé chaque mois, face à ce que vous faites vraiment.' },
    { titre: 'Votre trésorerie sur 13 semaines', texte: 'Le point le plus bas à venir, pour le voir avant d’y être.' },
  ];
  return (
    <Page n={4} id="page-4" prospect={prospect} mode={mode} titre="La suite, avec vos vrais chiffres.">
      <p className="ana-chapo">
        Cette analyse part de ce qui se voit de l’extérieur. Avec les chiffres de votre mois, un directeur financier
        répond à deux questions : est-ce que vous gagnez de l’argent, et est-ce que votre trésorerie tient.
      </p>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Ce que vous recevez chaque mois</h3>
        <ul className="ana-mensuel">
          {monthly.map((m) => (
            <li key={m.titre}><strong>{m.titre}</strong><span>{m.texte}</span></li>
          ))}
        </ul>
      </div>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Qui vous répond</h3>
        <ul className="ana-equipe">
          <li>
            <img src="/consultation/fabio-linkedin.jpg" alt="" width={72} height={72} />
            <p><strong>Fabio Vieira</strong><span>Cofondateur, Daftime Advisory. Il a préparé cette analyse et vous présente la suite.</span></p>
          </li>
          <li>
            <img src="/consultation/clement-linkedin.jpg" alt="" width={72} height={72} />
            <p><strong>Clément Monin</strong><span>Senior Associate, Daftime Advisory. C’est lui qui vous rappelle, seulement si vous le demandez.</span></p>
          </li>
        </ul>
      </div>

      <div className="ana-offre">
        <h3 className="titre ana-offre-titre">30 minutes en visio, avec vos chiffres sous les yeux.</h3>
        <p>On part de cette analyse, vous la corrigez de vive voix, et vous repartez avec ce qu’il faut regarder en premier. Le diagnostic est gratuit.</p>
        {mode === 'ecran' && slots?.versDepot && (
          <p className="ana-petit">Le rendez-vous va plus loin si votre Z est arrivé avant : on parle de votre mois, pas de mes hypothèses. {slots.versDepot}</p>
        )}
        {mode === 'papier'
          ? <Scan url={url} titre="Prenez rendez-vous" texte="Scannez ce code : le bouton de rendez-vous et la demande de rappel sont en bas de la version en ligne." />
          : (<>{slots?.rdv}{slots?.rappel}</>)}
      </div>

      {mode === 'papier' ? (
        <p className="ana-petit">
          Analyse privée, préparée pour {prospect.restaurant}.{prospect.expiresAt ? ` Version en ligne ouverte jusqu’au ${longDate(prospect.expiresAt)}.` : ''} Les
          chiffres que vous ajustez en ligne nous sont transmis pour préparer votre analyse. On ne vous rappelle que si vous le demandez.
        </p>
      ) : slots?.pied}
    </Page>
  );
}

interface Inner {
  prospect: PublicProspect;
  a: ProspectAnalysis;
  h: ProspectHypotheses;
  sources: PublicProspect['sources'];
  mode: AnalyseMode;
  url: string;
  slots?: AnalyseSlots;
}

export function AnalyseDocument({ prospect, adjusted, mode, url, slots }: Props) {
  const base = { hypotheses: prospect.hypotheses, sources: prospect.sources, adjusted };
  const result = analysisOf(base);
  const e = effectiveHypotheses(base);

  if (result.ok === false) {
    return (
      <div className={`ana ana--${mode}`}>
        <section className="ana-page">
          <div className="ana-corps">
            <h2 className="titre ana-titre">Ces chiffres ne permettent pas de calculer votre point mort.</h2>
            <p className="ana-chapo">Vérifiez le ticket moyen, le loyer et les salaires : l’un d’eux rend le calcul impossible ({result.reason}).</p>
            {mode === 'ecran' && slots?.panneau}
          </div>
        </section>
      </div>
    );
  }

  const inner: Inner = { prospect, a: result, h: e.hypotheses, sources: e.sources, mode, url, slots };
  return (
    <div className={`ana ana--${mode}`}>
      <PageUn {...inner} />
      {mode === 'ecran' && slots?.panneau && <aside className="ana-panneau" id="vos-chiffres">{slots.panneau}</aside>}
      <PageDeux {...inner} />
      <PageTrois {...inner} />
      <PageQuatre {...inner} />
    </div>
  );
}

export const analyseDates = { longDate };
