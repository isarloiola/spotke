import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { DomainError } from './bar-service';

export function jsonOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, { status: 200, ...init });
}

export function jsonCreated<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, { status: 201, ...init });
}

export function handleApiError(err: unknown) {
  if (err instanceof DomainError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.statusCode },
    );
  }

  if (
    err instanceof Error &&
    typeof (err as { statusCode?: unknown }).statusCode === 'number' &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    const domainLike = err as Error & { statusCode: number; code: string };
    return NextResponse.json(
      { error: { code: domainLike.code, message: domainLike.message } },
      { status: domainLike.statusCode },
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: err.issues[0]?.message ?? 'Dados inválidos.',
          issues: err.issues,
        },
      },
      { status: 400 },
    );
  }

  console.error('[api] unhandled error:', err);

  return NextResponse.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Erro interno inesperado no servidor.',
      },
    },
    { status: 500 },
  );
}
