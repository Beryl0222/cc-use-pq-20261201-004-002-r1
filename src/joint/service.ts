import { conflict, missing, Problem } from "../errors.js";
import { choice, fields, fingerprint, id, integer, labelText, list, sha256 as sha256Field, string } from "../input.js";
import { prepareText, canonicalRange } from "../language/text.js";
import { allocate } from "../publication/split.js";
import type { Candidate, Group } from "../publication/groups.js";
import type { Corpus } from "../storage/corpus.js";
import type { Actor } from "../editing/workspace.js";
import type { SpanKind } from "../editing/taxonomy.js";
import {
  clusterEdges,
  KeyComponents,
  memberKey,
  surfaceKeyOf,
  templateKeyOf,
  TEMPLATE_RULES,
  sha256Text,
  type ClusterEdge,
} from "./keys.js";
import { JointStore } from "./store.js";
import type {
  Attribution,
  CatalogObject,
  ClusterView,
  Confirmation,
  ConfirmationRequest,
  CoordinatorDecision,
  Correction,
  CorrectionImpact,
  Delivery,
  DeliveryItem,
  EvidenceSpan,
  ExchangePackage,
  ExchangePin,
  FormView,
  JointPlan,
  JointPolicy,
  JointReleaseManifest,
  JointRow,
  MemberDetermination,
  ObjectResolution,
  OwedConfirmation,
  ReadinessBlock,
  ReadinessReport,
  CoverageCount,
} from "./types.js";

const MAX_SCOPE_ITEMS = 2000;
const DEFAULT_POLICY: JointPolicy = { holdoutPercent: 40, minPerIntent: 1, seed: "joint" };
const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?$/;

function readJointPolicy(value: unknown): JointPolicy {
  if (value === undefined) {
    return { ...DEFAULT_POLICY };
  }
  const data = fields(value, [], ["taxonomy", "museums", "holdoutPercent", "minPerIntent", "seed"]);
  const museums = data.museums === undefined
    ? undefined
    : list(data.museums, "场馆范围", 1, 16).map((part) => id(part, "场馆编号"));
  return {
    ...(data.taxonomy === undefined ? {} : { taxonomy: id(data.taxonomy, "标注规范编号") }),
    ...(museums ? { museums } : {}),
    holdoutPercent: data.holdoutPercent === undefined
      ? DEFAULT_POLICY.holdoutPercent
      : integer(data.holdoutPercent, "留出比例", 10, 50),
    minPerIntent: data.minPerIntent === undefined
      ? DEFAULT_POLICY.minPerIntent
      : integer(data.minPerIntent, "每个意图每侧最少样本", 1, 20),
    seed: data.seed === undefined ? DEFAULT_POLICY.seed : id(data.seed, "分组种子"),
  };
}

function readEvidence(value: unknown, raw: string): EvidenceSpan[] {
  const parts = list(value, "原文证据", 1, 12);
  const prepared = prepareText(raw);
  const spans = parts.map((part) => {
    const data = fields(part, ["kind", "start", "end", "quote"]);
    const kind = choice(data.kind, "证据类型", ["subject", "requested", "qualifier"] as const) as SpanKind;
    const start = integer(data.start, "证据起点", 0, raw.length);
    const end = integer(data.end, "证据终点", 0, raw.length);
    const quote = string(data.quote, "引用原文", 400);
    if (raw.slice(start, end) !== quote) {
      invalidEvidence("证据引用与该修订原文不一致", { start, end, quote });
    }
    const range = canonicalRange(prepared, { start, end });
    return { kind, start: range.start, end: range.end, quote: raw.slice(range.start, range.end) } satisfies EvidenceSpan;
  }).sort((left, right) => left.start - right.start || left.end - right.end);
  for (const [index, span] of spans.entries()) {
    if (index > 0 && spans[index - 1]!.end > span.start) {
      invalidEvidence("同一份核定证据内的片段不能重叠");
    }
  }
  if (!spans.some((span) => span.kind === "subject")) {
    invalidEvidence("指称核定至少需要一个 subject 原文片段");
  }
  return spans;
}

function invalidEvidence(message: string, details?: unknown): never {
  throw new Problem(422, "invalid_evidence", message, details);
}

interface AnalysisContext {
  report: ReadinessReport;
  forms: FormView[];
  candidates: Map<string, Candidate>;
  clusters: ClusterView[];
  edges: ClusterEdge[];
}

export class JointService {
  constructor(
    private readonly corpus: Corpus,
    private readonly store: JointStore,
    private readonly clock: () => string,
  ) {}

  private museumOf(actor: Actor): string {
    if (!actor.museum) {
      throw new Problem(403, "museum_required", "该操作员未绑定场馆，不能办理馆方联合材料");
    }
    return actor.museum;
  }

  // ---- 目录 ----

  createCatalog(value: unknown, actor: Actor): { object: CatalogObject } {
    const museum = this.museumOf(actor);
    const data = fields(value, ["objectId", "name", "location"], ["zone"]);
    const objectId = id(data.objectId, "展品对象编号");
    const name = labelText(data.name, "展品名称", 120);
    const location = labelText(data.location, "采集地点/展区", 200);
    const zone = data.zone === undefined ? "" : labelText(data.zone, "展位/区域", 120);
    const version = this.store.nextCatalogVersion(museum, objectId);
    const createdAt = this.clock();
    const digest = fingerprint({ museum, objectId, version, name, location, zone });
    const object: CatalogObject = { museum, objectId, version, name, location, zone, digest, actor: actor.id, createdAt };
    this.store.addCatalogObject(object);
    return { object };
  }

  listCatalog(query: { museum?: string }): { items: CatalogObject[] } {
    return { items: this.store.currentCatalogObjects(query.museum ? id(query.museum, "场馆编号") : undefined) };
  }

  catalogVersions(museumInput: string, objectIdInput: string): { items: CatalogObject[] } {
    const museum = id(museumInput, "场馆编号");
    const objectId = id(objectIdInput, "展品对象编号");
    const items = this.store.catalogVersions(museum, objectId);
    if (items.length === 0) {
      missing("展品目录对象");
    }
    return { items };
  }

  // ---- 指称/限定语对象核定 ----

  createAttribution(value: unknown, actor: Actor): { attribution: Attribution } {
    const museum = this.museumOf(actor);
    const attribution = this.fileAttribution(museum, actor.id, value, this.clock());
    return { attribution };
  }

  private fileAttribution(museum: string, actorId: string, value: unknown, now: string): Attribution {
    const data = fields(value, ["itemId", "revision", "evidence", "site", "collectedAt", "objectId"], ["id", "note"]);
    const itemId = id(data.itemId, "问句编号");
    const revision = integer(data.revision, "问句修订号", 1);
    const question = this.corpus.question(itemId) ?? missing("问句");
    if (question.museum !== museum) {
      throw new Problem(403, "museum_scope", "只能为本馆问句提交对象核定证据");
    }
    const rev = this.corpus.revision(itemId, revision) ?? missing("该问句修订");
    const evidence = readEvidence(data.evidence, rev.text);
    const site = labelText(data.site, "采集地点", 200);
    const collectedAt = labelText(data.collectedAt, "采集时间", 40);
    if (!TIME_PATTERN.test(collectedAt)) {
      throw new Problem(422, "invalid_input", "采集时间须为日期或 ISO 时间，如 2026-11-22T14:02:00Z");
    }
    const objectId = id(data.objectId, "核定展品对象编号");
    const catalogObject = this.store.catalogObject(museum, objectId);
    if (!catalogObject) {
      throw new Problem(422, "catalog_object_missing", "核定对象不在本馆展品目录中，请先登记目录版本");
    }
    const attrVersion = this.store.nextAttrVersion(museum, itemId);
    const attributionId = data.id === undefined ? `attr-${itemId}-v${attrVersion}` : id(data.id, "核定记录编号");
    if (this.store.attribution(attributionId)) {
      conflict("attribution_exists", "核定记录编号已存在");
    }
    const note = data.note === undefined ? "" : labelText(data.note, "核定说明", 500);
    const attribution: Attribution = {
      id: attributionId, museum, itemId, revision, attrVersion, objectId,
      catalogVersion: catalogObject.version, site, collectedAt, evidence, note,
      digest: fingerprint({ attributionId, museum, itemId, revision, attrVersion, objectId, catalogVersion: catalogObject.version, site, collectedAt, evidence }),
      actor: actorId, createdAt: now,
    };
    this.store.addAttribution(attribution);
    return attribution;
  }

