<?php
// api/download-video.php
// Endpoint khusus Administrator/Guru untuk mengunduh berkas video karya murid
// tanpa mengubah atau menghapus data video di database maupun storage.

require_once 'config.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    sendJson(['success' => false, 'message' => 'Metode request tidak diizinkan. Gunakan GET.'], 405);
}

$adminId = requireAdmin();
releaseSession();

$videoId = isset($_GET['video_id']) ? (int)$_GET['video_id'] : 0;
if ($videoId <= 0) {
    sendJson(['success' => false, 'message' => 'ID video tidak valid.'], 400);
}

try {
    $stmt = $pdo->prepare("
        SELECT v.id, v.room_id, v.title, v.filename, v.original_name, u.full_name AS student_name
        FROM eco_creation_videos v
        LEFT JOIN users u ON v.student_id = u.id
        WHERE v.id = :id
        LIMIT 1
    ");
    $stmt->execute(['id' => $videoId]);
    $video = $stmt->fetch();

    if (!$video) {
        sendJson(['success' => false, 'message' => 'Data video tidak ditemukan.'], 404);
    }

    $filename = $video['filename'] ?? '';
    if (empty($filename) || preg_match('/[^a-zA-Z0-9_\.-]/', $filename) || strpos($filename, '..') !== false) {
        sendJson(['success' => false, 'message' => 'Nama berkas video tidak valid.'], 400);
    }

    $videosDir = realpath(dirname(__DIR__) . '/uploads/videos');
    $filePath = $videosDir ? realpath($videosDir . DIRECTORY_SEPARATOR . $filename) : false;

    if (!$videosDir || !$filePath || strpos($filePath, $videosDir . DIRECTORY_SEPARATOR) !== 0 || !is_file($filePath)) {
        sendJson(['success' => false, 'message' => 'File fisik video tidak ditemukan di server.'], 404);
    }

    // Siapkan nama unduhan yang rapi: "[Judul] - [Nama Murid].[ext]"
    $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION)) ?: 'mp4';
    $rawTitle = trim((string)($video['title'] ?? ''));
    $rawStudent = trim((string)($video['student_name'] ?? ''));
    $baseName = $rawTitle !== '' ? ($rawStudent !== '' ? "$rawTitle - $rawStudent" : $rawTitle) : pathinfo((string)($video['original_name'] ?: $filename), PATHINFO_FILENAME);
    $cleanBase = preg_replace('/[\\\\\/:*?"<>|\r\n]+/', '-', $baseName);
    $cleanBase = trim(preg_replace('/\s+/', ' ', (string)$cleanBase), ' .-');
    if ($cleanBase === '') {
        $cleanBase = 'video_' . $videoId;
    }
    $cleanBase = mb_substr($cleanBase, 0, 120);
    $downloadName = $cleanBase . '.' . $ext;
    $asciiFallback = preg_replace('/[^a-zA-Z0-9 _.-]/', '_', $downloadName) ?: ('video_' . $videoId . '.' . $ext);

    $mimeTypes = [
        'mp4'  => 'video/mp4',
        'webm' => 'video/webm',
        'ogg'  => 'video/ogg',
        'mov'  => 'video/quicktime',
        'avi'  => 'video/x-msvideo',
        'mkv'  => 'video/x-matroska',
    ];
    $contentType = $mimeTypes[$ext] ?? 'application/octet-stream';
    $size = filesize($filePath);

    $fp = @fopen($filePath, 'rb');
    if (!$fp) {
        sendJson(['success' => false, 'message' => 'Gagal membaca berkas video di server.'], 500);
    }

    logAdminAudit($pdo, $adminId, 'download_video', 'video', (string)$videoId, $video['room_id'] ? (int)$video['room_id'] : null, [
        'title'    => $video['title'],
        'filename' => $filename,
    ]);

    while (ob_get_level()) {
        ob_end_clean();
    }

    header("Content-Type: $contentType");
    header('Content-Disposition: attachment; filename="' . $asciiFallback . '"; filename*=UTF-8\'\'' . rawurlencode($downloadName));
    header('Access-Control-Expose-Headers: Authorization, X-Session-Token, Content-Disposition');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    if ($size !== false) {
        header("Content-Length: $size");
    }

    $bufferSize = 8192;
    while (!feof($fp)) {
        if (connection_aborted()) {
            break;
        }
        $chunk = fread($fp, $bufferSize);
        if ($chunk === false || $chunk === '') {
            break;
        }
        echo $chunk;
        flush();
    }

    fclose($fp);
    exit();
} catch (PDOException $e) {
    appLog('ERROR', 'download-video', 'DB error saat mengunduh video: ' . $e->getMessage(), ['video_id' => $videoId]);
    sendJson(['success' => false, 'message' => 'Kesalahan server saat menyiapkan unduhan video.'], 500);
}

