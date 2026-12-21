# SecKB (`~/askcyber`) 配置与运行指南

本文档覆盖 `~/askcyber` 的完整配置说明、本地开发与验证命令、Obsidian 同步流程，以及同机 VPS 公网只读部署（Pattern A）运维手册。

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
  "vaultDir": "/home/ubuntu/RAG",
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
    "publicDbPath": "./data/public-kb.sqlite"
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

> **重要路径约定（当前所有公开文档放在 `/home/ubuntu/RAG/Public`）**：
> - `vaultDir` 必须填父目录 **`/home/ubuntu/RAG`**，配合 `publicSubdirs: ["Public"]`，这样 `/home/ubuntu/RAG/Public/` 下的所有 `.md` 才会自动识别为 `visibility: "public"` 并在 `publish` 时导出到公网只读库；
> - **切勿**把 `vaultDir` 直接写成 `/home/ubuntu/RAG/Public`，否则相对路径不含 `Public/` 前缀，所有文档会被当成 `personal` 导致导出 0 条；
> - Linux 路径严格区分大小写，注意保持磁盘目录名为大写的 `/home/ubuntu/RAG/Public`（与 [seckb.config.json](../seckb.config.json) 中的 `vaultDir` 完全一致）。

### 字段逐项解释
| 字段 | 说明 |
| :--- | :--- |
| `vaultDir` | Obsidian 仓库根目录（当前为 `/home/ubuntu/RAG`，公开文档放于其下的 `Public/` 子目录）。**全程只读访问**，程序不会往该目录写入任何文件。 |
| `dataDir` | 所有输出物存放目录（默认 `./data`），包含 `kb.sqlite`、`public-kb.sqlite`、`distilled/*.json`、`quality-report.json`。 |
| `textbookSubdirs` | 教材类子目录（如 `["Books"]`），其下文档自动走 `H2/H3` 面包屑切分，不调用 LLM 改写。 |
| `publicSubdirs` | 允许公网只读发布的子目录（如 `["Public"]`）。未命中该目录且无 Frontmatter 显式声明的文档，默认均为 `personal`（绝不导出到公网库）。 |
| `ignoreDirs` | 扫描时跳过的目录名（默认忽略 `.obsidian`、`.trash`、`.git`、日记/模板/附件目录）。 |
| `embedding` | OpenAI 兼容的向量接口配置，默认 `BAAI/bge-m3`（1024 维，中英混排表现优秀，未来可无痛切至本地 Ollama `bge-m3`）。 |
| `llm` | OpenAI 兼容的大模型接口配置，用于将杂乱 Writeup 蒸馏为结构化战术卡 JSON。 |
| `publish.publicDbPath` | `publish` 命令原子导出的公网只读库路径（默认 `./data/public-kb.sqlite`）。 |
| `tagAliases` | Obsidian 标签拼写纠错与同义归一化映射表。 |

### 单篇笔记 Frontmatter 精细控制（可选）
在任意 `.md` 文件顶部加入 YAML Frontmatter 可覆盖目录默认规则：
```yaml
---
seckb_ignore: true           # 跳过该文档，不入库
seckb_kind: textbook         # 强制按教材模式切片（writeup | textbook）
seckb_visibility: public     # 显式标记允许导出到公网只读库（personal | public）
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
- 扫描 `vaultDir`，输出 `active` / `draft` / `skipped` 数量与平均质量分；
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

### Step 3 · 跑黄金评测集（量化召回率与脱敏检查）
```bash
bun run src/cli.ts eval
```
输出内容包括：
- `Recall@1`、`Recall@3`、`Recall@5`、`MRR` 与未进 Top-3 的失败查询清单；
- 脱敏检查（断言卡片中 `192.168.*` 泄露数为 `0`）；
- 质量门禁断言（断言 `Meathead` 为 `skipped`、`Chatty` / `Bunyip` 为 `draft` 且卡片数为 `0`）。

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
- 浏览器访问 `http://127.0.0.1:4200/` 即可在搜索框交互查询；
- API 调用示例：
  ```bash
  # 1. 查看库状态与低分/草稿列表
  curl -s http://127.0.0.1:4200/api/stats | jq

  # 2. 混合检索战术卡
  curl -s -X POST http://127.0.0.1:4200/api/search \
    -H "content-type: application/json" \
    -d '{"query":"113 ident 枚举用户","topK":5}' | jq

  # 3. 查看单张卡片完整详情
  curl -s "http://127.0.0.1:4200/api/cards/<card_id>" | jq
  ```

