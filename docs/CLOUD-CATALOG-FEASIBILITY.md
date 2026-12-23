# 图书馆目录「云端数据库」可行性调查（D1 + Workers + 免费图数据库）

> 调查日期：2026-12-23 · 目标域名：`sustechvibecoding.cloud`
> 数据源：`data/library-catalog/`（188,512 书目，v3.1，manifest 总计 131 MB / 目录 176 MB）

## 0. 结论（先看这里）

- **推荐路线（可行）**：Cloudflare **Workers Paid（$5/月）+ D1 + Vectorize + R2**，图查询用 D1 递归 CTE 完成；外部图数据库**不是必需**。
  - 关键词检索：D1 **FTS5**（D1 原生支持 FTS5 虚拟表）。
  - 语义检索：**Vectorize**（188,512×384 int8 现有向量转 float32 存入 = 72.4M stored dims，Free 档 5M 不够 → 必须 Paid）。
  - 图（GraphRAG topic 层）：5,507 节点 / 105,414 边，D1 邻接表 + 递归 CTE 完全够用；**kNN 图 1,885,120 边**放进外部免费图库会超配额（Neo4j Aura Free 上限 400k rels），只放 D1。
  - 原始大文件（cards.jsonl.gz、tfidf、embeddings_int8.bin）：放 **R2**（Free 10 GB），不占 D1 的 10 GB。
- **Workers 的瓶颈不是 CPU，而是档位**：Free 档 CPU **10 ms/请求**、subrequest 50、D1 500 MB/库、Vectorize stored 5M dims，全都不够；**$5/月 Workers Paid**（CPU 默认 30 s，可调至 5 min）后全部解决。
- **外部免费图数据库（Neo4j Aura Free 等）只适合 topic 层的 demo**：200k 节点 / 400k 关系可装下 5,507 + 105,414，但 72 h 无活动自动暂停、仅 GCP us-central1、不含 1.885M 条 kNN 边 → 不建议作为主存储（双写/一致性成本大于收益）。
- **域名实测（2026-12-23）**：zone 已生效在 CF（Free plan，NS `cesar/lola.ns.cloudflare.com`，今晨 02:40 UTC 创建，原注册商 Spaceship）。**存在 2 条转移继承的 proxied A 记录（54.149.79.189、34.216.117.25，AWS us-west-2）**，上云前必须删除，否则新域名流量会代理到未知源站。
- **当前 CF API token 权限不够**：`zones/dns/workers` 可读写，**D1 401、Vectorize 403、R2 403**。需新开 token（D1:Edit、Vectorize:Edit、R2:Edit、Workers Scripts:Edit）或在 Dashboard 开通产品。

---

## 1. 域与账号实测（CF API）

调 `api.cloudflare.com/client/v4`（`--noproxy '*'`，凭据 `~/go/.secrets/cf-token.txt`）：

| 项 | 值 |
|---|---|
| zone id | `6bbe0461ba0e5a4c925d0ba9672c3f3c` |
| zone status | `active`（Free Website 计划，full setup） |
| name_servers | `cesar.ns.cloudflare.com`, `lola.ns.cloudflare.com` |
| created_on | `2026-12-23T02:40:53Z`（activated 02:47:30Z） |
| original name servers | `launch1/launch2.spaceship.net`（Spaceship 注册商） |
| 现有 DNS | `A sustechvibecoding.cloud → 54.149.79.189`、`A sustechvibecoding.cloud → 34.216.117.25`（均 **proxied=true**，AWS us-west-2，**遗产记录，需删除**） |
| account | `4777d8bbe5f8bef00d909c2fcbe12d65`（12612911@mail.sustech.edu.cn's Account） |
| 现有 Workers 脚本 | `cf-relay`, `hazelink-rc`, `hazelink-site`, `study-site`（4 个） |
| workers.dev 子域 | `cfrelay-1dadab` |
| 现有 workers/domains | `relay.hazelink.pro`, `hazelink.pro`, `study.hazelink.pro` |
| KV / Queues | KV 1 个 `hazelink-rc`；Queues 0 |
| 当前 token 权限 | `#zone_settings:r/w #dns_records:r/w #worker:r/w #ssl:read #page_shield:r/w` —— **D1 401 / Vectorize 403 / R2 403 / Pages 403 / KV 仅 list 可见** |

