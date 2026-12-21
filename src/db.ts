// db.ts — bun:sqlite + FTS5 + sqlite-vec: schema, embed, incremental sync, hybrid search, export.
import { Database } from "bun:sqlite";
import * as sqliteVec from "sqlite-vec";
import { existsSync, renameSync, rmSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import type { Config, Domain, ProcessedDoc } from "./clean.ts";
import { scanVault, slugify } from "./clean.ts";
import { CardSchema, distillDoc, saveDistilled, removeDistilled, type Card, type DistillMode } from "./distill.ts";

export type Embedder = (texts: string[]) => Promise<number[][]>;

export function makeApiEmbedder(config: Config): Embedder {
  const key = process.env.SECKB_EMBED_API_KEY;
  if (!key) throw new Error("SECKB_EMBED_API_KEY not set");
  return async (texts) => {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 16) { // chunk: bge-m3 rejects oversized batches
      const batch = texts.slice(i, i + 16);
      const res = await fetch(config.embedding.baseUrl.replace(/\/$/, "") + "/embeddings", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: config.embedding.model, input: batch }),
      });
      if (!res.ok) throw new Error(`embed ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as any;
      const sorted = (data.data as any[]).slice().sort((a, b) => a.index - b.index);
      for (const d of sorted) out.push(d.embedding as number[]);
    }
    return out;
  };
}

// unicode61 keeps a CJK run as ONE token, so "软连接" can't match "通过软连接提权". Append each run's
// 2-char bigrams (index + query + local embedder) so Chinese sub-words match. ASCII is untouched.
export function expandCjkBigrams(text: string): string {
  return text.replace(/[\u4e00-\u9fff]{2,}/g, (run) => {
    const grams: string[] = [];
    for (let i = 0; i < run.length - 1; i++) grams.push(run.slice(i, i + 2));
    return `${run} ${grams.join(" ")}`;
  });
}

// Deterministic offline fallback (hashed bag-of-tokens): lets `sync`/`eval` run at $0 with no key.
// Weak semantics — FTS5 carries recall — but keeps the vector leg consistent across doc & query time.
export function makeLocalEmbedder(dim: number): Embedder {
  return async (texts) =>
    texts.map((t) => {
      const v = new Array(dim).fill(0);
      for (const tok of expandCjkBigrams(t).toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/)) {
        if (!tok) continue;
        let h = 2166136261;
        for (let i = 0; i < tok.length; i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
        v[(h >>> 0) % dim] += 1;
      }
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)); // L2-normalize for consistent cosine distance
      return norm > 0 ? v.map((x) => x / norm) : v;
    });
}

// API embedder when a key is set, else the local $0 fallback (warned once).
let warnedLocal = false;
export function makeEmbedder(config: Config): Embedder {
  if (process.env.SECKB_EMBED_API_KEY) return makeApiEmbedder(config);
  if (!warnedLocal) { console.error("⚠ SECKB_EMBED_API_KEY not set — using offline local embedder ($0, reduced semantic recall)"); warnedLocal = true; }
  return makeLocalEmbedder(config.embedding.dimensions);
}

// Last column on both tables so `SELECT *` lines up for fresh and ALTER-migrated DBs alike.
const DOMAIN_COL = "domain TEXT NOT NULL DEFAULT 'redteam' CHECK (domain IN ('redteam','blueteam','compliance'))";

function schemaSql(dim: number, prefix = ""): string {
  return `
CREATE TABLE IF NOT EXISTS ${prefix}docs (
  path TEXT PRIMARY KEY, sha256 TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('personal','public')),
  status TEXT NOT NULL CHECK (status IN ('active','draft','skipped')),
  score INTEGER NOT NULL, broken_media INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, ${DOMAIN_COL});
CREATE TABLE IF NOT EXISTS ${prefix}cards (
  id TEXT PRIMARY KEY,
  doc_path TEXT NOT NULL REFERENCES docs(path) ON DELETE CASCADE,
  visibility TEXT NOT NULL CHECK (visibility IN ('personal','public')),
  phase TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL,
  body_json TEXT NOT NULL, raw_excerpt TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL, score INTEGER NOT NULL, ${DOMAIN_COL});
