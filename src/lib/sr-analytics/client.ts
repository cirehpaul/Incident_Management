import { appPath } from '@/lib/app-path';

export async function serviceRequestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(appPath(path), { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error || 'Could not load Service Request data.');
  return data as T;
}
