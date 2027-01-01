# places behind the players: FMT = kind. one low camera, three hard tones, no people but the crowd
exec(open('/tmp/v25/h3/lib.py').read());exec(open('/tmp/v25/h3/tf.py').read())
K=FMT;R_=np.random.default_rng(11);M={}
def m(h,r=.9):
    if h not in M:M[h]=mat('c'+h[1:],h,r)
    return M[h]
def floor(c,c2=None,w=1.6,along=False):
    if not c2:return cube(0,8,-.05,60,60,.1,m(c))
    for i in range(-20,24):
        if along:cube(i*w+w/2,8,-.05,w,60,.1,m(c if i%2 else c2))
        else:cube(0,i*w+w/2,-.05,60,w,.1,m(c if i%2 else c2))
def ln(x,y,sx,sy,c='#fffdf0'):cube(x,y,.008,sx,sy,.016,m(c))
def net(y,h,w,z0=0,c='#fffdf0',post='#10231a',mesh='#dfe8dc',n=34):
    for x in(-w,w):cube(x,y,h/2,.09,.09,h,m(post))
    cube(0,y,h-.05,2*w,.05,.11,m(c))
    for i in range(n+1):cube(-w+2*w*i/n,y,(h+z0)/2,.016,.016,h-z0,m(mesh))
    for i in range(int((h-z0)/.16)):cube(0,y,z0+i*.16,2*w,.016,.016,m(mesh))
def lamps(xs,y,h=6.2,s=1.9):
    for x in xs:
        cube(x,y,h/2,.16,.16,h,m('#c9d2c6'));cube(x,y,h+.1,s,.3,s*.5,m('#8fa396'))
        for u in(-.32,0,.32):
            for w in(-.12,.12):cube(x+u*s,y-.18,h+.1+w*s,s*.25,.1,s*.18,bulb)
bulb=emit('bb','#fff4d0',5)
def skyline(y,c,n=46,lo=2.2,hi=7.5,win=True):
    for i in range(n):h=R_.uniform(lo,hi);cube(-26+i*1.15,y+R_.uniform(0,5),h/2,R_.uniform(.9,1.8),2,h,m(c))
    if win:
        wm=emit('win','#ffcf70',1.2)
        for i in range(90):cube(R_.uniform(-25,25),y-1.1,R_.uniform(1.2,4.5),.16,.05,.22,wm)
def fence(y,c,h=3.4):
    for i in range(70):cube(-17+i*.5,y,h/2,.05,.05,h,m(c))
    for z in(1.2,2.3,h):cube(0,y,z,36,.05,.05,m(c))
def goal(y,w=1.9,h=2.1,d=.9,c='#fffdf0'):
    for x in(-w,w):cube(x,y,h/2,.12,.12,h,m(c))
    cube(0,y,h,2*w+.12,.12,.12,m(c))
    for i in range(13):cube(-w+i*2*w/12,y+d,h/2,.02,.02,h,m('#dfe8dc'))
    for i in range(7):cube(0,y+d,.1+i*.32,2*w,.02,.02,m('#dfe8dc'))
def tree(x,y,s,c,c2='#5a3a1e'):
    cube(x,y,s*.5,.22*s,.22*s,s,m(c2))
    for dx,dz,r in((0,1.5,.8),(-.5,1.2,.6),(.5,1.25,.62)):o,me,v=ico(3,r*s);o.location=(x+dx*s,y,dz*s);me.materials.append(m(c))
def palm(x,y,s,lean=.3):
    P=[(x+lean*t*t*s,y,t*3.4*s) for t in np.linspace(0,1,9)]
    for a,b in zip(P,P[1:]):
        v=Vector(b)-Vector(a);o=cube(*((Vector(a)+Vector(b))/2),.16*s,.16*s,v.length*1.1,m('#8a5a2b'));o.rotation_euler=v.to_track_quat('Z','Y').to_euler()
    t=Vector(P[-1])
    for i in range(9):
        a=i*.7;d=Vector((math.cos(a),math.sin(a)*.6,0));V=[];F=[]
        for j in range(7):
            q=j/6;c=t+d*q*1.7*s+Vector((0,0,(.45*q-1.25*q*q)*s));n=d.cross(Vector((0,0,1)))*.22*s*math.sin(math.pi*min(1,q+.12));V+=[c-n,c+n]
            if j:F.append((2*j-2,2*j-1,2*j+1,2*j))
        obj('pl',V,F,m('#1f6a2c' if i%2 else '#2b8a38'),False)
