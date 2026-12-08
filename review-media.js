// The native player can stream a protected byte range while the rest of the batch is cached.
const reviewMedia = (() => {
  const cacheName = 'venture-beige-edits:ciphertext:v1';
  const session = crypto.randomUUID();
  const ready = new Set(), pending = new Map(), queue = new Set(), memory = new Map();
  const base = new URL('.',location.href);
  let key, rangeKey, disk, streaming = false, count = 0, running = 0, started = false;
  const path = id => new URL('media/'+id+'.bin',base).href;
  const unwrap = (bytes,aad) => crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData:new TextEncoder().encode(aad)},key,bytes.subarray(12));
  function progress() {
    const label = document.querySelector('#clipProgress');
    if (label) {label.hidden=!count;label.textContent=ready.size+' of '+count+' videos ready';}
  }
  async function unlock() {
    const text = new URLSearchParams(location.hash.slice(1)).get('k') || '';
    if (!/^[\w-]{43}$/.test(text)) throw Error('Missing review link');
    const bytes = Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
    key = await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
    const wrapped = Uint8Array.from(atob(CONFIG.wrappedStore),c=>c.charCodeAt(0));
    CONFIG.store = new TextDecoder().decode(await unwrap(wrapped,'venture-beige-sync-v1'));
    rangeKey = await crypto.subtle.importKey('raw',bytes,'AES-CTR',false,['decrypt']);
    try { disk = await caches.open(cacheName); } catch {}
    if (!navigator.serviceWorker || !disk) return;
    const script = new URL('stream-worker.js',base).href;
    navigator.serviceWorker.addEventListener('message',event => {
      if (event.data?.type==='beige-key' && event.source?.scriptURL===script)
        event.ports[0]?.postMessage(event.data.session===session?rangeKey:null);
    });
    try {
      const setup = (async () => {
        await navigator.serviceWorker.register(script,{scope:base.href});
        await navigator.serviceWorker.ready;
        if (navigator.serviceWorker.controller?.scriptURL!==script) await new Promise(resolve => {
          const change = () => {if(navigator.serviceWorker.controller?.scriptURL===script){navigator.serviceWorker.removeEventListener('controllerchange',change);resolve();}};
          navigator.serviceWorker.addEventListener('controllerchange',change);change();
        });
        const channel = new MessageChannel();
        const confirmation = new Promise(resolve=>{channel.port1.onmessage=()=>{channel.port1.close();resolve();};});
        navigator.serviceWorker.controller.postMessage({type:'unlock-beige',session,key:rangeKey},[channel.port2]);
        await confirmation;
        streaming=true;
      })();
      await Promise.race([setup,new Promise(resolve=>setTimeout(resolve,1900))]);
    } catch { /* Whole-file decryption also works when a browser disables service workers. */ }
  }
  async function fetchClip(id) {
    if (memory.has(id)) return memory.get(id);
    if (disk && ready.has(id)) {
      const response = await disk.match(path(id));
      if (response) return response.blob();
      ready.delete(id);
    }
    if (pending.has(id)) return pending.get(id);
    queue.delete(id);
    const task = (async()=>{
      const response=await fetch(path(id),{priority:'low'});
      if (!response.ok) throw Error('Could not load edit');
      const blob=await response.blob();
      const expected=Number(response.headers.get('Content-Length'));
      if (!blob.size || (expected && expected!==blob.size)) throw Error('Incomplete edit');
      let stored=false;
      if (disk) try {await disk.put(path(id),new Response(blob)); stored=true;} catch {}
      if (!stored) {
        if (memory.size>=3) {const oldest=memory.keys().next().value;memory.delete(oldest);ready.delete(oldest);}
        memory.set(id,blob);
      }
      ready.add(id);progress();return blob;
    })().finally(()=>pending.delete(id));
    pending.set(id,task);return task;
  }
  const failed = new Set();
  function pump() {
    while (started && running<3 && queue.size) {
      const id=queue.values().next().value;queue.delete(id);
      if(ready.has(id)||pending.has(id))continue;
      running++;
      fetchClip(id).catch(()=>failed.add(id)).finally(()=>{running--;pump();});
    }
  }
  function prioritise(ids) {
    const rest=[...queue];queue.clear();
    for(const id of [...ids,...rest]) if(id && rest.includes(id)) queue.add(id);
  }
  async function start(items,first) {
    count=items.length;
    const order=items.slice(first).concat(items.slice(0,first));
    const saved=disk?new Set((await disk.keys()).map(req=>req.url)):new Set();
    for(const item of order){if(saved.has(path(item.id)))ready.add(item.id);else queue.add(item.id);}
    progress();
    // Let the first range reach the active video before the batch starts downloading.
    const begin=()=>{started=true;pump();};
    document.addEventListener('playing',begin,{capture:true,once:true});
    setTimeout(begin,3500);
    window.addEventListener('online',()=>{for(const id of failed)queue.add(id);failed.clear();pump();});
  }
  async function clearURL(id) {
    const bytes=new Uint8Array(await (await fetchClip(id)).arrayBuffer());
    const result=await unwrap(bytes,id);
    return URL.createObjectURL(new Blob([result],{type:'video/mp4'}));
  }
  function streamURL(id) {
    return streaming ? new URL('stream/'+id+'.mp4?session='+session,base).href : null;
  }
  return {unlock,start,prioritise,clearURL,streamURL};
})();
