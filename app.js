"use strict";

// ---------- Configuration ----------
const SPORTS = [
  { key: "BT", name: "Bordtennis" },
  { key: "BA", name: "Badminton" },
  { key: "SQ", name: "Squash" },
  { key: "TE", name: "Tennis" },
];
const TEAMS = [
  { key: "SWE", name: "Sverige", short: "Swe", flag: "🇸🇪" },
  { key: "DEN", name: "Danmark", short: "Den", flag: "🇩🇰" },
];
const PLAYERS_PER_TEAM = 8;
// Results live in results.json in a separate GitHub repo, so the key that writes them cannot touch
// this site. Visitors read the file; the scorekeeper writes it after unlocking domarläge with the
// password, which decrypts a GitHub token kept in key.enc.json (made with tools/encrypt-key.mjs).
const GH = { owner: "mrksbrg", repo: "danskkamp-results", branch: "main", path: "results.json" };
const ENCRYPTED_KEY_URL = "key.enc.json";
const API_FILE = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.path}`;
const RAW_FILE = `https://raw.githubusercontent.com/${GH.owner}/${GH.repo}/${GH.branch}/${GH.path}`;
const BACKUP_KEY = "slaget-om-bron-backup-v1"; // the scorekeeper's copy in the browser
const TOKEN_KEY = "slaget-om-bron-key";
const POLL_MS = 30000;
// Round keys are stored in the data; these are the labels shown on the page.
const ROUND_LABELS = { "Singles round 1": "Singel · omgång 1", "Singles round 2": "Singel · omgång 2", Doubles: "Dubbel" };
const roundLabel = (round) => ROUND_LABELS[round] ?? round;
const dayLabel = (i) => `Dag ${i + 1}`;

// ---------- State ----------
let state = null;
let token = localStorage.getItem(TOKEN_KEY);
const isEditor = () => !!token;
let view = 0;       // index into days, or days.length for the overall tab

const emptySets = () => SPORTS.map(() => ({ SWE: null, DEN: null }));
const makeMatch = (type, round, swe, den) => ({ type, round, SWE: swe, DEN: den, sets: emptySets() });

function makeDay(name) {
  const players = {};
  for (const t of TEAMS) {
    players[t.key] = Array.from({ length: PLAYERS_PER_TEAM }, () => ({ name: "", born: null }));
  }
  const matches = [];
  // Default pairings; can be changed in the UI.
  // Round 1: S1-D2, S2-D1, S3-D4, S4-D3, ...  Round 2: S1-D1, S2-D2, ...
  for (let i = 0; i < PLAYERS_PER_TEAM; i++) matches.push(makeMatch("single", "Singles round 1", [i], [i ^ 1]));
  for (let i = 0; i < PLAYERS_PER_TEAM; i++) matches.push(makeMatch("single", "Singles round 2", [i], [i]));
  for (let i = 0; i < PLAYERS_PER_TEAM; i += 2) matches.push(makeMatch("double", "Doubles", [i, i + 1], [i, i + 1]));
  return { name, date: "", players, matches };
}

const defaultState = () => ({
  event: "Slaget om Bron: Sverige vs Danmark",
  updated: null,
  // Ages are computed as ageYear minus year of birth.
  ageYear: new Date().getFullYear(),
  days: [makeDay("Dag 1"), makeDay("Dag 2")],
});

// ---------- Storage on GitHub ----------
let remoteSha = null;   // version of results.json we last read or wrote
let dirty = false;      // changes not yet on GitHub
let saving = false;
let saveTimer = null;
let sync = { state: "idle", at: null }; // idle | pending | saving | saved | error | offline

