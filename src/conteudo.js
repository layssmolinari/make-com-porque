// Indicações (produtos e cupons) e Vídeos: a Lays cadastra no painel; o site lê daqui.
// Fica guardado como um documento JSON por parte (pequeno: centenas de itens, não milhares).
import SEMENTE from './conteudo_semente.json';
import { depoimentosDoSite } from './depoimentos.js';
import { turmasDoSite, lerAjustes } from './turma.js';

export const TABELA_CONTEUDO = `CREATE TABLE IF NOT EXISTS conteudo (
  chave TEXT PRIMARY KEY, json TEXT NOT NULL, atualizado TEXT NOT NULL DEFAULT (datetime('now')))`;
export const FILTROS = SEMENTE.filtros;

const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, h) });
const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const lista = (v, n, m) => (Array.isArray(v) ? v : []).map((x) => tx(x, m)).filter(Boolean).slice(0, n);
const idOk = (v) => (typeof v === 'string' && /^[a-z0-9]{4,16}$/.test(v) ? v : Math.random().toString(36).slice(2, 10));
const urlOk = (u) => { const s = tx(u, 600); try { const x = new URL(s); return x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; } };
const fotoOk = (u) => (typeof u === 'string' && /^\/img\/[a-z0-9]{8,32}\.jpg$/.test(u) ? u : '');
const opcoes = (grupo, k) => ((FILTROS[grupo].find((f) => f.k === k) || {}).opc || []).map((o) => o[0]);
function tags(grupo, t, unicos) {
  const out = {};
  for (const f of FILTROS[grupo]) {
    const ok = opcoes(grupo, f.k), v = t ? t[f.k] : undefined;
    if (unicos.includes(f.k)) out[f.k] = ok.includes(v) ? v : '';
    else out[f.k] = (Array.isArray(v) ? v : []).filter((x) => ok.includes(x) || (f.k === 'pele' && x === 'todas') || (f.k === 'subtom' && x === 'todos'));
  }
  return out;
}

export function lojaDe(link) {
  let h = '';
  try { h = new URL(link).hostname.replace(/^www\./, ''); } catch (e) { return { loja: '', cta: 'Ver o produto' }; }
  const L = [[/mercadolivre|mercadolibre|meli\.la/, 'Mercado Livre', 'Ver no Mercado Livre'], [/amazon|amzn/, 'Amazon', 'Ver na Amazon'], [/shein/, 'Shein', 'Ver na Shein'], [/shopee/, 'Shopee', 'Ver na Shopee'], [/sephora/, 'Sephora', 'Ver na Sephora'], [/belezanaweb/, 'Beleza na Web', 'Ver na Beleza na Web'], [/epocacosmeticos/, 'Época Cosméticos', 'Ver na Época']];
  for (const [r, loja, cta] of L) if (r.test(h)) return { loja, cta };
  return { loja: 'Site da marca', cta: 'Ver no site da marca' };
}

// limpa o que vem do painel (nada de campo estranho, link sem https ou texto gigante)
function limpaIndicacoes(d) {
  const cats = (Array.isArray(d.cats) ? d.cats : []).slice(0, 20).map((c) => ({
    nome: tx(c.nome, 40), etapas: c.etapas !== false,
    grupos: (Array.isArray(c.grupos) ? c.grupos : []).slice(0, 30).map((g) => ({
      nome: tx(g.nome, 40), porque: tx(g.porque, 160),
      produtos: (Array.isArray(g.produtos) ? g.produtos : []).slice(0, 80).map((p) => ({
        id: idOk(p.id), marca: tx(p.marca, 40), nome: tx(p.nome, 120), link: urlOk(p.link), cupom: tx(p.cupom, 30), desconto: tx(p.desconto, 40),
        preco: tx(p.preco, 20), precoData: tx(p.precoData, 20), fotos: (Array.isArray(p.fotos) ? p.fotos : []).map(fotoOk).filter(Boolean).slice(0, 3),
        porque: lista(p.porque, 3, 160), como: lista(p.como, 6, 160),
        ficha: (Array.isArray(p.ficha) ? p.ficha : []).map((r) => [tx(r && r[0], 30), tx(r && r[1], 120)]).filter((r) => r[0] && r[1]).slice(0, 8),
        t: Object.assign(tags('indicacoes', p.t, ['preco']), { frag: p.t && (p.t.frag === 'tem' || p.t.frag === 'sem') ? p.t.frag : '' }), publicado: p.publicado !== false,
      })).filter((p) => p.marca && p.nome),
    })).filter((g) => g.nome),
  })).filter((c) => c.nome);
  const cupons = (Array.isArray(d.cupons) ? d.cupons : []).slice(0, 60).map((c) => ({ id: idOk(c.id), marca: tx(c.marca, 40), cat: tx(c.cat, 40), desc: tx(c.desc, 60), cod: tx(c.cod, 30), link: urlOk(c.link), validade: /^\d{4}-\d{2}-\d{2}$/.test(c.validade || '') ? c.validade : '' })).filter((c) => c.marca && c.cod);
  return { cats, cupons };
}
function limpaVideos(d) {
  const temas = (Array.isArray(d.temas) ? d.temas : []).slice(0, 30).map((t) => ({
    nome: tx(t.nome, 40), etapa: tx(t.etapa, 40), porque: tx(t.porque, 160),
    videos: (Array.isArray(t.videos) ? t.videos : []).slice(0, 60).map((v) => {
      const link = urlOk(v.link);
      return { id: idOk(v.id), titulo: tx(v.titulo, 90), porque: tx(v.porque, 140), link, plat: /youtu/.test(link) ? 'YouTube' : 'Instagram', capa: fotoOk(v.capa), t: tags('videos', v.t, ['nivel']), publicado: v.publicado !== false };
    }).filter((v) => v.titulo && v.link),
  })).filter((t) => t.nome);
  return { temas };
}

