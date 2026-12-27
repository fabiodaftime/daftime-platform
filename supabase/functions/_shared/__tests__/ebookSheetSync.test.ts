import { describe, expect, it } from 'vitest';
import {
  columnLetter, frDay, initialStatus, mergeNotes, parseDay, parseSheet, reconcile, seedBase, sheetSerial, sheetUpdateBody, stageOfStatus, statusForStage,
  type Base, type Download, type LeadState, type SheetRow,
} from '../ebookSheetSync.ts';

const NOW = '2026-12-22T08:00:00+00:00';
const D1 = '11111111-1111-4111-8111-111111111111';
const D2 = '22222222-2222-4222-8222-222222222222';
const L1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const download = (over: Partial<Download> = {}): Download => ({ id: D1, lead_id: L1, created_at: '2026-12-14T11:44:44+00:00', grade: 'B', recontact: 'plus_tard', phone: '+85290000000', ...over });
const lead = (over: Partial<LeadState> = {}): LeadState => ({ id: L1, stage: 'nouveau', notes: null, next_action: null, lost_reason: null, created_at: '2026-12-14T11:44:42+00:00', next_action_at: null, last_contact_at: null, contact_count: 0, awaiting_reply: false, booking_start: null, booking_status: null, ...over });
/** Colonnes de relance absentes : les cas d'avant la règle des 72 h ne parlent que du statut, de la prochaine étape et des notes. */
const NO_DATES = { lastCall: true, nextContact: false, contacts: false };
/** Fiche contactée le 22/12 à 10 h, relancée une fois. */
const contacted = (over: Partial<LeadState> = {}): LeadState => lead({ stage: 'contacte', last_contact_at: '2026-12-22T06:00:00+00:00', contact_count: 1, awaiting_reply: true, ...over });
const row = (over: Partial<SheetRow> = {}): SheetRow => ({ row: 2, id: D1, status: 'À appeler', lastCall: '', nextContact: '', contacts: '', next: '', notes: '', ...over });
const base = (over: Partial<Base> = {}): Base => ({ ...seedBase(download()), notes_cursor: '2026-12-21T00:00:00+00:00', ...over });
const run = (o: { rows?: SheetRow[]; downloads?: Download[]; leads?: LeadState[]; bases?: Base[]; notes?: Parameters<typeof reconcile>[0]['notes']; has?: Parameters<typeof reconcile>[0]['has'] }) =>
  reconcile({ rows: o.rows ?? [row()], downloads: o.downloads ?? [download()], leads: o.leads ?? [lead()], bases: o.bases ?? [], notes: o.notes ?? [], now: NOW, has: o.has ?? NO_DATES });

describe('statuts du Sheet et étapes de la plateforme', () => {
  it('range chaque statut de la liste dans une étape', () => {
    // Premier contact à faire : personne n'a encore contacté le lead.
    for (const s of ['À appeler', 'À contacter par WhatsApp', 'À contacter par e-mail', 'E-book seulement']) expect(stageOfStatus(s)).toBe('nouveau');
    // Contacté, à relancer : un premier appel ou message est parti.
    for (const s of ['Appelé · pas de réponse', 'À relancer par WhatsApp', 'À relancer par e-mail']) expect(stageOfStatus(s)).toBe('contacte');
    expect(stageOfStatus('  rdv pris ')).toBe('rdv_pris');
    expect(stageOfStatus('Client signé')).toBe('gagne');
    expect(stageOfStatus('Faux numéro')).toBe('perdu');
    expect(stageOfStatus('à voir avec Fabio')).toBeNull();
  });
  it('donne le statut à afficher pour une étape', () => {
    const d = download({ grade: 'C', recontact: 'non' });
    expect(statusForStage('nouveau', d, null)).toBe('À appeler');
    expect(statusForStage('nouveau', { ...d, phone: null }, null)).toBe('À contacter par e-mail');
    // Contacté depuis la plateforme : le canal de relance se déduit de ce qui était prévu à l'arrivée.
    expect(statusForStage('contacte', d, null)).toBe('Appelé · pas de réponse');
    expect(statusForStage('contacte', { ...d, phone: null }, null)).toBe('À relancer par e-mail');
    expect(statusForStage('contacte', download(), null)).toBe('Appelé · pas de réponse');
    expect(statusForStage('proposition', d, null)).toBe('Proposition');
    expect(statusForStage('perdu', d, 'Faux numéro')).toBe('Faux numéro');
    expect(statusForStage('perdu', d, 'trop cher')).toBe('Pas intéressé');
    expect(initialStatus(download())).toBe('À appeler');
  });
});

