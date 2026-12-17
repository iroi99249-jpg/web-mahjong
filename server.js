'use strict';
/*
 * Web Mahjong - online multiplayer mahjong server
 * Pure Node.js, zero external dependencies (built-in http only).
 * State is kept in memory; clients poll /api/state about once per second.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const zlib = require('zlib');
// Account layer (PHASE 2.4-A). Requiring it performs no I/O; it stays
// fully inert unless ACCOUNT_ENABLED=1 and the Turso env vars are set.
const accountDb = require('./db');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
// Discord Activity CSP blocks inline scripts and inline event handlers.
// index.html stays the single source file; at startup the server extracts
// its inline script blocks to /js/main.js and /js/sub.js and rewrites
// onclick="fn('arg')" attributes into data-act attributes dispatched by
// the delegated listener in main.js. Everyone gets the transformed page.
function transformHandlers(html) {
  const parseArgs = argsStr => {
    const trimmed = argsStr.trim();
    if (!trimmed) return [];
    return trimmed.split(',').map(a => {
      a = a.trim();
      if (a === 'event') return '__event__';
      const q = a.match(/^'([^']*)'$/);
      return q ? q[1] : a;
    });
  };
  const attrs = (q, name, args, extra) => {
    let out = 'data-act=' + q + name + q;
    if (args.length > 0) out += ' data-arg=' + q + args[0] + q;
    if (args.length > 1) out += ' data-arg2=' + q + args[1] + q;
    if (extra) out += extra;
    return out;
  };
  html = html.replace(/onclick=(\\?")if\(event\.target===this\)(\w+)\(\)\1/g,
    (m, q, fn) => attrs(q, fn, [], ' data-self=' + q + '1' + q));
  html = html.replace(/onclick=(\\?")(\w+)\(([^)]*)\)\1/g,
    (m, q, fn, args) => attrs(q, fn, parseArgs(args)));
  html = html.replace(/onchange=(\\?")if \(soundOn\) playTurn\(\)\1/g,
    (m, q) => 'data-act-change=' + q + 'playTurnIfSound' + q);
  html = html.replace(/onchange=(\\?")(\w+)\(([^)]*)\)\1/g,
    (m, q, fn) => 'data-act-change=' + q + fn + q);
  html = html.replace(/oninput=(\\?")(\w+)\('([^']*)', Number\(this\.value\)\)\1/g,
    (m, q, fn, arg) => 'data-act-input=' + q + fn + q + ' data-arg=' + q + arg + q);
  return html;
}
const INDEX_PATH = path.join(PUBLIC_DIR, 'index.html');
const INDEX_MTIME = fs.statSync(INDEX_PATH).mtime;
const INDEX_RAW = fs.readFileSync(INDEX_PATH, 'utf8');
const EXTRACTED_SCRIPTS = [];
const INDEX_SERVED = transformHandlers(INDEX_RAW).replace(/<script>([\s\S]*?)<\/script>/g, (m, code) => {
  EXTRACTED_SCRIPTS.push(code);
  return '<script src="/js/' + (EXTRACTED_SCRIPTS.length === 1 ? 'main' : 'sub') + '.js"></script>';
});
function serveTransformed(req, res, bodyText, contentType) {
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'Last-Modified': INDEX_MTIME.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'self' https://discord.com https://*.discordsays.com",
    'Referrer-Policy': 'same-origin',
  };
  const ims = req.headers['if-modified-since'];
  if (ims && Date.parse(ims) >= Math.floor(INDEX_MTIME.getTime() / 1000) * 1000) {
    res.writeHead(304, headers);
    return res.end();
  }
  let body = Buffer.from(bodyText, 'utf8');
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) && body.length >= 1024) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  return res.end(body);
}
const ICON_FILES = {};
for (const [iconPath, iconB64] of Object.entries(require('./icons.js'))) {
  ICON_FILES[iconPath] = Buffer.from(iconB64, 'base64');
}
// Anti-stall timeouts (milliseconds). Overridable via environment variables.
function timeoutFromEnv(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}
const PENDING_TIMEOUT_MS = timeoutFromEnv('PENDING_TIMEOUT_MS', 15000); // call window (pon/chi/ron/pass)
const TURN_TIMEOUT_MS = timeoutFromEnv('TURN_TIMEOUT_MS', 60000); // one human turn to discard
const AWAY_AFTER_MS = timeoutFromEnv('AWAY_AFTER_MS', 10000); // no poll for this long = away (auto-play)
const TIMEOUT_SWEEP_MS = 1000; // periodic server-side sweep interval
// Admin accounts (by player code) may preview special win effects from the
// account screen, including effects they have not unlocked. Comma-separated
// player codes in ADMIN_PLAYER_CODES; empty/unset means nobody is an admin.
const ADMIN_PLAYER_CODES = new Set(String(process.env.ADMIN_PLAYER_CODES || '').split(',').map(s => s.trim()).filter(Boolean));
// Admin determination is an OR of two sources: the env list above and
// the DB-side flag (accounts.is_admin, managed through the admin API).
// Either one alone is enough; the env list keeps working exactly as
// before for accounts that have no DB flag.
function isAdminAccount(account) {
  return !!account && (ADMIN_PLAYER_CODES.has(account.playerCode) || !!account.isAdmin);
}
function isAdminPlayerRow(playerCode, dbFlag) {
  return ADMIN_PLAYER_CODES.has(playerCode) || !!dbFlag;
}

// ---------------------------------------------------------------- tiles
// Tile type: 0-8 manzu(1-9), 9-17 pinzu(1-9), 18-26 souzu(1-9),
//            27-33 honors (East,South,West,North,White,Green,Red)
function buildWall(numPlayers) {
  const types = [];
  for (let t = 0; t < 34; t++) {
    if (numPlayers === 3 && t >= 1 && t <= 7) continue; // sanma: manzu only 1 and 9
    types.push(t);
  }
  const wall = [];
  let id = 0;
  for (const t of types) {
    for (let i = 0; i < 4; i++) {
      // one red five per suit (manzu 5 does not exist in sanma)
      const red = (t === 4 || t === 13 || t === 22) && i === 0 && !(numPlayers === 3 && t === 4);
      wall.push({ id: id++, t, red });
    }
  }
  // shuffle
  for (let i = wall.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}
function isSuit(t) { return t < 27; }
function suitOf(t) { return Math.floor(t / 9); } // 0 man,1 pin,2 sou,3 honor
function rankOf(t) { return (t % 9) + 1; }
function isTerminalOrHonor(t) { return t >= 27 || rankOf(t) === 1 || rankOf(t) === 9; }
function countsOf(tiles) {
  const c = new Array(34).fill(0);
  for (const tile of tiles) c[tile.t]++;
  return c;
}
function sortHand(p) { p.hand.sort((a, b) => a.t - b.t || (a.red ? -1 : 0) - (b.red ? -1 : 0)); }
function doraFromIndicator(ind) {
  if (ind.t >= 31) return 27 + ((ind.t - 31 + 1) % 3); // dragons cycle
  if (ind.t >= 27) return 27 + ((ind.t - 27 + 1) % 4); // winds cycle
  const s = suitOf(ind.t), r = rankOf(ind.t);
  return s * 9 + (r % 9); // rank 9 -> 1
}
function countDora(room, p, extraIndicators) {
  const inds = extraIndicators || room.game.doraIndicators;
  let n = 0;
  const all = p.hand.concat(p.melds.flatMap(m => m.tiles));
  for (const tile of all) {
    if (tile.red) n++;
    for (const ind of inds) if (tile.t === doraFromIndicator(ind)) n++;
  }
  return n;
}

// ---------------------------------------------------------------- win check
// counts: array(34). meldCount: number of open melds already formed.
// Returns true if the closed part forms (4 - meldCount) sets + 1 pair,
// or a special hand (chiitoitsu / kokushi) when meldCount === 0.
function isWinningCounts(counts, meldCount) {
  if (meldCount === 0) {
    // chiitoitsu: 7 pairs
    let pairs = 0, kinds = 0;
    for (let t = 0; t < 34; t++) { if (counts[t] === 2) pairs++; if (counts[t] > 0) kinds++; }
    if (pairs === 7 && kinds === 7) return true;
    // kokushi musou: all terminals/honors, one duplicated
    const th = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
    if (th.every(t => counts[t] >= 1) && th.reduce((a, t) => a + counts[t], 0) === 14) return true;
  }
  const needSets = 4 - meldCount;
  const c = counts.slice();
  for (let pair = 0; pair < 34; pair++) {
    if (c[pair] < 2) continue;
    c[pair] -= 2;
    if (canFormSets(c, needSets)) { c[pair] += 2; return true; }
    c[pair] += 2;
  }
  return false;
}
function canFormSets(c, setsLeft) {
  let first = -1;
  for (let t = 0; t < 34; t++) if (c[t] > 0) { first = t; break; }
  if (first === -1) return setsLeft === 0;
  if (setsLeft === 0) return false;
  // triplet
  if (c[first] >= 3) {
    c[first] -= 3;
    if (canFormSets(c, setsLeft - 1)) { c[first] += 3; return true; }
    c[first] += 3;
  }
  // sequence
  if (isSuit(first) && rankOf(first) <= 7 && c[first + 1] > 0 && c[first + 2] > 0) {
    c[first]--; c[first + 1]--; c[first + 2]--;
    if (canFormSets(c, setsLeft - 1)) { c[first]++; c[first + 1]++; c[first + 2]++; return true; }
    c[first]++; c[first + 1]++; c[first + 2]++;
  }
  return false;
}
function isTenpai(p) {
  const c = countsOf(p.hand);
  for (let t = 0; t < 34; t++) {
    if (c[t] >= 4) continue;
    c[t]++;
    if (isWinningCounts(c, p.melds.length)) { c[t]--; return true; }
    c[t]--;
  }
  return false;
}
function canWinWith(p, tileType) {
  const c = countsOf(p.hand);
  c[tileType]++;
  return isWinningCounts(c, p.melds.length);
}

// ---------------------------------------------------------------- scoring
// Hand decomposition: enumerate every (pair + sets) reading of the closed
// part of the hand so yaku that depend on the reading (pinfu, iipeikou,
// sanshoku, ikkitsuukan, chanta, ...) are judged correctly. When several
// readings are possible the one with the most han wins.
function decomposeClosed(counts, needSets) {
  const results = [];
  let currentPair = -1;
  function rec(c, setsLeft, sets) {
    let first = -1;
    for (let t = 0; t < 34; t++) if (c[t] > 0) { first = t; break; }
    if (first === -1) {
      if (setsLeft === 0) results.push({ pair: currentPair, sets: sets.slice() });
      return;
    }
    if (setsLeft === 0) return;
    if (c[first] >= 3) {
      c[first] -= 3; sets.push({ kind: 'trip', t: first });
      rec(c, setsLeft - 1, sets);
      sets.pop(); c[first] += 3;
    }
    if (isSuit(first) && rankOf(first) <= 7 && c[first + 1] > 0 && c[first + 2] > 0) {
      c[first]--; c[first + 1]--; c[first + 2]--;
      sets.push({ kind: 'seq', t: first });
      rec(c, setsLeft - 1, sets);
      sets.pop(); c[first]++; c[first + 1]++; c[first + 2]++;
    }
  }
  const base = counts.slice();
  for (let pair = 0; pair < 34; pair++) {
    if (base[pair] < 2) continue;
    base[pair] -= 2;
    currentPair = pair;
    rec(base, needSets, []);
    base[pair] += 2;
  }
  return results;
}

function evaluateHand(room, seat, winTile, isTsumo, opts) {
  const g = room.game;
  const p = g.players[seat];
  const counts = countsOf(p.hand);
  if (winTile != null && !isTsumo) counts[winTile]++;
  const closed = p.melds.every(m => !m.open);
  const allTiles = p.hand.concat(p.melds.flatMap(m => m.tiles),
    winTile != null && !isTsumo ? [{ t: winTile, red: false }] : []);
  const roundWind = 27 + Math.min(3, Math.floor((g.handNumber - 1) / room.numPlayers));
  const seatWind = 27 + ((seat - g.dealer + room.numPlayers) % room.numPlayers);
  const isYakuhaiType = t => t >= 31 || t === roundWind || t === seatWind;
  const meldSets = p.melds.map(m => m.type === 'chi'
    ? { kind: 'seq', t: Math.min(...m.tiles.map(x => x.t)) }
    : { kind: 'trip', t: m.tiles[0].t });

  // decomposition-independent facts
  const isTanyao = allTiles.every(x => !isTerminalOrHonor(x.t));
  const suits = new Set();
  let hasHonor = false;
  for (const x of allTiles) { if (x.t >= 27) hasHonor = true; else suits.add(suitOf(x.t)); }
  let suitHan = null;
  if (suits.size === 1) {
    suitHan = hasHonor ? { name: '混一色', han: closed ? 3 : 2 } : { name: '清一色', han: closed ? 6 : 5 };
  }
  // Y1 composition facts (decomposition-independent)
  const GREEN_TILES = new Set([19, 20, 21, 23, 25, 32]); // 2,3,4,6,8 sou + hatsu
  const isTsuuiisouTiles = allTiles.length > 0 && allTiles.every(x => x.t >= 27);
  const isRyuuiisouTiles = allTiles.length > 0 && allTiles.every(x => GREEN_TILES.has(x.t));
  const isAllTerminals = allTiles.length > 0 && allTiles.every(x => x.t < 27 && isTerminalOrHonor(x.t));
  const isAllTermOrHonor = allTiles.length > 0 && allTiles.every(x => isTerminalOrHonor(x.t));
  const kanCount = p.melds.filter(m => m.type === 'kan').length;
  const effWinTile = isTsumo ? (p.drawn ? p.drawn.t : null) : winTile;

  const common = [];
  if (p.riichi) common.push(p.doubleRiichi ? { name: 'ダブルリーチ', han: 2 } : { name: 'リーチ', han: 1 });
  if (p.riichi && p.ippatsu) common.push({ name: '一発', han: 1 });
  if (isTsumo && closed) common.push({ name: '門前清自摸和', han: 1 });
  // PHASE 2 situational yaku (normal hands only; yakuman candidates never
  // receive `common`, so these cannot inflate a yakuman)
  if (isTsumo && p.drawnRinshan) common.push({ name: '嶺上開花', han: 1 });
  if (isTsumo && !p.drawnRinshan && g.wall && g.wall.length === 0) common.push({ name: '海底摸月', han: 1 });
  if (!isTsumo && g.lastDiscard && g.lastDiscard.final) common.push({ name: '河底撈魚', han: 1 });
  if (!isTsumo && opts && opts.chankan) common.push({ name: '槍槓', han: 1 });

  // candidates: { hanList, isChiitoi }
  const candidates = [];
  const totalTiles = counts.reduce((a, b) => a + b, 0) + p.melds.length * 3;

  // special hands (closed, no melds)
  let pairs = 0;
  for (let t = 0; t < 34; t++) if (counts[t] === 2) pairs++;
  const isChiitoi = p.melds.length === 0 && pairs === 7 && totalTiles === 14;
  const th = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  const isKokushi = p.melds.length === 0 && totalTiles === 14 && th.every(t => counts[t] >= 1);

  const isFirstDrawTsumo = isTsumo && !g.anyCall && g.turnCount != null && g.turnCount <= room.numPlayers && g.turnCount >= 1
    && p.melds.length === 0 && (!p.discards || p.discards.length === 0);
  if (isFirstDrawTsumo && totalTiles === 14 && isWinningCounts(counts, 0)) {
    const name = seat === g.dealer ? '天和' : '地和';
    return { hanList: [{ name, han: 13 }], han: 13, fu: 30, yakuman: 1, isDealer: seat === g.dealer };
  }
  if (isKokushi) {
    let yaku = 1;
    if (effWinTile != null) {
      const baseCounts = counts.slice(); baseCounts[effWinTile]--;
      if (th.every(t => baseCounts[t] >= 1)) yaku = 2; // held all 13 kinds: 13-wait
    }
    candidates.push({ hanList: [{ name: '国士無双', han: 13 * yaku }], isChiitoi: false, yakuman: yaku });
  }
  // chuuren poutou (closed, one suit, 1112345678999 + one of the suit)
  const isChuurenShape = p.melds.length === 0 && totalTiles === 14 && suits.size === 1 && !hasHonor && (() => {
    const s0 = [...suits][0] * 9;
    return counts[s0] >= 3 && counts[s0 + 8] >= 3 && [1, 2, 3, 4, 5, 6, 7].every(r => counts[s0 + r] >= 1);
  })();
  if (isChuurenShape) {
    let yaku = 1;
    if (effWinTile != null) {
      const s0 = [...suits][0] * 9;
      const baseCounts = counts.slice(); baseCounts[effWinTile]--;
      const pat = [3, 1, 1, 1, 1, 1, 1, 1, 3];
      if (pat.every((n, r) => baseCounts[s0 + r] === n)) yaku = 2; // pure 9-wait
    }
    candidates.push({ hanList: [{ name: '九蓮宝燈', han: 13 * yaku }], isChiitoi: false, yakuman: yaku });
  }
  if (isChiitoi && isTsuuiisouTiles) {
    candidates.push({ hanList: [{ name: '字一色', han: 13 }], isChiitoi: false, yakuman: 1 });
  } else if (isChiitoi && isRyuuiisouTiles) {
    candidates.push({ hanList: [{ name: '緑一色', han: 13 }], isChiitoi: false, yakuman: 1 });
  } else if (isChiitoi) {
    const list = [...common, { name: '七対子', han: 2 }];
    if (isTanyao) list.push({ name: '断ヤオ九', han: 1 });
    // chanta / junchan on seven pairs: every pair is terminal or honor
    const present = [];
    for (let t = 0; t < 34; t++) if (counts[t] > 0) present.push(t);
    if (present.every(t => isTerminalOrHonor(t))) {
      if (present.some(t => t >= 27)) list.push({ name: '混全帯ヤオ九', han: 2 });
      else list.push({ name: '純全帯ヤオ九', han: 3 });
    }
    if (suitHan) list.push(suitHan);
    candidates.push({ hanList: list, isChiitoi: true });
  }

  // standard hands: try every decomposition, keep the best below
  const decomps = isWinningCounts(counts, p.melds.length) && !isKokushi
    ? decomposeClosed(counts, 4 - p.melds.length) : [];
  const setHasTerminalOrHonor = s => s.kind === 'trip'
    ? isTerminalOrHonor(s.t)
    : (rankOf(s.t) === 1 || rankOf(s.t) === 7);
  const setHasHonor = s => s.kind === 'trip' && s.t >= 27;
  for (const dec of decomps) {
    const list = [...common];
    const allSets = dec.sets.concat(meldSets);
    const tripSets = allSets.filter(s => s.kind === 'trip');
    const dragonTrips = tripSets.filter(s => s.t >= 31).length;
    const windTrips = tripSets.filter(s => s.t >= 27 && s.t <= 30).length;
    // concealed triplets: closed-hand sets (a triplet completed by the
    // ron tile itself counts as open, unless the hand already held 3)
    // plus closed melds (ankan). Open melds never count.
    let concealedTrips = 0;
    for (const s of dec.sets) {
      if (s.kind !== 'trip') continue;
      if (!isTsumo && winTile != null && s.t === winTile && counts[winTile] < 4) continue;
      concealedTrips++;
    }
    for (const m of p.melds) if (m.type !== 'chi' && !m.open) concealedTrips++;
    // yakuman for this decomposition: only the yakuman are scored
    const yakuEntries = [];
    let yakuMult = 0;
    const addYaku = (name, mult) => { yakuEntries.push({ name, han: 13 * mult }); yakuMult += mult; };
    if (isTsuuiisouTiles) addYaku('字一色', 1);
    if (isRyuuiisouTiles) addYaku('緑一色', 1);
    if (dragonTrips === 3) addYaku('大三元', 1);
    if (windTrips === 4) addYaku('大四喜', 2);
    else if (windTrips === 3 && dec.pair >= 27 && dec.pair <= 30) addYaku('小四喜', 1);
    if (concealedTrips === 4) addYaku('四暗刻', (effWinTile != null && dec.pair === effWinTile) ? 2 : 1);
    if (kanCount === 4) addYaku('四槓子', 1);
    if (isAllTerminals && tripSets.length === 4) addYaku('清老頭', 1);
    if (yakuMult > 0) { candidates.push({ hanList: yakuEntries, isChiitoi: false, yakuman: yakuMult }); continue; }
    const isHonroutou = isAllTermOrHonor && tripSets.length === 4;
    // yakuhai triplets (closed sets + melds)
    for (const s of allSets) {
      if (s.kind !== 'trip') continue;
      if (s.t >= 31) list.push({ name: '役牌（ドラゴン）', han: 1 });
      else if (s.t === roundWind) list.push({ name: '役牌（場風）', han: 1 });
      else if (s.t === seatWind) list.push({ name: '役牌（自風）', han: 1 });
    }
    // toitoi (honroutou replaces toitoi + chanta, see below)
    if (!isHonroutou && allSets.length === 4 && allSets.every(s => s.kind === 'trip')) list.push({ name: '対々和', han: 2 });
    if (isHonroutou) list.push({ name: '混老頭', han: 2 });
    if (concealedTrips === 3) list.push({ name: '三暗刻', han: 2 });
    if (dragonTrips === 2 && dec.pair >= 31) list.push({ name: '小三元', han: 2 });
    if (kanCount === 3) list.push({ name: '三槓子', han: 2 });
    // Wait kinds this decomposition can represent for the winning tile.
    const waitKinds = new Set();
    if (effWinTile != null) {
      if (dec.pair === effWinTile) waitKinds.add('tanki');
      for (const s of dec.sets) {
        if (s.kind === 'trip' && s.t === effWinTile) waitKinds.add('shanpon');
        if (s.kind === 'seq' && effWinTile >= s.t && effWinTile <= s.t + 2) {
          if (effWinTile === s.t + 1) waitKinds.add('kanchan');
          else if ((rankOf(s.t) === 1 && effWinTile === s.t + 2) || (rankOf(s.t) === 7 && effWinTile === s.t)) waitKinds.add('penchan');
          else waitKinds.add('ryanmen');
        }
      }
    }
    const pinfuShape = closed && allSets.every(s => s.kind === 'seq') && !isYakuhaiType(dec.pair);
    const pinfuPossible = pinfuShape && waitKinds.has('ryanmen');
    // iipeikou / ryanpeikou: identical sequences inside the closed hand, menzen only
    if (closed) {
      const seqCount = {};
      for (const s of dec.sets) if (s.kind === 'seq') seqCount[s.t] = (seqCount[s.t] || 0) + 1;
      let seqPairs = 0;
      for (const t of Object.keys(seqCount)) seqPairs += Math.floor(seqCount[t] / 2);
      if (seqPairs >= 2) list.push({ name: '二盃口', han: 3 });
      else if (seqPairs === 1) list.push({ name: '一盃口', han: 1 });
    }
    // sanshoku doujun (same sequence in all three suits)
    const seqStarts = new Set(allSets.filter(s => s.kind === 'seq').map(s => s.t));
    for (let r = 0; r < 7; r++) {
      if (seqStarts.has(r) && seqStarts.has(9 + r) && seqStarts.has(18 + r)) {
        list.push({ name: '三色同順', han: closed ? 2 : 1 });
        break;
      }
    }
    // sanshoku doukou (same-rank triplets in all three suits)
    const tripTypes = new Set(allSets.filter(s => s.kind === 'trip').map(s => s.t));
    for (let r = 0; r < 9; r++) {
      if (tripTypes.has(r) && tripTypes.has(9 + r) && tripTypes.has(18 + r)) {
        list.push({ name: '三色同刻', han: 2 });
        break;
      }
    }
    // ikkitsuukan (123/456/789 sequences in one suit)
    for (let s = 0; s < 3; s++) {
      if (seqStarts.has(s * 9) && seqStarts.has(s * 9 + 3) && seqStarts.has(s * 9 + 6)) {
        list.push({ name: '一気通貫', han: closed ? 2 : 1 });
        break;
      }
    }
    // chanta / junchan: every set and the pair touches a terminal or honor
    if (!isHonroutou && allSets.length === 4 && allSets.every(setHasTerminalOrHonor) && isTerminalOrHonor(dec.pair)) {
      const anyHonor = allSets.some(setHasHonor) || dec.pair >= 27;
      if (anyHonor) list.push({ name: '混全帯ヤオ九', han: closed ? 2 : 1 });
      else list.push({ name: '純全帯ヤオ九', han: closed ? 3 : 2 });
    }
    if (isTanyao) list.push({ name: '断ヤオ九', han: 1 });
    if (suitHan) list.push(suitHan);
    // Fu for this decomposition. Triplet/kan fu, pair fu, wait fu,
    // menzen-ron +10, tsumo +2 (pinfu tsumo stays 20).
    const tripFu = (t, open, kan) => {
      const base = isTerminalOrHonor(t) ? 4 : 2;
      return base * (open ? 1 : 2) * (kan ? 4 : 1);
    };
    let meldFu = 0;
    for (const m of p.melds) {
      if (m.type === 'chi') continue;
      meldFu += tripFu(m.tiles[0].t, !!m.open, m.type === 'kan');
    }
    let closedFu = 0;
    for (const s of dec.sets) {
      if (s.kind !== 'trip') continue;
      const openByRon = !isTsumo && winTile != null && s.t === winTile && counts[winTile] < 4;
      closedFu += tripFu(s.t, openByRon, false);
    }
    const pairFu = dec.pair === roundWind && dec.pair === seatWind ? 4
      : isYakuhaiType(dec.pair) ? 2 : 0;
    const calcFu = (waitFu, isPinfu) => {
      if (isPinfu && isTsumo) return 20;
      let fu = 20 + meldFu + closedFu + pairFu + waitFu;
      if (!isTsumo && closed) fu += 10;
      if (isTsumo) fu += 2;
      fu = Math.ceil(fu / 10) * 10;
      if (fu < 30) fu = 30; // open ron pinfu shape etc.
      return fu;
    };
    const maxWaitFu = (waitKinds.has('tanki') || waitKinds.has('kanchan') || waitKinds.has('penchan')) ? 2 : 0;
    if (pinfuPossible) {
      candidates.push({ hanList: [...list, { name: 'ピンフ', han: 1 }], isChiitoi: false, fu: calcFu(0, true) });
      if (maxWaitFu > 0) candidates.push({ hanList: list, isChiitoi: false, fu: calcFu(maxWaitFu, false) });
    } else {
      candidates.push({ hanList: list, isChiitoi: false, fu: calcFu(maxWaitFu, false) });
    }
  }

  if (!candidates.length) return null;
  let best = null;
  for (const cand of candidates) {
    const n = cand.hanList.reduce((a, h) => a + h.han, 0);
    const y = cand.yakuman || 0;
    const fu = cand.isChiitoi ? 25 : (cand.fu || 30);
    const base = y > 0 ? 8000 * y : n >= 13 ? 8000 : n >= 11 ? 6000 : n >= 8 ? 4000
      : n >= 6 ? 3000 : n >= 5 ? 2000 : Math.min(fu * Math.pow(2, 2 + n), 2000);
    if (!best || base > best.base || (base === best.base && n > best.hanCount)) {
      best = { hanList: cand.hanList, hanCount: n, isChiitoi: cand.isChiitoi, yakuman: y, fu, base };
    }
  }
  if (best.yakuman > 0) {
    // yakuman: no dora, no other yaku; han is 13 per yakuman multiple
    return { hanList: best.hanList, han: best.hanCount, fu: 30, yakuman: best.yakuman, isDealer: seat === g.dealer };
  }
  const han = best.hanList.slice();
  let hanCount = best.hanCount;
  if (hanCount === 0) return null;
  // dora (counted after yaku confirmed)
  let dora = countDora(room, p);
  if (p.riichi && isWinningCounts(counts, p.melds.length)) {
    const ura = g.doraIndicators.map((_, i) => g.uraIndicators[i]).filter(Boolean);
    if (ura.length) dora += countDoraWith(room, p, ura);
  }
  if (dora > 0) { han.push({ name: 'ドラ', han: dora }); hanCount += dora; }
  if (!isTsumo && !(opts && opts.chankan) && seat !== g.dealer && !g.anyCall && g.turnCount != null && g.turnCount <= 1 && p.discards.length === 0 && closed) {
    return { hanList: [{ name: '人和', han: 5 }], han: 5, fu: 30, yakuman: 0, isDealer: false };
  }
  return { hanList: han, han: hanCount, fu: best.fu, yakuman: 0, isDealer: seat === g.dealer };
}
function countDoraWith(room, p, inds) {
  let n = 0;
  const all = p.hand.concat(p.melds.flatMap(m => m.tiles));
  // 抜きドラ: each nuked north counts as one dora, plus indicator match
  if (inds === room.game.doraIndicators && p.nuki) n += p.nuki;
  for (let i = 0; i < (p.nuki || 0); i++) for (const ind of inds) if (30 === doraFromIndicator(ind)) n++;
  for (const tile of all) for (const ind of inds) if (tile.t === doraFromIndicator(ind)) n++;
  return n;
}
function hasAnySequence(counts) {
  for (let t = 0; t < 27; t++) {
    if (rankOf(t) <= 7 && counts[t] > 0 && counts[t + 1] > 0 && counts[t + 2] > 0) return true;
  }
  return false;
}
function ceil100(n) { return Math.ceil(n / 100) * 100; }
function scorePoints(han, fu, isDealer, isTsumo, yakuman) {
  let base;
  if (yakuman > 0) base = 8000 * yakuman;
  else if (han >= 13) base = 8000;
  else if (han >= 11) base = 6000;
  else if (han >= 8) base = 4000;
  else if (han >= 6) base = 3000;
  else if (han >= 5) base = 2000;
  else if ((han === 4 && fu >= 30) || (han === 3 && fu >= 60)) base = 2000; // 切り上げ満貫
  else base = Math.min(fu * Math.pow(2, 2 + han), 2000);
  if (isTsumo) {
    if (isDealer) return { all: ceil100(base * 2), total: ceil100(base * 2) * 3, label: `${ceil100(base * 2)}オール` };
    return { ko: ceil100(base), oya: ceil100(base * 2), total: ceil100(base) * 2 + ceil100(base * 2), label: `${ceil100(base)}・${ceil100(base * 2)}` };
  }
  const total = ceil100(base * (isDealer ? 6 : 4));
  return { total, label: `${total}` };
}

// ---------------------------------------------------------------- rooms / game flow
const rooms = new Map();
const activityRooms = new Map(); // Discord Activity instanceId -> room code
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let code;
  do { code = Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(''); } while (rooms.has(code));
  return code;
}
function newPlayer(name, isCPU) {
  return { id: crypto.randomUUID(), name, isCPU: !!isCPU, epoch: 1, lastSeen: Date.now() };
}

function createRoom(hostName, numPlayers, length) {
  const code = newCode();
  const room = {
    code, numPlayers, length, // length: 'east' | 'east-south'
    phase: 'lobby', // lobby | playing | finished
    members: [newPlayer(hostName, false)], // lobby members (humans), seat order = join order then CPUs
    endVotes: new Set(), // playerIds voting to end the game early
    spectators: new Map(), // spectatorId -> { id, name, lastSeen }
    game: null,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function totalHands(room) { return room.numPlayers * (room.length === 'east' ? 1 : 2); }

// ------------------------------------------------------------ anti-stall timers
// (Re)arm the turn timer for the player who must now discard. Only human
// players get a deadline; CPU seats act instantly and never need one.
// A human member is "away" when their client has not polled for
// AWAY_AFTER_MS (page closed, app backgrounded, connection lost). Away
// seats are driven by the CPU logic so the game never stalls waiting
// for them; the takeover lifts automatically when they poll again.
function memberAway(m) {
  return !!m && !m.isCPU && (Date.now() - (m.lastSeen || 0) > AWAY_AFTER_MS);
}
function seatAway(room, seat) {
  const g = room.game;
  return !!g && !!g.seats[seat] && memberAway(g.seats[seat]);
}
function seatAuto(room, seat) {
  const g = room.game;
  if (!g || !g.players[seat]) return false;
  return g.players[seat].isCPU || seatAway(room, seat);
}
function armTurnTimer(room) {
  const g = room.game;
  if (!g) return;
  g.turnStartedAt = null; g.turnDeadline = null;
  if (room.phase !== 'playing' || g.phase !== 'playing' || g.pending) return;
  const p = g.players[g.current];
  if (p && !seatAuto(room, g.current)) {
    g.turnStartedAt = Date.now();
    g.turnDeadline = g.turnStartedAt + TURN_TIMEOUT_MS;
  }
}
function armPendingTimer(room) {
  const g = room.game;
  if (!g || !g.pending) return;
  const now = Date.now();
  g.pending.createdAt = now;
  g.pending.deadline = now + PENDING_TIMEOUT_MS;
  // the discarder's turn is over; no turn timer runs during a call window
  g.turnStartedAt = null; g.turnDeadline = null;
}
// Pick the tile an idle human would auto-discard: tsumogiri (the drawn tile)
// when identifiable, otherwise the least useful tile in hand (same heuristic
// the CPU uses). Riichi is never declared automatically.
function chooseAutoDiscardTile(p) {
  if (p.drawn && p.hand.some(t => t.id === p.drawn.id) && !(p.noDiscard && p.noDiscard.includes(p.drawn.t))) return p.drawn;
  let best = null;
  for (const tile of p.hand) {
    if (p.noDiscard && p.noDiscard.includes(tile.t)) continue;
    const use = tileUsefulness(p, tile);
    if (!best || use < best.use) best = { tile, use };
  }
  return best ? best.tile : p.hand[p.hand.length - 1];
}
function expirePending(room) {
  const g = room.game;
  const pend = g.pending;
  if (!pend || !pend.deadline || Date.now() < pend.deadline) return false;
  let timedOut = false;
  for (const s of Object.keys(pend.candidates).map(Number)) {
    if (!g.players[s].isCPU && !(s in pend.responses)) {
      pend.responses[s] = 'pass'; // treated as 見送り (pass)
      timedOut = true;
    }
  }
  if (timedOut) g.log.push('鳴き確認の制限時間切れ（自動で見送り）');
  maybeResolvePending(room);
  return true;
}
function autoDiscardForCurrent(room) {
  const g = room.game;
  const p = g.players[g.current];
  if (!p || p.isCPU || !p.hand.length) return false;
  const tile = chooseAutoDiscardTile(p);
  if (!tile) return false;
  g.turnStartedAt = null; g.turnDeadline = null; // disarm before acting to avoid re-entry
  g.log.push(`${p.name} の制限時間切れ（自動で切りました）`);
  const out = doDiscard(room, g.current, tile.id, false);
  if (out && out.error) {
    g.log.push(`自動打牌に失敗しました: ${out.error}`);
    armTurnTimer(room);
    return false;
  }
  return true;
}
// Apply any due timeouts for one room. Safe to call at any time.
function enforceTimeouts(room) {
  const g = room && room.game;
  if (!g || room.phase !== 'playing' || g.phase !== 'playing') return;
  const now = Date.now();
  if (g.pending) {
    // Away candidates are filled with the CPU decision inside
    // maybeResolvePending, so a dropped player never holds the window.
    maybeResolvePending(room);
    if (g.pending && g.pending.deadline && now >= g.pending.deadline) expirePending(room);
    return;
  }
  if (g.players[g.current] && !g.players[g.current].isCPU && seatAway(room, g.current)) {
    g.turnStartedAt = null; g.turnDeadline = null; // disarm the 60s timer
    runCPULoop(room); // the CPU drives the away seat at normal speed
    return;
  }
  if (g.turnDeadline && now >= g.turnDeadline) autoDiscardForCurrent(room);
}
const LOBBY_STALE_MS = 10 * 60 * 1000;
function pruneStaleLobbyMembers(room) {
  if (room.phase !== 'lobby' && room.phase !== 'finished') return;
  const cutoff = Date.now() - LOBBY_STALE_MS;
  room.members = room.members.filter(m => m.isCPU || (m.lastSeen || 0) >= cutoff);
}
function sweepTimeouts() {
  for (const room of [...rooms.values()]) {
    try {
      enforceTimeouts(room);
      // Abandoned lobby/finished rooms: drop members who stopped
      // polling long ago, and delete the room when nobody remains.
      pruneStaleLobbyMembers(room);
      if ((room.phase === 'lobby' || room.phase === 'finished') && room.members.length === 0) {
        rooms.delete(room.code);
        if (room.activityInstanceId && activityRooms.get(room.activityInstanceId) === room.code) {
          activityRooms.delete(room.activityInstanceId);
        }
      }
    } catch (e) { console.error('timeout sweep error', e); }
  }
}

function endVotesNeeded(room) {
  // half of the human players, rounded up; CPUs never vote and are
  // not counted. One human alone can always end a CPU game.
  return Math.max(1, Math.ceil(room.members.length / 2));
}
function endGameByVote(room) {
  const g = room.game;
  if (!g) return;
  g.pending = null;
  g.turnStartedAt = null; g.turnDeadline = null;
  g.result = { type: 'vote', winner: null, text: '投票により対局を終了しました' };
  g.phase = 'finished';
  room.phase = 'finished';
  g.log.push('投票により対局を終了しました');
  recordMatchResult(room);
}

// ------------------------------------------------------------ PHASE 3-1: match records
// Recording is fire-and-forget: it must never delay or break the game.
// Failures retry a bounded number of times from a bounded in-memory queue.
// NOTE: the queue lives in server memory only — a restart (for example a
// Render redeploy) loses any match results not yet recorded. The DB layer
// (recordMatch) is idempotent, so a duplicate call can never double-count.
const MATCH_RECORD_MAX_ATTEMPTS = 3;
const MATCH_RECORD_QUEUE_LIMIT = 50;
const MATCH_RECORD_RETRY_DELAYS_MS = [1000, 5000];
const matchRecordQueue = [];
let matchRecordProcessing = false;
let matchRecordDropped = 0;

function matchPlacements(scores) {
  // competition ranking: tied players share the placement and the next
  // placement skips by the size of the tie (1, 1, 3)
  return scores.map(s => 1 + scores.filter(o => o > s).length);
}

function recordMatchResult(room) {
  const g = room.game;
  if (!g || g.matchRecorded) return;
  g.matchRecorded = true;
  if (!g.handsCompleted) return; // no completed hand: nothing worth recording
  const placements = matchPlacements(g.scores);
  const rows = [];
  for (let seat = 0; seat < g.seats.length; seat++) {
    const m = g.seats[seat];
    if (!m || m.isCPU || !m.accountId) continue; // humans with accounts only
    const ms = (g.matchStats && g.matchStats[seat]) || { agari: 0, ron: 0, tsumo: 0 };
    rows.push({
      accountId: m.accountId, seat, finalScore: g.scores[seat], placement: placements[seat],
      handsPlayed: g.handsCompleted, agariCount: ms.agari, ronCount: ms.ron, tsumoCount: ms.tsumo,
    });
  }
  if (!rows.length) return;
  enqueueMatchRecord({ matchId: g.matchId, endedAt: Date.now(), rows });
}

function enqueueMatchRecord(payload) {
  if (matchRecordQueue.length >= MATCH_RECORD_QUEUE_LIMIT) {
    matchRecordDropped++;
    console.error(`[match-record] queue full (${MATCH_RECORD_QUEUE_LIMIT}); dropped match ${payload.matchId} (total dropped: ${matchRecordDropped})`);
    return;
  }
  matchRecordQueue.push({ payload, attempts: 0 });
  processMatchRecordQueue();
}

async function processMatchRecordQueue() {
  if (matchRecordProcessing) return;
  matchRecordProcessing = true;
  try {
    while (matchRecordQueue.length) {
      const item = matchRecordQueue[0];
      let res = null;
      try { res = await accountDb.recordMatch(item.payload); } catch (e) { res = null; }
      if (res && res.outcome === 'committed') { matchRecordQueue.shift(); continue; }
      if (res && !res.retryable) {
        console.error(`[match-record] not retryable; dropping match ${item.payload.matchId}: ${res.classification || res.category || 'unknown'}`);
        matchRecordQueue.shift(); continue;
      }
      item.attempts++;
      if (item.attempts >= MATCH_RECORD_MAX_ATTEMPTS) {
        console.error(`[match-record] giving up on match ${item.payload.matchId} after ${item.attempts} attempts`);
        matchRecordQueue.shift(); continue;
      }
      const delay = MATCH_RECORD_RETRY_DELAYS_MS[Math.min(item.attempts - 1, MATCH_RECORD_RETRY_DELAYS_MS.length - 1)];
      await new Promise(r => { const t = setTimeout(r, delay); if (t.unref) t.unref(); });
    }
  } finally {
    matchRecordProcessing = false;
  }
}
function startGame(room) {
  room.endVotes = new Set();
  // fill empty seats with CPU
  const seats = room.members.slice(0, room.numPlayers);
  let cpuN = 1;
  while (seats.length < room.numPlayers) seats.push(newPlayer(`CPU${cpuN++}`, true));
  room.phase = 'playing';
  const startScore = room.numPlayers === 3 ? 35000 : 25000;
  room.game = {
    phase: 'playing',
    handNumber: 1, dealer: 0, honba: 0, riichiSticks: 0,
    scores: seats.map(() => startScore),
    seats, // player objects in seat order
    wall: [], doraIndicators: [], uraIndicators: [],
    players: [], current: 0, pending: null, lastDiscard: null, anyCall: false,
    result: null, log: [],
    turnStartedAt: null, turnDeadline: null,
    // PHASE 3-1: match recording state (server memory only)
    matchId: crypto.randomUUID(), matchRecorded: false, handsCompleted: 0,
    matchStats: seats.map(() => ({ agari: 0, ron: 0, tsumo: 0 })),
  };
  startHand(room);
}

function startHand(room) {
  const g = room.game;
  g.wall = buildWall(room.numPlayers);
  g.deadWall = g.wall.splice(0, 14); // 王牌
  g.doraIndicators = [g.deadWall.pop()];
  g.uraIndicators = [g.deadWall.pop()];
  g.turnCount = 0; g.kanCountTotal = 0; g.pendingKanDora = 0;
  g.players = g.seats.map((s, i) => ({
    seat: i, name: s.name, title: s.title || null, isCPU: s.isCPU, hand: [], melds: [], discards: [],
    riichi: false, doubleRiichi: false, ippatsu: false, furiten: false, drawn: null, drawnRinshan: false,
    tempFuriten: false, riichiFuriten: false, noDiscard: [], calledAway: false, paoFrom: null, kanCount: 0, nuki: 0,
  }));
  for (let r = 0; r < 13; r++) for (let i = 0; i < room.numPlayers; i++) g.players[i].hand.push(g.wall.pop());
  for (const p of g.players) sortHand(p);
  g.current = g.dealer;
  g.pending = null; g.result = null; g.lastDiscard = null; g.anyCall = false;
  g.turnStartedAt = null; g.turnDeadline = null;
  g.log.push(`${g.handNumber}局開始（親：${g.players[g.dealer].name}）`);
  drawForCurrent(room, true);
  armTurnTimer(room);
  runCPULoop(room);
}

function drawForCurrent(room, isFirst, fromKan) {
  const g = room.game;
  const p = g.players[g.current];
  let tile;
  if (fromKan) {
    tile = g.deadWall.pop();
    if (g.wall.length > 0) g.deadWall.push(g.wall.pop()); // replenish dead wall
  } else {
    if (g.wall.length === 0) { exhaustHand(room); return false; }
    tile = g.wall.pop();
    g.turnCount = (g.turnCount || 0) + 1;
    p.tempFuriten = false; // 同巡フリテンは自分のツモで解消
    p.noDiscard = [];
  }
  p.hand.push(tile); p.drawn = tile; p.drawnRinshan = !!fromKan;
  sortHand(p);
  return true;
}
function revealKanDora(room) {
  const g = room.game;
  while (g.pendingKanDora > 0 && g.deadWall.length > 1) {
    g.doraIndicators.push(g.deadWall.pop());
    g.uraIndicators.push(g.deadWall.pop());
    g.pendingKanDora--;
  }
}
function clearIppatsu(room) { for (const q of room.game.players) q.ippatsu = false; }

function nextSeat(room, seat) { return (seat + 1) % room.numPlayers; }

function doDiscard(room, seat, tileId, declareRiichi) {
  const g = room.game;
  const p = g.players[seat];
  const idx = p.hand.findIndex(t => t.id === tileId);
  if (idx === -1) return { error: 'その牌は手牌にありません' };
  if (p.riichi && p.drawn && tileId !== p.drawn.id) return { error: 'リーチ中はツモった牌しか捨てられません' };
  const discardTileObj = p.hand[idx];
  if (p.noDiscard && p.noDiscard.includes(discardTileObj.t)) return { error: '喰い替えはできません' };
  if (declareRiichi && !p.riichi) {
    if (g.scores[seat] < 1000) return { error: '1000点未満ではリーチできません' };
    if (p.melds.some(m => m.open)) return { error: '鳴いているとリーチできません' };
    if (!isTenpaiAfterDiscard(p)) return { error: 'テンパイしていないとリーチできません' };
    p.riichi = true; p.ippatsu = true;
    { const m = g.seats ? g.seats[seat] : null; if (m && m.accountId) bumpMission(m.accountId, 'riichi'); }
    // double riichi: declared on the player's very first discard while
    // nobody (including the player) has made any call yet this hand
    if (p.discards.length === 0 && !g.anyCall) p.doubleRiichi = true;
    g.scores[seat] -= 1000; g.riichiSticks++;
    g.log.push(`${p.name} がリーチ`);
  } else if (p.ippatsu) {
    // ippatsu covers only the rest of this round: the riichi player
    // has drawn (and not won) and now discards, so the window closes
    p.ippatsu = false;
  }
  const [tile] = p.hand.splice(idx, 1);
  if (declareRiichi && p.riichi) tile.riichi = true; // sideways in the river
  p.drawn = null; p.drawnRinshan = false;
  p.noDiscard = [];
  p.discards.push(tile);
  sortHand(p);
  // `final` marks the discard made after the very last draw of the wall:
  // a ron on it is 河底撈魚 (houtei)
  g.lastDiscard = { tile, fromSeat: seat, final: g.wall.length === 0, riichiDeclare: !!declareRiichi && p.riichi };
  // build call window
  const candidates = {};
  for (let i = 0; i < room.numPlayers; i++) {
    if (i === seat) continue;
    const q = g.players[i];
    const opts = [];
    const furiten = q.tempFuriten || q.riichiFuriten || q.discards.some(d => d.t === tile.t);
    // Offer ron only when the hand actually wins: winning shape AND at
    // least one yaku. Use the exact same evaluation as doRon so the ron
    // button never appears for a yaku-less hand and a real ron never fails.
    if (!furiten && evaluateHand(room, i, tile.t, false)) opts.push('ron');
    if (!q.riichi) {
      const same = q.hand.filter(t => t.t === tile.t).length;
      // kan needs a wall tile for the dora indicator and the replacement
      // draw; with an empty wall it must not be offered (PHASE 2 fix)
      if (same >= 3 && g.wall.length > 0) opts.push('kan');
      if (same >= 2) opts.push('pon');
      if (i === nextSeat(room, seat) && room.numPlayers === 4) {
        if (chiOptions(q, tile.t).length) opts.push('chi');
      }
    }
    if (opts.length) candidates[i] = opts;
  }
  // Abortive-draw conditions checked after this discard (ron has priority).
  let abortive = null;
  if (!g.anyCall && room.numPlayers === 4
      && g.players.every(q => q.discards.length === 1)
      && g.players.every(q => q.discards[0].t === g.players[0].discards[0].t)
      && g.players[0].discards[0].t >= 27 && g.players[0].discards[0].t <= 30) abortive = '四風連打';
  if (room.numPlayers === 4 && g.players.every(q => q.riichi)) abortive = '四家立直';
  if (g.kanCountTotal >= 4 && g.players.filter(q => q.kanCount > 0).length >= 2) abortive = '四槓散了';
  if (Object.keys(candidates).length === 0) {
    revealKanDora(room);
    if (abortive) { abortiveDraw(room, abortive); return { ok: true }; }
    advanceTurn(room);
  } else {
    g.pending = { tile, fromSeat: seat, candidates, responses: {}, abortive };
    armPendingTimer(room);
    // CPU seats and away humans decide immediately
    for (const s of Object.keys(candidates)) {
      const si = Number(s);
      if (seatAuto(room, si)) g.pending.responses[si] = cpuCallDecision(room, si, candidates[s], tile);
    }
    maybeResolvePending(room);
  }
  return { ok: true };
}
function isTenpaiAfterDiscard(p) {
  for (let i = 0; i < p.hand.length; i++) {
    const removed = p.hand.splice(i, 1)[0];
    const tp = isTenpai(p);
    p.hand.splice(i, 0, removed);
    if (tp) return true;
  }
  return false;
}
function chiOptions(p, tileType) {
  const opts = [];
  if (!isSuit(tileType)) return opts;
  const r = rankOf(tileType), s = suitOf(tileType);
  const have = t => p.hand.some(x => x.t === t);
  const patterns = [[-2, -1], [-1, 1], [1, 2]];
  for (const [a, b] of patterns) {
    const ra = r + a, rb = r + b;
    if (ra < 1 || ra > 9 || rb < 1 || rb > 9) continue;
    const ta = s * 9 + (ra - 1), tb = s * 9 + (rb - 1);
    if (have(ta) && have(tb)) opts.push([ta, tb]);
  }
  return opts;
}

function maybeResolvePending(room) {
  const g = room.game;
  const pend = g.pending;
  if (!pend) return;
  const candSeats = Object.keys(pend.candidates).map(Number);
  // away humans get the CPU decision, so they never hold the window
  for (const s of candSeats) {
    if (!(s in pend.responses) && seatAuto(room, s)) {
      pend.responses[s] = cpuCallDecision(room, s, pend.candidates[s], pend.tile);
    }
  }
  // wait until every present human candidate has responded
  for (const s of candSeats) {
    if (!g.players[s].isCPU && !(s in pend.responses)) return;
  }
  // Passing a ron makes furiten: 同巡 (until own draw), or permanent
  // after riichi.
  for (const s of candSeats) {
    if (pend.candidates[s].includes('ron') && pend.responses[s] !== 'ron') {
      const q = g.players[s];
      if (q.riichi) q.riichiFuriten = true; else q.tempFuriten = true;
    }
  }
  const ronSeats = candSeats.filter(s => pend.responses[s] === 'ron')
    .sort((a, b) => ((a - pend.fromSeat + room.numPlayers) % room.numPlayers)
      - ((b - pend.fromSeat + room.numPlayers) % room.numPlayers));
  if (pend.kind === 'chankan') {
    g.pending = null;
    if (ronSeats.length) { doRon(room, ronSeats, pend.tile, pend.fromSeat, { chankan: true }); return; }
    completeKan(room, pend.fromSeat, pend.kanKind, pend.kanTileType);
    return;
  }
  if (ronSeats.length >= 3) { g.pending = null; abortiveDraw(room, '三家和'); return; }
  if (ronSeats.length) { g.pending = null; doRon(room, ronSeats, pend.tile, pend.fromSeat); return; }
  revealKanDora(room);
  if (pend.abortive) { g.pending = null; abortiveDraw(room, pend.abortive); return; }
  // pon / kan next
  for (let k = 1; k < room.numPlayers; k++) {
    const s = (pend.fromSeat + k) % room.numPlayers;
    const resp = pend.responses[s];
    if (resp === 'pon' || resp === 'kan') {
      g.pending = null;
      doCall(room, s, resp, pend);
      return;
    }
  }
  // chi (only next seat can)
  const ns = nextSeat(room, pend.fromSeat);
  if (pend.responses[ns] === 'chi') { g.pending = null; doCall(room, ns, 'chi', pend); return; }
  // everyone passed
  g.pending = null;
  // ippatsu expires after one full round; simplify: clear discarder-side flags on advance
  advanceTurn(room);
}

function removeFromDiscards(g, pend) {
  const from = g.players[pend.fromSeat];
  const idx = from.discards.findIndex(t => t.id === pend.tile.id);
  if (idx !== -1) from.discards.splice(idx, 1);
}
function doCall(room, seat, kind, pend) {
  const g = room.game;
  const p = g.players[seat];
  // safety net: a kan with an empty wall cannot take a dora indicator or a
  // replacement tile — treat it as a pass (never offered in the first place)
  if (kind === 'kan' && g.wall.length === 0) { g.pending = null; advanceTurn(room); return; }
  g.anyCall = true; // any call breaks double-riichi eligibility for everyone
  clearIppatsu(room); // 鳴きで一発消し
  g.players[pend.fromSeat].calledAway = true;
  removeFromDiscards(g, pend);
  if (kind === 'pon') {
    const taken = [];
    for (let i = 0; i < 2; i++) { const idx = p.hand.findIndex(t => t.t === pend.tile.t); taken.push(p.hand.splice(idx, 1)[0]); }
    p.melds.push({ type: 'pon', tiles: [...taken, pend.tile], open: true, from: pend.fromSeat });
    { const m = g.seats ? g.seats[seat] : null; if (m && m.accountId) bumpMission(m.accountId, 'call'); }
  } else if (kind === 'kan') {
    const taken = [];
    for (let i = 0; i < 3; i++) { const idx = p.hand.findIndex(t => t.t === pend.tile.t); taken.push(p.hand.splice(idx, 1)[0]); }
    p.melds.push({ type: 'kan', tiles: [...taken, pend.tile], open: true, from: pend.fromSeat });
    { const m = g.seats ? g.seats[seat] : null; if (m && m.accountId) bumpMission(m.accountId, 'call'); }
    p.kanCount++; g.kanCountTotal++;
    g.pendingKanDora++; // 大明槓のドラは打牌後にめくる
  } else if (kind === 'chi') {
    const opts = chiOptions(p, pend.tile.t);
    const use = opts[Math.min(pend.pattern || 0, opts.length - 1)] || opts[0];
    const taken = use.map(tt => { const idx = p.hand.findIndex(t => t.t === tt); return p.hand.splice(idx, 1)[0]; });
    p.melds.push({ type: 'chi', tiles: [...taken, pend.tile].sort((a, b) => a.t - b.t), open: true, from: pend.fromSeat });
    { const m = g.seats ? g.seats[seat] : null; if (m && m.accountId) bumpMission(m.accountId, 'call'); }
  }
  // 喰い替え禁止: the called tile type, and for chi also the suji tile
  p.noDiscard = [pend.tile.t];
  if (kind === 'chi') {
    const used = p.melds[p.melds.length - 1].tiles.map(x => x.t).sort((a, b) => a - b);
    if (used[0] === pend.tile.t && rankOf(pend.tile.t) <= 6) p.noDiscard.push(pend.tile.t + 3);
    if (used[2] === pend.tile.t && rankOf(pend.tile.t) >= 4) p.noDiscard.push(pend.tile.t - 3);
  }
  // 包: feeding the third dragon / fourth wind meld
  const dragonMelds = p.melds.filter(m => m.type !== 'chi' && m.tiles[0].t >= 31).length;
  const windMelds = p.melds.filter(m => m.type !== 'chi' && m.tiles[0].t >= 27 && m.tiles[0].t <= 30).length;
  if ((dragonMelds === 3 && pend.tile.t >= 31) || (windMelds === 4 && pend.tile.t >= 27 && pend.tile.t <= 30)) {
    p.paoFrom = pend.fromSeat;
  }
  sortHand(p);
  g.log.push(`${p.name} が ${kind === 'pon' ? 'ポン' : kind === 'kan' ? 'カン' : 'チー'}`);
  g.current = seat;
  if (kind === 'kan') {
    if (!drawForCurrent(room, false, true)) return;
  }
  armTurnTimer(room);
  runCPULoop(room);
}

function waitsOfHand(p, handTiles, meldCount) {
  const c = countsOf(handTiles);
  const waits = [];
  for (let t = 0; t < 34; t++) {
    if (c[t] >= 4) continue;
    c[t]++;
    if (isWinningCounts(c, meldCount)) waits.push(t);
    c[t]--;
  }
  return waits;
}
function kanOptions(room, seat) {
  const g = room.game;
  const p = g.players[seat];
  const opts = [];
  if (g.wall.length === 0) return opts;
  const c = countsOf(p.hand);
  for (let t = 0; t < 34; t++) {
    if (c[t] !== 4) continue;
    if (p.riichi) {
      // リーチ後の暗槓は待ちが変わらない場合のみ
      const before = waitsOfHand(p, p.hand.filter(x => !p.drawn || x.id !== p.drawn.id), p.melds.length);
      const afterHand = p.hand.filter(x => x.t !== t);
      const after = waitsOfHand(p, afterHand, p.melds.length + 1);
      if (before.join(',') !== after.join(',')) continue;
    }
    opts.push({ kind: 'ankan', t });
  }
  if (!p.riichi) {
    for (const m of p.melds) {
      if (m.type === 'pon' && c[m.tiles[0].t] >= 1) opts.push({ kind: 'kakan', t: m.tiles[0].t });
    }
  }
  return opts;
}
function declareKan(room, seat, kind, tileType) {
  const g = room.game;
  const p = g.players[seat];
  const valid = kanOptions(room, seat).some(o => o.kind === kind && o.t === tileType);
  if (!valid) return { error: 'カンできません' };
  // 槍槓 window: kakan can be robbed by anyone; ankan only by kokushi.
  const candidates = {};
  for (let i = 0; i < room.numPlayers; i++) {
    if (i === seat) continue;
    const q = g.players[i];
    if (q.tempFuriten || q.riichiFuriten || q.discards.some(d => d.t === tileType)) continue;
    const ev = evaluateHand(room, i, tileType, false, { chankan: true });
    if (!ev) continue;
    if (kind === 'ankan' && !ev.hanList.some(h => h.name === '国士無双')) continue;
    candidates[i] = ['ron'];
  }
  if (!Object.keys(candidates).length) {
    completeKan(room, seat, kind, tileType);
    return { ok: true };
  }
  g.pending = { kind: 'chankan', tile: { id: -1, t: tileType, red: false }, fromSeat: seat,
    candidates, responses: {}, kanKind: kind, kanTileType: tileType };
  armPendingTimer(room);
  for (const s of Object.keys(candidates)) {
    const si = Number(s);
    if (seatAuto(room, si)) g.pending.responses[si] = 'ron';
  }
  maybeResolvePending(room);
  return { ok: true };
}
function completeKan(room, seat, kind, tileType) {
  const g = room.game;
  const p = g.players[seat];
  clearIppatsu(room);
  g.anyCall = true;
  if (kind === 'ankan') {
    const taken = [];
    for (let i = 0; i < 4; i++) { const idx = p.hand.findIndex(x => x.t === tileType); taken.push(p.hand.splice(idx, 1)[0]); }
    p.melds.push({ type: 'kan', tiles: taken, open: false, from: seat });
    g.doraIndicators.push(g.deadWall.pop());
    g.uraIndicators.push(g.deadWall.pop());
  } else {
    const meld = p.melds.find(m => m.type === 'pon' && m.tiles[0].t === tileType);
    const idx = p.hand.findIndex(x => x.t === tileType);
    meld.tiles.push(p.hand.splice(idx, 1)[0]);
    meld.type = 'kan';
    g.pendingKanDora++; // 加槓のドラは打牌後にめくる
  }
  p.kanCount++; g.kanCountTotal++;
  sortHand(p);
  g.log.push(`${p.name} がカン`);
  g.current = seat;
  if (!drawForCurrent(room, false, true)) return;
  armTurnTimer(room);
  runCPULoop(room);
}
function canNuki(room, seat) {
  const g = room.game;
  if (room.numPlayers !== 3 || g.wall.length === 0) return false;
  return g.players[seat].hand.some(x => x.t === 30);
}
function doNuki(room, seat) {
  const g = room.game;
  const p = g.players[seat];
  if (!canNuki(room, seat)) return { error: '北抜きできません' };
  const idx = p.hand.findIndex(x => x.t === 30);
  p.hand.splice(idx, 1);
  p.nuki = (p.nuki || 0) + 1;
  clearIppatsu(room);
  g.anyCall = true; // 一発・人和・地和を消す
  g.log.push(`${p.name} が北抜き（${p.nuki}枚目）`);
  g.current = seat;
  if (!drawForCurrent(room, false, true)) return { ok: true };
  armTurnTimer(room);
  runCPULoop(room);
  return { ok: true };
}
function canKyushu(room, seat) {
  const g = room.game;
  const p = g.players[seat];
  if (g.anyCall || p.discards.length > 0 || p.melds.length > 0) return false;
  const kinds = new Set(p.hand.filter(x => isTerminalOrHonor(x.t)).map(x => x.t));
  return kinds.size >= 9;
}
function advanceTurn(room) {
  const g = room.game;
  g.current = nextSeat(room, g.current);
  if (!drawForCurrent(room, false)) return;
  armTurnTimer(room);
  runCPULoop(room);
}

function yakumanLabel(y) {
  if (!y) return null;
  return y === 1 ? '役満' : y === 2 ? 'ダブル役満' : `役満×${y}`;
}
function isPaoYakuman(ev) {
  return ev && ev.yakuman > 0 && ev.hanList.some(h => h.name === '大三元' || h.name === '大四喜');
}
function doRon(room, seats, tile, fromSeat, opts) {
  const g = room.game;
  if (!Array.isArray(seats)) seats = [seats];
  // リーチ宣言牌へのロンはリーチ不成立: the stick comes back.
  if (g.lastDiscard && g.lastDiscard.riichiDeclare && g.lastDiscard.fromSeat === fromSeat && !(opts && opts.chankan)) {
    g.scores[fromSeat] += 1000;
    g.riichiSticks = Math.max(0, g.riichiSticks - 1);
    g.players[fromSeat].riichi = false;
    g.lastDiscard.riichiDeclare = false;
  }
  const winners = [];
  seats.forEach((seat, wi) => {
    const ev = evaluateHand(room, seat, tile.t, false, opts);
    const p = g.players[seat];
    if (!ev) return;
    p.hand.push(tile); sortHand(p);
    const pts = scorePoints(ev.han, ev.fu, ev.isDealer, false, ev.yakuman || 0);
    let total = pts.total + g.honba * 300;
    const pao = isPaoYakuman(ev) && p.paoFrom != null && p.paoFrom !== seat ? p.paoFrom : null;
    if (pao != null && pao !== fromSeat) {
      const half = ceil100(total / 2);
      g.scores[pao] -= half;
      g.scores[fromSeat] -= (total - half);
    } else {
      g.scores[fromSeat] -= total;
    }
    g.scores[seat] += total;
    if (wi === 0) { // 本場・供託は上家取り
      g.scores[seat] += g.riichiSticks * 1000;
    }
    winners.push({ seat, name: p.name, han: ev.hanList, hanTotal: ev.han, fu: ev.fu,
      yakuman: ev.yakuman || 0, points: pts.label, total, hand: p.hand.slice() });
  });
  g.riichiSticks = 0;
  if (!winners.length) { advanceTurn(room); return; }
  const w0 = winners[0];
  endHand(room, {
    type: 'ron', winner: w0.seat, winners, loser: fromSeat, winTile: tile,
    han: w0.han, hanTotal: w0.hanTotal, fu: w0.fu, yakuman: w0.yakuman,
    points: w0.points, total: w0.total, hand: w0.hand,
    message: winners.map(w => `${w.name} のロン ${yakumanLabel(w.yakuman) || `${w.hanTotal}翻${w.fu}符`} ${w.total}点`).join(' / '),
  });
}
function doTsumo(room, seat) {
  const g = room.game;
  const p = g.players[seat];
  const ev = evaluateHand(room, seat, null, true);
  if (!ev) return { error: 'アガリ形ではありません' };
  const pts = scorePoints(ev.han, ev.fu, ev.isDealer, true, ev.yakuman || 0);
  let total = pts.total + g.honba * 100 * room.numPlayers;
  const pao = isPaoYakuman(ev) && p.paoFrom != null && p.paoFrom !== seat ? p.paoFrom : null;
  if (pao != null) {
    const payAll = pts.total + g.honba * 300;
    g.scores[pao] -= payAll;
    g.scores[seat] += payAll;
    total = payAll;
  } else {
    // 4-player payment shares; in 3-player the missing north share is
    // split between the two payers (ツモ損なし).
    const shares = [];
    for (let i = 0; i < room.numPlayers; i++) {
      if (i === seat) continue;
      shares.push({ i, pay: (ev.isDealer ? pts.all : (i === g.dealer ? pts.oya : pts.ko)) + g.honba * 100 });
    }
    if (room.numPlayers === 3) {
      const missing = (ev.isDealer ? pts.all : pts.ko) + g.honba * 100;
      shares.forEach(s => { s.pay += Math.ceil(missing / 2 / 100) * 100; });
      total = shares.reduce((a, s) => a + s.pay, 0);
    }
    for (const s of shares) { g.scores[s.i] -= s.pay; g.scores[seat] += s.pay; }
  }
  g.scores[seat] += g.riichiSticks * 1000;
  g.riichiSticks = 0;
  endHand(room, {
    type: 'tsumo', winner: seat, winTile: p.drawn || null, han: ev.hanList, hanTotal: ev.han, fu: ev.fu, yakuman: ev.yakuman || 0,
    points: pts.label, total, hand: p.hand, message: `${p.name} のツモ ${yakumanLabel(ev.yakuman) || `${ev.han}翻${ev.fu}符`} ${pts.label}`,
  });
  return { ok: true };
}
function abortiveDraw(room, name) {
  const g = room.game;
  endHand(room, {
    type: 'abortive', winner: null, abortive: name,
    message: `途中流局（${name}）`,
  }, true);
}
function exhaustHand(room) {
  const g = room.game;
  // 流し満貫: every discard is terminal/honor and none was called away.
  const nagashi = g.players.map((p, i) =>
    (p.discards.length > 0 && !p.calledAway && p.discards.every(d => isTerminalOrHonor(d.t))) ? i : -1
  ).filter(i => i >= 0);
  if (nagashi.length) {
    for (const seat of nagashi) {
      const isDealer = seat === g.dealer;
      const pts = scorePoints(5, 30, isDealer, true, 0);
      const shares = [];
      for (let i = 0; i < room.numPlayers; i++) {
        if (i === seat) continue;
        shares.push({ i, pay: isDealer ? pts.all : (i === g.dealer ? pts.oya : pts.ko) });
      }
      if (room.numPlayers === 3) {
        const missing = isDealer ? pts.all : pts.ko;
        shares.forEach(s => { s.pay += Math.ceil(missing / 2 / 100) * 100; });
      }
      for (const s of shares) { g.scores[s.i] -= s.pay; g.scores[seat] += s.pay; }
    }
    endHand(room, {
      type: 'nagashi', winner: nagashi[0], winners: nagashi.map(seat => ({ seat, name: g.players[seat].name })),
      message: `流し満貫（${nagashi.map(i => g.players[i].name).join('、')}）`,
    }, nagashi.includes(g.dealer));
    return;
  }
  const tenpaiSeats = g.players.map((p, i) => isTenpai(p) ? i : -1).filter(i => i >= 0);
  // 3000 points split (simplified, also used for 3 players)
  if (tenpaiSeats.length > 0 && tenpaiSeats.length < room.numPlayers) {
    const gain = Math.floor(3000 / tenpaiSeats.length);
    const loss = Math.floor(3000 / (room.numPlayers - tenpaiSeats.length));
    for (let i = 0; i < room.numPlayers; i++) g.scores[i] += tenpaiSeats.includes(i) ? gain : -loss;
  }
  const dealerTenpai = tenpaiSeats.includes(g.dealer);
  endHand(room, {
    type: 'ryuukyoku', winner: null, tenpaiSeats,
    message: `流局（テンパイ：${tenpaiSeats.map(i => g.players[i].name).join('、') || 'なし'}）`,
  }, dealerTenpai);
}
const PERKS_BY_ID = new Map((accountDb.PERK_CATALOG || []).map(p => [p.id, p]));
const TITLES_BY_ID = new Map((accountDb.TITLE_CATALOG || []).map(t => [t.id, t]));
function titleNameOf(id) { const t = typeof id === 'string' ? TITLES_BY_ID.get(id) : null; return t ? t.name : null; }
const accountLastSeen = new Map(); // accountId -> ts (memory only, for friend presence)
const lastSeenPersisted = new Map(); // accountId -> ts of the last DB stamp
function touchAccountSeen(accountId) {
  if (!accountId) return;
  const now = Date.now();
  accountLastSeen.set(accountId, now);
  // Persist at most once a minute per account, so the admin tool's
  // recently-online list survives restarts without a DB write per poll.
  if (now - (lastSeenPersisted.get(accountId) || 0) >= 60000) {
    lastSeenPersisted.set(accountId, now);
    if (accountDb.touchLastSeen) { try { accountDb.touchLastSeen(accountId, now).catch(() => {}); } catch (e) {} }
  }
}
const PRESENCE_FRESH_MS = 60000;
function friendPresence(friendAccountId) {
  // Only rooms the friend is actively polling count: abandoned lobby
  // rooms (app closed without leaving) must not show as ロビーで待機中,
  // and when several rooms match, the freshest one wins.
  let best = null;
  for (const room of rooms.values()) {
    const m = room.members.find(x => x.accountId === friendAccountId);
    if (!m) continue;
    const age = Date.now() - (m.lastSeen || 0);
    if (age > PRESENCE_FRESH_MS) continue;
    if (!best || age < best.age) best = { room, age };
  }
  if (best) {
    if (best.room.phase === 'lobby') return { status: 'lobby', roomCode: best.room.code };
    return { status: 'playing', roomCode: best.room.code };
  }
  const seen = accountLastSeen.get(friendAccountId) || 0;
  return { status: Date.now() - seen < 120000 ? 'online' : 'offline', roomCode: null };
}

// Decide the winning effect for a hand (A5, method B). Reads ONLY
// server memory: the seat's member record carries the equipment that
// was loaded from the DB when the member attached (and kept in sync
// by the equip endpoint). No DB access here or in state polling.
// Anything missing or invalid resolves to null = the default effect.
function resolveWinFx(room, seat, type) {
  const g = room.game;
  const m = g && g.seats ? g.seats[seat] : null;
  const v = m && m.fx ? m.fx[type] : null;
  if (typeof v !== 'string') return null;
  const p = PERKS_BY_ID.get(v);
  return p && p.type === type ? v : null;
}

function bumpMission(accountId, kind) {
  if (accountId && accountDb.bumpDailyMission) accountDb.bumpDailyMission(accountId, kind).catch(() => {});
}
function endHand(room, result, dealerTenpai) {
  const g = room.game;
  // Stamp the winner's equipped effect id onto the result so every
  // participant's client plays the same effect. Only the perk id is
  // added — never an account id or any other account information.
  result.fx = null;
  const winnerSeats = result.winners && result.winners.length
    ? result.winners.map(w => w.seat)
    : (result.winner != null ? [result.winner] : []);
  for (const ws of winnerSeats) {
    if (result.type !== 'ron' && result.type !== 'tsumo' && result.type !== 'nagashi') break;
    const mm = g.seats ? g.seats[ws] : null;
    if (mm && mm.accountId && accountDb.grantGachaTicket && ws !== result.winner) {
      accountDb.grantGachaTicket(mm.accountId).then(r => { if (r && r.ok) mm.ticketPlus = true; }).catch(() => {});
    }
    if (g.matchStats && g.matchStats[ws] && ws !== result.winner) {
      g.matchStats[ws].agari++;
      if (result.type === 'ron') g.matchStats[ws].ron++;
    }
  }
  if (result.winner != null && (result.type === 'ron' || result.type === 'tsumo')) {
    result.fx = resolveWinFx(room, result.winner, result.type);
    // Lifetime win counters for locker achievement titles. Fire and
    // forget: counting must never delay or break the game.
    const m = g.seats ? g.seats[result.winner] : null;
    const wp = g.players ? g.players[result.winner] : null;
    if (m && m.accountId && accountDb.recordWinStats) {
      accountDb.recordWinStats(m.accountId, {
        ron: result.type === 'ron',
        tsumo: result.type === 'tsumo',
        yakuman: (result.yakuman || 0) > 0,
        riichi: !!(wp && wp.riichi),
        ippatsu: !!(wp && wp.riichi && wp.ippatsu),
      }).catch(() => {});
    }
    // Gacha: every win grants one gacha ticket. The winner's client
    // is told once, on its next poll, so it can show a small notice.
    if (m && m.accountId && accountDb.grantGachaTicket) {
      accountDb.grantGachaTicket(m.accountId).then(r => {
        if (r && r.ok) m.ticketPlus = true;
      }).catch(() => {});
    }
  }
  // PHASE 3-1: per-match accumulation (completed hands and win counts)
  g.handsCompleted = (g.handsCompleted || 0) + 1;
  if (result.winner != null && g.matchStats && g.matchStats[result.winner]) {
    const ms = g.matchStats[result.winner];
    ms.agari++;
    if (result.type === 'ron') ms.ron++;
    if (result.type === 'tsumo') ms.tsumo++;
  }
  // Daily missions: everyone who played the hand, plus winners.
  if (g.seats) {
    for (const m of g.seats) if (m && m.accountId) bumpMission(m.accountId, 'hand');
    for (const ws of winnerSeats) {
      const m = g.seats[ws];
      if (!m || !m.accountId) continue;
      if (result.type === 'ron' || result.type === 'tsumo' || result.type === 'nagashi') {
        bumpMission(m.accountId, 'win');
        if (result.type === 'ron') bumpMission(m.accountId, 'ronWin');
        if (result.type === 'tsumo') bumpMission(m.accountId, 'tsumoWin');
        const w = (result.winners || []).find(x => x.seat === ws);
        const total = w ? w.total : result.total;
        const hanTotal = w ? w.hanTotal : result.hanTotal;
        if ((total || 0) >= 8000 || (hanTotal || 0) >= 5) bumpMission(m.accountId, 'mangan');
      }
    }
  }
  g.result = result;
  g.phase = 'handEnd';
  g.turnStartedAt = null; g.turnDeadline = null;
  g.log.push(result.message);
  const dealerWon = winnerSeats.includes(g.dealer);
  result.dealerRepeat = dealerWon || dealerTenpai === true;
}
function finishGame(room) {
  const g = room.game;
  if (g.riichiSticks > 0) {
    let top = 0;
    for (let i = 1; i < room.numPlayers; i++) if (g.scores[i] > g.scores[top]) top = i;
    g.scores[top] += g.riichiSticks * 1000;
    g.riichiSticks = 0;
  }
  room.phase = 'finished'; g.phase = 'finished';
  g.log.push('対局終了');
  if (g.seats) {
    let topSeat = 0;
    for (let i = 1; i < room.numPlayers; i++) if (g.scores[i] > g.scores[topSeat]) topSeat = i;
    g.seats.forEach((m, i) => {
      if (!m || !m.accountId) return;
      bumpMission(m.accountId, 'match');
      if (i === topSeat) bumpMission(m.accountId, 'first');
    });
  }
  recordMatchResult(room);
}
function nextHand(room) {
  const g = room.game;
  if (!g.result) return;
  const isDraw = g.result.type === 'ryuukyoku' || g.result.type === 'abortive';
  const wasAllLast = g.handNumber >= totalHands(room) + (g.extensionHands || 0);
  if (!g.result.dealerRepeat) {
    g.dealer = nextSeat(room, g.dealer);
    g.handNumber++;
    g.honba = isDraw ? g.honba + 1 : 0;
  } else {
    g.honba++;
  }
  // 飛び終了
  if (g.scores.some(s => s < 0)) { finishGame(room); return; }
  const returnScore = room.numPlayers === 3 ? 40000 : 30000;
  const topScore = Math.max(...g.scores);
  if (wasAllLast) {
    // あがり止め・テンパイ止め: dealer repeats as top with return score
    const dealerSeatBefore = g.result.dealerRepeat ? g.dealer : (g.dealer - 1 + room.numPlayers) % room.numPlayers;
    if (g.result.dealerRepeat && g.scores[dealerSeatBefore] === topScore && topScore >= returnScore) {
      finishGame(room);
      return;
    }
    if (!g.result.dealerRepeat) {
      if (topScore >= returnScore) { finishGame(room); return; }
      if ((g.extensionHands || 0) < room.numPlayers * 2) {
        g.extensionHands = (g.extensionHands || 0) + room.numPlayers; // 西入
        g.log.push('延長戦に入ります');
      } else { finishGame(room); return; }
    }
  }
  g.result = null;
  g.phase = 'playing';
  startHand(room);
}

// ---------------------------------------------------------------- CPU
function cpuCallDecision(room, seat, opts, tile) {
  const p = room.game.players[seat];
  if (opts.includes('ron')) return 'ron';
  if (opts.includes('kan')) return 'kan';
  if (opts.includes('pon')) {
    // pon value tiles / pairs that look useful, about half the time
    if (tile.t >= 27 || crypto.randomInt(2) === 0) return 'pon';
  }
  if (opts.includes('chi') && crypto.randomInt(3) === 0) return 'chi';
  return 'pass';
}
function tileUsefulness(p, tile) {
  const c = countsOf(p.hand);
  let score = 0;
  if (c[tile.t] >= 2) score += 6 * c[tile.t];
  if (isSuit(tile.t)) {
    const r = rankOf(tile.t);
    for (const d of [-2, -1, 1, 2]) {
      const rr = r + d;
      if (rr >= 1 && rr <= 9 && c[suitOf(tile.t) * 9 + (rr - 1)] > 0) score += (Math.abs(d) === 1 ? 4 : 2);
    }
    if (r === 1 || r === 9) score -= 1;
  } else {
    if (tile.t >= 31) score += 2; // dragons are yakuhai candidates
  }
  if (tile.red) score += 3;
  return score;
}
function cpuTakeTurn(room) {
  const g = room.game;
  const seat = g.current;
  const p = g.players[seat];
  // tsumo?
  if (isWinningCounts(countsOf(p.hand), p.melds.length)) {
    const ev = evaluateHand(room, seat, null, true);
    if (ev) { doTsumo(room, seat); return; }
  }
  if (canNuki(room, seat)) { doNuki(room, seat); return; }
  // kan (ankan/kakan) when available; declareKan handles the chankan
  // window and the replacement draw, then re-enters the CPU loop.
  const kOpts = kanOptions(room, seat);
  if (kOpts.length && !p.riichi) {
    // completeKan re-enters runCPULoop, which takes the discard; the
    // chankan window resolves through pending. Either way we are done.
    declareKan(room, seat, kOpts[0].kind, kOpts[0].t);
    return;
  }
  // choose discard: if riichi, tsumogiri
  let discardTile;
  let declareRiichi = false;
  if (p.riichi) {
    discardTile = p.drawn || p.hand[p.hand.length - 1];
  } else {
    let best = null;
    for (const tile of p.hand) {
      if (p.noDiscard && p.noDiscard.includes(tile.t)) continue; // 喰い替え禁止
      // try this discard: does it make tenpai with riichi possible?
      const idx = p.hand.findIndex(x => x.id === tile.id);
      const removed = p.hand.splice(idx, 1)[0];
      const tp = isTenpai(p);
      p.hand.splice(idx, 0, removed);
      const use = tileUsefulness(p, tile);
      const score = (tp ? -100 : 0) + use;
      if (!best || score < best.score) best = { tile, score, tenpaiAfter: tp };
    }
    discardTile = best.tile;
    if (best.tenpaiAfter && !p.melds.some(m => m.open) && g.scores[seat] >= 1000 && g.wall.length > 4) declareRiichi = true;
  }
  doDiscard(room, seat, discardTile.id, declareRiichi);
}
function runCPULoop(room) {
  const g = room.game;
  if (!g) return;
  let guard = 0;
  while (room.phase === 'playing' && g.phase === 'playing' && !g.pending && g.players[g.current] && (g.players[g.current].isCPU || seatAway(room, g.current)) && guard++ < 500) {
    cpuTakeTurn(room);
  }
}

// Session epoch: create/join issue epoch 1; /api/resume bumps it.
// Requests carrying a mismatched epoch are rejected as stale, so an
// old tab can neither read nor act after the seat was resumed elsewhere.
// Requests without an epoch (older clients) are accepted as before.
function epochStale(member, epoch) {
  return !!member && epoch !== undefined && epoch !== null && epoch !== '' && Number(epoch) !== member.epoch;
}
function touchMember(member) { if (member) member.lastSeen = Date.now(); }

// ---------------------------------------------------------------- API
function pruneSpectators(room) {
  if (!room.spectators) room.spectators = new Map();
  const cutoff = Date.now() - 30000;
  for (const [id, sp] of room.spectators) if ((sp.lastSeen || 0) < cutoff) room.spectators.delete(id);
}
function publicState(room, playerId, spectator) {
  const g = room.game;
  pruneSpectators(room);
  // Spectators watch from seat 0's side of the table with every hand
  // face-up; in the lobby they hold no seat at all.
  const mySeat = spectator ? (g ? 0 : -1) : (g ? g.seats.findIndex(s => s.id === playerId) : room.members.findIndex(m => m.id === playerId));
  const base = {
    code: room.code, phase: room.phase, numPlayers: room.numPlayers, length: room.length,
    members: room.members.map(m => ({ name: m.name, title: m.title || null, isHost: m === room.members[0], away: memberAway(m), playerCode: m.playerCode || null, isMe: m.id === playerId })),
    isHost: !spectator && room.members.length > 0 && room.members[0].id === playerId,
    mySeat,
    spectator: !!spectator,
    spectators: [...room.spectators.values()].map(sp => sp.name),
  };
  // One-shot notice that the winning member earned a gacha ticket.
  const meMember = room.members.find(m => m.id === playerId);
  if (meMember && meMember.ticketPlus) { base.ticketPlus = true; meMember.ticketPlus = false; }
  if (!g) return base;
  const winds = ['東', '南', '西', '北'];
  base.game = {
    phase: g.phase, handNumber: g.handNumber, totalHands: totalHands(room),
    roundWind: '東南西北'[Math.min(3, Math.floor((g.handNumber - 1) / room.numPlayers))],
    dealer: g.dealer, honba: g.honba, riichiSticks: g.riichiSticks,
    wallCount: g.wall.length, scores: g.scores,
    doraIndicators: g.doraIndicators,
    current: g.current, result: g.result, log: g.log.slice(-8),
    turnDeadline: g.turnDeadline || null,
    turnSecondsRemaining: g.turnDeadline ? Math.max(0, Math.ceil((g.turnDeadline - Date.now()) / 1000)) : null,
    pendingDeadline: g.pending && g.pending.deadline ? g.pending.deadline : null,
    pendingSecondsRemaining: g.pending && g.pending.deadline ? Math.max(0, Math.ceil((g.pending.deadline - Date.now()) / 1000)) : null,
    players: g.players.map((p, i) => ({
      seat: i, name: p.name, title: p.title || null, isCPU: p.isCPU, away: !p.isCPU && seatAway(room, i),
      wind: winds[(i - g.dealer + room.numPlayers) % room.numPlayers],
      handCount: p.hand.length,
      hand: (spectator || i === mySeat) ? p.hand : null, // own hand; spectators see all
      drawnId: (spectator || i === mySeat) && p.drawn ? p.drawn.id : null,
      melds: p.melds, discards: p.discards, riichi: p.riichi, nuki: p.nuki || 0,
      isDealer: i === g.dealer, isCurrent: i === g.current,
    })),
    pendingForMe: null, myTurn: false, canTsumo: false, canRiichi: false, canKan: false,
    endVotes: {
      count: room.endVotes.size,
      needed: endVotesNeeded(room),
      mine: room.endVotes.has(playerId),
      voters: [...room.endVotes].map(id => { const m = room.members.find(m => m.id === id); return m ? m.name : ''; }).filter(Boolean),
    },
  };
  const me = g.players[mySeat];
  if (!spectator && me && g.phase === 'playing') {
    base.game.myTurn = !g.pending && g.current === mySeat;
    if (base.game.myTurn) {
      base.game.canTsumo = isWinningCounts(countsOf(me.hand), me.melds.length) && !!evaluateHand(room, mySeat, null, true);
      base.game.canRiichi = !me.riichi && !me.melds.some(m => m.open) && g.scores[mySeat] >= 1000 && isTenpaiAfterDiscard(me);
      base.game.kanOptions = kanOptions(room, mySeat);
      base.game.canKan = base.game.kanOptions.length > 0;
      base.game.canKyushu = canKyushu(room, mySeat);
      base.game.canNuki = canNuki(room, mySeat);
      base.game.noDiscard = me.noDiscard || [];
    }
    if (g.pending && g.pending.candidates[mySeat] && !(mySeat in g.pending.responses)) {
      base.game.pendingForMe = { tile: g.pending.tile, fromSeat: g.pending.fromSeat, options: g.pending.candidates[mySeat],
        chiOptions: g.pending.candidates[mySeat].includes('chi') ? chiOptions(me, g.pending.tile.t) : [] };
    }
  }
  return base;
}

function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', ch => { data += ch; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}
function sendJSON(res, status, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(body);
}
function findRoom(reqBody) { return rooms.get((reqBody.code || '').toUpperCase()); }

// --- Account integration (PHASE 2.4-A2) -----------------------------------
// Identifiers: playerId is per-room and memory-only (issued at create /
// join, gone on reload). accountId is the persistent account id in the
// DB. They are NEVER the same value and are not interchangeable; a room
// member may carry an accountId alongside its playerId (member.id).
// The game never depends on the account system: every failure below
// degrades to exactly the pre-A2 behavior (play without an account),
// and an account that could not be stored is never reported as stored.
const SESSION_COOKIE = 'nexus_session';
const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days, in seconds
// Origins allowed to call the cookie-authenticated account APIs: the
// production origin plus local development origins. Nothing else is
// trusted; unlisted origins are rejected, never widened implicitly.
const ACCOUNT_ORIGINS = ['https://web-mahjong.onrender.com'];

function parseCookies(req) {
  const out = {};
  const header = req.headers && req.headers.cookie;
  if (typeof header !== 'string') return out;
  const text = header.slice(0, 4096); // bounded; hostile headers stay cheap
  for (const part of text.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    let v = part.slice(idx + 1).trim();
    if (!k || k in out) continue;
    try { v = decodeURIComponent(v); } catch (e) { /* keep the raw value */ }
    out[k] = v;
  }
  return out;
}

