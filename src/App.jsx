import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db, isFirebaseConfigured } from "../firebase";

import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";

// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBIbV-7zLBnhVvcP9pCKJXUEprUHUtI5xU",
  authDomain: "mwrest-records.firebaseapp.com",
  projectId: "mwrest-records",
  storageBucket: "mwrest-records.firebasestorage.app",
  messagingSenderId: "234105750337",
  appId: "1:234105750337:web:ba3c026176fcc3e7b3d7c0",
  measurementId: "G-HGE2PMXP7X"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

const hasConfig = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);
const app = hasConfig ? initializeApp(firebaseConfig) : null;
export const db = app ? getFirestore(app) : null;
export const isFirebaseConfigured = hasConfig;

const LOCAL_KEYS = {
  seasons: "wcc_seasons_v1",
  athletes: "wcc_athletes_v1",
  events: "wcc_events_v1",
};

const DEFAULT_SEASONS = [
  {
    seasonId: "2026-27",
    label: "2026-27",
    isActive: true,
    tdPoints: 3,
    weightClasses: ["125", "133", "141", "149", "157", "165", "174", "184", "197", "285"],
  },
];

export function slugifyId(prefix, text) {
  return (
    prefix +
    "_" +
    String(text || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
  );
}

export function buildDefaultAliases(fullName) {
  const clean = String(fullName || "").trim().replace(/\s+/g, " ");
  if (!clean) return [];
  const parts = clean.split(" ");
  const aliases = new Set([clean, clean.toLowerCase()]);
  if (parts.length >= 2) {
    const first = parts[0];
    const last = parts.slice(1).join(" ");
    aliases.add(`${first[0]}. ${last}`);
    aliases.add(`${last}, ${first}`);
  }
  return Array.from(aliases);
}

/* ---------- SEASONS ---------- */
export async function fetchSeasons() {
  if (!isFirebaseConfigured || !db) {
    const raw = localStorage.getItem(LOCAL_KEYS.seasons);
    if (!raw) {
      localStorage.setItem(LOCAL_KEYS.seasons, JSON.stringify(DEFAULT_SEASONS));
      return DEFAULT_SEASONS;
    }
    return JSON.parse(raw);
  }
  const snap = await getDocs(collection(db, "wrestling_seasons"));
  if (snap.empty) {
    await saveSeason(DEFAULT_SEASONS[0]);
    return DEFAULT_SEASONS;
  }
  return snap.docs
    .map((d) => d.data())
    .sort((a, b) => b.seasonId.localeCompare(a.seasonId));
}

export async function saveSeason(season) {
  const payload = {
    weightClasses: ["125", "133", "141", "149", "157", "165", "174", "184", "197", "285"],
    tdPoints: Number(season.seasonId.slice(0, 4)) >= 2023 ? 3 : 2,
    isActive: false,
    ...season,
  };
  if (!isFirebaseConfigured || !db) {
    const list = await fetchSeasons();
    const next = [...list.filter((s) => s.seasonId !== payload.seasonId), payload].sort((a, b) =>
      b.seasonId.localeCompare(a.seasonId)
    );
    localStorage.setItem(LOCAL_KEYS.seasons, JSON.stringify(next));
    return payload;
  }
  await setDoc(
    doc(db, "wrestling_seasons", payload.seasonId),
    { ...payload, updatedAt: serverTimestamp() },
    { merge: true }
  );
  return payload;
}

/* ---------- ATHLETES (ROSTER) ---------- */
export async function fetchAthletes() {
  if (!isFirebaseConfigured || !db) {
    return JSON.parse(localStorage.getItem(LOCAL_KEYS.athletes) || "[]");
  }
  const snap = await getDocs(collection(db, "wrestling_athletes"));
  return snap.docs.map((d) => d.data());
}

export async function saveAthlete(athlete) {
  const athleteId = athlete.athleteId || slugifyId("ath", athlete.fullName);
  const aliases = Array.from(
    new Set([...(athlete.aliases || []), ...buildDefaultAliases(athlete.fullName)])
  );
  const payload = {
    classYear: "",
    hometown: "",
    highSchool: "",
    primaryWeight: "125",
    status: "active",
    activeSeasons: [],
    ...athlete,
    athleteId,
    aliases,
  };

  if (!isFirebaseConfigured || !db) {
    const list = await fetchAthletes();
    const next = [...list.filter((a) => a.athleteId !== athleteId), payload];
    localStorage.setItem(LOCAL_KEYS.athletes, JSON.stringify(next));
    return payload;
  }

  await setDoc(
    doc(db, "wrestling_athletes", athleteId),
    { ...payload, updatedAt: serverTimestamp() },
    { merge: true }
  );
  return payload;
}

export async function bulkSaveAthletes(athletesArray) {
  if (!isFirebaseConfigured || !db) {
    const existing = await fetchAthletes();
    const map = new Map(existing.map((a) => [a.athleteId, a]));
    for (const raw of athletesArray) {
      const id = raw.athleteId || slugifyId("ath", raw.fullName);
      const prev = map.get(id) || {};
      const mergedSeasons = Array.from(
        new Set([...(prev.activeSeasons || []), ...(raw.activeSeasons || [])])
      );
      const mergedAliases = Array.from(
        new Set([...(prev.aliases || []), ...buildDefaultAliases(raw.fullName)])
      );
      map.set(id, { ...prev, ...raw, athleteId: id, activeSeasons: mergedSeasons, aliases: mergedAliases });
    }
    const next = Array.from(map.values());
    localStorage.setItem(LOCAL_KEYS.athletes, JSON.stringify(next));
    return next;
  }

  const batch = writeBatch(db);
  for (const raw of athletesArray) {
    const id = raw.athleteId || slugifyId("ath", raw.fullName);
    batch.set(
      doc(db, "wrestling_athletes", id),
      {
        ...raw,
        athleteId: id,
        aliases: buildDefaultAliases(raw.fullName),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();
  return fetchAthletes();
}

export async function removeAthlete(athleteId) {
  if (!isFirebaseConfigured || !db) {
    const list = await fetchAthletes();
    localStorage.setItem(
      LOCAL_KEYS.athletes,
      JSON.stringify(list.filter((a) => a.athleteId !== athleteId))
    );
    return;
  }
  await deleteDoc(doc(db, "wrestling_athletes", athleteId));
}

/* ---------- EVENTS (SCHEDULE) ---------- */
export async function fetchEventsBySeason(seasonId) {
  if (!isFirebaseConfigured || !db) {
    const all = JSON.parse(localStorage.getItem(LOCAL_KEYS.events) || "[]");
    return all
      .filter((e) => e.seasonId === seasonId)
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  }
  const q = query(collection(db, "wrestling_events"), where("seasonId", "==", seasonId));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => d.data())
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
}

export async function saveEvent(evt) {
  const eventId = evt.eventId || slugifyId("evt", `${evt.seasonId}_${evt.date}_${evt.name}`);
  const payload = {
    endDate: evt.date || "",
    eventType: "dual",
    locationType: "home",
    venue: "",
    opponentSchool: "",
    isConference: false,
    isPostseason: false,
    startingWeight: "125",
    teamScoreUs: null,
    teamScoreOpp: null,
    tournamentFinish: "",
    tournamentTeamPts: null,
    ingestionStatus: { floCsvImported: false, scoreSheetImported: false, boutCount: 0 },
    ...evt,
    eventId,
  };

  if (!isFirebaseConfigured || !db) {
    const all = JSON.parse(localStorage.getItem(LOCAL_KEYS.events) || "[]");
    const next = [...all.filter((e) => e.eventId !== eventId), payload];
    localStorage.setItem(LOCAL_KEYS.events, JSON.stringify(next));
    return payload;
  }

  await setDoc(
    doc(db, "wrestling_events", eventId),
    { ...payload, updatedAt: serverTimestamp() },
    { merge: true }
  );
  return payload;
}

export async function removeEvent(eventId) {
  if (!isFirebaseConfigured || !db) {
    const all = JSON.parse(localStorage.getItem(LOCAL_KEYS.events) || "[]");
    localStorage.setItem(
      LOCAL_KEYS.events,
      JSON.stringify(all.filter((e) => e.eventId !== eventId))
    );
    return;
  }
  await deleteDoc(doc(db, "wrestling_events", eventId));
}
