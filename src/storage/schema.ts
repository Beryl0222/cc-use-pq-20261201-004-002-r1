import type { DatabaseSync } from "node:sqlite";

const baseSchema = `
CREATE TABLE taxonomies (
  id TEXT PRIMARY KEY,
  document TEXT NOT NULL
) STRICT;
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  museum TEXT NOT NULL DEFAULT 'local',
  author TEXT NOT NULL,
  family TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('desk', 'tour', 'inbox')),
  batch TEXT NOT NULL,
  latest INTEGER NOT NULL CHECK (latest > 0),
  version INTEGER NOT NULL CHECK (version > 0),
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  FOREIGN KEY (id, latest) REFERENCES revisions(item, number) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX questions_by_museum ON questions(museum, id);
CREATE TABLE revisions (
  item TEXT NOT NULL REFERENCES questions(id),
  number INTEGER NOT NULL CHECK (number > 0),
  taxonomy TEXT NOT NULL REFERENCES taxonomies(id),
  actor TEXT NOT NULL,
  text TEXT NOT NULL,
  note TEXT NOT NULL,
  parent INTEGER,
  carry INTEGER NOT NULL CHECK (carry IN (0, 1)),
  PRIMARY KEY (item, number),
  FOREIGN KEY (item, parent) REFERENCES revisions(item, number)
) STRICT;
CREATE INDEX revisions_by_taxonomy ON revisions(taxonomy, item, number);
CREATE TABLE votes (
  item TEXT NOT NULL,
  revision INTEGER NOT NULL,
  seat INTEGER NOT NULL CHECK (seat IN (1, 2)),
  actor TEXT NOT NULL,
  annotation TEXT NOT NULL,
  PRIMARY KEY (item, revision, seat),
  UNIQUE (item, revision, actor),
  FOREIGN KEY (item, revision) REFERENCES revisions(item, number)
) STRICT;
CREATE TABLE decisions (
  item TEXT NOT NULL,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL,
  PRIMARY KEY (item, revision),
  FOREIGN KEY (item, revision) REFERENCES revisions(item, number)
) STRICT;
CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  taxonomy TEXT NOT NULL REFERENCES taxonomies(id),
  fingerprint TEXT NOT NULL,
  manifest TEXT NOT NULL,
  actor TEXT NOT NULL,
  issued_at TEXT NOT NULL
) STRICT;
CREATE INDEX releases_by_taxonomy ON releases(taxonomy, id);
CREATE TABLE release_rows (
  release TEXT NOT NULL REFERENCES releases(id),
  item TEXT NOT NULL,
  revision INTEGER NOT NULL,
  partition TEXT NOT NULL CHECK (partition IN ('train','holdout')),
  document TEXT NOT NULL,
  PRIMARY KEY (release, item),
  FOREIGN KEY (item, revision) REFERENCES decisions(item, revision)
) STRICT;
CREATE INDEX release_rows_by_item ON release_rows(item, release);
CREATE TABLE release_members (
  release TEXT NOT NULL REFERENCES releases(id),
  item TEXT NOT NULL,
  revision INTEGER NOT NULL,
  group_id TEXT NOT NULL,
  partition TEXT CHECK (partition IN ('train','holdout')),
  status TEXT NOT NULL CHECK (status IN ('exported','represented','excluded')),
  represented_by TEXT,
  PRIMARY KEY (release, item),
  FOREIGN KEY (item, revision) REFERENCES decisions(item, revision)
) STRICT;
CREATE INDEX release_members_by_item ON release_members(item, release);
CREATE TABLE withdrawals (
  item TEXT PRIMARY KEY REFERENCES questions(id),
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
) STRICT;
CREATE TABLE requests (
  actor TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT NOT NULL,
  PRIMARY KEY (actor, request_key)
) STRICT;
`;