const DISCORD_ACTIVITY_ORIGIN = 'https://1580641635635691563.discordsays.com';
function isDiscordActivityRequest(req) {
  const o = req && req.headers && (req.headers.origin || req.headers.referer);
  return typeof o === 'string' && o.startsWith(DISCORD_ACTIVITY_ORIGIN);
}
function sessionCookieHeader(token, req) {
  // Inside the Discord Activity iframe the session cookie must be
  // SameSite=None + Partitioned or the browser will not store/send it.
  const attrs = isDiscordActivityRequest(req) ? 'SameSite=None; Partitioned' : 'SameSite=Lax';
  return SESSION_COOKIE + '=' + token + '; HttpOnly; Secure; ' + attrs + '; Path=/; Max-Age=' + SESSION_COOKIE_MAX_AGE;
}

function accountOriginAllowed(req) {
  const o = req.headers && req.headers.origin;
  if (typeof o !== 'string' || !o) return false;
  if (ACCOUNT_ORIGINS.includes(o)) return true;
  if (o === DISCORD_ACTIVITY_ORIGIN) return true;
  try {
    const u = new URL(o);
    return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:');
  } catch (e) {
    return false;
  }
}

// --- Guest issuance guard (PHASE 2.4-A2.3) --------------------------------
// Caps NEW guest issuance so scripted minting cannot burn the Turso
// free tier. Only issuance is gated: room create / join always proceed,
// existing sessions are never consulted by the limiter, and /api/state
// polling never touches it.
//
// Client IP: in production, requests reach this service through
// Cloudflare (Render's edge), which sets CF-Connecting-IP itself and
// rejects requests where a client supplies that header. That makes the
// received value trustworthy FOR PUBLIC TRAFFIC. X-Forwarded-For is
// never used: Render's edge only appends to it, so its entries are
// client-forgeable. The socket peer is Render's proxy, not the client,
// and is never treated as a personal IP. When no trustworthy IP can be
// established (header missing or not a valid IP — including any path
// that cannot be verified as Cloudflare-fronted), the request falls
// back to one shared bucket instead of trusting anything else.
//
// All state is in-memory: it resets on restart / redeploy, is bounded
// (see GUEST_ISSUE_MAX_KEYS), and uses no timers, no DB, no services.
const GUEST_ISSUE_WINDOW_MS = timeoutFromEnv('GUEST_ISSUE_WINDOW_MS', 10 * 60 * 1000);
const GUEST_ISSUE_PER_IP = timeoutFromEnv('GUEST_ISSUE_PER_IP', 10);
const GUEST_ISSUE_GLOBAL = timeoutFromEnv('GUEST_ISSUE_GLOBAL', 50);
const GUEST_ISSUE_MAX_KEYS = 1000;
const GUEST_ISSUE_SWEEP_MS = 60000;
const SHARED_IP_KEY = 'shared';
const guestIssueByIp = new Map(); // key -> { count, windowStart }
let guestIssueGlobal = { count: 0, windowStart: 0 }; // independent of the per-IP map
let guestIssueLastSweep = 0;
let guestIssueSkipped = 0; // aggregate only; IPs themselves are never logged

