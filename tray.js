/* tray.js — Native GNOME Shell panel button + menu for the GPU indicator
 *
 * Copyright (C) 2026 Shikakiben and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * The tray is a regular PanelMenu.Button added to the top bar, with a native
 * PopupMenu built from PopupImageMenuItem entries (same widgets as the
 * Quick Settings tiles):
 * - icons are placed BEFORE labels (icon child added first, label next);
 * - the selected GPU mode and power profile use PopupMenu.Ornament.CHECK
 *   (check mark) and the other entries use NONE;
 * - the panel icon is our own St.Icon, so its size follows our "icon-size"
 *   GSettings key and never touches org.gnome.shell.extensions.appindicator
 *   icon-size (other tray icons are left untouched);
 * - the button is placed in the same box and right after the first
 *   AppIndicator icon (like the vscodium-tray extension), keeps compact
 *   padding when AppIndicator's compact-mode-enabled is on, and follows its
 *   tray-pos (left/center/right) setting, so it sits inside the AppIndicator
 *   group without exporting StatusNotifierItem/DBusMenu or modifying any
 *   third-party extension.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const ROLE = 'power-gpu-tray';

export class GpuTray {
    /* options: {
     *   title: string,            // accessible name of the panel button
     *   iconPath: string,         // path to the symbolic SVG
     *   color: string,            // initial icon color (default #ffffff)
     *   iconSize: number,         // initial icon size (default 20)
     *   onMode: (modeId) => void,
     *   onProfile: (profileId) => void,
     *   onSettings: () => void,
     *   getModes: () => [{id, label, iconFile?, iconName?}],
     *   getProfiles: () => [{id, label, iconFile?, iconName?}],
     * }
     */
    constructor(options) {
        this._options = options;
        this._iconPath = options.iconPath ?? null;
        this._color = options.color ?? '#ffffff';
        this._iconSize = options.iconSize ?? 20;
        this._mode = null;
        this._profile = null;
        this._button = null;
        this._box = null;
        this._icon = null;
        this._menu = null;
        this._modeItems = new Map();
        this._profileItems = new Map();
        this._appIndicatorSettings = null;
        this._appIndicatorSettingsIds = [];
        this._placing = false;
        this._trayBox = null;
        this._trayBoxChildId = 0;
    }

    enable() {
        if (this._button)
            return;

        this._button = new PanelMenu.Button(0.5, this._options.title ?? 'GPU Mode', false);

        this._box = new St.BoxLayout({ style_class: 'panel-status-indicators-box' });
        this._button.add_child(this._box);
        this._icon = new St.Icon({ style_class: 'system-status-icon' });
        this._box.add_child(this._icon);

        this._menu = this._button.menu;
        this._buildMenu();
        this._applyIcon();
        this._applyOrnaments();

        Main.panel.addToStatusArea(ROLE, this._button, 1, 'center');

        /* Même boîte que les icônes AppIndicator (tray-pos = 'center'). */
        this._appIndicatorSettings = this._getAppIndicatorSettings();
        this._appIndicatorSettingsIds = [];
        this._placing = false;
        this._trayBox = null;
        this._trayBoxChildId = 0;
        if (this._appIndicatorSettings) {
            this._appIndicatorSettingsIds = [
                this._appIndicatorSettings.connect('changed::compact-mode-enabled',
                    () => this._applyPanelStyle()),
                this._appIndicatorSettings.connect('changed::tray-pos',
                    () => this._placeInTrayBox()),
            ];
        }
        this._applyPanelStyle();
        this._placeInTrayBox();
    }

    _getAppIndicatorSettings() {
        try {
            const source = Gio.SettingsSchemaSource.get_default();
            if (!source || !source.lookup('org.gnome.shell.extensions.appindicator', true))
                return null;
            return new Gio.Settings({ schema_id: 'org.gnome.shell.extensions.appindicator' });
        } catch (_e) {
            return null;
        }
    }

    /* Reprend le style compact de l'extension AppIndicator
     * (IndicatorBaseStatusIcon.DEFAULT_STYLE = '-natural-hpadding: 10px'). */
    _applyPanelStyle() {
        if (!this._button)
            return;
        const compact = this._appIndicatorSettings?.get_boolean('compact-mode-enabled') ?? false;
        this._button.style = compact ? '-natural-hpadding: 10px;' : '';
    }

    _isAppIndicatorContainer(container) {
        for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
            if (role.startsWith('appindicator-') && indicator?.container === container)
                return true;
        }
        return false;
    }

    _appIndicatorBox() {
        const pos = this._appIndicatorSettings?.get_string('tray-pos') ?? 'center';
        if (pos === 'left')
            return Main.panel._leftBox;
        if (pos === 'right')
            return Main.panel._rightBox;
        return Main.panel._centerBox;
    }

    /* Place le bouton dans la même boîte que les icônes AppIndicator et juste
     * après la première d'entre elles (sinon après dateMenu / en tête), pour
     * qu'il fasse partie du même groupe et le reste quand des icônes
     * AppIndicator apparaissent ou quand tray-pos change. */
    _placeInTrayBox() {
        if (!this._button || !this._button.container || this._placing)
            return;
        const box = this._appIndicatorBox();
        if (!box)
            return;

        if (this._trayBox !== box) {
            if (this._trayBox && this._trayBoxChildId) {
                try {
                    this._trayBox.disconnect(this._trayBoxChildId);
                } catch (_e) {
                    // ignore
                }
            }
            this._trayBox = box;
            this._trayBoxChildId = box.connect('child-added', (_box, child) => {
                if (child === this._button?.container || this._placing)
                    return;
                /* Ne réagir qu'aux icônes AppIndicator : les autres extensions
                 * (ex. vscodium-tray) se replacent elles-mêmes après la
                 * première ; réagir à leurs boutons provoquerait une boucle
                 * de repositionnement entre extensions. */
                if (!this._isAppIndicatorContainer(child))
                    return;
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._placeInTrayBox();
                    return GLib.SOURCE_REMOVE;
                });
            });
        }

        const container = this._button.container;
        this._placing = true;
        try {
            const parent = container.get_parent();
            if (parent)
                parent.remove_child(container);

            const children = box.get_children();
            let firstAppIndicatorIdx = -1;
            for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
                if (!role.startsWith('appindicator-'))
                    continue;
                const c = indicator?.container;
                if (!c || c.get_parent() !== box)
                    continue;
                const idx = children.indexOf(c);
                if (idx >= 0 && (firstAppIndicatorIdx < 0 || idx < firstAppIndicatorIdx))
                    firstAppIndicatorIdx = idx;
            }
            let index = firstAppIndicatorIdx >= 0 ? firstAppIndicatorIdx + 1 : 1;
            index = Math.min(index, box.get_n_children());
            box.insert_child_at_index(container, index);
        } finally {
            this._placing = false;
        }
    }

    _buildMenu() {
        const menu = this._menu;
        menu.removeAll();
        this._modeItems.clear();
        this._profileItems.clear();

        for (const m of this._options.getModes?.() ?? []) {
            const icon = m.iconFile
                ? Gio.FileIcon.new(Gio.File.new_for_path(m.iconFile))
                : m.iconName ?? 'image-missing-symbolic';
            const item = new PopupMenu.PopupImageMenuItem(m.label, icon);
            item.connect('activate', () => {
                this._menu?.close();
                this._options.onMode?.(m.id);
            });
            menu.addMenuItem(item);
            this._modeItems.set(m.id, item);
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        for (const p of this._options.getProfiles?.() ?? []) {
            const icon = p.iconFile
                ? Gio.FileIcon.new(Gio.File.new_for_path(p.iconFile))
                : p.iconName ?? 'image-missing-symbolic';
            const item = new PopupMenu.PopupImageMenuItem(p.label, icon);
            item.connect('activate', () => {
                this._menu?.close();
                this._options.onProfile?.(p.id);
            });
            menu.addMenuItem(item);
            this._profileItems.set(p.id, item);
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const settingsItem = new PopupMenu.PopupImageMenuItem(
            this._options.settingsLabel ?? 'Extension Settings…', 'emblem-system-symbolic');
        settingsItem.connect('activate', () => {
            this._menu?.close();
            this._options.onSettings?.();
        });
        menu.addMenuItem(settingsItem);
    }

    _applyIcon() {
        if (!this._icon)
            return;
        if (this._iconPath) {
            const gicon = Gio.FileIcon.new(Gio.File.new_for_path(this._iconPath));
            this._icon.gicon = gicon;
        }
        this._icon.icon_size = this._iconSize > 0 ? this._iconSize : -1;
        /* padding/margin 0 : même espacement compact que les icônes AppIndicator. */
        const style = ['padding: 0;', 'margin: 0;'];
        if (this._color)
            style.push(`color: ${this._color};`);
        this._icon.style = style.join(' ');
    }

    _applyOrnaments() {
        for (const [id, item] of this._modeItems) {
            item.setOrnament(id === this._mode
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }
        for (const [id, item] of this._profileItems) {
            item.setOrnament(id === this._profile
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }
    }

    /* Update state: modeId ('integrated'|'hybrid'|'smart'|'manual'|null),
     * profile ('power-saver'|'balanced'|'performance'|null),
     * dgpuActive (bool, unused here), color (string), iconPath (optional),
     * iconSize (number). All fields are optional. */
    update({ mode, profile, dgpuActive, color, iconPath, iconSize }) {
        let iconChanged = false;
        let menuChanged = false;

        if (mode !== undefined && mode !== this._mode) {
            this._mode = mode;
            menuChanged = true;
        }
        if (profile !== undefined && profile !== this._profile) {
            this._profile = profile;
            menuChanged = true;
        }
        if (dgpuActive !== undefined)
            this._dgpuActive = dgpuActive;
        if (color !== undefined && color !== this._color) {
            this._color = color;
            iconChanged = true;
        }
        if (iconPath !== undefined && iconPath !== this._iconPath) {
            this._iconPath = iconPath;
            iconChanged = true;
        }
        if (iconSize !== undefined && iconSize !== this._iconSize) {
            this._iconSize = iconSize;
            iconChanged = true;
        }

        if (iconChanged)
            this._applyIcon();
        if (menuChanged)
            this._applyOrnaments();
    }

    /* Rebuild the menu (called when the list of available profiles
     * changes). Keeps the current selection (ornaments re-applied). */
    rebuildMenu() {
        if (!this._menu)
            return;
        this._buildMenu();
        this._applyOrnaments();
    }

    /* Kept for API compatibility: re-synchronise check marks. */
    refreshMenu() {
        this._applyOrnaments();
    }

    destroy() {
        if (this._trayBox && this._trayBoxChildId) {
            try {
                this._trayBox.disconnect(this._trayBoxChildId);
            } catch (_e) {
                // ignore
            }
        }
        this._trayBox = null;
        this._trayBoxChildId = 0;

        if (this._appIndicatorSettingsIds) {
            for (const id of this._appIndicatorSettingsIds) {
                try {
                    this._appIndicatorSettings?.disconnect(id);
                } catch (_e) {
                    // ignore
                }
            }
            this._appIndicatorSettingsIds = [];
        }
        this._appIndicatorSettings = null;

        if (this._button) {
            this._button.destroy();
            this._button = null;
        }
        this._box = null;
        this._icon = null;
        this._menu = null;
        this._modeItems.clear();
        this._profileItems.clear();
    }
}