  listAttributions(query: { museum?: string; itemId?: string }): { items: Attribution[] } {
    return { items: this.store.attributions({
      museum: query.museum === undefined ? undefined : id(query.museum, "场馆编号"),
      itemId: query.itemId === undefined ? undefined : id(query.itemId, "问句编号"),
    }) };
  }

  attributionDetail(idInput: string): { attribution: Attribution } {
    return { attribution: this.store.attribution(id(idInput, "核定记录编号")) ?? missing("对象核定记录") };
  }

  // ---- 交换包 ----

  publishExchange(value: unknown, actor: Actor): { package: ExchangePackage } {
    const museum = this.museumOf(actor);
    const data = fields(value, ["id", "utterances"], ["title", "taxonomyIds"]);
    const packageId = id(data.id, "交换包编号");
    const latest = this.store.latestExchange(packageId);
    if (latest && latest.museum !== museum) {
      conflict("package_owner_mismatch", "交换包编号已由其他场馆发布");
    }
    const version = (latest?.version ?? 0) + 1;
    const title = data.title === undefined ? `${museum} 共享范围 ${packageId} v${version}` : labelText(data.title, "交换包标题", 120);
    const taxonomyIds = data.taxonomyIds === undefined
      ? []
      : list(data.taxonomyIds, "共享意图规范", 0, 16).map((part) => id(part, "标注规范编号"));
    const intents = taxonomyIds.map((taxonomyId) => this.corpus.taxonomy(taxonomyId) ?? missing("标注规范"));
    const catalog = this.store.currentCatalogObjects(museum).map((object) => ({
      objectId: object.objectId, version: object.version, name: object.name,
      location: object.location, zone: object.zone, digest: object.digest,
    }));
    const utteranceInputs = list(data.utterances, "共享问句", 1, 64) as unknown[];
    const utterances: ExchangePackage["utterances"] = [];
    const seen = new Set<string>();
    for (const part of utteranceInputs) {
      const item = fields(part, ["itemId", "revision", "shareText"]);
      const itemId = id(item.itemId, "问句编号");
      const revision = integer(item.revision, "问句修订号", 1);
      if (typeof item.shareText !== "boolean") {
        throw new Problem(422, "invalid_input", "shareText 须为布尔值，表示该原话是否获准共享");
      }
      const dedupeKey = `${itemId}@${revision}`;
      if (seen.has(dedupeKey)) {
        invalidEvidence("交换包内问句修订重复", { itemId, revision });
      }
      seen.add(dedupeKey);
      const question = this.corpus.question(itemId) ?? missing("问句");
      if (question.museum !== museum) {
        throw new Problem(403, "museum_scope", "只能交换本馆问句");
      }
      const rev = this.corpus.revision(itemId, revision) ?? missing("该问句修订");
      const decision = this.corpus.decision(itemId, revision);
      const entry: ExchangePackage["utterances"][number] = {
        itemId, revision, shareText: item.shareText,
        textSha256: sha256Text(rev.text),
        family: question.family,
        intent: decision?.annotation.outcome === "include" ? decision.annotation.intent : null,
        // 未获全文共享许可时，连规整键也不随包外发（中文规整键近似原文）。
        ...(item.shareText
          ? { text: rev.text, surfaceKey: surfaceKeyOf(rev.text), templateKey: templateKeyOf(rev.text) }
          : {}),
      };
      utterances.push(entry);
    }
    const sharedKinds: ExchangePackage["sharedKinds"] = [
      "catalog", "utterances", ...(intents.length ? ["intents" as const] : []),
    ];
    const document = {
      format: 1 as const, packageId, museum, version, title,
      sharedKinds,
      catalog, intents, utterances, publishedAt: this.clock(), actor: actor.id,
    };
    const pack: ExchangePackage = { ...document, digest: fingerprint(document) };
    this.store.addExchange(pack);
    return { package: pack };
  }

  importExchange(value: unknown, actor: Actor): { package: ExchangePackage; importedCatalog: number } {
    const data = fields(value, ["package"]);
    const pack = data.package as ExchangePackage;
    if (pack === null || typeof pack !== "object" || Array.isArray(pack)) {
      invalidEvidence("需要交换包文档");
    }
    const candidate = pack as Partial<ExchangePackage>;
    if (candidate.format !== 1 || typeof candidate.packageId !== "string" || typeof candidate.museum !== "string"
      || typeof candidate.version !== "number" || typeof candidate.digest !== "string") {
      throw new Problem(422, "invalid_package", "交换包文档缺少版本字段");
    }
    id(candidate.packageId, "交换包编号");
    id(candidate.museum, "场馆编号");
    integer(candidate.version, "交换包版本", 1);
    sha256Field(candidate.digest, "交换包摘要");
    const { digest: _digest, ...body } = pack;
    if (fingerprint(body) !== pack.digest) {
      conflict("package_digest_mismatch", "交换包摘要与内容不符，拒绝导入未核对版本");
    }
    const existing = this.store.exchange(pack.packageId, pack.version);
    if (existing) {
      if (existing.digest !== pack.digest) {
        conflict("package_version_conflict", "同一交换包版本内容不同");
      }
      return { package: existing, importedCatalog: 0 };
    }
    let importedCatalog = 0;
    for (const entry of pack.catalog ?? []) {
      const expected = fingerprint({
        museum: pack.museum, objectId: entry.objectId, version: entry.version,
        name: entry.name, location: entry.location, zone: entry.zone,
      });
      if (expected !== entry.digest) {
        conflict("catalog_digest_mismatch", `目录对象 ${entry.objectId} v${entry.version} 摘要不符`);
      }
      if (!this.store.catalogObject(pack.museum, entry.objectId, entry.version)) {
        this.store.addCatalogObject({
          museum: pack.museum, objectId: entry.objectId, version: entry.version, name: entry.name,
          location: entry.location, zone: entry.zone, digest: entry.digest,
          actor: actor.id, createdAt: pack.publishedAt,
        });
        importedCatalog += 1;
      }
    }
    this.store.addExchange(pack);
    return { package: pack, importedCatalog };
  }

  listExchanges(query: { museum?: string }): { items: ExchangePackage[] } {
    return { items: this.store.exchanges(query.museum === undefined ? undefined : id(query.museum, "场馆编号")) };
  }

  exchangeVersion(packageIdInput: string, versionInput: string): { package: ExchangePackage } {
    const packageId = id(packageIdInput, "交换包编号");
    const version = integer(Number(versionInput), "交换包版本", 1);
    return { package: this.store.exchange(packageId, version) ?? missing("交换包版本") };
  }

  // ---- 跨馆确认 ----

