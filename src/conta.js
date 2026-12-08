import { extrasDe, hojeBR, turmasDoSite, proximaDaLista } from './turma.js';
import { lerConteudo, lojaDe } from './conteudo.js';
import { nomeSite } from './depoimentos.js';
import { registraAcesso } from './registros.js';

// Minha área: entrar sem senha, com um código de 6 números mandado por e-mail (Resend).
// A sessão fica num cookie (só o servidor lê); no banco fica só o hash dele.

export const TABELAS_CONTA = [
  `CREATE TABLE IF NOT EXISTS contas (
     id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, nome TEXT, wa TEXT,
     criado TEXT NOT NULL DEFAULT (datetime('now')), ultimo TEXT)`,
  `CREATE TABLE IF NOT EXISTS codigos (
     id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, hash TEXT NOT NULL,
     criado TEXT NOT NULL DEFAULT (datetime('now')), expira TEXT NOT NULL, tentativas INTEGER NOT NULL DEFAULT 0, usado INTEGER NOT NULL DEFAULT 0, ip TEXT)`,
  `CREATE TABLE IF NOT EXISTS sessoes (
     hash TEXT PRIMARY KEY, conta_id INTEGER NOT NULL,
     criado TEXT NOT NULL DEFAULT (datetime('now')), expira TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS favoritos (
     conta_id INTEGER NOT NULL, tipo TEXT NOT NULL, item TEXT NOT NULL,
     criado TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (conta_id, tipo, item))`,
];
// colunas novas em tabelas que já existem (dá erro se já existir; é ignorado)
export const MIGRACOES = ['ALTER TABLE mapas ADD COLUMN conta_id INTEGER'];

const COOKIE = 'mcp_sessao';
const DIAS_SESSAO = 180;
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, h) });
const tx = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const aleatorio = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

function lerCookie(request) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{64})'));
  return m ? m[1] : null;
}
export async function contaDaSessao(request, env) {
  const t = lerCookie(request);
  if (!t) return null;
  return env.DB.prepare(`SELECT c.* FROM sessoes s JOIN contas c ON c.id = s.conta_id WHERE s.hash = ? AND s.expira > datetime('now')`).bind(await sha(t)).first();
}

async function mandaCodigo(env, email, codigo) {
  const html = `<div style="font-family:Arial,sans-serif;color:#3A2B2B;max-width:480px;margin:0 auto;line-height:1.55">
<p style="font-size:17px;color:#8C2838;font-weight:bold">Seu código pra entrar no Make com Porquê</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:bold;color:#3A2B2B;margin:16px 0">${codigo}</p>
<p>Ele vale por 10 minutos. Se não foi você que pediu, é só ignorar este e-mail.</p>
<p style="font-size:12px;color:#7C6663">Uso o seu e-mail só pra mandar o código de entrada e falar sobre o seu mapa. · Make com Porquê · @laysmolinari</p></div>`;
  const r = await fetch(env.RESEND_URL || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_DE || 'Lays Molinari <mapa@laysmolinari.com.br>', to: [email], reply_to: 'layssmolinari@gmail.com', subject: 'Seu código: ' + codigo, html, text: 'Seu código pra entrar no Make com Porquê: ' + codigo + '. Vale por 10 minutos.' }),
  });
  if (!r.ok) throw new Error('resend ' + r.status);
}

// liga à conta o mapa que ela acabou de fazer (com a chave dele) e os mapas feitos com o mesmo e-mail
async function ligaMapas(env, conta, mapa) {
  if (mapa && /^[a-f0-9]{16}$/.test(mapa.id || '') && typeof mapa.k === 'string') {
    await env.DB.prepare('UPDATE mapas SET conta_id = ? WHERE id = ? AND chave = ? AND conta_id IS NULL').bind(conta.id, mapa.id, mapa.k).run();
  }
  await env.DB.prepare('UPDATE mapas SET conta_id = ? WHERE lower(email) = ? AND conta_id IS NULL').bind(conta.id, conta.email).run();
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function dataLonga(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); if (!m) return '';
  const wd = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  return DIAS[wd].charAt(0).toUpperCase() + DIAS[wd].slice(1) + ', ' + Number(m[3]) + '/' + Number(m[2]);
}
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