---

## 五、日常修改 Obsidian 笔记后的增量更新

**唯一真相源原则**：发现某篇素材有误或需要补充步骤时，**直接修改 Obsidian 里的原始 `.md` 文件**：
1. 在 Mac Obsidian 修改并保存（通过 Obsidian Git 或 Syncthing 自动同步到本机 `vaultDir`）；
2. 在 Ubuntu 上执行：
   ```bash
   cd ~/askcyber
   # 如果用 Git 同步，先拉取：
   # git -C /home/ubuntu/RAG pull --ff-only
   bun run src/cli.ts sync       # 仅重跑改动的 1 篇（约 2~5 秒）
   bun run src/cli.ts publish    # 更新公网只读库（自动导出 /home/ubuntu/RAG/Public 下的文档）
   ```

---

## 六、同机 VPS 公网只读部署指南（Pattern A）

整体拓扑：
```text
Mac Obsidian --(Obsidian Git 私有库 / Syncthing)--> Ubuntu VPS vaultDir (只读)
  --> bun run src/cli.ts sync      (写入 ./data/kb.sqlite)
  --> bun run src/cli.ts publish   (原子导出 ./data/public-kb.sqlite，不含 personal 与 rawExcerpt)
  --> systemd 常驻 READONLY=1 serve (127.0.0.1:4200，5 秒内自动热切新库)
  --> Caddy 自动 HTTPS 反代对外暴露
```

### 6.1 首次导出公网只读库
确认文档已放在 `/home/ubuntu/RAG/Public/`（且 [seckb.config.json](../seckb.config.json) 中 `vaultDir` 为 `/home/ubuntu/RAG`、`publicSubdirs` 包含 `"Public"`），然后执行：
```bash
cd ~/askcyber
bun run src/cli.ts sync
bun run src/cli.ts publish
```
执行后会在 `./data/public-kb.sqlite` 原子生成公网库（仅含 `status='active' AND visibility='public'`，且 `raw_excerpt` 已清空）。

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

### 6.4 可选：配置定时同步 Cron（Git 同步方式）
编辑 `crontab -e`，例如每 10 分钟自动拉取私有 Obsidian Git 仓库并增量更新公网库：
```cron
*/10 * * * * cd /home/ubuntu/askcyber && git -C /home/ubuntu/RAG pull --ff-only >/dev/null 2>&1 && /home/ubuntu/.bun/bin/bun run src/cli.ts sync && /home/ubuntu/.bun/bin/bun run src/cli.ts publish >> /home/ubuntu/askcyber/data/cron.log 2>&1
```

---

## 七、常见问题排查

| 现象 | 原因与处理方式 |
| :--- | :--- |
| 启动 `READONLY=1 serve` 报错打不开数据库 | 尚未生成 `./data/public-kb.sqlite`，先运行 `bun run src/cli.ts sync && bun run src/cli.ts publish`。 |
| `publish` 后显示 `0 public docs / 0 cards` | 检查是否误把 `vaultDir` 写成了 `/home/ubuntu/RAG/Public`（应为 `/home/ubuntu/RAG` 配合 `publicSubdirs: ["Public"]`），并确认 Linux 路径大小写（`RAG` vs `rag`）完全一致。 |
| 日志出现 `SECKB_EMBED_API_KEY not set` | 未加载到 Embedding Key，检查 `.env` 或 shell 环境变量是否已导出。 |
| 更换了 Embedding 模型后检索分数异常 | 不同模型的向量空间不兼容，更换 `embedding.model` 后必须执行一次 `bun run src/cli.ts sync --full` 重算全库向量。 |
| `POST /api/search` 返回 `429` | 触发公网只读模式每 IP 20 req/min 限流；确认 Caddy 已透传 `X-Forwarded-For` 头（Caddy 默认自动透传）。 |