CREATE VIRTUAL TABLE IF NOT EXISTS ${prefix}cards_fts USING fts5(
  id UNINDEXED, title, summary, search_text, tokenize = "unicode61 tokenchars '-._/:'");
CREATE VIRTUAL TABLE IF NOT EXISTS ${prefix}cards_vec USING vec0(
  id TEXT PRIMARY KEY, embedding FLOAT[${dim}] distance_metric=cosine);`;
}

export function openDb(path: string, config: Config, opts: { readonly?: boolean } = {}): Database {
  const db = new Database(path, opts.readonly ? { readonly: true } : { create: true });
  sqliteVec.load(db);
  if (!opts.readonly) {
    db.run("PRAGMA journal_mode = WAL;");
    db.run("PRAGMA foreign_keys = ON;");
    db.run(schemaSql(config.embedding.dimensions));
    for (const t of ["docs", "cards"]) { // migrate pre-domain DBs in place (existing rows become redteam)
      if (!(db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).some((c) => c.name === "domain")) db.run(`ALTER TABLE ${t} ADD COLUMN ${DOMAIN_COL}`);
    }
  }
  return db;
}

function searchText(c: Card): string {
  return [c.title, c.docPath, ...c.triggers, ...c.ports.map(String), ...c.services, ...c.tags, ...c.commands].join(" ");
}

function cardEmbedText(c: Card): string {
  return [c.title, c.summary, c.triggers.join(" "), c.services.join(" "), c.tags.join(" ")].join("\n");
}

// Upsert one doc + its cards in a single transaction (virtual tables need explicit cleanup).
function upsertDoc(db: Database, doc: ProcessedDoc, cards: Card[], vecs: Float32Array[]): void {
  const tx = db.transaction(() => {
    for (const id of db.query("SELECT id FROM cards WHERE doc_path = ?").all(doc.relPath) as { id: string }[]) {
      db.run("DELETE FROM cards_fts WHERE id = ?", [id.id]);
      db.run("DELETE FROM cards_vec WHERE id = ?", [id.id]);
    }
    db.run("DELETE FROM cards WHERE doc_path = ?", [doc.relPath]);
    db.run(
      "INSERT INTO docs (path,sha256,visibility,status,score,broken_media,updated_at,domain) VALUES (?,?,?,?,?,?,?,?) " +
      "ON CONFLICT(path) DO UPDATE SET sha256=excluded.sha256,visibility=excluded.visibility,status=excluded.status,score=excluded.score,broken_media=excluded.broken_media,updated_at=excluded.updated_at,domain=excluded.domain",
      [doc.relPath, doc.sha256, doc.visibility, doc.status, doc.score, doc.brokenMedia, Date.now(), doc.domain]);
    cards.forEach((c, i) => {
      const st = searchText(c);
      const { rawExcerpt, ...slim } = c; // keep the excerpt only in the raw_excerpt column, never in body_json
      db.run("INSERT INTO cards (id,doc_path,visibility,phase,title,summary,body_json,raw_excerpt,search_text,score,domain) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        [c.id, doc.relPath, c.visibility, c.phase, c.title, c.summary, JSON.stringify(slim), rawExcerpt, st, c.score, c.domain]);
      db.run("INSERT INTO cards_fts (id,title,summary,search_text) VALUES (?,?,?,?)", // bigrams in FTS only; display fields stay clean
        [c.id, expandCjkBigrams(c.title), expandCjkBigrams(c.summary), expandCjkBigrams(st)]);
      db.run("INSERT INTO cards_vec (id,embedding) VALUES (?,?)", [c.id, vecs[i]]);
    });
  });
  tx();
}

export function deleteDoc(db: Database, path: string): void {
  const tx = db.transaction(() => {
    for (const id of db.query("SELECT id FROM cards WHERE doc_path = ?").all(path) as { id: string }[]) {
      db.run("DELETE FROM cards_fts WHERE id = ?", [id.id]);
      db.run("DELETE FROM cards_vec WHERE id = ?", [id.id]);
    }
    db.run("DELETE FROM docs WHERE path = ?", [path]); // cascades to cards
  });
  tx();
}

export interface SyncResult { processed: number; skipped: number; deleted: number; drafts: number; }

export async function syncVault(
  db: Database, config: Config, opts: { embedder: Embedder; mode: DistillMode; full?: boolean; log?: (m: string) => void } = {} as any
): Promise<SyncResult> {
  const log = opts.log ?? (() => {});
  const docs = scanVault(config);
  const seen = new Set(docs.map((d) => d.relPath));
  const res: SyncResult = { processed: 0, skipped: 0, deleted: 0, drafts: 0 };

  for (const doc of docs) {
    if (doc.status === "draft") res.drafts++;
    const prior = db.query("SELECT sha256, visibility, domain FROM docs WHERE path = ?").get(doc.relPath) as { sha256: string; visibility: string; domain: string } | null;
    if (!opts.full && prior && prior.sha256 === doc.sha256 && prior.visibility === doc.visibility && prior.domain === doc.domain) { res.skipped++; continue; }

    const cards = await distillDoc(doc, config, opts.mode);
    let vecs: Float32Array[] = [];
    if (cards.length) {
      const embs = await opts.embedder(cards.map(cardEmbedText));
      vecs = embs.map((e) => new Float32Array(e));
    }
    upsertDoc(db, doc, cards, vecs);
    saveDistilled(config.dataDir, doc.slug, cards);
    res.processed++;
    log(`  [${doc.status}] ${doc.relPath} -> ${cards.length} cards`);
  }

  for (const row of db.query("SELECT path FROM docs").all() as { path: string }[]) {
    if (!seen.has(row.path)) {
      removeDistilled(config.dataDir, slugify(row.path));
      deleteDoc(db, row.path);
      res.deleted++;
    }
  }
  writeCardsTree(db, config.dataDir + "/cards", false);
  return res;
}

// Agentic Search: mirror active cards as plain Markdown (<outDir>/<domain>/<phase>/<title-slug>-<hash6>.md + INDEX.md)
// so an agent can rg/glob/Read them. Rebuilt from scratch every time, so deleted docs leave no orphan files.
export function writeCardsTree(db: Database, outDir: string, onlyPublic: boolean): number {
  if (existsSync(outDir) && readdirSync(outDir).length && !existsSync(outDir + "/INDEX.md")) throw new Error(`refusing to wipe ${outDir}: not a cards tree`);
  rmSync(outDir, { recursive: true, force: true });
  const rows = db.query(
    "SELECT c.id, c.domain, c.body_json FROM cards c JOIN docs d ON d.path = c.doc_path WHERE d.status = 'active'" +
    (onlyPublic ? " AND c.visibility = 'public'" : "") + " ORDER BY c.domain, c.phase, c.id"
  ).all() as { id: string; domain: Domain; body_json: string }[];
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const index: string[] = [];
  for (const r of rows) {
    const c = JSON.parse(r.body_json) as Card; // body_json never holds rawExcerpt
    const rel = `${r.domain}/${c.phase}/${slugify(c.title, c.id)}.md`;
    mkdirSync(`${outDir}/${r.domain}/${c.phase}`, { recursive: true });
    writeFileSync(`${outDir}/${rel}`, `---
