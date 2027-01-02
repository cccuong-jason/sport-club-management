import bpy,bmesh,sys,math,numpy as np
from mathutils import Vector,Matrix
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene;C=bpy.context.collection;rng=np.random.default_rng(4)
def lin(h):
    c=[int(h[i:i+2],16)/255 for i in (1,3,5)];return [x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in c]+[1]
def mat(name,col,rough=.5,bump=None,var=0,attr=None,coat=0,sss=0,trans=0):
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;b=n['Principled BSDF']
    b.inputs['Base Color'].default_value=lin(col) if isinstance(col,str) else col;b.inputs['Roughness'].default_value=rough
    b.inputs['Coat Weight'].default_value=coat;b.inputs['Subsurface Weight'].default_value=sss;b.inputs['Transmission Weight'].default_value=trans
    if attr:
        x=n.new('ShaderNodeAttribute');x.attribute_name=attr;l.new(x.outputs['Color'],b.inputs['Base Color'])
    tc=n.new('ShaderNodeTexCoord')
    if var:
        x=n.new('ShaderNodeTexNoise');x.inputs['Scale'].default_value=.7;x.inputs['Detail'].default_value=8;l.new(tc.outputs['Object'],x.inputs['Vector'])
        r=n.new('ShaderNodeValToRGB');q=lin(col);r.color_ramp.elements[0].color=[v*(1-var) for v in q[:3]]+[1];r.color_ramp.elements[1].color=[min(1,v*(1+var)) for v in q[:3]]+[1];r.color_ramp.elements[0].position=.3;r.color_ramp.elements[1].position=.7
        l.new(x.outputs['Fac'],r.inputs['Fac']);l.new(r.outputs['Color'],b.inputs['Base Color'])
    if bump:
        kind,sc,st,ds=bump
        if kind=='v':
            x=n.new('ShaderNodeTexVoronoi');x.inputs['Scale'].default_value=sc;o=x.outputs['Distance']
        else:
            x=n.new('ShaderNodeTexNoise');x.inputs['Scale'].default_value=sc;x.inputs['Detail'].default_value=6;o=x.outputs['Fac']
        l.new(tc.outputs['Object'],x.inputs['Vector']);u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=st;u.inputs['Distance'].default_value=ds
        if kind=='v':u.invert=True
        l.new(o,u.inputs['Height']);l.new(u.outputs['Normal'],b.inputs['Normal'])
    return m
def obj(name,v,f,m,smooth=True):
    me=bpy.data.meshes.new(name);me.from_pydata([tuple(x) for x in v],[],[tuple(x) for x in f]);me.materials.append(m)
    if smooth:me.shade_smooth()
    o=bpy.data.objects.new(name,me);C.objects.link(o);return o
def ico(sub,r=1):
    b=bmesh.new();bmesh.ops.create_icosphere(b,subdivisions=sub,radius=r);me=bpy.data.meshes.new('ico');b.to_mesh(me);b.free();me.shade_smooth()
    o=bpy.data.objects.new('ball',me);C.objects.link(o);v=np.empty(len(me.vertices)*3);me.vertices.foreach_get('co',v);return o,me,v.reshape(-1,3)
def setco(me,v,col):
    me.vertices.foreach_set('co',v.ravel());at=me.color_attributes.new('col','FLOAT_COLOR','POINT');at.data.foreach_set('color',col.ravel());me.update()
def sm(x,e0,e1):t=np.clip((x-e0)/(e1-e0),0,1);return t*t*(3-2*t)
def football():
    o,me,v=ico(8);p=(1+5**.5)/2
    V=np.array([(0,s,t*p) for s in(1,-1) for t in(1,-1)]);V=np.concatenate([V,V[:,[2,0,1]],V[:,[1,2,0]]]);V/=np.linalg.norm(V[0])
    F=[]
    for i in range(12):
        for j in range(i):
            for k in range(j):
                if all(V[x]@V[y]>.4 for x,y in((i,j),(j,k),(i,k))):q=V[i]+V[j]+V[k];F.append(q/np.linalg.norm(q))
    # face planes of the truncated icosahedron, circumradius 1
    dp,dh=.9393,.9149;d=np.concatenate([v@V.T/dp,v@np.array(F).T/dh],1);s=np.sort(d,1);g=s[:,-1]-s[:,-2];pent=d.argmax(1)<12
    h=1-.045*(1-sm(g,0,.05))+.004*sm(g,.05,.3)
    col=np.ones((len(v),4));col[:]=lin('#f4f2ea');col[pent]=lin('#14181c');col[g<.010]=lin('#2a2d2e')
    setco(me,v*h[:,None],col);me.materials.append(mat('leather','#ffffff',.33,('n',90,.12,.01),attr='col',coat=.35));return o
