# Build the offline package for isolated networks: python tools/package.py [out.zip]
# Layout:  RADR/RADR-START.bat, RADR-LAN-SHARE.bat, server.ps1, README.txt, MAINTENANCE.md, docs/...
import os, sys, zipfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, 'RADR-offline.zip')
CRLF = {'.bat', '.ps1', '.txt'}
def add(z, src, arc):
    data = open(src, 'rb').read()
    if os.path.splitext(src)[1].lower() in CRLF:  # Windows tools expect CRLF
        data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
    zi = zipfile.ZipInfo(arc, time.localtime(os.path.getmtime(src))[:6]); zi.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(zi, data)
n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in ['RADR-START.bat', 'RADR-LAN-SHARE.bat', 'server.ps1', 'README.txt']:
        add(z, os.path.join(root, 'offline', f), 'RADR/' + f); n += 1
    add(z, os.path.join(root, 'MAINTENANCE.md'), 'RADR/MAINTENANCE.md'); n += 1
    sha = os.environ.get('GITHUB_SHA', '')[:7] or 'local'
    zi = zipfile.ZipInfo('RADR/VERSION.txt', time.localtime()[:6])
    z.writestr(zi, 'RADR offline package\r\nbuilt ' + time.strftime('%Y-%m-%d %H:%M') + ' from commit ' + sha + '\r\n'); n += 1
    for d, _, files in os.walk(os.path.join(root, 'docs')):
        rel = os.path.relpath(d, root).replace(os.sep, '/')
        if '/sim/history' in rel: continue  # local save history belongs to each site
        for f in files:
            add(z, os.path.join(d, f), 'RADR/' + rel + '/' + f); n += 1
print(f'{out}: {n} files, {os.path.getsize(out) / 1e6:.1f} MB')
