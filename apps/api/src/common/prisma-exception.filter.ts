import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/**
 * Turns expected database errors into clean HTTP errors instead of a 500:
 * a record that is already gone (e.g. a double-clicked delete) → 404, a unique-name clash → 409 DUPLICATE.
 * Also emits structured JSON logs for 5xx errors without leaking secrets or stack traces to clients.
 */
@Catch()
export class PrismaExceptionFilter extends BaseExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    let resolved: unknown = exception;

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2025') resolved = new NotFoundException();
      else if (exception.code === 'P2002') resolved = new ConflictException({ code: 'DUPLICATE' });
    }

    if (resolved instanceof HttpException) {
      const statusCode = resolved.getStatus();
      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logServerError(host, statusCode, this.extractHttpMessage(resolved));
      }
      super.catch(resolved, host);
      return;
    }

    const message = resolved instanceof Error ? resolved.message : 'Internal server error';
    this.logServerError(host, HttpStatus.INTERNAL_SERVER_ERROR, message);
    super.catch(new InternalServerErrorException('Internal server error'), host);
  }

  private extractHttpMessage(exception: HttpException): string {
    const response = exception.getResponse();
    if (typeof response === 'string') return response;
    if (response && typeof response === 'object' && 'message' in response) {
      const msg = (response as { message?: unknown }).message;
      if (typeof msg === 'string') return msg;
      if (Array.isArray(msg)) return msg.join('; ');
    }
    return exception.message || 'Internal server error';
  }

  private logServerError(host: ArgumentsHost, statusCode: number, message: string) {
    const req = host.switchToHttp().getRequest<{ method?: string; originalUrl?: string; url?: string }>();
    const rawPath = req?.originalUrl ?? req?.url ?? '';
    const path = rawPath.split('?')[0];
    console.error(
      JSON.stringify({
        level: 'error',
        statusCode,
        method: req?.method ?? 'UNKNOWN',
        path,
        message: message.replace(/[\r\n]+/g, ' ').slice(0, 500),
        timestamp: new Date().toISOString(),
      }),
    );
  }
}
