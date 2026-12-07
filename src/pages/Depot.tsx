// Page publique /depot/<jeton> (phase 59) : le client dépose ses documents SANS COMPTE, directement dans son dossier.
// Il voit ce qui nous manque encore, choisit (s'il veut) à quelle demande correspond chaque fichier, et envoie.
// Tout passe par l'edge function client-upload : la page ne parle jamais à la base, et le navigateur n'écrit que sur
// les adresses de dépôt signées qu'on lui donne. Rédaction pour le client : tutoiement, pas de tiret long.
// Visuel v2 (charte) : même barre du haut que la plateforme, colonne calée à gauche.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Circle, FileUp, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import daftimeLogo from '@/assets/daftime-logo-trans.png';
import { useV2Theme } from '@/components/layout/theme';
import { UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES, UPLOAD_MAX_FILES, extOf, isMissing, type DocStatus } from '../../supabase/functions/_shared/docRequests';

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/client-upload`;
type Item = { id: string; grp: string | null; label: string; note: string | null; required: boolean; status: DocStatus; redo_reason?: string | null };
type Pending = { file: File; item: string; progress: number; state: 'attente' | 'envoi' | 'ok' | 'erreur' };

async function call<T>(body: unknown): Promise<T & { error?: string }> {
  const res = await fetch(FN_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Le dépôt est indisponible pour le moment.');
  return data;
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

const sizeLabel = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1e3))} Ko`);

