// Make com Porquê · Worker da Cloudflare
// No domínio (laysmolinari.com.br), mostra a página "em breve" até o lançamento.
// No endereço de prévia (*.workers.dev), mostra o site para revisão.
// /api/pedido e /api/espera gravam no banco (D1) os pedidos de vaga e a lista de espera.
// /painel mostra esses dados para a Lays e a Isabella, protegido pelo Cloudflare Access.

import { confereAcesso } from './acesso.js';
import PAINEL from './painel.html';

const TABELAS = [
  `CREATE TABLE IF NOT EXISTS pedidos (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     turma TEXT, nome TEXT NOT NULL, wa TEXT NOT NULL, ja_mapa INTEGER,
     status TEXT NOT NULL DEFAULT 'novo', origem TEXT)`,
  `CREATE TABLE IF NOT EXISTS espera (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     turma TEXT, nome TEXT NOT NULL, wa TEXT NOT NULL, dia TEXT,
     status TEXT NOT NULL DEFAULT 'esperando', origem TEXT)`,
  `CREATE TABLE IF NOT EXISTS turmas (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     cod TEXT NOT NULL UNIQUE, data TEXT NOT NULL, hora TEXT, local TEXT,
     vagas INTEGER, preco TEXT, status TEXT NOT NULL DEFAULT 'aberta')`,
];
let tabelasProntas = false;
async function preparaBanco(db) {
  if (tabelasProntas) return;
  await db.batch(TABELAS.map((sql) => db.prepare(sql)));
  tabelasProntas = true;
}

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const soDigitos = (v) => texto(v, 30).replace(/\D/g, '');

async function api(request, env, url) {
  if (url.pathname === '/api/turma' && request.method === 'GET') {
    const cod = texto(url.searchParams.get('cod'), 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cod.length < 7) return json({ ok: false, erro: 'turma' }, 404);
    await preparaBanco(env.DB);
    const t = await env.DB.prepare("SELECT cod, data, hora, local FROM turmas WHERE cod = ? AND status != 'encerrada'").bind(cod).first();
    if (!t) return json({ ok: false, erro: 'turma' }, 404);
    return json({ ok: true, turma: comNome(t) });
  }
  if (request.method !== 'POST') return json({ ok: false, erro: 'método' }, 405);
  // só aceita pedido vindo do próprio site
  const origem = request.headers.get('origin');
  if (origem && new URL(origem).host !== url.host) return json({ ok: false, erro: 'origem' }, 403);
  if (Number(request.headers.get('content-length') || 0) > 4000) return json({ ok: false, erro: 'grande' }, 413);
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
  const nome = texto(d.nome, 80), wa = soDigitos(d.wa), turma = texto(d.turma, 60);
  if (nome.length < 2 || wa.length < 10 || wa.length > 13) return json({ ok: false, erro: 'dados' }, 422);
  await preparaBanco(env.DB);
  const de = url.hostname;
  if (url.pathname === '/api/pedido') {
    const ja = d.jaMapa === true ? 1 : d.jaMapa === false ? 0 : null;
    await env.DB.prepare('INSERT INTO pedidos (turma, nome, wa, ja_mapa, origem) VALUES (?, ?, ?, ?, ?)').bind(turma, nome, wa, ja, de).run();
    return json({ ok: true });
  }
  if (url.pathname === '/api/espera') {
    const dia = ['sab', 'sem', 'tanto'].includes(d.dia) ? d.dia : 'tanto';
    await env.DB.prepare('INSERT INTO espera (turma, nome, wa, dia, origem) VALUES (?, ?, ?, ?, ?)').bind(turma, nome, wa, dia, de).run();
    return json({ ok: true });
  }
  return json({ ok: false, erro: 'rota' }, 404);
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const ABREV = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB'];
// data no formato AAAA-MM-DD -> { cod: 'DOM1312', nome: 'Turma de domingo, 13/12' }
export function nomeDaTurma(data) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data || '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1) return null;
  const wd = d.getUTCDay();
  return { cod: ABREV[wd] + m[3] + m[2], nome: 'Turma de ' + DIAS[wd] + ', ' + Number(m[3]) + '/' + Number(m[2]) };
}
const comNome = (t) => Object.assign({}, t, { nome: (nomeDaTurma(t.data) || {}).nome || t.cod });

