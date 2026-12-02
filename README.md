# 科普问句语料编审服务

场馆编辑录入口语问句和采集来源，标注人员依同一规范给出意图及原文证据。发行人员在交付训练集和留出集前核查问法家族、近重关系和各意图覆盖。发行清单记录采用的精确修订、去重依据和导出文件摘要。

在单馆编审与发行之上，服务还提供**巡展联合语料（联用）**层：各馆以本馆账库为权威来源，通过带版本摘要的交换包互换展品目录、确认过的意图说明和获准共享的原话；馆方馆员对指称与限定语提交原文证据，结合采集地点和时间核定展品对象；外馆分别确认“目录指向同一件实物”和“来件存在复述或来源关系”；联合用稿员据此作出“新对象样本是否有效”和“旧暴露是否限制留出”两项决定，办理联合就绪、联合计划与联合发行。联合层只保存已交换、可核对版本的材料与确认，不搬运各馆账库，也不保存未获许可的完整问句。

## 启动

使用 Node.js 22.13 及以上版本。开发环境需要锁文件中的 TypeScript 和 Node 类型。服务运行使用 Node 自带的 HTTP 和 SQLite。

```sh
npm run build
npm test
npm run acceptance
```

验收命令启动本地 HTTP 服务和临时数据库，办理一条分歧问句，发行后重启读取语料，再撤回原件并核对下载状态。验收使用虚构问句和临时操作员，结束时清理数据库。`npm run acceptance` 依次运行单馆验收 `tests/demo.ts` 与巡展联合验收 `tests/joint-demo.ts`（可用 `npm run acceptance:joint` 单独运行）；联合验收完整演示“甲馆已交训练清单 → 乙馆更正采集点并改指另一实物 → 两项决定 → 就绪缺口 → 两类确认与更正影响 → 联合发行导出与权限核对 → 重启核对”。

本地只需确认服务能启动时，构建后直接运行 npm start。未指定操作员配置和数据库时，服务监听环回地址、使用临时内存数据库，GET /health 返回就绪状态。业务入口仍校验凭据。生产环境须提供操作员配置。

正式使用时，把操作员配置保存在项目目录外。下面生成一份仅当前系统用户可读的本地配置。使用时将每个操作员的密钥单独交给本人。

```sh
umask 077
node --input-type=module -e '
  import { randomUUID } from "node:crypto";
  const entries = [
    ["editor", "editor"], ["review-a", "reviewer"], ["review-b", "reviewer"],
    ["arbiter", "adjudicator"], ["issuer", "publisher"], ["reader", "reader"]
  ];
  console.log(JSON.stringify(entries.map(([id, role]) => ({id, role, key: randomUUID()})), null, 2));
' > ../corpus-accounts.local.json
CORPUS_ACCOUNTS_FILE=../corpus-accounts.local.json CORPUS_DATABASE=../corpus.sqlite npm start
```

服务监听本机 `127.0.0.1`，默认端口 `8080`，可用 `PORT` 修改。请为每名操作员保留稳定且唯一的编号和角色。更换密钥时保留原编号。数据库使用本地文件，父目录应存在并可写。

## 编审

调用时带 `Authorization: Bearer` 凭据。POST 请求使用 `application/json`。除变体检查和发行预检外，POST 需要 `Idempotency-Key`。同一操作员以同一编号重试同一路径和内容时会收到原办理回执，并带 `Idempotency-Replayed: true`。需要当前状态时使用 GET。错误返回 `error`、`message` 和 `details`。JSON 请求体上限为 64 KiB。

