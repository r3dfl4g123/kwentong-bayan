export const CATEGORIES = ['Kuwentong-bayan', 'Alamat', 'Pabula', 'Epiko', 'Mito', 'Kababalaghan'];

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const minutes = body => Math.max(1, Math.round(body.split(/\s+/).length / 180));

const layout = (title, main, { desc = 'Mga kuwentong-bayan ng Pilipinas na puwedeng basahin kahit saan.', admin = false } = {}) => `<!doctype html>
<html lang="fil"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
${admin ? '<meta name="robots" content="noindex">' : ''}<link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head>
<body><header class="top"><a class="brand" href="${admin ? '/admin' : '/'}">Kwentong Bayan${admin ? ' <span>Super Admin</span>' : ''}</a>
${admin ? '<a href="/">Tingnan ang site</a>' : ''}</header><div class="banig" aria-hidden="true"></div>
<main>${main}</main></body></html>`;

const cover = s => s.cover
  ? `<img class="cover" src="/uploads/${esc(s.cover)}" alt="" loading="lazy">`
  : `<div class="cover weave w${CATEGORIES.indexOf(s.category)}" aria-hidden="true"></div>`;
const card = s => `<li><a class="card" href="/kuwento/${esc(s.slug)}">${cover(s)}<h3>${esc(s.title)}</h3>
${s.summary ? `<p>${esc(s.summary)}</p>` : ''}<small>${esc([s.category, s.region, `${minutes(s.body)} min`].filter(Boolean).join(' · '))}</small></a></li>`;

export function home({ stories, total, q, cat, page, pages }) {
  const link = o => {
    const x = Object.entries({ q, uri: cat, ...o }).filter(([, v]) => v);
    return '/' + (x.length ? `?${esc(new URLSearchParams(x))}` : '');
  };
  return layout('Kwentong Bayan', `
<section class="hero"><h1>Mga kuwentong ipinasa, para muling isalaysay.</h1>
<form class="search" action="/" role="search">${cat ? `<input type="hidden" name="uri" value="${esc(cat)}">` : ''}
<input type="search" name="q" value="${esc(q)}" placeholder="Pamagat, tauhan, o lugar" aria-label="Maghanap ng kuwento"><button>Hanapin</button></form></section>
<nav class="cats" aria-label="Uri ng kuwento">${['', ...CATEGORIES].map(c => `<a href="${link({ uri: c })}"${c === cat ? ' aria-current="page"' : ''}>${c || 'Lahat'}</a>`).join('')}</nav>
${stories.length ? `<ul class="grid">${stories.map(card).join('')}</ul>`
    : `<p class="empty">${q || cat ? 'Walang tumugma. Sumubok ng ibang salita o uri.' : 'Wala pang nakalathalang kuwento. Bumalik ka ulit.'}</p>`}
${pages > 1 ? `<nav class="pager" aria-label="Mga pahina">${page > 1 ? `<a href="${link({ pahina: page - 1 })}">Nauna</a>` : ''}<span>${page} ng ${pages}</span>${page < pages ? `<a href="${link({ pahina: page + 1 })}">Susunod</a>` : ''}</nav>` : ''}`);
}

export const story = ({ story: s, more }) => layout(`${s.title} | Kwentong Bayan`, `
<article class="reader">${s.published ? '' : '<p class="notice">Draft ito. Ikaw lang ang nakakakita.</p>'}
<h1>${esc(s.title)}</h1><p class="meta">${esc([s.category, s.region, `${minutes(s.body)} minutong basahin`].filter(Boolean).join(' · '))}</p>
${s.cover ? cover(s) : ''}
<div class="size" role="group" aria-label="Laki ng letra"><button type="button" data-size="-1" aria-label="Liitan ang letra">A−</button><button type="button" data-size="1" aria-label="Lakihan ang letra">A+</button></div>
<div class="body">${s.body.split(/\n\s*\n/).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')}</div>
${s.source ? `<p class="meta">Pinagmulan: ${esc(s.source)}</p>` : ''}</article>
${more.length ? `<section class="more"><h2>Basahin din</h2><ul class="grid">${more.map(card).join('')}</ul></section>` : ''}`,
{ desc: s.summary || s.body.slice(0, 150) });

