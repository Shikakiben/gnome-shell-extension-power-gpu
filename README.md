# Power Profile & GPU Mode — GNOME Shell extension

**English** | [Français](#francais)

<a id="english"></a>
## English

GNOME Shell 51 (Wayland) extension: power profile indicator and Cardwire
GPU mode in the top bar, native dropdown menu, Quick Settings tiles and
Adwaita preferences. English interface, translated into French according to
the system language.

### Screenshots

[![Slideshow: preferences, GPU menu, Quick Settings](screenshots/slideshow.gif)](screenshots/slideshow.gif)

<table>
  <tr>
    <th>Preferences</th>
    <th>GPU menu</th>
    <th>Quick Settings</th>
  </tr>
  <tr>
    <td><a href="screenshots/preferences.png"><img src="screenshots/preferences.png" alt="Preferences" width="320" height="290"></a></td>
    <td><a href="screenshots/gpu-menu.png"><img src="screenshots/gpu-menu.png" alt="GPU menu" width="448" height="198"></a></td>
    <td><a href="screenshots/quick-settings.png"><img src="screenshots/quick-settings.png" alt="Quick Settings" width="237" height="384"></a></td>
  </tr>
</table>

### Requirements

- **[Cardwire](https://github.com/OpenGamingCollective/cardwire)** installed
  with the `cardwired.service` daemon running (the extension talks to it
  over D-Bus). Wayland and eBPF LSM required by Cardwire.
- **Power profiles**: `org.freedesktop.UPower.PowerProfiles` service
  (tuned-ppd or power-profiles-daemon).
- **GNOME Shell 51**.

### Installation

#### Option 1 — release zip

Download the zip from the latest
[release](https://github.com/Shikakiben/gnome-shell-extension-power-gpu/releases),
then:

```bash
gnome-extensions install --force power-gpu@shikakiben.github.io.shell-extension.zip
# log out and back in, then:
gnome-extensions enable power-gpu@shikakiben.github.io
```

#### Option 2 — git clone

```bash
git clone https://github.com/Shikakiben/gnome-shell-extension-power-gpu.git /tmp/power-gpu
cd /tmp/power-gpu
gnome-extensions pack --force \
  --schema=schemas/org.gnome.shell.extensions.power-gpu.gschema.xml \
  --extra-source=icons --extra-source=tray.js \
  --podir=po --gettext-domain=power-gpu -o /tmp .
gnome-extensions install --force /tmp/power-gpu@shikakiben.github.io.shell-extension.zip
# log out and back in, then:
gnome-extensions enable power-gpu@shikakiben.github.io
```

### Features

- Top bar: GPU icon colored according to mode and dGPU activity, power
  profile icon (colors, scroll, position, native GNOME behavior).
- GPU dropdown menu: modes, power profiles, settings.
- Quick Settings: GPU Mode tile and native Power Mode tile.
- Preferences: GPU, Smart Policies (GPU), Power Profile, Daemon.
- 12 GPU icon styles to choose from.

### Credits

Inspired by existing GNOME Shell extensions:

- [fthx/power-profile](https://github.com/fthx/power-profile) (power profile
  indicator);
- [chrispouliot/cardwire-toggle](https://github.com/chrispouliot/cardwire-toggle)
  (Cardwire toggle and preferences).

Thanks to their authors. Icons created for this project and third-party
icons.

### License

GPL-3.0 — see [LICENSE](LICENSE).

---

<a id="francais"></a>
## Français

[English](#english)

Extension GNOME Shell 51 (Wayland) : indicateur de profil d'alimentation
et mode GPU Cardwire dans la barre du haut, menu natif, tuiles Quick
Settings et préférences (Adwaita). Interface anglaise, traduite en
français selon la langue du système.

### Captures d'écran

[![Diaporama : préférences, menu GPU, Quick Settings](screenshots/slideshow.gif)](screenshots/slideshow.gif)

<table>
  <tr>
    <th>Préférences</th>
    <th>Menu GPU</th>
    <th>Quick Settings</th>
  </tr>
  <tr>
    <td><a href="screenshots/preferences.png"><img src="screenshots/preferences.png" alt="Préférences" width="320" height="290"></a></td>
    <td><a href="screenshots/gpu-menu.png"><img src="screenshots/gpu-menu.png" alt="Menu GPU" width="448" height="198"></a></td>
    <td><a href="screenshots/quick-settings.png"><img src="screenshots/quick-settings.png" alt="Quick Settings" width="237" height="384"></a></td>
  </tr>
</table>

### Besoins

- **[Cardwire](https://github.com/OpenGamingCollective/cardwire)** installé,
  avec le démon `cardwired.service` actif (l'extension communique avec lui
  par D-Bus). Wayland et eBPF LSM requis par Cardwire.
- **Profils d'alimentation** : service `org.freedesktop.UPower.PowerProfiles`
  (tuned-ppd ou power-profiles-daemon).
- **GNOME Shell 51**.

### Installation

#### Option 1 — zip de la release

Télécharger le zip depuis la dernière
[release](https://github.com/Shikakiben/gnome-shell-extension-power-gpu/releases),
puis :

```bash
gnome-extensions install --force power-gpu@shikakiben.github.io.shell-extension.zip
# se reconnecter, puis :
gnome-extensions enable power-gpu@shikakiben.github.io
```

#### Option 2 — git clone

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

### Fonctionnalités

- Barre du haut : icône GPU colorée selon le mode et l'activité du dGPU,
  icône profil d'alimentation (couleurs, molette, position, comportement
  natif GNOME).
- Menu déroulant GPU : modes, profils d'alimentation, paramètres.
- Quick Settings : tuile GPU Mode et tuile Power Mode native.
- Préférences : GPU, Smart Policies (GPU), Profil d'alimentation, Daemon.
- 12 styles d'icônes GPU au choix.

### Crédits

Inspiré de travaux existants sur les extensions GNOME Shell :

- [fthx/power-profile](https://github.com/fthx/power-profile) (indicateur de
  profil d'alimentation) ;
- [chrispouliot/cardwire-toggle](https://github.com/chrispouliot/cardwire-toggle)
  (tuile et préférences Cardwire).

Merci à leurs auteurs. Icônes créées pour ce projet et icônes d'origine
tierce.

### Licence

GPL-3.0 — voir [LICENSE](LICENSE).
