#!/usr/bin/env bash
set -euo pipefail

adb install -r apk/*.apk
adb logcat -c

maestro_status=0
maestro test --format junit --output maestro.xml --debug-output maestro-debug apps/driver-app/e2e/no-show.yaml || maestro_status=$?

# Capture Android native explicite : la relance vérifie aussi que la session du chauffeur est conservée.
# Le fichier est créé dans le dossier de travail, donc toujours inclus dans l'artefact GitHub.
if (( maestro_status == 0 )); then
  adb shell am force-stop com.hopcab.driver
  adb shell monkey -p com.hopcab.driver -c android.intent.category.LAUNCHER 1 >/dev/null
  sleep 10
  adb exec-out screencap -p > chauffeur-accueil-reel.png
  test -s chauffeur-accueil-reel.png
  # Captures de l'accueil dans les 3 thèmes pour le site (facultatif : n'échoue jamais le parcours).
  # Écran agrandi seulement ici, après le parcours : un téléphone virtuel Pixel 6 dès le départ démarrait trop
  # lentement et faisait échouer le parcours no-show (passage du commit 3c0f68a).
  adb shell wm size 1080x2400 || true
  adb shell wm density 420 || true
  sleep 3
  maestro test --debug-output maestro-themes apps/driver-app/e2e/themes.yaml || echo "::warning::Captures des thèmes non prises"
  adb shell wm size reset || true
  adb shell wm density reset || true
  # Les artefacts GitHub sont servis par des serveurs de stockage qui changent d'un passage à l'autre (inaccessibles
  # depuis la session de développement) : les captures du site sont aussi écrites dans le journal, en base64.
  # Maestro range les captures selon sa version (dossier courant ou dossier du parcours) : on les cherche partout.
  # (passage 77a5724 : prises, mais absentes du dossier du projet) — on cherche sur toute la machine de la CI.
  find / -xdev -name 'site-*.png' -mmin -30 2>/dev/null | head -20 || true
  for f in $(find / -xdev -name 'site-*.png' -mmin -30 2>/dev/null | head -6); do
    [ -s "$f" ] || continue
    echo "BEGIN-CAPTURE $f"; base64 -w 100 "$f"; echo "END-CAPTURE $f"
  done
fi

sleep 8
adb logcat -d > logcat-no-show.txt
adb logcat -d -b crash > crash-no-show.txt || true
echo "=== Plantages ==="
cat crash-no-show.txt
echo "=== Erreurs ==="
grep -E "FATAL|AndroidRuntime|ReactNativeJS|JavascriptException|IllegalState|API key" logcat-no-show.txt | head -120 || true

if ! adb shell pidof com.hopcab.driver || grep -Eq 'FATAL EXCEPTION|Process: com\.hopcab\.driver(,|$)' crash-no-show.txt; then
  echo "::error::L’application chauffeur s’est arrêtée ou a planté pendant le parcours no-show."
  exit 1
fi

if (( maestro_status != 0 )); then
  # Les captures ne sont lisibles qu'en téléchargeant l'archive : on écrit aussi dans le journal
  # les textes affichés à l'écran au moment de l'échec, et les dernières lignes du serveur de test.
  echo "=== Textes à l'écran au moment de l'échec ==="
  adb shell uiautomator dump /sdcard/ecran.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/ecran.xml 2>/dev/null | grep -oE '(text|content-desc)="[^"]+"' | sed 's/&#10;/ /g' | head -80 || true
  echo "=== Fin du journal du serveur de test ==="
  tail -40 api.log 2>/dev/null || true
  echo "::error::Le scénario Maestro no-show a échoué (code ${maestro_status})."
fi
exit "$maestro_status"
