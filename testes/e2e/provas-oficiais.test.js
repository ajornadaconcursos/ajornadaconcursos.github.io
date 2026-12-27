/* A JORNADA — questões de provas oficiais dentro do app.
   Confere: o arquivo só baixa depois que o app abriu; a tela Cadernos mostra "Provas oficiais"; a questão mostra o selo;
   o erro vai para a revisão da matéria certa; a conta guarda só ids. Como rodar: node testes/e2e/provas-oficiais.test.js */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8221, BASE = "http://localhost:" + PORT;
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const A = await H.aluno(br, BASE); const pg = await A.ctx.newPage();
    const pedidos = []; pg.on("request", r => { if (r.url().includes("provas/oficiais.json")) pedidos.push(Date.now()); });
    const t0 = Date.now();
    await P.cadastrar(pg, BASE, "provas@exemplo.test"); await P.entrevista(pg, { nome: "Teste" });
    await pg.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pg.waitForTimeout(800); await P.c(pg, "Criar e abrir", "button.btn.pri"); await pg.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pg.waitForTimeout(1500);
    await P.concluirBoasVindas(pg, "edital"); await P.fecharJanelas(pg);
    await pg.waitForTimeout(12000);
    const vis0 = await pg.evaluate(() => ({ st: (window.JX_ACESSO || {}).st, carregou: QB_OFI_ST, card: (TAB = "cadernos", render(), !!document.querySelector(".po-card")) }));
    ok("aluno comum não baixa nem vê as provas oficiais", vis0.st === "dono" || (!pedidos.length && !vis0.card && vis0.carregou === 0), JSON.stringify(vis0) + " pedidos " + pedidos.length);
    await pg.evaluate(() => { window.JX_ACESSO = Object.assign({}, window.JX_ACESSO || {}, { st: "dono" }); qbOfiLoad(); });
    await pg.waitForFunction(() => QB_OFI_ST === 2, null, { timeout: 40000 });
    ok("conta de administrador baixa as provas depois que o app abriu", pedidos.length >= 1 && pedidos[0] - t0 > 5000, "baixou " + pedidos.length + "x, " + (pedidos[0] - t0) + " ms depois");
    const n = await pg.evaluate(() => QB_OFI.length); ok("questões oficiais carregadas", n > 3000, n + " questões");
    await pg.evaluate(() => { TAB = "cadernos"; render(); }); await pg.waitForTimeout(800);
    const card = await pg.locator(".po-card").count(); ok("tela Cadernos mostra Provas oficiais", card === 1);
    await pg.screenshot({ path: "/tmp/po-cadernos.png", fullPage: false });
    const pid = await pg.evaluate(() => QB_OFI_P.find(p => /sefaz/i.test(p.id) || p.ar === "Fiscal").id);
    await pg.locator(`[data-qb="poOpen"][data-p="${pid}"]`).first().click(); await pg.waitForTimeout(800);
    const selo = await pg.locator(".qb-ofi").first().innerText().catch(() => ""); ok("questão mostra o selo Prova oficial", /Prova oficial/.test(selo), selo.slice(0, 90));
    await pg.screenshot({ path: "/tmp/po-questao.png" });
    /* marca a alternativa errada e confere */
    const info = await pg.evaluate(() => { const X = UI.qb, q = X.list[X.i]; return { k: q.k, n: q.alts.length, id: q.id, sid: qbOfiSid(q), mat: q.materia }; });
    const errada = "ABCDE"[(("ABCDE".indexOf(info.k)) + 1) % info.n];
    await pg.evaluate(({ id, L }) => { const X = UI.qb, q = X.list[X.i]; X.sel = L; const ok = L === q.k; X.ans[q.id] = { k: L, ok }; qbRecord(q, ok); }, { id: info.id, L: errada });
    await pg.waitForTimeout(500);
    const st = await pg.evaluate(pid => { const R = qbStore().done["po|" + pid]; return { R, rev: (REV() || []).filter(r => /^qb:po-/.test(r.key)).map(r => ({ sid: r.sid, label: r.label })) }; }, pid);
    ok("o erro fica registrado na prova", st.R && st.R.err.includes(info.id));
    ok("o erro vai para a revisão da matéria do edital (ou fica fora se a matéria não existe no edital)", info.sid ? st.rev.some(r => r.sid === info.sid) : !st.rev.length, `matéria ${info.mat} -> ${info.sid || "sem par"}; revisões: ${JSON.stringify(st.rev).slice(0, 160)}`);
    const peso = await pg.evaluate(pid => { const q = core().qbank; return { po: JSON.stringify(q.done["po|" + pid]).length, partes: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, JSON.stringify(v).length])) }; }, pid); ok("a prova oficial ocupa pouco na conta (só ids)", peso.po < 500, peso.po + " bytes; qbank: " + JSON.stringify(peso.partes));
    ok("sem erro de programa", !A.erros.length, A.erros.slice(0, 2).join(" | "));
  } catch (e) { ok("rodou até o fim", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  await br.close(); srv.close(); process.exit(FALHAS ? 1 : 0);
})();
