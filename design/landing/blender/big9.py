s=open('/tmp/v25/h3/balls2.py').read().replace('range(16)','(3,)').replace("'-%02d.png'%i","'.png'")
s=s.replace("K=FMT.split(',')","_i=ico\ndef ico(n,r=1):return _i(n+1,r)\nK=FMT.split(',')",1);exec(s)
