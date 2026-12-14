package com.huit.sportsbooking.worker;

import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.service.program.CourseService;
import com.huit.sportsbooking.service.program.TournamentService;
import java.time.LocalDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Worker nền định kỳ kiểm tra điều kiện khai mạc / khai giảng cho Giải đấu và Khóa học:
 * - Giải đấu đến ngày khai mạc mà chưa đủ số đội tối thiểu -> tự động hủy & hoàn lệ phí.
 * - Khóa học đến ngày khai giảng:
 *   + Chưa đủ học viên tối thiểu -> tự động hủy & hoàn học phí.
 *   + Đã đủ học viên tối thiểu -> tự động chuyển sang IN_PROGRESS (vẫn cho học viên mới vào học giữa chừng nếu còn chỗ).
 */
@Component
public class ProgramLifecycleWorker {

    private static final Logger log = LoggerFactory.getLogger(ProgramLifecycleWorker.class);

    private final TournamentService tournamentService;
    private final CourseService courseService;

    public ProgramLifecycleWorker(TournamentService tournamentService, CourseService courseService) {
        this.tournamentService = tournamentService;
        this.courseService = courseService;
    }

    @Scheduled(fixedDelay = 60_000L, initialDelay = 15_000L)
    public void reconcilePrograms() {
        try {
            LocalDate today = LocalDate.now(IdGenerator.VN_ZONE);
            int canceledTours = tournamentService.autoCancelUnderEnrolledTournaments(today);
            int[] courseStats = courseService.reconcileCourseOpenings(today);
            if (canceledTours > 0 || courseStats[0] > 0 || courseStats[1] > 0) {
                log.info("ProgramLifecycleWorker: hủy {} giải đấu thiếu đội, khai giảng {} khóa học, hủy {} khóa học thiếu học viên",
                        canceledTours, courseStats[0], courseStats[1]);
            }
        } catch (Exception e) {
            log.warn("Lỗi đối soát tự động Giải đấu / Khóa học: {}", e.getMessage());
        }
    }
}
