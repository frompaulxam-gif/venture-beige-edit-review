// The native player can stream a protected byte range while the rest of the batch is cached.
const reviewMedia = (() => {
  const phoneLayout = matchMedia('(max-width: 650px), (pointer: coarse)').matches;
  let quality = 'auto';
  try { quality = sessionStorage.getItem('beige-playback-quality') || 'auto'; } catch {}
  const compact = quality!=='full' && phoneLayout;
  const cacheName = compact ? 'venture-beige-edits:mobile:v1' : 'venture-beige-edits:ciphertext:v1';
  const session = Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  // fetch() returns decoded bytes. GitHub Pages may gzip the ciphertext in transit,
  // so the HTTP Content-Length is not the encrypted file size checked here.
  const fileBytes = {
    "s1-claude": [47256842, 8886092],
    "s1-gemini": [43260163, 8881613],
    "s2-claude": [37800528, 8535443],
    "s2-gemini": [36644884, 8642194],
    "s3-claude": [41436573, 8430060],
    "s3-gemini": [43464415, 8442342],
    "s4-claude": [34315611, 8129043],
    "s4-gemini": [37019829, 8113434]
  };
  const ready = new Set(), pending = new Map(), queue = new Set(), memory = new Map();
  const base = new URL('.',location.href);
  let key, rangeKey, disk, streaming = false, count = 0, running = 0, started = false;
  const path = id => new URL((compact?'mobile/':'media/')+id+'.bin',base).href;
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
    if (phoneLayout || !navigator.serviceWorker || !disk) return;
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
  async function discard(id) {
    ready.delete(id); memory.delete(id);
    try { await disk?.delete(path(id)); } catch {}
    progress();
  }
  async function fetchClip(id, fresh=false) {
    if (memory.has(id)) return memory.get(id);
    if (disk && ready.has(id)) {
      try {
        const response = await disk.match(path(id));
        if (response) return await response.blob();
      } catch {}
      ready.delete(id);
    }
    if (pending.has(id)) return pending.get(id);
    queue.delete(id);
    const task = (async()=>{
      const response=await fetch(path(id),{priority:fresh?'high':'auto',cache:fresh?'reload':'default'});
      if (response.status!==200) throw Error('Could not load complete edit');
      const blob=await response.blob();
      const expected=fileBytes[id][compact?1:0];
      if (blob.size!==expected) throw Error('Incomplete edit');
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
    while (started && running<(matchMedia('(pointer:coarse)').matches?1:2) && queue.size) {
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
    let saved=new Set();
    try {if(disk)saved=new Set((await disk.keys()).map(req=>req.url));} catch {}
    for(const item of order){if(saved.has(path(item.id)))ready.add(item.id);else queue.add(item.id);}
    progress();
    // Let the first range reach the active video before the batch starts downloading.
    const begin=()=>{started=true;pump();};
    document.addEventListener('playing',begin,{capture:true,once:true});
    if (!phoneLayout) setTimeout(begin,3500);
    window.addEventListener('online',()=>{for(const id of failed)queue.add(id);failed.clear();pump();});
  }
  async function clearURL(id,original=false) {
    if(original && compact) {
      const response=await fetch(new URL('media/'+id+'.bin',base));
      if(!response.ok) throw Error('Original unavailable');
      const clear=await unwrap(new Uint8Array(await response.arrayBuffer()),id);
      return URL.createObjectURL(new Blob([clear],{type:'video/mp4'}));
    }
    for (let attempt=0;attempt<2;attempt++) {
      try {
        const blob=await fetchClip(id,attempt>0);
        const clear=await unwrap(new Uint8Array(await blob.arrayBuffer()),compact?'mobile:'+id:id);
        return URL.createObjectURL(new Blob([clear],{type:'video/mp4'}));
      } catch(error) {
        await discard(id);
        if (attempt) throw error;
      }
    }
  }
  function streamURL(id) {
    return streaming ? new URL('stream/'+id+'.mp4?session='+session,base).href : null;
  }
  function changeQuality(id) {
    // Retain both the private fragment and the current edit when switching renditions.
    try {sessionStorage.setItem('beige-playback-quality', compact?'full':'auto');}
    catch {return false;}
    const fragment=new URLSearchParams(location.hash.slice(1));
    fragment.set('edit',id);
    history.replaceState(null,'',location.pathname+location.search+'#'+fragment);
    location.reload();return true;
  }
  return {unlock,start,prioritise,clearURL,streamURL,compact,phoneLayout,changeQuality};
})();
