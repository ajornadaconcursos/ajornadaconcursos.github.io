"""Gera PDFs de aula falsos (texto simples, várias páginas) para os testes. Uso: python3 gerar-pdfs.py PASTA [quantidade] [paginas] [MB de enchimento, como as imagens de um PDF real]"""
import sys, os, zlib
pasta = sys.argv[1]; n = int(sys.argv[2]) if len(sys.argv) > 2 else 23; pag = int(sys.argv[3]) if len(sys.argv) > 3 else 60; mb = float(sys.argv[4]) if len(sys.argv) > 4 else 0
mats = ["Direito Tributário", "Contabilidade Geral", "Direito Constitucional", "Direito Administrativo", "Economia", "Auditoria Fiscal", "Estatística e Probabilidade", "Finanças Públicas"]
os.makedirs(pasta, exist_ok=True)
def pdf(path, titulo, paginas):
    objs = []
    def add(b): objs.append(b); return len(objs)
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    kids = []; pages_id = len(objs) + 1 + 2 * paginas + 0
    contents = []
    for p in range(paginas):
        linhas = [f"{titulo} - pagina {p+1}"] + [f"Art. {p*30+i}. O tributo e toda prestacao pecuniaria compulsoria, em moeda ou cujo valor nela se possa exprimir {i}." for i in range(30)]
        s = "BT /F1 10 Tf 40 800 Td 12 TL " + " ".join("(" + l.replace("(", "").replace(")", "") + ") '" for l in linhas) + " ET"
        z = zlib.compress(s.encode("latin-1"))
        c = add(b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(z) + z + b"\nendstream")
        contents.append(c)
    if mb: z = os.urandom(int(mb * 1048576)); add(b"<< /Length %d >>\nstream\n" % len(z) + z + b"\nendstream")
    pages_id = len(objs) + paginas + 1
    for c in contents:
        kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>" % (pages_id, font, c)))
    assert add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d >>" % len(kids)) == pages_id
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out = bytearray(b"%PDF-1.4\n"); offs = []
    for i, o in enumerate(objs):
        offs.append(len(out)); out += b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)
    open(path, "wb").write(out)
for i in range(n):
    m = mats[i % len(mats)]
    pdf(os.path.join(pasta, f"Aula {i//len(mats):02d} - {m} - parte {i+1}.pdf"), f"{m} - Aula {i//len(mats):02d}", pag + (i * 7) % 40)
print("ok", n)
