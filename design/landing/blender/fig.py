exec(open('/tmp/v25/h3/lib.py').read())
POSE=FMT
def toon(name,col,rim='#ffffff',src=None,br=.30,t1=.16,t2=.50,shade=(.085,.10,.14),mid=(.47,.40,.43),sc=26,rimw=.70):
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;n.clear();out=n.new('ShaderNodeOutputMaterial')
    d=n.new('ShaderNodeBsdfDiffuse');s2=n.new('ShaderNodeShaderToRGB');l.new(d.outputs[0],s2.inputs[0]);bw=n.new('ShaderNodeRGBToBW');l.new(s2.outputs[0],bw.inputs[0])
    tc=n.new('ShaderNodeTexCoord');mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(5,5,sc*2);mp.inputs['Rotation'].default_value=(.5,.7,.2);no=n.new('ShaderNodeTexNoise');no.inputs['Detail'].default_value=3;l.new(tc.outputs['Object'],mp.inputs[0]);l.new(mp.outputs[0],no.inputs['Vector'])
    def M(op,a,b):
        q=n.new('ShaderNodeMath');q.operation=op
        for i,v in enumerate((a,b)):
            if isinstance(v,(int,float)):q.inputs[i].default_value=v
            else:l.new(v,q.inputs[i])
        return q.outputs[0]
    f=M('ADD',bw.outputs[0],M('MULTIPLY',M('SUBTRACT',no.outputs['Fac'],.5),br))
    r=n.new('ShaderNodeValToRGB');r.color_ramp.interpolation='CONSTANT';e=r.color_ramp.elements;e[0].position=0;e[0].color=(*shade,1);e[1].position=t1;e[1].color=(*mid,1);q=e.new(t2);q.color=(1,1,1,1);l.new(f,r.inputs[0])
    def mix(mode,fac,a,b):
        q=n.new('ShaderNodeMix');q.data_type='RGBA';q.blend_type=mode;I=[i for i in q.inputs if i.type=='RGBA']
        if isinstance(fac,(int,float)):q.inputs[0].default_value=fac
        else:l.new(fac,q.inputs[0])
        for i,v in zip(I,(a,b)):
            if isinstance(v,(tuple,list)):i.default_value=v
            else:l.new(v,i)
        return [o for o in q.outputs if o.type=='RGBA'][0]
    base=lin(col)
    if src:at=n.new('ShaderNodeAttribute');at.attribute_name=src;base=at.outputs['Color']
    c=mix('MULTIPLY',1,base,r.outputs[0])
    if rim:
        lw=n.new('ShaderNodeLayerWeight');lw.inputs['Blend'].default_value=.5;g=n.new('ShaderNodeNewGeometry');tf=n.new('ShaderNodeVectorTransform');tf.vector_type='NORMAL';tf.convert_from='WORLD';tf.convert_to='CAMERA';l.new(g.outputs['Normal'],tf.inputs[0]);sp=n.new('ShaderNodeSeparateXYZ');l.new(tf.outputs[0],sp.inputs[0])
        k=M('MULTIPLY',M('GREATER_THAN',M('ADD',lw.outputs['Facing'],M('MULTIPLY',M('SUBTRACT',no.outputs['Fac'],.5),.16)),rimw),M('GREATER_THAN',M('ADD',M('MULTIPLY',sp.outputs['X'],-.9),M('MULTIPLY',sp.outputs['Y'],.5)),.45))
        c=mix('MIX',k,c,lin(rim))
    em=n.new('ShaderNodeEmission');l.new(c,em.inputs[0]);l.new(em.outputs[0],out.inputs[0]);return m
