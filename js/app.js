import * as DB from './db.js';
import { migrateRecord } from './db.js';
import * as API from './pokeapi.js';
import { GAME_LABEL, computeReview } from './rules.js';

/* ============ 定数・ユーティリティ ============ */
const APP_VER = '2.0.0（第2段階）';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(4, '0');
// 画像は全て PokéAPI Sprites の Pokémon HOME 形式。取得元だけ切り替え可能（同一画像・同一ID体系）
const IMG_SRC = { raw: 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/home/', cdn: 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/home/', local: 'img/home/' };
const imgUrl = (id, shiny) => `${IMG_SRC[S.settings.imageSource] || IMG_SRC.raw}${shiny ? 'shiny/' : ''}${id}.png`;
const DEF_INC = { base: true, regional: true, gender: true, cosmetic: true, other: true, mega: false, gmax: false, battle: false };
const CAT = { base: '基本の姿', regional: 'リージョンフォーム', gender: '性別による違い', cosmetic: '模様・色などの違い', other: 'その他のフォルム', mega: 'メガシンカ', gmax: 'キョダイマックス', battle: '戦闘中のみの姿' };
const TYPES18 = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];
const typeJa = t => S.lookup['type:' + t]?.ja || t;
const toKata = s => String(s).normalize('NFKC').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60)).toLowerCase();
const FLAGS = [['evolve', '進化待ち'], ['hatch', '孵化待ち'], ['hunting', '厳選中'], ['trade', '交換希望'], ['untouched', '未着手']];
const ICON = {
  ball: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9" fill="none"/><path d="M3 12h18" fill="none"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/></svg>',
  spark: '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" fill="currentColor"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4" stroke-linecap="round"/></svg>',
};
const NAV = [
  ['home', 'ホーム', 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  ['dex', '全国図鑑', 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
  ['games', 'ソフト別', 'M6 3h12v18H6zM9 7h6M9 11h6'],
  ['box', 'ボックス', 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10'],
  ['events', 'イベント', 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'],
  ['settings', '設定', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'],
];

/* ============ 状態 ============ */
const S = {
  pokedex: [], byDex: new Map(), gens: [], records: new Map(), settings: {}, missing: new Set(), histCount: 0,
  index: new Map(), lookup: {}, cache: { species: new Map() }, dataInfo: null, nameCheck: [],
  ui: { q: '', gens: new Set(), flt: new Set(), types: new Set(), sort: 'dex', select: false, sel: new Set(), scrollY: 0, tab: 'info', shiny: false, formSel: new Map(), flavor: {} },
};
const K = (d, f = 'base') => `${d}:${f}`;
const recOf = d => S.records.get(d + ':base') || null;
const newRec = (d, form = 'base') => ({ v: 2, key: K(d, form), dex: d, form, normal: null, shiny: null, flags: [], date: '', game: '', method: '', count: null, place: '', memo: '', fav: false, updated: Date.now(), src: null, hint: null, review: [], manual: {} });
const curForm = dx => S.ui.formSel.get(dx) || 'base';
const isN = r => r?.normal === 'owned', isS = r => r?.shiny === 'owned';
const setting = (k, d) => S.settings[k] ?? d;
async function save(k, v) { S.settings[k] = v; try { await DB.putSetting(k, v); } catch (e) { console.warn(e); } }

/* ============ トースト・シート ============ */
let toastTimer;
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button data-toast="act">${esc(action.label)}</button>` : '');
  t.classList.add('show');
  t.onclick = e => { if (e.target.dataset.toast === 'act') { action.fn(); t.classList.remove('show'); } };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2800);
}
function openSheet(html, onMount) {
  closeSheet();
  const h = $('#sheetHost');
  h.innerHTML = `<div class="sheet-bg"><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  h.firstChild.addEventListener('mousedown', e => { if (e.target === h.firstChild) closeSheet(); });
  if (onMount) onMount(h.querySelector('.sheet'));
  return h.querySelector('.sheet');
}
const closeSheet = () => { $('#sheetHost').innerHTML = ''; };

/* ============ 変更処理（全て履歴に積み、取り消し可能） ============ */
const core = r => JSON.stringify({ ...r, updated: 0 });
// 変更は必ず直列に実行する（連続操作で「古い状態を元にした上書き」が起きないように）
let mutateQueue = Promise.resolve();
const mutate = (label, items, fn, opts) => (mutateQueue = mutateQueue.then(() => doMutate(label, items, fn, opts === true ? { quiet: true } : (opts || {}))).catch(e => { console.error(e); toast('保存に失敗しました：' + e.message); return 0; }));
async function doMutate(label, items, fn, { quiet, imp } = {}) {
  const now = Date.now(), changes = [];
  for (const it of items) {
    const key = typeof it === 'number' ? K(it) : it, [ds, form] = key.split(':'), d = +ds;
    const before = S.records.get(key) || null, draft = before ? structuredClone(before) : newRec(d, form);
    fn(draft);
    if (!imp) {   // 画面から手で変更した項目は「手動」として記録（Excel再取り込みで上書きしない）
      draft.manual = { ...(draft.manual || {}) };
      for (const f of ['normal', 'shiny', 'game']) if ((before?.[f] ?? null) !== (draft[f] ?? null)) draft.manual[f] = true;
      if (JSON.stringify(before?.flags || []) !== JSON.stringify(draft.flags)) draft.manual.flags = true;
    }
    if (before ? core(before) === core(draft) : core(draft) === core(newRec(d, form))) continue;
    draft.updated = now; changes.push({ key: draft.key, before, after: draft });
  }
  if (!changes.length) return 0;
  await DB.commit(label, changes);
  for (const c of changes) S.records.set(c.key, c.after);
  S.histCount = (await DB.listHistory()).length; updateUndoBtn();
  if (!quiet) refresh();          // 入力欄の編集中は再描画しない（フォーカスと入力内容を守る）
  toast(label, { label: '元に戻す', fn: doUndo });
  return changes.length;
}
async function doUndo() {
  const h = await DB.undoLast();
  if (!h) return toast('元に戻せる操作はありません');
  for (const c of h.changes) c.before ? S.records.set(c.key, c.before) : S.records.delete(c.key);
  S.histCount = (await DB.listHistory()).length; updateUndoBtn(); refresh();
  toast('元に戻しました：' + h.label);
}
function updateUndoBtn() { $('#undoBtn').hidden = !S.histCount; }

/* ============ 集計 ============ */
function stats() {
  const total = S.pokedex.length, st = { total, n: 0, s: 0, any: 0, none: 0, unconf: 0, fav: 0, flags: {}, gen: {} };
  FLAGS.forEach(([k]) => st.flags[k] = 0);
  for (const g of S.gens) st.gen[g.gen] = { total: g.to - g.from + 1, any: 0, s: 0, n: 0 };
  for (const p of S.pokedex) {
    const r = recOf(p.dex), n = isN(r), s = isS(r), g = st.gen[p.gen];
    if (n) { st.n++; g.n++; } if (s) { st.s++; g.s++; } if (n || s) { st.any++; g.any++; } else st.none++;
    if (r?.src?.unconfirmed) st.unconf++; if (r?.fav) st.fav++;
    for (const [k] of FLAGS) if (r?.flags?.includes(k)) st.flags[k]++;
  }
  return st;
}

/* ============ 画像 ============ */
function imgBox(p, shiny, extra = '') {
  const bad = S.missing.has(p.img + (shiny ? ':s' : ':n'));
  return `<div class="imgwrap ${bad ? 'bad' : ''} ${extra}">${bad ? '' : `<img src="${imgUrl(p.img, shiny)}" alt="${esc(p.name)}" loading="lazy" decoding="async" data-id="${p.img}" data-sh="${shiny ? 1 : 0}">`}</div>`;
}
let missTimer;
document.addEventListener('error', e => {
  const t = e.target;
  if (t.tagName !== 'IMG' || !t.dataset.id) return;
  t.parentElement.classList.add('bad');
  if (navigator.onLine) {
    const mk = t.dataset.id + (t.dataset.sh === '1' ? ':s' : ':n'), fresh = !S.missing.has(mk); S.missing.add(mk);
    if (fresh && currentRoute.startsWith('dex/') && t.closest('.dhero')) setTimeout(() => currentRoute.startsWith('dex/') && viewDetail(+currentRoute.split('/')[1], true), 50);   // 再読み込みボタンを出す
    clearTimeout(missTimer); missTimer = setTimeout(() => DB.putMeta('missingImages', [...S.missing]), 1200);
  }
}, true);

/* ============ ルーター ============ */
let cleanup = null, currentRoute = '';
function route() {
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [name, arg] = h.split('/');
  if (cleanup) { cleanup(); cleanup = null; }
  const prev = currentRoute; currentRoute = h;
  renderNav(name);
  const v = $('#view'); v.style.animation = 'none'; void v.offsetWidth; v.style.animation = '';
  ({ home: viewHome, dex: arg ? () => viewDetail(+arg) : viewDex, games: () => viewPlanned('ソフト別図鑑', '第3段階', ['所持ソフト・DLCの登録', 'ソフトごとの出現・ドリームボール入手可否', '自分のソフトで入手できるポケモンの自動抽出']),
    box: () => viewPlanned('ボックス', '第5段階', ['6列×5行・30匹単位の仮想ボックス', 'ドラッグ＆ドロップでの配置変更', '実際のPokémon HOMEでの保管場所の記録']),
    events: () => viewPlanned('イベント', '第4段階', ['開催予定／開催中／開催終了の分類', '色違い確定レイド・限定配布などの情報', '公式情報へのリンク']), settings: viewSettings }[name] || viewHome)();
  if (!(name === 'dex' && !arg)) window.scrollTo(0, 0);
  v.focus({ preventScroll: true });
}
function renderNav(on) {
  const items = NAV.map(([id, label, d]) => `<a href="#/${id}" class="${on === id ? 'on' : ''}" ${on === id ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24"><path d="${d}"/></svg><span>${label}</span></a>`).join('');
  $('#bottom').className = 'nav'; $('#bottom').innerHTML = items;
  $('#side').className = 'nav';
  $('#side').innerHTML = `<div class="brand"><img src="icons/dreamball.svg" alt=""><div><b>ポケモン全国図鑑</b><small>ドリームボールコレクション</small></div></div>` + items.replace(/>ソフト別</g, '>ソフト別図鑑<');
}
function refresh() {
  const name = currentRoute.split('/')[0] || 'home', arg = currentRoute.split('/')[1];
  if (name === 'dex' && !arg) { applyFilters(); paintList(true); updateBulk(); }
  else if (name === 'dex' && arg) viewDetail(+arg, true);
  else if (name === 'home') viewHome(true);
  else if (name === 'settings') viewSettings(true);
}

/* ============ ホーム ============ */
function donut(any, shiny, total) {   // any=通常色または色違いを所持する種数 / shiny=うち色違い所持
  const R = 52, C = 2 * Math.PI * R, seg = (v, off, col) => `<circle cx="64" cy="64" r="${R}" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${(v / total) * C} ${C}" stroke-dashoffset="${-off / total * C}" transform="rotate(-90 64 64)"/>`;
  return `<svg class="donut" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="収集状況の円グラフ（金：色違い所持、白：通常色のみ所持）">
    <circle cx="64" cy="64" r="${R}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="16"/>${seg(shiny, 0, '#ffe08a')}${seg(any - shiny, shiny, '#fff')}
    <text x="64" y="62" text-anchor="middle" fill="#fff" font-size="26" font-weight="700">${Math.round(any / total * 1000) / 10}%</text>
    <text x="64" y="82" text-anchor="middle" fill="#fff" font-size="11" opacity=".9">所持（種数）</text></svg>`;
}
function viewHome() {
  const st = stats(), pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
  const hasData = S.records.size > 0;
  const inc = { ...DEF_INC, ...(S.settings.formInclude || {}), base: true };
  let fs = null; if (S.index.size) { fs = { tot: 0, own: 0 }; for (const p of S.pokedex) { const ix = S.index.get(p.dex), list = ix?.forms || [['base', 'base']]; for (const [k, cat] of list) { if (!inc[cat]) continue; fs.tot++; const r = S.records.get(K(p.dex, k)); if (isN(r) || isS(r)) fs.own++; } } }
  const plan = { sv: 0, swsh: 0, nogame: 0 }; let nrev = 0;
  for (const p of S.pokedex) { const r = recOf(p.dex); if (!r) continue; if (r.review?.length) nrev++; if (isS(r)) continue; for (const k of Object.keys(plan)) if (FILTERS[k][1](r, p)) plan[k]++; }
  const stat = (v, l, na) => `<div class="stat ${na ? 'na' : ''}"><b>${v}</b><span>${l}</span></div>`;
  const na = '—';
  const recent = [...S.records.values()].filter(r => isN(r) || isS(r)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updated - a.updated).slice(0, 8);
  const prog = (l, a, b, gold) => `<div class="prow"><span>${l}</span><div class="bar ${gold ? 'gold' : ''}"><i style="width:${pct(a, b)}%"></i></div><span class="v">${a}/${b}</span></div>`;
  $('#view').innerHTML = `
  <section class="hero">${donut(st.any, st.s, st.total)}
    <div style="flex:1;min-width:200px"><h1>ドリームボール全国図鑑</h1>
    <p>${hasData ? `通常色 ${st.n}種・色違い ${st.s}種を所持（全${st.total}種）` : 'まだ所持データがありません。設定からExcelを取り込むか、全国図鑑で登録してください。'}</p>
    <p class="small" style="margin-top:8px"><a href="#/dex" style="color:#fff">全国図鑑を開く →</a>${hasData ? '' : ' ／ <a href="#/settings" style="color:#fff">Excelを取り込む →</a>'}</p></div></section>
  <div class="stats">
    ${stat(st.total, '全国図鑑総数')}${stat(st.n, '通常色所持数')}${stat(st.s, '色違い所持数')}${stat(st.none, '未所持数')}
    ${stat(st.flags.evolve, '進化待ち')}${stat(st.flags.hatch, '孵化待ち')}${stat(st.flags.hunting, '厳選中')}${stat(st.flags.trade, '交換希望')}
    ${stat(st.unconf, '情報未確認（Excelの×）')}${stat(na, 'ドリームボール入手可能種数', 1)}${stat(na, '色違い入手可能種数', 1)}${stat(na, '入手不可数 / 過去限定数', 1)}
  </div>
  <p class="small muted" style="margin:6px 2px">「—」の項目は、ソフト別の入手可否データ（第3段階）を取り込むまで集計できません。推測で数字は出しません。</p>
  <div class="panel" style="margin-top:12px"><h2>収集率</h2>
    ${prog('全国図鑑全体', st.any, st.total)}${prog('色違い（全体）', st.s, st.total, 1)}
    ${fs ? prog('全フォルムを含めた収集率', fs.own, fs.tot) : '<p class="small muted">全フォルムを含めた収集率は、図鑑データ取得後（設定）に表示されます。</p>'}
    <details><summary>分母・分子・計算方法</summary><div class="small muted" style="margin-top:6px">
      全国図鑑全体 ＝ 通常色または色違いを所持している種数 ÷ 全国図鑑総数（${st.total}）。色違い（全体）＝ 色違いを所持している種数 ÷ ${st.total}。
      全フォルムを含めた収集率 ＝ 収集対象のフォルム（設定で選択。初期はメガシンカ・キョダイマックス・戦闘中のみの姿を除く）のうち通常色または色違いを所持している数 ÷ 収集対象フォルムの総数${fs ? `（${fs.tot}）` : ''}。
      入手可否データがないため分母は「全種」です。入手不可・過去限定・情報未確認を除いた達成率は、入手可否データ取込後（第3段階）に追加します。</div></details></div>
  <div class="panel"><h2>次に集める候補（Excelの入手先目安）</h2><p class="small muted">「色違い未所持」のポケモンを、Excelに記録した入手先の目安で数えています（調査・検証済みの入手可否ではありません）。</p>
    ${[['sv', 'SVで入手可能'], ['swsh', '剣盾で入手可能'], ['nogame', '対象ソフトなし']].map(([k, l]) => `<div class="prow" style="grid-template-columns:1fr auto auto"><span>${l}</span><b>${plan[k]}種</b><button class="btn" data-act="plan" data-v="${k}">図鑑で見る</button></div>`).join('')}
    ${nrev ? `<p class="small" style="margin-top:8px">確認対象：<b>${nrev}</b>件（記号と背景色の矛盾など）→ <a href="#/settings">設定で確認</a></p>` : ''}</div>
  <div class="panel"><h2>世代別の収集率</h2>${S.gens.map(g => prog(`${g.label}<br><span class="small muted">${g.region}</span>`, st.gen[g.gen].any, st.gen[g.gen].total)).join('')}</div>
  <div class="panel"><h2>最近更新したポケモン</h2>${recent.length ? `<div class="row" style="gap:8px">${recent.map(r => { const p = S.byDex.get(r.dex); return `<a href="#/dex/${p.dex}" style="text-decoration:none;color:inherit;width:78px;text-align:center">${imgBox(p, isS(r))}<div class="small">${esc(p.name)}</div></a>`; }).join('')}</div>` : '<p class="muted small">所持登録したポケモンがここに表示されます。</p>'}</div>
  <p class="small muted" style="margin-top:14px">本アプリは非公式の個人用アプリです。ポケモンに関する画像・名称等の権利は任天堂・ゲームフリーク・クリーチャーズ・ポケモンに帰属します。</p>`;
}

function viewPlanned(title, phase, items) {
  $('#view').innerHTML = `<div class="panel"><h2>${title}</h2><p class="muted">この画面は<b>${phase}</b>で実装予定です（現在は未実装）。</p><ul class="muted">${items.map(i => `<li>${i}</li>`).join('')}</ul>
  <p class="small muted">推測データで見せかけの画面を作らないため、実装まで機能は表示しません。</p></div>`;
}

/* ============ 全国図鑑（一覧） ============ */
const FILTERS = {
  n: ['通常色所持', r => isN(r)], s: ['色違い所持', r => isS(r)], sNot: ['色違い未所持', r => !isS(r)], none: ['未所持（通常・色違いとも）', r => !isN(r) && !isS(r)],
  evolve: ['進化待ち', r => r?.flags?.includes('evolve')], hatch: ['孵化待ち', r => r?.flags?.includes('hatch')], hunting: ['厳選中', r => r?.flags?.includes('hunting')],
  trade: ['交換希望', r => r?.flags?.includes('trade')], untouched: ['未着手', r => r?.flags?.includes('untouched')], fav: ['お気に入り', r => r?.fav], unconf: ['情報未確認（Excelの×）', r => r?.src?.unconfirmed],
  sv: ['SVで入手可能（Excel目安）', r => r?.hint?.games?.includes('sv')], swsh: ['剣盾で入手可能（Excel目安）', r => r?.hint?.games?.includes('swsh')], nogame: ['対象ソフトなし（Excel目安）', r => r?.hint?.games?.includes('none')],
  review: ['確認対象（Excelの矛盾・不明な色）', r => r?.review?.length > 0],
  legend: ['伝説のポケモン', (r, p) => S.index.get(p.dex)?.legendary], mythical: ['幻のポケモン', (r, p) => S.index.get(p.dex)?.mythical],
};
const SORTS = [['dex', '全国図鑑番号順'], ['name', '名前順'], ['gen', '世代順'], ['date', '入手日順'], ['upd', '更新日順'], ['own', '所持状況順'], ['bst', '種族値合計順']];
const collator = new Intl.Collator('ja');
let filtered = [], paintState = { first: -1, last: -1, cols: 0 };

function applyFilters() {
  const u = S.ui, q = u.q.trim();
  const qk = q ? toKata(q) : '', ql = q.toLowerCase(), qn = /^#?\d+$/.test(q) ? +q.replace('#', '') : null;
  const list = S.pokedex.filter(p => {
    if (u.gens.size && !u.gens.has(p.gen)) return false;
    if (u.types.size) { const t = S.index.get(p.dex)?.types; if (!t || ![...u.types].some(x => t.includes(x))) return false; }
    const r = recOf(p.dex);
    for (const k of u.flt) if (!FILTERS[k][1](r, p)) return false;
    if (q) { if (qn !== null) return p.dex === qn; return p._k.includes(qk) || (S.index.get(p.dex)?.en || '').toLowerCase().includes(ql); }
    return true;
  });
  const own = p => { const r = recOf(p.dex); return isS(r) ? 2 : isN(r) ? 1 : 0; };
  const cmp = {
    dex: (a, b) => a.dex - b.dex, name: (a, b) => collator.compare(a.name, b.name) || a.dex - b.dex, gen: (a, b) => a.gen - b.gen || a.dex - b.dex,
    date: (a, b) => (recOf(b.dex)?.date || '').localeCompare(recOf(a.dex)?.date || '') || a.dex - b.dex,
    upd: (a, b) => (recOf(b.dex)?.updated || 0) - (recOf(a.dex)?.updated || 0) || a.dex - b.dex, own: (a, b) => own(b) - own(a) || a.dex - b.dex,
    bst: (a, b) => (S.index.get(b.dex)?.bst || 0) - (S.index.get(a.dex)?.bst || 0) || a.dex - b.dex,
  }[u.sort];
  filtered = list.sort(cmp);
}
const activeFilterCount = () => S.ui.gens.size + S.ui.flt.size + S.ui.types.size;

function viewDex() {
  if (cleanup) { cleanup(); cleanup = null; }
  const u = S.ui, dm = setting('displayMode', 'link'), vm = setting('viewMode', 'grid');
  $('#view').innerHTML = `
  <div class="toolbar">
    <div class="l1"><label class="searchbox">${ICON.search}<input type="search" id="q" placeholder="名前・番号・英語名" value="${esc(u.q)}" autocomplete="off" enterkeyhint="search" aria-label="検索"></label>
      <button class="btn" data-act="filter" aria-label="絞り込み">絞り込み <span class="badge" id="fbadge" ${activeFilterCount() ? '' : 'hidden'}>${activeFilterCount()}</span></button></div>
    <div class="l2">
      <div class="seg" role="group" aria-label="画像表示モード"><button data-act="dmode" data-v="link" class="${dm === 'link' ? 'on' : ''}">所持連動</button><button data-act="dmode" data-v="normal" class="${dm === 'normal' ? 'on' : ''}">通常色</button><button data-act="dmode" data-v="shiny" class="${dm === 'shiny' ? 'on' : ''}">色違い</button></div>
      <select id="sort" aria-label="並べ替え" style="width:auto">${SORTS.filter(x => x[0] !== 'bst' || S.index.size).map(([k, l]) => `<option value="${k}" ${u.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="seg"><button data-act="vmode" data-v="grid" class="${vm === 'grid' ? 'on' : ''}">グリッド</button><button data-act="vmode" data-v="list" class="${vm === 'list' ? 'on' : ''}">一覧</button></div>
      <button class="chip ${u.select ? 'on' : ''}" data-act="select">${u.select ? '選択を終了' : '選択'}</button>
    </div>
  </div>
  <div class="countline" id="countline"></div><div id="vlist"></div>`;
  $('#q').addEventListener('input', e => { u.q = e.target.value; applyFilters(); window.scrollTo(0, 0); paintList(true); });
  $('#sort').addEventListener('change', e => { u.sort = e.target.value; applyFilters(); window.scrollTo(0, 0); paintList(true); });
  applyFilters(); paintState = { first: -1, last: -1, cols: 0 };
  paintList(true);
  window.scrollTo(0, u.scrollY || 0); paintList(true);
  let raf = 0; const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => paintList(false)); };
  const onResize = () => { paintState.cols = 0; paintList(true); };
  window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', onResize);
  cleanup = () => { u.scrollY = window.scrollY; window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize); removeBulk(); };
  updateBulk();
}

function formProgress(dex) {
  const ix = S.index.get(dex); if (!ix?.forms) return null;
  const inc = { ...DEF_INC, ...(S.settings.formInclude || {}), base: true }; let tot = 0, own = 0;
  for (const [k, cat] of ix.forms) { if (!inc[cat]) continue; tot++; const r = S.records.get(K(dex, k)); if (isN(r) || isS(r)) own++; }
  return tot > 1 ? { own, tot } : null;
}
function cardHtml(p, mode, vm, selected) {
  const r = recOf(p.dex), n = isN(r), s = isS(r);
  const shinyImg = mode === 'shiny' || (mode === 'link' && s);
  const sil = mode === 'link' && !n && !s;
  const st = s ? 'st-shiny' : n ? 'st-normal' : '';
  const chips = `<div class="chips"><button class="n ${n ? 'on' : ''}" data-act="tn" data-dex="${p.dex}" aria-pressed="${n}" aria-label="${esc(p.name)} 通常色">${ICON.ball}</button><button class="s ${s ? 'on' : ''}" data-act="ts" data-dex="${p.dex}" aria-pressed="${s}" aria-label="${esc(p.name)} 色違い">${ICON.spark}</button></div>`;
  const dots = r?.flags?.length ? `<div class="dots" title="${r.flags.map(f => FLAGS.find(x => x[0] === f)?.[1]).join('・')}">${r.flags.map(() => '<i></i>').join('')}</div>` : '';
  const rib = r?.src?.unconfirmed && !n && !s ? '<span class="ribbon">未確認</span>' : '';
  const fp = formProgress(p.dex);
  const no = `<div class="no"><span>No.${pad(p.dex)}</span><span>${fp ? `<span class="fc" title="フォルム収集状況">◧${fp.own}/${fp.tot}</span>` : ''}${r?.fav ? '<span class="fav">♥</span>' : ''}</span></div>`;
  if (vm === 'list') return `<div class="card lrow ${st} ${selected ? 'sel' : ''}" data-dex="${p.dex}" role="link" tabindex="0">${imgBox(p, shinyImg, sil ? 'sil' : '')}<div class="info">${no}<div class="nm">${esc(p.name)}</div></div>${chips}</div>`;
  return `<div class="card ${st} ${selected ? 'sel' : ''}" data-dex="${p.dex}" role="link" tabindex="0">${no}${dots}${imgBox(p, shinyImg, sil ? 'sil' : '')}${rib}<div class="nm">${esc(p.name)}</div>${chips}</div>`;
}
function paintList(force) {
  const host = $('#vlist'); if (!host) return;
  const vm = setting('viewMode', 'grid'), mode = setting('displayMode', 'link'), W = host.clientWidth || 320, gap = 8;
  let cols, rowH;
  if (vm === 'list') { cols = W >= 900 ? 2 : 1; rowH = 76; }
  else { const min = W >= 900 ? 124 : W >= 600 ? 120 : 100; cols = Math.max(3, Math.floor((W + gap) / (min + gap))); const cw = (W - gap * (cols - 1)) / cols; rowH = Math.round(cw + 78 + gap); }
  const rows = Math.ceil(filtered.length / cols);
  host.style.height = rows * rowH + 'px';
  $('#countline').textContent = `${filtered.length}件 / 全${S.pokedex.length}件` + (S.ui.select ? `（${S.ui.sel.size}件選択中）` : '');
  const fb = $('#fbadge'); if (fb) { fb.hidden = !activeFilterCount(); fb.textContent = activeFilterCount(); }
  if (!filtered.length) { host.style.height = 'auto'; host.innerHTML = '<div class="empty">条件に合うポケモンがいません。<br><button class="btn" data-act="clearfilter" style="margin-top:10px">絞り込みを解除</button></div>'; paintState = { first: -1, last: -1, cols: 0 }; return; }
  const absTop = host.getBoundingClientRect().top + window.scrollY;
  const y0 = window.scrollY - absTop - 700, y1 = window.scrollY + window.innerHeight - absTop + 700;
  const r0 = Math.max(0, Math.floor(y0 / rowH)), r1 = Math.min(rows - 1, Math.ceil(y1 / rowH));
  if (!force && paintState.first === r0 && paintState.last === r1 && paintState.cols === cols) return;
  paintState = { first: r0, last: r1, cols };
  let html = '';
  for (let r = r0; r <= r1; r++) {
    let cells = '';
    for (let c = 0; c < cols; c++) { const p = filtered[r * cols + c]; if (p) cells += cardHtml(p, mode, vm, S.ui.sel.has(p.dex)); }
    html += `<div class="vrow" style="top:${r * rowH}px;height:${rowH - gap}px;grid-template-columns:repeat(${cols},minmax(0,1fr))">${cells}</div>`;
  }
  host.innerHTML = html;
}

/* 絞り込みシート */
function openFilter() {
  const u = S.ui;
  const chip = (grp, k, l) => `<button class="chip ${u[grp].has(k) ? 'on' : ''}" data-fk="${grp}:${k}">${l}</button>`;
  const body = () => `<h2>絞り込み</h2>
    <h3>世代（地方）</h3><div class="chipset">${S.gens.map(g => chip('gens', g.gen, `${g.label.replace('第', '').replace('世代', '')}世代 ${g.region}`)).join('')}</div>
    ${S.index.size ? `<h3>タイプ（いずれか）</h3><div class="chipset">${TYPES18.map(t => chip('types', t, typeJa(t))).join('')}</div>` : ''}
    <h3>所持状況</h3><div class="chipset">${['n', 's', 'sNot', 'none'].map(k => chip('flt', k, FILTERS[k][0])).join('')}</div>
    <h3>収集の進み具合</h3><div class="chipset">${['evolve', 'hatch', 'hunting', 'trade', 'untouched'].map(k => chip('flt', k, FILTERS[k][0])).join('')}</div>
    <h3>入手先の目安（Excel由来・未検証）</h3><div class="chipset">${['sv', 'swsh', 'nogame'].map(k => chip('flt', k, FILTERS[k][0])).join('')}</div>
    <p class="small muted" style="margin-top:6px">例：「色違い未所持」＋「SVで入手可能」で、次に集める候補を絞れます。</p>
    <h3>その他</h3><div class="chipset">${['fav', 'unconf', 'review'].concat(S.index.size ? ['legend', 'mythical'] : []).map(k => chip('flt', k, FILTERS[k][0])).join('')}</div>
    <p class="note" style="margin-top:14px">ソフト別・DLC・ドリームボール入手可否での絞り込みは、検証済みの入手可否データを取り込む第3段階で追加します。${S.index.size ? '' : 'タイプ・伝説/幻の絞り込みは、設定から図鑑データを取得すると使えます。'}</p>
    <div class="foot"><button class="btn" data-sh="clear">すべて解除</button><button class="btn primary" data-sh="close" id="fcount"></button></div>`;
  const sh = openSheet(body(), sh => paint(sh));
  function paint(sh) { applyFilters(); sh.querySelector('#fcount').textContent = `${filtered.length}件を表示`; }
  sh.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fk) { const [g, k] = b.dataset.fk.split(':'), key = g === 'gens' ? +k : k; u[g].has(key) ? u[g].delete(key) : u[g].add(key); b.classList.toggle('on'); paint(sh); }
    else if (b.dataset.sh === 'clear') { u.gens.clear(); u.flt.clear(); u.types.clear(); sh.innerHTML = body(); paint(sh); }
    else if (b.dataset.sh === 'close') { closeSheet(); window.scrollTo(0, 0); paintList(true); }
  });
}

/* 一括操作 */
function updateBulk() {
  removeBulk();
  if (!S.ui.select) return;
  const b = document.createElement('div'); b.id = 'bulkbar';
  b.innerHTML = `<b>${S.ui.sel.size}件選択</b><button class="btn" data-bulk="all">表示中をすべて選択</button><button class="btn" data-bulk="none">選択解除</button><button class="btn primary" data-bulk="menu" ${S.ui.sel.size ? '' : 'disabled'}>一括変更…</button>`;
  b.addEventListener('click', e => {
    const k = e.target.closest('[data-bulk]')?.dataset.bulk; if (!k) return;
    if (k === 'all') filtered.forEach(p => S.ui.sel.add(p.dex)); else if (k === 'none') S.ui.sel.clear(); else if (k === 'menu') return bulkMenu();
    paintList(true); updateBulk();
  });
  document.body.appendChild(b);
}
const removeBulk = () => $('#bulkbar')?.remove();
function bulkMenu() {
  const ds = [...S.ui.sel];
  const row = (l, a, b) => `<tr><td>${l}</td><td><button class="btn" data-b="${a}">付ける／所持にする</button></td><td><button class="btn" data-b="${b}">外す／未所持に戻す</button></td></tr>`;
  const sh = openSheet(`<h2>${ds.length}件を一括変更</h2><table class="t">${row('通常色', 'n+', 'n-')}${row('色違い', 's+', 's-')}${FLAGS.map(([k, l]) => row(l, k + '+', k + '-')).join('')}${row('お気に入り', 'fav+', 'fav-')}</table>
    <p class="small muted">変更後は画面上部の「元に戻す」で取り消せます。</p><div class="foot"><button class="btn" data-b="x">閉じる</button></div>`);
  sh.addEventListener('click', async e => {
    const code = e.target.closest('[data-b]')?.dataset.b; if (!code) return;
    closeSheet(); if (code === 'x') return;
    if (!confirm(`選択した${ds.length}件をまとめて変更します。よろしいですか？\n（変更後は「元に戻す」で取り消せます）`)) return;
    const on = code.endsWith('+'), k = code.slice(0, -1);
    const label = `一括変更：${k === 'n' ? '通常色' : k === 's' ? '色違い' : k === 'fav' ? 'お気に入り' : FLAGS.find(f => f[0] === k)[1]}を${on ? '付与' : '解除'}（${ds.length}件）`;
    await mutate(label, ds, r => { if (k === 'n') r.normal = on ? 'owned' : null; else if (k === 's') r.shiny = on ? 'owned' : null; else if (k === 'fav') r.fav = on; else { r.flags = on ? [...new Set([...r.flags, k])] : r.flags.filter(f => f !== k); } });
  });
}

/* ============ 詳細 ============ */
const VERSION_JA = { red: '赤', blue: '青', yellow: 'ピカチュウ', gold: '金', silver: '銀', crystal: 'クリスタル', ruby: 'ルビー', sapphire: 'サファイア', emerald: 'エメラルド', firered: 'ファイアレッド', leafgreen: 'リーフグリーン',
  diamond: 'ダイヤモンド', pearl: 'パール', platinum: 'プラチナ', heartgold: 'ハートゴールド', soulsilver: 'ソウルシルバー', black: 'ブラック', white: 'ホワイト', 'black-2': 'ブラック2', 'white-2': 'ホワイト2', x: 'X', y: 'Y',
  'omega-ruby': 'オメガルビー', 'alpha-sapphire': 'アルファサファイア', sun: 'サン', moon: 'ムーン', 'ultra-sun': 'ウルトラサン', 'ultra-moon': 'ウルトラムーン', 'lets-go-pikachu': "Let's Go! ピカチュウ", 'lets-go-eevee': "Let's Go! イーブイ",
  sword: 'ソード', shield: 'シールド', 'brilliant-diamond': 'ブリリアントダイヤモンド', 'shining-pearl': 'シャイニングパール', 'legends-arceus': 'Pokémon LEGENDS アルセウス', scarlet: 'スカーレット', violet: 'バイオレット' };
const STAT_LABEL = [['hp', 'HP'], ['attack', '攻撃'], ['defense', '防御'], ['special-attack', '特攻'], ['special-defense', '特防'], ['speed', '素早さ']];
const UNK = '<span class="muted">未確認</span>';
async function loadSpecies(dex) { if (S.cache.species.has(dex)) return S.cache.species.get(dex); const e = (await DB.getSpecies(dex)) || null; S.cache.species.set(dex, e); return e; }

function evoText(d) {
  const L = S.lookup, nm = (k, s) => L[`${k}:${s}`]?.ja || s;
  const sn = x => S.byDex.get(x)?.name || '#' + x, c = [];
  if (d.min_level) c.push(`Lv.${d.min_level}以上`);
  if (d.min_happiness) c.push(`なつき度${d.min_happiness}以上`); if (d.min_affection) c.push(`なかよし度${d.min_affection}以上`); if (d.min_beauty) c.push(`うつくしさ${d.min_beauty}以上`);
  if (d.time_of_day) c.push({ day: '昼', night: '夜', dusk: '夕方' }[d.time_of_day] || d.time_of_day);
  if (d.gender) c.push(d.gender === 1 ? '♀のみ' : '♂のみ');
  if (d.held_item) c.push(`「${nm('item', d.held_item)}」を持たせる`);
  if (d.known_move) c.push(`「${nm('move', d.known_move)}」を覚えている`);
  if (d.known_move_type) c.push(`${typeJa(d.known_move_type)}タイプの技を覚えている`);
  if (d.location) c.push(`「${nm('location', d.location)}」で`);
  if (d.party_species) c.push(`手持ちに「${sn(d.party_species)}」`); if (d.party_type) c.push(`手持ちに${typeJa(d.party_type)}タイプ`);
  if (d.relative_physical_stats !== undefined) c.push({ 1: '攻撃が防御より高い', '-1': '攻撃が防御より低い', 0: '攻撃と防御が同じ' }[d.relative_physical_stats] || '');
  if (d.needs_overworld_rain) c.push('雨が降っている'); if (d.turn_upside_down) c.push('本体を逆さまにする');
  const t = d.trigger;
  if (t === 'trade') c.unshift(d.trade_species ? `「${sn(d.trade_species)}」と通信交換` : '通信交換');
  else if (t === 'use-item') c.unshift(d.item ? `「${nm('item', d.item)}」を使う` : 'アイテムを使う');
  else if (t && t !== 'level-up') c.unshift(`特殊な条件（${t}）※日本語未確認`);
  else if (!d.min_level) c.push('レベルアップ');
  return c.filter(Boolean).join(' ＋ ') || '条件情報なし（未確認）';
}
function evoNode(n, cur) {
  const p = S.byDex.get(n.dex);
  const me = `<a class="evn ${n.dex === cur ? 'cur' : ''}" href="#/dex/${n.dex}">${imgBox({ img: n.dex, name: p?.name || n.slug }, false)}<span class="small">No.${pad(n.dex)}</span><b>${esc(p?.name || n.slug)}</b></a>`;
  if (!n.next.length) return `<div class="evt">${me}</div>`;
  return `<div class="evt">${me}<div class="evkids">${n.next.map(k => `<div class="evk"><div class="evc">▼ ${esc(k.details.map(evoText).join(' ／ ') || '条件情報なし（未確認）')}</div>${evoNode(k, cur)}</div>`).join('')}</div></div>`;
}
function typeChart(types) {
  if (!types?.length || !types.every(t => S.lookup['type:' + t]?.dd)) return '';
  const atk = TYPES18;
  const g = { 4: [], 2: [], 0.5: [], 0.25: [], 0: [] };
  for (const a of atk) {
    let m = 1; for (const d of types) { const L = S.lookup['type:' + d]; if (L.nd.includes(a)) m = 0; else if (L.dd.includes(a)) m *= 2; else if (L.hd.includes(a)) m *= 0.5; }
    if (m !== 1) g[m].push(a);
  }
  const row = (l, k) => g[k].length ? `<div class="row" style="margin:4px 0"><b style="width:5em">${l}</b>${g[k].map(t => `<span class="tb">${esc(typeJa(t))}</span>`).join('')}</div>` : '';
  return `${row('4倍', 4)}${row('2倍', 2)}${row('1/2', 0.5)}${row('1/4', 0.25)}${row('無効', 0)}`;
}
const incFor = cat => ({ ...DEF_INC, ...(S.settings.formInclude || {}), base: true })[cat] ?? false;

function viewDetail(dex, keepScroll) {
  const p = S.byDex.get(dex);
  if (!p) { $('#view').innerHTML = '<div class="empty">該当するポケモンがいません。<br><a href="#/dex">図鑑へ戻る</a></div>'; return; }
  if (!S.cache.species.has(dex)) loadSpecies(dex).then(() => { if (currentRoute === 'dex/' + dex) viewDetail(dex, true); });
  const u = S.ui, sp = S.cache.species.get(dex) || null, g = S.gens.find(x => x.gen === p.gen), L = S.lookup;
  const forms = sp?.forms?.length ? sp.forms : [{ key: 'base', cat: 'base', collect: true, imgId: p.img, label: null, types: null }];
  const multi = forms.length > 1, cur = forms.find(f => f.key === curForm(dex)) || forms[0];
  const flabel = f => f.key === 'base' ? (multi ? (f.label || '基本の姿') : '') : (f.label || `（日本語名未確認：${f.formName || f.key}）`);
  const r = S.records.get(K(dex, cur.key)), base = recOf(dex), n = isN(r), s = isS(r), showShiny = u.shiny, tab = u.tab;
  const subj = { img: cur.imgId ?? p.img, name: p.name };
  const bad = S.missing.has(subj.img + (showShiny ? ':s' : ':n'));
  const scroll = keepScroll ? window.scrollY : 0;
  const ownbtn = (f, on, label) => `<button class="ownbtn ${f === 'normal' ? 'n' : 's'} ${on ? 'on' : ''}" data-set="${f}:${on ? 'off' : 'owned'}" aria-pressed="${on}"><span class="small">${label}</span><b>${on ? '所持' : '未所持'}</b></button>`;
  const types = cur.types || sp?.forms?.[0]?.types;
  const dl = (rows) => `<dl class="dl">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v ?? UNK}</dd>`).join('')}</dl>`;
  // ---- 基本情報
  const abil = a => `${esc(L['ability:' + a.slug]?.ja || a.slug)}${L['ability:' + a.slug] ? '' : ' <span class="small muted">(未翻訳)</span>'}`;
  const fl = sp?.flavor || [], fv = u.flavor[dex] && fl.some(x => x.v === u.flavor[dex]) ? u.flavor[dex] : fl[fl.length - 1]?.v, fe = fl.find(x => x.v === fv);
  const stats = cur.stats, total = stats ? Object.values(stats).reduce((a, b) => a + b, 0) : null;
  const tabInfo = `
  <div class="panel"><h2>基本情報</h2>${dl([
    ['全国図鑑番号', 'No.' + pad(dex)], ['日本語名', esc(p.name) + (p.name_raw ? `<br><span class="small muted">（Excel上の表記「${esc(p.name_raw)}」を正規化）</span>` : '')],
    ['英語名', sp?.en ? esc(sp.en) : null], ['分類', sp?.genusJa ? esc(sp.genusJa) : null],
    ['タイプ', types ? types.map(t => `<span class="tb">${esc(typeJa(t))}</span>`).join('') : null],
    ['高さ', cur.height != null ? `${cur.height / 10} m` : null], ['重さ', cur.weight != null ? `${cur.weight / 10} kg` : null],
    ['特性', cur.abilities ? (cur.abilities.filter(a => !a.hidden).map(abil).join('、') || UNK) : null], ['隠れ特性', cur.abilities ? (cur.abilities.filter(a => a.hidden).map(abil).join('、') || 'なし') : null],
    ['初登場世代', `${g.label}（${g.region}）`],
    ['性別比率', sp ? (sp.genderRate < 0 ? '性別不明' : `♂ ${(8 - sp.genderRate) / 8 * 100}% ／ ♀ ${sp.genderRate / 8 * 100}%`) : null],
    ['タマゴグループ', sp?.eggGroups ? sp.eggGroups.map(e => esc(L['egg:' + e]?.ja || e)).join('、') : null], ['孵化カウンタ', sp ? `${sp.hatchCounter}（PokéAPIの値）` : null], ['捕獲率', sp ? sp.captureRate : null]])}
    ${sp ? '' : `<p class="note">この項目はまだ取得していません。<a href="#/settings">設定</a>の「図鑑データ」から取得すると表示されます。推測では入力しません。</p>`}</div>
  ${stats ? `<div class="panel"><h2>種族値${multi ? `<span class="small muted">（${esc(flabel(cur) || '基本の姿')}）</span>` : ''}</h2>
    ${STAT_LABEL.map(([k, l]) => `<div class="prow"><span>${l}</span><div class="bar"><i style="width:${Math.min(100, (stats[k] ?? 0) / 255 * 100)}%"></i></div><span class="v" style="color:var(--text)">${stats[k] ?? '—'}</span></div>`).join('')}
    <div class="prow"><b>合計</b><span></span><b class="v" style="color:var(--text)">${total}</b></div></div>
  <div class="panel"><h2>タイプ相性（受けるダメージ）</h2>${typeChart(cur.types) || '<p class="small muted">タイプ情報を取得すると表示されます。</p>'}</div>` : ''}
  <div class="panel"><h2>図鑑説明文</h2>${fe ? `
    <label class="f" for="flv">対象ソフト</label><select id="flv" style="width:auto;max-width:100%">${fl.map(x => `<option value="${esc(x.v)}" ${x.v === fv ? 'selected' : ''}>${esc(VERSION_JA[x.v] || x.v)}</option>`).join('')}</select>
    <p style="font-size:16px;margin:10px 0 6px">${esc(fe.t)}</p>
    <p class="small muted">出典：PokéAPI（コミュニティ運営の非公式API）が収録するゲーム内図鑑テキスト／対象ソフト：${esc(VERSION_JA[fe.v] || fe.v)}／取得日：${esc((sp.fetchedAt || '').slice(0, 10))}。ポケモン公式サイトの情報そのものではありません。著作権は任天堂・ゲームフリーク・クリーチャーズ・ポケモンに帰属します。</p>`
    : `<p>${UNK}</p><p class="small muted">${sp ? 'PokéAPIに日本語の説明文がありませんでした。創作した文章は掲載しません。' : '図鑑データ未取得です。'}</p>`}
    <p class="small" style="margin-top:8px"><a href="https://zukan.pokemon.co.jp/detail/${pad(dex)}" target="_blank" rel="noopener">ポケモン公式図鑑で確認</a>（外部サイト）</p></div>`;
  // ---- フォルム
  const tabForms = `<div class="panel"><h2>フォルム（${forms.length}）</h2>${multi ? `<div class="formgrid">${forms.map(f => {
    const fr = S.records.get(K(dex, f.key)), inc = incFor(f.cat);
    return `<div class="fcard ${f.key === cur.key ? 'sel' : ''}" data-act="pickform" data-v="${esc(f.key)}" role="button" tabindex="0"><div class="pair">${imgBox({ img: f.imgId, name: p.name }, false)}${imgBox({ img: f.imgId, name: p.name }, true)}</div>
      <b>${esc(flabel(f) || '基本の姿')}</b><span class="tag">${CAT[f.cat] || f.cat}</span>${f.sharedImage ? '<span class="small muted">画像は共通（フォルム別の画像が無い場合があります）</span>' : ''}
      <span class="small muted">${inc ? '収集率に含む' : '収集率に含めない（参考情報）'}</span><span class="small">通常色 ${isN(fr) ? '✓所持' : '—'}／色違い ${isS(fr) ? '✓所持' : '—'}</span></div>`;
  }).join('')}</div>` : `<p class="muted">${sp ? 'このポケモンには、基本の姿以外のフォルムは登録されていません（PokéAPI基準）。' : 'フォルム情報は未取得です（図鑑データを取得すると表示されます）。現在は基本の姿のみ管理できます。'}</p>`}
    <p class="note" style="margin-top:10px">フォルムごとに通常色・色違いの所持を別々に記録できます。メガシンカ・キョダイマックス・戦闘中のみの姿は、初期設定では収集率に含めません（設定で変更可）。色違いが存在しない／入手できない姿の区別は、入手可否データを取り込む第3段階で対応します。</p></div>`;
  // ---- 進化
  const chain = sp?.chainId != null ? L['chain:' + sp.chainId] : null;
  const tabEvo = `<div class="panel"><h2>進化</h2>${chain ? `<div class="evwrap">${evoNode(chain, dex)}</div><p class="small muted">進化条件はPokéAPIの値を日本語に整形したものです（リージョンフォームや作品限定の条件は反映されない場合があります）。</p>`
    : `<p class="muted">${sp ? '進化情報がありません。' : '進化情報は未取得です。'}</p>`}</div>`;
  // ---- 記録
  const hint = base?.hint;
  const tabRec = `
  <div class="panel"><h2>ドリームボール所持状況${multi ? `<span class="small muted">（${esc(flabel(cur) || '基本の姿')}）</span>` : ''}</h2><div class="own3">
    <div class="ownbox n ${n ? 'on' : ''}"><b>通常色</b>${segOwn('normal', r?.normal)}</div><div class="ownbox s ${s ? 'on' : ''}"><b>色違い</b>${segOwn('shiny', r?.shiny)}</div></div>
    <h2 style="margin-top:16px">収集の進み具合</h2><div class="chipset">${FLAGS.map(([k, l]) => `<button class="chip ${r?.flags?.includes(k) ? 'on' : ''}" data-flag="${k}" aria-pressed="${!!r?.flags?.includes(k)}">${l}</button>`).join('')}
      <button class="chip ${base?.fav ? 'on' : ''}" data-act="fav" aria-pressed="${!!base?.fav}">♥ お気に入り</button></div></div>
  <div class="panel"><h2>入手の記録</h2><div class="grid2">
    <div><label class="f" for="f-date">入手日</label><input type="date" id="f-date" data-field="date" value="${esc(r?.date)}"></div>
    <div><label class="f" for="f-game">入手ソフト（実際に入手したソフト）</label><input type="text" id="f-game" data-field="game" value="${esc(r?.game)}" placeholder="例：スカーレット・バイオレット"></div>
    <div><label class="f" for="f-method">入手方法</label><input type="text" id="f-method" data-field="method" value="${esc(r?.method)}" placeholder="例：孵化／捕獲／交換"></div>
    <div><label class="f" for="f-count">所持数</label><input type="number" id="f-count" data-field="count" min="0" inputmode="numeric" value="${r?.count ?? ''}"></div>
    <div><label class="f" for="f-place">保管場所</label><input type="text" id="f-place" data-field="place" value="${esc(r?.place)}" placeholder="例：HOME ボックス3"></div></div>
    <div style="margin-top:12px"><label class="f" for="f-memo">個人メモ</label><textarea id="f-memo" data-field="memo">${esc(r?.memo)}</textarea></div><p class="small muted">入力は自動で保存されます。</p></div>
  <div class="panel"><h2>Excel由来の情報（参考）</h2>${base?.src ? `<dl class="dl"><dt>元の記号</dt><dd>${esc(base.src.symbol ?? '（空欄）')}</dd>
    <dt>入手先の目安</dt><dd>${hint?.games?.length ? hint.games.map(x => `<span class="tag">${esc(GAME_LABEL[x])}</span>`).join(' ') : '<span class="muted">なし</span>'}<br><span class="small muted">背景色は「今後の入手先の目安」です。実際に入手したソフトではなく、所持状況とは別に管理しています。Excel由来で、調査・検証済みの入手可否ではありません。</span></dd>
    ${hint?.unknownFills?.length ? `<dt>凡例にない色</dt><dd>${esc(hint.unknownFills.join('、'))}<br><span class="small muted">意味は推測せず、元の情報のまま保持しています。</span></dd>` : ''}
    ${base.review?.length ? `<dt style="color:var(--danger)">確認対象</dt><dd>${base.review.map(x => `<div>・${esc(x)}</div>`).join('')}<span class="small muted">所持状況は書き換えていません。</span></dd>` : ''}</dl>` : '<p class="muted small">Excelの取り込み記録はありません。</p>'}</div>`;
  $('#view').innerHTML = `
  <div class="dhead"><button class="btn" data-act="back">← 図鑑へ</button><span style="flex:1"></span>
    <button class="btn" data-act="nav" data-dex="${dex - 1}" ${dex <= 1 ? 'disabled' : ''} aria-label="前のポケモン">‹</button><button class="btn" data-act="nav" data-dex="${dex + 1}" ${dex >= S.pokedex.length ? 'disabled' : ''} aria-label="次のポケモン">›</button></div>
  <section class="dhero ${s ? 'st-shiny' : n ? 'st-normal' : ''}">
    <div class="no">No.${pad(dex)}</div>${imgBox(subj, showShiny)}
    ${bad ? '<button class="btn" data-act="retryimg">画像を再読み込み</button>' : ''}
    <h1>${esc(p.name)} ${base?.fav ? '<span style="color:var(--pink)">♥</span>' : ''}</h1>
    <div class="small muted">${sp?.en ? esc(sp.en) : ''}${sp?.genusJa ? ' ・ ' + esc(sp.genusJa) : ''}${multi ? ` ・ ${esc(flabel(cur) || '基本の姿')}` : ''}</div>
    <div style="margin-top:6px">${types ? types.map(t => `<span class="tb">${esc(typeJa(t))}</span>`).join('') : ''}</div>
    <div class="seg" style="margin-top:10px"><button data-act="dshiny" data-v="0" class="${!showShiny ? 'on' : ''}">通常色</button><button data-act="dshiny" data-v="1" class="${showShiny ? 'on' : ''}">色違い</button></div>
    ${multi ? `<div class="chipset" style="margin-top:10px;justify-content:center">${forms.slice(0, 12).map(f => `<button class="chip ${f.key === cur.key ? 'on' : ''}" data-act="pickform" data-v="${esc(f.key)}">${esc(flabel(f) || '基本の姿')}</button>`).join('')}${forms.length > 12 ? '<span class="small muted">…他はフォルムタブで選択</span>' : ''}</div>` : ''}
    <div class="own3" style="width:100%;max-width:420px;margin-top:12px">${ownbtn('normal', n, '通常色')}${ownbtn('shiny', s, '色違い')}</div>
  </section>
  <div class="tabs" role="tablist">${[['info', '基本情報'], ['forms', `フォルム${multi ? '(' + forms.length + ')' : ''}`], ['evo', '進化'], ['rec', '記録']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="tab" data-v="${k}" role="tab">${l}</button>`).join('')}</div>
  ${{ info: tabInfo, forms: tabForms, evo: tabEvo, rec: tabRec }[tab]}`;
  if (keepScroll) window.scrollTo(0, scroll);
}
function segOwn(field, val) { return `<div class="seg" role="group"><button data-set="${field}:owned" class="${val === 'owned' ? 'on' : ''}">所持</button><button data-set="${field}:off" class="${val !== 'owned' ? 'on' : ''}">未所持</button></div>`; }

/* ============ 設定 ============ */
function viewSettings() {
  const theme = setting('theme', 'auto'), dm = setting('displayMode', 'link'), qm = setting('quickMode', 'hold'), src = setting('imageSource', 'raw');
  const inc = { ...DEF_INC, ...(S.settings.formInclude || {}), base: true };
  const miss = [...S.missing].sort((a, b) => parseInt(a) - parseInt(b));
  const missLabel = k => { const [i, t] = k.split(':'); const p = S.byDex.get(+i); return `ID${i}${t === 's' ? '(色違い)' : ''}${p ? ' ' + esc(p.name) : ''}`; };
  const rev = [...S.records.values()].filter(r => r.review?.length).sort((a, b) => a.dex - b.dex);
  const seg = (act, cur, items) => `<div class="seg">${items.map(([v, l]) => `<button data-act="${act}" data-v="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const di = S.dataInfo, n = S.index.size;
  $('#view').innerHTML = `
  <div class="panel"><h2>表示・操作</h2>
    <label class="f">テーマ</label>${seg('theme', theme, [['auto', '端末に合わせる'], ['light', 'ライト'], ['dark', 'ダーク']])}
    <label class="f" style="margin-top:12px">全国図鑑の画像表示モード（最後に選んだものを保存）</label>${seg('dmode', dm, [['link', '所持状況連動'], ['normal', '通常色'], ['shiny', '色違い']])}
    <label class="f" style="margin-top:12px">一覧からの所持変更（誤操作防止）</label>${seg('quick', qm, [['hold', '長押しで変更'], ['tap', 'タップで変更'], ['off', '一覧からは変更しない']])}</div>
  <div class="panel"><h2>図鑑データ（PokéAPI）</h2>
    <p class="small">取得済み：<b>${n}</b> / ${S.pokedex.length}種${di ? `　最終取得：${esc(new Date(di.at).toLocaleString('ja-JP'))}（${di.via === 'file' ? 'ファイル取り込み' : 'このアプリで取得'}／失敗${di.failures ?? 0}件）` : '　（未取得）'}</p>
    <p class="small muted">英語名・分類・タイプ・高さ/重さ・特性・種族値・図鑑説明文・フォルム・進化を取得します。取得元はPokéAPI（コミュニティ運営の<b>非公式</b>API。ポケモン公式の情報ではありません）。取得したデータはこの端末に保存され、以降はAPIに接続しなくても表示できます。取得に失敗した種は、保存済みのデータをそのまま維持します。</p>
    <div class="row"><button class="btn primary" data-act="fetch-missing">${n ? '未取得の分を取得' : '図鑑データを取得（約1,000種）'}</button><button class="btn" data-act="fetch-all" ${n ? '' : 'disabled'}>すべて再取得（更新）</button><button class="btn" data-act="fetch-cancel" id="fetchCancel" hidden>中断</button><button class="btn" data-act="imp-bundle">details.jsonを取り込む</button></div>
    <p class="small" id="fetchStat" role="status" style="margin-top:8px"></p>
    <details><summary>日本語名の照合結果（${S.nameCheck.length}件の確認対象）</summary><div class="small muted" style="margin-top:6px">アプリの名称（Excel由来）とPokéAPIの日本語名を比較しています。公式図鑑との最終確認は、各詳細画面の「ポケモン公式図鑑で確認」リンクから目視で行ってください。</div>
      ${S.nameCheck.length ? `<table class="t">${S.nameCheck.slice(0, 100).map(c => `<tr><td>No.${c.dex}</td><td>アプリ：${esc(c.app)}</td><td>API：${esc(c.api ?? '（なし）')}</td></tr>`).join('')}</table>` : '<p class="small">不一致はありません（取得済みの範囲）。</p>'}</details></div>
  <div class="panel"><h2>収集率に含めるフォルム</h2><p class="small muted">チェックを外したフォルムは、収集率の分母・分子から除外します（所持の記録自体は残ります）。</p>
    <div class="chipset">${Object.keys(CAT).filter(k => k !== 'base').map(k => `<button class="chip ${inc[k] ? 'on' : ''}" data-act="inc" data-v="${k}" aria-pressed="${inc[k]}">${CAT[k]}</button>`).join('')}</div></div>
  <div class="panel"><h2>画像</h2>
    <label class="f">画像の取得元（いずれも同じPokéAPI Spritesの Pokémon HOME 画像。IDも共通）</label>
    ${seg('imgsrc', src, [['raw', 'GitHub（標準）'], ['cdn', 'jsDelivr（代替）'], ['local', 'アプリ内 img/ フォルダ']])}
    <p class="small muted">GitHubに接続できない場合は代替を選択、または tools/download_images.mjs で画像を取得して img/home/ に置き、「アプリ内」を選びます。</p>
    <p class="small" style="margin-top:10px">読み込みに失敗した画像：<b>${miss.length}</b>件（通信エラーを含みます。オフライン時は記録しません）</p>
    <div class="row"><button class="btn" data-act="miss-reload" ${miss.length ? '' : 'disabled'}>失敗した画像を再読み込み</button><button class="btn" data-act="miss-retry" ${miss.length ? '' : 'disabled'}>記録をクリア</button><button class="btn" data-act="miss-export" ${miss.length ? '' : 'disabled'}>一覧を書き出す</button></div>
    <p class="small" id="missStat" role="status"></p>
    ${miss.length ? `<details><summary>失敗した画像の一覧</summary><p class="small">${miss.map(missLabel).join('、')}</p></details>` : ''}</div>
  <div class="panel"><h2>データの取り込み</h2>
    <p class="small muted">既存のExcel（ドリームボール全国図鑑）は、解析結果を確認してから取り込みます。再取り込みしても重複せず、このアプリで手動変更した項目は上書きしません。</p>
    <div class="row"><button class="btn primary" data-act="imp-xlsx">Excel（.xlsx）を取り込む</button><button class="btn" data-act="imp-csv">CSVを取り込む</button></div></div>
  <div class="panel"><h2>バックアップ・書き出し・復元</h2>
    <p class="small muted">所持データは、この端末のブラウザ内に自動保存されています（${S.records.size}件）。定期的にJSONを書き出してください。</p>
    <div class="row"><button class="btn primary" data-act="exp-json">バックアップ（JSON）を書き出す</button><button class="btn" data-act="exp-csv">CSVを書き出す</button><button class="btn" data-act="imp-json">JSONから復元</button></div>
    <p class="small muted" style="margin-top:8px">復元・取り込みは「元に戻す」で取り消せます。Excel形式での書き出しは第6段階で実装予定です。</p>
    <div id="premig"></div></div>
  <div class="panel"><h2>変更履歴（元に戻す）</h2><div id="hist" class="small muted">読み込み中…</div></div>
  <div class="panel"><h2>確認対象（Excelの記号と背景色）</h2>
    <p class="small muted">記号と背景色に矛盾がある、または凡例にない色が付いているポケモンです。所持状況は書き換えず、元の情報を保持しています。</p>
    ${rev.length ? `<p class="small"><b>${rev.length}</b>件</p><table class="t">${rev.slice(0, 60).map(r => `<tr><td><a href="#/dex/${r.dex}">No.${pad(r.dex)} ${esc(S.byDex.get(r.dex)?.name)}</a></td><td class="small">${r.review.map(esc).join('<br>')}</td></tr>`).join('')}</table>${rev.length > 60 ? '<p class="small muted">…他は絞り込み「確認対象」で表示できます</p>' : ''}` : '<p class="small">確認対象はありません。</p>'}</div>
  <div class="panel"><h2>このアプリについて</h2>
    <dl class="dl"><dt>バージョン</dt><dd>${APP_VER}</dd><dt>データ構造</dt><dd>所持データ v2（IndexedDB）</dd><dt>図鑑の基本データ</dt><dd>全${S.pokedex.length}種（名称はExcel由来、PokéAPIと照合）</dd>
    <dt>画像の出典</dt><dd><a href="https://github.com/PokeAPI/sprites" target="_blank" rel="noopener">PokéAPI Sprites</a>（Pokémon HOME形式）</dd><dt>詳細データの出典</dt><dd><a href="https://pokeapi.co/" target="_blank" rel="noopener">PokéAPI</a>（非公式）</dd>
    <dt>複数端末の同期</dt><dd>未実装（端末内保存のみ。第6段階で実装予定）</dd></dl>
    <div class="row" style="margin-top:8px"><button class="btn" data-act="check-update">アプリの更新を確認</button></div>
    <p class="small muted" style="margin-top:10px">本アプリは非公式の個人用アプリです。ポケモンおよび画像・名称・説明文の権利は任天堂・ゲームフリーク・クリーチャーズ・ポケモンに帰属します。再配布や商用利用はしないでください。</p></div>`;
  DB.listHistory().then(h => {
    const el = $('#hist'); if (!el) return;
    el.innerHTML = h.length ? `<table class="t">${h.slice(0, 10).map((x, i) => `<tr><td>${new Date(x.ts).toLocaleString('ja-JP')}</td><td>${esc(x.label)}</td><td>${i === 0 ? '<button class="btn" data-act="undo">元に戻す</button>' : ''}</td></tr>`).join('')}</table>` : '履歴はありません。';
  });
  Promise.all([DB.getMeta('premigration-v1'), DB.getMeta('migrationLog')]).then(([pm, ml]) => {
    const el = $('#premig'); if (!el || !pm) return;
    el.innerHTML = `<hr style="border:0;border-top:1px solid var(--border);margin:12px 0"><p class="small"><b>第1段階→第2段階のデータ移行</b>（${esc(new Date(pm.at).toLocaleString('ja-JP'))}）：移行前の記録${pm.records.length}件を自動保存済み。移行で変更した内容：${ml?.log?.length ?? 0}件${ml?.log?.length ? `（例：${esc(ml.log.slice(0, 3).join(' ／ '))} …）` : ''}</p><button class="btn" data-act="exp-premig">移行前バックアップ（JSON）を書き出す</button>`;
  });
}

/* ---- 図鑑データ取得（PokéAPI） ---- */
let fetchCtl = null;
const statEl = id => $('#' + id);
async function reloadFetched() {
  const idx = (await DB.getMeta('dexindex')) || {};
  S.index = new Map(Object.entries(idx).map(([k, v]) => [+k, v])); S.lookup = await DB.allLookup();
  S.dataInfo = (await DB.getMeta('dataInfo')) || null; S.nameCheck = (await DB.getMeta('nameCheck')) || []; S.cache.species.clear();
}
async function finalizeFetched(failures, aborted, via = 'browser', bundleAt = null) {
  const all = await DB.allSpecies();
  await DB.putMeta('dexindex', Object.fromEntries(all.map(e => [e.dex, API.indexEntry(e)])));
  await DB.putMeta('nameCheck', API.checkNames(all, S.pokedex));
  const prev = await DB.getMeta('dataInfo');
  const info = { at: new Date().toISOString(), count: all.length, failures: failures.length, source: 'PokéAPI', via, bundleAt: bundleAt ?? prev?.bundleAt ?? null, schema: API.SCHEMA };
  await DB.putMeta('dataInfo', info);
  const log = (await DB.getMeta('dataLog')) || []; log.unshift({ ...info, aborted, failed: failures.slice(0, 50) }); await DB.putMeta('dataLog', log.slice(0, 20));
  await reloadFetched();
}
async function runFetch(mode) {
  if (fetchCtl) return;
  const ctl = fetchCtl = new AbortController(), stat = t => { const el = statEl('fetchStat'); if (el) el.textContent = t; };
  const cancel = statEl('fetchCancel'); if (cancel) cancel.hidden = false;
  const client = API.makeClient({ signal: ctl.signal, concurrency: 6 });
  try {
    const have = new Set(await DB.allSpeciesKeys());
    const todo = S.pokedex.map(p => p.dex).filter(d => mode === 'all' || !have.has(d));
    if (!todo.length) { stat('すべて取得済みです。'); return; }
    const refs = API.emptyRefs(), failures = [], q = [...todo]; let done = 0, ok = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (q.length && !ctl.signal.aborted) {
        const d = q.shift();
        try { const r = await API.fetchSpecies(client, d); await DB.putSpeciesMany([r.entry]); if (r.chain) await DB.putLookupMany({ [`chain:${r.entry.chainId}`]: r.chain }); API.mergeRefs(refs, r.refs); ok++; }
        catch (e) { if (!e.aborted && e.name !== 'AbortError') failures.push({ dex: d, error: e.message }); }   // 失敗しても保存済みの既存データは変更しない
        done++; stat(`取得中… ${done}/${todo.length}（成功${ok}／失敗${failures.length}）`);
      }
    }));
    if (!ctl.signal.aborted) { stat('名称データ（特性・タイプ等）を取得中…'); await DB.putLookupMany(await API.fetchLookups(client, refs, { onProgress: (a, b) => stat(`名称データ ${a}/${b}`) })); }
    await finalizeFetched(failures, ctl.signal.aborted);
    stat(`${ctl.signal.aborted ? '中断しました' : '完了'}：成功${ok}種／失敗${failures.length}種${failures.length ? '（失敗した種は「未取得の分を取得」で再試行できます）' : ''}`);
    toast(`図鑑データを更新しました（${ok}種）`);
    if (currentRoute === 'settings') { const keep = $('#fetchStat').textContent; viewSettings(); $('#fetchStat').textContent = keep; }
  } catch (e) { stat('取得に失敗しました（既存データは維持）：' + e.message); }
  finally { fetchCtl = null; const c = statEl('fetchCancel'); if (c) c.hidden = true; }
}
async function importBundle(b, via = 'file') {
  if (b.schema !== API.SCHEMA || !b.species) throw new Error('図鑑データ(details.json)の形式ではありません');
  const have = new Map((await DB.allSpecies()).map(e => [e.dex, e.fetchedAt])), ents = Object.values(b.species).filter(e => !(have.get(e.dex) > e.fetchedAt));
  for (let i = 0; i < ents.length; i += 100) await DB.putSpeciesMany(ents.slice(i, i + 100));
  const lk = { ...(b.lookup || {}) }; for (const [id, ch] of Object.entries(b.chains || {})) lk['chain:' + id] = ch;
  await DB.putLookupMany(lk);
  await finalizeFetched(b.failures || [], false, via, b.generatedAt);
  return ents.length;
}
async function autoImportStatic() {
  try {
    const r = await fetch('data/details.json', { cache: 'no-cache' }); if (!r.ok) return;
    const b = await r.json();
    if (b.generatedAt && b.generatedAt > (S.dataInfo?.bundleAt || '')) { const n = await importBundle(b, 'file'); toast(`同梱の図鑑データを取り込みました（${n}種）`); refresh(); }
  } catch (e) { console.warn('同梱データの取り込みをスキップ', e.message); }
}
async function reloadMissingImages() {
  const stat = t => { const el = statEl('missStat'); if (el) el.textContent = t; };
  const q = [...S.missing]; if (!q.length) return; let fixed = 0, still = 0, i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (q.length) {
      const k = q.shift(), [id, t] = k.split(':');
      const ok = await new Promise(res => { const im = new Image(); im.onload = () => res(true); im.onerror = () => res(false); im.src = imgUrl(+id, t === 's'); });
      if (ok) { S.missing.delete(k); fixed++; } else still++;
      stat(`再読み込み中… ${++i}件処理（回復${fixed}／失敗${still}）`);
    }
  }));
  await DB.putMeta('missingImages', [...S.missing]);
  toast(`画像の再読み込み：回復${fixed}件／失敗のまま${still}件`);
  if (currentRoute === 'settings') viewSettings();
}

/* ============ 書き出し・取り込み ============ */
function download(name, text, type = 'application/json') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
function pickFile(accept) { return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => res(i.files[0] || null); i.click(); }); }
const csvCell = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const CSV_HEAD = ['図鑑番号', '名前', '通常色', '色違い', '進化待ち', '孵化待ち', '厳選中', '交換希望', '未着手', 'お気に入り', '入手日', '入手ソフト', '入手方法', '所持数', '保管場所', 'メモ', '元記号', '元の背景色'];
function exportCsv() {
  const lines = [CSV_HEAD.join(',')];
  for (const p of S.pokedex) {
    const r = recOf(p.dex); if (!r) continue;
    lines.push([p.dex, p.name, isN(r) ? '所持' : r.normal === 'not' ? '未所持' : '', isS(r) ? '所持' : r.shiny === 'not' ? '未所持' : '',
      ...FLAGS.map(([k]) => r.flags.includes(k) ? 1 : ''), r.fav ? 1 : '', r.date, r.game, r.method, r.count ?? '', r.place, r.memo, r.src?.symbol ?? '', (r.src?.fills || []).join('+')].map(csvCell).join(','));
  }
  download(`pokezukan-${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv');
}
function parseCsv(t) {
  const rows = []; let row = [], cur = '', q = false; t = t.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ''));
}
async function importCsv() {
  const f = await pickFile('.csv,text/csv'); if (!f) return;
  const rows = parseCsv(await f.text()), head = rows[0] || [], ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  if (ix['図鑑番号'] == null) return toast('このアプリが書き出したCSV形式ではありません（「図鑑番号」列が必要です）');
  const upd = [], bad = [];
  for (const r of rows.slice(1)) {
    const d = +r[ix['図鑑番号']]; if (!S.byDex.has(d)) { bad.push(r[ix['図鑑番号']]); continue; }
    upd.push([d, r]);
  }
  if (!upd.length) return toast('取り込める行がありません');
  if (!confirm(`${upd.length}件の行を取り込みます${bad.length ? `（図鑑番号が不正な${bad.length}行は除外）` : ''}。\n列が空欄の項目は既存の記録を変更しません。続けますか？`)) return;
  const g = (r, k) => ix[k] != null ? (r[ix[k]] ?? '').trim() : '';
  const own = v => v === '所持' ? 'owned' : v === '未所持' ? 'not' : undefined;
  const map = new Map(upd);
  await mutate(`CSV取り込み（${upd.length}件）`, [...map.keys()], rec => {
    const r = map.get(rec.dex);
    if (own(g(r, '通常色')) !== undefined) rec.normal = own(g(r, '通常色')); if (own(g(r, '色違い')) !== undefined) rec.shiny = own(g(r, '色違い'));
    for (const [k, l] of FLAGS) if (ix[l] != null && g(r, l) !== '') rec.flags = g(r, l) === '1' ? [...new Set([...rec.flags, k])] : rec.flags.filter(x => x !== k);
    if (g(r, 'お気に入り') !== '') rec.fav = g(r, 'お気に入り') === '1';
    for (const [k, l] of [['date', '入手日'], ['game', '入手ソフト'], ['method', '入手方法'], ['place', '保管場所'], ['memo', 'メモ']]) if (g(r, l) !== '') rec[k] = g(r, l);
    if (g(r, '所持数') !== '' && !isNaN(+g(r, '所持数'))) rec.count = +g(r, '所持数');
  });
}
function exportJson() {
  download(`pokezukan-backup-${stamp()}.json`, JSON.stringify({ app: 'pokezukan', format: 2, exportedAt: new Date().toISOString(), appVersion: APP_VER,
    settings: { theme: S.settings.theme, displayMode: S.settings.displayMode, viewMode: S.settings.viewMode }, records: [...S.records.values()] }, null, 1));
  toast('バックアップを書き出しました');
}
async function importJson() {
  const f = await pickFile('.json,application/json'); if (!f) return;
  let j; try { j = JSON.parse(await f.text()); } catch { return toast('JSONとして読み込めません'); }
  if (j.app !== 'pokezukan' || !Array.isArray(j.records)) return toast('このアプリのバックアップ形式ではありません');
  const recs = j.records.filter(r => r && S.byDex.has(r.dex) && r.key === r.dex + ':' + (r.form || 'base')).map(r => migrateRecord(structuredClone(r), []));   // 第1段階形式のバックアップも移行して読み込む
  if (!confirm(`バックアップ（${j.exportedAt?.slice(0, 10) ?? '日付不明'}／${recs.length}件）から復元します。\n現在の記録${S.records.size}件はバックアップの内容に置き換わります（「元に戻す」で取り消せます）。続けますか？`)) return;
  const keys = new Set([...S.records.keys(), ...recs.map(r => r.key)]), byKey = new Map(recs.map(r => [r.key, r]));
  const changes = [...keys].map(k => ({ key: k, before: S.records.get(k) || null, after: byKey.get(k) || null })).filter(c => JSON.stringify(c.before) !== JSON.stringify(c.after));
  if (!changes.length) return toast('変更はありませんでした');
  await DB.commit(`バックアップから復元（${recs.length}件）`, changes);
  for (const c of changes) c.after ? S.records.set(c.key, c.after) : S.records.delete(c.key);
  S.histCount = (await DB.listHistory()).length; updateUndoBtn(); refresh(); toast('復元しました', { label: '元に戻す', fn: doUndo });
}

/* ---- Excel取り込みウィザード ---- */
async function importXlsx() {
  const f = await pickFile('.xlsx'); if (!f) return;
  const { parseExcel, convertRow, previewCounts } = await import('./import.js');
  let A; try { A = await parseExcel(await f.arrayBuffer(), S.pokedex); } catch (e) { console.error(e); return toast('Excelを読み取れませんでした：' + e.message); }
  const ch = { dbl: 'shiny', mode: 'keep' };
  const tbl = (obj, h1, h2) => `<table class="t"><tr><th>${h1}</th><th class="n">${h2}</th></tr>${Object.entries(obj).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v}</td></tr>`).join('')}</table>`;
  const radio = (name, val, label, sub) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 0"><input type="radio" name="${name}" value="${val}" ${String(ch[name]) === val ? 'checked' : ''} style="width:auto;min-height:0;margin-top:5px"><span>${label}${sub ? `<br><span class="small muted">${sub}</span>` : ''}</span></label>`;
  const report = () => {
    const L = [`# Excel解析レポート（${f.name}）`, `シート: ${A.sheetName}（${A.sheetCount}枚）`, `枠数: ${A.slots} / ポケモン登録: ${A.named.length} / 空き枠: ${A.emptySlots}`, '', '## 記号別件数', ...Object.entries(A.bySymbol).map(([k, v]) => `${k}: ${v}`), '', '## 記号×背景色', ...Object.entries(A.cross).map(([k, v]) => `${k}: ${v}`), '',
      `重複: ${A.dupes.join(',') || 'なし'}`, `欠損(1〜${S.pokedex.length}): ${A.missing.join(',') || 'なし'}`, `名称不一致/正規化: ${A.mismatch.concat(A.renamed).map(m => `${m.dex} ${m.excel}→${m.app}`).join(' / ') || 'なし'}`, `範囲外セル: ${A.outside.join(' / ') || 'なし'}`];
    download(`excel-analysis-${stamp()}.txt`, L.join('\n'), 'text/plain');
  };
  const render = sh => {
    const pc = previewCounts(A, ch);
    sh.innerHTML = `<h2>Excelの取り込み確認</h2>
    <h3>① 読み取り結果</h3>
    <div class="stats" style="margin:0"><div class="stat"><b>${A.named.length}</b><span>読み取ったポケモン数（図鑑番号1〜${A.maxDex}）</span></div><div class="stat"><b>${A.emptySlots}</b><span>空き枠（${A.maxDex + 1}〜${A.slots}番。ポケモン無し）</span></div></div>
    <h3>記号別の件数</h3>${tbl(A.bySymbol, '元の記号', '件数')}
    <p class="small muted">凡例（Excel内）：${Object.values(A.legendText).map(esc).join(' ／ ')}</p>
    <h3>記号×背景色の件数</h3>${tbl(A.cross, '記号｜背景色', '件数')}
    <h3>検査結果</h3><ul class="small">
      <li>重複した図鑑番号：${A.dupes.length ? A.dupes.join('、') : 'なし'}</li><li>欠損（1〜${S.pokedex.length}で未記載）：${A.missing.length ? A.missing.join('、') : 'なし'}</li>
      <li>名称の表記ゆれ（正規化して取り込み）：${A.renamed.length ? A.renamed.map(m => `No.${m.dex}「${esc(m.excel)}」→「${esc(m.app)}」`).join('、') : 'なし'}</li>
      <li>図鑑番号と名称の不一致：${A.mismatch.filter(m => !A.renamed.some(x => x.dex === m.dex)).length ? A.mismatch.map(m => `No.${m.dex} ${esc(m.excel)}≠${esc(m.app)}`).join('、') : 'なし'}</li>
      <li>未知の記号：${Object.keys(A.unknownSymbols).length ? Object.entries(A.unknownSymbols).map(([k, v]) => k + '×' + v).join('、') : 'なし'}</li>
      <li>凡例にない背景色（意味は推測せず元の情報のまま保持）：${Object.keys(A.unknownFills).length ? Object.entries(A.unknownFills).map(([k, v]) => `${esc(k)}：${v.length}件（No.${v.join('、')}）`).join('／') : 'なし'}</li>
      <li>表の範囲外にあるセル：${A.outside.length ? esc(A.outside.join('、')) + '（取り込み対象外）' : 'なし'}</li></ul>
    <h3>② 変換の方法（あなたの回答に基づく）</h3>
    <ul class="small"><li><b>〇（${A.bySymbol['〇'] || 0}件）</b>：通常色は所持、色違いは未所持</li><li><b>×（${A.bySymbol['×'] || 0}件）</b>：情報未確認として記録（入手不可とは扱いません）。所持は記録しません</li>
      <li><b>空欄（${A.bySymbol['(空欄)'] || 0}件）</b>：所持は記録しません（元の情報は保存）</li>
      <li><b>背景色</b>：「実際に入手したソフト」ではなく「今後の入手先の目安」として、所持状況とは別に保存します（薄緑=SV／黄=剣盾／濃灰=対象ソフトなし）。Excel由来の未検証情報として扱います</li></ul>
    <div class="panel" style="box-shadow:none"><b>◎（${A.bySymbol['◎'] || 0}件）</b>：凡例「色所持」</div>
    <div style="padding:0 4px">${radio('dbl', 'shiny', '色違いを所持として記録（通常色は記録しない）', '凡例どおり。通常色の所持は書かれていないため記録しません')}${radio('dbl', 'both', '色違いと通常色の両方を所持として記録', '色違いを持っていれば通常色も持っている、と判断する場合')}</div>
    <h3>③ 既存の記録との扱い</h3>${radio('mode', 'keep', '既存の記録を優先（空の項目だけ補う）', 'このアプリで手動変更した項目は、どちらを選んでも上書きしません')}${radio('mode', 'over', 'Excelの内容を優先（手動変更していない項目だけ上書き）', '空欄で既存の値を消すことはありません')}
    <h3>④ 変換予定の所持状況</h3><table class="t"><tr><td>通常色：所持</td><td class="n">${pc.normalOwned}</td></tr><tr><td>色違い：所持</td><td class="n">${pc.shinyOwned}</td></tr><tr><td>色違い：未所持と記録</td><td class="n">${pc.shinyNot}</td></tr>
      <tr><td>情報未確認（×）</td><td class="n">${pc.unconfirmed}</td></tr><tr><td>所持の記録なし（元記号のみ保存）</td><td class="n">${pc.noRecord}</td></tr>
      <tr><td>入手先の目安：SV／剣盾／対象ソフトなし</td><td class="n">${pc.hintSv}／${pc.hintSwsh}／${pc.hintNone}</td></tr><tr><td>凡例にない色（保持のみ）</td><td class="n">${pc.hintUnknown}</td></tr><tr><td>確認対象（矛盾など）</td><td class="n">${pc.review}</td></tr></table>
    <div class="foot"><button class="btn" data-w="report">解析レポート保存</button><button class="btn" data-w="cancel">キャンセル</button><button class="btn primary" data-w="go">取り込む</button></div>`;
  };
  const sh = openSheet('', render);
  sh.addEventListener('change', e => { if (e.target.name) ch[e.target.name] = e.target.value; render(sh); });
  sh.addEventListener('click', async e => {
    const w = e.target.closest('[data-w]')?.dataset.w; if (!w) return;
    if (w === 'report') return report(); if (w === 'cancel') return closeSheet();
    if (w === 'go') {
      closeSheet();
      const byDex = new Map(A.named.map(r => [r.dex, r]));
      const n = await mutate(`Excel取り込み（${A.named.length}件を解析）`, [...byDex.keys()], rec => {
        const r = byDex.get(rec.dex), o = convertRow(r, ch), over = ch.mode === 'over', man = rec.manual || {};
        if (o.normal && !man.normal && (rec.normal == null || over)) rec.normal = o.normal;     // 手動変更した項目は上書きしない
        if (o.shiny && !man.shiny && (rec.shiny == null || over)) rec.shiny = o.shiny;
        if (over || !rec.hint) { rec.hint = o.hint; rec.src = { symbol: r.symbol, fills: r.fills, cell: r.cell, unconfirmed: o.unconfirmed, importedAt: new Date().toISOString() }; }
        rec.review = computeReview(rec.hint);
      }, { imp: true });
      if (!n) toast('変更はありませんでした（すでに取り込み済みです）');
    }
  });
}

/* ============ イベント委譲 ============ */
const formTag = dx => { const k = curForm(dx); if (k === 'base') return ''; const f = S.cache.species.get(dx)?.forms?.find(x => x.key === k); return `（${f?.label || k}）`; };
function quickToggle(d, a) {
  const f = a === 'tn' ? 'normal' : 'shiny', p = S.byDex.get(d), was = recOf(d)?.[f] === 'owned';
  return mutate(`${p.name}の${a === 'tn' ? '通常色' : '色違い'}を${was ? '未所持に' : '所持に'}変更`, [d], r => { r[f] = was ? null : 'owned'; });
}
let lpTimer = null, suppressClick = false;
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-act=tn],[data-act=ts]'); if (!b || setting('quickMode', 'hold') !== 'hold') return;
  lpTimer = setTimeout(() => { suppressClick = true; setTimeout(() => suppressClick = false, 900); navigator.vibrate?.(15); quickToggle(+b.dataset.dex, b.dataset.act); lpTimer = null; }, 450);
});
['pointerup', 'pointercancel', 'touchmove', 'scroll', 'contextmenu'].forEach(ev => document.addEventListener(ev, () => { clearTimeout(lpTimer); }, { capture: true, passive: true }));
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (el) {
    const a = el.dataset.act, d = +el.dataset.dex;
    if (a === 'tn' || a === 'ts') {
      e.stopPropagation(); if (suppressClick) { suppressClick = false; return; }
      const m = setting('quickMode', 'hold');
      if (m === 'tap') return quickToggle(d, a);
      return toast(m === 'hold' ? '誤操作防止：長押しで所持状況を変更できます' : '一覧からの変更は無効です。詳細画面で変更してください');
    }
    if (a === 'plan') { S.ui.flt = new Set(['sNot', el.dataset.v]); S.ui.gens.clear(); S.ui.types.clear(); S.ui.q = ''; S.ui.scrollY = 0; location.hash = '#/dex'; return; }
    if (a === 'filter') return openFilter();
    if (a === 'clearfilter') { S.ui.gens.clear(); S.ui.flt.clear(); S.ui.types.clear(); S.ui.q = ''; return viewDex(); }
    if (a === 'dmode') { await save('displayMode', el.dataset.v); return currentRoute.startsWith('settings') ? viewSettings() : (viewDex(), void 0); }
    if (a === 'vmode') { await save('viewMode', el.dataset.v); return viewDex(); }
    if (a === 'select') { S.ui.select = !S.ui.select; if (!S.ui.select) S.ui.sel.clear(); return viewDex(); }
    if (a === 'back') { return location.hash = '#/dex'; }
    if (a === 'nav') { return location.hash = '#/dex/' + d; }
    if (a === 'dshiny') { S.ui.shiny = el.dataset.v === '1'; return viewDetail(+currentRoute.split('/')[1], true); }
    if (a === 'pickform') { const dx = +currentRoute.split('/')[1]; S.ui.formSel.set(dx, el.dataset.v); return viewDetail(dx, true); }
    if (a === 'retryimg') { const dx = +currentRoute.split('/')[1], f = S.cache.species.get(dx)?.forms?.find(x => x.key === curForm(dx)); const id = f?.imgId ?? dx; S.missing.delete(id + ':n'); S.missing.delete(id + ':s'); DB.putMeta('missingImages', [...S.missing]); return viewDetail(dx, true); }
    if (a === 'tab') { S.ui.tab = el.dataset.v; return viewDetail(+currentRoute.split('/')[1]); }
    if (a === 'fav') { const dx = +currentRoute.split('/')[1]; return mutate(`お気に入りを${recOf(dx)?.fav ? '解除' : '設定'}`, [dx], r => { r.fav = !r.fav; }); }
    if (a === 'theme') { await save('theme', el.dataset.v); applyTheme(); return viewSettings(); }
    if (a === 'quick') { await save('quickMode', el.dataset.v); return viewSettings(); }
    if (a === 'imgsrc') { await save('imageSource', el.dataset.v); S.cache.species.clear(); return viewSettings(); }
    if (a === 'inc') { const inc = { ...DEF_INC, ...(S.settings.formInclude || {}) }; inc[el.dataset.v] = !inc[el.dataset.v]; await save('formInclude', inc); return viewSettings(); }
    if (a === 'fetch-missing') return runFetch('missing'); if (a === 'fetch-all') { if (confirm('取得済みのデータもすべて取得し直します（失敗した種は既存データを維持します）。続けますか？')) return runFetch('all'); return; }
    if (a === 'fetch-cancel') { fetchCtl?.abort(); return; }
    if (a === 'imp-bundle') { const f = await pickFile('.json,application/json'); if (!f) return; try { const n = await importBundle(JSON.parse(await f.text())); toast(`図鑑データを取り込みました（${n}種）`); return viewSettings(); } catch (e) { return toast('取り込めませんでした：' + e.message); } }
    if (a === 'miss-reload') return reloadMissingImages();
    if (a === 'miss-export') return download(`missing-images-${stamp()}.json`, JSON.stringify([...S.missing].map(k => { const [id, t] = k.split(':'); return { imageId: +id, kind: t === 's' ? 'shiny' : 'normal', url: imgUrl(+id, t === 's') }; }), null, 1));
    if (a === 'exp-premig') { const pm = await DB.getMeta('premigration-v1'); return download(`pokezukan-premigration-v1-${stamp()}.json`, JSON.stringify({ app: 'pokezukan', format: 1, exportedAt: pm.at, note: '第2段階へのデータ移行前の自動バックアップ', records: pm.records }, null, 1)); }
    if (a === 'check-update') { const reg = await navigator.serviceWorker?.getRegistration(); if (!reg) return toast('このブラウザでは更新確認を利用できません'); await reg.update(); return toast(reg.waiting ? '新しいバージョンがあります（画面下の通知から更新）' : '最新のバージョンです'); }
    if (a === 'imp-xlsx') return importXlsx(); if (a === 'imp-csv') return importCsv(); if (a === 'imp-json') return importJson();
    if (a === 'exp-json') return exportJson(); if (a === 'exp-csv') return exportCsv();
    if (a === 'undo') return doUndo();
    if (a === 'miss-retry') { S.missing.clear(); await DB.putMeta('missingImages', []); return viewSettings(); }
    return;
  }
  const set = e.target.closest('[data-set]');
  if (set) { const dx = +currentRoute.split('/')[1], [f, v] = set.dataset.set.split(':'); return mutate(`${S.byDex.get(dx).name}${formTag(dx)}の${f === 'normal' ? '通常色' : '色違い'}を${v === 'owned' ? '所持' : '未所持'}に変更`, [K(dx, curForm(dx))], r => { r[f] = v === 'owned' ? 'owned' : null; }); }
  const flag = e.target.closest('[data-flag]');
  if (flag) { const dx = +currentRoute.split('/')[1], k = flag.dataset.flag; return mutate(`${S.byDex.get(dx).name}${formTag(dx)}：${FLAGS.find(f => f[0] === k)[1]}を切り替え`, [K(dx, curForm(dx))], r => { r.flags = r.flags.includes(k) ? r.flags.filter(x => x !== k) : [...r.flags, k]; }); }
  const card = e.target.closest('.card[data-dex]');
  if (card) {
    const d = +card.dataset.dex;
    if (S.ui.select) { S.ui.sel.has(d) ? S.ui.sel.delete(d) : S.ui.sel.add(d); paintList(true); updateBulk(); return; }
    S.ui.scrollY = window.scrollY; location.hash = '#/dex/' + d;
  }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.card[data-dex]')) { e.preventDefault(); e.target.click(); } if (e.key === 'Escape') closeSheet(); });
