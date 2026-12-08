// Dados de uma pessoa (LGPD, art. 18): junta tudo o que o site guarda dela, pra Lays mandar uma cópia ou apagar.
// Ponto de partida: um mapa, um pedido de vaga ou alguém da lista de espera. A pessoa é achada pelo e-mail,
// pelo WhatsApp (os 10 últimos números) e pela conta do site.

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const ult = (wa) => String(wa || '').replace(/\D/g, '').slice(-10);
const lista = (n) => Array(n).fill('?').join(', ');
// primeiro nome sem acento: o WhatsApp só junta registros quando o primeiro nome também bate
// (mãe e filha no mesmo número, por exemplo, não se misturam); e-mail e conta juntam sempre
const chaveNome = (n) => String(n || '').trim().split(/\s+/)[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function mapasDe(env, emails, was, contas) {
  const ors = [], args = [];
  if (emails.size) { ors.push(`lower(email) IN (${lista(emails.size)})`); args.push(...emails); }
  if (was.size) { ors.push(`substr(wa, -10) IN (${lista(was.size)})`); args.push(...was); }
  if (contas.size) { ors.push(`conta_id IN (${lista(contas.size)})`); args.push(...contas); }
  if (!ors.length) return [];
  return (await env.DB.prepare(`SELECT * FROM mapas WHERE ${ors.join(' OR ')} LIMIT 50`).bind(...args).all()).results;
}
async function contasDe(env, emails, was, contas) {
  const ors = [], args = [];
  if (emails.size) { ors.push(`lower(email) IN (${lista(emails.size)})`); args.push(...emails); }
  if (was.size) { ors.push(`substr(COALESCE(wa, ''), -10) IN (${lista(was.size)})`); args.push(...was); }
  if (contas.size) { ors.push(`id IN (${lista(contas.size)})`); args.push(...contas); }
  if (!ors.length) return [];
  return (await env.DB.prepare(`SELECT * FROM contas WHERE ${ors.join(' OR ')} LIMIT 20`).bind(...args).all()).results;
}

export async function juntaPessoa(env, chave) {
  const emails = new Set(), was = new Set(), contas = new Set(), fones = new Set();
  let nome = '';
  // was: os 10 últimos números (pra achar); fones: o número inteiro (pra mostrar na cópia)
  const poeWa = (wa) => { const u = ult(wa); if (u.length === 10) { was.add(u); fones.add(String(wa).replace(/\D/g, '')); } };
  if (chave.mapa) {
    const m = await env.DB.prepare('SELECT nome, email, wa, conta_id FROM mapas WHERE id = ?').bind(chave.mapa).first();
    if (!m) return null;
    nome = m.nome; if (m.email) emails.add(m.email.toLowerCase()); poeWa(m.wa); if (m.conta_id) contas.add(m.conta_id);
  } else if (chave.pedido || chave.espera) {
    const r = await env.DB.prepare(`SELECT nome, wa FROM ${chave.pedido ? 'pedidos' : 'espera'} WHERE id = ?`).bind(chave.pedido || chave.espera).first();
    if (!r) return null;
    nome = r.nome; poeWa(r.wa);
  } else return null;
  const P0 = chaveNome(nome), mesmo = (n) => !!P0 && chaveNome(n) === P0;
  let ms = [], cs = [];
  for (let volta = 0; volta < 2; volta++) {
    ms = (await mapasDe(env, emails, was, contas)).filter((m) => (m.email && emails.has(m.email.toLowerCase())) || (m.conta_id && contas.has(m.conta_id)) || (was.has(ult(m.wa)) && mesmo(m.nome)));
    ms.forEach((m) => { if (m.email) emails.add(m.email.toLowerCase()); poeWa(m.wa); if (m.conta_id) contas.add(m.conta_id); });
    cs = (await contasDe(env, emails, was, contas)).filter((c) => emails.has(c.email.toLowerCase()) || contas.has(c.id) || (was.has(ult(c.wa)) && mesmo(c.nome)));
    cs.forEach((c) => { emails.add(c.email.toLowerCase()); poeWa(c.wa); contas.add(c.id); });
  }
  const W = [...was], C = [...contas];
  const sel = async (sql, args) => (args.length ? (await env.DB.prepare(sql).bind(...args).all()).results : []);
  let [pedidos, espera, favoritos, notas, depoimentos] = await Promise.all([
    sel(`SELECT * FROM pedidos WHERE substr(wa, -10) IN (${lista(W.length)}) ORDER BY id`, W),
    sel(`SELECT * FROM espera WHERE substr(wa, -10) IN (${lista(W.length)}) ORDER BY id`, W),
    sel(`SELECT * FROM favoritos WHERE conta_id IN (${lista(C.length)})`, C),
    sel(`SELECT * FROM notas_aula WHERE conta_id IN (${lista(C.length)})`, C),
    sel(`SELECT * FROM depoimentos WHERE conta_id IN (${lista(C.length)})`, C),
  ]);
  pedidos = pedidos.filter((x) => mesmo(x.nome)); espera = espera.filter((x) => mesmo(x.nome));
  pedidos.concat(espera).forEach((x) => poeWa(x.wa));
  const vistos = new Set(), fs = [...fones].filter((f) => { const k = ult(f); if (vistos.has(k)) return false; vistos.add(k); return true; });
  return { nome, emails: [...emails], was: W, fones: fs, contas: cs, mapas: ms, pedidos, espera, favoritos, notas, depoimentos };
}

const lerJson = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };

export async function apiPessoa(request, env, p, url) {
  if (p === '/painel/api/pessoa' && request.method === 'GET') {
    const chave = { mapa: url.searchParams.get('mapa'), pedido: Number(url.searchParams.get('pedido')) || null, espera: Number(url.searchParams.get('espera')) || null };
    const d = await juntaPessoa(env, chave);
    if (!d) return json({ ok: false, erro: 'pessoa' }, 404);
    d.mapas = d.mapas.map((m) => {
      const o = Object.assign({}, m); delete o.chave; delete o.ip;
      for (const k of ['autorizacoes', 'respostas', 'fotos', 'analise']) o[k] = lerJson(m[k]);
      return o;
    });
    return json({ ok: true, pessoa: d });
  }
  if (p === '/painel/api/pessoa/apagar' && request.method === 'POST') {
    let b; try { b = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const d = await juntaPessoa(env, { mapa: typeof b.mapa === 'string' ? b.mapa : null, pedido: Number(b.pedido) || null, espera: Number(b.espera) || null });
    if (!d) return json({ ok: false, erro: 'pessoa' }, 404);
    // fotos e PDF dos mapas, e a foto do depoimento, no R2
    if (env.FOTOS) {
      for (const m of d.mapas) {
        let cursor;
        do {
          const l = await env.FOTOS.list({ prefix: 'mapas/' + m.id + '/', cursor });
          if (l.objects.length) await env.FOTOS.delete(l.objects.map((o) => o.key));
          cursor = l.truncated ? l.cursor : undefined;
        } while (cursor);
      }
      const fotosDepo = d.depoimentos.map((x) => /^\/img\/([a-z0-9]{8,32})\.jpg$/.exec(x.foto || '')).filter(Boolean).map((m) => 'site/' + m[1] + '.jpg');
      if (fotosDepo.length) await env.FOTOS.delete(fotosDepo);
    }
    const ids = (xs) => xs.map((x) => x.id);
    const st = [], M = ids(d.mapas), C = ids(d.contas), P = ids(d.pedidos), E = ids(d.espera), EM = d.emails;
    if (M.length) st.push(env.DB.prepare(`DELETE FROM mapas WHERE id IN (${lista(M.length)})`).bind(...M));
    if (C.length) {
      for (const t of ['favoritos', 'sessoes', 'notas_aula', 'depoimentos']) st.push(env.DB.prepare(`DELETE FROM ${t} WHERE conta_id IN (${lista(C.length)})`).bind(...C));
      st.push(env.DB.prepare(`DELETE FROM contas WHERE id IN (${lista(C.length)})`).bind(...C));
    }
    if (EM.length) st.push(env.DB.prepare(`DELETE FROM codigos WHERE lower(email) IN (${lista(EM.length)})`).bind(...EM));
    if (P.length) {
      // vaga confirmada fica, sem o nome e o WhatsApp: é o registro do pagamento da turma (e a vaga continua ocupada)
      st.push(env.DB.prepare(`UPDATE pedidos SET nome = 'Dados apagados', wa = '', ja_mapa = NULL WHERE status = 'confirmado' AND id IN (${lista(P.length)})`).bind(...P));
      st.push(env.DB.prepare(`DELETE FROM pedidos WHERE status != 'confirmado' AND id IN (${lista(P.length)})`).bind(...P));
    }
    if (E.length) st.push(env.DB.prepare(`DELETE FROM espera WHERE id IN (${lista(E.length)})`).bind(...E));
    if (st.length) await env.DB.batch(st);
    return json({ ok: true, apagados: { mapas: M.length, contas: C.length, pedidos: P.length, espera: E.length, depoimentos: d.depoimentos.length } });
  }
  return null;
}
