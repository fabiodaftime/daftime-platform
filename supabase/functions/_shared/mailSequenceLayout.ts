// MISE EN PAGE DES MAILS DE SÉQUENCE (phase 73b). Reprend le langage visuel des e-books Daftime : bandeau bleu nuit
// avec étiquette et grand titre, blocs « cas fil rouge » bleu nuit (graphique, répartition, calcul), listes
// numérotées à filets fins, encadrés à filet bleu ciel.
//
// CONTRAINTES D'UN E-MAIL : tout est en tableaux et en styles posés sur chaque balise ; les schémas sont dessinés
// en cellules de couleur, sans image, pour s'afficher même quand la messagerie bloque les images (le logo est la
// seule image). Les polices de la charte ne se chargent que dans certaines messageries : Georgia et Helvetica
// prennent le relais ailleurs. Couleurs : celles de la charte, et seulement elles.
//
// Chaque bloc a deux rendus : HTML (ce fichier) et texte brut (pour la version texte du mail et l'empreinte).
import { MAIL, MAIL_LINK, MAIL_LOGO } from "./emailBrand.ts";

export const C = { ...MAIL, beige: "#EAE0DA", sable: "#C28467", rouille: "#6E3329", ligne: "#14374B" } as const;
export type Tone = "ciel" | "sable" | "creme" | "coton" | "rouille";
const TONE: Record<Tone, string> = { ciel: C.ciel, sable: C.sable, creme: C.creme, coton: C.coton, rouille: C.rouille };

const SERIF = "'Instrument Serif',Georgia,'Times New Roman',serif";
const SANS = "Inter,Helvetica,Arial,sans-serif";
const MONO = "'Chivo Mono',Menlo,Consolas,'Courier New',monospace";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LINK = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;
/** Texte courant : **gras** et [libellé](https://lien) admis, tout le reste est échappé. */
export const rich = (s: string, link = MAIL_LINK) =>
  esc(s).replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:600">$1</strong>').replace(LINK, `<a href="$2" style="${link}">$1</a>`);
export const bare = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(LINK, "$1 ($2)");

// ── Types des blocs ──────────────────────────────────────────────────────────────────────────────────────────
/** Un grand chiffre et ce qu'il veut dire. */
export type Chiffre = { value: string; label: string };
/** Barres horizontales : `pct` = longueur de la barre (0 à 100). */
export type Barres = { title: string; rows: { label: string; value: string; pct: number; tone?: Tone }[]; note?: string };
/** Une barre partagée en parts (total 100) et sa légende ; `strong` met la part en avant. */
export type Partage = { title: string; parts: { label: string; pct: number; tone: Tone; strong?: boolean }[]; note?: string };
/** Colonnes dans le temps : `level` = hauteur (0 à 100) ; `low` colore la colonne en alerte. */
export type Courbe = { title: string; points: { level: number; low?: boolean; tick?: string }[]; callout: string; legend: [string, string]; note?: string };
/** Liste numérotée à filets (01, 02, 03). */
export type Etapes = { title?: string; items: { title?: string; text: string }[] };
/** Encadré clair à filet bleu ciel : une étiquette et un texte. */
export type Encadre = { label: string; text: string };
/** Deux colonnes qui s'opposent. */
export type Duel = { left: { label: string; lines: string[] }; right: { label: string; lines: string[] } };
/** Extrait de dashboard : quelques lignes étiquetées. */
export type Apercu = { title: string; lines: { tag: string; text: string }[]; note?: string };
/** Calcul posé ligne à ligne, comme le « cas fil rouge » des e-books : libellé, montant, puis le résultat. */
export type Calcul = { title: string; rows: { label: string; value: string }[]; total: { label: string; value: string }; note?: string };
/** Le bouton de rendez-vous, dans son bloc. */
export type Cta = { cta: string; label?: string; lead?: string };

export type Block =
  | string
  | { list: string[] }
  | Cta
  | { chiffre: Chiffre }
  | { barres: Barres }
  | { partage: Partage }
  | { courbe: Courbe }
  | { etapes: Etapes }
  | { encadre: Encadre }
  | { duel: Duel }
  | { apercu: Apercu }
  | { calcul: Calcul };

// ── Briques ──────────────────────────────────────────────────────────────────────────────────────────────────
const GAP = "margin:0 0 22px";
const P = `margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:25px;color:${C.nuit}`;
const tag = (text: string, color: string) =>
  `<div style="font-family:${MONO};font-size:11px;line-height:16px;letter-spacing:1.2px;text-transform:uppercase;color:${color}">${esc(text)}</div>`;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
