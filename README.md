# Power Profile & GPU Mode — GNOME Shell extension

Extension GNOME Shell 51 (Wayland) : indicateur de profil d'alimentation
et mode GPU Cardwire dans la barre du haut, menu natif, tuiles Quick
Settings et préférences (Adwaita). Interface anglaise, traduite en
français selon la langue du système.

## Besoins

- **Cardwire** installé, avec le démon `cardwired.service` actif
  (l'extension communique avec lui par D-Bus). Wayland et eBPF LSM requis
  par Cardwire.
- **Profils d'alimentation** : service `org.freedesktop.UPower.PowerProfiles`
  (tuned-ppd ou power-profiles-daemon).
- **GNOME Shell 51**.

`asusctl`, `asusd` et `rog-control-center` ne sont pas nécessaires.

## Installation

```bash
gnome-extensions pack --force \
  --schema=schemas/org.gnome.shell.extensions.power-gpu.gschema.xml \
  --extra-source=icons --extra-source=tray.js \
  --podir=po --gettext-domain=power-gpu \
  -o /tmp .
gnome-extensions install --force /tmp/power-gpu@local.shell-extension.zip
gnome-extensions enable power-gpu@local
```

Ou copier les fichiers dans
`~/.local/share/gnome-shell/extensions/power-gpu@local/`, puis :

```bash
glib-compile-schemas schemas/
mkdir -p locale/fr/LC_MESSAGES
msgfmt -o locale/fr/LC_MESSAGES/power-gpu.mo po/fr.po
```

Se reconnecter à la session GNOME pour charger l'extension.

## Fonctionnalités

- Barre du haut : icône GPU colorée selon le mode et l'activité du dGPU,
  icône profil d'alimentation (couleurs, molette, position, comportement
  natif GNOME).
- Menu déroulant GPU : modes, profils d'alimentation, paramètres.
- Quick Settings : tuile GPU Mode et tuile Power Mode native.
- Préférences : GPU, Smart Policies (GPU), Profil d'alimentation, Daemon.
- 12 styles d'icônes GPU au choix.

## Dépannage

```bash
journalctl -b _COMM=gnome-shell | grep -iE 'power-gpu|JS ERROR'
systemctl status cardwired.service
```

## Crédits

Inspiré de travaux existants sur les extensions GNOME Shell
(profil d'alimentation et tuile Cardwire) — merci à leurs auteurs.
Icônes créées pour ce projet et icônes d'origine tierce.

## Licence

GPL-3.0 — voir [LICENSE](LICENSE).
