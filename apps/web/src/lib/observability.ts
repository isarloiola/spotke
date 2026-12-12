const SENSITIVE_KEY_PATTERN =
  /(pix|cpf|cnpj|document|token|secret|password|authorization|apiKey|accessKey)/i;

export type LogLevel = 'info' | 'warn' | 'error';

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function formatStructuredLog(
  level: LogLevel,
  event: string,
  context: Record<string, unknown> = {},
  now: Date = new Date(),
): string {
  return JSON.stringify({
    ts: now.toISOString(),
    level,
    service: 'spotke-web',
    event,
    context: redactSensitiveData(context),
  });
}

export function logStructured(
  level: LogLevel,
  event: string,
  context: Record<string, unknown> = {},
): void {
  const line = formatStructuredLog(level, event, context);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else if (process.env.LOG_LEVEL !== 'silent') {
    console.info(line);
  }
}

export function captureException(
  err: unknown,
  context: Record<string, unknown> = {},
): void {
  const message = err instanceof Error ? err.message : String(err);
  logStructured('error', 'unhandled_exception', {
    ...context,
    errorMessage: message,
    sentryConfigured: Boolean(process.env.SENTRY_DSN),
  });
}

/**
 * Retorna true na janela crítica de operação dos bares brasileiros:
 * quinta-feira (4), sexta-feira (5) e sábado (6) entre 19:00 e 23:00 BRT (UTC-3).
 */
export function isCriticalBarWindowBrt(now: Date = new Date()): boolean {
  const brtTime = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const day = brtTime.getUTCDay(); // 0=Dom, 4=Qui, 5=Sex, 6=Sab
  const hour = brtTime.getUTCHours();
  const isPeakDay = day === 4 || day === 5 || day === 6;
  const isPeakHour = hour >= 19 && hour < 23;
  return isPeakDay && isPeakHour;
}

export interface DeviceHealthInput {
  id: string;
  barId: string;
  barName: string;
  name: string;
  lastHeartbeatAt: string | null;
  revokedAt: string | null;
}

export interface DeviceHealthAlert {
  deviceId: string;
  barId: string;
  barName: string;
  deviceName: string;
  severity: 'warning' | 'critical';
  minutesSinceLastHeartbeat: number | null;
  message: string;
}

export function evaluateBarDevicesHealth(
  devices: readonly DeviceHealthInput[],
  now: Date = new Date(),
  offlineThresholdSec = 180,
) {
  const criticalWindow = isCriticalBarWindowBrt(now);
  const alerts: DeviceHealthAlert[] = [];
  let onlineCount = 0;

  for (const device of devices) {
    if (device.revokedAt) continue;

    if (!device.lastHeartbeatAt) {
      alerts.push({
        deviceId: device.id,
        barId: device.barId,
        barName: device.barName,
        deviceName: device.name,
        severity: criticalWindow ? 'critical' : 'warning',
        minutesSinceLastHeartbeat: null,
        message: `Dispositivo "${device.name}" (${device.barName}) nunca enviou heartbeat.`,
      });
      continue;
    }

    const diffSec = (now.getTime() - Date.parse(device.lastHeartbeatAt)) / 1000;
    if (diffSec > offlineThresholdSec) {
      const mins = Math.round(diffSec / 60);
      alerts.push({
        deviceId: device.id,
        barId: device.barId,
        barName: device.barName,
        deviceName: device.name,
        severity: criticalWindow ? 'critical' : 'warning',
        minutesSinceLastHeartbeat: mins,
        message: `TV "${device.name}" (${device.barName}) sem heartbeat há ${mins} min.`,
      });
    } else {
      onlineCount++;
    }
  }

  return {
    status: alerts.some((a) => a.severity === 'critical')
      ? ('degraded' as const)
      : ('ok' as const),
    isCriticalBarWindow: criticalWindow,
    checkedAt: now.toISOString(),
    totalActiveDevices: devices.filter((d) => !d.revokedAt).length,
    onlineCount,
    alerts,
  };
}