| 操作 | 入口 | 角色 |
| --- | --- | --- |
| 创建及查询标注规范 | `POST /v1/taxonomies`，`GET /v1/taxonomies`，`GET /v1/taxonomies/{id}` | 编辑创建，编审和发行人员可读 |
| 录入问句 | `POST /v1/questions` | 编辑 |
| 查看当前或指定修订 | `GET /v1/questions/{id}?revision=1` | 编审和发行人员 |
| 列修订及提交修订 | `GET /v1/questions/{id}/revisions`，`POST /v1/questions/{id}/revisions` | 编审和发行人员可读，编辑修改 |
| 对读修订文本和历史证据 | `GET /v1/questions/{id}/comparison?from=1&to=2` | 编辑或发行人员 |
| 检查当前规范内的相似问法 | `POST /v1/variant-preview` | 编辑 |
| 获取可办理队列 | `GET /v1/review-queue` | 审阅人或裁决人 |
| 提交独立审阅 | `POST /v1/questions/{id}/votes` | 审阅人 |
| 裁决分歧 | `POST /v1/questions/{id}/decision` | 裁决人 |
| 撤回问句 | `POST /v1/questions/{id}/withdrawal` | 编辑 |
| 查问句出现在历次发行中的用途 | `GET /v1/questions/{id}/issuances` | 编辑或发行人员 |

标注规范创建后固定。规范提交 `id`、`name` 和 `intents`。每个意图提供 `id`、`name`、`description`、`required`、`permitted`，后两项分别列出必标和允许的证据类型。可用证据类型为 `subject`（被询问对象）、`requested`（询问目标）、`qualifier`（限定条件）。每份规范包含 2 至 32 个意图，各有至少一种必标证据类型。编号以小写字母开头，由小写字母、数字、短横线或下划线组成，最多 48 字符。

问句录入字段为 `id`、`family`、`channel`、`batch`、`taxonomy`、`text`、`note`。导览台、带团采集和来信分别使用 `desk`、`tour`、`inbox`。已知由同一问法改写的材料共用 `family`。问句原文最多 400 个 UTF-16 单元。规范、队列、问句发行记录和发行列表可用 `after` 和 `limit` 分页，按编号排序。修订按修订号分页。队列和发行列表可用 `taxonomy` 筛选。

审阅请求带 `version`、`revision` 和 `annotation`。纳入语料的结论示例针对原句“展柜的样品有多重？”。

```json
{
  "version": 1,
  "revision": 1,
  "annotation": {
    "outcome": "include",
    "intent": "measure",
    "spans": [{"kind": "requested", "start": 6, "end": 8, "quote": "多重"}]
  }
}
```

`start` 含起点，`end` 不含终点。可用端点以问句详情的 `boundaries` 为准。服务核对 `quote` 后规整证据两端的空白和普通标点，同时保留原文切片。同一结论内证据不可重叠。直接排除时提交 `{"outcome":"exclude","reason":"ambiguous"}`，也可使用 `out_of_scope` 或 `not_a_question`。

录入者及当前修订者无权审校该稿。两位审阅人在提交前各自只能看到已有票数，提交后可读自己的票。规整后的证据、意图和结论都一致时自动确认。分歧由第三人查看两票并提交带 `note` 的裁决。每次成功写入都会推进问句 `version`。版本过期时从详情或队列重新读。

修订提交 `version`、`taxonomy`、`text`、`note` 和 `policy`。选择 `fresh` 会开启新一轮审阅。原文归一化结果和规范都相同，且决定中的每段证据能完整投影时，`carry` 可以承接上一修订的决定。对读报告中的 `intactAt` 表示原文片段仍可定位，供编辑核查语义。变体检查请求带 `taxonomy`、`text` 和可选 `limit`，返回各候选的匹配信号及共同前后缀的原文位置。

## 发行

预检用 `POST /v1/release-plans`，提交 `taxonomy`、`holdoutPercent`（10–50）、`minPerIntent`（每侧每类最少 1–20）及 `seed`。检查范围是该规范下的当前有效问句，最多 500 条。未完成审校、同一规整问句的标签冲突或意图覆盖不足都会拦截发行。

显式问法家族、规整文本相同和保守的近重规则共同决定分组。近重依据字符对重叠、带阈值的编辑距离、数字与常见否定线索，清单保留能解释连通关系的边。被审校排除的中间问句仍可作为同组证据。标签相同的规整重样取编号最小的已纳入问句为代表。留出比例为目标值，分组和覆盖优先。当前分配有确定性的搜索预算，覆盖不足时可调整种子、目标比例或补充独立问句。

