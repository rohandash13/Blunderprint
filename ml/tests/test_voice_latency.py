import json

from blunderprint_ml.voice_latency import summarize, main


def _session(model, totals):
    return {"model": model, "startedAt": "2026-11-10T00:00:00Z",
            "reports": [{"total_latency": t, "tts_latency": t / 4} for t in totals],
            "functionCalls": [{"name": "get_report", "at": 0}]}


def test_summarize_groups_by_model_and_computes_percentiles():
    out = summarize([_session("a", [1.0, 2.0, 3.0, 4.0]), _session("a", [5.0]), _session("b", [0.5])])
    assert out["a"]["turns"] == 5
    assert out["a"]["function_calls"] == 2
    assert out["a"]["total_latency"] == {"p50": 3.0, "p95": 4.8, "n": 5}
    assert out["b"]["total_latency"]["n"] == 1


def test_missing_metrics_are_skipped_not_zeroed():
    s = {"model": "a", "startedAt": "", "reports": [{}, {"stt_latency": 0.2}], "functionCalls": []}
    out = summarize([s])
    assert out["a"]["turns"] == 2
    assert out["a"]["stt_latency"] == {"p50": 0.2, "p95": 0.2, "n": 1}
    assert "total_latency" not in out["a"]


def test_cli_reads_a_directory_and_writes_json(tmp_path):
    d = tmp_path / "sessions"
    d.mkdir()
    (d / "s1.json").write_text(json.dumps(_session("a", [1.0, 3.0])))
    out = tmp_path / "voice_latency.json"
    main([str(d), "--out", str(out)])
    data = json.loads(out.read_text())
    assert data["models"]["a"]["total_latency"]["p50"] == 2.0
    assert data["sessions"] == ["s1.json"]
    assert data["gate"]["a"]["passed"] is True


def _timed(model, turns, calls):
    return {"model": model, "startedAt": "", "reports": [], "functionCalls": calls, "turns": turns}


def test_perceived_wait_is_split_by_whether_the_turn_ran_a_function():
    turns = [{"waitMs": 800, "functionMs": 0, "functions": []},
             {"waitMs": 1200, "functionMs": 0, "functions": []},
             {"waitMs": 2000, "functionMs": 600, "functions": ["play_move"]}]
    calls = [{"id": "a", "name": "play_move", "at": 0, "ms": 600},
             {"id": "b", "name": "get_hint", "at": 0, "ms": 20},
             {"id": "c", "name": "get_hint", "at": 0}]          # never finished: not timed
    out = summarize([_timed("m", turns, calls)])["m"]
    assert out["wait_ms"] == {"p50": 1200.0, "p95": 1920.0, "n": 3}
    assert out["wait_ms_no_function"]["n"] == 2
    assert out["wait_ms_with_function"] == {"p50": 2000.0, "p95": 2000.0, "n": 1}
    assert out["function_ms"] == {"p50": 310.0, "p95": 571.0, "n": 2}
    assert out["function_ms_by_name"] == {"get_hint": {"p50": 20.0, "p95": 20.0, "n": 1},
                                          "play_move": {"p50": 600.0, "p95": 600.0, "n": 1}}


def test_sessions_without_turn_timing_still_summarize():
    out = summarize([_session("a", [1.0])])["a"]
    assert "wait_ms" not in out and out["turns"] == 1


def test_engine_calls_report_round_trip_server_time_and_cache_rate():
    s = _timed("m", [], [])
    s["engineCalls"] = [{"roundTripMs": 400, "serverMs": 300, "cached": False},
                        {"roundTripMs": 100, "serverMs": None, "cached": True}]
    out = summarize([s])["m"]
    assert out["engine_round_trip_ms"]["n"] == 2
    assert out["engine_server_ms"] == {"p50": 300.0, "p95": 300.0, "n": 1}
    assert out["engine_cache_hit_rate"] == 0.5


def test_timed_turns_set_the_turn_count_because_deepgram_sends_one_report_per_metric():
    s = {"model": "a", "startedAt": "", "functionCalls": [],
         "reports": [{"ttt_token_latency": 0.6}, {"ttt_text_latency": 1.2}, {"tts_latency": 0.06}, {"total_latency": 1.3}],
         "turns": [{"waitMs": 1300, "functionMs": 0, "functions": []}]}
    assert summarize([s])["a"]["turns"] == 1


def test_cli_applies_the_scripts_request_expectations_to_the_gate(tmp_path):
    d = tmp_path / "sessions"
    d.mkdir()
    s = _session("a", [1.0])
    s["timeline"] = [{"t": 0, "kind": "user", "text": "give me a hint"}, {"t": 1, "kind": "assistant", "text": "Think."}]
    (d / "s1.json").write_text(json.dumps(s))
    script = tmp_path / "script.json"
    script.write_text(json.dumps({"version": "v", "turns": ["give me a hint"], "expect": {"1": ["get_hint"]}}))
    out = tmp_path / "o.json"
    data = main([str(d), "--out", str(out), "--script", str(script)])
    assert data["gate"]["a"]["passed"] is False
    assert data["gate"]["a"]["missed_requests"][0]["expected"] == ["get_hint"]
