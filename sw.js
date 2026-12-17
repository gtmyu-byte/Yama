// 一度開いたらスマホに保存して、通信がなくても開けるようにする
const C='kanbun-b57aa6edb5';
const FILES=['./','./index.html','./manifest.webmanifest','./icon.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('kanbun-')&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
  // まずスマホの中のものを出し、つながっていれば裏で新しいものに入れ替える
  e.respondWith(caches.open(C).then(async c=>{
    const hit=await c.match(r,{ignoreSearch:true})||(r.mode==='navigate'?await c.match('./index.html'):undefined);
    const net=fetch(r).then(x=>{if(x.ok&&x.type==='basic')c.put(r,x.clone());return x}).catch(()=>hit||Response.error());
    if(hit){e.waitUntil(net.then(()=>{},()=>{}));return hit}
    return net}));
});
