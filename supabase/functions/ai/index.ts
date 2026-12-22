// A Jornada — função "ai" (Supabase Edge Function).
// Recebe o pedido do painel, confere o login e repassa para a API da Anthropic com a SUA chave,
// que fica guardada só aqui no servidor (segredo ANTHROPIC_API_KEY), nunca no navegador.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   ANTHROPIC_API_KEY  (obrigatório)  sua chave da API da Anthropic
//   ALLOWED_EMAILS     (recomendado)  e-mails do dono, com IA sempre liberada (os demais: só no teste de 7 dias ou com plano)
//   IA_LIMITE_TESTE / IA_LIMITE_DIA (opcional) pedidos de IA por dia no teste (50), no Básico (30) e no Premium (50)
//   MODEL_QUICK / MODEL_DEFAULT / MODEL_COMPLEX  (opcional) para trocar os modelos sem mexer no código

const MODELS: Record<string, string> = {
  quick: Deno.env.get("MODEL_QUICK") ?? "claude-haiku-5-5",
  default: Deno.env.get("MODEL_DEFAULT") ?? "claude-sonnet-5-5",
  complex: Deno.env.get("MODEL_COMPLEX") ?? "claude-opus-5-6",
};

// Ajustes do guia oficial do Claude Opus 5.6 (platform.claude.com, "Prompting Claude Opus 5.6"),
// aprovados pelo presidente em 22/12/2026. Entram como instrução de sistema só nos pedidos que vão para o Opus 5.6
// (hoje: leitura do edital e gabarito pela IA); os modelos rápido e padrão não recebem.
const NOTAS_OPUS_5_6 = [
  // respostas curtas demais
  "Não fixe para si uma meta de palavras, páginas ou itens. Seja enxuto em cada ponto, mas nunca encurte o trabalho deixando pontos de fora: o aluno usa a resposta como registro completo e não vai reler as fontes, então o que for omitido se perde. Mantenha qualquer resumo curto e deixe o corpo ter o tamanho que o material pede.",
  // limite de palavras
  "Quando houver um limite máximo de palavras ou caracteres, dado pelo aluno ou nestas instruções, mire em cerca de 70% dele, porque suas respostas saem maiores do que você estima. Prefira passar do limite a deixar de fora uma informação de segurança.",
  // contas
  "Antes de dar um número, faça a conta passo a passo no seu raciocínio, mesmo quando pedirem só o número.",
  // listas quebradas
  "Quando uma citação ou bloco de código pertencer a um item de lista, recue-o sob esse item para a lista continuar uma só.",
].join("\n\n");
const ehOpus56 = (m: string) => /^(global\.|us\.)?(anthropic\.)?claude-opus-5-6/.test(m);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

