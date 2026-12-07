// client-upload — dépôt de documents SANS COMPTE par le lien d'un dossier (phase 59) : page publique /depot/<jeton>.
// Publique (verify_jwt = false). La sécurité repose sur le jeton du lien (client_upload_links, 32+ caractères
// aléatoires, révocable) : il ne donne QUE la liste des données attendues du dossier et le droit d'y déposer.
// Le navigateur ne lit ni ne liste aucun fichier ; il reçoit une adresse de dépôt signée par fichier, à un chemin
// choisi ici (dossier/mois/nom), sans écrasement.
//
// Body { action: 'info', token }
//   → { ok, name, items: [{ id, grp, label, note, required, status, redo_reason }] }   (status a_refaire : phase 66)
// Body { action: 'start', token, files: [{ name, size, type, item_id?, period? }] }
//   → { ok, uploads: [{ index, url, path, period, by }] }
// Body { action: 'complete', token, files: [{ path, name, item_id? }] }
//   → { ok, received, placed: [{ name, period, by }] }   fichiers inscrits au dossier ; l'élément choisi passe « reçu »
//
// Mois d'une pièce (constat C11) : il suit la pièce, plus le « mois précédent » pour tout. Choix du client (`period`,
// facultatif), sinon les dates écrites dans le fichier (CSV, TXT : lues à la fin du dépôt, le fichier change alors de
// mois s'il le faut), sinon le nom du fichier, sinon le dernier mois clos — signalé à l'équipe dans la note du fichier
// (« à vérifier »). Règles pures dans _shared/trialRules.ts (pieceMonth, contentMonth).

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { extOf, freeFileName, postponeAfterUpload, RECEIVABLE, UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES, UPLOAD_MAX_FILES } from "../_shared/docRequests.ts";
import { acceptedMonth, contentMonth, monthLabelFr, nameMonth, pieceMonth, safeFileName, type MonthSource } from "../_shared/trialRules.ts";