function clientIpKey(req) {
  const raw = req.headers && req.headers['cf-connecting-ip'];
  if (typeof raw === 'string') {
    const v = raw.trim();
    if (v && net.isIP(v)) return v;
  }
  return SHARED_IP_KEY;
}

function guestIssueSweep(t) {
  if (t - guestIssueLastSweep < GUEST_ISSUE_SWEEP_MS) return;
  guestIssueLastSweep = t;
  for (const [k, e] of guestIssueByIp) {
    if (t - e.windowStart >= GUEST_ISSUE_WINDOW_MS) guestIssueByIp.delete(k);
  }
}

// Synchronous check-and-count: Node runs this to completion without an
// await in between, so concurrent requests cannot race the counters.
function guestIssueAllowed(key) {
  const t = Date.now();
  guestIssueSweep(t);
  if (t - guestIssueGlobal.windowStart >= GUEST_ISSUE_WINDOW_MS) guestIssueGlobal = { count: 0, windowStart: t };
  if (guestIssueGlobal.count >= GUEST_ISSUE_GLOBAL) { guestIssueSkipped += 1; return false; }
  let e = guestIssueByIp.get(key);
  if (!e || t - e.windowStart >= GUEST_ISSUE_WINDOW_MS) {
    if (!e && guestIssueByIp.size >= GUEST_ISSUE_MAX_KEYS) {
      // Full: evict the entry with the oldest window.
      let oldestKey;
      let oldestStart = Infinity;
      for (const [k, v] of guestIssueByIp) if (v.windowStart < oldestStart) { oldestStart = v.windowStart; oldestKey = k; }
      if (oldestKey !== undefined) guestIssueByIp.delete(oldestKey);
    }
    e = { count: 0, windowStart: t };
    guestIssueByIp.set(key, e);
  }
  if (e.count >= GUEST_ISSUE_PER_IP) { guestIssueSkipped += 1; return false; }
  e.count += 1;
  guestIssueGlobal.count += 1;
  return true;
}

