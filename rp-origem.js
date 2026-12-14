/* rp-origem.js · Grupo RP · de qual anúncio veio a venda (14/12/2026)
   Sem cookie e sem pixel: guarda no aparelho só os parâmetros utm_* do link do anúncio (por 30 dias)
   e os repassa quando a pessoa:
   - abre o WhatsApp (wa.me): acrescenta "(ref: campanha/anúncio)" no fim da mensagem;
   - vai para o pagamento na Kiwify ou Hotmart: acrescenta utm_* (Kiwify) e src/sck (Hotmart), que aparecem no relatório de vendas.
   Para funcionar, os anúncios precisam ter utm_source, utm_campaign e utm_content no link. */
(function(){
  var K="rpOrigem1",DIAS=30;
  function ler(){try{var o=JSON.parse(localStorage.getItem(K)||"null");if(o&&Date.now()-o.t<DIAS*864e5)return o}catch(e){}return null}
  try{var q=new URLSearchParams(location.search),o={},tem=0;
    ["utm_source","utm_medium","utm_campaign","utm_content","utm_term"].forEach(function(k){var v=q.get(k);if(v){o[k]=v.slice(0,80);tem=1}});
    if(tem){o.t=Date.now();localStorage.setItem(K,JSON.stringify(o))}}catch(e){}
  function ajusta(u){var o=ler();if(!o||!u)return u;
    try{var x=new URL(u,location.href),h=x.hostname;
      if(/(^|\.)wa\.me$|api\.whatsapp\.com$/.test(h)){var t=x.searchParams.get("text")||"",ref=[o.utm_campaign,o.utm_content].filter(Boolean).join("/")||o.utm_source;
        if(ref&&t.indexOf("(ref:")<0){x.searchParams.set("text",(t?t+" ":"")+"(ref: "+ref+")")}return x.toString()}
      if(/kiwify\.com\.br$/.test(h)){["utm_source","utm_medium","utm_campaign","utm_content","utm_term"].forEach(function(k){if(o[k]&&!x.searchParams.get(k))x.searchParams.set(k,o[k])});return x.toString()}
      if(/hotmart\.com$/.test(h)){var s=[o.utm_source,o.utm_campaign,o.utm_content].filter(Boolean).join("_").replace(/[^\w-]/g,"").slice(0,30);if(s&&!x.searchParams.get("src"))x.searchParams.set("src",s);if(s&&!x.searchParams.get("sck"))x.searchParams.set("sck",s);return x.toString()}
    }catch(e){}return u}
  document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest("a[href]");if(!a)return;var n=ajusta(a.href);if(n!==a.href)a.href=n},true);
  var op=window.open;window.open=function(u){var a=[].slice.call(arguments);if(typeof u==="string")a[0]=ajusta(u);return op.apply(window,a)};
  window.rpOrigem={ler:ler,ajusta:ajusta};
})();
