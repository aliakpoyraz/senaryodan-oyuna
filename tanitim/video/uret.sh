#!/usr/bin/env bash
# Videoyu baştan sona üretir: uret.sh <iş klasörü> taslak|tam [çıktı.mp4]
# Biten kareler atlanır; yarıda kesilirse aynı komut kaldığı yerden sürer.
set -euo pipefail
is=$(realpath -m "$1") tur=${2:-tam}
cikti=$(realpath -m "${3:-$is/tanitim.mp4}") py=${PYTHON:-python}
cd "$(dirname "$0")"
if [ "$tur" = taslak ]; then
  en=960 k_ornek=12 a_en=960 a_ornek=6 a_adim=2 c_ornek=6 c_adim=2
else
  en=2560 k_ornek=40 a_en=1600 a_ornek=16 a_adim=1 c_ornek=10 c_adim=1
fi
mkdir -p "$is"
$py kapi_katman.py katman "$is/kt" --en $en --ornek $k_ornek
$py kapi_katman.py ac "$is/kt" --en $a_en --ornek $a_ornek --adim $a_adim
$py kapi_kare.py "$is/kt" "$is/kk" --panel "$is/panel.jpg" --en $([ "$tur" = taslak ] && echo 960 || echo 1920)
node cek.mjs paneller "$is"
$py anim.py "$is/ana" --en $([ "$tur" = taslak ] && echo 960 || echo 1920) --ornek $c_ornek --adim $c_adim
$py ses.py "$is/ses.wav"
node cek.mjs kareler "$is" "$is/kare"
ffmpeg -y -loglevel error -framerate 24 -i "$is/kare/%04d.jpg" -i "$is/ses.wav" -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -c:v libx264 -preset slow -crf $([ "$tur" = taslak ] && echo 21 || echo 15) -c:a aac -b:a 256k -movflags +faststart -shortest "$cikti"
echo "$cikti"
