from __future__ import annotations

import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .config import PipelineSettings
from .pipeline import AudioPipelineRunner, TrackProcessingJob
from .security import verify_webhook_signature


def create_handler(settings: PipelineSettings, runner: AudioPipelineRunner) -> type[BaseHTTPRequestHandler]:
    class PipelineHttpHandler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/jobs":
                self.send_error(HTTPStatus.NOT_FOUND)
                return

            length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(length).decode("utf-8")
            ts = self.headers.get("x-spotke-timestamp")
            sig = self.headers.get("x-spotke-signature")

            if not verify_webhook_signature(raw_body, ts, sig, settings.webhook_secret):
                self.send_error(HTTPStatus.UNAUTHORIZED, "Assinatura HMAC invalida.")
                return

            job = TrackProcessingJob.from_dict(json.loads(raw_body))
            result = runner.process_track_job(job)

            encoded = json.dumps(result).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

    return PipelineHttpHandler


def main() -> None:  # pragma: no cover
    settings = PipelineSettings.from_env()
    runner = AudioPipelineRunner(settings=settings)
    server = ThreadingHTTPServer(("0.0.0.0", 8080), create_handler(settings, runner))
    server.serve_forever()


if __name__ == "__main__":  # pragma: no cover
    main()
