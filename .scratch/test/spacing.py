"""Measure visible gaps from exported COROS time PNGs, independent of the editor."""
from io import BytesIO
from pathlib import Path
from itertools import product
from math import hypot
from sys import argv
from zipfile import ZipFile
import re
from PIL import Image

def measure(z, width):
    prefix = f"watchface_{width}x{width}/"
    cfg = dict(re.findall(r"^\[(.*?)\]=(.*)$", z.read(prefix+"config.txt").decode("gbk","replace").replace("\r",""),re.M))
    def png(path):
        return Image.open(BytesIO(z.read(prefix+path))).convert("RGBA")
    assert not cfg["time_center_polygon_icon1"] and png("icon/cen.png").getbbox() is None
    assert cfg["control_hr_rect"]==cfg["control_kcal_rect"]!=""
    sign = png("icon/negative.png")
    assert sign.getbbox() and all(rgb[:3]==(255,255,255) for rgb in sign.getdata() if rgb[3])
    slots, safety = [], width/2
    baseline = "--baseline" in argv
    one = None
    for part in ("hour_high","hour_low","minute_high","minute_low"):
        x,y = map(int, cfg[f"time_{part}_pos"].strip("{}").split(","))
        folder = cfg[f"time_{part}_font"]
        digits = []
        for n in range(10):
            alpha = png(f"{folder}/{n:02}.png").getchannel('A')
            mask = alpha.point(lambda a: 255 if a>=96 else 0)
            l,t,r,b = mask.getbbox()
            # On each scanline only the two extremes can be farthest
            # from the dial centre. Test the actual ink, including corners.
            for iy in range(t,b):
                line = mask.crop((0,iy,mask.width,iy+1)).getbbox()
                if not line: continue
                for ix in (line[0],line[2]-1):
                    safety = min(safety, width/2-hypot(x+ix+.5-width/2,y+iy+.5-width/2))
            if n==1:
                def interval(frac):
                    iy=int(alpha.height*frac)
                    ink=[i for i in range(alpha.width) if alpha.getpixel((i,iy))>=128]
                    return ink[0],ink[-1]
                stem,foot = interval(.50),interval(.78)
                one = (stem[0]-foot[0],foot[1]-stem[1])
                if not baseline:
                    assert one[0]==one[1] and one[0]>0, (width,part,one)
            digits.append((x+l,x+r))
        slots.append(digits)
    gaps, times = [], []
    for digits in product(range(10), repeat=4):
        boxes = [s[d] for s,d in zip(slots,digits)]
        row = tuple(right[0]-left[1] for left,right in zip(boxes,boxes[1:]))
        gaps.append(row)
        if digits[0]*10+digits[1]<24 and digits[2]<6:
            times.append(row)
    assert len(times)==1440 and len(gaps)==10000
    print(width, "foot",one,"margin",round(safety,2),"20:15",gaps[2015],
          "10000 combinations",[(min(g),max(g)) for g in zip(*gaps)],
          "1440 times",[(min(g),max(g)) for g in zip(*times)])
    if not baseline:
        assert safety>0
        for a,b,c in gaps:
            assert min(a,b,c) >= .018*width
            assert max(a,b,c) <= .066*width
            assert max(a,b,c)-min(a,b,c) <= .04*width
        assert gaps[2015][1] > max(gaps[2015][::2])

for name in argv[1:]:
    if name.startswith("--"): continue
    print(Path(name).parent.name)
    with ZipFile(name) as z:
        for w in (240,260,280,800):
            measure(z,w)
