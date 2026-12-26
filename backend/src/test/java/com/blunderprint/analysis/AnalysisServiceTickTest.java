package com.blunderprint.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.blunderprint.engine.EngineTracer;
import com.blunderprint.model.ModelClient;
import com.blunderprint.store.JobQueueRepository;
import com.blunderprint.worker.WorkSignal;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/** The scoring tick must stay off the database while nothing is running, so Neon can scale to zero. */
class AnalysisServiceTickTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final JobQueueRepository queue = mock(JobQueueRepository.class);
    private final WorkSignal signal = new WorkSignal(0);
    private final AnalysisService service = new AnalysisService(jdbc, mock(ModelClient.class),
        mock(EngineTracer.class), 0.0, Clock.systemUTC(), queue, signal);

    @Test
    void goesIdleWhenNoRunIsActiveAndNoJobIsOpen() {
        when(jdbc.queryForList(anyString(), eq(UUID.class))).thenReturn(List.of());
        when(queue.hasOpenJobs()).thenReturn(false);
        service.tick();
        assertThat(signal.isActive()).isFalse();
    }

    @Test
    void anIdleTickMakesNoDatabaseCalls() {
        signal.markIdle(signal.generation());
        service.tick();
        verifyNoInteractions(jdbc, queue);
    }

    @Test
    void staysActiveWhileJobsAreStillOpen() {
        when(jdbc.queryForList(anyString(), eq(UUID.class))).thenReturn(List.of());
        when(queue.hasOpenJobs()).thenReturn(true);
        service.tick();
        assertThat(signal.isActive()).isTrue();
    }

    @Test
    void anEnqueueWakesTheTickAgain() {
        signal.markIdle(signal.generation());
        signal.wake();
        when(jdbc.queryForList(anyString(), any(Class.class))).thenReturn(List.of());
        when(queue.hasOpenJobs()).thenReturn(true);
        service.tick();
        assertThat(signal.isActive()).isTrue();
    }
}
