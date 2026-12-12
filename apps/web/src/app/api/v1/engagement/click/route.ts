import { cookies } from 'next/headers';
import { engagementClickInputSchema } from '@spotke/shared';
import { getBarOperationsService } from '@/lib/bar-service';
import {
  GUEST_SESSION_COOKIE_NAME,
  verifySignedGuestToken,
} from '@/lib/guest-session';
import { handleApiError, jsonCreated } from '@/lib/http';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = engagementClickInputSchema.parse(body);

    const cookieStore = await cookies();
    const guestId =
      verifySignedGuestToken(cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value) ?? 'anonymous';

    const service = getBarOperationsService();
    const record = service.recordEngagementClick(
      input.barId,
      input.trackId,
      input.targetPlatform,
      guestId,
    );
    return jsonCreated({ event: record });
  } catch (err) {
    return handleApiError(err);
  }
}