  createConfirmation(value: unknown, actor: Actor): { confirmation: Confirmation; validity: ReturnType<JointService["evaluate"]> } {
    const museum = this.museumOf(actor);
    const data = fields(value,
      ["id", "kind", "a", "b", "exchanges"],
      ["requestId", "note", "relation"]);
    const confirmationId = id(data.id, "确认编号");
    if (this.store.confirmation(confirmationId)) {
      conflict("confirmation_exists", "确认编号已存在");
    }
    const kind = choice(data.kind, "确认类型", ["same_object", "source_relation"] as const);
    const note = data.note === undefined ? "" : labelText(data.note, "确认说明", 500);
    const requestId = data.requestId === undefined ? null : id(data.requestId, "确认请求编号");
    if (requestId) {
      const request = this.store.request(requestId) ?? missing("确认请求");
      if (request.status !== "open" || request.kind !== kind) {
        conflict("request_not_answerable", "该确认请求不存在、已答复或类型不符");
      }
      if (request.toMuseum !== museum) {
        throw new Problem(403, "not_requested_party", "只有被请求的场馆可以答复该确认");
      }
    }
    const exchangeInputs = list(data.exchanges, "依据交换包", 1, 8) as unknown[];
    const pins: ExchangePin[] = exchangeInputs.map((part) => {
      const ref = fields(part, ["packageId", "version"]);
      const packageId = id(ref.packageId, "交换包编号");
      const version = integer(ref.version, "交换包版本", 1);
      const pack = this.store.exchange(packageId, version) ?? missing("依据的交换包版本");
      return { packageId, version, digest: pack.digest };
    });

    let basis: Confirmation["basis"];
    if (kind === "same_object") {
      const a = readObjectEndpoint(data.a);
      const b = readObjectEndpoint(data.b);
      if (museum !== a.museum && museum !== b.museum) {
        throw new Problem(403, "confirmation_party", "只有目录对中的场馆可以确认同一件实物");
      }
      const pinA = this.store.catalogObject(a.museum, a.objectId) ?? missing("对方或本馆目录对象");
      const pinB = this.store.catalogObject(b.museum, b.objectId) ?? missing("对方或本馆目录对象");
      assertPackageCoversCatalog(pins, a.museum, a.objectId, pinA.version, this.store);
      assertPackageCoversCatalog(pins, b.museum, b.objectId, pinB.version, this.store);
      basis = {
        kind: "same_object", exchanges: pins, note,
        a: { museum: a.museum, objectId: a.objectId, catalogVersion: pinA.version },
        b: { museum: b.museum, objectId: b.objectId, catalogVersion: pinB.version },
      };
    } else {
      const relation = choice(data.relation ?? "paraphrase", "来源关系",
        ["paraphrase", "derived_from"] as const);
      const a = readQuestionEndpoint(data.a);
      const b = readQuestionEndpoint(data.b);
      if (museum !== a.museum && museum !== b.museum) {
        throw new Problem(403, "confirmation_party", "只有来件双方场馆可以确认来源关系");
      }
      const shaA = assertQuestionEndpoint(a, this.corpus);
      const shaB = assertQuestionEndpoint(b, this.corpus);
      assertPackageCoversUtterance(pins, a.museum, a.itemId, a.revision, shaA, this.store);
      assertPackageCoversUtterance(pins, b.museum, b.itemId, b.revision, shaB, this.store);
      basis = {
        kind: "source_relation", relation, exchanges: pins, note,
        a: { ...a, textSha256: shaA }, b: { ...b, textSha256: shaB },
      };
    }

    const now = this.clock();
    const confirmation: Confirmation = {
      id: confirmationId, kind, status: "active", confirmingMuseum: museum, actor: actor.id,
      requestId, basis, digest: fingerprint({ confirmationId, kind, confirmingMuseum: museum, basis }),
      createdAt: now, withdrawnAt: null, withdrawnBy: null, withdrawReason: null,
    };
    this.store.addConfirmation(confirmation);
    if (requestId) {
      this.store.answerRequest(requestId, now, confirmationId);
    }
    return { confirmation, validity: this.evaluate(confirmation) };
  }

  listConfirmations(query: { kind?: string; status?: string; museum?: string }) {
    const items = this.store.confirmations({
      kind: query.kind === undefined ? undefined : choice(query.kind, "确认类型", ["same_object", "source_relation"] as const),
      status: query.status === undefined ? undefined : choice(query.status, "状态", ["active", "withdrawn"] as const),
      museum: query.museum === undefined ? undefined : id(query.museum, "场馆编号"),
    }).map((confirmation) => ({ confirmation, validity: this.evaluate(confirmation) }));
    return { items };
  }

  confirmationDetail(idInput: string) {
    const confirmation = this.store.confirmation(id(idInput, "确认编号")) ?? missing("跨馆确认");
    return { confirmation, validity: this.evaluate(confirmation) };
  }

  withdrawConfirmation(idInput: string, value: unknown, actor: Actor) {
    const museum = this.museumOf(actor);
    const confirmation = this.store.confirmation(id(idInput, "确认编号")) ?? missing("跨馆确认");
    if (confirmation.confirmingMuseum !== museum) {
      throw new Problem(403, "confirmation_party", "只有确认方场馆可以撤回该确认");
    }
    if (confirmation.status === "withdrawn") {
      conflict("already_withdrawn", "该确认已撤回");
    }
    const data = fields(value, ["reason"]);
    const reason = labelText(data.reason, "撤回理由", 500);
    this.store.withdrawConfirmation(confirmation.id, this.clock(), actor.id, reason);
    return this.confirmationDetail(confirmation.id);
  }

  evaluate(confirmation: Confirmation): { state: "valid" | "superseded" | "withdrawn" | "unverifiable"; reasons: string[] } {
    if (confirmation.status === "withdrawn") {
      return { state: "withdrawn", reasons: ["确认已由确认方撤回"] };
    }
    const reasons: string[] = [];
    let state: "valid" | "superseded" | "unverifiable" = "valid";
    for (const pin of confirmation.basis.exchanges) {
      const pack = this.store.exchange(pin.packageId, pin.version);
      if (!pack || pack.digest !== pin.digest) {
        state = "unverifiable";
        reasons.push(`依据交换包 ${pin.packageId}@v${pin.version} 无法核对版本摘要`);
      }
    }
    if (confirmation.basis.kind === "same_object") {
      for (const endpoint of [confirmation.basis.a, confirmation.basis.b]) {
        const current = this.store.catalogObject(endpoint.museum, endpoint.objectId);
        if (!current) {
          state = "unverifiable";
          reasons.push(`目录对象 ${endpoint.museum}/${endpoint.objectId} 已无法核对`);
        } else if (current.version > endpoint.catalogVersion) {
          state = "superseded";
          reasons.push(`目录 ${endpoint.museum}/${endpoint.objectId} 已更正至 v${current.version}，确认依据停留在 v${endpoint.catalogVersion}`);
        }
      }
    } else {
      for (const endpoint of [confirmation.basis.a, confirmation.basis.b]) {
        const question = this.corpus.question(endpoint.itemId);
        const revision = this.corpus.revision(endpoint.itemId, endpoint.revision);
        if (!question || !revision || sha256Text(revision.text) !== endpoint.textSha256) {
          state = "unverifiable";
          reasons.push(`来件 ${endpoint.museum}/${endpoint.itemId}@r${endpoint.revision} 原文摘要无法核对`);
        } else if (question.latest > endpoint.revision) {
          state = "superseded";
          reasons.push(`来件 ${endpoint.museum}/${endpoint.itemId} 已有新修订 r${question.latest}，来源确认需按新版本复核`);
        }
      }
    }
    return { state, reasons };
  }

  // ---- 确认请求 ----

  createRequest(value: unknown, actor: Actor): { request: ConfirmationRequest } {
    const data = fields(value, ["id", "kind", "toMuseum", "topic"], ["fromMuseum", "subject", "reason"]);
    const requestId = id(data.id, "确认请求编号");
    if (this.store.request(requestId)) {
      conflict("request_exists", "确认请求编号已存在");
    }
    const kind = choice(data.kind, "确认类型", ["same_object", "source_relation"] as const);
    const toMuseum = id(data.toMuseum, "被请求场馆");
    let fromMuseum: string;
    if (actor.role === "curator") {
      fromMuseum = this.museumOf(actor);
    } else {
      fromMuseum = data.fromMuseum === undefined ? "joint-office" : id(data.fromMuseum, "请求方场馆");
    }
    const topic = labelText(data.topic, "事项主题", 200);
    const reason = data.reason === undefined ? "" : labelText(data.reason, "请求理由", 500);
    const now = this.clock();
    const request: ConfirmationRequest = {
      id: requestId, kind, fromMuseum, toMuseum, topic,
      subject: data.subject ?? null, reason, status: "open", actor: actor.id,
      createdAt: now, updatedAt: now, responseConfirmationId: null,
    };
    this.store.addRequest(request);
    return { request };
  }

  listRequests(query: { status?: string }) {
    return { items: this.store.requests(query.status === undefined ? undefined : choice(query.status, "状态", ["open", "answered", "cancelled"] as const)) };
  }

  // ---- 训练交付清单（暴露依据） ----

