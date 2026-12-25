# THROWAWAY: serves this folder, with Croft's view CSP on the framed view.
import http.server, functools, os
O="http://localhost:4719"
CSP=("default-src 'none'; script-src 'self' %s; style-src 'self' 'unsafe-inline'; img-src 'self' %s data: blob:; "
     "media-src 'self' blob:; font-src 'self' %s; connect-src 'none'; frame-src 'none'; object-src 'none'; "
     "worker-src 'none'; base-uri 'none'; form-action 'none'")%(O,O,O)
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map={**http.server.SimpleHTTPRequestHandler.extensions_map,".mjs":"text/javascript"}
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin","*")
        if self.path.startswith("/view."): self.send_header("Content-Security-Policy",CSP)
        super().end_headers()
d=os.path.dirname(os.path.abspath(__file__))
http.server.ThreadingHTTPServer(("127.0.0.1",4719),functools.partial(H,directory=d)).serve_forever()