def basket():
    o,me,v=ico(8);x,y,z=v.T;d=np.minimum.reduce([abs(x),abs(z),abs(abs(y)-.56-.13*z*z)*.9]);h=1-.028*(1-sm(d,.012,.04))
    col=np.ones((len(v),4));col[:]=lin('#e04f08');col[d<.021]=lin('#17120f')
    setco(me,v*h[:,None],col);me.materials.append(mat('rubber','#ffffff',.48,('v',46,.5,.03),attr='col'));return o
def pickle():
    b=bmesh.new();bmesh.ops.create_icosphere(b,subdivisions=7,radius=1);me=bpy.data.meshes.new('p');b.to_mesh(me);b.free();me.shade_smooth();o=bpy.data.objects.new('ball',me);C.objects.link(o)
    me.materials.append(mat('plastic','#e2ee00',.36,sss=.12,coat=.2))
    m=o.modifiers.new('s','SOLIDIFY');m.thickness=.07
    b=bmesh.new();n=40
    for i in range(n):
        zz=1-2*(i+.5)/n;t=i*math.pi*(3-5**.5);r=math.sqrt(1-zz*zz);w=Vector((r*math.cos(t),r*math.sin(t),zz))
        bmesh.ops.create_cone(b,cap_ends=True,segments=48,radius1=.112,radius2=.112,depth=.5,matrix=Matrix.Translation(w)@w.to_track_quat('Z','Y').to_matrix().to_4x4())
    c=bpy.data.meshes.new('c');b.to_mesh(c);b.free();co=bpy.data.objects.new('cut',c);C.objects.link(co);co.hide_render=True
    m=o.modifiers.new('b','BOOLEAN');m.object=co;m.operation='DIFFERENCE';m.solver='EXACT'
    m=o.modifiers.new('v','BEVEL');m.width=.008;m.segments=2;m.limit_method='ANGLE';m.angle_limit=.9;co.parent=o;return o
