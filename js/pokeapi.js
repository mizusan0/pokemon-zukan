// PokéAPI（非公式のコミュニティAPI。ポケモン公式の情報ではありません）からの取得・正規化。
// ブラウザ（設定画面の「図鑑データを取得」）と Node（tools/fetch_pokeapi.mjs）の両方で動く。
// 方針: 取得できなかった項目は null のまま（推測で埋めない）。値の出典・取得日時を各データに付ける。
export const API_BASE = 'https://pokeapi.co/api/v2';
export const SCHEMA = 2;
const JA = ['ja-Hrkt', 'ja'];
export const idOf = url => +String(url).replace(/\/$/, '').split('/').pop();
export const slugOf = url => String(url).replace(/\/$/, '').split('/').pop();
const pickJa = (names, field = 'name') => { for (const l of JA) { const e = names?.find(n => n.language.name === l); if (e && e[field]) return e[field]; } return null; };
const pickEn = (names, field = 'name') => names?.find(n => n.language.name === 'en')?.[field] ?? null;
const GEN = { 'generation-i': 1, 'generation-ii': 2, 'generation-iii': 3, 'generation-iv': 4, 'generation-v': 5, 'generation-vi': 6, 'generation-vii': 7, 'generation-viii': 8, 'generation-ix': 9 };

/** 取得クライアント: 同時接続数制限・再試行(指数バックオフ)・404は再試行しない・中断対応 */
export function makeClient({ base = API_BASE, fetchFn = (...a) => fetch(...a), concurrency = 6, retries = 3, signal, onRequest, cache } = {}) {
  let active = 0; const q = [];
  const pump = () => { while (active < concurrency && q.length) { const j = q.shift(); active++; j().finally(() => { active--; pump(); }); } };
  const schedule = fn => new Promise((res, rej) => { q.push(() => fn().then(res, rej)); pump(); });
  async function getUrl(url) {
    if (cache) { const c = await cache.get(url); if (c) return c; }
    return schedule(async () => {
      let err;
      for (let i = 0; i < retries; i++) {
        if (signal?.aborted) throw Object.assign(new Error('中断しました'), { aborted: true });
        try {
          const r = await fetchFn(url, { signal });
          if (r.status === 404) throw Object.assign(new Error('404 ' + url), { notFound: true });
          if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
          const j = await r.json(); onRequest?.(url); if (cache) await cache.set(url, j); return j;
        } catch (e) { if (e.notFound || e.aborted || e.name === 'AbortError') throw e; err = e; await new Promise(r => setTimeout(r, 400 * 2 ** i)); }
      }
      throw err;
    });
  }
  return { getUrl, get: p => getUrl(/^https?:/.test(p) ? p : `${base}/${p}`) };
}

/** フォルム分類（PokéAPIのフラグ・フォルム名に基づく規則。判断不能は 'other'）。 */
export function classifyForm(f, isDefaultVariety) {
  const fn = f.form_name || '';
  if (f.is_mega || /^mega/.test(fn) || fn === 'primal') return f.is_mega || /^mega/.test(fn) ? 'mega' : 'other';
  if (/gmax/.test(fn)) return 'gmax';
  if (f.is_battle_only) return 'battle';
  if (['alola', 'galar', 'hisui', 'paldea'].includes(fn) || /^paldea-/.test(fn)) return 'regional';
  if (fn === 'female' || fn === 'male') return 'gender';
  if (isDefaultVariety) return f.is_default ? 'base' : 'cosmetic';
  return 'other';
}
export const COLLECTIBLE = { base: true, regional: true, gender: true, cosmetic: true, other: true, mega: false, gmax: false, battle: false };

function cleanDetail(d) {
  const o = { trigger: d.trigger?.name || null };
  for (const k of ['min_level', 'min_happiness', 'min_affection', 'min_beauty', 'gender']) if (d[k]) o[k] = d[k];
  for (const k of ['item', 'held_item', 'known_move', 'known_move_type', 'location', 'party_type']) if (d[k]) o[k] = d[k].name;
  if (d.party_species) o.party_species = idOf(d.party_species.url);
  if (d.trade_species) o.trade_species = idOf(d.trade_species.url);
  if (d.time_of_day) o.time_of_day = d.time_of_day;
  if (d.relative_physical_stats !== null && d.relative_physical_stats !== undefined) o.relative_physical_stats = d.relative_physical_stats;
  if (d.needs_overworld_rain) o.needs_overworld_rain = true;
  if (d.turn_upside_down) o.turn_upside_down = true;
  return o;
}
const normChain = n => ({ dex: idOf(n.species.url), slug: n.species.name, details: (n.evolution_details || []).map(cleanDetail), next: (n.evolves_to || []).map(normChain) });
function chainRefs(n, refs) {
  for (const d of n.details) { for (const k of ['item', 'held_item']) if (d[k]) refs.item.add(d[k]); if (d.known_move) refs.move.add(d.known_move); if (d.location) refs.location.add(d.location); if (d.known_move_type) refs.type.add(d.known_move_type); if (d.party_type) refs.type.add(d.party_type); }
  n.next.forEach(x => chainRefs(x, refs));
}