  createDelivery(value: unknown, actor: Actor): { delivery: Delivery } {
    const museum = this.museumOf(actor);
    const data = fields(value, ["id", "items"], ["recipient", "note"]);
    const deliveryId = id(data.id, "交付清单编号");
    if (this.store.delivery(deliveryId)) {
      conflict("delivery_exists", "交付清单编号已存在");
    }
    const recipient = data.recipient === undefined ? "joint-training" : id(data.recipient, "接收方编号");
    const note = data.note === undefined ? "" : labelText(data.note, "交付说明", 500);
    const inputs = list(data.items, "交付问句", 1, 200) as unknown[];
    const items: DeliveryItem[] = [];
    const seen = new Set<string>();
    for (const part of inputs) {
      const item = fields(part, ["itemId", "revision"], ["attributionId"]);
      const itemId = id(item.itemId, "问句编号");
      const revision = integer(item.revision, "问句修订号", 1);
      const key = `${itemId}@${revision}`;
      if (seen.has(key)) {
        conflict("delivery_item_duplicate", "同一份清单内问句修订重复", { itemId, revision });
      }
      seen.add(key);
      const question = this.corpus.question(itemId) ?? missing("问句");
      if (question.museum !== museum) {
        throw new Problem(403, "museum_scope", "只能交付本馆清单");
      }
      const rev = this.corpus.revision(itemId, revision) ?? missing("该问句修订");
      const decision = this.corpus.decision(itemId, revision);
      let attributionId: string | null = null;
      if (item.attributionId !== undefined && item.attributionId !== null) {
        attributionId = id(item.attributionId, "核定记录编号");
        const attribution = this.store.attribution(attributionId) ?? missing("对象核定记录");
        if (attribution.museum !== museum || attribution.itemId !== itemId || attribution.revision !== revision) {
          conflict("attribution_mismatch", "交付项引用的核定记录与问句修订不对应");
        }
      }
      items.push({
        itemId, revision, museum, attributionId,
        textSha256: sha256Text(rev.text), surfaceKey: surfaceKeyOf(rev.text), templateKey: templateKeyOf(rev.text),
        family: question.family, intent: decision?.annotation.outcome === "include" ? decision.annotation.intent : null,
      });
    }
    const now = this.clock();
    const delivery: Delivery = {
      id: deliveryId, museum, recipient, items, note, actor: actor.id, createdAt: now,
      digest: fingerprint({ deliveryId, museum, recipient, items, note }),
    };
    this.store.addDelivery(delivery);
    return { delivery };
  }

  listDeliveries() {
    return { items: this.store.deliveries() };
  }

  deliveryDetail(idInput: string) {
    return { delivery: this.store.delivery(id(idInput, "交付清单编号")) ?? missing("交付清单") };
  }

  // ---- 更正与影响识别 ----

  createCorrection(value: unknown, actor: Actor): { correction: Correction } {
    const museum = this.museumOf(actor);
    const data = fields(value, ["id", "reason"], ["amendsDelivery", "amendsItem", "attribution", "catalog"]);
    const correctionId = id(data.id, "更正编号");
    if (this.store.correction(correctionId)) {
      conflict("correction_exists", "更正编号已存在");
    }
    const reason = labelText(data.reason, "更正说明", 500);
    let attribution: Attribution | null = null;
    let catalogObject: CatalogObject | null = null;
    if (data.attribution !== undefined) {
      attribution = this.fileAttribution(museum, actor.id, data.attribution, this.clock());
    }
    if (data.catalog !== undefined) {
      const catalogInput = data.catalog as Record<string, unknown>;
      const created = this.createCatalog(catalogInput, actor);
      catalogObject = created.object;
    }
    if (!attribution && !catalogObject) {
      invalidEvidence("更正须包含新的对象核定或目录版本");
    }
    let amendsDelivery: string | null = null;
    let amendsItem: string | null = null;
    if (data.amendsDelivery !== undefined) {
      amendsDelivery = id(data.amendsDelivery, "被补正的交付清单");
      const delivery = this.store.delivery(amendsDelivery) ?? missing("被补正的交付清单");
      if (delivery.museum !== museum) {
        throw new Problem(403, "museum_scope", "只能补正本馆交出的清单");
      }
      if (data.amendsItem !== undefined) {
        amendsItem = id(data.amendsItem, "被补正的问句");
        if (!delivery.items.some((item) => item.itemId === amendsItem)) {
          conflict("amended_item_not_in_delivery", "更正指向的问句不在所声明的旧清单中", {
            delivery: amendsDelivery, item: amendsItem,
          });
        }
        if (attribution && attribution.itemId !== amendsItem) {
          conflict("correction_target_mismatch", "更正核定的问句与声明补正的已见问句不一致");
        }
      }
    } else if (data.amendsItem !== undefined) {
      amendsItem = id(data.amendsItem, "被补正的问句");
    }

    const impacts = this.classifyImpacts(museum, catalogObject, attribution);
    const effect: Correction["effect"] = impacts.some((impact) => impact.state === "superseded")
      ? "invalidates_confirmation"
      : "supplements_evidence";
    const correction: Correction = {
      id: correctionId, museum,
      targetType: attribution && catalogObject ? "mixed" : attribution ? "attribution" : "catalog",
      amendsDelivery, amendsItem, reason, attribution, catalogObject, effect, impacts,
      actor: actor.id, createdAt: this.clock(),
    };
    this.store.addCorrection(correction);
    return { correction };
  }

  private classifyImpacts(museum: string, catalogObject: CatalogObject | null, _attribution: Attribution | null): CorrectionImpact[] {
    const impacts: CorrectionImpact[] = [];
    for (const confirmation of this.store.confirmations()) {
      if (!confirmationInvolvesMuseum(confirmation, museum)) {
        continue;
      }
      const validity = this.evaluate(confirmation);
      let state: CorrectionImpact["state"] = "valid";
      let reason = "确认依据的交换版本与修订仍可核对，更正补充的证据可独立处理";
      if (catalogObject && confirmation.basis.kind === "same_object") {
        const endpoint = [...[confirmation.basis.a, confirmation.basis.b]]
          .find((entry) => entry.museum === museum && entry.objectId === catalogObject.objectId);
        if (endpoint && endpoint.catalogVersion < catalogObject.version) {
          state = "superseded";
          reason = `目录对象 ${museum}/${catalogObject.objectId} 新增 v${catalogObject.version}，原确认停留在 v${endpoint.catalogVersion}，联用原确认失效，需按新版本重新确认`;
        }
      }
      if (validity.state === "superseded" && state === "valid") {
        state = "superseded";
        reason = validity.reasons.join("；");
      }
      if (validity.state === "unverifiable") {
        state = "superseded";
        reason = validity.reasons.join("；");
      }
      impacts.push({ confirmationId: confirmation.id, kind: confirmation.kind, state, reason });
    }
    return impacts;
  }

  listCorrections(query: { museum?: string }) {
    return { items: this.store.corrections(query.museum === undefined ? undefined : id(query.museum, "场馆编号")) };
  }

  correctionDetail(idInput: string) {
    return { correction: this.store.correction(id(idInput, "更正编号")) ?? missing("更正记录") };
  }

  // ---- 就绪分析 ----