const BUCKET = "client-files";
const MAX_PER_DAY = 100;    // fichiers déposés par lien et par jour, tous dépôts confondus
const READ_MAX = 5 * 1024 * 1024; // CSV / TXT lus pour leurs dates jusqu'à 5 Mo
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
    const now = new Date();
    // Noms déjà pris dans un dossier de mois du stockage (un appel par mois, gardé le temps de la requête).
    const folders = new Map<string, Set<string>>();
    const namesIn = async (period: string) => {
      if (!folders.has(period)) {
        const { data: objs } = await admin.storage.from(BUCKET).list(`${client_id}/${period}`, { limit: 1000 });
        folders.set(period, new Set((objs ?? []).map((o) => o.name)));
      }
      return folders.get(period)!;
    };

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
      const uploads: { index: number; url: string; path: string; period: string; by: MonthSource }[] = [];
      for (let index = 0; index < raw.length; index++) {
        const f = raw[index];
        const name = safeFileName(clean(f.name, 180));
        const size = Number(f.size);
        if (!name || !UPLOAD_EXTENSIONS.includes(extOf(name))) return json({ error: `Type de fichier non accepté : ${name || "sans nom"}.` }, 400);
        if (!Number.isFinite(size) || size <= 0 || size > UPLOAD_MAX_BYTES) return json({ error: `Fichier trop lourd (50 Mo au plus) : ${name}.` }, 400);
        // Mois de la pièce : choix du client, sinon nom du fichier, sinon dernier mois clos (les dates du contenu sont
        // lues à la fin du dépôt).
        const { period, by } = pieceMonth(clean(f.name, 180), f.period, now);
        const taken = await namesIn(period);
        const stored = freeFileName(name, taken);
        taken.add(stored);
        const path = `${client_id}/${period}/${stored}`;
        const { data: signed, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
        if (error || !signed?.signedUrl) { console.error("client-upload sign:", error); return json({ error: "Dépôt indisponible pour le moment, réessayez." }, 500); }
        uploads.push({ index, url: signed.signedUrl, path, period, by });
      }
      return json({ ok: true, uploads });
    }

    if (body.action === "complete") {
      const raw = Array.isArray(body.files) ? (body.files as Row[]).slice(0, UPLOAD_MAX_FILES) : [];
      // Objets présents (nom → taille) d'un dossier de mois.
      const sizes = new Map<string, Map<string, number>>();
      const presentIn = async (period: string) => {
        if (!sizes.has(period)) {
          const { data: objs } = await admin.storage.from(BUCKET).list(`${client_id}/${period}`, { limit: 1000 });
          sizes.set(period, new Map((objs ?? []).map((o) => [o.name, Number((o.metadata as { size?: number } | null)?.size ?? 0)])));
        }
        return sizes.get(period)!;
      };
      const placed: { name: string; period: string; by: MonthSource }[] = [];
      const { data: items } = await admin.from("client_doc_requests").select("id").eq("client_id", client_id);
      const itemIds = new Set(((items ?? []) as Row[]).map((r) => String(r.id)));
      let received = 0;
      const ticked = new Set<string>();
      for (const f of raw) {
        let path = clean(f.path, 400);
        // Seuls les chemins de CE dossier, dans un dossier de mois admis, réellement présents dans le stockage, sont inscrits.
        const parts = path.split("/");
        if (parts.length !== 3 || parts[0] !== client_id || !parts[2]) continue;
        let period = parts[1];
        if (acceptedMonth(period, now) !== period) continue;
        const here = await presentIn(period);
        if (!here.has(parts[2])) continue;
        const original = clean(f.name, 180) || parts[2];
        const { data: exists } = await admin.from("files").select("id").eq("client_id", client_id).eq("storage_path", path).maybeSingle();
        if (!exists) {
          // Comment le mois a été trouvé. Un dossier de mois autre que celui que donnent le nom ou le défaut = choix du client.
          const guess = pieceMonth(original, null, now);
          let by: MonthSource = guess.period === period ? guess.by : "choix";
          let note: string | null = null;
          // Fichier texte : ses dates priment sur le nom et le défaut (un export du 3 déc. contient novembre).
          const ext = extOf(parts[2]);
          if (by !== "choix" && (ext === "csv" || ext === "txt") && (here.get(parts[2]) ?? 0) <= READ_MAX) {
            const { data: blob } = await admin.storage.from(BUCKET).download(path);
            const inside = blob ? contentMonth(await blob.text(), now) : null;
            if (inside && inside !== period) {
              const target = await presentIn(inside);
              const stored = freeFileName(parts[2], target.keys());
              const to = `${client_id}/${inside}/${stored}`;
              const { error: me } = await admin.storage.from(BUCKET).move(path, to);
              if (!me) {
                here.delete(parts[2]); target.set(stored, 0);
                const named = nameMonth(original, now);
                note = named ? `Le nom du fichier indique ${monthLabelFr(named)}, ses dates ${monthLabelFr(inside)} : rangé en ${monthLabelFr(inside)}.`
                  : `Mois lu dans les dates du fichier : ${monthLabelFr(inside)}.`;
                path = to; period = inside; by = "contenu";
              } else console.error("client-upload move:", me.message);
            } else if (inside) by = "contenu";
          }
          if (by === "défaut") note = `Mois introuvable (ni choisi, ni dans le nom, ni dans les dates du fichier) : rangé en ${monthLabelFr(period)} par défaut, à vérifier.`;
          const { error } = await admin.from("files").insert({
            client_id, period, original_name: original, storage_path: path, status: "uploaded", uploaded_by: null, doc_note: note,
          });
          if (error) { console.error("client-upload files:", error.message); continue; }
          received++;
          placed.push({ name: original, period, by });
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
      return json({ ok: true, received, placed });
    }

    return json({ error: GENERIC }, 400);
  } catch (e) {
    console.error("client-upload:", e);
    return json({ error: "Dépôt indisponible pour le moment, réessayez." }, 500);
  }
});
