// O que a aluna vê em "Minha turma": grupo do WhatsApp, o que levar, dúvidas e produtos da aula.
// Cada turma guarda os seus; turma nova começa com os textos da última turma (ou estes, aprovados em 01/12).

export const MIGRACOES_TURMA = [
  'ALTER TABLE turmas ADD COLUMN grupo TEXT',
  'ALTER TABLE turmas ADD COLUMN levar TEXT',
  'ALTER TABLE turmas ADD COLUMN duvidas TEXT',
  'ALTER TABLE turmas ADD COLUMN produtos TEXT',
  'ALTER TABLE contas ADD COLUMN turma_cod TEXT',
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
