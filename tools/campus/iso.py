# BUILD 대학교 캠퍼스 픽셀 아트 — 아이소메트릭 그리기 도구 (python3 tools/campus/export.py 로 extension/assets/campus/*.png 생성)
from PIL import Image, ImageDraw
import random, math
OUT=(43,34,64)
def sh(c,f): return tuple(max(0,min(255,int(v*f))) for v in c[:3])
def hx(s): s=s.lstrip('#'); return tuple(int(s[i:i+2],16) for i in (0,2,4))

class Iso:
    def __init__(s,W,H,ox,oy,bg):
        s.im=Image.new('RGBA',(W,H),(0,0,0,0) if bg is None else hx(bg)+(255,)); s.d=ImageDraw.Draw(s.im); s.ox=ox; s.oy=oy
    def p(s,x,y,z): return (round(s.ox+(x-y)), round(s.oy+(x+y)/2-z))
    def poly(s,pts,fill,outline=OUT):
        q=[s.p(*a) for a in pts]; s.d.polygon(q,fill=fill,outline=outline)
    def box(s,x,y,z,w,d,h,col,out=OUT,top=None):
        c=hx(col) if isinstance(col,str) else col
        t=hx(top) if isinstance(top,str) else (top or sh(c,1.18))
        s.poly([(x,y+d,z),(x+w,y+d,z),(x+w,y+d,z+h),(x,y+d,z+h)],c,out)
        s.poly([(x+w,y,z),(x+w,y+d,z),(x+w,y+d,z+h),(x+w,y,z+h)],sh(c,.78),out)
        s.poly([(x,y,z+h),(x+w,y,z+h),(x+w,y+d,z+h),(x,y+d,z+h)],t,out)
    def flat(s,x,y,z,w,d,col,out=None):
        c=hx(col) if isinstance(col,str) else col
        s.poly([(x,y,z),(x+w,y,z),(x+w,y+d,z),(x,y+d,z)],c,out)
    def winL(s,x,y,z,w,d,h,col='#3B5BA9',cw=2,ch=3,gx=5,gz=7,z0=4,margin=3,lit=None):
        c=hx(col)
        rows=int((h-z0-2)//gz)+1
        for r in range(rows):
            zz=z+z0+r*gz
            if zz+ch>z+h-2: break
            u=margin
            while u+cw<=w-margin+0.01:
                s.poly([(x+u,y+d,zz),(x+u+cw,y+d,zz),(x+u+cw,y+d,zz+ch),(x+u,y+d,zz+ch)],c,None); u+=gx
            u=margin
            while u+cw<=d-margin+0.01:
                s.poly([(x+w,y+u,zz),(x+w,y+u+cw,zz),(x+w,y+u+cw,zz+ch),(x+w,y+u,zz+ch)],sh(c,.8),None); u+=gx
    def gable(s,x,y,z,w,d,h,col):
        #용마루가 x 방향
        c=hx(col); m=y+d/2
        s.poly([(x,y+d,z),(x+w,y+d,z),(x+w,m,z+h),(x,m,z+h)],sh(c,1.1))
        s.poly([(x,y,z),(x+w,y,z),(x+w,m,z+h),(x,m,z+h)],sh(c,.9))
        s.poly([(x+w,y,z),(x+w,y+d,z),(x+w,m,z+h)],sh(c,.7))
    def hip(s,x,y,z,w,d,h,col):
        c=hx(col); cx,cy=x+w/2,y+d/2
        s.poly([(x,y+d,z),(x+w,y+d,z),(cx,cy,z+h)],sh(c,1.05))
        s.poly([(x+w,y,z),(x+w,y+d,z),(cx,cy,z+h)],sh(c,.8))
    def ell(s,cx,cy,z,rx,ry,col,out=OUT):
        X,Y=s.p(cx,cy,z); s.d.ellipse([X-rx,Y-ry,X+rx,Y+ry],fill=hx(col) if isinstance(col,str) else col,outline=out)
    def dome(s,cx,cy,z,r,col):
        X,Y=s.p(cx,cy,z); c=hx(col)
        s.d.pieslice([X-r,Y-r,X+r,Y+r],180,360,fill=c,outline=OUT)
        s.d.ellipse([X-r,Y-r//2,X+r,Y+r//2],fill=sh(c,.8),outline=OUT)
        s.d.pieslice([X-r,Y-r-0,X+r,Y+r],180,360,fill=c,outline=OUT)
        s.d.line([X-r+2,Y-1,X+r-2,Y-1],fill=sh(c,.75))
        s.d.ellipse([X-r//2,Y-r+2,X-r//2+3,Y-r+4],fill=sh(c,1.35))
    def cyl(s,cx,cy,z,r,h,col):
        X,Y=s.p(cx,cy,z); c=hx(col); ry=r//2
        s.d.rectangle([X-r,Y-h,X+r,Y],fill=c)
        s.d.rectangle([X,Y-h,X+r,Y],fill=sh(c,.8))
        s.d.ellipse([X-r,Y-ry,X+r,Y+ry],fill=sh(c,.8),outline=OUT)
        s.d.rectangle([X-r+1,Y-h,X+r-1,Y],fill=c); s.d.rectangle([X+1,Y-h,X+r-1,Y],fill=sh(c,.8))
        s.d.line([X-r,Y-h,X-r,Y],fill=OUT); s.d.line([X+r,Y-h,X+r,Y],fill=OUT)
        s.d.ellipse([X-r,Y-h-ry,X+r,Y-h+ry],fill=sh(c,1.15),outline=OUT)
    def px(s,X,Y,col,w=1,h=1): s.d.rectangle([X,Y,X+w-1,Y+h-1],fill=hx(col) if isinstance(col,str) else col)
    def tree(s,x,y,z=0,big=1.0,col='#4E9A4E'):
        X,Y=s.p(x,y,z); c=hx(col); r=int(6*big)
        s.px(X-1,Y-6,'#6B4A2E',2,6)
        s.d.ellipse([X-r,Y-6-2*r,X+r,Y-6],fill=sh(c,.85),outline=OUT)
        s.d.ellipse([X-r+1,Y-6-2*r+1,X+r-3,Y-6-3],fill=c)
        s.d.ellipse([X-r//2,Y-6-2*r+2,X,Y-6-r],fill=sh(c,1.25))
    def lamp(s,x,y,z=0):
        X,Y=s.p(x,y,z); s.px(X,Y-12,'#3A3550',1,12); s.px(X-1,Y-14,'#FACC15',3,2); s.px(X,Y-15,'#FFF3B0')
    def person(s,x,y,shirt):
        X,Y=s.p(x,y,0); s.px(X,Y-6,'#F2C9A0',2,2); s.px(X,Y-4,shirt,2,3); s.px(X,Y-1,'#2B2240',2,1)
    def flag(s,x,y,z,col='#E11D48',h=14):
        X,Y=s.p(x,y,z); s.px(X,Y-h,'#3A3550',1,h); s.px(X+1,Y-h,col,6,3); s.px(X+1,Y-h+3,sh(hx(col),.75),6,1); s.px(X-1,Y-h-1,'#FACC15',3,1)
    def bench(s,x,y):
        X,Y=s.p(x,y,0); s.px(X-3,Y-3,'#8B5A2B',7,2); s.px(X-3,Y-1,'#2B2240',1,1); s.px(X+3,Y-1,'#2B2240',1,1)
