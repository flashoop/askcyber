# SecKB (`~/askcyber`) 配置与运行指南

本文档覆盖 `~/askcyber` 的完整配置说明、本地开发与验证命令、知识库（`kb/`）三域目录约定与 PR 贡献流程，以及同机 VPS 公网只读部署（Pattern A，5 分钟自动同步）运维手册。

SecKB 现为**单仓库三域**开源知识库：`redteam`（攻击技术）、`blueteam`（加固 / 检测 / 应急响应）、`compliance`（合规控制项与审计证据）。

---

## 一、环境准备与安装

### 1.1 安装 Bun（若本机尚未安装）
```bash
curl -fsSL https://bun.sh/install | bash
export PATH="$HOME/.bun/bin:$PATH"
bun --version   # 需要 >= 1.4
```

### 1.2 安装依赖与基础校验
```bash
cd ~/askcyber
bun install
bun test              # 100% 离线 $0 单元测试
bun run typecheck     # TypeScript 类型检查
```

---

## 二、配置文件说明（`seckb.config.json`）

配置文件位于 [seckb.config.json](../seckb.config.json)，**严禁在里面填写任何 API Key**（所有密钥均通过环境变量注入）。

```json
{
  "vaultDir": "./kb",
  "dataDir": "./data",
  "textbookSubdirs": ["Books"],
  "publicSubdirs": ["Public"],
  "ignoreDirs": [".obsidian", ".trash", ".git", "Templates", "Attachments", "Daily"],
  "embedding": {
    "baseUrl": "https://api.siliconflow.cn/v1",
    "model": "BAAI/bge-m3",
    "dimensions": 1024
  },
  "llm": {
    "baseUrl": "https://opencode.ai/inference/go/anthropic",
    "model": "deepseek-v4.1-flash"
  },
  "publish": {
    "publicDbPath": "./data/public-kb.sqlite",
    "publicCardsDir": "./data/public-cards"
  },
  "tagAliases": {
    "linux_priv_escaltion": "privesc/linux",
    "foothold/smtp-usre-enum": "foothold/smtp-user-enum",
    "foothold/command_injecti": "foothold/command-injection",
    "LFI/directory_travesal": "vuln/path-traversal",
    "esay_wp_smtp": "vuln/easy-wp-smtp",
    "postgre": "service/postgresql",
    "cren": "credentials"
  }
}
```

> **重要路径约定（知识库位于仓库内 `./kb`）**：
> ```text
> kb/Public/redteam/      攻击技术、靶场 / CTF Writeup        -> 公开发布
> kb/Public/blueteam/     加固基线、检测规则、应急响应        -> 公开发布
> kb/Public/compliance/   合规控制项 + 审计证据               -> 公开发布
> kb/Private/             个人私有笔记（已被 .gitignore 忽略，绝不导出、绝不提交）
> ```
> - `vaultDir` 填 **`./kb`**，配合 `publicSubdirs: ["Public"]`：只有 `kb/Public/` 下的 `.md` 才会识别为 `visibility: "public"` 并在 `publish` 时导出；`kb/Private/` 与其它目录一律为 `personal`；
> - **切勿**把 `vaultDir` 写成 `./kb/Public`，否则相对路径不含 `Public/` 前缀，所有文档会被当成 `personal` 导致导出 0 条；
> - **域（domain）判定优先级**：Frontmatter `seckb_domain` > 路径片段（`blueteam/` → blueteam，`compliance/` → compliance，`redteam/` → redteam）> 默认 `redteam`；
> - 任意目录下的 `README.md` 不会入库，可用于说明目录用途；新笔记请从 `templates/`（`redteam.md` / `blueteam.md` / `compliance.md`）复制，贡献规则见 [CONTRIBUTING.md](../CONTRIBUTING.md)；
> - Linux 路径严格区分大小写，目录名保持 `kb/Public`、`kb/Private`（大写 P）。
>
> **从旧版 `/home/ubuntu/RAG` 迁移**：把私有笔记移入 `kb/Private/`，确认已脱敏、可公开的笔记按域移入 `kb/Public/<domain>/`；已有的 `./data/kb.sqlite` 在下次 `sync` / `serve` 打开时会自动补加 `domain` 列（旧数据默认 `redteam`），随后执行一次 `sync && publish` 即可。

