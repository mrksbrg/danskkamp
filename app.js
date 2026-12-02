"use strict";

// ---------- Configuration ----------
const SPORTS = [
  { key: "TT", name: "Table tennis" },
  { key: "BA", name: "Badminton" },
  { key: "SQ", name: "Squash" },
  { key: "TE", name: "Tennis" },
];
const TEAMS = [
  { key: "SWE", name: "Sweden", short: "Swe", flag: "🇸🇪" },
  { key: "DEN", name: "Denmark", short: "Den", flag: "🇩🇰" },
];
const PLAYERS_PER_TEAM = 8;
const STORAGE_KEY = "racketlon-swe-den-v2";
const PUBLISHED_URL = "data/results.json";

// ---------- State ----------
let state = null;
let source = "new"; // "local" | "published" | "new"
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
  event: "Sweden vs Denmark",
  updated: null,
  // Ages are computed as ageYear minus year of birth.
  ageYear: new Date().getFullYear(),
  days: [makeDay("Day 1"), makeDay("Day 2")],
});

function save() {
  state.updated = new Date().toISOString();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  source = "local";
  renderSource();
}

async function fetchPublished() {
  try {
    const res = await fetch(PUBLISHED_URL, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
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
  const tabs = [...state.days.map((d) => d.name), "Overall"];
  document.getElementById("tabs").innerHTML = tabs
    .map((name, i) => `<button type="button" data-tab="${i}" class="${i === view ? "active" : ""}">${esc(name)}</button>`)
    .join("");
}

function renderSource() {
  const text = {
    local: "Showing your locally edited results (saved in this browser).",
    published: "Showing published results.",
    new: "No results yet. Start entering!",
  }[source];
  const when = state.updated ? ` Last change: ${new Date(state.updated).toLocaleString()}.` : "";
  document.getElementById("source").textContent = text + when;
}

function summaryHTML(r, title) {
  const rows = [
    ["Points", "points", "the real result"],
    ["Handicap A", "A", "points + combined age of the team"],
    ["Handicap B", "B", "points + players' ages in each match played"],
    ["Matches won", "wins", "completed matches only"],
  ];
  const leadClass = (k, tk) => {
    const other = TEAMS.find((t) => t.key !== tk).key;
    return r[tk][k] > r[other][k] ? "lead" : "";
  };
  return `
    <section class="card summary">
      <h2>${esc(title)}</h2>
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
        Age bonus in Handicap A (sum of the players' ages): ${TEAMS.map((t) => `${t.flag} +${r[t.key].teamAge}`).join(" · ")}<br>
        Age bonus in Handicap B (each player's age once per match started; about 3× A when all matches are played):
        ${TEAMS.map((t) => `${t.flag} +${r[t.key].matchAge}`).join(" · ")}
      </p>
    </section>`;
}

function rosterHTML(day, d) {
  return `
    <section class="card">
      <h2>Players</h2>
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
                <input type="text" placeholder="Name" value="${esc(p.name)}" data-kind="player" data-field="name" data-day="${d}" data-team="${t.key}" data-i="${i}">
                <input type="text" inputmode="numeric" maxlength="4" placeholder="Born" title="Year of birth" value="${p.born ?? ""}" data-kind="player" data-field="born" data-day="${d}" data-team="${t.key}" data-i="${i}">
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
          <tr><th class="mnum">#${n}</th>${SPORTS.map((s) => `<th title="${s.name}">${s.key}</th>`).join("")}<th class="ga" title="Gummiarm: one tiebreak point if the match is level after four sets">GA</th><th>Σ</th></tr>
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
                title="Gummiarm point won by ${t.name}" class="${m.gummiarm === t.key ? "on" : ""}">+1</button></td>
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
      return `<section class="card"><h2>${esc(round)}</h2><div class="matches">${items}</div></section>`;
    })
    .join("");
}

function render() {
  renderTabs();
  renderSource();
  const app = document.getElementById("app");
  if (view >= state.days.length) {
    app.innerHTML =
      `<div id="summary">${summaryHTML(totalScores(), "Overall: both days")}</div>` +
      state.days.map((day) => summaryHTML(dayScores(day), day.name)).join("");
    return;
  }
  const day = state.days[view];
  app.innerHTML = `
    <div id="summary">${summaryHTML(dayScores(day), `${day.name} standings`)}</div>
    <div id="warnings" class="warnings" hidden></div>
    ${matchesHTML(day, view)}
    ${rosterHTML(day, view)}`;
  updateWinners(day);
  applyChecks(day);
}

function refreshSummary() {
  const el = document.getElementById("summary");
  const day = state.days[view];
  if (el && day) el.innerHTML = summaryHTML(dayScores(day), `${day.name} standings`);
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
          if (!validSet(set.SWE, set.DEN)) flag(sel, "Not a valid set score (to 15, win by two)");
          else if (Math.max(set.SWE, set.DEN) > 30) flag(sel, "Unusually long set; typo?");
        } else if (laterFilled && set[t.key] == null) {
          flag(sel, "Score missing while a later set is filled in");
        }
      }
    });
    // Gummiarm
    const gaSel = (tk) => `button[data-kind="ga"][data-m="${mi}"][data-team="${tk}"]`;
    if (needsGummiarm(m) && !m.gummiarm) for (const t of TEAMS) flag(gaSel(t.key), "Level after four sets: who won the gummiarm point?");
    if (m.gummiarm && !needsGummiarm(m)) flag(gaSel(m.gummiarm), "Gummiarm point entered, but the match is not level after four sets");
    // Same player twice in one match (doubles)
    for (const t of TEAMS) {
      m[t.key].forEach((pi, slot) => {
        if (m[t.key].indexOf(pi) !== slot || m[t.key].lastIndexOf(pi) !== slot) flag(pickSel(mi, t.key, slot), "Same player twice in this match");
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
          for (const [mi, slot] of uses) flag(pickSel(mi, t.key, slot), `${playerLabel(day, t.key, pi)} plays more than once in ${round}`);
        }
      }
    }
  }

  // Roster: duplicate names, implausible birth years
  const year = num(state.ageYear ?? new Date().getFullYear());
  for (const t of TEAMS) {
    const names = day.players[t.key].map((p) => (p.name || "").trim().toLowerCase());
    day.players[t.key].forEach((p, i) => {
      if (names[i] && names.indexOf(names[i]) !== names.lastIndexOf(names[i])) flag(playerSel(t.key, i, "name"), "Same name entered twice");
      if (p.born != null && (p.born < year - 90 || p.born > year - 8)) flag(playerSel(t.key, i, "born"), `Birth year should be ${year - 90}–${year - 8}`);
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
  const issues = checkDay(day);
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
    box.textContent = `⚠ ${n} field${n === 1 ? "" : "s"} marked in red look wrong. Hover over one to see why.`;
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
    if (!Array.isArray(data.days)) throw new Error("missing days");
    state = data;
    save();
    render();
  } catch (err) {
    alert("Could not read that file: " + err.message);
  }
  e.target.value = "";
});

document.getElementById("reset").addEventListener("click", async () => {
  if (source === "local" && !confirm("Replace your local edits with the published results?")) return;
  const published = await fetchPublished();
  localStorage.removeItem(STORAGE_KEY);
  state = published ?? defaultState();
  source = published ? "published" : "new";
  hideNotice();
  render();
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
  if (!confirm("Replace ALL names, birth years and scores (both days) with random demo data?")) return;
  fillRandom();
  save();
  render();
});

function hideNotice() {
  document.getElementById("notice").hidden = true;
}

// ---------- Startup ----------
(async function init() {
  const local = localStorage.getItem(STORAGE_KEY);
  const published = await fetchPublished();
  if (local) {
    state = JSON.parse(local);
    source = "local";
    if (published?.updated && (!state.updated || published.updated > state.updated)) {
      const n = document.getElementById("notice");
      n.innerHTML = `Newer published results exist (${new Date(published.updated).toLocaleString()}).
        <button type="button" id="usePublished">Load them</button>`;
      n.hidden = false;
      document.getElementById("usePublished").onclick = () => {
        localStorage.removeItem(STORAGE_KEY);
        state = published;
        source = "published";
        hideNotice();
        render();
      };
    }
  } else if (published) {
    state = published;
    source = "published";
  } else {
    state = defaultState();
    source = "new";
  }
  render();
})();
