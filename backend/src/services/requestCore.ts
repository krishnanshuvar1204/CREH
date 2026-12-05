import { EntityManager } from "typeorm";
import { AppDataSource } from "../data-source";
import { NotificationType as N } from "../entity/Notification";
import { Request, RequestStatus } from "../entity/Request";
import { Resource } from "../entity/Resource";
import { forbidden, notFound } from "../lib/errors";
import { enqueueReputation } from "../queue/queues";
import { invalidateDiscovery } from "./discoveryCache";
import { notify } from "./notificationService";
import { Action, Actor, transition } from "./requestStateMachine";

// Shared plumbing for everything that changes an exchange: loading, row locks and the "authorise, lock,
// re-check the state, apply" runner. requestService, disputeService and lifecycleService all build on it.

export const requests = () => AppDataSource.getRepository(Request);

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export const loadRequest = async (id: number): Promise<Request> => {
    const r = await requests().findOne({
        where: { id },
        relations: ["resource", "resource.owner", "requester", "payments"],
        withDeleted: true, // history keeps showing items their owner later removed
    });
    if (!r) throw notFound("Request not found");
    return r;
};

export const isOwner = (r: Request, userId: number) => r.resource.owner.id === userId;
export const isRequester = (r: Request, userId: number) => r.requester.id === userId;

// A finished exchange changes both parties' completion counts (P6-02).
export const refreshReputation = (r: Request) => Promise.all([enqueueReputation(r.requester.id), enqueueReputation(r.resource.owner.id)]);

// ---- Notifications (P5-04) ----
// Emitted after the transaction commits. `notify` never throws, so a notification problem cannot undo an action.
export const titleOf = (r: Request) => r.resource.title;
export const notifyRequester = (r: Request, type: N, title: string, body: string, dedupeKey?: string) =>
    notify({ userId: r.requester.id, type, title, body, requestId: r.id, dedupeKey });
export const notifyOwner = (r: Request, type: N, title: string, body: string, dedupeKey?: string) =>
    notify({ userId: r.resource.owner.id, type, title, body, requestId: r.id, dedupeKey });

// ---- Locking helpers (P4-03) ----
// Always lock the resource row first, then the request row (then any payment row), so concurrent actions on one
// item serialise and can never deadlock on each other.
export const lockResource = async (em: EntityManager, id: number): Promise<Resource> => {
    const resource = await em
        .createQueryBuilder(Resource, "r")
        .setLock("pessimistic_write")
        .where("r.id = :id", { id })
        .withDeleted()
        .getOne();
    if (!resource) throw notFound("Resource not found");
    return resource;
};

export const lockRequest = async (em: EntityManager, id: number): Promise<Request> => {
    const r = await em.createQueryBuilder(Request, "q").setLock("pessimistic_write").where("q.id = :id", { id }).getOne();
    if (!r) throw notFound("Request not found");
    return r;
};

export type Role = "owner" | "requester";
export type ActContext = {
    em: EntityManager;
    request: Request;
    resource: Resource;
    actor: Actor;
    next: (a?: Action) => RequestStatus;
};

// Runs one lifecycle action inside a transaction: lock, re-check the state under the lock, apply.
export const runLocked = async (actor: Actor, requestId: number, action: Action, apply: (ctx: ActContext) => Promise<void>): Promise<Request> => {
    const loaded = await loadRequest(requestId);
    await AppDataSource.transaction(async (em) => {
        const resource = await lockResource(em, loaded.resource.id);
        const request = await lockRequest(em, requestId);
        const next = (a: Action = action) => transition(a, actor, request.status);
        next(); // validates actor + current state against the table before any write
        await apply({ em, request, resource, actor, next });
    });
    await invalidateDiscovery(`request.${action}`); // availability may have changed
    return loadRequest(requestId);
};

// A party of the exchange acts.
export const act = async (userId: number, requestId: number, action: Action, apply: (ctx: ActContext) => Promise<void>): Promise<Request> => {
    const loaded = await loadRequest(requestId);
    const actor: Role | null = isOwner(loaded, userId) ? "owner" : isRequester(loaded, userId) ? "requester" : null;
    if (!actor) throw forbidden("You are not part of this exchange");
    return runLocked(actor, requestId, action, apply);
};

// The system acts (timeouts, accepted settlements). Same locks and state checks, no user.
export const systemAct = (requestId: number, action: Action, apply: (ctx: ActContext) => Promise<void>): Promise<Request> =>
    runLocked("system", requestId, action, apply);

