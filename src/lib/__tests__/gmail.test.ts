import { describe, expect, it, vi } from 'vitest';
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
import { gmailComposeUrl } from '../gmail';

describe('rédaction Gmail', () => {
  it('ouvre la rédaction du bon compte avec destinataire, objet et message', () => {
    expect(gmailComposeUrl({ to: 'ines@x.test', subject: 'Démarrage', body: 'Bonjour,\n1 + 1', account: 'fabio@daftime.ae' })).toBe(
      'https://mail.google.com/mail/u/fabio%40daftime.ae/?view=cm&fs=1&to=ines%40x.test&su=D%C3%A9marrage&body=Bonjour%2C%0A1%20%2B%201');
    expect(gmailComposeUrl({ to: 'a@b.c' })).toBe('https://mail.google.com/mail/u/0/?view=cm&fs=1&to=a%40b.c');
  });
});
