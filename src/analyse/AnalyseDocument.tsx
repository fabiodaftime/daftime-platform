// L'analyse d'un restaurant prospecté, en quatre pages : (1) ton point mort, (2) ce qu'il te reste selon tes
// couverts, (3) trois leviers chiffrés et ce que l'analyse ne voit pas, (4) la suite avec tes vrais chiffres.
// Un seul contenu, deux versions : « ecran » (page privée /analyse/<jeton>, où quatre chiffres se modifient) et
// « papier » (feuilles A4 à imprimer, où chaque bouton devient un QR code vers la version en ligne).
// Calcul : doctrine restauration (supabase/functions/_shared/prospectAnalysis.ts). Rédaction pour un patron de
// restaurant : tutoiement, mots du métier, pas de tiret long, chaque chiffre dit d'où il vient.
import type { ReactNode } from 'react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { Etiquette } from '@/components/brand/charte';
import { Qr } from './Qr';
import {
  HYPOTHESIS_KEYS, HYPOTHESIS_LABEL, PROVENANCE_LABEL, analysisOf, effectiveHypotheses, money,
  type HypothesisKey, type ProspectAdjusted, type PublicProspect,
} from '../../supabase/functions/_shared/prospects';
import {
  REPERES_RESTAURATION, breakEvenPhrase, type ProspectAnalysis, type ProspectHypotheses,
} from '../../supabase/functions/_shared/prospectAnalysis';
import './analyse.css';

export type AnalyseMode = 'ecran' | 'papier';

/** Ce que la version en ligne branche dans les pages (la version papier met un QR code à la place). */
export interface AnalyseSlots {
  /** Bloc « Tes chiffres », posé après la page 1 (colonne de droite sur grand écran). */
  panneau?: ReactNode;
  /** Bouton des pages 1 et 2 : mène au bloc « Tes chiffres ». */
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
    case 'staff': return `${money(h.staff, h.currency)} par mois`;
    case 'rent': return `${money(h.rent, h.currency)} par mois`;
    default: return `${money(h.otherFixed, h.currency)} par mois`;
  }
}

/** « à partir de ta carte et de tes horaires » : ce qui a été vu, d'après les sources des hypothèses. */
function seenFrom(prospect: PublicProspect): string {
  const notes = HYPOTHESIS_KEYS
    .map((k) => prospect.sources[k])
    .filter((s) => s?.kind === 'vu' && s.note)
    .map((s) => s!.note as string);
  const unique = [...new Set(notes)];
  if (!unique.length) return 'à partir de ce qui se voit de l\u2019extérieur';
  if (unique.length === 1) return `à partir de ${unique[0]}`;
  return `à partir de ${unique.slice(0, -1).join(', ')} et de ${unique[unique.length - 1]}`;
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
      ? 'Ton ticket moyen, donné par toi'
      : ticket?.kind === 'vu' ? `Ton ticket moyen, lu sur ${ticket.note || 'ce qui se voit en ligne'}` : 'Ton ticket moyen, supposé',
    a.coversDeclared ? 'Tes couverts, donnés par toi de tête' : 'Tes couverts\u00a0: je ne les connais pas',
    'Tes remises et tes offerts\u00a0: invisibles de l\u2019extérieur',
  ];
}
const Z_SHOWS = [
  'Tes ventes du mois, telles que ta caisse les a enregistrées',
  'Tes couverts et ton ticket moyen réels',
  'Tes remises et tes offerts, ligne par ligne',
];

