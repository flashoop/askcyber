# SecKB: open security knowledge base (redteam · blueteam · compliance)

Ultra-minimal knowledge base over Markdown notes, in one repo with three domains. The notes live in
`kb/`. The indexer only reads them and writes all output to `./data/`. Built on Bun + `hono` + `zod` + `sqlite-vec` only.

## Repo layout

```text
kb/Public/redteam/      attack techniques, lab/CTF write-ups       -> published
kb/Public/blueteam/     hardening, detection, incident response    -> published
kb/Public/compliance/   framework controls + audit evidence        -> published
kb/Private/             your own notes (git-ignored, never exported)
templates/              redteam.md · blueteam.md · compliance.md starter notes
```

- **Domain**: frontmatter `seckb_domain: redteam|blueteam|compliance`, else the path segment
  (`blueteam/`, `compliance/`, `redteam/`), else `redteam`.
- **Visibility**: only notes under `kb/Public/` (or with `seckb_visibility: public`) are exported by `publish`;
  everything else, including `kb/Private/`, stays `personal`.
- `README.md` files are skipped by the indexer. Contribution rules are in [CONTRIBUTING.md](CONTRIBUTING.md).
- License: code MIT, `kb/Public/` content CC BY-SA 4.0 ([LICENSE](LICENSE)).

## Install

```bash
curl -fsSL https://bun.sh/install | bash   # if you don't have Bun
bun install
```

## Keys (optional: everything runs at $0 without them)

```bash
export SECKB_EMBED_API_KEY=...   # SiliconFlow (BAAI/bge-m3). Unset -> offline local embedder ($0, weaker recall)
export SECKB_LLM_API_KEY=...     # OpenCode Go key (Anthropic Messages route). Unset or `sync --heuristic` -> heuristic distiller ($0)
```

`seckb.config.json` ships with `"vaultDir": "./kb"`, `"publicSubdirs": ["Public"]` and
`publish.publicCardsDir: "./data/public-cards"`. Secrets are read from env only, never JSON.

## Commands

```bash
bun run src/cli.ts audit                    # quality gate -> ./data/quality-report.json (domain per doc)
bun run src/cli.ts sync [--full] [--heuristic]   # clean -> redact -> distill -> embed -> ./data/kb.sqlite + ./data/cards/
bun run src/cli.ts search "rbash escape no vi"   # hybrid FTS5 + vector search from the terminal
bun run src/cli.ts serve                    # Hono API + web UI on http://127.0.0.1:4200
bun run src/cli.ts publish                  # atomic export -> ./data/public-kb.sqlite + ./data/public-cards/
bun run src/cli.ts eval                     # Recall@1/3/5, MRR, quality-gate + redaction checks (eval.json goldens)
bun test && bun run typecheck               # 100% offline, $0 (also run in CI with a kb/Public secret scan)
```

API: `POST /api/search {"query": "...", "domain": "blueteam", "phase": "detection", "topK": 5}`. `domain` and
`phase` are optional, and every hit carries its `domain`. `GET /api/stats` includes `domains: {redteam, blueteam, compliance}`
(active card counts).

## Dual-mode search: API or Agentic Search over a `cards/` tree

Besides the hybrid search API, every active card is mirrored as a plain Markdown file so a coding agent can search
with `rg` / glob / Read and needs no server or embeddings:

```text
data/cards/            # rebuilt at the end of every `sync` (all active cards, local only)
data/public-cards/     # rebuilt by `publish` (public cards only; kb/Private never appears)
  INDEX.md             # 2-line agent hint + one table row per card: domain | phase | [title](path) | source
  <domain>/<phase>/<title-slug>-<hash6>.md   # YAML frontmatter (id, domain, phase, source, ports, services, tags)
                                             # + summary, triggers, commands. Never rawExcerpt.
```

```bash
rg -il "sshd" data/public-cards/blueteam     # find cards
ls data/public-cards/compliance/audit_evidence/
```

Each rebuild deletes the old tree first, so cards from deleted or moved notes never linger. A non-empty directory without
an `INDEX.md` is never wiped, which protects you if the path is misconfigured.

## How it works

- **clean**: `Bun.Glob` scan → frontmatter + folder → `visibility`/`kind`/`domain`; quality gate (`skipped`/`draft`/`active`)
  + 0–100 score; fence-aware log folding (nmap/hydra/ffuf), `#tag` extraction (never inside code), Obsidian
  wikilink/embed handling, and **pre-egress redaction** of lab IPs (`<ATTACKER_IP>`/`<TARGET_IP>`), PEM keys and tokens.
- **distill**: notes → 1–5 atomic cards (LLM via OpenCode Go's Anthropic Messages route, else heuristic); textbooks → H2/H3 slices.
  Each domain has its own prompt and phases: redteam `recon|foothold|auth_bypass|lateral|privesc|evasion`,
  blueteam `hardening|detection|response`, compliance `control|audit_evidence` (+ shared `concept`).
  Agent-ready rules: credentials/hashes generalized to `<USER>`/`<PASS>`/`<HASH>`; `commands[]` holds only runnable
  command templates (fingerprints go to `triggers[]`). The LLM's `title`/`summary`/`triggers`/`commands`/`rawExcerpt`
  go through `redact()` again. Every card is validated by `CardSchema` and dumped to `./data/distilled/<slug>.json`.
- **db**: one SQLite file: `docs` + `cards` (both with a `domain` column, auto-migrated on open) + FTS5
  (`tokenchars '-._/:'`, CJK bigrams) + `vec0` cosine. Incremental sync keyed on sha256 + visibility + domain;
  deletes cascade through the virtual tables. Search = BM25 ⊕ vector KNN fused with RRF (`k=60`), filterable by domain/phase.
- **server**: 4 routes (`/`, `/api/stats`, `/api/search`, `/api/cards/:id`). The UI has domain pills
  (All/redteam/blueteam/compliance), per-domain phase pills and a domain badge on each card. With `READONLY=1` it serves
  `public-kb.sqlite` (public+active only, `rawExcerpt` stripped), hot-reloads on the published file's new inode
  within ~5s, rate-limits search to 20 req/min/IP, and caches query embeddings.

## Public read-only deploy with live auto-sync (Pattern A)

Merged pull requests reach the VPS through a 5-minute cron. It rebuilds only when `git pull` moved `HEAD`:

```cron
PATH=/home/ubuntu/.bun/bin:/usr/local/bin:/usr/bin:/bin
*/5 * * * * cd /home/ubuntu/askcyber && (BEFORE=$(git rev-parse HEAD) && git pull --ff-only -q && [ "$BEFORE" != "$(git rev-parse HEAD)" ] && bun run src/cli.ts sync && bun run src/cli.ts publish) >> data/cron.log 2>&1
```

`READONLY=1 bun run src/cli.ts serve` (behind Caddy HTTPS) picks up the newly published file within ~5s. No restart is
needed for content; restart the service after a pull that changes `src/`.
