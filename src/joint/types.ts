import type { Taxonomy } from "../editing/taxonomy.js";

export type MuseumId = string;
export type EvidenceKind = "subject" | "requested" | "qualifier";

export interface EvidenceSpan {
  kind: EvidenceKind;
  start: number;
  end: number;
  quote: string;
}

/** 展品目录对象的一个不可变版本（馆内目录更正产生新版本，旧发行仍按旧版本解释）。 */
export interface CatalogObject {
  museum: MuseumId;
  objectId: string;
  version: number;
  name: string;
  location: string;
  zone: string;
  digest: string;
  actor: string;
  createdAt: string;
}

/** 本馆馆员对某问句修订中指称/限定语的原文证据与对象核定。 */
export interface Attribution {
  id: string;
  museum: MuseumId;
  itemId: string;
  revision: number;
  attrVersion: number;
  objectId: string;
  catalogVersion: number;
  site: string;
  collectedAt: string;
  evidence: EvidenceSpan[];
  note: string;
  digest: string;
  actor: string;
  createdAt: string;
}

export interface ExchangeUtterance {
  itemId: string;
  revision: number;
  shareText: boolean;
  /** 仅在 shareText 为 true 时携带获准共享的原文与规整键；否则只有摘要。 */
  text?: string;
  surfaceKey?: string;
  templateKey?: string;
  textSha256: string;
  family: string;
  intent: string | null;
}

export interface ExchangeCatalogEntry {
  objectId: string;
  version: number;
  name: string;
  location: string;
  zone: string;
  digest: string;
}

/** 一馆一次交换发布的获准共享范围快照，版本不可变、可核对摘要。 */
export interface ExchangePackage {
  format: 1;
  packageId: string;
  museum: MuseumId;
  version: number;
  title: string;
  sharedKinds: ("catalog" | "intents" | "utterances")[];
  catalog: ExchangeCatalogEntry[];
  intents: Taxonomy[];
  utterances: ExchangeUtterance[];
  publishedAt: string;
  actor: string;
  digest: string;
}

export type ConfirmationKind = "same_object" | "source_relation";
export type RelationKind = "paraphrase" | "derived_from";

export interface ExchangePin {
  packageId: string;
  version: number;
  digest: string;
}

export interface SameObjectBasis {
  kind: "same_object";
  exchanges: ExchangePin[];
  a: { museum: MuseumId; objectId: string; catalogVersion: number };
  b: { museum: MuseumId; objectId: string; catalogVersion: number };
  note: string;
}

export interface SourceRelationBasis {
  kind: "source_relation";
  relation: RelationKind;
  exchanges: ExchangePin[];
  a: { museum: MuseumId; itemId: string; revision: number; textSha256: string };
  b: { museum: MuseumId; itemId: string; revision: number; textSha256: string };
  note: string;
}

export type ConfirmationBasis = SameObjectBasis | SourceRelationBasis;

export interface Confirmation {
  id: string;
  kind: ConfirmationKind;
  status: "active" | "withdrawn";
  confirmingMuseum: MuseumId;
  actor: string;
  requestId: string | null;
  basis: ConfirmationBasis;
  digest: string;
  createdAt: string;
  withdrawnAt: string | null;
  withdrawnBy: string | null;
  withdrawReason: string | null;
}

export interface ConfirmationRequest {
  id: string;
  kind: ConfirmationKind;
  fromMuseum: MuseumId;
  toMuseum: MuseumId;
  topic: string;
  subject: unknown;
  reason: string;
  status: "open" | "answered" | "cancelled";
  actor: string;
  createdAt: string;
  updatedAt: string;
  responseConfirmationId: string | null;
}

export interface DeliveryItem {
  itemId: string;
  revision: number;
  textSha256: string;
  surfaceKey: string;
  templateKey: string;
  family: string;
  intent: string | null;
  attributionId: string | null;
  museum: MuseumId;
}

/** 各馆分别交给训练方的旧清单；不可变，是持续有效的暴露依据。 */
export interface Delivery {
  id: string;
  museum: MuseumId;
  recipient: string;
  items: DeliveryItem[];
  note: string;
  actor: string;
  createdAt: string;
  digest: string;
}

export interface ExposureHit {
  deliveryId: string;
  deliveryCreatedAt: string;
  museum: MuseumId;
  itemId: string;
  revision: number;
  match: "literal" | "template";
  surfaceKey: string;
  templateKey: string;
  attributionId: string | null;
}

export type CorrectionEffect = "invalidates_confirmation" | "supplements_evidence";

export interface CorrectionImpact {
  confirmationId: string;
  kind: ConfirmationKind;
  state: "superseded" | "valid";
  reason: string;
}

export interface Correction {
  id: string;
  museum: MuseumId;
  targetType: "attribution" | "catalog" | "mixed";
  amendsDelivery: string | null;
  amendsItem: string | null;
  reason: string;
  attribution: Attribution | null;
  catalogObject: CatalogObject | null;
  effect: CorrectionEffect;
  impacts: CorrectionImpact[];
  actor: string;
  createdAt: string;
}

