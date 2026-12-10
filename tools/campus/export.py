# 캠퍼스 그림 내보내기: 바닥(base.png) + 부지 그림(b00~b19, empty0~2, dirt, cur) → extension/assets/campus/
import os, sys, random
sys.path.insert(0, os.path.dirname(__file__))
from bld import *
OUTDIR = os.path.join(os.path.dirname(__file__), '..', '..', 'extension', 'assets', 'campus')
os.makedirs(OUTDIR, exist_ok=True)
P = 52                                                                 #부지 간격 (부지 40 + 길 12)
W, H = 540, 330                                                        #바닥 그림 크기
OX, OY = 240, 70                                                       #월드 (0,0,0) 이 그려지는 화면 위치
TW, TH, TX, TY = 110, 124, 55, 46                                      #부지 그림 크기와 부지 모서리 위치

#바닥: 땅·길·가로등·사람 (건물은 부지 그림으로 따로 올림)
g = Iso(W, H, OX, OY, None)
rnd = random.Random(5)
g.poly([(-6,-6,-3),(5*P+2,-6,-3),(5*P+2,4*P+2,-3),(-6,4*P+2,-3)], hx('#7FB861'))
g.poly([(-6,4*P+2,-3),(5*P+2,4*P+2,-3),(5*P+2,4*P+2,-9),(-6,4*P+2,-9)], hx('#8A6A4A'))
g.poly([(5*P+2,-6,-3),(5*P+2,4*P+2,-3),(5*P+2,4*P+2,-9),(5*P+2,-6,-9)], hx('#6E523A'))
g.flat(-6,-6,0,5*P+8,4*P+8,'#E6D3AE',None)
for i in range(5):
    for j in range(4): g.flat(i*P,j*P,0,40,40,'#8CC66D',None)
for i in range(6):
    for j in range(5):
        if rnd.random() < .55: g.lamp(i*P-6, j*P-6)
for k in range(18):
    i, j = rnd.randint(0,4), rnd.randint(0,3); c = rnd.choice(['#2563EB','#F97316','#DB2777','#16A34A','#FACC15'])
    if rnd.random() < .5: g.person(i*P+rnd.randint(0,40), j*P-6+rnd.random()*3, c)
    else: g.person(i*P-6+rnd.random()*3, j*P+rnd.randint(0,40), c)
g.im.save(os.path.join(OUTDIR, 'base.png'))

def tile(name, fn):
    t = Iso(TW, TH, TX, TY, None); fn(t, 0, 0); t.im.save(os.path.join(OUTDIR, name + '.png'))
for i, (n, f) in enumerate(B): tile(f'b{i:02d}', f)
tile('cur', 공사중)
def empty(seed):
    def f(t, x, y):
        r = random.Random(seed)
        for k in range(r.randint(1, 3)): t.tree(x+8+r.randint(0,24), y+8+r.randint(0,24), big=r.choice([.7,.9]))
    return f
for k in range(3): tile(f'empty{k}', empty(k + 1))
def dirt(t, x, y):                                                     #F 학점 주: 공사가 멈춘 흙바닥
    t.flat(x+3,y+3,0,34,34,'#B08A5A',OUT)
    for (a,b) in [(8,10),(26,8),(14,24),(30,28),(20,16)]:
        X, Y = t.p(x+a, y+b, 0); t.px(X, Y-2, '#6B8E3A', 1, 2); t.px(X+1, Y-3, '#6B8E3A', 1, 3)
    X, Y = t.p(x+20, y+20, 0); t.d.polygon([(X-3,Y),(X+3,Y),(X,Y-8)], fill=hx('#F97316'), outline=OUT); t.px(X-1, Y-5, '#FFFFFF', 3, 1)
tile('dirt', dirt)
print('saved to', os.path.abspath(OUTDIR))