describe('lecture de l’onglet Leads', () => {
  const head = ['Date', 'Note', 'Score /100', 'Statut', 'Prénom', 'Dernier appel', 'Prochaine étape', 'Notes de Clément', 'ID'];
  it('repère les colonnes par leur en-tête et ignore les lignes sans identifiant', () => {
    const p = parseSheet([head, ['x', 'B', '61', 'RDV pris', 'Hakim', '22/12/2026', 'Confirmer', 'OK\r\ndemain', D1.toUpperCase()], [], ['', '', '', '', 'note:', 'libre'], ['x', 'C', '40', 'À appeler', 'Bis', '', '', '', D1]]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.cols).toEqual({ status: 3, lastCall: 5, nextContact: null, contacts: null, next: 6, notes: 7, id: 8 });
    expect(p.rows).toEqual([{ row: 2, id: D1, status: 'RDV pris', lastCall: '22/12/2026', nextContact: '', contacts: '', next: 'Confirmer', notes: 'OK\ndemain' }]);
    expect(p.duplicates).toBe(1);
  });
  it('refuse un onglet sans les colonnes attendues', () => {
    const p = parseSheet([['Date', 'Statut', 'ID']]);
    expect(p).toEqual({ ok: false, error: 'colonne introuvable dans l’onglet Leads : Prochaine étape, Notes' });
    expect(parseSheet(null).ok).toBe(false);
  });
  it('nomme les colonnes au-delà de Z', () => {
    expect([0, 3, 25, 26, 27].map(columnLetter)).toEqual(['A', 'D', 'Z', 'AA', 'AB']);
  });
});

describe('premier rapprochement d’une ligne', () => {
  it('reprend sur la fiche ce que Clément a déjà fait dans le Sheet', () => {
    const p = run({ rows: [row({ status: 'RDV pris', notes: 'OK Hakim RDV demain 15h' })], leads: [lead({ next_action: 'Appeler sous 72 h · lead B (61/100), e-book 10 chiffres' })] });
    expect(p.patches).toEqual([{ id: L1, stage: 'rdv_pris', notes: 'OK Hakim RDV demain 15h', touch: true }]);
    expect(p.events.map((e) => e.kind)).toEqual(['etape', 'sheet']);
    expect(p.events[0].detail).toBe('Étape : Premier contact à faire → RDV pris (statut « RDV pris » dans le Sheet)');
    expect(p.writes).toEqual([]);   // l'action automatique reste sur la fiche, elle n'est pas recopiée dans « Prochaine étape »
    expect(p.bases[0]).toMatchObject({ status: 'RDV pris', stage: 'rdv_pris', notes: 'OK Hakim RDV demain 15h', next: '' });
  });
  it('note la raison quand le Sheet dit « Pas intéressé »', () => {
    const p = run({ rows: [row({ status: 'Pas intéressé' })] });
    expect(p.patches[0]).toMatchObject({ stage: 'perdu', lost_reason: 'Pas intéressé' });
  });
  it('ne fait pas reculer une fiche déjà avancée quand elle télécharge un e-book', () => {
    const p = run({ leads: [lead({ stage: 'proposition', notes: 'Devis envoyé' })] });
    expect(p.patches).toEqual([]);
    expect(p.writes).toEqual([
      { download_id: D1, row: 2, field: 'status', value: 'Proposition' },
      { download_id: D1, row: 2, field: 'notes', value: 'Devis envoyé' },
    ]);
  });
  it('ne touche à rien quand les deux côtés sont déjà d’accord', () => {
    const p = run({});
    expect(p.patches).toEqual([]); expect(p.writes).toEqual([]); expect(p.events).toEqual([]);
  });
});

