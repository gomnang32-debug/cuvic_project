# 건물 20종 + 공사 중 (각 건물은 40×40 부지 안에 그림)
from iso import *
CREAM='#F1DFBF'; BRICK='#C0604A'; GLASS='#79A9DA'; WHITE='#EEF0F5'; GRAY='#9CA3B5'
def plate(g,x,y,w=40,d=40,col='#D9A36B'):
    g.flat(x,y,0,w,d,col,OUT)
    c=hx(col); 
    for k in range(4,w,8): g.poly([(x+k,y,0),(x+k+0.01,y,0),(x+k,y+d,0),(x+k-0.01,y+d,0)],None,sh(c,.82))
    for k in range(4,d,8): g.poly([(x,y+k,0),(x,y+k+0.01,0),(x+w,y+k,0),(x+w,y+k-0.01,0)],None,sh(c,.82))
def grass(g,x,y,w=40,d=40): g.flat(x,y,0,w,d,'#8CC66D',OUT)

def 본관(g,x,y):
    plate(g,x,y); g.box(x+4,y+8,0,32,22,18,CREAM); g.winL(x+4,y+8,0,32,22,18)
    g.box(x+14,y+12,18,12,12,14,CREAM); g.winL(x+14,y+12,18,12,12,14,z0=3)
    X,Y=g.p(x+20,y+24,26); g.d.ellipse([X-3,Y-3,X+3,Y+3],fill=hx('#FFFFFF'),outline=OUT); g.px(X,Y-2,'#2B2240',1,3); g.px(X,Y,'#2B2240',2,1)
    g.hip(x+14,y+12,32,12,12,8,'#3D4E8A'); g.flag(x+20,y+18,40,'#1D4ED8',10)
    g.box(x+16,y+30,0,8,4,8,'#E5CDA4'); g.lamp(x+8,y+36); g.lamp(x+32,y+36)
def 도서관(g,x,y):
    plate(g,x,y,col='#CDB4E0'); g.box(x+5,y+8,0,30,24,16,CREAM)
    for k in range(6): g.box(x+7+k*5,y+31,0,2,2,14,'#FFFFFF')
    g.box(x+5,y+31,14,30,3,3,'#E8D5B0'); g.dome(x+20,y+20,16,10,'#4E9A6A'); g.flag(x+20,y+20,26,'#FACC15',8)
    g.tree(x+2,y+36,big=.8); g.bench(x+30,y+38)
def 공학관(g,x,y):
    plate(g,x,y,col='#B8C4D6'); g.box(x+8,y+8,0,24,24,46,GLASS); g.winL(x+8,y+8,0,24,24,46,'#D8ECFF',cw=3,ch=4,gx=6,gz=6,z0=3)
    g.box(x+14,y+14,46,12,12,6,'#5E7FA6'); X,Y=g.p(x+20,y+20,52); g.px(X,Y-8,'#3A3550',1,8); g.px(X-1,Y-9,'#E11D48',3,2)
    g.box(x+2,y+30,0,8,8,8,'#5E7FA6')
def 자연과학관(g,x,y):
    grass(g,x,y); g.box(x+4,y+10,0,32,20,16,BRICK); g.winL(x+4,y+10,0,32,20,16,'#F6E7C8')
    g.gable(x+4,y+10,16,32,20,8,'#6C7A89'); g.box(x+10,y+16,22,10,6,5,'#BFE7D0',out=OUT)
    for k in range(3): g.tree(x+6+k*12,y+36,big=.7,col='#3F8F4F')
def 인문관(g,x,y):
    grass(g,x,y); g.box(x+6,y+6,0,28,26,20,'#B5523F'); g.winL(x+6,y+6,0,28,26,20,'#F6E7C8',gz=8)
    g.gable(x+6,y+6,20,28,26,10,'#4A3A5A')
    for k in range(5): X,Y=g.p(x+8+k*5,y+32,2+(k%3)*4); g.px(X,Y-6,'#3F8F4F',3,6)
    g.box(x+17,y+32,0,6,3,8,'#8B4A3A'); g.tree(x+36,y+36,big=.8)
def 경영관(g,x,y):
    plate(g,x,y,col='#C9C3B6'); g.box(x+6,y+8,0,28,24,34,'#5B6B8C'); g.winL(x+6,y+8,0,28,24,34,'#A9D3F5',cw=3,ch=3,gx=5,gz=5,z0=3)
    g.box(x+12,y+14,34,16,12,5,'#E6B84C'); g.box(x+16,y+17,39,8,6,4,'#F3D27A')
    g.lamp(x+4,y+36); g.person(x+30,y+38,'#2563EB')