document.addEventListener('change', e => {
  if (e.target.id === 'flv') { const dx = +currentRoute.split('/')[1]; S.ui.flavor[dx] = e.target.value; return viewDetail(dx, true); }
  const f = e.target.dataset?.field; if (!f || !currentRoute.startsWith('dex/')) return;
  const dx = +currentRoute.split('/')[1]; let v = e.target.value;
  if (f === 'count') v = v === '' ? null : Math.max(0, parseInt(v, 10) || 0);
  const lbl = { date: '入手日', game: '入手ソフト', method: '入手方法', count: '所持数', place: '保管場所', memo: 'メモ' }[f];
  mutate(`${S.byDex.get(dx).name}${formTag(dx)}：${lbl}を更新`, [K(dx, curForm(dx))], r => { r[f] = v; }, true);
});
$('#undoBtn').addEventListener('click', doUndo);

/* ============ テーマ・起動 ============ */
function applyTheme() {
  const t = setting('theme', 'auto');
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  document.querySelector('meta[name=theme-color]').content = (t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)) ? '#150f24' : '#7a4fd8';
}
async function boot() {
  try {
    await DB.open();
    const [pd, recs, settings, miss] = await Promise.all([fetch('data/pokedex.json').then(r => r.json()), DB.allRecords(), DB.allSettings(), DB.getMeta('missingImages')]);
    S.pokedex = pd.pokemon.map(p => ({ ...p, _k: toKata(p.name) })); S.byDex = new Map(S.pokedex.map(p => [p.dex, p])); S.gens = pd.generations;
    S.records = new Map(recs.map(r => [r.key, r])); S.settings = settings; S.missing = new Set(miss || []);
    S.histCount = (await DB.listHistory()).length; await reloadFetched();
  } catch (e) {
    $('#view').innerHTML = `<div class="panel"><h2>起動に失敗しました</h2><p>${esc(e.message)}</p><p class="small muted">ブラウザのプライベートモードでは保存機能が使えない場合があります。通常モードでお試しください。</p></div>`; console.error(e); return;
  }
  applyTheme(); updateUndoBtn();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
  window.addEventListener('hashchange', route); route();
  setTimeout(autoImportStatic, 1500);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').then(reg => {
      const offer = w => toast('アプリの新しいバージョンがあります', { label: '更新する', fn: () => { w.postMessage('skipWaiting'); } });
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
      reg.update().catch(() => {});
    }).catch(console.warn);
    const hadController = !!navigator.serviceWorker.controller; let reloaded = false;   // 初回インストール時は再読み込みしない
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadController || reloaded) return; reloaded = true; location.reload(); });
  }
}
boot();
