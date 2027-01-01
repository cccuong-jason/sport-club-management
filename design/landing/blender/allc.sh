#!/bin/bash
A="football badminton pickleball basketball tennis volleyball futsal table_tennis"; cd /tmp/v25/h3
bash cast.sh ${1:-.8} $A; python3 csheet.py /tmp/v25/cast/A.png $A; python3 zoom.py $A
