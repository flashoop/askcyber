// server.ts — Hono API (UI, 2 logos + 3 API routes) + readonly hot-reload + per-IP rate limit + query embed cache.
import { Hono } from "hono";
import { z } from "zod";
import { statSync } from "node:fs";
import { Database } from "bun:sqlite";
import { loadConfig, DOMAINS, type Config } from "./clean.ts";
import { openDb, search, getCard, stats, makeEmbedder, type Embedder } from "./db.ts";

export interface ServerOpts { config?: Config; embedder?: Embedder | null; readonly?: boolean; dbPath?: string; port?: number; }

const SearchBody = z.object({
  query: z.string().min(1).max(300),
  phase: z.string().max(20).optional(),
  domain: z.enum(DOMAINS).optional(),
  topK: z.number().int().min(1).max(15).optional(),
});

export function startServer(opts: ServerOpts = {}) {
  const config = opts.config ?? loadConfig();
  const readonly = opts.readonly ?? process.env.READONLY === "1";
  const dbPath = opts.dbPath ?? (readonly ? config.publish.publicDbPath : config.dataDir + "/kb.sqlite");
  const uiPath = new URL("./ui.html", import.meta.url).pathname;

  let db: Database = openDb(dbPath, config, { readonly });
  let lastIno = readonly ? statSync(dbPath).ino : 0; // hot-reload only tracks the published file
  let lastCheck = Date.now();
  const currentDb = (): Database => {
    if (readonly && Date.now() - lastCheck > 5000) {
      lastCheck = Date.now();
      try {
        const ino = statSync(dbPath).ino;
        if (ino !== lastIno) { db.close(); db = openDb(dbPath, config, { readonly: true }); lastIno = ino; console.log("hot-reloaded public db"); }
      } catch (e) { console.error("hot-reload check failed:", (e as Error).message); }
    }
    return db;
  };

  let embedder: Embedder | null = null;
  if (opts.embedder !== undefined) embedder = opts.embedder;
  else embedder = makeEmbedder(config);

  const cache = new Map<string, Float32Array>();
  const embedQuery = async (q: string): Promise<Float32Array | null> => {
    if (!embedder) return null;
    const key = q.trim().toLowerCase();
    const hit = cache.get(key);
    if (hit) return hit;
    try {
      const vec = new Float32Array((await embedder([q]))[0]);
      if (cache.size >= 500) cache.delete(cache.keys().next().value!);
      cache.set(key, vec);
      return vec;
    } catch (e) { console.error("query embed failed:", (e as Error).message); return null; }
  };

  const hits = new Map<string, number[]>();
  const allow = (ip: string): boolean => {
    const now = Date.now();
    if (hits.size > 5000) { // bound memory on a public VPS: drop IPs with no live hits
      for (const [k, ts] of hits) {
        const live = ts.filter((t) => now - t < 60_000);
        if (live.length) hits.set(k, live); else hits.delete(k);
      }
    }
    const arr = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (arr.length >= 20) { hits.set(ip, arr); return false; }
    arr.push(now); hits.set(ip, arr);
    return true;
  };

  const app = new Hono();

  app.get("/", () => new Response(Bun.file(uiPath)));
  for (const f of ["logo.png", "autored.png"]) app.get("/" + f, () => new Response(Bun.file(new URL("./" + f, import.meta.url).pathname), { headers: { "cache-control": "public, max-age=86400" } }));

  app.get("/api/stats", (c) => c.json(stats(currentDb(), readonly)));

  app.post("/api/search", async (c) => {
    const ip = c.req.header("x-forwarded-for")?.split(",")[0].trim() || c.req.header("x-real-ip") || "local";
    if (readonly && !allow(ip)) return c.json({ error: "rate limit" }, 429);
    const raw = await c.req.text();
    if (raw.length > 4096) return c.json({ error: "body too large" }, 413);
    let json: unknown;
    try { json = JSON.parse(raw || "{}"); } catch { return c.json({ error: "malformed JSON" }, 400); }
    const parsed = SearchBody.safeParse(json);
    if (!parsed.success) return c.json({ error: "invalid", detail: parsed.error.issues }, 400);
    const { query, phase, domain, topK } = parsed.data;
    const vec = await embedQuery(query);
    const results = search(currentDb(), query, vec, { topK, phase, domain, onlyPublic: readonly }).map((h) => ({
      id: h.id, score: h.score, domain: h.domain, phase: h.phase, title: h.title, summary: h.summary,
      triggers: h.triggers, commands: h.commands.slice(0, 3), ports: h.ports, services: h.services, docPath: h.docPath,
    }));
    return c.json({ query, domain: domain ?? null, count: results.length, results });
  });

  app.get("/api/cards/:id", (c) => {
    const card = getCard(currentDb(), c.req.param("id"), readonly);
    return card ? c.json(card) : c.json({ error: "not found" }, 404);
  });

  const port = opts.port ?? Number(process.env.PORT ?? 4200);
  const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: app.fetch });
  console.log(`seckb serving on http://127.0.0.1:${server.port} (${readonly ? "READONLY/public" : "local"})`);
  return server;
}

if (import.meta.main) startServer();
