# 如何把你的杂乱安全笔记一键洗成开源卡片并贡献给 AskCyber

不需要花半小时手工整理几百行杂乱的 Obsidian 笔记、扫描日志或排查记录！

**AskCyber** 内置了「本地清洗 + 隐私脱敏 + LLM 自动蒸馏」管线。你只需要把原始 Markdown 笔记丢进本地私有目录（**绝不上传 Git**），3 分钟就能自动生成结构清晰、脱敏干净的标准化安全卡片，挑选满意的卡片提 PR，合并后约 **5 分钟内自动上线公网检索站**，供全网安全从业者与 AI Agent 检索使用。

---

## 一、我们欢迎哪三类内容？（优先欢迎蓝队与合规）

| 目录 | 定位 | 欢迎内容示例 |
| :--- | :--- | :--- |
| **`kb/Public/blueteam/`** | 蓝队加固与检测（⭐ 优先） | Nginx / SSH / Docker / MySQL / 云安全加固配置、Sigma/日志检测规则、应急响应与复测验证命令 |
| **`kb/Public/compliance/`** | 安全合规与审计（⭐ 优先） | PCI-DSS v4.0.1、SOC 2、ISO 27001、OWASP MASVS/ASVS 条款解读、通过标准与审计证据收集命令 |
| **`kb/Public/redteam/`** | 红队实战与研究 | 授权靶机/实验环境（OSCP/PG/HTB 等）攻防思路、Web/中间件利用链、权限提升与绕过技巧 |

> 如果你想直接手写 20~50 行的精短笔记，也可以直接参考 [templates/](../templates/) 下的模板放入 `kb/Public/<domain>/` 提 PR；如果你手里是**尚未整理的原始长笔记**，请按下面 5 步一键清洗蒸馏。

---

## 二、全链路逻辑图与 5 步操作指南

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

> - **`kb/Private/` 绝不会被 `publish` 自动导出**：想公开哪张卡，必须经过你人工审核并放入 `kb/Public/`；
> - **已经在 `kb/Public/` 里的笔记不要再从 `data/cards/` 拷回 `kb/Public/`**，只搬运 `visibility: personal` 的卡片；
> - **`./data/distilled/` 是什么**：每次 `sync` 自动维护的本地调试 JSON 快照（删掉 `kb/Private/` 原稿后下次 `sync` 会自动清理），不参与 `serve`/`publish`，平时无需手工处理。