/** 1種の取得。戻り値: { entry(保存用), chain, refs(後で名称を引く対象) } */
export async function fetchSpecies(c, dex) {
  const sp = await c.get(`pokemon-species/${dex}`);
  const pokes = await Promise.all(sp.varieties.map(v => c.getUrl(v.pokemon.url)));
  const refs = { ability: new Set(), item: new Set(), move: new Set(), location: new Set(), type: new Set(), egg: new Set(sp.egg_groups.map(g => g.name)) };
  const forms = [];
  for (let i = 0; i < pokes.length; i++) {
    const v = sp.varieties[i], p = pokes[i];
    const pfs = await Promise.all(p.forms.map(f => c.getUrl(f.url)));
    const common = {
      pokemon: p.name, imgId: p.id, types: [...p.types].sort((a, b) => a.slot - b.slot).map(t => t.type.name), height: p.height, weight: p.weight,
      abilities: p.abilities.map(a => ({ slug: a.ability.name, hidden: a.is_hidden, slot: a.slot })), stats: Object.fromEntries(p.stats.map(s => [s.stat.name, s.base_stat])),
    };
    p.abilities.forEach(a => refs.ability.add(a.ability.name)); common.types.forEach(t => refs.type.add(t));
    pfs.forEach(f => {
      const isBase = v.is_default && f.is_default;
      const cat = classifyForm(f, v.is_default);
      const key = isBase ? 'base' : (pfs.length > 1 ? f.name : p.name);
      forms.push({ key, ...common, formName: f.form_name || '', label: pickJa(f.form_names, 'name') || pickJa(f.names) || null, cat, collect: COLLECTIBLE[cat] ?? false, isDefault: isBase,
        sharedImage: pfs.length > 1 });     // 同一ポケモンIDの別模様（HOME画像がフォルム別に無い可能性）
    });
  }
  forms.sort((a, b) => (b.key === 'base') - (a.key === 'base'));
  let chain = null, chainId = null;
  if (sp.evolution_chain?.url) {
    chainId = idOf(sp.evolution_chain.url);
    chain = normChain((await c.getUrl(sp.evolution_chain.url)).chain); chainRefs(chain, refs);
  }
  const flavor = []; const seen = new Set();
  for (const e of sp.flavor_text_entries || []) {
    if (!JA.includes(e.language.name)) continue;
    const k = e.version.name + '|' + e.language.name; if (seen.has(k)) continue; seen.add(k);
    flavor.push({ v: e.version.name, lang: e.language.name, t: e.flavor_text.replace(/[\n\f­]/g, '').trim() });
  }
  const entry = {
    dex, fetchedAt: new Date().toISOString(), source: 'PokéAPI',
    ja: pickJa(sp.names), en: pickEn(sp.names), genusJa: pickJa(sp.genera, 'genus'), genusEn: pickEn(sp.genera, 'genus'),
    gen: GEN[sp.generation?.name] ?? null, genderRate: sp.gender_rate, captureRate: sp.capture_rate, hatchCounter: sp.hatch_counter, baseHappiness: sp.base_happiness,
    isLegendary: !!sp.is_legendary, isMythical: !!sp.is_mythical, isBaby: !!sp.is_baby, eggGroups: sp.egg_groups.map(g => g.name), chainId, flavor,
    forms: forms.length ? forms : null,
  };
  return { entry, chain, refs };
}

/** 名称ルックアップ（特性・道具・技・場所・タマゴグループ・タイプ）。失敗したものは含めず既存を維持。 */
export const TYPE_SLUGS = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];
export async function fetchLookups(c, refs, { onProgress } = {}) {
  TYPE_SLUGS.forEach(t => refs.type.add(t));   // タイプ相性の計算に全18タイプが必要
  const out = {}; const tasks = [];
  const add = (kind, slug, ep) => tasks.push(async () => {
    try {
      const j = await c.get(`${ep}/${slug}`); const v = { ja: pickJa(j.names), en: pickEn(j.names), src: 'PokéAPI' };
      if (kind === 'type') { const dr = j.damage_relations; v.dd = dr.double_damage_from.map(x => x.name); v.hd = dr.half_damage_from.map(x => x.name); v.nd = dr.no_damage_from.map(x => x.name); }
      out[`${kind}:${slug}`] = v;
    } catch (e) { if (e.aborted) throw e; }
  });
  for (const [kind, ep] of [['ability', 'ability'], ['item', 'item'], ['move', 'move'], ['location', 'location'], ['egg', 'egg-group'], ['type', 'type']]) for (const s of refs[kind]) add(kind, s, ep);
  let n = 0; await Promise.all(tasks.map(t => t().then(() => onProgress?.(++n, tasks.length))));
  return out;
}
export function mergeRefs(a, b) { for (const k of Object.keys(b)) b[k].forEach(x => a[k].add(x)); return a; }
export const emptyRefs = () => ({ ability: new Set(), item: new Set(), move: new Set(), location: new Set(), type: new Set(), egg: new Set() });

/** 一覧・検索・並べ替え用の軽量インデックス */
export function indexEntry(e, base) {
  const f0 = e.forms?.find(f => f.key === 'base') || e.forms?.[0];
  const bst = f0 ? Object.values(f0.stats).reduce((a, b) => a + b, 0) : null;
  return { en: e.en, ja: e.ja, types: f0?.types || null, bst, forms: e.forms && e.forms.length > 1 ? e.forms.map(f => [f.key, f.cat, f.collect ? 1 : 0]) : null, legendary: e.isLegendary, mythical: e.isMythical, at: e.fetchedAt };
}
/** 日本語名の照合（PokéAPI名 vs アプリの名称）。不一致は確認対象として返す。 */
export function checkNames(entries, pokedex) {
  const nk = s => String(s ?? '').normalize('NFKC');
  const by = new Map(pokedex.map(p => [p.dex, p.name])); const bad = [];
  for (const e of entries) { const mine = by.get(e.dex); if (e.ja == null) bad.push({ dex: e.dex, app: mine, api: null, why: 'PokéAPIに日本語名がありません' }); else if (nk(e.ja) !== nk(mine)) bad.push({ dex: e.dex, app: mine, api: e.ja, why: '不一致' }); }
  return bad;
}
