package com.blunderprint.store;

import com.blunderprint.engine.EngineResult;
import com.blunderprint.worker.WorkSignal;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

@Repository
public class JobQueueRepository {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final WorkSignal signal;

    public JobQueueRepository(JdbcTemplate jdbc, TransactionTemplate tx, WorkSignal signal) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.signal = signal;
    }

    /** Queues the run's uncached positions and wakes the workers and scoring tick (after commit). A run whose
     * positions are all cached still needs the tick to score it, so the wake happens either way. */
    public int enqueueForRun(UUID runId) {
        int n = jdbc.update("""
            insert into eval_job (fen_key, engine, depth)
            select distinct x.k, r.engine, r.depth
            from analysis_run r,
                 (select before_key k, run_id from move where run_id = ?
                  union select after_key, run_id from move where run_id = ?) x
            where r.id = ? and x.run_id = r.id
              and not exists (select 1 from eval_cache c
                              where c.fen_key = x.k and c.engine = r.engine and c.depth = r.depth and c.multipv = 1)
            on conflict (fen_key, engine, depth)
            do update set status = 'PENDING', attempts = 0, locked_by = null, locked_at = null
            where eval_job.status = 'FAILED'
            """, runId, runId, runId);
        signal.wakeAfterCommit();
        return n;
    }

    /** Whether any job is waiting or claimed; when none is and no run is active, the pollers can go quiet. */
    public boolean hasOpenJobs() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "select exists(select 1 from eval_job where status in ('PENDING','RUNNING'))", Boolean.class));
    }

    public List<Job> claim(String workerId, int limit) {
        return jdbc.query("""
            update eval_job set status = 'RUNNING', locked_by = ?, locked_at = now()
            where id in (select id from eval_job where status = 'PENDING' order by id limit ? for update skip locked)
            returning id, fen_key, engine, depth, attempts
            """, (rs, i) -> new Job(rs.getLong("id"), rs.getString("fen_key"), rs.getString("engine"),
                rs.getInt("depth"), rs.getInt("attempts")), workerId, limit);
    }

    public void complete(Job job, EngineResult r) {
        tx.executeWithoutResult(s -> {
            jdbc.update("""
                insert into eval_cache (fen_key, engine, depth, multipv, best_uci, score_cp, pv)
                values (?, ?, ?, 1, ?, ?, ?) on conflict do nothing
                """, job.fenKey(), job.engine(), job.depth(), r.bestUci(), r.scoreCp(), r.pv());
            jdbc.update("update eval_job set status = 'DONE', locked_by = null, locked_at = null where id = ?", job.id());
        });
    }

    public record Completed(Job job, EngineResult result) {}

    /** Stores many results and marks their jobs DONE in one transaction (far fewer round trips than complete()). */
    public void completeBatch(List<Completed> done) {
        if (done.isEmpty()) return;
        tx.executeWithoutResult(s -> {
            jdbc.batchUpdate("""
                insert into eval_cache (fen_key, engine, depth, multipv, best_uci, score_cp, pv)
                values (?, ?, ?, 1, ?, ?, ?) on conflict do nothing
                """, done, done.size(), (ps, c) -> {
                    ps.setString(1, c.job().fenKey());
                    ps.setString(2, c.job().engine());
                    ps.setInt(3, c.job().depth());
                    ps.setString(4, c.result().bestUci());
                    ps.setInt(5, c.result().scoreCp());
                    ps.setString(6, c.result().pv());
                });
            Long[] ids = done.stream().map(c -> c.job().id()).toArray(Long[]::new);
            jdbc.update(con -> {
                var ps = con.prepareStatement(
                    "update eval_job set status = 'DONE', locked_by = null, locked_at = null where id = any(?)");
                ps.setArray(1, con.createArrayOf("bigint", ids));
                return ps;
            });
        });
    }

    public void fail(long jobId, String error, int maxAttempts) {
        jdbc.update("""
            update eval_job set attempts = attempts + 1, last_error = ?, locked_by = null, locked_at = null,
                status = case when attempts + 1 >= ? then 'FAILED' else 'PENDING' end
            where id = ?
            """, error, maxAttempts, jobId);
    }

    public int reapStale(int timeoutSeconds, int maxAttempts) {
        int n = jdbc.update("""
            update eval_job set attempts = attempts + 1, locked_by = null, locked_at = null,
                status = case when attempts + 1 >= ? then 'FAILED' else 'PENDING' end
            where status = 'RUNNING' and locked_at < now() - make_interval(secs => ?)
            """, maxAttempts, timeoutSeconds);
        if (n > 0) signal.wake(); // reaped jobs are pending again
        return n;
    }
}