### 字段逐项解释
| 字段 | 说明 |
| :--- | :--- |
| `vaultDir` | 知识库根目录（当前为仓库内 `./kb`，公开文档放于 `kb/Public/{redteam,blueteam,compliance}/`，私有笔记放于 `kb/Private/`）。**全程只读访问**，程序不会往该目录写入任何文件。 |
| `dataDir` | 所有输出物存放目录（默认 `./data`），包含 `kb.sqlite`、`public-kb.sqlite`、`distilled/*.json`、`quality-report.json`。 |
| `textbookSubdirs` | 教材类子目录（如 `["Books"]`），其下文档自动走 `H2/H3` 面包屑切分，不调用 LLM 改写。 |
| `publicSubdirs` | 允许公网只读发布的子目录（如 `["Public"]`）。未命中该目录且无 Frontmatter 显式声明的文档，默认均为 `personal`（绝不导出到公网库）。 |
| `ignoreDirs` | 扫描时跳过的目录名（默认忽略 `.obsidian`、`.trash`、`.git`、日记/模板/附件目录）。 |
| `embedding` | OpenAI 兼容的向量接口配置，默认 `BAAI/bge-m3`（1024 维，中英混排表现优秀，未来可无痛切至本地 Ollama `bge-m3`）。 |
| `llm` | OpenAI 兼容的大模型接口配置，用于将杂乱 Writeup 蒸馏为结构化战术卡 JSON。 |
| `publish.publicDbPath` | `publish` 命令原子导出的公网只读库路径（默认 `./data/public-kb.sqlite`）。 |
| `publish.publicCardsDir` | `publish` 命令重建的公开卡片 Markdown 树（默认 `./data/public-cards`），供 Agentic Search 使用，见下方 Step 6。 |
| `tagAliases` | Obsidian 标签拼写纠错与同义归一化映射表。 |

### 单篇笔记 Frontmatter 精细控制（可选）
在任意 `.md` 文件顶部加入 YAML Frontmatter 可覆盖目录默认规则：
```yaml
---
seckb_ignore: true           # 跳过该文档，不入库
seckb_kind: textbook         # 强制按教材模式切片（writeup | textbook）
seckb_visibility: public     # 显式标记允许导出到公网只读库（personal | public）
seckb_domain: blueteam       # 覆盖目录推断的域（redteam | blueteam | compliance）
tags: [detection/ssh, hardening]   # 可选：与正文 #标签 合并并经 tagAliases 归一；也支持 `a, b` 逗号写法与 Obsidian 的 `- a` 多行列表
---
```

---

## 三、环境变量与 API Key 配置

在 `~/askcyber/.env` 中配置密钥（`.env` 已被 `.gitignore` 忽略，Bun 启动时会自动加载 `.env`）：

```bash
# 1. 云端 Embedding API Key（推荐 SiliconFlow 的 BAAI/bge-m3）
SECKB_EMBED_API_KEY="sk-your-siliconflow-key"

# 2. 云端 LLM 蒸馏 API Key：OpenCode Go 订阅的 API Key。请求走 Anthropic Messages 兼容接口
#    https://opencode.ai/inference/go/anthropic/v1/messages，默认模型 deepseek-v4.1-flash
#    （其原生接口为 chat-completions，由 OpenCode Console 自动转换到 Messages 格式）
SECKB_LLM_API_KEY="your-opencode-go-key"

# 3. 可选：服务监听端口（默认 4200）
PORT=4200
```

