/* A JORNADA — teste de ponta a ponta do caminho do aluno. Rode antes de cada publicação.
   Como rodar (na pasta do site):   node testes/e2e/percurso.test.js
   Opções:  COMPLETO=1  também varre todas as telas no celular e nos 4 modos (mais lento, ~15 min)
            SITE_ROOT=/outra/pasta  testa outra cópia do site (ex.: um ramo antes de juntar)
   Precisa de: Node 18+, Playwright (npm i -D playwright) e Python 3 (gera os PDFs de teste).
   Não usa a conta real nem dados de alunos: o Supabase e a IA são trocados por versões de teste (harness.js).
   Sai com código 1 se algum cenário falhar e mostra o motivo em português. */
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const H = require("./harness.js"), P = require("./passos.js"), V = require("./varredura.js");
const PORT = +process.env.PORT || 8199, BASE = "http://localhost:" + PORT, COMPLETO = !!process.env.COMPLETO;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "jornada-teste-")), FOTOS = path.join(__dirname, "saida"); fs.mkdirSync(FOTOS, { recursive: true });
const R = []; const ok = (nome, passou, det) => { R.push({ nome, passou, det }); console.log(`${passou ? "PASSOU" : "FALHOU"} · ${nome}${det ? " · " + det : ""}`); };
const PDF23 = path.join(TMP, "pdfs23"), PDFC = path.join(TMP, "pdfs-materias");
execFileSync("python3", [path.join(__dirname, "gerar-pdfs.py"), PDF23, "23", "80", "2.5"]);
execFileSync("python3", [path.join(__dirname, "gerar-pdfs-conteudo.py"), PDFC, "capa"]);
const PDF0 = path.join(TMP, "pdfs-aula00"); execFileSync("python3", [path.join(__dirname, "gerar-pdfs-conteudo.py"), PDF0, "capa", "zero"]);
const ESP = { "Direito Constitucional": "Direito Constitucional", "Direito Administrativo": "Direito Administrativo", "Direito Tributário": "Direito Tributário", "Contabilidade Geral": "Contabilidade Geral e Avançada", "Economia": "Economia e Finanças Públicas", "Estatística e Probabilidade": "Estatística" };
let n = 0; const email = () => `aluno${Date.now()}${++n}@exemplo.test`;

async function novoAluno(br, opt = {}) {
  const A = await H.aluno(br, BASE, opt); const p = await A.ctx.newPage(); const em = opt.email || email();
  await P.cadastrar(p, BASE, em); await P.entrevista(p, { nome: "Teste" });
  if (opt.regular) { await p.locator("button.catr", { hasText: "Auditor Fiscal (Regular)" }).first().click(); await p.waitForTimeout(800); await P.c(p, "Criar e abrir", "button.btn.pri"); await p.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 }); await p.waitForTimeout(1500); }
  else await P.escolherConcurso(p);
  await P.concluirBoasVindas(p, opt.modo || "edital"); await P.fecharJanelas(p);
  return { A, p, email: em };
}
async function irPara(p, tab) { await P.fecharJanelas(p); await p.evaluate(t => { TAB = t; render(); }, tab); await p.waitForTimeout(800); }
async function enviar(p, files) {
  const sel = 'input[type=file][data-all="1"][accept*="pdf"]';
  /* logo depois da boas-vindas a plataforma às vezes ainda volta para Hoje: tenta abrir Materiais de novo antes de desistir */
  for (let i = 0; i < 4; i++) { await irPara(p, "materiais"); if (await p.locator(sel).count()) break; await p.waitForTimeout(2500); }
  await p.locator(sel).first().setInputFiles(files); await p.waitForTimeout(1500);
  await p.waitForFunction(() => !UP_RUN, null, { timeout: 240000 });
  return p.evaluate(() => (LASTRES.RES || []).map(r => ({ ok: !!r.ok, bad: !!r.bad, orig: r.orig || r.name, msg: r.msg })));
}
/* "Sair" pelo menu da conta; a página de entrada abre depois (para onde vai, tela de entrada ou de planos, não importa aqui) */
async function sair(p) { await p.evaluate(() => window.jxOut()); await p.waitForTimeout(3500); await p.waitForLoadState("load"); }
const marca = p => p.evaluate(() => ({ pdfs: PDFS().map(x => x.orig || x.name).sort(), materias: ED.length, metas: (core().metas || []).length, cs: (core().cs || {}).mode || "", claro: LAV(), plano: ACTIVE }));

