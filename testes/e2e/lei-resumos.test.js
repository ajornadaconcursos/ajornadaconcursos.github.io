/* A JORNADA — lei seca junto dos resumos (27/12): Resumo 1 e Minha leitura trazem o texto oficial do artigo, o app reconhece as leis do edital e pergunta a lei quando há dúvida.
   Como rodar (na pasta do site): node testes/e2e/lei-resumos.test.js  (prints em /tmp/shots ou na pasta OUT) */
const H = require("./harness.js"), P = require("./passos.js");
const PORT = 8231, BASE = "http://localhost:" + PORT;
let F = 0; const ok = (n, p, d) => { if (!p) F++; console.log(`${p ? "PASSOU" : "FALHOU"} · ${n}${d ? " · " + d : ""}`); };
const OUT = process.env.OUT || "/tmp/shots";
(async () => {
  require("fs").mkdirSync(OUT, { recursive: true });
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    const A = await H.aluno(br, BASE, {}); const pc = await A.ctx.newPage();
    await P.cadastrar(pc, BASE, "lei@exemplo.test"); await P.entrevista(pc, { nome: "Teste" });
    await pc.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await pc.waitForTimeout(800); await P.c(pc, "Criar e abrir", "button.btn.pri"); await pc.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await pc.waitForTimeout(1500);
    await P.concluirBoasVindas(pc, "edital"); await P.fecharJanelas(pc); await pc.waitForTimeout(3000);
    const info = await pc.evaluate(() => {
      const da = ED.find(s => /administrativo/i.test(s.n)), dc = ED.find(s => /constitucional/i.test(s.n)), dp = ED.find(s => /penal/i.test(s.n));
      const mk = (nome, url, sid, arts) => { const id = "t" + Math.random().toString(36).slice(2, 8); D["lei-" + id] = { id, nome, url, sid, at: Date.now(), intro: "", arts: arts.map((a, i) => ({ i, n: a[0], h: "", t: a[1] })), biz: {} }; return id; };
      mk("Lei 8.112/1990 (servidores federais)", "https://www.planalto.gov.br/ccivil_03/leis/l8112cons.htm", da.id, [
        ["3", "Cargo público é o conjunto de atribuições e responsabilidades previstas na estrutura organizacional que devem ser cometidas a um servidor.\nParágrafo único. Os cargos públicos, acessíveis a todos os brasileiros, são criados por lei, com denominação própria e vencimento pago pelos cofres públicos, para provimento em caráter efetivo ou em comissão."],
        ["5", "São requisitos básicos para investidura em cargo público:\nI - a nacionalidade brasileira;\nII - o gozo dos direitos políticos;\nIII - a quitação com as obrigações militares e eleitorais;\nIV - o nível de escolaridade exigido para o exercício do cargo;\nV - a idade mínima de dezoito anos;\nVI - aptidão física e mental."]]);
      mk("Lei 9.784/1999 (processo administrativo)", "https://www.planalto.gov.br/ccivil_03/leis/l9784.htm", da.id, [
        ["2", "A Administração Pública obedecerá, dentre outros, aos princípios da legalidade, finalidade, motivação, razoabilidade, proporcionalidade, moralidade, ampla defesa, contraditório, segurança jurídica, interesse público e eficiência."],
        ["5", "O processo administrativo pode iniciar-se de ofício ou a pedido de interessado."]]);
      mk("Constituição Federal de 1988", "https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm", dc.id, [
        ["37", "A administração pública direta e indireta de qualquer dos Poderes da União, dos Estados, do Distrito Federal e dos Municípios obedecerá aos princípios de legalidade, impessoalidade, moralidade, publicidade e eficiência e, também, ao seguinte:\nI - os cargos, empregos e funções públicas são acessíveis aos brasileiros que preencham os requisitos estabelecidos em lei, assim como aos estrangeiros, na forma da lei;\nII - a investidura em cargo ou emprego público depende de aprovação prévia em concurso público de provas ou de provas e títulos, de acordo com a natureza e a complexidade do cargo ou emprego, na forma prevista em lei, ressalvadas as nomeações para cargo em comissão declarado em lei de livre nomeação e exoneração;"],
        ["5", "Todos são iguais perante a lei, sem distinção de qualquer natureza, garantindo-se aos brasileiros e aos estrangeiros residentes no País a inviolabilidade do direito à vida, à liberdade, à igualdade, à segurança e à propriedade."]]);
      LEI_REG_C.t = 0;
      return { da: da.id, dc: dc.id, dp: dp && dp.id, aDa: AU(da.id)[0].c, aDc: AU(dc.id)[0].c, reg: leiReg().length, regN: leiReg().map(x => x.nome) };
    });
    console.log("leis reconhecidas:", info.reg); console.log(info.regN.join(" | "));
    ok("reconhece mais que as 11 leis de antes", info.reg > 20, String(info.reg));
    ok("inclui leis do edital (8.137, 9.613, LC 214)", ["8.137", "9.613", "LC 214", "11.101"].every(k => info.regN.some(n => n.includes(k))));
    const r1da = `## Agentes públicos
- ★ **Cargo público** é o conjunto de atribuições e responsabilidades cometidas a um servidor (art. 3º da Lei 8.112/1990) (p. 4)
- ★ Requisitos básicos para investidura: nacionalidade brasileira e idade mínima de 18 anos (art. 5º, V, da Lei 8.112/1990) (p. 5)
## Processo administrativo (Lei 9.784/1999)
- ★ O processo pode começar de ofício ou a pedido do interessado (art. 5º) (p. 9)
## Princípios
- Princípios que a Administração obedece no processo (art. 2º) (p. 11)
- Crimes contra a ordem tributária (art. 1º da Lei 8.137/1990) (p. 12)`;
    const r1dc = `## Administração Pública na Constituição
- ★ A administração direta e indireta de todos os Poderes obedece aos princípios de legalidade, impessoalidade, moralidade, publicidade e eficiência (p. 3)
- ★ A investidura em cargo ou emprego público depende de aprovação prévia em concurso público de provas ou de provas e títulos (art. 37, II) (p. 4)`;
    const res = await pc.evaluate(({ info, r1da, r1dc }) => {
      const s1 = rsLeiPontos(info.da, info.aDa, r1da, "star"), s2 = rsLeiPontos(info.dc, info.aDc, r1dc, "star");
      const amb = leiDaRef(info.da, "art. 2º", "2", info.aDa);
      return { s1, s2, amb: { L: !!amb.L, cands: (amb.cands || []).map(x => x.nome) }, dc: (leiDaRef(info.dc, "art. 5", "5", info.aDc).L || {}).nome };
    }, { info, r1da, r1dc });
    console.log(res.s1); console.log("----"); console.log(res.s2);
    ok("ponto com artigo e lei: traz o texto oficial do art. 3º da 8.112", /Fundamento — art\. 3 da Lei nº 8\.112[\s\S]*> Art\. 3\. Cargo público/.test(res.s1));
    ok("inciso cobrado: art. 5º, V vem só com caput + V", /> inciso V - a idade mínima/.test(res.s1) && !/inciso VI - aptidão/.test(res.s1));
    ok("lei pelo título do assunto: art. 5º vira o da 9.784", /Fundamento — art\. 5 da Lei nº 9\.784[\s\S]*> Art\. 5\. O processo administrativo/.test(res.s1));
    ok("sem lei e matéria com várias: não adivinha (art. 2º fica sem texto)", !/art\. 2 da/.test(res.s1));
    ok("lei do edital fora da estante: avisa e oferece baixar", /\*\*Lei seca:\*\* art\. 1 da Lei 8\.137\/1990 .*ainda não está/.test(res.s1));
    ok("tocar no art. 2º pergunta a lei", !res.amb.L && res.amb.cands.length >= 2, res.amb.cands.join(" / "));
    ok("Constitucional: artigo sem lei é da CF", /Constitui/.test(res.dc || ""), res.dc);
    ok("marcação sem artigo puxa o artigo parecido (art. 37 da CF)", /Lei seca que trata disto — art\. 37/.test(res.s2));
    ok("art. 37, II só com caput + II", /> inciso II - a investidura/.test(res.s2));
    /* tela real: grava r1 numa aula da conta de TESTE e abre o resumo */
    await pc.evaluate(({ info, r1da, r1dc }) => { const R = resGet(info.da, info.aDa); R.r1 = { txt: r1da, at: Date.now() }; const Q = resGet(info.dc, info.aDc); Q.r1 = { txt: r1dc, at: Date.now() }; }, { info, r1da, r1dc });
    const abre = async (sid, c) => { await pc.evaluate(({ sid, c }) => { UI.rsSid = sid; UI.rsAula = c; UI.rsF = "tudo"; UI.rsSt = 1; A.tab({ dataset: { t: "resumos" } }); }, { sid, c }); await pc.waitForTimeout(1500); };
    await abre(info.da, info.aDa);
    const tela = await pc.evaluate(() => { const o = document.querySelector(".rsout"); return o ? o.innerText : "(sem .rsout)"; });
    ok("na tela do Resumo 1 aparece a lei seca junto do ponto", /Cargo público é o conjunto/.test(tela) && /Fundamento/.test(tela), tela.slice(0, 200).replace(/\n/g, " / "));
    const el = pc.locator(".rsout blockquote.lei").first(); if (await el.count()) { await el.scrollIntoViewIfNeeded(); await pc.waitForTimeout(400); }
    await pc.screenshot({ path: OUT + "/resumo1-computador.png" });
    /* tocar no art. 2º (sem lei) abre a pergunta */
    const lk = pc.locator('.rsout .art-lk[data-n="2"]').first();
    if (await lk.count()) { await lk.scrollIntoViewIfNeeded(); await lk.click(); await pc.waitForTimeout(700);
      const q = await pc.evaluate(() => ($("layer3").innerText || ""));
      ok("tocar no art. 2º abre 'De qual lei é'", /De qual lei é o art\. 2/.test(q), q.slice(0, 120).replace(/\n/g, " / "));
      await pc.screenshot({ path: OUT + "/pergunta-lei.png" });
      await pc.locator("#layer3 button[data-a=artEsc]", { hasText: "9.784" }).first().click(); await pc.waitForTimeout(800);
      const q2 = await pc.evaluate(() => ($("layer3").innerText || ""));
      ok("depois de escolher, abre o art. 2º da 9.784", /princípios da legalidade, finalidade/.test(q2), q2.slice(0, 120).replace(/\n/g, " / "));
      await pc.evaluate(() => { $("layer3").innerHTML = "" }); await pc.waitForTimeout(800);
      const t2 = await pc.evaluate(() => document.querySelector(".rsout").innerText);
      ok("depois da escolha, o Resumo 1 já traz o art. 2º da 9.784 escrito", /Fundamento — art\. 2 da Lei nº 9\.784/.test(t2));
    } else ok("link do art. 2º", false, "não achei");
    await abre(info.dc, info.aDc);
    const el2 = pc.locator(".rsout blockquote.lei").first(); if (await el2.count()) { await el2.scrollIntoViewIfNeeded(); await pc.waitForTimeout(300); }
    await pc.screenshot({ path: OUT + "/resumo1-semelhanca.png" });
    /* celular */
    const C = await H.aluno(br, BASE, { banco: A.B, celular: true }); const ce = await C.ctx.newPage(); await P.entrar(ce, BASE, "lei@exemplo.test");
    await ce.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 40000 }); await ce.waitForTimeout(2500); await P.fecharJanelas(ce);
    await ce.evaluate(({ info, r1da }) => { const mk = (nome, url, sid, arts) => { const id = "c" + Math.random().toString(36).slice(2, 8); D["lei-" + id] = { id, nome, url, sid, at: Date.now(), intro: "", arts: arts.map((a, i) => ({ i, n: a[0], h: "", t: a[1] })), biz: {} }; };
      mk("Lei 8.112/1990 (servidores federais)", "https://www.planalto.gov.br/ccivil_03/leis/l8112cons.htm", info.da, [["3", "Cargo público é o conjunto de atribuições e responsabilidades previstas na estrutura organizacional que devem ser cometidas a um servidor."], ["5", "São requisitos básicos para investidura em cargo público:\nI - a nacionalidade brasileira;\nV - a idade mínima de dezoito anos;"]]);
      mk("Lei 9.784/1999 (processo administrativo)", "https://www.planalto.gov.br/ccivil_03/leis/l9784.htm", info.da, [["5", "O processo administrativo pode iniciar-se de ofício ou a pedido de interessado."]]);
      LEI_REG_C.t = 0; resGet(info.da, info.aDa).r1 = { txt: r1da, at: Date.now() }; }, { info, r1da });
    await ce.evaluate(({ sid, c }) => { UI.rsSid = sid; UI.rsAula = c; UI.rsF = "tudo"; UI.rsSt = 1; A.tab({ dataset: { t: "resumos" } }); }, { sid: info.da, c: info.aDa }); await ce.waitForTimeout(1800);
    const el3 = ce.locator(".rsout blockquote.lei").first(); if (await el3.count()) { await el3.scrollIntoViewIfNeeded(); await ce.waitForTimeout(300); }
    await ce.screenshot({ path: OUT + "/resumo1-celular.png" });
    const mh = await pc.evaluate(({ info }) => leiMarcaHTML(info.dc, info.aDc, "a investidura em cargo ou emprego público depende de aprovação prévia em concurso público de provas ou de provas e títulos"), { info });
    ok("Minha leitura: marcação crua ganha o artigo parecido", /art\. 37/.test(mh) && /inciso II/.test(mh), mh.slice(0, 160));
    const mh2 = await pc.evaluate(({ info }) => leiMarcaHTML(info.dc, info.aDc, "texto qualquer de contabilidade sobre ativo imobilizado e depreciação acumulada"), { info });
    ok("marcação sem relação com a lei não ganha artigo", mh2 === "", mh2.slice(0, 120));
    ok("sem erros de script", !A.erros.length && !C.erros.length, [...A.erros, ...C.erros].slice(0, 3).join(" || "));
  } catch (e) { F++; console.log("ERRO", e); }
  finally { await br.close(); srv.close(); console.log(F ? F + " falha(s)" : "tudo passou"); process.exit(F ? 1 : 0); }
})();