const b64encode = (str) => {
  let bin = "";
  for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
const parseResults = (text) => {
  try {
    const d = JSON.parse(text);
    return Array.isArray(d?.days) ? d : null;
  } catch {
    return null;
  }
};
const authHeaders = () => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" });

class KeyError extends Error {}

// Returns { data, sha }. data is null when there are no results yet. Throws when GitHub cannot be reached.
async function loadRemote() {
  if (isEditor()) {
    const res = await fetch(`${API_FILE}?ref=${GH.branch}`, { cache: "no-store", headers: authHeaders() });
    if (res.status === 401) throw new KeyError("GitHub godkände inte nyckeln bakom lösenordet (den kan ha gått ut).");
    if (res.status === 404) return { data: null, sha: null };
    if (!res.ok) throw new Error(`GitHub svarade ${res.status}`);
    const j = await res.json();
    return { data: parseResults(b64decode(j.content)), sha: j.sha };
  }
  // Visitors: the API is up to date within seconds but allows 60 requests an hour per network;
  // the raw file has no such limit but can be up to five minutes old.
  try {
    const res = await fetch(`${API_FILE}?ref=${GH.branch}`, { headers: { Accept: "application/vnd.github.raw+json" } });
    if (res.ok) return { data: parseResults(await res.text()), sha: null };
  } catch {
    /* fall through to the raw file */
  }
  const res = await fetch(`${RAW_FILE}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GitHub svarade ${res.status}`);
  return { data: parseResults(await res.text()), sha: null };
}

// Every change is kept in the browser at once and sent to GitHub a few seconds after typing stops.
function save() {
  state.updated = new Date().toISOString();
  if (!isEditor()) return;
  localStorage.setItem(BACKUP_KEY, JSON.stringify(state));
  dirty = true;
  setSync("pending");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(pushRemote, 2500);
}

function putFile(body) {
  return fetch(API_FILE, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({
      message: `Resultat ${new Date().toLocaleString("sv-SE")}`,
      content: b64encode(body),
      branch: GH.branch,
      ...(remoteSha ? { sha: remoteSha } : {}),
    }),
  });
}

async function pushRemote() {
  if (!isEditor() || !dirty) return;
  if (saving) {
    saveTimer = setTimeout(pushRemote, 1000);
    return;
  }
  saving = true;
  dirty = false;
  setSync("saving");
  const body = JSON.stringify(state, null, 1);
  try {
    let res = await putFile(body);
    if (res.status === 409 || res.status === 422) {
      // The file changed on GitHub since we read it (e.g. saved from another device). With one
      // central scoring table this copy is the one to keep, so save on top of the latest version.
      remoteSha = (await loadRemote()).sha;
      res = await putFile(body);
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new KeyError("Nyckeln bakom lösenordet får inte spara (den saknar skrivrätt eller har gått ut).");
    }
    if (!res.ok) throw new Error(`GitHub svarade ${res.status}`);
    remoteSha = (await res.json()).content.sha;
    setSync(dirty ? "pending" : "saved");
  } catch (err) {
    dirty = true;
    setSync("error", err instanceof KeyError ? err.message : null);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushRemote, 15000);
  } finally {
    saving = false;
  }
}

window.addEventListener("beforeunload", (e) => {
  if (isEditor() && (dirty || saving)) e.preventDefault();
});

function setSync(s, message = null) {
  sync = { state: s, at: s === "saved" || s === "fresh" ? new Date() : sync.at, message };
  renderStatus();
}

// ---------- Scoring ----------
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

function setPoints(m) {
  const p = { SWE: 0, DEN: 0 };
  for (const s of m.sets) for (const t of TEAMS) p[t.key] += num(s[t.key]);
  return p;
}
// Gummiarm: if the match is level after all four sets, one extra tennis point decides it.
// That point counts, so the winner wins by one.
function matchPoints(m) {
  const p = setPoints(m);
  if (m.gummiarm) p[m.gummiarm] += 1;
  return p;
}
const needsGummiarm = (m) => {
  const p = setPoints(m);
  return matchComplete(m) && p.SWE === p.DEN;
};
const matchStarted = (m) => m.sets.some((s) => s.SWE != null || s.DEN != null);
const matchComplete = (m) => m.sets.every((s) => s.SWE != null && s.DEN != null);
const ageOf = (p) => (p?.born ? num(state.ageYear ?? new Date().getFullYear()) - p.born : 0);
const playerAge = (day, team, i) => ageOf(day.players[team][i]);

