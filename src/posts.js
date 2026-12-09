// Posts do Instagram (canvas AdminPosts aprovado em 03/12; montado em 09/12).
// A Lays (ou a Isabella) põe fotos e vídeos na pasta do Drive "POSTS DA LAYS", na subpasta do tipo de post.
// O Claude roda de hora em hora, das 8h às 20h (tarefa agendada, o "bastidor"): olha a pasta na frequência
// escolhida em Ajustes, escreve a legenda e sugere dia e hora. O post chega aqui em "Para aprovar".
// Quem aprova: a Lays ou a Isabella, basta uma; publi, só a Lays. Na rodada seguinte o Claude agenda no
// Metricool, que publica no Instagram na hora marcada. Story com link sai na mão: o painel lembra no dia.
// O bastidor fala com o site por /bastidor/api/posts, com a chave BASTIDOR_TOKEN (segredo da Cloudflare).

export const TABELAS_POSTS = [
  `CREATE TABLE IF NOT EXISTS posts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     atualizado TEXT,
     chave TEXT UNIQUE,
     tipo TEXT NOT NULL, pasta TEXT, arquivo TEXT NOT NULL, midia TEXT, n INTEGER, dur TEXT, origem TEXT, img TEXT,
     legenda TEXT, link TEXT, publi INTEGER NOT NULL DEFAULT 0, colab TEXT,
     dia TEXT, hora TEXT, st TEXT NOT NULL DEFAULT 'pasta', pedido TEXT, por TEXT, aprovado_em TEXT,
     metricool TEXT, enviado INTEGER NOT NULL DEFAULT 0, tirar INTEGER NOT NULL DEFAULT 0, montar INTEGER NOT NULL DEFAULT 0,
     chegou TEXT, publicado_em TEXT, ig TEXT, erro TEXT)`,
  'CREATE INDEX IF NOT EXISTS posts_st ON posts(st, dia)',
];

