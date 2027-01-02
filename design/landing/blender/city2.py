exec(open('/tmp/v25/h3/lib.py').read())
import json
ph=FMT=='ph'
J=json.load(open('/tmp/v25/h3/city.json'));K=.1
T=lambda p:((p[0]-340)*K,-(p[1]-262)*K)
def shape(polys,ext,z,m,bev=0):
    cu=bpy.data.curves.new('k','CURVE');cu.dimensions='2D';cu.fill_mode='BOTH';cu.extrude=ext;cu.bevel_depth=bev
    for p in polys:
        s=cu.splines.new('POLY');s.points.add(len(p)-1);s.use_cyclic_u=True
        for i,q in enumerate(p):x,y=T(q);s.points[i].co=(x,y,0,1)
    cu.materials.append(m);o=bpy.data.objects.new('k',cu);C.objects.link(o);o.location.z=z;return o
cube(0,0,-.6,400,400,.2,mat('far','#0a2312',.8))
land=mat('land','#1b4a24',.75,var=.15);edge=mat('edge','#2f7a38',.6)
for k,p in J['areas'].items():
    c=np.mean(np.array(p[0]),0);q=[[tuple(c+(np.array(v)-c)*.988) for v in s] for s in p]
    shape(q,.22,-.22,land,.03)
water=mat('water','#0b4a52',.12);water.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value=lin('#1c8f8a');water.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value=.16;water.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value=.9
shape(J['water'],.02,.05,water)
# masks for buildings
def inside(px,py,poly):
    r=np.zeros(len(px),bool);P=np.array(poly);Q=np.roll(P,-1,0)
    for (x1,y1),(x2,y2) in zip(P,Q):
        if y1==y2:continue
        c=((y1>py)!=(y2>py))&(px<(x2-x1)*(py-y1)/(y2-y1)+x1);r^=c
    return r
# courts: sport, x,y in city units
CT=[('fb',296,178,1.35,.25),('bd',352,214,1.0,-.25),('bk',236,246,1.05,-.3),('pk',300,256,1.05,.12),('tn',366,276,1.0,.4),('vb',246,318,1.05,.2),('fb',318,334,1.25,-.2)] if not ph else [('fb',296,196,1.25,.25),('bd',352,236,1.0,-.25),('pk',268,262,1.0,.1),('tn',342,300,1.0,.4),('bk',276,326,1.05,-.3),('vb',346,362,1.0,.2)]
_=[('fb',292,205,1.5,.25),('bd',330,246,1.0,-.2),('fb',352,300,1.35,.35),('pk',432,338,1.1,.1),('bk',262,300,1.05,-.3),('tn',418,232,1.05,.45),('vb',300,372,1.1,-.1),('fb',500,262,1.2,-.35),('bd',380,392,.95,.3),('pk',222,236,.95,.2)]
n=52000;px=rng.uniform(60,640,n);py=rng.uniform(30,470,n);ok=np.zeros(n,bool)
for p in J['areas'].values():
    for s in p:ok|=inside(px,py,s)
wt=np.zeros(n,bool)
for dx,dy in((0,0),(3,0),(-3,0),(0,3),(0,-3)):
    w=np.zeros(n,bool)
    for s in J['water']:w^=inside(px+dx,py+dy,s)
    wt|=w
ok&=~wt
for _,x,y,k,r in CT:ok&=np.hypot(px-x,(py-y))>24*k
px,py=px[ok],py[ok];n=len(px);print('buildings',n)
d=np.hypot((px-352)/1.0,(py-310));dens=np.exp(-(d/75)**2)
keep=rng.uniform(0,1,n)<(.42+.58*np.exp(-(d/150)**2));px,py,dens=px[keep],py[keep],dens[keep];n=len(px)
h=rng.gamma(2,.07,n)+.07+dens*rng.gamma(1.1,.38,n)*(rng.uniform(0,1,n)<.35)
sx=rng.uniform(.10,.24,n);sy=rng.uniform(.10,.24,n);a=np.round(rng.uniform(0,1,n))*1.57+.3+.5*np.sin(px/70)+.4*np.cos(py/60)
X=(px-340)*K;Y=-(py-262)*K;V=np.empty((n,8,3))
for i,(u,v,z) in enumerate([(-1,-1,0),(1,-1,0),(1,1,0),(-1,1,0),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]):
    V[:,i,0]=X+np.cos(a)*u*sx-np.sin(a)*v*sy;V[:,i,1]=Y+np.sin(a)*u*sx+np.cos(a)*v*sy;V[:,i,2]=z*h
