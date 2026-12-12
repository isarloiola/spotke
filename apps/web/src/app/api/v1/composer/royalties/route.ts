import { handleApiError, jsonOk } from '@/lib/http';
import { getRoyaltiesLedgerService } from '@/lib/royalties-service';

const DEMO_COMPOSER_PROFILE_ID = '11111111-1111-4111-8111-111111111111';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const profileId = url.searchParams.get('profileId') ?? DEMO_COMPOSER_PROFILE_ID;
    const service = getRoyaltiesLedgerService();
    return jsonOk(service.getComposerDashboard(profileId));
  } catch (err) {
    return handleApiError(err);
  }
}
