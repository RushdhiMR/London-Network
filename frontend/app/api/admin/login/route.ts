import { NextResponse } from 'next/server';
import { sendSignInNotificationEmail } from '@/lib/email';
import { setAuthCookie } from '@/lib/auth';
import { checkRateLimit, getClientIp, checkAccountLockout, recordFailedLogin, resetAccountLockout } from '@/lib/rateLimit';

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`admin-login:${clientIp}`, 5, 15 * 60 * 1000);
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
        { error: 'Admin email and passcode are required' },
        { status: 400 }
      );
    }

    const normalized = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    // Check account lockout
    const lockout = checkAccountLockout(normalized);
    if (lockout.locked) {
      const remainingMins = Math.ceil(lockout.remainingLockoutSeconds / 60);
      return NextResponse.json(
        {
          error: `Administrator account temporarily locked due to 5 consecutive failed login attempts. Please wait ${remainingMins} minute(s).`,
          locked: true,
          remainingLockoutSeconds: lockout.remainingLockoutSeconds,
        },
        { status: 423 }
      );
    }

    // Query user directly from DB
    const { DB } = await import('@/lib/db');
    const { comparePassword } = await import('@/lib/auth');
    let user = await DB.getUserByEmail(normalized);

    if (user && user.role === 'admin' && user.password_hash) {
      const isValid = await comparePassword(cleanPassword, user.password_hash);
      if (isValid) {
        resetAccountLockout(normalized);
        const adminName = user.name || 'Administrator';
        
        try {
          await sendSignInNotificationEmail(user.email, adminName);
        } catch (e) {
          console.warn('Admin notification email skipped:', e);
        }

        const userPayload = {
          id: user.id,
          name: adminName,
          email: user.email,
          role: 'admin' as const,
          provider: user.provider || 'local',
        };

        await setAuthCookie(userPayload);

        return NextResponse.json({
          success: true,
          message: 'Admin authentication successful',
          user: userPayload,
        });
      }
    }

    const failedResult = recordFailedLogin(normalized);
    if (failedResult.locked) {
      return NextResponse.json(
        {
          error: `Administrator account has been locked for 15 minutes due to 5 consecutive failed login attempts.`,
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
      { error: `Invalid admin credentials.${remainingMsg}` },
      { status: 401 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