  analyze(policyInput: unknown): AnalysisContext {
    const policy = readJointPolicy(policyInput);
    const allDeliveries = this.store.deliveries();
    const registeredMuseums = new Set<string>();
    for (const delivery of allDeliveries) {
      registeredMuseums.add(delivery.museum);
    }
    for (const pack of this.store.exchanges()) {
      registeredMuseums.add(pack.museum);
    }
    for (const object of this.store.currentCatalogObjects()) {
      registeredMuseums.add(object.museum);
    }
    for (const attribution of this.store.attributions({})) {
      registeredMuseums.add(attribution.museum);
    }
    const scopeMuseums = policy.museums ?? [...registeredMuseums].sort();
    const candidates = this.corpus.scopedCandidates({
      taxonomy: policy.taxonomy, museums: scopeMuseums.length ? scopeMuseums : undefined, limit: MAX_SCOPE_ITEMS,
    });
    const included = candidates.filter((candidate) => candidate.decision?.annotation.outcome === "include");
    const forms: FormView[] = [];
    const candidatesByKey = new Map<string, Candidate>();
    const allConfirmations = this.store.confirmations();
    const validityById = new Map(allConfirmations.map((confirmation) => [confirmation.id, this.evaluate(confirmation)]));
    const sharedTextKeys = new Set<string>();
    for (const pack of this.store.exchanges()) {
      for (const utterance of pack.utterances) {
        if (utterance.shareText && utterance.text !== undefined) {
          sharedTextKeys.add(memberKey(pack.museum, utterance.itemId) + `@${utterance.revision}`);
        }
      }
    }

    for (const candidate of included) {
      const { question, revision, decision } = candidate;
      const key = memberKey(question.museum, question.id);
      candidatesByKey.set(key, candidate);
      const surfaceKey = surfaceKeyOf(revision.text);
      const templateKey = templateKeyOf(revision.text);
      const attribution = this.store.latestAttribution(question.museum, question.id);
      const requiresObject = decision?.annotation.outcome === "include"
        && decision.annotation.spans.some((span) => span.kind === "subject");
      const object = this.resolveObject(question.museum, question.id, revision.number, attribution, requiresObject);
      const exposures = this.store.exposureMatches(surfaceKey, templateKey);
      const sourceConfirmations: string[] = [];
      const objectConfirmations: string[] = [];
      for (const confirmation of allConfirmations) {
        const validity = validityById.get(confirmation.id)!;
        if (confirmation.kind === "source_relation" && confirmation.basis.kind === "source_relation") {
          const endpoints = [confirmation.basis.a, confirmation.basis.b];
          if (endpoints.some((endpoint) => endpoint.museum === question.museum && endpoint.itemId === question.id
            && endpoint.revision === revision.number) && validity.state === "valid") {
            sourceConfirmations.push(confirmation.id);
          }
        }
        if (confirmation.kind === "same_object" && confirmation.basis.kind === "same_object" && object.objectId) {
          const endpoints = [confirmation.basis.a, confirmation.basis.b];
          if (endpoints.some((endpoint) => endpoint.museum === question.museum && endpoint.objectId === object.objectId)
            && validity.state === "valid") {
            objectConfirmations.push(confirmation.id);
          }
        }
      }
      const textShared = sharedTextKeys.has(`${key}@${revision.number}`);
      forms.push({
        key, museum: question.museum, itemId: question.id, revision: revision.number,
        text: textShared ? revision.text : null, textShared,
        textSha256: sha256Text(revision.text), surfaceKey, templateKey, family: question.family,
        intent: decision?.annotation.outcome === "include" ? decision.annotation.intent : null,
        included: true, withdrawn: false, object, exposures, sourceConfirmations, objectConfirmations,
      });
    }

    const confirmedLinks = allConfirmations
      .filter((confirmation) => confirmation.kind === "source_relation"
        && (validityById.get(confirmation.id)?.state === "valid"))
      .map((confirmation) => {
        const basis = confirmation.basis as Extract<Confirmation["basis"], { kind: "source_relation" }>;
        return {
          left: memberKey(basis.a.museum, basis.a.itemId),
          right: memberKey(basis.b.museum, basis.b.itemId),
          confirmationId: confirmation.id,
        };
      });
    const edges = clusterEdges(
      forms.map((form) => ({ key: form.key, museum: form.museum, itemId: form.itemId, revision: form.revision, text: form.text ?? this.revisionText(form) })),
      confirmedLinks,
    );
    const dsu = new KeyComponents(forms.map((form) => form.key));
    for (const edge of edges) {
      dsu.join(edge.left, edge.right);
    }
    const groups = new Map<string, FormView[]>();
    for (const form of forms) {
      const root = dsu.root(form.key);
      const group = groups.get(root) ?? [];
      group.push(form);
      groups.set(root, group);
    }
    const clusters: ClusterView[] = [...groups.values()]
      .map((members) => this.buildCluster(members, edges, allConfirmations))
      .sort((left, right) => left.key.localeCompare(right.key));

    const placement = this.placementFor(clusters, candidatesByKey, policy, new Map());
    const coverage = this.coverageOf(clusters, placement, policy);
    const blocks = this.buildBlocks(clusters, forms, coverage, policy, allConfirmations);
    const owed = this.buildOwed(clusters, this.store.requests("open"));
    const museums = [...new Set(forms.map((form) => form.museum))].sort();
    const museumReadiness = museums.map((museum) => {
      const mine = forms.filter((form) => form.museum === museum);
      return {
        museum,
        evidencedItems: mine.filter((form) => form.object.state === "resolved").length,
        unresolvedItems: mine.filter((form) =>
          form.object.state === "missing_evidence" || form.object.state === "stale_revision"
          || form.object.state === "catalog_missing").length,
        independentlyIssuable: mine.length > 0,
      };
    });
    const report: ReadinessReport = {
      generatedAt: this.clock(), policy, museums, clusters, blocks, owed, coverage, museumReadiness,
      ready: blocks.length === 0,
    };
    // 联合视图的脱敏边界：未获全文共享许可的用法不返回原文，也不返回近似原文的规整键。
    for (const cluster of report.clusters) {
      for (const member of cluster.members) {
        if (!member.textShared) {
          member.text = null;
          member.surfaceKey = "";
          member.templateKey = "";
        }
      }
    }
    return { report, forms, candidates: candidatesByKey, clusters, edges };
  }

  private revisionText(form: FormView): string {
    return this.corpus.revision(form.itemId, form.revision)?.text ?? "";
  }

  private resolveObject(
    museum: string,
    itemId: string,
    revision: number,
    attribution: Attribution | undefined,
    requiresObject: boolean,
  ): ObjectResolution {
    if (!attribution) {
      return requiresObject
        ? {
          state: "missing_evidence", reason: "本馆尚未为该问句的指称/限定语提交原文证据及采集地点、时间核定",
          attributionId: null, attrVersion: null, objectId: null, objectName: null, catalogVersion: null,
          catalogCurrentVersion: null, site: null, collectedAt: null, evidence: [],
        }
        : {
          state: "not_applicable", reason: "服务类问法不指向具体展品对象，无需对象核定",
          attributionId: null, attrVersion: null, objectId: null, objectName: null, catalogVersion: null,
          catalogCurrentVersion: null, site: null, collectedAt: null, evidence: [],
        };
    }
    if (attribution.revision !== revision) {
      return {
        state: "stale_revision", reason: `核定针对 r${attribution.revision}，当前为 r${revision}，需重新核定`,
        attributionId: attribution.id, attrVersion: attribution.attrVersion, objectId: attribution.objectId,
        objectName: null, catalogVersion: attribution.catalogVersion, catalogCurrentVersion: null,
        site: attribution.site, collectedAt: attribution.collectedAt, evidence: attribution.evidence,
      };
    }
    const pinned = this.corpus.revision(itemId, attribution.revision);
    if (pinned && attribution.evidence.some((span) => pinned.text.slice(span.start, span.end) !== span.quote)) {
      return {
        state: "stale_revision", reason: "核定证据片段已无法在原修订中定位",
        attributionId: attribution.id, attrVersion: attribution.attrVersion, objectId: attribution.objectId,
        objectName: null, catalogVersion: attribution.catalogVersion, catalogCurrentVersion: null,
        site: attribution.site, collectedAt: attribution.collectedAt, evidence: attribution.evidence,
      };
    }
    const catalogObject = this.store.catalogObject(museum, attribution.objectId, attribution.catalogVersion);
    if (!catalogObject) {
      return {
        state: "catalog_missing", reason: "核定引用的目录版本不存在",
        attributionId: attribution.id, attrVersion: attribution.attrVersion, objectId: attribution.objectId,
        objectName: null, catalogVersion: attribution.catalogVersion, catalogCurrentVersion: null,
        site: attribution.site, collectedAt: attribution.collectedAt, evidence: attribution.evidence,
      };
    }
    const current = this.store.catalogObject(museum, attribution.objectId);
    return {
      state: "resolved", reason: "指称证据、采集地点时间与目录对象相互对应",
      attributionId: attribution.id, attrVersion: attribution.attrVersion, objectId: attribution.objectId,
      objectName: catalogObject.name, catalogVersion: attribution.catalogVersion,
      catalogCurrentVersion: current?.version ?? attribution.catalogVersion,
      site: attribution.site, collectedAt: attribution.collectedAt, evidence: attribution.evidence,
    };
  }