// a turma dela: a que ela entrou pelo código (no mapa ou na Minha área)
async function turmaDaConta(env, c) {
  let cod = c.turma_cod;
  if (!cod) { const m = await env.DB.prepare("SELECT turma FROM mapas WHERE conta_id = ? AND tipo = 'aluna' AND turma IS NOT NULL ORDER BY criado DESC LIMIT 1").bind(c.id).first(); cod = m && m.turma; }
  if (!cod) return null;
  const t = await env.DB.prepare('SELECT * FROM turmas WHERE cod = ?').bind(cod).first();
  if (!t) return null;
  const x = extrasDe(t), hoje = hojeBR(), faltam = diasEntre(hoje, t.data);
  let prods = [];
  if (x.produtos.length) {
    const ind = (await lerConteudo(env, 'indicacoes')).doc, mapa = {};
    ind.cats.forEach((ct) => ct.grupos.forEach((g) => g.produtos.forEach((p) => { if (p.publicado && p.link) mapa[p.id] = { p, etapa: ct.etapas ? g.nome : ct.nome }; })));
    prods = x.produtos.filter((q) => mapa[q.id]).map((q) => { const { p, etapa } = mapa[q.id]; return { id: p.id, marca: p.marca, nome: p.nome, etapa, cupom: p.cupom, foto: (p.fotos || [])[0] || '', url: '/produto?id=' + p.id, link: p.link, cta: lojaDe(p.link).cta, nota: q.nota }; });
  }
  const [nt, dp] = await env.DB.batch([
    env.DB.prepare('SELECT nota FROM notas_aula WHERE conta_id = ? AND turma_cod = ?').bind(c.id, t.cod),
    env.DB.prepare('SELECT status FROM depoimentos WHERE conta_id = ? AND turma_cod = ? ORDER BY id DESC LIMIT 1').bind(c.id, t.cod),
  ]);
  return { cod: t.cod, nome: 'Turma de ' + dataLonga(t.data).replace(/^./, (l) => l.toLowerCase()), data: t.data, dataTxt: dataLonga(t.data) + (t.hora ? ', ' + t.hora : ''), hora: t.hora, local: t.local, grupo: x.grupo,
    levar: x.levar, duvidas: x.duvidas, produtos: prods, faltam, momento: faltam < 0 ? 'depois' : 'antes', aulaFoi: faltam <= 0, encerrada: t.status === 'encerrada',
    minhaNota: nt.results[0] ? nt.results[0].nota : null, mandouDepo: !!dp.results[0] };
}
async function proximaTurma(env) {
  const t = proximaDaLista(await turmasDoSite(env));
  return t ? { dataTxt: dataLonga(t.data), hora: t.hora, preco: t.preco, vagas: t.vagas } : null;
}