预检就绪后，发行人员向 `POST /v1/releases` 提交 `id`、`policy` 和预检的 `fingerprint`。写入前重新核对同一批输入，避免预检与正式发行之间混用修订。发行人员和读者可用 `GET /v1/releases` 及 `GET /v1/releases/{id}` 阅读清单，使用 `GET /v1/releases/{id}/rows?partition=train` 或 `partition=holdout` 下载 UTF-8 JSONL。清单中记录两侧的行数、字节数和 SHA-256。

撤回提交当前 `version` 和 `reason`。新预检会忽略撤回条目，已有发行的历史清单仍可查。发行中的导出问句被撤回后，两侧文件均停止提供下载，已经领取的副本需由各使用方依馆务流程处理。编辑可从问句的发行记录查到它是被导出、由其他问句代表，还是仅参与过分组。

源码按文字处理、编审流转、发行、存储和 HTTP 契约组织。数据修订和发行保有各自的不可变记录。写入和重放回执一起提交，服务重启后仍可对照。

## 巡展联合语料（跨馆联用）

各馆独立保管自己的数据库，日常编审仍走上面的单馆入口；联合层（`src/joint/`）只记录**已交换且能核对版本**的目录、意图、原话、核定、确认、交付清单、更正、计划与发行。它不跨库连接对方服务：交换包是自带 SHA-256 摘要的不可变 JSON 文档，可由 `GET /v1/joint/exchanges/{id}/versions/{version}` 取出，再在另一实例用 `POST /v1/joint/exchange-import` 核对摘要后导入。

### 馆属账号与角色

操作员配置在原有 `id`、`role`、`key` 上增加可选 `museum`（场馆编号，规则同资源编号）。新增两个角色：

- `curator`（场馆馆员）：必须绑定 `museum`，登记本馆目录版本、提交指称/限定语核定、发布交换包、登记本馆训练交付清单、提交本馆作为一方的跨馆确认与更正、撤回本馆确认。
- `coordinator`（联合用稿员）：办理联合就绪预检、联合计划（记录两项决定）和联合发行；也可创建确认请求、导入交换包。

`editor` 账号绑定 `museum` 后，通过原有 `POST /v1/questions` 录入的问句自动带馆属作用域；未绑定场馆的账号仍属于默认馆 `local`，既有测试与单机用法不变。原有 `publisher`、`reader`、`reviewer`、`adjudicator` 可按各联合入口的角色表读取或参与。

```json
[
  { "id": "cur-a", "role": "curator", "museum": "museum-a", "key": "..." },
  { "id": "cur-b", "role": "curator", "museum": "museum-b", "key": "..." },
  { "id": "joint-officer", "role": "coordinator", "key": "..." }
]
```

### 交换边界与原文权限

可交换材料只有三类：展品目录（含版本、名称、采集地点/展区）、确认过的意图说明（引用本服务固定的标注规范文档）、各馆明确 `shareText: true` 的问句原话。馆内备注不进入任何联合记录；`shareText: false` 的来件在交换包中只有 `textSha256`、馆属、编号与修订，**连中文规整键也不下发**（规整键对中文近似原文）。

联合审阅视图（`/readiness`、`/plans/{id}`、簇详情）、确认详情、联合发行清单与 `/releases/{id}/rows` 导出都按同一边界脱敏：未共享原话的成员 `text` 为 `null`、键为空，且不会产生导出行，只出现在发行清单的 `restrictedMembers`（摘要与原因）中；来源关系确认本身只保存两端编号、修订与摘要，结构上不可能携带原话。采集馆馆员仍可经原有 `GET /v1/questions/{id}` 从本馆编审入口读取全文。

### 联合入口

所有路径前缀为 `/v1/joint`，鉴权、`Idempotency-Key`、错误体、64 KiB 上限与分页约定同主服务；除 `readiness` 为 `preview`（不需要幂等键）外，POST 均为写入并支持同键重放回执。

