// Excel由来情報の解釈ルール（ユーザー回答 2026-11-28 に基づく）。DB移行と取り込みの両方で使用。
//  〇 = 通常色は所持、色違いは未所持 / ◎ = 色違い所持（凡例）
//  背景色 = 「まだ所持していない」ポケモンの今後の入手先の目安（実際に入手したソフトではない）
//          薄緑=SVで入手可能 / 黄=剣盾で入手可能 / 濃灰=対象ソフトなし（ユーザー自身の管理用で網羅的ではない）
//  凡例にない色（暗灰色など）は意味を推測せず、元の情報のまま保持する。
export const FILL_TO_GAME = { 'SV入手': 'sv', '剣盾入手': 'swsh', 'ソフト無': 'none' };
export const GAME_LABEL = { sv: 'スカーレット・バイオレット', swsh: 'ソード・シールド', none: '対象ソフトなし' };

/** 背景色ラベル配列 → hint（入手先の目安。所持状況とは別管理・origin='excel'） */
export function makeHint(symbol, fills, cell) {
  const games = [], unknownFills = [];
  for (const f of fills || []) {
    if (FILL_TO_GAME[f]) games.push(FILL_TO_GAME[f]);
    else { const m = String(f).match(/\((.*)\)/); unknownFills.push(m ? m[1] : String(f)); }
  }
  return { origin: 'excel', symbol: symbol ?? null, games, unknownFills, cell: cell ?? null };
}
/** 記号と背景色の矛盾など「確認対象」の理由を返す（所持状況は書き換えない） */
export function computeReview(hint) {
  if (!hint) return [];
  const r = [], s = hint.symbol, g = hint.games;
  if (s === '◎' && (g.length || hint.unknownFills.length)) r.push('◎（色違い所持）なのに背景色（今後の入手先の色）が付いています');
  if ((s === '◎' || s === '〇') && g.includes('none')) r.push('所持記号があるのに「対象ソフトなし」の色が付いています');
  if (s === '×' && !(g.length === 1 && g[0] === 'none') ) r.push('×（ドリボ未対応/色未確認）の背景色が「対象ソフトなし」ではありません');
  if (g.includes('none') && g.length > 1) r.push('「対象ソフトなし」と他のソフトの色が併存しています');
  if (hint.unknownFills.length) r.push('凡例にない背景色（意味未確認・元情報のまま保持）');
  return r;
}
