import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { User } from '../types';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

if (!supabaseUrl || !supabaseKey) {
  console.warn('VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diisi pada environment.');
}

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseKey || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

export const DOCUMENTS_BUCKET = 'documents';

/**
 * Mengambil baris profil aplikasi (`public.users`) milik pengguna yang sedang login.
 */
export async function fetchCurrentAppUser(): Promise<User | null> {
  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !authUser) {
    return null;
  }

  const { data, error } = await supabase
    .from('users')
    .select('id, full_name, email, role, avatar_url, auth_provider')
    .eq('auth_user_id', authUser.id)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as User;
}

/**
 * Mengambil ID numerik (`public.users.id`) pengguna saat ini, atau melempar error jika belum masuk.
 */
export async function requireAppUser(): Promise<User> {
  const user = await fetchCurrentAppUser();
  if (!user) {
    throw new Error('Sesi tidak aktif. Silakan masuk terlebih dahulu.');
  }
  return user;
}

/**
 * Memanggil Supabase Edge Function dengan pesan error yang ramah.
 */
export async function invokeEdgeFunction<T = any>(
  functionName: string,
  body?: Record<string, unknown>
): Promise<T> {
  const { data, error } = await supabase.functions.invoke(functionName, {
    body: body ?? {},
  });

  if (error) {
    let msg = error.message || `Gagal memanggil fungsi ${functionName}.`;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const parsed = await ctx.json();
        if (parsed?.message) msg = parsed.message;
      }
    } catch {
      // Abaikan jika body error bukan JSON
    }
    throw new Error(msg);
  }

  if (data && typeof data === 'object' && 'success' in data && data.success === false) {
    throw new Error((data as { message?: string }).message || `Permintaan ke ${functionName} gagal.`);
  }

  return data as T;
}