def 학생회관(g,x,y):
    plate(g,x,y); g.box(x+3,y+10,0,34,22,14,'#F4C9A8'); g.winL(x+3,y+10,0,34,22,14,'#5B4B8A')
    for k,c in enumerate(['#E11D48','#FACC15','#22C55E','#3B82F6']):
        X,Y=g.p(x+8+k*7,y+14,14); g.px(X,Y-7,'#3A3550',1,7); g.d.polygon([(X-4,Y-7),(X+5,Y-7),(X,Y-10)],fill=hx(c),outline=OUT)
    for k,c in enumerate(['#E11D48','#3B82F6','#FACC15']):
        X,Y=g.p(x+8+k*10,y+32,10); g.px(X,Y,c,3,6)
    g.person(x+12,y+38,'#DB2777'); g.person(x+26,y+37,'#16A34A')
def 기숙사(g,x,y):
    grass(g,x,y); g.box(x+8,y+6,0,24,20,40,'#E9B98B'); g.winL(x+8,y+6,0,24,20,40,'#4B3A6A',gz=6,z0=3)
    for r in range(6):
        X,Y=g.p(x+8,y+26,4+r*6); X2,Y2=g.p(x+32,y+26,4+r*6); g.d.line([X,Y,X2,Y2],fill=hx('#FFFFFF'))
    g.hip(x+8,y+6,40,24,20,6,'#B44B4B'); g.tree(x+4,y+34,big=.8); g.bench(x+30,y+36)
def 기숙사2(g,x,y):
    grass(g,x,y); g.box(x+4,y+4,0,14,30,30,'#D5DCE8'); g.winL(x+4,y+4,0,14,30,30,'#36507A',gz=6,z0=3)
    g.box(x+18,y+20,0,18,14,22,'#D5DCE8'); g.winL(x+18,y+20,0,18,14,22,'#36507A',gz=6,z0=3)
    g.flat(x+4,y+4,30,14,30,'#7DA1C4',OUT); g.flat(x+18,y+20,22,18,14,'#7DA1C4',OUT)
    g.tree(x+30,y+8,big=.9)
def 체육관(g,x,y):
    plate(g,x,y,col='#B8C4D6'); g.box(x+3,y+8,0,34,26,12,'#F2F2F2'); g.winL(x+3,y+8,0,34,26,12,'#E07A3A',cw=4,ch=2,gx=7,z0=6)
    for k in range(7):
        h=[2,5,7,8,7,5,2][k]; g.box(x+3,y+8+k*26/7,12,34,26/7,h,'#E0782E')
    g.box(x+16,y+33,0,8,2,7,'#7C2D12')
def 대강당(g,x,y):
    plate(g,x,y); g.box(x+4,y+6,0,32,24,20,'#F3E9DA'); g.winL(x+4,y+6,0,32,24,20,'#7A3B4F',gz=9)
    g.gable(x+4,y+6,20,32,24,10,'#9F2D46')
    for k in range(4): g.box(x+10+k*6,y+31,0,2,2,16,'#FFFFFF')
    g.box(x+8,y+30,16,24,4,3,'#E8D5B0'); g.flag(x+38,y+36,0,'#E11D48',16)
def 미술관(g,x,y):
    plate(g,x,y,col='#E7E5E4'); g.box(x+4,y+8,0,22,26,14,'#FAFAF9'); g.box(x+5,y+33,2,8,1,8,'#F472B6',out=None)
    X,Y=g.p(x+32,y+26,0)
    g.poly([(x+24,y+22,0),(x+38,y+22,0),(x+38,y+36,0),(x+24,y+36,0)],hx('#BAE6FD'))
    a=g.p(x+24,y+36,0); b=g.p(x+38,y+36,0); c=g.p(x+38,y+22,0); t=g.p(x+31,y+29,16)
    g.d.polygon([a,b,t],fill=hx('#7DD3FC'),outline=OUT); g.d.polygon([b,c,t],fill=hx('#38BDF8'),outline=OUT)
    g.d.line([t,(t[0],a[1])],fill=hx('#E0F2FE'))
    g.box(x+8,y+12,14,6,6,6,'#FACC15')
def 음악관(g,x,y):
    grass(g,x,y); g.box(x+5,y+8,0,30,24,14,'#F5EEF8'); g.winL(x+5,y+8,0,30,24,14,'#7E22CE')
    g.flat(x+5,y+8,14,30,24,'#FFFFFF',OUT)
    for k in range(0,30,4): g.flat(x+6+k,y+9,14,2,13,'#2B2240',None)
    X,Y=g.p(x+36,y+36,0)
    for k,c in enumerate(['#7E22CE','#DB2777']): g.px(X-10+k*6,Y-14-k*3,c,2,2); g.px(X-9+k*6,Y-20-k*3,c,1,6)
