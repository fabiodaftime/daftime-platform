// prospect-intake — envoi de documents par un PROSPECT depuis une landing publicitaire (/restauration).
// Publique : appelée sans session ni clé (déployer avec verify_jwt = false). La sécurité repose sur :
//   - une validation stricte (longueurs, e-mail, nombre / taille / extension des fichiers) ;
//   - un champ piège pour les robots et une limite d'envois par connexion (IP hachée) et par jour ;
//   - un bucket PRIVÉ : le navigateur ne reçoit que des adresses de dépôt signées, une par fichier,
//     à un chemin choisi par la fonction ; il ne peut ni lire ni lister quoi que ce soit ;
//   - un jeton par envoi (stocké haché) pour clore SON envoi, et seulement le sien.
//
// Body { action: 'start', name, establishment, email, kind?, city?, whatsapp?, message?, page?, variant?, utm?,
//        website? (piège), files: [{ name, size, type }] }
//   → { ok, id, secret, uploads: [{ index, url }] }
// Body { action: 'complete', id, secret, uploaded: number[] }
//   → { ok }
//
// Notification : si le secret PROSPECT_NOTIFY_WEBHOOK est défini, un résumé JSON (sans fichier) y est
// POSTé quand la demande est complète (ex. un webhook Make qui envoie un e-mail ou un WhatsApp).
// Dossier essai (phase 58) : une demande close avec au moins un fichier crée tout de suite le dossier du prospect,
// avec ses fichiers, pour préparer son dashboard test (_shared/trial.ts). En tâche de fond : le prospect n'attend pas,
// et un échec n'empêche jamais son envoi (l'équipe peut relancer depuis sa fiche).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { ensureTrialForSubmission } from "../_shared/trial.ts";

const BUCKET = "prospect-uploads";
const MAX_FILES = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const EXTENSIONS = new Set(["pdf", "xls", "xlsx", "xlsm", "csv", "txt", "xml", "doc", "docx", "jpg", "jpeg", "png", "heic", "webp"]);
const MAX_PER_IP_PER_HOUR = 5;
const MAX_PER_DAY = 200;

