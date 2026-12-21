package com.blunderprint.worker;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class WorkSignalTest {

    @Test
    void startsActiveSoWorkLeftFromBeforeARestartIsPickedUp() {
        assertThat(new WorkSignal(0).isActive()).isTrue();
    }

    @Test
    void idleUntilWoken() {
        WorkSignal s = new WorkSignal(0);
        s.markIdle(s.generation());
        assertThat(s.isActive()).isFalse();
        s.wake();
        assertThat(s.isActive()).isTrue();
    }

    @Test
    void aWakeBetweenAnEmptyClaimAndTheWaitIsNotLost() throws Exception {
        WorkSignal s = new WorkSignal(0);
        long seen = s.generation(); // worker snapshots, then its claim comes back empty
        s.wake();                   // jobs are enqueued before the worker starts waiting
        long t0 = System.nanoTime();
        s.awaitWork(seen);
        assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0)).isLessThan(100);
    }

    @Test
    void aWaitingWorkerBlocksUntilWoken() throws Exception {
        WorkSignal s = new WorkSignal(0);
        CountDownLatch done = new CountDownLatch(1);
        Thread t = Thread.ofPlatform().start(() -> {
            try {
                s.awaitWork(s.generation());
                done.countDown();
            } catch (InterruptedException ignored) {
            }
        });
        assertThat(done.await(300, TimeUnit.MILLISECONDS)).as("no polling while idle").isFalse();
        s.wake();
        assertThat(done.await(2, TimeUnit.SECONDS)).isTrue();
        t.join(1000);
    }

    @Test
    void anOptionalSafetyPollEndsTheWait() throws Exception {
        WorkSignal s = new WorkSignal(150);
        long t0 = System.nanoTime();
        s.awaitWork(s.generation());
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0);
        assertThat(ms).isBetween(100L, 2000L);
    }

    @Test
    void aWakeWhileTheTickIsCheckingKeepsItActive() {
        WorkSignal s = new WorkSignal(0);
        long seen = s.generation(); // tick starts checking for active runs
        s.wake();                   // an analysis is enqueued meanwhile
        s.markIdle(seen);           // the tick's (now stale) "nothing to do" must not win
        assertThat(s.isActive()).isTrue();
    }
}
