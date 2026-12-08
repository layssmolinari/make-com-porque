// Contagem de cliques do site (decisão de estrutura 3, de 03/12; posta no ar em 08/12, a pedido dela):
// só números somados por dia (cliques nos links dos produtos, cupons copiados e vídeos abertos),
// sem nome, sem cookie, sem IP. O painel mostra no Hoje.
import { hojeBR } from './turma.js';
import { lerConteudo } from './conteudo.js';

export const TABELAS_METRICAS = [
  `CREATE TABLE IF NOT EXISTS metricas (
     dia TEXT NOT NULL, tipo TEXT NOT NULL, item TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (dia, tipo, item))`,
];
const TIPOS = ['link', 'cupom', 'video'];
const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const nada = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

// o que existe no site agora: produtos, vídeos e cupons (só conta o que existe, pra não encher de lixo)
async function catalogo(env) {
  const [ind, vid] = await Promise.all([lerConteudo(env, 'indicacoes'), lerConteudo(env, 'videos')]);
  const link = {}, video = {}, cupom = {};
  ((ind.doc && ind.doc.cats) || []).forEach((c) => (c.grupos || []).forEach((g) => (g.produtos || []).forEach((p) => {
    link[p.id] = [p.nome, p.marca].filter(Boolean).join(' · ');
    if (p.cupom) cupom[String(p.cupom).trim().toUpperCase()] = cupom[String(p.cupom).trim().toUpperCase()] || p.marca || '';
  })));
  ((ind.doc && ind.doc.cupons) || []).forEach((c) => { if (c.cod) cupom[String(c.cod).trim().toUpperCase()] = c.marca || ''; });
  ((vid.doc && vid.doc.temas) || []).forEach((t) => (t.videos || []).forEach((v) => { video[v.id] = v.titulo || ''; }));
  return { link, video, cupom };
}

// site: conta um clique (chega por sendBeacon)
export async function apiEvento(request, env) {
  if (Number(request.headers.get('content-length') || 0) > 500) return nada();
  const o = request.headers.get('origin');
  if (o) { try { if (new URL(o).host !== new URL(request.url).host) return nada(); } catch (e) { return nada(); } }
  let d;
  try { d = JSON.parse(await request.text()); } catch (e) { return nada(); }
  const t = TIPOS.includes(d && d.t) ? d.t : null;
  let id = typeof (d && d.id) === 'string' ? d.id.trim().slice(0, 60) : '';
  if (!t || !id) return nada();
  if (t === 'cupom') id = id.toUpperCase();
  const cat = await catalogo(env);
  if (!(id in cat[t])) return nada();
  await env.DB.prepare('INSERT INTO metricas (dia, tipo, item, n) VALUES (?, ?, ?, 1) ON CONFLICT(dia, tipo, item) DO UPDATE SET n = n + 1').bind(hojeBR(), t, id).run();
  return nada();
}

// painel: totais do período e do período anterior, e o que mais rendeu
export async function apiMetricas(url, env) {
  const dt = (k) => { const v = url.searchParams.get(k) || ''; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
  const de = dt('de'), ate = dt('ate'), ade = dt('ade'), aate = dt('aate');
  if (!de || !ate) return json({ ok: false, erro: 'datas' }, 422);
  const [a, b, c] = await env.DB.batch([
    env.DB.prepare('SELECT tipo, SUM(n) AS n FROM metricas WHERE dia BETWEEN ? AND ? GROUP BY tipo').bind(de, ate),
    env.DB.prepare('SELECT tipo, SUM(n) AS n FROM metricas WHERE dia BETWEEN ? AND ? GROUP BY tipo').bind(ade || '0000-00-00', aate || '0000-00-00'),
    env.DB.prepare('SELECT tipo, item, SUM(n) AS n FROM metricas WHERE dia BETWEEN ? AND ? GROUP BY tipo, item ORDER BY n DESC, item').bind(de, ate),
  ]);
  const soma = (r) => { const o = { link: 0, cupom: 0, video: 0 }; r.results.forEach((x) => { o[x.tipo] = x.n; }); return o; };
  const cat = await catalogo(env), tops = {};
  c.results.forEach((x) => { if (!tops[x.tipo]) tops[x.tipo] = { item: x.item, n: x.n, nome: (cat[x.tipo] && cat[x.tipo][x.item]) || '' }; });
  const desde = await env.DB.prepare('SELECT MIN(dia) AS d FROM metricas').first();
  return json({ ok: true, per: soma(a), ant: soma(b), tops, desde: desde && desde.d });
}
