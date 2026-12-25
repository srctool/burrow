# THROWAWAY spike S4: writes big.pdf, 200 pages of noise, about 50 MB.
import os

n, w = 200, 295
kids = " ".join(f"{3 + i * 3} 0 R" for i in range(n))
objs = [b"<< /Type /Catalog /Pages 2 0 R >>", f"<< /Type /Pages /Count {n} /Kids [{kids}] >>".encode()]
for i in range(n):
    p = 3 + i * 3
    objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 600] /Contents {p + 1} 0 R /Resources << /XObject << /I {p + 2} 0 R >> >> >>".encode())
    c = b"q 600 0 0 600 0 0 cm /I Do Q"
    objs.append(b"<< /Length %d >>\nstream\n" % len(c) + c + b"\nendstream")
    d = os.urandom(w * w * 3)
    objs.append(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length %d >>\nstream\n" % (w, w, len(d)) + d + b"\nendstream")
out, off = bytearray(b"%PDF-1.7\n"), []
for i, o in enumerate(objs, 1):
    off.append(len(out))
    out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
x = len(out)
out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in off)
out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "big.pdf"), "wb").write(out)
