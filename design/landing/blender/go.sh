#!/bin/bash
# go.sh <script> args...
cd /tmp/v25/h3; f=$1; shift
blender -b ${BL:---factory-startup} -P $f -- "$@" 2>&1 | grep -E "Error|line [0-9]" | tail -5
