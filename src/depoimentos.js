// Notas da aula e depoimentos. A aluna manda pela Minha área (depois da aula) ou a Lays cola um que veio pelo WhatsApp.
// Só a Lays aprova o que vai pro site, e só com o nome autorizado. No site aparecem até 3 ("Quem já fez").

export const TABELAS_DEPO = [
  `CREATE TABLE IF NOT EXISTS notas_aula (
     conta_id INTEGER NOT NULL, turma_cod TEXT NOT NULL, nota INTEGER NOT NULL, texto TEXT,
     criado TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (conta_id, turma_cod))`,
  `CREATE TABLE IF NOT EXISTS depoimentos (
     id INTEGER PRIMARY KEY AUTOINCREMENT, criado TEXT NOT NULL DEFAULT (datetime('now')),
     origem TEXT NOT NULL, conta_id INTEGER, turma_cod TEXT, nome TEXT NOT NULL, turma_txt TEXT, texto TEXT NOT NULL,
     aut_nome INTEGER NOT NULL DEFAULT 0, aut_foto INTEGER NOT NULL DEFAULT 0, foto TEXT,
     status TEXT NOT NULL DEFAULT 'pra_aprovar', ordem INTEGER NOT NULL DEFAULT 0, aprovado TEXT)`,
];
export const MAX_SITE = 3;
export const STATUS_DEPO = ['pra_aprovar', 'site', 'guardado'];

// os 3 primeiros depoimentos de verdade, aprovados por ela em 04/12 (registro de decisões)
const SEMENTE = [
  { nome: 'Tamires C.', turma: 'Turma', foto: '/depo/tamires.jpg', texto: 'Passar esse momento entre amigas foi leve e muito divertido. A grande diferença pra mim foi o preparo da pele: faz diferença na durabilidade e no resultado final. E o autoconhecimento: entender os pontos fortes e valorizá-los faz toda diferença! Obrigada pela dedicação e paciência.' },
  { nome: 'Gabriela O.', turma: 'Turma', foto: '/depo/gabriela.jpg', texto: 'O curso com a Lays foi incrível! Eu já tinha noção de make pelo YouTube, mas a técnica e o direcionamento mudaram tudo. Minha maquiagem mudou da água pro vinho: hoje sei de verdade o que funciona pro meu rosto. Curso completo, faria mais 20 vezes!' },
  { nome: 'Isabella M.', turma: 'Aula particular', foto: '/depo/isabella.jpg', texto: 'Eu não sabia me maquiar e não entendia nada. Tinha alguns produtos e não sabia usar. Na aula particular, a Lays me ensinou tudo com o que eu já tinha e me ajudou a fazer a make do jeito que eu gosto. Depois, fiz a minha maquiagem pra um casamento.' },
];
// roda uma vez só no banco (a marca fica na tabela conteudo); se a Lays apagar, não volta
export async function semeiaDepoimentos(db) {
  const r = await db.prepare("INSERT OR IGNORE INTO conteudo (chave, json) VALUES ('depo_semente', '1')").run();
  if (!r.meta || !r.meta.changes) return;
  await db.batch(SEMENTE.map((d, i) => db.prepare(`INSERT INTO depoimentos (origem, nome, turma_txt, texto, aut_nome, aut_foto, foto, status, ordem, aprovado)
    VALUES ('painel', ?, ?, ?, 1, 1, ?, 'site', ?, datetime('now'))`).bind(d.nome, d.turma, d.texto, d.foto, i)));
}

const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
// "Beatriz Moura Silva" -> "Beatriz S."
export function nomeSite(nome) {
  const p = tx(nome, 80).split(' ').filter(Boolean);
  if (!p.length) return '';
  const pri = p[0].charAt(0).toUpperCase() + p[0].slice(1).toLowerCase();
  return p.length > 1 ? pri + ' ' + p[p.length - 1].charAt(0).toUpperCase() + '.' : pri;
}
const fotoOk = (u) => (typeof u === 'string' && /^\/(img\/[a-z0-9]{8,32}|depo\/[a-z0-9-]{2,40})\.jpg$/.test(u) ? u : '');

