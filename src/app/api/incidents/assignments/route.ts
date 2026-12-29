import { NextResponse } from 'next/server';
import { getAdminSession, requireAdmin } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';

import {
  getStoredAssignments,
  saveAssignment,
  saveAssignmentsBulk,
  StoredIncidentAssignment,
} from '@/lib/server/storage';

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  try {
    const assignments = await getStoredAssignments();
    return NextResponse.json({
      success: true,
      assignments,
      total: Object.keys(assignments).length,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to retrieve assignments',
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

    if (Array.isArray(body)) {
      const validItems: StoredIncidentAssignment[] = [];

      for (const item of body) {
        const requestId = String(item?.requestId ?? '').trim();
        if (!requestId || requestId.length > 300) continue;

        const dept = item.department || 'Not Assigned';
        const team = item.responsibleOrDependency;

        validItems.push({
          requestId,
          department: String(dept).trim(),
          responsibleOrDependency: String(team || '').trim(),
          recentUpdate: item.recentUpdate !== undefined ? String(item.recentUpdate).trim() : undefined,
          updatedAt: new Date().toISOString(),
          updatedBy: String(item.updatedBy || 'User').trim(),
        });
      }

      const saved = await saveAssignmentsBulk(validItems);
      if (saved.length) await recordAudit(await getAdminSession(), 'incident.updated', { type: 'incident', count: saved.length });
      return NextResponse.json({
        success: true,
        savedCount: saved.length,
        savedAssignments: saved,
      });
    }

    const { department, responsibleOrDependency, recentUpdate, updatedBy } = body ?? {};
    const requestId = String(body?.requestId ?? '').trim();
    if (!requestId || requestId.length > 300) {
      return NextResponse.json(
        { success: false, error: 'Request ID must contain 1 to 300 characters.' },
        { status: 400 }
      );
    }

    const dept = department || 'Not Assigned';

    const saved = await saveAssignment({
      requestId,
      department: String(dept).trim(),
      responsibleOrDependency: String(responsibleOrDependency || '').trim(),
      recentUpdate: recentUpdate !== undefined ? String(recentUpdate).trim() : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: String(updatedBy || 'User').trim(),
    });
    await recordAudit(await getAdminSession(), 'incident.updated', { type: 'incident', id: saved.requestId });

    return NextResponse.json({
      success: true,
      message: 'Assignment saved successfully',
      assignment: saved,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to save incident assignment',
      },
      { status: 500 }
    );
  }
}
