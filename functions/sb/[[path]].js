// Прокси к Supabase на нашем домене: /sb/* → https://<проект>.supabase.co/*
// Зачем: у мобильных операторов домен *.supabase.co иногда не открывается (DNS), а наш домен — открывается,
// раз уж загрузилась сама страница. Ничего не хранит и не меняет — просто пересылает запрос и ответ.
const UPSTREAM = "https://unuisrosuztjtpdcchin.supabase.co";

export async function onRequest({ request }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/sb(?=\/|$)/, "") || "/";
  // пропускаем только API Supabase — прокси не должен становиться «открытым» для чего угодно
  if (!/^\/(rest|auth|storage|functions|realtime|graphql)\/v1(\/|$)/.test(path)) return new Response("not found", { status: 404 });
  const headers = new Headers(request.headers);
  ["host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-forwarded-proto", "x-real-ip"].forEach(h => headers.delete(h));
  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  let resp;
  try { resp = await fetch(UPSTREAM + path + url.search, init); }
  catch (e) { return new Response(JSON.stringify({ message: "proxy upstream error" }), { status: 502, headers: { "content-type": "application/json", "x-048-proxy": "1" } }); }
  if (resp.status === 101) return resp; // websocket (realtime) — отдаём как есть
  const out = new Response(resp.body, resp);
  out.headers.set("x-048-proxy", "1");
  return out;
}
