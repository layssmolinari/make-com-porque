// Confere o login do Cloudflare Access em cada pedido ao painel.
// O Access coloca um token assinado (JWT) no cabeçalho Cf-Access-Jwt-Assertion.
// Aqui conferimos: assinatura da equipe, validade, emissor e se o e-mail está na lista.

export const EQUIPE = 'https://fragrant-credit-3261.cloudflareaccess.com';
export const EMAILS = ['layssmolinari@gmail.com', 'isasmolinari@gmail.com'];

let chaves = null, chavesEm = 0;
async function pegaChaves(equipe, buscar = fetch) {
  if (chaves && Date.now() - chavesEm < 3600e3) return chaves;
  const r = await buscar(`${equipe}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('certs');
  chaves = (await r.json()).keys || [];
  chavesEm = Date.now();
  return chaves;
}
export function limpaCache() { chaves = null; }

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const lerJson = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

function tokenDo(request) {
  const h = request.headers.get('cf-access-jwt-assertion');
  if (h) return h;
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

// Devolve o e-mail de quem entrou, ou null se o acesso não vale.
export async function confereAcesso(request, env = {}, opcoes = {}) {
  const equipe = opcoes.equipe || env.ACCESS_EQUIPE || EQUIPE;
  const token = tokenDo(request);
  if (!token) return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  let cab, dados;
  try { cab = lerJson(partes[0]); dados = lerJson(partes[1]); } catch (e) { return null; }
  if (cab.alg !== 'RS256') return null;
  const lista = await pegaChaves(equipe, opcoes.buscar);
  const jwk = lista.find((k) => k.kid === cab.kid);
  if (!jwk) return null;
  const chave = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', chave, b64url(partes[2]), new TextEncoder().encode(partes[0] + '.' + partes[1]));
  if (!ok) return null;
  const agora = Math.floor(Date.now() / 1000);
  if (!dados.exp || dados.exp < agora) return null;
  if (dados.nbf && dados.nbf > agora + 60) return null;
  if (dados.iss !== equipe) return null;
  if (env.ACCESS_AUD) {
    const aud = Array.isArray(dados.aud) ? dados.aud : [dados.aud];
    if (!aud.includes(env.ACCESS_AUD)) return null;
  }
  const email = String(dados.email || '').toLowerCase();
  return EMAILS.includes(email) ? email : null;
}
