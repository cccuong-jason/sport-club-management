# the art pack: avatars and the scenes of the app, same body, same light
import random
_s=open('/tmp/v25/h3/rig.py').read().replace("'#1c1512'","HAIRC").replace("W=face(Hc","global HW,HS;HS=.106 if w else .112;HW=W=face(Hc").replace("style=('short' if style in('tail','bun','braid') else style) if not w else ('tail' if style in(None,'crop','short') else style)","style=style").replace("elif style=='crop':","elif style=='bald':L=f([(0,.20,.30,.74)])\n    elif style=='crop':")
_s=_s.replace("        SK+=seg(H,kn,[(0,.092)","        if a==BLADE:blade(H,kn,(an-kn).normalized(),td,bk,SK,SHO,sc_,k2);continue\n        SK+=seg(H,kn,[(0,.092)")
BLADE=0
def blade(H,kn,sd,td,bk,SK,SHO,sc_,k2):   # a running blade below the knee
    thd=(kn-H).normalized();f=-bk;s=sd.cross(f).normalized();SK+=seg(H,kn,[(0,.092),(.3,.084,.01),(.7,.066,.008),(1,.053)],-bk)+seg(kn,kn+sd*.10,[(0,.052),(1,.050)])
    skinmesh(seg(kn+sd*.05,kn+sd*.20,[(0,.066),(.5,.060),(1,.034)]),toon('sok','#10231a',rim='#8fb8a0',br=.2),vox=.008,it=2)
    P=[kn+sd*a+f*b for a,b in((.17,0),(.22,-.035),(.28,-.065),(.34,-.065),(.395,-.03),(.435,.03),(.452,.10),(.45,.16))];T=[]
    for p,q in zip(P,P[1:]):T+=[p+(q-p)*t for t in np.linspace(0,1,5)]
    skinmesh([(p+s*o,.0105) for p in T for o in np.linspace(-.026,.026,7)],toon('bl','#e8431b',rim='#fff3d8',br=.2),vox=.0045,it=2)
    e=H+(kn-H)*.60;SHO+=seg(H,e+thd*.05,[(0,.108),(.5,.100),(1,.102)]);sc_.append((e,thd,.20));skinmesh(seg(e-thd*.022,e+thd*.004,[(0,.1055),(1,.1060)]),k2,vox=.0095,it=1,cuts=((e+thd*.003,thd,.2),(e-thd*.020,-thd,.2)))
HAIRC='#1c1512';exec(_s)
def skull(L,m,vox=.0055,it=3):return skinmesh([(HW(p),p[3]*HS) for p in L],m,vox=vox,it=it)
def ln(*P):
    Q=[]
    for a,b in zip(P,P[1:]):Q+=[tuple(a[i]+(b[i]-a[i])*t for i in range(4)) for t in np.linspace(0,1,9)]
    return Q
def curls(m,big=.25,top=1.0):
    random.seed(4);L=[(0,.22,.40,.84)]
    for i in range(150):
        a=random.uniform(0,6.283);e=random.uniform(-.25,1.5);r=.86*top;x=r*math.cos(e)*math.cos(a);y=.16+r*math.cos(e)*math.sin(a);z=.32+r*math.sin(e)
        if y<-.1 and z<.72:continue
        L.append((x,y,z,big*random.uniform(.8,1.15)))
    return skull(L,m,it=1)
def locks(m,part=-.25,h=.20,n=9,side=.70):
    # a side part: thick strands swept over from the parting
    L=[(0,.24,.40,.83),(0,.28,.20,.80)]
    for i,x in enumerate(np.linspace(-.62,.66,n)):
        d=(x-part);L+=ln((part+d*.35,-.44+abs(x)*.12,1.02,h),(part+d*.95,-.50+abs(x)*.30,.98-abs(d)*.25,h),(part+d*1.18,-.40+abs(x)*.34,.80-abs(d)*.34,h*.72))+ln((part+d*.4,-.3,1.06,h*.9),(part+d*.9,.45,1.02-abs(d)*.25,h*.9))
    for a in(-1,1):L+=ln((a*.72,-.12,.55,.16),(a*.79,.02,.22,.10))
    return skull(L,m,it=2)
def stache(m):skull(ln((-.30,-.80,-.40,.05),(-.10,-.90,-.31,.075),(0,-.90,-.33,.06),(.10,-.90,-.31,.075),(.30,-.80,-.40,.05)),m,vox=.003,it=2)
def specs(m):
    for a in(-1,1):tube([HW((a*.40+.25*math.cos(t),-.86+abs(a*.40+.25*math.cos(t))*.10,.03+.215*math.sin(t))) for t in np.linspace(0,6.283,40,endpoint=False)],.034*HS,m,True);tube([HW((a*.65,-.78,.07)),HW((a*.86,-.1,.08))],.030*HS,m)
    tube([HW((-.15,-.85,.06)),HW((.15,-.85,.06))],.030*HS,m)
def scarf(m,m2):
    R=[]   # a soft frame round the face, closed under the chin
    for t in np.linspace(0,6.283,60):R.append((.72*math.sin(t),-.20-.12*math.cos(t)*(1 if math.cos(t)>0 else -1.6),-.06+.86*math.cos(t),.20))
    R+=[(0,.24,.36,.90),(0,.34,.0,.84),(0,.30,-.45,.74)]+ln((-.5,.15,-.75,.42),(0,.0,-1.05,.46),(.5,.15,-.75,.42))+ln((-.62,.2,-1.25,.42),(0,-.10,-1.42,.44),(.62,.2,-1.25,.42))
    skull(R,m,vox=.0055,it=5);skull(ln((-.64,-.36,-.95,.10),(-.1,-.66,-1.34,.13),(.62,-.30,-1.10,.10)),m2,it=2)
def cap(m,m2):
    skull([(0,.14,.42,.90),(0,.24,.30,.88)],m);skull(ln((-.52,-.72,.60,.07),(-.30,-1.10,.56,.07),(.30,-1.10,.56,.07),(.52,-.72,.60,.07))+ln((-.4,-.8,.62,.08),(.4,-.8,.62,.08))+ln((-.3,-.98,.59,.08),(.3,-.98,.59,.08)),m2,it=1)