// Soma o consumo do dia na tabela uso_ia (função somar_uso_ia), para você acompanhar os gastos.
async function registrar(uid: string, ent: number, sai: number) {
  const url = Deno.env.get("SUPABASE_URL"), sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !sk || !uid) return;
  try {
    await fetch(`${url}/rest/v1/rpc/somar_uso_ia`, {
      method: "POST",
      headers: { apikey: sk, authorization: `Bearer ${sk}`, "content-type": "application/json" },
      body: JSON.stringify({ uid, ent, sai }),
    });
  } catch { /* não atrapalha a resposta */ }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "use POST" });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(500, { error: "Falta o segredo ANTHROPIC_API_KEY na função ai." });

  let body: any;
  try { body = await req.json(); } catch { return json(400, { error: "pedido inválido" }); }
  // Quem está pedindo? (o Supabase já recusa pedidos sem login válido; aqui lemos o e-mail)
  const auth = req.headers.get("authorization") ?? "";
  const ures = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { authorization: auth, apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
  });
  if (!ures.ok) return json(401, { error: "Entre na sua conta." });
  const user = await ures.json();
  // Quem pode usar a IA: os e-mails de ALLOWED_EMAILS e quem tem plano "dono" sempre; assinantes (mensal/trimestral/semestral/anual/cortesia)
  // até plano_ate; os demais durante o teste grátis (perfis.teste_ate). Há um limite de chamadas por dia para proteger os créditos.
  const allowed = (Deno.env.get("ALLOWED_EMAILS") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(String(user.email ?? "").toLowerCase())) {
    const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", base = Deno.env.get("SUPABASE_URL");
    const hd = { apikey: sk, authorization: `Bearer ${sk}` };
    const pr = await fetch(`${base}/rest/v1/perfis?user_id=eq.${user.id}&select=plano,plano_ate,teste_ate`, { headers: hd });
    const p = pr.ok ? (await pr.json())[0] : null;
    const now = Date.now(), plano = String(p?.plano ?? "");
    const bas = /^basico_/.test(plano);
    const pago = plano === "dono" || ((["mensal", "trimestral", "semestral", "anual", "cortesia"].includes(plano) || bas) && (!p?.plano_ate || Date.parse(p.plano_ate) > now));
    const fim = p?.teste_ate ? Date.parse(p.teste_ate) : Date.parse(user.created_at ?? "") + 7 * 864e5;
    if (!pago && !(fim > now)) {
      if (body?.mode === "gratis") {
        // Modo grátis depois do teste: só 1 pedido por dia, só para gerar 5 questões, com o modelo rápido e prompt montado aqui.
      const hojeG = new Date().toISOString().slice(0, 10);
      const ug = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/uso_ia?user_id=eq.${user.id}&dia=eq.${hojeG}&select=chamadas`, {
        headers: hd,
      });
      const usadosG = ug.ok ? Number((await ug.json())[0]?.chamadas ?? 0) : 0;
      if (usadosG >= 1) return json(429, { error: "As 5 questões grátis de hoje já foram usadas. Amanhã tem mais, ou assine para liberar tudo." });
      const materia = String(body.materia || "Língua Portuguesa").replace(/[^\p{L}\p{N} ,.()-]/gu, "").slice(0, 60);
      const banca = String(body.banca || "").replace(/[^\p{L}\p{N} ,.()-]/gu, "").slice(0, 40);
      const rg = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODELS.quick, max_tokens: 2500,
          messages: [{ role: "user", content: `Crie 5 questões inéditas de múltipla escolha, nível de concurso público brasileiro, de ${materia}${banca ? `, no estilo da banca ${banca}` : ""}. Cada uma com 5 alternativas (A a E), uma só correta e uma explicação curta e correta (até 3 frases). Não copie questões reais. Responda só com JSON, sem mais nada: {"questoes":[{"enunciado":"...","alternativas":["...","...","...","...","..."],"correta":"A","explicacao":"..."}]}` }],
        }),
      });
      const jg = await rg.json().catch(() => null);
      if (!rg.ok || !jg) return json(502, { error: "Não deu para gerar agora. Tente de novo em alguns minutos." });
      try { await registrar(user.id, jg.usage?.input_tokens ?? 0, jg.usage?.output_tokens ?? 0); } catch { /* ignora */ }
      const tg = (jg.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
      const mg = tg.match(/\{[\s\S]*\}/);
      let og: any = {}; try { og = mg ? JSON.parse(mg[0]) : {}; } catch { /* ignora */ }
      const qs = (Array.isArray(og.questoes) ? og.questoes : []).filter((q: any) => q && typeof q.enunciado === "string" && Array.isArray(q.alternativas) && q.alternativas.length === 5 && /^[A-E]$/.test(String(q.correta))).slice(0, 5)
        .map((q: any) => ({ enunciado: String(q.enunciado).slice(0, 2000), alternativas: q.alternativas.map((a: any) => String(a).slice(0, 600)), correta: String(q.correta), explicacao: String(q.explicacao || "").slice(0, 1200) }));
      if (!qs.length) return json(502, { error: "Não deu para gerar agora. Tente de novo em alguns minutos." });
      return json(200, { materia, questoes: qs });
      }
      return json(403, { error: (["mensal", "trimestral", "semestral", "anual"].includes(plano) || bas) ? "A sua assinatura venceu. Renove na aba Assinatura para voltar a usar a IA." : "O seu teste grátis de 7 dias terminou. Assine na aba Assinatura para continuar usando a IA." });
    }
    if (plano !== "dono") {
      const cap = Number(Deno.env.get(bas ? "IA_LIMITE_BASICO" : pago ? "IA_LIMITE_DIA" : "IA_LIMITE_TESTE") ?? (bas ? 30 : pago ? 50 : 50));
      const ur = await fetch(`${base}/rest/v1/uso_ia?user_id=eq.${user.id}&dia=eq.${new Date().toISOString().slice(0, 10)}&select=chamadas`, { headers: hd });
      const n = ur.ok ? ((await ur.json())[0]?.chamadas ?? 0) : 0;
      if (n >= cap) return json(429, { error: `Você usou o limite de ${cap} pedidos de IA de hoje${pago ? "" : " no teste grátis"}. Amanhã libera de novo.` });
    }
  }

  // ---------- Lei seca: texto oficial no Planalto ----------
  // lei_texto: baixa a página da lei (só planalto.gov.br), tira o que foi revogado (texto riscado) e devolve o texto limpo.
  // lei_busca: acha a página oficial da lei no Planalto com a busca na web da Anthropic.
  if (body.mode === "lei_texto") {
    let u: URL;
    try { u = new URL(String(body.url || "")); } catch { return json(400, { error: "link inválido" }); }
    if (!/(^|\.)planalto\.gov\.br$/i.test(u.hostname)) return json(400, { error: "use um link do planalto.gov.br" });
    u.protocol = "https:";
    const pr = await fetch(u.toString(), { headers: { "user-agent": "Mozilla/5.0 (A Jornada; lei seca)" }, redirect: "follow" });
    if (!pr.ok) return json(502, { error: "o Planalto não respondeu (" + pr.status + ")" });
    const buf = new Uint8Array(await pr.arrayBuffer());
    if (buf.length > 12_000_000) return json(413, { error: "página grande demais" });
    const head = new TextDecoder("latin1").decode(buf.slice(0, 4000));
    const cs = ((pr.headers.get("content-type") || "").match(/charset=([\w-]+)/i) || head.match(/charset=["']?([\w-]+)/i) || [])[1] || "windows-1252";
    let html = "";
    try { html = new TextDecoder(cs.toLowerCase() === "utf-8" ? "utf-8" : "windows-1252").decode(buf); } catch { html = new TextDecoder("windows-1252").decode(buf); }
    const titulo = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim();
    let t = html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(strike|s|del)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d|table|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&ordm;/g, "º").replace(/&ordf;/g, "ª").replace(/&sect;/g, "§").replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(+d))
      .replace(/[ \t ]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    return json(200, { titulo, url: u.toString(), texto: t.slice(0, 4_000_000) });
  }
  if (body.mode === "lei_busca") {
    const q = String(body.q || "").slice(0, 200);
    if (!q) return json(400, { error: "diga qual lei" });
    const rr = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODELS.quick, max_tokens: 1200,
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3, allowed_domains: ["planalto.gov.br", "www.planalto.gov.br"] }],
        messages: [{ role: "user", content: `Ache no site do Planalto (planalto.gov.br) a página oficial com o TEXTO COMPILADO (versão atualizada) desta norma: "${q}". Responda só com JSON, sem mais nada: {"url":"https://www.planalto.gov.br/...","nome":"nome oficial da norma"}. Se não achar, {"url":"","nome":""}. Busque com termos precisos (nome e número da norma) e só amplie a busca se a primeira não achar.` }],
      }),
    });
    const jj = await rr.json().catch(() => null);
    if (!rr.ok || !jj) return json(502, { error: "a busca não respondeu" });
    const txt = (jj.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    try { await registrar(user.id, jj.usage?.input_tokens ?? 0, jj.usage?.output_tokens ?? 0); } catch { /* ignora */ }
    const m = txt.match(/\{[\s\S]*\}/);
    let o: any = {}; try { o = m ? JSON.parse(m[0]) : {}; } catch { /* ignora */ }
    const url = typeof o.url === "string" && /^https?:\/\/(www\.)?planalto\.gov\.br\//i.test(o.url) ? o.url : "";
    return json(200, { url, nome: String(o.nome || "").slice(0, 200) });
  }

  // ---------- Curso do aluno: lê a página do curso pelo link que ele colou ----------
  // Só páginas públicas (as da área do aluno pedem login) e só endereços com domínio de verdade (nada de IP ou rede interna).
  if (body.mode === "curso_texto") {
    let u: URL;
    try { u = new URL(String(body.url || "").trim()); } catch { return json(400, { error: "link inválido" }); }
    const h = u.hostname.toLowerCase();
    if (!/^https?:$/.test(u.protocol) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) || /^\d+(\.\d+){3}$/.test(h) || /(^|\.)(localhost|local|internal|supabase\.co|supabase\.in)$/.test(h)) return json(400, { error: "use o link da página do curso" });
    u.protocol = "https:";
    let pr: Response;
    try { pr = await fetch(u.toString(), { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36 AJornada/1.0", accept: "text/html,application/xhtml+xml", "accept-language": "pt-BR,pt;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(15000) }); }
    catch { return json(200, { ok: false, motivo: "naoabriu" }); }
    if (!pr.ok) return json(200, { ok: false, motivo: pr.status === 401 || pr.status === 403 ? "bloqueado" : "naoabriu", status: pr.status });
    const buf = new Uint8Array(await pr.arrayBuffer());
    if (buf.length > 10_000_000) return json(200, { ok: false, motivo: "grande" });
    const html = new TextDecoder("utf-8").decode(buf);
    const titulo = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim().slice(0, 200);
    // muitos sites mandam a lista de aulas em dados embutidos (Next.js, JSON-LD) e não no texto
    const dados0 = [...html.matchAll(/<script[^>]*(?:id=["']__NEXT_DATA__["']|type=["']application\/(?:ld\+)?json["'])[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n");
    // Next.js novo (app router) manda a página em pedaços "self.__next_f.push"; Nuxt usa window.__NUXT__
    const flight = [...html.matchAll(/self\.__next_f\.push\(\[\d+,\s*"((?:\\.|[^"\\])*)"\]\)/g)].map((m) => { try { return JSON.parse('"' + m[1] + '"'); } catch { return ""; } }).join("\n");
    const nuxt = (html.match(/window\.__NUXT__\s*=\s*([\s\S]*?)<\/script>/) || [])[1] || "";
    const dados = [dados0, flight, nuxt].filter(Boolean).join("\n").slice(0, 400_000);
    const t = html
      .replace(/<(script|style|head|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d|table|section|article|ul|ol|a|span)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(+d))
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    const login = t.length < 8000 && /(fa[cç]a (o )?login|entre na sua conta|esqueci (a |minha )?senha|acesse sua conta)/i.test(t);
    const molde = (t.match(/\{\{[^}]{1,60}\}\}/g) || []).length >= 3;
    const ok = !login && (t.length > 1500 || dados.length > 1500) && !(molde && dados.length < 1500);
    return json(200, { ok, motivo: login ? "login" : molde ? "dinamico" : ok ? "" : "vazio", titulo, url: pr.url || u.toString(), texto: t.slice(0, 300_000), dados });
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return json(400, { error: "sem mensagens" });

  const payload: Record<string, unknown> = {
    model: MODELS[body.tier] ?? MODELS.default,
    max_tokens: Math.min(Number(body.max_tokens) || 8192, 32000),
    messages,
    stream: !!body.stream,
  };
  const sys = [ehOpus56(String(payload.model)) ? NOTAS_OPUS_5_6 : "", typeof body.system === "string" ? body.system : ""].filter(Boolean).join("\n\n");
  if (sys) payload.system = sys;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    const t = await r.text();
    return new Response(t, { status: r.status, headers: { ...CORS, "content-type": "application/json" } });
  }
  if (payload.stream) {
    // repassa o texto enquanto chega e, no fim, soma os tokens usados
    let ent = 0, sai = 0, buf = "";
    const dec = new TextDecoder();
    const tap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        ctl.enqueue(chunk);
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          try {
            const ev = JSON.parse(line.slice(5));
            if (ev.type === "message_start") ent = ev.message?.usage?.input_tokens ?? ent;
            if (ev.type === "message_delta") sai = ev.usage?.output_tokens ?? sai;
          } catch { /* linha parcial */ }
        }
      },
      flush() { return registrar(user.id, ent, sai); },
    });
    return new Response(r.body!.pipeThrough(tap), { headers: { ...CORS, "content-type": "text/event-stream", "cache-control": "no-cache" } });
  }
  const txt = await r.text();
  try { const j = JSON.parse(txt); await registrar(user.id, j.usage?.input_tokens ?? 0, j.usage?.output_tokens ?? 0); } catch { /* ignora */ }
  return new Response(txt, { headers: { ...CORS, "content-type": "application/json" } });
});
