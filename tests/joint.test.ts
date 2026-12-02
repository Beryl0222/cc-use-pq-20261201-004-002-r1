import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { jointAccounts, jointSession, span, type JointSession } from "./joint-support.js";
import type {
  Correction,
  JointPlan,
  JointReleaseManifest,
  ReadinessReport,
} from "../src/joint/types.js";

const RETURN_TEXT = "那块是后来拿回来的么";
const A_HIST_TEXT = "这件铜铃是什么年代铸造的？";
const A_VISIT1 = "上午的导览讲解需要提前预约吗？";
const A_VISIT2 = "观众可以从南门进馆吗？";
const A_SECRET_TEXT = "这块回流铜铃以前也在别的馆展出过吗？";
const B_HIST_TEXT = "这只陶壶是从哪里出土的？";
const B_VISIT1 = "周末参观需要买票吗？";
const A_VISIT3 = "讲解服务一天有几场？";
const B_VISIT2 = "残疾人通道在哪个门？";
const B_HELD_TEXT = "那块后来究竟是怎么被送回来的呢";

const POLICY = {
  taxonomy: "joint-science",
  museums: ["museum-a", "museum-b"],
  holdoutPercent: 40,
  minPerIntent: 1,
  seed: "joint-winter",
};

async function setupCanonical(client: JointSession): Promise<void> {
  await client.post("/v1/taxonomies", {
    id: "joint-science",
    name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历与流转", description: "来源、归还、流转", required: ["subject"], permitted: ["subject", "requested", "qualifier"] },
      { id: "visit", name: "参观与服务", description: "预约票务入口讲解", required: ["requested"], permitted: ["subject", "requested", "qualifier"] },
    ],
  }, "ed-a");

  await client.post("/v1/joint/catalog-objects", {
    objectId: "obj-a-tour", name: "巡展铜铃（随展实物）", location: "甲馆巡展A区1号展柜", zone: "A区1号",
  }, "cur-a");
  await client.post("/v1/joint/catalog-objects", {
    objectId: "obj-b-tour", name: "巡展铜铃·乙馆目录同件", location: "乙馆B区2号展柜", zone: "B区2号",
  }, "cur-b");
  await client.post("/v1/joint/catalog-objects", {
    objectId: "obj-b-other", name: "同展区陶壶", location: "乙馆B区3号台", zone: "B区3号",
  }, "cur-b");

  await client.agree("ed-a", "a-returned", RETURN_TEXT, "provenance",
    [span(RETURN_TEXT, "那块", "subject")], "returned-form");
  await client.agree("ed-a", "a-hist", A_HIST_TEXT, "provenance",
    [span(A_HIST_TEXT, "这件铜铃", "subject")]);
  await client.agree("ed-a", "a-visit-1", A_VISIT1, "visit",
    [span(A_VISIT1, "提前预约", "requested")]);
  await client.agree("ed-a", "a-visit-2", A_VISIT2, "visit",
    [span(A_VISIT2, "南门进馆", "requested")]);
  await client.agree("ed-a", "a-visit-3", A_VISIT3, "visit",
    [span(A_VISIT3, "几场", "requested")]);
  await client.agree("ed-a", "a-secret-src", A_SECRET_TEXT, "provenance",
    [span(A_SECRET_TEXT, "这块", "subject")]);

  await client.agree("ed-b", "b-returned", RETURN_TEXT, "provenance",
    [span(RETURN_TEXT, "那块", "subject")], "returned-form");
  await client.agree("ed-b", "b-hist", B_HIST_TEXT, "provenance",
    [span(B_HIST_TEXT, "这只陶壶", "subject")]);
  await client.agree("ed-b", "b-visit-1", B_VISIT1, "visit",
    [span(B_VISIT1, "买票", "requested")]);
  await client.agree("ed-b", "b-visit-2", B_VISIT2, "visit",
    [span(B_VISIT2, "哪个门", "requested")]);
  await client.agree("ed-b", "b-held", B_HELD_TEXT, "provenance",
    [span(B_HELD_TEXT, "那块", "subject")]);

  await client.post("/v1/joint/attributions", {
    itemId: "a-returned", revision: 1,
    evidence: [
      span(RETURN_TEXT, "那块", "subject"),
      span(RETURN_TEXT, "后来", "qualifier"),
      span(RETURN_TEXT, "拿回来", "requested"),
    ],
    site: "甲馆巡展A区1号展柜前", collectedAt: "2026-11-20T10:30:00Z",
    objectId: "obj-a-tour", note: "导览台正在介绍的随展铜铃",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "a-hist", revision: 1, evidence: [span(A_HIST_TEXT, "这件铜铃", "subject")],
    site: "甲馆巡展A区1号展柜前", collectedAt: "2026-11-20T11:00:00Z", objectId: "obj-a-tour",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "a-secret-src", revision: 1, evidence: [span(A_SECRET_TEXT, "这块", "subject")],
    site: "甲馆巡展A区1号展柜前", collectedAt: "2026-11-20T11:20:00Z", objectId: "obj-a-tour",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "b-hist", revision: 1, evidence: [span(B_HIST_TEXT, "这只陶壶", "subject")],
    site: "乙馆B区3号台", collectedAt: "2026-11-22T14:10:00Z", objectId: "obj-b-other",
  }, "cur-b");
  await client.post("/v1/joint/attributions", {
    itemId: "b-held", revision: 1,
    evidence: [span(B_HELD_TEXT, "那块", "subject"), span(B_HELD_TEXT, "后来", "qualifier")],
    site: "乙馆B区2号展柜前", collectedAt: "2026-11-22T15:00:00Z", objectId: "obj-b-tour",
  }, "cur-b");

  await client.post("/v1/joint/exchanges", {
    id: "pkg-a", title: "甲馆巡展共享范围 v1", taxonomyIds: ["joint-science"],
    utterances: [
      { itemId: "a-returned", revision: 1, shareText: true },
      { itemId: "a-hist", revision: 1, shareText: true },
      { itemId: "a-visit-1", revision: 1, shareText: true },
      { itemId: "a-visit-2", revision: 1, shareText: true },
      { itemId: "a-visit-3", revision: 1, shareText: true },
      { itemId: "a-secret-src", revision: 1, shareText: true },
    ],
  }, "cur-a");
  await client.post("/v1/joint/exchanges", {
    id: "pkg-b", title: "乙馆巡展共享范围 v1", taxonomyIds: ["joint-science"],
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
    id: "dlv-a-1", recipient: "joint-training", note: "甲馆第一批训练材料",
    items: [
      { itemId: "a-returned", revision: 1, attributionId: "attr-a-returned-v1" },
      { itemId: "a-hist", revision: 1, attributionId: "attr-a-hist-v1" },
      { itemId: "a-visit-1", revision: 1 },
    ],
  }, "cur-a");
  client.setClock("2026-11-26T08:00:00.000Z");
  await client.post("/v1/joint/deliveries", {
    id: "dlv-b-1", recipient: "joint-training", note: "乙馆此前分别领取的训练清单",
    items: [
      { itemId: "b-returned", revision: 1 },
      { itemId: "b-visit-1", revision: 1 },
    ],
  }, "cur-b");
  client.setClock("2026-12-02T09:00:00.000Z");

  await client.post("/v1/joint/confirmations", {
    id: "conf-obj", kind: "same_object",
    a: { museum: "museum-a", objectId: "obj-a-tour" },
    b: { museum: "museum-b", objectId: "obj-b-tour" },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
    note: "两馆目录条目指向同一件巡展实物",
  }, "cur-b");
  await client.post("/v1/joint/confirmations", {
    id: "conf-src", kind: "source_relation", relation: "paraphrase",
    a: { museum: "museum-a", itemId: "a-returned", revision: 1 },
    b: { museum: "museum-b", itemId: "b-returned", revision: 1 },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
    note: "同一导览问法随巡展复述",
  }, "cur-b");
  await client.post("/v1/joint/confirmations", {
    id: "conf-held", kind: "source_relation", relation: "derived_from",
    a: { museum: "museum-a", itemId: "a-secret-src", revision: 1 },
    b: { museum: "museum-b", itemId: "b-held", revision: 1 },
    exchanges: [{ packageId: "pkg-a", version: 1 }, { packageId: "pkg-b", version: 1 }],
    note: "乙馆掌握来源关系；b-held 原话未许可跨馆全文共享",
  }, "cur-b");
}