// o que o site mostra em "Quem já fez"
export async function depoimentosDoSite(env) {
  const r = await env.DB.prepare(`SELECT nome, turma_txt, texto, aut_foto, foto FROM depoimentos WHERE status = 'site' AND aut_nome = 1 ORDER BY ordem, id LIMIT ${MAX_SITE}`).all();
  return r.results.map((d) => ({ nome: d.nome, turma: d.turma_txt || '', texto: d.texto, foto: d.aut_foto && d.foto ? d.foto : '' }));
}

// ---------- painel ----------
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export async function dadosDepoPainel(env) {
  const [d, n] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM depoimentos ORDER BY ordem, id DESC LIMIT 300'),
    env.DB.prepare(`SELECT n.turma_cod, n.nota, n.texto, n.criado, COALESCE(c.nome, c.email) AS nome FROM notas_aula n LEFT JOIN contas c ON c.id = n.conta_id ORDER BY n.criado DESC LIMIT 1000`),
  ]);
  return { depoimentos: d.results, notasAula: n.results };
}
export async function apiDepoPainel(request, env, p) {
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'formato' }, 400); }
  const id = Number(d.id);
  if (p === '/painel/api/depoimento') {
    const nome = tx(d.nome, 40), texto = tx(d.texto, 300), turma = tx(d.turma_txt, 60);
    if (nome.length < 2 || texto.length < 10) return json({ ok: false, erro: 'dados' }, 422);
    const autNome = d.aut_nome ? 1 : 0, autFoto = d.aut_foto ? 1 : 0, foto = autFoto ? fotoOk(d.foto) : '';
    if (Number.isInteger(id) && id > 0) {
      const atual = await env.DB.prepare('SELECT status FROM depoimentos WHERE id = ?').bind(id).first();
      if (!atual) return json({ ok: false, erro: 'depoimento' }, 404);
      // sem o nome autorizado, não pode ficar no site
      const status = atual.status === 'site' && !autNome ? 'guardado' : atual.status;
      await env.DB.prepare('UPDATE depoimentos SET nome = ?, turma_txt = ?, texto = ?, aut_nome = ?, aut_foto = ?, foto = ?, status = ? WHERE id = ?').bind(nome, turma, texto, autNome, autFoto, foto || null, status, id).run();
      return json({ ok: true });
    }
    await env.DB.prepare("INSERT INTO depoimentos (origem, nome, turma_txt, texto, aut_nome, aut_foto, foto, status) VALUES ('painel', ?, ?, ?, ?, ?, ?, 'pra_aprovar')").bind(nome, turma, texto, autNome, autFoto, foto || null).run();
    return json({ ok: true });
  }
  if (p === '/painel/api/depoimento/status') {
    if (!STATUS_DEPO.includes(d.status)) return json({ ok: false, erro: 'dados' }, 422);
    const atual = await env.DB.prepare('SELECT * FROM depoimentos WHERE id = ?').bind(id).first();
    if (!atual) return json({ ok: false, erro: 'depoimento' }, 404);
    if (d.status === 'site') {
      if (!atual.aut_nome) return json({ ok: false, erro: 'sem_nome' }, 422);
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM depoimentos WHERE status = 'site' AND id != ?").bind(id).first();
      if (n.n >= MAX_SITE) return json({ ok: false, erro: 'cheio' }, 422);
      const mx = await env.DB.prepare("SELECT COALESCE(MAX(ordem), -1) + 1 AS o FROM depoimentos WHERE status = 'site'").first();
      await env.DB.prepare("UPDATE depoimentos SET status = 'site', ordem = ?, aprovado = COALESCE(aprovado, datetime('now')) WHERE id = ?").bind(mx.o, id).run();
    } else await env.DB.prepare('UPDATE depoimentos SET status = ? WHERE id = ?').bind(d.status, id).run();
    return json({ ok: true });
  }
  if (p === '/painel/api/depoimento/ordem') {
    const ids = (Array.isArray(d.ids) ? d.ids : []).map(Number).filter((x) => Number.isInteger(x)).slice(0, 20);
    if (ids.length) await env.DB.batch(ids.map((x, i) => env.DB.prepare('UPDATE depoimentos SET ordem = ? WHERE id = ?').bind(i, x)));
    return json({ ok: true });
  }
  if (p === '/painel/api/depoimento/excluir') {
    await env.DB.prepare('DELETE FROM depoimentos WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  return null;
}
