from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import traceback
from urllib.parse import urlsplit

from . import strategies as engine_api
from .workshop import encode_snapshot

ROUTE = "/api/workshop.json"


def create_api_server(snapshot, port, strategies=None):
    """Sert workshop.json et l'API du moteur (backend/API.md). `strategies` : données de load_strategies()."""
    payload = encode_snapshot(snapshot)
    data = strategies if strategies is not None else engine_api.load_strategies()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.serve()

        def do_HEAD(self):
            self.serve()

        def do_POST(self):
            self.serve()

        do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_POST

        def serve(self):
            url = urlsplit(self.path)
            if url.path == ROUTE:
                status, body = 200, payload
            elif url.path.startswith("/api/"):
                try:
                    status, body = engine_api.handle(data, url.path, url.query)
                    body = engine_api.encode(body)
                except Exception as error:
                    traceback.print_exc()
                    status, body = 500, engine_api.encode({"error": f"Erreur interne du backend : {type(error).__name__} : {error}"})
            else:
                self.reply(404, b'{"error":"Ressource introuvable"}')
                return
            if status == 200 and self.command not in ("GET", "HEAD"):
                self.reply(405, b"", allow="GET, HEAD")
            else:
                self.reply(status, body)

        def reply(self, status, body, allow=None):
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            if allow:
                self.send_header("Allow", allow)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)
