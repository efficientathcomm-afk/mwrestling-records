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
  Download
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
// 0. FIREBASE INITIALIZATION (mwrest-records)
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
const SEASONS_COLLECTION = 'master_seasons';

const WEIGHT_CLASSES = ['125', '133', '141', '149', '157', '165', '174', '184', '197', '285'];
const DEFAULT_SEASON = '2026-27';

const LS_KEYS = {
  seasons: 'mwrest_seasons_v1',
  roster: 'mwrest_roster_v1',
  comps: 'mwrest_comps_v1'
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

      const [seasonSnap, rosterSnap, compSnap] = await Promise.all([
        getDocs(collection(db, SEASONS_COLLECTION)),
        getDocs(collection(db, ROSTER_COLLECTION)),
        getDocs(collection(db, COMP_COLLECTION))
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

      setSeasons(loadedSeasons);
      setRoster(loadedRoster);
      setCompetitions(loadedComps);
      setCloudStatus('synced');
      setCloudSourceDetail(
        `Connected to mwrest-records (${loadedRoster.length} athletes, ${loadedComps.length} events)`
      );

      localStorage.setItem(LS_KEYS.seasons, JSON.stringify(loadedSeasons));
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(loadedRoster));
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(loadedComps));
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
          (a.aliases || []).some((al) => String(al).toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [roster, globalSearch]);

  const seasonRoster = useMemo(() => {
    return roster
      .filter((w) => Array.isArray(w.seasons) && w.seasons.includes(selectedSeason))
      .sort(
        (a, b) =>
          Number(a.weight || 999) - Number(b.weight || 999) ||
          String(a.name || '').localeCompare(String(b.name || ''))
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

  async function persistRosterItem(item) {
    const id = item.id || slugifyId('wrestler', item.name);
    const payload = {
      classYear: '',
      weight: '125',
      height: '',
      hometown: '',
      highSchool: '',
      pronunciation: '',
      ...item,
      id,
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

  /**
   * Imports tab-separated (Excel/Google Sheets) lines with 7 roster columns:
   * 0: Name | 1: Class | 2: Weight Class | 3: Height | 4: Hometown | 5: High School | 6: Pronunciation
   * Also supports pipe-delimited or simple comma-delimited lines when no tabs are present.
   */
  async function bulkImportRosterLines(rawLines) {
    const lines = String(rawLines || '')
      .replace(/\r/g, '')
      .split('\n')
      .filter((line) => line.trim().length > 0);

    if (!lines.length) return;

    const parsed = [];
    lines.forEach((line, idx) => {
      let cols;
      if (line.includes('\t')) {
        cols = line.split('\t');
      } else if (line.includes('|')) {
        cols = line.split('|');
      } else {
        cols = line.split(',');
      }

      const name = (cols[0] || '').trim();
      if (!name) return;

      // Skip header row if pasted from Excel/Google Sheets
      if (
        idx === 0 &&
        /^(name|wrestler|athlete|full\s*name)$/i.test(name) &&
        /^(class|yr|year|wt|weight)/i.test((cols[1] || '').trim())
      ) {
        return;
      }

      parsed.push({
        name,
        classYear: (cols[1] || '').trim(),
        weight: normalizeWeightValue(cols[2]),
        height: (cols[3] || '').trim(),
        hometown: (cols[4] || '').trim(),
        highSchool: (cols[5] || '').trim(),
        pronunciation: (cols[6] || '').trim()
      });
    });

    if (!parsed.length) return;

    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const row of parsed) {
      const id = slugifyId('wrestler', row.name);
      const prev = map.get(id) || {};
      const seasonsSet = new Set([...(prev.seasons || []), selectedSeason]);
      const updated = {
        ...prev,
        id,
        name: row.name,
        classYear: row.classYear || prev.classYear || '',
        weight: row.weight || prev.weight || '125',
        height: row.height || prev.height || '',
        hometown: row.hometown || prev.hometown || '',
        highSchool: row.highSchool || prev.highSchool || '',
        pronunciation: row.pronunciation || prev.pronunciation || '',
        seasons: Array.from(seasonsSet),
        aliases: Array.from(new Set([...(prev.aliases || []), ...generateAliases(row.name)]))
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
      setStatusBanner(`Imported ${parsed.length} wrestlers (7-field schema) into ${selectedSeason}.`);
    } catch (err) {
      console.error('[mwrest] Bulk roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Bulk import error: ${err?.message}`);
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

/**
 * Resolves an incoming wrestler name against ALL seasons in master_roster.
 * Returns { matchType: 'exact' | 'fuzzy' | 'new', athlete, candidates }
 */
export function resolveAthleteIdentity(rawName, allRoster) {
  const norm = normalizePersonKey(rawName);
  if (!norm) return { matchType: 'new', athlete: null, candidates: [] };

  // 1. Exact canonical name or alias match across all seasons
  for (const athlete of allRoster) {
    const pool = [athlete.name, ...(athlete.aliases || [])].map(normalizePersonKey);
    if (pool.includes(norm)) {
      return { matchType: 'exact', athlete, candidates: [athlete] };
    }
  }

  // 2. Fuzzy match: same last name + first initial OR edit distance <= 2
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

/**
 * Merges a duplicate athlete record into the canonical primary athlete:
 * - Combines seasons[], seasonMeta, and aliases[]
 * - Preserves non-empty bio fields (height, hometown, highSchool, pronunciation)
 * - Deletes the duplicate doc from master_roster
 */
export async function mergeDuplicateAthletes(db, primaryId, duplicateId, allRoster) {
  if (!primaryId || !duplicateId || primaryId === duplicateId) return allRoster;
  const primary = allRoster.find((a) => a.id === primaryId);
  const dup = allRoster.find((a) => a.id === duplicateId);
  if (!primary || !dup) return allRoster;

  const merged = {
    ...primary,
    height: primary.height || dup.height || '',
    hometown: primary.hometown || dup.hometown || '',
    highSchool: primary.highSchool || dup.highSchool || '',
    pronunciation: primary.pronunciation || dup.pronunciation || '',
    seasons: Array.from(new Set([...(primary.seasons || []), ...(dup.seasons || [])])),
    seasonMeta: { ...(dup.seasonMeta || {}), ...(primary.seasonMeta || {}) },
    aliases: Array.from(
      new Set([
        ...(primary.aliases || []),
        ...(dup.aliases || []),
        dup.name,
        dup.name.toLowerCase()
      ])
    )
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'master_roster', primaryId), merged, { merge: true });
  batch.delete(doc(db, 'master_roster', duplicateId));
  await batch.commit();

  return [...allRoster.filter((a) => a.id !== primaryId && a.id !== duplicateId), merged];
}
  
  async function persistCompetitionItem(comp) {
    const id = comp.id || slugifyId('comp', `${comp.seasonId}_${comp.date}_${comp.name}`);
    const payload = {
      ...comp,
      id,
      seasonId: comp.seasonId || selectedSeason
    };
    const next = [...competitions.filter((c) => c.id !== id), payload].sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
    );
    setCompetitions(next);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(next));
    try {
      await setDoc(doc(db, COMP_COLLECTION, id), payload, { merge: true });
      setCloudStatus('synced');
      setStatusBanner(`Saved event "${payload.name}" to ${COMP_COLLECTION}.`);
    } catch (err) {
      console.error('[mwrest] Competition write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving event: ${err?.message}`);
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
                  : cloudStatus === 'error'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {cloudStatus === 'synced' ? (
                <>
                  {renderLucideIcon(Cloud, 'w-3.5 h-3.5 text-emerald-400')}
                  <span>Cloud Synced ({roster.length})</span>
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
                <strong>Seasons:</strong> {(inspectedAthlete.seasons || []).join(', ') || '—'}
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
            masterSection={masterSection}
            setMasterSection={setMasterSection}
            onSaveWrestler={persistRosterItem}
            onBulkWrestlers={bulkImportRosterLines}
            onDeleteWrestler={deleteRosterItem}
            onSaveComp={persistCompetitionItem}
            onDeleteComp={deleteCompetitionItem}
            onSaveSeason={persistSeasonItem}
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
// 2. FIVE-PILLAR COMMAND HUB LANDING PAGE
// ============================================================================
function FivePillarLandingPage({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  seasonComps,
  dualStats,
  onOpenPillar
}) {
  const weightsCovered = WEIGHT_CLASSES.filter((w) =>
    seasonRoster.some((r) => String(r.weight) === w)
  ).length;
  const tourneys = seasonComps.filter((c) => c.eventType === 'tournament');

  const pillars = [
    {
      id: 'master',
      step: 'PILLAR 1 • ACTIVE',
      title: 'Master Data & Schedule',
      subtitle: 'Full 7-Field Roster, Aliases, Dual/Tournament Schedule & Rulesets',
      description:
        'Manage Name, Class, Weight, Height, Hometown, High School, and Pronunciation, plus tab-separated Sheets/Excel imports and event schedules.',
      icon: Database,
      status: 'Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${seasonRoster.length} Wrestlers • ${seasonComps.length} Events`,
      actionLabel: 'Open Master Data'
    },
    {
      id: 'ingest',
      step: 'PILLAR 2 • PHASE 2–3',
      title: 'Match & Tournament Ingestion',
      subtitle: 'FloWrestling CSV + TrackWrestling Print Score Sheet Parser',
      description:
        'Import FloWrestling CSV exports for round-by-round tournament boxes and place finishes, then merge TrackWrestling Print Score Sheets for Td3/R2/E1 telemetry.',
      icon: Upload,
      status: 'Next Build',
      statusClass: 'bg-amber-100 text-amber-900 border-amber-300',
      metric: 'Dual & Tournament Parsers',
      actionLabel: 'View Ingestion Spec'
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
            onClick={() => onOpenPillar('master', 'schedule')}
            className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3.5 py-2 rounded-md transition cursor-pointer"
          >
            {renderLucideIcon(Calendar, 'h-3.5 w-3.5')}
            Manage Schedule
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
// 3. PILLAR 1: MASTER DATA SECTION (7-FIELD ROSTER, SCHEDULE, SEASONS)
// ============================================================================
function MasterDataSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  allRoster,
  seasonComps,
  masterSection,
  setMasterSection,
  onSaveWrestler,
  onBulkWrestlers,
  onDeleteWrestler,
  onSaveComp,
  onDeleteComp,
  onSaveSeason,
  onNotify
}) {
  // 7-field individual wrestler form state
  const [name, setName] = useState('');
  const [classYear, setClassYear] = useState('Fr.');
  const [weight, setWeight] = useState('125');
  const [height, setHeight] = useState('');
  const [hometown, setHometown] = useState('');
  const [highSchool, setHighSchool] = useState('');
  const [pronunciation, setPronunciation] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');

  const [bulkLines, setBulkLines] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');

  // Schedule form state
  const [compDate, setCompDate] = useState('');
  const [compName, setCompName] = useState('');
  const [eventType, setEventType] = useState('dual');
  const [locationType, setLocationType] = useState('home');
  const [venue, setVenue] = useState('');
  const [startingWeight, setStartingWeight] = useState('125');
  const [isConference, setIsConference] = useState(false);
  const [isPostseason, setIsPostseason] = useState(false);

  // Season ruleset form state
  const [newSeasonId, setNewSeasonId] = useState('');
  const [tdPoints, setTdPoints] = useState(3);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return seasonRoster;
    return seasonRoster.filter(
      (w) =>
        String(w.name || '').toLowerCase().includes(q) ||
        String(w.weight || '').includes(q) ||
        String(w.hometown || '').toLowerCase().includes(q) ||
        String(w.highSchool || '').toLowerCase().includes(q)
    );
  }, [seasonRoster, rosterSearch]);

  function loadWrestlerIntoForm(w) {
    setName(w.name || '');
    setClassYear(w.classYear || 'Fr.');
    setWeight(w.weight || '125');
    setHeight(w.height || '');
    setHometown(w.hometown || '');
    setHighSchool(w.highSchool || '');
    setPronunciation(w.pronunciation || '');
    setAliasesInput((w.aliases || []).join(', '));
  }

  async function handleWrestlerSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    const existing = allRoster.find((r) => r.id === slugifyId('wrestler', name));
    const mergedSeasons = Array.from(new Set([...(existing?.seasons || []), selectedSeason]));
    const extraAliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await onSaveWrestler({
      ...(existing || {}),
      name: name.trim(),
      classYear,
      weight,
      height: height.trim(),
      hometown: hometown.trim(),
      highSchool: highSchool.trim(),
      pronunciation: pronunciation.trim(),
      seasons: mergedSeasons,
      aliases: [...(existing?.aliases || []), ...extraAliases]
    });
    setName('');
    setHeight('');
    setHometown('');
    setHighSchool('');
    setPronunciation('');
    setAliasesInput('');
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
        [w.name, w.classYear, w.weight, w.height, w.hometown, w.highSchool, w.pronunciation]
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
    await onSaveComp({
      seasonId: selectedSeason,
      date: compDate,
      name: compName.trim(),
      eventType,
      locationType,
      venue: venue.trim(),
      startingWeight,
      isConference,
      isPostseason
    });
    setCompName('');
    setVenue('');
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

      {/* ROSTER SUB-SECTION (ALL 7 FIELDS + TAB-SEPARATED SHEETS/EXCEL PASTE) */}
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
                  TSV / TAB
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Copy 7 columns directly from Excel or Google Sheets (commas inside Hometown like{' '}
                <code>Gettysburg, Pa.</code> are preserved safely):
              </p>
              <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                Name &rarr; Class &rarr; Wt &rarr; Ht &rarr; Hometown &rarr; High School &rarr; Pronunciation
              </div>
              <textarea
                rows={5}
                value={bulkLines}
                onChange={(e) => setBulkLines(e.target.value)}
                placeholder={
                  'Toby Eveleth\tJr.\t133\t5-7\tGettysburg, Pa.\tGettysburg Area\tEV-uh-leth\nZach Owens\tSo.\t133\t5-8\tBaltimore, Md.\tMount Saint Joseph\tOH-enz'
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono whitespace-pre overflow-x-auto"
              />
              <button
                type="button"
                onClick={() => {
                  onBulkWrestlers(bulkLines);
                  setBulkLines('');
                }}
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-xs py-2.5 rounded-md transition cursor-pointer"
              >
                Import Tab-Separated Rows to {selectedSeason}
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
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Toby Eveleth"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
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

          {/* 7-Field Roster Table + TXT/TSV/CSV Export Bar */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                  {selectedSeason} Roster ({filteredRoster.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Click any row to load into editor &bull; Career DB: {allRoster.length}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-48">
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
                    <th className="py-2 px-2.5 text-left">Pronunciation</th>
                    <th className="py-2 px-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        No wrestlers added for {selectedSeason} yet. Paste rows from Excel/Sheets on
                        the left to populate.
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
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-600">
                          {w.classYear || '—'}
                        </td>
                        <td className="py-2.5 px-2 text-center font-extrabold text-red-900">
                          {w.weight || '—'}
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-600 whitespace-nowrap">
                          {w.height || '—'}
                        </td>
                        <td className="py-2.5 px-2.5 text-slate-700">{w.hometown || '—'}</td>
                        <td className="py-2.5 px-2.5 text-slate-600">{w.highSchool || '—'}</td>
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCompSubmit}
            className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
              Add Event ({selectedSeason})
            </h2>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Event / Opponent Name *
              </label>
              <input
                type="text"
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                placeholder="e.g., vs. Johns Hopkins or Tonee Ellis Invite"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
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
              className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition cursor-pointer"
            >
              Add Event to {selectedSeason}
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 mb-4">
              {selectedSeason} Schedule ({seasonComps.length} Events)
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 px-2 text-left">Date</th>
                    <th className="py-2 px-3 text-left">Event</th>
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
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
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
// 4. ROADMAP PILLAR VIEW (PHASES 2–5)
// ============================================================================
function PillarRoadmapView({ pillarId, onBackHome, onOpenMaster }) {
  const specs = {
    ingest: {
      title: 'Pillar 2: Match & Tournament Ingestion (Phase 2–3)',
      desc: 'Parses FloWrestling tournament CSV exports for round-by-round bracket results and place finishes, then merges TrackWrestling Print Score Sheet scoring telemetry (Td3, R2, E1, N2/3/4) into master_bouts.'
    },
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
