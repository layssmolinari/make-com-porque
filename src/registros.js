// Registros de acesso (Marco Civil da Internet, art. 15): data e hora (UTC), IP e porta lógica de origem
// de cada entrada na conta e de cada envio pelo site (mapa, pedido de vaga, lista de espera e depoimento).
// Aprovado pela Isabella em 08/12. Ficam numa tabela fechada: nada no site nem no painel mostra
// (só pelo D1, no painel da Cloudflare), e só saem por ordem judicial. Apagados sozinhos depois de 6 meses.
// A porta vem do cabeçalho X-Porta-Origem, posto por uma regra da Cloudflare (cf.edge.client_port) no domínio;
// sem a regra (ex.: no endereço de prévia), a porta fica em branco.

export const TABELAS_REGISTROS = [
  `CREATE TABLE IF NOT EXISTS registros_acesso (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     quando TEXT NOT NULL,
     ip TEXT NOT NULL,
     porta INTEGER,
     acao TEXT NOT NULL,
     ref TEXT
   )`,
  'CREATE INDEX IF NOT EXISTS registros_acesso_quando ON registros_acesso (quando)',
];

const ACOES = ['entrada', 'mapa', 'pedido', 'espera', 'depoimento'];

// grava um registro; se falhar, a pessoa segue normalmente (o erro vai pro log do Worker)
export async function registraAcesso(env, request, acao, ref) {
  if (!ACOES.includes(acao)) return;
  try {
    const ip = String(request.headers.get('cf-connecting-ip') || '').trim().slice(0, 64) || '-';
    const p = Number(request.headers.get('x-porta-origem'));
    const porta = Number.isInteger(p) && p > 0 && p < 65536 ? p : null;
    await env.DB.prepare('INSERT INTO registros_acesso (quando, ip, porta, acao, ref) VALUES (?, ?, ?, ?, ?)')
      .bind(new Date().toISOString(), ip, porta, acao, ref == null ? null : String(ref).slice(0, 64)).run();
  } catch (e) { console.error('registro de acesso', e && e.message); }
}

// todo dia: apaga o que já passou de 6 meses (com 1 dia de folga)
export async function limpaRegistros(env) {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 6);
  d.setUTCDate(d.getUTCDate() - 1);
  await env.DB.prepare('DELETE FROM registros_acesso WHERE quando < ?').bind(d.toISOString()).run();
}
