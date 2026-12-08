// Financeiro do painel (canvas aprovado em 30/11 e 02/12; montado em 07/12).
// Lançamentos, cartões de crédito, estoque pra revender e kit de brinde.
// Valores em centavos; datas AAAA-MM-DD (horário de Goiânia).
// As turmas e as alunas vêm das tabelas turmas e pedidos (pedido "Confirmado" = aluna; pago = 1 = pagou).
import { hojeBR } from './turma.js';

export const TABELAS_FIN = [
  `CREATE TABLE IF NOT EXISTS fin_lanc (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     tipo TEXT NOT NULL, cat TEXT NOT NULL, descr TEXT NOT NULL, valor INTEGER NOT NULL,
     d TEXT NOT NULL, dc TEXT, dv TEXT, vence TEXT, st TEXT NOT NULL,
     inv INTEGER NOT NULL DEFAULT 0, forma TEXT, cartao_id INTEGER, grupo TEXT, parc TEXT,
     turma_cod TEXT, prod_id INTEGER, qtd INTEGER, custo_un INTEGER, quem TEXT, foto TEXT, evento_id INTEGER)`,
  `CREATE TABLE IF NOT EXISTS fin_cartoes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     nome TEXT NOT NULL, fecha INTEGER NOT NULL, vence INTEGER NOT NULL, excluido INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS fin_produtos (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     nome TEXT NOT NULL, marca TEXT, qtd INTEGER NOT NULL DEFAULT 0, min INTEGER NOT NULL DEFAULT 0,
     custo INTEGER NOT NULL, venda INTEGER NOT NULL, foto TEXT, excluido INTEGER NOT NULL DEFAULT 0)`,
];
// cada turma diz se leva o kit de brinde (o custo do kit entra na conta dela)
export const MIGRACOES_FIN = ['ALTER TABLE turmas ADD COLUMN kit INTEGER NOT NULL DEFAULT 1'];

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const cent = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n <= 1e9 ? n : 0; };
const inteiro = (v, a, b) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= a && n <= b ? n : null; };
const dataOk = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const fotoOk = (f) => (typeof f === 'string' && /^[a-f0-9]{20}$/.test(f) ? f : null);
const ultimoDia = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
const dia = (a, m, d) => a + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(d, ultimoDia(a, m))).padStart(2, '0');
const ddmm = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);

// Em qual fatura cai uma compra: antes do dia de fechamento, na fatura do mês; no dia ou depois, na do mês seguinte.
// Vence no dia de vencimento do mês da fatura (ou do mês seguinte, quando o vencimento vem antes do fechamento).
export function faturaDe(d, k) {
  const [a, m, dd] = d.split('-').map(Number);
  let fa = a, fm = dd < k.fecha ? m : m + 1;
  if (fm > 12) { fm -= 12; fa += 1; }
  let va = fa, vm = k.vence > k.fecha ? fm : fm + 1;
  if (vm > 12) { vm -= 12; va += 1; }
  return dia(va, vm, k.vence);
}
const maisMeses = (d, n, diaVence) => { let [a, m] = d.split('-').map(Number); m += n; while (m > 12) { m -= 12; a += 1; } return dia(a, m, diaVence); };
// divide em parcelas sem perder centavo (os centavos que sobram vão nas primeiras)
const partes = (v, n) => { const b = Math.floor(v / n), r = v - b * n; return Array.from({ length: n }, (_, k) => b + (k < r ? 1 : 0)); };
const novoGrupo = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const CATS_SAI = ['comida', 'local', 'material', 'kit', 'maquiagem', 'equipamento', 'estudo', 'divulgacao', 'ferramentas', 'outros'];
const CATS_ENT = ['turma', 'aula particular', 'publi', 'outros'];
const PARCELAS = [1, 2, 3, 4, 5, 6, 10];

const COLS = ['tipo', 'cat', 'descr', 'valor', 'd', 'dc', 'dv', 'st', 'inv', 'forma', 'cartao_id', 'grupo', 'parc', 'turma_cod', 'prod_id', 'qtd', 'custo_un', 'quem', 'foto', 'evento_id'];
export const insereLanc = (env, l) => env.DB.prepare('INSERT INTO fin_lanc (' + COLS.join(', ') + ') VALUES (' + COLS.map(() => '?').join(', ') + ')')
  .bind(...COLS.map((c) => (l[c] === undefined ? null : l[c])));

