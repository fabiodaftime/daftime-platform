#!/bin/zsh
# Rend les images de partage (1200 × 630) dans public/ depuis og.html : ./scripts/og/render.sh [ecommerce portugal …]
# Sans argument : les sept. Il faut Google Chrome et un accès à Google Fonts (les trois polices sont vérifiées).
cd "${0:A:h}"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OPTS=(--headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --allow-file-access-from-files --virtual-time-budget=5000)
typeset -A FILES
FILES=(ecommerce og-ecommerce.png consultation og-consultation.png portugal og-portugal.png hong-kong og-hong-kong.jpg restauration og-restauration.jpg restauration-en og-restauration-en.jpg ebook-piloter og-ebook-piloter.jpg)
list=("$@"); (( ${#list} )) || list=(ecommerce consultation portugal hong-kong restauration restauration-en ebook-piloter)
tmp=$(mktemp -d)
for k in $list; do
  f=${FILES[$k]}
  [[ -n $f ]] || { echo "$k : image inconnue"; continue }
  "$CHROME" $OPTS --window-size=1200,630 --screenshot="$tmp/$k.png" "file://$PWD/og.html#$k" >/dev/null 2>&1
  dom=$("$CHROME" $OPTS --dump-dom "file://$PWD/og.html#$k" 2>/dev/null)
  if [[ $dom != *'data-polices-absentes=""'* ]]; then echo "$k : ATTENTION, police absente ou non vérifiée, image non remplacée"; continue; fi
  if [[ $f == *.jpg ]]; then sips -s format jpeg -s formatOptions 88 "$tmp/$k.png" --out "../../public/$f" >/dev/null
  else cp "$tmp/$k.png" "../../public/$f"; fi
  echo "$f ok"
done
rm -rf "$tmp"
