// Make com Porquê · Worker da Cloudflare
// No domínio (laysmolinari.com.br), mostra a página "em breve" até o lançamento.
// No endereço de prévia (*.workers.dev), mostra o site para revisão.
// /api/pedido e /api/espera gravam no banco (D1) os pedidos de vaga e a lista de espera.
// /painel mostra esses dados para a Lays e a Isabella, protegido pelo Cloudflare Access.

import { confereAcesso } from './acesso.js';
import PAINEL from './painel.html';
import { TABELA_MAPAS, apiMapa, gerarMapa, limpaFotos } from './mapa.js';
import { TABELAS_CONTA, MIGRACOES, apiConta } from './conta.js';
import { TABELA_CONTEUDO, apiConteudoPublico, apiConteudoPainel, imagemPublica } from './conteudo.js';
import { MIGRACOES_TURMA, limpaExtras, extrasDe, PADRAO, confirmadasPorTurma, lerAjustes, salvaAjustes, precoTxt } from './turma.js';
import { TABELAS_DEPO, semeiaDepoimentos, dadosDepoPainel, apiDepoPainel } from './depoimentos.js';
import { apiPessoa } from './pessoa.js';
import { TABELAS_FIN, MIGRACOES_FIN, apiFin } from './financeiro.js';
import { TABELAS_AGENDA, apiAgenda } from './agenda.js';
import { TABELAS_METRICAS, apiEvento, apiMetricas } from './metricas.js';
import { TABELAS_REGISTROS, registraAcesso, limpaRegistros } from './registros.js';
import { TABELAS_POSTS, apiPostsPainel, apiBastidor, postsResumo } from './posts.js';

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
  TABELA_MAPAS,
  ...TABELAS_CONTA,
  TABELA_CONTEUDO,
  ...TABELAS_DEPO,
  ...TABELAS_FIN,
  ...TABELAS_AGENDA,
  ...TABELAS_METRICAS,
  ...TABELAS_REGISTROS,
  ...TABELAS_POSTS,
];
let tabelasProntas = false;
async function preparaBanco(db) {
  if (tabelasProntas) return;
  await db.batch(TABELAS.map((sql) => db.prepare(sql)));
  for (const sql of MIGRACOES.concat(MIGRACOES_TURMA, MIGRACOES_FIN)) { try { await db.prepare(sql).run(); } catch (e) { /* coluna já existe */ } }
  try { await semeiaDepoimentos(db); } catch (e) { console.error('semente depoimentos', e && e.message); }
  tabelasProntas = true;
}

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const soDigitos = (v) => texto(v, 30).replace(/\D/g, '');