def still(loc,tgt,lens,w,h):
    light('SUN',(0,0,0),(-.45,.80,-.62),4.3,'#ffffff',.01);world('#ffffff',.10);S.render.engine='BLENDER_EEVEE';camera(loc,tgt,lens,w,h);S.view_settings.view_transform='Standard';S.view_settings.look='None';S.render.film_transparent=True;S.render.image_settings.color_mode='RGBA';S.render.resolution_percentage=int(100*SCALE);S.camera.data.clip_start=.02;S.render.filepath=OUT;bpy.ops.render.render(write_still=True)
fl=lambda n,c,r=None:toon(n,c,rim=r,br=.12)
T1,T2,T3,T4,T5='#e09a66','#dc9460','#cf7d48','#b06636','#8a4a28'
# the twelve people of the account, in the order the account stores them
AV=dict(
 striker=dict(sex='m',tone=T2,style='short',kit='#e8431b',kit2='#f3eedd',mouth='open',hd=(4,-16,6)),
 veteran=dict(sex='m',tone=T3,style='bald',kit='#8fd0cf',kit2='#1d4f9a',hair='#cfcabd',x='grey',hd=(0,14,-3)),
 winger=dict(sex='w',tone=T5,style='bald',kit='#57379a',kit2='#ffc21f',x='curls',hb='#ffc21f',mouth='open',hd=(2,18,-6)),
 setter=dict(sex='w',tone=T1,style='bald',kit='#ffc21f',kit2='#1d4f9a',x='scarf',mouth='open',hd=(2,-12,4)),
 back=dict(sex='m',tone=T4,style='bald',kit='#f3eedd',kit2='#e8431b',hd=(-2,10,0),x='locks'),
 student=dict(sex='w',tone=T1,style='braid',kit='#1d4f9a',kit2='#8fd0cf',x='locksp',mouth='open',hd=(4,-18,-5)),
 centre=dict(sex='m',tone=T5,style='bald',kit='#57379a',kit2='#f3eedd',mouth='open',hd=(-4,-10,0),x='tight'),
 guard=dict(sex='m',tone=T4,style='short',kit='#1f6a2c',kit2='#ffc21f',hb='#e8431b',hd=(2,16,4)),
 keeper=dict(sex='w',tone=T3,style='tail',kit='#ffc21f',kit2='#10231a',x='locks',hd=(0,-20,0)),
 smasher=dict(sex='w',tone=T2,style='bun',kit='#e8431b',kit2='#ffc21f',mouth='open',hd=(4,14,5)),
 runner=dict(sex='m',tone=T4,style='bald',kit='#14695c',kit2='#f3eedd',hb='#f3eedd',mouth='open',hd=(0,-14,-5),x='tight'),
 friend=dict(sex='m',tone=T1,style='bald',kit='#f3eedd',kit2='#14695c',x='curls',hair='#4a2a18',mouth='open',hd=(4,12,-4)))
def extra(x):
    h=toon('hair2',HAIRC,rim='#e8431b',mid=(.3,.3,.3),br=.2)
    if x=='curls':curls(h)
    if x=='tight':curls(h,.13,.95)
    if x=='locks':locks(h)
    if x=='locksp':locks(h,.2);specs(fl('sp','#10231a'))
    if x=='grey':locks(h,.28,.17);specs(fl('sp','#10231a'));stache(h)
    if x=='specs':specs(fl('sp','#10231a'))
    if x=='scarf':scarf(toon('sf','#1d4f9a',rim='#8fb8ff',br=.2),fl('sf2','#8fd0cf'))
    if x=='cap':cap(toon('cp','#e8431b',rim='#fff3d8',br=.2),fl('cp2','#f3eedd'))
if POSE in AV:
    k=dict(AV[POSE]);x=k.pop('x',None);hb=k.pop('hb',None);h=k.pop('hair',None)
    if h:HAIRC=h
    person((0,0,.97),ch=(0,-k['hd'][1]*1.2,-k['hd'][2]),rf=(-.12,0,.085),lf=(.12,0,.085),rh=dict(at=(-.34,-.05,.86),palm=(1,0,0)),lh=dict(at=(.34,-.05,.86),palm=(-1,0,0)),**k)
    extra(x)
    if hb:band(HW,HS*(1.14 if x=='curls' else 1.0),fl('hb',hb))
    z=1.635 if k['sex']=='m' else 1.575;still((.0,-1.20,z-.03),(0,0,z-.030),88,1024,1024)
STAND=dict(rf=(-.15,.02,.085),lf=(.17,-.04,.085),rt=(-.35,-1,0),ru=(0,0,1),lt=(.35,-1,0),lu=(0,0,1))
if POSE=='noGames':    # waiting on the bench
    wd=fl('bw','#c77a33','#ffd9a0');dk=fl('bd','#10231a')
    for y in(.0,.16,.32):cube(.12,y,.44,1.75,.13,.045,wd,.01)
    for x in(-.6,.84):cube(x,.16,.21,.07,.40,.42,dk)
    person((-.18,.20,.585),pel=(6,-6,0),ch=(26,-8,0),hd=(-10,18,8),rf=(-.34,-.36,.085),lf=(.02,-.30,.085),rk=(-.25,-1,.6),lk=(.2,-1,.6),rt=(-.3,-1,0),ru=(0,0,1),lt=(.2,-1,0),lu=(0,0,1),rh=dict(at=(-.30,-.20,.66),palm=(0,0,-1),dir=(.1,-1,-.3),curl=26),lh=dict(at=(.05,-.17,.67),palm=(0,0,-1),dir=(-.15,-1,-.35),curl=26),sex='m',tone=T2,style='short',kit='#e8431b',sock='#e8431b',boot_='#ffc21f',sole='#10231a')
    bg_=toon('bag','#1d4f9a',rim='#8fb8ff',br=.2);skinmesh(seg((.46,.16,.60),(.80,.16,.60),[(0,.125),(1,.125)]),bg_,vox=.012,it=3);tube([V3((.50+.26*t,.16-.0,.70+.15*math.sin(math.pi*t))) for t in np.linspace(0,1,16)],.014,fl('st_','#f3eedd'))
    ball(football,(.52,-.42,.113),.113);shot((-.5,-3.0,1.05),(.1,0,.6),40,1440,1440)