def body(chains,m,vox=.018,sm_=6):
    """union of round chains: each a list of (x,y,z,r); joined, remeshed, smoothed"""
    b=bmesh.new()
    for ch in chains:
        P=np.array(ch,float)
        if len(P)==1:Q=P
        else:
            Q=[]
            for i in range(len(P)-1):
                p0,p1,p2,p3=P[max(i-1,0)],P[i],P[i+1],P[min(i+2,len(P)-1)];L=np.linalg.norm(p2[:3]-p1[:3]);n=max(2,int(L/(min(p1[3],p2[3])*.28)))
                for t in np.linspace(0,1,n,endpoint=False):Q.append(.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t*t+(-p0+3*p1-3*p2+p3)*t**3))
            Q.append(P[-1])
        if vox>.0165:
            Q=np.array(Q);Q[:,3]*=1+.42*np.clip((Q[:,3]-.05)/.075,0,1)
        for x,y,z,r in Q:bmesh.ops.create_icosphere(b,subdivisions=3,radius=max(r,.01),matrix=Matrix.Translation((x,y,z)))
    me=bpy.data.meshes.new('b');b.to_mesh(me);b.free();me.materials.append(m);o=bpy.data.objects.new('b',me);C.objects.link(o)
    q=o.modifiers.new('r','REMESH');q.mode='VOXEL';q.voxel_size=vox;q.use_smooth_shade=True;q=o.modifiers.new('s','SMOOTH');q.iterations=sm_;q.factor=.5;return o
def wedge(pts,m,th=.012):
    """a flat dark cut, e.g. a brow"""
    o=obj('w',pts,[tuple(range(len(pts)))],m,False);q=o.modifiers.new('s','SOLIDIFY');q.thickness=th;q.offset=0;return o
skin=toon('skin','#c9713f',rim='#ffd9a0');hair=toon('hair','#1c1512',rim='#e8431b',mid=(.3,.3,.3));white=toon('wh','#f7f1de',rim=None);ink=toon('ink','#10231a',rim=None)
TOM,YEL,GRN,SND='#e8431b','#ffc21f','#1f6a2c','#f3eedd'
def ball_toon(o):
    for q in [o]+list(o.children_recursive):
        if q.type in('MESH','CURVE') and len(q.data.materials):
            old=q.data.materials[0];at=[x for x in old.node_tree.nodes if x.type=='ATTRIBUTE'];c=old.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value
            q.data.materials[0]=toon('bt','#ffffff',src='col' if at else None,rim='#ffffff',sc=9,br=.38) if at else toon('bt2','#%02x%02x%02x'%tuple(int(255*(1.055*v**(1/2.4)-.055 if v>.0031 else v*12.92)) for v in c[:3]),rim=None,sc=9)
    return o
def head(c,R,s=.15,hairm=hair,bun=False):
    """angular little head; R turns it. local: -y is the face"""
    T=Matrix.Translation(c)@R
    W=lambda p:tuple(T@Vector([v*s for v in p[:3]]))
    f=lambda L:[(*W(p),p[3]*s) for p in L]
    body([f([(0,.1,.35,.78),(0,-.05,-.1,.72)]),f([(-.34,-.35,-.55,.24),(0,-.5,-.85,.24),(.34,-.35,-.55,.24)]),f([(0,-.72,.15,.10),(0,-.92,-.22,.13)]),f([(-.78,.05,-.1,.15)]),f([(.78,.05,-.1,.15)]),f([(0,.15,-.6,.42),(0,.3,-1.3,.46)])],skin,vox=.011,sm_=3)
    for a in(-1,1):
        wedge([W((a*.10,-.84,.16)),W((a*.62,-.70,.42)),W((a*.64,-.70,.26)),W((a*.12,-.86,.02))],ink)
        wedge([W((a*.18,-.80,-.02)),W((a*.50,-.72,.10)),W((a*.52,-.72,-.06)),W((a*.24,-.80,-.13))],white)
        wedge([W((a*.27,-.84,.02)),W((a*.38,-.80,.05)),W((a*.38,-.80,-.10)),W((a*.28,-.84,-.12))],ink)
    wedge([W((-.26,-.80,-.50)),W((.26,-.80,-.50)),W((.20,-.80,-.66)),W((-.20,-.80,-.66))],ink);wedge([W((-.21,-.83,-.53)),W((.21,-.83,-.53)),W((.18,-.83,-.60)),W((-.18,-.83,-.60))],white)
    L=[f([(0,.22,.55,.80)])]
    r=np.random.default_rng(5)
    for i in range(13):
        a=-1.5+3.0*i/12;L.append(f([(.55*math.sin(a),.0-.25*math.cos(a),.95,.24),(.95*math.sin(a),-.15-.5*math.cos(a)*.7+r.uniform(-.1,.1),1.25+r.uniform(-.1,.25),.04)]))
    if bun:L+=[f([(0,.95,.75,.34),(.1,1.5,.9,.30),(.3,2.2,.5,.16),(.4,2.7,.1,.03)])]
    body(L,hairm,vox=.012,sm_=2)
