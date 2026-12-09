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
  Check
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
const EVENTS_COLLECTION = 'master_events';
const SEASONS_COLLECTION = 'master_seasons';

const WEIGHT_CLASSES = ['125', '133', '141', '149', '157', '165', '174', '184', '197', '285'];
const CLASS_ORDER = ['Fr.', 'So.', 'Jr.', 'Sr.', 'Gr.'];
const DEFAULT_SEASON = '2026-27';

const LS_KEYS = {
  seasons: 'mwrest_seasons_v1',
  roster: 'mwrest_roster_v1',
  comps: 'mwrest_comps_v1',
  events: 'mwrest_events_v1'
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

// ============================================================================
// IDENTITY, ALIAS, & SEASON SNAPSHOT HELPERS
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

function normalizePersonKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

function stripEventPrefixAndYear(rawEventName) {
  return String(rawEventName || '')
    .trim()
    .replace(/^(vs\.?|at|@)\s+/i, '')
    .replace(/\b(19|20)\d{2}(-\d{2})?\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function generateEventAliases(rawName) {
  const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
  const stripped = stripEventPrefixAndYear(clean);
  const set = new Set([clean, clean.toLowerCase()]);
  if (stripped) {
    set.add(stripped);
    set.add(stripped.toLowerCase());
    set.add(`vs. ${stripped}`.toLowerCase());
    set.add(`at ${stripped}`.toLowerCase());
  }
  return Array.from(set).filter(Boolean);
}

/**
 * Resolves a scheduled event/dual name against canonical Event Series / Opponents (master_events).
 */
function resolveCanonicalEventSeries(rawName, allEventSeries) {
  const norm = normalizePersonKey(stripEventPrefixAndYear(rawName));
  if (!norm) return { matchType: 'new', series: null, candidates: [] };

  for (const series of allEventSeries) {
    const pool = [
      series.canonicalName,
      stripEventPrefixAndYear(series.canonicalName),
      ...(series.aliases || [])
    ].map((x) => normalizePersonKey(stripEventPrefixAndYear(x)));
    if (pool.includes(norm)) {
      return { matchType: 'exact', series, candidates: [series] };
    }
  }

  const candidates = allEventSeries.filter((series) => {
    const sNorm = normalizePersonKey(stripEventPrefixAndYear(series.canonicalName));
    if (!sNorm) return false;
    return levenshtein(norm, sNorm) <= 3 || sNorm.includes(norm) || norm.includes(sNorm);
  });

  if (candidates.length > 0) {
    return { matchType: 'fuzzy', series: candidates[0], candidates };
  }

  return { matchType: 'new', series: null, candidates: [] };
}

function advanceClassYear(yr) {
  const idx = CLASS_ORDER.indexOf(String(yr || '').trim());
  if (idx === -1) return yr || 'Fr.';
  return CLASS_ORDER[Math.min(idx + 1, CLASS_ORDER.length - 1)];
}

function normalizeWeightValue(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (WEIGHT_CLASSES.includes(digits)) return digits;
  return digits || '125';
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
function resolveAthleteIdentity(rawName, allRoster) {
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

function getSeasonSnapshot(athlete, seasonId) {
  const snap = athlete?.seasonMeta?.[seasonId] || {};
  return {
    weight: snap.weight || athlete?.weight || '125',
    classYear: snap.classYear || athlete?.classYear || ''
  };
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

      const [seasonSnap, rosterSnap, compSnap, eventSeriesSnap] = await Promise.all([
        getDocs(collection(db, SEASONS_COLLECTION)),
        getDocs(collection(db, ROSTER_COLLECTION)),
        getDocs(collection(db, COMP_COLLECTION)),
        getDocs(collection(db, EVENTS_COLLECTION))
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
      const loadedSeries = eventSeriesSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || '')));

      setSeasons(loadedSeasons);
      setRoster(loadedRoster);
      setCompetitions(loadedComps);
      setEventSeries(loadedSeries);
      setCloudStatus('synced');
      setCloudSourceDetail(
        `Connected to mwrest-records (${loadedRoster.length} career athletes, ${loadedComps.length} scheduled events, ${loadedSeries.length} canonical series)`
      );

      localStorage.setItem(LS_KEYS.seasons, JSON.stringify(loadedSeasons));
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(loadedRoster));
      localStorage.setItem(LS_KEYS.comps, JSON.stringify(loadedComps));
      localStorage.setItem(LS_KEYS.events, JSON.stringify(loadedSeries));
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

  // Season-scoped roster enriched with per-season weight/class snapshot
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

  async function persistRosterItem(item, targetSeason = selectedSeason) {
    const id = item.id || slugifyId('wrestler', item.name);
    const existing = roster.find((r) => r.id === id) || {};
    const mergedSeasons = Array.from(
      new Set([...(existing.seasons || []), ...(item.seasons || []), targetSeason])
    );
    const nextSeasonMeta = {
      ...(existing.seasonMeta || {}),
      ...(item.seasonMeta || {}),
      [targetSeason]: {
        weight: item.weight || existing.weight || '125',
        classYear: item.classYear ?? existing.classYear ?? ''
      }
    };

    const payload = {
      ...existing,
      ...item,
      id,
      classYear: item.classYear ?? existing.classYear ?? '',
      weight: item.weight || existing.weight || '125',
      height: item.height ?? existing.height ?? '',
      hometown: item.hometown ?? existing.hometown ?? '',
      highSchool: item.highSchool ?? existing.highSchool ?? '',
      pronunciation: item.pronunciation ?? existing.pronunciation ?? '',
      seasons: mergedSeasons,
      seasonMeta: nextSeasonMeta,
      aliases: Array.from(
        new Set([...(existing.aliases || []), ...(item.aliases || []), ...generateAliases(item.name)])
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

  /**
   * Commits an array of resolved roster rows (used by TSV paste and fuzzy-match confirmation)
   */
  async function commitResolvedRosterRows(resolvedRows, targetSeason = selectedSeason) {
    if (!resolvedRows.length) return;
    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const row of resolvedRows) {
      const id = row.targetId || slugifyId('wrestler', row.name);
      const prev = map.get(id) || {};
      const canonicalName = prev.name || row.name;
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
        id,
        name: canonicalName,
        classYear: row.classYear || prev.classYear || '',
        weight: row.weight || prev.weight || '125',
        height: row.height || prev.height || '',
        hometown: row.hometown || prev.hometown || '',
        highSchool: row.highSchool || prev.highSchool || '',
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

      map.set(id, updated);
      batch.set(doc(db, ROSTER_COLLECTION, id), updated, { merge: true });
    }

    const nextRoster = Array.from(map.values());
    setRoster(nextRoster);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(nextRoster));

    try {
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Synced ${resolvedRows.length} wrestler(s) into ${targetSeason} with cross-season ID linking.`
      );
    } catch (err) {
      console.error('[mwrest] Bulk roster write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Bulk import error: ${err?.message}`);
    }
  }

  /**
   * Merges a duplicate athlete record into a canonical primary athlete across all seasons
   */
  async function handleMergeAthletes(primaryId, duplicateId) {
    if (!primaryId || !duplicateId || primaryId === duplicateId) return;
    const primary = roster.find((a) => a.id === primaryId);
    const dup = roster.find((a) => a.id === duplicateId);
    if (!primary || !dup) return;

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
          ...generateAliases(dup.name)
        ])
      )
    };

    const next = [...roster.filter((a) => a.id !== primaryId && a.id !== duplicateId), merged];
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));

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

  async function removeWrestlerFromSeason(id, seasonToRemove) {
    const target = roster.find((r) => r.id === id);
    if (!target) return;
    const remainingSeasons = (target.seasons || []).filter((s) => s !== seasonToRemove);

    if (remainingSeasons.length === 0) {
      const next = roster.filter((r) => r.id !== id);
      setRoster(next);
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
      try {
        await deleteDoc(doc(db, ROSTER_COLLECTION, id));
        setStatusBanner(`Removed ${target.name} from database.`);
      } catch (err) {
        console.error('[mwrest] Delete roster error:', err);
      }
    } else {
      const nextMeta = { ...(target.seasonMeta || {}) };
      delete nextMeta[seasonToRemove];
      const updated = { ...target, seasons: remainingSeasons, seasonMeta: nextMeta };
      const next = [...roster.filter((r) => r.id !== id), updated];
      setRoster(next);
      localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
      try {
        await setDoc(doc(db, ROSTER_COLLECTION, id), updated);
        setStatusBanner(
          `Removed ${target.name} from ${seasonToRemove} (preserved career profile in ${remainingSeasons.join(', ')}).`
        );
      } catch (err) {
        console.error('[mwrest] Update roster seasons error:', err);
      }
    }
  }

  async function persistCompetitionItem(comp) {
    const id = comp.id || slugifyId('comp', `${comp.seasonId}_${comp.date}_${comp.name}`);
    const seasonId = comp.seasonId || selectedSeason;

    // Resolve or create the cross-season Canonical Event Series / Opponent (master_events)
    let canonicalEventId = comp.canonicalEventId || '';
    let canonicalEventName = comp.canonicalEventName || '';

    if (!canonicalEventId) {
      const resolved = resolveCanonicalEventSeries(comp.name, eventSeries);
      if (resolved.matchType === 'exact') {
        canonicalEventId = resolved.series.id;
        canonicalEventName = resolved.series.canonicalName;
      } else {
        const cleanCanonical = stripEventPrefixAndYear(comp.name) || comp.name.trim();
        canonicalEventId = slugifyId('series', cleanCanonical);
        canonicalEventName = cleanCanonical;
      }
    }

    const existingSeries = eventSeries.find((s) => s.id === canonicalEventId) || {};
    const updatedSeries = {
      ...existingSeries,
      id: canonicalEventId,
      canonicalName: existingSeries.canonicalName || canonicalEventName || stripEventPrefixAndYear(comp.name),
      eventType: comp.eventType || existingSeries.eventType || 'dual',
      isConference: Boolean(comp.isConference || existingSeries.isConference),
      isPostseason: Boolean(comp.isPostseason || existingSeries.isPostseason),
      seasons: Array.from(new Set([...(existingSeries.seasons || []), seasonId])),
      aliases: Array.from(
        new Set([
          ...(existingSeries.aliases || []),
          ...generateEventAliases(comp.name),
          ...generateEventAliases(canonicalEventName)
        ])
      )
    };

    const nextSeriesList = [
      ...eventSeries.filter((s) => s.id !== canonicalEventId),
      updatedSeries
    ].sort((a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || '')));
    setEventSeries(nextSeriesList);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));

    const payload = {
      ...comp,
      id,
      seasonId,
      canonicalEventId,
      canonicalEventName: updatedSeries.canonicalName
    };
    const next = [...competitions.filter((c) => c.id !== id), payload].sort((a, b) =>
      (a.date || '').localeCompare(b.date || '')
    );
    setCompetitions(next);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(next));
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, EVENTS_COLLECTION, canonicalEventId), updatedSeries, { merge: true });
      batch.set(doc(db, COMP_COLLECTION, id), payload, { merge: true });
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Saved "${payload.name}" linked to canonical series "${updatedSeries.canonicalName}".`
      );
    } catch (err) {
      console.error('[mwrest] Competition write error:', err);
      setCloudStatus('error');
      setStatusBanner(`Error saving event: ${err?.message}`);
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

    const nextSeriesList = [
      ...eventSeries.filter((s) => s.id !== primarySeriesId && s.id !== duplicateSeriesId),
      mergedSeries
    ].sort((a, b) => String(a.canonicalName || '').localeCompare(String(b.canonicalName || '')));
    setEventSeries(nextSeriesList);
    localStorage.setItem(LS_KEYS.events, JSON.stringify(nextSeriesList));

    // Re-point any scheduled competitions using the duplicate canonicalEventId
    const affectedComps = competitions.filter((c) => c.canonicalEventId === duplicateSeriesId);
    const nextComps = competitions.map((c) =>
      c.canonicalEventId === duplicateSeriesId
        ? { ...c, canonicalEventId: primarySeriesId, canonicalEventName: mergedSeries.canonicalName }
        : c
    );
    setCompetitions(nextComps);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(nextComps));

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, EVENTS_COLLECTION, primarySeriesId), mergedSeries, { merge: true });
      batch.delete(doc(db, EVENTS_COLLECTION, duplicateSeriesId));
      affectedComps.forEach((c) => {
        batch.set(
          doc(db, COMP_COLLECTION, c.id),
          { canonicalEventId: primarySeriesId, canonicalEventName: mergedSeries.canonicalName },
          { merge: true }
        );
      });
      await batch.commit();
      setCloudStatus('synced');
      setStatusBanner(
        `Merged "${dup.canonicalName}" into "${mergedSeries.canonicalName}" (${affectedComps.length} event(s) updated).`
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
                          Seasons: {(a.seasons || []).join(', ') || 'None'}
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

      {/* ATHLETE CAREER PROFILE MODAL */}
      {inspectedAthlete && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">{inspectedAthlete.name}</h3>
                <p className="text-xs text-slate-500">
                  Canonical ID: <code>{inspectedAthlete.id}</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedAthlete(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>
            <div className="text-xs space-y-2 text-slate-700">
              <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <div>
                  <strong>Height:</strong> {inspectedAthlete.height || '—'}
                </div>
                <div>
                  <strong>Pronunciation:</strong> {inspectedAthlete.pronunciation || '—'}
                </div>
                <div>
                  <strong>Hometown:</strong> {inspectedAthlete.hometown || '—'}
                </div>
                <div>
                  <strong>High School:</strong> {inspectedAthlete.highSchool || '—'}
                </div>
              </div>

              <div>
                <strong className="block mb-1">Season-by-Season History:</strong>
                <div className="flex flex-wrap gap-1.5">
                  {(inspectedAthlete.seasons || []).map((yr) => {
                    const snap = getSeasonSnapshot(inspectedAthlete, yr);
                    return (
                      <span
                        key={yr}
                        className="inline-flex items-center gap-1 bg-red-50 text-red-950 border border-red-200 px-2.5 py-1 rounded-md font-bold"
                      >
                        {yr}: {snap.weight} lbs ({snap.classYear || 'N/A'})
                      </span>
                    );
                  })}
                </div>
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
            allRoster={roster}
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
            allComps={competitions}
            eventSeries={eventSeries}
            masterSection={masterSection}
            setMasterSection={setMasterSection}
            onSaveWrestler={persistRosterItem}
            onCommitResolvedRows={commitResolvedRosterRows}
            onMergeAthletes={handleMergeAthletes}
            onRemoveFromSeason={removeWrestlerFromSeason}
            onInspectAthlete={setInspectedAthlete}
            onSaveComp={persistCompetitionItem}
            onMergeEventSeries={handleMergeEventSeries}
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
  allRoster,
  seasonComps,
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
      subtitle: 'Cross-Season Roster, Aliases, Carry-Over & Schedule',
      description:
        'Manage Name, Class, Weight, Height, Hometown, High School, and Pronunciation with cross-season athlete ID linking, returning-roster carry-over, and duplicate merge.',
      icon: Database,
      status: 'Ready',
      statusClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      metric: `${seasonRoster.length} Active (${allRoster.length} Career)`,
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
// 3. PILLAR 1: MASTER DATA SECTION (CROSS-SEASON ROSTER, SCHEDULE, SEASONS)
// ============================================================================
function MasterDataSection({
  seasons,
  selectedSeason,
  setSelectedSeason,
  seasonRoster,
  allRoster,
  seasonComps,
  allComps,
  eventSeries,
  masterSection,
  setMasterSection,
  onSaveWrestler,
  onCommitResolvedRows,
  onMergeAthletes,
  onRemoveFromSeason,
  onInspectAthlete,
  onSaveComp,
  onMergeEventSeries,
  onDeleteComp,
  onSaveSeason,
  onNotify
}) {
  // 7-field individual wrestler form state
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [classYear, setClassYear] = useState('Fr.');
  const [weight, setWeight] = useState('125');
  const [height, setHeight] = useState('');
  const [hometown, setHometown] = useState('');
  const [highSchool, setHighSchool] = useState('');
  const [pronunciation, setPronunciation] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');

  // Bulk TSV paste + Fuzzy identity confirmation queue
  const [bulkLines, setBulkLines] = useState('');
  const [pendingFuzzyQueue, setPendingFuzzyQueue] = useState([]);
  const [rosterSearch, setRosterSearch] = useState('');

  // Returning Roster Carry-Over Modal state
  const [showCarryOverModal, setShowCarryOverModal] = useState(false);
  const [carrySourceSeason, setCarrySourceSeason] = useState('');
  const [carrySelectedIds, setCarrySelectedIds] = useState(new Set());

  // Merge Duplicate Athletes Modal state
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateId, setMergeDuplicateId] = useState('');

  // Schedule form state
  const [compDate, setCompDate] = useState('');
  const [compName, setCompName] = useState('');
  const [selectedSeriesId, setSelectedSeriesId] = useState('__AUTO__');
  const [eventType, setEventType] = useState('dual');
  const [locationType, setLocationType] = useState('home');
  const [venue, setVenue] = useState('');
  const [startingWeight, setStartingWeight] = useState('125');
  const [isConference, setIsConference] = useState(false);
  const [isPostseason, setIsPostseason] = useState(false);

  // Merge Event Series modal state
  const [showMergeSeriesModal, setShowMergeSeriesModal] = useState(false);
  const [mergePrimarySeriesId, setMergePrimarySeriesId] = useState('');
  const [mergeDupSeriesId, setMergeDupSeriesId] = useState('');

  // Season ruleset form state
  const [newSeasonId, setNewSeasonId] = useState('');
  const [tdPoints, setTdPoints] = useState(3);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return seasonRoster;
    return seasonRoster.filter(
      (w) =>
        String(w.name || '').toLowerCase().includes(q) ||
        String(w.displayWeight || '').includes(q) ||
        String(w.hometown || '').toLowerCase().includes(q) ||
        String(w.highSchool || '').toLowerCase().includes(q)
    );
  }, [seasonRoster, rosterSearch]);

  // Live identity preview while typing a single wrestler name
  const liveNameMatch = useMemo(() => {
    if (editingId || !name.trim()) return null;
    const res = resolveAthleteIdentity(name, allRoster);
    return res.matchType !== 'new' ? res : null;
  }, [name, editingId, allRoster]);

  // Live canonical event series preview while typing an event/opponent name
  const liveEventSeriesMatch = useMemo(() => {
    if (selectedSeriesId !== '__AUTO__' || !compName.trim()) return null;
    const res = resolveCanonicalEventSeries(compName, eventSeries);
    return res.matchType !== 'new' ? res : null;
  }, [compName, selectedSeriesId, eventSeries]);

  function loadWrestlerIntoForm(w) {
    setEditingId(w.id);
    setName(w.name || '');
    setClassYear(w.displayClassYear || w.classYear || 'Fr.');
    setWeight(w.displayWeight || w.weight || '125');
    setHeight(w.height || '');
    setHometown(w.hometown || '');
    setHighSchool(w.highSchool || '');
    setPronunciation(w.pronunciation || '');
    setAliasesInput((w.aliases || []).join(', '));
  }

  function resetWrestlerForm() {
    setEditingId(null);
    setName('');
    setClassYear('Fr.');
    setWeight('125');
    setHeight('');
    setHometown('');
    setHighSchool('');
    setPronunciation('');
    setAliasesInput('');
  }

  async function handleWrestlerSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    const resolved = editingId ? { athlete: allRoster.find((r) => r.id === editingId) } : resolveAthleteIdentity(name, allRoster);
    const targetId = editingId || (resolved.matchType === 'exact' ? resolved.athlete.id : slugifyId('wrestler', name));
    const extraAliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await onSaveWrestler(
      {
        id: targetId,
        name: resolved.athlete?.name || name.trim(),
        classYear,
        weight,
        height: height.trim(),
        hometown: hometown.trim(),
        highSchool: highSchool.trim(),
        pronunciation: pronunciation.trim(),
        aliases: [...extraAliases, name.trim()]
      },
      selectedSeason
    );
    resetWrestlerForm();
  }

  /**
   * Parses tab-separated Excel/Sheets paste and checks every row against allRoster
   * so returning wrestlers automatically link to their canonical ID or trigger a fuzzy prompt.
   */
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

      // Skip pasted header row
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
        pronunciation: (cols[6] || '').trim()
      };

      const identity = resolveAthleteIdentity(rawName, allRoster);
      if (identity.matchType === 'exact') {
        autoResolved.push({ ...parsedRow, targetId: identity.athlete.id });
      } else if (identity.matchType === 'fuzzy') {
        fuzzyNeedsReview.push({
          row: parsedRow,
          candidates: identity.candidates,
          selectedTargetId: identity.candidates[0].id
        });
      } else {
        autoResolved.push({ ...parsedRow, targetId: slugifyId('wrestler', rawName) });
      }
    });

    if (autoResolved.length > 0) {
      await onCommitResolvedRows(autoResolved, selectedSeason);
    }

    if (fuzzyNeedsReview.length > 0) {
      setPendingFuzzyQueue(fuzzyNeedsReview);
      onNotify?.(
        `Imported ${autoResolved.length} exact/new wrestler(s); ${fuzzyNeedsReview.length} probable returning wrestler(s) need confirmation below.`
      );
    }

    setBulkLines('');
  }

  async function handleConfirmFuzzyQueue() {
    if (!pendingFuzzyQueue.length) return;
    const rowsToCommit = pendingFuzzyQueue.map((item) => ({
      ...item.row,
      targetId:
        item.selectedTargetId === '__NEW__'
          ? slugifyId('wrestler', item.row.name)
          : item.selectedTargetId
    }));
    await onCommitResolvedRows(rowsToCommit, selectedSeason);
    setPendingFuzzyQueue([]);
  }

  // Open Carry-Over Returning Roster Modal
  function openCarryOver() {
    const otherSeasons = seasons.filter((s) => s.seasonId !== selectedSeason);
    const defaultSrc = otherSeasons[0]?.seasonId || '';
    setCarrySourceSeason(defaultSrc);
    const candidates = allRoster.filter(
      (a) =>
        (a.seasons || []).includes(defaultSrc) && !(a.seasons || []).includes(selectedSeason)
    );
    setCarrySelectedIds(new Set(candidates.map((c) => c.id)));
    setShowCarryOverModal(true);
  }

  const carryCandidates = useMemo(() => {
    if (!carrySourceSeason) return [];
    return allRoster
      .filter(
        (a) =>
          (a.seasons || []).includes(carrySourceSeason) &&
          !(a.seasons || []).includes(selectedSeason)
      )
      .sort((a, b) => Number(a.weight || 999) - Number(b.weight || 999));
  }, [allRoster, carrySourceSeason, selectedSeason]);

  async function handleExecuteCarryOver() {
    const chosen = carryCandidates.filter((c) => carrySelectedIds.has(c.id));
    if (!chosen.length) {
      setShowCarryOverModal(false);
      return;
    }
    const rows = chosen.map((c) => {
      const priorSnap = getSeasonSnapshot(c, carrySourceSeason);
      return {
        targetId: c.id,
        name: c.name,
        weight: priorSnap.weight,
        classYear: advanceClassYear(priorSnap.classYear),
        height: c.height,
        hometown: c.hometown,
        highSchool: c.highSchool,
        pronunciation: c.pronunciation
      };
    });
    await onCommitResolvedRows(rows, selectedSeason);
    setShowCarryOverModal(false);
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
        [
          w.name,
          w.displayClassYear,
          w.displayWeight,
          w.height,
          w.hometown,
          w.highSchool,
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
        : liveEventSeriesMatch?.matchType === 'exact'
        ? liveEventSeriesMatch.series
        : null;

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

      {/* FUZZY IDENTITY CONFIRMATION QUEUE (WHEN BULK PASTE FINDS PROBABLE RETURNING ATHLETES) */}
      {pendingFuzzyQueue.length > 0 && (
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
            These pasted names closely match existing wrestlers in your career database. Link them
            to keep multi-season records unified, or choose &ldquo;Create New Athlete&rdquo;:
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
              Confirm &amp; Sync Matches
            </button>
          </div>
        </div>
      )}

      {/* ROSTER SUB-SECTION */}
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
                Copy 7 columns from Sheets/Excel. Returning athletes automatically match their
                career profile across seasons:
              </p>
              <div className="bg-slate-900 text-amber-300 rounded-md px-2.5 py-2 text-[11px] font-mono overflow-x-auto whitespace-nowrap">
                Name &rarr; Class &rarr; Wt &rarr; Ht &rarr; Hometown &rarr; High School &rarr; Pronunciation
              </div>
              <textarea
                rows={4}
                value={bulkLines}
                onChange={(e) => setBulkLines(e.target.value)}
                placeholder={
                  'Toby Eveleth\tJr.\t133\t5-7\tGettysburg, Pa.\tGettysburg Area\tEV-uh-leth\nZach Owens\tSo.\t133\t5-8\tBaltimore, Md.\tMount Saint Joseph\tOH-enz'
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
                  {editingId ? `Editing: ${name}` : `Add / Link Wrestler (${selectedSeason})`}
                </h3>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetWrestlerForm}
                    className="text-xs text-red-700 hover:underline font-semibold cursor-pointer"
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
                  <div className="mt-1.5 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5 text-[11px] text-emerald-950 flex items-center justify-between gap-2">
                    <span>
                      Matches existing athlete: <strong>{liveNameMatch.athlete.name}</strong> (
                      {(liveNameMatch.athlete.seasons || []).join(', ')})
                    </span>
                    <button
                      type="button"
                      onClick={() => loadWrestlerIntoForm(liveNameMatch.athlete)}
                      className="font-extrabold underline text-emerald-800 shrink-0 cursor-pointer"
                    >
                      Load Bio
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Class ({selectedSeason})
                  </label>
                  <select
                    value={classYear}
                    onChange={(e) => setClassYear(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  >
                    {CLASS_ORDER.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Wt ({selectedSeason})
                  </label>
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
                {editingId ? `Update ${selectedSeason} Entry` : `Save to ${selectedSeason} Roster`}
              </button>
            </form>
          </div>

          {/* 7-Field Roster Table + Cross-Season Tools */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                  {selectedSeason} Roster ({filteredRoster.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Click any row to edit &bull; Career Athletes in DB: {allRoster.length}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openCarryOver}
                  className="inline-flex items-center gap-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  title="Carry over returning wrestlers from another season with bumped class years"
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
                  className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                  title="Merge two duplicate wrestler profiles into one canonical career ID"
                >
                  {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
                  Merge Duplicates
                </button>
              </div>
            </div>

            {/* Search & Export Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
              <div className="relative w-56">
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Filter name, wt, hometown..."
                  className="w-full rounded-md border border-slate-300 pl-7 pr-2.5 py-1.5 text-xs"
                />
                <span className="absolute left-2 top-2 text-slate-400">
                  {renderLucideIcon(Search, 'h-3.5 w-3.5')}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">Export:</span>
                {['txt', 'tsv', 'csv'].map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => handleExportRoster(fmt)}
                    className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1 rounded-md cursor-pointer uppercase"
                  >
                    {renderLucideIcon(Download, 'h-3 w-3')}
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-2 px-2 text-left">Name &amp; Seasons</th>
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
                        No wrestlers on the {selectedSeason} roster yet. Paste rows from Excel/Sheets
                        or click <strong>Carry Over Returners</strong>.
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((w) => (
                      <tr
                        key={w.id}
                        onClick={() => loadWrestlerIntoForm(w)}
                        className="hover:bg-red-50/40 cursor-pointer"
                      >
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{w.name}</div>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {(w.seasons || []).map((yr) => (
                              <span
                                key={yr}
                                className={`text-[10px] px-1.5 py-0.2 rounded font-semibold ${
                                  yr === selectedSeason
                                    ? 'bg-red-100 text-red-900'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {yr}
                              </span>
                            ))}
                          </div>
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
                        <td className="py-2.5 px-2.5 italic text-slate-500">
                          {w.pronunciation || '—'}
                        </td>
                        <td
                          className="py-2.5 px-2 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onInspectAthlete(w)}
                            className="text-[11px] font-bold text-slate-600 hover:text-red-900 px-1.5 py-1 rounded hover:bg-slate-100 mr-1 cursor-pointer"
                            title="View multi-season profile"
                          >
                            Bio
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveFromSeason(w.id, selectedSeason)}
                            className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-semibold px-1.5 py-1 rounded hover:bg-red-50 cursor-pointer"
                            title={`Remove from ${selectedSeason}`}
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

      {/* CARRY OVER RETURNING WRESTLERS MODAL */}
      {showCarryOverModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-xl w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-red-950">
                  Carry Over Returning Wrestlers into {selectedSeason}
                </h3>
                <p className="text-xs text-slate-500">
                  Preserves canonical athlete IDs, bio fields, and bumps class year automatically
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCarryOverModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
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
                  const nextCands = allRoster.filter(
                    (a) =>
                      (a.seasons || []).includes(src) &&
                      !(a.seasons || []).includes(selectedSeason)
                  );
                  setCarrySelectedIds(new Set(nextCands.map((c) => c.id)));
                }}
                className="border border-slate-300 rounded-md px-2.5 py-1.5 font-bold text-red-950"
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
              {carryCandidates.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No unlinked wrestlers found in {carrySourceSeason || 'selected season'}.
                </div>
              ) : (
                carryCandidates.map((c) => {
                  const snap = getSeasonSnapshot(c, carrySourceSeason);
                  const nextYr = advanceClassYear(snap.classYear);
                  const checked = carrySelectedIds.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const nextSet = new Set(carrySelectedIds);
                            if (checked) nextSet.delete(c.id);
                            else nextSet.add(c.id);
                            setCarrySelectedIds(nextSet);
                          }}
                        />
                        <span className="font-bold text-slate-900">{c.name}</span>
                      </div>
                      <span className="text-slate-600">
                        {snap.weight} lbs &bull; {snap.classYear || '—'} &rarr;{' '}
                        <strong className="text-red-900">{nextYr}</strong>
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
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteCarryOver}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 text-white cursor-pointer"
              >
                Carry Over Selected ({carrySelectedIds.size})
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
              <h3 className="text-base font-extrabold text-red-950">
                Merge Duplicate Wrestler Profiles
              </h3>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Combines seasons, weight snapshots, bio fields, and name aliases into the{' '}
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
                  className="w-full border border-slate-300 rounded-md px-2.5 py-2 font-semibold"
                >
                  {allRoster
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({(a.seasons || []).join(', ')})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Duplicate Profile to Merge &amp; Remove
                </label>
                <select
                  value={mergeDuplicateId}
                  onChange={(e) => setMergeDuplicateId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-2.5 py-2 font-semibold"
                >
                  {allRoster
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({(a.seasons || []).join(', ')})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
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

      {/* SCHEDULE SUB-SECTION */}
      {masterSection === 'schedule' && (
        <div className="space-y-6">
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
                  placeholder="e.g., vs. Johns Hopkins or Centennial Championships"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
                {liveEventSeriesMatch && (
                  <div className="mt-1.5 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5 text-[11px] text-emerald-950 flex items-center justify-between gap-2">
                    <span>
                      Links to series: <strong>{liveEventSeriesMatch.series.canonicalName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSeriesId(liveEventSeriesMatch.series.id)}
                      className="font-extrabold underline text-emerald-800 shrink-0 cursor-pointer"
                    >
                      Lock Link
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Canonical Event Series / Opponent
                </label>
                <select
                  value={selectedSeriesId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedSeriesId(val);
                    const found = eventSeries.find((s) => s.id === val);
                    if (found) {
                      setEventType(found.eventType || 'dual');
                      setIsConference(Boolean(found.isConference));
                      setIsPostseason(Boolean(found.isPostseason));
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold bg-slate-50"
                >
                  <option value="__AUTO__">Auto-Match or Create Canonical Series</option>
                  {eventSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.canonicalName} ({s.eventType === 'dual' ? 'Dual Opp' : 'Tourney Series'})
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
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition cursor-pointer"
              >
                Add Event to {selectedSeason}
              </button>
            </form>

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
                        <th className="py-2 px-3 text-left">Scheduled Event &amp; Canonical Series</th>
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
                                  Series: <strong className="text-red-900">{c.canonicalEventName}</strong>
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
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-red-900">
                      Canonical Event Series &amp; Opponents ({eventSeries.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Unifies recurring championships (Centennial, NCAA Regionals) &amp; dual opponents across seasons
                    </p>
                  </div>
                  {eventSeries.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMergePrimarySeriesId(eventSeries[0]?.id || '');
                        setMergeDupSeriesId(eventSeries[1]?.id || '');
                        setShowMergeSeriesModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-2.5 py-1.5 rounded-md cursor-pointer"
                    >
                      {renderLucideIcon(GitMerge, 'h-3.5 w-3.5')}
                      Merge Event Series
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 px-2 text-left">Canonical Series / Opponent</th>
                        <th className="py-2 px-2 text-center">Type</th>
                        <th className="py-2 px-2 text-center">Appearances</th>
                        <th className="py-2 px-2 text-left">Seasons</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {eventSeries.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-4 text-center text-slate-500">
                            Canonical event series are automatically created and linked as you add events.
                          </td>
                        </tr>
                      ) : (
                        eventSeries.map((s) => {
                          const count = allComps.filter((c) => c.canonicalEventId === s.id).length;
                          return (
                            <tr key={s.id} className="hover:bg-slate-50">
                              <td className="py-2 px-2 font-bold text-slate-900">
                                {s.canonicalName}
                                {s.isConference && (
                                  <span className="ml-1.5 text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded">
                                    CC
                                  </span>
                                )}
                                {s.isPostseason && (
                                  <span className="ml-1 text-[10px] font-bold bg-red-100 text-red-900 px-1.5 py-0.5 rounded">
                                    POST
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-center text-slate-600">
                                {s.eventType === 'dual' ? 'Dual Opp' : 'Tournament'}
                              </td>
                              <td className="py-2 px-2 text-center font-bold text-red-900">
                                {count}
                              </td>
                              <td className="py-2 px-2 text-slate-600">
                                {(s.seasons || []).join(', ') || '—'}
                              </td>
                            </tr>
                          );
                        })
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
      {showMergeSeriesModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-red-950">
                Merge Canonical Event Series
              </h3>
              <button
                type="button"
                onClick={() => setShowMergeSeriesModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {renderLucideIcon(X, 'h-4 w-4')}
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Combines historical seasons, aliases, and scheduled events into the{' '}
              <strong>Surviving Canonical Series</strong> so multi-year tournament and rivalry records stay together.
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Surviving Canonical Series
                </label>
                <select
                  value={mergePrimarySeriesId}
                  onChange={(e) => setMergePrimarySeriesId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-2.5 py-2 font-semibold"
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
                  Duplicate Series to Merge &amp; Remove
                </label>
                <select
                  value={mergeDupSeriesId}
                  onChange={(e) => setMergeDupSeriesId(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-2.5 py-2 font-semibold"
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
                onClick={() => setShowMergeSeriesModal(false)}
                className="px-3.5 py-2 rounded-md text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !mergePrimarySeriesId ||
                  !mergeDupSeriesId ||
                  mergePrimarySeriesId === mergeDupSeriesId
                }
                onClick={async () => {
                  await onMergeEventSeries(mergePrimarySeriesId, mergeDupSeriesId);
                  setShowMergeSeriesModal(false);
                }}
                className="px-4 py-2 rounded-md text-xs font-bold bg-red-900 hover:bg-red-800 disabled:opacity-40 text-white cursor-pointer"
              >
                Merge Event Series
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
