# one body, true proportions (1.80 m, 7.5 heads); drama comes from the lens and the pose, never from stretched bones
src=open('/tmp/v25/h3/fig.py').read();exec(src[:src.index("if POSE=='kick'")])
import os
V3=Vector
def nz(v):return V3(v).normalized()
def rot(yaw=0,pitch=0,roll=0):return Matrix.Rotation(math.radians(yaw),3,'Z')@Matrix.Rotation(math.radians(pitch),3,'X')@Matrix.Rotation(math.radians(roll),3,'Y')
def ik(a,b,l1,l2,pole):
    a,b,pole=V3(a),V3(b),V3(pole);d=b-a;L=min(d.length,(l1+l2)*.995);u=d.normalized();b=a+u*L;x=(l1*l1-l2*l2+L*L)/(2*L);h=math.sqrt(max(0,l1*l1-x*x));q=pole-u*pole.dot(u);q=q.normalized() if q.length>1e-4 else u.orthogonal();return a+u*x+q*h,b
def skinmesh(S_,m,vox=.011,it=3,cuts=()):
    """spheres -> one smooth skin; cuts flatten a hem: (point, axis, reach)"""
    b=bmesh.new()
    for p,r in S_:bmesh.ops.create_icosphere(b,subdivisions=2 if r<.02 else 3,radius=r,matrix=Matrix.Translation(p))
    me=bpy.data.meshes.new('b');b.to_mesh(me);b.free();me.materials.append(m);o=bpy.data.objects.new('b',me);C.objects.link(o)
    q=o.modifiers.new('r','REMESH');q.mode='VOXEL';q.voxel_size=vox;q.use_smooth_shade=True;q=o.modifiers.new('s','SMOOTH');q.iterations=it;q.factor=.5
    if cuts:
        bpy.context.view_layer.update();m2=bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()));o.modifiers.clear();o.data=m2
        for p,ax,R in cuts:
            for v in m2.vertices:
                w=v.co-p;k=w.dot(ax)
                if 0<k<R and (w-ax*k).length<R:v.co-=ax*k
        m2.shade_smooth()
    return o