> **零成本离线体验模式**：如果暂未设置 `SECKB_EMBED_API_KEY` 或 `SECKB_LLM_API_KEY`，程序仍可 100% 跑通（自动降级为本地词袋向量 + 规则启发式蒸馏 `$0`），但**中文跨语种语义召回会明显弱于 `BAAI/bge-m3` + LLM 蒸馏**。建议正式建库时至少配置 `SECKB_EMBED_API_KEY`。

> **如何切换为本地 Ollama `bge-m3`（零锁定）**：只需把 `seckb.config.json` 中 `embedding.baseUrl` 改为 `"http://127.0.0.1:11434/v1"`、`model` 改为 `"bge-m3"`，设置 `SECKB_EMBED_API_KEY="ollama"`，已有 `kb.sqlite` 向量空间完全兼容。

---

## 四、核心运行命令（从体检到检索全流程）

确保已进入 `~/askcyber` 且 `bun` 在 `PATH` 中：

### Step 1 · 素材质量体检（不调任何 API）
```bash
bun run src/cli.ts audit
```
- 扫描 `vaultDir`，输出 `active` / `draft` / `skipped` 数量与平均质量分（报告中每篇文档带 `domain` 字段）；
- 生成详细报告 `./data/quality-report.json`，可快速定位空文件（如 `Meathead.md`）、草稿（如 `Chatty.md`）、断链图片与低分文档。

### Step 2 · 全量 / 增量清洗、脱敏、蒸馏并入库
```bash
# 首次建库或日常增量更新（仅处理新增/改动文件，未改动的 0 API 调用直接跳过）
bun run src/cli.ts sync

# 可选：不使用 LLM，先用 $0 启发式规则快速测试全链路
bun run src/cli.ts sync --heuristic

# 可选：大改清洗规则或更换 Embedding 模型后，强制全量重建
bun run src/cli.ts sync --full
```
- 每篇文档的蒸馏卡片同时保存至 `./data/distilled/<slug>.json`，可随时打开人工抽查脱敏与卡片质量。
- 三个域各用一套 LLM 提示词与 phase 枚举：redteam `recon|foothold|auth_bypass|lateral|privesc|evasion`，blueteam `hardening|detection|response`，compliance `control|audit_evidence`（三域共用 `concept`）。
- Agent-Ready 规则：靶场用户名 / 破解出的密码 / 原始哈希一律泛化为 `<USER>`、`<PASS>`、`<HASH>`；`commands[]` 只保留可执行的命令模板或验证命令（指纹类信息放入 `triggers[]`）；LLM 返回的 `title`、`summary`、`triggers`、`commands`、`rawExcerpt` 会再过一遍 `redact()`。
- 文档的 `domain` 变化（如移动目录或修改 `seckb_domain`）也会触发该文档在增量 `sync` 中重新处理。

### Step 3 · 跑黄金评测集（量化召回率与脱敏检查）
```bash
bun run src/cli.ts eval
```
输出内容包括：
- `Recall@1`、`Recall@3`、`Recall@5`、`MRR` 与未进 Top-3 的失败查询清单；
- 脱敏检查（断言卡片中 `192.168.*` 泄露数为 `0`）；
- 质量门禁断言（断言 `Meathead` 为 `skipped`、`Chatty` / `Bunyip` 为 `draft` 且卡片数为 `0`）。

> 注意：`eval.json` 中的黄金查询仍指向旧版私有靶场笔记（Peppo、Apex 等）。`vaultDir` 切到 `./kb` 后，需按 `kb/` 中的实际笔记改写 `eval.json`，否则召回率会偏低。

### Step 4 · 终端快速检索
```bash
bun run src/cli.ts search "SSH 登录后 rbash 没有 vi 怎么逃逸"
bun run src/cli.ts search "Responsive FileManager 9.13.4 目录遍历"
```