(async () => {
  const srv = await H.servidor(PORT), br = await H.abrirNavegador();
  try {
    /* 1. Boas-vindas: cadastro, entrevista, concurso e a escolha "Pelo edital" fecha a janela */
    { const A = await H.aluno(br, BASE); const p = await A.ctx.newPage(); await P.cadastrar(p, BASE, email()); await P.entrevista(p, { nome: "Um" }); await P.escolherConcurso(p);
      await p.waitForSelector('#layer3 [data-a="csModo"]', { timeout: 15000 }); await p.locator('#layer3 [data-a="csModo"][data-v="edital"]').first().click(); await p.waitForTimeout(2500);
      const aberta = await p.locator('#layer3 [data-a="csModo"]').count(); await p.screenshot({ path: FOTOS + "/1-boas-vindas.jpg", type: "jpeg", quality: 60 });
      ok("cadastro, entrevista, concurso e escolha 'Pelo edital'", !aberta && !A.erros.length, aberta ? "a janela 'Como você quer que as suas metas sejam montadas?' não fecha depois de escolher 'Pelo edital'" : A.erros[0]); await A.ctx.close(); }

    /* 2. Todas as telas, sem erro de programa nem texto quebrado (pós-edital ligado, claro e TDAH) */
    { const devs = COMPLETO ? [false, true] : [false]; const modos = COMPLETO ? ["normal", "claro", "pos", "tdah"] : ["normal", "claro", "tdah"];
      for (const cel of devs) { const a = await novoAluno(br, { tdah: true, celular: cel, email: "tdah.teste@exemplo.test" }); await enviar(a.p, fs.readdirSync(PDFC + "/Direito Constitucional").map(f => PDFC + "/Direito Constitucional/" + f));
        for (const m of modos) { await V.modo(a.p, m); const L = await V.varrer(a.p, a.A.erros, (cel ? "celular-" : "computador-") + m, COMPLETO ? FOTOS : null); const ruins = L.filter(x => !x.ok);
          ok(`telas no ${cel ? "celular" : "computador"}, modo ${m} (${L.filter(x => !x.pulou).length} telas)`, !ruins.length, ruins.map(x => x.tela + ": " + x.det).join(" | ")); }
        await a.A.ctx.close(); } }

    /* 3. Volume: 23 PDFs de ~2,5 MB, IA sem responder nunca, e restos de um envio interrompido na fila */
    { const a = await novoAluno(br, { ia: { modo: "muda" } });
      await a.p.evaluate(() => localStorage.setItem(UPQK(), JSON.stringify([{ id: "resto1", name: "velho.pdf", sid: "*", aula: "" }])));
      const t0 = Date.now(); let res = [], erro = ""; try { res = await enviar(a.p, fs.readdirSync(PDF23).map(f => PDF23 + "/" + f)); } catch (e) { erro = "parou: " + String(e.message).slice(0, 120); }
      const s = (Date.now() - t0) / 1000, ruins = res.filter(r => r.bad); const no = await a.p.evaluate(() => PDFS().length).catch(() => 0);
      ok("23 PDFs com a IA sem responder e restos na fila", !erro && no >= 23 && !ruins.length && s < 180 && !a.A.erros.length, `${s.toFixed(0)} s · ${no} de 23 no painel${ruins.length ? " · com erro: " + ruins.map(r => r.orig).join(", ") : ""}${erro ? " · " + erro : ""}${a.A.erros[0] ? " · " + a.A.erros[0] : ""}`);
      /* 4. Recarregar a página não perde nada (e o modo claro continua) */
      await a.p.evaluate(() => { if (!LAV()) A.lavTg(); }); await a.p.waitForTimeout(4000); const m1 = await marca(a.p);
      await a.p.reload(); await a.p.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 30000 }); await a.p.waitForTimeout(2500); const m2 = await marca(a.p);
      ok("recarregar a página mantém PDFs, metas, modo e concurso", JSON.stringify(m1) === JSON.stringify(m2), JSON.stringify(m1) === JSON.stringify(m2) ? `${m2.pdfs.length} PDFs` : "antes " + JSON.stringify(m1).slice(0, 200) + " · depois " + JSON.stringify(m2).slice(0, 200));
      /* 5. Outra conta no mesmo navegador não vê nada da primeira; ao voltar, os dados da primeira estão lá */
      await sair(a.p);
      const outro = email(); await P.cadastrar(a.p, BASE, outro); await P.entrevista(a.p, { nome: "Outro" }); await P.escolherConcurso(a.p); await P.concluirBoasVindas(a.p);
      const viu = await a.p.evaluate(() => PDFS().length);
      await sair(a.p); await P.entrar(a.p, BASE, a.email); await a.p.waitForTimeout(6000);
      const volta = await a.p.evaluate(() => PDFS().length).catch(() => -1);
      ok("trocar de conta no mesmo navegador", viu === 0 && volta >= 23, `a segunda conta viu ${viu} PDFs da primeira · a primeira voltou com ${volta}`);
      await a.A.ctx.close(); }

    /* 6. Matéria certa: 17 PDFs de 6 matérias, com a capa do curso, enviados em "descobrir sozinho" */
    { const a = await novoAluno(br, { regular: true, modo: "curso" }); const files = Object.keys(ESP).flatMap(m => fs.readdirSync(PDFC + "/" + m).map(f => PDFC + "/" + m + "/" + f));
      await enviar(a.p, files); const L = await a.p.evaluate(() => PDFS().map(x => ({ o: x.orig || x.name, m: SUB(x.sid).n, pend: !!x.pend })));
      const errados = files.map(f => { const nm = path.basename(f), esp = ESP[path.basename(path.dirname(f))], r = L.find(x => x.o === nm); return !r ? nm + " (não entrou)" : r.m !== esp ? `${nm} → ${r.m}${r.pend ? " (sugerido)" : " (ligado direto)"}` : null; }).filter(Boolean);
      ok("cada PDF vai para a matéria certa (17 PDFs, 6 matérias)", !errados.length, errados.join(" | ")); await a.A.ctx.close(); }

    /* 7. Aba antiga aberta: o que foi feito na aba nova não pode sumir quando a aba antiga grava */
    { const a = await novoAluno(br); await a.p.waitForTimeout(2500); const b = await a.A.ctx.newPage(); await b.goto(BASE + "/"); await b.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 30000 }); await b.waitForTimeout(1500);
      /* o mesmo que marcar um assunto como estudado e criar uma revisão, em cada aba */
      const mexe = (pg, o) => pg.evaluate(o => { const c = core(); c.ed = c.ed || {}; c.ed["teste:" + o] = { stud: 1 }; REV().push({ id: "rev" + o, key: "rev" + o, label: "Revisão " + o, sid: ED[0].id, d0: today(), step: 0, done: false, kind: "err", note: "", as: "", aula: "", why: "" }); touch("core"); touch("rev"); }, o);
      await mexe(b, "nova"); await b.waitForTimeout(4500);
      await mexe(a.p, "antiga"); await a.p.waitForTimeout(5000);
      const c = await a.A.ctx.newPage(); await c.goto(BASE + "/"); await c.waitForFunction(() => typeof PULLED !== "undefined" && PULLED, null, { timeout: 30000 }); await c.waitForTimeout(1500);
      const r = await c.evaluate(() => ({ nova: !!(core().ed || {})["teste:nova"] && REV().some(x => x.id === "revnova"), antiga: !!(core().ed || {})["teste:antiga"] && REV().some(x => x.id === "revantiga") }));
      ok("aba antiga aberta não apaga o que foi feito na aba nova", r.nova && r.antiga && !a.A.erros.length, `${r.nova ? "" : "sumiu o que foi feito na aba nova; "}${r.antiga ? "" : "sumiu o que foi feito na aba antiga; "}${a.A.erros[0] || ""}`); await a.A.ctx.close(); }

    /* 8. IA com erro e IA lenta: pedir resumo, mapa, cartões e questões não trava a tela nem dá erro de programa */
    for (const modo of ["erro", "lenta"]) { const a = await novoAluno(br, { ia: { modo, atraso: 8000 } }); await enviar(a.p, [PDFC + "/Direito Constitucional/1. Direitos e Deveres Individuais e Coletivos.pdf"]);
      await a.p.waitForTimeout(modo === "lenta" ? 20000 : 6000);
      const tel = []; for (const t of ["resumos", "mapas", "revisoes", "simulados", "leiseca", "meta"]) { await irPara(a.p, t); const e0 = a.A.erros.length;
        const bts = await a.p.evaluate(() => [...document.querySelectorAll("#view [data-a]")].filter(b => /Gen$|AI$|^qzBuild$|^rsmPre$/.test(b.dataset.a) && !b.disabled && b.offsetParent).slice(0, 2).map(b => b.dataset.a));
        for (const ba of bts) { await a.p.locator(`#view [data-a="${ba}"]`).first().click().catch(() => { }); await a.p.waitForTimeout(modo === "lenta" ? 12000 : 4000); await P.fecharJanelas(a.p); }
        tel.push(t + ":" + (bts.join("+") || "sem botão de IA") + (a.A.erros.length > e0 ? " ERRO " + a.A.erros[e0] : "")); }
      ok(`IA ${modo === "erro" ? "com erro" : "lenta (8 s)"}: telas com botões de IA`, !a.A.erros.length, tel.join(" · ")); await a.A.ctx.close(); }

    /* 9. IA respondendo sobre outra matéria: bizu, fixação e questões de Contabilidade numa aula de Direito Tributário não podem ser salvos */
    { const a = await novoAluno(br, { regular: true, modo: "curso", ia: { modo: "ok" } }); await enviar(a.p, [PDF0 + "/Direito Tributário/0. Sistema Tributario Nacional e Tributo.pdf"]); await a.p.waitForTimeout(2000);
      const q = (s, c) => ({ s, o: [["A", "receita líquida menos custo das mercadorias vendidas"], ["B", "ativo menos passivo"], ["C", "patrimônio líquido"], ["D", "depreciação acumulada"], ["E", "despesas operacionais"]], k: "A", c, p: 1, as: "balanço", dif: "MEDIO" });
      a.A.ctrl.responder = b => { const t = JSON.stringify(b); return t.includes("FIXAÇÃO") ? JSON.stringify([{ s: "Sobre o balanço patrimonial: o ativo circulante reúne bens e direitos realizáveis em doze meses.", v: true, e: "Certo, critério de classificação do balanço patrimonial." }])
        : t.includes("INÉDITAS") ? JSON.stringify([q("A empresa Alfa apurou receita bruta, deduções e custo das mercadorias vendidas. O lucro bruto na DRE corresponde a:", "Resposta correta: A. Lucro bruto é a receita líquida menos o custo das mercadorias vendidas."), q("No balanço patrimonial, o ativo circulante reúne:", "Resposta correta: A. Classificação do balanço patrimonial e partidas dobradas.")])
        : "# Balanço patrimonial\n## Conceitos-chave\n- **Ativo**: bens e direitos controlados pela entidade.\n- **Passivo**: obrigações exigíveis com terceiros.\n- **Patrimônio líquido**: diferença entre ativo e passivo.\n## Alertas de prova\n- ATENÇÃO! Não confunda ativo com receita. Lançamentos seguem as partidas dobradas: débito e crédito."; };
      const r = await a.p.evaluate(async () => { const t = (tasksOf(core().cur) || []).find(x => SUB(x.sid).n === "Direito Tributário"); if (!t) return { semTarefa: 1 };
        delete t.bizu; delete t.fix; await genBizu(t); await genFix(t); await buildQuizGen(t);
        const fx = t.fix ? t.fix.L.map(x => x.s).join(" ") : "", qz = JSON.stringify(D).includes("Lucro bruto é a receita líquida");
        return { bizu: !!(t.bizu && /Balan/.test(t.bizu.txt)), fix: /balanço/i.test(fx), qz }; });
      ok("IA respondendo sobre outra matéria: nada é salvo na aula errada", !r.semTarefa && !r.bizu && !r.fix && !r.qz && !a.A.erros.length, r.semTarefa ? "a aula 00 não virou tarefa" : `${r.bizu ? "bizu de Contabilidade salvo; " : ""}${r.fix ? "fixação de Contabilidade salva; " : ""}${r.qz ? "questões de Contabilidade salvas; " : ""}${a.A.erros[0] || ""}`);
      /* simulado: as alternativas são embaralhadas; o comentário precisa citar as letras novas */
      const g = await a.p.evaluate(() => smExpLet("Resposta correta: A. As alternativas D e E estão erradas; a opção (C) erra o prazo.", [2, 0, 4, 1, 3]));
      ok("simulado: o comentário cita a mesma letra do gabarito depois de embaralhar", g === "Resposta correta: B. As alternativas E e C estão erradas; a opção (A) erra o prazo.", g); await a.A.ctx.close(); }

    /* 10. Aluno novo: nenhuma janela abre sozinha depois da boas-vindas; sem o PDF da Aula 00 o Hoje explica e oferece começar pela aula enviada */
    { const a = await novoAluno(br, { regular: true, modo: "curso" }); const jan = [];
      for (let i = 0; i < 8; i++) { await a.p.waitForTimeout(1500); const t = await a.p.evaluate(() => { const l = document.getElementById("layer3"); return (l && l.firstElementChild ? (l.querySelector("h3,h2") || l).innerText.slice(0, 40) : "") + (document.getElementById("tour5") ? " tour" : ""); }); if (t.trim()) jan.push(t.trim()); }
      await enviar(a.p, [PDF0 + "/Direito Tributário/1. Limitacoes ao Poder de Tributar.pdf"]); await irPara(a.p, "meta"); await a.p.waitForTimeout(1500);
      const m0 = await a.p.evaluate(() => core().metas.length), bt = await a.p.locator('[data-a="plPulo"]').count();
      if (bt) { await a.p.locator('[data-a="plPulo"]').first().click(); await a.p.waitForTimeout(2500); }
      const m1 = await a.p.evaluate(() => core().metas.length);
      ok("aluno novo: sem janelas seguidas e com caminho para começar sem a Aula 00", !jan.length && m0 === 0 && bt > 0 && m1 === 1 && !a.A.erros.length, `${jan.length ? "abriram sozinhas: " + [...new Set(jan)].join(", ") + "; " : ""}${bt ? "" : "sem o botão 'Começar pela aula'; "}metas antes ${m0}, depois ${m1} ${a.A.erros[0] || ""}`); await a.A.ctx.close(); }

    /* 11. Reta final (prova em menos de 30 dias, pós-edital): o Hoje diz por que não há meta e deixa estudar teoria mesmo assim */
    { const a = await novoAluno(br, { modo: "curso" }); await enviar(a.p, [PDF0 + "/Direito Tributário/0. Sistema Tributario Nacional e Tributo.pdf"]); await irPara(a.p, "meta"); await a.p.waitForTimeout(1500);
      const r = await a.p.evaluate(() => ({ reta: retaSemTeo(), metas: core().metas.length, card: !!document.querySelector(".sem-meta [data-a=retaTeo]") }));
      if (r.card) { await a.p.locator('[data-a="retaTeo"]').click(); await a.p.waitForTimeout(2500); }
      const m1 = await a.p.evaluate(() => core().metas.length);
      ok("reta final sem nada estudado: explica e deixa começar", !r.reta || (r.card && m1 >= 1 && !a.A.erros.length), r.reta ? `aviso ${r.card ? "aparece" : "NÃO aparece"} · metas depois: ${m1}` : "o concurso de teste não está na reta final hoje (cenário pulado)"); await a.A.ctx.close(); }
  } catch (e) { ok("o teste rodou até o fim", false, String(e && e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  finally { await br.close(); srv.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
  const f = R.filter(r => !r.passou); console.log(`\n${R.length - f.length} de ${R.length} cenários passaram.${f.length ? " Falharam: " + f.map(r => r.nome).join("; ") : ""}`);
  fs.writeFileSync(path.join(FOTOS, "resultado.json"), JSON.stringify(R, null, 1)); process.exit(f.length ? 1 : 0);
})();
