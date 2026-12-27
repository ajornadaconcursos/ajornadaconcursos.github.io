/* Base dos testes de ponta a ponta da A Jornada.
   - Sobe o site desta pasta num servidor local (nada é publicado).
   - Troca o Supabase por um falso em memória (supabase-falso.js) e a IA por respostas controladas.
   - Cada "aluno" é um navegador separado, com conta de teste própria. */
const fs = require("fs"), path = require("path"), http = require("http");
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const ROOT = process.env.SITE_ROOT ? path.resolve(process.env.SITE_ROOT) : path.resolve(__dirname, "..", "..");
const FAKE = fs.readFileSync(path.join(__dirname, "supabase-falso.js"), "utf8");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg", ".mp4": "video/mp4", ".pdf": "application/pdf" };

function servidor(port) {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
      const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("404"); }
      res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache" }); fs.createReadStream(f).pipe(res);
    }).listen(port, () => ok(s));
  });
}

/* Banco falso: guarda usuários, a tabela docs e os arquivos, como o Supabase faria */
function banco() {
  const B = { users: {}, tables: { docs: [], perfis: [], config_app: [], comparativo: [], gestao_lanc: [] }, files: {}, perfil: {}, log: [] };
  const likeRe = v => new RegExp("^" + String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$");
  const pick = (r, cols) => { if (!cols || cols === "*") return { ...r }; const o = {}; cols.split(",").map(c => c.trim()).forEach(c => o[c] = r[c]); return o; };
  B.op = (op, a) => {
    if (op === "signUp" || op === "signIn") {
      const e = String(a.email || "").toLowerCase();
      if (op === "signUp") { if (B.users[e]) return { data: {}, error: { message: "User already registered" } };
        B.users[e] = { id: "00000000-0000-4000-8000-" + String(Object.keys(B.users).length + 1).padStart(12, "0"), email: e, pw: a.password, created_at: new Date().toISOString(), user_metadata: (a.options && a.options.data) || {} };
        B.perfil[B.users[e].id] = { plano: "", teste_ate: new Date(Date.now() + 7 * 864e5).toISOString(), aceite_versao: "" }; }
      const u = B.users[e]; if (!u || u.pw !== a.password) return { data: {}, error: { message: "Invalid login credentials" } };
      const user = { id: u.id, email: u.email, created_at: u.created_at, user_metadata: u.user_metadata };
      return { data: { user, session: { access_token: "tok-" + u.id, refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 36e5, user } }, error: null };
    }
    if (op === "user") { const u = Object.values(B.users).find(x => x.id === a.id); return u ? { id: u.id, email: u.email, created_at: u.created_at, user_metadata: u.user_metadata } : null; }
    if (op === "updateUser") { const u = Object.values(B.users).find(x => x.id === a.id); if (u) { if (a.o.data) Object.assign(u.user_metadata, a.o.data); if (a.o.password) u.pw = a.o.password; } return { data: { user: u }, error: null }; }
    if (op === "rpc") {
      const P = B.perfil[a.uid] || {};
      if (a.n === "meu_acesso") return { data: { ...P }, error: null };
      if (a.n === "aceitar_termos") { P.aceite_versao = a.a.versao; return { data: null, error: null }; }
      return { data: {}, error: null };
    }
    if (op === "up") { B.files[a.path] = a; return { data: { path: a.path }, error: null }; }
    if (op === "rm") { a.paths.forEach(p => delete B.files[p]); return { data: [], error: null }; }
    if (op === "ls") { return { data: Object.keys(B.files).filter(p => p.startsWith(a.dir + "/")).map(p => ({ name: p.slice(a.dir.length + 1) })), error: null }; }
    if (op === "q") {
      const T = B.tables[a.table] || (B.tables[a.table] = []);
      const mine = r => a.table !== "docs" || r.user_id === a.uid;
      const hit = r => mine(r) && a.f.every(([k, c, v]) => k === "eq" ? r[c] === v : k === "in" ? v.includes(r[c]) : likeRe(v).test(r[c]));
      if (a.op === "upsert" || a.op === "insert") { for (const row of a.rows) { const r = { ...row }; if (a.table === "docs") r.user_id = a.uid;
          const keys = ((a.opts && a.opts.onConflict) || (a.table === "docs" ? "user_id,path" : "user_id")).split(",");
          const i = a.op === "upsert" ? T.findIndex(x => keys.every(k => x[k] === r[k])) : -1; if (i >= 0) T[i] = { ...T[i], ...r }; else T.push(r); }
        B.log.push(["grava", a.table, a.rows.length]); return { data: null, error: null }; }
      if (a.op === "delete") { const n = T.length; B.tables[a.table] = T.filter(r => !hit(r)); return { data: null, error: null, count: n - B.tables[a.table].length }; }
      if (a.op === "update") { const L = T.filter(hit); L.forEach(r => Object.assign(r, a.patch)); return { data: a.ret ? L.map(r => pick(r, a.ret)) : null, error: null }; }
      let rs = T.filter(hit); if (a.ord) rs.sort((x, y) => (x[a.ord[0]] < y[a.ord[0]] ? -1 : x[a.ord[0]] > y[a.ord[0]] ? 1 : 0) * (a.ord[1] ? 1 : -1));
      if (a.rng) rs = rs.slice(a.rng[0], a.rng[1] + 1);
      rs = rs.map(r => pick(r, a.cols));
      return { data: a.single ? (rs[0] || null) : rs, error: null };
    }
    return { data: null, error: { message: "op desconhecida " + op } };
  };
  return B;
}

function leiTeste() {
  const t = ["LEI DE TESTE, DE 1º DE JANEIRO DE 2000", "Dispõe sobre o sistema tributário de teste.", "TÍTULO I", "Disposições Gerais"];
  for (let i = 1; i <= 120; i++) {
    if (i % 30 === 1) t.push("CAPÍTULO " + "IV".slice(0, 1) + Math.ceil(i / 30), i < 60 ? "Do Tributo e suas Espécies" : "Da Competência Tributária");
    t.push(`Art. ${i}${i < 10 ? "º" : "."} Tributo de teste número ${i} é prestação pecuniária compulsória, instituída em lei e cobrada mediante atividade administrativa plenamente vinculada, no prazo de ${i + 4} dias.`);
    if (i % 3 === 0) t.push(`§ 1º O prazo do art. ${i} conta da notificação do sujeito passivo.`, `§ 2º Salvo disposição em contrário, aplica-se o art. ${Math.max(1, i - 1)}.`);
    if (i % 4 === 0) t.push("I - impostos;", "II - taxas;", "III - contribuições de melhoria.");
  }
  return t.join("\n");
}
/* IA controlada: "ok" (responde rápido com texto genérico), "lenta" (demora), "muda" (nunca responde), "erro" (500), "desligada" (sem chave) */
function ia(ctrl) {
  return async route => {
    const req = route.request(); let body = {}; try { body = JSON.parse(req.postData() || "{}"); } catch (e) { }
    ctrl.pedidos.push(body); const m = ctrl.modo;
    if (m === "muda") return; /* nunca responde */
    if (m === "lenta") await new Promise(r => setTimeout(r, ctrl.atraso || 25000));
    if (m === "erro") return route.fulfill({ status: 500, body: JSON.stringify({ error: "falha simulada" }) });
    if (m === "desligada") return route.fulfill({ status: 500, body: "ANTHROPIC_API_KEY ausente" });
    /* lei seca: o servidor baixa a lei do Planalto; aqui devolve uma lei de teste com a mesma forma (artigos, parágrafos e incisos) */
    if (body.mode === "lei_texto") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ titulo: "Lei de teste (formato do Planalto)", url: body.url, texto: leiTeste() }) });
    const txt = ctrl.responder ? ctrl.responder(body) : "Resposta de teste.";
    if (body.stream) {
      const ev = o => "data: " + JSON.stringify(o) + "\n\n";
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: ev({ type: "content_block_delta", delta: { type: "text_delta", text: txt } }) + ev({ type: "message_delta", delta: { stop_reason: "end_turn" } }) });
    }
    if (body.mode || body.acao || body.op) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ctrl.funcao ? ctrl.funcao(body) : {}) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: txt }], stop_reason: "end_turn" }) });
  };
}