### Step 5 · 启动本地 Web UI + HTTP API（个人全量模式）
```bash
bun run src/cli.ts serve
```
- 默认监听 `http://127.0.0.1:4200`（包含 `personal` + `public` 卡片，支持展开脱敏原文 `rawExcerpt`）。
- 浏览器访问 `http://127.0.0.1:4200/` 即可在搜索框交互查询：搜索框上方是域切换（All / redteam / blueteam / compliance），下方的 phase 按钮随所选域变化，每张卡片带域徽标，`#stats` 显示各域卡片数；
- `GET /api/stats` 返回 `domains: { redteam, blueteam, compliance }`（各域 active 卡片数）；
- API 调用示例：
  ```bash
  # 1. 查看库状态与低分/草稿列表
  curl -s http://127.0.0.1:4200/api/stats | jq

  # 2. 混合检索卡片（domain / phase 均可选；返回的每条结果都带 domain 字段）
  curl -s -X POST http://127.0.0.1:4200/api/search \
    -H "content-type: application/json" \
    -d '{"query":"113 ident 枚举用户","topK":5}' | jq
  curl -s -X POST http://127.0.0.1:4200/api/search \
    -H "content-type: application/json" \
    -d '{"query":"SSH 暴力破解检测","domain":"blueteam","phase":"detection","topK":5}' | jq

  # 3. 查看单张卡片完整详情
  curl -s "http://127.0.0.1:4200/api/cards/<card_id>" | jq
  ```

### Step 6 · Agentic Search：卡片 Markdown 树（`cards/INDEX.md`）
除 HTTP API 外，SecKB 还会把每张 active 卡片镜像为独立的 Markdown 文件，编码 Agent 无需服务和向量，直接用 `rg` / glob / Read 检索：
```text
./data/cards/          每次 sync 结束时重建（全部 active 卡片，含 personal，仅本机）
./data/public-cards/   每次 publish 时重建（仅 public 卡片，kb/Private 永不出现）
  INDEX.md             2 行 Agent 使用提示 + 每卡一行表格：domain | phase | [标题](路径) | 来源
  <domain>/<phase>/<标题-slug>-<hash6>.md   YAML Frontmatter（id、domain、phase、source、ports、services、tags）+ 摘要、触发特征、命令；不含 rawExcerpt
```
```bash
rg -il "sshd" data/public-cards/blueteam
ls data/public-cards/compliance/audit_evidence/
```
- 每次重建都会先删除旧目录，已删除或移动的笔记不会残留孤儿卡片；
- 安全保护：若目标目录非空且不含 `INDEX.md`（即不是卡片树），程序会拒绝清空并报错，防止 `publicCardsDir` 配错时误删文件。

---

## 五、全链路逻辑图、双数据库分工与日常更新指南

### 5.0 全链路操作逻辑图

```mermaid
flowchart TD
    subgraph Input["1. 原始素材目录 kb/（程序只读）"]
        Priv["kb/Private/domain/\n杂乱原稿 / 私有笔记\n(.gitignore 忽略，绝不进 Git)"]
        Pub["kb/Public/domain/\n干净公开卡片 / 社区 PR\n(Git 追踪，公开发布源)"]
    end

    Sync["2. 运行 bun run src/cli.ts sync\n清洗 -> 日志折叠 -> 脱敏 -> LLM/规则蒸馏 -> Embedding"]

    subgraph LocalOut["3. 本机全量产物 data/（含 Public + Private）"]
        FullDB[("data/kb.sqlite\n全量主库 + rawExcerpt")]
        FullCards["data/cards/\n全部卡片 Markdown 树\n(visibility: personal | public)"]
        Distill["data/distilled/*.json\n本地调试快照（自动维护）"]
    end

    Review["4. 人工筛选（仅针对 Private 洗出的卡）\n用 rg -l '^visibility: personal$' data/cards/ 挑卡\n① 删 id/visibility/source 拷进 kb/Public/\n② 删掉 kb/Private/ 对应原稿（防重复）"]

    LocalServe["本机全量预览\nbun run src/cli.ts serve\n(读 kb.sqlite，含 Private + 原文)"]

    PubCmd["5. 运行 bun run src/cli.ts publish\n严格只导出 visibility='public' 且 active\n（kb/Private 永远不会导出）"]

    subgraph PubOut["6. 公网只读产物（零 Private、零 rawExcerpt）"]
        PubDB[("data/public-kb.sqlite\n公网只读库")]
        PubCards["data/public-cards/\n公开 Agentic Search 卡片树 + INDEX.md"]
    end

    PubServe["公网只读服务\nREADONLY=1 bun run src/cli.ts serve\n(5 秒 inode 自动热重载，无需重启)"]

    Priv --> Sync
    Pub --> Sync
    Sync --> FullDB
    Sync --> FullCards
    Sync --> Distill

    FullDB --> LocalServe
    FullCards -->|"只搬运 visibility: personal\n(已在 Public 的不动!)"| Review
    Review -->|"放入 kb/Public/ 并删 Private 原稿\n再跑 sync --heuristic"| Pub

    FullDB --> PubCmd
    PubCmd --> PubDB
    PubCmd --> PubCards
    PubDB --> PubServe
```