## 2. 数据体量（实测）

| 文件 | 大小 | 形状 |
|---|---:|---|
| `cards.jsonl.gz` | 10.0 MB（解压 **68.3 MB**） | 188,512 行书卡 JSON（avg 362 B） |
| `embeddings_int8.bin` | 72.4 MB | 188,512 × 384 int8（bge-small-zh-v1.5 → PCA 384） |
| `embeddings_scale.f32.bin` | 0.75 MB | 188,512 f32 |
| `knn_indices/indptr/sims` | 7.5 + 0.75 + 1.9 MB | **1,885,120 条语义边**（10/书） |
| `labels.db` | 25.5 MB | SQLite `label(mms, seq, lib, sub, shelf, call)` **221,767 行** |
| `topics/nodes.json` | 0.73 MB | **5,507 topic 节点** |
| `topics/edges.csr.npz` | ~1 MB | **105,414 条 topic 边**（indptr 5508, types 位掩码） |
| `topics/card_topics.jsonl` | 9.6 MB | 188,512 行（每书 top-5 主题） |
| `tfidf/*` | 34 MB | 词表 338,358 / nnz 3,665,655（CSR） |
| `clusters.json` / `shelves.json` / `subjects.json` | 0.4 MB | 400 簇 / 416 架 / 38+10 学科 |

## 3. Cloudflare 平台约束（2026-12-23 官方文档核对）

**D1**（`d1/platform/limits`, `d1/platform/pricing`）

| 项 | Free | Workers Paid ($5/月) |
|---|---|---|
| 单库最大 | **500 MB** | **10 GB** |
| 账号总存储 | 5 GB | 1 TB（首 5 GB 含，超出 $0.75/GB·月） |
| rows read | 5M / 天 | 首 25B / 月，超出 $0.001/M |
| rows written | 100k / 天 | 首 50M / 月，超出 $1/M |
| 单行 / SQL / 查询时长 | 2 MB / 100 KB / 30 s | 同左 |
| 每 Worker 调用 D1 查询数 | 50（=subrequest 上限） | 1000 |
| 并发模型 | 单库单线程，逐条执行 | 同左 |

- D1 支持 SQLite **FTS5**（含 `fts5vocab`）与 R*Tree 虚拟表。
- 单实例单线程：吞吐 ≈ 1 / 平均查询耗时。

**Workers**（`workers/platform/limits`）

| 项 | Free | Paid |
|---|---|---|
| CPU 时间/请求 | **10 ms** | 30 s 默认（可调至 5 min；cron ≥1h 间隔为 15 min） |
| 请求数 | 100k / 天 | 无限制 |
| subrequest / 调用 | 50 | 10,000 |
| 内存 | 128 MB | 128 MB |
| Worker 体积 / 启动 | 64 MiB / 1 s | 同左 |

**Vectorize**（`vectorize/platform/limits`, `pricing`）：单索引上限 20M 向量、1536 维 float32、meta 10 KiB；
Free = 30M queried dims/月 + **5M stored dims**；Paid = 50M queried + 10M stored 含，超出 $0.01/M queried、$0.05/100M stored、100 索引（Free 上限）。

**Workers AI**：免费 **10,000 neurons/天**；`@cf/baai/bge-m3` 与 `@cf/qwen/qwen3-embedding-0.6b` 均 1075 neurons / 1M input tokens。

## 4. 数据落位方案与配额核算

### 4.1 D1（关系 + FTS5 + 图）

