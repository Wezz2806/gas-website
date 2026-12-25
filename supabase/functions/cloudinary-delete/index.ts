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
    const body = await req.json().catch(() => ({}));
    const publicId = String(body.public_id ?? "").trim();
    const resourceTypeRaw = String(body.resource_type ?? "video").trim();
    const resourceType =
      resourceTypeRaw === "image" || resourceTypeRaw === "raw" ? resourceTypeRaw : "video";

    if (!publicId) {
      return jsonResponse({ success: false, message: "public_id wajib diisi." }, 400);
    }

    if (caller.role !== "admin") {
      // Pastikan non-admin hanya boleh menghapus aset miliknya sendiri (avatar atau video miliknya)
      let allowed = false;

      const { data: ownAvatar } = await adminClient
        .from("users")
        .select("id")
        .eq("id", caller.id)
        .eq("avatar_public_id", publicId)
        .maybeSingle();
      if (ownAvatar) allowed = true;

      if (!allowed) {
        const { data: ownVideo } = await adminClient
          .from("eco_creation_videos")
          .select("id")
          .eq("student_id", caller.id)
          .eq("storage_public_id", publicId)
          .maybeSingle();
        if (ownVideo) allowed = true;
      }

      if (!allowed) {
        return jsonResponse({ success: false, message: "Anda tidak berhak menghapus aset ini." }, 403);
      }
    }

    const creds = getCloudinaryCreds();
    const res = await destroyCloudinaryAsset(publicId, resourceType, creds);
    return jsonResponse({ success: true, result: res.result ?? "ok" });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Gagal menghapus berkas di Cloudinary.";
    return jsonResponse({ success: false, message }, status);
  }
});