def boot(heel,toe,up,m,sole):
    h,t,u=map(Vector,(heel,toe,up));u.normalize();d=(t-h);side=d.cross(u).normalized()
    P=lambda a,b,c,r:(*(h+d*a+u*b+side*c),r)
    body([[P(0,.05,0,.062),P(.35,.05,0,.062),P(.7,.035,0,.066),P(1,.025,0,.050)],[P(.02,.09,0,.060),P(.1,.16,0,.062)],[P(.75,.03,.03,.05)],[P(.75,.03,-.03,.05)]],m,vox=.011,sm_=5)
    body([[P(0,-.012,0,.056),P(.4,-.008,0,.046),P(.75,-.012,0,.064),P(1.03,-.0,0,.044)]],sole,vox=.011,sm_=5)
    for a,c in((.02,.03),(.02,-.03),(.62,.045),(.62,-.045),(.85,.045),(.85,-.045),(.98,0)):
        b=bmesh.new();bmesh.ops.create_cone(b,cap_ends=True,segments=8,radius1=.014,radius2=.009,depth=.04,matrix=Matrix.Translation(h+d*a-u*.075+side*c)@(-u).to_track_quat('Z','Y').to_matrix().to_4x4());me=bpy.data.meshes.new('s');b.to_mesh(me);b.free();me.materials.append(white);C.objects.link(bpy.data.objects.new('s',me))
def fist(p,r=.062,d=(0,-1,0)):
    d=Vector(d).normalized();s=d.orthogonal().normalized();p=Vector(p);body([[(*(p),r)],[(*(p+d*.06+s*.02),r*.9)]]+[[(*(p+d*.085+s*(k*.032-.045)),.022),(*(p+d*.10+s*(k*.032-.045)-d.cross(s)*.05),.02)] for k in range(4)]+[[(*(p+d*.03-s*.06),.024),(*(p+d*.09-s*.05),.02)]],skin,vox=.010,sm_=3)
def shards(n,c,sp,m,seed=2,l=(.03,.10)):
    r=np.random.default_rng(seed);V=[];F=[]
    for i in range(n):
        p=np.array(c)+r.normal(size=3)*np.array(sp);a=r.normal(size=3);a/=np.linalg.norm(a);b=np.cross(a,(0,1,0));b/=np.linalg.norm(b)+1e-6;L=r.uniform(*l);k=len(V);V+=[p-a*L,p+b*L*.16,p+a*L,p-b*L*.10];F.append((k,k+1,k+2,k+3))
    obj('sh',V,F,m,False)