async function salvaTurma(env, d) {
  const base = nomeDaTurma(texto(d.data, 10));
  const vagas = Number(d.vagas);
  const hora = texto(d.hora, 40), local = texto(d.local, 120), preco = texto(d.preco, 40);
  const status = STATUS.turmas.includes(d.status) ? d.status : 'aberta';
  if (!base || !hora || !local || !Number.isInteger(vagas) || vagas < 1 || vagas > 99) return { ok: false, erro: 'dados' };
  if (d.id) {
    const id = Number(d.id);
    const atual = await env.DB.prepare('SELECT * FROM turmas WHERE id = ?').bind(id).first();
    if (!atual) return { ok: false, erro: 'turma' };
    // o código só muda se a data mudar (o link já mandado continua valendo enquanto a data for a mesma)
    let cod = atual.cod;
    if (atual.data !== d.data) cod = await codLivre(env, base.cod, id);
    await env.DB.prepare('UPDATE turmas SET cod = ?, data = ?, hora = ?, local = ?, vagas = ?, preco = ?, status = ? WHERE id = ?')
      .bind(cod, d.data, hora, local, vagas, preco, status, id).run();
    return { ok: true, cod };
  }
  const cod = await codLivre(env, base.cod, 0);
  await env.DB.prepare('INSERT INTO turmas (cod, data, hora, local, vagas, preco, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(cod, d.data, hora, local, vagas, preco, status).run();
  return { ok: true, cod };
}
// duas turmas no mesmo dia: DOM1312, DOM1312B, DOM1312C...
async function codLivre(env, cod, id) {
  for (const suf of ['', 'B', 'C', 'D', 'E', 'F']) {
    const c = cod + suf;
    const x = await env.DB.prepare('SELECT id FROM turmas WHERE cod = ? AND id != ?').bind(c, id).first();
    if (!x) return c;
  }
  throw new Error('codigo');
}

const STATUS = {
  turmas: ['aberta', 'lotada', 'encerrada'],
  pedidos: ['novo', 'conversando', 'confirmado', 'desistiu'],
  espera: ['esperando', 'avisada', 'entrou', 'desistiu'],
};

async function painel(request, env, url) {
  const email = await confereAcesso(request, env);
  if (!email) return new Response('Acesso negado. Entre pelo login do painel.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/painel') {
    return new Response(PAINEL, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY' } });
  }
  await preparaBanco(env.DB);
  if (p === '/painel/api/dados' && request.method === 'GET') {
    const [a, b, c] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM pedidos ORDER BY id DESC LIMIT 500'),
      env.DB.prepare('SELECT * FROM espera ORDER BY id DESC LIMIT 500'),
      env.DB.prepare('SELECT * FROM turmas ORDER BY data DESC, cod LIMIT 200'),
    ]);
    return json({ ok: true, email, pedidos: a.results, espera: b.results, turmas: c.results.map(comNome), status: STATUS });
  }
  if (request.method === 'POST') {
    const origem = request.headers.get('origin');
    if (!origem || new URL(origem).host !== url.host) return json({ ok: false, erro: 'origem' }, 403);
  }
  if (p === '/painel/api/turma' && request.method === 'POST') {
    let d;
    try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const r = await salvaTurma(env, d);
    return json(r, r.ok ? 200 : 422);
  }
  if (p === '/painel/api/status' && request.method === 'POST') {
    let d;
    try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const tabela = d.tabela === 'espera' ? 'espera' : d.tabela === 'pedidos' ? 'pedidos' : null;
    const id = Number(d.id);
    if (!tabela || !Number.isInteger(id) || !STATUS[tabela].includes(d.status)) return json({ ok: false, erro: 'dados' }, 422);
    await env.DB.prepare(`UPDATE ${tabela} SET status = ? WHERE id = ?`).bind(d.status, id).run();
    return json({ ok: true });
  }
  return json({ ok: false, erro: 'rota' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')) {
      try { return await painel(request, env, url); } catch (e) { console.error(e); return json({ ok: false, erro: 'servidor' }, 500); }
    }
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request, env, url); } catch (e) { console.error(e); return json({ ok: false, erro: 'servidor' }, 500); }
    }
    const previa = url.hostname.endsWith('.workers.dev');
    const arquivo = /\.[a-z0-9]+$/i.test(url.pathname);
    if (!previa) {
      if (arquivo && url.pathname !== '/site.html') return env.ASSETS.fetch(request);
      return env.ASSETS.fetch(new Request(new URL('/embreve.html', url), request));
    }
    if (arquivo) return env.ASSETS.fetch(request);
    const r = await env.ASSETS.fetch(new Request(new URL('/site.html', url), request));
    const resp = new Response(r.body, r);
    resp.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return resp;
  },
};