def 천문대(g,x,y):
    grass(g,x,y); g.box(x+6,y+14,0,20,20,12,'#CBD5E1'); g.winL(x+6,y+14,0,20,20,12,'#334155')
    g.cyl(x+26,y+12,0,9,22,'#E2E8F0'); g.dome(x+26,y+12,22,10,'#94A3B8')
    X,Y=g.p(x+26,y+12,22); g.px(X-1,Y-10,'#1E293B',3,9); g.px(X+3,Y-14,'#475569',6,3)
    g.tree(x+4,y+38,big=.7,col='#2F6F3F')
def 학생식당(g,x,y):
    plate(g,x,y); g.box(x+4,y+10,0,32,22,14,'#F6E1B8'); g.winL(x+4,y+10,0,32,22,14,'#6B3F2A')
    for k in range(8): g.box(x+4+k*4,y+32,9,4,3,2,'#DC2626' if k%2 else '#FFFFFF',out=None)
    g.box(x+28,y+14,14,4,4,10,'#8B5A44'); X,Y=g.p(x+30,y+16,26); g.px(X-1,Y-6,'#E5E7EB',3,3); g.px(X+1,Y-10,'#E5E7EB',3,3)
    g.person(x+10,y+38,'#F97316'); g.person(x+18,y+39,'#2563EB')
def 카페(g,x,y):
    plate(g,x,y,col='#DDB88F'); g.box(x+8,y+8,0,22,18,12,'#FFF7E6'); g.winL(x+8,y+8,0,22,18,12,'#7C4A2D',cw=4,ch=4,gx=7)
    for k in range(6): g.box(x+8+k*22/6,y+26,8,22/6,3,2,'#15803D' if k%2 else '#FFFFFF',out=None)
    g.hip(x+8,y+8,12,22,18,6,'#7C4A2D')
    for k in range(3):
        X,Y=g.p(x+10+k*9,y+34,0); g.px(X-3,Y-4,'#8B5A2B',6,1); g.px(X,Y-3,'#3A3550',1,3); g.d.polygon([(X-5,Y-8),(X+5,Y-8),(X,Y-11)],fill=hx(['#F59E0B','#E11D48','#22C55E'][k]),outline=OUT); g.px(X,Y-8,'#3A3550',1,4)
def 보건진료소(g,x,y):
    plate(g,x,y,col='#D4E3E7'); g.box(x+6,y+8,0,28,22,22,'#FFFFFF'); g.winL(x+6,y+8,0,28,22,22,'#5FA8B8')
    X,Y=g.p(x+20,y+30,15); g.px(X-1,Y-5,'#E11D48',3,9); g.px(X-4,Y-2,'#E11D48',9,3)
    g.flat(x+12,y+12,22,16,14,'#C9D6DB',OUT); X,Y=g.p(x+20,y+19,22); g.d.ellipse([X-6,Y-3,X+6,Y+3],outline=hx('#FACC15')); g.px(X-1,Y-1,'#FACC15',3,1)
def 연구동(g,x,y):
    plate(g,x,y,col='#C3C7D1'); g.box(x+4,y+8,0,32,24,24,'#8E97AD'); g.winL(x+4,y+8,0,32,24,24,'#DDE8F8',cw=4,ch=2,gx=6,gz=5,z0=4)
    for k in range(3): g.poly([(x+7+k*8,y+12,24),(x+13+k*8,y+12,24),(x+13+k*8,y+20,27),(x+7+k*8,y+20,27)],hx('#1E3A8A'))
    X,Y=g.p(x+31,y+26,24); g.d.ellipse([X-6,Y-12,X+4,Y-4],fill=hx('#E5E7EB'),outline=OUT); g.px(X-1,Y-4,'#3A3550',2,4)
def 정문(g,x,y):
    plate(g,x,y,col='#E3C8A0'); g.box(x+6,y+16,0,6,8,22,'#D6C3A1'); g.box(x+28,y+16,0,6,8,22,'#D6C3A1')
    g.box(x+6,y+16,22,28,8,6,'#3D4E8A')
    X,Y=g.p(x+20,y+24,25); g.d.rectangle([X-12,Y-3,X+12,Y+2],fill=hx('#FACC15'),outline=OUT)
    for k in range(5): g.px(X-9+k*4,Y-1,'#2B2240',2,1)
    g.tree(x+2,y+36,big=.8); g.tree(x+38,y+4,big=.8); g.flag(x+4,y+12,0,'#1D4ED8',18); g.flag(x+36,y+12,0,'#E11D48',18)
