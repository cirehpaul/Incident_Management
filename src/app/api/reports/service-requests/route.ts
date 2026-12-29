import { NextResponse } from 'next/server';
import { readPublishedServiceRequests } from '@/lib/server/service-request-reports';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await readPublishedServiceRequests(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load published Service Request reports.' }, { status: 500 });
  }
}
