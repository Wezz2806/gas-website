export interface CloudinaryCreds {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function getCloudinaryCreds(): CloudinaryCreds {
  const cloudName = (Deno.env.get("CLOUDINARY_CLOUD_NAME") ?? "").trim();
  const apiKey = (Deno.env.get("CLOUDINARY_API_KEY") ?? "").trim();
  const apiSecret = (Deno.env.get("CLOUDINARY_API_SECRET") ?? "").trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw Object.assign(
      new Error("Kredensial Cloudinary belum dikonfigurasi di Supabase Edge Function Secrets."),
      { status: 503 }
    );
  }
  return { cloudName, apiKey, apiSecret };
}

export async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function signCloudinaryParams(
  params: Record<string, string | number>,
  apiSecret: string
): Promise<string> {
  const sortedKeys = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && String(params[k]) !== "")
    .sort();
  const toSign = sortedKeys.map((k) => `${k}=${params[k]}`).join("&") + apiSecret;
  return await sha1Hex(toSign);
}

export async function destroyCloudinaryAsset(
  publicId: string,
  resourceType: "video" | "image" | "raw",
  creds: CloudinaryCreds
): Promise<{ result?: string }> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signParams: Record<string, string | number> = {
    invalidate: "true",
    public_id: publicId,
    timestamp,
  };
  const signature = await signCloudinaryParams(signParams, creds.apiSecret);

  const form = new FormData();
  form.append("public_id", publicId);
  form.append("timestamp", String(timestamp));
  form.append("invalidate", "true");
  form.append("api_key", creds.apiKey);
  form.append("signature", signature);

  const resp = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/${resourceType}/destroy`,
    { method: "POST", body: form }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Cloudinary destroy failed (${resp.status})`);
  }
  return data;
}
