# SecKB — Phase 1 (`red/personal` + Pattern A public read)

Ultra-minimal offensive-security knowledge base over an Obsidian vault. Read-only on the vault;
all outputs land in `./data/`. Bun + `hono` + `zod` + `sqlite-vec` only.

## Install

```bash
curl -fsSL https://bun.sh/install | bash   # if you don't have Bun
bun install
```

## Keys (optional — everything runs at $0 without them)

```bash
export SECKB_EMBED_API_KEY=...   # SiliconFlow (BAAI/bge-m3). Unset -> offline local embedder ($0, weaker recall)
export SECKB_LLM_API_KEY=...     # OpenCode Go key (Anthropic Messages route). Unset or `sync --heuristic` -> heuristic distiller ($0)
```

Edit `seckb.config.json` to point `vaultDir` at your vault. Secrets are read from env only — never JSON.

## Commands

```bash
bun run src/cli.ts audit                    # quality gate -> ./data/quality-report.json
bun run src/cli.ts sync [--full] [--heuristic]   # clean -> redact -> distill -> embed -> ./data/kb.sqlite
bun run src/cli.ts search "rbash escape no vi"   # hybrid FTS5 + vector search from the terminal
bun run src/cli.ts serve                    # Hono API + web UI on http://127.0.0.1:4200
bun run src/cli.ts publish                  # atomic export -> ./data/public-kb.sqlite
bun run src/cli.ts eval                     # Recall@1/3/5, MRR, quality-gate + redaction checks
bun test                                    # 100% offline, $0
```

## How it works

- **clean**: `Bun.Glob` scan → frontmatter + folder → `visibility`/`kind`; quality gate (`skipped`/`draft`/`active`)
  + 0–100 score; fence-aware log folding (nmap/hydra/ffuf), `#tag` extraction (never inside code), Obsidian
  wikilink/embed handling, and **pre-egress redaction** of lab IPs (`<ATTACKER_IP>`/`<TARGET_IP>`), PEM keys and tokens.
- **distill**: writeups → 1–5 atomic tactic cards (LLM via OpenCode Go's Anthropic Messages route, else heuristic); textbooks → H2/H3 slices with
  breadcrumbs. Every card is validated by `CardSchema` and dumped to `./data/distilled/<slug>.json` for inspection.
- **db**: one SQLite file — `docs` + `cards` + FTS5 (`tokenchars '-._/:'`) + `vec0` cosine. Incremental sync keyed on
  sha256 (0 API calls when unchanged); deletes cascade through the virtual tables. Search = BM25 ⊕ vector KNN fused
  with RRF (`k=60`, + a small quality-score bonus).
- **server**: 4 routes (`/`, `/api/stats`, `/api/search`, `/api/cards/:id`). With `READONLY=1` it serves
  `public-kb.sqlite` (public+active only, `rawExcerpt` stripped), hot-reloads on the published file's new inode
  within ~5s, rate-limits search to 20 req/min/IP, and caches query embeddings.

## Same-VPS public read-only deploy (Pattern A)

```text
Mac Obsidian --(Obsidian Git / Syncthing)--> VPS vaultDir (read-only)
  bun run src/cli.ts sync       # update ./data/kb.sqlite
  bun run src/cli.ts publish    # atomic rename -> ./data/public-kb.sqlite
  READONLY=1 bun run src/cli.ts serve   # behind Caddy HTTPS; picks up the new inode automatically
```

Keep SecKB strictly read-only on the vault, e.g. `git -C "$VAULT" pull --ff-only && bun run src/cli.ts sync && bun run src/cli.ts publish` on a cron.
