// Gestion des conseillers (advisors) : créer / éditer / supprimer, voir le nombre de clients assignés,
// et relier chaque conseiller à son compte : c'est ce lien qui donne à un collaborateur l'accès à ses dossiers.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Trash2, Save, Headset } from 'lucide-react';
import { StaffShell } from '@/components/layout/StaffShell';
import { askConfirm } from '@/components/common/ConfirmDialog';

interface Advisor { id?: string; name: string; email: string; whatsapp: string; photo_url: string; booking_url: string; user_id: string; _draft?: boolean }
interface StaffAccount { id: string; email: string | null; full_name: string | null; roles: string[] }
const STAFF_ROLES = ['admin', 'manager', 'collaborateur', 'super_admin'];
const EMPTY: Omit<Advisor, 'id'> = { name: '', email: '', whatsapp: '', photo_url: '', booking_url: '', user_id: '' };

export default function AdminAdvisors() {
  const navigate = useNavigate();
  const [advisors, setAdvisors] = useState<Advisor[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: ad, error: adErr }, { data: cl }, { data: roles }, { data: profiles }] = await Promise.all([
      supabase.from('advisors' as any).select('*').order('name'),
      supabase.from('clients' as any).select('advisor_id'),
      supabase.from('user_roles').select('user_id, role'),
      supabase.from('profiles').select('id, email, full_name'),
    ]);
    if (adErr) { setError(`Conseillers non chargés : ${adErr.message}`); return; }
    setAdvisors(((ad as any[]) ?? []).map((a) => ({ ...EMPTY, ...a, user_id: a.user_id ?? '' })));
    // Comptes staff (un rôle admin / manager / collaborateur / super_admin) : candidats au lien conseiller ↔ compte.
    const byUser: Record<string, string[]> = {};
    for (const r of (roles ?? [])) if (STAFF_ROLES.includes(r.role)) (byUser[r.user_id] ??= []).push(r.role);
    setAccounts((profiles ?? []).filter((p) => byUser[p.id]).map((p) => ({ id: p.id, email: p.email, full_name: p.full_name, roles: byUser[p.id] }))
      .sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || '')));
    const c: Record<string, number> = {};
    for (const r of ((cl as any[]) ?? [])) if (r.advisor_id) c[r.advisor_id] = (c[r.advisor_id] ?? 0) + 1;
    setCounts(c);
  }, []);
  useEffect(() => { load(); }, [load]);

  const setField = (i: number, k: keyof Advisor, v: string) =>
    setAdvisors((a) => a.map((x, idx) => (idx === i ? { ...x, [k]: v } : x)));

  const addDraft = () =>
    setAdvisors((a) => [...a, { ...EMPTY, _draft: true }]);

  const uploadPhoto = async (i: number, file: File) => {
    setBusy(`p${i}`); setError(null);
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('advisors').upload(path, file, { upsert: true, contentType: file.type });
    if (upErr) { setBusy(null); setError(upErr.message); return; }
    const url = supabase.storage.from('advisors').getPublicUrl(path).data.publicUrl;
    setField(i, 'photo_url', url);
    setBusy(null);
    setNotice(`Photo envoyée : clique sur « Enregistrer » pour la garder sur la fiche.`);
  };

  const save = (i: number) => {
    const a = advisors[i];
    if (!a.name.trim()) { setError('Le nom est requis.'); return; }
    setBusy(`s${i}`); setError(null);
    const row = { name: a.name.trim(), email: a.email || null, whatsapp: a.whatsapp || null, photo_url: a.photo_url || null, booking_url: a.booking_url || null, user_id: a.user_id || null };
    (async () => {
      const res = a.id
        ? await supabase.from('advisors' as any).update(row).eq('id', a.id)
        : await supabase.from('advisors' as any).insert(row);
      setBusy(null);
      if (res.error) setError(res.error.message); else { setNotice(`${row.name} : enregistré.`); load(); }
    })();
  };

  const remove = async (i: number) => {
    const a = advisors[i];
    if (!a.id) { setAdvisors((arr) => arr.filter((_, idx) => idx !== i)); return; }
    if (!(await askConfirm({ title: `Supprimer le conseiller « ${a.name} » ?`, description: 'Les clients qui lui sont assignés seront détachés.', confirmLabel: 'Supprimer', danger: true }))) return;
    setBusy(`d${i}`);
    (async () => {
      const { error } = await supabase.from('advisors' as any).delete().eq('id', a.id);
      setBusy(null);
      if (error) setError(error.message); else load();
    })();
  };

  return (
    <StaffShell title="Conseillers" maxWidth="max-w-4xl"
      actions={<Button variant="ghost" size="sm" onClick={addDraft} className="text-primary-foreground hover:bg-white/10"><Plus className="w-4 h-4 mr-1" /> Ajouter</Button>}>
      <div className="space-y-4">
        {error && <div className="border border-destructive text-destructive rounded-lg px-4 py-2 text-sm">{error}</div>}
        {notice && !error && <div className="border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg px-4 py-2 text-sm">{notice}</div>}
        {advisors.length === 0 && <p className="text-sm text-muted-foreground">Aucun conseiller. Cliquez « Ajouter ».</p>}

        {advisors.map((a, i) => (
          <section key={a.id ?? `draft${i}`} className="rounded-xl border bg-card p-5">
            <div className="flex items-center gap-3 mb-4">
              {a.photo_url
                ? <img src={a.photo_url} alt={a.name} className="w-10 h-10 rounded-full object-cover" />
                : <div className="w-10 h-10 rounded-full bg-accent/15 text-primary flex items-center justify-center"><Headset className="w-4 h-4" /></div>}
              <div className="flex-1">
                <div className="font-medium">{a.name || 'Nouveau conseiller'}</div>
                {a.id && <div className="text-xs text-muted-foreground">{counts[a.id] ?? 0} client(s) assigné(s)</div>}
              </div>
              <label className="text-xs text-primary hover:underline cursor-pointer shrink-0">
                {busy === `p${i}` ? 'Envoi…' : 'Changer la photo'}
                <input type="file" accept="image/*" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadPhoto(i, f); e.currentTarget.value = ''; }} />
              </label>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5"><Label>Nom</Label><Input value={a.name} onChange={(e) => setField(i, 'name', e.target.value)} /></div>
              <div className="space-y-1.5"><Label>Email</Label><Input value={a.email} onChange={(e) => setField(i, 'email', e.target.value)} /></div>
              <div className="space-y-1.5"><Label>WhatsApp</Label><Input value={a.whatsapp} onChange={(e) => setField(i, 'whatsapp', e.target.value)} placeholder="+9715…" /></div>
              <div className="space-y-1.5"><Label>Lien RDV (Cal.com)</Label><Input value={a.booking_url} onChange={(e) => setField(i, 'booking_url', e.target.value)} placeholder="https://cal.com/…" /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label>Photo (URL)</Label><Input value={a.photo_url} onChange={(e) => setField(i, 'photo_url', e.target.value)} placeholder="https://…" /></div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Compte de l'équipe</Label>
                <select value={a.user_id} onChange={(e) => setField(i, 'user_id', e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="">— Aucun compte relié —</option>
                  {accounts.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email || u.id}{u.email && u.full_name ? ` · ${u.email}` : ''} ({u.roles.join(', ')})</option>)}
                </select>
                <p className="text-xs text-muted-foreground">Un collaborateur n'accède qu'aux clients rattachés à son conseiller. Admin, manager et super admin voient tous les dossiers.</p>
              </div>
            </div>
            <div className="flex items-center gap-3 mt-4">
              <Button size="sm" onClick={() => save(i)} disabled={busy === `s${i}`}><Save className="w-4 h-4 mr-1.5" /> {busy === `s${i}` ? '…' : 'Enregistrer'}</Button>
              <Button size="sm" variant="ghost" onClick={() => remove(i)} disabled={busy === `d${i}`} className="text-muted-foreground hover:text-destructive"><Trash2 className="w-4 h-4 mr-1" /> Supprimer</Button>
            </div>
          </section>
        ))}
      </div>
    </StaffShell>
  );
}