W,H=1100,1000;SUN=(-.45,.6,-.75);sky='#04160d';amb=.35;cam=((0,-5,1.35),(0,8,1.75),27)
if K=='football':
    floor('#2b8a38','#237630');goal(13);ln(0,13,60,.12);ln(0,9,8.6,.1)
    for x in(-4.3,4.3):ln(x,11,.1,4)
    o=ring(0,2.2,2.6,.11,m('#fffdf0'));o.location.z=.006;ln(0,2.2,60,.11);fence(15.5,'#3d6b4a');skyline(21,'#12351f');lamps((-5.6,5.6),14)
if K=='futsal':
    floor('#d07a30','#c46d26',.5,True);cube(0,15,4,60,.2,8,m('#7a2c12'));cube(0,14.8,.6,60,.2,1.2,m('#10231a'));goal(13,1.5,2.0,c='#e8431b');ln(0,13,60,.1);ring(0,12.8,4.2,.1,m('#fffdf0'),math.pi,2*math.pi)
    o=ring(0,3,2.2,.1,m('#fffdf0'));ln(0,3,60,.1)
    for i in range(-4,5):cube(i*2.6,14.8,4.6,1.8,.2,1.9,emit('wd%d'%i,'#ffd27a',1))
    sky='#4a1a0a'
if K=='basketball':
    floor('#e9b04a','#e2a63d',.5,True);cube(0,15,5,60,.2,10,m('#318274'));cube(0,14.8,.7,60,.2,1.4,m('#1c564c'))
    for i,c in enumerate(('#ffc21f','#e8431b','#ffc21f')):cube(-9+i*9,14.7,5.6,3.2,.1,1.3,m(c))
    cube(0,12.7,1.6,.24,.24,3.2,m('#1c564c'));cube(0,12.3,3.3,.2,1,.2,m('#1c564c'));cube(0,11.8,3.6,2.1,.08,1.3,m('#fffdf0'));cube(0,11.74,3.4,.75,.05,.55,m('#e8431b'));cube(0,11.7,3.4,.58,.05,.4,m('#fffdf0'))
    bpy.ops.mesh.primitive_torus_add(major_radius=.3,minor_radius=.035,location=(0,11.35,3.15));bpy.context.object.data.materials.append(m('#e8431b'))
    for i in range(14):
        a=i/14*6.283
        for s in(1,-1):
            p=Vector((.29*math.cos(a),11.35+.29*math.sin(a),3.13));q=Vector((.19*math.cos(a+s*.5),11.35+.19*math.sin(a+s*.5),2.7));v=q-p;o=cube(*((p+q)/2),.02,.02,v.length,m('#fffdf0'));o.rotation_euler=v.to_track_quat('Z','Y').to_euler()
    cube(0,9.6,.006,3.6,5.2,.012,m('#e8431b'))
    for x in(-1.8,1.8):ln(x,9.6,.1,5.2)
    ln(0,7,3.7,.1);ring(0,7,1.8,.1,m('#fffdf0'));ring(0,11.4,6.6,.11,m('#fffdf0'),math.pi,2*math.pi);sky='#1c564c'
if K=='volleyball':
    floor('#f2c14e');cube(0,40,-.02,120,50,.1,m('#0f8f9a'));cube(0,15.4,.02,80,1.0,.06,m('#fffdf0'));cube(0,70,4,160,.2,30,m('#8fd0cf'))
    o,me,v=ico(5,4);o.location=(7,66,9);me.materials.append(emit('sun','#fff2c4',1.1));net(6,2.35,4.4,1.35,n=40);palm(-7.2,11,1.5,.5);palm(7.6,12.5,1.35,-.5);palm(-10,13,1.2,.3)
    for y in(1.6,13):ln(0,y,9,.12,'#1d4f9a')
    for x in(-4.5,4.5):ln(x,7.3,.12,11.4,'#1d4f9a')
    for x,y in((-14,62),(12,58)):cube(x,y,.9,3.6,.6,.8,m('#e8431b'));cube(x,y,3,.1,.1,4,m('#fffdf0'))
    sky='#8fd0cf';amb=.6
if K=='badminton':
    floor('#14695c');cube(0,6.5,.004,6.1,13.4,.01,m('#c8371a'));net(6.5,1.55,3.05,.79,n=46)
    for x in(-3.05,-2.59,2.59,3.05):ln(x,6.5,.06,13.4)
    for y in(-.2,.56,4.5,8.5,12.4,13.2):ln(0,y,6.1,.06)
    ln(0,2.1,.06,4.6);ln(0,10.8,.06,4.6);cube(0,15.5,4,60,.2,9,m('#7c1f0e'));cube(0,15.3,.8,60,.2,1.6,m('#4f1308'))
    for i in range(-3,4):cube(i*3.4,15.2,5.6,2.5,.1,.42,emit('tl%d'%i,'#fff0c8',1))
    sky='#4f1308'