id: ${JSON.stringify(c.id)}
domain: ${r.domain}
phase: ${c.phase}
visibility: ${c.visibility}
source: ${JSON.stringify(c.docPath)}
score: ${c.score}
ports: ${JSON.stringify(c.ports)}
services: ${JSON.stringify(c.services)}
tags: ${JSON.stringify(c.tags)}
---
# ${c.title}

${c.summary}
${c.triggers.length ? `\n**Triggers**\n${c.triggers.map((t) => `- ${t}`).join("\n")}\n` : ""}${c.commands.length ? `\n**Commands**\n\`\`\`bash\n${c.commands.join("\n")}\n\`\`\`\n` : ""}`);
    index.push(`| ${r.domain} | ${c.phase} | [${cell(c.title)}](${rel}) | ${cell(c.docPath)} |`);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/INDEX.md`, `# SecKB cards (${rows.length})
> Agents: \`rg -il "<keyword>" .\` or glob \`<domain>/<phase>/*.md\` (domains: redteam, blueteam, compliance), then Read the card.
> Each card has YAML frontmatter (domain, phase, ports, services, tags) + summary, triggers and commands; paths below are relative to this file.

| domain | phase | card | source |
| --- | --- | --- | --- |
${index.join("\n")}
`);
  return rows.length;
}