def shuttle():
    root=bpy.data.objects.new('sh',None);C.objects.link(root)
    w=mat('feather','#fbfaf4',.6,sss=.25);wh=mat('shaft','#ece4cc',.4);ck=mat('cork','#f6f3ea',.45,coat=.2);rb=mat('band','#1c7a4a',.4)
    b=bmesh.new();bmesh.ops.create_uvsphere(b,u_segments=64,v_segments=40,radius=.36)
    for q in b.verts:
        if q.co.z>0:q.co.z*=.9;
    me=bpy.data.meshes.new('ck');b.to_mesh(me);b.free();me.shade_smooth();me.materials.append(ck);c=bpy.data.objects.new('ck',me);C.objects.link(c);c.parent=root
    def lathe(pr,m):
        N=64;v=[(r*math.cos(2*math.pi*i/N),r*math.sin(2*math.pi*i/N),z) for r,z in pr for i in range(N)];f=[(j*N+i,j*N+(i+1)%N,(j+1)*N+(i+1)%N,(j+1)*N+i) for j in range(len(pr)-1) for i in range(N)];q=obj('l',v,f,m);q.parent=root
    lathe([(.355,.0),(.375,.01),(.375,.13),(.355,.14)],rb);lathe([(.36,.13),(.35,.3),(.3,.34),(0,.34)],ck)
    H=2.15
    rad=lambda t:.27+.62*t
    for k in range(16):
        A=2*math.pi*k/16;R=Matrix.Rotation(A,4,'Z');v=[];f=[];n=26;m=8
        for i in range(n+1):
            t=.40+.60*i/n;u=i/n;hw=.205*min(1,(u/.12)**.6 if u<.12 else 1)*(1 if u<.80 else math.sqrt(max(0,1-((u-.80)/.2)**2)))+.004
            for j in range(m+1):
                s=j/m*2-1;v.append(R@Vector((rad(t)+.05*s*1.0-.05*s*s+.006*math.sin(j*3+i*2.1),s*hw,.3+H*t+.03*abs(s))))
        for i in range(n):
            for j in range(m):q=i*(m+1)+j;f.append((q,q+1,q+m+2,q+m+1))
        q=obj('f',v,f,w);q.parent=root;z=q.modifiers.new('s','SOLIDIFY');z.thickness=.006
        cu=bpy.data.curves.new('s','CURVE');cu.dimensions='3D';sp=cu.splines.new('POLY');sp.points.add(1)
        for i,t in enumerate((0,.97)):sp.points[i].co=(*(R@Vector((rad(t),0,.3+H*t))),1);sp.points[i].radius=1-.6*i
        cu.bevel_depth=.02;cu.materials.append(wh);q=bpy.data.objects.new('s',cu);C.objects.link(q);q.parent=root
    for t in (.2,.32):
        bpy.ops.mesh.primitive_torus_add(major_radius=rad(t),minor_radius=.013,major_segments=96,location=(0,0,.3+H*t));q=bpy.context.object;q.data.materials.append(rb);q.parent=root
    return root
def volley():
    o,me,v=ico(8);ab=abs(v);ax=ab.argmax(1);n=np.arange(len(v));m=ab[n,ax];p=(ax+1)%3;q=(ax+2)%3
    u=v[n,p]/m;w=v[n,q]/m;u=np.arctan(u)/(math.pi/4);w=np.arctan(w)/(math.pi/4)
    e=np.minimum(1-abs(u),1-abs(w));st=abs(abs(u)-.333);d=np.minimum(e,st);h=1-.04*(1-sm(d,.0,.07))
    col=np.ones((len(v),4));col[:]=lin('#f6f1e2');mid=abs(u)<.333;col[mid]=lin('#0b7f86');col[(u>.333)&(ax==1)]=lin('#f0a51e');col[d<.012]=lin('#5a5a52')
    setco(me,v*h[:,None],col);me.materials.append(mat('vb','#ffffff',.42,('v',70,.12,.01),attr='col',coat=.2));return o
def tennis():
    o,me,v=ico(7);t=np.linspace(0,2*math.pi,500);a_,b_=.75,.25;c=np.c_[a_*np.cos(t)+b_*np.cos(3*t),a_*np.sin(t)-b_*np.sin(3*t),2*math.sqrt(a_*b_)*np.sin(2*t)];c/=np.linalg.norm(c,axis=1)[:,None]
    def ds(x):return np.concatenate([np.sqrt(np.maximum(0,2-2*(k@c.T).max(1))) for k in np.array_split(x,40)])
    d=ds(v);col=np.ones((len(v),4));col[:]=lin('#b9cf12');col[d<.055]=lin('#f1f0e4');setco(me,v*(1-.02*(1-sm(d,.03,.08)))[:,None],col);me.materials.append(mat('tb','#ffffff',.9,attr='col'))
    n=170000;x=rng.normal(size=(n,3));x/=np.linalg.norm(x,axis=1)[:,None];x=x[ds(x)>.065];n=len(x);g=rng.normal(size=(n,3))*.028;g2=np.cross(x,rng.normal(size=(n,3)));g2/=np.linalg.norm(g2,axis=1)[:,None]
    V=np.empty((3*n,3));V[0::3]=x*.99+g2*.0035;V[1::3]=x*.99-g2*.0035;V[2::3]=x*(1.03+rng.uniform(0,.025,(n,1)))+g
    m2=bpy.data.meshes.new('fz');m2.from_pydata(V.tolist(),[],np.arange(3*n).reshape(-1,3).tolist());m2.materials.append(mat('fz','#c9e01a',.9));q=bpy.data.objects.new('fz',m2);C.objects.link(q);q.parent=o;return o
