<?php
// api/stream-video.php
// Endpoint khusus streaming byte video tanpa membuka koneksi database maupun session lock.

@ini_set('display_errors', '0');

function streamErrorJson(string $message, int $statusCode): void {
    header('Content-Type: application/json; charset=utf-8');
    http_response_code($statusCode);
    echo json_encode(['success' => false, 'message' => $message], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit();
}

// Header CORS ringan
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://gas-website.netlify.app',
    'https://gaslearn.netlify.app',
    'https://gas-website-production-46db.up.railway.app',
];
$frontendEnv = getenv('FRONTEND_URL');
if ($frontendEnv) {
    $allowedOrigins = array_merge($allowedOrigins, array_map('trim', explode(',', $frontendEnv)));
}
if ($origin && in_array($origin, $allowedOrigins, true)) {
    header("Access-Control-Allow-Origin: $origin");
    header('Vary: Origin');
} elseif ($frontendEnv) {
    header("Access-Control-Allow-Origin: " . trim(explode(',', $frontendEnv)[0]));
} else {
    header('Access-Control-Allow-Origin: https://gaslearn.netlify.app');
}
header('Access-Control-Allow-Methods: GET, HEAD, OPTIONS');
header('Access-Control-Allow-Headers: Range, Content-Type, Authorization, X-Requested-With, X-Session-Token');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit();
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET' && $_SERVER['REQUEST_METHOD'] !== 'HEAD') {
    streamErrorJson('Metode request tidak diizinkan.', 405);
}

$filename = $_GET['filename'] ?? '';

// Sanitasi nama file untuk menghindari directory traversal
if (empty($filename) || preg_match('/[^a-zA-Z0-9_\.-]/', $filename) || strpos($filename, '..') !== false) {
    streamErrorJson('Nama file tidak valid.', 400);
}

$videosDir = realpath(dirname(__DIR__) . '/uploads/videos');
$filePath = $videosDir ? realpath($videosDir . DIRECTORY_SEPARATOR . $filename) : false;

if (!$videosDir || !$filePath || strpos($filePath, $videosDir . DIRECTORY_SEPARATOR) !== 0 || !is_file($filePath)) {
    streamErrorJson('File video tidak ditemukan.', 404);
}

$size = filesize($filePath);
$mtime = filemtime($filePath) ?: 0;
$etag = '"' . md5($filename . ':' . $size . ':' . $mtime) . '"';

// Deteksi Content-Type berdasarkan ekstensi file
$ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
$mimeTypes = [
    'mp4'  => 'video/mp4',
    'webm' => 'video/webm',
    'ogg'  => 'video/ogg',
    'mov'  => 'video/quicktime',
    'avi'  => 'video/x-msvideo',
    'mkv'  => 'video/x-matroska',
];
$contentType = $mimeTypes[$ext] ?? 'video/mp4';

// Bersihkan output buffer jika ada untuk menghindari data corrupt
while (ob_get_level()) {
    ob_end_clean();
}

header("Content-Type: $contentType");
header('Accept-Ranges: bytes');
header('Cache-Control: public, max-age=86400');
header("ETag: $etag");
header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $mtime) . ' GMT');

// Cek 304 Not Modified bila tidak ada HTTP Range request
if (!isset($_SERVER['HTTP_RANGE'])) {
    $ifNoneMatch = trim($_SERVER['HTTP_IF_NONE_MATCH'] ?? '');
    if ($ifNoneMatch !== '' && ($ifNoneMatch === $etag || $ifNoneMatch === '*')) {
        http_response_code(304);
        exit();
    }
}

$fp = @fopen($filePath, 'rb');
if (!$fp) {
    streamErrorJson('Gagal membuka file video.', 500);
}

$start = 0;
$end = $size > 0 ? $size - 1 : 0;
$length = $size;

// Tangani HTTP Range requests (penting untuk seek pada Safari, Chrome, Edge)
if (isset($_SERVER['HTTP_RANGE']) && $size > 0) {
    $cStart = $start;
    $cEnd = $end;

    list(, $range) = explode('=', $_SERVER['HTTP_RANGE'], 2);
    if (strpos($range, ',') !== false) {
        fclose($fp);
        http_response_code(416);
        header("Content-Range: bytes $start-$end/$size");
        exit();
    }

    if ($range === '-') {
        $cStart = 0;
    } else {
        $parts = explode('-', $range);
        $cStart = intval($parts[0]);
        $cEnd = (isset($parts[1]) && is_numeric($parts[1])) ? intval($parts[1]) : $size - 1;
    }

    $cEnd = min($cEnd, $end);
    if ($cStart > $cEnd || $cStart > $size - 1 || $cEnd >= $size) {
        fclose($fp);
        http_response_code(416);
        header("Content-Range: bytes $start-$end/$size");
        exit();
    }

    $start = $cStart;
    $end = $cEnd;
    $length = $end - $start + 1;

    fseek($fp, $start);
    http_response_code(206);
    header("Content-Range: bytes $start-$end/$size");
}

header("Content-Length: $length");

if ($_SERVER['REQUEST_METHOD'] === 'HEAD') {
    fclose($fp);
    exit();
}

// Kirim file per chunk (8KB) untuk menghemat RAM dan hentikan segera jika klien menutup koneksi
$bufferSize = 8192;
$bytesSent = 0;

while (!feof($fp) && $bytesSent < $length) {
    if (connection_aborted()) {
        break;
    }
    $toRead = min($bufferSize, $length - $bytesSent);
    $buffer = fread($fp, $toRead);
    if ($buffer === false || $buffer === '') {
        break;
    }
    echo $buffer;
    flush();
    $bytesSent += strlen($buffer);
}

fclose($fp);
exit();