describe('changements après le premier rapprochement', () => {
  it('plateforme → Sheet : étape, prochaine action et notes', () => {
    const p = run({ leads: [lead({ stage: 'rdv_fait', next_action: 'Envoyer la proposition', notes: 'Très intéressé' })], bases: [base()] });
    expect(p.patches).toEqual([]);
    expect(p.writes.map((w) => [w.field, w.value])).toEqual([['status', 'RDV fait'], ['next', 'Envoyer la proposition'], ['notes', 'Très intéressé']]);
    expect(p.bases[0]).toMatchObject({ status: 'RDV fait', stage: 'rdv_fait', next: 'Envoyer la proposition', notes: 'Très intéressé' });
    // Écriture en échec : la base ne bouge pas, les trois cellules repartent au passage suivant.
    expect(p.basesIfWriteFails[0]).toMatchObject({ status: 'À appeler', stage: 'nouveau', next: '', notes: '' });
  });
  it('Sheet → plateforme : statut, prochaine étape, notes et dernier appel', () => {
    const p = run({ rows: [row({ status: 'Client signé', next: 'Envoyer le contrat', notes: 'Signé au téléphone', lastCall: '22/12/2026' })], bases: [base()] });
    expect(p.patches).toEqual([{ id: L1, stage: 'gagne', last_contact_at: NOW, contact_count: 1, next_action: 'Envoyer le contrat', notes: 'Signé au téléphone', touch: true }]);
    expect(p.events.map((e) => e.detail)).toEqual([
      'Étape : Premier contact à faire → Gagné (statut « Client signé » dans le Sheet)',
      'Dernier contact noté dans le Sheet : 22/12/2026',
      'Prochaine étape saisie dans le Sheet : Envoyer le contrat',
      'Notes saisies dans le Sheet : Signé au téléphone',
    ]);
    expect(p.writes).toEqual([]);
  });
  it('une nuance d’une même étape laisse une trace sans changer l’étape', () => {
    const p = run({ rows: [row({ status: 'E-book seulement' })], bases: [base()] });
    expect(p.patches).toEqual([]);
    expect(p.events).toEqual([{ lead_id: L1, kind: 'sheet', detail: 'Statut dans le Sheet : « E-book seulement »' }]);
    expect(p.bases[0]).toMatchObject({ status: 'E-book seulement', stage: 'nouveau' });
  });
  it('une cellule vidée dans le Sheet vide aussi la fiche', () => {
    const p = run({ leads: [lead({ next_action: 'Rappeler lundi', notes: 'x' })], bases: [base({ next: 'Rappeler lundi', notes: 'x' })] });
    expect(p.patches).toEqual([{ id: L1, next_action: null, next_action_at: null, notes: null, touch: true }]);
  });
  it('un statut libre est laissé tel quel, puis remplacé quand l’étape bouge sur la plateforme', () => {
    const libre = run({ rows: [row({ status: 'à voir avec Fabio' })], bases: [base()] });
    expect(libre.writes).toEqual([]); expect(libre.report.statuts_inconnus).toBe(1);
    expect(libre.bases[0]).toMatchObject({ status: 'à voir avec Fabio', stage: 'nouveau' });
    const apres = run({ rows: [row({ status: 'à voir avec Fabio' })], leads: [lead({ stage: 'rdv_pris' })], bases: [base({ status: 'à voir avec Fabio' })] });
    expect(apres.writes).toEqual([{ download_id: D1, row: 2, field: 'status', value: 'RDV pris' }]);
  });
});