def 운동장(g,x,y):
    g.flat(x,y,0,40,40,'#C0573E',OUT); g.flat(x+5,y+5,0,30,30,'#5DAA4B',OUT)
    for k in range(4): g.flat(x+5,y+5+k*7.5,0,30,3.75,'#6CBB59',None)
    g.flat(x+18,y+5,0,4,30,'#FFFFFF',None); g.flat(x+18.6,y+5.6,0,2.8,28.8,'#5DAA4B',None)
    for k in range(4): X,Y=g.p(x+2+k*0.0,y+2+k*9,0); g.person(x+1.5,y+4+k*9,['#2563EB','#F97316','#DB2777','#16A34A'][k])
    g.box(x+33,y+15,0,2,10,6,'#FFFFFF')
CONSTRUCTION=None
def 공사중(g,x,y):
    g.flat(x,y,0,40,40,'#C9A56B',OUT); g.box(x+8,y+10,0,24,20,4,'#B6B1A8')
    for (a,b) in [(8,10),(32,10),(32,30),(8,30),(20,10),(20,30)]:
        X,Y=g.p(x+a,y+b,4); g.px(X,Y-14,'#FACC15',1,14)
    g.box(x+34,y+4,0,3,3,48,'#FACC15'); X,Y=g.p(x+35,y+5,48); X2,Y2=g.p(x+6,y+5,48); g.d.line([X,Y,X2,Y2],fill=hx('#FACC15'),width=2)
    g.d.line([X2+8,Y2-4,X2+8,Y2+16],fill=OUT); g.px(X2+6,Y2+16,'#64748B',5,3)
    for k in range(0,40,4): X,Y=g.p(x+k,y+40,0); g.px(X,Y-3,'#FACC15' if k%8 else '#2B2240',2,3)
    X,Y=g.p(x+8,y+36,0); g.px(X-5,Y-6,'#F59E0B',10,5); g.px(X-3,Y-5,'#BFDBFE',3,2); g.px(X+2,Y-9,'#E7E5E4',5,3); g.px(X-4,Y-1,OUT,2,1); g.px(X+3,Y-1,OUT,2,1)
B=[('본관',본관),('중앙도서관',도서관),('공학관',공학관),('자연과학관',자연과학관),('인문관',인문관),('경영관',경영관),('학생회관',학생회관),('기숙사',기숙사),('국제기숙사',기숙사2),('체육관',체육관),
   ('대강당',대강당),('미술관',미술관),('음악관',음악관),('천문대',천문대),('학생식당',학생식당),('카페',카페),('분수 광장',None),('연구동',연구동),('정문',정문),('운동장',운동장)]
def 분수광장(g,x,y):
    plate(g,x,y,col='#E3CBA8')
    for (a,b) in [(2,2),(30,2),(2,30),(30,30)]:
        g.flat(x+a,y+b,0,8,8,'#7FB861',OUT)
        for k in range(4): X,Y=g.p(x+a+2+k*1.5,y+b+3+(k%2)*2,0); g.px(X,Y-1,['#F472B6','#FACC15','#FFFFFF','#FB923C'][k],2,2)
    X,Y=g.p(x+20,y+20,0)
    g.d.ellipse([X-17,Y-9,X+17,Y+9],fill=hx('#B8B2A6'),outline=OUT)
    g.d.ellipse([X-17,Y-12,X+17,Y+6],fill=hx('#D6D0C4'),outline=OUT)
    g.d.ellipse([X-14,Y-10,X+14,Y+4],fill=hx('#5DA9E9'),outline=OUT)
    g.d.ellipse([X-9,Y-7,X+1,Y-3],fill=hx('#9CCBF2'))
    g.d.rectangle([X-2,Y-20,X+2,Y-3],fill=hx('#D6D0C4'),outline=OUT)
    g.d.ellipse([X-7,Y-24,X+7,Y-17],fill=hx('#D6D0C4'),outline=OUT); g.d.ellipse([X-5,Y-23,X+5,Y-19],fill=hx('#5DA9E9'))
    for k,(dx,dy) in enumerate([(-6,-28),(0,-31),(6,-28),(-9,-25),(9,-25),(-3,-33),(3,-33)]): g.px(X+dx,Y+dy,'#BFE3FF' if k%2 else '#FFFFFF',1,2)
    for (dx,dy) in [(-11,-6),(10,-5),(-4,0),(5,-9)]: g.px(X+dx,Y+dy,'#FFFFFF',2,1)
    g.bench(x+20,y+38); g.bench(x+38,y+20); g.lamp(x+12,y+38); g.lamp(x+38,y+12)
    g.person(x+28,y+36,'#2563EB'); g.person(x+6,y+20,'#DB2777')
B[16]=('분수 광장',분수광장)