if POSE=='noResult':   # looking far, hand over the eyes
    person((0,0,.95),pel=(0,10,0),ch=(-4,16,4),hd=(-2,10,0),rh=dict(at=(-.180,-.175,1.632),palm=(.1,.3,-1),dir=(.92,-.20,.22),curl=8,spread=.4),lh=dict(at=(.245,.03,1.07),palm=(-1,0,0),dir=(-.5,-.3,-.7),curl=30),re=(-1,-.1,-.2),le=(1,.5,.1),sex='w',tone=T3,style='tail',kit='#ffc21f',kit2='#10231a',sh='#10231a',sock='#ffc21f',boot_='#e8431b',sole='#f3eedd',mouth='grit',**{**STAND,'rf':(-.10,-.36,.300),'rt':(-.05,-1,-.05),'rk':(-.3,-1,.3)})
    ball(football,(-.10,-.43,.113),.113);shot((.25,-2.3,.72),(0,0,.95),30,1440,1440)
if POSE=='offline':    # a phone held up for a signal
    c=V3((-.30,-.26,2.02));h=nz((-.10,-.05,1))
    person((0,0,1.0),pel=(0,-6,4),ch=(-6,-8,6),hd=(-26,-22,0),rf=(-.12,.02,.17),lf=(.15,-.02,.17),rt=(-.25,-1,-.65),ru=(0,-.5,.8),lt=(.25,-1,-.65),lu=(0,-.5,.8),rh=dict(at=c,hold=(h,.016)),lh=dict(at=(.55,-.10,1.22),palm=(0,-.3,-1),curl=16),re=(-1,.3,-.2),le=(.7,.4,-.6),sex='w',tone=T1,style='braid',kit='#1d4f9a',kit2='#8fd0cf',sh='#10231a',sock='#f3eedd',boot_='#ffc21f',sole='#10231a',mouth='open');specs(fl('sp','#10231a'))
    u=h;v=nz((.9,-.35,.05));v=(v-u*v.dot(u)).normalized();q=c+u*.055;P=[(.115*a,.060*b) for a,b in((1,1),(-1,1),(-1,-1),(1,-1))];plate(q,u,v,P,.012,fl('ph','#10231a','#ffffff'));n_=u.cross(v).normalized()
    for s_ in(1,-1):plate(q+n_*.0066*s_,u,v,[(a*.90,b*.86) for a,b in P],.001,fl('pg','#8fd0cf'))
    for i,r in enumerate((.15,.22,.29)):tube([V3((c.x+r*math.sin(t),c.y-.02,c.z+.10+r*math.cos(t))) for t in np.radians(np.linspace(-38,38,14))],.014,fl('wv',('#ffc21f','#b9b292','#b9b292')[i]))
    cube(0,.0,.04,.62,.36,.08,fl('bx','#e8431b','#ffb08a'),.02);shot((.45,-3.2,.60),(0,0,1.1),30,1440,1440)
if POSE=='quiet':      # a day off on the grass
    person((.06,.16,.125),pel=(-26,0,0),ch=(-16,0,-4),hd=(22,-14,8),rf=(-.16,-.72,.10),lf=(.06,-.66,.11),rk=(-.3,-.4,1),lk=(.5,-.3,1),rt=(-.25,-.25,1),ru=(0,1,.3),lt=(.35,-.25,1),lu=(0,1,.3),rh=dict(at=(-.33,.42,.05),palm=(0,0,-1),dir=(-.5,.7,-.1),curl=6),lh=dict(at=(.44,.40,.05),palm=(0,0,-1),dir=(.5,.7,-.1),curl=6),re=(-.6,.8,.3),le=(.6,.8,.3),sex='m',tone=T1,style='bald',kit='#f3eedd',kit2='#14695c',sh='#14695c',sock='#f3eedd',boot_='#ffc21f',sole='#e8431b',mouth='open');HAIRC='#4a2a18';extra('curls')
    ball(football,(.56,-.18,.113),.113);shot((-.55,-2.0,.62),(.05,0,.42),30,1440,1440)
if POSE=='noTeam':     # calling the others over
    person((0,0,.965),pel=(0,-8,-4),ch=(-4,-12,-8),hd=(-4,4,0),rh=dict(at=(-.42,-.14,1.90),palm=(0,-1,0),dir=(-.15,-.1,1),curl=10,spread=1.5),lh=dict(at=(.36,-.16,.93),palm=(-.6,0,.8),dir=(-.3,-.8,.1),curl=34),re=(-1,.3,-.2),le=(.9,.5,-.3),sex='m',tone=T5,style='bald',kit='#57379a',kit2='#ffc21f',sh='#331f66',sock='#f3eedd',boot_='#e8431b',sole='#f3eedd',mouth='open',**STAND);extra('tight')
    ball(basket,(.30,-.18,1.06),.121,(.35,.25,.75));shot((.15,-2.9,.80),(0,0,1.0),28,1440,1440)
if POSE=='error':      # the referee stops the game
    person((0,0,.965),pel=(0,8,0),ch=(-4,10,2),hd=(-2,-6,-3),rh=dict(at=(-.20,-.58,1.46),palm=(0,-1,.05),dir=(-.10,-.05,1),curl=4,spread=1.3),lh=dict(at=(.245,.03,1.09),palm=(-1,0,0),dir=(-.5,-.3,-.7),curl=30),re=(-.9,.2,-.5),le=(1,.5,.1),sex='w',tone=T4,style='tail',kit='#ffc21f',kit2='#10231a',sh='#10231a',sock='#10231a',boot_='#e8431b',sole='#f3eedd',**STAND)
    for x,y in((-.52,-.10),(.56,-.16),(.80,.22)):
        cube(x,y,.014,.26,.26,.028,fl('cb','#e8431b','#ffb08a'),.02)
        for z0,z1,c in((.02,.13,'#e8431b'),(.13,.21,'#fffdf0'),(.21,.34,'#e8431b')):
            r=lambda z:.105*(1-z/.40);b=bmesh.new();bmesh.ops.create_cone(b,cap_ends=True,segments=28,radius1=r(z0),radius2=r(z1),depth=z1-z0,matrix=Matrix.Translation((x,y,(z0+z1)/2)));me=bpy.data.meshes.new('cn');b.to_mesh(me);b.free();me.shade_smooth();me.materials.append(toon('c'+c,c,rim='#fff3d8',br=.2));C.objects.link(bpy.data.objects.new('cn',me))
    shot((-.10,-2.3,.95),(0,0,.95),30,1440,1440)
