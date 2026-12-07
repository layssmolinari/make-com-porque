// Make com Porquê · Worker da Cloudflare
// No domínio (laysmolinari.com.br), mostra a página "em breve" até o lançamento.
// No endereço de prévia (*.workers.dev), mostra o site com os dados de exemplo, para revisão.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const previa = url.hostname.endsWith('.workers.dev');
    const arquivo = /\.[a-z0-9]+$/i.test(url.pathname);
    if (!previa) {
      if (arquivo && url.pathname !== '/site.html') return env.ASSETS.fetch(request);
      return env.ASSETS.fetch(new Request(new URL('/embreve.html', url), request));
    }
    if (arquivo) return env.ASSETS.fetch(request);
    const r = await env.ASSETS.fetch(new Request(new URL('/site.html', url), request));
    const resp = new Response(r.body, r);
    resp.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return resp;
  },
};
