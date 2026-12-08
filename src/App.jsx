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
  Medal,
  Calendar,
  Search,
  Check,
  UserCheck,
  X,
  Upload,
  Sparkles,
  Award,
  ArrowRight,
  Home,
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Database,
  Users,
  Flag,
  Layers,
  Trash2,
  Plus,
  BookOpen,
  Cloud,
  CloudOff,
  Swords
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
const BOUTS_COLLECTION = 'master_bouts';
const SEASONS_COLLECTION = 'master_seasons';

const WEIGHT_CLASSES = ['125', '133', '141', '149', '157', '165', '174', '184', '197', '285'];
const DEFAULT_SEASON = '2026-27';

const LS_KEYS = {
  seasons: 'mwrest_seasons_v1',
  roster: 'mwrest_roster_v1',
  comps: 'mwrest_comps_v1'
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
// 1. MAIN WRESTLING COMMAND HUB APP (PHASE 1: HUB + MASTER DATA)
// ============================================================================
export default function App() {
  const [user, setUser] = useState(null);
  const [cloudStatus, setCloudStatus] = useState('connecting'); // connecting | synced | offline
  const [loading, setLoading] = useState(true);

  const [seasons, setSeasons] = useState(DEFAULT_SEASONS);
  const [activeSeason, setActiveSeason] = useState(DEFAULT_SEASON);
  const [roster, setRoster] = useState([]);
  const [competitions, setCompetitions] = useState([]);

  const [activeTab, setActiveTab] = useState('hub'); // hub | master | ingest | stats | records
  const [masterSection, setMasterSection] = useState('roster'); // roster | schedule | seasons
  const [statusBanner, setStatusBanner] = useState('');

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser || null);
    });
    signInAnonymously(auth).catch((err) => {
      console.warn('[mwrest] Anonymous auth fallback:', err?.message || err);
      setCloudStatus('offline');
    });
    return () => unsub();
  }, []);

  // Load Phase 1 data from Firestore with localStorage fallback
  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const [seasonSnap, rosterSnap, compSnap] = await Promise.all([
          getDocs(collection(db, SEASONS_COLLECTION)),
          getDocs(collection(db, ROSTER_COLLECTION)),
          getDocs(collection(db, COMP_COLLECTION))
        ]);

        if (!active) return;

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

        localStorage.setItem(LS_KEYS.seasons, JSON.stringify(loadedSeasons));
        localStorage.setItem(LS_KEYS.roster, JSON.stringify(loadedRoster));
        localStorage.setItem(LS_KEYS.comps, JSON.stringify(loadedComps));
      } catch (err) {
        console.warn('[mwrest] Firestore read fallback to localStorage:', err?.message || err);
        if (!active) return;
        const lsSeasons = JSON.parse(localStorage.getItem(LS_KEYS.seasons) || 'null') || DEFAULT_SEASONS;
        const lsRoster = JSON.parse(localStorage.getItem(LS_KEYS.roster) || '[]');
        const lsComps = JSON.parse(localStorage.getItem(LS_KEYS.comps) || '[]');
        setSeasons(lsSeasons);
        setRoster(lsRoster);
        setCompetitions(lsComps);
        setCloudStatus('offline');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const seasonRoster = useMemo(() => {
    return roster
      .filter((w) => Array.isArray(w.seasons) && w.seasons.includes(activeSeason))
      .sort(
        (a, b) =>
          Number(a.weight || 999) - Number(b.weight || 999) ||
          String(a.name || '').localeCompare(String(b.name || ''))
      );
  }, [roster, activeSeason]);

  const seasonComps = useMemo(() => {
    return competitions
      .filter((c) => c.seasonId === activeSeason)
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }, [competitions, activeSeason]);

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
      console.warn('[mwrest] Roster write error:', err?.message || err);
      setCloudStatus('offline');
      setStatusBanner(`Saved ${payload.name} locally (offline fallback).`);
    }
  }

  async function bulkImportRosterLines(rawLines) {
    const parsed = rawLines
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.includes('|') ? line.split('|') : line.split(',');
        const name = (parts[0] || '').trim();
        const weight = WEIGHT_CLASSES.includes((parts[1] || '').trim()) ? parts[1].trim() : '125';
        const classYear = (parts[2] || '').trim();
        const hometown = parts.slice(3).join(',').trim();
        return { name, weight, classYear, hometown };
      })
      .filter((x) => x.name);

    if (!parsed.length) return;

    const map = new Map(roster.map((r) => [r.id, r]));
    const batch = writeBatch(db);

    for (const row of parsed) {
      const id = slugifyId('wrestler', row.name);
      const prev = map.get(id) || {};
      const seasonsSet = new Set([...(prev.seasons || []), activeSeason]);
      const updated = {
        ...prev,
        id,
        name: row.name,
        weight: row.weight || prev.weight || '125',
        classYear: row.classYear || prev.classYear || '',
        hometown: row.hometown || prev.hometown || '',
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
      setStatusBanner(`Imported ${parsed.length} wrestlers into ${activeSeason}.`);
    } catch (err) {
      console.warn('[mwrest] Bulk roster write error:', err?.message || err);
      setCloudStatus('offline');
      setStatusBanner(`Imported ${parsed.length} wrestlers locally.`);
    }
  }

  async function deleteRosterItem(id) {
    const next = roster.filter((r) => r.id !== id);
    setRoster(next);
    localStorage.setItem(LS_KEYS.roster, JSON.stringify(next));
    try {
      await deleteDoc(doc(db, ROSTER_COLLECTION, id));
    } catch (err) {
      console.warn('[mwrest] Delete roster error:', err?.message || err);
    }
  }

  async function persistCompetitionItem(comp) {
    const id = comp.id || slugifyId('comp', `${comp.seasonId}_${comp.date}_${comp.name}`);
    const payload = {
      ...comp,
      id,
      seasonId: comp.seasonId || activeSeason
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
      console.warn('[mwrest] Competition write error:', err?.message || err);
      setCloudStatus('offline');
      setStatusBanner(`Saved event "${payload.name}" locally.`);
    }
  }

  async function deleteCompetitionItem(id) {
    const next = competitions.filter((c) => c.id !== id);
    setCompetitions(next);
    localStorage.setItem(LS_KEYS.comps, JSON.stringify(next));
    try {
      await deleteDoc(doc(db, COMP_COLLECTION, id));
    } catch (err) {
      console.warn('[mwrest] Delete competition error:', err?.message || err);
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
      console.warn('[mwrest] Season write error:', err?.message || err);
      setCloudStatus('offline');
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* DARK CRIMSON COMMAND HUB HEADER */}
      <header className="bg-red-950 text-white border-b-4 border-amber-500 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <a
              href="https://www.bulletscheduling.online"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-200 hover:text-white bg-red-900/80 hover:bg-red-900 px-3 py-1.5 rounded-md border border-red-700/70 transition"
            >
              {renderLucideIcon(Home, 'h-3.5 w-3.5')}
              Command Hubs
            </a>
            <div className="h-6 w-px bg-red-800" />
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-red-900 border border-red-700 flex items-center justify-center text-amber-400">
                {renderLucideIcon(Swords, 'h-5 w-5')}
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-none">
                  WRESTLING COMMAND HUB
                </h1>
                <p className="text-xs text-red-200 mt-0.5">
                  Gettysburg College &bull; mwrest-records
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${
                cloudStatus === 'synced'
                  ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700'
                  : 'bg-amber-950/80 text-amber-300 border-amber-700'
              }`}
              title={user ? `Auth UID: ${user.uid}` : 'Authenticating...'}
            >
              {renderLucideIcon(cloudStatus === 'synced' ? Cloud : CloudOff, 'h-3.5 w-3.5')}
              {cloudStatus === 'synced' ? 'Firestore Synced' : cloudStatus === 'connecting' ? 'Connecting...' : 'Local Cache'}
            </span>

            <select
              aria-label="Season Selector"
              value={activeSeason}
              onChange={(e) => setActiveSeason(e.target.value)}
              className="bg-red-900 text-white text-xs sm:text-sm font-bold px-3 py-1.5 rounded-md border border-red-700 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {seasons.map((s) => (
                <option key={s.seasonId} value={s.seasonId}>
                  {s.label} Season
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div className="bg-red-900/60 border-t border-red-900">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto">
            {[
              { id: 'hub', label: 'Hub Overview', icon: Trophy },
              { id: 'master', label: 'Master Data (Roster & Schedule)', icon: Database },
              { id: 'ingest', label: 'Match Ingestion (Phase 2)', icon: Upload },
              { id: 'stats', label: 'Box Scores & Season Stats (Phase 4)', icon: Layers },
              { id: 'records', label: 'Record Book & History (Phase 5)', icon: BookOpen }
            ].map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition ${
                    isSelected
                      ? 'border-amber-400 text-white bg-red-950/60'
                      : 'border-transparent text-red-200 hover:text-white hover:bg-red-950/30'
                  }`}
                >
                  {renderLucideIcon(tab.icon, 'h-4 w-4')}
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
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

      {/* MAIN CONTENT */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {loading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 flex items-center justify-center gap-2">
            {renderLucideIcon(RefreshCw, 'h-4 w-4 animate-spin')}
            Loading {activeSeason} Wrestling Command Hub...
          </div>
        ) : activeTab === 'hub' ? (
          <HubOverviewSection
            activeSeason={activeSeason}
            seasonRoster={seasonRoster}
            seasonComps={seasonComps}
            dualStats={dualStats}
            onGoToMaster={(section) => {
              setMasterSection(section);
              setActiveTab('master');
            }}
          />
        ) : activeTab === 'master' ? (
          <MasterDataSection
            activeSeason={activeSeason}
            seasons={seasons}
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
          />
        ) : (
          <RoadmapStageCard
            activeTab={activeTab}
            onReturnMaster={() => setActiveTab('master')}
          />
        )}
      </main>
    </div>
  );
}