def bat():
    r=bpy.data.objects.new('bat',None);C.objects.link(r)
    def slab(pts,z0,z1,m,bv=.02):
        b=bmesh.new();f=b.faces.new([b.verts.new((x,y,z0)) for x,y in pts]);e=bmesh.ops.extrude_face_region(b,geom=[f]);bmesh.ops.translate(b,verts=[k for k in e['geom'] if isinstance(k,bmesh.types.BMVert)],vec=(0,0,z1-z0));bmesh.ops.recalc_face_normals(b,faces=b.faces)
        me=bpy.data.meshes.new('b');b.to_mesh(me);b.free();me.materials.append(m);q=bpy.data.objects.new('b',me);C.objects.link(q);q.parent=r;z=q.modifiers.new('v','BEVEL');z.width=bv;z.segments=4
    A=np.linspace(-1.12,math.pi+1.12,90);bl=[(1.5*math.cos(t),1.58*math.sin(t)) for t in A]
    wd=mat('wd','#c99a5b',.5,var=.15)
    slab(bl+[(-.24,-1.75),(.24,-1.75)],-.05,.05,wd);slab([(x*.985,y) for x,y in bl],.05,.13,mat('rb','#c4161c',.5,('n',200,.1,.004)),.01);slab([(x*.985,y) for x,y in bl],-.13,-.05,mat('rk','#141414',.6),.01)
    slab([(-.23,-1.5),(-.2,-2.2),(-.28,-3.0),(.28,-3.0),(.2,-2.2),(.23,-1.5)],-.17,.17,mat('hd','#7a3d1a',.4,var=.2,coat=.3),.09);return r
def ping():
    o,me,v=ico(6);me.materials.append(mat('pp','#fbf6ea',.45,sss=.3));return o

def ring(cx,cy,r,w,m,a0=0,a1=2*math.pi,z=.007):
    N=160;v=[];f=[]
    for i in range(N+1):
        t=a0+(a1-a0)*i/N
        for q in (r-w/2,r+w/2):v.append((cx+q*math.cos(t),cy+q*math.sin(t),z))
        if i<N:f.append((2*i,2*i+1,2*i+3,2*i+2))
    return obj('rg',v,f,m,False)
def cube(x,y,z,sx,sy,sz,m,bv=0,rot=None):
    X,Y,Z=sx/2,sy/2,sz/2;v=[(a*X,b*Y,c*Z) for a in(-1,1) for b in(-1,1) for c in(-1,1)]
    o=obj('cu',v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],m,False);o.location=(x,y,z)
    if rot:o.rotation_euler=rot
    if bv:q=o.modifiers.new('b','BEVEL');q.width=bv;q.segments=3
    return o
def emit(name,col,st):
    m=bpy.data.materials.new(name);m.use_nodes=True;b=m.node_tree.nodes['Principled BSDF'];b.inputs['Base Color'].default_value=(0,0,0,1);b.inputs['Emission Color'].default_value=lin(col);b.inputs['Emission Strength'].default_value=st;return m
def aim(o,t,roll=0):
    o.rotation_euler=(Vector(t)-o.location).to_track_quat('-Z','Y').to_euler()
def light(kind,loc,tgt,e,col='#ffffff',size=1,angle=60,blend=.4):
    L=bpy.data.lights.new('l',kind);L.energy=e;L.color=lin(col)[:3]
    if kind=='AREA':L.size=size
    elif kind=='SPOT':L.spot_size=math.radians(angle);L.spot_blend=blend;L.shadow_soft_size=size
    elif kind=='SUN':L.angle=size
    else:L.shadow_soft_size=size
    o=bpy.data.objects.new('l',L);C.objects.link(o);o.location=loc;aim(o,tgt);return o
def world(col,st):
    W=bpy.data.worlds.new('w');S.world=W;W.use_nodes=True;n=W.node_tree.nodes['Background'];n.inputs[0].default_value=lin(col);n.inputs[1].default_value=st;return W
