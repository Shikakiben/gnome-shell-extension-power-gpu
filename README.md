# Power Profile & GPU Mode — GNOME Shell extension

Extension GNOME Shell **51** (testée sur GNOME 51.2 / Fedora 45, Wayland) qui
réunit dans une seule interface :

- l'**indicateur de profil d'alimentation** (Power Saver / Balanced /
  Performance) dans la barre du haut : couleurs par profil, molette pour
  changer de profil, taille réglable, positionnable (natif GNOME ou tout à
  droite) ;
- le **mode GPU Cardwire** (Integrated / Hybrid / Smart / Manual) : icône
  colorée dans la barre, tuile dans le menu système (Quick Settings), menu
  déroulant natif dans la barre (modes GPU, profils d'alimentation,
  paramètres), et réglages avancés du démon Cardwire (Smart Policies par
  application, auto-switch batterie/secteur, etc.) ;
- une **fenêtre de préférences** (libadwaita) en 4 pages : GPU, Smart
  Policies (GPU), Profil d'alimentation, Daemon ;
- une interface **anglaise par défaut, traduite en français** selon la langue
  du système (gettext, repli automatique sur l'anglais) ;
- un jeu d'**icônes symboliques** variées (ROG, puce, personnages, style
  dessin animé, etc.) sélectionnables dans les préférences.

> Cette extension ne modifie aucune extension tierce. Elle remplace
> l'ancienne extension `power-profile@fthx` et le tray `appindicator`
> éventuel pour ces fonctions : désactivez-les si vous les aviez.

---

## ⚠️ Besoins — Cardwire est obligatoire

