export type AccountRole = 'super-admin' | 'admin';

export interface Account {
  id: string;
  name: string;
  role: AccountRole;
  username: string;
}

export interface ManagedAccount extends Account {
  locked: boolean;
}

export function isAdmin(account: Account | null): boolean {
  return account?.role === 'admin' || account?.role === 'super-admin';
}
