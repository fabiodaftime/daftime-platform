// call-intake — fait entrer une transcription de call dans la plateforme (phase 57), sans personne devant l'écran.
// Appelée par Zapier (déclencheur Plaud « transcription prête » → Webhooks by Zapier), ou par tout outil capable
// d'envoyer un POST. Publique côté réseau (verify_jwt = false) mais protégée par le jeton PERSONNEL du membre de
// l'équipe qui a fait le call (en-tête `x-call-token` ou paramètre `?token=`), comparé à son SHA-256
// (staff_intake_tokens). Le jeton dit qui a fait le call.
//
// Corps (JSON ou formulaire), champs reconnus sous plusieurs noms :
//   id | file_id | recording_id                 identifiant chez la source (un même call n'entre qu'une fois)
//   title | name | file_name                     intitulé (souvent celui de l'agenda : sert à trouver le dossier)
//   start_time | started_at | start_at | created_at   début du call
//   duration | duration_ms                       durée
//   transcript | transcription | content | text  la transcription : texte, ou liste de répliques {speaker, content, start_time}
//   summary | ai_summary                         résumé de la source (gardé à titre indicatif)
//   client_id                                    facultatif : dossier imposé
//
// Le call est rattaché au dossier (rendez-vous cal.com, prospect nommé, nom du dossier dans le titre), puis analysé
// en tâche de fond. Sinon il attend dans « Calls à classer ».

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { analyzeInBackground, kindFor, matchCall } from "../_shared/callAnalysis.ts";
import { toSeconds, transcriptText } from "../_shared/calls.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const str = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
const first = (o: Record<string, unknown>, keys: string[]) => keys.map((k) => o[k]).find((v) => v != null && v !== "");

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ───────────────────────────────────────────────────────────── jeton ──
    const token = req.headers.get("x-call-token") ?? new URL(req.url).searchParams.get("token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const { data: owner } = await admin.from("staff_intake_tokens").select("user_id").eq("token_sha256", await sha256(token)).maybeSingle();
    if (!owner) return json({ error: "Non autorisé." }, 401);
    const recorded_by = String(owner.user_id);

    // ────────────────────────────────────────────────────────────── corps ──
    const type = req.headers.get("content-type") ?? "";
    let raw: Record<string, unknown> = {};
    if (type.includes("application/json")) raw = ((await req.json().catch(() => null)) as Record<string, unknown>) ?? {};
    else raw = Object.fromEntries(new URLSearchParams(await req.text()));
    if (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)) raw = { ...(raw.data as Record<string, unknown>), ...raw };

    const transcript = transcriptText(first(raw, ["transcript", "transcription", "utterances", "segments", "content", "text"]));
    if (transcript.length < 200) return json({ error: "Transcription absente ou trop courte : rien n'est enregistré." }, 400);

    const external_id = str(first(raw, ["id", "file_id", "recording_id", "fileId"]), 200) || null;
    const title = str(first(raw, ["title", "name", "file_name", "filename"]), 300) || null;
    const startRaw = str(first(raw, ["start_time", "started_at", "start_at", "startTime", "created_at", "date"]), 60);
    const startD = startRaw ? new Date(/^\d{10,13}$/.test(startRaw) ? Number(startRaw) * (startRaw.length === 10 ? 1000 : 1) : startRaw) : null;
    const started_at = startD && !Number.isNaN(startD.getTime()) ? startD.toISOString() : null;
    const durRaw = first(raw, ["duration", "duration_ms", "duration_s"]);
    const duration_s = durRaw != null ? toSeconds(typeof durRaw === "string" && /^\d+$/.test(durRaw) ? Number(durRaw) : durRaw) : null;
    const summary = str(first(raw, ["summary", "ai_summary", "note"]), 20_000) || null;

    // Un même call déjà reçu : on ne le recrée pas (Zapier peut renvoyer, Plaud peut retranscrire).
    if (external_id) {
      const { data: dup } = await admin.from("client_calls").select("id, status").eq("source", "plaud").eq("external_id", external_id).maybeSingle();
      if (dup) return json({ ok: true, call_id: dup.id, status: dup.status, duplicate: true });
    }

    // ──────────────────────────────────────────────────────── rattachement ──
    const forced = str(raw.client_id, 60);
    let client_id: string | null = null, lead_id: string | null = null, match_by: string | null = null;
    if (/^[0-9a-f-]{36}$/i.test(forced)) {
      const { data: c } = await admin.from("clients").select("id").eq("id", forced).maybeSingle();
      if (c) { client_id = forced; match_by = "manuel"; }
    }
    let candidates: string[] = [];
    if (!client_id) ({ client_id, lead_id, match_by, candidates } = await matchCall(admin, { title, started_at, recorded_by }));
    const kind = client_id ? await kindFor(admin, client_id, title ?? "") : null;

    const { data: call, error } = await admin.from("client_calls").insert({
      source: "plaud", external_id, recorded_by, title, started_at, duration_s, transcript, summary,
      client_id, lead_id, match_by, kind, status: client_id ? "en_attente" : "a_classer",
      analysis: candidates.length ? { candidates } : {},
    }).select("id, status").single();
    if (error) throw error;

    if (client_id) analyzeInBackground(admin, call.id);
    return json({ ok: true, call_id: call.id, status: call.status, client_id, kind });
  } catch (e) {
    console.error("call-intake:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
