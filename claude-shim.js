/* A Jornada — ponte entre o painel e o Supabase.
   O painel foi escrito para rodar dentro do Claude, onde existe window.claude.use("db" | "user" | "assets" | "sample" | "downloads").
   Este arquivo oferece exatamente essas mesmas funções, só que guardando tudo no SEU Supabase e usando a SUA chave da IA.
   Assim o código do painel continua igual ao do Claude, e as correções feitas lá podem ser trazidas para cá sem retrabalho. */
(function () {
  "use strict";
  const CFG = window.JORNADA_CONFIG || {};
  const SB_URL = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
  const SB_KEY = String(CFG.SUPABASE_ANON_KEY || "");
  const BUCKET = "arquivos";
  const LIM = { images: { maxCount: 8, maxBytes: 5 * 1024 * 1024 } };

  let sb = null, UID = null, EMAIL = "", TOKEN = "", IMPORTING = false;
  let readyRes; const READY = new Promise(r => (readyRes = r));

  const mkErr = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };
  const httpCode = s => (s === 429 || s === 529 ? "rate_limited" : s === 413 ? "too_large" : s === 401 || s === 403 ? "forbidden" : s >= 500 || !s ? "upstream_error" : "bad_request");
  const pgErr = e => mkErr(/payload|too large/i.test(e && e.message || "") ? "too_big" : "upstream_error", e && e.message);
  const stErr = e => { const s = Number(e && (e.statusCode || e.status)) || 0; return mkErr(httpCode(s), e && e.message); };
  const hex32 = () => { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map(b => b.toString(16).padStart(2, "0")).join(""); };
  const lastSeg = p => p.slice(p.lastIndexOf("/") + 1);
  const parentOf = p => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
  const clone = d => (d === undefined || d === null ? d : JSON.parse(JSON.stringify(d)));

  /* ---------- banco de dados (tabela "docs") ---------- */
  const T = () => sb.from("docs");
  const snap = (id, d) => ({ id, exists: d !== undefined && d !== null, data: () => clone(d) });
  async function put(path, obj) {
    if (IMPORTING) return;
    const { error } = await T().upsert({ user_id: UID, path, parent: parentOf(path), data: clone(obj), updated_at: new Date().toISOString() }, { onConflict: "user_id,path" });
    if (error) throw pgErr(error);
  }
  const db = {
    doc(path) {
      path = String(path).replace(/\/+$/, "");
      const id = lastSeg(path);
      const ref = {
        id, path,
        async get() { const { data, error } = await T().select("data").eq("path", path).maybeSingle(); if (error) throw pgErr(error); return snap(id, data ? data.data : undefined); },
        async set(obj) { await put(path, obj); },
        async update(obj) { const cur = await ref.get(); await put(path, Object.assign(cur.exists ? cur.data() : {}, obj)); },
        async delete() { if (IMPORTING) return; const { error } = await T().delete().eq("path", path); if (error) throw pgErr(error); }
      };
      return ref;
    },
    collection(path) {
      path = String(path).replace(/\/+$/, "");
      return {
        doc: id => db.doc(path + "/" + id),
        async get() {
          const rows = []; const N = 500;
          for (let from = 0; ; from += N) {
            const { data, error } = await T().select("path,data").eq("parent", path).order("path").range(from, from + N - 1);
            if (error) throw pgErr(error);
            rows.push(...(data || []));
            if (!data || data.length < N) break;
          }
          const docs = rows.map(r => snap(lastSeg(r.path), r.data));
          return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) };
        }
      };
    }
  };

  /* ---------- arquivos (PDFs, imagens) no Storage ---------- */
  const objPath = id => UID + "/" + id;
  async function putObj(id, blob, upsert) {
    const { error } = await sb.storage.from(BUCKET).upload(objPath(id), blob, { contentType: blob.type || "application/octet-stream", upsert: !!upsert, cacheControl: "31536000" });
    if (error) throw stErr(error);
  }
  const assets = {
    async upload(blob) { if (!(blob instanceof Blob)) blob = new Blob([blob]); const id = hex32(); await putObj(id, blob, false); return { id, url: "/_blob/" + id, size: blob.size, contentType: blob.type }; },
    async delete(id) { const { error } = await sb.storage.from(BUCKET).remove([objPath(String(id))]); if (error) throw stErr(error); }
  };
  const blobUrl = id => SB_URL + "/storage/v1/object/authenticated/" + BUCKET + "/" + objPath(id);

  /* Endereços "/_blob/<id>" usados pelo painel: o service worker (sw.js) atende <img>, links e o leitor de PDF.
     Este desvio do fetch cobre o caso de o service worker ainda não estar ativo. */
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const u = typeof input === "string" ? input : input && input.url;
      const m = u && String(u).match(/^(?:https?:\/\/[^/]+)?\/_blob\/([0-9a-f]{32})/i);
      if (m && (!/^https?:/i.test(u) || new URL(u).origin === location.origin) && !(navigator.serviceWorker && navigator.serviceWorker.controller)) {
        return READY.then(() => {
          const h = new Headers((init && init.headers) || (input && input.headers) || {});
          h.set("Authorization", "Bearer " + TOKEN); h.set("apikey", SB_KEY);
          return nativeFetch(blobUrl(m[1]), Object.assign({}, init, { headers: h }));
        });
      }
    } catch (e) { }
    return nativeFetch(input, init);
  };

  /* ---------- IA (Edge Function "ai", com a sua chave da Anthropic) ---------- */
  async function toB64(blob) { const b = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  async function shrink(blob) {
    if (blob.size <= 3.5 * 1024 * 1024 && /^image\/(jpeg|png|gif|webp)$/.test(blob.type)) return blob;
    const bm = await createImageBitmap(blob); const k = Math.min(1, 2000 / Math.max(bm.width, bm.height));
    const c = document.createElement("canvas"); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
  }
  async function fileBlock(f) {
    if (f && f.type === "application/pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data: await toB64(f) } };
    const b = await shrink(f); return { type: "image", source: { type: "base64", media_type: b.type || "image/jpeg", data: await toB64(b) } };
  }
  function parseJSON(t) {
    t = String(t || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
    try { return JSON.parse(t); } catch (e) { }
    const a = t.search(/[{[]/), z = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (a >= 0 && z > a) { try { return JSON.parse(t.slice(a, z + 1)); } catch (e) { } }
    throw mkErr("bad_json", "A IA não devolveu JSON válido");
  }
  async function callAI(input, opts, json) {
    opts = opts || {}; await READY;
    let messages = typeof input === "string" ? [{ role: "user", content: input }]
      : Array.isArray(input) ? input.map(m => ({ role: m && m.role === "assistant" ? "assistant" : "user", content: m && m.content != null ? m.content : "" }))
        : [{ role: "user", content: String(input) }];
    const last = messages[messages.length - 1];
    let blocks = typeof last.content === "string" ? [{ type: "text", text: last.content }] : [...last.content];
    if (opts.images && opts.images.length) { const ims = []; for (const f of [...opts.images].slice(0, LIM.images.maxCount)) ims.push(await fileBlock(f)); blocks = [...ims, ...blocks]; }
    if (json) blocks.push({ type: "text", text: "Responda somente com JSON válido, sem nenhum texto antes ou depois." });
    last.content = blocks;
    /* opts.stream: a resposta em JSON também chega aos poucos (leituras longas, como a do edital, não ficam paradas esperando) */
    const stream = (typeof opts.onText === "function" && !json) || (json && !!opts.stream);
    /* opts.timeoutMs: desiste depois desse tempo, em vez de ficar esperando para sempre */
    const ac = opts.timeoutMs && typeof AbortController === "function" ? new AbortController() : null;
    const tm = ac ? setTimeout(() => ac.abort(), opts.timeoutMs) : 0;
    try {
    let r;
    try {
      r = await nativeFetch(SB_URL + "/functions/v1/ai", {
        method: "POST",
        headers: { Authorization: "Bearer " + TOKEN, apikey: SB_KEY, "content-type": "application/json" },
        body: JSON.stringify({ messages, system: opts.system, tier: opts.modelTier || "default", stream, max_tokens: opts.maxTokens }),
        signal: ac ? ac.signal : undefined
      });
    } catch (e) { throw mkErr(ac && ac.signal.aborted ? "timeout" : "network", ac && ac.signal.aborted ? "A IA demorou demais para responder" : "Sem conexão com a IA"); }
    if (!r.ok) { let m = ""; try { m = await r.text(); } catch (e) { }
      /* IA ainda não configurada (sem a chave) ou teste encerrado: avisa o painel para seguir no modo sem IA */
      if ((r.status === 500 && /ANTHROPIC_API_KEY/.test(m)) || r.status === 403) { try { window.dispatchEvent(new CustomEvent("jx-ai-off", { detail: { status: r.status } })) } catch (e) { } }
      const er = mkErr(httpCode(r.status), m || ("IA indisponível (" + r.status + ")")); er.status = r.status; throw er; }
    let text = "", stop = "";
    if (stream) {
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (; ;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
          if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") { text += ev.delta.text; if (typeof opts.onText === "function") { try { opts.onText({ text, delta: ev.delta.text }); } catch (e) { } } }
          else if (ev.type === "message_delta" && ev.delta) stop = ev.delta.stop_reason || stop;
          else if (ev.type === "error") throw mkErr("upstream_error", ev.error && ev.error.message);
        }
      }
    } else {
      const j = await r.json();
      text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join(""); stop = j.stop_reason || "";
    }
    return { text, stopReason: stop };
    } catch (e) { if (ac && ac.signal.aborted && e && e.code !== "timeout") throw mkErr("timeout", "A IA demorou demais para responder"); throw e; }
    finally { if (tm) clearTimeout(tm); }
  }
  const sample = (input, opts) => callAI(input, opts, false);
  sample.json = async (input, opts) => parseJSON((await callAI(input, opts, true)).text);
  sample.limits = async () => clone(LIM);

  const user = { id: async () => { await READY; return UID; }, email: async () => { await READY; return EMAIL; } };
  const downloads = {
    async save({ filename, data }) {
      const b = data instanceof Blob ? data : new Blob([data]); const u = URL.createObjectURL(b), a = document.createElement("a");
      a.href = u; a.download = filename || "arquivo"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(u); a.remove(); }, 4000);
    }
  };
  const API = { db, user, assets, sample, downloads };
  window.claude = Object.freeze({ use: async name => { await READY; return API[name] || null; } });
  /* funções extras do servidor (lei seca: busca e texto oficial do Planalto) */
  window.jxFn = async body => {
    await READY;
    const r = await nativeFetch(SB_URL + "/functions/v1/ai", { method: "POST", headers: { Authorization: "Bearer " + TOKEN, apikey: SB_KEY, "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { }
    if (!r.ok) throw mkErr(httpCode(r.status), (j && j.error) || t || ("erro " + r.status));
    return j;
  };

  /* ---------- service worker ---------- */
  function swPost(target) { try { (target || (navigator.serviceWorker && navigator.serviceWorker.controller))?.postMessage({ t: "auth", token: TOKEN, url: SB_URL, key: SB_KEY, uid: UID }); } catch (e) { } }
  async function swStart() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("message", e => {
      if (e.data && e.data.t === "need-auth" && e.ports && e.ports[0]) e.ports[0].postMessage({ token: TOKEN, url: SB_URL, key: SB_KEY, uid: UID });
    });
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      if (!navigator.serviceWorker.controller) {
        await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })), new Promise(r => setTimeout(r, 3000))]);
      }
      swPost(); if (reg.active) swPost(reg.active);
    } catch (e) { console.warn("service worker", e); }
  }

  /* ---------- tela de entrada e menu da conta ---------- */
  const CSS = `
  #jx-gate{opacity:1}#jx-gate .jx-wrap>*{animation:jxRise .7s cubic-bezier(.16,1,.3,1) both}#jx-gate .jx-wrap>*:nth-child(2){animation-delay:.08s}#jx-gate .jx-wrap>*:nth-child(3){animation-delay:.16s}#jx-gate .jx-wrap>*:nth-child(n+4){animation-delay:.24s}#jx-gate .jx-art{animation:jxGIn 1.2s ease .1s both}
  @keyframes jxGIn{from{opacity:0}}@keyframes jxRise{from{opacity:0;transform:translateY(26px) scale(.975)}}@media (prefers-reduced-motion:reduce){#jx-gate,#jx-gate *{animation:none!important}}
  #jx-gate{position:fixed;inset:0;z-index:2147483600;overflow:auto;color:#f1ecff;font:15px/1.45 Figtree,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
    background:radial-gradient(900px 620px at 78% 38%,rgba(160,107,255,.34),transparent 62%),radial-gradient(700px 480px at 96% 96%,rgba(255,95,143,.20),transparent 60%),radial-gradient(600px 400px at 0% 100%,rgba(123,60,255,.18),transparent 60%),linear-gradient(160deg,#120d2b 0%,#0c0a1d 55%,#0a0817 100%)}
  #jx-gate .jx-art{position:fixed;right:-8vw;top:50%;transform:translateY(-50%);width:min(64vw,980px);aspect-ratio:1;pointer-events:none;opacity:.9}
  #jx-gate .jx-art .ring{fill:none;stroke:rgba(255,255,255,.10);stroke-width:2}
  #jx-gate .jx-art .ring.b{stroke:rgba(196,79,210,.28);stroke-width:3}
  #jx-gate .jx-art .bigmark{opacity:.16}
  #jx-gate .jx-wrap{position:relative;min-height:100%;box-sizing:border-box;padding:22px 28px 28px;display:flex;flex-direction:column;gap:16px;max-width:520px}
  #jx-gate .jx-top{display:flex;align-items:center;justify-content:center;gap:12px;padding:4px 0 2px}
  #jx-gate .jx-tile{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(150deg,#2b0f63,#170b38);box-shadow:0 0 0 1px rgba(160,107,255,.35),0 8px 24px rgba(123,60,255,.35)}
  #jx-gate .jx-logo{width:34px;height:34px}
  #jx-gate .jx-name{font:700 22px Oswald,Figtree,sans-serif;letter-spacing:.06em}
  #jx-gate .jx-pill{border:0;border-radius:8px;padding:7px 12px;font:600 13px Figtree,sans-serif;color:#e6dcff;background:rgba(255,255,255,.08);cursor:pointer}
  #jx-gate .jx-pill[aria-pressed="true"]{background:linear-gradient(135deg,#7b3cff,#a06bff);color:#fff;box-shadow:0 4px 14px rgba(123,60,255,.45)}
  #jx-gate .jx-card{background:rgba(22,16,48,.80);backdrop-filter:blur(10px);border:1px solid rgba(160,107,255,.32);border-radius:14px;padding:22px 22px 20px;box-shadow:0 18px 50px rgba(0,0,0,.35)}
  #jx-gate .jx-hero{position:relative;overflow:hidden}
  #jx-gate .jx-hero::before{content:"";position:absolute;inset:0 0 auto 0;height:4px;background:linear-gradient(90deg,#a06bff,#c44fd2,#ff5f8f)}
  #jx-gate h1{margin:4px 0 2px;font:700 22px Oswald,Figtree,sans-serif;background:linear-gradient(90deg,#d9b8ff,#ff8fb6);-webkit-background-clip:text;background-clip:text;color:transparent}
  #jx-gate .jx-sub{margin:0 0 14px;color:#c9bde6;font-weight:600}
  #jx-gate label{display:block;font-size:13px;font-weight:600;color:#cbbfe8;margin:12px 0 6px}
  #jx-gate .jx-in{position:relative}
  #jx-gate input{box-sizing:border-box;width:100%;padding:12px 14px;border-radius:10px;border:1px solid rgba(160,107,255,.35);background:rgba(10,7,26,.75);color:#f6f2ff;font:inherit}
  #jx-gate input.pw{padding-right:48px}
  #jx-gate input:focus{outline:2px solid #a06bff;outline-offset:1px}
  #jx-gate .jx-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:#cbbfe8;cursor:pointer;display:grid;place-items:center}
  #jx-gate .jx-eye:hover,#jx-gate .jx-eye:focus-visible{background:rgba(160,107,255,.18);color:#fff}
  #jx-gate .jx-eye svg{width:20px;height:20px}
  #jx-gate .jx-hint{font-size:12.5px;color:#a99cc9;margin-top:6px}
  .jx-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:0 18px;border-radius:10px;border:0;background:linear-gradient(135deg,#7b3cff 0%,#c44fd2 55%,#ff5f8f 100%);color:#fff;font:700 15px Figtree,sans-serif;cursor:pointer;box-shadow:0 8px 22px rgba(196,79,210,.35)}
  .jx-btn[disabled]{opacity:.6;cursor:wait}.jx-btn.ghost{background:transparent;color:#e0d4ff;border:1px solid rgba(160,107,255,.4);box-shadow:none}
  #jx-gate .jx-row{display:flex;gap:10px;margin-top:18px}#jx-gate .jx-row .jx-btn{flex:1}
  #jx-gate .jx-duo{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  #jx-gate .jx-mini{text-align:left;cursor:pointer;color:inherit;font:inherit;padding:16px}
  #jx-gate .jx-mini b{display:block;font:700 15px Oswald,Figtree,sans-serif;color:#d9b8ff;margin-bottom:4px}
  #jx-gate .jx-mini span{font-size:13px;color:#c2b6df}
  #jx-gate .jx-mini:hover{border-color:rgba(255,143,182,.6)}
  #jx-gate .jx-band{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px;background:#e9e2ff;color:#1b1140;border-radius:14px;padding:16px 20px}
  #jx-gate .jx-band b{font:800 22px Oswald,Figtree,sans-serif;letter-spacing:.02em}
  #jx-gate .jx-band span{font:800 15px Oswald,Figtree,sans-serif;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-left:3px solid #ff5f8f;border-right:3px solid #ff5f8f}
  #jx-gate .jx-msg{color:#ffd27a}#jx-gate .jx-msg.ok{color:#8ff0a8}
  @media (max-width:900px){#jx-gate .jx-art{opacity:.35;right:-40vw;width:120vw}#jx-gate .jx-wrap{margin:0 auto}}
  @media (max-width:420px){#jx-gate .jx-wrap{padding:16px}#jx-gate .jx-top{gap:10px}#jx-gate .jx-name{font-size:18px}#jx-gate .jx-tile{width:38px;height:38px}#jx-gate .jx-logo{width:28px;height:28px}#jx-gate .jx-duo{grid-template-columns:1fr}#jx-gate h1{font-size:19px}}
  .jx-msg{min-height:20px;margin-top:12px;font-size:13.5px;color:#ffc46b}.jx-msg.ok{color:#7ddc8a}
  #jx-fab{position:fixed;left:10px;bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:2147483500;width:34px;height:34px;border-radius:50%;padding:0;display:grid;place-items:center;cursor:pointer;color:#efe6ff;border:0;background:radial-gradient(circle at 30% 25%,#3a2380,#1a1040 70%);box-shadow:0 0 0 1.5px rgba(160,107,255,.55),0 0 0 4px rgba(160,107,255,.10),0 6px 16px rgba(0,0,0,.45);transition:box-shadow .25s,transform .25s}
  #jx-fab svg{width:17px;height:17px;transition:transform .5s cubic-bezier(.2,1.4,.4,1)}
  #jx-fab:hover,#jx-fab:focus-visible,#jx-fab[aria-expanded="true"]{box-shadow:0 0 0 1.5px #ff8fb6,0 0 0 5px rgba(255,95,143,.18),0 8px 22px rgba(123,60,255,.5)}
  #jx-fab:hover svg,#jx-fab[aria-expanded="true"] svg{transform:rotate(75deg)}
  #jx-menu{position:fixed;left:10px;bottom:calc(52px + env(safe-area-inset-bottom,0px));z-index:2147483501;width:min(290px,calc(100vw - 20px));color:#f1ecff;border-radius:18px;padding:8px;font:14px/1.4 Figtree,sans-serif;background:linear-gradient(180deg,rgba(32,20,74,.97),rgba(18,12,44,.98));border:1px solid rgba(160,107,255,.35);box-shadow:0 22px 60px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.03) inset;backdrop-filter:blur(12px);transform-origin:bottom left;animation:jxmIn .26s cubic-bezier(.2,1.2,.4,1) both}
  #jx-menu.out{animation:jxmIn .16s ease reverse both}
  @keyframes jxmIn{from{opacity:0;transform:translateY(10px) scale(.94)}}
  #jx-menu .jxm-h{display:flex;align-items:center;gap:10px;padding:10px 10px 12px;margin-bottom:4px;border-bottom:1px solid rgba(160,107,255,.18)}
  #jx-menu .jxm-logo{width:40px;height:40px;flex:none;border-radius:12px;display:grid;place-items:center;background:linear-gradient(150deg,#2b0f63,#170b38);box-shadow:0 0 0 1px rgba(160,107,255,.4),0 6px 16px rgba(123,60,255,.35)}
  #jx-menu .jxm-logo svg{width:30px;height:30px}
  #jx-menu .jxm-t{min-width:0}#jx-menu .jxm-t b{display:block;font:700 15px Oswald,Figtree,sans-serif;letter-spacing:.06em}
  #jx-menu .jxm-t small{display:block;color:#b9acde;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #jx-menu .jxm-tr{margin:2px 10px 8px;font-size:12px;color:#cbbfe8}
  #jx-menu button{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:transparent;border:0;color:inherit;padding:10px 10px;border-radius:12px;font:inherit;cursor:pointer;transition:background .15s,transform .15s}
  #jx-menu button i{width:30px;height:30px;flex:none;border-radius:10px;display:grid;place-items:center;background:rgba(160,107,255,.14);color:#d9c8ff}
  #jx-menu button i svg{width:16px;height:16px}
  #jx-menu button:hover,#jx-menu button:focus-visible{background:rgba(160,107,255,.16);transform:translateX(2px)}
  #jx-menu button.warn i{background:rgba(255,184,77,.14);color:#ffcf7a}
  #jx-menu button.out{margin-top:4px;border-top:1px solid rgba(160,107,255,.18);border-radius:0 0 12px 12px;padding-top:12px;color:#ffb3cc}
  #jx-menu button.out i{background:rgba(255,95,143,.16);color:#ff8fb6}
  #jx-imp{position:fixed;inset:0;z-index:2147483602;display:grid;place-items:center;padding:16px;background:rgba(8,5,20,.78);color:#f1ecff;font:15px/1.45 Figtree,sans-serif}
  #jx-imp .jx-card{width:min(520px,100%);background:#160f33;border:1px solid rgba(160,107,255,.35);border-radius:16px;padding:24px}
  #jx-imp h2{margin:0 0 8px;font:700 19px Oswald,Figtree,sans-serif}#jx-imp p,#jx-imp li{color:#b8c6d4}#jx-imp ol{padding-left:20px}
  #jx-imp .bar{height:8px;border-radius:4px;background:#1d2a38;overflow:hidden;margin-top:14px}#jx-imp .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#7b3cff,#ff5f8f);transition:width .2s}
  #jx-imp .jx-row{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap;justify-content:flex-end}`;
  const $ = s => document.querySelector(s);
  const el = (h) => { const d = document.createElement("div"); d.innerHTML = h.trim(); return d.firstChild; };
  const CSS2 = `
#jx-gate{display:grid!important;grid-template-columns:minmax(0,1.15fr) minmax(400px,560px);align-items:stretch;min-height:100vh;min-height:100dvh;background:#0b0820!important}
#jx-gate .jx-hero2{position:relative;overflow:hidden;min-height:100%;border-right:1px solid rgba(160,107,255,.18)}
#jx-gate .jx-scene{position:absolute;inset:0;width:100%;height:100%}
#jx-gate .jx-copy{position:absolute;left:clamp(28px,6vw,90px);top:clamp(40px,10vh,110px);max-width:520px;color:#fff;animation:jxCopy .9s cubic-bezier(.16,1,.3,1) .2s both}
#jx-gate .jx-copy .jx-k{display:inline-block;font:700 13px Oswald,Figtree,sans-serif;letter-spacing:.32em;color:#ff8fb6;margin-bottom:10px}
#jx-gate .jx-copy h2{margin:0 0 16px;font:600 clamp(34px,4.4vw,58px)/1.02 Oswald,Figtree,sans-serif;letter-spacing:.005em;text-shadow:0 6px 30px rgba(0,0,0,.45)}
#jx-gate .jx-copy ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
#jx-gate .jx-copy li{display:flex;gap:10px;align-items:center;font:500 16px Figtree,"Source Sans 3",sans-serif;color:#e6dcff}
#jx-gate .jx-copy li::before{content:"";width:10px;height:10px;border-radius:50%;background:linear-gradient(135deg,#7cf0a8,#2fbf6a);box-shadow:0 0 10px #3fd47a;flex:none}
#jx-gate .jx-wrap{max-width:none!important;width:100%;margin:0!important;padding:clamp(24px,5vh,56px) clamp(24px,4vw,56px)!important;justify-content:center;background:radial-gradient(600px 400px at 100% 0%,rgba(123,60,255,.18),transparent 60%),#0e0a2a}
#jx-gate .jx-top{justify-content:flex-start!important}
#jx-gate .jx-wrap>*{flex-shrink:0!important}#jx-gate{overflow-y:auto!important}@media (min-width:600px) and (max-width:900px){#jx-gate .jx-wrap{justify-content:flex-start;padding-top:48px!important}#jx-gate .jx-wrap>*{width:100%;max-width:560px;margin-left:auto!important;margin-right:auto!important}#jx-gate .jx-top{max-width:560px}}
#jx-gate .jx-card.jx-hero{border-radius:20px!important;padding:28px 26px 24px!important;background:linear-gradient(180deg,rgba(31,22,80,.85),rgba(20,13,51,.9))!important}
#jx-gate .jx-hero h1{font:600 30px/1.1 Oswald,Figtree,sans-serif!important;color:#fff!important}
#jx-gate input{border-radius:12px!important;transition:border-color .25s,box-shadow .25s}
#jx-gate input:focus{box-shadow:0 0 0 4px rgba(160,107,255,.22)!important}
#jx-gate .jx-btn{border-radius:12px!important;transition:transform .25s cubic-bezier(.3,1.5,.5,1),box-shadow .25s}
#jx-gate .jx-btn:hover{transform:translateY(-2px);box-shadow:0 14px 30px -10px rgba(123,60,255,.7)}
#jx-gate .jx-mini{border-radius:16px!important;transition:transform .25s cubic-bezier(.3,1.5,.5,1),border-color .25s}
#jx-gate .jx-mini:hover{transform:translateY(-3px);border-color:rgba(201,168,255,.6)!important}
#jx-gate .jx-art{display:none!important}
#jx-gate .jx-st{animation:jxTw 3.4s ease-in-out infinite alternate!important}@keyframes jxTw{to{opacity:.1}}
#jx-gate .jx-trail{stroke-dasharray:1400;stroke-dashoffset:1400;animation:jxTrail 2.4s cubic-bezier(.4,0,.2,1) .4s forwards!important}@keyframes jxTrail{to{stroke-dashoffset:0}}
#jx-gate .jx-flag{transform-box:fill-box;transform-origin:left center;animation:jxFlag 1.6s ease-in-out infinite!important}@keyframes jxFlag{50%{transform:skewY(-8deg) scaleX(.92)}}
#jx-gate .jx-glow{animation:jxGlow 3s ease-in-out infinite alternate!important}@keyframes jxGlow{to{opacity:.55}}
#jx-gate .jx-shoot{opacity:0;animation:jxShoot 9s ease-in 2s infinite!important}@keyframes jxShoot{0%,88%{opacity:0;transform:none}92%{opacity:.9}100%{opacity:0;transform:translate(-200px,80px)}}
#jx-gate .jx-copy{animation:jxCopy .9s cubic-bezier(.16,1,.3,1) .2s both!important}@keyframes jxCopy{from{opacity:0;transform:translateY(18px)}}
#jx-gate .jx-wrap>*{animation:jxRise .7s cubic-bezier(.16,1,.3,1) both!important}#jx-gate .jx-wrap>*:nth-child(2){animation-delay:.08s!important}#jx-gate .jx-wrap>*:nth-child(3){animation-delay:.16s!important}#jx-gate .jx-wrap>*:nth-child(n+4){animation-delay:.24s!important}
@keyframes jxRise{from{opacity:0;transform:translateY(16px)}}
@media (max-width:900px){#jx-gate{grid-template-columns:1fr;grid-template-rows:auto 1fr}#jx-gate .jx-hero2{height:clamp(220px,42vw,340px);min-height:0;border-right:0;border-bottom:1px solid rgba(160,107,255,.18)}#jx-gate .jx-scene{inset:auto!important;left:0!important;top:50%!important;width:100%!important;height:auto!important;aspect-ratio:1;transform:translateY(-38%)}#jx-gate .jx-copy{left:20px;top:auto;bottom:18px}#jx-gate .jx-copy h2{font-size:clamp(26px,6.5vw,38px);margin:0}#jx-gate .jx-copy ul,#jx-gate .jx-copy .jx-k{display:none}#jx-gate .jx-wrap{justify-content:flex-start;padding:20px 16px 28px!important}#jx-gate .jx-top{display:none!important}}
@media (prefers-reduced-motion:reduce){#jx-gate *{animation:none!important}#jx-gate .jx-trail{stroke-dashoffset:0}}
#jx-gate .jx-msg:empty{min-height:0!important;margin:0!important}
/* Filme da A Jornada no lugar da montanha (para trocar: video/filme.mp4 e video/filme.jpg) */
#jx-gate .jx-hasfilm{display:flex;flex-direction:column;justify-content:center;gap:clamp(18px,3.5vh,34px);padding:clamp(28px,5vw,72px);background:radial-gradient(600px 420px at 40% 60%,rgba(143,92,255,.22),transparent 70%),#0b0820}
#jx-gate .jx-hasfilm .jx-scene{display:none}
#jx-gate .jx-hasfilm .jx-copy{position:relative;left:auto;top:auto;max-width:none;order:-1}
#jx-gate .jx-hasfilm .jx-copy h2{font-size:clamp(28px,3.2vw,46px);margin-bottom:12px}
#jx-gate .jx-film{display:block;width:100%;max-width:880px;aspect-ratio:1280/552;object-fit:cover;background:#09091a;border-radius:16px;border:1px solid rgba(180,140,255,.18);box-shadow:0 24px 60px -24px rgba(0,0,0,.85)}
#jx-gate .jx-hasfilm .jx-copy,#jx-gate .jx-hasfilm .jx-film{margin-left:auto;margin-right:auto;width:100%;max-width:880px}
#jx-gate .jx-wrap .jx-top{justify-content:center!important;margin-left:auto!important;margin-right:auto!important;width:100%}
@media (min-width:1101px){#jx-gate .jx-hasfilm{display:grid;grid-template-columns:minmax(240px,.72fr) minmax(0,1.28fr);align-items:center;gap:clamp(28px,3vw,48px)}#jx-gate .jx-hasfilm .jx-copy,#jx-gate .jx-hasfilm .jx-film{max-width:none;margin:0}#jx-gate .jx-hasfilm .jx-copy h2{font-size:clamp(30px,2.8vw,46px)}#jx-gate .jx-hasfilm .jx-film{aspect-ratio:16/10}}
@media (max-height:640px) and (max-width:1100px){#jx-gate .jx-hasfilm .jx-copy ul{display:none}}
@media (max-width:900px){#jx-gate .jx-hasfilm{height:auto!important;padding:16px}#jx-gate .jx-hasfilm .jx-copy{display:none}#jx-gate .jx-film{border-radius:12px}}
@media (prefers-reduced-motion:reduce){#jx-gate .jx-film{display:none}#jx-gate .jx-hasfilm .jx-scene{display:block;position:relative;height:auto;aspect-ratio:1}}
/* ===== Entrada nova: dois lados (aluno | gestão) com faixa que desliza ===== */
#jx-gate.jx-v2{display:block!important;position:fixed;inset:0;background:#0b0820!important;overflow-y:auto!important;font-family:Figtree,system-ui,sans-serif;color:#f6f2ff}
#jx-gate.jx-v2 .jxv-bg{position:fixed;inset:0;overflow:hidden;pointer-events:none}
#jx-gate.jx-v2 .jxv-bg{background:radial-gradient(46vmax 46vmax at 8% 6%,rgba(109,47,255,.34),transparent 70%),radial-gradient(48vmax 48vmax at 96% 100%,rgba(255,95,143,.22),transparent 70%),radial-gradient(30vmax 30vmax at 52% 66%,rgba(176,63,208,.14),transparent 70%)}
#jx-gate.jx-v2 .jxv-bg i{display:none}
#jx-gate.jx-v2 .jxv-bg i:nth-child(1){background:#6d2fff;left:-12vmax;top:-14vmax}
#jx-gate.jx-v2 .jxv-bg i:nth-child(2){background:#ff5f8f;right:-16vmax;bottom:-18vmax;animation-delay:-7s;opacity:.26}
#jx-gate.jx-v2 .jxv-bg i:nth-child(3){background:#b03fd0;left:40%;top:55%;width:28vmax;height:28vmax;animation-delay:-13s;opacity:.2}
@keyframes jxvBlob{to{transform:translate(6vmax,4vmax) scale(1.12)}}
#jx-gate.jx-v2 .jxv-wrap{position:relative;min-height:100%;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:28px 18px}
#jx-gate.jx-v2 .jxv-top{display:flex;align-items:center;gap:12px}
#jx-gate.jx-v2 .jxv-top .jx-name{font-weight:800;letter-spacing:.14em;font-size:18px}
#jx-gate.jx-v2 .jxv-card{position:relative;width:min(1000px,100%);min-height:600px;display:grid;grid-template-columns:1fr 1fr;border-radius:28px;overflow:hidden;background:rgba(20,14,44,.82);border:1px solid rgba(180,140,255,.16);box-shadow:0 40px 90px -30px rgba(0,0,0,.9);}
#jx-gate.jx-v2 .jxv-pane{display:flex;align-items:center;justify-content:center;padding:44px clamp(28px,4vw,56px);min-width:0}
#jx-gate.jx-v2 .jxv-form{width:100%;max-width:380px;animation:jxvIn .5s ease both}
#jx-gate.jx-v2.jxv-still .jxv-form{animation:none}
@keyframes jxvIn{from{opacity:0;transform:translateY(10px)}}
#jx-gate.jx-v2 .jxv-form h1{font-size:30px;line-height:1.15;margin:12px 0 6px;font-weight:800}
#jx-gate.jx-v2 .jxv-sub{color:#cbbfe8;margin:0 0 8px;font-size:15px;line-height:1.45}
#jx-gate.jx-v2 .jxv-badge{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.04em;padding:5px 10px;border-radius:999px;background:rgba(255,95,143,.14);color:#ffb3cb;border:1px solid rgba(255,95,143,.3)}
#jx-gate.jx-v2 .jxv-badge.alu{background:rgba(143,92,255,.16);color:#d6c4ff;border-color:rgba(143,92,255,.34)}
#jx-gate.jx-v2 .jxv-go{width:100%;margin-top:20px}
#jx-gate.jx-v2 .jx-msg{margin-top:12px;font-size:14px;min-height:1em}
#jx-gate.jx-v2 .jxv-alts{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-top:14px;font-size:14px;color:#a99cc9}
#jx-gate.jx-v2 .jxv-link{all:unset;cursor:pointer;color:#cbbfe8;text-decoration:underline;text-underline-offset:3px}
#jx-gate.jx-v2 .jxv-link.b{color:#e3d6ff;font-weight:700}
#jx-gate.jx-v2 .jxv-link:focus-visible{outline:2px solid #a06bff;outline-offset:3px;border-radius:4px}
#jx-gate.jx-v2 .jxv-lock{display:flex;gap:8px;align-items:center;margin:18px 0 0;font-size:13px;color:#a99cc9}
#jx-gate.jx-v2 .jxv-lock svg{width:16px;height:16px;flex:none;color:#ff8fb1}
#jx-gate.jx-v2 .jxv-ghost{text-align:center;opacity:.35}
#jx-gate.jx-v2 .jxv-ghost h2{margin:0 0 6px;font-size:22px}
#jx-gate.jx-v2 .jxv-ghost p{margin:0;color:#cbbfe8}
/* faixa colorida: só "transform" (roda na placa de vídeo, sem travar). Ela é mais larga que meio cartão e a sobra fica escondida pela borda */
#jx-gate.jx-v2 .jxv-ov{position:absolute;top:0;bottom:0;left:50%;width:calc(50% + 120px);z-index:3;transform:translate3d(0,0,0);transition:transform .72s cubic-bezier(.65,0,.25,1);will-change:transform}
#jx-gate.jx-v2.is-adm .jxv-ov{transform:translate3d(-100%,0,0)}
#jx-gate.jx-v2 .jxv-ovbg{position:absolute;inset:0;border-radius:120px;overflow:hidden;background:linear-gradient(140deg,#6d2fff 0%,#b03fd0 52%,#ff5f8f 100%);box-shadow:0 0 60px -10px rgba(176,63,208,.55);transform:translateZ(0)}
#jx-gate.jx-v2.go-adm .jxv-ovbg,#jx-gate.jx-v2.go-alu .jxv-ovbg{animation:jxvSq .72s cubic-bezier(.65,0,.25,1)}
@keyframes jxvSq{0%{transform:scaleX(1)}50%{transform:scaleX(1.3)}100%{transform:scaleX(1)}}
#jx-gate.jx-v2 .jxv-film{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.16;pointer-events:none}
#jx-gate.jx-v2 .jxv-ovc{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px clamp(30px,4vw,60px);transition:opacity .35s ease,transform .5s ease}
#jx-gate.jx-v2 .jxv-ovc h2{font-size:32px;line-height:1.15;margin:10px 0 10px;font-weight:800;color:#fff}
#jx-gate.jx-v2 .jxv-ovc p{margin:0 0 26px;color:rgba(255,255,255,.88);font-size:15.5px;line-height:1.5;max-width:330px}
#jx-gate.jx-v2 .jxv-k{font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.75)}
#jx-gate.jx-v2 .jxv-ghostbtn{all:unset;box-sizing:border-box;cursor:pointer;min-height:46px;padding:0 30px;display:inline-flex;align-items:center;border-radius:999px;border:2px solid rgba(255,255,255,.9);color:#fff;font-weight:800;font-size:15px;letter-spacing:.02em;transition:background .25s,color .25s,transform .25s}
#jx-gate.jx-v2 .jxv-ghostbtn:hover{background:#fff;color:#6d2fff;transform:translateY(-2px)}
#jx-gate.jx-v2 .jxv-ghostbtn:focus-visible{outline:3px solid #fff;outline-offset:3px}
#jx-gate.jx-v2 .jxv-ov-r{padding-right:calc(120px + clamp(30px,4vw,60px))}
#jx-gate.jx-v2 .jxv-ov-l{padding-left:calc(120px + clamp(30px,4vw,60px));opacity:0;transform:translateX(-30px);pointer-events:none}
#jx-gate.jx-v2.is-adm .jxv-ov-l{opacity:1;transform:none;pointer-events:auto}
#jx-gate.jx-v2.is-adm .jxv-ov-r{opacity:0;transform:translateX(30px);pointer-events:none}
#jx-gate.jx-v2 .jxv-ovc{transition:opacity .3s ease .18s,transform .5s ease .1s}
#jx-gate.jx-v2.go-adm .jxv-form,#jx-gate.jx-v2.go-alu .jxv-form{opacity:0;transition:opacity .25s}
#jx-gate.jx-v2 .jxv-tabs{display:none;position:relative;grid-template-columns:1fr 1fr;width:min(420px,100%);padding:5px;border-radius:999px;background:rgba(20,14,44,.85);border:1px solid rgba(180,140,255,.18)}
#jx-gate.jx-v2 .jxv-tabs button{all:unset;position:relative;z-index:1;text-align:center;padding:11px 8px;font-weight:700;font-size:14.5px;cursor:pointer;color:#cbbfe8;border-radius:999px}
#jx-gate.jx-v2 .jxv-tabs button[aria-selected=true]{color:#fff}
#jx-gate.jx-v2 .jxv-tabs button:focus-visible{outline:2px solid #a06bff}
#jx-gate.jx-v2 .jxv-pill{position:absolute;top:5px;bottom:5px;left:5px;width:calc(50% - 5px);border-radius:999px;background:linear-gradient(135deg,#6d2fff,#b03fd0 55%,#ff5f8f);transition:transform .45s cubic-bezier(.7,0,.25,1)}
#jx-gate.jx-v2.is-adm .jxv-pill{transform:translateX(100%)}
#jx-gate.jx-v2 .jxv-foot{margin:0}
#jx-gate.jx-v2 .jxv-foot a{color:#c9b2ff;font-weight:600}
@media (max-width:860px){
#jx-gate.jx-v2 .jxv-wrap{justify-content:flex-start;padding-top:22px}
#jx-gate.jx-v2 .jxv-tabs{display:grid}
#jx-gate.jx-v2 .jxv-card{grid-template-columns:1fr;min-height:0;border-radius:22px}
#jx-gate.jx-v2 .jxv-ov,#jx-gate.jx-v2 .jxv-ghost{display:none}
#jx-gate.jx-v2 .jxv-pane{padding:28px 22px}
#jx-gate.jx-v2.is-alu .jxv-ges,#jx-gate.jx-v2.is-adm .jxv-alu{display:none}
#jx-gate.jx-v2 .jxv-form h1{font-size:26px}}
@media (prefers-reduced-motion:reduce){#jx-gate.jx-v2 .jxv-bg i,#jx-gate.jx-v2 .jxv-form{animation:none}#jx-gate.jx-v2 .jxv-film{display:none}#jx-gate.jx-v2 .jxv-ovc,#jx-gate.jx-v2 .jxv-pill{transition:none}}

/* cenas da entrada: nevasca (entrar) e amanhecer no pé da montanha (criar conta) */
#jx-gate.jx-v2 .jxv-ovbg{background:#120a2e}
#jx-gate.jx-v2 .jxv-ovbg::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,rgba(11,8,32,.72) 0%,rgba(11,8,32,0) 30%,rgba(11,8,32,0) 80%,rgba(11,8,32,.7) 100%)}
#jx-gate.jx-v2 .jxv-sc{position:absolute;inset:0;width:100%;height:100%;display:block;transition:opacity .9s ease}
#jx-gate.jx-v2 .jxv-sc-up{opacity:0}#jx-gate.jx-v2[data-mode=up] .jxv-sc-up{opacity:1}#jx-gate.jx-v2[data-mode=up] .jxv-sc-in{opacity:0}
#jx-gate.jx-v2[data-mode=up] .jxv-sc-in *,#jx-gate.jx-v2:not([data-mode=up]) .jxv-sc-up *{animation-play-state:paused!important}
#jx-gate.jx-v2 .jxv-snow.s1{animation:jxvSnow 5.5s linear infinite}#jx-gate.jx-v2 .jxv-snow.s2{animation:jxvSnow 8s linear infinite}#jx-gate.jx-v2 .jxv-snow.s3{animation:jxvSnow 12s linear infinite}
@keyframes jxvSnow{to{transform:translate(-150px,600px)}}
#jx-gate.jx-v2 .jxv-wind{animation:jxvWind 3.2s ease-in infinite}@keyframes jxvWind{0%{transform:translateX(260px);opacity:0}30%{opacity:1}100%{transform:translateX(-420px);opacity:0}}
#jx-gate.jx-v2 .jxv-flick{animation:jxvFlick 2.6s ease-in-out infinite alternate}@keyframes jxvFlick{0%{opacity:.75}40%{opacity:1}70%{opacity:.82}100%{opacity:.95}}
#jx-gate.jx-v2 .jxv-flick2{animation:jxvFlick2 1.7s ease-in-out infinite alternate}@keyframes jxvFlick2{from{opacity:.55}to{opacity:1}}
#jx-gate.jx-v2 .jxv-flag{transform-box:fill-box;transform-origin:left center;animation:jxvFlag 1.4s ease-in-out infinite}@keyframes jxvFlag{50%{transform:skewY(-9deg) scaleX(.9)}}
#jx-gate.jx-v2 .jxv-pulse{animation:jxvFlick2 4s ease-in-out infinite alternate}
#jx-gate.jx-v2 .jxv-drift{animation:jxvDrift 46s linear infinite alternate}#jx-gate.jx-v2 .jxv-drift.b{animation-duration:64s;animation-direction:alternate-reverse}@keyframes jxvDrift{from{transform:translateX(-40px)}to{transform:translateX(70px)}}
#jx-gate.jx-v2 .jxv-birds{animation:jxvBirds 30s linear infinite}@keyframes jxvBirds{from{transform:translate(-200px,20px)}to{transform:translate(620px,-70px)}}
#jx-gate.jx-v2 .jxv-way{animation:jxvWay 1.6s linear infinite}@keyframes jxvWay{to{stroke-dashoffset:-13}}
#jx-gate.jx-v2 .jxv-ovc{justify-content:space-between!important;padding-top:34px;padding-bottom:18px}
#jx-gate.jx-v2 .jxv-cap h2{font:600 27px/1.12 Oswald,Figtree,sans-serif;margin:8px 0 0;letter-spacing:.01em;text-shadow:0 3px 18px rgba(0,0,0,.6)}
#jx-gate.jx-v2 .jxv-cap .jxv-k{color:#ffd98a;letter-spacing:.2em}
#jx-gate.jx-v2 .jxv-eq{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:8px 12px}
#jx-gate.jx-v2 .jxv-eq p{margin:0;max-width:none;font-size:13.5px;color:rgba(255,255,255,.9);text-shadow:0 2px 10px rgba(0,0,0,.7)}
#jx-gate.jx-v2 .jxv-eq .jxv-ghostbtn{min-height:34px;padding:0 16px;font-size:13px;border-width:1.5px;background:rgba(11,8,32,.35)}
#jx-gate.jx-v2 .jxv-m-up{display:none}#jx-gate.jx-v2[data-mode=up] .jxv-m-up{display:block}#jx-gate.jx-v2[data-mode=up] .jxv-m-in{display:none}
@media (max-width:860px){
#jx-gate.jx-v2 .jxv-ov{display:block!important;position:relative;left:0;top:auto;bottom:auto;width:100%;height:clamp(190px,62vw,300px);order:-1;transform:none!important;transition:none}
#jx-gate.jx-v2 .jxv-sc{top:-36px;bottom:auto;height:calc(100% + 36px)}
#jx-gate.jx-v2 .jxv-ovbg{border-radius:0;box-shadow:none}#jx-gate.jx-v2 .jxv-ovbg::after{background:linear-gradient(180deg,rgba(11,8,32,0) 60%,rgba(20,14,44,.9) 100%)}
#jx-gate.jx-v2 .jxv-ovc{display:none!important}}
@media (prefers-reduced-motion:reduce){#jx-gate.jx-v2 .jxv-sc *{animation:none!important}#jx-gate.jx-v2 .jxv-sc{transition:none}}

/* entrada do cartão: desliza para cima e aparece aos poucos */
#jx-gate.jx-v2 .jxv-wrap{animation:jxvRise .7s cubic-bezier(.16,1,.3,1) .12s both}
@keyframes jxvRise{from{opacity:0;transform:translateY(26px) scale(.985)}}
@media (prefers-reduced-motion:reduce){#jx-gate.jx-v2 .jxv-wrap,#jx-gate.jx-v2 .jxv-form{animation:none}}

`;

  /* Entrada com a identidade do painel (dez/2026): mesmas fontes (Barlow, Oswald), cores, cartões, campos e botões da plataforma */
  const CSS3 = `
#jx-gate.jx-v2{font-family:Barlow,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#f1f0ff}
#jx-gate.jx-v2 .jxv-bg{background:radial-gradient(60vmax 46vmax at 0% 0%,rgba(123,60,255,.16),transparent 70%),radial-gradient(52vmax 40vmax at 100% 100%,rgba(214,56,143,.10),transparent 70%)}
#jx-gate.jx-v2 .jxv-wrap{animation:jxvRise2 .5s cubic-bezier(.16,1,.3,1) both}
#jx-gate.jx-v2 .jxv-form{animation:jxvForm .45s cubic-bezier(.16,1,.3,1) both}
@keyframes jxvForm{from{transform:translateY(8px)}}
@keyframes jxvRise2{from{transform:translateY(14px)}}
#jx-gate.jx-v2 .jxv-top .jx-name{font:700 22px Unbounded,Figtree,sans-serif;letter-spacing:.06em;color:#f1ecff}
#jx-gate.jx-v2 .jxv-card{background:rgba(22,15,54,.94);border:1px solid rgba(160,107,255,.24);border-radius:18px;box-shadow:0 30px 70px -30px rgba(0,0,0,.85)}
#jx-gate.jx-v2 .jxv-form h1{font-family:Oswald,"Barlow Semi Condensed",Barlow,sans-serif!important;font-weight:600!important;font-size:32px;line-height:1.15;letter-spacing:0;background:none!important;-webkit-background-clip:border-box!important;background-clip:border-box!important;-webkit-text-fill-color:#f1f0ff!important;color:#f1f0ff!important}
#jx-gate.jx-v2 .jxv-sub{color:#b3aad6;font-size:15px}
#jx-gate.jx-v2 label{font-family:Barlow,sans-serif;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#a99fd0}
#jx-gate.jx-v2 .jx-in input{font-family:Barlow,sans-serif;font-size:16px;background:#110b2c!important;border:1px solid #2b2160!important;border-radius:10px!important;color:#f1f0ff!important}
#jx-gate.jx-v2 .jx-in input:focus{border-color:rgba(160,107,255,.75)!important;box-shadow:0 0 0 3px rgba(123,60,255,.22)!important;outline:none}
#jx-gate.jx-v2 .jx-eye{color:#a99fd0}
#jx-gate.jx-v2 .jxv-go{font-family:"Barlow Semi Condensed",Barlow,sans-serif!important;font-size:18px!important;font-weight:700!important;letter-spacing:.01em;background:linear-gradient(90deg,#7b3cff,#e0398f)!important;border-radius:14px!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,.1),0 10px 26px -12px rgba(224,57,143,.65)!important}
#jx-gate.jx-v2 .jxv-badge{font-family:Barlow,sans-serif;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;padding:5px 10px;background:rgba(61,220,132,.14);color:#3fd47a;border:1px solid rgba(63,212,122,.6)}
#jx-gate.jx-v2 .jxv-badge.alu{background:rgba(123,60,255,.16);color:#cdb8ff;border-color:rgba(160,107,255,.34)}
#jx-gate.jx-v2 .jxv-alts{color:#a99fd0}
#jx-gate.jx-v2 .jxv-link{color:#b3aad6}
#jx-gate.jx-v2 .jxv-link.b{color:#b48cff}
#jx-gate.jx-v2 .jxv-lock svg{color:#3fd47a}
#jx-gate.jx-v2 .jxv-ghost h2{font-family:Oswald,"Barlow Semi Condensed",sans-serif;font-weight:600}
#jx-gate.jx-v2 .jxv-ovbg{background:linear-gradient(160deg,#1d1450 0%,#140d38 58%,#24103f 100%);box-shadow:inset 0 0 0 1px rgba(160,107,255,.28),0 0 50px -16px rgba(123,60,255,.55)}
#jx-gate.jx-v2 .jxv-ovbg::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(17,11,44,.15),rgba(17,11,44,.7));pointer-events:none}
#jx-gate.jx-v2 .jxv-film{opacity:.42}
#jx-gate.jx-v2 .jxv-ovc{z-index:1}
#jx-gate.jx-v2 .jxv-ovc h2{font-family:Oswald,"Barlow Semi Condensed",Barlow,sans-serif;font-weight:600;font-size:32px;color:#f1f0ff}
#jx-gate.jx-v2 .jxv-ovc p{color:#cfc8ea}
#jx-gate.jx-v2 .jxv-k{font-family:Barlow,sans-serif;font-weight:700;letter-spacing:.14em;color:#b48cff}
#jx-gate.jx-v2 .jxv-ghostbtn{font-family:Barlow,sans-serif;font-size:14px;font-weight:700;letter-spacing:0;min-height:44px;padding:0 26px;border:1px solid #2b2160;background:#1d1450;color:#f1f0ff}
#jx-gate.jx-v2 .jxv-ghostbtn:hover{background:#271b6b;border-color:#7b3cff;color:#fff}
#jx-gate.jx-v2 .jxv-ghostbtn:focus-visible{outline:2px solid #b48cff}
#jx-gate.jx-v2 .jxv-tabs{background:#110b2c;border-color:#2b2160}
#jx-gate.jx-v2 .jxv-tabs button{font-family:Barlow,sans-serif;color:#b3aad6}
#jx-gate.jx-v2 .jxv-pill{background:linear-gradient(90deg,#7b3cff,#e0398f)}
#jx-gate.jx-v2 .jxv-foot a{color:#b48cff}
@media (prefers-reduced-motion:reduce){#jx-gate.jx-v2 .jxv-wrap,#jx-gate.jx-v2 .jxv-form{animation:none}}
`;
  function addCSS() { if ($("#jx-css")) return; const s = document.createElement("style"); s.id = "jx-css"; s.textContent = CSS + CSS2 + CSS3; document.head.appendChild(s); }

  const LOGO = "<svg class=\"jx-logo\" viewBox=\"0 0 48 48\" aria-hidden=\"true\"><defs><linearGradient id=\"g2L1jx\" gradientUnits=\"userSpaceOnUse\" x1=\"10\" y1=\"8\" x2=\"34\" y2=\"40\"><stop offset=\"0\" stop-color=\"#a06bff\"/><stop offset=\".5\" stop-color=\"#c44fd2\"/><stop offset=\"1\" stop-color=\"#ff5f8f\"/></linearGradient><linearGradient id=\"t2L1jx\" gradientUnits=\"userSpaceOnUse\" x1=\"4\" y1=\"2\" x2=\"44\" y2=\"46\"><stop offset=\"0\" stop-color=\"#7b3cff\"/><stop offset=\".55\" stop-color=\"#b53cc6\"/><stop offset=\"1\" stop-color=\"#ff5a8a\"/></linearGradient><linearGradient id=\"d2L1jx\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#2a2672\"/><stop offset=\"1\" stop-color=\"#0f0c29\"/></linearGradient><linearGradient id=\"au2L1jx\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#ffd98a\"/><stop offset=\"1\" stop-color=\"#f0a531\"/></linearGradient><linearGradient id=\"aus2L1jx\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#e59a2a\"/><stop offset=\"1\" stop-color=\"#b86e12\"/></linearGradient><radialGradient id=\"glow2L1jx\" cx=\".5\" cy=\".5\" r=\".5\"><stop offset=\"0\" stop-color=\"#c44fd2\" stop-opacity=\".55\"/><stop offset=\"1\" stop-color=\"#c44fd2\" stop-opacity=\"0\"/></radialGradient><clipPath id=\"c2L1jx\"><rect width=\"48\" height=\"48\" rx=\"13\"/></clipPath></defs><g clip-path=\"url(#c2L1jx)\"><rect width=\"48\" height=\"48\" fill=\"url(#d2L1jx)\"/><g fill=\"#fff\"><circle cx=\"7.5\" cy=\"8\" r=\".6\" opacity=\".8\"/><circle cx=\"20\" cy=\"5.5\" r=\".45\" opacity=\".6\"/><circle cx=\"42\" cy=\"22\" r=\".5\" opacity=\".6\"/><circle cx=\"6\" cy=\"22\" r=\".4\" opacity=\".5\"/><circle cx=\"40\" cy=\"31\" r=\".4\" opacity=\".5\"/></g><ellipse cx=\"24\" cy=\"26\" rx=\"18\" ry=\"17\" fill=\"url(#glow2L1jx)\"/><g class=\"ct\" transform=\"translate(2.2 -1.62)\"><g transform=\"translate(2.6 6) scale(.9)\"><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(2.75 3.50)\" fill=\"none\" stroke=\"#2b0f63\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(2.20 2.80)\" fill=\"none\" stroke=\"#2b0f63\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(1.65 2.10)\" fill=\"none\" stroke=\"#2b0f63\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(1.10 1.40)\" fill=\"none\" stroke=\"#2b0f63\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(0.55 0.70)\" fill=\"none\" stroke=\"#2b0f63\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" fill=\"none\" stroke=\"url(#g2L1jx)\" stroke-width=\"7.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M20.5 12H28V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" transform=\"translate(-2.07 -2.07)\" fill=\"none\" stroke=\"#fff\" stroke-opacity=\".45\" stroke-width=\".8\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M28 15V34a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2v-3.5\" fill=\"none\" stroke=\"#fff\" stroke-opacity=\".95\" stroke-width=\"1.15\" stroke-linecap=\"round\" stroke-dasharray=\"2.2 2.3\"/><circle cx=\"12\" cy=\"32.5\" r=\"2.3\" fill=\"#ff5f8f\" stroke=\"#fff\" stroke-width=\"1\"/><circle cx=\"12\" cy=\"32.5\" r=\".8\" fill=\"#fff\"/></g><g transform=\"translate(25.3 13.9) scale(.62) translate(-25.3 -13.9)\"><line x1=\"25.3\" y1=\"13.9\" x2=\"25.3\" y2=\"2.8\" stroke=\"#f5b545\" stroke-width=\".75\" stroke-linecap=\"round\"/><circle cx=\"25.3\" cy=\"2.7\" r=\".75\" fill=\"url(#au2L1jx)\"/><g transform=\"translate(25.55 3.4) scale(.78) translate(-25.55 -3.4)\"><path d=\"M25.55 3.6c1.9-.9 3.6.6 5.5-.3s2.6-.8 2.6-.8v5.6s-.8 0-2.6.8-3.6-.7-5.5.3z\" fill=\"url(#aus2L1jx)\" transform=\"translate(.35 .55)\"/><path d=\"M25.55 3.6c1.9-.9 3.6.6 5.5-.3s2.6-.8 2.6-.8v5.6s-.8 0-2.6.8-3.6-.7-5.5.3z\" fill=\"url(#au2L1jx)\"/><path d=\"M25.55 3.6c1.9-.9 3.6.6 5.5-.3v2.8c-1.9.8-3.6-.7-5.5.3z\" fill=\"#fff\" opacity=\".22\"/></g></g><g transform=\"translate(21.35 8.799999999999999) scale(.26)\" opacity=\"0.6\"><rect x=\"3.2\" y=\"5.6\" width=\"4.6\" height=\"7.6\" rx=\"1.8\" fill=\"#2b0f63\"/><path d=\"M4.4 7.2h2.2\" stroke=\"#2b0f63\" stroke-width=\".8\" stroke-linecap=\"round\"/><g stroke=\"#2b0f63\" stroke-linecap=\"round\" fill=\"none\"><path d=\"M8.3 12.4 6.6 18.6\" stroke-width=\"2.6\"/><path d=\"M10.6 12.4 12.6 18.6\" stroke-width=\"2.6\"/><path d=\"M10.3 7.2 15.4 5.9\" stroke-width=\"2.1\"/><path d=\"M10.3 9.4 15.4 8.9\" stroke-width=\"2.1\"/></g><rect x=\"6.3\" y=\"5.2\" width=\"5.4\" height=\"8\" rx=\"2.5\" fill=\"#2b0f63\"/><path d=\"M6.6 9.6h4.8\" stroke=\"#2b0f63\" stroke-width=\"1.1\"/><rect x=\"4.9\" y=\"17.9\" width=\"3.3\" height=\"2.1\" rx=\".9\" fill=\"#2b0f63\"/><rect x=\"11.4\" y=\"17.9\" width=\"3.3\" height=\"2.1\" rx=\".9\" fill=\"#2b0f63\"/><circle cx=\"15.7\" cy=\"5.8\" r=\"1.05\" fill=\"#2b0f63\"/><circle cx=\"15.7\" cy=\"8.85\" r=\"1.05\" fill=\"#2b0f63\"/><circle cx=\"9.3\" cy=\"2.9\" r=\"2.5\" fill=\"#2b0f63\"/><path d=\"M6.7 2.6a2.6 2.6 0 0 1 5.2 0z\" fill=\"#2b0f63\"/><path d=\"M10.9 2.4h2.6a.6.6 0 0 1 0 1.1h-2.6z\" fill=\"#2b0f63\"/><circle cx=\"10.6\" cy=\"3.3\" r=\".35\" fill=\"#2b0f63\"/></g><g transform=\"translate(21 8.35) scale(.26)\" opacity=\"1\"><rect x=\"3.2\" y=\"5.6\" width=\"4.6\" height=\"7.6\" rx=\"1.8\" fill=\"#ff5f8f\"/><path d=\"M4.4 7.2h2.2\" stroke=\"#ffd0dd\" stroke-width=\".8\" stroke-linecap=\"round\"/><g stroke=\"#fff\" stroke-linecap=\"round\" fill=\"none\"><path d=\"M8.3 12.4 6.6 18.6\" stroke-width=\"2.6\"/><path d=\"M10.6 12.4 12.6 18.6\" stroke-width=\"2.6\"/><path d=\"M10.3 7.2 15.4 5.9\" stroke-width=\"2.1\"/><path d=\"M10.3 9.4 15.4 8.9\" stroke-width=\"2.1\"/></g><rect x=\"6.3\" y=\"5.2\" width=\"5.4\" height=\"8\" rx=\"2.5\" fill=\"#fff\"/><path d=\"M6.6 9.6h4.8\" stroke=\"#c44fd2\" stroke-width=\"1.1\"/><rect x=\"4.9\" y=\"17.9\" width=\"3.3\" height=\"2.1\" rx=\".9\" fill=\"#f5b545\"/><rect x=\"11.4\" y=\"17.9\" width=\"3.3\" height=\"2.1\" rx=\".9\" fill=\"#f5b545\"/><circle cx=\"15.7\" cy=\"5.8\" r=\"1.05\" fill=\"#ffe1c9\"/><circle cx=\"15.7\" cy=\"8.85\" r=\"1.05\" fill=\"#ffe1c9\"/><circle cx=\"9.3\" cy=\"2.9\" r=\"2.5\" fill=\"#ffe1c9\"/><path d=\"M6.7 2.6a2.6 2.6 0 0 1 5.2 0z\" fill=\"#7b3cff\"/><path d=\"M10.9 2.4h2.6a.6.6 0 0 1 0 1.1h-2.6z\" fill=\"#7b3cff\"/><circle cx=\"10.6\" cy=\"3.3\" r=\".35\" fill=\"#2b0f63\"/></g></g></g></svg>";
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A9.9 9.9 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const SCENE = (()=>{let st="";for(let i=0;i<70;i++)st+=`<circle class="jx-st" style="animation-delay:${(i%9)*.5}s" cx="${(i*97.3)%1000}" cy="${(i*53.1)%520}" r="${i%6?1.1:2.2}" fill="#fff" opacity="${.3+(i%4)*.16}"/>`;
    return `<div class="jx-hero2 jx-hasfilm" aria-hidden="true"><video class="jx-film" src="video/filme.mp4" poster="video/filme.jpg" autoplay muted loop playsinline preload="auto"></video><svg class="jx-scene" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="jxSk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0828"/><stop offset=".55" stop-color="#22165a"/><stop offset="1" stop-color="#3b1f78"/></linearGradient><linearGradient id="jxMt1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a3aa8"/><stop offset="1" stop-color="#1a1042"/></linearGradient><linearGradient id="jxTr" x1="0" x2="1"><stop offset="0" stop-color="#2fbf6a"/><stop offset="1" stop-color="#7cf0a8"/></linearGradient><radialGradient id="jxGl"><stop offset="0" stop-color="#ffd166" stop-opacity=".8"/><stop offset="1" stop-color="#ffd166" stop-opacity="0"/></radialGradient></defs>
      <rect width="1000" height="1000" fill="url(#jxSk)"/>${st}<path class="jx-shoot" d="M820 120 l-150 60" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="640" cy="330" r="150" fill="url(#jxGl)" class="jx-glow"/>
      <path d="M0 1000 V640 L160 520 L300 600 L460 470 L600 560 L740 450 L880 540 L1000 480 V1000Z" fill="#2c2766" opacity=".85"/>
      <path d="M0 1000 V760 L120 730 L260 700 L400 660 L520 600 L640 330 L760 520 L880 600 L1000 640 V1000Z" fill="url(#jxMt1)"/>
      <path d="M640 330 L604 392 L622 386 L640 402 L656 384 L676 394Z" fill="#f1ecff" opacity=".92"/>
      <path d="M40 900 C180 880 220 820 320 800 S460 740 520 690 S600 560 640 360" fill="none" stroke="#120b30" stroke-width="22" stroke-linecap="round" opacity=".55"/>
      <path class="jx-trail" d="M40 900 C180 880 220 820 320 800 S460 740 520 690 S600 560 640 360" fill="none" stroke="url(#jxTr)" stroke-width="9" stroke-linecap="round"/>
      <g transform="translate(640 330)"><path d="M0 0 v-70" stroke="#e9e4ff" stroke-width="5" stroke-linecap="round"/><path class="jx-flag" d="M3 -70 h62 l-14 18 l14 18 h-62z" fill="#ff5f8f"/></g>
      <g fill="#ff7a1a"><path d="M300 806 l26 -40 l26 40z"/><path d="M500 702 l22 -34 l22 34z"/></g>
    </svg><div class="jx-copy"><span class="jx-k">A JORNADA</span><h2>Sua trilha diária<br>até a aprovação</h2><ul><li>Metas diárias montadas para o seu concurso</li><li>Revisões, questões e materiais num lugar só</li><li>Cada dia estudado é um passo até o topo</li></ul></div></div>`})();
  const ART = SCENE || `<svg class="jx-art" viewBox="0 0 1000 1000" aria-hidden="true"><circle class="ring" cx="500" cy="500" r="470"/><circle class="ring b" cx="500" cy="500" r="380"/><circle class="ring" cx="500" cy="500" r="300"/><circle class="ring" cx="500" cy="500" r="150"/><path class="ring" d="M30 500h940M500 30v940"/><g class="bigmark" transform="translate(290 290) scale(8.75)">${LOGO.replace(/<svg[^>]*>/, "").replace("</svg>", "").replace(/id="([^"]+)jx"/g, 'id="$1jxa"').replace(/url\(#([^)]+)jx\)/g, "url(#$1jxa)")}</g></svg>`;
  function pwField(id, label, ac, hint) {
    return `<label for="${id}">${label}</label><div class="jx-in"><input id="${id}" class="pw" type="password" minlength="6" autocomplete="${ac}" required><button type="button" class="jx-eye" data-eye="${id}" aria-label="Mostrar senha" aria-pressed="false" title="Mostrar senha">${EYE}</button></div>${hint ? `<div class="jx-hint">${hint}</div>` : ""}`;
  }
  /* Cenas da entrada (2026-12): criar conta = alpinista no pé da montanha, ao amanhecer; entrar = meio do caminho, nevasca, barraca com lamparina.
     Desenho vetorial em camadas, animado só com CSS; as duas ficam empilhadas e trocam com esmaecimento. */
  function jxvCenas() {
    const FIG = `<rect x="3.2" y="5.6" width="4.6" height="7.6" rx="1.8" fill="#ff5f8f"/><g stroke="#fff" stroke-linecap="round" fill="none"><path d="M8.3 12.4 6.6 18.6" stroke-width="2.6"/><path d="M10.6 12.4 12.6 18.6" stroke-width="2.6"/><path d="M10.3 7.2 15.4 5.9" stroke-width="2.1"/><path d="M10.3 9.4 15.4 8.9" stroke-width="2.1"/></g><rect x="6.3" y="5.2" width="5.4" height="8" rx="2.5" fill="#fff"/><path d="M6.6 9.6h4.8" stroke="#c44fd2" stroke-width="1.1"/><rect x="4.9" y="17.9" width="3.3" height="2.1" rx=".9" fill="#f5b545"/><rect x="11.4" y="17.9" width="3.3" height="2.1" rx=".9" fill="#f5b545"/><circle cx="15.7" cy="5.8" r="1.05" fill="#ffe1c9"/><circle cx="15.7" cy="8.85" r="1.05" fill="#ffe1c9"/><circle cx="9.3" cy="2.9" r="2.5" fill="#ffe1c9"/><path d="M6.7 2.6a2.6 2.6 0 0 1 5.2 0z" fill="#7b3cff"/><path d="M10.9 2.4h2.6a.6.6 0 0 1 0 1.1h-2.6z" fill="#7b3cff"/>`;
    const rnd = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
    const N = v => (+v).toFixed(1);
    /* pinheiro em silhueta; cordilheira ao fundo; pico com face clara, face em sombra e neve no cume */
    const pine = (x, y, k, c) => `<g transform="translate(${x} ${y}) scale(${k})"><rect x="-1.500" y="-4" width="3" height="8" fill="${c}"/><path d="M0 -50 L9 -32 H5 L13 -17 H7 L17 0 H-17 L-7 -17 H-13 L-5 -32 H-9Z" fill="${c}"/></g>`;
    const ridge = (seed, y, amp, step, fill, op) => { let d = `M-20 600 L-20 ${N(y)}`, up = 1; for (let x = -20, k = 0; x <= 660; k++) { const dx = step * (.55 + rnd(seed + k) * .9); x += dx; d += ` L${N(x)} ${N(y - (up ? amp * (.35 + rnd(seed + k * 2.3) * .65) : amp * rnd(seed + k * 1.7) * .25))}`; up = !up; } return `<path d="${d} L660 600Z" fill="${fill}" opacity="${op || 1}"/>`; };
    const peak = (ax, ay, lx, rx, by, c1, c2, sn, seed) => { const h = by - ay; let z = ""; for (let t = 1; t >= .06; t -= .14) z += ` L${N(ax + (rx - ax) * .16 * t + (rnd(seed + t * 9) - .5) * h * .09)} ${N(ay + h * t)}`;
      const cap = .2 + rnd(seed) * .08, cl = ax + (lx - ax) * cap, cr = ax + (rx - ax) * cap, cy = ay + h * cap, w = cr - cl;
      return `<path d="M${lx} ${by} L${ax} ${ay} L${rx} ${by}Z" fill="${c1}"/><path d="M${ax} ${ay} L${rx} ${by}${z}Z" fill="${c2}"/>` + (sn ? `<path d="M${ax} ${ay} L${N(cr)} ${N(cy)} L${N(cl + w * .78)} ${N(cy - h * .05)} L${N(cl + w * .62)} ${N(cy + h * .07)} L${N(cl + w * .45)} ${N(cy - h * .03)} L${N(cl + w * .28)} ${N(cy + h * .05)} L${N(cl + w * .12)} ${N(cy - h * .02)} L${N(cl)} ${N(cy)}Z" fill="${sn}"/><path d="M${ax} ${ay} L${N(cr)} ${N(cy)} L${N(cl + w * .78)} ${N(cy - h * .05)} L${N(cl + w * .62)} ${N(cy + h * .07)} L${N(ax + w * .04)} ${N(cy - h * .02)}Z" fill="#2a1a6e" opacity=".16"/>` : ""); };
    const pines = (seed, n, x0, x1, y, k, c) => { let o = ""; for (let q = 0; q < n; q++) o += pine(N(x0 + (x1 - x0) * (q + rnd(seed + q) * .8) / n), N(y + rnd(seed + q * 3) * 8), N(k * (.7 + rnd(seed + q * 5) * .6)), c); return o; };
    const streak = (x, y, w, o) => `<rect x="${x}" y="${y}" width="${w}" height="5" rx="2.500" fill="#fff" opacity="${o}"/><rect x="${x + w * .3}" y="${y - 7}" width="${w * .5}" height="4" rx="2" fill="#fff" opacity="${o * .8}"/>`;
    /* ---- criar conta: amanhecer, alpinista pequeno diante da cordilheira ---- */
    const up = `<svg class="jxv-sc jxv-sc-up" viewBox="0 0 620 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
      <linearGradient id="jcSk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a2bb8"/><stop offset=".22" stop-color="#8a4dff"/><stop offset=".4" stop-color="#e86aa8"/><stop offset=".54" stop-color="#ffb08a"/><stop offset=".66" stop-color="#ffe2b0"/></linearGradient>
      <radialGradient id="jcSg"><stop offset="0" stop-color="#fff8d8" stop-opacity=".95"/><stop offset=".35" stop-color="#ffd98a" stop-opacity=".5"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
      <linearGradient id="jcA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9a8ff"/><stop offset="1" stop-color="#e9b6d8"/></linearGradient>
      <linearGradient id="jcB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a47cf0"/><stop offset="1" stop-color="#c79be0"/></linearGradient>
      <linearGradient id="jcC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a5ee8"/><stop offset="1" stop-color="#9a74dc"/></linearGradient>
      <linearGradient id="jcCs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a36c0"/><stop offset="1" stop-color="#7a58cc"/></linearGradient>
      <linearGradient id="jcD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a44c8"/><stop offset="1" stop-color="#4a2a9a"/></linearGradient>
      <linearGradient id="jcE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#47279a"/><stop offset="1" stop-color="#2f1870"/></linearGradient>
      <linearGradient id="jcF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1560"/><stop offset="1" stop-color="#170b3a"/></linearGradient>
      <linearGradient id="jcG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a0d44"/><stop offset="1" stop-color="#0d0624"/></linearGradient>
      <linearGradient id="jcHz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd9c0" stop-opacity="0"/><stop offset="1" stop-color="#ffd9c0" stop-opacity=".5"/></linearGradient></defs>
      <rect width="620" height="600" fill="url(#jcSk)"/>
      <g class="jxv-drift">${streak(40, 128, 120, .5)}${streak(430, 176, 150, .42)}</g><g class="jxv-drift b">${streak(250, 92, 90, .32)}${streak(-10, 236, 110, .4)}</g>
      <circle class="jxv-pulse" cx="210" cy="322" r="150" fill="url(#jcSg)"/><circle cx="210" cy="322" r="34" fill="#fff6d0"/>
      <g class="jxv-birds" fill="none" stroke="#4a2a8a" stroke-width="1.600" stroke-linecap="round"><path d="M120 235 q4 -4 8 0 q4 -4 8 0"/><path d="M142 248 q3 -3 6 0 q3 -3 6 0"/><path d="M104 252 q3 -3 6 0 q3 -3 6 0"/></g>
      ${ridge(11, 340, 46, 46, "url(#jcA)", .9)}
      ${peak(120, 236, 20, 250, 420, "url(#jcB)", "#8f6ad8", "#fff", 5)}${peak(560, 214, 440, 700, 420, "url(#jcB)", "#8f6ad8", "#fff", 8)}
      <rect y="300" width="620" height="120" fill="url(#jcHz)"/>
      ${peak(292, 190, 170, 420, 440, "url(#jcC)", "url(#jcCs)", "#fff", 14)}
      ${peak(404, 92, 236, 590, 460, "url(#jcC)", "url(#jcCs)", "#fff", 21)}
      <g transform="translate(404 92)"><line y2="-13" stroke="#f5b545" stroke-width="1.400" stroke-linecap="round"/><path class="jxv-flag" d="M.5 -13 q4 -2 8 0 t7 -.5 v6 q-3.500 1.500 -7 .5 t-8 .5z" fill="#f5b545"/></g>
      <rect y="360" width="620" height="100" fill="url(#jcHz)" opacity=".7"/>
      ${ridge(33, 420, 34, 60, "url(#jcD)")}
      <path d="M-20 452 Q80 420 190 440 T400 432 T640 446 L640 600 L-20 600Z" fill="url(#jcE)"/>${pines(7, 16, 330, 640, 440, .3, "#3a1f86")}${pines(19, 9, -10, 200, 446, .32, "#3a1f86")}
      <path d="M-20 488 Q120 452 270 476 T640 470 L640 600 L-20 600Z" fill="url(#jcF)"/>${pines(29, 9, 380, 640, 478, .52, "#211052")}
      <path class="jxv-way" d="M330 520 C360 500 300 486 322 470 C344 452 392 458 384 436 C378 418 340 410 356 380 C372 350 408 330 396 280 C388 240 410 170 404 100" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.800" stroke-linecap="round" stroke-dasharray="2 7"/>
      <path d="M-20 600 L-20 500 Q150 480 300 520 T640 540 L640 600Z" fill="url(#jcG)"/>
      ${pine(52, 520, 2.6, "#0d0624")}${pine(112, 532, 1.7, "#0d0624")}${pine(8, 540, 1.9, "#0d0624")}${pine(588, 552, 1.5, "#0d0624")}
      <g transform="translate(262 516)"><rect x="-1" y="-20" width="2" height="24" fill="#3a2410"/><path d="M-2 -21 h22 l5 5 l-5 5 h-22z" fill="#f5b545"/><text x="9.500" y="-12.500" text-anchor="middle" font-family="Oswald,Figtree,sans-serif" font-weight="700" font-size="6.500" letter-spacing=".8" fill="#3a1f0a">INÍCIO</text></g>
      <ellipse cx="322" cy="522" rx="11" ry="2.200" fill="#05020f" opacity=".5"/>
      <g class="jxv-step" transform="translate(310 496) scale(1.3)">${FIG}</g>
    </svg>`;
    /* ---- entrar: nevasca, barraca pequena com lamparina no meio de uma cordilheira alta ---- */
    const flakes = (seed, n, r, o) => { let f = ""; for (let q = 0; q < n; q++) { const x = (rnd(seed + q) * 820 - 60).toFixed(0), y = (rnd(seed + q * 3.7 + 9) * 600).toFixed(0), rr = (r * (.6 + rnd(seed + q * 1.9) * .8)).toFixed(1); f += `<circle cx="${x}" cy="${y}" r="${rr}"/><circle cx="${+x + 150}" cy="${+y - 600}" r="${rr}"/>`; } return `<g fill="#fff" opacity="${o}">${f}</g>`; };
    const inn = `<svg class="jxv-sc jxv-sc-in" viewBox="0 0 620 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
      <linearGradient id="jnSk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#080720"/><stop offset=".4" stop-color="#1c1754"/><stop offset=".7" stop-color="#3a2f8c"/><stop offset="1" stop-color="#5a4bb0"/></linearGradient>
      <linearGradient id="jnA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a4098"/><stop offset="1" stop-color="#5d52ac"/></linearGradient>
      <linearGradient id="jnB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8f84d8"/><stop offset="1" stop-color="#5a4eb0"/></linearGradient>
      <linearGradient id="jnBs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f3690"/><stop offset="1" stop-color="#4a3f9c"/></linearGradient>
      <linearGradient id="jnC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9aef0"/><stop offset="1" stop-color="#5f52b4"/></linearGradient>
      <linearGradient id="jnCs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2f88"/><stop offset="1" stop-color="#2e2574"/></linearGradient>
      <linearGradient id="jnD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfc6f8"/><stop offset=".5" stop-color="#8a7cd4"/><stop offset="1" stop-color="#3d3190"/></linearGradient>
      <linearGradient id="jnE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2170"/><stop offset="1" stop-color="#17113f"/></linearGradient>
      <linearGradient id="jnG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#120d36"/><stop offset="1" stop-color="#080518"/></linearGradient>
      <linearGradient id="jnTn" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7fa8"/><stop offset="1" stop-color="#b03fd0"/></linearGradient>
      <radialGradient id="jnGl"><stop offset="0" stop-color="#ffe2a0" stop-opacity=".9"/><stop offset=".4" stop-color="#ffab52" stop-opacity=".35"/><stop offset="1" stop-color="#ff9f4a" stop-opacity="0"/></radialGradient>
      <radialGradient id="jnIn" cx=".5" cy=".8" r=".8"><stop offset="0" stop-color="#fff4c4"/><stop offset=".55" stop-color="#ffc25a"/><stop offset="1" stop-color="#e8782a"/></radialGradient>
      <linearGradient id="jnHz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9aef0" stop-opacity="0"/><stop offset="1" stop-color="#b9aef0" stop-opacity=".42"/></linearGradient></defs>
      <rect width="620" height="600" fill="url(#jnSk)"/>
      ${ridge(51, 300, 70, 52, "url(#jnA)", .8)}
      ${peak(96, 150, -40, 250, 430, "url(#jnB)", "url(#jnBs)", "#e9e4ff", 3)}${peak(548, 132, 420, 700, 430, "url(#jnB)", "url(#jnBs)", "#e9e4ff", 6)}
      <rect y="250" width="620" height="180" fill="url(#jnHz)"/>
      ${peak(236, 104, 90, 380, 450, "url(#jnC)", "url(#jnCs)", "#f6f3ff", 12)}
      ${peak(410, 44, 250, 600, 470, "url(#jnC)", "url(#jnCs)", "#f6f3ff", 17)}
      <g transform="translate(410 44)" opacity=".75"><line y2="-11" stroke="#f5b545" stroke-width="1.300"/><path class="jxv-flag" d="M.5 -11 q3.500 -2 7 0 t6 -.5 v5 q-3 1.500 -6 .5 t-7 .5z" fill="#f5b545"/></g>
      <rect y="330" width="620" height="140" fill="url(#jnHz)" opacity=".8"/>
      <path d="M-20 600 L-20 440 L40 424 L96 432 L150 408 L214 414 L262 398 L360 398 L398 382 L452 392 L520 360 L580 372 L640 344 L640 600Z" fill="url(#jnD)"/>
      <path d="M360 398 L398 382 L452 392 L520 360 L580 372 L640 344 L640 600 L300 600 C352 540 392 470 360 398Z" fill="#2e2574" opacity=".42"/>
      <path d="M392 384 C410 350 396 300 414 250 C424 214 404 150 410 60" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1.600" stroke-linecap="round" stroke-dasharray="2 7"/>
      <ellipse class="jxv-flick" cx="312" cy="388" rx="92" ry="62" fill="url(#jnGl)"/>
      <ellipse cx="312" cy="399" rx="52" ry="5" fill="#ffc25a" opacity=".35"/>
      <g transform="translate(312 398) scale(.4)">
        <path d="M-84 0 L0 -104 L84 0Z" fill="url(#jnTn)"/><path d="M0 -104 L84 0 L30 0Z" fill="#7a2aa0"/>
        <path d="M-40 0 L0 -74 L36 0Z" fill="url(#jnIn)"/><g class="jxv-flick2"><path d="M-40 0 L0 -74 L36 0Z" fill="#fff6d0" opacity=".3"/></g>
        <g transform="translate(-10 -1)"><path d="M-12 0 q2 -22 10 -24 q10 -2 12 24z" fill="#ff5f8f"/><rect x="-17" y="-22" width="8" height="18" rx="3.500" fill="#c44fd2"/><path d="M-6 0 h20 q4 0 4 -4 q0 -3 -4 -3 h-12z" fill="#3b2a78"/><circle cx="1" cy="-30" r="6.500" fill="#ffe1c9"/><path d="M-6 -31 a7 7 0 0 1 14 0z" fill="#7b3cff"/><path d="M6 -32 h6 a1.500 1.500 0 0 1 0 3 h-6z" fill="#7b3cff"/></g>
        <g transform="translate(20 -2)"><rect x="-5" y="-19" width="10" height="3" rx="1" fill="#5a3a1e"/><rect class="jxv-flick2" x="-4" y="-16" width="8" height="12" rx="2" fill="#fffbe0"/><rect x="-5.500" y="-4" width="11" height="4" rx="1" fill="#5a3a1e"/></g>
        <path d="M-40 0 L0 -74 L-8 -66 L-30 -4Z" fill="#8f2fb0"/>
        <path d="M-88 2 L0 -108 L88 2" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>
        <ellipse cx="-74" cy="4" rx="30" ry="8" fill="#f3efff"/><ellipse cx="76" cy="5" rx="34" ry="9" fill="#cfc6ff"/>
        <g transform="translate(128 0)"><line x1="0" y1="2" x2="8" y2="-46" stroke="#e9e4ff" stroke-width="4" stroke-linecap="round"/><path d="M-4 -44 q12 -8 26 0" fill="none" stroke="#f5b545" stroke-width="5" stroke-linecap="round"/></g>
      </g>
      <path d="M-20 600 L-20 476 Q110 446 250 474 T470 478 T640 462 L640 600Z" fill="url(#jnE)"/>${pines(61, 8, 400, 640, 470, .5, "#1c1650")}${pines(73, 5, -10, 150, 468, .46, "#1c1650")}
      <path class="jxv-way" d="M250 600 C232 570 300 552 292 524 C286 500 236 492 256 466 C270 448 296 428 306 402" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.800" stroke-linecap="round" stroke-dasharray="2 7"/>
      <path d="M-20 600 L-20 522 Q90 498 190 530 Q330 574 470 540 T640 520 L640 600Z" fill="url(#jnG)"/>
      ${pine(44, 536, 2.5, "#080518")}${pine(104, 546, 1.6, "#080518")}${pine(4, 552, 1.8, "#080518")}${pine(574, 540, 2.1, "#080518")}${pine(528, 552, 1.3, "#080518")}
      <g class="jxv-wind" stroke="#fff" stroke-linecap="round" fill="none"><path d="M40 160 h120" stroke-width="1.600" opacity=".28"/><path d="M360 250 h170" stroke-width="1.600" opacity=".22"/><path d="M120 470 h150" stroke-width="1.600" opacity=".2"/><path d="M430 520 h110" stroke-width="1.600" opacity=".24"/></g>
      <g class="jxv-snow s1">${flakes(3, 22, 2.6, .95)}</g><g class="jxv-snow s2">${flakes(41, 34, 1.7, .75)}</g><g class="jxv-snow s3">${flakes(87, 44, 1.1, .55)}</g>
    </svg>`;
    return up + inn;
  }
  /* Entrada nova (2026-11): cartão com dois lados, aluno e gestão. A faixa colorida desliza como líquido para o outro lado. */
  function gateV2(mode, msg, T0, pws) {
    const adm = mode === "adm";
    const btn = { in: "Entrar", adm: "Entrar na Gestão", up: "Criar minha conta", reset: "Enviar link" }[mode];
    const alt = mode === "in" ? `<button type="button" class="jxv-link" data-m="reset">Esqueci a senha</button><span class="jxv-alt">Primeira vez aqui? <button type="button" class="jxv-link b" data-m="up">Criar conta grátis</button></span>`
      : mode === "up" ? `<span class="jxv-alt">Já tem conta? <button type="button" class="jxv-link b" data-m="in">Entrar</button></span>`
        : mode === "reset" ? `<span class="jxv-alt"><button type="button" class="jxv-link b" data-m="in">Voltar para entrar</button></span>`
          : `<button type="button" class="jxv-link" data-m="reset">Esqueci a senha</button>`;
    const form = `<form class="jxv-form" novalidate>
        ${adm ? '<span class="jxv-badge">Equipe do Grupo RP</span>' : '<span class="jxv-badge alu">Área do aluno</span>'}
        <h1>${T0[0]}</h1><p class="jxv-sub">${adm ? "Entre com a sua conta de gestor para abrir o painel de gestão." : T0[1]}</p>
        <label for="jx-em">E-mail</label><div class="jx-in"><input id="jx-em" type="email" autocomplete="email" inputmode="email" required></div>
        ${pws}
        <button class="jx-btn jxv-go" type="submit">${btn}</button>
        <div class="jx-msg" role="status" aria-live="polite">${msg || ""}</div>
        <div class="jxv-alts">${alt}</div>
        ${adm ? '<p class="jxv-lock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>Acesso protegido: só contas de administrador entram aqui.</p>' : ""}
      </form>`;
    const ghost = (t, d) => `<div class="jxv-ghost" aria-hidden="true"><h2>${t}</h2><p>${d}</p></div>`;
    return `<div class="jxv-bg" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="jxv-wrap">
      <div class="jxv-top"><div class="jx-tile">${LOGO}</div><span class="jx-name">A JORNADA</span></div>
      <div class="jxv-tabs" role="tablist"><span class="jxv-pill" aria-hidden="true"></span><button type="button" role="tab" aria-selected="${!adm}" data-m="in">Sou aluno</button><button type="button" role="tab" aria-selected="${adm}" data-m="adm">Gestão do grupo</button></div>
      <div class="jxv-card">
        <section class="jxv-pane jxv-alu">${adm ? ghost("Área do aluno", "Sua trilha diária até a aprovação.") : form}</section>
        <section class="jxv-pane jxv-ges">${adm ? form : ghost("Gestão do grupo", "Alunos, pagamentos e finanças.")}</section>
        <div class="jxv-ov">
          <div class="jxv-ovbg">${jxvCenas()}</div>
          <div class="jxv-ovc jxv-ov-r"><div class="jxv-cap"><span class="jxv-k jxv-m-in">No meio do caminho</span><span class="jxv-k jxv-m-up">O começo da trilha</span><h2 class="jxv-m-in">Lá fora, a tempestade. Aqui dentro, a sua meta.</h2><h2 class="jxv-m-up">Todo cume começa no primeiro passo.</h2></div><div class="jxv-eq"><p>Faz parte da equipe do Grupo RP?</p><button type="button" class="jxv-ghostbtn" data-m="adm">Área do gestor</button></div></div>
          <div class="jxv-ovc jxv-ov-l"><div class="jxv-cap"><span class="jxv-k">Sua trilha diária até a aprovação</span><h2>É aluno da A Jornada?</h2></div><div class="jxv-eq"><p>Volte para a sua trilha: meta do dia, revisões e simulados.</p><button type="button" class="jxv-ghostbtn" data-m="in">Entrar como aluno</button></div></div>
        </div>
      </div>
      <p class="jxv-foot"><a href="planos.html">Ver planos e preços →</a></p>
    </div>`;
  }
  function gate(mode, msg) {
    addCSS(); let g = $("#jx-gate"); if (!g) { g = el('<div id="jx-gate" role="dialog" aria-modal="true" aria-label="A Jornada: entrar ou criar conta"></div>');
      /* surge suave por cima da abertura: começa invisível e só depois de desenhada vai a 100% */
      g.style.opacity = "0"; document.body.appendChild(g); const g0 = g; void g0.offsetWidth;
      requestAnimationFrame(() => { void g0.offsetWidth; g0.style.transition = "opacity .35s ease"; g0.style.opacity = "1"; setTimeout(() => { g0.style.transition = ""; g0.style.opacity = ""; }, 420); }); }
    const T0 = {
      in: ["Bem-vindo(a) de volta", "Entre para continuar a sua Jornada."],
      up: ["Comece a sua jornada", "Crie a sua conta e monte o plano de estudos do seu concurso."],
      reset: ["Recuperar a senha", "Enviaremos um link para o seu e-mail."],
      newpw: ["Nova senha", "Escolha a nova senha de acesso."],
      adm: ["Área do gestor", "Acesso só para a equipe do Grupo RP. Entre com a sua conta de gestor para abrir o painel de gestão."],
      cfg: ["Falta configurar", "Preencha o arquivo config.js com o endereço e a chave pública do seu Supabase."]
    }[mode];
    const em = mode !== "newpw" && mode !== "cfg";
    const pws = mode === "in" || mode === "adm" ? pwField("jx-pw", "Senha", "current-password")
      : mode === "up" || mode === "newpw" ? pwField("jx-pw", mode === "up" ? "Crie uma senha" : "Nova senha", "new-password", "Pelo menos 6 caracteres.") + pwField("jx-pw2", "Confirme a senha", "new-password") : "";
    const mini = mode === "in" ? [["up", "Criar conta", "Primeira vez aqui? Cadastre-se e escolha o seu concurso."], ["reset", "Esqueci a senha", "Receba um link no e-mail para criar outra."]]
      : mode === "up" ? [["in", "Já tenho conta", "Entre com o seu e-mail e a sua senha."], ["reset", "Esqueci a senha", "Receba um link no e-mail para criar outra."]]
        : mode === "cfg" ? [] : mode === "adm" ? [["in", "Sou aluno", "Entrar na área de estudos com o seu e-mail e a sua senha."], ["reset", "Esqueci a senha", "Receba um link no e-mail para criar outra."]] : [["in", "Voltar para entrar", "Entre com o seu e-mail e a sua senha."], ["up", "Criar conta", "Primeira vez aqui? Cadastre-se."]];
    const V2 = ["in", "up", "reset", "adm"].includes(mode);
    g.classList.toggle("jx-v2", V2); g.classList.remove("go-adm", "go-alu"); g.classList.toggle("is-adm", V2 && mode === "adm"); g.classList.toggle("is-alu", V2 && mode !== "adm");
    gate.quiet = false; const prevMode = g.dataset.mode || ""; g.dataset.mode = mode;
    /* mesma tela de novo (ex.: aviso de erro): sem animação de entrada, para não piscar */
    g.classList.toggle("jxv-still", V2 && prevMode === mode);
    const keep = V2 && g.querySelector(".jxv-card");
    if (keep) {
      /* troca só o conteúdo dos lados; a faixa colorida e o filme continuam no lugar (recriá-los fazia a tela piscar) */
      const t = document.createElement("div"); t.innerHTML = gateV2(mode, msg, T0, pws);
      [".jxv-alu", ".jxv-ges", ".jxv-tabs"].forEach(sel => { const a = g.querySelector(sel), b = t.querySelector(sel); if (a && b) a.replaceWith(b); });
    }
    else if (V2) g.innerHTML = gateV2(mode, msg, T0, pws); else g.innerHTML = `${ART}<div class="jx-wrap">
      <div class="jx-top"><div class="jx-tile">${LOGO}</div><span class="jx-name">A JORNADA</span>
</div>
      <form class="jx-card jx-hero" novalidate>
        <h1>${T0[0]}</h1><p class="jx-sub">${T0[1]}</p>
        ${em ? '<label for="jx-em">E-mail</label><div class="jx-in"><input id="jx-em" type="email" autocomplete="email" inputmode="email" required></div>' : ""}
        ${pws}
        ${mode !== "cfg" ? `<div class="jx-row"><button class="jx-btn" type="submit">${{ in: "Entrar", adm: "Entrar na Gestão", up: "Criar minha conta", reset: "Enviar link", newpw: "Salvar a nova senha" }[mode]}</button></div>` : ""}
        <div class="jx-msg" role="status" aria-live="polite">${msg || ""}</div>
      </form>
      ${mini.length ? `<div class="jx-duo">${mini.map(([m, t, d]) => `<button type="button" class="jx-card jx-mini" data-m="${m}"><b>${t}</b><span>${d}</span></button>`).join("")}</div>` : ""}
      ${mode === "in" || mode === "up" ? `<p style="text-align:center;margin:14px 0 0"><a href="planos.html" style="color:#c9b2ff;font-weight:600">Ver planos e preços →</a></p><p style="text-align:center;margin:10px 0 0"><button type="button" data-m="adm" style="all:unset;cursor:pointer;color:#cbbfe8;font-size:13px;text-decoration:underline;text-underline-offset:3px">Área do gestor (equipe do Grupo RP)</button></p>` : ""}
    </div>`;
    g.querySelectorAll("[data-m]").forEach(a => a.onclick = () => {
      const to = a.dataset.m, toAdm = to === "adm", fromAdm = mode === "adm";
      let calm = false; try { calm = matchMedia("(prefers-reduced-motion:reduce)").matches || innerWidth <= 860; } catch (e) { }
      if (V2 && toAdm !== fromAdm && !calm) { clearTimeout(gate.slideT); g.classList.remove("go-adm", "go-alu"); void g.offsetWidth; g.classList.add(toAdm ? "go-adm" : "go-alu"); g.classList.toggle("is-adm", toAdm); g.classList.toggle("is-alu", !toAdm); gate.slideT = setTimeout(() => { gate.quiet = true; gate(to); }, 720); }
      else { gate.quiet = V2; gate(to); }
    });
    g.querySelectorAll("[data-eye]").forEach(b => b.onclick = () => {
      const i = g.querySelector("#" + b.dataset.eye), show = i.type === "password";
      i.type = show ? "text" : "password"; b.innerHTML = show ? EYE_OFF : EYE;
      b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Esconder senha" : "Mostrar senha"); b.title = b.getAttribute("aria-label"); i.focus();
    });
    const f = g.querySelector("form"), say = (t, ok) => { const m = g.querySelector(".jx-msg"); m.textContent = t; m.className = "jx-msg" + (ok ? " ok" : ""); };
    if (!f.querySelector("button[type=submit]")) return;
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("button[type=submit]"); say("");
      const email = ((g.querySelector("#jx-em") || {}).value || "").trim(), password = (g.querySelector("#jx-pw") || {}).value || "", password2 = (g.querySelector("#jx-pw2") || {}).value;
      if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { say("Digite um e-mail válido."); g.querySelector("#jx-em").focus(); return; }
      if ((mode === "up" || mode === "newpw") && password.length < 6) { say("A senha precisa ter pelo menos 6 caracteres."); g.querySelector("#jx-pw").focus(); return; }
      if (password2 !== undefined && password !== password2) { say("As senhas não são iguais. Digite a mesma senha nos dois campos."); g.querySelector("#jx-pw2").focus(); return; }
      if ((mode === "in" || mode === "adm") && !password) { say("Digite a sua senha."); g.querySelector("#jx-pw").focus(); return; }
      b.disabled = true;
      try {
        let r;
        if (mode === "in") { try { localStorage.removeItem("jx-modo"); } catch (x) { } r = await sb.auth.signInWithPassword({ email, password }); }
        else if (mode === "adm") {
          /* Área do gestor: só segue se a conta for de administrador (plano "dono" no banco). Os dados da Gestão também são travados no banco. */
          let done; window.__jxAdmChk = new Promise(res => done = res);
          r = await sb.auth.signInWithPassword({ email, password });
          if (r.error) { done(false); window.__jxAdmChk = null; throw r.error; }
          let dono = false; try { const { data } = await sb.rpc("meu_acesso"); dono = !!data && data.plano === "dono"; } catch (x) { }
          if (dono) { try { sessionStorage.setItem("jx-dest", "gestao"); localStorage.setItem("jx-modo", "gestor"); } catch (x) { } done(true); return; }
          done(false); window.__jxAdmChk = null; await sb.auth.signOut();
          gate("adm", "Esta conta não tem acesso de gestor. Se você é aluno, use “Sou aluno”."); return;
        }
        else if (mode === "up") { try { localStorage.removeItem("jx-modo"); } catch (x) { } r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }); if (!r.error && !r.data.session) { gate("in", "Conta criada! Abra o e-mail que enviamos, clique no link de confirmação e depois entre aqui."); return; } }
        else if (mode === "reset") { r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); if (!r.error) { say("Link enviado. Confira o seu e-mail.", true); b.disabled = false; return; } }
        else if (mode === "newpw") { r = await sb.auth.updateUser({ password }); if (!r.error) { say("Senha alterada.", true); setTimeout(() => location.replace(location.pathname), 900); return; } }
        if (r && r.error) throw r.error;
      } catch (err) {
        const m = String(err && err.message || err);
        say(/invalid login/i.test(m) ? "E-mail ou senha incorretos." : /confirm/i.test(m) ? "Confirme o e-mail pelo link enviado antes de entrar." : /already/i.test(m) ? "Este e-mail já tem conta. Use “Entrar”." : /password/i.test(m) ? "A senha precisa ter pelo menos 6 caracteres." : /not allowed|disabled/i.test(m) ? "Novos cadastros estão fechados neste site." : "Não foi possível agora: " + m);
      }
      b.disabled = false;
    };
    setTimeout(() => { const i = g.querySelector("input"); if (i) i.focus(); }, 30);
  }

  function fab() {
    addCSS(); if ($("#jx-fab")) return;
    const b = el('<button id="jx-fab" type="button" aria-label="Conta e dados" title="Conta e dados" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>'); document.body.appendChild(b); window.JX_MTN = '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="jxMt" x1="8" y1="10" x2="40" y2="42" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#b07cff"/><stop offset=".55" stop-color="#d04fc8"/><stop offset="1" stop-color="#ff5f8f"/></linearGradient><linearGradient id="jxMt2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7b3cff"/><stop offset="1" stop-color="#4b23a8"/></linearGradient></defs><path d="M3 40 L17 22 L23 29 L31 15 L45 40 Z" fill="url(#jxMt)"/><path d="M3 40 L17 22 L24 31 L18 40Z" fill="url(#jxMt2)" opacity=".55"/><path d="M31 15 L35.5 22.5 L32.6 21.4 L30.4 24 L27.6 21.2Z" fill="#fff" opacity=".9"/><path d="M17 22 L20 26 L17.6 25.4 L15.6 27Z" fill="#fff" opacity=".7"/><path d="M31 15 V5" stroke="#ffd166" stroke-width="1.8" stroke-linecap="round"/><path d="M31.2 5.2 L38.5 7.3 L31.2 9.6Z" fill="#ffd166"/><path d="M6 40 H42" stroke="#ffd2ec" stroke-width="1" opacity=".35"/></svg>';
    b.onclick = () => {
      const o = $("#jx-menu"); if (o) { o.classList.add("out"); b.setAttribute("aria-expanded", "false"); setTimeout(() => o.remove(), 150); return; }
      const m = el(`<div id="jx-menu" role="menu"><div class="jxm-h"><span class="jxm-logo">${window.JX_MTN}</span><span class="jxm-t"><b>SUA CONTA</b><small>${EMAIL.replace(/[<>&]/g, "")}</small></span></div>${TRIAL.txt ? `<div class="jxm-tr" style="color:${TRIAL.left <= 2 ? "#ffd27a" : "#cbbfe8"}">${TRIAL.txt}</div>` : ""}
        <button role="menuitem" data-k="imp"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg></i>Importar meus dados…</button>
        <button role="menuitem" data-k="exp"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg></i>Baixar cópia dos meus dados</button>
        <button role="menuitem" data-k="reset" class="warn"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg></i>Apagar meus dados e recomeçar…</button>
        <button role="menuitem" data-k="out" class="out"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/></svg></i>Sair</button></div>`);
      document.body.appendChild(m); b.setAttribute("aria-expanded", "true");
      try { const r = b.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight; let l = Math.max(10, Math.min(r.left, innerWidth - mw - 10)), t = r.top - mh - 10; if (t < 10) t = Math.min(innerHeight - mh - 10, r.bottom + 10); m.style.left = l + "px"; m.style.top = t + "px"; m.style.bottom = "auto"; } catch (e) { }
      m.onclick = e => { const bt = e.target.closest && e.target.closest("[data-k]"), k = bt && bt.dataset.k; if (!k) return; m.remove(); b.setAttribute("aria-expanded", "false"); if (k === "imp") importDlg(); else if (k === "exp") exportAll(); else if (k === "reset") resetDlg(); else if (k === "out") { if (typeof window.exitAsk === "function") window.exitAsk(); else jxOut(); } };
      setTimeout(() => document.addEventListener("click", function h(ev) { if (!m.contains(ev.target) && !b.contains(ev.target)) { m.remove(); b.setAttribute("aria-expanded", "false"); document.removeEventListener("click", h); } }), 0);
    };
  }

  /* ---------- importar / exportar ---------- */
  async function allDocs() {
    const base = "data/users/" + UID + "/", rows = []; const N = 500;
    for (let from = 0; ; from += N) {
      const { data, error } = await T().select("path,data").like("path", base + "%").order("path").range(from, from + N - 1);
      if (error) throw pgErr(error); rows.push(...(data || [])); if (!data || data.length < N) break;
    }
    return rows;
  }
  async function exportAll() {
    try {
      const base = "data/users/" + UID + "/", rows = await allDocs(), docs = {};
      rows.forEach(r => docs[r.path.slice(base.length)] = r.data);
      const out = { app: "a-jornada", v: 1, uidOld: UID, exportedAt: new Date().toISOString(), docs };
      await downloads.save({ filename: "jornada-dados-" + new Date().toISOString().slice(0, 10) + ".json", data: new Blob([JSON.stringify(out)], { type: "application/json" }) });
    } catch (e) { alert("Não foi possível baixar agora: " + (e && e.message || e)); }
  }
  /* Recomeçar do zero: apaga TODOS os dados e PDFs desta conta (só desta) e volta para as boas-vindas */
  function resetDlg() {
    addCSS(); const old = $("#jx-imp"); if (old) old.remove();
    const d = el(`<div id="jx-imp" role="dialog" aria-modal="true" aria-label="Apagar meus dados e recomeçar"><div class="jx-card">
      <h2>Apagar meus dados e recomeçar</h2>
      <p>Isto apaga <b>tudo</b> desta conta (${EMAIL.replace(/[<>&]/g, "")}): concursos, metas, progresso, revisões, resumos e PDFs. As outras contas não mudam.</p>
      <p>Depois, você volta para a tela de entrada: entre de novo com o seu e-mail e a sua senha e escolha o seu concurso do zero. <b>Não dá para desfazer.</b> Se quiser guardar uma cópia antes, use “Baixar cópia dos meus dados”.</p>
      <label for="jx-cf" style="display:block;font-size:13px;margin:10px 0 6px">Para confirmar, digite <b>APAGAR</b>:</label>
      <input id="jx-cf" autocomplete="off" style="box-sizing:border-box;width:100%;padding:11px 13px;border-radius:10px;border:1px solid rgba(160,107,255,.35);background:rgba(10,7,26,.75);color:#f6f2ff;font:inherit">
      <div class="jx-msg" role="status" aria-live="polite"></div>
      <div class="jx-row"><button class="jx-btn ghost" type="button" data-k="x">Cancelar</button><button class="jx-btn" type="button" data-k="go" style="background:linear-gradient(135deg,#d93a5e,#ff5f8f)">Apagar tudo e recomeçar</button></div></div></div>`);
    document.body.appendChild(d);
    const say = t => { d.querySelector(".jx-msg").textContent = t; };
    d.querySelector('[data-k="x"]').onclick = () => d.remove();
    d.querySelector('[data-k="go"]').onclick = async () => {
      if (d.querySelector("#jx-cf").value.trim().toUpperCase() !== "APAGAR") { say("Digite APAGAR para confirmar."); return; }
      d.querySelectorAll("button").forEach(b => b.disabled = true); IMPORTING = true;
      try {
        say("Apagando os dados…");
        const { error } = await T().delete().like("path", "data/users/" + UID + "/%"); if (error) throw pgErr(error);
        say("Apagando os PDFs…");
        for (let i = 0; i < 20; i++) {
          const { data: fs, error: le } = await sb.storage.from(BUCKET).list(UID, { limit: 100 }); if (le) throw stErr(le);
          if (!fs || !fs.length) break;
          const { error: re } = await sb.storage.from(BUCKET).remove(fs.map(f => UID + "/" + f.name)); if (re) throw stErr(re);
        }
        const ts = Date.now(); try { await sb.auth.updateUser({ data: { jx_reset: ts } }); } catch (e) { }
        Object.keys(localStorage).forEach(k => { if (!/^sb-.*-auth-token$/.test(k) && k !== "jx-owner") localStorage.removeItem(k); });
        try { localStorage.setItem("jx-reset-seen", String(ts)); } catch (e) { }
        try { indexedDB.deleteDatabase("jornada-tjsp-pdfs"); } catch (e) { }
        say("Pronto! Dados apagados. Entre de novo para escolher o seu concurso…"); try { window.jxSplash(true, "Dados apagados. Preparando a sua Jornada…"); } catch (e) { }
        try { sessionStorage.setItem("jx-msg", "Dados apagados. Entre de novo para começar do zero e escolher o seu concurso."); } catch (e) { }
        try { await sb.auth.signOut(); } catch (e) { }
        setTimeout(() => location.reload(), 900);
      } catch (e) { IMPORTING = false; d.querySelectorAll("button").forEach(b => b.disabled = false); say("Não foi possível agora: " + (e && e.message || e)); }
    };
    setTimeout(() => d.querySelector("#jx-cf").focus(), 30);
  }
  function loadJSZip() { return window.JSZip ? Promise.resolve(window.JSZip) : new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/jszip.min.js"; s.onload = () => ok(window.JSZip); s.onerror = no; document.head.appendChild(s); }); }
  const MIME = { pdf: "application/pdf", txt: "text/plain", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", json: "application/json" };

  function importDlg() {
    addCSS(); const old = $("#jx-imp"); if (old) old.remove();
    const d = el(`<div id="jx-imp" role="dialog" aria-modal="true" aria-label="Importar meus dados"><div class="jx-card">
      <h2>Importar meus dados</h2>
      <p>Selecione, de uma vez, o arquivo <b>jornada-dados.json</b> e os arquivos <b>jornada-pdfs-1.zip</b>, <b>jornada-pdfs-2.zip</b>… que você recebeu.</p>
      <ol><li>Os dados atuais desta conta serão <b>substituídos</b> pelos do arquivo.</li><li>Os PDFs são enviados para a nuvem do seu site; deixe esta aba aberta até terminar.</li></ol>
      <input type="file" id="jx-f" multiple accept=".json,.zip,application/json,application/zip" style="margin-top:6px;max-width:100%">
      <div class="jx-msg" role="status" aria-live="polite"></div><div class="bar"><i></i></div>
      <div class="jx-row"><button class="jx-btn ghost" type="button" data-k="x">Cancelar</button><button class="jx-btn" type="button" data-k="go">Importar</button></div></div></div>`);
    document.body.appendChild(d);
    const say = (t, ok) => { const m = d.querySelector(".jx-msg"); m.textContent = t; m.className = "jx-msg" + (ok ? " ok" : ""); };
    const bar = p => d.querySelector(".bar i").style.width = Math.round(p * 100) + "%";
    d.querySelector('[data-k="x"]').onclick = () => { if (!IMPORTING) d.remove(); };
    d.querySelector('[data-k="go"]').onclick = async () => {
      const fs = [...(d.querySelector("#jx-f").files || [])]; const js = fs.filter(f => /\.json$/i.test(f.name)), zs = fs.filter(f => /\.zip$/i.test(f.name));
      if (!js.length && !zs.length) { say("Escolha o arquivo .json e os .zip."); return; }
      const btns = d.querySelectorAll("button"); btns.forEach(b => b.disabled = true);
      IMPORTING = true;
      try {
        const base = "data/users/" + UID + "/";
        if (js.length) {
          say("Lendo os dados…"); const pk = JSON.parse(await js[0].text());
          if (!pk || !pk.docs || typeof pk.docs !== "object") throw new Error("o .json não é um backup da Jornada");
          let txt = JSON.stringify(pk.docs); if (pk.uidOld) txt = txt.split(pk.uidOld).join(UID);
          const docs = JSON.parse(txt), keys = Object.keys(docs);
          say("Limpando os dados anteriores desta conta…");
          const { error: de } = await T().delete().like("path", base + "%"); if (de) throw pgErr(de);
          for (let i = 0; i < keys.length; i += 25) {
            const rows = keys.slice(i, i + 25).map(k => { const path = base + k.replace(/^\/+/, ""); return { user_id: UID, path, parent: parentOf(path), data: docs[k], updated_at: new Date().toISOString() }; });
            const { error } = await T().upsert(rows, { onConflict: "user_id,path" }); if (error) throw pgErr(error);
            bar((i + rows.length) / keys.length * (zs.length ? .15 : 1)); say(`Gravando os dados: ${Math.min(i + 25, keys.length)} de ${keys.length}`);
          }
        }
        if (zs.length) {
          const JSZip = await loadJSZip(); const items = [];
          for (const z of zs) { say("Abrindo " + z.name + "…"); const zip = await JSZip.loadAsync(z); zip.forEach((p, e) => { const m = !e.dir && p.match(/(?:^|\/)([0-9a-f]{32})\.([a-z0-9]+)$/i); if (m) items.push({ e, id: m[1].toLowerCase(), ext: m[2].toLowerCase() }); }); }
          let n = 0, bad = 0;
          const work = async it => {
            for (let k = 0; k < 4; k++) {
              try { const ab = await it.e.async("arraybuffer"); await putObj(it.id, new Blob([ab], { type: MIME[it.ext] || "application/octet-stream" }), true); return; }
              catch (e) { if (k === 3) { bad++; console.warn("import", it.id, e); return; } await new Promise(r => setTimeout(r, 1500 * (k + 1))); }
            }
          };
          const q = items.slice(); const runners = Array.from({ length: 3 }, async () => { while (q.length) { await work(q.shift()); n++; bar(.15 + .85 * n / items.length); say(`Enviando os PDFs: ${n} de ${items.length}`); } });
          await Promise.all(runners);
          if (bad) say(`${bad} arquivo(s) não subiram. Rode a importação de novo só com os .zip para completar.`);
        }
        /* o painel guarda uma cópia local; apaga para ele ler da nuvem os dados importados */
        Object.keys(localStorage).forEach(k => { if (!/^sb-.*-auth-token$/.test(k) && k !== "jx-owner") localStorage.removeItem(k); });
        say("Pronto! Recarregando…", true); bar(1); setTimeout(() => location.reload(), 1200);
      } catch (e) {
        IMPORTING = false; btns.forEach(b => b.disabled = false);
        say("Não foi possível importar: " + (e && e.message || e));
      }
    };
  }

  /* ---------- teste grátis de 7 dias ----------
     A data fica no Supabase (tabela perfis: teste_ate e plano), gravada no cadastro. A pessoa só lê a própria linha e não consegue mudar.
     Com "plano" preenchido (ex.: pago, dono), o acesso é livre. Sem plano, depois de "teste_ate" o painel mostra a tela de teste encerrado. */
  let TRIAL = { txt: "", left: 99 };
  /* Acesso: dono (livre), assinante (até plano_ate), teste grátis (até teste_ate) ou vencido. Também carrega a config da venda. */
  window.JX_ACESSO = null; window.JX_VENDA = {};
  async function loadVenda() { try { const { data } = await sb.from("config_app").select("k,v"); const o = {}; (data || []).forEach(r => o[r.k] = r.v); /* preços e links do Básico aprovados em 30/11; Black Friday desligada (25/11) */ window.JX_VENDA = (function(o){var P=[["preco_basico_mensal","49,90","39,90"],["preco_basico_anual","358,80","299,00"]],L=[["checkout_basico_mensal","sjHKsYs","https://pay.kiwify.com.br/QU5Jzue"],["checkout_basico_anual","EMMBzrj","https://pay.kiwify.com.br/Qyeib1m"]];P.forEach(function(x){if(!o[x[0]]||String(o[x[0]]).trim()===x[1])o[x[0]]=x[2]});L.forEach(function(x){if(!o[x[0]]||String(o[x[0]]).indexOf(x[1])>=0)o[x[0]]=x[2]});delete o.bf_preco_anual;delete o.bf_ate;delete o.checkout_bf_anual;return o})(o); } catch (e) { } return window.JX_VENDA; }
  async function loadAcesso(u) {
    let p = null; try { const { data } = await sb.rpc("meu_acesso"); p = data; } catch (e) { }
    if (!p) { try { const { data } = await sb.from("perfis").select("plano,teste_ate").eq("user_id", u.id).maybeSingle(); p = data; } catch (e) { } }
    p = p || {}; const now = Date.now(), plano = String(p.plano || "");
    const tEnd = new Date(p.teste_ate || (new Date(u.created_at || now).getTime() + 7 * 864e5)).getTime();
    const pAte = p.plano_ate ? new Date(p.plano_ate).getTime() : 0;
    let st = "vencido";
    if (plano === "dono") st = "dono";
    else if ((["mensal", "trimestral", "semestral", "anual", "cortesia"].includes(plano) || /^basico_/.test(plano)) && (!pAte || pAte > now)) st = "ativo";
    else if (tEnd > now) st = "teste";
    window.JX_ACESSO = { st, plano, plano_ate: p.plano_ate || null, teste_ate: new Date(tEnd).toISOString(), left: Math.ceil((tEnd - now) / 864e5), ia_hoje: p.ia_hoje || 0, aceite: p.aceite_versao || "", email: EMAIL, origem: p.origem || "", tier: st === "ativo" && /^basico_/.test(plano) ? "basico" : "premium" };
    return window.JX_ACESSO;
  }
  window.jxAcesso = async () => { const { data } = await sb.auth.getUser(); await loadVenda(); return loadAcesso(data.user); };
  window.jxSalvarConfig = async (k, v) => { const { error } = await sb.rpc("salvar_config", { chave: k, valor: v }); if (error) throw error; await loadVenda(); };
  window.jxComp = {
    salvar: async o => { const { data: u } = await sb.auth.getUser(); if (!u || !u.user) throw new Error("sem login"); const { error } = await sb.from("comparativo").upsert({ user_id: u.user.id, concurso: o.concurso, apelido: o.apelido, ranking: !!o.ranking, stats: o.stats, updated_at: new Date().toISOString() }); if (error) throw error; },
    sair: async () => { const { data: u } = await sb.auth.getUser(); if (u && u.user) await sb.from("comparativo").update({ concurso: "_saiu", apelido: null, ranking: false, stats: {}, updated_at: new Date().toISOString() }).eq("user_id", u.user.id); },
    geral: async k => { const { data, error } = await sb.rpc("comparativo_geral", { p_concurso: k }); if (error) throw error; return data || { n: 0 }; }
  };
  window.jxEntrevista = {
    salvar: async o => { const { error } = await sb.rpc("salvar_entrevista", { dados: o }); if (error) throw error; },
    resumo: async () => { const { data, error } = await sb.rpc("entrevista_resumo"); if (error) throw error; return data || {}; }
  };
  /* Painel de Gestão: a função recusa quem não é administrador (plano "dono") */
  window.jxGestao = async () => { const { data, error } = await sb.rpc("painel_gestao"); if (error) throw error; return data || {}; };
  /* Finanças da Gestão: custos e metas (tabela gestao_lanc, só administradores leem e gravam) */
  window.jxFin = {
    listar: async () => { const { data, error } = await sb.from("gestao_lanc").select("*").order("dia", { ascending: true }); if (error) throw error; return data || []; },
    salvar: async o => { const r = o.id ? await sb.from("gestao_lanc").update(o).eq("id", o.id) : await sb.from("gestao_lanc").insert(o); if (r.error) throw r.error; },
    apagar: async id => { const { error } = await sb.from("gestao_lanc").delete().eq("id", id); if (error) throw error; }
  };
  window.jxRelatorio = async () => { const { data, error } = await sb.rpc("relatorio_semanal"); if (error) throw error; return data || {}; };
  window.jxAceitar = async v => { const { error } = await sb.rpc("aceitar_termos", { versao: v }); if (error) throw error; if (window.JX_ACESSO) window.JX_ACESSO.aceite = v; };
  async function trialCheck(u) {
    await loadVenda(); const A = await loadAcesso(u);
    if (A.st === "dono" || A.st === "ativo") { TRIAL = { txt: "", left: 99 }; return termsCheck(); }
    if (A.st === "teste") {
      const left = A.left;
      TRIAL = { left, txt: left <= 1 ? "Teste grátis: termina hoje" : `Teste grátis: faltam ${left} dias` };
      try { const k = "jx-trial-" + new Date().toISOString().slice(0, 10); if (!localStorage.getItem(k)) { localStorage.setItem(k, "1"); setTimeout(() => trialToast(left), 1800); } } catch (e) { }
      return termsCheck();
    }
    trialEnded(A); return false;
  }
  /* Aceite dos Termos de Uso e da Política de Privacidade (uma vez por versão) */
  function termsCheck() {
    const v = (window.JX_VENDA && window.JX_VENDA.termos_versao) || "2026-11";
    if (!window.JX_ACESSO || window.JX_ACESSO.aceite === v) return true;
    return new Promise(res => {
      hideSplash(); addCSS(); const old = $("#jx-gate"); if (old) old.remove();
      const g = el('<div id="jx-gate" role="dialog" aria-modal="true" aria-label="Termos de uso"></div>'); document.body.appendChild(g);
      g.innerHTML = `${ART}<div class="jx-wrap"><div class="jx-top"><div class="jx-tile">${LOGO}</div><span class="jx-name">A JORNADA</span></div>
        <div class="jx-card jx-hero"><h1>Antes de começar</h1><p class="jx-sub">Para usar a A Jornada, leia e aceite os nossos termos. Eles explicam o que a plataforma faz, como cuidamos dos seus dados (LGPD) e as regras da assinatura.</p>
        <p style="margin:0 0 10px"><a href="termos.html#termos" target="_blank" rel="noopener" style="color:#c9b2ff">Termos de Uso ↗</a> &nbsp;·&nbsp; <a href="termos.html#privacidade" target="_blank" rel="noopener" style="color:#c9b2ff">Política de Privacidade ↗</a></p>
        <label style="display:flex;gap:10px;align-items:flex-start;color:#e6dcff;cursor:pointer"><input type="checkbox" data-k="ck" style="width:20px;height:20px;margin-top:2px;accent-color:#8f5cff"><span>Li e aceito os Termos de Uso e a Política de Privacidade, e sei que o conteúdo gerado pela IA pode conter erro e deve ser conferido no material oficial.</span></label>
        <label style="display:flex;gap:10px;align-items:flex-start;color:#e6dcff;cursor:pointer;margin-top:10px"><input type="checkbox" data-k="ck2" style="width:20px;height:20px;margin-top:2px;accent-color:#8f5cff"><span>Tenho 18 anos ou mais, ou tenho menos de 18 e o meu responsável autorizou o uso.</span></label>
        <div class="jx-row"><button class="jx-btn" type="button" data-k="ok" disabled>Aceitar e continuar</button></div>
        <div class="jx-row" style="margin-top:10px"><button class="jx-btn ghost" type="button" data-k="out">Sair</button></div><div class="jx-msg" role="status" aria-live="polite"></div></div></div>`;
      const ck = g.querySelector('[data-k="ck"]'), ck2 = g.querySelector('[data-k="ck2"]'), okb = g.querySelector('[data-k="ok"]'); ck.onchange = ck2.onchange = () => { const ok = ck.checked && ck2.checked; okb.disabled = !ok; okb.style.cursor = ok ? "pointer" : "not-allowed"; };
      okb.onclick = async () => { okb.disabled = true; try { await window.jxAceitar(v); g.remove(); res(true); } catch (e) { okb.disabled = false; g.querySelector(".jx-msg").textContent = "Não deu para registrar o aceite. Confira a internet e tente de novo."; } };
      g.querySelector('[data-k="out"]').onclick = () => jxOut();
    });
  }
  function trialToast(left) {
    addCSS(); const t = el(`<div role="status" style="position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147483400;max-width:calc(100vw - 32px);background:#160f33;color:#f1ecff;border:1px solid rgba(160,107,255,.45);border-radius:12px;padding:12px 16px;font:600 14px "Source Sans 3",Figtree,sans-serif;box-shadow:0 12px 34px rgba(0,0,0,.4)">Você está no teste grátis da Jornada: ${left <= 1 ? "ele termina hoje" : "faltam " + left + " dias"}. Assine em Meu plano › Assinatura.</div>`);
    document.body.appendChild(t); setTimeout(() => t.remove(), 6500);
  }
  window.jxBf = function () { const V = window.JX_VENDA || {}; const p=String(V.bf_preco_anual||"").trim();if(!p)return null;const m=String(V.bf_ate||"").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);const end=m?Date.parse(m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0")+"T23:59:59-04:00"):0;if(!end||Date.now()>end)return null;return{p:p,d:m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")} };
  window.jxCheckout = function (tipo) {
    const V = window.JX_VENDA || {}, bf = tipo === "anual" ? window.jxBf() : null, u = (bf && V.checkout_bf_anual) || V["checkout_" + tipo]; if (!u) return "";
    try { const x = new URL(u); if (EMAIL) { x.searchParams.set("email", EMAIL); } return x.toString(); } catch (e) { return u; }
  };
  function trialEnded(A) {
    hideSplash(); addCSS(); const old = $("#jx-gate"); if (old) old.remove(); const V = window.JX_VENDA || {};
    const venc = ["mensal", "trimestral", "semestral", "anual"].includes(A.plano) || /^basico_/.test(A.plano), qd = new Date(venc && A.plano_ate ? A.plano_ate : A.teste_ate);
    const g = el('<div id="jx-gate" role="dialog" aria-modal="true" aria-label="Assine para continuar"></div>'); document.body.appendChild(g);
    const pl = (t, nome, preco, per, extra) => { const u = window.jxCheckout(t); return `<div style="border:1px solid ${t === "anual" ? "#b48cff" : "rgba(160,107,255,.35)"};border-radius:14px;padding:14px;background:rgba(143,92,255,${t === "anual" ? ".16" : ".06"})"><b style="font-size:15px">${nome}</b>${extra ? ` <span style="font-size:11px;background:#3ddc84;color:#06240f;border-radius:99px;padding:2px 8px;font-weight:700">${extra}</span>` : ""}<div style="font:700 26px Oswald,'Source Sans 3',sans-serif;margin:6px 0">R$ ${preco}<small style="font-size:13px;font-weight:500;color:#c3c4e6">/${per}</small></div>${u ? `<a class="jx-btn" style="text-decoration:none;width:100%" href="${u}" target="_blank" rel="noopener">Assinar ${nome.toLowerCase()}</a>` : `<span style="color:#c3c4e6;font-size:13px">Pagamento em breve.</span>`}</div>`; };
    g.innerHTML = `${ART}<div class="jx-wrap">
      <div class="jx-top"><div class="jx-tile">${LOGO}</div><span class="jx-name">A JORNADA</span></div>
      <div class="jx-card jx-hero"><h1>${venc ? "Sua assinatura venceu" : "Seu teste grátis terminou"}</h1>
        <p class="jx-sub">${venc ? "O acesso terminou em" : "Os 7 dias de teste acabaram em"} ${qd.toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}. Seus concursos, metas, progresso e PDFs continuam guardados: nada foi apagado.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:6px 0 4px">${pl("basico_mensal", "Básico mensal", V.preco_basico_mensal || "39,90", "mês", "")}${pl("basico_anual", "Básico anual", V.preco_basico_anual || "299,00", "ano", "")}</div>
        <p style="margin:10px 0 4px;font-weight:700;color:#e6dcff">Premium: tudo do Básico, mais Scribax em janela, Tire sua dúvida, Incluir no resumo com IA, matriz de prioridade e ranking do Comparativo</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:6px 0 4px">${pl("mensal", "Premium mensal", V.preco_mensal || "79,90", "mês", "")}${pl("semestral", "Premium semestral", V.preco_semestral || "299,40", "semestre", "")}${(() => { const b = window.jxBf(); return pl("anual", "Premium anual", b ? b.p : (V.preco_anual || "549,90"), "ano", b ? "Black Friday até " + b.d : "Melhor preço"); })()}</div>
        <p style="margin:8px 0 0;color:#c3c4e6;font-size:13px">Use no pagamento o mesmo e-mail da sua conta (${EMAIL.replace(/[<>&]/g, "")}). A liberação é automática em poucos minutos. Você tem 7 dias para desistir da compra e receber o valor de volta (art. 49 do CDC).</p>
        <div class="jx-row"><button class="jx-btn ghost" type="button" data-k="chk">Já paguei: verificar</button><button class="jx-btn ghost" type="button" data-k="exp">Baixar cópia dos meus dados</button></div>
        <div class="jx-row" style="margin-top:10px"><button class="jx-btn ghost" type="button" data-k="out">Sair</button></div>
        <p style="margin:12px 0 0;font-size:12.5px"><a href="termos.html#termos" target="_blank" rel="noopener" style="color:#c9b2ff">Termos de Uso</a> · <a href="termos.html#privacidade" target="_blank" rel="noopener" style="color:#c9b2ff">Política de Privacidade</a>${V.suporte_email ? ` · Suporte: ${String(V.suporte_email).replace(/[<>&]/g, "")}` : ""}</p>
        <div class="jx-msg" role="status" aria-live="polite"></div></div>
      <div class="jx-card" id="jx-free"><h2 style="margin:0 0 6px;font-size:18px">Enquanto isso: 5 questões grátis por dia</h2>
        <p class="jx-sub" style="margin:0 0 10px">Escolha a matéria e treine. As questões são criadas por IA e corrigidas na hora. Volta amanhã com mais 5.</p>
        <div class="jx-row" style="margin:0"><select data-k="fm" aria-label="Matéria" style="flex:1 1 200px;min-height:46px;border-radius:10px;background:#1a1338;color:#efe9ff;border:1px solid rgba(160,107,255,.4);padding:0 10px">${["Língua Portuguesa","Direito Constitucional","Direito Administrativo","Raciocínio Lógico","Informática","Direito Penal","Direito Processual Penal","Direito Civil","Contabilidade","Legislação (Lei 8.112/90)"].map(m => `<option>${m}</option>`).join("")}</select><button class="jx-btn" type="button" data-k="fq" style="flex:1 1 160px">Gerar as 5 de hoje</button></div>
        <div data-k="fqs" aria-live="polite"></div></div>
      <div class="jx-band"><b>A JORNADA</b><span>Sua trilha até a aprovação</span></div></div>`;
    g.querySelector('[data-k="exp"]').onclick = () => exportAll();
    g.querySelector('[data-k="chk"]').onclick = async () => { const m = g.querySelector(".jx-msg"); m.textContent = "Verificando…"; const { data } = await sb.auth.getUser(); const B = await loadAcesso(data.user); if (B.st === "ativo" || B.st === "dono") { m.textContent = "Pagamento confirmado! Abrindo…"; setTimeout(() => location.reload(), 900); } else m.textContent = "Ainda não chegou a confirmação. No Pix e no cartão costuma levar poucos minutos; no boleto, até 3 dias úteis."; };
    g.querySelector('[data-k="out"]').onclick = () => jxOut();
    { const box = g.querySelector('[data-k="fqs"]'), bt = g.querySelector('[data-k="fq"]'), E = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
      bt.onclick = async () => {
        bt.disabled = true; box.innerHTML = '<p class="jx-sub" style="margin:12px 0 0">Criando as questões…</p>';
        try {
          const r = await nativeFetch(SB_URL + "/functions/v1/ai", { method: "POST", headers: { Authorization: "Bearer " + TOKEN, apikey: SB_KEY, "content-type": "application/json" }, body: JSON.stringify({ mode: "gratis", materia: g.querySelector('[data-k="fm"]').value }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || "Não deu para gerar agora.");
          const Q = j.questoes || [];
          box.innerHTML = `<p style="margin:12px 0 6px;font-size:12px;color:#c9b2ff">${E(j.materia)} · questões criadas por IA, confira com o seu material</p>` + Q.map((q, i) => `<div style="border-top:1px solid rgba(160,107,255,.25);padding:12px 0" data-q="${i}"><p style="margin:0 0 8px;color:#efe9ff"><b>${i + 1}.</b> ${E(q.enunciado)}</p>${q.alternativas.map((a, k) => { const L = "ABCDE"[k]; return `<button type="button" data-l="${L}" style="display:block;width:100%;text-align:left;margin:4px 0;padding:9px 12px;border-radius:9px;border:1px solid rgba(160,107,255,.35);background:rgba(143,92,255,.06);color:#e6dcff;cursor:pointer;font:inherit">${L}) ${E(a)}</button>`; }).join("")}<p data-k="ex" hidden style="margin:8px 0 0;color:#c3c4e6;font-size:13.5px"></p></div>`).join("") + '<p data-k="fsc" class="jx-sub" style="margin:8px 0 0"></p>';
          let ok = 0, done = 0;
          box.querySelectorAll("[data-q]").forEach(d => { const q = Q[+d.dataset.q]; d.querySelectorAll("[data-l]").forEach(b => b.onclick = () => {
            if (d.dataset.ans) return; d.dataset.ans = b.dataset.l; done++; const certo = b.dataset.l === q.correta; if (certo) ok++;
            d.querySelectorAll("[data-l]").forEach(x => { if (x.dataset.l === q.correta) { x.style.borderColor = "#3ddc97"; x.style.background = "rgba(61,220,151,.14)"; } else if (x === b) { x.style.borderColor = "#ff5f8f"; x.style.background = "rgba(255,95,143,.12)"; } });
            const ex = d.querySelector('[data-k="ex"]'); ex.hidden = false; ex.innerHTML = `<b>${certo ? "Certo!" : "Resposta: " + q.correta}</b> ${E(q.explicacao)}`;
            if (done === Q.length) box.querySelector('[data-k="fsc"]').innerHTML = `Você acertou <b>${ok} de ${Q.length}</b>. Com a assinatura, a A Jornada monta as metas do dia pelo seu edital e guarda o que você errou para revisar.`;
          }); });
        } catch (e) { box.innerHTML = `<p class="jx-sub" style="margin:12px 0 0">${E(e.message)}</p>`; bt.disabled = false; }
      };
    }
  }

  /* ---------- início ---------- */
  /* "Apagar meus dados e recomeçar" vale para TODOS os aparelhos: quem ainda tem a cópia antiga apaga a cópia local e não manda nada antigo de volta */
  async function resetCheck(user, boot) {
    try {
      let u = user; try { const r = await sb.auth.getUser(); if (r && r.data && r.data.user) u = r.data.user; } catch (e) { }
      if (!u) return false;
      const rs = +((u.user_metadata || {}).jx_reset || 0), seen = +(localStorage.getItem("jx-reset-seen") || 0);
      if (!rs || rs <= seen) return false;
      const appKeys = Object.keys(localStorage).filter(k => !/^sb-.*-auth-token$/.test(k) && k !== "jx-owner" && k !== "jx-reset-seen");
      if (boot && !appKeys.length) { localStorage.setItem("jx-reset-seen", String(rs)); return false; }
      IMPORTING = true;
      appKeys.forEach(k => localStorage.removeItem(k));
      try { indexedDB.deleteDatabase("jornada-tjsp-pdfs"); } catch (e) { }
      localStorage.setItem("jx-reset-seen", String(rs));
      try { sessionStorage.setItem("jx-msg", "Os dados desta conta foram apagados. Começando do zero."); } catch (e) { }
      try { window.jxSplash(true, "Dados apagados. Começando do zero…"); } catch (e) { }
      setTimeout(() => location.reload(), 300); return true;
    } catch (e) { return false; }
  }
  async function start() {
    if (!SB_URL || !SB_KEY || !window.supabase || !window.supabase.createClient) { hideSplash(); gate("cfg", !window.supabase ? "A biblioteca do Supabase não carregou. Confira a internet." : ""); return; }
    sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    let started = false;
    const onSession = async (ev, s) => {
      if (ev === "PASSWORD_RECOVERY") { gate("newpw"); return; }
      if (!s) { if (started) location.reload(); else if (!$("#jx-gate")) { let m = ""; try { m = sessionStorage.getItem("jx-msg") || ""; sessionStorage.removeItem("jx-msg"); } catch (e) { }
        /* quem não está conectado vê primeiro a página inicial (planos e preços); "Entrar" e "Criar conta" voltam com ?entrar / ?cadastro */
        const q = location.search; let seen = ""; try { seen = localStorage.getItem("jx-owner") || ""; } catch (e) { }
        if (/[?&]gestor\b/.test(q)) { gate("adm", m); setTimeout(hideSplash, 420); return; }
        if (!m && !/[?&](entrar|cadastro)\b/.test(q) && ev !== "PASSWORD_RECOVERY" && !/type=recovery|access_token|error_description/.test(location.hash)) { location.replace("planos.html"); return; }
        gate(/[?&]cadastro\b/.test(q) && !m ? "up" : "in", m); setTimeout(hideSplash, 420); const mm = $("#jx-gate .jx-msg"); if (m && mm) mm.className = "jx-msg ok"; } return; }
      if (window.__jxAdmChk) { const okAdm = await window.__jxAdmChk; window.__jxAdmChk = null; if (!okAdm) return; }
      TOKEN = s.access_token; swPost();
      if (started) return; started = true;
      UID = s.user.id; EMAIL = s.user.email || "";
      try {
        const own = localStorage.getItem("jx-owner"), appKeys = Object.keys(localStorage).filter(k => !/^sb-.*-auth-token$/.test(k) && k !== "jx-owner");
        if (own !== UID && (own || appKeys.length)) {
          appKeys.forEach(k => localStorage.removeItem(k));
          try { indexedDB.deleteDatabase("jornada-tjsp-pdfs"); } catch (e) { }
          localStorage.setItem("jx-owner", UID); location.reload(); return;
        }
        localStorage.setItem("jx-owner", UID);
      } catch (e) { }
      if (await resetCheck(s.user, true)) return;
      setInterval(() => { resetCheck(null, false); }, 45000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resetCheck(null, false); });
      const g = $("#jx-gate"); if (g) {
        /* a abertura aparece já inteira por baixo da tela de entrada e só então a entrada sai (antes ela surgia aos poucos e a tela ficava vazia por um instante) */
        try { const sp = document.getElementById("jx-splash"); if (sp) { const sm = sp.querySelector("small"); if (sm) sm.textContent = "Entrando na sua Jornada…"; sp.style.transition = "none"; sp.style.display = ""; sp.classList.remove("out"); void sp.offsetWidth; sp.style.transition = ""; splashDone = false; } else window.jxSplash(true, "Entrando na sua Jornada…"); } catch (e) { }
        g.style.pointerEvents = "none"; requestAnimationFrame(() => requestAnimationFrame(() => g.remove())); }
      const ok = await trialCheck(s.user);
      if (!ok) return;
      await swStart(); fab(); readyRes();
      /* entrou pela Área do gestor (ou abriu ?gestor já conectado): vai direto para a aba Gestão */
      try { if (/[?&]gestor\b/.test(location.search)) sessionStorage.setItem("jx-dest", "gestao"); } catch (e) { }
      try { if (sessionStorage.getItem("jx-dest") === "gestao") { sessionStorage.removeItem("jx-dest"); if (window.JX_ACESSO && window.JX_ACESSO.st === "dono" && window.jxGoGestao) window.jxGoGestao(); } } catch (e) { }
    };
    sb.auth.onAuthStateChange((ev, s) => { setTimeout(() => onSession(ev, s), 0); });
    const { data } = await sb.auth.getSession();
    if (!/type=recovery/.test(location.hash)) onSession("INITIAL", data && data.session);
  }
  /* Tela de abertura: cobre o painel até ele terminar de carregar os dados DESTA conta (nada de outro concurso aparece antes) */
  let splashDone = false;
  function hideSplash() { if (splashDone) return; splashDone = true; const sp = document.getElementById("jx-splash"); if (!sp) return; sp.classList.add("out"); setTimeout(() => { if (sp.classList.contains("out")) sp.style.display = "none"; }, 320); }
  /* a abertura (logo + linha carregando) volta sempre que algo for demorar: trocar de concurso, apagar dados, sair */
  window.jxSplash = function (show, msg) { const sp = document.getElementById("jx-splash"); if (!sp) return; const m = sp.querySelector("small"); if (m && msg) m.textContent = msg; if (show) { /* aparece aos poucos (antes surgia de uma vez e a tela piscava) */ const was = sp.style.display === "none" || sp.classList.contains("out"); sp.style.display = ""; if (was) { sp.classList.add("out"); void sp.offsetWidth; } sp.classList.remove("out"); splashDone = false; } else hideSplash(); };
  function jxOut() { try { localStorage.removeItem("jx-modo"); } catch (e) { } window.jxSplash(true, "Saindo da sua conta…");
    const go = () => { try { Object.keys(localStorage).filter(k => /^sb-.*-auth-token$/.test(k)).forEach(k => localStorage.removeItem(k)); sessionStorage.setItem("jx-msg", "Você saiu da sua conta. Entre com o e-mail que quiser."); } catch (e) { } location.replace(location.pathname + "?entrar"); };
    let done = false; const t0 = Date.now(), fin = () => { if (!done) { done = true; setTimeout(go, Math.max(0, 480 - (Date.now() - t0))); } }; setTimeout(fin, 2500);
    try { document.documentElement.classList.add("jx-saindo"); } catch (e) { }
    Promise.resolve(sb.auth.signOut({ scope: "local" })).catch(() => { }).then(fin); }
  window.jxOut = function () { jxOut(); };
  /* a tela só aparece quando o painel termina de desenhar (evento jornada-shown); jornada-ready fica de reserva */
  window.addEventListener("jornada-shown", () => { if (UID) hideSplash(); });
  window.addEventListener("jornada-ready", () => { if (UID) setTimeout(hideSplash, 2500); });
  READY.then(() => setTimeout(hideSplash, 15000));
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
