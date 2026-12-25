import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { requireAuthenticatedUser } from "../_shared/auth.ts";

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((x) => Number(x));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === "::" || norm === "::1") return true;
  if (norm.startsWith("fe80:") || norm.startsWith("fc") || norm.startsWith("fd")) return true;
  if (norm.startsWith("::ffff:")) {
    return isPrivateOrReservedIpv4(norm.slice(7));
  }
  return false;
}

function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

async function isSafePublicUrl(rawUrl: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }

  if (isIpLiteral(host)) {
    return host.includes(":") ? !isPrivateOrReservedIpv6(host) : !isPrivateOrReservedIpv4(host);
  }

  try {
    const [aRecords, aaaaRecords] = await Promise.all([
      Deno.resolveDns(host, "A").catch(() => [] as string[]),
      Deno.resolveDns(host, "AAAA").catch(() => [] as string[]),
    ]);
    const ips = [...aRecords, ...aaaaRecords];
    if (ips.length === 0) return false;
    for (const ip of ips) {
      if (ip.includes(":") ? isPrivateOrReservedIpv6(ip) : isPrivateOrReservedIpv4(ip)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchSafeHtml(
  initialUrl: string,
  timeoutMs = 8000,
  maxRedirects = 4
): Promise<{ html: string; status: number; finalUrl: string; blocked: boolean }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!(await isSafePublicUrl(currentUrl))) {
      return { html: "", status: 400, finalUrl: currentUrl, blocked: true };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get("location");
      if (!loc) break;
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    const buf = new Uint8Array(await resp.arrayBuffer());
    const sliced = buf.byteLength > 1048576 ? buf.slice(0, 1048576) : buf;
    const html = new TextDecoder("utf-8", { fatal: false }).decode(sliced);
    return { html, status: resp.status, finalUrl: currentUrl, blocked: false };
  }
  return { html: "", status: 502, finalUrl: currentUrl, blocked: false };
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

function extractMeta(html: string, attrName: "property" | "name", attrVal: string): string {
  const re1 = new RegExp(
    `<meta[^>]*${attrName}=["']${attrVal}["'][^>]*content=["']([^"']+)["']`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]*content=["']([^"']+)["'][^>]*${attrName}=["']${attrVal}["']`,
    "i"
  );
  const m = html.match(re1) ?? html.match(re2);
  return m ? decodeHtmlEntities(m[1]) : "";
}

function absolutizeImageUrl(img: string, baseUrl: string): string {
  if (!img) return "";
  try {
    return new URL(img, baseUrl).toString();
  } catch {
    return img;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    let url = "";
    let mode = "cover";

    if (req.method === "GET") {
      const u = new URL(req.url);
      url = (u.searchParams.get("url") ?? "").trim();
      mode = (u.searchParams.get("mode") ?? "cover").trim();
    } else if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      url = String(body.url ?? "").trim();
      mode = String(body.mode ?? "metadata").trim();
    } else {
      return jsonResponse({ success: false, message: "Metode tidak diizinkan." }, 405);
    }

    if (mode === "metadata") {
      const { caller } = await requireAuthenticatedUser(req);
      if (caller.role !== "admin") {
        return jsonResponse({ success: false, message: "Hanya admin yang diizinkan mengambil metadata artikel." }, 403);
      }
    }

    if (!url || !(await isSafePublicUrl(url))) {
      return jsonResponse({ success: false, error: "Invalid or disallowed URL", message: "URL tidak valid atau diblokir." }, 400);
    }

    const fetched = await fetchSafeHtml(url, mode === "metadata" ? 10000 : 4000, 4);
    if (fetched.blocked) {
      return jsonResponse({ success: false, error: "Blocked redirect target", message: "URL redirect tujuan tidak diizinkan." }, 400);
    }

    if (!fetched.html || fetched.status >= 400 || fetched.status === 0) {
      return jsonResponse(
        {
          success: false,
          error: "Failed to fetch the URL",
          http_code: fetched.status,
          message: `Gagal memuat URL tujuan (HTTP ${fetched.status}).`,
        },
        fetched.status === 404 || fetched.status === 403 ? fetched.status : 502
      );
    }

    const rawCover =
      extractMeta(fetched.html, "property", "og:image") ||
      extractMeta(fetched.html, "name", "twitter:image");
    const image = absolutizeImageUrl(rawCover, fetched.finalUrl);

    if (mode === "cover") {
      return jsonResponse(
        { url, image },
        200,
        { "Cache-Control": "public, max-age=86400" }
      );
    }

    const titleMatch = fetched.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title =
      extractMeta(fetched.html, "property", "og:title") ||
      extractMeta(fetched.html, "name", "twitter:title") ||
      (titleMatch ? decodeHtmlEntities(titleMatch[1]) : "");

    const description =
      extractMeta(fetched.html, "property", "og:description") ||
      extractMeta(fetched.html, "name", "description") ||
      extractMeta(fetched.html, "name", "twitter:description");

    let author =
      extractMeta(fetched.html, "name", "author") ||
      extractMeta(fetched.html, "property", "og:site_name") ||
      extractMeta(fetched.html, "property", "article:author");

    if (!author) {
      author = new URL(fetched.finalUrl).hostname.replace(/^www\./, "") || "Portal Berita";
    }

    return jsonResponse({
      success: true,
      title,
      coverUrl: image,
      description,
      author,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Gagal memproses URL.";
    return jsonResponse({ success: false, message }, status);
  }
});