Le mode GPU (la majeure partie de l'extension) **ne fonctionne pas sans
[Cardwire](https://github.com/OpenGamingCollective/cardwire)**.

### 1. Cardwire + démon `cardwired` (obligatoire pour le mode GPU)

- **Cardwire** est un gestionnaire de GPU pour Linux basé sur **eBPF LSM** :
  il bloque ou autorise l'accès des applications au GPU dédié (dGPU) au niveau
  des appels système. Il fournit aussi le shim D-Bus `switcheroo-control`
  attendu par `gnome-shell`.
- **Le démon `cardwired.service` doit être installé et actif** :
  ```bash
  systemctl status cardwired.service
  # ou
  sudo systemctl enable --now cardwired.service
  ```
- L'extension dialogue avec lui **uniquement par D-Bus** (bus système) :
  - bus `org.opengamingcollective.cardwire`
  - chemin `/org/opengamingcollective/cardwire`
  - interfaces `org.opengamingcollective.cardwire.Mode`,
    `...Gpu`, `...Config`, `...SmartPolicy`
  - aucun `sudo`/`pkexec`, aucun appel à `cardwire` en ligne de commande.
- **Prérequis système de Cardwire** (voir sa documentation) :
  - **Wayland uniquement** (X11 non supporté) ;
  - noyau avec **eBPF LSM** activé (`CONFIG_BPF_LSM=y`, `bpf` dans
    `/sys/kernel/security/lsm`) ;
  - un GPU discret géré (ex. NVIDIA sur portable ASUS ROG / dual-GPU).
- **Installation de Cardwire** : voir
  <https://opengamingcollective.github.io/cardwire> (dépôt `terra` sur
  Fedora : `sudo dnf install --allowerasing cardwire`). Le paquet
  `cardwire-gui` est **optionnel** (l'extension ne l'utilise pas).
- Modes disponibles selon la machine : `Integrated`, `Hybrid`, `Smart`
  (portable) ; `Hybrid`, `Manual` (desktop). L'extension lit la liste
  `AvailableModes` du démon et n'affiche que les modes supportés.
- **`asusctl`, `asusd`, `rog-control-center` ne sont PAS nécessaires** au
  fonctionnement de l'extension (Cardwire et `tuned-ppd` suffisent).
  Attention : si vous n'installez pas `asusctl`, la limite de charge batterie
  (ex. 80 %) et les réglages Aura clavier gérés par `asusd` ne sont plus
  appliqués au démarrage.

### 2. Profils d'alimentation (Power Profile) — service PPD

- L'extension réutilise le **sélecteur natif de GNOME**
  (`org.freedesktop.UPower.PowerProfiles`) : rien à installer de plus.
- Sur Fedora, il est fourni par **`tuned` + `tuned-ppd`** (ou
  `power-profiles-daemon`). Vérifier :
  ```bash
  systemctl is-active tuned-ppd.service   # ou power-profiles-daemon.service
  gdbus call --system --dest org.freedesktop.UPower.PowerProfiles \
    --object-path /org/freedesktop/UPower/PowerProfiles \
    --method org.freedesktop.DBus.Properties.Get \
    org.freedesktop.UPower.PowerProfiles ActiveProfile
  ```
- Si vous utilisez `asusd` (asusctl) en même temps que `tuned-ppd` et que le
  profil « Performances » revient tout seul sur « Équilibré », appliquer le
  réglage « tuned-ppd unidirectionnel » :
  ```bash
  sudo sed -i 's/^sysfs_acpi_monitor=true/sysfs_acpi_monitor=false/' /etc/tuned/ppd.conf
  sudo systemctl restart tuned-ppd.service
  ```
  (inutile si `asusd` n'est pas installé).

### 3. Système

- **GNOME Shell 51** (`metadata.json` déclare `"shell-version": ["51"]` ;
  l'extension utilise des API GNOME 51 : `setHeader(Gio.Icon, …)`,
  `Adw.PreferencesWindow.set_visible_page()`, etc.).
- **Wayland** (requis par Cardwire).
- `glib-compile-schemas`, `msgfmt` (gettext) uniquement pour reconstruire /
  repaqueter.

---

## Installation

### Option A — paquet zip

```bash
# construire le paquet depuis les sources
gnome-extensions pack --force \
  --schema=schemas/org.gnome.shell.extensions.power-gpu.gschema.xml \
  --extra-source=icons --extra-source=tray.js \
  --podir=po --gettext-domain=power-gpu \
  -o /tmp .

# installer et activer
gnome-extensions install --force /tmp/power-gpu@local.shell-extension.zip
# se reconnecter (ou redémarrer GNOME Shell), puis :
gnome-extensions enable power-gpu@local
```

### Option B — copie manuelle

Copier le contenu du dépôt (sans `README.md` ni `.git`) dans :

```
~/.local/share/gnome-shell/extensions/power-gpu@local/
```

puis compiler le schéma et recharger la session :

```bash
cd ~/.local/share/gnome-shell/extensions/power-gpu@local
glib-compile-schemas schemas/
mkdir -p locale/fr/LC_MESSAGES
msgfmt -o locale/fr/LC_MESSAGES/power-gpu.mo po/fr.po   # optionnel (déjà compilé dans le zip)
```

Se **reconnecter** à la session GNOME (ou `gnome-extensions disable
power-gpu@local && gnome-extensions enable power-gpu@local`) pour que le
schéma et le code soient rechargés.

---

## Fonctionnalités

### Barre du haut

- **Icône GPU** : style et couleur selon le mode (`Integrated`, `Hybrid`,
  `Smart`, `Manual`) et l'activité du dGPU (D0 = actif, D3Cold = au repos,
  lus via le signal D-Bus `PowerStateChanged`). Taille réglable.
- **Bouton menu GPU** (icône à menu dans la barre) : modes GPU, profils
  d'alimentation, « Paramètres de l'extension… » ; icônes devant les
  libellés, coche sur l'élément actif.
- **Icône power profile** : couleurs (vert Économiseur, rouge Performances,
  couleur du thème en Équilibré), molette pour changer de profil, taille
  réglable ; **position** au choix : `Natif GNOME (avant la batterie)` ou
  `Tout à droite (après la batterie)` ; option **Comportement natif GNOME**
  (GNOME gère visibilité — masquée en Équilibré —, couleur et taille).

### Menu système (Quick Settings)

- **Tuile GPU Mode** (notre tuile) : clic = bascule Intégré/Hybride, menu =
  liste des modes, « Paramètres de l'extension… ».
- **Tuile Power Mode** native conservée, avec une entrée « Paramètres de
  l'extension… » ajoutée à son menu.

### Préférences

- **GPU** : affichage (menu, icône directe, tuile), style d'icône (12 styles :
  ROG, ROG CC, puce, GPU cartoon souriant/endormi, anime, robot, badge hex,
  étoiles, texte, bunny, baby totoro), taille, couleurs par mode, lien vers
  Smart Policies.
