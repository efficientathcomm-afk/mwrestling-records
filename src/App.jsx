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
  FileSpreadsheet,
  Copy,
  Code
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

  for (const s of allSeries) {
    const pool = [s.title, ...(s.aliases || [])].map(normalizePersonKey);
    if (pool.includes(norm)) {
      return { matchType: 'exact', series: s, canonicalTitle: s.title };
    }
  }

  const fuzzy = allSeries.find((s) => {
    const sNorm = normalizePersonKey(s.title);
    return (
      s.eventType === eventType &&
      (levenshtein(norm, sNorm) <= 3 || sNorm.includes(norm) || norm.includes(sNorm))
    );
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

function getPlaceBadgeClass(placeStr) {
  const p = String(placeStr || '').toLowerCase();
  if (p.startsWith('1st')) return 'bg-amber-400 text-amber-950 border border-amber-500';
  if (p.startsWith('2nd')) return 'bg-slate-200 text-slate-900 border border-slate-400';
  if (p.startsWith('3rd')) return 'bg-orange-200 text-orange-950 border border-orange-400';
  return 'bg-sky-100 text-sky-900 border border-sky-300';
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
  if (r.includes('champ. round 1') || r === 'round 1') return 10;
  if (r.includes('cons. round 1')) return 15;
  if (r.includes('champ. round 2') || r === 'round 2') return 20;
  if (r.includes('cons. round 2')) return 25;
  if (r.includes('quarter')) return 30;
  if (r.includes('cons. round 3')) return 35;
  if (r.includes('cons. round 4')) return 40;
  if (r.includes('semi') && !r.includes('cons')) return 50;
  if (r.includes('cons. round 5')) return 55;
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
    round: headers.findIndex((h) => h === 'round'),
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
    const ourName = winMatches ? winName : loseName;
    const oppName = winMatches ? loseName || 'Bye' : winName;
    const oppSchool = winMatches ? loseTeam : winTeam;
    const outcome = parsedOutcome.method === 'BYE' ? 'BYE' : winMatches ? 'W' : 'L';

    const identity = resolveAthleteIdentity(ourName, allRoster);
    const canonicalName = identity.athlete?.name || ourName;
    const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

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
    if (b.result === 'L') box.losses++;
    const place = inferPlacementFromRound(b.round, b.result);
    if (place) box.placeFinish = place;
  }

  const wrestlerBoxes = Array.from(boxMap.values())
    .map((box) => {
      box.bouts.sort((a, b) => a.roundOrder - b.roundOrder || a.csvRowIndex - b.csvRowIndex);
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

function parsePeriodByPeriodSequence(lines) {
  // Parse TrackWrestling Print Score Sheet scoring lines into Period 1, 2, 3 (and OT)
  // Top/left wrestler actions start flush-left; bottom/right wrestler actions are indented or tab-separated.
  const periods = [
    { label: 'Period 1', top: [], bot: [] },
    { label: 'Period 2', top: [], bot: [] },
    { label: 'Period 3', top: [], bot: [] }
  ];

  const nonBlank = lines.filter((l) => l && l.trim().length > 0);
  if (!nonBlank.length) return periods;

  let currentPeriod = 0;
  nonBlank.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    // Period 2 & Period 3 typically begin when a wrestler takes choice ("Bot", "Top", "Neu", "Def")
    if (
      idx > 0 &&
      /^(Bot|Top|Neu|Def)\b/i.test(trimmed) &&
      currentPeriod < 2
    ) {
      currentPeriod++;
    }

    const hasLeadingSpace = /^\s+/.test(rawLine);
    const segments = rawLine.split(/\t+|\s{2,}/).filter((s) => s.trim().length > 0);

    if (segments.length >= 2) {
      segments.forEach((seg, sIdx) => {
        const toks = seg.trim().split(/\s+/);
        const isBot = hasLeadingSpace ? sIdx % 2 === 0 : sIdx % 2 === 1;
        if (isBot) periods[currentPeriod].bot.push(...toks);
        else periods[currentPeriod].top.push(...toks);
      });
    } else if (segments.length === 1) {
      const toks = segments[0].trim().split(/\s+/);
      if (hasLeadingSpace) periods[currentPeriod].bot.push(...toks);
      else periods[currentPeriod].top.push(...toks);
    }
  });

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
      const nonEmpty = bodyLines.map((l) => l.trim()).filter(Boolean);
      topName = nonEmpty[0] || 'Unknown';
      botName = nonEmpty[1] || 'Unknown';
      scoringLines = bodyLines.slice(2);
    }

    const ourName = gettIsTop ? topName : botName;
    const oppName = gettIsTop ? botName : topName;
    const ourTeamPts = gettIsTop ? topPts : botPts;
    const oppTeamPts = gettIsTop ? botPts : topPts;

    let outcome = 'W';
    if (ourTeamPts > oppTeamPts) outcome = 'W';
    else if (oppTeamPts > ourTeamPts) outcome = 'L';
    else {
      // Exhibition match (0-0 team points): infer winner from roster or TrackWrestling winner-first convention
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

    const telemetry = extractScoringTelemetry(scoringLines);
    const periodLog = parsePeriodByPeriodSequence(scoringLines);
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
      td: outcome === 'W' ? telemetry.td : 0,
      rv: outcome === 'W' ? telemetry.rv : 0,
      esc: outcome === 'W' ? telemetry.esc : 0,
      nf: outcome === 'W' ? telemetry.nf : 0,
      periodLog: periodLog.map((p) => ({
        label: p.label,
        ourActions: gettIsTop ? p.top : p.bot,
        oppActions: gettIsTop ? p.bot : p.top
      }))
    });
  });

  return {
    bouts: parsedBouts,
    standardCount: parsedBouts.filter((b) => !b.isExhibition).length,
    exhibitionCount: parsedBouts.filter((b) => b.isExhibition).length,
    teamScoreUs: totalUs,
    teamScoreOpp: totalOpp,
    opponentCode: gettIsTop ? botTeamCode : topTeamCode
  };
}

