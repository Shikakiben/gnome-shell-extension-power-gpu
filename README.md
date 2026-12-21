# Power Profile & GPU Mode — GNOME Shell extension

Extension GNOME Shell 51 (Wayland) : indicateur de profil d'alimentation
et mode GPU Cardwire dans la barre du haut, menu natif, tuiles Quick
Settings et préférences (Adwaita). Interface anglaise, traduite en
français selon la langue du système.

## Besoins

- **[Cardwire](https://github.com/OpenGamingCollective/cardwire)** installé,
  avec le démon `cardwired.service` actif (l'extension communique avec lui
  par D-Bus). Wayland et eBPF LSM requis par Cardwire.
- **Profils d'alimentation** : service `org.freedesktop.UPower.PowerProfiles`
  (tuned-ppd ou power-profiles-daemon).
- **GNOME Shell 51**.

## Installation

### Option 1 — zip de la release

Télécharger le zip depuis la dernière
[release](https://github.com/Shikakiben/gnome-shell-extension-power-gpu/releases),
puis :

```bash
gnome-extensions install --force power-gpu@shikakiben.github.io.shell-extension.zip
# se reconnecter, puis :
gnome-extensions enable power-gpu@shikakiben.github.io
```

### Option 2 — git clone

```bash
git clone https://github.com/Shikakiben/gnome-shell-extension-power-gpu.git /tmp/power-gpu
cd /tmp/power-gpu
gnome-extensions pack --force \
  --schema=schemas/org.gnome.shell.extensions.power-gpu.gschema.xml \
  --extra-source=icons --extra-source=tray.js \
  --podir=po --gettext-domain=power-gpu -o /tmp .
gnome-extensions install --force /tmp/power-gpu@shikakiben.github.io.shell-extension.zip
# se reconnecter, puis :
gnome-extensions enable power-gpu@shikakiben.github.io
```

## Fonctionnalités

- Barre du haut : icône GPU colorée selon le mode et l'activité du dGPU,
  icône profil d'alimentation (couleurs, molette, position, comportement
  natif GNOME).
- Menu déroulant GPU : modes, profils d'alimentation, paramètres.
- Quick Settings : tuile GPU Mode et tuile Power Mode native.
- Préférences : GPU, Smart Policies (GPU), Profil d'alimentation, Daemon.
- 12 styles d'icônes GPU au choix.

## Crédits

Inspiré de travaux existants sur les extensions GNOME Shell :

- [fthx/power-profile](https://github.com/fthx/power-profile) (indicateur de
  profil d'alimentation) ;
- [chrispouliot/cardwire-toggle](https://github.com/chrispouliot/cardwire-toggle)
  (tuile et préférences Cardwire).

Merci à leurs auteurs. Icônes créées pour ce projet et icônes d'origine
tierce.

## Licence

GPL-3.0 — voir [LICENSE](LICENSE).
