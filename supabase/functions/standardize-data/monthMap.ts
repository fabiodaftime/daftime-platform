// CLASSEMENT D'UN TABLEAU À MOIS, GARDÉ PAR DOSSIER (table std_month_maps) : voir _shared/monthTable.ts.
// Un classement par dossier et par structure de document. Il sert à tous les mois, et au même tableau redéposé plus
// tard avec un mois de plus. Il n'est refait que sur demande explicite (« remap »), jamais par une simple relecture.

import type { MonthMap } from "../_shared/monthTable.ts";
import type { Admin } from "./request.ts";

export type MonthMapRow = { key: string; map: MonthMap; read_at: string };

export function monthMapStore(admin: Admin, client_id: string) {
  let all: Promise<Map<string, MonthMapRow>> | null = null;
  const load = () => (all ??= (async () => {
    const { data } = await admin.from("std_month_maps").select("key, map, read_at").eq("client_id", client_id);
    return new Map(((data ?? []) as MonthMapRow[]).map((r) => [r.key, r]));
  })());
  return {
    get: async (key: string): Promise<MonthMapRow | null> => (await load()).get(key) ?? null,
    /** Enregistre un classement. prevAt : date du classement qu'il remplace (null s'il n'y en avait pas). Si une autre
     *  lecture en a enregistré un entre-temps, c'est le sien qui est rendu : un seul classement par document. */
    save: async (key: string, map: MonthMap, fileName: string, prevAt: string | null): Promise<MonthMapRow | null> => {
      const cols = "key, map, read_at";
      const { data: mine } = prevAt
        ? await admin.from("std_month_maps").update({ map, file_name: fileName, read_at: new Date().toISOString() })
            .eq("client_id", client_id).eq("key", key).eq("read_at", prevAt).select(cols).maybeSingle()
        : await admin.from("std_month_maps").insert({ client_id, key, map, file_name: fileName }).select(cols).maybeSingle();
      const row = (mine ?? (await admin.from("std_month_maps").select(cols).eq("client_id", client_id).eq("key", key).maybeSingle()).data ?? null) as MonthMapRow | null;
      if (row) (await load()).set(key, row);
      return row;
    },
  };
}
