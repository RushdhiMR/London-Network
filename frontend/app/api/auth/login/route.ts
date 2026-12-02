import { NextResponse } from 'next/server';
import { normalizeEmail, comparePassword, setAuthCookie } from '@/lib/auth';
import { DB } from '@/lib/db';
import { checkRateLimit, getClientIp, checkAccountLockout, recordFailedLogin, resetAccountLockout } from '@/lib/rateLimit';
import { readArticlesStore } from '@/lib/serverArticlesStore';
import { evaluateContributorAccountStatus } from '@/lib/userProfiles';

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`auth-login:${clientIp}`, 10, 15 * 60 * 1000);
    if (!rateCheck.allowed) {
      const waitMinutes = Math.ceil(rateCheck.resetInMs / 60000);
      return NextResponse.json(
        { error: `Too many login attempts from this network. Please wait ${waitMinutes} minute(s) before trying again.` },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const normalized = normalizeEmail(email);
    const cleanPassword = password.trim();

    // Check account-level lockout (5 consecutive failed attempts)
    const lockout = checkAccountLockout(normalized);
    if (lockout.locked) {
      const remainingMins = Math.ceil(lockout.remainingLockoutSeconds / 60);
      return NextResponse.json(
        {
          error: `Account temporarily locked due to 5 consecutive failed login attempts. Please wait ${remainingMins} minute(s) before trying again.`,
          locked: true,
          remainingLockoutSeconds: lockout.remainingLockoutSeconds,
        },
        { status: 423 }
      );
    }

    // 1. Check if user was deleted/revoked by administrator in database
    const isDeleted = await DB.isEmailDeleted(normalized);
    if (isDeleted) {
      return NextResponse.json(
        { error: 'Access Denied: This account has been removed by the administrator. Access is disabled until re-added.' },
        { status: 403 }
      );
    }

    // 2. Query user directly from Database (Source of Truth)
    let user = await DB.getUserByEmail(normalized);

    if (user && user.password_hash) {
      const isValid = await comparePassword(cleanPassword, user.password_hash);

      if (isValid) {
        // Reset failed attempt counter on successful login
        resetAccountLockout(normalized);

        const articles = await readArticlesStore().catch(() => []);
        const quotaStatus = evaluateContributorAccountStatus(user, articles);
        if (quotaStatus.isContributor && quotaStatus.isOnHold && (user as any).accountStatus !== 'Hold') {
          try {
            await DB.updateUser(user.id, {
              accountStatus: 'Hold',
              holdReason: quotaStatus.holdReason,
              holdAt: new Date().toISOString(),
            }, user.email);
          } catch {}
        }

        const userPayload = {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          provider: user.provider,
          avatar: (user as any).avatar,
          bio: (user as any).bio,
          title: (user as any).title,
          writerType: quotaStatus.accountType,
          accountStatus: quotaStatus.accountStatus,
          holdReason: quotaStatus.holdReason,
          weeklySubmitted: quotaStatus.weeklySubmitted,
          weeklyRequired: quotaStatus.weeklyRequired,
          quote: (user as any).quote,
          yearsOfExperience: (user as any).yearsOfExperience ?? (user as any).years_of_experience,
          coverageAreas: (user as any).coverageAreas ?? (user as any).coverage_areas,
          expertise: (user as any).expertise,
          city: (user as any).city,
          country: (user as any).country,
          location: (user as any).location,
        };

        // Issue secure HTTP-Only session cookie and return token for tab session isolation
        const token = await setAuthCookie(userPayload);

        return NextResponse.json({
          success: true,
          message: 'Login successful',
          user: userPayload,
          token,
        });
      }
    }

    // Record failed attempt and compute remaining attempts
    const failedResult = recordFailedLogin(normalized);
    if (failedResult.locked) {
      return NextResponse.json(
        {
          error: `Account has been locked for 15 minutes due to 5 consecutive failed login attempts.`,
          locked: true,
          remainingLockoutSeconds: failedResult.remainingLockoutSeconds,
        },
        { status: 423 }
      );
    }

    const remainingMsg = failedResult.remainingAttempts > 0
      ? ` (${failedResult.remainingAttempts} attempt(s) remaining before temporary lockout)`
      : '';

    return NextResponse.json(
      { error: `Invalid email or password.${remainingMsg}` },
      { status: 401 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