| 操作 | 入口 | 角色 |
| --- | --- | --- |
| 登记展品目录新版本 | `POST /catalog-objects`；`GET /catalog-objects?museum=`；`GET /catalog-objects/{museum}/{objectId}` | curator 写；curator/coordinator/publisher/reader 读 |
| 提交指称/限定语证据并核定对象 | `POST /attributions`；`GET /attributions?museum=&itemId=`；`GET /attributions/{id}` | curator 写；curator/coordinator/publisher 读 |
| 发布获准共享交换包 | `POST /exchanges`；`GET /exchanges?museum=`；`GET /exchanges/{id}/versions/{version}` | curator 写；联合角色读 |
| 导入 portable 交换包并核对摘要 | `POST /exchange-import` | curator、coordinator |
| 提交两类跨馆确认 | `POST /confirmations`；`GET /confirmations?kind=&status=&museum=`；`GET /confirmations/{id}`；`POST /confirmations/{id}/withdrawal` | curator 写/撤回；联合角色读 |
| 催办对方补交确认 | `POST /confirmation-requests`；`GET /confirmation-requests?status=` | curator、coordinator |
| 登记各馆已交出的训练清单（暴露依据） | `POST /deliveries`；`GET /deliveries`；`GET /deliveries/{id}` | curator 写；联合角色读 |
| 交换更正并识别对既有确认的影响 | `POST /corrections`；`GET /corrections`；`GET /corrections/{id}` | curator 写；curator/coordinator/publisher 读 |
| 联合就绪报告（缺口分类） | `POST /readiness` | curator、coordinator、publisher（preview） |
| 联合计划与两项决定 | `POST /plans`；`GET /plans`；`GET /plans/{id}` | coordinator 写；联合角色读 |
| 联合发行与下载 | `POST /releases`；`GET /releases`；`GET /releases/{id}`；`GET /releases/{id}/rows?partition=train\|holdout` | coordinator 写；联合角色读；rows 为 NDJSON |

### 核定、确认与判定规则

1. **对象核定**：`attributions` 的证据片段按问句指定修订原文逐字核对并按字符边界规整（复用主服务的跨度合同），至少包含一个 `subject` 指称片段；`site`（采集地点）与 `collectedAt`（采集时间）必填，`objectId` 必须存在于本馆目录，记录自动绑定当时目录版本并按（馆、问句）递增 `attrVersion`。更正即新增一条不可变核定，旧核定与旧交付清单的引用保持不变。服务类问句（审阅标注不含 `subject` 片段）对象状态为 `not_applicable`，不被对象缺口拦截。
2. **两类确认各有依据**：
   - `same_object`：确认两馆目录对象指向同一件实物，端点固定到当时目录版本；所引用交换包必须包含对应馆、对象、版本的目录快照。
   - `source_relation`（`paraphrase` 复述 / `derived_from` 来源派生）：确认两个来件修订之间的关系，端点固定修订与原文 SHA-256；所引用交换包必须包含该来件修订的摘要（`shareText:false` 也可作为依据，因为确认方自己掌握关系）。
   - 确认方必须是端点场馆之一；可带 `requestId` 答复指定催办，请求随即置为 `answered`。