def seg(A,B,prof,off=None):
    """prof: (t, radius, push) ; push moves the flesh along off"""
    A,B=V3(A),V3(B);L=(B-A).length;n=max(3,int(L/.008));T=np.linspace(0,1,n);r=np.interp(T,[p[0] for p in prof],[p[1] for p in prof]);k=np.interp(T,[p[0] for p in prof],[p[2] if len(p)>2 else 0 for p in prof]);w_=max(1,n//6)*2+1;sm1=lambda q:np.convolve(np.pad(q,w_//2,mode='edge'),np.hanning(w_+2)[1:-1]/np.hanning(w_+2)[1:-1].sum(),'valid');r=sm1(r);k=sm1(k);off=V3(off) if off is not None else V3((0,0,0))
    return [(A+(B-A)*t+off*kk,rr) for t,rr,kk in zip(T,r,k)]
def grip(c,h,a,right,r,sc=1.1,tuck=0):
    """a closed hand on a handle. c centre of the grip, h to the head of the racket, a from elbow to wrist. returns spheres, wrist"""
    c,h=V3(c),nz(h);t=V3(a)-h*V3(a).dot(h);t=t.normalized() if t.length>.05 else h.orthogonal();p=(t.cross(h) if right else h.cross(t)).normalized();fr=.0112*sc;R=r+fr*.9;S_=[]
    W=c+p*(r+.021*sc)-t*.082*sc-h*.012
    for i,o in enumerate((.035,.012,-.012,-.034)):
        K=c+p*(R+.004)+t*.010*sc+h*o*sc;B=W+h*o*.62*sc+t*.012
        S_+=seg(B,K,[(0,.0185*sc),(1,.0135*sc)])
        arc=[c+h*o*sc+(p*math.cos(f)+t*math.sin(f))*R for f in np.radians(np.linspace(18,238-8*i,22))]
        for j,q in enumerate(arc):S_.append((q,fr*(1.06-.010*j)))
    b0=W+h*.030*sc+t*.022*sc-p*.006;b1=c-t*(R+.004)+h*.030*sc+p*.012;b2=c-t*(R+.001)*.8-p*R*.62+h*.050*sc;b3=c-p*(R+.003)+t*.010+h*.058*sc
    S_+=seg(b0,b1,[(0,.020*sc),(1,.0150*sc)])+seg(b1,b2,[(0,.0145*sc),(1,.0125*sc)])+seg(b2,b3,[(0,.0125*sc),(1,.0105*sc)])
    return S_,W
def openhand(W,d,n,right,curl=14,spread=1,sc=1.1,thumb=1):
    """W wrist, d to the finger tips, n where the palm looks"""
    W,d=V3(W),nz(d);n=V3(n);n=(n-d*n.dot(d)).normalized();s=(d.cross(n) if right else n.cross(d)).normalized();S_=[]  # s: to the thumb
    for i,(o,l) in enumerate(((.032,.072),(.011,.080),(-.011,.075),(-.031,.060))):
        K=W+d*.092*sc+s*o*sc;S_+=seg(W+d*.01+s*o*.55*sc,K,[(0,.0185*sc),(.6,.0165*sc),(1,.0130*sc)]);q=K;e=(d+s*o*5.5*spread).normalized();ax=e.cross(n).normalized()
        for j,f in enumerate((.44,.31,.25)):
            e=Matrix.Rotation(math.radians(curl*(.7 if j==0 else 1.1)),3,ax)@e;q2=q+e*l*f*sc;S_+=seg(q,q2,[(0,(.0120-.0009*j)*sc),(1,(.0113-.0010*j)*sc)]);q=q2
    b0=W+s*.024*sc+d*.022*sc+n*.004;b1=b0+(s*.75*thumb+d*.75+n*.25).normalized()*.044*sc;b2=b1+(s*.35*thumb+d+n*.3).normalized()*.032*sc;b3=b2+(s*.15*thumb+d+n*.35).normalized()*.026*sc
    return S_+seg(b0,b1,[(0,.020*sc),(1,.0145*sc)])+seg(b1,b2,[(0,.0140*sc),(1,.0125*sc)])+seg(b2,b3,[(0,.0125*sc),(1,.0105*sc)]),W
def tube(P,r,m,cyc=False):
    cu=bpy.data.curves.new('t','CURVE');cu.dimensions='3D';cu.bevel_depth=r;cu.bevel_resolution=4;q=cu.splines.new('POLY');q.points.add(len(P)-1);q.use_cyclic_u=cyc
    for a_,b_ in zip(q.points,P):a_.co=(*b_,1)
    cu.materials.append(m);o=bpy.data.objects.new('t',cu);C.objects.link(o);return o
def plate(c,u,v,pts,th,m):
    """a flat board: pts in (u,v), thickness th"""
    c,u,v=V3(c),V3(u),V3(v);n=u.cross(v).normalized();N=len(pts);P=[c+u*a+v*b+n*s*th/2 for s in(1,-1) for a,b in pts];o=obj('pl',P,[tuple(range(N)),tuple(range(2*N-1,N-1,-1))]+[(i,i+N,(i+1)%N+N,(i+1)%N) for i in range(N)],m,False);q=o.modifiers.new('b','BEVEL');q.width=th*.3;q.segments=2;q.limit_method='ANGLE';return o
def racket(kind,c,h,face,col):
    """c: centre of the grip; h: to the head; face: normal of the strings"""
    c,h=V3(c),nz(h);f=V3(face);f=(f-h*f.dot(h)).normalized();s=h.cross(f).normalized();fr=toon('fr',col,rim='#fff3d8',br=.12);st=toon('st','#fffaf0',rim=None,br=.05,shade=(.5,.5,.5),mid=(.8,.8,.8));gr=toon('gr','#10231a',rim=None,br=.1)
    if kind in('badminton','tennis'):
        tn=kind=='tennis';r=.0165 if tn else .0135;b=c-h*(.085 if tn else .075);g=c+h*(.10 if tn else .085);hl,hw=(.172,.132) if tn else (.142,.112);L=.685 if tn else .675;hc=b+h*(L-hl)
        tube([b,g],r,gr);tube([b-h*.006,b+h*.008],r*1.25,gr)
        th=hc-h*hl
        if tn:
            for k in(-1,1):tube([g,g+h*.05+s*k*.012,hc-h*hl*.80+s*k*hw*.62],.0085,fr)
            tube([hc-h*hl*.84-s*hw*.55,hc-h*hl*.90,hc-h*hl*.84+s*hw*.55],.008,fr)
        else:tube([g,th],.0048,fr);tube([g-h*.01,g+h*.02],.0095,fr)
        tube([hc+h*hl*math.cos(t)+s*hw*math.sin(t) for t in np.linspace(0,2*math.pi,72,endpoint=False)],.0100 if tn else .0062,fr,True)
        for k in np.linspace(-.86,.86,15 if tn else 17):q=math.sqrt(1-k*k);tube([hc+s*hw*k-h*hl*q,hc+s*hw*k+h*hl*q],.0011,st)
        for k in np.linspace(-.88,.88,18 if tn else 20):q=math.sqrt(1-k*k);tube([hc+h*hl*k-s*hw*q,hc+h*hl*k+s*hw*q],.0011,st)
        return r,hc
    if kind=='pickleball':
        r=.0165;b=c-h*.060;g=c+h*.062;hl,hw=.140,.100;hc=g+h*(hl+.012);tube([b,g+h*.02],r,gr);tube([b-h*.005,b+h*.006],r*1.22,gr);rr=.045;pts=[]
        for sx,sy,a0 in((1,1,0),(-1,1,90),(-1,-1,180),(1,-1,270)):
            for a in np.radians(np.linspace(a0,a0+90,9)):pts.append((sx*(hl-rr)+rr*math.cos(a),sy*(hw-rr)+rr*math.sin(a))) if False else pts.append(((hl-rr)*(1 if a0 in(0,270) else -1)+rr*math.cos(a),(hw-rr)*(1 if a0 in(0,90) else -1)+rr*math.sin(a)))
        plate(hc,h,s,pts,.015,gr);plate(hc+f*.002,h,s,[(a*.93,b_*.91) for a,b_ in pts],.0135,fr);plate(hc-f*.002,h,s,[(a*.93,b_*.91) for a,b_ in pts],.0135,fr)
        tube([g,g+h*.03+s*.045],.008,gr);tube([g,g+h*.03-s*.045],.008,gr);return r,hc
    r=.0145;b=c-h*.050;g=c+h*.050;R_=.078;hc=g+h*(R_+.004);wd=toon('wd','#c48a48',rim=None,br=.12);bl=[(R_*1.03*math.cos(t),R_*math.sin(t)) for t in np.linspace(-2.62,2.62,50)]
    tube([b,g],r,wd);plate(hc,h,s,bl+[(-R_*1.12,.016),(-R_*1.12,-.016)],.007,wd);rb=[(a,b_) for a,b_ in bl if a>-.060]
    plate(hc+f*.0052,h,s,rb,.004,fr);plate(hc-f*.0052,h,s,rb,.004,gr);return r,hc
HAIR={'m':0,'w':1}
def pip(x,z,P):
    c=np.zeros(len(x),bool)
    for (x1,y1),(x2,y2) in zip(P,P[1:]+P[:1]):
        if y1!=y2:c^=((y1>z)!=(y2>z))&(x<(x2-x1)*(z-y1)/(y2-y1)+x1)
    return c
def face(c,R,s,tone,hairm,style,mouth='grit',w=False):
    T=Matrix.Translation(c)@R.to_4x4();W=lambda p:T@V3([v*s for v in p[:3]]);f=lambda L:[(W(p),p[3]*s) for p in L]
    def ch(*P):
        Q=[]
        for a,b in zip(P,P[1:]):Q+=seg(W(a),W(b),[(0,a[3]*s),(1,b[3]*s)])
        return Q
    jw=.25 if w else .30
    S_=f([(0,.10,.34,.80),(0,-.02,.05,.76),(0,-.10,-.18,.70)])+ch((-.36,-.20,-.46,jw),(-.10,-.47,-.76,.20 if w else .25),(.10,-.47,-.76,.20 if w else .25),(.36,-.20,-.46,jw))+ch((0,-.74,.20,.07),(0,-.90,-.10,.105))+ch((-.07,-.82,-.15,.075),(.07,-.82,-.15,.075))
    for a in(-1,1):S_+=ch((a*.79,.08,.12,.12),(a*.80,.06,-.16,.085))
    o=skinmesh(S_,ink,vox=.0024,it=6);bpy.context.view_layer.update();me=bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()));o.modifiers.clear();o.data=me;me.shade_smooth()
    n=len(me.vertices);v=np.empty(n*3);me.vertices.foreach_get('co',v);I=np.array(T.inverted());q=(v.reshape(-1,3)@I[:3,:3].T+I[:3,3])/s;x,y,z=q.T;fr=y<-.15;col=np.ones((n,4));base=np.array(lin(tone));col[:]=base
    dk=np.array(lin('#1a0f0c'));lip=base*np.array([.62,.36,.36,1]) if w else base*np.array([.72,.52,.50,1]);ax=abs(x)
    br=[(.15,.25),(.34,.40),(.60,.37),(.70,.27),(.58,.30),(.35,.31),(.17,.15)] if w else [(.12,.25),(.34,.42),(.64,.38),(.72,.26),(.58,.28),(.34,.29),(.14,.12)]
    col[fr&pip(ax,z,br)]=dk
    ey=[(.17,-.01),(.25,.10),(.40,.145),(.55,.08),(.63,.02),(.52,-.06),(.36,-.085),(.23,-.06)];e=fr&pip(ax,z,ey);col[e]=lin('#fffaf0');col[e&(np.hypot(x-np.sign(x)*.40-.015,z-.035)<.105)]=dk
    lash=[(.14,.0),(.24,.13),(.40,.185),(.57,.12),(.70,.07 if w else .03),(.55,.065),(.40,.12),(.25,.075)];col[fr&pip(ax,z,lash)]=dk
    col[fr&(np.hypot((ax-.075)/1.5,z+.215)<.026)]=base*np.array([.45,.35,.35,1])
    if mouth=='open':
        m=[(-.29,-.40),(-.15,-.425),(0,-.435),(.15,-.425),(.29,-.40),(.25,-.53),(.14,-.64),(0,-.675),(-.14,-.64),(-.25,-.53)];b=[(a*1.14,(b_+.53)*1.20-.53) for a,b_ in m];col[fr&pip(x,z,b)]=lip;k=fr&pip(x,z,m);col[k]=lin('#3a0d0d');col[k&(z>-.505)]=lin('#fffaf0');col[k&(np.hypot(x,(z+.70)*1.1)<.12)]=lin('#c8453a')
    else:
        m=[(-.24,-.455),(-.10,-.47),(.10,-.47),(.28,-.43),(.24,-.48),(.10,-.525),(-.10,-.525),(-.20,-.50)];b=[(-.20,-.45),(-.08,-.415),(0,-.43),(.08,-.415),(.22,-.44),(.16,-.56),(0,-.60),(-.14,-.56)]
        if w:col[fr&pip(x,z,b)]=lip
        col[fr&pip(x,z,m)]=dk
    at=me.color_attributes.new('col','FLOAT_COLOR','POINT');at.data.foreach_set('color',col.ravel());me.materials.clear();me.materials.append(toon('fc','#ffffff',src='col',rim=None,br=.10,t1=.12,t2=.40,mid=(.60,.50,.50)))
    L=f([(0,.20,.46,.84),(0,.30,.20,.80)])
    if style=='short':
        L=f([(0,.20,.44,.83),(0,.28,.20,.79)])
        for x in np.linspace(-.48,.48,7):L+=ch((x,-.50+abs(x)*.25,.80,.20),(x*.95+.05,-.52+abs(x)*.2,1.02,.19),(x*.9+.16,-.15,1.24-abs(x-.1)*.35,.20))
    elif style=='crop':L=f([(0,.19,.44,.835),(0,.28,.20,.79),(0,-.12,.60,.66)])
    else:
        L+=ch((-.66,-.24,.62,.24),(-.25,-.50,.84,.22),(.05,-.52,.88,.22),(.66,-.24,.62,.24))+ch((-.76,-.10,.45,.17),(-.79,.08,.02,.11))+ch((.76,-.10,.45,.17),(.79,.08,.02,.11))
        if style=='tail':L+=ch((0,.95,.75,.30),(.25,1.45,.95,.33),(.7,2.05,.55,.28),(1.1,2.45,-.05,.17),(1.25,2.55,-.5,.04))
        if style=='bun':L+=f([(0,.72,1.16,.44)])
        if style=='braid':
            for k in range(8):L+=f([(.10*k+.1*(k%2),.95+.16*k,.60-.27*k,.26-.018*k)])
    skinmesh(L,hairm,vox=.0050,it=3);return W