F=(np.arange(n)[:,None,None]*8+np.array([(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])[None]).reshape(-1,4)
m=bpy.data.materials.new('bld');m.use_nodes=True;N=m.node_tree.nodes;L=m.node_tree.links;b=N['Principled BSDF'];b.inputs['Base Color'].default_value=lin('#2b6b3e');b.inputs['Roughness'].default_value=.7
tc=N.new('ShaderNodeNewGeometry');sn=N.new('ShaderNodeVectorMath');sn.operation='SNAP';sn.inputs[1].default_value=(.07,.07,.10);L.new(tc.outputs['Position'],sn.inputs[0])
wn=N.new('ShaderNodeTexWhiteNoise');L.new(sn.outputs[0],wn.inputs['Vector']);gt=N.new('ShaderNodeMath');gt.operation='GREATER_THAN';gt.inputs[1].default_value=.955;L.new(wn.outputs['Value'],gt.inputs[0])
sp=N.new('ShaderNodeSeparateXYZ');L.new(tc.outputs['Normal'],sp.inputs[0]);lt=N.new('ShaderNodeMath');lt.operation='LESS_THAN';lt.inputs[1].default_value=.5;L.new(sp.outputs['Z'],lt.inputs[0])
mu=N.new('ShaderNodeMath');mu.operation='MULTIPLY';L.new(gt.outputs[0],mu.inputs[0]);L.new(lt.outputs[0],mu.inputs[1]);m2=N.new('ShaderNodeMath');m2.operation='MULTIPLY';m2.inputs[1].default_value=4.5;L.new(mu.outputs[0],m2.inputs[0]);L.new(m2.outputs[0],b.inputs['Emission Strength']);b.inputs['Emission Color'].default_value=lin('#ffcf70')
obj('blds',V.reshape(-1,3),F,m,False)
# courts
COLS={'fb':'#2f9a34','bd':'#c23a1c','pk':'#1a5fd0','bk':'#6a35b8','tn':'#17806a','vb':'#d98a1c'}
FN={'fb':(football,(.5,.35,.3)),'bd':(shuttle,(2.5,.3,.5)),'pk':(pickle,(.3,.2,.1)),'bk':(basket,(.35,.25,.75)),'tn':(tennis,(.5,.2,.9)),'vb':(volley,(.5,.3,.5))}
wl=mat('wl','#ffffff',.5);pole=mat('pole','#d8e0d4',.5);bulb=emit('bb','#fff4d0',60)
BL=[]
for sp_,x,y,k,r in CT:
    X,Y=T((x,y));R=Matrix.Rotation(r,4,'Z');g=mat('ct'+sp_,COLS[sp_],.6)
    w,l=1.25*k,1.9*k;t=Matrix.Translation((X,Y,0))@R
    def pl(o):o.matrix_world=t@Matrix.Translation(o.location)@o.rotation_euler.to_matrix().to_4x4();return o
    pl(cube(0,0,.13,2*l+.3*k,2*w+.3*k,.1,mat('ap','#123f1c',.7)));pl(cube(0,0,.17,2*l,2*w,.1,g))
    e=.05*k;z=.225
    for bx in((0,w-.12*k,2*l-.24*k,e),(0,-w+.12*k,2*l-.24*k,e),(l-.12*k,0,e,2*w-.24*k),(-l+.12*k,0,e,2*w-.24*k),(0,0,e,2*w-.24*k)):pl(cube(bx[0],bx[1],z,bx[2],bx[3],.012,wl))
    if sp_ in('fb','bk'):o=ring(0,0,.42*k,e,wl);o.location.z=z+.01;pl(o)
    for u,v in((-1,-1),(1,-1),(-1,1),(1,1)):
        pl(cube(u*(l+.1*k),v*(w+.1*k),.75*k,.045*k,.045*k,1.5*k,pole));pl(cube(u*(l+.1*k),v*(w+.1*k),1.5*k,.34*k,.10*k,.18*k,bulb))
    light('AREA',(X,Y,1.25*k),(X,Y,0),34*k*k,'#fff3d2',2.2*k)
    f,ro=FN[sp_];o=f();BL.append(o);s=.78*k*(1 if sp_!='bd' else .62);o.scale=(s,)*3;o.rotation_euler=ro;o.location=(X,Y,2.15*k)
    light('POINT',(X-1.2*k,Y-2.2*k,3.6*k),(X,Y,0),110*k*k,'#fff0d8',.5)
world('#14603a',.75);light('SUN',(0,0,0),(-4,5,-6),1.1,'#a8f0c8',.1)
if ph:camera((-2.0,-26,24),(-2.0,1.2,0),47,1170,2200,1.1,33,0,.175)
else:camera((-9.5,-21,15),(-9.5,1.2,0),35,2560,1440,1.1,25,0,.05)

import os
from bpy_extras.object_utils import world_to_camera_view as wc
bpy.context.view_layer.update();cam=S.camera;rx,ry=S.render.resolution_x*SCALE,S.render.resolution_y*SCALE
P=lambda v:[round(wc(S,cam,Vector(v)).x*rx,1),round((1-wc(S,cam,Vector(v)).y)*ry,1)]
import json
out=[]
for sp_,x,y,k,r in CT:
    X,Y=T((x,y));b=P((X,Y,2.15*k));e=P((X+.78*k,Y,2.15*k));out.append({'s':sp_,'ball':b,'r':round(abs(e[0]-b[0]),1),'court':P((X,Y,.2)),'rx':round(abs(P((X+2.1*k,Y,.2))[0]-P((X,Y,.2))[0]),1)})
json.dump({'w':rx,'h':ry,'courts':out},open(OUT[:-4]+'.json','w'))
for o in BL:
    for q in [o]+list(o.children_recursive):q.hide_render=True

exec(open('/tmp/v25/h3/tf.py').read())
toonify(scale=(.5,.5,7),t1=.10,t2=.42,br=.26,shade=(.20,.26,.30),mid=(.56,.60,.62),skip=('bb',),keep_glow=('bld',));flat()
S.render.resolution_percentage=int(100*SCALE);S.render.image_settings.color_mode='RGB';S.render.filepath=OUT;bpy.ops.render.render(write_still=True)
for o in bpy.data.objects:
    if o.type=='LIGHT' and o.data.type!='SUN':o.data.energy=0
bulb.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value=.05
S.render.filepath=OUT.replace('city-','cityoff-');bpy.ops.render.render(write_still=True)
