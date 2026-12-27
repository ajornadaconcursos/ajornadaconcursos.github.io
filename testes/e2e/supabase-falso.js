/* Supabase de mentira para os testes (substitui a biblioteca do CDN só dentro do teste).
   Tudo o que o app grava vai para a memória do próprio teste (window.__sb, ligado ao Node),
   então recarregar a página ou abrir outra aba mantém os dados, como no Supabase de verdade.
   Nunca toca no Supabase real nem em dados de alunos. */
(function () {
  const call = (op, a) => window.__sb(op, JSON.parse(JSON.stringify(a === undefined ? null : a)));
  const KEY = "sb-zbrgvbikmujbhhbcwscr-auth-token";
  const subs = [];
  const sess = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const emit = (ev, s) => subs.forEach(f => { try { f(ev, s); } catch (e) { } });
  function Q(table) {
    const q = { table, op: "select", cols: "*", f: [], ord: null, rng: null, single: false, rows: null, patch: null, opts: null };
    const b = {
      select(c) { if (q.op === "select") q.cols = c || "*"; else q.ret = c || "*"; return b; },
      eq(k, v) { q.f.push(["eq", k, v]); return b; }, in(k, v) { q.f.push(["in", k, [...v]]); return b; }, like(k, v) { q.f.push(["like", k, v]); return b; },
      order(k, o) { q.ord = [k, !(o && o.ascending === false)]; return b; }, range(a, z) { q.rng = [a, z]; return b; },
      limit(n) { q.rng = [0, n - 1]; return b; },
      maybeSingle() { q.single = true; return b; }, single() { q.single = true; return b; },
      upsert(rows, o) { q.op = "upsert"; q.rows = Array.isArray(rows) ? rows : [rows]; q.opts = o || null; return b; },
      insert(rows) { q.op = "insert"; q.rows = Array.isArray(rows) ? rows : [rows]; return b; },
      update(p) { q.op = "update"; q.patch = p; return b; }, delete() { q.op = "delete"; return b; },
      then(ok, no) { q.uid = (sess() || { user: {} }).user.id; return call("q", q).then(ok, no); }, catch(no) { return b.then(null, no); }
    };
    return b;
  }
  function createClient() {
    const auth = {
      async getSession() { return { data: { session: sess() }, error: null }; },
      async getUser() { const s = sess(); if (!s) return { data: { user: null }, error: null }; const u = await call("user", { id: s.user.id }); return { data: { user: u }, error: null }; },
      onAuthStateChange(f) { subs.push(f); return { data: { subscription: { unsubscribe() { } } } }; },
      async signUp(o) { const r = await call("signUp", o); if (r.error) return r; localStorage.setItem(KEY, JSON.stringify(r.data.session)); emit("SIGNED_IN", r.data.session); return r; },
      async signInWithPassword(o) { const r = await call("signIn", o); if (r.error) return r; localStorage.setItem(KEY, JSON.stringify(r.data.session)); emit("SIGNED_IN", r.data.session); return r; },
      async signOut() { localStorage.removeItem(KEY); emit("SIGNED_OUT", null); return { error: null }; },
      async resetPasswordForEmail() { return { data: {}, error: null }; },
      async updateUser(o) { const s = sess(); return call("updateUser", { id: s && s.user.id, o }); }
    };
    const uid = () => { const s = sess(); return s && s.user.id; };
    const storage = { from() { return {
      async upload(path, blob) { const buf = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
        return call("up", { path, b64: btoa(s), type: blob.type || "application/octet-stream" }); },
      async remove(paths) { return call("rm", { paths }); },
      async list(dir) { return call("ls", { dir }); }
    }; } };
    return { auth, storage, from: t => Q(t), rpc: (n, a) => call("rpc", { n, a, uid: uid() }) };
  }
  window.supabase = { createClient };
})();
