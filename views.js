export const CATEGORIES = ['Kuwentong-bayan', 'Alamat', 'Pabula', 'Epiko', 'Mito', 'Kababalaghan'];

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const time = n => n ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : '';
const size = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${Math.floor(n / 1048576)} MB`;

// Google AdSense: naka-off hangga't walang ADSENSE_CLIENT (ca-pub-...) sa environment. Hindi lumalabas sa admin.
export const ADSENSE = /^ca-pub-\d{10,20}$/.test(process.env.ADSENSE_CLIENT || '') ? process.env.ADSENSE_CLIENT : '';
const adTags = () => ADSENSE ? `<meta name="google-adsense-account" content="${ADSENSE}"><script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE}" crossorigin="anonymous"></script>` : '';

const layout = (title, main, { desc = 'Mga kuwentong-bayan ng Pilipinas na puwedeng panoorin kahit saan.', admin = false } = {}) => `<!doctype html>
<html lang="fil"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
${admin ? '<meta name="robots" content="noindex">' : adTags()}<link rel="stylesheet" href="/style.css"><script src="/${admin ? 'admin' : 'app'}.js" defer></script></head>
<body><header class="top"><a class="brand" href="${admin ? '/admin' : '/'}">Kwentong Bayan${admin ? ' <span>Super Admin</span>' : ''}</a>
${admin ? '<a href="/">Tingnan ang site</a>' : ''}</header><div class="banig" aria-hidden="true"></div>
<main>${main}</main>${admin ? '' : '<footer class="foot"><a href="/privacy">Privacy Policy</a></footer>'}</body></html>`;

const cover = s => s.cover
  ? `<img class="cover" src="/uploads/${esc(s.cover)}" alt="" loading="lazy">`
  : `<div class="cover weave w${CATEGORIES.indexOf(s.category)}" aria-hidden="true"></div>`;
const card = s => `<li><a class="card" href="/kuwento/${esc(s.slug)}">${cover(s)}<h3>${esc(s.title)}</h3>
${s.summary ? `<p>${esc(s.summary)}</p>` : ''}<small>${esc([s.category, s.region, time(s.duration)].filter(Boolean).join(' · '))}</small></a></li>`;

export function home({ stories, total, q, cat, page, pages }) {
  const link = o => {
    const x = Object.entries({ q, uri: cat, ...o }).filter(([, v]) => v);
    return '/' + (x.length ? `?${esc(new URLSearchParams(x))}` : '');
  };
  return layout('Kwentong Bayan', `
<section class="hero"><h1>Mga kuwentong ipinasa, para muling panoorin.</h1>
<form class="search" action="/" role="search">${cat ? `<input type="hidden" name="uri" value="${esc(cat)}">` : ''}
<input type="search" name="q" value="${esc(q)}" placeholder="Pamagat o lugar" aria-label="Maghanap ng kuwento"><button>Hanapin</button></form></section>
<nav class="cats" aria-label="Uri ng kuwento">${['', ...CATEGORIES].map(c => `<a href="${link({ uri: c })}"${c === cat ? ' aria-current="page"' : ''}>${c || 'Lahat'}</a>`).join('')}</nav>
${stories.length ? `<ul class="grid">${stories.map(card).join('')}</ul>`
    : `<p class="empty">${q || cat ? 'Walang tumugma. Sumubok ng ibang salita o uri.' : 'Wala pang nakalathalang video. Bumalik ka ulit.'}</p>`}
${pages > 1 ? `<nav class="pager" aria-label="Mga pahina">${page > 1 ? `<a href="${link({ pahina: page - 1 })}">Nauna</a>` : ''}<span>${page} ng ${pages}</span>${page < pages ? `<a href="${link({ pahina: page + 1 })}">Susunod</a>` : ''}</nav>` : ''}`);
}

export const story = ({ story: s, more }) => layout(`${s.title} | Kwentong Bayan`, `
<article class="watch">${s.published ? '' : '<p class="notice">Draft ito. Ikaw lang ang nakakakita.</p>'}
<video controls playsinline preload="metadata" src="/video/${esc(s.video)}"${s.cover ? ` poster="/uploads/${esc(s.cover)}"` : ''}></video>
<h1>${esc(s.title)}</h1><p class="meta">${esc([s.category, s.region, `${s.views} views`].filter(Boolean).join(' · '))}</p>
${s.summary ? `<p class="about">${esc(s.summary)}</p>` : ''}${s.source ? `<p class="meta">Pinagmulan: ${esc(s.source)}</p>` : ''}</article>
${more.length ? `<section class="more"><h2>Panoorin din</h2><ul class="grid">${more.map(card).join('')}</ul></section>` : ''}`,
{ desc: s.summary || undefined });

export const login = err => layout('Super Admin', `<form class="panel narrow" method="post"><h1>Mag-login</h1>
${err ? `<p class="notice bad" role="alert">${esc(err)}</p>` : ''}
<label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label><button>Mag-login</button></form>`, { admin: true });