/** Cellule de couleur sans contenu (barre, filet). */
const cell = (width: string, color: string, height: number) =>
  `<td width="${width}" height="${height}" style="width:${width};height:${height}px;background:${color};font-size:0;line-height:0">&nbsp;</td>`;
const square = (color: string) =>
  `<span style="display:inline-block;width:9px;height:9px;background:${color};font-size:0;line-height:0;vertical-align:middle">&nbsp;</span>`;
/** Bloc « cas fil rouge » : fond bleu nuit, étiquette bleu ciel. */
const dark = (title: string, inner: string, note?: string) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP};background:${C.nuit}"><tr><td style="padding:20px 20px 18px">` +
  `${tag(title, C.ciel)}<div style="height:14px;line-height:14px;font-size:0">&nbsp;</div>${inner}` +
  (note ? `<div style="margin:14px 0 0;font-family:${SERIF};font-size:19px;line-height:25px;color:${C.coton}">${rich(note, `color:${C.coton};text-decoration:underline`)}</div>` : "") +
  `</td></tr></table>`;

const chiffreHtml = (b: Chiffre) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP};border-top:3px solid ${C.ciel};border-bottom:1px solid ${C.creme}"><tr>` +
  `<td valign="middle" style="padding:14px 18px 14px 0;white-space:nowrap;font-family:${SERIF};font-size:46px;line-height:48px;color:${C.nuit}">${esc(b.value)}</td>` +
  `<td valign="middle" style="padding:14px 0;font-family:${SANS};font-size:15px;line-height:22px;color:${C.marine}">${rich(b.label)}</td></tr></table>`;

function barresHtml(b: Barres): string {
  const rows = b.rows.map((r) => {
    const pct = clamp(r.pct), color = TONE[r.tone ?? "ciel"];
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>` +
      `<td style="padding:0 0 6px;font-family:${SANS};font-size:14px;line-height:20px;color:${C.coton}">${esc(r.label)}</td>` +
      `<td align="right" style="padding:0 0 6px;white-space:nowrap;font-family:${SANS};font-size:14px;line-height:20px;font-weight:600;color:${color}">${esc(r.value)}</td></tr></table>` +
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 14px"><tr>` +
      (pct > 0 ? cell(`${pct}%`, color, 10) : "") + (pct < 100 ? cell(`${100 - pct}%`, C.ligne, 10) : "") + `</tr></table>`;
  }).join("");
  return dark(b.title, rows, b.note);
}

function partageHtml(b: Partage): string {
  const bar = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 14px"><tr>` +
    b.parts.map((p) => cell(`${clamp(p.pct)}%`, TONE[p.tone], 22)).join("") + `</tr></table>`;
  const legend = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">` + b.parts.map((p, i) => {
    const color = p.strong ? C.sable : C.coton, top = i ? `border-top:1px solid ${C.ligne};` : "";
    return `<tr><td style="${top}padding:8px 0;font-family:${SANS};font-size:15px;line-height:21px;color:${color};${p.strong ? "font-weight:600" : ""}">${square(TONE[p.tone])}&nbsp;&nbsp;${esc(p.label)}</td>` +
      `<td align="right" style="${top}padding:8px 0;white-space:nowrap;font-family:${SANS};font-size:15px;line-height:21px;color:${color};${p.strong ? "font-weight:600" : ""}">${clamp(p.pct)}&nbsp;%</td></tr>`;
  }).join("") + `</table>`;
  return dark(b.title, bar + legend, b.note);
}

