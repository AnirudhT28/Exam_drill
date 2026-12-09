"""One structured-output request to Claude, with a spend ledger."""
import base64
import json
import threading
import time

import anthropic

MODEL = "claude-opus-5-5"
BUDGET = 15.0  # dollars
PRICE_IN, PRICE_OUT = 4.00, 20.00  # dollars per million tokens
MAX_TOKENS = 64000


class StoppedEarly(Exception):
    def __init__(self, reason):
        super().__init__("stopped with %s" % reason)
        self.reason = reason


class OverBudget(Exception):
    pass


class Ledger:
    """Running total of spend and request seconds; safe to share across threads."""

    def __init__(self):
        self._lock = threading.Lock()
        self._dollars = 0.0
        self._seconds = 0.0

    def record(self, usage_in, usage_out, seconds):
        with self._lock:
            self._dollars += usage_in / 1e6 * PRICE_IN + usage_out / 1e6 * PRICE_OUT
            self._seconds += seconds

    def spent(self):
        return self._dollars

    def seconds(self):
        return self._seconds


_client = None


def _get_client():
    global _client
    if _client is None:
        _client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY
    return _client


def image_block(png_path):
    with open(png_path, "rb") as f:
        data = base64.standard_b64encode(f.read()).decode("ascii")
    return {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}}


def ask(content, schema, ledger, effort="medium"):
    """Send `content` as one user turn; return the parsed JSON reply."""
    if ledger.spent() >= BUDGET:
        raise OverBudget("spent $%.2f of $%.2f" % (ledger.spent(), BUDGET))
    start = time.time()
    with _get_client().messages.stream(
        model=MODEL,
        max_tokens=MAX_TOKENS,
        output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        messages=[{"role": "user", "content": content}],
    ) as stream:
        message = stream.get_final_message()
    ledger.record(message.usage.input_tokens, message.usage.output_tokens, time.time() - start)
    if message.stop_reason != "end_turn":
        raise StoppedEarly(message.stop_reason)
    text = next(b.text for b in message.content if b.type == "text")
    return json.loads(text)
