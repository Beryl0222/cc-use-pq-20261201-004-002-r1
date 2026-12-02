import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";
import type {
  Attribution,
  CatalogObject,
  Confirmation,
  ConfirmationRequest,
  Correction,
  Delivery,
  ExposureHit,
  ExchangePackage,
  JointPlan,
  JointReleaseManifest,
  JointRow,
} from "./types.js";

function decode<T>(text: string): T {
  return JSON.parse(text) as T;
}

interface CatalogRow {
  museum: string;
  object_id: string;
  version: number;
  name: string;
  location: string;
  zone: string;
  digest: string;
  actor: string;
  created_at: string;
}

interface AttributionRow {
  id: string;
  museum: string;
  item_id: string;
  revision: number;
  attr_version: number;
  object_id: string;
  catalog_version: number;
  site: string;
  collected_at: string;
  evidence: string;
  note: string;
  digest: string;
  actor: string;
  created_at: string;
}

interface ExchangeRow {
  package_id: string;
  museum: string;
  version: number;
  title: string;
  document: string;
  digest: string;
  actor: string;
  created_at: string;
}

interface ConfirmationRow {
  id: string;
  kind: Confirmation["kind"];
  status: Confirmation["status"];
  confirming_museum: string;
  actor: string;
  document: string;
  digest: string;
  request_id: string | null;
  created_at: string;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
  withdraw_reason: string | null;
}

interface RequestRow {
  id: string;
  kind: ConfirmationRequest["kind"];
  from_museum: string;
  to_museum: string;
  topic: string;
  subject: string;
  reason: string;
  status: ConfirmationRequest["status"];
  actor: string;
  created_at: string;
  updated_at: string;
  response_confirmation: string | null;
}

interface DeliveryRow {
  id: string;
  museum: string;
  recipient: string;
  document: string;
  digest: string;
  actor: string;
  created_at: string;
}

interface CorrectionRow {
  id: string;
  museum: string;
  target_type: Correction["targetType"];
  amends_delivery: string | null;
  amends_item: string | null;
  document: string;
  effect: Correction["effect"];
  affected: string;
  actor: string;
  created_at: string;
}

interface PlanRow {
  id: string;
  actor: string;
  document: string;
  fingerprint: string;
  created_at: string;
}

interface ReleaseRowRecord {
  id: string;
  plan_id: string;
  actor: string;
  document: string;
  fingerprint: string;
  created_at: string;
}

export class JointStore {
  private readonly statements = new Map<string, StatementSync>();

  constructor(private readonly db: DatabaseSync) {}

  private statement(sql: string): StatementSync {
    const existing = this.statements.get(sql);
    if (existing) {
      return existing;
    }
    const prepared = this.db.prepare(sql);
    this.statements.set(sql, prepared);
    return prepared;
  }

