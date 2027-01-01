import { describe, expect, it } from 'vitest';
import { knownBadge, knownByProspect, knownConfirm, knownLeadLink, knownLevel, knownLine, knownTitle, knownWhat, knownWho, knownWhy, type KnownMatch } from './knownContacts';

function match(over: Partial<KnownMatch> = {}): KnownMatch {
  return {
    prospect_id: 'p1', source: 'lead', certainty: 'sur', matched_on: 'email', contact_name: 'Marc Delmas', contact_company: 'Le Comptoir',
    contact_state: 'rdv_pris', contact_at: '2026-12-12T09:00:00Z', contact_ref: 'l1', lead_id: 'l1', ...over,
  };
}

describe('ce qu’on sait du contact', () => {
  it('dit l’étape d’un lead avec son libellé', () => {
    expect(knownWhat(match())).toBe('lead du suivi commercial, étape « RDV pris »');
    expect(knownWhat(match({ source: 'hk_lead', contact_state: 'rdv_a_venir' }))).toBe('lead Hong Kong, étape « RDV à venir »');
  });
  it('nomme l’e-book téléchargé par son titre court', () => {
    expect(knownWhat(match({ source: 'ebook', contact_state: 'tresorerie' }))).toBe('a téléchargé l’e-book « Trésorerie »');
    expect(knownWhat(match({ source: 'ebook', contact_state: 'inconnu' }))).toBe('a téléchargé l’e-book « inconnu »');
    expect(knownWhat(match({ source: 'ebook', contact_state: null }))).toBe('a téléchargé l’e-book');
  });
  it('dit la catégorie d’un dossier et le statut d’une autre fiche', () => {
    expect(knownWhat(match({ source: 'client', contact_state: 'essai' }))).toBe('dossier de la plateforme « Essai prospect »');
    expect(knownWhat(match({ source: 'contact_client', contact_state: 'production' }))).toBe('contact d’un dossier de la plateforme « Production »');
    expect(knownWhat(match({ source: 'fiche', contact_state: 'ecarte' }))).toBe('autre fiche de prospection « Écarté »');
    expect(knownWhat(match({ source: 'desinscription', contact_state: 'lien' }))).toBe('s’est désinscrit de nos e-mails');
    expect(knownWhat(match({ source: 'formulaire', contact_state: 'complete' }))).toBe('a rempli le formulaire de la page restauration');
  });
  it('nomme le contact avec ce qu’on a', () => {
    expect(knownWho(match())).toBe('Marc Delmas (Le Comptoir)');
    expect(knownWho(match({ contact_company: null }))).toBe('Marc Delmas');
    expect(knownWho(match({ contact_name: ' ', contact_company: 'Le Comptoir' }))).toBe('Le Comptoir');
    expect(knownWho(match({ source: 'desinscription', contact_name: null, contact_company: null }))).toBe('Cette adresse');
    expect(knownWho(match({ contact_name: null, contact_company: null }))).toBe('Contact sans nom');
  });
  it('écrit la ligne complète, avec la date quand elle existe', () => {
    expect(knownLine(match())).toBe('Marc Delmas (Le Comptoir) : lead du suivi commercial, étape « RDV pris », depuis le 12 déc. 2026.');
    expect(knownLine(match({ contact_at: null }))).toBe('Marc Delmas (Le Comptoir) : lead du suivi commercial, étape « RDV pris ».');
  });
  it('dit par quoi le rapprochement est fait', () => {
    expect(knownWhy(match({ matched_on: 'telephone' }))).toBe('même numéro de téléphone');
    expect(knownWhy(match({ matched_on: 'restaurant' }))).toBe('nom de restaurant proche');
  });
  it('ne propose un lien que vers un lead', () => {
    expect(knownLeadLink(match())).toBe('/?view=commercial&vue=liste&lead=l1');
    expect(knownLeadLink(match({ lead_id: null }))).toBeNull();
  });
});

describe('rapprochements par fiche', () => {
  const sure = match({ contact_ref: 'l1', contact_at: '2026-11-01T12:00:00Z' });
  const recent = match({ source: 'ebook', contact_ref: 'e1', contact_state: 'tresorerie', contact_at: '2026-12-20T12:00:00Z' });
  const doubt = match({ source: 'client', certainty: 'a_verifier', matched_on: 'restaurant', contact_ref: 'c1', contact_at: '2026-12-30T12:00:00Z', lead_id: null });
  const other = match({ prospect_id: 'p2', certainty: 'a_verifier', matched_on: 'patron', contact_ref: 'l9' });

  it('range par fiche, les sûrs d’abord puis les plus récents, sans doublon', () => {
    const map = knownByProspect([doubt, sure, recent, { ...sure }, other]);
    expect([...map.keys()].sort()).toEqual(['p1', 'p2']);
    expect(map.get('p1')!.map((m) => m.contact_ref)).toEqual(['e1', 'l1', 'c1']);
    expect(map.get('p2')).toHaveLength(1);
  });
  it('donne le niveau de la fiche, sa pastille et son titre', () => {
    expect(knownLevel(undefined)).toBeNull();
    expect(knownLevel([])).toBeNull();
    expect(knownBadge([])).toBeNull();
    expect(knownLevel([doubt, sure])).toBe('sur');
    expect(knownBadge([doubt, sure])).toEqual({ label: 'Déjà connu', tone: 'bad' });
    expect(knownTitle([doubt, sure])).toBe('Déjà connu de Daftime');
    expect(knownLevel([doubt])).toBe('a_verifier');
    expect(knownBadge([doubt])).toEqual({ label: 'Déjà connu ? À vérifier', tone: 'warn' });
    expect(knownTitle([doubt])).toBe('Peut-être déjà connu de Daftime : à vérifier');
  });
  it('prévient avant la validation, sans l’interdire', () => {
    const one = knownConfirm('Le Comptoir', [sure]);
    expect(one.title).toBe('Le Comptoir est déjà connu de Daftime');
    expect(one.description).toBe('Marc Delmas (Le Comptoir) : lead du suivi commercial, étape « RDV pris », depuis le 1 nov. 2026. Rapproché par même adresse e-mail. Si tu valides, l’analyse lui partira comme à un inconnu.');
    const many = knownConfirm('Le Comptoir', [doubt, other, other]);
    expect(many.title).toBe('Le Comptoir est peut-être déjà connu de Daftime');
    expect(many.description).toContain('Et 2 autres rapprochements.');
  });
});