// Sanitize a free-text query into a safe FTS5 OR-of-quoted-tokens expression.
export function ftsQuery(query: string): string {
  const toks = [...new Set(expandCjkBigrams(query).split(/\s+/).map((t) => t.replace(/"/g, "")))]
    .filter((t) => t.length > 0 && /[A-Za-z0-9\u4e00-\u9fff]/.test(t));
  if (!toks.length) return '""';
  return toks.map((t) => `"${t}"`).join(" OR ");
}

export interface SearchOpts { topK?: number; phase?: string; domain?: Domain; onlyPublic?: boolean; }
export interface Hit { id: string; score: number; domain: Domain; phase: string; title: string; summary: string; triggers: string[]; commands: string[]; ports: number[]; services: string[]; docPath: string; }

export function search(db: Database, query: string, queryVec: Float32Array | null, opts: SearchOpts = {}): Hit[] {
  const topK = Math.min(15, Math.max(1, opts.topK ?? 5));
  const fused = new Map<string, number>();
  const bump = (id: string, rank: number) => fused.set(id, (fused.get(id) ?? 0) + 1 / (60 + rank));
  const dom = opts.domain ? " AND c.domain = ?" : "", domArg = opts.domain ? [opts.domain] : [];

  try { // domain filter inside the FTS leg too, so a small domain isn't crowded out of the top 20
    const rows = db.query(
      "SELECT f.id AS id FROM cards_fts f JOIN cards c ON c.id = f.id JOIN docs d ON d.path = c.doc_path " +
      `WHERE cards_fts MATCH ? AND d.status = 'active'${dom} ORDER BY bm25(cards_fts) LIMIT 20`
    ).all(ftsQuery(query), ...domArg) as { id: string }[];
    rows.forEach((r, i) => bump(r.id, i + 1));
  } catch (e) { console.error("fts error:", (e as Error).message); }

  if (queryVec) {
    const rows = db.query("SELECT id, distance FROM cards_vec WHERE embedding MATCH ? AND k = 40 ORDER BY distance").all(queryVec) as { id: string; distance: number }[];
    rows.forEach((r, i) => bump(r.id, i + 1));
  }

  if (!fused.size) return [];
  const ids = [...fused.keys()];
  const ph = opts.phase ? " AND c.phase = ?" : "";
  const pub = opts.onlyPublic ? " AND c.visibility = 'public'" : "";
  const rows = db.query(
    `SELECT c.id, c.body_json, c.score, c.domain FROM cards c JOIN docs d ON d.path = c.doc_path ` +
    `WHERE c.id IN (${ids.map(() => "?").join(",")}) AND d.status = 'active'${pub}${ph}${dom}`
  ).all(...ids, ...(opts.phase ? [opts.phase] : []), ...domArg) as { id: string; body_json: string; score: number; domain: Domain }[];

  return rows
    .map((r) => {
      const c = JSON.parse(r.body_json) as Card;
      const s = (fused.get(r.id) ?? 0) + 0.001 * (r.score / 100);
      return { hit: { id: c.id, score: +s.toFixed(6), domain: r.domain, phase: c.phase, title: c.title, summary: c.summary, triggers: c.triggers, commands: c.commands, ports: c.ports, services: c.services, docPath: c.docPath }, s };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, topK)
    .map((x) => x.hit);
}

// readonly enforces public-only + active via the docs join, and strips rawExcerpt.
export function getCard(db: Database, id: string, readonly: boolean): any {
  const row = db.query(
    "SELECT c.body_json, c.raw_excerpt, c.domain FROM cards c JOIN docs d ON d.path = c.doc_path " +
    "WHERE c.id = ? AND d.status = 'active'" + (readonly ? " AND c.visibility = 'public'" : "")
  ).get(id) as { body_json: string; raw_excerpt: string; domain: Domain } | null;
  if (!row) return null;
  const card = JSON.parse(row.body_json);
  card.domain = row.domain; // column is authoritative (ALTER-migrated rows predate domain in body_json)
  card.rawExcerpt = readonly ? "" : row.raw_excerpt;
  return card;
}

export interface Stats { readonly: boolean; docs: { active: number; draft: number; skipped: number }; cards: number; domains: Record<Domain, number>; avgScore: number; brokenMedia: number; lists?: { drafts: string[]; skipped: string[]; lowScore: string[] }; }

export function stats(db: Database, readonly: boolean): Stats {
  const by = (s: string) => (db.query("SELECT COUNT(*) n FROM docs WHERE status = ?").get(s) as { n: number }).n;
  const cards = (db.query("SELECT COUNT(*) n FROM cards").get() as { n: number }).n;
  const avg = (db.query("SELECT AVG(score) a FROM docs WHERE status = 'active'").get() as { a: number | null }).a ?? 0;
  const bm = (db.query("SELECT COALESCE(SUM(broken_media),0) s FROM docs").get() as { s: number }).s;
  const domains: Record<Domain, number> = { redteam: 0, blueteam: 0, compliance: 0 }; // active cards per domain
  for (const r of db.query("SELECT c.domain, COUNT(*) n FROM cards c JOIN docs d ON d.path = c.doc_path WHERE d.status = 'active' GROUP BY c.domain").all() as { domain: Domain; n: number }[]) domains[r.domain] = r.n;
  const out: Stats = { readonly, docs: { active: by("active"), draft: by("draft"), skipped: by("skipped") }, cards, domains, avgScore: Math.round(avg), brokenMedia: bm };
  if (!readonly) {
    const col = (sql: string, ...a: any[]) => (db.query(sql).all(...a) as { path: string }[]).map((r) => r.path);
    out.lists = {
      drafts: col("SELECT path FROM docs WHERE status = 'draft' ORDER BY path"),
      skipped: col("SELECT path FROM docs WHERE status = 'skipped' ORDER BY path"),
      lowScore: col("SELECT path FROM docs WHERE status = 'active' AND score < 50 ORDER BY score"),
    };
  }
  return out;
}

// Pattern A: export active+public rows (raw_excerpt stripped) to a fresh DB, atomic rename.
export function exportPublicDb(db: Database, outPath: string, dim: number): void {
  const tmp = outPath + ".tmp";
  if (existsSync(tmp)) rmSync(tmp);
  db.run(`ATTACH ? AS pub`, [tmp]);
  try {
    db.run(schemaSql(dim, "pub."));
    const where = "status = 'active' AND visibility = 'public'";
    db.run(`INSERT INTO pub.docs SELECT * FROM docs WHERE ${where}`);
    db.run(`INSERT INTO pub.cards SELECT id,doc_path,visibility,phase,title,summary,body_json,'',search_text,score,domain FROM cards WHERE doc_path IN (SELECT path FROM docs WHERE ${where})`);
    db.run(`INSERT INTO pub.cards_fts (id,title,summary,search_text) SELECT id,title,summary,search_text FROM cards_fts WHERE id IN (SELECT id FROM pub.cards)`);
    db.run(`INSERT INTO pub.cards_vec (id,embedding) SELECT id,embedding FROM cards_vec WHERE id IN (SELECT id FROM pub.cards)`);
  } finally {
    db.run("DETACH pub");
  }
  renameSync(tmp, outPath);
}
