# Loopback servers for scripts/test-native-strict-http.sh: POST /<code> on the origin answers <code> with a
# Location on the target, and every request either server receives is appended to the log file.
import http.server
import sys
import threading

origin_port, target_port, log_path = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
lock = threading.Lock()


def record(line):
    with lock, open(log_path, 'a') as log:
        log.write(line + '\n')


class Origin(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode()
        record(f'origin {self.command} {self.path} {body}')
        self.send_response(int(self.path.strip('/')))
        self.send_header('Location', f'http://127.0.0.1:{target_port}/target')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def log_message(self, *args):
        pass


class Target(http.server.BaseHTTPRequestHandler):
    def handle_one_request(self):
        self.raw_requestline = self.rfile.readline(65537)
        if self.raw_requestline:
            record(f'target {self.raw_requestline.decode().strip()}')
        self.close_connection = True

    def log_message(self, *args):
        pass


target = http.server.ThreadingHTTPServer(('127.0.0.1', target_port), Target)
threading.Thread(target=target.serve_forever, daemon=True).start()
http.server.ThreadingHTTPServer(('127.0.0.1', origin_port), Origin).serve_forever()
