<?php
// api/admin/room-stats.php
// Ringkasan satu kelas untuk tab "Ringkasan" pada Class Workspace admin.

require_once '../config.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    sendJson(['success' => false, 'message' => 'Metode request tidak diizinkan. Gunakan GET.'], 405);
}

requireAdmin();
releaseSession();

$roomId = isset($_GET['room_id']) ? (int)$_GET['room_id'] : 0;
if ($roomId <= 0) {
    sendJson(['success' => false, 'message' => 'room_id wajib diberikan.'], 400);
}

function roomScalar(PDO $pdo, string $sql, int $roomId): int {
    try {
        $stmt = $pdo->prepare($sql);
        $stmt->execute(['room_id' => $roomId]);
        return (int)$stmt->fetchColumn();
    } catch (PDOException $ex) {
        appLog('WARN', 'room-stats', 'Scalar query skipped: ' . $ex->getMessage(), ['room_id' => $roomId]);
        return 0;
    }
}

function roomAggRow(PDO $pdo, string $sql, int $roomId, array $defaults): array {
    try {
        $stmt = $pdo->prepare($sql);
        $stmt->execute(['room_id' => $roomId]);
        $row = $stmt->fetch();
        return is_array($row) ? array_merge($defaults, $row) : $defaults;
    } catch (PDOException $ex) {
        appLog('WARN', 'room-stats', 'Aggregate query skipped: ' . $ex->getMessage(), ['room_id' => $roomId]);
        return $defaults;
    }
}

try {
    $stmt = $pdo->prepare("SELECT id, name, description, room_key, cover_image, is_active, created_at FROM rooms WHERE id = :id");
    $stmt->execute(['id' => $roomId]);
    $room = $stmt->fetch();
    if (!$room) {
        sendJson(['success' => false, 'message' => 'Kelas tidak ditemukan.'], 404);
    }

    $membersCount = roomScalar($pdo, "SELECT COUNT(*) FROM room_members WHERE room_id = :room_id", $roomId);

    $lkmAgg = roomAggRow($pdo, "
        SELECT COUNT(*) AS lkm_total, COALESCE(SUM(status = 'pending'), 0) AS lkm_pending
        FROM student_submissions WHERE room_id = :room_id
    ", $roomId, ['lkm_total' => 0, 'lkm_pending' => 0]);

    $vidAgg = roomAggRow($pdo, "
        SELECT COUNT(*) AS videos_total, COALESCE(SUM(status = 'pending'), 0) AS videos_pending
        FROM eco_creation_videos WHERE room_id = :room_id
    ", $roomId, ['videos_total' => 0, 'videos_pending' => 0]);

    $sessAgg = roomAggRow($pdo, "
        SELECT COUNT(*) AS sessions_total,
               COALESCE(SUM(status = 'open' AND (closes_at IS NULL OR closes_at > NOW())), 0) AS sessions_open
        FROM room_attendance_sessions WHERE room_id = :room_id
    ", $roomId, ['sessions_total' => 0, 'sessions_open' => 0]);

    $stats = [
        'members_count'      => $membersCount,
        'meetings_count'     => roomScalar($pdo, "SELECT COUNT(*) FROM room_meetings WHERE room_id = :room_id", $roomId),
        'books_count'        => roomScalar($pdo, "SELECT COUNT(*) FROM room_ecopedia WHERE room_id = :room_id", $roomId),
        'contacts_count'     => roomScalar($pdo, "SELECT COUNT(*) FROM room_contacts WHERE room_id = :room_id", $roomId),
        'lkm_total'          => (int)$lkmAgg['lkm_total'],
        'lkm_pending'        => (int)$lkmAgg['lkm_pending'],
        'videos_total'       => (int)$vidAgg['videos_total'],
        'videos_pending'     => (int)$vidAgg['videos_pending'],
        'sessions_total'     => (int)$sessAgg['sessions_total'],
        'sessions_open'      => (int)$sessAgg['sessions_open'],
    ];

    // Rata-rata kehadiran: total "hadir" dibanding total slot (sesi × anggota)
    $hadirTotal = roomScalar($pdo, "
        SELECT COUNT(*) FROM room_attendance_records r
        JOIN room_attendance_sessions s ON s.id = r.session_id
        WHERE s.room_id = :room_id AND r.status = 'hadir'
    ", $roomId);
    $slots = $stats['sessions_total'] * $membersCount;
    $stats['attendance_rate'] = $slots > 0 ? (int)round(($hadirTotal / $slots) * 100) : 0;

    // Progres LKM per pertemuan (1 query agregasi GROUP BY menggantikan N+1 loop)
    $lkmByCode = [];
    try {
        $q = $pdo->prepare("
            SELECT meeting_id, COUNT(*) AS submitted, COALESCE(SUM(status = 'graded'), 0) AS graded
            FROM student_submissions
            WHERE room_id = :room_id
            GROUP BY meeting_id
        ");
        $q->execute(['room_id' => $roomId]);
        foreach ($q->fetchAll() as $row) {
            $lkmByCode[$row['meeting_id']] = [
                'submitted' => (int)$row['submitted'],
                'graded'    => (int)$row['graded'],
            ];
        }
    } catch (PDOException $ex) {
        appLog('WARN', 'room-stats', 'LKM group query error: ' . $ex->getMessage(), ['room_id' => $roomId]);
    }

    $lkmPerMeeting = [];
    $stmt = $pdo->prepare("SELECT meeting_code, number, title FROM room_meetings WHERE room_id = :room_id ORDER BY number ASC");
    $stmt->execute(['room_id' => $roomId]);
    foreach ($stmt->fetchAll() as $m) {
        $code = $m['meeting_code'];
        $agg = $lkmByCode[$code] ?? ['submitted' => 0, 'graded' => 0];
        $lkmPerMeeting[] = [
            'meeting_code' => $code,
            'number'       => (int)$m['number'],
            'title'        => $m['title'],
            'submitted'    => $agg['submitted'],
            'graded'       => $agg['graded'],
        ];
    }

    // Aktivitas terbaru (LKM masuk)
    $recent = [];
    try {
        $stmt = $pdo->prepare("
            SELECT u.full_name AS who, ss.meeting_id, ss.status, ss.submitted_at
            FROM student_submissions ss JOIN users u ON u.id = ss.student_id
            WHERE ss.room_id = :room_id
            ORDER BY ss.submitted_at DESC LIMIT 6
        ");
        $stmt->execute(['room_id' => $roomId]);
        $recent = $stmt->fetchAll();
    } catch (PDOException $ex) {
        appLog('WARN', 'room-stats', 'Recent submissions query error: ' . $ex->getMessage(), ['room_id' => $roomId]);
    }

    sendJson([
        'success' => true,
        'room' => $room,
        'stats' => $stats,
        'lkm_per_meeting' => $lkmPerMeeting,
        'recent_submissions' => $recent
    ]);
} catch (PDOException $e) {
    appLog('ERROR', 'room-stats', 'room-stats error: ' . $e->getMessage(), ['room_id' => $roomId]);
    sendJson(['success' => false, 'message' => 'Gagal memuat ringkasan kelas.'], 500);
}
