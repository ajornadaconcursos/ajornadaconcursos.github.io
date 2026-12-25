/* A JORNADA — computador e celular na MESMA conta: o que se faz num aparelho aparece no outro e nada some,
   inclusive com o celular sem internet. Como rodar (na pasta do site): node testes/e2e/aparelhos.test.js
   Não cobre ainda: os dois aparelhos gravando no mesmo segundo (o índice da conta é lido e regravado inteiro). */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8211, BASE = "http://localhost:" + PORT;
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
const mexe = (pg, o) => pg.evaluate(o => { const c = core(); c.ed = c.ed || {}; c.ed["teste:" + o] = { stud: 1 }; REV().push({ id: "rev" + o, key: "rev" + o, label: "Revisão " + o, sid: ED[0].id, d0: today(), step: 0, done: false, kind: "err", note: "", as: "", aula: "", why: "" }); touch("core"); touch("rev"); }, o);
const tem = (pg, o) => pg.evaluate(o => !!(core().ed || {})["teste:" + o] && REV().some(x => x.id === "rev" + o), o);
const puxa = pg => pg.evaluate(async () => { await pull(false); });
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const real = H.banco(); let off = false;
    const proxy = { op: (op, a) => off && op === "q" ? { data: null, error: { message: "Failed to fetch" } } : real.op(op, a) };
    /* computador: cadastro normal */
    const A = await H.aluno(br, BASE, { banco: real }); const pc = await A.ctx.newPage(); const em = "aparelhos@exemplo.test";
    await P.cadastrar(pc, BASE, em); await P.entrevista(pc, { nome: "Teste" });
    await pc.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pc.waitForTimeout(800); await P.c(pc, "Criar e abrir", "button.btn.pri"); await pc.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pc.waitForTimeout(1500);
    await P.concluirBoasVindas(pc, "edital"); await P.fecharJanelas(pc); await pc.waitForTimeout(4000);
    console.log("partes salvas:", await pc.evaluate(() => Object.keys(D).join(",")));
    /* celular: entra na mesma conta */
    const C = await H.aluno(br, BASE, { banco: proxy, celular: true }); const ce = await C.ctx.newPage();
    await P.entrar(ce, BASE, em); await ce.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 40000 }); await ce.waitForTimeout(2500); await P.fecharJanelas(ce);
    const mesmo = await ce.evaluate(() => ({ ed: ED.length, concurso: ACTIVE })), mesmoPc = await pc.evaluate(() => ({ ed: ED.length, concurso: ACTIVE }));
    ok("celular abre a mesma conta com o mesmo concurso e matérias", JSON.stringify(mesmo) === JSON.stringify(mesmoPc), JSON.stringify(mesmo) + " x " + JSON.stringify(mesmoPc));

    /* 1. o que faço no computador aparece no celular */
    await mexe(pc, "pc1"); await pc.waitForTimeout(5000); await puxa(ce); await ce.waitForTimeout(800);
    ok("estudo marcado no computador aparece no celular", await tem(ce, "pc1"));
    /* 2. e o contrário */
    await mexe(ce, "ce1"); await ce.waitForTimeout(5000); await puxa(pc); await pc.waitForTimeout(800);
    ok("estudo marcado no celular aparece no computador", await tem(pc, "ce1"));
    /* 4. atualização automática (sem eu forçar): o celular busca sozinho em até 45 s */
    await mexe(pc, "pc3"); await pc.waitForTimeout(50000);
    ok("sem tocar em nada, o celular recebe em até ~50 s", await tem(ce, "pc3"));
    /* 5. celular sem internet: estuda, enquanto o computador também estuda; depois a internet volta */
    off = true; await mexe(ce, "off1"); await ce.waitForTimeout(5000);
    await mexe(pc, "pc4"); await pc.waitForTimeout(5000);
    off = false; await ce.evaluate(() => window.dispatchEvent(new Event("online"))); await ce.waitForTimeout(9000); await puxa(ce); await ce.waitForTimeout(3000);
    await puxa(pc); await pc.waitForTimeout(1500);
    const s5 = { celular_off1: await tem(ce, "off1"), celular_pc4: await tem(ce, "pc4"), pc_off1: await tem(pc, "off1"), pc_pc4: await tem(pc, "pc4") };
    ok("celular sem internet: o que fez offline não some quando a internet volta", Object.values(s5).every(Boolean), JSON.stringify(s5));
    /* 6. edição feita segundos antes da busca automática (janela de ~3 s) */
    await mexe(ce, "ce5"); await ce.waitForTimeout(5000);
    await mexe(pc, "pc5"); await puxa(pc); await pc.waitForTimeout(6000); await puxa(ce); await ce.waitForTimeout(1500);
    const s6 = { pc_pc5: await tem(pc, "pc5"), ce_pc5: await tem(ce, "pc5"), pc_ce5: await tem(pc, "ce5") };
    ok("mexer no computador logo antes de ele buscar o do celular", Object.values(s6).every(Boolean), JSON.stringify(s6));
    /* 7. fecha tudo e abre de novo numa 3ª janela */
    const T = await H.aluno(br, BASE, { banco: real }); const t = await T.ctx.newPage(); await P.entrar(t, BASE, em); await t.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 40000 }); await t.waitForTimeout(2500);
    const tudo = {}; for (const k of ["pc1", "ce1", "pc3", "off1", "pc4", "ce5", "pc5"]) tudo[k] = await tem(t, k);
    ok("aparelho novo vê tudo o que foi feito", Object.values(tudo).every(Boolean), JSON.stringify(tudo));
    ok("sem erro de programa", !A.erros.length && !C.erros.length && !T.erros.length, [...A.erros, ...C.erros, ...T.erros].slice(0, 3).join(" | "));
  } catch (e) { ok("rodou até o fim", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  await br.close(); srv.close(); process.exit(FALHAS ? 1 : 0);
})();
