#!/bin/bash
cd /tmp/v25/h3; (SEX=w bash cast.sh ${1:-.8} football pickleball basketball table_tennis)& (SEX=m bash cast.sh ${1:-.8} badminton tennis volleyball futsal)& wait
python3 csheet.py /tmp/v25/cast/A2.png football-w badminton-m pickleball-w basketball-w tennis-m volleyball-m futsal-m table_tennis-w
