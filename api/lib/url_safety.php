<?php
// api/lib/url_safety.php

/**
 * Validates that a URL uses HTTP(S) and resolves strictly to public IP addresses (anti-SSRF).
 */
function isSafePublicUrl(string $url): bool {
    if (empty($url) || !filter_var($url, FILTER_VALIDATE_URL)) {
        return false;
    }

    $parts = parse_url($url);
    $scheme = strtolower($parts['scheme'] ?? '');
    $host = trim($parts['host'] ?? '', '[]');

    if (!in_array($scheme, ['http', 'https'], true) || empty($host)) {
        return false;
    }

    $lowerHost = strtolower($host);
    if ($lowerHost === 'localhost' || substr($lowerHost, -6) === '.local' || substr($lowerHost, -9) === '.internal') {
        return false;
    }

    if (filter_var($host, FILTER_VALIDATE_IP)) {
        return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
    }

    $ips = @gethostbynamel($host);
    if (!empty($ips)) {
        foreach ($ips as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
                return false;
            }
        }
        return true;
    }

    if (function_exists('dns_get_record')) {
        $records = @dns_get_record($host, DNS_A | DNS_AAAA);
        if (!empty($records)) {
            foreach ($records as $rec) {
                $ip = $rec['ip'] ?? $rec['ipv6'] ?? null;
                if ($ip && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
                    return false;
                }
            }
            return true;
        }
    }

    return false;
}

/**
 * Resolves a relative redirect Location header against the current request URL.
 */
function resolveRedirectUrl(string $baseUrl, string $location): string {
    $location = trim($location);
    if (preg_match('/^https?:\/\//i', $location)) {
        return $location;
    }
    $base = parse_url($baseUrl);
    $scheme = $base['scheme'] ?? 'https';
    $host = $base['host'] ?? '';
    $port = isset($base['port']) ? ':' . $base['port'] : '';

    if (strpos($location, '//') === 0) {
        return $scheme . ':' . $location;
    }
    if (strpos($location, '/') === 0) {
        return $scheme . '://' . $host . $port . $location;
    }
    $dir = isset($base['path']) ? rtrim(dirname($base['path']), '/') : '';
    return $scheme . '://' . $host . $port . $dir . '/' . $location;
}

/**
 * Fetches a public URL via cURL while validating every redirect hop against SSRF rules.
 *
 * @return array{body: string|false, http_code: int, final_url: string, blocked: bool}
 */
function fetchSafePublicUrl(string $url, array $headers = [], int $timeout = 5, int $maxRedirects = 3): array {
    $currentUrl = $url;
    for ($hop = 0; $hop <= $maxRedirects; $hop++) {
        if (!isSafePublicUrl($currentUrl)) {
            return ['body' => false, 'http_code' => 400, 'final_url' => $currentUrl, 'blocked' => true];
        }

        if (!function_exists('curl_init')) {
            $ctx = stream_context_create([
                'http' => [
                    'method'          => 'GET',
                    'header'          => implode("\r\n", array_merge(['User-Agent: Mozilla/5.0 Chrome/120.0.0.0'], $headers)),
                    'timeout'         => $timeout,
                    'follow_location' => 0,
                    'ignore_errors'   => true,
                ]
            ]);
            $body = @file_get_contents($currentUrl, false, $ctx);
            $httpCode = 0;
            if (isset($http_response_header[0]) && preg_match('{HTTP/\S*\s(\d+)}', $http_response_header[0], $m)) {
                $httpCode = (int)$m[1];
            }
            return ['body' => $body, 'http_code' => $httpCode, 'final_url' => $currentUrl, 'blocked' => false];
        }

        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $currentUrl);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
        curl_setopt($ch, CURLOPT_HEADER, true);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, min(3, $timeout));
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeout);
        curl_setopt($ch, CURLOPT_USERAGENT, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
        if (!empty($headers)) {
            curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        }
        if (defined('CURLPROTO_HTTP') && defined('CURLPROTO_HTTPS')) {
            curl_setopt($ch, CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS);
        }

        $raw = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $headerSize = (int)curl_getinfo($ch, CURLINFO_HEADER_SIZE);
        curl_close($ch);

        if ($raw === false) {
            return ['body' => false, 'http_code' => $httpCode, 'final_url' => $currentUrl, 'blocked' => false];
        }

        $respHeaders = substr($raw, 0, $headerSize);
        $body = substr($raw, $headerSize);

        if (in_array($httpCode, [301, 302, 303, 307, 308], true) && preg_match('/^Location:\s*(.+)$/mi', $respHeaders, $locMatch)) {
            $currentUrl = resolveRedirectUrl($currentUrl, trim($locMatch[1]));
            continue;
        }

        return ['body' => $body, 'http_code' => $httpCode, 'final_url' => $currentUrl, 'blocked' => false];
    }

    return ['body' => false, 'http_code' => 0, 'final_url' => $currentUrl, 'blocked' => false];
}