| 表（拟） | 行数 | 体积估算 |
|---|---:|---:|
| `cards`（mms PK, title, creator, publisher, year, language, type, hc, loc, cn, cls, cls2, src, cluster） | 188,512 | ~90–120 MB（含索引） |
| `labels`（mms, seq, lib, sub, shelf, call） | 221,767 | ~25–30 MB |
| `knn_links`（mms, rank, neighbor_mms, sim）+ 索引 | 1,885,120 | ~70–100 MB |
| `topics`（5,507）/ `topic_edges`（105,414） | 110,921 | ~5 MB |
| `card_topics`（可并入 cards JSON 列） | 188,512 | ~4–8 MB |
| `cards_fts`（FTS5 on title/creator/publisher/…） | 188,512 | ~80–150 MB |
| 合计 | — | **≈ 300–450 MB（紧贴 Free 500 MB 上限，且会随增量增长）** |

→ **Free 档不可靠，建议 Workers Paid（10 GB/库）**。

### 4.2 Vectorize（语义检索）

- 现有 384 维：stored = 188,512 × 384 = **72.39M dims**（Free 5M → 不够；Paid 首 10M 含，超出 62.4M dims × $0.05/100M ≈ **$0.03/月**）。
- 每查询 384 dims，1 万次/月 = 3.84M queried dims，远低于 Paid 50M 含额。
- 如迁移到 Workers AI `bge-m3`（1024 维）：stored ≈ 193M dims ≈ **$0.09/月**；重算 188,512 条 embedding ≈ 11–23M tokens ≈ 12k–25k neurons → Free 10k/day 约 2–3 天，或 Paid 约 $0.15–0.3。
- 可保留现有 int8 向量（带 scale 量化）转 float32 直接 upsert，无需重算；查询向量须用同一 bge-small-zh-v1.5 模型（本地/外部 API 生成），或干脆换 bge-m3 重算。

### 4.3 R2（对象存储）

- `cards.jsonl.gz`(10MB) / `tfidf/`(34MB) / `embeddings_int8.bin`(72MB) / `topics/`(12MB) 原样放 R2：Free 10 GB，**不计入 D1 配额**，Worker 可 `env.BUCKET.get()` 取回（例如离线/导出/重建）。
- 注意 R2 需 Dashboard 开通（当前 token 403）。

### 4.4 图 / GraphRAG：为什么不需要外部图数据库

- 该库的「大」是**向量 + 边数量**，不是节点数：5.5k 节点、105k topic 边对 SQLite 递归 CTE 是毫秒级；真正的 1.885M 是 kNN 边，但它是**按书查 10 个邻居**的定长表（一次按主键查 10 行），不需要图遍历引擎。
- **Workers CPU 不是瓶颈**：CPU 只对计算计费/限流，I/O（D1 查询、fetch）不算 CPU；Paid 档 30 s 默认，足够 D1 递归 CTE（D1 单查询硬上限 30 s）+ 一次 LLM 调用（fetch 等待不计 CPU）。Free 档 10 ms 才是不够的那一档。
- **免费图数据库比较**：

| 产品 | 免费档 | 能否装下 | 备注 |
|---|---|---|---|
| **D1 递归 CTE**（推荐） | Workers Paid $5/月 | 105,414 边 ✔ | 与 cards 同库，无第二份真源；30 s 查询墙 |
| Neo4j AuraDB Free | **200k 节点 / 400k 关系**，GCP us-central1 only，72 h 无活动自动暂停 | topic 层 ✔（105k/400k = 26%）；kNN 1.885M ✘ | HTTPS Query API 可从 Worker fetch；需 keepalive；延迟高 |
| FalkorDB Cloud Free | 100 MB，无 TLS/持久化/自动备份（社区汇总） | 勉强 | 不适合生产 |
| Memgraph | 免费档/30 天试用，Community 可自托管 | n/a | 需自建服务器 |
| SurrealDB Cloud | 有 free tier（限额未在官方页写死） | 未验证 | 若走此线先核实 |