test("主线：更正改变对象有效性而保留旧暴露限制，联合发行可定位全部依据且权限不外泄", async (t) => {
  const client = await jointSession();
  t.after(client.dispose);
  await setupCanonical(client);

  // 角色边界
  await client.reject("/v1/joint/plans", { id: "x", policy: POLICY }, 403, "forbidden", "cur-a");
  await client.reject("/v1/joint/catalog-objects", { objectId: "z", name: "z", location: "z" }, 403, "forbidden", "coordinator");
  const unauthorized = await fetch(`${client.base}/v1/joint/readiness`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(POLICY),
  });
  assert.equal(unauthorized.status, 401);
  const missingKey = await fetch(`${client.base}/v1/joint/catalog-objects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jointAccounts["cur-a"].key}` },
    body: JSON.stringify({ objectId: "obj-nokey", name: "无幂等键", location: "某处" }),
  });
  assert.equal(missingKey.status, 400);
  await client.reject("/v1/joint/confirmations", {
    id: "conf-bad-party", kind: "same_object",
    a: { museum: "museum-b", objectId: "obj-b-tour" },
    b: { museum: "museum-b", objectId: "obj-b-other" },
    exchanges: [{ packageId: "pkg-a", version: 1 }],
  }, 403, "confirmation_party", "cur-a");

  // 更正前：乙馆同形句缺少对象证据，就绪信息明确缺口类别
  const before = await client.post<ReadinessReport>("/v1/joint/readiness", POLICY, "coordinator", 200);
  assert.equal(before.ready, false);
  const objectBlock = before.blocks.find((block) => block.code === "missing_object_evidence");
  assert.ok(objectBlock?.items?.some((item) => item.museum === "museum-b" && item.itemId === "b-returned"));
  const returnedBefore = before.clusters.find((cluster) =>
    cluster.members.some((member) => member.itemId === "b-returned"))!;
  assert.equal(returnedBefore.homograph, true);
  assert.equal(returnedBefore.crossMuseum, true);
  assert.equal(returnedBefore.classification, "unresolved_homograph");
  assert.equal(returnedBefore.missingCrossDedupBasis, false);
  assert.equal(returnedBefore.forcedTrain, true);
  assert.ok(returnedBefore.distinction.includes("只适合保留在采集馆的独立材料中"));

  // 未共享原话在审阅/就绪视图中只给摘要，不给全文
  const secretCluster = before.clusters.find((cluster) =>
    cluster.members.some((member) => member.itemId === "b-held"))!;
  const heldView = secretCluster.members.find((member) => member.itemId === "b-held")!;
  assert.equal(heldView.text, null);
  assert.equal(heldView.textShared, false);
  assert.ok(!JSON.stringify(before).includes(B_HELD_TEXT));
  const confHeld = await client.get<{ confirmation: { id: string; basis: unknown }; validity: { state: string } }>(
    "/v1/joint/confirmations/conf-held", "cur-a");
  assert.equal(confHeld.validity.state, "valid");
  assert.ok(!JSON.stringify(confHeld).includes(B_HELD_TEXT));

  // 第一项决定在证据缺失时被服务拒绝
  await client.reject("/v1/joint/plans", {
    id: "plan-early", policy: POLICY,
    decisions: [{ museum: "museum-b", itemId: "b-returned", sampleValid: true, holdoutRestricted: true }],
  }, 409, "object_evidence_missing", "coordinator");

  // 分歧未决期间，甲馆自己有据的发行照常预检并领取
  const aPolicy = { taxonomy: "joint-science", museum: "museum-a", holdoutPercent: 40, minPerIntent: 1, seed: "a-only" };
  const aPreview = await client.post<{ ready: boolean; fingerprint: string; blocks: unknown[] }>(
    "/v1/release-plans", aPolicy, "publisher", 200);
  assert.equal(aPreview.ready, true, JSON.stringify(aPreview.blocks));
  const aEdition = await client.post<{ id: string; downloadable: boolean }>(
    "/v1/releases", { id: "a-standalone-1", policy: aPolicy, fingerprint: aPreview.fingerprint }, "publisher", 201);
  assert.equal(aEdition.downloadable, true);
  const aTrainText = await (await client.raw("/v1/releases/a-standalone-1/rows?partition=train", "reader")).text();
  const aHoldText = await (await client.raw("/v1/releases/a-standalone-1/rows?partition=holdout", "reader")).text();
  const aRows = [...aTrainText.split("\n"), ...aHoldText.split("\n")].filter(Boolean).map((line) => JSON.parse(line) as { itemId: string; text: string });
  assert.equal(aRows.length, 6);
  assert.ok(aRows.some((row) => row.itemId === "a-returned" && row.text === RETURN_TEXT));

  // 乙馆提交更正：新采集点 + 指称证据 → 明确指向另一实物，并认出补正 dlv-b-1 中的哪一句
  const correction = await client.post<{ correction: Correction }>("/v1/joint/corrections", {
    id: "corr-b-1",
    reason: "更正采集点：原按B区2号展柜登记，实际在同展区B区3号台陶壶前采集；该句明确指向另一实物",
    amendsDelivery: "dlv-b-1",
    amendsItem: "b-returned",
    attribution: {
      itemId: "b-returned", revision: 1,
      evidence: [
        span(RETURN_TEXT, "那块", "subject"),
        span(RETURN_TEXT, "后来", "qualifier"),
        span(RETURN_TEXT, "拿回来", "requested"),
      ],
      site: "乙馆·B区3号台（更正采集点）", collectedAt: "2026-11-22T14:02:00Z",
      objectId: "obj-b-other", note: "结合更正后的地点与时间，指称核定为3号台陶壶",
    },
  }, "cur-b", 201);
  const corr = correction.correction;
  assert.equal(corr.effect, "supplements_evidence");
  assert.equal(corr.attribution?.id, "attr-b-returned-v1");
  assert.equal(corr.attribution?.objectId, "obj-b-other");
  assert.equal(corr.amendsDelivery, "dlv-b-1");
  assert.equal(corr.impacts.find((impact) => impact.confirmationId === "conf-obj")?.state, "valid");
  assert.equal(corr.impacts.find((impact) => impact.confirmationId === "conf-src")?.state, "valid");
  await client.reject("/v1/joint/corrections", {
    id: "corr-b-bad-link", reason: "错误关联", amendsDelivery: "dlv-a-1", amendsItem: "b-returned",
    attribution: {
      itemId: "b-returned", revision: 1, evidence: [span(RETURN_TEXT, "那块", "subject")],
      site: "x", collectedAt: "2026-11-22T14:02:00Z", objectId: "obj-b-other",
    },
  }, 403, "museum_scope", "cur-b");

  // 更正后就绪：对象缺口消失，同形用法在目录证据下可区分
  const after = await client.post<ReadinessReport>("/v1/joint/readiness", POLICY, "coordinator", 200);
  assert.deepEqual(after.blocks.map((block) => block.code), []);
  assert.equal(after.ready, true);
  const returnedAfter = after.clusters.find((cluster) =>
    cluster.members.some((member) => member.itemId === "b-returned"))!;
  assert.equal(returnedAfter.classification, "distinguishable_homograph");
  const bm = returnedAfter.members.find((member) => member.itemId === "b-returned")!;
  assert.equal(bm.object.state, "resolved");
  assert.equal(bm.object.objectId, "obj-b-other");
  assert.equal(bm.object.objectName, "同展区陶壶");
  assert.equal(bm.object.attributionId, "attr-b-returned-v1");
  assert.ok(bm.exposures.some((hit) => hit.deliveryId === "dlv-a-1" && hit.match === "literal"));
  assert.ok(bm.exposures.some((hit) => hit.deliveryId === "dlv-b-1" && hit.match === "literal"));
  const am = returnedAfter.members.find((member) => member.itemId === "a-returned")!;
  assert.equal(am.object.objectId, "obj-a-tour");
  assert.ok(returnedAfter.distinction.includes("可按各自核定对象区分"));

  // 联合计划记录两项决定：D1 带新对象有效；D2 旧暴露保留留出限制
  const plan = await client.post<JointPlan>("/v1/joint/plans", {
    id: "plan-joint-1", policy: POLICY,
    decisions: [{
      museum: "museum-b", itemId: "b-returned",
      sampleValid: true, holdoutRestricted: true,
      note: "更正证据成立，可带新对象入样；两份旧清单的暴露仍然有效，不得进留出",
    }],
  }, "coordinator", 201);
  assert.equal(plan.issuable, true);
  const bd = plan.determinations.find((entry) => entry.itemId === "b-returned")!;
  assert.equal(bd.effectiveSampleValid, true);
  assert.equal(bd.object.objectId, "obj-b-other");
  assert.equal(bd.effectiveHoldoutRestricted, true);
  assert.equal(bd.placement, "train");
  const ad = plan.determinations.find((entry) => entry.itemId === "a-returned")!;
  assert.equal(ad.placement, "train");
  // 若试图否认客观暴露，服务拒绝
  await client.reject("/v1/joint/plans", {
    id: "plan-joint-2", policy: POLICY,
    decisions: [{ museum: "museum-b", itemId: "b-returned", sampleValid: true, holdoutRestricted: false }],
  }, 409, "exposure_restriction_locked", "coordinator");
  const planGot = await client.get<{ plan: JointPlan }>("/v1/joint/plans/plan-joint-1", "cur-a");
  assert.equal(planGot.plan.fingerprint, plan.fingerprint);
  assert.ok(!JSON.stringify(plan).includes(B_HELD_TEXT));
  assert.ok(!JSON.stringify(planGot.plan).includes(B_HELD_TEXT));

  // 联合发行：行可定位当时修订、核定、确认、旧清单与更正
  const issued = await client.post<{ release: JointReleaseManifest }>("/v1/joint/releases", {
    id: "joint-release-1", planId: "plan-joint-1", fingerprint: plan.fingerprint,
  }, "coordinator", 201);
  const rel = issued.release;
  assert.equal(rel.planId, "plan-joint-1");
  assert.ok(!JSON.stringify(rel).includes(B_HELD_TEXT));
  const partitionOf = (itemId: string) => rel.rows.find((row) => row.itemId === itemId)?.partition;
  assert.equal(partitionOf("a-returned"), "train");
  assert.equal(partitionOf("b-returned"), "train");
  const bRow = rel.rows.find((row) => row.itemId === "b-returned")!;
  assert.equal(bRow.partition, "train");
  assert.equal(bRow.text, RETURN_TEXT);
  assert.equal(bRow.object?.objectId, "obj-b-other");
  assert.equal(bRow.object?.attributionId, "attr-b-returned-v1");
  assert.deepEqual([...bRow.basis.deliveries].sort(), ["dlv-a-1", "dlv-b-1"]);
  assert.ok(bRow.basis.corrections.includes("corr-b-1"));
  assert.ok(bRow.basis.confirmations.includes("conf-src"));
  const aRow = rel.rows.find((row) => row.itemId === "a-returned")!;
  assert.ok(aRow.basis.confirmations.includes("conf-obj"));
  assert.ok(!rel.rows.some((row) => row.itemId === "b-held"));
  assert.equal(rel.restrictedMembers[0]?.itemId, "b-held");
  assert.equal(rel.counts.train + rel.counts.holdout, rel.rows.length);
  assert.equal(rel.rows.length, 10);

  // 导出文件摘要与清单一致，且外馆（cur-a）从 train/holdout 导出都拿不到未共享原话
  for (const partition of ["train", "holdout"] as const) {
    const response = await client.raw(`/v1/joint/releases/joint-release-1/rows?partition=${partition}`, "cur-a");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /application\/x-ndjson/);
    const text = await response.text();
    assert.ok(!text.includes(B_HELD_TEXT));
    const lines = text.split("\n").filter(Boolean);
    const receipt = rel.exports[partition];
    assert.equal(lines.length, receipt.rows);
    assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), receipt.sha256);
    assert.equal(Buffer.byteLength(text, "utf8"), receipt.bytes);
  }
  const trainAsReader = await (await client.raw(
    "/v1/joint/releases/joint-release-1/rows?partition=train", "reader")).text();
  assert.ok(trainAsReader.includes(RETURN_TEXT));

  // 采集馆自己仍可从本地编审入口读到未许可的完整原话
  const ownLocal = await client.get<{ question: { museum: string }; revision: { text: string } }>(
    "/v1/questions/b-held", "ed-b");
  assert.equal(ownLocal.question.museum, "museum-b");
  assert.equal(ownLocal.revision.text, B_HELD_TEXT);

  const releaseList = await client.get<{ items: { id: string }[] }>("/v1/joint/releases", "reader");
  assert.ok(releaseList.items.some((item) => item.id === "joint-release-1"));

  // 重启后联合记录、更正影响与单馆发行下载均仍可核对
  await client.close();
  await client.open();
  const restarted = await client.get<{ release: JointReleaseManifest }>(
    "/v1/joint/releases/joint-release-1", "coordinator");
  assert.equal(restarted.release.fingerprint, plan.fingerprint);
  const restartedCorrection = await client.get<{ correction: Correction }>(
    "/v1/joint/corrections/corr-b-1", "cur-a");
  assert.equal(restartedCorrection.correction.effect, "supplements_evidence");
  const restartedEdition = await client.raw("/v1/releases/a-standalone-1/rows?partition=train", "reader");
  assert.equal(restartedEdition.status, 200);
});