if K=='pickleball':
    floor('#1f7a4a');cube(0,6.7,.004,6.1,13.4,.01,m('#1d4f9a'));cube(0,4.55,.007,6.1,2.1,.01,m('#3f7fd0'));cube(0,8.85,.007,6.1,2.1,.01,m('#3f7fd0'));net(6.7,.92,3.2,.08,n=52)
    for x in(-3.05,3.05):ln(x,6.7,.07,13.4)
    for y in(0,3.5,9.9,13.4):ln(0,y,6.1,.07)
    ln(0,1.7,.07,3.5);ln(0,11.6,.07,3.5);fence(15.5,'#10231a',2.6)
    for i in range(12):tree(-13+i*2.4,18+R_.uniform(0,2),R_.uniform(1.6,2.5),('#1f6a2c','#2b8a38')[i%2])
    cube(0,40,6,120,.2,30,m('#8fd0cf'));sky='#8fd0cf';amb=.55
if K=='tennis':
    floor('#14695c');cube(0,7,.004,8.2,20,.01,m('#1d4f9a'));net(6.8,1.0,4.9,.05,n=70)
    for x in(-4.1,-3.1,3.1,4.1):ln(x,7,.07,20)
    for y in(2.2,11.4,15):ln(0,y,6.2 if y<15 else 8.2,.07)
    ln(0,6.8,.07,9.2);cube(0,17,1.7,60,.2,3.4,m('#0d4a40'));cube(-5.9,6.8,1.0,.08,.08,2,m('#fffdf0'));cube(-6.5,6.8,1.0,.08,.08,2,m('#fffdf0'));cube(-6.2,6.8,1.9,.75,.6,.1,m('#ffc21f'));cube(-6.2,7.1,2.3,.75,.08,.8,m('#ffc21f'));skyline(22,'#5fa9a8',lo=3,hi=8,win=False);cube(0,45,8,140,.2,34,m('#9fd8d4'));sky='#9fd8d4';amb=.55
if K=='table_tennis':
    floor('#237630');cube(0,13,4,60,.2,9,m('#12401f'));cube(0,12.8,.7,60,.2,1.4,m('#0c2c16'));cube(0,5.6,.80,3.0,5.2,.10,m('#1d4f9a'));
    for x in(-1.46,1.46,0):cube(x,5.6,.856,.05,5.2,.01,m('#fffdf0'))
    for y in(3.03,8.17):cube(0,y,.856,3,.05,.01,m('#fffdf0'))
    for x in(-1.2,1.2):
        for y in(3.6,7.6):cube(x,y,.38,.12,.12,.76,m('#10231a'))
    for i in range(30):cube(-1.6+i*3.2/29,5.6,.98,.015,.015,.26,m('#dfe8dc'))
    cube(0,5.6,1.12,3.3,.04,.05,m('#fffdf0'))
    for i in range(-3,4):cube(i*3.0,12.7,5.2,1.9,.1,1.7,emit('tw%d'%i,'#ffe09a',1))
    for x in(-5,5):cube(x,4,.5,.1,4.5,1.0,m('#e8431b'))
    sky='#0c2c16'
if K=='side':    # the touchline after a game: bench, bags, bottles, corner flag
    W,H=1920,1200;floor('#2b8a38','#237630',2.2);ln(0,7.2,60,.14);cube(0,15,2.2,80,.2,4.4,m('#174f24'));cube(0,14.8,4.5,80,.3,.25,m('#10351a'))
    cube(2.6,8.6,.52,7.6,.55,.12,m('#c77a33'));cube(2.6,8.95,1.05,7.6,.10,.42,m('#c77a33'))
    for x in(-.6,2.6,5.8):cube(x,8.6,.25,.14,.5,.5,m('#10231a'));cube(x,8.98,.65,.12,.12,1.1,m('#10231a'))
    for x,c in((.2,'#e8431b'),(4.0,'#1d4f9a')):cube(x,8.3,.86,1.1,.5,.55,m(c),.12);cube(x,8.02,.9,.5,.04,.16,m('#fffdf0'))
    for i,x in enumerate((1.7,2.0,2.3,5.6)):
        cube(x,8.5,.76,.13,.13,.36,m('#8fd0cf'),.04);cube(x,8.5,.99,.08,.08,.1,m('#ffc21f'))
    cube(8.1,7.2,.8,.06,.06,1.6,m('#fffdf0'));obj('fl',[(8.13,7.2,1.6),(8.13,7.2,1.18),(8.85,7.2,1.38)],[(0,1,2)],m('#e8431b'),False)
    for x,y in((6.9,7.9),(7.3,7.6)):o=football();o.scale=(.17,)*3;o.location=(x,y,.17)
    lamps((9.0,),16,6.4,2.4);sky='#0b2c18';cam=((0,-4,1.9),(0,9,2.7),25)
