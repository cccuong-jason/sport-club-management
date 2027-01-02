# The six strengths of a football player, as things (ADR 0092): same toon, same light as the gear in art.py.
# blender -b --factory-startup -P strengths.py -- <pace|passing|finishing|dribbling|defending|stamina> <out.png> <samples> <scale>
import os
HERE = os.path.dirname(os.path.abspath(__file__)) + '/'
_read = lambda n: open(HERE + n).read().replace('/tmp/v25/h3/', HERE)
_open = open
def open(p, *a, **k):   # the files read each other by their old place, and name the engine as Blender 5 does
    f = _open(p, *a, **k)
    if not str(p).startswith(HERE): return f
    import io
    return io.StringIO(f.read().replace('/tmp/v25/h3/', HERE).replace("'BLENDER_EEVEE'", "ENGINE"))
import bpy
ENGINE = 'BLENDER_EEVEE_NEXT' if bpy.app.version < (5, 0) else 'BLENDER_EEVEE'
exec(open(HERE + 'art.py').read())

def stroke(P, w, m, y=0., th=.012, blunt=.0):
    """a painted stroke through the points (x, z), thin where it begins, `w` wide at its end"""
    P = [V3((a, 0, b)) for a, b in P]; Q = [P[0]] + P + [P[-1]]; L = []
    for i in range(1, len(Q) - 2):
        a, b, c, d = Q[i - 1:i + 3]
        for t in np.linspace(0, 1, 12, endpoint=False): L.append(.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    L.append(P[-1]); n = len(L); up, lo = [], []
    for i, p in enumerate(L):
        d = (L[min(i + 1, n - 1)] - L[max(i - 1, 0)]).normalized(); s = V3((-d.z, 0, d.x)); k = w * (blunt + (1 - blunt) * i / (n - 1))
        up.append(p + s * k); lo.append(p - s * k)
    return plate((0, y, 0), (1, 0, 0), (0, 0, 1), [(p.x, p.z) for p in up + lo[::-1]], th, m)
AIR = emit('air', '#8fd0cf', 1)   # no shadow falls on it
SQ = (640, 640)
if POSE == 'pace':   # a running boot from the side, pushing off, and the air it leaves behind
    d = nz((1, 0, -.42)); up = nz((.42, 0, 1)); a = V3((0, 0, .20)); leg = nz((.50, 0, 1)); side = V3((0, -1, 0))
    shoe(a, d, up, T_('bt', '#e8431b'), T_('sl2', '#f3eedd'), True)
    cyl(a + leg * .0, a + leg * .165, .037, .050, T_('so', '#f3eedd'), 48, .004)
    cyl(a + leg * .105, a + leg * .135, .0475, .0500, fl('ss', '#1d4f9a'), 48, 0)
    for z, x0, x1, w in ((.285, -.20, .005, .020), (.205, -.27, -.075, .025), (.125, -.19, -.035, .020)): stroke([(x0, z), (x1, z)], w, AIR, .03, blunt=.15)
    shot((-.02, -2.3, .30), (0, 0, .15), 40, *SQ)
if POSE == 'passing':
    ball(football, (.17, 0, .34), .215, (.5, .35, .3))
    stroke([(-.30, -.10), (-.24, .20), (-.08, .42), (.14, .47)], .085, AIR, .22)
    stroke([(-.14, -.10), (-.08, .06), (.04, .17)], .040, AIR, .22)
    shot((-.10, -2.3, .55), (0, 0, .25), 40, *SQ)
if POSE == 'finishing':
    po = T_('post', '#fffdf0'); W_, H_ = .78, .62
    bul = lambda x, z: .16 + .17 * math.exp(-((x - .40) ** 2 + (z - .27) ** 2) / .05)
    for x in np.linspace(.14, .74, 5): tube([(x, bul(x, z), z) for z in np.linspace(0, H_, 24)], .0130, AIR)
    for z in np.linspace(.06, .50, 4): tube([(x, bul(x, z), z) for x in np.linspace(.02, .78, 24)], .0130, AIR)
    tube([(0, 0, 0), (0, 0, H_ - .01)], .050, po); tube([(-.0, 0, H_), (W_, 0, H_)], .050, po); skinmesh([(V3((0, 0, H_)), .051)], po, vox=.006, it=1)
    ball(football, (.43, .02, .26), .195, (.5, .35, .3))
    shot((-.05, -2.3, .50), (.38, 0, .3), 40, *SQ)
if POSE == 'dribbling':
    cone_(-.30, .30, 1.35); cone_(.26, .02, 1.35)
    ball(football, (-.12, -.26, .165), .165, (.5, .35, .3))
    P = [(.50, .46), (.10, .34), (-.02, .10), (.10, -.06), (.52, -.20), (.34, -.40), (.06, -.34)]
    Q = [V3((a, b, .004)) for a, b in P]; L = []
    for i in range(len(Q) - 1):
        a, b, c, d = Q[max(i - 1, 0)], Q[i], Q[i + 1], Q[min(i + 2, len(Q) - 1)]
        for t in np.linspace(0, 1, 12, endpoint=False): L.append(.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    n = len(L); v = []
    for i, p in enumerate(L):
        d = (L[min(i + 1, n - 1)] - L[max(i - 1, 0)]).normalized(); s = V3((-d.y, d.x, 0)) * (.012 + .045 * i / n); v += [p + s, p - s]
    obj('way', v, [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(n - 1)], AIR, False)
    shot((-.10, -2.0, 1.45), (0, 0, .15), 40, *SQ)
if POSE == 'defending':
    def dummy(x, y, c, k=1.):
        o = [(.0, .11), (.17, .115), (.20, .10), (.47, .155), (.545, .135), (.575, .055), (.60, .052), (.625, .078), (.67, .092), (.715, .078), (.745, .040)]
        pts = [(z * k, -w * k) for z, w in o] + [(z * k, w * k) for z, w in o[::-1]]; u = V3((0, 0, 1)); s = nz((1, .10, 0))
        plate((x, y, .08), u, s, pts, .045, T_('du' + c, c)); f = V3((x, y, .08)) + nz((.10, -1, 0)) * .025
        for z in (.30, .385): plate(f, u, s, [(z * k, -.125 * k), ((z + .035) * k, -.131 * k), ((z + .035) * k, .131 * k), (z * k, .125 * k)], .004, fl('ds', '#fffdf0'))
        cyl((x, y, .0), (x, y, .034), .165 * k, .150 * k, T_('df', '#10231a', '#58b545'), 48, .008); cyl((x, y, .02), (x, y, .10), .020, .020, T_('dp', '#f3eedd'), 24, 0)
    dummy(.17, .16, '#e8431b'); dummy(-.16, -.06, '#1d4f9a')
    shot((-.25, -2.4, .70), (0, 0, .4), 40, *SQ)
if POSE == 'stamina':
    bottle(-.13, .06, '#8fd0cf', k=2.5)
    sw = V3((.14, -.16, .195)); n_ = V3((0, -1, 0)); cyl(sw - n_ * .03, sw + n_ * .03, .185, .185, T_('sw', '#e8431b'), 64, .014); cyl(sw + n_ * .030, sw + n_ * .036, .145, .145, fl('sf1', '#fffdf0'), 64, 0)
    for i in range(12):
        t = math.radians(30 * i); e = V3((math.sin(t), 0, math.cos(t))); bar(sw + n_ * .039 + e * .105, sw + n_ * .039 + e * .130, .0085 if i % 3 == 0 else .005, fl('hn', '#10231a'), n_, 0)
    bar(sw + n_ * .041, sw + n_ * .041 + V3((.070, 0, .070)), .012, T_('hr', '#e8431b'), n_, 0); cyl(sw + n_ * .036, sw + n_ * .048, .018, .018, fl('hn', '#10231a'), 24, 0)
    cyl(sw + V3((0, 0, .180)), sw + V3((0, 0, .245)), .034, .034, T_('sb', '#10231a', '#58b545'), 24, .006)
    shot((-.15, -2.3, .60), (0, 0, .25), 40, *SQ)
