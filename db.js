'use strict';
/*
 * db.js — Turso (libSQL) account-store access layer for NEXUS MAHJONG.
 *
 * PHASE 2.4-A / A1. Design rules (fixed by the approved spec):
 *  - Opt-in only: the DB layer is enabled iff ACCOUNT_ENABLED === '1' AND both
 *    TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are present. In every other case
 *    this module performs ZERO network I/O.
 *  - Secrets (database URL / auth token) are never logged and never embedded
 *    in thrown errors. Errors carry only a coarse category and, for HTTP
 *    failures, the status code.
 *  - Game logic stays in server.js and never depends on this module: every
 *    failure here degrades to "account system unavailable", never to a
 *    stopped game.
 *  - SQL is always sent with bound parameters; no string-built values.
 *
 * The module is require()-safe: importing it performs no I/O. Call init()
 * at boot; it is fully asynchronous, never rejects, and retries a failed
 * boot a bounded number of times (A1.1). recordMatch() returns an
 * authoritative failure classification (category / retryable / park) that
 * consumers must use as-is.
 */

const crypto = require('crypto');

const FETCH_TIMEOUT_MS = 5000;      // hard cap per HTTP request (incl. body read)
const TX_DEADLINE_MS = 4000;        // client-side deadline inside the 5s server tx window
const BREAKER_THRESHOLD = 3;        // consecutive failures before the breaker opens
const BREAKER_COOLDOWN_MS = 60000;  // how long the breaker stays open
const RETRY_MIN_INTERVAL_MS = 60000; // minimum gap between init attempts
const AUTO_RETRY_DELAYS_MS = [60000, 120000, 240000, 480000, 960000]; // at most 5 auto retries

// Account / session constants (PHASE 2.4-A2).
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // sessions live 30 days
const SESSION_CACHE_TTL_MS = 60000;              // verification cache cap
const SESSION_CACHE_MAX = 500;                   // bounded cache size
const PLAYER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // excludes 0/1/I/L/O
const PLAYER_CODE_MAX_ATTEMPTS = 3;              // bounded regeneration on collision

// SQL errors that cannot heal by retrying the same statement or payload.
// Server messages are matched internally for classification only; they are
// never logged and never included in return values.
const PERMANENT_SQL_PATTERNS = [
  /syntax error/i, /unrecognized token/i, /no such table/i, /no such column/i,
  /no such function/i, /unique constraint failed/i, /constraint failed/i,
  /datatype mismatch/i,
];
function isPermanentSqlError(message) {
  if (!message) return false;
  return PERMANENT_SQL_PATTERNS.some(p => p.test(message));
}

class DbError extends Error {
  constructor(category, status) {
    super('db ' + category + (status ? ' (http ' + status + ')' : ''));
    this.name = 'DbError';
    this.category = category; // 'config' | 'http' | 'timeout' | 'network' | 'protocol' | 'breaker' | 'sql'
    this.status = status || null;
  }
}

function normalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let u = raw.trim();
  if (u.startsWith('libsql://')) u = 'https://' + u.slice('libsql://'.length);
  else if (u.startsWith('turso://')) u = 'https://' + u.slice('turso://'.length);
  u = u.replace(/\/+$/, '');
  if (!u.startsWith('https://')) return null;
  return u;
}

// Pure gate: no I/O, safe to call anywhere. Only the exact string '1' opts in.
function readConfig(env) {
  const urlRaw = env.TURSO_DATABASE_URL;
  const token = env.TURSO_AUTH_TOKEN;
  if (env.ACCOUNT_ENABLED !== '1') {
    return { enabled: false, reason: env.ACCOUNT_ENABLED === undefined ? 'not-opted-in' : 'switch-off' };
  }
  if (!urlRaw || !token) return { enabled: false, reason: 'missing-vars' };
  const url = normalizeUrl(urlRaw);
  if (!url) return { enabled: false, reason: 'bad-url' };
  return { enabled: true, reason: 'ok', url, token };
}

function argOf(v) {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new DbError('protocol');
    return Number.isInteger(v)
      ? { type: 'integer', value: String(v) }
      : { type: 'float', value: v };
  }
  if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
  return { type: 'text', value: String(v) };
}

