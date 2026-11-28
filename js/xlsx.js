// 依存ライブラリなしの最小 .xlsx リーダー（セル値＋背景色を取得）。ブラウザの DecompressionStream を使用。
const dec = new TextDecoder('utf-8');

async function inflateRaw(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('xlsx(zip)として読み取れません');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('zip構造が不正です');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    files[name] = { method, csize, off };
    p += 46 + nl + el + cl;
  }
  const read = async name => {
    const f = files[name]; if (!f) return null;
    const ln = dv.getUint16(f.off + 26, true), le = dv.getUint16(f.off + 28, true);
    const data = u8.subarray(f.off + 30 + ln + le, f.off + 30 + ln + le + f.csize);
    return f.method === 0 ? data : inflateRaw(data);
  };
  return { names: Object.keys(files), text: async n => { const d = await read(n); return d ? dec.decode(d) : null; } };
}
const xml = s => new DOMParser().parseFromString(s, 'application/xml');

export const colIdx = s => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
export const colName = n => { let s = ''; while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };

function fillKey(fg) {
  if (!fg) return null;
  if (fg.getAttribute('rgb')) return 'rgb:' + fg.getAttribute('rgb').toUpperCase();
  if (fg.getAttribute('theme') != null) return `theme:${fg.getAttribute('theme')}:${Math.round(parseFloat(fg.getAttribute('tint') || '0') * 100) / 100}`;
  if (fg.getAttribute('indexed') != null) return 'idx:' + fg.getAttribute('indexed');
  return null;
}

/** 先頭シートを読み、{sheetName, cells: Map("B3" -> {v, fill}), merges} を返す */
export async function readWorkbook(buf) {
  const z = await unzip(buf);
  const wb = xml(await z.text('xl/workbook.xml'));
  const sheets = [...wb.getElementsByTagName('sheet')].map(s => ({ name: s.getAttribute('name'), rid: s.getAttribute('r:id') }));
  const rels = xml(await z.text('xl/_rels/workbook.xml.rels'));
  const target = rid => { const r = [...rels.getElementsByTagName('Relationship')].find(x => x.getAttribute('Id') === rid); return 'xl/' + r.getAttribute('Target').replace(/^\/?(xl\/)?/, ''); };
  const sst = [];
  const sx = await z.text('xl/sharedStrings.xml');
  // 文字列本体のみ取得（ふりがな <rPh> は除外）
  const siText = si => [...si.children].map(ch => ch.tagName === 't' ? ch.textContent : ch.tagName === 'r' ? [...ch.children].filter(x => x.tagName === 't').map(x => x.textContent).join('') : '').join('');
  if (sx) for (const si of xml(sx).getElementsByTagName('si')) sst.push(siText(si));
  const st = xml(await z.text('xl/styles.xml'));
  const fills = [...st.getElementsByTagName('fills')[0].getElementsByTagName('fill')].map(f => {
    const pf = f.getElementsByTagName('patternFill')[0];
    if (!pf || pf.getAttribute('patternType') !== 'solid') return null;
    return fillKey(pf.getElementsByTagName('fgColor')[0]);
  });
  const xfs = [...st.getElementsByTagName('cellXfs')[0].getElementsByTagName('xf')].map(x => fills[+x.getAttribute('fillId')] ?? null);
  const out = [];
  for (const sh of sheets) {
    const sd = xml(await z.text(target(sh.rid)));
    const cells = new Map();
    for (const c of sd.getElementsByTagName('c')) {
      const t = c.getAttribute('t'), vEl = c.getElementsByTagName('v')[0], fEl = c.getElementsByTagName('f')[0];
      let v = null;
      if (t === 's' && vEl) v = sst[+vEl.textContent];
      else if (t === 'inlineStr') v = [...c.getElementsByTagName('t')].map(x => x.textContent).join('');
      else if (vEl) v = (t === 'str' || t === 'e' || t === 'b') ? vEl.textContent : Number(vEl.textContent);
      cells.set(c.getAttribute('r'), { v, fill: xfs[+(c.getAttribute('s') || 0)] ?? null, formula: !!fEl });
    }
    out.push({ name: sh.name, cells, merges: [...sd.getElementsByTagName('mergeCell')].map(m => m.getAttribute('ref')) });
  }
  return out;
}
