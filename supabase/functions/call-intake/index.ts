// call-intake — fait entrer une transcription de call dans la plateforme (phase 57), sans personne devant l'écran.
// Deux sources :
//   - Google Meet (la plupart des calls) : le script Google Apps installé par chaque membre de l'équipe (voir
//     src/lib/geminiScript.ts) envoie chaque document « Notes par Gemini » avec ses deux onglets, notes et transcription ;
//   - Plaud, via Zapier (déclencheur « transcription prête » → Webhooks by Zapier), ou tout outil capable d'un POST.
// La fonction est publique côté réseau (verify_jwt = false) mais protégée par le jeton PERSONNEL du membre de
// l'équipe qui a fait le call (en-tête `x-call-token` ou `Authorization: Bearer` ; `?token=` toléré), comparé à son SHA-256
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
//   source                                       gemini | plaud (défaut) | autre
//   notes                                        Gemini : texte de l'onglet des notes (résumé, invités…)
//   emails                                       Gemini : e-mails des invités (liens des notes)
//
// Le call est rattaché au dossier (e-mail d'un invité, rendez-vous cal.com, prospect nommé, nom du dossier dans le titre), puis analysé
// en tâche de fond. Sinon il attend dans « Calls à classer ».

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { analyzeInBackground, kindFor, matchCall } from "../_shared/callAnalysis.ts";
import { geminiParts, parseGeminiTitle, toSeconds, transcriptText } from "../_shared/calls.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
// eslint-disable-next-line no-control-regex -- on retire justement les caractères de contrôle
const str = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
const first = (o: Record<string, unknown>, keys: string[]) => keys.map((k) => o[k]).find((v) => v != null && v !== "");

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ───────────────────────────────────────────────────────────── jeton ──
    // Jeton dans l'en-tête `x-call-token` (script Gemini) ou `Authorization: Bearer …`. L'ancien `?token=` dans
    // l'adresse reste accepté tant qu'un scénario (Zapier / Make) s'en sert, mais il finit dans les journaux
    // d'accès : chaque usage est signalé (sans le jeton) pour savoir quand on pourra le retirer.
    const bearer = (req.headers.get("authorization") ?? "").match(/^Bearer\s+([A-Za-z0-9_-]{32,128})$/i)?.[1] ?? null;
    const fromUrl = new URL(req.url).searchParams.get("token");
    const token = req.headers.get("x-call-token") ?? bearer ?? fromUrl ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    if (fromUrl && token === fromUrl) console.warn("call-intake : jeton reçu dans l'adresse (ancien format) — passer à l'en-tête x-call-token");
    const { data: owner } = await admin.from("staff_intake_tokens").select("user_id").eq("token_sha256", await sha256(token)).maybeSingle();
    if (!owner) return json({ error: "Non autorisé." }, 401);
    const recorded_by = String(owner.user_id);

    // ────────────────────────────────────────────────────────────── corps ──
    const type = req.headers.get("content-type") ?? "";
    let raw: Record<string, unknown> = {};
    if (type.includes("application/json")) raw = ((await req.json().catch(() => null)) as Record<string, unknown>) ?? {};
    else raw = Object.fromEntries(new URLSearchParams(await req.text()));
    if (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)) raw = { ...(raw.data as Record<string, unknown>), ...raw };

    const source = ["gemini", "plaud", "autre"].includes(String(raw.source)) ? String(raw.source) : "plaud";
    const external_id = str(first(raw, ["id", "file_id", "recording_id", "fileId", "document_id"]), 200) || null;
    let title = str(first(raw, ["title", "name", "file_name", "filename"]), 300) || null;
    const startRaw = str(first(raw, ["start_time", "started_at", "start_at", "startTime", "created_at", "date"]), 60);
    const startD = startRaw ? new Date(/^\d{10,13}$/.test(startRaw) ? Number(startRaw) * (startRaw.length === 10 ? 1000 : 1) : startRaw) : null;
    let started_at = startD && !Number.isNaN(startD.getTime()) ? startD.toISOString() : null;
    const durRaw = first(raw, ["duration", "duration_ms", "duration_s"]);
    let duration_s = durRaw != null ? toSeconds(typeof durRaw === "string" && /^\d+$/.test(durRaw) ? Number(durRaw) : durRaw) : null;
    let summary = str(first(raw, ["summary", "ai_summary"]), 20_000) || null;
    let transcript = "", emails: string[] = [], notesOnly = false;

    if (source === "gemini") {
      // Nom du document : « <réunion> - 2026/11/27 17:30 GMT+04:00 - Notes par Gemini » → intitulé et heure exacte du call.
      if (title) { const g = parseGeminiTitle(title); title = g.title || title; started_at = g.started_at ?? started_at; }
      const parts = geminiParts(typeof raw.notes === "string" ? raw.notes : "", typeof raw.transcript === "string" ? raw.transcript : "");
      // E-mails des invités : ceux écrits dans les notes, et ceux des liens « mailto » relevés par le script.
      const linked = (Array.isArray(raw.emails) ? raw.emails : []).map((e) => str(e, 200).toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && !/@daftime\./.test(e));
      transcript = parts.transcript; emails = [...new Set([...parts.emails, ...linked])].slice(0, 20); notesOnly = parts.notesOnly;
      summary = parts.summary ?? summary; duration_s = parts.duration_s ?? duration_s;
      // Réunion trop courte, ou ni transcription ni notes : rien à analyser. 422 dit au script de ne plus la renvoyer.
      if (transcript.length < 200) return json({ ok: false, skipped: "Ni transcription ni notes exploitables dans ce document." }, 422);
    } else {
      transcript = transcriptText(first(raw, ["transcript", "transcription", "utterances", "segments", "content", "text"]));
      if (transcript.length < 200) return json({ error: "Transcription absente ou trop courte : rien n'est enregistré." }, 400);
    }

    // Un même call déjà reçu : on ne le recrée pas (le script repasse sur les documents récents, Zapier peut renvoyer).
    // S'il attend encore d'être classé, on profite du nouvel envoi (script plus récent : e-mails des invités, heure
    // mieux lue) pour corriger ses informations et chercher à nouveau son dossier.
    if (external_id) {
      const { data: dup } = await admin.from("client_calls").select("id, status, analysis").eq("source", source).eq("external_id", external_id).maybeSingle();
      if (dup && dup.status === "a_classer") {
        const m = await matchCall(admin, { title, started_at, recorded_by, emails });
        const prev = (dup.analysis ?? {}) as Record<string, unknown>;
        const upd: Record<string, unknown> = {
          title, started_at, duration_s, summary, lead_id: m.lead_id, match_by: m.match_by, updated_at: new Date().toISOString(),
          analysis: { ...prev, ...(m.candidates.length ? { candidates: m.candidates } : {}), ...(emails.length ? { emails } : {}) },
        };
        if (m.client_id) Object.assign(upd, { client_id: m.client_id, kind: await kindFor(admin, m.client_id, title ?? "", dup.id), status: "en_attente" });
        await admin.from("client_calls").update(upd).eq("id", dup.id);
        if (m.client_id) analyzeInBackground(admin, dup.id);
        return json({ ok: true, call_id: dup.id, status: m.client_id ? "en_attente" : dup.status, duplicate: true, rematched: !!m.client_id });
      }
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
    if (!client_id) ({ client_id, lead_id, match_by, candidates } = await matchCall(admin, { title, started_at, recorded_by, emails }));
    const kind = client_id ? await kindFor(admin, client_id, title ?? "") : null;

    const { data: call, error } = await admin.from("client_calls").insert({
      source, external_id, recorded_by, title, started_at, duration_s, transcript, summary,
      client_id, lead_id, match_by, kind, status: client_id ? "en_attente" : "a_classer",
      analysis: { ...(candidates.length ? { candidates } : {}), ...(emails.length ? { emails } : {}), ...(notesOnly ? { notes_only: true } : {}) },
    }).select("id, status").single();
    if (error) {
      // Deux envois simultanés du même document : le second tombe sur l'index unique, ce n'est pas une erreur.
      if (error.code === "23505") return json({ ok: true, duplicate: true });
      throw error;
    }

    if (client_id) analyzeInBackground(admin, call.id);
    return json({ ok: true, call_id: call.id, status: call.status, client_id, kind });
  } catch (e) {
    console.error("call-intake:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