// as linhas de uma saída: à vista (sai hoje do caixa), no cartão (uma parcela por fatura) ou pra pagar numa data
async function linhasSaida(env, base, dataCompra, d) {
  if (base.forma === 'cartao') {
    const k = await env.DB.prepare('SELECT id, fecha, vence FROM fin_cartoes WHERE id = ? AND excluido = 0').bind(Number(d.cartao_id) || 0).first();
    if (!k) return { erro: 'cartao' };
    const n = PARCELAS.includes(Number(d.parcelas)) ? Number(d.parcelas) : 1;
    const f1 = faturaDe(dataCompra, k), g = novoGrupo();
    return { linhas: partes(base.valor, n).map((v, i) => Object.assign({}, base, { valor: v, d: i === 0 ? f1 : maisMeses(f1, i, k.vence), st: 'aberto', cartao_id: k.id, grupo: g, parc: n > 1 ? (i + 1) + '/' + n : null })) };
  }
  if (base.forma === 'depois') {
    if (!dataOk(d.venc)) return { erro: 'venc' };
    return { linhas: [Object.assign({}, base, { d: d.venc, st: 'aberto' })] };
  }
  return { linhas: [Object.assign({}, base, { d: dataCompra, st: 'pago' })] };
}

async function lerKit(env) {
  const r = await env.DB.prepare("SELECT json FROM conteudo WHERE chave = 'fin_kit'").first();
  try { const d = r ? JSON.parse(r.json) : []; return Array.isArray(d) ? d : []; } catch (e) { return []; }
}
async function turmaValida(env, cod) {
  if (!cod) return null;
  const t = await env.DB.prepare('SELECT cod, data FROM turmas WHERE cod = ?').bind(String(cod).slice(0, 20)).first();
  return t || null;
}