function courbeHtml(b: Courbe): string {
  const H = 112, n = b.points.length, w = `${Math.floor(1000 / n) / 10}%`;
  const cols = b.points.map((p) => {
    const h = Math.max(2, Math.round((clamp(p.level) * H) / 100));
    return `<td width="${w}" valign="bottom" style="width:${w};height:${H}px;padding:0 2px;vertical-align:bottom">` +
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${cell("100%", p.low ? C.sable : C.ciel, h)}</tr></table></td>`;
  }).join("");
  const ticks = b.points.map((p) =>
    `<td width="${w}" align="center" style="width:${w};padding:6px 0 0;font-family:${MONO};font-size:9px;line-height:12px;color:${C.ciel};white-space:nowrap">${p.tick ? esc(p.tick) : "&nbsp;"}</td>`).join("");
  const inner =
    `<div style="margin:0 0 10px;text-align:right;font-family:${SERIF};font-size:20px;line-height:24px;color:${C.coton}">${esc(b.callout)}</div>` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid ${C.ciel}"><tr>${cols}</tr></table>` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${ticks}</tr></table>` +
    `<div style="margin:12px 0 0;font-family:${MONO};font-size:10px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${C.coton}">` +
    b.legend.map((l, i) => `<span style="display:inline-block;white-space:nowrap;margin-right:16px">${square(i ? C.sable : C.ciel)}&nbsp;&nbsp;${esc(l)}</span>`).join("") + `</div>`;
  return dark(b.title, inner, b.note);
}

function etapesHtml(b: Etapes): string {
  const head = b.title ? `<tr><td colspan="2" style="padding:0 0 8px;border-bottom:1px solid ${C.nuit}">${tag(b.title, C.rouille)}</td></tr>` : "";
  const rows = b.items.map((it, i) =>
    `<tr><td valign="top" width="34" style="width:34px;padding:12px 0;border-bottom:1px solid ${C.creme};font-family:${MONO};font-size:12px;line-height:24px;color:${C.marine}">${String(i + 1).padStart(2, "0")}</td>` +
    `<td valign="top" style="padding:12px 0;border-bottom:1px solid ${C.creme};font-family:${SANS};font-size:16px;line-height:24px;color:${C.nuit}">` +
    `${it.title ? `<strong style="font-weight:600">${esc(it.title)}</strong>${it.text ? "<br>" : ""}` : ""}${rich(it.text)}</td></tr>`).join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP}">${head}${rows}</table>`;
}

const encadreHtml = (b: Encadre) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP};background:${C.coton};border:1px solid ${C.creme};border-top:3px solid ${C.ciel}"><tr><td style="padding:16px 18px 18px">` +
  `${tag(b.label, C.marine)}<div style="margin:8px 0 0;font-family:${SANS};font-size:17px;line-height:26px;color:${C.nuit}">${rich(b.text)}</div></td></tr></table>`;

function duelHtml(b: Duel): string {
  const col = (x: Duel["left"], color: string, side: "left" | "right") =>
    `<td valign="top" width="50%" style="width:50%;padding:${side === "left" ? "0 6px 0 0" : "0 0 0 6px"}">` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.coton};border:1px solid ${C.creme};border-top:3px solid ${color}"><tr><td style="padding:14px 14px 8px">` +
    `${tag(x.label, C.marine)}<div style="height:8px;line-height:8px;font-size:0">&nbsp;</div>` +
    x.lines.map((l) => `<div style="margin:0 0 8px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.nuit}">${rich(l)}</div>`).join("") +
    `</td></tr></table></td>`;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP}"><tr>${col(b.left, C.ciel, "left")}${col(b.right, C.sable, "right")}</tr></table>`;
}

function apercuHtml(b: Apercu): string {
  const rows = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">` + b.lines.map((l, i) =>
    `<tr><td valign="top" width="30" style="width:30px;padding:12px 0;${i ? `border-top:1px solid ${C.ligne};` : ""}font-family:${MONO};font-size:12px;line-height:22px;color:${C.ciel}">${String(i + 1).padStart(2, "0")}</td>` +
    `<td valign="top" style="padding:12px 0;${i ? `border-top:1px solid ${C.ligne};` : ""}">${tag(l.tag, C.sable)}` +
    `<div style="margin:3px 0 0;font-family:${SANS};font-size:15px;line-height:22px;color:${C.coton}">${rich(l.text, `color:${C.coton};text-decoration:underline`)}</div></td></tr>`).join("") + `</table>`;
  return dark(b.title, rows, b.note);
}

function calculHtml(b: Calcul): string {
  const row = (label: string, value: string, color: string, top: string, strong = false) =>
    `<tr><td style="${top}padding:9px 0;font-family:${SANS};font-size:15px;line-height:21px;color:${color};${strong ? "font-weight:600" : ""}">${esc(label)}</td>` +
    `<td align="right" style="${top}padding:9px 0 9px 12px;white-space:nowrap;font-family:${SANS};font-size:15px;line-height:21px;color:${color};${strong ? "font-weight:600" : ""}">${esc(value)}</td></tr>`;
  const rows = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">` +
    b.rows.map((r, i) => row(r.label, r.value, C.coton, i ? `border-top:1px solid ${C.ligne};` : "")).join("") +
    row(b.total.label, b.total.value, C.sable, `border-top:1px solid ${C.ciel};`, true) + `</table>`;
  return dark(b.title, rows, b.note);
}