export const login = err => layout('Super Admin', `<form class="panel narrow" method="post"><h1>Mag-login</h1>
${err ? `<p class="notice bad" role="alert">${esc(err)}</p>` : ''}
<label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label><button>Mag-login</button></form>`, { admin: true });

const NOTICES = { save: 'Na-save ang kuwento.', upload: 'Na-upload bilang draft. Suriin muna bago ilathala.', bura: 'Nabura ang kuwento.', status: 'Nabago ang status.' };
export const dashboard = ({ stories, csrf, notice }) => {
  const token = `<input type="hidden" name="csrf" value="${csrf}">`;
  return layout('Super Admin', `
<div class="bar"><h1>Mga kuwento</h1><a class="btn" href="/admin/bago">Magdagdag ng kuwento</a></div>
${Object.hasOwn(NOTICES, notice ?? '') ? `<p class="notice" role="status">${NOTICES[notice]}</p>` : ''}
<p class="meta">${stories.filter(s => s.published).length} nakalathala · ${stories.filter(s => !s.published).length} draft · ${stories.reduce((n, s) => n + s.views, 0)} views</p>
<form class="panel upload" method="post" action="/admin/maramihan" enctype="multipart/form-data">${token}
<label>Mag-upload ng maraming .txt<input type="file" name="files" accept=".txt" multiple required></label><button>I-upload</button>
<p class="meta">Isang file bawat kuwento. Pamagat sa unang linya, kuwento sa ibaba.</p></form>
${stories.length ? `<ul class="rows">${stories.map(s => `<li><div><a href="/admin/kuwento/${s.id}"><strong>${esc(s.title)}</strong></a>
<small>${s.published ? 'Nakalathala' : 'Draft'} · ${esc(s.category)} · ${s.views} views</small></div><div class="acts">
<a href="/kuwento/${esc(s.slug)}">Tingnan</a>
<form method="post" action="/admin/kuwento/${s.id}/lathala">${token}<button class="plain">${s.published ? 'Gawing draft' : 'Ilathala'}</button></form>
<form method="post" action="/admin/kuwento/${s.id}/burahin" data-confirm="Burahin ang “${esc(s.title)}”? Hindi na ito maibabalik.">${token}<button class="plain danger">Burahin</button></form></div></li>`).join('')}</ul>`
    : '<p class="empty">Wala pang kuwento. Mag-upload ng .txt o magdagdag ng una.</p>'}
<form method="post" action="/admin/logout">${token}<button class="plain">Mag-logout</button></form>`, { admin: true });
};

export const editor = ({ story: s, csrf, error: err }) => layout(s.id ? 'I-edit ang kuwento' : 'Bagong kuwento', `
<form class="panel" method="post" enctype="multipart/form-data"><h1>${s.id ? 'I-edit ang kuwento' : 'Bagong kuwento'}</h1>
${err ? `<p class="notice bad" role="alert">${esc(err)}</p>` : ''}<input type="hidden" name="csrf" value="${csrf}">
<label>Pamagat<input name="title" maxlength="160" required value="${esc(s.title)}"></label>
<div class="two"><label>Uri<select name="category">${CATEGORIES.map(c => `<option${c === s.category ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
<label>Rehiyon o lugar<input name="region" maxlength="80" value="${esc(s.region)}"></label></div>
<label>Maikling buod<textarea name="summary" rows="2" maxlength="300">${esc(s.summary)}</textarea></label>
<label>Kuwento<textarea name="body" rows="18" required>
${esc(s.body)}</textarea></label><p class="meta">Mag-iwan ng blangkong linya sa pagitan ng mga talata.</p>
<label>Pinagmulan o may-akda<input name="source" maxlength="300" value="${esc(s.source)}"></label>
<label>Cover (JPG, PNG, WebP)<input type="file" name="cover" accept="image/jpeg,image/png,image/webp"></label>
<label class="check"><input type="checkbox" name="published" value="1"${s.published ? ' checked' : ''}> Ilathala para mabasa ng lahat</label>
<div class="bar"><button>I-save</button><a href="/admin">Bumalik</a></div></form>`, { admin: true });

export const error = msg => layout('Kwentong Bayan', `<div class="empty"><h1>${esc(msg)}</h1><p><a href="/">Bumalik sa mga kuwento</a></p></div>`);