test("目录更正使原同物确认失效、来源确认保留；等待期间乙馆单馆发行可领，补确认后版本可核对", async (t) => {
  const client = await jointSession();
  t.after(client.dispose);
  await client.post("/v1/taxonomies", {
    id: "joint-science", name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历", description: "d", required: ["subject"], permitted: ["subject", "requested", "qualifier"] },
      { id: "visit", name: "服务", description: "d", required: ["requested"], permitted: ["subject", "requested", "qualifier"] },
    ],
  }, "ed-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-x-1", name: "甲馆展品X", location: "甲馆1区" }, "cur-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-y-1", name: "乙馆目录对应件", location: "乙馆2区2号柜" }, "cur-b");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-y-other", name: "乙馆陶罐", location: "乙馆2区3号台" }, "cur-b");

  await client.agree("ed-a", "x-ret", RETURN_TEXT, "provenance", [span(RETURN_TEXT, "那块", "subject")], "ret");
  await client.agree("ed-b", "y-ret", RETURN_TEXT, "provenance", [span(RETURN_TEXT, "那块", "subject")], "ret");
  await client.agree("ed-b", "y-other", B_HIST_TEXT.replace("陶壶", "陶罐"), "provenance",
    [span(B_HIST_TEXT.replace("陶壶", "陶罐"), "这只陶罐", "subject")]);
  await client.agree("ed-b", "y-visit-1", B_VISIT1, "visit", [span(B_VISIT1, "买票", "requested")]);
  const yVisit2 = "南门的票当天能买吗？";
  await client.agree("ed-b", "y-visit-2", yVisit2, "visit", [span(yVisit2, "能买", "requested")]);

  await client.post("/v1/joint/attributions", {
    itemId: "x-ret", revision: 1, evidence: [span(RETURN_TEXT, "那块", "subject"), span(RETURN_TEXT, "后来", "qualifier")],
    site: "甲馆1区", collectedAt: "2026-11-20T10:00:00Z", objectId: "obj-x-1",
  }, "cur-a");
  await client.post("/v1/joint/attributions", {
    itemId: "y-ret", revision: 1, evidence: [span(RETURN_TEXT, "那块", "subject"), span(RETURN_TEXT, "后来", "qualifier")],
    site: "乙馆2区2号柜", collectedAt: "2026-11-22T10:00:00Z", objectId: "obj-y-1",
  }, "cur-b");
  await client.post("/v1/joint/attributions", {
    itemId: "y-other", revision: 1,
    evidence: [span(B_HIST_TEXT.replace("陶壶", "陶罐"), "这只陶罐", "subject")],
    site: "乙馆2区3号台", collectedAt: "2026-11-22T11:00:00Z", objectId: "obj-y-other",
  }, "cur-b");

  await client.post("/v1/joint/exchanges", {
    id: "pkg-x", utterances: [{ itemId: "x-ret", revision: 1, shareText: true }],
  }, "cur-a");
  await client.post("/v1/joint/exchanges", {
    id: "pkg-y", utterances: [
      { itemId: "y-ret", revision: 1, shareText: true },
      { itemId: "y-other", revision: 1, shareText: true },
      { itemId: "y-visit-1", revision: 1, shareText: true },
      { itemId: "y-visit-2", revision: 1, shareText: true },
    ],
  }, "cur-b");

  await client.post("/v1/joint/confirmations", {
    id: "conf-xy-obj", kind: "same_object",
    a: { museum: "museum-a", objectId: "obj-x-1" },
    b: { museum: "museum-b", objectId: "obj-y-1" },
    exchanges: [{ packageId: "pkg-x", version: 1 }, { packageId: "pkg-y", version: 1 }],
  }, "cur-b");
  await client.post("/v1/joint/confirmations", {
    id: "conf-xy-src", kind: "source_relation", relation: "paraphrase",
    a: { museum: "museum-a", itemId: "x-ret", revision: 1 },
    b: { museum: "museum-b", itemId: "y-ret", revision: 1 },
    exchanges: [{ packageId: "pkg-x", version: 1 }, { packageId: "pkg-y", version: 1 }],
  }, "cur-b");

  // 乙馆更正目录采集点版本：原同物确认依据失效，来源确认不受影响
  const correction = await client.post<{ correction: Correction }>("/v1/joint/corrections", {
    id: "corr-cat-1", reason: "乙馆更正 obj-y-1 的采集地点",
    catalog: { objectId: "obj-y-1", name: "乙馆目录对应件（位置更正）", location: "乙馆2区3号台", zone: "B3" },
  }, "cur-b", 201);
  assert.equal(correction.correction.effect, "invalidates_confirmation");
  const objImpact = correction.correction.impacts.find((i) => i.confirmationId === "conf-xy-obj")!;
  assert.equal(objImpact.state, "superseded");
  assert.match(objImpact.reason, /v2/);
  assert.equal(correction.correction.impacts.find((i) => i.confirmationId === "conf-xy-src")?.state, "valid");

  const stale = await client.get<{ validity: { state: string; reasons: string[] } }>(
    "/v1/joint/confirmations/conf-xy-obj", "cur-a");
  assert.equal(stale.validity.state, "superseded");
  assert.ok(stale.validity.reasons.some((reason) => reason.includes("v2")));
  const srcStill = await client.get<{ validity: { state: string } }>(
    "/v1/joint/confirmations/conf-xy-src", "cur-a");
  assert.equal(srcStill.validity.state, "valid");

  // 联合侧缺口类别可识别（乙馆缺少参观类独立覆盖时给出 missing_independent_coverage）
  const readiness = await client.post<ReadinessReport>("/v1/joint/readiness", {
    taxonomy: "joint-science", museums: ["museum-a", "museum-b"], holdoutPercent: 40, minPerIntent: 2, seed: "s2",
  }, "coordinator", 200);
  assert.ok(readiness.blocks.some((block) => block.code === "missing_independent_coverage"));

  // 等待重新确认期间，乙馆凭本馆有据材料继续发行并领取
  const bPolicy = { taxonomy: "joint-science", museum: "museum-b", holdoutPercent: 40, minPerIntent: 1, seed: "b-only" };
  const bPreview = await client.post<{ ready: boolean; fingerprint: string; blocks: unknown[] }>(
    "/v1/release-plans", bPolicy, "publisher", 200);
  assert.equal(bPreview.ready, true, JSON.stringify(bPreview.blocks));
  const bEdition = await client.post<{ id: string }>(
    "/v1/releases", { id: "b-standalone-1", policy: bPolicy, fingerprint: bPreview.fingerprint }, "publisher", 201);
  const bRowsText = await (await client.raw(`/v1/releases/${bEdition.id}/rows?partition=train`, "reader")).text();
  const bHoldText = await (await client.raw(`/v1/releases/${bEdition.id}/rows?partition=holdout`, "reader")).text();
  const bRows = [...bRowsText.split("\n"), ...bHoldText.split("\n")].filter(Boolean);
  assert.equal(bRows.length, 4);

  // 乙馆发布含新目录版本的交换包，并按 v2 依据重新确认同物关系
  await client.post("/v1/joint/exchanges", {
    id: "pkg-y", title: "乙馆共享范围 v2",
    utterances: [
      { itemId: "y-ret", revision: 1, shareText: true },
      { itemId: "y-other", revision: 1, shareText: true },
      { itemId: "y-visit-1", revision: 1, shareText: true },
      { itemId: "y-visit-2", revision: 1, shareText: true },
    ],
  }, "cur-b");
  const reconfirmed = await client.post<{ confirmation: { id: string }; validity: { state: string } }>(
    "/v1/joint/confirmations", {
      id: "conf-xy-obj-v2", kind: "same_object",
      a: { museum: "museum-a", objectId: "obj-x-1" },
      b: { museum: "museum-b", objectId: "obj-y-1" },
      exchanges: [{ packageId: "pkg-x", version: 1 }, { packageId: "pkg-y", version: 2 }],
    }, "cur-b", 201);
  assert.equal(reconfirmed.validity.state, "valid");
  const oldAgain = await client.get<{ validity: { state: string } }>(
    "/v1/joint/confirmations/conf-xy-obj", "cur-a");
  assert.equal(oldAgain.validity.state, "superseded");
});