if POSE=='joined':     # a high five
    m_=V3((0,-.08,1.80))
    person((-.44,.02,1.05),pel=(-4,40,6),ch=(-6,52,8),hd=(-8,10,0),rf=(-.62,.22,.16),lf=(-.34,-.14,.30),rk=(-.1,-1,0),lk=(.4,-1,.3),rt=(.3,-.6,-.7),ru=(.4,-.6,.5),lt=(.6,-.9,-.3),lu=(.1,-.2,1),rh=dict(at=(-.86,-.18,1.12),palm=(.4,-.3,-.7),curl=50),lh=dict(at=m_+V3((-.026,.0,-.085)),palm=(1,-.1,.1),dir=(.12,-.1,1),curl=4),re=(-.5,.6,-.6),le=(.2,.2,-1),sex='m',tone=T2,style='short',kit='#e8431b',sh='#f3eedd',sock='#e8431b',boot_='#ffc21f',sole='#10231a',mouth='open')
    person((.42,.02,1.06),pel=(-4,-40,-6),ch=(-6,-52,-8),hd=(-8,-10,0),rf=(.34,-.14,.28),lf=(.62,.22,.16),rk=(-.4,-1,.3),lk=(.1,-1,0),rt=(-.6,-.9,-.3),ru=(-.1,-.2,1),lt=(-.3,-.6,-.7),lu=(-.4,-.6,.5),rh=dict(at=m_+V3((.026,0,-.085)),palm=(-1,-.1,.1),dir=(-.12,-.1,1),curl=4),lh=dict(at=(.86,-.18,1.12),palm=(-.4,-.3,-.7),curl=50),re=(-.2,.2,-1),le=(.5,.6,-.6),sex='w',tone=T1,style='bald',kit='#ffc21f',kit2='#1d4f9a',sh='#1d4f9a',sock='#f3eedd',boot_='#e8431b',sole='#10231a',mouth='open');extra('scarf')
    shot((0,-4.2,.95),(0,0,1.0),28,1440,1440)

def phone(q,u,v,c='#8fd0cf',k=1):
    u=nz(u);v=V3(v);v=(v-u*v.dot(u)).normalized();P=[(.085*k*a,.044*k*b) for a,b in((1,1),(-1,1),(-1,-1),(1,-1))];plate(q,u,v,P,.012,fl('ph2','#10231a','#ffffff'));n_=u.cross(v).normalized()
    for s_ in(1,-1):plate(q+n_*.0066*s_,u,v,[(a*.90,b*.86) for a,b in P],.001,fl('pg2',c))
if POSE=='seek':       # walking to a game with the map in the hand
    c=V3((-.25,-.42,1.06));h=nz((.10,-.50,.85))
    person((0,0,.95),pel=(4,8,2),ch=(6,-10,0),hd=(34,-20,4),rf=(-.10,-.44,.13),lf=(.12,.44,.20),rk=(-.1,-1,.2),lk=(.1,-1,0),rt=(-.12,-.9,.38),ru=(0,.3,.9),lt=(.1,-.55,-.8),lu=(0,-.8,.5),rh=dict(at=c,hold=(h,.018)),lh=dict(at=(.17,-.135,1.335),palm=(-.1,.7,-.6),dir=(-.45,.1,.75),curl=40),re=(-.7,.3,-.8),le=(.9,-.1,-.6),sex='w',tone=T5,style='bald',kit='#f3eedd',kit2='#e8431b',sh='#e8431b',sock='#f3eedd',boot_='#ffc21f',sole='#10231a',mouth='open');extra('curls')
    phone(c+h*.055,h,(1,-.25,0),'#ffc21f',1.35)
    skinmesh(seg((.27,.22,.88),(.50,.04,.88),[(0,.112),(1,.112)]),toon('bag','#1d4f9a',rim='#8fb8ff',br=.2),vox=.012,it=3)
    for o in(0,.02):tube([V3(p)+V3((o,0,0)) for p in((.47,.0,.97),(.36,-.10,1.16),(.21,-.10,1.40),(.17,.02,1.475),(.22,.14,1.38),(.30,.24,1.0))],.016,fl('st_','#ffc21f'))
    shot((-.30,-2.1,.98),(0,0,.95),28,1440,1700)
if POSE=='invite':     # a hand out to the one who looks
    c=V3((.33,-.16,1.20));h=nz((.30,.28,.92));r,_=racket('pickleball',c,h,(.2,-1,.1),'#e8431b')
    person((.04,.08,.91),pel=(8,14,0),ch=(16,26,0),hd=(-14,-10,5),rf=(-.24,-.36,.085),lf=(.30,.34,.10),rk=(-.3,-1,0),lk=(.3,-1,0),rt=(-.2,-1,0),ru=(0,0,1),lt=(.4,-1,-.1),lu=(0,0,1),rh=dict(at=(-.20,-.70,1.30),palm=(.55,-.1,.85),dir=(.05,-1,.18),curl=7,spread=1.4),lh=dict(at=c,hold=(h,r)),re=(-.7,.2,-.7),le=(.9,.3,-.5),sex='m',tone=T3,style='bald',kit='#ffc21f',kit2='#1d4f9a',sh='#1d4f9a',sock='#f3eedd',boot_='#e8431b',sole='#f3eedd',lowsock=True,mouth='open');HAIRC='#cfcabd';extra('grey')
    shot((-.10,-1.95,1.12),(0,0,.92),26,1440,1700)
