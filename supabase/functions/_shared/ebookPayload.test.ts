import { describe, expect, it } from 'vitest';
import { actionOfRow, dubaiStamp, ebookPayload, isAnswered, whatsappUrl, type DownloadRow } from './ebookPayload';

const contact: DownloadRow = {
  id: '4f0c2a2e-0000-4000-8000-000000000001', created_at: '2026-12-21T19:30:00.000Z', ebook: '10-chiffres', lead_id: 'lead-1',
  email: 'chef@exemple.pt', first_name: 'Rui', company: null, phone: '+351912345678', country: 'pt', market: 'pt',
  role: null, sites: null, revenue_band: null, recontact: null, score: 10, grade: 'C',
  utm: { utm_source: 'meta', utm_content: '1202' }, qualified_at: null,
};
const answered: DownloadRow = {
  ...contact, role: 'proprietaire', sites: '2-3', revenue_band: 't3', recontact: 'semaine', score: 92, grade: 'A',
  company: 'Tasca do Rui', qualified_at: '2026-12-21T19:31:00.000Z',
};

describe('message envoyé à Make pour un téléchargement d’e-book', () => {
  it('un contact seul part noté C, à relancer par WhatsApp, questions marquées sans réponse', () => {
    const p = ebookPayload(contact);
    expect(isAnswered(contact)).toBe(false);
    expect(p.grade).toBe('C');
    expect(p.status).toBe('À relancer par WhatsApp');
    expect(p.action).toBe('Relance par WhatsApp');
    expect(p.alert).toBe(false);
    expect(p.role_label).toBe('Non répondu');
    expect(p.sites_label).toBe('Non répondu');
    expect(p.revenue_label).toBe('Non répondu');
    expect(p.recontact_label).toBe('Non répondu');
    expect(p.score_detail).toBe('Questions sans réponse : note C par défaut · Pays 10');
    expect(p.phone).toBe('+351912345678');
    expect(p.source).toBe('meta · pub 1202 · lien pt');
    expect(p.date_dubai).toBe('2026-12-21 23:30');
  });

  it('des questions répondues donnent la ligne complète, avec l’alerte pour un A', () => {
    const p = ebookPayload(answered, { repeat: true });
    expect(p.status).toBe('À appeler');
    expect(p.action).toBe('Appeler sous 24 h');
    expect(p.alert).toBe(true);
    expect(p.repeat).toBe(true);
    expect(p.company).toBe('Tasca do Rui');
    expect(p.role_label).toBe('Propriétaire ou associé');
    expect(p.revenue_label).toBe('80 000 à 200 000 €');
    expect(p.recontact_label).toBe('Oui, cette semaine');
    expect(p.score_detail).toBe('Rappel 30 · CA 20 · Rôle 20 · Établissements 12 · Pays 10');
    expect(p.late).toBe(false);
  });

  it('signale dans la source des réponses arrivées après le premier envoi', () => {
    const p = ebookPayload(answered, { late: true });
    expect(p.late).toBe(true);
    expect(String(p.source)).toMatch(/^Réponses arrivées après coup : garder cette ligne/);
    expect(String(p.source)).toContain('meta · pub 1202 · lien pt');
  });

  it('un « non merci » répondu reste une relance WhatsApp sans appel', () => {
    const row: DownloadRow = { ...answered, recontact: 'non', score: 62, grade: 'C' };
    expect(actionOfRow(row).status).toBe('À relancer par WhatsApp');
    expect(actionOfRow(row).callWithinDays).toBeNull();
  });

  it('le premier message WhatsApp remet l’e-book', () => {
    const url = whatsappUrl('351912345678', 'Rui', 'tresorerie');
    expect(url.startsWith('https://wa.me/351912345678?text=')).toBe(true);
    const text = decodeURIComponent(url.split('?text=')[1]);
    expect(text).toContain('Bonjour Rui');
    expect(text).toContain('https://www.daftime-advisory-platform.com/ebooks/tresorerie-3-mois-restaurateur-daftime.pdf');
    expect(whatsappUrl('', 'Rui', 'tresorerie')).toBe('');
  });

  it('date à l’heure de Dubaï', () => {
    expect(dubaiStamp(new Date('2026-12-31T21:05:00Z'))).toBe('2027-01-01 01:05');
  });
});
