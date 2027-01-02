import sys;exec(open('/tmp/v25/h3/tf.py').read())
a=sys.argv[sys.argv.index('--')+1:];out,jobs=a[0],a[1:];S=bpy.context.scene
toonify();flat();S.world.node_tree.nodes['Background'].inputs[1].default_value=.25
O=[o for o in bpy.data.objects if o.type in('MESH','CURVE')];isS=lambda o:o.name[:4] in('shir','hang','hook')
for j in jobs:
    for o in O:o.visible_camera=True;o.hide_render=False
    al=j!='lit';S.render.film_transparent=al;S.render.image_settings.color_mode='RGBA' if al else 'RGB'
    for o in O:
        if (isS(o) if j=='lit' else not re.match(r'(shirt|hang|hook)%s(\.|$)'%j,o.name)):o.visible_camera=False
    S.render.filepath=out+'-'+j+'.png';bpy.ops.render.render(write_still=True)
