// Слой данных коммьюнити: вход, загрузка лиги, точечные операции (без diff-sync — каждое действие сразу в базу).
// Библиотека Supabase лежит у нас (раньше грузилась с cdn.jsdelivr.net — на мобильном интернете тот сервер мог не отвечать, и приложение не открывалось).
import { createClient } from "./vendor/supabase.js";

// Два пути до базы: через наш домен (/sb → прокси Cloudflare) и напрямую на *.supabase.co.
// Сначала — через наш домен: раз страница открылась, он доступен. Если путь не сработал — пробуем другой и запоминаем рабочий.
// Записи (POST/PATCH/DELETE) повторяем другим путём только когда запрос точно не дошёл (ошибка сети), а не по таймауту — чтобы не задвоить.
function makeSmartFetch(direct) {
  const nfetch = window.fetch.bind(window), RK = "c048_route", PROXY = location.origin + "/sb";
  // на github.io нашего прокси /sb нет — там сразу ходим к базе напрямую
  const local = !/^https:$/.test(location.protocol) || /^(localhost|127\.|192\.168\.)/.test(location.hostname) || /\.github\.io$/.test(location.hostname);
  const saved = (() => { try { const v = JSON.parse(localStorage.getItem(RK) || "null"); return v && Date.now() - v.at < 6 * 3600e3 ? v.r : null; } catch (e) { return null; } })();
  let route = local ? "direct" : saved || "proxy";
  const remember = r => { route = r; try { localStorage.setItem(RK, JSON.stringify({ r, at: Date.now() })); } catch (e) {} };
  async function attempt(r, url, init, ms) {
    const ac = new AbortController(), outer = init.signal;
    if (outer) { if (outer.aborted) ac.abort(); else outer.addEventListener("abort", () => ac.abort(), { once: true }); }
    let timedOut = false; const tm = setTimeout(() => { timedOut = true; ac.abort(); }, ms);
    try {
      const res = await nfetch(r === "proxy" ? PROXY + url.slice(direct.length) : url, { ...init, signal: ac.signal });
      if (r === "proxy" && !res.headers.get("x-048-proxy")) { const e = new Error("proxy unavailable"); e.notSent = true; throw e; }
      return res;
    } catch (e) { if (timedOut) e.timedOut = true; throw e; }
    finally { clearTimeout(tm); }
  }
  return async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(direct) || local) return nfetch(input, init);
    const method = String(init.method || (input && input.method) || "GET").toUpperCase(), safe = method === "GET" || method === "HEAD";
    const first = route, second = first === "proxy" ? "direct" : "proxy";
    try { return await attempt(first, url, init, safe ? 20000 : 45000); }
    catch (e) {
      if (init.signal && init.signal.aborted) throw e;
      if (!safe && e.timedOut && !e.notSent) throw e;
      if (init.body && typeof ReadableStream !== "undefined" && init.body instanceof ReadableStream) throw e;
      const res = await attempt(second, url, init, safe ? 30000 : 45000);
      remember(second); return res;
    }
  };
}

