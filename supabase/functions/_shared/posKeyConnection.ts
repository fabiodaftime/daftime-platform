// Caisse ou logiciel de facturation relié par une CLÉ que le client colle dans la plateforme (Vendus, InvoiceXpress) :
// une connexion par dossier, clé rangée dans Supabase Vault (connector_token_set), jamais renvoyée au navigateur.
// Même fonctionnement que loyverse-connect.

type Admin = any; // client Supabase (service role)
type Old = { id: string; external_account_id: string | null; meta: Record<string, unknown> | null };

/** Connexion(s), clé (supprimée du coffre en cascade), ventes et chiffres de la source retirés du dossier. */
export async function removePosKey(admin: Admin, o: { client_id: string; provider: string; source: string }) {
  for (const [table, col, val] of [["src_connections", "provider", o.provider], ["src_pos_sales", "source", o.source], ["std_facts", "source", o.source]]) {
    const { error } = await admin.from(table).delete().eq("client_id", o.client_id).eq(col, val);
    if (error) throw error;
  }
}

/** Compte déjà relié à un autre dossier ? */
export async function takenElsewhere(admin: Admin, o: { client_id: string; provider: string; account: string }): Promise<boolean> {
  const { data, error } = await admin.from("src_connections").select("client_id").eq("provider", o.provider).eq("external_account_id", o.account).neq("client_id", o.client_id).limit(1);
  if (error) throw error;
  return !!data?.length;
}

/** Relie un compte au dossier. Un autre compte remplace l'ancien, avec ses ventes et ses chiffres ; le même compte
 *  (clé renouvelée) garde son historique et son point de reprise. */
export async function attachPosKey(admin: Admin, o: { client_id: string; provider: string; source: string; account: string; key: string; meta: Record<string, unknown> }): Promise<string> {
  const { data: olds, error: oe } = await admin.from("src_connections").select("id, external_account_id, meta").eq("client_id", o.client_id).eq("provider", o.provider);
  if (oe) throw oe;
  const keep = ((olds ?? []) as Old[]).find((x) => x.external_account_id === o.account);
  if (!keep && olds?.length) await removePosKey(admin, o);
  const row = { client_id: o.client_id, provider: o.provider, nango_connection_id: null, external_account_id: o.account, scopes: ["api_key"], status: "active", last_error: null,
    meta: { ...(keep?.meta ?? {}), ...o.meta } };
  const { data: saved, error: se } = keep
    ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
    : await admin.from("src_connections").insert({ ...row, sync_cursor: null }).select("id").single();
  if (se || !saved) throw se ?? new Error("connexion non enregistrée");
  const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: o.key });
  if (te) { if (!keep) await admin.from("src_connections").delete().eq("id", saved.id); throw te; }
  return saved.id;
}
