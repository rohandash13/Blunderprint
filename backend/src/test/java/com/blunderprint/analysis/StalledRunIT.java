package com.blunderprint.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import com.blunderprint.PostgresIT;
import com.blunderprint.worker.WorkSignal;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** A run whose positions were never queued can't finish; it must not keep the database awake forever. */
class StalledRunIT extends PostgresIT {
    @Autowired JdbcTemplate jdbc;
    @Autowired AnalysisService service;
    @Autowired WorkSignal signal;

    @Test
    void aRunThatCannotFinishIsFailedAndTheBackendGoesIdle() {
        jdbc.update("delete from eval_job");
        UUID run = UUID.randomUUID();
        jdbc.update("insert into analysis_run(id, username, engine, depth) values (?, 'stalled', 'none', 1)", run);
        jdbc.update("insert into game(id, white, black, played_at) values (?, 'stalled', 'x', now())", "g" + run.toString().substring(0, 7));
        jdbc.update("""
            insert into move(run_id, game_id, ply, fullmove, mover, rating, before_fen, before_key, after_key, played_uci, played_san)
            values (?, ?, 0, 1, 'w', 1500, 'stallfen', 'stall-a', 'stall-b', 'e2e4', 'e4')
            """, run, "g" + run.toString().substring(0, 7));
        signal.wake();
        service.tick();
        assertThat(status(run)).as("one look is not proof: the enqueue may be committing").isEqualTo("RUNNING");
        for (int i = 0; i < 6; i++) service.tick();
        assertThat(status(run)).isEqualTo("FAILED");
        assertThat(signal.isActive()).isFalse();
    }

    private String status(UUID run) {
        return jdbc.queryForObject("select status from analysis_run where id = ?", String.class, run);
    }
}
