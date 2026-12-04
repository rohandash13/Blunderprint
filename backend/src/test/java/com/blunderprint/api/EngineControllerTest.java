package com.blunderprint.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.blunderprint.engine.EngineService;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class EngineControllerTest {
    private static final String FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    private static final EngineService.Analysis A = new EngineService.Analysis("e7e5", 20, List.of("e7e5", "g1f3"));

    @Test
    void reportsEngineTimeAndCacheMissInHeaders() throws IOException {
        var engine = mock(EngineService.class);
        when(engine.lookup(FEN)).thenReturn(new EngineService.Lookup(A, false));
        var res = new EngineController(engine).analyze(new EngineController.AnalyzeRequest(FEN));
        assertEquals(200, res.getStatusCode().value());
        assertEquals(A, res.getBody());
        assertEquals("MISS", res.getHeaders().getFirst("X-Cache"));
        assertTrue(Long.parseLong(res.getHeaders().getFirst("X-Engine-Ms")) >= 0);
    }

    @Test
    void reportsCacheHit() throws IOException {
        var engine = mock(EngineService.class);
        when(engine.lookup(FEN)).thenReturn(new EngineService.Lookup(A, true));
        var res = new EngineController(engine).analyze(new EngineController.AnalyzeRequest(FEN));
        assertEquals("HIT", res.getHeaders().getFirst("X-Cache"));
    }

    @Test
    void invalidFenAndEngineFailureKeepTheirStatusCodes() throws IOException {
        var engine = mock(EngineService.class);
        when(engine.lookup("bad")).thenThrow(new IllegalArgumentException("invalid FEN"));
        when(engine.lookup(FEN)).thenThrow(new IOException("dead"));
        var c = new EngineController(engine);
        assertEquals(400, c.analyze(new EngineController.AnalyzeRequest("bad")).getStatusCode().value());
        var down = c.analyze(new EngineController.AnalyzeRequest(FEN));
        assertEquals(503, down.getStatusCode().value());
        assertEquals(Map.of("error", "engine unavailable"), down.getBody());
    }
}