async function abrirNavegador() {
  return chromium.launch({ env: Object.assign({}, process.env, { LANG: "C.UTF-8", LC_ALL: "C.UTF-8" }), executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
}

/* Um aluno = um contexto de navegador (computador ou celular), com banco e IA próprios */
async function aluno(browser, base, opt = {}) {
  const B = opt.banco || banco(); const ctrl = Object.assign({ modo: "desligada", pedidos: [] }, opt.ia || {});
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1366, height: 820 }, serviceWorkers: "block", locale: "pt-BR", timezoneId: "America/Campo_Grande" }, opt.celular ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}));
  await ctx.exposeFunction("__sb", (op, a) => B.op(op, a));
  /* Método TDAH: o app só libera para as contas do Raphael (resumo do e-mail). No teste, a conta "tdah.teste@exemplo.test"
     responde com o resumo da conta 3 para a tela do TDAH poder ser testada, sem usar o e-mail real de ninguém. */
  if (opt.tdah) await ctx.addInitScript(() => { const d = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (alg, data) => { try { if (new TextDecoder().decode(data) === "tdah.teste@exemplo.test") { const h = "48b740b8d6f537e61d90fa10700bc118cb367a140fa74b4437915e673aab63af"; return new Uint8Array(h.match(/../g).map(x => parseInt(x, 16))).buffer; } } catch (e) { } return d(alg, data); }; });
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  const vazou = [];
  await ctx.route(/supabase\.co\//, r => { vazou.push(r.request().method() + " " + r.request().url().replace(/^https:\/\/[^/]+/, "")); return r.fulfill({ status: 503, body: "bloqueado no teste" }); });
  await ctx.route(/supabase\.co\/functions\/v1\/ai/, ia(ctrl));
  await ctx.route(/supabase\.co\/storage\/v1\/object\//, r => { const m = r.request().url().match(/arquivos\/(.+)$/); const f = m && B.files[decodeURIComponent(m[1])];
    return f ? r.fulfill({ status: 200, contentType: f.type, body: Buffer.from(f.b64, "base64") }) : r.fulfill({ status: 404, body: "" }); });
  const erros = []; const pages = [];
  ctx.on("page", p => { pages.push(p); p.on("pageerror", e => erros.push(String(e && e.stack || e).split("\n").slice(0, 3).join(" | "))); });
  return { ctx, B, ctrl, erros, base, pages, vazou };
}
module.exports = { servidor, banco, aluno, abrirNavegador, ROOT };
