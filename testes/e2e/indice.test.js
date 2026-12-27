/* A JORNADA — o índice da conta (doc "idx") registra toda parte gravada, mesmo com gravações ao mesmo tempo.
   Caso real (27/12): 122 partes da conta do presidente estavam gravadas mas o idx ficou para trás, e outro aparelho
   não baixava a mudança. Como rodar (na pasta do site): node testes/e2e/indice.test.js */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8214, BASE = "http://localhost:" + PORT;
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
const pronto = async pg => { await pg.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 40000 }); await pg.waitForTimeout(2500); };
/* partes da conta cujo _u está à frente do que o idx diz */
const atrasadas = real => { const docs = real.tables.docs, idx = docs.find(r => /\/idx$/.test(r.path)); const I = (idx && idx.data) || {}; const out = [];
  docs.forEach(r => { const k = r.path.split("/").pop(); if (k === "idx" || k.includes("~") || !r.data || !r.data._u || !/\/data\/users\/[^/]+\/plans\/[^/]+\/[^/]+$/.test(r.path) && !/\/d\/[^/]+$/.test(r.path)) return; if (!(I[k] >= r.data._u)) out.push(k); }); return out; };
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const real = H.banco();
    const A = await H.aluno(br, BASE, { banco: real }); const pc = await A.ctx.newPage(); const em = "indice@exemplo.test";
    await P.cadastrar(pc, BASE, em); await P.entrevista(pc, { nome: "Teste" });
    await pc.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pc.waitForTimeout(800); await P.c(pc, "Criar e abrir", "button.btn.pri"); await pc.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pc.waitForTimeout(1500);
    await P.concluirBoasVindas(pc, "edital"); await P.fecharJanelas(pc); await pc.waitForTimeout(5000);
    const base = await pc.evaluate(() => BASE);
    const idxDe = () => { const r = real.tables.docs.find(x => x.path.endsWith(base.replace(/\/$/, "") + "/idx") || x.path === base + "idx"); return (r && r.data) || {}; };
    const docU = k => { const r = real.tables.docs.find(x => x.path === base + k); return r && r.data && r.data._u; };
    /* 1. duas gravações da mesma janela ao mesmo tempo (relógio do salvamento + saída da página, por exemplo) */
    let falt = [];
    for (let i = 0; i < 5; i++) {
      await pc.evaluate(i => { D["teste-a" + i] = { v: i }; D["teste-b" + i] = { v: i }; dirty.add("teste-a" + i); const p1 = flush(); dirty.add("teste-b" + i); const p2 = flush(); return Promise.all([p1, p2]); }, i);
      await pc.waitForTimeout(1500);
      const I = idxDe(); ["teste-a" + i, "teste-b" + i].forEach(k => { if (!(I[k] >= docU(k))) falt.push(k); });
    }
    ok("duas gravações ao mesmo tempo na mesma janela: o índice registra as duas", !falt.length, falt.length ? "faltou no índice: " + falt.join(",") : "");
    /* 2. dois aparelhos gravando partes diferentes no mesmo instante */
    const C = await H.aluno(br, BASE, { banco: real, celular: true }); const ce = await C.ctx.newPage(); await P.entrar(ce, BASE, em); await pronto(ce); await P.fecharJanelas(ce);
    falt = [];
    for (let i = 0; i < 5; i++) {
      const g = (pg, k) => pg.evaluate(k => { D[k] = { v: Date.now() }; dirty.add(k); return flush(); }, k);
      await Promise.all([g(pc, "teste-pc" + i), g(ce, "teste-ce" + i)]); await pc.waitForTimeout(1500);
      const I = idxDe(); ["teste-pc" + i, "teste-ce" + i].forEach(k => { if (!(I[k] >= docU(k))) falt.push(k); });
    }
    ok("dois aparelhos gravando ao mesmo tempo: o índice registra os dois", !falt.length, falt.length ? "faltou no índice: " + falt.join(",") : "");
    /* 3. o outro aparelho recebe tudo */
    await ce.evaluate(async () => { await pull(false); }); await ce.waitForTimeout(1000);
    const viu = await ce.evaluate(() => [0, 1, 2, 3, 4].every(i => D["teste-pc" + i] && D["teste-a" + i] && D["teste-b" + i]));
    ok("o celular recebe tudo o que o computador gravou", viu);
    /* 4. índice que ficou para trás (conta antiga) é consertado sozinho ao abrir */
    const ix = real.tables.docs.find(x => x.path === base + "idx"); ["teste-a0", "teste-pc0"].forEach(k => { delete ix.data[k]; });
    const T = await H.aluno(br, BASE, { banco: real }); const t = await T.ctx.newPage(); await P.entrar(t, BASE, em); await pronto(t); await t.waitForTimeout(6000);
    const I4 = idxDe(); const cons = ["teste-a0", "teste-pc0"].filter(k => !(I4[k] >= docU(k)));
    ok("índice que ficou para trás é consertado ao abrir", !cons.length, cons.length ? "continua faltando: " + cons.join(",") : "");
    ok("sem erro de programa", !A.erros.length && !C.erros.length && !T.erros.length, [...A.erros, ...C.erros, ...T.erros].slice(0, 2).join(" | "));
  } catch (e) { ok("rodou até o fim", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  await br.close(); srv.close(); process.exit(FALHAS ? 1 : 0);
})();
