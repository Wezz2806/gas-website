<?php
// api/get-news-cover.php
require_once __DIR__ . '/lib/url_safety.php';

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$allowedOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://gas-website.netlify.app',
    'https://gaslearn.netlify.app',
    'https://gas-website-production-46db.up.railway.app',
];
$frontendEnv = getenv('FRONTEND_URL');
if ($frontendEnv) {
    $allowedOrigins = array_merge($allowedOrigins, array_filter(array_map('trim', explode(',', $frontendEnv))));
}
if ($origin && in_array($origin, $allowedOrigins, true)) {
    header("Access-Control-Allow-Origin: $origin");
    header('Vary: Origin');
} else {
    header('Access-Control-Allow-Origin: https://gaslearn.netlify.app');
}
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-Session-Token');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit(0);
}

$url = isset($_GET['url']) ? trim($_GET['url']) : '';

if (empty($url)) {
    echo json_encode(['error' => 'URL is required']);
    exit;
}

if (!isSafePublicUrl($url)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid or disallowed URL']);
    exit;
}

// Simpan cache di direktori temporer sistem (di luar repo & webroot)
$cacheDir = sys_get_temp_dir() . '/gas_news_cache';
if (!is_dir($cacheDir)) {
    @mkdir($cacheDir, 0755, true);
}
$cacheFile = $cacheDir . '/' . md5($url) . '.json';
$cacheTime = 86400; // 24 jam

if (file_exists($cacheFile) && (time() - filemtime($cacheFile)) < $cacheTime) {
    $cachedData = @file_get_contents($cacheFile);
    if ($cachedData !== false) {
        header('Cache-Control: public, max-age=86400');
        echo $cachedData;
        exit;
    }
}

// Pembersihan file cache kedaluwarsa (> 7 hari) secara probabilistik (2%)
if (mt_rand(1, 50) === 1 && is_dir($cacheDir)) {
    $cutoff = time() - (7 * 86400);
    foreach (glob($cacheDir . '/*.json') ?: [] as $oldFile) {
        if (@filemtime($oldFile) < $cutoff) {
            @unlink($oldFile);
        }
    }
}

$fetched = fetchSafePublicUrl($url, [], 3, 3);
if (!empty($fetched['blocked'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid or disallowed redirect target']);
    exit;
}

$html = $fetched['body'];
$httpCode = $fetched['http_code'];

if ($httpCode !== 200 || !$html) {
    echo json_encode(['error' => 'Failed to fetch the URL', 'http_code' => $httpCode]);
    exit;
}

$imageUrl = '';
if (preg_match('/<meta[^>]*property=["\']og:image["\'][^>]*content=["\']([^"\']+)["\']/i', $html, $matches)) {
    $imageUrl = $matches[1];
} elseif (preg_match('/<meta[^>]*content=["\']([^"\']+)["\'][^>]*property=["\']og:image["\']/i', $html, $matches)) {
    $imageUrl = $matches[1];
} elseif (preg_match('/<meta[^>]*name=["\']twitter:image["\'][^>]*content=["\']([^"\']+)["\']/i', $html, $matches)) {
    $imageUrl = $matches[1];
} elseif (preg_match('/<meta[^>]*content=["\']([^"\']+)["\'][^>]*name=["\']twitter:image["\']/i', $html, $matches)) {
    $imageUrl = $matches[1];
}

if (!empty($imageUrl)) {
    $imageUrl = html_entity_decode($imageUrl);
    if (strpos($imageUrl, '//') === 0) {
        $parsedUrl = parse_url($url);
        $scheme = $parsedUrl['scheme'] ?? 'https';
        $imageUrl = $scheme . ':' . $imageUrl;
    } elseif (strpos($imageUrl, '/') === 0) {
        $parsedUrl = parse_url($url);
        $scheme = $parsedUrl['scheme'] ?? 'https';
        $host = $parsedUrl['host'] ?? '';
        $imageUrl = $scheme . '://' . $host . $imageUrl;
    }
}

$jsonResponse = json_encode([
    'url'   => $url,
    'image' => $imageUrl,
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

@file_put_contents($cacheFile, $jsonResponse);
header('Cache-Control: public, max-age=86400');
echo $jsonResponse;
