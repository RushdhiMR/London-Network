import { NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/auth';
import { DB } from '@/lib/db';
import { readArticlesStore } from '@/lib/serverArticlesStore';
import { evaluateContributorAccountStatus } from '@/lib/userProfiles';

export async function GET(request: Request) {
  try {
    // Tab-isolated authentication: require tab session token from headers.
    // We intentionally DO NOT fall back to shared domain cookies here because
    // browser cookies are shared across all tabs, which causes signed-out tabs
    // to automatically inherit another tab's login state on refresh.
    const authHeader = request.headers.get('authorization') || request.headers.get('x-tab-session');
    let token: string | null = null;
    if (authHeader) {
      token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
    }

    if (!token) {
      return NextResponse.json(
        { authenticated: false, user: null },
        { status: 401 }
      );
    }

    const decoded = verifyAuthToken(token);
    if (!decoded || !decoded.id) {
      return NextResponse.json(
        { authenticated: false, user: null },
        { status: 401 }
      );
    }

    // Retrieve fresh user details directly from Database
    const freshUser = (await DB.getUserById(decoded.id)) || (await DB.getUserByEmail(decoded.email));
    if (!freshUser) {
      return NextResponse.json(
        { authenticated: false, user: null },
        { status: 401 }
      );
    }

    const articles = await readArticlesStore().catch(() => []);
    const quotaStatus = evaluateContributorAccountStatus(freshUser, articles);

    // Automatically persist Hold status if contributor missed weekly 5-article requirement
    if (quotaStatus.isContributor && quotaStatus.isOnHold && (freshUser as any).accountStatus !== 'Hold') {
      try {
        await DB.updateUser(freshUser.id, {
          accountStatus: 'Hold',
          holdReason: quotaStatus.holdReason,
          holdAt: new Date().toISOString(),
        }, freshUser.email);
      } catch {}
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: freshUser.id,
        name: freshUser.name,
        email: freshUser.email,
        role: freshUser.role,
        provider: freshUser.provider,
        avatar: (freshUser as any).avatar || null,
        bio: (freshUser as any).bio || null,
        writerType: quotaStatus.accountType,
        accountStatus: quotaStatus.accountStatus,
        holdReason: quotaStatus.holdReason,
        weeklySubmitted: quotaStatus.weeklySubmitted,
        weeklyRequired: quotaStatus.weeklyRequired,
        holdReleasedAt: (freshUser as any).holdReleasedAt || null,
        contributorSince: (freshUser as any).contributorSince || null,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { authenticated: false, user: null, error: error.message },
      { status: 500 }
    );
  }
}