→ **建议**：D1 作为唯一图存储；若以后要做 topic 图的可视化/多跳分析，再考虑把 **topic 层**（5,507 / 105,414）同步到 Neo4j Aura Free，kNN 边永远留 D1。

## 5. 每周 GitHub Actions 幂等增量（现状 + 要补的）

**现状**（fork 已带 `.github/workflows/library-refresh.yml`）：

- 触发：`cron: '30 19 * * 0'`（= 周一 03:30 CST）+ `workflow_dispatch`（`min_interval` 默认 0.20 s = 5 req/s、硬下限 0.18 s；`max_requests` 默认 3000）。
- 步骤：checkout → Python 3.11 + `tools/library-crawler/requirements.txt` → 取现有目录（`vars.CATALOG_URL` 或仓库内 `data/library-catalog`）→ `--self-test` → `refresh_catalog.py` 产出 `cards_delta.jsonl` / `card_topics_delta.jsonl` / `vocab_gap_report.json` / `manifest.json` → upload artifact（30 天）。
- **目前没有写云端的步骤**（只产 delta 包/可选提交分支）。

**要补的发布步骤**（建议）：

1. Repo secrets：`CF_ACCOUNT_ID`、`CF_API_TOKEN`（D1:Edit + Vectorize:Edit + Workers Scripts:Read），vars：`D1_DATABASE_ID`、`VECTORIZE_INDEX`。
2. 在 refresh 步骤后新增 `publish`：
   - 读 `OUT/manifest.json` 的 `new_updated_mms`（增量集合）；
   - `POST /accounts/{acc}/d1/database/{db}/query` 用 `INSERT … ON CONFLICT(mms) DO UPDATE` **幂等** upsert（D1 HTTP API 支持 batch；单批 ≤ 100KB SQL / 每行 ≤ 2MB）；
   - 仅对新增/变更 mms：向量 upsert（`POST /accounts/{acc}/vectorize/v2/indexes/{idx}/upsert`，1000/批）——embedding 可用 Workers AI `bge-m3`（10k neurons/天，周增量几百条 → 可忽略）；
   - `knn_links`：新书的 10 邻居可用 Vectorize `queryById` 取；旧书邻居如不追求精确可不回填（或周度对增量 mms 重算）；
   - 版本游标（`manifest.version` / `generated_at`）写进 D1 `meta` 表，重复执行必然 no-op。
3. 礼貌与配额：周 3000 请求、0.2 s 间隔，远低于站点红线；D1 写入周增量 < 100k rows/天免费额度。
4. GitHub 免费额度：public repo Actions 不限时长；private repo 2000 min/月，本流水线约 5–20 min/周。

## 6. 阻塞项 / 待办

1. **删掉遗产 A 记录**（`sustechvibecoding.cloud` 两条 proxied A → 54.149.79.189 / 34.216.117.25），确认 zone 无其他继承记录。
2. **新建 CF API token**（或 Dashboard 建）：D1:Edit、Vectorize:Edit、R2:Edit、Workers Scripts:Edit、Workers KV:Edit；当前 token 做不到。
3. **升至 Workers Paid（$5/月）**（D1 10 GB/库 + 30 s CPU + Vectorize 存储）。
4. Dashboard 开通 R2（免费 10 GB）。
5. 建 D1 库 + Vectorize 索引（dim 384 或 1024，metric cosine）。
6. Worker 绑定域名：workers/domains 或 Custom Domain 绑 `sustechvibecoding.cloud`（绑定前需删冲突 A 记录）。
7. 嵌入模型二选一：保留 bge-small-zh-v1.5（需在 Worker 侧能生成同模型查询向量）或换 Workers AI `bge-m3`（全托管，需一次性重算 188k 条）。
8. Worker 体积红线 64 MiB：**不能**把 72 MB embeddings 打包进 Worker，必须走 Vectorize/R2。
