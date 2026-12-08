import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

/** PostgreSQL error codes caused by bad client input rather than server faults. */
const PG_CLIENT_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  '22P02': { status: 400, code: 'INVALID_INPUT', message: 'Invalid identifier or value format' },
  '22007': { status: 400, code: 'INVALID_INPUT', message: 'Invalid date/time value' },
  '22008': { status: 400, code: 'INVALID_INPUT', message: 'Date/time value out of range' },
  '22001': { status: 400, code: 'INVALID_INPUT', message: 'Value is too long' },
  '22003': { status: 400, code: 'INVALID_INPUT', message: 'Numeric value out of range' },
  '23502': { status: 400, code: 'VALIDATION_ERROR', message: 'A required field is missing' },
  '23514': { status: 400, code: 'VALIDATION_ERROR', message: 'A value violates a business rule' },
  '23503': { status: 409, code: 'REFERENCE_NOT_FOUND', message: 'A referenced record does not exist' },
  '23505': { status: 409, code: 'DUPLICATE', message: 'The record already exists' },
  '23P01': { status: 409, code: 'CONFLICT', message: 'The request conflicts with an existing record' },
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<FastifyReply>();
    const request = host.switchToHttp().getRequest<FastifyRequest & { requestId?: string }>();
    const requestId = request.requestId;
    const isHttp = exception instanceof HttpException;

    const pgCode = typeof (exception as { code?: unknown })?.code === 'string' ? (exception as { code: string }).code : undefined;
    const pgError = !isHttp && pgCode ? PG_CLIENT_ERRORS[pgCode] : undefined;
    if (pgError) {
      response.status(pgError.status).send({ error: { code: pgError.code, message: pgError.message, requestId } });
      return;
    }

    const status = isHttp ? exception.getStatus() : 500;
    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} failed [${requestId ?? '-'}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    // Unexpected errors never expose internals. HttpExceptions were thrown on purpose (including 5xx ones such as
    // 503 AI_PROVIDER_UNAVAILABLE), so their code and message are kept for the client.
    if (!isHttp) {
      response.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId } });
      return;
    }
    const payload = exception.getResponse();
    const details =
      typeof payload === 'object' && payload !== null
        ? (payload as { message?: string | string[]; code?: string; details?: unknown; [key: string]: unknown })
        : undefined;
    const message =
      typeof payload === 'string'
        ? payload
        : Array.isArray(details?.message)
          ? details.message.join('; ')
          : (details?.message ?? (status >= 500 ? 'Internal server error' : 'Request failed'));
    // Keep structured extras (e.g. missingFields) that services attach to exceptions.
    const extras = details
      ? Object.fromEntries(Object.entries(details).filter(([key]) => !['message', 'code', 'details', 'error', 'statusCode'].includes(key)))
      : {};
    const detailBody = details?.details !== undefined ? details.details : Object.keys(extras).length ? extras : undefined;
    response.status(status).send({
      error: {
        code: details?.code ?? `HTTP_${status}`,
        message,
        requestId,
        ...(detailBody === undefined ? {} : { details: detailBody }),
      },
    });
  }
}
