# AskCyber — Open Security Knowledge Base (BlueTeam · Compliance · RedTeam)

> Minimalist open-source security knowledge base & distillation engine for **Blue Team hardening**, **Compliance**, and **personal Red Team notes** — built for both human lookup and AI Agent search.

**AskCyber** is an ultra-minimal, open-source 3-domain security knowledge base and distillation engine focused on **Blue Team hardening & detection**, **Compliance controls & audit evidence**, and **personal Red Team knowledge management**. Built in ~1,100 lines of pure TypeScript on top of single-file SQLite (`bun:sqlite` + `hono` + `zod` + `sqlite-vec`), it serves **both human security practitioners and autonomous AI Agents**:

- **For Humans**: Zero-build single-file Web UI powered by **hybrid retrieval (SQLite FTS5 + CJK bigrams + semantic embeddings)** for fast, noise-free hardening playbooks, compliance pass criteria, and sanitized tactic cards with one-click command copy.
- **For AI Agents**: **Dual-mode output** — a lightweight HTTP REST API (ready for your own MCP server or agent workflows) alongside an **Agentic-Search-native Markdown tree (`data/cards/<domain>/<phase>/*.md` + `INDEX.md`)** so Claude Code, Codex, Cursor, and custom agents can retrieve compact, pre-redacted cards directly via `rg` / `glob` / `Read` without context rot.
- **Bring Your Own Key (BYOK) Distillation**: Clone the repo, plug in your own LLM and Embedding API keys, and run `sync` to **locally redact sensitive data, fold noisy scanner logs, distill Markdown notes into Agent-Ready atomic cards, and build indexes** for your AI Agents (a `$0` offline heuristic mode is also included).
- **Open Knowledge, Private Isolation**: Community notes live under `kb/Public/{redteam,blueteam,compliance}/` via PRs; personal notes in `kb/Private/` remain gitignored and isolated locally.

**Guides & Documentation**:
- [Configuration & Operations Runbook (中文)](doc/CONFIGURATION-AND-RUNBOOK.md) — full config reference, dual-database model, Ollama switch, `systemd` + Caddy HTTPS deployment, and troubleshooting.
- [Contribute From Raw Notes Guide (中文)](doc/CONTRIBUTE-FROM-RAW-NOTES.md) — step-by-step workflow to turn messy local Markdown/Obsidian notes into clean PR cards without leaking secrets.
- [CONTRIBUTING.md](CONTRIBUTING.md) — PR rules, safety redlines, and templates.

---

### 中文简介

**AskCyber** 是一个轻量、开源的三域安全知识库与蒸馏引擎，核心定位覆盖 **蓝队基线加固与检测（BlueTeam）**、**安全合规条款与审计证据（Compliance）**，以及 **红队个人实战知识库（RedTeam）**，同时面向 **人类查阅** 与 **AI Agent 检索** 设计：

- **给安全工程师查阅**：内置零构建单文件 Web UI，通过 **SQLite FTS5（含符号保留与中文 Bigram）+ 语义向量混合检索**，毫秒级定位脱敏去噪后的加固模板、合规标准与红队战术卡，命令一键复制。
- **给 AI Agent 检索**：提供 **双模输出**——既可通过轻量 HTTP REST API 接入自有 MCP 或工作流，也会同步编译 **Agentic-Search 原生目录树（`data/cards/<domain>/<phase>/*.md` + `INDEX.md`）**，让 Claude Code、Codex、Cursor 等 Agent 直接用 `rg` / `glob` / `Read` 按需精准拉取卡片，避免日志噪音污染上下文。
- **自带 Key（BYOK）一键蒸馏**：社区使用者 `git clone` 仓库、填入自己的 LLM 与 Embedding API Key，执行 `sync` 即可在本地完成 **隐私脱敏 → 冗长日志折叠 → Agent-Ready 原子卡片蒸馏 → 混合索引与卡片树生成**，直接提供给自己的 AI Agent 使用（未配置 Key 时也支持 `$0` 离线启发式体验）。
- **开源共建，私密隔离**：公开知识统一沉淀在 `kb/Public/{redteam,blueteam,compliance}/` 接受社区 PR，个人私密笔记放在 `kb/Private/`（默认 `.gitignore` 忽略），天然隔离。

