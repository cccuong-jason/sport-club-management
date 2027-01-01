s=open('/tmp/v25/h3/balls2.py').read()
i=s.index('K=FMT');s=s[:i]+"_t=toon\ndef toon(*a,**k):k['br']=.03;k['rim']=None;return _t(*a,**k)\n"+s[i:]
if 1:s=s.replace('range(16)','(3,)').replace("'-%02d.png'%i","'.png'")
exec(s)