  private buildCluster(members: FormView[], edges: ClusterEdge[], allConfirmations: Confirmation[]): ClusterView {
    const keys = new Set(members.map((member) => member.key));
    const clusterEdges = edges.filter((edge) => keys.has(edge.left) && keys.has(edge.right));
    const surfaceCounts = new Map<string, number>();
    for (const member of members) {
      surfaceCounts.set(member.surfaceKey, (surfaceCounts.get(member.surfaceKey) ?? 0) + 1);
    }
    const homograph = [...surfaceCounts.values()].some((count) => count > 1);
    const surfaceKey = homograph
      ? [...surfaceCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]
      : members[0]!.surfaceKey;
    const museums = [...new Set(members.map((member) => member.museum))].sort();
    const crossMuseum = museums.length > 1;
    const validSourceConfirmations = [...new Set(members.flatMap((member) => member.sourceConfirmations))]
      .filter((id) => allConfirmations.some((confirmation) => confirmation.id === id && confirmation.kind === "source_relation"));
    const hasLinkSignal = homograph || clusterEdges.some((edge) => edge.reason === "near");
    const missingCrossDedupBasis = crossMuseum && hasLinkSignal && validSourceConfirmations.length === 0;
    const allResolved = members.every((member) =>
      member.object.state === "resolved" || member.object.state === "not_applicable");
    const sameObjectConfirmed = crossMuseum && members.every((member) => member.object.objectId)
      && this.clusterHasSameObjectConfirmation(members, allConfirmations);

    let classification: ClusterView["classification"];
    let distinction: string;
    if (!crossMuseum) {
      classification = "single_museum";
      distinction = "同一场馆内的问法簇，按馆内发行规则处理";
    } else if (!allResolved) {
      classification = "unresolved_homograph";
      const unresolved = members.filter((member) => member.object.state !== "resolved");
      distinction = `同形/近似用法中 ${unresolved.map((member) => `${member.museum}/${member.itemId}`).join("、")} 缺少可核对的对象证据，`
        + "该用法只适合保留在采集馆的独立材料中，不进入本次联合发行";
    } else if (sameObjectConfirmed) {
      classification = "same_object_usage";
      distinction = this.describeUsages(members) + "；目录确认这些馆属条目指向同一件实物";
    } else if (homograph) {
      classification = "distinguishable_homograph";
      distinction = this.describeUsages(members) + "；给定目录证据下，同形用法可按各自核定对象区分";
    } else {
      classification = "cross_museum_related";
      distinction = this.describeUsages(members);
    }

    const forcedTrainReasons: string[] = [];
    const exposed = members.filter((member) => member.exposures.length > 0);
    for (const member of exposed) {
      for (const hit of member.exposures) {
        forcedTrainReasons.push(
          `${member.museum}/${member.itemId} 的${hit.match === "literal" ? "字面" : "模板"}问法已在旧清单 ${hit.deliveryId}（${hit.museum}/${hit.itemId}）中交给训练方`,
        );
      }
    }
    if (missingCrossDedupBasis) {
      forcedTrainReasons.push("跨馆同形/近重的来源或复述关系尚无双方核对版本的确认，联合留出不得视为无关");
    }
    return {
      key: members.map((member) => member.key).sort().join("|"),
      surfaceKey, homograph, crossMuseum, museums, classification, distinction,
      members: [...members].sort((a, b) => a.key.localeCompare(b.key)),
      links: clusterEdges.map((edge) => ({
        left: edge.left, right: edge.right, reason: edge.reason,
        ...(edge.score === undefined ? {} : { score: edge.score }),
      })),
      validSourceConfirmations, missingCrossDedupBasis,
      forcedTrain: forcedTrainReasons.length > 0,
      forcedTrainReasons: [...new Set(forcedTrainReasons)],
    };
  }

  private clusterHasSameObjectConfirmation(members: FormView[], allConfirmations: Confirmation[]): boolean {
    const objectKeys = new Set(members.map((member) => `${member.museum}/${member.object.objectId}`));
    return allConfirmations.some((confirmation) => {
      if (confirmation.kind !== "same_object" || confirmation.status !== "active" || confirmation.basis.kind !== "same_object") {
        return false;
      }
      if (this.evaluate(confirmation).state !== "valid") {
        return false;
      }
      const a = `${confirmation.basis.a.museum}/${confirmation.basis.a.objectId}`;
      const b = `${confirmation.basis.b.museum}/${confirmation.basis.b.objectId}`;
      return objectKeys.has(a) && objectKeys.has(b);
    });
  }

  private describeUsages(members: FormView[]): string {
    return members.map((member) => {
      const object = member.object;
      return `${member.museum}/${member.itemId} → ${object.objectId ?? "?"}《${object.objectName ?? "未命名"}》`
        + `（目录 v${object.catalogVersion ?? "?"}，采集点 ${object.site ?? "?"}，采集时间 ${object.collectedAt ?? "?"}）`;
    }).join("；");
  }

  private placementFor(
    clusters: ClusterView[],
    candidatesByKey: Map<string, Candidate>,
    policy: JointPolicy,
    decisions: Map<string, CoordinatorDecision>,
  ): Map<string, string> {
    const placement = new Map<string, string>();
    const freeGroups: Group[] = [];
    const freeClusterKeys: string[] = [];
    for (const cluster of clusters) {
      let clusterForcedTrain = cluster.forcedTrain;
      const effective: { key: string; valid: boolean; restricted: boolean }[] = [];
      for (const member of cluster.members) {
        const decision = decisions.get(member.key);
        const derivedValid = member.object.state === "resolved" || member.object.state === "not_applicable";
        const effectiveValid = decision ? decision.sampleValid : derivedValid;
        const derivedRestricted = member.exposures.length > 0;
        const effectiveRestricted = decision ? decision.holdoutRestricted : derivedRestricted;
        effective.push({ key: member.key, valid: effectiveValid, restricted: effectiveRestricted });
        if (!effectiveValid) {
          placement.set(member.key, "excluded");
        }
        if (effectiveRestricted) {
          clusterForcedTrain = true;
        }
      }
      const validMembers = cluster.members.filter((member) => effective.find((entry) => entry.key === member.key)?.valid);
      if (validMembers.length === 0) {
        continue;
      }
      if (clusterForcedTrain) {
        for (const member of validMembers) {
          placement.set(member.key, "train");
        }
        continue;
      }
      const groupId = cluster.key;
      const readyCandidates = validMembers
        .map((member) => candidatesByKey.get(member.key))
        .filter((candidate): candidate is Candidate =>
          Boolean(candidate?.decision?.annotation.outcome === "include"))
        .map((candidate) => ({
          ...candidate,
          decision: candidate.decision as Candidate["decision"] & { annotation: { outcome: "include" } },
        }));
      freeGroups.push({
        id: groupId, members: readyCandidates, included: readyCandidates as Group["included"],
        links: [], aliases: new Map<string, string>(),
      });
      freeClusterKeys.push(groupId);
    }
    if (freeGroups.length > 0) {
      const intentIds = [...new Set(
        clusters.flatMap((cluster) => cluster.members.map((member) => member.intent).filter((intent): intent is string => Boolean(intent))),
      )].sort();
      const allocation = allocate(freeGroups, intentIds, {
        taxonomy: policy.taxonomy ?? "joint",
        holdoutPercent: policy.holdoutPercent,
        minPerIntent: policy.minPerIntent,
        seed: policy.seed,
      });
      for (const key of freeClusterKeys) {
        const partition = allocation.partitions.get(key) ?? "train";
        const cluster = clusters.find((entry) => entry.key === key)!;
        for (const member of cluster.members) {
          if (!placement.has(member.key)) {
            placement.set(member.key, partition);
          }
        }
      }
    }
    return placement;
  }

  private coverageOf(clusters: ClusterView[], placement: Map<string, string>, policy: JointPolicy): CoverageCount[] {
    const intentIds = policy.taxonomy
      ? this.corpus.taxonomy(policy.taxonomy)?.intents.map((intent) => intent.id) ?? []
      : [...new Set(clusters.flatMap((cluster) => cluster.members.map((member) => member.intent).filter((intent): intent is string => Boolean(intent))))].sort();
    return intentIds.map((intent) => {
      const members = clusters.flatMap((cluster) => cluster.members.filter((member) => member.intent === intent));
      const placed = members.filter((member) => placement.get(member.key) === "train" || placement.get(member.key) === "holdout");
      const groupSet = new Set(
        clusters.filter((cluster) => cluster.members.some((member) => member.intent === intent)
          && cluster.members.some((member) => ["train", "holdout"].includes(placement.get(member.key) ?? "")))
          .map((cluster) => cluster.key),
      );
      return {
        intent,
        total: placed.length,
        train: placed.filter((member) => placement.get(member.key) === "train").length,
        holdout: placed.filter((member) => placement.get(member.key) === "holdout").length,
        independentGroups: groupSet.size,
      };
    });
  }