if POSE=='days':       # a ball on the finger tips, a racket on the shoulder
    c=V3((.34,-.20,1.20));h=nz((.32,.42,.85));r,_=racket('tennis',c,h,(.3,-1,.2),'#e8431b')
    person((0,0,.965),pel=(0,-6,-4),ch=(-4,-8,-5),hd=(-12,-24,-4),rh=dict(at=(-.44,-.20,1.50),palm=(.25,-1,.2),dir=(-.06,.02,1),curl=3,spread=1.5),lh=dict(at=c,hold=(h,r)),re=(-.8,.3,-.8),le=(.9,.3,-.5),sex='m',tone=T4,style='short',kit='#1f6a2c',kit2='#ffc21f',sh='#10231a',sock='#f3eedd',boot_='#ffc21f',sole='#e8431b',mouth='open',hb='#e8431b',**STAND)
    ball(basket,(-.466,-.20,1.832),.121,(.35,.25,.75));ball(football,(.44,-.30,.113),.113);ball(volley,(-.46,-.16,.106),.106);shot((.1,-2.4,.72),(0,0,1.0),28,1440,1700)
if POSE=='captain':    # two heads over the list
    b=V3((.02,-.42,1.16));u=nz((.0,-.35,.9));v=V3((1,0,0))
    person((.30,.02,.965),pel=(0,-12,0),ch=(4,-22,0),hd=(36,-30,-5),rf=(.14,-.10,.085),lf=(.46,.08,.085),rt=(-.2,-1,0),ru=(0,0,1),lt=(.4,-1,0),lu=(0,0,1),rh=dict(at=(.10,-.48,1.04),palm=(-.1,.9,.2),dir=(-.45,-.1,.8),curl=26),lh=dict(at=(.24,-.40,1.03),palm=(-.5,.8,.1),dir=(-.55,0,.7),curl=30),re=(-.1,.1,-1),le=(.9,.2,-.7),sex='w',tone=T2,style='bun',kit='#e8431b',kit2='#f3eedd',sh='#10231a',sock='#e8431b',boot_='#f3eedd',sole='#e8431b')
    person((-.34,.06,.965),pel=(0,10,2),ch=(6,24,4),hd=(36,26,6),rf=(-.50,.10,.085),lf=(-.18,-.06,.085),rt=(-.4,-1,0),ru=(0,0,1),lt=(.2,-1,0),lu=(0,0,1),rh=dict(at=(-.16,-.50,1.20),palm=(.5,.8,.1),dir=(.9,.1,.35),curl=20),lh=dict(at=(.10,.26,1.34),palm=(0,-1,0),dir=(1,0,.1),curl=10),re=(-.9,0,-.6),le=(.3,.8,-.6),sex='m',tone=T5,style='bald',kit='#e8431b',kit2='#f3eedd',sh='#10231a',sock='#e8431b',boot_='#ffc21f',sole='#f3eedd',mouth='open');extra('tight')
    plate(b,u,v,[(.17,.125),(-.17,.125),(-.17,-.125),(.17,-.125)],.012,fl('cl','#c77a33','#ffd9a0'));n_=nz(u.cross(v))
    for q in(1,-1):plate(b+n_*.0075*q-u*.008,u,v,[(.145,.108),(-.145,.108),(-.145,-.108),(.145,-.108)],.002,fl('pp','#fffdf0'))
    for i,w_ in enumerate((.075,.060,.080,.050)):
        z=.085-i*.052
        for a_,b_,c_ in((-.075,.012,'#1f6a2c' if i<3 else '#e8431b'),(.018,w_,'#10231a')):plate(b+n_*-.0095*(1 if n_.y>0 else -1)+u*z+v*a_,u,v,[(.010,b_),(-.010,b_),(-.010,-b_),(.010,-b_)],.002,fl('mk'+c_,c_))
    shot((.05,-2.6,1.32),(0,0,.95),30,1440,1500)
if POSE=='leap':       # the winning point
    person((0,0,1.45),pel=(-6,8,-4),ch=(-10,4,4),hd=(-14,-4,-4),rf=(-.36,.40,.98),lf=(.30,-.02,.74),rk=(-.5,-1,-.1),lk=(.5,-1,.3),rt=(-.1,.3,-1),ru=(-.1,-1,-.3),lt=(.2,-.7,-.7),lu=(0,-.7,.6),rh=dict(at=(-.34,-.30,2.13),palm=(.4,.6,-.5),dir=(.05,-.1,1),curl=62),lh=dict(at=(.44,-.12,2.08),palm=(-.4,.6,-.5),dir=(.1,-.1,1),curl=62),re=(-.9,.1,-.5),le=(.9,.2,-.5),sex='w',tone=T5,style='bald',kit='#8fd0cf',kit2='#1d4f9a',sh='#1d4f9a',sock='#f3eedd',boot_='#e8431b',sole='#ffc21f',mouth='open');extra('curls');band(HW,HS*1.14,fl('hb','#ffc21f'))
    shot((.05,-1.75,1.05),(0,0,1.5),26,1440,1700,roll=-6)
if POSE=='dash':       # the runner with the blade
    BLADE=1
    person((0,.05,1.02),pel=(10,-10,-4),ch=(16,14,5),hd=(-10,-4,0),rf=(-.16,.66,.50),lf=(.15,-.50,.50),rk=(-.2,-1,-.4),lk=(.15,-1,.7),rt=(-.05,.3,-1),ru=(0,-1,-.3),lt=(.05,-1,-.2),rh=dict(at=(-.16,-.42,1.33),palm=(1,0,0),dir=(.15,-.6,.8),curl=55),lh=dict(at=(.44,.16,1.06),palm=(-1,0,0),dir=(.1,-.4,-.9),curl=55),re=(-.5,.4,-1),le=(.6,.9,.0),sex='m',tone=T4,style='bald',kit='#ffc21f',kit2='#10231a',sh='#10231a',sock='#f3eedd',boot_='#e8431b',sole='#f3eedd',lowsock=True,mouth='open');extra('tight');band(HW,HS*1.05,fl('hb','#f3eedd'))
    shot((.95,-1.95,.70),(0,0,.98),26,1440,1700,roll=5)