// ============================================================================
// 2. HUB OVERVIEW LANDING VIEW
// ============================================================================
function HubOverviewSection({ activeSeason, seasonRoster, seasonComps, dualStats, onGoToMaster }) {
  const tourneys = seasonComps.filter((c) => c.eventType === 'tournament');
  const weightsCovered = WEIGHT_CLASSES.filter((w) =>
    seasonRoster.some((r) => String(r.weight) === w)
  ).length;
  const importedCount = seasonComps.filter((c) => (c.boutCount || 0) > 0).length;

  return (
    <div className="space-y-6">
      {/* KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Dual Record ({activeSeason})
          </div>
          <div className="text-3xl font-black text-red-900 mt-1">
            {dualStats.w}-{dualStats.l}
          </div>
          <div className="text-xs text-slate-600 mt-1">
            Centennial: {dualStats.ccW}-{dualStats.ccL} &bull; {dualStats.totalDuals} duals
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Active Roster
          </div>
          <div className="text-3xl font-black text-red-900 mt-1">{seasonRoster.length}</div>
          <div className="text-xs text-slate-600 mt-1">
            {weightsCovered} / 10 weight classes staffed
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Scheduled Events
          </div>
          <div className="text-3xl font-black text-red-900 mt-1">{seasonComps.length}</div>
          <div className="text-xs text-slate-600 mt-1">
            {dualStats.totalDuals} Duals &bull; {tourneys.length} Tournaments
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Events With Bouts
          </div>
          <div className="text-3xl font-black text-red-900 mt-1">
            {importedCount} / {seasonComps.length}
          </div>
          <div className="text-xs text-slate-600 mt-1">
            Phase 1 Master Data ready for Phase 2 CSV/Score Sheet
          </div>
        </div>
      </div>

      {/* PHASE 1 QUICK LAUNCHERS + SCHEDULE SNAPSHOT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 flex items-center gap-2">
            {renderLucideIcon(Sparkles, 'h-4 w-4 text-amber-600')}
            Phase 1 Master Data Setup
          </h2>

          <button
            type="button"
            onClick={() => onGoToMaster('roster')}
            className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-red-800 hover:bg-red-50/40 transition flex items-center justify-between group"
          >
            <div>
              <div className="font-bold text-sm text-slate-900">
                1. Season Roster &amp; Name Aliases
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                Add wrestlers, primary weights, class years, and Flo/Track aliases
              </div>
            </div>
            {renderLucideIcon(ArrowRight, 'h-4 w-4 text-slate-400 group-hover:text-red-900')}
          </button>

          <button
            type="button"
            onClick={() => onGoToMaster('schedule')}
            className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-red-800 hover:bg-red-50/40 transition flex items-center justify-between group"
          >
            <div>
              <div className="font-bold text-sm text-slate-900">
                2. {activeSeason} Dual &amp; Tournament Schedule
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                Configure dates, sites, Centennial duals, and starting weights
              </div>
            </div>
            {renderLucideIcon(ArrowRight, 'h-4 w-4 text-slate-400 group-hover:text-red-900')}
          </button>

          <button
            type="button"
            onClick={() => onGoToMaster('seasons')}
            className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-red-800 hover:bg-red-50/40 transition flex items-center justify-between group"
          >
            <div>
              <div className="font-bold text-sm text-slate-900">
                3. Seasons &amp; Scoring Rulesets
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                Set 3-point vs. 2-point takedown seasons for career rollups
              </div>
            </div>
            {renderLucideIcon(ArrowRight, 'h-4 w-4 text-slate-400 group-hover:text-red-900')}
          </button>
        </div>

        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 flex items-center gap-2">
              {renderLucideIcon(Calendar, 'h-4 w-4 text-red-800')}
              {activeSeason} Schedule ({seasonComps.length})
            </h2>
            <button
              type="button"
              onClick={() => onGoToMaster('schedule')}
              className="inline-flex items-center gap-1 text-xs font-bold bg-red-900 text-white px-3 py-1.5 rounded-md hover:bg-red-800 transition"
            >
              {renderLucideIcon(Plus, 'h-3.5 w-3.5')}
              Add Event
            </button>
          </div>

          {seasonComps.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-lg p-6 text-center text-sm text-slate-500">
              No events on the {activeSeason} schedule yet. Click <strong>Add Event</strong> to add duals and tournaments.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 px-3">Event / Opponent</th>
                    <th className="py-2 px-3 text-center">Format</th>
                    <th className="py-2 pl-3 text-right">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {seasonComps.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 text-xs text-slate-600 whitespace-nowrap">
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
                      <td className="py-2.5 px-3 text-center text-xs text-slate-600">
                        {c.eventType === 'dual' ? 'Dual' : 'Tournament'}
                      </td>
                      <td className="py-2.5 pl-3 text-right text-xs font-bold text-slate-800 whitespace-nowrap">
                        {c.eventType === 'dual' && c.teamScoreUs != null && c.teamScoreUs !== ''
                          ? `${Number(c.teamScoreUs) > Number(c.teamScoreOpp) ? 'W' : 'L'}, ${c.teamScoreUs}-${c.teamScoreOpp}`
                          : c.tournamentFinish || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. MASTER DATA SECTION (ROSTER, SCHEDULE, SEASONS)
// ============================================================================
function MasterDataSection({
  activeSeason,
  seasons,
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
  onSaveSeason
}) {
  const [name, setName] = useState('');
  const [weight, setWeight] = useState('125');
  const [classYear, setClassYear] = useState('Fr.');
  const [hometown, setHometown] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [bulkLines, setBulkLines] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');

  const [compDate, setCompDate] = useState('');
  const [compName, setCompName] = useState('');
  const [eventType, setEventType] = useState('dual');
  const [locationType, setLocationType] = useState('home');
  const [venue, setVenue] = useState('');
  const [startingWeight, setStartingWeight] = useState('125');
  const [isConference, setIsConference] = useState(false);
  const [isPostseason, setIsPostseason] = useState(false);

  const [newSeasonId, setNewSeasonId] = useState('');
  const [tdPoints, setTdPoints] = useState(3);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return seasonRoster;
    return seasonRoster.filter(
      (w) =>
        String(w.name || '').toLowerCase().includes(q) ||
        String(w.weight || '').includes(q) ||
        String(w.hometown || '').toLowerCase().includes(q)
    );
  }, [seasonRoster, rosterSearch]);

  async function handleWrestlerSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    const existing = allRoster.find((r) => r.id === slugifyId('wrestler', name));
    const mergedSeasons = Array.from(new Set([...(existing?.seasons || []), activeSeason]));
    const extraAliases = aliasesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await onSaveWrestler({
      ...(existing || {}),
      name: name.trim(),
      weight,
      classYear,
      hometown: hometown.trim(),
      seasons: mergedSeasons,
      aliases: [...(existing?.aliases || []), ...extraAliases]
    });
    setName('');
    setHometown('');
    setAliasesInput('');
  }

  async function handleCompSubmit(e) {
    e.preventDefault();
    if (!compName.trim()) return;
    await onSaveComp({
      seasonId: activeSeason,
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
      {/* SUB-TABS */}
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
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold border transition ${
              masterSection === sub.id
                ? 'bg-red-900 text-white border-red-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {renderLucideIcon(sub.icon, 'h-4 w-4')}
            {sub.label}
          </button>
        ))}
      </div>

      {/* ROSTER SUB-SECTION */}
      {masterSection === 'roster' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-4">
            <form
              onSubmit={handleWrestlerSubmit}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
            >
              <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                Add / Update Wrestler ({activeSeason})
              </h2>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Toby Eveleth"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Weight</label>
                  <select
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  >
                    {WEIGHT_CLASSES.map((w) => (
                      <option key={w} value={w}>
                        {w} lbs
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Class</label>
                  <select
                    value={classYear}
                    onChange={(e) => setClassYear(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  >
                    {['Fr.', 'So.', 'Jr.', 'Sr.', 'Gr.'].map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Hometown</label>
                <input
                  type="text"
                  value={hometown}
                  onChange={(e) => setHometown(e.target.value)}
                  placeholder="e.g., Gettysburg, Pa."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Extra Name Aliases (comma-separated)
                </label>
                <input
                  type="text"
                  value={aliasesInput}
                  onChange={(e) => setAliasesInput(e.target.value)}
                  placeholder="Optional Track/Flo spelling variants"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition"
              >
                Save to {activeSeason} Roster
              </button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Bulk Roster Paste
              </h3>
              <p className="text-xs text-slate-500">
                One per line: <code>Name, Weight, Class, Hometown</code>
              </p>
              <textarea
                rows={4}
                value={bulkLines}
                onChange={(e) => setBulkLines(e.target.value)}
                placeholder={'Toby Eveleth, 133, Jr., Gettysburg, Pa.\nZach Owens, 133, So., Baltimore, Md.'}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  onBulkWrestlers(bulkLines);
                  setBulkLines('');
                }}
                className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs py-2 rounded-md transition"
              >
                Bulk Import to {activeSeason}
              </button>
            </div>
          </div>

          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
                  {activeSeason} Roster ({filteredRoster.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Career Athletes in Database: {allRoster.length}
                </p>
              </div>
              <div className="relative w-60">
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Filter name, weight, hometown..."
                  className="w-full rounded-md border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
                />
                <span className="absolute left-2.5 top-2 text-slate-400">
                  {renderLucideIcon(Search, 'h-3.5 w-3.5')}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 px-2 text-center">Wt</th>
                    <th className="py-2 px-3 text-left">Wrestler</th>
                    <th className="py-2 px-2 text-center">Class</th>
                    <th className="py-2 px-3 text-left">Hometown</th>
                    <th className="py-2 px-3 text-left">Aliases</th>
                    <th className="py-2 px-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500 text-xs">
                        No wrestlers match for {activeSeason}.
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-2 text-center font-bold text-red-900">
                          {w.weight || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{w.name}</td>
                        <td className="py-2.5 px-2 text-center text-xs text-slate-600">
                          {w.classYear || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {w.hometown || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">
                          {(w.aliases || []).slice(0, 3).join(', ')}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteWrestler(w.id)}
                            className="inline-flex items-center gap-1 text-xs text-red-700 hover:text-red-900 font-semibold px-2 py-1 rounded hover:bg-red-50"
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

      {/* SCHEDULE SUB-SECTION */}
      {masterSection === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCompSubmit}
            className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900">
              Add Event ({activeSeason})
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
              className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition"
            >
              Add Event to {activeSeason}
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-900 mb-4">
              {activeSeason} Schedule ({seasonComps.length} Events)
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
                        No scheduled events for {activeSeason} yet.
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
                            className="inline-flex items-center gap-1 text-xs text-red-700 hover:text-red-900 font-semibold px-2 py-1 rounded hover:bg-red-50"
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
              className="w-full bg-red-900 hover:bg-red-800 text-white font-bold text-sm py-2.5 rounded-md transition"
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
// 4. ROADMAP STAGE PLACEHOLDER (PHASES 2, 4, 5)
// ============================================================================
function RoadmapStageCard({ activeTab, onReturnMaster }) {
  const stageInfo = {
    ingest: {
      title: 'Phase 2: FloWrestling CSV + TrackWrestling Score Sheet Ingestion',
      desc: 'Parses FloWrestling tournament CSVs for round-by-round bracket boxes and place finishes, then merges TrackWrestling Print Score Sheet scoring actions (Td3, R2, E1, N2/3/4) into master_bouts.'
    },
    stats: {
      title: 'Phase 4: Event Box Scores & Season Statistics Compiler',
      desc: 'Compiles dual box scores, tournament summaries, season totals, average win duration, and fastest pins from master_bouts.'
    },
    records: {
      title: 'Phase 5: Bout-by-Bout History & Full Record Book',
      desc: 'Filterable career and season record book by weight class, match type, and era with wrestler bout logs.'
    }
  }[activeTab] || { title: 'Command Hub Module', desc: '' };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
      <div className="flex items-center gap-2 text-red-900 font-bold text-base">
        {renderLucideIcon(AlertTriangle, 'h-5 w-5 text-amber-600')}
        {stageInfo.title}
      </div>
      <p className="text-sm text-slate-600">{stageInfo.desc}</p>
      <button
        type="button"
        onClick={onReturnMaster}
        className="inline-flex items-center gap-1.5 bg-red-900 hover:bg-red-800 text-white text-xs font-bold px-4 py-2 rounded-md transition"
      >
        Complete Phase 1 Master Data First
      </button>
    </div>
  );
}