export async function lerConteudo(env, chave) {
  const r = await env.DB.prepare('SELECT json, atualizado FROM conteudo WHERE chave = ?').bind(chave).first();
  return r ? { doc: JSON.parse(r.json), atualizado: r.atualizado } : { doc: JSON.parse(JSON.stringify(SEMENTE.semente[chave])), atualizado: null };
}

// o que o site mostra: só o publicado, com o link pronto e sem etapa vazia
export async function conteudoPublico(env) {
  const [ind, vid] = await Promise.all([lerConteudo(env, 'indicacoes'), lerConteudo(env, 'videos')]);
  const hoje = new Date().toISOString().slice(0, 10);
  const cats = ind.doc.cats.map((c) => Object.assign({}, c, {
    grupos: c.grupos.map((g) => Object.assign({}, g, {
      produtos: g.produtos.filter((p) => p.publicado && p.link).map((p) => Object.assign({}, p, lojaDe(p.link), { url: '/produto?id=' + p.id, ex: false })),
    })).filter((g) => g.produtos.length),
  })).filter((c) => c.grupos.length);
  const cupons = ind.doc.cupons.filter((c) => !c.validade || c.validade >= hoje);
  const temas = vid.doc.temas.map((t) => Object.assign({}, t, { videos: t.videos.filter((v) => v.publicado) })).filter((t) => t.videos.length);
  let depoimentos = [];
  try { depoimentos = await depoimentosDoSite(env); } catch (e) { depoimentos = []; }
  return { indicacoes: { cats, cupons, filtros: FILTROS.indicacoes }, videos: { temas, filtros: FILTROS.videos }, depoimentos };
}

export async function apiConteudoPublico(env) {
  const c = await conteudoPublico(env);
  try { c.turmas = await turmasDoSite(env); } catch (e) { c.turmas = []; }
  try { c.prazoReserva = (await lerAjustes(env)).prazo; } catch (e) { c.prazoReserva = 12; }
  return json(c);
}

export async function apiConteudoPainel(request, env, url) {
  const p = url.pathname;
  if (p === '/painel/api/conteudo' && request.method === 'GET') {
    const [ind, vid] = await Promise.all([lerConteudo(env, 'indicacoes'), lerConteudo(env, 'videos')]);
    return json({ ok: true, indicacoes: ind.doc, videos: vid.doc, filtros: FILTROS, atualizado: { indicacoes: ind.atualizado, videos: vid.atualizado } });
  }
  if (p === '/painel/api/conteudo' && request.method === 'POST') {
    if (Number(request.headers.get('content-length') || 0) > 900000) return json({ ok: false, erro: 'grande' }, 413);
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const chave = d.chave === 'videos' ? 'videos' : d.chave === 'indicacoes' ? 'indicacoes' : null;
    if (!chave || !d.doc) return json({ ok: false, erro: 'dados' }, 422);
    const doc = chave === 'videos' ? limpaVideos(d.doc) : limpaIndicacoes(d.doc);
    await env.DB.prepare(`INSERT INTO conteudo (chave, json, atualizado) VALUES (?, ?, datetime('now'))
      ON CONFLICT(chave) DO UPDATE SET json = excluded.json, atualizado = excluded.atualizado`).bind(chave, JSON.stringify(doc)).run();
    return json({ ok: true, doc });
  }
  if (p === '/painel/api/foto' && request.method === 'POST') {
    if (!env.FOTOS) return json({ ok: false, erro: 'sem_r2' }, 503);
    const buf = await request.arrayBuffer();
    const u = new Uint8Array(buf, 0, Math.min(3, buf.byteLength));
    if (buf.byteLength < 2000 || buf.byteLength > 2.5e6 || u[0] !== 0xff || u[1] !== 0xd8) return json({ ok: false, erro: 'foto' }, 422);
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await env.FOTOS.put('site/' + id + '.jpg', buf, { httpMetadata: { contentType: 'image/jpeg' } });
    return json({ ok: true, url: '/img/' + id + '.jpg' });
  }
  return null;
}

// fotos públicas do site (produtos e capas), guardadas no R2 na pasta site/
export async function imagemPublica(env, url) {
  const m = /^\/img\/([a-z0-9]{8,32})\.jpg$/.exec(url.pathname);
  if (!m || !env.FOTOS) return new Response('não achei', { status: 404 });
  const o = await env.FOTOS.get('site/' + m[1] + '.jpg');
  if (!o) return new Response('não achei', { status: 404 });
  return new Response(o.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' } });
}