function valueOf(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return Number(cell.value);
  if (cell.type === 'float') return Number(cell.value);
  if (cell.type === 'blob') return null; // blobs are not used by this layer
  return cell.value;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (
     id TEXT PRIMARY KEY,
     player_code TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     username TEXT UNIQUE,
     password_hash TEXT,
     is_guest INTEGER NOT NULL DEFAULT 1,
     is_admin INTEGER NOT NULL DEFAULT 0,
     last_seen_at INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     account_id TEXT NOT NULL,
     expires_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id)`,
  `CREATE TABLE IF NOT EXISTS stats (
     account_id TEXT PRIMARY KEY,
     games INTEGER NOT NULL DEFAULT 0,
     hands INTEGER NOT NULL DEFAULT 0,
     agari INTEGER NOT NULL DEFAULT 0,
     ron_count INTEGER NOT NULL DEFAULT 0,
     tsumo_count INTEGER NOT NULL DEFAULT 0,
     first_count INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS match_records (
     match_id TEXT NOT NULL,
     account_id TEXT NOT NULL,
     seat INTEGER,
     final_score INTEGER,
     placement INTEGER,
     hands_played INTEGER NOT NULL DEFAULT 0,
     agari_count INTEGER NOT NULL DEFAULT 0,
     ron_count INTEGER NOT NULL DEFAULT 0,
     tsumo_count INTEGER NOT NULL DEFAULT 0,
     result_digest TEXT NOT NULL,
     counted INTEGER NOT NULL DEFAULT 0,
     ended_at INTEGER NOT NULL,
     PRIMARY KEY (match_id, account_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_match_records_account ON match_records(account_id, counted)`,
  `CREATE TABLE IF NOT EXISTS codes (
     code_hash TEXT PRIMARY KEY,
     perk_id TEXT NOT NULL,
     used_by TEXT,
     used_at INTEGER,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS account_perks (
     account_id TEXT NOT NULL,
     perk_id TEXT NOT NULL,
     granted_at INTEGER NOT NULL,
     PRIMARY KEY (account_id, perk_id)
   )`,
  `CREATE TABLE IF NOT EXISTS account_settings (
     account_id TEXT PRIMARY KEY,
     equipped_ron TEXT,
     equipped_tsumo TEXT,
     equipped_title TEXT,
     stat_ron INTEGER NOT NULL DEFAULT 0,
     stat_tsumo INTEGER NOT NULL DEFAULT 0,
     stat_yakuman INTEGER NOT NULL DEFAULT 0,
     stat_riichi INTEGER NOT NULL DEFAULT 0,
     stat_ippatsu INTEGER NOT NULL DEFAULT 0,
     gacha_pity INTEGER NOT NULL DEFAULT 0,
     gacha_tickets INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS account_title_overrides (
     account_id TEXT NOT NULL,
     title_id TEXT NOT NULL,
     mode TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (account_id, title_id)
   )`,
  `CREATE TABLE IF NOT EXISTS friends (
     account_id TEXT NOT NULL,
     friend_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (account_id, friend_id)
   )`,
  `CREATE TABLE IF NOT EXISTS friend_requests (
     from_id TEXT NOT NULL,
     to_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (from_id, to_id)
   )`,
  `CREATE TABLE IF NOT EXISTS mail_messages (
     id TEXT PRIMARY KEY, mail_type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
     rewards_json TEXT NOT NULL DEFAULT '[]', expires_at INTEGER, created_at INTEGER NOT NULL,
     idempotency_key TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS mail_recipients (
     mail_id TEXT NOT NULL, account_id TEXT NOT NULL, read_at INTEGER, claimed_at INTEGER,
     PRIMARY KEY (mail_id, account_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_mail_recipients_account ON mail_recipients(account_id, mail_id)`,
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY,
     boots INTEGER NOT NULL DEFAULT 0,
     last_boot_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS gacha_machines (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
     visible INTEGER NOT NULL DEFAULT 1, theme TEXT NOT NULL DEFAULT 'violet',
     pool TEXT NOT NULL DEFAULT '[]', pickup TEXT, created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS account_gacha_state (
     account_id TEXT NOT NULL, machine_id TEXT NOT NULL, pity INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (account_id, machine_id)
   )`,
  `CREATE TABLE IF NOT EXISTS daily_missions (
     account_id TEXT NOT NULL, day TEXT NOT NULL, mission_id TEXT NOT NULL,
     progress INTEGER NOT NULL DEFAULT 0, claimed INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (account_id, day, mission_id)
   )`,
];

function sha256Hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

/*
 * Special-effect perk catalog (A5). The single source of truth for
 * perk ids, their slot type and display names. Ids are immutable once
 * issued: codes and account_perks rows reference them. 'default' is
 * NOT a perk — it is the absence of an equipped perk (NULL).
 */
const PERK_CATALOG = [
  { id: 'ron_lightning', type: 'ron', name: 'ライトニング', rarity: 'SR' },
  { id: 'ron_issen', type: 'ron', name: '一閃', rarity: 'SSR' },
  { id: 'ron_meteor', type: 'ron', name: 'メテオ', rarity: 'SR' },
  { id: 'ron_sakura', type: 'ron', name: 'サクラ', rarity: 'N' },
  { id: 'ron_wave', type: 'ron', name: 'ビッグウェーブ', rarity: 'R' },
  { id: 'ron_eclipse', type: 'ron', name: 'エクリプス', rarity: 'SSR' },
  { id: 'tsumo_moon', type: 'tsumo', name: 'ムーンライト', rarity: 'R' },
  { id: 'tsumo_nexus', type: 'tsumo', name: 'ネクサス', rarity: 'SR' },
  { id: 'tsumo_rainbow', type: 'tsumo', name: 'レインボー', rarity: 'SR' },
  { id: 'tsumo_flame', type: 'tsumo', name: 'フレイム', rarity: 'R' },
  { id: 'tsumo_star', type: 'tsumo', name: 'シューティングスター', rarity: 'N' },
  { id: 'tsumo_snow', type: 'tsumo', name: 'スノー', rarity: 'N' },
  { id: 'tsumo_gold', type: 'tsumo', name: 'ゴールデン', rarity: 'R' },
  { id: 'tsumo_forest', type: 'tsumo', name: 'フォレスト', rarity: 'N' },
  { id: 'ron_aurora', type: 'ron', name: 'オーロラ', rarity: 'LR', limited: true },
  { id: 'tsumo_galaxy', type: 'tsumo', name: 'ギャラクシー', rarity: 'LR', limited: true },
];
const PERKS_BY_ID = new Map(PERK_CATALOG.map(p => [p.id, p]));

/*
 * Gacha-ticket code rewards. These ids live in codes.perk_id like
 * perk ids, but redeeming one adds gacha tickets instead of granting
 * a perk (no account_perks row, never equippable). Issued through
 * the same admin codes API as perk codes.
 */
const CODE_TICKET_REWARDS = {
  gacha_ticket_1: { id: 'gacha_ticket_1', name: 'ガチャチケット×1', tickets: 1 },
  gacha_ticket_10: { id: 'gacha_ticket_10', name: 'ガチャチケット×10', tickets: 10 },
};

function perkById(id) {
  return typeof id === 'string' ? PERKS_BY_ID.get(id) || null : null;
}

// Defensive read of stored equipment: only catalog ids whose type
// matches the slot survive; anything else (unknown id, wrong type,
// non-string) becomes null, i.e. the default effect.
function sanitizeEquipped(ron, tsumo) {
  const pick = (v, t) => { const p = perkById(v); return p && p.type === t ? p.id : null; };
  return { ron: pick(ron, 'ron'), tsumo: pick(tsumo, 'tsumo') };
}

/*
 * Title catalog (Locker). Titles are cosmetic labels shown next to a
 * player's name. Unlocks derive only from data the account already
 * owns: the default title is always available, one title per owned
 * special effect, and a collector title for owning all of them.
 * Ids are immutable once issued.
 */
const TITLE_CATALOG = [
  // Free titles: anyone can wear these from the start.
  { id: 'beginner', name: '初心者雀士', desc: '誰でも名乗れる、最初の称号', perk: null, group: 'フリー' },
  { id: 'regular', name: 'よりみちの常連', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'nightowl', name: '夜更かし雀士', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'chill', name: 'のんびり雀士', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'riichi_fan', name: 'リーチ好き', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'tsumo_fan', name: 'ツモ派', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'ron_fan', name: 'ロン派', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'dora_fan', name: 'ドラ好き', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'aka_killer', name: '赤5キラー', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'speedy', name: 'スピード雀士', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'careful', name: '慎重派', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'gambler', name: 'ギャンブラー', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  { id: 'lucky', name: 'ラッキー雀士', desc: '誰でも装備できます', perk: null, group: 'フリー' },
  // Achievement titles: unlocked by lifetime win counters (counted
  // from when the counters were introduced; earlier wins are unknown).
  { id: 'ron_1', name: '初ロン', stat: 'ron', n: 1, group: '実績：ロン' },
  { id: 'ron_5', name: 'ロン職人', stat: 'ron', n: 5, group: '実績：ロン' },
  { id: 'ron_10', name: 'ロンの達人', stat: 'ron', n: 10, group: '実績：ロン' },
  { id: 'ron_25', name: 'ロン王', stat: 'ron', n: 25, group: '実績：ロン' },
  { id: 'ron_50', name: 'ロン皇帝', stat: 'ron', n: 50, group: '実績：ロン' },
  { id: 'ron_100', name: '伝説のロン', stat: 'ron', n: 100, group: '実績：ロン' },
  { id: 'tsumo_1', name: '初ツモ', stat: 'tsumo', n: 1, group: '実績：ツモ' },
  { id: 'tsumo_5', name: 'ツモ職人', stat: 'tsumo', n: 5, group: '実績：ツモ' },
  { id: 'tsumo_10', name: 'ツモの達人', stat: 'tsumo', n: 10, group: '実績：ツモ' },
  { id: 'tsumo_25', name: 'ツモ王', stat: 'tsumo', n: 25, group: '実績：ツモ' },
  { id: 'tsumo_50', name: 'ツモ皇帝', stat: 'tsumo', n: 50, group: '実績：ツモ' },
  { id: 'tsumo_100', name: '伝説のツモ', stat: 'tsumo', n: 100, group: '実績：ツモ' },
  { id: 'win_10', name: '二桁勝利', stat: 'wins', n: 10, group: '実績：勝利数' },
  { id: 'win_30', name: '常勝雀士', stat: 'wins', n: 30, group: '実績：勝利数' },
  { id: 'win_75', name: '百戦錬磨', stat: 'wins', n: 75, group: '実績：勝利数' },
  { id: 'win_150', name: '不敗神話', stat: 'wins', n: 150, group: '実績：勝利数' },
  { id: 'yakuman_1', name: '役満を掴んだ者', stat: 'yakuman', n: 1, group: '実績：役満' },
  { id: 'yakuman_3', name: '役満ハンター', stat: 'yakuman', n: 3, group: '実績：役満' },
  { id: 'yakuman_5', name: '役満の申し子', stat: 'yakuman', n: 5, group: '実績：役満' },
  { id: 'yakuman_10', name: '役満王', stat: 'yakuman', n: 10, group: '実績：役満' },
  { id: 'riichi_5', name: 'リーチ職人', stat: 'riichi', n: 5, group: '実績：リーチ・一発' },
  { id: 'riichi_20', name: 'リーチの達人', stat: 'riichi', n: 20, group: '実績：リーチ・一発' },
  { id: 'riichi_50', name: 'リーチ王', stat: 'riichi', n: 50, group: '実績：リーチ・一発' },
  { id: 'ippatsu_1', name: '一発！', stat: 'ippatsu', n: 1, group: '実績：リーチ・一発' },
  { id: 'ippatsu_5', name: '一発職人', stat: 'ippatsu', n: 5, group: '実績：リーチ・一発' },
  { id: 'ippatsu_15', name: '一発の達人', stat: 'ippatsu', n: 15, group: '実績：リーチ・一発' },
  // One title per owned special effect.
  { id: 'lightning', name: '稲妻の使い手', desc: 'ロン演出「ライトニング」を所有', perk: 'ron_lightning', group: '演出' },
  { id: 'dragon', name: '一閃の使い手', desc: 'ロン演出「一閃」を所有', perk: 'ron_issen', group: '演出' },
  { id: 'meteor', name: '隕石の使者', desc: 'ロン演出「メテオ」を所有', perk: 'ron_meteor', group: '演出' },
  { id: 'sakura', name: '桜の舞い手', desc: 'ロン演出「サクラ」を所有', perk: 'ron_sakura', group: '演出' },
  { id: 'moon', name: '月夜の勝者', desc: 'ツモ演出「ムーンライト」を所有', perk: 'tsumo_moon', group: '演出' },
  { id: 'nexus', name: 'ネクサスの継承者', desc: 'ツモ演出「ネクサス」を所有', perk: 'tsumo_nexus', group: '演出' },
  { id: 'rainbow', name: '虹を渡る者', desc: 'ツモ演出「レインボー」を所有', perk: 'tsumo_rainbow', group: '演出' },
  { id: 'flame', name: '炎帝', desc: 'ツモ演出「フレイム」を所有', perk: 'tsumo_flame', group: '演出' },
  { id: 'wave', name: '波乗り雀士', desc: 'ロン演出「ビッグウェーブ」を所有', perk: 'ron_wave', group: '演出' },
  { id: 'eclipse', name: '日食の目撃者', desc: 'ロン演出「エクリプス」を所有', perk: 'ron_eclipse', group: '演出' },
  { id: 'star', name: '星に願いを', desc: 'ツモ演出「シューティングスター」を所有', perk: 'tsumo_star', group: '演出' },
  { id: 'snow', name: '雪国の勝者', desc: 'ツモ演出「スノー」を所有', perk: 'tsumo_snow', group: '演出' },
  { id: 'gold', name: '黄金の手', desc: 'ツモ演出「ゴールデン」を所有', perk: 'tsumo_gold', group: '演出' },
  { id: 'forest', name: '森の番人', desc: 'ツモ演出「フォレスト」を所有', perk: 'tsumo_forest', group: '演出' },
  // Collection milestones.
  { id: 'hunter', name: '演出ハンター', desc: '特別演出を1つ所有', perk: 'any1', group: '演出' },
  { id: 'mania', name: '演出マニア', desc: '特別演出を2つ所有', perk: 'any2', group: '演出' },
  { id: 'connoisseur', name: '演出の目利き', desc: '特別演出を3つ所有', perk: 'any3', group: '演出' },
  { id: 'collector', name: '演出コレクター', desc: '特別演出をすべて所有', perk: 'all', group: '演出' },
  // Slot completions.
  { id: 'ron_master', name: 'ロンの求道者', desc: 'ロン演出をすべて所有', perk: 'ron_both', group: '演出' },
  { id: 'tsumo_master', name: 'ツモの求道者', desc: 'ツモ演出をすべて所有', perk: 'tsumo_both', group: '演出' },
  // Admin only (the server passes the admin flag in).
  { id: 'admin', name: '管理者', desc: '管理者だけの称号', perk: 'admin', group: 'その他' },
];
const STAT_KEYS = ['ron', 'tsumo', 'yakuman', 'riichi', 'ippatsu'];
const STAT_LABELS = { ron: 'ロン', tsumo: 'ツモ', wins: '和了', yakuman: '役満', riichi: 'リーチ和了', ippatsu: '一発' };
function emptyStats() { return { ron: 0, tsumo: 0, yakuman: 0, riichi: 0, ippatsu: 0, wins: 0 }; }
function statsFromRow(row) {
  const s = emptyStats();
  if (row) { s.ron = row[0] || 0; s.tsumo = row[1] || 0; s.yakuman = row[2] || 0; s.riichi = row[3] || 0; s.ippatsu = row[4] || 0; }
  s.wins = s.ron + s.tsumo;
  return s;
}
function titleDesc(t) {
  if (t.stat) return `${STAT_LABELS[t.stat]}${t.n}回`;
  return t.desc || '';
}
const TITLES_BY_ID = new Map(TITLE_CATALOG.map(t => [t.id, t]));

function titleById(id) {
  return typeof id === 'string' ? TITLES_BY_ID.get(id) || null : null;
}

function sanitizeTitle(v) {
  const t = titleById(v);
  return t ? t.id : null;
}

function titleUnlocked(title, ctx) {
  if (!title) return false;
  const ownedPerkIds = (ctx && ctx.owned) || new Set();
  const stats = (ctx && ctx.stats) || emptyStats();
  if (title.stat) return (stats[title.stat] || 0) >= title.n;
  if (!title.perk) return true;
  if (title.perk === 'admin') return !!(ctx && ctx.admin);
  if (title.perk === 'all') return PERK_CATALOG.every(p => ownedPerkIds.has(p.id));
  if (title.perk === 'ron_both') return PERK_CATALOG.filter(p => p.type === 'ron').every(p => ownedPerkIds.has(p.id));
  if (title.perk === 'tsumo_both') return PERK_CATALOG.filter(p => p.type === 'tsumo').every(p => ownedPerkIds.has(p.id));
  const m = /^any([1-9])$/.exec(title.perk);
  if (m) return ownedPerkIds.size >= Number(m[1]);
  return ownedPerkIds.has(title.perk);
}

function generatePlayerCode() {
  let out = '';
  for (let i = 0; i < 8; i++) out += PLAYER_CODE_ALPHABET[crypto.randomInt(PLAYER_CODE_ALPHABET.length)];
  return out;
}

// Display-name rules (A2): trimmed, inner whitespace collapsed to single
// spaces, 1-16 Unicode code points, no control characters, and no words
// that impersonate staff/official accounts or are otherwise banned.
// Returns { ok:true, name } or { ok:false, code }.
const NG_NAME_WORDS = [
  'admin', 'root', 'system', 'official', 'support', 'moderator',
  '運営', '管理者', '公式', 'サポート', 'オフィシャル',
];
function validatePlayerName(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'not-a-string' };
  for (const ch of raw) { const cp = ch.codePointAt(0); if ((cp < 0x20 && ch !== '\t' && ch !== '\n' && ch !== '\r') || cp === 0x7F) return { ok: false, code: 'control-chars' }; }
  const name = raw.trim().replace(/\s+/g, ' ');
  const len = [...name].length;
  if (len === 0) return { ok: false, code: 'empty' };
  if (len > 16) return { ok: false, code: 'too-long' };
  const lower = name.toLowerCase();
  if (NG_NAME_WORDS.some(w => lower.includes(w))) return { ok: false, code: 'ng-word' };
  return { ok: true, name };
}

// Canonical digest of a match-recording payload. Any change to a recorded
// result changes the digest, so a foreign result can never be merged under
// an existing match_id. The 'v1' prefix versions the format.
function matchDigest(payload) {
  const rows = payload.rows
    .map(r => [r.accountId, r.seat, r.finalScore, r.placement, r.handsPlayed, r.agariCount, r.ronCount, r.tsumoCount])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return crypto.createHash('sha256').update(JSON.stringify({ v: 1, matchId: payload.matchId, rows })).digest('hex');
}

function createDb(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const now = opts.now || (() => Date.now());
  const log = opts.log || ((msg) => console.log(msg));
  const fetchTimeoutMs = opts.fetchTimeoutMs || FETCH_TIMEOUT_MS;
  const timers = opts.timers || { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
  const config = readConfig(env);

  const state = {
    mode: 'idle', // 'idle' | 'disabled' | 'ok' | 'down'
    failures: 0,
    openUntil: 0,
    inFlight: null,      // shared promise while a boot attempt is running
    lastAttemptAt: 0,    // timestamp of the last boot attempt
    attempts: 0,         // total boot attempts
    autoRetriesUsed: 0,  // auto retries consumed from AUTO_RETRY_DELAYS_MS
    retryTimer: null,    // pending auto-retry timer handle
    nextRetryAt: 0,      // when the pending auto retry fires (0 = none)
    disabledLogged: false,
  };

  // Session verification cache (A2). SINGLE-INSTANCE design: this cache
  // lives in one process only and is never shared. Entries map
  // token_hash -> { account, expiresAt, cachedUntil }. Logout and
  // session-rotation paths (later phases) must invalidate explicitly via
  // cacheInvalidateAccount / cacheInvalidateToken; a name change updates
  // cached copies in place (see updateAccountName).
  const sessionCache = new Map();
  function cacheGet(tokenHash) {
    const e = sessionCache.get(tokenHash);
    if (!e) return null;
    if (e.cachedUntil <= now() || e.expiresAt <= now()) { sessionCache.delete(tokenHash); return null; }
    return e.account;
  }
  function cachePut(tokenHash, account, expiresAt) {
    if (!sessionCache.has(tokenHash) && sessionCache.size >= SESSION_CACHE_MAX) {
      const oldest = sessionCache.keys().next().value;
      if (oldest !== undefined) sessionCache.delete(oldest);
    }
    sessionCache.set(tokenHash, { account, expiresAt, cachedUntil: Math.min(now() + SESSION_CACHE_TTL_MS, expiresAt) });
  }
  function cacheInvalidateToken(tokenHash) { sessionCache.delete(tokenHash); }
  function cacheInvalidateAccount(accountId) {
    for (const [k, e] of sessionCache) if (e.account.id === accountId) sessionCache.delete(k);
  }

  function breakerOpen() {
    return state.failures >= BREAKER_THRESHOLD && now() < state.openUntil;
  }
  function noteSuccess() {
    state.failures = 0;
    state.openUntil = 0;
  }
  function noteFailure() {
    state.failures += 1;
    if (state.failures >= BREAKER_THRESHOLD) state.openUntil = now() + BREAKER_COOLDOWN_MS;
  }

  // One POST to /v2/pipeline. Returns { baton, baseUrl, results } where each
  // result is { ok:true, cols, rows, affected } or { ok:false }.
  async function pipeline(requests, baton, baseUrl) {
    if (!config.enabled) throw new DbError('config');
    if (!fetchImpl) throw new DbError('config');
    if (breakerOpen()) throw new DbError('breaker');
    const endpoint = (baseUrl || config.url) + '/v2/pipeline';
    const body = { requests };
    if (baton) body.baton = baton;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), fetchTimeoutMs);
    let data;
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res || !res.ok) {
        noteFailure();
        throw new DbError('http', res ? res.status : null);
      }
      try {
        data = await res.json();
      } catch (e) {
        noteFailure();
        throw new DbError(e && e.name === 'AbortError' ? 'timeout' : 'protocol');
      }
    } catch (e) {
      if (e instanceof DbError) throw e;
      noteFailure();
      throw new DbError(e && e.name === 'AbortError' ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
    noteSuccess();
    const results = (data.results || []).map(r => {
      if (r && r.type === 'ok' && r.response && r.response.type === 'execute') {
        const result = r.response.result || {};
        return {
          ok: true,
          cols: (result.cols || []).map(c => c.name),
          rows: (result.rows || []).map(row => row.map(valueOf)),
          affected: result.affected_row_count || 0,
        };
      }
      if (r && r.type === 'ok' && r.response && r.response.type === 'close') return { ok: true, close: true };
      // Error entry: keep the server message for internal classification
      // only (see PERMANENT_SQL_PATTERNS). It is never logged or returned.
      return { ok: false, errorMessage: r && r.error && r.error.message ? String(r.error.message).slice(0, 200) : null };
    });
    return { baton: data.baton || null, baseUrl: data.base_url || null, results };
  }

  function execRequest(sql, args) {
    return { type: 'execute', stmt: { sql, args: (args || []).map(argOf) } };
  }

  // Single-statement autocommit execution.
  async function exec(sql, args) {
    const out = await pipeline([execRequest(sql, args), { type: 'close' }]);
    const r = out.results[0];
    if (!r || !r.ok) throw new DbError('sql');
    return r;
  }
  // Runs several statements in one HTTP round trip (10-pull writes).
  async function execBatch(statements) {
    const out = await pipeline([...statements.map(([sql, args]) => execRequest(sql, args)), { type: 'close' }]);
    for (let i = 0; i < statements.length; i++) {
      const r = out.results[i];
      if (!r || !r.ok) throw new DbError('sql');
    }
    return out.results.slice(0, statements.length);
  }

  /*
   * Three-request baton transaction:
   *   A: BEGIN IMMEDIATE alone; the transaction must be confirmed open
   *      (and a baton issued) before any real statement is sent, so a failed
   *      BEGIN can never leak later statements into autocommit.
   *   B: the body statements, all inside the transaction.
   *   verify(results) decides commit vs rollback from the step results.
   *   C: COMMIT or ROLLBACK, then close.
   * Outcomes: { outcome: 'committed'|'failed'|'unknown', ... } — 'unknown'
   * means the commit may or may not have landed; callers must resolve it by
   * re-running an idempotent operation, never by assuming success.
   */
  async function runTransaction(steps, verify) {
    // The server's 5s transaction window starts when BEGIN executes, so the
    // client deadline is measured from just before the BEGIN request.
    const startedAt = now();
    let a;
    try {
      a = await pipeline([execRequest('BEGIN IMMEDIATE')]);
    } catch (e) {
      return { outcome: 'failed', stage: 'begin', category: e.category || 'network', status: e.status || null };
    }
    if (!a.results[0] || !a.results[0].ok) return { outcome: 'failed', stage: 'begin', category: 'sql', errorMessage: a.results[0] ? a.results[0].errorMessage || null : null };
    if (!a.baton) return { outcome: 'failed', stage: 'begin', category: 'protocol' };
    const baseUrl = a.baseUrl || null;

    let b;
    try {
      b = await pipeline(steps.map(s => execRequest(s.sql, s.args)), a.baton, baseUrl);
    } catch (e) {
      // Response lost: the baton we hold is stale if the request did arrive.
      // Never reuse it and never attempt COMMIT; the server rolls the
      // transaction back when its window expires.
      return { outcome: 'unknown', stage: 'body', category: e.category || 'network', status: e.status || null };
    }
    if (!b.baton) {
      // The stream was closed server-side, which rolls back the transaction.
      return { outcome: 'failed', stage: 'body', category: 'protocol' };
    }

    let decision;
    try {
      decision = verify(b.results) || { action: 'rollback', outcome: 'failed', why: 'verify-empty' };
    } catch (e) {
      decision = { action: 'rollback', outcome: 'failed', why: 'verify-threw' };
    }

    if (decision.action === 'commit' && now() - startedAt > TX_DEADLINE_MS) {
      // Too close to the server-side 5s window: do not race a COMMIT against
      // expiry. Best-effort close (rolls back); the outcome stays unknown
      // and must be resolved by an idempotent retry.
      try { await pipeline([{ type: 'close' }], b.baton, b.baseUrl || baseUrl); } catch (e) { /* ignored */ }
      return { outcome: 'unknown', stage: 'deadline', classification: decision.classification || null };
    }

    const finalSql = decision.action === 'commit' ? 'COMMIT' : 'ROLLBACK';
    let c;
    try {
      c = await pipeline([execRequest(finalSql), { type: 'close' }], b.baton, b.baseUrl || baseUrl);
    } catch (e) {
      if (decision.action === 'commit') return { outcome: 'unknown', stage: 'commit', category: e.category || 'network', status: e.status || null };
      // A lost ROLLBACK request still ends uncommitted: only an explicit
      // COMMIT can commit, and none was sent. The open transaction expires
      // server-side and is rolled back. The verify verdict (classification
      // and detail) is preserved so a transport failure cannot soften a
      // park verdict into a retry; txUncertain separately records that the
      // rollback itself was never confirmed.
      return { outcome: 'failed', stage: 'rollback', category: e.category || 'network', status: e.status || null, classification: decision.classification || null, detail: decision.detail || null, rolledBack: false, txUncertain: true };
    }
    const finalRes = c.results[0];
    if (decision.action === 'commit') {
      if (finalRes && finalRes.ok) {
        return { outcome: 'committed', classification: decision.classification || 'ok', detail: decision.detail || null };
      }
      // COMMIT itself errored (e.g. busy at commit time). The close in the
      // same request rolls back anything still open.
      return { outcome: 'failed', stage: 'commit', category: 'sql' };
    }
    // Rollback path: an error result here usually means SQLite already
    // auto-rolled the transaction back ("no transaction is active"), which
    // is the same end state. Either way nothing was committed by us.
    return { outcome: 'failed', stage: 'rollback', why: decision.why || 'verify', classification: decision.classification || null, detail: decision.detail || null, rolledBack: true };
  }

  /*
   * Record one finished match (match_records + stats + counted) atomically.
   * payload: { matchId, endedAt, rows: [{ accountId, seat, finalScore,
   *   placement, handsPlayed, agariCount, ronCount, tsumoCount }] }
   * The payload is treated as an immutable snapshot; nothing is re-read
   * from live game state here.
   * Returns { outcome, classification, park, category, retryable, detail,
   * txUncertain }. classification is 'recorded' | 'duplicate' | 'completed'
   * | 'abnormal' | 'data' | 'sql' | 'sql-permanent' | null. For failures,
   * the triple (category, retryable, park) is the authoritative verdict for
   * retry queues: retryable=true means the entry may be re-sent (always
   * under the same match_id), and park=true means it must stop
   * auto-retrying pending investigation. txUncertain=true on a failure
   * means the rollback itself was not confirmed (the transaction still
   * ends uncommitted); the classification stands independently of it.
   */
  async function recordMatch(payload) {
    if (!config.enabled) return { outcome: 'unavailable', classification: null, park: false, category: 'unavailable', retryable: true };
    const rows = payload.rows || [];
    const n = rows.length;
    // A match with no account-holding players has nothing to record; that is
    // a normal skip, not a failure.
    if (n === 0) return { outcome: 'skipped', classification: null, park: false, category: null, retryable: false };
    const digest = matchDigest(payload);
    const placeholders = rows.map(() => '(?,?,?,?,?,?,?,?,?,?,0,?)').join(',');
    const insertArgs = [];
    for (const r of rows) {
      insertArgs.push(payload.matchId, r.accountId, r.seat, r.finalScore, r.placement,
        r.handsPlayed, r.agariCount, r.ronCount, r.tsumoCount, digest, payload.endedAt);
    }
    const consistencySql = rows.map(() =>
      'SELECT ? AS account_id, (SELECT games FROM stats WHERE account_id = ?) AS sg, ' +
      '(SELECT COUNT(*) FROM match_records WHERE account_id = ? AND counted = 1) AS rc'
    ).join(' UNION ALL ');
    const consistencyArgs = [];
    for (const r of rows) consistencyArgs.push(r.accountId, r.accountId, r.accountId);

    const steps = [
      { sql: `INSERT INTO match_records (match_id, account_id, seat, final_score, placement, hands_played, agari_count, ron_count, tsumo_count, result_digest, counted, ended_at) VALUES ${placeholders} ON CONFLICT(match_id, account_id) DO NOTHING`, args: insertArgs },
      { sql: 'SELECT (SELECT COUNT(*) FROM match_records WHERE match_id = ?), (SELECT COUNT(*) FROM match_records WHERE match_id = ? AND counted = 0), (SELECT COUNT(*) FROM match_records WHERE match_id = ? AND result_digest <> ?)', args: [payload.matchId, payload.matchId, payload.matchId, digest] },
      { sql: `INSERT INTO stats (account_id, games, hands, agari, ron_count, tsumo_count, first_count, updated_at)
              SELECT account_id, COUNT(*), COALESCE(SUM(hands_played),0), COALESCE(SUM(agari_count),0), COALESCE(SUM(ron_count),0), COALESCE(SUM(tsumo_count),0), COALESCE(SUM(CASE WHEN placement = 1 THEN 1 ELSE 0 END),0), ?
              FROM match_records WHERE match_id = ? AND counted = 0 GROUP BY account_id
              ON CONFLICT(account_id) DO UPDATE SET
                games = stats.games + excluded.games,
                hands = stats.hands + excluded.hands,
                agari = stats.agari + excluded.agari,
                ron_count = stats.ron_count + excluded.ron_count,
                tsumo_count = stats.tsumo_count + excluded.tsumo_count,
                first_count = stats.first_count + excluded.first_count,
                updated_at = excluded.updated_at`, args: [payload.endedAt, payload.matchId] },
      { sql: 'UPDATE match_records SET counted = 1 WHERE match_id = ? AND counted = 0', args: [payload.matchId] },
      { sql: consistencySql, args: consistencyArgs },
    ];

    const verify = (results) => {
      const bad = results.find(r => !r || !r.ok);
      if (bad) {
        const permanent = isPermanentSqlError(bad.errorMessage);
        return { action: 'rollback', outcome: 'failed', why: 'step-error', classification: permanent ? 'sql-permanent' : 'sql', detail: { sqlPermanent: permanent } };
      }
      const i = results[0].affected;
      const [t, u, digestMismatch] = results[1].rows[0] || [null, null, null];
      const c = results[3].affected;
      const consistencyOk = results[4].rows.length === n && results[4].rows.every(row => row[1] !== null && row[1] === row[2]);
      const detail = { i, t, u, c, digestMismatch };
      if (digestMismatch > 0) return { action: 'rollback', outcome: 'failed', classification: 'abnormal', detail };
      if (t !== n) return { action: 'rollback', outcome: 'failed', classification: 'abnormal', detail };
      if (c !== u) return { action: 'rollback', outcome: 'failed', classification: 'data', detail };
      if (!consistencyOk) return { action: 'rollback', outcome: 'failed', classification: 'abnormal', detail };
      let classification = 'completed';
      if (i === n && u === n) classification = 'recorded';
      else if (i === 0 && u === 0) classification = 'duplicate';
      return { action: 'commit', classification, detail };
    };

    const res = await runTransaction(steps, verify);
    // The category/retryable/park triple below is the authoritative failure
    // classification: consumers (the A4 retry queue) must use it as-is and
    // never re-derive their own judgment from raw errors.
    if (res.outcome === 'committed') {
      return { outcome: 'committed', classification: res.classification, park: false, category: null, retryable: false, detail: res.detail };
    }
    if (res.outcome === 'unknown') {
      return { outcome: 'unknown', classification: null, park: false, category: 'unknown', retryable: true, detail: res.detail || null };
    }
    const detail = res.detail || null;
    const txUncertain = res.txUncertain === true;
    switch (res.classification) {
      case 'abnormal':
        return { outcome: 'failed', classification: 'abnormal', park: true, category: 'abnormal', retryable: false, detail, txUncertain };
      case 'data':
        return { outcome: 'failed', classification: 'data', park: true, category: 'data', retryable: false, detail, txUncertain };
      case 'sql-permanent':
        return { outcome: 'failed', classification: 'sql-permanent', park: true, category: 'sql-permanent', retryable: false, detail, txUncertain };
      case 'sql':
        return { outcome: 'failed', classification: 'sql', park: false, category: 'sql', retryable: true, detail, txUncertain };
    }
    if (res.stage === 'begin' || res.stage === 'body') {
      if (res.category === 'breaker') {
        return { outcome: 'failed', classification: null, park: false, category: 'unavailable', retryable: true, detail, txUncertain };
      }
      if (res.category === 'http') {
        const permanent = !!(res.status && res.status >= 400 && res.status < 500);
        return { outcome: 'failed', classification: null, park: permanent, category: 'http', retryable: !permanent, detail, txUncertain };
      }
      if (res.category === 'sql') {
        const permanent = isPermanentSqlError(res.errorMessage);
        return { outcome: 'failed', classification: null, park: permanent, category: permanent ? 'sql-permanent' : 'sql', retryable: !permanent, detail, txUncertain };
      }
      return { outcome: 'failed', classification: null, park: false, category: 'transient', retryable: true, detail, txUncertain };
    }
    if (res.stage === 'commit') {
      return { outcome: 'failed', classification: null, park: false, category: 'transient', retryable: true, detail, txUncertain };
    }
    // Rollback decided without a classification (verify produced no verdict).
    return { outcome: 'failed', classification: null, park: false, category: 'sql', retryable: true, detail, txUncertain };
  }

  /*
   * Create a guest account and its first session atomically (A2). The
   * accounts INSERT and the sessions INSERT run in ONE transaction and
   * are both verified before COMMIT; any failure rolls both back, so a
   * guest can never exist without its session (or vice versa).
   * Returns { ok:true, account, token, nameDefaulted } — token is the
   * plaintext session token, returned ONLY so the caller can set it as
   * an HttpOnly cookie. It is never logged and never stored; the DB
   * holds its SHA-256 hash.
   * Failures: { ok:false, category } with category 'disabled' |
   * 'unavailable' | 'unknown' | 'conflict' (player_code regeneration
   * exhausted) | 'sql-permanent' (a permanent SQL failure that is not
   * a collision). A player_code collision is regenerated with a fresh
   * code, at most PLAYER_CODE_MAX_ATTEMPTS times in total.
   */
  async function createGuestAccount(rawName) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const v = validatePlayerName(typeof rawName === 'string' && rawName ? rawName : 'プレイヤー');
    const name = v.ok ? v.name : 'プレイヤー';
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(token);
    const ts = now();
    const expiresAt = ts + SESSION_TTL_MS;
    for (let attempt = 0; attempt < PLAYER_CODE_MAX_ATTEMPTS; attempt++) {
      const accountId = crypto.randomUUID();
      const playerCode = generatePlayerCode();
      const steps = [
        { sql: 'INSERT INTO accounts (id, player_code, name, username, password_hash, is_guest, created_at) VALUES (?,?,?,NULL,NULL,1,?)', args: [accountId, playerCode, name, ts] },
        { sql: 'INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?,?,?,?)', args: [tokenHash, accountId, expiresAt, ts] },
        { sql: 'SELECT (SELECT COUNT(*) FROM accounts WHERE id = ?), (SELECT COUNT(*) FROM sessions WHERE token_hash = ?)', args: [accountId, tokenHash] },
      ];
      const verify = (results) => {
        const bad = results.find(r => !r || !r.ok);
        if (bad) {
          return { action: 'rollback', outcome: 'failed', why: 'step-error', classification: isPermanentSqlError(bad.errorMessage) ? 'sql-permanent' : 'sql' };
        }
        const row = results[2].rows[0] || [0, 0];
        if (row[0] === 1 && row[1] === 1) return { action: 'commit', classification: 'guest-created' };
        return { action: 'rollback', outcome: 'failed', why: 'verify-counts' };
      };
      const res = await runTransaction(steps, verify);
      if (res.outcome === 'committed') {
        const account = { id: accountId, playerCode, name, isGuest: true, username: null, equipped: { ron: null, tsumo: null }, title: null, isAdmin: false };
        cachePut(tokenHash, account, expiresAt);
        // nameDefaulted tells the caller the requested display name was
        // rejected by validation and the default name was used instead,
        // so the UI can say so instead of silently diverging.
        return { ok: true, account, token, nameDefaulted: !v.ok };
      }
      if (res.outcome === 'unknown') return { ok: false, category: 'unknown' };
      const mayBeCollision = res.classification === 'sql-permanent' || res.why === 'step-error' ||
        (res.stage === 'begin' && res.category === 'sql' && isPermanentSqlError(res.errorMessage));
      if (mayBeCollision) {
        // Distinguish a player_code collision (regenerate and retry) from
        // a real permanent failure, with one read-only probe.
        let collision = false;
        try {
          const probe = await exec('SELECT COUNT(*) FROM accounts WHERE player_code = ?', [playerCode]);
          collision = !!(probe.rows[0] && probe.rows[0][0] > 0);
        } catch (e) {
          return { ok: false, category: 'unavailable' };
        }
        if (collision) continue;
        // Not a collision: report the permanent SQL failure as what it
        // is. 'conflict' is reserved for exhausting the regeneration
        // attempts below, where a collision is the proven cause.
        if (res.classification === 'sql-permanent') return { ok: false, category: 'sql-permanent' };
      }
      return { ok: false, category: 'unavailable' };
    }
    return { ok: false, category: 'conflict' };
  }

  /*
   * Resolve a plaintext session token to its account (A2). Returns
   * { ok:true, account } or { ok:false, reason } with reason 'none' |
   * 'invalid' | 'expired' | 'disabled' | 'unavailable'. A DB failure is
   * NEVER reported as a successful authentication. The token itself is
   * only ever hashed here; the plaintext is not stored or logged.
   */
  async function getAccountBySession(token) {
    if (typeof token !== 'string' || !token || token.length > 200) return { ok: false, reason: 'none' };
    const tokenHash = sha256Hex(token);
    const cached = cacheGet(tokenHash);
    if (cached) return { ok: true, account: cached };
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    let r;
    try {
      r = await exec('SELECT a.id, a.player_code, a.name, a.is_guest, a.username, s.expires_at, st.equipped_ron, st.equipped_tsumo, st.equipped_title, a.is_admin FROM sessions s JOIN accounts a ON a.id = s.account_id LEFT JOIN account_settings st ON st.account_id = a.id WHERE s.token_hash = ?', [tokenHash]);
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
    if (!r.rows.length) return { ok: false, reason: 'invalid' };
    const row = r.rows[0];
    const expiresAt = row[5];
    if (expiresAt <= now()) {
      // Opportunistic cleanup of the expired row; failure is harmless.
      exec('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]).catch(() => {});
      return { ok: false, reason: 'expired' };
    }
    // A missing account_settings row means both slots are default (A5).
    const account = { id: row[0], playerCode: row[1], name: row[2], isGuest: !!row[3], username: row[4] || null, equipped: sanitizeEquipped(row[6], row[7]), title: sanitizeTitle(row[8]), isAdmin: !!row[9] };
    cachePut(tokenHash, account, expiresAt);
    return { ok: true, account };
  }

  /*
   * Rename an account (A2). The name is validated here (server-side, the
   * route re-validates for its own error reporting) and the update is
   * verified by reading the stored value back before success is
   * returned. Returns { ok:true, name } or { ok:false, reason } with
   * reason 'invalid-name' (detail = validation code) | 'not-found' |
   * 'disabled' | 'unavailable'.
   */
  async function updateAccountName(accountId, rawName) {
    const v = validatePlayerName(rawName);
    if (!v.ok) return { ok: false, reason: 'invalid-name', detail: v.code };
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    let r;
    try {
      r = await exec('UPDATE accounts SET name = ? WHERE id = ?', [v.name, accountId]);
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
    if (r.affected !== 1) return { ok: false, reason: 'not-found' };
    let check;
    try {
      check = await exec('SELECT name FROM accounts WHERE id = ?', [accountId]);
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
    if (!check.rows.length || check.rows[0][0] !== v.name) return { ok: false, reason: 'unavailable', category: 'verify' };
    for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.name = v.name;
    return { ok: true, name: v.name };
  }

  /*
   * --- Formal account credentials (registration / login) --------------
   * The accounts table has always carried username (UNIQUE) and
   * password_hash columns; this is the first flow that sets them.
   * Registration upgrades the CALLER'S OWN guest row in place: the
   * account id never changes, so perks, titles, friends, stats and
   * gacha state — all keyed by account id — carry over untouched.
   *
   * Username rules: trimmed, 4-24 characters, ASCII letters / digits /
   * underscore only, and none of the display-name NG words (staff
   * impersonation). Uniqueness is CASE-INSENSITIVE: SQLite's UNIQUE on
   * the column is case-sensitive, so the duplicate check is done here
   * with LOWER() and the stored value keeps the case the user chose.
   *
   * Password rules: 8-72 characters, no control characters. Stored as
   * a salted scrypt hash in the self-describing format
   *   scrypt$N$r$p$<salt base64>$<hash base64>
   * (N=16384, r=8, p=1, 32-byte key, 16-byte random salt). Plaintext
   * passwords are never stored and never logged.
   */
  const USERNAME_MIN = 4;
  const USERNAME_MAX = 24;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 72;
  const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
  const SCRYPT_KEYLEN = 32;

  function validateUsername(raw) {
    if (typeof raw !== 'string') return { ok: false, code: 'not-a-string' };
    const username = raw.trim();
    const len = [...username].length;
    if (len < USERNAME_MIN) return { ok: false, code: 'too-short' };
    if (len > USERNAME_MAX) return { ok: false, code: 'too-long' };
    if (!/^[A-Za-z0-9_]+$/.test(username)) return { ok: false, code: 'bad-chars' };
    const lower = username.toLowerCase();
    if (NG_NAME_WORDS.some(w => lower.includes(w))) return { ok: false, code: 'ng-word' };
    return { ok: true, username };
  }

  function validatePassword(raw) {
    if (typeof raw !== 'string') return { ok: false, code: 'not-a-string' };
    for (const ch of raw) { const cp = ch.codePointAt(0); if (cp < 0x20 || cp === 0x7F) return { ok: false, code: 'control-chars' }; }
    const len = [...raw].length;
    if (len < PASSWORD_MIN) return { ok: false, code: 'too-short' };
    if (len > PASSWORD_MAX) return { ok: false, code: 'too-long' };
    return { ok: true };
  }

  function scryptAsync(password, salt, keylen, params) {
    return new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, keylen, params, (err, key) => (err ? reject(err) : resolve(key)));
    });
  }

  async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const key = await scryptAsync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
    return ['scrypt', SCRYPT_PARAMS.N, SCRYPT_PARAMS.r, SCRYPT_PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
  }

  async function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const params = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) };
    if (!Number.isInteger(params.N) || !Number.isInteger(params.r) || !Number.isInteger(params.p)) return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (!salt.length || !expected.length) return false;
    let key;
    try {
      key = await scryptAsync(password, salt, expected.length, params);
    } catch (e) {
      return false;
    }
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  }

  /*
   * Set username + password on the caller's own account (guest ->
   * formal, in place). Returns { ok:true, username } or
   * { ok:false, reason } with reason 'invalid-username' |
   * 'invalid-password' (detail = validation code) | 'not-found' |
   * 'already-registered' | 'username-taken' | 'disabled' |
   * 'unavailable'. The UPDATE is conditional on username still being
   * NULL, so a second registration can never overwrite credentials.
   */
  async function registerCredentials(accountId, rawUsername, rawPassword) {
    const vu = validateUsername(rawUsername);
    if (!vu.ok) return { ok: false, reason: 'invalid-username', detail: vu.code };
    const vp = validatePassword(rawPassword);
    if (!vp.ok) return { ok: false, reason: 'invalid-password', detail: vp.code };
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    try {
      const cur = await exec('SELECT username FROM accounts WHERE id = ?', [accountId]);
      if (!cur.rows.length) return { ok: false, reason: 'not-found' };
      if (cur.rows[0][0]) return { ok: false, reason: 'already-registered' };
      const dup = await exec('SELECT COUNT(*) FROM accounts WHERE LOWER(username) = LOWER(?)', [vu.username]);
      if (dup.rows[0] && dup.rows[0][0] > 0) return { ok: false, reason: 'username-taken' };
      const passwordHash = await hashPassword(rawPassword);
      let r;
      try {
        r = await exec('UPDATE accounts SET username = ?, password_hash = ?, is_guest = 0 WHERE id = ? AND username IS NULL', [vu.username, passwordHash, accountId]);
      } catch (e) {
        // The column UNIQUE fired despite the pre-check (a concurrent
        // registration won the race): report it as a duplicate.
        if (e && isPermanentSqlError(e.message || '')) return { ok: false, reason: 'username-taken' };
        throw e;
      }
      if (r.affected !== 1) return { ok: false, reason: 'already-registered' };
      const check = await exec('SELECT username, is_guest FROM accounts WHERE id = ?', [accountId]);
      if (!check.rows.length || check.rows[0][0] !== vu.username || check.rows[0][1] !== 0) return { ok: false, reason: 'unavailable', category: 'verify' };
      for (const e of sessionCache.values()) if (e.account.id === accountId) { e.account.isGuest = false; e.account.username = vu.username; }
      return { ok: true, username: vu.username };
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
  }

  /*
   * Username + password login from another device / browser. On
   * success a NEW session row is created and its plaintext token is
   * returned (only so the caller can set it as an HttpOnly cookie);
   * the account object is resolved through the normal session path,
   * so /api/account/me and friends behave exactly as for a guest
   * session. Unknown username, missing credentials and wrong password
   * are deliberately indistinguishable: { ok:false,
   * reason:'invalid-credentials' }. A dummy scrypt verification runs
   * when there is no stored hash, to keep response timing similar.
   */
  let dummyHashPromise = null;
  async function loginWithCredentials(rawUsername, rawPassword) {
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    if (typeof rawUsername !== 'string' || typeof rawPassword !== 'string' || !rawUsername || !rawPassword) {
      return { ok: false, reason: 'invalid-credentials' };
    }
    try {
      const r = await exec('SELECT id, password_hash FROM accounts WHERE LOWER(username) = LOWER(?)', [rawUsername.trim()]);
      const row = r.rows[0];
      let stored = row ? row[1] : null;
      if (!stored) {
        if (!dummyHashPromise) dummyHashPromise = hashPassword('dummy-password-for-timing');
        stored = await dummyHashPromise;
      }
      const okPw = await verifyPassword(rawPassword, stored);
      if (!row || !row[1] || !okPw) return { ok: false, reason: 'invalid-credentials' };
      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = sha256Hex(token);
      const ts = now();
      await exec('INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?,?,?,?)', [tokenHash, row[0], ts + SESSION_TTL_MS, ts]);
      const sess = await getAccountBySession(token);
      if (!sess.ok) return { ok: false, reason: 'unavailable' };
      return { ok: true, account: sess.account, token };
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
  }

  /*
   * Delete one session (logout). Same session-row mechanism the admin
   * forced logout uses, scoped to the caller's own token.
   */
  async function logoutSession(token) {
    if (typeof token !== 'string' || !token || token.length > 200) return { ok: false, reason: 'none' };
    const tokenHash = sha256Hex(token);
    cacheInvalidateToken(tokenHash);
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    try {
      await exec('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'unavailable' };
    }
  }

  /*
   * Owned perk ids for an account (A5). Unknown ids stored in the DB
   * (e.g. a retired perk) are filtered out here so callers only ever
   * see catalog ids.
   */
  async function listPerks(accountId) {
    if (!config.enabled) return { ok: false, reason: 'disabled' };
    try {
      const r = await exec('SELECT perk_id FROM account_perks WHERE account_id = ? ORDER BY granted_at', [accountId]);
      return { ok: true, perks: r.rows.map(row => row[0]).filter(id => PERKS_BY_ID.has(id)) };
    } catch (e) {
      return { ok: false, reason: 'unavailable', category: e && e.category ? e.category : 'error' };
    }
  }

  // Codes are 16 characters from the unambiguous player-code alphabet.
  // Displayed grouping (spaces / hyphens) and case are normalized away.
  function normalizeCode(raw) {
    if (typeof raw !== 'string') return null;
    const c = raw.replace(/[\s-]+/g, '').toUpperCase();
    if (c.length !== 16) return null;
    for (const ch of c) if (!PLAYER_CODE_ALPHABET.includes(ch)) return null;
    return c;
  }

  /*
   * Redeem a special code (A5). The plaintext code is never stored;
   * the DB holds its SHA-256 hash (codes.code_hash). Claim and grant
   * are one transaction: the code is marked used ONLY while unused,
   * the perk row is inserted, and both are verified before COMMIT —
   * any failure rolls both back, so a code is never consumed without
   * its grant, and a grant never happens without consuming the code.
   * A code for a perk the account already owns is NOT consumed.
   * Categories: 'invalid' (unknown code, used by someone else, bad
   * format, retired perk — deliberately indistinguishable),
   * 'already-owned', 'disabled', 'unavailable', 'unknown'.
   */
  async function redeemCode(accountId, rawCode) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const code = normalizeCode(rawCode);
    if (!code) return { ok: false, category: 'invalid' };
    const codeHash = sha256Hex(code);
    let row;
    try {
      const r = await exec('SELECT perk_id, used_by FROM codes WHERE code_hash = ?', [codeHash]);
      row = r.rows[0] || null;
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (!row) return { ok: false, category: 'invalid' };
    const ticketReward = CODE_TICKET_REWARDS[row[0]];
    if (ticketReward) {
      if (row[1]) return { ok: false, category: 'invalid' };
      const ts = now();
      const steps = [
        { sql: 'UPDATE codes SET used_by = ?, used_at = ? WHERE code_hash = ? AND used_by IS NULL', args: [accountId, ts, codeHash] },
        { sql: 'INSERT INTO account_settings (account_id, gacha_tickets, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = account_settings.gacha_tickets + excluded.gacha_tickets, updated_at = excluded.updated_at', args: [accountId, ticketReward.tickets, ts] },
        { sql: 'SELECT (SELECT COUNT(*) FROM codes WHERE code_hash = ? AND used_by = ?), (SELECT gacha_tickets FROM account_settings WHERE account_id = ?)', args: [codeHash, accountId, accountId] },
      ];
      const verify = (results) => {
        const bad = results.find(r => !r || !r.ok);
        if (bad) return { action: 'rollback', outcome: 'failed', why: 'step-error', classification: isPermanentSqlError(bad.errorMessage) ? 'sql-permanent' : 'sql' };
        const counts = results[2].rows[0] || [0, 0];
        if (counts[0] === 1 && counts[1] >= ticketReward.tickets) return { action: 'commit', classification: 'tickets-granted' };
        return { action: 'rollback', outcome: 'failed', why: 'verify-counts' };
      };
      const res = await runTransaction(steps, verify);
      if (res.outcome === 'committed') {
        return { ok: true, perk: { id: ticketReward.id, name: ticketReward.name }, tickets: ticketReward.tickets };
      }
      if (res.outcome === 'unknown') return { ok: false, category: 'unknown' };
      return { ok: false, category: 'invalid' };
    }
    const perk = PERKS_BY_ID.get(row[0]);
    if (!perk) return { ok: false, category: 'invalid' };
    if (row[1] && row[1] !== accountId) return { ok: false, category: 'invalid' };
    let owned;
    try {
      const own = await exec('SELECT perk_id FROM account_perks WHERE account_id = ? AND perk_id = ?', [accountId, perk.id]);
      owned = own.rows.length > 0;
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (owned) return { ok: false, category: 'already-owned', perk };
    const ts = now();
    const steps = [
      { sql: 'UPDATE codes SET used_by = ?, used_at = ? WHERE code_hash = ? AND used_by IS NULL', args: [accountId, ts, codeHash] },
      { sql: 'INSERT INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', args: [accountId, perk.id, ts] },
      { sql: 'SELECT (SELECT COUNT(*) FROM codes WHERE code_hash = ? AND used_by = ?), (SELECT COUNT(*) FROM account_perks WHERE account_id = ? AND perk_id = ?)', args: [codeHash, accountId, accountId, perk.id] },
    ];
    const verify = (results) => {
      const bad = results.find(r => !r || !r.ok);
      if (bad) return { action: 'rollback', outcome: 'failed', why: 'step-error', classification: isPermanentSqlError(bad.errorMessage) ? 'sql-permanent' : 'sql' };
      const counts = results[2].rows[0] || [0, 0];
      if (counts[0] === 1 && counts[1] === 1) return { action: 'commit', classification: 'perk-granted' };
      return { action: 'rollback', outcome: 'failed', why: 'verify-counts' };
    };
    const res = await runTransaction(steps, verify);
    if (res.outcome === 'committed') return { ok: true, perk };
    if (res.outcome === 'unknown') return { ok: false, category: 'unknown' };
    // Lost a race: re-read the ownership state and report what holds.
    try {
      const own = await exec('SELECT perk_id FROM account_perks WHERE account_id = ? AND perk_id = ?', [accountId, perk.id]);
      if (own.rows.length) return { ok: false, category: 'already-owned', perk };
    } catch (e) { /* fall through to invalid */ }
    return { ok: false, category: 'invalid' };
  }

  /*
   * Equip or unequip a perk for one slot (A5). The write is a
   * single-column upsert: equipping ron never reads or rewrites the
   * tsumo column and vice versa, so simultaneous first-time equips of
   * different slots from two tabs cannot clobber each other (M3).
   * On success the session cache entries for the account are updated
   * in place (M1 step 2); the caller syncs live room members next
   * (M1 step 3) before responding.
   * Categories: 'invalid-slot' | 'invalid-perk' | 'type-mismatch' |
   * 'not-owned' | 'disabled' | 'unavailable'.
   */
  async function equipPerk(accountId, slot, perkId) {
    if (slot !== 'ron' && slot !== 'tsumo') return { ok: false, category: 'invalid-slot' };
    if (!config.enabled) return { ok: false, category: 'disabled' };
    let value = null;
    if (perkId !== null && perkId !== undefined) {
      const perk = PERKS_BY_ID.get(perkId);
      if (!perk) return { ok: false, category: 'invalid-perk' };
      if (perk.type !== slot) return { ok: false, category: 'type-mismatch' };
      let own;
      try {
        own = await exec('SELECT perk_id FROM account_perks WHERE account_id = ? AND perk_id = ?', [accountId, perk.id]);
      } catch (e) {
        return { ok: false, category: 'unavailable' };
      }
      if (!own.rows.length) return { ok: false, category: 'not-owned' };
      value = perk.id;
    }
    const col = slot === 'ron' ? 'equipped_ron' : 'equipped_tsumo'; // fixed pair, never user input
    const ts = now();
    try {
      await exec(`INSERT INTO account_settings (account_id, ${col}, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${col} = excluded.${col}, updated_at = excluded.updated_at`, [accountId, value, ts]);
    } catch (e) {
      return { ok: false, category: 'unavailable', detail: e && e.category ? e.category : 'error' };
    }
    let s;
    try {
      s = await exec('SELECT equipped_ron, equipped_tsumo FROM account_settings WHERE account_id = ?', [accountId]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (!s.rows.length) return { ok: false, category: 'unavailable', detail: 'settings-missing' };
    const equipped = sanitizeEquipped(s.rows[0][0], s.rows[0][1]);
    if (equipped[slot] !== value) return { ok: false, category: 'unavailable', detail: 'verify' };
    for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.equipped = equipped;
    return { ok: true, equipped };
  }

  /*
   * List the title catalog with this account's unlock state and its
   * currently equipped title (Locker). Unlocks are computed from the
   * account's owned perks only.
   */
  async function titleCtx(accountId, isAdmin) {
    const ownedRows = await exec('SELECT perk_id FROM account_perks WHERE account_id = ?', [accountId]);
    const s = await exec('SELECT equipped_title, stat_ron, stat_tsumo, stat_yakuman, stat_riichi, stat_ippatsu FROM account_settings WHERE account_id = ?', [accountId]);
    const ov = await exec('SELECT title_id, mode FROM account_title_overrides WHERE account_id = ?', [accountId]);
    const owned = new Set(ownedRows.rows.map(row => row[0]).filter(id => PERKS_BY_ID.has(id)));
    const overrides = new Map();
    for (const row of ov.rows) if (TITLES_BY_ID.has(row[0]) && (row[1] === 'grant' || row[1] === 'revoke')) overrides.set(row[0], row[1]);
    const row = s.rows.length ? s.rows[0] : null;
    return { ctx: { owned, admin: !!isAdmin, stats: statsFromRow(row ? row.slice(1) : null), overrides }, equipped: row ? sanitizeTitle(row[0]) : null };
  }

  // Effective unlock state: an admin override (grant / revoke) wins
  // over the derived state; without an override the derived state
  // (free / stats / owned perks / admin) decides, exactly as before.
  function titleUnlockedEffective(title, ctx) {
    if (!title) return false;
    const ov = ctx && ctx.overrides ? ctx.overrides.get(title.id) : undefined;
    if (ov === 'grant') return true;
    if (ov === 'revoke') return false;
    return titleUnlocked(title, ctx);
  }

  async function listTitles(accountId, opts) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    let got;
    try {
      got = await titleCtx(accountId, !!(opts && opts.admin));
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    const { ctx, equipped } = got;
    const titles = TITLE_CATALOG.map(t => ({
      id: t.id, name: t.name, desc: titleDesc(t), group: t.group || 'その他',
      unlocked: titleUnlockedEffective(t, ctx),
      override: ctx.overrides.get(t.id) || null,
      progress: t.stat ? (ctx.stats[t.stat] || 0) : null,
      goal: t.stat ? t.n : null,
    }));
    // An equipped title whose unlock was somehow lost reads as none.
    return { ok: true, titles, equipped: equipped && titleUnlockedEffective(titleById(equipped), ctx) ? equipped : null, stats: ctx.stats };
  }

  /*
   * Add one win to the lifetime counters (Locker achievements).
   * Called fire-and-forget by the game server at hand end; a failure
   * here must never affect the game, so callers ignore the result.
   */
  async function recordWinStats(accountId, delta) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const d = {};
    for (const k of STAT_KEYS) d[k] = delta && delta[k] ? 1 : 0;
    if (!STAT_KEYS.some(k => d[k])) return { ok: true, skipped: true };
    const ts = now();
    try {
      await exec('INSERT INTO account_settings (account_id, stat_ron, stat_tsumo, stat_yakuman, stat_riichi, stat_ippatsu, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET stat_ron = account_settings.stat_ron + excluded.stat_ron, stat_tsumo = account_settings.stat_tsumo + excluded.stat_tsumo, stat_yakuman = account_settings.stat_yakuman + excluded.stat_yakuman, stat_riichi = account_settings.stat_riichi + excluded.stat_riichi, stat_ippatsu = account_settings.stat_ippatsu + excluded.stat_ippatsu, updated_at = excluded.updated_at',
        [accountId, d.ron, d.tsumo, d.yakuman, d.riichi, d.ippatsu, ts]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true };
  }

  /*
   * Equip or unequip a title (Locker). Same single-column upsert
   * pattern as equipPerk, so it never touches the effect columns.
   * Categories: 'invalid-title' | 'locked' | 'disabled' | 'unavailable'.
   */
  async function equipTitle(accountId, titleId, opts) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const isAdmin = !!(opts && opts.admin);
    let value = null;
    if (titleId !== null && titleId !== undefined) {
      const title = titleById(titleId);
      if (!title) return { ok: false, category: 'invalid-title' };
      let got;
      try {
        got = await titleCtx(accountId, isAdmin);
      } catch (e) {
        return { ok: false, category: 'unavailable' };
      }
      if (!titleUnlockedEffective(title, got.ctx)) return { ok: false, category: 'locked' };
      value = title.id;
    }
    const ts = now();
    try {
      await exec('INSERT INTO account_settings (account_id, equipped_title, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET equipped_title = excluded.equipped_title, updated_at = excluded.updated_at', [accountId, value, ts]);
    } catch (e) {
      return { ok: false, category: 'unavailable', detail: e && e.category ? e.category : 'error' };
    }
    let s;
    try {
      s = await exec('SELECT equipped_title FROM account_settings WHERE account_id = ?', [accountId]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (!s.rows.length) return { ok: false, category: 'unavailable', detail: 'settings-missing' };
    if (sanitizeTitle(s.rows[0][0]) !== value) return { ok: false, category: 'unavailable', detail: 'verify' };
    for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.title = value;
    return { ok: true, title: value };
  }

  /*
   * Gacha. Winning a hand grants one ticket (grantGachaTicket). A pull
   * consumes one ticket and rolls: base rate 8%, +4% for every pull
   * since the last NEW drop (pity counter), so a new effect is
   * guaranteed within 24 pulls. Prizes are drawn from the full
   * catalog, so duplicates happen: a duplicate grants nothing and
   * the pity counter keeps climbing like a miss. Only the ceiling
   * pull (rate 100%) narrows the pool to unowned prizes, which is
   * what keeps the 24-pull guarantee meaningful. Codes remain a
   * separate acquisition path. rng is injectable for tests.
   */
  const GACHA_BASE_RATE = 8;
  const GACHA_PITY_STEP = 4;
  const GACHA_RARITY_WEIGHTS = Object.freeze({ N: 70, R: 20, SR: 8, SSR: 2, LR: 1 });
  // Duplicates convert to shards by rarity; shards exchange back into
  // tickets at GACHA_SHARD_EXCHANGE shards per ticket.
  const GACHA_SHARD_VALUES = Object.freeze({ N: 1, R: 3, SR: 6, SSR: 12, LR: 20 });
  const GACHA_SHARD_EXCHANGE = 8;
  function gachaProgress(pity) {
    const safePity = Math.max(0, Math.floor(Number(pity) || 0));
    const rate = Math.min(100, GACHA_BASE_RATE + safePity * GACHA_PITY_STEP);
    const guaranteedIn = Math.max(1, Math.ceil((100 - GACHA_BASE_RATE) / GACHA_PITY_STEP) + 1 - safePity);
    return { pity: safePity, rate, guaranteedIn };
  }
  async function gachaSettings(accountId) {
    const ownedRows = await exec('SELECT perk_id FROM account_perks WHERE account_id = ?', [accountId]);
    const s = await exec('SELECT gacha_pity, gacha_tickets, gacha_pity_tsumo, gacha_shards FROM account_settings WHERE account_id = ?', [accountId]);
    const owned = new Set(ownedRows.rows.map(row => row[0]).filter(id => PERKS_BY_ID.has(id)));
    const row = s.rows.length ? s.rows[0] : [0, 0, 0, 0];
    return { owned, pity: row[0] || 0, tickets: row[1] || 0, pityTsumo: row[2] || 0, shards: row[3] || 0 };
  }
  async function addGachaShards(accountId, gain, ts) {
    await exec('INSERT INTO account_settings (account_id, gacha_shards, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_shards = account_settings.gacha_shards + excluded.gacha_shards, updated_at = excluded.updated_at', [accountId, gain, ts]);
  }
  // Exchanges shards for tickets (GACHA_SHARD_EXCHANGE shards each).
  async function exchangeGachaShards(accountId, count) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (!Number.isInteger(count) || count < 1 || count > 100) return { ok: false, category: 'invalid-count' };
    let st;
    try { st = await gachaSettings(accountId); } catch (e) { return { ok: false, category: 'unavailable' }; }
    const cost = count * GACHA_SHARD_EXCHANGE;
    if (st.shards < cost) return { ok: false, category: 'not-enough-shards', shards: st.shards, tickets: st.tickets };
    try {
      await exec('INSERT INTO account_settings (account_id, gacha_tickets, gacha_shards, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = excluded.gacha_tickets, gacha_shards = excluded.gacha_shards, updated_at = excluded.updated_at', [accountId, st.tickets + count, st.shards - cost, now()]);
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, exchanged: count, tickets: st.tickets + count, shards: st.shards - cost };
  }
  // Grants n tickets (default 1, integer 1..100; the admin API
  // validates the same range). The increment stays a single atomic
  // UPSERT in SQL, never a read-modify-write. Returns the balance
  // after the grant so callers can show the result.
  async function grantGachaTicket(accountId, count) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const n = count === undefined ? 1 : count;
    if (!Number.isInteger(n) || n < 1 || n > 100) return { ok: false, category: 'invalid-count' };
    try {
      await exec('INSERT INTO account_settings (account_id, gacha_tickets, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = account_settings.gacha_tickets + excluded.gacha_tickets, updated_at = excluded.updated_at', [accountId, n, now()]);
      const st = await gachaSettings(accountId);
      return { ok: true, granted: n, tickets: st.tickets };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }
  async function pullGacha(accountId, rng, type) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const rand = typeof rng === 'function' ? rng : Math.random;
    // Two machines: 'ron' and 'tsumo' each draw from their own pool
    // with their own pity counter (gacha_pity / gacha_pity_tsumo).
    // No type keeps the legacy all-catalog behavior on gacha_pity.
    const machine = type === 'ron' || type === 'tsumo' ? type : null;
    const pityCol = machine === 'tsumo' ? 'gacha_pity_tsumo' : 'gacha_pity';
    let st;
    try {
      st = await gachaSettings(accountId);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    const curPity = machine === 'tsumo' ? st.pityTsumo : st.pity;
    const catalogPool = machine ? PERK_CATALOG.filter(p => p.type === machine && !p.limited) : PERK_CATALOG.filter(p => !p.limited);
    const unowned = catalogPool.filter(p => !st.owned.has(p.id));
    // Completed collections stay pullable: every hit is a duplicate
    // (forceNew below requires unowned > 0), so nothing new is granted.
    if (st.tickets < 1) return { ok: false, category: 'no-tickets', tickets: 0 };
    const rate = Math.min(100, GACHA_BASE_RATE + curPity * GACHA_PITY_STEP);
    const hit = rand() * 100 < rate;
    const ts = now();
    try {
      if (hit) {
        // Rarity weights are applied to tiers, not individual items:
        // N 70%, R 20%, SR 8%, SSR 2% of the drawn pool. The pool is
        // the full catalog (duplicates allowed); only a ceiling pull
        // (rate >= 100) narrows it to unowned prizes, redistributing
        // the weights of tiers with nothing unowned left.
        const RARITY_WEIGHTS = GACHA_RARITY_WEIGHTS;
        const forceNew = rate >= 100 && unowned.length > 0;
        const pool = forceNew ? unowned : catalogPool;
        const rarityPools = Object.entries(RARITY_WEIGHTS)
          .map(([rarity, weight]) => ({
            rarity, weight,
            items: pool.filter(p => (RARITY_WEIGHTS[p.rarity] ? p.rarity : 'N') === rarity),
          }))
          .filter(group => group.items.length > 0);
        const totalWeight = rarityPools.reduce((sum, group) => sum + group.weight, 0);
        let rarityRoll = rand() * totalWeight;
        let selectedPool = rarityPools[rarityPools.length - 1];
        for (const group of rarityPools) {
          rarityRoll -= group.weight;
          if (rarityRoll < 0) { selectedPool = group; break; }
        }
        const prizeIndex = Math.min(selectedPool.items.length - 1, Math.floor(rand() * selectedPool.items.length));
        const prize = selectedPool.items[prizeIndex];
        if (!forceNew && st.owned.has(prize.id)) {
          // Duplicate: no new perk, pity keeps climbing, and the prize
          // converts to shards by rarity.
          await exec(`INSERT INTO account_settings (account_id, ${pityCol}, gacha_tickets, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${pityCol} = excluded.${pityCol}, gacha_tickets = excluded.gacha_tickets, updated_at = excluded.updated_at`, [accountId, curPity + 1, st.tickets - 1, ts]);
          const shardGain = GACHA_SHARD_VALUES[prize.rarity] || 1;
          await addGachaShards(accountId, shardGain, ts);
          return { ok: true, drop: prize.id, rarity: prize.rarity || 'N', duplicate: true, shardGain, shards: st.shards + shardGain, type: machine || 'all', rate, pity: curPity + 1, tickets: st.tickets - 1 };
        }
        await exec('INSERT INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', [accountId, prize.id, ts]);
        await exec(`INSERT INTO account_settings (account_id, ${pityCol}, gacha_tickets, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${pityCol} = 0, gacha_tickets = excluded.gacha_tickets, updated_at = excluded.updated_at`, [accountId, st.tickets - 1, ts]);
        return { ok: true, drop: prize.id, rarity: prize.rarity || 'N', duplicate: false, type: machine || 'all', rate, pity: 0, tickets: st.tickets - 1 };
      }
      await exec(`INSERT INTO account_settings (account_id, ${pityCol}, gacha_tickets, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${pityCol} = excluded.${pityCol}, gacha_tickets = excluded.gacha_tickets, updated_at = excluded.updated_at`, [accountId, curPity + 1, st.tickets - 1, ts]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true, drop: null, type: machine || 'all', rate, pity: curPity + 1, tickets: st.tickets - 1 };
  }

  async function pullGachaMany(accountId, count, rng, type) {
    // Fast path: read state once, simulate all pulls in memory with the
    // same RNG order as pullGacha, then write everything in one batch.
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const rand = typeof rng === 'function' ? rng : Math.random;
    const machine = type === 'ron' || type === 'tsumo' ? type : null;
    const pityCol = machine === 'tsumo' ? 'gacha_pity_tsumo' : 'gacha_pity';
    let st;
    try { st = await gachaSettings(accountId); } catch (e) { return { ok: false, category: 'unavailable' }; }
    if (st.tickets < 1) return { ok: false, category: 'no-tickets', tickets: 0 };
    const catalogPool = machine ? PERK_CATALOG.filter(p => p.type === machine && !p.limited) : PERK_CATALOG.filter(p => !p.limited);
    const owned = new Set(st.owned);
    let pity = machine === 'tsumo' ? st.pityTsumo : st.pity;
    let tickets = st.tickets;
    let shards = st.shards;
    const n = Math.min(Math.max(1, Math.min(10, count | 0)), tickets);
    const results = [];
    const newPerks = [];
    for (let i = 0; i < n; i++) {
      tickets--;
      const rate = Math.min(100, GACHA_BASE_RATE + pity * GACHA_PITY_STEP);
      const hit = rand() * 100 < rate;
      if (!hit) { pity++; results.push({ drop: null, rarity: null, duplicate: false, shardGain: 0 }); continue; }
      const unowned = catalogPool.filter(p => !owned.has(p.id));
      const forceNew = rate >= 100 && unowned.length > 0;
      const pool = forceNew ? unowned : catalogPool;
      const rarityPools = Object.entries(GACHA_RARITY_WEIGHTS)
        .map(([rarity, weight]) => ({ rarity, weight, items: pool.filter(p => (GACHA_RARITY_WEIGHTS[p.rarity] ? p.rarity : 'N') === rarity) }))
        .filter(group => group.items.length > 0);
      const totalWeight = rarityPools.reduce((sum, group) => sum + group.weight, 0);
      let rarityRoll = rand() * totalWeight;
      let selectedPool = rarityPools[rarityPools.length - 1];
      for (const group of rarityPools) { rarityRoll -= group.weight; if (rarityRoll < 0) { selectedPool = group; break; } }
      const prize = selectedPool.items[Math.min(selectedPool.items.length - 1, Math.floor(rand() * selectedPool.items.length))];
      if (!forceNew && owned.has(prize.id)) {
        pity++;
        const shardGain = GACHA_SHARD_VALUES[prize.rarity] || 1;
        shards += shardGain;
        results.push({ drop: prize.id, rarity: prize.rarity || 'N', duplicate: true, shardGain });
      } else {
        owned.add(prize.id);
        newPerks.push(prize.id);
        pity = 0;
        results.push({ drop: prize.id, rarity: prize.rarity || 'N', duplicate: false, shardGain: 0 });
      }
    }
    const ts = now();
    try {
      const statements = newPerks.map(id => ['INSERT INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', [accountId, id, ts]]);
      statements.push([`INSERT INTO account_settings (account_id, ${pityCol}, gacha_tickets, gacha_shards, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${pityCol} = excluded.${pityCol}, gacha_tickets = excluded.gacha_tickets, gacha_shards = excluded.gacha_shards, updated_at = excluded.updated_at`, [accountId, pity, tickets, shards, ts]]);
      await execBatch(statements);
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, results, tickets, pity, shards };
  }


  async function gachaState(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    let st;
    try {
      st = await gachaSettings(accountId);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    const progress = gachaProgress(st.pity);
    const rate = progress.rate;
    const byType = {};
    for (const t of ['ron', 'tsumo']) {
      const cat = PERK_CATALOG.filter(p => p.type === t && !p.limited);
      const pity = t === 'tsumo' ? st.pityTsumo : st.pity;
      byType[t] = { ...gachaProgress(pity), unowned: cat.filter(p => !st.owned.has(p.id)).length, total: cat.length };
    }
    const stdCatalog = PERK_CATALOG.filter(p => !p.limited);
    const stdOwned = stdCatalog.filter(p => st.owned.has(p.id)).length;
    let machines = [];
    try { machines = await machineStatesFor(accountId, st.owned); } catch (e) { machines = []; }
    return { ok: true, pity: st.pity, tickets: st.tickets, shards: st.shards, shardValues: GACHA_SHARD_VALUES, shardExchange: GACHA_SHARD_EXCHANGE, rate, guaranteeIn: progress.guaranteedIn, rarityWeights: GACHA_RARITY_WEIGHTS, unowned: stdCatalog.length - stdOwned, total: stdCatalog.length, byType, machines };
  }

  // ---------- limited-time gacha machines ----------
  const GACHA_THEMES = ['crimson', 'azure', 'violet', 'emerald', 'gold', 'rose'];

  function parseMachineRow(row) {
    let pool = [];
    try { pool = JSON.parse(row[6] || '[]'); } catch (e) { pool = []; }
    return { id: row[0], name: row[1], startsAt: row[2], endsAt: row[3], visible: !!row[4], theme: row[5] || 'violet', pool: Array.isArray(pool) ? pool.filter(id => PERKS_BY_ID.has(id)) : [], pickup: row[7] || null, createdAt: row[8] };
  }

  async function listGachaMachineRows() {
    const r = await exec('SELECT id, name, starts_at, ends_at, visible, theme, pool, pickup, created_at FROM gacha_machines ORDER BY created_at DESC');
    return r.rows.map(parseMachineRow);
  }

  async function activeGachaMachines(nowMs) {
    const all = await listGachaMachineRows();
    const t = typeof nowMs === 'number' ? nowMs : Date.now();
    return all.filter(m => m.visible && m.startsAt <= t && t < m.endsAt && m.pool.length > 0);
  }

  async function machineStatesFor(accountId, owned) {
    const act = await activeGachaMachines();
    const out = [];
    for (const m of act) {
      const r = await exec('SELECT pity FROM account_gacha_state WHERE account_id = ? AND machine_id = ?', [accountId, m.id]);
      const pity = r.rows.length ? (r.rows[0][0] || 0) : 0;
      const progress = gachaProgress(pity);
      const unowned = m.pool.filter(id => !owned.has(id)).length;
      const pk = m.pickup ? PERKS_BY_ID.get(m.pickup) : null;
      out.push({ id: m.id, name: m.name, theme: m.theme, pickup: m.pickup, pickupName: pk ? pk.name : null, startsAt: m.startsAt, endsAt: m.endsAt, ...progress, unowned, total: m.pool.length, pool: m.pool.slice() });
    }
    return out;
  }

  async function adminListGachaMachines() {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const machines = await listGachaMachineRows();
      return { ok: true, machines };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function adminCreateGachaMachine(input) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const b = input || {};
    const name = String(b.name || '').trim().slice(0, 30);
    if (!name) return { ok: false, category: 'invalid-name' };
    const startsAt = Math.floor(Number(b.startsAt) || 0);
    const endsAt = Math.floor(Number(b.endsAt) || 0);
    if (!startsAt || !endsAt || endsAt <= startsAt) return { ok: false, category: 'invalid-period' };
    const poolRaw = Array.isArray(b.pool) ? b.pool : [];
    const pool = [...new Set(poolRaw.filter(id => PERKS_BY_ID.has(id)))];
    if (!pool.length) return { ok: false, category: 'invalid-pool' };
    const pickup = b.pickup && pool.includes(b.pickup) ? b.pickup : null;
    const theme = GACHA_THEMES.includes(b.theme) ? b.theme : 'violet';
    const id = 'gm_' + crypto.randomBytes(4).toString('hex');
    try {
      await exec('INSERT INTO gacha_machines (id, name, starts_at, ends_at, visible, theme, pool, pickup, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, name, startsAt, endsAt, b.visible === false ? 0 : 1, theme, JSON.stringify(pool), pickup, now()]);
      return { ok: true, machine: { id, name, startsAt, endsAt, visible: b.visible !== false, theme, pool, pickup } };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function adminUpdateGachaMachine(id, input) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const b = input || {};
    try {
      const rows = await exec('SELECT id, name, starts_at, ends_at, visible, theme, pool, pickup FROM gacha_machines WHERE id = ?', [id]);
      if (!rows.rows.length) return { ok: false, category: 'not-found' };
      const cur = rows.rows[0];
      const curMachine = { name: cur[1], startsAt: cur[2], endsAt: cur[3], visible: !!cur[4], theme: cur[5], pool: JSON.parse(cur[6] || '[]'), pickup: cur[7] };
      // Visibility-only callers keep the original behaviour.
      const hasEdit = ['name', 'startsAt', 'endsAt', 'theme', 'pool', 'pickup'].some(k => k in b);
      if (!hasEdit) {
        if (typeof b.visible === 'boolean') await exec('UPDATE gacha_machines SET visible = ? WHERE id = ?', [b.visible ? 1 : 0, id]);
        return { ok: true, machine: { id, ...curMachine, visible: typeof b.visible === 'boolean' ? b.visible : curMachine.visible } };
      }
      // Full edit: unspecified fields keep their current values, and the
      // machine id never changes, so per-player pity state survives.
      const name = typeof b.name === 'string' ? b.name.trim().slice(0, 30) : curMachine.name;
      if (!name) return { ok: false, category: 'invalid-name' };
      const startsAt = b.startsAt !== undefined ? Math.floor(Number(b.startsAt) || 0) : curMachine.startsAt;
      const endsAt = b.endsAt !== undefined ? Math.floor(Number(b.endsAt) || 0) : curMachine.endsAt;
      if (!startsAt || !endsAt || endsAt <= startsAt) return { ok: false, category: 'invalid-period' };
      let pool = curMachine.pool;
      if (Array.isArray(b.pool)) {
        pool = [...new Set(b.pool.filter(x => PERKS_BY_ID.has(x)))];
        if (!pool.length) return { ok: false, category: 'invalid-pool' };
      }
      let pickup;
      if ('pickup' in b) pickup = b.pickup && pool.includes(b.pickup) ? b.pickup : null;
      else pickup = curMachine.pickup && pool.includes(curMachine.pickup) ? curMachine.pickup : null;
      const theme = b.theme !== undefined ? (GACHA_THEMES.includes(b.theme) ? b.theme : curMachine.theme) : curMachine.theme;
      const visible = typeof b.visible === 'boolean' ? b.visible : curMachine.visible;
      await exec('UPDATE gacha_machines SET name = ?, starts_at = ?, ends_at = ?, visible = ?, theme = ?, pool = ?, pickup = ? WHERE id = ?', [name, startsAt, endsAt, visible ? 1 : 0, theme, JSON.stringify(pool), pickup, id]);
      return { ok: true, machine: { id, name, startsAt, endsAt, visible, theme, pool, pickup } };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function adminDeleteGachaMachine(id) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const rows = await exec('SELECT id FROM gacha_machines WHERE id = ?', [id]);
      if (!rows.rows.length) return { ok: false, category: 'not-found' };
      await exec('DELETE FROM gacha_machines WHERE id = ?', [id]);
      return { ok: true };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function getActiveGachaMachine(id) {
    const act = await activeGachaMachines();
    return act.find(m => m.id === id) || null;
  }

  async function pullGachaMachine(accountId, machine, rng) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const rand = typeof rng === 'function' ? rng : Math.random;
    let st;
    try {
      st = await gachaSettings(accountId);
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    const poolPerks = machine.pool.map(id => PERKS_BY_ID.get(id)).filter(Boolean);
    const unowned = poolPerks.filter(p => !st.owned.has(p.id));
    let pity = 0;
    try {
      const pr = await exec('SELECT pity FROM account_gacha_state WHERE account_id = ? AND machine_id = ?', [accountId, machine.id]);
      pity = pr.rows.length ? (pr.rows[0][0] || 0) : 0;
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    // Completed pools stay pullable too (duplicates only, as above).
    if (st.tickets < 1) return { ok: false, category: 'no-tickets', tickets: 0 };
    const rate = Math.min(100, GACHA_BASE_RATE + pity * GACHA_PITY_STEP);
    const win = rand() * 100 < rate;
    const ts = now();
    const setPity = async (v) => { await exec('INSERT INTO account_gacha_state (account_id, machine_id, pity) VALUES (?, ?, ?) ON CONFLICT(account_id, machine_id) DO UPDATE SET pity = excluded.pity', [accountId, machine.id, v]); };
    const spendTicket = async () => { await exec('INSERT INTO account_settings (account_id, gacha_pity, gacha_tickets, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = excluded.gacha_tickets, updated_at = excluded.updated_at', [accountId, st.pity, st.tickets - 1, ts]); };
    try {
      if (win) {
        const RARITY_WEIGHTS = GACHA_RARITY_WEIGHTS;
        const forceNew = rate >= 100 && unowned.length > 0;
        const pool = forceNew ? unowned : poolPerks;
        const rarityPools = Object.entries(RARITY_WEIGHTS)
          .map(([rarity, weight]) => ({
            rarity, weight,
            items: pool.filter(p => (RARITY_WEIGHTS[p.rarity] ? p.rarity : 'N') === rarity),
          }))
          .filter(group => group.items.length > 0);
        const totalWeight = rarityPools.reduce((sum, group) => sum + group.weight, 0);
        let rarityRoll = rand() * totalWeight;
        let selectedPool = rarityPools[rarityPools.length - 1];
        for (const group of rarityPools) {
          rarityRoll -= group.weight;
          if (rarityRoll < 0) { selectedPool = group; break; }
        }
        // Pickup carries triple weight inside its tier.
        const weights = selectedPool.items.map(p => (machine.pickup && p.id === machine.pickup) ? 3 : 1);
        const wTotal = weights.reduce((a, w) => a + w, 0);
        let wRoll = rand() * wTotal;
        let prize = selectedPool.items[selectedPool.items.length - 1];
        for (let i = 0; i < selectedPool.items.length; i++) { wRoll -= weights[i]; if (wRoll < 0) { prize = selectedPool.items[i]; break; } }
        if (!forceNew && st.owned.has(prize.id)) {
          await spendTicket();
          await setPity(pity + 1);
          const shardGain = GACHA_SHARD_VALUES[prize.rarity] || 1;
          await addGachaShards(accountId, shardGain, ts);
          return { ok: true, drop: prize.id, rarity: prize.rarity || 'N', duplicate: true, shardGain, shards: st.shards + shardGain, type: machine.id, rate, pity: pity + 1, tickets: st.tickets - 1 };
        }
        await exec('INSERT INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', [accountId, prize.id, ts]);
        await spendTicket();
        await setPity(0);
        return { ok: true, drop: prize.id, rarity: prize.rarity || 'N', duplicate: false, type: machine.id, rate, pity: 0, tickets: st.tickets - 1 };
      }
      await spendTicket();
      await setPity(pity + 1);
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, drop: null, type: machine.id, rate, pity: pity + 1, tickets: st.tickets - 1 };
  }

  async function pullGachaMachineMany(accountId, machine, count, rng) {
    // Same fast path as pullGachaMany, with pickup weight and machine pity.
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const rand = typeof rng === 'function' ? rng : Math.random;
    let st;
    try { st = await gachaSettings(accountId); } catch (e) { return { ok: false, category: 'unavailable' }; }
    if (st.tickets < 1) return { ok: false, category: 'no-tickets', tickets: 0 };
    let pity = 0;
    try {
      const pr = await exec('SELECT pity FROM account_gacha_state WHERE account_id = ? AND machine_id = ?', [accountId, machine.id]);
      pity = pr.rows.length ? (pr.rows[0][0] || 0) : 0;
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    const poolPerks = machine.pool.map(id => PERKS_BY_ID.get(id)).filter(Boolean);
    const owned = new Set(st.owned);
    let tickets = st.tickets;
    let shards = st.shards;
    const n = Math.min(Math.max(1, Math.min(10, count | 0)), tickets);
    const results = [];
    const newPerks = [];
    for (let i = 0; i < n; i++) {
      tickets--;
      const rate = Math.min(100, GACHA_BASE_RATE + pity * GACHA_PITY_STEP);
      const win = rand() * 100 < rate;
      if (!win) { pity++; results.push({ drop: null, rarity: null, duplicate: false, shardGain: 0 }); continue; }
      const unowned = poolPerks.filter(p => !owned.has(p.id));
      const forceNew = rate >= 100 && unowned.length > 0;
      const pool = forceNew ? unowned : poolPerks;
      const rarityPools = Object.entries(GACHA_RARITY_WEIGHTS)
        .map(([rarity, weight]) => ({ rarity, weight, items: pool.filter(p => (GACHA_RARITY_WEIGHTS[p.rarity] ? p.rarity : 'N') === rarity) }))
        .filter(group => group.items.length > 0);
      const totalWeight = rarityPools.reduce((sum, group) => sum + group.weight, 0);
      let rarityRoll = rand() * totalWeight;
      let selectedPool = rarityPools[rarityPools.length - 1];
      for (const group of rarityPools) { rarityRoll -= group.weight; if (rarityRoll < 0) { selectedPool = group; break; } }
      const weights = selectedPool.items.map(p => (machine.pickup && p.id === machine.pickup) ? 3 : 1);
      const wTotal = weights.reduce((a, w) => a + w, 0);
      let wRoll = rand() * wTotal;
      let prize = selectedPool.items[selectedPool.items.length - 1];
      for (let j = 0; j < selectedPool.items.length; j++) { wRoll -= weights[j]; if (wRoll < 0) { prize = selectedPool.items[j]; break; } }
      if (!forceNew && owned.has(prize.id)) {
        pity++;
        const shardGain = GACHA_SHARD_VALUES[prize.rarity] || 1;
        shards += shardGain;
        results.push({ drop: prize.id, rarity: prize.rarity || 'N', duplicate: true, shardGain });
      } else {
        owned.add(prize.id);
        newPerks.push(prize.id);
        pity = 0;
        results.push({ drop: prize.id, rarity: prize.rarity || 'N', duplicate: false, shardGain: 0 });
      }
    }
    const ts = now();
    try {
      const statements = newPerks.map(id => ['INSERT INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', [accountId, id, ts]]);
      statements.push(['INSERT INTO account_settings (account_id, gacha_tickets, gacha_shards, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = excluded.gacha_tickets, gacha_shards = excluded.gacha_shards, updated_at = excluded.updated_at', [accountId, tickets, shards, ts]]);
      statements.push(['INSERT INTO account_gacha_state (account_id, machine_id, pity) VALUES (?, ?, ?) ON CONFLICT(account_id, machine_id) DO UPDATE SET pity = excluded.pity', [accountId, machine.id, pity]]);
      await execBatch(statements);
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, results, tickets, pity, shards };
  }


  // ---- Friends ----
  // Friendship is stored as two symmetric rows; requests are single
  // rows from requester to target. Player codes are the public handle.

  async function findAccountByPlayerCode(code) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (typeof code !== 'string') return { ok: false, category: 'invalid' };
    const c = code.trim().toUpperCase();
    if (c.length !== 8 || ![...c].every(ch => PLAYER_CODE_ALPHABET.includes(ch))) return { ok: false, category: 'invalid' };
    let r;
    try {
      r = await exec('SELECT a.id, a.name, st.equipped_title FROM accounts a LEFT JOIN account_settings st ON st.account_id = a.id WHERE a.player_code = ?', [c]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (!r.rows.length) return { ok: false, category: 'not-found' };
    return { ok: true, account: { id: r.rows[0][0], name: r.rows[0][1], title: sanitizeTitle(r.rows[0][2]) } };
  }

  // ---- Persistent mailbox ------------------------------------------------
  const MAIL_TYPES = new Set(['system', 'compensation', 'gift', 'event', 'personal']);
  function normalizeMailRewards(raw) {
    if (!Array.isArray(raw) || raw.length > 10) return null;
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') return null;
      if (item.type === 'gacha_ticket') {
        const count = Number(item.count);
        if (!Number.isInteger(count) || count < 1 || count > 100) return null;
        out.push({ type: 'gacha_ticket', count });
      } else if (item.type === 'perk') {
        const perk = PERKS_BY_ID.get(typeof item.perk_id === 'string' ? item.perk_id : '');
        if (!perk) return null;
        out.push({ type: 'perk', perk_id: perk.id, name: perk.name });
      } else if (item.type === 'title') {
        const title = titleById(typeof item.title_id === 'string' ? item.title_id : '');
        if (!title) return null;
        out.push({ type: 'title', title_id: title.id, name: title.name });
      } else return null;
    }
    return out;
  }

  async function listMailbox(accountId, limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const lim = Math.max(1, Math.min(50, Math.floor(Number(limit)) || 20));
    const off = Math.max(0, Math.min(10000, Math.floor(Number(offset)) || 0));
    try {
      const rows = await exec('SELECT m.id, m.mail_type, m.title, m.body, m.rewards_json, m.expires_at, m.created_at, r.read_at, r.claimed_at FROM mail_recipients r JOIN mail_messages m ON m.id = r.mail_id WHERE r.account_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?', [accountId, lim + 1, off]);
      const counts = await exec("SELECT COUNT(*), SUM(CASE WHEN r.read_at IS NULL THEN 1 ELSE 0 END), SUM(CASE WHEN r.claimed_at IS NULL AND m.rewards_json <> '[]' AND (m.expires_at IS NULL OR m.expires_at > ?) THEN 1 ELSE 0 END) FROM mail_recipients r JOIN mail_messages m ON m.id = r.mail_id WHERE r.account_id = ?", [now(), accountId]);
      const hasMore = rows.rows.length > lim;
      const items = rows.rows.slice(0, lim).map(row => {
        let rewards = [];
        try { rewards = JSON.parse(row[4] || '[]'); } catch (e) { rewards = []; }
        if (!Array.isArray(rewards)) rewards = [];
        return { id: row[0], type: row[1], title: row[2], body: row[3], rewards,
          expiresAt: row[5] == null ? null : Number(row[5]), createdAt: Number(row[6]),
          readAt: row[7] == null ? null : Number(row[7]), claimedAt: row[8] == null ? null : Number(row[8]) };
      });
      const c = counts.rows[0] || [0, 0, 0];
      return { ok: true, items, hasMore, total: Number(c[0] || 0), unreadCount: Number(c[1] || 0), unclaimedCount: Number(c[2] || 0) };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function markMailboxRead(accountId, mailId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (typeof mailId !== 'string' || !/^[0-9a-f-]{36}$/i.test(mailId)) return { ok: false, category: 'invalid-id' };
    try {
      const r = await exec('UPDATE mail_recipients SET read_at = ? WHERE mail_id = ? AND account_id = ? AND read_at IS NULL', [now(), mailId, accountId]);
      if (r.affected > 0) return { ok: true, changed: true };
      const chk = await exec('SELECT COUNT(*) FROM mail_recipients WHERE mail_id = ? AND account_id = ?', [mailId, accountId]);
      return chk.rows[0] && chk.rows[0][0] > 0 ? { ok: true, changed: false } : { ok: false, category: 'not-found' };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function deleteMailbox(accountId, mailId) {
    // Only mail whose reward is already claimed (or that has no reward,
    // or whose claim window expired) can be deleted, so an unclaimed
    // reward can never be thrown away by accident.
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (typeof mailId !== 'string' || !/^[0-9a-f-]{36}$/i.test(mailId)) return { ok: false, category: 'invalid-id' };
    try {
      const r = await exec("DELETE FROM mail_recipients WHERE mail_id = ? AND account_id = ? AND (claimed_at IS NOT NULL OR EXISTS (SELECT 1 FROM mail_messages m WHERE m.id = mail_recipients.mail_id AND (m.rewards_json = '[]' OR (m.expires_at IS NOT NULL AND m.expires_at <= ?))))", [mailId, accountId, now()]);
      if (r.affected > 0) return { ok: true, deleted: true };
      const chk = await exec('SELECT COUNT(*) FROM mail_recipients WHERE mail_id = ? AND account_id = ?', [mailId, accountId]);
      return chk.rows[0] && chk.rows[0][0] > 0 ? { ok: false, category: 'unclaimed' } : { ok: false, category: 'not-found' };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function claimMailbox(accountId, mailId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (typeof mailId !== 'string' || !/^[0-9a-f-]{36}$/i.test(mailId)) return { ok: false, category: 'invalid-id' };
    let row;
    try {
      const r = await exec('SELECT m.rewards_json, m.expires_at, r.claimed_at FROM mail_recipients r JOIN mail_messages m ON m.id = r.mail_id WHERE r.mail_id = ? AND r.account_id = ?', [mailId, accountId]);
      if (!r.rows.length) return { ok: false, category: 'not-found' };
      row = r.rows[0];
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    if (row[2] != null) return { ok: true, alreadyClaimed: true };
    if (row[1] != null && Number(row[1]) <= now()) return { ok: false, category: 'expired' };
    let rewards;
    try { rewards = normalizeMailRewards(JSON.parse(row[0] || '[]')); } catch (e) { rewards = null; }
    if (!rewards) return { ok: false, category: 'invalid-rewards' };
    const ts = now();
    const steps = [{ sql: 'UPDATE mail_recipients SET claimed_at = ? WHERE mail_id = ? AND account_id = ? AND claimed_at IS NULL', args: [ts, mailId, accountId] }];
    for (const reward of rewards) {
      if (reward.type === 'gacha_ticket') {
        steps.push({ sql: 'INSERT INTO account_settings (account_id, gacha_tickets, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = account_settings.gacha_tickets + excluded.gacha_tickets, updated_at = excluded.updated_at', args: [accountId, reward.count, ts] });
      } else if (reward.type === 'perk') {
        steps.push({ sql: 'INSERT OR IGNORE INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', args: [accountId, reward.perk_id, ts] });
      } else if (reward.type === 'title') {
        steps.push({ sql: "INSERT INTO account_title_overrides (account_id, title_id, mode, updated_at) VALUES (?, ?, 'grant', ?) ON CONFLICT(account_id, title_id) DO UPDATE SET mode = 'grant', updated_at = excluded.updated_at", args: [accountId, reward.title_id, ts] });
      }
    }
    const tx = await runTransaction(steps, results => {
      if (!results[0] || !results[0].ok) return { action: 'rollback', outcome: 'failed', why: 'mail-claim-db-error' };
      if (results[0].affected !== 1) return { action: 'rollback', outcome: 'failed', why: 'mail-claim-conflict' };
      if (!results.every(r => r && r.ok)) return { action: 'rollback', outcome: 'failed', why: 'mail-claim-db-error' };
      return { action: 'commit', classification: 'mail-claim' };
    });
    if (tx.outcome !== 'committed') {
      if (tx.outcome === 'failed' && tx.why === 'mail-claim-conflict') return { ok: false, category: 'already-claimed' };
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true, claimed: true, rewards };
  }

  async function claimMailboxAll(accountId, limit) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const cap = Math.max(1, Math.min(50, Math.floor(Number(limit)) || 50));
    try {
      const pending = await exec(
        "SELECT r.mail_id FROM mail_recipients r JOIN mail_messages m ON m.id = r.mail_id WHERE r.account_id = ? AND r.claimed_at IS NULL AND m.rewards_json <> '[]' AND (m.expires_at IS NULL OR m.expires_at > ?) ORDER BY m.created_at DESC LIMIT ?",
        [accountId, now(), cap]
      );
      let claimed = 0, skipped = 0;
      for (const row of pending.rows) {
        const result = await claimMailbox(accountId, row[0]);
        if (result.ok && result.claimed) claimed++;
        else skipped++;
      }
      const left = await exec(
        "SELECT COUNT(*) FROM mail_recipients r JOIN mail_messages m ON m.id = r.mail_id WHERE r.account_id = ? AND r.claimed_at IS NULL AND m.rewards_json <> '[]' AND (m.expires_at IS NULL OR m.expires_at > ?)",
        [accountId, now()]
      );
      return { ok: true, claimed, skipped, remaining: Number(left.rows[0]?.[0] || 0), processed: pending.rows.length };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Validates one player code (format only; existence is checked by
  // resolveMailTarget). Returns the normalized code or null.
  function normalizePlayerCode(raw) {
    const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (code.length !== 8 || [...code].some(ch => !PLAYER_CODE_ALPHABET.includes(ch))) return null;
    return code;
  }

  // Shared target resolution for adminSendMail and the pre-send
  // recipient count: validates the target selector and, for code
  // targets, that every code exists. Any single bad code rejects the
  // whole request and names the offending code.
  async function resolveMailTarget(b) {
    if (b.target === 'all') return { ok: true, target: 'all', codes: [] };
    let rawCodes;
    if (b.target === 'player_code') rawCodes = [b.player_code];
    else if (b.target === 'player_codes') rawCodes = b.player_codes;
    else return { ok: false, category: 'invalid-target' };
    if (!Array.isArray(rawCodes) || rawCodes.length < 1 || rawCodes.length > 100) return { ok: false, category: 'invalid-player-codes' };
    const codes = [];
    for (const raw of rawCodes) {
      const code = normalizePlayerCode(raw);
      if (!code) return { ok: false, category: 'invalid-player-code', playerCode: typeof raw === 'string' ? raw.trim().toUpperCase() : '' };
      if (!codes.includes(code)) codes.push(code);
    }
    try {
      for (const code of codes) {
        const found = await exec('SELECT id FROM accounts WHERE player_code = ?', [code]);
        if (!found.rows.length) return { ok: false, category: 'not-found', playerCode: code };
      }
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, target: 'player_codes', codes };
  }

  async function findMailByIdempotencyKey(key) {
    const r = await exec('SELECT id, created_at FROM mail_messages WHERE idempotency_key = ?', [key]);
    if (!r.rows.length) return null;
    const cnt = await exec('SELECT COUNT(*) FROM mail_recipients WHERE mail_id = ?', [r.rows[0][0]]);
    return { id: r.rows[0][0], createdAt: Number(r.rows[0][1]), recipients: Number(cnt.rows[0]?.[0] || 0) };
  }

  async function adminSendMail(input) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const b = input && typeof input === 'object' ? input : {};
    const mailType = typeof b.type === 'string' ? b.type : 'system';
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (!MAIL_TYPES.has(mailType)) return { ok: false, category: 'invalid-type' };
    if (!title || title.length > 60 || !body || body.length > 1200) return { ok: false, category: 'invalid-content' };
    const rewards = normalizeMailRewards(b.rewards === undefined ? [] : b.rewards);
    if (!rewards) return { ok: false, category: 'invalid-rewards' };
    let expiresAt = null;
    if (b.expires_at !== undefined && b.expires_at !== null && b.expires_at !== '') {
      expiresAt = Number(b.expires_at);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now() || expiresAt > now() + 366 * 24 * 60 * 60 * 1000) return { ok: false, category: 'invalid-expiry' };
    }
    // Idempotency: an optional caller-supplied key makes retries safe.
    // A key that already produced a mail returns that mail's result
    // instead of distributing a second copy. Keyless sends behave
    // exactly as before.
    let idempotencyKey = null;
    if (b.idempotency_key !== undefined && b.idempotency_key !== null && b.idempotency_key !== '') {
      if (typeof b.idempotency_key !== 'string') return { ok: false, category: 'invalid-idempotency-key' };
      idempotencyKey = b.idempotency_key.trim();
      if (!idempotencyKey || idempotencyKey.length > 128) return { ok: false, category: 'invalid-idempotency-key' };
      try {
        const existing = await findMailByIdempotencyKey(idempotencyKey);
        if (existing) return { ok: true, duplicate: true, id: existing.id, recipients: existing.recipients, createdAt: existing.createdAt };
      } catch (e) { return { ok: false, category: 'unavailable' }; }
    }
    const resolved = await resolveMailTarget(b);
    if (!resolved.ok) return resolved;
    const id = crypto.randomUUID(), ts = now();
    let recipientStep;
    if (resolved.target === 'all') {
      recipientStep = { sql: 'INSERT INTO mail_recipients (mail_id, account_id, read_at, claimed_at) SELECT ?, id, NULL, NULL FROM accounts', args: [id] };
    } else if (resolved.codes.length === 1) {
      recipientStep = { sql: 'INSERT INTO mail_recipients (mail_id, account_id, read_at, claimed_at) SELECT ?, id, NULL, NULL FROM accounts WHERE player_code = ?', args: [id, resolved.codes[0]] };
    } else {
      recipientStep = { sql: 'INSERT INTO mail_recipients (mail_id, account_id, read_at, claimed_at) SELECT ?, id, NULL, NULL FROM accounts WHERE player_code IN (' + resolved.codes.map(() => '?').join(', ') + ')', args: [id, ...resolved.codes] };
    }
    const steps = [
      { sql: 'INSERT INTO mail_messages (id, mail_type, title, body, rewards_json, expires_at, created_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', args: [id, mailType, title, body, JSON.stringify(rewards), expiresAt, ts, idempotencyKey] },
      recipientStep,
      { sql: 'SELECT COUNT(*) FROM mail_recipients WHERE mail_id = ?', args: [id] },
    ];
    const tx = await runTransaction(steps, results =>
      results.length === 3 && results.every(r => r && r.ok) && Number(results[2].rows?.[0]?.[0] || 0) > 0
        ? { action: 'commit', classification: 'mail-send', detail: { recipients: Number(results[2].rows[0][0]) } }
        : { action: 'rollback', outcome: 'failed', why: 'mail-no-recipients' });
    if (tx.outcome !== 'committed') {
      // A concurrent send with the same idempotency key may have won
      // the unique index; report that mail instead of an error.
      if (idempotencyKey) {
        try {
          const existing = await findMailByIdempotencyKey(idempotencyKey);
          if (existing) return { ok: true, duplicate: true, id: existing.id, recipients: existing.recipients, createdAt: existing.createdAt };
        } catch (e) { /* fall through to the generic failure */ }
      }
      if (tx.outcome === 'failed' && tx.why === 'mail-no-recipients') return { ok: false, category: 'no-recipients' };
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true, id, recipients: Number(tx.detail?.recipients || 0), createdAt: ts };
  }

  // Distribution history for the management tool: newest first, with
  // per-mail recipient and claim counts and the validated reward list.
  async function adminListMail(limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const lim = Math.max(1, Math.min(200, Math.floor(Number(limit)) || 50));
    const off = Math.max(0, Math.floor(Number(offset)) || 0);
    try {
      const rows = await exec('SELECT m.id, m.mail_type, m.title, m.expires_at, m.created_at, m.rewards_json, (SELECT COUNT(*) FROM mail_recipients r WHERE r.mail_id = m.id), (SELECT COUNT(*) FROM mail_recipients r WHERE r.mail_id = m.id AND r.claimed_at IS NOT NULL) FROM mail_messages m ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?', [lim, off]);
      const total = await exec('SELECT COUNT(*) FROM mail_messages');
      const mails = rows.rows.map(row => {
        let rewards = [];
        try { rewards = normalizeMailRewards(JSON.parse(row[5] || '[]')) || []; } catch (e) { rewards = []; }
        return { id: row[0], type: row[1], title: row[2],
          expiresAt: row[3] == null ? null : Number(row[3]), createdAt: Number(row[4]),
          rewards, recipients: Number(row[6] || 0), claimedCount: Number(row[7] || 0) };
      });
      return { ok: true, mails, total: Number(total.rows[0]?.[0] || 0) };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  // Pre-send check: how many accounts a send with this target would
  // reach, with the same code validation as the send itself.
  async function adminMailRecipientsCount(input) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const b = input && typeof input === 'object' ? input : {};
    const resolved = await resolveMailTarget(b);
    if (!resolved.ok) return resolved;
    try {
      if (resolved.target === 'all') {
        const r = await exec('SELECT COUNT(*) FROM accounts');
        return { ok: true, target: 'all', recipients: Number(r.rows[0]?.[0] || 0) };
      }
      return { ok: true, target: 'player_codes', recipients: resolved.codes.length, player_codes: resolved.codes };
    } catch (e) { return { ok: false, category: 'unavailable' }; }
  }

  async function friendState(a, b) {
    const f = await exec('SELECT COUNT(*) FROM friends WHERE account_id = ? AND friend_id = ?', [a, b]);
    if (f.rows[0][0] > 0) return 'friends';
    const out = await exec('SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND to_id = ?', [a, b]);
    if (out.rows[0][0] > 0) return 'outgoing';
    const inc = await exec('SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND to_id = ?', [b, a]);
    if (inc.rows[0][0] > 0) return 'incoming';
    return 'none';
  }

  async function sendFriendRequest(fromId, targetCode) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const t = await findAccountByPlayerCode(targetCode);
    if (!t.ok) return { ok: false, category: t.category };
    if (t.account.id === fromId) return { ok: false, category: 'self' };
    let st;
    try {
      st = await friendState(fromId, t.account.id);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (st === 'friends') return { ok: false, category: 'already-friends' };
    if (st === 'outgoing') return { ok: false, category: 'already-requested' };
    if (st === 'incoming') {
      // They already asked us: sending back counts as accepting.
      const r = await respondFriendRequest(fromId, t.account.id, true);
      return r.ok ? { ok: true, accepted: true, account: t.account } : r;
    }
    try {
      await exec('INSERT INTO friend_requests (from_id, to_id, created_at) VALUES (?, ?, ?)', [fromId, t.account.id, now()]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true, accepted: false, account: t.account };
  }

  async function respondFriendRequest(accountId, fromAccountId, accept) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    let chk;
    try {
      chk = await exec('SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND to_id = ?', [fromAccountId, accountId]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    if (!chk.rows.length || chk.rows[0][0] === 0) return { ok: false, category: 'no-request' };
    const ts = now();
    const steps = accept ? [
      { sql: 'INSERT OR IGNORE INTO friends (account_id, friend_id, created_at) VALUES (?, ?, ?)', args: [accountId, fromAccountId, ts] },
      { sql: 'INSERT OR IGNORE INTO friends (account_id, friend_id, created_at) VALUES (?, ?, ?)', args: [fromAccountId, accountId, ts] },
      { sql: 'DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', args: [fromAccountId, accountId] },
      { sql: 'SELECT (SELECT COUNT(*) FROM friends WHERE account_id = ? AND friend_id = ?), (SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND to_id = ?)', args: [accountId, fromAccountId, fromAccountId, accountId] },
    ] : [
      { sql: 'DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', args: [fromAccountId, accountId] },
      { sql: 'SELECT (SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND to_id = ?)', args: [fromAccountId, accountId] },
    ];
    const verify = (results) => {
      const bad = results.find(r => !r || !r.ok);
      if (bad) return { action: 'rollback', outcome: 'failed', why: 'step-error' };
      const row = results[results.length - 1].rows[0] || [];
      if (accept) return row[0] === 1 && row[1] === 0 ? { action: 'commit', classification: 'friend-accepted' } : { action: 'rollback', outcome: 'failed', why: 'verify-counts' };
      return row[0] === 0 ? { action: 'commit', classification: 'friend-declined' } : { action: 'rollback', outcome: 'failed', why: 'verify-counts' };
    };
    const res = await runTransaction(steps, verify);
    if (res.outcome === 'committed') return { ok: true };
    if (res.outcome === 'unknown') return { ok: false, category: 'unknown' };
    return { ok: false, category: 'unavailable' };
  }

  async function removeFriend(accountId, friendAccountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      await exec('DELETE FROM friends WHERE account_id = ? AND friend_id = ?', [accountId, friendAccountId]);
      await exec('DELETE FROM friends WHERE account_id = ? AND friend_id = ?', [friendAccountId, accountId]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true };
  }

  async function listFriends(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    let fr, inc, out;
    try {
      fr = await exec('SELECT a.id, a.player_code, a.name, st.equipped_title FROM friends f JOIN accounts a ON a.id = f.friend_id LEFT JOIN account_settings st ON st.account_id = a.id WHERE f.account_id = ? ORDER BY a.name', [accountId]);
      inc = await exec('SELECT a.id, a.player_code, a.name, st.equipped_title FROM friend_requests r JOIN accounts a ON a.id = r.from_id LEFT JOIN account_settings st ON st.account_id = a.id WHERE r.to_id = ? ORDER BY r.created_at', [accountId]);
      out = await exec('SELECT a.id, a.player_code, a.name, st.equipped_title FROM friend_requests r JOIN accounts a ON a.id = r.to_id LEFT JOIN account_settings st ON st.account_id = a.id WHERE r.from_id = ? ORDER BY r.created_at', [accountId]);
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    const pub = row => ({ accountId: row[0], player_code: row[1], name: row[2], title: sanitizeTitle(row[3]) });
    return { ok: true, friends: fr.rows.map(pub), incoming: inc.rows.map(pub), outgoing: out.rows.map(pub) };
  }


  // ---- Daily missions ----
  // Five missions per player per day (light x2, medium x2, heavy x1),
  // drawn deterministically from account id + mission day, so the set
  // is stable all day and differs between players. The mission day
  // rolls over at 04:00 JST.
  const DAILY_MISSIONS = [
    { id: 'login',    tier: 'light',  kind: 'login',    target: 1, label: 'ログインする', reward: { type: 'shard', count: 2 } },
    { id: 'hand1',    tier: 'light',  kind: 'hand',     target: 1, label: '1局対局する', reward: { type: 'shard', count: 2 } },
    { id: 'riichi1',  tier: 'light',  kind: 'riichi',   target: 1, label: 'リーチする', reward: { type: 'shard', count: 2 } },
    { id: 'call1',    tier: 'light',  kind: 'call',     target: 1, label: '鳴く（チー・ポン・カン）', reward: { type: 'shard', count: 2 } },
    { id: 'gacha1',   tier: 'light',  kind: 'gacha',    target: 1, label: 'ガチャを引く', reward: { type: 'shard', count: 2 } },
    { id: 'win1',     tier: 'medium', kind: 'win',      target: 1, label: '1回和了する', reward: { type: 'ticket', count: 1 } },
    { id: 'tsumo1',   tier: 'medium', kind: 'tsumoWin', target: 1, label: 'ツモで和了する', reward: { type: 'ticket', count: 1 } },
    { id: 'ron1',     tier: 'medium', kind: 'ronWin',   target: 1, label: 'ロンで和了する', reward: { type: 'ticket', count: 1 } },
    { id: 'match1',   tier: 'medium', kind: 'match',    target: 1, label: '対局を最後まで終える', reward: { type: 'ticket', count: 1 } },
    { id: 'spectate1',tier: 'medium', kind: 'spectate', target: 1, label: '対局を観戦する', reward: { type: 'ticket', count: 1 } },
    { id: 'win2',     tier: 'heavy',  kind: 'win',      target: 2, label: '2回和了する', reward: { type: 'ticket', count: 2 } },
    { id: 'first1',   tier: 'heavy',  kind: 'first',    target: 1, label: '1位で対局を終える', reward: { type: 'ticket', count: 2 } },
    { id: 'mangan1',  tier: 'heavy',  kind: 'mangan',   target: 1, label: '満貫以上であがる', reward: { type: 'ticket', count: 2 } },
  ];
  function missionDay(nowMs) {
    const jst = new Date((nowMs || now()) + 9 * 3600000 - 4 * 3600000);
    return jst.toISOString().slice(0, 10);
  }
  function dailyMissionSet(accountId, day) {
    let h = 2166136261;
    const seedText = accountId + '|' + day;
    for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 16777619);
    let v = h >>> 0 || 1;
    const rand = () => { v += 0x6D2B79F5; let t = v; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = (tier, n) => {
      const pool = DAILY_MISSIONS.filter(m => m.tier === tier).slice();
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp; }
      return pool.slice(0, n);
    };
    return [...pick('light', 2), ...pick('medium', 2), ...pick('heavy', 1)];
  }
  async function getDailyMissions(accountId, nowMs) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const day = missionDay(nowMs);
    const set = dailyMissionSet(accountId, day);
    let rows = [];
    try {
      const r = await exec('SELECT mission_id, progress, claimed FROM daily_missions WHERE account_id = ? AND day = ?', [accountId, day]);
      rows = r.rows;
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    const byId = new Map(rows.map(row => [row[0], { progress: row[1] || 0, claimed: !!row[2] }]));
    return { ok: true, day, missions: set.map(m => {
      const st = byId.get(m.id) || { progress: 0, claimed: false };
      return { id: m.id, tier: m.tier, label: m.label, target: m.target,
        progress: Math.min(st.progress, m.target), done: st.progress >= m.target,
        claimed: st.claimed, reward: m.reward };
    }) };
  }
  async function bumpDailyMission(accountId, kind, amount) {
    if (!config.enabled || !accountId) return { ok: false, category: 'disabled' };
    const day = missionDay();
    const targets = dailyMissionSet(accountId, day).filter(m => m.kind === kind);
    if (!targets.length) return { ok: true, bumped: 0 };
    const n = Number.isInteger(amount) && amount > 0 ? amount : 1;
    try {
      for (const m of targets) {
        await exec('INSERT INTO daily_missions (account_id, day, mission_id, progress, claimed) VALUES (?, ?, ?, ?, 0) ON CONFLICT(account_id, day, mission_id) DO UPDATE SET progress = daily_missions.progress + excluded.progress',
          [accountId, day, m.id, n]);
      }
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, bumped: targets.length };
  }
  async function claimDailyMission(accountId, missionId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const day = missionDay();
    const m = dailyMissionSet(accountId, day).find(x => x.id === missionId);
    if (!m) return { ok: false, category: 'not-found' };
    let row;
    try {
      const r = await exec('SELECT progress, claimed FROM daily_missions WHERE account_id = ? AND day = ? AND mission_id = ?', [accountId, day, missionId]);
      row = r.rows[0];
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    if (!row || (row[0] || 0) < m.target) return { ok: false, category: 'not-done' };
    if (row[1]) return { ok: false, category: 'already-claimed' };
    try {
      const upd = await exec('UPDATE daily_missions SET claimed = 1 WHERE account_id = ? AND day = ? AND mission_id = ? AND claimed = 0', [accountId, day, missionId]);
      if (!upd.affected) return { ok: false, category: 'already-claimed' };
      if (m.reward.type === 'ticket') {
        await exec('INSERT INTO account_settings (account_id, gacha_tickets, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET gacha_tickets = account_settings.gacha_tickets + excluded.gacha_tickets, updated_at = excluded.updated_at', [accountId, m.reward.count, now()]);
      } else {
        await addGachaShards(accountId, m.reward.count, now());
      }
    } catch (e) { return { ok: false, category: 'unavailable' }; }
    return { ok: true, reward: m.reward };
  }

  async function ensureSchema() {
    const requests = SCHEMA.map(sql => execRequest(sql));
    requests.push({ type: 'close' });
    const out = await pipeline(requests);
    if (out.results.some(r => !r || !r.ok)) throw new DbError('sql');
    // Migrations for databases created before later columns existed:
    // add each column to the existing table. A duplicate-column error
    // simply means the column is already there, so it is ignored.
    // Rename the Ron effect's persistent ID without losing existing ownership,
    // redemption codes, or equipped state. Safe to run on every startup.
    const renameRonIssen = await runTransaction([
      { sql: "INSERT OR IGNORE INTO account_perks (account_id, perk_id, granted_at) SELECT account_id, 'ron_issen', granted_at FROM account_perks WHERE perk_id = 'ron_dragon'" },
      { sql: "DELETE FROM account_perks WHERE perk_id = 'ron_dragon'" },
      { sql: "UPDATE account_settings SET equipped_ron = 'ron_issen' WHERE equipped_ron = 'ron_dragon'" },
      { sql: "UPDATE codes SET perk_id = 'ron_issen' WHERE perk_id = 'ron_dragon'" },
    ], results => results.every(r => r && r.ok)
      ? { action: 'commit', classification: 'ron-issen-id-migration' }
      : { action: 'rollback', outcome: 'failed', why: 'ron-issen-id-migration-step' });
    if (renameRonIssen.outcome !== 'committed') throw new DbError('sql');

    for (const ddl of [
      'ALTER TABLE accounts ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE accounts ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN equipped_title TEXT',
      'ALTER TABLE account_settings ADD COLUMN stat_ron INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN stat_tsumo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN stat_yakuman INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN stat_riichi INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN stat_ippatsu INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN gacha_pity INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN gacha_tickets INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN gacha_pity_tsumo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE account_settings ADD COLUMN gacha_shards INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE mail_messages ADD COLUMN idempotency_key TEXT',
    ]) {
      try { await exec(ddl); } catch (e) { /* already migrated */ }
    }
    // Unique index backing admin-mail idempotency keys. Created after
    // the ALTER above so databases whose mail_messages predates the
    // column migrate cleanly. NULL keys never collide (SQLite treats
    // NULLs as distinct), so keyless sends stay unaffected.
    try { await exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_messages_idempotency ON mail_messages (idempotency_key)'); } catch (e) { /* already present */ }
  }

  async function bootRecord() {
    const ts = now();
    const res = await runTransaction(
      [{ sql: "INSERT INTO meta (key, boots, last_boot_at) VALUES ('boot', 1, ?) ON CONFLICT(key) DO UPDATE SET boots = meta.boots + 1, last_boot_at = excluded.last_boot_at", args: [ts] }],
      (results) => (results.every(r => r && r.ok) ? { action: 'commit', classification: 'boot' } : { action: 'rollback', outcome: 'failed', why: 'step-error' })
    );
    if (res.outcome !== 'committed') throw new DbError('sql');
  }

  function armRetryTimer(delay) {
    state.nextRetryAt = now() + delay;
    state.retryTimer = timers.setTimeout(onRetryTimer, delay);
    if (state.retryTimer && state.retryTimer.unref) state.retryTimer.unref();
  }

  function onRetryTimer() {
    state.retryTimer = null;
    state.nextRetryAt = 0;
    const attemptsBefore = state.attempts;
    Promise.resolve(init()).then(() => {
      if (state.mode === 'ok' || state.inFlight || state.retryTimer) return;
      if (state.attempts !== attemptsBefore) return; // an attempt ran; its outcome owns scheduling
      // The fired timer could not start an attempt (the minimum interval
      // had not elapsed because an explicit attempt interleaved). Re-arm
      // for the remaining wait so the retry chain stays alive. This does
      // not consume auto-retry budget and never stacks a second timer.
      const remaining = RETRY_MIN_INTERVAL_MS - (now() - state.lastAttemptAt);
      armRetryTimer(Math.max(remaining, 1000));
    });
  }

  function scheduleAutoRetry() {
    if (state.retryTimer) return; // at most one pending auto retry
    if (state.autoRetriesUsed >= AUTO_RETRY_DELAYS_MS.length) return; // budget spent
    const delay = AUTO_RETRY_DELAYS_MS[state.autoRetriesUsed];
    state.autoRetriesUsed += 1;
    armRetryTimer(delay);
  }

  async function attemptBoot() {
    const t0 = now();
    await exec('SELECT 1');
    await ensureSchema();
    await bootRecord();
    log('account system: enabled (self-check ok, ' + (now() - t0) + 'ms)');
  }

  // Boot sequence: self-check, schema, boot record. Never rejects; any
  // failure leaves the account system down and the game server untouched.
  // Safe to call repeatedly: concurrent calls share one attempt, attempts
  // are at least RETRY_MIN_INTERVAL_MS apart, and failed boots schedule a
  // bounded number of automatic retries (see AUTO_RETRY_DELAYS_MS). If a
  // retry timer fires while the minimum interval has not yet elapsed (an
  // explicit attempt interleaved), it re-arms for the remaining wait
  // instead of dropping the chain. After the auto-retry budget is spent,
  // an explicit init() call can still recover the system. Disabled
  // configurations never fetch and never schedule retries.
  async function init() {
    if (!config.enabled) {
      state.mode = 'disabled';
      if (!state.disabledLogged) {
        state.disabledLogged = true;
        log('account system: disabled (' + config.reason + ')');
      }
      return status();
    }
    if (state.mode === 'ok') return status();
    if (state.inFlight) return state.inFlight;
    if (state.lastAttemptAt && now() - state.lastAttemptAt < RETRY_MIN_INTERVAL_MS) return status();
    state.lastAttemptAt = now();
    state.attempts += 1;
    state.inFlight = (async () => {
      try {
        await attemptBoot();
        state.mode = 'ok';
        if (state.retryTimer) {
          timers.clearTimeout(state.retryTimer);
          state.retryTimer = null;
          state.nextRetryAt = 0;
        }
      } catch (e) {
        state.mode = 'down';
        log('account system: unavailable (' + (e && e.category ? e.category : 'error') + ')');
        scheduleAutoRetry();
      } finally {
        state.inFlight = null;
      }
      return status();
    })();
    return state.inFlight;
  }

  function status() {
    return {
      configured: config.enabled,
      reason: config.reason,
      mode: state.mode,
      breakerOpen: breakerOpen(),
      failures: state.failures,
      attempts: state.attempts,
      autoRetriesUsed: state.autoRetriesUsed,
      nextRetryAt: state.nextRetryAt || null,
    };
  }
  // ------------------------------------------------------------------
  // Admin operations (for the management-tool API in server.js). Same
  // rules as every other operation in this layer: bound parameters
  // only, coarse error categories. Codes exist in the DB only as
  // SHA-256 hashes (see redeemCode), so a plaintext code can never be
  // recovered by listing; it is returned exactly once, at issuance.
  // The accounts schema has no suspend/ban flag, so the only
  // account-level sanction available here is revoking the account's
  // sessions (forced logout). Later additions: guest->formal flag
  // promotion (flag only — the admin never sets a player's
  // credentials; self-service registration lives in
  // registerCredentials), a
  // DB-side admin flag (accounts.is_admin, OR-ed with the server's
  // ADMIN_PLAYER_CODES env list), perk revocation, and title
  // grant/revoke via account_title_overrides.
  function generateBonusCode() {
    let out = '';
    for (let i = 0; i < 16; i++) out += PLAYER_CODE_ALPHABET[crypto.randomInt(PLAYER_CODE_ALPHABET.length)];
    return out;
  }

  async function adminIssueCodes(perkId, count) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const perk = PERKS_BY_ID.get(perkId) || CODE_TICKET_REWARDS[perkId];
    if (!perk) return { ok: false, category: 'invalid-perk' };
    const n = Math.floor(Number(count));
    if (!Number.isFinite(n) || n < 1 || n > 100) return { ok: false, category: 'invalid-count' };
    const issued = [];
    try {
      for (let i = 0; i < n; i++) {
        let done = false;
        for (let attempt = 0; attempt < 5 && !done; attempt++) {
          const code = generateBonusCode();
          const hash = sha256Hex(code);
          const exists = await exec('SELECT COUNT(*) FROM codes WHERE code_hash = ?', [hash]);
          if (exists.rows[0] && exists.rows[0][0] > 0) continue; // hash collision: regenerate
          await exec('INSERT INTO codes (code_hash, perk_id, used_by, used_at, created_at) VALUES (?, ?, NULL, NULL, ?)', [hash, perk.id, now()]);
          issued.push({ code, perk_id: perk.id });
          done = true;
        }
        if (!done) return { ok: false, category: 'unavailable' };
      }
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
    return { ok: true, codes: issued };
  }

  // filter: 'all' | 'used' | 'unused'. Rows carry the code_hash (the
  // only identifier a stored code has) plus redemption info.
  async function adminListCodes(filter, limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const f = filter === 'used' || filter === 'unused' ? filter : 'all';
    try {
      const r = await exec("SELECT c.code_hash, c.perk_id, c.used_by, c.used_at, c.created_at, a.player_code, a.name FROM codes c LEFT JOIN accounts a ON a.id = c.used_by WHERE (? = 'all' OR (? = 'used' AND c.used_by IS NOT NULL) OR (? = 'unused' AND c.used_by IS NULL)) ORDER BY c.created_at DESC, c.code_hash LIMIT ? OFFSET ?", [f, f, f, limit + 1, offset]);
      const rows = r.rows.map(row => ({ code_hash: row[0], perk_id: row[1], used_by: row[2], used_at: row[3], created_at: row[4], used_by_player_code: row[5], used_by_name: row[6] }));
      return { ok: true, codes: rows.slice(0, limit), hasMore: rows.length > limit };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Disabling = deleting the row, and only while it is still unused:
  // a redeemed code is history and stays. No schema change needed.
  async function adminDisableCode(codeHash) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    if (typeof codeHash !== 'string' || !/^[0-9a-f]{64}$/.test(codeHash)) return { ok: false, category: 'invalid' };
    try {
      const r = await exec('DELETE FROM codes WHERE code_hash = ? AND used_by IS NULL', [codeHash]);
      if (r.affected === 1) return { ok: true };
      const chk = await exec('SELECT used_by FROM codes WHERE code_hash = ?', [codeHash]);
      if (!chk.rows.length) return { ok: false, category: 'not-found' };
      return { ok: false, category: 'already-used' };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Redemption history is the codes table itself: rows with used_by
  // set, joined to the redeeming account.
  async function adminListRedemptions(limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const r = await exec('SELECT c.code_hash, c.perk_id, c.used_at, a.id, a.player_code, a.name FROM codes c JOIN accounts a ON a.id = c.used_by WHERE c.used_by IS NOT NULL ORDER BY c.used_at DESC LIMIT ? OFFSET ?', [limit + 1, offset]);
      const rows = r.rows.map(row => ({ code_hash: row[0], perk_id: row[1], used_at: row[2], account_id: row[3], player_code: row[4], name: row[5] }));
      return { ok: true, redemptions: rows.slice(0, limit), hasMore: rows.length > limit };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  async function adminSearchAccounts(query, limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const q = typeof query === 'string' ? query.trim() : '';
    const pattern = '%' + q.replace(/[\\%_]/g, ch => '\\' + ch) + '%';
    try {
      const r = await exec("SELECT a.id, a.player_code, a.name, a.is_guest, a.username, a.created_at, a.is_admin FROM accounts a WHERE (? = '' OR a.player_code LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\') ORDER BY a.created_at DESC LIMIT ? OFFSET ?", [q, pattern, pattern, limit + 1, offset]);
      const rows = r.rows.map(row => ({ id: row[0], player_code: row[1], name: row[2], is_guest: !!row[3], username: row[4], created_at: row[5], is_admin: !!row[6] }));
      return { ok: true, players: rows.slice(0, limit), hasMore: rows.length > limit };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Recently-online list (admin tool): last_seen_at is stamped by the
  // server (throttled to one write per minute per account) whenever an
  // account shows authenticated activity or polls a room it sits in.
  async function touchLastSeen(accountId, nowMs) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      await exec('UPDATE accounts SET last_seen_at = ? WHERE id = ? AND last_seen_at < ?', [nowMs, accountId, nowMs]);
      return { ok: true };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  async function listRecentlyActive(sinceMs, limit) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const lim = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
    try {
      const r = await exec('SELECT id, player_code, name, is_guest, username, is_admin, last_seen_at, created_at FROM accounts WHERE last_seen_at >= ? ORDER BY last_seen_at DESC LIMIT ?', [sinceMs, lim]);
      const rows = r.rows.map(row => ({ id: row[0], player_code: row[1], name: row[2], is_guest: !!row[3], username: row[4], is_admin: !!row[5], last_seen_at: row[6], created_at: row[7] }));
      return { ok: true, players: rows };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // PHASE 3-2: read the caller's own match statistics (the stats table
  // plus the placement distribution from counted match_records).
  // Read-only; only ever called with the session owner's account id.
  async function getMatchStats(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const st = await exec('SELECT games, hands, agari, ron_count, tsumo_count, first_count FROM stats WHERE account_id = ?', [accountId]);
      const pl = await exec('SELECT placement, COUNT(*) FROM match_records WHERE account_id = ? AND counted = 1 GROUP BY placement', [accountId]);
      const srow = st.rows[0] || [0, 0, 0, 0, 0, 0];
      const placements = { 1: 0, 2: 0, 3: 0, 4: 0 };
      for (const row of pl.rows) {
        const p = Number(row[0]);
        if (p >= 1 && p <= 4) placements[p] = Number(row[1]) || 0;
      }
      return { ok: true, stats: { games: srow[0], hands: srow[1], agari: srow[2], ron: srow[3], tsumo: srow[4], first: srow[5] }, placements };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // PHASE 3-2: the caller's own match history, newest first. Only
  // counted records are visible. limit/offset are clamped here as well
  // as at the HTTP layer (limit max 50, offset max 10000).
  async function listMatchRecords(accountId, limit, offset) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const lim = Math.min(50, Math.max(1, Math.floor(Number(limit) || 20)));
    const off = Math.min(10000, Math.max(0, Math.floor(Number(offset) || 0)));
    try {
      const r = await exec('SELECT match_id, seat, final_score, placement, hands_played, agari_count, ron_count, tsumo_count, ended_at FROM match_records WHERE account_id = ? AND counted = 1 ORDER BY ended_at DESC, match_id DESC LIMIT ? OFFSET ?', [accountId, lim + 1, off]);
      const rows = r.rows.map(row => ({ matchId: row[0], seat: row[1], finalScore: row[2], placement: row[3], handsPlayed: row[4], agariCount: row[5], ronCount: row[6], tsumoCount: row[7], endedAt: row[8] }));
      return { ok: true, matches: rows.slice(0, lim), hasMore: rows.length > lim };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  async function adminGetAccount(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const a = await exec('SELECT id, player_code, name, is_guest, username, created_at, is_admin FROM accounts WHERE id = ?', [accountId]);
      if (!a.rows.length) return { ok: false, category: 'not-found' };
      const row = a.rows[0];
      const st = await exec('SELECT games, hands, agari, ron_count, tsumo_count, first_count FROM stats WHERE account_id = ?', [accountId]);
      const set = await exec('SELECT equipped_ron, equipped_tsumo, equipped_title, gacha_tickets FROM account_settings WHERE account_id = ?', [accountId]);
      const sess = await exec('SELECT COUNT(*) FROM sessions WHERE account_id = ?', [accountId]);
      const perksRes = await listPerks(accountId);
      const srow = st.rows[0] || [0, 0, 0, 0, 0, 0];
      const setrow = set.rows[0] || [null, null, null, 0];
      // Title state for the management tool: full catalog with this
      // account's effective unlock state (derived + admin overrides).
      // The admin flag fed in here is the DB flag only; the server
      // OR-s the env list into the top-level is_admin field.
      const titlesRes = await listTitles(accountId, { admin: !!row[6] }).catch(() => ({ ok: false }));
      return {
        ok: true,
        player: {
          id: row[0], player_code: row[1], name: row[2], is_guest: !!row[3], username: row[4], created_at: row[5],
          is_admin: !!row[6],
          has_credentials: !!row[4],
          stats: { games: srow[0], hands: srow[1], agari: srow[2], ron_count: srow[3], tsumo_count: srow[4], first_count: srow[5] },
          equipped: { ron: setrow[0], tsumo: setrow[1], title: setrow[2] },
          gacha_tickets: setrow[3] || 0,
          perks: perksRes.ok ? perksRes.perks : [],
          titles: titlesRes.ok ? titlesRes.titles : [],
          active_sessions: sess.rows[0] ? sess.rows[0][0] : 0,
        },
      };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Forced logout: delete every session of the account and drop the
  // in-memory verification cache entries for it.
  async function adminRevokeSessions(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const chk = await exec('SELECT COUNT(*) FROM accounts WHERE id = ?', [accountId]);
      if (!chk.rows.length || !chk.rows[0][0]) return { ok: false, category: 'not-found' };
      const r = await exec('DELETE FROM sessions WHERE account_id = ?', [accountId]);
      cacheInvalidateAccount(accountId);
      return { ok: true, revoked: r.affected };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  /*
   * Admin password reset (forgot-password support). There is no
   * mail channel in this system, so recovery is an operator action:
   * the admin sets a NEW password on a formally registered account.
   * The password passes the same validatePassword policy as the
   * player's own registration and is stored with the same scrypt
   * hashing; the plaintext is never stored or logged. Only accounts
   * that already have credentials can be reset (a guest has no
   * password to lose): category 'no-credentials'. On success every
   * session of the account is deleted (the same mechanism as
   * adminRevokeSessions), so devices still signed in under the old
   * password are signed out. Categories: 'invalid-password'
   * (detail = validation code) | 'not-found' | 'no-credentials' |
   * 'disabled' | 'unavailable'.
   */
  async function adminResetPassword(accountId, rawPassword) {
    const vp = validatePassword(rawPassword);
    if (!vp.ok) return { ok: false, category: 'invalid-password', detail: vp.code };
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const cur = await exec('SELECT username, password_hash FROM accounts WHERE id = ?', [accountId]);
      if (!cur.rows.length) return { ok: false, category: 'not-found' };
      if (!cur.rows[0][0] || !cur.rows[0][1]) return { ok: false, category: 'no-credentials' };
      const passwordHash = await hashPassword(rawPassword);
      const r = await exec('UPDATE accounts SET password_hash = ? WHERE id = ?', [passwordHash, accountId]);
      if (r.affected !== 1) return { ok: false, category: 'unavailable' };
      const del = await exec('DELETE FROM sessions WHERE account_id = ?', [accountId]);
      cacheInvalidateAccount(accountId);
      return { ok: true, sessionsRevoked: del.affected };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  async function adminGrantPerk(accountId, perkId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const perk = PERKS_BY_ID.get(perkId);
    if (!perk) return { ok: false, category: 'invalid-perk' };
    try {
      const chk = await exec('SELECT COUNT(*) FROM accounts WHERE id = ?', [accountId]);
      if (!chk.rows.length || !chk.rows[0][0]) return { ok: false, category: 'not-found' };
      const r = await exec('INSERT OR IGNORE INTO account_perks (account_id, perk_id, granted_at) VALUES (?, ?, ?)', [accountId, perk.id, now()]);
      if (r.affected === 1) return { ok: true, granted: true };
      return { ok: true, granted: false, alreadyOwned: true };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Shared row read for the admin mutations below (null when absent).
  async function adminReadAccount(accountId) {
    const a = await exec('SELECT id, player_code, name, is_guest, username, created_at, is_admin FROM accounts WHERE id = ?', [accountId]);
    if (!a.rows.length) return null;
    const row = a.rows[0];
    return { id: row[0], playerCode: row[1], name: row[2], isGuest: !!row[3], username: row[4], createdAt: row[5], isAdmin: !!row[6] };
  }

  // Single-column account_settings write (the same upsert pattern as
  // equipPerk / equipTitle). `col` is only ever a fixed literal from
  // this file ('equipped_ron' | 'equipped_tsumo' | 'equipped_title'),
  // never user input.
  async function adminSetSettingColumn(accountId, col, value) {
    await exec(`INSERT INTO account_settings (account_id, ${col}, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET ${col} = excluded.${col}, updated_at = excluded.updated_at`, [accountId, value, now()]);
  }

  /*
   * Guest -> formal promotion (flag only). Unlike the player's own
   * registration (registerCredentials), this never sets username /
   * password_hash: "formal" here means exactly the is_guest flag the
   * client already renders as 正式, and has_credentials stays false
   * so the two paths remain distinguishable. The admin never sets
   * credentials on a player's behalf; the promotion touches only the
   * flag and the session-cache copies of it.
   */
  async function adminPromoteToFormal(accountId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const acc = await adminReadAccount(accountId);
      if (!acc) return { ok: false, category: 'not-found' };
      if (!acc.isGuest) return { ok: true, changed: false, alreadyFormal: true };
      const r = await exec('UPDATE accounts SET is_guest = 0 WHERE id = ? AND is_guest = 1', [accountId]);
      if (r.affected !== 1) return { ok: false, category: 'unavailable' };
      for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.isGuest = false;
      return { ok: true, changed: true };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  /*
   * Set / clear the DB-side admin flag (accounts.is_admin). The
   * server OR-s this with its ADMIN_PLAYER_CODES env list, so
   * demoting here never strips an env-listed admin, and this flag
   * plays no role in the admin API's own key authentication.
   * Demotion also clears an equipped 'admin' title, whose unlock the
   * flag provided (when the flag actually changed).
   */
  async function adminSetAdmin(accountId, flag) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const target = flag ? 1 : 0;
    try {
      const acc = await adminReadAccount(accountId);
      if (!acc) return { ok: false, category: 'not-found' };
      const changed = acc.isAdmin !== !!target;
      let titleCleared = false;
      if (changed) {
        const r = await exec('UPDATE accounts SET is_admin = ? WHERE id = ?', [target, accountId]);
        if (r.affected !== 1) return { ok: false, category: 'unavailable' };
        for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.isAdmin = !!target;
        if (!target) {
          const s = await exec('SELECT equipped_title FROM account_settings WHERE account_id = ?', [accountId]);
          if (s.rows.length && s.rows[0][0] === 'admin') {
            await adminSetSettingColumn(accountId, 'equipped_title', null);
            for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.title = null;
            titleCleared = true;
          }
        }
      }
      return { ok: true, changed, is_admin: !!target, titleCleared };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  /*
   * Revoke an owned perk (the counterpart of adminGrantPerk). The
   * ownership row is deleted; if the perk was equipped, its slot is
   * cleared, and if the equipped title was unlocked by this perk
   * (directly or via a collection milestone) and that unlock is now
   * gone, the title is unequipped too. Stat / free / admin titles
   * cannot be affected by a perk revocation and are left alone.
   * Categories: 'invalid-perk' | 'not-found' | 'not-owned' |
   * 'disabled' | 'unavailable'.
   */
  async function adminRevokePerk(accountId, perkId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const perk = PERKS_BY_ID.get(perkId);
    if (!perk) return { ok: false, category: 'invalid-perk' };
    try {
      const acc = await adminReadAccount(accountId);
      if (!acc) return { ok: false, category: 'not-found' };
      const del = await exec('DELETE FROM account_perks WHERE account_id = ? AND perk_id = ?', [accountId, perk.id]);
      if (del.affected !== 1) return { ok: false, category: 'not-owned' };
      const s = await exec('SELECT equipped_ron, equipped_tsumo, equipped_title FROM account_settings WHERE account_id = ?', [accountId]);
      const srow = s.rows[0] || [null, null, null];
      const unequipped = [];
      if ((perk.type === 'ron' ? srow[0] : srow[1]) === perk.id) {
        await adminSetSettingColumn(accountId, perk.type === 'ron' ? 'equipped_ron' : 'equipped_tsumo', null);
        unequipped.push(perk.type);
      }
      let titleCleared = false;
      const equippedTitle = sanitizeTitle(srow[2]);
      if (equippedTitle) {
        const t = titleById(equippedTitle);
        if (t && t.perk && t.perk !== 'admin') {
          const got = await titleCtx(accountId, acc.isAdmin);
          if (!titleUnlockedEffective(t, got.ctx)) {
            await adminSetSettingColumn(accountId, 'equipped_title', null);
            titleCleared = true;
          }
        }
      }
      // Sync the session cache with the final stored state.
      const after = await exec('SELECT equipped_ron, equipped_tsumo, equipped_title FROM account_settings WHERE account_id = ?', [accountId]);
      const arow = after.rows[0] || [null, null, null];
      const eq = sanitizeEquipped(arow[0], arow[1]);
      for (const e of sessionCache.values()) if (e.account.id === accountId) { e.account.equipped = eq; e.account.title = sanitizeTitle(arow[2]); }
      return { ok: true, revoked: true, unequipped, titleCleared };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // The title catalog for the management tool, with each title's
  // unlock kind made explicit (free / achievement / perk / admin).
  function adminTitleCatalog() {
    return TITLE_CATALOG.map(t => ({
      id: t.id, name: t.name, desc: titleDesc(t), group: t.group || 'その他',
      kind: t.perk === 'admin' ? 'admin' : t.stat ? 'achievement' : t.perk ? 'perk' : 'free',
      stat: t.stat || null, goal: t.stat ? t.n : null, perk: t.perk || null,
    }));
  }

  /*
   * Grant a title by override. Titles have no ownership table —
   * unlocks are derived (free / lifetime stats / owned perks /
   * admin) — so an admin grant is stored as an override row that
   * wins over the derived state in titleUnlockedEffective. Stats
   * themselves are never rewritten, so achievement counting stays
   * exactly as it was. Categories: 'invalid-title' | 'not-found' |
   * 'disabled' | 'unavailable'.
   */
  async function adminGrantTitle(accountId, titleId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const title = titleById(titleId);
    if (!title) return { ok: false, category: 'invalid-title' };
    try {
      const acc = await adminReadAccount(accountId);
      if (!acc) return { ok: false, category: 'not-found' };
      const cur = await exec('SELECT mode FROM account_title_overrides WHERE account_id = ? AND title_id = ?', [accountId, title.id]);
      const prev = cur.rows.length ? cur.rows[0][0] : null;
      await exec("INSERT INTO account_title_overrides (account_id, title_id, mode, updated_at) VALUES (?, ?, 'grant', ?) ON CONFLICT(account_id, title_id) DO UPDATE SET mode = 'grant', updated_at = excluded.updated_at", [accountId, title.id, now()]);
      return { ok: true, granted: prev !== 'grant', previousOverride: prev };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  /*
   * Revoke a title by override: the title becomes locked regardless
   * of its derived unlock state, until a later grant removes the
   * block. An equipped revoked title is unequipped (stored value and
   * session cache). Categories as in adminGrantTitle.
   */

  /*
   * Test-account cleanup (admin). Deploy smoke tests and manual
   * checks create throwaway guest accounts (names like
   * 'deploy-watch' / 'check') that clutter the player list.
   * Candidates are strictly: guest (never formally registered),
   * not admin, and a name that matches the known test patterns
   * below. A real player who registered or was promoted can never
   * match. Listing is read-only; cleanup re-checks the same
   * predicate per account inside its transaction, so an account
   * that stopped matching between list and delete is kept.
   */
  const TEST_ACCOUNT_PREDICATE = "is_guest = 1 AND is_admin = 0 AND (name IN ('deploy-watch', 'check', 'test', 'テスト') OR name LIKE 'deploy-%' OR TRIM(name) = '')";

  async function adminListTestAccounts() {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    try {
      const r = await exec(
        'SELECT id, player_code, name, created_at, last_seen_at FROM accounts WHERE ' +
        TEST_ACCOUNT_PREDICATE + ' ORDER BY created_at ASC LIMIT 500', []);
      return {
        ok: true,
        accounts: r.rows.map(row => ({
          id: row[0], player_code: row[1], name: row[2],
          created_at: row[3], last_seen_at: row[4],
        })),
      };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  async function adminCleanupTestAccounts(onlyIds) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const listed = await adminListTestAccounts();
    if (!listed.ok) return listed;
    let targets = listed.accounts;
    if (Array.isArray(onlyIds) && onlyIds.length) {
      const want = new Set(onlyIds.filter(x => typeof x === 'string'));
      targets = targets.filter(a => want.has(a.id));
    }
    let deleted = 0;
    const deletedCodes = [];
    for (const acc of targets) {
      const id = acc.id;
      const steps = [
        { sql: 'DELETE FROM sessions WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM account_perks WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM account_settings WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM account_title_overrides WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM account_gacha_state WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM stats WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM match_records WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM mail_recipients WHERE account_id = ?', args: [id] },
        { sql: 'DELETE FROM friends WHERE account_id = ? OR friend_id = ?', args: [id, id] },
        { sql: 'DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?', args: [id, id] },
        { sql: 'UPDATE codes SET used_by = NULL, used_at = NULL WHERE used_by = ?', args: [id] },
        { sql: 'DELETE FROM accounts WHERE id = ? AND ' + TEST_ACCOUNT_PREDICATE, args: [id] },
      ];
      const tx = await runTransaction(steps, results => {
        if (results.every(r => r && r.ok)) return { action: 'commit', classification: 'ok' };
        return { action: 'rollback', outcome: 'failed', why: 'step-failed' };
      });
      if (tx.outcome === 'committed') {
        deleted += 1;
        deletedCodes.push(acc.player_code);
        cacheInvalidateAccount(id);
      }
    }
    return { ok: true, deleted, candidates: targets.length, deletedCodes };
  }

  async function adminRevokeTitle(accountId, titleId) {
    if (!config.enabled) return { ok: false, category: 'disabled' };
    const title = titleById(titleId);
    if (!title) return { ok: false, category: 'invalid-title' };
    try {
      const acc = await adminReadAccount(accountId);
      if (!acc) return { ok: false, category: 'not-found' };
      const got = await titleCtx(accountId, acc.isAdmin);
      const wasUnlocked = titleUnlockedEffective(title, got.ctx);
      await exec("INSERT INTO account_title_overrides (account_id, title_id, mode, updated_at) VALUES (?, ?, 'revoke', ?) ON CONFLICT(account_id, title_id) DO UPDATE SET mode = 'revoke', updated_at = excluded.updated_at", [accountId, title.id, now()]);
      let equippedCleared = false;
      if (got.equipped === title.id) {
        await adminSetSettingColumn(accountId, 'equipped_title', null);
        for (const e of sessionCache.values()) if (e.account.id === accountId) e.account.title = null;
        equippedCleared = true;
      }
      return { ok: true, revoked: true, wasUnlocked, equippedCleared };
    } catch (e) {
      return { ok: false, category: 'unavailable' };
    }
  }

  // Note: exec / runTransaction stay internal. Account features are
  // exposed only as the operations below, so callers can never compose
  // their own SQL against this layer.
  return { config, status, init, exec, runTransaction, recordMatch, matchDigest, getMatchStats, listMatchRecords, createGuestAccount, getAccountBySession, updateAccountName, validatePlayerName, validateUsername, validatePassword, registerCredentials, loginWithCredentials, logoutSession, cacheInvalidateToken, cacheInvalidateAccount, listPerks, redeemCode, equipPerk, listTitles, equipTitle, recordWinStats, grantGachaTicket, getDailyMissions, bumpDailyMission, claimDailyMission, pullGacha, pullGachaMany, gachaState, exchangeGachaShards, adminListGachaMachines, adminCreateGachaMachine, adminUpdateGachaMachine, adminDeleteGachaMachine, getActiveGachaMachine, pullGachaMachine, pullGachaMachineMany, activeGachaMachines, findAccountByPlayerCode, listMailbox, markMailboxRead, claimMailbox, claimMailboxAll, deleteMailbox, adminSendMail, adminListMail, adminMailRecipientsCount, sendFriendRequest, respondFriendRequest, removeFriend, listFriends, normalizeCode, adminIssueCodes, adminListCodes, adminDisableCode, adminListRedemptions, adminSearchAccounts, adminGetAccount, adminRevokeSessions, adminResetPassword, adminGrantPerk, adminPromoteToFormal, adminSetAdmin, adminRevokePerk, adminTitleCatalog, adminGrantTitle, adminRevokeTitle, adminListTestAccounts, adminCleanupTestAccounts, touchLastSeen, listRecentlyActive };
}

// Default instance bound to the real environment. Creating it performs no I/O.
const defaultDb = createDb({});

module.exports = {
  createDb,
  readConfig,
  normalizeUrl,
  matchDigest,
  DbError,
  init: () => defaultDb.init(),
  status: () => defaultDb.status(),
  recordMatch: (payload) => defaultDb.recordMatch(payload),
  getMatchStats: (accountId) => defaultDb.getMatchStats(accountId),
  listMatchRecords: (accountId, limit, offset) => defaultDb.listMatchRecords(accountId, limit, offset),
  createGuestAccount: (name) => defaultDb.createGuestAccount(name),
  getAccountBySession: (token) => defaultDb.getAccountBySession(token),
  updateAccountName: (accountId, name) => defaultDb.updateAccountName(accountId, name),
  validatePlayerName: (raw) => validatePlayerName(raw),
  validateUsername: (raw) => defaultDb.validateUsername(raw),
  validatePassword: (raw) => defaultDb.validatePassword(raw),
  registerCredentials: (accountId, username, password) => defaultDb.registerCredentials(accountId, username, password),
  loginWithCredentials: (username, password) => defaultDb.loginWithCredentials(username, password),
  logoutSession: (token) => defaultDb.logoutSession(token),
  listPerks: (accountId) => defaultDb.listPerks(accountId),
  redeemCode: (accountId, rawCode) => defaultDb.redeemCode(accountId, rawCode),
  equipPerk: (accountId, slot, perkId) => defaultDb.equipPerk(accountId, slot, perkId),
  listTitles: (accountId, opts) => defaultDb.listTitles(accountId, opts),
  equipTitle: (accountId, titleId, opts) => defaultDb.equipTitle(accountId, titleId, opts),
  recordWinStats: (accountId, delta) => defaultDb.recordWinStats(accountId, delta),
  grantGachaTicket: (accountId, count) => defaultDb.grantGachaTicket(accountId, count),
  getDailyMissions: (accountId, nowMs) => defaultDb.getDailyMissions(accountId, nowMs),
  bumpDailyMission: (accountId, kind, amount) => defaultDb.bumpDailyMission(accountId, kind, amount),
  claimDailyMission: (accountId, missionId) => defaultDb.claimDailyMission(accountId, missionId),
  exchangeGachaShards: (accountId, count) => defaultDb.exchangeGachaShards(accountId, count),
  pullGacha: (accountId, rng, type) => defaultDb.pullGacha(accountId, rng, type),
  pullGachaMany: (accountId, count, rng, type) => defaultDb.pullGachaMany(accountId, count, rng, type),
  gachaState: (accountId) => defaultDb.gachaState(accountId),
  adminListGachaMachines: () => defaultDb.adminListGachaMachines(),
  adminCreateGachaMachine: (input) => defaultDb.adminCreateGachaMachine(input),
  adminUpdateGachaMachine: (id, input) => defaultDb.adminUpdateGachaMachine(id, input),
  adminDeleteGachaMachine: (id) => defaultDb.adminDeleteGachaMachine(id),
  getActiveGachaMachine: (id) => defaultDb.getActiveGachaMachine(id),
  pullGachaMachine: (accountId, machine, rng) => defaultDb.pullGachaMachine(accountId, machine, rng),
  pullGachaMachineMany: (accountId, machine, count, rng) => defaultDb.pullGachaMachineMany(accountId, machine, count, rng),
  activeGachaMachines: (nowMs) => defaultDb.activeGachaMachines(nowMs),
  adminIssueCodes: (perkId, count) => defaultDb.adminIssueCodes(perkId, count),
  adminListCodes: (filter, limit, offset) => defaultDb.adminListCodes(filter, limit, offset),
  adminDisableCode: (codeHash) => defaultDb.adminDisableCode(codeHash),
  adminListRedemptions: (limit, offset) => defaultDb.adminListRedemptions(limit, offset),
  adminSearchAccounts: (query, limit, offset) => defaultDb.adminSearchAccounts(query, limit, offset),
  touchLastSeen: (accountId, nowMs) => defaultDb.touchLastSeen(accountId, nowMs),
  listRecentlyActive: (sinceMs, limit) => defaultDb.listRecentlyActive(sinceMs, limit),
  adminGetAccount: (accountId) => defaultDb.adminGetAccount(accountId),
  adminRevokeSessions: (accountId) => defaultDb.adminRevokeSessions(accountId),
  adminResetPassword: (accountId, newPassword) => defaultDb.adminResetPassword(accountId, newPassword),
  adminGrantPerk: (accountId, perkId) => defaultDb.adminGrantPerk(accountId, perkId),
  adminPromoteToFormal: (accountId) => defaultDb.adminPromoteToFormal(accountId),
  adminSetAdmin: (accountId, flag) => defaultDb.adminSetAdmin(accountId, flag),
  adminRevokePerk: (accountId, perkId) => defaultDb.adminRevokePerk(accountId, perkId),
  adminTitleCatalog: () => defaultDb.adminTitleCatalog(),
  adminGrantTitle: (accountId, titleId) => defaultDb.adminGrantTitle(accountId, titleId),
  adminRevokeTitle: (accountId, titleId) => defaultDb.adminRevokeTitle(accountId, titleId),
  adminListTestAccounts: () => defaultDb.adminListTestAccounts(),
  adminCleanupTestAccounts: (onlyIds) => defaultDb.adminCleanupTestAccounts(onlyIds),
  findAccountByPlayerCode: (code) => defaultDb.findAccountByPlayerCode(code),
  listMailbox: (accountId, limit, offset) => defaultDb.listMailbox(accountId, limit, offset),
  markMailboxRead: (accountId, mailId) => defaultDb.markMailboxRead(accountId, mailId),
  claimMailbox: (accountId, mailId) => defaultDb.claimMailbox(accountId, mailId),
  claimMailboxAll: (accountId, limit) => defaultDb.claimMailboxAll(accountId, limit),
  deleteMailbox: (accountId, mailId) => defaultDb.deleteMailbox(accountId, mailId),
  adminSendMail: (input) => defaultDb.adminSendMail(input),
  adminListMail: (limit, offset) => defaultDb.adminListMail(limit, offset),
  adminMailRecipientsCount: (input) => defaultDb.adminMailRecipientsCount(input),
  sendFriendRequest: (fromId, code) => defaultDb.sendFriendRequest(fromId, code),
  respondFriendRequest: (accountId, fromId, accept) => defaultDb.respondFriendRequest(accountId, fromId, accept),
  removeFriend: (accountId, friendId) => defaultDb.removeFriend(accountId, friendId),
  listFriends: (accountId) => defaultDb.listFriends(accountId),
  normalizeCode: (raw) => defaultDb.normalizeCode(raw),
  PERK_CATALOG,
  TITLE_CATALOG,
  perkById,
  titleById,
  sanitizeEquipped,
  sanitizeTitle,
};