// 巡展联合语料（联用）层：只保存已交换、可核对版本的材料与双方确认。
// 各馆自有账库仍是问句、修订、审校和馆内发行的权威来源；这里不复制馆内备注，
// 也不保存未获共享许可的完整原话（交换包中仅存摘要）。
const jointSchema = `
CREATE TABLE joint_catalog_objects (
  museum TEXT NOT NULL,
  object_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT '',
  digest TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (museum, object_id, version)
) STRICT;
CREATE INDEX joint_catalog_current ON joint_catalog_objects(museum, object_id, version);
CREATE TABLE joint_attributions (
  id TEXT PRIMARY KEY,
  museum TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  attr_version INTEGER NOT NULL CHECK (attr_version > 0),
  object_id TEXT NOT NULL,
  catalog_version INTEGER NOT NULL CHECK (catalog_version > 0),
  site TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  evidence TEXT NOT NULL,
  note TEXT NOT NULL,
  digest TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (museum, item_id, attr_version)
) STRICT;
CREATE INDEX joint_attributions_item ON joint_attributions(museum, item_id, attr_version);
CREATE TABLE joint_exchanges (
  package_id TEXT NOT NULL,
  museum TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  document TEXT NOT NULL,
  digest TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (package_id, version)
) STRICT;
CREATE INDEX joint_exchanges_museum ON joint_exchanges(museum, package_id);
CREATE TABLE joint_confirmations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('same_object','source_relation')),
  status TEXT NOT NULL CHECK (status IN ('active','withdrawn')),
  confirming_museum TEXT NOT NULL,
  actor TEXT NOT NULL,
  document TEXT NOT NULL,
  digest TEXT NOT NULL,
  request_id TEXT,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT,
  withdrawn_by TEXT,
  withdraw_reason TEXT
) STRICT;
CREATE INDEX joint_confirmations_kind ON joint_confirmations(kind, status);
CREATE TABLE joint_requests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('same_object','source_relation')),
  from_museum TEXT NOT NULL,
  to_museum TEXT NOT NULL,
  topic TEXT NOT NULL,
  subject TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','answered','cancelled')),
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  response_confirmation TEXT
) STRICT;
CREATE INDEX joint_requests_status ON joint_requests(status, to_museum);
CREATE TABLE joint_deliveries (
  id TEXT PRIMARY KEY,
  museum TEXT NOT NULL,
  recipient TEXT NOT NULL,
  document TEXT NOT NULL,
  digest TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX joint_deliveries_museum ON joint_deliveries(museum, created_at);
CREATE TABLE joint_exposures (
  delivery TEXT NOT NULL REFERENCES joint_deliveries(id),
  museum TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  surface_key TEXT NOT NULL,
  template_key TEXT NOT NULL,
  text_digest TEXT NOT NULL,
  attribution_id TEXT,
  PRIMARY KEY (delivery, item_id)
) STRICT;
CREATE INDEX joint_exposures_surface ON joint_exposures(surface_key);
CREATE INDEX joint_exposures_template ON joint_exposures(template_key);
CREATE INDEX joint_exposures_item ON joint_exposures(museum, item_id);
CREATE TABLE joint_corrections (
  id TEXT PRIMARY KEY,
  museum TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('attribution','catalog','mixed')),
  amends_delivery TEXT,
  amends_item TEXT,
  document TEXT NOT NULL,
  effect TEXT NOT NULL CHECK (effect IN ('invalidates_confirmation','supplements_evidence')),
  affected TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX joint_corrections_museum ON joint_corrections(museum, created_at);
CREATE TABLE joint_plans (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  document TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE joint_releases (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES joint_plans(id),
  actor TEXT NOT NULL,
  document TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE joint_release_rows (
  release TEXT NOT NULL REFERENCES joint_releases(id),
  museum TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  partition TEXT NOT NULL CHECK (partition IN ('train','holdout')),
  document TEXT NOT NULL,
  PRIMARY KEY (release, museum, item_id)
) STRICT;
CREATE INDEX joint_release_rows_item ON joint_release_rows(museum, item_id);
`;

export function initialize(db: DatabaseSync): void {
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  const initial = version();
  if (initial === 0) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (version() === 0) {
        db.exec(baseSchema);
        db.exec(jointSchema);
        db.exec("PRAGMA user_version = 2");
      } else if (version() !== 2) {
        throw new Error(`不支持的语料数据库版本 ${version()}`);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } else if (initial === 1) {
    // 02 单馆账库升级到 03 联合语料层：问句增加馆属作用域，再建联用表。
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("ALTER TABLE questions ADD COLUMN museum TEXT NOT NULL DEFAULT 'local'");
      db.exec("CREATE INDEX questions_by_museum ON questions(museum, id)");
      db.exec(jointSchema);
      db.exec("PRAGMA user_version = 2");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } else if (initial !== 2) {
    throw new Error(`不支持的语料数据库版本 ${initial}`);
  }
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
}