function dayScores(day) {
  const r = {};
  for (const t of TEAMS) {
    r[t.key] = {
      points: 0,
      wins: 0,
      teamAge: sum(day.players[t.key].map(ageOf)),
      matchAge: 0,
    };
  }
  for (const m of day.matches) {
    const p = matchPoints(m);
    for (const t of TEAMS) r[t.key].points += p[t.key];
    // Handicap B: each player's age counts once for every match they play (once the match has started).
    if (matchStarted(m)) {
      for (const t of TEAMS) r[t.key].matchAge += sum(m[t.key].map((i) => playerAge(day, t.key, i)));
    }
    if (matchComplete(m)) {
      if (p.SWE > p.DEN) r.SWE.wins++;
      else if (p.DEN > p.SWE) r.DEN.wins++;
    }
  }
  for (const t of TEAMS) {
    const x = r[t.key];
    x.A = x.points + x.teamAge;
    x.B = x.points + x.matchAge;
  }
  return r;
}

function totalScores() {
  const total = {};
  for (const t of TEAMS) total[t.key] = { points: 0, wins: 0, teamAge: 0, matchAge: 0, A: 0, B: 0 };
  for (const day of state.days) {
    const r = dayScores(day);
    for (const t of TEAMS) for (const k in total[t.key]) total[t.key][k] += r[t.key][k];
  }
  return total;
}

// ---------- Rendering ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const team = (key) => TEAMS.find((t) => t.key === key);
const playerLabel = (day, tk, i) => {
  const p = day.players[tk][i];
  const name = p?.name?.trim() || `${team(tk).short} #${i + 1}`;
  return p?.born ? `${name} (${p.born})` : name;
};

function renderTabs() {
  const tabs = [...state.days.map((_, i) => dayLabel(i)), "Totalt"];
  document.getElementById("tabs").innerHTML = tabs
    .map((name, i) => `<button type="button" data-tab="${i}" class="${i === view ? "active" : ""}">${esc(name)}</button>`)
    .join("");
}

function renderStatus() {
  const time = (d) => d.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const el = document.getElementById("sync");
  let text;
  let cls = sync.state;
  if (isEditor()) {
    text = {
      idle: "🔑 Domarläge",
      pending: "🔑 Ändrat, sparar strax…",
      saving: "🔑 Sparar…",
      saved: `🔑 ✓ Sparat ${sync.at ? time(sync.at) : ""}`,
      error: `⚠ Inte sparat online. ${sync.message ?? "Försöker igen om en stund."} Allt finns kvar i den här webbläsaren.`,
      offline: "⚠ Når inte GitHub. Visar det som finns sparat i den här webbläsaren.",
    }[sync.state] ?? "🔑 Domarläge";
  } else {
    cls = sync.state === "offline" ? "error" : "viewer";
    text = sync.state === "offline"
      ? "⚠ Kunde inte hämta resultaten. Försöker igen…"
      : `Uppdateras automatiskt${sync.at ? ` · hämtat ${time(sync.at)}` : ""}`;
  }
  el.textContent = text;
  el.className = `sync ${cls}`;
  document.body.classList.toggle("editor", isEditor());
}

// A day is decided when every match has all four sets in, plus the gummiarm point where needed.
const dayDecided = (day) => day.matches.every((m) => matchComplete(m) && (!needsGummiarm(m) || m.gummiarm));
const allDecided = () => state.days.every(dayDecided);