const listHtml = (items: string[]) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px">` + items.map((x) =>
    `<tr><td valign="top" width="22" style="width:22px;padding:5px 0;line-height:24px">${square(C.ciel)}</td>` +
    `<td valign="top" style="padding:5px 0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.nuit}">${rich(x)}</td></tr>`).join("") + `</table>`;

/** Le bouton de rendez-vous, dans un bloc bleu nuit à filet sable (comme le bloc « en parler » des e-books). */
function ctaHtml(b: Cta, href: string): string {
  const button =
    `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="background:${C.ciel};border-radius:4px">` +
    `<a href="${esc(href)}" style="display:inline-block;padding:13px 20px;font-family:${SANS};font-size:15px;line-height:22px;font-weight:600;color:${C.nuit};text-decoration:none">${esc(b.cta)}&nbsp;&nbsp;&#8599;&#xFE0E;</a></td></tr></table>`;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${GAP};background:${C.nuit};border-left:4px solid ${C.sable}"><tr><td style="padding:20px 20px 22px">` +
    tag(b.label ?? "30 minutes en visio · avec un directeur financier", C.ciel) +
    (b.lead ? `<div style="margin:8px 0 0;font-family:${SERIF};font-size:21px;line-height:27px;color:${C.coton}">${esc(b.lead)}</div>` : "") +
    `<div style="height:16px;line-height:16px;font-size:0">&nbsp;</div>${button}</td></tr></table>`;
}

// ── Rendu d'un bloc ──────────────────────────────────────────────────────────────────────────────────────────
export const isCta = (b: Block): b is Cta => typeof b === "object" && "cta" in b;

export function blockHtml(b: Block, booking: string): string {
  if (typeof b === "string") return `<p style="${P}">${rich(b)}</p>`;
  if ("list" in b) return listHtml(b.list);
  if ("cta" in b) return ctaHtml(b, booking);
  if ("chiffre" in b) return chiffreHtml(b.chiffre);
  if ("barres" in b) return barresHtml(b.barres);
  if ("partage" in b) return partageHtml(b.partage);
  if ("courbe" in b) return courbeHtml(b.courbe);
  if ("etapes" in b) return etapesHtml(b.etapes);
  if ("encadre" in b) return encadreHtml(b.encadre);
  if ("duel" in b) return duelHtml(b.duel);
  if ("calcul" in b) return calculHtml(b.calcul);
  return apercuHtml(b.apercu);
}

/** Le même bloc en texte brut (lignes à joindre par des retours à la ligne). */
export function blockText(b: Block, booking: string): string[] {
  if (typeof b === "string") return [bare(b), ""];
  if ("list" in b) return [...b.list.map((x) => `- ${bare(x)}`), ""];
  if ("cta" in b) return [...(b.lead ? [b.lead] : []), `${b.cta} : ${booking}`, ""];
  if ("chiffre" in b) return [`${b.chiffre.value} : ${bare(b.chiffre.label)}`, ""];
  if ("barres" in b) return [`${b.barres.title} :`, ...b.barres.rows.map((r) => `- ${r.label} : ${r.value}`), ...(b.barres.note ? [bare(b.barres.note)] : []), ""];
  if ("partage" in b) return [`${b.partage.title} :`, ...b.partage.parts.map((p) => `- ${p.label} : ${clamp(p.pct)} %`), ...(b.partage.note ? [bare(b.partage.note)] : []), ""];
  if ("courbe" in b) return [`${b.courbe.title} : ${b.courbe.callout}`, ...(b.courbe.note ? [bare(b.courbe.note)] : []), ""];
  if ("etapes" in b) return [...(b.etapes.title ? [`${b.etapes.title} :`] : []), ...b.etapes.items.map((it, i) => `${i + 1}. ${it.title ? `${it.title}${it.text ? " : " : ""}` : ""}${bare(it.text)}`), ""];
  if ("encadre" in b) return [`${b.encadre.label} : ${bare(b.encadre.text)}`, ""];
  if ("duel" in b) return [`${b.duel.left.label} : ${b.duel.left.lines.map(bare).join(" ")}`, `${b.duel.right.label} : ${b.duel.right.lines.map(bare).join(" ")}`, ""];
  if ("calcul" in b) return [`${b.calcul.title} :`, ...b.calcul.rows.map((r) => `- ${r.label} : ${r.value}`), `= ${b.calcul.total.label} : ${b.calcul.total.value}`, ...(b.calcul.note ? [bare(b.calcul.note)] : []), ""];
  return [`${b.apercu.title} :`, ...b.apercu.lines.map((l, i) => `${i + 1}. ${l.tag} : ${bare(l.text)}`), ...(b.apercu.note ? [bare(b.apercu.note)] : []), ""];
}