export function createDb(cfg) {
  // Хранилище сессии: память + localStorage. В Telegram на iPhone localStorage иногда не сохраняет данные,
  // и при возврате в приложение (свернул → открыл) библиотека «теряла» вход. Память держит сессию, пока открыто приложение.
  const mem = {};
  const storage = {
    getItem: k => { if (k in mem) return mem[k]; try { return localStorage.getItem(k); } catch (e) { return null; } },
    setItem: (k, v) => { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} },
    removeItem: k => { delete mem[k]; try { localStorage.removeItem(k); } catch (e) {} },
  };
  const sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage }, global: { fetch: makeSmartFetch(cfg.SUPABASE_URL.replace(/\/$/, "")) } });
  const L = cfg.LEAGUE;
  // Подстраховка: если сессия всё же пропала, а мы внутри Telegram — тихо входим заново тем же initData и повторяем действие
  let tgInitData = null;
  async function ensureSession() {
    const { data } = await sb.auth.getSession(); if (data.session) return data.session;
    if (tgInitData) { try { await signInTelegram(tgInitData); } catch (e) {} const r = await sb.auth.getSession(); return r.data.session; }
    return null;
  }
  const authLost = e => /not signed in|JWT|jwt|not a member/.test(String((e && e.message) || ""));
  const rpc = async (fn, args) => {
    await ensureSession();
    let { data, error } = await sb.rpc(fn, { p_league: L, ...args });
    if (error && authLost(error) && tgInitData) { try { await signInTelegram(tgInitData); } catch (e) {} ({ data, error } = await sb.rpc(fn, { p_league: L, ...args })); }
    if (error) throw error; return data;
  };

  // ---------- вход ----------
  async function session() { const { data } = await sb.auth.getSession(); return data.session; }
  async function signInTelegram(initData) {
    tgInitData = initData;
    const { data, error } = await sb.functions.invoke("telegram-auth", { body: { initData, league: L } });
    if (error || !data || !data.session) throw new Error((data && data.error) || (error && error.message) || "telegram auth failed");
    await sb.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    return data;
  }
  async function signInGoogle() { const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } }); if (error) throw error; }
  async function signInEmail(email) { const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } }); if (error) throw error; }
  async function signOut() { await sb.auth.signOut(); }
  async function me() {
    const s = await session(); if (!s) return null;
    const [{ data: m }, { data: p }] = await Promise.all([ // два запроса параллельно, а не по очереди
      sb.from("league_members").select("role, player_id").eq("league_id", L).eq("user_id", s.user.id).maybeSingle(),
      sb.from("profiles").select("display_name").eq("user_id", s.user.id).maybeSingle()]);
    return { id: s.user.id, role: m ? m.role : null, playerId: m ? m.player_id : null, name: (p && p.display_name) || s.user.user_metadata?.name || s.user.email || "" };
  }
  async function ensureProfile(name) {
    const s = await session(); if (!s) return;
    const { data } = await sb.from("profiles").select("user_id").eq("user_id", s.user.id).maybeSingle();
    if (!data) await sb.from("profiles").insert({ user_id: s.user.id, display_name: name || s.user.user_metadata?.name || s.user.email || "" });
  }
  async function joinOpen() { return rpc("join_open", {}); }

  // ---------- загрузка ----------
  const toPlayer = p => ({ id: p.id, name: p.name, active: p.active, userId: p.user_id || null, avatar: p.avatar || null, level: p.level != null ? +p.level : null, eloStart: p.elo_start ?? 1500, confirmed: !!p.elo_confirmed, contacts: p.contacts || {}, bio: p.bio || "", levelStatus: p.level_status || "ok", levelClaim: p.level_claim != null ? +p.level_claim : null, eloAdj: Array.isArray(p.elo_adj) ? p.elo_adj : [], label: p.label || "" });
  const toTournament = t => ({ id: t.id, seq: t.seq || 0, name: t.name, date: t.date, status: t.status, format: t.format, courts: t.courts, participantIds: t.participant_ids || [], teams: t.teams || [],
    scoring: t.scoring || {}, rounds: t.rounds || null, money: t.money || {}, s: t.settings || {} });
  const toGame = g => ({ id: g.id, tournamentId: g.tournament_id, round: g.round, court: g.court, courtName: g.court_name || null, teamA: g.team_a, teamB: g.team_b, scoreA: g.score_a, scoreB: g.score_b, label: g.label || null });
  const toReg = r => ({ tournamentId: r.tournament_id, playerId: r.player_id, status: r.status, paid: !!r.paid, at: r.created_at, team: r.team_no ?? null, approval: r.approval || "ok", addedBy: r.added_by || null });
  async function loadAll() {
    await ensureSession();
    const q = t => sb.from(t).select("*").eq("league_id", L);
    const [players, tournaments, games, regs, lg, adm] = await Promise.all([q("players"), q("tournaments_public"), q("games"), q("registrations"), sb.from("leagues").select("settings").eq("id", L).maybeSingle(),
      sb.from("league_members").select("user_id, player_id").eq("league_id", L).in("role", ["owner", "admin"])]);
    for (const r of [players, tournaments, games, regs]) if (r.error) throw r.error;
    return {
      league: (lg && !lg.error && lg.data && lg.data.settings) || {},
      players: players.data.map(toPlayer),
      tournaments: tournaments.data.map(toTournament).sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.seq - b.seq),
      games: games.data.map(toGame),
      registrations: regs.data.map(toReg),
      // игроки-админы лиги (для плашки «admin» в рейтинге и профиле): привязанный игрок или игрок с тем же аккаунтом
      admins: adm && !adm.error ? [...new Set((adm.data || []).map(m => m.player_id || ((players.data || []).find(p => p.user_id === m.user_id && p.active !== false) || {}).id).filter(Boolean))] : [],
    };
  }

  // ---------- игрок ----------
  async function createMyPlayer(name, level, source, contacts) { return rpc("create_my_player", { p_name: name, p_level: level, p_source: source, p_contacts: contacts || {} }); }
  async function updateMyCard(name, avatar, contacts, bio) { return rpc("update_my_card", { p_name: name, p_avatar: avatar || null, p_contacts: contacts || {}, p_bio: bio || null }); }
  async function reviewLevel(pid, action, level) { return rpc("review_level", { p_player: pid, p_action: action, p_level: level ?? null }); }
  async function submitQuiz(answers, score) { return rpc("submit_quiz", { p_answers: answers, p_score: score }); }
  async function adjustMyLevel(level) { return rpc("adjust_my_level", { p_level: level }); }
  async function register(tid, team, partner) { return rpc("register_tournament", { p_tournament: tid, p_team: team ?? null, p_partner: partner || null }); }
  async function adminMembers() { const r = await rpc("admin_members", {}); return (r || []).map(m => ({ userId: m.user_id, role: m.role, playerId: m.player_id, name: m.display_name || "", username: m.tg_username || "", tgId: m.tg_id, joined: m.joined_at, seen: m.last_sign_in })); }
  async function resetPlayer(pid) { return rpc("reset_player", { p_player: pid }); }
  async function reviewRegistration(tid, pid, action) { return rpc("review_registration", { p_tournament: tid, p_player: pid, p_action: action }); }
  async function promoteReserve(tid) { return rpc("promote_reserve", { p_tournament: tid }); }
  async function unregister(tid) { return rpc("unregister_tournament", { p_tournament: tid }); }
  async function setDisplayName(name) { await ensureSession(); const s = await session(); if (!s) return; const { error } = await sb.from("profiles").update({ display_name: name }).eq("user_id", s.user.id); if (error) throw error; }

  // ---------- админ ----------
  async function saveTournament(t) { await ensureSession();
    const row = { id: t.id, league_id: L, seq: t.seq || 0, name: t.name, date: t.date || null, status: t.status || "scheduled", format: t.format || "americano", courts: t.courts || null,
      participant_ids: t.participantIds || [], teams: t.teams || [], scoring: t.scoring || {}, rounds: t.rounds || null, settings: t.s || {} };
    if (t.money) row.money = t.money;
    const { error } = await sb.from("tournaments").upsert(row, { onConflict: "league_id,id" }); if (error) throw error;
  }
  // ---------- проведение турнира: матчи ----------
  const gameRow = g => ({ id: g.id, league_id: L, tournament_id: g.tournamentId, round: g.round, court: g.court ?? null, court_name: g.courtName ?? null, team_a: g.teamA, team_b: g.teamB, score_a: g.scoreA ?? null, score_b: g.scoreB ?? null, label: g.label || null });
  async function saveGames(games) { if (!games.length) return; await ensureSession(); const { error } = await sb.from("games").upsert(games.map(gameRow), { onConflict: "league_id,id" }); if (error) throw error; }
  async function saveScore(gid, a, b) { await ensureSession(); const { error } = await sb.from("games").update({ score_a: a, score_b: b }).eq("league_id", L).eq("id", gid); if (error) throw error; }
  async function deleteGames(ids) { if (!ids.length) return; await ensureSession(); const { error } = await sb.from("games").delete().eq("league_id", L).in("id", ids); if (error) throw error; }
  async function deleteTournament(tid) { await ensureSession();
    // матчи удаляем явно (в базе они и так удаляются каскадом вместе с турниром — это подстраховка, чтобы рейтинг не учёл «осиротевшие» игры)
    await sb.from("games").delete().eq("league_id", L).eq("tournament_id", tid);
    const { error } = await sb.from("tournaments").delete().eq("league_id", L).eq("id", tid); if (error) throw error; }
  async function setRegistration(tid, pid, patch) { await ensureSession(); const { error } = await sb.from("registrations").update(patch).eq("league_id", L).eq("tournament_id", tid).eq("player_id", pid); if (error) throw error; }
  async function removeRegistration(tid, pid) { await ensureSession(); const { error } = await sb.from("registrations").delete().eq("league_id", L).eq("tournament_id", tid).eq("player_id", pid); if (error) throw error; }
  async function addRegistration(tid, pid, status, team) { await ensureSession(); const { error } = await sb.from("registrations").upsert({ league_id: L, tournament_id: tid, player_id: pid, status: status || "main", paid: false, team_no: team ?? null, approval: "ok", created_at: new Date().toISOString() }, { onConflict: "league_id,tournament_id,player_id" }); if (error) throw error; }
  async function updatePlayer(pid, patch) { await ensureSession();
    const row = {}; if ("level" in patch) row.level = patch.level; if ("eloStart" in patch) row.elo_start = patch.eloStart; if ("confirmed" in patch) row.elo_confirmed = patch.confirmed; if ("eloAdj" in patch) row.elo_adj = patch.eloAdj; if ("label" in patch) row.label = patch.label || null; if ("active" in patch) row.active = patch.active; if ("name" in patch) row.name = patch.name; if ("levelStatus" in patch) row.level_status = patch.levelStatus;
    const { error } = await sb.from("players").update(row).eq("league_id", L).eq("id", pid); if (error) throw error;
  }
  // настройки лиги (партнёр и т.п.): читаем свежие и дописываем, чтобы не затереть остальное (языки, open_join…)
  async function saveLeagueSettings(patch) { await ensureSession();
    const cur = await sb.from("leagues").select("settings").eq("id", L).maybeSingle(); if (cur.error) throw cur.error;
    const settings = { ...((cur.data && cur.data.settings) || {}), ...patch };
    const { data, error } = await sb.from("leagues").update({ settings }).eq("id", L).select("id"); if (error) throw error;
    if (!data || !data.length) throw new Error("no rights to change league settings"); return settings; }
  // нажатия на ссылки партнёра: пишем тихо, ошибки не мешают пользователю
  async function trackClick(kind, place, tid) { const s = await session(); if (!s) return;
    await sb.from("partner_clicks").insert({ league_id: L, kind, place: place || null, tournament_id: tid || null }); }
  async function partnerClicks(sinceIso) { await ensureSession();
    const { data, error } = await sb.from("partner_clicks").select("kind,place,tournament_id,user_id,at").eq("league_id", L).gte("at", sinceIso).order("at", { ascending: false }).limit(5000);
    if (error) throw error; return data || []; }
  // журнал действий (видят только редакторы/админы — так настроен доступ к logs в базе)
  async function listLogs(before, limit = 100) { let q = sb.from("logs").select("id,at,user_id,action").eq("league_id", L).order("id", { ascending: false }).limit(limit); if (before) q = q.lt("id", before); const { data, error } = await q; if (error) throw error; return (data || []).map(r => ({ id: r.id, at: r.at, userId: r.user_id, action: r.action || "" })); }
  async function addLog(action) { const s = await session(); await sb.from("logs").insert({ league_id: L, user_id: s ? s.user.id : null, action }); }
  async function listMembers() {
    const { data, error } = await sb.from("league_members").select("user_id, role, player_id").eq("league_id", L); if (error) throw error;
    const names = await profileNames((data || []).map(m => m.user_id));
    return (data || []).map(m => ({ userId: m.user_id, role: m.role, playerId: m.player_id, name: names[m.user_id] || "" }));
  }
  async function setMemberRole(userId, role) { return rpc("set_member_role", { p_user: userId, p_role: role }); }
  async function profileNames(ids) {
    if (!ids.length) return {};
    const { data, error } = await sb.rpc("member_names", { p_league: L }); if (error) throw error;
    const want = new Set(ids); return Object.fromEntries((data || []).filter(p => want.has(p.user_id)).map(p => [p.user_id, p.display_name]));
  }

  // ---------- игры игроков (вкладка «Игры»): всё через функции базы — они проверяют, что игрок участник / создатель ----------
  async function createGame(t, partner) { return rpc("create_game", { p_id: t.id, p_seq: t.seq || 0, p_name: t.name, p_date: t.date, p_settings: t.s || {}, p_partner: partner || null }); }
  async function gameTeams(tid, teams) { return rpc("game_set_teams", { p_tournament: tid, p_teams: teams }); }
  async function gameScore(tid, teams, sets) { return rpc("game_score", { p_tournament: tid, p_teams: teams, p_sets: sets }); }
  async function gameDispute(tid, reason) { return rpc("game_dispute", { p_tournament: tid, p_reason: reason }); }
  async function gameResolve(tid, action) { return rpc("game_resolve", { p_tournament: tid, p_action: action }); }
  async function gameCancel(tid) { return rpc("game_cancel", { p_tournament: tid }); }
  // ---------- группа сообщества (анонсы) ----------
  async function leagueGroup() { try { return await rpc("league_group", {}); } catch (e) { return null; } }
  async function announceTournament(tid) { return rpc("announce_tournament", { p_tournament: tid }); }
  async function connectGroup(action) { await ensureSession(); const { data, error } = await sb.functions.invoke("games-notify", { body: { action: action || "connect", league: L } }); if (error) throw error; return data || {}; }
  // «подтолкнуть» рассылку бота сразу после действия (иначе — в течение 5 минут по расписанию); ошибки не важны
  function kick() { try { sb.functions.invoke("games-notify", { body: {} }).catch(() => {}); } catch (e) {} }

  // ---------- живые обновления ----------
  // фото приза → Storage (бакет prizes, публичный на чтение); в турнире храним только ссылку
  async function uploadPrizePhoto(tid, blob) {
    await ensureSession();
    const path = `${L}/${tid}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await sb.storage.from("prizes").upload(path, blob, { contentType: "image/jpeg", upsert: false }); if (error) throw error;
    return sb.storage.from("prizes").getPublicUrl(path).data.publicUrl;
  }
  // Живые обновления. Канал сам переподключается (сон ноутбука, фон телефона, смена сети, протухший токен);
  // onStatus(up, reconnected): после переподключения приложение один раз перечитывает данные — пропущенные события не теряются.
  function subscribe(onChange, onStatus) {
    let ch = null, dead = false, wasUp = false, retry = 0, timer = null;
    const open = async () => {
      if (dead) return; clearTimeout(timer);
      try { await ensureSession(); const { data } = await sb.auth.getSession(); if (data && data.session && sb.realtime && sb.realtime.setAuth) sb.realtime.setAuth(data.session.access_token); } catch (e) {}
      const old = ch, c = sb.channel("league-" + L + "-" + Date.now().toString(36)); ch = c;
      if (old) { try { sb.removeChannel(old); } catch (e) {} }
      for (const t of ["players", "tournaments", "games", "registrations"]) c.on("postgres_changes", { event: "*", schema: "public", table: t, filter: "league_id=eq." + L }, () => onChange(t));
      c.subscribe(status => {
        if (c !== ch || dead) return; // старый канал, который мы сами закрыли
        if (status === "SUBSCRIBED") { retry = 0; const re = wasUp; wasUp = true; if (onStatus) onStatus(true, re); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          if (onStatus) onStatus(false, false);
          timer = setTimeout(open, Math.min(30000, 1000 * 2 ** retry++)); wasUp = true; // при следующем SUBSCRIBED — перечитать данные
        }
      });
    };
    open();
    return { close: () => { dead = true; clearTimeout(timer); if (ch) sb.removeChannel(ch); }, restart: () => { retry = 0; open(); },
      healthy: () => !!ch && ch.state === "joined" };
  }

  return { sb, league: L, session, signInTelegram, signInGoogle, signInEmail, signOut, me, ensureProfile, joinOpen, loadAll,
    listLogs, createMyPlayer, updateMyCard, adjustMyLevel, reviewLevel, submitQuiz, register, unregister, reviewRegistration, resetPlayer, adminMembers, promoteReserve, setDisplayName,
    createGame, gameTeams, gameScore, gameDispute, gameResolve, gameCancel, leagueGroup, announceTournament, connectGroup, kick,
    uploadPrizePhoto, saveTournament, deleteTournament, saveGames, saveScore, deleteGames, setRegistration, removeRegistration, addRegistration, updatePlayer, addLog, saveLeagueSettings, trackClick, partnerClicks, listMembers, setMemberRole, profileNames, subscribe };
}
