// Deck i18n runtime (tablet + phone). The catalogue is baked into ./messages.js because the page runs
// with connect-src 'none' — nothing is fetched at runtime and no translation service is called.
// Language order: ?lang (render check / deep link) > the user's choice in the app (localStorage) >
// the Android system locale handed in by WebDeck (?native=) > English (Korean only when Korean).
import { MESSAGES } from './messages.js';

const LANGS = ['ko', 'en', 'ja', 'zh-CN'];
const TAGS = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN' };
const KEY = 'tray.deck.lang';
const subs = new Set();

export function normLang(tag) {
  const v = String(tag || '').toLowerCase();
  if (v.startsWith('ko')) return 'ko';
  if (v.startsWith('ja')) return 'ja';
  if (v.startsWith('zh')) return 'zh-CN';
  return 'en';
}
const qs = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(''); } })();
const urlLang = qs.get('lang') || '';
const nativeTag = qs.get('native') || window.__TRAY_LOCALE__ || '';
const buildLang = LANGS.includes(qs.get('default') || '') ? qs.get('default') : '';
const stored = (() => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } })();
export const lang = LANGS.includes(urlLang) ? urlLang
  : LANGS.includes(stored) ? stored
  : buildLang || normLang(nativeTag || (navigator.languages && navigator.languages[0]) || navigator.language || 'en');
export const locale = () => TAGS[lang] || 'en-US';
export const langName = l => ({ ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文' }[l] || l);

function lookup(key) {
  const cur = MESSAGES[lang] || {};
  if (key in cur) return cur[key];
  const base = MESSAGES.ko || {};
  if (key in base) return base[key];
  console.warn('[i18n] unknown key: ' + key);
  return key;
}
const fill = (msg, params) => params ? String(msg).replace(/\{(\w+)\}/g, (m, k) => (params[k] == null ? m : String(params[k]))) : String(msg);

/** Translate a key; {one, other} entries pick by params.count. */
export function t(key, params) {
  let v = lookup(key);
  if (v && typeof v === 'object') { const n = Number(params?.count); v = n === 1 ? (v.one ?? v.other) : (v.other ?? v.one); }
  return fill(v ?? key, params);
}
export const tn = (key, count, params) => t(key, { count, ...(params || {}) });

/** Store the user's choice and reload — the deck re-reads its catalogue in one frame. */
export function setLang(choice) {
  try { localStorage.setItem(KEY, choice); } catch { }
  try {
    const u = new URL(location.href);
    u.searchParams.set('lang', choice);
    location.replace(u.toString());
  } catch {
    location.reload();
  }
}
export const langChoice = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
export function onLang(fn) { subs.add(fn); return () => subs.delete(fn); }
export const fmtDateTime = (d, opts) => new Intl.DateTimeFormat(locale(), opts).format(d instanceof Date ? d : new Date(d));
export const fmtNumber = (v, opts) => new Intl.NumberFormat(locale(), opts).format(v);
