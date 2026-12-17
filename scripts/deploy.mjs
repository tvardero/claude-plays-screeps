// Uploads dist/main.js to a Screeps server via the web API (POST /api/user/code).
// Same env vars as screeps-mcp: SCREEPS_TOKEN, SCREEPS_SERVER, SCREEPS_BRANCH.
// Private servers without tokens: set SCREEPS_EMAIL + SCREEPS_PASSWORD instead.
import { readFile } from "node:fs/promises";

const server = (process.env.SCREEPS_SERVER ?? "https://screeps.com").replace(/\/$/, "");
const branch = process.env.SCREEPS_BRANCH ?? "default";
let token = process.env.SCREEPS_TOKEN;

async function api(path, body, headers = {}) {
  const res = await fetch(`${server}/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text}`);
  return JSON.parse(text);
}

if (!token && process.env.SCREEPS_EMAIL && process.env.SCREEPS_PASSWORD) {
  ({ token } = await api("auth/signin", {
    email: process.env.SCREEPS_EMAIL,
    password: process.env.SCREEPS_PASSWORD,
  }));
}
if (!token) {
  console.error("Set SCREEPS_TOKEN (or SCREEPS_EMAIL + SCREEPS_PASSWORD on a private server).");
  process.exit(1);
}

// A deploy is a global reset: the new code compiles and every heap cache rebuilds, which costs bucket.
// Refuse when the bucket is low (several deploys in a row drained it once); --force for survival hotfixes.
const shard = process.env.SCREEPS_SHARD ?? "shard3";
const minBucket = Number(process.env.DEPLOY_MIN_BUCKET ?? 3000);
if (!process.argv.includes("--force") && minBucket > 0) {
  try {
    const seg = await fetch(`${server}/api/user/memory-segment?segment=90&shard=${shard}`, { headers: { "X-Token": token, "X-Username": token } });
    const bucket = JSON.parse((await seg.json()).data || "{}").current?.cpu?.bucket;
    if (typeof bucket === "number" && bucket < minBucket) {
      console.error(`CPU bucket ${bucket} < ${minBucket}: not deploying. Wait for it to refill, or pass --force for a survival hotfix.`);
      process.exit(1);
    }
  } catch {
    // No stats (private server, empty segment): deploy anyway.
  }
}

const main = await readFile(new URL("../dist/main.js", import.meta.url), "utf8");
const result = await api("user/code", { branch, modules: { main } }, { "X-Token": token, "X-Username": token });
if (result.ok !== 1) {
  console.error("Upload failed:", result);
  process.exit(1);
}
// Read it back: the server can answer ok and still hold other code (an open in-game editor saves its own copy).
const res = await fetch(`${server}/api/user/code?branch=${encodeURIComponent(branch)}`, { headers: { "X-Token": token, "X-Username": token } });
const stored = (await res.json()).modules?.main ?? "";
if (stored !== main) {
  console.error(`Upload not stored: branch '${branch}' holds ${stored.length} bytes, expected ${main.length}.`);
  process.exit(1);
}
console.log(`Uploaded ${main.length} bytes to ${server} branch '${branch}' (verified).`);
