// 漢文用字マスター（GitHub版）のサービスワーカー
//
// 一度開いたらスマホに保存して、通信がなくても開けるようにする。
// そのうえで、GitHub の中身を新しくしたら、友達のスマホでも自動で新しい版に切り替わるようにする。
//
//  ・開くたびに、まず GitHub から最新の index.html を取ってくる
//    （3秒たっても届かないとき・通信がないときは、スマホに保存してある版を出す）
//  ・アプリに戻ってきたときや、通信がつながったときにも新しい版がないか確かめ、あれば読み込み直す
//    （練習や入力の途中なら、すぐには切り替えず、画面を離れたときに切り替える）
//  ・この sw.js 自体を新しくしたときは、開いている画面を一度だけ読み込み直す
//
// index.html は今のままでよい。確かめるための短いスクリプトは、ここから画面の最後に足して出す。
// （index.html の中に data-sw-helper と書いてあるときは足さない）

const CACHE = 'kanbun-yama';            // 中身は自動で入れ替わるので、名前を変える必要はない
const SCOPE = self.registration.scope;  // https://gtmyu-byte.github.io/Yama/
const FILES = ['index.html', 'manifest.webmanifest', 'icon.png'].map(f => SCOPE + f);
const WAIT = 3000;                      // これより遅いときは、保存してある版を先に出す（ミリ秒）

// アドレスから ? と # をとり、/ で終わるときは index.html をつける
const keyOf = u => {
  const x = new URL(u);
  x.search = '';
  x.hash = '';
  if (x.pathname.endsWith('/')) x.pathname += 'index.html';
  return x.href;
};

// 中身の目じるし（1字でも変われば変わる）
const hashOf = async text => {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...b.slice(0, 8)].map(n => n.toString(16).padStart(2, '0')).join('');
};

// GitHub に取りに行き、取れたらスマホに保存する（ブラウザの一時保存はあてにせず、必ず確かめる）
async function fresh(key) {
  const res = await fetch(key, {cache: 'no-cache'});
  if (res.ok) {
    try { await (await caches.open(CACHE)).put(key, res.clone()); } catch (err) {}
  }
  return res;
}

const page503 = () => new Response(
  '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>漢文用字マスター</title><p style="font:17px/1.7 sans-serif;padding:24px">通信がつながってから、もう一度開いてください。</p>',
  {status: 503, headers: {'Content-Type': 'text/html; charset=utf-8'}});

let updated = false;  // 前の sw.js から入れ替わったときは true

self.addEventListener('install', e => {
  updated = !!self.registration.active;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(FILES.map(async f => {
      try {
        const res = await fetch(f, {cache: 'reload'});
        if (res.ok) await c.put(f, res);
      } catch (err) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  // 前の版が保存していたもの（kanbun-…）を引きついでから消す。ほかのアプリの保存は触らない
  const cur = await caches.open(CACHE);
  for (const name of await caches.keys()) {
    if (name === CACHE || !name.startsWith('kanbun-')) continue;
    const old = await caches.open(name);
    const reqs = await old.keys();
    if (reqs.some(r => !r.url.startsWith(SCOPE))) continue;
    for (const r of reqs) {
      const key = keyOf(r.url);
      if (await cur.match(key)) continue;
      const res = await old.match(r);
      if (res) await cur.put(key, res);
    }
    await caches.delete(name);
  }
  await self.clients.claim();
  // sw.js が新しくなったときは、開いている画面を新しい版で読み込み直す
  if (updated) {
    for (const w of await self.clients.matchAll({type: 'window'})) w.navigate(w.url).catch(() => {});
  }
})()));

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || !r.url.startsWith(SCOPE)) return;  // このアプリのもの以外はブラウザにまかせる
  const key = keyOf(r.url);
  if (r.mode === 'navigate') e.respondWith(page(e, key, true));
  else if (key.endsWith('.html')) e.respondWith(page(e, key, false));
  else e.respondWith(file(e, key));
});

// ページ：まず GitHub の最新版。遅いとき・つながらないときは保存してある版
async function page(e, key, nav) {
  const net = fresh(key);
  e.waitUntil(net.catch(() => {}));  // 保存してある版を先に出しても、最新版の保存は最後まで続ける
  const c = await caches.open(CACHE);
  let res = null, old = 0;
  try {
    res = await Promise.race([net, new Promise((_, no) => setTimeout(no, WAIT))]);
    if (!res.ok) {
      const hit = await c.match(key);
      if (hit) { res = hit; old = 1; }
    }
  } catch (err) {
    res = await c.match(key);
    if (res) old = 1;
    else res = await net.catch(() => null);
  }
  if (!res) return page503();
  if (!nav || !res.ok || !/text\/html/i.test(res.headers.get('Content-Type') || '')) {
    return res.redirected ? new Response(res.body, {status: res.status, statusText: res.statusText, headers: res.headers}) : res;
  }
  const html = await res.text();
  return new Response(withHelper(html, await hashOf(html), key, old), {
    status: res.status, statusText: res.statusText,
    headers: {'Content-Type': 'text/html; charset=utf-8'}
  });
}

