/* A JORNADA — aluno comum não baixa nem vê as questões reais de prova (Cadernos, Raio-X, Prazos, Doutrina, Bateria).
   Como rodar (na pasta do site): node testes/e2e/aluno-sem-provas.test.js */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8223, BASE = "http://localhost:" + PORT;
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const A = await H.aluno(br, BASE, { celular: false, ia: { modo: "ok" } }); const pg = await A.ctx.newPage();
    const pedidos = []; pg.on("request", r => { if (/banco-provas|oficiais\.json/.test(r.url())) pedidos.push(r.url().replace(/.*\//, "")); });
    const erros = []; pg.on("pageerror", e => erros.push(e.message));
    await P.cadastrar(pg, BASE, "semprova@exemplo.test"); await P.entrevista(pg, { nome: "Teste" });
    await pg.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pg.waitForTimeout(800); await P.c(pg, "Criar e abrir", "button.btn.pri");
    await pg.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pg.waitForTimeout(1500);
    await P.concluirBoasVindas(pg, "edital"); await P.fecharJanelas(pg);
    const st = await pg.evaluate(() => (window.JX_ACESSO || {}).st);
    ok("a conta do teste é de aluno", st !== "dono", st);
    await pg.waitForTimeout(12000);
    await pg.evaluate(() => { TAB = "cadernos"; render(); }); await pg.waitForTimeout(800);
    ok("Cadernos não mostra Provas oficiais", !(await pg.evaluate(() => /Provas oficiais/.test(document.body.innerText))));
    const telas = {};
    for (const v of ["rx", "tb", "dt"]) {
      await pg.evaluate(() => { TAB = "leiseca"; UI.lei = null; UI.lzTool = null; render(); }); await pg.waitForTimeout(700);
      const el = pg.locator(`[data-a="lztOpen"][data-v="${v}"]`).first();
      if (!(await el.count())) { telas[v] = "sem botão"; continue; }
      await el.click(); await pg.waitForTimeout(2500);
      const t = await pg.evaluate(() => document.body.innerText);
      telas[v] = /carregando/i.test(t) ? "carregando" : /Já caiu|banco de provas|prova oficial/i.test(t) ? "mostra banco" : "ok";
    }
    ok("Raio-X, Prazos e Doutrina abrem sem o banco e sem carregar para sempre", Object.values(telas).every(x => x === "ok"), JSON.stringify(telas));
    ok("nenhum arquivo de questões reais foi baixado", !pedidos.length, pedidos.join(", "));
    ok("sem erro de programa", !erros.length, erros.slice(0, 2).join(" | "));
  } catch (e) { FALHAS++; console.log("FALHOU · erro no teste · " + e.message); }
  finally { await br.close(); srv.close(); }
  console.log(FALHAS ? FALHAS + " FALHA(S)" : "TUDO PASSOU"); process.exit(FALHAS ? 1 : 0);
})();