### 5.1 `./data/kb.sqlite` 与 `./data/public-kb.sqlite` 的区别

`./data/` 下存在**两套成对的产物**（主库 vs. 公网只读库），分工完全隔离：

| 文件 / 目录 | 生成命令 | 包含范围 | 是否含 `rawExcerpt` 原文 | 使用者 |
| :--- | :--- | :--- | :--- | :--- |
| **`./data/kb.sqlite`**（全量主库） | `bun run src/cli.ts sync` | `kb/Public/` + `kb/Private/` + `draft`/`skipped` 审计记录 | ✅ 保留（脱敏后原文片段） | 本机管理、`eval` 评测、本地 `serve`（不设 `READONLY=1`） |
| **`./data/public-kb.sqlite`**（公网只读库） | `bun run src/cli.ts publish` | **仅 `status='active'` 且 `visibility='public'`**（`kb/Private/` 绝不进入） | ❌ 彻底清空 | 线上公网 `READONLY=1 serve`（只读句柄打开，自动热切） |
| `./data/cards/` | `sync` 自动重建 | 与 `kb.sqlite` 一致（全部 `active` 卡片） | ❌ 不含 | 本机 Claude Code / 私有 Agent 做 Agentic Search |
| `./data/public-cards/` | `publish` 自动重建 | 与 `public-kb.sqlite` 一致（仅公开卡片） | ❌ 不含 | 公开 Agentic Search（`rg` / `glob` / `Read`） |

> **关键原则**：
> - `kb.sqlite` 是本地增量加工的“工作库”；`public-kb.sqlite` 是每次 `publish` 从 `kb.sqlite` 筛选脱敏后**原子新生成**的“发布快照”。公网服务只碰 `public-kb.sqlite`，永远不接触 `kb.sqlite` 和 `kb/Private/`；
> - **互斥防重复**：同一篇笔记在 `kb/` 下只放 `kb/Public/` 或 `kb/Private/` 其中一边（不要两边同时保留）；把 `kb/Private/` 洗出来的卡片拷进 `kb/Public/` 后，应移走或删除 `kb/Private/` 中对应的原稿，否则下次 `sync` 会导致本机 `kb.sqlite` 产生双份重复卡片。

### 5.2 后续 4 种常见更新场景怎么操作？

**唯一真相源原则**：发现某篇素材有误或需要补充步骤时，**直接修改 `kb/` 下的原始 `.md` 文件**（不要手动去改 SQLite）：

