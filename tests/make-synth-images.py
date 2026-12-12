"""Build the two PDFs the other agent used: an ICCBased JPEG image and an
ASCII85+Flate RGB image, each drawn on every page. Written by hand so the exact
dictionary shapes are known."""
import zlib, base64, struct, sys

def build(path, kind, pages=2, w=64, h=48):
    objs = {}
    if kind == 'icc-jpeg':
        with open('/tmp/ff/tests/samples/photo.jpg', 'rb') as f:
            jpg = f.read()
        # read the real size from the JPEG so the dictionary is honest
        i = 2
        while i < len(jpg):
            if jpg[i] != 0xFF:
                i += 1
                continue
            m = jpg[i + 1]
            if m in (0xC0, 0xC1, 0xC2):
                h = struct.unpack('>H', jpg[i + 5:i + 7])[0]
                w = struct.unpack('>H', jpg[i + 7:i + 9])[0]
                break
            if m in (0xD8, 0xD9):
                i += 2
                continue
            seglen = struct.unpack('>H', jpg[i + 2:i + 4])[0]
            i += 2 + seglen
        icc = zlib.compress(b'\x00' * 128)  # a placeholder profile body
        objs[4] = (b'<< /N 3 /Alternate /DeviceRGB /Length %d /Filter /FlateDecode >>\nstream\n' % len(icc)) + icc + b'\nendstream'
        objs[5] = (b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace [/ICCBased 4 0 R] '
                   b'/BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n' % (w, h, len(jpg))) + jpg + b'\nendstream'
    else:
        # a smooth RGB gradient, then ASCII85 over Flate
        raw = bytearray()
        for y in range(h):
            raw.append(0)  # PNG filter byte: none
            for x in range(w):
                raw += bytes([int(255 * x / w), int(255 * y / h), 128])
        comp = zlib.compress(bytes(raw))
        b85 = base64.a85encode(comp, adobe=False) + b'~>'
        objs[4] = b'null'
        objs[5] = (b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB '
                   b'/BitsPerComponent 8 /Filter [/ASCII85Decode /FlateDecode] '
                   b'/DecodeParms [null << /Predictor 15 /Colors 3 /Columns %d >>] /Length %d >>\nstream\n' % (w, h, w, len(b85))) + b85 + b'\nendstream'

    content = b'q 300 0 0 225 60 300 cm /Im0 Do Q'
    objs[6] = b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream'

    kids = []
    nxt = 7
    for _ in range(pages):
        objs[nxt] = (b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] '
                     b'/Resources << /XObject << /Im0 5 0 R >> >> /Contents 6 0 R >>')
        kids.append(nxt)
        nxt += 1
    objs[1] = b'<< /Type /Catalog /Pages 2 0 R >>'
    objs[2] = (b'<< /Type /Pages /Count %d /Kids [%s] >>' % (pages, b' '.join(b'%d 0 R' % k for k in kids)))
    objs[3] = b'<< /Type /Font >>'

    out = bytearray(b'%PDF-1.7\n')
    offsets = {}
    for num in sorted(objs):
        offsets[num] = len(out)
        out += b'%d 0 obj\n' % num + objs[num] + b'\nendobj\n'
    xref = len(out)
    maxn = max(objs) + 1
    out += b'xref\n0 %d\n' % maxn
    out += b'0000000000 65535 f \n'
    for num in range(1, maxn):
        if num in offsets:
            out += b'%010d 00000 n \n' % offsets[num]
        else:
            out += b'0000000000 65535 f \n'
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (maxn, xref)
    open(path, 'wb').write(bytes(out))
    print(path, len(out), 'bytes')

build('/tmp/ff/tests/samples/synth-icc-jpeg.pdf', 'icc-jpeg')
build('/tmp/ff/tests/samples/synth-a85-flate.pdf', 'a85-flate')