function summaryHTML(r, title, decided = false) {
  const rows = [
    ["Poäng", "points", "det riktiga resultatet"],
    ["Handikapp A", "A", "poäng + lagets sammanlagda ålder"],
    ["Handikapp B", "B", "poäng + spelarnas ålder i varje spelad match"],
  ];
  const leadClass = (k, tk) => {
    const other = TEAMS.find((t) => t.key !== tk).key;
    return r[tk][k] > r[other][k] ? "lead" : "";
  };
  return `
    <section class="card summary">
      <h2>${esc(title)}</h2>
      ${verdictHTML(r, decided)}
      <table>
        <thead><tr><th></th>${TEAMS.map((t) => `<th>${t.flag} ${t.name}</th>`).join("")}</tr></thead>
        <tbody>
          ${rows
            .map(
              ([label, k, desc]) => `
            <tr class="${k === "points" ? "main" : ""}">
              <th>${label}<small>${desc}</small></th>
              ${TEAMS.map((t) => `<td class="${leadClass(k, t.key)}">${r[t.key][k]}</td>`).join("")}
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
      <p class="ages">
        Åldersbonus i handikapp A (spelarnas sammanlagda ålder): ${TEAMS.map((t) => `${t.flag} +${r[t.key].teamAge}`).join(" · ")}<br>
        Åldersbonus i handikapp B (varje spelares ålder, en gång per påbörjad match): ${TEAMS.map((t) => `${t.flag} +${r[t.key].matchAge}`).join(" · ")}
      </p>
    </section>`;
}

// One line on who is ahead, in the spirit of the poster.
// "leder" while matches remain, "vann" once every result is in.
function verdictHTML(r, decided) {
  const diff = r.SWE.points - r.DEN.points;
  if (r.SWE.points + r.DEN.points === 0) return `<p class="verdict">Striden har ännu inte börjat.</p>`;
  if (diff === 0) {
    return decided
      ? `<p class="verdict">Oavgjort! Bron står kvar.</p>`
      : `<p class="verdict">Helt jämnt. Bron står och väger.</p>`;
  }
  const verb = decided ? "vann" : "leder";
  return diff > 0
    ? `<p class="verdict swe">🇸🇪 Godheten ${verb} med ${diff} poäng</p>`
    : `<p class="verdict den">🇩🇰 Ondskan ${verb} med ${-diff} poäng</p>`;
}

function rosterHTML(day, d) {
  return `
    <section class="card">
      <h2>Spelare</h2>
      <div class="rosters">
        ${TEAMS.map(
          (t) => `
          <div class="roster ${t.key}">
            <h3>${t.flag} ${t.name}</h3>
            ${day.players[t.key]
              .map(
                (p, i) => `
              <div class="prow">
                <span class="num">${i + 1}</span>
                <input type="text" placeholder="Namn" value="${esc(p.name)}" data-kind="player" data-field="name" data-day="${d}" data-team="${t.key}" data-i="${i}">
                <input type="text" inputmode="numeric" maxlength="4" placeholder="Född" title="Födelseår" value="${p.born ?? ""}" data-kind="player" data-field="born" data-day="${d}" data-team="${t.key}" data-i="${i}">
              </div>`
              )
              .join("")}
          </div>`
        ).join("")}
      </div>
    </section>`;
}

function playerSelect(day, d, mi, tk, slot, selected) {
  return `<select data-kind="pick" data-day="${d}" data-m="${mi}" data-team="${tk}" data-slot="${slot}">
    ${day.players[tk]
      .map((_, i) => `<option value="${i}" data-p="${tk}-${i}" ${i === selected ? "selected" : ""}>${esc(playerLabel(day, tk, i))}</option>`)
      .join("")}
  </select>`;
}

function matchHTML(day, d, m, mi, n) {
  const p = matchPoints(m);
  return `
    <div class="match" data-match="${mi}">
      <table>
        <thead>
          <tr><th class="mnum">#${n}</th>${SPORTS.map((s) => `<th title="${s.name}">${s.key}</th>`).join("")}<th class="ga" title="Gummiarm: en avgörande poäng om matchen står lika efter fyra set">GA</th><th>Σ</th></tr>
        </thead>
        <tbody>
          ${TEAMS.map(
            (t) => `
            <tr class="${t.key}">
              <th class="who"><span class="flag">${t.flag}</span>${m[t.key].map((pi, slot) => playerSelect(day, d, mi, t.key, slot, pi)).join("")}</th>
              ${m.sets
                .map(
                  (s, si) => `<td><input type="text" inputmode="numeric" maxlength="2" value="${s[t.key] ?? ""}"
                    data-kind="score" data-day="${d}" data-m="${mi}" data-set="${si}" data-team="${t.key}"></td>`
                )
                .join("")}
              <td class="ga"><button type="button" data-kind="ga" data-day="${d}" data-m="${mi}" data-team="${t.key}"
                title="Gummiarm-poängen vanns av ${t.name}" class="${m.gummiarm === t.key ? "on" : ""}">+1</button></td>
              <td class="tot" data-tot="${t.key}">${p[t.key]}</td>
            </tr>`
          ).join("")}
        </tbody>
      </table>
    </div>`;
}

function matchesHTML(day, d) {
  const rounds = [...new Set(day.matches.map((m) => m.round))];
  return rounds
    .map((round) => {
      let n = 0;
      const items = day.matches
        .map((m, mi) => (m.round === round ? matchHTML(day, d, m, mi, ++n) : ""))
        .join("");
      return `<section class="card"><h2>${esc(roundLabel(round))}</h2><div class="matches">${items}</div></section>`;
    })
    .join("");
}

function render() {
  renderTabs();
  renderStatus();
  const app = document.getElementById("app");
  if (view >= state.days.length) {
    app.innerHTML =
      `<div id="summary">${summaryHTML(totalScores(), "Totalt efter båda dagarna", allDecided())}</div>` +
      state.days.map((day, i) => summaryHTML(dayScores(day), dayLabel(i), dayDecided(day))).join("");
    return;
  }
  const day = state.days[view];
  app.innerHTML = `
    <div id="summary">${summaryHTML(dayScores(day), `Ställning ${dayLabel(view).toLowerCase()}`, dayDecided(day))}</div>
    <div id="warnings" class="warnings" hidden></div>
    ${matchesHTML(day, view)}
    ${rosterHTML(day, view)}`;
  updateWinners(day);
  applyChecks(day);
  // Visitors can look but not touch.
  if (!isEditor()) app.querySelectorAll("input, select, button[data-kind]").forEach((el) => (el.disabled = true));
}

function refreshSummary() {
  const el = document.getElementById("summary");
  const day = state.days[view];
  if (el && day) el.innerHTML = summaryHTML(dayScores(day), `Ställning ${dayLabel(view).toLowerCase()}`, dayDecided(day));
}

function updateWinners(day) {
  document.querySelectorAll(".match").forEach((el) => {
    const m = day.matches[+el.dataset.match];
    const p = matchPoints(m);
    for (const t of TEAMS) {
      el.querySelector(`[data-tot="${t.key}"]`).textContent = p[t.key];
      const won = matchStarted(m) && p[t.key] > p[t.key === "SWE" ? "DEN" : "SWE"];
      el.querySelector(`tr.${t.key}`).classList.toggle("winning", won);
    }
    el.classList.toggle("done", matchComplete(m));
    el.classList.toggle("tied", needsGummiarm(m) || !!m.gummiarm);
    el.querySelectorAll('button[data-kind="ga"]').forEach((b) => b.classList.toggle("on", m.gummiarm === b.dataset.team));
  });
}

// ---------- Sanity checks ----------
// Returns a Map from CSS selector to a short explanation of the probable error.
function checkDay(day) {
  const issues = new Map();
  const flag = (sel, msg) => issues.set(sel, issues.has(sel) ? `${issues.get(sel)}; ${msg}` : msg);
  const scoreSel = (mi, si, tk) => `input[data-kind="score"][data-m="${mi}"][data-set="${si}"][data-team="${tk}"]`;
  const pickSel = (mi, tk, slot) => `select[data-m="${mi}"][data-team="${tk}"][data-slot="${slot}"]`;
  const playerSel = (tk, i, field) => `input[data-kind="player"][data-team="${tk}"][data-i="${i}"][data-field="${field}"]`;
  const filled = (set) => set.SWE != null && set.DEN != null;

  day.matches.forEach((m, mi) => {
    // Scores
    m.sets.forEach((set, si) => {
      const laterFilled = m.sets.slice(si + 1).some((s) => s.SWE != null || s.DEN != null);
      for (const t of TEAMS) {
        const sel = scoreSel(mi, si, t.key);
        if (filled(set)) {
          if (!validSet(set.SWE, set.DEN)) flag(sel, "Ogiltigt setresultat (till 15, vinst med två)");
          else if (Math.max(set.SWE, set.DEN) > 30) flag(sel, "Ovanligt långt set. Felskrivning?");
        } else if (laterFilled && set[t.key] == null) {
          flag(sel, "Poäng saknas fast ett senare set är ifyllt");
        }
      }
    });
    // Gummiarm
    const gaSel = (tk) => `button[data-kind="ga"][data-m="${mi}"][data-team="${tk}"]`;
    if (needsGummiarm(m) && !m.gummiarm) for (const t of TEAMS) flag(gaSel(t.key), "Lika efter fyra set: vem vann gummiarm-poängen?");
    if (m.gummiarm && !needsGummiarm(m)) flag(gaSel(m.gummiarm), "Gummiarm-poäng ifylld, men matchen står inte lika efter fyra set");
    // Same player twice in one match (doubles)
    for (const t of TEAMS) {
      m[t.key].forEach((pi, slot) => {
        if (m[t.key].indexOf(pi) !== slot || m[t.key].lastIndexOf(pi) !== slot) flag(pickSel(mi, t.key, slot), "Samma spelare två gånger i matchen");
      });
    }
  });

  // Same player in more than one match of the same round
  for (const round of new Set(day.matches.map((m) => m.round))) {
    for (const t of TEAMS) {
      const seen = new Map();
      day.matches.forEach((m, mi) => {
        if (m.round !== round) return;
        m[t.key].forEach((pi, slot) => {
          if (!seen.has(pi)) seen.set(pi, []);
          seen.get(pi).push([mi, slot]);
        });
      });
      for (const [pi, uses] of seen) {
        const mats = new Set(uses.map(([mi]) => mi));
        if (mats.size > 1) {
          for (const [mi, slot] of uses) flag(pickSel(mi, t.key, slot), `${playerLabel(day, t.key, pi)} spelar mer än en gång i ${roundLabel(round).toLowerCase()}`);
        }
      }
    }
  }

  // Roster: duplicate names, implausible birth years
  const year = num(state.ageYear ?? new Date().getFullYear());
  for (const t of TEAMS) {
    const names = day.players[t.key].map((p) => (p.name || "").trim().toLowerCase());
    day.players[t.key].forEach((p, i) => {
      if (names[i] && names.indexOf(names[i]) !== names.lastIndexOf(names[i])) flag(playerSel(t.key, i, "name"), "Samma namn två gånger");
      if (p.born != null && (p.born < year - 90 || p.born > year - 8)) flag(playerSel(t.key, i, "born"), `Födelseåret bör vara ${year - 90}–${year - 8}`);
    });
  }
  return issues;
}

function applyChecks(day) {
  const app = document.getElementById("app");
  app.querySelectorAll(".invalid").forEach((el) => {
    el.classList.remove("invalid");
    el.removeAttribute("title");
  });
  const issues = isEditor() ? checkDay(day) : new Map();
  for (const [sel, msg] of issues) {
    const el = app.querySelector(sel);
    if (el) {
      el.classList.add("invalid");
      el.title = msg;
    }
  }
  const box = document.getElementById("warnings");
  if (box) {
    const n = issues.size;
    box.hidden = n === 0;
    box.textContent = n === 1
      ? "⚠ Ett rödmarkerat fält ser fel ut. Håll muspekaren över det för att se varför."
      : `⚠ ${n} rödmarkerade fält ser fel ut. Håll muspekaren över ett fält för att se varför.`;
  }
}

// A set is won at 15 with a two-point margin; from 14–14 play continues until someone leads by two.
function validSet(a, b) {
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return hi === 15 ? lo <= 13 : hi > 15 && hi - lo === 2;
}

// ---------- Events ----------
function parseNum(v) {
  v = String(v ?? "").trim();
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

document.getElementById("app").addEventListener("click", (e) => {
  const b = e.target.closest('button[data-kind="ga"]');
  if (!b) return;
  const day = state.days[+b.dataset.day];
  const m = day.matches[+b.dataset.m];
  m.gummiarm = m.gummiarm === b.dataset.team ? null : b.dataset.team; // click again to clear
  updateWinners(day);
  save();
  refreshSummary();
  applyChecks(day);
});

document.getElementById("app").addEventListener("input", (e) => {
  const el = e.target;
  const kind = el.dataset.kind;
  if (!kind) return;
  const day = state.days[+el.dataset.day];

  if (kind === "score") {
    day.matches[+el.dataset.m].sets[+el.dataset.set][el.dataset.team] = parseNum(el.value);
    updateWinners(day);
  } else if (kind === "player") {
    const p = day.players[el.dataset.team][+el.dataset.i];
    p[el.dataset.field] = el.dataset.field === "born" ? parseNum(el.value) : el.value;
    document
      .querySelectorAll(`option[data-p="${el.dataset.team}-${el.dataset.i}"]`)
      .forEach((o) => (o.textContent = playerLabel(day, el.dataset.team, +el.dataset.i)));
  } else if (kind === "pick") {
    day.matches[+el.dataset.m][el.dataset.team][+el.dataset.slot] = +el.value;
  }
  save();
  refreshSummary();
  applyChecks(day);
});

document.getElementById("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  view = +b.dataset.tab;
  render();
});

document.getElementById("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "results.json" });
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById("import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.days)) throw new Error("dagar saknas");
    state = data;
    save();
    render();
  } catch (err) {
    alert("Kunde inte läsa filen: " + err.message);
  }
  e.target.value = "";
});

document.getElementById("reset").addEventListener("click", () => {
  if (!confirm("Radera ALLA namn och resultat för båda dagarna?\n\nDet går att få tillbaka dem från historiken på GitHub, men inte härifrån.")) return;
  state = defaultState();
  save();
  render();
});

// The password decrypts the GitHub token (PBKDF2 + AES-GCM, same scheme as tools/encrypt-key.mjs).
async function unlockWithPassword(password) {
  const res = await fetch(`${ENCRYPTED_KEY_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Domarläget är inte inställt än (key.enc.json saknas).");
  const k = await res.json();
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: bytes(k.salt), iterations: k.iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(k.iv) }, key, bytes(k.ciphertext)));
  } catch {
    throw new KeyError("Fel lösenord.");
  }
}

