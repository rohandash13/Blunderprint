from blunderprint_ml.voice_probe import probe_session, summarize_probe


def _session(timeline, events):
    return {"model": "m", "timeline": [{"t": t, "kind": k, "text": x} for t, k, x in timeline],
            "events": [{"t": t, "type": ty, **({"detail": d} if d else {})} for t, ty, d in events]}


def test_splits_a_narrated_function_turn_into_its_stages():
    s = _session([(1000, "user", "go back"), (1600, "function", "step_line")],
                 [(1600, "FunctionCallRequest", None), (1605, "respond", "step_line"), (1606, "inject", None),
                  (2150, "AgentThinking", None), (2200, "audio", None), (2900, "AgentAudioDone", None)])
    [t] = probe_session(s)
    assert t == {"text": "go back", "function": "step_line", "narrated": True, "wait_ms": 1200,
                 "to_request_ms": 600, "respond_to_audio_ms": 595, "inject_to_audio_ms": 594,
                 "thinking_after_respond": True, "refused": 0}


def test_a_turn_without_a_function_has_only_a_wait():
    s = _session([(0, "user", "hi")], [(700, "AgentThinking", None), (650, "audio", None)])
    [t] = probe_session(s)
    assert t["function"] is None and t["narrated"] is False and t["wait_ms"] == 650
    assert t["to_request_ms"] is None and t["respond_to_audio_ms"] is None


def test_app_injected_user_lines_stay_in_the_players_turn():
    s = _session([(0, "user", "Nf3"), (300, "user", "Verified move result: knight f3")],
                 [(300, "inject_user", None), (900, "audio", None), (950, "InjectionRefused", None)])
    [t] = probe_session(s)
    assert t["text"] == "Nf3" and t["wait_ms"] == 900 and t["refused"] == 1


def test_summary_compares_narrated_and_plain_function_turns():
    narrated = {"function": "step_line", "narrated": True, "wait_ms": 1200, "to_request_ms": 600,
                "respond_to_audio_ms": 600, "inject_to_audio_ms": 590, "thinking_after_respond": True, "refused": 0}
    plain = {"function": "get_profile", "narrated": False, "wait_ms": 1500, "to_request_ms": 650,
             "respond_to_audio_ms": 850, "inject_to_audio_ms": None, "thinking_after_respond": True, "refused": 0}
    out = summarize_probe([narrated, narrated, plain])
    assert out["narrated"]["n"] == 2
    assert out["narrated"]["respond_to_audio_ms"]["p50"] == 600.0
    assert out["narrated"]["thinking_after_respond_rate"] == 1.0
    assert out["plain_function"]["n"] == 1
    assert out["no_function"]["n"] == 0
