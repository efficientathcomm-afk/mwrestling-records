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
// 0. FIREBASE INITIALIZATION & SHARED HELPERS (mwrest-records)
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
  seasons: 'mwrest_seasons_v1',
  roster: 'mwrest_roster_v1',
  comps: 'mwrest_comps_v1',
  events: 'mwrest_events_v1',
  bouts: 'mwrest_bouts_v1'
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
  'Sr.': 'Gr.'
};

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

function splitFirstAndLastName(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  const suffixes = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv']);
  if (parts.length >= 3 && suffixes.has(parts[parts.length - 1].toLowerCase())) {
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(' ')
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
  const parts = clean.split(' ');
  const set = new Set([clean, clean.toLowerCase()]);
  if (parts.length >= 2) {
    const first = parts[0];
    const last = parts.slice(1).join(' ');
    set.add(`${first[0]}. ${last}`);
    set.add(`${last}, ${first}`);
  }
  return Array.from(set);
}

function normalizeWeightValue(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (WEIGHT_CLASSES.includes(digits)) return digits;
  return digits || '125';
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

function getSeasonSnapshot(athlete, seasonId) {
  const meta = athlete?.seasonMeta?.[seasonId];
  return {
    weight: meta?.weight || athlete?.weight || '125',
    classYear: meta?.classYear || athlete?.classYear || ''
  };
}

function stripEventPrefixAndYear(rawName) {
  return String(rawName || '')
    .replace(/^\s*(vs\.?|at|@)\s+/i, '')
    .replace(/^\s*20\d{2}(-\d{2})?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function generateEventAliases(rawName) {
  const clean = String(rawName || '').trim();
  const stripped = stripEventPrefixAndYear(clean);
  const set = new Set();
  if (clean) {
    set.add(clean);
    set.add(clean.toLowerCase());
  }
  if (stripped) {
    set.add(stripped);
    set.add(stripped.toLowerCase());
  }
  return Array.from(set);
}

function resolveCanonicalEventSeries(rawName, eventSeriesList) {
  const stripped = stripEventPrefixAndYear(rawName);
  const norm = normalizePersonKey(stripped);
  if (!norm) return { matchType: 'new', series: null, candidates: [] };

  for (const s of eventSeriesList) {
    const pool = [s.canonicalName, ...(s.aliases || [])]
      .map(stripEventPrefixAndYear)
      .map(normalizePersonKey);
    if (pool.includes(norm)) {
      return { matchType: 'exact', series: s, candidates: [s] };
    }
  }

  const candidates = eventSeriesList.filter((s) => {
    const sNorm = normalizePersonKey(s.canonicalName);
    if (!sNorm) return false;
    return (
      levenshtein(norm, sNorm) <= 3 ||
      (norm.length >= 6 && sNorm.includes(norm)) ||
      (sNorm.length >= 6 && norm.includes(sNorm))
    );
  });

  if (candidates.length > 0) {
    return { matchType: 'fuzzy', series: candidates[0], candidates };
  }

  return { matchType: 'new', series: null, candidates: [] };
}

function normalizeScheduleDate(rawDate, seasonId) {
  const s = String(rawDate || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const parts = s.split(/[\/\-]/).map((p) => p.trim());
  if (parts.length >= 2) {
    const month = Number(parts[0]);
    const day = Number(parts[1]);
    let year = parts[2] ? Number(parts[2]) : null;
    if (year && year < 100) year += 2000;
    if (!year) {
      const startYear = Number(String(seasonId || '2026-27').split('-')[0]) || 2026;
      year = month >= 8 ? startYear : startYear + 1;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return s;
}

function inferScheduleType(rawType, rawName) {
  const t = String(rawType || '').toLowerCase();
  if (t.includes('tour') || t.includes('inv') || t.includes('open') || t.includes('champ')) {
    return 'tournament';
  }
  if (t.includes('dual')) return 'dual';
  const n = String(rawName || '').toLowerCase();
  if (
    n.includes('invite') ||
    n.includes('invitational') ||
    n.includes('open') ||
    n.includes('tournament') ||
    n.includes('championship') ||
    n.includes('classic') ||
    n.includes('regional')
  ) {
    return 'tournament';
  }
  return 'dual';
}

function inferSiteType(rawSite, rawName) {
  const s = String(rawSite || '').toLowerCase();
  if (s.startsWith('a') || s.includes('away') || s.includes('road')) return 'away';
  if (s.startsWith('n') || s.includes('neut')) return 'neutral';
  if (s.startsWith('h') || s.includes('home')) return 'home';
  if (/^\s*(at|@)\s+/i.test(String(rawName || ''))) return 'away';
  return 'home';
}

function parseBooleanFlag(val) {
  const v = String(val || '').trim().toLowerCase();
  return v === 'y' || v === 'yes' || v === 'true' || v === '1' || v === 'x';
}

// ============================================================================
// FLOWRESTLING TOURNAMENT CSV PARSER (12-COLUMN FLO EXPORT FORMAT)
// Date | Weight | Round | Winning Wrestler | Winning Team | Result | Win Type | Losing Wrestler | Losing Team | City | State | Event
// ============================================================================
function unwrapFormulaCell(raw) {
  let s = String(raw ?? '').trim();
  if (/^=\s*"/.test(s) && s.endsWith('"')) {
    s = s.replace(/^=\s*"/, '').slice(0, -1).replace(/""/g, '"').trim();
  } else if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).replace(/""/g, '"').trim();
  }
  return s;
}

function parseDelimitedRows(rawText) {
  const cleanText = String(rawText || '').replace(/^\uFEFF/, '');
  const firstNonEmpty = cleanText.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const tabCount = (firstNonEmpty.match(/\t/g) || []).length;
  const commaCount = (firstNonEmpty.match(/,/g) || []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(unwrapFormulaCell(cell));
      cell = '';
    } else if ((ch === '\n' || (ch === '\r' && next === '\n')) && !inQuotes) {
      if (ch === '\r') i++;
      row.push(unwrapFormulaCell(cell));
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(unwrapFormulaCell(cell));
    if (row.some((v) => v.length > 0)) rows.push(row);
  }
  return rows;
}

function normalizeFloWinType(rawWinType, rawResult) {
  const wt = String(rawWinType || '').trim().toUpperCase().replace(/\s+/g, '');
  const res = String(rawResult || '').trim().toUpperCase();

  if (wt === 'BYE' || res === 'BYE') return 'BYE';
  if (wt === 'NC' || res === 'NC') return 'NC';
  if (wt === 'F' || wt === 'FALL' || wt === 'PIN') return 'F';
  if (wt === 'TF' || wt === 'TECH' || wt === 'TF1.5') return 'TF';
  if (wt === 'MD' || wt === 'MAJ') return 'MD';
  if (wt === 'DEC' || wt === 'D' || wt === 'SV' || wt === 'TB' || wt === 'TB1' || wt === 'TB2') return 'DEC';
  if (wt === 'MFOR' || wt === 'M-FOR' || wt === 'MFFL' || wt === 'MED') return 'M-FOR';
  if (wt === 'FOR' || wt === 'FF') return 'FOR';
  if (wt === 'DEF' || wt === 'INJ') return 'DEF';
  if (wt === 'DQ') return 'DQ';

  // Fallback: inspect Result string if Win Type column is blank
  const prefixMatch = res.match(/^(DEC|MD|TF|FALL|F|M\s*FOR|MFFL|FOR|DEF|DQ|NC|BYE)\b/);
  if (prefixMatch) return normalizeFloWinType(prefixMatch[1], '');
  return 'DEC';
}

function parseFloScoreAndTime(rawResult, rawWinType) {
  const cleanResult = String(rawResult || '').trim();
  const method = normalizeFloWinType(rawWinType, cleanResult);

  if (method === 'BYE') {
    return {
      method: 'BYE',
      scoreDetail: 'BYE',
      winnerScore: 0,
      loserScore: 0,
      durationSec: null,
      isBye: true,
      isNoContest: false
    };
  }

  if (method === 'NC') {
    return {
      method: 'NC',
      scoreDetail: 'NC',
      winnerScore: 0,
      loserScore: 0,
      durationSec: null,
      isBye: false,
      isNoContest: true
    };
  }

  // Strip any leading method token from Result if present (e.g. "TF 16-1 2:44" -> "16-1 2:44")
  const strippedTail = cleanResult
    .replace(/^(DEC|MD|TF|FALL|F|M\s*FOR|MFFL|FOR|DEF|DQ)\b\s*/i, '')
    .trim();

  const scoreMatch = strippedTail.match(/(\d+)\s*-\s*(\d+)/);
  const winnerScore = scoreMatch ? Number(scoreMatch[1]) : null;
  const loserScore = scoreMatch ? Number(scoreMatch[2]) : null;

  const timeMatch = strippedTail.match(/(\d+):(\d{2})/);
  const durationSec = timeMatch ? Number(timeMatch[1]) * 60 + Number(timeMatch[2]) : null;
  const formattedTime = timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : '';

  let scoreDetail = method;
  if (method === 'F') {
    scoreDetail = formattedTime ? `FALL ${formattedTime}` : 'FALL';
  } else if (strippedTail && strippedTail !== '0-0') {
    scoreDetail = `${method} ${strippedTail}`;
  }

  return {
    method,
    scoreDetail,
    winnerScore,
    loserScore,
    durationSec,
    isBye: false,
    isNoContest: false
  };
}

function getTournamentRoundOrder(roundName) {
  const r = String(roundName || '').toLowerCase();
  if (r.includes('pigtail') || r.includes('prelim')) return 5;
  if (r.includes('champ') && r.includes('round 1')) return 10;
  if (r.includes('cons') && r.includes('round 1')) return 15;
  if (r.includes('champ') && r.includes('round 2')) return 20;
  if (r.includes('cons') && r.includes('round 2')) return 25;
  if (r.includes('champ') && r.includes('round 3')) return 30;
  if (r.includes('cons') && r.includes('round 3')) return 35;
  if (r.includes('quarter')) return 40;
  if (r.includes('cons') && r.includes('round 4')) return 45;
  if (r.includes('cons') && r.includes('round 5')) return 50;
  if (r.includes('cons') && r.includes('quarter')) return 55;
  if (r.includes('semi') && !r.includes('cons')) return 60;
  if (r.includes('cons') && r.includes('semi')) return 65;
  if (r.includes('7th')) return 70;
  if (r.includes('5th')) return 75;
  if (r.includes('3rd')) return 80;
  if (r.includes('final') || r.includes('1st')) return 90;
  return 50;
}

function inferPlacementFromRound(roundName, isWin) {
  const r = String(roundName || '').toLowerCase();
  if (r.includes('1st') || (r.includes('final') && !r.includes('quarter') && !r.includes('semi'))) {
    return isWin ? '1st' : '2nd';
  }
  if (r.includes('3rd')) return isWin ? '3rd' : '4th';
  if (r.includes('5th')) return isWin ? '5th' : '6th';
  if (r.includes('7th')) return isWin ? '7th' : '8th';
  return '';
}

function parseFloWrestlingTournamentCsv(csvText, options = {}) {
  const { targetSchool = 'Gettysburg', allRoster = [] } = options;
  const rows = parseDelimitedRows(csvText);
  if (rows.length < 2) {
    return { schools: [], bouts: [], wrestlerBoxes: [], totalCsvRows: 0 };
  }

  // Locate header row dynamically
  let headerRowIndex = rows.findIndex((r) => {
    const lower = r.map((c) => c.toLowerCase().trim());
    return (
      lower.some((c) => c === 'weight' || c === 'weight class') &&
      lower.some((c) => c === 'result')
    );
  });
  if (headerRowIndex === -1) headerRowIndex = 0;

  const header = rows[headerRowIndex].map((h) => h.toLowerCase().trim());
  const colIdx = {
    date: header.findIndex((h) => h === 'date'),
    weight: header.findIndex((h) => h === 'weight' || h.includes('weight')),
    round: header.findIndex((h) => h === 'round' || h.includes('round')),
    winner: header.findIndex((h) => h === 'winning wrestler' || h === 'winner'),
    winningTeam: header.findIndex((h) => h === 'winning team' || h === 'winner team'),
    result: header.findIndex((h) => h === 'result'),
    winType: header.findIndex((h) => h === 'win type' || h === 'method' || h === 'type'),
    loser: header.findIndex((h) => h === 'losing wrestler' || h === 'loser'),
    losingTeam: header.findIndex((h) => h === 'losing team' || h === 'loser team'),
    event: header.findIndex((h) => h === 'event' || h === 'tournament')
  };

  if (
    colIdx.weight === -1 ||
    colIdx.winner === -1 ||
    colIdx.loser === -1 ||
    colIdx.result === -1
  ) {
    throw new Error(
      `CSV headers must include Weight, Winning Wrestler, Result, and Losing Wrestler. Detected headers: [${rows[headerRowIndex].join(' | ')}]`
    );
  }

  const schoolSet = new Set();
  const rawRecords = [];

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const r = rows[i];
    const weight = normalizeWeightValue(r[colIdx.weight]);
    const round = colIdx.round >= 0 ? (r[colIdx.round] || '').trim() : '';
    const rawWinType = colIdx.winType >= 0 ? (r[colIdx.winType] || '').trim() : '';
    const rawResult = (r[colIdx.result] || '').trim();

    const winName = (r[colIdx.winner] || '').trim();
    const winTeam = colIdx.winningTeam >= 0 ? (r[colIdx.winningTeam] || '').trim() : '';
    const loseName = (r[colIdx.loser] || '').trim();
    const loseTeam = colIdx.losingTeam >= 0 ? (r[colIdx.losingTeam] || '').trim() : '';

    if (winTeam) schoolSet.add(winTeam);
    if (loseTeam) schoolSet.add(loseTeam);

    const parsedRes = parseFloScoreAndTime(rawResult, rawWinType);

    rawRecords.push({
      weight,
      round,
      winner: { name: winName, school: winTeam, isBye: !winName || /^bye$/i.test(winName) },
      loser: { name: loseName, school: loseTeam, isBye: !loseName || /^bye$/i.test(loseName) },
      res: parsedRes
    });
  }

  const normTarget = String(targetSchool || '').trim().toLowerCase();
  const emittedBouts = [];

  for (const rec of rawRecords) {
    const sides = [
      { me: rec.winner, opp: rec.loser, isWinnerRow: true },
      { me: rec.loser, opp: rec.winner, isWinnerRow: false }
    ];

    for (const side of sides) {
      if (side.me.isBye) continue;
      if (normTarget && side.me.school.toLowerCase() !== normTarget) continue;

      const identity = resolveAthleteIdentity(side.me.name, allRoster);
      const canonicalWrestlerName = identity.athlete?.name || side.me.name;
      const athleteId =
        identity.matchType === 'exact'
          ? identity.athlete.id
          : identity.matchType === 'fuzzy'
          ? identity.candidates[0].id
          : slugifyId('wrestler', side.me.name);

      let resultCode = 'L';
      let ptsFor = 0;
      let ptsAgainst = 0;

      if (rec.res.isBye || side.opp.isBye) {
        resultCode = 'BYE';
      } else if (rec.res.isNoContest) {
        resultCode = 'NC';
      } else {
        resultCode = side.isWinnerRow ? 'W' : 'L';
        if (rec.res.winnerScore !== null && rec.res.loserScore !== null) {
          ptsFor = side.isWinnerRow ? rec.res.winnerScore : rec.res.loserScore;
          ptsAgainst = side.isWinnerRow ? rec.res.loserScore : rec.res.winnerScore;
        }
      }

      const placement =
        resultCode === 'W' || resultCode === 'L'
          ? inferPlacementFromRound(rec.round, resultCode === 'W')
          : '';

      emittedBouts.push({
        weight: rec.weight,
        round: rec.round,
        roundOrder: getTournamentRoundOrder(rec.round),
        boutNumber: '',
        athleteId,
        wrestlerName: canonicalWrestlerName,
        rawWrestlerName: side.me.name,
        identityStatus: identity.matchType,
        opponentName: side.opp.isBye || rec.res.isBye ? 'Bye' : side.opp.name,
        opponentSchool: side.opp.school || '',
        result: resultCode,
        method: rec.res.method,
        scoreDetail: rec.res.scoreDetail,
        ptsFor,
        ptsAgainst,
        durationSec: rec.res.durationSec,
        placement,
        // Granular TrackWrestling scoring fields (populated in Stage B)
        td: 0,
        rv: 0,
        esc: 0,
        nf: 0,
        hasScoreSheetStats: false
      });
    }
  }

  // Group into per-wrestler round-by-round tournament boxes
  const byWrestler = new Map();
  for (const b of emittedBouts) {
    const key = `${b.weight}__${b.athleteId}`;
    if (!byWrestler.has(key)) {
      byWrestler.set(key, {
        weight: b.weight,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        identityStatus: b.identityStatus,
        wins: 0,
        losses: 0,
        falls: 0,
        tf: 0,
        md: 0,
        placeFinish: '',
        bouts: []
      });
    }
    const box = byWrestler.get(key);
    box.bouts.push(b);
    if (b.result === 'W') {
      box.wins++;
      if (b.method === 'F') box.falls++;
      if (b.method === 'TF') box.tf++;
      if (b.method === 'MD') box.md++;
    } else if (b.result === 'L') {
      box.losses++;
    }
    if (b.placement) box.placeFinish = b.placement;
  }

  const wrestlerBoxes = Array.from(byWrestler.values())
    .map((box) => ({
      ...box,
      bouts: box.bouts.sort((a, b) => a.roundOrder - b.roundOrder || Number(a.boutNumber || 0) - Number(b.boutNumber || 0))
    }))
    .sort((a, b) => Number(a.weight) - Number(b.weight) || a.wrestlerName.localeCompare(b.wrestlerName));

  const availableSchools = Array.from(schoolSet).sort((a, b) => a.localeCompare(b));

  return {
    schools: availableSchools,
    bouts: emittedBouts,
    wrestlerBoxes,
    totalCsvRows: rows.length - (headerRowIndex + 1)
  };
}

function formatDuration(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = String(Math.round(sec % 60)).padStart(2, '0');
  return `${m}:${s}`;
}

function getPlaceBadgeClass(placeFinish) {
  const p = String(placeFinish || '').toLowerCase();
  if (p.startsWith('1st')) {
    return 'bg-amber-400 text-amber-950 border border-amber-500 shadow-xs';
  }
  if (p.startsWith('2nd')) {
    return 'bg-slate-200 text-slate-900 border border-slate-400 shadow-xs';
  }
  if (p.startsWith('3rd')) {
    return 'bg-orange-200 text-orange-950 border border-orange-400 shadow-xs';
  }
  return 'bg-sky-100 text-sky-950 border border-sky-300';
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

// ============================================================================
// 1. MAIN WRESTLING COMMAND CENTER APP
// ============================================================================
export default function App() {
  const [user, setUser] = useState(null);
  const [cloudStatus, setCloudStatus] = useState('syncing'); // syncing | synced | error | local
  const [cloudSourceDetail, setCloudSourceDetail] = useState('Connecting to mwrest-records...');
  const [loading, setLoading] = useState(false);

  const [seasons, setSeasons] = useState(() => readLocalJson(LS_KEYS.seasons, DEFAULT_SEASONS));
  const [roster, setRoster] = useState(() => readLocalJson(LS_KEYS.roster, []));
  const [competitions, setCompetitions] = useState(() => readLocalJson(LS_KEYS.comps, []));
  const [eventSeries, setEventSeries] = useState(() => readLocalJson(LS_KEYS.events, []));
  const [bouts, setBouts] = useState(() => readLocalJson(LS_KEYS.bouts, []));

  // Navigation: 'home' | 'master' | 'ingest' | 'boxscores' | 'stats' | 'records'
  const [activePillar, setActivePillar] = useState('home');
  const [masterSection, setMasterSection] = useState('roster'); // roster | schedule | seasons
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
      const loadedSeries = eventsSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || '')));
      const loadedBouts = boutsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      setSeasons(loadedSeasons);
      setRoster(loadedRoster);
      setCompetitions(loadedComps);
      setEventSeries(loadedSeries);
      setBouts(loadedBouts);
      setCloudStatus('synced');
      setCloudSourceDetail(
        `Connected to mwrest-records (${loadedRoster.length} athletes, ${loadedComps.length} events, ${loadedBouts.length} bouts)`
      );

      localStorage.setItem(LS_KEYS.seasons, JSON.stringify(loadedSeasons));
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(loadedRoster));
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(loadedComps));
      localStorage.setItem(LS_KEYS.events, JSON.stringify(loadedSeries));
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
        const snap = getSeasonSnapshot(w, selectedSeason);
        return {
          ...w,
          displayWeight: snap.weight,
          displayClassYear: snap.classYear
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

  async function persistRosterItem(item, targetSeason = selectedSeason) {
    const id = item.id || slugifyId('wrestler', item.name);
    const prev = roster.find((r) => r.id === id) || {};
    const nextSeasons = Array.from(new Set([...(prev.seasons || []), ...(item.seasons || []), targetSeason]));
    const nextSeasonMeta = {
      ...(prev.seasonMeta || {}),
      ...(item.seasonMeta || {}),
      [targetSeason]: {
        weight: item.weight || prev.weight || '125',
        classYear: item.classYear || prev.classYear || ''
      }
    };
    const { firstName, lastName } = splitFirstAndLastName(item.name);

    const payload = {
      ...prev,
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
      seasons: nextSeasons,
      seasonMeta: nextSeasonMeta,
      aliases: Array.from(
        new Set([...(prev.aliases || []), ...(item.aliases || []), ...generateAliases(item.name)])
      )
    };

    const next = [...roster.filter((r) => r.id !== id), payload];
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
    try {
      await setDoc(doc(db, ROSTER_COLLECTION, id), payload, { merge: true });
      setCloudStatus('synced');
      setStatusBanner(`Saved ${payload.name} (${targetSeason}) to ${ROSTER_COLLECTION}.`);
    } catch (err) {
      console.error('[mwrest] Roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving ${payload.name}: ${err?.message}`);
    }
  }

  async function commitResolvedRosterRows(resolvedRows, targetSeason = selectedSeason) {
    if (!resolvedRows.length) return;
    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const row of resolvedRows) {
      const targetId =
        row.targetAthleteId && row.targetAthleteId !== '__NEW__'
          ? row.targetAthleteId
          : slugifyId('wrestler', row.name);

      const prev = map.get(targetId) || {};
      const canonicalName = prev.name || row.name;
      const { firstName, lastName } = splitFirstAndLastName(canonicalName);
      const seasonsSet = new Set([...(prev.seasons || []), targetSeason]);
      const nextSeasonMeta = {
        ...(prev.seasonMeta || {}),
        [targetSeason]: {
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
        seasonMeta: nextSeasonMeta,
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
      setStatusBanner(`Linked & saved ${resolvedRows.length} wrestler(s) to ${targetSeason}.`);
    } catch (err) {
      console.error('[mwrest] Bulk roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Bulk import error: ${err?.message}`);
    }
  }

  async function handleMergeAthletes(primaryId, duplicateId) {
    if (!primaryId || !duplicateId || primaryId === duplicateId) return;
    const primary = roster.find((a) => a.id === primaryId);
    const dup = roster.find((a) => a.id === duplicateId);
    if (!primary || !dup) return;

    const { firstName, lastName } = splitFirstAndLastName(primary.name);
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
      setStatusBanner(`Merged "${dup.name}" into canonical profile "${primary.name}".`);
    } catch (err) {
      console.error('[mwrest] Merge athletes error:', err);
      setCloudStatus('error');
      setStatusBanner(`Merge error: ${err?.message}`);
    }
  }

  async function deleteRosterItem(id) {
    const target = roster.find((r) => r.id === id);
    if (!target) return;

    const remainingSeasons = (target.seasons || []).filter((s) => s !== selectedSeason);
    if (remainingSeasons.length > 0) {
      const updated = { ...target, seasons: remainingSeasons };
      const next = [...roster.filter((r) => r.id !== id), updated];
      setRoster(next);
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
      try {
        await setDoc(doc(db, ROSTER_COLLECTION, id), updated, { merge: true });
        setStatusBanner(`Removed ${target.name} from ${selectedSeason} (preserved career record).`);
      } catch (err) {
        console.error('[mwrest] Remove season from wrestler error:', err);
      }
      return;
    }

    const next = roster.filter((r) => r.id !== id);
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
    try {
      await deleteDoc(doc(db, ROSTER_COLLECTION, id));
      setStatusBanner(`Deleted ${target.name} from ${ROSTER_COLLECTION}.`);
    } catch (err) {
      console.error('[mwrest] Delete roster error:', err);
    }
  }

  async function persistCompetitionItem(comp) {
    const id = comp.id || slugifyId('comp', `${comp.seasonId}_${comp.date}_${comp.name}`);
    const seasonId = comp.seasonId || selectedSeason;

    let seriesId = comp.canonicalEventId;
    let canonicalName = comp.canonicalEventName;
    if (!seriesId) {
      const resolved = resolveCanonicalEventSeries(comp.name, eventSeries);
      if (resolved.series) {
        seriesId = resolved.series.id;
        canonicalName = resolved.series.canonicalName;
      } else {
        const clean = stripEventPrefixAndYear(comp.name) || comp.name;
        seriesId = slugifyId('series', clean);
        canonicalName = clean;
      }
    }

    const prevSeries = eventSeries.find((s) => s.id === seriesId) || {};
    const updatedSeries = {
      ...prevSeries,
      id: seriesId,
      canonicalName: prevSeries.canonicalName || canonicalName || stripEventPrefixAndYear(comp.name),
      eventType: comp.eventType || prevSeries.eventType || 'dual',
      isConference: Boolean(comp.isConference || prevSeries.isConference),
      isPostseason: Boolean(comp.isPostseason || prevSeries.isPostseason),
      seasons: Array.from(new Set([...(prevSeries.seasons || []), seasonId])),
      aliases: Array.from(
        new Set([
          ...(prevSeries.aliases || []),
          ...generateEventAliases(comp.name),
          ...generateEventAliases(canonicalName)
        ])
      )
    };

    const payload = {
      ...comp,
      id,
      seasonId,
      canonicalEventId: seriesId,
      canonicalEventName: updatedSeries.canonicalName
    };

    const nextComps = [...competitions.filter((c) => c.id !== id), payload].sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
    );
    const nextSeries = [...eventSeries.filter((s) => s.id !== seriesId), updatedSeries].sort(
      (a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || ''))
    );

    setCompetitions(nextComps);
    setEventSeries(nextSeries);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeries));

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, COMP_COLLECTION, id), payload, { merge: true });
      batch.set(doc(db, EVENTS_COLLECTION, seriesId), updatedSeries, { merge: true });
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Saved "${payload.name}" -> linked to canonical series "${updatedSeries.canonicalName}".`
      );
    } catch (err) {
      console.error('[mwrest] Competition write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving event: ${err?.message}`);
    }
  }

  async function commitResolvedScheduleRows(resolvedRows, targetSeason = selectedSeason) {
    if (!resolvedRows.length) return;
    const seriesMap = new Map(eventSeries.map((s) => [s.id, s]));
    const compMap = new Map(competitions.map((c) => [c.id, c]));
    const batch = writeBatch(db);

    for (const row of resolvedRows) {
      let seriesId = row.targetSeriesId;
      let canonicalName = row.canonicalName;

      if (!seriesId || seriesId === '__NEW__') {
        const clean = stripEventPrefixAndYear(row.name) || row.name.trim();
        seriesId = slugifyId('series', clean);
        canonicalName = clean;
      }

      const prevSeries = seriesMap.get(seriesId) || {};
      const finalCanonicalName =
        prevSeries.canonicalName || canonicalName || stripEventPrefixAndYear(row.name);

      const updatedSeries = {
        ...prevSeries,
        id: seriesId,
        canonicalName: finalCanonicalName,
        eventType: row.eventType || prevSeries.eventType || 'dual',
        isConference: Boolean(row.isConference || prevSeries.isConference),
        isPostseason: Boolean(row.isPostseason || prevSeries.isPostseason),
        seasons: Array.from(new Set([...(prevSeries.seasons || []), targetSeason])),
        aliases: Array.from(
          new Set([
            ...(prevSeries.aliases || []),
            ...generateEventAliases(row.name),
            ...generateEventAliases(finalCanonicalName)
          ])
        )
      };

      seriesMap.set(seriesId, updatedSeries);
      batch.set(doc(db, EVENTS_COLLECTION, seriesId), updatedSeries, { merge: true });

      const compId = slugifyId('comp', `${targetSeason}_${row.date}_${row.name}`);
      const compPayload = {
        id: compId,
        seasonId: targetSeason,
        date: row.date || '',
        name: row.name,
        canonicalEventId: seriesId,
        canonicalEventName: finalCanonicalName,
        eventType: row.eventType || 'dual',
        locationType: row.locationType || 'home',
        venue: row.venue || '',
        startingWeight: row.eventType === 'dual' ? row.startingWeight || '125' : '',
        isConference: Boolean(row.isConference),
        isPostseason: Boolean(row.isPostseason)
      };

      compMap.set(compId, compPayload);
      batch.set(doc(db, COMP_COLLECTION, compId), compPayload, { merge: true });
    }

    const nextSeriesList = Array.from(seriesMap.values()).sort((a, b) =>
      String(a.canonicalName || '').localeCompare(String(b.canonicalName || ''))
    );
    const nextCompsList = Array.from(compMap.values()).sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
    );

    setEventSeries(nextSeriesList);
    setCompetitions(nextCompsList);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextCompsList));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Imported ${resolvedRows.length} event(s) into ${targetSeason} and linked canonical series.`
      );
    } catch (err) {
      console.error('[mwrest] Bulk schedule write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Bulk schedule import error: ${err?.message}`);
    }
  }

  async function handleMergeEventSeries(primarySeriesId, duplicateSeriesId) {
    if (!primarySeriesId || !duplicateSeriesId || primarySeriesId === duplicateSeriesId) return;
    const primary = eventSeries.find((s) => s.id === primarySeriesId);
    const dup = eventSeries.find((s) => s.id === duplicateSeriesId);
    if (!primary || !dup) return;

    const mergedSeries = {
      ...primary,
      isConference: Boolean(primary.isConference || dup.isConference),
      isPostseason: Boolean(primary.isPostseason || dup.isPostseason),
      seasons: Array.from(new Set([...(primary.seasons || []), ...(dup.seasons || [])])),
      aliases: Array.from(
        new Set([
          ...(primary.aliases || []),
          ...(dup.aliases || []),
          ...generateEventAliases(dup.canonicalName)
        ])
      )
    };

    const updatedComps = competitions.map((c) =>
      c.canonicalEventId === duplicateSeriesId
        ? { ...c, canonicalEventId: primarySeriesId, canonicalEventName: primary.canonicalName }
        : c
    );
    const nextSeries = [
      ...eventSeries.filter((s) => s.id !== primarySeriesId && s.id !== duplicateSeriesId),
      mergedSeries
    ].sort((a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || '')));

    setCompetitions(updatedComps);
    setEventSeries(nextSeries);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(updatedComps));
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeries));

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, EVENTS_COLLECTION, primarySeriesId), mergedSeries, { merge: true });
      batch.delete(doc(db, EVENTS_COLLECTION, duplicateSeriesId));
      updatedComps
        .filter((c) => c.canonicalEventId === primarySeriesId)
        .forEach((c) => {
          batch.set(doc(db, COMP_COLLECTION, c.id), c, { merge: true });
        });
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Merged series "${dup.canonicalName}" into "${primary.canonicalName}".`
      );
    } catch (err) {
      console.error('[mwrest] Merge event series error:', err);
      setCloudStatus('error');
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

  /**
   * Commits parsed tournament bouts (from FloWrestling CSV) to master_bouts
   * and updates the linked competition's ingestion status & bout count.
   */
  async function saveFloTournamentBouts({
    competition,
    parsedBouts,
    tournamentFinish,
    tournamentTeamPts
  }) {
    if (!competition || !parsedBouts.length) return;

    const batch = writeBatch(db);
    const boutMap = new Map(bouts.map((b) => [b.id, b]));

    // Remove existing Flo CSV bouts for this competition so re-importing is idempotent
    for (const existing of bouts) {
      if (existing.competitionId === competition.id && existing.source === 'flo_csv') {
        boutMap.delete(existing.id);
        batch.delete(doc(db, BOUTS_COLLECTION, existing.id));
      }
    }

    parsedBouts.forEach((b, idx) => {
      const boutId = slugifyId(
        'bout',
        `${competition.id}_${b.weight}_${b.athleteId}_${b.round}_${b.opponentName}_${idx}`
      );
      const docPayload = {
        id: boutId,
        seasonId: competition.seasonId,
        competitionId: competition.id,
        competitionName: competition.name,
        canonicalEventId: competition.canonicalEventId || '',
        canonicalEventName: competition.canonicalEventName || competition.name,
        date: competition.date || '',
        eventType: 'tournament',
        isConference: Boolean(competition.isConference),
        isPostseason: Boolean(competition.isPostseason),
        source: 'flo_csv',
        weight: b.weight,
        round: b.round,
        roundOrder: b.roundOrder,
        boutNumber: b.boutNumber,
        athleteId: b.athleteId,
        wrestlerName: b.wrestlerName,
        opponentName: b.opponentName,
        opponentSchool: b.opponentSchool,
        result: b.result,
        method: b.method,
        scoreDetail: b.scoreDetail,
        ptsFor: b.ptsFor,
        ptsAgainst: b.ptsAgainst,
        durationSec: b.durationSec,
        placement: b.placement || '',
        td: b.td || 0,
        rv: b.rv || 0,
        esc: b.esc || 0,
        nf: b.nf || 0,
        hasScoreSheetStats: false
      };

      boutMap.set(boutId, docPayload);
      batch.set(doc(db, BOUTS_COLLECTION, boutId), docPayload, { merge: true });
    });

    const updatedComp = {
      ...competition,
      tournamentFinish: tournamentFinish || competition.tournamentFinish || '',
      tournamentTeamPts:
        tournamentTeamPts !== '' && tournamentTeamPts != null
          ? Number(tournamentTeamPts)
          : competition.tournamentTeamPts ?? null,
      floCsvImported: true,
      boutCount: parsedBouts.length
    };

    const nextComps = [...competitions.filter((c) => c.id !== competition.id), updatedComp].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '')
    );
    const nextBouts = Array.from(boutMap.values());

    batch.set(doc(db, COMP_COLLECTION, competition.id), updatedComp, { merge: true });

    setCompetitions(nextComps);
    setBouts(nextBouts);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));
    localStorage.setItem(LS_KEYS.bouts, JSON.stringify(nextBouts));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Saved ${parsedBouts.length} FloWrestling bouts for "${competition.name}" to ${BOUTS_COLLECTION}.`
      );
    } catch (err) {
      console.error('[mwrest] Save Flo bouts error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving tournament bouts: ${err?.message}`);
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
                        <div className="text-[10px] text-slate-500">
                          Seasons: {(a.seasons || []).join(', ') || '—'}
                        </div>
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
                  : cloudStatus === 'error'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {cloudStatus === 'synced' ? (
                <>
                  {renderLucideIcon(Cloud, 'w-3.5 h-3.5 text-emerald-400')}
                  <span>Cloud Synced ({bouts.length})</span>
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

            {/* Return to Landing Button (shown only when off landing page) */}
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

        {/* PILLAR NAVIGATION SUB-BAR (VISIBLE ONLY WHEN OFF MAIN LANDING PAGE) */}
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

      {/* ATHLETE CAREER PROFILE MODAL */}
      {inspectedAthlete && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">{inspectedAthlete.name}</h3>
                <p className="text-xs text-slate-500">
                  Canonical ID: <code>{inspectedAthlete.id}</code> &bull;{' '}
                  {inspectedAthlete.height ? `Ht: ${inspectedAthlete.height}` : ''}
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
                <strong>Track/Flo Aliases:</strong>{' '}
                {(inspectedAthlete.aliases || []).join(', ') || '—'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Season-by-Season History
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="py-1.5 px-3 text-left">Season</th>
                      <th className="py-1.5 px-3 text-center">Class</th>
                      <th className="py-1.5 px-3 text-center">Weight Class</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(inspectedAthlete.seasons || []).sort().map((sId) => {
                      const snap = getSeasonSnapshot(inspectedAthlete, sId);
                      return (
                        <tr key={sId}>
                          <td className="py-1.5 px-3 font-bold text-slate-900">{sId}</td>
                          <td className="py-1.5 px-3 text-center">{snap.classYear || '—'}</td>
                          <td className="py-1.5 px-3 text-center font-bold text-red-900">
                            {snap.weight} lbs
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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
            dualStats={dualStats}
            boutsCount={bouts.filter((b) => b.seasonId === selectedSeason).length}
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
            eventSeries={eventSeries}
            masterSection={masterSection}
            setMasterSection={setMasterSection}
            onSaveWrestler={persistRosterItem}
            onCommitResolvedRoster={commitResolvedRosterRows}
            onMergeAthletes={handleMergeAthletes}
            onDeleteWrestler={deleteRosterItem}
            onInspectAthlete={setInspectedAthlete}
            onSaveComp={persistCompetitionItem}
            onCommitResolvedSchedule={commitResolvedScheduleRows}
            onMergeEventSeries={handleMergeEventSeries}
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
            onGoToSchedule={() => {
              setMasterSection('schedule');
              setActivePillar('master');
            }}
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
// 2. FIVE-PILLAR COMMAND HUB LANDING PAGE
// ============================================================================
function FivePillarLandingPage({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  seasonComps,
  dualStats,
  boutsCount,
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
      subtitle: 'Cross-Season Roster, Event Series, Schedule & Rulesets',
      description:
        'Manage 8-field wrestler profiles (including Major), season-over-season carry-overs, canonical tournament/opponent series, and rulesets.',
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
      subtitle: 'FloWrestling CSV + TrackWrestling Print Score Sheet Parser',
      description:
        'Import FloWrestling CSV exports for round-by-round tournament boxes and place finishes, then merge TrackWrestling Print Score Sheets for Td3/R2/E1 telemetry.',
      icon: Upload,
      status: 'Flo CSV Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${boutsCount} Season Bouts Loaded`,
      actionLabel: 'Open Ingestion Workbench'
    },
    {
      id: 'boxscores',
      step: 'PILLAR 3 • PHASE 3–4',
      title: 'Event Box Scores & Recaps',
      subtitle: '10-Weight Dual Box Scores & Tournament Round Boxes',
      description:
        'Generate clean, crisp dual meet box scores and round-by-round tournament brackets ready for gettysburgsports.com and Sidearm Sports.',
      icon: ClipboardList,
      status: 'Planned',
      statusClass: 'bg-slate-100 text-slate-700 border-slate-300',
      metric: `${dualStats.totalDuals} Duals • ${tourneys.length} Tourneys`,
      actionLabel: 'View Box Score Spec'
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
            className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3.5 py-2 rounded-md transition cursor-pointer"
          >
            {renderLucideIcon(Upload, 'h-3.5 w-3.5')}
            Import Flo CSV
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
// 3. PILLAR 1: MASTER DATA SECTION (CROSS-SEASON ROSTER, SCHEDULE, SEASONS)
// ============================================================================
function MasterDataSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  allRoster,
  seasonComps,
  eventSeries,
  masterSection,
  setMasterSection,
  onSaveWrestler,
  onCommitResolvedRoster,
  onMergeAthletes,
  onDeleteWrestler,
  onInspectAthlete,
  onSaveComp,
  onCommitResolvedSchedule,
  onMergeEventSeries,
  onDeleteComp,
  onSaveSeason,
  onNotify
}) {
  const [editingAthleteId, setEditingAthleteId] = useState(null);
  const [name, setName] = useState('');
  const [classYear, setClassYear] = useState('Fr.');
  const [weight, setWeight] = useState('125');
  const [height, setHeight] = useState('');
  const [hometown, setHometown] = useState('');
  const [highSchool, setHighSchool] = useState('');
  const [major, setMajor] = useState('');
  const [pronunciation, setPronunciation] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');

  const [bulkLines, setBulkLines] = useState('');
  const [pendingFuzzyQueue, setPendingFuzzyQueue] = useState([]);
  const [rosterSearch, setRosterSearch] = useState('');

  const [showCarryOverModal, setShowCarryOverModal] = useState(false);
  const [carrySourceSeason, setCarrySourceSeason] = useState('');
  const [selectedReturnerIds, setSelectedReturnerIds] = useState({});

  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateId, setMergeDuplicateId] = useState('');

  const [compDate, setCompDate] = useState('');
  const [compName, setCompName] = useState('');
  const [selectedSeriesId, setSelectedSeriesId] = useState('__AUTO__');
  const [eventType, setEventType] = useState('dual');
  const [locationType, setLocationType] = useState('home');
  const [venue, setVenue] = useState('');
  const [startingWeight, setStartingWeight] = useState('125');
  const [isConference, setIsConference] = useState(false);
  const [isPostseason, setIsPostseason] = useState(false);

  const [bulkScheduleLines, setBulkScheduleLines] = useState('');
  const [pendingSeriesQueue, setPendingSeriesQueue] = useState([]);

  const [showSeriesMergeModal, setShowSeriesMergeModal] = useState(false);
  const [mergePrimarySeriesId, setMergePrimarySeriesId] = useState('');
  const [mergeDuplicateSeriesId, setMergeDuplicateSeriesId] = useState('');

  const [newSeasonId, setNewSeasonId] = useState('');
  const [tdPoints, setTdPoints] = useState(3);

  const liveNameMatch = useMemo(() => {
    if (editingAthleteId || !name.trim()) return null;
    const res = resolveAthleteIdentity(name, allRoster);
    if (res.matchType === 'new') return null;
    return res;
  }, [name, allRoster, editingAthleteId]);

  const liveEventSeriesMatch = useMemo(() => {
    if (!compName.trim() || selectedSeriesId !== '__AUTO__') return null;
    const res = resolveCanonicalEventSeries(compName, eventSeries);
    if (res.matchType === 'new') return null;
    return res;
  }, [compName, eventSeries, selectedSeriesId]);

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

  const priorSeasonCandidates = useMemo(() => {
    if (!carrySourceSeason) return [];
    return allRoster
      .filter(
        (w) =>
          (w.seasons || []).includes(carrySourceSeason) &&
          !(w.seasons || []).includes(selectedSeason)
      )
      .sort((a, b) => Number(a.weight || 999) - Number(b.weight || 999));
  }, [allRoster, carrySourceSeason, selectedSeason]);

  function openCarryOverModal() {
    const otherSeasons = seasons.map((s) => s.seasonId).filter((id) => id !== selectedSeason);
    const defaultSrc = otherSeasons[0] || '';
    setCarrySourceSeason(defaultSrc);

    const initialChecks = {};
    allRoster
      .filter(
        (w) =>
          (w.seasons || []).includes(defaultSrc) &&
          !(w.seasons || []).includes(selectedSeason)
      )
      .forEach((w) => {
        const snap = getSeasonSnapshot(w, defaultSrc);
        if (snap.classYear !== 'Sr.' && snap.classYear !== 'Gr.') {
          initialChecks[w.id] = true;
        }
      });
    setSelectedReturnerIds(initialChecks);
    setShowCarryOverModal(true);
  }

  async function handleConfirmCarryOver() {
    const chosen = priorSeasonCandidates.filter((w) => selectedReturnerIds[w.id]);
    if (!chosen.length) {
      setShowCarryOverModal(false);
      return;
    }

    const rowsToCommit = chosen.map((w) => {
      const prevSnap = getSeasonSnapshot(w, carrySourceSeason);
      const bumpedClass = CLASS_PROGRESSION[prevSnap.classYear] || prevSnap.classYear || '';
      return {
        targetAthleteId: w.id,
        name: w.name,
        classYear: bumpedClass,
        weight: prevSnap.weight,
        height: w.height || '',
        hometown: w.hometown || '',
        highSchool: w.highSchool || '',
        major: w.major || '',
        pronunciation: w.pronunciation || ''
      };
    });

    await onCommitResolvedRoster(rowsToCommit, selectedSeason);
    setShowCarryOverModal(false);
  }

  function loadWrestlerIntoForm(w) {
    setEditingAthleteId(w.id);
    setName(w.name || '');
    setClassYear(w.displayClassYear || w.classYear || 'Fr.');
    setWeight(w.displayWeight || w.weight || '125');
    setHeight(w.height || '');
    setHometown(w.hometown || '');
    setHighSchool(w.highSchool || '');
    setMajor(w.major || '');
    setPronunciation(w.pronunciation || '');
    setAliasesInput((w.aliases || []).join(', '));
  }

  function resetWrestlerForm() {
    setEditingAthleteId(null);
    setName('');
    setClassYear('Fr.');
    setWeight('125');
    setHeight('');
    setHometown('');
    setHighSchool('');
    setMajor('');
    setPronunciation('');
    setAliasesInput('');
  }

  async function handleWrestlerSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;

    const resolvedId =
      editingAthleteId ||
      (liveNameMatch?.matchType === 'exact' ? liveNameMatch.athlete.id : slugifyId('wrestler', name));

    const existing = allRoster.find((r) => r.id === resolvedId);
    const extraAliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await onSaveWrestler(
      {
        ...(existing || {}),
        id: resolvedId,
        name: existing?.name || name.trim(),
        classYear,
        weight,
        height: height.trim(),
        hometown: hometown.trim(),
        highSchool: highSchool.trim(),
        major: major.trim(),
        pronunciation: pronunciation.trim(),
        aliases: [...(existing?.aliases || []), ...extraAliases, name.trim()]
      },
      selectedSeason
    );
    resetWrestlerForm();
  }

  async function handleParseAndImportTsv() {
    const lines = String(bulkLines || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((line) => line.trim().length > 0);

    if (!lines.length) return;

    const autoResolved = [];
    const fuzzyNeedsReview = [];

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

      const parsedRow = {
        name: rawName,
        classYear: (cols[1] || '').trim(),
        weight: normalizeWeightValue(cols[2]),
        height: (cols[3] || '').trim(),
        hometown: (cols[4] || '').trim(),
        highSchool: (cols[5] || '').trim(),
        major: (cols[6] || '').trim(),
        pronunciation: (cols[7] || '').trim()
      };

      const identity = resolveAthleteIdentity(rawName, allRoster);
      if (identity.matchType === 'exact') {
        autoResolved.push({
          ...parsedRow,
          targetAthleteId: identity.athlete.id
        });
      } else if (identity.matchType === 'fuzzy') {
        fuzzyNeedsReview.push({
          row: parsedRow,
          candidates: identity.candidates,
          selectedTargetId: identity.candidates[0].id
        });
      } else {
        autoResolved.push({
          ...parsedRow,
          targetAthleteId: slugifyId('wrestler', rawName)
        });
      }
    });

    if (autoResolved.length > 0) {
      await onCommitResolvedRoster(autoResolved, selectedSeason);
    }

    if (fuzzyNeedsReview.length > 0) {
      setPendingFuzzyQueue(fuzzyNeedsReview);
      onNotify?.(
        `Imported ${autoResolved.length} wrestler(s); ${fuzzyNeedsReview.length} probable returning wrestler(s) need confirmation below.`
      );
    }

    setBulkLines('');
  }

  async function handleConfirmFuzzyQueue() {
    if (!pendingFuzzyQueue.length) return;
    const rowsToCommit = pendingFuzzyQueue.map((item) => ({
      ...item.row,
      targetAthleteId: item.selectedTargetId
    }));
    await onCommitResolvedRoster(rowsToCommit, selectedSeason);
    setPendingFuzzyQueue([]);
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
    const encodeCell = (val) => {
      const s = String(val ?? '');
      if (format === 'csv') return `"${s.replace(/"/g, '""')}"`;
      return s.replace(/[\t\r\n]+/g, ' ');
    };

    const rows = [
      headers.map(encodeCell).join(sep),
      ...filteredRoster.map((w) =>
        [
          w.name,
          w.displayClassYear,
          w.displayWeight,
          w.height,
          w.hometown,
          w.highSchool,
          w.major,
          w.pronunciation
        ]
          .map(encodeCell)
          .join(sep)
      )
    ].join('\n');

    const ext = format === 'csv' ? 'csv' : format === 'tsv' ? 'tsv' : 'txt';
    const mime = format === 'csv' ? 'text/csv;charset=utf-8;' : 'text/plain;charset=utf-8;';
    downloadTextFile(`gettysburg_wrestling_roster_${selectedSeason}.${ext}`, rows, mime);
    onNotify?.(`Exported ${filteredRoster.length} roster rows as .${ext.toUpperCase()}.`);
  }

  async function handleCompSubmit(e) {
    e.preventDefault();
    if (!compName.trim()) return;
    const chosenSeries =
      selectedSeriesId !== '__AUTO__'
        ? eventSeries.find((s) => s.id === selectedSeriesId)
        : liveEventSeriesMatch?.series || null;

    await onSaveComp({
      seasonId: selectedSeason,
      date: compDate,
      name: compName.trim(),
      canonicalEventId: chosenSeries?.id || '',
      canonicalEventName: chosenSeries?.canonicalName || '',
      eventType,
      locationType,
      venue: venue.trim(),
      startingWeight,
      isConference,
      isPostseason
    });
    setCompName('');
    setVenue('');
    setSelectedSeriesId('__AUTO__');
  }

  async function handleParseAndImportScheduleTsv() {
    const lines = String(bulkScheduleLines || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((line) => line.trim().length > 0);

    if (!lines.length) return;

    const autoResolved = [];
    const fuzzyNeedsReview = [];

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
        /^(event|opponent|meet|tournament|match)/i.test(col1)
      ) {
        return;
      }

      const rawDate = col0;
      const rawName = col1 || col0;
      const parsedDate = col1 ? normalizeScheduleDate(rawDate, selectedSeason) : '';
      const inferredType = inferScheduleType(cols[2], rawName);
      const inferredSite = inferSiteType(cols[3], rawName);
      const parsedVenue = (cols[4] || '').trim();
      const parsedStartWt =
        inferredType === 'dual' ? normalizeWeightValue(cols[5] || '125') : '';
      const ccFlag =
        parseBooleanFlag(cols[6]) || /\bcentennial\b/i.test(rawName);
      const postFlag =
        parseBooleanFlag(cols[7]) ||
        /\b(centennial\s*conference\s*championships?|ncaa|regional|nationals?)\b/i.test(rawName);

      const parsedRow = {
        date: parsedDate,
        name: rawName,
        eventType: inferredType,
        locationType: inferredSite,
        venue: parsedVenue,
        startingWeight: parsedStartWt,
        isConference: ccFlag,
        isPostseason: postFlag
      };

      const resolved = resolveCanonicalEventSeries(rawName, eventSeries);
      if (resolved.matchType === 'exact') {
        autoResolved.push({
          ...parsedRow,
          targetSeriesId: resolved.series.id,
          canonicalName: resolved.series.canonicalName
        });
      } else if (resolved.matchType === 'fuzzy') {
        fuzzyNeedsReview.push({
          row: parsedRow,
          candidates: resolved.candidates,
          selectedSeriesId: resolved.candidates[0].id
        });
      } else {
        const cleanCanonical = stripEventPrefixAndYear(rawName) || rawName;
        autoResolved.push({
          ...parsedRow,
          targetSeriesId: slugifyId('series', cleanCanonical),
          canonicalName: cleanCanonical
        });
      }
    });

    if (autoResolved.length > 0) {
      await onCommitResolvedSchedule(autoResolved, selectedSeason);
    }

    if (fuzzyNeedsReview.length > 0) {
      setPendingSeriesQueue(fuzzyNeedsReview);
      onNotify?.(
        `Imported ${autoResolved.length} event(s); ${fuzzyNeedsReview.length} probable recurring series/opponent(s) need confirmation below.`
      );
    }

    setBulkScheduleLines('');
  }

  async function handleConfirmFuzzySeriesQueue() {
    if (!pendingSeriesQueue.length) return;
    const rowsToCommit = pendingSeriesQueue.map((item) => {
      if (item.selectedSeriesId === '__NEW__') {
        const cleanCanonical = stripEventPrefixAndYear(item.row.name) || item.row.name;
        return {
          ...item.row,
          targetSeriesId: slugifyId('series', cleanCanonical),
          canonicalName: cleanCanonical
        };
      }
      const chosen = eventSeries.find((s) => s.id === item.selectedSeriesId);
      return {
        ...item.row,
        targetSeriesId: item.selectedSeriesId,
        canonicalName: chosen?.canonicalName || stripEventPrefixAndYear(item.row.name)
      };
    });
    await onCommitResolvedSchedule(rowsToCommit, selectedSeason);
    setPendingSeriesQueue([]);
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

        <div className="flex flex-wrap items-center gap-2">
          {masterSection === 'roster' && (
            <>
              <button
                type="button"
                onClick={openCarryOverModal}
                className="inline-flex items-center gap-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
              >
                {renderLucideIcon(UserPlus, 'h-3.5 w-3.5')}
                Carry Over Returners
              </button>
              <button
                type="button"
                onClick={() => {
                  setMergePrimaryId(allRoster[0]?.id || '');
                  setMergeDuplicateId(allRoster[1]?.id || '');
                  setShowMergeModal(true);
                }}
                className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
              >
                {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
                Merge Duplicates
              </button>
            </>
          )}

          {masterSection === 'schedule' && eventSeries.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setMergePrimarySeriesId(eventSeries[0]?.id || '');
                setMergeDuplicateSeriesId(eventSeries[1]?.id || '');
                setShowSeriesMergeModal(true);
              }}
              className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-1.5 rounded-md transition cursor-pointer"
            >
              {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
              Merge Event Series
            </button>
          )}

          <span className="text-xs font-bold uppercase text-slate-500 ml-1">Season:</span>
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

      {/* FUZZY IDENTITY CONFIRMATION QUEUE (SEASON-OVER-SEASON MATCHING) */}
      {masterSection === 'roster' && pendingFuzzyQueue.length > 0 && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-amber-950 font-extrabold text-sm">
              {renderLucideIcon(AlertTriangle, 'h-4 w-4 text-amber-700')}
              Confirm Returning Wrestler Matches ({pendingFuzzyQueue.length})
            </div>
            <button
              type="button"
              onClick={() => setPendingFuzzyQueue([])}
              className="text-xs text-amber-800 hover:text-amber-950 font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-amber-900">
            These pasted names closely match existing athletes in <code>master_roster</code>. Link
            them to preserve career records across seasons, or choose{' '}
            <strong>Create New Athlete</strong>:
          </p>
          <div className="space-y-2">
            {pendingFuzzyQueue.map((item, idx) => (
              <div
                key={idx}
                className="bg-white border border-amber-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900">Pasted: &ldquo;{item.row.name}&rdquo;</span>{' '}
                  <span className="text-slate-500">
                    ({item.row.classYear || 'Class N/A'}, {item.row.weight} lbs)
                  </span>
                </div>
                <select
                  value={item.selectedTargetId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPendingFuzzyQueue((prev) =>
                      prev.map((p, i) => (i === idx ? { ...p, selectedTargetId: val } : p))
                    );
                  }}
                  className="border border-slate-300 rounded-md px-2.5 py-1.5 font-semibold text-red-950 bg-slate-50"
                >
                  {item.candidates.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      Link to {cand.name} (Seasons: {(cand.seasons || []).join(', ')})
                    </option>
                  ))}
                  <option value="__NEW__">+ Create New Athlete ({item.row.name})</option>
                </select>
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleConfirmFuzzyQueue}
              className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
            >
              {renderLucideIcon(Check, 'h-3.5 w-3.5')}
              Confirm &amp; Link Selected Matches
            </button>
          </div>
        </div>
      )}

      {/* CARRY OVER RETURNERS MODAL */}
      {showCarryOverModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-red-950">
                Carry Over Returning Wrestlers &rarr; {selectedSeason}
              </h3>
              <button
                type="button"
                onClick={() => setShowCarryOverModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-700">Copy From Season:</span>
              <select
                value={carrySourceSeason}
                onChange={(e) => {
                  const src = e.target.value;
                  setCarrySourceSeason(src);
                  const nextChecks = {};
                  allRoster
                    .filter(
                      (w) =>
                        (w.seasons || []).includes(src) &&
                        !(w.seasons || []).includes(selectedSeason)
                    )
                    .forEach((w) => {
                      const snap = getSeasonSnapshot(w, src);
                      if (snap.classYear !== 'Sr.' && snap.classYear !== 'Gr.') {
                        nextChecks[w.id] = true;
                      }
                    });
                  setSelectedReturnerIds(nextChecks);
                }}
                className="border border-slate-300 rounded-md px-2.5 py-1.5 font-bold"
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

            <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {priorSeasonCandidates.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  All wrestlers from {carrySourceSeason || 'prior season'} are already on{' '}
                  {selectedSeason}.
                </div>
              ) : (
                priorSeasonCandidates.map((w) => {
                  const prevSnap = getSeasonSnapshot(w, carrySourceSeason);
                  const nextYr = CLASS_PROGRESSION[prevSnap.classYear] || prevSnap.classYear || '—';
                  return (
                    <label
                      key={w.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedReturnerIds[w.id])}
                          onChange={(e) =>
                            setSelectedReturnerIds((prev) => ({
                              ...prev,
                              [w.id]: e.target.checked
                            }))
                          }
                        />
                        <strong className="text-slate-900">{w.name}</strong>
                        <span className="text-slate-500">({prevSnap.weight} lbs)</span>
                      </span>
                      <span className="text-slate-600 font-semibold">
                        {prevSnap.classYear || '—'} &rarr; {nextYr}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCarryOverModal(false)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmCarryOver}
                className="bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
              >
                Add Selected Returners to {selectedSeason}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MERGE DUPLICATE ATHLETES MODAL */}
      {showMergeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-red-950">
                Merge Duplicate Athlete Profiles
              </h3>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Combines seasons, per-season weight history, bio fields, and name aliases into the{' '}
              <strong>Surviving Primary Profile</strong> and removes the duplicate record.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Surviving Primary Profile
                </label>
                <select
                  value={mergePrimaryId}
                  onChange={(e) => setMergePrimaryId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 font-semibold"
                >
                  {allRoster
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({(w.seasons || []).join(', ')})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Duplicate Profile to Absorb &amp; Delete
                </label>
                <select
                  value={mergeDuplicateId}
                  onChange={(e) => setMergeDuplicateId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 font-semibold"
                >
                  {allRoster
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({(w.seasons || []).join(', ')})
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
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
                className="bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
              >
                Merge Profiles
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ROSTER SUB-SECTION (ALL 8 FIELDS + TAB-SEPARATED SHEETS/EXCEL PASTE) */}
      {masterSection === 'roster' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-4">
            {/* Tab-Separated Excel/Sheets Bulk Paste Card */}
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
                Copy 8 columns from Excel/Sheets. Automatically links returning wrestlers across
                seasons via <code>master_roster</code> aliases:
              </p>
              <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                Name &rarr; Class &rarr; Wt &rarr; Ht &rarr; Hometown &rarr; High School &rarr; Major &rarr; Pronunciation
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
                onClick={handleParseAndImportTsv}
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
              >
                Import &amp; Match to {selectedSeason}
              </button>
            </div>

            {/* Single Wrestler Add / Edit Form */}
            <form
              onSubmit={handleWrestlerSubmit}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {editingAthleteId ? 'Edit Wrestler Profile' : `Add Wrestler (${selectedSeason})`}
                </h3>
                {editingAthleteId && (
                  <button
                    type="button"
                    onClick={resetWrestlerForm}
                    className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Toby Eveleth"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
                {liveNameMatch && (
                  <div className="mt-1.5 bg-amber-50 border border-amber-300 rounded-md p-2 text-[11px] text-amber-950 flex items-center justify-between gap-2">
                    <span>
                      Matches existing athlete: <strong>{liveNameMatch.athlete.name}</strong> (
                      {(liveNameMatch.athlete.seasons || []).join(', ')})
                    </span>
                    <button
                      type="button"
                      onClick={() => loadWrestlerIntoForm(liveNameMatch.athlete)}
                      className="bg-amber-200 hover:bg-amber-300 font-bold px-2 py-0.5 rounded cursor-pointer shrink-0"
                    >
                      Link Profile
                    </button>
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
                  <label className="block text-xs font-bold text-slate-700 mb-1">High School</label>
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
                    placeholder="e.g., Economics"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Pronunciation</label>
                  <input
                    type="text"
                    value={pronunciation}
                    onChange={(e) => setPronunciation(e.target.value)}
                    placeholder="e.g., EV-uh-leth"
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
                {editingAthleteId ? 'Update Wrestler Profile' : 'Save Wrestler'}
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
                  Click row to edit &bull; Career Athletes in DB: {allRoster.length}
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
                  title="Export Tab-Delimited TXT"
                >
                  {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                  TXT
                </button>
                <button
                  type="button"
                  onClick={() => handleExportRoster('tsv')}
                  className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  title="Export TSV"
                >
                  {renderLucideIcon(Download, 'h-3.5 w-3.5')}
                  TSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportRoster('csv')}
                  className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  title="Export CSV"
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
                    <th className="py-2 px-2 text-center">Class</th>
                    <th className="py-2 px-2 text-center">Wt</th>
                    <th className="py-2 px-2 text-center">Ht</th>
                    <th className="py-2 px-2.5 text-left">Hometown</th>
                    <th className="py-2 px-2.5 text-left">High School</th>
                    <th className="py-2 px-2.5 text-left">Major</th>
                    <th className="py-2 px-2.5 text-left">Pronunciation</th>
                    <th className="py-2 px-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-slate-500">
                        No wrestlers added for {selectedSeason} yet. Paste rows from Excel/Sheets or
                        use <strong>Carry Over Returners</strong>.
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
                          <span>{w.name}</span>
                          {(w.seasons || []).length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectAthlete?.(w);
                              }}
                              title={`Career profile across ${(w.seasons || []).join(', ')}`}
                              className="ml-1.5 text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded hover:bg-amber-200 cursor-pointer"
                            >
                              {(w.seasons || []).length}Y
                            </button>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-600">
                          {w.displayClassYear || '—'}
                        </td>
                        <td className="py-2.5 px-2 text-center font-extrabold text-red-900">
                          {w.displayWeight || '—'}
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-600 whitespace-nowrap">
                          {w.height || '—'}
                        </td>
                        <td className="py-2.5 px-2.5 text-slate-700">{w.hometown || '—'}</td>
                        <td className="py-2.5 px-2.5 text-slate-600">{w.highSchool || '—'}</td>
                        <td className="py-2.5 px-2.5 text-slate-600">{w.major || '—'}</td>
                        <td className="py-2.5 px-2.5 italic text-slate-500">
                          {w.pronunciation || '—'}
                        </td>
                        <td
                          className="py-2.5 px-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onDeleteWrestler(w.id)}
                            className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-semibold px-1.5 py-1 rounded hover:bg-red-50 cursor-pointer"
                            title="Remove from season"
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
      )}

      {/* SCHEDULE SUB-SECTION */}
      {masterSection === 'schedule' && (
        <div className="space-y-5">
          {pendingSeriesQueue.length > 0 && (
            <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-amber-950 font-extrabold text-sm">
                  {renderLucideIcon(AlertTriangle, 'h-4 w-4 text-amber-700')}
                  Confirm Canonical Event Series / Opponents ({pendingSeriesQueue.length})
                </div>
                <button
                  type="button"
                  onClick={() => setPendingSeriesQueue([])}
                  className="text-xs text-amber-800 hover:text-amber-950 font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <p className="text-xs text-amber-900">
                These pasted events closely match existing canonical series or dual opponents in{' '}
                <code>master_events</code>. Link them to keep career event history unified:
              </p>
              <div className="space-y-2">
                {pendingSeriesQueue.map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-white border border-amber-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">
                        {item.row.date || 'TBD'} &mdash; &ldquo;{item.row.name}&rdquo;
                      </span>{' '}
                      <span className="text-slate-500">({item.row.eventType})</span>
                    </div>
                    <select
                      value={item.selectedSeriesId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPendingSeriesQueue((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, selectedSeriesId: val } : p))
                        );
                      }}
                      className="border border-slate-300 rounded-md px-2.5 py-1.5 font-semibold text-red-950 bg-slate-50"
                    >
                      {item.candidates.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          Link to {cand.canonicalName} (Seasons: {(cand.seasons || []).join(', ')})
                        </option>
                      ))}
                      <option value="__NEW__">
                        + Create New Series ({stripEventPrefixAndYear(item.row.name)})
                      </option>
                    </select>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleConfirmFuzzySeriesQueue}
                  className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
                >
                  {renderLucideIcon(Check, 'h-3.5 w-3.5')}
                  Confirm &amp; Import Events
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 space-y-4">
              {/* Mass Schedule Importer (Tab-Separated Excel / Google Sheets) */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                    Mass Schedule Paste
                  </h2>
                  <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded">
                    TSV / TAB
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Paste rows from Excel/Sheets (only <code>Date</code> and <code>Event</code> are
                  required; <code>Type</code>, <code>Site</code>, and <code>CC/Post</code> auto-detect):
                </p>
                <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                  Date &rarr; Event &rarr; Type &rarr; Site &rarr; Venue &rarr; Start Wt &rarr; CC &rarr; Post
                </div>
                <textarea
                  rows={5}
                  value={bulkScheduleLines}
                  onChange={(e) => setBulkScheduleLines(e.target.value)}
                  placeholder={
                    '11/7/2026\tTonee Ellis Memorial Invite\tTournament\tAway\tReading, Pa.\t\tN\tN\n1/23/2027\tvs. Johns Hopkins\tDual\tHome\tBream Gym\t125\tY\tN\n2/13/2027\tCentennial Conference Championships\tTournament\tNeutral\tAllentown, Pa.\t\tY\tY'
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono whitespace-pre overflow-x-auto"
                />
                <button
                  type="button"
                  onClick={handleParseAndImportScheduleTsv}
                  className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
                >
                  Import Season Schedule ({selectedSeason})
                </button>
              </div>

              {/* Single Event Add Form */}
              <form
                onSubmit={handleCompSubmit}
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
              >
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Add Single Event ({selectedSeason})
                </h3>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Event / Opponent Name *
                  </label>
                  <input
                    type="text"
                    value={compName}
                    onChange={(e) => setCompName(e.target.value)}
                    placeholder="e.g., vs. Johns Hopkins or Centennial Championships"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                  {liveEventSeriesMatch && (
                    <div className="mt-1.5 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5 text-[11px] text-emerald-950">
                      Links to canonical series:{' '}
                      <strong>{liveEventSeriesMatch.series.canonicalName}</strong> (
                      {(liveEventSeriesMatch.series.seasons || []).join(', ')})
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Canonical Series / Opponent Link
                  </label>
                  <select
                    value={selectedSeriesId}
                    onChange={(e) => setSelectedSeriesId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="__AUTO__">Auto-detect / Create Canonical Series</option>
                    {eventSeries.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.canonicalName} ({s.eventType === 'dual' ? 'Dual' : 'Tournament'})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      value={compDate}
                      onChange={(e) => setCompDate(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Type</label>
                    <select
                      value={eventType}
                      onChange={(e) => setEventType(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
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
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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
                  Add Event to {selectedSeason}
                </button>
              </form>
            </div>

            <div className="lg:col-span-8 space-y-5">
              {/* Season Schedule Table */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 mb-4">
                  {selectedSeason} Schedule ({seasonComps.length} Events)
                </h2>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 px-2 text-left">Date</th>
                        <th className="py-2 px-3 text-left">Event &amp; Canonical Series</th>
                        <th className="py-2 px-2 text-center">Type</th>
                        <th className="py-2 px-2 text-center">Site</th>
                        <th className="py-2 px-2 text-center">Start</th>
                        <th className="py-2 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {seasonComps.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500 text-xs">
                            No scheduled events for {selectedSeason} yet.
                          </td>
                        </tr>
                      ) : (
                        seasonComps.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-2 text-xs text-slate-600 whitespace-nowrap">
                              {c.date || 'TBD'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">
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
                              </div>
                              {c.canonicalEventName && (
                                <div className="text-[11px] text-slate-500">
                                  Series: <strong>{c.canonicalEventName}</strong>
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-center text-xs text-slate-600">
                              {c.eventType === 'dual' ? 'Dual' : 'Tourney'}
                            </td>
                            <td className="py-2.5 px-2 text-center text-xs uppercase text-slate-600">
                              {c.locationType}
                            </td>
                            <td className="py-2.5 px-2 text-center text-xs font-semibold text-slate-700">
                              {c.eventType === 'dual' ? c.startingWeight : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <button
                                type="button"
                                onClick={() => onDeleteComp(c.id)}
                                className="inline-flex items-center gap-1 text-xs text-red-700 hover:text-red-900 font-semibold px-2 py-1 rounded hover:bg-red-50 cursor-pointer"
                              >
                                {renderLucideIcon(Trash2, 'h-3.5 w-3.5')}
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Canonical Event Series / Opponents Registry */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Canonical Event Series &amp; Opponents ({eventSeries.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Links annual tournaments and recurring dual opponents across seasons for
                      career event records
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 px-2 text-left">Canonical Series / Opponent</th>
                        <th className="py-2 px-2 text-center">Format</th>
                        <th className="py-2 px-2 text-left">Seasons Linked</th>
                        <th className="py-2 px-2 text-left">Aliases</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {eventSeries.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-4 text-center text-slate-500">
                            Canonical series appear automatically as you add or paste events.
                          </td>
                        </tr>
                      ) : (
                        eventSeries.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-50">
                            <td className="py-2 px-2 font-bold text-slate-900">
                              {s.canonicalName}
                              {s.isConference && (
                                <span className="ml-1.5 text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded">
                                  CC
                                </span>
                              )}
                              {s.isPostseason && (
                                <span className="ml-1.5 text-[10px] font-bold bg-red-100 text-red-900 px-1.5 py-0.5 rounded">
                                  POST
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 text-center text-slate-600">
                              {s.eventType === 'dual' ? 'Dual' : 'Tournament'}
                            </td>
                            <td className="py-2 px-2 font-semibold text-red-900">
                              {(s.seasons || []).sort().join(', ') || '—'}
                            </td>
                            <td className="py-2 px-2 text-slate-500">
                              {(s.aliases || []).slice(0, 3).join(', ')}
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

      {/* MERGE CANONICAL EVENT SERIES MODAL */}
      {showSeriesMergeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-red-950">
                Merge Canonical Event Series
              </h3>
              <button
                type="button"
                onClick={() => setShowSeriesMergeModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Re-links all historical events and aliases from the duplicate series into the{' '}
              <strong>Surviving Canonical Series</strong>.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Surviving Canonical Series
                </label>
                <select
                  value={mergePrimarySeriesId}
                  onChange={(e) => setMergePrimarySeriesId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 font-semibold"
                >
                  {eventSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.canonicalName} ({(s.seasons || []).join(', ')})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Duplicate Series to Absorb &amp; Delete
                </label>
                <select
                  value={mergeDuplicateSeriesId}
                  onChange={(e) => setMergeDuplicateSeriesId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 font-semibold"
                >
                  {eventSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.canonicalName} ({(s.seasons || []).join(', ')})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSeriesMergeModal(false)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-3.5 py-2 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !mergePrimarySeriesId ||
                  !mergeDuplicateSeriesId ||
                  mergePrimarySeriesId === mergeDuplicateSeriesId
                }
                onClick={async () => {
                  await onMergeEventSeries(mergePrimarySeriesId, mergeDuplicateSeriesId);
                  setShowSeriesMergeModal(false);
                }}
                className="bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white text-xs font-bold px-4 py-2 rounded-md cursor-pointer"
              >
                Merge Series
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SEASONS & RULESETS SUB-SECTION */}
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
    </div>
  );
}

// ============================================================================
// 4. PILLAR 2: MATCH & TOURNAMENT INGESTION (STAGE A: FLOWRESTLING CSV)
// ============================================================================
function MatchIngestionSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonComps,
  allRoster,
  existingBouts,
  onSaveFloTournament,
  onGoToSchedule
}) {
  const tournaments = useMemo(
    () => seasonComps.filter((c) => c.eventType === 'tournament'),
    [seasonComps]
  );

  const [selectedCompId, setSelectedCompId] = useState('');
  const [targetSchool, setTargetSchool] = useState('Gettysburg');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [tourneyFinish, setTourneyFinish] = useState('');
  const [tourneyTeamPts, setTourneyTeamPts] = useState('');
  const [parseError, setParseError] = useState('');
  const [saving, setSaving] = useState(false);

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
    }
  }, [activeComp?.id]);

  const parsedPreview = useMemo(() => {
    if (!csvRawText.trim()) return null;
    try {
      const res = parseFloWrestlingTournamentCsv(csvRawText, {
        targetSchool,
        allRoster
      });
      return res;
    } catch (err) {
      return { error: err?.message || 'Unable to parse FloWrestling CSV.' };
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
    if (!activeComp || !parsedPreview || parsedPreview.error || !parsedPreview.bouts.length) return;
    setSaving(true);
    setParseError('');
    try {
      await onSaveFloTournament({
        competition: activeComp,
        parsedBouts: parsedPreview.bouts,
        tournamentFinish: tourneyFinish.trim(),
        tournamentTeamPts: tourneyTeamPts.trim()
      });
    } catch (err) {
      setParseError(err?.message || 'Failed to save bouts.');
    } finally {
      setSaving(false);
    }
  }

  const savedEventBouts = useMemo(() => {
    if (!activeComp) return [];
    return existingBouts.filter((b) => b.competitionId === activeComp.id);
  }, [existingBouts, activeComp]);

  return (
    <div className="space-y-5">
      {/* TOP BAR: SEASON + TOURNAMENT SELECTOR */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 bg-amber-100 text-amber-950 border border-amber-300 px-3 py-1.5 rounded-lg text-xs font-extrabold">
            {renderLucideIcon(FileSpreadsheet, 'h-4 w-4 text-amber-800')}
            Stage A: FloWrestling Tournament CSV Parser
          </div>
          <span className="text-xs text-slate-500">
            Stage B (TrackWrestling Print Score Sheet telemetry) comes next.
          </span>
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

      {tournaments.length === 0 ? (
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
          {/* LEFT: CSV UPLOAD & SETTINGS */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
              1. Import FloWrestling CSV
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
                Or Paste Raw Flo CSV / Tabular Text
              </label>
              <textarea
                rows={5}
                value={csvRawText}
                onChange={(e) => setCsvRawText(e.target.value)}
                placeholder="Date,Weight,Round,Winning Wrestler,Winning Team,Result,Win Type,Losing Wrestler,Losing Team,City,State,Event..."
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
                          </tr>
                        ))}
                    </tbody>
                  </table>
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
// 5. ROADMAP PILLAR VIEW (PHASES 3–5)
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
