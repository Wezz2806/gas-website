import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { requireAuthenticatedUser } from "../_shared/auth.ts";
import { destroyCloudinaryAsset, getCloudinaryCreds } from "../_shared/cloudinary.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ success: false, message: "Metode harus POST." }, 405);
  }

  try {
    const { caller, adminClient } = await requireAuthenticatedUser(req);
    if (caller.role !== "admin") {
      return jsonResponse({ success: false, message: "Akses ditolak. Khusus administrator." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const targetUserId = Number(body.userId ?? body.user_id ?? 0);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return jsonResponse({ success: false, message: "ID Pengguna wajib disertakan." }, 400);
    }
    if (targetUserId === caller.id) {
      return jsonResponse({ success: false, message: "Anda tidak dapat menghapus akun Administrator Anda sendiri." }, 400);
    }

    const { data: targetUser, error: fetchErr } = await adminClient
      .from("users")
      .select("id, auth_user_id, email, role, avatar_public_id")
      .eq("id", targetUserId)
      .maybeSingle();

    if (fetchErr || !targetUser) {
      return jsonResponse({ success: false, message: "Pengguna tidak ditemukan." }, 404);
    }

    // Best-effort cleanup file media milik user di Cloudinary & Supabase Storage
    const [{ data: videos }, { data: lkmSubs }, { data: assignSubs }] = await Promise.all([
      adminClient.from("eco_creation_videos").select("storage_public_id").eq("student_id", targetUserId),
      adminClient.from("student_submissions").select("storage_path").eq("student_id", targetUserId),
      adminClient.from("assignment_submissions").select("storage_path").eq("student_id", targetUserId),
    ]);

    try {
      const creds = getCloudinaryCreds();
      if (targetUser.avatar_public_id) {
        await destroyCloudinaryAsset(targetUser.avatar_public_id, "image", creds).catch(() => null);
      }
      for (const v of videos ?? []) {
        if (v.storage_public_id) {
          await destroyCloudinaryAsset(v.storage_public_id, "video", creds).catch(() => null);
        }
      }
    } catch {
      // Abaikan jika Cloudinary belum dikonfigurasi saat menghapus akun uji
    }

    const storagePaths = [
      ...(lkmSubs ?? []).map((s) => s.storage_path).filter(Boolean),
      ...(assignSubs ?? []).map((s) => s.storage_path).filter(Boolean),
    ] as string[];
    if (storagePaths.length > 0) {
      await adminClient.storage.from("documents").remove(storagePaths).catch(() => null);
    }

    // Hapus data relasional tanpa FK cascade terlebih dahulu
    await Promise.all([
      adminClient.from("room_members").delete().eq("user_id", targetUserId),
      adminClient.from("room_attendance_records").delete().eq("student_id", targetUserId),
      adminClient.from("assignment_submissions").delete().eq("student_id", targetUserId),
      adminClient.from("assignment_comments").delete().eq("user_id", targetUserId),
    ]);

    const { error: delErr } = await adminClient.from("users").delete().eq("id", targetUserId);
    if (delErr) {
      return jsonResponse({ success: false, message: "Gagal menghapus data pengguna dari database." }, 500);
    }

    if (targetUser.auth_user_id) {
      await adminClient.auth.admin.deleteUser(targetUser.auth_user_id).catch(() => null);
    }

    await adminClient.from("admin_audit_logs").insert({
      admin_id: caller.id,
      action: "delete_user",
      target_type: "user",
      target_id: String(targetUserId),
      details_json: JSON.stringify({ deleted_email: targetUser.email, deleted_role: targetUser.role }),
    });

    return jsonResponse({ success: true, message: "Pengguna berhasil dihapus." });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Terjadi kesalahan saat menghapus pengguna.";
    return jsonResponse({ success: false, message }, status);
  }
});