if K=='gym':     # a hall in the morning: sun through the windows on a pale wall and floor
    W,H=1920,1300;floor('#efd9a4','#ead29a',.7,True);cube(0,15,6,80,.2,14,m('#f7efda'));cube(0,14.8,.6,80,.2,1.2,m('#e0cf9f'))
    for i in range(-5,6):
        x=i*3.4;cube(x,14.85,7.4,2.3,.1,2.6,m('#bfe0dc'))
        for u in(-.0,):cube(x,14.75,7.4,.08,.1,2.6,m('#f7efda'));cube(x,14.75,7.4,2.3,.1,.08,m('#f7efda'))
        V=[(x-1.15+2.6,14.68,4.6),(x+1.15+2.6,14.68,4.6),(x+1.15+3.5,14.68,2.3),(x-1.15+3.5,14.68,2.3)];obj('su',V,[(0,1,2,3)],m('#fffaf0'),False)
        V=[(x-1.1+4,13,.012),(x+1.2+4,13,.012),(x+3.2+4,7.5,.012),(x+.4+4,7.5,.012)];obj('sf',V,[(0,1,2,3)],m('#fbeec6'),False)
    ring(0,6,3.4,.12,m('#e8431b'));ln(0,6,80,.12,'#e8431b');ln(0,12.4,80,.1,'#1d4f9a')
    sky='#f7efda';amb=.7;cam=((0,-5,2.0),(0,8,3.1),25)
if K=='crowd':   # five rows that wait for the kick-off; drawn on nothing, tinted by the page
    W,H=2400,760;B={};cs=['#1f6a2c','#2b8a38','#17451b','#3d6b4a','#245c36'];sk=['#4c7a58','#3f6b4b']
    for r in range(5):
        cube(0,r*1.0+.4,r*.55-.3,60,1.0,.6,m('#10351a'))
        for i in range(44):
            x=-14+i*.65+R_.uniform(-.1,.1)+(r%2)*.3;y=r*1.0+R_.uniform(-.1,.1);z=r*.55;h=R_.uniform(.82,1.05);c=m(cs[R_.integers(5)]);s=m(sk[R_.integers(2)])
            cube(x,y,z+h*.42,.44,.26,h*.62,c,.1);o,me,v=ico(2,.15);o.location=(x,y,z+h*.9);me.materials.append(s)
            u=R_.random()
            if u<.28:
                for a in(-1,1):cube(x+a*.26,y,z+h*1.02,.11,.11,.58,c,.04,(0,a*.25,0))
            elif u<.36:cube(x,y-.1,z+h*1.28,.9,.05,.2,m('#ffc21f' if R_.random()<.5 else '#e8431b'),.02);[cube(x+a*.34,y,z+h*1.0,.1,.1,.55,c,.04,(0,a*.2,0)) for a in(-1,1)]
    amb=.5;cam=((0,-9,2.0),(0,2,1.75),36);SUN=(-.3,.7,-.6)
light('SUN',(0,0,0),SUN,3.4,'#ffffff',.02);world(sky,amb);camera(*cam,W,H)
# a flat sky, not lit by the light
toonify(scale=(1.2,1.2,12),t1=.10,t2=.34,br=.20,shade=(.34,.40,.44) if K not in('gym',) else (.82,.76,.66),mid=(.72,.74,.74) if K!='gym' else (.93,.90,.84),skip=tuple(['bb','win','sun']+[a+str(i) for a in('wd','tl','tw') for i in range(-5,6)]));flat()
n=S.world.node_tree.nodes['Background'];lp=S.world.node_tree.nodes.new('ShaderNodeLightPath');S.render.film_transparent=K=='crowd';S.render.image_settings.color_mode='RGBA' if K=='crowd' else 'RGB'
if K!='crowd':
    n.inputs[1].default_value=1 if amb>.5 else .8
S.render.resolution_percentage=int(100*SCALE);S.render.filepath=OUT;bpy.ops.render.render(write_still=True)
