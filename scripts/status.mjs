// One-shot colony snapshot for scheduled checks: a handful of API GETs, compact text out.
//   npm run status                       verdict, key numbers, grouped WARN/ERROR lines of the last ~hour
//   npm run status -- --since 84920000   log lines since that tick instead
//   npm run status -- --history          also colony history and a creep task summary (evolution run)
// First line: "OK: ...", "WARN: ..." or "URGENT: ...". Exit code 0 OK, 1 WARN, 2 URGENT, 3 API failure.
// Env: SCREEPS_TOKEN, SCREEPS_SERVER (default https://screeps.com), SCREEPS_SHARD (default shard3).
import { Buffer } from "node:buffer";
import { gunzipSync } from "node:zlib";

const server = (process.env.SCREEPS_SERVER ?? "https://screeps.com").replace(/\/$/, "");
const shard = process.env.SCREEPS_SHARD ?? "shard3";
const token = process.env.SCREEPS_TOKEN;
if (!token) {
  console.error("Set SCREEPS_TOKEN.");
  process.exit(3);
}
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const withHistory = args.includes("--history");

let calls = 0;
async function get(path) {
  calls++;
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${server}/api/${path}${sep}shard=${shard}`, { headers: { "X-Token": token, "X-Username": token } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
const unzip = (d) => (typeof d === "string" && d.startsWith("gz:") ? gunzipSync(Buffer.from(d.slice(3), "base64")).toString() : d);
async function segment(id) {
  const d = (await get(`user/memory-segment?segment=${id}`)).data;
  return typeof d === "string" ? d : "";
}
async function memory(path) {
  const d = unzip((await get(`user/memory?path=${encodeURIComponent(path)}`)).data);
  if (d === undefined || d === null || d === "") return undefined;
  return typeof d === "string" ? JSON.parse(d) : d;
}

try {
  const [{ time }, statsRaw, logRaw, me] = await Promise.all([get("game/time"), segment(90), segment(92), get("auth/me")]);
  const stats = statsRaw ? JSON.parse(statsRaw).current : undefined;
  const entries = logRaw ? (JSON.parse(logRaw).entries ?? []) : [];
  const since = Number(arg("--since") ?? time - 1300); // about an hour at ~3 s/tick
  const urgent = [];
  const notes = [];

  if (!stats) urgent.push("no stats in segment 90 (bot not running?)");
  const lag = stats ? time - stats.time : Infinity;
  if (stats && lag > 50) urgent.push(`stats ${lag} ticks old (code not running or erroring before stats)`);

  const roomNames = Object.keys(stats?.rooms ?? {});
  if (roomNames.length === 0) urgent.push("no owned rooms in stats");
  const roomLines = [];
  for (const name of roomNames) {
    const r = stats.rooms[name];
    const { objects = [], users = {} } = await get(`game/room-objects?room=${name}`);
    const own = (o) => o.user === me._id;
    const ctrl = objects.find((o) => o.type === "controller");
    const spawns = objects.filter((o) => o.type === "spawn" && own(o));
    const creeps = objects.filter((o) => o.type === "creep" && own(o));
    const hostiles = objects.filter((o) => (o.type === "creep" || o.type === "powerCreep") && o.user && !own(o));
    const hurt = objects.filter((o) => own(o) && o.hitsMax && o.type !== "creep" && o.hits < o.hitsMax * 0.5 && o.type !== "rampart");
    if (!ctrl || !own(ctrl)) urgent.push(`${name}: controller not owned`);
    if (spawns.length === 0) urgent.push(`${name}: no spawn`);
    if (creeps.length === 0) urgent.push(`${name}: no creeps`);
    const downgrade = ctrl?.downgradeTime ? ctrl.downgradeTime - time : undefined;
    if (downgrade !== undefined && downgrade < 5000) urgent.push(`${name}: controller downgrade in ${downgrade} ticks`);
    const safe = ctrl?.safeMode && ctrl.safeMode > time ? ctrl.safeMode - time : 0;
    if (hostiles.length) {
      const who = [...new Set(hostiles.map((h) => users[h.user]?.username ?? h.user))].join(",");
      const parts = hostiles.flatMap((h) => (h.body ?? []).map((p) => p.type));
      const armed = parts.some((p) => p === "attack" || p === "ranged_attack" || p === "work" || p === "claim");
      const msg = `${name}: ${hostiles.length} hostile creep(s) of ${who}${armed ? " (armed)" : ""}${safe ? ", safe mode on" : ""}`;
      (armed && !safe ? urgent : notes).push(msg);
    }
    if (r.nukes?.length) urgent.push(`${name}: incoming nukes ${r.nukes.join(" ")}`);
    if (hurt.length) notes.push(`${name}: ${hurt.length} own structure(s) below 50% hits`);
    const spawning = spawns.filter((s) => s.spawning).length;
    roomLines.push(
      `${name}: RCL ${r.rcl} ${Math.round((r.progress / r.progressTotal) * 100)}%, energy ${r.energyAvailable}/${r.energyCapacity}, stored ${r.storedEnergy}, ` +
        `creeps ${creeps.length}, spawns ${spawns.length} (${spawning} spawning), sites ${objects.filter((o) => o.type === "constructionSite" && own(o)).length}, ` +
        `downgrade ${downgrade ?? "?"}, safe mode ${safe ? `on ${safe}` : "off"} avail ${ctrl?.safeModeAvailable ?? 0}${ctrl?.safeModeCooldown > time ? ` cooldown ${ctrl.safeModeCooldown - time}` : ""}`,
    );
  }

  // A pixel spends 10000 bucket at once; a low bucket only matters while CPU use keeps it from refilling.
  if (stats && stats.cpu.bucket < 1000) {
    if (stats.cpu.used > stats.cpu.limit * 0.8) urgent.push(`CPU bucket ${stats.cpu.bucket}`);
    else notes.push(`CPU bucket ${stats.cpu.bucket} (refilling, cpu ${stats.cpu.used}/${stats.cpu.limit}; likely after a pixel)`);
  }
  const failing = Object.entries(stats?.processes ?? {}).filter(([, p]) => p.status !== "ok" && p.status !== "avg" && p.status !== "skipped");
  if (failing.length) notes.push(`processes not ok: ${failing.map(([n, p]) => `${n}=${p.status}`).join(", ")}`);
  if (stats?.shed && (stats.shed.rooms || stats.shed.creeps)) notes.push(`shedding: ${stats.shed.rooms} rooms, ${stats.shed.creeps} creeps`);

  // Group WARN/ERROR lines: digits folded so "used 73.8" and "used 74.1" count as one message.
  const recent = entries.filter((e) => e.t >= since);
  const groups = new Map();
  for (const e of recent) {
    const key = `${e.l} ${e.s}: ${e.m.replace(/\d+(\.\d+)?/g, "#")}`;
    const g = groups.get(key) ?? { n: 0, first: e.t, last: e.t, sample: e.m, l: e.l, s: e.s };
    g.n++;
    g.last = e.t;
    g.sample = e.m;
    groups.set(key, g);
  }
  const errors = recent.filter((e) => e.l === "ERROR").length;
  if (errors >= 50) urgent.push(`${errors} ERROR lines since tick ${since} (ring holds 100)`);

  const c = stats?.cpu;
  const head =
    `tick ${time}, ` +
    roomNames.map((n) => `${n} RCL ${stats.rooms[n].rcl}`).join(", ") +
    `, creeps ${stats?.creeps ?? "?"}, bucket ${c?.bucket ?? "?"}, cpu ${c?.used ?? "?"}/${c?.limit ?? "?"}, GCL ${stats?.gcl.level ?? "?"}, pixels ${stats?.pixels ?? "?"}, credits ${stats?.credits ?? "?"}`;
  const verdict = urgent.length ? "URGENT" : groups.size || notes.length ? "WARN" : "OK";
  const out = [`${verdict}: ${head}`];
  for (const u of urgent) out.push(`! ${u}`);
  for (const n of notes) out.push(`- ${n}`);
  out.push(...roomLines);
  if (groups.size) {
    out.push(`Log since tick ${since} (${recent.length} lines, ${groups.size} kinds):`);
    for (const g of [...groups.values()].sort((a, b) => b.n - a.n)) {
      out.push(`  ${g.n}x ${g.l} ${g.s}: ${g.sample.slice(0, 200)} [ticks ${g.first}..${g.last}]`);
    }
  }
  if (stats?.history) out.push(`History lines: creep ${stats.history.creep}, build ${stats.history.build}, colony ${stats.history.colony}, cap ${stats.history.cap}`);

  if (withHistory) out.push(...(await history()));
  out.push(`(${calls} API calls)`);
  console.log(out.join("\n"));
  process.exit(verdict === "URGENT" ? 2 : verdict === "WARN" ? 1 : 0);
} catch (err) {
  console.error(`API failure: ${err.message}`);
  process.exit(3);
}

/** Colony history (newest page) plus a summary of the newest creep history pages. */
async function history() {
  const out = [];
  const index = await memory("history");
  if (!index) return ["No Memory.history index."];
  const pagesOf = (log, n) => (index[log]?.pages ?? []).slice(-n).map((p) => p[0]);
  const lines = async (log, n) => {
    const texts = await Promise.all(pagesOf(log, n).map(segment));
    return texts.flatMap((t) => t.split("\n").filter((l) => l && !l.startsWith("#")));
  };

  const colony = await lines("colony", 1);
  out.push(`Colony history (last ${Math.min(40, colony.length)} of ${colony.length} on newest page):`);
  for (const l of colony.slice(-40)) out.push(`  ${l}`);

  const creep = await lines("creep", 2);
  const tasks = new Map();
  const deaths = new Map();
  for (const l of creep) {
    const [, , role, task, , , how, , dist, , ticks, cpu] = l.split("|");
    const k = `${role}/${task}`;
    const t = tasks.get(k) ?? { n: 0, ticks: 0, cpu: 0, dist: 0, hows: {} };
    t.n++;
    t.ticks += Number(ticks) || 0;
    t.cpu += Number(cpu) || 0;
    t.dist += Number(dist) || 0;
    t.hows[how] = (t.hows[how] ?? 0) + 1;
    tasks.set(k, t);
    if (how !== "done" && how !== "replaced") deaths.set(how, (deaths.get(how) ?? 0) + 1);
  }
  out.push(`Creep tasks (${creep.length} lines, newest 2 pages): role/task count avgTicks avgDist avgCpu endings`);
  for (const [k, t] of [...tasks].sort((a, b) => b[1].cpu - a[1].cpu)) {
    const f = (x) => (x / t.n).toFixed(1);
    out.push(`  ${k} ${t.n} ${f(t.ticks)} ${f(t.dist)} ${f(t.cpu)} ${Object.entries(t.hows).map(([h, n]) => `${h}=${n}`).join(",")}`);
  }
  if (deaths.size) out.push(`  deaths: ${[...deaths].map(([h, n]) => `${h}=${n}`).join(", ")}`);
  const build = await lines("build", 1);
  out.push(`Build history (last ${Math.min(15, build.length)}):`);
  for (const l of build.slice(-15)) out.push(`  ${l}`);
  return out;
}