test("交换包摘要核对、跨实例导入、未共享原话不落包，写入幂等重放", async (t) => {
  const client = await jointSession();
  t.after(client.dispose);
  await client.post("/v1/taxonomies", {
    id: "joint-science", name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历", description: "d", required: ["subject"], permitted: ["subject", "requested", "qualifier"] },
      { id: "visit", name: "服务", description: "d", required: ["requested"], permitted: ["requested"] },
    ],
  }, "ed-a");
  await client.post("/v1/joint/catalog-objects", {
    objectId: "obj-port", name: "移植展品", location: "甲馆走廊",
  }, "cur-a");
  await client.post("/v1/questions", {
    id: "port-q", family: "port-q", channel: "desk", batch: "b1",
    taxonomy: "joint-science", text: "这件展品可以拍照吗？", note: "合成",
  }, "ed-a", 201);
  await client.post("/v1/questions", {
    id: "port-secret", family: "port-secret", channel: "desk", batch: "b1",
    taxonomy: "joint-science", text: "这件东西是一九四几年被送回来的", note: "馆内备注，不共享全文",
  }, "ed-a", 201);
  await client.post("/v1/joint/exchanges", {
    id: "pkg-port",
    utterances: [
      { itemId: "port-q", revision: 1, shareText: true },
      { itemId: "port-secret", revision: 1, shareText: false },
    ],
  }, "cur-a");
  const doc = await client.get<{ package: import("../src/joint/types.js").ExchangePackage }>(
    "/v1/joint/exchanges/pkg-port/versions/1", "cur-a");
  assert.equal(doc.package.digest.length, 64);
  const secretText = "这件东西是一九四几年被送回来的";
  assert.ok(!JSON.stringify(doc).includes(secretText));
  const secretEntry = doc.package.utterances.find((u) => u.itemId === "port-secret")!;
  assert.equal(secretEntry.text, undefined);
  assert.equal(secretEntry.shareText, false);

  await client.reject("/v1/joint/exchange-import", {
    package: { ...doc.package, title: "被篡改的包" },
  }, 409, "package_digest_mismatch", "coordinator");
  const reimport = await client.post<{ importedCatalog: number }>(
    "/v1/joint/exchange-import", { package: doc.package }, "coordinator", 201);
  assert.equal(reimport.importedCatalog, 0);

  // 另一个独立数据库实例导入同一份可核对交换包
  const other = await jointSession();
  t.after(other.dispose);
  const imported = await other.post<{ importedCatalog: number; package: { museum: string } }>(
    "/v1/joint/exchange-import", { package: doc.package }, "cur-a", 201);
  assert.equal(imported.importedCatalog, 1);
  const catalogs = await other.get<{ items: { objectId: string; version: number }[] }>(
    "/v1/joint/catalog-objects?museum=museum-a", "cur-a");
  assert.deepEqual(catalogs.items.map((item) => [item.objectId, item.version]), [["obj-port", 1]]);
  const importedDoc = await other.get<{ package: import("../src/joint/types.js").ExchangePackage }>(
    "/v1/joint/exchanges/pkg-port/versions/1", "cur-a");
  assert.ok(!JSON.stringify(importedDoc).includes(secretText));

  // 同一操作员同一幂等键重试返回原回执且不产生新版本
  const catalogBody = { objectId: "obj-idem", name: "幂等对象", location: "某地" };
  const first = await client.raw("/v1/joint/catalog-objects", "cur-a", catalogBody, "idem-catalog-1");
  assert.equal(first.status, 201);
  const second = await client.raw("/v1/joint/catalog-objects", "cur-a", catalogBody, "idem-catalog-1");
  assert.equal(second.status, 201);
  assert.equal(second.headers.get("idempotency-replayed"), "true");
  const idemCatalogs = await client.get<{ items: { objectId: string; version: number }[] }>(
    "/v1/joint/catalog-objects?museum=museum-a", "cur-a");
  const idem = idemCatalogs.items.filter((item) => item.objectId === "obj-idem");
  assert.equal(idem.length, 1);
  assert.equal(idem[0]?.version, 1);
});

