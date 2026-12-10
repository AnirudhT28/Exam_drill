import pytest

from spike.ingest import llm


def test_ledger_prices_tokens_and_sums_seconds():
    ledger = llm.Ledger()
    ledger.record(1_000_000, 100_000, 2.5)
    ledger.record(0, 0, 1.5)
    assert ledger.spent() == pytest.approx(6.0)
    assert ledger.seconds() == pytest.approx(4.0)


def test_ask_refuses_before_requesting_when_over_budget():
    ledger = llm.Ledger()
    ledger.record(0, int(llm.BUDGET / llm.PRICE_OUT * 1e6), 0)
    with pytest.raises(llm.OverBudget):
        llm.ask([], {}, ledger)


class _FakeStream:
    def __init__(self, message):
        self.message = message

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def get_final_message(self):
        return self.message


class _FakeClient:
    """Records the keyword arguments of each messages.stream call."""

    def __init__(self):
        self.requests = []
        self.messages = self

    def stream(self, **kwargs):
        self.requests.append(kwargs)
        usage = type("Usage", (), {"input_tokens": 10, "output_tokens": 5})()
        block = type("Block", (), {"type": "text", "text": "{}"})()
        return _FakeStream(type("Message", (), {"usage": usage, "stop_reason": "end_turn",
                                                "content": [block]})())


def test_max_tokens_is_passed_to_the_request(monkeypatch):
    client = _FakeClient()
    monkeypatch.setattr(llm, "_get_client", lambda: client)
    llm.ask([], {}, llm.Ledger(), max_tokens=2000)
    assert client.requests[0]["max_tokens"] == 2000


def test_request_that_could_pass_the_cap_is_refused(monkeypatch):
    client = _FakeClient()
    monkeypatch.setattr(llm, "_get_client", lambda: client)
    with pytest.raises(llm.OverBudget):
        llm.ask([], {}, llm.Ledger(start=llm.BUDGET - 0.01), max_tokens=2000)
    assert client.requests == []


def test_ledger_starts_at_given_spend():
    assert llm.Ledger(start=2.5).spent() == pytest.approx(2.5)
