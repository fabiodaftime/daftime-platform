// Fichier SAF-T téléchargé chez un éditeur (octets) → texte XML. Les éditeurs ne documentent pas toujours le format :
// XML simple, archive ZIP, GZIP ou UTF-16 sont lus. Sinon, on dit ce qui a été reçu (nature et taille, jamais le
// contenu : il porte des données de clients) pour pouvoir corriger sans deviner.
import { decodeXml, isSaftPt } from "./saftPt.ts";

export type SaftFile = { xml: string } | { recu: string };
const MAX = 200_000_000; // au-delà, la fonction n'aurait pas la mémoire de l'ouvrir

async function inflate(bytes: Uint8Array, format: "gzip" | "deflate-raw"): Promise<Uint8Array> {
  const d = new DecompressionStream(format), w = d.writable.getWriter();
  // Écriture et lecture en parallèle ; une archive abîmée fait échouer les deux, l'erreur est rendue par la lecture.
  const sent = w.write(bytes as BufferSource).then(() => w.close()).catch(() => undefined);
  const out = new Uint8Array(await new Response(d.readable as ReadableStream).arrayBuffer());
  await sent;
  return out;
}

/** Fichiers XML d'une archive ZIP, ou la raison pour laquelle on ne peut pas l'ouvrir. */
async function unzipXml(b: Uint8Array): Promise<Uint8Array[] | string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  for (const stop = Math.max(0, end - 65_535); end >= stop && v.getUint32(end, true) !== 0x06054b50;) end--;
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) return "une archive ZIP incomplète";
  const out: Uint8Array[] = [];
  for (let n = v.getUint16(end + 10, true), i = v.getUint32(end + 16, true); n > 0; n--) {
    if (i + 46 > b.length || v.getUint32(i, true) !== 0x02014b50) return "une archive ZIP illisible";
    const flags = v.getUint16(i + 8, true), method = v.getUint16(i + 10, true), packed = v.getUint32(i + 20, true), size = v.getUint32(i + 24, true);
    const nameLen = v.getUint16(i + 28, true), at = v.getUint32(i + 42, true);
    const name = new TextDecoder().decode(b.subarray(i + 46, i + 46 + nameLen));
    i += 46 + nameLen + v.getUint16(i + 30, true) + v.getUint16(i + 32, true);
    if (!/\.xml$/i.test(name) || /(^|\/)(__MACOSX\/|\._)/.test(name)) continue;
    if (flags & 1) return "une archive ZIP protégée par un mot de passe";
    if (size > MAX) return "une archive ZIP trop volumineuse";
    if ((method !== 0 && method !== 8) || at + 30 > b.length) return "une archive ZIP illisible";
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = b.subarray(from, from + packed);
    out.push(method === 8 ? await inflate(data, "deflate-raw") : data);
  }
  return out.length ? out : "une archive ZIP sans fichier XML";
}

const text = (b: Uint8Array): string =>
  b[0] === 0xff && b[1] === 0xfe ? new TextDecoder("utf-16le").decode(b) : b[0] === 0xfe && b[1] === 0xff ? new TextDecoder("utf-16be").decode(b) : decodeXml(b);

/** Nature d'un texte qui n'est pas un SAF-T (PT). Pour un XML : sa balise racine et son espace de noms, rien d'autre. */
function nature(s: string): string {
  const head = s.slice(0, 6000).trimStart();
  if (!head) return "un fichier vide";
  if (head.startsWith("%PDF")) return "un PDF";
  if (/^(<!doctype html|<html)/i.test(head)) return "une page web";
  if (/^[[{]/.test(head)) return "du JSON";
  const root = head.startsWith("<") ? /<([A-Za-z][\w:.-]{0,60})([^>]*)/.exec(head) : null;
  if (!root) return "un format inconnu";
  const ns = /xmlns(?::[\w-]+)?\s*=\s*["']([^"']{1,100})["']/.exec(root[2])?.[1];
  return `un XML « ${root[1]} »${ns ? ` (${ns})` : ""}`;
}

export async function openSaft(bytes: Uint8Array): Promise<SaftFile> {
  const ko = `${Math.max(1, Math.round(bytes.length / 1024))} Ko`;
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b, gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  let files: Uint8Array[] | string;
  try { files = zip ? await unzipXml(bytes) : gz ? [await inflate(bytes, "gzip")] : [bytes]; }
  catch { files = `une archive ${zip ? "ZIP" : "GZIP"} abîmée`; }
  if (typeof files === "string") return { recu: `${files}, ${ko}` };
  const texts = files.map(text), good = texts.filter(isSaftPt);
  if (good.length === 1) return { xml: good[0] };
  // Plusieurs SAF-T pour un même mois : n'en prendre qu'un donnerait un CA partiel.
  if (good.length > 1) return { recu: `une archive de ${good.length} fichiers SAF-T, ${ko}` };
  return { recu: `${nature(texts[0])}${zip ? " dans une archive ZIP" : gz ? " dans une archive GZIP" : ""}, ${ko}` };
}