// --- Redeem attempt guard (A5) ---------------------------------------
// Failed special-code redemption attempts are counted per account and
// per client key (same IP determination as the issuance guard) in
// memory only. Only failures count; a successful redemption never
// consumes budget. State resets on restart, like the issuance guard.
const REDEEM_FAIL_LIMIT = 10;
const REDEEM_FAIL_WINDOW_MS = 60 * 60 * 1000;
const REDEEM_FAIL_MAX_KEYS = 1000;
const redeemFails = new Map(); // key -> { count, windowStart }

function redeemFailEntry(key, t, create) {
  let e = redeemFails.get(key);
  if (e && t - e.windowStart >= REDEEM_FAIL_WINDOW_MS) { redeemFails.delete(key); e = null; }
  if (!e && create) {
    if (redeemFails.size >= REDEEM_FAIL_MAX_KEYS) {
      let oldestKey; let oldestStart = Infinity;
      for (const [k, v] of redeemFails) if (v.windowStart < oldestStart) { oldestStart = v.windowStart; oldestKey = k; }
      if (oldestKey !== undefined) redeemFails.delete(oldestKey);
    }
    e = { count: 0, windowStart: t };
    redeemFails.set(key, e);
  }
  return e || null;
}
function redeemThrottled(keys) {
  const t = Date.now();
  return keys.some(k => { const e = redeemFailEntry(k, t, false); return !!e && e.count >= REDEEM_FAIL_LIMIT; });
}
function redeemRecordFail(keys) {
  const t = Date.now();
  for (const k of keys) { const e = redeemFailEntry(k, t, true); if (e) e.count += 1; }
}

