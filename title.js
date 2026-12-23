const SMALL = new Set(['ang', 'ng', 'mga', 'sa', 'at', 'na', 'ni', 'nina', 'si', 'sina', 'kay', 'kina', 'o', 'para', 'the', 'of', 'and']);
// Mga pangalang gawa ng phone o editing app, gaya ng VID_20261223_101500.mp4.
const NOISE = /^(vid|mov|img|pxl|dsc|video|whatsapp|screen|screenrecorder|recording|inshot|capcut|lv|fb|wa|at|am|pm|\p{L}*\d[\p{L}\d]*)$/iu;

export function titleFrom(filename) {
  const words = filename.normalize('NFC').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\(\d+\)\s*$/, '')
    .replace(/[_\-.\s]+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.filter(w => !NOISE.test(w)).join('').replace(/[^\p{L}]/gu, '').length < 3) return '';
  return words.map((w, i) => {
    const low = w.toLowerCase();
    if (i && SMALL.has(low)) return low;
    return w === low || w === w.toUpperCase() ? low.replace(/\p{L}/u, c => c.toUpperCase()) : w;
  }).join(' ').slice(0, 160);
}

export const categoryFrom = title => /\balamat\b/i.test(title) ? 'Alamat'
  : /\bpabula\b/i.test(title) ? 'Pabula' : /\bepiko\b/i.test(title) ? 'Epiko'
  : /\bmito\b/i.test(title) ? 'Mito' : /\b(aswang|multo|tikbalang|kapre|kababalaghan)\b/i.test(title) ? 'Kababalaghan' : 'Kuwentong-bayan';
