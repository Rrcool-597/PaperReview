"""Check embedded PDF bytes and compare independent PDFium renders with browser canvases."""
from pathlib import Path
import base64
import hashlib
import json
import sys
import numpy as np
from PIL import Image, ImageFilter, ImageChops, ImageStat
import pypdfium2 as pdfium

src, html, folder = map(Path, sys.argv[1:4])
pdf = pdfium.PdfDocument(src)
raw = html.read_bytes().split(b'<script id="pdf" type="application/octet-stream">',1)[1].split(b'</script>',1)[0]
assert base64.b64decode(raw,validate=True)==src.read_bytes(), "PDF bytes changed"

def ink(image):
    # Blur subpixel differences in antialiasing, then measure the layout at 1/4 resolution.
    soft=image.convert('L').filter(ImageFilter.GaussianBlur(1.25))
    return 255.-np.asarray(soft.resize((image.width//4,image.height//4),Image.Resampling.BOX),dtype=np.float32)

data = []
for i in range(len(pdf)):
    p = pdf[i]
    shot=Image.open(folder/f'{i+1}.png').convert('RGB')
    assert abs(shot.height - shot.width*p.get_height()/p.get_width()) < 2
    ref=p.render(scale=shot.width/p.get_width()).to_pil().convert('RGB').crop((0,0,*shot.size))
    a,b=ink(shot),ink(ref)
    corr=(np.corrcoef(a.ravel(),b.ravel())[0,1] if min(a.std(),b.std())>0
          else float(np.max(np.abs(a-b))<1.5))
    mean=np.mean(ImageStat.Stat(ImageChops.difference(shot,ref)).mean)
    # Locate suspicious missing/unexpected patches, including figure and equation fragments.
    rows,cols=a.shape
    def tiled(x):
        return x[:rows//10*10,:cols//10*10].reshape(rows//10,10,cols//10,10).mean((1,3))
    u,v=tiled(a),tiled(b)
    missing=int(np.count_nonzero((u<.2*v)&(v>12)))
    extra=int(np.count_nonzero((v<.2*u)&(u>12)))
    data.append(dict(page=i+1,width=shot.width,height=shot.height,correlation=round(float(corr),6),
                     mean_rgb_difference=round(float(mean),4),missing=missing,extra=extra))
    p.close()
report=dict(pdf_sha256=hashlib.sha256(src.read_bytes()).hexdigest(),pages=data)
(folder/'verification.json').write_text(json.dumps(report,indent=2))
print('Exact embedded PDF. Pages:',len(data),'minimum luminance correlation', min(d['correlation'] for d in data))
print('Weakest 4:',sorted(data,key=lambda d:d['correlation'])[:4])
print('Check region coverage:',[d for d in data if d['missing']+d['extra']])
if min(d['correlation'] for d in data)<.975 or any(d['missing']+d['extra']>3 for d in data):
    raise SystemExit('Flagged for closer visual review')
