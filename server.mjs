// Football Analysis & AI Prediction — self-hosted server (Node 20+, zero dependencies)
// Secrets come ONLY from environment variables and never reach the browser:
//   API_FOOTBALL_KEY  (api-football.com / api-sports.io key)
//   NUANCE_API_KEY    (Nuance Labs key, starts with nk_)
// Run locally:  node --env-file=.env server.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";

const ROOT = fileURLToPath(new URL("./public/", import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const FOOTBALL_KEY = process.env.API_FOOTBALL_KEY || "";
const NUANCE_KEY = process.env.NUANCE_API_KEY || "";
const FOOTBALL_API = "https://v3.football.api-sports.io";
const NUANCE_API = "https://api.nuancelabs.ai";
const DAILY_BUDGET = Number(process.env.API_FOOTBALL_DAILY_BUDGET || 90); // Free plan = 100/day
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || ""; // optional: set on the host to password-protect the whole site

// ---- optional password + per-visitor rate limits --------------------------
// Anyone with the public link spends YOUR API-Football quota and Nuance
// credits, so: set DASHBOARD_PASSWORD in the host's environment variables to
// require a password (any username, that password), and these rate limits
// stop one visitor/script draining the quota even without a password.
function passwordOk(req) {
  if (!DASHBOARD_PASSWORD) return true;
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Basic ")) return false;
  const decoded = Buffer.from(auth.slice(6), "base64").toString();
  const given = decoded.slice(decoded.indexOf(":") + 1);
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(DASHBOARD_PASSWORD).digest();
  return timingSafeEqual(a, b);
}
const hits = new Map(); // "bucket:ip" -> [timestamps]
function rateLimited(req, bucket, limit, windowMs) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();
  const key = `${bucket}:${ip}`, now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now); hits.set(key, recent);
  if (hits.size > 5000) hits.clear(); // crude memory guard
  return recent.length > limit;
}
const HOUR = 3600_000;

