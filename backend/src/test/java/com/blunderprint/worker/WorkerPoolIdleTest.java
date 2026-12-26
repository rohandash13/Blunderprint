package com.blunderprint.worker;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.blunderprint.engine.EnginePool;
import com.blunderprint.store.JobQueueRepository;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

class WorkerPoolIdleTest {
    private final JobQueueRepository queue = mock(JobQueueRepository.class);
    private final WorkSignal signal = new WorkSignal(0);
    private final WorkerPool pool = new WorkerPool(queue, mock(EnginePool.class), signal, 1, false, 300, 3, 4);

    @AfterEach
    void stop() {
        pool.stop();
    }

    @Test
    void anIdleWorkerClaimsOnceAndThenStaysOffTheDatabase() {
        when(queue.claim(any(), anyInt())).thenReturn(List.of());
        pool.start(1);
        verify(queue, after(1500).times(1)).claim(any(), anyInt());
        signal.wake();
        verify(queue, timeout(2000).times(2)).claim(any(), anyInt());
    }

    @Test
    void aDatabaseErrorDoesNotKillTheWorker() {
        when(queue.claim(any(), anyInt()))
            .thenThrow(new DataAccessResourceFailureException("quota exceeded"))
            .thenReturn(List.of());
        pool.start(1);
        verify(queue, timeout(5000).times(2)).claim(any(), anyInt());
        signal.wake();
        verify(queue, timeout(2000).times(3)).claim(any(), anyInt());
    }

    @Test
    void theReaperSkipsTheDatabaseWhileIdle() {
        signal.markIdle(signal.generation());
        pool.reap();
        verify(queue, never()).reapStale(anyInt(), anyInt());
        signal.wake();
        pool.reap();
        verify(queue, times(1)).reapStale(anyInt(), anyInt());
    }
}
