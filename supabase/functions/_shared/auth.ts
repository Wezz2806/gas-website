import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface AppUserContext {
  id: number;
  auth_user_id: string;
  email: string;
  role: "student" | "admin";
  full_name: string;
}

export function getAdminClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY tidak tersedia.");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function requireAuthenticatedUser(req: Request): Promise<{
  caller: AppUserContext;
  adminClient: SupabaseClient;
}> {
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    throw Object.assign(new Error("Token autentikasi tidak ditemukan."), { status: 401 });
  }

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey =
    Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
    "";

  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const {
    data: { user },
    error: authErr,
  } = await userClient.auth.getUser(token);

  if (authErr || !user) {
    throw Object.assign(new Error("Sesi tidak valid atau sudah berakhir."), { status: 401 });
  }

  const adminClient = getAdminClient();
  const { data: appUser, error: dbErr } = await adminClient
    .from("users")
    .select("id, auth_user_id, email, role, full_name")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (dbErr || !appUser) {
    throw Object.assign(new Error("Profil pengguna tidak ditemukan."), { status: 403 });
  }

  return {
    caller: appUser as AppUserContext,
    adminClient,
  };
}
