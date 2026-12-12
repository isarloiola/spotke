import { randomUUID, timingSafeEqual } from 'node:crypto';

export interface AsaasPixTransferInput {
  valueReais: number;
  pixAddressKey: string;
  description: string;
}

export interface AsaasPixTransferResult {
  transferId: string;
  status: 'PENDING' | 'DONE' | 'FAILED';
  mode: 'asaas-api' | 'sandbox-simulator';
}

export interface AsaasSubscriptionInput {
  customerId: string;
  valueReais: number;
  description: string;
  externalReference: string;
}

export interface AsaasSubscriptionResult {
  subscriptionId: string;
  status: 'ACTIVE';
  mode: 'asaas-api' | 'sandbox-simulator';
}

export function getAsaasWebhookToken(): string {
  return process.env.ASAAS_WEBHOOK_TOKEN ?? 'spotke-asaas-dev-webhook-token';
}

export function verifyAsaasWebhookToken(
  headerToken: string | null,
  expectedToken: string = getAsaasWebhookToken(),
): boolean {
  if (!headerToken || !expectedToken) return false;
  const a = Buffer.from(headerToken.trim(), 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Cliente para a API v3 do Asaas (assinaturas B2B e repasses via Pix).
 * Quando `ASAAS_API_KEY` nao esta configurada, opera com simulador sandbox deterministico.
 */
export class AsaasClient {
  private readonly apiUrl: string;
  private readonly apiKey: string | undefined;

  constructor(options?: { apiUrl?: string; apiKey?: string }) {
    this.apiUrl = (
      options?.apiUrl ??
      process.env.ASAAS_API_URL ??
      'https://sandbox.asaas.com/api/v3'
    ).replace(/\/+$/, '');
    this.apiKey = options?.apiKey ?? process.env.ASAAS_API_KEY;
  }

  async createBarSubscription(input: AsaasSubscriptionInput): Promise<AsaasSubscriptionResult> {
    if (!this.apiKey) {
      return {
        subscriptionId: `sub_sim_${randomUUID().slice(0, 8)}`,
        status: 'ACTIVE',
        mode: 'sandbox-simulator',
      };
    }

    const res = await fetch(`${this.apiUrl}/subscriptions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: this.apiKey,
      },
      body: JSON.stringify({
        customer: input.customerId,
        billingType: 'UNDEFINED',
        value: input.valueReais,
        cycle: 'MONTHLY',
        description: input.description,
        externalReference: input.externalReference,
      }),
    });

    if (!res.ok) {
      throw new Error(`Erro ao criar assinatura Asaas (${res.status})`);
    }
    const data = (await res.json()) as { id: string };
    return {
      subscriptionId: data.id,
      status: 'ACTIVE',
      mode: 'asaas-api',
    };
  }

  async createPixTransfer(input: AsaasPixTransferInput): Promise<AsaasPixTransferResult> {
    if (!this.apiKey) {
      return {
        transferId: `tr_sim_${randomUUID().slice(0, 8)}`,
        status: 'PENDING',
        mode: 'sandbox-simulator',
      };
    }

    const res = await fetch(`${this.apiUrl}/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: this.apiKey,
      },
      body: JSON.stringify({
        value: input.valueReais,
        pixAddressKey: input.pixAddressKey,
        description: input.description,
      }),
    });

    if (!res.ok) {
      throw new Error(`Erro ao solicitar transferência Pix no Asaas (${res.status})`);
    }
    const data = (await res.json()) as { id: string; status?: 'PENDING' | 'DONE' | 'FAILED' };
    return {
      transferId: data.id,
      status: data.status ?? 'PENDING',
      mode: 'asaas-api',
    };
  }
}