if POSE=='wheel':      # a shot from the chair
    ir=toon('ir','#10231a',rim='#8fb8a0',br=.2);al=fl('al','#f3eedd')
    for a in(-1,1):
        C0=V3((a*.37,.12,.33));ax=nz((a*1,0,.24));e1=V3((0,1,0));e2=ax.cross(e1).normalized();R_=lambda r:[C0+(e1*math.cos(t)+e2*math.sin(t))*r for t in np.linspace(0,6.283,56,endpoint=False)]
        tube(R_(.315),.020,ir,True);tube([p+ax*a*a*.03 for p in R_(.285)],.009,al,True)
        for t in np.linspace(0,6.283,12,endpoint=False):tube([C0,C0+(e1*math.cos(t)+e2*math.sin(t))*.31],.0035,al)
        tube([C0,V3((a*.20,.12,.40))],.016,ir);tube([V3((a*.19,.30,.42)),V3((a*.19,-.20,.42)),V3((a*.15,-.44,.13))],.016,toon('fr2','#ffc21f',rim='#fff3d8',br=.2));K0=V3((a*.19,-.22,.055));tube([K0+V3((0,.045*math.cos(t),.045*math.sin(t))) for t in np.linspace(0,6.283,24,endpoint=False)],.012,ir,True);tube([K0,K0+V3((0,0,.34))],.010,al)
    cube(0,.08,.44,.40,.42,.05,ir,.02);cube(0,.30,.66,.40,.04,.36,ir,.02);cube(0,-.46,.115,.34,.14,.02,ir)
    person((0,.10,.575),pel=(0,0,0),ch=(-4,-6,-5),hd=(-20,-8,0),rf=(-.10,-.44,.20),lf=(.10,-.44,.20),rk=(-.1,-1,1),lk=(.1,-1,1),rt=(-.06,-1,-.1),ru=(0,0,1),lt=(.06,-1,-.1),lu=(0,0,1),rh=dict(at=(-.27,-.20,1.60),palm=(.15,-.9,.5),dir=(.02,-.15,1),curl=10,spread=1.5),lh=dict(at=(.41,-.04,.70),palm=(-.2,0,-1),dir=(0,-1,-.2),curl=45),re=(-.8,-.2,-.6),le=(.9,.6,0),sex='m',tone=T4,style='short',kit='#e8431b',kit2='#ffc21f',sh='#10231a',sock='#f3eedd',boot_='#f3eedd',sole='#ffc21f',lowsock=True,mouth='open',hb='#ffc21f')
    ball(basket,(-.265,-.335,1.755),.121,(.35,.25,.75));shot((.42,-2.1,.72),(0,0,.9),28,1440,1700,roll=-3)
if POSE=='dive':       # the save
    person((-.25,0,1.10),pel=(0,0,62),ch=(0,4,72),hd=(-10,16,44),rf=(-1.00,.12,1.20),lf=(-.72,-.26,.74),rk=(-.2,-1,.3),lk=(.3,-1,-.2),rt=(-1,.1,.1),ru=(0,-1,.3),lt=(-.8,.1,-.5),lu=(-.3,-1,.1),rh=dict(at=(.70,-.16,1.70),palm=(.35,-.25,-.9),dir=(.85,-.3,.15),curl=12,spread=1.4),lh=dict(at=(.72,-.14,1.43),palm=(.35,-.25,.9),dir=(.85,-.3,.15),curl=12,spread=1.4),re=(0,.3,1),le=(0,.3,-1),sex='w',tone=T3,style='tail',kit='#57379a',kit2='#ffc21f',sh='#331f66',sock='#57379a',boot_='#ffc21f',sole='#10231a',mouth='open');extra('locks')
    ball(football,(.885,-.235,1.575),.113);shot((.10,-2.3,.95),(0,0,1.2),28,1700,1200)
if POSE=='lunge':      # the drop shot at the net
    c=V3((-.44,-.66,.90));h=nz((-.30,-.55,.78));r,_=racket('badminton',c,h,(.2,-.75,.6),'#e8431b')
    person((.06,.16,.68),pel=(12,16,0),ch=(24,22,4),hd=(-18,-10,0),rf=(-.32,-.44,.085),lf=(.36,.66,.14),rk=(-.3,-1,.3),lk=(.3,-1,-.2),rt=(-.25,-1,.0),ru=(0,0,1),lt=(.3,-.8,-.5),lu=(0,-.5,.8),rh=dict(at=c,hold=(h,r)),lh=dict(at=(.60,.14,1.22),palm=(0,-.4,-1),curl=14),re=(-.7,.2,-.8),le=(.8,.5,-.4),sex='w',tone=T1,style='bald',kit='#f3eedd',kit2='#14695c',sh='#14695c',sock='#f3eedd',boot_='#ffc21f',sole='#e8431b',lowsock=True,mouth='open');extra('scarf')
    ball(shuttle,(-.20,-.95,1.36),.056,(1.0,.4,-.4));shot((.02,-2.0,.90),(0,0,.84),26,1440,1500,roll=-4)

# ---------- things, not people ----------
def cyl(p,q,r0,r1,m,seg_=40,bev=.006):
    p,q=V3(p),V3(q);d=q-p;b=bmesh.new();bmesh.ops.create_cone(b,cap_ends=True,segments=seg_,radius1=r0,radius2=r1,depth=d.length,matrix=Matrix.Translation((p+q)/2)@d.to_track_quat('Z','Y').to_matrix().to_4x4());me=bpy.data.meshes.new('cy');b.to_mesh(me);b.free();me.shade_smooth();me.materials.append(m);o=bpy.data.objects.new('cy',me);C.objects.link(o)
    if bev:
        q_=o.modifiers.new('b','BEVEL');q_.width=bev;q_.segments=3;q_.limit_method='ANGLE'
    return o