document.getElementById("unlock").addEventListener("click", async () => {
  const password = prompt("Lösenord för domarläge:");
  if (!password?.trim()) return;
  const btn = document.getElementById("unlock");
  btn.disabled = true;
  btn.textContent = "Låser upp…";
  try {
    // Ignore capitals: phone keyboards like to capitalise the first letter.
    token = await unlockWithPassword(password.trim().toLowerCase());
    await loadInitial();
    localStorage.setItem(TOKEN_KEY, token);
  } catch (err) {
    token = null;
    alert(err instanceof KeyError ? `${err.message} Försök igen.` : `Det gick inte att låsa upp: ${err.message}`);
    await refreshForVisitor();
  } finally {
    btn.disabled = false;
    btn.textContent = "🔑 Domarläge";
  }
  render();
});

document.getElementById("lock").addEventListener("click", () => {
  if ((dirty || saving) && !confirm("Allt är inte sparat online än. Lämna domarläget ändå?")) return;
  token = null;
  localStorage.removeItem(TOKEN_KEY);
  clearTimeout(saveTimer);
  dirty = false;
  setSync("idle");
  render();
  refreshForVisitor();
});

// ---------- Paper protocols ----------
// One box per match to fill in by hand at the court. Names are printed if they are entered in the app,
// otherwise there is a blank line to write on.
function protocolHTML(dayIndex) {
  const day = state.days[dayIndex];
  const nameOrLine = (tk, i) => esc(day.players[tk][i]?.name?.trim() || "") || "&nbsp;";
  const counters = {};
  return day.matches
    .map((m) => {
      counters[m.round] = (counters[m.round] || 0) + 1;
      return `
      <div class="protocol">
        <div class="p-head">
          <strong>Slaget om Bron</strong>
          <span>${dayLabel(dayIndex)} · ${esc(roundLabel(m.round))} · Match ${counters[m.round]}</span>
        </div>
        <table>
          <thead><tr><th class="p-who">Spelare</th>${SPORTS.map((sp) => `<th>${sp.name}</th>`).join("")}<th>Gummiarm</th><th>Summa</th></tr></thead>
          <tbody>
            ${TEAMS.map(
              (t) => `<tr>
                <td class="p-who"><span class="p-team">${t.name}</span>${m[t.key]
                  .map((i) => `<span class="p-name">${nameOrLine(t.key, i)}</span>`)
                  .join("")}</td>
                ${SPORTS.map(() => "<td></td>").join("")}<td></td><td></td>
              </tr>`
            ).join("")}
          </tbody>
        </table>
        <div class="p-foot">
          <span>Vinnare: <i></i></span>
          <span>Signatur ${TEAMS[0].name}: <i></i></span>
          <span>Signatur ${TEAMS[1].name}: <i></i></span>
        </div>
      </div>`;
    })
    .join("");
}

