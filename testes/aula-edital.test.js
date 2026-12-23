/* Teste automático: aula do curso × assunto do edital × PDF (A Jornada).
   Casos reais da conta do presidente (23/12/2026):
     1) "Nacionalidade" não pode ligar ao assunto "Sistema Tributário Nacional" (radical parecido não basta);
     2) o assunto sem aula correspondente fica sem ligação, ou vai para a aula que de fato o cobre;
     3) PDF com o nome da aula do curso ("7. Nacionalidade.pdf") nunca aparece como "PDF ≠",
        mesmo se o conteúdo conversar com outro assunto do edital;
     4) a limpeza do aviso não se repete: depois da 1ª passada, o PDF não pede releitura de novo.
   Como rodar (na pasta do site):  npx http-server -p 8099 -s &   e depois  node testes/aula-edital.test.js */
const {chromium}=require(process.env.PLAYWRIGHT||"playwright");
const URL=process.env.SITE||"http://localhost:8099/index.html";
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||undefined,args:["--no-sandbox"]});
  const p=await (await b.newContext()).newPage();const errs=[];p.on("pageerror",e=>errs.push(String(e)));
  await p.route(/^https?:\/\/(?!localhost)/,r=>r.abort());
  await p.goto(URL,{waitUntil:"domcontentloaded"});await p.waitForTimeout(6000);
  const r=await p.evaluate(()=>{const S=ED[0],sid=S.id,old=S.t;
    S.t=[["Supremacia da Constituição",[]],["Nacionalidade: brasileiros natos e naturalizados",[]],["Sistema Tributário Nacional: disposições gerais",[]],["Poder constituinte",[]]];
    const out={};
    out.ok1=!topOK("Nacionalidade",S.t[2][0]);
    out.ok2=topOK("Nacionalidade",S.t[1][0]);
    out.ok3=topOK("Sistema Tributário Nacional. Disposições gerais. Repartição das receitas",S.t[2][0]);
    const rows=[{c:"07",d:"Nacionalidade",tp:[]},{c:"18",d:"Sistema Tributário Nacional. Disposições gerais",tp:[]},{c:"23",d:"Controle de Constitucionalidade",tp:[]}];
    rows.forEach(a=>{a.tp=courseTopics(sid,a.d)});fillUncovered(sid,rows);
    out.nac=rows[0].tp.slice();out.stn=rows[1].tp.slice();out.ctl=rows[2].tp.slice();
    out.nacSemSTN=!rows[0].tp.includes(2);out.stnTem=rows[1].tp.includes(2);out.ctlSemPC=!rows[2].tp.includes(3);
    const au={c:"07",d:"Nacionalidade",tp:[1]};
    out.nome=pdfNameFits({name:"7. Nacionalidade.pdf"},au)&&pdfNameFits({name:"1.  3.2.1. Ingressos e receitas públicos.pdf"},{d:"3.2.1. Ingressos e receitas públicos: conceitos"})&&!pdfNameFits({name:"8. Direitos Políticos.pdf"},au);
    /* 4) aviso de assunto num PDF com o nome da aula: some na 1ª passada e a 2ª não mexe em nada */
    const C=core();C.courses=C.courses||{};const keep=C.courses[sid];
    C.courses[sid]={list:[{id:"tc1",role:"principal",plat:"Estratégia Concursos",nome:"Direito Constitucional para Receita Federal",fase:"pos",aulas:[["07","Nacionalidade",[1]],["18","Sistema Tributário Nacional",[2]]],metas:false}]};for(const k in AU_C)delete AU_C[k];
    D["pdf-tz1"]={id:"tz1",sid,aula:"07",name:"7. Nacionalidade.pdf",pages:30,title:"Nacionalidade",disp:"Nacionalidade",tcn:[0,2,9,0],
      warn:[{k:"aula",v:"18",msg:"O assunto do PDF fala mais de “Sistema Tributário Nacional”, e a Aula 07 é sobre “Nacionalidade”."}],
      pend:{sid,aula:"18",tops:[2],conf:1,linked:1,why:["warn"],alt:[{aula:"07"}]}};touch("pdf-tz1");
    let n=0;const T0=window.touch;window.touch=k=>{if(k==="pdf-tz1")n++;return T0(k)};
    try{fixStalePdfs()}catch(e){out.erro4=String(e)}const q=D["pdf-tz1"];out.semAviso=!q.warn&&!q.pend;out.semFit=!pdfFit(q);
    const n1=n;try{fixStalePdfs()}catch(e){}out.naoRepete=n===n1;window.touch=T0;
    delete D["pdf-tz1"];touch("pdf-tz1");if(keep)C.courses[sid]=keep;else delete C.courses[sid];for(const k in AU_C)delete AU_C[k];
    /* 5) nome da matéria = nome do curso quando o edital junta duas ("Direito Tributário e Previdenciário" → "Direito Tributário"),
          mas não quando outro curso da matéria cobre a parte que sairia (Raciocínio Lógico + Estatística) */
    const S1=ED[1],S2=ED[2],sn1=S1.n,sn2=S2.n,k1=C.courses[S1.id],k2=C.courses[S2.id];S1.n="Direito Tributário e Previdenciário";S2.n="Raciocínio Lógico-Matemático e Estatística";
    const cc=(nome,fase,role)=>({id:uid().slice(0,6),plat:"Estratégia Concursos",nome,fase,role,metas:false,aulas:[["01","Aula",[]]]});
    C.courses[S1.id]={list:[cc("Direito Tributário para Receita Federal (Analista Tributário)","pos","principal")]};
    C.courses[S2.id]={list:[cc("Raciocínio Lógico Matemático para Receita Federal (Analista Tributário)","pos","principal"),cc("Estatística para Receita Federal (Analista Tributário)","pos","complementar")]};
    subjNameFix(1);out.nomeTrib=S1.n==="Direito Tributário";out.nomeRlm=S2.n==="Raciocínio Lógico-Matemático e Estatística";
    S1.n=sn1;S2.n=sn2;if(k1)C.courses[S1.id]=k1;else delete C.courses[S1.id];if(k2)C.courses[S2.id]=k2;else delete C.courses[S2.id];
    /* 6) mesma matéria, dois professores com assuntos que se completam (Legislação Tributária + Reforma Tributária):
          entram os dois na sequência, sem colidir a numeração e com o professor identificado;
          curso que repete o conteúdo (Previdenciário com outro professor) continua separado */
    const S3=ED[3],k3=C.courses[S3.id];
    const lt=Object.assign(cc("Legislação Tributária para Receita Federal (Analista Tributário)","pos","principal"),{prof:"Fábio Dutra",aulas:[["01","Apresentação do Curso",[]],["02","IPI – Parte 1",[]],["03","Imposto de Renda – Noções Gerais",[]]]});
    const ltc=Object.assign(cc("Reforma Tributária (EC nº 132/2023 e LC nº 214/2025) para Receita Federal","pos","complementar"),{prof:"Eduardo da Rocha",aulas:[["00","LTC - Aula 00 - Reforma Tributária na CF",[]],["01","Aula 01 - CBS - LC 214/2025",[]]]});
    const rep=Object.assign(cc("Legislação Tributária Federal","pos","complementar"),{prof:"Outro Professor",aulas:[["01","IPI – Parte 1",[]],["02","Imposto de Renda – Noções Gerais",[]]]});
    C.courses[S3.id]={list:[lt,ltc,rep]};for(const k in AU_C)delete AU_C[k];
    const A3=AU(S3.id);out.ltTotal=A3.length===5;out.ltCodes=new Set(A3.map(a=>a.c)).size===A3.length;
    out.ltLabel=auLabel(S3.id,A3[3].c)==="Aula 04 · Prof. Eduardo da Rocha";out.ltRepete=!A3.some(a=>a.course&&a.course===rep);
    if(k3)C.courses[S3.id]=k3;else delete C.courses[S3.id];for(const k in AU_C)delete AU_C[k];
    S.t=old;return out});
  const fails=Object.entries(r).filter(([k,v])=>typeof v==="boolean"&&!v).map(([k])=>k);
  if(errs.length)fails.push("erros: "+errs.join(" | "));
  console.log(JSON.stringify(r));console.log(fails.length?"FALHOU · "+fails.join(", "):"PASSOU · aula × edital × PDF");
  await b.close();process.exit(fails.length?1:0)})();
