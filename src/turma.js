// O que a aluna vê em "Minha turma": grupo do WhatsApp, o que levar, dúvidas e produtos da aula.
// Cada turma guarda os seus; turma nova começa com os textos da última turma (ou estes, aprovados em 01/12).

export const MIGRACOES_TURMA = [
  'ALTER TABLE turmas ADD COLUMN grupo TEXT',
  'ALTER TABLE turmas ADD COLUMN levar TEXT',
  'ALTER TABLE turmas ADD COLUMN duvidas TEXT',
  'ALTER TABLE turmas ADD COLUMN produtos TEXT',
  'ALTER TABLE contas ADD COLUMN turma_cod TEXT',
  'ALTER TABLE pedidos ADD COLUMN turma_cod TEXT',
  'ALTER TABLE espera ADD COLUMN turma_cod TEXT',
  'ALTER TABLE pedidos ADD COLUMN pix_em TEXT',
  'ALTER TABLE pedidos ADD COLUMN prazo TEXT',
  'ALTER TABLE pedidos ADD COLUMN pago INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE pedidos ADD COLUMN confirmado_em TEXT',
  'ALTER TABLE espera ADD COLUMN avisada_em TEXT',
];

export const PADRAO = {
  levar: [
    'Sua necessaire do jeito que ela é hoje, com tudo o que você usa',
    'Pincéis e esponja, mesmo que velhinhos',
    'Rosto limpo, sem maquiagem',
    'Cabelo preso ou presilha pra prender',
    'Garrafinha de água (tem café e lanche)',
  ],
  duvidas: [
    ['Preciso levar maquiagem nova?', 'Não. A aula é com o que você já tem. Eu te digo o que falta e o que sobra, e você compra depois, se quiser, com os cupons das Indicações.'],
    ['E se eu não souber nada de make?', 'Melhor ainda. A turma é pequena e a gente começa do zero: pele, correção, base, e só depois olhos.'],
    ['Posso remarcar?', 'Pode, sem custo, até 4 dias antes da aula, pra próxima turma com vaga.'],
    ['E se eu desistir?', 'Faltando mais de 7 dias pra aula, eu devolvo tudo. Faltando 7 dias ou menos, devolvo 50%, porque o seu material já está sendo preparado. Se você pagou há menos de 7 dias, devolvo tudo.'],
    ['Tem estacionamento?', 'Só na rua, perto do prédio. Eu mando a localização no grupo.'],
  ],
};

const tx = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const ler = (s, pad) => { if (s == null) return pad; try { const v = JSON.parse(s); return Array.isArray(v) ? v : pad; } catch (e) { return pad; } };

// limpa o que vem do painel
export function limpaExtras(d) {
  let grupo = tx(d.grupo, 300);
  try { const u = new URL(grupo); grupo = u.protocol === 'https:' ? u.href : ''; } catch (e) { grupo = ''; }
  const levar = (Array.isArray(d.levar) ? d.levar : []).map((x) => tx(x, 160)).filter(Boolean).slice(0, 20);
  const duvidas = (Array.isArray(d.duvidas) ? d.duvidas : []).map((p) => [tx(p && p[0], 160), tx(p && p[1], 700)]).filter((p) => p[0] && p[1]).slice(0, 20);
  const produtos = (Array.isArray(d.produtos) ? d.produtos : []).map((p) => ({ id: typeof (p && p.id) === 'string' && /^[a-z0-9]{4,16}$/.test(p.id) ? p.id : '', nota: tx(p && p.nota, 120) })).filter((p) => p.id).slice(0, 30);
  return { grupo, levar: JSON.stringify(levar), duvidas: JSON.stringify(duvidas), produtos: JSON.stringify(produtos) };
}

// o que o painel e a área da aluna leem (com os textos padrão quando a turma ainda não tem)
export function extrasDe(t) {
  return { grupo: t.grupo || '', levar: ler(t.levar, PADRAO.levar), duvidas: ler(t.duvidas, PADRAO.duvidas), produtos: ler(t.produtos, []) };
}

// data de hoje em Goiânia (AAAA-MM-DD)
export function hojeBR() {
  return new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
}