document.getElementById("print").addEventListener("click", () => {
  // On the Totalt tab, print both days; otherwise the day being shown.
  const days = view >= state.days.length ? state.days.map((_, i) => i) : [view];
  document.getElementById("protocols").innerHTML = days
    .map((i) => `<section class="p-day">
        <h1>Matchprotokoll · ${dayLabel(i)}</h1>
        <p class="p-rules">Set till 15, vinst med två poäng. Står matchen lika efter fyra set avgör en gummiarm-poäng (en tennisboll).</p>
        ${protocolHTML(i)}
      </section>`)
    .join("");
  window.print();
});

// ---------- Random demo data ----------
const DEMO_NAMES = {
  SWE: {
    first: ["Erik", "Anna", "Lars", "Karin", "Johan", "Maria", "Anders", "Sara", "Per", "Emma", "Nils", "Linnea", "Oskar", "Ida", "Gustav", "Elin"],
    last: ["Andersson", "Johansson", "Karlsson", "Nilsson", "Eriksson", "Larsson", "Olsson", "Persson", "Svensson", "Lindqvist", "Berg", "Holm"],
  },
  DEN: {
    first: ["Mads", "Mette", "Søren", "Freja", "Rasmus", "Camilla", "Jens", "Line", "Mikkel", "Sofie", "Anders", "Ida", "Kasper", "Louise", "Frederik", "Signe"],
    last: ["Jensen", "Nielsen", "Hansen", "Pedersen", "Andersen", "Christensen", "Larsen", "Sørensen", "Rasmussen", "Jørgensen", "Madsen", "Kristensen"],
  },
};
const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const pick = (arr) => arr[rand(0, arr.length - 1)];

