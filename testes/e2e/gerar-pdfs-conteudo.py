"""PDFs de aula com conteúdo real de cada matéria (texto escrito para o teste) e nomes de arquivo como os dos cursos,
   sem o nome da matéria. Serve para conferir se cada PDF vai para a matéria certa.
   Uso: python3 gerar-pdfs-conteudo.py PASTA [capa] [zero]   (zero: numera as aulas a partir da Aula 00, como no Estratégia) → cria PASTA/<materia>/NN. Titulo.pdf
   Com "capa", a primeira página traz o cabeçalho do curso como nos PDFs do Estratégia ("Direito Constitucional p/ SEFAZ ...")."""
import sys, os, zlib, unicodedata
TX = {
 "Direito Constitucional": [("Direitos e Deveres Individuais e Coletivos", "Art. 5o da Constituicao Federal: todos sao iguais perante a lei, sem distincao de qualquer natureza, garantindo-se aos brasileiros e aos estrangeiros residentes no Pais a inviolabilidade do direito a vida, a liberdade, a igualdade, a seguranca e a propriedade. Remedios constitucionais: habeas corpus, mandado de seguranca, habeas data, mandado de injuncao e acao popular. Direitos fundamentais tem aplicabilidade imediata. Clausulas petreas. Poder constituinte originario e derivado."),
   ("Organizacao do Estado", "Federacao: Uniao, Estados, Distrito Federal e Municipios, todos autonomos nos termos da Constituicao. Competencias privativas da Uniao (art. 22), competencias comuns (art. 23) e concorrentes (art. 24). Intervencao federal. Constituicao Federal de 1988."),
   ("Poder Legislativo e Processo Legislativo", "Congresso Nacional, Camara dos Deputados e Senado Federal. Emendas a Constituicao, leis complementares, leis ordinarias, medidas provisorias e decretos legislativos. Comissoes parlamentares de inquerito. Imunidades parlamentares. Constituicao Federal."),
   ("Controle de Constitucionalidade", "Acao direta de inconstitucionalidade, acao declaratoria de constitucionalidade e arguicao de descumprimento de preceito fundamental no Supremo Tribunal Federal. Controle difuso e concentrado. Clausula de reserva de plenario. Sumula vinculante. Constituicao.")],
 "Direito Administrativo": [("Atos Administrativos", "Atos administrativos: competencia, finalidade, forma, motivo e objeto. Atributos: presuncao de legitimidade, imperatividade, autoexecutoriedade. Anulacao e revogacao. Poder de policia, poder hierarquico e poder disciplinar da Administracao Publica."),
   ("Licitacoes e Contratos (Lei 14.133)", "Lei 14.133/2021: modalidades de licitacao pregao, concorrencia, concurso, leilao e dialogo competitivo. Contratacao direta: dispensa e inexigibilidade. Contratos administrativos e clausulas exorbitantes. Agente de contratacao."),
   ("Agentes Publicos e Lei 8.112", "Lei 8.112/90: provimento, posse, exercicio, estagio probatorio, estabilidade. Regime disciplinar do servidor publico, processo administrativo disciplinar, sindicancia. Improbidade administrativa (Lei 8.429)."),
   ("Responsabilidade Civil do Estado", "Responsabilidade objetiva da Administracao Publica, teoria do risco administrativo, art. 37 paragrafo 6o. Acao regressiva contra o agente. Servicos publicos, concessao e permissao (Lei 8.987).")],
 "Direito Tributário": [("Sistema Tributario Nacional e Tributo", "Codigo Tributario Nacional, art. 3o: tributo e toda prestacao pecuniaria compulsoria. Especies tributarias: impostos, taxas, contribuicoes de melhoria, emprestimos compulsorios e contribuicoes especiais. Competencia tributaria."),
   ("Limitacoes ao Poder de Tributar", "Principios da legalidade, anterioridade anual e nonagesimal, irretroatividade, isonomia e vedacao ao confisco. Imunidades tributarias reciprocas, templos, partidos, livros. CTN."),
   ("Obrigacao e Credito Tributario", "Fato gerador, sujeito passivo, contribuinte e responsavel. Lancamento de oficio, por declaracao e por homologacao. Suspensao, extincao e exclusao do credito tributario. Decadencia e prescricao no CTN.")],
 "Contabilidade Geral": [("Patrimonio e Balanco Patrimonial", "Patrimonio: bens, direitos e obrigacoes. Ativo, passivo e patrimonio liquido. Balanco patrimonial, ativo circulante e nao circulante. Lancamentos de debito e credito, partidas dobradas, razonete e balancete de verificacao."),
   ("Demonstracao do Resultado (DRE)", "Receita bruta, deducoes, custo das mercadorias vendidas, lucro bruto, despesas operacionais. DRE e DFC. Regime de competencia. Depreciacao, amortizacao e exaustao. CPC 00 e Lei 6.404.")],
 "Economia": [("Oferta, Demanda e Elasticidade", "Microeconomia: curva de demanda, curva de oferta, equilibrio de mercado, excedente do consumidor. Elasticidade-preco da demanda, bens normais, inferiores, substitutos e complementares. Estruturas de mercado: monopolio, oligopolio."),
   ("Macroeconomia e Contas Nacionais", "Produto interno bruto, renda nacional, consumo, investimento, gastos do governo e exportacoes liquidas. Modelo IS-LM, politica monetaria e politica fiscal, inflacao e taxa de juros. Balanco de pagamentos.")],
 "Estatística e Probabilidade": [("Estatistica Descritiva", "Media aritmetica, mediana, moda, variancia, desvio padrao e coeficiente de variacao. Quartis e box plot. Distribuicao de frequencias e histograma."),
   ("Probabilidade e Distribuicoes", "Probabilidade condicional, teorema de Bayes, eventos independentes. Distribuicao binomial, Poisson e distribuicao normal, padronizacao Z. Esperanca e variancia de variavel aleatoria. Intervalo de confianca e teste de hipoteses.")],
}
def pdf(path, titulo, texto, paginas=30, capa=""):
    objs = []
    def add(b): objs.append(b); return len(objs)
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"); contents = []
    palavras = texto.split()
    for p in range(paginas):
        linhas = ([titulo, capa or "Curso regular - Aula"] if p == 0 else [(capa + " - " if capa and p < 3 else "") + titulo + " - pagina %d" % (p + 1)])
        for i in range(34): linhas.append(" ".join(palavras[(i * 11 + p * 5) % len(palavras):][:12]))
        s = "BT /F1 10 Tf 40 800 Td 12 TL " + " ".join("(" + l.replace("(", "").replace(")", "") + ") '" for l in linhas) + " ET"
        z = zlib.compress(s.encode("latin-1")); contents.append(add(b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(z) + z + b"\nendstream"))
    pages_id = len(objs) + paginas + 1; kids = []
    for c in contents: kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>" % (pages_id, font, c)))
    add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d >>" % len(kids)); cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out = bytearray(b"%PDF-1.4\n"); offs = []
    for i, o in enumerate(objs): offs.append(len(out)); out += b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x); open(path, "wb").write(out)
base = sys.argv[1]; CAPA = "capa" in sys.argv[2:]; Z = 0 if "zero" in sys.argv[2:] else 1
sem = lambda t: unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
for m, aulas in TX.items():
    d = os.path.join(base, m); os.makedirs(d, exist_ok=True)
    for i, (t, tx) in enumerate(aulas):
        pdf(os.path.join(d, "%d. %s.pdf" % (i + Z, t)), "Aula %02d - %s" % (i + Z, t), tx, 24 + i * 3, ("%s p/ SEFAZ (Auditor Fiscal) - Pos-Edital - Prof. Teste" % sem(m)) if CAPA else "")
print("ok")