// ---------- turmas no site (página Turmas, Home, Curso e Minha área) ----------
// Aparecem as turmas de hoje em diante que não estão encerradas. Vagas livres = vagas da turma menos os pedidos
// confirmados ou guardados no painel; "Lotada" no painel zera as vagas.
const DIAS_S = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const PRECO_PADRAO = 'R$ 340'; // o aprovado em 01/12, quando a turma não tem preço
// preço digitado só com o número ("340", "340,00") ganha o "R$" na frente; o resto fica como ela escreveu
export function precoTxt(v) {
  const p = tx(v, 40);
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(p)) return 'R$ ' + p.replace(/\.(\d{1,2})$/, ',$1');
  if (/^r\$\s*\d/i.test(p)) return 'R$ ' + p.replace(/^r\$\s*/i, '');
  return p;
}
// vaga ocupada: aluna confirmada ou vaga guardada esperando o PIX (mesmo com a reserva vencida, até a Lays liberar)
export async function confirmadasPorTurma(env) {
  const r = await env.DB.prepare("SELECT turma_cod AS cod, COUNT(*) AS n FROM pedidos WHERE status IN ('confirmado', 'pix') AND turma_cod IS NOT NULL GROUP BY turma_cod").all();
  const c = {}; r.results.forEach((x) => { c[x.cod] = x.n; }); return c;
}
export async function turmasDoSite(env) {
  const [ts, conf] = await Promise.all([
    env.DB.prepare("SELECT cod, data, hora, local, vagas, preco, status FROM turmas WHERE status != 'encerrada' AND data >= ? ORDER BY data, cod").bind(hojeBR()).all(),
    confirmadasPorTurma(env),
  ]);
  return ts.results.map((t) => {
    const [a, m, d] = t.data.split('-').map(Number);
    const wd = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
    const total = Math.max(0, Number(t.vagas) || 0);
    const vagas = t.status === 'lotada' ? 0 : Math.max(0, total - (conf[t.cod] || 0));
    const local = tx(t.local, 160);
    return { cod: t.cod, data: t.data, dia: String(d), mes: MESES[m - 1], nome: DIAS_S[wd].charAt(0).toUpperCase() + DIAS_S[wd].slice(1) + ', ' + d + '/' + m,
      hora: tx(t.hora, 60), local: local && !/goi[aâ]nia/i.test(local) ? local + ', Goiânia' : local, preco: precoTxt(t.preco) || PRECO_PADRAO, vagas, total };
  });
}
// a próxima com vaga; se todas estiverem lotadas, a primeira
export const proximaDaLista = (lista) => lista.find((t) => t.vagas > 0) || lista[0] || null;

// ---------- mensagens prontas do WhatsApp, chave PIX e prazo da reserva (a Lays muda no painel) ----------
// Textos sugeridos no canvas (30/11); a Lays troca pelo jeito dela de falar.
export const MSGS_PADRAO = {
  pix: 'Oi, {nome}! Sua vaga está guardada até {prazo}, na turma de {turma}. O valor é {valor}, no PIX: {chave}. Me manda o comprovante aqui que eu confirmo.',
  lembrar: 'Oi, {nome}! Passando pra lembrar do PIX da turma de {turma}: {valor}, na chave {chave}. A vaga fica guardada até {prazo}.',
  codigo: 'Recebi, {nome}! Vaga confirmada na turma de {turma}. Antes da aula, faça o seu Mapa do Meu Rosto por este link: {link}. Se pedir código, é {codigo}.',
  aviso: 'Oi, {nome}! Abriu vaga na turma de {turma}, das {hora}. São {valor}. Quer? Me responde aqui que eu te mando o PIX.',
};
export const PRAZOS = [12, 24, 48];
export async function lerAjustes(env) {
  const r = await env.DB.prepare("SELECT json FROM conteudo WHERE chave = 'ajustes'").first();
  let d = {}; try { d = r ? JSON.parse(r.json) : {}; } catch (e) { d = {}; }
  const msgs = Object.assign({}, MSGS_PADRAO);
  for (const k of Object.keys(MSGS_PADRAO)) if (d.msgs && typeof d.msgs[k] === 'string' && d.msgs[k].trim()) msgs[k] = d.msgs[k];
  return { pix: typeof d.pix === 'string' ? d.pix : '', prazo: PRAZOS.includes(d.prazo) ? d.prazo : 12, msgs };
}
export async function salvaAjustes(env, d) {
  const msgs = {};
  for (const k of Object.keys(MSGS_PADRAO)) msgs[k] = typeof (d.msgs && d.msgs[k]) === 'string' ? d.msgs[k].trim().slice(0, 600) : MSGS_PADRAO[k];
  const a = { pix: tx(d.pix, 120), prazo: PRAZOS.includes(Number(d.prazo)) ? Number(d.prazo) : 12, msgs };
  await env.DB.prepare("INSERT INTO conteudo (chave, json, atualizado) VALUES ('ajustes', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET json = excluded.json, atualizado = excluded.atualizado").bind(JSON.stringify(a)).run();
  return lerAjustes(env);
}