export async function apiFin(request, env, p) {
  const hoje = hojeBR();
  if (p === '/painel/api/fin' && request.method === 'GET') {
    const [l, k, pr] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM fin_lanc ORDER BY d DESC, id DESC LIMIT 5000'),
      env.DB.prepare('SELECT id, nome, fecha, vence, excluido FROM fin_cartoes ORDER BY id'),
      env.DB.prepare('SELECT * FROM fin_produtos WHERE excluido = 0 ORDER BY nome COLLATE NOCASE'),
    ]);
    return json({ ok: true, hoje, lancs: l.results, cartoes: k.results, produtos: pr.results, kit: await lerKit(env) });
  }
  // fotos do financeiro (comprovantes e produtos): ficam fechadas, só o painel abre
  const fm = /^\/painel\/api\/fin\/foto\/([a-f0-9]{20})$/.exec(p);
  if (fm && request.method === 'GET') {
    if (!env.FOTOS) return json({ ok: false }, 503);
    const o = await env.FOTOS.get('fin/' + fm[1] + '.jpg');
    if (!o) return json({ ok: false, erro: 'foto' }, 404);
    return new Response(o.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } });
  }
  if (request.method !== 'POST') return null;
  if (p === '/painel/api/fin/foto') {
    if (!env.FOTOS) return json({ ok: false, erro: 'sem_r2' }, 503);
    const buf = await request.arrayBuffer();
    const u = new Uint8Array(buf, 0, Math.min(3, buf.byteLength));
    if (buf.byteLength < 2000 || buf.byteLength > 2.5e6 || u[0] !== 0xff || u[1] !== 0xd8) return json({ ok: false, erro: 'foto' }, 422);
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await env.FOTOS.put('fin/' + id + '.jpg', buf, { httpMetadata: { contentType: 'image/jpeg' } });
    return json({ ok: true, id });
  }
  let d = {};
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'json' }, 400); }

  // ---------- novo lançamento (+ Lançamento, + Gasto) ----------
  if (p === '/painel/api/fin/lanc') {
    const tipo = d.tipo === 'entrada' ? 'entrada' : 'saida';
    const valor = cent(d.valor), descr = tx(d.descr, 120), data = dataOk(d.data) ? d.data : hoje, foto = fotoOk(d.foto);
    if (!valor || !descr) return json({ ok: false, erro: 'campos' }, 422);
    let cat = tx(d.cat, 30);
    if (tipo === 'entrada') {
      if (!CATS_ENT.includes(cat)) cat = 'outros';
      const recebido = d.recebido !== false;
      if (!recebido && !dataOk(d.venc)) return json({ ok: false, erro: 'venc' }, 422);
      await insereLanc(env, { tipo, cat, descr, valor, d: recebido ? data : d.venc, dc: data, st: recebido ? 'pago' : 'aberto', inv: 0, forma: recebido ? 'recebido' : 'depois', quem: tx(d.quem, 60) || null, foto }).run();
      return json({ ok: true, d: recebido ? data : d.venc });
    }
    if (!CATS_SAI.includes(cat)) cat = 'outros';
    if (cat === 'kit') cat = 'outros'; // o kit de cada turma já entra pela calculadora
    const t = await turmaValida(env, d.turma_cod);
    const forma = ['avista', 'cartao', 'depois'].includes(d.forma) ? d.forma : 'avista';
    const r = await linhasSaida(env, { tipo, cat, descr, valor, dc: data, inv: d.inv ? 1 : 0, forma, turma_cod: t ? t.cod : null, foto }, data, d);
    if (r.erro) return json({ ok: false, erro: r.erro }, 422);
    await env.DB.batch(r.linhas.map((l) => insereLanc(env, l)));
    return json({ ok: true, n: r.linhas.length, d: r.linhas[0].d });
  }

  // ---------- Recebi, Paguei, Desfazer e tirar um lançamento ----------
  if (p === '/painel/api/fin/acao') {
    const ids = (Array.isArray(d.ids) ? d.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
    if (!ids.length) return json({ ok: false, erro: 'ids' }, 422);
    const q = ids.map(() => '?').join(', ');
    if (d.acao === 'recebi' || d.acao === 'paguei') {
      // guarda o vencimento pra poder desfazer; o dinheiro conta no dia em que entrou ou saiu
      const r = await env.DB.prepare(`UPDATE fin_lanc SET st = 'pago', vence = d, d = ? WHERE st = 'aberto' AND tipo = ? AND id IN (${q})`)
        .bind(hoje, d.acao === 'recebi' ? 'entrada' : 'saida', ...ids).run();
      return json({ ok: true, n: r.meta.changes });
    }
    if (d.acao === 'desfazer') {
      const r = await env.DB.prepare(`UPDATE fin_lanc SET st = 'aberto', d = vence, vence = NULL WHERE st = 'pago' AND vence IS NOT NULL AND id IN (${q})`).bind(...ids).run();
      return json({ ok: true, n: r.meta.changes });
    }
    if (d.acao === 'apagar') {
      // apagar um lançamento (pedido dela em 08/12): as parcelas da mesma compra saem juntas;
      // venda apagada devolve o produto pro estoque; compra apagada tira as unidades (e desfaz o custo médio)
      const ls = (await env.DB.prepare(`SELECT * FROM fin_lanc WHERE id IN (${q})`).bind(...ids).all()).results;
      if (!ls.length) return json({ ok: false, erro: 'lanc' }, 404);
      const grupos = [...new Set(ls.map((l) => l.grupo).filter(Boolean))];
      const todas = new Map(ls.map((l) => [l.id, l]));
      if (grupos.length) {
        const g = await env.DB.prepare(`SELECT * FROM fin_lanc WHERE grupo IN (${grupos.map(() => '?').join(', ')})`).bind(...grupos).all();
        g.results.forEach((l) => todas.set(l.id, l));
      }
      const lista = [...todas.values()], estoque = [], vistos = new Set();
      for (const l of lista) {
        if (!l.prod_id || !l.qtd) continue;
        const k = l.grupo || 'L' + l.id;
        if (vistos.has(k)) continue;
        vistos.add(k);
        if (l.cat === 'venda') {
          // volta pelo custo que tinha quando saiu, pra o custo médio não mudar à toa
          const cv = l.custo_un || 0;
          estoque.push(env.DB.prepare('UPDATE fin_produtos SET custo = CASE WHEN qtd + ? > 0 AND ? > 0 THEN CAST(ROUND((qtd * custo + ? * ?) * 1.0 / (qtd + ?)) AS INTEGER) ELSE custo END, qtd = qtd + ? WHERE id = ?')
            .bind(l.qtd, cv, l.qtd, cv, l.qtd, l.qtd, l.prod_id));
        }
        else if (l.cat === 'estoque') {
          const cu = l.custo_un || 0;
          estoque.push(env.DB.prepare('UPDATE fin_produtos SET custo = CASE WHEN qtd - ? > 0 AND qtd * custo - ? * ? > 0 THEN CAST(ROUND((qtd * custo - ? * ?) * 1.0 / (qtd - ?)) AS INTEGER) ELSE custo END, qtd = MAX(0, qtd - ?) WHERE id = ?')
            .bind(l.qtd, l.qtd, cu, l.qtd, cu, l.qtd, l.qtd, l.prod_id));
        }
      }
      const todosIds = lista.map((l) => l.id);
      await env.DB.batch(estoque.concat([env.DB.prepare(`DELETE FROM fin_lanc WHERE id IN (${todosIds.map(() => '?').join(', ')})`).bind(...todosIds)]));
      const fotos = [...new Set(lista.map((l) => l.foto).filter(Boolean))].map((f) => 'fin/' + f + '.jpg');
      if (fotos.length && env.FOTOS) { try { await env.FOTOS.delete(fotos); } catch (e) { /* a foto fica órfã, sem link */ } }
      return json({ ok: true, n: todosIds.length });
    }
    return json({ ok: false, erro: 'acao' }, 422);
  }

  // ---------- cartões de crédito ----------
  if (p === '/painel/api/fin/cartao') {
    const nome = tx(d.nome, 40), fecha = inteiro(d.fecha, 1, 31), vence = inteiro(d.vence, 1, 31);
    if (!nome || !fecha || !vence) return json({ ok: false, erro: 'campos' }, 422);
    if (d.id) {
      const r = await env.DB.prepare('UPDATE fin_cartoes SET nome = ?, fecha = ?, vence = ? WHERE id = ? AND excluido = 0').bind(nome, fecha, vence, Number(d.id) || 0).run();
      if (!r.meta.changes) return json({ ok: false, erro: 'cartao' }, 404);
    } else {
      await env.DB.prepare('INSERT INTO fin_cartoes (nome, fecha, vence) VALUES (?, ?, ?)').bind(nome, fecha, vence).run();
    }
    return json({ ok: true });
  }
  if (p === '/painel/api/fin/cartao/excluir') {
    // as faturas abertas dele continuam em "a pagar"
    await env.DB.prepare('UPDATE fin_cartoes SET excluido = 1 WHERE id = ?').bind(Number(d.id) || 0).run();
    return json({ ok: true });
  }

  // ---------- estoque: produto novo, venda e reposição ----------
  if (p === '/painel/api/fin/produto') {
    const nome = tx(d.nome, 60), marca = tx(d.marca, 60), custo = cent(d.custo), venda = cent(d.venda);
    const qtd = inteiro(d.qtd, 0, 100000) || 0, min = inteiro(d.min, 0, 100000) || 0;
    if (!nome || !custo || !venda) return json({ ok: false, erro: 'campos' }, 422);
    const r = await env.DB.prepare('INSERT INTO fin_produtos (nome, marca, qtd, min, custo, venda, foto) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(nome, marca || null, qtd, min, custo, venda, fotoOk(d.foto)).run();
    const pid = r.meta.last_row_id;
    if (d.lancar && qtd > 0) {
      await insereLanc(env, { tipo: 'saida', cat: 'estoque', descr: qtd + '× ' + nome + ' (primeira compra)', valor: qtd * custo, d: hoje, dc: hoje, st: 'pago', inv: 0, forma: 'avista', prod_id: pid, qtd, custo_un: custo }).run();
    }
    return json({ ok: true, id: pid });
  }
  if (p === '/painel/api/fin/venda') {
    const pr = await env.DB.prepare('SELECT * FROM fin_produtos WHERE id = ? AND excluido = 0').bind(Number(d.prod_id) || 0).first();
    const qtd = inteiro(d.qtd, 1, 100000), preco = cent(d.preco), pag = ['pix', 'dinheiro', 'depois'].includes(d.pag) ? d.pag : null;
    if (!pr || !qtd || !preco || !pag) return json({ ok: false, erro: 'campos' }, 422);
    if (pag === 'depois' && !dataOk(d.venc)) return json({ ok: false, erro: 'venc' }, 422);
    const up = await env.DB.prepare('UPDATE fin_produtos SET qtd = qtd - ? WHERE id = ? AND qtd >= ?').bind(qtd, pr.id, qtd).run();
    if (!up.meta.changes) return json({ ok: false, erro: 'estoque' }, 409);
    const t = await turmaValida(env, d.turma_cod), quem = tx(d.quem, 60);
    const descr = qtd + '× ' + pr.nome + (quem ? ' · ' + quem : t ? ' · turma de ' + ddmm(t.data) : '');
    try {
      await insereLanc(env, { tipo: 'entrada', cat: 'venda', descr, valor: qtd * preco, d: pag === 'depois' ? d.venc : hoje, dv: hoje, st: pag === 'depois' ? 'aberto' : 'pago', inv: 0, forma: pag, prod_id: pr.id, qtd, custo_un: pr.custo, quem: quem || null, turma_cod: t ? t.cod : null }).run();
    } catch (e) {
      await env.DB.prepare('UPDATE fin_produtos SET qtd = qtd + ? WHERE id = ?').bind(qtd, pr.id).run();
      throw e;
    }
    return json({ ok: true });
  }
  if (p === '/painel/api/fin/compra') {
    const pr = await env.DB.prepare('SELECT * FROM fin_produtos WHERE id = ? AND excluido = 0').bind(Number(d.prod_id) || 0).first();
    const qtd = inteiro(d.qtd, 1, 100000), custo = cent(d.custo), forn = tx(d.forn, 60);
    const forma = ['avista', 'cartao', 'depois'].includes(d.forma) ? d.forma : 'avista';
    if (!pr || !qtd || !custo) return json({ ok: false, erro: 'campos' }, 422);
    const r = await linhasSaida(env, { tipo: 'saida', cat: 'estoque', descr: qtd + '× ' + pr.nome + (forn ? ' · ' + forn : ''), valor: qtd * custo, dc: hoje, inv: 0, forma, prod_id: pr.id, qtd, custo_un: custo }, hoje, d);
    if (r.erro) return json({ ok: false, erro: r.erro }, 422);
    // custo médio: o que já tinha e o que chegou, cada um pelo que custou
    const medio = Math.round((pr.qtd * pr.custo + qtd * custo) / (pr.qtd + qtd));
    await env.DB.batch(r.linhas.map((l) => insereLanc(env, l)).concat([env.DB.prepare('UPDATE fin_produtos SET qtd = qtd + ?, custo = ? WHERE id = ?').bind(qtd, medio, pr.id)]));
    return json({ ok: true, d: r.linhas[0].d, n: r.linhas.length });
  }

  // apagar um produto: sai do estoque e das listas; as vendas e compras dele continuam no Financeiro
  if (p === '/painel/api/fin/produto/apagar') {
    const r = await env.DB.prepare('UPDATE fin_produtos SET excluido = 1 WHERE id = ? AND excluido = 0').bind(Number(d.id) || 0).run();
    if (!r.meta.changes) return json({ ok: false, erro: 'produto' }, 404);
    return json({ ok: true });
  }

  // ---------- kit de brinde ----------
  if (p === '/painel/api/fin/kit') {
    const itens = (Array.isArray(d.itens) ? d.itens : []).map((k) => ({ item: tx(k && k.item, 80), custo: Math.max(0, Math.min(1e7, Math.round(Number(k && k.custo) || 0))) })).filter((k) => k.item).slice(0, 40);
    await env.DB.prepare("INSERT INTO conteudo (chave, json, atualizado) VALUES ('fin_kit', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET json = excluded.json, atualizado = excluded.atualizado").bind(JSON.stringify(itens)).run();
    return json({ ok: true, kit: itens });
  }
  if (p === '/painel/api/fin/turma-kit') {
    const t = await turmaValida(env, d.cod);
    if (!t) return json({ ok: false, erro: 'turma' }, 404);
    await env.DB.prepare('UPDATE turmas SET kit = ? WHERE cod = ?').bind(d.kit ? 1 : 0, t.cod).run();
    return json({ ok: true });
  }
  return null;
}
