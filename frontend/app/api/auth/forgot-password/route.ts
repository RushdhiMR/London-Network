import { NextResponse } from 'next/server';
import { normalizeEmail } from '@/lib/auth';
import { sendPasswordResetEmail } from '@/lib/email';
import { DB } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import crypto from 'crypto';

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const ipCheck = checkRateLimit(`forgot-password-ip:${clientIp}`, 5, 15 * 60 * 1000);
    if (!ipCheck.allowed) {
      const waitMinutes = Math.ceil(ipCheck.resetInMs / 60000);
      return NextResponse.json(
        { error: `Too many password reset requests. Please wait ${waitMinutes} minute(s) before trying again.` },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { email } = body;

    if (!email || !email.trim()) {
      return NextResponse.json(
        { error: 'Email address is required' },
        { status: 400 }
      );
    }

    const normalized = normalizeEmail(email);

    // Email-based rate limit
    const emailCheck = checkRateLimit(`forgot-password-email:${normalized}`, 3, 15 * 60 * 1000);
    if (!emailCheck.allowed) {
      // Return same generic message even when rate limited to prevent enumeration
      return NextResponse.json({
        success: true,
        message: 'If an account with that email exists, password reset instructions have been sent.',
      });
    }

    try {
      const existingUser = await DB.getUserByEmail(normalized);
      if (existingUser) {
        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

        // Update in MySQL / JSON DB
        try {
          const pool = (await import('@/lib/db')).getDbPool();
          await pool.query('UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE id = ?', [token, expiresAt, existingUser.id]);
        } catch (dbErr) {}

        await DB.updateUser(existingUser.id, {
          reset_token: token,
          reset_token_expires: expiresAt.toISOString(),
        });

        const host = request.headers.get('host') || 'localhost:3000';
        const protocol = host.includes('localhost') ? 'http' : 'https';
        const origin = process.env.FRONTEND_URL || `${protocol}://${host}`;
        const resetUrl = `${origin}/reset-password?token=${token}`;

        await sendPasswordResetEmail(normalized, resetUrl);
      } else {
        // Mitigation against timing attacks: simulate DB and crypto computation delay
        await new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 100));
      }
    } catch (e) {
      console.warn('Password reset email trigger skipped:', e);
    }

    return NextResponse.json({
      success: true,
      message: 'If an account with that email exists, password reset instructions have been sent.',
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