// --- Login attempt guard (formal account login) ----------------------
// Same shape as the redeem guard: FAILED attempts are counted per
// client key (same IP determination as the issuance guard) and per
// username, in memory only. Only failures count; a successful login
// clears the username bucket. State resets on restart.
const LOGIN_FAIL_LIMIT = 10;
const LOGIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_FAIL_MAX_KEYS = 1000;
const loginFails = new Map(); // key -> { count, windowStart }

function loginFailEntry(key, t, create) {
  let e = loginFails.get(key);
  if (e && t - e.windowStart >= LOGIN_FAIL_WINDOW_MS) { loginFails.delete(key); e = null; }
  if (!e && create) {
    if (loginFails.size >= LOGIN_FAIL_MAX_KEYS) {
      let oldestKey; let oldestStart = Infinity;
      for (const [k, v] of loginFails) if (v.windowStart < oldestStart) { oldestStart = v.windowStart; oldestKey = k; }
      if (oldestKey !== undefined) loginFails.delete(oldestKey);
    }
    e = { count: 0, windowStart: t };
    loginFails.set(key, e);
  }
  return e || null;
}
function loginThrottled(keys) {
  const t = Date.now();
  return keys.some(k => { const e = loginFailEntry(k, t, false); return !!e && e.count >= LOGIN_FAIL_LIMIT; });
}
function loginRecordFail(keys) {
  const t = Date.now();
  for (const k of keys) { const e = loginFailEntry(k, t, true); if (e) e.count += 1; }
}
function loginClearFails(usernameKey) {
  loginFails.delete(usernameKey);
}