export async function apiConta(request, env, url) {
  const p = url.pathname;
  if (request.method === 'POST') {
    const origem = request.headers.get('origin');
    if (!origem || new URL(origem).host !== url.host) return json({ ok: false, erro: 'origem' }, 403);
  }
  // quem está entrada (e o mapa mais recente dela)
  if (p === '/api/conta' && request.method === 'GET') {
    const c = await contaDaSessao(request, env);
    if (!c) return json({ ok: true, conta: null });
    const m = await env.DB.prepare("SELECT id, chave, nome, status, pronto, analise, respostas, menor, pdf, nota FROM mapas WHERE conta_id = ? ORDER BY criado DESC LIMIT 1").bind(c.id).first();
    let mapa = null, perfil = null;
    if (m) {
      const a = m.analise ? JSON.parse(m.analise) : null; if (a) delete a.para_lays;
      mapa = { id: m.id, k: m.chave, nome: m.nome, status: m.status, pronto: m.pronto, analise: a, menor: !!m.menor, pdf: !!m.pdf, nota: m.nota };
      // o que o "Pelo meu mapa" usa (menor de 18: desligado, ECA Digital art. 22)
      if (a && m.status === 'pronto' && !m.menor) {
        const r = JSON.parse(m.respostas || '{}');
        const rosto = a.croqui === 'triangulo-invertido' ? 'triangulo' : a.croqui;
        perfil = { pele: String(a.pele.tipo || '').toLowerCase(), olho: String(a.olho_img || '').replace('-', '_'), rosto, alergias: (r.alergia || []).includes('Fragrância') ? ['fragrancia'] : [] };
      }
    }
    const fv = await env.DB.prepare('SELECT tipo, item FROM favoritos WHERE conta_id = ? ORDER BY criado').bind(c.id).all();
    const favs = { p: [], v: [] }; fv.results.forEach((x) => { if (favs[x.tipo]) favs[x.tipo].push(x.item); });
    return json({ ok: true, conta: { nome: c.nome || (m && m.nome) || '', email: c.email }, mapa, perfil, favs, turma: await turmaDaConta(env, c), proxima: await proximaTurma(env) });
  }
  if (p === '/api/conta/codigo' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
    const email = tx(d.email, 120).toLowerCase();
    if (!emailOk(email)) return json({ ok: false, erro: 'email' }, 422);
    if (!env.RESEND_API_KEY) return json({ ok: false, erro: 'sem_email' }, 503);
    const ip = await sha((request.headers.get('cf-connecting-ip') || '') + '|cod');
    const [porEmail, porIp, recente] = await env.DB.batch([
      env.DB.prepare("SELECT COUNT(*) AS n FROM codigos WHERE email = ? AND criado > datetime('now', '-1 hour')").bind(email),
      env.DB.prepare("SELECT COUNT(*) AS n FROM codigos WHERE ip = ? AND criado > datetime('now', '-1 hour')").bind(ip),
      env.DB.prepare("SELECT COUNT(*) AS n FROM codigos WHERE email = ? AND criado > datetime('now', '-50 seconds')").bind(email),
    ]);
    if (recente.results[0].n) return json({ ok: false, erro: 'espera' }, 429);
    if (porEmail.results[0].n >= 5 || porIp.results[0].n >= 15) return json({ ok: false, erro: 'limite' }, 429);
    const n = new Uint32Array(1); crypto.getRandomValues(n);
    const codigo = String(n[0] % 1000000).padStart(6, '0');
    const sal = aleatorio(8);
    await env.DB.prepare("UPDATE codigos SET usado = 1 WHERE email = ? AND usado = 0").bind(email).run();
    await env.DB.prepare("INSERT INTO codigos (email, hash, expira, ip) VALUES (?, ?, datetime('now', '+10 minutes'), ?)").bind(email, sal + ':' + await sha(sal + codigo), ip).run();
    try { await mandaCodigo(env, email, codigo); } catch (e) { console.error(e && e.message); return json({ ok: false, erro: 'envio' }, 502); }
    return json({ ok: true });
  }
  if (p === '/api/conta/entrar' && request.method === 'POST') {
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
    const email = tx(d.email, 120).toLowerCase(), codigo = tx(d.codigo, 10).replace(/\D/g, '');
    if (!emailOk(email) || codigo.length !== 6) return json({ ok: false, erro: 'codigo' }, 422);
    const c = await env.DB.prepare("SELECT * FROM codigos WHERE email = ? AND usado = 0 AND expira > datetime('now') ORDER BY id DESC LIMIT 1").bind(email).first();
    if (!c) return json({ ok: false, erro: 'expirou' }, 422);
    if (c.tentativas >= 5) return json({ ok: false, erro: 'tentativas' }, 429);
    const [sal, h] = c.hash.split(':');
    if (await sha(sal + codigo) !== h) {
      await env.DB.prepare('UPDATE codigos SET tentativas = tentativas + 1 WHERE id = ?').bind(c.id).run();
      return json({ ok: false, erro: 'codigo', resta: 4 - c.tentativas }, 422);
    }
    await env.DB.prepare('UPDATE codigos SET usado = 1 WHERE id = ?').bind(c.id).run();
    const nome = tx(d.nome, 80), wa = tx(d.wa, 20).replace(/\D/g, '');
    await env.DB.prepare(`INSERT INTO contas (email, nome, wa, ultimo) VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(email) DO UPDATE SET ultimo = datetime('now'), nome = COALESCE(contas.nome, excluded.nome), wa = COALESCE(contas.wa, excluded.wa)`).bind(email, nome || null, wa || null).run();
    const conta = await env.DB.prepare('SELECT * FROM contas WHERE email = ?').bind(email).first();
    await ligaMapas(env, conta, d.mapa);
    if (!conta.nome) await env.DB.prepare('UPDATE contas SET nome = (SELECT nome FROM mapas WHERE conta_id = ? ORDER BY criado DESC LIMIT 1) WHERE id = ?').bind(conta.id, conta.id).run();
    const token = aleatorio(32);
    await env.DB.prepare(`INSERT INTO sessoes (hash, conta_id, expira) VALUES (?, ?, datetime('now', '+${DIAS_SESSAO} days'))`).bind(await sha(token), conta.id).run();
    await registraAcesso(env, request, 'entrada', conta.id);
    const cookie = `${COOKIE}=${token}; Path=/; Max-Age=${DIAS_SESSAO * 86400}; HttpOnly; Secure; SameSite=Lax`;
    return json({ ok: true, conta: { nome: conta.nome, email: conta.email } }, 200, { 'set-cookie': cookie });
  }
  if (p === '/api/conta/fav' && request.method === 'POST') {
    const c = await contaDaSessao(request, env);
    if (!c) return json({ ok: false, erro: 'login' }, 401);
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
    const tipo = d.tipo === 'v' ? 'v' : d.tipo === 'p' ? 'p' : null, item = typeof d.item === 'string' && /^[a-z0-9]{4,16}$/.test(d.item) ? d.item : null;
    if (!tipo || !item) return json({ ok: false, erro: 'dados' }, 422);
    if (d.on) {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM favoritos WHERE conta_id = ?').bind(c.id).first();
      if (n.n >= 300) return json({ ok: false, erro: 'limite' }, 429);
      await env.DB.prepare('INSERT OR IGNORE INTO favoritos (conta_id, tipo, item) VALUES (?, ?, ?)').bind(c.id, tipo, item).run();
    } else await env.DB.prepare('DELETE FROM favoritos WHERE conta_id = ? AND tipo = ? AND item = ?').bind(c.id, tipo, item).run();
    return json({ ok: true });
  }
  if (p === '/api/conta/turma' && request.method === 'POST') {
    const c = await contaDaSessao(request, env);
    if (!c) return json({ ok: false, erro: 'login' }, 401);
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
    const cod = tx(d.cod, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const t = cod.length >= 7 ? await env.DB.prepare("SELECT cod FROM turmas WHERE cod = ? AND status != 'encerrada'").bind(cod).first() : null;
    if (!t) return json({ ok: false, erro: 'turma' }, 422);
    await env.DB.prepare('UPDATE contas SET turma_cod = ? WHERE id = ?').bind(t.cod, c.id).run();
    return json({ ok: true });
  }
  if ((p === '/api/conta/nota-aula' || p === '/api/conta/depoimento') && request.method === 'POST') {
    const c = await contaDaSessao(request, env);
    if (!c) return json({ ok: false, erro: 'login' }, 401);
    const t = await turmaDaConta(env, c);
    if (!t || !t.aulaFoi) return json({ ok: false, erro: 'turma' }, 422);
    let d; try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
    if (p === '/api/conta/nota-aula') {
      const n = Number(d.nota);
      if (!Number.isInteger(n) || n < 0 || n > 10) return json({ ok: false, erro: 'dados' }, 422);
      await env.DB.prepare(`INSERT INTO notas_aula (conta_id, turma_cod, nota, texto) VALUES (?, ?, ?, ?)
        ON CONFLICT(conta_id, turma_cod) DO UPDATE SET nota = excluded.nota, texto = excluded.texto, criado = datetime('now')`).bind(c.id, t.cod, n, tx(d.texto, 300)).run();
      return json({ ok: true });
    }
    const texto = tx(d.texto, 300);
    if (texto.length < 10) return json({ ok: false, erro: 'curto' }, 422);
    const hoje = await env.DB.prepare("SELECT COUNT(*) AS n FROM depoimentos WHERE conta_id = ? AND criado > datetime('now', '-1 day')").bind(c.id).first();
    if (hoje.n >= 3) return json({ ok: false, erro: 'limite' }, 429);
    let nomeC = c.nome || '';
    if (!nomeC) { const m = await env.DB.prepare('SELECT nome FROM mapas WHERE conta_id = ? ORDER BY criado DESC LIMIT 1').bind(c.id).first(); nomeC = (m && m.nome) || ''; }
    const nome = nomeSite(nomeC) || 'Aluna';
    const r = await env.DB.prepare(`INSERT INTO depoimentos (origem, conta_id, turma_cod, nome, turma_txt, texto, aut_nome, aut_foto, status) VALUES ('site', ?, ?, ?, ?, ?, ?, ?, 'pra_aprovar')`)
      .bind(c.id, t.cod, nome, t.nome, texto, d.autNome ? 1 : 0, d.autFoto ? 1 : 0).run();
    await registraAcesso(env, request, 'depoimento', r.meta && r.meta.last_row_id);
    return json({ ok: true });
  }
  if (p === '/api/conta/sair' && request.method === 'POST') {
    const t = lerCookie(request);
    if (t) await env.DB.prepare('DELETE FROM sessoes WHERE hash = ?').bind(await sha(t)).run();
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }
  return json({ ok: false, erro: 'rota' }, 404);
}
