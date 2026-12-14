// Вход и загрузка лиги до старта интерфейса.
// Порядок: Telegram (если открыто как Mini App) → сохранённая сессия → экран входа (Google / email).
// Если аккаунт есть, но в лиге человека нет — экран с кодом приглашения.
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const view = () => document.getElementById("view");

function screen(html) { view().innerHTML = `<div class="card" style="margin-top:24px;">${html}</div>`; }

function loginScreen(db) {
  return new Promise(resolve => {
    screen(`
      <h2>Вход</h2>
      <p class="tiny" style="margin:6px 0 14px;">Из Telegram вход происходит сам. В браузере — через Google или ссылку на почту.</p>
      <button class="btn primary block" id="btnGoogle">Войти через Google</button>
      <div class="row" style="gap:8px;margin-top:12px;">
        <input type="email" id="emailInp" placeholder="email" style="flex:1;">
        <button class="btn" id="btnEmail">Прислать ссылку</button>
      </div>
      <p class="tiny" id="authMsg" style="margin:10px 0 0;"></p>`);
    const msg = t => { document.getElementById("authMsg").textContent = t; };
    document.getElementById("btnGoogle").onclick = async () => { try { await db.signInGoogle(); } catch (e) { msg("Google: " + e.message); } };
    document.getElementById("btnEmail").onclick = async () => {
      const email = document.getElementById("emailInp").value.trim(); if (!email) return;
      try { await db.signInEmail(email); msg("Ссылка отправлена на " + email + " — открой её на этом же устройстве."); } catch (e) { msg("Email: " + e.message); }
    };
    db.sb.auth.onAuthStateChange((_ev, s) => { if (s) resolve(s); });
  });
}

function inviteScreen(db, user) {
  return new Promise(resolve => {
    screen(`
      <h2>Код приглашения</h2>
      <p class="tiny" style="margin:6px 0 14px;">Вы вошли как ${esc(user.name || "")}, но ещё не в лиге. Введите код, который дал организатор.</p>
      <div class="row" style="gap:8px;">
        <input type="text" id="codeInp" placeholder="код" style="flex:1;">
        <button class="btn primary" id="btnJoin">Войти в лигу</button>
      </div>
      <p class="tiny" id="joinMsg" style="margin:10px 0 0;"></p>
      <button class="btn ghost sm" id="btnOut" style="margin-top:10px;">Выйти из аккаунта</button>`);
    document.getElementById("btnJoin").onclick = async () => {
      try { await db.joinLeague(document.getElementById("codeInp").value.trim()); resolve(); }
      catch (e) { document.getElementById("joinMsg").textContent = "Код не подошёл"; }
    };
    document.getElementById("btnOut").onclick = async () => { await db.signOut(); location.reload(); };
  });
}

// Кэш последних данных на устройстве: приложение открывается сразу, а свежие данные подтягиваются следом.
const CACHE_KEY = () => "fr_cache_v1:" + location.pathname;
export function saveCache(tgId, user, data) {
  if (!tgId || !user || !data) return;
  try { localStorage.setItem(CACHE_KEY(), JSON.stringify({ tgId, user, data, at: Date.now() })); } catch (e) {}
}
function readCache(tgId) {
  try { const c = JSON.parse(localStorage.getItem(CACHE_KEY()) || "null");
    if (c && c.tgId === tgId && c.user && c.user.role && c.data && Date.now() - c.at < 14 * 864e5) return c; } catch (e) {}
  return null;
}

export async function bootstrap(db) {
  const tg = window.Telegram && window.Telegram.WebApp;
  const tgUser = tg && tg.initData && tg.initDataUnsafe && tg.initDataUnsafe.user, tgId = tgUser ? tgUser.id : null;
  if (tg && tg.initData) {
    try { tg.ready(); tg.expand(); } catch (e) {}
    // свайп вниз по странице не должен сворачивать мини-приложение — пусть он просто листает интерфейс
    try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) {}
  }
  // полный путь: вход → профиль и членство → данные (данные грузятся параллельно с проверкой профиля)
  const full = async (quiet) => {
    if (tg && tg.initData) {
      // уже есть живая сессия этого же Telegram-аккаунта — не ждём вход заново, обновляем его в фоне
      const s0 = await db.session().catch(() => null);
      const same = s0 && tgId && s0.user && s0.user.email === `tg${tgId}@telegram.local`;
      if (same) db.signInTelegram(tg.initData).catch(() => {});
      else { try { await db.signInTelegram(tg.initData); }
        catch (e) { if (!quiet) screen(`<h3>Не удалось войти через Telegram</h3><p class="tiny">${esc(e.message)}</p><p class="tiny">Попробуйте открыть приложение заново из бота.</p>`); throw e; } }
    }
    let s = await db.session();
    if (!s) { if (quiet) return null; s = await loginScreen(db); }
    const dataP = db.loadAll().catch(() => null);
    let [user] = await Promise.all([db.me(), db.ensureProfile()]);
    let joined = false;
    if (!user || !user.role) { if (quiet) return null; while (!user || !user.role) { await inviteScreen(db, user || {}); user = await db.me(); } joined = true; }
    const data = (!joined && (await dataP)) || await db.loadAll(); // только что вступил — до этого данные лиги были закрыты
    saveCache(tgId, user, data);
    return { user, data };
  };
  const cached = tgId ? readCache(tgId) : null;
  if (cached) return { user: cached.user, data: cached.data, tgId, fresh: full(true).catch(e => { console.error(e); return null; }) };
  screen(`<p class="tiny">Загрузка…</p>`);
  const r = await full();
  return { ...r, tgId, fresh: null };
}
