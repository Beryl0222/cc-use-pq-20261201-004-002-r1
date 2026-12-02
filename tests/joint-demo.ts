import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { jointSession, span } from "./joint-support.js";
import type { Correction, JointPlan, JointReleaseManifest, ReadinessReport } from "../src/joint/types.js";

// 巡展联合用稿验收：甲馆已交训练清单 → 乙馆更正采集点与对象 → 两项决定 →
// 联合就绪、联合发行、权限边界、重启后仍可定位。使用虚构问句与临时数据库，结束清理。
const client = await jointSession("2026-12-02T09:00:00.000Z");
const report: Record<string, unknown> = {};
try {
  const RETURN = "那块是后来拿回来的么";
  const HELD = "那块后来究竟是怎么被送回来的呢";
  const POLICY = { taxonomy: "joint-science", museums: ["museum-a", "museum-b"], holdoutPercent: 40, minPerIntent: 1, seed: "joint-demo" };

  await client.post("/v1/taxonomies", {
    id: "joint-science", name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历与流转", description: "来源、归还、流转", required: ["subject"], permitted: ["subject", "requested", "qualifier"] },
      { id: "visit", name: "参观与服务", description: "预约、票务、入口", required: ["requested"], permitted: ["subject", "requested", "qualifier"] },
    ],
  }, "ed-a");

  await client.post("/v1/joint/catalog-objects", { objectId: "obj-a-tour", name: "巡展铜铃（随展实物）", location: "甲馆A区1号展柜" }, "cur-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-b-tour", name: "巡展铜铃·乙馆目录同件", location: "乙馆B区2号展柜" }, "cur-b");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-b-other", name: "同展区陶壶", location: "乙馆B区3号台" }, "cur-b");

  await client.agree("ed-a", "a-returned", RETURN, "provenance", [span(RETURN, "那块", "subject")], "returned-form");
  await client.agree("ed-a", "a-hist", "这件铜铃是什么年代铸造的？", "provenance", [span("这件铜铃是什么年代铸造的？", "这件铜铃", "subject")]);
  await client.agree("ed-a", "a-visit-1", "上午的导览讲解需要提前预约吗？", "visit", [span("上午的导览讲解需要提前预约吗？", "提前预约", "requested")]);
  await client.agree("ed-a", "a-visit-2", "讲解服务一天有几场？", "visit", [span("讲解服务一天有几场？", "几场", "requested")]);
  await client.agree("ed-a", "a-secret-src", "这块回流铜铃以前也在别的馆展出过吗？", "provenance", [span("这块回流铜铃以前也在别的馆展出过吗？", "这块", "subject")]);

  await client.agree("ed-b", "b-returned", RETURN, "provenance", [span(RETURN, "那块", "subject")], "returned-form");
  await client.agree("ed-b", "b-hist", "这只陶壶是从哪里出土的？", "provenance", [span("这只陶壶是从哪里出土的？", "这只陶壶", "subject")]);
  await client.agree("ed-b", "b-visit-1", "周末参观需要买票吗？", "visit", [span("周末参观需要买票吗？", "买票", "requested")]);
  await client.agree("ed-b", "b-visit-2", "残疾人通道在哪个门？", "visit", [span("残疾人通道在哪个门？", "哪个门", "requested")]);
  await client.agree("ed-b", "b-held", HELD, "provenance", [span(HELD, "那块", "subject")]);

  await client.post("/v1/joint/attributions", {
    itemId: "a-returned", revision: 1,
    evidence: [span(RETURN, "那块", "subject"), span(RETURN, "后来", "qualifier"), span(RETURN, "拿回来", "requested")],
    site: "甲馆A区1号展柜前", collectedAt: "2026-11-20T10:30:00Z", objectId: "obj-a-tour",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "a-hist", revision: 1, evidence: [span("这件铜铃是什么年代铸造的？", "这件铜铃", "subject")],
    site: "甲馆A区1号展柜前", collectedAt: "2026-11-20T11:00:00Z", objectId: "obj-a-tour",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "a-secret-src", revision: 1, evidence: [span("这块回流铜铃以前也在别的馆展出过吗？", "这块", "subject")],
    site: "甲馆A区1号展柜前", collectedAt: "2026-11-20T11:20:00Z", objectId: "obj-a-tour",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "b-hist", revision: 1, evidence: [span("这只陶壶是从哪里出土的？", "这只陶壶", "subject")],
    site: "乙馆B区3号台", collectedAt: "2026-11-22T14:10:00Z", objectId: "obj-b-other",
  }, "cur-b");
  await client.post("/v1/joint/attributions", {
    itemId: "b-held", revision: 1, evidence: [span(HELD, "那块", "subject"), span(HELD, "后来", "qualifier")],
    site: "乙馆B区2号展柜前", collectedAt: "2026-11-22T15:00:00Z", objectId: "obj-b-tour",
  }, "cur-b");

  await client.post("/v1/joint/exchanges", {
    id: "pkg-a", taxonomyIds: ["joint-science"],
    utterances: [
      { itemId: "a-returned", revision: 1, shareText: true },
      { itemId: "a-hist", revision: 1, shareText: true },
      { itemId: "a-visit-1", revision: 1, shareText: true },
      { itemId: "a-visit-2", revision: 1, shareText: true },
      { itemId: "a-secret-src", revision: 1, shareText: true },
    ],
  }, "cur-a");
  await client.post("/v1/joint/exchanges", {
    id: "pkg-b", taxonomyIds: ["joint-science"],
    utterances: [
      { itemId: "b-returned", revision: 1, shareText: true },
      { itemId: "b-hist", revision: 1, shareText: true },
      { itemId: "b-visit-1", revision: 1, shareText: true },
      { itemId: "b-visit-2", revision: 1, shareText: true },
      { itemId: "b-held", revision: 1, shareText: false },
    ],
  }, "cur-b");

  client.setClock("2026-11-25T08:00:00.000Z");
  await client.post("/v1/joint/deliveries", {
    id: "dlv-a-1", items: [
      { itemId: "a-returned", revision: 1, attributionId: "attr-a-returned-v1" },
      { itemId: "a-hist", revision: 1, attributionId: "attr-a-hist-v1" },
      { itemId: "a-visit-1", revision: 1 },
    ],
  }, "cur-a");
  client.setClock("2026-11-26T08:00:00.000Z");
  await client.post("/v1/joint/deliveries", {
    id: "dlv-b-1", items: [{ itemId: "b-returned", revision: 1 }, { itemId: "b-visit-1", revision: 1 }],
  }, "cur-b");
  client.setClock("2026-12-02T09:00:00.000Z");

  await client.post("/v1/joint/confirmations", {
    id: "conf-obj", kind: "same_object",
    a: { museum: "museum-a", objectId: "obj-a-tour" }, b: { museum: "museum-b", objectId: "obj-b-tour" },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
  }, "cur-b");
  await client.post("/v1/joint/confirmations", {
    id: "conf-src", kind: "source_relation", relation: "paraphrase",
    a: { museum: "museum-a", itemId: "a-returned", revision: 1 },
    b: { museum: "museum-b", itemId: "b-returned", revision: 1 },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
  }, "cur-b");
  await client.post("/v1/joint/confirmations", {
    id: "conf-held", kind: "source_relation", relation: "derived_from",
    a: { museum: "museum-a", itemId: "a-secret-src", revision: 1 },
    b: { museum: "museum-b", itemId: "b-held", revision: 1 },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
  }, "cur-b");

  const before = await client.post<ReadinessReport>("/v1/joint/readiness", POLICY, "coordinator", 200);
  const earlyGate = await client.raw("/v1/joint/plans", "coordinator", {
    id: "plan-early", policy: POLICY,
    decisions: [{ museum: "museum-b", itemId: "b-returned", sampleValid: true, holdoutRestricted: true }],
  });
  report.更正前缺口 = before.blocks.map((b) => ({ code: b.code, items: b.items ?? b.clusters ?? b.intents }));
  report.证据缺失时计划裁决状态 = earlyGate.status;
  assert.equal(earlyGate.status, 409);

  // 分歧期间甲馆单馆发行照常可领
  const aPolicy = { taxonomy: "joint-science", museum: "museum-a", holdoutPercent: 40, minPerIntent: 1, seed: "a-demo" };
  const aPreview = await client.post<{ ready: boolean; fingerprint: string }>("/v1/release-plans", aPolicy, "publisher", 200);
  assert.equal(aPreview.ready, true);
  await client.post("/v1/releases", { id: "a-standalone-demo", policy: aPolicy, fingerprint: aPreview.fingerprint }, "publisher", 201);
  const aTrain = await (await client.raw("/v1/releases/a-standalone-demo/rows?partition=train", "reader")).text();
  const aHold = await (await client.raw("/v1/releases/a-standalone-demo/rows?partition=holdout", "reader")).text();
  report.甲馆独立发行条数 = [...aTrain.split("\n"), ...aHold.split("\n")].filter(Boolean).length;

  // 乙馆更正
  const correction = await client.post<{ correction: Correction }>("/v1/joint/corrections", {
    id: "corr-b-demo", reason: "更正采集点：该句明确指向同展区3号台陶壶",
    amendsDelivery: "dlv-b-1", amendsItem: "b-returned",
    attribution: {
      itemId: "b-returned", revision: 1,
      evidence: [span(RETURN, "那块", "subject"), span(RETURN, "后来", "qualifier"), span(RETURN, "拿回来", "requested")],
      site: "乙馆B区3号台（更正采集点）", collectedAt: "2026-11-22T14:02:00Z", objectId: "obj-b-other",
    },
  }, "cur-b", 201);
  report.更正影响 = {
    effect: correction.correction.effect,
    impacts: correction.correction.impacts.map((i) => ({ confirmation: i.confirmationId, state: i.state })),
    新对象: correction.correction.attribution?.objectId,
  };

  const after = await client.post<ReadinessReport>("/v1/joint/readiness", POLICY, "coordinator", 200);
  assert.deepEqual(after.blocks, []);
  const cluster = after.clusters.find((c) => c.members.some((m) => m.itemId === "b-returned"))!;
  report.同形用法判定 = {
    classification: cluster.classification,
    distinction: cluster.distinction,
    乙馆新对象: cluster.members.find((m) => m.itemId === "b-returned")?.object.objectId,
    旧清单暴露: cluster.members.find((m) => m.itemId === "b-returned")?.exposures.map((h) => h.deliveryId),
  };

  const plan = await client.post<JointPlan>("/v1/joint/plans", {
    id: "plan-joint-demo", policy: POLICY,
    decisions: [{ museum: "museum-b", itemId: "b-returned", sampleValid: true, holdoutRestricted: true, note: "D1 带新对象有效；D2 旧暴露限制留出" }],
  }, "coordinator", 201);
  const bDecision = plan.determinations.find((d) => d.itemId === "b-returned")!;
  report.两项决定 = {
    样本有效性随新对象: bDecision.effectiveSampleValid,
    新对象: bDecision.object.objectId,
    留出限制随旧暴露保留: bDecision.effectiveHoldoutRestricted,
    联合分区: bDecision.placement,
  };

  const issued = await client.post<{ release: JointReleaseManifest }>("/v1/joint/releases",
    { id: "joint-release-demo", planId: "plan-joint-demo", fingerprint: plan.fingerprint }, "coordinator", 201);
  const rel = issued.release;
  report.联合发行 = {
    id: rel.id, counts: rel.counts, 导出行数: rel.rows.length,
    受限未导出: rel.restrictedMembers.map((m) => `${m.museum}/${m.itemId}`),
    同形簇分区: rel.rows.filter((r) => ["a-returned", "b-returned"].includes(r.itemId)).map((r) => ({ item: r.itemId, partition: r.partition, object: r.object?.objectId })),
    b句依据: rel.rows.find((r) => r.itemId === "b-returned")?.basis,
  };

  for (const partition of ["train", "holdout"] as const) {
    const response = await client.raw(`/v1/joint/releases/joint-release-demo/rows?partition=${partition}`, "cur-a");
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.ok(!text.includes(HELD));
    const receipt = rel.exports[partition];
    assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), receipt.sha256);
  }
  const own = await client.get<{ revision: { text: string } }>("/v1/questions/b-held", "ed-b");
  assert.equal(own.revision.text, HELD);
  report.权限核对 = { 外馆导出未见未共享原话: true, 采集馆本地仍可读全文: true };

  await client.close();
  await client.open();
  const restarted = await client.get<{ release: JointReleaseManifest }>("/v1/joint/releases/joint-release-demo", "coordinator");
  const restartedCorrection = await client.get<{ correction: Correction }>("/v1/joint/corrections/corr-b-demo", "cur-a");
  assert.equal(restarted.release.fingerprint, plan.fingerprint);
  assert.equal(restartedCorrection.correction.effect, "supplements_evidence");
  report.重启后核对 = { 发行摘要一致: restarted.release.fingerprint === plan.fingerprint, 更正影响仍可查: true };

  console.log(JSON.stringify(report, null, 2));
} finally {
  await client.dispose();
}
