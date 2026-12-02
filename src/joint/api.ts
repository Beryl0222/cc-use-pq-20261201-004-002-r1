import { Problem } from "../errors.js";
import { fields, integer } from "../input.js";
import type { Actor } from "../editing/workspace.js";
import type { Route } from "../api/routes.js";
import { JointService } from "./service.js";

type Query = Record<string, string>;

const museumWriters = ["curator"] as const;
const exchangeImporters = ["curator", "coordinator"] as const;
const jointReaders = ["curator", "coordinator", "publisher", "reader"] as const;
const readinessRoles = ["curator", "coordinator", "publisher"] as const;
const coordinators = ["coordinator"] as const;
const requestWriters = ["curator", "coordinator"] as const;

function limitOf(query: Query, max = 200): number {
  fields(query, [], ["after", "limit", "museum", "itemId", "kind", "status", "partition"]);
  if (query.limit === undefined) {
    return 100;
  }
  if (!/^\d+$/.test(query.limit)) {
    throw new Problem(422, "invalid_input", "每页数量须为整数");
  }
  return integer(Number(query.limit), "每页数量", 1, max);
}

export class JointRoutes {
  constructor(private readonly service: JointService) {}

  match(method: string, path: string, query: Query): Route {
    const table = this.at(path, query);
    const route = table[method];
    if (!route || !Object.hasOwn(table, method)) {
      throw new Problem(405, "method_not_allowed", "该联合用稿路径不支持此 HTTP 方法", Object.keys(table));
    }
    return route;
  }

  private at(path: string, query: Query): Record<string, Route> {
    const seg = path.split("/").filter(Boolean);
    // ["v1","joint", ...]
    const action = seg[2];
    const rest = seg.slice(3);

    if (action === "catalog-objects" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => {
          fields(query, [], ["museum"]);
          return this.service.listCatalog({ museum: query.museum });
        } },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createCatalog(body, actor) },
      };
    }
    if (action === "catalog-objects" && rest.length === 2) {
      const [museum, objectId] = rest as [string, string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.catalogVersions(museum, objectId) },
      };
    }

    if (action === "attributions" && rest.length === 0) {
      return {
        GET: { roles: readinessRoles, execute: () => {
          fields(query, [], ["museum", "itemId"]);
          return this.service.listAttributions({ museum: query.museum, itemId: query.itemId });
        } },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createAttribution(body, actor) },
      };
    }
    if (action === "attributions" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: readinessRoles, execute: () => this.service.attributionDetail(id) },
      };
    }

    if (action === "exchanges" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => {
          fields(query, [], ["museum"]);
          return this.service.listExchanges({ museum: query.museum });
        } },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.publishExchange(body, actor) },
      };
    }
    if (action === "exchange-import" && rest.length === 0) {
      return {
        POST: { roles: exchangeImporters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.importExchange(body, actor) },
      };
    }
    if (action === "exchanges" && rest.length === 1 && rest[0] === "import") {
      return {
        POST: { roles: exchangeImporters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.importExchange(body, actor) },
      };
    }
    if (action === "exchanges" && rest.length === 3 && rest[1] === "versions") {
      const [packageId, , version] = rest as [string, string, string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.exchangeVersion(packageId, version) },
      };
    }

    if (action === "confirmations" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => {
          fields(query, [], ["kind", "status", "museum"]);
          return this.service.listConfirmations({
            kind: query.kind, status: query.status, museum: query.museum,
          });
        } },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createConfirmation(body, actor) },
      };
    }
    if (action === "confirmations" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.confirmationDetail(id) },
      };
    }
    if (action === "confirmations" && rest.length === 2 && rest[1] === "withdrawal") {
      const [id] = rest as [string, string];
      return {
        POST: { roles: museumWriters, mode: "write", status: 200, execute: (actor, body) =>
          this.service.withdrawConfirmation(id, body, actor) },
      };
    }

    if (action === "confirmation-requests" && rest.length === 0) {
      return {
        GET: { roles: readinessRoles, execute: () => {
          fields(query, [], ["status"]);
          return this.service.listRequests({ status: query.status });
        } },
        POST: { roles: requestWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createRequest(body, actor) },
      };
    }

    if (action === "deliveries" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => this.service.listDeliveries() },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createDelivery(body, actor) },
      };
    }
    if (action === "deliveries" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.deliveryDetail(id) },
      };
    }

    if (action === "corrections" && rest.length === 0) {
      return {
        GET: { roles: readinessRoles, execute: () => {
          fields(query, [], ["museum"]);
          return this.service.listCorrections({ museum: query.museum });
        } },
        POST: { roles: museumWriters, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createCorrection(body, actor) },
      };
    }
    if (action === "corrections" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: readinessRoles, execute: () => this.service.correctionDetail(id) },
      };
    }

    if (action === "readiness" && rest.length === 0) {
      return {
        POST: { roles: readinessRoles, mode: "preview", execute: (_, body) => this.service.analyze(body).report },
      };
    }

    if (action === "plans" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => {
          const limit = limitOf(query);
          return this.service.listPlans(query.after ?? "", limit);
        } },
        POST: { roles: coordinators, mode: "write", status: 201, execute: (actor, body) =>
          this.service.createPlan(body, actor) },
      };
    }
    if (action === "plans" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.planDetail(id) },
      };
    }

    if (action === "releases" && rest.length === 0) {
      return {
        GET: { roles: jointReaders, execute: () => this.service.listReleases() },
        POST: { roles: coordinators, mode: "write", status: 201, execute: (actor, body) =>
          this.service.issueRelease(body, actor) },
      };
    }
    if (action === "releases" && rest.length === 1) {
      const [id] = rest as [string];
      return {
        GET: { roles: jointReaders, execute: () => this.service.releaseDetail(id) },
      };
    }
    if (action === "releases" && rest.length === 2 && rest[1] === "rows") {
      const [id] = rest as [string, string];
      return {
        GET: { roles: jointReaders, jsonLines: true, execute: () => {
          fields(query, ["partition"]);
          return this.service.exportRows(id, query.partition!);
        } },
      };
    }

    throw new Problem(404, "not_found", "没有找到该联合用稿接口");
  }
}

export type { Actor };