const cors = {
  "Access-Control-Allow-Origin": "*", // aucune session ni cookie en jeu : la fonction est publique par nature
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
/** Travail après la réponse (le runtime attend sa fin) ; ses erreurs sont journalisées, jamais renvoyées. */
function background(job: Promise<unknown>) {
  const p = job.catch((e) => console.error("prospect-intake (dossier essai) :", e instanceof Error ? e.message : e));
  const ER = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (ER && typeof ER.waitUntil === "function") ER.waitUntil(p);
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
/** Nom de fichier sûr pour un chemin de stockage : ASCII, sans séparateur, extension conservée. */
const safeName = (name: string) => {
  const ext = extOf(name);
  const base = name.slice(0, name.length - (ext ? ext.length + 1 : 0))
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80) || "document";
  return ext ? `${base}.${ext}` : base;
};

const GENERIC = "L’envoi n’a pas abouti. Réessaie dans une minute, ou écris-nous par e-mail.";

type FileMeta = { index: number; name: string; size: number; type: string; path: string; uploaded: boolean };

async function notify(row: Record<string, unknown>, files: FileMeta[]) {
  const hook = Deno.env.get("PROSPECT_NOTIFY_WEBHOOK");
  if (!hook) return;
  try {
    await fetch(hook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "prospect_submission",
        id: row.id, page: row.page, variant: row.variant, created_at: row.created_at,
        name: row.name, establishment: row.establishment, kind: row.kind, city: row.city,
        email: row.email, whatsapp: row.whatsapp, message: row.message,
        files: files.filter((f) => f.uploaded).map((f) => ({ name: f.name, size: f.size })),
        files_expected: files.length,
        admin_url: "https://www.daftime-advisory-platform.com/admin/prospects",
      }),
    });
  } catch (e) {
    console.error("prospect-intake notify:", e); // la demande est enregistrée : une notification ratée ne doit pas la faire échouer
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return json({ error: GENERIC }, 400);
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ─────────────────────────────────────────────────────────── complete ──
    if (body.action === "complete") {
      const id = clean(body.id, 40), secret = clean(body.secret, 80);
      if (!/^[0-9a-f-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{30,80}$/.test(secret)) return json({ error: GENERIC }, 400);
      const { data: row } = await admin.from("prospect_submissions").select("*").eq("id", id).maybeSingle();
      if (!row || row.secret_hash !== (await sha256(secret))) return json({ error: GENERIC }, 400);
      if (row.status !== "pending") return json({ ok: true }); // déjà clos : idempotent

      // On ne croit pas le navigateur sur parole : ce qui compte, c'est ce qui est réellement dans le bucket.
      const { data: objects } = await admin.storage.from(BUCKET).list(id, { limit: 100 });
      const present = new Set((objects ?? []).map((o) => `${id}/${o.name}`));
      const files = ((row.files as FileMeta[]) ?? []).map((f) => ({ ...f, uploaded: present.has(f.path) }));
      const { data: closed } = await admin.from("prospect_submissions")
        .update({ status: "received", completed_at: new Date().toISOString(), files })
        .eq("id", id).eq("status", "pending").select("id");
      if (closed?.length) {
        await notify(row, files);
        if (files.some((f) => f.uploaded)) background(ensureTrialForSubmission(admin, id));
      }
      return json({ ok: true });
    }

    // ────────────────────────────────────────────────────────────── start ──
    if (body.action !== "start") return json({ error: GENERIC }, 400);

    // Champ piège rempli → robot : on répond comme si tout allait bien, sans rien enregistrer.
    if (clean(body.website, 200)) return json({ ok: true, id: crypto.randomUUID(), secret: "", uploads: [] });

    const name = clean(body.name, 120), establishment = clean(body.establishment, 160), email = clean(body.email, 160).toLowerCase();
    if (name.length < 2 || establishment.length < 2) return json({ error: "Remplis ton nom et ton établissement." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "Cet e-mail ne semble pas valide." }, 400);

    const rawFiles = Array.isArray(body.files) ? (body.files as Record<string, unknown>[]) : [];
    if (rawFiles.length > MAX_FILES) return json({ error: `${MAX_FILES} fichiers au plus par envoi.` }, 400);
    for (const f of rawFiles) {
      const fname = clean(f?.name, 200), size = Number(f?.size);
      if (!fname || !EXTENSIONS.has(extOf(fname))) return json({ error: `« ${fname || "fichier"} » : format non accepté.` }, 400);
      if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE_BYTES) return json({ error: `« ${fname} » dépasse 25 Mo.` }, 400);
    }

    // Limites d'envois : par connexion sur une heure, et plafond global sur 24 h (garde-fou anti-abus).
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "inconnue";
    const ipHash = await sha256(`prospect-intake:${ip}`);
    const hourAgo = new Date(Date.now() - 3600_000).toISOString(), dayAgo = new Date(Date.now() - 86400_000).toISOString();
    const [{ count: perIp }, { count: perDay }] = await Promise.all([
      admin.from("prospect_submissions").select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", hourAgo),
      admin.from("prospect_submissions").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
    ]);
    if ((perIp ?? 0) >= MAX_PER_IP_PER_HOUR || (perDay ?? 0) >= MAX_PER_DAY) {
      return json({ error: "Trop d’envois depuis cette connexion. Réessaie plus tard, ou écris-nous par e-mail." }, 429);
    }

    const id = crypto.randomUUID();
    const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const files: FileMeta[] = rawFiles.map((f, index) => {
      const fname = clean(f.name, 200);
      return { index, name: fname, size: Number(f.size), type: clean(f.type, 100), path: `${id}/${String(index + 1).padStart(2, "0")}-${safeName(fname)}`, uploaded: false };
    });
    const utm: Record<string, string> = {};
    if (body.utm && typeof body.utm === "object") {
      for (const [k, v] of Object.entries(body.utm as Record<string, unknown>).slice(0, 8)) {
        if (/^utm_[a-z]{1,12}$/.test(k)) utm[k] = clean(v, 120);
      }
    }
    const row = {
      id,
      status: files.length ? "pending" : "received",
      completed_at: files.length ? null : new Date().toISOString(),
      page: clean(body.page, 40) || "restauration",
      variant: clean(body.variant, 8) || null,
      utm, name, establishment, email,
      kind: clean(body.kind, 60) || null,
      city: clean(body.city, 80) || null,
      whatsapp: clean(body.whatsapp, 40) || null,
      message: clean(body.message, 2000) || null,
      files,
      secret_hash: await sha256(secret),
      ip_hash: ipHash,
      user_agent: clean(req.headers.get("user-agent"), 300) || null,
    };
    const { data: inserted, error: insErr } = await admin.from("prospect_submissions").insert(row).select("*").single();
    if (insErr || !inserted) { console.error("prospect-intake insert:", insErr); return json({ error: GENERIC }, 500); }

    // Une adresse de dépôt signée par fichier (valable 2 h, un seul chemin, pas d'écrasement).
    const uploads: { index: number; url: string }[] = [];
    for (const f of files) {
      const { data: signed, error: signErr } = await admin.storage.from(BUCKET).createSignedUploadUrl(f.path);
      if (signErr || !signed?.signedUrl) { console.error("prospect-intake sign:", signErr); continue; }
      uploads.push({ index: f.index, url: signed.signedUrl });
    }

    if (!files.length) await notify(inserted, []); // demande sans fichier : complète dès maintenant
    return json({ ok: true, id, secret, uploads });
  } catch (e) {
    console.error("prospect-intake:", e);
    return json({ error: GENERIC }, 500);
  }
});