test("确认请求可被被请求馆答复并贯通状态，长期未答复只构成缺口而非可用确认", async (t) => {
  const client = await jointSession();
  t.after(client.dispose);
  await client.post("/v1/taxonomies", {
    id: "joint-science", name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历", description: "d", required: ["subject"], permitted: ["subject", "qualifier"] },
      { id: "visit", name: "服务", description: "d", required: ["requested"], permitted: ["requested"] },
    ],
  }, "ed-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "o1", name: "甲物", location: "甲" }, "cur-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "o2", name: "乙物", location: "乙" }, "cur-b");
  await client.agree("ed-a", "q1", RETURN_TEXT, "provenance", [span(RETURN_TEXT, "那块", "subject")]);
  await client.agree("ed-b", "q2", RETURN_TEXT, "provenance", [span(RETURN_TEXT, "那块", "subject")]);
  await client.post("/v1/joint/exchanges", {
    id: "p1", utterances: [{ itemId: "q1", revision: 1, shareText: true }],
  }, "cur-a");
  await client.post("/v1/joint/exchanges", {
    id: "p2", utterances: [{ itemId: "q2", revision: 1, shareText: true }],
  }, "cur-b");

  const request = await client.post<{ request: { id: string; status: string } }>("/v1/joint/confirmation-requests", {
    id: "req-1", kind: "source_relation", toMuseum: "museum-b",
    topic: `跨馆排重 museum-a/q1|museum-b/q2`, reason: "同形问法需来源确认",
  }, "coordinator", 201);
  assert.equal(request.request.status, "open");

  // 没有确认时，就绪信息把它列为待补确认，且不把未知关系当作无关
  const readiness = await client.post<ReadinessReport>("/v1/joint/readiness", {
    taxonomy: "joint-science", museums: ["museum-a", "museum-b"], minPerIntent: 1, holdoutPercent: 40, seed: "r",
  }, "coordinator", 200);
  assert.ok(readiness.owed.some((owed) => owed.requestId === "req-1"));
  assert.ok(readiness.blocks.some((block) => block.code === "missing_cross_dedup_basis"));
  const gapCluster = readiness.clusters.find((cluster) => cluster.members.some((member) => member.itemId === "q2"))!;
  assert.equal(gapCluster.forcedTrain, true);
  assert.ok(gapCluster.forcedTrainReasons.some((reason) => reason.includes("联合留出")));

  // 非被请求馆不能答复
  await client.reject("/v1/joint/confirmations", {
    id: "conf-early", kind: "source_relation",
    a: { museum: "museum-a", itemId: "q1", revision: 1 },
    b: { museum: "museum-b", itemId: "q2", revision: 1 },
    exchanges: [{ packageId: "p1", version: 1 }, { packageId: "p2", version: 1 }],
    requestId: "req-1",
  }, 403, "not_requested_party", "cur-a");

  const answered = await client.post<{ confirmation: { id: string }; validity: { state: string } }>(
    "/v1/joint/confirmations", {
      id: "conf-1", kind: "source_relation", relation: "paraphrase", requestId: "req-1",
      a: { museum: "museum-a", itemId: "q1", revision: 1 },
      b: { museum: "museum-b", itemId: "q2", revision: 1 },
      exchanges: [{ packageId: "p1", version: 1 }, { packageId: "p2", version: 1 }],
    }, "cur-b", 201);
  assert.equal(answered.validity.state, "valid");
  const requests = await client.get<{ items: { id: string; status: string; responseConfirmationId: string | null }[] }>(
    "/v1/joint/confirmation-requests?status=answered", "coordinator");
  assert.equal(requests.items[0]?.responseConfirmationId, "conf-1");

  const readyAfter = await client.post<ReadinessReport>("/v1/joint/readiness", {
    taxonomy: "joint-science", museums: ["museum-a", "museum-b"], minPerIntent: 1, holdoutPercent: 40, seed: "r",
  }, "coordinator", 200);
  assert.equal(readyAfter.blocks.some((block) => block.code === "missing_cross_dedup_basis"), false);
});

