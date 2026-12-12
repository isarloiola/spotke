import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  authLoginInputSchema,
  authRegisterInputSchema,
  type AuthLoginInput,
  type AuthRegisterInput,
} from '@spotke/shared';
import { DomainError } from './bar-service';

export const USER_SESSION_COOKIE_NAME = 'spotke_user_session';

export interface UserAccountRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

function getUserSessionSecret(): string {
  return (
    process.env.USER_SESSION_SECRET ??
    process.env.GUEST_SESSION_SECRET ??
    'spotke-dev-user-session-secret-not-for-prod'
  );
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

function signUserId(userId: string): string {
  return createHmac('sha256', getUserSessionSecret()).update(userId).digest('base64url');
}

function toPublicUser(record: UserAccountRecord): PublicUser {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    createdAt: record.createdAt,
  };
}

export class UserAuthService {
  private readonly usersById = new Map<string, UserAccountRecord>();
  private readonly userIdsByEmail = new Map<string, string>();

  constructor() {
    this.seedDemoUser();
  }

  private seedDemoUser(): void {
    const email = 'demo@spotke.com.br';
    const user: UserAccountRecord = {
      id: '77777777-7777-4777-8777-777777777701',
      name: 'Visitante Demo',
      email,
      passwordHash: hashPassword('123456'),
      createdAt: new Date().toISOString(),
    };
    this.usersById.set(user.id, user);
    this.userIdsByEmail.set(email, user.id);
  }

  register(input: AuthRegisterInput): PublicUser {
    const parsed = authRegisterInputSchema.parse(input);
    const email = normalizeEmail(parsed.email);

    if (this.userIdsByEmail.has(email)) {
      throw new DomainError(
        'Já existe uma conta cadastrada com este e-mail.',
        409,
        'EMAIL_ALREADY_REGISTERED',
      );
    }

    const user: UserAccountRecord = {
      id: randomUUID(),
      name: parsed.name.trim(),
      email,
      passwordHash: hashPassword(parsed.password),
      createdAt: new Date().toISOString(),
    };

    this.usersById.set(user.id, user);
    this.userIdsByEmail.set(email, user.id);

    return toPublicUser(user);
  }

  login(input: AuthLoginInput): PublicUser {
    const parsed = authLoginInputSchema.parse(input);
    const email = normalizeEmail(parsed.email);
    const userId = this.userIdsByEmail.get(email);
    const record = userId ? this.usersById.get(userId) : undefined;

    if (!record || !verifyPassword(parsed.password, record.passwordHash)) {
      throw new DomainError('E-mail ou senha incorretos.', 401, 'INVALID_CREDENTIALS');
    }

    return toPublicUser(record);
  }

  getUserById(userId: string): PublicUser | null {
    const record = this.usersById.get(userId);
    return record ? toPublicUser(record) : null;
  }

  createSessionToken(userId: string): string {
    return `${userId}.${signUserId(userId)}`;
  }

  verifySessionToken(token: string | undefined): string | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [userId, sig] = parts;
    if (!userId || !sig) return null;

    const expectedSig = signUserId(userId);
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

    return userId;
  }
}

const globalForAuth = globalThis as unknown as {
  __spotkeUserAuthService?: UserAuthService;
};

export function getUserAuthService(): UserAuthService {
  if (!globalForAuth.__spotkeUserAuthService) {
    globalForAuth.__spotkeUserAuthService = new UserAuthService();
  }
  return globalForAuth.__spotkeUserAuthService;
}
