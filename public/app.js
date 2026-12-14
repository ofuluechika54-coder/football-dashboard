const $ = (s) => document.querySelector(s);
const state = { fixtures: [], selected: null, prediction: null, detail: null, standingsForm: {} };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const formHtml = (f) => f ? `<span class="form">${[...f].slice(-5).map((c) => `<i class="${c}">${c}</i>`).join("")}</span>` : '<span class="muted">—</span>';

$("#date-line").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

async function getJson(path) {
  const r = await fetch(path);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

async function loadStatus() {
  try {
    const s = await getJson("/api/status");
    const demo = s.football.startsWith("demo");
    $("#source-pill").textContent = demo ? "Demo fixtures" : "Live · API-Football";
    $("#status-dot").style.color = demo ? "#ffc24d" : "#57d977";
    $("#status-dot").title = `API-Football: ${s.football} · Nuance: ${s.nuance}`;
    if (s.budgetLeft != null) $("#stat-budget").textContent = s.budgetLeft;
    const notes = [];
    if (demo) notes.push("Demo mode: add <b>API_FOOTBALL_KEY</b> to your server environment for live fixtures (see README).");
    if (s.nuance.startsWith("not")) notes.push("Talk with AI needs <b>NUANCE_API_KEY</b> in your server environment.");
    if (notes.length) { $("#banner").innerHTML = notes.join(" "); $("#banner").hidden = false; }
  } catch { $("#source-pill").textContent = "Server unreachable"; }
}

function fixtureWhen(f) {
  const st = f.fixture.status;
  if (["1H", "2H", "HT", "ET", "P", "LIVE"].includes(st.short))
    return `<span class="live">● ${st.elapsed ?? ""}'</span>`;
  if (st.short === "FT") return "Full time";
  return new Date(f.fixture.date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderFixtures() {
  const q = $("#filter").value.trim().toLowerCase();
  const list = state.fixtures.filter((f) => !q ||
    `${f.teams.home.name} ${f.teams.away.name} ${f.league.name} ${f.league.country}`.toLowerCase().includes(q));
  if (!list.length) { $("#fixture-list").innerHTML = '<p class="muted">No fixtures match. Try another day or clear the filter.</p>'; return; }
  let html = "", league = "";
  for (const f of list) {
    const lg = `${f.league.country} · ${f.league.name}`;
    if (lg !== league) { league = lg; html += `<div class="league-name">${esc(lg)}</div>`; }
    const score = f.goals.home != null ? `${f.goals.home} – ${f.goals.away}` : "";
    html += `<button class="fixture ${state.selected?.fixture.id === f.fixture.id ? "selected" : ""}" data-id="${f.fixture.id}">
      <span class="when">${fixtureWhen(f)}</span>
      <span class="teams"><span>${esc(f.teams.home.name)}</span><span>${esc(f.teams.away.name)}</span></span>
      <span class="score">${score}</span></button>`;
  }
  $("#fixture-list").innerHTML = html;
  document.querySelectorAll(".fixture").forEach((el) =>
    el.addEventListener("click", () => selectFixture(state.fixtures.find((f) => f.fixture.id == el.dataset.id))));
}

async function loadFixtures() {
  $("#refresh").disabled = true;
  try {
    const date = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
    const data = await getJson(`/api/fixtures?date=${date}`);
    state.fixtures = (data.response || []).sort((a, b) => new Date(a.fixture.date) - new Date(b.fixture.date));
    $("#stat-fixtures").textContent = state.fixtures.length;
    $("#stat-live").textContent = state.fixtures.filter((f) => ["1H", "2H", "HT", "ET", "P"].includes(f.fixture.status.short)).length;
    $("#stat-leagues").textContent = new Set(state.fixtures.map((f) => f.league.id + f.league.name)).size;
    if (data.budgetLeft != null) $("#stat-budget").textContent = data.budgetLeft;
    renderFixtures();
    if (!state.selected && state.fixtures.length) selectFixture(state.fixtures[0]);
  } catch (e) {
    $("#fixture-list").innerHTML = `<p class="muted">Couldn't load fixtures: ${esc(e.message)}</p>`;
  } finally { $("#refresh").disabled = false; }
}

async function selectFixture(f) {
  if (!f) return;
  state.selected = f; renderFixtures();
  $("#hero-league").textContent = `${f.league.country} · ${f.league.name}`;
  $("#hero-title").textContent = `${f.teams.home.name} vs ${f.teams.away.name}`;
  $("#hero-meta").textContent = `${new Date(f.fixture.date).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })} · ${fixtureWhen(f).replace(/<[^>]+>/g, "")} · Loading prediction…`;
  $("#team-news").innerHTML = '<p class="muted">Loading form, injuries and head-to-head…</p>';
  const hf = state.standingsForm[f.teams.home.id] || "", af = state.standingsForm[f.teams.away.id] || "";
  try {
    const d = await getJson(`/api/match?id=${f.fixture.id}&home=${f.teams.home.id}&away=${f.teams.away.id}&hf=${hf}&af=${af}`);
    if (state.selected.fixture.id !== f.fixture.id) return; // user picked another match meanwhile
    state.detail = d; state.prediction = d.prediction;
    const p = d.prediction;
    $("#prob").hidden = false;
    $("#prob-home-name").textContent = f.teams.home.name; $("#prob-away-name").textContent = f.teams.away.name;
    for (const k of ["home", "draw", "away"]) { $(`#bar-${k}`).style.width = p[k] + "%"; $(`#prob-${k}`).textContent = p[k] + "%"; }
    $("#advice").textContent = [p.advice, `Source: ${p.source}. An estimate, never certain.`].filter(Boolean).join(" · ");
    $("#hero-meta").textContent = `${new Date(f.fixture.date).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })} · Immediate AI prediction below.`;
    if (d.budgetLeft != null) $("#stat-budget").textContent = d.budgetLeft;
    renderTeamNews(f, d, hf, af);
  } catch (e) {
    $("#team-news").innerHTML = `<p class="muted">Couldn't load match detail: ${esc(e.message)}</p>`;
  }
}

function renderTeamNews(f, d, hf, af) {
  const inj = (d.injuries || []).slice(0, 8).map((i) =>
    `<div class="news-row"><b>${esc(i.team?.name || "")}</b> — ${esc(i.player?.name || "Player")} (${esc(i.player?.reason || i.player?.type || "unavailable")})</div>`).join("");
  const h2h = (d.h2h || []).slice(0, 5).map((m) =>
    `<div class="news-row">${esc(m.teams.home.name)} <b>${m.goals.home ?? "–"}–${m.goals.away ?? "–"}</b> ${esc(m.teams.away.name)}
     <span class="muted">· ${new Date(m.fixture.date).toLocaleDateString()}</span></div>`).join("");
  $("#team-news").innerHTML = `
    <div class="news-row"><b>${esc(f.teams.home.name)}</b> form ${formHtml(hf)}</div>
    <div class="news-row"><b>${esc(f.teams.away.name)}</b> form ${formHtml(af)}</div>
    <div class="news-row"><b>Injuries &amp; suspensions</b>${inj || '<div class="muted">None reported for this fixture.</div>'}</div>
    <div class="news-row"><b>Head-to-head (recent)</b>${h2h || '<div class="muted">No recent meetings returned.</div>'}</div>`;
}

async function loadStandings() {
  const league = $("#league-select").value;
  const now = new Date(); const season = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  $("#table-wrap").innerHTML = '<p class="muted">Loading table…</p>';
  try {
    const d = await getJson(`/api/standings?league=${league}&season=${season}`);
    const rows = d.response?.[0]?.league?.standings?.[0] || [];
    rows.forEach((r) => { state.standingsForm[r.team.id] = r.form || ""; });
    if (!rows.length) { $("#table-wrap").innerHTML = '<p class="muted">No standings returned for this league/season (the Free API plan may limit seasons).</p>'; return; }
    $("#table-wrap").innerHTML = `<table><thead><tr><th>#</th><th>Team</th><th class="num">P</th><th class="num">GD</th><th class="num">Pts</th><th>Form</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r.rank}</td><td>${esc(r.team.name)}</td><td class="num">${r.all.played}</td>
      <td class="num">${r.goalsDiff}</td><td class="num"><b>${r.points}</b></td><td>${formHtml(r.form)}</td></tr>`).join("")}</tbody></table>`;
    if (d.budgetLeft != null) $("#stat-budget").textContent = d.budgetLeft;
  } catch (e) { $("#table-wrap").innerHTML = `<p class="muted">Couldn't load standings: ${esc(e.message)}</p>`; }
}

// ---- Nuance Labs face-to-face conversation --------------------------------
let conversation = null, muted = false, cameraOn = true;
const talkStatus = (t) => { $("#talk-status").textContent = t; };

function matchContext() {
  const f = state.selected, p = state.prediction;
  if (!f) return "";
  const inj = (state.detail?.injuries || []).slice(0, 6)
    .map((i) => `${i.player?.name} (${i.team?.name})`).join(", ");
  return `${f.teams.home.name} vs ${f.teams.away.name}, ${f.league.name}, ` +
    `${new Date(f.fixture.date).toLocaleString()}.` +
    (p ? ` Prediction: ${f.teams.home.name} ${p.home}%, draw ${p.draw}%, ${f.teams.away.name} ${p.away}% (${p.source}).` : "") +
    (inj ? ` Reported absences: ${inj}.` : "");
}

async function startTalk() {
  if (!window.isSecureContext) {
    talkStatus("Camera and microphone need a secure page: open this site over HTTPS (or localhost), then press Start.");
    return;
  }
  $("#talk-start").disabled = true; talkStatus("Connecting… allow camera and microphone when your browser asks.");
  try {
    const { createNuanceConversation } = await import("@nuancelabs/js-sdk");
    conversation = createNuanceConversation({
      token: async () => {
        const r = await fetch("/api/nuance-token", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ persona: $("#persona").value, context: matchContext() }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || "Could not get a session token");
        return data.token;
      },
    });
    conversation.onChange((event) => {
      if (event.type === "tracks-changed") {
        conversation.avatar.videoTrack?.attach($("#avatar-video"));
        conversation.avatar.audioTrack?.attach($("#avatar-audio"));
        $("#avatar-placeholder").style.display = "none";
      }
      if (event.type === "camera-changed" || event.type === "microphone-changed") {
        const track = conversation.user?.videoTrack;
        if (track) { track.attach($("#self-view")); $("#self-view").hidden = false; }
      }
      if (event.type === "avatar-preparing") talkStatus("Your analyst is getting ready — this can take up to half a minute…");
      if (event.type === "avatar-presented") {
        talkStatus("Connected — say hello and share your thoughts on the match.");
        conversation.sendInterfaceEvent({ type: "response.create",
          response: { instructions: "Greet the user warmly, mention the selected match and your prediction briefly, then invite their thoughts." } });
      }
      if (event.type === "media-failed") talkStatus("Microphone couldn't be opened. Check browser site settings for microphone = Allow, then tap Mute/Unmute or restart.");
      if (event.type === "session-ended") endTalkUi(`Conversation ended (${event.reason || "done"}). Press Start to talk again.`);
      if (event.type === "state-changed" && event.state === "failed") endTalkUi("Connection failed. Check camera/mic permission and try again.");
    });
    conversation.onInterfaceEvent((event) => {
      if (event.type === "session.output_transcript.delta") $("#transcript").textContent += String(event.delta);
    });
    await conversation.connect();
    $("#talk-start").hidden = true; $("#talk-end").hidden = false;
    $("#talk-mute").hidden = false; $("#talk-camera").hidden = false;
  } catch (e) {
    talkStatus(`Couldn't start: ${e.message}. If permission was blocked, set Camera and Microphone to Allow in your browser's site settings and reload.`);
    $("#talk-start").disabled = false;
  }
}
function endTalkUi(msg) {
  conversation = null; muted = false; cameraOn = true;
  $("#talk-start").hidden = false; $("#talk-start").disabled = false;
  $("#talk-end").hidden = $("#talk-mute").hidden = $("#talk-camera").hidden = true;
  $("#self-view").hidden = true; $("#avatar-placeholder").style.display = "";
  if (msg) talkStatus(msg);
}
$("#talk-start").addEventListener("click", startTalk);
$("#talk-end").addEventListener("click", async () => { try { await conversation?.disconnect(); } catch {} endTalkUi("Hung up. Press Start to talk again."); });
$("#talk-mute").addEventListener("click", async () => {
  muted = !muted;
  try { muted ? await conversation?.user?.muteAudio?.() : await conversation?.user?.unmuteAudio?.(); } catch {}
  $("#talk-mute").textContent = muted ? "Unmute" : "Mute";
});
$("#talk-camera").addEventListener("click", async () => {
  cameraOn = !cameraOn;
  try { cameraOn ? await conversation?.user?.enableVideo?.() : await conversation?.user?.disableVideo?.(); } catch {}
  $("#self-view").hidden = !cameraOn;
  $("#talk-camera").textContent = cameraOn ? "Camera off" : "Camera on";
});
const goTalk = () => { $("#avatar-space").scrollIntoView({ behavior: "smooth", block: "center" }); };
$("#fab").addEventListener("click", goTalk);
$("#hero-talk").addEventListener("click", goTalk);
$("#rail-talk").addEventListener("click", goTalk);
$("#refresh").addEventListener("click", loadFixtures);
$("#filter").addEventListener("input", renderFixtures);
$("#league-select").addEventListener("change", loadStandings);

loadStatus(); loadStandings(); loadFixtures();
setInterval(loadFixtures, 5 * 60_000); // gentle live refresh; server cache protects the daily budget