export interface JointPolicy {
  taxonomy?: string;
  museums?: string[];
  holdoutPercent: number;
  minPerIntent: number;
  seed: string;
}

export type ObjectResolutionState =
  | "resolved"
  | "not_applicable"
  | "missing_evidence"
  | "stale_revision"
  | "catalog_missing";

export interface ObjectResolution {
  state: ObjectResolutionState;
  reason: string;
  attributionId: string | null;
  attrVersion: number | null;
  objectId: string | null;
  objectName: string | null;
  catalogVersion: number | null;
  catalogCurrentVersion: number | null;
  site: string | null;
  collectedAt: string | null;
  evidence: EvidenceSpan[];
}

export interface FormView {
  key: string;
  museum: MuseumId;
  itemId: string;
  revision: number;
  text: string | null;
  textShared: boolean;
  textSha256: string;
  surfaceKey: string;
  templateKey: string;
  family: string;
  intent: string | null;
  included: boolean;
  withdrawn: boolean;
  object: ObjectResolution;
  exposures: ExposureHit[];
  sourceConfirmations: string[];
  objectConfirmations: string[];
}

export type ClusterClassification =
  | "distinguishable_homograph"
  | "same_object_usage"
  | "cross_museum_related"
  | "single_museum"
  | "unresolved_homograph";

export interface ClusterView {
  key: string;
  surfaceKey: string;
  homograph: boolean;
  crossMuseum: boolean;
  museums: string[];
  classification: ClusterClassification;
  distinction: string;
  members: FormView[];
  links: { left: string; right: string; reason: string; score?: number }[];
  validSourceConfirmations: string[];
  missingCrossDedupBasis: boolean;
  forcedTrain: boolean;
  forcedTrainReasons: string[];
}

export type ReadinessBlockCode =
  | "missing_object_evidence"
  | "missing_cross_dedup_basis"
  | "missing_independent_coverage";

export interface ReadinessBlock {
  code: ReadinessBlockCode;
  message: string;
  items?: { museum: string; itemId: string }[];
  clusters?: string[];
  intents?: string[];
  owed?: OwedConfirmation[];
}

export interface OwedConfirmation {
  requestId: string | null;
  kind: ConfirmationKind;
  toMuseum: MuseumId;
  fromMuseum: MuseumId | null;
  topic: string;
  reason: string;
}

export interface CoverageCount {
  intent: string;
  total: number;
  train: number;
  holdout: number;
  independentGroups: number;
}

export interface ReadinessReport {
  generatedAt: string;
  policy: JointPolicy;
  museums: string[];
  clusters: ClusterView[];
  blocks: ReadinessBlock[];
  owed: OwedConfirmation[];
  coverage: CoverageCount[];
  museumReadiness: { museum: string; evidencedItems: number; unresolvedItems: number; independentlyIssuable: boolean }[];
  ready: boolean;
}

export interface CoordinatorDecision {
  sampleValid: boolean;
  holdoutRestricted: boolean;
  note: string;
  actor: string;
  decidedAt: string;
}

export interface MemberDetermination {
  key: string;
  museum: MuseumId;
  itemId: string;
  revision: number;
  intent: string | null;
  object: ObjectResolution;
  objectSample: { valid: boolean; reasons: string[]; basis: string[] };
  holdoutExposure: { restricted: boolean; matches: ExposureHit[]; rules: string };
  decision: CoordinatorDecision | null;
  effectiveSampleValid: boolean;
  effectiveHoldoutRestricted: boolean;
  placement: "train" | "holdout" | "excluded";
  reasons: string[];
  textShared: boolean;
}

export interface JointPlan {
  id: string;
  policy: JointPolicy;
  createdAt: string;
  actor: string;
  fingerprint: string;
  readiness: ReadinessReport;
  determinations: MemberDetermination[];
  decisions: CoordinatorDecision[];
  coverage: CoverageCount[];
  blocks: ReadinessBlock[];
  issuable: boolean;
  counts: { train: number; holdout: number; excluded: number };
}

export interface JointRow {
  museum: MuseumId;
  itemId: string;
  revision: number;
  partition: "train" | "holdout";
  intent: string | null;
  text: string | null;
  textIncluded: boolean;
  textSha256: string;
  surfaceKey: string;
  templateKey: string;
  group: string;
  object: {
    objectId: string;
    objectName: string | null;
    attributionId: string;
    attrVersion: number;
    catalogVersion: number;
    site: string;
    collectedAt: string;
  } | null;
  basis: {
    confirmations: string[];
    deliveries: string[];
    corrections: string[];
  };
  decision: CoordinatorDecision | null;
}

export interface JointReleaseManifest {
  format: 1;
  id: string;
  planId: string;
  fingerprint: string;
  actor: string;
  issuedAt: string;
  policy: JointPolicy;
  clusters: ClusterView[];
  determinations: MemberDetermination[];
  rows: JointRow[];
  restrictedMembers: { museum: string; itemId: string; revision: number; textSha256: string; reason: string }[];
  outstanding: OwedConfirmation[];
  coverage: CoverageCount[];
  counts: { train: number; holdout: number };
  exports: Record<"train" | "holdout", { sha256: string; bytes: number; rows: number }>;
}