3. **确认有效性随版本核对**：读取确认时计算 `validity`：已撤回为 `withdrawn`；交换包摘要不符或来件/目录记录缺失为 `unverifiable`；目录对象已有更新版本、问句已有更新修订为 `superseded`。只有 `active` 且 `valid` 的确认参与联合排重与同物归类。缺少确认永远是缺口，不会因“对方没撤回”而被当作可用。
4. **同形簇与可区分性**：就绪分析以规整同形键、保守近重信号（复用 `language/variants`）和有效来源确认边建簇。每个用法给出对象解析状态、旧清单暴露命中（字面 `literal` 或模板 `template`；模板键把指示词“那/这/该/此”泛化为槽位 `R`、数字泛化为 `#`，规则版本 `joint-template-v1`）、相关确认。簇分类包括 `distinguishable_homograph`（同形但各用法均有对象证据且指向不同目录对象，报告 `distinction` 逐项列出馆/问句/对象/目录版本/地点/时间）、`same_object_usage`（有有效同物确认连通）、`unresolved_homograph`（有用法缺对象证据，该用法只保留在采集馆独立材料中、不进联合发行）、`cross_museum_related`、`single_museum`。
5. **更正的两种效果**：`POST /corrections` 可携带新的 `attribution`（改指对象）和/或新的 `catalog` 版本（更正采集点），并用 `amendsDelivery`+`amendsItem` 声明补正的是哪份已见清单中的哪一句（服务校验清单归属与包含关系）。服务扫描所有涉及本馆的有效确认：若更正产生被确认钉住的新目录版本，相关同物确认判为 `superseded`，整体效果 `invalidates_confirmation`（原联用确认失效，需按新版本重新确认）；若只新增对象核定而问句修订与确认钉住的版本未变，则效果 `supplements_evidence`，来源确认等仍 `valid`，新证据可独立处理。更正响应与详情都返回逐条 `impacts`。
6. **三类就绪缺口**：`blocks` 代码分别为 `missing_object_evidence`（指称/对象证据缺失或过期）、`missing_cross_dedup_basis`（跨馆同形/近重簇缺有效来源关系确认，并在 `owed` 中列出对应催办或待补确认）、`missing_independent_coverage`（按簇分配后某意图在训练/留出侧达不到 `minPerIntent`）。`ready` 仅在无任何缺口时为真；`museumReadiness` 逐馆给出已核定/未核定条数与独立可发行状态。
7. **两项决定与分区**：`POST /plans` 的 `decisions` 由联合用稿员对争议用法记录 `sampleValid`（D1：能否带新对象成为有效样本）与 `holdoutRestricted`（D2：旧暴露是否限制留出）。服务保留事实依据并设硬约束：对象未核定而裁定 `sampleValid:true` 返回 `object_evidence_missing`；存在旧清单暴露而裁定 `holdoutRestricted:false` 返回 `exposure_restriction_locked`（两份旧清单永久有效）。“一处更正可以改变前一项却保留后一项”由此自然成立：更正新增核定后 D1 可转为有效（新对象），而暴露登记不可变，D2 仍限制留出。分区以簇为单位：对象无效的成员 `excluded`（留馆内独立材料）；簇内任一成员有旧暴露、或跨馆排重依据缺失（未知关系不得当作无关）时整簇保守置 `train`；其余自由簇复用单馆发行的确定性覆盖优化（`allocate`）分配 train/holdout。计划保存完整报告、决定、覆盖与指纹，`issuable` 仅在无覆盖缺口时为真。
8. **联合发行与溯源**：`POST /releases` 提交 `id`、`planId` 与计划 `fingerprint`，核对通过后写入不可变清单与逐行记录。每个导出行定位到 `(museum,itemId,revision)`、对象核定（`attributionId`/`attrVersion`/`catalogVersion`/地点/时间）、`basis.confirmations`、`basis.deliveries`（命中的旧清单）与 `basis.corrections`（补正记录），并记录用稿员决定；两侧 JSONL 有行数、字节数与 SHA-256 回执，下载时重新核对。清单含 `restrictedMembers` 与发行时的 `outstanding`（对方仍需补交的确认）。服务重启后计划、发行、更正、确认与导出摘要均可对照。

### 与单馆发行的关系

联合层不替代馆内发行：任一馆都可继续用原有 `POST /v1/release-plans`（策略增加可选 `museum` 字段做馆属筛选）和 `POST /v1/releases` 办理本馆发行，其清单仍按当时采用的修订与目录解释；联合流程中的跨馆缺口不会阻塞有依据的单馆材料领取。已有馆内发行的历史清单、撤回与下载停用规则保持不变。

## 数据范围

仓库中的问句、账号角色和馆务记录为合成资料。相似信号适用于有限的受控中文语料，审校人员负责最终的纳入、意图和证据判断。联合层的馆号、目录、确认与交付清单同样为虚构演练数据；生产部署应把操作员配置保存在项目目录外，并按馆发放带 `museum` 绑定的 `curator` 与 `coordinator` 凭据。
