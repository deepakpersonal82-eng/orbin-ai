import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Assigns every request an id (the caller's `x-request-id` when it is safe, otherwise a new one), echoes it in the
 * response header and exposes it as `request.requestId` for error envelopes.
 *
 * Registered as a Fastify hook rather than Nest middleware: under the Fastify adapter Nest middleware receives the raw
 * Node request/response objects, which have no `reply.header()`.
 */
export function registerRequestId(server: FastifyInstance) {
  server.addHook('onRequest', (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const supplied = String(request.headers['x-request-id'] ?? '').trim();
    const requestId = /^[A-Za-z0-9._:-]{1,128}$/.test(supplied) ? supplied : `req_${randomUUID()}`;
    (request as FastifyRequest & { requestId: string }).requestId = requestId;
    reply.header('x-request-id', requestId);
    done();
  });
}
