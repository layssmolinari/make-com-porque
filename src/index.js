// Make com Porquê · Worker da Cloudflare
// No domínio (laysmolinari.com.br), mostra a página "em breve" até o lançamento.
// No endereço de prévia (*.workers.dev), mostra o site para revisão.
// /api/pedido e /api/espera gravam no banco (D1) os pedidos de vaga e a lista de espera, que o painel da Lays vai mostrar.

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
