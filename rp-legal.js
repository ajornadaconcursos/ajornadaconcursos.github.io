/* rp-legal.js · Grupo RP · kit legal mínimo (14/12/2026)
   1) Aviso de armazenamento: o site usa só o armazenamento necessário (sem cookies de publicidade).
      Aparece uma vez; ao tocar em "Entendi" some e fica guardado no aparelho.
   2) Formulários com o atributo data-rp-aceite ganham a caixa "Li e aceito a Política de privacidade",
      obrigatória para enviar.
   Configuração no próprio <script>: data-privacidade="privacidade.html" data-termos="termos.html"
   Se um dia entrar pixel da Meta ou Google Analytics, este aviso NÃO basta: precisa de consentimento antes de carregar. */
(function(){
  var s=document.currentScript||{};var d=(s.dataset||{});
  var pol=d.privacidade||"privacidade.html";
  var K="rpLegalOk1";
  function css(){if(document.getElementById("rpl-css"))return;var st=document.createElement("style");st.id="rpl-css";
    st.textContent=".rpl-bar{position:fixed!important;left:12px;right:12px;bottom:12px;z-index:2147483000;box-sizing:border-box;max-width:560px;margin:0 auto;background:#15171c;color:#eef0f3;border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:12px 14px;display:flex;gap:12px;align-items:center;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 10px 30px -10px rgba(0,0,0,.6)}.rpl-bar p{margin:0;flex:1}.rpl-bar a{color:inherit;text-decoration:underline}.rpl-bar button{all:unset;cursor:pointer;background:#eef0f3;color:#15171c;border-radius:10px;padding:8px 14px;font-weight:600;white-space:nowrap}.rpl-bar button:focus-visible{outline:2px solid #8ab4ff;outline-offset:2px}.rpl-ck{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.4;margin:8px 0;text-align:left}.rpl-ck input{margin-top:3px;flex:none;width:auto;height:auto}.rpl-ck a{color:inherit;text-decoration:underline}.rpl-err{color:#e5484d;font-size:12.5px;margin:4px 0 0}";
    document.head.appendChild(st)}
  function bar(){try{if(localStorage.getItem(K))return}catch(e){}
    var b=document.createElement("div");b.className="rpl-bar";b.setAttribute("role","region");b.setAttribute("aria-label","Aviso de privacidade");
    b.innerHTML='<p>Este site guarda no seu aparelho só o necessário para funcionar. Não usamos cookies de publicidade. <a href="'+pol+'" target="_blank" rel="noopener">Política de privacidade</a></p><button type="button">Entendi</button>';
    b.querySelector("button").onclick=function(){try{localStorage.setItem(K,"1")}catch(e){}b.remove()};
    document.body.appendChild(b)}
  function forms(){Array.prototype.forEach.call(document.querySelectorAll("form[data-rp-aceite]"),function(f){
    if(f.querySelector(".rpl-ck"))return;
    var l=document.createElement("label");l.className="rpl-ck";
    l.innerHTML='<input type="checkbox" name="aceite_privacidade" required> <span>Li e aceito a <a href="'+pol+'" target="_blank" rel="noopener">Política de privacidade</a> e autorizo o contato sobre o meu pedido.</span>';
    var btn=f.querySelector('[type=submit],button:not([type=button])');
    if(btn&&btn.parentNode)btn.parentNode.insertBefore(l,btn);else f.appendChild(l);
    f.addEventListener("submit",function(ev){var c=l.querySelector("input");if(!c.checked){ev.preventDefault();ev.stopImmediatePropagation();
      var e=f.querySelector(".rpl-err");if(!e){e=document.createElement("p");e.className="rpl-err";l.after(e)}e.textContent="Para enviar, marque que leu e aceita a Política de privacidade.";c.focus()}},true)})}
  /* 3) teclado: links sem endereço que funcionam por clique (data-enter, data-to, data-a) passam a aceitar Tab e Enter */
  function teclado(){Array.prototype.forEach.call(document.querySelectorAll("a:not([href])[data-enter],a:not([href])[data-to],a:not([href])[data-a]"),function(e){
    if(!e.hasAttribute("tabindex"))e.setAttribute("tabindex","0");if(!e.getAttribute("role"))e.setAttribute("role","link");
    if(e.__rpk)return;e.__rpk=1;e.addEventListener("keydown",function(ev){if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();e.click()}})})}
  function go(){css();forms();bar();teclado();try{new MutationObserver(function(){if(go.t)return;go.t=setTimeout(function(){go.t=0;teclado();forms()},300)}).observe(document.body,{childList:true,subtree:true})}catch(e){}}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",go);else go();
})();