describe('premier contact, puis relance', () => {
  const c = () => download({ grade: 'C', recontact: 'non' });   // lead C « Non merci » avec numéro : appelé comme les autres
  it('un statut de relance choisi dans le Sheet fait passer la fiche à « Contacté, à relancer »', () => {
    const p = run({ rows: [row({ status: 'Appelé · pas de réponse' })], bases: [base()], has: { ...NO_DATES, lastCall: false } });
    expect(p.patches).toEqual([{ id: L1, stage: 'contacte', last_contact_at: NOW, contact_count: 1, touch: true }]);
    expect(p.events.map((e) => e.detail)).toEqual(['Étape : Premier contact à faire → Contacté, à relancer (statut « Appelé · pas de réponse » dans le Sheet)']);
    expect(p.writes).toEqual([]);
    expect(p.bases[0]).toMatchObject({ status: 'Appelé · pas de réponse', stage: 'contacte' });
  });
  it('« Dernier contact » rempli suffit : la fiche passe à « Contacté » et le statut du Sheet suit', () => {
    const p = run({ rows: [row({ lastCall: '22/12/2026' })], bases: [base()] });
    expect(p.patches).toEqual([{ id: L1, stage: 'contacte', last_contact_at: NOW, contact_count: 1, touch: true }]);
    expect(p.events).toEqual([{ lead_id: L1, kind: 'etape', detail: 'Étape : Premier contact à faire → Contacté, à relancer (« Dernier contact » rempli dans le Sheet : 22/12/2026)' }]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'status', value: 'Appelé · pas de réponse' }]);
    expect(p.bases[0]).toMatchObject({ status: 'Appelé · pas de réponse', stage: 'contacte', last_call: '22/12/2026' });
    // Passage suivant : plus rien à faire.
    const again = run({ rows: [row({ status: 'Appelé · pas de réponse', lastCall: '22/12/2026' })], leads: [contacted()], bases: [p.bases[0]] });
    expect(again.patches).toEqual([]); expect(again.writes).toEqual([]); expect(again.events).toEqual([]);
  });
  it('« Dernier contact » ne fait jamais reculer une fiche déjà plus loin', () => {
    const p = run({ rows: [row({ status: 'RDV pris', lastCall: '22/12/2026' })], leads: [lead({ stage: 'rdv_pris' })], bases: [base({ status: 'RDV pris', stage: 'rdv_pris' })] });
    // Relancé à « RDV pris » : l'étape ne bouge pas, mais il n'a pas répondu.
    expect(p.patches).toEqual([{ id: L1, last_contact_at: NOW, contact_count: 1, awaiting_reply: true, touch: true }]);
    expect(p.events.map((e) => e.detail)).toEqual(['Dernier contact noté dans le Sheet : 22/12/2026']);
  });
  it('la fiche passée à « Contacté » sur la plateforme donne un statut de relance dans le Sheet', () => {
    const b = { ...seedBase(c()), notes_cursor: '2026-12-21T00:00:00+00:00' };
    const p = run({ rows: [row()], downloads: [c()], leads: [contacted()], bases: [b], has: { ...NO_DATES, lastCall: false } });
    expect(p.patches).toEqual([]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'status', value: 'Appelé · pas de réponse' }]);
  });
  it('ancien statut d’arrivée « À relancer par… » : il devient « À appeler » tant que personne n’a contacté le lead', () => {
    const ancien = base({ status: 'À relancer par WhatsApp', stage: 'nouveau' });
    const p = run({ rows: [row({ status: 'À relancer par WhatsApp' })], downloads: [c()], bases: [ancien] });
    expect(p.patches).toEqual([]); expect(p.events).toEqual([]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'status', value: 'À appeler' }]);
    // La même ligne, une fois la fiche rangée en « Contacté » : le statut « À relancer par WhatsApp » est le bon, il reste.
    const range = run({ rows: [row({ status: 'À relancer par WhatsApp' })], downloads: [c()], leads: [contacted()], bases: [ancien], has: { ...NO_DATES, lastCall: false } });
    expect(range.patches).toEqual([]); expect(range.writes).toEqual([]);
    expect(range.bases[0]).toMatchObject({ status: 'À relancer par WhatsApp', stage: 'contacte' });
  });
  it('un nouveau téléchargement arrive en « À appeler », d’accord avec la fiche', () => {
    const p = run({ rows: [row()], downloads: [c()] });
    expect(p.patches).toEqual([]); expect(p.writes).toEqual([]); expect(p.events).toEqual([]);
  });
  it('une ligne arrivée avant en « À contacter par WhatsApp » n’est pas réécrite : c’est la même étape', () => {
    const p = run({ rows: [row({ status: 'À contacter par WhatsApp' })], downloads: [c()], bases: [base({ status: 'À contacter par WhatsApp' })] });
    expect(p.patches).toEqual([]); expect(p.writes).toEqual([]); expect(p.events).toEqual([]);
  });
});

