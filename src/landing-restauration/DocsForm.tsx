// Option 2 de la page : le prospect laisse ses coordonnées et dépose ses documents.
//
// Parcours technique (aucun client Supabase dans cette entrée, le bundle reste léger) :
//   1. POST prospect-intake { action: 'start', coordonnées, liste des fichiers }
//        → la fonction enregistre la demande et renvoie une adresse de dépôt signée par fichier ;
//   2. chaque fichier part directement du navigateur vers le stockage privé (PUT signé) ;
//   3. POST prospect-intake { action: 'complete' } → la demande passe « reçue », l'équipe est prévenue.
// Sans fichier, l'étape 1 suffit : la demande est enregistrée et on recontacte la personne.
//
// Conversion : envoi réussi → Meta « SubmitApplication » (le clic sur le bouton reste un « Lead »).
import { useRef, useState } from 'react';
import { Check, FileText, Loader2, Paperclip, X } from 'lucide-react';
import { BoutonCharte, boutonCharte } from '@/components/brand/charte';
import { trackSubmitApplication } from '@/lib/tracking';
import { AD_VARIANTS, INTAKE_URL, KINDS, LEGAL, LINKS, PAGE_KEY, UPLOAD } from './config';
import { DOCS, KIND_LABELS, UI } from './content';
import { LANG } from './locale';

type Fields = { name: string; establishment: string; kind: string; city: string; email: string; whatsapp: string; message: string; website: string };
const EMPTY: Fields = { name: '', establishment: '', kind: KINDS[0], city: '', email: '', whatsapp: '', message: '', website: '' };
type Phase = 'idle' | 'sending' | 'done';

const MB = 1024 * 1024;
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
const prettySize = (bytes: number) =>
  bytes >= MB ? `${(bytes / MB).toFixed(1).replace('.', UI.form.decimal)} ${UI.form.mb}` : `${Math.max(1, Math.round(bytes / 1024))} ${UI.form.kb}`;

/** Paramètres d'attribution de l'URL (variante de pub, UTM) : joints à la demande, jamais affichés. */
function attribution() {
  const q = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    const v = q.get(k);
    if (v) utm[k] = v.slice(0, 120);
  }
  // Comme pour le rendez-vous : `?a=`, sinon la pub statique reconnue par son identifiant.
  const fromAd = AD_VARIANTS[utm.utm_content ?? ''];
  return { variant: (q.get('a') ?? '').slice(0, 8) || (fromAd ? String(fromAd) : ''), utm };
}

/** Dépôt d'un fichier sur son adresse signée, avec progression (même forme d'envoi que supabase-js). */
function putFile(url: string, file: File, onProgress: (ratio: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    xhr.send(body);
  });
}

type IntakeReply = { ok?: boolean; error?: string; id?: string; secret?: string; uploads?: { index: number; url: string }[] };
async function call(payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: IntakeReply }> {
  const res = await fetch(INTAKE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => ({}))) as IntakeReply;
  return { ok: res.ok, status: res.status, data };
}

// Champs sobres : un filet, pas d'ombre, angle à peine cassé ; le filet passe au bleu marine à la saisie.
const inputClass =
  'mt-1.5 block h-12 w-full rounded-sm border border-input bg-background px-3.5 text-base text-foreground placeholder:text-muted-foreground/70 ' +
  'focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60';
const labelClass = 'block text-[14px] font-medium text-foreground';

