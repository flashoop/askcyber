// cli.ts — thin CLI: audit | sync | search | serve | publish | eval.
import { mkdirSync, writeFileSync } from "node:fs";
import { loadConfig, scanVault } from "./clean.ts";
import { openDb, syncVault, search, exportPublicDb, stats, makeEmbedder, writeCardsTree } from "./db.ts";

const [cmd, ...args] = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const config = loadConfig();
mkdirSync(config.dataDir, { recursive: true });
const dbPath = config.dataDir + "/kb.sqlite";

switch (cmd) {
  case "audit": {
    const docs = scanVault(config);
    const by = (s: string) => docs.filter((d) => d.status === s).length;
    const report = {
      total: docs.length,
      active: by("active"), draft: by("draft"), skipped: by("skipped"),
      avgScore: Math.round(docs.filter((d) => d.status === "active").reduce((a, d) => a + d.score, 0) / (by("active") || 1)),
      docs: docs.map((d) => ({ path: d.relPath, status: d.status, kind: d.kind, visibility: d.visibility, domain: d.domain, score: d.score, brokenMedia: d.brokenMedia, tags: d.tags })),
    };
    writeFileSync(config.dataDir + "/quality-report.json", JSON.stringify(report, null, 2));
    console.log(`audit: ${report.total} docs — active=${report.active} draft=${report.draft} skipped=${report.skipped} avgScore=${report.avgScore}`);
    console.log(`wrote ${config.dataDir}/quality-report.json`);
    break;
  }
  case "sync": {
    const db = openDb(dbPath, config);
    const mode = has("--heuristic") ? "heuristic" : "llm";
    const embedder = makeEmbedder(config);
    console.log(`sync (${mode}${has("--full") ? ", full" : ", incremental"})...`);
    const r = await syncVault(db, config, { embedder, mode, full: has("--full"), log: (m) => console.log(m) });
    console.log(`done: processed=${r.processed} skipped(unchanged)=${r.skipped} deleted=${r.deleted} drafts=${r.drafts}`);
    break;
  }
  case "search": {
    const q = args.filter((a) => !a.startsWith("--")).join(" ");
    if (!q) { console.error("usage: search \"<query>\""); process.exit(1); }
    const db = openDb(dbPath, config);
    let vec: Float32Array | null = null;
    vec = new Float32Array((await makeEmbedder(config)([q]))[0]);
    for (const h of search(db, q, vec, { topK: 10 })) {
      console.log(`\n[${h.domain}/${h.phase}] ${h.title}  (score ${h.score})  ${h.docPath}`);
      console.log(`  ${h.summary}`);
      h.commands.slice(0, 3).forEach((c) => console.log(`  $ ${c}`));
    }
    break;
  }
  case "serve":
    (await import("./server.ts")).startServer();
    break;
  case "publish": {
    const db = openDb(dbPath, config);
    exportPublicDb(db, config.publish.publicDbPath, config.embedding.dimensions);
    const n = writeCardsTree(db, config.publish.publicCardsDir, true);
    db.close();
    const pub = openDb(config.publish.publicDbPath, config, { readonly: true });
    const s = stats(pub, true);
    console.log(`published ${config.publish.publicDbPath} — exported ${s.docs.active} public docs / ${s.cards} cards ${JSON.stringify(s.domains)} (rawExcerpt stripped). Running READONLY=1 server hot-reloads within 5s.`);
    console.log(`wrote ${n} public cards + INDEX.md -> ${config.publish.publicCardsDir}`);
    break;
  }
  case "eval":
    await (await import("./eval.ts")).runEval();
    break;
  default:
    console.log("usage: bun run src/cli.ts <audit|sync [--full] [--heuristic]|search \"q\"|serve|publish|eval>");
    process.exit(cmd ? 1 : 0);
}