function randomSet() {
  // Usually a clean win to 15; sometimes it goes past 14–14 and is won by two.
  const [lo, hi] = Math.random() < 0.85 ? (() => { const l = rand(3, 13); return [l, 15]; })() : (() => { const l = rand(14, 19); return [l, l + 2]; })();
  return Math.random() < 0.5 ? { SWE: hi, DEN: lo } : { SWE: lo, DEN: hi };
}

function fillRandom() {
  for (const day of state.days) {
    for (const t of TEAMS) {
      const used = new Set();
      day.players[t.key].forEach((p) => {
        let name;
        do name = `${pick(DEMO_NAMES[t.key].first)} ${pick(DEMO_NAMES[t.key].last)}`; while (used.has(name));
        used.add(name);
        p.name = name;
        p.born = rand(1965, 2006);
      });
    }
    for (const m of day.matches) {
      m.sets = m.sets.map(randomSet);
      m.gummiarm = needsGummiarm(m) ? pick(["SWE", "DEN"]) : null;
    }
  }
}

document.getElementById("random").addEventListener("click", () => {
  if (!confirm("Ersätta ALLA namn, födelseår och resultat (båda dagarna) med slumpad demodata?\n\nDet sparas online och syns för alla.")) return;
  fillRandom();
  save();
  render();
});