describe('les deux côtés ont bougé entre deux passages', () => {
  it('étape : la plus avancée gagne', () => {
    const p = run({ rows: [row({ status: 'Appelé · pas de réponse' })], leads: [lead({ stage: 'rdv_pris' })], bases: [base()] });
    expect(p.patches).toEqual([]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'status', value: 'RDV pris' }]);
    expect(p.report.conflits).toBe(1);
    const q = run({ rows: [row({ status: 'Pas intéressé' })], leads: [lead({ stage: 'proposition' })], bases: [base()] });
    expect(q.patches[0]).toMatchObject({ stage: 'perdu' });
    expect(q.writes).toEqual([]);
  });
  it('une écriture en échec ne renverse pas la décision au passage suivant', () => {
    const p = run({ rows: [row({ status: 'Appelé · pas de réponse' })], leads: [lead({ stage: 'rdv_pris' })], bases: [base()] });
    const again = run({ rows: [row({ status: 'Appelé · pas de réponse' })], leads: [lead({ stage: 'rdv_pris' })], bases: [p.basesIfWriteFails[0]] });
    expect(again.patches).toEqual([]);
    expect(again.writes).toEqual(p.writes);
  });
  it('notes : on garde les deux textes, sans doublon', () => {
    const p = run({ rows: [row({ notes: 'Mail envoyé\nRappelé le 22' })], leads: [lead({ notes: 'Mail envoyé\nVeut un devis' })], bases: [base({ notes: 'Mail envoyé' })] });
    const merged = 'Mail envoyé\nRappelé le 22\nVeut un devis';
    expect(p.patches).toEqual([{ id: L1, notes: merged, touch: true }]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'notes', value: merged }]);
    expect(mergeNotes('a\nb', 'B\nc')).toBe('a\nb\nc');
  });
  it('prochaine étape : le Sheet fait foi', () => {
    const p = run({ rows: [row({ next: 'Rappeler jeudi' })], leads: [lead({ next_action: 'Relancer par mail' })], bases: [base({ next: 'Voir lundi' })] });
    expect(p.patches).toEqual([{ id: L1, next_action: 'Rappeler jeudi', touch: true }]);
    expect(p.writes).toEqual([]);
  });
});

