/* A Jornada — service worker.
   O painel abre PDFs e imagens pelo endereço "/_blob/<id>". Aqui esse endereço é atendido
   buscando o arquivo no Storage do seu Supabase, com o login de quem está usando. */
let AUTH = null;
self.addEventListener("install", () => self.skipWaiting());
/* ao ativar, apaga as cópias antigas (a v1 guardava imagens sem olhar a versão ?v= e mostrava figuras velhas) */
self.addEventListener("activate", e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith("jx-shell-") && k !== SHELL) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener("message", e => { const d = e.data || {}; if (d.t === "auth" && d.token) AUTH = d; });

async function askAuth() {
  const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of cs) {
    const r = await new Promise(ok => {
      const ch = new MessageChannel(); ch.port1.onmessage = ev => ok(ev.data);
      try { c.postMessage({ t: "need-auth" }, [ch.port2]); } catch (e) { ok(null); }
      setTimeout(() => ok(null), 2000);
    });
    if (r && r.token) { AUTH = r; return true; }
  }
  return false;
}

async function blob(req, id) {
  if (!AUTH) await askAuth();
  for (let k = 0; k < 2; k++) {
    if (!AUTH) return new Response("Entre na sua conta para ver este arquivo.", { status: 401 });
    const h = new Headers({ Authorization: "Bearer " + AUTH.token, apikey: AUTH.key });
    const range = req.headers.get("range"); if (range) h.set("range", range);
    const url = AUTH.url + "/storage/v1/object/authenticated/arquivos/" + AUTH.uid + "/" + id;
    const r = await fetch(url, { method: req.method === "HEAD" ? "HEAD" : "GET", headers: h });
    if ((r.status === 400 || r.status === 401 || r.status === 403) && k === 0) { AUTH = null; await askAuth(); continue; }
    return r;
  }
}

/* Abertura rápida: o app (a página e os arquivos dela) fica guardado no aparelho e abre na hora;
   em segundo plano a versão nova é baixada, e a própria página avisa "Há uma versão nova" para atualizar. */
const SHELL = "jx-shell-v5";
const SHELL_OK = p => p === "/" || p === "/index.html" || /^\/(claude-shim|config|est-jornada|fzstd|jszip\.min|tec-cadernos)\.js$/.test(p) || /\.(png|svg|webp|woff2?)$/.test(p);
async function swr(e) {
  const c = await caches.open(SHELL), req = e.request, key = new URL(req.url).pathname === "/" ? "/index.html" : req;
  const hit = await c.match(key, { ignoreSearch: key === "/index.html" || new URL(req.url).pathname === "/index.html" });
  const net = fetch(req).then(r => { if (r && r.ok && r.type === "basic") c.put(key, r.clone()); return r; }).catch(() => null);
  if (hit) { e.waitUntil(net); return hit; }
  return (await net) || new Response("Sem conexão.", { status: 503 });
}
/* HTML é network-first: publicar um index.html novo aparece na próxima abertura, sem depender
   de recarregar duas vezes nem do aviso de versão. Sem rede (ou rede lenta demais), cai no cache.
   Os dados do aluno não ficam neste cache (ficam na conta/localStorage), então nada se perde. */
async function htmlFirst(e) {
  const c = await caches.open(SHELL), req = e.request;
  const net = fetch(req, { cache: "no-cache" }).then(r => { if (r && r.ok && r.type === "basic") c.put("/index.html", r.clone()); return r; }).catch(() => null);
  const slow = new Promise(ok => setTimeout(() => ok(null), 3500));
  const r = await Promise.race([net, slow]);
  if (r) return r;
  const hit = await c.match("/index.html", { ignoreSearch: true });
  if (hit) { e.waitUntil(net); return hit; }
  return (await net) || new Response("Sem conexão.", { status: 503 });
}
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== self.location.origin) return;
  const m = u.pathname.match(/^\/_blob\/([0-9a-f]{32})/i);
  if (m) { e.respondWith(blob(e.request, m[1].toLowerCase())); return; }
  if (e.request.method !== "GET") return;
  if (u.search.includes("v=")) return; /* ?v=... é pedido explícito da versão nova: rede direta */
  const nav = e.request.mode === "navigate" && (u.pathname === "/" || u.pathname === "/index.html");
  if (nav || u.pathname === "/index.html") { e.respondWith(htmlFirst(e)); return; }
  if (SHELL_OK(u.pathname)) e.respondWith(swr(e));
});
/* Lembretes: um toque na notificação abre (ou traz para frente) o app na tela certa */
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/#meta";
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of cs) { if ("focus" in c) { try { await c.navigate(url); } catch (x) {} return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
