exec(open('/tmp/v25/h3/rig.py').read())
SEX=os.environ.get('SEX') or {'football':'m','badminton':'w','pickleball':'m','basketball':'m','tennis':'w','volleyball':'w','futsal':'w','table_tennis':'m','stand':'m'}[POSE]
K=dict(sex=SEX,tone={'football':'#cf7d48','badminton':'#e09a66','pickleball':'#d78b57','basketball':'#b06636','tennis':'#dc9460','volleyball':'#cf7d48','futsal':'#e09a66','table_tennis':'#dc9460'}.get(POSE,'#cf7d48'))
if POSE=='stand':
    person((0,0,.97),rf=(-.12,0,.085),lf=(.12,0,.085),rh=dict(at=(-.34,-.05,.86),palm=(1,0,0)),lh=dict(at=(.34,-.05,.86),palm=(-1,0,0)),**K);shot((0,-6,1.0),(0,0,.92),75)
if POSE=='football':   # a volley, sole to the eye
    person((0,0,.98),pel=(-12,-24,6),ch=(-30,-14,-8),hd=(0,16,0),rf=(-.27,-.79,1.00),lf=(.16,.16,.09),rk=(-.5,-.1,1),lk=(.1,-1,0),rt=(-.12,-.05,1),lt=(.25,-1,0),lu=(0,0,1),
      rh=dict(at=(-.68,.02,1.42),palm=(0,-.3,-1),curl=18),lh=dict(at=(.60,-.06,1.62),palm=(0,-.5,-1),curl=18),re=(-.2,.6,-.7),le=(.2,.7,-.6),kit='#e8431b',sh='#f3eedd',sock='#e8431b',boot_='#ffc21f',sole='#10231a',studs=True,mouth='open',**K)
    ball(football,(.20,-.98,1.02),.113);shards(40,(.15,-.1,.18),(.30,.25,.10),toon('gs','#58b545',rim=None),l=(.015,.05));shot((.06,-1.72,.74),(.06,0,1.02),25,roll=6)
if POSE=='badminton':  # jump smash
    c=V3((-.44,-.38,2.10));h=nz((.22,-.56,.80));r,_=racket('badminton',c,h,(0,-.7,-.7),'#1d4f9a')
    person((0,.01,1.39),pel=(14,-12,0),ch=(28,-4,12),hd=(0,2,0),rf=(-.24,.54,.92),lf=(.27,.44,.74),rk=(-.3,-1,-.2),lk=(.3,-1,-.3),rt=(-.1,.35,-1),ru=(0,-1,-.3),lt=(.1,.25,-1),lu=(0,-1,-.2),
      rh=dict(at=c,hold=(h,r)),lh=dict(at=(.42,-.32,1.93),palm=(0,-.8,-.5),curl=10),re=(-.9,.3,-.1),le=(.7,.2,-.7),kit='#ffc21f',sh='#10231a',sock='#f3eedd',boot_='#f3eedd',sole='#e8431b',lowsock=True,mouth='open',style='tail',**K)
    ball(shuttle,(.10,-.86,2.20),.056,(1.15,.5,-.5));shot((.04,-1.72,1.30),(-.02,0,1.62),25,roll=-9)
if POSE=='pickleball': # a volley at the kitchen line, paddle first
    c=V3((-.30,-.72,1.02));h=nz((-.30,-.30,.90));r,_=racket('pickleball',c,h,(.1,-1,-.1),'#e8431b')
    person((.06,.10,.74),pel=(-8,24,0),ch=(-14,34,0),hd=(-6,6,0),rf=(-.34,.06,.085),lf=(.42,.02,.085),rk=(-.5,-1,0),lk=(.5,-1,0),rt=(-.4,-1,0),ru=(0,0,1),lt=(.5,-1,0),lu=(0,0,1),
      rh=dict(at=c,hold=(h,r)),lh=dict(at=(.50,-.40,1.08),palm=(-.5,-.3,-.6),curl=16),re=(-.8,.2,-.7),le=(.8,.3,-.6),kit='#f3eedd',kit2='#e8431b',sh='#10231a',sock='#ffc21f',boot_='#f3eedd',sole='#ffc21f',lowsock=True,hb='#ffc21f',**K)
    ball(pickle,(.16,-1.06,1.24),.060,(.3,.2,.1));shot((-.02,-1.72,1.22),(.03,0,.80),25,roll=-5)
if POSE=='basketball': # one-hand dunk towards the eye
    b=V3((-.20,-.66,2.13));
    person((.02,.02,1.36),pel=(10,6,-4),ch=(20,10,8),hd=(4,-14,0),rf=(-.16,.46,.72),lf=(.20,-.14,.80),rk=(-.2,-1,-.2),lk=(.3,-1,.3),rt=(-.1,-.15,-1),ru=(0,-1,.1),lt=(.1,-.7,-.6),lu=(0,-.5,.8),
      rh=dict(at=b+V3((.03,.135,.108)),dir=(-.08,-.93,.34),palm=(-.05,-.34,-.94),curl=24,spread=1.5),lh=dict(at=(.56,-.26,1.66),palm=(0,-.4,-1),curl=18),re=(-.8,.3,-.2),le=(.6,.4,-.8),kit='#57379a',kit2='#ffc21f',sh='#331f66',sock='#f3eedd',boot_='#e8431b',sole='#f3eedd',mouth='open',style='crop',**K)
    ball(basket,b,.121,(.35,.25,.75));shot((.02,-1.62,1.62),(-.02,0,1.60),25,roll=8)