describe('notes d’historique de la plateforme', () => {
  const notes = [
    { lead_id: L1, created_at: '2026-12-20T10:00:00+00:00', detail: 'ancienne, déjà recopiée', author: 'Fabio' },
    { lead_id: L1, created_at: '2026-12-21T21:30:00+00:00', detail: 'A rappelé,\npas dispo avant janvier', author: 'Fabio' },
    { lead_id: L1, created_at: '2026-12-22T09:00:00+00:00', detail: 'après le passage', author: null },
  ];
  it('s’ajoutent aux notes de la fiche et à la cellule du Sheet, une seule fois', () => {
    const p = run({ rows: [row({ notes: 'Mail envoyé' })], leads: [lead({ notes: 'Mail envoyé' })], bases: [base({ notes: 'Mail envoyé' })], notes });
    const text = 'Mail envoyé\n22/12 Fabio : A rappelé, pas dispo avant janvier';   // 21:30 UTC = le 22 à Dubaï
    expect(p.patches).toEqual([{ id: L1, notes: text }]);
    expect(p.writes).toEqual([{ download_id: D1, row: 2, field: 'notes', value: text }]);
    expect(p.events).toEqual([]);
    expect(p.bases[0].notes_cursor).toBe(NOW);
    expect(p.basesIfWriteFails[0]).toMatchObject({ notes: 'Mail envoyé', notes_cursor: NOW });
  });
});

describe('un prospect avec deux téléchargements', () => {
  const two = { downloads: [download(), download({ id: D2, created_at: '2026-12-20T09:00:00+00:00' })], rows: [row(), row({ row: 9, id: D2 })] };
  it('un changement sur une ligne se retrouve sur la fiche et sur l’autre ligne', () => {
    const p = run({ ...two, rows: [row({ status: 'RDV pris', notes: 'RDV jeudi' }), row({ row: 9, id: D2 })], bases: [base(), base({ download_id: D2 })] });
    expect(p.patches).toEqual([{ id: L1, stage: 'rdv_pris', notes: 'RDV jeudi', touch: true }]);
    expect(p.writes).toEqual([
      { download_id: D2, row: 9, field: 'status', value: 'RDV pris' },
      { download_id: D2, row: 9, field: 'notes', value: 'RDV jeudi' },
    ]);
    expect(p.report).toMatchObject({ lignes: 2, fiches: 1, vers_plateforme: 1, vers_sheet: 1 });
  });
});

describe('lignes sans fiche et corps d’écriture', () => {
  it('compte les lignes inconnues et les téléchargements absents du Sheet', () => {
    const p = reconcile({ rows: [row(), row({ row: 3, id: D2 })], downloads: [download()], leads: [lead()], bases: [], notes: [], now: NOW, knownDownloadIds: [D1, 'x'], duplicates: 2, has: NO_DATES });
    expect(p.report).toMatchObject({ lignes: 2, fiches: 1, lignes_sans_fiche: 1, absents_du_sheet: 1, doublons: 2 });
  });
  it('écrit en valeurs brutes, à la bonne cellule', () => {
    const body = sheetUpdateBody('Leads', { status: 3, lastCall: 16, nextContact: null, contacts: null, next: 17, notes: 18, id: 20 }, [
      { download_id: D1, row: 5, field: 'status', value: 'RDV pris' },
      { download_id: D1, row: 5, field: 'notes', value: '=SOMME(A1)' },
    ]);
    expect(body).toEqual({ valueInputOption: 'RAW', data: [{ range: "'Leads'!D5", values: [['RDV pris']] }, { range: "'Leads'!S5", values: [['=SOMME(A1)']] }] });
  });
});

