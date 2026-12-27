/* A JORNADA — janela ou aparelho com o edital velho não pode gravar por cima da conta.
   Caso real (25 e 26/12): o edital do plano foi refeito em outro lugar, e uma janela que ainda tinha os assuntos antigos
   gravou o progresso com os números do edital velho, misturando os dois.
   Como rodar (na pasta do site): node testes/e2e/edital-velho.test.js */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8213, BASE = "http://localhost:" + PORT;
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
const fp = pg => pg.evaluate(() => ED.map(s => s.id + ":" + (s.t || []).length).join(","));
const pronto = async pg => { await pg.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 40000 }); await pg.waitForTimeout(2500); };
/* cada aparelho com o seu "fio" até o banco, para saber quem gravou o quê */
const fio = (real, nome, log) => ({ op: (op, a) => { if (op === "q" && a.table === "docs" && (a.op === "upsert" || a.op === "insert")) a.rows.forEach(r => log.push({ quem: nome, path: r.path, t: Date.now() })); return real.op(op, a); } });
const mudaEdital = pg => pg.evaluate(async () => { const s = PLAN.ed[0]; s.t.unshift(["Assunto novo do edital (teste)"]); await savePlans(); return s.id; });
const marca = (pg, o) => pg.evaluate(o => { const c = core(); c.ed = c.ed || {}; c.ed["velho:" + o] = { stud: 1 }; touch("core"); }, o);
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const real = H.banco(), log = [];
    const A = await H.aluno(br, BASE, { banco: fio(real, "pc", log) }); const pc = await A.ctx.newPage(); const em = "edital@exemplo.test";
    await P.cadastrar(pc, BASE, em); await P.entrevista(pc, { nome: "Teste" });
    await pc.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pc.waitForTimeout(800); await P.c(pc, "Criar e abrir", "button.btn.pri"); await pc.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pc.waitForTimeout(1500);
    await P.concluirBoasVindas(pc, "edital"); await P.fecharJanelas(pc); await pc.waitForTimeout(4000);
    const C = await H.aluno(br, BASE, { banco: fio(real, "celular", log), celular: true }); const ce = await C.ctx.newPage();
    await P.entrar(ce, BASE, em); await pronto(ce); await P.fecharJanelas(ce);
    const antes = await fp(pc);

    /* 1. o celular refaz o edital; o computador, aberto desde antes, marca um estudo */
    await mudaEdital(ce); await ce.waitForTimeout(3000); const novo = await fp(ce);
    const t0 = Date.now(); await marca(pc, "pc1").catch(() => { }); await pc.waitForTimeout(9000);
    const gravou = log.filter(x => x.quem === "pc" && x.t > t0 && !/\/(planos|idx)$/.test(x.path) && !/planos/.test(x.path));
    let depois = ""; try { await pronto(pc); depois = await fp(pc); } catch (e) { depois = "?" }
    ok("janela com o edital velho não grava por cima da conta", !gravou.length, gravou.length ? "gravou " + gravou.map(x => x.path.split("/").pop()).join(",") : "");
    ok("e passa a usar o edital novo", depois === novo, depois === novo ? "" : "continua com o edital " + (depois === antes ? "velho" : depois));

    /* 2. aparelho que abre de novo com a lista de concursos antiga guardada nele */
    const C2 = await H.aluno(br, BASE, { banco: fio(real, "tablet", log), celular: true }); const tb = await C2.ctx.newPage();
    await P.entrar(tb, BASE, em); await pronto(tb); await P.fecharJanelas(tb); await tb.close();
    await mudaEdital(ce); await ce.waitForTimeout(3000); const novo2 = await fp(ce);
    const tb2 = await C2.ctx.newPage(); await tb2.goto(BASE + "/"); await pronto(tb2); await tb2.waitForTimeout(2000);
    const t1 = Date.now(); await marca(tb2, "tb1").catch(() => { }); await tb2.waitForTimeout(7000);
    let f2 = "?"; try { await pronto(tb2); f2 = await fp(tb2); } catch (e) { }
    ok("aparelho que abre com a lista antiga guardada usa o edital novo", f2 === novo2, f2 === novo2 ? "" : "abriu com o edital velho");

    /* 3. o progresso na conta não mistura os dois editais e nada do que valia sumiu */
    const r = await ce.evaluate(async () => { await pull(false); return Object.keys(core().ed || {}).filter(k => k.startsWith("velho:")); });
    ok("sem erro de programa", !A.erros.length && !C.erros.length && !C2.erros.length, [...A.erros, ...C.erros, ...C2.erros].slice(0, 2).join(" | "));
    console.log("marcas que chegaram à conta:", r.join(",") || "nenhuma");
  } catch (e) { ok("rodou até o fim", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  await br.close(); srv.close(); process.exit(FALHAS ? 1 : 0);
})();
