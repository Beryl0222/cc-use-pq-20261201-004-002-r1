import { createHash } from "node:crypto";
import { prepareText } from "../language/text.js";
import { duplicateLinks, type Form } from "../language/variants.js";

export const TEMPLATE_RULES = "joint-template-v1";

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** 字面规整键：与单馆发行使用同一归一化规则。 */
export function surfaceKeyOf(text: string): string {
  return prepareText(text).tokens.join("");
}

const numeralToken = /^[0-9０-９]$/u;
const chineseNumeral = /^[零一二三四五六七八九十百千万两]+$/u;
const deictic = /^[那这该此]$/u;

/**
 * 模板键：把指示词（那/这/该/此）与数字线索泛化为槽位，
 * 保留量词、谓语和否定线索，用于识别“字面不同但模板相同”的跨馆问法。
 */
export function templateKeyOf(text: string): string {
  const prepared = prepareText(text);
  return prepared.tokens.map((token) => {
    if (numeralToken.test(token) || chineseNumeral.test(token)) {
      return "#";
    }
    if (deictic.test(token)) {
      return "R";
    }
    return token;
  }).join("");
}

export function memberKey(museum: string, itemId: string): string {
  return `${museum}/${itemId}`;
}

export class KeyComponents {
  private readonly parent = new Map<string, string>();

  constructor(keys: readonly string[]) {
    for (const key of keys) {
      this.parent.set(key, key);
    }
  }

  root(key: string): string {
    let current = key;
    while (this.parent.get(current) !== current) {
      current = this.parent.get(current)!;
    }
    let next = key;
    while (next !== current) {
      const parent = this.parent.get(next)!;
      this.parent.set(next, current);
      next = parent;
    }
    return current;
  }

  join(left: string, right: string): void {
    const a = this.root(left);
    const b = this.root(right);
    if (a === b) {
      return;
    }
    if (a < b) {
      this.parent.set(b, a);
    } else {
      this.parent.set(a, b);
    }
  }
}

export interface ClusterEdge {
  left: string;
  right: string;
  reason: "canonical" | "near" | "source_confirmation";
  score?: number;
  confirmationId?: string;
}

/**
 * 以规整同形、保守近重和已核对的来源关系确认共同建簇。
 * 来源关系是双方确认的排重依据，确认边直接连通两个用法。
 */
export function clusterEdges(
  forms: readonly { key: string; museum: string; itemId: string; revision: number; text: string }[],
  confirmedLinks: readonly { left: string; right: string; confirmationId: string }[],
): ClusterEdge[] {
  const edges: ClusterEdge[] = [];
  const byKey = new Map(forms.map((form) => [form.key, form]));
  const dsu = new KeyComponents(forms.map((form) => form.key));

  const surfaceGroups = new Map<string, string[]>();
  for (const form of forms) {
    const key = surfaceKeyOf(form.text);
    const group = surfaceGroups.get(key) ?? [];
    group.push(form.key);
    surfaceGroups.set(key, group);
  }
  for (const keys of surfaceGroups.values()) {
    for (const key of keys.slice(1)) {
      edges.push({ left: keys[0]!, right: key, reason: "canonical" });
      dsu.join(keys[0]!, key);
    }
  }

  const variantForms: Form[] = forms.map((form) => ({
    itemId: form.key,
    revision: form.revision,
    text: form.text,
  }));
  for (const duplicate of duplicateLinks(variantForms, () => false)) {
    const left = duplicate.left.itemId;
    const right = duplicate.right.itemId;
    if (dsu.root(left) === dsu.root(right)) {
      continue;
    }
    edges.push({
      left,
      right,
      reason: duplicate.signal.kind === "canonical" ? "canonical" : "near",
      score: duplicate.signal.score,
    });
    dsu.join(left, right);
  }

  for (const link of confirmedLinks) {
    if (!byKey.has(link.left) || !byKey.has(link.right)) {
      continue;
    }
    if (dsu.root(link.left) === dsu.root(link.right)) {
      continue;
    }
    edges.push({ left: link.left, right: link.right, reason: "source_confirmation", confirmationId: link.confirmationId });
    dsu.join(link.left, link.right);
  }

  return edges;
}
