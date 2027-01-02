import bpy,re
def L_(h):
    c=[int(h[i:i+2],16)/255 for i in (1,3,5)];return [x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in c]+[1]
def toonify(scale=(3,3,34),t1=.13,t2=.40,br=.30,shade=(.10,.13,.14),mid=(.56,.50,.47),skip=(),keep_glow=()):
    for m in list(bpy.data.materials):
        if not m.use_nodes or 'Principled BSDF' not in m.node_tree.nodes or m.name.split('.')[0] in skip:continue
        n=m.node_tree.nodes;l=m.node_tree.links;b=n['Principled BSDF'];out=[q for q in n if q.type=='OUTPUT_MATERIAL'][0]
        src=b.inputs['Base Color'].links[0].from_socket if b.inputs['Base Color'].links else None;col=tuple(b.inputs['Base Color'].default_value)
        if src and src.node.type=='VALTORGB':src=None
        d=n.new('ShaderNodeBsdfDiffuse');s2=n.new('ShaderNodeShaderToRGB');l.new(d.outputs[0],s2.inputs[0])
        tc=n.new('ShaderNodeTexCoord');no=n.new('ShaderNodeTexNoise');mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=scale;mp.inputs['Rotation'].default_value=(.5,.6,.2);l.new(tc.outputs['Object'],mp.inputs[0]);l.new(mp.outputs[0],no.inputs['Vector']);no.inputs['Detail'].default_value=3
        bw=n.new('ShaderNodeRGBToBW');l.new(s2.outputs[0],bw.inputs[0]);ad=n.new('ShaderNodeMath');ad.operation='MULTIPLY_ADD';l.new(no.outputs['Fac'],ad.inputs[0]);ad.inputs[1].default_value=br;sb=n.new('ShaderNodeMath');sb.operation='SUBTRACT';l.new(bw.outputs[0],sb.inputs[0]);sb.inputs[1].default_value=br/2;l.new(sb.outputs[0],ad.inputs[2])
        r=n.new('ShaderNodeValToRGB');r.color_ramp.interpolation='CONSTANT';e=r.color_ramp.elements;e[0].position=0;e[0].color=(*shade,1);e[1].position=t1;e[1].color=(*mid,1);q=e.new(t2);q.color=(1,1,1,1);l.new(ad.outputs[0],r.inputs[0])
        mx=n.new('ShaderNodeMix');mx.data_type='RGBA';mx.blend_type='MULTIPLY';mx.inputs[0].default_value=1
        I=[i for i in mx.inputs if i.type=='RGBA'];l.new(r.outputs[0],I[1])
        if src:l.new(src,I[0])
        else:I[0].default_value=col
        res=[o for o in mx.outputs if o.type=='RGBA'][0];em=n.new('ShaderNodeEmission')
        if m.name.split('.')[0] in keep_glow:
            g=b.inputs['Emission Strength'].links[0].from_socket;c=n.new('ShaderNodeMath');c.operation='GREATER_THAN';c.inputs[1].default_value=.5;l.new(g,c.inputs[0]);m2=n.new('ShaderNodeMix');m2.data_type='RGBA';J=[i for i in m2.inputs if i.type=='RGBA'];l.new(c.outputs[0],m2.inputs[0]);l.new(res,J[0]);J[1].default_value=b.inputs['Emission Color'].default_value;res=[o for o in m2.outputs if o.type=='RGBA'][0]
        l.new(res,em.inputs[0]);l.new(em.outputs[0],out.inputs[0])
def flat():
    S=bpy.context.scene;S.render.engine='BLENDER_EEVEE';S.view_settings.view_transform='Standard';S.view_settings.look='None';S.view_settings.exposure=0;S.camera.data.dof.use_dof=False;S.render.image_settings.file_format='PNG'
