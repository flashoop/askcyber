// eval.ts — run eval.json -> Recall@1/3/5, MRR, failed queries, corpus quality summary.
import { readFileSync } from "node:fs";
import { loadConfig } from "./clean.ts";
import { openDb, search, stats, makeEmbedder, type Embedder } from "./db.ts";

export interface EvalItem { expect: string; hitPaths: string[]; }
export interface Metrics { recall1: number; recall3: number; recall5: number; mrr: number; failed: { expect: string; top3: string[] }[]; }

// Pure metric math (offline-testable). rank = 1-based position of first docPath containing `expect`.
export function computeMetrics(items: EvalItem[]): Metrics {
  let r1 = 0, r3 = 0, r5 = 0, rr = 0;
  const failed: Metrics["failed"] = [];
  for (const it of items) {
    const needle = it.expect.toLowerCase();
    let rank = 0;
    for (let i = 0; i < it.hitPaths.length; i++) {
      if (it.hitPaths[i].toLowerCase().includes(needle)) { rank = i + 1; break; }
    }
    if (rank === 1) r1++;
    if (rank && rank <= 3) r3++;
    if (rank && rank <= 5) r5++;
    if (rank) rr += 1 / rank;
    if (!rank || rank > 3) failed.push({ expect: it.expect, top3: it.hitPaths.slice(0, 3) });
  }
  const n = items.length || 1;
  const f = (x: number) => +(x / n).toFixed(3);
  return { recall1: f(r1), recall3: f(r3), recall5: f(r5), mrr: f(rr), failed };
}

export async function runEval(configPath?: string): Promise<void> {
  const config = loadConfig(configPath);
  const dbPath = config.dataDir + "/kb.sqlite";
  const db = openDb(dbPath, config);
  const spec = JSON.parse(readFileSync("./eval.json", "utf8")) as {
    queries: { q: string; expect: string }[];
    quality: { skipped: string[]; draft: string[] };
  };

  const embedder: Embedder = makeEmbedder(config);
  const hasKey = !!process.env.SECKB_EMBED_API_KEY;

  const items: EvalItem[] = [];
  for (const { q, expect } of spec.queries) {
    let vec: Float32Array | null = null;
    try { vec = new Float32Array((await embedder([q]))[0]); } catch {}
    const hits = search(db, q, vec, { topK: 5 });
    items.push({ expect, hitPaths: hits.map((h) => h.docPath) });
  }
  const m = computeMetrics(items);

  console.log("\n=== Retrieval ===");
  console.log(`Recall@1=${m.recall1}  Recall@3=${m.recall3}  Recall@5=${m.recall5}  MRR=${m.mrr}`);
  const target = hasKey ? 0.9 : 0.85;
  console.log(`Target Recall@3 >= ${target}  ->  ${m.recall3 >= target ? "PASS" : "FAIL"}`);
  if (m.failed.length) {
    console.log("\n--- Failed / low-rank queries ---");
    for (const f of m.failed) console.log(`  expect ${f.expect}  got: [${f.top3.join(", ") || "∅"}]`);
  }

  const s = stats(db, false);
  console.log("\n=== Corpus quality ===");
  console.log(`active=${s.docs.active} draft=${s.docs.draft} skipped=${s.docs.skipped} cards=${s.cards} avgScore=${s.avgScore} brokenMedia=${s.brokenMedia}`);
  const leak = (db.query("SELECT COUNT(*) n FROM cards WHERE search_text LIKE '%192.168.%' OR summary LIKE '%192.168.%' OR body_json LIKE '%192.168.%'").get() as { n: number }).n;
  console.log(`redaction check: raw 192.168.* in cards = ${leak}  ->  ${leak === 0 ? "PASS" : "FAIL"}`);

  console.log("\n=== Quality-gate assertions ===");
  const status = (name: string) => {
    const row = db.query("SELECT status FROM docs WHERE lower(path) LIKE ?").get("%" + name.toLowerCase() + "%") as { status: string } | null;
    const cards = (db.query("SELECT COUNT(*) n FROM cards WHERE lower(doc_path) LIKE ?").get("%" + name.toLowerCase() + "%") as { n: number }).n;
    return { status: row?.status ?? "(not found)", cards };
  };
  for (const name of spec.quality.skipped) {
    const r = status(name);
    console.log(`  ${name}: status=${r.status} cards=${r.cards}  ->  ${r.status === "skipped" && r.cards === 0 ? "PASS" : "FAIL"}`);
  }
  for (const name of spec.quality.draft) {
    const r = status(name);
    console.log(`  ${name}: status=${r.status} cards=${r.cards}  ->  ${r.status === "draft" && r.cards === 0 ? "PASS" : "FAIL"}`);
  }
}

if (import.meta.main) runEval();