- **Smart Policies (GPU)** : politiques par application (Allowed/Blocked)
  lues/écrites via D-Bus (`SmartPolicy`), recherche, rafraîchissement.
- **Profil d'alimentation** : afficher/masquer l'icône, position, comportement
  natif, couleurs, tuile Quick Settings, taille.
- **Daemon** : état de la connexion à `cardwired`, réglages `Config`
  (auto-apply, auto-switch batterie/secteur + mode secteur, blocage Nvidia
  expérimental, auto-switch écran externe).

### Langues

- Chaînes en anglais dans le code (msgids gettext) ; `po/fr.po` fournit le
  français ; toute autre langue retombe sur l'anglais. Le domaine gettext
  (`power-gpu`) est déclaré dans `metadata.json`.

---

## Dépannage

```bash
# état de l'extension et erreurs JS
journalctl -b _COMM=gnome-shell | grep -iE 'power-gpu|JS ERROR'

# état du démon Cardwire
systemctl status cardwired.service
cardwire get

# schéma GSettings de l'extension
gsettings --schemadir ~/.local/share/gnome-shell/extensions/power-gpu@local/schemas \
  list-keys org.gnome.shell.extensions.power-gpu
```

- **Icônes symboliques** : GNOME recolore les SVG symboliques en forçant
  `fill` sur `rect, path, ellipse, circle, polygon` (jamais `stroke`) ; les
  icônes de ce dépôt sont donc en géométrie entièrement remplie.
- Le mode GPU n'apparaît pas / « Démon arrêté » : `cardwired.service` n'est
  pas actif ou Cardwire n'est pas installé.

---

## Crédits

Ce projet est une combinaison et une extension de travaux existants :

- **[fthx/power-profile](https://github.com/fthx/power-profile)** (auteur
  `@fthx`, avec l'aide de `@fmuellner`) — indicateur de profil
  d'alimentation GNOME Shell : base de la partie profil d'alimentation
  (molette, réutilisation de l'indicateur natif, correctif GNOME 51).
  Licence **GPL-3.0**.
- **[chrispouliot/cardwire-toggle](https://github.com/chrispouliot/cardwire-toggle)**
  — tuile Quick Settings Cardwire et page de préférences du démon : base de
  la partie mode GPU et des réglages Cardwire (`Mode`, `Gpu`, `Config`,
  `SmartPolicy`). Licence **GPL-2.0**.
- **[OpenGamingCollective/cardwire](https://github.com/OpenGamingCollective/cardwire)**
  (créateur et mainteneur principal : `@luytan`) — le gestionnaire de GPU
  eBPF et son démon `cardwired` sans lequel cette extension n'a pas d'objet.
  Licence **GPL-3.0**.
- **GNOME Shell** (`js/ui/quickSettings.js`, `js/ui/status/powerProfiles.js`,
  `src/st/st-icon-theme.c`) — API et comportement de référence.
- **Icônes** : les 4 icônes de modes Cardwire (`cardwire-*-symbolic.svg`)
  proviennent de `chrispouliot/cardwire-toggle` ; les icônes
  `gpu-cartoon`, `gpu-cartoon-sleep`, `gpu-anime`, `gpu-robot`, `gpu-badge`,
  `gpu-star`, `gpu-text` ont été créées pour ce projet (géométrie remplie
  compatible avec le recoloriage GNOME). Les icônes `rog`, `rogcc`, `chip`,
  `bunny` et `baby-totoro` étaient déjà présentes dans le projet avant la
  réécriture des icônes ; leur origine exacte n'est pas documentée ici
  (thématique ROG / cliparts).

## Licence

**GPL-3.0** — voir [LICENSE](LICENSE).

Note de compatibilité : la partie issue de `cardwire-toggle` est publiée
sous GPL-2.0 ; GPL-2.0 est compatible avec GPL-3.0 lorsque l'œuvre
combinée est distribuée sous GPL-3.0 (l'auteur original n'a pas précisé
« only »). En cas de doute, contactez les auteurs amont.