export default function Depot() {
  const { token = '' } = useParams();
  const [name, setName] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useV2Theme();

  const load = useCallback(async () => {
    try {
      const r = await call<{ name: string; items: Item[] }>({ action: 'info', token });
      setName(r.name); setItems(r.items);
    } catch (e) { setFatal(true); setError(e instanceof Error ? e.message : String(e)); }
  }, [token]);
  useEffect(() => { document.title = 'Déposer tes documents · Daftime'; load(); }, [load]);

  const add = (list: FileList | null) => {
    if (!list) return;
    setError(null); setSent(null);
    const next = [...pending.filter((p) => p.state !== 'ok')];
    for (const f of Array.from(list)) {
      if (!UPLOAD_EXTENSIONS.includes(extOf(f.name))) { setError(`« ${f.name} » : type de fichier non accepté (PDF, Excel, CSV, Word, images, ZIP).`); continue; }
      if (f.size > UPLOAD_MAX_BYTES) { setError(`« ${f.name} » dépasse 50 Mo.`); continue; }
      if (next.length >= UPLOAD_MAX_FILES) { setError(`${UPLOAD_MAX_FILES} fichiers au plus par envoi : envoie le reste ensuite.`); break; }
      next.push({ file: f, item: '', progress: 0, state: 'attente' });
    }
    setPending(next);
  };

  const send = async () => {
    const todo = pending.filter((p) => p.state !== 'ok');
    if (!todo.length) return;
    setSending(true); setError(null);
    try {
      const start = await call<{ uploads: { index: number; url: string; path: string }[] }>({
        action: 'start', token, files: todo.map((p) => ({ name: p.file.name, size: p.file.size, type: p.file.type, item_id: p.item || undefined })),
      });
      const done: { path: string; name: string; item_id?: string }[] = [];
      await Promise.all(start.uploads.map(async (u) => {
        const p = todo[u.index];
        setPending((cur) => cur.map((x) => (x.file === p.file ? { ...x, state: 'envoi' } : x)));
        const ok = await putFile(u.url, p.file, (r) => setPending((cur) => cur.map((x) => (x.file === p.file ? { ...x, progress: r } : x))));
        setPending((cur) => cur.map((x) => (x.file === p.file ? { ...x, state: ok ? 'ok' : 'erreur', progress: ok ? 1 : x.progress } : x)));
        if (ok) done.push({ path: u.path, name: p.file.name, item_id: p.item || undefined });
      }));
      if (done.length) {
        const r = await call<{ received: number }>({ action: 'complete', token, files: done });
        setSent(r.received);
        await load();
      }
      if (done.length < todo.length) setError('Certains fichiers ne sont pas partis : vérifie ta connexion et renvoie-les.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setSending(false);
  };

  const missing = (items ?? []).filter(isMissing);
  const required = (items ?? []).filter((i) => i.required);
  const requiredDone = required.filter((i) => !isMissing(i)).length;

  return (
    <div className="v2 min-h-screen">
      <header className="glass sticky top-0 z-30 border-b">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center gap-3">
          <img src={daftimeLogo} alt="Daftime" className="logo-auto h-[20px] w-auto shrink-0" />
          <div className="font-medium text-sm md:text-[15px] border-l pl-3 truncate text-foreground/90">Dépôt de documents</div>
        </div>
      </header>

      <main className="px-4 sm:px-6 lg:px-8 pt-6 pb-10"><div className="max-w-3xl space-y-6">
        {fatal ? (
          <div className="surface p-6">
            <h1 className="text-lg font-semibold">Ce lien ne fonctionne plus</h1>
            <p className="mt-1 text-sm text-muted-foreground">Il a peut-être été remplacé. Demande-nous le nouveau lien, ou réponds simplement à notre dernier message.</p>
          </div>
        ) : items === null ? (
          <div className="py-20" aria-busy="true" aria-label="Chargement"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Tes documents pour {name}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Dépose ici ce que tu as : un export, un PDF ou une photo lisible suffit. Pas de compte à créer, tes fichiers vont directement et uniquement à ton conseiller Daftime.
              </p>
            </div>

            {items.length > 0 && (
              <section className="surface p-5">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                  <h2 className="font-semibold">Ce qu'il nous faut</h2>
                  {required.length > 0 && <span className="text-sm text-muted-foreground">{requiredDone}/{required.length} documents essentiels reçus</span>}
                </div>
                <ul className="space-y-2">
                  {items.filter((i) => i.status !== 'non_dispo').map((i) => (
                    <li key={i.id} className="flex items-start gap-2.5 text-sm">
                      {i.status === 'recu' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[hsl(var(--good))]" />
                        : i.status === 'a_refaire' ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" />
                        : <Circle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground/60" />}
                      <span className={i.status === 'recu' ? 'text-muted-foreground line-through decoration-muted-foreground/40' : ''}>
                        <span className="font-medium">{i.label}</span>{!i.required && i.status === 'attendu' && <span className="text-muted-foreground"> (si tu l'as)</span>}
                        {i.status === 'a_refaire' && <span className="block text-xs text-rose-700">À renvoyer{i.redo_reason ? ` : ${i.redo_reason}` : ''}</span>}
                        {i.note && isMissing(i) && <span className="block text-xs text-muted-foreground">{i.note}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="surface p-5 space-y-4">
              <h2 className="font-semibold">Déposer des fichiers</h2>
              <button type="button" onClick={() => input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
                className={`w-full rounded-xl border-2 border-dashed px-5 py-8 text-center transition ${drag ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50'}`}>
                <FileUp className="w-6 h-6 mx-auto text-primary" />
                <div className="mt-2 font-medium text-sm">Glisse tes fichiers ici ou clique pour les choisir</div>
                <div className="text-xs text-muted-foreground">PDF, Excel, CSV, Word, images ou ZIP · 50 Mo par fichier · {UPLOAD_MAX_FILES} par envoi</div>
              </button>
              <input ref={input} type="file" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />

              {pending.length > 0 && (
                <ul className="divide-y rounded-xl border">
                  {pending.map((p, k) => (
                    <li key={`${p.file.name}-${k}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{p.file.name}</div>
                        <div className="text-xs text-muted-foreground">{sizeLabel(p.file.size)}{p.state === 'ok' ? ' · reçu' : p.state === 'erreur' ? ' · non envoyé' : ''}</div>
                        {p.state === 'envoi' && <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary" style={{ width: `${Math.round(p.progress * 100)}%` }} /></div>}
                      </div>
                      {missing.length > 0 && p.state !== 'ok' && (
                        <select value={p.item} disabled={sending} aria-label={`Ce que contient ${p.file.name}`}
                          onChange={(e) => setPending((cur) => cur.map((x, j) => (j === k ? { ...x, item: e.target.value } : x)))}
                          className="h-8 max-w-[240px] rounded-md border bg-background px-2 text-xs">
                          <option value="">C'est… (facultatif)</option>
                          {missing.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                        </select>
                      )}
                      {p.state === 'ok' ? <CheckCircle2 className="w-4 h-4 text-[hsl(var(--good))]" />
                        : !sending && <button onClick={() => setPending((cur) => cur.filter((_, j) => j !== k))} aria-label={`Retirer ${p.file.name}`} className="p-1 text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>}
                    </li>
                  ))}
                </ul>
              )}

              {error && <p className="text-sm text-destructive">{error}</p>}
              {sent !== null && !error && <p className="text-sm text-[hsl(var(--good))]">Merci, {sent > 1 ? `${sent} fichiers bien reçus` : 'fichier bien reçu'}. Tu peux en ajouter d'autres quand tu veux avec ce même lien.</p>}
              <Button className="w-full sm:w-auto" disabled={sending || !pending.some((p) => p.state !== 'ok')} onClick={send}>
                {sending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Envoi en cours…</> : 'Envoyer'}
              </Button>
            </section>

            <p className="text-xs text-muted-foreground">Daftime Advisory · Direction financière externalisée</p>
          </>
        )}
      </div></main>
    </div>
  );
}
