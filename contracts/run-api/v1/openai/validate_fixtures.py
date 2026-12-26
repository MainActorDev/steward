"""Validate the OpenAI adapter's contract fixtures with the official Python client's own models (plan §16, r5 N5).

The JS client does not validate what it parses; the Python client does (pydantic, Literal enums), so a value outside
OpenAI's types (for example incomplete_details.reason: 'max_hold') would reach Python callers as an error. CI runs this
with the pinned `openai` package in its own virtualenv:

    python -m venv .venv-openai && .venv-openai/bin/pip install openai==3.76.1 pydantic==2.14.4
    .venv-openai/bin/python contracts/run-api/v1/openai/validate_fixtures.py

Every Response (bodies and stream events' `response`), stream event, conversation, item list and model in the fixtures
is validated; a negative control proves the validation is strict (a fixture with reason 'max_hold' must fail).
Exit 0 only when every fixture passes and the control fails as it must.
"""

import copy
import json
import pathlib
import sys

import openai
from openai.types import Model
from openai.types.conversations import Conversation, ConversationDeletedResource, ConversationItemList
from openai.types.responses import Response, ResponseStreamEvent
from pydantic import TypeAdapter, ValidationError

HERE = pathlib.Path(__file__).resolve().parent
EVENT = TypeAdapter(ResponseStreamEvent)


def check(name, body):
    """validate one answer body; returns how many objects were checked"""
    if not isinstance(body, dict):
        return 0
    if body.get("object") == "response":
        Response.model_validate(body)
        return 1
    if body.get("object") == "conversation":
        Conversation.model_validate(body)
        return 1
    if body.get("object") == "conversation.deleted":
        ConversationDeletedResource.model_validate(body)
        return 1
    if body.get("object") == "response.deleted":
        # the Python client returns None for responses.delete; the shape is the API reference's
        assert body == {"id": body["id"], "object": "response.deleted", "deleted": True}, f"{name}: response.deleted"
        return 1
    if body.get("object") == "list" and name.startswith("conversation-items"):
        ConversationItemList.model_validate(body)
        return 1
    if body.get("object") == "list" and name.startswith("models"):
        for m in body["data"]:
            Model.model_validate(m)
        return 1
    if "error" in body:
        e = body["error"]
        assert set(e) == {"message", "type", "param", "code"}, f"{name}: error keys {sorted(e)}"
        assert isinstance(e["message"], str) and isinstance(e["type"], str) and isinstance(e["code"], str), name
        return 1
    return 0


def main():
    files = sorted(HERE.glob("*.json"))
    checked = 0
    failures = []
    for f in files:
        fx = json.loads(f.read_text())
        name = f.stem
        try:
            res = fx["response"]
            for e in res.get("events", []):
                EVENT.validate_python(e)
                checked += 1
            checked += check(name, res.get("body"))
        except (ValidationError, AssertionError) as err:
            failures.append(f"{name}: {str(err).splitlines()[0]}")

    # the vendor field survives strict validation (reviewer r5)
    hold = json.loads((HERE / "response-incomplete-max-hold.json").read_text())["response"]["body"]
    try:
        r = Response.model_validate(hold)
        if r.incomplete_details is None or r.incomplete_details.reason is not None or (r.model_extra or {}).get("steward") != {"stopReason": "max_hold"}:
            failures.append("response-incomplete-max-hold: reason null and the steward field not kept")
    except ValidationError as err:
        failures.append(f"response-incomplete-max-hold (vendor field): {str(err).splitlines()[0]}")

    # negative control: the validation is strict, or this script proves nothing
    for label, mutate in (("reason 'max_hold'", lambda b: b["incomplete_details"].update(reason="max_hold")),
                          ("status 'bogus'", lambda b: b.update(status="bogus"))):
        bad = copy.deepcopy(hold)
        mutate(bad)
        try:
            Response.model_validate(bad)
            failures.append(f"control: {label} was accepted (the validation is not strict)")
        except ValidationError:
            pass

    print(f"openai {openai.__version__}: {len(files)} fixtures, {checked} objects validated, {len(failures)} failures")
    for line in failures:
        print("  " + line)
    return 1 if failures or not files else 0


if __name__ == "__main__":
    sys.exit(main())