export const TIPOS = ['post', 'carrossel', 'reels', 'story', 'storylink'];
export const PASTAS = { post: 'Feed', carrossel: 'Carrossel', reels: 'Reels', story: 'Stories', storylink: 'Stories com link' };
const NOMES = { post: 'Post', carrossel: 'Carrossel', reels: 'Reels', story: 'Story', storylink: 'Story com link' };
export const LAYS = 'layssmolinari@gmail.com';
// o Claude roda de hora em hora, das 8h às 20h; a pasta ele olha conforme a frequência escolhida
const RODADA_INI = 8, RODADA_FIM = 20;
const FREQ_HORAS = [[9], [9, 15], [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]];
const MARGEM = 20 * 60e3; // o post aprovado precisa sair pelo menos 20 min depois da próxima rodada
const BR = 3 * 3600e3; // Goiânia, UTC-3 o ano todo
const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const txLongo = (v, n) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n) : '');
const pad = (n) => String(n).padStart(2, '0');
const diaOk = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const horaOk = (h) => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
const linkOk = (l) => typeof l === 'string' && /^https?:\/\/[^\s<>"']{3,490}$/i.test(l.trim());
const igOk = (l) => typeof l === 'string' && /^https:\/\/(www\.)?instagram\.com\/[^\s<>"']{1,200}$/i.test(l.trim());
const agoraU = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// ---------- horário de Goiânia ----------
function br(ms) { const d = new Date(ms - BR); return { d: d.toISOString().slice(0, 10), h: d.getUTCHours(), m: d.getUTCMinutes() }; }
function msDe(dia, hora) { return Date.parse(dia + 'T' + (hora || '00:00') + ':00-03:00'); }
function maisDias(dia, n) { const d = new Date(Date.parse(dia + 'T12:00:00Z') + n * 864e5); return d.toISOString().slice(0, 10); }
function hTxt(h, m) { return h + 'h' + (m ? pad(m) : ''); }
// "Hoje, 15h" · "Amanhã, 9h" · "sex, 12/12, 9h"
function quandoTxt(ms, agora) {
  const a = br(agora), q = br(ms), hm = hTxt(q.h, q.m);
  if (q.d === a.d) return 'Hoje, ' + hm;
  if (q.d === maisDias(a.d, 1)) return 'Amanhã, ' + hm;
  const [, mm, dd] = q.d.split('-');
  return SEM[new Date(q.d + 'T12:00:00Z').getUTCDay()] + ', ' + Number(dd) + '/' + Number(mm) + ', ' + hm;
}
// "hoje às 15h" · "amanhã às 9h"
function refazTxt(ms, agora) { const t = quandoTxt(ms, agora); return /^(Hoje|Amanhã), /.test(t) ? t.replace(/^Hoje, /, 'hoje às ').replace(/^Amanhã, /, 'amanhã às ') : t.replace(/, (\d+h\d*)$/, ' às $1'); }
// a próxima rodada do Claude em que a hora está na lista (ms)
function proxima(aj, horas, agora) {
  const min = Number.isInteger(aj.minuto) ? aj.minuto : 0, a = br(agora);
  for (let k = 0; k < 8; k++) {
    const dia = maisDias(a.d, k);
    for (const h of horas) { const t = msDe(dia, pad(h) + ':' + pad(min)); if (t > agora) return t; }
  }
  return agora + 864e5;
}
const TODAS = FREQ_HORAS[2];
function proxRodada(aj, agora) { return proxima(aj, TODAS, agora); }
function proxOlhada(aj, agora) { return aj.olhar ? proxRodada(aj, agora) : proxima(aj, FREQ_HORAS[aj.freq] || FREQ_HORAS[1], agora); }
function minimo(aj, agora) { return proxRodada(aj, agora) + MARGEM; }

// ---------- ajustes (na tabela conteudo, chave "posts") ----------
const AJ_PADRAO = { freq: 1, horario: 0, fixos: '', olhar: '', minuto: null, ultima: '', pasta_ok: 0, metricool_ok: 0, handle: '' };
async function lerAj(env) {
  const r = await env.DB.prepare("SELECT json FROM conteudo WHERE chave = 'posts'").first();
  let d = {}; try { d = r ? JSON.parse(r.json) : {}; } catch (e) { d = {}; }
  const a = Object.assign({}, AJ_PADRAO, d);
  a.freq = [0, 1, 2].includes(a.freq) ? a.freq : 1; a.horario = [0, 1].includes(a.horario) ? a.horario : 0;
  return a;
}
async function salvaAj(env, a) {
  await env.DB.prepare("INSERT INTO conteudo (chave, json, atualizado) VALUES ('posts', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET json = excluded.json, atualizado = excluded.atualizado")
    .bind(JSON.stringify(a)).run();
}

// ---------- o que muda sozinho com o tempo ----------
// agendado no Metricool e a hora passou: publicado. Aprovado mas o Claude não agendou a tempo: volta pra aprovar.
async function atualiza(env) {
  const agora = Date.now(), a = br(agora - 2 * 60e3), lim = a.d + ' ' + pad(a.h) + ':' + pad(a.m);
  await env.DB.batch([
    env.DB.prepare("UPDATE posts SET st = 'publicado', publicado_em = datetime('now'), atualizado = datetime('now') WHERE st = 'agendado' AND tipo != 'storylink' AND enviado = 1 AND tirar = 0 AND (dia || ' ' || hora) <= ?").bind(lim),
    env.DB.prepare("UPDATE posts SET st = 'aprovar', por = NULL, aprovado_em = NULL, erro = 'O horário passou antes do Claude agendar no Metricool. Escolha outro horário e aprove de novo.', atualizado = datetime('now') WHERE st = 'agendado' AND tipo != 'storylink' AND enviado = 0 AND (dia || ' ' || hora) <= ?").bind(lim),
  ]);
}

function quemE(email) { return email === LAYS ? 'Lays' : 'Isabella'; }
function midiaDe(p) { try { const m = JSON.parse(p.midia || '[]'); return Array.isArray(m) ? m : []; } catch (e) { return []; } }
function paraPainel(p) {
  return {
    id: p.id, tipo: p.tipo, pasta: p.pasta || PASTAS[p.tipo], arquivo: p.arquivo, n: p.n || 0, dur: p.dur || '', origem: p.origem || '',
    drive: midiaDe(p).map((x) => x.id).filter(Boolean).slice(0, 10), img: !!p.img,
    legenda: p.legenda || '', link: p.link || '', publi: !!p.publi, colab: p.colab || '', dia: p.dia || '', hora: p.hora || '',
    st: p.st, pedido: p.pedido || '', por: p.por || '', enviado: !!p.enviado, tirar: !!p.tirar, montar: !!p.montar,
    chegou: p.chegou || p.criado, publicado_em: p.publicado_em || '', ig: igOk(p.ig || '') ? p.ig : '', erro: p.erro || '',
  };
}
// a lista curta que vai junto com os dados do painel (Hoje, Agenda e o número no menu)
export async function postsResumo(env) {
  await atualiza(env);
  const mesPassado = maisDias(br(Date.now()).d, -62);
  const r = await env.DB.prepare("SELECT id, tipo, arquivo, origem, dia, hora, st, publi, link FROM posts WHERE st IN ('aprovar', 'ajuste', 'agendado') OR (st = 'publicado' AND dia >= ?) ORDER BY dia, hora LIMIT 400").bind(mesPassado).all();
  return r.results.map((p) => ({ id: p.id, tipo: p.tipo, nome: p.origem ? p.origem.replace(/^gerado no painel · /, '') : p.arquivo, dia: p.dia || '', hora: p.hora || '', st: p.st, publi: !!p.publi }));
}

async function pegaPost(env, id) { return id ? env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first() : null; }
async function muda(env, id, campos) {
  const ks = Object.keys(campos);
  await env.DB.prepare('UPDATE posts SET ' + ks.map((k) => k + ' = ?').join(', ') + ", atualizado = datetime('now') WHERE id = ?").bind(...ks.map((k) => campos[k]), id).run();
  return pegaPost(env, id);
}

// ---------- painel (protegido pelo Cloudflare Access) ----------
export async function apiPostsPainel(request, env, p, email) {
  const eu = quemE(email);
  if (p === '/painel/api/posts' && request.method === 'GET') {
    await atualiza(env);
    const aj = await lerAj(env), agora = Date.now(), a = br(agora);
    const mes = a.d.slice(0, 7), desde = maisDias(a.d, -62);
    const r = await env.DB.prepare("SELECT * FROM posts WHERE st != 'publicado' OR dia >= ? OR publicado_em >= datetime('now', '-62 days') ORDER BY id DESC LIMIT 600").bind(desde).all();
    const rod = proxRodada(aj, agora), olh = proxOlhada(aj, agora);
    return json({
      ok: true, eu, lays: email === LAYS, hoje: a.d, mes, posts: r.results.map(paraPainel),
      ajustes: { freq: aj.freq, horario: aj.horario, fixos: aj.fixos || '', olhar: !!aj.olhar },
      prox: { pasta: quandoTxt(olh, agora), pasta2: refazTxt(olh, agora), refaz: refazTxt(rod, agora), rodada: refazTxt(rod, agora), minimo: minimo(aj, agora), minimoTxt: refazTxt(minimo(aj, agora), agora) },
      conexoes: { pasta: !!aj.pasta_ok, metricool: !!aj.metricool_ok, handle: aj.handle || 'laysmolinari', whatsapp: false, ultima: aj.ultima ? quandoTxt(Date.parse(aj.ultima), agora) : '' },
    });
  }
  const im = /^\/painel\/api\/posts\/(\d+)\/imagem$/.exec(p);
  if (im && request.method === 'GET') {
    const post = await pegaPost(env, Number(im[1]));
    if (!post || !post.img || !env.FOTOS) return json({ ok: false, erro: 'imagem' }, 404);
    const o = await env.FOTOS.get(post.img);
    if (!o) return json({ ok: false, erro: 'imagem' }, 404);
    return new Response(o.body, { headers: { 'content-type': o.httpMetadata && o.httpMetadata.contentType || 'image/png', 'content-disposition': 'attachment; filename="story-' + post.id + '.png"', 'cache-control': 'private, no-store' } });
  }
  if (request.method !== 'POST') return null;
  let d = {};
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'json' }, 400); }
  const aj = await lerAj(env), agora = Date.now();

  if (p === '/painel/api/posts/ajustes') {
    if ([0, 1, 2].includes(d.freq)) aj.freq = d.freq;
    if ([0, 1].includes(d.horario)) aj.horario = d.horario;
    if (typeof d.fixos === 'string') aj.fixos = tx(d.fixos, 80);
    await salvaAj(env, aj);
    const olh = proxOlhada(aj, agora);
    return json({ ok: true, ajustes: { freq: aj.freq, horario: aj.horario, fixos: aj.fixos }, prox: { pasta: quandoTxt(olh, agora), pasta2: refazTxt(olh, agora) } });
  }
  if (p === '/painel/api/posts/olhar') {
    aj.olhar = new Date().toISOString(); await salvaAj(env, aj);
    const olh = proxOlhada(aj, agora);
    return json({ ok: true, quando: refazTxt(proxRodada(aj, agora), agora), prox: { pasta: quandoTxt(olh, agora), pasta2: refazTxt(olh, agora) } });
  }
  if (p !== '/painel/api/posts/acao') return null;

  const post = await pegaPost(env, Number(d.id) || 0);
  if (!post) return json({ ok: false, erro: 'post' }, 404);
  const fora = () => json({ ok: false, erro: 'situacao', st: post.st }, 409);
  const devolve = (x, extra) => json(Object.assign({ ok: true, post: paraPainel(x) }, extra || {}));
  // aprovar: confere quem pode e se dá tempo de o Claude agendar no Metricool
  const aprova = async (campos) => {
    if (post.publi && email !== LAYS) return json({ ok: false, erro: 'publi' }, 403);
    if (!diaOk(post.dia) || !horaOk(post.hora)) return json({ ok: false, erro: 'data' }, 422);
    const t = msDe(post.dia, post.hora);
    if (post.tipo === 'storylink') { if (post.dia < br(agora).d) return json({ ok: false, erro: 'passou' }, 422); }
    else if (t < minimo(aj, agora)) return json({ ok: false, erro: 'cedo', minimo: refazTxt(minimo(aj, agora), agora) }, 422);
    const x = await muda(env, post.id, Object.assign({ st: 'agendado', por: eu, aprovado_em: agoraU(), erro: null, enviado: 0, tirar: 0, pedido: null }, campos || {}));
    return devolve(x, { quando: quandoTxt(t, agora), rodada: refazTxt(proxRodada(aj, agora), agora) });
  };
  // tirar da agenda: se já está no Metricool, o Claude tira na próxima rodada
  const desagenda = async () => {
    const no = !!post.enviado || !!post.tirar, t = msDe(post.dia, post.hora), rod = proxRodada(aj, agora);
    const x = await muda(env, post.id, { st: 'aprovar', por: null, aprovado_em: null, tirar: no && post.tipo !== 'storylink' ? 1 : 0 });
    return devolve(x, { perto: no && post.tipo !== 'storylink' && t <= rod + 5 * 60e3, rodada: refazTxt(rod, agora) });
  };

  switch (d.acao) {
    case 'aprovar':
      if (post.st !== 'aprovar') return fora();
      return aprova();
    case 'recusar':
      if (post.st !== 'aprovar') return fora();
      return devolve(await muda(env, post.id, { st: 'recusado', erro: null }));
    case 'editar': {
      if (post.st !== 'aprovar') return fora();
      const dia = diaOk(d.dia) ? d.dia : post.dia, hora = horaOk(d.hora) ? d.hora : post.hora;
      const semLeg = post.tipo === 'story' || post.tipo === 'storylink';
      const legenda = semLeg ? post.legenda : txLongo(d.legenda, 2200);
      return devolve(await muda(env, post.id, { legenda, dia, hora, erro: null }));
    }
    case 'ajuste': {
      if (post.st !== 'aprovar') return fora();
      const pedido = txLongo(d.pedido, 500);
      if (!pedido) return json({ ok: false, erro: 'pedido' }, 422);
      return devolve(await muda(env, post.id, { st: 'ajuste', pedido, erro: null }), { refaz: refazTxt(proxRodada(aj, agora), agora) });
    }
    case 'cancelar_ajuste':
      if (post.st !== 'ajuste') return fora();
      return devolve(await muda(env, post.id, { st: 'aprovar', pedido: null }));
    case 'tirar':
      if (post.st !== 'agendado') return fora();
      return desagenda();
    case 'postei':
      if (post.st !== 'agendado' || post.tipo !== 'storylink') return fora();
      return devolve(await muda(env, post.id, { st: 'publicado', publicado_em: agoraU() }));
    case 'montar':
      if (post.st === 'recusado') return devolve(await muda(env, post.id, { st: 'aprovar' }));
      if (post.st !== 'pasta') return fora();
      return devolve(await muda(env, post.id, { montar: 1 }), { rodada: refazTxt(proxRodada(aj, agora), agora) });
    case 'desfazer': {
      // volta o que acabou de fazer: só os caminhos de volta que fazem sentido
      const para = d.para;
      if (post.st === 'agendado' && para === 'aprovar') return desagenda();
      if (post.st === 'recusado' && para === 'aprovar') return devolve(await muda(env, post.id, { st: 'aprovar' }));
      if (post.st === 'aprovar' && para === 'recusado') return devolve(await muda(env, post.id, { st: 'recusado' }));
      if (post.st === 'publicado' && para === 'agendado' && post.tipo === 'storylink') return devolve(await muda(env, post.id, { st: 'agendado', publicado_em: null }));
      if (post.st === 'aprovar' && para === 'agendado') {
        // desfazer o "Tirar da agenda": se o Claude ainda não tirou do Metricool, fica como estava
        if (post.tirar && post.enviado) {
          if (post.publi && email !== LAYS) return json({ ok: false, erro: 'publi' }, 403);
          return devolve(await muda(env, post.id, { st: 'agendado', por: d.por === 'Lays' || d.por === 'Isabella' ? d.por : eu, aprovado_em: agoraU(), tirar: 0 }));
        }
        return aprova(d.por === 'Lays' || d.por === 'Isabella' ? { por: d.por } : null);
      }
      return fora();
    }
  }
  return json({ ok: false, erro: 'acao' }, 400);
}