def band(W,s,m):
    """a sweat band round the brow"""
    P=[W((.81*math.sin(a),.12-.81*math.cos(a),.56+.05*math.cos(a))) for a in np.linspace(0,2*math.pi,48,endpoint=False)];o=tube(P,.095*s,m,True)
def shoe(ank,d,up,col,sole,studs=False):
    """ankle, where the toes point, the top of the foot; 27 cm"""
    d=nz(d);u=V3(up);u=(u-d*u.dot(d)).normalized();s=d.cross(u);h=V3(ank)-d*.055-u*.070;P=lambda a,b,c,r:(h+d*a+u*b+s*c,r);ln=lambda *q:sum([[(x[0]+(y[0]-x[0])*t,x[1]+(y[1]-x[1])*t) for t in np.linspace(0,1,10)] for x,y in zip(q,q[1:])],[])
    up_=ln(P(.022,.036,0,.036),P(.075,.046,0,.040),P(.13,.036,0,.040),P(.195,.026,.006,.037),P(.238,.020,.004,.026))+ln(P(.13,.030,.012,.034),P(.20,.022,.014,.032))+ln(P(.13,.030,-.012,.034),P(.20,.022,-.012,.030))+ln(P(.040,.070,0,.040),P(.050,.100,0,.040))
    skinmesh(up_,col,vox=.0085,it=3);so=ln(P(.018,.004,0,.032),P(.10,.004,0,.028),P(.17,.002,.004,.038),P(.225,.004,.004,.032),P(.250,.010,.002,.020));so=[(p-u*max(0,0),r) for p,r in so]
    o=skinmesh(so,sole,vox=.0085,it=2)
    for v in []:pass
    bpy.context.view_layer.update();m2=bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()));o.modifiers.clear();o.data=m2
    for v in m2.vertices:
        k=(v.co-h).dot(u)
        if k<-.014:v.co-=u*(k+.014)
    if studs:
        for a,c in((.025,.020),(.025,-.020),(.155,.030),(.155,-.026),(.205,.026),(.205,-.022),(.235,.002)):
            b=bmesh.new();bmesh.ops.create_cone(b,cap_ends=True,segments=10,radius1=.0095,radius2=.0065,depth=.018,matrix=Matrix.Translation(h+d*a+s*c-u*.022)@(-u).to_track_quat('Z','Y').to_matrix().to_4x4());me=bpy.data.meshes.new('s');b.to_mesh(me);b.free();me.materials.append(white);C.objects.link(bpy.data.objects.new('s',me))
    else:
        for a in(.03,.075,.125,.175,.215):plate(h+d*a-u*.0145,d,s,[(-.007,-.026),(.007,-.026),(.007,.026),(-.007,.026)],.004,toon('tr2','#10231a',rim=None))