if POSE=='kick':
    kit=toon('kit',TOM,rim='#ffd0a8');tr=toon('tr',SND,rim=None);sh=toon('sh','#12351d',rim='#58c46a');sk=toon('sk',YEL,rim='#fff6cf');bt=toon('bt',GRN,rim='#9df0a0');so=toon('so','#ffc21f',rim=None,mid=(.7,.5,.3))
    hp=(.10,0,1.20)
    body([[(.10,-.05,1.20,.155),(.17,-.40,1.24,.165),(.24,-.72,1.20,.115),(.26,-.86,1.17,.092)],[(-.12,.03,1.18,.15),(-.30,.05,.92,.145),(-.44,.08,.70,.088)],
          [(-.42,.16,.66,.082)],
          [(-.52,.36,1.93,.085),(-.74,.26,1.84,.085),(-.98,.14,1.76,.062),(-1.10,-.08,1.86,.068),(-1.22,-.34,2.02,.040)],[(.22,.48,1.96,.085),(.48,.62,1.96,.085),(.70,.72,1.98,.060),(.84,.66,2.14,.066),(.98,.58,2.36,.038)]],skin)
    body([[(-.02,.02,1.30,.19),(-.06,.14,1.52,.185),(-.14,.32,1.80,.225),(-.16,.38,1.93,.16)],[(-.34,.34,1.94,.13),(-.52,.34,1.93,.118),(-.70,.28,1.86,.112)],[(.02,.42,1.95,.13),(.22,.48,1.97,.118),(.42,.59,1.97,.112)]],kit)
    body([[(-.73,.265,1.845,.105),(-.755,.255,1.835,.105)]],tr);body([[(.45,.605,1.965,.105),(.475,.62,1.965,.105)]],tr)
    body([[(-.01,0,1.20,.195)],[(.10,-.05,1.20,.175),(.15,-.30,1.23,.182),(.18,-.47,1.235,.172)],[(-.10,.02,1.18,.172),(-.24,.045,1.0,.17),(-.30,.05,.90,.158)]],sh)
    body([[(.262,-.93,1.155,.088),(.28,-1.10,1.10,.108),(.32,-1.38,1.02,.082),(.35,-1.58,.97,.058)],[(-.425,.19,.60,.082),(-.40,.30,.44,.098),(-.34,.46,.22,.058),(-.32,.52,.12,.05)]],sk)
    boot((.34,-1.68,.97),(.40,-1.80,1.31),(-.05,.95,-.18),bt,so);boot((-.32,.56,.06),(-.42,.28,.03),(0,0,1),bt,so)
    head((-.20,.42,2.30),Matrix.Rotation(-.25,4,'Z')@Matrix.Rotation(.42,4,'X'),.145)
    fist((-1.25,-.40,2.05),d=(-.3,-.8,.5));fist((1.01,.56,2.41),d=(.3,-.2,.9))
    b=ball_toon(football());b.scale=(.215,)*3;b.location=(.70,-1.86,.74);b.rotation_euler=(.5,.35,.3)
    shards(46,(.1,-.9,.35),(.55,.5,.25),toon('gs','#4fae3c',rim=None));shards(16,(.35,-1.8,.62),(.3,.2,.16),toon('gs2','#2f7a34',rim=None),5,(.02,.06))
    cam=((.37,-2.72,.70),(.37,0,1.22),22.5)
