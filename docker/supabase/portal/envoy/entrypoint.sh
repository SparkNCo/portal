#!/bin/sh
# PORTAL (SPA-620): the gateway as upstream ships it, plus the open OAuth
# routes in oauth-routes.yaml. The upstream template and entrypoint
# (volumes/api/envoy) stay untouched: this inserts the routes into a copy of
# the template, right before upstream's open /auth/v1/authorize route (so
# before the apikey-protected /auth/v1/ catch-all), then runs upstream's
# entrypoint on that copy.
set -e

TEMPLATE=/etc/envoy/lds.template.yaml
PATCHED=/tmp/lds.template.yaml

awk -v routes=/etc/envoy/portal/oauth-routes.yaml '
  { lines[NR] = $0 }
  /prefix: \/auth\/v1\/authorize$/ { anchor = NR - 1 }
  END {
    if (!anchor) { print "portal entrypoint: /auth/v1/authorize route not found" > "/dev/stderr"; exit 1 }
    for (i = 1; i <= NR; i++) {
      if (i == anchor) { while ((getline line < routes) > 0) print line }
      print lines[i]
    }
  }
' "$TEMPLATE" > "$PATCHED"

sed "s|$TEMPLATE|$PATCHED|" /docker-entrypoint.sh > /tmp/docker-entrypoint.sh
exec /bin/sh /tmp/docker-entrypoint.sh "$@"
