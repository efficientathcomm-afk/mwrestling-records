import React, { useEffect, useMemo, useState } from 'react';
import { initializeApp, getApps } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import {
  getFirestore,
  collection,
  getDocs,
  writeBatch,
  doc,
  setDoc,
  deleteDoc
} from 'firebase/firestore';
import {
  Trophy,
  Calendar,
  Search,
  X,
  Upload,
  ArrowRight,
  Home,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Database,
  Users,
  Flag,
  Layers,
  Trash2,
  BookOpen,
  Cloud,
  CloudOff,
  Swords,
  ClipboardList,
  ExternalLink,
  Download,
  GitMerge,
  UserPlus,
  Check,
  FileSpreadsheet
} from 'lucide-react';

// Safe Lucide icon renderer (prevents React 18 UMD/ESM object-as-child errors)
function renderLucideIcon(IconComp, className = 'h-4 w-4') {
  if (!IconComp) return null;
  if (React.isValidElement(IconComp)) {
    return React.cloneElement(IconComp, { className });
  }
  if (typeof IconComp === 'function' || (typeof IconComp === 'object' && IconComp.$$typeof)) {
    const Comp = IconComp;
    return <Comp className={className} />;
  }
  return null;
}

// ============================================================================
// 0. FIREBASE INITIALIZATION & CONSTANTS (mwrest-records)
// ============================================================================
const firebaseConfig = {
  apiKey: 'AIzaSyBIbV-7zLBnhVvcP9pCKJXUEprUHUtI5xU',
  authDomain: 'mwrest-records.firebaseapp.com',
  projectId: 'mwrest-records',
  storageBucket: 'mwrest-records.firebasestorage.app',
  messagingSenderId: '234105750337',
  appId: '1:234105750337:web:ba3c026176fcc3e7b3d7c0',
  measurementId: 'G-HGE2PMXP7X'
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);
const db = getFirestore(app);

const ROSTER_COLLECTION = 'master_roster';
const COMP_COLLECTION = 'master_competitions';
const EVENTS_COLLECTION = 'master_events';
const SEASONS_COLLECTION = 'master_seasons';
const BOUTS_COLLECTION = 'master_bouts';

const WEIGHT_CLASSES = ['125', '133', '141', '149', '157', '165', '174', '184', '197', '285'];
const DEFAULT_SEASON = '2026-27';

const LS_KEYS = {
  seasons: 'mwrest_seasons_v2',
  roster: 'mwrest_roster_v2',
  comps: 'mwrest_comps_v2',
  events: 'mwrest_events_v2',
  bouts: 'mwrest_bouts_v2'
};

const DEFAULT_SEASONS = [
  {
    seasonId: '2026-27',
    label: '2026-27',
    tdPoints: 3,
    weightClasses: WEIGHT_CLASSES,
    isActive: true
  },
  {
    seasonId: '2025-26',
    label: '2025-26',
    tdPoints: 3,
    weightClasses: WEIGHT_CLASSES,
    isActive: false
  }
];

const CLASS_PROGRESSION = {
  'Fr.': 'So.',
  'So.': 'Jr.',
  'Jr.': 'Sr.',
  'Sr.': 'Gr.',
  'Gr.': 'Gr.'
};

// ============================================================================
// 1. NORMALIZATION, IDENTITY & PARSER HELPERS
// ============================================================================
function slugifyId(prefix, val) {
  return (
    prefix +
    '_' +
    String(val || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
  );
}

function splitFirstLastName(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  const suffixes = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);
  if (parts.length >= 3 && suffixes.has(parts[parts.length - 1].toLowerCase())) {
    return {
      firstName: parts.slice(0, -2).join(' '),
      lastName: parts.slice(-2).join(' ')
    };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' ')
  };
}

function generateAliases(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return [];
  const { firstName, lastName } = splitFirstLastName(clean);
  const set = new Set([clean, clean.toLowerCase()]);
  if (firstName && lastName) {
    set.add(`${firstName[0]}. ${lastName}`);
    set.add(`${lastName}, ${firstName}`);
  }
  return Array.from(set);
}

function normalizePersonKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function resolveAthleteIdentity(rawName, allRoster) {
  const norm = normalizePersonKey(rawName);
  if (!norm) return { matchType: 'new', athlete: null, candidates: [] };

  for (const athlete of allRoster) {
    const pool = [athlete.name, ...(athlete.aliases || [])].map(normalizePersonKey);
    if (pool.includes(norm)) {
      return { matchType: 'exact', athlete, candidates: [athlete] };
    }
  }

  const parts = norm.split(' ');
  const firstInit = parts[0]?.[0] || '';
  const lastName = parts.slice(1).join(' ');

  const candidates = allRoster.filter((athlete) => {
    const aNorm = normalizePersonKey(athlete.name);
    if (levenshtein(norm, aNorm) <= 2) return true;
    const aParts = aNorm.split(' ');
    const aFirstInit = aParts[0]?.[0] || '';
    const aLastName = aParts.slice(1).join(' ');
    return Boolean(lastName && aLastName === lastName && firstInit && firstInit === aFirstInit);
  });

  if (candidates.length > 0) {
    return { matchType: 'fuzzy', athlete: candidates[0], candidates };
  }

  return { matchType: 'new', athlete: null, candidates: [] };
}

function canonicalizeEventTitle(rawTitle) {
  let clean = String(rawTitle || '').trim();
  clean = clean.replace(/^(vs\.?|at|@)\s+/i, '');
  clean = clean.replace(/^(19|20)\d{2}(?:-\d{2})?\s+/, '');
  clean = clean.replace(/\s+(19|20)\d{2}(?:-\d{2})?$/, '');
  clean = clean.replace(/\s+#\d+$/, '');
  return clean.replace(/\s+/g, ' ').trim();
}

function resolveCanonicalEventSeries(rawName, eventType, allSeries) {
  const canonicalTitle = canonicalizeEventTitle(rawName);
  const norm = normalizePersonKey(canonicalTitle);
  if (!norm) return { matchType: 'new', series: null, canonicalTitle };

  // 1. Exact match on normalized title or explicit aliases only
  for (const s of allSeries) {
    const pool = [s.title, ...(s.aliases || [])].map(normalizePersonKey).filter(Boolean);
    if (pool.includes(norm)) {
      return { matchType: 'exact', series: s, canonicalTitle: s.title };
    }
  }

  // 2. Strict fuzzy match: ignore generic wrestling event words and require high similarity
  const genericWords = new Set([
    'invitational',
    'invite',
    'open',
    'classic',
    'championship',
    'championships',
    'tournament',
    'dual',
    'duals',
    'quad',
    'tri',
    'meet',
    'regional',
    'regionals',
    'college',
    'university',
    'state',
    'the',
    'and',
    'of',
    'at',
    'vs'
  ]);
  const toCoreTokens = (str) =>
    normalizePersonKey(str)
      .split(' ')
      .filter((t) => t.length >= 3 && !genericWords.has(t));

  const coreTokens = toCoreTokens(canonicalTitle);

  const fuzzy = allSeries.find((s) => {
    if (s.eventType !== eventType) return false;
    const sNorm = normalizePersonKey(s.title);
    if (!sNorm) return false;

    // Very close spelling match only when lengths are comparable
    const lenDiff = Math.abs(norm.length - sNorm.length);
    const maxLen = Math.max(norm.length, sNorm.length);
    if (maxLen >= 6 && lenDiff <= 2 && levenshtein(norm, sNorm) <= 2) {
      return true;
    }

    // Core-token overlap (at least 2 shared meaningful words, or 100% match on a single long word)
    const sCoreTokens = toCoreTokens(s.title);
    if (!coreTokens.length || !sCoreTokens.length) return false;
    const shared = coreTokens.filter((t) => sCoreTokens.includes(t));
    if (shared.length >= 2 && shared.length >= Math.min(coreTokens.length, sCoreTokens.length) * 0.67) {
      return true;
    }
    return false;
  });

  if (fuzzy) {
    return { matchType: 'fuzzy', series: fuzzy, canonicalTitle };
  }

  return { matchType: 'new', series: null, canonicalTitle };
}

function normalizeWeightValue(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (WEIGHT_CLASSES.includes(digits)) return digits;
  return digits || '125';
}

function normalizeScheduleDate(rawDate, seasonId) {
  const s = String(rawDate || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const mFull = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (mFull) {
    const mm = mFull[1].padStart(2, '0');
    const dd = mFull[2].padStart(2, '0');
    const yy = mFull[3].length === 2 ? `20${mFull[3]}` : mFull[3];
    return `${yy}-${mm}-${dd}`;
  }
  const mShort = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (mShort) {
    const monthNum = Number(mShort[1]);
    const mm = mShort[1].padStart(2, '0');
    const dd = mShort[2].padStart(2, '0');
    const startYear = Number(String(seasonId || '2026-27').slice(0, 4)) || 2026;
    const year = monthNum >= 8 ? startYear : startYear + 1;
    return `${year}-${mm}-${dd}`;
  }
  return s;
}

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatDuration(sec) {
  if (sec == null || Number.isNaN(Number(sec)) || Number(sec) <= 0) return '';
  const total = Math.round(Number(sec));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function parseTimeToSec(timeStr) {
  const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatDisplayDateMDY(dateStr) {
  const s = String(dateStr || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return `${Number(iso[2])}/${Number(iso[3])}/${iso[1]}`;
  }
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const yy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${Number(slash[1])}/${Number(slash[2])}/${yy}`;
  }
  return s;
}

function getPlaceBadgeClass(placeStr) {
  const p = String(placeStr || '').toLowerCase();
  if (p.startsWith('1st')) return 'bg-amber-400 text-amber-950 border border-amber-500';
  if (p.startsWith('2nd')) return 'bg-slate-200 text-slate-900 border border-slate-400';
  if (p.startsWith('3rd')) return 'bg-orange-200 text-orange-950 border border-orange-400';
  return 'bg-sky-100 text-sky-900 border border-sky-300';
}

function compareEventsChronological(a, b) {
  const dateCmp = String(a?.date || '9999-99-99').localeCompare(String(b?.date || '9999-99-99'));
  if (dateCmp !== 0) return dateCmp;
  const orderA = a?.eventOrder != null ? Number(a.eventOrder) : 999;
  const orderB = b?.eventOrder != null ? Number(b.eventOrder) : 999;
  if (orderA !== orderB) return orderA - orderB;
  return String(a?.name || '').localeCompare(String(b?.name || ''));
}

function compareBoutsChronological(a, b) {
  const dateCmp = String(a?.date || '9999-99-99').localeCompare(String(b?.date || '9999-99-99'));
  if (dateCmp !== 0) return dateCmp;
  const evOrderA = a?.eventOrder != null ? Number(a.eventOrder) : 999;
  const evOrderB = b?.eventOrder != null ? Number(b.eventOrder) : 999;
  if (evOrderA !== evOrderB) return evOrderA - evOrderB;
  const boutCmp = (Number(a?.boutOrder) || 0) - (Number(b?.boutOrder) || 0);
  if (boutCmp !== 0) return boutCmp;
  return (Number(a?.roundOrder) || 0) - (Number(b?.roundOrder) || 0);
}

// ============================================================================
// 2. CSV & SCORE SHEET PARSERS (FLO CSV + TRACKWRESTLING DUAL PRINT SHEET)
// ============================================================================
function unwrapFormulaCell(cell) {
  let s = String(cell ?? '').trim();
  if (s.startsWith('="') && s.endsWith('"') && s.length >= 3) {
    s = s.slice(2, -1);
  }
  return s.replace(/""/g, '"').trim();
}

function parseDelimitedRows(rawText) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
  const sampleLine =
    cleaned
      .split(/\r?\n/)
      .find((l) => l.trim().length > 0) || '';
  const tabCount = (sampleLine.match(/\t/g) || []).length;
  const commaCount = (sampleLine.match(/,/g) || []).length;
  const delim = tabCount > commaCount ? '\t' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(unwrapFormulaCell(field));
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(unwrapFormulaCell(field));
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(unwrapFormulaCell(field));
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(unwrapFormulaCell(field));
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

function getRoundSortOrder(roundName) {
  const r = String(roundName || '').toLowerCase();
  if (r.includes('pigtail') || r.includes('prelim')) return 5;
  if (r.includes('champ. round 1') || r.includes('champ. rd 1') || r === 'round 1' || r === 'rd 1') return 10;
  if (r.includes('cons. round 1') || r.includes('cons. rd 1')) return 15;
  if (r.includes('champ. round 2') || r.includes('champ. rd 2') || r === 'round 2' || r === 'rd 2') return 20;
  if (r.includes('cons. round 2') || r.includes('cons. rd 2')) return 25;
  if (r.includes('quarter')) return 30;
  if (r.includes('cons. round 3') || r.includes('cons. rd 3')) return 35;
  if (r.includes('cons. round 4') || r.includes('cons. rd 4')) return 40;
  if (r.includes('semi') && !r.includes('cons')) return 50;
  if (r.includes('cons. round 5') || r.includes('cons. rd 5')) return 55;
  if (r.includes('cons. semi')) return 60;
  if (r.includes('7th')) return 70;
  if (r.includes('5th')) return 75;
  if (r.includes('3rd')) return 80;
  if (r.includes('1st') || r.includes('final')) return 90;
  return 45;
}

function inferPlacementFromRound(roundName, result) {
  const r = String(roundName || '').toLowerCase();
  const isWin = result === 'W';
  if (r.includes('1st place') || r === 'final' || r === 'finals') return isWin ? '1st' : '2nd';
  if (r.includes('3rd place')) return isWin ? '3rd' : '4th';
  if (r.includes('5th place')) return isWin ? '5th' : '6th';
  if (r.includes('7th place')) return isWin ? '7th' : '8th';
  return '';
}

// Medical Forfeit (M FOR / M-FOR) only counts as a win for the opponent, never as a loss
function isMedicalForfeitBout(b) {
  const m = String(b?.method || '').trim().toUpperCase().replace(/\./g, '');
  if (m) {
    return (
      m === 'M-FOR' ||
      m === 'MFOR' ||
      m === 'M FOR' ||
      m === 'MFF' ||
      m === 'MED FOR' ||
      m === 'MEDFOR'
    );
  }
  const sd = String(b?.scoreDetail || '').trim().toUpperCase().replace(/\./g, '');
  return /^M[\s-]*FOR\b|^MFF\b|^MEDICAL\s+FORFEIT\b/.test(sd);
}

function isCountedLoss(b) {
  return b?.result === 'L' && !isMedicalForfeitBout(b);
}

function parseFloScoreAndTime(rawResult, rawWinType) {
  const resText = String(rawResult || '').trim();
  const wt = String(rawWinType || '').trim().toUpperCase();

  const timeMatch = resText.match(/(\d{1,2}:\d{2})/);
  const timeStr = timeMatch ? timeMatch[1] : '';
  const durationSec = timeStr ? parseTimeToSec(timeStr) : null;

  const scoreMatch = resText.match(/(\d+\s*-\s*\d+)/);
  const scorePart = scoreMatch ? scoreMatch[1].replace(/\s+/g, '') : '';
  const [wPts, lPts] = scorePart ? scorePart.split('-').map(Number) : [null, null];

  const otMatch = resText.match(/\b(SV-\d+|SV|TB-\d+|TB|UTB)\b/i);
  const otSuffix = otMatch ? ` ${otMatch[1].toUpperCase()}` : '';

  if (wt === 'BYE' || /^bye$/i.test(resText)) {
    return {
      method: 'BYE',
      scoreDetail: 'Bye',
      winnerScore: null,
      loserScore: null,
      durationSec: null
    };
  }
  if (wt === 'F' || wt === 'FALL' || wt === 'PIN') {
    return {
      method: 'FALL',
      scoreDetail: timeStr ? `FALL ${timeStr}` : 'FALL',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (wt === 'TF' || wt === 'TECH' || wt === 'TF-1.5') {
    const label = [scorePart, timeStr].filter(Boolean).join(' ');
    return {
      method: 'TF',
      scoreDetail: label ? `TF ${label}` : 'TF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (wt === 'MD' || wt === 'MAJ') {
    return {
      method: 'MD',
      scoreDetail: scorePart ? `MD ${scorePart}` : 'MD',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (wt === 'DEC' || wt === 'D') {
    return {
      method: 'DEC',
      scoreDetail: scorePart ? `DEC ${scorePart}${otSuffix}` : `DEC${otSuffix}`,
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (wt === 'M FOR' || wt === 'MFOR' || wt === 'MFF') {
    return { method: 'M-FOR', scoreDetail: 'M FOR', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (wt === 'FOR' || wt === 'FF') {
    return { method: 'FOR', scoreDetail: 'FOR', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (wt === 'DEF' || wt === 'INJ') {
    return {
      method: 'DEF',
      scoreDetail: timeStr ? `DEF ${timeStr}` : 'DEF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (wt === 'DQ') {
    return { method: 'DQ', scoreDetail: 'DQ', winnerScore: null, loserScore: null, durationSec: null };
  }

  return {
    method: wt || 'DEC',
    scoreDetail: [wt, resText].filter(Boolean).join(' ') || 'DEC',
    winnerScore: wPts,
    loserScore: lPts,
    durationSec
  };
}

function parseFloWrestlingTournamentCsv(rawText, { targetSchool = 'Gettysburg', allRoster = [] }) {
  const rows = parseDelimitedRows(rawText);
  if (rows.length < 2) {
    return { error: 'CSV appears empty or missing data rows.' };
  }

  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const lower = rows[i].map((h) => h.toLowerCase().trim());
    const hasWeight = lower.some((h) => h === 'weight' || h === 'weight class' || h === 'wt');
    const hasWrestlers =
      (lower.some((h) => h.includes('winning wrestler')) &&
        lower.some((h) => h.includes('losing wrestler'))) ||
      (lower.some((h) => h === 'wrestler 1') && lower.some((h) => h === 'wrestler 2'));
    if (hasWeight && hasWrestlers) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    const previewHeaders = (rows[0] || []).filter(Boolean).join(' | ');
    return {
      error: `CSV headers must include Weight, Winning Wrestler, Result, and Losing Wrestler. Detected headers: [${previewHeaders}]`
    };
  }

  const headers = rows[headerIdx].map((h) => h.toLowerCase().trim());
  const colIdx = {
    date: headers.findIndex((h) => h === 'date'),
    weight: headers.findIndex((h) => h === 'weight' || h === 'weight class' || h === 'wt'),
    round: headers.findIndex((h) => h === 'round' || h === 'round name' || h === 'bout round'),
    winWrestler: headers.findIndex((h) => h === 'winning wrestler' || h === 'winner'),
    winTeam: headers.findIndex((h) => h === 'winning team' || h === 'winner team'),
    result: headers.findIndex((h) => h === 'result'),
    winType: headers.findIndex((h) => h === 'win type' || h === 'method'),
    loseWrestler: headers.findIndex((h) => h === 'losing wrestler' || h === 'loser'),
    loseTeam: headers.findIndex((h) => h === 'losing team' || h === 'loser team')
  };

  if (colIdx.weight === -1 || colIdx.winWrestler === -1 || colIdx.loseWrestler === -1) {
    return {
      error: `Missing required FloWrestling columns. Detected: [${rows[headerIdx].join(' | ')}]`
    };
  }

  const schoolSet = new Set();
  const dataRows = rows.slice(headerIdx + 1);

  for (const r of dataRows) {
    const wt1 = colIdx.winTeam !== -1 ? (r[colIdx.winTeam] || '').trim() : '';
    const wt2 = colIdx.loseTeam !== -1 ? (r[colIdx.loseTeam] || '').trim() : '';
    if (wt1) schoolSet.add(wt1);
    if (wt2) schoolSet.add(wt2);
  }

  const targetNorm = targetSchool.trim().toLowerCase();
  const matchedBouts = [];
  const seenHeadToHeadKeys = new Set();

  dataRows.forEach((r, idx) => {
    const weight = normalizeWeightValue(r[colIdx.weight]);
    const round = colIdx.round !== -1 ? (r[colIdx.round] || '').trim() : '';
    const winName = (r[colIdx.winWrestler] || '').trim();
    const winTeam = colIdx.winTeam !== -1 ? (r[colIdx.winTeam] || '').trim() : '';
    const loseName = (r[colIdx.loseWrestler] || '').trim();
    const loseTeam = colIdx.loseTeam !== -1 ? (r[colIdx.loseTeam] || '').trim() : '';
    const rawResult = colIdx.result !== -1 ? (r[colIdx.result] || '').trim() : '';
    const rawWinType = colIdx.winType !== -1 ? (r[colIdx.winType] || '').trim() : '';

    const winMatches = targetNorm && winTeam.toLowerCase().includes(targetNorm);
    const loseMatches = targetNorm && loseTeam.toLowerCase().includes(targetNorm);
    if (!winMatches && !loseMatches) return;

    const parsedOutcome = parseFloScoreAndTime(rawResult, rawWinType);
    const winIdentity = winMatches ? resolveAthleteIdentity(winName, allRoster) : null;
    const loseIdentity = loseMatches ? resolveAthleteIdentity(loseName, allRoster) : null;
    const winCanonicalName = winIdentity?.athlete?.name || winName;
    const loseCanonicalName = loseIdentity?.athlete?.name || loseName;
    const winAthleteId = winIdentity?.athlete?.id || slugifyId('wrestler', winCanonicalName);
    const loseAthleteId = loseIdentity?.athlete?.id || slugifyId('wrestler', loseCanonicalName);

    if (winMatches && loseMatches) {
      const h2hKey = `${weight}__${normalizePersonKey(round)}__${winAthleteId}__${loseAthleteId}__${parsedOutcome.scoreDetail.toLowerCase()}`;
      if (seenHeadToHeadKeys.has(h2hKey)) return;
      seenHeadToHeadKeys.add(h2hKey);
    }

    const buildSideBout = (isWinnerSide) => {
      const ourName = isWinnerSide ? winName : loseName;
      const oppName = isWinnerSide ? loseCanonicalName || loseName || 'Bye' : winCanonicalName || winName;
      const oppSchool = isWinnerSide ? loseTeam : winTeam;
      const outcome =
        parsedOutcome.method === 'BYE' ? 'BYE' : isWinnerSide ? 'W' : 'L';

      const identity = isWinnerSide ? winIdentity : loseIdentity;
      const canonicalName = isWinnerSide ? winCanonicalName : loseCanonicalName;
      const athleteId = isWinnerSide ? winAthleteId : loseAthleteId;

      matchedBouts.push({
        csvRowIndex: idx + headerIdx + 2,
        weight,
        round,
        roundOrder: getRoundSortOrder(round),
        athleteId,
        wrestlerName: canonicalName,
        rawWrestlerName: ourName,
        identityStatus: identity.matchType,
        opponentName: oppName,
        opponentSchool: oppSchool,
        result: outcome,
        method: parsedOutcome.method,
        scoreDetail: parsedOutcome.scoreDetail,
        winnerScore: parsedOutcome.winnerScore,
        loserScore: parsedOutcome.loserScore,
        durationSec: parsedOutcome.durationSec,
        isExhibition: false,
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0
      });
    };

    if (winMatches) buildSideBout(true);
    if (loseMatches && parsedOutcome.method !== 'BYE') buildSideBout(false);
  });

  const boxMap = new Map();
  for (const b of matchedBouts) {
    const key = `${b.weight}__${b.athleteId}`;
    if (!boxMap.has(key)) {
      boxMap.set(key, {
        weight: b.weight,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        identityStatus: b.identityStatus,
        bouts: [],
        wins: 0,
        losses: 0,
        placeFinish: ''
      });
    }
    const box = boxMap.get(key);
    box.bouts.push(b);
    if (b.result === 'W') box.wins++;
    if (isCountedLoss(b)) box.losses++;
    const place = b.placeFinish || inferPlacementFromRound(b.round, b.result);
    if (place) box.placeFinish = place;
  }

  const wrestlerBoxes = Array.from(boxMap.values())
    .map((box) => {
      box.bouts.sort((a, b) => a.roundOrder - b.roundOrder || a.csvRowIndex - b.csvRowIndex);
      let unlabelledSeq = 0;
      box.bouts.forEach((b) => {
        if (!b.round) {
          unlabelledSeq++;
          b.round = `Round ${unlabelledSeq}`;
          b.roundOrder = unlabelledSeq * 10;
        }
      });
      return box;
    })
    .sort(
      (a, b) =>
        Number(a.weight) - Number(b.weight) || a.wrestlerName.localeCompare(b.wrestlerName)
    );

  return {
    schools: Array.from(schoolSet).sort(),
    totalCsvRows: dataRows.length,
    bouts: matchedBouts,
    wrestlerBoxes
  };
}

// ============================================================================
// 2A-2. TRACKWRESTLING TOURNAMENT TEAM SUMMARY TEXT PARSER
// ============================================================================
function parseTrackSummaryOutcomeParen(rawParen) {
  const s = String(rawParen || '').trim();
  const timeMatch = s.match(/(\d{1,2}:\d{2})/);
  const timeStr = timeMatch ? timeMatch[1] : '';
  const durationSec = timeStr ? parseTimeToSec(timeStr) : null;
  const scoreMatch = s.match(/(\d+\s*-\s*\d+)/);
  const scorePart = scoreMatch ? scoreMatch[1].replace(/\s+/g, '') : '';
  const [wPts, lPts] = scorePart ? scorePart.split('-').map(Number) : [null, null];
  const otMatch = s.match(/\b(SV-\d+|SV|TB-\d+|TB|UTB)\b/i);
  const otSuffix = otMatch ? ` ${otMatch[1].toUpperCase()}` : '';

  if (/^bye$/i.test(s)) {
    return { method: 'BYE', scoreDetail: 'Bye', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (/^(Fall|F|Pin)\b/i.test(s)) {
    return {
      method: 'FALL',
      scoreDetail: timeStr ? `FALL ${timeStr}` : 'FALL',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^(TF|Tech)\b/i.test(s)) {
    const label = [scorePart, timeStr].filter(Boolean).join(' ');
    return {
      method: 'TF',
      scoreDetail: label ? `TF ${label}` : 'TF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^(MD|Maj)\b/i.test(s)) {
    return {
      method: 'MD',
      scoreDetail: scorePart ? `MD ${scorePart}` : 'MD',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (/^Dec\b/i.test(s)) {
    return {
      method: 'DEC',
      scoreDetail: scorePart ? `DEC ${scorePart}${otSuffix}` : `DEC${otSuffix}`,
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (/^(M\.?\s*For|MFF)\b/i.test(s)) {
    return { method: 'M-FOR', scoreDetail: 'M FOR', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (/^(For\.?|FF)\b/i.test(s)) {
    return { method: 'FOR', scoreDetail: 'FOR', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (/^(Inj\.?|Def\.?)\b/i.test(s)) {
    return {
      method: 'DEF',
      scoreDetail: timeStr ? `DEF ${timeStr}` : 'DEF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^DQ\b/i.test(s)) {
    return { method: 'DQ', scoreDetail: 'DQ', winnerScore: null, loserScore: null, durationSec: null };
  }
  return { method: 'DEC', scoreDetail: s || 'DEC', winnerScore: wPts, loserScore: lPts, durationSec };
}

function parseTrackWrestlingTournamentSummary(rawText, { targetSchool = 'Gettysburg', allRoster = [] }) {
  const lines = String(rawText || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) {
    return { error: 'Pasted TrackWrestling Team Results text is empty.' };
  }

  let detectedTeam = targetSchool.trim() || 'Gettysburg';
  const teamHeaderIdx = lines.findIndex((l) => /^team\s*:?$/i.test(l));
  if (teamHeaderIdx !== -1 && lines[teamHeaderIdx + 1]) {
    const candidateTeam = lines[teamHeaderIdx + 1];
    if (!/^(weight|summary|stats|tw event)$/i.test(candidateTeam)) {
      detectedTeam = candidateTeam;
    }
  } else {
    const inlineTeamLine = lines.find((l) => /^team\s*:\s*\S+/i.test(l));
    if (inlineTeamLine) {
      detectedTeam = inlineTeamLine.replace(/^team\s*:\s*/i, '').trim();
    }
  }

  const targetNorm = detectedTeam.toLowerCase();
  const schoolSet = new Set([detectedTeam]);
  const matchedBouts = [];
  const seenHeadToHeadKeys = new Set();
  let currentWeight = '';
  let summaryLinesScanned = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Weight row (e.g., "125" or "125 lbs")
    const wtMatch = line.match(/^(125|133|141|149|157|165|174|184|197|285)(?:\s*lbs?)?$/i);
    if (wtMatch) {
      currentWeight = wtMatch[1];
      continue;
    }

    // Bout summary row: "Champ. Round 1 - Tank Spelta (Gettysburg) over Jordan Busby (Alfred State) (TF 17-2 6:39)"
    // Also supports inline tab-separated "125\tChamp. Round 1 - ..."
    const inlineWtMatch = line.match(/^(125|133|141|149|157|165|174|184|197|285)\s+(.+\s+(?:over|def\.?)\s+.+)$/i);
    const activeWt = inlineWtMatch ? inlineWtMatch[1] : currentWeight;
    const summaryText = inlineWtMatch ? inlineWtMatch[2].trim() : line;

    const boutMatch = summaryText.match(
      /^(?:(.+?)\s+-\s+)?(.+?)\s+\(([^()]+)\)\s+(?:over|def\.?)\s+(.+?)\s+\(([^()]+)\)\s+\(([^()]+)\)$/i
    );
    const byeMatch = !boutMatch
      ? summaryText.match(/^(?:(.+?)\s+-\s+)?(.+?)\s+\(([^()]+)\)\s+received a bye$/i)
      : null;

    if (!boutMatch && !byeMatch) continue;
    summaryLinesScanned++;

    const weight = activeWt || '125';

    if (byeMatch) {
      const round = (byeMatch[1] || '').trim();
      const wName = (byeMatch[2] || '').trim();
      const wTeam = (byeMatch[3] || '').trim();
      if (wTeam) schoolSet.add(wTeam);
      if (!wTeam.toLowerCase().includes(targetNorm)) continue;

      const identity = resolveAthleteIdentity(wName, allRoster);
      const canonicalName = identity.athlete?.name || wName;
      const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

      matchedBouts.push({
        csvRowIndex: i + 1,
        weight,
        round,
        roundOrder: getRoundSortOrder(round),
        athleteId,
        wrestlerName: canonicalName,
        rawWrestlerName: wName,
        identityStatus: identity.matchType,
        opponentName: 'Bye',
        opponentSchool: '',
        result: 'BYE',
        method: 'BYE',
        scoreDetail: 'Bye',
        winnerScore: null,
        loserScore: null,
        durationSec: null,
        isExhibition: false,
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0
      });
      continue;
    }

    const round = (boutMatch[1] || '').trim();
    const winName = (boutMatch[2] || '').trim();
    const winTeam = (boutMatch[3] || '').trim();
    const loseName = (boutMatch[4] || '').trim();
    const loseTeam = (boutMatch[5] || '').trim();
    const rawOutcome = (boutMatch[6] || '').trim();

    if (winTeam) schoolSet.add(winTeam);
    if (loseTeam) schoolSet.add(loseTeam);

    const winMatches = winTeam.toLowerCase().includes(targetNorm);
    const loseMatches = loseTeam.toLowerCase().includes(targetNorm);
    if (!winMatches && !loseMatches) continue;

    const parsedOutcome = parseTrackSummaryOutcomeParen(rawOutcome);
    const winIdentity = winMatches ? resolveAthleteIdentity(winName, allRoster) : null;
    const loseIdentity = loseMatches ? resolveAthleteIdentity(loseName, allRoster) : null;
    const winCanonicalName = winIdentity?.athlete?.name || winName;
    const loseCanonicalName = loseIdentity?.athlete?.name || loseName;
    const winAthleteId = winIdentity?.athlete?.id || slugifyId('wrestler', winCanonicalName);
    const loseAthleteId = loseIdentity?.athlete?.id || slugifyId('wrestler', loseCanonicalName);

    // Deduplicate when TrackWrestling Team Summary lists a Gettysburg vs. Gettysburg bout under both wrestlers (including nickname variants like Jacob/Jake)
    if (winMatches && loseMatches) {
      const h2hKey = `${weight}__${normalizePersonKey(round)}__${winAthleteId}__${loseAthleteId}__${parsedOutcome.scoreDetail.toLowerCase()}`;
      if (seenHeadToHeadKeys.has(h2hKey)) continue;
      seenHeadToHeadKeys.add(h2hKey);
    }

    const buildSummarySideBout = (isWinnerSide) => {
      const ourName = isWinnerSide ? winName : loseName;
      const oppName = isWinnerSide ? loseCanonicalName || loseName : winCanonicalName || winName;
      const oppSchool = isWinnerSide ? loseTeam : winTeam;
      const outcome = parsedOutcome.method === 'BYE' ? 'BYE' : isWinnerSide ? 'W' : 'L';

      const identity = isWinnerSide ? winIdentity : loseIdentity;
      const canonicalName = isWinnerSide ? winCanonicalName : loseCanonicalName;
      const athleteId = isWinnerSide ? winAthleteId : loseAthleteId;

      matchedBouts.push({
        csvRowIndex: i + 1,
        weight,
        round,
        roundOrder: getRoundSortOrder(round),
        athleteId,
        wrestlerName: canonicalName,
        rawWrestlerName: ourName,
        identityStatus: identity.matchType,
        opponentName: oppName,
        opponentSchool: oppSchool,
        result: outcome,
        method: parsedOutcome.method,
        scoreDetail: parsedOutcome.scoreDetail,
        winnerScore: parsedOutcome.winnerScore,
        loserScore: parsedOutcome.loserScore,
        durationSec: parsedOutcome.durationSec,
        isExhibition: false,
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0
      });
    };

    if (winMatches) buildSummarySideBout(true);
    if (loseMatches && parsedOutcome.method !== 'BYE') buildSummarySideBout(false);
  }

  if (!summaryLinesScanned) {
    return {
      error:
        'Could not detect any TrackWrestling Team Results lines (e.g., "Champ. Round 1 - Wrestler A (Gettysburg) over Wrestler B (Opponent) (Dec 9-4)").'
    };
  }

  const boxMap = new Map();
  for (const b of matchedBouts) {
    const key = `${b.weight}__${b.athleteId}`;
    if (!boxMap.has(key)) {
      boxMap.set(key, {
        weight: b.weight,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        identityStatus: b.identityStatus,
        bouts: [],
        wins: 0,
        losses: 0,
        placeFinish: ''
      });
    }
    const box = boxMap.get(key);
    box.bouts.push(b);
    if (b.result === 'W') box.wins++;
    if (isCountedLoss(b)) box.losses++;
    const place = b.placeFinish || inferPlacementFromRound(b.round, b.result);
    if (place) box.placeFinish = place;
  }

  const wrestlerBoxes = Array.from(boxMap.values())
    .map((box) => {
      box.bouts.sort((a, b) => a.roundOrder - b.roundOrder || a.csvRowIndex - b.csvRowIndex);
      let unlabelledSeq = 0;
      box.bouts.forEach((b) => {
        if (!b.round) {
          unlabelledSeq++;
          b.round = `Round ${unlabelledSeq}`;
          b.roundOrder = unlabelledSeq * 10;
        }
      });
      return box;
    })
    .sort(
      (a, b) =>
        Number(a.weight) - Number(b.weight) || a.wrestlerName.localeCompare(b.wrestlerName)
    );

  return {
    schools: Array.from(schoolSet).sort(),
    totalCsvRows: summaryLinesScanned,
    bouts: matchedBouts,
    wrestlerBoxes
  };
}

// ============================================================================
// 2B. TRACKWRESTLING DUAL PRINT SCORE SHEET PARSER
// ============================================================================
function extractScoringTelemetry(lines) {
  let td = 0;
  let rv = 0;
  let esc = 0;
  let nf = 0;
  for (const line of lines) {
    const tokens = line.trim().split(/\s+/);
    for (const tok of tokens) {
      if (/^Td\d+$/i.test(tok)) td++;
      else if (/^R\d+$/i.test(tok)) rv++;
      else if (/^E\d+$/i.test(tok)) esc++;
      else if (/^N\d+$/i.test(tok)) nf++;
    }
  }
  return { td, rv, esc, nf };
}

function tokenizeTrackDualPairs(lines) {
  // TrackWrestling Print Score Sheets render each period as a 2-row HTML table (row 0 = top wrestler,
  // row 1 = bottom wrestler). When copy-pasted to plain text and joined with '\n', splitting on '\t'
  // yields vertical segments that are flat streams of alternating (top, bot) cell pairs.
  const joined = (lines || []).join('\n');
  const usesPairFormat =
    joined.includes('\t') || (lines || []).some((l) => l === ' ' || /^\s+$/.test(l));

  const pairs = [];
  if (usesPairFormat) {
    const cols = joined.split('\t');
    for (const col of cols) {
      const sub = col.split('\n');
      for (let i = 0; i < sub.length; i += 2) {
        const topTokens = (sub[i] || '').trim().split(/\s+/).filter(Boolean);
        const botTokens = (sub[i + 1] || '').trim().split(/\s+/).filter(Boolean);
        if (topTokens.length || botTokens.length) {
          pairs.push({ topTokens, botTokens });
        }
      }
    }
    return pairs;
  }

  // Fallback for synthetic space-aligned lines without tabs or whitespace-only row placeholders
  for (const rawLine of lines || []) {
    if (!rawLine || !rawLine.trim()) continue;
    const hasLeadingIndent = /^\s+/.test(rawLine);
    const segments = rawLine.trim().split(/\s{2,}/);
    const topTokens = [];
    const botTokens = [];
    if (segments.length === 1) {
      const toks = segments[0].trim().split(/\s+/).filter(Boolean);
      if (hasLeadingIndent) botTokens.push(...toks);
      else topTokens.push(...toks);
    } else {
      segments.forEach((seg, idx) => {
        const toks = seg.trim().split(/\s+/).filter(Boolean);
        if (idx % 2 === 0 && !hasLeadingIndent) topTokens.push(...toks);
        else botTokens.push(...toks);
      });
    }
    if (topTokens.length || botTokens.length) {
      pairs.push({ topTokens, botTokens });
    }
  }
  return pairs;
}

function parsePeriodByPeriodSequence(scoringLines, gettIsTop) {
  const periods = [
    { period: 1, us: [], opp: [] },
    { period: 2, us: [], opp: [] },
    { period: 3, us: [], opp: [] }
  ];
  let currentPeriod = 1;
  let periodHasActions = false;

  const pairs = tokenizeTrackDualPairs(scoringLines);
  for (const { topTokens, botTokens } of pairs) {
    const allLineTokens = [...topTokens, ...botTokens];
    const isChoiceMarker = allLineTokens.some((t) => /^(Bot|Top|Neu|Def)$/i.test(t));
    if (isChoiceMarker && periodHasActions && currentPeriod < 3) {
      currentPeriod++;
      periodHasActions = false;
    }

    const usTokens = gettIsTop ? topTokens : botTokens;
    const oppTokens = gettIsTop ? botTokens : topTokens;

    if (usTokens.length || oppTokens.length) {
      periods[currentPeriod - 1].us.push(...usTokens);
      periods[currentPeriod - 1].opp.push(...oppTokens);
      if (allLineTokens.some((t) => /^(Td\d+|R\d+|E\d+|N\d+|P\d+|SW|Ca|RT)$/i.test(t))) {
        periodHasActions = true;
      }
    }
  }

  return periods;
}

function parseTrackDualResultLine(resLine) {
  const s = String(resLine || '').trim();
  const timeMatch = s.match(/(\d{1,2}:\d{2})/);
  const timeStr = timeMatch ? timeMatch[1] : '';
  const durationSec = timeStr ? parseTimeToSec(timeStr) : null;
  const scoreMatch = s.match(/(\d+\s*-\s*\d+)/);
  const scorePart = scoreMatch ? scoreMatch[1].replace(/\s+/g, '') : '';
  const [wPts, lPts] = scorePart ? scorePart.split('-').map(Number) : [null, null];

  if (/^For\.?$/i.test(s)) {
    return { method: 'FOR', scoreDetail: 'FOR', winnerScore: null, loserScore: null, durationSec: null };
  }
  if (/^(Fall|F|Pin)\b/i.test(s)) {
    return {
      method: 'FALL',
      scoreDetail: timeStr ? `FALL ${timeStr}` : 'FALL',
      winnerScore: null,
      loserScore: null,
      durationSec
    };
  }
  if (/^TF\b/i.test(s)) {
    const label = [scorePart, timeStr].filter(Boolean).join(' ');
    return {
      method: 'TF',
      scoreDetail: label ? `TF ${label}` : 'TF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^MD\b/i.test(s)) {
    return {
      method: 'MD',
      scoreDetail: scorePart ? `MD ${scorePart}` : 'MD',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (/^Dec\b/i.test(s)) {
    return {
      method: 'DEC',
      scoreDetail: scorePart ? `DEC ${scorePart}` : 'DEC',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (/^(SV-\d+|SV|TB-\d+|TB|UTB)\b/i.test(s)) {
    const otCode = s.match(/^(SV-\d+|SV|TB-\d+|TB|UTB)/i)[1].toUpperCase();
    return {
      method: 'DEC',
      scoreDetail: scorePart ? `DEC ${scorePart} ${otCode}` : `DEC ${otCode}`,
      winnerScore: wPts,
      loserScore: lPts,
      durationSec: null
    };
  }
  if (/^Inj\.?\b/i.test(s)) {
    return {
      method: 'INJ',
      scoreDetail: timeStr ? `INJ ${timeStr}` : 'INJ',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^Def\.?\b/i.test(s)) {
    return {
      method: 'DEF',
      scoreDetail: timeStr ? `DEF ${timeStr}` : 'DEF',
      winnerScore: wPts,
      loserScore: lPts,
      durationSec
    };
  }
  if (/^DQ\b/i.test(s)) {
    return { method: 'DQ', scoreDetail: 'DQ', winnerScore: null, loserScore: null, durationSec: null };
  }
  return { method: 'DEC', scoreDetail: s, winnerScore: wPts, loserScore: lPts, durationSec };
}

function parseTrackDualScoreSheet(rawText, { allRoster = [], gettysburgSide = 'auto' }) {
  const rawLines = String(rawText || '')
    .replace(/\r/g, '')
    .split('\n');

  // Detect team codes right after "Result" header (e.g., GETT / SHIP)
  let topTeamCode = 'GETT';
  let botTeamCode = 'OPP';
  const resultHeaderIdx = rawLines.findIndex((l) => l.trim().toLowerCase() === 'result');
  if (resultHeaderIdx !== -1) {
    const afterResult = rawLines
      .slice(resultHeaderIdx + 1)
      .map((l) => l.trim())
      .filter(Boolean);
    if (
      afterResult.length >= 2 &&
      /^[A-Z]{2,6}$/.test(afterResult[0]) &&
      /^[A-Z]{2,6}$/.test(afterResult[1])
    ) {
      topTeamCode = afterResult[0];
      botTeamCode = afterResult[1];
    }
  }

  // Locate each weight block: e.g., "125", "133", "*133", "*184", "285"
  const weightHeaders = [];
  rawLines.forEach((line, idx) => {
    const trimmed = line.trim();
    const m = trimmed.match(/^(\*?)(125|133|141|149|157|165|174|184|197|285)$/);
    if (m) {
      weightHeaders.push({
        lineIdx: idx,
        isExhibition: m[1] === '*',
        weight: m[2]
      });
    }
  });

  if (!weightHeaders.length) {
    return {
      error:
        'Could not find any weight class headers (125–285 or *133/*184) in the pasted TrackWrestling Dual Score Sheet.'
    };
  }

  // Determine whether Gettysburg is top/left wrestler or bottom/right wrestler
  let gettIsTop = true;
  if (gettysburgSide === 'left') gettIsTop = true;
  else if (gettysburgSide === 'right') gettIsTop = false;
  else if (botTeamCode === 'GETT' || botTeamCode === 'GC') gettIsTop = false;
  else if (topTeamCode === 'GETT' || topTeamCode === 'GC') gettIsTop = true;

  const parsedBouts = [];
  let totalUs = 0;
  let totalOpp = 0;

  weightHeaders.forEach((wh, bIdx) => {
    const startIdx = wh.lineIdx + 1;
    let endIdx =
      bIdx + 1 < weightHeaders.length ? weightHeaders[bIdx + 1].lineIdx : rawLines.length;

    // Trim at "Team Score:" on the final block
    for (let k = startIdx; k < endIdx; k++) {
      if (/^team score\s*:?$/i.test(rawLines[k].trim())) {
        endIdx = k;
        break;
      }
    }

    const blockLines = rawLines.slice(startIdx, endIdx);
    // Walk backwards from end of block to extract: botPts, topPts, resultLine
    let cursor = blockLines.length - 1;
    while (cursor >= 0 && !blockLines[cursor].trim()) cursor--;
    const botPts = cursor >= 0 && /^\d+$/.test(blockLines[cursor].trim()) ? Number(blockLines[cursor].trim()) : 0;
    cursor--;
    while (cursor >= 0 && !blockLines[cursor].trim()) cursor--;
    const topPts = cursor >= 0 && /^\d+$/.test(blockLines[cursor].trim()) ? Number(blockLines[cursor].trim()) : 0;
    cursor--;
    while (cursor >= 0 && !blockLines[cursor].trim()) cursor--;
    const resultRaw = cursor >= 0 ? blockLines[cursor].trim() : '';

    const bodyLines = blockLines.slice(0, Math.max(0, cursor));
    const parsedRes = parseTrackDualResultLine(resultRaw);

    let topName = '';
    let botName = '';
    let scoringLines = [];

    if (parsedRes.method === 'FOR') {
      // Forfeit block has only one non-empty wrestler name line (the winner receiving the forfeit)
      const nonEmpty = bodyLines.map((l) => l.trim()).filter(Boolean);
      const presentWrestler = nonEmpty[0] || 'Unknown';
      if (topPts > botPts) {
        topName = presentWrestler;
        botName = 'Forfeit';
      } else if (botPts > topPts) {
        topName = 'Forfeit';
        botName = presentWrestler;
      } else {
        // Exhibition forfeit fallback
        topName = presentWrestler;
        botName = 'Forfeit';
      }
    } else {
      const nonEmptyIndices = [];
      bodyLines.forEach((l, i) => {
        if (l.trim()) nonEmptyIndices.push(i);
      });
      topName = nonEmptyIndices.length > 0 ? bodyLines[nonEmptyIndices[0]].trim() : 'Unknown';
      botName = nonEmptyIndices.length > 1 ? bodyLines[nonEmptyIndices[1]].trim() : 'Unknown';
      scoringLines =
        nonEmptyIndices.length > 1 ? bodyLines.slice(nonEmptyIndices[1] + 1) : [];
    }

    const ourName = gettIsTop ? topName : botName;
    const oppName = gettIsTop ? botName : topName;
    const ourTeamPts = gettIsTop ? topPts : botPts;
    const oppTeamPts = gettIsTop ? botPts : topPts;

    const colTelemetry = extractDualColumnTelemetry(scoringLines);

    let outcome = 'W';
    if (ourTeamPts > oppTeamPts) outcome = 'W';
    else if (oppTeamPts > ourTeamPts) outcome = 'L';
    else if (colTelemetry.top.pts !== colTelemetry.bot.pts) {
      // Exhibition match (0-0 team points): use actual parsed match points first
      const ourMatchPts = gettIsTop ? colTelemetry.top.pts : colTelemetry.bot.pts;
      const oppMatchPts = gettIsTop ? colTelemetry.bot.pts : colTelemetry.top.pts;
      outcome = ourMatchPts > oppMatchPts ? 'W' : 'L';
    } else {
      // Fallback if exhibition has equal/zero parsed points (e.g., fall with no scoring tokens)
      const topId = resolveAthleteIdentity(topName, allRoster);
      const botId = resolveAthleteIdentity(botName, allRoster);
      if (gettIsTop && botId.matchType !== 'new' && topId.matchType === 'new') {
        outcome = 'L';
      } else if (!gettIsTop && topId.matchType !== 'new' && botId.matchType === 'new') {
        outcome = 'L';
      } else {
        outcome = gettIsTop ? 'W' : 'L';
      }
    }

    if (!wh.isExhibition) {
      totalUs += ourTeamPts;
      totalOpp += oppTeamPts;
    }
    const ourTelemetry = gettIsTop ? colTelemetry.top : colTelemetry.bot;
    const periodLog = parsePeriodByPeriodSequence(scoringLines, gettIsTop);
    const identity = resolveAthleteIdentity(ourName, allRoster);
    const canonicalName = identity.athlete?.name || ourName;
    const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

    parsedBouts.push({
      boutOrder: bIdx + 1,
      weight: wh.weight,
      isExhibition: wh.isExhibition,
      round: wh.isExhibition ? 'Extra Match (Exh.)' : 'Dual',
      roundOrder: bIdx + 1,
      athleteId,
      wrestlerName: canonicalName,
      rawWrestlerName: ourName,
      identityStatus: identity.matchType,
      opponentName: oppName,
      opponentSchool: gettIsTop ? botTeamCode : topTeamCode,
      result: outcome,
      method: parsedRes.method,
      scoreDetail: parsedRes.scoreDetail,
      winnerScore: parsedRes.winnerScore,
      loserScore: parsedRes.loserScore,
      durationSec: parsedRes.durationSec,
      teamPtsFor: wh.isExhibition ? 0 : ourTeamPts,
      teamPtsAgainst: wh.isExhibition ? 0 : oppTeamPts,
      td: ourTelemetry.td,
      rv: ourTelemetry.rv,
      esc: ourTelemetry.esc,
      nf: ourTelemetry.nf,
      periodLog
    });
  });

  // Check if TrackWrestling's final "Team Score:" line differs from bout sum (e.g., -1 unsportsmanlike conduct)
  let deductionUs = 0;
  let deductionOpp = 0;
  let deductionNote = '';
  const teamScoreIdx = rawLines.findIndex((l) => /^team score\s*:?$/i.test(l.trim()));
  if (teamScoreIdx !== -1) {
    const trailingNums = rawLines
      .slice(teamScoreIdx + 1)
      .map((l) => l.trim())
      .filter((t) => /^-?\d+$/.test(t))
      .map(Number);
    if (trailingNums.length >= 2) {
      const sheetTopFinal = trailingNums[0];
      const sheetBotFinal = trailingNums[1];
      const sheetUsFinal = gettIsTop ? sheetTopFinal : sheetBotFinal;
      const sheetOppFinal = gettIsTop ? sheetBotFinal : sheetTopFinal;
      if (sheetUsFinal < totalUs) {
        deductionUs = totalUs - sheetUsFinal;
        totalUs = sheetUsFinal;
      }
      if (sheetOppFinal < totalOpp) {
        deductionOpp = totalOpp - sheetOppFinal;
        totalOpp = sheetOppFinal;
      }
      if (deductionUs > 0 || deductionOpp > 0) {
        const noteLine = rawLines
          .slice(teamScoreIdx + 1)
          .map((l) => l.trim())
          .find((t) => t && !/^-?\d+$/.test(t));
        deductionNote = noteLine || 'Unsportsmanlike conduct';
      }
    }
  }

  return {
    bouts: parsedBouts,
    standardCount: parsedBouts.filter((b) => !b.isExhibition).length,
    exhibitionCount: parsedBouts.filter((b) => b.isExhibition).length,
    teamScoreUs: totalUs,
    teamScoreOpp: totalOpp,
    teamDeductionUs: deductionUs,
    teamDeductionOpp: deductionOpp,
    teamDeductionNote: deductionNote,
    opponentCode: gettIsTop ? botTeamCode : topTeamCode
  };
}

// ============================================================================
// 2B-2. PLAIN-TEXT / SIDEARM DUAL BOX SCORE PARSER (NO PRINT SCORE SHEET)
// ============================================================================
function getDualTeamPointsForMethod(method) {
  const m = String(method || '').toUpperCase();
  if (['FALL', 'FOR', 'M-FOR', 'DEF', 'INJ', 'DQ'].includes(m)) return 6;
  if (m === 'TF') return 5;
  if (m === 'MD') return 4;
  return 3;
}

function evaluateNcaaDualTiebreaker(
  varsityBouts,
  oppLabel = 'Opponent',
  { dedUs = 0, dedOpp = 0 } = {}
) {
  const bouts = (varsityBouts || [])
    .filter((b) => !b.isExhibition)
    .slice()
    .sort((a, b) => (a.boutOrder || 0) - (b.boutOrder || 0));

  if (!bouts.length) {
    return {
      winner: 'us',
      criterionCode: '3.21.a',
      criterionLabel: 'criterion 3.21.a (Greater number of victories)',
      detail: '0-0'
    };
  }

  // 3.21.a: Greater number of victories (forfeits, defaults & DQs count toward total victories)
  const usWins = bouts.filter((b) => b.result === 'W').length;
  const oppWins = bouts.filter((b) => b.result === 'L').length;
  if (usWins !== oppWins) {
    const usWon = usWins > oppWins;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.a',
      criterionLabel: 'criterion 3.21.a (Greater number of victories)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.max(usWins, oppWins)}-${Math.min(usWins, oppWins)})`
    };
  }

  // 3.21.b: Combined total number of falls, forfeits, defaults and disqualifications
  const sixPtMethods = new Set(['FALL', 'F', 'PIN', 'DEF', 'INJ', 'FOR', 'M-FOR', 'DQ']);
  const usSixPt = bouts.filter(
    (b) => b.result === 'W' && sixPtMethods.has(String(b.method || '').toUpperCase())
  ).length;
  const oppSixPt = bouts.filter(
    (b) => b.result === 'L' && sixPtMethods.has(String(b.method || '').toUpperCase())
  ).length;
  if (usSixPt !== oppSixPt) {
    const usWon = usSixPt > oppSixPt;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.b',
      criterionLabel: 'criterion 3.21.b (Combined falls, forfeits, defaults & DQs)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.max(usSixPt, oppSixPt)}-${Math.min(usSixPt, oppSixPt)})`
    };
  }

  // Criteria 3.21.c, 3.21.d, and 3.21.e count ONLY decisions, major decisions, and technical falls
  const pointDecisionMethods = new Set(['DEC', 'MD', 'TF']);
  let totalUsPts = 0;
  let totalOppPts = 0;
  let totalUsNfPts = 0;
  let totalOppNfPts = 0;
  let totalUsTd = 0;
  let totalOppTd = 0;
  let dualFirstTdSide = null;

  for (const b of bouts) {
    const m = String(b.method || '').toUpperCase();
    const isDecMdTf = pointDecisionMethods.has(m);

    if (isDecMdTf && b.winnerScore != null && b.loserScore != null) {
      if (b.result === 'W') {
        totalUsPts += Number(b.winnerScore) || 0;
        totalOppPts += Number(b.loserScore) || 0;
      } else {
        totalOppPts += Number(b.winnerScore) || 0;
        totalUsPts += Number(b.loserScore) || 0;
      }
    }

    let boutUsTd = isDecMdTf ? Number(b.td || 0) : 0;
    let loggedUsTd = 0;
    const periods = Array.isArray(b.periodLog) ? b.periodLog : [];

    for (const p of periods) {
      for (const tok of p.us || []) {
        if (/^Td\d+$/i.test(tok)) {
          if (!dualFirstTdSide) dualFirstTdSide = 'us';
          if (isDecMdTf) loggedUsTd++;
        }
        if (isDecMdTf) {
          const nfMatch = tok.match(/^N(\d+)$/i);
          if (nfMatch) totalUsNfPts += Number(nfMatch[1]) || 0;
        }
      }
      for (const tok of p.opp || []) {
        if (/^Td\d+$/i.test(tok)) {
          if (!dualFirstTdSide) dualFirstTdSide = 'opp';
          if (isDecMdTf) totalOppTd++;
        }
        if (isDecMdTf) {
          const nfMatch = tok.match(/^N(\d+)$/i);
          if (nfMatch) totalOppNfPts += Number(nfMatch[1]) || 0;
        }
      }
    }

    if (isDecMdTf) {
      if (loggedUsTd > boutUsTd) boutUsTd = loggedUsTd;
      totalUsTd += boutUsTd;
    }
  }

  // 3.21.c: Total match points scored only from decisions, major decisions and technical falls
  if (totalUsPts !== totalOppPts) {
    const usWon = totalUsPts > totalOppPts;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.c',
      criterionLabel: 'criterion 3.21.c (Total match points from Dec, MD & TF)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.max(totalUsPts, totalOppPts)}-${Math.min(totalUsPts, totalOppPts)})`
    };
  }

  // 3.21.d: Total near fall points scored only from decisions, major decisions and technical falls
  if (totalUsNfPts !== totalOppNfPts) {
    const usWon = totalUsNfPts > totalOppNfPts;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.d',
      criterionLabel: 'criterion 3.21.d (Total near-fall points from Dec, MD & TF)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.max(totalUsNfPts, totalOppNfPts)}-${Math.min(totalUsNfPts, totalOppNfPts)})`
    };
  }

  // 3.21.e: Total number of takedowns scored only from decisions, major decisions and technical falls
  if (totalUsTd !== totalOppTd) {
    const usWon = totalUsTd > totalOppTd;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.e',
      criterionLabel: 'criterion 3.21.e (Total takedowns from Dec, MD & TF)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.max(totalUsTd, totalOppTd)}-${Math.min(totalUsTd, totalOppTd)})`
    };
  }

  // 3.21.f: Least number of unsportsmanlike conduct calls (using team point deductions)
  const usUnsportsmanlike = Number(dedUs || 0);
  const oppUnsportsmanlike = Number(dedOpp || 0);
  if (usUnsportsmanlike !== oppUnsportsmanlike) {
    const usWon = usUnsportsmanlike < oppUnsportsmanlike;
    return {
      winner: usWon ? 'us' : 'opp',
      criterionCode: '3.21.f',
      criterionLabel: 'criterion 3.21.f (Least unsportsmanlike conduct calls)',
      detail: `${usWon ? 'Gettysburg' : oppLabel} (${Math.min(usUnsportsmanlike, oppUnsportsmanlike)}-${Math.max(usUnsportsmanlike, oppUnsportsmanlike)})`
    };
  }

  // 3.21.g: First takedown scored in the dual meet
  const usWonFirstTd = dualFirstTdSide !== 'opp';
  return {
    winner: usWonFirstTd ? 'us' : 'opp',
    criterionCode: '3.21.g',
    criterionLabel: 'criterion 3.21.g (First takedown scored in the dual meet)',
    detail: usWonFirstTd ? 'Gettysburg' : oppLabel
  };
}

function parsePlainTextDualBoxScore(rawText, { allRoster = [], opponentNameHint = '' }) {
  const lines = String(rawText || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) {
    return { error: 'Pasted Dual Box Score text is empty.' };
  }

  const parsedBouts = [];
  let totalUs = 0;
  let totalOpp = 0;
  let detectedOppCode = 'OPP';

  const isGettysburgSide = (name, code) => {
    const c = String(code || '').trim().toLowerCase();
    if (c === 'gc' || c === 'gett' || c === 'gettysburg') return true;
    if (c && c !== 'opp') return false;
    const id = resolveAthleteIdentity(name, allRoster);
    return id.matchType === 'exact';
  };

  for (let i = 0; i < lines.length; i++) {
    // Strip trailing running score columns if copied from an HTML table (e.g. "\t3\t0" or "  3  0")
    const line = lines[i].replace(/(?:\t|\s{2,})\d+\s+\d+\s*$/, '').trim();

    // Match weight prefix: e.g., "125:", "125 -", "125\t", "*133:"
    const wtMatch = line.match(/^(\*?)(125|133|141|149|157|165|174|184|197|285)\s*[:\-–\.]?\s+(.+)$/);
    if (!wtMatch) continue;

    const isExhibition = wtMatch[1] === '*';
    const weight = wtMatch[2];
    const rest = wtMatch[3].trim();

    // Pattern A: Forfeit without explicit loser ("Noah Hinkel (GC) wins by forfeit" / "win by forfeit")
    const forSoloMatch = rest.match(
      /^(.+?)(?:\s*\(([^()]+)\))?\s+(?:wins?\s+by\s+forfeit|won\s+by\s+forfeit|forfeit)$/i
    );
    if (forSoloMatch) {
      const wName = forSoloMatch[1].trim();
      const wCode = (forSoloMatch[2] || '').trim();
      const usWon = isGettysburgSide(wName, wCode);
      const ourRaw = usWon ? wName : 'Forfeit';
      const oppRaw = usWon ? 'Forfeit' : wName;
      if (!usWon && wCode && wCode.toUpperCase() !== 'GC') {
        detectedOppCode = wCode.toUpperCase();
      }
      const identity = resolveAthleteIdentity(ourRaw, allRoster);
      const canonicalName = identity.athlete?.name || ourRaw;
      const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);
      const pts = isExhibition ? 0 : 6;
      if (!isExhibition) {
        if (usWon) totalUs += pts;
        else totalOpp += pts;
      }
      parsedBouts.push({
        boutOrder: parsedBouts.length + 1,
        weight,
        isExhibition,
        round: isExhibition ? 'Extra Match (Exh.)' : 'Dual',
        roundOrder: parsedBouts.length + 1,
        athleteId,
        wrestlerName: canonicalName,
        rawWrestlerName: ourRaw,
        identityStatus: identity.matchType,
        opponentName: oppRaw,
        opponentSchool: detectedOppCode,
        result: usWon ? 'W' : 'L',
        method: 'FOR',
        scoreDetail: 'FOR',
        winnerScore: null,
        loserScore: null,
        durationSec: null,
        teamPtsFor: usWon ? pts : 0,
        teamPtsAgainst: usWon ? 0 : pts,
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0,
        periodLog: []
      });
      continue;
    }

    // Pattern B: Standard recap line
    // Examples:
    //   "Noah Hinkel (GC) dec. Joe Smith (SHIP), 6-2"
    //   "Justin Richey (GC) pinned Mike Jones (SHIP), 2:34"
    //   "Torey Falkinburg (GC) tech. fall Kyle Von Schmidt (SHIP), 17-2 (6:20)"
    //   "Noah Hinkel (GC) over Joe Smith (SHIP) (Dec 6-2)"
    const verbRegex =
      /^(.+?)(?:\s*\(([^()]+)\))?\s+(pinned|fall|tech\.?\s*fall|tf|maj\.?\s*dec\.?|major\s+decision|md|dec\.?|decision|def\.?|over|inj\.?\s*def\.?|medical\s+forfeit|m\.?\s*for\.?|forfeit|for\.?|dq)\s+(.+?)(?:\s*\(([^()]+)\))?(?:(?:\s*[,;\-–]\s*|\s+\()([^()]+)\)?)?$/i;
    const m = rest.match(verbRegex);
    if (!m) continue;

    const winName = m[1].trim();
    const winCode = (m[2] || '').trim();
    const rawVerb = m[3].trim().toLowerCase();
    const loseName = m[4].trim();
    const loseCode = (m[5] || '').trim();
    const tailDetail = (m[6] || '').trim();

    let method = 'DEC';
    if (rawVerb.startsWith('pin') || rawVerb === 'fall') method = 'FALL';
    else if (rawVerb.startsWith('tech') || rawVerb === 'tf') method = 'TF';
    else if (rawVerb.startsWith('maj') || rawVerb === 'md') method = 'MD';
    else if (rawVerb.startsWith('inj')) method = 'INJ';
    else if (rawVerb.startsWith('m.') || rawVerb.startsWith('medical')) method = 'M-FOR';
    else if (rawVerb.startsWith('for')) method = 'FOR';
    else if (rawVerb === 'dq') method = 'DQ';
    else if (rawVerb === 'over' || rawVerb.startsWith('def')) {
      const parsedTail = parseTrackSummaryOutcomeParen(tailDetail);
      method = parsedTail.method;
    }

    const timeMatch = tailDetail.match(/(\d{1,2}:\d{2})/);
    const timeStr = timeMatch ? timeMatch[1] : '';
    const durationSec = timeStr ? parseTimeToSec(timeStr) : null;
    const scoreMatch = tailDetail.match(/(\d+\s*-\s*\d+)/);
    const scorePart = scoreMatch ? scoreMatch[1].replace(/\s+/g, '') : '';
    const [wPts, lPts] = scorePart ? scorePart.split('-').map(Number) : [null, null];
    const otMatch = tailDetail.match(/\b(SV-\d+|SV|TB-\d+|TB|UTB)\b/i);
    const otSuffix = otMatch ? ` ${otMatch[1].toUpperCase()}` : '';

    let scoreDetail = method;
    if (method === 'FALL') scoreDetail = timeStr ? `FALL ${timeStr}` : 'FALL';
    else if (method === 'TF') {
      const lbl = [scorePart, timeStr].filter(Boolean).join(' ');
      scoreDetail = lbl ? `TF ${lbl}` : 'TF';
    } else if (method === 'MD') scoreDetail = scorePart ? `MD ${scorePart}` : 'MD';
    else if (method === 'DEC') scoreDetail = scorePart ? `DEC ${scorePart}${otSuffix}` : `DEC${otSuffix}`;
    else if (method === 'FOR') scoreDetail = 'FOR';
    else if (method === 'M-FOR') scoreDetail = 'M FOR';
    else if (method === 'INJ') scoreDetail = timeStr ? `INJ ${timeStr}` : 'INJ';

    const winIsUs = isGettysburgSide(winName, winCode);
    const loseIsUs = isGettysburgSide(loseName, loseCode);
    const usWon = winIsUs || !loseIsUs;

    const ourRaw = usWon ? winName : loseName;
    const oppRaw = usWon ? loseName : winName;
    const rawOppCode = usWon ? loseCode : winCode;
    if (rawOppCode && rawOppCode.toUpperCase() !== 'GC' && rawOppCode.toUpperCase() !== 'GETT') {
      detectedOppCode = rawOppCode.toUpperCase();
    } else if (opponentNameHint && detectedOppCode === 'OPP') {
      const cleanHint = opponentNameHint.replace(/^(vs\.?|at|@)\s+/i, '').trim();
      if (cleanHint) detectedOppCode = cleanHint.slice(0, 4).toUpperCase();
    }

    const identity = resolveAthleteIdentity(ourRaw, allRoster);
    const canonicalName = identity.athlete?.name || ourRaw;
    const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);
    const pts = isExhibition ? 0 : getDualTeamPointsForMethod(method);

    if (!isExhibition) {
      if (usWon) totalUs += pts;
      else totalOpp += pts;
    }

    parsedBouts.push({
      boutOrder: parsedBouts.length + 1,
      weight,
      isExhibition,
      round: isExhibition ? 'Extra Match (Exh.)' : 'Dual',
      roundOrder: parsedBouts.length + 1,
      athleteId,
      wrestlerName: canonicalName,
      rawWrestlerName: ourRaw,
      identityStatus: identity.matchType,
      opponentName: oppRaw,
      opponentSchool: detectedOppCode,
      result: usWon ? 'W' : 'L',
      method,
      scoreDetail,
      winnerScore: wPts,
      loserScore: lPts,
      durationSec,
      teamPtsFor: usWon ? pts : 0,
      teamPtsAgainst: usWon ? 0 : pts,
      td: 0,
      rv: 0,
      esc: 0,
      nf: 0,
      periodLog: []
    });
  }

  if (!parsedBouts.length) {
    return {
      error:
        'Could not parse any dual bouts. Paste either a TrackWrestling Print Score Sheet OR box score lines (e.g., "125: Noah Hinkel (GC) dec. Joe Smith (OPP), 6-2").'
    };
  }

  return {
    bouts: parsedBouts,
    standardCount: parsedBouts.filter((b) => !b.isExhibition).length,
    exhibitionCount: parsedBouts.filter((b) => b.isExhibition).length,
    teamScoreUs: totalUs,
    teamScoreOpp: totalOpp,
    teamDeductionUs: 0,
    teamDeductionOpp: 0,
    teamDeductionNote: '',
    opponentCode: detectedOppCode
  };
}

// ============================================================================
// 2C. TRACKWRESTLING TOURNAMENT PRINT SCORE SHEET ENRICHMENT PARSER
// ============================================================================
function extractDualColumnTelemetry(lines) {
  const top = { td: 0, rv: 0, esc: 0, nf: 0, pts: 0 };
  const bot = { td: 0, rv: 0, esc: 0, nf: 0, pts: 0 };

  const pairs = tokenizeTrackDualPairs(lines);
  for (const { topTokens, botTokens } of pairs) {
    for (const [target, tokens] of [
      [top, topTokens],
      [bot, botTokens]
    ]) {
      for (const tok of tokens) {
        let m;
        if ((m = tok.match(/^Td(\d+)$/i))) {
          target.td++;
          target.pts += Number(m[1]);
        } else if ((m = tok.match(/^R(\d+)$/i))) {
          target.rv++;
          target.pts += Number(m[1]);
        } else if ((m = tok.match(/^E(\d+)$/i))) {
          target.esc++;
          target.pts += Number(m[1]);
        } else if ((m = tok.match(/^N(\d+)$/i))) {
          target.nf++;
          target.pts += Number(m[1]);
        } else if ((m = tok.match(/^P(\d+)$/i))) {
          target.pts += Number(m[1]);
        }
      }
    }
  }

  return { top, bot };
}

function parseTrackTournamentScoreSheet(rawText, { allRoster = [], existingEventBouts = [] }) {
  const rawLines = String(rawText || '')
    .replace(/\r/g, '')
    .split('\n');

  const weightHeaders = [];
  rawLines.forEach((line, idx) => {
    const m = line.trim().match(/^(125|133|141|149|157|165|174|184|197|285)$/);
    if (m) {
      weightHeaders.push({ lineIdx: idx, weight: m[1] });
    }
  });

  if (!weightHeaders.length) {
    return {
      error:
        'Could not find any weight class headers (125–285) in the pasted TrackWrestling Tournament Print Score Sheet.'
    };
  }

  const parsedEntries = [];

  weightHeaders.forEach((wh, bIdx) => {
    const startIdx = wh.lineIdx + 1;
    const endIdx =
      bIdx + 1 < weightHeaders.length ? weightHeaders[bIdx + 1].lineIdx : rawLines.length;
    const blockLines = rawLines.slice(startIdx, endIdx);

    let cursor = blockLines.length - 1;
    while (cursor >= 0 && !blockLines[cursor].trim()) cursor--;
    const resultRaw = cursor >= 0 ? blockLines[cursor].trim() : '';
    const bodyLines = blockLines.slice(0, Math.max(0, cursor));

    if (/^bye$/i.test(resultRaw) || /^nc$/i.test(resultRaw)) {
      return;
    }

    const nonEmpty = bodyLines.map((l) => l.trim()).filter(Boolean);
    if (nonEmpty.length < 2) return;

    const topName = nonEmpty[0];
    const botName = nonEmpty[1];
    const scoringLines = bodyLines.slice(2);

    const topId = resolveAthleteIdentity(topName, allRoster);
    const botId = resolveAthleteIdentity(botName, allRoster);

    const topNorm = normalizePersonKey(topName);
    const botNorm = normalizePersonKey(botName);
    const inEventTop =
      Boolean(topId.athlete) ||
      existingEventBouts.some((b) => normalizePersonKey(b.wrestlerName) === topNorm);
    const inEventBot =
      Boolean(botId.athlete) ||
      existingEventBouts.some((b) => normalizePersonKey(b.wrestlerName) === botNorm);

    if (!inEventTop && !inEventBot) return;

    const parsedRes = parseTrackDualResultLine(resultRaw);
    const colTelemetry = extractDualColumnTelemetry(scoringLines);
    const flatTelemetry = extractScoringTelemetry(scoringLines);

    const pushSideEntry = (side) => {
      const isTop = side === 'top';
      const ourRawName = isTop ? topName : botName;
      const oppRawName = isTop ? botName : topName;
      const identity = isTop ? topId : botId;
      const canonicalName = identity.athlete?.name || ourRawName;
      const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

      const defaultOutcome = isTop ? 'W' : 'L';
      const sideStats = isTop ? colTelemetry.top : colTelemetry.bot;
      const totalActions = sideStats.td + sideStats.rv + sideStats.esc + sideStats.nf;

      parsedEntries.push({
        entryIndex: parsedEntries.length,
        weight: wh.weight,
        athleteId,
        wrestlerName: canonicalName,
        rawWrestlerName: ourRawName,
        opponentName: oppRawName,
        result: defaultOutcome,
        method: parsedRes.method,
        scoreDetail: parsedRes.scoreDetail,
        durationSec: parsedRes.durationSec,
        td: totalActions > 0 ? sideStats.td : defaultOutcome === 'W' ? flatTelemetry.td : 0,
        rv: totalActions > 0 ? sideStats.rv : defaultOutcome === 'W' ? flatTelemetry.rv : 0,
        esc: totalActions > 0 ? sideStats.esc : defaultOutcome === 'W' ? flatTelemetry.esc : 0,
        nf: totalActions > 0 ? sideStats.nf : defaultOutcome === 'W' ? flatTelemetry.nf : 0
      });
    };

    if (inEventTop) pushSideEntry('top');
    if (inEventBot) pushSideEntry('bot');
  });

  // Pass 1: Strict match (weight + wrestler + W/L + opponent name)
  // Pass 2: Relaxed match (weight + wrestler + opponent name + method, ignoring W/L orientation)
  // Pass 3: Method + opponent last-name / fuzzy match (or exact pin duration match)
  const usedBoutIds = new Set();
  const matchedPairs = parsedEntries.map((entry) => ({
    ...entry,
    matchedBout: null,
    matchConfidence: 'unmatched'
  }));

  function tryMatchPass(relaxedOutcome, allowLooseName) {
    matchedPairs.forEach((pair) => {
      if (pair.matchedBout) return;
      const oppNorm = normalizePersonKey(pair.opponentName);
      const oppParts = oppNorm.split(' ');
      const oppFirstInit = oppParts[0]?.[0] || '';
      const oppLast = oppParts[oppParts.length - 1] || '';

      const isPairPin = /^(FALL|F|PIN)$/i.test(String(pair.method || ''));

      const candidate = existingEventBouts.find((b) => {
        if (usedBoutIds.has(b.id)) return false;
        if (String(b.weight) !== String(pair.weight)) return false;
        if (
          b.athleteId !== pair.athleteId &&
          normalizePersonKey(b.wrestlerName) !== normalizePersonKey(pair.wrestlerName)
        ) {
          return false;
        }
        if (!relaxedOutcome && b.result !== pair.result) return false;

        const isBoutPin =
          /^(FALL|F|PIN)$/i.test(String(b.method || '')) ||
          /^(FALL|F|PIN)\b/i.test(String(b.scoreDetail || ''));

        if (relaxedOutcome && !isPairPin && b.method !== pair.method && pair.method !== 'DEC') {
          return false;
        }
        if (relaxedOutcome && isPairPin && !isBoutPin && !allowLooseName) {
          return false;
        }

        const bOppNorm = normalizePersonKey(b.opponentName);
        const bParts = bOppNorm.split(' ');
        const bFirstInit = bParts[0]?.[0] || '';
        const bLast = bParts[bParts.length - 1] || '';

        const nameMatches =
          bOppNorm === oppNorm ||
          levenshtein(bOppNorm, oppNorm) <= 3 ||
          Boolean(
            oppLast &&
              bLast === oppLast &&
              (!allowLooseName ? oppFirstInit === bFirstInit : true)
          );

        if (nameMatches) return true;

        // Secondary fallback for pins when opponent spelling differs heavily: match same wrestler, weight, and pin time
        if (
          isPairPin &&
          isBoutPin &&
          pair.durationSec != null &&
          b.durationSec != null &&
          Math.abs(Number(pair.durationSec) - Number(b.durationSec)) <= 5
        ) {
          return true;
        }

        return false;
      });

      if (candidate) {
        usedBoutIds.add(candidate.id);
        pair.matchedBout = candidate;
        pair.result = candidate.result;
        pair.matchConfidence = relaxedOutcome ? 'relaxed' : 'exact';
      }
    });
  }

  tryMatchPass(false, false);
  tryMatchPass(true, false);
  tryMatchPass(true, true);

  return {
    gettysburgEntries: matchedPairs,
    matchedCount: matchedPairs.filter((m) => m.matchedBout).length,
    unmatchedCount: matchedPairs.filter((m) => !m.matchedBout).length
  };
}

// ============================================================================
// 2D. HISTORICAL MASS RESULTS PARSER (EXCEL / SHEETS CSV & TSV)
// ============================================================================
function deriveSeasonFromDate(dateStr, fallbackSeason = DEFAULT_SEASON) {
  const iso = String(dateStr || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!iso) return fallbackSeason;
  const year = Number(iso[1]);
  const month = Number(iso[2]);
  const startYear = month >= 8 ? year : year - 1;
  const endShort = String(startYear + 1).slice(-2);
  return `${startYear}-${endShort}`;
}

function normalizeHistoricalMethod(rawMethod) {
  const m = String(rawMethod || '').trim().toUpperCase();
  if (!m) return 'DEC';
  if (m === 'F' || m === 'FALL' || m === 'PIN') return 'FALL';
  if (m === 'TF' || m === 'TECH' || m === 'TECH FALL') return 'TF';
  if (m === 'MD' || m === 'MAJ' || m === 'MAJOR' || m === 'MAJOR DEC') return 'MD';
  if (m === 'DEC' || m === 'D') return 'DEC';
  if (m === 'FOR' || m === 'FF' || m === 'FORFEIT') return 'FOR';
  if (m === 'M-FOR' || m === 'MFOR' || m === 'MFF' || m === 'MED FOR') return 'M-FOR';
  if (m === 'DEF' || m === 'INJ' || m === 'DEFAULT') return 'DEF';
  if (m === 'DQ') return 'DQ';
  if (m === 'BYE') return 'BYE';
  return m;
}

function parseHistoricalBoutsBulk(rawText, { allRoster = [], defaultSeason = DEFAULT_SEASON } = {}) {
  const rows = parseDelimitedRows(rawText);
  if (rows.length < 2) {
    return { error: 'Historical sheet appears empty or missing data rows.' };
  }

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (preds) => headers.findIndex((h) => preds.some((p) => p(h)));

  const col = {
    season: findCol([(h) => h === 'season']),
    date: findCol([(h) => h === 'date']),
    eventOrOpp: findCol([(h) => h === 'opponent', (h) => h === 'event / opponent', (h) => h === 'meet']),
    wrestler: findCol([(h) => h === 'wrestler', (h) => h === 'athlete', (h) => h === 'name']),
    weight: findCol([(h) => h.startsWith('wt'), (h) => h.startsWith('weight')]),
    eventType: findCol([(h) => h === 'event', (h) => h === 'type', (h) => h === 'format']),
    wl: findCol([(h) => h === 'w/l', (h) => h === 'result', (h) => h === 'win/loss']),
    method: findCol([(h) => h === 'dec', (h) => h === 'method', (h) => h === 'win type']),
    scFor: findCol([(h) => h === 'sc for', (h) => h === 'for', (h) => h === 'pts for']),
    scAg: findCol([(h) => h === 'sc ag', (h) => h === 'against', (h) => h === 'pts ag']),
    min: findCol([(h) => h === 'min', (h) => h === 'minutes']),
    sec: findCol([(h) => h === 'sec', (h) => h === 'seconds']),
    time: findCol([(h) => h === 'time']),
    round: findCol([(h) => h === 'round']),
    oppWrestler: findCol([(h) => h === 'opp wrestler', (h) => h === 'opponent wrestler']),
    isConf: findCol([(h) => h === 'conf', (h) => h === 'conference', (h) => h === 'cc']),
    isPost: findCol([(h) => h === 'post', (h) => h === 'postseason'])
  };

  if (col.wrestler === -1 || col.date === -1 || col.wl === -1) {
    return {
      error:
        'Could not detect required columns (Date, Wrestler, W/L). Detected headers: [' +
        rows[0].filter(Boolean).join(' | ') +
        ']'
    };
  }

  const parsedBouts = [];
  const eventMap = new Map();
  const seasonSet = new Set();
  const wrestlerSet = new Set();

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const wrestlerRaw = (r[col.wrestler] || '').trim();
    const rawDate = (r[col.date] || '').trim();
    if (!wrestlerRaw || !rawDate) continue;

    const seasonId =
      col.season !== -1 && r[col.season]
        ? String(r[col.season]).trim()
        : deriveSeasonFromDate(rawDate, defaultSeason);
    const isoDate = normalizeScheduleDate(rawDate, seasonId);
    const rawEventOrOpp = col.eventOrOpp !== -1 ? (r[col.eventOrOpp] || '').trim() : 'Unknown Event';
    const rawType = col.eventType !== -1 ? (r[col.eventType] || '').trim().toLowerCase() : '';
    const isDual = rawType.startsWith('d');
    const eventType = isDual ? 'dual' : 'tournament';

    const weight = col.weight !== -1 ? normalizeWeightValue(r[col.weight]) : '125';
    const rawWl = (r[col.wl] || '').trim().toUpperCase();
    const result = rawWl.startsWith('W') ? 'W' : rawWl.startsWith('L') ? 'L' : 'BYE';
    const method = col.method !== -1 ? normalizeHistoricalMethod(r[col.method]) : 'DEC';

    const scForVal = col.scFor !== -1 && r[col.scFor] !== '' ? Number(r[col.scFor]) : null;
    const scAgVal = col.scAg !== -1 && r[col.scAg] !== '' ? Number(r[col.scAg]) : null;
    const hasValidScore =
      scForVal != null && scAgVal != null && !Number.isNaN(scForVal) && !Number.isNaN(scAgVal);
    const winnerScore = hasValidScore ? Math.max(scForVal, scAgVal) : null;
    const loserScore = hasValidScore ? Math.min(scForVal, scAgVal) : null;
    const scorePart = hasValidScore ? `${winnerScore}-${loserScore}` : '';

    let durationSec = null;
    let timeStr = '';
    if (col.min !== -1 || col.sec !== -1) {
      const mVal = col.min !== -1 && r[col.min] !== '' ? Number(r[col.min]) : 0;
      const sVal = col.sec !== -1 && r[col.sec] !== '' ? Number(r[col.sec]) : 0;
      if (!Number.isNaN(mVal) && !Number.isNaN(sVal) && (mVal > 0 || sVal > 0)) {
        durationSec = mVal * 60 + sVal;
        timeStr = `${mVal}:${String(sVal).padStart(2, '0')}`;
      }
    } else if (col.time !== -1 && r[col.time]) {
      timeStr = String(r[col.time]).trim();
      durationSec = parseTimeToSec(timeStr);
    }

    let scoreDetail = method;
    if (method === 'FALL') scoreDetail = timeStr ? `FALL ${timeStr}` : 'FALL';
    else if (method === 'TF') {
      const lbl = [scorePart, timeStr].filter(Boolean).join(' ');
      scoreDetail = lbl ? `TF ${lbl}` : 'TF';
    } else if (method === 'MD') scoreDetail = scorePart ? `MD ${scorePart}` : 'MD';
    else if (method === 'DEC') scoreDetail = scorePart ? `DEC ${scorePart}` : 'DEC';
    else if (method === 'FOR') scoreDetail = 'FOR';
    else if (method === 'M-FOR') scoreDetail = 'M FOR';
    else if (method === 'DEF') scoreDetail = timeStr ? `DEF ${timeStr}` : 'DEF';

    const identity = resolveAthleteIdentity(wrestlerRaw, allRoster);
    const canonicalName = identity.athlete?.name || wrestlerRaw;
    const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

    const isConf =
      col.isConf !== -1 && ['y', 'yes', 'true', '1', 'cc'].includes(String(r[col.isConf] || '').toLowerCase());
    const isPost =
      col.isPost !== -1 && ['y', 'yes', 'true', '1', 'post'].includes(String(r[col.isPost] || '').toLowerCase());

    const compKey = `${seasonId}__${isoDate}__${slugifyId('ev', rawEventOrOpp)}__${eventType}`;
    if (!eventMap.has(compKey)) {
      eventMap.set(compKey, {
        key: compKey,
        seasonId,
        date: isoDate,
        name: rawEventOrOpp,
        eventType,
        isConference: isConf,
        isPostseason: isPost,
        boutCount: 0,
        teamPtsFor: 0,
        teamPtsAgainst: 0
      });
    }
    const ev = eventMap.get(compKey);
    ev.boutCount++;

    const teamPts = isDual ? getDualTeamPointsForMethod(method) : 0;
    const teamPtsFor = isDual && result === 'W' ? teamPts : 0;
    const teamPtsAgainst = isDual && result === 'L' ? teamPts : 0;
    ev.teamPtsFor += teamPtsFor;
    ev.teamPtsAgainst += teamPtsAgainst;

    const oppName =
      col.oppWrestler !== -1 && r[col.oppWrestler]
        ? String(r[col.oppWrestler]).trim()
        : isDual
        ? `${rawEventOrOpp} Opponent`
        : 'Unknown';

    seasonSet.add(seasonId);
    wrestlerSet.add(canonicalName);

    parsedBouts.push({
      compKey,
      seasonId,
      date: isoDate,
      competitionName: rawEventOrOpp,
      eventType,
      weight,
      round: col.round !== -1 && r[col.round] ? String(r[col.round]).trim() : isDual ? 'Dual' : 'Tournament',
      roundOrder: i,
      boutOrder: i,
      athleteId,
      wrestlerName: canonicalName,
      identityStatus: identity.matchType,
      opponentName: oppName,
      opponentSchool: isDual ? rawEventOrOpp : '',
      result,
      method,
      scoreDetail,
      winnerScore,
      loserScore,
      durationSec,
      teamPtsFor,
      teamPtsAgainst,
      isExhibition: false
    });
  }

  if (!parsedBouts.length) {
    return { error: 'No valid historical bout rows could be parsed.' };
  }

  return {
    bouts: parsedBouts,
    events: Array.from(eventMap.values()).sort(compareEventsChronological),
    seasons: Array.from(seasonSet).sort(),
    wrestlerCount: wrestlerSet.size
  };
}

// ============================================================================
// 3. MAIN WRESTLING COMMAND CENTER APP (DEFAULT EXPORT)
// ============================================================================
export default function App() {
  const [user, setUser] = useState(null);
  const [cloudStatus, setCloudStatus] = useState('syncing');
  const [cloudSourceDetail, setCloudSourceDetail] = useState('Connecting to mwrest-records...');
  const [loading, setLoading] = useState(false);

  const [seasons, setSeasons] = useState(() => readLocalJson(LS_KEYS.seasons, DEFAULT_SEASONS));
  const [roster, setRoster] = useState(() => readLocalJson(LS_KEYS.roster, []));
  const [competitions, setCompetitions] = useState(() => readLocalJson(LS_KEYS.comps, []));
  const [eventSeries, setEventSeries] = useState(() => readLocalJson(LS_KEYS.events, []));
  const [bouts, setBouts] = useState(() => readLocalJson(LS_KEYS.bouts, []));

  // Navigation: 'home' | 'master' | 'ingest' | 'boxscores' | 'stats' | 'records'
  const [activePillar, setActivePillar] = useState('home');
  const [masterSection, setMasterSection] = useState('roster');
  const [selectedSeason, setSelectedSeason] = useState(DEFAULT_SEASON);
  const [globalSearch, setGlobalSearch] = useState('');
  const [inspectedAthlete, setInspectedAthlete] = useState(null);
  const [recordBookJumpAthleteId, setRecordBookJumpAthleteId] = useState('');
  const [recordBookJumpTab, setRecordBookJumpTab] = useState('');
  const [statusBanner, setStatusBanner] = useState('');

  async function fetchFromFirebase() {
    setLoading(true);
    setCloudStatus('syncing');
    try {
      await signInAnonymously(auth).catch(() => {});

      const [seasonSnap, rosterSnap, compSnap, eventsSnap, boutsSnap] = await Promise.all([
        getDocs(collection(db, SEASONS_COLLECTION)),
        getDocs(collection(db, ROSTER_COLLECTION)),
        getDocs(collection(db, COMP_COLLECTION)),
        getDocs(collection(db, EVENTS_COLLECTION)),
        getDocs(collection(db, BOUTS_COLLECTION))
      ]);

      let loadedSeasons = seasonSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!loadedSeasons.length) {
        loadedSeasons = DEFAULT_SEASONS;
        const batch = writeBatch(db);
        DEFAULT_SEASONS.forEach((s) => {
          batch.set(doc(db, SEASONS_COLLECTION, s.seasonId), s, { merge: true });
        });
        await batch.commit();
      } else {
        loadedSeasons.sort((a, b) => (b.seasonId || '').localeCompare(a.seasonId || ''));
      }

      const loadedRoster = rosterSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const loadedComps = compSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort(compareEventsChronological);
      const loadedEvents = eventsSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
      const loadedBouts = boutsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      setSeasons(loadedSeasons);
      setRoster(loadedRoster);
      setCompetitions(loadedComps);
      setEventSeries(loadedEvents);
      setBouts(loadedBouts);
      setCloudStatus('synced');
      setCloudSourceDetail(
        `Connected to mwrest-records (${loadedRoster.length} athletes, ${loadedComps.length} events, ${loadedBouts.length} bouts)`
      );

      localStorage.setItem(LS_KEYS.seasons, JSON.stringify(loadedSeasons));
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(loadedRoster));
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(loadedComps));
      localStorage.setItem(LS_KEYS.events, JSON.stringify(loadedEvents));
      localStorage.setItem(LS_KEYS.bouts, JSON.stringify(loadedBouts));
    } catch (err) {
      console.error('[mwrest] Firebase sync error:', err);
      setCloudStatus('error');
      setCloudSourceDetail(err?.message || 'Firestore sync failed');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u || null));
    fetchFromFirebase();
    return () => unsub();
  }, []);

  const globalSearchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    return roster
      .filter(
        (a) =>
          String(a.name || '').toLowerCase().includes(q) ||
          String(a.weight || '').includes(q) ||
          String(a.hometown || '').toLowerCase().includes(q) ||
          String(a.major || '').toLowerCase().includes(q) ||
          (a.aliases || []).some((al) => String(al).toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [roster, globalSearch]);

  const seasonRoster = useMemo(() => {
    return roster
      .filter((w) => Array.isArray(w.seasons) && w.seasons.includes(selectedSeason))
      .map((w) => {
        const snap = w.seasonMeta?.[selectedSeason];
        return {
          ...w,
          displayWeight: snap?.weight || w.weight || '125',
          displayClassYear: snap?.classYear || w.classYear || ''
        };
      })
      .sort(
        (a, b) =>
          Number(a.displayWeight || 999) - Number(b.displayWeight || 999) ||
          String(a.lastName || a.name || '').localeCompare(String(b.lastName || b.name || ''))
      );
  }, [roster, selectedSeason]);

  const seasonComps = useMemo(() => {
    return competitions
      .filter((c) => c.seasonId === selectedSeason)
      .sort(compareEventsChronological);
  }, [competitions, selectedSeason]);

  const seasonBouts = useMemo(
    () => bouts.filter((b) => b.seasonId === selectedSeason),
    [bouts, selectedSeason]
  );

  const dualStats = useMemo(() => {
    const duals = seasonComps.filter((c) => c.eventType === 'dual');
    let w = 0;
    let l = 0;
    let ccW = 0;
    let ccL = 0;
    for (const d of duals) {
      if (d.teamScoreUs != null && d.teamScoreOpp != null && d.teamScoreUs !== '' && d.teamScoreOpp !== '') {
        const isWin = Number(d.teamScoreUs) > Number(d.teamScoreOpp);
        if (isWin) {
          w++;
          if (d.isConference) ccW++;
        } else {
          l++;
          if (d.isConference) ccL++;
        }
      }
    }
    return { totalDuals: duals.length, w, l, ccW, ccL };
  }, [seasonComps]);

  // --- Roster Mutations ---
  async function persistRosterItem(item) {
    const id = item.id || slugifyId('wrestler', item.name);
    const { firstName, lastName } = splitFirstLastName(item.name);
    const seasonMeta = {
      ...(item.seasonMeta || {}),
      [selectedSeason]: {
        weight: item.weight || '125',
        classYear: item.classYear || ''
      }
    };
    const payload = {
      classYear: '',
      weight: '125',
      height: '',
      hometown: '',
      highSchool: '',
      major: '',
      pronunciation: '',
      ...item,
      id,
      firstName,
      lastName,
      seasonMeta,
      aliases: Array.from(new Set([...(item.aliases || []), ...generateAliases(item.name)]))
    };
    const next = [...roster.filter((r) => r.id !== id), payload];
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
    try {
      await setDoc(doc(db, ROSTER_COLLECTION, id), payload, { merge: true });
      setCloudStatus('synced');
      setStatusBanner(`Saved ${payload.name} to ${ROSTER_COLLECTION}.`);
    } catch (err) {
      console.error('[mwrest] Roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving ${payload.name}: ${err?.message}`);
    }
  }

  async function commitParsedRosterRows(rowsToCommit) {
    if (!rowsToCommit.length) return;
    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const row of rowsToCommit) {
      const targetId = row.linkToAthleteId || slugifyId('wrestler', row.name);
      const prev = map.get(targetId) || {};
      const canonicalName = prev.name || row.name;
      const { firstName, lastName } = splitFirstLastName(canonicalName);
      const seasonsSet = new Set([...(prev.seasons || []), selectedSeason]);
      const updatedSeasonMeta = {
        ...(prev.seasonMeta || {}),
        [selectedSeason]: {
          weight: row.weight || prev.weight || '125',
          classYear: row.classYear || prev.classYear || ''
        }
      };

      const updated = {
        ...prev,
        id: targetId,
        name: canonicalName,
        firstName: prev.firstName || firstName,
        lastName: prev.lastName || lastName,
        classYear: row.classYear || prev.classYear || '',
        weight: row.weight || prev.weight || '125',
        height: row.height || prev.height || '',
        hometown: row.hometown || prev.hometown || '',
        highSchool: row.highSchool || prev.highSchool || '',
        major: row.major || prev.major || '',
        pronunciation: row.pronunciation || prev.pronunciation || '',
        seasons: Array.from(seasonsSet),
        seasonMeta: updatedSeasonMeta,
        aliases: Array.from(
          new Set([
            ...(prev.aliases || []),
            ...generateAliases(canonicalName),
            ...generateAliases(row.name)
          ])
        )
      };

      map.set(targetId, updated);
      batch.set(doc(db, ROSTER_COLLECTION, targetId), updated, { merge: true });
    }

    const nextRoster = Array.from(map.values());
    setRoster(nextRoster);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(nextRoster));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Saved ${rowsToCommit.length} roster entries into ${selectedSeason}.`);
    } catch (err) {
      console.error('[mwrest] Bulk roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Bulk import error: ${err?.message}`);
    }
  }

  async function carryOverReturningWrestlers(selectedIds, bumpClassYear = true) {
    if (!selectedIds.length) return;
    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const id of selectedIds) {
      const prev = map.get(id);
      if (!prev) continue;
      const nextClass = bumpClassYear
        ? CLASS_PROGRESSION[prev.classYear] || prev.classYear || ''
        : prev.classYear || '';
      const updated = {
        ...prev,
        classYear: nextClass,
        seasons: Array.from(new Set([...(prev.seasons || []), selectedSeason])),
        seasonMeta: {
          ...(prev.seasonMeta || {}),
          [selectedSeason]: {
            weight: prev.weight || '125',
            classYear: nextClass
          }
        }
      };
      map.set(id, updated);
      batch.set(doc(db, ROSTER_COLLECTION, id), updated, { merge: true });
    }

    const nextRoster = Array.from(map.values());
    setRoster(nextRoster);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(nextRoster));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Carried over ${selectedIds.length} returning wrestlers to ${selectedSeason}.`);
    } catch (err) {
      console.error('[mwrest] Carry-over write error:', err);
      setCloudStatus('error');
    }
  }

  async function mergeDuplicateAthletes(primaryId, duplicateId) {
    if (!primaryId || !duplicateId || primaryId === duplicateId) return;
    const primary = roster.find((a) => a.id === primaryId);
    const dup = roster.find((a) => a.id === duplicateId);
    if (!primary || !dup) return;

    const { firstName, lastName } = splitFirstLastName(primary.name);
    const merged = {
      ...primary,
      firstName: primary.firstName || firstName,
      lastName: primary.lastName || lastName,
      height: primary.height || dup.height || '',
      hometown: primary.hometown || dup.hometown || '',
      highSchool: primary.highSchool || dup.highSchool || '',
      major: primary.major || dup.major || '',
      pronunciation: primary.pronunciation || dup.pronunciation || '',
      seasons: Array.from(new Set([...(primary.seasons || []), ...(dup.seasons || [])])),
      seasonMeta: { ...(dup.seasonMeta || {}), ...(primary.seasonMeta || {}) },
      aliases: Array.from(
        new Set([
          ...(primary.aliases || []),
          ...(dup.aliases || []),
          ...generateAliases(dup.name)
        ])
      )
    };

    const nextRoster = [...roster.filter((a) => a.id !== primaryId && a.id !== duplicateId), merged];
    setRoster(nextRoster);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(nextRoster));

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, ROSTER_COLLECTION, primaryId), merged, { merge: true });
      batch.delete(doc(db, ROSTER_COLLECTION, duplicateId));
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Merged "${dup.name}" into "${primary.name}".`);
    } catch (err) {
      console.error('[mwrest] Merge athletes error:', err);
      setCloudStatus('error');
    }
  }

  async function deleteRosterItem(id) {
    const next = roster.filter((r) => r.id !== id);
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
    try {
      await deleteDoc(doc(db, ROSTER_COLLECTION, id));
    } catch (err) {
      console.error('[mwrest] Delete roster error:', err);
    }
  }

  // --- Schedule & Canonical Event Series Mutations ---
  async function ensureCanonicalSeries({ rawName, eventType, overrideSeriesId = null }) {
    if (overrideSeriesId === '__new__') {
      const cleanTitle = canonicalizeEventTitle(rawName) || rawName;
      const id = slugifyId('series', cleanTitle);
      const created = {
        id,
        title: cleanTitle,
        eventType,
        aliases: Array.from(new Set([cleanTitle, rawName].filter(Boolean)))
      };
      const nextSeriesList = [...eventSeries.filter((s) => s.id !== id), created].sort((a, b) =>
        String(a.title || '').localeCompare(String(b.title || ''))
      );
      setEventSeries(nextSeriesList);
      localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));
      await setDoc(doc(db, EVENTS_COLLECTION, id), created, { merge: true });
      return created;
    }

    if (overrideSeriesId) {
      const existing = eventSeries.find((s) => s.id === overrideSeriesId);
      if (existing) {
        const updatedAliases = Array.from(
          new Set([...(existing.aliases || []), canonicalizeEventTitle(rawName), rawName])
        );
        const updatedSeries = { ...existing, aliases: updatedAliases };
        const nextSeriesList = [...eventSeries.filter((s) => s.id !== existing.id), updatedSeries];
        setEventSeries(nextSeriesList);
        localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));
        await setDoc(doc(db, EVENTS_COLLECTION, existing.id), updatedSeries, { merge: true });
        return updatedSeries;
      }
    }

    const resolved = resolveCanonicalEventSeries(rawName, eventType, eventSeries);
    if (resolved.series) return resolved.series;

    const id = slugifyId('series', resolved.canonicalTitle || rawName);
    const created = {
      id,
      title: resolved.canonicalTitle || rawName,
      eventType,
      aliases: Array.from(new Set([resolved.canonicalTitle, rawName].filter(Boolean)))
    };
    const nextSeriesList = [...eventSeries.filter((s) => s.id !== id), created].sort((a, b) =>
      String(a.title || '').localeCompare(String(b.title || ''))
    );
    setEventSeries(nextSeriesList);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));
    await setDoc(doc(db, EVENTS_COLLECTION, id), created, { merge: true });
    return created;
  }

  async function persistCompetitionItem(comp, overrideSeriesId = null) {
    const series = await ensureCanonicalSeries({
      rawName: comp.name,
      eventType: comp.eventType,
      overrideSeriesId
    });
    const id = comp.id || slugifyId('comp', `${comp.seasonId}_${comp.date}_${comp.name}`);
    const sameDayExisting = competitions.filter(
      (c) =>
        c.seasonId === (comp.seasonId || selectedSeason) &&
        (c.date || '') === (comp.date || '') &&
        c.id !== id
    );
    const defaultOrder =
      comp.eventOrder != null
        ? Number(comp.eventOrder)
        : sameDayExisting.reduce((max, c) => Math.max(max, Number(c.eventOrder) || 0), 0) + 1;
    const payload = {
      ...comp,
      id,
      seasonId: comp.seasonId || selectedSeason,
      eventOrder: defaultOrder,
      canonicalEventId: series.id,
      canonicalEventTitle: series.title
    };
    const next = [...competitions.filter((c) => c.id !== id), payload].sort(
      compareEventsChronological
    );
    setCompetitions(next);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(next));
    try {
      await setDoc(doc(db, COMP_COLLECTION, id), payload, { merge: true });
      setCloudStatus('synced');
      setStatusBanner(`Saved "${payload.name}" (Series: ${series.title}).`);
    } catch (err) {
      console.error('[mwrest] Competition write error:', err);
      setCloudStatus('error');
    }
  }

  async function reorderSameDayCompetition(compId, direction) {
    const target = competitions.find((c) => c.id === compId);
    if (!target) return;
    const sameDayList = competitions
      .filter(
        (c) => c.seasonId === target.seasonId && (c.date || '') === (target.date || '')
      )
      .sort(compareEventsChronological);
    const idx = sameDayList.findIndex((c) => c.id === compId);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sameDayList.length) return;

    const reordered = [...sameDayList];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);

    const updatedMap = new Map();
    const batch = writeBatch(db);
    reordered.forEach((item, i) => {
      const nextItem = { ...item, eventOrder: i + 1 };
      updatedMap.set(item.id, nextItem);
      batch.set(doc(db, COMP_COLLECTION, item.id), { eventOrder: i + 1 }, { merge: true });
    });

    const nextComps = competitions
      .map((c) => updatedMap.get(c.id) || c)
      .sort(compareEventsChronological);
    const nextBouts = bouts.map((b) =>
      updatedMap.has(b.competitionId)
        ? { ...b, eventOrder: updatedMap.get(b.competitionId).eventOrder }
        : b
    );
    bouts.forEach((b) => {
      if (updatedMap.has(b.competitionId)) {
        batch.set(
          doc(db, BOUTS_COLLECTION, b.id),
          { eventOrder: updatedMap.get(b.competitionId).eventOrder },
          { merge: true }
        );
      }
    });

    setCompetitions(nextComps);
    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Updated same-day event order for ${target.date || 'TBD'}.`);
    } catch (err) {
      console.error('[mwrest] Reorder same-day event error:', err);
      setCloudStatus('error');
    }
  }

  async function commitBulkScheduleRows(rowsToCommit) {
    if (!rowsToCommit.length) return;
    const seriesMap = new Map(eventSeries.map((s) => [s.id, s]));
    const compMap = new Map(competitions.map((c) => [c.id, c]));
    const dayCounters = new Map();
    const batch = writeBatch(db);

    for (let idx = 0; idx < rowsToCommit.length; idx++) {
      const row = rowsToCommit[idx];
      let targetSeries = null;
      if (row.linkToSeriesId && seriesMap.has(row.linkToSeriesId)) {
        const existingSeries = seriesMap.get(row.linkToSeriesId);
        const existingTitle =
          existingSeries.title ||
          (Array.isArray(existingSeries.aliases) && existingSeries.aliases[0]) ||
          canonicalizeEventTitle(row.name) ||
          row.name;
        targetSeries = {
          ...existingSeries,
          id: existingSeries.id,
          title: existingTitle,
          eventType: existingSeries.eventType || row.eventType,
          aliases: Array.from(
            new Set([
              ...(existingSeries.aliases || []),
              existingTitle,
              canonicalizeEventTitle(row.name),
              row.name
            ].filter(Boolean))
          )
        };
      } else {
        const resolved = resolveCanonicalEventSeries(
          row.name,
          row.eventType,
          Array.from(seriesMap.values())
        );
        if (resolved.series) {
          const resTitle =
            resolved.series.title ||
            (Array.isArray(resolved.series.aliases) && resolved.series.aliases[0]) ||
            resolved.canonicalTitle ||
            row.name;
          targetSeries = {
            ...resolved.series,
            title: resTitle,
            aliases: Array.from(
              new Set([...(resolved.series.aliases || []), resTitle, row.name].filter(Boolean))
            )
          };
        } else {
          const cleanTitle = resolved.canonicalTitle || row.name || `Event ${idx + 1}`;
          const sId =
            slugifyId('series', cleanTitle) !== 'series_'
              ? slugifyId('series', cleanTitle)
              : `series_${Date.now()}_${idx}`;
          targetSeries = {
            id: sId,
            title: cleanTitle,
            eventType: row.eventType,
            aliases: Array.from(new Set([cleanTitle, row.name].filter(Boolean)))
          };
        }
      }
      seriesMap.set(targetSeries.id, targetSeries);
      batch.set(doc(db, EVENTS_COLLECTION, targetSeries.id), targetSeries, { merge: true });

      const rawSlug = slugifyId('comp', `${selectedSeason}_${row.date || 'tbd'}_${row.name}`);
      const compId = rawSlug !== 'comp_' ? rawSlug : `comp_${selectedSeason}_${Date.now()}_${idx}`;
      const prevComp = compMap.get(compId) || {};
      const dateKey = row.date || prevComp.date || 'tbd';
      const nextDayOrder = (dayCounters.get(dateKey) || 0) + 1;
      dayCounters.set(dateKey, nextDayOrder);
      const updatedComp = {
        ...prevComp,
        id: compId,
        seasonId: selectedSeason,
        date: row.date || prevComp.date || '',
        eventOrder: prevComp.eventOrder != null ? prevComp.eventOrder : nextDayOrder,
        name: row.name,
        eventType: row.eventType,
        locationType: row.locationType,
        venue: row.venue || prevComp.venue || '',
        startingWeight: row.eventType === 'dual' ? row.startingWeight || '125' : '',
        isConference: Boolean(row.isConference),
        isPostseason: Boolean(row.isPostseason),
        canonicalEventId: targetSeries.id,
        canonicalEventTitle: targetSeries.title || row.name
      };
      compMap.set(compId, updatedComp);
      batch.set(doc(db, COMP_COLLECTION, compId), updatedComp, { merge: true });
    }

    const nextSeries = Array.from(seriesMap.values()).sort((a, b) =>
      String(a.title || '').localeCompare(String(b.title || ''))
    );
    const nextComps = Array.from(compMap.values()).sort(compareEventsChronological);

    setEventSeries(nextSeries);
    setCompetitions(nextComps);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeries));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Imported ${rowsToCommit.length} schedule events into ${selectedSeason}.`);
    } catch (err) {
      console.error('[mwrest] Bulk schedule write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Schedule imported locally (Firestore sync warning: ${err?.message})`);
    }
  }

  async function mergeCanonicalSeries(primaryId, duplicateId) {
    if (!primaryId || !duplicateId || primaryId === duplicateId) return;
    const primary = eventSeries.find((s) => s.id === primaryId);
    const dup = eventSeries.find((s) => s.id === duplicateId);
    if (!primary || !dup) return;

    const merged = {
      ...primary,
      aliases: Array.from(new Set([...(primary.aliases || []), ...(dup.aliases || []), dup.title]))
    };

    const batch = writeBatch(db);
    batch.set(doc(db, EVENTS_COLLECTION, primaryId), merged, { merge: true });
    batch.delete(doc(db, EVENTS_COLLECTION, duplicateId));

    const updatedComps = competitions.map((c) => {
      if (c.canonicalEventId !== duplicateId) return c;
      const nextComp = {
        ...c,
        canonicalEventId: primary.id,
        canonicalEventTitle: primary.title
      };
      batch.set(doc(db, COMP_COLLECTION, c.id), nextComp, { merge: true });
      return nextComp;
    });

    const nextSeries = [...eventSeries.filter((s) => s.id !== primaryId && s.id !== duplicateId), merged].sort(
      (a, b) => String(a.title || '').localeCompare(String(b.title || ''))
    );

    setEventSeries(nextSeries);
    setCompetitions(updatedComps);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeries));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(updatedComps));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Merged event series "${dup.title}" into "${primary.title}".`);
    } catch (err) {
      console.error('[mwrest] Merge event series error:', err);
    }
  }

  async function deleteCompetitionItem(id) {
    const next = competitions.filter((c) => c.id !== id);
    setCompetitions(next);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(next));
    try {
      await deleteDoc(doc(db, COMP_COLLECTION, id));
    } catch (err) {
      console.error('[mwrest] Delete competition error:', err);
    }
  }

  async function persistSeasonItem(seasonObj) {
    const id = seasonObj.seasonId.trim();
    if (!id) return;
    const payload = {
      seasonId: id,
      label: seasonObj.label?.trim() || id,
      tdPoints: Number(seasonObj.tdPoints) === 2 ? 2 : 3,
      weightClasses: seasonObj.weightClasses || WEIGHT_CLASSES,
      isActive: Boolean(seasonObj.isActive)
    };
    const next = [...seasons.filter((s) => s.seasonId !== id), payload].sort((a, b) =>
      (b.seasonId || '').localeCompare(a.seasonId || '')
    );
    setSeasons(next);
    localStorage.setItem(LS_KEYS.seasons, JSON.stringify(next));
    try {
      await setDoc(doc(db, SEASONS_COLLECTION, id), payload, { merge: true });
      setCloudStatus('synced');
      setStatusBanner(`Saved season ${payload.label}.`);
    } catch (err) {
      console.error('[mwrest] Season write error:', err);
    }
  }

  // --- Phase 2: Save FloWrestling Tournament CSV Bouts ---
  async function saveFloTournamentBouts({
    competition,
    parsedBouts,
    tournamentFinish,
    tournamentTeamPts
  }) {
    const priorForEvent = bouts.filter(
      (b) => b.competitionId === competition.id && b.source === 'flo_csv'
    );
    const batch = writeBatch(db);

    for (const old of priorForEvent) {
      batch.delete(doc(db, BOUTS_COLLECTION, old.id));
    }

    const createdBouts = parsedBouts.map((b, idx) => {
      const boutId = `bout_${competition.id}_${b.weight}_${b.athleteId}_${idx + 1}`;
      const docObj = {
        id: boutId,
        seasonId: competition.seasonId,
        competitionId: competition.id,
        competitionName: competition.name,
        canonicalEventId: competition.canonicalEventId || '',
        canonicalEventTitle: competition.canonicalEventTitle || competition.name,
        date: competition.date || '',
        eventOrder: competition.eventOrder != null ? Number(competition.eventOrder) : 999,
        eventType: 'tournament',
        source: 'flo_csv',
        weight: b.weight,
        isExhibition: false,
        round: b.round,
        roundOrder: b.roundOrder,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        opponentName: b.opponentName,
        opponentSchool: b.opponentSchool,
        result: b.result,
        method: b.method,
        scoreDetail: b.scoreDetail,
        winnerScore: b.winnerScore,
        loserScore: b.loserScore,
        durationSec: b.durationSec,
        td: b.td || 0,
        rv: b.rv || 0,
        esc: b.esc || 0,
        nf: b.nf || 0,
        periodLog: Array.isArray(b.periodLog) ? b.periodLog : []
      };
      batch.set(doc(db, BOUTS_COLLECTION, boutId), docObj, { merge: true });
      return docObj;
    });

    const updatedComp = {
      ...competition,
      tournamentFinish: tournamentFinish || competition.tournamentFinish || '',
      tournamentTeamPts:
        tournamentTeamPts !== '' && tournamentTeamPts != null
          ? Number(tournamentTeamPts)
          : competition.tournamentTeamPts ?? null,
      floCsvImported: true,
      boutCount: createdBouts.length
    };
    batch.set(doc(db, COMP_COLLECTION, competition.id), updatedComp, { merge: true });

    const nextBouts = [
      ...bouts.filter((b) => !(b.competitionId === competition.id && b.source === 'flo_csv')),
      ...createdBouts
    ];
    const nextComps = [...competitions.filter((c) => c.id !== competition.id), updatedComp].sort(
      compareEventsChronological
    );

    setBouts(nextBouts);
    setCompetitions(nextComps);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Saved ${createdBouts.length} FloWrestling bouts for ${competition.name} into ${BOUTS_COLLECTION}.`
      );
    } catch (err) {
      console.error('[mwrest] Flo CSV save error:', err);
      setCloudStatus('error');
      setStatusBanner(`Saved locally (Firestore error: ${err?.message})`);
    }
  }

  // --- Phase 2B: Enrich Saved Tournament Bouts with TrackWrestling Print Score Sheet ---
  async function enrichTournamentBoutsWithTrack({ competition, matchedPairs }) {
    if (!competition || !Array.isArray(matchedPairs)) return;
    const validPairs = matchedPairs.filter((p) => p.matchedBout);
    if (!validPairs.length) return;

    const batch = writeBatch(db);
    const updatedMap = new Map();

    for (const pair of validPairs) {
      const target = pair.matchedBout;
      const updated = {
        ...target,
        td: Number(pair.td || 0),
        rv: Number(pair.rv || 0),
        esc: Number(pair.esc || 0),
        nf: Number(pair.nf || 0)
      };
      updatedMap.set(target.id, updated);
      batch.set(
        doc(db, BOUTS_COLLECTION, target.id),
        { td: updated.td, rv: updated.rv, esc: updated.esc, nf: updated.nf },
        { merge: true }
      );
    }

    const nextBouts = bouts.map((b) => updatedMap.get(b.id) || b);
    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Enriched ${validPairs.length} bout(s) for ${competition.name} with TD/R/E/NF telemetry.`
      );
    } catch (err) {
      console.error('[mwrest] Track enrichment error:', err);
      setCloudStatus('error');
      setStatusBanner(`Enriched locally (Firestore error: ${err?.message})`);
    }
  }

  // --- Phase 2C: Save TrackWrestling Dual Print Score Sheet / Box Score Bouts ---
  async function saveTrackDualBouts({
    competition,
    parsedBouts,
    teamScoreUs,
    teamScoreOpp,
    teamDeductionUs = 0,
    teamDeductionOpp = 0,
    teamDeductionNote = '',
    tiebreakerWinner = '',
    tiebreakerCriterion = ''
  }) {
    const priorForDual = bouts.filter(
      (b) => b.competitionId === competition.id && b.source === 'track_dual'
    );
    const batch = writeBatch(db);

    for (const old of priorForDual) {
      batch.delete(doc(db, BOUTS_COLLECTION, old.id));
    }

    const createdBouts = parsedBouts.map((b, idx) => {
      const boutId = `bout_${competition.id}_${b.weight}_${b.athleteId}_${idx + 1}`;
      const docObj = {
        id: boutId,
        seasonId: competition.seasonId,
        competitionId: competition.id,
        competitionName: competition.name,
        canonicalEventId: competition.canonicalEventId || '',
        canonicalEventTitle: competition.canonicalEventTitle || competition.name,
        date: competition.date || '',
        eventOrder: competition.eventOrder != null ? Number(competition.eventOrder) : 999,
        eventType: 'dual',
        source: 'track_dual',
        boutOrder: b.boutOrder || idx + 1,
        weight: b.weight,
        isExhibition: Boolean(b.isExhibition),
        round: b.round || (b.isExhibition ? 'Extra Match (Exh.)' : 'Dual'),
        roundOrder: b.roundOrder || idx + 1,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        opponentName: b.opponentName,
        opponentSchool: b.opponentSchool,
        result: b.result,
        method: b.method,
        scoreDetail: b.scoreDetail,
        winnerScore: b.winnerScore,
        loserScore: b.loserScore,
        durationSec: b.durationSec,
        teamPtsFor: b.isExhibition ? 0 : Number(b.teamPtsFor || 0),
        teamPtsAgainst: b.isExhibition ? 0 : Number(b.teamPtsAgainst || 0),
        td: b.td || 0,
        rv: b.rv || 0,
        esc: b.esc || 0,
        nf: b.nf || 0,
        periodLog: Array.isArray(b.periodLog) ? b.periodLog : []
      };
      batch.set(doc(db, BOUTS_COLLECTION, boutId), docObj, { merge: true });
      return docObj;
    });

    const updatedComp = {
      ...competition,
      teamScoreUs,
      teamScoreOpp,
      teamDeductionUs,
      teamDeductionOpp,
      teamDeductionNote,
      tiebreakerWinner,
      tiebreakerCriterion,
      dualImported: true,
      boutCount: createdBouts.length
    };
    batch.set(doc(db, COMP_COLLECTION, competition.id), updatedComp, { merge: true });

    const nextBouts = [
      ...bouts.filter((b) => !(b.competitionId === competition.id && b.source === 'track_dual')),
      ...createdBouts
    ];
    const nextComps = [...competitions.filter((c) => c.id !== competition.id), updatedComp].sort(
      compareEventsChronological
    );

    setBouts(nextBouts);
    setCompetitions(nextComps);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Saved ${createdBouts.length} dual bouts (${teamScoreUs}-${teamScoreOpp}) for ${competition.name}.`
      );
    } catch (err) {
      console.error('[mwrest] Track dual save error:', err);
      setCloudStatus('error');
      setStatusBanner(`Saved locally (Firestore error: ${err?.message})`);
    }
  }

  // --- Phase 2D: Commit Bulk Historical Results (Chunked Firestore Batches of 400) ---
  async function commitHistoricalBoutsBulk(parsedData) {
    if (!parsedData || !parsedData.bouts?.length) return;

    const seasonMap = new Map(seasons.map((s) => [s.seasonId, s]));
    const rosterMap = new Map(roster.map((r) => [r.id, r]));
    const seriesMap = new Map(eventSeries.map((s) => [s.id, s]));
    const compMap = new Map(competitions.map((c) => [c.id, c]));

    const ops = [];

    for (const sId of parsedData.seasons) {
      if (!seasonMap.has(sId)) {
        const startYear = Number(String(sId).slice(0, 4)) || 2020;
        const newSeason = {
          seasonId: sId,
          label: sId,
          tdPoints: startYear >= 2023 ? 3 : 2,
          weightClasses: WEIGHT_CLASSES,
          isActive: false
        };
        seasonMap.set(sId, newSeason);
        ops.push({ col: SEASONS_COLLECTION, id: sId, data: newSeason });
      }
    }

    const compKeyToDoc = new Map();
    for (const ev of parsedData.events) {
      const resolvedSeries = resolveCanonicalEventSeries(
        ev.name,
        ev.eventType,
        Array.from(seriesMap.values())
      );
      let targetSeries = resolvedSeries.series;
      if (!targetSeries) {
        const cleanTitle = resolvedSeries.canonicalTitle || ev.name;
        const sId = slugifyId('series', cleanTitle);
        targetSeries = {
          id: sId,
          title: cleanTitle,
          eventType: ev.eventType,
          aliases: Array.from(new Set([cleanTitle, ev.name].filter(Boolean)))
        };
        seriesMap.set(sId, targetSeries);
        ops.push({ col: EVENTS_COLLECTION, id: sId, data: targetSeries });
      }

      const compId = slugifyId('comp', `${ev.seasonId}_${ev.date}_${ev.name}`);
      const prevComp = compMap.get(compId) || {};
      const nextComp = {
        ...prevComp,
        id: compId,
        seasonId: ev.seasonId,
        date: ev.date,
        name: ev.name,
        eventType: ev.eventType,
        locationType: prevComp.locationType || (ev.eventType === 'dual' ? 'home' : 'neutral'),
        venue: prevComp.venue || '',
        isConference: Boolean(ev.isConference || prevComp.isConference),
        isPostseason: Boolean(ev.isPostseason || prevComp.isPostseason),
        canonicalEventId: targetSeries.id,
        canonicalEventTitle: targetSeries.title,
        teamScoreUs: ev.eventType === 'dual' ? ev.teamPtsFor : prevComp.teamScoreUs ?? null,
        teamScoreOpp: ev.eventType === 'dual' ? ev.teamPtsAgainst : prevComp.teamScoreOpp ?? null,
        historicalImported: true,
        boutCount: ev.boutCount
      };
      compMap.set(compId, nextComp);
      compKeyToDoc.set(ev.key, nextComp);
      ops.push({ col: COMP_COLLECTION, id: compId, data: nextComp });
    }

    const newBoutDocs = [];
    parsedData.bouts.forEach((b, idx) => {
      const comp = compKeyToDoc.get(b.compKey);
      if (!comp) return;

      const prevAth = rosterMap.get(b.athleteId) || {};
      const { firstName, lastName } = splitFirstLastName(b.wrestlerName);
      const nextAth = {
        ...prevAth,
        id: b.athleteId,
        name: prevAth.name || b.wrestlerName,
        firstName: prevAth.firstName || firstName,
        lastName: prevAth.lastName || lastName,
        weight: prevAth.weight || b.weight,
        seasons: Array.from(new Set([...(prevAth.seasons || []), b.seasonId])),
        seasonMeta: {
          ...(prevAth.seasonMeta || {}),
          [b.seasonId]: {
            weight: prevAth.seasonMeta?.[b.seasonId]?.weight || b.weight,
            classYear: prevAth.seasonMeta?.[b.seasonId]?.classYear || ''
          }
        },
        aliases: Array.from(new Set([...(prevAth.aliases || []), ...generateAliases(b.wrestlerName)]))
      };
      rosterMap.set(b.athleteId, nextAth);

      const boutId = `bout_hist_${comp.id}_${b.athleteId}_${b.weight}_${idx + 1}`;
      const boutDoc = {
        id: boutId,
        seasonId: b.seasonId,
        competitionId: comp.id,
        competitionName: comp.name,
        canonicalEventId: comp.canonicalEventId || '',
        canonicalEventTitle: comp.canonicalEventTitle || comp.name,
        date: b.date,
        eventOrder: comp.eventOrder != null ? Number(comp.eventOrder) : 999,
        eventType: b.eventType,
        source: 'historical_bulk',
        weight: b.weight,
        isExhibition: false,
        round: b.round,
        roundOrder: b.roundOrder,
        boutOrder: b.boutOrder,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        opponentName: b.opponentName,
        opponentSchool: b.opponentSchool,
        result: b.result,
        method: b.method,
        scoreDetail: b.scoreDetail,
        winnerScore: b.winnerScore,
        loserScore: b.loserScore,
        durationSec: b.durationSec,
        teamPtsFor: b.teamPtsFor,
        teamPtsAgainst: b.teamPtsAgainst,
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0
      };
      newBoutDocs.push(boutDoc);
      ops.push({ col: BOUTS_COLLECTION, id: boutId, data: boutDoc });
    });

    rosterMap.forEach((ath, id) => {
      if (parsedData.bouts.some((b) => b.athleteId === id)) {
        ops.push({ col: ROSTER_COLLECTION, id, data: ath });
      }
    });

    const nextSeasons = Array.from(seasonMap.values()).sort((a, b) =>
      (b.seasonId || '').localeCompare(a.seasonId || '')
    );
    const nextRoster = Array.from(rosterMap.values());
    const nextSeries = Array.from(seriesMap.values()).sort((a, b) =>
      String(a.title || '').localeCompare(String(b.title || ''))
    );
    const nextComps = Array.from(compMap.values()).sort(compareEventsChronological);
    const nextBouts = [...bouts, ...newBoutDocs];

    setSeasons(nextSeasons);
    setRoster(nextRoster);
    setEventSeries(nextSeries);
    setCompetitions(nextComps);
    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.seasons, JSON.stringify(nextSeasons));
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(nextRoster));
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeries));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));

    try {
      const CHUNK = 400;
      for (let i = 0; i < ops.length; i += CHUNK) {
        const batch = writeBatch(db);
        ops.slice(i, i + CHUNK).forEach((op) => {
          batch.set(doc(db, op.col, op.id), op.data, { merge: true });
        });
        await batch.commit();
      }
      setCloudStatus('synced');
      setStatusBanner(
        `Imported ${newBoutDocs.length} historical bouts across ${parsedData.events.length} events and ${parsedData.seasons.length} season(s).`
      );
    } catch (err) {
      console.error('[mwrest] Historical bulk commit error:', err);
      setCloudStatus('error');
      setStatusBanner(`Historical import saved locally (Firestore error: ${err?.message})`);
    }
  }

  // Helper: recalculate and persist a dual's team score after any bout edit/delete
  async function recalculateAndSaveDualScore(comp, remainingBouts, batch) {
    if (!comp || comp.eventType !== 'dual') return comp;
    const varsity = remainingBouts.filter((b) => !b.isExhibition);
    const dedUs = Number(comp.teamDeductionUs || 0);
    const dedOpp = Number(comp.teamDeductionOpp || 0);
    const tbUs = comp.tiebreakerWinner === 'us' ? 1 : 0;
    const tbOpp = comp.tiebreakerWinner === 'opp' ? 1 : 0;

    const rawUs = varsity.reduce((sum, b) => sum + Number(b.teamPtsFor || 0), 0);
    const rawOpp = varsity.reduce((sum, b) => sum + Number(b.teamPtsAgainst || 0), 0);
    const nextUs = Math.max(0, rawUs - dedUs) + tbUs;
    const nextOpp = Math.max(0, rawOpp - dedOpp) + tbOpp;

    const updatedComp = {
      ...comp,
      teamScoreUs: nextUs,
      teamScoreOpp: nextOpp,
      boutCount: remainingBouts.length
    };
    batch.set(doc(db, COMP_COLLECTION, comp.id), updatedComp, { merge: true });
    return updatedComp;
  }

  // Toggle a single bout between Varsity and Exhibition (*)
  async function toggleBoutExhibition(boutId) {
    const target = bouts.find((b) => b.id === boutId);
    if (!target) return;
    const nextExh = !target.isExhibition;
    const pts = nextExh ? 0 : getDualTeamPointsForMethod(target.method);
    const updatedBout = {
      ...target,
      isExhibition: nextExh,
      round: nextExh ? 'Extra Match (Exh.)' : target.eventType === 'dual' ? 'Dual' : target.round,
      teamPtsFor: target.result === 'W' ? pts : 0,
      teamPtsAgainst: target.result === 'L' ? pts : 0
    };

    const nextBouts = bouts.map((b) => (b.id === boutId ? updatedBout : b));
    const batch = writeBatch(db);
    batch.set(doc(db, BOUTS_COLLECTION, boutId), updatedBout, { merge: true });

    const comp = competitions.find((c) => c.id === target.competitionId);
    const compBouts = nextBouts.filter((b) => b.competitionId === target.competitionId);
    const updatedComp = await recalculateAndSaveDualScore(comp, compBouts, batch);

    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    if (updatedComp) {
      const nextComps = [...competitions.filter((c) => c.id !== updatedComp.id), updatedComp].sort(
        compareEventsChronological
      );
      setCompetitions(nextComps);
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    }

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Marked ${target.wrestlerName} (${target.weight}) as ${nextExh ? 'Exhibition (*)' : 'Varsity'}.`
      );
    } catch (err) {
      console.error('[mwrest] Toggle exhibition error:', err);
      setCloudStatus('error');
    }
  }

  // Delete a single bout from an event
  async function deleteSingleBout(boutId) {
    const target = bouts.find((b) => b.id === boutId);
    if (!target) return;
    const nextBouts = bouts.filter((b) => b.id !== boutId);
    const batch = writeBatch(db);
    batch.delete(doc(db, BOUTS_COLLECTION, boutId));

    const comp = competitions.find((c) => c.id === target.competitionId);
    const compBouts = nextBouts.filter((b) => b.competitionId === target.competitionId);
    const updatedComp = await recalculateAndSaveDualScore(comp, compBouts, batch);

    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    if (updatedComp) {
      const nextComps = [...competitions.filter((c) => c.id !== updatedComp.id), updatedComp].sort(
        compareEventsChronological
      );
      setCompetitions(nextComps);
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    }

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Deleted bout: ${target.wrestlerName} (${target.weight}).`);
    } catch (err) {
      console.error('[mwrest] Delete bout error:', err);
      setCloudStatus('error');
    }
  }

// Edit a single saved bout and recalculate dual team score if applicable
  async function updateSingleBout(updatedFields) {
    const target = bouts.find((b) => b.id === updatedFields.id);
    if (!target) return;

    const isDual = target.eventType === 'dual';
    const nextExh = isDual ? Boolean(updatedFields.isExhibition) : Boolean(target.isExhibition);
    const nextResult = updatedFields.result || target.result;
    const prevMethod = String(target.method || 'DEC').toUpperCase();
    const nextMethod = String(updatedFields.method || prevMethod).toUpperCase();
    const pts = isDual && !nextExh && nextResult !== 'BYE' ? getDualTeamPointsForMethod(nextMethod) : 0;

    // Re-resolve athleteId if the wrestler name was edited
    const nextNameRaw = String(updatedFields.wrestlerName ?? target.wrestlerName ?? '').trim();
    let nextWrestlerName = nextNameRaw || target.wrestlerName;
    let nextAthleteId = target.athleteId;
    if (
      nextNameRaw &&
      nextNameRaw.toLowerCase() !== String(target.wrestlerName || '').trim().toLowerCase()
    ) {
      const identity = resolveAthleteIdentity(nextNameRaw, roster);
      nextWrestlerName = identity.athlete?.name || nextNameRaw;
      nextAthleteId = identity.athlete?.id || slugifyId('wrestler', nextWrestlerName);
    }

    // Re-parse scoreDetail & sync winnerScore/loserScore/durationSec both ways so Box Scores & HTML stay accurate
    let nextScoreDetail = String(updatedFields.scoreDetail ?? target.scoreDetail ?? '').trim();
    const prevDurationSec = target.durationSec ?? null;
    let nextDurationSec =
      updatedFields.durationSec !== undefined ? updatedFields.durationSec : prevDurationSec;
    const methodChanged = nextMethod !== prevMethod;
    const durationChanged = (nextDurationSec ?? null) !== prevDurationSec;
    const scoreDetailUnchanged =
      nextScoreDetail === String(target.scoreDetail ?? '').trim();

    // If user typed a time directly into Score Detail without editing Time (m:ss), sync durationSec from Score Detail
    if (!scoreDetailUnchanged && !durationChanged) {
      const sdTimeMatch = nextScoreDetail.match(/(\d{1,2}:\d{2})/);
      if (sdTimeMatch) {
        nextDurationSec = parseTimeToSec(sdTimeMatch[1]);
      }
    }

    const timeStr = formatDuration(nextDurationSec);
    const scoreMatch = nextScoreDetail.match(/(\d+)\s*-\s*(\d+)/);
    const hasNumericScore = Boolean(scoreMatch);
    let nextWinnerScore = hasNumericScore ? Number(scoreMatch[1]) : null;
    let nextLoserScore = hasNumericScore ? Number(scoreMatch[2]) : null;

    if ((methodChanged || durationChanged) && scoreDetailUnchanged) {
      if (nextMethod === 'M-FOR') {
        nextScoreDetail = 'M FOR';
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (nextMethod === 'FOR') {
        nextScoreDetail = 'FOR';
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (nextMethod === 'DQ') {
        nextScoreDetail = 'DQ';
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (nextMethod === 'BYE') {
        nextScoreDetail = 'Bye';
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (nextMethod === 'FALL') {
        nextScoreDetail = timeStr ? `FALL ${timeStr}` : 'FALL';
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (nextMethod === 'DEF' || nextMethod === 'INJ') {
        nextScoreDetail = timeStr ? `${nextMethod} ${timeStr}` : nextMethod;
        nextWinnerScore = null;
        nextLoserScore = null;
      } else if (['DEC', 'MD', 'TF'].includes(nextMethod)) {
        const pair = hasNumericScore ? `${scoreMatch[1]}-${scoreMatch[2]}` : '';
        const tail = nextMethod === 'TF' && timeStr ? ` ${timeStr}` : '';
        nextScoreDetail = pair ? `${nextMethod} ${pair}${tail}` : nextMethod;
      }
    } else if (!hasNumericScore && ['FALL', 'FOR', 'M-FOR', 'DEF', 'INJ', 'DQ', 'BYE'].includes(nextMethod)) {
      nextWinnerScore = null;
      nextLoserScore = null;
    }

    const updatedBoutRaw = {
      ...target,
      ...updatedFields,
      wrestlerName: nextWrestlerName,
      athleteId: nextAthleteId,
      isExhibition: nextExh,
      result: nextResult,
      method: nextMethod,
      scoreDetail: nextScoreDetail,
      durationSec: nextDurationSec,
      winnerScore: nextWinnerScore,
      loserScore: nextLoserScore,
      round: isDual
        ? nextExh
          ? 'Extra Match (Exh.)'
          : updatedFields.round || 'Dual'
        : updatedFields.round || target.round,
      teamPtsFor: isDual && nextResult === 'W' ? pts : 0,
      teamPtsAgainst: isDual && nextResult === 'L' ? pts : 0,
      td: Number(updatedFields.td) || 0,
      rv: Number(updatedFields.rv) || 0,
      esc: Number(updatedFields.esc) || 0,
      nf: Number(updatedFields.nf) || 0
    };

    // Firestore rejects undefined field values
    const updatedBout = Object.fromEntries(
      Object.entries(updatedBoutRaw).filter(([, v]) => v !== undefined)
    );

    const nextBouts = bouts.map((b) => (b.id === updatedBout.id ? updatedBout : b));
    const batch = writeBatch(db);
    batch.set(doc(db, BOUTS_COLLECTION, updatedBout.id), updatedBout, { merge: true });

    const comp = competitions.find((c) => c.id === updatedBout.competitionId);
    const compBouts = nextBouts.filter((b) => b.competitionId === updatedBout.competitionId);
    const updatedComp = await recalculateAndSaveDualScore(comp, compBouts, batch);

    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    if (updatedComp) {
      const nextComps = [...competitions.filter((c) => c.id !== updatedComp.id), updatedComp].sort(
        compareEventsChronological
      );
      setCompetitions(nextComps);
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    }

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Updated bout: ${updatedBout.wrestlerName} (${updatedBout.weight} lbs).`);
    } catch (err) {
      console.error('[mwrest] Update bout error:', err);
      setCloudStatus('error');
      setStatusBanner(`Updated locally (Firestore error: ${err?.message})`);
    }
  }
 
  // Update a wrestler's explicit tournament place finish (1st-8th or cleared) across their bouts in that event
  async function updateAthleteTournamentPlace(competitionId, athleteId, wrestlerName, placeFinish) {
    if (!competitionId) return;
    const normalizedPlace = String(placeFinish || '').trim();
    const targetNameKey = String(wrestlerName || '').trim().toLowerCase();
    const matchingBouts = bouts.filter((b) => {
      if (b.competitionId !== competitionId) return false;
      if (athleteId && b.athleteId) return b.athleteId === athleteId;
      return String(b.wrestlerName || '').trim().toLowerCase() === targetNameKey;
    });
    if (!matchingBouts.length) return;

    const matchingIds = new Set(matchingBouts.map((b) => b.id));
    const nextBouts = bouts.map((b) =>
      matchingIds.has(b.id) ? { ...b, placeFinish: normalizedPlace } : b
    );

    const batch = writeBatch(db);
    matchingBouts.forEach((b) => {
      batch.set(doc(db, BOUTS_COLLECTION, b.id), { placeFinish: normalizedPlace }, { merge: true });
    });

    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        normalizedPlace
          ? `Saved ${normalizedPlace} place finish for ${wrestlerName}.`
          : `Cleared place finish for ${wrestlerName}.`
      );
    } catch (err) {
      console.error('[mwrest] Update tournament place error:', err);
      setCloudStatus('error');
      setStatusBanner(`Updated locally (Firestore error: ${err?.message})`);
    }
  }

  // Remove all exact duplicate bouts for a given competitionId
  async function removeDuplicateBoutsForComp(competitionId) {
    const compBouts = bouts.filter((b) => b.competitionId === competitionId);
    const seen = new Set();
    const dupIds = [];

    for (const b of compBouts) {
      const sig = `${b.weight}__${b.athleteId || b.wrestlerName}__${b.result}__${String(
        b.scoreDetail || ''
      ).toLowerCase()}`;
      if (seen.has(sig)) dupIds.push(b.id);
      else seen.add(sig);
    }

    if (!dupIds.length) {
      setStatusBanner('No duplicate bouts found for this event.');
      return;
    }

    const dupSet = new Set(dupIds);
    const nextBouts = bouts.filter((b) => !dupSet.has(b.id));
    const batch = writeBatch(db);
    dupIds.forEach((id) => batch.delete(doc(db, BOUTS_COLLECTION, id)));

    const comp = competitions.find((c) => c.id === competitionId);
    const remainingForComp = nextBouts.filter((b) => b.competitionId === competitionId);
    const updatedComp = await recalculateAndSaveDualScore(comp, remainingForComp, batch);

    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    if (updatedComp) {
      const nextComps = [...competitions.filter((c) => c.id !== updatedComp.id), updatedComp].sort(
        compareEventsChronological
      );
      setCompetitions(nextComps);
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    }

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(`Removed ${dupIds.length} duplicate bout(s).`);
    } catch (err) {
      console.error('[mwrest] Dedupe error:', err);
      setCloudStatus('error');
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* =================================================================== */}
      {/* TOP GLOBAL HEADER                                                   */}
      {/* =================================================================== */}
      <header className="bg-red-950 text-white border-b border-red-900 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div
            onClick={() => setActivePillar('home')}
            className="flex items-center gap-3 cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-red-600 to-amber-600 flex items-center justify-center shadow-lg shadow-red-950/50">
              {renderLucideIcon(Swords, 'w-5 h-5 text-white')}
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight leading-tight group-hover:text-amber-300 transition">
                Gettysburg Men's Wrestling Command Center
              </h1>
              <p className="text-[11px] text-red-200/80 hidden sm:block">
                Program History and Records
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Global Wrestler Quick Search */}
            <div className="relative hidden md:block w-52">
              <span className="pointer-events-none absolute left-2.5 top-2 text-red-300/70">
                {renderLucideIcon(Search, 'h-3.5 w-3.5')}
              </span>
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search wrestler..."
                className="w-full rounded-lg border border-red-800 bg-red-900/70 py-1.5 pl-8 pr-3 text-xs text-white placeholder-red-300/70 focus:border-amber-400 focus:bg-red-900 focus:outline-none"
              />
              {globalSearchResults.length > 0 && (
                <div className="absolute right-0 z-40 mt-1 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl">
                  {globalSearchResults.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        setRecordBookJumpAthleteId(a.id);
                        setRecordBookJumpTab('history');
                        setActivePillar('records');
                        setGlobalSearch('');
                      }}
                      className="flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-xs last:border-none hover:bg-red-50"
                    >
                      <div>
                        <div className="font-bold text-red-950">{a.name}</div>
                        {a.pronunciation && (
                          <div className="text-[10px] italic text-slate-500">
                            ({a.pronunciation})
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {a.weight ? `${a.weight} lbs` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Cloud Sync Status Button */}
            <button
              type="button"
              onClick={fetchFromFirebase}
              disabled={loading}
              title={cloudSourceDetail}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                cloudStatus === 'synced'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                  : cloudStatus === 'syncing'
                  ? 'bg-red-900 text-red-200 border-red-800'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
              }`}
            >
              {cloudStatus === 'synced' ? (
                <>
                  {renderLucideIcon(Cloud, 'w-3.5 h-3.5 text-emerald-400')}
                  <span>
                    Cloud Synced ({roster.length} / {bouts.length})
                  </span>
                </>
              ) : cloudStatus === 'syncing' ? (
                <>
                  {renderLucideIcon(RefreshCw, 'w-3.5 h-3.5 animate-spin text-amber-400')}
                  <span>Syncing...</span>
                </>
              ) : (
                <>
                  {renderLucideIcon(CloudOff, 'w-3.5 h-3.5 text-rose-400')}
                  <span>Cloud Error</span>
                </>
              )}
            </button>

            {/* Return to Landing Button */}
            {activePillar !== 'home' && (
              <button
                type="button"
                onClick={() => setActivePillar('home')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-red-900 hover:bg-red-800 text-red-100 border border-red-800 transition cursor-pointer"
              >
                {renderLucideIcon(Home, 'w-4 h-4 text-amber-400')}
                <span>Command Hub</span>
              </button>
            )}
          </div>
        </div>

        {/* PILLAR NAVIGATION SUB-BAR */}
        {activePillar !== 'home' && (
          <div className="bg-black/30 border-t border-red-900/80 overflow-x-auto">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 py-1.5 text-xs font-semibold whitespace-nowrap">
              {[
                {
                  id: 'master',
                  label: '1. Master Data',
                  icon: Database,
                  activeClass: 'bg-cyan-600 text-white shadow-sm'
                },
                {
                  id: 'ingest',
                  label: '2. Match Ingestion',
                  icon: Upload,
                  activeClass: 'bg-amber-500 text-slate-950 shadow-sm'
                },
                {
                  id: 'boxscores',
                  label: '3. Event Box Scores',
                  icon: ClipboardList,
                  activeClass: 'bg-indigo-600 text-white shadow-sm'
                },
                {
                  id: 'stats',
                  label: '4. Season & Career',
                  icon: Layers,
                  activeClass: 'bg-emerald-600 text-white shadow-sm'
                },
                {
                  id: 'records',
                  label: '5. Record Book',
                  icon: Trophy,
                  activeClass: 'bg-rose-600 text-white shadow-sm'
                }
              ].map((nav) => {
                const active = activePillar === nav.id;
                return (
                  <button
                    key={nav.id}
                    type="button"
                    onClick={() => setActivePillar(nav.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      active
                        ? nav.activeClass
                        : 'text-red-200/80 hover:text-white hover:bg-red-900/70'
                    }`}
                  >
                    {renderLucideIcon(nav.icon, 'w-3.5 h-3.5')}
                    <span>{nav.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* STATUS BANNER */}
      {statusBanner && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center justify-between text-xs font-medium text-amber-950">
            <span className="inline-flex items-center gap-1.5">
              {renderLucideIcon(CheckCircle2, 'h-4 w-4 text-amber-700')}
              {statusBanner}
            </span>
            <button
              type="button"
              onClick={() => setStatusBanner('')}
              className="text-amber-800 hover:text-amber-950 p-0.5"
            >
              {renderLucideIcon(X, 'h-3.5 w-3.5')}
            </button>
          </div>
        </div>
      )}

      {/* ATHLETE QUICK INSPECT MODAL */}
      {inspectedAthlete && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">{inspectedAthlete.name}</h3>
                <p className="text-xs text-slate-500">
                  {inspectedAthlete.weight ? `${inspectedAthlete.weight} lbs` : 'Unassigned'} &bull;{' '}
                  {inspectedAthlete.classYear || 'Class N/A'}{' '}
                  {inspectedAthlete.height ? `• ${inspectedAthlete.height}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedAthlete(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="text-xs space-y-1.5 text-slate-700">
              <div>
                <strong>Pronunciation:</strong> {inspectedAthlete.pronunciation || '—'}
              </div>
              <div>
                <strong>Hometown:</strong> {inspectedAthlete.hometown || '—'}
              </div>
              <div>
                <strong>High School:</strong> {inspectedAthlete.highSchool || '—'}
              </div>
              <div>
                <strong>Major:</strong> {inspectedAthlete.major || '—'}
              </div>
              <div>
                <strong>Seasons &amp; Weights:</strong>{' '}
                {(inspectedAthlete.seasons || [])
                  .map((s) => {
                    const snap = inspectedAthlete.seasonMeta?.[s];
                    return snap ? `${s} (${snap.weight} / ${snap.classYear || '—'})` : s;
                  })
                  .join(', ') || '—'}
              </div>
              <div>
                <strong>Track/Flo Aliases:</strong>{' '}
                {(inspectedAthlete.aliases || []).join(', ') || '—'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1">
        {activePillar === 'home' ? (
          <FivePillarLandingPage
            seasons={seasons}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            seasonRoster={seasonRoster}
            seasonComps={seasonComps}
            seasonBouts={seasonBouts}
            dualStats={dualStats}
            onOpenPillar={(pillarId, subSection) => {
              if (subSection) setMasterSection(subSection);
              setActivePillar(pillarId);
            }}
          />
        ) : activePillar === 'master' ? (
          <MasterDataSection
            seasons={seasons}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            seasonRoster={seasonRoster}
            allRoster={roster}
            seasonComps={seasonComps}
            allCompetitions={competitions}
            eventSeries={eventSeries}
            masterSection={masterSection}
            setMasterSection={setMasterSection}
            onSaveWrestler={persistRosterItem}
            onCommitBulkRoster={commitParsedRosterRows}
            onCarryOverReturners={carryOverReturningWrestlers}
            onMergeAthletes={mergeDuplicateAthletes}
            onDeleteWrestler={deleteRosterItem}
            onSaveComp={persistCompetitionItem}
            onReorderComp={reorderSameDayCompetition}
            onCommitBulkSchedule={commitBulkScheduleRows}
            onMergeSeries={mergeCanonicalSeries}
            onDeleteComp={deleteCompetitionItem}
            onSaveSeason={persistSeasonItem}
            onNotify={setStatusBanner}
          />
        ) : activePillar === 'ingest' ? (
          <MatchIngestionSection
            seasons={seasons}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            seasonComps={seasonComps}
            allRoster={roster}
            existingBouts={bouts}
            onSaveFloTournament={saveFloTournamentBouts}
            onEnrichTournamentTrack={enrichTournamentBoutsWithTrack}
            onSaveTrackDual={saveTrackDualBouts}
            onCommitHistoricalBulk={commitHistoricalBoutsBulk}
            onToggleBoutExhibition={toggleBoutExhibition}
            onUpdateBout={updateSingleBout}
            onDeleteBout={deleteSingleBout}
            onRemoveDuplicates={removeDuplicateBoutsForComp}
            onSaveComp={persistCompetitionItem}
            onUpdateAthletePlace={updateAthleteTournamentPlace}
            onGoToSchedule={() => {
              setMasterSection('schedule');
              setActivePillar('master');
            }}
          />
        ) : activePillar === 'boxscores' ? (
          <EventBoxScoresSection
            seasons={seasons}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            seasonComps={seasonComps}
            allBouts={bouts}
            onNotify={setStatusBanner}
          />
        ) : activePillar === 'stats' ? (
          <SeasonCareerCompilerSection
            seasons={seasons}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            allRoster={roster}
            allCompetitions={competitions}
            allBouts={bouts}
            onNotify={setStatusBanner}
          />
        ) : (
          <RecordBookSection
            seasons={seasons}
            allRoster={roster}
            allCompetitions={competitions}
            allBouts={bouts}
            onNotify={setStatusBanner}
            initialAthleteId={recordBookJumpAthleteId}
            initialTab={recordBookJumpTab}
            onClearJump={() => {
              setRecordBookJumpAthleteId('');
              setRecordBookJumpTab('');
            }}
          />
        )}
      </main>

      {/* LANDING PAGE FOOTER WITH COMMAND HUBS LINK */}
      {activePillar === 'home' && (
        <footer className="border-t border-slate-200 bg-white mt-auto">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <span>Gettysburg College Wrestling Command Center &bull; mwrest-records</span>
            <a
              href="https://www.bulletscheduling.online"
              className="inline-flex items-center gap-1.5 font-bold text-red-900 hover:text-red-700 transition"
            >
              <span>All Sport Command Hubs (bulletscheduling.online)</span>
              {renderLucideIcon(ExternalLink, 'h-3.5 w-3.5')}
            </a>
          </div>
        </footer>
      )}
    </div>
  );
}

// ============================================================================
// 4. FIVE-PILLAR COMMAND HUB LANDING PAGE
// ============================================================================
function FivePillarLandingPage({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  seasonComps,
  seasonBouts,
  dualStats,
  onOpenPillar
}) {
  const weightsCovered = WEIGHT_CLASSES.filter((w) =>
    seasonRoster.some((r) => String(r.displayWeight) === w)
  ).length;
  const tourneys = seasonComps.filter((c) => c.eventType === 'tournament');

  const pillars = [
    {
      id: 'master',
      step: 'PILLAR 1',
      title: 'Master Data & Schedule',
      subtitle: '8-Field Roster, Cross-Season Matching & Canonical Events',
      description:
        'Manage Name, Class, Weight, Height, Hometown, High School, Major, and Pronunciation, plus tab-separated Sheets imports and event series.',
      icon: Database,
      metric: `${seasonRoster.length} Wrestlers • ${seasonComps.length} Events`,
      actionLabel: 'Open Master Data'
    },
    {
      id: 'ingest',
      step: 'PILLAR 2',
      title: 'Match & Tournament Ingestion',
      subtitle: 'TrackWrestling Dual Print Sheet + FloWrestling CSV Parser',
      description:
        'Paste TrackWrestling Dual Print Score Sheets (including * exhibition matches) or upload FloWrestling tournament CSV exports into master_bouts.',
      icon: Upload,
      metric: `${seasonBouts.length} Bouts Ingested`,
      actionLabel: 'Open Match Ingestion'
    },
    {
      id: 'boxscores',
      step: 'PILLAR 3',
      title: 'Event Box Scores & Recaps',
      subtitle: 'Enhanced Dual & Tournament Sidearm HTML Box Scores',
      description:
        'Generate enhanced dual box scores with expandable Period 1–3 scoring logs and T&F-style tournament summary tables for gettysburgsports.com.',
      icon: ClipboardList,
      metric: `${dualStats.totalDuals} Duals • ${tourneys.length} Tourneys`,
      actionLabel: 'Open Event Box Scores'
    },
    {
      id: 'stats',
      step: 'PILLAR 4',
      title: 'Season & Career Compiler',
      subtitle: 'Team Totals, Individual Splits, Avg Win Time & Fastest Pins',
      description:
        'Compile one-step season and career statistical tables with expandable bout-by-bout logs, bonus-point rates, and fastest pin leaderboards.',
      icon: Layers,
      metric: `${seasonBouts.length} Season Bouts`,
      actionLabel: 'Open Season & Career Stats'
    },
    {
      id: 'records',
      step: 'PILLAR 5',
      title: 'Record Book & Bout History',
      subtitle: 'All-Time Leaderboards & Weight-Class Filterable History',
      description:
        'Explore career and single-season leaderboards filterable by weight class, longest win streaks, fastest pins, and complete athlete bout histories.',
      icon: BookOpen,
      metric: '125–285 • Career & Season',
      actionLabel: 'Open Record Book'
    }
  ];

  return (
    <div className="space-y-6">
      {/* SEASON SNAPSHOT BAR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Active Season View
            </div>
            <select
              aria-label="Select Season"
              value={selectedSeason}
              onChange={(e) => setSelectedSeason(e.target.value)}
              className="mt-1 bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-sm font-extrabold text-red-950 focus:outline-none focus:ring-2 focus:ring-red-800"
            >
              {seasons.map((s) => (
                <option key={s.seasonId} value={s.seasonId}>
                  {s.label} Season
                </option>
              ))}
            </select>
          </div>

          <div className="h-9 w-px bg-slate-200 hidden sm:block" />

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Dual Record
            </div>
            <div className="text-xl font-black text-red-900">
              {dualStats.w}-{dualStats.l}{' '}
              <span className="text-xs font-semibold text-slate-500">
                (CC {dualStats.ccW}-{dualStats.ccL})
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Roster Coverage
            </div>
            <div className="text-xl font-black text-slate-900">
              {seasonRoster.length}{' '}
              <span className="text-xs font-semibold text-slate-500">
                ({weightsCovered}/10 weights)
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Scheduled Events
            </div>
            <div className="text-xl font-black text-slate-900">
              {seasonComps.length}{' '}
              <span className="text-xs font-semibold text-slate-500">
                ({dualStats.totalDuals}D / {tourneys.length}T)
              </span>
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onOpenPillar('master', 'roster')}
            className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3.5 py-2 rounded-md transition cursor-pointer"
          >
            {renderLucideIcon(Users, 'h-3.5 w-3.5')}
            Manage Roster
          </button>
          <button
            type="button"
            onClick={() => onOpenPillar('ingest')}
            className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3.5 py-2 rounded-md transition cursor-pointer"
          >
            {renderLucideIcon(Upload, 'h-3.5 w-3.5')}
            Ingest Matches
          </button>
        </div>
      </div>

      {/* 5-PILLAR CARD GRID */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {pillars.map((p) => (
          <div
            key={p.id}
            onClick={() => onOpenPillar(p.id)}
            className="bg-white rounded-xl border border-slate-200 hover:border-red-800 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col justify-between overflow-hidden group"
          >
            <div>
              <div className="bg-red-950 text-white px-5 py-3.5 border-b-2 border-amber-500 flex items-center justify-between">
                <span className="text-[11px] font-extrabold tracking-wider text-amber-300">
                  {p.step}
                </span>
              </div>

              <div className="p-5 space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-lg bg-red-50 border border-red-200 text-red-900 flex items-center justify-center shrink-0">
                    {renderLucideIcon(p.icon, 'h-5 w-5')}
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 group-hover:text-red-900 transition">
                      {p.title}
                    </h2>
                    <p className="text-xs font-semibold text-slate-500">{p.subtitle}</p>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed pt-1">{p.description}</p>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600">{p.metric}</span>
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-red-900 group-hover:translate-x-0.5 transition">
                {p.actionLabel}
                {renderLucideIcon(ArrowRight, 'h-3.5 w-3.5')}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 7. PILLAR 3: ENHANCED EVENT BOX SCORES & SIDEARM HTML GENERATOR
// ============================================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getInlinePlaceBadgeHtml(placeStr) {
  if (!placeStr) return '';
  const p = String(placeStr).toLowerCase();
  let bg = '#e0f2fe';
  let fg = '#0c4a6e';
  let border = '#7dd3fc';
  if (p.startsWith('1st')) {
    bg = '#fbbf24';
    fg = '#451a03';
    border = '#d97706';
  } else if (p.startsWith('2nd')) {
    bg = '#e2e8f0';
    fg = '#0f172a';
    border = '#94a3b8';
  } else if (p.startsWith('3rd')) {
    bg = '#fed7aa';
    fg = '#431407';
    border = '#fb923c';
  }
  return `<span style="display:inline-block;background:${bg};color:${fg};border:1px solid ${border};border-radius:4px;padding:1px 7px;font-size:11px;font-weight:800;margin-left:8px;">${escapeHtml(
    placeStr
  )} Place</span>`;
}

function buildEnhancedTournamentSidearmHtml(comp, eventBouts) {
  const weightGroups = new Map();
  for (const b of eventBouts) {
    const wt = String(b.weight || '');
    if (!weightGroups.has(wt)) weightGroups.set(wt, []);
    weightGroups.get(wt).push(b);
  }

  const sortedWeights = Array.from(weightGroups.keys()).sort((a, b) => Number(a) - Number(b));
  const tablesHtml = sortedWeights
    .map((wt) => {
      const wtBouts = weightGroups.get(wt);
      const byAthlete = new Map();
      for (const b of wtBouts) {
        const key = b.athleteId || b.wrestlerName;
        if (!byAthlete.has(key)) {
          byAthlete.set(key, {
            wrestlerName: b.wrestlerName,
            bouts: [],
            wins: 0,
            losses: 0,
            placeFinish: ''
          });
        }
        const entry = byAthlete.get(key);
        entry.bouts.push(b);
        if (b.result === 'W') entry.wins++;
        if (isCountedLoss(b)) entry.losses++;
        const pl = b.placeFinish || inferPlacementFromRound(b.round, b.result);
        if (pl) entry.placeFinish = pl;
      }

      const athletes = Array.from(byAthlete.values()).sort((a, b) =>
        a.wrestlerName.localeCompare(b.wrestlerName)
      );

      const bodyRows = athletes
        .map((ath) => {
          ath.bouts.sort((a, b) => (a.roundOrder || 0) - (b.roundOrder || 0));
          const subHeader = `<tr style="background:#e2e8f0;border-top:2px solid #94a3b8;border-bottom:1px solid #cbd5e1;">
      <td colspan="4" style="padding:7px 10px;font-weight:800;color:#0f172a;font-size:13px;">
        ${escapeHtml(ath.wrestlerName)} <span style="font-weight:700;color:#334155;">(${ath.wins}-${
            ath.losses
          })</span>${getInlinePlaceBadgeHtml(ath.placeFinish)}
      </td>
    </tr>`;

          const boutRows = ath.bouts
            .map((b, idx) => {
              const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
              const resColor =
                b.result === 'W' ? '#047857' : b.result === 'L' ? '#be123c' : '#475569';
              const oppLabel = b.opponentSchool
                ? `<strong>${escapeHtml(b.opponentName)}</strong> <span style="color:#64748b;">(${escapeHtml(
                    b.opponentSchool
                  )})</span>`
                : `<strong>${escapeHtml(b.opponentName)}</strong>`;
              return `<tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">
      <td style="padding:6px 10px;color:#334155;white-space:nowrap;">${escapeHtml(
        b.round || '—'
      )}</td>
      <td style="padding:6px 10px;color:#0f172a;">${oppLabel}</td>
      <td style="padding:6px 10px;text-align:center;font-weight:800;color:${resColor};">${escapeHtml(
                b.result
              )}</td>
      <td style="padding:6px 10px;font-family:monospace;font-weight:700;color:#002F6C;white-space:nowrap;">${escapeHtml(
        b.scoreDetail
      )}</td>
    </tr>`;
            })
            .join('\n');

          return `${subHeader}\n${boutRows}`;
        })
        .join('\n');

      return `<table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-family:Arial,sans-serif;font-size:13px;border:1px solid #cbd5e1;">
  <thead>
    <tr style="background:#002F6C;color:#ffffff;">
      <th colspan="4" style="padding:9px 12px;text-align:left;font-size:14px;font-weight:800;letter-spacing:0.02em;">${escapeHtml(
        wt
      )} lbs</th>
    </tr>
    <tr style="background:#1e293b;color:#f8fafc;font-size:11px;text-transform:uppercase;">
      <th style="padding:6px 10px;text-align:left;width:150px;">Round</th>
      <th style="padding:6px 10px;text-align:left;">Opponent</th>
      <th style="padding:6px 10px;text-align:center;width:54px;">W/L</th>
      <th style="padding:6px 10px;text-align:left;width:140px;">Result</th>
    </tr>
  </thead>
  <tbody>
${bodyRows}
  </tbody>
</table>`;
    })
    .join('\n');

  const metaLine = [
    comp.date,
    comp.venue,
    comp.tournamentFinish ? `Team Finish: ${comp.tournamentFinish}` : '',
    comp.tournamentTeamPts != null ? `Team Points: ${comp.tournamentTeamPts}` : ''
  ]
    .filter(Boolean)
    .join(' • ');

  return `<div style="font-family:Arial,sans-serif;max-width:860px;">
  <div style="margin-bottom:10px;font-size:13px;color:#334155;font-weight:700;">${escapeHtml(
    metaLine
  )}</div>
${tablesHtml}
</div>`;
}

function buildEnhancedDualSidearmHtml(comp, eventBouts, brandCfg) {
  const ordered = eventBouts
    .slice()
    .sort((a, b) => (a.boutOrder || 0) - (b.boutOrder || 0));
  const varsity = ordered.filter((b) => !b.isExhibition);
  const exhibition = ordered.filter((b) => b.isExhibition);

  const oppName = comp.name.replace(/^(vs\.?|at|@)\s+/i, '').trim() || 'Opponent';
  const oppCode = (brandCfg.oppCode || 'OPP').trim().toUpperCase() || 'OPP';
  const dedUs = Number(comp.teamDeductionUs || 0);
  const dedOpp = Number(comp.teamDeductionOpp || 0);
  const rawBoutUs = varsity.reduce((acc, b) => acc + (b.teamPtsFor || 0), 0);
  const rawBoutOpp = varsity.reduce((acc, b) => acc + (b.teamPtsAgainst || 0), 0);
  const tbWinner = comp.tiebreakerWinner || '';
  const usScore =
    comp.teamScoreUs ?? Math.max(0, rawBoutUs - dedUs) + (tbWinner === 'us' ? 1 : 0);
  const oppScore =
    comp.teamScoreOpp ?? Math.max(0, rawBoutOpp - dedOpp) + (tbWinner === 'opp' ? 1 : 0);

  // Away team on left, Home team on right (home/neutral puts Gettysburg on right)
  const gettIsHome = comp.locationType !== 'away';

  let runUs = 0;
  let runOpp = 0;

  const normalizePeriodTokens = (tokens) =>
    (tokens || []).map((t) => t.replace(/^Td(\d+)$/i, 'TD$1'));

  const getStoppageInfo = (b, periods) => {
    const method = String(b.method || '').toUpperCase();
    const timeStr = formatDuration(b.durationSec);
    if (!['FALL', 'TF', 'INJ', 'DEF'].includes(method) && !timeStr) return null;
    const label =
      method === 'FALL'
        ? timeStr
          ? `FALL ${timeStr}`
          : 'FALL'
        : timeStr || method;
    let endPeriod = 3;
    if (periods[2].us.length === 0 && periods[2].opp.length === 0) {
      endPeriod = periods[1].us.length === 0 && periods[1].opp.length === 0 ? 1 : 2;
    }
    return { label, endPeriod };
  };

  const getBoutFinalScores = (b) => {
    if (b.winnerScore != null && b.loserScore != null) {
      return b.result === 'W'
        ? { usFinal: b.winnerScore, oppFinal: b.loserScore }
        : { usFinal: b.loserScore, oppFinal: b.winnerScore };
    }
    return { usFinal: '—', oppFinal: '—' };
  };

  const renderPeriodSubtable = (b) => {
    const periods =
      Array.isArray(b.periodLog) && b.periodLog.length === 3
        ? b.periodLog
        : [
            { period: 1, us: [], opp: [] },
            { period: 2, us: [], opp: [] },
            { period: 3, us: [], opp: [] }
          ];
    const stoppage = getStoppageInfo(b, periods);
    const { usFinal, oppFinal } = getBoutFinalScores(b);

    const renderCell = (tokens, pNum, isWinnerSide) => {
      const norm = normalizePeriodTokens(tokens);
      const badgeHtml =
        stoppage && stoppage.endPeriod === pNum && isWinnerSide
          ? ` <span style="display:inline-block;background:#e2e8f0;color:#1e293b;border:1px solid #94a3b8;border-radius:4px;padding:0 5px;font-size:10px;font-weight:800;margin-left:4px;">${escapeHtml(
              stoppage.label
            )}</span>`
          : '';
      const text = norm.length ? escapeHtml(norm.join(' ')) : badgeHtml ? '' : '—';
      return `${text}${badgeHtml}`;
    };

    return `<table style="width:100%;border-collapse:collapse;font-size:12px;background:#f8fafc;border:1px solid #cbd5e1;">
      <thead>
        <tr style="background:#334155;color:#ffffff;font-size:10px;text-transform:uppercase;">
          <th style="padding:4px 8px;text-align:left;">Wrestler</th>
          <th style="padding:4px 8px;text-align:left;">Period 1</th>
          <th style="padding:4px 8px;text-align:left;">Period 2</th>
          <th style="padding:4px 8px;text-align:left;">Period 3</th>
          <th style="padding:4px 8px;text-align:center;width:58px;">Final</th>
        </tr>
      </thead>
      <tbody>
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:5px 8px;font-weight:700;color:#0f172a;white-space:nowrap;">
            <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${escapeHtml(
              brandCfg.gettHex
            )};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(b.wrestlerName)}
          </td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[0].us,
            1,
            b.result === 'W'
          )}</td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[1].us,
            2,
            b.result === 'W'
          )}</td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[2].us,
            3,
            b.result === 'W'
          )}</td>
          <td style="padding:5px 8px;text-align:center;font-family:monospace;font-weight:800;color:#002F6C;">${usFinal}</td>
        </tr>
        <tr>
          <td style="padding:5px 8px;font-weight:700;color:#0f172a;white-space:nowrap;">
            <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${escapeHtml(
              brandCfg.oppHex
            )};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(b.opponentName)}
          </td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[0].opp,
            1,
            b.result === 'L'
          )}</td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[1].opp,
            2,
            b.result === 'L'
          )}</td>
          <td style="padding:5px 8px;font-family:monospace;color:#1e293b;">${renderCell(
            periods[2].opp,
            3,
            b.result === 'L'
          )}</td>
          <td style="padding:5px 8px;text-align:center;font-family:monospace;font-weight:800;color:#334155;">${oppFinal}</td>
        </tr>
      </tbody>
    </table>`;
  };

  const varsityRowsHtml = varsity
    .map((b, idx) => {
      runUs += Number(b.teamPtsFor || 0);
      runOpp += Number(b.teamPtsAgainst || 0);
      const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      const isForfeit = String(b.method || '').toUpperCase() === 'FOR';
      const summaryLine =
        b.result === 'W'
          ? `<strong>${escapeHtml(b.wrestlerName)}</strong> (GC) over ${escapeHtml(
              b.opponentName
            )} (${escapeHtml(oppCode)})`
          : `<strong>${escapeHtml(b.opponentName)}</strong> (${escapeHtml(
              oppCode
            )}) over ${escapeHtml(b.wrestlerName)} (GC)`;

      const leftRun = gettIsHome ? runOpp : runUs;
      const rightRun = gettIsHome ? runUs : runOpp;

      return `<tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">
      <td style="padding:7px 6px 7px 10px;width:24px;text-align:center;color:#002F6C;font-size:11px;">${
        isForfeit ? '' : '&#9662;'
      }</td>
      <td style="padding:7px 10px;font-weight:800;color:#002F6C;white-space:nowrap;">${escapeHtml(
        b.weight
      )}</td>
      <td style="padding:7px 10px;color:#0f172a;">
        ${
          isForfeit
            ? `<div>${summaryLine}</div>`
            : `<details>
          <summary style="cursor:pointer;list-style:none;">${summaryLine}</summary>
          <div style="margin-top:6px;">${renderPeriodSubtable(b)}</div>
        </details>`
        }
      </td>
      <td style="padding:7px 10px;font-family:monospace;font-weight:700;color:#002F6C;white-space:nowrap;">${escapeHtml(
        b.scoreDetail
      )}</td>
      <td style="padding:7px 10px;text-align:center;font-weight:800;color:#0f172a;">${leftRun}</td>
      <td style="padding:7px 10px;text-align:center;font-weight:800;color:#0f172a;">${rightRun}</td>
    </tr>`;
    })
    .join('\n');

  const exhSectionHtml =
    exhibition.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin-top:14px;font-family:Arial,sans-serif;font-size:13px;border:1px solid #cbd5e1;">
  <thead>
    <tr style="background:#1e293b;color:#ffffff;">
      <th colspan="4" style="padding:8px 12px;text-align:left;font-size:13px;font-weight:800;">Extra / Exhibition Matches</th>
    </tr>
  </thead>
  <tbody>
${exhibition
  .map((b, idx) => {
    const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
    const isForfeit = String(b.method || '').toUpperCase() === 'FOR';
    const summaryLine =
      b.result === 'W'
        ? `<strong>${escapeHtml(b.wrestlerName)}</strong> (GC) over ${escapeHtml(
            b.opponentName
          )} (${escapeHtml(oppCode)})`
        : `<strong>${escapeHtml(b.opponentName)}</strong> (${escapeHtml(
            oppCode
          )}) over ${escapeHtml(b.wrestlerName)} (GC)`;
    return `<tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">
      <td style="padding:7px 6px 7px 10px;width:24px;text-align:center;color:#92400e;font-size:11px;">${
        isForfeit ? '' : '&#9662;'
      }</td>
      <td style="padding:7px 10px;font-weight:800;color:#92400e;width:64px;">*${escapeHtml(
        b.weight
      )}</td>
      <td style="padding:7px 10px;color:#0f172a;">
        ${
          isForfeit
            ? `<div>${summaryLine}</div>`
            : `<details>
          <summary style="cursor:pointer;list-style:none;">${summaryLine}</summary>
          <div style="margin-top:6px;">${renderPeriodSubtable(b)}</div>
        </details>`
        }
      </td>
      <td style="padding:7px 10px;font-family:monospace;font-weight:700;color:#002F6C;width:130px;">${escapeHtml(
        b.scoreDetail
      )}</td>
    </tr>`;
  })
  .join('\n')}
  </tbody>
</table>`
      : '';

  const gettLogoHtml = brandCfg.gettLogo
    ? `<img src="${escapeHtml(
        brandCfg.gettLogo
      )}" alt="Gettysburg" style="height:46px;width:46px;object-fit:contain;display:block;margin:0 auto 6px auto;" />`
    : '';
  const oppLogoHtml = brandCfg.oppLogo
    ? `<img src="${escapeHtml(
        brandCfg.oppLogo
      )}" alt="${escapeHtml(
        oppName
      )}" style="height:46px;width:46px;object-fit:contain;display:block;margin:0 auto 6px auto;" />`
    : '';

  const leftTeam = gettIsHome
    ? { name: oppName, code: oppCode, score: oppScore, logoHtml: oppLogoHtml, color: '#334155' }
    : { name: 'Gettysburg', code: 'GC', score: usScore, logoHtml: gettLogoHtml, color: '#002F6C' };
  const rightTeam = gettIsHome
    ? { name: 'Gettysburg', code: 'GC', score: usScore, logoHtml: gettLogoHtml, color: '#002F6C' }
    : { name: oppName, code: oppCode, score: oppScore, logoHtml: oppLogoHtml, color: '#334155' };

  const gcVarsityWins = varsity.filter((b) => b.result === 'W').length;
  const gcVarsityLosses = varsity.filter((b) => b.result === 'L').length;
  const gcBonusWins = varsity.filter(
    (b) => b.result === 'W' && ['FALL', 'TF', 'MD'].includes(String(b.method || '').toUpperCase())
  ).length;
  const gcTdTotal = varsity.reduce((acc, b) => acc + Number(b.td || 0), 0);
  const gcRevTotal = varsity.reduce((acc, b) => acc + Number(b.rv || 0), 0);
  const gcEscTotal = varsity.reduce((acc, b) => acc + Number(b.esc || 0), 0);
  const gcNfTotal = varsity.reduce((acc, b) => acc + Number(b.nf || 0), 0);

  const formattedDate = formatDisplayDateMDY(comp.date);
  const metaLine = [formattedDate, comp.venue].filter(Boolean).join(' • ');

  const deductionNoteHtml =
    dedUs > 0 || dedOpp > 0
      ? `<div style="margin-top:8px;padding:7px 12px;background:#fffbeb;border:1px solid #fcd34d;border-radius:4px;font-size:12px;font-weight:700;color:#92400e;">Team Point Deduction: ${[
          dedUs > 0 ? `Gettysburg -${dedUs}` : '',
          dedOpp > 0 ? `${oppName} -${dedOpp}` : ''
        ]
          .filter(Boolean)
          .join(', ')}${
          comp.teamDeductionNote ? ` (${escapeHtml(comp.teamDeductionNote)})` : ''
        }</div>`
      : '';

  const scoreboardHtml = `<table style="width:100%;border-collapse:collapse;margin-bottom:10px;border:1px solid #cbd5e1;background:#ffffff;">
    <tbody>
      <tr>
        <td style="width:42%;padding:14px 12px;text-align:center;vertical-align:middle;background:#f8fafc;">
          ${leftTeam.logoHtml}
          <div style="font-size:14px;font-weight:800;color:${leftTeam.color};">${escapeHtml(
            leftTeam.name
          )}</div>
          <div style="font-size:28px;font-weight:900;color:${leftTeam.color};line-height:1.1;margin-top:2px;">${
            leftTeam.score
          }</div>
        </td>
        <td style="width:16%;padding:8px;text-align:center;vertical-align:middle;font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
          Final
        </td>
        <td style="width:42%;padding:14px 12px;text-align:center;vertical-align:middle;background:#f8fafc;">
          ${rightTeam.logoHtml}
          <div style="font-size:14px;font-weight:800;color:${rightTeam.color};">${escapeHtml(
            rightTeam.name
          )}</div>
          <div style="font-size:28px;font-weight:900;color:${rightTeam.color};line-height:1.1;margin-top:2px;">${
            rightTeam.score
          }</div>
        </td>
      </tr>
    </tbody>
  </table>
  <div style="margin-bottom:10px;padding:7px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;font-size:12px;color:#334155;">
    <strong style="color:#0f172a;">Varsity Bouts:</strong> GC ${gcVarsityWins}-${gcVarsityLosses} &nbsp;&bull;&nbsp;
    <strong style="color:#0f172a;">GC Bonus Wins:</strong> ${gcBonusWins} &nbsp;&bull;&nbsp;
    <strong style="color:#0f172a;">GC Team Stats:</strong> ${gcTdTotal} TD &bull; ${gcRevTotal} Rev &bull; ${gcEscTotal} Esc &bull; ${gcNfTotal} NF
  </div>`;

  const varsityTableHtml =
    varsity.length > 0
      ? `<table style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px;border:1px solid #cbd5e1;">
    <thead>
      <tr style="background:#1e293b;color:#ffffff;font-size:11px;text-transform:uppercase;">
        <th style="padding:8px 6px;width:24px;"></th>
        <th style="padding:8px 10px;text-align:left;width:54px;">Wt.</th>
        <th style="padding:8px 10px;text-align:left;">Result</th>
        <th style="padding:8px 10px;text-align:left;width:130px;">Decision</th>
        <th style="padding:8px 10px;text-align:center;width:54px;">${escapeHtml(
          leftTeam.code
        )}</th>
        <th style="padding:8px 10px;text-align:center;width:54px;">${escapeHtml(
          rightTeam.code
        )}</th>
      </tr>
    </thead>
    <tbody>
${varsityRowsHtml}
    </tbody>
  </table>`
      : '';

  return `<div style="font-family:Arial,sans-serif;max-width:860px;">
  ${
    metaLine
      ? `<div style="margin-bottom:10px;padding:9px 14px;background:#f1f5f9;border:1px solid #cbd5e1;border-left:4px solid #002F6C;border-radius:6px;font-size:15px;font-weight:800;color:#0f172a;">${escapeHtml(
          metaLine
        )}</div>`
      : ''
  }
${scoreboardHtml}
${varsityTableHtml}
${deductionNoteHtml}
  ${
    tbWinner
      ? `<div style="margin-top:6px;padding:6px 10px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:4px;font-size:12px;font-weight:700;color:#1e3a8a;">* ${escapeHtml(
          tbWinner === 'us'
            ? `Gettysburg ${usScore}, ${oppName} ${oppScore}`
            : `${oppName} ${oppScore}, Gettysburg ${usScore}`
        )}, ${escapeHtml(comp.tiebreakerCriterion || 'criterion 3.21')} (+1 team point awarded)</div>`
      : ''
  }
${exhSectionHtml}
</div>`;
}

function EventBoxScoresSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonComps,
  allBouts,
  onNotify
}) {
  const [selectedCompId, setSelectedCompId] = useState('');
  const [expandedBoutIds, setExpandedBoutIds] = useState({});
  const [showBrandConfig, setShowBrandConfig] = useState(false);
  const [gettHex, setGettHex] = useState('#002F6C');
  const [oppHex, setOppHex] = useState('#64748b');
  const [oppCode, setOppCode] = useState('OPP');
  const [gettLogo, setGettLogo] = useState('');
  const [oppLogo, setOppLogo] = useState('');
  const [showHtmlModal, setShowHtmlModal] = useState(false);
  const [htmlTab, setHtmlTab] = useState('preview');

  const activeComp = useMemo(
    () => seasonComps.find((c) => c.id === selectedCompId) || seasonComps[0] || null,
    [seasonComps, selectedCompId]
  );

  const eventBouts = useMemo(() => {
    if (!activeComp) return [];
    return allBouts.filter((b) => b.competitionId === activeComp.id);
  }, [allBouts, activeComp]);

  useEffect(() => {
    setExpandedBoutIds({});
    const detectedCode = eventBouts.find((b) => b.opponentSchool)?.opponentSchool;
    setOppCode(detectedCode ? String(detectedCode).toUpperCase() : 'OPP');
  }, [activeComp?.id]);

  function handleLogoPngUpload(e, setter) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setter(String(ev.target?.result || ''));
    };
    reader.readAsDataURL(file);
  }

  const sidearmHtml = useMemo(() => {
    if (!activeComp || !eventBouts.length) return '';
    if (activeComp.eventType === 'dual') {
      return buildEnhancedDualSidearmHtml(activeComp, eventBouts, {
        gettHex,
        oppHex,
        oppCode,
        gettLogo,
        oppLogo
      });
    }
    return buildEnhancedTournamentSidearmHtml(activeComp, eventBouts);
  }, [activeComp, eventBouts, gettHex, oppHex, oppCode, gettLogo, oppLogo]);

  const dualData = useMemo(() => {
    if (!activeComp || activeComp.eventType !== 'dual') return null;
    const ordered = eventBouts
      .slice()
      .sort((a, b) => (a.boutOrder || 0) - (b.boutOrder || 0));
    let runUs = 0;
    let runOpp = 0;
    const varsity = ordered
      .filter((b) => !b.isExhibition)
      .map((b) => {
        runUs += Number(b.teamPtsFor || 0);
        runOpp += Number(b.teamPtsAgainst || 0);
        return { ...b, runUs, runOpp };
      });
    const exhibition = ordered.filter((b) => b.isExhibition);
    const dedUs = Number(activeComp.teamDeductionUs || 0);
    const dedOpp = Number(activeComp.teamDeductionOpp || 0);
    const tbWinner = activeComp.tiebreakerWinner || '';
    const usTotal =
      activeComp.teamScoreUs ?? Math.max(0, runUs - dedUs) + (tbWinner === 'us' ? 1 : 0);
    const oppTotal =
      activeComp.teamScoreOpp ?? Math.max(0, runOpp - dedOpp) + (tbWinner === 'opp' ? 1 : 0);
    return { varsity, exhibition, usTotal, oppTotal, dedUs, dedOpp, tbWinner };
  }, [activeComp, eventBouts]);

  const tournamentGrouped = useMemo(() => {
    if (!activeComp || activeComp.eventType === 'dual') return [];
    const weightMap = new Map();
    for (const b of eventBouts) {
      const wt = String(b.weight || '');
      if (!weightMap.has(wt)) weightMap.set(wt, []);
      weightMap.get(wt).push(b);
    }
    return Array.from(weightMap.keys())
      .sort((a, b) => Number(a) - Number(b))
      .map((wt) => {
        const wtBouts = weightMap.get(wt);
        const athMap = new Map();
        for (const b of wtBouts) {
          const key = b.athleteId || b.wrestlerName;
          if (!athMap.has(key)) {
            athMap.set(key, {
              athleteId: key,
              wrestlerName: b.wrestlerName,
              bouts: [],
              wins: 0,
              losses: 0,
              placeFinish: ''
            });
          }
          const entry = athMap.get(key);
          entry.bouts.push(b);
          if (b.result === 'W') entry.wins++;
          if (isCountedLoss(b)) entry.losses++;
          const pl = b.placeFinish || inferPlacementFromRound(b.round, b.result);
          if (pl) entry.placeFinish = pl;
        }
        const athletes = Array.from(athMap.values())
          .map((ath) => {
            ath.bouts.sort((a, b) => (a.roundOrder || 0) - (b.roundOrder || 0));
            return ath;
          })
          .sort((a, b) => a.wrestlerName.localeCompare(b.wrestlerName));
        return { weight: wt, athletes };
      });
  }, [activeComp, eventBouts]);

  async function handleCopyHtml() {
    if (!sidearmHtml) return;
    try {
      await navigator.clipboard.writeText(sidearmHtml);
      onNotify?.('Copied Sidearm Sports HTML box score to clipboard.');
    } catch {
      setShowHtmlModal(true);
    }
  }

  return (
    <div className="space-y-5">
      {/* TOP BAR: SEASON + EVENT SELECTOR + EXPORT ACTIONS */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
              Season
            </label>
            <select
              value={selectedSeason}
              onChange={(e) => {
                setSelectedSeason(e.target.value);
                setSelectedCompId('');
              }}
              className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs sm:text-sm font-bold text-red-950"
            >
              {seasons.map((s) => (
                <option key={s.seasonId} value={s.seasonId}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
              Event ({seasonComps.length})
            </label>
            <select
              value={activeComp?.id || ''}
              onChange={(e) => setSelectedCompId(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs sm:text-sm font-bold text-slate-900 min-w-[230px]"
            >
              {seasonComps.length === 0 ? (
                <option value="">No events on {selectedSeason} schedule</option>
              ) : (
                seasonComps.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.date ? `${c.date} — ` : ''}
                    {c.name} ({c.eventType === 'dual' ? 'Dual' : 'Tournament'})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {activeComp && eventBouts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {activeComp.eventType === 'dual' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const anyOpen = Object.values(expandedBoutIds).some(Boolean);
                    if (anyOpen) {
                      setExpandedBoutIds({});
                    } else {
                      const next = {};
                      eventBouts.forEach((b) => {
                        next[b.id] = true;
                      });
                      setExpandedBoutIds(next);
                    }
                  }}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-2 rounded-md cursor-pointer"
                >
                  {Object.values(expandedBoutIds).some(Boolean)
                    ? 'Collapse All Scoresheets'
                    : 'Expand All Scoresheets'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowBrandConfig((v) => !v)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-2 rounded-md cursor-pointer"
                >
                  Team Colors &amp; Logos
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleCopyHtml}
              className="bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
            >
              Copy Sidearm HTML
            </button>
            <button
              type="button"
              onClick={() => setShowHtmlModal(true)}
              className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
            >
              View / Download HTML
            </button>
          </div>
        )}
      </div>

      {/* OPTIONAL DUAL TEAM HEX & LOGO PANEL */}
      {activeComp?.eventType === 'dual' && showBrandConfig && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Opponent Short Code</label>
            <input
              type="text"
              maxLength={6}
              value={oppCode}
              onChange={(e) => setOppCode(e.target.value.toUpperCase())}
              placeholder="e.g., SHIP"
              className="w-full rounded border border-slate-300 px-2.5 py-1 font-mono font-bold uppercase"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Gettysburg Badge Hex</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={gettHex}
                onChange={(e) => setGettHex(e.target.value)}
                className="h-7 w-10 border border-slate-300 rounded cursor-pointer"
              />
              <input
                type="text"
                value={gettHex}
                onChange={(e) => setGettHex(e.target.value)}
                className="w-full rounded border border-slate-300 px-2 py-1 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Opponent Badge Hex</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={oppHex}
                onChange={(e) => setOppHex(e.target.value)}
                className="h-7 w-10 border border-slate-300 rounded cursor-pointer"
              />
              <input
                type="text"
                value={oppHex}
                onChange={(e) => setOppHex(e.target.value)}
                className="w-full rounded border border-slate-300 px-2 py-1 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Gettysburg Logo (.PNG)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="file"
                accept="image/png"
                onChange={(e) => handleLogoPngUpload(e, setGettLogo)}
                className="w-full text-[11px] text-slate-600 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-bold file:bg-slate-800 file:text-white cursor-pointer"
              />
              {gettLogo && (
                <button
                  type="button"
                  onClick={() => setGettLogo('')}
                  className="text-rose-700 font-bold text-[11px] px-1"
                  title="Remove logo"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Opponent Logo (.PNG)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="file"
                accept="image/png"
                onChange={(e) => handleLogoPngUpload(e, setOppLogo)}
                className="w-full text-[11px] text-slate-600 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-bold file:bg-slate-800 file:text-white cursor-pointer"
              />
              {oppLogo && (
                <button
                  type="button"
                  onClick={() => setOppLogo('')}
                  className="text-rose-700 font-bold text-[11px] px-1"
                  title="Remove logo"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* BOX SCORE RENDERER */}
      {!activeComp || eventBouts.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 shadow-sm text-center text-xs text-slate-500">
          No bouts ingested for {activeComp?.name || 'this event'} yet. Import a dual score sheet
          or tournament CSV in Pillar 2 first.
        </div>
      ) : activeComp.eventType === 'dual' && dualData ? (
        (() => {
          const gettIsHome = activeComp.locationType !== 'away';
          const cleanOppName = activeComp.name.replace(/^(vs\.?|at|@)\s+/i, '').trim();
          const cleanOppCode = (oppCode || 'OPP').trim().toUpperCase() || 'OPP';
          const leftSide = gettIsHome
            ? {
                name: cleanOppName,
                code: cleanOppCode,
                score: dualData.oppTotal,
                logo: oppLogo,
                scoreClass: 'text-slate-700'
              }
            : {
                name: 'Gettysburg',
                code: 'GC',
                score: dualData.usTotal,
                logo: gettLogo,
                scoreClass: 'text-[#002F6C]'
              };
          const rightSide = gettIsHome
            ? {
                name: 'Gettysburg',
                code: 'GC',
                score: dualData.usTotal,
                logo: gettLogo,
                scoreClass: 'text-[#002F6C]'
              }
            : {
                name: cleanOppName,
                code: cleanOppCode,
                score: dualData.oppTotal,
                logo: oppLogo,
                scoreClass: 'text-slate-700'
              };
          const formattedDate = formatDisplayDateMDY(activeComp.date);
          const metaLine = [formattedDate, activeComp.venue].filter(Boolean).join(' • ');

          const gcVarsityWins = dualData.varsity.filter((b) => b.result === 'W').length;
          const gcVarsityLosses = dualData.varsity.filter((b) => b.result === 'L').length;
          const gcBonusWins = dualData.varsity.filter(
            (b) =>
              b.result === 'W' &&
              ['FALL', 'TF', 'MD'].includes(String(b.method || '').toUpperCase())
          ).length;
          const gcTdTotal = dualData.varsity.reduce((acc, b) => acc + Number(b.td || 0), 0);
          const gcRevTotal = dualData.varsity.reduce((acc, b) => acc + Number(b.rv || 0), 0);
          const gcEscTotal = dualData.varsity.reduce((acc, b) => acc + Number(b.esc || 0), 0);
          const gcNfTotal = dualData.varsity.reduce((acc, b) => acc + Number(b.nf || 0), 0);

          const renderLivePeriodTable = (b) => {
            const periods =
              Array.isArray(b.periodLog) && b.periodLog.length === 3
                ? b.periodLog
                : [
                    { period: 1, us: [], opp: [] },
                    { period: 2, us: [], opp: [] },
                    { period: 3, us: [], opp: [] }
                  ];
            const method = String(b.method || '').toUpperCase();
            const timeStr = formatDuration(b.durationSec);
            const hasStoppage = ['FALL', 'TF', 'INJ', 'DEF'].includes(method) || Boolean(timeStr);
            const stopLabel =
              method === 'FALL'
                ? timeStr
                  ? `FALL ${timeStr}`
                  : 'FALL'
                : timeStr || method;
            const endPeriod =
              periods[2].us.length === 0 && periods[2].opp.length === 0
                ? periods[1].us.length === 0 && periods[1].opp.length === 0
                  ? 1
                  : 2
                : 3;

            const usFinal =
              b.winnerScore != null && b.loserScore != null
                ? b.result === 'W'
                  ? b.winnerScore
                  : b.loserScore
                : '—';
            const oppFinal =
              b.winnerScore != null && b.loserScore != null
                ? b.result === 'W'
                  ? b.loserScore
                  : b.winnerScore
                : '—';

            const renderTokens = (tokens, pNum, isWinnerSide) => {
              const norm = (tokens || []).map((t) => t.replace(/^Td(\d+)$/i, 'TD$1'));
              const showBadge = hasStoppage && endPeriod === pNum && isWinnerSide;
              return (
                <>
                  {norm.length ? norm.join(' ') : !showBadge ? '—' : ''}
                  {showBadge && (
                    <span className="ml-1.5 inline-block bg-slate-200 text-slate-800 border border-slate-400 rounded px-1.5 py-0 text-[10px] font-extrabold">
                      {stopLabel}
                    </span>
                  )}
                </>
              );
            };

            return (
              <table className="w-full text-xs border border-slate-300 bg-white">
                <thead>
                  <tr className="bg-slate-700 text-white text-[10px] uppercase">
                    <th className="py-1.5 px-2.5 text-left">Wrestler</th>
                    <th className="py-1.5 px-2.5 text-left">Period 1</th>
                    <th className="py-1.5 px-2.5 text-left">Period 2</th>
                    <th className="py-1.5 px-2.5 text-left">Period 3</th>
                    <th className="py-1.5 px-2.5 text-center w-16">Final</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-1.5 px-2.5 font-bold text-slate-900 whitespace-nowrap">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-sm mr-2 align-middle"
                        style={{ backgroundColor: gettHex }}
                      />
                      {b.wrestlerName}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[0].us, 1, b.result === 'W')}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[1].us, 2, b.result === 'W')}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[2].us, 3, b.result === 'W')}
                    </td>
                    <td className="py-1.5 px-2.5 text-center font-mono font-extrabold text-[#002F6C]">
                      {usFinal}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-2.5 font-bold text-slate-900 whitespace-nowrap">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-sm mr-2 align-middle"
                        style={{ backgroundColor: oppHex }}
                      />
                      {b.opponentName}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[0].opp, 1, b.result === 'L')}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[1].opp, 2, b.result === 'L')}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">
                      {renderTokens(periods[2].opp, 3, b.result === 'L')}
                    </td>
                    <td className="py-1.5 px-2.5 text-center font-mono font-extrabold text-slate-700">
                      {oppFinal}
                    </td>
                  </tr>
                </tbody>
              </table>
            );
          };

          return (
            <div className="space-y-4">
              {/* TINTED DATE / LOCATION BOX */}
              {metaLine && (
                <div className="bg-slate-200/80 border border-slate-300 border-l-4 border-l-[#002F6C] rounded-lg px-4 py-2.5 text-sm sm:text-base font-extrabold text-slate-900">
                  {metaLine}
                </div>
              )}

              {/* STACKED LOGO / NAME / BIG SCORE + RIGHT RAIL TEAM SUMMARY */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                <div className="md:col-span-4 p-4 flex flex-col items-center justify-center text-center">
                  {leftSide.logo && (
                    <img
                      src={leftSide.logo}
                      alt={leftSide.name}
                      className="h-12 w-12 object-contain mb-1.5"
                    />
                  )}
                  <div className="font-extrabold text-sm sm:text-base text-slate-900">
                    {leftSide.name}{' '}
                    <span className="text-xs font-bold text-slate-500">({leftSide.code})</span>
                  </div>
                  <div className={`text-3xl font-black mt-1 ${leftSide.scoreClass}`}>
                    {leftSide.score}
                  </div>
                </div>

                <div className="md:col-span-4 p-4 flex flex-col items-center justify-center text-center">
                  {rightSide.logo && (
                    <img
                      src={rightSide.logo}
                      alt={rightSide.name}
                      className="h-12 w-12 object-contain mb-1.5"
                    />
                  )}
                  <div className="font-extrabold text-sm sm:text-base text-slate-900">
                    {rightSide.name}{' '}
                    <span className="text-xs font-bold text-slate-500">({rightSide.code})</span>
                  </div>
                  <div className={`text-3xl font-black mt-1 ${rightSide.scoreClass}`}>
                    {rightSide.score}
                  </div>
                </div>

                <div className="md:col-span-4 p-4 bg-slate-50 flex flex-col justify-center space-y-1.5 text-xs">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#002F6C] border-b border-slate-200 pb-1">
                    Dual Match Summary
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-semibold">Varsity Bouts:</span>
                    <span className="font-extrabold text-slate-900">
                      GC {gcVarsityWins}-{gcVarsityLosses}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-semibold">GC Bonus Wins:</span>
                    <span className="font-extrabold text-slate-900">{gcBonusWins}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-semibold">GC Telemetry:</span>
                    <span className="font-bold text-slate-800">
                      {gcTdTotal} TD &bull; {gcRevTotal} Rev &bull; {gcEscTotal} Esc &bull;{' '}
                      {gcNfTotal} NF
                    </span>
                  </div>
                </div>
              </div>

              {/* VARSITY DUAL TABLE WITH LEFT-END ARROW + EXPANDABLE PERIOD 1/2/3 SCORESHEET */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white uppercase text-[11px]">
                      <th className="py-2.5 px-2 w-7"></th>
                      <th className="py-2.5 px-3 text-left w-16">Wt.</th>
                      <th className="py-2.5 px-3 text-left">Result</th>
                      <th className="py-2.5 px-3 text-left w-36">Decision</th>
                      <th className="py-2.5 px-3 text-center w-14">{leftSide.code}</th>
                      <th className="py-2.5 px-3 text-center w-14">{rightSide.code}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dualData.varsity.map((b) => {
                      const isForfeit = String(b.method || '').toUpperCase() === 'FOR';
                      const isOpen = !isForfeit && Boolean(expandedBoutIds[b.id]);
                      const leftRun = gettIsHome ? b.runOpp : b.runUs;
                      const rightRun = gettIsHome ? b.runUs : b.runOpp;
                      return (
                        <React.Fragment key={b.id}>
                          <tr
                            onClick={() => {
                              if (!isForfeit) {
                                setExpandedBoutIds((prev) => ({ ...prev, [b.id]: !prev[b.id] }));
                              }
                            }}
                            className={
                              isForfeit ? 'bg-white' : 'hover:bg-slate-50 cursor-pointer'
                            }
                          >
                            <td className="py-2.5 px-2 text-center font-bold text-[#002F6C]">
                              {isForfeit ? '' : isOpen ? '▼' : '▶'}
                            </td>
                            <td className="py-2.5 px-3 font-extrabold text-[#002F6C]">{b.weight}</td>
                            <td className="py-2.5 px-3 text-slate-900">
                              {b.result === 'W' ? (
                                <>
                                  <strong>{b.wrestlerName}</strong> (GC) over {b.opponentName} (
                                  {cleanOppCode})
                                </>
                              ) : (
                                <>
                                  <strong>{b.opponentName}</strong> ({cleanOppCode}) over{' '}
                                  {b.wrestlerName} (GC)
                                </>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-[#002F6C]">
                              {b.scoreDetail}
                            </td>
                            <td className="py-2.5 px-3 text-center font-extrabold">{leftRun}</td>
                            <td className="py-2.5 px-3 text-center font-extrabold">{rightRun}</td>
                          </tr>
                          {isOpen && (
                            <tr className="bg-slate-50">
                              <td colSpan={6} className="px-4 py-3">
                                {renderLivePeriodTable(b)}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
                {(dualData.dedUs > 0 || dualData.dedOpp > 0) && (
                  <div className="bg-rose-50 border-t border-rose-200 px-4 py-2 text-xs font-bold text-rose-900">
                    *{' '}
                    {[
                      dualData.dedUs > 0
                        ? `Gettysburg deducted ${dualData.dedUs} team point${
                            dualData.dedUs === 1 ? '' : 's'
                          }`
                        : '',
                      dualData.dedOpp > 0
                        ? `${cleanOppName} deducted ${dualData.dedOpp} team point${
                            dualData.dedOpp === 1 ? '' : 's'
                          }`
                        : ''
                    ]
                      .filter(Boolean)
                      .join('; ')}
                    {activeComp.teamDeductionNote ? ` (${activeComp.teamDeductionNote})` : ''}
                  </div>
                )}
                {dualData.tbWinner && (
                  <div className="bg-blue-50 border-t border-blue-200 px-4 py-2 text-xs font-bold text-blue-950">
                    *{' '}
                    {dualData.tbWinner === 'us'
                      ? `Gettysburg ${dualData.usTotal}, ${cleanOppName} ${dualData.oppTotal}`
                      : `${cleanOppName} ${dualData.oppTotal}, Gettysburg ${dualData.usTotal}`}
                    , {activeComp.tiebreakerCriterion || 'criterion 3.21'} (+1 team point awarded)
                  </div>
                )}
              </div>

              {/* EXTRA / EXHIBITION MATCHES AT END */}
              {dualData.exhibition.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                  <div className="bg-slate-800 text-white px-4 py-2 text-xs font-extrabold uppercase tracking-wider">
                    Extra / Exhibition Matches
                  </div>
                  <table className="w-full text-xs border-collapse">
                    <tbody className="divide-y divide-slate-200">
                      {dualData.exhibition.map((b) => {
                        const isForfeit = String(b.method || '').toUpperCase() === 'FOR';
                        const isOpen = !isForfeit && Boolean(expandedBoutIds[b.id]);
                        return (
                          <React.Fragment key={b.id}>
                            <tr
                              onClick={() => {
                                if (!isForfeit) {
                                  setExpandedBoutIds((prev) => ({
                                    ...prev,
                                    [b.id]: !prev[b.id]
                                  }));
                                }
                              }}
                              className={
                                isForfeit ? 'bg-white' : 'hover:bg-amber-50/40 cursor-pointer'
                              }
                            >
                              <td className="py-2.5 px-2 text-center font-bold text-amber-900 w-7">
                                {isForfeit ? '' : isOpen ? '▼' : '▶'}
                              </td>
                              <td className="py-2.5 px-3 font-extrabold text-amber-900 w-16">
                                *{b.weight}
                              </td>
                              <td className="py-2.5 px-3 text-slate-900">
                                {b.result === 'W' ? (
                                  <>
                                    <strong>{b.wrestlerName}</strong> (GC) over {b.opponentName} (
                                    {cleanOppCode})
                                  </>
                                ) : (
                                  <>
                                    <strong>{b.opponentName}</strong> ({cleanOppCode}) over{' '}
                                    {b.wrestlerName} (GC)
                                  </>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-bold text-[#002F6C] w-36">
                                {b.scoreDetail}
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-slate-50">
                                <td colSpan={4} className="px-4 py-3">
                                  {renderLivePeriodTable(b)}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()
      ) : (
        /* ENHANCED TOURNAMENT SUMMARY TABLES */
        <div className="space-y-4">
          {tournamentGrouped.map((wg) => (
            <div
              key={wg.weight}
              className="bg-white rounded-xl border border-slate-300 overflow-hidden shadow-sm"
            >
              <div className="bg-[#002F6C] text-white px-4 py-2.5 text-sm font-extrabold tracking-wide">
                {wg.weight} lbs
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-800 text-white text-[11px] uppercase">
                    <th className="py-1.5 px-3 text-left w-40">Round</th>
                    <th className="py-1.5 px-3 text-left">Opponent</th>
                    <th className="py-1.5 px-3 text-center w-14">W/L</th>
                    <th className="py-1.5 px-3 text-left w-36">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {wg.athletes.map((ath) => (
                    <React.Fragment key={ath.athleteId}>
                      <tr className="bg-slate-200 border-t-2 border-slate-400 border-b border-slate-300">
                        <td colSpan={4} className="py-2 px-3 font-extrabold text-slate-900">
                          {ath.wrestlerName}{' '}
                          <span className="font-bold text-slate-700">
                            ({ath.wins}-{ath.losses})
                          </span>
                          {ath.placeFinish && (
                            <span
                              className={`ml-2 text-[11px] font-extrabold px-2 py-0.5 rounded ${getPlaceBadgeClass(
                                ath.placeFinish
                              )}`}
                            >
                              {ath.placeFinish} Place
                            </span>
                          )}
                        </td>
                      </tr>
                      {ath.bouts.map((b, i) => (
                        <tr
                          key={b.id || i}
                          className={
                            i % 2 === 0
                              ? 'bg-white border-b border-slate-200'
                              : 'bg-slate-50 border-b border-slate-200'
                          }
                        >
                          <td className="py-1.5 px-3 text-slate-700">{b.round || '—'}</td>
                          <td className="py-1.5 px-3 text-slate-900">
                            <strong>{b.opponentName}</strong>
                            {b.opponentSchool && (
                              <span className="text-slate-500"> ({b.opponentSchool})</span>
                            )}
                          </td>
                          <td className="py-1.5 px-3 text-center font-extrabold">
                            <span
                              className={
                                b.result === 'W'
                                  ? 'text-emerald-700'
                                  : b.result === 'L'
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                              }
                            >
                              {b.result}
                            </span>
                          </td>
                          <td className="py-1.5 px-3 font-mono font-bold text-[#002F6C]">
                            {b.scoreDetail}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* SIDEARM HTML PREVIEW & EXPORT MODAL */}
      {showHtmlModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full p-5 shadow-2xl space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-extrabold text-red-950">
                  Sidearm Sports Box Score HTML
                </h3>
                <button
                  type="button"
                  onClick={() => setHtmlTab('preview')}
                  className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                    htmlTab === 'preview'
                      ? 'bg-[#002F6C] text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Live Preview
                </button>
                <button
                  type="button"
                  onClick={() => setHtmlTab('code')}
                  className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                    htmlTab === 'code'
                      ? 'bg-[#002F6C] text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Raw HTML
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowHtmlModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="overflow-y-auto flex-1 border border-slate-200 rounded-lg p-4 bg-slate-50">
              {htmlTab === 'preview' ? (
                <div dangerouslySetInnerHTML={{ __html: sidearmHtml }} />
              ) : (
                <textarea
                  readOnly
                  rows={16}
                  value={sidearmHtml}
                  className="w-full font-mono text-xs bg-white border border-slate-300 rounded p-3"
                />
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${slugifyId('box', activeComp?.name || 'event')}.html`,
                    sidearmHtml,
                    'text/html;charset=utf-8;'
                  )
                }
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                Download .HTML
              </button>
              <button
                type="button"
                onClick={handleCopyHtml}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                Copy HTML to Clipboard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 7B. PILLAR 4: SEASON & CAREER COMPILER
// ============================================================================
function buildSeasonStatsSidearmHtml(scopeLabel, rows, teamSummary) {
  const bodyRows = rows
    .map((r, idx) => {
      const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      return `<tr style="background:${bg};border-bottom:1px solid #e2e8f0;">
      <td style="padding:6px 8px;font-weight:700;color:#0f172a;white-space:nowrap;">${escapeHtml(
        r.name
      )}</td>
      <td style="padding:6px 8px;text-align:center;color:#334155;">${escapeHtml(
        r.weightsLabel
      )}</td>
      <td style="padding:6px 8px;text-align:center;font-weight:800;color:#002F6C;">${r.wins}-${
        r.losses
      }</td>
      <td style="padding:6px 8px;text-align:center;color:#334155;">${r.dualWins}-${
        r.dualLosses
      }</td>
      <td style="padding:6px 8px;text-align:center;color:#334155;">${r.tourneyWins}-${
        r.tourneyLosses
      }</td>
      <td style="padding:6px 8px;text-align:center;font-weight:700;">${r.falls}</td>
      <td style="padding:6px 8px;text-align:center;">${r.tf}</td>
      <td style="padding:6px 8px;text-align:center;">${r.md}</td>
      <td style="padding:6px 8px;text-align:center;">${r.dec}</td>
      <td style="padding:6px 8px;text-align:center;font-weight:700;color:#047857;">${
        r.bonusPct
      }%</td>
      <td style="padding:6px 8px;text-align:center;">${r.td}</td>
      <td style="padding:6px 8px;text-align:center;">${r.rv}</td>
      <td style="padding:6px 8px;text-align:center;">${r.esc}</td>
      <td style="padding:6px 8px;text-align:center;">${r.nf}</td>
      <td style="padding:6px 8px;text-align:center;font-family:monospace;">${escapeHtml(
        r.fastestPinLabel || '—'
      )}</td>
    </tr>`;
    })
    .join('\n');

  return `<div style="font-family:Arial,sans-serif;max-width:1040px;">
  <div style="background:#002F6C;color:#ffffff;padding:10px 14px;font-size:15px;font-weight:800;">Gettysburg Wrestling — ${escapeHtml(
    scopeLabel
  )} Statistics</div>
  <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-top:none;padding:8px 14px;font-size:12px;color:#1e293b;margin-bottom:10px;">
    <strong>Individual Bouts:</strong> ${teamSummary.wins}-${teamSummary.losses} (${
    teamSummary.winPct
  }%) &bull; <strong>Bonus Wins:</strong> ${teamSummary.bonusWins} (${
    teamSummary.bonusPct
  }%) &bull; <strong>Falls:</strong> ${teamSummary.falls} &bull; <strong>TF:</strong> ${
    teamSummary.tf
  } &bull; <strong>MD:</strong> ${teamSummary.md} &bull; <strong>Team Scoring:</strong> ${
    teamSummary.td
  } TD, ${teamSummary.rv} Rev, ${teamSummary.esc} Esc, ${teamSummary.nf} NF
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:12px;border:1px solid #cbd5e1;">
    <thead>
      <tr style="background:#1e293b;color:#f8fafc;font-size:11px;text-transform:uppercase;">
        <th style="padding:7px 8px;text-align:left;">Wrestler</th>
        <th style="padding:7px 8px;text-align:center;">Wt</th>
        <th style="padding:7px 8px;text-align:center;">Overall</th>
        <th style="padding:7px 8px;text-align:center;">Dual</th>
        <th style="padding:7px 8px;text-align:center;">Tourney</th>
        <th style="padding:7px 8px;text-align:center;">FALL</th>
        <th style="padding:7px 8px;text-align:center;">TF</th>
        <th style="padding:7px 8px;text-align:center;">MD</th>
        <th style="padding:7px 8px;text-align:center;">DEC</th>
        <th style="padding:7px 8px;text-align:center;">Bonus%</th>
        <th style="padding:7px 8px;text-align:center;">TD</th>
        <th style="padding:7px 8px;text-align:center;">Rev</th>
        <th style="padding:7px 8px;text-align:center;">Esc</th>
        <th style="padding:7px 8px;text-align:center;">NF</th>
        <th style="padding:7px 8px;text-align:center;">Fast Pin</th>
      </tr>
    </thead>
    <tbody>
${bodyRows}
    </tbody>
  </table>
</div>`;
}

function SeasonCareerCompilerSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  allRoster,
  allCompetitions,
  allBouts,
  onNotify
}) {
  const [scopeMode, setScopeMode] = useState('season'); // 'season' | 'career'
  const [activeTab, setActiveTab] = useState('individuals'); // 'individuals' | 'team'
  const [weightFilter, setWeightFilter] = useState('ALL');
  const [eventTypeFilter, setEventTypeFilter] = useState('ALL'); // 'ALL' | 'dual' | 'tournament' | 'conference' | 'postseason'
  const [includeExhibitions, setIncludeExhibitions] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('wins');
  const [sortDir, setSortDir] = useState('desc');
  const [expandedAthleteIds, setExpandedAthleteIds] = useState({});
  const [showHtmlModal, setShowHtmlModal] = useState(false);
  const [showMeetNotesModal, setShowMeetNotesModal] = useState(false);
  const [activeMeetNotesReport, setActiveMeetNotesReport] = useState('all');

  const compLookup = useMemo(() => {
    const map = new Map();
    for (const c of allCompetitions) {
      map.set(c.id, c);
    }
    return map;
  }, [allCompetitions]);

  const scopedBouts = useMemo(() => {
    return allBouts.filter((b) => {
      if (String(b.method || '').toUpperCase() === 'BYE' || b.result === 'BYE') return false;
      if (
        String(b.wrestlerName || '').trim().toLowerCase() === 'forfeit' ||
        b.athleteId === 'wrestler_forfeit'
      ) {
        return false;
      }
      if (scopeMode === 'season' && b.seasonId !== selectedSeason) return false;
      if (weightFilter !== 'ALL' && String(b.weight) !== String(weightFilter)) return false;
      if (eventTypeFilter === 'dual' && b.eventType !== 'dual') return false;
      if (eventTypeFilter === 'tournament' && b.eventType !== 'tournament') return false;
      if (eventTypeFilter === 'conference') {
        const comp = compLookup.get(b.competitionId);
        if (!comp?.isConference) return false;
      }
      if (eventTypeFilter === 'postseason') {
        const comp = compLookup.get(b.competitionId);
        if (!comp?.isPostseason) return false;
      }
      if (!includeExhibitions && b.isExhibition) return false;
      return true;
    });
  }, [allBouts, compLookup, scopeMode, selectedSeason, weightFilter, eventTypeFilter, includeExhibitions]);

  const rosterLookup = useMemo(() => {
    const map = new Map();
    for (const r of allRoster) {
      map.set(r.id, r);
    }
    return map;
  }, [allRoster]);

  const compiledWrestlers = useMemo(() => {
    const byAth = new Map();

    for (const b of scopedBouts) {
      const key = b.athleteId || slugifyId('wrestler', b.wrestlerName);
      if (!byAth.has(key)) {
        const profile = rosterLookup.get(key);
        byAth.set(key, {
          athleteId: key,
          name: profile?.name || b.wrestlerName || 'Unknown',
          classYear:
            scopeMode === 'season'
              ? profile?.seasonMeta?.[selectedSeason]?.classYear || profile?.classYear || ''
              : profile?.classYear || '',
          seasonsSet: new Set(profile?.seasons || (b.seasonId ? [b.seasonId] : [])),
          weightsSet: new Set(),
          bouts: [],
          wins: 0,
          losses: 0,
          dualWins: 0,
          dualLosses: 0,
          tourneyWins: 0,
          tourneyLosses: 0,
          falls: 0,
          tf: 0,
          md: 0,
          dec: 0,
          otherWins: 0,
          pinDurations: [],
          winDurations: [],
          td: 0,
          rv: 0,
          esc: 0,
          nf: 0
        });
      }

      const rec = byAth.get(key);
      if (b.seasonId) rec.seasonsSet.add(b.seasonId);
      if (b.weight) rec.weightsSet.add(String(b.weight));
      rec.bouts.push(b);

      const isWin = b.result === 'W';
      const isLoss = isCountedLoss(b);
      const method = String(b.method || '').toUpperCase();
      const dur = b.durationSec != null && Number(b.durationSec) > 0 ? Number(b.durationSec) : null;

      if (isWin) {
        rec.wins++;
        if (b.eventType === 'dual') rec.dualWins++;
        else rec.tourneyWins++;

        if (method === 'FALL' || method === 'F' || method === 'PIN') {
          rec.falls++;
          if (dur != null) {
            rec.pinDurations.push(dur);
            rec.winDurations.push(dur);
          }
        } else if (method === 'TF') {
          rec.tf++;
          if (dur != null) rec.winDurations.push(dur);
        } else if (method === 'MD') {
          rec.md++;
        } else if (method === 'DEC') {
          rec.dec++;
        } else {
          rec.otherWins++;
        }
      } else if (isLoss) {
        rec.losses++;
        if (b.eventType === 'dual') rec.dualLosses++;
        else rec.tourneyLosses++;
      }

      rec.td += Number(b.td || 0);
      rec.rv += Number(b.rv || 0);
      rec.esc += Number(b.esc || 0);
      rec.nf += Number(b.nf || 0);
    }

    const q = searchQuery.trim().toLowerCase();

    const rows = Array.from(byAth.values())
      .map((rec) => {
        const total = rec.wins + rec.losses;
        const winPct = total > 0 ? ((rec.wins / total) * 100).toFixed(1) : '0.0';
        const bonusWins = rec.falls + rec.tf + rec.md;
        const bonusPct = rec.wins > 0 ? ((bonusWins / rec.wins) * 100).toFixed(1) : '0.0';
        const fastestPinSec =
          rec.pinDurations.length > 0 ? Math.min(...rec.pinDurations) : null;
        const avgPinSec =
          rec.pinDurations.length > 0
            ? rec.pinDurations.reduce((a, c) => a + c, 0) / rec.pinDurations.length
            : null;
        const avgWinSec =
          rec.winDurations.length > 0
            ? rec.winDurations.reduce((a, c) => a + c, 0) / rec.winDurations.length
            : null;
        const weightsSorted = Array.from(rec.weightsSet).sort((a, b) => Number(a) - Number(b));

        rec.bouts.sort(compareBoutsChronological);

        return {
          ...rec,
          total,
          winPct: Number(winPct),
          bonusWins,
          bonusPct: Number(bonusPct),
          fastestPinSec,
          fastestPinLabel: fastestPinSec != null ? formatDuration(fastestPinSec) : '',
          avgPinSec,
          avgPinLabel: avgPinSec != null ? formatDuration(avgPinSec) : '',
          avgWinSec,
          avgWinLabel: avgWinSec != null ? formatDuration(avgWinSec) : '',
          weightsLabel: weightsSorted.join('/') || '—',
          seasonsCount: rec.seasonsSet.size
        };
      })
      .filter((r) => {
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.weightsLabel.includes(q) ||
          r.classYear.toLowerCase().includes(q)
        );
      });

    rows.sort((a, b) => {
      const mult = sortDir === 'asc' ? 1 : -1;
      if (sortBy === 'name') return mult * a.name.localeCompare(b.name);
      if (sortBy === 'fastestPin') {
        const av = a.fastestPinSec ?? 999999;
        const bv = b.fastestPinSec ?? 999999;
        return mult * (av - bv);
      }
      if (sortBy === 'avgPin') {
        const av = a.avgPinSec ?? 999999;
        const bv = b.avgPinSec ?? 999999;
        return mult * (av - bv);
      }
      const diff = (Number(a[sortBy]) || 0) - (Number(b[sortBy]) || 0);
      if (diff !== 0) return mult * diff;
      return b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name);
    });

    return rows;
  }, [scopedBouts, rosterLookup, scopeMode, selectedSeason, searchQuery, sortBy, sortDir]);

  const teamSummary = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let falls = 0;
    let tf = 0;
    let md = 0;
    let dec = 0;
    let td = 0;
    let rv = 0;
    let esc = 0;
    let nf = 0;
    const pinDurations = [];

    for (const b of scopedBouts) {
      const m = String(b.method || '').toUpperCase();
      if (b.result === 'W') {
        wins++;
        if (m === 'FALL' || m === 'F' || m === 'PIN') {
          falls++;
          if (b.durationSec != null && Number(b.durationSec) > 0) {
            pinDurations.push(Number(b.durationSec));
          }
        } else if (m === 'TF') tf++;
        else if (m === 'MD') md++;
        else if (m === 'DEC') dec++;
      } else if (isCountedLoss(b)) {
        losses++;
      }
      td += Number(b.td || 0);
      rv += Number(b.rv || 0);
      esc += Number(b.esc || 0);
      nf += Number(b.nf || 0);
    }

    const total = wins + losses;
    const bonusWins = falls + tf + md;
    const winPct = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
    const bonusPct = wins > 0 ? ((bonusWins / wins) * 100).toFixed(1) : '0.0';
    const fastestPin = pinDurations.length > 0 ? formatDuration(Math.min(...pinDurations)) : '—';
    const avgPin =
      pinDurations.length > 0
        ? formatDuration(pinDurations.reduce((a, c) => a + c, 0) / pinDurations.length)
        : '—';

    const relevantComps = allCompetitions
      .filter((c) => (scopeMode === 'season' ? c.seasonId === selectedSeason : true))
      .filter((c) => {
        if (eventTypeFilter === 'dual') return c.eventType === 'dual';
        if (eventTypeFilter === 'tournament') return c.eventType === 'tournament';
        if (eventTypeFilter === 'conference') return Boolean(c.isConference);
        if (eventTypeFilter === 'postseason') return Boolean(c.isPostseason);
        return true;
      })
      .sort(compareEventsChronological);

    let dualW = 0;
    let dualL = 0;
    let ccW = 0;
    let ccL = 0;

    const eventRollups = relevantComps.map((c) => {
      const evBouts = scopedBouts.filter((b) => b.competitionId === c.id);
      const evW = evBouts.filter((b) => b.result === 'W').length;
      const evL = evBouts.filter((b) => isCountedLoss(b)).length;
      const evBonus = evBouts.filter(
        (b) => b.result === 'W' && ['FALL', 'TF', 'MD'].includes(String(b.method || '').toUpperCase())
      ).length;
      if (
        c.eventType === 'dual' &&
        c.teamScoreUs != null &&
        c.teamScoreOpp != null &&
        c.teamScoreUs !== '' &&
        c.teamScoreOpp !== ''
      ) {
        if (Number(c.teamScoreUs) > Number(c.teamScoreOpp)) {
          dualW++;
          if (c.isConference) ccW++;
        } else {
          dualL++;
          if (c.isConference) ccL++;
        }
      }
      return {
        ...c,
        evW,
        evL,
        evBonus,
        evTd: evBouts.reduce((acc, b) => acc + Number(b.td || 0), 0)
      };
    });

    return {
      wins,
      losses,
      total,
      winPct,
      falls,
      tf,
      md,
      dec,
      bonusWins,
      bonusPct,
      td,
      rv,
      esc,
      nf,
      fastestPin,
      avgPin,
      dualW,
      dualL,
      ccW,
      ccL,
      eventRollups
    };
  }, [scopedBouts, allCompetitions, scopeMode, selectedSeason, eventTypeFilter]);

  function toggleSort(field) {
    if (sortBy === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'name' || field === 'fastestPin' || field === 'avgPin' ? 'asc' : 'desc');
    }
  }

  function handleExportStats(format) {
    if (!compiledWrestlers.length) return;
    const headers = [
      'Wrestler',
      'Class',
      'Weight(s)',
      'Overall',
      'Win%',
      'Dual',
      'Tourney',
      'FALL',
      'TF',
      'MD',
      'DEC',
      'Bonus Wins',
      'Bonus%',
      'TD',
      'Rev',
      'Esc',
      'NF',
      'Avg Pin',
      'Fastest Pin'
    ];
    const sep = format === 'csv' ? ',' : '\t';
    const enc = (v) =>
      format === 'csv' ? `"${String(v ?? '').replace(/"/g, '""')}"` : String(v ?? '');

    const lines = [
      headers.map(enc).join(sep),
      ...compiledWrestlers.map((r) =>
        [
          r.name,
          r.classYear,
          r.weightsLabel,
          `${r.wins}-${r.losses}`,
          `${r.winPct}%`,
          `${r.dualWins}-${r.dualLosses}`,
          `${r.tourneyWins}-${r.tourneyLosses}`,
          r.falls,
          r.tf,
          r.md,
          r.dec,
          r.bonusWins,
          `${r.bonusPct}%`,
          r.td,
          r.rv,
          r.esc,
          r.nf,
          r.avgPinLabel || '',
          r.fastestPinLabel || ''
        ]
          .map(enc)
          .join(sep)
      )
    ].join('\n');

    const slug = scopeMode === 'season' ? selectedSeason : 'career';
    downloadTextFile(
      `gettysburg_wrestling_stats_${slug}.${format}`,
      lines,
      format === 'csv' ? 'text/csv;charset=utf-8;' : 'text/plain;charset=utf-8;'
    );
    onNotify?.(`Exported ${compiledWrestlers.length} wrestler stat lines (${format.toUpperCase()}).`);
  }

  const scopeLabel =
    scopeMode === 'season' ? `${selectedSeason} Season` : 'All-Time Career (Ingested)';
  const sidearmStatsHtml = useMemo(
    () => buildSeasonStatsSidearmHtml(scopeLabel, compiledWrestlers, teamSummary),
    [scopeLabel, compiledWrestlers, teamSummary]
  );

  // ==========================================================================
  // INDESIGN MEET NOTES — TAB-DELIMITED (TSV) REPORT BUILDERS
  // ==========================================================================
  const meetNotesReports = useMemo(() => {
    const formatRecPct = (w, l) => {
      const tot = w + l;
      const pctStr = tot > 0 ? (w / tot).toFixed(3).replace(/^0(?=\.)/, '') : '.000';
      return `${w}-${l} (${pctStr})`;
    };

    const getOrdinalRank = (placeStr) => {
      const m = String(placeStr || '').match(/^(\d+)/);
      return m ? Number(m[1]) : 99;
    };

    const computeCurrentStreakLabel = (orderedBouts) => {
      const nonByes = (orderedBouts || []).filter(
        (b) => b.result === 'W' || isCountedLoss(b)
      );
      if (!nonByes.length) return '—';
      const lastRes = nonByes[nonByes.length - 1].result;
      let count = 0;
      for (let i = nonByes.length - 1; i >= 0; i--) {
        if (nonByes[i].result === lastRes) count++;
        else break;
      }
      return `${lastRes} ${count}`;
    };

    const seasonAllBouts = allBouts.filter(
      (b) =>
        b.seasonId === selectedSeason &&
        String(b.method || '').toUpperCase() !== 'BYE' &&
        b.result !== 'BYE' &&
        String(b.wrestlerName || '').trim().toLowerCase() !== 'forfeit' &&
        b.athleteId !== 'wrestler_forfeit' &&
        (includeExhibitions || !b.isExhibition)
    );

    const careerAllBouts = allBouts.filter(
      (b) =>
        String(b.method || '').toUpperCase() !== 'BYE' &&
        b.result !== 'BYE' &&
        String(b.wrestlerName || '').trim().toLowerCase() !== 'forfeit' &&
        b.athleteId !== 'wrestler_forfeit' &&
        (includeExhibitions || !b.isExhibition)
    );

    // 1. Tournament Placewinners (by tournament, sorted by finish then weight class)
    const seasonTourneys = allCompetitions
      .filter((c) => c.seasonId === selectedSeason && c.eventType === 'tournament')
      .sort(compareEventsChronological);

    const placewinnerLines = [];
    for (const tourney of seasonTourneys) {
      const tBouts = seasonAllBouts.filter((b) => b.competitionId === tourney.id);
      const winners = [];
      const seenAthleteKeys = new Set();
      for (const b of tBouts) {
        const athKey = b.athleteId || b.wrestlerName;
        if (seenAthleteKeys.has(athKey)) continue;
        const place = b.placeFinish || inferPlacementFromRound(b.round, b.result);
        if (place) {
          seenAthleteKeys.add(athKey);
          const profile = rosterLookup.get(b.athleteId);
          winners.push({
            rank: getOrdinalRank(place),
            place,
            weight: Number(b.weight) || 999,
            weightStr: String(b.weight || ''),
            name: profile?.name || b.wrestlerName || 'Unknown'
          });
        }
      }
      if (!winners.length) continue;
      winners.sort(
        (a, b) => a.rank - b.rank || a.weight - b.weight || a.name.localeCompare(b.name)
      );
      const dateStr = formatDisplayDateMDY(tourney.date);
      placewinnerLines.push(
        `${tourney.name}${dateStr ? ` (${dateStr})` : ''}\tPlace\tWeight\tWrestler`
      );
      for (const w of winners) {
        placewinnerLines.push(`\t${w.place}\t${w.weightStr} lbs\t${w.name}`);
      }
      placewinnerLines.push('');
    }
    const tournamentPlacewinnersTsv =
      placewinnerLines.join('\n').trim() ||
      `No tournament placewinners recorded for ${selectedSeason}.`;

    // Build per-wrestler season & career profiles for Reports 2–7
    const seasonAthMap = new Map();
    const careerAthMap = new Map();

    const ensureProfile = (map, b) => {
      const key = b.athleteId || slugifyId('wrestler', b.wrestlerName);
      if (!map.has(key)) {
        const prof = rosterLookup.get(key);
        map.set(key, {
          athleteId: key,
          name: prof?.name || b.wrestlerName || 'Unknown',
          bouts: [],
          wins: 0,
          losses: 0,
          dualW: 0,
          dualL: 0,
          tourneyW: 0,
          tourneyL: 0,
          confW: 0,
          confL: 0,
          pins: 0,
          tf: 0,
          fastestPin: null,
          byWeight: {}
        });
      }
      return map.get(key);
    };

    const ingestBoutIntoProfile = (rec, b) => {
      rec.bouts.push(b);
      const wt = String(b.weight || '');
      if (wt) {
        if (!rec.byWeight[wt]) rec.byWeight[wt] = { w: 0, l: 0 };
        if (b.result === 'W') rec.byWeight[wt].w++;
        else if (isCountedLoss(b)) rec.byWeight[wt].l++;
      }
      const comp = compLookup.get(b.competitionId);
      const isConf = Boolean(comp?.isConference);
      const method = String(b.method || '').toUpperCase();
      const dur =
        b.durationSec != null && Number(b.durationSec) > 0 ? Number(b.durationSec) : null;

      if (b.result === 'W') {
        rec.wins++;
        if (b.eventType === 'dual') rec.dualW++;
        else rec.tourneyW++;
        if (isConf) rec.confW++;

        if (method === 'FALL' || method === 'F' || method === 'PIN') {
          rec.pins++;
          if (
            dur != null &&
            (!rec.fastestPin || dur < rec.fastestPin.durationSec)
          ) {
            const evLabel =
              b.eventType === 'dual'
                ? `vs. ${b.opponentName || b.competitionName}`
                : `${b.competitionName} (${b.opponentName || 'Opponent'})`;
            rec.fastestPin = {
              durationSec: dur,
              timeStr: formatDuration(dur),
              dateStr: formatDisplayDateMDY(b.date),
              eventOppLabel: evLabel
            };
          }
        } else if (method === 'TF') {
          rec.tf++;
        }
      } else if (isCountedLoss(b)) {
        rec.losses++;
        if (b.eventType === 'dual') rec.dualL++;
        else rec.tourneyL++;
        if (isConf) rec.confL++;
      }
    };

    for (const b of seasonAllBouts) {
      ingestBoutIntoProfile(ensureProfile(seasonAthMap, b), b);
    }
    for (const b of careerAllBouts) {
      ingestBoutIntoProfile(ensureProfile(careerAthMap, b), b);
    }

    const seasonProfiles = Array.from(seasonAthMap.values()).map((rec) => {
      rec.bouts.sort(compareBoutsChronological);
      return rec;
    });

    // 2. Season Summary
    const summarySorted = seasonProfiles
      .slice()
      .sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));
    const seasonSummaryLines = [
      [
        'Name',
        'Record',
        'Dual Record',
        'Conference Record',
        'Pins',
        'Fastest Pin',
        'Current Streak'
      ].join('\t'),
      ...summarySorted.map((r) => {
        const fastPinCell = r.fastestPin
          ? `${r.fastestPin.timeStr}${
              r.fastestPin.dateStr ? `, ${r.fastestPin.dateStr}` : ''
            } (${r.fastestPin.eventOppLabel})`
          : '—';
        return [
          r.name,
          formatRecPct(r.wins, r.losses),
          formatRecPct(r.dualW, r.dualL),
          formatRecPct(r.confW, r.confL),
          r.pins,
          fastPinCell,
          computeCurrentStreakLabel(r.bouts)
        ].join('\t');
      })
    ];
    const seasonSummaryTsv = seasonSummaryLines.join('\n');

    // 3. Fastest Pins (Top 10 plus ties)
    const allTimedPins = seasonAllBouts
      .filter((b) => {
        const m = String(b.method || '').toUpperCase();
        return (
          b.result === 'W' &&
          (m === 'FALL' || m === 'F' || m === 'PIN') &&
          b.durationSec != null &&
          Number(b.durationSec) > 0
        );
      })
      .map((b) => {
        const prof = rosterLookup.get(b.athleteId);
        const wName = prof?.name || b.wrestlerName || 'Unknown';
        const dur = Number(b.durationSec);
        const dateStr = formatDisplayDateMDY(b.date);
        const oppEvent =
          b.eventType === 'dual'
            ? `${b.opponentName} / ${b.competitionName}`
            : `${b.opponentName} / ${b.competitionName}`;
        return {
          durationSec: dur,
          timeStr: formatDuration(dur),
          wrestlerWeight: `${wName}, ${b.weight} lbs`,
          oppEventDate: `${oppEvent}${dateStr ? ` (${dateStr})` : ''}`,
          dateSort: b.date || ''
        };
      })
      .sort((a, b) => a.durationSec - b.durationSec || a.dateSort.localeCompare(b.dateSort));

    const tenthPinSec =
      allTimedPins.length >= 10 ? allTimedPins[9].durationSec : Infinity;
    const topPinsWithTies = allTimedPins.filter((p) => p.durationSec <= tenthPinSec);
    const fastestPinsLines = [
      ['Time', 'Name, Weight Class', 'Opponent/Event (Date)'].join('\t'),
      ...topPinsWithTies.map((p) =>
        [p.timeStr, p.wrestlerWeight, p.oppEventDate].join('\t')
      )
    ];
    const fastestPinsTsv =
      topPinsWithTies.length > 0
        ? fastestPinsLines.join('\n')
        : `No timed pins recorded for ${selectedSeason}.`;

    // 4. Total Wins
    const winsSorted = seasonProfiles
      .filter((r) => r.wins > 0)
      .sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));
    const totalWinsTsv = [
      ['Name', 'Wins', 'Losses', 'Pct'].join('\t'),
      ...winsSorted.map((r) => {
        const tot = r.wins + r.losses;
        const pct = tot > 0 ? (r.wins / tot).toFixed(3).replace(/^0(?=\.)/, '') : '.000';
        return [r.name, r.wins, r.losses, pct].join('\t');
      })
    ].join('\n');

    // 5. Total Pins
    const pinsSorted = seasonProfiles
      .filter((r) => r.pins > 0)
      .sort((a, b) => b.pins - a.pins || b.wins - a.wins || a.name.localeCompare(b.name));
    const totalPinsTsv = [
      ['Name', 'Pins'].join('\t'),
      ...pinsSorted.map((r) => [r.name, r.pins].join('\t'))
    ].join('\n');

    // 6. Technical Falls
    const tfSorted = seasonProfiles
      .filter((r) => r.tf > 0)
      .sort((a, b) => b.tf - a.tf || b.wins - a.wins || a.name.localeCompare(b.name));
    const techFallsTsv = [
      ['Name', 'TF'].join('\t'),
      ...tfSorted.map((r) => [r.name, r.tf].join('\t'))
    ].join('\n');

    // 7. Season/Career Records Breakdown (10 weights + Overall/Tournament/Duals/Conference)
    const breakdownSorted = seasonProfiles
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    const breakdownBlocks = breakdownSorted.map((sRec) => {
      const cRec = careerAthMap.get(sRec.athleteId) || sRec;
      const rows = [
        sRec.name,
        ['Weight Class', selectedSeason, 'Career'].join('\t'),
        ...WEIGHT_CLASSES.map((wt) => {
          const sw = sRec.byWeight[wt];
          const cw = cRec.byWeight[wt];
          return [
            `${wt} lbs`,
            sw ? formatRecPct(sw.w, sw.l) : '—',
            cw ? formatRecPct(cw.w, cw.l) : '—'
          ].join('\t');
        }),
        [
          'Overall Record',
          formatRecPct(sRec.wins, sRec.losses),
          formatRecPct(cRec.wins, cRec.losses)
        ].join('\t'),
        [
          'Tournament',
          formatRecPct(sRec.tourneyW, sRec.tourneyL),
          formatRecPct(cRec.tourneyW, cRec.tourneyL)
        ].join('\t'),
        [
          'Duals',
          formatRecPct(sRec.dualW, sRec.dualL),
          formatRecPct(cRec.dualW, cRec.dualL)
        ].join('\t'),
        [
          'Conference',
          formatRecPct(sRec.confW, sRec.confL),
          formatRecPct(cRec.confW, cRec.confL)
        ].join('\t')
      ];
      return rows.join('\n');
    });
    const seasonCareerBreakdownTsv = breakdownBlocks.join('\n\n');

    const combinedAllTsv = [
      `=== TOURNAMENT PLACEWINNERS (${selectedSeason}) ===\n${tournamentPlacewinnersTsv}`,
      `=== SEASON SUMMARY (${selectedSeason}) ===\n${seasonSummaryTsv}`,
      `=== FASTEST PINS — TOP 10 + TIES (${selectedSeason}) ===\n${fastestPinsTsv}`,
      `=== TOTAL WINS (${selectedSeason}) ===\n${totalWinsTsv}`,
      `=== TOTAL PINS (${selectedSeason}) ===\n${totalPinsTsv}`,
      `=== TECHNICAL FALLS (${selectedSeason}) ===\n${techFallsTsv}`,
      `=== SEASON / CAREER RECORDS BREAKDOWN (${selectedSeason}) ===\n${seasonCareerBreakdownTsv}`
    ].join('\n\n');

    return {
      all: { label: 'All 7 Meet Notes Reports (Combined)', tsv: combinedAllTsv },
      placewinners: { label: '1. Tournament Placewinners', tsv: tournamentPlacewinnersTsv },
      summary: { label: '2. Season Summary', tsv: seasonSummaryTsv },
      fastestPins: { label: '3. Fastest Pins (Top 10 + Ties)', tsv: fastestPinsTsv },
      totalWins: { label: '4. Total Wins', tsv: totalWinsTsv },
      totalPins: { label: '5. Total Pins', tsv: totalPinsTsv },
      techFalls: { label: '6. Technical Falls', tsv: techFallsTsv },
      breakdown: { label: '7. Season / Career Weight Breakdown', tsv: seasonCareerBreakdownTsv }
    };
  }, [allBouts, allCompetitions, selectedSeason, includeExhibitions, rosterLookup, compLookup]);

  return (
    <div className="space-y-5">
      {/* TOP CONTROL BAR: SEASON vs CAREER + FILTERS + EXPORTS */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScopeMode('season')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
                scopeMode === 'season'
                  ? 'bg-red-900 text-white border-red-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Season Stats
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('career')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
                scopeMode === 'career'
                  ? 'bg-red-900 text-white border-red-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Career Rollups
            </button>

            {scopeMode === 'season' && (
              <select
                value={selectedSeason}
                onChange={(e) => setSelectedSeason(e.target.value)}
                className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs sm:text-sm font-extrabold text-red-950"
              >
                {seasons.map((s) => (
                  <option key={s.seasonId} value={s.seasonId}>
                    {s.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportStats('csv')}
              className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
            >
              {renderLucideIcon(Download, 'h-3.5 w-3.5')}
              CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportStats('tsv')}
              className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
            >
              {renderLucideIcon(Download, 'h-3.5 w-3.5')}
              TSV
            </button>
            <button
              type="button"
              onClick={() => setShowMeetNotesModal(true)}
              className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
            >
              {renderLucideIcon(ClipboardList, 'h-3.5 w-3.5')}
              InDesign Meet Notes (TSV)
            </button>
            <button
              type="button"
              onClick={() => setShowHtmlModal(true)}
              className="bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
            >
              Sidearm HTML
            </button>
          </div>
        </div>

        {/* FILTER ROW */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <span className="font-bold text-slate-500 mr-1.5">Weight:</span>
              <select
                value={weightFilter}
                onChange={(e) => setWeightFilter(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-slate-800"
              >
                <option value="ALL">All Weights</option>
                {WEIGHT_CLASSES.map((w) => (
                  <option key={w} value={w}>
                    {w} lbs
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="font-bold text-slate-500 mr-1.5">Format:</span>
              <select
                value={eventTypeFilter}
                onChange={(e) => setEventTypeFilter(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-slate-800"
              >
                <option value="ALL">Duals + Tournaments</option>
                <option value="dual">Duals Only</option>
                <option value="tournament">Tournaments Only</option>
                <option value="conference">Conference Only</option>
                <option value="postseason">Postseason Only</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeExhibitions}
                onChange={(e) => setIncludeExhibitions(e.target.checked)}
              />
              Include Extra / Exhibition (*) Bouts
            </label>
          </div>

          <div className="relative w-52">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search wrestler..."
              className="w-full rounded-md border border-slate-300 pl-7 pr-2.5 py-1 text-xs"
            />
            <span className="absolute left-2 top-1.5 text-slate-400">
              {renderLucideIcon(Search, 'h-3.5 w-3.5')}
            </span>
          </div>
        </div>
      </div>

      {/* TEAM KPI SUMMARY CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Dual Record</div>
          <div className="text-xl font-black text-red-900 mt-0.5">
            {teamSummary.dualW}-{teamSummary.dualL}
          </div>
          <div className="text-[11px] text-slate-500">
            CC: {teamSummary.ccW}-{teamSummary.ccL}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Individual Bouts</div>
          <div className="text-xl font-black text-slate-900 mt-0.5">
            {teamSummary.wins}-{teamSummary.losses}
          </div>
          <div className="text-[11px] text-slate-500">{teamSummary.winPct}% Win Rate</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Bonus-Point Wins</div>
          <div className="text-xl font-black text-emerald-700 mt-0.5">{teamSummary.bonusWins}</div>
          <div className="text-[11px] text-slate-500">{teamSummary.bonusPct}% of Wins</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Win Method Split</div>
          <div className="text-sm font-extrabold text-slate-900 mt-1">
            {teamSummary.falls}F &bull; {teamSummary.tf}TF &bull; {teamSummary.md}MD &bull;{' '}
            {teamSummary.dec}D
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Pins / Techs / Majors</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Team Telemetry</div>
          <div className="text-sm font-extrabold text-slate-900 mt-1">
            {teamSummary.td} TD &bull; {teamSummary.nf} NF
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {teamSummary.rv} Rev &bull; {teamSummary.esc} Esc
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-slate-500">Pin Clock</div>
          <div className="text-xl font-black text-[#002F6C] mt-0.5">{teamSummary.fastestPin}</div>
          <div className="text-[11px] text-slate-500">Avg Pin: {teamSummary.avgPin}</div>
        </div>
      </div>

      {/* VIEW TABS: INDIVIDUAL WRESTLER STATS vs EVENT SUMMARY LOG */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('individuals')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
            activeTab === 'individuals'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300'
          }`}
        >
          Individual Wrestler Statistics ({compiledWrestlers.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('team')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
            activeTab === 'team'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300'
          }`}
        >
          Event-by-Event Team Rollup ({teamSummary.eventRollups.length})
        </button>
      </div>

      {activeTab === 'individuals' ? (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800 text-white uppercase text-[11px]">
                  <th className="py-2.5 px-2 w-7"></th>
                  <th
                    onClick={() => toggleSort('name')}
                    className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-300"
                  >
                    Wrestler
                  </th>
                  <th className="py-2.5 px-2 text-center">Wt</th>
                  <th
                    onClick={() => toggleSort('wins')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Overall
                  </th>
                  <th
                    onClick={() => toggleSort('winPct')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Win%
                  </th>
                  <th
                    onClick={() => toggleSort('dualWins')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Dual
                  </th>
                  <th
                    onClick={() => toggleSort('tourneyWins')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Tourney
                  </th>
                  <th
                    onClick={() => toggleSort('falls')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    FALL
                  </th>
                  <th
                    onClick={() => toggleSort('tf')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    TF
                  </th>
                  <th
                    onClick={() => toggleSort('md')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    MD
                  </th>
                  <th
                    onClick={() => toggleSort('dec')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    DEC
                  </th>
                  <th
                    onClick={() => toggleSort('bonusPct')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Bonus%
                  </th>
                  <th
                    onClick={() => toggleSort('td')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    TD
                  </th>
                  <th
                    onClick={() => toggleSort('rv')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Rev
                  </th>
                  <th
                    onClick={() => toggleSort('esc')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Esc
                  </th>
                  <th
                    onClick={() => toggleSort('nf')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    NF
                  </th>
                  <th
                    onClick={() => toggleSort('avgPin')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Avg Pin
                  </th>
                  <th
                    onClick={() => toggleSort('fastestPin')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-300"
                  >
                    Fast Pin
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {compiledWrestlers.length === 0 ? (
                  <tr>
                    <td colSpan={18} className="py-8 text-center text-slate-500">
                      No bouts match the selected season/filters yet.
                    </td>
                  </tr>
                ) : (
                  compiledWrestlers.map((r) => {
                    const isOpen = Boolean(expandedAthleteIds[r.athleteId]);
                    return (
                      <React.Fragment key={r.athleteId}>
                        <tr
                          onClick={() =>
                            setExpandedAthleteIds((prev) => ({
                              ...prev,
                              [r.athleteId]: !prev[r.athleteId]
                            }))
                          }
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2.5 px-2 text-center font-bold text-[#002F6C]">
                            {isOpen ? '▼' : '▶'}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {r.name}
                            {r.classYear && (
                              <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                                ({r.classYear})
                              </span>
                            )}
                            {scopeMode === 'career' && r.seasonsCount > 1 && (
                              <span className="ml-1.5 text-[10px] font-bold bg-emerald-100 text-emerald-900 px-1.5 py-0.5 rounded">
                                {r.seasonsCount}Y
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center font-bold text-red-900">
                            {r.weightsLabel}
                          </td>
                          <td className="py-2.5 px-2 text-center font-extrabold text-[#002F6C]">
                            {r.wins}-{r.losses}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.winPct}%</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">
                            {r.dualWins}-{r.dualLosses}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-700">
                            {r.tourneyWins}-{r.tourneyLosses}
                          </td>
                          <td className="py-2.5 px-2 text-center font-bold text-slate-900">
                            {r.falls}
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.tf}</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.md}</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.dec}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-emerald-700">
                            {r.bonusPct}%
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.td}</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.rv}</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.esc}</td>
                          <td className="py-2.5 px-2 text-center text-slate-700">{r.nf}</td>
                          <td className="py-2.5 px-2 text-center font-mono text-slate-700">
                            {r.avgPinLabel || '—'}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono font-bold text-[#002F6C]">
                            {r.fastestPinLabel || '—'}
                          </td>
                        </tr>

                        {isOpen && (
                          <tr className="bg-slate-50">
                            <td colSpan={18} className="px-4 py-3">
                              <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
                                <div className="bg-slate-700 text-white px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider flex justify-between">
                                  <span>
                                    {r.name} — Bout-by-Bout Log ({r.bouts.length} Bouts)
                                  </span>
                                  <span>
                                    Avg Win Time: {r.avgWinLabel || '—'} &bull; Bonus Wins:{' '}
                                    {r.bonusWins}
                                  </span>
                                </div>
                                <table className="w-full text-xs border-collapse">
                                  <thead>
                                    <tr className="bg-slate-100 border-b border-slate-200 text-[10px] uppercase text-slate-600">
                                      <th className="py-1.5 px-2.5 text-left">Date</th>
                                      <th className="py-1.5 px-2.5 text-left">Event</th>
                                      <th className="py-1.5 px-2 text-center">Wt</th>
                                      <th className="py-1.5 px-2.5 text-left">Round</th>
                                      <th className="py-1.5 px-2.5 text-left">Opponent</th>
                                      <th className="py-1.5 px-2 text-center">W/L</th>
                                      <th className="py-1.5 px-2.5 text-left">Result</th>
                                      <th className="py-1.5 px-2 text-center">TD</th>
                                      <th className="py-1.5 px-2 text-center">R</th>
                                      <th className="py-1.5 px-2 text-center">E</th>
                                      <th className="py-1.5 px-2 text-center">NF</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {r.bouts.map((b, bi) => (
                                      <tr key={b.id || bi} className="hover:bg-slate-50">
                                        <td className="py-1.5 px-2.5 text-slate-600 whitespace-nowrap">
                                          {formatDisplayDateMDY(b.date) || '—'}
                                        </td>
                                        <td className="py-1.5 px-2.5 font-semibold text-slate-800">
                                          {b.competitionName}
                                          {b.isExhibition && (
                                            <span className="ml-1.5 text-[10px] font-bold bg-amber-200 text-amber-950 px-1 py-0 rounded">
                                              EXH
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-bold text-red-900">
                                          {b.weight}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-slate-600">
                                          {b.round || '—'}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-slate-900">
                                          <strong>{b.opponentName}</strong>
                                          {b.opponentSchool && (
                                            <span className="text-slate-500">
                                              {' '}
                                              ({b.opponentSchool})
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-extrabold">
                                          <span
                                            className={
                                              b.result === 'W'
                                                ? 'text-emerald-700'
                                                : 'text-rose-700'
                                            }
                                          >
                                            {b.result}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2.5 font-mono font-bold text-[#002F6C]">
                                          {b.scoreDetail}
                                        </td>
                                        <td className="py-1.5 px-2 text-center">{b.td || 0}</td>
                                        <td className="py-1.5 px-2 text-center">{b.rv || 0}</td>
                                        <td className="py-1.5 px-2 text-center">{b.esc || 0}</td>
                                        <td className="py-1.5 px-2 text-center">{b.nf || 0}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-800 text-white uppercase text-[11px]">
                <th className="py-2.5 px-3 text-left">Date</th>
                <th className="py-2.5 px-3 text-left">Event / Opponent</th>
                <th className="py-2.5 px-2 text-center">Type</th>
                <th className="py-2.5 px-3 text-center">Team Score / Finish</th>
                <th className="py-2.5 px-2 text-center">GC Bouts</th>
                <th className="py-2.5 px-2 text-center">Bonus Wins</th>
                <th className="py-2.5 px-2 text-center">GC TD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {teamSummary.eventRollups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No events found for the active filter.
                  </td>
                </tr>
              ) : (
                teamSummary.eventRollups.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {formatDisplayDateMDY(ev.date) || 'TBD'}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-900">{ev.name}</td>
                    <td className="py-2.5 px-2 text-center text-slate-600">
                      {ev.eventType === 'dual' ? 'Dual' : 'Tourney'}
                    </td>
                    <td className="py-2.5 px-3 text-center font-extrabold text-[#002F6C]">
                      {ev.eventType === 'dual'
                        ? ev.teamScoreUs != null && ev.teamScoreOpp != null
                          ? `${Number(ev.teamScoreUs) > Number(ev.teamScoreOpp) ? 'W' : 'L'}, ${
                              ev.teamScoreUs
                            }-${ev.teamScoreOpp}`
                          : '—'
                        : ev.tournamentFinish || '—'}
                    </td>
                    <td className="py-2.5 px-2 text-center font-bold">
                      {ev.evW}-{ev.evL}
                    </td>
                    <td className="py-2.5 px-2 text-center">{ev.evBonus}</td>
                    <td className="py-2.5 px-2 text-center">{ev.evTd}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* SIDEARM HTML MODAL */}
      {showHtmlModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full p-5 shadow-2xl space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-red-950">
                Sidearm Sports Statistics Table HTML ({scopeLabel})
              </h3>
              <button
                type="button"
                onClick={() => setShowHtmlModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="overflow-y-auto flex-1 border border-slate-200 rounded-lg p-4 bg-slate-50">
              <div dangerouslySetInnerHTML={{ __html: sidearmStatsHtml }} />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `gettysburg_stats_${scopeMode === 'season' ? selectedSeason : 'career'}.html`,
                    sidearmStatsHtml,
                    'text/html;charset=utf-8;'
                  )
                }
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                Download .HTML
              </button>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(sidearmStatsHtml);
                  onNotify?.('Copied Sidearm statistics HTML table to clipboard.');
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                Copy HTML to Clipboard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INDESIGN MEET NOTES — TAB-DELIMITED COPY EXPORT MODAL */}
      {showMeetNotesModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full p-5 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">
                  InDesign Meet Notes — Tab-Delimited Copy Export ({selectedSeason})
                </h3>
                <p className="text-xs text-slate-500">
                  Select a report tab below and copy clean tab-delimited text directly into Adobe
                  InDesign tables.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMeetNotesModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Object.entries(meetNotesReports).map(([key, cfg]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveMeetNotesReport(key)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-bold border transition cursor-pointer ${
                    activeMeetNotesReport === key
                      ? 'bg-red-900 text-white border-red-900'
                      : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {cfg.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-hidden flex flex-col">
              <textarea
                readOnly
                rows={18}
                value={meetNotesReports[activeMeetNotesReport]?.tsv || ''}
                className="w-full flex-1 font-mono text-xs bg-slate-900 text-amber-200 border border-slate-300 rounded-lg p-3.5 whitespace-pre overflow-auto"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `gettysburg_meet_notes_${selectedSeason}_${activeMeetNotesReport}.tsv`,
                    meetNotesReports[activeMeetNotesReport]?.tsv || '',
                    'text/plain;charset=utf-8;'
                  )
                }
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                Download .TSV
              </button>
              <button
                type="button"
                onClick={async () => {
                  const text = meetNotesReports[activeMeetNotesReport]?.tsv || '';
                  await navigator.clipboard.writeText(text);
                  onNotify?.(
                    `Copied "${meetNotesReports[activeMeetNotesReport]?.label}" TSV to clipboard.`
                  );
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                Copy Tab-Delimited Text
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 9. MASTER DATA & SCHEDULE SECTION
// ============================================================================
function MasterDataSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  allRoster,
  seasonComps,
  allCompetitions,
  eventSeries,
  masterSection,
  setMasterSection,
  onSaveWrestler,
  onCommitBulkRoster,
  onCarryOverReturners,
  onMergeAthletes,
  onDeleteWrestler,
  onSaveComp,
  onReorderComp,
  onCommitBulkSchedule,
  onMergeSeries,
  onDeleteComp,
  onSaveSeason,
  onNotify
}) {
  // 8-field individual wrestler form state
  const [name, setName] = useState('');
  const [classYear, setClassYear] = useState('Fr.');
  const [weight, setWeight] = useState('125');
  const [height, setHeight] = useState('');
  const [hometown, setHometown] = useState('');
  const [highSchool, setHighSchool] = useState('');
  const [major, setMajor] = useState('');
  const [pronunciation, setPronunciation] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [overrideLinkId, setOverrideLinkId] = useState('');

  const [bulkLines, setBulkLines] = useState('');
  const [pendingPasteQueue, setPendingPasteQueue] = useState(null);
  const [rosterSearch, setRosterSearch] = useState('');

  // Carry-Over & Merge Athlete Modals
  const [showCarryOverModal, setShowCarryOverModal] = useState(false);
  const [carryOverSourceSeason, setCarryOverSourceSeason] = useState('');
  const [carryOverSelectedIds, setCarryOverSelectedIds] = useState([]);
  const [carryOverBumpClass, setCarryOverBumpClass] = useState(true);

  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateId, setMergeDuplicateId] = useState('');

  // Schedule form state
  const [editingCompId, setEditingCompId] = useState('');
  const [compDate, setCompDate] = useState('');
  const [compName, setCompName] = useState('');
  const [eventType, setEventType] = useState('dual');
  const [locationType, setLocationType] = useState('home');
  const [venue, setVenue] = useState('');
  const [startingWeight, setStartingWeight] = useState('125');
  const [isConference, setIsConference] = useState(false);
  const [isPostseason, setIsPostseason] = useState(false);
  const [overrideSeriesId, setOverrideSeriesId] = useState('');

  // Bulk Schedule Paste state
  const [bulkScheduleLines, setBulkScheduleLines] = useState('');
  const [pendingScheduleQueue, setPendingScheduleQueue] = useState(null);

  // Merge Event Series modal state
  const [showSeriesMergeModal, setShowSeriesMergeModal] = useState(false);
  const [seriesPrimaryId, setSeriesPrimaryId] = useState('');
  const [seriesDuplicateId, setSeriesDuplicateId] = useState('');

  // Season ruleset form state
  const [newSeasonId, setNewSeasonId] = useState('');
  const [tdPoints, setTdPoints] = useState(3);

  const singleMatchPreview = useMemo(() => {
    if (!name.trim()) return null;
    return resolveAthleteIdentity(name, allRoster);
  }, [name, allRoster]);

  const singleSeriesPreview = useMemo(() => {
    if (!compName.trim()) return null;
    return resolveCanonicalEventSeries(compName, eventType, eventSeries);
  }, [compName, eventType, eventSeries]);

  const seriesUsageCounts = useMemo(() => {
    const counts = {};
    for (const c of allCompetitions) {
      if (c.canonicalEventId) {
        counts[c.canonicalEventId] = (counts[c.canonicalEventId] || 0) + 1;
      }
    }
    return counts;
  }, [allCompetitions]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return seasonRoster;
    return seasonRoster.filter(
      (w) =>
        String(w.name || '').toLowerCase().includes(q) ||
        String(w.displayWeight || '').includes(q) ||
        String(w.hometown || '').toLowerCase().includes(q) ||
        String(w.highSchool || '').toLowerCase().includes(q) ||
        String(w.major || '').toLowerCase().includes(q)
    );
  }, [seasonRoster, rosterSearch]);

  const availableCarryOverWrestlers = useMemo(() => {
    const src =
      carryOverSourceSeason ||
      seasons.find((s) => s.seasonId !== selectedSeason)?.seasonId ||
      '';
    if (!src) return [];
    return allRoster
      .filter(
        (w) =>
          Array.isArray(w.seasons) &&
          w.seasons.includes(src) &&
          !(w.seasons || []).includes(selectedSeason)
      )
      .sort((a, b) => Number(a.weight || 999) - Number(b.weight || 999));
  }, [allRoster, seasons, selectedSeason, carryOverSourceSeason]);

  function openCarryOverDialog() {
    const defaultSrc = seasons.find((s) => s.seasonId !== selectedSeason)?.seasonId || '';
    setCarryOverSourceSeason(defaultSrc);
    const eligible = allRoster
      .filter(
        (w) =>
          Array.isArray(w.seasons) &&
          w.seasons.includes(defaultSrc) &&
          !(w.seasons || []).includes(selectedSeason)
      )
      .map((w) => w.id);
    setCarryOverSelectedIds(eligible);
    setShowCarryOverModal(true);
  }

  function loadWrestlerIntoForm(w) {
    setName(w.name || '');
    setClassYear(w.displayClassYear || w.classYear || 'Fr.');
    setWeight(w.displayWeight || w.weight || '125');
    setHeight(w.height || '');
    setHometown(w.hometown || '');
    setHighSchool(w.highSchool || '');
    setMajor(w.major || '');
    setPronunciation(w.pronunciation || '');
    setAliasesInput((w.aliases || []).join(', '));
    setOverrideLinkId(w.id);
  }

  async function handleWrestlerSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    const resolved = overrideLinkId
      ? { athlete: allRoster.find((r) => r.id === overrideLinkId) }
      : resolveAthleteIdentity(name, allRoster);
    const existing = resolved?.athlete || null;
    const mergedSeasons = Array.from(new Set([...(existing?.seasons || []), selectedSeason]));
    const extraAliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await onSaveWrestler({
      ...(existing || {}),
      id: existing?.id || slugifyId('wrestler', name),
      name: existing?.name || name.trim(),
      classYear,
      weight,
      height: height.trim(),
      hometown: hometown.trim(),
      highSchool: highSchool.trim(),
      major: major.trim(),
      pronunciation: pronunciation.trim(),
      seasons: mergedSeasons,
      aliases: [...(existing?.aliases || []), ...extraAliases, name.trim()]
    });
    setName('');
    setHeight('');
    setHometown('');
    setHighSchool('');
    setMajor('');
    setPronunciation('');
    setAliasesInput('');
    setOverrideLinkId('');
  }

  async function handlePrepareBulkPaste() {
    const lines = String(bulkLines || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    if (!lines.length) return;

    const staged = [];
    lines.forEach((line, idx) => {
      const cols = line.includes('\t')
        ? line.split('\t')
        : line.includes('|')
        ? line.split('|')
        : line.split(',');

      const rawName = (cols[0] || '').trim();
      if (!rawName) return;

      if (
        idx === 0 &&
        /^(name|wrestler|athlete|full\s*name)$/i.test(rawName) &&
        /^(class|yr|year|wt|weight)/i.test((cols[1] || '').trim())
      ) {
        return;
      }

      const identity = resolveAthleteIdentity(rawName, allRoster);
      staged.push({
        key: `${idx}_${rawName}`,
        name: rawName,
        classYear: (cols[1] || '').trim(),
        weight: normalizeWeightValue(cols[2]),
        height: (cols[3] || '').trim(),
        hometown: (cols[4] || '').trim(),
        highSchool: (cols[5] || '').trim(),
        major: (cols[6] || '').trim(),
        pronunciation: (cols[7] || '').trim(),
        matchType: identity.matchType,
        matchedAthlete: identity.athlete,
        linkToAthleteId: identity.athlete?.id || ''
      });
    });

    if (!staged.length) return;
    const hasFuzzy = staged.some((r) => r.matchType === 'fuzzy');
    if (hasFuzzy) {
      setPendingPasteQueue(staged);
    } else {
      await onCommitBulkRoster(staged);
      setBulkLines('');
    }
  }

  function handleExportRoster(format) {
    if (!filteredRoster.length) return;
    const headers = [
      'Name',
      'Class',
      'Weight Class',
      'Height',
      'Hometown',
      'High School',
      'Major',
      'Pronunciation'
    ];
    const sep = format === 'csv' ? ',' : '\t';
    const enc = (v) =>
      format === 'csv' ? `"${String(v ?? '').replace(/"/g, '""')}"` : String(v ?? '');
    const rows = [
      headers.map(enc).join(sep),
      ...filteredRoster.map((w) =>
        [
          w.name,
          w.displayClassYear || '',
          w.displayWeight || '',
          w.height || '',
          w.hometown || '',
          w.highSchool || '',
          w.major || '',
          w.pronunciation || ''
        ]
          .map(enc)
          .join(sep)
      )
    ].join('\n');
    downloadTextFile(
      `gettysburg_wrestling_roster_${selectedSeason}.${format}`,
      rows,
      format === 'csv' ? 'text/csv;charset=utf-8;' : 'text/plain;charset=utf-8;'
    );
    onNotify?.(`Exported ${filteredRoster.length} wrestlers (${format.toUpperCase()}).`);
  }

  function loadCompIntoForm(c) {
    setEditingCompId(c.id || '');
    setCompDate(c.date || '');
    setCompName(c.name || '');
    setEventType(c.eventType || 'dual');
    setLocationType(c.locationType || 'home');
    setVenue(c.venue || '');
    setStartingWeight(c.startingWeight || '125');
    setIsConference(Boolean(c.isConference));
    setIsPostseason(Boolean(c.isPostseason));
    setOverrideSeriesId(c.canonicalEventId || '');
  }

  function resetCompForm() {
    setEditingCompId('');
    setCompDate('');
    setCompName('');
    setEventType('dual');
    setLocationType('home');
    setVenue('');
    setStartingWeight('125');
    setIsConference(false);
    setIsPostseason(false);
    setOverrideSeriesId('');
  }

  async function handleCompSubmit(e) {
    e.preventDefault();
    if (!compName.trim()) return;
    const existingComp = editingCompId
      ? seasonComps.find((c) => c.id === editingCompId) ||
        allCompetitions.find((c) => c.id === editingCompId) ||
        {}
      : {};
    await onSaveComp(
      {
        ...existingComp,
        ...(editingCompId ? { id: editingCompId } : {}),
        seasonId: selectedSeason,
        date: compDate,
        name: compName.trim(),
        eventType,
        locationType,
        venue: venue.trim(),
        startingWeight,
        isConference,
        isPostseason
      },
      overrideSeriesId || null
    );
    resetCompForm();
  }

  async function handlePrepareBulkSchedule() {
    const lines = String(bulkScheduleLines || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((l) => l.trim().length > 0);
    if (!lines.length) return;

    const staged = [];
    lines.forEach((line, idx) => {
      const cols = line.includes('\t')
        ? line.split('\t')
        : line.includes('|')
        ? line.split('|')
        : line.split(',');

      const col0 = (cols[0] || '').trim();
      const col1 = (cols[1] || '').trim();
      if (!col0 && !col1) return;

      if (
        idx === 0 &&
        /^(date|day)$/i.test(col0) &&
        /^(event|opponent|meet|title|name)/i.test(col1)
      ) {
        return;
      }

      const rawDate = col0;
      const rawEvent = col1 || col0;
      const rawType = (cols[2] || '').trim().toLowerCase();
      const rawSite = (cols[3] || '').trim().toLowerCase();
      const venueCol = (cols[4] || '').trim();
      const startWtCol = (cols[5] || '').trim();
      const ccCol = (cols[6] || '').trim().toLowerCase();
      const postCol = (cols[7] || '').trim().toLowerCase();

      let inferredType = 'dual';
      if (rawType.startsWith('tour') || rawType === 't') {
        inferredType = 'tournament';
      } else if (rawType.startsWith('dual') || rawType === 'd') {
        inferredType = 'dual';
      } else if (
        /(invitational|invite|open|classic|championship|championships|regional|regionals|ncaa|petrofes|quad|tri)/i.test(
          rawEvent
        )
      ) {
        inferredType = 'tournament';
      }

      let inferredSite = 'home';
      if (rawSite.startsWith('a') || /^at\s+/i.test(rawEvent)) inferredSite = 'away';
      else if (rawSite.startsWith('n') || inferredType === 'tournament') inferredSite = 'neutral';
      else if (rawSite.startsWith('h') || /^vs\.?\s+/i.test(rawEvent)) inferredSite = 'home';

      const isConf =
        ['y', 'yes', 'true', '1', 'cc', 'conf'].includes(ccCol) ||
        /centennial/i.test(rawEvent);
      const isPost =
        ['y', 'yes', 'true', '1', 'post'].includes(postCol) ||
        /(championship|regional|ncaa)/i.test(rawEvent);

      const resolvedSeries = resolveCanonicalEventSeries(rawEvent, inferredType, eventSeries);
      staged.push({
        key: `${idx}_${rawEvent}`,
        date: normalizeScheduleDate(rawDate, selectedSeason),
        name: rawEvent,
        eventType: inferredType,
        locationType: inferredSite,
        venue: venueCol,
        startingWeight: startWtCol ? normalizeWeightValue(startWtCol) : '125',
        isConference: isConf,
        isPostseason: isPost,
        matchType: resolvedSeries.matchType,
        matchedSeries: resolvedSeries.series,
        canonicalTitle: resolvedSeries.canonicalTitle,
        linkToSeriesId: resolvedSeries.series?.id || ''
      });
    });

    if (!staged.length) return;
    if (staged.some((r) => r.matchType === 'fuzzy')) {
      setPendingScheduleQueue(staged);
    } else {
      await onCommitBulkSchedule(staged);
      setBulkScheduleLines('');
    }
  }

  async function handleSeasonSubmit(e) {
    e.preventDefault();
    if (!newSeasonId.trim()) return;
    await onSaveSeason({
      seasonId: newSeasonId.trim(),
      label: newSeasonId.trim(),
      tdPoints: Number(tdPoints),
      weightClasses: WEIGHT_CLASSES,
      isActive: false
    });
    setNewSeasonId('');
  }

  return (
    <div className="space-y-5">
      {/* PILLAR TOOLBAR WITH SEASON SELECTOR + SUB-TABS */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'roster', label: `Season Roster (${seasonRoster.length})`, icon: Users },
            { id: 'schedule', label: `Schedule & Events (${seasonComps.length})`, icon: Calendar },
            { id: 'seasons', label: `Seasons & Rulesets (${seasons.length})`, icon: Flag }
          ].map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => setMasterSection(sub.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
                masterSection === sub.id
                  ? 'bg-red-900 text-white border-red-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {renderLucideIcon(sub.icon, 'h-4 w-4')}
              {sub.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase text-slate-500">Season:</span>
          <select
            value={selectedSeason}
            onChange={(e) => setSelectedSeason(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs sm:text-sm font-bold text-red-950"
          >
            {seasons.map((s) => (
              <option key={s.seasonId} value={s.seasonId}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ================================================================= */}
      {/* ROSTER SUB-SECTION                                                */}
      {/* ================================================================= */}
      {masterSection === 'roster' && (
        <>
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <strong className="text-slate-900">Cross-Season Identity Linking:</strong> Wrestlers
              keep one permanent career ID across seasons while tracking per-season weight &amp;
              class snapshots.
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={openCarryOverDialog}
                className="inline-flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
              >
                {renderLucideIcon(UserPlus, 'h-3.5 w-3.5 text-amber-700')}
                Carry Over Returners
              </button>
              <button
                type="button"
                onClick={() => {
                  setMergePrimaryId(allRoster[0]?.id || '');
                  setMergeDuplicateId(allRoster[1]?.id || '');
                  setShowMergeModal(true);
                }}
                disabled={allRoster.length < 2}
                className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
              >
                {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
                Merge Duplicate Athlete
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 space-y-4">
              {/* 8-Column Tab-Separated Excel/Sheets Bulk Paste */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    Paste Roster from Excel / Sheets
                  </h2>
                  <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded">
                    8-COL TSV
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Copy 8 columns directly from Excel/Sheets (automatically matches returning
                  wrestlers across seasons):
                </p>
                <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                  Name &rarr; Class &rarr; Wt &rarr; Ht &rarr; Hometown &rarr; High School &rarr;
                  Major &rarr; Pronunciation
                </div>
                <textarea
                  rows={5}
                  value={bulkLines}
                  onChange={(e) => setBulkLines(e.target.value)}
                  placeholder={
                    'Toby Eveleth\tJr.\t133\t5-7\tGettysburg, Pa.\tGettysburg Area\tHealth Sciences\tEV-uh-leth\nZach Owens\tSo.\t133\t5-8\tBaltimore, Md.\tMount Saint Joseph\tEconomics\tOH-enz'
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono whitespace-pre overflow-x-auto"
                />
                <button
                  type="button"
                  onClick={handlePrepareBulkPaste}
                  className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
                >
                  Import &amp; Link Rows to {selectedSeason}
                </button>
              </div>

              {/* Single Wrestler Add / Edit Form */}
              <form
                onSubmit={handleWrestlerSubmit}
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
              >
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Add / Edit Single Wrestler ({selectedSeason})
                </h3>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setOverrideLinkId('');
                    }}
                    placeholder="e.g., Toby Eveleth"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                  {singleMatchPreview && singleMatchPreview.athlete && (
                    <div className="mt-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] text-emerald-950 flex items-center justify-between gap-2">
                      <span>
                        {singleMatchPreview.matchType === 'exact'
                          ? 'Linked to existing athlete:'
                          : 'Possible returning athlete:'}{' '}
                        <strong>{singleMatchPreview.athlete.name}</strong> (
                        {(singleMatchPreview.athlete.seasons || []).join(', ')})
                      </span>
                      {singleMatchPreview.matchType === 'fuzzy' && (
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideLinkId(singleMatchPreview.athlete.id);
                            loadWrestlerIntoForm(singleMatchPreview.athlete);
                          }}
                          className="underline font-bold text-emerald-800 shrink-0 cursor-pointer"
                        >
                          Use Profile
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Class</label>
                    <select
                      value={classYear}
                      onChange={(e) => setClassYear(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                    >
                      {['Fr.', 'So.', 'Jr.', 'Sr.', 'Gr.'].map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Weight</label>
                    <select
                      value={weight}
                      onChange={(e) => setWeight(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                    >
                      {WEIGHT_CLASSES.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Height</label>
                    <input
                      type="text"
                      value={height}
                      onChange={(e) => setHeight(e.target.value)}
                      placeholder="5-9"
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Hometown</label>
                    <input
                      type="text"
                      value={hometown}
                      onChange={(e) => setHometown(e.target.value)}
                      placeholder="Gettysburg, Pa."
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      High School
                    </label>
                    <input
                      type="text"
                      value={highSchool}
                      onChange={(e) => setHighSchool(e.target.value)}
                      placeholder="Gettysburg Area"
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Major</label>
                    <input
                      type="text"
                      value={major}
                      onChange={(e) => setMajor(e.target.value)}
                      placeholder="Health Sciences"
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Pronunciation
                    </label>
                    <input
                      type="text"
                      value={pronunciation}
                      onChange={(e) => setPronunciation(e.target.value)}
                      placeholder="EV-uh-leth"
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Extra Track/Flo Aliases (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={aliasesInput}
                    onChange={(e) => setAliasesInput(e.target.value)}
                    placeholder="Optional spelling variants"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
                >
                  Save Wrestler
                </button>
              </form>
            </div>

            {/* 8-Field Roster Table + TXT/TSV/CSV Export Bar */}
            <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    {selectedSeason} Roster ({filteredRoster.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any row to edit &bull; Career Athletes in DB: {allRoster.length}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-44">
                    <input
                      type="text"
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      placeholder="Filter roster..."
                      className="w-full rounded-md border border-slate-300 pl-7 pr-2.5 py-1.5 text-xs"
                    />
                    <span className="absolute left-2 top-2 text-slate-400">
                      {renderLucideIcon(Search, 'h-3.5 w-3.5')}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleExportRoster('txt')}
                    className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  >
                    {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                    TXT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportRoster('tsv')}
                    className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  >
                    {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                    TSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportRoster('csv')}
                    className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  >
                    {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                    CSV
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 uppercase text-slate-500">
                      <th className="py-2 px-2 text-left">Name</th>
                      <th className="py-2 px-1.5 text-center">Class</th>
                      <th className="py-2 px-1.5 text-center">Wt</th>
                      <th className="py-2 px-1.5 text-center">Ht</th>
                      <th className="py-2 px-2 text-left">Hometown</th>
                      <th className="py-2 px-2 text-left">High School</th>
                      <th className="py-2 px-2 text-left">Major</th>
                      <th className="py-2 px-2 text-left">Pronunciation</th>
                      <th className="py-2 px-1.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRoster.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-6 text-center text-slate-500">
                          No wrestlers added for {selectedSeason} yet.
                        </td>
                      </tr>
                    ) : (
                      filteredRoster.map((w) => (
                        <tr
                          key={w.id}
                          onClick={() => loadWrestlerIntoForm(w)}
                          className="hover:bg-red-50/40 cursor-pointer"
                        >
                          <td className="py-2.5 px-2 font-bold text-slate-900 whitespace-nowrap">
                            {w.name}
                            {(w.seasons || []).length > 1 && (
                              <span
                                className="ml-1.5 text-[10px] font-bold bg-emerald-100 text-emerald-900 px-1.5 py-0.5 rounded"
                                title={`Seasons: ${w.seasons.join(', ')}`}
                              >
                                {w.seasons.length}Y
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-1.5 text-center text-slate-600">
                            {w.displayClassYear || '—'}
                          </td>
                          <td className="py-2.5 px-1.5 text-center font-extrabold text-red-900">
                            {w.displayWeight || '—'}
                          </td>
                          <td className="py-2.5 px-1.5 text-center text-slate-600 whitespace-nowrap">
                            {w.height || '—'}
                          </td>
                          <td className="py-2.5 px-2 text-slate-700">{w.hometown || '—'}</td>
                          <td className="py-2.5 px-2 text-slate-600">{w.highSchool || '—'}</td>
                          <td className="py-2.5 px-2 text-slate-600">{w.major || '—'}</td>
                          <td className="py-2.5 px-2 italic text-slate-500">
                            {w.pronunciation || '—'}
                          </td>
                          <td
                            className="py-2.5 px-1.5 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onDeleteWrestler(w.id)}
                              className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-semibold px-1.5 py-1 rounded hover:bg-red-50 cursor-pointer"
                            >
                              {renderLucideIcon(Trash2, 'h-3.5 w-3.5')}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ================================================================= */}
      {/* SCHEDULE SUB-SECTION                                              */}
      {/* ================================================================= */}
      {masterSection === 'schedule' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <strong className="text-slate-900">Canonical Event Series &amp; Opponents:</strong>{' '}
              Annual tournaments and dual opponents link automatically across seasons ({eventSeries.length}{' '}
              canonical series tracked).
            </div>
            <button
              type="button"
              onClick={() => {
                setSeriesPrimaryId(eventSeries[0]?.id || '');
                setSeriesDuplicateId(eventSeries[1]?.id || '');
                setShowSeriesMergeModal(true);
              }}
              disabled={eventSeries.length < 2}
              className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
            >
              {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
              Merge Event Series
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 space-y-4">
              {/* Mass Schedule Importer */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    Mass Schedule Importer
                  </h2>
                  <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded">
                    TSV / TAB
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Paste rows from Excel/Sheets (trailing columns optional — auto-infers Dual vs.
                  Tournament &amp; Canonical Event Series):
                </p>
                <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                  Date &rarr; Event / Opponent &rarr; Type &rarr; Site &rarr; Venue &rarr; Start Wt
                  &rarr; CC &rarr; Post
                </div>
                <textarea
                  rows={5}
                  value={bulkScheduleLines}
                  onChange={(e) => setBulkScheduleLines(e.target.value)}
                  placeholder={
                    '11/7/2026\tTonee Ellis Invitational\tTournament\tHome\tBream Gym\t\tNo\tNo\n11/14/2026\tvs. Johns Hopkins\tDual\tHome\tBream Gym\t125\tYes\tNo'
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono whitespace-pre overflow-x-auto"
                />
                <button
                  type="button"
                  onClick={handlePrepareBulkSchedule}
                  className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
                >
                  Import &amp; Link Schedule to {selectedSeason}
                </button>
              </div>

              {/* Single Event Form */}
              <form
                onSubmit={handleCompSubmit}
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {editingCompId
                      ? `Edit Scheduled Event (${selectedSeason})`
                      : `Add Single Event (${selectedSeason})`}
                  </h3>
                  {editingCompId && (
                    <button
                      type="button"
                      onClick={resetCompForm}
                      className="text-[11px] font-bold text-slate-500 hover:text-red-900 underline cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Event / Opponent Name *
                  </label>
                  <input
                    type="text"
                    value={compName}
                    onChange={(e) => {
                      setCompName(e.target.value);
                      setOverrideSeriesId('');
                    }}
                    placeholder="e.g., vs. Johns Hopkins or Centennial Championships"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                  {singleSeriesPreview && (
                    <div className="mt-1.5 rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 space-y-1">
                      <div>
                        Canonical Series:{' '}
                        <strong className="text-red-950">
                          {overrideSeriesId === '__new__'
                            ? `New Series: ${singleSeriesPreview.canonicalTitle}`
                            : overrideSeriesId
                            ? eventSeries.find((s) => s.id === overrideSeriesId)?.title
                            : singleSeriesPreview.series?.title ||
                              singleSeriesPreview.canonicalTitle}
                        </strong>
                      </div>
                      {eventSeries.length > 0 && (
                        <select
                          value={overrideSeriesId}
                          onChange={(e) => setOverrideSeriesId(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        >
                          <option value="">
                            Auto: {singleSeriesPreview.series?.title || singleSeriesPreview.canonicalTitle}
                          </option>
                          <option value="__new__">
                            + Create New Canonical Series: {singleSeriesPreview.canonicalTitle}
                          </option>
                          {eventSeries.map((s) => (
                            <option key={s.id} value={s.id}>
                              Link to: {s.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      value={compDate}
                      onChange={(e) => setCompDate(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Type</label>
                    <select
                      value={eventType}
                      onChange={(e) => setEventType(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    >
                      <option value="dual">Dual Meet</option>
                      <option value="tournament">Tournament</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Site</label>
                    <select
                      value={locationType}
                      onChange={(e) => setLocationType(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    >
                      <option value="home">Home</option>
                      <option value="away">Away</option>
                      <option value="neutral">Neutral</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Dual Starting Wt
                    </label>
                    <select
                      value={startingWeight}
                      onChange={(e) => setStartingWeight(e.target.value)}
                      disabled={eventType !== 'dual'}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:bg-slate-100"
                    >
                      {WEIGHT_CLASSES.map((w) => (
                        <option key={w} value={w}>
                          {w} lbs
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Venue</label>
                  <input
                    type="text"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    placeholder="e.g., Bream Gym / Gettysburg, Pa."
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>

                <div className="flex items-center gap-5 pt-1 text-xs font-semibold text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isConference}
                      onChange={(e) => setIsConference(e.target.checked)}
                    />
                    Centennial Conf.
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPostseason}
                      onChange={(e) => setIsPostseason(e.target.checked)}
                    />
                    Postseason
                  </label>
                </div>

                <button
                  type="submit"
                  className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
                >
                  {editingCompId ? 'Update Event' : `Add Event to ${selectedSeason}`}
                </button>
              </form>
            </div>

            <div className="lg:col-span-8 space-y-6">
              {/* Season Schedule Table */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    {selectedSeason} Schedule ({seasonComps.length} Events)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any row to edit date, site, or CC / Postseason flags
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 px-2 text-left">Date</th>
                        <th className="py-2 px-1.5 text-center">Order</th>
                        <th className="py-2 px-3 text-left">Event / Opponent</th>
                        <th className="py-2 px-3 text-left">Canonical Series</th>
                        <th className="py-2 px-2 text-center">Type</th>
                        <th className="py-2 px-2 text-center">Site</th>
                        <th className="py-2 px-2 text-center">Start</th>
                        <th className="py-2 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {seasonComps.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-slate-500">
                            No scheduled events for {selectedSeason} yet.
                          </td>
                        </tr>
                      ) : (
                        seasonComps.map((c) => {
                          const sameDayGroup = seasonComps.filter(
                            (item) => (item.date || '') === (c.date || '')
                          );
                          const posInDay = sameDayGroup.findIndex((item) => item.id === c.id);
                          const hasSameDayPeers = sameDayGroup.length > 1;
                          const isEditing = editingCompId === c.id;
                          return (
                            <tr
                              key={c.id}
                              onClick={() => loadCompIntoForm(c)}
                              className={
                                isEditing
                                  ? 'bg-amber-50/80 cursor-pointer'
                                  : 'hover:bg-red-50/40 cursor-pointer'
                              }
                            >
                              <td className="py-2.5 px-2 text-slate-600 whitespace-nowrap">
                                {c.date || 'TBD'}
                              </td>
                              <td
                                className="py-2.5 px-1.5 text-center whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {hasSameDayPeers ? (
                                  <div className="inline-flex items-center gap-1 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5">
                                    <span className="text-[11px] font-extrabold text-amber-950">
                                      #{posInDay + 1}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={posInDay === 0}
                                      onClick={() => onReorderComp?.(c.id, 'up')}
                                      title="Move earlier on this date"
                                      className="text-slate-700 hover:text-red-900 disabled:opacity-30 font-bold px-0.5 cursor-pointer"
                                    >
                                      ↑
                                    </button>
                                    <button
                                      type="button"
                                      disabled={posInDay === sameDayGroup.length - 1}
                                      onClick={() => onReorderComp?.(c.id, 'down')}
                                      title="Move later on this date"
                                      className="text-slate-700 hover:text-red-900 disabled:opacity-30 font-bold px-0.5 cursor-pointer"
                                    >
                                      ↓
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-bold text-slate-900">
                                {c.name}
                                {c.isConference && (
                                  <span className="ml-2 text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded">
                                    CC
                                  </span>
                                )}
                                {c.isPostseason && (
                                  <span className="ml-1.5 text-[10px] font-bold bg-red-100 text-red-900 px-1.5 py-0.5 rounded">
                                    POST
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600">
                                {c.canonicalEventTitle || '—'}
                              </td>
                              <td className="py-2.5 px-2 text-center text-slate-600">
                                {c.eventType === 'dual' ? 'Dual' : 'Tourney'}
                              </td>
                              <td className="py-2.5 px-2 text-center uppercase text-slate-600">
                                {c.locationType}
                              </td>
                              <td className="py-2.5 px-2 text-center font-semibold text-slate-700">
                                {c.eventType === 'dual' ? c.startingWeight : '—'}
                              </td>
                              <td
                                className="py-2.5 px-2 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingCompId === c.id) resetCompForm();
                                    onDeleteComp(c.id);
                                  }}
                                  className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-semibold px-2 py-1 rounded hover:bg-red-50 cursor-pointer"
                                >
                                  {renderLucideIcon(Trash2, 'h-3.5 w-3.5')}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Canonical Event Series Registry */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
                  Canonical Event Series &amp; Opponents Registry ({eventSeries.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 px-3 text-left">Canonical Title</th>
                        <th className="py-2 px-2 text-center">Category</th>
                        <th className="py-2 px-2 text-center">Seasons Logged</th>
                        <th className="py-2 px-3 text-left">Linked Aliases</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {eventSeries.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-4 text-center text-slate-500">
                            Series populate automatically as you add or import schedule events.
                          </td>
                        </tr>
                      ) : (
                        eventSeries.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-bold text-slate-900">{s.title}</td>
                            <td className="py-2 px-2 text-center text-slate-600">
                              {s.eventType === 'dual' ? 'Dual Opponent' : 'Tournament'}
                            </td>
                            <td className="py-2 px-2 text-center font-bold text-red-900">
                              {seriesUsageCounts[s.id] || 0}
                            </td>
                            <td className="py-2 px-3 text-slate-500">
                              {(s.aliases || []).join(', ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SEASONS & RULESETS SUB-SECTION                                    */}
      {/* ================================================================= */}
      {masterSection === 'seasons' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSeasonSubmit}
            className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
              Add Season / Era Ruleset
            </h2>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Season ID (e.g., 2024-25) *
              </label>
              <input
                type="text"
                value={newSeasonId}
                onChange={(e) => setNewSeasonId(e.target.value)}
                placeholder="2024-25"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Takedown Points
              </label>
              <select
                value={tdPoints}
                onChange={(e) => setTdPoints(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              >
                <option value={3}>3-Point Takedown (2023-24+)</option>
                <option value={2}>2-Point Takedown (Pre-2023)</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition cursor-pointer"
            >
              Save Season Ruleset
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 mb-4">
              Configured Seasons
            </h2>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 px-3 text-left">Season</th>
                  <th className="py-2 px-3 text-center">TD Value</th>
                  <th className="py-2 px-3 text-left">Weight Classes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {seasons.map((s) => (
                  <tr key={s.seasonId}>
                    <td className="py-2.5 px-3 font-bold text-slate-900">{s.label}</td>
                    <td className="py-2.5 px-3 text-center text-xs font-semibold">{s.tdPoints} pts</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">
                      {(s.weightClasses || WEIGHT_CLASSES).join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODALS: FUZZY ROSTER, FUZZY SCHEDULE, CARRY-OVER, MERGE           */}
      {/* ================================================================= */}
      {pendingPasteQueue && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">
                  Confirm Cross-Season Athlete Matches ({selectedSeason})
                </h3>
                <p className="text-xs text-slate-500">
                  Review probable returning athletes before saving to prevent duplicate career IDs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingPasteQueue(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="overflow-y-auto flex-1">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-2 px-2 text-left">Pasted Name</th>
                    <th className="py-2 px-2 text-center">Wt / Cl</th>
                    <th className="py-2 px-2 text-left">Identity Resolution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingPasteQueue.map((row, idx) => (
                    <tr key={row.key}>
                      <td className="py-2 px-2 font-bold text-slate-900">{row.name}</td>
                      <td className="py-2 px-2 text-center text-slate-600">
                        {row.weight} / {row.classYear || '—'}
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={row.linkToAthleteId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPendingPasteQueue((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, linkToAthleteId: val } : item
                              )
                            );
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                        >
                          <option value="">Create New Career Athlete ({row.name})</option>
                          {allRoster.map((a) => (
                            <option key={a.id} value={a.id}>
                              Link to {a.name} ({(a.seasons || []).join(', ')})
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setPendingPasteQueue(null)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onCommitBulkRoster(pendingPasteQueue);
                  setPendingPasteQueue(null);
                  setBulkLines('');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                {renderLucideIcon(Check, 'h-3.5 w-3.5')}
                Confirm &amp; Import Roster
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingScheduleQueue && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">
                  Confirm Canonical Event Series ({selectedSeason})
                </h3>
                <p className="text-xs text-slate-500">
                  Link recurring tournaments and dual opponents to existing career series.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingScheduleQueue(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="overflow-y-auto flex-1">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-2 px-2 text-left">Date</th>
                    <th className="py-2 px-2 text-left">Pasted Event</th>
                    <th className="py-2 px-2 text-left">Canonical Series</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingScheduleQueue.map((row, idx) => (
                    <tr key={row.key}>
                      <td className="py-2 px-2 text-slate-600">{row.date || 'TBD'}</td>
                      <td className="py-2 px-2 font-bold text-slate-900">{row.name}</td>
                      <td className="py-2 px-2">
                        <select
                          value={row.linkToSeriesId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPendingScheduleQueue((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, linkToSeriesId: val } : item
                              )
                            );
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                        >
                          <option value="">
                            Create New Series: {row.canonicalTitle || row.name}
                          </option>
                          {eventSeries.map((s) => {
                            const displayTitle =
                              s.title ||
                              (Array.isArray(s.aliases) && s.aliases[0]) ||
                              String(s.id || '')
                                .replace(/^series_/, '')
                                .replace(/_/g, ' ');
                            return (
                              <option key={s.id} value={s.id}>
                                Link to: {displayTitle}
                              </option>
                            );
                          })}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setPendingScheduleQueue(null)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const queueSnapshot = [...pendingScheduleQueue];
                  setPendingScheduleQueue(null);
                  setBulkScheduleLines('');
                  await onCommitBulkSchedule(queueSnapshot);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                {renderLucideIcon(Check, 'h-3.5 w-3.5')}
                Confirm &amp; Import Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {showCarryOverModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-xl w-full p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-red-950">
                Carry Over Returning Wrestlers to {selectedSeason}
              </h3>
              <button
                type="button"
                onClick={() => setShowCarryOverModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-700">From Season:</span>
                <select
                  value={carryOverSourceSeason}
                  onChange={(e) => {
                    const nextSrc = e.target.value;
                    setCarryOverSourceSeason(nextSrc);
                    const nextIds = allRoster
                      .filter(
                        (w) =>
                          Array.isArray(w.seasons) &&
                          w.seasons.includes(nextSrc) &&
                          !(w.seasons || []).includes(selectedSeason)
                      )
                      .map((w) => w.id);
                    setCarryOverSelectedIds(nextIds);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1 font-bold"
                >
                  {seasons
                    .filter((s) => s.seasonId !== selectedSeason)
                    .map((s) => (
                      <option key={s.seasonId} value={s.seasonId}>
                        {s.label}
                      </option>
                    ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={carryOverBumpClass}
                  onChange={(e) => setCarryOverBumpClass(e.target.checked)}
                />
                Advance Class Year (Fr. &rarr; So., etc.)
              </label>
            </div>

            <div className="overflow-y-auto flex-1 border border-slate-200 rounded-lg divide-y divide-slate-100">
              {availableCarryOverWrestlers.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No additional wrestlers available from {carryOverSourceSeason}.
                </div>
              ) : (
                availableCarryOverWrestlers.map((w) => {
                  const checked = carryOverSelectedIds.includes(w.id);
                  return (
                    <label
                      key={w.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCarryOverSelectedIds((prev) => [...prev, w.id]);
                            } else {
                              setCarryOverSelectedIds((prev) => prev.filter((id) => id !== w.id));
                            }
                          }}
                        />
                        <strong className="text-slate-900">{w.name}</strong>
                      </span>
                      <span className="text-slate-500">
                        {w.weight} lbs &bull; {w.classYear || '—'}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCarryOverModal(false)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!carryOverSelectedIds.length}
                onClick={async () => {
                  await onCarryOverReturners(carryOverSelectedIds, carryOverBumpClass);
                  setShowCarryOverModal(false);
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white cursor-pointer"
              >
                Carry Over {carryOverSelectedIds.length} Wrestlers
              </button>
            </div>
          </div>
        </div>
      )}

      {showMergeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-red-950">Merge Duplicate Athlete</h3>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Keep Primary Profile</label>
                <select
                  value={mergePrimaryId}
                  onChange={(e) => setMergePrimaryId(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2"
                >
                  {allRoster.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({(a.seasons || []).join(', ')})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Merge &amp; Remove Duplicate
                </label>
                <select
                  value={mergeDuplicateId}
                  onChange={(e) => setMergeDuplicateId(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2"
                >
                  {allRoster.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({(a.seasons || []).join(', ')})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!mergePrimaryId || !mergeDuplicateId || mergePrimaryId === mergeDuplicateId}
                onClick={async () => {
                  await onMergeAthletes(mergePrimaryId, mergeDuplicateId);
                  setShowMergeModal(false);
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white cursor-pointer"
              >
                Merge Profiles
              </button>
            </div>
          </div>
        </div>
      )}

      {showSeriesMergeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-red-950">Merge Event Series</h3>
              <button
                type="button"
                onClick={() => setShowSeriesMergeModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Keep Canonical Series</label>
                <select
                  value={seriesPrimaryId}
                  onChange={(e) => setSeriesPrimaryId(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2"
                >
                  {eventSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Merge Variant Series Into Primary
                </label>
                <select
                  value={seriesDuplicateId}
                  onChange={(e) => setSeriesDuplicateId(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2"
                >
                  {eventSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSeriesMergeModal(false)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !seriesPrimaryId || !seriesDuplicateId || seriesPrimaryId === seriesDuplicateId
                }
                onClick={async () => {
                  await onMergeSeries(seriesPrimaryId, seriesDuplicateId);
                  setShowSeriesMergeModal(false);
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white cursor-pointer"
              >
                Merge Series
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. PILLAR 2: MATCH & TOURNAMENT INGESTION (FLO CSV + TRACK DUAL SHEET)
// ============================================================================
function MatchIngestionSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonComps,
  allRoster,
  existingBouts,
  onSaveFloTournament,
  onEnrichTournamentTrack,
  onSaveTrackDual,
  onCommitHistoricalBulk,
  onToggleBoutExhibition,
  onUpdateBout,
  onDeleteBout,
  onRemoveDuplicates,
  onSaveComp,
  onUpdateAthletePlace,
  onGoToSchedule
}) {
  const [ingestMode, setIngestMode] = useState('dual');
  const [histRawText, setHistRawText] = useState('');
  const [histSaving, setHistSaving] = useState(false);
  const [editingBout, setEditingBout] = useState(null);
  const [editDurationInput, setEditDurationInput] = useState('');
  const [editingEvent, setEditingEvent] = useState(null);
  const [savingEventEdit, setSavingEventEdit] = useState(false);

  function openEditEvent(comp) {
    if (!comp) return;
    setEditingEvent({
      ...comp,
      name: comp.name || '',
      date: comp.date || '',
      eventType: comp.eventType || 'dual',
      isConference: Boolean(comp.isConference),
      isPostseason: Boolean(comp.isPostseason),
      teamScoreUs: comp.teamScoreUs != null ? String(comp.teamScoreUs) : '',
      teamScoreOpp: comp.teamScoreOpp != null ? String(comp.teamScoreOpp) : '',
      teamDeductionUs: comp.teamDeductionUs != null ? String(comp.teamDeductionUs) : '0',
      teamDeductionOpp: comp.teamDeductionOpp != null ? String(comp.teamDeductionOpp) : '0',
      teamDeductionNote: comp.teamDeductionNote || '',
      tournamentFinish: comp.tournamentFinish || '',
      tournamentTeamPts: comp.tournamentTeamPts != null ? String(comp.tournamentTeamPts) : ''
    });
  }

  async function handleSaveEditedEvent(e) {
    e.preventDefault();
    if (!editingEvent || !onSaveComp) return;
    setSavingEventEdit(true);
    try {
      const nextPayload = {
        ...editingEvent,
        date: editingEvent.date || '',
        eventType: editingEvent.eventType === 'tournament' ? 'tournament' : 'dual',
        isConference: Boolean(editingEvent.isConference),
        isPostseason: Boolean(editingEvent.isPostseason),
        teamScoreUs:
          editingEvent.teamScoreUs === '' || editingEvent.teamScoreUs == null
            ? null
            : Number(editingEvent.teamScoreUs),
        teamScoreOpp:
          editingEvent.teamScoreOpp === '' || editingEvent.teamScoreOpp == null
            ? null
            : Number(editingEvent.teamScoreOpp),
        teamDeductionUs: Number(editingEvent.teamDeductionUs) || 0,
        teamDeductionOpp: Number(editingEvent.teamDeductionOpp) || 0,
        teamDeductionNote: String(editingEvent.teamDeductionNote || '').trim(),
        tournamentFinish: String(editingEvent.tournamentFinish || '').trim(),
        tournamentTeamPts:
          editingEvent.tournamentTeamPts === '' || editingEvent.tournamentTeamPts == null
            ? null
            : Number(editingEvent.tournamentTeamPts)
      };
      await onSaveComp(nextPayload);
      if (editingEvent.id === activeComp?.id) {
        setTourneyFinish(nextPayload.tournamentFinish);
        setTourneyTeamPts(
          nextPayload.tournamentTeamPts != null ? String(nextPayload.tournamentTeamPts) : ''
        );
      }
      setEditingEvent(null);
    } finally {
      setSavingEventEdit(false);
    }
  }

  function openEditBout(b) {
    setEditingBout({
      ...b,
      td: b.td || 0,
      rv: b.rv || 0,
      esc: b.esc || 0,
      nf: b.nf || 0
    });
    setEditDurationInput(formatDuration(b.durationSec) || '');
  }

  async function handleSaveEditedBout(e) {
    e.preventDefault();
    if (!editingBout || !onUpdateBout) return;
    const durationSec = editDurationInput.trim() ? parseTimeToSec(editDurationInput.trim()) : null;
    await onUpdateBout({
      ...editingBout,
      durationSec
    });
    setEditingBout(null);
    setEditDurationInput('');
  }

  const duals = useMemo(
    () => seasonComps.filter((c) => c.eventType === 'dual'),
    [seasonComps]
  );
  const tournaments = useMemo(
    () => seasonComps.filter((c) => c.eventType === 'tournament'),
    [seasonComps]
  );

  // --- Track Dual Print Score Sheet State ---
  const [selectedDualId, setSelectedDualId] = useState('');
  const [dualRawText, setDualRawText] = useState('');
  const [gettysburgSide, setGettysburgSide] = useState('auto');
  const [manualDedUs, setManualDedUs] = useState(0);
  const [manualDedOpp, setManualDedOpp] = useState(0);
  const [manualDedNote, setManualDedNote] = useState('Unsportsmanlike conduct');
  const [manualTbOverride, setManualTbOverride] = useState('auto');
  const [savingDual, setSavingDual] = useState(false);

  const activeDual = useMemo(
    () => duals.find((d) => d.id === selectedDualId) || duals[0] || null,
    [duals, selectedDualId]
  );

  const parsedDualPreview = useMemo(() => {
    if (!dualRawText.trim()) return null;
    try {
      const trimmed = dualRawText.trim();
      const hasTrackSheetHeaders =
        /(?:^|\n)\s*Wrestlers\s*(?:\n|$)/i.test(trimmed) ||
        /(?:^|\n)\s*Period 1\s*(?:\n|$)/i.test(trimmed);
      const looksLikePlainBoxScore =
        !hasTrackSheetHeaders &&
        /(?:^|\n)[ \t]*\*?(?:125|133|141|149|157|165|174|184|197|285)(?:[ \t]*[:\-–\.][ \t]*|[ \t]+)\S+/.test(
          trimmed
        );
      if (looksLikePlainBoxScore) {
        return parsePlainTextDualBoxScore(dualRawText, {
          allRoster,
          opponentNameHint: activeDual?.name || ''
        });
      }
      return parseTrackDualScoreSheet(dualRawText, {
        allRoster,
        gettysburgSide
      });
    } catch (err) {
      return { error: err?.message || 'Unable to parse Dual Score Sheet / Box Score.' };
    }
  }, [dualRawText, allRoster, gettysburgSide, activeDual]);

  useEffect(() => {
    if (parsedDualPreview && !parsedDualPreview.error) {
      setManualDedUs(parsedDualPreview.teamDeductionUs || 0);
      setManualDedOpp(parsedDualPreview.teamDeductionOpp || 0);
      setManualTbOverride('auto');
      if (parsedDualPreview.teamDeductionNote) {
        setManualDedNote(parsedDualPreview.teamDeductionNote);
      }
    }
  }, [parsedDualPreview]);

  const rawAdjustedTeamScoreUs = useMemo(() => {
    if (!parsedDualPreview || parsedDualPreview.error) return 0;
    const rawBoutSum = parsedDualPreview.bouts
      .filter((b) => !b.isExhibition)
      .reduce((acc, b) => acc + Number(b.teamPtsFor || 0), 0);
    return Math.max(0, rawBoutSum - (Number(manualDedUs) || 0));
  }, [parsedDualPreview, manualDedUs]);

  const rawAdjustedTeamScoreOpp = useMemo(() => {
    if (!parsedDualPreview || parsedDualPreview.error) return 0;
    const rawBoutSum = parsedDualPreview.bouts
      .filter((b) => !b.isExhibition)
      .reduce((acc, b) => acc + Number(b.teamPtsAgainst || 0), 0);
    return Math.max(0, rawBoutSum - (Number(manualDedOpp) || 0));
  }, [parsedDualPreview, manualDedOpp]);

  const tiebreakerEvaluation = useMemo(() => {
    if (!parsedDualPreview || parsedDualPreview.error) return null;
    if (rawAdjustedTeamScoreUs !== rawAdjustedTeamScoreOpp) return null;
    const oppLabel =
      activeDual?.name?.replace(/^(vs\.?|at|@)\s+/i, '').trim() ||
      parsedDualPreview.opponentCode ||
      'Opponent';
    const autoEval = evaluateNcaaDualTiebreaker(parsedDualPreview.bouts, oppLabel, {
      dedUs: manualDedUs,
      dedOpp: manualDedOpp
    });
    const resolvedWinner =
      manualTbOverride === 'us' || manualTbOverride === 'opp'
        ? manualTbOverride
        : autoEval.winner;
    return {
      ...autoEval,
      winner: resolvedWinner,
      summaryText: `${autoEval.criterionLabel} — ${autoEval.detail}`
    };
  }, [
    parsedDualPreview,
    rawAdjustedTeamScoreUs,
    rawAdjustedTeamScoreOpp,
    activeDual,
    manualDedUs,
    manualDedOpp,
    manualTbOverride
  ]);

  const effectiveTeamScoreUs =
    rawAdjustedTeamScoreUs + (tiebreakerEvaluation?.winner === 'us' ? 1 : 0);
  const effectiveTeamScoreOpp =
    rawAdjustedTeamScoreOpp + (tiebreakerEvaluation?.winner === 'opp' ? 1 : 0);

  async function handleCommitDualSheet() {
    if (!activeDual || !parsedDualPreview || parsedDualPreview.error || !parsedDualPreview.bouts.length) {
      return;
    }
    setSavingDual(true);
    try {
      await onSaveTrackDual({
        competition: activeDual,
        parsedBouts: parsedDualPreview.bouts,
        teamScoreUs: effectiveTeamScoreUs,
        teamScoreOpp: effectiveTeamScoreOpp,
        teamDeductionUs: Number(manualDedUs) || 0,
        teamDeductionOpp: Number(manualDedOpp) || 0,
        teamDeductionNote:
          (Number(manualDedUs) || 0) > 0 || (Number(manualDedOpp) || 0) > 0
            ? manualDedNote
            : '',
        tiebreakerWinner: tiebreakerEvaluation?.winner || '',
        tiebreakerCriterion: tiebreakerEvaluation?.summaryText || ''
      });
    } finally {
      setSavingDual(false);
    }
  }

  // --- FloWrestling Tournament CSV State ---
  const [selectedCompId, setSelectedCompId] = useState('');
  const [targetSchool, setTargetSchool] = useState('Gettysburg');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [tourneyFinish, setTourneyFinish] = useState('');
  const [tourneyTeamPts, setTourneyTeamPts] = useState('');
  const [parseError, setParseError] = useState('');
  const [saving, setSaving] = useState(false);

  // --- TrackWrestling Tournament Score Sheet Enrichment State ---
  const [trackTourneyRawText, setTrackTourneyRawText] = useState('');
  const [manualPairOverrides, setManualPairOverrides] = useState({});
  const [enrichingTrack, setEnrichingTrack] = useState(false);

  const activeComp = useMemo(
    () => tournaments.find((t) => t.id === selectedCompId) || tournaments[0] || null,
    [tournaments, selectedCompId]
  );

  useEffect(() => {
    if (activeComp) {
      setTourneyFinish(activeComp.tournamentFinish || '');
      setTourneyTeamPts(
        activeComp.tournamentTeamPts != null ? String(activeComp.tournamentTeamPts) : ''
      );
      setTrackTourneyRawText('');
      setManualPairOverrides({});
    }
  }, [activeComp?.id]);

  const savedEventBouts = useMemo(() => {
    const targetId = ingestMode === 'dual' ? activeDual?.id : activeComp?.id;
    if (!targetId) return [];
    return existingBouts.filter((b) => b.competitionId === targetId);
  }, [existingBouts, ingestMode, activeDual, activeComp]);

  const parsedPreview = useMemo(() => {
    if (!csvRawText.trim()) return null;
    try {
      const trimmed = csvRawText.trim();
      const looksLikeTrackSummary =
        /(?:^|\n)\s*Team\s*:?/i.test(trimmed) ||
        /\)\s+(?:over|def\.?)\s+.+\([^()]+\)\s*\([^()]+\)/i.test(trimmed);
      if (looksLikeTrackSummary) {
        return parseTrackWrestlingTournamentSummary(csvRawText, {
          targetSchool,
          allRoster
        });
      }
      return parseFloWrestlingTournamentCsv(csvRawText, {
        targetSchool,
        allRoster
      });
    } catch (err) {
      return { error: err?.message || 'Unable to parse tournament bouts.' };
    }
  }, [csvRawText, targetSchool, allRoster]);

  function handleCsvFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setParseError('');
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCsvRawText(String(ev.target?.result || ''));
    };
    reader.readAsText(file);
  }

  async function handleCommitFloCsv() {
    if (!activeComp || !parsedPreview || parsedPreview.error || !parsedPreview.bouts.length) {
      return;
    }
    setSaving(true);
    setParseError('');
    try {
      await onSaveFloTournament({
        competition: activeComp,
        parsedBouts: parsedPreview.bouts,
        tournamentFinish: tourneyFinish.trim(),
        tournamentTeamPts: tourneyTeamPts
      });
    } catch (err) {
      setParseError(err?.message || 'Failed to save bouts.');
    } finally {
      setSaving(false);
    }
  }

  const parsedTrackTourneyPreview = useMemo(() => {
    if (!trackTourneyRawText.trim()) return null;
    try {
      const base = parseTrackTournamentScoreSheet(trackTourneyRawText, {
        allRoster,
        existingEventBouts: savedEventBouts
      });
      if (base.error) return base;

      const mergedEntries = base.gettysburgEntries.map((entry) => {
        const overrideId = manualPairOverrides[entry.entryIndex];
        if (!overrideId) return entry;
        if (overrideId === '__skip__') {
          return { ...entry, matchedBout: null, matchConfidence: 'skipped' };
        }
        const manualBout = savedEventBouts.find((b) => b.id === overrideId) || null;
        return {
          ...entry,
          matchedBout: manualBout,
          matchConfidence: manualBout ? 'manual' : 'unmatched'
        };
      });

      return {
        ...base,
        gettysburgEntries: mergedEntries,
        matchedCount: mergedEntries.filter((m) => m.matchedBout).length,
        unmatchedCount: mergedEntries.filter((m) => !m.matchedBout && m.matchConfidence !== 'skipped')
          .length
      };
    } catch (err) {
      return { error: err?.message || 'Unable to parse TrackWrestling Tournament Score Sheet.' };
    }
  }, [trackTourneyRawText, allRoster, savedEventBouts, manualPairOverrides]);

  async function handleCommitTrackTourneyEnrich() {
    if (
      !activeComp ||
      !parsedTrackTourneyPreview ||
      parsedTrackTourneyPreview.error ||
      !parsedTrackTourneyPreview.matchedCount
    ) {
      return;
    }
    setEnrichingTrack(true);
    try {
      await onEnrichTournamentTrack({
        competition: activeComp,
        matchedPairs: parsedTrackTourneyPreview.gettysburgEntries
      });
      setTrackTourneyRawText('');
      setManualPairOverrides({});
    } finally {
      setEnrichingTrack(false);
    }
  }

  const parsedHistPreview = useMemo(() => {
    if (!histRawText.trim()) return null;
    try {
      return parseHistoricalBoutsBulk(histRawText, {
        allRoster,
        defaultSeason: selectedSeason
      });
    } catch (err) {
      return { error: err?.message || 'Unable to parse historical spreadsheet.' };
    }
  }, [histRawText, allRoster, selectedSeason]);

  async function handleCommitHistorical() {
    if (!parsedHistPreview || parsedHistPreview.error || !parsedHistPreview.bouts.length) return;
    setHistSaving(true);
    try {
      await onCommitHistoricalBulk?.(parsedHistPreview);
      setHistRawText('');
    } finally {
      setHistSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* TOP BAR: INGESTION MODE TABS + SEASON SELECTOR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setIngestMode('dual')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
              ingestMode === 'dual'
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {renderLucideIcon(ClipboardList, 'h-4 w-4')}
            Dual Meet Score Sheet (TrackWrestling)
          </button>

          <button
            type="button"
            onClick={() => setIngestMode('tournament')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
              ingestMode === 'tournament'
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {renderLucideIcon(FileSpreadsheet, 'h-4 w-4')}
            Tournament (Flo CSV / Track Summary)
          </button>

          <button
            type="button"
            onClick={() => setIngestMode('historical')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
              ingestMode === 'historical'
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {renderLucideIcon(Database, 'h-4 w-4')}
            Historical Mass Import (CSV / TSV)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase text-slate-500">Season:</span>
          <select
            value={selectedSeason}
            onChange={(e) => setSelectedSeason(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs sm:text-sm font-bold text-red-950"
          >
            {seasons.map((s) => (
              <option key={s.seasonId} value={s.seasonId}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
          {/* EDIT EVENT / SCORE / TEAM FINISH MODAL */}
  {editingEvent && (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSaveEditedEvent}
        className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-red-950">
              {editingEvent.eventType === 'tournament'
                ? 'Edit Event / Team Finish'
                : 'Edit Event / Dual Score & Deductions'}
            </h3>
            <p className="text-xs text-slate-500">{editingEvent.name}</p>
          </div>
          <button
            type="button"
            onClick={() => setEditingEvent(null)}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            {renderLucideIcon(X, 'h-4 w-4')}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Date</label>
            <input
              type="date"
              value={editingEvent.date || ''}
              onChange={(e) => setEditingEvent({ ...editingEvent, date: e.target.value })}
              className="w-full border border-slate-300 rounded px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Event Type</label>
            <select
              value={editingEvent.eventType}
              onChange={(e) => setEditingEvent({ ...editingEvent, eventType: e.target.value })}
              className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
            >
              <option value="dual">Dual Meet</option>
              <option value="tournament">Tournament</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(editingEvent.isConference)}
              onChange={(e) =>
                setEditingEvent({ ...editingEvent, isConference: e.target.checked })
              }
              className="rounded border-slate-300 text-red-900"
            />
            Conference Event
          </label>
          <label className="inline-flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(editingEvent.isPostseason)}
              onChange={(e) =>
                setEditingEvent({ ...editingEvent, isPostseason: e.target.checked })
              }
              className="rounded border-slate-300 text-red-900"
            />
            Postseason Event
          </label>
        </div>

        {editingEvent.eventType === 'dual' ? (
          <div className="space-y-3 border-t border-slate-200 pt-3">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Gettysburg Team Score
                </label>
                <input
                  type="number"
                  step="any"
                  value={editingEvent.teamScoreUs}
                  onChange={(e) =>
                    setEditingEvent({ ...editingEvent, teamScoreUs: e.target.value })
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Opponent Team Score</label>
                <input
                  type="number"
                  step="any"
                  value={editingEvent.teamScoreOpp}
                  onChange={(e) =>
                    setEditingEvent({ ...editingEvent, teamScoreOpp: e.target.value })
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Gettysburg Deduction (pts)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={editingEvent.teamDeductionUs}
                  onChange={(e) =>
                    setEditingEvent({ ...editingEvent, teamDeductionUs: e.target.value })
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Opponent Deduction (pts)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={editingEvent.teamDeductionOpp}
                  onChange={(e) =>
                    setEditingEvent({ ...editingEvent, teamDeductionOpp: e.target.value })
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>
            <div className="text-xs">
              <label className="block font-bold text-slate-700 mb-1">Deduction Notes</label>
              <input
                type="text"
                placeholder="e.g., Unsportsmanlike conduct (157 lbs)"
                value={editingEvent.teamDeductionNote || ''}
                onChange={(e) =>
                  setEditingEvent({ ...editingEvent, teamDeductionNote: e.target.value })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 text-xs border-t border-slate-200 pt-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Tournament Finish</label>
              <input
                type="text"
                placeholder="e.g., 3rd of 14"
                value={editingEvent.tournamentFinish || ''}
                onChange={(e) =>
                  setEditingEvent({ ...editingEvent, tournamentFinish: e.target.value })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Tournament Team Points</label>
              <input
                type="number"
                step="0.5"
                placeholder="e.g., 104.5"
                value={editingEvent.tournamentTeamPts}
                onChange={(e) =>
                  setEditingEvent({ ...editingEvent, tournamentTeamPts: e.target.value })
                }
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={() => setEditingEvent(null)}
            className="px-3 py-1.5 rounded border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={savingEventEdit}
            className="px-4 py-1.5 rounded bg-red-900 hover:bg-red-950 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
          >
            {savingEventEdit ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  )}
          {/* EDIT SAVED BOUT MODAL */}
  {editingBout && (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSaveEditedBout}
        className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-red-950">Edit Saved Bout</h3>
            <p className="text-xs text-slate-500">
              {editingBout.competitionName} &bull;{' '}
              {editingBout.eventType === 'dual' ? 'Dual Meet' : 'Tournament'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditingBout(null)}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            {renderLucideIcon(X, 'h-4 w-4')}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Weight</label>
            <select
              value={editingBout.weight}
              onChange={(e) => setEditingBout({ ...editingBout, weight: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-bold"
            >
              {WEIGHT_CLASSES.map((w) => (
                <option key={w} value={w}>
                  {w} lbs
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Result</label>
            <select
              value={editingBout.result}
              onChange={(e) => setEditingBout({ ...editingBout, result: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-bold"
            >
              <option value="W">W</option>
              <option value="L">L</option>
              <option value="BYE">BYE</option>
            </select>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Method</label>
            <select
              value={editingBout.method}
              onChange={(e) => setEditingBout({ ...editingBout, method: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-bold"
            >
              {['DEC', 'MD', 'TF', 'FALL', 'FOR', 'M-FOR', 'DEF', 'INJ', 'DQ', 'BYE'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Gettysburg Wrestler</label>
            <input
              type="text"
              value={editingBout.wrestlerName || ''}
              onChange={(e) => setEditingBout({ ...editingBout, wrestlerName: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Opponent Name</label>
            <input
              type="text"
              value={editingBout.opponentName || ''}
              onChange={(e) => setEditingBout({ ...editingBout, opponentName: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Opponent School</label>
            <input
              type="text"
              value={editingBout.opponentSchool || ''}
              onChange={(e) => setEditingBout({ ...editingBout, opponentSchool: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Round</label>
            <input
              type="text"
              value={editingBout.round || ''}
              onChange={(e) => setEditingBout({ ...editingBout, round: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Score Detail</label>
            <input
              type="text"
              value={editingBout.scoreDetail || ''}
              onChange={(e) => setEditingBout({ ...editingBout, scoreDetail: e.target.value })}
              placeholder="e.g., DEC 6-2 or FALL 1:45"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Time (m:ss)</label>
            <input
              type="text"
              value={editDurationInput}
              onChange={(e) => setEditDurationInput(e.target.value)}
              placeholder="e.g., 2:34"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 text-xs">
          {[
            { key: 'td', label: 'TD' },
            { key: 'rv', label: 'Rev' },
            { key: 'esc', label: 'Esc' },
            { key: 'nf', label: 'NF' }
          ].map((stat) => (
            <div key={stat.key}>
              <label className="block font-bold text-slate-700 mb-1">{stat.label}</label>
              <input
                type="number"
                min={0}
                value={editingBout[stat.key] ?? 0}
                onChange={(e) =>
                  setEditingBout({
                    ...editingBout,
                    [stat.key]: Math.max(0, Number(e.target.value) || 0)
                  })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 text-center font-bold"
              />
            </div>
          ))}
        </div>

        {editingBout.eventType === 'dual' && (
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(editingBout.isExhibition)}
              onChange={(e) =>
                setEditingBout({ ...editingBout, isExhibition: e.target.checked })
              }
            />
            Extra / Exhibition (*) Match (0 team points)
          </label>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={() => setEditingBout(null)}
            className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
          >
            Save Changes
          </button>
        </div>
      </form>
    </div>
  )}
      </div>

      {/* ================================================================= */}
      {/* MODE 1: TRACKWRESTLING DUAL PRINT SCORE SHEET                     */}
      {/* ================================================================= */}
      {ingestMode === 'historical' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                Historical Results Mass Importer
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Paste directly from Excel/Google Sheets or upload a CSV/TSV file matching your
                historical format:
              </p>
            </div>
            <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
              Date &rarr; Opponent &rarr; Wrestler &rarr; Wt Class &rarr; Event &rarr; W/L &rarr;
              Dec &rarr; Sc For &rarr; Sc Ag &rarr; Min &rarr; Sec
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Upload .CSV / .TSV File
              </label>
              <input
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = (ev) => setHistRawText(String(ev.target?.result || ''));
                  reader.readAsText(file);
                }}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-bold file:bg-red-900 file:text-white hover:file:bg-red-800 cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Or Paste Rows Here
              </label>
              <textarea
                rows={10}
                value={histRawText}
                onChange={(e) => setHistRawText(e.target.value)}
                placeholder={
                  'Date\tOpponent\tWrestler\tWt Class\tEvent\tW/L\tDec\tSc For\tSc Ag\tMin\tSec\n2011-11-05\tMonarch Invitational\tAbe Evans\t125\tTourn\tW\tFall\t\t\t1\t39\n2011-11-09\tScranton\tAbe Evans\t125\tDual\tW\tFall\t\t\t1\t47'
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-[11px] font-mono whitespace-pre overflow-x-auto"
              />
            </div>
            {parsedHistPreview?.error && (
              <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-md p-2.5 text-xs">
                {parsedHistPreview.error}
              </div>
            )}
            <button
              type="button"
              disabled={
                histSaving ||
                !parsedHistPreview ||
                Boolean(parsedHistPreview.error) ||
                !parsedHistPreview.bouts.length
              }
              onClick={handleCommitHistorical}
              className="w-full bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
            >
              {histSaving
                ? 'Importing to Firestore (Chunked Batches)...'
                : `Import ${parsedHistPreview?.bouts?.length || 0} Bouts Across ${
                    parsedHistPreview?.events?.length || 0
                  } Events`}
            </button>
          </div>

          <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            {parsedHistPreview && !parsedHistPreview.error ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-red-900">
                      Preview: {parsedHistPreview.bouts.length} Bouts &bull;{' '}
                      {parsedHistPreview.events.length} Events
                    </h3>
                    <p className="text-xs text-slate-500">
                      Seasons: {parsedHistPreview.seasons.join(', ')} &bull;{' '}
                      {parsedHistPreview.wrestlerCount} Wrestlers Detected
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-96">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500 sticky top-0 bg-white">
                        <th className="py-2 px-2 text-left">Season</th>
                        <th className="py-2 px-2 text-left">Date</th>
                        <th className="py-2 px-2 text-left">Event / Opponent</th>
                        <th className="py-2 px-2 text-center">Type</th>
                        <th className="py-2 px-2 text-center">Bouts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedHistPreview.events.map((ev) => (
                        <tr key={ev.key} className="hover:bg-slate-50">
                          <td className="py-1.5 px-2 font-mono text-slate-600">{ev.seasonId}</td>
                          <td className="py-1.5 px-2 text-slate-600 whitespace-nowrap">{ev.date}</td>
                          <td className="py-1.5 px-2 font-bold text-slate-900">{ev.name}</td>
                          <td className="py-1.5 px-2 text-center">
                            {ev.eventType === 'dual' ? 'Dual' : 'Tourn'}
                          </td>
                          <td className="py-1.5 px-2 text-center font-bold text-red-900">
                            {ev.boutCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center text-xs text-slate-500">
                Upload or paste your historical spreadsheet on the left to preview detected
                seasons, events, and bout counts before committing.
              </div>
            )}
          </div>
        </div>
      ) : ingestMode === 'dual' ? (
        duals.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-3">
            <div className="flex items-center gap-2 text-red-900 font-bold text-sm">
              {renderLucideIcon(AlertTriangle, 'h-4 w-4 text-amber-600')}
              No Dual Meets Found on {selectedSeason} Schedule
            </div>
            <p className="text-xs text-slate-600">
              Add at least one Dual Meet on your {selectedSeason} schedule first so TrackWrestling
              Print Score Sheet bouts bind to a scheduled dual.
            </p>
            <button
              type="button"
              onClick={onGoToSchedule}
              className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
            >
              Open Schedule Manager
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                Paste TrackWrestling Dual Score Sheet
              </h2>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Target Dual Meet ({selectedSeason})
                </label>
                <select
                  value={activeDual?.id || ''}
                  onChange={(e) => setSelectedDualId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                >
                  {duals.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.date ? `${d.date} — ` : ''}
                      {d.name}
                      {d.teamScoreUs != null && d.teamScoreOpp != null
                        ? ` (${d.teamScoreUs}-${d.teamScoreOpp})`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Gettysburg Column Position
                </label>
                <select
                  value={gettysburgSide}
                  onChange={(e) => setGettysburgSide(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="auto">Auto-Detect (GETT Header / Roster Match)</option>
                  <option value="left">Top / Left Wrestler Column (GETT First)</option>
                  <option value="right">Bottom / Right Wrestler Column (GETT Second)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Paste Print Score Sheet or Box Score Lines
                </label>
                <textarea
                  rows={10}
                  value={dualRawText}
                  onChange={(e) => setDualRawText(e.target.value)}
                  placeholder={
                    'Option A — TrackWrestling Print Score Sheet\nOption B — Plain-Text Dual Box Score:\n125: Noah Hinkel (GC) dec. Joe Smith (OPP), 6-2\n133: Justin Richey (GC) pinned Mike Jones (OPP), 2:34\n*141: Exhibition Bout (GC) maj. dec. Opponent (OPP), 12-3'
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-[11px] font-mono whitespace-pre overflow-x-auto"
                />
              </div>

              {parsedDualPreview?.error && (
                <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-md p-2.5 text-xs">
                  {parsedDualPreview.error}
                </div>
              )}

              {parsedDualPreview && !parsedDualPreview.error && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2 text-xs">
                  <div className="font-bold text-slate-800">
                    Team Point Deductions (Unsportsmanlike / Bench)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                        GC Deducted Pts
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={manualDedUs}
                        onChange={(e) => setManualDedUs(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                        {parsedDualPreview.opponentCode || 'OPP'} Deducted Pts
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={manualDedOpp}
                        onChange={(e) => setManualDedOpp(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                      />
                    </div>
                  </div>
                  {(manualDedUs > 0 || manualDedOpp > 0) && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                        Deduction Reason
                      </label>
                      <input
                        type="text"
                        value={manualDedNote}
                        onChange={(e) => setManualDedNote(e.target.value)}
                        placeholder="e.g., Unsportsmanlike conduct"
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

              {tiebreakerEvaluation && (
                <div className="bg-blue-50 border border-blue-300 rounded-md p-3 space-y-2 text-xs text-blue-950">
                  <div className="font-extrabold">
                    NCAA Dual Tiebreaker Triggered ({rawAdjustedTeamScoreUs}-
                    {rawAdjustedTeamScoreOpp} Tie)
                  </div>
                  <div className="text-[11px] font-semibold">
                    {tiebreakerEvaluation.summaryText} (+1 team point)
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-blue-900 mb-0.5">
                      Tiebreaker Winner Override
                    </label>
                    <select
                      value={manualTbOverride}
                      onChange={(e) => setManualTbOverride(e.target.value)}
                      className="w-full rounded border border-blue-300 bg-white px-2 py-1 text-xs font-bold"
                    >
                      <option value="auto">
                        Auto ({tiebreakerEvaluation.winner === 'us' ? 'Gettysburg +1' : `${parsedDualPreview.opponentCode} +1`})
                      </option>
                      <option value="us">Award Tiebreaker (+1) to Gettysburg</option>
                      <option value="opp">
                        Award Tiebreaker (+1) to {parsedDualPreview.opponentCode}
                      </option>
                    </select>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={
                  savingDual ||
                  !parsedDualPreview ||
                  Boolean(parsedDualPreview.error) ||
                  !parsedDualPreview.bouts.length
                }
                onClick={handleCommitDualSheet}
                className="w-full bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
              >
                {savingDual
                  ? 'Saving Dual Bouts...'
                  : `Save ${parsedDualPreview?.bouts?.length || 0} Bouts (${effectiveTeamScoreUs}-${effectiveTeamScoreOpp}) to Firestore`}
              </button>
            </div>

            <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
              {parsedDualPreview && !parsedDualPreview.error ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                    <div>
                      <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                        Parsed Dual Box Score &amp; Telemetry Preview
                      </h2>
                      <p className="text-xs text-slate-500">
                        {parsedDualPreview.standardCount} Varsity Bouts &bull;{' '}
                        {parsedDualPreview.exhibitionCount} Extra / Exhibition (*) Bouts
                      </p>
                    </div>
                    <div className="bg-red-950 text-white px-4 py-2 rounded-lg border-b-2 border-amber-500 text-right">
                      <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold">
                        Dual Team Score
                      </div>
                      <div className="text-base font-black">
                        GETT {effectiveTeamScoreUs} &ndash;{' '}
                        {parsedDualPreview.opponentCode} {effectiveTeamScoreOpp}
                      </div>
                      {(manualDedUs > 0 || manualDedOpp > 0) && (
                        <div className="text-[10px] text-amber-200">
                          Includes -{manualDedUs} GC / -{manualDedOpp}{' '}
                          {parsedDualPreview.opponentCode} ({manualDedNote})
                        </div>
                      )}
                      {tiebreakerEvaluation && (
                        <div className="text-[10px] text-sky-200">
                          NCAA Tiebreaker {tiebreakerEvaluation.criterionCode} (+1{' '}
                          {tiebreakerEvaluation.winner === 'us'
                            ? 'GETT'
                            : parsedDualPreview.opponentCode}
                          )
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 uppercase text-slate-500">
                          <th className="py-2 px-2 text-center">Wt</th>
                          <th className="py-2 px-3 text-left">Gettysburg</th>
                          <th className="py-2 px-3 text-left">Opponent</th>
                          <th className="py-2 px-2 text-center">Res</th>
                          <th className="py-2 px-3 text-left">Score / Method</th>
                          <th className="py-2 px-2 text-center">TD</th>
                          <th className="py-2 px-2 text-center">R</th>
                          <th className="py-2 px-2 text-center">E</th>
                          <th className="py-2 px-2 text-center">NF</th>
                          <th className="py-2 px-2 text-center">Team</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedDualPreview.bouts.map((b, idx) => (
                          <tr
                            key={idx}
                            className={
                              b.isExhibition
                                ? 'bg-amber-50/60 hover:bg-amber-50'
                                : 'hover:bg-slate-50'
                            }
                          >
                            <td className="py-2 px-2 text-center font-extrabold text-red-900 whitespace-nowrap">
                              {b.isExhibition ? `*${b.weight}` : b.weight}
                            </td>
                            <td className="py-2 px-3 font-bold text-slate-900">
                              <span>{b.wrestlerName}</span>
                              {b.isExhibition && (
                                <span className="ml-1.5 text-[10px] font-bold bg-amber-200 text-amber-950 px-1.5 py-0.5 rounded">
                                  EXH
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-700">{b.opponentName}</td>
                            <td className="py-2 px-2 text-center">
                              <span
                                className={`font-extrabold ${
                                  b.result === 'W' ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {b.result}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                              {b.scoreDetail}
                            </td>
                            <td className="py-2 px-2 text-center text-slate-700">{b.td}</td>
                            <td className="py-2 px-2 text-center text-slate-700">{b.rv}</td>
                            <td className="py-2 px-2 text-center text-slate-700">{b.esc}</td>
                            <td className="py-2 px-2 text-center text-slate-700">{b.nf}</td>
                            <td className="py-2 px-2 text-center font-bold text-slate-700 whitespace-nowrap">
                              {b.isExhibition ? '0-0' : `${b.teamPtsFor}-${b.teamPtsAgainst}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : savedEventBouts.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                        Saved Dual Bouts for {activeDual?.name} ({savedEventBouts.length})
                      </h2>
                      {activeDual?.teamScoreUs != null && activeDual?.teamScoreOpp != null && (
                        <span className="text-[11px] font-extrabold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                          {activeDual.teamScoreUs}-{activeDual.teamScoreOpp}
                        </span>
                      )}
                      {activeDual && (
                        <button
                          type="button"
                          onClick={() => openEditEvent(activeDual)}
                          className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
                        >
                          Edit Event / Score
                        </button>
                      )}
                    </div>
                    {(() => {
                      const seen = new Set();
                      let dupCount = 0;
                      for (const b of savedEventBouts) {
                        const sig = `${b.weight}__${b.athleteId || b.wrestlerName}__${b.result}__${String(
                          b.scoreDetail || ''
                        ).toLowerCase()}`;
                        if (seen.has(sig)) dupCount++;
                        else seen.add(sig);
                      }
                      return dupCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => onRemoveDuplicates?.(activeDual?.id)}
                          className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
                        >
                          Remove {dupCount} Duplicate{dupCount === 1 ? '' : 's'}
                        </button>
                      ) : null;
                    })()}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 uppercase text-slate-500">
                          <th className="py-2 px-2 text-center">Wt</th>
                          <th className="py-2 px-3 text-left">Gettysburg</th>
                          <th className="py-2 px-3 text-left">Opponent</th>
                          <th className="py-2 px-2 text-center">Res</th>
                          <th className="py-2 px-3 text-left">Result</th>
                          <th className="py-2 px-2 text-center">TD</th>
                          <th className="py-2 px-2 text-center">R</th>
                          <th className="py-2 px-2 text-center">E</th>
                          <th className="py-2 px-2 text-center">NF</th>
                          <th className="py-2 px-2 text-right">Edit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {savedEventBouts
                          .slice()
                          .sort((a, b) => (a.boutOrder || 0) - (b.boutOrder || 0))
                          .map((b) => (
                            <tr key={b.id} className="hover:bg-slate-50">
                              <td className="py-2 px-2 text-center font-extrabold text-red-900">
                                {b.isExhibition ? `*${b.weight}` : b.weight}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900">
                                {b.wrestlerName}
                              </td>
                              <td className="py-2 px-3 text-slate-700">{b.opponentName}</td>
                              <td className="py-2 px-2 text-center font-extrabold">{b.result}</td>
                              <td className="py-2 px-3 font-semibold">{b.scoreDetail}</td>
                              <td className="py-2 px-2 text-center">{b.td || 0}</td>
                              <td className="py-2 px-2 text-center">{b.rv || 0}</td>
                              <td className="py-2 px-2 text-center">{b.esc || 0}</td>
                              <td className="py-2 px-2 text-center">{b.nf || 0}</td>
                              <td className="py-2 px-2 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onToggleBoutExhibition?.(b.id)}
                                  className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 mr-1.5 cursor-pointer"
                                >
                                  {b.isExhibition ? 'Varsity' : 'Exh'}
                                </button>
                                <button 
                                  type="button" 
                                  onClick={() => openEditBout(b)} 
                                  className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 mr-1.5 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                  type="button"
                                  onClick={() => onDeleteBout?.(b.id)}
                                  title="Delete bout"
                                  className="text-rose-700 hover:text-rose-900 p-0.5 rounded hover:bg-rose-50 cursor-pointer"
                                >
                                  {renderLucideIcon(Trash2, 'h-3.5 w-3.5 inline')}
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center text-xs text-slate-500">
                  Select a Dual Meet on the left and copy-paste the TrackWrestling Print Score Sheet
                  table (including any <code>*</code> exhibition matches) to preview and import.
                </div>
              )}
            </div>
          </div>
        )
      ) : tournaments.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-3">
          <div className="flex items-center gap-2 text-red-900 font-bold text-sm">
            {renderLucideIcon(AlertTriangle, 'h-4 w-4 text-amber-600')}
            No Tournaments Found on {selectedSeason} Schedule
          </div>
          <p className="text-xs text-slate-600">
            Add at least one tournament event on your {selectedSeason} schedule first so FloWrestling
            CSV bouts bind to a scheduled tournament and canonical event series.
          </p>
          <button
            type="button"
            onClick={onGoToSchedule}
            className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
          >
            Open Schedule Manager
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: STEP 1 FLO CSV / TRACK SUMMARY UPLOAD + STEP 2 TRACK SCORE SHEET ENRICHMENT */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                1. Import Tournament Bouts
              </h2>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Target Tournament ({selectedSeason})
                </label>
                <select
                  value={activeComp?.id || ''}
                  onChange={(e) => setSelectedCompId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                >
                  {tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.date ? `${t.date} — ` : ''}
                      {t.name} {t.floCsvImported ? `(${t.boutCount || 0} bouts)` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Team Finish (Optional)
                  </label>
                  <input
                    type="text"
                    value={tourneyFinish}
                    onChange={(e) => setTourneyFinish(e.target.value)}
                    placeholder="e.g., 5th / 16"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Team Pts (Optional)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={tourneyTeamPts}
                    onChange={(e) => setTourneyTeamPts(e.target.value)}
                    placeholder="e.g., 88.5"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Upload FloWrestling CSV File
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFileUpload}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-bold file:bg-red-900 file:text-white hover:file:bg-red-800 cursor-pointer"
                />
                {csvFileName && (
                  <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                    Loaded: {csvFileName}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Team School Filter in CSV
                </label>
                {parsedPreview?.schools?.length > 0 ? (
                  <select
                    value={targetSchool}
                    onChange={(e) => setTargetSchool(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-bold"
                  >
                    {!parsedPreview.schools.some(
                      (s) => s.toLowerCase() === targetSchool.toLowerCase()
                    ) && <option value={targetSchool}>{targetSchool}</option>}
                    {parsedPreview.schools.map((sch) => (
                      <option key={sch} value={sch}>
                        {sch}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={targetSchool}
                    onChange={(e) => setTargetSchool(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Paste Flo CSV or TrackWrestling Team Results
                </label>
                <textarea
                  rows={5}
                  value={csvRawText}
                  onChange={(e) => setCsvRawText(e.target.value)}
                  placeholder={
                    'Paste FloWrestling CSV OR TrackWrestling Team Results:\nTeam:\nGettysburg\nWeight\nSummary\n125\nChamp. Round 1 - Tank Spelta (Gettysburg) over Jordan Busby (Alfred State) (TF 17-2 6:39)'
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-[11px] font-mono whitespace-pre overflow-x-auto"
                />
              </div>

              {(parseError || parsedPreview?.error) && (
                <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-md p-2.5 text-xs">
                  {parseError || parsedPreview.error}
                </div>
              )}

              <button
                type="button"
                disabled={
                  saving || !parsedPreview || Boolean(parsedPreview.error) || !parsedPreview.bouts.length
                }
                onClick={handleCommitFloCsv}
                className="w-full bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
              >
                {saving
                  ? 'Saving Tournament Bouts...'
                  : `Save ${parsedPreview?.bouts?.length || 0} ${targetSchool} Bouts to Firestore`}
              </button>
            </div>

            {/* STEP 2: ENRICH SAVED TOURNAMENT BOUTS WITH TRACKWRESTLING PRINT SCORE SHEET */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                  2. Enrich with Track Score Sheet
                </h2>
                <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded">
                  TD / R / E / NF
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Paste the TrackWrestling Print Score Sheet for{' '}
                <strong>{activeComp?.name || 'this tournament'}</strong> to attach Takedowns,
                Reversals, Escapes, and Nearfalls onto your saved Flo CSV bouts (
                {savedEventBouts.length} saved).
              </p>

              <textarea
                rows={5}
                value={trackTourneyRawText}
                onChange={(e) => {
                  setTrackTourneyRawText(e.target.value);
                  setManualPairOverrides({});
                }}
                disabled={!savedEventBouts.length}
                placeholder={
                  savedEventBouts.length
                    ? 'Paste TrackWrestling Tournament Print Score Sheet (Weight, Wrestlers, Period 1, Choice 1, Period 2, Choice 2, Period 3, Overtime..., Result)...'
                    : 'Save Step 1 FloWrestling CSV bouts first to enable Track Score Sheet merging.'
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-[11px] font-mono whitespace-pre overflow-x-auto disabled:bg-slate-100"
              />

              {parsedTrackTourneyPreview?.error && (
                <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-md p-2.5 text-xs">
                  {parsedTrackTourneyPreview.error}
                </div>
              )}

              {parsedTrackTourneyPreview && !parsedTrackTourneyPreview.error && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs space-y-2.5">
                  <div>
                    <div className="font-bold text-slate-800">
                      Found {parsedTrackTourneyPreview.gettysburgEntries.length} Gettysburg bouts in
                      print sheet:
                    </div>
                    <div className="text-emerald-700 font-semibold">
                      &bull; {parsedTrackTourneyPreview.matchedCount} matched to saved Flo CSV bouts
                    </div>
                    {parsedTrackTourneyPreview.unmatchedCount > 0 && (
                      <div className="text-amber-700 font-semibold">
                        &bull; {parsedTrackTourneyPreview.unmatchedCount} unmatched (assign below or
                        skip)
                      </div>
                    )}
                  </div>

                  {/* Interactive Unmatched Bout Reconciliation List */}
                  {parsedTrackTourneyPreview.gettysburgEntries.some((e) => !e.matchedBout) && (
                    <div className="border-t border-slate-200 pt-2 space-y-2 max-h-64 overflow-y-auto">
                      <div className="text-[11px] font-bold uppercase text-slate-600">
                        Unmatched Print-Sheet Bouts (Manual Linker)
                      </div>
                      {parsedTrackTourneyPreview.gettysburgEntries
                        .filter((e) => !e.matchedBout)
                        .map((entry) => {
                          const sameWeightCandidates = savedEventBouts.filter(
                            (b) =>
                              String(b.weight) === String(entry.weight) &&
                              b.method !== 'BYE'
                          );
                          return (
                            <div
                              key={entry.entryIndex}
                              className="bg-white border border-amber-200 rounded p-2 space-y-1"
                            >
                              <div className="text-[11px] font-bold text-slate-900">
                                {entry.weight} lbs: {entry.wrestlerName} vs. {entry.opponentName}{' '}
                                <span className="text-slate-500 font-normal">
                                  ({entry.scoreDetail} &bull; TD:{entry.td} R:{entry.rv} E:{entry.esc}{' '}
                                  NF:{entry.nf})
                                </span>
                              </div>
                              <select
                                value={manualPairOverrides[entry.entryIndex] || ''}
                                onChange={(e) =>
                                  setManualPairOverrides((prev) => ({
                                    ...prev,
                                    [entry.entryIndex]: e.target.value
                                  }))
                                }
                                className="w-full rounded border border-slate-300 px-2 py-1 text-[11px] bg-slate-50"
                              >
                                <option value="">-- Select Flo CSV Bout to Link --</option>
                                <option value="__skip__">Skip / Ignore this bout</option>
                                {sameWeightCandidates.map((cand) => (
                                  <option key={cand.id} value={cand.id}>
                                    {cand.wrestlerName} vs. {cand.opponentName} ({cand.round} &bull;{' '}
                                    {cand.result} {cand.scoreDetail})
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={
                  enrichingTrack ||
                  !savedEventBouts.length ||
                  !parsedTrackTourneyPreview ||
                  Boolean(parsedTrackTourneyPreview.error) ||
                  !parsedTrackTourneyPreview.matchedCount
                }
                onClick={handleCommitTrackTourneyEnrich}
                className="w-full bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
              >
                {enrichingTrack
                  ? 'Merging Scoring Telemetry...'
                  : `Merge TD/R/E/NF onto ${
                      parsedTrackTourneyPreview?.matchedCount || 0
                    } Saved Bouts`}
              </button>
            </div>
          </div>

          {/* RIGHT: ROUND-BY-ROUND TOURNAMENT BOX PREVIEW */}
          <div className="lg:col-span-8 space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    {parsedPreview && !parsedPreview.error
                      ? `Parsed Tournament Box Preview — ${targetSchool} (${parsedPreview.wrestlerBoxes.length} Wrestlers, ${parsedPreview.bouts.length} Bouts)`
                      : activeComp
                      ? `Saved Bouts for ${activeComp.name} (${savedEventBouts.length})`
                      : 'Tournament Box Preview'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {parsedPreview && !parsedPreview.error
                      ? `Scanned ${parsedPreview.totalCsvRows} total tournament bouts across ${parsedPreview.schools.length} teams.`
                      : 'Upload or paste a FloWrestling CSV export on the left to preview round-by-round results and place finishes.'}
                  </p>
                </div>
              </div>

              {parsedPreview && !parsedPreview.error && parsedPreview.wrestlerBoxes.length > 0 ? (
                <div className="space-y-4">
                  {parsedPreview.wrestlerBoxes.map((box) => (
                    <div
                      key={`${box.weight}_${box.athleteId}`}
                      className="border border-slate-200 rounded-lg overflow-hidden"
                    >
                      <div className="bg-slate-100 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                        <div className="flex items-center gap-2">
                          <span className="bg-red-900 text-white text-xs font-extrabold px-2 py-0.5 rounded">
                            {box.weight}
                          </span>
                          <span className="font-extrabold text-sm text-slate-900">
                            {box.wrestlerName}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              box.identityStatus === 'exact'
                                ? 'bg-emerald-100 text-emerald-900'
                                : box.identityStatus === 'fuzzy'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {box.identityStatus === 'exact'
                              ? 'Roster Linked'
                              : box.identityStatus === 'fuzzy'
                              ? 'Fuzzy Roster Match'
                              : 'Unlinked / New'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-slate-700">
                            Record: {box.wins}-{box.losses}
                          </span>
                          {box.placeFinish && (
                            <span
                              className={`font-extrabold px-2.5 py-0.5 rounded ${getPlaceBadgeClass(
                                box.placeFinish
                              )}`}
                            >
                              {box.placeFinish} Place
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500 uppercase bg-white">
                              <th className="py-1.5 px-3 text-left">Round</th>
                              <th className="py-1.5 px-3 text-left">Opponent</th>
                              <th className="py-1.5 px-2 text-center">Res</th>
                              <th className="py-1.5 px-3 text-left">Score / Method</th>
                              <th className="py-1.5 px-2 text-center">Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {box.bouts.map((b, i) => (
                              <tr key={i} className="hover:bg-slate-50">
                                <td className="py-1.5 px-3 font-medium text-slate-700">
                                  {b.round || '—'}
                                </td>
                                <td className="py-1.5 px-3 text-slate-900">
                                  <strong>{b.opponentName}</strong>
                                  {b.opponentSchool && (
                                    <span className="text-slate-500"> ({b.opponentSchool})</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-center">
                                  <span
                                    className={`font-extrabold ${
                                      b.result === 'W'
                                        ? 'text-emerald-700'
                                        : b.result === 'L'
                                        ? 'text-rose-700'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {b.result}
                                  </span>
                                </td>
                                <td className="py-1.5 px-3 font-semibold text-slate-800">
                                  {b.scoreDetail}
                                </td>
                                <td className="py-1.5 px-2 text-center text-slate-500">
                                  {formatDuration(b.durationSec) || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              ) : savedEventBouts.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-700">
                        Manage Saved Tournament Bouts ({savedEventBouts.length})
                      </span>
                      {activeComp?.tournamentFinish && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                          {activeComp.tournamentFinish}
                          {activeComp.tournamentTeamPts != null
                            ? ` (${activeComp.tournamentTeamPts} pts)`
                            : ''}
                        </span>
                      )}
                      {activeComp && (
                        <button
                          type="button"
                          onClick={() => openEditEvent(activeComp)}
                          className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
                        >
                          Edit Event / Team Finish
                        </button>
                      )}
                    </div>
                    {(() => {
                      const seen = new Set();
                      let dupCount = 0;
                      for (const b of savedEventBouts) {
                        const sig = `${b.weight}__${b.athleteId || b.wrestlerName}__${b.result}__${String(
                          b.scoreDetail || ''
                        ).toLowerCase()}`;
                        if (seen.has(sig)) dupCount++;
                        else seen.add(sig);
                      }
                      return dupCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => onRemoveDuplicates?.(activeComp?.id)}
                          className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer"
                        >
                          Remove {dupCount} Duplicate{dupCount === 1 ? '' : 's'}
                        </button>
                      ) : null;
                    })()}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 uppercase text-slate-500">
                          <th className="py-2 px-2 text-center">Wt</th>
                          <th className="py-2 px-3 text-left">Wrestler</th>
                          <th className="py-2 px-3 text-left">Round</th>
                          <th className="py-2 px-3 text-left">Opponent</th>
                          <th className="py-2 px-2 text-center">Res</th>
                          <th className="py-2 px-3 text-left">Result Detail</th>
                          <th className="py-2 px-2 text-center">TD</th>
                          <th className="py-2 px-2 text-center">R</th>
                          <th className="py-2 px-2 text-center">E</th>
                          <th className="py-2 px-2 text-center">NF</th>
                          <th className="py-2 px-2 text-center">Place</th>
                          <th className="py-2 px-2 text-right">Edit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {savedEventBouts
                          .slice()
                          .sort(
                            (a, b) =>
                              Number(a.weight) - Number(b.weight) ||
                              a.wrestlerName.localeCompare(b.wrestlerName) ||
                              (a.roundOrder || 0) - (b.roundOrder || 0)
                          )
                          .map((b) => (
                            <tr key={b.id} className="hover:bg-slate-50">
                              <td className="py-2 px-2 text-center font-bold text-red-900">
                                {b.weight}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900">{b.wrestlerName}</td>
                              <td className="py-2 px-3 text-slate-600">{b.round}</td>
                              <td className="py-2 px-3 text-slate-800">
                                {b.opponentName}{' '}
                                {b.opponentSchool ? `(${b.opponentSchool})` : ''}
                              </td>
                              <td className="py-2 px-2 text-center font-extrabold">{b.result}</td>
                              <td className="py-2 px-3 font-semibold">{b.scoreDetail}</td>
                              <td className="py-2 px-2 text-center text-slate-700">{b.td || 0}</td>
                              <td className="py-2 px-2 text-center text-slate-700">{b.rv || 0}</td>
                              <td className="py-2 px-2 text-center text-slate-700">{b.esc || 0}</td>
                              <td className="py-2 px-2 text-center text-slate-700">{b.nf || 0}</td>
                              <td className="py-2 px-2 text-center">
                                <select
                                  value={
                                    b.placeFinish || inferPlacementFromRound(b.round, b.result) || ''
                                  }
                                  onChange={(e) =>
                                    onUpdateAthletePlace?.(
                                      activeComp?.id,
                                      b.athleteId || '',
                                      b.wrestlerName,
                                      e.target.value
                                    )
                                  }
                                  className="border border-slate-300 rounded px-1.5 py-0.5 text-[11px] font-bold bg-white text-slate-800 cursor-pointer"
                                >
                                  <option value="">—</option>
                                  <option value="1st">1st</option>
                                  <option value="2nd">2nd</option>
                                  <option value="3rd">3rd</option>
                                  <option value="4th">4th</option>
                                  <option value="5th">5th</option>
                                  <option value="6th">6th</option>
                                  <option value="7th">7th</option>
                                  <option value="8th">8th</option>
                                </select>
                              </td>
                              <td className="py-2 px-2 text-right whitespace-nowrap">
                                <button 
                                  type="button" 
                                  onClick={() => openEditBout(b)} 
                                  className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 mr-1.5 cursor-pointer"
                              >
                                Edit
                              </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteBout?.(b.id)}
                                  title="Delete bout"
                                  className="text-rose-700 hover:text-rose-900 p-0.5 rounded hover:bg-rose-50 cursor-pointer"
                                >
                                  {renderLucideIcon(Trash2, 'h-3.5 w-3.5 inline')}
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center text-xs text-slate-500">
                  Select a tournament on the left and upload or paste its FloWrestling CSV file
                  (e.g., <code>MessiahPetrofesInvitational.csv</code>) to preview and import bouts.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 8. PILLAR 5: RECORD BOOK & BOUT HISTORY
// ============================================================================
function buildRecordLeaderboardSidearmHtml(title, subtitle, columns, rows) {
  const thHtml = columns
    .map(
      (c) =>
        `<th style="padding:7px 10px;text-align:${c.align || 'left'};">${escapeHtml(
          c.label
        )}</th>`
    )
    .join('');

  const trHtml = rows
    .map((r, idx) => {
      const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      const tds = columns
        .map(
          (c) =>
            `<td style="padding:6px 10px;text-align:${
              c.align || 'left'
            };font-weight:${c.bold ? '800' : '500'};color:${
              c.accent ? '#002F6C' : '#0f172a'
            };">${escapeHtml(r[c.key] ?? '—')}</td>`
        )
        .join('');
      return `<tr style="background:${bg};border-bottom:1px solid #e2e8f0;">${tds}</tr>`;
    })
    .join('\n');

  return `<div style="font-family:Arial,sans-serif;max-width:900px;">
  <div style="background:#002F6C;color:#ffffff;padding:10px 14px;font-size:15px;font-weight:800;">${escapeHtml(
    title
  )}</div>
  <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-top:none;padding:7px 14px;font-size:12px;color:#334155;margin-bottom:8px;">${escapeHtml(
    subtitle
  )}</div>
  <table style="width:100%;border-collapse:collapse;font-size:12px;border:1px solid #cbd5e1;">
    <thead>
      <tr style="background:#1e293b;color:#f8fafc;font-size:11px;text-transform:uppercase;">${thHtml}</tr>
    </thead>
    <tbody>
${trHtml}
    </tbody>
  </table>
</div>`;
}

function RecordBookSection({
  seasons,
  allRoster,
  allCompetitions,
  allBouts,
  onNotify,
  initialAthleteId = '',
  initialTab = '',
  onClearJump
}) {
  const [recordTab, setRecordTab] = useState(initialTab || 'career'); // 'career' | 'season' | 'history'
  const [category, setCategory] = useState('wins'); // 'wins' | 'winPct' | 'falls' | 'bonus' | 'tf' | 'md' | 'td' | 'streak' | 'fastestPin'
  const [weightFilter, setWeightFilter] = useState('ALL');
  const [eventTypeFilter, setEventTypeFilter] = useState('ALL');
  const [eraFilter, setEraFilter] = useState('ALL'); // 'ALL' | '3pt' | '2pt'
  const [minBouts, setMinBouts] = useState(5);
  const [selectedAthleteId, setSelectedAthleteId] = useState(initialAthleteId || '');
  const [historySearch, setHistorySearch] = useState('');
  const [showHtmlModal, setShowHtmlModal] = useState(false);

  useEffect(() => {
    if (initialTab) setRecordTab(initialTab);
    if (initialAthleteId) setSelectedAthleteId(initialAthleteId);
    if (initialTab || initialAthleteId) {
      onClearJump?.();
    }
  }, [initialAthleteId, initialTab]);

  const seasonTdMap = useMemo(() => {
    const m = new Map();
    for (const s of seasons) {
      m.set(s.seasonId, Number(s.tdPoints) === 2 ? '2pt' : '3pt');
    }
    return m;
  }, [seasons]);

  const rosterLookup = useMemo(() => {
    const m = new Map();
    for (const r of allRoster) {
      m.set(r.id, r);
    }
    return m;
  }, [allRoster]);

  const compLookup = useMemo(() => {
    const m = new Map();
    for (const c of allCompetitions) {
      m.set(c.id, c);
    }
    return m;
  }, [allCompetitions]);

  const filteredBouts = useMemo(() => {
    return allBouts.filter((b) => {
      if (String(b.method || '').toUpperCase() === 'BYE' || b.result === 'BYE') return false;
      if (
        String(b.wrestlerName || '').trim().toLowerCase() === 'forfeit' ||
        b.athleteId === 'wrestler_forfeit'
      ) {
        return false;
      }
      if (weightFilter !== 'ALL' && String(b.weight) !== String(weightFilter)) return false;
      if (eventTypeFilter === 'dual' && b.eventType !== 'dual') return false;
      if (eventTypeFilter === 'tournament' && b.eventType !== 'tournament') return false;
      if (eventTypeFilter === 'conference') {
        const comp = compLookup.get(b.competitionId);
        if (!comp?.isConference) return false;
      }
      if (eventTypeFilter === 'postseason') {
        const comp = compLookup.get(b.competitionId);
        if (!comp?.isPostseason) return false;
      }
      if (eraFilter !== 'ALL') {
        const era = seasonTdMap.get(b.seasonId) || '3pt';
        if (era !== eraFilter) return false;
      }
      return true;
    });
  }, [allBouts, compLookup, weightFilter, eventTypeFilter, eraFilter, seasonTdMap]);

  const leaderboard = useMemo(() => {
    const groups = new Map();

    for (const b of filteredBouts) {
      const athId = b.athleteId || slugifyId('wrestler', b.wrestlerName);
      const key = recordTab === 'season' ? `${athId}__${b.seasonId}` : athId;
      if (!groups.has(key)) {
        const prof = rosterLookup.get(athId);
        groups.set(key, {
          key,
          athleteId: athId,
          name: prof?.name || b.wrestlerName || 'Unknown',
          seasonId: b.seasonId || '',
          seasonsSet: new Set(b.seasonId ? [b.seasonId] : []),
          weightsSet: new Set(),
          bouts: [],
          wins: 0,
          losses: 0,
          falls: 0,
          tf: 0,
          md: 0,
          td: 0,
          nf: 0
        });
      }
      const g = groups.get(key);
      if (b.seasonId) g.seasonsSet.add(b.seasonId);
      if (b.weight) g.weightsSet.add(String(b.weight));
      g.bouts.push(b);

      const m = String(b.method || '').toUpperCase();
      if (b.result === 'W') {
        g.wins++;
        if (m === 'FALL' || m === 'F' || m === 'PIN') g.falls++;
        else if (m === 'TF') g.tf++;
        else if (m === 'MD') g.md++;
      } else if (isCountedLoss(b)) {
        g.losses++;
      }
      g.td += Number(b.td || 0);
      g.nf += Number(b.nf || 0);
    }

    const entries = Array.from(groups.values()).map((g) => {
      g.bouts.sort(compareBoutsChronological);
      let maxStreak = 0;
      let curStreak = 0;
      let streakSpan = '';
      let curStart = '';

      for (const b of g.bouts) {
        if (b.result === 'W') {
          if (curStreak === 0) curStart = formatDisplayDateMDY(b.date);
          curStreak++;
          if (curStreak > maxStreak) {
            maxStreak = curStreak;
            const endStr = formatDisplayDateMDY(b.date);
            streakSpan = curStart && endStr ? `${curStart} – ${endStr}` : '';
          }
        } else if (isCountedLoss(b)) {
          curStreak = 0;
        }
      }

      const total = g.wins + g.losses;
      const winPctNum = total > 0 ? (g.wins / total) * 100 : 0;
      const bonus = g.falls + g.tf + g.md;
      const weightsLabel = Array.from(g.weightsSet)
        .sort((a, b) => Number(a) - Number(b))
        .join('/');

      return {
        ...g,
        total,
        winPctNum,
        winPctStr: `${winPctNum.toFixed(1)}%`,
        bonus,
        maxStreak,
        streakSpan,
        weightsLabel: weightsLabel || '—',
        recordStr: `${g.wins}-${g.losses}`,
        spanLabel:
          recordTab === 'season'
            ? g.seasonId
            : Array.from(g.seasonsSet).sort().join(', ') || '—'
      };
    });

    if (category === 'fastestPin') {
      const pins = filteredBouts
        .filter((b) => {
          const m = String(b.method || '').toUpperCase();
          return (
            b.result === 'W' &&
            (m === 'FALL' || m === 'F' || m === 'PIN') &&
            b.durationSec != null &&
            Number(b.durationSec) > 0
          );
        })
        .map((b) => {
          const prof = rosterLookup.get(b.athleteId);
          return {
            key: b.id,
            name: prof?.name || b.wrestlerName,
            weight: b.weight,
            timeSec: Number(b.durationSec),
            timeStr: formatDuration(b.durationSec),
            opponent: b.opponentSchool
              ? `${b.opponentName} (${b.opponentSchool})`
              : b.opponentName,
            event: b.competitionName,
            dateStr: formatDisplayDateMDY(b.date) || '—',
            seasonId: b.seasonId
          };
        })
        .sort((a, b) => a.timeSec - b.timeSec);

      return pins.slice(0, 50).map((p, idx) => ({ ...p, rank: idx + 1 }));
    }

    const qualified =
      category === 'winPct'
        ? entries.filter((e) => e.total >= Number(minBouts || 1))
        : entries.filter((e) => e.total > 0);

    qualified.sort((a, b) => {
      if (category === 'wins') return b.wins - a.wins || a.losses - b.losses;
      if (category === 'winPct') return b.winPctNum - a.winPctNum || b.wins - a.wins;
      if (category === 'falls') return b.falls - a.falls || b.wins - a.wins;
      if (category === 'bonus') return b.bonus - a.bonus || b.wins - a.wins;
      if (category === 'tf') return b.tf - a.tf || b.wins - a.wins;
      if (category === 'md') return b.md - a.md || b.wins - a.wins;
      if (category === 'td') return b.td - a.td || b.wins - a.wins;
      if (category === 'streak') return b.maxStreak - a.maxStreak || b.wins - a.wins;
      return b.wins - a.wins;
    });

    return qualified.slice(0, 50).map((item, idx) => ({ ...item, rank: idx + 1 }));
  }, [filteredBouts, recordTab, category, minBouts, rosterLookup]);

  const athletesWithBouts = useMemo(() => {
    const map = new Map();
    for (const b of allBouts) {
      if (String(b.method || '').toUpperCase() === 'BYE' || b.result === 'BYE') continue;
      if (
        String(b.wrestlerName || '').trim().toLowerCase() === 'forfeit' ||
        b.athleteId === 'wrestler_forfeit'
      ) {
        continue;
      }
      const id = b.athleteId || slugifyId('wrestler', b.wrestlerName);
      if (!map.has(id)) {
        const prof = rosterLookup.get(id);
        map.set(id, {
          id,
          name: prof?.name || b.wrestlerName || 'Unknown',
          classYear: prof?.classYear || '',
          weight: prof?.weight || b.weight || '',
          bouts: []
        });
      }
      map.get(id).bouts.push(b);
    }
    const q = historySearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((a) => !q || a.name.toLowerCase().includes(q) || String(a.weight).includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allBouts, rosterLookup, historySearch]);

  const activeHistoryAthlete = useMemo(
    () =>
      athletesWithBouts.find((a) => a.id === selectedAthleteId) || athletesWithBouts[0] || null,
    [athletesWithBouts, selectedAthleteId]
  );

  const historySummary = useMemo(() => {
    if (!activeHistoryAthlete) return null;
    const sorted = activeHistoryAthlete.bouts
      .slice()
      .sort(compareBoutsChronological);
    let w = 0;
    let l = 0;
    let falls = 0;
    let tf = 0;
    let md = 0;
    let td = 0;
    let rv = 0;
    let esc = 0;
    let nf = 0;
    for (const b of sorted) {
      const m = String(b.method || '').toUpperCase();
      if (b.result === 'W') {
        w++;
        if (m === 'FALL' || m === 'F' || m === 'PIN') falls++;
        else if (m === 'TF') tf++;
        else if (m === 'MD') md++;
      } else if (isCountedLoss(b)) {
        l++;
      }
      td += Number(b.td || 0);
      rv += Number(b.rv || 0);
      esc += Number(b.esc || 0);
      nf += Number(b.nf || 0);
    }
    return { sorted, w, l, falls, tf, md, td, rv, esc, nf };
  }, [activeHistoryAthlete]);

  const categoryLabels = {
    wins: 'Most Victories',
    winPct: 'Highest Winning Percentage',
    falls: 'Most Falls (Pins)',
    bonus: 'Most Bonus-Point Wins (Fall/TF/MD)',
    tf: 'Most Technical Falls',
    md: 'Most Major Decisions',
    td: 'Most Takedowns',
    streak: 'Longest Consecutive Win Streak',
    fastestPin: 'Fastest Falls (Pins)'
  };

  const leaderboardHtml = useMemo(() => {
    const title = `Gettysburg Wrestling Record Book — ${
      category === 'fastestPin'
        ? 'Fastest Pins'
        : `${recordTab === 'career' ? 'Career' : 'Single-Season'} ${categoryLabels[category]}`
    }`;
    const formatLabelMap = {
      ALL: 'All Formats',
      dual: 'Duals Only',
      tournament: 'Tournaments Only',
      conference: 'Conference Only',
      postseason: 'Postseason Only'
    };
    const sub = [
      weightFilter === 'ALL' ? 'All Weight Classes (125–285)' : `${weightFilter} lbs`,
      formatLabelMap[eventTypeFilter] || 'All Formats',
      eraFilter === '3pt'
        ? '3-Pt Takedown Era'
        : eraFilter === '2pt'
        ? '2-Pt Takedown Era'
        : 'All Eras'
    ].join(' • ');

    if (category === 'fastestPin') {
      return buildRecordLeaderboardSidearmHtml(
        title,
        sub,
        [
          { key: 'rank', label: 'Rk', align: 'center', bold: true },
          { key: 'timeStr', label: 'Time', align: 'center', bold: true, accent: true },
          { key: 'name', label: 'Wrestler', bold: true },
          { key: 'weight', label: 'Wt', align: 'center' },
          { key: 'opponent', label: 'Opponent' },
          { key: 'event', label: 'Event' },
          { key: 'dateStr', label: 'Date', align: 'center' }
        ],
        leaderboard
      );
    }

    const statColMap = {
      wins: { key: 'wins', label: 'Wins' },
      winPct: { key: 'winPctStr', label: 'Win %' },
      falls: { key: 'falls', label: 'Falls' },
      bonus: { key: 'bonus', label: 'Bonus' },
      tf: { key: 'tf', label: 'TF' },
      md: { key: 'md', label: 'MD' },
      td: { key: 'td', label: 'Takedowns' },
      streak: { key: 'maxStreak', label: 'Win Streak' }
    };
    const mainCol = statColMap[category] || statColMap.wins;

    return buildRecordLeaderboardSidearmHtml(
      title,
      sub,
      [
        { key: 'rank', label: 'Rk', align: 'center', bold: true },
        { key: 'name', label: 'Wrestler', bold: true },
        { key: 'weightsLabel', label: 'Wt', align: 'center' },
        { key: 'spanLabel', label: recordTab === 'season' ? 'Season' : 'Years', align: 'center' },
        { key: 'recordStr', label: 'Record', align: 'center' },
        { key: mainCol.key, label: mainCol.label, align: 'center', bold: true, accent: true }
      ],
      leaderboard
    );
  }, [category, recordTab, weightFilter, eventTypeFilter, eraFilter, leaderboard]);

  return (
    <div className="space-y-5">
      {/* TOP MODE TABS + FILTERS */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'career', label: 'Career Leaders' },
              { id: 'season', label: 'Single-Season Leaders' },
              { id: 'history', label: 'Wrestler Career Bout History' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRecordTab(t.id)}
                className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
                  recordTab === t.id
                    ? 'bg-red-900 text-white border-red-900'
                    : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {recordTab !== 'history' && (
            <button
              type="button"
              onClick={() => setShowHtmlModal(true)}
              className="bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
            >
              Export Sidearm Leaderboard HTML
            </button>
          )}
        </div>

        {recordTab !== 'history' && (
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
            <div>
              <span className="font-bold text-slate-500 mr-1.5">Category:</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-red-950"
              >
                {Object.entries(categoryLabels).map(([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="font-bold text-slate-500 mr-1.5">Weight:</span>
              <select
                value={weightFilter}
                onChange={(e) => setWeightFilter(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-slate-800"
              >
                <option value="ALL">All Weights (125–285)</option>
                {WEIGHT_CLASSES.map((w) => (
                  <option key={w} value={w}>
                    {w} lbs
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="font-bold text-slate-500 mr-1.5">Format:</span>
              <select
                value={eventTypeFilter}
                onChange={(e) => setEventTypeFilter(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-slate-800"
              >
                <option value="ALL">Duals + Tournaments</option>
                <option value="dual">Duals Only</option>
                <option value="tournament">Tournaments Only</option>
                <option value="conference">Conference Only</option>
                <option value="postseason">Postseason Only</option>
              </select>
            </div>

            <div>
              <span className="font-bold text-slate-500 mr-1.5">Scoring Era:</span>
              <select
                value={eraFilter}
                onChange={(e) => setEraFilter(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-1 font-bold text-slate-800"
              >
                <option value="ALL">All Eras</option>
                <option value="3pt">3-Pt Takedown Era</option>
                <option value="2pt">2-Pt Takedown Era</option>
              </select>
            </div>

            {category === 'winPct' && (
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-500">Min Bouts:</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={minBouts}
                  onChange={(e) => setMinBouts(Number(e.target.value) || 1)}
                  className="w-16 rounded border border-slate-300 px-2 py-1 font-bold"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* LEADERBOARD TABLE vs ATHLETE BOUT HISTORY */}
      {recordTab !== 'history' ? (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="bg-[#002F6C] text-white px-4 py-3 flex items-center justify-between">
            <div className="font-extrabold text-sm">
              {category === 'fastestPin'
                ? 'Fastest Falls (Pins)'
                : `${recordTab === 'career' ? 'Career' : 'Single-Season'} — ${
                    categoryLabels[category]
                  }`}
            </div>
            <div className="text-xs text-sky-200 font-semibold">
              {weightFilter === 'ALL' ? 'All Weights' : `${weightFilter} lbs`} &bull;{' '}
              {leaderboard.length} Ranked
            </div>
          </div>

          {category === 'fastestPin' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800 text-white uppercase text-[11px]">
                  <th className="py-2.5 px-3 text-center w-14">Rank</th>
                  <th className="py-2.5 px-3 text-center w-24">Time</th>
                  <th className="py-2.5 px-3 text-left">Wrestler</th>
                  <th className="py-2.5 px-2 text-center w-16">Wt</th>
                  <th className="py-2.5 px-3 text-left">Opponent</th>
                  <th className="py-2.5 px-3 text-left">Event</th>
                  <th className="py-2.5 px-3 text-center w-28">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No timed falls match the selected filters yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((p) => (
                    <tr key={p.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-center font-extrabold text-slate-700">
                        {p.rank}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-black text-[#002F6C]">
                        {p.timeStr}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{p.name}</td>
                      <td className="py-2.5 px-2 text-center font-bold text-red-900">{p.weight}</td>
                      <td className="py-2.5 px-3 text-slate-800">{p.opponent}</td>
                      <td className="py-2.5 px-3 text-slate-600">{p.event}</td>
                      <td className="py-2.5 px-3 text-center text-slate-600">{p.dateStr}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800 text-white uppercase text-[11px]">
                  <th className="py-2.5 px-3 text-center w-14">Rank</th>
                  <th className="py-2.5 px-3 text-left">Wrestler</th>
                  <th className="py-2.5 px-2 text-center w-24">Weight(s)</th>
                  <th className="py-2.5 px-3 text-center w-32">
                    {recordTab === 'season' ? 'Season' : 'Seasons'}
                  </th>
                  <th className="py-2.5 px-3 text-center w-24">Record</th>
                  <th className="py-2.5 px-3 text-center w-28">
                    {category === 'wins'
                      ? 'Wins'
                      : category === 'winPct'
                      ? 'Win %'
                      : category === 'falls'
                      ? 'Falls'
                      : category === 'bonus'
                      ? 'Bonus Wins'
                      : category === 'tf'
                      ? 'Tech Falls'
                      : category === 'md'
                      ? 'Majors'
                      : category === 'td'
                      ? 'Takedowns'
                      : 'Win Streak'}
                  </th>
                  {category === 'streak' && (
                    <th className="py-2.5 px-3 text-left">Streak Date Span</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {leaderboard.length === 0 ? (
                  <tr>
                    <td
                      colSpan={category === 'streak' ? 7 : 6}
                      className="py-8 text-center text-slate-500"
                    >
                      No wrestler records match the selected filters yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-center font-extrabold text-slate-700">
                        {row.rank}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{row.name}</td>
                      <td className="py-2.5 px-2 text-center font-bold text-red-900">
                        {row.weightsLabel}
                      </td>
                      <td className="py-2.5 px-3 text-center text-slate-600">{row.spanLabel}</td>
                      <td className="py-2.5 px-3 text-center font-semibold text-slate-800">
                        {row.recordStr}
                      </td>
                      <td className="py-2.5 px-3 text-center font-black text-[#002F6C] text-sm">
                        {category === 'wins'
                          ? row.wins
                          : category === 'winPct'
                          ? row.winPctStr
                          : category === 'falls'
                          ? row.falls
                          : category === 'bonus'
                          ? row.bonus
                          : category === 'tf'
                          ? row.tf
                          : category === 'md'
                          ? row.md
                          : category === 'td'
                          ? row.td
                          : row.maxStreak}
                      </td>
                      {category === 'streak' && (
                        <td className="py-2.5 px-3 text-slate-600">{row.streakSpan || '—'}</td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT: WRESTLER PICKER */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-red-900">
              Select Wrestler ({athletesWithBouts.length})
            </h3>
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Filter athlete or weight..."
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
            <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {athletesWithBouts.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No athletes with ingested bouts yet.
                </div>
              ) : (
                athletesWithBouts.map((a) => {
                  const selected = activeHistoryAthlete?.id === a.id;
                  const wins = a.bouts.filter((b) => b.result === 'W').length;
                  const losses = a.bouts.filter((b) => isCountedLoss(b)).length;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedAthleteId(a.id)}
                      className={`w-full px-3 py-2.5 text-left text-xs flex items-center justify-between cursor-pointer ${
                        selected
                          ? 'bg-red-950 text-white font-bold'
                          : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <span>
                        {a.name}{' '}
                        {a.weight && (
                          <span className={selected ? 'text-amber-300' : 'text-slate-500'}>
                            ({a.weight})
                          </span>
                        )}
                      </span>
                      <span className="font-mono font-bold">
                        {wins}-{losses}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT: COMPLETE CAREER BOUT LEDGER */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            {!activeHistoryAthlete || !historySummary ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Select a wrestler on the left to inspect their complete career bout history.
              </div>
            ) : (
              <>
                <div className="bg-red-950 text-white p-4 border-b-2 border-amber-500 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-extrabold">{activeHistoryAthlete.name}</h3>
                    <p className="text-xs text-red-200">
                      Career Record: <strong>{historySummary.w}-{historySummary.l}</strong> &bull;{' '}
                      {historySummary.falls} Falls &bull; {historySummary.tf} TF &bull;{' '}
                      {historySummary.md} MD
                    </p>
                  </div>
                  <div className="text-xs font-bold bg-black/30 px-3 py-1.5 rounded-lg text-amber-300">
                    {historySummary.td} TD &bull; {historySummary.rv} Rev &bull;{' '}
                    {historySummary.esc} Esc &bull; {historySummary.nf} NF
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white uppercase text-[11px]">
                        <th className="py-2 px-2.5 text-left">Date</th>
                        <th className="py-2 px-2 text-center">Season</th>
                        <th className="py-2 px-2.5 text-left">Event</th>
                        <th className="py-2 px-2 text-center">Wt</th>
                        <th className="py-2 px-2.5 text-left">Round</th>
                        <th className="py-2 px-2.5 text-left">Opponent</th>
                        <th className="py-2 px-2 text-center">W/L</th>
                        <th className="py-2 px-2.5 text-left">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {historySummary.sorted.map((b, i) => (
                        <tr key={b.id || i} className="hover:bg-slate-50">
                          <td className="py-2 px-2.5 text-slate-600 whitespace-nowrap">
                            {formatDisplayDateMDY(b.date) || '—'}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-500">{b.seasonId}</td>
                          <td className="py-2 px-2.5 font-semibold text-slate-800">
                            {b.competitionName}
                          </td>
                          <td className="py-2 px-2 text-center font-bold text-red-900">
                            {b.weight}
                          </td>
                          <td className="py-2 px-2.5 text-slate-600">{b.round || '—'}</td>
                          <td className="py-2 px-2.5 text-slate-900">
                            <strong>{b.opponentName}</strong>
                            {b.opponentSchool && (
                              <span className="text-slate-500"> ({b.opponentSchool})</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-extrabold">
                            <span
                              className={
                                b.result === 'W' ? 'text-emerald-700' : 'text-rose-700'
                              }
                            >
                              {b.result}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 font-mono font-bold text-[#002F6C]">
                            {b.scoreDetail}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SIDEARM LEADERBOARD HTML MODAL */}
      {showHtmlModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full p-5 shadow-2xl space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-red-950">
                Sidearm Sports Record Book HTML
              </h3>
              <button
                type="button"
                onClick={() => setShowHtmlModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="overflow-y-auto flex-1 border border-slate-200 rounded-lg p-4 bg-slate-50">
              <div dangerouslySetInnerHTML={{ __html: leaderboardHtml }} />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `gettysburg_records_${recordTab}_${category}.html`,
                    leaderboardHtml,
                    'text/html;charset=utf-8;'
                  )
                }
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                Download .HTML
              </button>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(leaderboardHtml);
                  onNotify?.('Copied Sidearm Record Book HTML to clipboard.');
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                Copy HTML to Clipboard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
