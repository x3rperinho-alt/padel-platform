// 048 Padel Community — турниры по уровням с записью, рейтинг Эло по анкете, профили. Счёт вносит только админ.
import { CONFIG } from "./config.js";
import { createDb } from "./db.js";
import { bootstrap, saveCache } from "./auth.js";
import { courtMix, americanoSchedule, americanoNext, teamNextRound, defaultAmericanoRounds, mexicanoRound, swissRound, kotcRound, kotcFinal, balanceTeams, roundRobinSchedule, playerTable, teamTable, playoffFirst, playoffNext, playoffPlaces, isBracket, sfinalGroupGames, sfinalGroupTables, sfinalStage2, sfinalTable, sfinalPlaces, gpoMakeGroups, gpoGroupRounds, gpoState, gpoPlaces, gpoParseLabel, gpoPreview } from "./engine.js";
import { t, setLang, getLang, detectLang, LANGS, dateFmt, quiz, quizLevel, quizElo } from "./i18n.js";
import { createGames, timeRangeHtml, shiftEnd } from "./games.js";

// телефон мог взять новый app.js, а остальные файлы — из старого кэша (тогда вместо текста видны ключи вроде guest_bar).
// Тогда один раз принудительно обновляем файлы и перезапускаем. При новых текстах в i18n.js — менять ключ проверки на самый новый.
if (t("guest_reg_btn") === "guest_reg_btn") {
  try { if (!sessionStorage.getItem("c048_fix")) { sessionStorage.setItem("c048_fix", "1");
    Promise.all(["i18n.js", "games.js", "auth.js", "engine.js", "db.js", "community.css", "theme.css", "index.html"].map(f => fetch(f, { cache: "reload" }).catch(() => {})))
      .then(() => location.reload()); } } catch (e) {}
}

setLang(detectLang(null));
const db = createDb(CONFIG);
const BOOT = await bootstrap(db);
setLang(detectLang(BOOT.tgLang));

(() => {
  // 1 уровень = 1000 Эло, поэтому делитель и K в 5 раз больше классических (400 и 32): поведение то же, что было
  const CONFIRM_N = 3;
  // ---------- Эло: правила (одни для всех, см. «Как считается Эло» во вкладке «Рейтинг») ----------
  // 1 уровень = 1000 Эло (как в Raketo: 2.434 → 2434).
  // Ожидание пары: E = 1 / (1 + 10^((Эло соперников − Эло пары) / 1000)), Эло пары — среднее двух игроков,
  //   берётся на НАЧАЛО турнира (внутри турнира рейтинг не «плывёт» от порядка матчей).
  // Результат S: победа 1, ничья 0.5, поражение 0.
  // Матч: Δ = 20 × (1 + до 0.5 за разницу счёта: +0.05 за каждое очко, максимум с разницы 10) × (S − E).
  //   Равные пары, победа 11:10 → +10; победа 16:5 → +15; поражение — столько же со знаком минус.
  // Турнир: итог игрока ограничен ±75 (если сумма больше — все матчи турнира пропорционально уменьшаются).
  // Итого: чтобы сдвинуться на подуровень (≈300 Эло, например D → D+), нужно минимум 4 очень сильных турнира.
  const ELO = { K: 20, DIV: 1000, MARGIN_MAX: 10, MARGIN_BONUS: 0.5, T_CAP: 75 };
  const eloMargin = diff => 1 + Math.min(Math.abs(diff), ELO.MARGIN_MAX) / ELO.MARGIN_MAX * ELO.MARGIN_BONUS;
  const eloExpect = (own, opp) => 1 / (1 + Math.pow(10, (opp - own) / ELO.DIV));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const byId = (arr, id) => arr.find(x => x.id === id);
  // сегодняшняя дата по местному времени (toISOString дал бы UTC — в Киеве с 00:00 до 02–03:00 это ещё «вчера»)
  const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const uid = () => "t_" + Math.random().toString(36).slice(2, 10);
  const state = { players: [], tournaments: [], games: [], registrations: [], league: {}, tab: "tournaments", view: {} };
  // режим просмотра: без анкеты можно всё смотреть, но ничего нельзя делать (записаться, создать игру и т.д.)
  try { state.guest = localStorage.getItem("c048_guest") === "1"; } catch (e) { state.guest = false; }
  const GUEST_OK = new Set(["t-tab","note-toggle","prz-zoom","open-t","open-t-tab","t-back","fmt-rules","fmt-info","open-profile","p-back","s-col","s-how","s-league","s-open","live-tab","live-round","gpo-tab","gpo-br","lv-group","tt-tab","toggle-rounds","toggle-ach","mh-all","elo-how","facts-toggle","facts-copy","split-toggle","vis-f","disc-filter","st-r","r-active","open-link","open-tg","copy-nick","g-tab","g-kind","g-lv","g-open","g-back","ob-source","ob-save","quiz-save","quiz-start","quiz-ans","quiz-back","field-ok","guest-on","guest-go"]);
  Object.assign(state, BOOT.data);
  const U = BOOT.user;
  const isAdmin = () => U && (U.role === "owner" || U.role === "admin");
  const canEdit = () => isAdmin() || (U && U.role === "editor");
  // свой игрок: сначала тот, что привязан к аккаунту в лиге (league_members.player_id), потом активный с моим userId
  const myPlayer = () => (U.playerId && state.players.find(p => p.id === U.playerId && p.userId === U.id))
    || state.players.find(p => p.userId === U.id && p.active) || state.players.find(p => p.userId === U.id) || null;
  const medalCls = n => n === 1 ? "gold" : n === 2 ? "silver" : n === 3 ? "bronze" : ""; // кружки мест: золото, серебро, бронза
  const meCls = id => { const m = myPlayer(); return m && m.id === id ? "me" : ""; }; // своя строка в списках — подсвечена
  // дружеский турнир из вкладки «Игры» ведёт тот, кто его создал (плюс админы)
  const canEditT = tt => canEdit() || (!!tt && !!tt.s && tt.s.kind === "ftour" && tt.status !== "played" && !!myPlayer() && tt.s.created_by === myPlayer().id); // после завершения — только админ (как в базе)
  // форматы, которые видит организатор: «Финал сезона», «King of the Court + финал» и старый «Плей-офф» — только для админов и редакторов 048 (уже выбранный формат не прячем)
  const STAFF_F = ["sfinal", "kotc_am", "playoff"], FMT_ALL = ["americano", "team_americano", "mexicano", "swiss", "kotc_am", "kotc", "playoff", "gpo", "sfinal"];
  const fmtAllowed = (list, cur) => list.filter(x => !STAFF_F.includes(x) || canEdit() || x === cur);
  const fmtRulesBtn = cur => `<button type="button" class="btn sm ghost fr-btn" data-act="fmt-rules" data-val="${cur}">📖 ${t("fmt_rules_btn")}</button>`;
  const isGameT = tt => !!(tt && tt.s && ["match", "friendly", "ftour"].includes(tt.s.kind));
  // тестовый турнир: видят только админы; в Эло, статистику, ачивки, сезон и скидки не идёт
  const isTestT = tt => !!(tt && tt.s && tt.s.test);
  const testIds = () => new Set(state.tournaments.filter(isTestT).map(tt => tt.id));

  // ---------- «на главный экран»: в Telegram — родная функция (откроет мини-приложение с входом), в браузере Android — установка PWA ----------
  const tgApp = window.Telegram && window.Telegram.WebApp;
  let homeMode = null, pwaPrompt = null;
  const homeBtnEl = () => document.getElementById("homeBtn");
  const showHome = mode => { homeMode = mode; const b = homeBtnEl(); if (b) b.hidden = false; };
  const hideHome = () => { homeMode = null; const b = homeBtnEl(); if (b) b.hidden = true; };
  if (tgApp && tgApp.initData && tgApp.isVersionAtLeast && tgApp.isVersionAtLeast("8.0") && tgApp.checkHomeScreenStatus) {
    try { tgApp.checkHomeScreenStatus(st => { if (st === "missed" || st === "unknown") showHome("tg"); }); } catch (e) {}
    try { tgApp.onEvent("homeScreenAdded", () => { hideHome(); toast(t("home_added")); }); } catch (e) {}
  } else window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); pwaPrompt = e; showHome("pwa"); });
  async function addToHome() {
    if (homeMode === "tg") {
      const go = () => { try { tgApp.addToHomeScreen(); } catch (e) { err(e); } };
      // на iPhone Telegram открывает свою страницу в Safari, а там кнопка «Поделиться» спрятана в «⋯» — подсказываем заранее
      if (tgApp.platform === "ios" && tgApp.showPopup) { try { tgApp.showPopup({ title: t("home_add_long"), message: t("home_ios_hint"), buttons: [{ id: "go", type: "default", text: t("home_ios_ok") }, { type: "cancel" }] }, id => { if (id === "go") go(); }); return; } catch (e) {} }
      go();
    }
    else if (homeMode === "pwa" && pwaPrompt) { pwaPrompt.prompt(); try { const r = await pwaPrompt.userChoice; if (r.outcome === "accepted") { hideHome(); toast(t("home_added")); } } catch (e) {} }
  }

  // ---------- уровни ----------
    // Буквы по шкале Raketo (уровень = Эло / 1000). Выше B+ (4.5) Raketo границ не дал — A-, A, A+ взяты с шагом как у B+.
  const letter = lv => lv == null ? "—" : lv < 1.9 ? "D-" : lv < 2.2 ? "D" : lv < 2.5 ? "D+" : lv < 2.75 ? "C-" : lv < 3.1 ? "C" : lv < 3.5 ? "C+" : lv < 3.75 ? "B-" : lv < 4 ? "B" : lv < 4.5 ? "B+" : lv < 5 ? "A-" : lv < 6 ? "A" : "A+";
  // кусочно-линейный перевод по опорным точкам [из, в]
  const interp = (pts, v) => { if (v <= pts[0][0]) return pts[0][1]; for (let k = 1; k < pts.length; k++) { const [x0, y0] = pts[k - 1], [x1, y1] = pts[k]; if (v <= x1) return y0 + (y1 - y0) * (v - x0) / (x1 - x0); } return pts[pts.length - 1][1]; };
  // Перевод «буква в букву»: границы букв чужого приложения → те же буквы в шкале Raketo, внутри буквы — пропорционально
  const PADO_ELO = [[0, 1], [750, 1.9], [1000, 2.2], [1300, 2.5], [1600, 2.75], [1900, 3.1], [2200, 3.5], [2500, 3.75], [2800, 4], [3100, 4.5], [3400, 5], [3700, 6], [4000, 7]];
  const PADO_IND = [[0, 1], [1, 1.9], [1.5, 2.2], [2, 2.5], [2.5, 2.75], [3, 3.1], [3.5, 3.5], [4, 3.75], [4.5, 4], [5, 4.5], [5.5, 5], [6.5, 6], [7, 7]];
  // Playtomic: E→D-, D→D, D+→D+, C→C-…C, C+→C+, B→B-…B+, A→A-…A+
  const PLAYTOMIC = [[0, 1], [1, 1.9], [2, 2.2], [2.5, 2.5], [4, 3.1], [5, 3.5], [6, 4.5], [7, 7]];
  const toRaketo = (src, v) => { if (v == null || v === "" || isNaN(+v)) return null; v = +v;
    const r = src === "pado" ? (v > 7 ? interp(PADO_ELO, Math.min(v, 4000)) : interp(PADO_IND, v)) : src === "playtomic" ? interp(PLAYTOMIC, Math.min(v, 7)) : v;
    return Math.round(r * 1000) / 1000; };
  // шкала как в Raketo: Эло = уровень × 1000 (2.434 → 2434). Pado / Playtomic тоже просто × 1000.
  const levelElo = lv => lv == null ? 2500 : Math.round(+lv * 1000);
  const fmtLv = lv => lv == null || lv === "" ? "—" : String(+(+lv).toFixed(3));
  const letterClass = l => !l || l === "—" ? "" : "lv-" + l[0].toLowerCase();
  const levelBadge = (lv, size) => `<span class="lvb ${letterClass(letter(lv))} ${size || ""}" title="${lv ?? ""}">${letter(lv)}</span>`;
  // уровни турнира буквами: D / C / B / A — подряд идущие; крайние без границы (D — «от нуля», A — «без верха»)
  const LV_G = [["D", 0, 2.499], ["C", 2.5, 3.499], ["B", 3.5, 4.499], ["A", 4.5, 7]];
  const lvLetters = s => { const a = s.level_min, b = s.level_max; if (a == null && b == null) return [];
    return LV_G.filter(([, lo, hi]) => (a == null || hi >= +a) && (b == null || lo <= +b)).map(g => g[0]); };
  // точно ли границы совпадают с буквами (тогда подпись «D» / «C–B» вместо цифр)
  const lvExact = s => { const a = s.level_min, b = s.level_max; if (a == null && b == null) return null;
    const lo = a == null || +a <= 0.01 ? 0 : LV_G.findIndex(g => Math.abs(g[1] - a) < 0.006);
    const hi = b == null || +b >= 7 ? LV_G.length - 1 : LV_G.findIndex(g => Math.abs(g[2] - b) < 0.011);
    if (lo < 0 || hi < 0 || lo > hi) return null; return lo === hi ? LV_G[lo][0] : LV_G[lo][0] + "–" + LV_G[hi][0]; };
  function setLvLetters(s, L) {
    if (L === "all") { s.level_min = null; s.level_max = null; return; }
    let cur = lvLetters(s); const at = x => LV_G.findIndex(g => g[0] === x);
    if (cur.includes(L)) { const i = cur.indexOf(L); cur = i === 0 || i === cur.length - 1 ? cur.filter(x => x !== L) : [L]; } else cur = cur.concat(L);
    if (!cur.length) { s.level_min = null; s.level_max = null; return; }
    const is = cur.map(at), lo = Math.min(...is), hi = Math.max(...is);
    s.level_min = lo === 0 ? null : LV_G[lo][1]; s.level_max = hi === LV_G.length - 1 ? null : LV_G[hi][2];
  }
  // подуровни для выбора «від … до …» (границы как в letter())
  const LV_S = [["D-", 0, 1.899], ["D", 1.9, 2.199], ["D+", 2.2, 2.499], ["C-", 2.5, 2.749], ["C", 2.75, 3.099], ["C+", 3.1, 3.499], ["B-", 3.5, 3.749], ["B", 3.75, 3.999], ["B+", 4, 4.499], ["A-", 4.5, 4.999], ["A", 5, 5.999], ["A+", 6, 7]];
  const lvSelHtml = s => {
    const a = s.level_min, b = s.level_max, f2 = x => (+x).toFixed(2);
    const fi = a == null || +a <= 0.01 ? -1 : LV_S.findIndex(g => Math.abs(g[1] - a) < 0.006);
    const ti = b == null || +b >= 6.99 ? -1 : LV_S.findIndex(g => Math.abs(g[2] - b) < 0.011);
    const from = `<option value="" ${fi === -1 && (a == null || +a <= 0.01) ? "selected" : ""}>${t("lv_any_from")}</option>` +
      LV_S.slice(1).map((g, k) => `<option value="${g[1]}" ${fi === k + 1 ? "selected" : ""}>${g[0]} · ${t("lv_from_n", { n: f2(g[1]) })}</option>`).join("") +
      (fi === -1 && a != null && +a > 0.01 ? `<option value="${a}" selected>${t("lv_custom", { n: f2(a) })}</option>` : "");
    const to = LV_S.slice(0, -1).map((g, k) => `<option value="${g[2]}" ${ti === k ? "selected" : ""}>${g[0]} · ${t("lv_upto_n", { n: f2(g[2]) })}</option>`).join("") +
      `<option value="" ${ti === -1 && (b == null || +b >= 6.99) ? "selected" : ""}>${t("lv_any_to")}</option>` +
      (ti === -1 && b != null && +b < 6.99 ? `<option value="${b}" selected>${t("lv_custom", { n: f2(b) })}</option>` : "");
    return `<div class="grid2 lv-sel"><label class="field"><span class="lbl">${t("t_level_min")}</span><select data-act="tf-lvsel" data-val="min">${from}</select></label>
      <label class="field"><span class="lbl">${t("t_level_max")}</span><select data-act="tf-lvsel" data-val="max">${to}</select></label></div>`;
  };
  const CLUBS_DEF = ["Dynamica", "Padel Point", "Beat на Фонтане", "Beat на Шевченка", "UnderAir", "Yellow Padel Club", "JustPadel"];
  const CLUBS = CLUBS_DEF.slice(); // массив меняем на месте — games.js держит ссылку на него
  const clubsCfg = () => { const c = (state.league || {}).clubs; return Array.isArray(c) && c.length ? c : CLUBS_DEF.map(name => ({ name, geo: "" })); };
  const syncClubs = () => { const n = clubsCfg().map(c => c.name).filter(Boolean); CLUBS.splice(0, CLUBS.length, ...n); };
  syncClubs(); // клубы из настроек лиги — сразу при запуске (раньше обращение шло до объявления CLUBS и роняло приложение)
  // координаты: «46.43, 30.75» или ссылка Google Maps (из неё вытаскиваем @lat,lng / q=lat,lng)
  const parseGeo = v => { const x = String(v || "").trim(); if (!x) return "";
    const m = /(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/.exec(decodeURIComponent(x)); if (m) return `${(+m[1]).toFixed(6)},${(+m[2]).toFixed(6)}`;
    return /^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.)/.test(x) ? x : ""; };
  const mapUrl = (place, geo) => { const g = parseGeo(geo || ((clubsCfg().find(c => c.name === place) || {}).geo));
    if (/^https:/.test(g)) return g; if (g) return `https://www.google.com/maps/search/?api=1&query=${g}`;
    return place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place + " padel Одеса")}` : ""; };
  // уровень турнира для плашек: вся буква целиком — «D Unlim»
  // «1 призове місце / 2 призові місця / 5 призових місць» (en: 1 prize place / 2 prize places)
  const plForm = n => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? "one" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "few" : "many"; };
  const prizePlaces = n => t("prize_pl_" + plForm(n), { n });
  const lvTag = s => { const r = rangeLabel(s); return /^[A-D]$/.test(r) ? r + " Unlim" : r; };
  const rangeLabel = s => { const ex = lvExact(s); if (ex) return ex; const a = s.level_min != null ? letter(+s.level_min) : null, b = s.level_max != null ? letter(+s.level_max) : null; return !a && !b ? t("all_levels") : a && b ? (a === b ? a : a + " – " + b) : a ? t("lv_from", { l: a }) : t("lv_upto", { l: b }); }; // «від D», а не «D+» — чтобы не путать с подуровнем D+

  // ---------- Эло: старт из анкеты, K удвоен пока не подтверждён (меньше 3 турниров и не подтверждён админом) ----------
  function orderedGames() {
    const tOrder = {}; state.tournaments.forEach((tt, i) => tOrder[tt.id] = i);
    const tst = testIds();
    return state.games.filter(g => !tst.has(g.tournamentId)).sort((a, b) => (tOrder[a.tournamentId] || 0) - (tOrder[b.tournamentId] || 0) || a.round - b.round || (a.court || 0) - (b.court || 0));
  }
  // Эло пересчитывается один раз за перерисовку экрана, а не в каждом блоке заново
  let _inR = false; function computeElo() { return _inR ? Enow() : computeElo0(); }
  function computeElo0() {
    const r = {}, tp = {}, st = {}, seq = {}, adj = {};
    state.players.forEach(p => { r[p.id] = p.eloStart || 1500; tp[p.id] = new Set(); st[p.id] = { g: 0, w: 0, l: 0, d: 0 }; });
    // ручные правки админа: «после турнира X Эло игрока = N»
    const overrides = []; state.players.forEach(p => (p.eloAdj || []).forEach(o => o && o.value != null && overrides.push({ pid: p.id, after: o.after || null, value: +o.value, at: o.at })));
    const applyOv = after => overrides.filter(o => o.after === after && !o.done).forEach(o => { o.done = true; if (r[o.pid] == null) return; (adj[o.pid] = adj[o.pid] || []).push({ after, from: r[o.pid], to: o.value, at: o.at }); r[o.pid] = o.value; });
    applyOv(null);
    // игры вкладки «Игры»: дружеский матч, отменённая игра и оспоренный счёт (пока админ не решил) в Эло не идут
    const tInfo = {}; state.tournaments.forEach(tt => tInfo[tt.id] = tt);
    const noElo = tt => !!tt && (tt.format === "sfinal" || (!!tt.s && (tt.s.kind === "friendly" || tt.status === "cancelled" || (!!tt.s.dispute && !tt.s.dispute.done))));
    // у матча 2×2 победитель — по сетам (в самой игре хранится сумма геймов, от неё — бонус за разницу)
    const setsRes = tt => { const ss = tt && tt.s && tt.s.kind === "match" && tt.s.sets; if (!ss || !ss.length) return null; let a = 0, b = 0; ss.forEach(([x, y]) => { if (x > y) a++; else if (y > x) b++; }); return a > b ? 1 : a < b ? 0 : null; };
    const byT = {}; orderedGames().forEach(g => { if (g.scoreA == null || g.scoreB == null || g.scoreA + g.scoreB <= 0) return; if (noElo(tInfo[g.tournamentId])) return; (byT[g.tournamentId] = byT[g.tournamentId] || []).push(g); });
    const tIds = state.tournaments.map(tt => tt.id).filter(id => byT[id]); Object.keys(byT).forEach(id => { if (!tIds.includes(id)) tIds.push(id); });
    const tsum = {};
    // правка админа «после X», где X выпал из Эло (оспоренный / отменённый матч) — применяется на месте X по порядку, а не в самом конце
    const inT = new Set(tIds), tPos = {}; state.tournaments.forEach((tt, i) => tPos[tt.id] = i);
    const applyGone = before => [...new Set(overrides.filter(o => !o.done && o.after && !inT.has(o.after) && tPos[o.after] != null && tPos[before] != null && tPos[o.after] < tPos[before]).map(o => o.after))].forEach(applyOv);
    tIds.forEach(tid => {
      applyGone(tid);
      const snap = { ...r }, avg = ids => ids.reduce((a, id) => a + (snap[id] ?? 1500), 0) / ids.length;
      const items = {}, sum = {}, isM = !!(tInfo[tid] && tInfo[tid].s && tInfo[tid].s.kind === "match"), sr = setsRes(tInfo[tid]);
      byT[tid].forEach(g => {
        const rA = avg(g.teamA), rB = avg(g.teamB), eA = eloExpect(rA, rB), m = eloMargin(g.scoreA - g.scoreB);
        const sA = sr != null ? sr : g.scoreA > g.scoreB ? 1 : g.scoreA < g.scoreB ? 0 : 0.5, dA = ELO.K * m * (sA - eA);
        g.teamA.concat(g.teamB).forEach(id => { if (!st[id]) return; st[id].g++; if (!isM) tp[id].add(tid);
          const inA = g.teamA.includes(id), own = inA ? g.scoreA : g.scoreB, opp = inA ? g.scoreB : g.scoreA, mine = inA ? g.teamA : g.teamB, them = inA ? g.teamB : g.teamA;
          const win = inA ? sA === 1 : sA === 0, loss = inA ? sA === 0 : sA === 1; if (!win && !loss) st[id].d++; else if (win) st[id].w++; else st[id].l++;
          const raw = inA ? dA : -dA; sum[id] = (sum[id] || 0) + raw;
          (items[id] = items[id] || []).push({ g, own, opp, win, loss, partner: mine.find(x => x !== id), opps: them, ownR: inA ? rA : rB, oppR: inA ? rB : rA, e: inA ? eA : 1 - eA, m, raw, d: raw }); });
      });
      Object.keys(items).forEach(id => {
        const total = sum[id], capped = Math.max(-ELO.T_CAP, Math.min(ELO.T_CAP, total)), f = total ? capped / total : 1;
        items[id].forEach(x => { x.d = x.raw * f; x.capped = f < 0.999; }); r[id] += capped;
        (tsum[id] = tsum[id] || {})[tid] = { raw: total, d: capped, before: snap[id], after: r[id] };
        seq[id] = (seq[id] || []).concat(items[id]);
      });
      applyOv(tid);
    });
    overrides.filter(o => !o.done).forEach(o => { o.done = true; if (r[o.pid] == null) return; (adj[o.pid] = adj[o.pid] || []).push({ after: o.after, from: r[o.pid], to: o.value, at: o.at }); r[o.pid] = o.value; }); // турнир удалён — правка всё равно действует
    const unconfirmed = {}; state.players.forEach(p => unconfirmed[p.id] = !p.confirmed && tp[p.id].size < CONFIRM_N);
    const tcount = {}; Object.keys(tp).forEach(id => tcount[id] = tp[id].size);
    const lastT = tIds[tIds.length - 1] || null;
    return { ratings: r, stats: st, unconfirmed, tcount, seq, tsum, adj, lastT };
  }
  // рейтинг: по умолчанию все; с переключателем «только активные» — те, кто сыграл хотя бы одну игру
  const board = onlyActive => { const E = computeElo(); return { E, list: state.players.filter(p => p.active && p.levelStatus === "ok" && (!onlyActive || ((E.stats[p.id] || {}).g || 0) > 0)).sort((a, b) => E.ratings[b.id] - E.ratings[a.id]) }; };
  const rActive = () => { if (state.view.rActive == null) { try { state.view.rActive = localStorage.getItem("r_active") === "1"; } catch (e) { state.view.rActive = false; } } return state.view.rActive; };

  // ---------- общие кусочки ----------
  const HOME_IC = `<svg class="home-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M12 11.5v5M9.5 14h5"/></svg>`;
  const SIL = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="24" r="12"/><path d="M8 60c2-14 12-22 24-22s22 8 24 22z"/></svg>`;
  const avatarHtml = (pid, sz) => { const p = byId(state.players, pid); sz = sz || 44; return p && p.avatar ? `<span class="avatar" style="width:${sz}px;height:${sz}px;"><img src="${esc(p.avatar)}" alt=""></span>` : `<span class="avatar ph" style="width:${sz}px;height:${sz}px;">${SIL}</span>`; };
  const roleName = r => { const k = "role_" + r, v = t(k); return v !== k ? v : (r || "—"); };
  const pname = pid => { const p = byId(state.players, pid); return p ? p.name : "?"; };
  // ---------- партнёр (LuPadel): ссылки и переключатели живут в leagues.settings.partner, правит админ ----------
  const PARTNER_DEF = { name: "LuPadel", shop: "https://lupadel.olx.ua/uk/home/", consult: "", season: true };
  const partner = () => ({ ...PARTNER_DEF, ...(((state.league || {}).partner) || {}) });
  const httpsOk = u => /^https:\/\/[^\s"'<>]+$/.test(u || "");
  // партнёры призов: кто дал приз — у каждого приза свой (by), у розыгрыша — raffle_by. Старые турниры: partner_prizes → всё от LuPadel
  // by может быть списком через «+» (lupadel+to4ka) — приз / розыгрыш от нескольких партнёров сразу
  const PT_KEYS = ["lupadel", "to4ka", "skay"];
  const PT_DEF = { skay: { name: "Skay.ua", shop: "https://skay.ua/", logo: "skay.png" }, to4ka: { name: "TO4KA", shop: "https://www.instagram.com/to4ka_odesa/", logo: "to4ka.png" } };
  const ptKeys = b => [...new Set(String(b || "").split("+"))].filter(k => PT_KEYS.includes(k));
  const ptOf = k => k === "lupadel" ? { key: k, ...partner(), logo: "lupadel.svg" } : PT_DEF[k] ? { key: k, ...PT_DEF[k], ...((((state.league || {}).partners) || {})[k] || {}), logo: PT_DEF[k].logo } : null;
  const lgImg = (k, cls) => { if (String(k || "").includes("+")) return `<span class="lg-multi">${ptKeys(k).map(x => lgImg(x, cls)).join("")}</span>`;
    const P = ptOf(k); return P ? `<img class="lg lg-${k} ${cls || ""}" src="${P.logo}" alt="${esc(P.name)}">` : ""; };
  const przBy = (tt, x) => x && x.by !== undefined ? (x.by || "") : (tt.s.partner_prizes ? "lupadel" : "");
  const rfBy = tt => tt.s.raffle_by !== undefined ? (tt.s.raffle_by || "") : (tt.s.partner_prizes ? "lupadel" : "");
  function tPartners(tt) { const out = [], add = b => ptKeys(b).forEach(k => { if (!out.includes(k)) out.push(k); });
    (tt.s.prizes || []).filter(x => x && (x.text || x.photo)).forEach(x => add(przBy(tt, x)));
    if ((tt.s.raffle_items || []).length || tt.s.raffle_text) add(rfBy(tt));
    if (!out.length && tt.s.partner_prizes && !(tt.s.prizes || []).some(x => x && (x.text || x.photo))) add("lupadel");
    return out; }
  // ссылки партнёра: у LuPadel счётчик кликов (shop/consult), у остальных — просто ссылка
  const ptLinks = (k, where, tid, named) => { if (String(k || "").includes("+")) return ptKeys(k).map(x => ptLinks(x, where, tid, true)).join("");
    const P = ptOf(k); if (!P) return "";
    const b = (u, l, kind) => httpsOk(u) ? `<button class="btn sm" data-act="open-link" data-url="${esc(u)}"${k === "lupadel" ? ` data-pt="${kind}" data-ptw="${where}" data-ptt="${esc(tid || "")}"` : ""}>${l}${named ? " " + esc(P.name) : ""} ↗</button>` : "";
    return b(P.shop, t("p_shop"), "shop") + (k === "lupadel" ? b(P.consult, t("p_consult"), "consult") : ""); };
  // квадратик «призы от …» на карточках: у каждого партнёра своя кнопка со своей ссылкой
  const ptBtn = (k, where, tt, label) => { const P = ptOf(k); if (!P) return "";
    return `<button type="button" class="t-row-pt" data-act="open-link" data-url="${esc(httpsOk(P.shop) ? P.shop : "")}"${k === "lupadel" ? ` data-pt="shop" data-ptw="${where}" data-ptt="${esc(tt.id)}"` : ""}>${label ? `<span>${t("prizes_by_short")}</span>` : ""}${lgImg(k)}</button>`; };
  const ptSquare = (tt, where) => { const ks = tPartners(tt); if (!ks.length) return ""; if (ks.length === 1) return ptBtn(ks[0], where, tt, true);
    return `<div class="t-row-pts"><span class="t-row-pts-l">${t("prizes_by_short")}</span>${ks.map(k => ptBtn(k, where, tt, false)).join("")}</div>`; };
  // постоянные партнёры сезона — плашка под шапкой на всех вкладках (логотипы кликабельные, клики LuPadel считаются)
  const BAR_PT = ["lupadel", "to4ka"];
  const BAR_DARK = { lupadel: "lupadel-dark.svg", to4ka: "to4ka-dark.png" };
  function ptBar() { const el = document.getElementById("ptBar"); if (!el) return;
    const ks = ((((state.league || {}).bar_partners)) || BAR_PT).filter(k => ptOf(k));
    if (!ks.length) { el.hidden = true; return; }
    const html = `<span class="ptb-k">${t("ptbar")}</span><span class="ptb-l">${ks.map((k, i) => { const P = ptOf(k), u = httpsOk(P.shop) ? P.shop : "";
      const img = `<img class="ptb-i lg-${k} th-d" src="${P.logo}" alt="${esc(P.name)}">${BAR_DARK[k] ? `<img class="ptb-i lg-${k} th-l" src="${BAR_DARK[k]}" alt="${esc(P.name)}">` : ""}`;
      return (i ? `<i class="ptb-x">×</i>` : "") + (u ? `<button type="button" class="ptb-b" data-act="open-link" data-url="${esc(u)}"${k === "lupadel" ? ` data-pt="shop" data-ptw="bar"` : ""}>${img}</button>` : `<span class="ptb-b">${img}</span>`); }).join("")}</span>`;
    if (el._h !== html) { el.innerHTML = html; el._h = html; bind(el); } el.hidden = false; } // плашка вне #view — кнопки привязываем сами
  function partnerHtml(kind, tid) {
    const P = partner(), btn = (u, l, k) => httpsOk(u) ? `<button class="btn sm" data-act="open-link" data-url="${esc(u)}" data-pt="${k}" data-ptw="${kind}" data-ptt="${esc(tid || "")}">${l} ↗</button>` : "";
    const links = btn(P.shop, t("p_shop"), "shop") + btn(P.consult, t("p_consult"), "consult");
    return `<div class="card pt-card ${kind}"><div class="pt-top"><span class="pt-kick">${t(kind === "season" ? "p_season" : "p_prizes")}</span><img class="pt-logo" src="lupadel.svg" alt="${esc(P.name)}"></div>
      ${kind === "prizes" ? `<p class="tiny" style="margin:8px 0 0;">${t("p_prizes_sub")}</p>` : ""}${links ? `<div class="pt-links">${links}</div>` : ""}</div>`;
  }
  // подписи внутри турнира убраны — остаётся общая подпись игрока (players.label) из админки; LBL всегда пуст
  let LBL = {};
  // постоянная подпись игрока (players.label, ставит админ) — показывается везде; подпись турнира важнее
  const plab = pid => { const p = byId(state.players, pid); return (p && p.label) || ""; };
  const lblOf = pid => LBL[pid] || plab(pid);
  const lblHtml = pid => lblOf(pid) ? ` <span class="nm-lbl">(${esc(lblOf(pid))})</span>` : "";
  const admTag = pid => (state.admins || []).includes(pid) ? ` <span class="adm-tag">admin</span>` : "";
  const pnl = pid => esc(pname(pid)) + lblHtml(pid);           // имя + подпись, без ссылки
  const pnt = pid => pname(pid) + (lblOf(pid) ? " (" + lblOf(pid) + ")" : ""); // то же простым текстом
  const pl = pid => `<span class="plink" data-act="open-profile" data-id="${esc(pid)}">${esc(pname(pid))}</span>${lblHtml(pid)}`;
  let toastTimer; function toast(m, ms) { const el = document.getElementById("toast"); el.textContent = m; el.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), ms || 2200); }
  const err = e => toast(t("error", { msg: (e && e.message) || e }));
  // поле ввода с кнопкой ✓ справа: прячет клавиатуру и сохраняет (scope: ob — анкета, pf:<id> — профиль)
  const okWrap = (inner, scope) => `<span class="ok-wrap">${inner}<button type="button" class="ok-btn" data-act="field-ok" data-scope="${scope}" aria-label="${t("save")}">✓</button></span>`;
  const decFix = inp => { const cur = inp.value; let x = cur.replace(/,/g, ".").replace(/[^0-9.]/g, ""); const i = x.indexOf("."); if (i >= 0) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, "");
    if (x !== cur) { const pos = inp.selectionStart; inp.value = x; try { inp.setSelectionRange(Math.min(pos, x.length), Math.min(pos, x.length)); } catch (e) {} } };
  const isField = el => !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["checkbox", "radio", "file", "button", "submit"].includes(el.type)));
  // пока человек что-то вводит или выбирает в списке — фоновые обновления не перерисовывают экран (иначе список закрывается сам)
  const isBusy = el => isField(el) || (!!el && el.tagName === "SELECT");
  // для живых обновлений поле счёта не помеха: render() возвращает курсор и введённые цифры (см. keep в render)
  // …но не в разгар ввода: пока человек печатает или жмёт ✓ (последние 1,5 с), экран не перерисовываем, чтобы не потерять нажатие
  let typedAt = 0; const typing = () => Date.now() - typedAt < 1500;
  ["input", "keydown", "pointerdown"].forEach(ev => document.addEventListener(ev, e => { const x = e.target; if (x && x.closest && x.closest(".match.live-m")) typedAt = Date.now(); }, true));
  const isBusyBg = el => isBusy(el) && !(el.classList && el.classList.contains("sc-in") && !typing());
  let bgRetry; const retryBg = () => { clearTimeout(bgRetry); bgRetry = setTimeout(() => { if (!pendingRender && !pendingLive) return; if (isBusyBg(document.activeElement)) { retryBg(); return; } if (pendingLive) liveReload(); else render(); }, 1600); };
  let pendingRender = false;
  // подтверждение: в Telegram — родное окно; иначе — своё окно в приложении (системный confirm() в некоторых встроенных браузерах заблокирован и молча отвечает «нет»)
  const ask = msg => new Promise(res => {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (tg && tg.initData && tg.showConfirm && (!tg.isVersionAtLeast || tg.isVersionAtLeast("6.2"))) { try { tg.showConfirm(msg, ok => res(!!ok)); return; } catch (e) {} }
    const wrap = document.createElement("div"); wrap.className = "ask-modal";
    wrap.innerHTML = `<div class="ask-box" role="dialog" aria-modal="true"><p>${esc(msg)}</p><div class="ask-btns"><button type="button" class="btn" data-v="0">${t("cancel")}</button><button type="button" class="btn primary" data-v="1">OK</button></div></div>`;
    const fin = v => { wrap.remove(); res(v); };
    wrap.onclick = e => { const b = e.target.closest("[data-v]"); if (b) fin(b.dataset.v === "1"); else if (e.target === wrap) fin(false); };
    document.body.appendChild(wrap); const ok = wrap.querySelector('[data-v="1"]'); if (ok) ok.focus();
  });
  let savingN = 0, saveEpoch = 0; // сколько счетов сейчас сохраняется; номер «поколения» сохранений
  async function reload() { try { const ep = saveEpoch; const d = await db.loadAll();
      if (savingN || ep !== saveEpoch) { pendingLive = true; return; } // пока грузили, ушёл новый счёт — эти данные уже устарели
      Object.assign(state, d); syncClubs(); cacheSoon(); lastSync = Date.now(); if (isBusyBg(document.activeElement)) { pendingRender = true; retryBg(); return; } render(); } catch (e) { console.error(e); } }
  let cacheT; const cacheSoon = () => { clearTimeout(cacheT); cacheT = setTimeout(() => saveCache(BOOT.tgId, U, { league: state.league, players: state.players, tournaments: state.tournaments, games: state.games, registrations: state.registrations, admins: state.admins }), 1500); };
  // открылись из кэша — подменяем на свежие данные, как только они придут
  if (BOOT.fresh) BOOT.fresh.then(r => { if (!r) return; Object.assign(U, r.user);
    if (savingN) { pendingLive = true; return; } Object.assign(state, r.data); if (isBusy(document.activeElement)) { pendingRender = true; return; } render(); });
  // мгновенная правка в интерфейсе: меняем сразу, сохраняем в фоне, при ошибке откатываем
  async function optimistic(apply, save, revert) {
    apply(); savingN++; saveEpoch++; render();
    try { await save(); } catch (e) { revert(); render(); err(e); }
    finally { savingN--; if (pendingLive && !savingN && !isBusy(document.activeElement)) liveReload(); else cacheSoon(); }
  }
  let reloadTimer, pendingLive = false, lastSync = Date.now(), rtUp = null;
  const liveReload = () => { if (isBusyBg(document.activeElement) || savingN) { pendingLive = true; if (!savingN) retryBg(); return; } pendingLive = false; reload(); };
  // живые обновления: событие из базы → перечитать; канал упал и поднялся → перечитать (пропущенное не теряется)
  const RT = db.subscribe(() => { lastSync = Date.now(); clearTimeout(reloadTimer); reloadTimer = setTimeout(liveReload, 500); },
    (up, reconnected) => { const was = rtUp; rtUp = up; if (up && reconnected) liveReload(); if (was !== null && was !== up) setTimeout(() => { if (!isBusyBg(document.activeElement)) render(); }, 0); }); // показать/убрать плашку «нет связи»
  // вернулись в приложение / проснулся ноутбук / появилась сеть — проверить канал и подтянуть свежее
  let wakeAt = 0; const wake = () => { if (document.visibilityState === "hidden" || Date.now() - wakeAt < 3000) return; wakeAt = Date.now();
    if (RT && RT.healthy && !RT.healthy()) RT.restart(); liveReload(); };
  document.addEventListener("visibilitychange", wake); window.addEventListener("focus", wake); window.addEventListener("online", () => { wakeAt = 0; wake(); });
  // подстраховка во время турнира: если 20 с не было ни одного события — тихо перечитываем
  setInterval(() => { if (document.visibilityState !== "visible" || !state.tournaments.some(x => x.status === "live")) return;
    if (Date.now() - lastSync > (rtUp ? 25000 : 8000)) { lastSync = Date.now(); liveReload(); } }, 4000);
  const timeRange = s => s.time ? esc(s.time) + (s.time_end ? "–" + esc(s.time_end) : "") : "";
  const regsOf = tid => state.registrations.filter(r => r.tournamentId === tid && r.status !== "cancelled").sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  const myReg = tid => { const me = myPlayer(); return me ? regsOf(tid).find(r => r.playerId === me.id) : null; };
  // подходит ли турнир по уровню текущему игроку (null — уровень ещё не подтверждён)
  // текущий уровень игрока = текущее Эло / 1000 (с учётом турниров и правок админа); кеш сбрасывается на каждом render()
  let _EC = null; const Enow = () => _EC || (_EC = computeElo0());
  const lvNow = pOrId => { const p = typeof pOrId === "string" ? byId(state.players, pOrId) : pOrId; if (!p || (p.level == null && p.levelStatus !== "ok")) return p ? p.level : null; const r = Enow().ratings[p.id]; return r != null ? Math.round(r) / 1000 : p.level; };
  const fitsLevel = tt => { const me = myPlayer(); if (!me || me.level == null || me.levelStatus !== "ok") return null; const lv = lvNow(me);
    const a = tt.s.level_min, b = tt.s.level_max; return (a == null || lv >= +a) && (b == null || lv <= +b); };
  const isUpcoming = tt => tt.status !== "played" && (!tt.date || tt.date >= today());
  // ---------- запись парами и подтверждение заявок ----------
  const isPairs = tt => !!(tt && tt.s.pairs);
  const teamMembers = (tid, n) => regsOf(tid).filter(r => r.status === "main" && r.team === n);
  const teamNos = tt => { const n = +tt.s.slots || 0; if (n > 0) return Array.from({ length: n }, (_, i) => i + 1);
    const used = [...new Set(regsOf(tt.id).filter(r => r.status === "main" && r.team != null).map(r => r.team))].sort((a, b) => a - b); return used.concat([(used[used.length - 1] || 0) + 1]); };
  const firstFreeTeam = (tid, need) => { const tt = byId(state.tournaments, tid); return teamNos(tt).find(n => teamMembers(tid, n).length + (need || 1) <= 2) ?? null; };
  const pendingOf = tid => regsOf(tid).filter(r => r.approval === "pending");
  const myRejected = tid => { const me = myPlayer(); return me ? state.registrations.find(r => r.tournamentId === tid && r.playerId === me.id && r.approval === "rejected") : null; };
  const regBadge = r => r.approval === "pending" ? `<span class="ct-mine pending">${t("pending_approval")}</span>` : `<span class="ct-mine ${r.status}">${r.status === "main" ? t("registered_main") : t("registered_reserve")}</span>`;
  const regErrMsg = m => /team full/.test(m) ? t("team_full") : /partner already/.test(m) ? t("partner_taken") : /partner level/.test(m) ? t("partner_level_bad") : /too low/.test(m) ? t("level_too_low") : /too high/.test(m) ? t("level_too_high") : /closed/.test(m) ? t("registration_closed") : /level pending/.test(m) ? t("reg_need_level") : /no player/.test(m) ? t("need_card") : t("error", { msg: m });
  const regToast = r => /pending/.test(r || "") ? t("request_sent") : /reserve/.test(r || "") ? t("registered_reserve") : t("registered_main");

  // ---------- анкета ----------
  const isGuest = () => !!state.guest && !myPlayer() && !canEdit();
  const setGuest = v => { state.guest = v; try { if (v) localStorage.setItem("c048_guest", "1"); else localStorage.removeItem("c048_guest"); } catch (e) {} };
  const guestGo = () => { state.tab = "profile"; state.view.t = null; state.view.pid = null; state.view.g = null; state.view.gNew = null; window.scrollTo(0, 0); render(); };
  async function guestNudge() { if (await ask(t("guest_q"))) guestGo(); }
  function viewOnboarding() {
    const d = state._onb || (state._onb = { name: (U.name && U.name !== "?" ? U.name : ""), source: "playtomic", level: "", ig: "", step: null, answers: [] });
    if (d.step != null) return viewQuiz(d);
    const isQuiz = d.source === "quiz";
    const lv = isQuiz ? null : toRaketo(d.source, d.level);
    return `
      <div class="section-head"><h2>${t("welcome")}</h2></div>
      ${state.guest ? "" : `<div class="guest-offer"><div><b>${t("guest_offer_t")}</b><span class="tiny">${t("guest_offer_s")}</span></div><button class="btn sm" data-act="guest-on">${t("guest_offer_btn")}</button></div>`}
      <div class="card">
        <p class="tiny" style="margin:0 0 14px;">${t("onboarding_hint")}</p>
        <label class="field"><span class="lbl">${t("your_name")}</span>${okWrap(`<input type="text" id="obName" value="${esc(d.name)}" maxlength="40" enterkeyhint="done">`, "ob")}</label>
        <label class="field"><span class="lbl">${t("instagram_opt")}</span>${okWrap(`<input type="text" id="obIg" value="${esc(d.ig)}" placeholder="@nickname" enterkeyhint="done">`, "ob")}</label>
        ${bdSelects("ob", d.bd || { d: "", m: "", y: "" })}
        <div class="field"><span class="lbl">${t("level_source")}</span><div class="wrap-tags">${["playtomic","pado","raketo","quiz"].map(x => `<span class="chip ${d.source===x?'active':''} ${x==="quiz"?"chip-quiz":""}" data-act="ob-source" data-val="${x}">${t("src_"+x)}</span>`).join("")}</div></div>
        ${isQuiz ? `
        <div class="quiz-intro"><div class="quiz-intro-ic">?</div><p>${t("quiz_intro")}</p></div>
        <button class="btn primary block" data-act="quiz-start">${t("quiz_start")} →</button>` : `
        <label class="field"><span class="lbl">${t("app_nick", { app: t("src_" + d.source) })}</span>${okWrap(`<input type="text" id="obNick" value="${esc(d.nick || "")}" placeholder="${t("nick_or_link")}" maxlength="200" enterkeyhint="done">`, "ob")}<span class="tiny field-hint">${t("link_hint_" + d.source) || ""}</span></label>
        <label class="field"><span class="lbl">${t("lv_in_" + d.source)}</span>${okWrap(`<input type="text" inputmode="decimal" autocomplete="off" class="dec-in" id="obLevel" enterkeyhint="done" value="${esc(d.level)}" placeholder="${{ raketo: "2.434", pado: "1450", playtomic: "3.25" }[d.source]}">`, "ob")}</label>
        <div class="ob-preview ${lv==null?'dim':''}">${levelBadge(lv, "big")}<div><div class="tiny">${d.source === "raketo" ? "" : t("as_raketo") + " · "}${t("letter")} · ${t("start_elo")}</div><div class="ob-elo">${lv==null?"—":(d.source === "raketo" ? "" : fmtLv(lv) + " · ") + letter(lv)+" · "+levelElo(lv)}</div></div></div>
        <div class="review-note">${t("review_note", { app: t("src_" + d.source) })}</div>
        <button class="btn primary block" style="margin-top:14px;" data-act="ob-save" ${d.name.trim().length<2||lv==null||lv<0||lv>7||!(d.nick||"").trim()?"disabled":""}>${t("send_review")}</button>`}
      </div>`;
  }
  function viewQuiz(d) {
    const Q = quiz(), n = Q.length;
    if (d.step >= n) {
      const lv = quizLevel(d.answers);
      return `<div class="section-head"><h2>${t("quiz_result")}</h2></div>
        <div class="card quiz-result">
          <div class="qr-badge">${levelBadge(lv, "huge")}</div>
          <div class="qr-elo">${letter(lv)} · ${levelElo(lv)} Elo</div>
          <div class="tiny" style="text-align:center;">${t("level_value")} ${fmtLv(lv)}</div>
          <p class="tiny" style="margin:14px 0;">${t("quiz_note")}</p>
          <p class="tiny" style="margin:0 0 12px;">${t("quiz_adjust_hint")}</p>
          <button class="btn primary block" data-act="quiz-save">${t("done")}</button>
        </div>`;
    }
    const [q, opts] = Q[d.step];
    return `<div class="section-head"><button class="btn ghost sm back" data-act="quiz-back">‹ ${t("back")}</button><span class="tiny">${t("quiz_step", { n: d.step + 1, total: n })}</span></div>
      <div class="quiz-bar"><i style="width:${Math.round(d.step / n * 100)}%"></i></div>
      <div class="card quiz-card">
        <h2 class="quiz-q">${esc(q)}</h2>
        <div class="quiz-opts">${opts.map((o, i) => `<button class="quiz-opt ${d.answers[d.step] === i ? "on" : ""}" data-act="quiz-ans" data-val="${i}"><span class="quiz-dot">${i + 1}</span>${esc(o)}</button>`).join("")}</div>
      </div>`;
  }
  async function saveOnboarding() {
    const d = state._onb; const ig = d.ig.trim().replace(/^@/, "");
    const isQuiz = d.source === "quiz"; const score = d.answers.reduce((a, x) => a + x, 0);
    const lv = isQuiz ? quizLevel(d.answers) : toRaketo(d.source, d.level);
    const bd = bdValue(d.bd); if (bd === null) { toast(t("bd_bad")); return; }
    const extra = { ...(ig ? { instagram: ig } : {}), ...(bd ? { birthday: bd } : {}), ...(isQuiz ? { quiz: d.answers.slice() } : { [d.source]: appLink(d.nick) || (d.nick || "").trim().replace(/^@/, ""), level_raw: String(d.level).trim() }) };
    try {
      if (d.retest) await db.submitQuiz(d.answers.slice(), score);
      else await db.createMyPlayer(d.name.trim(), lv, d.source, extra);
      state._onb = null; setGuest(false); await reload(); toast(isQuiz ? t("saved") : t("sent_review"));
    } catch (e) { // второе нажатие, пока первое сохранялось: игрок уже создан — просто показываем его
      if (/already has player|players_one_per_user|duplicate key/.test(String((e && e.message) || ""))) { state._onb = null; await reload(); return; }
      err(e); }
  }

  function levelBannerHtml() {
    const me = myPlayer(); if (!me || me.levelStatus === "ok") return "";
    const src = (me.contacts || {}).level_source || "", app = t("src_" + src), nick = (me.contacts || {})[src];
    if (me.levelStatus === "pending") return `<div class="lv-banner pending"><div class="lv-banner-ic">⏳</div><div>
      <b>${t("pending_title")}</b><p>${t("pending_text", { lv: fmtLv(me.levelClaim), letter: letter(me.levelClaim), app })}${nick ? ` (${esc(nick)})` : ""}.</p>
      <button class="btn sm" data-act="retest-start">${t("pending_quiz")}</button></div></div>`;
    return `<div class="lv-banner need"><div class="lv-banner-ic">!</div><div><b>${t("need_quiz_title")}</b><p>${t("need_quiz_text", { app })}</p>
      <button class="btn sm primary" data-act="retest-start">${t("quiz_start")} →</button></div></div>`;
  }

  // ---------- турниры ----------
  function tTile(tt) {
    const regs = regsOf(tt.id), main = regs.filter(r => r.status === "main").length, res = regs.filter(r => r.status === "reserve").length;
    const slots = +tt.s.slots || 0, mine = myReg(tt.id), pairs = isPairs(tt), cap = pairs ? slots * 2 : slots;
    const full = cap > 0 && main >= cap, pend = isAdmin() && isUpcoming(tt) ? pendingOf(tt.id).length : 0;
    const st = tt.status === "played" ? ["done", t("played")] : tt.status === "live" ? ["live", t("live")] : !tt.s.reg_open ? ["planned", t("reg_closed")] : full ? ["res", t("reg_reserve")] : ["live", t("reg_open")];
    return `<div class="tile t-tile ct" data-act="open-t" data-id="${tt.id}">
      <div class="ct-top"><span class="lvb ${letterClass(rangeLabel(tt.s)[0]==="≤"?rangeLabel(tt.s).slice(2):rangeLabel(tt.s))}">${esc(rangeLabel(tt.s))}</span><span class="t-status ${st[0]}"><i></i>${st[1]}</span></div>
      <div class="t-tile-name">${esc(tt.name)}</div>
      <div class="tiny">${dateFmt(tt.date, true)}${tt.s.time ? " · " + timeRange(tt.s) : ""}${tt.s.place ? " · " + esc(tt.s.place) : ""}${pairs ? " · " + fmtName(tt) : ""}</div>
      ${tPartners(tt).length ? `<div class="pt-tag">🎁 ${t("prizes_by_short")} ${tPartners(tt).map(k => esc(ptOf(k).name)).join(" + ")}</div>` : ""}
      ${pend ? `<div class="ct-pend">⏳ ${t("pending_n", { n: pend })}</div>` : ""}
      <div class="ct-bottom">
        <span class="ct-slots">${tt.status === "played" ? `<b>${new Set(state.games.filter(g => g.tournamentId === tt.id).flatMap(g => g.teamA.concat(g.teamB))).size}</b> ${t("players").toLowerCase()}` : pairs ? `<b>${main}</b>/${cap || "∞"} ${t("slots")} · ${slots || "∞"} ${t("pairs_n")}${res ? ` · ${t("reserve")} ${res}` : ""}` : slots ? `<b>${main}</b>/${slots} ${t("slots")}${res ? ` · ${t("reserve")} ${res}` : ""}` : `${main} ${t("players").toLowerCase()}`}</span>
        ${!mine && isUpcoming(tt) && fitsLevel(tt) === false ? `<span class="ct-nofit">${t("not_your_level")}</span>` : mine ? regBadge(mine) : tt.s.price ? `<span class="tiny">${esc(tt.s.price)} ₴</span>` : ""}
      </div>
    </div>`;
  }
  // прошедший турнир — компактная строка: дата, название, где/формат/сколько игроков, победитель
  function tPastRow(tt) {
    const d = tt.date ? new Date(tt.date + "T12:00:00") : null, LC = { uk: "uk-UA", ru: "ru-RU", en: "en-GB" }[getLang()] || "uk-UA";
    const n = new Set(state.games.filter(g => g.tournamentId === tt.id).flatMap(g => g.teamA.concat(g.teamB))).size;
    const P = tournamentPlaces(tt), nPl = (tt.s.prizes || []).filter(x => x && (x.text || x.photo)).length || 3;
    const podium = P ? Array.from({ length: nPl }, (_, k) => Object.keys(P).filter(id => P[id].place === k + 1)).map((ids, k) => ids.length ? `<span>${k < 3 ? ["🥇", "🥈", "🥉"][k] : k + 1 + "."} ${ids.map(id => esc(pname(id))).join(" + ")}</span>` : "").filter(Boolean) : [];
    return `<div class="t-row" data-act="open-t" data-id="${tt.id}">
      <div class="t-row-date">${d ? `<b>${d.getDate()}</b><span>${d.toLocaleDateString(LC, { month: "short" }).replace(".", "")}</span>` : "<b>—</b>"}</div>
      <div class="t-row-main"><div class="t-row-name">${esc(tt.name)}${isTestT(tt) ? `<span class="test-tag">🧪 ${t("test_tag")}</span>` : ""}</div>
        <div class="t-row-meta">${[tt.s.place && esc(tt.s.place), esc(fmtName(tt)), n ? n + " " + t("players").toLowerCase() : ""].filter(Boolean).join(" · ")}</div>
        ${podium.length ? `<div class="t-row-win">${podium.join("")}</div>` : ""}</div>
      ${ptSquare(tt, "past") || `<span class="t-row-go">›</span>`}</div>`;
  }
  // актуальный турнир: прежняя плитка, компактнее — уровень цветом справа, дата полностью, соло/парами, статус внизу
  function tCard(tt) {
    const regs = regsOf(tt.id), main = regs.filter(r => r.status === "main").length, res = regs.filter(r => r.status === "reserve").length;
    const slots = +tt.s.slots || 0, mine = myReg(tt.id), pairs = isPairs(tt);
    const taken = pairs ? teamNos(tt).filter(n => teamMembers(tt.id, n).length === 2).length : main, left = slots ? Math.max(0, slots - taken) : null;
    const pend = isAdmin() && isUpcoming(tt) ? pendingOf(tt.id).length : 0;
    const nofit = !mine && isUpcoming(tt) && fitsLevel(tt) === false, rl = lvTag(tt.s), P0 = partner();
    const when = tt.date ? (d => d.charAt(0).toUpperCase() + d.slice(1))(new Date(tt.date + "T12:00:00").toLocaleDateString(LOC(), { weekday: "short", day: "numeric", month: "long" })) : "";
    const st = tt.status === "live" ? `<span class="t-status live"><i></i>${t("live")}</span>`
      : mine ? regBadge(mine) : nofit ? `<span class="ct-nofit">${t("not_your_level")}</span>`
      : !tt.s.reg_open ? `<span class="t-status planned"><i></i>${t("reg_closed")}</span>`
      : left === 0 ? `<span class="t-status res"><i></i>${t("only_reserve")}</span>` : `<span class="t-status live"><i></i>${t("reg_open")}</span>`;
    const nPr = (tt.s.prizes || []).filter(x => x && (x.text || x.photo)).length;
    return `<div class="tile t-tile ct ct2 ${nofit ? "nofit" : ""}" data-act="open-t" data-id="${tt.id}">
      <div class="ct2-top"><div class="ct2-info">
        <div class="ct2-title"><span class="lvb ${letterClass(rl.replace(/^[≤≥] ?/, ""))} ct2-lv">${esc(rl)}</span><span class="t-tile-name">${esc(tt.name)}</span>${isTestT(tt) ? `<span class="test-tag">🧪 ${t("test_tag")}</span>` : ""}</div>
        <div class="ct2-when">${when}${tt.s.time ? " · " + timeRange(tt.s) : ""}</div>
        <div class="ct2-meta">${[tt.s.place && "📍 " + esc(tt.s.place), esc(fmtName(tt)), t(pairs ? "entry_pairs" : "entry_solo")].filter(Boolean).join(" · ")}</div>
        ${nPr || rfItems(tt).length ? `<div class="pt-tag">${nPr ? `🏆 ${prizePlaces(nPr)}` : ""}${nPr && rfItems(tt).length ? " · " : ""}${rfItems(tt).length ? `🎲 ${t("raffle_short")}` : ""}</div>` : ""}</div>
        <div class="ct2-side">${ptSquare(tt, "upcoming")}</div></div>
      ${pend ? `<div class="ct-pend">⏳ ${t("pending_n", { n: pend })}</div>` : ""}
      <div class="ct-bottom"><span class="ct-slots">${slots ? `<b>${taken}</b>/${slots} ${t(pairs ? "pairs_n" : "slots")}` : `<b>${taken}</b> ${t(pairs ? "pairs_n" : "slots")}`}${res ? ` · ${t("reserve")} ${res}` : ""}${tt.s.price ? ` · ${esc(tt.s.price)} ₴` : ""}</span>${st}</div>
    </div>`;
  }
  function viewTournaments() {
    if (state.view.t) return viewTournamentDetail(state.view.t);
    const list = state.tournaments.filter(tt => !isGameT(tt) && (!isTestT(tt) || canEdit())), up = list.filter(isUpcoming), past = list.filter(tt => !isUpcoming(tt)).sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.seq - a.seq);
    const tab = state.view.tTab === "past" ? "past" : "up";
    const LC = { uk: "uk-UA", ru: "ru-RU", en: "en-GB" }[getLang()] || "uk-UA";
    // прошедшие — по месяцам
    const months = []; past.forEach(tt => { const k = (tt.date || "").slice(0, 7); let m = months.find(x => x.k === k); if (!m) months.push(m = { k, list: [] }); m.list.push(tt); });
    const mLbl = k => { if (!k) return "—"; const s = new Date(k + "-15T12:00:00").toLocaleDateString(LC, { month: "long", year: "numeric" }); return s.charAt(0).toUpperCase() + s.slice(1); };
    return `${levelBannerHtml()}<div class="section-head"><h2>${t("tournaments")}</h2>${canEdit() ? `<button class="btn primary sm" data-act="new-t">${t("new_tournament")}</button>` : ""}</div>
      <div class="seg t-tabs"><button class="${tab === "up" ? "active" : ""}" data-act="t-tab" data-val="up">${t("t_tab_up")}${up.length ? ` <span class="seg-n">${up.length}</span>` : ""}</button><button class="${tab === "past" ? "active" : ""}" data-act="t-tab" data-val="past">${t("t_tab_past")}${past.length ? ` <span class="seg-n">${past.length}</span>` : ""}</button></div>
      ${tab === "up"
        ? (up.length ? `<div class="stack">${up.slice().sort((a, b) => (b.status === "live") - (a.status === "live") || (a.date || "9").localeCompare(b.date || "9") || (a.s.time || "").localeCompare(b.s.time || "")).map(tCard).join("")}</div>`
          : `<div class="card"><div class="empty"><div class="ic">&#127934;</div>${t("no_tournaments")}</div></div>`)
        : (past.length ? months.map(m => `<h3 class="t-month">${mLbl(m.k)}</h3><div class="t-rows">${m.list.map(tPastRow).join("")}</div>`).join("") : `<div class="card"><div class="empty">${t("no_past")}</div></div>`)}`;
  }
  function viewTournamentDetail(tid) {
    if (state.view.editT === tid && state._tf) return tournamentFormHtml(state._tf);
    const tt = byId(state.tournaments, tid); if (!tt || (isTestT(tt) && !canEdit())) { state.view.t = null; return viewTournaments(); }
    if (state.view.editT === tid) return tournamentFormHtml(tt);
    if (state.view.run === tid && state._run && canEditT(tt)) return runSetupHtml(tt);
    if (tt.status === "live" || (state.view.fix === tid && canEditT(tt))) return liveHtml(tt, tt.status !== "live");
    const tGames = state.games.filter(g => g.tournamentId === tid && g.scoreA != null && g.scoreB != null);
    if (tGames.length) return tournamentResultsHtml(tt, tGames);
    const regs = regsOf(tid), main = regs.filter(r => r.status === "main"), res = regs.filter(r => r.status === "reserve");
    const pairs = isPairs(tt), slots = +tt.s.slots || 0, cap = pairs ? slots * 2 : slots, mine = myReg(tid), me = myPlayer(), rej = !mine && myRejected(tid);
    const free = cap ? Math.max(0, cap - main.length) : null;
    const fullPairs = pairs ? teamNos(tt).filter(n => teamMembers(tid, n).length === 2).length : 0;
    const canReg = tt.s.reg_open && tt.status !== "played";
    const canJoin = !!me && me.levelStatus === "ok" && !mine && canReg && fitsLevel(tt) !== false;
    const adminBtns = r => r.approval === "pending"
      ? `<button class="btn sm ok" data-act="reg-approve" data-tid="${tid}" data-pid="${r.playerId}" title="${t("approve")}" aria-label="${t("approve")}">✓</button><button class="btn sm ghost danger" data-act="reg-reject" data-tid="${tid}" data-pid="${r.playerId}" title="${t("reject")}" aria-label="${t("reject")}">✕</button>`
      : `<button class="btn sm ${r.paid?'primary':''}" data-act="reg-paid" data-tid="${tid}" data-pid="${r.playerId}">₴</button><button class="btn sm ghost" data-act="reg-move" data-tid="${tid}" data-pid="${r.playerId}" data-to="${r.status==='main'?'reserve':'main'}" title="${r.status==='main'?t('move_reserve'):t('move_main')}">${r.status==='main'?'↓':'↑'}</button><button class="btn sm ghost danger" data-act="reg-remove" data-tid="${tid}" data-pid="${r.playerId}">✕</button>`;
    const sub = r => `${letter(lvNow(r.playerId))}${r.approval === "pending" ? ` · <span class="pend-tag">${t("pending_approval")}</span>` : ""}${isAdmin() && r.approval !== "pending" ? " · " + (r.paid ? "✓ " + t("paid") : t("not_paid")) : ""}`;
    const row = (r, i) => `<div class="link-row p-row ${r.approval === "pending" ? "is-pending" : ""}"><span class="p-row-main" data-act="open-profile" data-id="${r.playerId}">${avatarHtml(r.playerId, 34)}<span><span class="p-row-name">${pnl(r.playerId)}${discOpen(r.playerId) ? ` <span class="disc-tag" title="${t("disc_tag_t")}">−50%</span>` : ""}</span><br><span class="tiny">${sub(r)}</span></span></span>
      <span class="p-row-side">${isAdmin() ? adminBtns(r) : i != null ? `<span class="tiny">${i+1}</span>` : ""}</span></div>`;
    const approvalNote = tt.s.approval && canReg ? `<p class="tiny" style="margin:8px 0 0;">${t("approval_note")}</p>` : "";
    const rejNote = rej ? `<div class="rej-note">${t("rejected_note")}</div>` : "";
    let regBtn;
    if (!me) regBtn = isGuest() ? `<button class="btn primary block" data-act="guest-go">${t("guest_reg_btn")}</button>` : `<p class="tiny">${t("need_card")}</p>`;
    else if (me.levelStatus !== "ok") regBtn = `<p class="tiny">${t("reg_need_level")}</p>`;
    else if (mine) regBtn = `<div class="row">${regBadge(mine)}${!pairs && mine.status === "reserve" && mine.approval !== "pending" ? `<span class="tiny">${t("you_in_reserve_pos", { n: res.findIndex(r => r.playerId === me.id) + 1 })}</span>` : ""}${canReg ? `<button class="btn sm" data-act="unreg" data-id="${tid}">${mine.approval === "pending" ? t("withdraw_request") : t("unregister")}</button>` : ""}</div>`
      + (mine.approval === "pending" ? `<p class="tiny" style="margin:8px 0 0;">${t("pending_hint")}</p>` : "")
      + (pairs && mine.addedBy && mine.addedBy !== me.id ? `<p class="tiny" style="margin:8px 0 0;">${t("added_by_partner", { name: esc(pname(mine.addedBy)) })}</p>` : "");
    else if (fitsLevel(tt) === false) regBtn = `<div class="nofit-note">${t(lvNow(me) < +(tt.s.level_min ?? -1) ? "level_too_low" : "level_too_high")} · ${letter(lvNow(me))} ${fmtLv(lvNow(me))}</div>`;
    else if (!canReg) regBtn = `<p class="tiny">${t("registration_closed")}</p>`;
    else if (pairs) {
      const inRange = p => { const lv = lvNow(p); return (tt.s.level_min == null || (lv != null && lv >= +tt.s.level_min)) && (tt.s.level_max == null || (lv != null && lv <= +tt.s.level_max)); };
      const cands = state.players.filter(p => p.active && p.id !== me.id && p.levelStatus === "ok" && !regs.some(r => r.playerId === p.id) && inRange(p)).sort((a, b) => a.name.localeCompare(b.name));
      const emptyPair = firstFreeTeam(tid, 2) != null, anyPlace = firstFreeTeam(tid, 1) != null;
      regBtn = rejNote + (state.view.partnerFor === tid
        ? `<div class="partner-pick"><label class="field"><span class="lbl">${t("choose_partner")}</span><select id="partnerSel">${cands.map(p => `<option value="${p.id}">${esc(p.name)}${p.label ? " (" + esc(p.label) + ")" : ""} · ${letter(lvNow(p))}</option>`).join("")}</select></label>
            ${cands.length ? "" : `<p class="tiny" style="margin:-4px 0 10px;">${t("no_partners")}</p>`}
            <div class="row" style="gap:8px;justify-content:flex-end;"><button class="btn sm" data-act="partner-cancel">${t("cancel")}</button><button class="btn sm primary" data-act="reg-pair" data-id="${tid}" ${cands.length ? "" : "disabled"}>${emptyPair ? t("reg_as_pair") : t("reg_pair_reserve")}</button></div></div>`
        : `<button class="btn primary block" data-act="partner-open" data-id="${tid}">${t("reg_with_partner")}</button>
           ${anyPlace ? `<p class="tiny" style="margin:8px 0 0;text-align:center;">${t("or_take_place")}</p>` : `<button class="btn block" style="margin-top:8px;" data-act="reg" data-id="${tid}">${t("reg_reserve_solo")}</button>`}`) + approvalNote;
    }
    else regBtn = rejNote + `<button class="btn primary block" data-act="reg" data-id="${tid}">${t("register")}${free != null ? ` · ${free ? t("free_slots", { n: free }) : t("reserve")}` : ""}</button>` + approvalNote;
    // карточка пары: 2 места; на первом свободном месте — кнопка «Зайняти»
    const pairCard = n => { const m = teamMembers(tid, n), my = me && m.some(r => r.playerId === me.id);
      const place = k => m[k] ? row(m[k], null) : `<div class="pair-free">${canJoin && k === m.length ? `<button class="btn sm" data-act="reg-team" data-id="${tid}" data-team="${n}">+ ${t("take_place")}</button>` : `<span class="tiny">${t("free_place")}</span>`}</div>`;
      if (!m.length) return `<div class="pair-slot empty"><div class="pair-slot-h"><b>${t("pair")} ${n}</b>${canJoin ? `<button class="btn sm" data-act="reg-team" data-id="${tid}" data-team="${n}">+ ${t("take_place")}</button>` : `<span class="tiny">0/2 · ${t("free_place")}</span>`}</div></div>`;
      return `<div class="pair-slot ${m.length === 2 ? "full" : ""} ${my ? "mine" : ""}"><div class="pair-slot-h"><b>${t("pair")} ${n}</b><span class="tiny">${m.length}/2</span></div>${place(0)}${place(1)}</div>`; };
    const addTeamSel = pairs ? `<select id="addRegTeam" style="flex:0 0 auto;max-width:42%;">${teamNos(tt).filter(n => teamMembers(tid, n).length < 2).map(n => `<option value="${n}">${t("pair")} ${n}</option>`).join("")}<option value="">${t("reserve")}</option></select>` : "";
    return `
      <div class="section-head"><button class="btn ghost sm back" data-act="t-back">‹ ${backLbl()}</button>${canEditT(tt) ? `<button class="btn sm" data-act="edit-t" data-id="${tid}">${t("edit")}</button>` : ""}</div>
      <div class="t-head"><h2 class="t-title">${esc(tt.name)}</h2>
        <div class="t-chips">${isTestT(tt) ? `<span class="test-tag">🧪 ${t("test_tag")}</span>` : ""}<span class="lvb ${letterClass(rangeLabel(tt.s).replace(/^[≤≥] ?/, ""))}">${esc(lvTag(tt.s))}</span><span class="t-chip">${esc(fmtName(tt))}</span>${tt.s.reg_open ? `<span class="t-status live"><i></i>${t("reg_open")}</span>` : `<span class="t-status planned"><i></i>${t("reg_closed")}</span>`}</div></div>
      ${hasRaffle(tt) || canEditT(tt) ? tTabs(tid, [["i", t("tt_tab_info")], ["r", "🎲 " + t("tt_tab_raffle")]], ttTab(tid, "i", ["i", "r"])) : ""}
      ${ttTab(tid, "i", ["i", "r"]) === "r" && (hasRaffle(tt) || canEditT(tt)) ? raffleTabHtml(tt) : `<div class="t-cols"><div class="t-col">
      <div class="card t-info">
        <div class="ti-grid">
          <div class="ti wide"><span class="ti-ic">📅</span><span class="ti-tx"><small>${t("t_date")}</small><b class="ti-date">${tt.date ? (d => d.charAt(0).toUpperCase() + d.slice(1))(new Date(tt.date + "T12:00:00").toLocaleDateString(LOC(), { weekday: "long", day: "numeric", month: "long" })) : "—"}</b>${timeRange(tt.s) ? `<span class="ti-time">🕖 ${timeRange(tt.s)}</span>` : ""}</span></div>
          <div class="ti tap" data-act="fmt-info" data-id="${tid}"><span class="ti-ic">🎾</span><span class="ti-tx"><small>${t("format")}</small><b>${esc(fmtName(tt))}</b></span><span class="ti-q" aria-label="?">?</span></div>
          <div class="ti ${tt.s.place ? "tap" : ""}" ${tt.s.place ? `data-act="open-link" data-url="${esc(mapUrl(tt.s.place, tt.s.place_geo))}"` : ""}><span class="ti-ic">📍</span><span class="ti-tx"><small>${t("place")}</small><b>${esc(tt.s.place || "—")}</b></span>${tt.s.place ? `<span class="ti-map" aria-label="map"><svg viewBox="0 0 24 24"><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg></span>` : ""}</div>
          <div class="ti"><span class="ti-ic">💰</span><span class="ti-tx"><small>${t("price")}</small><b>${tt.s.price ? esc(tt.s.price) + " ₴" : "—"}</b></span></div>
          <div class="ti"><span class="ti-ic">👥</span><span class="ti-tx"><small>${t(pairs ? "pairs_n" : "slots")}</small><b>${pairs ? fullPairs : main.length}${slots ? " / " + slots : ""}</b></span></div>
        </div>
        ${slots || res.length || (tt.s.court_nums || []).length ? `<div class="ti-slots">${slots ? `<i class="ti-bar"><i style="width:${Math.min(100, Math.round((pairs ? fullPairs : main.length) / slots * 100))}%"></i></i>` : ""}
          ${[slots ? (free ? t("free_slots", { n: pairs ? Math.max(0, slots - fullPairs) : free }) : t("reserve")) : "", res.length ? `${t("reserve")}: ${res.length}` : "", (tt.s.court_nums || []).length ? `${t("courts_lbl")}: ${tt.s.court_nums.map(esc).join(", ")}` : ""].filter(Boolean).join(" · ")}</div>` : ""}
        <div style="margin-top:14px;">${regBtn}</div>
        ${tt.s.contact ? `<button class="btn block ghost-b" style="margin-top:8px;" data-act="open-link" data-url="${esc(tt.s.contact)}">${t("write_organizer")} ↗</button>` : ""}
      </div>
      ${prizesHtml(tt)}
      ${tt.s.note ? (() => { const long = tt.s.note.length > 220 || tt.s.note.split("\n").length > 5, open = state.view.noteOpen === tid;
        return `<div class="card t-note"><h3>${t("about_t")}</h3><p class="${long && !open ? "clamp" : ""}">${esc(tt.s.note)}</p>${long ? `<button class="btn ghost sm" data-act="note-toggle" data-id="${tid}">${open ? t("less") : t("more")}</button>` : ""}</div>`; })() : ""}
      </div><div class="t-col">
      ${pairs
        ? `<div class="card"><h3>${t("pairs_title")} <span class="tiny">· ${fullPairs}/${slots || teamNos(tt).length - 1}</span></h3><div class="pair-grid">${teamNos(tt).map(pairCard).join("")}</div></div>`
        : `<div class="card"><h3>${t("main_list")} <span class="tiny">· ${main.length}${slots ? "/" + slots : ""}</span></h3><div style="margin-top:6px;">${main.map(row).join("") || `<div class="tiny">${t("nobody_yet")}</div>`}</div></div>`}
      ${res.length || isAdmin() ? `<div class="card"><h3>${t("reserve_list")} <span class="tiny">· ${res.length}</span></h3><div style="margin-top:6px;">${res.map(row).join("") || `<div class="tiny">${t("nobody_yet")}</div>`}</div></div>` : ""}
      ${splitCardHtml(tt, main.map(r => r.playerId))}
      ${tt.s.kind === "ftour" && tt.s.created_by ? `<div class="card"><span class="tiny">${t("organizer_lbl")}:</span> ${pl(tt.s.created_by)}</div>` : ""}
      ${canEditT(tt) && tt.status !== "played" ? runCardHtml(tt) : ""}
      ${canEditT(tt) && state.group && tt.status === "scheduled" && isUpcoming(tt) && !isTestT(tt) ? `<button class="btn block" style="margin-bottom:12px;" data-act="t-announce" data-id="${esc(tid)}">${t("announce_btn")}</button>` : ""}
      ${isAdmin() ? `<div class="card"><h3>${t("add_player")}</h3><input id="addRegQ" data-act="reg-q" data-id="${tid}" type="search" autocomplete="off" placeholder="${t("search")}" value="${esc(state._addQ || "")}" style="margin-top:8px;"><div class="row" style="margin-top:8px;gap:8px;"><select id="addRegSel" style="flex:1;min-width:0;">${addRegOptions(tid, state._addQ || "")}</select>${addTeamSel}<button class="btn" data-act="reg-add" data-id="${tid}">+</button></div>
        <p class="tiny" style="margin:10px 0 0;">${t("score_later")}</p></div>` : ""}</div></div>`}`;
  }
  // игроки, которых админ может добавить в турнир (без уже записанных), с фильтром по имени
  function addRegOptions(tid, q) {
    const taken = new Set(state.registrations.filter(r => r.tournamentId === tid && r.status !== "cancelled").map(r => r.playerId));
    const qq = String(q || "").trim().toLowerCase();
    const list = state.players.filter(p => p.active && !taken.has(p.id) && (!qq || (p.name + " " + (p.label || "")).toLowerCase().includes(qq))).sort((a,b) => a.name.localeCompare(b.name));
    return list.map(p => `<option value="${p.id}">${esc(p.name)}${p.label ? " (" + esc(p.label) + ")" : ""} · ${letter(lvNow(p))}</option>`).join("") || `<option value="">—</option>`;
  }
  // ---------- итоги турнира: таблица, статистика, раунды по кнопке ----------
  function tournamentResultsHtml(tt, tGames) {
    const tid = tt.id, E = computeElo();
    // история: таблица «после раунда N» (по умолчанию — итог); статистика и призы ниже — всегда за весь турнир
    const H = histInfo(tt, tGames), hG = upToG(tGames, H.upTo) || tGames, pG = upToG(tGames, H.prev);
    const rowsOf = gs => { const sg = gs.filter(scoredG); // очки → победы → личные встречи → Бухгольц (как в живой таблице)
      let rr = playerTable([...new Set(sg.flatMap(g => g.teamA.concat(g.teamB)))], sg);
      if (tt.format === "kotc") { const pos = {}; kotcInfo(tt, gs).order.forEach((o, i) => pos[o.id] = i); rr = rr.slice().sort((a, b) => (pos[a.id] ?? 999) - (pos[b.id] ?? 999)); }
      if (tt.format === "sfinal") { const pos = {}; sfinalPlaces(sfSeed(tt), sfG(tt, gs)).forEach((id, i) => pos[id] = i); rr = rr.slice().sort((a, b) => (pos[a.id] ?? 999) - (pos[b.id] ?? 999)); }
      return rr; };
    const eloD = id => (E.seq[id] || []).filter(x => x.g.tournamentId === tid && x.g.round <= H.upTo).reduce((a, x) => a + x.d, 0);
    const rows = rowsOf(hG), M = pG ? mvMap(rows.map(r => r.id), rowsOf(pG).map(r => r.id)) : null, bhR = tt.format !== "kotc" && rows.some(r => r.showBh);
    const kq = tt.format === "kotc" ? kotcHtml(tt, hG, true) : null;
    const finished = tt.status === "played" || (tt.date && tt.date < today());
    const roundsOpen = !finished || state.view.roundsOpen === tid;
    const byRound = {}; tGames.forEach(g => (byRound[g.round] = byRound[g.round] || []).push(g));
    const rKeys = Object.keys(byRound).sort((a, b) => a - b);
    // статистика турнира
    const facts = [];
    const top = (arr, key) => { const m = Math.max(...arr.map(x => x[key])); return arr.filter(x => x[key] === m); };
    // серии побед, победы «на одно очко», оборона — то, что не видно из таблицы сразу
    // в парных форматах факты — про пары, не про отдельных игроков
    const TM = isTeamF(tt.format) ? teamsFor(tt) : [], tKey = id => { const x = TM.find(m => m.includes(id)); return x ? x.slice().sort().join("|") : id; }, who = k => k.split("|").map(pl).join(" + ");
    const seqOf = {}; tGames.slice().sort((a, b) => a.round - b.round || (a.court || 0) - (b.court || 0)).forEach(g => [[g.teamA, g.scoreA, g.scoreB], [g.teamB, g.scoreB, g.scoreA]].forEach(([tm, own, opp]) => (TM.length ? [tKey(tm[0])] : tm).forEach(id => (seqOf[id] = seqOf[id] || []).push({ w: own > opp, d1: own - opp === 1 }))));
    const streak = Object.entries(seqOf).map(([id, sq]) => { let b = 0, c = 0; sq.forEach(x => { c = x.w ? c + 1 : 0; b = Math.max(b, c); }); return { id, n: b }; }).sort((a, b) => b.n - a.n);
    if (streak[0] && streak[0].n >= 3) { const st = streak.filter(x => x.n === streak[0].n); if (st.length <= 2) facts.push([t("f_streak"), st.map(x => who(x.id)).join(", "), t("f_streak_sub", { n: st[0].n })]); }
    const clutch = Object.entries(seqOf).map(([id, sq]) => ({ id, n: sq.filter(x => x.d1).length })).sort((a, b) => b.n - a.n);
    if (clutch[0] && clutch[0].n >= 2) { const cl = clutch.filter(x => x.n === clutch[0].n); if (cl.length <= 2) facts.push([t("f_clutch"), cl.map(x => who(x.id)).join(", "), t("f_clutch_sub", { n: cl[0].n })]); }
    const allRows = rowsOf(tGames), maxG = Math.max(0, ...allRows.map(x => x.g)), wall = allRows.filter(x => x.g >= Math.max(2, Math.ceil(maxG * 0.6)) && (!TM.length || tKey(x.id).split("|")[0] === x.id)).sort((a, b) => a.pa / a.g - b.pa / b.g)[0];
    if (wall) facts.push([t("f_wall"), TM.length ? who(tKey(wall.id)) : pl(wall.id), t("f_wall_sub", { n: (wall.pa / wall.g).toFixed(1) })]);
    const pairs = {}; tGames.forEach(g => [[g.teamA, g.scoreA - g.scoreB], [g.teamB, g.scoreB - g.scoreA]].forEach(([tm, df]) => { const k = tm.slice().sort().join("|"); const q = pairs[k] = pairs[k] || { ids: tm, n: 0, df: 0 }; q.n++; q.df += df; }));
    const bp = Object.values(pairs).filter(x => x.n >= 2).sort((a, b) => b.df / b.n - a.df / a.n)[0];
    if (bp && bp.df > 0 && !TM.length) facts.push([t("f_best_pair"), bp.ids.map(pl).join(" + "), (bp.df >= 0 ? "+" : "") + (bp.df / bp.n).toFixed(1) + " " + t("per_game")]);
    const gl = g => { const w = g.scoreA >= g.scoreB ? g.teamA : g.teamB, l = g.scoreA >= g.scoreB ? g.teamB : g.teamA; return `${w.map(pl).join(" + ")} <span class="tiny">${t("vs")}</span> ${l.map(pl).join(" + ")}`; };
    const big = tGames.slice().sort((a, b) => Math.abs(b.scoreA - b.scoreB) - Math.abs(a.scoreA - a.scoreB))[0];
    if (big && big.scoreA !== big.scoreB) facts.push([t("f_biggest"), gl(big), Math.max(big.scoreA, big.scoreB) + ":" + Math.min(big.scoreA, big.scoreB) + " · " + tR(tt, "round") + " " + big.round]);
    const close = tGames.filter(g => g !== big).sort((a, b) => Math.abs(a.scoreA - a.scoreB) - Math.abs(b.scoreA - b.scoreB))[0];
    if (close) facts.push([t("f_closest"), gl(close), Math.max(close.scoreA, close.scoreB) + ":" + Math.min(close.scoreA, close.scoreB) + " · " + tR(tt, "round") + " " + close.round]);
    const ones = tGames.filter(g => Math.abs(g.scoreA - g.scoreB) === 1).length;
    if (ones >= 2) facts.push([t("f_ones"), t("f_ones_who", { n: ones, all: tGames.length }), t("f_ones_sub", { p: Math.round(ones / tGames.length * 100) })]);
    const sbox = v => `<span class="sbox">${v}</span>`;
    const match = g => { const wa = g.scoreA > g.scoreB, wb = g.scoreB > g.scoreA; return `<div class="match">
        <div class="court-lbl">${esc(courtLbl(g))}</div>
        <div class="mrow"><div class="pair ${wa ? "winner" : ""}">${pl(g.teamA[0])}<small>${g.teamA[1] ? pl(g.teamA[1]) : ""}</small></div>
          <div class="score">${sbox(g.scoreA)}<span class="colon">:</span>${sbox(g.scoreB)}</div>
          <div class="pair right ${wb ? "winner" : ""}">${pl(g.teamB[0])}<small>${g.teamB[1] ? pl(g.teamB[1]) : ""}</small></div></div></div>`; };
    const medal = i => medalCls(i + 1);
    return `
      <div class="section-head"><button class="btn ghost sm back" data-act="t-back">‹ ${backLbl()}</button>${canEditT(tt) ? `<span style="display:flex;gap:6px;"><button class="btn sm" data-act="fix-open" data-id="${tid}">${t("fix_scores")}</button><button class="btn sm" data-act="edit-t" data-id="${tid}">${t("edit")}</button></span>` : ""}</div>
      <h2 class="t-title">${esc(tt.name)}</h2>
      <p class="tiny" style="margin:-4px 0 12px;">${dateFmt(tt.date, true)}${tt.s.time ? " · " + timeRange(tt.s) : ""}${tt.s.place ? " · " + esc(tt.s.place) : ""} · ${esc(fmtName(tt))} · ${esc(rangeLabel(tt.s))}</p>
      ${(() => { state._rtab = ttTab(tid, "t", ["t", "r", "z"]); return tTabs(tid, [["t", t("tt_tab_table")], ["r", tR(tt, "tt_tab_rounds")], ...(hasRaffle(tt) || canEditT(tt) ? [["z", "🎲 " + t("tt_tab_raffle")]] : [])], state._rtab); })()}
      ${state._rtab === "r" ? rKeys.map(r => `<h3 style="margin:16px 0 8px;">${tR(tt, "round").charAt(0).toUpperCase() + tR(tt, "round").slice(1)} ${r}</h3>${byRound[r].sort((a, b) => (a.court || 0) - (b.court || 0)).map(match).join("")}`).join("")
        : state._rtab === "z" ? raffleTabHtml(tt) : `
      ${(isTeamF(tt.format) && teamsFor(tt).length) || tt.format === "sfinal" ? `<div class="card"><h3>${t("standings")}</h3>${histBar(tt, H, false)}${standingsHtml(tt, hG, pG)}</div>` : ""}
      ${kq ? kq.finCard : ""}
      ${isTeamF(tt.format) || tt.format === "sfinal" ? "" : `<div class="card"><h3>${t("standings")}</h3>${histBar(tt, H, false)}
        <table class="tbl" style="margin-top:6px;"><tr><th></th><th>${t("players")}</th><th>${t("pts")}</th><th>W-L</th><th>${t("diff")}</th>${bhR ? `<th title="${esc(t("bh_title"))}">Bh</th>` : ""}<th>Elo</th></tr>
        ${rows.map((r, i) => { const d = eloD(r.id); return `<tr class="${meCls(r.id)}"><td><span class="pos-badge ${medal(i)}">${i + 1}</span>${mvHtml(M, r.id)}</td>
          <td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${r.id}">${avatarHtml(r.id, 28)}<span class="plink">${esc(pname(r.id))}</span>${lblHtml(r.id)}</span></td>
          <td class="lb-elo">${r.pts}</td><td>${r.w}-${r.l}${r.d ? "-" + r.d : ""}</td><td>${r.pts - r.pa >= 0 ? "+" : ""}${r.pts - r.pa}</td>${bhR ? `<td class="tiny" style="font-size:13px;">${r.showBh ? r.bh : ""}</td>` : ""}
          <td class="tiny ${d >= 0 ? "up" : "down"}" style="font-size:13px;">${d >= 0 ? "+" : ""}${Math.round(d)}</td></tr>`; }).join("")}
        </table>${bhR ? `<p class="tiny tb-note">${t("tb_note")}</p>` : ""}</div>`}
      ${prizeWinnersHtml(tt)}
      ${facts.length ? `<div class="card"><h3>${t("t_stats")}</h3><div class="facts">${facts.map(([k, who, sub]) => `<div class="fact"><div class="tiny">${k}</div><div class="fact-who">${who}</div><div class="fact-sub">${sub}</div></div>`).join("")}</div></div>` : ""}
      ${isAdmin() && finished ? announceCardHtml(tt, tGames) : ""}
      ${tPartners(tt).includes("lupadel") && !hasRaffle(tt) ? partnerHtml("prizes", tt.id) : ""}
      ${splitCardHtml(tt, allRows.map(r => r.id))}`}`;
  }
  // ---------- факты для объявления после турнира (видит только админ, текст можно зачитать) ----------
  function announceFacts(tt, tGames) {
    const GW = tt.format === "sfinal" || tt.format === "gpo", k = key => GW && t(key + "_g") !== key + "_g" ? key + "_g" : key; // в финале сезона и «Групи + плей-оф» считаем гейми, не очки
    const L = [], gs = tGames.filter(scoredG).slice().sort((a, b) => a.round - b.round || (a.court || 0) - (b.court || 0));
    if (!gs.length) return L;
    const N = pnt, P = tm => tm.map(N).join(" + "), sc = g => Math.max(g.scoreA, g.scoreB) + ":" + Math.min(g.scoreA, g.scoreB);
    const W = g => g.scoreA >= g.scoreB ? g.teamA : g.teamB, Lo = g => g.scoreA >= g.scoreB ? g.teamB : g.teamA;
    const vs = g => P(W(g)) + " — " + P(Lo(g)), rnd = g => tR(tt, "round") + " " + g.round, isSF = tt.format === "sfinal";
    const total = gs.reduce((a, g) => a + g.scoreA + g.scoreB, 0);
    L.push(["📊", isSF ? t("af_total_sf", { g: gs.length, p: total }) : t(k("af_total"), { g: gs.length, p: total, r: Math.max(...gs.map(g => g.round)) })]);
    // победители
    const team = isTeamF(tt.format) && teamsOf(tt).length;
    if (team) { const tr = tt.format === "playoff" ? playoffPlaces(teamsOf(tt), gs) : tt.format === "gpo" ? (() => { const tb = teamTable(teamsOf(tt), gs), k = tm => tm.slice().sort().join("|"); return gpoPlaces(gpoCfg(tt), teamsOf(tt), gs).order.map(i => tb.find(r => k(r.players) === k(teamsOf(tt)[i]))).filter(Boolean); })() : teamTable(teamsOf(tt), gs);
      if (tr[0]) L.push(["🏆", t(k("af_winner_team"), { who: P(tr[0].players), pts: tr[0].pts, w: tr[0].w, l: tr[0].l })]);
      if ((tt.format === "playoff" || tt.format === "gpo") && tr[2]) L.push(["🥈", t("af_podium", { b: P(tr[1].players), c: P(tr[2].players) })]);
      if (tt.format !== "playoff" && tt.format !== "gpo" && tr[1]) { const gap = tr[0].pts - tr[1].pts; L.push(["📏", gap === 0 ? t(k("af_gap0")) : t(k("af_gap"), { n: gap, who: P(tr[1].players) })]); } }
    const ids = [...new Set(gs.flatMap(g => g.teamA.concat(g.teamB)))], R = {}; ids.forEach(id => R[id] = { id, pts: 0, pa: 0, w: 0, l: 0, d: 0, g: 0, seq: [] });
    gs.forEach(g => [[g.teamA, g.scoreA, g.scoreB], [g.teamB, g.scoreB, g.scoreA]].forEach(([tm, own, opp]) => tm.forEach(id => { const r = R[id]; r.g++; r.pts += own; r.pa += opp; const res = own > opp ? "w" : own < opp ? "l" : "d"; r[res]++; r.seq.push(res); })));
    const ordI = {}; (isSF ? sfinalPlaces(sfSeed(tt), sfG(tt, tGames)).filter(id => ids.includes(id)) : playerTable(ids, gs).map(r => r.id)).forEach((id, i) => (ordI[id] = i)); // тот же порядок, что в таблице / итоговые места финала
    ids.forEach(id => { if (ordI[id] == null) ordI[id] = 999; });
    const rows = Object.values(R).sort((a, b) => ordI[a.id] - ordI[b.id]);
    if (isSF) { const sg = sfG(tt, gs).filter(g => g.label === "sf"), four = [...new Set(sg.flatMap(g => g.teamA.concat(g.teamB)))];
      if (sg.length) { const F = sfinalTable(four, sg, sfSeed(tt), true);
        L.push(["🏆", t(k("af_winner"), { who: N(F[0].id), pts: F[0].pts, w: F[0].w, l: F[0].l })]);
        if (F[1]) { const gap = F[0].pts - F[1].pts; L.push(["📏", gap === 0 ? t(k("af_gap0")) : t(k("af_gap"), { n: gap, who: N(F[1].id) })]); }
        if (F[2]) L.push(["🥈", t("af_podium", { b: N(F[1].id), c: N(F[2].id) })]); } }
    else if (!team) { const top3 = rows.slice(0, 3);
      L.push(["🏆", t(k("af_winner"), { who: N(top3[0].id), pts: top3[0].pts, w: top3[0].w, l: top3[0].l })]);
      if (top3[1]) { const gap = top3[0].pts - top3[1].pts; L.push(["📏", gap === 0 ? t(k("af_gap0")) : t(k("af_gap"), { n: gap, who: N(top3[1].id) })]); }
      if (top3.length === 3) L.push(["🥈", t("af_podium", { b: N(top3[1].id), c: N(top3[2].id) })]); }
    // самый длинный матч (больше всего очков разыграно) — если счёт не «всегда одна сумма»
    const sums = gs.map(g => g.scoreA + g.scoreB);
    if (new Set(sums).size > 1) { const lg = gs.slice().sort((a, b) => (b.scoreA + b.scoreB) - (a.scoreA + a.scoreB))[0];
      L.push(["⏱", t(k("af_longest"), { m: vs(lg), s: sc(lg), n: lg.scoreA + lg.scoreB, r: rnd(lg) })]); }
    // разгром и самый упорный
    const dec = gs.filter(g => g.scoreA !== g.scoreB);
    const big = dec.slice().sort((a, b) => Math.abs(b.scoreA - b.scoreB) - Math.abs(a.scoreA - a.scoreB) || (b.scoreA + b.scoreB) - (a.scoreA + a.scoreB))[0];
    if (big) L.push(["💥", t("af_blowout", { m: vs(big), s: sc(big), r: rnd(big) })]);
    const tight = dec.filter(g => g !== big).sort((a, b) => Math.abs(a.scoreA - a.scoreB) - Math.abs(b.scoreA - b.scoreB) || (b.scoreA + b.scoreB) - (a.scoreA + a.scoreB));
    if (tight[0]) { const d = Math.abs(tight[0].scoreA - tight[0].scoreB), many = tight.filter(g => Math.abs(g.scoreA - g.scoreB) === d).length;
      L.push(["🫀", t("af_tight", { m: vs(tight[0]), s: sc(tight[0]), r: rnd(tight[0]) }) + (many > 1 ? " " + t("af_tight_more", { n: many - 1, d }) : "")]); }
    const shut = gs.filter(g => Math.min(g.scoreA, g.scoreB) === 0 && g.scoreA !== g.scoreB); if (shut.length) L.push(["🧹", t("af_shutout", { m: shut.map(vs).join("; ") })]);
    const draws = gs.filter(g => g.scoreA === g.scoreB); if (draws.length) L.push(["🤝", t("af_draws", { n: draws.length })]);
    // серии и без поражений (индивидуально)
    const streak = r => { let b = 0, c = 0; r.seq.forEach(x => { c = x === "w" ? c + 1 : 0; b = Math.max(b, c); }); return b; };
    const st = rows.map(r => ({ id: r.id, n: streak(r) })).sort((a, b) => b.n - a.n);
    if (st[0] && st[0].n >= 3) { const who = st.filter(x => x.n === st[0].n); if (who.length <= 3) L.push(["🔥", t("af_streak", { who: (team ? [...new Set(who.map(x => P(teamsOf(tt).find(tm => tm.includes(x.id)) || [x.id])))] : who.map(x => N(x.id))).join(", "), n: st[0].n })]); }
    const unb = rows.filter(r => r.g >= 3 && !r.l); if (unb.length && unb.length <= 4) L.push(["🛡", t("af_unbeaten", { who: (team ? [...new Set(unb.map(x => P(teamsOf(tt).find(tm => tm.includes(x.id)) || [x.id])))] : unb.map(x => N(x.id))).join(", ") })]);
    if (!team) {
      // лучшая оборона: меньше всего пропущено за игру
      const df = rows.filter(r => r.g >= 2).sort((a, b) => a.pa / a.g - b.pa / b.g)[0]; if (df) L.push(["🧱", t(k("af_defense"), { who: N(df.id), n: (df.pa / df.g).toFixed(1) })]);
      // лучший дуэт (партнёры меняются)
      const pr = {}; gs.forEach(g => [[g.teamA, g.scoreA - g.scoreB], [g.teamB, g.scoreB - g.scoreA]].forEach(([tm, d]) => { const k = tm.slice().sort().join("|"); const q = pr[k] = pr[k] || { tm, n: 0, d: 0, w: 0 }; q.n++; q.d += d; if (d > 0) q.w++; }));
      const bp = Object.values(pr).filter(q => q.n >= 2).sort((a, b) => b.d - a.d)[0]; if (bp && bp.d > 0) L.push(["💞", t("af_duo", { who: P(bp.tm), d: bp.d, n: bp.n })]);
      // камбэк: начал с поражения, а финишировал в тройке
      const cb = rows.slice(0, 3).filter(r => r.seq[0] === "l"); if (cb.length) L.push(["🔄", t("af_comeback", { who: cb.map(r => N(r.id)).join(", ") })]);
    }
    // самый результативный раунд
    const byR = {}; gs.forEach(g => byR[g.round] = (byR[g.round] || 0) + g.scoreA + g.scoreB);
    const rk = Object.keys(byR); if (!isSF && rk.length > 1 && new Set(Object.values(byR)).size > 1) { const r = rk.sort((a, b) => byR[b] - byR[a])[0]; L.push(["🎯", t(k("af_round"), { r, n: byR[r] })]); }
    // рост Эло
    const E = computeElo(), eg = ids.map(id => ({ id, d: (E.seq[id] || []).filter(x => x.g.tournamentId === tt.id).reduce((a, x) => a + x.d, 0) })).sort((a, b) => b.d - a.d)[0];
    if (eg && eg.d >= 1) L.push(["📈", t("af_elo", { who: N(eg.id), n: Math.round(eg.d) })]);
    return L;
  }
  function announceCardHtml(tt, tGames) {
    const open = state.view.factsOpen === tt.id;
    const lines = open ? announceFacts(tt, tGames) : [];
    return `<div class="card af-card"><button type="button" class="fold-h" data-act="facts-toggle" data-id="${tt.id}"><span>🎙 ${t("af_title")} <span class="tiny">· ${t("admins_only")}</span></span><span class="chev ${open ? "open" : ""}">›</span></button>
      ${open ? `<div id="factsText" class="af-text">${lines.map(([ic, txt]) => `<p>${ic} ${esc(txt)}</p>`).join("")}</div>
        <button class="btn sm block" style="margin-top:10px;" data-act="facts-copy">⧉ ${t("copy_text")}</button>` : ""}</div>`;
  }
  // ---------- подписи игроков в турнире (только админ ставит, видят все) ----------
  // ---------- статистика нажатий на ссылки партнёра (для ежемесячного отчёта) ----------
  let ptStats = null, ptLoading = false;
  function partnerStatsHtml() {
    if (!ptStats) { if (!ptLoading) { ptLoading = true; const since = new Date(); since.setMonth(since.getMonth() - 6);
        db.partnerClicks(since.toISOString()).then(d => { ptStats = d; }).catch(e => { ptStats = []; console.error(e); }).finally(() => { ptLoading = false; if (state.view.adm === "partner") render(); }); }
      return `<div class="card"><h3>${t("p_stats")}</h3><p class="tiny">…</p></div>`; }
    const now = new Date(), mStart = new Date(now.getFullYear(), now.getMonth(), 1), pStart = new Date(now.getFullYear(), now.getMonth() - 1, 1), d30 = new Date(now - 30 * 864e5);
    const per = (from, to) => { const xs = ptStats.filter(x => { const d = new Date(x.at); return d >= from && (!to || d < to); });
      return { all: xs.length, shop: xs.filter(x => x.kind === "shop").length, consult: xs.filter(x => x.kind === "consult").length, users: new Set(xs.map(x => x.user_id)).size }; };
    const mName = d => d.toLocaleDateString(getLang() === "en" ? "en-GB" : getLang() === "ru" ? "ru-RU" : "uk-UA", { month: "long" });
    const rows = [[mName(now), per(mStart)], [mName(pStart), per(pStart, mStart)], [t("p_30d"), per(d30)], [t("p_6m"), per(new Date(0))]];
    return `<div class="card"><div class="row"><h3 style="margin:0;">${t("p_stats")}</h3><button class="icon-btn" data-act="pt-refresh" title="↻">↻</button></div>
      <table class="tbl" style="margin-top:10px;"><tr><th></th><th>${t("p_clicks")}</th><th>${t("p_shop")}</th><th>${t("p_consult")}</th><th>${t("p_people")}</th></tr>
      ${rows.map(([l, r]) => `<tr><td><b>${esc(l)}</b></td><td class="lb-elo">${r.all}</td><td>${r.shop}</td><td>${r.consult}</td><td>${r.users}</td></tr>`).join("")}</table>
      <p class="tiny" style="margin:8px 0 0;">${t("p_stats_hint")}</p></div>`;
  }
  // ---------- розыгрыш среди участников турнира: честный случайный выбор, результат сохраняется в турнире и виден всем ----------
  function raffleIds(tt) {
    const played = [...new Set(tGamesOf(tt.id).filter(scoredG).flatMap(g => g.teamA.concat(g.teamB)))]; if (played.length) return played;
    const main = regsOf(tt.id).filter(r => r.status === "main" && r.approval !== "pending").map(r => r.playerId);
    return main.length ? main : (tt.participantIds || []).slice();
  }
  const rndInt = n => { const a = new Uint32Array(1); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : (a[0] = Math.floor(Math.random() * 4294967296)); return a[0] % n; };
  const MEDAL = ["🥇", "🥈", "🥉"];
  const placeLbl = i => i < 3 ? MEDAL[i] : `<b>${i + 1}</b>`;
  const imgOk = u => /^(https:\/\/|data:image\/)/.test(String(u || ""));
  // блок «Призи»: места по шаблону (текст + фото), справа — вертикальный «билет» розыгрыша среди всех участников
  function prizesHtml(tt) {
    const pr = (tt.s.prizes || []).filter(x => x && (x.text || x.photo)), rfi = rfItems(tt), won = tt.s.raffles || [];
    if (!pr.length && !rfi.length && !won.length) return tPartners(tt).includes("lupadel") ? partnerHtml("prizes", tt.id) : "";
    const by = pr.map(x => przBy(tt, x)), rb = rfBy(tt), pts = tPartners(tt);
    const all = by.concat(rfi.length ? [rb] : []), head = all.length && all.every(b => b && b === all[0]) ? all[0] : "";
    const pt = k => !head && k ? `<span class="prz-pt"><span>${t("prizes_by")}</span>${lgImg(k)}</span>` : "";
    const ph = (x, ic) => imgOk(x.photo) ? `<img class="prz-ph" src="${esc(x.photo)}" alt="" data-act="prz-zoom" data-url="${esc(x.photo)}">` : `<span class="prz-ph prz-ic">${ic}</span>`;
    const items = pr.map((x, i) => `<div class="prz-item ${i === 0 ? "first" : ""}">
        <span class="prz-place">${placeLbl(i)}</span>${imgOk(x.photo) ? ph(x) : ""}
        <span class="prz-txt"><span class="tiny">${t("place_n", { n: i + 1 })}</span>${esc(x.text || "")}</span>${pt(by[i])}</div>`).join("");
    // розыгрыш: те же строки; кто выиграл — сразу под призом
    const winOf = i => won.find(r => r.item === i) || won.find(r => r.item == null && rfi[i] && r.prize && r.prize === rfi[i].text);
    const rfRows = rfi.map((x, i) => { const w = winOf(i);
      return `<div class="prz-item rf" data-act="tt-tab" data-id="${tt.id}" data-val="r"><span class="prz-place">🎲</span>${ph(x, "🎁")}
        <span class="prz-txt"><span class="tiny">${t("rf_ticket")}</span>${esc(x.text || "")}${w ? `<span class="prz-win">🎉 ${esc(pname(w.winner))}</span>` : ""}</span>${pt(rb)}</div>`; }).join("")
      + (!rfi.length && won.length ? won.map(r => `<div class="prz-item rf" data-act="tt-tab" data-id="${tt.id}" data-val="r"><span class="prz-place">🎲</span><span class="prz-ph prz-ic">🎁</span>
        <span class="prz-txt"><span class="tiny">${t("rf_ticket")}</span>${esc(r.prize || "")}<span class="prz-win">🎉 ${esc(pname(r.winner))}</span></span></div>`).join("") : "");
    const links = pts.map(k => ptLinks(k, "prizes", tt.id, pts.length > 1)).join("");
    return `<div class="card prz-card"><div class="prz-head"><h3>🏆 ${t("prizes")}</h3>${head ? `<span class="prz-by">${t("prizes_by")} ${lgImg(head)}</span>` : ""}</div>
      <div class="prz-list">${items}${rfRows}</div>
      ${rfRows ? `<button type="button" class="prz-more" data-act="tt-tab" data-id="${tt.id}" data-val="r">${t("rf_ticket_sub").replace(/^./, c => c.toUpperCase())} · ${t("rf_open_tab")} ›</button>` : ""}
      ${links ? `<div class="pt-links">${links}</div>` : ""}</div>`;
  }
  // всплывающее окно снизу (описание формата и т.п.)
  function sheet(title, html) {
    const d = document.createElement("div"); d.className = "sheet-bg";
    d.innerHTML = `<div class="sheet" role="dialog"><div class="sheet-h"><b>${title}</b><button type="button" class="icon-btn sheet-x" aria-label="close">✕</button></div><div class="sheet-b">${html}</div></div>`;
    d.onclick = e => { if (e.target === d || e.target.closest(".sheet-x")) d.remove(); }; document.body.appendChild(d); return d;
  }
  const fmtStd = key => { const k = "fmt_long_" + key, v = t(k); return v && v !== k ? v : t("fmt_" + (key === "roundrobin" ? "team_americano" : key)); };
  const fmtLeague = key => { const n = ((state.league || {}).fmt_notes || {})[key]; return typeof n === "string" ? n.trim() : ""; };
  const fmtLong = (tt) => { const own = (tt.s.format_note || "").trim(); return own || fmtLeague(fmtKey(tt)) || fmtStd(fmtKey(tt)); };
  // правила всех доступных форматов: чипы сверху, текст — снизу (для выбора формата при создании и запуске турнира)
  function fmtRulesSheet(cur) {
    const list = fmtAllowed(FMT_ALL, cur), body = k => (fmtLeague(k) || fmtStd(k)).split(/\n{2,}/).map(x => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("");
    const d = sheet("📖 " + t("fmt_rules"), `<div class="wrap-tags fr-tags">${list.map(k => `<span class="chip sm ${k === cur ? "active" : ""}" data-x="${k}">${t(k)}</span>`).join("")}</div><div class="fr-body">${body(list.includes(cur) ? cur : list[0])}</div>`);
    const b = d.querySelector(".sheet-b");
    b.addEventListener("click", e => { const x = e.target.closest("[data-x]"); if (!x) return; b.querySelectorAll("[data-x]").forEach(c => c.classList.toggle("active", c === x)); b.querySelector(".fr-body").innerHTML = body(x.dataset.x); });
  }
  // окно «?» формата; админ может поменять описание — для этого турнира или как стандартное для формата во всей лиге
  function fmtSheet(tt) {
    const key = fmtKey(tt), body = txt => txt.split(/\n{2,}/).map(x => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("");
    const d = sheet("🎾 " + esc(fmtName(tt)), body(fmtLong(tt)) + (canEditT(tt) ? `<button type="button" class="btn sm" data-x="edit" style="margin-top:8px;">✎ ${t("fmt_edit")}</button>` : ""));
    const b = d.querySelector(".sheet-b");
    b.addEventListener("click", async e => { const x = e.target.closest("[data-x]"); if (!x) return; const act = x.dataset.x;
      if (act === "edit") {
        b.innerHTML = `<textarea id="fmtEd" rows="10" style="width:100%;">${esc(fmtLong(tt))}</textarea>
          <p class="tiny" style="margin:6px 0 10px;">${t("fmt_edit_hint")}</p>
          ${isAdmin() ? `<label class="row" style="gap:10px;cursor:pointer;margin-bottom:10px;"><span class="tiny" style="flex:1;">${t("fmt_edit_all", { f: esc(fmtName(tt)) })}</span><input type="checkbox" id="fmtEdAll" style="width:20px;height:20px;"></label>` : ""}
          <div class="row" style="gap:8px;justify-content:space-between;"><button type="button" class="btn sm ghost" data-x="reset">↺ ${t("fmt_reset")}</button><button type="button" class="btn sm primary" data-x="save">${t("save")}</button></div>`;
        return; }
      if (act !== "save" && act !== "reset") return;
      const txt = act === "reset" ? "" : String((b.querySelector("#fmtEd") || {}).value || "").trim(), all = !!(b.querySelector("#fmtEdAll") || {}).checked;
      x.classList.add("busy");
      try {
        if (all || (act === "reset" && isAdmin() && !tt.s.format_note)) { const fn = { ...((state.league || {}).fmt_notes || {}) }; if (txt && txt !== fmtStd(key)) fn[key] = txt; else delete fn[key]; state.league = await db.saveLeagueSettings({ fmt_notes: fn }); }
        const own = all || act === "reset" ? "" : (txt === (fmtLeague(key) || fmtStd(key)) ? "" : txt);
        if ((tt.s.format_note || "") !== own) { const ns = { ...tt.s }; if (own) ns.format_note = own; else delete ns.format_note; await db.saveTournament(tRow(tt, { s: ns })); tt.s = ns; }
        d.remove(); toast(t("saved")); render();
      } catch (er) { x.classList.remove("busy"); err(er); } });
  }
  // призы розыгрыша: новый список raffle_items, старое поле raffle_text — как один приз
  const rfItems = tt => { const a = (tt.s.raffle_items || []).filter(x => x && (x.text || x.photo)); return a.length ? a : (tt.s.raffle_text ? [{ text: tt.s.raffle_text, photo: "" }] : []); };
  const hasRaffle = tt => rfItems(tt).length > 0 || (tt.s.raffles || []).length > 0;
  // вкладка «Розіграш»: партнёр, призы с фото, победители (админ разыгрывает случайно или выбирает вручную)
  function raffleTabHtml(tt) {
    const items = rfItems(tt), list = tt.s.raffles || [], won = new Set(list.map(r => r.winner)), pool = raffleIds(tt).filter(id => !won.has(id)), adm = canEdit();
    const winOf = i => list.find(r => r.item === i) || (items[i] && list.find(r => r.item == null && r.prize && r.prize === items[i].text));
    const rk = rfBy(tt) || (items.length ? "" : tPartners(tt)[0] || ""), rl = rk ? ptLinks(rk, "raffle", tt.id) : "";
    const ptCard = rk ? `<div class="card pt-card prizes rf-pt"><div class="pt-top"><span class="pt-kick">${t("rf_partner")}</span>${lgImg(rk, "pt-logo")}</div>
      ${rl ? `<div class="pt-links">${rl}</div>` : ""}</div>` : "";
    const rows = items.map((x, i) => { const w = winOf(i), wi = w ? list.indexOf(w) : -1;
      return `<div class="rfi ${w ? "won" : ""}">
        ${imgOk(x.photo) ? `<img class="rfi-ph" src="${esc(x.photo)}" alt="" data-act="prz-zoom" data-url="${esc(x.photo)}">` : `<span class="rfi-ph rfi-ic">🎁</span>`}
        <div class="rfi-main"><div class="rfi-name">${esc(x.text || t("rf_ph", { n: i + 1 }))}</div>
          ${w ? `<div class="rfi-win">🎉 <span class="plink" data-act="open-profile" data-id="${esc(w.winner)}">${esc(pname(w.winner))}</span>${lblHtml(w.winner)}${adm ? ` <button class="icon-btn" data-act="rf-del" data-id="${tt.id}" data-val="${wi}" title="${t("delete")}">✕</button>` : ""}</div>`
            : adm ? (state.view.rfPick === tt.id + ":" + i
              ? `<div class="rfi-pick"><select id="rfPickSel">${raffleIds(tt).filter(id => !won.has(id)).map(id => `<option value="${id}">${esc(pnt(id))}</option>`).join("")}</select><button class="btn sm primary" data-act="rf-pick-save" data-id="${tt.id}" data-val="${i}">✓</button><button class="btn sm ghost" data-act="rf-pick" data-id="${tt.id}" data-val="">✕</button></div>`
              : `<div class="rfi-acts"><button class="btn sm primary" data-act="rf-run" data-id="${tt.id}" data-val="${i}" ${pool.length ? "" : "disabled"}>🎲 ${t("rf_draw")}</button><button class="btn sm" data-act="rf-pick" data-id="${tt.id}" data-val="${i}">${t("rf_pick")}</button></div>`)
            : `<div class="rfi-wait">${t("rf_not_yet")}</div>`}
          <div class="rf-stage" id="rfStage${i}"></div></div></div>`; }).join("");
    const extra = list.filter(r => r.item == null && !items.some(x => x.text && x.text === r.prize));
    const extraRows = extra.map(r => `<div class="rf-row"><span class="rf-ic">🎁</span><div style="flex:1;min-width:0;"><b>${pnl(r.winner)}</b><div class="tiny">${r.prize ? esc(r.prize) + " · " : ""}${t("rf_of", { n: r.n })}</div></div>${adm ? `<button class="icon-btn" data-act="rf-del" data-id="${tt.id}" data-val="${list.indexOf(r)}" title="${t("delete")}">✕</button>` : ""}</div>`).join("");
    return `${ptCard}
      <div class="card rf-tab"><h3>🎲 ${t("rf_title")}</h3><p class="tiny" style="margin:4px 0 10px;">${t("rf_tab_sub", { n: raffleIds(tt).length })}</p>
        ${rows || `<p class="tiny">${adm ? t("rf_none_admin") : t("rf_none")}</p>`}
        ${extraRows ? `<h3 class="sub-h" style="margin:14px 0 6px;">${t("rf_others")}</h3>${extraRows}` : ""}
        ${adm && !items.length ? `<div class="rf-stage" id="rfStage"></div><div class="row" style="gap:8px;margin-top:10px;"><input type="text" id="rfPrize" maxlength="60" autocomplete="off" placeholder="${t("rf_prize_ph")}" style="flex:1;min-width:0;"><button class="btn primary" data-act="rf-run" data-id="${tt.id}" ${pool.length ? "" : "disabled"}>${t("rf_run")}</button></div>` : ""}
      </div>`;
  }
  // вкладки страницы турнира (Турнір / Таблиця / Раунди / Розіграш)
  const tTabs = (tid, tabs, cur) => `<div class="seg live-tabs tt-tabs">${tabs.map(([k, l]) => `<button class="${cur === k ? "active" : ""}" data-act="tt-tab" data-id="${tid}" data-val="${k}">${l}</button>`).join("")}</div>`;
  const ttTab = (tid, def, allowed) => { const v = state.view.ttTab && state.view.ttTab[tid]; return allowed.includes(v) ? v : def; };
  function raffleHtml(tt) {
    const list = tt.s.raffles || [];
    const rows = list.map((r, i) => `<div class="rf-row"><span class="rf-ic">🎁</span><div style="flex:1;min-width:0;"><b>${pnl(r.winner)}</b><div class="tiny">${r.prize ? esc(r.prize) + " · " : ""}${t("rf_of", { n: r.n })}</div></div>${isAdmin() ? `<button class="icon-btn" data-act="rf-del" data-id="${tt.id}" data-val="${i}" title="${t("delete")}">✕</button>` : ""}</div>`).join("");
    if (!canEdit()) return list.length && !(tt.s.raffle_text || (tt.s.prizes || []).length) ? `<div class="card rf-card"><h3>🎲 ${t("rf_title")}</h3>${rows}</div>` : "";
    const won = new Set(list.map(r => r.winner)), pool = raffleIds(tt).filter(id => !won.has(id));
    const open = state.view.rfOpen === tt.id || list.length;
    return `<div class="card rf-card"><button class="rounds-toggle ${open ? "open" : ""}" data-act="rf-toggle" data-id="${tt.id}" style="margin:0;">🎲 ${t("rf_title")}${list.length ? ` <span class="tiny">· ${list.length}</span>` : ""}<span class="chev">›</span></button>
      ${open ? `${rows}<div class="rf-stage" id="rfStage"></div>
      <div class="row" style="gap:8px;margin-top:10px;"><input type="text" id="rfPrize" maxlength="60" autocomplete="off" placeholder="${t("rf_prize_ph")}" style="flex:1;min-width:0;"><button class="btn primary" data-act="rf-run" data-id="${tt.id}" ${pool.length ? "" : "disabled"}>${t("rf_run")}</button></div>
      <p class="tiny" style="margin:8px 0 0;">${t("rf_hint", { n: pool.length })}</p>` : ""}</div>`;
  }
  let rfBusy = false;
  async function runRaffle(tid, btn, item) {
    const tt = byId(state.tournaments, tid); if (!tt || rfBusy) return;
    const list = tt.s.raffles || [], won = new Set(list.map(r => r.winner)), pool = raffleIds(tt).filter(id => !won.has(id)); if (!pool.length) return;
    const it = item != null ? rfItems(tt)[item] : null;
    const prize = it ? String(it.text || "") : String((document.getElementById("rfPrize") || {}).value || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const winner = pool[rndInt(pool.length)], stage = document.getElementById(item != null ? "rfStage" + item : "rfStage");
    rfBusy = true; savingN++; if (btn) btn.disabled = true;
    try {
      if (stage) { stage.classList.add("on"); const t0 = Date.now(), dur = 2600; let k = 0;
        await new Promise(res => { const step = () => { const el = Date.now() - t0; if (el >= dur) return res();
          stage.innerHTML = `<span>${esc(pnt(pool[(k++ + rndInt(pool.length)) % pool.length]))}</span>`; setTimeout(step, 50 + el / dur * 220); }; step(); });
        stage.innerHTML = `<span class="win">🎉 ${esc(pnt(winner))}</span>`; }
      const raffles = list.concat([{ winner, prize, n: pool.length, at: new Date().toISOString(), ...(item != null ? { item } : {}) }]);
      await db.saveTournament(tRow(tt, { s: { ...tt.s, raffles } })); tt.s = { ...tt.s, raffles };
      await db.addLog(`Розыгрыш «${tt.name}»${prize ? " (" + prize + ")" : ""}: ${pname(winner)} из ${pool.length}`).catch(() => {});
      await new Promise(r => setTimeout(r, 1800));
    } catch (e) { err(e); } finally { rfBusy = false; savingN--; render(); }
  }
  // смешанный турнир: админ сам решает, в какую лигу сезона идут очки каждого игрока
  function splitCardHtml(tt, ids) {
    if (!isAdmin() || tLeague(tt) !== "split" || !ids.length) return "";
    const open = state.view.splitOpen === tt.id, fixedN = ids.filter(id => splitFixed(tt, id)).length;
    const cnt = lg => ids.filter(id => splitLg(tt, id) === lg).length;
    const head = `<button class="row split-head" data-act="split-toggle" data-id="${tt.id}" style="width:100%;background:none;border:0;color:inherit;padding:0;text-align:left;">
      <div style="flex:1;min-width:0;"><h3 style="margin:0;">${t("split_title")}</h3><div class="tiny" style="margin-top:4px;">D · ${cnt("D")} &nbsp;·&nbsp; C · ${cnt("C")}${fixedN < ids.length ? ` · <span style="color:var(--orange,#FF7A1A)">${t("split_auto_n", { n: ids.length - fixedN })}</span>` : ""}</div></div>
      <span class="s-chev ${open ? "open" : ""}">›</span></button>`;
    if (!open) return `<div class="card">${head}</div>`;
    const rowsH = ids.slice().sort((a, b) => pname(a).localeCompare(pname(b))).map(id => { const lg = splitLg(tt, id), fx = splitFixed(tt, id);
      return `<div class="row split-row"><span class="lb-p" style="flex:1;min-width:0;">${avatarHtml(id, 26)}<span class="plink">${esc(pname(id))}</span><span class="tiny" style="margin-left:6px;">${lvNow(id) != null ? (+lvNow(id)).toFixed(2) : ""}</span></span>
        <div class="seg split-seg">${LEAGUES.map(L => `<button class="${lg === L ? "active" : ""} ${lg === L && !fx ? "auto" : ""}" data-act="split-set" data-id="${tt.id}" data-pid="${id}" data-val="${L}">${L}</button>`).join("")}</div></div>`; }).join("");
    return `<div class="card">${head}<p class="tiny" style="margin:10px 0 8px;line-height:1.45;">${t("split_hint")}</p>${rowsH}
      ${fixedN < ids.length ? `<button class="btn sm ghost" style="margin-top:10px;" data-act="split-fix" data-id="${tt.id}">${t("split_fix_all")}</button>` : ""}</div>`;
  }
  function labelsCardHtml(tt, ids) {
    if (!isAdmin() || !ids.length) return "";
    const open = state.view.lblOpen === tt.id, n = ids.filter(id => LBL[id]).length;
    return `<div class="card lbl-card"><button type="button" class="fold-h" data-act="lbl-toggle" data-id="${tt.id}"><span>✎ ${t("lbl_title")}${n ? ` <span class="tiny">· ${n}</span>` : ""}</span><span class="chev ${open ? "open" : ""}">›</span></button>
      ${open ? `<p class="tiny" style="margin:8px 0 10px;">${t("lbl_hint")}</p>${ids.slice().sort((a, b) => pname(a).localeCompare(pname(b))).map(id => `<div class="lbl-row"><span class="lbl-name">${esc(pname(id))}</span>
        <span class="ok-wrap"><input type="text" class="lbl-in" data-tid="${tt.id}" data-pid="${id}" maxlength="30" autocomplete="off" enterkeyhint="done" value="${esc(LBL[id] || "")}" placeholder="${t("lbl_ph")}"><button type="button" class="ok-btn" data-act="lbl-ok" aria-label="${t("save")}">✓</button></span></div>`).join("")}` : ""}</div>`;
  }
  async function saveLabel(inp) {
    const tt = byId(state.tournaments, inp.dataset.tid), pid = inp.dataset.pid; if (!tt) return;
    const val = String(inp.value || "").replace(/\s+/g, " ").trim().slice(0, 30), cur = (tt.s.labels || {})[pid] || "";
    if (val === cur) return;
    const labels = { ...(tt.s.labels || {}) }; if (val) labels[pid] = val; else delete labels[pid];
    try { await db.saveTournament(tRow(tt, { s: { ...tt.s, labels } })); tt.s = { ...tt.s, labels }; LBL = labels; toast(t("saved")); if (!isBusy(document.activeElement)) render(); } catch (e) { err(e); }
  }
  // ---------- проведение турнира: старт, раунды, счёт, таблица наживо ----------
  const TEAM_F = ["team_americano", "roundrobin", "playoff", "gpo"], STEP_F = ["mexicano", "swiss", "kotc"];
  const isTeamF = f => TEAM_F.includes(f);
  const scoredG = g => g.scoreA != null && g.scoreB != null;
  const tGamesOf = tid => state.games.filter(g => g.tournamentId === tid);
  const strengthFn = () => { const E = computeElo(); return id => ((E.ratings[id] ?? 2500) - 2500) / 50; };
  const tRow = (tt, patch) => ({ id: tt.id, seq: tt.seq, name: tt.name, date: tt.date, status: tt.status, format: tt.format, courts: tt.courts, participantIds: tt.participantIds, teams: tt.teams, scoring: tt.scoring, rounds: tt.rounds, s: tt.s, ...patch });
  const runPlayers = tid => regsOf(tid).filter(r => r.status === "main" && r.approval !== "pending").map(r => r.playerId);
  const teamsOf = tt => (tt.teams || []).map(x => x.players || x).filter(x => Array.isArray(x) && x.length === 2);
  // «Групи + плей-оф за всі місця»: конфіг (групи як індекси пар у порядку посіву) і стан за матчами
  const gpoCfg = tt => (tt.s && tt.s.gpo) || { groups: [], up: 2, size: 3 };
  const gpoOf = (tt, gs) => gpoState(gpoCfg(tt), teamsOf(tt), gs || tGamesOf(tt.id));
  function gpoRange(st, tier, start) { // назва сітки за її першим місцем: верхня / нижня / місця 5–8 / за 7 місце
    const tr = st.tiers.find(x => x.tier === tier) || { start: 1, n: 0 }, end = tr.start + tr.n - 1;
    const sz = Math.max(1, ...st.nodes.filter(n => n.tier === tier && n.start === start).map(n => n.size));
    if (start === tr.start) return st.tiers.length > 1 ? t(tier === 1 ? "gpo_upper" : "gpo_lower") : t("gpo_bracket");
    const to = Math.min(start + sz - 1, end); return to > start + 1 ? t("gpo_places", { a: start, b: to }) : t("gpo_place", { n: start });
  }
  function gpoLabel(tt, label, st) {
    if (/^g[A-P]$/.test(label || "")) return t("gpo_group", { g: label.slice(1) });
    const p = gpoParseLabel(label); if (!p) return t("po_" + label);
    if (p.size === 2) return p.start === 1 ? t("po_final") : t("gpo_place", { n: p.start });
    return "1/" + p.size / 2 + " · " + gpoRange(st || gpoOf(tt), p.tier, p.start);
  }
  const poLbl = (tt, label, st) => tt.format === "gpo" ? gpoLabel(tt, label, st) : t("po_" + label);
  const pairName = tm => `${pl(tm[0])} + ${pl(tm[1])}`;
  const gameId = (tid, r, c) => `${tid}-r${r}-c${c}`;
  // id матча должен заканчиваться на «-c<позиция корта>» — по нему KotC и сортировки понимают порядок кортов (posOf)
  const freshGameId = (tid, r, c) => { const id = gameId(tid, r, c); return state.games.some(g => g.id === id) ? `${tid}-x${Math.random().toString(36).slice(2, 6)}-r${r}-c${c}` : id; };
  // корты турнира: номера («2, 3, 5», «2.3.5», «2 3 5») или названия через запятую («Центральний, Скляний, 3»); пусто — корты 1, 2, 3…
  const parseCourts = v => {
    const out = [];
    String(v || "").split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).forEach(tok => {
      if (/^[\d\s.]+$/.test(tok)) tok.split(/[^0-9]+/).filter(Boolean).map(Number).filter(n => n > 0 && n < 100).forEach(n => out.push(n));
      else out.push(tok.replace(/\s+/g, " ").slice(0, 24));
    });
    const seen = new Set(); return out.filter(x => { const k = String(x).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
  };
  const courtNo = (nums, i) => (nums && nums[i - 1]) || i; // i — порядковый номер матча в раунде (с 1)
  // в базе games.court — число (по нему сортируем); если среди кортов есть названия — court = порядковый номер, а имя в court_name
  const courtOf = (nums, i) => (nums || []).some(x => typeof x === "string") ? { court: i, courtName: String((nums || [])[i - 1] ?? i) } : { court: courtNo(nums, i), courtName: null };
  const courtLbl = g => { const n = g.courtName; if (!n) return `${t("court")} ${g.court || "—"}`; return /^\d+$/.test(n) ? `${t("court")} ${n}` : n; };
  // ---------- King of the Court ----------
  // позиция корта в раунде (1 — главный): берём из id матча «…-rN-cK»
  const fmtKey = tt => tt.format === "kotc" && kotcCfg(tt).final ? "kotc_am" : (tt.format || "americano");
  const fmtName = tt => t(fmtKey(tt));
  const isKf = f => f === "kotc" || f === "kotc_am";
  // ---------- Финал сезона ----------
  const SF_L = ["sa", "sb", "s58", "sf"], isSfG = g => SF_L.includes(g.label);
  // замена в финале: новый игрок занимает слот ушедшего (тот же номер посева и уже набранные гейми)
  const sfMapF = tt => { const m = {}; subsOf(tt).forEach(x => { m[x.o] = x.n; }); return id => { let k = 0; while (m[id] && k++ < 9) id = m[id]; return id; }; };
  const sfSeed = tt => { const f = sfMapF(tt); return ((tt.s && tt.s.sfinal && tt.s.sfinal.seed) || tt.participantIds || []).slice(0, 8).map(f); };
  const sfG = (tt, gs) => { if (!subsOf(tt).length) return gs; const f = sfMapF(tt); return gs.map(g => ({ ...g, teamA: g.teamA.map(f), teamB: g.teamB.map(f) })); };
  const SF_W = { "": "", "ів": "ів", "ов": "ей", "и": "і", "ы": "и", "у": "у", "а": "а", "і": "і", "е": "е", "ом": "ем" };
  const sfWord = x => String(x).replace(/([Рр])аунд(ів|ов|ом|и|ы|у|а|і|е)?/g, (_, r, e) => (r === "Р" ? "М" : "м") + "атч" + (SF_W[e || ""] ?? "")).replace(/\b([Rr])ound(s?)\b/g, (_, r, pl) => (r === "R" ? "M" : "m") + "atch" + (pl ? "es" : ""));
  const tR = (tt, k, v) => { const x = t(k, v); return tt && tt.format === "sfinal" ? sfWord(x) : x; };
  // посев по таблице сезона: последний начавшийся к дате турнира сезон, лиги D и C; кого нет в таблице — после, по рейтингу
  function sfSeedOf(tt, ids) {
    const S = SEASONS.filter(x => x.start <= (tt.date || today())).pop() || SEASONS[0], pos = {};
    LEAGUES.forEach((lg, li) => seasonTable(S, lg).rows.forEach((r, k) => { if (r.pos != null && pos[r.id] == null) pos[r.id] = li * 1000 + k; }));
    const E = computeElo(), el = id => E.ratings[id] ?? 0;
    return ids.slice().sort((a, b) => (pos[a] ?? 1e6) - (pos[b] ?? 1e6) || el(b) - el(a));
  }
  const sfInfo = (tt, games0) => { const seed = sfSeed(tt), games = sfG(tt, games0), gg = games.filter(g => g.label === "sa" || g.label === "sb");
    return { seed, T: sfinalGroupTables(seed, gg), sf: games.filter(g => g.label === "sf"), m58: games.find(g => g.label === "s58"), m58s: games.filter(g => g.label === "s58"), places: sfinalPlaces(seed, games), groupsDone: gg.length === 6 && gg.every(scoredG) }; };
  // группы сыграны → матч за 5–8 и финал четырёх; поправили счёт в группе, а вторая стадия ещё не начата — пересобираем составы
  // изменит ли счёт a:b матча группы составы второй стадии, где уже есть счета
  function sfConflict(tt, g, a, b) {
    if (g.label !== "sa" && g.label !== "sb") return false;
    const gs = tGamesOf(tt.id).map(x => x.id === g.id ? { ...x, scoreA: a, scoreB: b } : x), I = sfInfo(tt, gs); if (!I.groupsDone) return false;
    const ex = gs.filter(x => x.label === "s58" || x.label === "sf").sort((p, q) => p.round - q.round); if (!ex.some(scoredG)) return false;
    const f = sfMapF(tt), nx = sfinalStage2(I.seed, sfG(tt, gs));
    return nx.some((m, i) => ex[i] && (ex[i].teamA.map(f).join() !== m.teamA.join() || ex[i].teamB.map(f).join() !== m.teamB.join()));
  }
  async function sfinalAdvance(tt) {
    const pre = state._sfRestage === tt.id; state._sfRestage = null; // админ уже подтвердил пересборку до сохранения счёта
    const gs = tGamesOf(tt.id), I = sfInfo(tt, gs); if (!I.groupsDone) return;
    const nx = sfinalStage2(I.seed, sfG(tt, gs)), ex = gs.filter(g => g.label === "s58" || g.label === "sf").sort((a, b) => a.round - b.round), upd = [], f = sfMapF(tt);
    const diff = nx.some((m, i) => ex[i] && (ex[i].teamA.map(f).join() !== m.teamA.join() || ex[i].teamB.map(f).join() !== m.teamB.join()));
    const put = (clr) => nx.forEach((m, i) => { const g = ex[i]; if (g && g.label === m.label && (clr || g.teamA.map(f).join() !== m.teamA.join() || g.teamB.map(f).join() !== m.teamB.join())) { g.teamA = m.teamA; g.teamB = m.teamB; if (clr) { g.scoreA = null; g.scoreB = null; } upd.push(g); } });
    let msg = "sf_stage2_ready";
    if (!ex.length) nx.forEach((m, i) => { const g = { id: freshGameId(tt.id, 7 + i, 1), tournamentId: tt.id, round: 7 + i, ...courtOf(tt.s.court_nums, 1), teamA: m.teamA, teamB: m.teamB, scoreA: null, scoreB: null, label: m.label }; upd.push(g); state.games.push(g); });
    else if (!diff) { if (ex.length >= nx.length) return; // старый турнир без новых матчей за 5–8 — досоздаём недостающие в конец
      const r0 = Math.max(...gs.map(g => g.round)); nx.slice(ex.length).forEach((m, i) => { const g = { id: freshGameId(tt.id, r0 + 1 + i, 1), tournamentId: tt.id, round: r0 + 1 + i, ...courtOf(tt.s.court_nums, 1), teamA: m.teamA, teamB: m.teamB, scoreA: null, scoreB: null, label: m.label }; upd.push(g); state.games.push(g); }); }
    else if (ex.every(g => !scoredG(g))) { put(false); msg = "sf_restaged"; }
    // во второй стадии уже есть счета, а выход из групп изменился — спрашиваем
    else if (pre || await ask(t("sf_restage_q"))) { put(true); msg = "sf_restaged_clr"; }
    else { toast(t("sf_restage_kept"), 5000); return; }
    if (upd.length) { await db.saveGames(upd); toast(t(msg)); }
  }
  function sfTablesHtml(tt, games) {
    const I = sfInfo(tt, games), sg = games.filter(scoredG), seedNo = id => I.seed.indexOf(id) + 1;
    const nm = id => `<span class="lb-p" data-act="open-profile" data-id="${id}">${avatarHtml(id, 24)}<span class="plink">${esc(pname(id))}</span>${lblHtml(id)}</span>`;
    const tb = (rows, opt) => `<table class="tbl sf-tbl" style="margin-top:6px;"><tr><th></th><th>${t("players")}</th><th title="${esc(t("sf_games_t"))}">${t("sf_games")}</th>${opt.diff ? `<th>${t("diff")}</th>` : ""}<th>W-L</th><th title="${esc(t("sf_seed_t"))}">#</th></tr>
      ${rows.map((r, i) => `<tr class="${meCls(r.id)} ${opt.cut && i === opt.cut - 1 ? "sf-cut" : ""}"><td><span class="pos-badge ${opt.medal ? medalCls(i + 1) : opt.cut && i < opt.cut ? "gold" : ""}">${(opt.from || 1) + i}</span></td><td class="lb-name">${nm(r.id)}${r.tb ? `<span class="sf-tb">${t("sf_tb_" + r.tb)}</span>` : ""}</td>
        <td class="lb-elo">${r.pts}</td>${opt.diff ? `<td>${r.pts - r.pa >= 0 ? "+" : ""}${r.pts - r.pa}</td>` : ""}<td>${r.w}-${r.l}${r.d ? "-" + r.d : ""}</td><td class="tiny">${seedNo(r.id)}</td></tr>`).join("")}</table>`;
    let h = "";
    if (I.sf.length) { const four = [...new Set(I.sf.flatMap(g => g.teamA.concat(g.teamB)))];
      h += `<h4 class="sf-h">👑 ${t("sf_final4")}</h4><p class="tiny sf-note">${t("sf_final4_note")}</p>${tb(sfinalTable(four, I.sf, I.seed, true), { diff: true, medal: true })}`;
      const low = I.places.slice(4);
      if (I.m58s.length >= 2) h += `<h4 class="sf-h">${t("sf_58")}</h4><p class="tiny sf-note">${t("sf_58_note_rr")}</p>${tb(sfinalTable(low, I.m58s, I.seed, true), { diff: true, from: 5 })}`;
      else { const st = (() => { const gg = sfG(tt, games).filter(g => ["sa", "sb", "s58"].includes(g.label)), S = {}; low.forEach(id => S[id] = { id, pts: 0, pa: 0, w: 0, d: 0, l: 0 }); gg.filter(scoredG).forEach(g => [[g.teamA, g.scoreA, g.scoreB], [g.teamB, g.scoreB, g.scoreA]].forEach(([tm, a, b]) => tm.forEach(id => { const x = S[id]; if (!x) return; x.pts += a; x.pa += b; if (a > b) x.w++; else if (a < b) x.l++; else x.d++; }))); const rr = low.map(id => S[id]), W = {}; I.m58s.filter(g => scoredG(g) && g.scoreA !== g.scoreB).forEach(g => (g.scoreA > g.scoreB ? g.teamA : g.teamB).map(sfMapF(tt)).forEach(id => (W[id] = (W[id] || 0) + 1)));
        rr.forEach((r, i) => { const nb = [rr[i - 1], rr[i + 1]].filter(x => x && x.pts === r.pts); if (nb.length) r.tb = nb.some(x => (W[x.id] || 0) !== (W[r.id] || 0)) ? "m58" : "seed"; }); return rr; })();
      h += `<h4 class="sf-h">${t("sf_58")}</h4><p class="tiny sf-note">${t("sf_58_note")}</p>${tb(st, { from: 5 })}`; } }
    h += `<h4 class="sf-h">${t("sf_group", { g: "A" })}</h4>${tb(I.T.A, { cut: 2 })}<h4 class="sf-h">${t("sf_group", { g: "B" })}</h4>${tb(I.T.B, { cut: 2 })}`;
    return h + `<p class="tiny tb-note">${t("sf_tb_note")}</p>`;
  }
  const posOf = g => { const m = /-c(\d+)$/.exec(g.id || ""); return m ? +m[1] : (g.court || 1); };
  // форматы, где корт ничего не значит по правилам — матчи раскидываем по кортам (Король корта и плей-офф не трогаем)
  const MIX_F = ["americano", "team_americano", "roundrobin"];
  const mixHist = gs => gs.filter(g => g.label !== "kf").map(g => ({ ids: g.teamA.concat(g.teamB), slot: posOf(g) - 1, round: g.round }));
  // final: true — King of the Court + финал американо на 4 (старые турниры KotC — с финалом), false — чистый King of the Court
  const kotcCfg = tt => ({ final: true, final_target: 32, carry: 1, ...((tt.s && tt.s.kotc) || {}) });
  // своё число очков для отдельного раунда (s.rt = { "5": 15 }), иначе общее для турнира / финала
  const rTarget = (tt, g) => { const o = tt.s && tt.s.rt && tt.s.rt[g.round]; return o ? +o : g.label === "sa" || g.label === "sb" ? 4 : g.label === "s58" || g.label === "sf" ? 6 : g.label === "kf" ? kotcCfg(tt).final_target : ((tt.scoring && tt.scoring.target) || null); };
  const sumMode = (tt, g) => g.label === "kf" || g.label === "sa" || g.label === "sb" || (!isSfG(g) && !!(tt.scoring && tt.scoring.mode === "total"));
  // замены по ходу турнира: s.subs = [{ o, n, why: "inj" | "dq" | "oth", from, prize }]
  const subsOf = tt => (tt && tt.s && Array.isArray(tt.s.subs)) ? tt.s.subs : [];
  const subExcl = tt => new Set(subsOf(tt).filter(x => x.why === "dq" || x.prize === false).map(x => x.o)); // без места и приза
  const subTag = (tt, id) => { const o = subsOf(tt).filter(x => x.o === id).pop(), n = subsOf(tt).find(x => x.n === id);
    return o ? ` <span class="sub-tag ${o.why}" title="${esc(t("sub_why_" + o.why))}">${o.why === "inj" ? "🚑" : o.why === "dq" ? "⛔" : "⇄"}</span>` : n ? ` <span class="sub-tag in" title="${esc(t("sub_in_tag"))}">⇄</span>` : ""; };
  const subMap = (tt, r) => { const m = {}; subsOf(tt).filter(x => (x.from || 0) <= r).forEach(x => { m[x.o] = x.n; }); return id => { let k = id, i = 0; while (m[k] && i++ < 9) k = m[k]; return k; }; };
  // всё о турнире KotC: очки первой стадии, текущие корты, короли, финал, итоговый порядок мест
  function kotcInfo(tt, games) {
    const R = tt.rounds || 10, cfg = kotcCfg(tt);
    const kg = games.filter(g => g.label !== "kf" && g.round <= R), fg = games.filter(g => g.label === "kf");
    const ids = tt.participantIds && tt.participantIds.length ? tt.participantIds : [...new Set(kg.flatMap(g => g.teamA.concat(g.teamB)))];
    const tb = playerTable(ids, kg.filter(scoredG)), K = {}; tb.forEach(r => K[r.id] = r);
    const lastR = kg.length ? Math.max(...kg.map(g => g.round)) : 0, last = kg.filter(g => g.round === lastR).sort((a, b) => posOf(a) - posOf(b));
    const lastDone = last.length > 0 && last.every(scoredG);
    // где каждый сейчас: если раунд доигран — уже с переходами (кто куда идёт), иначе — где играет
    const courts = lastDone && !(lastR >= R && !cfg.final) ? kotcRound(ids, last, last.length).map(m => m.flat()) : last.map(g => g.teamA.concat(g.teamB));
    const courtOfP = {}; courts.forEach((q, i) => q.forEach(id => courtOfP[id] = i + 1));
    const kings = !cfg.final ? null : fg.length ? [...new Set(fg.flatMap(g => g.teamA.concat(g.teamB)))] : (lastR >= R && lastDone ? courts[0] : null);
    // без финала: места по итогам последнего раунда — победители центрального корта 1–2, проигравшие 3–4, победители 2-го корта 5–6…
    const endRank = {}; if (!cfg.final && lastR >= R && lastDone) last.forEach((g, i) => { const aw = g.scoreA >= g.scoreB; (aw ? g.teamA : g.teamB).forEach(id => endRank[id] = i * 2 + 1); (aw ? g.teamB : g.teamA).forEach(id => endRank[id] = i * 2 + 2); });
    const F = {}; fg.filter(scoredG).forEach(g => { g.teamA.forEach(id => F[id] = (F[id] || 0) + g.scoreA); g.teamB.forEach(id => F[id] = (F[id] || 0) + g.scoreB); });
    const kp = id => (K[id] ? K[id].pts : 0), carry = v => Math.round(v * cfg.carry * 10) / 10;
    const fin = kings ? kings.map(id => ({ id, k: carry(kp(id)), f: F[id] || 0, tot: carry(kp(id)) + (F[id] || 0) })).sort((a, b) => b.tot - a.tot || kp(b.id) - kp(a.id)) : null;
    const kSet = new Set(fin && fg.length ? kings : []);
    // порядок мест: короли по сумме финала, дальше — по корту, потом по очкам и победам
    const pos = id => endRank[id] || (courtOfP[id] || 99) * 2;
    const rest = ids.filter(id => !kSet.has(id)).sort((a, b) => pos(a) - pos(b) || kp(b) - kp(a) || ((K[b] || {}).w || 0) - ((K[a] || {}).w || 0));
    const order = (fin && fg.length ? fin.map(x => ({ id: x.id, key: "k" + x.tot + "|" + kp(x.id) })) : [])
      .concat(rest.map(id => ({ id, key: "c" + pos(id) + "|" + kp(id) + "|" + ((K[id] || {}).w || 0) })));
    return { R, cfg, kg, fg, K, courts, courtOfP, lastR, lastDone, kings, fin, order };
  }
  function kotcHtml(tt, games, done, inner) {
    const I = kotcInfo(tt, games), c = I.cfg;
    // inner — внутри карточки «Таблиця»: без вложенных карточек
    const box = (title, body) => inner ? `<div style="margin:2px 0 18px;"><h3 class="sub-h" style="margin:0 0 4px;">${title}</h3>${body}</div>` : `<div class="card"><h3>${title}</h3>${body}</div>`;
    const finCard = I.fin && I.fg.length ? box(`👑 ${t("kotc_final")}`, `<p class="tiny" style="margin:4px 0 8px;">${t("kotc_final_hint", { n: c.final_target, p: Math.round(c.carry * 100) })}</p>
      <table class="tbl"><tr><th></th><th>${t("players")}</th><th>KotC</th><th>${t("kotc_f")}</th><th>${t("kotc_tot")}</th></tr>
      ${I.fin.map((r, i) => `<tr class="${meCls(r.id)}"><td><span class="pos-badge ${medalCls(i + 1)}">${i + 1}</span></td><td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${r.id}">${avatarHtml(r.id, 28)}<span class="plink">${esc(pname(r.id))}</span></span></td><td>${r.k}</td><td>${r.f}</td><td class="lb-elo">${r.tot}</td></tr>`).join("")}</table>`) : "";
    const courtsCard = !done && !I.fg.length && I.courts.length && !(I.lastDone && I.lastR >= I.R && !c.final) ? box(I.lastDone ? t("kotc_next_courts", { n: I.lastR + 1 > I.R ? t("kotc_final") : t("round_n", { n: I.lastR + 1 }) }) : t("kotc_courts_now"),
      I.courts.map((q, i) => `<div class="kotc-court ${i === 0 ? "king" : ""}"><b>${i === 0 ? "👑 " : ""}${esc(courtLbl({ court: i + 1, courtName: (tt.s.court_nums || [])[i] != null ? String(tt.s.court_nums[i]) : null }))}</b><span>${q.map(id => `<span class="${meCls(id)}">${esc(pname(id))}</span>`).join(" · ")}</span></div>`).join("")) : "";
    return { I, finCard, courtsCard };
  }
  // пары: как записались парами, остальных — «сильный + слабый»
  function buildTeams(tt, ids, shuffle) {
    const S = strengthFn(), used = new Set(), list = [];
    if (isPairs(tt)) teamNos(tt).forEach(n => { const m = teamMembers(tt.id, n).filter(r => r.approval !== "pending" && ids.includes(r.playerId)); if (m.length === 2) { list.push(m.map(r => r.playerId)); m.forEach(r => used.add(r.playerId)); } });
    const fromReg = list.length, rest = ids.filter(id => !used.has(id)), auto = balanceTeams(rest, S, shuffle);
    const inT = new Set(auto.flat()); return { list: list.concat(auto), fromReg, left: rest.filter(id => !inT.has(id)) };
  }
  function runDefaultRounds(r, n) {
    if (r.format === "americano") return defaultAmericanoRounds(n, r.courts);
    if (r.format === "mexicano") return 6;
    if (r.format === "sfinal") return 10;
    if (isKf(r.format)) return r.kRounds || 10;
    if (r.format === "swiss") return 5;
    if (r.format === "playoff") return Math.round(Math.log2(Math.max(2, r.teams.list.length)));
    if (r.format === "gpo") return 0;
    return (roundRobinSchedule(r.teams.list, r.courts) || []).length;
  }
  function initRun(tt) {
    const ids = runPlayers(tt.id), sc = tt.scoring || {};
    const cn = parseCourts((tt.s.court_nums || []).join(","));
    const kc = kotcCfg(tt), isKt = tt.format === "kotc";
    const r = { tid: tt.id, format: fmtKey(tt), courts: cn.length || tt.courts || 2, courtNums: cn, mode: sc.mode || "total", target: sc.target ?? ((isKt && kc.target) || 21), touched: false, kfTarget: kc.final_target, kfCarry: Math.round(kc.carry * 100), kRounds: isKt ? kc.rounds : null };
    const gc = (tt.s && tt.s.gpo) || {}; r.gSize = gc.size || 3; r.gUp = gc.up || 2; if (r.format === "gpo" && !sc.mode) { r.mode = "race"; r.target = 6; }
    r.teams = buildTeams(tt, ids, false); r.rounds = runDefaultRounds(r, ids.length); r.seed = sfSeedOf(tt, ids); return r;
  }
  function readRun() {
    const r = state._run, g = id => document.getElementById(id); if (!r) return r;
    if (g("runCourts")) r.courts = Math.max(1, Math.min(12, +g("runCourts").value || 1));
    if (g("runCourtNums")) { const before = r.courtNums.join(); r.courtNums = parseCourts(g("runCourtNums").value); if (r.courtNums.length && r.courtNums.join() !== before) r.courts = r.courtNums.length; }
    if (g("runRounds")) { const v = Math.max(1, Math.min(40, +g("runRounds").value || 1)); if (v !== r.rounds) r.touched = true; r.rounds = v; }
    if (g("runTarget")) r.target = g("runTarget").value === "" ? null : Math.max(1, Math.min(99, +g("runTarget").value));
    if (g("runKfTarget")) r.kfTarget = Math.max(1, Math.min(99, +g("runKfTarget").value || 32));
    if (g("runKfCarry")) r.kfCarry = Math.max(0, Math.min(100, g("runKfCarry").value === "" ? 100 : +g("runKfCarry").value));
    return r;
  }
  function runCheck(r, ids) {
    if (isTeamF(r.format)) {
      if (r.teams.list.length < 2) return t("run_need_pairs");
      if (r.format === "playoff" && !isBracket(r.teams.list.length)) return t("run_need_bracket", { n: r.teams.list.length });
      if (r.format === "gpo" && r.teams.list.length < 3) return t("gpo_need3");
    } else if (r.format === "sfinal" && ids.length !== 8) return t("sf_need8", { n: ids.length });
    else if (ids.length < 4) return t("run_need_n", { n: 4 });
    if (isKf(r.format) && ids.length !== Math.min(Math.floor(ids.length / 4), r.courts) * 4) return t("kotc_need", { n: Math.min(Math.floor(ids.length / 4), r.courts) * 4, c: Math.min(Math.floor(ids.length / 4), r.courts) });
    return null;
  }
  function runSummary(r, ids) {
    if (r.format === "playoff") { const n = r.teams.list.length; return isBracket(n) ? t("run_sum_playoff", { n, m: n }) : ""; }
    if (r.format === "gpo") { const pv = gpoPreview(r.teams.list.length, r.gSize, r.gUp); return t("gpo_sum", { g: pv.groups.length, gm: pv.gm, pm: pv.pm, a: pv.min, b: pv.max }); }
    if (r.format === "kotc_am") return t("run_sum_kotc", { n: r.rounds, c: Math.floor(ids.length / 4), f: r.kfTarget ?? 32 });
    if (r.format === "kotc") return t("run_sum_kotc0", { n: r.rounds, c: Math.floor(ids.length / 4) });
    if (r.format === "sfinal") return t("sf_sum");
    if (isTeamF(r.format)) { const full = (roundRobinSchedule(r.teams.list, r.courts) || []).length, sch = roundRobinSchedule(r.teams.list, r.courts, r.rounds) || [];
      return t("run_sum_rr2", { n: sch.length, full, k: full ? Math.round(sch.length / full * 10) / 10 : 0, m: sch.reduce((a, rd) => a + rd.length, 0) }); }
    const per = Math.min(Math.floor(ids.length / 4), r.courts), rest = ids.length - per * 4;
    return t("run_sum_ind", { n: r.rounds, c: per }) + (rest > 0 ? " · " + t("run_sum_rest", { n: rest }) : "");
  }
  function runCardHtml(tt) {
    const ids = runPlayers(tt.id), pend = pendingOf(tt.id).length;
    return `<div class="card run-card"><h3>${t("run_title")}</h3><p class="tiny" style="margin:6px 0 10px;">${t("run_hint")}</p>
      <div class="tiny" style="margin-bottom:10px;">${t("run_participants")}: <b>${ids.length}</b>${pend ? ` · <span class="pend-tag">${t("run_pending_excluded", { n: pend })}</span>` : ""}</div>
      <button class="btn primary block" data-act="run-open" data-id="${tt.id}">${t("run_setup")} ▸</button></div>`;
  }
  function runSetupHtml(tt) {
    const r = state._run, ids = runPlayers(tt.id), f = r.format, team = isTeamF(f), er = runCheck(r, ids), pend = pendingOf(tt.id).length;
    const fmts = fmtAllowed(["americano", "mexicano", "swiss", "kotc_am", "kotc", "team_americano", ...(f === "roundrobin" ? ["roundrobin"] : []), "playoff", "gpo", "sfinal"], f);
    const lv = id => letter(lvNow(id));
    const fullRR = null; // раундов можно сколько угодно: больше круга — следующий круг
    const inp = (id, label, val, extra) => `<label class="field"><span class="lbl">${label}</span><input type="number" inputmode="numeric" id="${id}" value="${val ?? ""}" ${extra || ""}></label>`;
    return `
      <div class="section-head"><button class="btn ghost sm back" data-act="run-cancel">‹ ${t("cancel")}</button><h2 style="font-size:16px;">${t("run_title")}</h2></div>
      <h2 class="t-title">${esc(tt.name)}</h2>
      <div class="card">
        <div class="field"><span class="lbl">${t("t_format")}</span><div class="wrap-tags">${fmts.map(x => `<span class="chip ${f === x ? "active" : ""}" data-act="run-format" data-val="${x}">${t(x)}</span>`).join("")}</div>
          <p class="tiny" style="margin:8px 0 0;">${t("fmt_" + (f === "roundrobin" ? "team_americano" : f))}</p>${fmtRulesBtn(f)}</div>
      </div>
      <div class="card"><h3>${t("run_participants")} <span class="tiny">· ${ids.length}</span></h3>
        ${pend ? `<p class="tiny" style="margin:6px 0 0;"><span class="pend-tag">${t("run_pending_excluded", { n: pend })}</span></p>` : ""}
        ${team ? `<div class="run-teams">${r.teams.list.map((tm, i) => `<div class="run-team"><span class="run-n">${i + 1}</span><span class="run-tn">${pnl(tm[0])} <span class="tiny">${lv(tm[0])}</span> + ${pnl(tm[1])} <span class="tiny">${lv(tm[1])}</span></span></div>`).join("")}</div>
            ${r.teams.left.length ? `<p class="tiny warn-t">${t("run_left_out", { names: r.teams.left.map(pname).map(esc).join(", ") })}</p>` : ""}
            <p class="tiny" style="margin:8px 0;">${r.teams.fromReg === r.teams.list.length ? t("run_teams_all_reg") : r.teams.fromReg ? t("run_teams_from_reg", { n: r.teams.fromReg }) : t("run_teams_auto")}</p>
            ${r.teams.list.length - r.teams.fromReg > 1 ? `<button class="btn sm" data-act="run-shuffle">↻ ${t("run_shuffle")}</button>` : ""}`
          : f === "sfinal" ? sfSeedHtml(r) : `<div class="chips-wrap" style="margin-top:8px;">${ids.map(id => `<span class="chip sm run-p">${pnl(id)} <b>${lv(id)}</b></span>`).join("")}</div>`}
      </div>
      ${f === "sfinal" ? `<div class="card"><label class="field"><span class="lbl">${t("t_court_nums")}</span><input type="text" autocomplete="off" id="runCourtNums" value="${esc(r.courtNums.slice(0, 1).join(", "))}" maxlength="40" placeholder="${t("t_court_nums_ph")}"></label>
        <p class="tiny" style="margin:-6px 0 12px;">${t("sf_court_hint")}</p><p class="run-sum">${er ? `<span class="warn-t">${er}</span>` : runSummary(r, ids)}</p>
        <button class="btn primary block" data-act="run-start" ${er ? "disabled" : ""}>${t("run_start")}</button></div>` : `<div class="card">
        <label class="field"><span class="lbl">${t("t_court_nums")}</span><input type="text" autocomplete="off" id="runCourtNums" value="${esc(r.courtNums.join(", "))}" maxlength="200" placeholder="${t("t_court_nums_ph")}"></label>
        <p class="tiny" style="margin:-6px 0 12px;">${r.courtNums.length ? t("run_courts_used", { list: r.courtNums.slice(0, r.courts).join(", ") }) : t("t_court_nums_hint")}${isKf(f) ? " " + t("kotc_courts_hint") : ""}</p>
        ${f === "gpo" ? gpoSetupHtml(r) : ""}
        <div class="grid2">${inp("runCourts", t("t_courts"), r.courts, 'min="1" max="12"')}${f === "playoff" || f === "gpo" ? `<div></div>` : inp("runRounds", t("run_rounds"), r.rounds, `min="1" max="${fullRR || 40}"`)}</div>
        <div class="field"><span class="lbl">${t("run_scoring")}</span><div class="wrap-tags">
          <span class="chip ${r.mode === "total" ? "active" : ""}" data-act="run-mode" data-val="total">${t("run_total")}</span>
          <span class="chip ${r.mode === "race" ? "active" : ""}" data-act="run-mode" data-val="race">${t("run_race")}</span></div></div>
        ${inp("runTarget", t("run_target"), r.target, 'min="1" max="99"')}
        <p class="tiny" style="margin:-6px 0 12px;">${r.mode === "total" ? t("run_total_hint", { n: r.target || 21, a: Math.ceil((r.target || 21) * 0.6), b: (r.target || 21) - Math.ceil((r.target || 21) * 0.6) }) : t("run_race_hint", { n: r.target || 6 })}</p>
        ${f === "kotc_am" ? `<div class="grid2">${inp("runKfTarget", t("kotc_final_target"), r.kfTarget ?? 32, 'min="1" max="99"')}${inp("runKfCarry", t("kotc_carry"), r.kfCarry ?? 100, 'min="0" max="100"')}</div><p class="tiny" style="margin:-6px 0 12px;">${t("kotc_setup_hint")}</p>` : ""}
        <p class="run-sum">${er ? `<span class="warn-t">${er}</span>` : runSummary(r, ids)}</p>
        <button class="btn primary block" data-act="run-start" ${er ? "disabled" : ""}>${t("run_start")}</button>
        ${STEP_F.includes(f) ? `<p class="tiny" style="margin:8px 0 0;text-align:center;">${t(isKf(f) ? "kotc_step_note" : "run_step_note")}</p>` : ""}
      </div>`}`;
  }
  // групи + плей-оф: розмір групи, хто йде у верхню сітку, як ляжуть групи (змійкою за силою пар)
  const gpoSorted = list => { const S = strengthFn(); return list.slice().sort((a, b) => S(b[0]) + S(b[1]) - S(a[0]) - S(a[1])); };
  function gpoSetupHtml(r) {
    const list = gpoSorted(r.teams.list), n = list.length, groups = n >= 3 ? gpoMakeGroups(n, r.gSize) : [], maxG = Math.max(0, ...groups.map(g => g.length));
    const ups = Array.from({ length: Math.max(1, maxG - 1) }, (_, i) => i + 1);
    return `<div class="field"><span class="lbl">${t("gpo_size")}</span><div class="wrap-tags">${[3, 4, 5].map(k => `<span class="chip ${r.gSize === k ? "active" : ""}" data-act="run-gsize" data-val="${k}">${k}</span>`).join("")}</div></div>
      <div class="field"><span class="lbl">${t("gpo_up")}</span><div class="wrap-tags">${ups.map(k => `<span class="chip ${r.gUp === k ? "active" : ""}" data-act="run-gup" data-val="${k}">${t("gpo_up_n", { n: k })}</span>`).join("")}<span class="chip ${r.gUp >= maxG ? "active" : ""}" data-act="run-gup" data-val="99">${t("gpo_up_all")}</span></div>
        <p class="tiny" style="margin:8px 0 0;">${r.gUp >= maxG ? t("gpo_up_all_note") : t("gpo_up_note", { n: r.gUp })}</p></div>
      ${groups.length ? `<div class="field"><span class="lbl">${t("gpo_groups_preview")}</span><div class="gpo-prev">${groups.map((g, gi) => `<div class="gpo-pg"><b>${"ABCDEFGHIJKLMNOP"[gi]}</b> ${g.map(i => `${pnl(list[i][0])} + ${pnl(list[i][1])}`).join(" · ")}</div>`).join("")}</div></div>` : ""}`;
  }
  // раунди з матчів: на кожен раунд не більше кортів, одна пара — один матч у раунді
  function gpoChunk(list, courts) {
    const q = list.slice(), out = [];
    while (q.length) { const rd = [], busy = new Set();
      for (let i = 0; i < q.length && rd.length < courts;) { const ks = q[i].teamA.concat(q[i].teamB); if (ks.some(x => busy.has(x))) { i++; continue; } ks.forEach(x => busy.add(x)); rd.push(q.splice(i, 1)[0]); }
      out.push(rd); }
    return out;
  }
  // посев финала: места 1–8 (по таблице сезона), группы; стрелками можно поправить порядок
  function sfSeedHtml(r) {
    const seed = r.seed || [], grp = i => [0, 3, 4, 7].includes(i) ? "A" : "B";
    return `<p class="tiny" style="margin:6px 0 8px;">${t("sf_seed_hint")}</p><div class="sf-seed">${seed.map((id, i) => `<div class="sf-seed-row"><span class="run-n">${i + 1}</span><span class="sf-g sf-g${grp(i)}">${grp(i)}</span><span class="run-tn">${pnl(id)}</span>
      <span class="sf-mv"><button class="btn sm ghost" data-act="sf-seed-mv" data-val="${i}:-1" ${i ? "" : "disabled"} aria-label="↑">↑</button><button class="btn sm ghost" data-act="sf-seed-mv" data-val="${i}:1" ${i < seed.length - 1 ? "" : "disabled"} aria-label="↓">↓</button></span></div>`).join("")}</div>
      <p class="tiny" style="margin:8px 0 0;">${t("sf_groups_line", { a: [0, 3, 4, 7].map(i => seed[i] ? pname(seed[i]) : "—").map(esc).join(", "), b: [1, 2, 5, 6].map(i => seed[i] ? pname(seed[i]) : "—").map(esc).join(", ") })}</p>`;
  }
  async function startRun() {
    const r = readRun(), tt = byId(state.tournaments, r.tid), ids = runPlayers(tt.id), e0 = runCheck(r, ids); if (e0) { toast(e0); return; }
    const S = strengthFn(), M = ([a, b]) => ({ teamA: a, teamB: b, label: null });
    let rounds;
    if (r.format === "americano") rounds = (americanoSchedule(ids, r.rounds, r.courts) || []).map(rd => rd.map(M));
    else if (r.format === "mexicano") rounds = [mexicanoRound(ids, [], r.courts, S).map(M)];
    else if (isKf(r.format)) rounds = [(kotcRound(ids, [], r.courts) || []).map(M)];
    else if (r.format === "swiss") rounds = [swissRound(ids, [], r.courts, S, 2).map(M)];
    else if (r.format === "sfinal") rounds = sfinalGroupGames(r.seed).map(m => [m]);
    else if (r.format === "gpo") { r.teams = { ...r.teams, list: gpoSorted(r.teams.list) }; r.gGroups = gpoMakeGroups(r.teams.list.length, r.gSize);
      rounds = gpoChunk(gpoGroupRounds(r.gGroups).flat().map(m => ({ teamA: r.teams.list[m.a], teamB: r.teams.list[m.b], label: m.label })), Math.max(1, r.courts)); }
    else if (r.format === "playoff") rounds = [playoffFirst(r.teams.list.slice().sort((a, b) => S(b[0]) + S(b[1]) - S(a[0]) - S(a[1])))];
    else rounds = (roundRobinSchedule(r.teams.list, r.courts, r.rounds) || []).map(rd => rd.map(M));
    if (!rounds.length || !rounds[0] || !rounds[0].length) { toast(t("run_need_n", { n: 4 })); return; }
    if (MIX_F.includes(r.format)) rounds = courtMix(rounds);
    const games = []; rounds.forEach((rd, i) => rd.forEach((m, c) => games.push({ id: gameId(tt.id, i + 1, c + 1), tournamentId: tt.id, round: i + 1, ...courtOf(r.courtNums, c + 1), teamA: m.teamA, teamB: m.teamB, scoreA: null, scoreB: null, label: m.label })));
    const team = isTeamF(r.format), kAm = r.format === "kotc_am", fmt = isKf(r.format) ? "kotc" : r.format;
    try {
      await db.deleteGames(tGamesOf(tt.id).map(g => g.id));
      await db.saveTournament(tRow(tt, { format: fmt, courts: r.courts, status: "live", participantIds: team ? r.teams.list.flat() : ids, teams: team ? r.teams.list.map((p, i) => ({ id: "tm" + (i + 1), players: p })) : [],
        ...(fmt === "sfinal" ? { courts: 1, participantIds: r.seed } : {}),
        scoring: fmt === "sfinal" ? { mode: "total", target: 4 } : { mode: r.mode, target: r.target }, rounds: r.format === "playoff" || r.format === "gpo" ? null : fmt === "sfinal" ? 10 : (STEP_F.includes(fmt) ? r.rounds : rounds.length), s: { ...tt.s, reg_open: false, reg_was: !!tt.s.reg_open, court_nums: fmt === "sfinal" ? r.courtNums.slice(0, 1) : r.courtNums, ...(fmt === "sfinal" ? { sfinal: { seed: r.seed }, season_league: "none" } : {}), ...(fmt === "gpo" ? { gpo: { size: r.gSize, up: r.gUp, groups: r.gGroups } } : {}), ...(isKf(r.format) ? { kotc: { ...((tt.s || {}).kotc || {}), final: kAm, rounds: r.rounds, target: r.target, final_target: r.kfTarget ?? 32, carry: (r.kfCarry ?? 100) / 100 } } : {}) } }));
      await db.saveGames(games); await db.addLog("Старт турніру: " + tt.name).catch(() => {});
      state._run = null; state.view.run = null; state.view.liveTab = "m"; state.view.liveRound = null; window.scrollTo(0, 0); await reload(); toast(t("run_started"));
    } catch (e) { err(e); }
  }
  // таблица: личная / по парам / места плей-офф
  // ---------- история таблицы: «как выглядела таблица после раунда N» + стрелки движения мест ----------
  const scoredRounds = games => [...new Set(games.filter(scoredG).map(g => g.round))].sort((a, b) => a - b);
  function histInfo(tt, games) {
    const rs = scoredRounds(games), last = rs.length ? rs[rs.length - 1] : 0, v = (state.view.stR || {})[tt.id];
    const sel = rs.includes(v) && v !== last ? v : null, upTo = sel || last, i = rs.indexOf(upTo);
    return { rs, last, sel, upTo, prev: i > 0 ? rs[i - 1] : null, show: rs.length >= 2 };
  }
  const upToG = (games, r) => (r == null ? null : games.filter(g => g.round <= r));
  const histLbl = (tt, r) => (tt.format === "kotc" && r > (tt.rounds || 10) ? "Ф" + (r - (tt.rounds || 10)) : String(r));
  function histBar(tt, H, live) {
    if (!H.show) return "";
    const tid = tt.id, rs = H.rs, i = rs.indexOf(H.upTo), val = r => (r === H.last ? "" : r);
    const chip = (r, txt, cls) => `<button class="hist-chip ${cls || ""} ${r === H.upTo ? "active" : ""}" data-act="st-r" data-id="${tid}" data-val="${val(r)}">${txt}</button>`;
    return `<div class="hist" role="group" aria-label="${tR(tt, "hist_lbl")}"><span class="hist-lbl">${tR(tt, "hist_lbl")}</span>
      <div class="hist-row"><button class="hist-arr" data-act="st-r" data-id="${tid}" data-val="${i > 0 ? val(rs[i - 1]) : ""}" ${i > 0 ? "" : "disabled"} aria-label="‹">‹</button>
      <div class="hist-chips">${rs.slice(0, -1).map(r => chip(r, histLbl(tt, r))).join("")}${chip(H.last, t(live ? "hist_now" : "hist_final"), "fin")}</div>
      <button class="hist-arr" data-act="st-r" data-id="${tid}" data-val="${i < rs.length - 1 ? val(rs[i + 1]) : ""}" ${i < rs.length - 1 ? "" : "disabled"} aria-label="›">›</button></div>
      ${H.sel ? `<p class="hist-note">${tR(tt, "hist_note", { r: histLbl(tt, H.sel), n: histLbl(tt, H.last) })}</p>` : ""}</div>`;
  }
  function mvMap(cur, prev) { if (!prev) return null; const pi = {}; prev.forEach((k, i) => (pi[k] = i)); const m = {}; cur.forEach((k, i) => { if (k in pi) m[k] = pi[k] - i; }); return m; }
  const mvHtml = () => ""; // стрелки движения мест убраны по просьбе
  function histScroll(root) { (root || document).querySelectorAll(".hist-chips").forEach(c => { const a = c.querySelector(".active"); if (a) c.scrollLeft = Math.max(0, a.offsetLeft - c.clientWidth / 2 + a.offsetWidth / 2); }); }

  // таблиці груп, сітки плей-оф (як у Pado: вибір сітки, стадії) і підсумкові місця
  function gpoHtml(tt, games) {
    const st = gpoOf(tt, games), teams = teamsOf(tt), cfg = gpoCfg(tt), maxG = Math.max(0, ...(cfg.groups || []).map(g => g.length));
    const P = gpoPlaces(cfg, teams, games), tab = state.view.gpoTab || (P.done ? "f" : st.groupsDone ? "p" : "g");
    const sgn = d => (d >= 0 ? "+" : "") + d;
    const seg = `<div class="seg gpo-tabs">${[["g", t("gpo_tab_groups")], ["p", t("gpo_tab_po")], ["f", t("gpo_tab_places")]].map(([k, l]) => `<button class="${tab === k ? "active" : ""}" data-act="gpo-tab" data-val="${k}">${l}</button>`).join("")}</div>`;
    const mLine = g => { const sc = scoredG(g), wa = sc && g.scoreA > g.scoreB, wb = sc && g.scoreB > g.scoreA;
      return `<div class="gpo-m"><span class="gpo-pn ${wa ? "gpo-w" : ""}">${pairName(g.teamA)}</span><b class="gpo-sc">${sc ? g.scoreA + ":" + g.scoreB : "–:–"}</b><span class="gpo-pn r ${wb ? "gpo-w" : ""}">${pairName(g.teamB)}</span></div>`; };
    if (tab === "g") return seg + st.tables.map(tb => `<h4 class="gpo-h">${t("gpo_group", { g: tb.name })}</h4>
      <table class="tbl gpo-t"><tr><th></th><th>${t("team_col")}</th><th>W-L</th><th>${t("diff")}</th><th>${t("pts")}</th></tr>
      ${tb.rows.map(r => `<tr class="${r.pos <= cfg.up && cfg.up < maxG ? "gpo-upr" : ""}"><td><span class="pos-badge">${r.pos}</span></td><td class="lb-name team-cell">${pairName(r.players)}</td><td>${r.w}-${r.l}${r.d ? "-" + r.d : ""}</td><td>${r.p ? sgn(r.diff) : "–"}</td><td class="lb-elo">${r.pts}</td></tr>`).join("")}</table>
      <div class="gpo-ms">${games.filter(g => g.label === "g" + tb.name).sort((a, b) => a.round - b.round).map(mLine).join("")}</div>`).join("")
      + `<p class="tiny tb-note">${cfg.up < maxG ? t("gpo_up_note", { n: cfg.up }) + " " : ""}${t("gpo_tb_note")}</p>`;
    if (tab === "f") return seg + `<table class="tbl" style="margin-top:6px;"><tr><th></th><th>${t("team_col")}</th></tr>${P.order.map(i => { const pl0 = P.places[i]; return `<tr><td><span class="pos-badge ${pl0 ? medalCls(pl0) : ""}">${pl0 || "–"}</span></td><td class="lb-name team-cell">${pairName(teams[i])}</td></tr>`; }).join("")}</table>${P.done ? "" : `<p class="tiny tb-note">${t("gpo_places_note")}</p>`}`;
    if (!st.groupsDone) return seg + `<p class="tiny" style="margin:12px 0;">${t("gpo_po_wait")}</p>`;
    const real = nd => nd.matches.some(m => m.a !== null && m.b !== null);
    const brs = []; st.tiers.forEach(tr => [...new Set(st.nodes.filter(nd => nd.tier === tr.tier && nd.size > 1 && real(nd)).map(nd => nd.start))].sort((a, b) => a - b).forEach(s0 => brs.push({ key: tr.tier + ":" + s0, tier: tr.tier, start: s0 })));
    const cur = brs.find(b => b.key === state.view.gpoBr) || brs[0]; if (!cur) return seg;
    const side = (x, win) => x === null ? `<span class="gpo-bye">${t("gpo_bye")}</span>` : x === undefined ? `<span class="gpo-tbd">${t("gpo_tbd")}</span>` : `<span class="gpo-pn ${win ? "gpo-w" : ""}">${pairName(teams[x])}</span>`;
    const box = m => { const g = m.game, sc = g && scoredG(g), fl = g && !g.teamA.some(x => (teams[m.a] || []).includes(x)), sa = sc ? (fl ? g.scoreB : g.scoreA) : null, sb = sc ? (fl ? g.scoreA : g.scoreB) : null;
      if (m.a === null || m.b === null) return `<div class="gpo-bx bye">${side(m.a === null ? m.b : m.a, false)}<span class="gpo-bye">· ${t("gpo_bye")}</span></div>`;
      return `<div class="gpo-bx"><div class="gpo-bl">${side(m.a, sc && sa > sb)}<b>${sc ? sa : ""}</b></div><div class="gpo-bl">${side(m.b, sc && sb > sa)}<b>${sc ? sb : ""}</b></div></div>`; };
    const nodes = st.nodes.filter(nd => nd.tier === cur.tier && nd.start === cur.start && nd.size > 1 && real(nd)).sort((a, b) => b.size - a.size);
    return seg + `<div class="chips-scroll gpo-brs">${brs.map(b => `<span class="chip sm ${b === cur ? "active" : ""}" data-act="gpo-br" data-val="${b.key}">${esc(gpoRange(st, b.tier, b.start))}</span>`).join("")}</div>`
      + nodes.map(nd => `<h4 class="gpo-h">${nd.size === 2 ? (nd.start === 1 ? t("po_final") : t("gpo_place", { n: nd.start })) : "1/" + nd.size / 2}</h4><div class="gpo-stage">${nd.matches.filter(m => !(m.a === null && m.b === null)).map(box).join("")}</div>`).join("");
  }
  function standingsHtml(tt, games, prevGames) {
    const sg = games.filter(scoredG), E = computeElo(), tid = tt.id, maxR = Math.max(0, ...sg.map(g => g.round));
    const psg = prevGames ? prevGames.filter(scoredG) : null;
    const EX = subExcl(tt), exSort = (arr, key) => arr.filter(x => !EX.has(key(x))).concat(arr.filter(x => EX.has(key(x)))); // без места — в конец таблицы
    if (tt.format === "kotc") {
      const { I, finCard, courtsCard } = kotcHtml(tt, games, false, true), eloK = id => (E.seq[id] || []).filter(x => x.g.tournamentId === tid && x.g.round <= maxR).reduce((a, x) => a + x.d, 0);
      const ordK = exSort(I.order, o => o.id), M = psg ? mvMap(ordK.map(o => o.id), exSort(kotcInfo(tt, prevGames).order, o => o.id).map(o => o.id)) : null;
      return finCard + courtsCard + `<table class="tbl" style="margin-top:6px;"><tr><th></th><th>${t("players")}</th><th>${t("court")}</th><th>KotC</th><th>W-L</th><th>Elo</th></tr>
        ${ordK.map((o, i, arr) => { const r = I.K[o.id] || { pts: 0, w: 0, l: 0, g: 0 }, d = eloK(o.id), c = I.courtOfP[o.id], x = EX.has(o.id), pos = x ? 0 : arr.filter((q, k) => k <= i && !EX.has(q.id)).length; return `<tr class="${meCls(o.id)} ${x ? "sub-out" : ""}"><td><span class="pos-badge ${x ? "" : medalCls(pos)}">${x ? "—" : pos}</span>${mvHtml(M, o.id)}</td>
          <td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${o.id}">${avatarHtml(o.id, 28)}<span class="plink">${esc(pname(o.id))}</span>${lblHtml(o.id)}${subTag(tt, o.id)}</span></td>
          <td>${c ? (c === 1 ? "👑" : c) : "—"}</td><td class="lb-elo">${r.pts}</td><td>${r.w}-${r.l}</td><td class="tiny ${d >= 0 ? "up" : "down"}" style="font-size:13px;">${r.g ? (d >= 0 ? "+" : "") + Math.round(d) : "—"}</td></tr>`; }).join("")}</table>`;
    }
    if (tt.format === "sfinal") return sfTablesHtml(tt, games);
    if (tt.format === "gpo") return gpoHtml(tt, games);
    const teams = teamsFor(tt, sg), diff = r => `${r.pts - r.pa >= 0 ? "+" : ""}${r.pts - r.pa}`;
    if (isTeamF(tt.format) && teams.length) {
      const tblT = gs => (tt.format === "playoff" ? playoffPlaces(teams, gs) : teamTable(teams, gs)), tk = r => r.players.slice().sort().join("|");
      const rows = tblT(sg), M = psg ? mvMap(rows.map(tk), tblT(psg).map(tk)) : null, bhT = tt.format !== "playoff" && rows.some(r => r.showBh);
      return `<table class="tbl" style="margin-top:6px;"><tr><th></th><th>${t("team_col")}</th>${tt.format === "playoff" ? "" : `<th>${t("pts")}</th>`}<th>W-L</th><th>${t("diff")}</th>${bhT ? `<th title="${esc(t("bh_title"))}">Bh</th>` : ""}</tr>
        ${rows.map((r, i) => `<tr><td><span class="pos-badge ${medalCls(tt.format === "playoff" ? r.place : i + 1)}">${tt.format === "playoff" ? (r.place || "–") : i + 1}</span>${tt.format === "playoff" ? "" : mvHtml(M, tk(r))}</td><td class="lb-name team-cell">${pairName(r.players)}</td>${tt.format === "playoff" ? "" : `<td class="lb-elo">${r.pts}</td>`}<td>${r.w}-${r.l}${r.d ? "-" + r.d : ""}</td><td>${diff(r)}</td>${bhT ? `<td class="tiny" style="font-size:13px;">${r.showBh ? r.bh : ""}</td>` : ""}</tr>`).join("")}</table>${bhT ? `<p class="tiny tb-note">${t("tb_note")}</p>` : ""}`;
    }
    const ids = tt.participantIds && tt.participantIds.length ? tt.participantIds : [...new Set(games.flatMap(g => g.teamA.concat(g.teamB)))];
    const eloD = id => (E.seq[id] || []).filter(x => x.g.tournamentId === tid && x.g.round <= maxR).reduce((a, x) => a + x.d, 0);
    const ordP = exSort(playerTable(ids, sg), r => r.id), M = psg ? mvMap(ordP.map(r => r.id), exSort(playerTable(ids, psg), r => r.id).map(r => r.id)) : null;
    const bhP = ordP.some(r => r.showBh && r.g); // Бухгольц виден только при равенстве очков и побед
    return `<table class="tbl" style="margin-top:6px;"><tr><th></th><th>${t("players")}</th><th>${t("pts")}</th><th>W-L</th><th>${t("diff")}</th>${bhP ? `<th title="${esc(t("bh_title"))}">Bh</th>` : ""}<th>Elo</th></tr>
      ${ordP.map((r, i, arr) => { const d = eloD(r.id), x = EX.has(r.id), pos = x ? 0 : arr.filter((q, k) => k <= i && !EX.has(q.id)).length; return `<tr class="${meCls(r.id)} ${x ? "sub-out" : ""}"><td><span class="pos-badge ${r.pts && !x ? medalCls(pos) : ""}">${x ? "—" : pos}</span>${mvHtml(M, r.id)}</td>
        <td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${r.id}">${avatarHtml(r.id, 28)}<span class="plink">${esc(pname(r.id))}</span>${lblHtml(r.id)}${subTag(tt, r.id)}</span></td>
        <td class="lb-elo">${r.pts}</td><td>${r.w}-${r.l}${r.d ? "-" + r.d : ""}</td><td>${diff(r)}</td>${bhP ? `<td class="tiny" style="font-size:13px;">${r.showBh && r.g ? r.bh : ""}</td>` : ""}
        <td class="tiny ${d >= 0 ? "up" : "down"}" style="font-size:13px;">${r.g ? (d >= 0 ? "+" : "") + Math.round(d) : "—"}</td></tr>`; }).join("")}</table>${bhP ? `<p class="tiny tb-note">${t("tb_note")}</p>` : ""}`;
  }
  // широкий экран с мышкой (Mac/ПК): матчи сеткой + таблица сбоку, ввод с клавиатуры
  const DESK_MQ = window.matchMedia ? matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)") : null;
  const isDesk = () => !!(DESK_MQ && DESK_MQ.matches);
  function liveHtml(tt, fix) {
    const tid = tt.id, games = tGamesOf(tid), edit = canEditT(tt), me = myPlayer(), sc = tt.scoring || {};
    const maxR = games.length ? Math.max(...games.map(g => g.round)) : 0;
    const byR = r => games.filter(g => g.round === r).sort((a, b) => (a.court || 0) - (b.court || 0));
    const done = r => byR(r).length > 0 && byR(r).every(scoredG);
    let firstOpen = maxR; for (let r = 1; r <= maxR; r++) if (!done(r)) { firstOpen = r; break; }
    const cur = state.view.liveRound && state.view.liveRound <= maxR ? state.view.liveRound : firstOpen;
    const desk = isDesk();
    let tab = state.view.liveTab || "m"; if (desk && tab === "t") tab = "m"; // на компьютере таблица всегда рядом
    const isK = tt.format === "kotc", isKF = isK && kotcCfg(tt).final, kR = tt.rounds || 10, hasKF = isK && games.some(g => g.label === "kf");
    const rLbl = r => isK && r > kR ? "Ф" + (r - kR) : String(r);
    const gst = tt.format === "gpo" ? gpoOf(tt, games) : null;
    const planned = tt.format === "gpo" ? maxR : tt.format === "sfinal" ? 10 : isK ? kR + (isKF ? 3 : 0) : STEP_F.includes(tt.format) ? Math.max(tt.rounds || 0, maxR) : tt.format === "playoff" ? Math.max(maxR, Math.round(Math.log2(Math.max(2, teamsOf(tt).length)))) : maxR;
    const nScored = games.filter(scoredG).length;
    const scLbl = tt.format === "sfinal" ? t("sf_sc") : sc.target ? t(sc.mode === "race" ? "sc_race" : "sc_total", { n: sc.target }) : "";
    const lbl = g => g.label === "kf" ? `<b class="po-lbl">👑 ${t("kotc_final")}</b> · ` : g.label === "sf" ? `<b class="po-lbl">👑 ${t("po_sf")}</b> · ` : g.label ? `<b class="po-lbl">${poLbl(tt, g.label, gst)}</b> · ` : isK && posOf(g) === 1 ? "👑 " : "";
    const match = g => { const wa = scoredG(g) && g.scoreA > g.scoreB, wb = scoredG(g) && g.scoreB > g.scoreA, mine = me && g.teamA.concat(g.teamB).includes(me.id);
      const inp = s => `<input class="sc-in" type="number" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" min="0" max="99" data-gid="${g.id}" data-side="${s}" value="${(s === "A" ? g.scoreA : g.scoreB) ?? ""}" aria-label="${t("score")}">`;
      const box = v => `<span class="sbox">${v ?? "–"}</span>`;
      return `<div class="match live-m ${mine ? "mine" : ""} ${scoredG(g) ? "is-done" : ""}" data-gid="${g.id}">
        <div class="court-lbl"><span>${lbl(g)}${esc(courtLbl(g))}${mine ? ` · <b class="your-m">${t("your_match")}</b>` : ""}</span>${edit ? `<span class="m-tools">${tt.format === "gpo" ? "" : `<button type="button" class="m-edit" tabindex="-1" data-act="game-edit" data-gid="${g.id}" title="${esc(t("ge_title"))}" aria-label="${esc(t("ge_title"))}">✎</button>`}<button type="button" class="sc-ok ${scoredG(g) ? "saved" : ""}" tabindex="-1" aria-label="${t("save")}">✓</button></span>` : ""}</div>
        <div class="mrow"><div class="pair ${wa ? "winner" : ""}">${pl(g.teamA[0])}<small>${pl(g.teamA[1])}</small></div>
          <div class="score">${edit ? inp("A") : box(g.scoreA)}<span class="colon">:</span>${edit ? inp("B") : box(g.scoreB)}</div>
          <div class="pair right ${wb ? "winner" : ""}">${pl(g.teamB[0])}<small>${pl(g.teamB[1])}</small></div></div></div>`; };
    const inRound = new Set(byR(cur).flatMap(g => g.teamA.concat(g.teamB)));
    const resting = isK ? [] : (isTeamF(tt.format) ? teamsOf(tt).filter(tm => !inRound.has(tm[0])).map(tm => pnl(tm[0]) + " + " + pnl(tm[1])) : (tt.participantIds || []).filter(id => !inRound.has(id)).map(pnl));
    const chips = Array.from({ length: Math.max(planned, maxR) }, (_, i) => i + 1).map(r => r <= maxR
      ? `<span class="chip sm rnd-chip ${r === cur ? "active" : ""} ${done(r) ? "done" : ""}" data-act="live-round" data-val="${r}">${rLbl(r)}${done(r) ? " ✓" : ""}</span>`
      : `<span class="chip sm rnd-chip future">${rLbl(r)}</span>`).join("");
    let controls = "";
    if (edit && !fix) {
      const curDone = done(cur), nextLbl = r => { const g0 = byR(r)[0]; return g0 && g0.label === "kf" ? t("kotc_final_m", { n: r - kR }) : g0 && g0.label && tt.format !== "gpo" ? t("po_" + g0.label) : t("round_n", { n: r }); };
      if (curDone && cur < maxR) controls = `<button class="btn primary block" data-act="live-round" data-val="${cur + 1}">${t("go_next", { what: nextLbl(cur + 1) })} ▸</button>`;
      else if (isK && (hasKF || (!isKF && maxR >= kR)) && cur === maxR) controls = curDone ? `<div class="all-done">🏁 ${t("all_rounds_done")}</div>` : `<p class="tiny" style="text-align:center;margin:4px 0;">${t("fill_round_first", { n: rLbl(cur) })}</p>`;
      else if (STEP_F.includes(tt.format) && cur === maxR) controls = curDone
        ? `<button class="btn primary block" data-act="live-next" data-id="${tid}">${isK && maxR >= kR ? "👑 " + t("kotc_make_final") : maxR < planned ? t("next_round", { n: maxR + 1 }) : t("extra_round")}</button>`
        : `<p class="tiny" style="text-align:center;margin:4px 0;">${t("fill_round_first", { n: maxR })}${maxR < planned ? " · " + t("then_next", { n: maxR + 1 }) : ""}</p>`;
      else if (!curDone) controls = `<p class="tiny" style="text-align:center;margin:4px 0;">${tt.format === "playoff" ? t("po_auto") : tt.format === "gpo" ? t("gpo_auto") : tR(tt, "fill_round_first", { n: cur })}${tt.format === "sfinal" && cur <= 6 && maxR === 6 ? " · " + t("sf_auto") : ""}</p>`;
      else if (cur === maxR) controls = `<div class="all-done">🏁 ${tR(tt, "all_rounds_done")}</div>`;
    }
    // админ: добавить раунд в конец (американо и пары — в любой момент, даже после финиша) и удалить любой раунд вместе со счётом
    // Админ раунда: + раунд (в т.ч. вернуть удалённый), пересобрать пары по прошлому раунду, очистить счета, очки раунда, замена, удалить
    const stepF = STEP_F.includes(tt.format), g0 = byR(cur)[0], curT = g0 ? rTarget(tt, g0) : null, curScored = byR(cur).some(scoredG);
    const canAdd = edit && cur === maxR && tt.format !== "playoff" && tt.format !== "sfinal" && tt.format !== "gpo" && !(isK && hasKF) && (!stepF || (done(cur) && (fix || !controls)));
    const canRebuild = edit && stepF && cur > 1 && done(cur - 1) && (!isK || !hasKF || (g0 && g0.label === "kf") || cur <= kR);
    const roundAdmin = edit && maxR ? `<div class="rnd-admin">
        ${canAdd ? `<button class="btn sm" data-act="round-add" data-id="${tid}">+ ${isK && maxR >= kR ? "👑 " + t("kotc_make_final") : t("round_add")}</button>` : ""}
        ${canRebuild ? `<button class="btn sm ghost" data-act="round-rebuild" data-id="${tid}" data-val="${cur}">↻ ${t("round_rebuild")}</button>` : ""}
        ${curScored ? `<button class="btn sm ghost" data-act="round-clear" data-id="${tid}" data-val="${cur}">🧹 ${t("round_clear")}</button>` : ""}
        ${curT ? `<button class="btn sm ghost" data-act="round-pts" data-id="${tid}" data-val="${cur}">🎯 ${t("round_pts", { n: curT })}</button>` : ""}
        ${!fix && games.some(g => !scoredG(g)) ? `<button class="btn sm ghost" data-act="sub-open" data-id="${tid}">⇄ ${t("sub_btn")}</button>` : ""}
        ${tt.format === "sfinal" || tt.format === "gpo" ? "" : `<button class="btn sm ghost danger" data-act="round-del" data-id="${tid}" data-val="${cur}">🗑 ${t("round_del", { n: rLbl(cur) })}</button>`}</div>` : "";
    const allDone = games.length && games.every(scoredG);
    const tableCard = () => { const H = histInfo(tt, games), fin = tt.status === "played";
      return `<div class="card live-tbl"><h3>${t("standings")}${desk ? ` <span class="tiny">${t("scored_n", { a: nScored, b: games.length })}</span>` : ""}</h3>${nScored ? "" : `<p class="tiny">${t("no_scores_yet")}</p>`}${histBar(tt, H, !fin)}${standingsHtml(tt, H.show ? upToG(games, H.upTo) : games, H.show ? upToG(games, H.prev) : null)}</div>`; };
    const finishCard = edit ? (fix
      ? `<div class="card"><button class="btn primary block" data-act="fix-done">${t("fix_done")}</button></div>`
      : `<div class="card live-end"><div class="row"><span class="tiny">${t("scored_n", { a: nScored, b: games.length })}</span>${nScored ? "" : `<button class="btn ghost sm danger" data-act="live-cancel" data-id="${tid}">${t("cancel_start")}</button>`}</div>
          <button class="btn ${allDone && (!STEP_F.includes(tt.format) || maxR >= planned) ? "primary" : ""} block" style="margin-top:10px;" data-act="live-finish" data-id="${tid}">🏁 ${t("finish_t")}</button></div>`) : "";
    return `
      <div class="section-head"><button class="btn ghost sm back" data-act="t-back">‹ ${backLbl()}</button>${edit && !fix ? `<button class="btn sm" data-act="edit-t" data-id="${tid}">${t("edit")}</button>` : ""}</div>
      <div class="live-head"><h2 class="t-title">${esc(tt.name)}</h2>${fix ? `<span class="t-status planned">✎ ${t("fix_scores_short")}</span>` : `<span class="t-status live"><i></i>${t("live")}</span>`}</div>${rtUp === false ? `<p class="tiny rt-off">⟳ ${t("rt_off")}</p>` : ""}
      <p class="tiny" style="margin:-4px 0 12px;">${esc(fmtName(tt))}${scLbl ? " · " + scLbl : ""}${isKF ? " · " + t("kotc_final") + " " + t("sc_total", { n: kotcCfg(tt).final_target }) : ""}${tt.s.place ? " · " + esc(tt.s.place) : ""}${tt.s.time ? " · " + timeRange(tt.s) : ""}</p>
      <div class="seg live-tabs"><button class="${tab === "m" ? "active" : ""}" data-act="live-tab" data-val="m">${t("live_matches")}${desk ? " + " + t("live_table").toLowerCase() : ""}</button>${desk ? "" : `<button class="${tab === "t" ? "active" : ""}" data-act="live-tab" data-val="t">${t("live_table")}</button>`}<button class="${tab === "z" ? "active" : ""}" data-act="live-tab" data-val="z">🎲 ${t("tt_tab_raffle")}</button></div>
      ${tab === "z" ? raffleTabHtml(tt) : tab === "t" ? tableCard() : `${desk ? `<div class="live-grid"><div class="live-main">` : ""}
        <div class="chips-scroll rnd-chips">${chips}</div>
        <h3 class="sub-h" style="margin-top:6px;">${isK && cur > kR ? "👑 " + t("kotc_final_m", { n: cur - kR }) : t(tt.format === "sfinal" ? "sf_match_n" : "round_n", { n: cur }) + (planned > 1 && tt.format !== "gpo" ? ` <span class="tiny">/ ${isK ? kR : planned}</span>` : "")}${tt.s.rt && tt.s.rt[cur] ? ` <span class="rt-ovr">🎯 ${t(byR(cur)[0] && sumMode(tt, byR(cur)[0]) ? "sc_total" : "sc_race", { n: tt.s.rt[cur] })}</span>` : ""}</h3>
        ${edit && !fix && cur === firstOpen && nScored === 0 && !desk ? `<p class="tiny" style="margin:0 0 10px;">${t("live_hint_admin")}</p>` : ""}
        ${edit && desk ? `<p class="tiny kb-hint"><kbd>Tab</kbd> ${t("kb_tab")} · <kbd>Enter</kbd> ${t("kb_enter")} · <kbd>←</kbd><kbd>→</kbd> ${tR(tt, "kb_rounds")}</p>` : ""}
        <div class="live-ms">${byR(cur).map(match).join("")}</div>
        ${resting.length ? `<p class="tiny rest-line">💤 ${t("rest")}: ${resting.join(", ")}</p>` : ""}
        ${controls ? `<div style="margin:12px 0;">${controls}</div>` : ""}
        ${roundAdmin}${desk ? `</div><aside class="live-side">${tableCard()}</aside></div>` : ""}`}
      ${finishCard}`;
  }
  // сохранение счёта матча (читаем оба поля карточки)
  async function saveScoreFrom(box, explicit) {
    const g = byId(state.games, box.dataset.gid); if (!g) return;
    const [ia, ib] = ["A", "B"].map(s => box.querySelector(`input.sc-in[data-side="${s}"]`));
    const num = x => x.value === "" ? null : Math.max(0, Math.min(99, Math.round(+x.value)));
    const a = num(ia), b = num(ib);
    if ((a == null) !== (b == null)) { if (explicit) { toast(t("score_both")); (a == null ? ia : ib).focus(); } return false; } // ждём второе число
    if (a === g.scoreA && b === g.scoreB) { markOk(box, a != null); return true; }
    const tt = byId(state.tournaments, g.tournamentId);
    if ((tt.format === "playoff" || (tt.format === "kotc" && g.label !== "kf") || g.label === "s58" || g.label === "sf" || (tt.format === "gpo" && gpoParseLabel(g.label))) && a != null && a === b) { markOk(box, false, true); if (explicit) toast(t("need_winner")); return false; } // ничья: молча ждём правки второго поля, на ✓ — подсказка
    // отказались менять — возвращаем в поля сохранённый счёт
    const undo = () => { ia.value = g.scoreA ?? ""; ib.value = g.scoreB ?? ""; markOk(box, scoredG(g), false); return false; };
    if (tt.format === "gpo" && a != null && box.dataset.gpoOk !== a + ":" + b) { const n = gpoConflicts(tt, g, a, b); // зміна зачіпає вже зіграні матчі плей-оф
      if (n) { if (!explicit || box.dataset.asking) { markOk(box, false, true); return false; }
        box.dataset.asking = "1"; const yes = await ask(t("gpo_conflict_q", { n })); delete box.dataset.asking;
        if (!yes) return undo(); box.dataset.gpoOk = a + ":" + b; } }
    // финал сезона: правка счёта группы меняет тех, кто уже сыграл во второй стадии — спрашиваем ДО сохранения
    if (tt.format === "sfinal" && a != null && b != null && box.dataset.sfOk !== a + ":" + b && sfConflict(tt, g, a, b)) {
      if (!explicit || box.dataset.asking) { markOk(box, false, true); return false; }
      box.dataset.asking = "1"; const yes = await ask(t("sf_restage_q")); delete box.dataset.asking;
      if (!yes) return undo(); box.dataset.sfOk = a + ":" + b; state._sfRestage = tt.id; }
    const tgt = sumMode(tt, g) ? rTarget(tt, g) : null;
    if (a != null && tgt && a + b !== tgt && box.dataset.sumOk !== a + ":" + b) {
      if (!explicit) { markOk(box, false, true); return false; } // человек ещё правит второе число — спросим, когда нажмёт ✓
      if (box.dataset.asking) return false; // вопрос уже открыт
      box.dataset.asking = "1"; const yes = await ask(t("sum_check_q", { a, b, s: a + b, n: tgt })); delete box.dataset.asking;
      if (!yes) { markOk(box, false, true); ib.focus(); return false; }
      box.dataset.sumOk = a + ":" + b; if (g.scoreA === a && g.scoreB === b) return true;
    }
    const prevWin = g.scoreA == null ? 0 : Math.sign(g.scoreA - g.scoreB);
    const wasDone = tGamesOf(tt.id).filter(x => x.round === g.round).every(scoredG);
    const prevA = g.scoreA, prevB = g.scoreB;
    g.scoreA = a; g.scoreB = b;
    box.classList.toggle("is-done", a != null);
    const [pa, pb] = box.querySelectorAll(".pair"); pa.classList.toggle("winner", a != null && a > b); pb.classList.toggle("winner", a != null && b > a);
    savingN++; saveEpoch++;
    try { await db.saveScore(g.id, a, b); markOk(box, a != null); }
    catch (e) { savingN--; g.scoreA = prevA; g.scoreB = prevB; markOk(box, false, true); err(e); return false; }
    try { if (tt.format === "playoff") { try { await playoffAdvance(tt); } catch (e) { err(e); } } if (tt.format === "sfinal") { try { await sfinalAdvance(tt); } catch (e) { err(e); } } if (tt.format === "gpo") { try { await gpoAdvance(tt); } catch (e) { err(e); } } } finally { savingN--; }
    const nowDone = tGamesOf(tt.id).filter(x => x.round === g.round).every(scoredG);
    state.view.liveRound = g.round;
    if (nowDone && !wasDone) toast(g.label === "kf" ? t("kotc_final_m", { n: g.round - (tt.rounds || 10) }) + " ✓" : tR(tt, "round_done", { n: g.round }));
    // KotC: поменялся победитель в раунде, после которого уже составлены следующие — расстановка зависела от старого результата
    if (tt.format === "kotc" && g.label !== "kf" && prevWin && a != null && Math.sign(a - b) !== prevWin) {
      const later = tGamesOf(tt.id).filter(x => x.round > g.round);
      if (later.length) {
        if (later.some(scoredG)) toast(t("kotc_win_changed_played", { n: g.round }), 6000);
        else if (nowDone && await ask(t("kotc_win_changed_q", { n: g.round, m: g.round + 1 }))) {
          try { await db.deleteGames(later.map(x => x.id)); state.games = state.games.filter(x => !later.includes(x)); await nextRound(tt.id); } catch (e) { err(e); }
          return true;
        }
      }
    }
    if (isBusy(document.activeElement)) pendingLive = true; else if (pendingLive && !savingN) liveReload(); else render();
    return true;
  }
  // кнопка ✓ матча: оранжевая — есть несохранённые цифры, зелёная — сохранено
  const markOk = (box, saved, dirty) => { const ok = box && box.querySelector(".sc-ok"); if (!ok) return; ok.classList.toggle("dirty", !!dirty); ok.classList.toggle("saved", !!saved && !dirty); };
  // групи + плей-оф: щойно відомі обидві пари матчу — створюємо його; змінився результат — переставляємо ще не зіграні
  // скільки вже зіграних матчів плей-оф зачепить зміна рахунку матчу g на a:b (пари в них стануть інші)
  function gpoConflicts(tt, g, a, b) {
    const gs = tGamesOf(tt.id).map(x => x.id === g.id ? { ...x, scoreA: a, scoreB: b } : x), st = gpoOf(tt, gs), used = new Set();
    st.nodes.forEach(nd => nd.matches.forEach(m => { if (m.game && !m.stale) used.add(m.game.id); }));
    return gs.filter(x => gpoParseLabel(x.label) && scoredG(x) && x.id !== g.id && !used.has(x.id)).length;
  }
  async function gpoAdvance(tt) {
    const upd = new Map(), del = new Set(), courts = Math.max(1, tt.courts || 1); let made = 0;
    for (let pass = 0; pass < 8; pass++) {
      const gs = tGamesOf(tt.id), st = gpoOf(tt, gs); let ch = false;
      // пари в матчі змінились (адмін підтвердив) — переставляємо, рахунок такого матчу стираємо
      st.create.filter(c => c.fix).forEach(c => { const g = c.fix; g.teamA = c.teamA; g.teamB = c.teamB; g.scoreA = null; g.scoreB = null; upd.set(g.id, g); ch = true; });
      const used = new Set(); st.nodes.forEach(nd => nd.matches.forEach(m => { if (m.game) used.add(m.game.id); })); st.create.forEach(c => { if (c.fix) used.add(c.fix.id); });
      gs.filter(g => gpoParseLabel(g.label) && !used.has(g.id)).forEach(g => { del.add(g.id); upd.delete(g.id); state.games = state.games.filter(x => x !== g); ch = true; });
      const live = tGamesOf(tt.id), fresh = st.create.filter(c => !c.fix);
      let maxR = Math.max(0, ...live.map(g => g.round)), rd = live.filter(g => g.round === maxR);
      fresh.forEach(c => {
        const busy = new Set(rd.flatMap(g => g.teamA.concat(g.teamB)));
        if (rd.length >= courts || (rd.length && rd.every(scoredG)) || rd.some(g => !gpoParseLabel(g.label)) || c.teamA.concat(c.teamB).some(x => busy.has(x))) { maxR++; rd = []; }
        const key = x => x.court + "|" + (x.courtName || ""), taken = new Set(rd.map(key)); let ci = 1; while (ci < 50 && taken.has(key(courtOf(tt.s.court_nums, ci)))) ci++;
        const g = { id: freshGameId(tt.id, maxR, ci), tournamentId: tt.id, round: maxR, ...courtOf(tt.s.court_nums, ci), teamA: c.teamA, teamB: c.teamB, scoreA: null, scoreB: null, label: c.label };
        rd.push(g); upd.set(g.id, g); state.games.push(g); del.delete(g.id); made++; ch = true;
      });
      if (!ch) break;
    }
    if (del.size) await db.deleteGames([...del]);
    if (upd.size) await db.saveGames([...upd.values()]);
    if (made) toast(t("po_next_ready"));
  }
  async function playoffAdvance(tt) {
    const gs = tGamesOf(tt.id), maxR = Math.max(...gs.map(g => g.round)), upd = [];
    for (let r = 1; r <= maxR; r++) {
      const nx = playoffNext(gs.filter(g => g.round <= r)); if (!nx) continue;
      const ex = gs.filter(g => g.round === r + 1).sort((a, b) => a.court - b.court);
      if (!ex.length) nx.forEach((m, i) => { const g = { id: gameId(tt.id, r + 1, i + 1), tournamentId: tt.id, round: r + 1, ...courtOf(tt.s.court_nums, i + 1), teamA: m.teamA, teamB: m.teamB, scoreA: null, scoreB: null, label: m.label }; upd.push(g); gs.push(g); state.games.push(g); });
      else if (ex.every(g => !scoredG(g))) nx.forEach((m, i) => { const g = ex[i]; if (g && (g.teamA.join() !== m.teamA.join() || g.teamB.join() !== m.teamB.join())) { g.teamA = m.teamA; g.teamB = m.teamB; upd.push(g); } });
    }
    if (upd.length) { await db.saveGames(upd); toast(t("po_next_ready")); }
  }
  async function nextRound(tid) {
    const tt = byId(state.tournaments, tid), gs = tGamesOf(tid), maxR = gs.length ? Math.max(...gs.map(g => g.round)) : 0;
    if (gs.some(g => g.round === maxR && !scoredG(g))) { toast(t("fill_round_first", { n: maxR })); return; }
    const S = strengthFn(), ids = tt.participantIds || [], courts = tt.courts || 2;
    if (tt.format === "kotc") {
      if (gs.some(g => g.label === "kf")) return;
      const kR = tt.rounds || 10, last = gs.filter(g => g.round === maxR).sort((a, b) => posOf(a) - posOf(b));
      if (maxR >= kR && !kotcCfg(tt).final) return;
      if (maxR >= kR) { // финал: четверо на главном корте после последнего раунда
        const smF = subMap(tt, kR + 1), kings = kotcRound(ids, last, last.length)[0].flat().map(smF);
        const rows = kotcFinal(kings).map(([a, b], i) => ({ id: freshGameId(tid, kR + 1 + i, 1), tournamentId: tid, round: kR + 1 + i, ...courtOf(tt.s.court_nums, 1), teamA: a, teamB: b, scoreA: null, scoreB: null, label: "kf" }));
        try { await db.saveGames(rows); state.view.liveRound = kR + 1; window.scrollTo(0, 0); await reload(); toast(t("kotc_final_ready")); } catch (e) { err(e); }
        return;
      }
    }
    const sm = subMap(tt, maxR + 1), ids2 = [...new Set(ids.map(sm))];
    let ms = tt.format === "mexicano" ? mexicanoRound(ids2, gs, courts, S) : tt.format === "kotc" ? kotcRound(ids2, gs.filter(g => g.round === maxR).sort((a, b) => posOf(a) - posOf(b)), courts) : swissRound(ids2, gs, courts, S, 2);
    if (!ms || !ms.length) return;
    if (tt.format !== "kotc") ms = courtMix([ms], mixHist(gs))[0];
    const r = maxR + 1, rows = ms.map(([a, b], i) => ({ id: freshGameId(tid, r, i + 1), tournamentId: tid, round: r, ...courtOf(tt.s.court_nums, i + 1), teamA: a.map(sm), teamB: b.map(sm), scoreA: null, scoreB: null, label: null }));
    // состав турнира не трогаем: выбывшие остаются в таблице со своими очками, расстановка идёт по заменам (ids2)
    const addIds = ids2.filter(x => !ids.includes(x));
    try { await db.saveGames(rows); if ((tt.format !== "kotc" && r > (tt.rounds || 0)) || addIds.length) await db.saveTournament(tRow(tt, { rounds: tt.format !== "kotc" && r > (tt.rounds || 0) ? r : tt.rounds, participantIds: ids.concat(addIds) })); state.view.liveRound = r; window.scrollTo(0, 0); await reload(); toast(t("round_ready", { n: r })); } catch (e) { err(e); }
  }
  // + раунд в конец: американо — честно с учётом всех прошлых раундов, пары — кто реже встречался
  async function addRound(tid) {
    const tt = byId(state.tournaments, tid); if (!tt) return; const gs = tGamesOf(tid), maxR = gs.length ? Math.max(...gs.map(g => g.round)) : 0, courts = tt.courts || 2;
    const sm = subMap(tt, maxR + 1), ms0 = tt.format === "americano" ? americanoNext([...new Set((tt.participantIds || []).map(sm))], gs, courts) : teamNextRound(teamsFor(tt, gs).map(tm => tm.map(sm)), gs, courts);
    let ms = ms0 && ms0.map(([a, b]) => [a.map(sm), b.map(sm)]);
    if (!ms || !ms.length) { toast(t("round_add_fail")); return; }
    ms = courtMix([ms], mixHist(gs))[0];
    const r = maxR + 1, rows = ms.map(([a, b], i) => ({ id: freshGameId(tid, r, i + 1), tournamentId: tid, round: r, ...courtOf(tt.s.court_nums, i + 1), teamA: a, teamB: b, scoreA: null, scoreB: null, label: null }));
    try { await db.saveGames(rows); if (r > (tt.rounds || 0)) await db.saveTournament(tRow(tt, { rounds: r })); state.view.liveRound = r; await reload(); toast(t("round_ready", { n: r })); } catch (e) { err(e); }
  }
  // замена игрока по ходу турнира: новый игрок занимает место выбывшего во всех ещё не сыгранных матчах.
  // Очки за уже сыгранные матчи остаются у того, кто их играл.
  function subSheet(tid) {
    const tt = byId(state.tournaments, tid); if (!tt) return; const gs = tGamesOf(tid), open = gs.filter(g => !scoredG(g));
    const inPlay = [...new Set(open.flatMap(g => g.teamA.concat(g.teamB)))].sort((a, b) => pname(a).localeCompare(pname(b)));
    const used = new Set(gs.flatMap(g => g.teamA.concat(g.teamB)).concat(tt.participantIds || []));
    const regs = regsOf(tid).filter(r => !used.has(r.playerId)).map(r => r.playerId);
    const others = state.players.filter(p => p.active && !used.has(p.id) && !regs.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => p.id);
    const opt = id => `<option value="${id}">${esc(pnt(id))}</option>`;
    const seg = (id, items, cur) => `<div class="seg sub-seg" id="${id}">${items.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? "active" : ""}">${l}</button>`).join("")}</div>`;
    const d = sheet("⇄ " + t("sub_btn"), `<p class="tiny" style="margin:0 0 10px;">${t("sub_hint")}</p>
      <label class="field"><span class="lbl">${t("sub_out")}</span><select id="subOut"><option value="">—</option>${inPlay.map(opt).join("")}</select></label>
      <label class="field"><span class="lbl">${t("sub_in")}</span><select id="subIn"><option value="">—</option>${regs.length ? `<optgroup label="${t("sub_reg")}">${regs.map(opt).join("")}</optgroup>` : ""}<optgroup label="${t("sub_all")}">${others.map(opt).join("")}</optgroup></select></label>
      <div class="sub-fld"><span class="lbl">${t("sub_why")}</span>${seg("subWhy", [["inj", "🚑 " + t("sub_why_inj")], ["dq", "⛔ " + t("sub_why_dq")], ["oth", "⇄ " + t("sub_why_oth")]], "inj")}</div>
      ${tt.format === "sfinal" ? `<p class="tiny" style="margin:0 0 10px;">${t("sf_sub_hint")}</p>` : ""}<div class="sub-fld"><span class="lbl">${t("sub_when")}</span>${seg("subWhen", [["now", t("sub_when_now")], ["next", tR(tt, "sub_when_next")]], "now")}<p class="tiny" id="subWhenHint" style="margin:6px 0 0;"></p></div>
      <label class="chk-row" id="subPrizeRow"><input type="checkbox" id="subPrize" checked> <span>${t("sub_prize")}</span></label>
      <p class="tiny" id="subWhyHint" style="margin:4px 0 12px;"></p>
      <button type="button" class="btn primary block" data-x="go">${t("sub_go")}</button>`);
    const val = id => (d.querySelector(`#${id} button.active`) || {}).dataset.v;
    const sync = () => { const why = val("subWhy"), when = val("subWhen"), o = d.querySelector("#subOut").value;
      d.querySelector("#subPrizeRow").hidden = why === "dq";
      d.querySelector("#subWhyHint").textContent = why === "dq" ? t("sub_dq_hint") : d.querySelector("#subPrize").checked ? t("sub_keep_hint") : t("sub_noprize_hint");
      const curOpen = o ? Math.min(...open.filter(g => g.teamA.concat(g.teamB).includes(o)).map(g => g.round)) : null;
      d.querySelector("#subWhenHint").textContent = !o ? "" : when === "now" ? tR(tt, "sub_when_now_hint", { n: curOpen }) : tR(tt, "sub_when_next_hint", { n: curOpen, m: curOpen + 1 }); };
    d.querySelectorAll(".sub-seg button").forEach(b => b.onclick = () => { b.parentElement.querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b)); sync(); });
    d.querySelector("#subOut").onchange = sync; d.querySelector("#subPrize").onchange = sync; sync();
    d.querySelector('[data-x="go"]').onclick = async ev => { const o = d.querySelector("#subOut").value, n = d.querySelector("#subIn").value; if (!o || !n) { toast(t("sub_pick")); return; }
      const why = val("subWhy"), when = val("subWhen"), prize = why === "dq" ? false : d.querySelector("#subPrize").checked;
      const mine = open.filter(g => g.teamA.concat(g.teamB).includes(o)), maxR = Math.max(0, ...gs.map(g => g.round));
      const curOpen = mine.length ? Math.min(...mine.map(g => g.round)) : maxR + 1, from = when === "next" && mine.length ? curOpen + 1 : curOpen;
      const btn = ev.currentTarget; btn.classList.add("busy");
      const sw = arr => arr.map(x => x === o ? n : x);
      const rows = mine.filter(g => g.round >= from).map(g => ({ ...g, teamA: sw(g.teamA), teamB: sw(g.teamB) }));
      // выбывший остаётся в составе (его очки видны в таблице), новый добавляется; расстановка дальше идёт по замене
      const pids = (tt.participantIds || []).slice(); if (!pids.includes(n)) pids.push(n);
      const subs = subsOf(tt).concat([{ o, n, why, from, prize, at: new Date().toISOString() }]);
      try { if (rows.length) await db.saveGames(rows); await db.saveTournament(tRow(tt, { participantIds: pids, ...(tt.format === "gpo" ? { teams: (tt.teams || []).map(x => ({ ...x, players: (x.players || x).map(y => y === o ? n : y) })) } : {}), s: { ...tt.s, subs } })); d.remove(); await reload(); toast(t("sub_done", { a: pname(o), b: pname(n) })); }
      catch (e) { btn.classList.remove("busy"); err(e); } };
  }
  // удалить любой раунд со счётом; следующие раунды сдвигаются на номер вниз
  async function deleteRound(tid, r) {
    const tt = byId(state.tournaments, tid); if (!tt || tt.format === "sfinal" || tt.format === "gpo") return; const gs = tGamesOf(tid), del = gs.filter(g => g.round === r); if (!del.length) return;
    const scored = del.some(scoredG); if (!(await ask(t(scored ? "round_del_q_sc" : "round_del_q", { n: r })))) return;
    const isKs = tt.format === "kotc" && !del.some(g => g.label === "kf"), kf = isKs ? gs.filter(g => g.label === "kf") : [];
    if (kf.some(scoredG)) { toast(t("round_del_final_first"), 5000); return; } // финал собран по этим раундам — сначала его
    kf.forEach(g => del.push(g));
    const later = gs.filter(g => g.round > r && !kf.includes(g)).map(g => ({ ...g, round: g.round - 1 })), maxR = Math.max(0, ...gs.filter(g => !del.includes(g)).map(g => g.round)) - (gs.some(g => g.round > r && !kf.includes(g)) ? 1 : 0);
    // план раундов не уменьшаем: удалённый раунд можно собрать заново кнопкой «+ раунд»; у американо/пар план = сколько осталось
    const newRounds = tt.format === "kotc" || STEP_F.includes(tt.format) || tt.format === "playoff" ? tt.rounds : Math.max(1, maxR);
    const rt = { ...((tt.s && tt.s.rt) || {}) }, rt2 = {}; Object.keys(rt).forEach(k => { const n = +k; if (n < r) rt2[n] = rt[k]; else if (n > r) rt2[n - 1] = rt[k]; });
    try { await db.deleteGames(del.map(g => g.id)); if (later.length) await db.saveGames(later);
      if (newRounds !== tt.rounds || JSON.stringify(rt) !== JSON.stringify(rt2)) await db.saveTournament(tRow(tt, { rounds: newRounds, s: { ...tt.s, rt: rt2 } }));
      state.view.liveRound = Math.max(1, Math.min(r, maxR)); await reload(); toast(t("round_deleted", { n: r })); } catch (e) { err(e); }
  }
  // очистить счета раунда; в форматах «по таблице» следующие раунды зависели от этих счетов — их убираем (если ещё не играли)
  async function clearRound(tid, r) {
    const tt = byId(state.tournaments, tid); if (!tt) return; const gs = tGamesOf(tid), cur = gs.filter(g => g.round === r);
    const isKf = cur.some(g => g.label === "kf"), dep = STEP_F.includes(tt.format) && !isKf ? gs.filter(g => g.round > r) : [];
    if (dep.some(scoredG)) { toast(t("round_clear_later", { n: r }), 5000); return; }
    if (tt.format === "gpo") { const cl = gs.map(x => cur.includes(x) ? { ...x, scoreA: null, scoreB: null } : x), st = gpoOf(tt, cl), used = new Set(); st.nodes.forEach(nd => nd.matches.forEach(m => { if (m.game && !m.stale) used.add(m.game.id); }));
      if (cl.some(x => gpoParseLabel(x.label) && scoredG(x) && !used.has(x.id))) { toast(t("round_clear_later", { n: r }), 5000); return; } }
    if (!(await ask(tR(tt, dep.length ? "round_clear_q_dep" : "round_clear_q", { n: r })))) return;
    try { if (dep.length) { await db.deleteGames(dep.map(g => g.id)); state.games = state.games.filter(x => !dep.includes(x)); }
      await db.saveGames(cur.map(g => ({ ...g, scoreA: null, scoreB: null }))); cur.forEach(g => { g.scoreA = null; g.scoreB = null; }); if (tt.format === "gpo") await gpoAdvance(tt);
      state.view.liveRound = r; await reload(); toast(tR(tt, "round_cleared", { n: r })); } catch (e) { err(e); }
  }
  // пересобрать пары раунда по итогам предыдущего (поправили прошлый раунд); весь финал KotC — по 10-му раунду
  async function rebuildRound(tid, r) {
    const tt = byId(state.tournaments, tid); if (!tt) return; const gs = tGamesOf(tid);
    const isKf = gs.some(g => g.round === r && g.label === "kf"), from = isKf ? Math.min(...gs.filter(g => g.label === "kf").map(g => g.round)) : r;
    const drop = gs.filter(g => g.round >= from); if (!drop.length) return;
    const prev = gs.filter(g => g.round === from - 1); if (!prev.length || !prev.every(scoredG)) { toast(t("fill_round_first", { n: from - 1 })); return; }
    const sc = drop.filter(scoredG).length;
    if (!(await ask(sc ? t("round_rebuild_q_sc", { n: from, k: sc }) : drop.some(g => g.round > from && !isKf) ? t("round_rebuild_q_later", { n: from }) : t("round_rebuild_q", { n: from })))) return;
    try { await db.deleteGames(drop.map(g => g.id)); state.games = state.games.filter(x => !drop.includes(x)); await nextRound(tid); } catch (e) { err(e); }
  }
  // ручная правка состава матча (сыграли не с теми партнёрами): игрок из другого матча этого раунда меняется местами
  function gameEditSheet(gid) {
    const g = byId(state.games, gid); if (!g) return; const tt = byId(state.tournaments, g.tournamentId); if (!tt) return;
    const gs = tGamesOf(tt.id), rg = gs.filter(x => x.round === g.round), inR = new Set(rg.flatMap(x => x.teamA.concat(x.teamB)));
    const pool = [...new Set([...inR, ...(tt.participantIds || [])])].sort((a, b) => pname(a).localeCompare(pname(b)));
    const O = g.teamA.concat(g.teamB), where = id => { const x = rg.find(m => m !== g && m.teamA.concat(m.teamB).includes(id)); return x ? courtLbl(x) : inR.has(id) ? "" : t("ge_rest"); };
    const sel = (k, cur) => `<select data-k="${k}">${pool.map(id => `<option value="${id}" ${id === cur ? "selected" : ""}>${esc(pnt(id))}${id !== cur && where(id) ? " · " + esc(where(id)) : ""}</option>`).join("")}</select>`;
    const d = sheet("✎ " + t("ge_title") + " · " + esc(courtLbl(g)), `<p class="tiny" style="margin:0 0 10px;">${t("ge_hint")}</p>
      <div class="ge-grid"><div><span class="lbl">${t("ge_team")} 1</span>${sel(0, O[0])}${sel(1, O[1])}</div><div class="ge-vs">vs</div><div><span class="lbl">${t("ge_team")} 2</span>${sel(2, O[2])}${sel(3, O[3])}</div></div>
      <p class="tiny" id="geNote" style="margin:10px 0 12px;"></p>
      <button type="button" class="btn primary block" data-x="go">${t("save")}</button>`);
    const read = () => [0, 1, 2, 3].map(k => d.querySelector(`select[data-k="${k}"]`).value);
    const sync = () => { const N = read(), dup = new Set(N).size < 4, moved = N.filter(x => !O.includes(x));
      d.querySelector("#geNote").textContent = dup ? t("ge_dup") : moved.length ? t("ge_swap", { list: moved.map(x => pname(x) + (where(x) ? " (" + where(x) + ")" : "")).join(", ") }) : "";
      d.querySelector('[data-x="go"]').disabled = dup; };
    d.querySelectorAll("select").forEach(x => x.onchange = sync); sync();
    d.querySelector('[data-x="go"]').onclick = async ev => {
      const N = read(); if (new Set(N).size < 4) return; if (N.join() === O.join()) { d.remove(); return; }
      const out = O.filter(x => !N.includes(x)), add = N.filter(x => !O.includes(x)), rows = [{ ...g, teamA: [N[0], N[1]], teamB: [N[2], N[3]] }];
      // кого забрали из другого матча этого раунда — на его место встаёт тот, кто ушёл из этого матча
      add.forEach((x, i) => { const r = out[i], m = rg.find(q => q !== g && q.teamA.concat(q.teamB).includes(x)); if (!m || !r) return;
        const row = rows.find(q => q.id === m.id) || (rows.push({ ...m, teamA: m.teamA.slice(), teamB: m.teamB.slice() }), rows[rows.length - 1]);
        row.teamA = row.teamA.map(y => y === x ? r : y); row.teamB = row.teamB.map(y => y === x ? r : y); });
      const btn = ev.currentTarget; btn.classList.add("busy");
      try { await db.saveGames(rows); d.remove(); await reload(); toast(t("ge_done"));
        const later = tGamesOf(tt.id).filter(x => x.round > g.round);
        if (STEP_F.includes(tt.format) && later.length) {
          if (later.some(scoredG)) toast(t("ge_later_played", { n: g.round }), 6000);
          else if (await ask(t("ge_later_q", { n: g.round, m: g.round + 1 }))) { await db.deleteGames(later.map(x => x.id)); state.games = state.games.filter(x => !later.includes(x)); await nextRound(tt.id); }
        } } catch (e) { btn.classList.remove("busy"); err(e); } };
  }
  // своё число очков для раунда (например, последний раунд короче)
  function roundPtsSheet(tid, r) {
    const tt = byId(state.tournaments, tid); if (!tt) return; const g0 = tGamesOf(tid).find(g => g.round === r); if (!g0) return;
    const def = g0.label === "kf" ? kotcCfg(tt).final_target : ((tt.scoring && tt.scoring.target) || 21), curV = rTarget(tt, g0) || def;
    const d = sheet("🎯 " + tR(tt, "round_pts_title", { n: r }), `<p class="tiny" style="margin:0 0 10px;">${t(sumMode(tt, g0) ? "round_pts_hint_total" : "round_pts_hint_race", { d: def })}</p>
      <label class="field"><span class="lbl">${t("round_pts_lbl")}</span><input type="number" id="rtVal" min="1" max="99" inputmode="numeric" value="${curV}"></label>
      <div class="grid2"><button type="button" class="btn" data-x="reset">${t("round_pts_reset", { d: def })}</button><button type="button" class="btn primary" data-x="go">${t("save")}</button></div>`);
    const save = async v => { const rt = { ...((tt.s && tt.s.rt) || {}) }; if (!v || v === def) delete rt[r]; else rt[r] = v;
      try { await db.saveTournament(tRow(tt, { s: { ...tt.s, rt } })); d.remove(); await reload(); toast(tR(tt, "round_pts_done", { n: r, v: v || def })); } catch (e) { err(e); } };
    d.querySelector('[data-x="go"]').onclick = () => { const v = Math.round(+d.querySelector("#rtVal").value); if (!(v >= 1 && v <= 99)) { toast(t("round_pts_bad")); return; } save(v); };
    d.querySelector('[data-x="reset"]').onclick = () => save(null);
  }
  async function removeLastRound(tid) {
    const gs = tGamesOf(tid), maxR = Math.max(...gs.map(g => g.round));
    let last = gs.filter(g => g.round === maxR); if (last.some(g => g.label === "kf")) last = gs.filter(g => g.label === "kf");
    if (last.some(scoredG)) return;
    try { await db.deleteGames(last.map(g => g.id)); state.view.liveRound = null; await reload(); } catch (e) { err(e); }
  }
  async function finishRun(tid) {
    const tt = byId(state.tournaments, tid), gs = tGamesOf(tid), open = gs.filter(g => !scoredG(g));
    if (open.length === gs.length) { toast(t("no_scores_yet")); return; }
    const st2 = gs.filter(g => g.label === "sf" || g.label === "s58"), sfOpen = tt.format === "sfinal" && (st2.length < 6 || st2.some(g => !scoredG(g)));
    if (!(await ask(sfOpen ? t("sf_finish_q", { n: st2.filter(g => !scoredG(g)).length + Math.max(0, 6 - st2.length) }) : open.length ? t("finish_confirm_open", { n: open.length }) : t("finish_confirm")))) return;
    try { await db.deleteGames(open.map(g => g.id)); await db.saveTournament(tRow(tt, { status: "played" })); await db.addLog("Завершив турнір: " + tt.name).catch(() => {});
      state.view.liveRound = null; state.view.roundsOpen = null; window.scrollTo(0, 0); await reload(); toast(t("finished_toast")); } catch (e) { err(e); }
  }
  async function cancelRun(tid) {
    const tt = byId(state.tournaments, tid); if (!(await ask(t("cancel_start_confirm")))) return;
    try { await db.deleteGames(tGamesOf(tid).map(g => g.id)); await db.saveTournament(tRow(tt, { status: "scheduled", s: { ...tt.s, reg_open: tt.s.reg_was ?? tt.s.reg_open } })); state.view.liveRound = null; await reload(); } catch (e) { err(e); }
  }
  // ---------- сезон: очки за места в турнирах, таблица по лигам, финал ----------
  // Новый сезон — просто добавить строку сюда (даты включительно)
  const SEASONS = [{ id: "s1", n: 1, start: "2026-10-24", end: "2026-12-25", finalists: 8 }];
  const curSeason = () => SEASONS.find(s => today() <= s.end) || SEASONS[SEASONS.length - 1];
  const LEAGUES = ["D", "C"];
  // лига турнира: вручную из настроек или по уровню допуска
  // "split" — смешанный турнир (D+ / C−): место и очки — по общей таблице турнира, а идут они в лигу игрока (лигу назначает админ, по умолчанию — по уровню)
  const tLeague = tt => { const v = tt.s.season_league; if (v === "none" || isGameT(tt) || isTestT(tt)) return null; if (LEAGUES.includes(v) || v === "split") return v;
    const lo = tt.s.level_min != null ? +tt.s.level_min : null, hi = tt.s.level_max != null ? +tt.s.level_max : null;
    if (lo != null && hi != null && lo < 2.5 && hi >= 2.5 && hi < 3.5) return "split";
    const ref = lo != null ? lo : hi != null ? hi - 0.001 : null; if (ref == null) return "D";
    return ref < 2.5 ? "D" : ref < 3.5 ? "C" : null; };
  const lgByLevel = pid => { const lv = lvNow(pid); return lv != null && lv >= 2.5 ? "C" : "D"; };
  // переводы между лигами в сезоне (админ): league.season_out = { "<номер сезона>": { D: { pid: "ГГГГ-ММ-ДД" } } } — игрок убран из таблицы этой лиги
  const seasonOut = (S, lg) => ((((state.league || {}).season_out || {})[S.n] || {})[lg]) || {};
  const seasonOf = d => SEASONS.find(x => d && d >= x.start && d <= x.end);
  // сняты с гонки за финал (админ): league.season_off = { "<номер сезона>": { pid: "ГГГГ-ММ-ДД" } } — очки до этой даты остаются, место в зоне финала не занимает
  const seasonOff = S => (((state.league || {}).season_off || {})[S.n]) || {};
  const splitLg = (tt, pid) => { const m = tt.s.season_lg || {}; if (LEAGUES.includes(m[pid])) return m[pid];
    const S = seasonOf(tt.date), since = S && seasonOut(S, "D")[pid]; if (since && tt.date >= since) return "C"; // перевели из D — в смешанных турнирах дальше в C
    return lgByLevel(pid); };
  const splitFixed = (tt, pid) => LEAGUES.includes((tt.s.season_lg || {})[pid]);
  // итоговые места турнира: группы с одинаковым результатом делят место; beaten — сколько игроков ниже
  // only — множество игроков: места считаются только среди них (смешанный турнир — внутри своей лиги)
  // пары турнира: сохранённый список, а если его нет (как #001) — из матчей, если каждый играл всё время с одним партнёром
  function teamsFor(tt, sg) {
    const teams = teamsOf(tt); if (teams.length || !isTeamF(tt.format)) return teams;
    const pk = {}; (sg || tGamesOf(tt.id).filter(scoredG)).forEach(g => [g.teamA, g.teamB].forEach(tm => { if (tm.length === 2) { const k = tm.slice().sort().join("|"); pk[k] = tm.slice().sort(); } }));
    const list = Object.values(pk), seen = {}; list.forEach(tm => tm.forEach(id => seen[id] = (seen[id] || 0) + 1));
    return list.length && Object.values(seen).every(n => n === 1) ? list : [];
  }
  // призы по местам: из блока призов, а у старых турниров — из описания (строки 🥇🥈🥉 / «3 место …»)
  function placePrizes(tt) {
    const out = {}, pr = (tt.s.prizes || []);
    if (pr.some(x => x && (x.text || x.photo))) { pr.forEach((x, i) => { if (x && (x.text || x.photo)) out[i + 1] = { text: x.text || "", photo: x.photo || "", by: przBy(tt, x) }; }); return out; }
    String(tt.s.note || "").split("\n").forEach(ln => {
      const m = /🥇/.test(ln) ? 1 : /🥈/.test(ln) ? 2 : /🥉/.test(ln) ? 3 : +((/^\D{0,4}(\d)\s*(?:-?е|-?є|-?те|-?ге)?\s*(?:место|місце|place)/i.exec(ln) || [])[1] || 0);
      if (m && !out[m]) { const txt = ln.replace(/^[\s🥇🥈🥉•\-—]+/, "").replace(/^\d\s*(?:-?е|-?є|-?те|-?ге)?\s*(?:место|місце|place)\s*[—:\-–]?\s*/i, "").trim(); if (txt) out[m] = { text: txt, photo: "", by: "" }; } });
    return out;
  }
  // карточка «кто что выиграл» после турнира
  function prizeWinnersHtml(tt) {
    const pp = placePrizes(tt), places = Object.keys(pp).map(Number).sort((a, b) => a - b); if (!places.length) return "";
    const P = tournamentPlaces(tt); if (!P) return "";
    const rows = places.map(n => { const ids = Object.keys(P).filter(id => P[id].place === n); if (!ids.length) return ""; const x = pp[n];
      // пары показываем парами: в парном формате на одно место — одна пара, при дележе — несколько
      const team = isTeamF(tt.format), groups = team ? teamsFor(tt).filter(tm => tm.some(id => ids.includes(id))) : ids.map(id => [id]);
      return `<div class="pw-row ${n === 1 ? "first" : ""}"><span class="prz-place">${placeLbl(n - 1)}</span>
        <div class="pw-main"><div class="pw-who">${groups.map(g => g.map(pl).join(" + ")).join("<br>")}</div>
          <div class="pw-prize">${imgOk(x.photo) ? `<img class="pw-ph" src="${esc(x.photo)}" alt="" data-act="prz-zoom" data-url="${esc(x.photo)}">` : ""}<span>${esc(x.text)}</span></div></div>
        ${x.by ? `<span class="prz-pt"><span>${t("prizes_by")}</span>${lgImg(x.by)}</span>` : ""}</div>`; }).join("");
    return rows ? `<div class="card pw-card"><h3>🏆 ${t("pw_title")}</h3>${rows}</div>` : "";
  }
  function tournamentPlaces(tt, only) {
    const sg = tGamesOf(tt.id).filter(scoredG); if (!sg.length) return null;
    let rows, unitPairs = false;
    const teams = teamsFor(tt, sg);
    if (tt.format === "kotc") rows = kotcInfo(tt, tGamesOf(tt.id)).order.filter(o => sg.some(g => g.teamA.concat(g.teamB).includes(o.id))).map(o => ({ ids: [o.id], key: o.key }));
    else if (tt.format === "sfinal") rows = sfinalPlaces(sfSeed(tt), sfG(tt, tGamesOf(tt.id))).map((id, i) => ({ ids: [id], key: "sf" + i }));
    else if (isTeamF(tt.format) && teams.length) {
      unitPairs = true;
      if (tt.format === "gpo") { const P = gpoPlaces(gpoCfg(tt), teams, tGamesOf(tt.id)); rows = P.order.map((i, k) => ({ ids: teams[i], key: "gpo" + (P.places[i] || 900 + k) })); } else
      rows = (tt.format === "playoff" ? playoffPlaces(teams, sg).map(r => ({ ids: r.players, key: [r.place || 99, -r.out, -r.pts].join() }))
        : teamTable(teams, sg).map(r => ({ ids: r.players, key: r.key }))).filter(r => r.ids.length);
    } else {
      const ids = [...new Set(sg.flatMap(g => g.teamA.concat(g.teamB)))];
      rows = playerTable(ids, sg).filter(r => r.g > 0).map(r => ({ ids: [r.id], key: r.key }));
    }
    if (only) rows = rows.map(r => ({ ...r, ids: r.ids.filter(id => only.has(id)) })).filter(r => r.ids.length);
    const ex = subExcl(tt); if (ex.size) rows = rows.map(r => ({ ...r, ids: r.ids.filter(id => !ex.has(id)) })).filter(r => r.ids.length);
    const N = rows.reduce((a, r) => a + r.ids.length, 0), out = {};
    let i = 0, above = 0;
    while (i < rows.length) {
      let j = i; while (j + 1 < rows.length && rows[j + 1].key === rows[i].key) j++;
      const grp = rows.slice(i, j + 1), inGrp = grp.reduce((a, r) => a + r.ids.length, 0), place = i + 1;
      const beaten = N - above - inGrp, bonus = place === 1 ? 10 : place === 2 ? 6 : place === 3 ? 3 : 0;
      grp.forEach(r => r.ids.forEach(id => out[id] = { place, of: rows.length, pairs: unitPairs, beaten, bonus, pts: 5 + beaten + bonus }));
      above += inGrp; i = j + 1;
    }
    return out;
  }
  // таблица сезона для лиги
  function seasonTable(season, lg) {
    const ts = state.tournaments.filter(tt => tt.status === "played" && !isTestT(tt) && tt.date && tt.date >= season.start && tt.date <= season.end && (tLeague(tt) === lg || tLeague(tt) === "split"))
      .sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.seq - b.seq);
    const by = {}, out = seasonOut(season, lg), off = seasonOff(season);
    ts.forEach(tt => { let only = null;
      if (tLeague(tt) === "split") { const ids = [...new Set(tGamesOf(tt.id).filter(scoredG).flatMap(g => g.teamA.concat(g.teamB)))]; only = new Set(ids.filter(id => splitLg(tt, id) === lg)); if (!only.size) return; }
      // место, «обошёл» и бонус за топ-3 — по общей таблице турнира; в смешанном турнире очки игрока идут только в его лигу
      const pl = tournamentPlaces(tt); if (!pl) return;
      Object.entries(pl).forEach(([id, r]) => { if (only && !only.has(id)) return; if (out[id] || (off[id] && tt.date >= off[id])) return; const x = by[id] = by[id] || { id, pts: 0, n: 0, wins: 0, pod: 0, list: [] }; x.pts += r.pts; x.n++; if (r.place === 1) x.wins++; if (r.place <= 3) x.pod++; x.list.push({ tt, ...r }); }); });
    const all = Object.values(by).sort((a, b) => b.pts - a.pts || b.wins - a.wins || b.pod - a.pod || pname(a.id).localeCompare(pname(b.id)));
    // снятые с гонки — внизу отдельным блоком: места и зону финала считаем только среди остальных
    const act = all.filter(r => !off[r.id]), gone = all.filter(r => off[r.id]);
    act.forEach((r, k) => { const pr = act[k - 1]; r.pos = pr && pr.pts === r.pts && pr.wins === r.wins && pr.pod === r.pod ? pr.pos : k + 1; r.z = k < season.finalists; });
    gone.forEach(r => { r.pos = null; r.z = false; r.off = off[r.id]; });
    const rows = act.concat(gone);
    return { ts: ts.filter(tt => tGamesOf(tt.id).some(scoredG) && Object.values(by).some(r => r.list.some(x => x.tt === tt))), rows };
  }
  // финал сезона (сыгран): карточка с итогами во вкладке «Сезон». Ищем финал от начала сезона до месяца после его конца.
  function seasonFinal(S) {
    const lim = new Date(new Date(S.end + "T12:00:00").getTime() + 31 * 864e5).toISOString().slice(0, 10);
    const fin = state.tournaments.find(tt => tt.format === "sfinal" && tt.status === "played" && !isTestT(tt) && tt.date && tt.date >= S.start && tt.date <= lim);
    if (!fin) return null; const gs = tGamesOf(fin.id); if (!gs.some(scoredG)) return null;
    const I = sfInfo(fin, gs); if (!I.sf.length) return null;
    const four = I.places.slice(0, 4), low = I.places.slice(4), pts = {};
    sfinalTable(four, I.sf, I.seed, true).forEach(r => (pts[r.id] = r.pts));
    if (I.m58s.length >= 2) sfinalTable(low, I.m58s, I.seed, true).forEach(r => (pts[r.id] = r.pts));
    return { tt: fin, places: I.places, pts, champ: I.places[0] };
  }
  function seasonFinalHtml(F, rows, bare) {
    if (!F || (!bare && !rows.some(r => F.places.includes(r.id)))) return "";
    const tt = F.tt;
    if (bare) return `<div class="card sf-season"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;"><div class="tiny">${dateFmt(tt.date)}${tt.s.place ? " · " + esc(tt.s.place) : ""}</div><button class="btn sm ghost" data-act="open-t-tab" data-id="${tt.id}">${t("s_fin_open")}</button></div>
      <table class="tbl sf-tbl" style="margin-top:8px;"><tr><th></th><th>${t("players")}</th><th title="${esc(t("sf_games_t"))}">${t("sf_games")}</th></tr>
      ${F.places.map((id, i) => `${i === 4 ? `<tr class="s-cut"><td colspan="3"><span>${t("sf_58")}</span></td></tr>` : ""}<tr class="${meCls(id)}"><td><span class="pos-badge ${medalCls(i + 1)}">${i + 1}</span></td><td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${id}">${avatarHtml(id, 24)}<span class="plink">${esc(pname(id))}</span>${lblHtml(id)}</span></td><td class="lb-elo">${F.pts[id] != null ? F.pts[id] : "—"}</td></tr>`).join("")}</table>
      <p class="tiny" style="margin:8px 0 0;">${t("s_fin_note")}</p></div>`;
    return `<div class="card sf-season"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;"><h3 style="margin:0;">🏆 ${t("s_fin_title")}</h3><button class="btn sm ghost" data-act="open-t-tab" data-id="${tt.id}">${t("s_fin_open")}</button></div>
      <div class="tiny" style="margin-top:4px;">${dateFmt(tt.date)}${tt.s.place ? " · " + esc(tt.s.place) : ""}</div>
      <div class="sf-champ"><span class="sf-champ-k">👑 ${t("s_fin_champ")}</span><span class="lb-p" data-act="open-profile" data-id="${F.champ}">${avatarHtml(F.champ, 32)}<b class="plink">${esc(pname(F.champ))}</b></span></div>
      <table class="tbl sf-tbl" style="margin-top:8px;"><tr><th></th><th>${t("players")}</th><th title="${esc(t("sf_games_t"))}">${t("sf_games")}</th></tr>
      ${F.places.map((id, i) => `${i === 4 ? `<tr class="s-cut"><td colspan="3"><span>${t("sf_58")}</span></td></tr>` : ""}<tr class="${meCls(id)}"><td><span class="pos-badge ${medalCls(i + 1)}">${i + 1}</span></td><td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${id}">${avatarHtml(id, 24)}<span class="plink">${esc(pname(id))}</span>${lblHtml(id)}</span></td><td class="lb-elo">${F.pts[id] != null ? F.pts[id] : "—"}</td></tr>`).join("")}</table>
      <p class="tiny" style="margin:8px 0 0;">${t("s_fin_note")}</p></div>`;
  }
  const ptsWord = n => t(n % 10 === 1 && n % 100 !== 11 ? "pt1" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "pt2" : "pt5", { n });
  function viewSeason() {
    const S = curSeason(), me = myPlayer();
    const daysLeft = Math.max(0, Math.ceil((new Date(S.end + "T23:59:59") - new Date()) / 864e5));
    const started = today() >= S.start;
    const tabs = LEAGUES.map(lg => ({ lg, ...seasonTable(S, lg) }));
    let lg = state.view.sLeague;
    if (!lg) { const mine = me && tabs.find(x => x.rows.some(r => r.id === me.id)); lg = mine ? mine.lg : "D"; }
    const cur = tabs.find(x => x.lg === lg), rows = cur.rows, F = S.finalists, actN = rows.filter(r => !r.off).length;
    const myRow = me && rows.find(r => r.id === me.id), cut = rows.filter(r => !r.off)[F - 1], SF = seasonFinal(S), champ = SF && SF.champ;
    let myCard;
    if (myRow && myRow.off) {
      myCard = `<div class="card s-me"><div class="s-me-pos un s-me-off">—</div>
        <div style="flex:1;min-width:0;"><div class="un" style="font-weight:700;font-size:16px;">${t("s_me_off")}</div>
        <div class="tiny" style="margin-top:3px;">${ptsWord(myRow.pts)} · ${t("s_tourn_n", { n: myRow.n })}</div></div></div>`;
    } else if (myRow) {
      const inZone = myRow.z, gap = !inZone && cut ? cut.pts - myRow.pts + 1 : 0;
      myCard = `<div class="card hot-card s-me"><div class="s-me-pos un">${myRow.pos}</div>
        <div style="flex:1;min-width:0;"><div class="un" style="font-weight:700;font-size:16px;">${t("s_my_place", { n: myRow.pos })}</div>
        <div class="tiny" style="margin-top:3px;">${ptsWord(myRow.pts)} · ${t("s_tourn_n", { n: myRow.n })}</div>
        <div class="s-me-zone ${inZone ? "in" : ""}">${inZone ? "🔥 " + t("s_in_zone") : t("s_to_zone", { n: gap })}</div></div></div>`;
    } else myCard = `<div class="card s-me"><div class="tiny" style="line-height:1.5;">${me ? t("s_not_yet", { lg }) : t("need_card")}</div></div>`;
    const lgChips = `<div class="seg s-lg">${tabs.map(x => `<button class="${x.lg === lg ? "active" : ""}" data-act="s-league" data-val="${x.lg}">${t("s_league", { lg: x.lg })} <span class="s-lg-n">${x.rows.filter(r => !r.off).length}</span></button>`).join("")}</div>`;
    const detail = r => r.list.map(x => `<div class="s-det"><div><b>${esc(x.tt.name)}</b><div class="tiny">${dateFmt(x.tt.date)} · ${t(x.pairs ? "s_place_pairs" : "s_place", { p: x.place, of: x.of })}</div></div>
      <div class="s-calc"><span class="tiny">5 + ${x.beaten}${x.bonus ? " + " + x.bonus : ""} =</span> <b>${x.pts}</b></div></div>`).join("");
    const table = rows.length ? `<table class="tbl s-tbl"><tr><th></th><th>${t("players")}</th><th>${t("s_t_short")}</th><th>${t("s_pts")}</th></tr>
      ${rows.map((r, k) => { const open = state.view.sOpen === r.id, isMe = me && r.id === me.id;
        return `${k === F && actN > F ? `<tr class="s-cut"><td colspan="4"><span>${t("s_final_zone", { n: F })}</span></td></tr>` : ""}${k === actN && r.off ? `<tr class="s-cut s-off-cut"><td colspan="4"><span>${t("s_off_zone")}</span></td></tr>` : ""}
        <tr class="s-row ${isMe ? "me" : ""} ${r.z ? "z" : ""} ${r.off ? "off" : ""}" data-act="s-open" data-id="${r.id}">
          <td><span class="pos-badge ${r.off ? "" : medalCls(r.pos)}">${r.off ? "—" : r.pos}</span></td>
          <td class="lb-name"><span class="lb-p">${avatarHtml(r.id, 28)}<span class="plink">${esc(pname(r.id))}</span>${lblHtml(r.id)}${champ === r.id ? `<span class="s-champ" title="${esc(t("s_fin_champ"))}">👑</span>` : ""}</span>${r.off ? `<div class="tiny s-off-tag">${t("s_off_tag", { d: dateFmt(r.off) })}</div>` : ""}</td>
          <td>${r.n}</td><td class="lb-elo">${r.pts}<span class="s-chev ${open ? "open" : ""}">›</span></td></tr>
        ${open ? `<tr class="s-open-row"><td colspan="4">${detail(r)}<div class="s-det-foot"><span class="tiny">${t("s_total")}</span><b>${ptsWord(r.pts)}</b></div>
          <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap;"><button class="btn sm ghost" data-act="open-profile" data-id="${r.id}">${t("open_profile_btn")}</button>${isAdmin() ? `${r.off ? `<button class="btn sm ghost" data-act="s-on" data-id="${r.id}">↩ ${t("s_on_btn")}</button>` : `<button class="btn sm ghost" data-act="s-off" data-id="${r.id}">⏸ ${t("s_off_btn")}</button>`}<button class="btn sm ghost" data-act="s-out" data-id="${r.id}" data-val="${lg}">${lg === "D" ? "⇧ " + t("s_out_btn_D") : "✕ " + t("s_out_btn", { lg })}</button>` : ""}</div></td></tr>` : ""}`; }).join("")}</table>`
      : `<div class="empty" style="padding:22px 6px;"><div class="ic">🏆</div>${started ? t("s_empty_lg", { lg }) : t("s_soon", { d: dateFmt(S.start) })}</div>`;
    const how = state.view.sHow;
    const howCard = `<div class="card s-how ${how ? "open" : ""}"><button class="s-how-btn" data-act="s-how"><span class="s-how-ic un">?</span><span class="s-how-txt"><b>${t("s_how")}</b><span class="s-how-mini"><i class="un">+5</i> ${t("s_m1")} · <i class="un">+1</i> ${t("s_m2")} · <i class="un">+10/6/3</i> ${t("s_m3")}</span></span><span class="chev">›</span></button>
        ${how ? `<div class="s-how-body">
          <div class="s-rule"><b class="un">+5</b><span>${t("s_r1")}</span></div>
          <div class="s-rule"><b class="un">+1</b><span>${t("s_r2")}</span></div>
          <div class="s-rule"><b class="un">+10 / +6 / +3</b><span>${t("s_r3")}</span></div>
          <p class="tiny" style="margin:12px 0 6px;">${t("s_ex_h")}</p>
          <div class="s-ex">${[[1, 10], [2, 6], [3, 3], [8, 0], [16, 0]].map(([p, bn]) => `<div><span>${t("s_place_short", { p })}</span><span class="tiny">5 + ${16 - p}${bn ? " + " + bn : ""}</span><b class="un">${5 + 16 - p + bn}</b></div>`).join("")}</div>
          <p class="tiny" style="margin:12px 0 0;line-height:1.55;">${t("s_pairs_note")}</p>
          <p class="tiny" style="margin:8px 0 0;line-height:1.55;">${t("s_final_note", { n: F, d: dateFmt(S.end) })}</p>
          <p class="tiny" style="margin:8px 0 0;line-height:1.55;">${t("s_after_note")}</p>
          <p class="tiny" style="margin:8px 0 0;line-height:1.55;">${t("s_tie_note")}</p>
        </div>` : ""}</div>`;
    if (SF) { // сезон завершён, финал сыгран: сверху чемпион и пьедестал, ниже свёрнутые итоги финала и таблица регулярки
      const top = SF.places.slice(0, 3), fo = !!state.view.sColFin, ro = !!state.view.sColReg;
      const pd = i => { const id = top[i - 1]; if (!id) return "";
        return `<div class="pd pd${i}" data-act="open-profile" data-id="${id}">${i === 1 ? `<div class="pd-crown">👑</div>` : ""}<div class="pd-av">${avatarHtml(id, i === 1 ? 86 : 60)}</div>
          <div class="pd-n">${esc(pname(id))}</div><div class="pd-b"><span class="un">${i}</span></div></div>`; };
      const col = (key, open, ic, title) => `<button class="card s-col ${open ? "open" : ""}" data-act="s-col" data-val="${key}"><span class="s-col-ic">${ic}</span><span class="s-col-t">${title}</span><span class="s-col-chev">›</span></button>`;
      return `<div class="section-head"><h2>${t("season")}</h2></div>
      <div class="card s-champ-hero">
        <div class="sch-lock"><img src="logo.svg" alt="048 Padel"><span>×</span><img class="sch-lp th-d" src="lupadel.svg" alt="${esc(partner().name)}"><img class="sch-lp th-l" src="lupadel-dark.svg" alt="${esc(partner().name)}"></div>
        <div class="sch-kick un">${t("s_champ_of", { n: S.n })}</div>
        <div class="sch-name un" data-act="open-profile" data-id="${SF.champ}">${esc(pname(SF.champ))}</div>
        <div class="sch-pod">${pd(2)}${pd(1)}${pd(3)}</div>
        <div class="sch-foot tiny">${dateFmt(S.start)} — ${dateFmt(S.end)} · ${t("s_fin_title")} ${dateFmt(SF.tt.date)}</div>
      </div>
      ${col("fin", fo, "🏆", t("s_res_final"))}
      ${fo ? seasonFinalHtml(SF, rows, true) : ""}
      ${col("reg", ro, "📋", t("s_res_reg"))}
      ${ro ? `${lgChips}
      ${myCard}
      <div class="card">${table}${isAdmin() && Object.keys(seasonOut(S, lg)).length ? `<div class="s-out-list"><div class="tiny" style="margin-bottom:6px;">${t("s_out_title", { lg })}</div>${Object.entries(seasonOut(S, lg)).map(([pid, d]) => `<div class="row s-out-row"><span class="lb-p">${avatarHtml(pid, 24)}<span>${esc(pname(pid))}</span><span class="tiny">${t("s_out_since", { d: dateFmt(d) })}</span></span><button class="btn sm ghost" data-act="s-back" data-id="${pid}" data-val="${lg}">↩ ${t("s_back")}</button></div>`).join("")}</div>` : ""}</div>
      ${howCard}` : ""}`;
    }
    return `<div class="section-head"><h2>${t("season")}</h2></div>
      ${partner().season ? `<div class="card s-hero co">
        <div class="co-lock"><img class="co-048" src="logo.svg" alt="048 Padel"><span class="co-x">×</span>${httpsOk(partner().shop) ? `<button class="co-lp-btn" data-act="open-link" data-url="${esc(partner().shop)}" data-pt="shop" data-ptw="season"><img class="co-lp" src="lupadel.svg" alt="${esc(partner().name)}"></button>` : `<img class="co-lp" src="lupadel.svg" alt="${esc(partner().name)}">`}</div>
        <div class="co-line"></div>
        <div class="co-title un">${t("s_co_title", { n: S.n })}</div>
        <div class="co-sub">${t("s_co_sub", { p: esc(partner().name) })}</div><div class="co-dates un">${dateFmt(S.start)} — ${dateFmt(S.end)}</div>` : `<div class="card s-hero">
        <div class="kick-s">${t("s_name", { n: S.n })}</div>
        <div class="un" style="font-weight:800;font-size:22px;margin-top:6px;">${dateFmt(S.start)} — ${dateFmt(S.end)}</div>`}
        <div class="s-stats">
          <div><b class="un">${started ? daysLeft : Math.max(0, Math.ceil((new Date(S.start + "T00:00:00") - new Date()) / 864e5))}</b><span class="tiny">${t(started ? "s_days_left" : "s_days_to_start")}</span></div>
          <div><b class="un">${cur.ts.length}</b><span class="tiny">${t("s_played", { lg })}</span></div>
          <div><b class="un">${t("s_top", { n: F })}</b><span class="tiny">${t("s_to_final")}</span></div>
        </div>
      </div>
      ${howCard}
      ${lgChips}
      ${seasonFinalHtml(SF, rows)}
      ${myCard}
      <div class="card">${table}${isAdmin() && Object.keys(seasonOut(S, lg)).length ? `<div class="s-out-list"><div class="tiny" style="margin-bottom:6px;">${t("s_out_title", { lg })}</div>${Object.entries(seasonOut(S, lg)).map(([pid, d]) => `<div class="row s-out-row"><span class="lb-p">${avatarHtml(pid, 24)}<span>${esc(pname(pid))}</span><span class="tiny">${t("s_out_since", { d: dateFmt(d) })}</span></span><button class="btn sm ghost" data-act="s-back" data-id="${pid}" data-val="${lg}">↩ ${t("s_back")}</button></div>`).join("")}</div>` : ""}</div>`;
  }
  // ---------- секретные номинации (видит только админ) ----------
  function nominationsHtml() {
    const S = curSeason(), E = computeElo();
    const ts = state.tournaments.filter(tt => tt.status === "played" && !isTestT(tt) && tt.date >= S.start && tt.date <= S.end && tLeague(tt));
    const tids = new Set(ts.map(tt => tt.id)), sg = state.games.filter(g => tids.has(g.tournamentId) && scoredG(g));
    const cnt = {}, wins = {}; ts.forEach(tt => { const pl = tournamentPlaces(tt); if (!pl) return; Object.entries(pl).forEach(([id, r]) => { cnt[id] = (cnt[id] || 0) + 1; if (r.place === 1) wins[id] = (wins[id] || 0) + 1; }); });
    const elo = {}; Object.entries(E.seq).forEach(([id, arr]) => arr.forEach(x => { if (tids.has(x.g.tournamentId)) elo[id] = (elo[id] || 0) + x.d; }));
    const pairs = {}; sg.forEach(g => [[g.teamA, g.scoreA - g.scoreB], [g.teamB, g.scoreB - g.scoreA]].forEach(([tm, df]) => { const k = tm.slice().sort().join("|"); const q = pairs[k] = pairs[k] || { ids: tm, n: 0, df: 0 }; q.n++; q.df += df; }));
    const top = (obj, fmt) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, v]) => v > 0).map(([id, v]) => `<div class="nom-row">${avatarHtml(id, 26)}<span>${esc(pname(id))}</span><b>${fmt(v)}</b></div>`).join("") || `<div class="tiny">—</div>`;
    const bp = Object.values(pairs).filter(p => p.n >= 2).sort((a, b) => b.df / b.n - a.df / a.n).slice(0, 3);
    const nom = (ic, title, body) => `<div class="nom"><div class="nom-h">${ic} <b>${title}</b></div>${body}</div>`;
    return `<div class="card"><h3>${t("nom_title")}</h3><p class="tiny" style="margin:4px 0 12px;">🔒 ${t("nom_hint", { n: S.n })}</p>
      ${nom("🔥", t("nom_active"), top(cnt, v => t("s_tourn_n", { n: v })))}
      ${nom("📈", t("nom_progress"), top(elo, v => "+" + Math.round(v) + " Elo"))}
      ${nom("🏆", t("nom_wins"), top(wins, v => "×" + v))}
      ${nom("🤝", t("nom_pair"), bp.length ? bp.map(p => `<div class="nom-row"><span>${esc(pname(p.ids[0]))} + ${esc(pname(p.ids[1]))}</span><b>${p.df >= 0 ? "+" : ""}${(p.df / p.n).toFixed(1)}</b></div>`).join("") : `<div class="tiny">—</div>`)}
      <p class="tiny" style="margin:10px 0 0;">${t("nom_fair")}</p></div>`;
  }
  // режим партнёра призов в форме: "" — без партнёра, lupadel/skay — все призы от него, mixed — у каждого приза свой
  const przMode = s => { if (s._prz_mode) return s._prz_mode; const b = (s.prizes || []).map(x => x.by || ""); return !b.length || b.every(x => !x) ? "" : b.every(x => x === b[0]) ? b[0] : "mixed"; };
  // партнёров можно выбрать несколько сразу (кнопки — переключатели); «без партнёра» и «у кожного свій» — отдельно
  const ptPick = (act, cur, mixed) => { const on = cur === "mixed" ? [] : ptKeys(cur);
    return `<div class="tf-pt"><span class="tiny">${t("pt_from")}</span><div class="tf-pt-opts">${["", ...PT_KEYS, ...(mixed ? ["mixed"] : [])].map(k =>
    `<button type="button" class="tf-pt-b ${(k === "" ? cur === "" : k === "mixed" ? cur === "mixed" : on.includes(k)) ? "on" : ""}" data-act="${act}" data-val="${k}">${k === "" ? t("pt_none") : k === "mixed" ? t("pt_mixed") : lgImg(k)}</button>`).join("")}</div></div><p class="tiny" style="margin:4px 0 0;">${t("pt_multi")}</p>`; };
  const ptToggle = (cur, k) => { if (!k) return ""; const on = cur === "mixed" ? [] : ptKeys(cur), nx = on.includes(k) ? on.filter(x => x !== k) : on.concat(k); return PT_KEYS.filter(x => nx.includes(x)).join("+"); };
  function tournamentFormHtml(tt) {
    const f = state._tf || (state._tf = { id: tt.id, name: tt.name || "", date: tt.date || "", format: tt.format ? fmtKey(tt) : "americano", courts: tt.courts || 2, status: tt.status || "scheduled", s: { reg_open: true, ...tt.s } });
    if (!f.s.raffle_items && f.s.raffle_text) f.s.raffle_items = [{ text: f.s.raffle_text, photo: "" }];
    if (!f._ptNorm) { f._ptNorm = true; const old = f.s.partner_prizes ? "lupadel" : ""; (f.s.prizes || []).forEach(x => { if (x.by === undefined) x.by = old; }); if (f.s.raffle_by === undefined) f.s.raffle_by = old; }
    const s = f.s;
    const fmts = fmtAllowed(["americano", "team_americano", "mexicano", "swiss", "kotc_am", "kotc", ...(f.format === "roundrobin" ? ["roundrobin"] : []), "playoff", "gpo", "sfinal"], f.format);
    const kc = { rounds: 10, target: 21, final_target: 32, carry: 1, ...(s.kotc || {}) };
    const inp = (id, label, val, type, extra) => `<label class="field"><span class="lbl">${label}</span><input type="${type || "text"}" id="${id}" value="${esc(val ?? "")}" ${extra || ""}></label>`;
    return `
      <div class="section-head"><button class="btn ghost sm back" data-act="tf-cancel">‹ ${t("cancel")}</button><h2 style="font-size:16px;">${f.s.kind === "ftour" && f.isNew ? t("friendly_tournament") : f.isNew ? t("new_tournament").replace("+ ", "") : t("edit")}</h2></div>
      <div class="card">
        ${inp("tfName", t("t_name"), f.name)}
        ${inp("tfDate", t("t_date"), f.date, "date")}
        ${timeRangeHtml({ idS: "tfTime", idE: "tfTimeEnd", s: s.time || "", e: s.time_end || "", lblS: t("t_time"), lblE: t("t_time_end") })}
        ${(() => { const other = f.placeOther || (s.place && !CLUBS.includes(s.place));
          return `<label class="field"><span class="lbl">${t("t_place")}</span><select id="tfPlaceSel"><option value="" ${!s.place && !other ? "selected" : ""}>—</option>${CLUBS.map(c => `<option value="${esc(c)}" ${!other && s.place === c ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__other" ${other ? "selected" : ""}>${t("place_other")}</option></select></label>
            ${other ? inp("tfPlace", t("place_other_name"), s.place) + inp("tfPlaceGeo", t("place_geo"), s.place_geo || "", "text", 'autocomplete="off" placeholder="46.4825, 30.7233 · ' + t("or_maps_link") + '"') : ""}`; })()}
        <div class="field"><span class="lbl">${t("t_format")}</span><div class="wrap-tags">${fmts.map(x => `<span class="chip ${f.format===x?'active':''}" data-act="tf-format" data-val="${x}">${t(x)}</span>`).join("")}</div>
          <p class="tiny" style="margin:8px 0 0;">${t("fmt_" + (f.format === "roundrobin" ? "team_americano" : f.format))}</p>${fmtRulesBtn(f.format)}</div>
        ${isKf(f.format) ? `<div class="tf-prz"><span class="lbl">👑 ${t("kotc_settings")}</span>
          <div class="grid2" style="margin-top:6px;">${inp("tfKRounds", t("kotc_rounds"), kc.rounds, "number", 'min="1" max="30"')}${inp("tfKTarget", t("kotc_target"), kc.target, "number", 'min="1" max="99"')}</div>
          ${f.format === "kotc_am" ? `<div class="grid2">${inp("tfKfTarget", t("kotc_final_target"), kc.final_target, "number", 'min="1" max="99"')}${inp("tfKfCarry", t("kotc_carry"), Math.round(kc.carry * 100), "number", 'min="0" max="100"')}</div><p class="tiny" style="margin:-6px 0 0;">${t("kotc_setup_hint")}</p>`
            : `<p class="tiny" style="margin:-6px 0 0;">${t("kotc_plain_hint")}</p>`}</div>` : ""}
        <label class="row tf-toggle"><span>${t("t_pairs_mode")}<br><span class="tiny">${t("t_pairs_hint")}</span></span><input type="checkbox" id="tfPairs" data-act="tf-pairs" ${s.pairs ? "checked" : ""}></label>
        ${inp("tfCourtNums", t("t_court_nums"), (s.court_nums || []).join(", "), "text", 'autocomplete="off" maxlength="200" placeholder="' + t("t_court_nums_ph") + '"')}
        <p class="tiny" style="margin:-6px 0 12px;">${t("t_court_nums_hint")}</p>
        <div class="grid3">${inp("tfCourts", t("t_courts"), f.courts, "number", 'min="1" max="12"')}${inp("tfSlots", s.pairs ? t("t_pairs") : t("t_slots"), s.slots, "number", 'min="0" max="64"')}${inp("tfPrice", t("t_price"), s.price, "number", 'min="0"')}</div>
        ${(() => `<div class="field" style="margin-bottom:4px;"><span class="lbl">${t("t_levels")}</span></div>${lvSelHtml(s)}
            <p class="tiny" style="margin:-4px 0 10px;">${t("level_range")}: <b>${esc(rangeLabel(s))}</b>${s.level_min != null || s.level_max != null ? ` <span class="muted">(${s.level_min != null ? fmtLv(s.level_min) : "0"} – ${s.level_max != null ? fmtLv(s.level_max) : "∞"})</span>` : ""}</p>
          <details class="lv-fine"><summary class="tiny">${t("lv_fine")}</summary>
            <div class="grid2" style="margin-top:8px;">${inp("tfMin", t("t_level_min"), s.level_min, "text", 'inputmode="decimal" autocomplete="off" class="dec-in"')}${inp("tfMax", t("t_level_max"), s.level_max, "text", 'inputmode="decimal" autocomplete="off" class="dec-in"')}</div></details>`)()}
        ${inp("tfContact", t("t_contact"), s.contact, "url", 'placeholder="https://t.me/…"')}
        <label class="field"><span class="lbl">${t("t_note")}</span><textarea id="tfNote" rows="3">${esc(s.note || "")}</textarea></label>
        <label class="field"><span class="lbl">${t("t_fmt_note")}</span><textarea id="tfFmtNote" rows="2" placeholder="${t("t_fmt_note_ph")}">${esc(s.format_note || "")}</textarea></label>
        <label class="row" style="cursor:pointer;"><span>${t("t_reg_open")}</span><input type="checkbox" id="tfOpen" ${s.reg_open ? "checked" : ""} style="width:22px;height:22px;"></label>
        ${s.kind ? "" : `<label class="field"><span class="lbl">${t("t_season")}</span><select id="tfSeason">${[["auto", t("t_season_auto", { lg: ((l) => l === "split" ? "D + C" : l || "—")(tLeague({ s: { ...s, season_league: "auto" } })) })], ["D", t("s_league", { lg: "D" })], ["C", t("s_league", { lg: "C" })], ["split", t("t_season_split")], ["none", t("t_season_none")]].map(([v, l]) => `<option value="${v}" ${(s.season_league || "auto") === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <div class="tf-prz"><div class="row" style="align-items:center;gap:10px;"><span class="lbl" style="flex:1;margin:0;">🏆 ${t("prizes")}</span>
          <select id="tfPrzN" data-act="tf-prz-n" style="width:auto;">${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${(s.prizes || []).length === n ? "selected" : ""}>${n ? t("prize_places_n", { n }) : t("no_prizes")}</option>`).join("")}</select></div>
          ${(s.prizes || []).length ? ptPick("tf-prz-mode", przMode(s), true) : ""}
          ${(s.prizes || []).map((x, i) => `<div class="tf-prz-row"><span class="prz-place">${placeLbl(i)}</span>
            <input type="text" id="tfPrz${i}" maxlength="80" autocomplete="off" placeholder="${t("prize_ph", { n: i + 1 })}" value="${esc(x.text || "")}">
            ${imgOk(x.photo) ? `<span class="tf-prz-ph"><img src="${esc(x.photo)}" alt=""><button type="button" class="icon-btn" data-act="tf-prz-del" data-val="${i}" title="${t("delete")}">✕</button></span>`
              : `<label class="tf-prz-add" title="${t("prize_photo")}">📷<input type="file" accept="image/*" data-act="tf-prz-ph" data-val="${i}" hidden></label>`}</div>
            ${przMode(s) === "mixed" ? `<div class="tf-pt-one">${["", ...PT_KEYS].map(k => `<button type="button" class="tf-pt-b ${(k ? ptKeys(x.by).includes(k) : !ptKeys(x.by).length) ? "on" : ""}" data-act="tf-prz-by" data-val="${i}:${k}">${k ? lgImg(k) : t("pt_none_short")}</button>`).join("")}</div>` : ""}`).join("")}
          ${(s.prizes || []).length ? `<p class="tiny" style="margin:6px 0 0;">${t("prize_photo_hint")}</p>` : ""}
        </div>
        <div class="tf-prz"><div class="row" style="align-items:center;gap:10px;"><span class="lbl" style="flex:1;margin:0;">🎲 ${t("rf_open_tab")}</span>
          <select data-act="tf-rf-n" style="width:auto;">${[0, 1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}" ${(s.raffle_items || []).length === n ? "selected" : ""}>${n ? t("rf_items_n", { n }) : t("rf_no_items")}</option>`).join("")}</select></div>
          ${(s.raffle_items || []).length ? ptPick("tf-rf-by", s.raffle_by || "", false) : ""}
          ${(s.raffle_items || []).map((x, i) => `<div class="tf-prz-row"><span class="prz-place">🎁</span>
            <input type="text" id="tfRf${i}" maxlength="80" autocomplete="off" placeholder="${t("rf_ph", { n: i + 1 })}" value="${esc(x.text || "")}">
            ${imgOk(x.photo) ? `<span class="tf-prz-ph"><img src="${esc(x.photo)}" alt=""><button type="button" class="icon-btn" data-act="tf-rf-del" data-val="${i}" title="${t("delete")}">✕</button></span>`
              : `<label class="tf-prz-add" title="${t("prize_photo")}">📷<input type="file" accept="image/*" data-act="tf-rf-ph" data-val="${i}" hidden></label>`}</div>`).join("")}
          ${(s.raffle_items || []).length ? `<p class="tiny" style="margin:6px 0 0;">${t("rf_items_hint")}</p>` : ""}
        </div>
        <label class="row tf-toggle"><span>${t("t_approval")}<br><span class="tiny">${t("t_approval_hint")}</span></span><input type="checkbox" id="tfApproval" ${s.approval ? "checked" : ""}></label>`}
        <label class="row tf-toggle tf-test"><span>🧪 ${t("t_test")}<br><span class="tiny">${t("t_test_hint")}</span></span><input type="checkbox" id="tfTest" data-act="tf-pairs" ${s.test ? "checked" : ""}></label>
        ${f.isNew && !s.test ? (state.group ? `<label class="row tf-toggle"><span>${t("t_announce")}<br><span class="tiny">${t("t_announce_hint", { g: esc(state.group) })}</span></span><input type="checkbox" id="tfAnnounce" ${f.announce !== false ? "checked" : ""}></label>`
          : `<p class="tiny" style="margin:4px 0 0;">📣 ${t("no_group_hint")}</p>`) : ""}
        <div class="pf-actions" style="margin-top:14px;justify-content:space-between;">
          ${f.isNew ? "<span></span>" : `<button class="btn sm ghost danger" data-act="tf-delete">${t("delete")}</button>`}
          <span style="display:flex;gap:6px;"><button class="btn sm" data-act="tf-cancel">${t("cancel")}</button><button class="btn sm primary" data-act="tf-save">${t("save")}</button></span>
        </div>
      </div>`;
  }
  function readTf() {
    const f = state._tf; const g = id => document.getElementById(id); if (!f || !g("tfName")) return f;
    f.name = g("tfName").value.trim(); f.date = g("tfDate").value; f.courts = +g("tfCourts").value || 1;
    if (g("tfSeason")) f.s.season_league = g("tfSeason").value;
    if (g("tfAnnounce")) f.announce = g("tfAnnounce").checked;
    if (g("tfTest")) { if (g("tfTest").checked) { f.s.test = true; f.announce = false; } else delete f.s.test; }
    (f.s.prizes || []).forEach((x, i) => { const el = g("tfPrz" + i); if (el) x.text = el.value.replace(/\s+/g, " ").trim(); });
    if (g("tfFmtNote")) f.s.format_note = g("tfFmtNote").value.trim();
    if (g("tfKRounds")) { const n = (id, d, lo, hi) => { const v = +g(id).value; return v ? Math.max(lo, Math.min(hi, v)) : d; };
      f.s.kotc = { ...(f.s.kotc || {}), rounds: n("tfKRounds", 10, 1, 30), target: n("tfKTarget", 21, 1, 99) };
      if (g("tfKfTarget")) Object.assign(f.s.kotc, { final_target: n("tfKfTarget", 32, 1, 99), carry: g("tfKfCarry").value === "" ? 1 : Math.max(0, Math.min(100, +g("tfKfCarry").value)) / 100 }); }
    if (g("tfPlaceGeo")) f.s.place_geo = parseGeo(g("tfPlaceGeo").value); else if (g("tfPlaceSel") && g("tfPlaceSel").value !== "__other") delete f.s.place_geo;
    (f.s.raffle_items || []).forEach((x, i) => { const el = g("tfRf" + i); if (el) x.text = el.value.replace(/\s+/g, " ").trim(); });
    if (g("tfCourtNums")) { f.s.court_nums = parseCourts(g("tfCourtNums").value); if (f.s.court_nums.length) f.courts = f.s.court_nums.length; }
    const num = v => v === "" ? null : +v;
    const ps = g("tfPlaceSel"); if (ps) { f.placeOther = ps.value === "__other"; f.s.place = f.placeOther ? (g("tfPlace") ? g("tfPlace").value.trim() : (CLUBS.includes(f.s.place) ? "" : f.s.place || "")) : ps.value; }
    // поменяли начало — конец сдвигается на ту же длительность (новый турнир — 2 часа)
    const ns = g("tfTime").value; let ne = g("tfTimeEnd").value; if (ns !== (f.s.time || "")) ne = shiftEnd(f.s.time, ns, ne, 120);
    Object.assign(f.s, { time: ns, time_end: ne, slots: num(g("tfSlots").value), price: num(g("tfPrice").value), level_min: num(g("tfMin").value), level_max: num(g("tfMax").value), contact: g("tfContact").value.trim(), note: g("tfNote").value.trim(), reg_open: g("tfOpen").checked, pairs: g("tfPairs").checked, approval: g("tfApproval") ? g("tfApproval").checked : !!f.s.approval });
    return f;
  }
  async function saveTf() {
    const f = readTf(); if (!f.name) { toast(t("t_name") + "?"); return; }
    if (f.s.kind && !f.date) { toast(t("t_date") + "?"); return; }
    if (f.s.prizes) f.s.prizes = f.s.prizes.filter(x => x && (x.text || x.photo));
    if (f.s.raffle_items) { f.s.raffle_items = f.s.raffle_items.filter(x => x && (x.text || x.photo)); delete f.s.raffle_text; }
    delete f.s._prz_mode; f.s.partner_prizes = (f.s.prizes || []).some(x => x.by) || (!!f.s.raffle_by && (f.s.raffle_items || []).length > 0);
    const fmt = isKf(f.format) ? "kotc" : f.format; if (fmt === "kotc") f.s.kotc = { ...(f.s.kotc || {}), final: f.format === "kotc_am" };
    try { const old = byId(state.tournaments, f.id) || {};
      await db.saveTournament({ id: f.id, seq: f.seq || old.seq || Date.now() % 1e9, name: f.name, date: f.date, status: f.status, format: fmt, courts: f.courts, s: f.s, participantIds: old.participantIds, teams: old.teams, scoring: old.scoring, rounds: old.rounds }); state._tf = null; state.view.editT = null; state.view.t = f.id;
      if (f.isNew && f.announce !== false && state.group && !f.s.test) { try { await db.announceTournament(f.id); db.kick(); } catch (e) { console.error(e); } }
      await reload(); toast(t("saved")); } catch (e) { err(e); }
  }

  // ---------- рейтинг ----------
  function viewRating() {
    const { E, list } = board(rActive());
    const grp = state.view.lvGroup || "all";
    const groups = [["all", t("all_levels")], ["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]];
    const rows = list.filter(p => grp === "all" || letter(E.ratings[p.id] / 1000)[0] === grp);
    return `<div class="section-head"><h2>${t("rating")}</h2></div>
      <div class="chips-wrap" style="margin-bottom:10px;">${groups.map(([k, l]) => `<span class="chip sm ${grp===k?'active':''}" data-act="lv-group" data-val="${k}">${l}</span>`).join("")}</div>
      <label class="r-active"><input type="checkbox" data-act="r-active" ${rActive() ? "checked" : ""}><span>${t("r_active_only")}</span></label>
      <div class="card">
        <p class="tiny" style="margin:0 0 8px;">${t("rating_hint", { n: CONFIRM_N })}</p>
        <button type="button" class="fold-h" style="margin:2px 0 10px;font-size:13px;" data-act="elo-how"><span>ⓘ ${t("elo_how")}</span><span class="chev ${state.view.eloHow ? "open" : ""}">›</span></button>
        ${state.view.eloHow ? `<div class="elo-how">${t("elo_how_body").split("\n").map(x => `<p>${esc(x)}</p>`).join("")}</div>` : ""}
        <table class="tbl rate-tbl"><tr><th></th><th>${t("players")}</th><th></th><th>Elo</th><th class="rt-g">${t("games")}</th><th>W-L</th></tr>
        ${rows.map((p, i) => { const s = E.stats[p.id]; return `<tr class="${meCls(p.id)}">
          <td class="rt-pos"><span class="pos-badge ${medalCls(i + 1)}">${i+1}</span></td>
          <td class="lb-name"><span class="lb-p" data-act="open-profile" data-id="${p.id}">${avatarHtml(p.id, 30)}<span class="plink">${esc(p.name)}</span>${lblHtml(p.id)}</span></td>
          <td class="rt-lv">${levelBadge(E.ratings[p.id] / 1000)}</td>
          <td class="lb-elo ${E.unconfirmed[p.id]?'unc':''}">${Math.round(E.ratings[p.id])}</td>
          <td class="rt-g">${s.g}</td><td class="rt-wl">${s.g ? s.w + "-" + s.l : "—"}</td></tr>`; }).join("")}
        </table></div>`;
  }

  // ---------- профиль ----------
  // ---------- контакты ----------
  const CI = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  // ---------- день рождения: contacts.birthday = "ГГГГ-ММ-ДД" или "--ММ-ДД" (год можно не указывать); другим видны только день и месяц ----------
  const LOC = () => ({ uk: "uk-UA", ru: "ru-RU", en: "en-GB" })[getLang()] || "uk-UA";
  const bdParts = v => { const m = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(String(v || "")); return m ? { y: m[1] === "-" ? "" : m[1], m: String(+m[2]), d: String(+m[3]) } : { y: "", m: "", d: "" }; };
  // "" — не заполнено, null — такой даты нет (31 февраля), иначе строка для сохранения
  const bdValue = b => { if (!b || !b.d || !b.m) return ""; const y = b.y ? +b.y : 2000, mm = +b.m, dd = +b.d, x = new Date(y, mm - 1, dd);
    if (x.getMonth() !== mm - 1 || x.getDate() !== dd) return null; return (b.y ? b.y : "-") + "-" + String(mm).padStart(2, "0") + "-" + String(dd).padStart(2, "0"); };
  const bdOf = p => (p && p.contacts && p.contacts.birthday) || "";
  const bdLabel = v => { const b = bdParts(v); if (!b.d) return ""; return new Date(2000, +b.m - 1, +b.d).toLocaleDateString(LOC(), { day: "numeric", month: "long" }); };
  const bdToday = v => { const b = bdParts(v), n = new Date(); return !!b.d && +b.d === n.getDate() && +b.m === n.getMonth() + 1; };
  const needBd = () => { const me = myPlayer(); return !!me && !bdOf(me); };
  function bdSelects(prefix, b, warn) {
    const yNow = new Date().getFullYear(), months = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString(LOC(), { month: "long" }));
    const sel = (id, ph, opts, cur) => `<select id="${prefix}Bd${id}" class="bd-sel"><option value="">${ph}</option>${opts.map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    return `<div class="field bd-field ${warn ? "need" : ""}" id="${prefix}Bd"><span class="lbl">🎂 ${t("bd_title")}</span><div class="bd-row">
      ${sel("D", t("bd_day"), Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]), b.d)}
      ${sel("M", t("bd_month"), months.map((m, i) => [i + 1, m]), b.m)}
      ${sel("Y", t("bd_year"), Array.from({ length: yNow - 10 - 1939 }, (_, i) => [yNow - 10 - i, yNow - 10 - i]), b.y)}</div>
      <p class="tiny" style="margin:6px 0 0;">${t("bd_hint")}</p></div>`;
  }
  const readBdSel = prefix => { const g = k => { const el = document.getElementById(prefix + "Bd" + k); return el ? el.value : null; }; return g("D") == null ? null : { d: g("D"), m: g("M"), y: g("Y") }; };
  const CONTACTS = [
    ["phone", CI('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'), v => "tel:" + v.replace(/[^\d+]/g, "")],
    ["telegram", CI('<path d="M21 3L3 10.5l6.5 2.5L12 20l3-5.5L21 3z"/><path d="M9.5 13L21 3"/>'), v => "https://t.me/" + v],
    ["instagram", CI('<rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2.5h5L16 6"/>'), v => "https://instagram.com/" + v],
    ["playtomic", "P", null], ["pado", "P", null], ["raketo", "R", null],
  ];
  // ссылка на профиль в приложении (Raketo, Playtomic, Pado): только https, без пробелов и кавычек
  const appLink = v => { v = String(v || "").trim(); if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+$/i.test(v) && !/^https?:/i.test(v)) v = "https://" + v; return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : null; };
  const cleanContact = (k, v) => { v = String(v || "").trim(); if (!v) return ""; if (k === "phone") return v.replace(/[^\d+()\s-]/g, "").slice(0, 20);
    if (["playtomic", "pado", "raketo"].includes(k) && appLink(v)) return appLink(v).slice(0, 200);
    return v.replace(/^https?:\/\/(www\.)?(t\.me|instagram\.com)\/@?/i, "").replace(/^@/, "").replace(/[/?#].*$/, "").slice(0, 40); };
  function contactsHtml(p, mine) {
    const c = p.contacts || {}; const filled = CONTACTS.filter(([k]) => c[k]);
    const pen = mine ? `<button class="icon-btn" data-act="p-edit-contacts" data-id="${p.id}" title="${t("edit")}">✎</button>` : "";
    if (!filled.length) return mine ? `<div class="card"><div class="row"><span class="muted">${t("contacts_empty")}</span><button class="btn sm" data-act="p-edit-contacts" data-id="${p.id}">+ ${t("contacts")}</button></div></div>` : "";
    return `<div class="card"><div class="row"><h3>${t("contacts")}</h3>${pen}</div><div class="ct-list">${filled.map(([k, ic, href]) => {
      const v = c[k], isApp = ["playtomic","pado","raketo"].includes(k), link = isApp ? appLink(v) : null;
      const label = k === "phone" ? v : isApp ? (link ? t("open_profile") + " ↗" : v) : "@" + v;
      const inner = `<span class="ct-ic ct-${k}">${ic}</span><span><span class="tiny">${t("c_" + k)}</span><b>${esc(label)}</b></span>`;
      if (isApp) return link ? `<button class="ct-item" data-act="open-link" data-url="${esc(link)}">${inner}</button>` : `<button class="ct-item" data-act="copy-nick" data-val="${esc(v)}" data-app="${k}">${inner}</button>`;
      return href ? (k === "phone" ? `<a class="ct-item wide" href="${esc(href(v))}">${inner}</a>` : `<button class="ct-item" data-act="open-link" data-url="${esc(href(v))}">${inner}</button>`) : `<div class="ct-item">${inner}</div>`;
    }).join("")}</div></div>`;
  }

  // ---------- турниры игрока: место и изменение Эло ----------
  function playedTournaments(pid, E) {
    const byT = {}; (E.seq[pid] || []).forEach(x => { (byT[x.g.tournamentId] = byT[x.g.tournamentId] || []).push(x); });
    return state.tournaments.filter(tt => byT[tt.id] && tt.format !== "match").map(tt => {
      const pts = {}, diff = {};
      state.games.filter(g => g.tournamentId === tt.id && g.scoreA != null && g.scoreB != null).forEach(g => {
        g.teamA.forEach(id => { pts[id] = (pts[id] || 0) + g.scoreA; diff[id] = (diff[id] || 0) + g.scoreA - g.scoreB; });
        g.teamB.forEach(id => { pts[id] = (pts[id] || 0) + g.scoreB; diff[id] = (diff[id] || 0) + g.scoreB - g.scoreA; }); });
      const order = Object.keys(pts).sort((a, b) => pts[b] - pts[a] || diff[b] - diff[a]);
      const mine = byT[tt.id];
      // место берём из общей таблицы турнира (как в сезоне): учитывает пары и делёж места при равенстве — оба партнёра победившей пары = 1
      const P = tournamentPlaces(tt), me = P && P[pid];
      return { tt, place: me ? me.place : order.indexOf(pid) + 1, n: me ? me.of : order.length, pts: pts[pid] || 0, w: mine.filter(x => x.win).length, l: mine.filter(x => x.loss).length, d: mine.reduce((a, x) => a + x.d, 0) };
    });
  }

  // ---------- ачивки (живые, считаются из результатов) ----------
  const BI = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ACH_ICON = {
    champion: BI('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8M9 18h6"/>'),
    podium: BI('<path d="M3 21V13h6v8M9 21V8h6v13M15 21v-5h6v5M3 21h18"/>'),
    giant: BI('<path d="M3 20l6-12 4 7 3-4 5 9z"/><path d="M14 5l1-2 1 2"/>'),
    clutch: BI('<path d="M13 2L5 14h6l-1 8 9-13h-6z"/>'),
    comeback: BI('<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v5h5"/>'),
    streak: BI('<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 1-6 1-9z"/>'),
    onfire: BI('<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 1-6 1-9z"/><path d="M4 5l1 2M20 5l-1 2"/>'),
    blowout: BI('<path d="M4 20l4-4M8 16l8-8 4 4-8 8H8z"/><path d="M14 6l4 4"/>'),
    unbeaten: BI('<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/><path d="M9 12l2 2 4-4"/>'),
    rocket: BI('<path d="M14 4c3 0 6 3 6 6l-8 8-4-4z"/><path d="M8 14l-4 1 3-5M10 16l-1 4 5-3M15 9h.01"/>'),
    levelup: BI('<path d="M12 20V5M6 11l6-6 6 6"/><path d="M5 20h14"/>'),
    social: BI('<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M2.5 20a5.5 5.5 0 0 1 11 0M13 20a4.5 4.5 0 0 1 9 0"/>'),
    unlucky: BI('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="15.5" cy="15.5" r="1"/><circle cx="12" cy="12" r="1"/>'),
  };
  const LETTERS = ["D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
  const eloLetter = e => letter(e / 1000);
  function achievements(pid, E) {
    const s = E.seq[pid] || [], out = []; const add = (k, sub, kind) => out.push({ k, sub, kind: kind || "personal" });
    const tours = playedTournaments(pid, E);
    const wins = tours.filter(x => x.place === 1).length, pods = tours.filter(x => x.place >= 1 && x.place <= 3).length;
    if (wins) add("champion", t("a_champion_sub", { n: wins }), "title");
    else if (pods) add("podium", t("a_podium_sub", { n: pods }), "title");
    const gk = s.filter(x => x.win && x.oppR - x.ownR >= 500);
    if (gk.length) add("giant", t("a_giant_sub", { d: Math.round(Math.max(...gk.map(x => x.oppR - x.ownR))), n: gk.length }));
    const cl = s.filter(x => x.win && x.own - x.opp === 1).length; if (cl >= 2) add("clutch", t("a_clutch_sub", { n: cl }));
    let run = 0, lastT = null, cb = null; s.forEach(x => { if (x.g.tournamentId !== lastT) { run = 0; lastT = x.g.tournamentId; } if (x.loss) run++; else if (x.win) { if (run >= 3) cb = run; run = 0; } });
    if (cb) add("comeback", t("a_comeback_sub", { n: cb }));
    let cur = 0, best = 0; s.forEach(x => { if (x.win) { cur++; best = Math.max(best, cur); } else cur = 0; });
    if (cur >= 3) add("onfire", t("a_onfire_sub", { n: cur })); else if (best >= 4) add("streak", t("a_streak_sub", { n: best }));
    const bl = s.filter(x => x.win && x.own + x.opp >= 8 && x.own / (x.own + x.opp) >= .75).sort((a, b) => (b.own - b.opp) - (a.own - a.opp))[0];
    if (bl) add("blowout", bl.own + ":" + bl.opp + " · " + t("with_partner", { name: pname(bl.partner) }));
    const pr = {}; s.forEach(x => { const q = pr[x.partner] = pr[x.partner] || { g: 0, l: 0 }; q.g++; if (x.loss) q.l++; });
    const unb = Object.keys(pr).filter(k => pr[k].g >= 3 && !pr[k].l); if (unb.length) add("unbeaten", unb.map(k => pname(k) + " " + pr[k].g + "-0").join(", "));
    const rk = tours.filter(x => x.d >= 200).sort((a, b) => b.d - a.d)[0]; if (rk) add("rocket", "+" + Math.round(rk.d) + " · " + rk.tt.name);
    const p = byId(state.players, pid), from = letter(p.level), to = eloLetter(E.ratings[pid]);
    if (s.length && LETTERS.indexOf(to) > LETTERS.indexOf(from)) add("levelup", from + " → " + to);
    const partners = new Set(s.map(x => x.partner)).size; if (partners >= 8) add("social", t("a_social_sub", { n: partners }));
    const ul = s.filter(x => x.loss && x.opp - x.own === 1).length; if (ul >= 3) add("unlucky", t("a_unlucky_sub", { n: ul }), "anti");
    // главные — самые «жёсткие» и позитивные; анти — всегда в конце
    const PRIO = ["champion", "giant", "rocket", "levelup", "unbeaten", "onfire", "streak", "comeback", "clutch", "blowout", "podium", "social", "unlucky"];
    return out.sort((a, b) => PRIO.indexOf(a.k) - PRIO.indexOf(b.k));
  }
  function achievementsHtml(pid, E) {
    const list = achievements(pid, E); const open = state.view.achOpen === pid;
    const cell = b => `<div class="bdg ${b.kind}" title="${esc(t("a_" + b.k + "_desc"))}"><div class="bdg-ic">${ACH_ICON[b.k]}</div><div class="bdg-name">${t("a_" + b.k)}</div><div class="bdg-desc">${esc(b.sub)}</div></div>`;
    const top = list.slice(0, 3), rest = list.slice(3);
    const body = !list.length ? `<p class="tiny" style="margin:10px 0 0;">${t("a_none")}</p>`
      : `<div class="badge-grid">${top.map(cell).join("")}${open ? rest.map(cell).join("") : ""}</div>
         ${rest.length ? `<button class="ach-more ${open ? "open" : ""}" data-act="toggle-ach" data-id="${pid}">${open ? t("ach_less") : `<span class="ach-dots">${rest.slice(0, 4).map(b => `<i class="${b.kind}">${ACH_ICON[b.k]}</i>`).join("")}</span>${t("ach_more", { n: rest.length })}`}</button>` : ""}`;
    return `<div class="card bdg-card"><h3>${t("achievements")} <span class="tiny">· ${list.length}</span></h3>${body}</div>`;
  }

  // ---------- история ----------
  function tournamentsHistoryHtml(pid, E) {
    const tours = playedTournaments(pid, E).reverse(); if (!tours.length) return "";
    const medal = n => n === 1 ? "🥇" : n === 2 ? "🥈" : n === 3 ? "🥉" : "";
    return `<div class="card"><h3>${t("played_tournaments")} <span class="tiny">· ${tours.length}</span></h3><div class="stack" style="margin-top:8px;">${tours.map(x => `
      <div class="row" style="cursor:pointer;" data-act="open-t-tab" data-id="${x.tt.id}"><span>${esc(x.tt.name)}<br><span class="tiny">${dateFmt(x.tt.date)} · ${x.w}-${x.l} · ${x.pts} ${t("pts")} · <span class="${x.d >= 0 ? "up" : "down"}">${x.d >= 0 ? "+" : ""}${Math.round(x.d)} Elo</span></span></span>
      <strong>${medal(x.place)} ${x.place}<span class="tiny">/${x.n}</span></strong></div>`).join("")}</div></div>`;
  }
  function matchHistoryHtml(pid, E) {
    const all = (E.seq[pid] || []).slice().reverse(); if (!all.length) return "";
    const showAll = state.view.mhAll === pid, list = showAll ? all : all.slice(0, 8);
    const tn = id => { const tt = byId(state.tournaments, id); return tt ? tt.name : ""; };
    return `<div class="card"><h3>${t("match_history")} <span class="tiny">· ${all.length}</span></h3><div class="mh-list">${list.map(x => `
      <div class="mh-row ${x.win ? "win" : x.loss ? "loss" : "draw"}">
        <span class="mh-res">${x.win ? "W" : x.loss ? "L" : "D"}</span>
        <div class="mh-main"><div>${t("with_partner", { name: "" })}${x.partner ? pl(x.partner) : "—"}</div><div class="tiny">${t("vs")} ${x.opps.map(pl).join(" + ")}</div><div class="tiny dim">${esc(tn(x.g.tournamentId))}${(byId(state.tournaments, x.g.tournamentId) || {}).format === "match" ? "" : ` · ${t("round")} ${x.g.round}`}</div></div>
        <div class="mh-score"><b>${x.own}:${x.opp}</b><span class="tiny ${x.d >= 0 ? "up" : "down"}">${x.d >= 0 ? "+" : ""}${Math.round(x.d)}</span>${x.e != null ? `<span class="tiny dim" title="${t("elo_chance")}">${Math.round(x.e * 100)}%</span>` : ""}</div>
      </div>`).join("")}</div>
      ${all.length > 8 ? `<button class="btn sm ghost block" style="margin-top:8px;" data-act="mh-all" data-id="${pid}">${showAll ? t("show_less") : t("show_all", { n: all.length })}</button>` : ""}</div>`;
  }

  // ---------- профиль ----------
  function viewProfile() {
    const my = myPlayer(); const pid = state.view.pid || (my && my.id);
    if (!pid || !byId(state.players, pid)) return viewOnboarding();
    const p = byId(state.players, pid), { E, list } = board(); const s = E.stats[pid]; const rank = list.findIndex(x => x.id === pid);
    const mine = my && my.id === pid, nav = !!state.view.pid;
    const upcoming = state.registrations.filter(r => r.playerId === pid && r.status !== "cancelled").map(r => ({ r, tt: byId(state.tournaments, r.tournamentId) })).filter(x => x.tt && isUpcoming(x.tt) && x.tt.format !== "match" && (!isTestT(x.tt) || canEdit()));
    const head = nav ? `<div class="section-head"><button class="btn ghost sm back" data-act="p-back">‹ ${t("back")}</button><h2 style="flex:1;text-align:right;">${t("profile")}</h2></div>` : `<div class="section-head"><h2>${t("profile")}</h2></div>`;
    if (state.view.editP === pid && (mine || canEdit())) return head + profileEditHtml(p);
    const bdCard = mine && needBd() ? `<div class="bd-need"><span class="bd-need-ic">🎂</span><div><b>${t("bd_need")}</b><p class="tiny">${t("bd_need_sub")}</p></div><button class="btn sm primary" data-act="p-edit-bd" data-id="${pid}">${t("bd_fill")}</button></div>` : "";
    return `${head}${mine ? levelBannerHtml() : ""}${bdCard}
      <div class="card hero">
        <div class="hero-top">
          <div class="hero-id">${avatarHtml(pid, 64)}<div><div class="hero-name">${esc(p.name)}</div>${p.label ? `<div class="hero-lbl">(${esc(p.label)})</div>` : ""}${(state.admins || []).includes(pid) ? `<div class="hero-adm"><span class="adm-tag">admin</span></div>` : ""}<div class="tiny">${rank >= 0 ? `#${rank+1} / ${list.length}` : ""} · ${p.levelStatus === "ok" ? `${levelBadge(E.ratings[pid] / 1000)} ${fmtLv(Math.round(E.ratings[pid]) / 1000)}` : ""}</div>${bdOf(p) ? `<div class="tiny bd-line ${bdToday(bdOf(p)) ? "today" : ""}">🎂 ${bdToday(bdOf(p)) ? t("bd_today") : esc(bdLabel(bdOf(p)))}</div>` : ""}${mine || canEdit() ? `<button class="btn ghost sm" style="margin-top:6px;" data-act="p-edit" data-id="${pid}">✎ ${t("edit")}${mine && needBd() ? `<i class="need-dot"></i>` : ""}</button>` : ""}</div></div>
          ${p.levelStatus === "ok" ? `<div class="hero-elo"><span class="${E.unconfirmed[pid]?'unc':''}">${Math.round(E.ratings[pid])}</span><small>${E.unconfirmed[pid] ? t("unconfirmed") : t("confirmed")}</small></div>` : `<div class="hero-elo"><span class="pend">⏳</span><small>${p.levelStatus === "pending" ? t("pending_short") : t("need_quiz_short")}</small></div>`}
        </div>
        ${p.levelStatus === "ok" && E.unconfirmed[pid] ? `<p class="tiny" style="margin:8px 0 0;">${t("unconfirmed_hint", { n: CONFIRM_N - E.tcount[pid] })}</p>` : ""}
        <div class="hero-grid">
          <div><strong>${s.g}</strong><span>${t("games")}</span></div>
          <div><strong>${s.g ? s.w + "-" + s.l : "—"}</strong><span>W-L</span></div>
          <div><strong>${E.tcount[pid]}</strong><span>${t("tournaments_played")}</span></div>
        </div>
        ${p.bio ? `<p style="margin:12px 0 0;white-space:pre-line;">${esc(p.bio)}</p>` : ""}
      </div>
      ${contactsHtml(p, mine)}
      ${achievementsHtml(pid, E)}
      ${upcoming.length ? `<div class="card"><h3>${t("my_tournaments")}</h3><div class="stack" style="margin-top:8px;">${upcoming.map(({ r, tt }) => `<div class="row" style="cursor:pointer;" data-act="open-t-tab" data-id="${tt.id}"><span>${esc(tt.name)}<br><span class="tiny">${dateFmt(tt.date)} · ${esc(rangeLabel(tt.s))}</span></span>${r.approval === "pending" ? `<span class="ct-mine pending">${t("pending_approval")}</span>` : `<span class="ct-mine ${r.status}">${r.status === "main" ? t("main_list") : t("reserve_list")}</span>`}</div>`).join("")}</div></div>` : ""}
      ${tournamentsHistoryHtml(pid, E)}
      ${matchHistoryHtml(pid, E)}
      ${mine ? accountCardHtml() : ""}`;
  }
  // админ ставит текущее Эло игрока: до первого турнира — это стартовое Эло, потом — правка «после последнего турнира»
  async function setEloNow(pid, v) {
    const p = byId(state.players, pid); v = Math.round(+v); if (!p || !v || v < 100 || v > 9000) return false;
    const E = computeElo(), cur = Math.round(E.ratings[pid]); if (v === cur) return false;
    if (!E.lastT) await db.updatePlayer(pid, { eloStart: v, level: v / 1000 });
    else { const list = (p.eloAdj || []).filter(o => o.after !== E.lastT).concat([{ after: E.lastT, value: v, at: new Date().toISOString() }]); await db.updatePlayer(pid, { eloAdj: list, level: v / 1000 }); }
    await db.addLog(`Эло ${p.name}: ${cur} → ${v} (вручную)`).catch(() => {}); return true;
  }
  async function setLabel(pid, v) {
    const p = byId(state.players, pid); v = String(v || "").replace(/\s+/g, " ").trim().slice(0, 30); if (!p || v === (p.label || "")) return false;
    await db.updatePlayer(pid, { label: v }); await db.addLog(`Подпись ${p.name}: «${p.label || ""}» → «${v}»`).catch(() => {}); p.label = v; return true;
  }
  function profileEditHtml(p) {
    const pf = state._pf || (state._pf = { name: p.name, avatar: undefined, bio: p.bio || "", c: Object.fromEntries(CONTACTS.map(([k]) => [k, (p.contacts || {})[k] || ""])) });
    if (pf.elo == null) pf.elo = String(Math.round(computeElo().ratings[p.id])); if (pf.lbl == null) pf.lbl = p.label || "";
    const mine = myPlayer() && myPlayer().id === p.id;
    const c0 = p.contacts || {}, E0 = computeElo();
    const canAdj = mine && c0.level_source === "quiz" && Array.isArray(c0.quiz) && !(E0.seq[p.id] || []).length;
    const base = canAdj ? quizLevel(c0.quiz) : null;
    if (canAdj && pf.level == null) pf.level = p.level;
    const adjBlock = canAdj ? `<div class="lv-adj">
        <div class="row"><span class="lbl" style="margin:0;">${t("level_value")}</span><span class="tiny">${t("quiz_range", { a: (base - .3).toFixed(1), b: (base + .3).toFixed(1) })}</span></div>
        <div class="lv-adj-row">
          <button class="lv-step" data-act="lv-step" data-val="-0.1" ${pf.level <= base - .3 + 1e-9 ? "disabled" : ""}>−</button>
          <div class="lv-adj-mid">${levelBadge(pf.level, "big")}<div><div class="ob-elo">${(+pf.level).toFixed(1)}</div><div class="tiny">${letter(pf.level)} · ${levelElo(pf.level)} Elo</div></div></div>
          <button class="lv-step" data-act="lv-step" data-val="0.1" ${pf.level >= base + .3 - 1e-9 ? "disabled" : ""}>+</button>
        </div>
        <p class="tiny" style="margin:6px 0 0;">${t("quiz_adjust_note")}</p></div>` : "";
    const av = pf.avatar === undefined ? p.avatar : pf.avatar;
    return `<div class="card hero">
      <div class="pf-edit">
        <label class="pf-avatar-pick">${av ? `<span class="avatar" style="width:88px;height:88px;"><img src="${av}" alt=""></span>` : `<span class="avatar ph" style="width:88px;height:88px;">${SIL}</span>`}<input type="file" id="pfPhoto" accept="image/*" hidden><span class="pf-cam">📷</span></label>
        <div class="pf-fields"><label class="field"><span class="lbl">${t("your_name")}</span>${okWrap(`<input type="text" id="pfName" value="${esc(pf.name)}" maxlength="40" enterkeyhint="done">`, "pf:" + p.id)}</label>
          <div class="pf-actions"><button class="btn sm" data-act="pf-photo">${av ? t("photo_change") : t("photo_add")}</button>${av ? `<button class="btn sm ghost" data-act="pf-photo-clear">${t("photo_remove")}</button>` : ""}</div></div>
      </div>
      ${adjBlock}
      ${canEdit() ? `<div class="pf-admin"><div class="tiny" style="margin-bottom:6px;">🔒 ${t("admin_only")}</div><div class="pf-admin-row">
        <label class="field"><span class="lbl">${t("cur_elo")}</span><input type="number" inputmode="numeric" step="1" id="pfElo" value="${esc(pf.elo)}"></label>
        <label class="field" style="flex:1;"><span class="lbl">${t("player_lbl")}</span><input type="text" id="pfLbl" maxlength="30" value="${esc(pf.lbl)}" placeholder="${t("player_lbl_ph")}"></label></div>
        <p class="tiny" style="margin:4px 0 0;">${t("elo_now_hint")}</p></div>` : ""}
      <label class="field" style="margin-top:12px;"><span class="lbl">${t("bio")}</span>${okWrap(`<textarea id="pfBio" rows="2" maxlength="200">${esc(pf.bio)}</textarea>`, "pf:" + p.id)}</label>
      ${mine ? bdSelects("pf", pf.bd || (pf.bd = bdParts(bdOf(p))), !bdValue(pf.bd)) : ""}
      ${mine ? `<h3 id="pfContacts" style="margin:6px 0 4px;scroll-margin-top:40px;">${t("contacts")}</h3><p class="tiny" style="margin:0 0 10px;">${t("contacts_hint")}</p>
      <div class="ct-form">${CONTACTS.map(([k, ic]) => `<label class="ct-field"><span class="ct-ic ct-${k}">${ic}</span>${okWrap(`<input type="${k === "phone" ? "tel" : "text"}" id="pfc_${k}" value="${esc(pf.c[k])}" placeholder="${t("c_" + k)}${k === "phone" ? " +380…" : ["playtomic","pado","raketo"].includes(k) ? " — " + t("nick_or_link") : " @nick"}" maxlength="${["playtomic","pado","raketo"].includes(k) ? 200 : 60}" enterkeyhint="done">`, "pf:" + p.id)}</label>`).join("")}</div>` : ""}
      <div class="pf-actions" style="justify-content:flex-end;"><button class="btn sm" data-act="pf-cancel">${t("cancel")}</button><button class="btn sm primary" data-act="pf-save" data-id="${p.id}">${t("save")}</button></div>
    </div>`;
  }
  // фото приза: уменьшаем на телефоне до maxSide px и JPEG — грузится быстро
  function shrinkImage(file, maxSide, q) {
    return new Promise((res, rej) => { const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(b => b ? res(b) : rej(new Error("bad image")), "image/jpeg", q); };
      img.onerror = () => rej(new Error("bad image")); img.src = url; });
  }
  function readAvatarFile(file) {
    return new Promise((res, rej) => { const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const S = 256, c = document.createElement("canvas"); c.width = S; c.height = S; const x = c.getContext("2d"); const m = Math.min(img.naturalWidth, img.naturalHeight); x.drawImage(img, (img.naturalWidth-m)/2, (img.naturalHeight-m)/2, m, m, 0, 0, S, S); URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", .82)); };
      img.onerror = () => rej(new Error("bad image")); img.src = url; });
  }
  async function savePf(pid, keep) {
    const p = byId(state.players, pid); const pf = state._pf; const g = id => document.getElementById(id);
    if (keep && pf && g("pfName")) { pf.name = g("pfName").value; pf.bio = g("pfBio").value; if (g("pfElo")) { pf.elo = g("pfElo").value; pf.lbl = g("pfLbl").value; } CONTACTS.forEach(([k]) => { const el = g("pfc_" + k); if (el) pf.c[k] = el.value; }); }
    const name = g("pfName").value.trim(), bio = g("pfBio").value.trim();
    const contacts = { ...(p.contacts || {}) }; CONTACTS.forEach(([k]) => { const el = g("pfc_" + k); if (el) { const v = cleanContact(k, el.value); if (v) contacts[k] = v; else delete contacts[k]; } });
    const avatar = pf.avatar === undefined ? (p.avatar || null) : pf.avatar;
    const bsel = readBdSel("pf"); if (bsel) { const bd = bdValue(bsel); if (bd === null) { toast(t("bd_bad")); return; } if (bd) contacts.birthday = bd; else delete contacts.birthday; }
    try {
      if (myPlayer() && myPlayer().id === pid) { await db.updateMyCard(name, avatar, contacts, bio); if (pf.level != null && Math.abs(pf.level - p.level) > 1e-9) await db.adjustMyLevel(+pf.level.toFixed(1)); }
      else if (name && name !== p.name) await db.updatePlayer(pid, { name });
      if (canEdit() && g("pfElo")) { await setLabel(pid, g("pfLbl").value); await setEloNow(pid, g("pfElo").value); }
      if (!keep) { state._pf = null; state.view.editP = null; } await reload(); toast(t("saved"));
    } catch (e) { err(e); }
  }
  function accountCardHtml() {
    return `<div class="card"><h3>${t("account")}</h3>
      <div class="stack" style="margin-top:8px;">
        <div class="row"><span class="muted">${t("language")}</span><select id="langSel" style="width:auto;">${LANGS.map(([k, l]) => `<option value="${k}" ${getLang()===k?"selected":""}>${l}</option>`).join("")}</select></div>
        <div class="row"><span class="muted">${t("role")}</span><strong>${esc(roleName(U.role))}</strong></div>
        ${homeMode ? `<button class="btn sm" data-act="add-home">${HOME_IC} ${t("home_add_long")}</button>` : ""}
        <button class="btn sm ghost" data-act="logout">${t("logout")}</button>
      </div></div>`;
  }

  // ---------- админ ----------
  // ---------- учёт скидок −50% (приз «−50% на следующий турнир») ----------
  // Кто выиграл: призы по местам (структурные или строки 🥇🥈🥉 / «3 место» в описании) и розыгрыш, где в тексте приза есть «50%».
  // Отметки — в настройках лиги: disc_used { "<tid>:<pid>": "ГГГГ-ММ-ДД" }, disc_hidden [ключи], disc_manual [{ k, pid, note, at }].
  const DISC_RE = /50\s*%/;
  function discPlacePrizes(tt) { const out = {}, pp = placePrizes(tt); Object.entries(pp).forEach(([n, x]) => { if (DISC_RE.test(x.text)) out[n] = x.text; }); return out; }
  let _DISC = null; // кэш на один render
  function discList() { if (_DISC) return _DISC; return (_DISC = discListRaw()); }
  function discListRaw() {
    const L = state.league || {}, used = L.disc_used || {}, hidden = new Set(L.disc_hidden || []), list = [];
    state.tournaments.filter(tt => !isGameT(tt) && !isTestT(tt) && (tt.status === "played" || tt.status === "live")).forEach(tt => {
      const pp = discPlacePrizes(tt);
      if (Object.keys(pp).length) { const P = tournamentPlaces(tt); if (P) Object.entries(P).forEach(([pid, r]) => { if (pp[r.place]) list.push({ k: tt.id + ":" + pid, pid, tt, why: r.place, prize: pp[r.place] }); }); }
      (tt.s.raffles || []).forEach(r => { if (r.winner && DISC_RE.test(r.prize || "")) list.push({ k: tt.id + ":" + r.winner + ":rf", pid: r.winner, tt, why: "rf", prize: r.prize }); });
    });
    (L.disc_manual || []).forEach(m => list.push({ k: m.k, pid: m.pid, tt: m.tid ? byId(state.tournaments, m.tid) : null, why: "manual", prize: m.note || "", manual: true, at: m.at }));
    return list.filter(x => !hidden.has(x.k) && byId(state.players, x.pid)).map(x => ({ ...x, used: used[x.k] || null }))
      .sort((a, b) => (!!a.used - !!b.used) || ((b.tt && b.tt.date) || b.at || "").localeCompare((a.tt && a.tt.date) || a.at || ""));
  }
  // метка «−50%» у игрока в списках турнира — по желанию админа (настройка лиги disc_tag, по умолчанию выключена)
  const discOpen = pid => isAdmin() && !!(state.league || {}).disc_tag && discList().some(x => x.pid === pid && !x.used);
  function discountsHtml() {
    const all = discList(), open = all.filter(x => !x.used), show = state.view.discAll ? all : open, add = state.view.discAdd;
    const why = x => x.why === "rf" ? "🎲 " + t("tt_tab_raffle") : x.why === "manual" ? "✍️ " + t("disc_manual") : (["", "🥇", "🥈", "🥉"][x.why] || "") + " " + t("place_n", { n: x.why });
    const row = x => `<div class="disc-row ${x.used ? "used" : ""}">
        <span class="p-row-main" data-act="open-profile" data-id="${x.pid}">${avatarHtml(x.pid, 34)}<span style="min-width:0;"><b>${pnl(x.pid)}</b>
          <br><span class="tiny">${why(x)}${x.tt ? " · " + esc(x.tt.name) + (x.tt.date ? " · " + dateFmt(x.tt.date) : "") : ""}</span>
          ${x.prize ? `<br><span class="tiny disc-prize">${esc(x.prize)}</span>` : ""}</span></span>
        <div class="disc-ctl"><label class="disc-chk"><input type="checkbox" data-act="disc-used" data-val="${esc(x.k)}" ${x.used ? "checked" : ""}><span>${x.used ? t("disc_used_on", { d: dateFmt(x.used) }) : t("disc_used")}</span></label>
          <button class="icon-btn" data-act="disc-del" data-val="${esc(x.k)}" title="${t("delete")}">✕</button></div></div>`;
    const players = state.players.filter(p => p.active).sort((a, b) => a.name.localeCompare(b.name));
    const ts = state.tournaments.filter(tt => !isGameT(tt) && !isTestT(tt) && tt.status === "played").sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    return `<div class="card"><h3>🎟 ${t("disc_title")}</h3><p class="tiny" style="margin:4px 0 10px;">${t("disc_hint")}</p>
      <label class="row tf-toggle" style="margin:0 0 12px;"><span>${t("disc_tag_opt")}<br><span class="tiny">${t("disc_tag_opt_hint")}</span></span><input type="checkbox" data-act="disc-tag" ${(state.league || {}).disc_tag ? "checked" : ""}></label>
      <div class="seg" style="margin-bottom:10px;"><button class="${state.view.discAll ? "" : "active"}" data-act="disc-filter" data-val="">${t("disc_open")} <span class="seg-n">${open.length}</span></button><button class="${state.view.discAll ? "active" : ""}" data-act="disc-filter" data-val="1">${t("disc_all")} <span class="seg-n">${all.length}</span></button></div>
      ${show.map(row).join("") || `<div class="empty">${t(state.view.discAll ? "disc_none" : "disc_none_open")}</div>`}
      ${add ? `<div class="disc-add"><label class="field"><span class="lbl">${t("disc_player")}</span><select id="discP"><option value="">—</option>${players.map(p => `<option value="${p.id}">${esc(pnt(p.id))}</option>`).join("")}</select></label>
          <label class="field"><span class="lbl">${t("disc_for_t")}</span><select id="discT"><option value="">—</option>${ts.map(tt => `<option value="${tt.id}">${esc(tt.name)}${tt.date ? " · " + dateFmt(tt.date) : ""}</option>`).join("")}</select></label>
          <label class="field"><span class="lbl">${t("disc_note")}</span><input type="text" id="discN" maxlength="80" autocomplete="off" value="−50% на наступний турнір"></label>
          <div class="row" style="gap:8px;justify-content:flex-end;"><button class="btn sm ghost" data-act="disc-add" data-val="">${t("cancel")}</button><button class="btn sm primary" data-act="disc-add-save">${t("save")}</button></div></div>`
        : `<button class="btn sm" style="margin-top:12px;" data-act="disc-add" data-val="1">+ ${t("disc_add")}</button>`}
    </div>`;
  }
  async function discSave(patch) { const prev = state.league; state.league = { ...(state.league || {}), ...patch }; render();
    try { state.league = await db.saveLeagueSettings(patch); render(); } catch (e) { state.league = prev; render(); err(e); } }
  function viewAdmin() {
    if (!canEdit()) return "";
    const queue = state.players.filter(p => p.levelStatus !== "ok");
    const pendingN = queue.filter(p => p.levelStatus === "pending").length;
    const sub = state.view.adm || (pendingN ? "review" : "ratings");
    const tabs = [["review", t("review_tab"), pendingN], ["ratings", t("ratings_admin")], ...(isAdmin() ? [["visits", t("visits_tab")], ["nom", "🔒 " + t("nom_tab")], ["partner", "🤝 " + t("p_tab")], ["clubs", "📍 " + t("clubs_tab")], ["disc", "🎟 " + t("disc_tab"), discList().filter(x => !x.used).length], ["group", "📣 " + t("grp_tab")], ["log", "📜 " + t("log_tab")]] : []), ["roles", t("roles")]];
    let body = "";
    if (sub === "ratings") {
      const q = (state.view.q || "").toLowerCase(); const E = computeElo();
      const rows = state.players.filter(p => !q || p.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
      body = `<div class="card"><p class="tiny" style="margin:0 0 8px;">${t("ratings_admin_hint")}</p><input type="search" id="admQ" placeholder="${t("search")}" value="${esc(state.view.q || "")}">
        <div style="margin-top:8px;">${rows.map(p => `<div class="adm-row ${p.active?'':'off'}">
          <div class="adm-main" data-act="open-profile" data-id="${p.id}">${avatarHtml(p.id, 34)}<span><b>${esc(p.name)}</b>${p.label ? ` <span class="nm-lbl">(${esc(p.label)})</span>` : ""}<br><span class="tiny">${t("src_"+((p.contacts||{}).level_source||"self"))}${(p.contacts||{}).quiz_elo != null ? " " + p.contacts.quiz_elo : ""} · Elo ${Math.round(E.ratings[p.id])} · ${E.tcount[p.id]} ${t("tournaments_played")}</span></span></div>
          <div class="adm-ctl">
            <label class="adm-lbl">${t("player_lbl")}<input type="text" maxlength="30" autocomplete="off" enterkeyhint="done" data-act="adm-lbl" data-id="${p.id}" value="${esc(p.label || "")}" placeholder="${t("player_lbl_ph")}"></label>
            <label>${t("level_value")}<input type="text" inputmode="decimal" autocomplete="off" class="dec-in" data-act="adm-level" data-id="${p.id}" value="${p.level ?? ""}"></label>
            <label>${t("start_elo")}<input type="number" step="10" data-act="adm-elo" data-id="${p.id}" value="${p.eloStart}"></label>
            <label>${t("cur_elo")}<input type="number" step="1" data-act="adm-elo-now" data-id="${p.id}" value="${Math.round(E.ratings[p.id])}"></label>
            <button class="btn sm ${p.confirmed?'primary':''}" data-act="adm-confirm" data-id="${p.id}">${p.confirmed ? "✓" : t("confirm")}</button>
            <button class="btn sm ghost" data-act="adm-active" data-id="${p.id}">${p.active ? "⏸" : "▶"}</button>
            ${isAdmin() && p.userId ? `<button class="btn sm ghost danger" data-act="adm-reset" data-id="${p.id}" title="${t("reset_player")}">↺ ${t("reset_short")}</button>` : ""}
          </div></div>`).join("")}</div></div>`;
    } else if (sub === "roles") body = membersCardHtml();
    else if (sub === "visits") body = visitsHtml();
    else if (sub === "log" && isAdmin()) body = logHtml();
    else if (sub === "group" && isAdmin()) { const bot = state.view.grpBot || "Padel048Bot", er = state.view.grpErr;
      body = `<div class="card"><h3>${t("grp_title")}</h3>
        ${state.group ? `<p style="margin:8px 0 12px;">✅ ${t("grp_connected", { g: esc(state.group) })}</p>` : `<p class="tiny" style="margin:8px 0 0;">${t("grp_none")}</p>`}
        <ol class="grp-steps"><li>${t("grp_s1", { bot: esc(bot) })}</li><li>${t("grp_s2", { bot: esc(bot) })}</li><li>${t("grp_s3")}</li></ol>
        ${er ? `<div class="rej-note">${t(er === "not_found" ? "grp_err_nf" : er === "webhook" ? "grp_err_wh" : "grp_err", { bot: esc(bot) })}</div>` : ""}
        <div class="row" style="gap:8px;justify-content:flex-end;margin-top:10px;">${state.group ? `<button class="btn sm ghost danger" data-act="grp-off">${t("grp_off")}</button>` : ""}<button class="btn sm primary" data-act="grp-connect">${state.group ? t("grp_change") : t("grp_connect")}</button></div>
        <p class="tiny" style="margin:12px 0 0;">${t("grp_hint")}</p></div>`; }
    else if (sub === "nom" && isAdmin()) body = nominationsHtml();
    else if (sub === "disc" && isAdmin()) body = discountsHtml();
    else if (sub === "clubs" && isAdmin()) {
      const list = state._clubs || (state._clubs = clubsCfg().map(c => ({ ...c })));
      body = `<div class="card"><h3>📍 ${t("clubs_tab")}</h3><p class="tiny" style="margin:4px 0 10px;">${t("clubs_hint")}</p>
        ${list.map((c, i) => `<div class="club-row"><div class="club-f"><input type="text" id="clN${i}" value="${esc(c.name)}" placeholder="${t("club_name")}" maxlength="40" autocomplete="off">
            <input type="text" id="clG${i}" value="${esc(c.geo || "")}" placeholder="46.4825, 30.7233 · ${t("or_maps_link")}" autocomplete="off"></div>
          <div class="club-a">${c.name ? `<button class="btn sm" data-act="open-link" data-url="${esc(mapUrl(c.name, c.geo))}" title="Google Maps">🗺</button>` : ""}<button class="btn sm ghost danger" data-act="club-del" data-val="${i}">✕</button></div></div>`).join("")}
        <div class="row" style="gap:8px;margin-top:12px;justify-content:space-between;"><button class="btn sm" data-act="club-add">+ ${t("club_add")}</button><button class="btn sm primary" data-act="club-save">${t("save")}</button></div></div>`;
    }
    else if (sub === "partner" && isAdmin()) { const P = partner();
      body = `<div class="card"><div class="pt-top"><b>${esc(P.name)}</b><img class="pt-logo" src="lupadel.svg" alt=""></div><p class="tiny" style="margin:8px 0 12px;">${t("p_admin_hint")}</p>
        <label class="field"><span class="lbl">${t("p_shop")}</span><input type="url" id="ptShop" value="${esc(P.shop || "")}" placeholder="https://…"></label>
        <label class="field"><span class="lbl">${t("p_consult")}</span><input type="url" id="ptConsult" value="${esc(P.consult || "")}" placeholder="https://t.me/…"></label>
        <label class="row tf-toggle"><span>${t("p_season_toggle")}</span><input type="checkbox" id="ptSeason" ${P.season ? "checked" : ""}></label>
        <div class="pf-actions" style="justify-content:flex-end;margin-top:12px;"><button class="btn sm primary" data-act="pt-save">${t("save")}</button></div></div>
        ${partnerStatsHtml()}`; }
    else if (sub === "review") body = !queue.length ? `<div class="card"><div class="empty"><div class="ic">✓</div>${t("review_empty")}</div></div>`
      : `<p class="tiny" style="margin:0 0 10px;">${t("review_hint")}</p>` + queue.sort((a, b) => (a.levelStatus === "pending" ? 0 : 1) - (b.levelStatus === "pending" ? 0 : 1)).map(p => {
        const c = p.contacts || {}, src = c.level_source || "", nick = c[src];
        if (p.levelStatus === "quiz_required") return `<div class="card rv-card wait"><div class="adm-main" data-act="open-profile" data-id="${p.id}">${avatarHtml(p.id, 40)}<span><b>${esc(p.name)}</b><br><span class="tiny">${t("rv_waiting_quiz")} · ${t("src_" + src)} ${p.levelClaim ?? ""}</span></span></div>${isAdmin() ? `<div class="rv-actions" style="margin-top:10px;"><button class="btn sm ghost danger" data-act="adm-reset" data-id="${p.id}">↺ ${t("reset_short")}</button></div>` : ""}</div>`;
        return `<div class="card rv-card">
          <div class="adm-main" data-act="open-profile" data-id="${p.id}">${avatarHtml(p.id, 40)}<span><b>${esc(p.name)}</b><br><span class="tiny">${t("src_" + src)} · ${nick ? (appLink(nick) ? `<button class="rv-link" data-act="open-link" data-url="${esc(appLink(nick))}">${t("open_profile")} ↗</button>` : `<b class="rv-nick">${esc(nick)}</b>`) : "—"}${c.level_raw ? ` · ${t("rv_raw")}: <b>${esc(c.level_raw)}</b>` : ""}</span></span></div>
          <div class="rv-claim">${levelBadge(p.levelClaim, "big")}<div><div class="tiny">${t("rv_claimed")}</div><div class="ob-elo">${fmtLv(p.levelClaim)} · ${letter(p.levelClaim)} · ${levelElo(p.levelClaim)}</div></div></div>
          <div class="rv-actions">
            <label>${t("level_value")}<input type="text" inputmode="decimal" autocomplete="off" class="dec-in" id="rv_${p.id}" value="${p.levelClaim ?? ""}"></label>
            <button class="btn sm primary" data-act="rv-approve" data-id="${p.id}">✓ ${t("rv_approve")}</button>
            <button class="btn sm" data-act="rv-quiz" data-id="${p.id}">${t("rv_ask_quiz")}</button>
            ${isAdmin() ? `<button class="btn sm ghost danger" data-act="adm-reset" data-id="${p.id}">↺ ${t("reset_short")}</button>` : ""}
          </div></div>`;
      }).join("");
    return `<div class="section-head"><h2>${t("admin")}</h2></div>
      <div class="chips-wrap" style="margin-bottom:12px;">${tabs.map(([k, l, n]) => `<span class="chip sm has-badge ${sub===k?'active':''}" data-act="adm-tab" data-val="${k}">${l}${n ? `<span class="cnt-badge">${n}</span>` : ""}</span>`).join("")}</div>${body}`;
  }
  const ROLE_LABEL = { owner: "owner", admin: "admin", editor: "editor", player: "player", viewer: "viewer" };
  // ---------- кто заходил (только админ): ник Telegram, вход, есть ли анкета ----------
  const seenFmt = ts => { if (!ts) return "—"; const d = new Date(ts), now = new Date(), hm = d.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), diff = Math.round((day(now) - day(d)) / 864e5);
    return diff === 0 ? t("today") + " " + hm : diff === 1 ? t("yesterday") + " " + hm : String(d.getDate()).padStart(2, "0") + "." + String(d.getMonth() + 1).padStart(2, "0") + " " + hm; };
  // ---------- журнал действий (админы) ----------
  function logHtml() {
    const S = state._log || (state._log = { rows: null, busy: false, end: false });
    const load = more => { if (S.busy) return; S.busy = true;
      Promise.all([db.listLogs(more && S.rows && S.rows.length ? S.rows[S.rows.length - 1].id : null, 100), state._visits ? null : db.adminMembers().catch(() => [])])
        .then(([r, vis]) => { if (vis) state._visits = vis; S.rows = more ? (S.rows || []).concat(r) : r; S.end = r.length < 100; S.busy = false; render(); })
        .catch(e => { S.busy = false; S.rows = S.rows || []; err(e); render(); }); };
    if (!S.rows) { load(false); return `<div class="card"><p class="tiny">…</p></div>`; }
    S.load = load;
    const nm = uid => { if (!uid) return t("log_sys"); const p = state.players.find(x => x.userId === uid); if (p) return p.name; const m = (state._visits || []).find(x => x.userId === uid); return (m && (m.name || (m.username ? "@" + m.username : ""))) || "—"; };
    const LC = LOC(), TZ = "Europe/Kyiv";
    const dayK = d => d.toLocaleDateString("en-CA", { timeZone: TZ });
    const dayL = d => { const x = d.toLocaleDateString(LC, { timeZone: TZ, weekday: "short", day: "numeric", month: "long" }); return x.charAt(0).toUpperCase() + x.slice(1); };
    const hm = d => d.toLocaleTimeString(LC, { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
    let last = "", html = "";
    for (const r of S.rows) { const d = new Date(r.at), k = dayK(d), who = nm(r.userId), p = r.userId && state.players.find(x => x.userId === r.userId);
      if (k !== last) { html += `<div class="log-day">${esc(dayL(d))}</div>`; last = k; }
      html += `<div class="log-row" data-s="${esc((who + " " + r.action).toLowerCase())}"><span class="log-t">${hm(d)}</span><div class="log-m"><b ${p ? `data-act="open-profile" data-id="${p.id}" style="cursor:pointer;"` : ""}>${esc(who)}</b> <span>${esc(r.action)}</span></div></div>`; }
    return `<div class="card">
      <div class="row" style="margin-bottom:10px;gap:8px;"><input id="logQ" type="search" placeholder="${esc(t("log_search"))}" style="flex:1;min-width:0;"><button class="btn sm ghost" data-act="log-refresh">↻</button></div>
      <p class="tiny" style="margin:0 0 8px;">${t("log_hint")}</p>
      <div id="logList">${html || `<div class="tiny">${t("log_empty")}</div>`}</div>
      ${S.end ? "" : `<div class="row" style="justify-content:center;margin-top:10px;"><button class="btn sm ghost" data-act="log-more" ${S.busy ? "disabled" : ""}>${t("log_more")}</button></div>`}
    </div>`;
  }
  function visitsHtml() {
    if (!state._visits) { if (!state._vl) { state._vl = true; db.adminMembers().then(r => { state._visits = r; state._vl = false; render(); }).catch(e => { state._vl = false; state._visits = []; err(e); }); } return `<div class="card"><p class="tiny">…</p></div>`; }
    const st = m => { const p = m.playerId && byId(state.players, m.playerId); return !p ? "none" : p.levelStatus === "pending" ? "pending" : p.levelStatus === "quiz_required" ? "quiz" : "ok"; };
    const all = state._visits, f = state.view.visF || "all";
    const cnt = k => all.filter(m => st(m) === k).length;
    const rows = all.filter(m => f === "all" || st(m) === f);
    const badge = { ok: ["ok", t("vis_ok")], pending: ["pending", t("vis_pending")], quiz: ["quiz", t("vis_quiz")], none: ["none", t("vis_none")] };
    const filters = [["all", t("vis_all"), all.length], ["none", t("vis_none"), cnt("none")], ["pending", t("vis_pending"), cnt("pending")], ["ok", t("vis_ok"), cnt("ok")]];
    return `<div class="card">
      <div class="row" style="margin-bottom:10px;"><span class="tiny">${t("vis_hint")}</span><button class="btn sm ghost" data-act="vis-refresh">↻</button></div>
      <div class="chips-wrap" style="margin-bottom:10px;">${filters.map(([k, l, n]) => `<span class="chip sm ${f === k ? "active" : ""}" data-act="vis-f" data-val="${k}">${l} · ${n}</span>`).join("")}</div>
      ${rows.map(m => { const p = m.playerId && byId(state.players, m.playerId), b = badge[st(m)];
        return `<div class="vis-row">
          ${p ? `<span data-act="open-profile" data-id="${p.id}" style="cursor:pointer;">${avatarHtml(p.id, 38)}</span>` : `<span class="avatar ph" style="width:38px;height:38px;">${SIL}</span>`}
          <div class="vis-main"><div class="vis-name">${esc((p && p.name) || m.name || "—")}${m.role !== "player" ? ` <span class="role-tag ${m.role}">${esc(roleName(m.role))}</span>` : ""}</div>
            <div class="tiny">${m.username ? `<span class="tg-link" data-act="open-tg" data-u="${esc(m.username)}">@${esc(m.username)}</span>` : `<span>ID ${esc(m.tgId ?? "—")}</span>`}${p && m.name && m.name !== p.name ? ` · ${esc(m.name)}` : ""}</div>
            <div class="tiny">${t("vis_seen")}: <b>${seenFmt(m.seen)}</b> · ${t("vis_first")}: ${seenFmt(m.joined)}</div></div>
          <span class="vis-badge ${b[0]}">${b[1]}</span></div>`; }).join("") || `<div class="tiny">${t("nobody_yet")}</div>`}
    </div>`;
  }
  function membersCardHtml() {
    if (!state._members) { if (!state._ml) { state._ml = true; db.listMembers().then(m => { state._members = m; state._ml = false; render(); }).catch(() => { state._ml = false; state._members = []; }); } return `<div class="card"><p class="tiny">…</p></div>`; }
    const order = { owner: 0, admin: 1, editor: 2, player: 3, viewer: 4 };
    const ms = state._members.slice().sort((a, b) => (order[a.role]-order[b.role]) || (a.name||"").localeCompare(b.name||""));
    const canSet = m => m.userId !== U.id && m.role !== "owner" && !(U.role === "admin" && m.role === "admin");
    return `<div class="card"><div>${ms.map(m => `<div class="link-row p-row"><span class="p-row-main" style="cursor:default;">${m.playerId ? avatarHtml(m.playerId, 34) : `<span class="avatar ph" style="width:34px;height:34px;">${SIL}</span>`}<span><span class="p-row-name">${esc(m.name || "—")}</span><br><span class="tiny">${m.playerId && byId(state.players, m.playerId) ? esc(pname(m.playerId)) : "—"}</span></span></span>
      <span class="p-row-side">${canSet(m) ? `<select class="role-sel" data-act="set-role" data-id="${m.userId}">${["admin","editor","player","viewer"].filter(r => U.role === "owner" || r !== "admin").map(r => `<option value="${r}" ${m.role===r?"selected":""}>${esc(roleName(r))}</option>`).join("")}</select>` : `<span class="role-tag ${m.role}">${esc(roleName(m.role))}</span>`}</span></div>`).join("")}</div></div>`;
  }

  // ---------- рендер и события ----------
  // ---------- вкладка «Игры» (games.js) ----------
  const backLbl = () => state.tab === "games" ? G.backLabel() : t("tournaments");
  function newFtour() { const me = myPlayer(), nid = uid();
    state._tf = { id: nid, isNew: true, name: "", date: today(), format: "americano", courts: 2, status: "scheduled", s: { kind: "ftour", created_by: me ? me.id : null, season_league: "none", reg_open: true, slots: 8, approval: false } };
    state.view.t = nid; state.view.editT = nid; window.scrollTo(0, 0); render(); }
  const G = createGames({ state, db, esc, isField, toast, err, render: () => render(), reload: () => reload(), myPlayer, isAdmin, computeElo, eloExpect, ELO, letter, levelBadge, letterClass, avatarHtml, pname, pl,
    lvNow, fmtLv, today, uid, CLUBS, LV_G, lvLetters, setLvLetters, rangeLabel, regsOf, ask, byId, gameId, newFtour, regErrMsg });

  function render() { _inR = true; try { render0(); } finally { _inR = false; } }
  function render0() { _EC = null; _DISC = null; pendingRender = false; try { ptBar(); } catch (e) { console.error(e); }
    const v = document.getElementById("view");
    // если экран перерисовался, пока вводили счёт, — вернуть курсор и ещё не сохранённые цифры (ввод с компьютера быстрый)
    const ae0 = document.activeElement, keep = ae0 && ae0.classList && ae0.classList.contains("sc-in") && v.contains(ae0) ? { gid: ae0.dataset.gid, side: ae0.dataset.side,
      vals: [...ae0.closest(".match").querySelectorAll("input.sc-in")].map(x => [x.dataset.side, x.value, x.dataset.auto]) } : null;
    const me = myPlayer(); LBL = {};
    if (me && state._onb && state._onb.retest && state._onb.step != null) v.innerHTML = viewQuiz(state._onb);
    else if (!me && state.tab !== "admin" && (!isGuest() || (state.tab === "profile" && !(state.view.pid && byId(state.players, state.view.pid))))) v.innerHTML = viewOnboarding();
    else if (state.tab === "tournaments") v.innerHTML = viewTournaments();
    else if (state.tab === "games") { if (state.view.t && !byId(state.tournaments, state.view.t) && !(state._tf && state._tf.id === state.view.t)) state.view.t = null; // турнир удалили — назад к списку игр
      v.innerHTML = state.view.t ? viewTournamentDetail(state.view.t) : G.view() || (state.view.t ? viewTournamentDetail(state.view.t) : ""); }
    else if (state.tab === "rating") v.innerHTML = viewRating();
    else if (state.tab === "season") v.innerHTML = viewSeason();
    else if (state.tab === "admin") v.innerHTML = viewAdmin();
    else v.innerHTML = viewProfile();
    if (isGuest() && (state.tab !== "profile" || state.view.pid)) v.insertAdjacentHTML("afterbegin", `<div class="guest-bar"><span class="guest-bar-t">👀 ${t("guest_bar")}</span><button class="btn sm primary" data-act="guest-go">${t("guest_fill")}</button></div>`);
    document.querySelectorAll("nav.tabs button").forEach(b => { b.classList.toggle("active", b.dataset.tab === state.tab); if (b.dataset.tab === "admin") b.hidden = !canEdit(); });
    const labels = { games: G.label(), tournaments: t("tournaments"), season: t("season"), rating: t("rating"), admin: t("admin"), profile: t("profile") };
    document.querySelectorAll("nav.tabs button .lbl").forEach(l => l.textContent = labels[l.parentElement.dataset.tab]);
    v.dataset.tab = state.view.t && (state.tab === "tournaments" || state.tab === "games") ? "t" : state.tab;
    updateNavAvatar(); updateNavBadges(); bind(v); fitHero(v); histScroll(v);
    if (keep) { const box = v.querySelector(`.match[data-gid="${keep.gid}"]`); if (box) { let dirty = false;
      keep.vals.forEach(([sd, val, auto]) => { const x = box.querySelector(`input.sc-in[data-side="${sd}"]`); if (!x) return; if (x.value !== val) { x.value = val; dirty = true; if (auto) x.dataset.auto = auto; } });
      if (dirty) markOk(box, false, true); const f = box.querySelector(`input.sc-in[data-side="${keep.side}"]`); if (f) { f.dataset.nosel = "1"; f.focus({ preventScroll: true }); delete f.dataset.nosel; } } }
  }
  // длинное имя в профиле: уменьшаем шрифт, пока самое длинное слово не влезет, — вместо переноса посреди слова и наезда на Эло
  function fitHero(root) {
    (root || document).querySelectorAll(".hero-name, .hero-lbl").forEach(el => {
      el.style.fontSize = ""; el.classList.remove("hero-brk");
      const min = el.classList.contains("hero-lbl") ? 11 : 14;
      let fs = parseFloat(getComputedStyle(el).fontSize) || 22;
      while (el.scrollWidth > el.clientWidth + 1 && fs > min) { fs -= 1; el.style.fontSize = fs + "px"; }
      if (el.scrollWidth > el.clientWidth + 1) el.classList.add("hero-brk"); // совсем длинное слово — тогда уж перенос
    });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitHero());
  window.addEventListener("resize", () => fitHero());
  if (DESK_MQ && DESK_MQ.addEventListener) DESK_MQ.addEventListener("change", () => { if (isBusy(document.activeElement)) pendingRender = true; else render(); });
  document.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const ae = document.activeElement; if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable)) return;
    if (document.querySelector(".ask-modal, .sheet-bg")) return;
    const chips = [...document.querySelectorAll(".rnd-chips .rnd-chip:not(.future)")], i = chips.findIndex(c => c.classList.contains("active"));
    const nx = chips[i + (e.key === "ArrowRight" ? 1 : -1)]; if (i < 0 || !nx) return;
    e.preventDefault(); nx.click();
  });
  function updateNavBadges() {
    const pb = document.querySelector('nav.tabs button[data-tab="profile"]'); if (pb) { let dot = pb.querySelector(".need-dot"); if (needBd()) { if (!dot) { dot = document.createElement("i"); dot.className = "need-dot nav"; pb.appendChild(dot); } } else if (dot) dot.remove(); }
    const lv = canEdit() ? state.players.filter(p => p.levelStatus === "pending").length : 0;
    const rg = isAdmin() ? state.registrations.filter(r => r.approval === "pending" && r.status !== "cancelled" && (tt => tt && isUpcoming(tt))(byId(state.tournaments, r.tournamentId))).length : 0;
    [["admin", lv], ["tournaments", rg], ["games", G.disputesN() + G.needScoreN()]].forEach(([tab, n]) => { const b = document.querySelector(`nav.tabs button[data-tab="${tab}"]`); if (!b) return;
      let el = b.querySelector(".nav-badge"); if (!n) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement("span"); el.className = "nav-badge"; b.appendChild(el); } el.textContent = n > 99 ? "99+" : n; });
  }
  function updateNavAvatar() {
    const ic = document.querySelector('nav.tabs button[data-tab="profile"] .ic'); const p = myPlayer(); if (!ic) return;
    const key = p && p.avatar ? "img:" + p.avatar.length : "ph"; if (ic.dataset.key === key) return; ic.dataset.key = key;
    ic.innerHTML = p && p.avatar ? `<span class="nav-avatar"><img src="${esc(p.avatar)}" alt=""></span>` : `<span class="nav-avatar ph">${SIL}</span>`;
  }
  function openProfile(pid) { state.view.pBack = state.tab === "profile" ? state.view.pBack : state.tab; state.view.pid = pid; state.view.editP = null; state._pf = null; state.tab = "profile"; window.scrollTo(0, 0); render(); }
  function bind(v) {
    v.querySelectorAll("[data-act]").forEach(el => {
      const a = el.dataset.act, id = el.dataset.id;
      const on = fn => { el.onclick = ev => { ev.stopPropagation(); if (el.classList.contains("busy")) return; const r = fn(ev);
        if (r && typeof r.then === "function") { el.classList.add("busy"); r.finally(() => el.classList.remove("busy")); } }; };
      if (isGuest() && !GUEST_OK.has(a)) { if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") el.disabled = true; else on(guestNudge); return; }
      if (a === "guest-on") { on(() => { setGuest(true); state.tab = "tournaments"; window.scrollTo(0, 0); render(); }); return; }
      if (a === "guest-go") { on(guestGo); return; }
      if (G.act(a, el, id, on)) return;
      if (a === "ob-source") on(() => { keepOnb(); if (state._onb.source !== el.dataset.val) state._onb.level = ""; state._onb.source = el.dataset.val; render(); });
      else if (a === "ob-save" || a === "quiz-save") on(saveOnboarding);
      else if (a === "quiz-start") on(() => { keepOnb(); if (state._onb.name.trim().length < 2) { toast(t("need_name")); return; } state._onb.step = 0; state._onb.answers = []; window.scrollTo(0, 0); render(); });
      else if (a === "quiz-ans") on(() => { const d = state._onb; d.answers[d.step] = +el.dataset.val; d.step++; window.scrollTo(0, 0); render(); });
      else if (a === "quiz-back") on(() => { const d = state._onb; if (d.step > 0) d.step--; else if (d.retest) state._onb = null; else d.step = null; render(); });
      else if (a === "retest-start") on(() => { state._onb = { retest: true, source: "quiz", step: 0, answers: [], name: "", ig: "" }; window.scrollTo(0, 0); render(); });

      else if (a === "fmt-rules") on(() => fmtRulesSheet(el.dataset.val));
      else if (a === "fmt-info") on(() => { const tt = byId(state.tournaments, id); if (tt) fmtSheet(tt); });
      else if (a === "club-add" || a === "club-del" || a === "club-save") on(async () => {
        const list = state._clubs || clubsCfg().map(c => ({ ...c })); list.forEach((c, i) => { const n = document.getElementById("clN" + i), g = document.getElementById("clG" + i); if (n) c.name = n.value.replace(/\s+/g, " ").trim(); if (g) c.geo = g.value.trim(); });
        if (a === "club-add") { list.push({ name: "", geo: "" }); state._clubs = list; render(); return; }
        if (a === "club-del") { list.splice(+el.dataset.val, 1); state._clubs = list; render(); return; }
        const bad = list.find(c => c.geo && !parseGeo(c.geo)); if (bad) { toast(t("geo_bad", { name: bad.name || "?" })); return; }
        const clubs = list.filter(c => c.name).map(c => ({ name: c.name, geo: parseGeo(c.geo) }));
        try { const st = await db.saveLeagueSettings({ clubs }); state.league = st; state._clubs = null; syncClubs(); toast(t("saved")); render(); } catch (e) { err(e); } });
      else if (a === "t-tab") on(() => { state.view.tTab = el.dataset.val; render(); });
      else if (a === "note-toggle") on(() => { state.view.noteOpen = state.view.noteOpen === id ? null : id; render(); });
      else if (a === "prz-zoom") on(() => { const u = el.dataset.url; if (!imgOk(u)) return; const d = document.createElement("div"); d.className = "img-zoom"; d.innerHTML = `<img src="${esc(u)}" alt="">`; d.onclick = () => d.remove(); document.body.appendChild(d); });
      else if (a === "tf-prz-n") el.onchange = () => { readTf(); const n = +el.value; const f = state._tf, m = przMode(f.s); f.s.prizes = Array.from({ length: n }, (_, i) => (f.s.prizes || [])[i] || { text: "", photo: "", by: m === "mixed" ? "" : m }); render(); };
      else if (a === "tf-prz-mode") on(() => { readTf(); const f = state._tf, m = el.dataset.val; if (m === "mixed") f.s._prz_mode = "mixed"; else { const v = ptToggle(przMode(f.s), m); delete f.s._prz_mode; (f.s.prizes || []).forEach(x => x.by = v); } render(); });
      else if (a === "tf-prz-by") on(() => { readTf(); const [i, k] = el.dataset.val.split(":"), x = (state._tf.s.prizes || [])[+i]; if (x) x.by = ptToggle(x.by || "", k); state._tf.s._prz_mode = "mixed"; render(); });
      else if (a === "tf-rf-by") on(() => { readTf(); state._tf.s.raffle_by = ptToggle(state._tf.s.raffle_by || "", el.dataset.val); render(); });
      else if (a === "tf-rf-n") el.onchange = () => { readTf(); const n = +el.value, f = state._tf; f.s.raffle_items = Array.from({ length: n }, (_, i) => (f.s.raffle_items || [])[i] || { text: "", photo: "" }); render(); };
      else if (a === "tf-rf-del") on(() => { readTf(); const i = +el.dataset.val; if (state._tf.s.raffle_items[i]) state._tf.s.raffle_items[i].photo = ""; render(); });
      else if (a === "tf-rf-ph") el.onchange = async () => { const fl = el.files && el.files[0]; if (!fl) return; readTf(); const i = +el.dataset.val, f = state._tf;
        try { toast(t("uploading")); const blob = await shrinkImage(fl, 900, 0.82); const url = await db.uploadPrizePhoto(f.id, blob); f.s.raffle_items[i].photo = url; render(); } catch (e) { err(e); } };
      else if (a === "tf-prz-del") on(() => { readTf(); const i = +el.dataset.val; if (state._tf.s.prizes[i]) state._tf.s.prizes[i].photo = ""; render(); });
      else if (a === "tf-prz-ph") el.onchange = async () => { const fl = el.files && el.files[0]; if (!fl) return; readTf(); const i = +el.dataset.val, f = state._tf;
        try { toast(t("uploading")); const blob = await shrinkImage(fl, 900, 0.82); const url = await db.uploadPrizePhoto(f.id, blob); f.s.prizes[i].photo = url; render(); } catch (e) { err(e); } };
      else if (a === "open-t") on(() => { state.view.t = id; state.view.liveRound = null; state.view.liveTab = "m"; window.scrollTo(0, 0); render(); });
      else if (a === "open-t-tab") on(() => { state.tab = "tournaments"; state.view.t = id; state.view.pid = null; window.scrollTo(0, 0); render(); });
      else if (a === "t-back") on(() => { state.view.t = null; state.view.fix = null; state.view.run = null; state.view.liveRound = null; render(); });
      else if (a === "new-t") on(() => { const nid = uid(); state._tf = { id: nid, isNew: true, name: "", date: today(), format: "americano", courts: 2, status: "scheduled", s: { reg_open: true, slots: 8, approval: true } }; state.view.t = nid; state.view.editT = nid; render(); });
      else if (a === "edit-t") on(() => { state._tf = null; state.view.editT = id; render(); });
      else if (a === "tf-format") on(() => { const f = readTf(), was = f.format; f.format = el.dataset.val; if (f.format === "team_americano" || f.format === "gpo") f.s.pairs = true; else if (was === "team_americano" || was === "gpo") f.s.pairs = false; if (f.format === "sfinal" && was !== "sfinal") { f.s.sf_pre = { sl: f.s.season_league ?? null, slots: f.s.slots ?? null, courts: f.courts ?? null }; f.s.pairs = false; f.s.slots = 8; f.s.season_league = "none"; f.courts = 1; }
        else if (was === "sfinal" && f.format !== "sfinal") { const pr = f.s.sf_pre || {}; f.s.season_league = pr.sl && pr.sl !== "none" ? pr.sl : (f.s.kind ? "none" : "auto"); if (pr.slots) f.s.slots = pr.slots; if (pr.courts) f.courts = pr.courts; delete f.s.sf_pre; } render(); });
      else if (a === "tf-pairs") { el.onchange = () => { readTf(); render(); }; }
      else if (a === "tf-lvsel") { el.onchange = () => { const box = document.getElementById(el.dataset.val === "min" ? "tfMin" : "tfMax"); if (box) box.value = el.value; readTf(); render(); }; }
      else if (a === "tf-cancel") on(() => { const f = state._tf; state._tf = null; state.view.editT = null; if (f && f.isNew) state.view.t = null; render(); });
      else if (a === "tf-save") on(saveTf);
      else if (a === "t-announce") on(async () => { try { await db.announceTournament(id); db.kick(); toast(t("announce_sent")); } catch (e) { toast(/no group/.test(String(e.message)) ? t("no_group_hint") : t("error", { msg: e.message })); } });
      else if (a === "grp-connect" || a === "grp-off") on(async () => { el.disabled = true; try { const r = await db.connectGroup(a === "grp-off" ? "disconnect" : "connect");
          if (a === "grp-off") { state.group = null; toast(t("saved")); } else if (r.ok) { state.group = r.title || "✓"; toast(t("grp_ok")); } else { state.view.grpErr = r.reason || "x"; if (r.bot) state.view.grpBot = r.bot; }
        } catch (e) { err(e); } render(); });
      else if (a === "tf-delete") on(async () => { const f = state._tf; if (!(await ask(t("delete_confirm", { name: f.name })))) return; try { await db.deleteTournament(f.id); state._tf = null; state.view.editT = null; state.view.t = null; await reload(); } catch (e) { err(e); } });
      else if (a === "reg") on(async () => { try { const r = await db.register(id); await reload(); toast(regToast(r)); } catch (e) { toast(regErrMsg(String(e.message || ""))); } });
      else if (a === "reg-team") on(async () => { try { const r = await db.register(id, +el.dataset.team); await reload(); toast(regToast(r)); } catch (e) { toast(regErrMsg(String(e.message || ""))); } });
      else if (a === "partner-open") on(() => { state.view.partnerFor = id; render(); });
      else if (a === "partner-cancel") on(() => { state.view.partnerFor = null; render(); });
      else if (a === "reg-pair") on(async () => { const sel = document.getElementById("partnerSel"); if (!sel || !sel.value) return; try { const r = await db.register(id, null, sel.value); state.view.partnerFor = null; await reload(); toast(regToast(r)); } catch (e) { toast(regErrMsg(String(e.message || ""))); } });
      else if (a === "reg-approve" || a === "reg-reject") on(async () => { try { await db.reviewRegistration(el.dataset.tid, el.dataset.pid, a === "reg-approve" ? "approve" : "reject"); await reload(); toast(a === "reg-approve" ? t("approved_toast") : t("rejected_toast")); } catch (e) { err(e); } });
      else if (a === "unreg") on(async () => { try { await db.unregister(id); await reload(); } catch (e) { err(e); } });
      else if (a === "reg-paid") on(() => { const r = regsOf(el.dataset.tid).find(x => x.playerId === el.dataset.pid); if (!r) return; const v = !r.paid;
        return optimistic(() => { r.paid = v; }, () => db.setRegistration(el.dataset.tid, el.dataset.pid, { paid: v }), () => { r.paid = !v; }); });
      else if (a === "reg-move") on(async () => { const tid = el.dataset.tid, tt = byId(state.tournaments, tid), to = el.dataset.to; let patch = { status: to };
        if (isPairs(tt)) { if (to === "main") { const n = firstFreeTeam(tid, 1); if (n == null) { toast(t("no_free_place")); return; } patch.team_no = n; } else patch.team_no = null; }
        const r = regsOf(tid).find(x => x.playerId === el.dataset.pid); if (!r) return; const was = { status: r.status, team: r.team };
        return optimistic(() => { r.status = patch.status; if ("team_no" in patch) r.team = patch.team_no; }, () => db.setRegistration(tid, el.dataset.pid, patch), () => Object.assign(r, was)); });
      else if (a === "reg-remove") on(async () => { const tid = el.dataset.tid, pid = el.dataset.pid;
        const was = state.registrations.slice(); state.registrations = state.registrations.filter(r => !(r.tournamentId === tid && r.playerId === pid)); render();
        try { await db.removeRegistration(tid, pid); await db.promoteReserve(tid).catch(() => {}); reload(); } catch (e) { state.registrations = was; render(); err(e); } });
      else if (a === "reg-add") on(async () => { const sel = document.getElementById("addRegSel"); if (!sel || !sel.value) return; const ts = document.getElementById("addRegTeam");
        const team = ts ? (ts.value ? +ts.value : null) : null, pid = sel.value, status = ts && !ts.value ? "reserve" : "main";
        // сразу показываем игрока в списке, сохраняем в фоне (раньше ждали сохранение + полную перезагрузку всех данных — отсюда лаг)
        const reg = { tournamentId: id, playerId: pid, status, paid: false, at: new Date().toISOString(), team, approval: "ok", addedBy: null };
        state.registrations = state.registrations.filter(r => !(r.tournamentId === id && r.playerId === pid)).concat([reg]);
        state._addQ = ""; savingN++; saveEpoch++; render();
        const q = document.getElementById("addRegQ"); if (q && !(window.matchMedia && matchMedia("(pointer:coarse)").matches)) q.focus();
        try { await db.addRegistration(id, pid, status, team); }
        catch (e) { state.registrations = state.registrations.filter(r => r !== reg); render(); err(e); }
        finally { savingN--; if (pendingLive && !savingN && !isBusy(document.activeElement)) liveReload(); } });
      else if (a === "reg-q") { el.oninput = () => { state._addQ = el.value; const sel = document.getElementById("addRegSel"); if (sel) sel.innerHTML = addRegOptions(id, el.value); };
        el.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); const b = el.closest(".card") && el.closest(".card").querySelector('[data-act="reg-add"]'); if (b) b.click(); } }; }
      else if (a === "p-edit-contacts") on(() => { state._pf = null; state.view.editP = id; render(); const f = document.getElementById("pfContacts"); if (f) f.scrollIntoView({ block: "start", behavior: "smooth" }); const i = document.getElementById("pfc_phone"); if (i) i.focus({ preventScroll: true }); });
      else if (a === "lv-step") on(() => { keepPf(); const pf = state._pf; pf.level = Math.round((pf.level + +el.dataset.val) * 10) / 10; render(); });
      else if (a === "run-open") on(() => { const tt = byId(state.tournaments, id); state._run = initRun(tt); state.view.run = id; window.scrollTo(0, 0); render(); });
      else if (a === "run-cancel") on(() => { state._run = null; state.view.run = null; render(); });
      else if (a === "run-format") on(() => { const r = readRun(), tt = byId(state.tournaments, r.tid); r.format = el.dataset.val; if (r.format === "gpo") { r.mode = "race"; r.target = 6; } r.teams = buildTeams(tt, runPlayers(tt.id), false); r.touched = false; r.rounds = runDefaultRounds(r, runPlayers(tt.id).length); render(); });
      else if (a === "sf-seed-mv") on(() => { const r = readRun(), [i, d] = el.dataset.val.split(":").map(Number), j = i + d; if (!r.seed || j < 0 || j >= r.seed.length) return; [r.seed[i], r.seed[j]] = [r.seed[j], r.seed[i]]; render(); });
      else if (a === "run-mode") on(() => { const r = readRun(); r.mode = el.dataset.val; if (r.mode === "race" && (r.target == null || r.target > 15)) r.target = 6; if (r.mode === "total" && (r.target == null || r.target < 10)) r.target = 21; render(); });
      else if (a === "run-shuffle") on(() => { const r = readRun(), tt = byId(state.tournaments, r.tid); r.teams = buildTeams(tt, runPlayers(tt.id), true); render(); });
      else if (a === "run-start") on(async () => { el.disabled = true; await startRun(); el.disabled = false; });
      else if (a === "live-tab") on(() => { state.view.liveTab = el.dataset.val; render(); });
      else if (a === "gpo-tab") on(() => { state.view.gpoTab = el.dataset.val; render(); });
      else if (a === "gpo-br") on(() => { state.view.gpoBr = el.dataset.val; render(); });
      else if (a === "run-gsize") on(() => { const r = readRun(); r.gSize = +el.dataset.val; if (r.gUp !== 99 && r.gUp >= r.gSize) r.gUp = r.gSize - 1; render(); });
      else if (a === "run-gup") on(() => { const r = readRun(); r.gUp = +el.dataset.val; render(); });
      else if (a === "live-round") on(() => { state.view.liveRound = +el.dataset.val; render(); if (el.tagName === "BUTTON") { const c = document.querySelector(".rnd-chips"); if (c) c.scrollIntoView({ block: "start", behavior: "smooth" }); else window.scrollTo(0, 0); } });
      else if (a === "live-next") on(async () => { el.disabled = true; await nextRound(id); });
      else if (a === "live-remove") on(() => removeLastRound(id));
      else if (a === "round-add") on(() => { const x = byId(state.tournaments, id); return x && STEP_F.includes(x.format) ? nextRound(id) : addRound(id); });
      else if (a === "round-rebuild") on(() => rebuildRound(id, +el.dataset.val));
      else if (a === "game-edit") on(() => gameEditSheet(el.dataset.gid));
      else if (a === "round-clear") on(() => clearRound(id, +el.dataset.val));
      else if (a === "round-pts") on(() => roundPtsSheet(id, +el.dataset.val));
      else if (a === "sub-open") on(() => subSheet(id));
      else if (a === "round-del") on(() => deleteRound(id, +el.dataset.val));
      else if (a === "live-finish") on(() => finishRun(id));
      else if (a === "live-cancel") on(() => cancelRun(id));
      else if (a === "fix-open") on(() => { state.view.fix = id; state.view.liveTab = "m"; state.view.liveRound = 1; window.scrollTo(0, 0); render(); });
      else if (a === "fix-done") on(() => { state.view.fix = null; state.view.liveRound = null; window.scrollTo(0, 0); render(); });
      else if (a === "s-league") on(() => { state.view.sLeague = el.dataset.val; state.view.sOpen = null; render(); });
      else if (a === "s-open") on(() => { state.view.sOpen = state.view.sOpen === id ? null : id; render(); });
      else if (a === "s-out" || a === "s-back") on(async () => { const lg = el.dataset.val, S = curSeason(), all = JSON.parse(JSON.stringify((state.league || {}).season_out || {}));
        const m = ((all[S.n] = all[S.n] || {})[lg] = all[S.n][lg] || {});
        if (a === "s-out") { if (!(await ask(t(lg === "D" ? "s_out_q_D" : "s_out_q", { name: pname(id), lg })))) return; m[id] = today(); state.view.sOpen = null; }
        else delete m[id];
        await discSave({ season_out: all }); toast(t(a === "s-out" ? "s_out_done" : "s_back_done", { name: pname(id), lg })); });
      else if (a === "st-r") on(() => { const m = { ...(state.view.stR || {}) }; if (el.dataset.val === "") delete m[id]; else m[id] = +el.dataset.val; state.view.stR = m; render(); });
      else if (a === "s-off" || a === "s-on") on(async () => { const S = curSeason(), all = JSON.parse(JSON.stringify((state.league || {}).season_off || {}));
        const m = (all[S.n] = all[S.n] || {});
        if (a === "s-off") { if (!(await ask(t("s_off_q", { name: pname(id), n: S.finalists })))) return; m[id] = today(); state.view.sOpen = null; }
        else delete m[id];
        await discSave({ season_off: all }); toast(t(a === "s-off" ? "s_off_done" : "s_on_done", { name: pname(id) })); });
      else if (a === "s-how") on(() => { state.view.sHow = !state.view.sHow; render(); });
      else if (a === "s-col") on(() => { const k = el.dataset.val === "fin" ? "sColFin" : "sColReg"; state.view[k] = !state.view[k]; render(); });
      else if (a === "elo-how") on(() => { state.view.eloHow = !state.view.eloHow; render(); });
      else if (a === "lbl-toggle") on(() => { state.view.lblOpen = state.view.lblOpen === id ? null : id; render(); });
      else if (a === "lbl-ok") on(() => { const inp = el.parentElement.querySelector("input.lbl-in"); if (inp) inp.blur(); }); // сохранит onchange
      else if (a === "facts-toggle") on(() => { state.view.factsOpen = state.view.factsOpen === id ? null : id; render(); });
      else if (a === "facts-copy") on(async () => { const el2 = document.getElementById("factsText"); const txt = el2 ? el2.innerText : ""; try { await navigator.clipboard.writeText(txt); toast(t("copied")); } catch (e) { toast(t("copy_fail")); } });
      else if (a === "tf-lv") on(() => { const f = readTf(); setLvLetters(f.s, el.dataset.val); render(); });
      else if (a === "toggle-rounds") on(() => { state.view.roundsOpen = state.view.roundsOpen === id ? null : id; render(); });
      else if (a === "toggle-ach") on(() => { state.view.achOpen = state.view.achOpen === id ? null : id; render(); });
      else if (a === "mh-all") on(() => { state.view.mhAll = state.view.mhAll === id ? null : id; render(); });
      else if (a === "lv-group") on(() => { state.view.lvGroup = el.dataset.val; render(); });
      else if (a === "r-active") el.onchange = () => { state.view.rActive = el.checked; try { localStorage.setItem("r_active", el.checked ? "1" : "0"); } catch (e) {} render(); };
      else if (a === "open-profile") on(() => openProfile(id));
      else if (a === "p-back") on(() => { const b = state.view.pBack || "rating"; state.view.pid = null; state.view.editP = null; state.tab = b === "profile" ? "rating" : b; render(); });
      else if (a === "p-edit-bd") on(() => { state._pf = null; state.view.editP = id; render(); const f = document.getElementById("pfBd"); if (f) f.scrollIntoView({ block: "center", behavior: "smooth" }); });
      else if (a === "p-edit") on(() => { state._pf = null; state.view.editP = id; render(); });
      else if (a === "pf-cancel") on(() => { state._pf = null; state.view.editP = null; render(); });
      else if (a === "pf-save") on(() => savePf(id));
      else if (a === "add-home") on(addToHome);
      else if (a === "vis-f") on(() => { state.view.visF = el.dataset.val; render(); });
      else if (a === "vis-refresh") on(() => { state._visits = null; render(); });
      else if (a === "log-refresh") on(() => { state._log = null; render(); });
      else if (a === "log-more") on(() => { if (state._log && state._log.load) { el.disabled = true; state._log.load(true); } });
      else if (a === "open-tg") on(() => { const u = "https://t.me/" + el.dataset.u; try { if (tgApp && tgApp.openTelegramLink && tgApp.initData) { tgApp.openTelegramLink(u); return; } } catch (e) {} window.open(u, "_blank"); });
      else if (a === "field-ok") on(() => { const sc = el.dataset.scope || ""; const inp = el.parentElement && el.parentElement.querySelector("input,textarea"); if (inp) inp.blur();
        if (sc === "ob") { keepOnb(); el.classList.add("done"); setTimeout(() => el.classList.remove("done"), 900); }
        else if (sc.startsWith("pf:")) savePf(sc.slice(3), true); });
      else if (a === "adm-reset") on(async () => { const p = byId(state.players, id); if (!p) return; if (!(await ask(t("reset_confirm", { name: p.name })))) return;
        try { await db.resetPlayer(id); await reload(); toast(t("reset_done", { name: p.name })); } catch (e) { err(e); } });
      else if (a === "pf-photo") on(() => { const f = document.getElementById("pfPhoto"); if (f) f.click(); });
      else if (a === "pf-photo-clear") on(() => { keepPf(); state._pf.avatar = null; render(); });
      else if (a === "pt-save") on(async () => { const g = id => document.getElementById(id), shop = g("ptShop").value.trim(), consult = g("ptConsult").value.trim();
        if ((shop && !httpsOk(shop)) || (consult && !httpsOk(consult))) { toast(t("p_bad_link")); return; }
        try { const st = await db.saveLeagueSettings({ partner: { ...partner(), shop, consult, season: g("ptSeason").checked } }); state.league = st; await db.addLog("Партнёр: ссылки обновлены").catch(() => {}); toast(t("saved")); render(); } catch (e) { err(e); } });
      else if (a === "pt-refresh") on(() => { ptStats = null; render(); });
      else if (a === "rf-toggle") on(() => { state.view.rfOpen = state.view.rfOpen === id ? null : id; render(); });
      else if (a === "rf-run") on(() => runRaffle(id, el, el.dataset.val === undefined || el.dataset.val === "" ? null : +el.dataset.val));
      else if (a === "rf-pick") on(() => { state.view.rfPick = el.dataset.val === "" ? null : id + ":" + el.dataset.val; render(); });
      else if (a === "rf-pick-save") on(async () => { const tt = byId(state.tournaments, id), sel = document.getElementById("rfPickSel"); if (!tt || !sel || !sel.value) return;
        const i = +el.dataset.val, it = rfItems(tt)[i] || {}, raffles = (tt.s.raffles || []).concat([{ winner: sel.value, prize: it.text || "", n: raffleIds(tt).length, at: new Date().toISOString(), item: i, manual: true }]);
        try { await db.saveTournament(tRow(tt, { s: { ...tt.s, raffles } })); tt.s = { ...tt.s, raffles }; state.view.rfPick = null; render(); } catch (e) { err(e); } });
      else if (a === "tt-tab") on(() => { state.view.ttTab = { ...(state.view.ttTab || {}), [id]: el.dataset.val }; render(); });
      else if (a === "rf-del") on(async () => { const tt = byId(state.tournaments, id); if (!tt || !(await ask(t("rf_del_q")))) return; const raffles = (tt.s.raffles || []).filter((_, i) => i !== +el.dataset.val);
        try { await db.saveTournament(tRow(tt, { s: { ...tt.s, raffles } })); tt.s = { ...tt.s, raffles }; render(); } catch (e) { err(e); } });
      else if (a === "split-toggle") on(() => { state.view.splitOpen = state.view.splitOpen === el.dataset.id ? null : el.dataset.id; render(); });
      else if (a === "split-set" || a === "split-fix") on(async () => {
        const tt = byId(state.tournaments, el.dataset.id); if (!tt || !isAdmin()) return;
        const ids = [...new Set(tGamesOf(tt.id).flatMap(g => g.teamA.concat(g.teamB)).concat(regsOf(tt.id).filter(r => r.status === "main").map(r => r.playerId)))];
        const m = { ...(tt.s.season_lg || {}) }; ids.forEach(id => { if (!LEAGUES.includes(m[id])) m[id] = splitLg(tt, id); }); // закрепляем всех, чтобы позже уровень не сдвинул лигу
        if (a === "split-set") m[el.dataset.pid] = el.dataset.val;
        const prev = tt.s.season_lg; tt.s = { ...tt.s, season_lg: m }; render();
        try { await db.saveTournament(tt); toast(t("saved")); } catch (e) { tt.s = { ...tt.s, season_lg: prev }; render(); toast(t("error", { msg: e.message || e })); }
      });
      else if (a === "open-link") on(() => { const u = el.dataset.url;
        if (!/^https?:\/\//i.test(u || "")) return; // только обычные ссылки (не javascript: и т.п.)
        if (el.dataset.pt) db.trackClick(el.dataset.pt, el.dataset.ptw, el.dataset.ptt).catch(() => {});
        const tg = window.Telegram && window.Telegram.WebApp;
        try { if (tg && tg.initData && /^https:\/\/t\.me\//i.test(u) && tg.openTelegramLink) { tg.openTelegramLink(u); return; }
          if (tg && tg.initData && tg.openLink) { tg.openLink(u); return; } } catch (e) {}
        window.open(u, "_blank", "noopener"); });
      else if (a === "copy-nick") on(async () => { const v = el.dataset.val; try { await navigator.clipboard.writeText(v); toast(t("nick_copied", { app: t("src_" + el.dataset.app) })); } catch (e) { toast(v); } });
      else if (a === "logout") on(async () => { await db.signOut(); location.reload(); });
      else if (a === "rv-approve") on(async () => { const inp = document.getElementById("rv_" + id); const lv = inp && inp.value !== "" ? +inp.value : null; try { await db.reviewLevel(id, "approve", lv); await reload(); toast(t("saved")); } catch (e) { err(e); } });
      else if (a === "rv-quiz") on(async () => { try { await db.reviewLevel(id, "quiz"); await reload(); toast(t("saved")); } catch (e) { err(e); } });
      else if (a === "adm-tab") on(() => { state.view.adm = el.dataset.val; render(); });
      else if (a === "disc-tag") el.onchange = () => discSave({ disc_tag: el.checked });
      else if (a === "disc-filter") on(() => { state.view.discAll = !!el.dataset.val; render(); });
      else if (a === "disc-used") el.onchange = () => { const k = el.dataset.val, u = { ...((state.league || {}).disc_used || {}) }; if (el.checked) u[k] = today(); else delete u[k]; discSave({ disc_used: u }); };
      else if (a === "disc-del") on(async () => { const k = el.dataset.val, L = state.league || {}; if (!(await ask(t("disc_del_q")))) return;
        const man = (L.disc_manual || []).filter(m => m.k !== k), u = { ...(L.disc_used || {}) }; delete u[k];
        await discSave(man.length !== (L.disc_manual || []).length ? { disc_manual: man, disc_used: u } : { disc_hidden: [...new Set([...(L.disc_hidden || []), k])], disc_used: u }); });
      else if (a === "disc-add") on(() => { state.view.discAdd = !!el.dataset.val; render(); });
      else if (a === "disc-add-save") on(async () => { const g = id => document.getElementById(id), pid = g("discP").value; if (!pid) return toast(t("disc_pick_p"));
        const m = { k: "m_" + Math.random().toString(36).slice(2, 9), pid, tid: g("discT").value || null, note: g("discN").value.replace(/\s+/g, " ").trim().slice(0, 80), at: today() };
        state.view.discAdd = false; await discSave({ disc_manual: [...((state.league || {}).disc_manual || []), m] }); });
      else if (a === "adm-confirm") on(() => { const p = byId(state.players, id); if (!p) return; const v = !p.confirmed;
        return optimistic(() => { p.confirmed = v; }, async () => { await db.updatePlayer(id, { confirmed: v }); db.addLog((v ? "Подтвердил Эло: " : "Снял подтверждение: ") + p.name).catch(() => {}); }, () => { p.confirmed = !v; }); });
      else if (a === "adm-active") on(() => { const p = byId(state.players, id); if (!p) return; const v = !p.active;
        return optimistic(() => { p.active = v; }, () => db.updatePlayer(id, { active: v }), () => { p.active = !v; }); });
      else if (a === "adm-level") el.onchange = () => { const p = byId(state.players, id); if (!p) return; const lv = el.value === "" ? null : +el.value;
        const patch = { level: lv, eloStart: levelElo(lv), levelStatus: lv == null ? p.levelStatus : "ok" }, was = { level: p.level, eloStart: p.eloStart, levelStatus: p.levelStatus };
        optimistic(() => Object.assign(p, patch), async () => { await db.updatePlayer(id, patch); db.addLog(`Уровень ${p.name}: ${was.level} → ${lv}`).catch(() => {}); }, () => Object.assign(p, was)); };
      else if (a === "adm-lbl" || a === "adm-elo-now") { el.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } };
        el.onchange = async () => { try { const ch = a === "adm-lbl" ? await setLabel(id, el.value) : await setEloNow(id, el.value); if (!ch) return; toast(t("saved")); liveReload(); } catch (e) { err(e); } }; }
      else if (a === "adm-elo") el.onchange = () => { const p = byId(state.players, id); const v = +el.value; if (!p || !v) return; const was = p.eloStart;
        optimistic(() => { p.eloStart = v; }, async () => { await db.updatePlayer(id, { eloStart: v }); db.addLog(`Стартовое Эло ${p.name}: ${was} → ${v}`).catch(() => {}); }, () => { p.eloStart = was; }); };
      else if (a === "set-role") el.onchange = async () => { try { await db.setMemberRole(id, el.value); const m = state._members.find(x => x.userId === id); if (m) m.role = el.value; toast(t("saved")); } catch (e) { err(e); } };
    });
    ["ob", "pf"].forEach(pr => ["D", "M", "Y"].forEach(k => { const el = document.getElementById(pr + "Bd" + k); if (!el) return;
      el.onchange = () => { const b = readBdSel(pr); if (pr === "ob" && state._onb) state._onb.bd = b; if (pr === "pf" && state._pf) state._pf.bd = b; const f = document.getElementById(pr + "Bd"); if (f && pr === "pf") f.classList.toggle("need", !bdValue(b)); }; }));
    const keepOnb = () => { const n = document.getElementById("obName"), l = document.getElementById("obLevel"), i = document.getElementById("obIg"), k = document.getElementById("obNick"); if (n) state._onb.name = n.value; if (l) state._onb.level = l.value; if (i) state._onb.ig = i.value; if (k) state._onb.nick = k.value; };
    // ввод в анкете: страницу не перерисовываем (иначе курсор прыгает в начало) — обновляем только превью и кнопку
    ["obName", "obLevel", "obIg", "obNick"].forEach(id => { const el = document.getElementById(id); if (el) el.oninput = () => {
      if (el.classList.contains("dec-in")) decFix(el);
      keepOnb(); const d = state._onb, lv = toRaketo(d.source, d.level), ok = lv != null && lv >= 0 && lv <= 7;
      const pv = v.querySelector(".ob-preview");
      if (pv && id === "obLevel") { pv.classList.toggle("dim", !ok); pv.innerHTML = `${levelBadge(ok ? lv : null, "big")}<div><div class="tiny">${d.source === "raketo" ? "" : t("as_raketo") + " · "}${t("letter")} · ${t("start_elo")}</div><div class="ob-elo">${ok ? (d.source === "raketo" ? "" : fmtLv(lv) + " · ") + letter(lv) + " · " + levelElo(lv) : "—"}</div></div>`; }
      const b = v.querySelector('[data-act="ob-save"]'); if (b) b.disabled = d.name.trim().length < 2 || !ok || (d.source !== "quiz" && !(d.nick || "").trim());
    }; });
    const keepPf = () => { const n = document.getElementById("pfName"), b = document.getElementById("pfBio"), ee = document.getElementById("pfElo"), ll = document.getElementById("pfLbl"); if (state._pf && n) { state._pf.name = n.value; state._pf.bio = b.value; if (ee) { state._pf.elo = ee.value; state._pf.lbl = ll.value; } CONTACTS.forEach(([k]) => { const el = document.getElementById("pfc_" + k); if (el) state._pf.c[k] = el.value; }); } };
    // дробные поля — обычный текст с цифровой клавиатурой: в Telegram на Android/iPhone поле type=number не принимает точку
    // (или запятую), если в системе другой десятичный разделитель. Запятую превращаем в точку, лишнее убираем.
    G.bindInputs(v);
    v.querySelectorAll("input.dec-in").forEach(inp => inp.addEventListener("input", () => decFix(inp), true));
    v.querySelectorAll("input.lbl-in").forEach(inp => { inp.onchange = () => saveLabel(inp); inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } }; });
    v.querySelectorAll(".ok-wrap input").forEach(inp => { inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); const b = inp.parentElement.querySelector(".ok-btn"); if (b) b.click(); } }; });
    const pfPhoto = document.getElementById("pfPhoto"); if (pfPhoto) pfPhoto.onchange = async () => { const f = pfPhoto.files && pfPhoto.files[0]; if (!f) return; try { keepPf(); state._pf.avatar = await readAvatarFile(f); render(); } catch (e) { err(e); } };
    const lq = document.getElementById("logQ"); if (lq) { lq.value = state._logQ || ""; const f = () => { const v = (state._logQ = lq.value).trim().toLowerCase(); document.querySelectorAll("#logList .log-row").forEach(r => { r.style.display = !v || r.dataset.s.includes(v) ? "" : "none"; }); document.querySelectorAll("#logList .log-day").forEach(h => { let n = h.nextElementSibling, any = false; while (n && !n.classList.contains("log-day")) { if (n.style.display !== "none") any = true; n = n.nextElementSibling; } h.style.display = any ? "" : "none"; }); }; lq.oninput = f; if (lq.value) f(); }
    const q = document.getElementById("admQ"); if (q) q.oninput = () => { state.view.q = q.value; render(); const e2 = document.getElementById("admQ"); e2.focus(); e2.setSelectionRange(e2.value.length, e2.value.length); };
    const ls = document.getElementById("langSel"); if (ls) ls.onchange = () => { setLang(ls.value); document.documentElement.lang = ls.value; render(); };
    // счёт: при «сумме очков» второе число подставляется само; сохраняем, когда поле теряет фокус или Enter
    v.querySelectorAll("input.sc-in").forEach(inp => {
      const box = inp.closest(".match"), other = () => box.querySelector(`input.sc-in[data-side="${inp.dataset.side === "A" ? "B" : "A"}"]`);
      inp.dataset.prev = inp.value;
      inp.oninput = e => { const g = byId(state.games, inp.dataset.gid), tt = g && byId(state.tournaments, g.tournamentId);
        const tgt = g && tt ? rTarget(tt, g) : null, prev = inp.dataset.prev || ""; inp.dataset.prev = inp.value;
        // стирание (Backspace) не подставляет второе число: иначе 14 → 1 сразу ставило 20 и так по кругу
        const del = (e && e.inputType ? e.inputType.startsWith("delete") : false) || inp.value.length < prev.length;
        delete inp.dataset.auto; markOk(box, false, true); if (!g || !sumMode(tt, g) || !tgt) return; const o = other();
        if (del || inp.value === "") { if (o.dataset.auto) { o.value = ""; delete o.dataset.auto; o.dataset.prev = ""; } return; }
        if (o.value === "" || o.dataset.auto) { const val = tgt - Math.round(+inp.value); if (val >= 0) { o.value = val; o.dataset.auto = "1"; o.dataset.prev = String(val); } else if (o.dataset.auto) { o.value = ""; delete o.dataset.auto; } } };
      // переход между полями одного матча ничего не сохраняет (иначе уходит промежуточный счёт вроде автоподставленного 12:7);
      // ушли из матча — проверка в focusout ниже, ✓/Enter — явное сохранение
      inp.onchange = () => setTimeout(() => { if (document.activeElement === inp) saveScoreFrom(box); }, 0);
      inp.onfocus = () => { if (!isDesk() || inp.dataset.nosel) return; const v0 = inp.value; try { inp.select(); } catch (e) {} setTimeout(() => { if (document.activeElement === inp && inp.value === v0) try { inp.select(); } catch (e) {} }, 0); }; // на компьютере новое число сразу заменяет старое
      inp.onwheel = e => { if (document.activeElement === inp) e.preventDefault(); }; // тачпад Mac не крутит счёт
      const ok = box.querySelector(".sc-ok");
      if (!box.dataset.foBound) { box.dataset.foBound = "1"; // ушли из матча совсем (другое поле, Enter, тап мимо) — проверяем счёт как по ✓
        box.addEventListener("focusout", e => { if (e.relatedTarget && box.contains(e.relatedTarget)) return;
          setTimeout(() => { if (!box.isConnected || box.contains(document.activeElement)) return; const k = box.querySelector(".sc-ok"), ins = [...box.querySelectorAll("input.sc-in")]; if (k && k.classList.contains("dirty") && ins.every(x => x.value !== "")) saveScoreFrom(box, true); }, 0); }); }
      if (ok && !ok.dataset.bound) { ok.dataset.bound = "1"; ok.onpointerdown = e => e.preventDefault(); // фокус не уходит, пока не прочитали обе цифры
        ok.onclick = async () => { if (!(await saveScoreFrom(box, true))) return; const ae = document.activeElement; if (ae && box.contains(ae) && ae.blur) ae.blur(); }; }
      inp.onkeydown = async e => { if (e.key !== "Enter") return; e.preventDefault();
        if ([...box.querySelectorAll("input.sc-in")].every(x => x.value !== "") && !(await saveScoreFrom(box, true))) return;
        const all = [...v.querySelectorAll("input.sc-in")].filter(x => x.isConnected), i = all.indexOf(inp);
        const nx = all.slice(i + 1).find(x => x.value === "" && x.dataset.side === "A") || all.slice(i + 1).find(x => x.value === ""); if (nx) nx.focus(); else inp.blur(); };
    });
    ["runCourtNums", "runCourts", "runRounds", "runTarget"].forEach(id => { const el = document.getElementById(id); if (el) el.onchange = () => { const r = readRun(); if ((id === "runCourts" || id === "runCourtNums") && !r.touched) { const tt = byId(state.tournaments, r.tid); r.rounds = runDefaultRounds(r, runPlayers(tt.id).length); } render(); }; });
    ["tfName","tfDate","tfTime","tfTimeEnd","tfPlace","tfPlaceSel","tfCourtNums","tfCourts","tfSlots","tfPrice","tfMin","tfMax","tfContact","tfNote"].forEach(id => { const el = document.getElementById(id); if (el) el.onchange = () => { readTf(); if (id === "tfMin" || id === "tfMax" || id === "tfCourtNums" || id === "tfPlaceSel" || id === "tfTime") render(); }; });
  }
  document.querySelectorAll("nav.tabs button").forEach(b => b.onclick = () => { state.tab = b.dataset.tab; state.view.t = null; state.view.editT = null; state.view.run = null; state.view.fix = null; state.view.pid = null; state.view.editP = null; state.view.g = null; state.view.gNew = null; state.view.gs = null; window.scrollTo(0, 0); render(); });
  const hb = homeBtnEl(); if (hb) { hb.onclick = addToHome; hb.title = t("home_add_long"); const hl = hb.querySelector(".home-lbl"); if (hl) hl.textContent = t("home_btn"); }
  const lo = document.getElementById("logoutBtn"); if (lo) lo.onclick = async () => { await db.signOut(); location.reload(); };
  // тема: тёмная по умолчанию (при каждом открытии), светлая — переключателем в шапке
  const setTheme = th => { if (th === "light") document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = th === "light" ? "#F2EBE3" : "#0A0A0B";
    const b = document.getElementById("themeBtn"); if (b) { b.setAttribute("aria-checked", th === "light" ? "true" : "false"); b.title = t(th === "light" ? "theme_dark" : "theme_light"); }
    try { const tg = window.Telegram && window.Telegram.WebApp; if (tg && tg.setHeaderColor) { tg.setHeaderColor(th === "light" ? "#F2EBE3" : "#0A0A0B"); tg.setBackgroundColor && tg.setBackgroundColor(th === "light" ? "#F2EBE3" : "#0A0A0B"); } } catch (e) {} };
  setTheme("dark"); // всегда открываемся тёмными; светлая — только на этот раз, по кнопке
  const thb = document.getElementById("themeBtn"); if (thb) thb.onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
  const who = document.getElementById("whoami"); if (who) who.textContent = (myPlayer() && myPlayer().name) || U.name || "";
  document.documentElement.lang = getLang();
  const scrollField = el => { if (!isField(el)) return; const vv = window.visualViewport, h = vv ? vv.height : window.innerHeight, r = el.getBoundingClientRect();
    if (r.bottom > h - 24 || r.top < 70) window.scrollBy({ top: r.top - h * 0.3, behavior: "smooth" }); };
  let kbTimer;
  document.addEventListener("focusin", e => { if (!isField(e.target)) return; document.body.classList.add("kb"); clearTimeout(kbTimer); kbTimer = setTimeout(() => scrollField(e.target), 320); });
  document.addEventListener("focusout", () => setTimeout(() => { const ae = document.activeElement; if (!isField(ae)) document.body.classList.remove("kb");
    if (isBusy(ae)) return; // фокус перешёл в другое поле или список — ждём дальше
    if (pendingLive) liveReload(); else if (pendingRender) { pendingRender = false; render(); } }, 150));
  if (window.visualViewport) window.visualViewport.addEventListener("resize", () => { clearTimeout(kbTimer); kbTimer = setTimeout(() => scrollField(document.activeElement), 120); });
  // группа для анонсов (название — для переключателя «анонс у групу»)
  state.group = null; db.leagueGroup().then(v => { if (v !== state.group) { state.group = v || null; if (!isBusy(document.activeElement)) render(); else pendingRender = true; } });
  // ссылка из бота: ?g=<id> (личка, кнопка web_app) или startapp=g_<id> (кнопка в группе) — сразу открыть игру
  try { const sp = tgApp && tgApp.initDataUnsafe && tgApp.initDataUnsafe.start_param, gq = new URLSearchParams(location.search).get("g") || (sp && /^g_/.test(sp) ? sp.slice(2) : null); const gt = gq && byId(state.tournaments, gq);
    if (gt && isGameT(gt)) { state.tab = "games"; if (gt.s.kind === "ftour") state.view.t = gt.id; else state.view.g = gt.id; } } catch (e) {}
  render(); window.__048ok = true;
})();
