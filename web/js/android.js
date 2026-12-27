// Inside the Android app: writes go through the native bridge (a WebView can't pass request bodies to the app). Does nothing on the PC.
if (window.SkyBridge) {
  const B = window.SkyBridge, F = window.fetch.bind(window), ok = v => new Response(JSON.stringify({ ok: v !== false }), { status: v === false ? 500 : 200 });
  const post = (u, body) => {
    const x = new URL(u, location.href), q = k => x.searchParams.get(k) || '';
    switch (x.pathname) {
      case '/api/save': return ok(B.save(q('name'), String(body)));
      case '/api/del': B.del(q('name')); return ok();
      case '/api/packdel': B.packDel(q('name')); return ok();
      case '/api/install': B.install(q('url'), q('name')); return ok();
    }
    return new Response('', { status: 404 });
  };
  window.fetch = async (u, o) => o?.method === 'POST' ? post(u, o.body) : F(u, o);
  navigator.sendBeacon = (u, body) => { post(u, body); return true; };
}