// ---------- Startup and refresh ----------
// For the scorekeeper: take what is on GitHub, unless this browser holds newer changes that never
// made it there (e.g. typed while offline); those are kept and uploaded.
async function loadInitial() {
  const { data, sha } = await loadRemote();
  remoteSha = sha;
  const backup = isEditor() ? parseResults(localStorage.getItem(BACKUP_KEY) ?? "") : null;
  if (backup && (!data || (backup.updated ?? "") > (data.updated ?? ""))) {
    state = backup;
    dirty = true;
    setSync("pending");
    saveTimer = setTimeout(pushRemote, 500);
  } else {
    state = data ?? defaultState();
    setSync(isEditor() ? "idle" : "fresh");
  }
}

async function refreshForVisitor() {
  if (isEditor()) return;
  try {
    const { data } = await loadRemote();
    const changed = (data?.updated ?? null) !== (state?.updated ?? null);
    if (changed) state = data ?? defaultState();
    setSync("fresh");
    if (changed) render();
  } catch {
    setSync("offline");
  }
}

(async function init() {
  try {
    await loadInitial();
  } catch (err) {
    if (err instanceof KeyError) {
      token = null;
      localStorage.removeItem(TOKEN_KEY);
      alert(`${err.message} Du ser nu resultaten utan att kunna ändra.`);
      try {
        await loadInitial();
      } catch {
        state = defaultState();
        setSync("offline");
      }
    } else {
      state = (isEditor() && parseResults(localStorage.getItem(BACKUP_KEY) ?? "")) || defaultState();
      setSync("offline");
    }
  }
  render();
  setInterval(refreshForVisitor, POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshForVisitor();
  });
})();