| 场景 | 执行步骤 | 发生了什么 |
| :--- | :--- | :--- |
| **1. 修改或新增公开笔记（`kb/Public/**`）** | 本地改 `.md` → 提 PR 合入 `main`（或本机直接执行 `bun run src/cli.ts sync && bun run src/cli.ts publish`） | `sync` 仅增量重跑改动的 `.md`（2~5 秒）更新 `kb.sqlite`；`publish` 原子重建 `public-kb.sqlite` 与 `public-cards/`；线上 `READONLY=1 serve` **5 秒内自动热重载，无需重启**。 |
| **2. 修改或新增个人私有笔记（`kb/Private/**`）** | 本机执行 `bun run src/cli.ts sync` | 仅更新本机 `kb.sqlite` 与 `./data/cards/`，无需跑 `publish`，绝不进 Git、绝不曝光到公网。 |
| **3. 升级蒸馏 Prompt / 更换 Embedding 模型 / 调整清洗规则** | 执行 `bun run src/cli.ts sync --full && bun run src/cli.ts publish` | 强制全量重算所有卡片与向量写入 `kb.sqlite`，再原子导出全新 `public-kb.sqlite`。 |
| **4. 仅需要把已有 `kb.sqlite` 重新导出公网库（不重跑蒸馏/向量）** | 直接执行 `bun run src/cli.ts publish` | `$0` 费用、0.1 秒从现有 `kb.sqlite` 重新生成 `public-kb.sqlite` 与 `public-cards/`。 |

> **PR 自动化流程**：向 `kb/Public/**` 提交 Pull Request 后，CI（`.github/workflows/pr-check.yml`）会自动跑 `bun test`、`typecheck`、`audit` 与私钥/Token 扫描；合并到 `main` 后，VPS 的 5 分钟 Cron 自动拉取并执行 `sync && publish`（见 6.4）。把原始杂乱笔记一键洗成公开卡片的贡献流程另见 [CONTRIBUTE-FROM-RAW-NOTES.md](./CONTRIBUTE-FROM-RAW-NOTES.md)。

---

## 六、同机 VPS 公网只读部署指南（Pattern A）

整体拓扑：
```text
贡献者 PR --> GitHub CI (test / typecheck / audit / 密钥扫描) --> 合并到 main
  --> VPS Cron 每 5 分钟 git pull --ff-only（HEAD 有变化才继续）
  --> bun run src/cli.ts sync      (写入 ./data/kb.sqlite)
  --> bun run src/cli.ts publish   (原子导出 ./data/public-kb.sqlite，不含 personal 与 rawExcerpt)
  --> systemd 常驻 READONLY=1 serve (127.0.0.1:4200，5 秒内自动热切新库)
  --> Caddy 自动 HTTPS 反代对外暴露
```

### 6.1 首次导出公网只读库
确认文档已放在 `kb/Public/{redteam,blueteam,compliance}/`（且 [seckb.config.json](../seckb.config.json) 中 `vaultDir` 为 `./kb`、`publicSubdirs` 包含 `"Public"`），然后执行：
```bash
cd ~/askcyber
bun run src/cli.ts sync
bun run src/cli.ts publish
```
执行后会在 `./data/public-kb.sqlite` 原子生成公网库（仅含 `status='active' AND visibility='public'`，保留 `domain`，且 `raw_excerpt` 已清空；`kb/Private/` 下的文档不会出现）。`publish` 输出会附带各域卡片数，例如 `{"redteam":0,"blueteam":4,"compliance":4}`，并同时重建 `./data/public-cards/`（公开卡片 Markdown 树 + `INDEX.md`）。

### 6.2 配置 `systemd` 常驻公网只读服务
创建 `/etc/systemd/system/seckb-public.service`：

```ini
[Unit]
Description=SecKB Public Read-Only Search Service
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/askcyber
Environment=PATH=/home/ubuntu/.bun/bin:/usr/local/bin:/usr/bin:/bin
Environment=READONLY=1
Environment=PORT=4200
EnvironmentFile=/home/ubuntu/askcyber/.env
ExecStart=/home/ubuntu/.bun/bin/bun run src/cli.ts serve
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

启用并查看状态：
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now seckb-public
sudo systemctl status seckb-public
```

