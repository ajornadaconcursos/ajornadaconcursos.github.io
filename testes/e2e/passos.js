/* Passos do aluno, feitos pela tela como uma pessoa faria. Usados pelo percurso.test.js. */
const c = (p, t, sel = "button") => p.locator(sel, { hasText: t }).first().click();
async function cadastrar(p, base, email, senha = "senha123") {
  await p.goto(base + "/?cadastro"); await p.waitForSelector("#jx-em", { timeout: 20000 });
  await p.fill("#jx-em", email); await p.fill("#jx-pw", senha); await p.fill("#jx-pw2", senha);
  await p.click("button.jxv-go");
  await p.waitForSelector('[data-k="ck"]', { timeout: 20000 });
  await p.check('[data-k="ck"]'); await p.check('[data-k="ck2"]'); await p.click('[data-k="ok"]');
}
async function entrar(p, base, email, senha = "senha123") {
  await p.goto(base + "/?entrar"); await p.waitForSelector("#jx-em", { timeout: 20000 });
  await p.fill("#jx-em", email); await p.fill("#jx-pw", senha); await p.click("button.jxv-go");
}
/* entrevista de boas-vindas (4 passos) */
async function entrevista(p, { nome = "Aluno Teste", fase = "Reta final" } = {}) {
  await p.waitForSelector("#obFull", { timeout: 30000 });
  await p.fill("#obFull", nome + " Completo"); await p.fill("#obN", nome); await p.selectOption("#peForm", { label: "Direito" }); await p.fill("#peRemP", "15000");
  await p.locator("button.ob-ch").nth(0).click(); await p.locator("button.ob-ch").nth(3).click();
  await c(p, "Continuar", "button.btn.pri"); await p.waitForTimeout(600);
  for (const t of ["Google", "Um tempo", "1 ou 2", "Normal", "Ampla concorrência"]) await c(p, t);
  await c(p, "Continuar", "button.btn.pri"); await p.waitForTimeout(600);
  await c(p, "Estratégia"); await c(p, "Continuar", "button.btn.pri"); await p.waitForTimeout(600);
  await c(p, "SEFAZ"); await c(p, fase); await p.locator("button.ob-ch", { hasText: "Sim" }).last().click();
  await c(p, "Escolher ou montar", "button.btn.pri"); await p.waitForSelector("#npQ", { timeout: 20000 });
}
/* escolhe um concurso da base pela busca e abre */
async function escolherConcurso(p, busca = "SEFAZ", item = "SEFAZ AL") {
  await p.fill("#npQ", busca); await p.waitForTimeout(800);
  await p.locator("button.catr", { hasText: item }).first().click(); await p.waitForTimeout(800);
  await c(p, "Criar e abrir", "button.btn.pri");
  await p.locator("button", { hasText: "Começar a subir" }).first().click({ timeout: 30000 });
  await p.waitForTimeout(1500);
}
/* fecha janelas de boas-vindas/dicas que aparecem na primeira visita */
/* o app só deixa fechar janela com ação do aluno (_jxIntentUntil); o teste marca a intenção como um toque em "Fechar" faria */
async function fecharJanelas(p) { await p.evaluate(() => { ["layer3", "layer"].forEach(id => { try { const L = $(id); L._jxIntentUntil = Date.now() + 3000; L.innerHTML = ""; } catch (e) { } }); }); }
/* responde as janelas de boas-vindas pelos botões delas: modo pelo edital ou pelo curso, matérias em estudo, cadernos do TEC, tour */
async function concluirBoasVindas(p, modo = "edital") {
  for (let i = 0; i < 10; i++) {
    await p.waitForTimeout(900);
    const sel = await p.evaluate(m => { const L = $("layer3"); if (!L || !L.firstElementChild) return "";
      const q = s => L.querySelector(s); const b = q(`[data-a="csModo"][data-v="${m}"]`) || q('[data-a="csSkip"]') || q('[data-a="csFim"]') ||
        [...L.querySelectorAll("button")].find(x => /Começar assim|Fechar|Entendi|Pular/i.test(x.innerText)) || q('[data-a="mxClose"],[aria-label^="Fechar"]');
      if (!b) return "?"; b.setAttribute("data-teste-clicar", "1"); return b.innerText.trim().slice(0, 30) || b.dataset.a; }, modo);
    if (!sel) { const t = await p.locator('button', { hasText: "Pular" }).first(); if (await t.isVisible().catch(() => false)) await t.click().catch(() => { }); break; }
    if (sel === "?") break;
    await p.locator('[data-teste-clicar="1"]').first().click(); 
  }
}
module.exports = { cadastrar, entrar, entrevista, escolherConcurso, fecharJanelas, concluirBoasVindas, c };
