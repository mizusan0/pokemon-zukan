// ユーザーデータ層（IndexedDB v2）。図鑑の基本データ・取得データとユーザーの所持データは別ストアで完全分離。
import { makeHint, computeReview, FILL_TO_GAME, GAME_LABEL } from './rules.js';
const NAME = 'pokezukan', VER = 2, HISTORY_MAX = 30;
let db;

/** 記録1件を v2 形式へ（純粋関数）。log に変更内容を追記。 */
export function migrateRecord(r, log) {
  r.v = 2; r.manual = r.manual || {};
  if (r.src && !r.hint) {
    r.hint = makeHint(r.src.symbol, r.src.fills, r.src.cell);
    // 〇＝通常色所持（ユーザー確認済み）。未記録の場合のみ補う
    if (r.src.symbol === '〇' && r.normal == null && !r.manual.normal) { r.normal = 'owned'; log.push(`${r.dex}: 〇→通常色所持`); }
    // 第1段階で背景色から「入手ソフト」へ入れてしまっていた値は、実入手の記録ではないため取り除く
    const fromFill = (r.hint.games || []).map(g => GAME_LABEL[g]);
    if (r.game && fromFill.includes(r.game)) { log.push(`${r.dex}: 入手ソフト「${r.game}」を削除（背景色由来のため）`); r.game = ''; }
  }
  r.hint = r.hint ?? null; r.review = computeReview(r.hint);
  return r;
}

export function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VER);
    r.onupgradeneeded = ev => {
      const d = r.result, t = r.transaction, old = ev.oldVersion;
      if (old < 1) {
        d.createObjectStore('records', { keyPath: 'key' }); d.createObjectStore('settings', { keyPath: 'k' });
        d.createObjectStore('history', { keyPath: 'id', autoIncrement: true }); d.createObjectStore('meta', { keyPath: 'k' });
      }
      if (old < 2) {
        d.createObjectStore('species', { keyPath: 'dex' });   // 取得した図鑑詳細（ポケモン単位）
        d.createObjectStore('lookup', { keyPath: 'k' });      // 特性・タイプ・道具・進化チェーン等
        if (old === 1) {                                       // 移行：先にバックアップを保存してから変換
          const rs = t.objectStore('records'), ms = t.objectStore('meta');
          rs.getAll().onsuccess = e => {
            const recs = e.target.result, log = [];
            ms.put({ k: 'premigration-v1', v: { at: new Date().toISOString(), from: 1, to: 2, records: structuredClone(recs) } });
            for (const x of recs) rs.put(migrateRecord(x, log));
            ms.put({ k: 'migrationLog', v: { at: new Date().toISOString(), from: 1, to: 2, count: recs.length, log } });
          };
        }
      }
    };
    r.onsuccess = () => { db = r.result; res(db); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('他のタブでアプリが開かれています。閉じてから開き直してください'));
  });
}
const rq = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
const os = (s, m = 'readonly') => db.transaction(s, m).objectStore(s);

export const allRecords = () => rq(os('records').getAll());
export async function allSettings() { const o = {}; for (const r of await rq(os('settings').getAll())) o[r.k] = r.v; return o; }
export const putSetting = (k, v) => rq(os('settings', 'readwrite').put({ k, v }));
export const getMeta = async k => (await rq(os('meta').get(k)))?.v;
export const putMeta = (k, v) => rq(os('meta', 'readwrite').put({ k, v }));

/** 取得データ（species / lookup）。1件ずつ確定するため、途中で失敗しても取得済みは残る。 */
export const getSpecies = dex => rq(os('species').get(dex));
export const allSpeciesKeys = () => rq(os('species').getAllKeys());
export async function putSpeciesMany(list) { const t = db.transaction('species', 'readwrite'); list.forEach(x => t.objectStore('species').put(x)); await done(t); }
export const getLookup = async k => (await rq(os('lookup').get(k)))?.v;
export const allLookup = async () => Object.fromEntries((await rq(os('lookup').getAll())).map(x => [x.k, x.v]));
export async function putLookupMany(obj) { const t = db.transaction('lookup', 'readwrite'); for (const [k, v] of Object.entries(obj)) t.objectStore('lookup').put({ k, v }); await done(t); }
export async function clearFetched() { const t = db.transaction(['species', 'lookup'], 'readwrite'); t.objectStore('species').clear(); t.objectStore('lookup').clear(); await done(t); }

/** 変更の確定。changes: [{key, before, after}]  after===null は削除。履歴に積んで取り消し可能にする。 */
export async function commit(label, changes) {
  if (!changes.length) return null;
  const t = db.transaction(['records', 'history'], 'readwrite');
  const rs = t.objectStore('records'), hs = t.objectStore('history');
  for (const c of changes) c.after ? rs.put(c.after) : rs.delete(c.key);
  const id = await rq(hs.add({ ts: Date.now(), label, changes }));
  const keys = await rq(hs.getAllKeys());
  for (const k of keys.slice(0, Math.max(0, keys.length - HISTORY_MAX))) hs.delete(k);
  await done(t);
  return id;
}
export const listHistory = async () => (await rq(os('history').getAll())).reverse();
export async function undoLast() {
  const t = db.transaction(['records', 'history'], 'readwrite');
  const rs = t.objectStore('records'), hs = t.objectStore('history');
  const keys = await rq(hs.getAllKeys());
  if (!keys.length) return null;
  const k = keys[keys.length - 1], h = await rq(hs.get(k));
  for (const c of h.changes) c.before ? rs.put(c.before) : rs.delete(c.key);
  hs.delete(k);
  await done(t);
  return h;
}
export const allSpecies = () => rq(os('species').getAll());
