/* A JORNADA — catálogo da Lei seca cobre as normas do edital da Receita (Analista e Auditor).
   Como rodar (na pasta do site): node testes/e2e/lei-catalogo.test.js [pasta-das-fotos] */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8217, BASE = "http://localhost:" + PORT, FOTOS = process.argv[2] || "";
let FALHAS = 0; const ok = (n, pass, det) => { if (!pass) FALHAS++; console.log(`${pass ? "PASSOU" : "FALHOU"} · ${n}${det ? " · " + det : ""}`); };
const EDITAL = ["Lei 11.107", "Lei 13.709", "Lei 12.527", "LC 225", "Decreto 70.235", "Lei 8.137", "Lei 4.729", "Lei 8.397", "Lei 8.212", "LC 105", "Portaria RFB 647", "LC 123", "Decreto 9.580", "Decreto 6.759", "LC 214", "Lei 8.112", "Lei 9.784", "Lei 8.429", "Lei 14.133", "Lei 6.404"];
(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    for (const cel of [false, true]) {
      const A = await H.aluno(br, BASE, { celular: cel, ia: { modo: "ok" } }); const pg = await A.ctx.newPage(); const nome = cel ? "celular" : "computador";
      await P.cadastrar(pg, BASE, "lei" + (cel ? "c" : "p") + "@exemplo.test"); await P.entrevista(pg, { nome: "Teste" });
      await pg.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pg.waitForTimeout(800); await P.c(pg, "Criar e abrir", "button.btn.pri");
      await pg.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pg.waitForTimeout(1500);
      await P.concluirBoasVindas(pg, "edital"); await P.fecharJanelas(pg);
      await pg.evaluate(() => { TAB = "leiseca"; UI.lei = null; render(); }); await pg.waitForTimeout(600);
      const nomes = await pg.evaluate(() => LEI_CAT.map(x => x[0]));
      const falta = EDITAL.filter(n => !nomes.some(x => x.startsWith(n)));
      ok(nome + ": catálogo tem todas as normas do edital", !falta.length, falta.join(", "));
      const urls = await pg.evaluate(() => LEI_CAT.map(x => x[1])); ok(nome + ": nenhum link repetido", new Set(urls).size === urls.length);
      const cats = await pg.evaluate(() => [...document.querySelectorAll(".lz-cat summary")].map(s => s.textContent.trim()));
      ok(nome + ": aparecem as matérias novas", ["Direito Previdenciário", "Legislação Aduaneira", "Auditoria", "Fluência em Dados"].every(c => cats.some(x => x.startsWith(c))), cats.join(" | "));
      /* busca rápida por número */
      await pg.fill("#lzHq", "70.235"); await pg.waitForTimeout(900);
      const achou = await pg.evaluate(() => [...document.querySelectorAll(".lz-cat .lz-ci span")].map(s => s.textContent));
      ok(nome + ": busca 70.235 acha o PAF", achou.some(t => /70\.235/.test(t)), achou.join(" | "));
      if (FOTOS) await pg.screenshot({ path: `${FOTOS}/busca-${nome}.png`, fullPage: false });
      await pg.fill("#lzHq", "aduaneira"); await pg.waitForTimeout(900);
      if (FOTOS) { const el = pg.locator(".lz-cat details", { hasText: "Decreto 6.759" }).first(); await el.scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${FOTOS}/aduaneira-${nome}.png` }); }
      /* portaria: fora do Planalto, mostra Texto oficial + Enviar PDF */
      await pg.fill("#lzHq", "portaria"); await pg.waitForTimeout(900);
      const port = await pg.evaluate(() => { const r = [...document.querySelectorAll(".lz-ci")].find(x => /Portaria RFB 647/.test(x.textContent)); return r ? { link: !!r.querySelector("a[href*='receita.fazenda.gov.br']"), pdf: !!r.querySelector("input[data-c=lzPdfUp]"), add: !!r.querySelector("[data-a=lzCatI]") } : null; });
      ok(nome + ": Portaria 647 leva ao site da Receita e aceita PDF", port && port.link && port.pdf && !port.add, JSON.stringify(port));
      if (FOTOS) { await pg.locator(".lz-ci", { hasText: "Portaria RFB 647" }).scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${FOTOS}/portaria-${nome}.png` }); }
      /* adicionar uma norma nova pelo catálogo */
      await pg.fill("#lzHq", "8.212"); await pg.waitForTimeout(900);
      await pg.locator(".lz-ci", { hasText: "Lei 8.212/1991" }).locator("[data-a=lzCatI]").click({ timeout: 10000 }); await pg.waitForTimeout(2500);
      const lei = await pg.evaluate(() => { const L = LEIS()[0]; return L ? { nome: L.nome, n: L.arts.length, url: L.url } : null; });
      const pedido = A.ctrl.pedidos.find(b => b.mode === "lei_texto");
      ok(nome + ": Lei 8.212 entra na estante pelo link do Planalto", lei && /8\.212/.test(lei.nome) && lei.n > 3 && pedido && /l8212cons\.htm$/.test(pedido.url), JSON.stringify(lei));
      /* tema do edital aponta a lei certa */
      const temas = await pg.evaluate(() => ["Processo Administrativo Fiscal (Decreto nº 70.235/1972)", "Simples Nacional", "Despacho Aduaneiro de Importação", "Lei de Acesso à Informação", "Processo administrativo (Lei nº 9.784/1999)", "Imposto sobre Produtos Industrializados"].map(t => (leiDoTema(ED[0].id, t) || {}).n || ""));
      ok(nome + ": temas do edital apontam a lei certa", /70\.235/.test(temas[0]) && /LC 123/.test(temas[1]) && /6\.759/.test(temas[2]) && /12\.527/.test(temas[3]) && /9\.784/.test(temas[4]) && /7\.212/.test(temas[5]), temas.join(" | "));
      ok(nome + ": sem erro de página", !A.erros.length, A.erros.join(" || "));
      await A.ctx.close();
    }
  } catch (e) { FALHAS++; console.log("ERRO · " + String(e && e.message || e).slice(0, 1500)); } finally { await br.close(); srv.close(); console.log(FALHAS ? FALHAS + " FALHA(S)" : "TUDO PASSOU"); process.exit(FALHAS ? 1 : 0); }
})();
