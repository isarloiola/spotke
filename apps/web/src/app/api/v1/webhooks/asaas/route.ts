import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAsaasWebhookToken } from '@/lib/asaas-client';
import { handleApiError, jsonOk } from '@/lib/http';
import { getRoyaltiesLedgerService } from '@/lib/royalties-service';

const asaasWebhookSchema = z.object({
  id: z.string().min(1),
  event: z.enum([
    'PAYMENT_RECEIVED',
    'PAYMENT_CONFIRMED',
    'PAYMENT_OVERDUE',
    'SUBSCRIPTION_DELETED',
    'TRANSFER_DONE',
    'TRANSFER_FAILED',
    'TRANSFER_CANCELLED',
  ]),
  subscription: z
    .object({
      id: z.string().optional(),
      externalReference: z.string().optional(),
    })
    .optional(),
  payment: z
    .object({
      subscription: z.string().optional(),
      externalReference: z.string().optional(),
    })
    .optional(),
  transfer: z
    .object({
      id: z.string().min(1),
      status: z.string().optional(),
    })
    .optional(),
});

export async function POST(request: Request) {
  try {
    const token = request.headers.get('asaas-access-token');
    if (!verifyAsaasWebhookToken(token)) {
      return NextResponse.json(
        { error: { code: 'INVALID_ASAAS_TOKEN', message: 'Token Asaas inválido.' } },
        { status: 401 },
      );
    }

    const body = await request.json();
    const event = asaasWebhookSchema.parse(body);
    const service = getRoyaltiesLedgerService();
    const result = service.handleAsaasWebhook(event);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
