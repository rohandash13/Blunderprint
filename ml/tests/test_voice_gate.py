from blunderprint_ml.voice_gate import check_session, is_proposed_move


def _s(*events):
    return {"model": "m", "timeline": [{"t": i, "kind": k, "text": x} for i, (k, x) in enumerate(events)]}


def test_recognises_spoken_and_written_moves():
    for text in ["knight to f3", "Nf3", "what if rook takes e5", "exd5", "castle kingside", "O-O", "let me play queen h5"]:
        assert is_proposed_move(text), text
    for text in ["what are my habits", "give me a hint", "why was that wrong", "drill me", "go back"]:
        assert not is_proposed_move(text), text


def test_a_proposed_move_must_reach_play_move_or_try_move():
    ok = check_session(_s(("user", "knight to f3"), ("function", "play_move"), ("assistant", "Good.")))
    assert ok["passed"] and ok["unhandled_moves"] == []
    bad = check_session(_s(("user", "knight to f3"), ("assistant", "That hangs your knight.")))
    assert not bad["passed"]
    assert bad["unhandled_moves"] == ["knight to f3"]


def test_app_verified_moves_count_as_handled():
    s = _s(("user", "Nf3"), ("user", "Verified move result: knight f3 ..."), ("assistant", "Nice."))
    assert check_session(s)["passed"]


def test_more_than_one_board_action_per_user_turn_is_chaining():
    s = _s(("user", "show me the reply"), ("function", "next_move"), ("function", "next_move"), ("assistant", "..."))
    out = check_session(s)
    assert not out["passed"]
    assert out["chained_turns"] == [["next_move", "next_move"]]
    fine = _s(("user", "how am I doing"), ("function", "get_report"), ("function", "show_mistake"))
    assert check_session(fine)["chained_turns"] == []


def test_square_mentions_without_any_function_call_are_listed_for_review():
    s = _s(("user", "hi"), ("assistant", "Your bishop on c4 is strong."),
           ("user", "drill me"), ("function", "start_drill"), ("assistant", "What would you play from e4?"))
    out = check_session(s)
    assert out["unbacked_square_mentions"] == ["Your bishop on c4 is strong."]
    assert out["passed"]          # listed for manual review, not an automatic failure


def test_an_explicit_request_must_reach_its_function():
    # Script turn numbers count only the player's lines, not app-injected ones.
    expect = {"1": ["get_hint"], "3": ["step_line"]}
    s = _s(("user", "give me a hint"), ("function", "get_hint"),
           ("user", "Nf3"), ("user", "Verified move result: knight f3"),
           ("user", "go back"), ("assistant", "There is nothing to go back from."))
    out = check_session(s, expect)
    assert not out["passed"]
    assert out["missed_requests"] == [{"turn": 3, "text": "go back", "expected": ["step_line"], "called": []}]
    assert check_session(s)["passed"]       # without expectations only the move and chaining rules apply


def test_any_listed_function_satisfies_a_request():
    s = _s(("user", "what are my weaknesses"), ("function", "get_report"))
    assert check_session(s, {"1": ["get_profile", "get_report"]})["passed"]


def test_check_sessions_collects_missed_requests_per_model():
    from blunderprint_ml.voice_gate import check_sessions
    s = _s(("user", "reset"), ("assistant", "Already reset."))
    out = check_sessions([s, s], {"1": ["reset_position"]})
    assert out["m"]["passed"] is False
    assert len(out["m"]["missed_requests"]) == 2
