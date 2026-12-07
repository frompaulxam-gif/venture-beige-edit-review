(async function () {
  const params = new URLSearchParams(location.hash.slice(1));
  const reviewKey = params.get('k');
  const locked = document.getElementById('locked');
  function showLocked() {
    locked.hidden = false;
    document.querySelector('header').hidden = true;
    document.querySelector('main').hidden = true;
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(reviewKey || '')) return showLocked();
  const decoded = atob(reviewKey.replace(/-/g, '+').replace(/_/g, '/') + '=');
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(decoded, c => c.charCodeAt(0)), 'AES-GCM', false, ['decrypt']);
  const pending = new WeakMap();
  async function prepare(card) {
    if (pending.has(card)) return pending.get(card);
    const id = card.dataset.id;
    const video = card.querySelector('video');
    const link = card.querySelector('.open');
    const status = card.querySelector('.load-status');
    status.textContent = 'Loading video…';
    const task = (async () => {
      const response = await fetch('media/' + id + '.bin');
      if (!response.ok) throw Error('Video unavailable');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const clear = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.subarray(0,12), additionalData:new TextEncoder().encode(id)}, key, bytes.subarray(12));
      const url = URL.createObjectURL(new Blob([clear], {type:'video/mp4'}));
      video.src = url;
      video.preload = 'metadata';
      video.load();
      link.href = url;
      link.download = card.querySelector('h3').textContent + '.mp4';
      link.textContent = 'Save MP4';
      status.textContent = '';
    })().catch(error => {
      pending.delete(card);
      if (error.name === 'OperationError') showLocked();
      else { status.textContent = 'Couldn’t load this video.'; link.textContent = 'Try again'; }
    });
    pending.set(card, task);
    return task;
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        prepare(entry.target);
      }
    }
  }, {rootMargin:'120px 0px'});
  for (const card of document.querySelectorAll('article')) {
    observer.observe(card);
    card.querySelector('.open').addEventListener('click', event => {
      if (!card.querySelector('video').getAttribute('src')) {
        event.preventDefault();
        prepare(card);
      }
    });
  }
  for (const jump of document.querySelectorAll('.menu a')) {
    const id = jump.hash.slice(1);
    const target = new URL(location.href);
    target.hash = new URLSearchParams({k:reviewKey, edit:id}).toString();
    jump.href = target.href;
  }
  function goToEdit() {
    const edit = new URLSearchParams(location.hash.slice(1)).get('edit');
    if (edit) document.getElementById(edit)?.scrollIntoView();
  }
  addEventListener('hashchange',goToEdit);
  goToEdit();
})();