// アイコンなど：保存してあるものをすぐ出し、裏で新しいものに入れ替える
async function file(e, key) {
  const net = fetch(key, {cache: 'no-cache'}).then(async res => {
    if (res.ok) {
      try { await (await caches.open(CACHE)).put(key, res.clone()); } catch (err) {}
    }
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  const hit = await (await caches.open(CACHE)).match(key);
  return hit || net.catch(() => Response.error());
}

// 画面から「新しい版はある？」と聞かれたら、GitHub に確かめて答える
self.addEventListener('message', e => {
  const d = e.data;
  if (!d || d.t !== 'kanbun-check' || typeof d.k !== 'string' || !d.k.startsWith(SCOPE) || !e.source) return;
  e.waitUntil((async () => {
    try {
      const res = await fresh(keyOf(d.k));
      if (!res.ok) return;
      const v = await hashOf(await res.text());
      if (v !== d.v) e.source.postMessage({t: 'kanbun-new', v});
    } catch (err) {}
  })());
});

function withHelper(html, v, key, old) {
  if (html.includes('data-sw-helper')) return html;
  const data = JSON.stringify({v, k: key, c: old}).replace(/</g, '\\u003c');
  const tag = '<script data-sw-helper>(' + helper + ')(' + data + ')</script>';
  const i = html.lastIndexOf('</body>');
  return i < 0 ? html + tag : html.slice(0, i) + tag + html.slice(i);
}

// ↓ ここから下は画面のほうで動く部分（上の withHelper がページの最後に足す）
function helper(o) {
  // o.v＝いま出している版の目じるし、o.k＝ページのアドレス、o.c＝保存してあった版を出したときは 1
  var sw = navigator.serviceWorker;
  if (!sw || !sw.controller) return;
  var KEY = 'kanbun-sw-new', last = 0, seen = Date.now(), want = '', bar = null;

  // 練習の途中・けっか画面・文字を入力している途中は「使っている途中」
  function busy() {
    if (document.querySelector('.qz, .prog, .score, #ff')) return true;
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    return [].some.call(document.querySelectorAll('textarea:not([readonly])'), function (t) { return t.value.trim(); });
  }
  // 同じ版のために何度も読み込み直さない
  function tried() { try { return sessionStorage.getItem(KEY) || ''; } catch (err) { return ''; } }
  function reload() {
    try { sessionStorage.setItem(KEY, want); } catch (err) {}
    location.reload();
  }
  // 使っている途中なら、上の帯（タイトルの横）に小さなボタンを出すだけにする。押せばすぐ切り替わる
  function notice() {
    if (bar) return;
    var hd = document.getElementById('hd');
    bar = document.createElement('button');
    bar.type = 'button';
    bar.textContent = '新しい版に更新';
    bar.setAttribute('aria-label', '新しい版があります。押すと読み込み直します');
    bar.style.cssText = hd
      ? 'flex:none;min-height:36px;padding:0 12px;border:1.5px solid #f2b632;border-radius:99px;background:none;color:#fff;font-size:13px;font-weight:700;line-height:1;white-space:nowrap;cursor:pointer'
      : 'position:fixed;top:12px;right:12px;z-index:20;min-height:44px;padding:0 16px;border:0;border-radius:99px;background:#18222a;color:#ffd36b;font-size:15px;font-weight:700;box-shadow:0 4px 16px rgba(0,0,0,.3);cursor:pointer';
    bar.onclick = reload;
    (hd || document.body).append(bar);
  }
  function check(now) {
    if (!navigator.onLine || !sw.controller) return;
    var t = Date.now();
    if (!now && t - last < 60000) return;  // 確かめるのは1分に1回まで
    last = t;
    sw.controller.postMessage({t: 'kanbun-check', v: o.v, k: o.k});
    sw.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {});  // sw.js も確かめる
  }

  sw.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.t !== 'kanbun-new' || d.v === o.v || d.v === tried()) return;
    want = d.v;
    if (!busy() && Date.now() - seen < 15000) reload();  // 開いた直後・戻ってきた直後なら、そのまま切り替える
    else notice();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { seen = Date.now(); check(); }
    else if (want && !busy()) reload();  // 画面を離れたすきに切り替えておく
  });
  addEventListener('pageshow', function (e) { if (e.persisted) { seen = Date.now(); check(true); } });
  addEventListener('online', function () { check(true); });
  setInterval(function () { if (document.visibilityState === 'visible') check(); }, 30 * 60000);
  if (o.c) setTimeout(function () { check(true); }, 1000);  // 保存してあった版を出したときは、すぐ確かめる
  if (sw.startMessages) sw.startMessages();
}
