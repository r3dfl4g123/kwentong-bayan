for (const f of document.querySelectorAll('form[data-confirm]')) {
  f.addEventListener('submit', e => { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
}
const body = document.querySelector('.body');
if (body) {
  let size = 1;
  try { size = Number(localStorage.getItem('laki') ?? 1); } catch {}
  const apply = () => { body.className = `body s${size}`; };
  apply();
  for (const b of document.querySelectorAll('[data-size]')) b.addEventListener('click', () => {
    size = Math.min(3, Math.max(0, size + Number(b.dataset.size)));
    try { localStorage.setItem('laki', size); } catch {}
    apply();
  });
}