if POSE=='tennis':     # forehand on the run
    c=V3((-.45,-.48,1.14));h=nz((-.46,-.78,.34));r,_=racket('tennis',c,h,(.25,-1,.1),'#e8431b')
    person((.05,.10,.86),pel=(-24,14,0),ch=(-8,16,6),hd=(-16,4,0),rf=(-.30,.02,.085),lf=(.44,.30,.16),rk=(-.4,-1,0),lk=(.3,-1,-.2),rt=(-.5,-1,0),ru=(0,0,1),lt=(.2,-.8,-.55),lu=(0,-.5,.85),
      rh=dict(at=c,hold=(h,r)),lh=dict(at=(.52,-.34,1.42),palm=(-.2,-.5,-.8),curl=14),re=(-.3,.4,-1),le=(.6,.3,-.7),kit='#f3eedd',kit2='#14695c',sh='#14695c',sock='#f3eedd',boot_='#f3eedd',sole='#ffc21f',lowsock=True,hb='#e8431b',style='braid',**K)
    ball(tennis,(-.30,-1.16,1.24),.050,(.5,.2,.9));shot((-.10,-1.75,.98),(-.08,0,.92),25,roll=7)
if POSE=='volleyball': # spike
    b=V3((-.17,-.62,2.02))
    person((.02,.05,1.43),pel=(-16,-10,0),ch=(14,2,10),hd=(0,-16,0),rf=(-.14,.56,1.00),lf=(.22,.48,.82),rk=(-.3,-1,-.3),lk=(.3,-1,-.3),rt=(0,.35,-1),ru=(0,-1,-.3),lt=(.1,.2,-1),lu=(0,-1,-.2),
      rh=dict(at=b+V3((-.02,.135,.092)),dir=(.05,-.80,.60),palm=(.03,-.60,-.80),curl=22,spread=1.4),lh=dict(at=(.42,-.36,1.98),palm=(0,-.8,-.6),curl=10),re=(-.9,.3,-.3),le=(.7,.3,-.6),kit='#14695c',kit2='#ffc21f',sh='#10231a',sock='#f3eedd',boot_='#f3eedd',sole='#e8431b',pads=True,lowsock=True,mouth='open',style='bun',**K)
    ball(volley,b,.106,(.5,.3,.5));shot((.03,-1.66,1.42),(0,0,1.64),25,roll=-7)
if POSE=='futsal':     # the sole on the ball
    b=V3((-.11,-.61,.105))
    person((.06,.08,.90),pel=(10,8,0),ch=(-8,20,0),hd=(0,10,0),rf=(-.12,-.53,.298),lf=(.20,.20,.085),rk=(-.4,-1,.3),lk=(.3,-1,0),rt=(.03,-1,-.10),ru=(0,0,1),lt=(.35,-1,0),lu=(0,0,1),
      rh=dict(at=(-.56,-.10,1.12),palm=(.2,-.2,-1),curl=16),lh=dict(at=(.58,-.20,1.16),palm=(-.2,-.3,-1),curl=16),re=(-.7,.5,-.5),le=(.7,.5,-.5),kit='#1d4f9a',kit2='#ffc21f',sh='#f3eedd',sock='#1d4f9a',boot_='#ffc21f',sole='#10231a',style='tail',**K)
    ball(football,b,.105,(.9,.15,1.2));shot((.02,-1.66,.60),(.02,0,.86),25,roll=-6)
if POSE=='table_tennis': # forehand loop, bat to the eye
    c=V3((-.34,-.66,1.14));h=nz((-.42,-.50,.62));r,_=racket('tt',c,h,(.15,-1,-.15),'#e8431b')
    person((.06,.16,.76),pel=(-18,30,0),ch=(-6,38,4),hd=(-8,4,0),rf=(-.36,.16,.085),lf=(.42,-.02,.085),rk=(-.5,-1,0),lk=(.5,-1,0),rt=(-.4,-1,0),ru=(0,0,1),lt=(.4,-1,0),lu=(0,0,1),
      rh=dict(at=c,hold=(h,r)),lh=dict(at=(.46,-.42,1.02),palm=(-.6,0,-.7),curl=16),re=(-.7,.2,-.8),le=(.8,.2,-.6),kit='#1d4f9a',kit2='#f3eedd',sh='#10231a',sock='#f3eedd',boot_='#ffc21f',sole='#e8431b',lowsock=True,**K)
    ball(ping,(.06,-1.02,1.22),.030);shot((-.06,-1.66,1.16),(.0,0,.84),25,roll=7)
