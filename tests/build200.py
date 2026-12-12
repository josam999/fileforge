"""A single-page PDF whose only content is a 216 MB image, so the file itself is
about 200 MB. Built by hand so the size is predictable."""
import os, zlib, struct

W, H = 9000, 8000
raw = os.urandom(W * H * 3)          # incompressible on purpose
comp = zlib.compress(raw, 1)
del raw
with open('/tmp/huge200.pdf', 'wb') as f:
    f.write(b'%PDF-1.7\n')
    off = {}
    off[1] = f.tell(); f.write(b'1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
    off[2] = f.tell(); f.write(b'2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n')
    off[3] = f.tell(); f.write(b'3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n')
    content = b'q 595 0 0 842 0 0 cm /Im0 Do Q'
    off[4] = f.tell(); f.write(b'4 0 obj\n<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream\nendobj\n')
    off[5] = f.tell()
    f.write(b'5 0 obj\n<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n' % (W, H, len(comp)))
    f.write(comp)
    f.write(b'\nendstream\nendobj\n')
    xref = f.tell()
    f.write(b'xref\n0 6\n0000000000 65535 f \n')
    for i in range(1, 6):
        f.write(b'%010d 00000 n \n' % off[i])
    f.write(b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % xref)
print('size', os.path.getsize('/tmp/huge200.pdf'))
