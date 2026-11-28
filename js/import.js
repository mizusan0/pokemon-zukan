// 既存「ドリームボール全国図鑑」Excelの解析・変換。記号の意味はユーザー確認後に変換する（推測変換しない）。
import { readWorkbook, colIdx, colName } from './xlsx.js';
import { makeHint, computeReview } from './rules.js';

const BLOCKS = [['B', 'C', 'D'], ['G', 'H', 'I'], ['L', 'M', 'N'], ['Q', 'R', 'S'], ['V', 'W', 'X'], ['AA', 'AB', 'AC'], ['AF', 'AG', 'AH']];
const PAGES = [[3, 52], [57, 106], [111, 160], [165, 214]];
const LEGEND_LABELS = ['SV入手', '剣盾入手', 'ソフト無'];   // 背景色の凡例（ラベルの3列右に色見本セル）
const SYMS = ['◎', '〇', '×'];
const normName = s => String(s).replace(/―/g, 'ー').replace(/:/g, '：');

export async function parseExcel(buf, pokedex) {
  const sheets = await readWorkbook(buf);
  const sh = sheets[0], cells = sh.cells;
  const get = a => cells.get(a);
  // 凡例
  const legendFill = {}, legendText = {};
  const used = new Set();
  for (const [addr, c] of cells) {
    if (LEGEND_LABELS.includes(c.v)) {
      const m = addr.match(/^([A-Z]+)(\d+)$/); const sw = get(colName(colIdx(m[1]) + 3) + m[2]);
      if (sw?.fill) legendFill[sw.fill] = c.v;
    }
    if (typeof c.v === 'string' && /^[◎〇×]…/.test(c.v)) legendText[c.v[0]] = c.v;
  }
  const rows = []; const layoutCols = new Set();
  PAGES.forEach(([r0, r1], p) => BLOCKS.forEach(([cs, cn, cname]) => {
    layoutCols.add(cs); layoutCols.add(cn); layoutCols.add(cname);
    for (let r = r0; r <= r1; r++) {
      const s = get(cs + r), n = get(cn + r), nm = get(cname + r);
      if (!(s?.v != null || n?.v != null || nm?.v != null)) continue;
      const fills = [...new Set([n?.fill, nm?.fill].filter(Boolean))];
      rows.push({ cell: cs + r, page: p + 1, dex: n?.v ?? null, name: nm?.v ?? null, symbol: s?.v ?? null,
        fillKeys: fills, fills: fills.map(f => legendFill[f] || ('凡例にない色(' + f + ')')) });
    }
  }));
  const named = rows.filter(r => r.name);
  // 検証
  const dexCount = {}; named.forEach(r => dexCount[r.dex] = (dexCount[r.dex] || 0) + 1);
  const dupes = Object.entries(dexCount).filter(([, v]) => v > 1).map(([k]) => +k);
  const have = new Set(named.map(r => r.dex));
  const missing = pokedex.filter(p => !have.has(p.dex)).map(p => p.dex);
  const byDex = new Map(pokedex.map(p => [p.dex, p]));
  const mismatch = [], renamed = [];
  for (const r of named) {
    const p = byDex.get(r.dex);
    if (!p) { mismatch.push({ dex: r.dex, excel: r.name, app: '(該当なし)' }); continue; }
    if (normName(r.name) !== p.name) mismatch.push({ dex: r.dex, excel: r.name, app: p.name });
    if (r.name !== normName(r.name)) renamed.push({ dex: r.dex, excel: r.name, app: normName(r.name) });
  }
  const bySymbol = {}, cross = {}, unknownSymbols = {};
  for (const r of named) {
    const k = r.symbol ?? '(空欄)'; bySymbol[k] = (bySymbol[k] || 0) + 1;
    if (r.symbol != null && !SYMS.includes(r.symbol)) unknownSymbols[r.symbol] = (unknownSymbols[r.symbol] || 0) + 1;
    const f = r.fills.length ? r.fills.join('+') : '(色なし)'; const ck = k + '|' + f; cross[ck] = (cross[ck] || 0) + 1;
  }
  const unknownFills = {};
  named.forEach(r => r.fills.filter(f => f.startsWith('凡例にない色')).forEach(f => unknownFills[f] = (unknownFills[f] || []).concat(r.dex)));
  // レイアウト外のセル（凡例・合計式以外の値）
  const outside = [];
  for (const [addr, c] of cells) {
    if (c.v == null || c.formula) continue;
    const col = addr.match(/^[A-Z]+/)[0], row = +addr.match(/\d+/)[0];
    const inLayout = layoutCols.has(col) && PAGES.some(([a, b]) => row >= a && row <= b);
    if (!inLayout && !(typeof c.v === 'string' && (LEGEND_LABELS.includes(c.v) || /^[◎〇×]…/.test(c.v) || /^ドリームボール全国図鑑/.test(c.v)))) outside.push(`${addr}=${c.v}`);
  }
  return { sheetName: sh.name, sheetCount: sheets.length, slots: rows.length, rows, named, emptySlots: rows.length - named.length,
    legendFill, legendText, bySymbol, cross, dupes, missing, mismatch, renamed, unknownSymbols, unknownFills, outside,
    maxDex: Math.max(...named.map(r => r.dex)) };
}

/** 1行を所持記録の差分に変換（ユーザー確認済みの解釈）。背景色は所持状況ではなく hint（入手先の目安）にだけ入れる。 */
export function convertRow(r, ch = {}) {
  const o = { normal: null, shiny: null, flags: [], unconfirmed: false, hint: makeHint(r.symbol, r.fills, r.cell) };
  if (r.symbol === '◎') { o.shiny = 'owned'; if (ch.dbl === 'both') o.normal = 'owned'; }
  else if (r.symbol === '〇') { o.normal = 'owned'; o.shiny = 'not'; }
  else if (r.symbol === '×') o.unconfirmed = true;
  o.review = computeReview(o.hint);
  return o;
}
export function previewCounts(analysis, ch) {
  const c = { normalOwned: 0, shinyOwned: 0, shinyNot: 0, unconfirmed: 0, noRecord: 0, hintSv: 0, hintSwsh: 0, hintNone: 0, hintUnknown: 0, review: 0 };
  for (const r of analysis.named) {
    const o = convertRow(r, ch);
    if (o.normal === 'owned') c.normalOwned++; if (o.shiny === 'owned') c.shinyOwned++; if (o.shiny === 'not') c.shinyNot++;
    if (o.unconfirmed) c.unconfirmed++; if (!o.normal && !o.shiny && !o.unconfirmed) c.noRecord++;
    if (o.hint.games.includes('sv')) c.hintSv++; if (o.hint.games.includes('swsh')) c.hintSwsh++; if (o.hint.games.includes('none')) c.hintNone++;
    if (o.hint.unknownFills.length) c.hintUnknown++; if (o.review.length) c.review++;
  }
  return c;
}