MARK=[]
def person(P,sex='m',pel=(0,0,0),ch=(0,0,0),hd=(0,0,0),rf=None,lf=None,rk=None,lk=None,rh=None,lh=None,re=None,le=None,rt=None,lt=None,ru=None,lu=None,kit='#e8431b',kit2='#f3eedd',sh='#12351d',sock='#f3eedd',boot_='#ffc21f',sole='#f3eedd',tone='#c9713f',style=None,mouth='grit',studs=False,hb=None,num=None,pads=False,lowsock=False):
    """rh/lh: dict(at=…, hold=(axis,radius)) or dict(at=wrist, dir, palm, curl). feet: ankle points; rt toes, ru top of the foot"""
    w=sex=='w';style=('short' if style in('tail','bun','braid') else style) if not w else ('tail' if style in(None,'crop','short') else style);Rp,Rc,Rh=rot(*pel),rot(*ch),rot(*hd);P=V3(P);k=.96 if w else 1;X=V3((1,0,0));Y=V3((0,1,0));Z=V3((0,0,1))
    sk=toon('skin',tone,rim='#ffe0b0',br=.16);kt=toon('kit',kit,rim='#fff3d8',br=.26);k2=toon('kit2',kit2,rim=None,br=.05);so=toon('so',sh,rim='#6fcf7d',br=.22);sc=toon('sock',sock,rim='#ffffff',br=.16);bt=toon('bt',boot_,rim='#fff6cf',br=.16);sl=toon('sl',sole,rim=None,br=.1,mid=(.7,.66,.6));hr=toon('hair','#1c1512',rim='#e8431b',mid=(.3,.3,.3),br=.2)
    shw,hpw,wa,rb=(.158,.098,.060,.078) if w else (.182,.092,.068,.090)
    Wst=P+Rp@Z*.15*k;Cst=Wst+((Rp@Z+Rc@Z*2).normalized())*.17*k;Nk=Cst+Rc@Z*.205*k;side={-1:-1,1:1}
    sho={a:Cst+Rc@(Z*.135*k+X*a*shw) for a in(-1,1)}   # a=-1 is the player's right
    hip={a:P+Rp@(X*a*hpw-Z*.03) for a in(-1,1)}
    U,Fo,Th,Sh=.300*k,.262*k,.440*k,.430*k
    SK=[];KIT=[];SHO=[];kc=[];sc_=[]
    # arms
    for a,hnd,pole in((-1,rh,re),(1,lh,le)):
        right=a==-1;S0=sho[a];tgt=V3(hnd['at']);S0=S0+nz(tgt-S0)*.030+(Rc@Z)*max(0,nz(tgt-S0).dot(Rc@Z))*.045;pole=V3(pole) if pole else Rc@(X*a*.5+Y*.6-Z*.6)
        if 'hold' in hnd:
            ax,r=hnd['hold'];el=S0+nz(pole)*.2
            for _ in range(12):hs,wr=grip(tgt,ax,nz(tgt-el),right,r);el,w2=ik(S0,wr,U,Fo,pole)
            if (w2-wr).length>.01:print('REACH',a,round((w2-wr).length,3))
        else:
            el,wr=ik(S0,tgt,U,Fo,pole);fd=(wr-el).normalized();hs,_=openhand(wr+fd*.004,hnd.get('dir') or fd,hnd.get('palm',(0,-1,0)),right,hnd.get('curl',14),hnd.get('spread',1))
            if (wr-tgt).length>.01:print('FAR',a,round((wr-tgt).length,3))
        MARK.append(wr);skinmesh(hs,sk,vox=.0045,it=3);g=.90 if w else 1;ud=(el-S0).normalized()
        SK+=seg(S0,el,[(0,.056*g),(.25,.053*g),(.55,.050*g),(.85,.039*g),(1,.038*g)]);SK+=seg(el,wr,[(0,.038*g),(.22,.045*g),(.55,.038*g),(.9,.0265*g),(1,.025*g)])
        KIT+=seg(Cst+Rc@(Z*.10+X*a*shw*.55),S0,[(0,.085*g),(1,.068*g)])+seg(S0,S0+ud*U*.60,[(0,.069*g),(.5,.067*g),(1,.072*g)]);hem=S0+ud*U*.56;kc.append((hem,ud,.13))
        tr=skinmesh(seg(hem-ud*.016,hem+ud*.004,[(0,.0725*g),(1,.0735*g)]),k2,vox=.009,it=1,cuts=((hem+ud*.006,ud,.13),(hem-ud*.018,-ud,.13)))
        if hnd.get('wrist',True):fd=(wr-el).normalized();skinmesh(seg(wr-fd*.066,wr-fd*.018,[(0,.0345*g),(1,.0325*g)]),k2,vox=.0065,it=1,cuts=((wr-fd*.016,fd,.08),(wr-fd*.068,-fd,.08)))
    # torso in the shirt
    for a in(-1,1):
        x=lambda R_,v,z,y=0:R_@(X*a*v+Z*z+Y*y)
        KIT+=seg(P+x(Rp,hpw+.004,-.03),P+x(Rp,hpw-.002,.06),[(0,.110 if w else .122),(1,.102 if w else .112)])+seg(P+x(Rp,hpw-.002,.06),Wst+x(Rp,wa,0),[(0,.102 if w else .112),(1,.090 if w else .100)])+seg(Wst+x(Rp,wa,0),Cst+x(Rc,rb,0,-.008),[(0,.088 if w else .096),(1,.101 if w else .112)])+seg(Cst+x(Rc,rb,0,-.008),Cst+x(Rc,rb+.018,.085,-.004),[(0,.101 if w else .112),(1,.092 if w else .102)])+seg(Cst+x(Rc,rb+.01,.10),Cst+x(Rc,.035,.155),[(0,.085),(1,.062)])
    KIT+=seg(P+Rp@Z*.02,Cst,[(0,.105),(1,.11)])+seg(Cst,Cst+Rc@Z*.13,[(0,.11),(1,.075)]);hm=P+Rp@Z*-.045;kc.append((hm,-(Rp@Z),.30));KIT+=seg(hip[-1]+Rp@Z*.02,hip[1]+Rp@Z*.02,[(0,.110 if w else .122),(1,.110 if w else .122)])
    skinmesh(KIT,kt,vox=.0105,it=4,cuts=kc)
    Hc=Nk+Rc@Z*.050+Rh@(Z*.105-Y*.018);SK+=seg(Cst+Rc@Z*.13,Hc-Rh@(Z*.03-Y*.02),[(0,.060),(.5,.050 if w else .056),(1,.050 if w else .056)])
    W=face(Hc,Rh,.106 if w else .112,tone,hr,style or ('tail' if w else 'short'),mouth,w);MARK.append(Hc)
    if hb:band(W,.106 if w else .112,toon('hb',hb,rim=None,br=.1))
    # legs
    for a,ft,pole,td,tu in((-1,rf,rk,rt,ru),(1,lf,lk,lt,lu)):
        H=hip[a];pole=V3(pole) if pole else Rp@(-Y+X*a*.15);kn,an=ik(H,ft,Th,Sh,pole);td_=V3(td) if td else Rp@-Y;sd=(an-kn).normalized();td=nz(td_);bk=(-td+sd*td.dot(sd));bk=bk.normalized() if bk.length>.1 else V3((0,1,0));thd=(kn-H).normalized();g=1.0
        if (an-V3(ft)).length>.01:print('LEG',a,round((an-V3(ft)).length,3))
        fwd=-(bk)
        SK+=seg(H,kn,[(0,.092),(.3,.084,.01),(.7,.066,.008),(1,.053)],-bk)+seg(kn,an,[(0,.052),(.12,.051,.002),(.33,.055,.012),(.6,.044,.006),(.9,.031),(1,.031)],bk)
        skinmesh(seg(kn+(an-kn)*(.72 if lowsock else .30),an,[(0,.0365 if lowsock else .0605),(.25,.036 if lowsock else .0575),(.5,.036 if lowsock else .049),(1,.032)],bk*.008),sc,vox=.0085,it=2,cuts=((kn+(an-kn)*(.73 if lowsock else .31),-sd,.10),))
        e=H+(kn-H)*.60;SHO+=seg(H,e+thd*.05,[(0,.100 if w else .108),(.5,.100),(1,.102)]);sc_.append((e,thd,.20))
        skinmesh(seg(e-thd*.022,e+thd*.004,[(0,.1055),(1,.1060)]),k2,vox=.0095,it=1,cuts=((e+thd*.003,thd,.2),(e-thd*.020,-thd,.2)))
        shoe(an,td,V3(tu) if tu else -sd,bt,sl,studs)
        if pads:skinmesh(seg(kn-thd*.055-bk*.012,kn+sd*.055-bk*.012,[(0,.060),(1,.058)]),toon('pad','#10231a',rim='#8fb8a0',br=.14),vox=.008,it=2)
    SHO+=seg(hip[-1]+Rp@Z*.03,hip[1]+Rp@Z*.03,[(0,.098 if w else .106)]*1+[(1,.098 if w else .106)])+seg(hip[-1]+Rp@Z*.07,hip[1]+Rp@Z*.07,[(0,.086),(1,.086)])
    skinmesh(SHO,so,vox=.0105,it=3,cuts=sc_);skinmesh(SK,sk,vox=.0085,it=3)
    print('head',[round(v,2) for v in Hc])
