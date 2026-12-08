// Agenda do painel (canvas aprovado em 30/11 e 01/12; montada em 08/12).
// Aqui fica só o que a Lays põe à mão (compromissos, aulas particulares e lembretes) e o "Feito" dos lembretes
// que o painel cria sozinho. Turmas, dinheiro e os outros lembretes vêm das outras seções, na hora.
import { hojeBR } from './turma.js';
import { insereLanc } from './financeiro.js';

export const TABELAS_AGENDA = [
  `CREATE TABLE IF NOT EXISTS agenda_eventos (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     criado TEXT NOT NULL DEFAULT (datetime('now')),
     tipo TEXT NOT NULL, nome TEXT, quem TEXT, d TEXT NOT NULL, hora TEXT,
     valor INTEGER, lancar INTEGER NOT NULL DEFAULT 0, obs TEXT, feito INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS agenda_feitos (chave TEXT PRIMARY KEY, em TEXT NOT NULL DEFAULT (datetime('now')))`,
];

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const cent = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n <= 1e9 ? n : 0; };
const dataOk = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));

export async function apiAgenda(request, env, p) {
  if (p === '/painel/api/agenda' && request.method === 'GET') {
    const [e, f, l] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM agenda_eventos ORDER BY d, id LIMIT 5000'),
      env.DB.prepare('SELECT chave FROM agenda_feitos'),
      env.DB.prepare('SELECT id, evento_id, st, valor FROM fin_lanc WHERE evento_id IS NOT NULL'),
    ]);
    return json({ ok: true, hoje: hojeBR(), eventos: e.results, feitos: f.results.map((x) => x.chave), lancs: l.results });
  }
  if (request.method !== 'POST') return null;
  let d = {};
  try { d = await request.json(); } catch (e) { return json({ ok: false, erro: 'json' }, 400); }

  // compromisso, aula particular ou lembrete (novo ou editado)
  if (p === '/painel/api/agenda/evento') {
    const tipo = ['compromisso', 'aula', 'lembrete'].includes(d.tipo) ? d.tipo : null;
    const dia = dataOk(d.d) ? d.d : null, nome = tx(d.nome, 120), quem = tx(d.quem, 80), hora = tx(d.hora, 20), obs = tx(d.obs, 200);
    const valor = tipo === 'aula' ? cent(d.valor) : 0, lancar = tipo === 'aula' && !!d.lancar && valor > 0;
    if (!tipo || !dia || !(tipo === 'aula' ? quem : nome)) return json({ ok: false, erro: 'campos' }, 422);
    let id = Number(d.id) || 0;
    if (id) {
      const r = await env.DB.prepare('UPDATE agenda_eventos SET tipo = ?, nome = ?, quem = ?, d = ?, hora = ?, valor = ?, lancar = ?, obs = ? WHERE id = ?')
        .bind(tipo, tipo === 'aula' ? null : nome, tipo === 'aula' ? quem : null, dia, hora || null, valor || null, lancar ? 1 : 0, obs || null, id).run();
      if (!r.meta.changes) return json({ ok: false, erro: 'evento' }, 404);
    } else {
      const r = await env.DB.prepare('INSERT INTO agenda_eventos (tipo, nome, quem, d, hora, valor, lancar, obs) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(tipo, tipo === 'aula' ? null : nome, tipo === 'aula' ? quem : null, dia, hora || null, valor || null, lancar ? 1 : 0, obs || null).run();
      id = r.meta.last_row_id;
    }
    // a aula com valor entra em "a receber" no Financeiro; o que já foi recebido não muda mais
    const [aberto, pago] = await Promise.all([
      env.DB.prepare("SELECT id FROM fin_lanc WHERE evento_id = ? AND st = 'aberto'").bind(id).first(),
      env.DB.prepare("SELECT id FROM fin_lanc WHERE evento_id = ? AND st = 'pago'").bind(id).first(),
    ]);
    if (lancar && !pago) {
      if (aberto) await env.DB.prepare('UPDATE fin_lanc SET valor = ?, d = ?, dc = ?, descr = ?, quem = ? WHERE id = ?').bind(valor, dia, dia, 'Aula particular · ' + quem, quem, aberto.id).run();
      else await insereLanc(env, { tipo: 'entrada', cat: 'aula particular', descr: 'Aula particular · ' + quem, valor, d: dia, dc: dia, st: 'aberto', inv: 0, forma: 'depois', quem, evento_id: id }).run();
    } else if (!lancar && aberto) {
      await env.DB.prepare('DELETE FROM fin_lanc WHERE id = ?').bind(aberto.id).run();
    }
    return json({ ok: true, id });
  }
  // apagar: o que ainda estava "a receber" sai junto; o que já foi recebido fica no Financeiro
  if (p === '/painel/api/agenda/apagar') {
    const id = Number(d.id) || 0;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM agenda_eventos WHERE id = ?').bind(id),
      env.DB.prepare("DELETE FROM fin_lanc WHERE evento_id = ? AND st = 'aberto'").bind(id),
      env.DB.prepare('UPDATE fin_lanc SET evento_id = NULL WHERE evento_id = ?').bind(id),
    ]);
    return json({ ok: true });
  }
  // "Feito" e "Desfazer" dos lembretes (os dela e os que o painel cria)
  if (p === '/painel/api/agenda/feito') {
    const chave = tx(d.chave, 90), feito = !!d.feito;
    const ev = /^ev:(\d+)$/.exec(chave);
    if (ev) await env.DB.prepare('UPDATE agenda_eventos SET feito = ? WHERE id = ?').bind(feito ? 1 : 0, Number(ev[1])).run();
    else if (/^(reserva|vespera|mapa|estoque):[A-Za-z0-9:_ -]{1,70}$/.test(chave)) {
      if (feito) await env.DB.prepare('INSERT OR IGNORE INTO agenda_feitos (chave) VALUES (?)').bind(chave).run();
      else await env.DB.prepare('DELETE FROM agenda_feitos WHERE chave = ?').bind(chave).run();
    } else return json({ ok: false, erro: 'chave' }, 422);
    return json({ ok: true });
  }
  return null;
}