test("模板级旧暴露同样限制留出：对象不同或指示词不同都不构成无泄漏依据", async (t) => {
  const client = await jointSession();
  t.after(client.dispose);
  await client.post("/v1/taxonomies", {
    id: "joint-science", name: "巡展联合科普问句",
    intents: [
      { id: "provenance", name: "来历", description: "d", required: ["subject"], permitted: ["subject", "qualifier"] },
      { id: "visit", name: "服务", description: "d", required: ["requested"], permitted: ["requested"] },
    ],
  }, "ed-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-tpl-a", name: "甲馆铜铃", location: "甲馆" }, "cur-a");
  await client.post("/v1/joint/catalog-objects", { objectId: "obj-tpl-b", name: "乙馆陶壶", location: "乙馆" }, "cur-b");

  const delivered = "那块是后来拿回来的么";
  const current = "这块是后来拿回来的么";
  await client.agree("ed-a", "tpl-a", delivered, "provenance", [span(delivered, "那块", "subject")]);
  await client.agree("ed-b", "tpl-b", current, "provenance", [span(current, "这块", "subject")]);
  await client.post("/v1/joint/attributions", {
    itemId: "tpl-b", revision: 1, evidence: [span(current, "这块", "subject"), span(current, "后来", "qualifier")],
    site: "乙馆3号台", collectedAt: "2026-12-01T10:00:00Z", objectId: "obj-tpl-b",
  }, "cur-b");
  await client.post("/v1/joint/deliveries", {
    id: "dlv-tpl-a", items: [{ itemId: "tpl-a", revision: 1 }],
  }, "cur-a");

  const readiness = await client.post<ReadinessReport>("/v1/joint/readiness", {
    taxonomy: "joint-science", museums: ["museum-a", "museum-b"], minPerIntent: 1, holdoutPercent: 40, seed: "tpl",
  }, "coordinator", 200);
  const bView = readiness.clusters.flatMap((cluster) => cluster.members).find((member) => member.itemId === "tpl-b")!;
  assert.equal(bView.object.objectId, "obj-tpl-b");
  const templateHit = bView.exposures.find((hit) => hit.deliveryId === "dlv-tpl-a" && hit.match === "template");
  assert.ok(templateHit, `应识别模板暴露，实际命中 ${JSON.stringify(bView.exposures)}`);
  assert.equal(bView.exposures.some((hit) => hit.match === "literal"), false);

  // 即便乙馆这句已核定为另一件实物，也不能否认模板暴露而进入留出
  await client.reject("/v1/joint/plans", {
    id: "plan-tpl-1", policy: { taxonomy: "joint-science", museums: ["museum-a", "museum-b"], minPerIntent: 1, holdoutPercent: 40, seed: "tpl" },
    decisions: [{ museum: "museum-b", itemId: "tpl-b", sampleValid: true, holdoutRestricted: false }],
  }, 409, "exposure_restriction_locked", "coordinator");

  const plan = await client.post<JointPlan>("/v1/joint/plans", {
    id: "plan-tpl-ok",
    policy: { taxonomy: "joint-science", museums: ["museum-a", "museum-b"], minPerIntent: 1, holdoutPercent: 40, seed: "tpl" },
    decisions: [{ museum: "museum-b", itemId: "tpl-b", sampleValid: true, holdoutRestricted: true }],
  }, "coordinator", 201);
  const bd = plan.determinations.find((entry) => entry.itemId === "tpl-b")!;
  assert.equal(bd.effectiveSampleValid, true);
  assert.equal(bd.object.objectId, "obj-tpl-b");
  assert.equal(bd.effectiveHoldoutRestricted, true);
  assert.equal(bd.placement, "train");
});