def ball(fn,c,r,e=(.5,.35,.3)):
    o=ball_toon(fn())
    for q in list(o.children):
        if q.name.startswith('fz'):bpy.data.objects.remove(q)
    o.scale=(r,)*3;o.location=c;o.rotation_euler=e;return o
def shot(loc,tgt,lens,w=1400,h=1700,sun=(-.45,.80,-.62),roll=0):
    light('SUN',(0,0,0),sun,4.3,'#ffffff',.01);world('#ffffff',.10);S.render.engine='BLENDER_EEVEE';camera(loc,tgt,lens,w,h);S.camera.data.sensor_fit='HORIZONTAL'
    if roll:S.camera.rotation_euler=(S.camera.rotation_euler.to_matrix()@Matrix.Rotation(math.radians(roll),3,'Z')).to_euler()
    bpy.context.view_layer.update();cam=S.camera;M=cam.matrix_world.inverted();dg=bpy.context.evaluated_depsgraph_get();X_=[];
    for o in bpy.data.objects:
        if o.type in('MESH','CURVE') and not o.hide_render and not o.name.startswith('sh.') and o.name!='sh':
            e=o.evaluated_get(dg);me=e.to_mesh();n=len(me.vertices);v=np.empty(n*3);me.vertices.foreach_get('co',v);v=v.reshape(-1,3);A=np.array(M@o.matrix_world);v=v@A[:3,:3].T+A[:3,3];X_.append(v[:,:2]/-v[:,2:3]);e.to_mesh_clear()
    X_=np.concatenate(X_);lo,hi=X_.min(0),X_.max(0);wd=max(hi[0]-lo[0],(hi[1]-lo[1])*w/h)*1.05;cam.data.lens=36/wd;mc=(lo+hi)/2;cam.data.shift_x=mc[0]/wd;cam.data.shift_y=mc[1]/wd
    S.view_settings.view_transform='Standard';S.view_settings.look='None';S.render.film_transparent=True;S.render.image_settings.color_mode='RGBA';S.render.resolution_percentage=int(100*SCALE);S.camera.data.clip_start=.02
    for m in bpy.data.materials:pass
    from bpy_extras.object_utils import world_to_camera_view as wc
    bpy.context.view_layer.update();import json;json.dump([[wc(S,cam,p).x,1-wc(S,cam,p).y,wc(S,cam,p).z] for p in MARK]+[cam.data.lens],open(OUT[:-4]+'.json','w'))
    S.render.filepath=OUT;bpy.ops.render.render(write_still=True)
    if os.environ.get('SIDE'):
        for o in [S.camera]:o.location=(4.2,-3.2,1.3);aim(o,(0,0,.95));o.data.lens=42
        S.render.filepath=OUT.replace('.png','-s.png');bpy.ops.render.render(write_still=True)