// Ensure the caller has an account: reuse a valid session, otherwise
// issue a guest account and hand back the Set-Cookie value. Returns
// { account, setCookie, nameDefaulted }; account is null whenever the
// account system is disabled, down, throttled, or could not store the
// guest. Never throws.
async function ensureAccount(req, displayName) {
  try {
    const token = parseCookies(req)[SESSION_COOKIE];
    if (token) {
      const r = await accountDb.getAccountBySession(token);
      if (r.ok) { touchAccountSeen(r.account.id); return { account: r.account, setCookie: null }; }
      if (r.reason === 'unavailable' || r.reason === 'disabled') return { account: null, setCookie: null };
      // invalid / expired: fall through and issue a fresh guest
    }
    // Issuance gate (A2.3): only when the account system is configured
    // AND its boot state is healthy. While the DB is down or still
    // booting, issuance is skipped WITHOUT consuming limiter budget,
    // and play continues account-less exactly as before.
    const st = accountDb.status();
    if (!st.configured || st.mode !== 'ok') return { account: null, setCookie: null };
    if (!guestIssueAllowed(clientIpKey(req))) return { account: null, setCookie: null };
    const g = await accountDb.createGuestAccount(displayName);
    if (g.ok) { touchAccountSeen(g.account.id); return { account: g.account, setCookie: sessionCookieHeader(g.token, req), nameDefaulted: g.nameDefaulted === true }; }
    return { account: null, setCookie: null };
  } catch (e) {
    return { account: null, setCookie: null };
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  // check timeouts on every request too, so progression never depends on
  // one particular client polling
  sweepTimeouts();
  try {
    if (url.pathname === '/api/create' && req.method === 'POST') {
      const b = await readBody(req);
      const numPlayers = b.numPlayers === 3 ? 3 : 4;
      const length = b.length === 'east-south' ? 'east-south' : 'east';
      const room = createRoom(String(b.name || 'プレイヤー').slice(0, 16), numPlayers, length);
      const acc = await ensureAccount(req, room.members[0].name);
      if (acc.account) { room.members[0].accountId = acc.account.id; room.members[0].playerCode = acc.account.playerCode; room.members[0].name = acc.account.name; room.members[0].fx = acc.account.equipped || { ron: null, tsumo: null }; room.members[0].title = titleNameOf(acc.account.title); }
      const createdBody = { code: room.code, playerId: room.members[0].id, epoch: room.members[0].epoch };
      if (acc.nameDefaulted) createdBody.nameDefaulted = true;
      return sendJSON(res, 200, createdBody, acc.setCookie ? { 'Set-Cookie': acc.setCookie } : undefined);
    }
    if (url.pathname === '/api/join' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      if (room.phase !== 'lobby') return sendJSON(res, 400, { error: 'すでに対局が始まっています' });
      pruneStaleLobbyMembers(room);
      const p = newPlayer(String(b.name || 'プレイヤー').slice(0, 16), false);
      const acc = await ensureAccount(req, p.name);
      if (acc.account) { p.accountId = acc.account.id; p.playerCode = acc.account.playerCode; p.name = acc.account.name; p.fx = acc.account.equipped || { ron: null, tsumo: null }; p.title = titleNameOf(acc.account.title); }
      // Same account already in this lobby: resume that seat instead of
      // adding a duplicate ghost member.
      const existing = acc.account ? room.members.find(m => m.accountId === acc.account.id) : null;
      if (existing) {
        existing.epoch = (existing.epoch || 1) + 1;
        touchMember(existing);
        return sendJSON(res, 200, { code: room.code, playerId: existing.id, epoch: existing.epoch },
          acc.setCookie ? { 'Set-Cookie': acc.setCookie } : undefined);
      }
      if (room.members.length >= room.numPlayers) return sendJSON(res, 400, { error: '満員です' });
      room.members.push(p);
      const joinedBody = { code: room.code, playerId: p.id, epoch: p.epoch };
      if (acc.nameDefaulted) joinedBody.nameDefaulted = true;
      return sendJSON(res, 200, joinedBody, acc.setCookie ? { 'Set-Cookie': acc.setCookie } : undefined);
    }
    if (url.pathname === '/api/activity/room' && req.method === 'POST') {
      // Discord Activity: everyone launching the same instance lands in
      // the same room. First caller creates it, later callers join.
      const b = await readBody(req);
      const instanceId = String(b.instanceId || '');
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(instanceId)) return sendJSON(res, 400, { error: 'instanceIdが不正です' });
      const name = String(b.name || 'プレイヤー').slice(0, 16);
      let room = rooms.get(activityRooms.get(instanceId) || '');
      if (room && room.phase !== 'lobby') {
        return sendJSON(res, 409, { error: 'すでに対局が始まっています', code: room.code });
      }
      if (room && room.members.length >= room.numPlayers) {
        return sendJSON(res, 409, { error: '満員です', code: room.code });
      }
      if (!room) {
        room = createRoom(name, 4, 'east');
        room.activityInstanceId = instanceId;
        activityRooms.set(instanceId, room.code);
        const acc = await ensureAccount(req, room.members[0].name);
        if (acc.account) { room.members[0].accountId = acc.account.id; room.members[0].playerCode = acc.account.playerCode; room.members[0].name = acc.account.name; room.members[0].fx = acc.account.equipped || { ron: null, tsumo: null }; room.members[0].title = titleNameOf(acc.account.title); }
        const body = { code: room.code, playerId: room.members[0].id, epoch: room.members[0].epoch, created: true };
        if (acc.nameDefaulted) body.nameDefaulted = true;
        return sendJSON(res, 200, body, acc.setCookie ? { 'Set-Cookie': acc.setCookie } : undefined);
      }
      const p = newPlayer(name, false);
      const acc = await ensureAccount(req, p.name);
      if (acc.account) { p.accountId = acc.account.id; p.playerCode = acc.account.playerCode; p.name = acc.account.name; p.fx = acc.account.equipped || { ron: null, tsumo: null }; p.title = titleNameOf(acc.account.title); }
      room.members.push(p);
      const body = { code: room.code, playerId: p.id, epoch: p.epoch, created: false };
      if (acc.nameDefaulted) body.nameDefaulted = true;
      return sendJSON(res, 200, body, acc.setCookie ? { 'Set-Cookie': acc.setCookie } : undefined);
    }
    if (url.pathname === '/api/health' && req.method === 'GET') {
      return sendJSON(res, 200, { ok: true });
    }
    if (url.pathname === '/api/spectate' && req.method === 'POST') {
      // Spectating: watch a room (any phase) with every hand face-up.
      // Spectators are not members: they hold no seat, cannot act, and
      // never affect progression, votes or records. No guest account is
      // issued for spectating; a signed-in account only lends its name.
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      pruneSpectators(room);
      if (room.spectators.size >= 20) return sendJSON(res, 400, { error: '観戦者がいっぱいです' });
      let name = String(b.name || '観戦者').slice(0, 16) || '観戦者';
      try {
        const token = parseCookies(req)[SESSION_COOKIE];
        if (token) {
          const r = await accountDb.getAccountBySession(token);
          if (r.ok && r.account && r.account.name) { name = r.account.name; bumpMission(r.account.id, 'spectate'); }
        }
      } catch (e) { /* name is cosmetic; spectating never depends on accounts */ }
      const spectator = { id: crypto.randomUUID(), name, lastSeen: Date.now() };
      room.spectators.set(spectator.id, spectator);
      return sendJSON(res, 200, { code: room.code, spectatorId: spectator.id });
    }
    if (url.pathname === '/api/start' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      if (room.members[0].id !== b.playerId) return sendJSON(res, 403, { error: 'ホストだけが開始できます' });
      if (epochStale(room.members[0], b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      if (room.phase !== 'lobby') return sendJSON(res, 400, { error: '開始済みです' });
      touchMember(room.members[0]);
      startGame(room);
      return sendJSON(res, 200, { ok: true });
    }
    if (url.pathname === '/api/next' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room || !room.game) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      const nextMember = room.members.find(m => m.id === b.playerId);
      if (!nextMember) return sendJSON(res, 403, { error: 'この部屋のメンバーではありません' });
      if (epochStale(nextMember, b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      if (room.game.phase !== 'handEnd') return sendJSON(res, 400, { error: '局が終わっていません' });
      touchMember(nextMember);
      nextHand(room);
      return sendJSON(res, 200, { ok: true });
    }
    // Rematch: host only, finished games only. startGame builds a
    // completely fresh game from the CURRENT members (players who
    // left are excluded; empty seats are CPU-filled by startGame).
    // All checks and the mutation run in one synchronous block.
    if (url.pathname === '/api/rematch' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      if (!room.members.length || room.members[0].id !== b.playerId) return sendJSON(res, 403, { error: 'ホストだけが再戦できます' });
      if (epochStale(room.members[0], b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      if (room.phase !== 'finished') return sendJSON(res, 400, { error: '対局が終了していません' });
      touchMember(room.members[0]);
      startGame(room);
      return sendJSON(res, 200, { ok: true });
    }
    // Leave: allowed in the lobby and after the game has finished,
    // never while playing. The host is always members[0], so removing
    // the host automatically passes the role to the earliest-joined
    // remaining member. An emptied room is deleted. Accounts,
    // sessions and equipment (db.js) are never touched here.
    if (url.pathname === '/api/leave' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      if (b.spectatorId && room.spectators && room.spectators.has(b.spectatorId)) {
        room.spectators.delete(b.spectatorId);
        return sendJSON(res, 200, { ok: true });
      }
      const idx = room.members.findIndex(m => m.id === b.playerId);
      if (idx === -1) return sendJSON(res, 404, { error: 'メンバーが見つかりません' });
      if (epochStale(room.members[idx], b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      if (room.phase === 'playing') return sendJSON(res, 400, { error: '対局中は退出できません' });
      room.members.splice(idx, 1);
      if (!room.members.length) rooms.delete(room.code);
      return sendJSON(res, 200, { ok: true });
    }
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room || !room.game) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      const g = room.game;
      const seat = g.seats.findIndex(s => s.id === b.playerId);
      if (seat === -1) return sendJSON(res, 403, { error: 'この部屋のプレイヤーではありません' });
      if (epochStale(g.seats[seat], b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      touchMember(g.seats[seat]);
      if (g.phase !== 'playing') return sendJSON(res, 400, { error: '対局中ではありません' });
      let out = { ok: true };
      if (b.action === 'discard') {
        if (g.pending) return sendJSON(res, 400, { error: '鳴き確認中です' });
        if (g.current !== seat) return sendJSON(res, 400, { error: 'あなたの番ではありません' });
        out = doDiscard(room, seat, b.tileId, !!b.riichi);
        if (out.error) return sendJSON(res, 400, out);
      } else if (b.action === 'tsumo') {
        if (g.current !== seat || g.pending) return sendJSON(res, 400, { error: 'ツモできません' });
        out = doTsumo(room, seat);
        if (out.error) return sendJSON(res, 400, out);
      } else if (b.action === 'kan' && (g.current !== seat || !g.pending || g.pending.kind === 'chankan') && g.current === seat && !g.pending) {
        const opts = kanOptions(room, seat);
        const chosen = opts.find(o => o.t === b.tileType && (!b.kanKind || o.kind === b.kanKind)) || opts[0];
        if (!chosen) return sendJSON(res, 400, { error: 'カンできる牌がありません' });
        out = declareKan(room, seat, chosen.kind, chosen.t);
        if (out.error) return sendJSON(res, 400, out);
      } else if (b.action === 'nuki') {
        if (g.current !== seat || g.pending) return sendJSON(res, 400, { error: '北抜きできません' });
        out = doNuki(room, seat);
        if (out.error) return sendJSON(res, 400, out);
      } else if (b.action === 'kyushu') {
        if (g.current !== seat || g.pending || !canKyushu(room, seat)) return sendJSON(res, 400, { error: '九種九牌は宣言できません' });
        abortiveDraw(room, '九種九牌');
      } else if (['ron', 'pon', 'chi', 'kan', 'pass'].includes(b.action)) {
        const pend = g.pending;
        if (!pend || !pend.candidates[seat]) return sendJSON(res, 400, { error: 'そのアクションはできません' });
        if (!pend.candidates[seat].includes(b.action) && b.action !== 'pass') return sendJSON(res, 400, { error: 'そのアクションはできません' });
        pend.responses[seat] = b.action === 'pass' ? 'pass' : b.action;
        if (b.action === 'chi') pend.pattern = Math.max(0, Math.min(2, Number(b.pattern) || 0));
        maybeResolvePending(room);
      } else {
        return sendJSON(res, 400, { error: '不明なアクションです' });
      }
      return sendJSON(res, 200, out);
    }
    // First-run bootstrap: issues a guest account (same gates and
    // limits as room create/join) so a brand-new player can decide
    // their name before anything else. just_created is true only when
    // THIS call issued the account; existing sessions never see it.
    if (url.pathname === '/api/account/bootstrap' && req.method === 'POST') {
      const acc = await ensureAccount(req);
      if (!acc.account) return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      const headers = acc.setCookie ? { 'Set-Cookie': acc.setCookie } : {};
      return sendJSON(res, 200, { ok: true, just_created: !!acc.setCookie, player_code: acc.account.playerCode, name: acc.account.name, is_guest: acc.account.isGuest }, headers);
    }
    if (url.pathname === '/api/account/me' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const r = await accountDb.getAccountBySession(token);
      if (r.ok) {
        touchAccountSeen(r.account.id);
        // Only public profile fields. Never the token, its hash, the
        // password hash, or any internal DB detail. A5 adds the
        // account's own perk ownership / equipment and the public
        // catalog — all information belonging to the caller.
        const perksRes = await accountDb.listPerks(r.account.id);
        if (!perksRes.ok) return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        const titlesRes = await accountDb.listTitles(r.account.id, { admin: isAdminAccount(r.account) }).catch(() => ({ ok: false }));
        const gachaRes = accountDb.gachaState ? await accountDb.gachaState(r.account.id).catch(() => ({ ok: false })) : { ok: false };
        return sendJSON(res, 200, {
          player_code: r.account.playerCode, name: r.account.name, is_guest: r.account.isGuest, username: r.account.username,
          is_admin: isAdminAccount(r.account),
          perks: perksRes.perks.map(id => PERKS_BY_ID.get(id)).filter(Boolean),
          equipped: r.account.equipped || { ron: null, tsumo: null },
          catalog: accountDb.PERK_CATALOG || [],
          title: titlesRes.ok ? titlesRes.equipped : (r.account.title || null),
          titles: titlesRes.ok ? titlesRes.titles : [],
          stats: titlesRes.ok ? titlesRes.stats : null,
          gacha: gachaRes.ok ? { pity: gachaRes.pity, tickets: gachaRes.tickets, shards: gachaRes.shards || 0, shardValues: gachaRes.shardValues || null, shardExchange: gachaRes.shardExchange || 8, rate: gachaRes.rate, guaranteeIn: gachaRes.guaranteeIn, rarityWeights: gachaRes.rarityWeights || null, unowned: gachaRes.unowned, total: gachaRes.total, byType: gachaRes.byType || null, machines: gachaRes.machines || [] } : null,
        });
      }
      if (r.reason === 'unavailable' || r.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
    }
    // ---- Persistent mailbox (cookie-authenticated; no client-supplied account IDs) ----
    if (url.pathname === '/api/mailbox' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'メールボックスは一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 20));
      const offset = Math.min(10000, Math.max(0, parseInt(url.searchParams.get('offset'), 10) || 0));
      const r = await accountDb.listMailbox(auth.account.id, limit, offset);
      if (!r.ok) return sendJSON(res, 503, { error: 'メールを取得できませんでした', code: 'account-unavailable' });
      return sendJSON(res, 200, {
        ok: true, items: r.items, hasMore: r.hasMore, total: r.total,
        unreadCount: r.unreadCount, unclaimedCount: r.unclaimedCount,
      });
    }
    if (url.pathname === '/api/mailbox/read' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'メールボックスは一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const r = await accountDb.markMailboxRead(auth.account.id, typeof b.id === 'string' ? b.id : '');
      if (!r.ok) {
        if (r.category === 'not-found') return sendJSON(res, 404, { error: 'メールが見つかりません', code: 'not-found' });
        if (r.category === 'invalid-id') return sendJSON(res, 400, { error: 'メールIDが不正です', code: 'invalid-id' });
        return sendJSON(res, 503, { error: 'メールを更新できませんでした', code: 'account-unavailable' });
      }
      return sendJSON(res, 200, { ok: true, changed: !!r.changed });
    }
    if (url.pathname === '/api/mailbox/claim-all' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      await readBody(req);
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'メールボックスは一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const r = await accountDb.claimMailboxAll(auth.account.id, 50);
      if (!r.ok) return sendJSON(res, 503, { error: '報酬をまとめて受け取れませんでした', code: 'account-unavailable' });
      return sendJSON(res, 200, { ok: true, claimed: r.claimed, skipped: r.skipped, remaining: r.remaining, processed: r.processed });
    }
    if (url.pathname === '/api/mailbox/claim' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'メールボックスは一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const r = await accountDb.claimMailbox(auth.account.id, typeof b.id === 'string' ? b.id : '');
      if (!r.ok) {
        if (r.category === 'not-found') return sendJSON(res, 404, { error: 'メールが見つかりません', code: 'not-found' });
        if (r.category === 'expired') return sendJSON(res, 410, { error: '受取期限が過ぎています', code: 'expired' });
        if (r.category === 'already-claimed') return sendJSON(res, 409, { error: 'この報酬は既に受け取っています', code: 'already-claimed' });
        if (r.category === 'invalid-id') return sendJSON(res, 400, { error: 'メールIDが不正です', code: 'invalid-id' });
        return sendJSON(res, 503, { error: '報酬を受け取れませんでした', code: 'account-unavailable' });
      }
      return sendJSON(res, 200, { ok: true, alreadyClaimed: !!r.alreadyClaimed, rewards: r.rewards || [] });
    }

    if (url.pathname === '/api/mailbox/delete' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'メールボックスは一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const r = await accountDb.deleteMailbox(auth.account.id, typeof b.id === 'string' ? b.id : '');
      if (!r.ok) {
        if (r.category === 'not-found') return sendJSON(res, 404, { error: 'メールが見つかりません', code: 'not-found' });
        if (r.category === 'unclaimed') return sendJSON(res, 409, { error: '未受取の報酬があるメールは削除できません。先に報酬を受け取ってください', code: 'unclaimed' });
        if (r.category === 'invalid-id') return sendJSON(res, 400, { error: 'メールIDが不正です', code: 'invalid-id' });
        return sendJSON(res, 503, { error: 'メールを削除できませんでした', code: 'account-unavailable' });
      }
      return sendJSON(res, 200, { ok: true, deleted: true });
    }

    // PHASE 3-2: the caller's own match statistics and history. The
    // account id always comes from the session cookie; there is
    // deliberately no parameter that could name another account.
    // Read-only, and only called when the player opens the stats
    // panel — never from the 1s game polling.
    if (url.pathname === '/api/account/stats' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const r = await accountDb.getAccountBySession(token);
      if (!r.ok) {
        if (r.reason === 'unavailable' || r.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const s = await accountDb.getMatchStats(r.account.id);
      if (!s.ok) return sendJSON(res, 503, { error: '戦績を取得できませんでした', code: 'account-unavailable' });
      return sendJSON(res, 200, { ok: true, stats: s.stats, placements: s.placements });
    }
    if (url.pathname === '/api/account/history' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const r = await accountDb.getAccountBySession(token);
      if (!r.ok) {
        if (r.reason === 'unavailable' || r.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 20));
      const offset = Math.min(10000, Math.max(0, parseInt(url.searchParams.get('offset'), 10) || 0));
      const h = await accountDb.listMatchRecords(r.account.id, limit, offset);
      if (!h.ok) return sendJSON(res, 503, { error: '対局履歴を取得できませんでした', code: 'account-unavailable' });
      return sendJSON(res, 200, { ok: true, matches: h.matches, hasMore: h.hasMore });
    }
    if (url.pathname === '/api/account/name' && req.method === 'POST') {
      // Cookie-authenticated mutation: strict Origin check first.
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const v = accountDb.validatePlayerName(b.name);
      if (!v.ok) return sendJSON(res, 400, { error: '名前が不正です', code: 'invalid-name', detail: v.code });
      const u = await accountDb.updateAccountName(auth.account.id, v.name);
      if (!u.ok) {
        if (u.reason === 'invalid-name') return sendJSON(res, 400, { error: '名前が不正です', code: 'invalid-name', detail: u.detail });
        if (u.reason === 'not-found') return sendJSON(res, 404, { error: 'アカウントが見つかりません', code: 'not-found' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      // Reflect the new name in rooms this account is currently in.
      for (const room of rooms.values()) for (const m of room.members) if (m.accountId === auth.account.id) m.name = u.name;
      return sendJSON(res, 200, { ok: true, name: u.name });
    }
    if (url.pathname === '/api/account/register' && req.method === 'POST') {
      // Formal registration: the caller upgrades their OWN guest
      // account in place by setting a username + password. All data
      // keyed by the account id (perks, titles, friends, stats,
      // gacha) carries over untouched.
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      if (typeof b.passwordConfirm === 'string' && b.password !== b.passwordConfirm) {
        return sendJSON(res, 400, { error: 'パスワードが一致しません', code: 'password-mismatch' });
      }
      const r = await accountDb.registerCredentials(auth.account.id, b.username, b.password);
      if (!r.ok) {
        if (r.reason === 'invalid-username') return sendJSON(res, 400, { error: 'ユーザー名が不正です', code: 'invalid-username', detail: r.detail });
        if (r.reason === 'invalid-password') return sendJSON(res, 400, { error: 'パスワードが不正です', code: 'invalid-password', detail: r.detail });
        if (r.reason === 'username-taken') return sendJSON(res, 409, { error: 'そのユーザー名は既に使われています', code: 'username-taken' });
        if (r.reason === 'already-registered') return sendJSON(res, 409, { error: '既に正式アカウントです', code: 'already-registered' });
        if (r.reason === 'not-found') return sendJSON(res, 404, { error: 'アカウントが見つかりません', code: 'not-found' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      return sendJSON(res, 200, { ok: true, username: r.username, is_guest: false });
    }
    if (url.pathname === '/api/account/login' && req.method === 'POST') {
      // Username + password login from another device / browser.
      // Issues a NEW session cookie; guest issuance is not involved.
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const b = await readBody(req);
      const usernameKey = 'u:' + (typeof b.username === 'string' ? b.username.trim().toLowerCase() : '');
      const keys = [clientIpKey(req), usernameKey];
      if (loginThrottled(keys)) return sendJSON(res, 429, { error: 'ログイン試行が多すぎます。しばらく待ってからお試しください', code: 'too-many-attempts' });
      const r = await accountDb.loginWithCredentials(b.username, b.password);
      if (!r.ok) {
        if (r.reason === 'invalid-credentials') {
          loginRecordFail(keys);
          return sendJSON(res, 401, { error: 'ユーザー名またはパスワードが違います', code: 'invalid-credentials' });
        }
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      loginClearFails(usernameKey);
      return sendJSON(res, 200, {
        ok: true, player_code: r.account.playerCode, name: r.account.name, is_guest: r.account.isGuest, username: r.account.username,
      }, { 'Set-Cookie': sessionCookieHeader(r.token, req) });
    }
    if (url.pathname === '/api/account/logout' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (token) await accountDb.logoutSession(token);
      return sendJSON(res, 200, { ok: true }, { 'Set-Cookie': SESSION_COOKIE + '=; HttpOnly; Secure; ' + (isDiscordActivityRequest(req) ? 'SameSite=None; Partitioned' : 'SameSite=Lax') + '; Path=/; Max-Age=0' });
    }
    if (url.pathname === '/api/account/redeem' && req.method === 'POST') {
      // Cookie-authenticated mutation: strict Origin check first.
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const failKeys = ['acct:' + auth.account.id, 'ip:' + clientIpKey(req)];
      if (redeemThrottled(failKeys)) return sendJSON(res, 429, { error: '試行回数が上限に達しました。しばらく時間をおいてください', code: 'too-many-attempts' });
      const b = await readBody(req);
      const r = await accountDb.redeemCode(auth.account.id, typeof b.code === 'string' ? b.code : '');
      if (r.ok) return sendJSON(res, 200, { ok: true, perk: r.perk, tickets: r.tickets || 0 });
      if (r.category === 'already-owned') return sendJSON(res, 200, { ok: true, alreadyOwned: true, perk: r.perk });
      if (r.category === 'invalid') {
        redeemRecordFail(failKeys);
        // One generic message: never reveals whether a code exists
        // or has been used.
        return sendJSON(res, 400, { error: 'このコードは使えません', code: 'invalid-code' });
      }
      return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
    }
    if (url.pathname === '/api/account/equip' && req.method === 'POST') {
      // Cookie-authenticated mutation: strict Origin check first.
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const perkId = b.perkId === undefined ? null : b.perkId;
      if (perkId !== null && typeof perkId !== 'string') return sendJSON(res, 400, { error: '演出の指定が不正です', code: 'invalid-perk' });
      const r = await accountDb.equipPerk(auth.account.id, b.slot, perkId);
      if (!r.ok) {
        if (r.category === 'invalid-slot') return sendJSON(res, 400, { error: 'スロットの指定が不正です', code: 'invalid-slot' });
        if (r.category === 'invalid-perk') return sendJSON(res, 400, { error: '演出の指定が不正です', code: 'invalid-perk' });
        if (r.category === 'type-mismatch') return sendJSON(res, 400, { error: 'その演出はこのスロットには装備できません', code: 'type-mismatch' });
        if (r.category === 'not-owned') return sendJSON(res, 403, { error: '所有していない演出です', code: 'not-owned' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      // M1 step 3: the DB write and the session-cache update already
      // happened inside equipPerk; now sync every live room member of
      // this account before responding. Takes effect from the next
      // hand end onward.
      for (const room of rooms.values()) for (const m of room.members) if (m.accountId === auth.account.id) m.fx = { ...r.equipped };
      return sendJSON(res, 200, { ok: true, equipped: r.equipped });
    }
    if (url.pathname === '/api/account/title' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const titleId = b.titleId === undefined ? null : b.titleId;
      if (titleId !== null && typeof titleId !== 'string') return sendJSON(res, 400, { error: '称号の指定が不正です', code: 'invalid-title' });
      const r = await accountDb.equipTitle(auth.account.id, titleId, { admin: isAdminAccount(auth.account) });
      if (!r.ok) {
        if (r.category === 'invalid-title') return sendJSON(res, 400, { error: '称号の指定が不正です', code: 'invalid-title' });
        if (r.category === 'locked') return sendJSON(res, 403, { error: 'まだ解放されていない称号です', code: 'title-locked' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      for (const room of rooms.values()) for (const m of room.members) if (m.accountId === auth.account.id) m.title = titleNameOf(r.title);
      return sendJSON(res, 200, { ok: true, title: r.title });
    }
    if (url.pathname === '/api/missions' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      bumpMission(auth.account.id, 'login');
      const r = await accountDb.getDailyMissions(auth.account.id);
      if (!r.ok) return sendJSON(res, 503, { error: 'ミッションを取得できません', code: 'unavailable' });
      return sendJSON(res, 200, { day: r.day, missions: r.missions });
    }
    if (url.pathname === '/api/missions/claim' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const b = await readBody(req);
      const r = await accountDb.claimDailyMission(auth.account.id, typeof b.id === 'string' ? b.id : '');
      if (!r.ok) return sendJSON(res, r.category === 'not-found' ? 404 : 409, { error: '受け取れません', code: r.category });
      return sendJSON(res, 200, { ok: true, reward: r.reward });
    }
    if (url.pathname === '/api/gacha/pull' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      touchAccountSeen(auth.account.id);
      const b = await readBody(req).catch(() => ({}));
      const mtype = b && (b.type === 'ron' || b.type === 'tsumo') ? b.type : undefined;
      const machine = !mtype && b && typeof b.type === 'string' && b.type ? await accountDb.getActiveGachaMachine(b.type).catch(() => null) : null;
      const r = machine ? await accountDb.pullGachaMachine(auth.account.id, machine) : await accountDb.pullGacha(auth.account.id, undefined, mtype);
      if (r.ok) bumpMission(auth.account.id, 'gacha');
      if (!r.ok) {
        if (r.category === 'no-tickets') return sendJSON(res, 400, { error: 'ガチャ券がありません', code: 'no-tickets' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      const st = await accountDb.gachaState(auth.account.id).catch(() => null);
      const mst = st && st.ok && mtype && st.byType ? st.byType[mtype] : (machine && st && st.ok && st.machines ? (st.machines.find(m => m.id === machine.id) || null) : null);
      const current = mst || (st && st.ok ? { rate: st.rate, pity: st.pity, guaranteeIn: st.guaranteeIn, unowned: st.unowned } : null);
      return sendJSON(res, 200, { ok: true, drop: r.drop, rarity: r.rarity || null, duplicate: !!r.duplicate, shardGain: r.shardGain || 0, shards: st && st.ok ? (st.shards || 0) : (r.shards || 0), allOwned: !!r.allOwned, type: r.type || 'all', rate: current ? current.rate : r.rate, pity: current ? current.pity : r.pity, guaranteeIn: current ? current.guaranteeIn : null, tickets: r.tickets, unowned: current ? current.unowned : null, rarityWeights: st && st.ok ? (st.rarityWeights || null) : null, byType: st && st.ok ? (st.byType || null) : null, machines: st && st.ok ? (st.machines || []) : [] });
    }
    if (url.pathname === '/api/gacha/pull10' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      touchAccountSeen(auth.account.id);
      const b = await readBody(req).catch(() => ({}));
      const mtype = b && (b.type === 'ron' || b.type === 'tsumo') ? b.type : undefined;
      const machine = !mtype && b && typeof b.type === 'string' && b.type ? await accountDb.getActiveGachaMachine(b.type).catch(() => null) : null;
      const r = machine ? await accountDb.pullGachaMachineMany(auth.account.id, machine, 10) : await accountDb.pullGachaMany(auth.account.id, 10, undefined, mtype);
      if (r.ok) bumpMission(auth.account.id, 'gacha');
      if (!r.ok) {
        if (r.category === 'no-tickets') return sendJSON(res, 400, { error: 'ガチャ券がありません', code: 'no-tickets' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      const st = await accountDb.gachaState(auth.account.id).catch(() => null);
      const mst = st && st.ok && mtype && st.byType ? st.byType[mtype] : (machine && st && st.ok && st.machines ? (st.machines.find(m => m.id === machine.id) || null) : null);
      const current = mst || (st && st.ok ? { rate: st.rate, pity: st.pity, guaranteeIn: st.guaranteeIn, unowned: st.unowned } : null);
      return sendJSON(res, 200, { ok: true, results: r.results, tickets: r.tickets, shards: st && st.ok ? (st.shards || 0) : null, pity: current ? current.pity : r.pity, type: machine ? machine.id : (mtype || 'all'), rate: current ? current.rate : null, guaranteeIn: current ? current.guaranteeIn : null, unowned: current ? current.unowned : null, rarityWeights: st && st.ok ? (st.rarityWeights || null) : null, byType: st && st.ok ? (st.byType || null) : null, machines: st && st.ok ? (st.machines || []) : [] });
    }
    if (url.pathname === '/api/gacha/exchange' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      touchAccountSeen(auth.account.id);
      const b = await readBody(req).catch(() => ({}));
      const count = b && Number.isInteger(b.count) ? b.count : 0;
      const r = await accountDb.exchangeGachaShards(auth.account.id, count);
      if (!r.ok) {
        if (r.category === 'not-enough-shards') return sendJSON(res, 400, { error: 'かけらが足りません', code: 'not-enough-shards', shards: r.shards });
        if (r.category === 'invalid-count') return sendJSON(res, 400, { error: '枚数が不正です', code: 'invalid-count' });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      }
      return sendJSON(res, 200, { ok: true, exchanged: r.exchanged, tickets: r.tickets, shards: r.shards });
    }
    if (url.pathname === '/api/friends' && req.method === 'GET') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      touchAccountSeen(auth.account.id);
      const r = await accountDb.listFriends(auth.account.id);
      if (!r.ok) return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      const pub = (f, withPresence) => ({ player_code: f.player_code, name: f.name, title: titleNameOf(f.title), ...(withPresence ? friendPresence(f.accountId) : {}) });
      return sendJSON(res, 200, {
        friends: r.friends.map(f => pub(f, true)),
        incoming: r.incoming.map(f => pub(f, false)),
        outgoing: r.outgoing.map(f => pub(f, false)),
      });
    }
    if (url.pathname === '/api/friends/request' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      touchAccountSeen(auth.account.id);
      const b = await readBody(req);
      const r = await accountDb.sendFriendRequest(auth.account.id, typeof b.code === 'string' ? b.code : '');
      if (r.ok) return sendJSON(res, 200, { ok: true, accepted: !!r.accepted, name: r.account.name });
      if (r.category === 'invalid') return sendJSON(res, 400, { error: 'プレイヤーコードの形式が違います', code: 'invalid-code' });
      if (r.category === 'not-found') return sendJSON(res, 404, { error: 'そのプレイヤーコードは見つかりません', code: 'not-found' });
      if (r.category === 'self') return sendJSON(res, 400, { error: '自分のコードは追加できません', code: 'self' });
      if (r.category === 'already-friends') return sendJSON(res, 400, { error: 'すでにフレンドです', code: 'already-friends' });
      if (r.category === 'already-requested') return sendJSON(res, 400, { error: 'すでに申請を送っています', code: 'already-requested' });
      return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
    }
    if (url.pathname === '/api/friends/respond' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const target = await accountDb.findAccountByPlayerCode(typeof b.code === 'string' ? b.code : '');
      if (!target.ok) return sendJSON(res, 404, { error: '相手が見つかりません', code: 'not-found' });
      const r = await accountDb.respondFriendRequest(auth.account.id, target.account.id, b.accept === true);
      if (r.ok) return sendJSON(res, 200, { ok: true });
      if (r.category === 'no-request') return sendJSON(res, 404, { error: 'その申請はありません', code: 'no-request' });
      return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
    }
    if (url.pathname === '/api/friends/remove' && req.method === 'POST') {
      if (!accountOriginAllowed(req)) return sendJSON(res, 403, { error: '許可されていないOriginです', code: 'bad-origin' });
      const token = parseCookies(req)[SESSION_COOKIE];
      if (!token) return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      const auth = await accountDb.getAccountBySession(token);
      if (!auth.ok) {
        if (auth.reason === 'unavailable' || auth.reason === 'disabled') return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
        return sendJSON(res, 401, { error: 'ログインしていません', code: 'unauthenticated' });
      }
      const b = await readBody(req);
      const target = await accountDb.findAccountByPlayerCode(typeof b.code === 'string' ? b.code : '');
      if (!target.ok) return sendJSON(res, 404, { error: '相手が見つかりません', code: 'not-found' });
      const r = await accountDb.removeFriend(auth.account.id, target.account.id);
      if (r.ok) return sendJSON(res, 200, { ok: true });
      return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
    }
    // Resume: a client that saved {code, playerId} (localStorage) can
    // reclaim its seat after the page was closed. The epoch is bumped,
    // which invalidates any older tab still holding the seat, and the
    // away takeover lifts with the next poll.
    if (url.pathname === '/api/resume' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      const member = room.members.find(m => m.id === b.playerId);
      if (!member) return sendJSON(res, 404, { error: 'メンバーが見つかりません' });
      member.epoch += 1;
      touchMember(member);
      if (room.phase === 'playing' && room.game && (room.game.phase === 'playing' || room.game.phase === 'handEnd')) {
        room.game.log.push(`${member.name} が復帰しました`);
      }
      return sendJSON(res, 200, { ok: true, epoch: member.epoch, phase: room.phase });
    }
    // Vote to end the game early: when the agreeing humans reach half
    // of the human players (rounded up), the game finishes at once
    // with the current scores. Votes can be retracted until then.
    if (url.pathname === '/api/vote-end' && req.method === 'POST') {
      const b = await readBody(req);
      const room = findRoom(b);
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      const member = room.members.find(m => m.id === b.playerId);
      if (!member) return sendJSON(res, 403, { error: 'この部屋のメンバーではありません' });
      if (epochStale(member, b.epoch)) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面からは操作できません' });
      if (room.phase !== 'playing' || !room.game) return sendJSON(res, 400, { error: '対局中ではありません' });
      touchMember(member);
      const before = room.endVotes.has(member.id);
      if (b.agree === false) room.endVotes.delete(member.id); else room.endVotes.add(member.id);
      const nowIn = room.endVotes.has(member.id);
      if (before !== nowIn) {
        room.game.log.push(nowIn
          ? `${member.name} が終了に賛成しました（${room.endVotes.size}/${endVotesNeeded(room)}）`
          : `${member.name} が終了の賛成を取り消しました（${room.endVotes.size}/${endVotesNeeded(room)}）`);
      }
      let ended = false;
      if (room.endVotes.size >= endVotesNeeded(room)) { endGameByVote(room); ended = true; }
      return sendJSON(res, 200, { ok: true, count: room.endVotes.size, needed: endVotesNeeded(room), ended });
    }
    // ---- Admin API (management tool) --------------------------------
    // Enabled ONLY when ADMIN_API_KEY is set in the environment. The
    // key arrives in the x-admin-key header, is compared in constant
    // time, and is never logged. When the key is unset, the whole
    // /api/admin/ namespace answers 404 (its existence is not
    // advertised); a wrong key answers 403. All data access goes
    // through the admin operations in db.js — no SQL lives here.
    if (url.pathname.startsWith('/api/admin/')) {
      const adminKey = process.env.ADMIN_API_KEY || '';
      if (!adminKey) return sendJSON(res, 404, { error: 'not found' });
      const provided = Buffer.from(String(req.headers['x-admin-key'] || ''), 'utf8');
      const expected = Buffer.from(adminKey, 'utf8');
      if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
        return sendJSON(res, 403, { error: 'forbidden', code: 'admin-forbidden' });
      }
      const adminPage = () => {
        const limit = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || 50));
        const offset = Math.max(0, Math.floor(Number(url.searchParams.get('offset'))) || 0);
        return { limit, offset };
      };
      const adminFail = (r) => {
        if (r.category === 'not-found') return sendJSON(res, 404, { error: '見つかりません', code: 'not-found' });
        if (r.category === 'already-used') return sendJSON(res, 409, { error: '使用済みのコードは無効化できません', code: 'already-used' });
        if (r.category === 'not-owned') return sendJSON(res, 409, { error: 'その演出を所有していません', code: 'not-owned' });
        if (r.category && r.category.startsWith('invalid')) return sendJSON(res, 400, { error: 'リクエストが不正です', code: r.category });
        return sendJSON(res, 503, { error: 'アカウント機能は一時停止中です', code: 'account-unavailable' });
      };
      if (url.pathname === '/api/admin/status' && req.method === 'GET') {
        const st = accountDb.status();
        return sendJSON(res, 200, { ok: true, account_system: { configured: st.configured, mode: st.mode } });
      }
      if (url.pathname === '/api/admin/mail/send' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminSendMail(b);
        if (!r.ok) {
          if (r.category === 'not-found') return sendJSON(res, 404, { error: '対象プレイヤーが見つかりません', code: 'not-found', player_code: r.playerCode || undefined });
          if (r.category === 'no-recipients') return sendJSON(res, 409, { error: '配布対象のプレイヤーがいません', code: 'no-recipients' });
          if (r.category === 'invalid-player-code') return sendJSON(res, 400, { error: 'プレイヤーコードが不正です', code: 'invalid-player-code', player_code: r.playerCode || undefined });
          if (r.category && r.category.startsWith('invalid')) return sendJSON(res, 400, { error: 'メール内容または報酬の指定が不正です', code: r.category });
          return sendJSON(res, 503, { error: 'メールを配布できませんでした', code: 'account-unavailable' });
        }
        return sendJSON(res, 200, { ok: true, mail_id: r.id, recipients: r.recipients, created_at: r.createdAt, duplicate: !!r.duplicate });
      }
      if (url.pathname === '/api/admin/mail' && req.method === 'GET') {
        const { limit, offset } = adminPage();
        const r = await accountDb.adminListMail(limit, offset);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, mails: r.mails, total: r.total, limit, offset });
      }
      if (url.pathname === '/api/admin/mail/recipients-count' && req.method === 'GET') {
        const codesParam = url.searchParams.get('player_codes');
        const r = await accountDb.adminMailRecipientsCount({
          target: url.searchParams.get('target') || '',
          player_code: url.searchParams.get('player_code') || undefined,
          player_codes: codesParam ? codesParam.split(',') : undefined,
        });
        if (!r.ok) {
          if (r.category === 'not-found') return sendJSON(res, 404, { error: '対象プレイヤーが見つかりません', code: 'not-found', player_code: r.playerCode || undefined });
          if (r.category === 'invalid-player-code') return sendJSON(res, 400, { error: 'プレイヤーコードが不正です', code: 'invalid-player-code', player_code: r.playerCode || undefined });
          if (r.category && r.category.startsWith('invalid')) return sendJSON(res, 400, { error: '配布対象の指定が不正です', code: r.category });
          return sendJSON(res, 503, { error: '対象人数を確認できませんでした', code: 'account-unavailable' });
        }
        return sendJSON(res, 200, { ok: true, target: r.target, recipients: r.recipients, player_codes: r.player_codes || undefined });
      }
      if (url.pathname === '/api/admin/perks' && req.method === 'GET') {
        return sendJSON(res, 200, { ok: true, perks: accountDb.PERK_CATALOG || [] });
      }
      if (url.pathname === '/api/admin/online' && req.method === 'GET') {
        const hours = Math.min(168, Math.max(1, Math.floor(Number(url.searchParams.get('hours')) || 24)));
        const r = await accountDb.listRecentlyActive(Date.now() - hours * 3600000, 100);
        if (!r.ok) return adminFail(r);
        const now = Date.now();
        return sendJSON(res, 200, { ok: true, players: r.players.map(pl => ({ id: pl.id, player_code: pl.player_code, name: pl.name, is_guest: pl.is_guest, username: pl.username, is_admin: isAdminPlayerRow(pl.player_code, pl.is_admin), last_seen_at: pl.last_seen_at, online: now - pl.last_seen_at < 300000 })) });
      }
      if (url.pathname === '/api/admin/gachas' && req.method === 'GET') {
        const r = await accountDb.adminListGachaMachines();
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, machines: r.machines });
      }
      if (url.pathname === '/api/admin/gachas' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminCreateGachaMachine(b);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, machine: r.machine });
      }
      if (url.pathname === '/api/admin/gachas/update' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminUpdateGachaMachine(String(b.id || ''), b);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, machine: r.machine });
      }
      if (url.pathname === '/api/admin/gachas/visibility' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminUpdateGachaMachine(String(b.id || ''), { visible: !!b.visible });
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true });
      }
      if (url.pathname === '/api/admin/gachas/delete' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminDeleteGachaMachine(String(b.id || ''));
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true });
      }
      if (url.pathname === '/api/admin/codes' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminIssueCodes(typeof b.perk_id === 'string' ? b.perk_id : '', b.count === undefined ? 1 : b.count);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, {
          ok: true,
          // The plaintext is returned ONLY here, at issuance; the DB
          // stores just its hash, so it can never be shown again.
          codes: r.codes.map(c => ({ code: c.code, formatted: c.code.replace(/(.{4})(?=.)/g, '$1-'), perk_id: c.perk_id })),
        });
      }
      if (url.pathname === '/api/admin/codes' && req.method === 'GET') {
        const { limit, offset } = adminPage();
        const r = await accountDb.adminListCodes(url.searchParams.get('filter') || 'all', limit, offset);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, codes: r.codes, hasMore: r.hasMore });
      }
      if (url.pathname === '/api/admin/codes/disable' && req.method === 'POST') {
        const b = await readBody(req);
        const r = await accountDb.adminDisableCode(typeof b.code_hash === 'string' ? b.code_hash : '');
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true });
      }
      if (url.pathname === '/api/admin/redemptions' && req.method === 'GET') {
        const { limit, offset } = adminPage();
        const r = await accountDb.adminListRedemptions(limit, offset);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, redemptions: r.redemptions, hasMore: r.hasMore });
      }
      if (url.pathname === '/api/admin/players' && req.method === 'GET') {
        const { limit, offset } = adminPage();
        const r = await accountDb.adminSearchAccounts(url.searchParams.get('q') || '', limit, offset);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, {
          ok: true,
          players: r.players.map(p => ({
            ...p,
            is_admin: isAdminPlayerRow(p.player_code, p.is_admin),
            is_admin_db: !!p.is_admin,
            is_admin_env: ADMIN_PLAYER_CODES.has(p.player_code),
          })),
          hasMore: r.hasMore,
        });
      }
      if (url.pathname === '/api/admin/titles' && req.method === 'GET') {
        return sendJSON(res, 200, { ok: true, titles: accountDb.adminTitleCatalog() });
      }
      if (url.pathname === '/api/admin/test-accounts' && req.method === 'GET') {
        const r = await accountDb.adminListTestAccounts();
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, accounts: r.accounts, count: r.accounts.length });
      }
      if (url.pathname === '/api/admin/test-accounts/cleanup' && req.method === 'POST') {
        // Deletes throwaway guest accounts matching the test-name
        // predicate in db.js. Optional { ids: [...] } restricts the
        // sweep to those accounts; the predicate is re-checked per
        // account at delete time either way.
        const b = await readBody(req);
        const ids = b && Array.isArray(b.ids) ? b.ids.filter(x => typeof x === 'string').slice(0, 500) : null;
        const r = await accountDb.adminCleanupTestAccounts(ids);
        if (!r.ok) return adminFail(r);
        return sendJSON(res, 200, { ok: true, deleted: r.deleted, candidates: r.candidates, deletedCodes: r.deletedCodes });
      }
      const playerMatch = url.pathname.match(/^\/api\/admin\/players\/([A-Za-z0-9_-]+)(\/(revoke-sessions|reset-password|grant-perk|revoke-perk|grant-ticket|promote|promote-admin|demote-admin|grant-title|revoke-title))?$/);
      if (playerMatch) {
        const accountId = playerMatch[1];
        const action = playerMatch[3] || null;
        if (!action && req.method === 'GET') {
          const r = await accountDb.adminGetAccount(accountId);
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, {
            ok: true,
            player: {
              ...r.player,
              is_admin: isAdminPlayerRow(r.player.player_code, r.player.is_admin),
              is_admin_db: !!r.player.is_admin,
              is_admin_env: ADMIN_PLAYER_CODES.has(r.player.player_code),
            },
          });
        }
        if (action === 'revoke-sessions' && req.method === 'POST') {
          const r = await accountDb.adminRevokeSessions(accountId);
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, revoked: r.revoked });
        }
        if (action === 'reset-password' && req.method === 'POST') {
          // Forgot-password support: the admin sets a new password
          // on a formally registered account. The new password is
          // validated and hashed inside db.js (never logged); all
          // of the account's sessions are revoked in the same call.
          const b = await readBody(req);
          const r = await accountDb.adminResetPassword(accountId, typeof b.new_password === 'string' ? b.new_password : '');
          if (!r.ok) {
            if (r.category === 'no-credentials') return sendJSON(res, 409, { error: 'このアカウントにはパスワードが設定されていません', code: 'no-credentials' });
            if (r.category === 'invalid-password') return sendJSON(res, 400, { error: 'パスワードがポリシーを満たしません', code: 'invalid-password', detail: r.detail || null });
            return adminFail(r);
          }
          return sendJSON(res, 200, { ok: true, sessionsRevoked: r.sessionsRevoked });
        }
        if (action === 'grant-perk' && req.method === 'POST') {
          const b = await readBody(req);
          const r = await accountDb.adminGrantPerk(accountId, typeof b.perk_id === 'string' ? b.perk_id : '');
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, granted: r.granted, alreadyOwned: !!r.alreadyOwned });
        }
        if (action === 'revoke-perk' && req.method === 'POST') {
          const b = await readBody(req);
          const r = await accountDb.adminRevokePerk(accountId, typeof b.perk_id === 'string' ? b.perk_id : '');
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, revoked: true, unequipped: r.unequipped, titleCleared: !!r.titleCleared });
        }
        if (action === 'promote' && req.method === 'POST') {
          // Guest -> formal: flips the is_guest flag only. No
          // credentials exist in this system for an admin to set,
          // and none are touched.
          const r = await accountDb.adminPromoteToFormal(accountId);
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, changed: !!r.changed, alreadyFormal: !!r.alreadyFormal });
        }
        if (action === 'promote-admin' && req.method === 'POST') {
          const r = await accountDb.adminSetAdmin(accountId, true);
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, changed: !!r.changed, is_admin: true });
        }
        if (action === 'demote-admin' && req.method === 'POST') {
          // Clears only the DB flag; an env-listed admin stays admin
          // via ADMIN_PLAYER_CODES, and the admin API's own key auth
          // is unaffected either way.
          const r = await accountDb.adminSetAdmin(accountId, false);
          if (!r.ok) return adminFail(r);
          const detail = await accountDb.adminGetAccount(accountId);
          const stillAdmin = detail.ok ? isAdminPlayerRow(detail.player.player_code, detail.player.is_admin) : false;
          return sendJSON(res, 200, { ok: true, changed: !!r.changed, is_admin: stillAdmin, titleCleared: !!r.titleCleared });
        }
        if (action === 'grant-title' && req.method === 'POST') {
          const b = await readBody(req);
          const r = await accountDb.adminGrantTitle(accountId, typeof b.title_id === 'string' ? b.title_id : '');
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, granted: !!r.granted, previousOverride: r.previousOverride || null });
        }
        if (action === 'revoke-title' && req.method === 'POST') {
          const b = await readBody(req);
          const r = await accountDb.adminRevokeTitle(accountId, typeof b.title_id === 'string' ? b.title_id : '');
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, revoked: true, wasUnlocked: !!r.wasUnlocked, equippedCleared: !!r.equippedCleared });
        }
        if (action === 'grant-ticket' && req.method === 'POST') {
          // { count } optional: omitted means 1 ticket (backwards
          // compatible). When present it must be an integer 1..100.
          const b = await readBody(req);
          let count = 1;
          if (b && b.count !== undefined) {
            if (!Number.isInteger(b.count) || b.count < 1 || b.count > 100) {
              return sendJSON(res, 400, { error: 'リクエストが不正です', code: 'invalid-count' });
            }
            count = b.count;
          }
          const chk = await accountDb.adminGetAccount(accountId);
          if (!chk.ok) return adminFail(chk);
          const r = await accountDb.grantGachaTicket(accountId, count);
          if (!r.ok) return adminFail(r);
          return sendJSON(res, 200, { ok: true, granted: r.granted != null ? r.granted : count, tickets: r.tickets != null ? r.tickets : null });
        }
      }
      return sendJSON(res, 404, { error: 'not found', code: 'admin-not-found' });
    }
    if (url.pathname === '/api/state' && req.method === 'GET') {
      const room = rooms.get((url.searchParams.get('code') || '').toUpperCase());
      if (!room) return sendJSON(res, 404, { error: '部屋が見つかりません' });
      const pid = url.searchParams.get('playerId') || '';
      const specId = url.searchParams.get('spectatorId') || '';
      if (specId && room.spectators && room.spectators.has(specId)) {
        room.spectators.get(specId).lastSeen = Date.now();
        return sendJSON(res, 200, publicState(room, specId, true));
      }
      // Only current members may read state. Members are the humans in
      // the room; CPU seats are server-driven and never poll, so this
      // check cannot reject a legitimate client.
      const stateMember = room.members.find(m => m.id === pid);
      if (!stateMember) return sendJSON(res, 403, { error: 'この部屋のメンバーではありません' });
      if (epochStale(stateMember, url.searchParams.get('epoch'))) return sendJSON(res, 403, { error: '別の画面で再開されたため、この画面は終了しました' });
      touchMember(stateMember);
      if (stateMember.accountId) touchAccountSeen(stateMember.accountId);
      return sendJSON(res, 200, publicState(room, pid));
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/index.html')) {
      return serveTransformed(req, res, INDEX_SERVED, 'text/html; charset=utf-8');
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/js/main.js') {
      return serveTransformed(req, res, EXTRACTED_SCRIPTS[0] || '', 'text/javascript');
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/js/sub.js') {
      return serveTransformed(req, res, EXTRACTED_SCRIPTS[1] || '', 'text/javascript');
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && ICON_FILES[url.pathname]) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : ICON_FILES[url.pathname]);
    }
    // static files (PHASE 1 / Ver.1.1.0: cache control, gzip, security headers)
    let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
    filePath = path.normalize(path.join(PUBLIC_DIR, filePath));
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) { res.writeHead(404); return res.end('Not Found'); }
      const ext = path.extname(filePath);
      const type = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : ext === '.png' ? 'image/png' : ext === '.webmanifest' ? 'application/manifest+json' : ext === '.ico' ? 'image/x-icon' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
      const headers = {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        'Last-Modified': stat.mtime.toUTCString(),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "frame-ancestors 'self' https://discord.com https://*.discordsays.com",
        'Referrer-Policy': 'same-origin',
      };
      const ims = req.headers['if-modified-since'];
      if (ims) {
        const imsMs = Date.parse(ims);
        const mtimeSecMs = Math.floor(stat.mtimeMs / 1000) * 1000;
        if (!Number.isNaN(imsMs) && imsMs >= mtimeSecMs) { res.writeHead(304, headers); return res.end(); }
      }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not Found'); }
        let body = data;
        const compressible = type.startsWith('text/');
        const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
        if (wantsGzip && compressible && data.length >= 1024) {
          body = zlib.gzipSync(data);
          headers['Content-Encoding'] = 'gzip';
          headers['Vary'] = 'Accept-Encoding';
        }
        headers['Content-Length'] = body.length;
        res.writeHead(200, headers);
        if (req.method === 'HEAD') return res.end();
        return res.end(body);
      });
    });
  } catch (e) {
    console.error(e);
    sendJSON(res, 500, { error: 'サーバーエラー' });
  }
});

// Periodic sweep: games progress even if nobody is polling right now.
const timeoutSweep = setInterval(sweepTimeouts, TIMEOUT_SWEEP_MS);
if (timeoutSweep.unref) timeoutSweep.unref();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Web Mahjong server listening on http://localhost:${PORT}`);
    console.log(`Timeouts: pending=${PENDING_TIMEOUT_MS}ms, turn=${TURN_TIMEOUT_MS}ms, away=${AWAY_AFTER_MS}ms`);
  });
  // Account system (PHASE 2.4-A): opt-in via ACCOUNT_ENABLED=1 plus Turso
  // env vars. init() is async, never rejects, and performs no I/O at all
  // unless explicitly enabled — game serving does not depend on it.
  try {
    accountDb.init().catch(() => {});
  } catch (e) {
    console.log('account system: unavailable (init)');
  }
}

// Testability only: lets unit tests require() the scoring logic without
// starting the HTTP server. No runtime behavior changes.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { evaluateHand, isWinningCounts, canWinWith, countsOf, decomposeClosed, rooms, createRoom, startGame, endHand, resolveWinFx };
}