async function api(request, env, url) {
  if (url.pathname === '/api/conteudo' && request.method === 'GET') { await preparaBanco(env.DB); return apiConteudoPublico(env); }
  if (url.pathname === '/api/ev' && request.method === 'POST') { await preparaBanco(env.DB); return apiEvento(request, env); }
  if (url.pathname === '/api/conta' || url.pathname.startsWith('/api/conta/')) { await preparaBanco(env.DB); return apiConta(request, env, url); }
  if (url.pathname === '/api/mapa' || url.pathname.startsWith('/api/mapa/')) return apiMapa(request, env, url, null, () => preparaBanco(env.DB));
  if (url.pathname === '/api/turma' && request.method === 'GET') {
    const cod = texto(url.searchParams.get('cod'), 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cod.length < 7) return json({ ok: false, erro: 'turma' }, 404);
    await preparaBanco(env.DB);
    const t = await env.DB.prepare("SELECT cod, data, hora, local FROM turmas WHERE cod = ? AND status != 'encerrada'").bind(cod).first();
    if (!t) return json({ ok: false, erro: 'turma' }, 404);
    return json({ ok: true, turma: { cod: t.cod, data: t.data, hora: t.hora, local: t.local, nome: (nomeDaTurma(t.data) || {}).nome || t.cod } });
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
  // a turma escolhida no site (pelo código), pra contar as vagas quando a Lays confirmar
  const codT = texto(d.cod, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tc = codT.length >= 7 ? await env.DB.prepare("SELECT cod FROM turmas WHERE cod = ? AND status != 'encerrada'").bind(codT).first() : null;
  const turmaCod = tc ? tc.cod : null;
  if (url.pathname === '/api/pedido') {
    const ja = d.jaMapa === true ? 1 : d.jaMapa === false ? 0 : null;
    const r = await env.DB.prepare('INSERT INTO pedidos (turma, nome, wa, ja_mapa, origem, turma_cod) VALUES (?, ?, ?, ?, ?, ?)').bind(turma, nome, wa, ja, de, turmaCod).run();
    await registraAcesso(env, request, 'pedido', r.meta && r.meta.last_row_id);
    return json({ ok: true });
  }
  if (url.pathname === '/api/espera') {
    const dia = ['sab', 'sem', 'tanto'].includes(d.dia) ? d.dia : 'tanto';
    const r = await env.DB.prepare('INSERT INTO espera (turma, nome, wa, dia, origem, turma_cod) VALUES (?, ?, ?, ?, ?, ?)').bind(turma, nome, wa, dia, de, turmaCod).run();
    await registraAcesso(env, request, 'espera', r.meta && r.meta.last_row_id);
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
const comNome = (t) => Object.assign({}, t, extrasDe(t), { nome: (nomeDaTurma(t.data) || {}).nome || t.cod });

async function salvaTurma(env, d) {
  const base = nomeDaTurma(texto(d.data, 10));
  const vagas = Number(d.vagas);
  const hora = texto(d.hora, 40), local = texto(d.local, 120), preco = precoTxt(texto(d.preco, 40));
  const status = STATUS.turmas.includes(d.status) ? d.status : 'aberta';
  if (!base || !hora || !local || !Number.isInteger(vagas) || vagas < 1 || vagas > 99) return { ok: false, erro: 'dados' };
  if (d.id) {
    const id = Number(d.id);
    const atual = await env.DB.prepare('SELECT * FROM turmas WHERE id = ?').bind(id).first();
    if (!atual) return { ok: false, erro: 'turma' };
    // o código só muda se a data mudar (o link já mandado continua valendo enquanto a data for a mesma)
    let cod = atual.cod;
    if (atual.data !== d.data) cod = await codLivre(env, base.cod, id);
    const x = limpaExtras(d);
    await env.DB.prepare('UPDATE turmas SET cod = ?, data = ?, hora = ?, local = ?, vagas = ?, preco = ?, status = ?, grupo = ?, levar = ?, duvidas = ?, produtos = ? WHERE id = ?')
      .bind(cod, d.data, hora, local, vagas, preco, status, x.grupo, x.levar, x.duvidas, x.produtos, id).run();
    return { ok: true, cod };
  }
  const cod = await codLivre(env, base.cod, 0);
  const x = limpaExtras(d);
  await env.DB.prepare('INSERT INTO turmas (cod, data, hora, local, vagas, preco, status, grupo, levar, duvidas, produtos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(cod, d.data, hora, local, vagas, preco, status, x.grupo, x.levar, x.duvidas, x.produtos).run();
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
  pedidos: ['novo', 'pix', 'confirmado', 'desistiu', 'conversando'],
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
    const [a, b, c, d] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM pedidos ORDER BY id DESC LIMIT 500'),
      env.DB.prepare('SELECT * FROM espera ORDER BY id DESC LIMIT 500'),
      env.DB.prepare('SELECT * FROM turmas ORDER BY data DESC, cod LIMIT 200'),
      env.DB.prepare(`SELECT id, criado, tipo, turma, nome, wa, email, menor, resp_nome, resp_wa, status, pronto, pdf, email_enviado, fotos_apagadas, nota, nota_txt, visto,
        json_extract(analise, '$.rosto.formato') AS rosto, json_extract(analise, '$.olhos.formato') AS olhos, json_extract(analise, '$.pele.tipo') AS pele
        FROM mapas ORDER BY criado DESC LIMIT 500`),
    ]);
    const dp = await dadosDepoPainel(env);
    const conf = await confirmadasPorTurma(env);
    const ajustes = await lerAjustes(env);
    const posts = await postsResumo(env);
    return json({ ok: true, email, ajustes, pedidos: a.results, espera: b.results, turmas: c.results.map((t) => Object.assign(comNome(t), { confirmadas: conf[t.cod] || 0, preco: precoTxt(t.preco) })), mapas: d.results, padrao: PADRAO, depoimentos: dp.depoimentos, notasAula: dp.notasAula, status: STATUS, posts });
  }
  if (request.method === 'POST') {
    const origem = request.headers.get('origin');
    if (!origem || new URL(origem).host !== url.host) return json({ ok: false, erro: 'origem' }, 403);
  }
  const pm = /^\/painel\/api\/mapa\/([a-f0-9]{16})(?:\/(gerar|excluir|arquivo\/(frente|direita|esquerda|perfil|olhos|mapa)))?$/.exec(p);
  if (pm) {
    const m = await env.DB.prepare('SELECT * FROM mapas WHERE id = ?').bind(pm[1]).first();
    if (!m) return json({ ok: false, erro: 'mapa' }, 404);
    if (pm[2] === 'excluir' && request.method === 'POST') {
      // apaga o mapa todo: fotos e PDF (R2) e o registro (D1). Não dá pra desfazer.
      if (env.FOTOS) {
        let cursor;
        do {
          const l = await env.FOTOS.list({ prefix: 'mapas/' + m.id + '/', cursor });
          if (l.objects.length) await env.FOTOS.delete(l.objects.map((o) => o.key));
          cursor = l.truncated ? l.cursor : undefined;
        } while (cursor);
      }
      await env.DB.prepare('DELETE FROM mapas WHERE id = ?').bind(m.id).run();
      return json({ ok: true });
    }
    if (pm[2] === 'gerar' && request.method === 'POST') {
      if (!['aguardando_responsavel', 'erro'].includes(m.status)) return json({ ok: false, erro: 'status' }, 409);
      await env.DB.prepare("UPDATE mapas SET status = 'analisando' WHERE id = ?").bind(m.id).run();
      const r = await gerarMapa(env, m.id);
      return json(r.ok ? { ok: true } : r, r.ok ? 200 : 502);
    }
    if (pm[3] && request.method === 'GET') {
      if (!env.FOTOS) return json({ ok: false }, 503);
      const o = await env.FOTOS.get('mapas/' + m.id + '/' + pm[3] + (pm[3] === 'mapa' ? '.pdf' : '.jpg'));
      if (!o) return json({ ok: false, erro: 'arquivo' }, 404);
      return new Response(o.body, { headers: { 'content-type': pm[3] === 'mapa' ? 'application/pdf' : 'image/jpeg', 'cache-control': 'private, no-store' } });
    }
    if (!pm[2] && request.method === 'GET') {
      const out = Object.assign({}, m);
      delete out.chave; delete out.ip;
      for (const k of ['autorizacoes', 'respostas', 'fotos', 'analise']) out[k] = m[k] ? JSON.parse(m[k]) : null;
      out.link = 'https://' + url.host + '/mapa/ver/' + m.id + '?k=' + m.chave;
      return json({ ok: true, mapa: out });
    }
    return json({ ok: false, erro: 'rota' }, 404);
  }
  if (p === '/painel/api/conteudo' || p === '/painel/api/foto') {
    const r = await apiConteudoPainel(request, env, url);
    if (r) return r;
  }
  if (p.startsWith('/painel/api/depoimento') && request.method === 'POST') {
    const r = await apiDepoPainel(request, env, p);
    if (r) return r;
  }
  // ---------- posts do Instagram ----------
  if (p === '/painel/api/posts' || p.startsWith('/painel/api/posts/')) {
    const r = await apiPostsPainel(request, env, p, email);
    if (r) return r;
  }
  // ---------- números do site (cliques, cupons e vídeos) ----------
  if (p === '/painel/api/metricas' && request.method === 'GET') return apiMetricas(url, env);

  // ---------- agenda ----------
  if (p === '/painel/api/agenda' || p.startsWith('/painel/api/agenda/')) {
    const r = await apiAgenda(request, env, p);
    if (r) return r;
  }
  // ---------- financeiro ----------
  if (p === '/painel/api/fin' || p.startsWith('/painel/api/fin/')) {
    const r = await apiFin(request, env, p);
    if (r) return r;
  }
  // ---------- dados de uma pessoa (LGPD): baixar a cópia ou apagar ----------
  if (p.startsWith('/painel/api/pessoa')) {
    const r = await apiPessoa(request, env, p, url);
    if (r) return r;
  }
  // ---------- mensagens prontas, chave PIX e prazo ----------
  if (p === '/painel/api/ajustes' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    return json({ ok: true, ajustes: await salvaAjustes(env, d) });
  }
  // ---------- pedido de vaga: PIX, lembrete, confirmar, pago, desistiu ----------
  if (p === '/painel/api/pedido/acao' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const id = Number(d.id);
    const ped = Number.isInteger(id) ? await env.DB.prepare('SELECT * FROM pedidos WHERE id = ?').bind(id).first() : null;
    if (!ped) return json({ ok: false, erro: 'pedido' }, 404);
    const { prazo } = await lerAjustes(env);
    const ate = new Date(Date.now() + prazo * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    if (d.acao === 'pix') await env.DB.prepare("UPDATE pedidos SET status = 'pix', pix_em = datetime('now'), prazo = ? WHERE id = ?").bind(ate, id).run();
    else if (d.acao === 'lembrar') {
      // reserva vencida: o lembrete guarda a vaga de novo pelo mesmo prazo
      const venceu = ped.prazo && ped.prazo < new Date().toISOString().slice(0, 19).replace('T', ' ');
      await env.DB.prepare("UPDATE pedidos SET status = 'pix', prazo = ? WHERE id = ?").bind(venceu || !ped.prazo ? ate : ped.prazo, id).run();
    } else if (d.acao === 'confirmar') await env.DB.prepare("UPDATE pedidos SET status = 'confirmado', confirmado_em = datetime('now'), pago = 1 WHERE id = ?").bind(id).run();
    else if (d.acao === 'pago' || d.acao === 'naopago') await env.DB.prepare('UPDATE pedidos SET pago = ? WHERE id = ?').bind(d.acao === 'pago' ? 1 : 0, id).run();
    else if (d.acao === 'desistiu') await env.DB.prepare("UPDATE pedidos SET status = 'desistiu' WHERE id = ?").bind(id).run();
    else return json({ ok: false, erro: 'acao' }, 422);
    return json({ ok: true, pedido: await env.DB.prepare('SELECT * FROM pedidos WHERE id = ?').bind(id).first() });
  }
  // pedido que chegou por fora do site (WhatsApp, Instagram): entra na turma como pedido novo
  if (p === '/painel/api/pedido/novo' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const nome = texto(d.nome, 80), wa = soDigitos(d.wa);
    if (nome.length < 2 || wa.length < 10 || wa.length > 13) return json({ ok: false, erro: 'dados' }, 422);
    const t = await env.DB.prepare('SELECT cod, data FROM turmas WHERE cod = ?').bind(texto(d.cod, 12)).first();
    if (!t) return json({ ok: false, erro: 'turma' }, 404);
    const ja = d.jaMapa === true ? 1 : d.jaMapa === false ? 0 : null;
    await env.DB.prepare("INSERT INTO pedidos (turma, nome, wa, ja_mapa, origem, turma_cod) VALUES (?, ?, ?, ?, 'painel', ?)").bind((nomeDaTurma(t.data) || {}).nome || t.cod, nome, wa, ja, t.cod).run();
    return json({ ok: true });
  }
  // lista de espera: avisada, "ela quer a vaga" (vira pedido na turma) ou saiu
  if (p === '/painel/api/espera/acao' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const id = Number(d.id);
    const e = Number.isInteger(id) ? await env.DB.prepare('SELECT * FROM espera WHERE id = ?').bind(id).first() : null;
    if (!e) return json({ ok: false, erro: 'espera' }, 404);
    if (d.acao === 'avisada') await env.DB.prepare("UPDATE espera SET status = 'avisada', avisada_em = datetime('now') WHERE id = ?").bind(id).run();
    else if (d.acao === 'saiu') await env.DB.prepare("UPDATE espera SET status = 'desistiu' WHERE id = ?").bind(id).run();
    else if (d.acao === 'quer') {
      const t = await env.DB.prepare('SELECT cod, data FROM turmas WHERE cod = ?').bind(texto(d.cod, 12)).first();
      if (!t) return json({ ok: false, erro: 'turma' }, 404);
      await env.DB.batch([
        env.DB.prepare("INSERT INTO pedidos (turma, nome, wa, origem, turma_cod) VALUES (?, ?, ?, 'espera', ?)").bind((nomeDaTurma(t.data) || {}).nome || t.cod, e.nome, e.wa, t.cod),
        env.DB.prepare("UPDATE espera SET status = 'entrou' WHERE id = ?").bind(id),
      ]);
    } else return json({ ok: false, erro: 'acao' }, 422);
    return json({ ok: true });
  }
  if (p === '/painel/api/turma/excluir' && request.method === 'POST') {
    let d;
    try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
    const id = Number(d.id);
    if (!Number.isInteger(id)) return json({ ok: false, erro: 'dados' }, 422);
    await env.DB.prepare('DELETE FROM turmas WHERE id = ?').bind(id).run();
    return json({ ok: true });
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
  async scheduled(event, env, ctx) {
    await preparaBanco(env.DB);
    ctx.waitUntil(limpaFotos(env));
    ctx.waitUntil(limpaRegistros(env)); // registros de acesso: 6 meses
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')) {
      try { return await painel(request, env, url); } catch (e) { console.error(e); return json({ ok: false, erro: 'servidor' }, 500); }
    }
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request, env, url); } catch (e) { console.error(e); return json({ ok: false, erro: 'servidor' }, 500); }
    }
    if (url.pathname.startsWith('/bastidor/')) {
      // o Claude, na tarefa agendada: entra com a chave BASTIDOR_TOKEN
      try { await preparaBanco(env.DB); return await apiBastidor(request, env, url); } catch (e) { console.error(e); return json({ ok: false, erro: 'servidor' }, 500); }
    }
    if (url.pathname.startsWith('/img/')) return imagemPublica(env, url);
    const previa = url.hostname.endsWith('.workers.dev') || env.PREVIA === '1';
    const arquivo = /\.[a-z0-9]+$/i.test(url.pathname);
    if (!previa) {
      if (arquivo && url.pathname !== '/site.html' && url.pathname !== '/mapa.html') return env.ASSETS.fetch(request);
      return env.ASSETS.fetch(new Request(new URL('/embreve.html', url), request));
    }
    if (arquivo) return env.ASSETS.fetch(request);
    if (/^\/(mapa(\/[a-z0-9]{7,8}|\/ver\/[a-f0-9]{16})?|entrar|minha-area)\/?$/i.test(url.pathname)) {
      const mp = await env.ASSETS.fetch(new Request(new URL('/mapa.html', url), request));
      const rm = new Response(mp.body, mp);
      rm.headers.set('X-Robots-Tag', 'noindex, nofollow');
      rm.headers.set('Referrer-Policy', 'no-referrer');
      rm.headers.set('Permissions-Policy', 'camera=(self)');
      return rm;
    }
    const r = await env.ASSETS.fetch(new Request(new URL('/site.html', url), request));
    const resp = new Response(r.body, r);
    resp.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return resp;
  },
};