// ── Document ─────────────────────────────────────────────────────────────────────────────────────────────────
export type Shell = {
  preheader: string;
  /** Étiquette du bandeau (« LES 10 CHIFFRES · 1/5 »). */
  kicker: string;
  /** Titre du bandeau : la partie claire, puis la partie mise en avant (bleu ciel). */
  title: [string, string?];
  hello: string;
  /** Corps déjà rendu (blocs). */
  body: string;
  /** Rappel commun à tous les mails. */
  offer: string;
  signature: readonly [string, string];
  why: string;
  unsubscribe: string;
};

export function sequenceShell(s: Shell): string {
  const [plain, accent] = s.title;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
    `<link href="https://fonts.googleapis.com/css2?family=Chivo+Mono:wght@400;500&amp;family=Instrument+Serif&amp;family=Inter:wght@400;600&amp;display=swap" rel="stylesheet">` +
    `<style>@media (max-width:480px){.dft-px{padding-left:20px!important;padding-right:20px!important}.dft-h1{font-size:29px!important;line-height:33px!important}}</style></head>` +
    `<body style="margin:0;padding:0;background:${C.coton};font-family:${SANS};color:${C.nuit}">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.coton}">${esc(s.preheader)}</div>` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.coton}"><tr><td align="center" style="padding:24px 0">` +
    `<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:${C.carte};border:1px solid ${C.creme}">` +
    // Bandeau : logo et étiquette
    `<tr><td class="dft-px" style="background:${C.nuit};padding:24px 32px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>` +
    `<td valign="middle"><img src="${MAIL_LOGO}" width="118" alt="Daftime" style="display:block;border:0;width:118px;height:auto;color:${C.coton};font-family:${SERIF};font-size:24px;line-height:1"></td>` +
    `<td valign="middle" align="right">${tag(s.kicker, C.ciel)}</td></tr></table></td></tr>` +
    // Bandeau : titre
    `<tr><td class="dft-px" style="background:${C.nuit};padding:30px 32px 30px">` +
    `<div class="dft-h1" style="font-family:${SERIF};font-size:36px;line-height:40px;font-weight:400;color:${C.coton}">${esc(plain)}${accent ? ` <span style="color:${C.ciel}">${esc(accent)}</span>` : ""}</div></td></tr>` +
    `<tr><td height="3" style="height:3px;background:${C.ciel};line-height:3px;font-size:0">&nbsp;</td></tr>` +
    // Corps
    `<tr><td class="dft-px" style="padding:30px 32px 8px"><p style="${P}">${esc(s.hello)}</p>\n${s.body}\n` +
    // Signature
    `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:6px 0 24px"><tr><td style="border-left:3px solid ${C.ciel};padding:2px 0 2px 14px">` +
    `<div style="font-family:${SERIF};font-size:22px;line-height:26px;color:${C.nuit}">${esc(s.signature[0])}</div>` +
    `<div style="margin:3px 0 0;font-family:${MONO};font-size:11px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${C.marine}">${esc(s.signature[1])}</div></td></tr></table>` +
    // Rappel commun
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;background:${C.beige}"><tr><td style="padding:14px 16px">` +
    `${tag("Le dashboard ne vient jamais seul", C.marine)}<div style="margin:6px 0 0;font-family:${SANS};font-size:14px;line-height:21px;color:${C.marine}">${esc(s.offer)}</div></td></tr></table>` +
    `</td></tr>` +
    // Pied
    `<tr><td class="dft-px" style="padding:18px 32px 22px;border-top:1px solid ${C.creme};font-family:${SANS};font-size:12px;line-height:18px;color:${C.marine}">` +
    `${esc(s.why)} <a href="${esc(s.unsubscribe)}" style="${MAIL_LINK}">Ne plus recevoir ces mails</a>.<br>` +
    `<span style="font-family:${MONO};font-size:10px;letter-spacing:1px;text-transform:uppercase">Daftime Advisory · Direction financière externalisée</span></td></tr>` +
    `</table></td></tr></table></body></html>`;
}