---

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

## Workflow & Dual-Database Model

```mermaid
flowchart TD
    Priv["kb/Private/domain/\nRaw & private notes (gitignored)"] --> Sync["bun run src/cli.ts sync\nClean -> Redact -> Distill -> Embed"]
    Pub["kb/Public/domain/\nClean public notes (tracked in Git)"] --> Sync

    Sync --> FullDB[("data/kb.sqlite\nFull local DB + rawExcerpt")]
    Sync --> FullCards["data/cards/\nAll active Markdown cards"]
    Sync --> Distill["data/distilled/*.json\nLocal debug snapshots"]

    FullDB --> LocalServe["Local Full Preview\nbun run src/cli.ts serve"]
    FullCards -->|"Pick visibility: personal only\nStrip id/visibility/source -> move to kb/Public/\nRemove kb/Private/ original"| Pub

    FullDB --> PubCmd["bun run src/cli.ts publish\nActive + Public only (no Private, no rawExcerpt)"]
    PubCmd --> PubDB[("data/public-kb.sqlite\nPublic read-only DB")]
    PubCmd --> PubCards["data/public-cards/\nPublic Agentic Search tree + INDEX.md"]
    PubDB --> PubServe["Public Read-Only Service\nREADONLY=1 bun run src/cli.ts serve\n(auto hot-reloads inode in <= 5s)"]
```

### Local Full Preview vs. Public-Only Mode

| Mode | Command | Database Loaded | Scope |
| :--- | :--- | :--- | :--- |
| **Local Full** | `bun run src/cli.ts serve` | `./data/kb.sqlite` | `kb/Public/` + `kb/Private/`, includes sanitized `rawExcerpt` |
| **Public Read-Only** | `bun run src/cli.ts publish && READONLY=1 bun run src/cli.ts serve` | `./data/public-kb.sqlite` | **`kb/Public/` active cards only** (`kb/Private/` & `rawExcerpt` stripped, 20 req/min/IP rate limit) |

- **No duplicates rule**: Keep each note in **either** `kb/Private/` **or** `kb/Public/` — never both. Once you copy a distilled card from `data/cards/` into `kb/Public/`, remove the original from `kb/Private/` before running `sync`.
- **`data/distilled/*.json`** is an automatically maintained local debug snapshot (cleaned up on `sync` when source notes are removed; never read by `serve` or `publish`).
- See [doc/CONFIGURATION-AND-RUNBOOK.md](doc/CONFIGURATION-AND-RUNBOOK.md) for all update scenarios, Ollama local embedding switch, `systemd` unit, Caddy HTTPS, and troubleshooting.

## Contributing From Raw Notes (5 Steps)

You can author short notes directly from [templates/](templates/), or use AskCyber's built-in distillation pipeline to turn messy local Obsidian/CTF/runbook notes into clean PR cards (see full guide in [doc/CONTRIBUTE-FROM-RAW-NOTES.md](doc/CONTRIBUTE-FROM-RAW-NOTES.md)):

1. **Fork & install**: `git clone` your fork and run `bun install`.
2. **Stage raw notes privately**: Copy raw `.md` files into `kb/Private/{blueteam|compliance|redteam}/` (gitignored; never committed or exported by `publish`).
3. **Distill locally (BYOK)**: Set `SECKB_LLM_API_KEY` in `.env` and run `bun run src/cli.ts sync` to fold logs, redact lab IPs/secrets, and emit clean cards under `data/cards/`.
4. **Pick & move to `kb/Public/`**: List only privately-distilled cards via `rg -l "^visibility: personal$" data/cards/`, review them, copy chosen cards to `kb/Public/<domain>/`, strip the `id`/`visibility`/`source` frontmatter lines, and delete the corresponding original from `kb/Private/` to prevent duplicates.
5. **Verify & open PR**: Run `bun run src/cli.ts sync --heuristic && bun run src/cli.ts audit && bun test`, check `git status` shows only `kb/Public/` files, then commit and open a PR.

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
- **server**: 5 routes (`/`, `/logo.png`, `/api/stats`, `/api/search`, `/api/cards/:id`). The light-theme AskCyber UI has domain pills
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
