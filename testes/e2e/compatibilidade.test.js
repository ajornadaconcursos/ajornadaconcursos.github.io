/* A JORNADA — aba Compatibilidade em Meu plano: compara sempre com o concurso base, mesmo com outro concurso aberto.
   Como rodar (na pasta do site): node testes/e2e/compatibilidade.test.js */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8231, BASE = "http://localhost:" + PORT, OUT = process.env.SHOTS || "";
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
const foto = async (pg, nome) => { if (OUT) await pg.screenshot({ path: OUT + "/" + nome + ".png", fullPage: false }); };
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    for (const celular of [false, true]) {
      const tag = celular ? "celular" : "computador";
      const A = await H.aluno(br, BASE, { celular, ia: { modo: "ok" } }); const pg = await A.ctx.newPage();
      const erros = []; pg.on("pageerror", e => erros.push(e.message));
      await P.cadastrar(pg, BASE, "compat-" + tag + "@exemplo.test"); await P.entrevista(pg, { nome: "Teste" });
      await pg.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pg.waitForTimeout(800); await P.c(pg, "Criar e abrir", "button.btn.pri");
      await pg.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pg.waitForTimeout(1500);
      await P.concluirBoasVindas(pg, "edital"); await P.fecharJanelas(pg);
      /* o aluno também faz o Oficial de Justiça TJSP */
      await pg.evaluate(async () => { PLANS.tjOff = 0; await savePlans(); }); await pg.reload(); await pg.waitForTimeout(4000); await P.fecharJanelas(pg);
      const base0 = await pg.evaluate(() => ({ ativo: ACTIVE, planos: allPlans().map(p => p.id) }));
      ok(tag + ": conta com dois concursos", base0.planos.length >= 2, JSON.stringify(base0));
      await pg.evaluate(() => { TAB = "rotina"; render(); }); await pg.waitForTimeout(600);
      const aba = pg.locator('[data-a="gtab"][data-t="compat"]:visible');
      ok(tag + ": Meu plano tem a aba Compatibilidade", await aba.count() >= 1);
      await aba.first().click(); await pg.waitForTimeout(1200);
      const t1 = await pg.evaluate(() => ({ tab: TAB, txt: document.querySelector("main,#app,body").innerText, base: cmpBaseId(), ativo: ACTIVE, oid: (cmpData() || {}).oid, tela: (document.getElementById("view") || document.body).innerText }));
      ok(tag + ": abre a Compatibilidade", t1.tab === "compat" && /Concurso base/.test(t1.txt), t1.tab);
      ok(tag + ": o base é o Auditor Fiscal (concurso próprio, não o TJSP)", t1.base !== "tjsp" && t1.base === t1.ativo, t1.base);
      ok(tag + ": compara com o Oficial de Justiça", t1.oid === "tjsp" && /Oficial de Justiça/.test(t1.tela.replace(/\u2060/g, "")));
      await foto(pg, "compat-base-aberto-" + tag);
      /* abre o TJSP: a referência continua o Auditor Fiscal */
      await pg.evaluate(() => { try { localStorage.setItem("jornada-active", "tjsp"); PLANS.act = "tjsp"; } catch (e) {} });
      await pg.evaluate(async () => { await savePlans(); }); await pg.reload(); await pg.waitForTimeout(4000); await P.fecharJanelas(pg);
      await pg.evaluate(() => { TAB = "compat"; render(); }); await pg.waitForTimeout(1200);
      const t2 = await pg.evaluate(() => { const X = cmpData(); return { ativo: ACTIVE, base: cmpBaseId(), oid: X && X.oid, txt: document.body.innerText }; });
      ok(tag + ": com o TJSP aberto, o base continua o Auditor Fiscal", t2.ativo === "tjsp" && t2.base !== "tjsp" && t2.base === t1.base, JSON.stringify({ a: t2.ativo, b: t2.base }));
      ok(tag + ": e compara com o concurso aberto", t2.oid === "tjsp");
      await foto(pg, "compat-outro-aberto-" + tag);
      /* trocar o base pela tela */
      await pg.evaluate(() => { const d = document.querySelector(".cmp-bsel"); if (d) d.open = true; }); await pg.waitForTimeout(200);
      await pg.locator('[data-a="cmpBase"][data-id="tjsp"]').click(); await pg.waitForTimeout(1200);
      const t3 = await pg.evaluate(() => ({ base: cmpBaseId(), salvo: PLANS.base }));
      ok(tag + ": dá para trocar o concurso base e fica salvo", t3.base === "tjsp" && t3.salvo === "tjsp", JSON.stringify(t3));
      ok(tag + ": sem erro de programa", !erros.length, erros.slice(0, 2).join(" | "));
      await A.ctx.close();
    }
  } catch (e) { FALHAS++; console.log("FALHOU · erro no teste · " + e.message); }
  finally { await br.close(); srv.close(); }
  console.log(FALHAS ? FALHAS + " FALHA(S)" : "TUDO PASSOU"); process.exit(FALHAS ? 1 : 0);
})();