// ---- tiny cache + daily budget guard -------------------------------------
const cache = new Map(); // key -> { at, ttl, data }
let budget = { day: new Date().toISOString().slice(0, 10), used: 0 };
function budgetLeft() {
  const today = new Date().toISOString().slice(0, 10);
  if (budget.day !== today) budget = { day: today, used: 0 };
  return DAILY_BUDGET - budget.used;
}
async function football(path, params = {}, ttlMs = 30 * 60_000) {
  if (!FOOTBALL_KEY) throw Object.assign(new Error("no-key"), { code: "NO_KEY" });
  const qs = new URLSearchParams(params).toString();
  const key = `${path}?${qs}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return { data: hit.data, cached: true };
  if (budgetLeft() <= 0) {
    if (hit) return { data: hit.data, cached: true, stale: true };
    throw Object.assign(new Error("daily API-Football budget reached"), { code: "BUDGET" });
  }
  budget.used += 1;
  const res = await fetch(`${FOOTBALL_API}/${path}${qs ? "?" + qs : ""}`, {
    headers: { "x-apisports-key": FOOTBALL_KEY, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  const errs = data.errors && Object.keys(data.errors).length ? data.errors : null;
  if (!res.ok || errs) {
    if (hit) return { data: hit.data, cached: true, stale: true };
    throw new Error(`API-Football ${res.status}: ${JSON.stringify(errs || data).slice(0, 300)}`);
  }
  cache.set(key, { at: Date.now(), ttl: ttlMs, data });
  return { data, cached: false };
}

// ---- demo data (only when no API key: clearly labelled in the UI) --------
const demoTeam = (id, name) => ({ id, name, logo: "" });
function demoFixtures() {
  const today = new Date(); const at = (h) => new Date(today.setHours(h, 0, 0, 0)).toISOString();
  const mk = (id, league, home, away, h, status = "NS", gh = null, ga = null) => ({
    fixture: { id, date: at(h), status: { short: status, elapsed: status === "1H" ? 34 : null } },
    league: { id: 0, name: league, country: "Demo", season: today.getFullYear(), logo: "" },
    teams: { home: demoTeam(id * 2, home), away: demoTeam(id * 2 + 1, away) },
    goals: { home: gh, away: ga },
  });
  return [
    mk(1, "Demo Premier League", "Harbour City", "Northbridge United", 17, "1H", 1, 0),
    mk(2, "Demo Premier League", "Eastvale Rovers", "Kingsway Athletic", 20),
    mk(3, "Demo La Liga", "Real Costa", "Atlético Puerto", 21),
    mk(4, "Demo Serie A", "Milano Verde", "Roma Capitale", 19),
    mk(5, "Demo Bundesliga", "Berlin Adler", "München Blau", 18),
  ];
}
const demoStandings = () => [{ league: { standings: [[
  ["Harbour City", 18, 13, 3, 2, 42, "WWWDW"], ["Northbridge United", 18, 11, 4, 3, 37, "WDWLW"],
  ["Eastvale Rovers", 18, 9, 5, 4, 32, "DWWLD"], ["Kingsway Athletic", 18, 7, 6, 5, 27, "LDDWL"],
].map(([name, played, win, draw, lose, points, form], i) => ({
  rank: i + 1, team: demoTeam(i + 1, name), points, form,
  all: { played, win, draw, lose, goals: { for: 30 - i * 4, against: 14 + i * 3 } },
  goalsDiff: 16 - i * 7,
}))] } }];

// ---- prediction heuristic (used when API prediction is unavailable) ------
function heuristicPrediction(homeForm = "", awayForm = "") {
  const score = (f) => [...f].reduce((s, c) => s + (c === "W" ? 3 : c === "D" ? 1 : 0), 0);
  const h = score(homeForm) + 4; // home advantage
  const a = score(awayForm);
  const total = h + a + 6;
  const home = Math.round((h / total) * 100), away = Math.round((a / total) * 100);
  return { home, draw: Math.max(5, 100 - home - away), away, source: "form heuristic" };
}

// ---- API routes -----------------------------------------------------------
function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 64_000) throw new Error("body too large"); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

async function api(req, res, url) {
  if (url.pathname === "/api/status") {
    return json(res, 200, {
      football: FOOTBALL_KEY ? "connected" : "demo (no API_FOOTBALL_KEY set)",
      nuance: NUANCE_KEY ? "connected" : "not configured (no NUANCE_API_KEY set)",
      budgetLeft: FOOTBALL_KEY ? budgetLeft() : null, dailyBudget: DAILY_BUDGET,
    });
  }
  if (url.pathname === "/api/fixtures") {
    if (rateLimited(req, "fixtures", 120, HOUR)) return json(res, 429, { error: "Too many requests — please wait a bit and try again." });
    const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
    // Only near-today dates: stops quota being burned scanning other days.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Math.abs(Date.parse(date) - Date.now()) > 3 * 86400_000)
      return json(res, 400, { error: "Fixtures are available for today only." });
    if (!FOOTBALL_KEY) return json(res, 200, { demo: true, response: demoFixtures() });
    try {
      const { data, cached, stale } = await football("fixtures", { date }, 15 * 60_000);
      return json(res, 200, { demo: false, cached, stale: !!stale, budgetLeft: budgetLeft(), response: data.response || [] });
    } catch (e) { return json(res, 502, { error: e.message }); }
  }
  if (url.pathname === "/api/standings") {
    if (rateLimited(req, "standings", 120, HOUR)) return json(res, 429, { error: "Too many requests — please wait a bit and try again." });
    const league = url.searchParams.get("league") || "39";
    const season = url.searchParams.get("season") || String(new Date().getFullYear());
    if (!["39", "140", "135", "78", "61", "2"].includes(league) ||
        ![String(new Date().getFullYear()), String(new Date().getFullYear() - 1)].includes(season))
      return json(res, 400, { error: "That league/season is not available on this dashboard." });
    if (!FOOTBALL_KEY) return json(res, 200, { demo: true, response: demoStandings() });
    try {
      const { data, cached } = await football("standings", { league, season }, 6 * 3600_000);
      return json(res, 200, { demo: false, cached, budgetLeft: budgetLeft(), response: data.response || [] });
    } catch (e) { return json(res, 502, { error: e.message }); }
  }
  if (url.pathname === "/api/match") { // prediction + h2h + injuries for one fixture
    if (rateLimited(req, "match", 90, HOUR)) return json(res, 429, { error: "Too many match lookups — please wait a bit and try again." });
    const id = url.searchParams.get("id"), home = url.searchParams.get("home"), away = url.searchParams.get("away");
    if (![id, home, away].every((v) => /^\d{1,10}$/.test(v || "")))
      return json(res, 400, { error: "Pick a match from today's fixtures." });
    if (!FOOTBALL_KEY) return json(res, 200, { demo: true, prediction: heuristicPrediction("WWWDW", "WDWLW"), h2h: [], injuries: [] });
    const out = { demo: false, prediction: null, h2h: [], injuries: [], budgetLeft: budgetLeft() };
    try {
      const p = await football("predictions", { fixture: id }, 6 * 3600_000);
      const pr = p.data.response?.[0]?.predictions;
      if (pr?.percent) out.prediction = {
        home: parseInt(pr.percent.home), draw: parseInt(pr.percent.draw), away: parseInt(pr.percent.away),
        advice: pr.advice || "", winner: pr.winner?.name || "", source: "API-Football prediction",
      };
    } catch { /* fall through to heuristic below */ }
    if (!out.prediction) out.prediction = heuristicPrediction(url.searchParams.get("hf") || "", url.searchParams.get("af") || "");
    try { out.h2h = (await football("fixtures/headtohead", { h2h: `${home}-${away}`, last: 5 }, 24 * 3600_000)).data.response || []; } catch {}
    try { out.injuries = (await football("injuries", { fixture: id }, 6 * 3600_000)).data.response || []; } catch {}
    out.budgetLeft = budgetLeft();
    return json(res, 200, out);
  }
  if (url.pathname === "/api/nuance-token" && req.method === "POST") {
    // Each token starts a paid Nuance conversation on your key: cap per visitor.
    if (rateLimited(req, "nuance", 6, HOUR)) return json(res, 429, { error: "Talk with AI limit reached for now (6 conversations per hour per visitor). Please try again later." });
    if (!NUANCE_KEY) return json(res, 503, { error: "NUANCE_API_KEY is not set on the server. Add it to your host's environment variables (see README)." });
    const { persona = "sam", context = "" } = await readBody(req).catch(() => ({}));
    const personaId = ["sam", "sonia", "mira"].includes(persona) ? persona : "sam";
    const name = personaId[0].toUpperCase() + personaId.slice(1);
    const systemPrompt =
      `You are ${name}, a warm, sharp football analyst on a live face-to-face video call. ` +
      `You can see and hear the user. Greet them, give the prediction for the selected match in plain language, ` +
      `invite them to share their own thoughts, and discuss form, injuries and head-to-head. ` +
      `Never claim a prediction is certain; it is an informed estimate, not betting advice. Keep answers conversational and fairly short. ` +
      (context ? `Selected match context: ${String(context).slice(0, 2000)}` : "No match is selected yet; ask which match they want to discuss.");
    try {
      const r = await fetch(`${NUANCE_API}/session-tokens`, {
        method: "POST",
        headers: { Authorization: `Bearer ${NUANCE_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ end_user_id: "dashboard-user", personality: { persona_id: personaId, system_prompt: systemPrompt } }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.token) return json(res, 502, { error: `Nuance answered ${r.status}. Check NUANCE_API_KEY and account status.` });
      return json(res, 200, { token: data.token }); // short-lived, single-use; key stays server-side
    } catch (e) { return json(res, 502, { error: `Could not reach Nuance Labs: ${e.message}` }); }
  }
  return json(res, 404, { error: "not found" });
}

// ---- static files ----------------------------------------------------------
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (!passwordOk(req)) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Football Dashboard"', "Content-Type": "text/plain" });
    return res.end("Password required");
  }
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    const path = url.pathname === "/" ? "/index.html" : normalize(url.pathname);
    if (path.includes("..")) { res.writeHead(403).end(); return; }
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" }).end(body);
  } catch { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); }
}).listen(PORT, () => {
  console.log(`Football dashboard: http://localhost:${PORT}`);
  console.log(`API-Football: ${FOOTBALL_KEY ? "key set" : "NO KEY — demo fixtures"} | Nuance: ${NUANCE_KEY ? "key set" : "NO KEY — Talk with AI disabled"}`);
});
