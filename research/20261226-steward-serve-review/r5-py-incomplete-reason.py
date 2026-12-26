# r5: does the official Python client (openai 3.76.1, pydantic 2.14) reject or tolerate an unknown
# incomplete_details.reason ('max_hold') on a non-stream responses.create()? Also a strict pydantic validate.
import json, sys, threading, openai, pydantic
from http.server import BaseHTTPRequestHandler, HTTPServer
from openai.types.responses import Response
body = {"id": "resp_1", "object": "response", "created_at": 1, "status": "incomplete", "model": "agent",
        "output": [{"type": "message", "id": "m", "status": "incomplete", "role": "assistant",
                    "content": [{"type": "output_text", "text": "partial", "annotations": []}]}],
        "usage": None, "error": None, "incomplete_details": {"reason": "max_hold"}, "instructions": None, "metadata": {},
        "parallel_tool_calls": False, "temperature": None, "tool_choice": "auto", "tools": [], "top_p": None}
out = {"python": sys.version.split()[0], "openai": openai.__version__, "pydantic": pydantic.VERSION}
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("content-length", 0))); b = json.dumps(body).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
c = openai.OpenAI(api_key="x", base_url=f"http://127.0.0.1:{srv.server_address[1]}/v1", max_retries=0)
r = c.responses.create(model="agent", input="hi")
out["client"] = {"type": type(r).__name__, "status": r.status, "reason": r.incomplete_details.reason, "output_text": r.output_text}
try:
    Response.model_validate(body); out["strictValidate"] = "accepted"
except pydantic.ValidationError as e:
    out["strictValidate"] = {"rejected": e.errors()[0]["loc"], "type": e.errors()[0]["type"]}
# alternatives: a standard-valid shape that still carries the cause
alt = {}
for label, patch in [("reason null + extension field", {"incomplete_details": {"reason": None}, "steward": {"stopReason": "max_hold"}}),
                     ("reasoning_deadline_exceeded", {"incomplete_details": {"reason": "reasoning_deadline_exceeded"}})]:
    b = {**body, **patch}
    try:
        m = Response.model_validate(b); alt[label] = {"strictValidate": "accepted", "extraKept": getattr(m, "steward", None)}
    except pydantic.ValidationError as e:
        alt[label] = {"strictValidate": "rejected", "loc": e.errors()[0]["loc"]}
out["alternatives"] = alt
print(json.dumps(out, indent=1))
