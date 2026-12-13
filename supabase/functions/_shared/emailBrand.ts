// GABARIT DES E-MAILS DAFTIME (charte graphique V1.0) : le même habillage pour chaque e-mail que la plateforme
// envoie (rapport prêt, relance de documents, bienvenue après paiement). Bandeau bleu nuit avec le logo officiel
// (le nom en coton quand la messagerie bloque les images), filet bleu ciel, carte claire à filet fin sur fond
// coton, bouton bleu marine à pastille, coins à 4 px. Chaque e-mail ne fournit que son corps.
// Mêmes couleurs que les e-mails des e-books (scénario Make) : seules les couleurs de la charte, sans ombre.

export const MAIL = {
  nuit: "#030E15",   // texte, bandeau
  marine: "#14374B", // bouton, liens, texte secondaire
  ciel: "#79A5BE",   // accent : filet du bandeau, pastille du bouton
  coton: "#F2ECE9",  // fond de page, texte sur fond sombre
  carte: "#F8F4F2",  // fond de la carte
  creme: "#CCB6AB",  // filets fins
} as const;

/** Logo négatif (coton) servi par le site ; le texte de remplacement garde le nom lisible sur le bandeau. */
export const MAIL_LOGO = "https://www.daftime-advisory-platform.com/brand/daftime-logo-negative.png";

const SANS = "Helvetica,Arial,sans-serif";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Style d'un texte secondaire (précision, mention facultative) : à poser dans un attribut style. */
export const MAIL_SOFT = `color:${MAIL.marine}`;
/** Style d'une étiquette de section (petites capitales espacées). */
export const MAIL_LABEL = `font-family:'Chivo Mono',Menlo,Consolas,'Courier New',monospace;font-size:11px;line-height:16px;letter-spacing:0.5px;text-transform:uppercase;color:${MAIL.marine}`;
/** Style d'un lien dans le texte. */
export const MAIL_LINK = `color:${MAIL.marine};text-decoration:underline`;

/** Bouton principal : un seul par e-mail. Le lien et le libellé sont échappés ici. */
export function mailButton(href: string, label: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px"><tr><td style="background:${MAIL.marine};border-radius:4px">` +
    `<a href="${esc(href)}" style="display:inline-block;padding:13px 16px 13px 22px;font-family:${SANS};font-size:15px;line-height:22px;color:${MAIL.coton};text-decoration:none">${esc(label)}&nbsp;&nbsp;` +
    `<span style="display:inline-block;background:${MAIL.ciel};color:${MAIL.nuit};border-radius:4px;padding:0 9px;font-size:15px;line-height:22px">&#8599;&#xFE0E;</span></a></td></tr></table>`;
}

/** Document complet : bandeau, corps (HTML déjà échappé par l'appelant), pied. */
export function mailShell(body: string): string {
  return `<!DOCTYPE html><html><body style="margin:0;background:${MAIL.coton};font-family:${SANS};color:${MAIL.nuit}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${MAIL.coton};padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:${MAIL.carte};border:1px solid ${MAIL.creme};border-radius:4px;overflow:hidden">
<tr><td style="background:${MAIL.nuit};padding:24px 28px 22px"><img src="${MAIL_LOGO}" width="140" alt="Daftime" style="display:block;border:0;width:140px;height:auto;color:${MAIL.coton};font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1"></td></tr>
<tr><td style="height:3px;background:${MAIL.ciel};line-height:3px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:28px;font-family:${SANS};font-size:15px;line-height:1.55;color:${MAIL.nuit}">
${body}
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid ${MAIL.creme};font-family:${SANS};color:${MAIL.marine};font-size:12px">Daftime Advisory · Direction financière externalisée</td></tr>
</table></td></tr></table></body></html>`;
}
