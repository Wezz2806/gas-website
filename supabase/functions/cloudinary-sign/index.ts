import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { requireAuthenticatedUser } from "../_shared/auth.ts";
import { getCloudinaryCreds, signCloudinaryParams } from "../_shared/cloudinary.ts";

interface PurposePolicy {
  resourceType: "video" | "image";
  folder: string;
  maxBytes: number;
  allowedExts: string[];
  adminOnly: boolean;
}

const POLICIES: Record<string, PurposePolicy> = {
  video: {
    resourceType: "video",
    folder: "gas/videos",
    maxBytes: 50 * 1024 * 1024,
    allowedExts: ["mp4", "mov", "avi", "mkv", "webm"],
    adminOnly: false,
  },
  avatar: {
    resourceType: "image",
    folder: "gas/avatars",
    maxBytes: 2 * 1024 * 1024,
    allowedExts: ["jpg", "jpeg", "png", "webp"],
    adminOnly: false,
  },
  image: {
    resourceType: "image",
    folder: "gas/images",
    maxBytes: 5 * 1024 * 1024,
    allowedExts: ["jpg", "jpeg", "png", "webp"],
    adminOnly: true,
  },
  test: {
    resourceType: "image",
    folder: "gas/test",
    maxBytes: 5 * 1024 * 1024,
    allowedExts: ["jpg", "jpeg", "png", "webp"],
    adminOnly: true,
  },
  attachment: {
    resourceType: "image",
    folder: "gas/attachments",
    maxBytes: 10 * 1024 * 1024,
    allowedExts: ["jpg", "jpeg", "png", "webp"],
    adminOnly: true,
  },
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ success: false, message: "Metode harus POST." }, 405);
  }

  try {
    const { caller } = await requireAuthenticatedUser(req);
    const body = await req.json().catch(() => ({}));
    const purpose = String(body.purpose ?? "").trim();
    const filename = String(body.filename ?? "").trim();
    const fileSize = Number(body.fileSize ?? 0);

    const policy = POLICIES[purpose];
    if (!policy) {
      return jsonResponse({ success: false, message: "Tujuan unggahan tidak valid." }, 400);
    }
    if (policy.adminOnly && caller.role !== "admin") {
      return jsonResponse({ success: false, message: "Hanya admin yang diizinkan mengunggah tipe berkas ini." }, 403);
    }

    const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
    if (!policy.allowedExts.includes(ext)) {
      return jsonResponse(
        {
          success: false,
          message: `Format file tidak diizinkan (${ext || "tanpa ekstensi"}). Diizinkan: ${policy.allowedExts.join(", ")}.`,
        },
        400
      );
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > policy.maxBytes) {
      const limitMb = Math.round(policy.maxBytes / (1024 * 1024));
      return jsonResponse(
        { success: false, message: `Ukuran file tidak valid atau melebihi batas ${limitMb} MB.` },
        400
      );
    }

    const creds = getCloudinaryCreds();
    const timestamp = Math.floor(Date.now() / 1000);
    const rand = crypto.randomUUID().slice(0, 8);
    const publicId = `${purpose}_${caller.id}_${timestamp}_${rand}`;

    const signParams: Record<string, string | number> = {
      folder: policy.folder,
      public_id: publicId,
      timestamp,
    };
    const signature = await signCloudinaryParams(signParams, creds.apiSecret);

    return jsonResponse({
      success: true,
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      timestamp,
      signature,
      folder: policy.folder,
      public_id: publicId,
      resource_type: policy.resourceType,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Gagal membuat tanda tangan unggahan.";
    return jsonResponse({ success: false, message }, status);
  }
});