// ── Cadre d'une page ──────────────────────────────────────────────────────────────────────────────────────
function Page({ n, id, titre, prospect, mode, children }: {
  n: number; id: string; titre: ReactNode; prospect: PublicProspect; mode: AnalyseMode; children: ReactNode;
}) {
  return (
    <section className={`ana-page ana-page--${n}`} id={mode === 'ecran' ? id : undefined} aria-labelledby={mode === 'ecran' ? `${id}-titre` : undefined}>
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
    { key: 'equipe', label: 'Ton équipe', covers: team },
    { key: 'loyer', label: 'Ton loyer', covers: rent },
    { key: 'autres', label: 'Tes autres charges', covers: other },
  ];
  const gap = Math.ceil(a.breakEvenCovers) - a.referenceCovers;

  return (
    <Page n={1} id="page-1" prospect={prospect} mode={mode} titre={(
      <>
        {prenom ? `${prenom}, il te faut ` : 'Il te faut '}
        <span className="ana-fort">{phrase}</span> pour couvrir tes charges.
        {a.coversDeclared && <> Tu en fais {a.referenceCovers}.</>}
      </>
    )}>
      <p className="ana-chapo">
        {mode === 'papier'
          ? <>J’ai chiffré {prospect.restaurant} vu de l’extérieur, {seenFrom(prospect)}. {a.range.exact ? 'Le calcul part de tes chiffres.' : 'Ton loyer et tes salaires, je les ai supposés : le détail est dans ces quatre pages.'} Le QR code ouvre la version en ligne, où tes vrais chiffres corrigent tout le calcul en 30 secondes.</>
          : <>J’ai chiffré {prospect.restaurant} vu de l’extérieur, {seenFrom(prospect)}. {a.range.exact ? 'Le point mort ci-dessus est calculé avec ton loyer et tes salaires.' : 'Ton loyer et tes salaires, je les ai supposés : c’est pour ça que je te donne une fourchette. Avec tes chiffres, elle devient un seul nombre.'}</>}
        <span className="ana-signature">Fabio Vieira, directeur financier, Daftime Advisory</span>
      </p>

      {a.coversDeclared && (
        <p className="ana-constat">
          {a.safetyMargin !== null && a.safetyMargin >= 0
            ? <>Tu es {pct(a.safetyMargin * 100)} au-dessus de ton point mort{a.range.exact ? '.' : ', avec le loyer et les salaires que je te suppose.'}</>
            : <>Il te manque {Math.max(1, gap)} couverts par jour pour couvrir tes charges{a.range.exact ? '.' : ', avec le loyer et les salaires que je te suppose.'}</>}
        </p>
      )}

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Ce que chaque charge te demande, en couverts par jour</h3>
        <div className="ana-barre" role="img" aria-label={`${total} couverts par jour : ${bars.map((b) => `${b.label.toLowerCase()} ${b.covers}`).join(', ')}`}>
          {bars.map((b) => (
            <span key={b.key} className={`ana-seg ana-seg--${b.key}`} style={{ flexGrow: Math.max(b.covers, 0.5) }} />
          ))}
        </div>
        <ul className="ana-legendes">
          {bars.map((b) => (
            <li key={b.key}>
              <span className={`ana-puce ana-seg--${b.key}`} />
              <span>{b.label}</span>
              <strong className="chiffre">{b.covers}</strong>
            </li>
          ))}
          <li className="ana-total">
            <span />
            <span>Ton point mort</span>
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
              {HYPOTHESIS_KEYS.map((k) => {
                const s = sources[k] ?? { kind: 'suppose' as const };
                return (
                  <tr key={k}>
                    <th scope="row">{HYPOTHESIS_LABEL[k]}</th>
                    <td className="ana-num">{hypothesisValue(k, h)}</td>
                    <td><span className={`ana-tag ana-tag--${s.kind}`}>{PROVENANCE_LABEL[s.kind]}{s.note && s.kind !== 'declare' ? ` · ${s.note}` : ''}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="ana-petit">
        Le calcul : un couvert te laisse {cents(a.marginPerCover, h.currency)} une fois les matières payées. Tes charges
        fixes du mois, {money(a.fixedCosts, h.currency)}, se divisent par cette marge, puis par tes {h.openDays} jours
        d’ouverture. Ton équipe est comptée comme une charge fixe : c’est prudent. Si tu emploies beaucoup d’extras,
        ton point mort réel est plus bas.
      </p>

      {mode === 'papier'
        ? <Scan url={url} titre="Ajuste avec tes chiffres" texte="Scanne ce code : tu remplaces mes hypothèses par tes couverts, ton ticket moyen, ton loyer et tes salaires, et les quatre pages se recalculent." />
        : slots?.ajuster}
    </Page>
  );
}

// ── Page 2 : ce qu'il te reste selon tes couverts ─────────────────────────────────────────────────────────
function PageDeux({ prospect, a, h, mode, url, slots }: Inner) {
  const max = Math.max(...a.scenarios.map((s) => Math.abs(s.result)), 1);
  const even = a.fixedCosts * 0.005;
  const labels = ['Un mois creux', a.coversDeclared ? 'Tes couverts' : 'Ton point mort', 'Un bon mois'];
  const ref = a.scenarios[1];
  const p = a.perCover;
  const split = [
    { key: 'matieres', label: 'Matières', value: p.materials },
    { key: 'equipe', label: 'Équipe', value: p.staff },
    { key: 'autres', label: 'Autres charges', value: p.other },
    { key: 'loyer', label: 'Loyer', value: p.rent },
    { key: 'reste', label: 'Il te reste', value: p.rest },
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
    <Page n={2} id="page-2" prospect={prospect} mode={mode} titre="Ce qu’il te reste à la fin du mois, selon ta fréquentation.">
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
              <p className="ana-petit">{flat ? 'À l’équilibre : tes charges sont couvertes, rien de plus.' : s.result < 0 ? 'Il manque cette somme pour couvrir le mois.' : 'Ce qu’il te reste, loyer payé.'}</p>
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

      {a.coversDeclared ? (
        <div className="ana-deux">
          <div className="ana-bloc">
            <h3 className="legende ana-sous">Ton mois, d’après tes chiffres</h3>
            <table className="ana-table ana-cascade">
              <tbody>
                <tr><th scope="row">Tes ventes du mois</th><td className="ana-num">{money(ref.revenue, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Matières</th><td className="ana-num">{signed(-ref.materials, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste après matières</th><td className="ana-num">{money(ref.afterMaterials, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Ton équipe</th><td className="ana-num">{signed(-h.staff, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste après équipe</th><td className="ana-num">{money(ref.afterStaff, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Autres charges</th><td className="ana-num">{signed(-h.otherFixed, h.currency)}</td></tr>
                <tr className="ana-palier"><th scope="row">Il reste avant loyer</th><td className="ana-num">{money(ref.beforeRent, h.currency)}</td></tr>
                <tr className="ana-moins"><th scope="row">Loyer</th><td className="ana-num">{signed(-h.rent, h.currency)}</td></tr>
                <tr className="ana-final"><th scope="row">Résultat du mois</th><td className="ana-num">{ref.result < 0 ? signed(ref.result, h.currency) : money(ref.result, h.currency)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="ana-bloc">
            <h3 className="legende ana-sous">En part de tes ventes, face aux repères du métier</h3>
            <table className="ana-table">
              <thead><tr><th scope="col">Poste</th><th scope="col" className="ana-num">Toi</th><th scope="col">Repère</th></tr></thead>
              <tbody>
                {ratios.map((r) => (
                  <tr key={r.label}><th scope="row">{r.label}</th><td className="ana-num">{pct(r.value)}</td><td>{r.repere}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="ana-petit">Un repère pose une question, il ne rend pas un verdict : il dépend de ton concept, de ta ville et de ton bail.</p>
          </div>
          {mode === 'ecran' && slots?.versDepot && (
            <p className="ana-relance">
              Ce mois est reconstruit à partir de tes chiffres donnés de tête et de mes hypothèses. Ton Z le remplace par
              ce que ta caisse a vraiment enregistré. {slots.versDepot}
            </p>
          )}
        </div>
      ) : (
        <p className="ana-invite">
          Donne tes couverts par jour : cette page te montre alors ton mois complet, de tes ventes à ton résultat,
          et le compare aux repères du métier.
        </p>
      )}

      {mode === 'papier'
        ? <Scan url={url} titre="Regarde ton mois complet" texte="Scanne ce code et donne tes couverts par jour : la version en ligne déroule ton mois, de tes ventes à ton résultat." />
        : slots?.ajuster}
    </Page>
  );
}

// ── Page 3 : trois leviers, et ce que l'analyse ne voit pas ───────────────────────────────────────────────
function PageTrois({ prospect, a, h, mode, url, slots, sources }: Inner) {
  const step = price(a.levers.ticketStep, h.currency);
  const levers = [
    { titre: `${step} de plus sur le ticket moyen`, gain: a.levers.ticket, note: 'À portions inchangées : tu touches au prix, pas à l’assiette.' },
    { titre: '1 point de matières en moins', gain: a.levers.materialsPoint, note: 'Achats, fiches techniques, pertes : un point, pas une révolution.' },
    { titre: '5 couverts de plus par jour', gain: a.levers.fiveCovers, note: 'Ce que laissent cinq couverts une fois leurs matières payées.' },
  ];
  const blind = [
    { titre: 'Tes matières réelles', texte: `J’ai pris le repère du métier, ${h.foodCostPct.toLocaleString('fr-FR')}\u00a0%. Un point d’écart déplace tout le calcul.` },
    { titre: 'Ton planning', texte: 'Les extras, les heures en trop, les services creux.' },
    { titre: 'La livraison', texte: 'Les plateformes prennent 20 à 30\u00a0% des ventes livrées.' },
    { titre: 'Tes remises et tes offerts', texte: 'Ils se voient sur ton rapport de caisse, pas depuis la rue.' },
    { titre: 'Ta trésorerie', texte: 'Ce qui arrive sur ton compte, et quand.' },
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
        Calculé à {a.referenceCovers} couverts par jour{a.coversDeclared ? ', ta fréquentation' : ', ton point mort'}. Ce sont des
        ordres de grandeur, pas des conseils : le bon levier dépend de ta carte et de ta salle.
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
            ? 'Envoie le Z de ton dernier mois, reçois ton mois complet sous 48 h.'
            : `Envoie ton Z ${lastMonthLabel()}, reçois ton mois complet sous 48 h.`}
        </h3>
        <div className="ana-avant-apres">
          <div>
            <p className="legende">Ce que je vois aujourd’hui</p>
            <ul>{knownToday(prospect, a, sources).map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
          <div className="ana-avant-apres--z">
            <p className="legende">Ce que ton Z montre</p>
            <ul>{Z_SHOWS.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        </div>
        <p className="ana-recu">
          <strong>Ce que tu reçois.</strong> Ton mois sur une page, de tes ventes à ton résultat, ton point mort face à
          tes vrais couverts, et les trois points à regarder en premier.
          {mode === 'ecran' && ' Chaque ligne dit d’où elle vient : lue sur ta caisse, donnée par toi, ou reprise d’un repère du métier.'}
        </p>
        {mode === 'papier'
          ? <Scan url={url} titre="Dépose ton Z" texte="Scanne ce code : deux minutes depuis ton téléphone, une photo du ticket suffit. Sur ta caisse, c’est le rapport Z ou la clôture du mois. Ton Z n’est lu que par notre équipe." />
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
    { titre: 'Ton mois, de tes ventes à ton résultat', texte: 'Ce que laissent ta carte, ton équipe et ton bail, avec tes vrais chiffres.' },
    { titre: 'Ton point mort en couverts par jour', texte: 'Recalculé chaque mois, face à ce que tu fais vraiment.' },
    { titre: 'Ta trésorerie sur 13 semaines', texte: 'Le point le plus bas à venir, pour le voir avant d’y être.' },
  ];
  return (
    <Page n={4} id="page-4" prospect={prospect} mode={mode} titre="La suite, avec tes vrais chiffres.">
      <p className="ana-chapo">
        Cette analyse part de ce qui se voit de l’extérieur. Avec les chiffres de ton mois, un directeur financier
        répond à deux questions : est-ce que tu gagnes de l’argent, et est-ce que ta trésorerie tient.
      </p>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Ce que tu reçois chaque mois</h3>
        <ul className="ana-mensuel">
          {monthly.map((m) => (
            <li key={m.titre}><strong>{m.titre}</strong><span>{m.texte}</span></li>
          ))}
        </ul>
      </div>

      <div className="ana-bloc">
        <h3 className="legende ana-sous">Qui te répond</h3>
        <ul className="ana-equipe">
          <li>
            <img src="/consultation/fabio-linkedin.jpg" alt="" width={72} height={72} />
            <p><strong>Fabio Vieira</strong><span>Directeur financier, Daftime Advisory. Il a préparé cette analyse et te présente la suite.</span></p>
          </li>
          <li>
            <img src="/consultation/clement-linkedin.jpg" alt="" width={72} height={72} />
            <p><strong>Clément Monin</strong><span>Senior Associate, Daftime Advisory. C’est lui qui te rappelle, seulement si tu le demandes.</span></p>
          </li>
        </ul>
      </div>

      <div className="ana-offre">
        <h3 className="titre ana-offre-titre">30 minutes en visio, avec tes chiffres sous les yeux.</h3>
        <p>On part de cette analyse, tu la corriges de vive voix, et tu repars avec ce qu’il faut regarder en premier. Le diagnostic est gratuit.</p>
        {mode === 'ecran' && slots?.versDepot && (
          <p className="ana-petit">Le rendez-vous va plus loin si ton Z est arrivé avant : on parle de ton mois, pas de mes hypothèses. {slots.versDepot}</p>
        )}
        {mode === 'papier'
          ? <Scan url={url} titre="Prends rendez-vous" texte="Scanne ce code : le bouton de rendez-vous et la demande de rappel sont en bas de la version en ligne." />
          : (<>{slots?.rdv}{slots?.rappel}</>)}
      </div>

      {mode === 'papier' ? (
        <p className="ana-petit">
          Analyse privée, préparée pour {prospect.restaurant}.{prospect.expiresAt ? ` Version en ligne ouverte jusqu’au ${longDate(prospect.expiresAt)}.` : ''} Les
          chiffres que tu ajustes en ligne nous sont transmis pour préparer ton analyse. On ne te rappelle que si tu le demandes.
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
            <h2 className="titre ana-titre">Ces chiffres ne permettent pas de calculer ton point mort.</h2>
            <p className="ana-chapo">Vérifie le ticket moyen, le loyer et les salaires : l’un d’eux rend le calcul impossible ({result.reason}).</p>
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
      {mode === 'ecran' && slots?.panneau && <aside className="ana-panneau" id="tes-chiffres">{slots.panneau}</aside>}
      <PageDeux {...inner} />
      <PageTrois {...inner} />
      <PageQuatre {...inner} />
    </div>
  );
}

export const analyseDates = { longDate };
