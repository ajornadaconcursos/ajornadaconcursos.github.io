/* Abre todas as telas do painel em um modo e confere: sem erro de programa, tela com conteúdo e sem "undefined", "NaN" ou "[object Object]" à vista. */
const TELAS = ["meta", "materiais", "cadernos", "resumos", "mapas", "leiseca", "discursiva", "lexis", "revisoes", "erradas", "reforcos", "simulados", "provas", "mural", "arena",
  "rotina", "jornada", "edital", "incidencia", "concurso", "arquivo", "desempenho", "pontos", "comparativo", "motivacao", "assinatura", "tutorial"];
async function modo(p, m) {
  /* liga o modo pelos mesmos botões do menu; o Método TDAH só liga numa conta liberada (no teste: tdah.teste@exemplo.test com a opção tdah do harness) */
  await p.evaluate(async m => {
    const want = { claro: m === "claro", pos: m === "pos", tdah: m === "tdah" };
    if (LAV() !== want.claro) A.lavTg();
    if (POS() !== want.pos) A.posTg();
    if (!!TDON() !== want.tdah && (TDOK() || !want.tdah)) A.tdTg();
    try { $("layer3").innerHTML = ""; } catch (e) { }
    render();
  }, m);
  await p.waitForTimeout(700);
}
async function varrer(p, erros, rotulo, fotos) {
  const out = [];
  for (const t of TELAS) {
    const e0 = erros.length;
    const r = await p.evaluate(async t => {
      if (typeof JX_TAB_OK === "function" && !JX_TAB_OK(t)) return { pulou: 1 };
      try { $("layer3").innerHTML = ""; } catch (e) { }
      TAB = t; try { history.replaceState(null, "", "#" + t); } catch (e) { }
      try { render(); } catch (e) { return { erro: String(e && e.stack || e).slice(0, 300) }; }
      await new Promise(r => setTimeout(r, 900));
      const main = document.querySelector("main") || document.getElementById("view") || document.body;
      const txt = main.innerText || "";
      const ruim = (txt.match(/\bundefined\b|\bNaN\b|\[object Object\]/g) || []);
      return { tam: txt.trim().length, ruim: [...new Set(ruim)], ctx: ruim.length ? txt.slice(Math.max(0, txt.search(/\bundefined\b|\bNaN\b|\[object Object\]/) - 60), txt.search(/\bundefined\b|\bNaN\b|\[object Object\]/) + 40).replace(/\s+/g, " ") : "" };
    }, t);
    if (fotos) await p.screenshot({ path: `${fotos}/${rotulo}-${t}.jpg`, type: "jpeg", quality: 55 }).catch(() => { });
    const novos = erros.slice(e0);
    const falha = r.erro || novos.length || (r.ruim && r.ruim.length) || (!r.pulou && r.tam < 40);
    out.push({ tela: t, ok: !falha, pulou: !!r.pulou, det: r.erro || (novos.length ? "erro de programa: " + novos[0] : "") || (r.ruim && r.ruim.length ? "texto quebrado na tela: " + r.ruim.join(",") + " … " + r.ctx : "") || (!r.pulou && r.tam < 40 ? "tela vazia" : "") });
  }
  return out;
}
module.exports = { TELAS, modo, varrer };
