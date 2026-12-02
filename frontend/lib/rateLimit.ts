interface RateLimitRecord {
  count: number;
  resetAt: number;
}

const rateLimitMap = new Map<string, RateLimitRecord>();

// Clean up expired entries every 2 minutes
if (typeof setInterval !== 'undefined') {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of rateLimitMap.entries()) {
      if (now > record.resetAt) {
        rateLimitMap.delete(key);
      }
    }
  }, 120000);
  if (timer.unref) timer.unref();
}

/**
 * Checks if a given identifier exceeds rate limit.
 * @param identifier Unique key (e.g., IP address + action)
 * @param maxAttempts Maximum allowed requests in window
 * @param windowMs Time window in milliseconds (default: 15 minutes)
 */
export function checkRateLimit(
  identifier: string,
  maxAttempts: number = 5,
  windowMs: number = 15 * 60 * 1000
): { allowed: boolean; remaining: number; resetInMs: number } {
  const now = Date.now();
  const existing = rateLimitMap.get(identifier);

  if (!existing || now > existing.resetAt) {
    rateLimitMap.set(identifier, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxAttempts - 1, resetInMs: windowMs };
  }

  if (existing.count >= maxAttempts) {
    return {
      allowed: false,
      remaining: 0,
      resetInMs: Math.max(0, existing.resetAt - now)
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: maxAttempts - existing.count,
    resetInMs: Math.max(0, existing.resetAt - now)
  };
}

/**
 * Extracts client IP from standard request headers.
 */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return '127.0.0.1';
}

interface AccountLockoutRecord {
  attempts: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

const accountLockoutMap = new Map<string, AccountLockoutRecord>();
export const MAX_CONSECUTIVE_FAILED_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Checks whether an account is temporarily locked due to consecutive failed attempts.
 */
export function checkAccountLockout(email: string): {
  locked: boolean;
  remainingLockoutSeconds: number;
  attempts: number;
} {
  const norm = (email || '').trim().toLowerCase();
  if (!norm) return { locked: false, remainingLockoutSeconds: 0, attempts: 0 };

  const record = accountLockoutMap.get(norm);
  if (!record) return { locked: false, remainingLockoutSeconds: 0, attempts: 0 };

  const now = Date.now();
  if (record.lockedUntil > now) {
    const remainingSec = Math.ceil((record.lockedUntil - now) / 1000);
    return {
      locked: true,
      remainingLockoutSeconds: remainingSec,
      attempts: record.attempts,
    };
  }

  // If lockout expired, clear record
  if (record.lockedUntil > 0 && now >= record.lockedUntil) {
    accountLockoutMap.delete(norm);
    return { locked: false, remainingLockoutSeconds: 0, attempts: 0 };
  }

  return { locked: false, remainingLockoutSeconds: 0, attempts: record.attempts };
}

/**
 * Records a failed login attempt for an account. Triggers temporary lockout if threshold reached.
 */
export function recordFailedLogin(email: string): {
  locked: boolean;
  remainingAttempts: number;
  remainingLockoutSeconds: number;
} {
  const norm = (email || '').trim().toLowerCase();
  if (!norm) return { locked: false, remainingAttempts: MAX_CONSECUTIVE_FAILED_ATTEMPTS, remainingLockoutSeconds: 0 };

  const now = Date.now();
  const record = accountLockoutMap.get(norm) || { attempts: 0, lockedUntil: 0, lastAttemptAt: now };

  // Reset attempt counter if previous failed attempt was older than window
  if (now - record.lastAttemptAt > LOCKOUT_DURATION_MS && record.lockedUntil <= now) {
    record.attempts = 0;
  }

  record.attempts += 1;
  record.lastAttemptAt = now;

  if (record.attempts >= MAX_CONSECUTIVE_FAILED_ATTEMPTS) {
    record.lockedUntil = now + LOCKOUT_DURATION_MS;
    accountLockoutMap.set(norm, record);
    return {
      locked: true,
      remainingAttempts: 0,
      remainingLockoutSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
    };
  }

  accountLockoutMap.set(norm, record);
  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_CONSECUTIVE_FAILED_ATTEMPTS - record.attempts),
    remainingLockoutSeconds: 0,
  };
}

/**
 * Resets account failed login attempts after successful authentication.
 */
export function resetAccountLockout(email: string): void {
  const norm = (email || '').trim().toLowerCase();
  if (norm) {
    accountLockoutMap.delete(norm);
  }
}