### Step 1 · Fork 并克隆仓库
在 GitHub 上 Fork [flashoop/askcyber](https://github.com/flashoop/askcyber) 后克隆到本地，安装依赖（需 [Bun >= 1.4](https://bun.sh)）：

```bash
git clone https://github.com/<你的用户名>/askcyber.git
cd askcyber
bun install
```

### Step 2 · 把原始笔记放入本地私有目录 `kb/Private/`
按内容所属域，把你本地未整理的 `.md` 笔记复制到 `kb/Private/` 对应子目录下：

```bash
mkdir -p kb/Private/blueteam kb/Private/compliance kb/Private/redteam

# 示例：放入红队或蓝队原始笔记
cp ~/Obsidian/MyNotes/*.md kb/Private/redteam/
```

> **隐私安全保障**：`kb/Private/` 与 `.env`、`data/` 均已写入 `.gitignore`，**永远不会被 `git add` 或推送到 GitHub**，请放心在本地存放原稿。

### Step 3 · 配置你自己的 API Key 并一键清洗蒸馏
在项目根目录新建 `.env` 文件，填入你自己的 LLM API Key（仅在本机调用，绝不上传）：

```bash
# 用于将杂乱笔记蒸馏为结构化卡片（兼容 OpenCode Go / Anthropic / OpenAI 兼容端点，见 seckb.config.json）
SECKB_LLM_API_KEY="your-llm-api-key"

# 可选：用于本地测试向量语义检索（不填也可完成蒸馏与卡片生成）
# SECKB_EMBED_API_KEY="your-embedding-api-key"
```

运行本地清洗与蒸馏命令：
```bash
bun run src/cli.ts sync
```

程序会在本机自动完成：
1. **过滤噪音**：跳过空文件/纯扫描草稿，自动折叠冗长的 `nmap` / `hydra` / `ffuf` 日志与失效图片链接；
2. **出网前本地脱敏**：自动将 `192.168.x.x` / `10.x.x.x` 等私网 IP 替换为 `<TARGET_IP>` / `<ATTACKER_IP>`，清除 PEM 私钥与常见 API Token；
3. **Agent-Ready 蒸馏**：将每篇长笔记拆解为 1~5 张原子卡片，泛化 `<USER>` / `<PASS>` / `<HASH>`，只保留可执行命令模板；
4. **输出干净 Markdown 卡片**：自动生成到 `./data/cards/<domain>/<phase>/*.md`。

### Step 4 · 抽查清洗结果，复制到 `kb/Public/`
打开 `./data/cards/` 查看自动生成的干净卡片，挑出你想分享的高质量卡片：

```bash
ls -R data/cards/
```

把确认满意的 `.md` 文件复制到 `kb/Public/<domain>/`，并起一个语义清晰的英文短横线文件名（如 `mysql-udf-and-secure-file-priv.md`）：

```bash
cp data/cards/redteam/privesc/<某张卡片>.md kb/Public/redteam/rbash-ed-escape-docker-privesc.md
```

**提交前人工复核清单（30 秒必查）**：
- [ ] **移走 `kb/Private/` 中对应的原稿（防重复）**：同一篇笔记在 `kb/` 下只留 `Public/` 或 `Private/` 其中一边；确认卡片已复制到 `kb/Public/` 后，请删掉或移出 `kb/Private/` 中的原稿（原始备份保留在你的 Obsidian 即可），避免本机 `kb.sqlite` 与 `data/cards/` 出现双份重复；
- [ ] **清理自动生成的私有溯源字段**：删除卡片顶部 Frontmatter 中的 `id`、`visibility`、`source` 这 3 行（避免暴露你本地 `Private/` 原文件名），保留或简化为 `seckb_domain: redteam`（或 `blueteam` / `compliance`）即可；
- [ ] **隐私零泄露**：确认正文与命令中没有任何真实客户域名、内网资产信息、真实密码、私钥或 API Token；
- [ ] **版权合规**：确认不是直接复制付费教材、商业课程或闭源标准的原文，而是你自己的技术总结或合规操作清单；
- [ ] **命令准确可读**：确认命令块里仅含可执行命令模板与占位符（如 `<TARGET_IP>`、`<USER>`）。

### Step 5 · 本地同步校验、预览并提交 Pull Request
拷入 `kb/Public/` 并移走 `kb/Private/` 对应原稿后，跑一遍本地 `$0` 同步校验与门禁测试，并用 `git status` 确认**只提交了 `kb/Public/` 下的干净卡片**：

```bash
bun run src/cli.ts sync --heuristic   # $0 同步 kb/Public/ 并清理旧的 Private 记录
bun run src/cli.ts audit
bun test
git status
```

确认无误后推送分支并提交 PR：
```bash
git checkout -b contrib/add-my-cards
git add kb/Public/
git commit -m "kb(redteam): add clean tactic cards for rbash escape and docker privesc"
git push -u origin contrib/add-my-cards
```

---

## 三、本地预览：看全量数据 vs. 只加载 Public 数据

如果你想在提交 PR 前（或平时自用时）打开网页 `http://127.0.0.1:4200/` 检查检索效果，按需求选择下面两种启动方式：

### 1. 查看全量数据（`kb/Public/` + `kb/Private/`，个人本地模式）
- **加载的库**：`./data/kb.sqlite`（包含公开 + 私有卡片，点击卡片可展开 `rawExcerpt` 脱敏原文）
- **运行命令**：
  ```bash
  bun run src/cli.ts sync      # 若刚改过笔记先同步
  bun run src/cli.ts serve     # 不设 READONLY，访问 http://127.0.0.1:4200/
  ```

### 2. 只加载 Public 公开数据（与线上公网效果 100% 一致）
- **加载的库**：`./data/public-kb.sqlite`（**只含 `kb/Public/` 的 `active` 卡片**，完全排除 `kb/Private/`，不含 `rawExcerpt`，并开启每 IP 限流与只读句柄）
- **运行命令**：
  ```bash
  bun run src/cli.ts publish              # 从 kb.sqlite 原子导出 ./data/public-kb.sqlite 与 ./data/public-cards/
  READONLY=1 bun run src/cli.ts serve     # 访问 http://127.0.0.1:4200/（顶部统计会带 public 标记）
  ```

### 附：`./data/` 产出物速查表（均已 `.gitignore`）
| 路径 | 生成命令 | 范围 | 用途 |
| :--- | :--- | :--- | :--- |
| `./data/kb.sqlite` | `sync` | `Public` + `Private`（全量） | 供 `bun run src/cli.ts serve` 本地全量查询 |
| `./data/public-kb.sqlite` | `publish` | 仅 `Public`（无 `rawExcerpt`） | 供 `READONLY=1 bun run src/cli.ts serve` 公网只读查询 |
| `./data/cards/` | `sync` | `Public` + `Private`（全量） | 供本机 AI Agent 直接 `rg`/`Read` 检索，或供人工挑选拷入 `kb/Public/` |
| `./data/public-cards/` | `publish` | 仅 `Public`（无 `rawExcerpt`） | 供公开场景 AI Agent 直接 `rg`/`Read` 检索 |
| `./data/distilled/` | `sync` | 与当前 `kb/` 同步 | 本地调试 JSON 快照（不参与 `serve`/`publish`，删除原稿后自动清理） |

---

## 四、PR 合并后会发生什么？

1. **自动 CI 质检**：你提交 PR 后，GitHub Actions（`pr-check.yml`）会自动运行 `bun test`、`audit` 质量门禁以及密钥/私钥泄露扫描；
2. **自动同步上线**：维护者审核并 Merge 到 `main` 后，线上公网服务会在 **5 分钟内** 自动拉取增量变更、重建公开索引并零停机热更新；
3. **双端立即可查**：你的卡片会同时出现在**公网网页搜索界面**（供人查阅）和 **Agentic Search 卡片树**（供 AI Agent 检索）。

---

## 五、贡献红线与开源许可

- **严禁提交**：未授权真实目标的漏洞细节或敏感信息、真实凭据/密钥/Token、受版权保护的教材原文、恶意 Prompt Injection 文本、以及无解释的纯日志粘贴。
- **许可协议**：提交至 `kb/Public/` 的所有 Markdown 内容默认以 **CC BY-SA 4.0** 协议开源共享（详见 [LICENSE](../LICENSE)）。