def camera(loc,tgt,lens,w,h,f=None,focus=None,sx=0,sy=0):
    cd=bpy.data.cameras.new('c');c=bpy.data.objects.new('c',cd);C.objects.link(c);S.camera=c;c.location=loc;aim(c,tgt);cd.lens=lens;cd.shift_x=sx;cd.shift_y=sy;cd.clip_end=500
    S.render.resolution_x,S.render.resolution_y=w,h
    if f:cd.dof.use_dof=True;cd.dof.aperture_fstop=f;cd.dof.focus_distance=focus
    return c
def render(out,smp,scale,look='AgX - Medium High Contrast',ex=0,alpha=False):
    S.render.resolution_percentage=int(100*scale);S.render.engine='CYCLES';p=bpy.context.preferences.addons['cycles'].preferences;p.compute_device_type='METAL';p.get_devices()
    for d in p.devices:d.use=True
    S.cycles.device='GPU';S.cycles.samples=smp;S.cycles.use_denoising=True;S.view_settings.view_transform='AgX'
    try:S.view_settings.look=look
    except Exception as e:print(e)
    S.view_settings.exposure=ex;S.render.image_settings.file_format='PNG'
    if alpha:S.render.film_transparent=True;S.render.image_settings.color_mode='RGBA'
    S.render.filepath=out;bpy.ops.render.render(write_still=True)
def grass(n,X0,X1,Y0,Y1,lines,stripe_w=2.6,h0=.13,h1=.27,clear=(),base='#4f9a2e',size=1):
    px=rng.uniform(X0,X1,n);py=Y0+(Y1-Y0)*rng.uniform(0,1,n)**1.5
    ln=lines(px,py);hh=rng.uniform(h0,h1,n)
    for x,y in clear:hh*=1-.92*np.exp(-((px-x)**2+(py-y)**2)/.12)
    an=rng.uniform(0,6.283,n);wd=rng.uniform(.012,.022,n)*size;st=(np.floor((px+40)/stripe_w)%2);le=rng.uniform(.0,.10,n);la=rng.uniform(0,6.28,n)
    sx,sy=np.cos(an)*wd,np.sin(an)*wd;tx,ty=np.cos(la)*le,np.sin(la)*le+(st*2-1)*.05
    v=np.empty((n*5,3));z0=np.zeros(n)
    v[0::5]=np.c_[px-sx,py-sy,z0];v[1::5]=np.c_[px+sx,py+sy,z0];v[2::5]=np.c_[px+sx*.7+tx*.4,py+sy*.7+ty*.4,hh*.6];v[3::5]=np.c_[px-sx*.7+tx*.4,py-sy*.7+ty*.4,hh*.6];v[4::5]=np.c_[px+tx,py+ty,hh]
    me=bpy.data.meshes.new('g');me.vertices.add(n*5);me.vertices.foreach_set('co',v.ravel());me.loops.add(n*7);me.polygons.add(n*2)
    q=np.arange(n)*5;li=np.c_[q,q+1,q+2,q+3,q+3,q+2,q+4];me.loops.foreach_set('vertex_index',li.ravel().astype(np.int32));me.polygons.foreach_set('loop_start',np.c_[np.arange(n)*7,np.arange(n)*7+4].ravel().astype(np.int32));me.update(calc_edges=True)
    k=rng.uniform(.75,1.3,n);gc=np.array(lin(base))*np.c_[k,k,k,np.ones(n)];gc[:,:3]*=np.where(st,1.18,.80)[:,None];gc[ln]=lin('#f4f4ec');c=np.repeat(gc,5,0);c[0::5,:3]*=.45;c[1::5,:3]*=.45;c[:,3]=1
    at=me.color_attributes.new('col','FLOAT_COLOR','POINT');at.data.foreach_set('color',c.ravel());me.materials.append(mat('grass','#ffffff',.5,attr='col'));o=bpy.data.objects.new('g',me);C.objects.link(o);return o
ARG=sys.argv[sys.argv.index('--')+1:];FMT,OUT,SMP,SCALE=ARG[0],ARG[1],int(ARG[2]),float(ARG[3])