// ============================================================================
// 2C. TRACKWRESTLING TOURNAMENT PRINT SCORE SHEET ENRICHMENT PARSER
// ============================================================================
function extractDualColumnTelemetry(lines) {
  // TrackWrestling Print Score Sheets place top/left wrestler's actions at the start
  // of a line and bottom/right wrestler's actions after a tab or multiple spaces.
  const top = { td: 0, rv: 0, esc: 0, nf: 0 };
  const bot = { td: 0, rv: 0, esc: 0, nf: 0 };

  for (const rawLine of lines) {
    if (!rawLine || !rawLine.trim()) continue;
    // Split line into left (top wrestler) vs right (bottom wrestler) segments when tab/wide gap exists
    const segments = rawLine.split(/\t+|\s{2,}/);
    const hasLeadingIndent = /^\s+/.test(rawLine);

    segments.forEach((seg, idx) => {
      const target =
        segments.length === 1
          ? hasLeadingIndent
            ? bot
            : top
          : idx % 2 === 0 && !hasLeadingIndent
          ? top
          : bot;

      const tokens = seg.trim().split(/\s+/);
      for (const tok of tokens) {
        if (/^Td\d+$/i.test(tok)) target.td++;
        else if (/^R\d+$/i.test(tok)) target.rv++;
        else if (/^E\d+$/i.test(tok)) target.esc++;
        else if (/^N\d+$/i.test(tok)) target.nf++;
      }
    });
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

    let ourSide = null;
    if (topId.athlete && !botId.athlete) ourSide = 'top';
    else if (botId.athlete && !topId.athlete) ourSide = 'bot';
    else {
      const topNorm = normalizePersonKey(topName);
      const botNorm = normalizePersonKey(botName);
      const inEventTop = existingEventBouts.some(
        (b) => normalizePersonKey(b.wrestlerName) === topNorm
      );
      const inEventBot = existingEventBouts.some(
        (b) => normalizePersonKey(b.wrestlerName) === botNorm
      );
      if (inEventTop && !inEventBot) ourSide = 'top';
      else if (inEventBot && !inEventTop) ourSide = 'bot';
    }

    if (!ourSide) return;

    const ourRawName = ourSide === 'top' ? topName : botName;
    const oppRawName = ourSide === 'top' ? botName : topName;
    const identity = ourSide === 'top' ? topId : botId;
    const canonicalName = identity.athlete?.name || ourRawName;
    const athleteId = identity.athlete?.id || slugifyId('wrestler', canonicalName);

    const parsedRes = parseTrackDualResultLine(resultRaw);
    const colTelemetry = extractDualColumnTelemetry(scoringLines);
    const flatTelemetry = extractScoringTelemetry(scoringLines);

    // TrackWrestling tournament print sheets list winner on top (most common),
    // but some bracket views list top/bottom bracket slot regardless of winner.
    const defaultOutcome = ourSide === 'top' ? 'W' : 'L';
    const sideStats = ourSide === 'top' ? colTelemetry.top : colTelemetry.bot;
    const totalActions = sideStats.td + sideStats.rv + sideStats.esc + sideStats.nf;

    parsedEntries.push({
      entryIndex: bIdx,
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
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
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
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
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
    const payload = {
      ...comp,
      id,
      seasonId: comp.seasonId || selectedSeason,
      canonicalEventId: series.id,
      canonicalEventTitle: series.title
    };
    const next = [...competitions.filter((c) => c.id !== id), payload].sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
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

  async function commitBulkScheduleRows(rowsToCommit) {
    if (!rowsToCommit.length) return;
    const seriesMap = new Map(eventSeries.map((s) => [s.id, s]));
    const compMap = new Map(competitions.map((c) => [c.id, c]));
    const batch = writeBatch(db);

    for (const row of rowsToCommit) {
      let targetSeries = null;
      if (row.linkToSeriesId && seriesMap.has(row.linkToSeriesId)) {
        targetSeries = seriesMap.get(row.linkToSeriesId);
        targetSeries = {
          ...targetSeries,
          aliases: Array.from(
            new Set([...(targetSeries.aliases || []), canonicalizeEventTitle(row.name), row.name])
          )
        };
      } else {
        const resolved = resolveCanonicalEventSeries(row.name, row.eventType, Array.from(seriesMap.values()));
        if (resolved.series) {
          targetSeries = resolved.series;
        } else {
          const sId = slugifyId('series', resolved.canonicalTitle || row.name);
          targetSeries = {
            id: sId,
            title: resolved.canonicalTitle || row.name,
            eventType: row.eventType,
            aliases: Array.from(new Set([resolved.canonicalTitle, row.name].filter(Boolean)))
          };
        }
      }
      seriesMap.set(targetSeries.id, targetSeries);
      batch.set(doc(db, EVENTS_COLLECTION, targetSeries.id), targetSeries, { merge: true });

      const compId = slugifyId('comp', `${selectedSeason}_${row.date || 'tbd'}_${row.name}`);
      const prevComp = compMap.get(compId) || {};
      const updatedComp = {
        ...prevComp,
        id: compId,
        seasonId: selectedSeason,
        date: row.date || prevComp.date || '',
        name: row.name,
        eventType: row.eventType,
        locationType: row.locationType,
        venue: row.venue || prevComp.venue || '',
        startingWeight: row.eventType === 'dual' ? row.startingWeight || '125' : '',
        isConference: Boolean(row.isConference),
        isPostseason: Boolean(row.isPostseason),
        canonicalEventId: targetSeries.id,
        canonicalEventTitle: targetSeries.title
      };
      compMap.set(compId, updatedComp);
      batch.set(doc(db, COMP_COLLECTION, compId), updatedComp, { merge: true });
    }

    const nextSeries = Array.from(seriesMap.values()).sort((a, b) =>
      String(a.title || '').localeCompare(String(b.title || ''))
    );
    const nextComps = Array.from(compMap.values()).sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
    );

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
        nf: b.nf || 0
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
      (a, b) => (a.date || '').localeCompare(b.date || '')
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

  // --- Phase 2C: Enrich Existing Tournament Bouts with TrackWrestling Score Sheet Telemetry ---
  async function enrichTournamentBoutsWithTrack({ competition, matchedPairs }) {
    const validPairs = matchedPairs.filter((p) => p.matchedBout);
    if (!validPairs.length) return;

    const batch = writeBatch(db);
    const updatesById = new Map();

    for (const pair of validPairs) {
      const updated = {
        ...pair.matchedBout,
        td: pair.td,
        rv: pair.rv,
        esc: pair.esc,
        nf: pair.nf,
        trackEnriched: true
      };
      updatesById.set(updated.id, updated);
      batch.set(doc(db, BOUTS_COLLECTION, updated.id), updated, { merge: true });
    }

    const updatedComp = {
      ...competition,
      trackTourneyEnriched: true
    };
    batch.set(doc(db, COMP_COLLECTION, competition.id), updatedComp, { merge: true });

    const nextBouts = bouts.map((b) => updatesById.get(b.id) || b);
    const nextComps = [...competitions.filter((c) => c.id !== competition.id), updatedComp].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '')
    );

    setBouts(nextBouts);
    setCompetitions(nextComps);
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Merged TrackWrestling scoring telemetry (TD/R/E/NF) onto ${validPairs.length} bouts in ${competition.name}.`
      );
    } catch (err) {
      console.error('[mwrest] Track tournament enrich error:', err);
      setCloudStatus('error');
      setStatusBanner(`Merged locally (Firestore error: ${err?.message})`);
    }
  }

  // --- Phase 2B: Save TrackWrestling Dual Print Score Sheet Bouts ---
  async function saveTrackDualBouts({ competition, parsedBouts, teamScoreUs, teamScoreOpp }) {
    const priorForDual = bouts.filter((b) => b.competitionId === competition.id);
    const batch = writeBatch(db);

    for (const old of priorForDual) {
      batch.delete(doc(db, BOUTS_COLLECTION, old.id));
    }

    const createdBouts = parsedBouts.map((b, idx) => {
      const boutId = `bout_${competition.id}_${b.isExhibition ? 'exh_' : ''}${b.weight}_${idx + 1}`;
      const docObj = {
        id: boutId,
        seasonId: competition.seasonId,
        competitionId: competition.id,
        competitionName: competition.name,
        canonicalEventId: competition.canonicalEventId || '',
        canonicalEventTitle: competition.canonicalEventTitle || competition.name,
        date: competition.date || '',
        eventType: 'dual',
        source: 'track_dual',
        boutOrder: b.boutOrder,
        weight: b.weight,
        isExhibition: Boolean(b.isExhibition),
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
        teamPtsFor: b.teamPtsFor,
        teamPtsAgainst: b.teamPtsAgainst,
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
      trackDualImported: true,
      boutCount: createdBouts.length
    };
    batch.set(doc(db, COMP_COLLECTION, competition.id), updatedComp, { merge: true });

    const nextBouts = [
      ...bouts.filter((b) => b.competitionId !== competition.id),
      ...createdBouts
    ];
    const nextComps = [...competitions.filter((c) => c.id !== competition.id), updatedComp].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '')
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
                Gettysburg Wrestling Command Center
              </h1>
              <p className="text-[11px] text-red-200/80 hidden sm:block">
                Program History and Records &bull; Dual &amp; Tournament SID Analytics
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
                        setInspectedAthlete(a);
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
            bouts={bouts}
            onGoToIngest={() => setActivePillar('ingest')}
            onNotify={setStatusBanner}
          />
        ) : (
          <PillarRoadmapView
            pillarId={activePillar}
            onBackHome={() => setActivePillar('home')}
            onOpenMaster={() => setActivePillar('master')}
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
      step: 'PILLAR 1 • ACTIVE',
      title: 'Master Data & Schedule',
      subtitle: '8-Field Roster, Cross-Season Matching & Canonical Events',
      description:
        'Manage Name, Class, Weight, Height, Hometown, High School, Major, and Pronunciation, plus tab-separated Sheets imports and event series.',
      icon: Database,
      status: 'Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${seasonRoster.length} Wrestlers • ${seasonComps.length} Events`,
      actionLabel: 'Open Master Data'
    },
    {
      id: 'ingest',
      step: 'PILLAR 2 • ACTIVE',
      title: 'Match & Tournament Ingestion',
      subtitle: 'TrackWrestling Dual Print Sheet + FloWrestling CSV Parser',
      description:
        'Paste TrackWrestling Dual Print Score Sheets (including * exhibition matches) or upload FloWrestling tournament CSV exports into master_bouts.',
      icon: Upload,
      status: 'Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${seasonBouts.length} Bouts Ingested`,
      actionLabel: 'Open Match Ingestion'
    },
    {
      id: 'boxscores',
      step: 'PILLAR 3 • ACTIVE',
      title: 'Event Box Scores & Recaps',
      subtitle: '10-Weight Dual Box Scores & Tournament Round Boxes',
      description:
        'Generate clean, crisp dual meet box scores and round-by-round tournament brackets ready for gettysburgsports.com and Sidearm Sports.',
      icon: ClipboardList,
      status: 'Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${dualStats.totalDuals} Duals • ${tourneys.length} Tourneys`,
      actionLabel: 'Open Event Box Scores'
    },
    {
      id: 'stats',
      step: 'PILLAR 4 • PHASE 4',
      title: 'Season & Career Compiler',
      subtitle: 'Team Totals, Individual Splits, Avg Win Time & Fastest Pins',
      description:
        'Compile one-step season and career statistical tables with expandable bout-by-bout logs, bonus-point rates, and fastest pin leaderboards.',
      icon: Layers,
      status: 'Planned',
      statusClass: 'bg-slate-100 text-slate-700 border-slate-300',
      metric: 'Single-Pipeline Rollups',
      actionLabel: 'View Compiler Spec'
    },
    {
      id: 'records',
      step: 'PILLAR 5 • PHASE 5',
      title: 'Record Book & Bout History',
      subtitle: 'All-Time Leaderboards & Weight-Class Filterable History',
      description:
        'Explore complete bout-by-bout athlete histories, career win streaks, and all-time school records filterable by weight class and era.',
      icon: BookOpen,
      status: 'Planned',
      statusClass: 'bg-slate-100 text-slate-700 border-slate-300',
      metric: '125–285 + Historical Weights',
      actionLabel: 'View Record Book Spec'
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
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${p.statusClass}`}
                >
                  {p.status}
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
// 5. PILLAR 1: MASTER DATA SECTION (ROSTER, SCHEDULE, EVENT SERIES, SEASONS)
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
  onCommitBulkSchedule,
  onMergeSeries,
  onDeleteComp,
  onSaveSeason,
  onNotify
}) {
  // Single Wrestler Form
  const [wName, setWName] = useState('');
  const [wClass, setWClass] = useState('Fr.');
  const [wWeight, setWWeight] = useState('125');
  const [wHeight, setWHeight] = useState('');
  const [wHometown, setWHometown] = useState('');
  const [wHighSchool, setWHighSchool] = useState('');
  const [wMajor, setWMajor] = useState('');
  const [wPronunciation, setWPronunciation] = useState('');
  const [editingAthleteId, setEditingAthleteId] = useState(null);

  // 8-Column Roster Paste Importer
  const [showRosterPaste, setShowRosterPaste] = useState(false);
  const [rosterPasteText, setRosterPasteText] = useState('');
  const [parsedRosterPreview, setParsedRosterPreview] = useState([]);

  // Carry-over & Merge Modals
  const [showCarryOverModal, setShowCarryOverModal] = useState(false);
  const [carryOverIds, setCarryOverIds] = useState([]);
  const [bumpClassOnCarryOver, setBumpClassOnCarryOver] = useState(true);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDupId, setMergeDupId] = useState('');

  // Schedule Form & Bulk Importer
  const [cDate, setCDate] = useState('');
  const [cName, setCName] = useState('');
  const [cType, setCType] = useState('dual');
  const [cLocType, setCLocType] = useState('Home');
  const [cVenue, setCVenue] = useState('');
  const [cStartWt, setCStartWt] = useState('125');
  const [cConf, setCConf] = useState(false);
  const [cPost, setCPost] = useState(false);
  const [showSchedPaste, setShowSchedPaste] = useState(false);
  const [schedPasteText, setSchedPasteText] = useState('');
  const [parsedSchedPreview, setParsedSchedPreview] = useState([]);

  // Event Series Merge
  const [seriesPrimaryId, setSeriesPrimaryId] = useState('');
  const [seriesDupId, setSeriesDupId] = useState('');

  // Season Config Form
  const [newSeasonId, setNewSeasonId] = useState('');
  const [newTdPts, setNewTdPts] = useState(3);

  function handleEditAthlete(a) {
    setEditingAthleteId(a.id);
    setWName(a.name || '');
    setWClass(a.displayClassYear || a.classYear || 'Fr.');
    setWWeight(a.displayWeight || a.weight || '125');
    setWHeight(a.height || '');
    setWHometown(a.hometown || '');
    setWHighSchool(a.highSchool || '');
    setWMajor(a.major || '');
    setWPronunciation(a.pronunciation || '');
  }

  function resetAthleteForm() {
    setEditingAthleteId(null);
    setWName('');
    setWClass('Fr.');
    setWWeight('125');
    setWHeight('');
    setWHometown('');
    setWHighSchool('');
    setWMajor('');
    setWPronunciation('');
  }

  async function handleSaveSingleAthlete(e) {
    e.preventDefault();
    if (!wName.trim()) return;
    const prev = editingAthleteId ? allRoster.find((x) => x.id === editingAthleteId) : null;
    await onSaveWrestler({
      ...(prev || {}),
      id: editingAthleteId || slugifyId('wrestler', wName),
      name: wName.trim(),
      classYear: wClass.trim(),
      weight: normalizeWeightValue(wWeight),
      height: wHeight.trim(),
      hometown: wHometown.trim(),
      highSchool: wHighSchool.trim(),
      major: wMajor.trim(),
      pronunciation: wPronunciation.trim(),
      seasons: Array.from(new Set([...(prev?.seasons || []), selectedSeason]))
    });
    resetAthleteForm();
  }

  function handleParseRosterPaste() {
    const lines = rosterPasteText
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    const parsed = [];
    lines.forEach((line, idx) => {
      const cols = line.split('\t').map((c) => c.trim());
      if (
        idx === 0 &&
        cols[0]?.toLowerCase() === 'name' &&
        (cols[1]?.toLowerCase().includes('class') || cols[2]?.toLowerCase().includes('weight'))
      ) {
        return;
      }
      const name = cols[0] || '';
      if (!name) return;
      const identity = resolveAthleteIdentity(name, allRoster);
      parsed.push({
        key: `${idx}_${name}`,
        name,
        classYear: cols[1] || '',
        weight: normalizeWeightValue(cols[2] || '125'),
        height: cols[3] || '',
        hometown: cols[4] || '',
        highSchool: cols[5] || '',
        major: cols[6] || '',
        pronunciation: cols[7] || '',
        matchType: identity.matchType,
        linkToAthleteId: identity.athlete?.id || ''
      });
    });
    setParsedRosterPreview(parsed);
  }

  function handleParseSchedulePaste() {
    const lines = schedPasteText
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    const parsed = [];
    lines.forEach((line, idx) => {
      const cols = line.split('\t').map((c) => c.trim());
      if (
        idx === 0 &&
        (cols[0]?.toLowerCase() === 'date' || cols[1]?.toLowerCase().includes('event'))
      ) {
        return;
      }
      const rawDate = cols[0] || '';
      const rawName = cols[1] || '';
      if (!rawName) return;
      const rawType = (cols[2] || '').toLowerCase();
      const eventType =
        rawType.includes('tour') ||
        rawType.includes('inv') ||
        rawType.includes('open') ||
        /invitational|open|classic|championship|regionals|ncaa|futures/i.test(rawName)
          ? 'tournament'
          : 'dual';
      const locRaw = (cols[3] || '').toLowerCase();
      const locationType = locRaw.includes('away')
        ? 'Away'
        : locRaw.includes('neut')
        ? 'Neutral'
        : 'Home';
      const venue = cols[4] || '';
      const startWt = normalizeWeightValue(cols[5] || '125');
      const isConf = /^(y|yes|true|1|cc)$/i.test(cols[6] || '');
      const isPost = /^(y|yes|true|1|post)$/i.test(cols[7] || '');
      const resolved = resolveCanonicalEventSeries(rawName, eventType, eventSeries);
      parsed.push({
        key: `${idx}_${rawName}`,
        date: normalizeScheduleDate(rawDate, selectedSeason),
        name: rawName,
        eventType,
        locationType,
        venue,
        startingWeight: startWt,
        isConference: isConf,
        isPostseason: isPost,
        matchType: resolved.matchType,
        linkToSeriesId: resolved.series?.id || ''
      });
    });
    setParsedSchedPreview(parsed);
  }

  const returningCandidates = useMemo(() => {
    return allRoster
      .filter((a) => !(a.seasons || []).includes(selectedSeason))
      .sort((a, b) => String(a.lastName || a.name).localeCompare(String(b.lastName || b.name)));
  }, [allRoster, selectedSeason]);

  return (
    <div className="space-y-5">
      {/* SUB-NAVIGATION BAR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'roster', label: `Roster (${seasonRoster.length})`, icon: Users },
            { id: 'schedule', label: `Schedule (${seasonComps.length})`, icon: Calendar },
            { id: 'series', label: `Event Series (${eventSeries.length})`, icon: Flag },
            { id: 'seasons', label: `Seasons (${seasons.length})`, icon: Layers }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMasterSection(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                masterSection === tab.id
                  ? 'bg-red-900 text-white border-red-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {renderLucideIcon(tab.icon, 'h-3.5 w-3.5')}
              {tab.label}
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
      {/* TAB A: 8-FIELD ROSTER & IMPORTER                                  */}
      {/* ================================================================= */}
      {masterSection === 'roster' && (
        <div className="space-y-5">
          {/* Action Toolbar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowRosterPaste((v) => !v)}
                className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
              >
                {renderLucideIcon(FileSpreadsheet, 'h-3.5 w-3.5')}
                {showRosterPaste ? 'Hide 8-Column Paste' : 'Paste 8-Column Roster (Excel/Sheets)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCarryOverIds(returningCandidates.map((c) => c.id));
                  setShowCarryOverModal(true);
                }}
                className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
              >
                {renderLucideIcon(UserPlus, 'h-3.5 w-3.5')}
                Carry Over Returners ({returningCandidates.length})
              </button>
              <button
                type="button"
                onClick={() => setShowMergeModal(true)}
                className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
              >
                {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
                Merge Duplicates
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                const header =
                  'Name\tClass\tWeight\tHeight\tHometown\tHigh School\tMajor\tPronunciation';
                const rows = seasonRoster.map((w) =>
                  [
                    w.name,
                    w.displayClassYear || w.classYear || '',
                    w.displayWeight || w.weight || '',
                    w.height || '',
                    w.hometown || '',
                    w.highSchool || '',
                    w.major || '',
                    w.pronunciation || ''
                  ].join('\t')
                );
                downloadTextFile(`roster_${selectedSeason}.tsv`, [header, ...rows].join('\n'));
                onNotify?.(`Exported ${seasonRoster.length} athletes to TSV.`);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-red-900 px-3 py-1.5 rounded border border-slate-300 bg-slate-50 cursor-pointer"
            >
              {renderLucideIcon(Download, 'h-3.5 w-3.5')}
              Export TSV
            </button>
          </div>

          {/* 8-Column Paste Drawer */}
          {showRosterPaste && (
            <div className="bg-white rounded-xl border border-amber-300 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-red-950">
                    8-Column Tab-Separated Roster Importer ({selectedSeason})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Columns: <strong>Name | Class | Weight | Height | Hometown | High School | Major | Pronunciation</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRosterPaste(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  {renderLucideIcon(X, 'h-4 w-4')}
                </button>
              </div>
              <textarea
                rows={6}
                value={rosterPasteText}
                onChange={(e) => setRosterPasteText(e.target.value)}
                placeholder="Paste rows directly from Excel or Google Sheets..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleParseRosterPaste}
                  className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                >
                  Preview &amp; Match Athletes
                </button>
                {parsedRosterPreview.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onCommitBulkRoster(parsedRosterPreview);
                      setParsedRosterPreview([]);
                      setRosterPasteText('');
                      setShowRosterPaste(false);
                    }}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                  >
                    Commit {parsedRosterPreview.length} Athletes to {selectedSeason}
                  </button>
                )}
              </div>

              {parsedRosterPreview.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-600 uppercase sticky top-0">
                      <tr>
                        <th className="py-1.5 px-2 text-left">Name</th>
                        <th className="py-1.5 px-2 text-left">Cl.</th>
                        <th className="py-1.5 px-2 text-left">Wt.</th>
                        <th className="py-1.5 px-2 text-left">Hometown</th>
                        <th className="py-1.5 px-2 text-left">Major</th>
                        <th className="py-1.5 px-2 text-left">Pronunciation</th>
                        <th className="py-1.5 px-2 text-left">Identity Match</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedRosterPreview.map((r, i) => (
                        <tr key={r.key}>
                          <td className="py-1.5 px-2 font-bold">{r.name}</td>
                          <td className="py-1.5 px-2">{r.classYear}</td>
                          <td className="py-1.5 px-2">{r.weight}</td>
                          <td className="py-1.5 px-2">{r.hometown}</td>
                          <td className="py-1.5 px-2">{r.major}</td>
                          <td className="py-1.5 px-2 italic text-slate-500">{r.pronunciation}</td>
                          <td className="py-1.5 px-2">
                            <select
                              value={r.linkToAthleteId}
                              onChange={(e) => {
                                const val = e.target.value;
                                setParsedRosterPreview((prev) =>
                                  prev.map((item, idx) =>
                                    idx === i ? { ...item, linkToAthleteId: val } : item
                                  )
                                );
                              }}
                              className="border border-slate-300 rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="">+ Create New Athlete</option>
                              {allRoster.map((a) => (
                                <option key={a.id} value={a.id}>
                                  Link: {a.name} ({a.weight})
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Single Wrestler Editor + Roster Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={handleSaveSingleAthlete}
              className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="font-extrabold text-red-950 uppercase">
                  {editingAthleteId ? 'Edit Wrestler' : 'Add Wrestler'}
                </h3>
                {editingAthleteId && (
                  <button
                    type="button"
                    onClick={resetAthleteForm}
                    className="text-slate-500 hover:text-slate-800 underline"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Full Name *</label>
                <input
                  required
                  type="text"
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="Toby Eveleth"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Class</label>
                  <select
                    value={wClass}
                    onChange={(e) => setWClass(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  >
                    {['Fr.', 'So.', 'Jr.', 'Sr.', 'Gr.'].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Weight</label>
                  <select
                    value={wWeight}
                    onChange={(e) => setWWeight(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  >
                    {WEIGHT_CLASSES.map((wt) => (
                      <option key={wt} value={wt}>
                        {wt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Height</label>
                  <input
                    type="text"
                    value={wHeight}
                    onChange={(e) => setWHeight(e.target.value)}
                    placeholder="5-9"
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Hometown</label>
                <input
                  type="text"
                  value={wHometown}
                  onChange={(e) => setWHometown(e.target.value)}
                  placeholder="Gettysburg, Pa."
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-0.5">High School</label>
                <input
                  type="text"
                  value={wHighSchool}
                  onChange={(e) => setWHighSchool(e.target.value)}
                  placeholder="Gettysburg Area"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Major</label>
                <input
                  type="text"
                  value={wMajor}
                  onChange={(e) => setWMajor(e.target.value)}
                  placeholder="Business, Organizations, and Management"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Pronunciation</label>
                <input
                  type="text"
                  value={wPronunciation}
                  onChange={(e) => setWPronunciation(e.target.value)}
                  placeholder="EV-uh-leth"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold py-2 rounded-md cursor-pointer"
              >
                {editingAthleteId ? 'Update Wrestler' : `Add to ${selectedSeason} Roster`}
              </button>
            </form>

            <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-red-950 text-white uppercase text-[11px]">
                    <th className="py-2 px-2.5 text-center">Wt.</th>
                    <th className="py-2 px-2.5 text-left">Name</th>
                    <th className="py-2 px-2 text-center">Cl.</th>
                    <th className="py-2 px-2 text-center">Ht.</th>
                    <th className="py-2 px-2.5 text-left">Hometown / HS</th>
                    <th className="py-2 px-2.5 text-left">Major</th>
                    <th className="py-2 px-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {seasonRoster.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No wrestlers assigned to {selectedSeason} yet.
                      </td>
                    </tr>
                  ) : (
                    seasonRoster.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50">
                        <td className="py-2 px-2.5 text-center font-extrabold text-red-900">
                          {w.displayWeight}
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="font-bold text-slate-900">{w.name}</div>
                          {w.pronunciation && (
                            <div className="text-[10px] italic text-slate-500">
                              ({w.pronunciation})
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center">{w.displayClassYear || '—'}</td>
                        <td className="py-2 px-2 text-center">{w.height || '—'}</td>
                        <td className="py-2 px-2.5 text-slate-600">
                          <div>{w.hometown || '—'}</div>
                          {w.highSchool && (
                            <div className="text-[10px] text-slate-400">{w.highSchool}</div>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-slate-600">{w.major || '—'}</td>
                        <td className="py-2 px-2 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() => handleEditAthlete(w)}
                            className="text-red-900 hover:underline font-bold px-1.5 py-0.5 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteWrestler(w.id)}
                            className="text-slate-400 hover:text-rose-700 p-1 cursor-pointer"
                            title="Delete Wrestler"
                          >
                            {renderLucideIcon(Trash2, 'h-3.5 w-3.5 inline')}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Carry-Over Returners Modal */}
          {showCarryOverModal && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                  <h3 className="text-sm font-extrabold text-red-950">
                    Carry Over Returning Wrestlers to {selectedSeason}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowCarryOverModal(false)}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    {renderLucideIcon(X, 'h-4 w-4')}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={bumpClassOnCarryOver}
                    onChange={(e) => setBumpClassOnCarryOver(e.target.checked)}
                  />
                  Advance academic class year automatically (Fr. &rarr; So. &rarr; Jr. &rarr; Sr.)
                </label>
                <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                  {returningCandidates.length === 0 ? (
                    <div className="p-4 text-center text-slate-500">
                      All master roster athletes are already on {selectedSeason}.
                    </div>
                  ) : (
                    returningCandidates.map((c) => (
                      <label key={c.id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={carryOverIds.includes(c.id)}
                          onChange={(e) => {
                            setCarryOverIds((prev) =>
                              e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                            );
                          }}
                        />
                        <span className="font-bold">{c.name}</span>
                        <span className="text-slate-500">
                          ({c.weight} lbs • {c.classYear || '—'})
                        </span>
                      </label>
                    ))
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCarryOverModal(false)}
                    className="px-3 py-1.5 rounded text-xs font-bold bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onCarryOverReturners(carryOverIds, bumpClassOnCarryOver);
                      setShowCarryOverModal(false);
                    }}
                    className="px-4 py-1.5 rounded text-xs font-bold bg-red-900 text-white"
                  >
                    Add {carryOverIds.length} Returners
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Merge Duplicate Athletes Modal */}
          {showMergeModal && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h3 className="text-sm font-extrabold text-red-950">Merge Duplicate Athletes</h3>
                  <button type="button" onClick={() => setShowMergeModal(false)}>
                    {renderLucideIcon(X, 'h-4 w-4')}
                  </button>
                </div>
                <div>
                  <label className="block font-bold mb-1">Keep Primary Record:</label>
                  <select
                    value={mergePrimaryId}
                    onChange={(e) => setMergePrimaryId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5"
                  >
                    <option value="">Select primary athlete...</option>
                    {allRoster.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.weight})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">Merge &amp; Remove Duplicate:</label>
                  <select
                    value={mergeDupId}
                    onChange={(e) => setMergeDupId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5"
                  >
                    <option value="">Select duplicate athlete...</option>
                    {allRoster.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.weight})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowMergeModal(false)}
                    className="px-3 py-1.5 rounded bg-slate-100 font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onMergeAthletes(mergePrimaryId, mergeDupId);
                      setShowMergeModal(false);
                    }}
                    className="px-4 py-1.5 rounded bg-red-900 text-white font-bold"
                  >
                    Merge Records
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB B: SCHEDULE & MASS IMPORTER                                   */}
      {/* ================================================================= */}
      {masterSection === 'schedule' && (
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowSchedPaste((v) => !v)}
              className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
            >
              {renderLucideIcon(FileSpreadsheet, 'h-3.5 w-3.5')}
              {showSchedPaste ? 'Hide Mass Schedule Importer' : 'Mass Import Schedule (Excel/Sheets)'}
            </button>
            <span className="text-xs text-slate-500">
              {seasonComps.length} events scheduled for {selectedSeason}
            </span>
          </div>

          {showSchedPaste && (
            <div className="bg-white rounded-xl border border-amber-300 p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-extrabold text-red-950">
                Tab-Separated Schedule Importer ({selectedSeason})
              </h3>
              <p className="text-xs text-slate-500">
                Columns: <strong>Date | Event / Opponent | Type | Site | Venue | Start Wt | CC | Post</strong>
              </p>
              <textarea
                rows={6}
                value={schedPasteText}
                onChange={(e) => setSchedPasteText(e.target.value)}
                placeholder="11/7/2026&#9;Messiah Petrofes Invitational&#9;Tournament&#9;Away&#9;Mechanicsburg, Pa."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleParseSchedulePaste}
                  className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                >
                  Preview Schedule Rows
                </button>
                {parsedSchedPreview.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onCommitBulkSchedule(parsedSchedPreview);
                      setParsedSchedPreview([]);
                      setSchedPasteText('');
                      setShowSchedPaste(false);
                    }}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                  >
                    Import {parsedSchedPreview.length} Events
                  </button>
                )}
              </div>

              {parsedSchedPreview.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-60">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-600 uppercase">
                      <tr>
                        <th className="py-1.5 px-2 text-left">Date</th>
                        <th className="py-1.5 px-2 text-left">Event / Opponent</th>
                        <th className="py-1.5 px-2 text-left">Type</th>
                        <th className="py-1.5 px-2 text-left">Site</th>
                        <th className="py-1.5 px-2 text-left">Canonical Series</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedSchedPreview.map((r, i) => (
                        <tr key={r.key}>
                          <td className="py-1.5 px-2 font-mono">{r.date}</td>
                          <td className="py-1.5 px-2 font-bold">{r.name}</td>
                          <td className="py-1.5 px-2 uppercase">{r.eventType}</td>
                          <td className="py-1.5 px-2">{r.locationType}</td>
                          <td className="py-1.5 px-2">
                            <select
                              value={r.linkToSeriesId}
                              onChange={(e) => {
                                const val = e.target.value;
                                setParsedSchedPreview((prev) =>
                                  prev.map((it, idx) =>
                                    idx === i ? { ...it, linkToSeriesId: val } : it
                                  )
                                );
                              }}
                              className="border border-slate-300 rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="">+ Auto-Create Series</option>
                              {eventSeries.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.title}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!cName.trim()) return;
                await onSaveComp({
                  seasonId: selectedSeason,
                  date: cDate,
                  name: cName.trim(),
                  eventType: cType,
                  locationType: cLocType,
                  venue: cVenue.trim(),
                  startingWeight: cType === 'dual' ? cStartWt : '',
                  isConference: cConf,
                  isPostseason: cPost
                });
                setCName('');
                setCVenue('');
              }}
              className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2.5 text-xs"
            >
              <h3 className="font-extrabold text-red-950 uppercase border-b border-slate-100 pb-2">
                Add Single Event
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Date</label>
                  <input
                    type="date"
                    value={cDate}
                    onChange={(e) => setCDate(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Type</label>
                  <select
                    value={cType}
                    onChange={(e) => setCType(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value="dual">Dual Meet</option>
                    <option value="tournament">Tournament</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Event / Opponent *</label>
                <input
                  required
                  type="text"
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="vs. Shippensburg or Petrofes Invitational"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Site</label>
                  <select
                    value={cLocType}
                    onChange={(e) => setCLocType(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value="Home">Home</option>
                    <option value="Away">Away</option>
                    <option value="Neutral">Neutral</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-0.5">Start Wt.</label>
                  <select
                    value={cStartWt}
                    onChange={(e) => setCStartWt(e.target.value)}
                    disabled={cType !== 'dual'}
                    className="w-full rounded border border-slate-300 px-2 py-1.5"
                  >
                    {WEIGHT_CLASSES.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-0.5">Venue / City</label>
                <input
                  type="text"
                  value={cVenue}
                  onChange={(e) => setCVenue(e.target.value)}
                  placeholder="Bream Gym • Gettysburg, Pa."
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div className="flex gap-4 pt-1">
                <label className="flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={cConf}
                    onChange={(e) => setCConf(e.target.checked)}
                  />
                  Centennial Conf.
                </label>
                <label className="flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={cPost}
                    onChange={(e) => setCPost(e.target.checked)}
                  />
                  Postseason
                </label>
              </div>
              <button
                type="submit"
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold py-2 rounded-md cursor-pointer"
              >
                Save Event
              </button>
            </form>

            <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-red-950 text-white uppercase text-[11px]">
                    <th className="py-2 px-2.5 text-left">Date</th>
                    <th className="py-2 px-2.5 text-left">Event / Opponent</th>
                    <th className="py-2 px-2 text-center">Type</th>
                    <th className="py-2 px-2 text-center">Site</th>
                    <th className="py-2 px-2.5 text-left">Result</th>
                    <th className="py-2 px-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {seasonComps.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No events scheduled for {selectedSeason}.
                      </td>
                    </tr>
                  ) : (
                    seasonComps.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2 px-2.5 font-mono text-slate-600">{c.date || 'TBD'}</td>
                        <td className="py-2 px-2.5">
                          <div className="font-bold text-slate-900">{c.name}</div>
                          {c.venue && <div className="text-[10px] text-slate-400">{c.venue}</div>}
                        </td>
                        <td className="py-2 px-2 text-center uppercase text-[10px] font-bold">
                          {c.eventType}
                        </td>
                        <td className="py-2 px-2 text-center text-slate-600">{c.locationType}</td>
                        <td className="py-2 px-2.5 font-bold text-slate-700">
                          {c.eventType === 'dual' && c.teamScoreUs != null
                            ? `${c.teamScoreUs}-${c.teamScoreOpp}`
                            : c.boutCount
                            ? `${c.boutCount} bouts`
                            : '—'}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteComp(c.id)}
                            className="text-slate-400 hover:text-rose-700 p-1 cursor-pointer"
                          >
                            {renderLucideIcon(Trash2, 'h-3.5 w-3.5 inline')}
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
      )}

      {/* ================================================================= */}
      {/* TAB C: CANONICAL EVENT SERIES                                     */}
      {/* ================================================================= */}
      {masterSection === 'series' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4 text-xs">
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 pb-4">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Keep Primary Series</label>
              <select
                value={seriesPrimaryId}
                onChange={(e) => setSeriesPrimaryId(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5"
              >
                <option value="">Select primary...</option>
                {eventSeries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.eventType})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Merge Duplicate Series</label>
              <select
                value={seriesDupId}
                onChange={(e) => setSeriesDupId(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5"
              >
                <option value="">Select duplicate...</option>
                {eventSeries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.eventType})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => onMergeSeries(seriesPrimaryId, seriesDupId)}
              className="bg-red-900 hover:bg-red-800 text-white font-bold px-4 py-1.5 rounded cursor-pointer"
            >
              Merge Series
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {eventSeries.map((s) => {
              const linkedCount = allCompetitions.filter((c) => c.canonicalEventId === s.id).length;
              return (
                <div key={s.id} className="py-2 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900">{s.title}</span>{' '}
                    <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      {s.eventType}
                    </span>
                  </div>
                  <span className="text-slate-500">{linkedCount} scheduled appearances</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB D: SEASONS & RULES                                            */}
      {/* ================================================================= */}
      {masterSection === 'seasons' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newSeasonId.trim()) return;
              await onSaveSeason({
                seasonId: newSeasonId.trim(),
                label: newSeasonId.trim(),
                tdPoints: newTdPts,
                weightClasses: WEIGHT_CLASSES,
                isActive: false
              });
              setNewSeasonId('');
            }}
            className="flex flex-wrap items-end gap-3 border-b border-slate-200 pb-4"
          >
            <div>
              <label className="block font-bold text-slate-700 mb-1">Season ID (e.g. 2027-28)</label>
              <input
                type="text"
                value={newSeasonId}
                onChange={(e) => setNewSeasonId(e.target.value)}
                placeholder="2027-28"
                className="border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Takedown Points</label>
              <select
                value={newTdPts}
                onChange={(e) => setNewTdPts(Number(e.target.value))}
                className="border border-slate-300 rounded px-2.5 py-1.5"
              >
                <option value={3}>3-Point Takedown (2023-24+)</option>
                <option value={2}>2-Point Takedown (Historical)</option>
              </select>
            </div>
            <button
              type="submit"
              className="bg-red-900 hover:bg-red-800 text-white font-bold px-4 py-1.5 rounded cursor-pointer"
            >
              Add Season
            </button>
          </form>

          <div className="divide-y divide-slate-100">
            {seasons.map((s) => (
              <div key={s.seasonId} className="py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-extrabold text-sm text-red-950">{s.label}</span>
                  <span className="ml-2 text-slate-500">
                    ({s.tdPoints || 3}-pt TD • {(s.weightClasses || WEIGHT_CLASSES).length} weights)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSeason(s.seasonId)}
                  className="text-red-900 font-bold hover:underline cursor-pointer"
                >
                  Switch View
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. PILLAR 2: MATCH & TOURNAMENT INGESTION (FLO CSV + TRACK SCORE SHEETS)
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
  onGoToSchedule
}) {
  const [ingestMode, setIngestMode] = useState('dual'); // 'dual' | 'tournament'

  // --- Dual Meet State ---
  const dualEvents = useMemo(
    () => seasonComps.filter((c) => c.eventType === 'dual'),
    [seasonComps]
  );
  const [selectedDualId, setSelectedDualId] = useState('');
  const activeDual = useMemo(
    () => dualEvents.find((d) => d.id === selectedDualId) || dualEvents[0] || null,
    [dualEvents, selectedDualId]
  );
  const [gettysburgSide, setGettysburgSide] = useState('auto');
  const [dualRawText, setDualRawText] = useState('');
  const [dualParseResult, setDualParseResult] = useState(null);
  const [savingDual, setSavingDual] = useState(false);

  // --- Tournament CSV + Track Enrichment State ---
  const tourneyEvents = useMemo(
    () => seasonComps.filter((c) => c.eventType === 'tournament'),
    [seasonComps]
  );
  const [selectedTourneyId, setSelectedTourneyId] = useState('');
  const activeTourney = useMemo(
    () => tourneyEvents.find((t) => t.id === selectedTourneyId) || tourneyEvents[0] || null,
    [tourneyEvents, selectedTourneyId]
  );
  const [targetSchool, setTargetSchool] = useState('Gettysburg');
  const [floRawText, setFloRawText] = useState('');
  const [floParseResult, setFloParseResult] = useState(null);
  const [tourneyFinish, setTourneyFinish] = useState('');
  const [tourneyPts, setTourneyPts] = useState('');
  const [savingFlo, setSavingFlo] = useState(false);

  // Step 2: TrackWrestling Tournament Print Score Sheet Enrichment
  const [trackTourneyText, setTrackTourneyText] = useState('');
  const [trackEnrichPreview, setTrackEnrichPreview] = useState(null);
  const [savingEnrich, setSavingEnrich] = useState(false);

  const savedTourneyBouts = useMemo(() => {
    if (!activeTourney) return [];
    return existingBouts.filter((b) => b.competitionId === activeTourney.id);
  }, [existingBouts, activeTourney]);

  function handleParseDual() {
    if (!dualRawText.trim()) return;
    const res = parseTrackDualScoreSheet(dualRawText, {
      allRoster,
      gettysburgSide
    });
    setDualParseResult(res);
  }

  async function handleCommitDual() {
    if (!activeDual || !dualParseResult || dualParseResult.error) return;
    setSavingDual(true);
    try {
      await onSaveTrackDual({
        competition: activeDual,
        parsedBouts: dualParseResult.bouts,
        teamScoreUs: dualParseResult.teamScoreUs,
        teamScoreOpp: dualParseResult.teamScoreOpp
      });
    } finally {
      setSavingDual(false);
    }
  }

  function handleParseFloCsv(raw = floRawText) {
    if (!raw.trim()) return;
    const res = parseFloWrestlingTournamentCsv(raw, {
      targetSchool,
      allRoster
    });
    setFloParseResult(res);
  }

  function handleCsvFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target?.result || '');
      setFloRawText(text);
      handleParseFloCsv(text);
    };
    reader.readAsText(file);
  }

  async function handleCommitFloCsv() {
    if (!activeTourney || !floParseResult || floParseResult.error) return;
    setSavingFlo(true);
    try {
      await onSaveFloTournament({
        competition: activeTourney,
        parsedBouts: floParseResult.bouts,
        tournamentFinish: tourneyFinish,
        tournamentTeamPts: tourneyPts
      });
    } finally {
      setSavingFlo(false);
    }
  }

  function handleParseTrackTournament() {
    if (!trackTourneyText.trim() || !activeTourney) return;
    const res = parseTrackTournamentScoreSheet(trackTourneyText, {
      allRoster,
      existingEventBouts: savedTourneyBouts
    });
    setTrackEnrichPreview(res);
  }

  async function handleCommitTrackEnrich() {
    if (!activeTourney || !trackEnrichPreview || trackEnrichPreview.error) return;
    setSavingEnrich(true);
    try {
      await onEnrichTournamentBoutsWithTrack({
        competition: activeTourney,
        matchedPairs: trackEnrichPreview.gettysburgEntries
      });
    } finally {
      setSavingEnrich(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* MODE SWITCHER & SEASON SELECTOR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setIngestMode('dual')}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition cursor-pointer ${
              ingestMode === 'dual'
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Dual Meet Score Sheet (TrackWrestling)
          </button>
          <button
            type="button"
            onClick={() => setIngestMode('tournament')}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition cursor-pointer ${
              ingestMode === 'tournament'
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Tournament CSV (FloWrestling) + Track Enrichment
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
      </div>

      {/* ================================================================= */}
      {/* MODE 1: DUAL MEET PRINT SCORE SHEET PARSER                        */}
      {/* ================================================================= */}
      {ingestMode === 'dual' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          {dualEvents.length === 0 ? (
            <div className="text-center py-6 space-y-3 text-xs">
              <p className="text-slate-600">
                No dual meets scheduled for {selectedSeason} yet. Add your duals in Pillar 1 first.
              </p>
              <button
                type="button"
                onClick={onGoToSchedule}
                className="bg-red-900 text-white font-bold px-4 py-2 rounded-md cursor-pointer"
              >
                Go to Schedule (Pillar 1)
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT COLUMN: INPUTS */}
              <div className="lg:col-span-5 space-y-3.5 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Select Scheduled Dual Meet
                  </label>
                  <select
                    value={activeDual?.id || ''}
                    onChange={(e) => setSelectedDualId(e.target.value)}
                    className="w-full border border-slate-300 rounded-md px-3 py-2 font-bold text-red-950"
                  >
                    {dualEvents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.date || 'TBD'} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Gettysburg Column Orientation
                  </label>
                  <select
                    value={gettysburgSide}
                    onChange={(e) => setGettysburgSide(e.target.value)}
                    className="w-full border border-slate-300 rounded-md px-3 py-2"
                  >
                    <option value="auto">Auto-Detect (GETT / GC Header)</option>
                    <option value="left">Top / Left Wrestler</option>
                    <option value="right">Bottom / Right Wrestler</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Paste TrackWrestling Dual Print Score Sheet (including * Extra Matches)
                  </label>
                  <textarea
                    rows={12}
                    value={dualRawText}
                    onChange={(e) => setDualRawText(e.target.value)}
                    placeholder="Paste full TrackWrestling Print Score Sheet table here..."
                    className="w-full rounded-lg border border-slate-300 p-3 text-xs font-mono"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleParseDual}
                    className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                  >
                    Parse Dual Score Sheet
                  </button>
                  {dualParseResult && !dualParseResult.error && (
                    <button
                      type="button"
                      disabled={savingDual}
                      onClick={handleCommitDual}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                    >
                      {savingDual
                        ? 'Saving...'
                        : `Save ${dualParseResult.bouts.length} Dual Bouts (${dualParseResult.teamScoreUs}-${dualParseResult.teamScoreOpp})`}
                    </button>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: LIVE PARSED DUAL PREVIEW */}
              <div className="lg:col-span-7 space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Live Parsed Dual Preview
                </div>

                {!dualParseResult ? (
                  <div className="border border-dashed border-slate-300 rounded-xl p-10 text-center text-xs text-slate-500">
                    Paste a TrackWrestling Dual Print Score Sheet on the left and click{' '}
                    <strong>Parse Dual Score Sheet</strong> to preview all 10 weights, extra
                    exhibition matches, and period-by-period scoring logs here.
                  </div>
                ) : dualParseResult.error ? (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                    {dualParseResult.error}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs">
                      <span className="font-extrabold text-amber-400">
                        Team Score: Gettysburg {dualParseResult.teamScoreUs},{' '}
                        {dualParseResult.opponentCode} {dualParseResult.teamScoreOpp}
                      </span>
                      <span>
                        Varsity: <strong>{dualParseResult.standardCount}</strong> &bull; Extra/Exh:{' '}
                        <strong>{dualParseResult.exhibitionCount}</strong>
                      </span>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 uppercase border-b border-slate-200">
                            <th className="py-1.5 px-2 text-center">Wt.</th>
                            <th className="py-1.5 px-2 text-left">Gettysburg Wrestler</th>
                            <th className="py-1.5 px-2 text-left">Opponent</th>
                            <th className="py-1.5 px-2 text-center">W/L</th>
                            <th className="py-1.5 px-2 text-left">Result</th>
                            <th className="py-1.5 px-2 text-center">Team Pts</th>
                            <th className="py-1.5 px-2 text-center">Period Log</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dualParseResult.bouts.map((b) => (
                            <tr
                              key={b.boutOrder}
                              className={b.isExhibition ? 'bg-amber-50/50' : ''}
                            >
                              <td className="py-1.5 px-2 text-center font-extrabold text-red-900">
                                {b.isExhibition ? `*${b.weight}` : b.weight}
                              </td>
                              <td className="py-1.5 px-2 font-bold">{b.wrestlerName}</td>
                              <td className="py-1.5 px-2">{b.opponentName}</td>
                              <td className="py-1.5 px-2 text-center font-extrabold">
                                <span
                                  className={
                                    b.result === 'W' ? 'text-emerald-700' : 'text-rose-700'
                                  }
                                >
                                  {b.result}
                                </span>
                              </td>
                              <td className="py-1.5 px-2 font-mono">{b.scoreDetail}</td>
                              <td className="py-1.5 px-2 text-center">
                                {b.isExhibition ? 'EXH' : `${b.teamPtsFor}-${b.teamPtsAgainst}`}
                              </td>
                              <td className="py-1.5 px-2 text-center text-slate-500">
                                {(b.periodLog || []).reduce(
                                  (acc, p) =>
                                    acc +
                                    (p.ourActions?.length || 0) +
                                    (p.oppActions?.length || 0),
                                  0
                                )}{' '}
                                events
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODE 2: TOURNAMENT FLO CSV + TRACK SCORE SHEET ENRICHMENT         */}
      {/* ================================================================= */}
      {ingestMode === 'tournament' && (
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            {tourneyEvents.length === 0 ? (
              <div className="text-center py-6 space-y-3 text-xs">
                <p className="text-slate-600">
                  No tournaments scheduled for {selectedSeason} yet.
                </p>
                <button
                  type="button"
                  onClick={onGoToSchedule}
                  className="bg-red-900 text-white font-bold px-4 py-2 rounded-md cursor-pointer"
                >
                  Go to Schedule (Pillar 1)
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* LEFT COLUMN: FLO CSV UPLOAD & PASTE */}
                <div className="lg:col-span-5 space-y-3.5 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <h3 className="text-sm font-extrabold text-red-950">
                      Step 1: FloWrestling Tournament CSV
                    </h3>
                    <span className="text-slate-500">{savedTourneyBouts.length} saved bouts</span>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Select Tournament
                    </label>
                    <select
                      value={activeTourney?.id || ''}
                      onChange={(e) => setSelectedTourneyId(e.target.value)}
                      className="w-full border border-slate-300 rounded-md px-3 py-2 font-bold text-red-950"
                    >
                      {tourneyEvents.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.date || 'TBD'} — {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Team Filter</label>
                      <input
                        type="text"
                        value={targetSchool}
                        onChange={(e) => setTargetSchool(e.target.value)}
                        className="w-full border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Upload CSV File</label>
                      <input
                        type="file"
                        accept=".csv,.tsv,.txt"
                        onChange={handleCsvFileUpload}
                        className="w-full text-[11px] border border-slate-300 rounded-md p-1"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Team Finish (Opt.)
                      </label>
                      <input
                        type="text"
                        value={tourneyFinish}
                        onChange={(e) => setTourneyFinish(e.target.value)}
                        placeholder="4th of 16"
                        className="w-full border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Team Points (Opt.)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        value={tourneyPts}
                        onChange={(e) => setTourneyPts(e.target.value)}
                        placeholder="98.5"
                        className="w-full border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Or Paste Raw CSV / Tab-Separated Rows
                    </label>
                    <textarea
                      rows={8}
                      value={floRawText}
                      onChange={(e) => setFloRawText(e.target.value)}
                      placeholder="Paste FloWrestling CSV export rows here..."
                      className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleParseFloCsv(floRawText)}
                      className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                    >
                      Parse FloWrestling CSV
                    </button>
                    {floParseResult && !floParseResult.error && (
                      <button
                        type="button"
                        disabled={savingFlo}
                        onClick={handleCommitFloCsv}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                      >
                        {savingFlo
                          ? 'Saving...'
                          : `Save ${floParseResult.bouts.length} Tournament Bouts`}
                      </button>
                    )}
                  </div>
                </div>

                {/* RIGHT COLUMN: LIVE TOURNAMENT PREVIEW */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                    Live Tournament Bracket &amp; Wrestler Preview
                  </div>

                  {!floParseResult ? (
                    <div className="border border-dashed border-slate-300 rounded-xl p-10 text-center text-xs text-slate-500">
                      Upload or paste a FloWrestling tournament CSV on the left to preview
                      weight-by-weight bouts, `FALL &#123;time&#125;` formatting, and Gold/Silver/Bronze/Sky
                      place-finish badges here.
                    </div>
                  ) : floParseResult.error ? (
                    <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                      {floParseResult.error}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs flex items-center justify-between">
                        <span>
                          Parsed <strong className="text-amber-400">{floParseResult.bouts.length}</strong>{' '}
                          Gettysburg bouts across{' '}
                          <strong>{floParseResult.wrestlerBoxes.length}</strong> entries
                        </span>
                        <span className="text-slate-300">
                          {floParseResult.totalCsvRows} total CSV rows
                        </span>
                      </div>

                      <div className="space-y-2.5 max-h-[34rem] overflow-y-auto pr-1">
                        {floParseResult.wrestlerBoxes.map((box) => (
                          <div
                            key={`${box.weight}_${box.athleteId}`}
                            className="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5 bg-slate-50/40"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-slate-900">
                                {box.weight} — {box.wrestlerName} ({box.wins}-{box.losses})
                              </span>
                              {box.placeFinish && (
                                <span
                                  className={`font-extrabold px-2 py-0.5 rounded text-[10px] ${getPlaceBadgeClass(
                                    box.placeFinish
                                  )}`}
                                >
                                  {box.placeFinish} Place
                                </span>
                              )}
                            </div>
                            {box.bouts.map((b) => (
                              <div
                                key={b.csvRowIndex}
                                className="flex justify-between text-[11px] text-slate-600 border-t border-slate-200/70 pt-1"
                              >
                                <span>
                                  {b.round}:{' '}
                                  <strong
                                    className={
                                      b.result === 'W'
                                        ? 'text-emerald-700'
                                        : b.result === 'L'
                                        ? 'text-rose-700'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {b.result}
                                  </strong>{' '}
                                  vs. {b.opponentName}
                                </span>
                                <span className="font-mono font-bold text-slate-800">
                                  {b.scoreDetail}
                                </span>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Enrich Saved Tournament Bouts with TrackWrestling Score Sheet */}
          {activeTourney && savedTourneyBouts.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 space-y-3 text-xs">
                  <h3 className="text-sm font-extrabold text-red-950">
                    Step 2: TrackWrestling Score Sheet Enrichment
                  </h3>
                  <p className="text-slate-500">
                    Paste the TrackWrestling Tournament Print Score Sheet to merge TD, R, E, and NF
                    onto the {savedTourneyBouts.length} saved bouts for{' '}
                    <strong>{activeTourney.name}</strong>.
                  </p>
                  <textarea
                    rows={7}
                    value={trackTourneyText}
                    onChange={(e) => setTrackTourneyText(e.target.value)}
                    placeholder="Paste TrackWrestling Tournament Print Score Sheet here..."
                    className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleParseTrackTournament}
                      className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                    >
                      Match Print Score Sheet
                    </button>
                    {trackEnrichPreview && !trackEnrichPreview.error && (
                      <button
                        type="button"
                        disabled={savingEnrich}
                        onClick={handleCommitTrackEnrich}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                      >
                        {savingEnrich
                          ? 'Merging...'
                          : `Merge TD/R/E/NF onto ${trackEnrichPreview.matchedCount} Bouts`}
                      </button>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-7 space-y-3 text-xs">
                  <div className="font-extrabold uppercase tracking-wider text-slate-500">
                    Enrichment Match &amp; Reconciliation Preview
                  </div>

                  {!trackEnrichPreview ? (
                    <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center text-slate-500">
                      Paste the TrackWrestling Tournament Print Score Sheet on the left and click{' '}
                      <strong>Match Print Score Sheet</strong> to verify matched bouts and
                      reconcile any edge cases here.
                    </div>
                  ) : trackEnrichPreview.error ? (
                    <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 font-semibold text-rose-800">
                      {trackEnrichPreview.error}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="p-3 rounded-lg bg-slate-100 text-slate-800 font-semibold">
                        Found {trackEnrichPreview.gettysburgEntries.length} Gettysburg bouts in print
                        sheet: <strong>{trackEnrichPreview.matchedCount} matched</strong>,{' '}
                        <strong>{trackEnrichPreview.unmatchedCount} unmatched</strong>.
                      </div>

                      {trackEnrichPreview.unmatchedCount > 0 && (
                        <div className="border border-amber-200 rounded-lg p-3 bg-amber-50/50 space-y-2 max-h-72 overflow-y-auto">
                          <div className="font-bold text-amber-950">
                            Manual Linker for Unmatched Bouts:
                          </div>
                          {trackEnrichPreview.gettysburgEntries
                            .filter((e) => !e.matchedBout)
                            .map((entry) => {
                              const weightCandidates = savedTourneyBouts.filter(
                                (b) => String(b.weight) === String(entry.weight)
                              );
                              return (
                                <div
                                  key={entry.entryIndex}
                                  className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded border border-amber-200"
                                >
                                  <span>
                                    <strong>{entry.weight}</strong> {entry.wrestlerName} vs.{' '}
                                    {entry.opponentName} ({entry.scoreDetail})
                                  </span>
                                  <select
                                    value={entry.matchedBout?.id || ''}
                                    onChange={(e) => {
                                      const chosen =
                                        savedTourneyBouts.find((b) => b.id === e.target.value) ||
                                        null;
                                      setTrackEnrichPreview((prev) => {
                                        const updatedList = prev.gettysburgEntries.map((item) =>
                                          item.entryIndex === entry.entryIndex
                                            ? { ...item, matchedBout: chosen }
                                            : item
                                        );
                                        return {
                                          ...prev,
                                          gettysburgEntries: updatedList,
                                          matchedCount: updatedList.filter((m) => m.matchedBout)
                                            .length,
                                          unmatchedCount: updatedList.filter((m) => !m.matchedBout)
                                            .length
                                        };
                                      });
                                    }}
                                    className="border border-slate-300 rounded px-2 py-1 text-[11px]"
                                  >
                                    <option value="">Skip / Unassigned</option>
                                    {weightCandidates.map((cand) => (
                                      <option key={cand.id} value={cand.id}>
                                        {cand.wrestlerName} vs. {cand.opponentName} ({cand.round} •{' '}
                                        {cand.scoreDetail})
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
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 7. PILLAR 3: EVENT BOX SCORES & SIDEARM RECAPS
// ============================================================================
function escapeHtmlStr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDualBoxScoreOutputs(comp, eventBouts, visualOpts = {}) {
  const ordered = eventBouts
    .slice()
    .sort((a, b) => (a.boutOrder || 0) - (b.boutOrder || 0));
  const varsity = ordered.filter((b) => !b.isExhibition);
  const exhibition = ordered.filter((b) => b.isExhibition);

  const oppDisplay = canonicalizeEventTitle(comp.name) || 'Opponent';
  const usScore = comp.teamScoreUs ?? varsity.reduce((s, b) => s + (Number(b.teamPtsFor) || 0), 0);
  const oppScore =
    comp.teamScoreOpp ?? varsity.reduce((s, b) => s + (Number(b.teamPtsAgainst) || 0), 0);

  const gcColor = visualOpts.gcHex || '#8B1E24';
  const oppColor = visualOpts.oppHex || '#1e293b';
  const gcLogo = (visualOpts.gcLogoUrl || '').trim();
  const oppLogo = (visualOpts.oppLogoUrl || '').trim();

  let runUs = 0;
  let runOpp = 0;
  const rowsWithRunning = varsity.map((b) => {
    runUs += Number(b.teamPtsFor) || 0;
    runOpp += Number(b.teamPtsAgainst) || 0;
    const isWin = b.result === 'W';
    const winnerName = isWin ? b.wrestlerName : b.opponentName;
    const winnerTeam = isWin ? 'Gettysburg' : oppDisplay;
    const winnerColor = isWin ? gcColor : oppColor;
    const loserName = isWin ? b.opponentName : b.wrestlerName;
    const loserTeam = isWin ? oppDisplay : 'Gettysburg';
    const loserColor = isWin ? oppColor : gcColor;

    const summaryLine =
      b.method === 'FOR'
        ? isWin
          ? `${b.wrestlerName} (GC) wins by forfeit`
          : `${b.opponentName} (${oppDisplay}) wins by forfeit`
        : isWin
        ? `${b.wrestlerName} (GC) ${formatVerbFromMethod(b.method)} ${b.opponentName} (${oppDisplay}), ${b.scoreDetail}`
        : `${b.opponentName} (${oppDisplay}) ${formatVerbFromMethod(b.method)} ${b.wrestlerName} (GC), ${b.scoreDetail}`;

    return {
      ...b,
      isWin,
      winnerName,
      winnerTeam,
      winnerColor,
      loserName,
      loserTeam,
      loserColor,
      runUs,
      runOpp,
      summaryLine
    };
  });

  const exhRows = exhibition.map((b) => {
    const isWin = b.result === 'W';
    const winnerName = isWin ? b.wrestlerName : b.opponentName;
    const winnerTeam = isWin ? 'Gettysburg' : oppDisplay;
    const winnerColor = isWin ? gcColor : oppColor;
    const loserName = isWin ? b.opponentName : b.wrestlerName;
    const loserTeam = isWin ? oppDisplay : 'Gettysburg';
    const loserColor = isWin ? oppColor : gcColor;

    const summaryLine = isWin
      ? `${b.wrestlerName} (GC) ${formatVerbFromMethod(b.method)} ${b.opponentName} (${oppDisplay}), ${b.scoreDetail}`
      : `${b.opponentName} (${oppDisplay}) ${formatVerbFromMethod(b.method)} ${b.wrestlerName} (GC), ${b.scoreDetail}`;
    return {
      ...b,
      isWin,
      winnerName,
      winnerTeam,
      winnerColor,
      loserName,
      loserTeam,
      loserColor,
      summaryLine
    };
  });

  // Plain-text Sidearm recap lines
  const plainLines = [
    `Gettysburg ${usScore}, ${oppDisplay} ${oppScore}`,
    ...(comp.date || comp.venue ? [`${[comp.date, comp.venue].filter(Boolean).join(' • ')}`] : []),
    '',
    ...rowsWithRunning.map(
      (r) => `${r.weight}: ${r.summaryLine} (${r.runUs}-${r.runOpp})`
    ),
    ...(exhRows.length
      ? ['', 'Extra Matches (Exhibition):', ...exhRows.map((r) => `*${r.weight}: ${r.summaryLine}`)]
      : [])
  ];

  // Enhanced Sidearm Sports HTML snippet with Team Scoreboard, Bout Table & Expandable Scoresheet Breakdowns
  const gcBadgeHtml = `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${escapeHtmlStr(
    gcColor
  )};margin-right:6px;vertical-align:middle;"></span>`;
  const oppBadgeHtml = `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${escapeHtmlStr(
    oppColor
  )};margin-right:6px;vertical-align:middle;"></span>`;

  const html = [
    `<div style="font-family:Arial,sans-serif;border:1px solid #cbd5e1;border-radius:6px;overflow:hidden;margin-bottom:16px;">`,
    `  <div style="background:#002F6C;color:#ffffff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">`,
    `    <div style="display:flex;align-items:center;gap:10px;">`,
    gcLogo
      ? `      <img src="${escapeHtmlStr(
          gcLogo
        )}" alt="Gettysburg" style="height:34px;width:34px;object-fit:contain;background:#ffffff;border-radius:4px;padding:2px;" />`
      : '',
    `      <div>`,
    `        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#fbbf24;font-weight:800;">Dual Meet Box Score</div>`,
    `        <div style="font-size:16px;font-weight:800;">Gettysburg ${escapeHtmlStr(
      usScore
    )}, ${escapeHtmlStr(oppDisplay)} ${escapeHtmlStr(oppScore)}</div>`,
    comp.date || comp.venue
      ? `        <div style="font-size:11px;color:#e2e8f0;">${escapeHtmlStr(
          [comp.date, comp.venue].filter(Boolean).join(' • ')
        )}</div>`
      : '',
    `      </div>`,
    `    </div>`,
    oppLogo
      ? `    <img src="${escapeHtmlStr(oppLogo)}" alt="${escapeHtmlStr(
          oppDisplay
        )}" style="height:34px;width:34px;object-fit:contain;background:#ffffff;border-radius:4px;padding:2px;" />`
      : '',
    `  </div>`,
    `  <table style="width:100%;border-collapse:collapse;font-size:13px;">`,
    `    <thead>`,
    `      <tr style="background:#1e293b;color:#f8fafc;font-size:11px;text-transform:uppercase;">`,
    `        <th style="padding:7px 8px;text-align:center;width:54px;">Wt.</th>`,
    `        <th style="padding:7px 10px;text-align:left;">Match Result (Winner over Loser)</th>`,
    `        <th style="padding:7px 10px;text-align:left;width:130px;">Result</th>`,
    `        <th style="padding:7px 8px;text-align:center;width:48px;">GC</th>`,
    `        <th style="padding:7px 8px;text-align:center;width:48px;">OPP</th>`,
    `      </tr>`,
    `    </thead>`,
    `    <tbody>`,
    ...rowsWithRunning.map((r, idx) => {
      const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      const wBadge = r.isWin ? gcBadgeHtml : oppBadgeHtml;
      const lBadge = r.isWin ? oppBadgeHtml : gcBadgeHtml;
      const matchupHtml =
        r.method === 'FOR'
          ? `${wBadge}<strong>${escapeHtmlStr(r.winnerName)}</strong> <span style="color:#64748b;">(${escapeHtmlStr(
              r.winnerTeam
            )})</span> wins by forfeit`
          : `${wBadge}<strong>${escapeHtmlStr(r.winnerName)}</strong> <span style="color:#64748b;">(${escapeHtmlStr(
              r.winnerTeam
            )})</span> over ${lBadge}${escapeHtmlStr(
              r.loserName
            )} <span style="color:#64748b;">(${escapeHtmlStr(r.loserTeam)})</span>`;
      const pLog = Array.isArray(r.periodLog) && r.periodLog.length
        ? r.periodLog
        : [
            { label: 'Period 1', ourActions: [], oppActions: [] },
            { label: 'Period 2', ourActions: [], oppActions: [] },
            { label: 'Period 3', ourActions: [], oppActions: [] }
          ];
      const hasAnyPeriodTokens = pLog.some(
        (p) => (p.ourActions && p.ourActions.length) || (p.oppActions && p.oppActions.length)
      );
      const breakdownHtml =
        r.method !== 'FOR' && hasAnyPeriodTokens
          ? `<details style="margin-top:5px;font-size:11px;color:#334155;">` +
            `<summary style="cursor:pointer;font-weight:700;color:#002F6C;">Scoresheet Breakdown (Period-by-Period)</summary>` +
            `<table style="width:100%;border-collapse:collapse;margin-top:5px;font-size:11px;border:1px solid #cbd5e1;background:#ffffff;">` +
            `<thead><tr style="background:#f1f5f9;color:#1e293b;">` +
            `<th style="padding:4px 6px;text-align:left;border-bottom:1px solid #cbd5e1;">Wrestler</th>` +
            pLog
              .map(
                (p) =>
                  `<th style="padding:4px 6px;text-align:left;border-bottom:1px solid #cbd5e1;">${escapeHtmlStr(
                    p.label
                  )}</th>`
              )
              .join('') +
            `</tr></thead><tbody>` +
            `<tr style="border-bottom:1px solid #e2e8f0;">` +
            `<td style="padding:4px 6px;font-weight:700;white-space:nowrap;">${gcBadgeHtml}${escapeHtmlStr(
              r.wrestlerName
            )}</td>` +
            pLog
              .map(
                (p) =>
                  `<td style="padding:4px 6px;font-family:monospace;">${escapeHtmlStr(
                    (p.ourActions || []).join(' ') || '—'
                  )}</td>`
              )
              .join('') +
            `</tr><tr>` +
            `<td style="padding:4px 6px;font-weight:700;white-space:nowrap;">${oppBadgeHtml}${escapeHtmlStr(
              r.opponentName
            )}</td>` +
            pLog
              .map(
                (p) =>
                  `<td style="padding:4px 6px;font-family:monospace;">${escapeHtmlStr(
                    (p.oppActions || []).join(' ') || '—'
                  )}</td>`
              )
              .join('') +
            `</tr></tbody></table></details>`
          : '';
      return [
        `      <tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">`,
        `        <td style="padding:7px 8px;text-align:center;font-weight:800;color:#002F6C;">${escapeHtmlStr(
          r.weight
        )}</td>`,
        `        <td style="padding:7px 10px;color:#0f172a;">${matchupHtml}${breakdownHtml}</td>`,
        `        <td style="padding:7px 10px;font-family:monospace;font-weight:700;color:#002F6C;white-space:nowrap;">${escapeHtmlStr(
          r.scoreDetail
        )}</td>`,
        `        <td style="padding:7px 8px;text-align:center;font-weight:800;color:#0f172a;background:#f1f5f9;">${r.runUs}</td>`,
        `        <td style="padding:7px 8px;text-align:center;font-weight:700;color:#475569;background:#f1f5f9;">${r.runOpp}</td>`,
        `      </tr>`
      ].join('\n');
    }),
    ...(exhRows.length
      ? [
          `      <tr style="background:#fef3c7;border-top:2px solid #f59e0b;border-bottom:1px solid #fde68a;">`,
          `        <td colspan="5" style="padding:6px 10px;font-size:11px;font-weight:800;text-transform:uppercase;color:#78350f;">Extra Matches (Exhibition &mdash; Do Not Count Toward Team Score)</td>`,
          `      </tr>`,
          ...exhRows.map((r, idx) => {
            const rowBg = idx % 2 === 0 ? '#fffbeb' : '#ffffff';
            const wBadge = r.isWin ? gcBadgeHtml : oppBadgeHtml;
            const lBadge = r.isWin ? oppBadgeHtml : gcBadgeHtml;
            const matchupHtml = `${wBadge}<strong>${escapeHtmlStr(
              r.winnerName
            )}</strong> <span style="color:#64748b;">(${escapeHtmlStr(
              r.winnerTeam
            )})</span> over ${lBadge}${escapeHtmlStr(
              r.loserName
            )} <span style="color:#64748b;">(${escapeHtmlStr(r.loserTeam)})</span>`;
            return [
              `      <tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">`,
              `        <td style="padding:6px 8px;text-align:center;font-weight:800;color:#92400e;">*${escapeHtmlStr(
                r.weight
              )}</td>`,
              `        <td style="padding:6px 10px;color:#0f172a;">${matchupHtml}</td>`,
              `        <td style="padding:6px 10px;font-family:monospace;font-weight:700;color:#002F6C;white-space:nowrap;">${escapeHtmlStr(
                r.scoreDetail
              )}</td>`,
              `        <td style="padding:6px 8px;text-align:center;color:#94a3b8;">&mdash;</td>`,
              `        <td style="padding:6px 8px;text-align:center;color:#94a3b8;">&mdash;</td>`,
              `      </tr>`
            ].join('\n');
          })
        ]
      : []),
    `    </tbody>`,
    `  </table>`,
    `</div>`
  ]
    .filter(Boolean)
    .join('\n');

  return {
    oppDisplay,
    usScore,
    oppScore,
    gcColor,
    oppColor,
    gcLogo,
    oppLogo,
    rowsWithRunning,
    exhRows,
    plainText: plainLines.join('\n'),
    sidearmHtml: html
  };
}

function formatVerbFromMethod(method) {
  const m = String(method || '').toUpperCase();
  if (m === 'FALL' || m === 'F' || m === 'PIN') return 'pinned';
  if (m === 'TF') return 'tech. fall';
  if (m === 'MD') return 'maj. dec.';
  if (m === 'FOR' || m === 'M-FOR') return 'won by forfeit over';
  if (m === 'DEF' || m === 'INJ') return 'won by injury default over';
  if (m === 'DQ') return 'won by disqualification over';
  return 'dec.';
}

function getInlinePlaceBadgeHtml(placeStr) {
  if (!placeStr) return '';
  const p = String(placeStr).toLowerCase();
  let style =
    'display:inline-block;background:#e0f2fe;color:#0c4a6e;border:1px solid #7dd3fc;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:800;margin-left:8px;';
  if (p.startsWith('1st')) {
    style =
      'display:inline-block;background:#fbbf24;color:#451a03;border:1px solid #d97706;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:800;margin-left:8px;';
  } else if (p.startsWith('2nd')) {
    style =
      'display:inline-block;background:#e2e8f0;color:#0f172a;border:1px solid #94a3b8;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:800;margin-left:8px;';
  } else if (p.startsWith('3rd')) {
    style =
      'display:inline-block;background:#fed7aa;color:#431407;border:1px solid #fb923c;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:800;margin-left:8px;';
  }
  return `<span style="${style}">${escapeHtmlStr(placeStr)} Place</span>`;
}

function buildTournamentBoxScoreOutputs(comp, eventBouts) {
  const boxMap = new Map();
  for (const b of eventBouts) {
    const key = `${b.weight}__${b.athleteId || b.wrestlerName}`;
    if (!boxMap.has(key)) {
      boxMap.set(key, {
        weight: b.weight,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        bouts: [],
        wins: 0,
        losses: 0,
        placeFinish: ''
      });
    }
    const box = boxMap.get(key);
    box.bouts.push(b);
    if (b.result === 'W') box.wins++;
    if (b.result === 'L') box.losses++;
    const place = inferPlacementFromRound(b.round, b.result);
    if (place) box.placeFinish = place;
  }

  const wrestlerBoxes = Array.from(boxMap.values())
    .map((box) => {
      box.bouts.sort((a, b) => (a.roundOrder || 0) - (b.roundOrder || 0));
      return box;
    })
    .sort(
      (a, b) =>
        Number(a.weight) - Number(b.weight) || a.wrestlerName.localeCompare(b.wrestlerName)
    );

  // Group wrestler boxes by weight class for weight-header tables
  const weightGroupsMap = new Map();
  for (const box of wrestlerBoxes) {
    if (!weightGroupsMap.has(box.weight)) {
      weightGroupsMap.set(box.weight, []);
    }
    weightGroupsMap.get(box.weight).push(box);
  }
  const weightGroups = Array.from(weightGroupsMap.entries()).sort(
    (a, b) => Number(a[0]) - Number(b[0])
  );

  const headerMeta = [
    comp.date,
    comp.venue,
    comp.tournamentFinish ? `Team Finish: ${comp.tournamentFinish}` : '',
    comp.tournamentTeamPts != null ? `Team Points: ${comp.tournamentTeamPts}` : ''
  ]
    .filter(Boolean)
    .join(' • ');

  const plainLines = [
    `${comp.name} — Gettysburg Results`,
    ...(headerMeta ? [headerMeta] : []),
    '',
    ...wrestlerBoxes.flatMap((box) => {
      const titleLine = `${box.weight} lbs — ${box.wrestlerName} (${box.wins}-${box.losses}${
        box.placeFinish ? `, ${box.placeFinish} Place` : ''
      })`;
      const boutLines = box.bouts.map((b) => {
        const opp = b.opponentSchool ? `${b.opponentName} (${b.opponentSchool})` : b.opponentName;
        if (b.result === 'BYE' || b.method === 'BYE') {
          return `  ${b.round || 'Round'}: Bye`;
        }
        return `  ${b.round || 'Round'}: ${b.result === 'W' ? 'W' : 'L'} vs. ${opp}, ${
          b.scoreDetail
        }`;
      });
      return [titleLine, ...boutLines, ''];
    })
  ];

  // Enhanced Sidearm Sports inline-styled tables (T&F summary card aesthetic)
  const html = [
    `<div style="font-family:Arial,sans-serif;">`,
    `  <h3 style="margin:0 0 4px 0;font-size:17px;font-weight:800;color:#002F6C;">${escapeHtmlStr(
      comp.name
    )} &mdash; Gettysburg Results</h3>`,
    headerMeta
      ? `  <p style="margin:0 0 12px 0;font-size:12px;font-weight:700;color:#475569;">${escapeHtmlStr(
          headerMeta
        )}</p>`
      : '',
    ...weightGroups.flatMap(([weight, boxes]) => [
      `  <table style="width:100%;border-collapse:collapse;margin-bottom:14px;font-family:Arial,sans-serif;font-size:13px;border:1px solid #cbd5e1;">`,
      `    <thead>`,
      `      <tr style="background:#002F6C;color:#ffffff;">`,
      `        <th colspan="4" style="padding:9px 12px;text-align:left;font-size:14px;font-weight:800;letter-spacing:0.02em;">${escapeHtmlStr(
        weight
      )} lbs</th>`,
      `      </tr>`,
      `      <tr style="background:#1e293b;color:#f8fafc;font-size:11px;text-transform:uppercase;">`,
      `        <th style="padding:6px 10px;text-align:left;width:155px;">Round</th>`,
      `        <th style="padding:6px 10px;text-align:left;">Opponent</th>`,
      `        <th style="padding:6px 10px;text-align:center;width:54px;">W/L</th>`,
      `        <th style="padding:6px 10px;text-align:left;width:150px;">Result</th>`,
      `      </tr>`,
      `    </thead>`,
      `    <tbody>`,
      ...boxes.flatMap((box) => [
        `      <tr style="background:#e2e8f0;border-top:2px solid #94a3b8;border-bottom:1px solid #cbd5e1;">`,
        `        <td colspan="4" style="padding:7px 10px;font-size:13px;font-weight:800;color:#0f172a;">${escapeHtmlStr(
          box.wrestlerName
        )} <span style="font-weight:700;color:#334155;">(${box.wins}-${
          box.losses
        })</span>${getInlinePlaceBadgeHtml(box.placeFinish)}</td>`,
        `      </tr>`,
        ...box.bouts.map((b, idx) => {
          const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
          const isBye = b.result === 'BYE' || b.method === 'BYE';
          const wlColor =
            b.result === 'W' ? '#047857' : b.result === 'L' ? '#be123c' : '#64748b';
          const oppHtml = isBye
            ? '<span style="color:#64748b;font-style:italic;">Bye</span>'
            : `<strong>${escapeHtmlStr(b.opponentName)}</strong>${
                b.opponentSchool
                  ? ` <span style="color:#64748b;font-size:12px;">(${escapeHtmlStr(
                      b.opponentSchool
                    )})</span>`
                  : ''
              }`;
          return [
            `      <tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">`,
            `        <td style="padding:6px 10px;color:#334155;font-weight:600;white-space:nowrap;">${escapeHtmlStr(
              b.round || '—'
            )}</td>`,
            `        <td style="padding:6px 10px;color:#0f172a;">${oppHtml}</td>`,
            `        <td style="padding:6px 10px;text-align:center;font-weight:800;color:${wlColor};white-space:nowrap;">${escapeHtmlStr(
              isBye ? '—' : b.result
            )}</td>`,
            `        <td style="padding:6px 10px;font-family:monospace;font-weight:700;color:#002F6C;white-space:nowrap;">${escapeHtmlStr(
              b.scoreDetail
            )}</td>`,
            `      </tr>`
          ].join('\n');
        })
      ]),
      `    </tbody>`,
      `  </table>`
    ]),
    `</div>`
  ]
    .filter(Boolean)
    .join('\n');

  return {
    wrestlerBoxes,
    plainText: plainLines.join('\n').trim(),
    sidearmHtml: html
  };
}

function EventBoxScoresSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonComps,
  bouts,
  onGoToIngest,
  onNotify
}) {
  const [selectedEventId, setSelectedEventId] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [showHtmlModal, setShowHtmlModal] = useState(false);
  const [expandedBoutIds, setExpandedBoutIds] = useState(() => new Set());
  const [showBrandingPanel, setShowBrandingPanel] = useState(false);
  const [gcHex, setGcHex] = useState('#8B1E24');
  const [oppHex, setOppHex] = useState('#1e3a8a');
  const [gcLogoUrl, setGcLogoUrl] = useState('');
  const [oppLogoUrl, setOppLogoUrl] = useState('');

  function toggleBoutExpand(boutId) {
    setExpandedBoutIds((prev) => {
      const next = new Set(prev);
      if (next.has(boutId)) next.delete(boutId);
      else next.add(boutId);
      return next;
    });
  }

  const visibleEvents = useMemo(() => {
    return seasonComps.filter((c) => {
      if (eventFilter === 'dual') return c.eventType === 'dual';
      if (eventFilter === 'tournament') return c.eventType === 'tournament';
      return true;
    });
  }, [seasonComps, eventFilter]);

  const activeEvent = useMemo(() => {
    return visibleEvents.find((c) => c.id === selectedEventId) || visibleEvents[0] || null;
  }, [visibleEvents, selectedEventId]);

  const eventBouts = useMemo(() => {
    if (!activeEvent) return [];
    return bouts.filter((b) => b.competitionId === activeEvent.id);
  }, [bouts, activeEvent]);

  const dualBox = useMemo(() => {
    if (!activeEvent || activeEvent.eventType !== 'dual') return null;
    return buildDualBoxScoreOutputs(activeEvent, eventBouts, {
      gcHex,
      oppHex,
      gcLogoUrl,
      oppLogoUrl
    });
  }, [activeEvent, eventBouts, gcHex, oppHex, gcLogoUrl, oppLogoUrl]);

  const tourneyBox = useMemo(() => {
    if (!activeEvent || activeEvent.eventType !== 'tournament') return null;
    return buildTournamentBoxScoreOutputs(activeEvent, eventBouts);
  }, [activeEvent, eventBouts]);

  async function copyToClipboard(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.(`Copied ${label} to clipboard.`);
    } catch {
      onNotify?.(`Ready to copy ${label}.`);
    }
  }

  const activePlainText =
    activeEvent?.eventType === 'dual' ? dualBox?.plainText || '' : tourneyBox?.plainText || '';
  const activeHtmlText =
    activeEvent?.eventType === 'dual' ? dualBox?.sidearmHtml || '' : tourneyBox?.sidearmHtml || '';

  return (
    <div className="space-y-5">
      {/* TOP BAR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All Events (${seasonComps.length})` },
            {
              id: 'dual',
              label: `Dual Meets (${seasonComps.filter((c) => c.eventType === 'dual').length})`
            },
            {
              id: 'tournament',
              label: `Tournaments (${
                seasonComps.filter((c) => c.eventType === 'tournament').length
              })`
            }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setEventFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                eventFilter === tab.id
                  ? 'bg-red-900 text-white border-red-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {tab.label}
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

      {visibleEvents.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
          No events scheduled for {selectedSeason} under this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: EVENT SELECTOR LIST */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1 pb-1">
              Select Event ({visibleEvents.length})
            </h2>
            <div className="space-y-1.5 max-h-[70vh] overflow-y-auto">
              {visibleEvents.map((ev) => {
                const count = bouts.filter((b) => b.competitionId === ev.id).length;
                const selected = activeEvent?.id === ev.id;
                const hasDualScore =
                  ev.eventType === 'dual' &&
                  ev.teamScoreUs != null &&
                  ev.teamScoreOpp != null;
                const isDualWin = hasDualScore && Number(ev.teamScoreUs) > Number(ev.teamScoreOpp);

                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedEventId(ev.id)}
                    className={`w-full text-left rounded-lg border px-3 py-2.5 transition cursor-pointer ${
                      selected
                        ? 'bg-red-950 text-white border-red-950 shadow-sm'
                        : 'bg-white text-slate-900 border-slate-200 hover:border-red-300 hover:bg-red-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={selected ? 'text-amber-300 font-bold' : 'text-slate-500'}>
                        {ev.date || 'TBD'} &bull; {ev.eventType === 'dual' ? 'DUAL' : 'TOURNEY'}
                      </span>
                      {hasDualScore ? (
                        <span
                          className={`font-extrabold px-1.5 py-0.5 rounded text-[10px] ${
                            selected
                              ? 'bg-amber-400 text-red-950'
                              : isDualWin
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-rose-100 text-rose-900'
                          }`}
                        >
                          {isDualWin ? 'W' : 'L'} {ev.teamScoreUs}-{ev.teamScoreOpp}
                        </span>
                      ) : (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            selected
                              ? 'bg-red-900 text-red-100'
                              : count > 0
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {count} bouts
                        </span>
                      )}
                    </div>
                    <div className="font-extrabold text-xs sm:text-sm mt-0.5">{ev.name}</div>
                    {ev.venue && (
                      <div
                        className={`text-[11px] truncate ${
                          selected ? 'text-red-200' : 'text-slate-500'
                        }`}
                      >
                        {ev.venue}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* RIGHT: EVENT BOX SCORE & SIDEARM EXPORT PANEL */}
          <div className="lg:col-span-8 space-y-4">
            {activeEvent && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                {/* Box Score Banner Header */}
                <div className="bg-red-950 text-white px-5 py-4 border-b-2 border-amber-500 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                      {activeEvent.date || 'Date TBD'}
                      {activeEvent.venue ? ` • ${activeEvent.venue}` : ''}
                      {activeEvent.isConference ? ' • Centennial Conference' : ''}
                    </div>
                    <h2 className="text-base sm:text-lg font-black tracking-tight mt-0.5">
                      {activeEvent.eventType === 'dual' && dualBox
                        ? `Gettysburg ${dualBox.usScore}, ${dualBox.oppDisplay} ${dualBox.oppScore}`
                        : activeEvent.name}
                    </h2>
                    {activeEvent.eventType === 'tournament' &&
                      (activeEvent.tournamentFinish || activeEvent.tournamentTeamPts != null) && (
                        <div className="text-xs text-red-200 mt-0.5">
                          {[
                            activeEvent.tournamentFinish
                              ? `Team Finish: ${activeEvent.tournamentFinish}`
                              : '',
                            activeEvent.tournamentTeamPts != null
                              ? `Team Points: ${activeEvent.tournamentTeamPts}`
                              : ''
                          ]
                            .filter(Boolean)
                            .join(' • ')}
                        </div>
                      )}
                  </div>

                  {/* Export / Copy Actions */}
                  {eventBouts.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {activeEvent.eventType === 'dual' && (
                        <button
                          type="button"
                          onClick={() => setShowBrandingPanel((v) => !v)}
                          className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-red-100 border border-red-700 text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer transition"
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full border border-white/60"
                            style={{ backgroundColor: oppHex }}
                          />
                          Team Colors &amp; Logos
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyToClipboard(activePlainText, 'Recap Box Score Text')}
                        className="inline-flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-red-950 text-xs font-extrabold px-3 py-1.5 rounded-md cursor-pointer transition"
                      >
                        {renderLucideIcon(Copy, 'h-3.5 w-3.5')}
                        Copy Recap Text
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowHtmlModal(true)}
                        className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white border border-red-700 text-xs font-bold px-3 py-1.5 rounded-md cursor-pointer transition"
                      >
                        {renderLucideIcon(Code, 'h-3.5 w-3.5 text-amber-300')}
                        Sidearm HTML
                      </button>
                    </div>
                  )}
                </div>

                {/* Optional Team Logos & Hex Badge Customizer for Dual Meets */}
                {activeEvent.eventType === 'dual' && showBrandingPanel && (
                  <div className="bg-slate-50 border-b border-slate-200 px-5 py-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">
                        Gettysburg Badge Hex
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={gcHex}
                          onChange={(e) => setGcHex(e.target.value)}
                          className="h-7 w-9 rounded border border-slate-300 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={gcHex}
                          onChange={(e) => setGcHex(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">
                        Gettysburg Logo URL (Opt.)
                      </label>
                      <input
                        type="text"
                        value={gcLogoUrl}
                        onChange={(e) => setGcLogoUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">
                        Opponent Badge Hex
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={oppHex}
                          onChange={(e) => setOppHex(e.target.value)}
                          className="h-7 w-9 rounded border border-slate-300 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={oppHex}
                          onChange={(e) => setOppHex(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">
                        Opponent Logo URL (Opt.)
                      </label>
                      <input
                        type="text"
                        value={oppLogoUrl}
                        onChange={(e) => setOppLogoUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </div>
                  </div>
                )}

                {/* Box Score Body */}
                <div className="p-5">
                  {eventBouts.length === 0 ? (
                    <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center space-y-3">
                      <p className="text-xs text-slate-600">
                        No bouts have been ingested for <strong>{activeEvent.name}</strong> yet.
                      </p>
                      <button
                        type="button"
                        onClick={onGoToIngest}
                        className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                      >
                        {renderLucideIcon(Upload, 'h-3.5 w-3.5')}
                        Ingest Bouts in Pillar 2
                      </button>
                    </div>
                  ) : activeEvent.eventType === 'dual' && dualBox ? (
                    <div className="space-y-5">
                      {/* Dual Team Scoreboard Banner */}
                      <div className="grid grid-cols-2 gap-3 bg-slate-900 text-white rounded-xl p-4 border border-slate-800">
                        <div className="flex items-center justify-between gap-3 border-r border-slate-700 pr-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {dualBox.gcLogo ? (
                              <img
                                src={dualBox.gcLogo}
                                alt="Gettysburg"
                                className="h-9 w-9 rounded bg-white p-0.5 object-contain shrink-0"
                              />
                            ) : (
                              <span
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-xs font-black text-white shrink-0 border border-white/20"
                                style={{ backgroundColor: dualBox.gcColor }}
                              >
                                GC
                              </span>
                            )}
                            <div className="truncate">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                                Gettysburg
                              </div>
                              <div className="text-xs sm:text-sm font-extrabold truncate">
                                Bullets
                              </div>
                            </div>
                          </div>
                          <div className="text-2xl sm:text-3xl font-black text-amber-400">
                            {dualBox.usScore}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 pl-1">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {dualBox.oppLogo ? (
                              <img
                                src={dualBox.oppLogo}
                                alt={dualBox.oppDisplay}
                                className="h-9 w-9 rounded bg-white p-0.5 object-contain shrink-0"
                              />
                            ) : (
                              <span
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-xs font-black text-white shrink-0 border border-white/20"
                                style={{ backgroundColor: dualBox.oppColor }}
                              >
                                OPP
                              </span>
                            )}
                            <div className="truncate">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                Opponent
                              </div>
                              <div className="text-xs sm:text-sm font-extrabold truncate">
                                {dualBox.oppDisplay}
                              </div>
                            </div>
                          </div>
                          <div className="text-2xl sm:text-3xl font-black text-white">
                            {dualBox.oppScore}
                          </div>
                        </div>
                      </div>

                      {/* Expand / Collapse All Helper */}
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          Click any bout row to expand its scoresheet breakdown &amp; team color
                          badges.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const allIds = [...dualBox.rowsWithRunning, ...dualBox.exhRows].map(
                              (b) => b.id
                            );
                            if (expandedBoutIds.size >= allIds.length) {
                              setExpandedBoutIds(new Set());
                            } else {
                              setExpandedBoutIds(new Set(allIds));
                            }
                          }}
                          className="font-bold text-red-900 hover:underline cursor-pointer"
                        >
                          {expandedBoutIds.size > 0 ? 'Collapse All' : 'Expand All Breakdowns'}
                        </button>
                      </div>

                      {/* 10-Weight Varsity Dual Table with Expandable Scoresheet Rows */}
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-800 text-white uppercase text-[11px]">
                              <th className="py-2 px-2 text-center w-14">Wt.</th>
                              <th className="py-2 px-3 text-left">Winner over Loser</th>
                              <th className="py-2 px-3 text-left w-32">Result</th>
                              <th className="py-2 px-2 text-center w-14">GC</th>
                              <th className="py-2 px-2 text-center w-14">OPP</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {dualBox.rowsWithRunning.map((r) => {
                              const isExpanded = expandedBoutIds.has(r.id);
                              return (
                                <React.Fragment key={r.id}>
                                  <tr
                                    onClick={() => toggleBoutExpand(r.id)}
                                    className="hover:bg-slate-50 cursor-pointer transition"
                                  >
                                    <td className="py-2.5 px-2 text-center font-extrabold text-red-900">
                                      {r.weight}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-900">
                                      {r.method === 'FOR' ? (
                                        <span>
                                          <strong>{r.winnerName}</strong>{' '}
                                          <span className="text-slate-500">({r.winnerTeam})</span>{' '}
                                          wins by forfeit
                                        </span>
                                      ) : (
                                        <span>
                                          <strong>{r.winnerName}</strong>{' '}
                                          <span className="text-slate-500">({r.winnerTeam})</span>{' '}
                                          <span className="text-slate-500">over</span>{' '}
                                          {r.loserName}{' '}
                                          <span className="text-slate-500">({r.loserTeam})</span>
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                      {r.scoreDetail}
                                    </td>
                                    <td className="py-2.5 px-2 text-center font-extrabold text-slate-900 bg-slate-50">
                                      {r.runUs}
                                    </td>
                                    <td className="py-2.5 px-2 text-center font-bold text-slate-600 bg-slate-50">
                                      {r.runOpp}
                                    </td>
                                  </tr>

                                  {isExpanded && (
                                    <tr className="bg-slate-50/90">
                                      <td />
                                      <td colSpan={4} className="px-3 py-3">
                                        <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5 shadow-xs">
                                          {r.method === 'FOR' ? (
                                            <div className="text-[11px] text-slate-500 italic">
                                              Forfeit victory — no mat scoring breakdown recorded.
                                            </div>
                                          ) : (
                                            <div className="overflow-x-auto border border-slate-200 rounded-md">
                                              <table className="w-full text-[11px] border-collapse">
                                                <thead>
                                                  <tr className="bg-slate-100 text-slate-700 uppercase border-b border-slate-200">
                                                    <th className="py-1.5 px-2.5 text-left font-extrabold">
                                                      Wrestler
                                                    </th>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          {
                                                            label: 'Period 1',
                                                            ourActions: [],
                                                            oppActions: []
                                                          },
                                                          {
                                                            label: 'Period 2',
                                                            ourActions: [],
                                                            oppActions: []
                                                          },
                                                          {
                                                            label: 'Period 3',
                                                            ourActions: [],
                                                            oppActions: []
                                                          }
                                                        ]
                                                    ).map((p) => (
                                                      <th
                                                        key={p.label}
                                                        className="py-1.5 px-2.5 text-left font-extrabold"
                                                      >
                                                        {p.label}
                                                      </th>
                                                    ))}
                                                  </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-200">
                                                  <tr>
                                                    <td className="py-2 px-2.5 font-extrabold text-slate-900 whitespace-nowrap">
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span
                                                          className="h-3 w-3 rounded-xs inline-block border border-black/15 shrink-0"
                                                          style={{ backgroundColor: dualBox.gcColor }}
                                                        />
                                                        {r.wrestlerName} (GC)
                                                      </span>
                                                    </td>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          { label: 'Period 1', ourActions: [] },
                                                          { label: 'Period 2', ourActions: [] },
                                                          { label: 'Period 3', ourActions: [] }
                                                        ]
                                                    ).map((p) => (
                                                      <td
                                                        key={p.label}
                                                        className="py-2 px-2.5 font-mono text-slate-800"
                                                      >
                                                        {p.ourActions && p.ourActions.length
                                                          ? p.ourActions.join(' ')
                                                          : '—'}
                                                      </td>
                                                    ))}
                                                  </tr>
                                                  <tr>
                                                    <td className="py-2 px-2.5 font-bold text-slate-800 whitespace-nowrap">
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span
                                                          className="h-3 w-3 rounded-xs inline-block border border-black/15 shrink-0"
                                                          style={{ backgroundColor: dualBox.oppColor }}
                                                        />
                                                        {r.opponentName} ({dualBox.oppDisplay})
                                                      </span>
                                                    </td>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          { label: 'Period 1', oppActions: [] },
                                                          { label: 'Period 2', oppActions: [] },
                                                          { label: 'Period 3', oppActions: [] }
                                                        ]
                                                    ).map((p) => (
                                                      <td
                                                        key={p.label}
                                                        className="py-2 px-2.5 font-mono text-slate-800"
                                                      >
                                                        {p.oppActions && p.oppActions.length
                                                          ? p.oppActions.join(' ')
                                                          : '—'}
                                                      </td>
                                                    ))}
                                                  </tr>
                                                </tbody>
                                              </table>
                                            </div>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Extra / Exhibition Matches */}
                      {dualBox.exhRows.length > 0 && (
                        <div className="border-t border-slate-200 pt-4">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-900 mb-2">
                            Extra Matches (Exhibition — Do Not Count Toward Dual Score)
                          </h3>
                          <div className="overflow-x-auto border border-amber-200 rounded-lg">
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr className="bg-amber-100/80 border-b border-amber-200 uppercase text-amber-950 text-[11px]">
                                  <th className="py-1.5 px-2 text-center w-14">Wt.</th>
                                  <th className="py-1.5 px-3 text-left">Winner over Loser</th>
                                  <th className="py-1.5 px-3 text-left w-32">Result</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-amber-100">
                                {dualBox.exhRows.map((r) => {
                                  const isExpanded = expandedBoutIds.has(r.id);
                                  return (
                                    <React.Fragment key={r.id}>
                                      <tr
                                        onClick={() => toggleBoutExpand(r.id)}
                                        className="bg-amber-50/40 hover:bg-amber-50 cursor-pointer"
                                      >
                                        <td className="py-2 px-2 text-center font-extrabold text-amber-900">
                                          *{r.weight}
                                        </td>
                                        <td className="py-2 px-3 text-slate-900">
                                          <strong>{r.winnerName}</strong>{' '}
                                          <span className="text-slate-500">({r.winnerTeam})</span>{' '}
                                          <span className="text-slate-500">over</span>{' '}
                                          {r.loserName}{' '}
                                          <span className="text-slate-500">({r.loserTeam})</span>
                                        </td>
                                        <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                          {r.scoreDetail}
                                        </td>
                                      </tr>
                                      {isExpanded && (
                                        <tr className="bg-amber-50/70">
                                          <td />
                                          <td colSpan={2} className="px-3 py-2.5">
                                            <div className="overflow-x-auto bg-white rounded-lg border border-amber-200">
                                              <table className="w-full text-[11px] border-collapse">
                                                <thead>
                                                  <tr className="bg-amber-100/60 text-amber-950 uppercase border-b border-amber-200">
                                                    <th className="py-1 px-2 text-left font-extrabold">
                                                      Wrestler
                                                    </th>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          { label: 'Period 1', ourActions: [] },
                                                          { label: 'Period 2', ourActions: [] },
                                                          { label: 'Period 3', ourActions: [] }
                                                        ]
                                                    ).map((p) => (
                                                      <th
                                                        key={p.label}
                                                        className="py-1 px-2 text-left font-extrabold"
                                                      >
                                                        {p.label}
                                                      </th>
                                                    ))}
                                                  </tr>
                                                </thead>
                                                <tbody className="divide-y divide-amber-100">
                                                  <tr>
                                                    <td className="py-1.5 px-2 font-extrabold text-slate-900 whitespace-nowrap">
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span
                                                          className="h-3 w-3 rounded-xs inline-block border border-black/15 shrink-0"
                                                          style={{ backgroundColor: dualBox.gcColor }}
                                                        />
                                                        {r.wrestlerName} (GC)
                                                      </span>
                                                    </td>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          { label: 'Period 1', ourActions: [] },
                                                          { label: 'Period 2', ourActions: [] },
                                                          { label: 'Period 3', ourActions: [] }
                                                        ]
                                                    ).map((p) => (
                                                      <td
                                                        key={p.label}
                                                        className="py-1.5 px-2 font-mono text-slate-800"
                                                      >
                                                        {p.ourActions && p.ourActions.length
                                                          ? p.ourActions.join(' ')
                                                          : '—'}
                                                      </td>
                                                    ))}
                                                  </tr>
                                                  <tr>
                                                    <td className="py-1.5 px-2 font-bold text-slate-800 whitespace-nowrap">
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span
                                                          className="h-3 w-3 rounded-xs inline-block border border-black/15 shrink-0"
                                                          style={{ backgroundColor: dualBox.oppColor }}
                                                        />
                                                        {r.opponentName} ({dualBox.oppDisplay})
                                                      </span>
                                                    </td>
                                                    {(r.periodLog && r.periodLog.length
                                                      ? r.periodLog
                                                      : [
                                                          { label: 'Period 1', oppActions: [] },
                                                          { label: 'Period 2', oppActions: [] },
                                                          { label: 'Period 3', oppActions: [] }
                                                        ]
                                                    ).map((p) => (
                                                      <td
                                                        key={p.label}
                                                        className="py-1.5 px-2 font-mono text-slate-800"
                                                      >
                                                        {p.oppActions && p.oppActions.length
                                                          ? p.oppActions.join(' ')
                                                          : '—'}
                                                      </td>
                                                    ))}
                                                  </tr>
                                                </tbody>
                                              </table>
                                            </div>
                                          </td>
                                        </tr>
                                      )}
                                    </React.Fragment>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : tourneyBox ? (
                    <div className="space-y-4">
                      {tourneyBox.wrestlerBoxes.map((box) => (
                        <div
                          key={`${box.weight}_${box.athleteId || box.wrestlerName}`}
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
                            </div>

                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-bold text-slate-700">
                                {box.wins}-{box.losses}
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
                                  <th className="py-1.5 px-3 text-left">Result</th>
                                  <th className="py-1.5 px-1.5 text-center">TD</th>
                                  <th className="py-1.5 px-1.5 text-center">R</th>
                                  <th className="py-1.5 px-1.5 text-center">E</th>
                                  <th className="py-1.5 px-1.5 text-center">NF</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {box.bouts.map((b) => (
                                  <tr key={b.id} className="hover:bg-slate-50">
                                    <td className="py-1.5 px-3 font-medium text-slate-700">
                                      {b.round || '—'}
                                    </td>
                                    <td className="py-1.5 px-3 text-slate-900">
                                      <strong>{b.opponentName}</strong>
                                      {b.opponentSchool && (
                                        <span className="text-slate-500">
                                          {' '}
                                          ({b.opponentSchool})
                                        </span>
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
                                    <td className="py-1.5 px-1.5 text-center text-slate-600">
                                      {b.td || 0}
                                    </td>
                                    <td className="py-1.5 px-1.5 text-center text-slate-600">
                                      {b.rv || 0}
                                    </td>
                                    <td className="py-1.5 px-1.5 text-center text-slate-600">
                                      {b.esc || 0}
                                    </td>
                                    <td className="py-1.5 px-1.5 text-center text-slate-600">
                                      {b.nf || 0}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SIDEARM HTML EXPORT MODAL */}
      {showHtmlModal && activeEvent && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">
                  Sidearm Sports HTML &amp; Plain-Text Recap — {activeEvent.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Paste directly into the Sidearm Sports story source editor or download as an HTML
                  snippet.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHtmlModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">
                    Sidearm HTML Snippet
                  </span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(activeHtmlText, 'Sidearm HTML')}
                    className="text-xs font-bold text-red-900 hover:underline cursor-pointer"
                  >
                    Copy HTML
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={14}
                  value={activeHtmlText}
                  className="w-full rounded-md border border-slate-300 bg-slate-900 text-amber-200 p-2.5 text-[11px] font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">
                    Clean Plain-Text Recap
                  </span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(activePlainText, 'Plain-Text Recap')}
                    className="text-xs font-bold text-red-900 hover:underline cursor-pointer"
                  >
                    Copy Text
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={14}
                  value={activePlainText}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 text-slate-900 p-2.5 text-[11px] font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${slugifyId('boxscore', activeEvent.name)}.html`,
                    activeHtmlText,
                    'text/html;charset=utf-8;'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                Download .HTML
              </button>
              <button
                type="button"
                onClick={() => setShowHtmlModal(false)}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 text-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 8. ROADMAP PILLAR VIEW (PHASES 4–5)
// ============================================================================
function PillarRoadmapView({ pillarId, onBackHome, onOpenMaster }) {
  const specs = {
    boxscores: {
      title: 'Pillar 3: Event Box Scores & Recaps (Phase 3–4)',
      desc: 'Generates 10-weight dual meet box scores and tournament round boxes ready to export as Sidearm Sports HTML.'
    },
    stats: {
      title: 'Pillar 4: Season & Career Compiler (Phase 4)',
      desc: 'Rolls up all bouts into team event summaries, individual wrestler season totals, expandable bout logs, average win duration, and fastest pins.'
    },
    records: {
      title: 'Pillar 5: Record Book & Bout History (Phase 5)',
      desc: 'Provides career and season leaderboards filterable by weight class and era, plus individual wrestler career bout logs.'
    }
  }[pillarId] || { title: 'Command Hub Pillar', desc: '' };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
      <div className="flex items-center gap-2 text-red-900 font-extrabold text-base">
        {renderLucideIcon(AlertTriangle, 'h-5 w-5 text-amber-600')}
        {specs.title}
      </div>
      <p className="text-sm text-slate-600 leading-relaxed">{specs.desc}</p>
      <div className="flex flex-wrap gap-2.5 pt-1">
        <button
          type="button"
          onClick={onOpenMaster}
          className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md transition cursor-pointer"
        >
          Open Master Data (Pillar 1)
        </button>
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-4 py-2 rounded-md transition cursor-pointer"
        >
          &larr; Back to Command Hub
        </button>
      </div>
    </div>
  );
}