T_=lambda n,c,r='#fff3d8',b=.22:toon(n,c,rim=r,br=b)
def cone_(x,y,k=1):
    cube(x,y,.014*k,.27*k,.27*k,.028*k,T_('cb','#e8431b'),.02)
    for z0,z1,c in((.02,.13,'#e8431b'),(.13,.21,'#fffdf0'),(.21,.35,'#e8431b')):cyl((x,y,z0*k),(x,y,z1*k),.108*(1-z0/.42)*k,.108*(1-z1/.42)*k,T_('c'+c,c),bev=0)
def bottle(x,y,c,cap_='#10231a',k=1):
    m=T_('bo'+c,c);cyl((x,y,0),(x,y,.17*k),.036*k,.036*k,m,bev=.008);cyl((x,y,.165*k),(x,y,.20*k),.036*k,.020*k,m,bev=.004);cyl((x,y,.198*k),(x,y,.225*k),.021*k,.021*k,T_('bc',cap_),bev=.004);cyl((x,y,.222*k),(x,y,.245*k),.009*k,.008*k,T_('bn','#fffdf0'),bev=.002);cyl((x,y,.055*k),(x,y,.105*k),.0368*k,.0368*k,T_('bl2','#fffdf0'),bev=0)
def whistle(c,k,yaw=0,col='#ffc21f'):
    """c: centre of the round chamber"""
    c=V3(c);R_=Matrix.Rotation(math.radians(yaw),3,'Z');P=lambda x,y,z:c+R_@V3((x,y,z))*k;m=T_('wh',col);d=T_('whd','#10231a',None,.1)
    cyl(P(0,-.5,0),P(0,.5,0),.62,.62,m,64,.04) if False else cyl(P(0,-.42,0),P(0,.42,0),.60*k,.60*k,m,64,.05*k)
    b=bmesh.new();bmesh.ops.create_cube(b,size=1);me=bpy.data.meshes.new('mp');b.to_mesh(me);b.free();me.materials.append(m);o=bpy.data.objects.new('mp',me);C.objects.link(o);o.scale=(1.35*k,.80*k,.42*k);o.location=P(-.72,0,.385);o.rotation_euler=(0,0,math.radians(yaw));q=o.modifiers.new('b','BEVEL');q.width=.05*k;q.segments=3
    b=bmesh.new();bmesh.ops.create_cube(b,size=1);me=bpy.data.meshes.new('sl');b.to_mesh(me);b.free();me.materials.append(d);o=bpy.data.objects.new('sl',me);C.objects.link(o);o.scale=(.30*k,.60*k,.10*k);o.location=P(-.46,0,.575);o.rotation_euler=(0,0,math.radians(yaw))
    cyl(P(0,-.44,0),P(0,-.425,0),.40*k,.40*k,d,48,0);cyl(P(0,-.46,0),P(0,-.43,0),.33*k,.33*k,T_('wr','#e8431b'),48,.01*k)
    tube([P(.62+.13*math.cos(t),0,.16+.13*math.sin(t)) for t in np.linspace(0,6.283,30,endpoint=False)],.030*k,T_('wg','#f3eedd'),True);return P(.76,0,.16)
def curve(P,r,m,n=14):
    """a soft line through the points"""
    P=[V3(p) for p in P];Q=[P[0]]+P+[P[-1]];L=[]
    for i in range(1,len(Q)-2):
        a,b,c,d=Q[i-1:i+3]
        for t in np.linspace(0,1,n,endpoint=False):L.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t**3))
    return tube(L+[P[-1]],r,m)
def bar(a,b,w,m,n_,lift):   # a painted stroke on a board
    a,b=V3(a),V3(b);d=(b-a);plate((a+b)/2+n_*lift,d.normalized(),n_.cross(d).normalized(),[(d.length/2,w),(-d.length/2,w),(-d.length/2,-w),(d.length/2,-w)],.003,m)
if POSE=='o_go':       # ready to leave: bag, boots, bottle, ball, the map on the phone
    bg_=T_('bag','#1d4f9a','#8fb8ff');ye=T_('bst','#ffc21f')
    skinmesh(seg((-.34,.06,.185),(.20,.06,.185),[(0,.155),(.06,.185),(.5,.195),(.94,.185),(1,.155)]),bg_,vox=.012,it=3)
    for x in(-.20,.06):tube([V3((x,.06+.198*math.sin(t),.185+.198*math.cos(t))) for t in np.linspace(-2.2,2.2,30)],.016,ye)
    curve([(-.20,-.08,.32),(-.17,-.11,.43),(-.07,-.11,.49),(.03,-.11,.43),(.06,-.08,.32)],.017,ye)
    bt=T_('bt','#e8431b');so=T_('sl2','#f3eedd')
    [(shoe((x,y,.100),d,(0,0,1),bt,so,True),cyl((x,y,.118),(x,y,.1365),.030,.030,fl('in','#10231a'),bev=0)) for x,y,d in((-.30,-.30,(.62,-.78,0)),(-.10,-.28,(.50,-.86,0)))]
    ball(football,(.26,-.24,.125),.125,(.5,.35,.3));bottle(.43,-.12,'#8fd0cf',k=1.25)
    u=nz((.10,.16,1));v=V3((1,-.12,-.1));q=V3((.12,.34,.46));pp=[(.42*a,.215*b) for a,b in((1,1),(-1,1),(-1,-1),(1,-1))];n_=nz(u.cross(nz(v)));n_=n_ if n_.y<0 else -n_;plate(q,u,nz(v),pp,.034,T_('ph3','#10231a'));plate(q+n_*.0178,u,nz(v),[(a*.93,b*.88) for a,b in pp],.002,fl('mp1','#cfe6c4'))
    g=q+n_*.0200;V=nz(v)
    for a,b,w_ in(((-.37,-.13),(.38,.05),.020),((.02,-.185),(.12,.185),.016),((-.25,.185),(.05,-.06),.013),((.24,-.185),(.20,.03),.012)):bar(g+u*a[0]+V*a[1],g+u*b[0]+V*b[1],w_,fl('rd','#fffdf0'),n_,0)
    z=g+u*.245+V*.02+n_*.07;cyl(z-u*.02,z-u*.17-n_*.05,.086,.004,T_('pin','#e8431b'),bev=0);skinmesh([(z+u*.005,.098)],T_('pin','#e8431b'),vox=.007,it=1);skinmesh([(z+u*.005+n_*.072,.040)],fl('pd','#fffdf0'),vox=.005,it=1)
    shot((-.30,-2.3,.90),(.05,0,.4),40,1300,1500)
