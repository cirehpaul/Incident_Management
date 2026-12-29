import { NextResponse } from 'next/server';
import { getAdminSession, requireAdmin } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';

import { getDepartmentMappings, saveDepartmentMappings } from '@/lib/server/storage';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const mappings = await getDepartmentMappings();
    return NextResponse.json({
      success: true,
      mappings,
      departments: Object.keys(mappings),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to retrieve department mappings',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        !Object.entries(body).every(([department, teams]) => department.length <= 300 &&
          Array.isArray(teams) && teams.every(team => typeof team === 'string'))) {
      return NextResponse.json(
        { success: false, error: 'Invalid mappings payload' },
        { status: 400 }
      );
    }
    await saveDepartmentMappings(body);
    await recordAudit(await getAdminSession(), 'department.updated', { type: 'department', count: Object.keys(body).length });
    return NextResponse.json({
      success: true,
      message: 'Department mappings updated successfully',
      mappings: await getDepartmentMappings(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to save department mappings',
      },
      { status: 500 }
    );
  }
}