  private buildBlocks(
    clusters: ClusterView[],
    forms: FormView[],
    coverage: CoverageCount[],
    policy: JointPolicy,
    confirmations: Confirmation[],
  ): ReadinessBlock[] {
    const blocks: ReadinessBlock[] = [];
    const missingObjects = forms.filter((form) =>
      form.object.state === "missing_evidence" || form.object.state === "stale_revision"
      || form.object.state === "catalog_missing");
    if (missingObjects.length > 0) {
      blocks.push({
        code: "missing_object_evidence",
        message: "部分问句缺少本馆指称/限定语原文证据或对象核定，不能带对象进入联合发行",
        items: missingObjects.map((form) => ({ museum: form.museum, itemId: form.itemId })),
      });
    }
    const missingBasis = clusters.filter((cluster) => cluster.missingCrossDedupBasis);
    if (missingBasis.length > 0) {
      blocks.push({
        code: "missing_cross_dedup_basis",
        message: "跨馆同形或近似问法缺少已交换、可核对版本的复述/来源关系确认",
        clusters: missingBasis.map((cluster) => cluster.key),
        owed: this.buildOwed(missingBasis, this.store.requests("open"), confirmations),
      });
    }
    const deficient = coverage.filter((row) => row.total > 0 && (row.train < policy.minPerIntent || row.holdout < policy.minPerIntent));
    const emptyIntents = coverage.filter((row) => row.total === 0 && policy.taxonomy);
    const coverageIntents = [...new Set([...deficient, ...emptyIntents].map((row) => row.intent))];
    if (coverageIntents.length > 0) {
      blocks.push({
        code: "missing_independent_coverage",
        message: "按现有独立问法簇分配后，部分意图在训练或留出侧达不到每侧最少样本覆盖",
        intents: coverageIntents,
      });
    }
    return blocks;
  }

  private buildOwed(clusters: ClusterView[], openRequests: ConfirmationRequest[], _confirmations?: Confirmation[]): OwedConfirmation[] {
    const owed: OwedConfirmation[] = openRequests.map((request) => ({
      requestId: request.id, kind: request.kind, toMuseum: request.toMuseum,
      fromMuseum: request.fromMuseum, topic: request.topic, reason: request.reason || "等待被请求馆补交版本可核对的确认",
    }));
    const requestTopics = new Set(openRequests.map((request) => `${request.kind}:${request.topic}`));
    for (const cluster of clusters.filter((cluster) => cluster.missingCrossDedupBasis)) {
      for (const museum of cluster.museums) {
        const topic = `跨馆排重 ${cluster.key}`;
        if (requestTopics.has(`source_relation:${topic}`)) {
          continue;
        }
        owed.push({
          requestId: null, kind: "source_relation", toMuseum: museum, fromMuseum: null,
          topic, reason: "该同形/近重簇需要来源或复述关系确认后才能用于联合留出",
        });
      }
    }
    return owed;
  }

  // ---- 联合计划（两项决定） ----

  createPlan(value: unknown, actor: Actor): JointPlan {
    const data = fields(value, ["id"], ["policy", "decisions", "note"]);
    const planId = id(data.id, "联合计划编号");
    if (this.store.plan(planId)) {
      conflict("plan_exists", "联合计划编号已存在");
    }
    const policy = readJointPolicy(data.policy);
    const context = this.analyze(policy);
    const decisionInputs = data.decisions === undefined ? [] : list(data.decisions, "两项决定", 0, 32) as unknown[];
    const decisions = new Map<string, CoordinatorDecision>();
    const decisionRecords: CoordinatorDecision[] = [];
    const now = this.clock();
    for (const part of decisionInputs) {
      const entry = fields(part, ["museum", "itemId", "sampleValid", "holdoutRestricted"], ["note"]);
      const museum = id(entry.museum, "场馆编号");
      const itemId = id(entry.itemId, "问句编号");
      if (typeof entry.sampleValid !== "boolean" || typeof entry.holdoutRestricted !== "boolean") {
        throw new Problem(422, "invalid_input", "两项决定须为布尔值");
      }
      const key = memberKey(museum, itemId);
      const form = context.forms.find((candidate) => candidate.key === key);
      if (!form) {
        conflict("decision_target_unknown", "决定指向的问句不在本次联合范围的已纳入语料中", { museum, itemId });
      }
      if (entry.sampleValid === true
        && form.object.state !== "resolved" && form.object.state !== "not_applicable") {
        throw new Problem(409, "object_evidence_missing",
          "对象证据尚未核定，联合用稿员不能裁定该句带对象成为有效样本；请先收取本馆更正证据",
          { museum, itemId, resolution: form.object });
      }
      if (entry.holdoutRestricted === false && form.exposures.length > 0) {
        throw new Problem(409, "exposure_restriction_locked",
          "旧交付清单中的暴露依据仍然有效，不能裁定该问法用于联合留出",
          { museum, itemId, matches: form.exposures });
      }
      const decision: CoordinatorDecision = {
        sampleValid: entry.sampleValid,
        holdoutRestricted: entry.holdoutRestricted,
        note: entry.note === undefined ? "" : labelText(entry.note, "决定说明", 500),
        actor: actor.id, decidedAt: now,
      };
      decisions.set(key, decision);
      decisionRecords.push(decision);
    }

    const placement = this.placementFor(context.clusters, context.candidates, policy, decisions);
    const determinations: MemberDetermination[] = context.forms.map((form) => {
      const decision = decisions.get(form.key) ?? null;
      const derivedValid = form.object.state === "resolved" || form.object.state === "not_applicable";
      const effectiveSampleValid = decision ? decision.sampleValid : derivedValid;
      const derivedRestricted = form.exposures.length > 0;
      const effectiveHoldoutRestricted = decision ? decision.holdoutRestricted : derivedRestricted;
      const assigned = (placement.get(form.key) ?? "excluded") as MemberDetermination["placement"];
      const reasons: string[] = [];
      if (!effectiveSampleValid) {
        reasons.push(form.object.reason);
      }
      if (effectiveHoldoutRestricted) {
        reasons.push("旧清单暴露：" + form.exposures.map((hit) => `${hit.deliveryId}#${hit.itemId}(${hit.match})`).join("、"));
      }
      const cluster = context.clusters.find((candidate) => candidate.members.some((member) => member.key === form.key))!;
      if (cluster.missingCrossDedupBasis && assigned !== "excluded") {
        reasons.push("跨馆排重依据待补，保守置于训练侧");
      }
      if (assigned === "holdout") {
        reasons.push("对象已核定、无旧暴露且簇内关系依据齐备，分配到留出");
      }
      const objectSample = {
        valid: derivedValid,
        reasons: derivedValid
          ? (form.object.state === "not_applicable"
            ? ["服务类问法不指向展品对象"]
            : ["指称证据与采集地点、时间、目录对象相互对应"])
          : [form.object.reason],
        basis: [
          ...(form.object.attributionId ? [`attribution:${form.object.attributionId}@v${form.object.attrVersion}`] : []),
          ...(form.object.objectId ? [`catalog:${form.museum}/${form.object.objectId}@v${form.object.catalogVersion}`] : []),
        ],
      };
      const holdoutExposure = {
        restricted: derivedRestricted,
        matches: form.exposures,
        rules: TEMPLATE_RULES,
      };
      return {
        key: form.key, museum: form.museum, itemId: form.itemId, revision: form.revision, intent: form.intent,
        object: form.object, objectSample, holdoutExposure, decision,
        effectiveSampleValid, effectiveHoldoutRestricted, placement: assigned, reasons, textShared: form.textShared,
      };
    });
    const coverage = this.coverageOf(context.clusters, placement, policy);
    const blocks = this.buildBlocks(context.clusters, context.forms, coverage, policy, this.store.confirmations());
    const train = determinations.filter((entry) => entry.placement === "train").length;
    const holdout = determinations.filter((entry) => entry.placement === "holdout").length;
    const excluded = determinations.filter((entry) => entry.placement === "excluded").length;
    const plan: JointPlan = {
      id: planId, policy, createdAt: now, actor: actor.id,
      fingerprint: "",
      readiness: context.report,
      determinations, decisions: decisionRecords, coverage, blocks,
      issuable: !blocks.some((block) => block.code === "missing_independent_coverage"),
      counts: { train, holdout, excluded },
    };
    plan.fingerprint = fingerprint({
      id: planId, policy, determinations: determinations.map((entry) => ({
        key: entry.key, placement: entry.placement, effectiveSampleValid: entry.effectiveSampleValid,
        effectiveHoldoutRestricted: entry.effectiveHoldoutRestricted,
      })),
      decisions: decisionRecords, coverage, blocks,
    });
    this.store.addPlan(plan);
    return plan;
  }

  listPlans(afterInput: string, limit: number) {
    const after = afterInput === "" ? "" : id(afterInput, "分页位置");
    return { items: this.store.plans(after, limit) };
  }

  planDetail(idInput: string): { plan: JointPlan } {
    return { plan: this.store.plan(id(idInput, "联合计划编号")) ?? missing("联合计划") };
  }

  // ---- 联合发行 ----