if POSE=='o_make':     # a whistle, the cones, a ball: a game begins
    e=whistle((.04,-.12,.215),.345,-24)
    curve([e,e+V3((.20,.05,-.05)),(.44,-.16,.03),(.50,-.36,.016),(.26,-.50,.016),(-.06,-.46,.016),(-.34,-.50,.016),(-.48,-.34,.016)],.014,T_('cord','#e8431b'))
    cone_(.02,.42,2.75);cone_(-.42,.16,1.25);ball(football,(.40,.05,.135),.135,(.6,.2,.3));ball(pickle,(-.34,-.28,.075),.075,(.3,.2,.1))
    shot((-.30,-2.3,.85),(0,0,.4),40,1300,1500)
if POSE=='o_all':      # the gear of every game in one rack
    for k,(kind,x,a,c,z) in enumerate((('tennis',-.10,-24,'#e8431b',.14),('badminton',.02,3,'#1d4f9a',.22),('pickleball',.13,24,'#57379a',.15),('tt',.27,40,'#e8431b',.13))):
        t=math.radians(a);h=V3((math.sin(t),.10,math.cos(t)));racket(kind,V3((x,.10+.03*k,z))+h*.10,h,(.12,-1,.1),c)
    ball(football,(-.28,-.16,.118),.118,(.5,.35,.3));ball(basket,(-.03,-.26,.128),.128,(.35,.25,.75));ball(volley,(.23,-.18,.114),.114,(.5,.3,.5));ball(tennis,(.17,-.40,.050),.050,(.5,.2,.9));ball(pickle,(-.20,-.40,.060),.060,(.3,.2,.1));ball(ping,(.28,-.42,.032),.032);ball(shuttle,(.40,-.30,.072),.052,(1.35,0,.5))
    shot((-.12,-2.2,.62),(0,0,.4),40,1200,1500)
if POSE=='o_team':     # the coach's board, the armband, the watch, the water
    u=nz((0,.34,1));v=V3((1,0,0));n_=V3((0,-1,.34)).normalized();q=V3((0,.20,.49));W_,H_=.335,.46;rect=lambda a,b:[(b,a),(-b,a),(-b,-a),(b,-a)]
    plate(q,u,v,rect(W_,H_),.030,T_('bw1','#c77a33'));plate(q+n_*.016,u,v,rect(W_-.035,H_-.035),.004,T_('bg1','#1f6a2c','#58b545',.1));g=q+n_*.019;wh=fl('wl','#f3eedd');p=lambda x,z:g-v*z*1.08+u*x*1.06
    for a,b in(((-.37,-.24),(.37,-.24)),((-.37,.24),(.37,.24)),((-.37,-.24),(-.37,.24)),((.37,-.24),(.37,.24)),((0,-.24),(0,.24)),((-.37,-.12),(-.25,-.12)),((-.37,.12),(-.25,.12)),((-.25,-.12),(-.25,.12)),((.37,-.12),(.25,-.12)),((.37,.12),(.25,.12)),((.25,-.12),(.25,.12))):bar(p(*a),p(*b),.006,wh,n_,0)
    tube([p(.085*math.cos(t),.085*math.sin(t)) for t in np.linspace(0,6.283,40,endpoint=False)],.006,wh,True)
    for x,z,c in((-.30,0,'#ffc21f'),(-.16,.15,'#ffc21f'),(-.14,-.13,'#ffc21f'),(-.06,.03,'#ffc21f'),(.10,.13,'#e8431b'),(.16,-.15,'#e8431b'),(.28,.02,'#e8431b')):cyl(p(x,z),p(x,z)+n_*.022,.033,.031,T_('mg'+c,c),36,.004)
    for L in(((-.14,-.13),(-.05,-.20),(.06,-.17),(.12,-.05)),((-.16,.15),(-.05,.19),(.03,.17))):
        P=[p(*a)+n_*.004 for a in L];curve(P,.0085,fl('ar','#fffdf0'));d=(P[-1]-P[-2]).normalized();s_=n_.cross(d).normalized();plate(P[-1]+d*.022,d,s_,[(.034,0),(-.022,.032),(-.022,-.032)],.006,fl('ar','#fffdf0'))
    tl=T_('tr','#1d4f9a','#8fb8ff');cube(.27,-.16,.07,.34,.26,.14,tl,.02)
    for i,(x,y,c) in enumerate(((.17,-.21,'#8fd0cf'),(.27,-.21,'#8fd0cf'),(.37,-.21,'#ffc21f'),(.22,-.10,'#8fd0cf'),(.32,-.10,'#8fd0cf'))):bottle(x,y,c,k=1.35)
    b_=T_('arm','#ffc21f');a0=V3((-.29,-.20,.062));o=tube([a0+V3((.095*math.cos(t),.075*math.sin(t),0)) for t in np.linspace(0,6.283,48,endpoint=False)],.010,b_,True)
    for z in np.linspace(-.05,.05,19):tube([a0+V3((.095*math.cos(t),.075*math.sin(t),z)) for t in np.linspace(0,6.283,48,endpoint=False)],.0085,b_,True)
    for t in(-.35,0,.35):pass
    sw=V3((-.06,-.32,.085));cyl(sw+V3((0,.02,0)),sw+V3((0,-.02,0)),.082,.082,T_('sw','#e8431b'),56,.008);cyl(sw+V3((0,-.018,0)),sw+V3((0,-.024,0)),.064,.064,fl('sf1','#fffdf0'),48,0);bar(sw+V3((0,-.026,0)),sw+V3((.028,-.026,.038)),.005,fl('hn','#10231a'),V3((0,-1,0)),0);cyl(sw+V3((0,0,.080)),sw+V3((0,0,.112)),.016,.016,T_('sb','#10231a'),24,.003)
    shot((-.25,-2.4,.90),(.0,0,.45),40,1200,1500)