> **零停机热更新说明**：以后每次执行 `bun run src/cli.ts publish`，`public-kb.sqlite` 会被原子替换成新 inode，`seckb-public` 服务在 **5 秒内自动关闭旧句柄并重载新库**，**无需 `systemctl restart`**。

### 6.3 配置 Caddy 自动 HTTPS 反向代理
在 `/etc/caddy/Caddyfile` 中添加：
```caddyfile
kb.yourdomain.com {
    reverse_proxy 127.0.0.1:4200
}
```
重载 Caddy：
```bash
sudo systemctl reload caddy
```
> 公网只读模式内置：**每 IP 每分钟 20 次查询限流（超限 429）**、**500 条查询向量内存缓存**、**4 KB 请求体上限**、**SQLite 只读句柄打开**。

### 6.4 配置 5 分钟自动同步 Cron（合并 PR 后自动上线）
编辑 `crontab -e`，每 5 分钟拉取本仓库；只有 `git pull` 让 `HEAD` 发生变化时才执行 `sync && publish`，没有新提交时不做任何处理、不调用任何 API：
```cron
PATH=/home/ubuntu/.bun/bin:/usr/local/bin:/usr/bin:/bin
*/5 * * * * cd /home/ubuntu/askcyber && (BEFORE=$(git rev-parse HEAD) && git pull --ff-only -q && [ "$BEFORE" != "$(git rev-parse HEAD)" ] && bun run src/cli.ts sync && bun run src/cli.ts publish) >> /home/ubuntu/askcyber/data/cron.log 2>&1
```
> - Bun 会自动加载仓库根目录的 `.env`，因此 Cron 中的 `sync` 同样能读到 `SECKB_EMBED_API_KEY` / `SECKB_LLM_API_KEY`；
> - 内容更新无需重启服务（5 秒内热切新库）；若拉取的提交修改了 `src/`，需执行 `sudo systemctl restart seckb-public` 加载新代码。

---

## 七、常见问题排查

| 现象 | 原因与处理方式 |
| :--- | :--- |
| 启动 `READONLY=1 serve` 报错打不开数据库 | 尚未生成 `./data/public-kb.sqlite`，先运行 `bun run src/cli.ts sync && bun run src/cli.ts publish`。 |
| `publish` 后显示 `0 public docs / 0 cards` | 检查是否误把 `vaultDir` 写成了 `./kb/Public`（应为 `./kb` 配合 `publicSubdirs: ["Public"]`），确认笔记位于 `kb/Public/<domain>/` 下且目录名大小写为 `Public`。 |
| 升级后 `READONLY=1 serve` 检索报 `no such column: c.domain` | 旧版 `public-kb.sqlite` 尚无 `domain` 列（只读模式不做迁移）。执行 `bun run src/cli.ts sync && bun run src/cli.ts publish` 重新导出即可（5 秒内自动热切）。 |
| 笔记被归到了错误的域 | 检查 Frontmatter `seckb_domain`（优先级最高，非法值会被忽略）及所在目录；修正后增量 `sync` 会自动重新处理该文档。 |
| PR 的 CI「Secret scan kb/Public」失败 | 笔记中出现了私钥头、`AKIA…` 或 `sk-…` 字样。请替换为 `<REDACTED_SECRET>` 等占位符后重新提交。 |
| 日志出现 `SECKB_EMBED_API_KEY not set` | 未加载到 Embedding Key，检查 `.env` 或 shell 环境变量是否已导出。 |
| 更换了 Embedding 模型后检索分数异常 | 不同模型的向量空间不兼容，更换 `embedding.model` 后必须执行一次 `bun run src/cli.ts sync --full` 重算全库向量。 |
| `POST /api/search` 返回 `429` | 触发公网只读模式每 IP 20 req/min 限流；确认 Caddy 已透传 `X-Forwarded-For` 头（Caddy 默认自动透传）。 |
