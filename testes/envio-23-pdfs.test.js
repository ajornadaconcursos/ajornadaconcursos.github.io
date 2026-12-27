/* Teste automático do envio de PDFs (A Jornada).
   Envia 23 PDFs em "Todas as matérias · descobrir sozinho" com:
     1) a IA sem responder nunca;
     2) a IA sem responder e a gravação no aparelho travada;
     3) restos de uma tentativa interrompida na fila.
   Passa se os 23 terminarem em menos de 3 minutos em cada caso, sem erro na página.
   Como rodar (na pasta do site):  npx http-server -p 8099 -s &   e depois
     PDF_DIR=/pasta/com/pdfs node testes/envio-23-pdfs.test.js
   Precisa de alguns PDFs de texto na PDF_DIR (repete e muda o tamanho de cada um para virarem 23 arquivos diferentes). */
const fs=require("fs"),path=require("path");
const {chromium}=require(process.env.PLAYWRIGHT||"playwright");
const DIR=process.env.PDF_DIR,URL=process.env.SITE||"http://localhost:8099/index.html";
const src=fs.readdirSync(DIR).filter(f=>/\.pdf$/i.test(f)).map(f=>fs.readFileSync(path.join(DIR,f)).toString("base64"));
if(!src.length)throw new Error("Nenhum PDF em PDF_DIR");
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||undefined,args:process.env.HTTPS_PROXY?["--proxy-server="+process.env.HTTPS_PROXY]:[]});
  let fail=0;
  for(const caso of ["ia-muda","ia-muda+gravacao-travada","restos-na-fila"]){
    const p=await (await b.newContext()).newPage();const errs=[];p.on("pageerror",e=>errs.push(String(e)));
    await p.goto(URL,{waitUntil:"load"});await p.waitForTimeout(2500);
    await p.evaluate(caso=>{SAMPLE=Object.assign(()=>new Promise(()=>{}),{json:()=>new Promise(()=>{})});AI_OFF=0;
      if(caso.includes("gravacao"))indexedDB.open=()=>({});
      if(caso==="restos-na-fila")localStorage.setItem(UPQK(),JSON.stringify([{id:"resto1",name:"velho.pdf",sid:"*",aula:""}]))},caso);
    const t0=Date.now();
    await p.evaluate(src=>{const fs=[];for(let i=0;i<23;i++){const bin=Uint8Array.from(atob(src[i%src.length]),c=>c.charCodeAt(0));
        fs.push(new File([bin,new Uint8Array(i+1)],`Aula ${String(i+1).padStart(2,"0")} teste.pdf`,{type:"application/pdf"}))}
      window.__fim=addPdfs(fs,"*","")},src);
    let ok=true;try{await p.waitForFunction(()=>!UP_RUN,null,{timeout:180000})}catch(e){ok=false}
    const r=await p.evaluate(()=>({res:(LASTRES&&LASTRES.RES||[]).length,pdfs:PDFS().length,msg:upMsg}));
    const s=((Date.now()-t0)/1000).toFixed(0);
    const pass=ok&&r.res===23&&!errs.length;if(!pass)fail++;
    console.log(`${pass?"PASSOU":"FALHOU"} · ${caso} · ${s}s · ${r.res} de 23 com resultado · ${r.pdfs} no painel${ok?"":" · parou em: "+r.msg}${errs.length?" · erros: "+errs.join(" | "):""}`);
    await p.close()}
  await b.close();process.exit(fail?1:0)})();
