document.querySelector('.watch video')?.addEventListener('error', e => {
  const p = document.createElement('p');
  p.className = 'notice bad';
  p.textContent = 'Hindi ma-play ang video sa device na ito. Subukan sa ibang browser.';
  e.target.after(p);
}, { once: true });
