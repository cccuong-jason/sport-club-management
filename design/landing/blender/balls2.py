src=open('/tmp/v25/h3/fig.py').read();exec(src[:src.index("if POSE=='kick'")])
K=FMT.split(',')
light('SUN',(0,0,0),(-.0,0,-1),0.01);light('SUN',(0,0,0),(.55,.75,-.75),4.3,'#ffffff',.01);world('#ffffff',.10)
camera((0,-20,0),(0,0,0),50,320,320);S.camera.data.type='ORTHO';S.camera.data.ortho_scale=2.1
S.render.engine='BLENDER_EEVEE';S.view_settings.view_transform='Standard';S.view_settings.look='None';S.render.film_transparent=True;S.render.image_settings.color_mode='RGBA';S.render.resolution_percentage=int(100*SCALE)
B={'football':(football,(.5,.35,.3),1,0),'futsal':(football,(.9,.15,1.2),1,0),'basketball':(basket,(.35,.25,.75),1,0),'volleyball':(volley,(.5,.3,.5),1,0),'tennis':(tennis,(.5,.2,.9),.97,0),'pickleball':(pickle,(.3,.2,.1),1,0),'badminton':(shuttle,(math.radians(62),0,math.radians(-128)),.70,1.15),'table_tennis':(bat,(math.radians(78),math.radians(28),math.radians(8)),.50,-.55)}
for k in K:
    o=B[k][0]()
    for q in list(o.children):
        if q.name.startswith('fz'):bpy.data.objects.remove(q)
    ball_toon(o);o.scale=(B[k][2],)*3;o.rotation_euler=B[k][1];bpy.context.view_layer.update();M=o.matrix_world.copy()
    if B[k][3]:M=Matrix.Translation(-(M@Vector((0,0,B[k][3])))) @ M if k=='badminton' else Matrix.Translation(-(M@Vector((0,B[k][3],0)))) @ M
    for i in range(16):
        o.matrix_world=Matrix.Rotation(math.radians(22.5*i),4,'Y')@M;S.render.filepath=OUT+k+'-%02d.png'%i;bpy.ops.render.render(write_still=True)
    for q in list(bpy.data.objects):
        if q.type in('MESH','CURVE','EMPTY'):bpy.data.objects.remove(q)