  issueRelease(value: unknown, actor: Actor): { release: JointReleaseManifest } {
    const data = fields(value, ["id", "planId", "fingerprint"]);
    const releaseId = id(data.id, "联合发行编号");
    if (this.store.release(releaseId)) {
      conflict("joint_release_exists", "联合发行编号已存在");
    }
    const planId = id(data.planId, "联合计划编号");
    const plan = this.store.plan(planId) ?? missing("联合计划");
    const observed = sha256Field(data.fingerprint, "计划摘要");
    if (plan.fingerprint !== observed) {
      conflict("stale_joint_plan", "联合计划摘要已变化，请重新读取计划后发行", { fingerprint: plan.fingerprint });
    }
    if (!plan.issuable) {
      conflict("joint_release_blocked", "联合计划仍有独立样本覆盖缺口，请调整种子、比例或补充独立问句", plan.blocks);
    }
    const corrections = this.store.corrections();
    const rows: JointRow[] = [];
    const restrictedMembers: JointReleaseManifest["restrictedMembers"] = [];
    for (const determination of plan.determinations) {
      if (determination.placement !== "train" && determination.placement !== "holdout") {
        continue;
      }
      const form = plan.readiness.clusters
        .flatMap((cluster) => cluster.members)
        .find((member) => member.key === determination.key);
      const cluster = plan.readiness.clusters.find((candidate) =>
        candidate.members.some((member) => member.key === determination.key))!;
      const deliveries = [...new Set(determination.holdoutExposure.matches.map((hit) => hit.deliveryId))];
      const correctionIds = corrections
        .filter((correction) => correction.amendsItem === determination.itemId && correction.museum === determination.museum)
        .map((correction) => correction.id);
      const confirmations = [...new Set([
        ...(form?.sourceConfirmations ?? []), ...(form?.objectConfirmations ?? []),
        ...cluster.validSourceConfirmations,
      ])];
      if (!determination.textShared) {
        restrictedMembers.push({
          museum: determination.museum, itemId: determination.itemId, revision: determination.revision,
          textSha256: form?.textSha256 ?? "", reason: "该原话未获跨馆共享许可，联合导出仅保留摘要与关系依据",
        });
        continue;
      }
      const revision = this.corpus.revision(determination.itemId, determination.revision);
      if (!revision) {
        throw new Problem(503, "pin_unavailable", "发行定位的修订已不可读取");
      }
      rows.push({
        museum: determination.museum, itemId: determination.itemId, revision: determination.revision,
        partition: determination.placement, intent: determination.intent,
        text: revision.text, textIncluded: true, textSha256: sha256Text(revision.text),
        surfaceKey: form?.surfaceKey ?? surfaceKeyOf(revision.text),
        templateKey: form?.templateKey ?? templateKeyOf(revision.text),
        group: cluster.key,
        object: determination.object.state === "resolved" && determination.object.attributionId
          && determination.object.objectId
          ? {
            objectId: determination.object.objectId, objectName: determination.object.objectName,
            attributionId: determination.object.attributionId, attrVersion: determination.object.attrVersion ?? 0,
            catalogVersion: determination.object.catalogVersion ?? 0,
            site: determination.object.site ?? "", collectedAt: determination.object.collectedAt ?? "",
          }
          : null,
        basis: { confirmations, deliveries, corrections: correctionIds },
        decision: determination.decision,
      });
    }
    const trainRows = rows.filter((row) => row.partition === "train");
    const holdoutRows = rows.filter((row) => row.partition === "holdout");
    const exports = {
      train: this.packJoint(trainRows),
      holdout: this.packJoint(holdoutRows),
    };
    const manifest: JointReleaseManifest = {
      format: 1, id: releaseId, planId, fingerprint: plan.fingerprint, actor: actor.id,
      issuedAt: this.clock(), policy: plan.policy, clusters: plan.readiness.clusters,
      determinations: plan.determinations, rows, restrictedMembers, outstanding: plan.readiness.owed,
      coverage: plan.coverage,
      counts: { train: trainRows.length, holdout: holdoutRows.length },
      exports,
    };
    this.store.addRelease(manifest, rows);
    return { release: manifest };
  }

  private packJoint(rows: readonly JointRow[]): JointReleaseManifest["exports"]["train"] {
    const text = rows.map((row) => JSON.stringify(row) + "\n").join("");
    return {
      sha256: sha256Text(text), bytes: Buffer.byteLength(text, "utf8"), rows: rows.length,
    };
  }

  listReleases() {
    return { items: this.store.releases().map((release) => ({
      id: release.id, planId: release.planId, actor: release.actor, issuedAt: release.issuedAt,
      fingerprint: release.fingerprint, counts: release.counts, restrictedMembers: release.restrictedMembers.length,
      outstanding: release.outstanding.length,
    })) };
  }

  releaseDetail(idInput: string): { release: JointReleaseManifest } {
    return { release: this.store.release(id(idInput, "联合发行编号")) ?? missing("联合发行") };
  }

  exportRows(idInput: string, partitionInput: string): string {
    const release = this.store.release(id(idInput, "联合发行编号")) ?? missing("联合发行");
    const partition = choice(partitionInput, "分区", ["train", "holdout"] as const);
    const rows = this.store.releaseRows(release.id, partition);
    const text = rows.map((row) => JSON.stringify(row) + "\n").join("");
    const receipt = release.exports[partition];
    if (receipt.rows !== rows.length || sha256Text(text) !== receipt.sha256 || Buffer.byteLength(text, "utf8") !== receipt.bytes) {
      throw new Problem(503, "payload_unavailable", "联合发行文件与清单核对失败，暂时无法提供下载");
    }
    return text;
  }
}

// ---- 输入端点解析 ----

function readObjectEndpoint(value: unknown): { museum: string; objectId: string } {
  const data = fields(value, ["museum", "objectId"]);
  return { museum: id(data.museum, "场馆编号"), objectId: id(data.objectId, "展品对象编号") };
}

function readQuestionEndpoint(value: unknown): { museum: string; itemId: string; revision: number } {
  const data = fields(value, ["museum", "itemId", "revision"]);
  return {
    museum: id(data.museum, "场馆编号"), itemId: id(data.itemId, "问句编号"),
    revision: integer(data.revision, "问句修订号", 1),
  };
}

function assertQuestionEndpoint(
  endpoint: { museum: string; itemId: string; revision: number },
  corpus: Corpus,
): string {
  const question = corpus.question(endpoint.itemId) ?? missing("来件问句");
  if (question.museum !== endpoint.museum) {
    throw new Problem(403, "museum_scope", "确认端点的场馆与问句馆属不一致");
  }
  const revision = corpus.revision(endpoint.itemId, endpoint.revision) ?? missing("来件修订");
  return sha256Text(revision.text);
}

function assertPackageCoversCatalog(
  pins: readonly ExchangePin[],
  museum: string,
  objectId: string,
  catalogVersion: number,
  store: JointStore,
): void {
  const covered = pins.some((pin) => {
    const pack = store.exchange(pin.packageId, pin.version);
    return pack?.museum === museum && pack.catalog.some((entry) => entry.objectId === objectId && entry.version === catalogVersion);
  });
  if (!covered) {
    throw new Problem(422, "basis_not_exchanged",
      `同物确认缺少已交换目录依据：${museum}/${objectId}@v${catalogVersion} 未出现在所引用交换包中`);
  }
}

function assertPackageCoversUtterance(
  pins: readonly ExchangePin[],
  museum: string,
  itemId: string,
  revision: number,
  textSha256: string,
  store: JointStore,
): void {
  const covered = pins.some((pin) => {
    const pack = store.exchange(pin.packageId, pin.version);
    return pack?.museum === museum && pack.utterances.some((entry) =>
      entry.itemId === itemId && entry.revision === revision && entry.textSha256 === textSha256);
  });
  if (!covered) {
    throw new Problem(422, "basis_not_exchanged",
      `来源确认缺少已交换来件依据：${museum}/${itemId}@r${revision} 未出现在所引用交换包中`);
  }
}

function confirmationInvolvesMuseum(confirmation: Confirmation, museum: string): boolean {
  if (confirmation.confirmingMuseum === museum) {
    return true;
  }
  if (confirmation.basis.kind === "same_object") {
    return [confirmation.basis.a, confirmation.basis.b].some((endpoint) => endpoint.museum === museum);
  }
  return [confirmation.basis.a, confirmation.basis.b].some((endpoint) => endpoint.museum === museum);
}
