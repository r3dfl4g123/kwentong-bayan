for (const f of document.querySelectorAll('form[data-confirm]')) {
  f.addEventListener('submit', e => { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
}

const CHUNK = 4 * 1024 * 1024;
const wait = ms => new Promise(r => setTimeout(r, ms));
const form = document.querySelector('#upload');

// Kumukuha ng thumbnail at haba. Nagbabalik ng null kapag hindi kayang basahin ng browser ang video.
function inspect(file) {
  return new Promise(resolve => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    let over = false;
    const end = r => { if (over) return; over = true; clearTimeout(timer); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(r); };
    const length = () => Number.isFinite(v.duration) ? v.duration : 0;
    const timer = setTimeout(() => end({ duration: length() }), 12000);
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onerror = () => end(null);
    v.onloadeddata = () => {
      if (!v.videoWidth) return end(null);
      v.onseeked = () => {
        const c = document.createElement('canvas');
        const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        const duration = length();
        c.toBlob(cover => end({ duration, cover }), 'image/jpeg', 0.82);
      };
      v.currentTime = Math.min(2, length() / 4) || 0.01;
    };
    v.src = url;
  });
}

async function post(path, body) {
  for (let tries = 0; ; tries++) {
    let res;
    try { res = await fetch(path, { method: 'POST', headers: { 'X-CSRF': form.dataset.csrf }, body }); } catch { /* naputol ang internet */ }
    if (res?.ok) return res.json();
    if (res && res.status < 500 || res?.status === 507) throw new Error((await res.json().catch(() => ({}))).error || 'Hindi na-upload.');
    if (tries === 6) throw new Error('Naputol ang internet. Subukan ulit.');
    await wait(1000 * 2 ** Math.min(tries, 4));
  }
}
const data = o => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

async function send(file, published, show) {
  if (file.size > Number(form.dataset.max)) throw new Error('Masyadong malaki ang video.');
  show('Inihahanda');
  const info = await inspect(file);
  if (!info) throw new Error('Hindi ito mabasa ng browser. I-save muna bilang MP4 (H.264).');
  const { id } = await post('/admin/upload', data({ name: file.name, size: file.size }));
  for (let at = 0; at < file.size;) {
    show(`${Math.floor(at / file.size * 100)}%`, at / file.size);
    at = (await post(`/admin/upload/${id}?offset=${at}`, file.slice(at, at + CHUNK))).offset;
  }
  const f = data({ duration: info.duration, published: published ? '1' : '0' });
  if (info.cover) f.append('cover', info.cover, 'cover.jpg');
  return post(`/admin/upload/${id}/tapos`, f);
}

let busy = false;
addEventListener('beforeunload', e => { if (busy) e.preventDefault(); });
form?.addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  const button = form.querySelector('button'), input = form.querySelector('#videos'), now = form.querySelector('#now').checked;
  const files = [...input.files];
  button.disabled = input.disabled = true;
  let failed = 0;
  const rows = files.map(file => {
    const li = document.createElement('li'), text = document.createElement('span'), bar = document.createElement('progress');
    bar.value = 0; text.textContent = `${file.name}: naghihintay`; li.append(text, bar);
    return { file, li, text, bar };
  });
  form.querySelector('#progress').replaceChildren(...rows.map(r => r.li));
  for (const { file, text, bar } of rows) {
    try {
      const done = await send(file, now, (label, part = 0) => { text.textContent = `${file.name}: ${label}`; bar.value = part; });
      text.textContent = `${done.title}: tapos na`; bar.value = 1;
    } catch (err) {
      failed++; text.textContent = `${file.name}: ${err.message}`; text.className = 'bad'; bar.remove();
    }
  }
  busy = false;
  button.disabled = input.disabled = false;
  input.value = '';
  if (!failed) location.href = '/admin?ok=upload';
});
