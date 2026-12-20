import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
from service import dispatch, jobs, run_import

class Handler(BaseHTTPRequestHandler):
    def response(self, status, data):
        output = json.dumps(data).encode('utf-8')
        self.send_response(status)
        if self.headers.get('Origin') == os.environ.get('ALLOWED_ORIGIN', 'http://localhost:3000'):
            self.send_header('Access-Control-Allow-Origin', self.headers['Origin'])
            self.send_header('Vary', 'Origin')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(output)))
        self.end_headers(); self.wfile.write(output)
    def do_OPTIONS(self): self.response(204, {})
    def do_POST(self):
        if self.headers.get('Origin') and self.headers['Origin'] != os.environ.get('ALLOWED_ORIGIN', 'http://localhost:3000'):
            self.response(403, {'error': 'Origin not allowed.'}); return
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size < 1 or size > 2 * 1024 * 1024:
                self.response(413, {'error': 'Invalid request size.'}); return
            body = json.loads(self.rfile.read(size))
            status, result = dispatch(self.path, body)
            self.response(status, result)
        except (ValueError, KeyError, TypeError) as exc:
            self.response(400, {'error': str(exc)})
        except Exception:
            self.response(500, {'error': 'The request could not be completed.'})
    def log_message(self, format, *args):
        pass

if __name__ == '__main__':
    os.environ.setdefault('S3_ENDPOINT', 'http://127.0.0.1:4566')
    os.environ.setdefault('AWS_ACCESS_KEY_ID', 'test')
    os.environ.setdefault('AWS_SECRET_ACCESS_KEY', 'test')
    port = int(os.environ.get('SOLVER_PORT', '5000'))
    print(f'Baithak solver API at http://localhost:{port}', flush=True)
    # Finish imports a previous run left queued or half-done.
    threading.Thread(target=lambda: jobs().recover(os.urandom(8).hex(), run_import), daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
