// Expose the protected fast-start MP4s as seekable local streams for native video players.
const scope = new URL(self.registration.scope);
const moviePath = scope.pathname + 'stream/';
const cacheName = 'venture-beige-edits:ciphertext:v1';
const sessions = new Map();
let manifestPromise;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data?.type === 'unlock-beige' && event.source?.url.startsWith(scope.href)) {
    sessions.set(event.data.session, event.data.key);
    event.ports[0]?.postMessage(true);
  }
});

function unbase64(text) { return Uint8Array.from(atob(text), char => char.charCodeAt(0)); }
async function manifest() {
  if (!manifestPromise) manifestPromise = (async () => {
    const url = new URL('chunks.json', scope), cache = await caches.open(cacheName);
    const saved = await cache.match(url);
    if (saved) return saved.json();
    const response = await fetch(url);
    if (!response.ok) throw Error('Missing stream metadata');
    await cache.put(url, response.clone());
    return response.json();
  })().catch(error => { manifestPromise = null; throw error; });
  return manifestPromise;
}
async function getKey(session) {
  if (sessions.has(session)) return sessions.get(session);
  // iOS may discard an idle worker while its owning review page is still open.
  const pages = (await self.clients.matchAll({type:'window'})).filter(page => page.url.startsWith(scope.href));
  const candidates = pages.map(page => new Promise((resolve,reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {channel.port1.close();reject(Error('Review closed'));},2500);
    channel.port1.onmessage = event => {
      clearTimeout(timer); channel.port1.close();
      if (event.data) resolve(event.data); else reject(Error('Different review session'));
    };
    page.postMessage({type:'beige-key',session},[channel.port2]);
  }));
  const key = await Promise.any(candidates);
  sessions.set(session,key);
  return key;
}
function requestedRange(header,size) {
  if (!header) return [0,size-1];
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
  return start<=end && start<size ? [start,end] : null;
}
async function serve(request,id,session) {
  const [key, data] = await Promise.all([getKey(session),manifest()]);
  const clip = data.clips[id];
  if (!clip) return new Response(null,{status:404});
  const range = request.headers.get('Range'), span = requestedRange(range,clip.size);
  if (!span) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+clip.size}});
  const [start,end] = span, size = data.chunkSize;
  const headers = {'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Cache-Control':'no-store'};
  if (range) headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+clip.size;
  const opts = {status:range?206:200,headers};
  if (request.method==='HEAD') return new Response(null,opts);
  const url = new URL('media/'+id+'.bin',scope);
  const cached = await (await caches.open(cacheName)).match(url);
  const full = cached ? await cached.blob() : null;
  const controller = new AbortController();
  let position=start;
  const body = new ReadableStream({
    async pull(stream) {
      const index = Math.floor(position/size), offset=index*size;
      const stop = Math.min(offset+size,clip.size);
      let cipher;
      if (full) cipher = await full.slice(12+offset,12+stop).arrayBuffer();
      else {
        const partURL = new URL(url); partURL.searchParams.set('part',index);
        const response = await fetch(partURL,{headers:{Range:'bytes='+(12+offset)+'-'+(11+stop)},signal:controller.signal});
        if (![200,206].includes(response.status)) throw Error('Missing video range');
        const bytes = await response.arrayBuffer();
        cipher = response.status===206 ? bytes : bytes.slice(12+offset,12+stop);
      }
      // Each complete aligned range is checked against the deployed ciphertext digest
      // before it is decrypted. The original files use GCM with 96-bit IVs, whose
      // first payload block uses the 32-bit counter 2.
      const hash = await crypto.subtle.digest('SHA-256',cipher);
      if (btoa(String.fromCharCode(...new Uint8Array(hash)))!==clip.hashes[index]) throw Error('Incomplete video range');
      const counter = new Uint8Array(16); counter.set(unbase64(clip.iv));
      new DataView(counter.buffer).setUint32(12,2+offset/16);
      const clear = await crypto.subtle.decrypt({name:'AES-CTR',counter,length:32},key,cipher);
      const next = Math.min(stop,end+1);
      stream.enqueue(new Uint8Array(clear,position-offset,next-position));
      position=next;
      if(position>end)stream.close();
    },
    cancel() { controller.abort(); }
  });
  return new Response(body,opts);
}
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin!==scope.origin || !url.pathname.startsWith(moviePath)) return;
  const name = url.pathname.slice(moviePath.length);
  if (!/^s[1-4]-(claude|gemini)\.mp4$/.test(name)) return;
  event.respondWith(serve(event.request,name.slice(0,-4),url.searchParams.get('session')).catch(()=>new Response(null,{status:403})));
});
