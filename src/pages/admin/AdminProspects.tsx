// Envois de documents des PROSPECTS (landing /restauration, option « envoyer mes documents »).
// Consultation + suivi : coordonnées, pub d'origine, fichiers déposés (téléchargement par lien signé
// de 60 s, le bucket est privé), et passage « à traiter » → « traité ».
// Suppression définitive d'un envoi (fichiers PUIS demande) : la landing promet au prospect qu'il peut
// la demander. Les fichiers partent par l'API Storage ; si un seul résiste, la demande est conservée,
// pour ne jamais laisser de fichiers sans la fiche qui permet de les retrouver.
// Données écrites par l'edge function prospect-intake. RLS : lecture et suivi pour l'équipe qui voit tous les
// dossiers (admin, manager, super_admin : phase 50) ; suppression pour le super_admin seul (phase 47).
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Check, Download, Mail, Phone, RefreshCw, Trash2 } from 'lucide-react';
import { StaffShell } from '@/components/layout/StaffShell';
import { useAuth } from '@/hooks/useAuth';
import { useGmailCompose } from '@/lib/gmail';

const BUCKET = 'prospect-uploads';
type FileMeta = { index: number; name: string; size: number; path: string; uploaded: boolean };
type Row = {
  id: string; created_at: string; status: 'pending' | 'received' | 'done'; page: string; variant: string | null;
  utm: Record<string, string>; name: string; establishment: string; kind: string | null; city: string | null;
  email: string; whatsapp: string | null; message: string | null; files: FileMeta[];
};