// ---------- bastidor: o Claude, na tarefa agendada (chave BASTIDOR_TOKEN) ----------
async function confereChave(request, env) {
  const t = String(env.BASTIDOR_TOKEN || '');
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  if (!t || t.length < 24 || !m) return false;
  const a = new TextEncoder().encode(m[1].trim()), b = new TextEncoder().encode(t);
  if (a.length !== b.length) return false;
  let dif = 0; for (let i = 0; i < a.length; i++) dif |= a[i] ^ b[i];
  return dif === 0;
}
function midiaLimpa(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).map((x) => ({ id: tx(x && x.id, 200), nome: tx(x && x.nome, 200), mime: tx(x && x.mime, 80) })).filter((x) => x.id);
}
const resumoBastidor = (p) => ({ id: p.id, chave: p.chave, tipo: p.tipo, pasta: p.pasta, arquivo: p.arquivo, midia: midiaDe(p), legenda: p.legenda || '', link: p.link || '', publi: !!p.publi, colab: p.colab || '', dia: p.dia || '', hora: p.hora || '', pedido: p.pedido || '', metricool: p.metricool || '' });

export async function apiBastidor(request, env, url) {
  if (!env.BASTIDOR_TOKEN) return json({ ok: false, erro: 'sem chave no site' }, 503);
  if (!(await confereChave(request, env))) return json({ ok: false, erro: 'chave' }, 401);
  if (url.pathname.replace(/\/+$/, '') !== '/bastidor/api/posts') return json({ ok: false, erro: 'rota' }, 404);
  await atualiza(env);
  const aj = await lerAj(env), agora = Date.now(), a = br(agora);

  // o que fazer nesta rodada
  if (request.method === 'GET') {
    if (a.h >= RODADA_INI && a.h <= RODADA_FIM && aj.minuto !== a.m && url.searchParams.get('teste') !== '1') { aj.minuto = a.m; await salvaAj(env, aj); }
    const olhar = !!aj.olhar || (FREQ_HORAS[aj.freq] || []).includes(a.h);
    const [todos, montar, refazer, agendar, tirar, ocupados] = await env.DB.batch([
      env.DB.prepare('SELECT chave FROM posts WHERE chave IS NOT NULL'),
      env.DB.prepare("SELECT * FROM posts WHERE st = 'pasta' AND montar = 1 ORDER BY id"),
      env.DB.prepare("SELECT * FROM posts WHERE st = 'ajuste' ORDER BY id"),
      env.DB.prepare("SELECT * FROM posts WHERE st = 'agendado' AND enviado = 0 AND tipo != 'storylink' ORDER BY dia, hora"),
      env.DB.prepare("SELECT * FROM posts WHERE tirar = 1 AND metricool IS NOT NULL ORDER BY id"),
      env.DB.prepare("SELECT dia, hora, tipo FROM posts WHERE st IN ('aprovar', 'ajuste', 'agendado') AND dia >= ? ORDER BY dia, hora").bind(a.d),
    ]);
    return json({
      ok: true, agora: a.d + 'T' + pad(a.h) + ':' + pad(a.m), olhar_pasta: olhar,
      ajustes: { frequencia: ['1× por dia, às 9h', '2× por dia, 9h e 15h', 'De hora em hora, 8h às 20h'][aj.freq], horario: aj.horario === 1 ? 'fixos' : 'melhor', fixos: aj.fixos || '' },
      sugerir_a_partir_de: (() => { const m = br(minimo(aj, agora) + 40 * 60e3); return m.d + 'T' + pad(m.h) + ':' + pad(m.m); })(),
      conhecidos: todos.results.map((x) => x.chave),
      montar: montar.results.map(resumoBastidor), refazer: refazer.results.map(resumoBastidor),
      agendar: agendar.results.map(resumoBastidor), tirar: tirar.results.map((p) => ({ id: p.id, metricool: p.metricool, arquivo: p.arquivo })),
      ocupados: ocupados.results,
    });
  }
  if (request.method !== 'POST') return json({ ok: false, erro: 'método' }, 405);
  if (Number(request.headers.get('content-length') || 0) > 200000) return json({ ok: false, erro: 'grande' }, 413);
  let d = {};
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'json' }, 400); }
  const post = d.id ? await pegaPost(env, Number(d.id) || 0) : null;
  const ok = (x) => json({ ok: true, post: x ? resumoBastidor(x) : undefined });

  switch (d.acao) {
    case 'rodada': {
      aj.ultima = new Date().toISOString();
      if (typeof d.pasta_ok === 'boolean') aj.pasta_ok = d.pasta_ok ? 1 : 0;
      if (typeof d.metricool_ok === 'boolean') aj.metricool_ok = d.metricool_ok ? 1 : 0;
      if (typeof d.handle === 'string' && d.handle.trim()) aj.handle = tx(d.handle, 40).replace(/^@/, '');
      if (d.olhou === true) aj.olhar = '';
      await salvaAj(env, aj);
      return json({ ok: true });
    }
    case 'novo': {
      // um arquivo (ou uma pasta de carrossel) que chegou: vira post "Para aprovar", ou fica "Na pasta" se não deu pra montar
      const tipo = TIPOS.includes(d.tipo) ? d.tipo : null, chave = tx(d.chave, 200), arquivo = tx(d.arquivo, 200);
      if (!tipo || !chave || !arquivo) return json({ ok: false, erro: 'campos' }, 422);
      const st = d.st === 'pasta' ? 'pasta' : 'aprovar';
      const dia = diaOk(d.dia) ? d.dia : null, hora = horaOk(d.hora) ? d.hora : null;
      if (st === 'aprovar' && (!dia || !hora)) return json({ ok: false, erro: 'data' }, 422);
      const link = linkOk(d.link || '') ? d.link.trim() : null;
      if (tipo === 'storylink' && st === 'aprovar' && !link) return json({ ok: false, erro: 'link' }, 422);
      const campos = {
        tipo, pasta: PASTAS[tipo], arquivo, midia: JSON.stringify(midiaLimpa(d.midia)), n: tipo === 'carrossel' ? Math.max(0, Math.min(20, Number(d.n) || midiaLimpa(d.midia).length)) : null,
        dur: tx(d.dur, 10) || null, legenda: tipo === 'story' || tipo === 'storylink' ? '' : txLongo(d.legenda, 2200), link, publi: d.publi ? 1 : 0, colab: tx(d.colab, 80) || null,
        dia, hora, st, montar: 0, erro: null,
      };
      const ja = await env.DB.prepare('SELECT * FROM posts WHERE chave = ?').bind(chave).first();
      if (ja) {
        if (ja.st !== 'pasta') return json({ ok: false, erro: 'existe', id: ja.id, st: ja.st }, 409);
        return ok(await muda(env, ja.id, campos));
      }
      const ks = Object.keys(campos);
      const r = await env.DB.prepare('INSERT INTO posts (chave, chegou, ' + ks.join(', ') + ") VALUES (?, datetime('now'), " + ks.map(() => '?').join(', ') + ')').bind(chave, ...ks.map((k) => campos[k])).run();
      return ok(await pegaPost(env, r.meta.last_row_id));
    }
    case 'refeito': {
      if (!post || post.st !== 'ajuste') return json({ ok: false, erro: 'situacao' }, 409);
      const campos = { st: 'aprovar', pedido: null, erro: null };
      if (typeof d.legenda === 'string' && post.tipo !== 'story' && post.tipo !== 'storylink') campos.legenda = txLongo(d.legenda, 2200);
      if (diaOk(d.dia)) campos.dia = d.dia;
      if (horaOk(d.hora)) campos.hora = d.hora;
      return ok(await muda(env, post.id, campos));
    }
    case 'agendado': {
      if (!post || post.st !== 'agendado') return json({ ok: false, erro: 'situacao' }, 409);
      const mid = tx(String(d.metricool == null ? '' : d.metricool), 80);
      if (!mid) return json({ ok: false, erro: 'metricool' }, 422);
      return ok(await muda(env, post.id, { enviado: 1, tirar: 0, metricool: mid, erro: null }));
    }
    case 'tirado': {
      if (!post) return json({ ok: false, erro: 'post' }, 404);
      return ok(await muda(env, post.id, { enviado: 0, tirar: 0 }));
    }
    case 'publicado': {
      if (!post || post.st !== 'agendado') return json({ ok: false, erro: 'situacao' }, 409);
      return ok(await muda(env, post.id, { st: 'publicado', publicado_em: agoraU(), ig: igOk(d.ig || '') ? d.ig.trim() : null }));
    }
    case 'erro': {
      // o que deu errado aparece no cartão; se ainda não estava no Metricool, volta pra aprovar
      if (!post) return json({ ok: false, erro: 'post' }, 404);
      const erro = tx(d.erro, 300) || 'O Claude não conseguiu agendar este post.';
      const campos = { erro };
      if (post.st === 'agendado' && !post.enviado) Object.assign(campos, { st: 'aprovar', por: null, aprovado_em: null });
      if (post.st === 'ajuste') Object.assign(campos, { st: 'aprovar' });
      return ok(await muda(env, post.id, campos));
    }
  }
  return json({ ok: false, erro: 'acao' }, 400);
}
