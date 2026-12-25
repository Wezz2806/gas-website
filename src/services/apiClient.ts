import { supabase } from '../lib/supabase';

/**
 * Legacy compatibility helpers kept minimal while all endpoints run on Supabase.
 */
export async function getAuthToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export function setAuthToken(_token: string): void {
  // Handled automatically by Supabase Auth session persistence.
}

export function removeAuthToken(): void {
  // Handled by supabase.auth.signOut().
}

export function setupFetchInterceptor(): void {
  // No-op: legacy PHP endpoints have been replaced by Supabase SDK calls.
}
