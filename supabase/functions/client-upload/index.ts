// client-upload — dépôt de documents SANS COMPTE par le lien d'un dossier (phase 59) : page publique /depot/<jeton>.
// Publique (verify_jwt = false). La sécurité repose sur le jeton du lien (client_upload_links, 32+ caractères
// aléatoires, révocable) : il ne donne QUE la liste des données attendues du dossier et le droit d'y déposer.
// Le navigateur ne lit ni ne liste aucun fichier ; il reçoit une adresse de dépôt signée par fichier, à un chemin
// choisi ici (dossier/mois/nom), sans écrasement.
//
// Body { action: 'info', token }
//   → { ok, name, items: [{ id, grp, label, note, required, status, redo_reason }] }   (status a_refaire : phase 65)
// Body { action: 'start', token, files: [{ name, size, type, item_id? }] }
//   → { ok, uploads: [{ index, url, path }] }
// Body { action: 'complete', token, files: [{ path, name, item_id? }] }
//   → { ok, received }        fichiers inscrits au dossier ; l'élément choisi passe « reçu »

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { extOf, freeFileName, postponeAfterUpload, RECEIVABLE, UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES, UPLOAD_MAX_FILES } from "../_shared/docRequests.ts";
import { safeFileName, trialPeriod } from "../_shared/trialRules.ts";

const BUCKET = "client-files";
const MAX_PER_DAY = 100;    // fichiers déposés par lien et par jour, tous dépôts confondus
const GENERIC = "Lien invalide ou expiré.";
const cors = {
  "Access-Control-Allow-Origin": "*", // aucune session ni cookie : le jeton du lien suffit
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
type Row = Record<string, unknown>;

async function linkOf(admin: SupabaseClient, token: string) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return null;
  const { data } = await admin.from("client_upload_links").select("client_id, revoked_at, next_remind_at, clients(name)").eq("token", token).maybeSingle();
  if (!data || data.revoked_at) return null;
  return data as unknown as { client_id: string; next_remind_at: string | null; clients: { name: string } | null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: GENERIC }, 405);
  try {
    const body = await req.json().catch(() => null) as Row | null;
    if (!body || typeof body !== "object") return json({ error: GENERIC }, 400);
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const link = await linkOf(admin, clean(body.token, 80));
    if (!link) return json({ error: GENERIC }, 404);
    const client_id = link.client_id;
    const period = trialPeriod();

    if (body.action === "info") {
      const { data: items } = await admin.from("client_doc_requests").select("id, grp, label, note, required, status, redo_reason")
        .eq("client_id", client_id).order("position").order("created_at");
      return json({ ok: true, name: link.clients?.name ?? "", items: items ?? [] });
    }

    if (body.action === "start") {
      const raw = Array.isArray(body.files) ? (body.files as Row[]) : [];
      if (!raw.length || raw.length > UPLOAD_MAX_FILES) return json({ error: `Entre 1 et ${UPLOAD_MAX_FILES} fichiers par envoi.` }, 400);
      const since = new Date(Date.now() - 864e5).toISOString();
      const { count } = await admin.from("files").select("id", { count: "exact", head: true }).eq("client_id", client_id).is("uploaded_by", null).gte("created_at", since);
      if ((count ?? 0) + raw.length > MAX_PER_DAY) return json({ error: "Trop de fichiers déposés aujourd'hui. Réessayez demain ou écrivez-nous." }, 429);
      const { data: objs } = await admin.storage.from(BUCKET).list(`${client_id}/${period}`, { limit: 1000 });
      const taken = new Set((objs ?? []).map((o) => o.name));
      const uploads: { index: number; url: string; path: string }[] = [];
      for (let index = 0; index < raw.length; index++) {
        const f = raw[index];
        const name = safeFileName(clean(f.name, 180));
        const size = Number(f.size);
        if (!name || !UPLOAD_EXTENSIONS.includes(extOf(name))) return json({ error: `Type de fichier non accepté : ${name || "sans nom"}.` }, 400);
        if (!Number.isFinite(size) || size <= 0 || size > UPLOAD_MAX_BYTES) return json({ error: `Fichier trop lourd (50 Mo au plus) : ${name}.` }, 400);
        const stored = freeFileName(name, taken);
        taken.add(stored);
        const path = `${client_id}/${period}/${stored}`;
        const { data: signed, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
        if (error || !signed?.signedUrl) { console.error("client-upload sign:", error); return json({ error: "Dépôt indisponible pour le moment, réessayez." }, 500); }
        uploads.push({ index, url: signed.signedUrl, path });
      }
      return json({ ok: true, uploads });
    }

    if (body.action === "complete") {
      const raw = Array.isArray(body.files) ? (body.files as Row[]).slice(0, UPLOAD_MAX_FILES) : [];
      const prefix = `${client_id}/${period}/`;
      const { data: objs } = await admin.storage.from(BUCKET).list(`${client_id}/${period}`, { limit: 1000 });
      const present = new Set((objs ?? []).map((o) => `${prefix}${o.name}`));
      const { data: items } = await admin.from("client_doc_requests").select("id").eq("client_id", client_id);
      const itemIds = new Set(((items ?? []) as Row[]).map((r) => String(r.id)));
      let received = 0;
      const ticked = new Set<string>();
      for (const f of raw) {
        const path = clean(f.path, 400);
        // Seuls les chemins de CE dossier et de CE mois, réellement présents dans le stockage, sont inscrits.
        if (!path.startsWith(prefix) || path.slice(prefix.length).includes("/") || !present.has(path)) continue;
        const { data: exists } = await admin.from("files").select("id").eq("client_id", client_id).eq("storage_path", path).maybeSingle();
        if (!exists) {
          const { error } = await admin.from("files").insert({
            client_id, period, original_name: clean(f.name, 180) || path.slice(prefix.length), storage_path: path, status: "uploaded", uploaded_by: null,
          });
          if (error) { console.error("client-upload files:", error.message); continue; }
          received++;
        }
        const item = clean(f.item_id, 40);
        if (item && itemIds.has(item)) ticked.add(item);
      }
      if (ticked.size) {
        await admin.from("client_doc_requests").update({ status: "recu", received_via: "lien", redo_reason: null }).in("id", [...ticked]).in("status", RECEIVABLE);
      }
      if (received) {
        await admin.from("client_upload_links").update({
          last_upload_at: new Date().toISOString(), next_remind_at: postponeAfterUpload(link.next_remind_at),
        }).eq("client_id", client_id);
        const { data: leads } = await admin.from("leads").select("id").eq("client_id", client_id);
        for (const l of (leads ?? []) as Row[]) {
          await admin.from("lead_events").insert({ lead_id: l.id, kind: "documents", detail: `${received} fichier(s) reçu(s) par le lien de dépôt` });
          await admin.from("leads").update({ last_event_at: new Date().toISOString() }).eq("id", l.id);
        }
      }
      return json({ ok: true, received });
    }

    return json({ error: GENERIC }, 400);
  } catch (e) {
    console.error("client-upload:", e);
    return json({ error: "Dépôt indisponible pour le moment, réessayez." }, 500);
  }
});
