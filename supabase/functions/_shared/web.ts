// Lecture d'un site web public pour ÉTAYER LE CONTEXTE d'un client (onglet Contexte) : page d'accueil et quelques
// pages utiles (à propos, carte, contact…), ramenées à du texte. Partie PURE (URL, HTML → texte, choix des
// liens) testée ; seule fetchSite fait du réseau.

/** Anti-SSRF : uniquement http(s) vers un hôte PUBLIC (pas localhost, IP privées, métadonnées cloud). */
export function isPublicHttpUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return false; // nom à un seul label (intranet)
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local") || host === "metadata.google.internal") return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|::$|fc|fd|fe80:)/i.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  return true;
}

/** Adresse saisie par le conseiller → URL complète (« www.exemple.com » accepté). null si inutilisable. */
export function normalizeUrl(raw: string): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  return isPublicHttpUrl(withProto) ? new URL(withProto).href : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", eacute: "é", egrave: "è", ecirc: "ê", agrave: "à", acirc: "â",
  ccedil: "ç", ocirc: "ô", ucirc: "û", ugrave: "ù", icirc: "î", iuml: "ï", euml: "ë", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", ndash: "–", mdash: "—", euro: "€", deg: "°" };
const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

/** HTML → texte lisible : titre, description, données structurées (schema.org : adresse, horaires, cuisine), puis le corps. */
export function htmlToText(html: string, cap = 12_000): string {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const desc = decode(html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1]
    ?? html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? "").trim();
  const ld = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].replace(/\s+/g, " ").trim()).join("\n").slice(0, 3000);
  const body = decode(html
    .replace(/<(script|style|svg|noscript|template|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean)
    // Les menus et pieds de page se répètent : une ligne déjà vue n'apporte rien.
    .filter((l, i, a) => a.indexOf(l) === i).join("\n");
  return [title ? `TITRE : ${title}` : "", desc ? `DESCRIPTION : ${desc}` : "", ld ? `DONNÉES STRUCTURÉES : ${ld}` : "", body].filter(Boolean).join("\n").slice(0, cap);
}

const USEFUL = /(about|a-propos|apropos|qui-sommes|histoire|story|concept|philosoph|menu|carte|cuisine|contact|reserv|book|restaurant|chef|team|equipe|infos?\b|horaire|hours|privat|groupe|event|press|presse|find-us|location|acces)/i;
const SKIP = /\.(jpe?g|png|gif|webp|svg|pdf|zip|mp4|css|js|ico|xml)(\?|$)|^(mailto|tel|javascript):|#|\/(cart|panier|checkout|login|account|compte|wp-admin|wp-json|feed|tag|category)\b|(mentions|legal|privacy|cookies|cgv|terms)/i;

/** Pages internes à lire en plus de l'accueil : même site, utiles au contexte, sans doublon. */
export function pickLinks(html: string, baseUrl: string, max = 4): string[] {
  const base = new URL(baseUrl);
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].trim(), text = m[2].replace(/<[^>]+>/g, " ");
    if (!href || SKIP.test(href)) continue;
    let u: URL;
    try { u = new URL(href, base); } catch { continue; }
    if (u.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
    u.hash = ""; u.search = "";
    const key = u.href.replace(/\/$/, "");
    if (key === base.href.replace(/\/$/, "") || key === base.origin) continue;
    if (!USEFUL.test(u.pathname) && !USEFUL.test(text)) continue;
    if (!out.includes(key)) out.push(key);
    if (out.length >= max) break;
  }
  return out;
}

export interface SitePage { url: string; text: string }
const UA = "Mozilla/5.0 (compatible; DaftimeBot/1.0)";
async function fetchHtml(url: string, ms: number): Promise<{ html: string; url: string } | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
    if (!r.ok || !isPublicHttpUrl(r.url || url)) return null;
    if (!/html|text/i.test(r.headers.get("content-type") ?? "html")) return null;
    return { html: (await r.text()).slice(0, 600_000), url: r.url || url };
  } catch { return null; }
}

/** Accueil + jusqu'à 4 pages utiles. Tableau vide si le site ne répond pas. */
export async function fetchSite(rawUrl: string): Promise<SitePage[]> {
  const url = normalizeUrl(rawUrl);
  if (!url) return [];
  const home = await fetchHtml(url, 10_000);
  if (!home) return [];
  const pages: SitePage[] = [{ url: home.url, text: htmlToText(home.html) }];
  const more = await Promise.all(pickLinks(home.html, home.url).map((l) => fetchHtml(l, 8_000)));
  for (const p of more) if (p && !pages.some((x) => x.url === p.url)) pages.push({ url: p.url, text: htmlToText(p.html, 8_000) });
  return pages.filter((p) => p.text.length > 40);
}