// `?a=` de la landing restauration → pub d'origine.
const VARIANTS: Record<string, string> = { '1': 'Trois chiffres', '2': 'Vos chiffres parlent', '3': 'Restaurant plein', '4': 'Cas client' };
const STATUS: Record<Row['status'], { label: string; cls: string }> = {
  pending: { label: 'Dépôt non terminé', cls: 'bg-amber-100 text-amber-800' },
  received: { label: 'À traiter', cls: 'bg-primary text-primary-foreground' },
  done: { label: 'Traité', cls: 'bg-muted text-muted-foreground' },
};
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function AdminProspects() {
  const navigate = useNavigate();
  const { isSuperAdmin } = useAuth(); // supprimer un envoi : super admin seulement
  const gmail = useGmailCompose();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null); // envoi dont la suppression attend une confirmation
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: err } = await supabase.from('prospect_submissions' as any)
      .select('id, created_at, status, page, variant, utm, name, establishment, kind, city, email, whatsapp, message, files')
      .order('created_at', { ascending: false }).limit(200);
    setError(err ? err.message : null);
    setRows(((data as any[]) ?? []) as Row[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const download = async (f: FileMeta) => {
    const { data, error: err } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 60, { download: f.name });
    if (err || !data?.signedUrl) { setError(err?.message ?? 'Téléchargement impossible.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  };
  const setStatus = async (r: Row, status: Row['status']) => {
    const { error: err } = await supabase.from('prospect_submissions' as any).update({ status }).eq('id', r.id);
    if (err) { setError(err.message); return; }
    setRows((cur) => cur.map((x) => (x.id === r.id ? { ...x, status } : x)));
  };
  // Suppression définitive : tout le dossier de l'envoi (y compris un fichier déposé mais non annoncé), puis la fiche.
  const remove = async (r: Row) => {
    setDeleting(r.id);
    setError(null);
    try {
      const store = supabase.storage.from(BUCKET);
      const { data: objects, error: listErr } = await store.list(r.id, { limit: 100 });
      if (listErr) { setError(`Suppression impossible (lecture des fichiers) : ${listErr.message}`); return; }
      const paths = (objects ?? []).map((o) => `${r.id}/${o.name}`);
      if (paths.length) {
        const { data: removed, error: rmErr } = await store.remove(paths);
        // Sans droit de suppression, l'API répond « ok » avec une liste vide : on compte ce qui est réellement parti.
        if (rmErr || (removed?.length ?? 0) < paths.length) {
          setError(`Suppression interrompue : ${paths.length - (removed?.length ?? 0)} fichier(s) n'ont pas pu être effacés. La demande est conservée.`);
          return;
        }
      }
      const { error: delErr, count } = await supabase.from('prospect_submissions' as any).delete({ count: 'exact' }).eq('id', r.id);
      if (delErr || !count) { setError(`Fichiers effacés, mais la demande n'a pas pu être supprimée${delErr ? ` : ${delErr.message}` : '.'}`); return; }
      setRows((cur) => cur.filter((x) => x.id !== r.id));
    } finally {
      setDeleting(null);
      setConfirmId(null);
    }
  };

  return (
    <StaffShell title="Envois de documents" maxWidth="max-w-4xl"
      actions={<Button variant="ghost" size="sm" onClick={load} className="text-primary-foreground hover:bg-white/10"><RefreshCw className="w-4 h-4 mr-1" /> Actualiser</Button>}>
      <div className="space-y-4">
        {error && <div className="border border-destructive text-destructive rounded-lg px-4 py-2 text-sm">{error}</div>}
        {!loading && rows.length === 0 && <p className="text-sm text-muted-foreground">Aucun envoi pour le moment.</p>}

        {rows.map((r) => {
          const received = r.files.filter((f) => f.uploaded);
          const tel = r.whatsapp?.replace(/[^0-9]/g, '');
          return (
            <div key={r.id} className="rounded-xl border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{r.establishment} <span className="font-normal text-muted-foreground">· {r.name}</span></p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {[r.kind, r.city, when(r.created_at), r.variant ? `pub « ${VARIANTS[r.variant] ?? r.variant} »` : null, r.utm?.utm_campaign].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <a href={gmail({ to: r.email })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><Mail className="w-4 h-4" /> {r.email}</a>
                {r.whatsapp && (
                  <a href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                    <Phone className="w-4 h-4" /> {r.whatsapp}
                  </a>
                )}
              </div>
              {r.message && <p className="mt-3 whitespace-pre-wrap border-l-2 pl-3 text-sm text-muted-foreground">{r.message}</p>}

              <div className="mt-4 border-t pt-3">
                {r.files.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun fichier joint : documents à récupérer.</p>
                ) : (
                  <ul className="space-y-1">
                    {r.files.map((f) => (
                      <li key={f.path} className="flex items-center gap-3 text-sm">
                        <span className={`min-w-0 flex-1 truncate ${f.uploaded ? '' : 'text-muted-foreground line-through'}`}>{f.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{size(f.size)}</span>
                        {f.uploaded ? (
                          <Button variant="ghost" size="sm" onClick={() => download(f)}><Download className="w-4 h-4 mr-1" /> Télécharger</Button>
                        ) : (
                          <span className="px-3 text-xs text-muted-foreground">non reçu</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {r.files.length > 0 && received.length < r.files.length && (
                  <p className="mt-2 text-xs text-amber-700">{r.files.length - received.length} fichier(s) annoncé(s) mais non reçu(s) : à redemander.</p>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                {confirmId === r.id ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-destructive">Supprimer définitivement cette demande{r.files.length ? ' et ses fichiers' : ''} ?</span>
                    <Button variant="destructive" size="sm" disabled={deleting === r.id} onClick={() => remove(r)}>
                      {deleting === r.id ? 'Suppression…' : 'Oui, supprimer'}
                    </Button>
                    <Button variant="ghost" size="sm" disabled={deleting === r.id} onClick={() => setConfirmId(null)}>Annuler</Button>
                  </div>
                ) : isSuperAdmin ? (
                  <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirmId(r.id)}>
                    <Trash2 className="w-4 h-4 mr-1" /> Supprimer
                  </Button>
                ) : <span />}
                {r.status === 'done' ? (
                  <Button variant="ghost" size="sm" onClick={() => setStatus(r, 'received')}>Remettre « à traiter »</Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setStatus(r, 'done')}><Check className="w-4 h-4 mr-1" /> Marquer traité</Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </StaffShell>
  );
}