  private one<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.statement(sql).get(...values) as T | undefined;
  }

  private all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.statement(sql).all(...values) as T[];
  }

  private run(sql: string, ...values: SQLInputValue[]): void {
    this.statement(sql).run(...values);
  }

  // ---- 目录对象 ----

  addCatalogObject(object: CatalogObject): void {
    this.run(
      "INSERT INTO joint_catalog_objects VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      object.museum, object.objectId, object.version, object.name, object.location, object.zone,
      object.digest, object.actor, object.createdAt,
    );
  }

  catalogObject(museum: string, objectId: string, version?: number): CatalogObject | undefined {
    const row = version === undefined
      ? this.one<CatalogRow>(
        `SELECT * FROM joint_catalog_objects WHERE museum = ? AND object_id = ?
         ORDER BY version DESC LIMIT 1`, museum, objectId)
      : this.one<CatalogRow>(
        "SELECT * FROM joint_catalog_objects WHERE museum = ? AND object_id = ? AND version = ?",
        museum, objectId, version);
    return row && catalogOf(row);
  }

  catalogVersions(museum: string, objectId: string): CatalogObject[] {
    return this.all<CatalogRow>(
      "SELECT * FROM joint_catalog_objects WHERE museum = ? AND object_id = ? ORDER BY version",
      museum, objectId,
    ).map(catalogOf);
  }

  currentCatalogObjects(museum?: string): CatalogObject[] {
    const rows = museum === undefined
      ? this.all<CatalogRow>(`SELECT c.* FROM joint_catalog_objects c
          JOIN (SELECT museum, object_id, max(version) AS v FROM joint_catalog_objects GROUP BY museum, object_id) m
          ON m.museum = c.museum AND m.object_id = c.object_id AND m.v = c.version ORDER BY c.museum, c.object_id`)
      : this.all<CatalogRow>(`SELECT c.* FROM joint_catalog_objects c
          JOIN (SELECT object_id, max(version) AS v FROM joint_catalog_objects WHERE museum = ? GROUP BY object_id) m
          ON m.object_id = c.object_id AND m.v = c.version WHERE c.museum = ? ORDER BY c.object_id`,
        museum, museum);
    return rows.map(catalogOf);
  }

  nextCatalogVersion(museum: string, objectId: string): number {
    const row = this.one<{ v: number | null }>(
      "SELECT max(version) AS v FROM joint_catalog_objects WHERE museum = ? AND object_id = ?", museum, objectId);
    return (row?.v ?? 0) + 1;
  }

  // ---- 对象核定 ----

  addAttribution(attribution: Attribution): void {
    this.run(
      "INSERT INTO joint_attributions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      attribution.id, attribution.museum, attribution.itemId, attribution.revision, attribution.attrVersion,
      attribution.objectId, attribution.catalogVersion, attribution.site, attribution.collectedAt,
      JSON.stringify(attribution.evidence), attribution.note, attribution.digest,
      attribution.actor, attribution.createdAt,
    );
  }

  attribution(id: string): Attribution | undefined {
    const row = this.one<AttributionRow>("SELECT * FROM joint_attributions WHERE id = ?", id);
    return row && attributionOf(row);
  }

  latestAttribution(museum: string, itemId: string): Attribution | undefined {
    const row = this.one<AttributionRow>(
      `SELECT * FROM joint_attributions WHERE museum = ? AND item_id = ?
       ORDER BY attr_version DESC LIMIT 1`, museum, itemId);
    return row && attributionOf(row);
  }

  attributions(filter: { museum?: string; itemId?: string }): Attribution[] {
    const clauses: string[] = [];
    const values: SQLInputValue[] = [];
    if (filter.museum) {
      clauses.push("museum = ?");
      values.push(filter.museum);
    }
    if (filter.itemId) {
      clauses.push("item_id = ?");
      values.push(filter.itemId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.all<AttributionRow>(
      `SELECT * FROM joint_attributions ${where} ORDER BY museum, item_id, attr_version`, ...values,
    ).map(attributionOf);
  }

  nextAttrVersion(museum: string, itemId: string): number {
    const row = this.one<{ v: number | null }>(
      "SELECT max(attr_version) AS v FROM joint_attributions WHERE museum = ? AND item_id = ?", museum, itemId);
    return (row?.v ?? 0) + 1;
  }

  // ---- 交换包 ----

  addExchange(pack: ExchangePackage): void {
    this.run(
      "INSERT INTO joint_exchanges VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      pack.packageId, pack.museum, pack.version, pack.title, JSON.stringify(pack), pack.digest,
      pack.actor, pack.publishedAt,
    );
  }

  exchange(packageId: string, version: number): ExchangePackage | undefined {
    const row = this.one<ExchangeRow>(
      "SELECT * FROM joint_exchanges WHERE package_id = ? AND version = ?", packageId, version);
    return row && decode<ExchangePackage>(row.document);
  }

  latestExchange(packageId: string): ExchangePackage | undefined {
    const row = this.one<ExchangeRow>(
      "SELECT * FROM joint_exchanges WHERE package_id = ? ORDER BY version DESC LIMIT 1", packageId);
    return row && decode<ExchangePackage>(row.document);
  }

  exchanges(museum?: string): ExchangePackage[] {
    const rows = museum === undefined
      ? this.all<ExchangeRow>("SELECT * FROM joint_exchanges ORDER BY package_id, version")
      : this.all<ExchangeRow>("SELECT * FROM joint_exchanges WHERE museum = ? ORDER BY package_id, version", museum);
    return rows.map((row) => decode<ExchangePackage>(row.document));
  }

  // ---- 确认 ----

  addConfirmation(confirmation: Confirmation): void {
    this.run(
      "INSERT INTO joint_confirmations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      confirmation.id, confirmation.kind, confirmation.status, confirmation.confirmingMuseum,
      confirmation.actor, JSON.stringify(confirmation.basis), confirmation.digest, confirmation.requestId,
      confirmation.createdAt, confirmation.withdrawnAt, confirmation.withdrawnBy, confirmation.withdrawReason,
    );
  }

  confirmation(id: string): Confirmation | undefined {
    const row = this.one<ConfirmationRow>("SELECT * FROM joint_confirmations WHERE id = ?", id);
    return row && confirmationOf(row);
  }

  confirmations(filter: { kind?: string; status?: string; museum?: string } = {}): Confirmation[] {
    const clauses: string[] = [];
    const values: SQLInputValue[] = [];
    if (filter.kind) {
      clauses.push("kind = ?");
      values.push(filter.kind);
    }
    if (filter.status) {
      clauses.push("status = ?");
      values.push(filter.status);
    }
    if (filter.museum) {
      clauses.push("confirming_museum = ?");
      values.push(filter.museum);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.all<ConfirmationRow>(
      `SELECT * FROM joint_confirmations ${where} ORDER BY created_at, id`, ...values,
    ).map(confirmationOf);
  }

  withdrawConfirmation(id: string, at: string, by: string, reason: string): void {
    this.run(
      "UPDATE joint_confirmations SET status = 'withdrawn', withdrawn_at = ?, withdrawn_by = ?, withdraw_reason = ? WHERE id = ?",
      at, by, reason, id,
    );
  }

  // ---- 确认请求 ----

  addRequest(request: ConfirmationRequest): void {
    this.run(
      "INSERT INTO joint_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      request.id, request.kind, request.fromMuseum, request.toMuseum, request.topic,
      JSON.stringify(request.subject), request.reason, request.status, request.actor,
      request.createdAt, request.updatedAt, request.responseConfirmationId,
    );
  }

  request(id: string): ConfirmationRequest | undefined {
    const row = this.one<RequestRow>("SELECT * FROM joint_requests WHERE id = ?", id);
    return row && requestOf(row);
  }

  requests(status?: string): ConfirmationRequest[] {
    const rows = status === undefined
      ? this.all<RequestRow>("SELECT * FROM joint_requests ORDER BY created_at, id")
      : this.all<RequestRow>("SELECT * FROM joint_requests WHERE status = ? ORDER BY created_at, id", status);
    return rows.map(requestOf);
  }

  answerRequest(id: string, at: string, confirmationId: string): void {
    this.run(
      "UPDATE joint_requests SET status = 'answered', updated_at = ?, response_confirmation = ? WHERE id = ?",
      at, confirmationId, id,
    );
  }

  // ---- 交付清单与暴露登记 ----

  addDelivery(delivery: Delivery): void {
    this.run(
      "INSERT INTO joint_deliveries VALUES (?, ?, ?, ?, ?, ?, ?)",
      delivery.id, delivery.museum, delivery.recipient, JSON.stringify(delivery), delivery.digest,
      delivery.actor, delivery.createdAt,
    );
    for (const item of delivery.items) {
      this.run(
        "INSERT INTO joint_exposures VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        delivery.id, item.museum, item.itemId, item.revision, item.surfaceKey, item.templateKey,
        item.textSha256, item.attributionId,
      );
    }
  }

  delivery(id: string): Delivery | undefined {
    const row = this.one<DeliveryRow>("SELECT * FROM joint_deliveries WHERE id = ?", id);
    return row && decode<Delivery>(row.document);
  }

  deliveries(): Delivery[] {
    return this.all<DeliveryRow>("SELECT * FROM joint_deliveries ORDER BY created_at, id")
      .map((row) => decode<Delivery>(row.document));
  }

  exposureMatches(surfaceKey: string, templateKey: string): ExposureHit[] {
    const rows = this.all<{
      delivery_id: string; created_at: string; museum: string; item_id: string; revision: number;
      attribution_id: string | null; surface_key: string; template_key: string; literal: number; templ: number;
    }>(`
      SELECT e.delivery AS delivery_id, d.created_at AS created_at, e.museum, e.item_id, e.revision,
        e.attribution_id AS attribution_id, e.surface_key, e.template_key,
        CASE WHEN e.surface_key = ? THEN 1 ELSE 0 END AS literal,
        CASE WHEN e.template_key = ? THEN 1 ELSE 0 END AS templ
      FROM joint_exposures e JOIN joint_deliveries d ON d.id = e.delivery
      WHERE e.surface_key = ? OR e.template_key = ?
      ORDER BY d.created_at, e.delivery, e.item_id`,
      surfaceKey, templateKey, surfaceKey, templateKey,
    );
    const hits: ExposureHit[] = [];
    for (const row of rows) {
      const base = {
        deliveryId: row.delivery_id,
        deliveryCreatedAt: row.created_at,
        museum: row.museum,
        itemId: row.item_id,
        revision: row.revision,
        attributionId: row.attribution_id,
        surfaceKey: row.surface_key,
        templateKey: row.template_key,
      };
      // 同一已见清单行同时命中字面与模板时，优先按字面暴露登记，避免重复计数。
      hits.push({ ...base, match: row.literal ? "literal" : "template" });
    }
    return hits;
  }

  // ---- 更正 ----

  addCorrection(correction: Correction): void {
    this.run(
      "INSERT INTO joint_corrections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      correction.id, correction.museum, correction.targetType, correction.amendsDelivery,
      correction.amendsItem, JSON.stringify(correction), correction.effect,
      JSON.stringify(correction.impacts), correction.actor, correction.createdAt,
    );
  }

  correction(id: string): Correction | undefined {
    const row = this.one<CorrectionRow>("SELECT * FROM joint_corrections WHERE id = ?", id);
    return row && decode<Correction>(row.document);
  }

  corrections(museum?: string): Correction[] {
    const rows = museum === undefined
      ? this.all<CorrectionRow>("SELECT * FROM joint_corrections ORDER BY created_at, id")
      : this.all<CorrectionRow>("SELECT * FROM joint_corrections WHERE museum = ? ORDER BY created_at, id", museum);
    return rows.map((row) => decode<Correction>(row.document));
  }

  // ---- 联合计划与发行 ----

  addPlan(plan: JointPlan): void {
    this.run("INSERT INTO joint_plans VALUES (?, ?, ?, ?, ?)",
      plan.id, plan.actor, JSON.stringify(plan), plan.fingerprint, plan.createdAt);
  }

  plan(id: string): JointPlan | undefined {
    const row = this.one<PlanRow>("SELECT * FROM joint_plans WHERE id = ?", id);
    return row && decode<JointPlan>(row.document);
  }

  plans(after: string, limit: number): JointPlan[] {
    return this.all<PlanRow>("SELECT * FROM joint_plans WHERE id > ? ORDER BY id LIMIT ?", after, limit)
      .map((row) => decode<JointPlan>(row.document));
  }

  addRelease(manifest: JointReleaseManifest, rows: readonly JointRow[]): void {
    this.run("INSERT INTO joint_releases VALUES (?, ?, ?, ?, ?, ?)",
      manifest.id, manifest.planId, manifest.actor, JSON.stringify(manifest), manifest.fingerprint, manifest.issuedAt);
    for (const row of rows) {
      this.run("INSERT INTO joint_release_rows VALUES (?, ?, ?, ?, ?, ?)",
        manifest.id, row.museum, row.itemId, row.revision, row.partition, JSON.stringify(row));
    }
  }

  release(id: string): JointReleaseManifest | undefined {
    const row = this.one<ReleaseRowRecord>("SELECT * FROM joint_releases WHERE id = ?", id);
    return row && decode<JointReleaseManifest>(row.document);
  }

  releases(): JointReleaseManifest[] {
    return this.all<ReleaseRowRecord>("SELECT * FROM joint_releases ORDER BY created_at, id")
      .map((row) => decode<JointReleaseManifest>(row.document));
  }

  releaseRows(id: string, partition: "train" | "holdout"): JointRow[] {
    return this.all<{ document: string }>(
      "SELECT document FROM joint_release_rows WHERE release = ? AND partition = ? ORDER BY museum, item_id",
      id, partition,
    ).map((row) => decode<JointRow>(row.document));
  }
}

function catalogOf(row: CatalogRow): CatalogObject {
  return {
    museum: row.museum, objectId: row.object_id, version: row.version, name: row.name,
    location: row.location, zone: row.zone, digest: row.digest, actor: row.actor, createdAt: row.created_at,
  };
}

function attributionOf(row: AttributionRow): Attribution {
  return {
    id: row.id, museum: row.museum, itemId: row.item_id, revision: row.revision,
    attrVersion: row.attr_version, objectId: row.object_id, catalogVersion: row.catalog_version,
    site: row.site, collectedAt: row.collected_at, evidence: decode(row.evidence), note: row.note,
    digest: row.digest, actor: row.actor, createdAt: row.created_at,
  };
}

function confirmationOf(row: ConfirmationRow): Confirmation {
  return {
    id: row.id, kind: row.kind, status: row.status, confirmingMuseum: row.confirming_museum,
    actor: row.actor, requestId: row.request_id, basis: decode(row.document), digest: row.digest,
    createdAt: row.created_at, withdrawnAt: row.withdrawn_at, withdrawnBy: row.withdrawn_by,
    withdrawReason: row.withdraw_reason,
  };
}

function requestOf(row: RequestRow): ConfirmationRequest {
  return {
    id: row.id, kind: row.kind, fromMuseum: row.from_museum, toMuseum: row.to_museum,
    topic: row.topic, subject: decode(row.subject), reason: row.reason, status: row.status,
    actor: row.actor, createdAt: row.created_at, updatedAt: row.updated_at,
    responseConfirmationId: row.response_confirmation,
  };
}
