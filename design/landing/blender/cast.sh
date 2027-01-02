#!/bin/bash
# cast.sh <scale> <pose>...
S=$1; shift; cd /tmp/v25/h3; n=0
for p in "$@"; do (blender -b --factory-startup -P cast.py -- $p /tmp/v25/cast/$p${SEX:+-$SEX}.png 1 $S 2>&1 | grep -E "Error|line [0-9]+|REACH|FAR|LEG" | sed "s/^/$p /" | head -6)& n=$((n+1)); [ $((n%5)) = 0 ] && wait; done; wait
