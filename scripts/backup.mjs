// Выгружает таблицы базы в backups/<дата>.json (заодно «пингует» базу, чтобы бесплатный Supabase не засыпал).
// Читаем порциями — Supabase отдаёт не больше 1000 строк за запрос, а logs уже больше.
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Нет секретов SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY в настройках репозитория (Settings → Secrets → Actions)");
  process.exit(1);
}
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// таблица → ключ (для стабильного порядка при чтении порциями)
const TABLES = {
  leagues: ["id"], league_members: ["league_id", "user_id"], profiles: ["user_id"], players: ["league_id", "id"],
  clubs: ["league_id", "name"], bookings: ["league_id", "id"], tournaments: ["league_id", "id"], games: ["league_id", "id"],
  registrations: ["league_id", "tournament_id", "player_id"], logs: ["id"], partner_clicks: ["id"], game_events: ["id"],
  court_watches: ["id"], bot_outbox: ["id"],
};

async function readAll(table, keys) {
  const rows = [];
  for (let from = 0; ; ) {
    let q = sb.from(table).select("*");
    for (const k of keys) q = q.order(k, { ascending: true });
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    if (!data || !data.length) break;
    rows.push(...data); from += data.length;
  }
  // сверка с точным числом строк — чтобы копия точно была полной
  const { count, error } = await sb.from(table).select("*", { count: "exact", head: true });
  if (error) throw new Error(`${table} (count): ${error.message}`);
  if (count != null && count !== rows.length) throw new Error(`${table}: прочитано ${rows.length} из ${count} строк`);
  return rows;
}

const out = { _at: new Date().toISOString() };
for (const [t, keys] of Object.entries(TABLES)) out[t] = await readAll(t, keys);
mkdirSync("backups", { recursive: true });
writeFileSync(`backups/${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out));
console.log("backup ok:", Object.fromEntries(Object.keys(TABLES).map(t => [t, out[t].length])));