describe('relance à 72 h, des deux côtés', () => {
  const ALL = { lastCall: true, nextContact: true, contacts: true };
  const all = (o: Parameters<typeof run>[0]) => run({ ...o, has: ALL });
  const cells = (p: ReturnType<typeof run>) => Object.fromEntries(p.writes.map((w) => [w.field, w.value]));
  // 22/12 + 3 jours = 25/12.
  const synced = (over: Partial<Base> = {}) => base({ status: 'Appelé · pas de réponse', stage: 'contacte', last_call: '22/12/2026', next_contact: '25/12/2026', ...over });
  const cell = (over: Partial<SheetRow> = {}) => row({ status: 'Appelé · pas de réponse', lastCall: '22/12/2026', nextContact: '25/12/2026', contacts: '1', ...over });

  it('lit les dates telles qu’on les tape, et les écrit comme de vraies dates', () => {
    expect(['', '22/12/2026', '2/1/27', '23/12', '23/12 ok mail', '2026-12-05', 'ok mail', '31/02/2026'].map((t) => parseDay(t, '2026-12-22')))
      .toEqual(['', '2026-12-22', '2027-01-02', '2026-12-23', '2026-12-23', '2026-12-05', null, null]);
    expect(frDay('2026-12-05')).toBe('05/12/2026'); expect(frDay('')).toBe('');
    expect(sheetSerial('2026-12-22')).toBe(46378); expect(sheetSerial('1900-01-01')).toBe(2);
  });
  it('un contact noté sur la plateforme remplit les trois colonnes du Sheet', () => {
    const p = all({ rows: [row({ status: 'Appelé · pas de réponse' })], leads: [contacted({ contact_count: 2 })], bases: [base({ status: 'Appelé · pas de réponse', stage: 'contacte' })] });
    expect(p.patches).toEqual([]); expect(p.events).toEqual([]);
    expect(cells(p)).toEqual({ lastCall: 46378, nextContact: 46381, contacts: 2 });
    expect(p.bases[0]).toMatchObject({ last_call: '22/12/2026', next_contact: '25/12/2026' });
    expect(p.basesIfWriteFails[0]).toMatchObject({ last_call: '', next_contact: '' });
    // Passage suivant, les cellules écrites : plus rien à faire, aucun aller-retour.
    const again = all({ rows: [cell({ contacts: '2' })], leads: [contacted({ contact_count: 2 })], bases: [p.bases[0]] });
    expect([again.patches, again.events, again.writes]).toEqual([[], [], []]);
  });
  it('un nouveau lead est à contacter sous 24 h, quelle que soit sa note', () => {
    expect(cells(all({}))).toEqual({ nextContact: sheetSerial('2026-12-15') });
    expect(cells(all({ leads: [lead({ next_action: 'Appeler sous 72 h · lead B (61/100), e-book 10 chiffres', next_action_at: '2026-12-17' })] }))).toEqual({ nextContact: sheetSerial('2026-12-15') });
  });
  it('une relance qui tombe un week-end est écrite au lundi, sans être prise pour une date choisie', () => {
    const l = contacted({ last_contact_at: '2026-12-16T06:00:00+00:00' });   // mercredi + 3 jours = samedi 19
    const p = all({ rows: [cell({ lastCall: '16/12/2026', nextContact: '' })], leads: [l], bases: [synced({ last_call: '16/12/2026', next_contact: '' })] });
    expect(cells(p)).toEqual({ nextContact: sheetSerial('2026-12-21') });
    const again = all({ rows: [cell({ lastCall: '16/12/2026', nextContact: '21/12/2026' })], leads: [l], bases: [p.bases[0]] });
    expect([again.patches, again.events, again.writes]).toEqual([[], [], []]);
  });
  it('« Dernier contact » mis à jour dans le Sheet repousse la relance de 72 h', () => {
    const p = all({ rows: [cell({ lastCall: '22/12/2026', nextContact: '22/12/2026' })], leads: [contacted({ last_contact_at: '2026-12-19T06:00:00+00:00' })], bases: [synced({ last_call: '19/12/2026', next_contact: '22/12/2026' })] });
    expect(p.patches).toEqual([{ id: L1, last_contact_at: NOW, contact_count: 2, touch: true }]);
    expect(cells(p)).toEqual({ nextContact: sheetSerial('2026-12-25'), contacts: 2 });
  });
  it('une date choisie dans « Prochain contact » remplace les 72 h ; la vider rend la règle', () => {
    const p = all({ rows: [cell({ nextContact: '14/01/2027' })], leads: [contacted()], bases: [synced()] });
    expect(p.patches).toEqual([{ id: L1, next_action_at: '2027-01-14', touch: true }]);
    expect(p.events.map((e) => e.detail)).toEqual(['À recontacter le 14/01/2027 (date choisie dans le Sheet)']);
    expect(p.writes).toEqual([]);
    const q = all({ rows: [cell({ nextContact: '' })], leads: [contacted({ next_action_at: '2027-01-14' })], bases: [synced({ next_contact: '14/01/2027' })] });
    expect(q.patches).toEqual([{ id: L1, next_action_at: null, touch: true }]);
    expect(cells(q)).toEqual({ nextContact: sheetSerial('2026-12-25') });
  });
  it('la date choisie est tenue par le contact qu’elle prévoyait : les 72 h reprennent', () => {
    const p = all({ rows: [cell({ lastCall: '22/12/2026', nextContact: '21/12/2026' })], leads: [contacted({ last_contact_at: '2026-12-10T06:00:00+00:00', next_action_at: '2026-12-21' })], bases: [synced({ last_call: '10/12/2026', next_contact: '21/12/2026' })] });
    expect(p.patches).toEqual([{ id: L1, last_contact_at: NOW, contact_count: 2, next_action_at: null, touch: true }]);
    expect(cells(p)).toMatchObject({ nextContact: sheetSerial('2026-12-25') });
  });
  it('il répond (rendez-vous, refus) : plus de relance', () => {
    for (const status of ['RDV pris', 'Pas intéressé']) {
      const p = all({ rows: [cell({ status })], leads: [contacted()], bases: [synced()] });
      expect(cells(p)).toEqual({ nextContact: '' });
      expect(p.patches[0].awaiting_reply).toBeUndefined();   // le déclencheur de la base s'en charge au changement d'étape
    }
  });
  it('date à venir dans « Dernier contact » : refusée, la cellule est remise', () => {
    const p = all({ rows: [cell({ lastCall: '28/12/2026' })], leads: [contacted()], bases: [synced()] });
    expect(p.patches).toEqual([]);
    expect(p.events[0].detail).toContain('non retenu');
    expect(cells(p)).toEqual({ lastCall: 46378 });
  });
  it('les deux côtés ont noté un contact : le plus récent gagne', () => {
    const p = all({ rows: [cell({ lastCall: '20/12/2026' })], leads: [contacted()], bases: [synced({ last_call: '18/12/2026' })] });
    expect(p.patches).toEqual([]);
    expect(cells(p)).toMatchObject({ lastCall: 46378 });
  });
  it('une colonne retirée du Sheet n’efface rien sur la plateforme', () => {
    const p = run({ rows: [row({ status: 'Appelé · pas de réponse' })], leads: [contacted({ next_action_at: '2027-01-14' })], bases: [synced({ next_contact: '14/01/2027' })], has: { lastCall: false, nextContact: false, contacts: false } });
    expect([p.patches, p.writes, p.events]).toEqual([[], [], []]);
    expect(p.bases[0]).toMatchObject({ last_call: '22/12/2026', next_contact: '14/01/2027' });
  });
  it('remis à « À appeler » : le lead redevient jamais contacté', () => {
    const p = all({ rows: [cell({ status: 'À appeler' })], leads: [contacted()], bases: [synced()] });
    expect(p.patches).toEqual([{ id: L1, stage: 'nouveau', last_contact_at: null, contact_count: 0, touch: true }]);
    expect(cells(p)).toEqual({ lastCall: '', nextContact: sheetSerial('2026-12-15'), contacts: '' });
  });
  it('deux téléchargements : les deux lignes portent la même relance', () => {
    const p = all({ downloads: [download(), download({ id: D2 })], rows: [cell({ nextContact: '05/01/2027' }), cell({ row: 9, id: D2 })], leads: [contacted()], bases: [synced(), synced({ download_id: D2 })] });
    expect(p.patches).toEqual([{ id: L1, next_action_at: '2027-01-05', touch: true }]);
    expect(p.writes).toEqual([{ download_id: D2, row: 9, field: 'nextContact', value: sheetSerial('2027-01-05') }]);
  });
});
