import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

/**
 * Opções obrigatórias para conexão via Supabase Supavisor / PgBouncer em Transaction mode.
 * `prepare: false` evita falha de prepared statements reutilizados entre transações serverless.
 */
export const SUPAVISOR_DEFAULT_OPTIONS = {
  prepare: false,
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
} as const;

export function createDbClient(
  connectionString: string,
  options?: Partial<postgres.Options<Record<string, postgres.PostgresType>>>,
) {
  const client = postgres(connectionString, {
    ...SUPAVISOR_DEFAULT_OPTIONS,
    ...options,
    // Garante compatibilidade com Supavisor Transaction mode mesmo se opções parciais forem passadas.
    prepare: options?.prepare ?? false,
  });

  return drizzle(client, { schema });
}

export type SpotkeDb = ReturnType<typeof createDbClient>;
