package com.blunderprint.worker;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Lets the engine workers, the scoring tick and the reaper stay off the database while there is nothing to do.
 *
 * <p>Neon bills compute while it is awake and sleeps after five idle minutes. Polling the queue every 200 ms kept it
 * awake around the clock and used up the free quota. Now workers wait here until jobs are enqueued (in this
 * process: ingest and re-enqueue both go through {@code JobQueueRepository.enqueueForRun}), and the periodic jobs
 * skip their queries while the signal is idle.
 */
@Component
public class WorkSignal {
    private final long idlePollMs;
    private long generation = 0;
    private volatile boolean active = true; // a restart may leave queued or claimed jobs behind

    public WorkSignal(@Value("${workers.idle-poll-ms:0}") long idlePollMs) {
        this.idlePollMs = idlePollMs;
    }

    /** Work was added. Inside a transaction, wakes after commit so workers can see the new rows. */
    public void wakeAfterCommit() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    wake();
                }
            });
        } else {
            wake();
        }
    }

    public synchronized void wake() {
        active = true;
        generation++;
        notifyAll();
    }

    /** Snapshot taken before claiming, so a wake that lands between an empty claim and the wait is not lost. */
    public synchronized long generation() {
        return generation;
    }

    /** Blocks until woken after {@code seen}, or for {@code idlePollMs} when that safety poll is configured. */
    public synchronized void awaitWork(long seen) throws InterruptedException {
        long deadline = idlePollMs > 0 ? System.currentTimeMillis() + idlePollMs : Long.MAX_VALUE;
        while (generation == seen) {
            long left = deadline - System.currentTimeMillis();
            if (left <= 0) return;
            wait(idlePollMs > 0 ? left : 0);
        }
    }

    public boolean isActive() {
        return active;
    }

    /** Called when no analysis is running and no job is pending or claimed, as seen since {@code seen}. A wake
     * after that snapshot wins, so a run enqueued while the tick was checking is never left unscored. */
    public synchronized void markIdle(long seen) {
        if (generation == seen) active = false;
    }
}