export function DocsForm() {
  const [f, setF] = useState<Fields>(EMPTY);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<Record<number, number>>({});
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ sent: number; failed: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const sending = phase === 'sending';

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((cur) => ({ ...cur, [k]: e.target.value }));

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    const next = [...files];
    for (const file of Array.from(list)) {
      if (next.some((x) => x.name === file.name && x.size === file.size)) continue; // déjà dans la liste
      if (!(UPLOAD.extensions as readonly string[]).includes(extOf(file.name))) { setError(DOCS.errors.badType(file.name)); continue; }
      if (file.size > UPLOAD.maxFileMb * MB) { setError(DOCS.errors.tooBig(file.name, UPLOAD.maxFileMb)); continue; }
      if (next.length >= UPLOAD.maxFiles) { setError(DOCS.errors.tooMany(UPLOAD.maxFiles)); break; }
      next.push(file);
    }
    setFiles(next);
    if (picker.current) picker.current.value = ''; // permet de re-choisir le même fichier après l'avoir retiré
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const name = f.name.trim(), establishment = f.establishment.trim(), email = f.email.trim();
    if (name.length < 2 || establishment.length < 2 || !email) { setError(DOCS.errors.required); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setError(DOCS.errors.email); return; }
    setError(null);
    setPhase('sending');
    setProgress({});
    try {
      const start = await call({
        action: 'start',
        page: PAGE_KEY,
        ...attribution(),
        name, establishment, email,
        kind: f.kind, city: f.city.trim(), whatsapp: f.whatsapp.trim(), message: f.message.trim(),
        website: f.website, // champ piège : toujours vide pour un humain
        files: files.map((x) => ({ name: x.name, size: x.size, type: x.type })),
      });
      if (!start.ok || !start.data?.ok) {
        // Les messages de la fonction sont rédigés en français : la version anglaise affiche le sien.
        setError(start.status === 429 ? DOCS.errors.rate : (LANG === 'fr' && start.data?.error) || DOCS.errors.generic);
        setPhase('idle');
        return;
      }
      const uploads = start.data.uploads ?? [];
      const uploaded: number[] = [];
      for (const u of uploads) {
        const file = files[u.index];
        if (!file) continue;
        const ok = await putFile(u.url, file, (ratio) => setProgress((p) => ({ ...p, [u.index]: ratio })));
        setProgress((p) => ({ ...p, [u.index]: ok ? 1 : -1 }));
        if (ok) uploaded.push(u.index);
      }
      if (uploads.length) await call({ action: 'complete', id: start.data.id, secret: start.data.secret, uploaded }).catch(() => null);
      trackSubmitApplication({ source: `${PAGE_KEY}_documents`, files: uploaded.length });
      setResult({ sent: uploaded.length, failed: files.length - uploaded.length });
      setPhase('done');
    } catch {
      setError(DOCS.errors.generic);
      setPhase('idle');
    }
  };

  if (phase === 'done' && result) {
    return (
      <div role="status" className="border border-good/40 bg-card p-7 sm:p-9">
        <span className="flex h-11 w-11 items-center justify-center bg-good text-coton">
          <Check className="h-6 w-6" aria-hidden />
        </span>
        <h3 className="titre mt-5 text-[26px]">{DOCS.successTitle}</h3>
        <p className="mt-2.5 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
          {result.failed > 0 ? DOCS.successPartial(result.failed) : result.sent > 0 ? DOCS.successWithFiles : DOCS.successNoFiles}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="border bg-card p-5 sm:p-8">
      <div className="grid gap-5 sm:grid-cols-2">
        <label className={labelClass}>
          {DOCS.fields.name}
          <input className={inputClass} value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} required disabled={sending} />
        </label>
        <label className={labelClass}>
          {DOCS.fields.establishment}
          <input className={inputClass} value={f.establishment} onChange={set('establishment')} autoComplete="organization" maxLength={160} required disabled={sending} />
        </label>
        <label className={labelClass}>
          {DOCS.fields.kind}
          <select className={inputClass} value={f.kind} onChange={set('kind')} disabled={sending}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k] ?? k}</option>)}
          </select>
        </label>
        <label className={labelClass}>
          {DOCS.fields.city}
          <input className={inputClass} value={f.city} onChange={set('city')} autoComplete="address-level2" maxLength={80} disabled={sending} />
        </label>
        <label className={labelClass}>
          {DOCS.fields.email}
          <input className={inputClass} type="email" inputMode="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={160} required disabled={sending} />
        </label>
        <label className={labelClass}>
          {DOCS.fields.whatsapp}
          <input className={inputClass} type="tel" inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} autoComplete="tel" maxLength={40} placeholder="+971…" disabled={sending} />
          <span className="mt-1.5 block text-[13px] font-normal text-muted-foreground">{DOCS.whatsappHint}</span>
        </label>
      </div>

      <label className={`${labelClass} mt-5`}>
        {DOCS.fields.message}
        <textarea className={`${inputClass} h-24 py-3`} value={f.message} onChange={set('message')} maxLength={2000} disabled={sending} />
      </label>

      {/* Champ piège pour les robots : hors écran, hors tabulation, ignoré des lecteurs d'écran. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>{UI.form.honeypot}<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></label>
      </div>

      {/* ───────────────────────────────────────────────────── Fichiers ── */}
      <div className="mt-7 border-t pt-6">
        <p className={labelClass}>{DOCS.filesLabel}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{DOCS.filesHint(UPLOAD.maxFiles, UPLOAD.maxFileMb)}</p>
        <input
          ref={picker}
          type="file"
          multiple
          accept={UPLOAD.extensions.map((x) => `.${x}`).join(',')}
          onChange={(e) => addFiles(e.target.files)}
          className="peer sr-only"
          id="docs-files"
          disabled={sending}
        />
        {/* Action de soutien : le bouton contour de la charte, trombone à la place de la pastille. */}
        <label
          htmlFor="docs-files"
          className={`${boutonCharte('contour')} mt-4 w-full justify-start gap-2.5 px-5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ciel sm:w-auto ${
            sending ? 'pointer-events-none opacity-60' : ''
          }`}
        >
          <Paperclip className="h-5 w-5 flex-shrink-0" aria-hidden />
          <span>{DOCS.filesCta}</span>
        </label>

        {files.length > 0 ? (
          <ul className="mt-4 border-t">
            {files.map((file, i) => {
              const p = progress[i];
              return (
                <li key={file.name + file.size} className="border-b py-3">
                  <div className="flex items-center gap-3">
                    <FileText className="h-5 w-5 flex-shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{file.name}</span>
                    <span className="flex-shrink-0 text-[13px] tabular-nums text-muted-foreground">{prettySize(file.size)}</span>
                    {sending ? (
                      p === 1 ? <Check className="h-5 w-5 flex-shrink-0 text-good" aria-label={UI.form.sent} />
                        : p === -1 ? <X className="h-5 w-5 flex-shrink-0 text-bad" aria-label={UI.form.failed} />
                        : <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFiles((cur) => cur.filter((_, idx) => idx !== i))}
                        className="-mr-2 flex h-11 w-11 flex-shrink-0 touch-manipulation items-center justify-center text-muted-foreground hover:text-foreground"
                        aria-label={UI.form.remove(file.name)}
                      >
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    )}
                  </div>
                  {sending && p !== undefined && p >= 0 && p < 1 && (
                    <div className="mt-2 h-0.5 overflow-hidden bg-muted" aria-hidden>
                      <div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${Math.round(p * 100)}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">{DOCS.noFilesNote}</p>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-6 border-l-2 border-bad bg-bad/10 px-4 py-3 text-[15px] leading-relaxed text-bad">
          {error}{' '}
          {error === DOCS.errors.generic || error === DOCS.errors.rate ? (
            <a href={`mailto:${LEGAL.email}`} className="underline underline-offset-2">{LEGAL.email}</a>
          ) : null}
        </p>
      )}

      <div className="mt-7">
        <BoutonCharte type="submit" disabled={sending} fleche={sending ? 'attente' : 'avance'} className="min-h-14 w-full sm:min-h-12 sm:w-auto">
          {sending ? DOCS.sending : files.length ? DOCS.submit : DOCS.submitNoFiles}
        </BoutonCharte>
        <p className="mt-4 max-w-xl text-[13px] leading-relaxed text-muted-foreground">
          {DOCS.consent}{' '}
          <a href={LINKS.privacy} className="underline underline-offset-2 hover:text-foreground">{UI.privacy}</a>.
        </p>
      </div>
    </form>
  );
}
