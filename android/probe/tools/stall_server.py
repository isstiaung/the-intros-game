"""Serves the probe's test tracks the way a bad party Wi-Fi would.

Every request (and every Range request a seek makes) gets about HEAD_S seconds
of audio at once, then nothing for STALL_S seconds, then the rest. So a clue
starting at 0:00 should play ~HEAD_S seconds, stall, then carry on.

usage: python3 -I stall_server.py <dir> [port] [head_s] [stall_s]
"""
import http.server
import os
import re
import sys
import time

ROOT = sys.argv[1]
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
HEAD_S = float(sys.argv[3]) if len(sys.argv) > 3 else 1.5
STALL_S = float(sys.argv[4]) if len(sys.argv) > 4 else 2.5
BYTES_PER_S = 128_000 // 8


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def do_GET(self):
        name = os.path.basename(self.path.split("?")[0])
        path = os.path.join(ROOT, name)
        if name == "stall.m3u":
            host = self.headers.get("Host", "localhost:%d" % PORT)
            lines = ["#EXTM3U"]
            for i in range(1, 7):
                lines += ["#EXTINF:25,Probe Tone - Stall Test %d" % i,
                          "http://%s/intros-test-%d.mp3" % (host, i)]
            body = ("\n".join(lines) + "\n").encode()
            self.send_response(200)
            self.send_header("Content-Type", "audio/x-mpegurl")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if not os.path.isfile(path):
            self.send_error(404)
            return
        data = open(path, "rb").read()
        start, end = 0, len(data) - 1
        m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if m:
            if m.group(1):
                start = int(m.group(1))
            if m.group(2):
                end = int(m.group(2))
            self.send_response(206)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, len(data)))
        else:
            self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        body = data[start:end + 1]
        head = int(HEAD_S * BYTES_PER_S)
        try:
            self.wfile.write(body[:head])
            self.wfile.flush()
            time.sleep(STALL_S)
            self.wfile.write(body[head:])
        except (BrokenPipeError, ConnectionResetError):
            pass


http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