const NOTICES = { save: 'Na-save ang kuwento.', upload: 'Na-upload na ang video.', bura: 'Nabura ang kuwento.', status: 'Nabago ang status.' };
export const dashboard = ({ stories, csrf, notice, free, max }) => {
  const token = `<input type="hidden" name="csrf" value="${csrf}">`;
  return layout('Super Admin', `
<h1 class="top-gap">Mga video</h1>
${Object.hasOwn(NOTICES, notice ?? '') ? `<p class="notice" role="status">${NOTICES[notice]}</p>` : ''}
<p class="meta">${stories.filter(s => s.published).length} nakalathala · ${stories.filter(s => !s.published).length} draft · ${stories.reduce((n, s) => n + s.views, 0)} views</p>
<form class="panel upload" id="upload" data-csrf="${csrf}" data-max="${max}">
<label>Mag-upload ng video<input type="file" id="videos" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" multiple required></label>
<label class="check"><input type="checkbox" id="now" checked> Ilathala agad pagkatapos ma-upload</label>
<button>I-upload</button><ul id="progress" aria-live="polite"></ul>
<p class="meta">Galing sa pangalan ng file ang title, at puwede itong i-edit. Hanggang ${size(max)} bawat video. ${size(free)} pa ang libreng storage.</p></form>
${stories.length ? `<ul class="rows">${stories.map(s => `<li><div><a href="/admin/kuwento/${s.id}"><strong>${esc(s.title)}</strong></a>
<small>${!s.video ? 'Lumang text, walang video' : s.published ? 'Nakalathala' : 'Draft'} · ${esc(s.category)} · ${s.views} views</small></div><div class="acts">
${s.video ? `<a href="/kuwento/${esc(s.slug)}">Panoorin</a>
<form method="post" action="/admin/kuwento/${s.id}/lathala">${token}<button class="plain">${s.published ? 'Gawing draft' : 'Ilathala'}</button></form>` : ''}
<a href="/admin/kuwento/${s.id}">I-edit</a>
<form method="post" action="/admin/kuwento/${s.id}/burahin" data-confirm="Burahin ang “${esc(s.title)}”? Hindi na ito maibabalik.">${token}<button class="plain danger">Burahin</button></form></div></li>`).join('')}</ul>`
    : '<p class="empty">Wala pang video. I-upload ang una sa itaas.</p>'}
<form method="post" action="/admin/logout">${token}<button class="plain">Mag-logout</button></form>`, { admin: true });
};

export const editor = ({ story: s, csrf, error: err }) => layout('I-edit ang video', `
<form class="panel" method="post" enctype="multipart/form-data"><h1>I-edit ang video</h1>
${err ? `<p class="notice bad" role="alert">${esc(err)}</p>` : ''}<input type="hidden" name="csrf" value="${csrf}">
<label>Title<input name="title" maxlength="160" required value="${esc(s.title)}"></label>
<div class="two"><label>Uri<select name="category">${CATEGORIES.map(c => `<option${c === s.category ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
<label>Rehiyon o lugar<input name="region" maxlength="80" value="${esc(s.region)}"></label></div>
<label>Paglalarawan (opsyonal)<textarea name="summary" rows="4" maxlength="1000">${esc(s.summary)}</textarea></label>
<label>Pinagmulan o may-akda<input name="source" maxlength="300" value="${esc(s.source)}"></label>
<label>Palitan ang thumbnail (JPG, PNG, WebP)<input type="file" name="cover" accept="image/jpeg,image/png,image/webp"></label>
<label class="check"><input type="checkbox" name="published" value="1"${s.published ? ' checked' : ''}> Ilathala para mapanood ng lahat</label>
<div class="bar"><button>I-save</button><a href="/admin">Bumalik</a></div></form>`, { admin: true });

export const error = msg => layout('Kwentong Bayan', `<div class="empty"><h1>${esc(msg)}</h1><p><a href="/">Bumalik sa mga kuwento</a></p></div>`);

export const privacy = () => layout('Privacy Policy · Kwentong Bayan', `<article class="panel"><h1>Privacy Policy</h1>
<p>Hindi kailangang gumawa ng account para manood. Hindi kami humihingi ng pangalan, email o iba pang personal na impormasyon sa mga manonood.</p>
<p>Binibilang lang namin kung ilang beses napanood ang bawat video. Walang kasamang impormasyon kung sino ang nanood.</p>
${ADSENSE ? `<h2>Mga ad</h2>
<p>Gumagamit ang site na ito ng Google AdSense para magpakita ng mga ad. Gumagamit ang Google at ang mga partner nito ng cookies para magpakita ng mga ad batay sa mga dati mong pagbisita sa site na ito at sa ibang site.</p>
<p>Puwede mong i-off ang personalized na ad sa <a href="https://adssettings.google.com" rel="noopener">Google Ad Settings</a>. Alamin kung paano ginagamit ng Google ang data sa <a href="https://policies.google.com/technologies/partner-sites" rel="noopener">policies.google.com/technologies/partner-sites</a>.</p>` : ''}
<p><a href="/">Bumalik sa mga kuwento</a></p></article>`, { desc: 'Privacy Policy ng Kwentong Bayan.' });
