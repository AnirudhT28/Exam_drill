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
