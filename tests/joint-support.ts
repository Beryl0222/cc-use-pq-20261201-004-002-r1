import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { localRequest } from "../src/api/client.js";
import { createCorpusServer } from "../src/api/server.js";
import type { Annotation, Span, SpanKind } from "../src/editing/taxonomy.js";

export const jointTaxonomy = {
  id: "joint-science",
  name: "巡展联合科普问句",
  intents: [
    {
      id: "provenance",
      name: "来历与流转",
      description: "询问展品来源、归还、采集与流转经历",
      required: ["subject"],
      permitted: ["subject", "requested", "qualifier"],
    },
    {
      id: "visit",
      name: "参观与服务",
      description: "询问预约、票务、入口、讲解等参观服务",
      required: ["requested"],
      permitted: ["subject", "requested", "qualifier"],
    },
  ],
} as const;

export const jointAccounts = {
  "ed-a": { id: "ed-a", role: "editor", museum: "museum-a", key: randomUUID() },
  "ed-b": { id: "ed-b", role: "editor", museum: "museum-b", key: randomUUID() },
  "cur-a": { id: "cur-a", role: "curator", museum: "museum-a", key: randomUUID() },
  "cur-b": { id: "cur-b", role: "curator", museum: "museum-b", key: randomUUID() },
  coordinator: { id: "joint-coordinator", role: "coordinator", key: randomUUID() },
  publisher: { id: "publisher", role: "publisher", key: randomUUID() },
  reader: { id: "reader", role: "reader", key: randomUUID() },
  rev1: { id: "rev1", role: "reviewer", key: randomUUID() },
  rev2: { id: "rev2", role: "reviewer", key: randomUUID() },
};
export type JointWho = keyof typeof jointAccounts;

export function span(text: string, quote: string, kind: SpanKind = "subject", startAt = 0): Span {
  const start = text.indexOf(quote, startAt);
  assert.ok(start >= 0, `问句中找不到证据片段 ${quote}`);
  return { start, end: start + quote.length, kind, quote };
}

export function includeAnnotation(intent: string, spans: Span[]): Annotation {
  return { outcome: "include", intent, spans };
}

export function questionBody(
  id: string,
  text: string,
  family = id,
  channel: "desk" | "tour" | "inbox" = "desk",
  batch = "joint-batch",
) {
  return { id, family, channel, batch, taxonomy: jointTaxonomy.id, text, note: "巡展联合合成问句" };
}

export async function jointSession(initialClock = "2026-12-02T09:00:00.000Z") {
  const dir = await mkdtemp(join(tmpdir(), "joint-corpus-"));
  const database = join(dir, "corpus.sqlite");
  let server: Server | undefined;
  let base = "";
  let current = new Date(initialClock);
  const clock = () => current.toISOString();

  async function open(): Promise<void> {
    const running = createCorpusServer({
      database,
      accounts: Object.values(jointAccounts),
      clock,
    });
    await new Promise<void>((resolve, reject) => {
      running.once("error", reject);
      running.listen(0, "127.0.0.1", resolve);
    });
    const bound = running.address();
    assert.ok(bound && typeof bound !== "string");
    base = `http://127.0.0.1:${bound.port}`;
    server = running;
  }

  async function close(): Promise<void> {
    const running = server;
    if (running) {
      await new Promise<void>((resolve, reject) => {
        running.close((error) => (error ? reject(error) : resolve()));
        running.closeAllConnections();
      });
      server = undefined;
    }
  }

  async function raw(path: string, who: JointWho = "cur-a", data?: unknown, requestKey?: string) {
    return localRequest(base, path, { data, key: jointAccounts[who].key, requestKey });
  }

  async function get<T>(path: string, who: JointWho = "cur-a"): Promise<T> {
    const response = await raw(path, who);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<T>;
  }

  async function post<T>(path: string, body: unknown, who: JointWho = "cur-a", status = 201): Promise<T> {
    const response = await raw(path, who, body);
    assert.equal(response.status, status, await response.clone().text());
    return response.json() as Promise<T>;
  }

  async function reject(path: string, body: unknown, status: number, code: string, who: JointWho = "cur-a") {
    const response = await raw(path, who, body);
    const bodyText = await response.clone().text();
    assert.equal(response.status, status, bodyText);
    const problem = await response.json() as { error: string; message: string; details: unknown };
    assert.equal(problem.error, code);
    return problem.details;
  }

  /** 录入并由两名独立审阅人给出一致结论，形成 include 决定。 */
  async function agree(
    owner: "ed-a" | "ed-b",
    itemId: string,
    text: string,
    intent: string,
    evidence: Span[],
    family = itemId,
  ): Promise<void> {
    await post("/v1/questions", questionBody(itemId, text, family), owner, 201);
    const annotation = includeAnnotation(intent, evidence);
    const first = await post<{ state: string; version: number }>(
      `/v1/questions/${itemId}/votes`,
      { version: 1, revision: 1, annotation }, "rev1", 201,
    );
    assert.equal(first.state, "awaiting_second");
    await post(`/v1/questions/${itemId}/votes`,
      { version: 2, revision: 1, annotation }, "rev2", 201);
    const detail = await get<{ state: string }>(`/v1/questions/${itemId}`, "rev1");
    assert.equal(detail.state, "included");
  }

  await open();
  return {
    database,
    get base() {
      return base;
    },
    clock: () => current.toISOString(),
    setClock(value: string) {
      current = new Date(value);
    },
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
    close,
    open,
    raw,
    get,
    post,
    reject,
    agree,
    async dispose() {
      await close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export type JointSession = Awaited<ReturnType<typeof jointSession>>;