elif POSE=='smash':
    kit=toon('kit',YEL,rim='#fffbe0');tr=toon('tr','#12351d',rim=None);sh=toon('sh','#12351d',rim='#58c46a');sk=toon('sk',SND,rim=None);bt=toon('bt',TOM,rim='#ffd0a8');so=toon('so',SND,rim=None)
    body([[(.24,.02,2.02,.082),(.40,-.28,2.20,.082),(.52,-.58,2.34,.056),(.58,-.84,2.44,.062),(.60,-1.10,2.50,.038)],[(-.30,.10,1.98,.078),(-.58,-.02,2.06,.078),(-.80,-.12,2.14,.052),(-.86,-.34,2.32,.056),(-.88,-.52,2.50,.034)],
          [(.08,.14,1.28,.14),(.20,.20,1.02,.14),(.28,.20,.82,.088),(.27,.42,.72,.088),(.24,.66,.66,.092),(.20,.90,.66,.05)],[(-.14,.12,1.28,.14),(-.34,-.02,1.08,.14),(-.46,-.08,.92,.088),(-.44,.14,.74,.092),(-.40,.40,.56,.05)]],skin)
    body([[(-.02,.14,1.40,.16),(-.02,.10,1.62,.155),(-.03,.06,1.86,.20),(-.03,.06,1.98,.14)],[(.10,.05,2.0,.11),(.24,.02,2.03,.108),(.33,-.14,2.12,.102)],[(-.16,.08,1.98,.11),(-.30,.10,1.99,.104),(-.46,.03,2.03,.10)]],kit)
    body([[(.345,-.165,2.135,.098),(.355,-.185,2.145,.098)]],tr);body([[(-.48,.02,2.035,.095),(-.50,.01,2.04,.095)]],tr)
    body([[(-.03,.14,1.28,.195)],[(.08,.15,1.26,.155),(.15,.18,1.12,.168),(.17,.19,1.04,.172)],[(-.13,.12,1.26,.155),(-.25,.05,1.15,.168),(-.30,.01,1.09,.172)]],sh)
    body([[(.225,.76,.66,.082),(.20,.90,.66,.058),(.19,.98,.66,.05)],[(-.42,.28,.64,.082),(-.395,.42,.54,.058),(-.385,.50,.48,.05)]],sk)
    boot((.20,1.04,.70),(.16,1.06,.46),(0,-1,.1),bt,so);boot((-.38,.56,.50),(-.40,.62,.26),(0,-1,.2),bt,so)
    head((.0,-.02,2.28),Matrix.Rotation(.18,4,'Z')@Matrix.Rotation(-.12,4,'X'),.135,bun=True)
    fist((.60,-1.15,2.51),.055,d=(.1,-.9,.4));fist((-.885,-.56,2.54),.052,d=(0,-.4,.9))
    # racket
    a=Vector((.60,-1.10,2.50));d=Vector((-.34,-.50,.42)).normalized();fr=toon('fr',TOM,rim='#ffd0a8');st=toon('st','#fffaf0',rim=None)
    body([[(*(a-d*.06),.020),(*(a+d*.10),.018)]],ink,vox=.007,sm_=1);body([[(*(a+d*.10),.010),(*(a+d*.36),.010)]],fr,vox=.006,sm_=1)
    s=d.cross(Vector((.5,.6,.9))).normalized();c=a+d*.50
    def tube(P,r,m,cyc=False):
        cu=bpy.data.curves.new('t','CURVE');cu.dimensions='3D';cu.bevel_depth=r;q=cu.splines.new('POLY');q.points.add(len(P)-1);q.use_cyclic_u=cyc
        for a_,b_ in zip(q.points,P):a_.co=(*b_,1)
        cu.materials.append(m);C.objects.link(bpy.data.objects.new('t',cu))
    tube([c+d*.15*math.cos(t)+s*.118*math.sin(t) for t in np.linspace(0,2*math.pi,60,endpoint=False)],.0095,fr,True)
    for k in np.linspace(-.1,.1,13):
        h=.15*math.sqrt(1-(k/.118)**2);tube([c+s*k-d*h,c+s*k+d*h],.0013,st)
    for k in np.linspace(-.13,.13,16):
        h=.118*math.sqrt(1-(k/.15)**2);tube([c+d*k-s*h,c+d*k+s*h],.0013,st)
    b=ball_toon(shuttle());b.scale=(.095,)*3;b.location=(-.16,-1.60,2.22);b.rotation_euler=(1.15,.5,-.5)
    shards(18,(.2,.2,.75),(.5,.3,.25),toon('gs','#e8431b',rim=None))
    cam=((.0,-2.55,1.98),(-.02,0,1.90),21.5)
if POSE in('football','basketball','pickleball','badminton','tennis','volleyball'):
    F={'football':(football,(.5,.35,.3),1),'basketball':(basket,(.35,.25,.75),1),'pickleball':(pickle,(.3,.2,.1),1),'tennis':(tennis,(.5,.2,.9),.95),'volleyball':(volley,(.5,.3,.5),1),'badminton':(shuttle,(math.radians(62),0,math.radians(-128)),.6)}[POSE]
    b=ball_toon(F[0]());b.rotation_euler=F[1];b.scale=(F[2],)*3
    if POSE=='badminton':b.location=(.45,0,.12)
    cam=((0,-9,0),(0,0,0),120)
light('SUN',(0,0,0),(-.55,.85,-.6),4.3,'#ffffff',.01)
world('#ffffff',.10)
S.render.engine='BLENDER_EEVEE';camera(cam[0],cam[1],cam[2],1400,1800 if POSE in('kick','smash') else 1400);S.camera.data.sensor_fit='HORIZONTAL'
S.view_settings.view_transform='Standard';S.view_settings.look='None';S.render.film_transparent=True;S.render.image_settings.color_mode='RGBA';S.render.resolution_percentage=int(100*SCALE);S.render.filepath=OUT;S.camera.data.clip_start=.02
bpy.ops.render.render(write_still=True)
