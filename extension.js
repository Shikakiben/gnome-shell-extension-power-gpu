/* Combined GNOME Shell extension — Power Profile + Cardwire GPU Mode
 *
 * Copyright (C) 2026 Shikakiben and contributors
 *
 * Based on:
 *  - power-profile@fthx by @fthx (with @fmuellner), GPL-3.0
 *  - cardwire-toggle@chrispouliot.github.io by chrispouliot, GPL-2.0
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
 * 1. Power profile indicator (based on fthx/power-profile, patched for
 *    GNOME 51: reuse native indicator, always visible, far right, scroll,
 *    colors: power-saver green, performance red, balanced default).
 * 2. Cardwire GPU mode Quick Settings toggle (from chrispouliot/cardwire-toggle)
 *    and a panel icon whose color follows the current GPU mode and the
 *    activity of the discrete GPU:
 *
 *    mode integrated -> fixed color (default light green)
 *    mode hybrid     -> color "hybrid-idle" (default blue) when dGPU idle,
 *                       "hybrid-active" (default red) when dGPU active
 *    mode smart      -> color "smart-idle" (default darker green) when dGPU idle,
 *                       "smart-active" (default red) when dGPU active
 *    mode manual     -> fixed color (default purple)
 *
 *    dGPU activity is read from cardwired D-Bus (same signal source as the
 *    cardwire-gui): for each GPU path /org/opengamingcollective/cardwire/Gpu/<id>,
 *    method PowerState returns D0/D1/D2/D3Hot/D3Cold (file
 *    /sys/bus/pci/devices/<pci>/power_state) and signal PowerStateChanged is
 *    emitted on change. D0 = active (NVIDIA in use), D3Cold/D3Hot = idle.
 *    The dGPU is identified via GetDevice (discrete/nvidia fields).
 *
 * Settings (GSettings schema org.gnome.shell.extensions.power-gpu):
 *   icon-style, color-integrated, color-smart-idle, color-smart-active,
 *   color-hybrid-idle, color-hybrid-active, color-manual, power-icon-*,
 *   power-colors-enabled, power-native-behavior, qs-*-enabled, tray-enabled.
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import { QuickMenuToggle, SystemIndicator } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { GpuTray } from './tray.js';

/* ------------------------------------------------------------------ */
/* Power profile                                                       */
/* ------------------------------------------------------------------ */

const POLL_INTERVAL_MS = 50;

const PROFILE_COLORS = {
    'power-profile-power-saver-symbolic': '#33d17a',
    'power-profile-performance-symbolic': '#f66151',
};

/* ------------------------------------------------------------------ */
/* Cardwire GPU mode                                                   */
/* ------------------------------------------------------------------ */

const BUS_NAME = 'org.opengamingcollective.cardwire';
const OBJECT_PATH = '/org/opengamingcollective/cardwire';
const INTERFACE = 'org.opengamingcollective.cardwire.Mode';
const GPU_PATH_PREFIX = `${OBJECT_PATH}/Gpu/`;
const GPU_INTERFACE = 'org.opengamingcollective.cardwire.Gpu';
const OBJECT_MANAGER = 'org.freedesktop.DBus.ObjectManager';

const MODE_INTEGRATED = 0;
const MODE_HYBRID = 1;
const MODE_MANUAL = 2;
const MODE_SMART = 3;

const MODE_ID_BY_INT = {
    [MODE_INTEGRATED]: 'integrated',
    [MODE_HYBRID]: 'hybrid',
    [MODE_MANUAL]: 'manual',
    [MODE_SMART]: 'smart',
};

const MODE_INT_BY_ID = {
    integrated: MODE_INTEGRATED,
    hybrid: MODE_HYBRID,
    manual: MODE_MANUAL,
    smart: MODE_SMART,
};

/* Default colors (overridable in Settings) */
const DEFAULT_COLORS = {
    integrated: '#8ff0a4',
    'smart-idle': '#26a269',
    'smart-active': '#e01b24',
    'hybrid-idle': '#3584e4',
    'hybrid-active': '#e01b24',
    manual: '#c061cb',
};

/* Active power states of the discrete GPU (D0 = fully on) */
const ACTIVE_POWER_STATES = new Set(['D0', 'D1', 'D2']);

function getModes() {
    return [
        { id: 'integrated', label: _('Integrated'), icon: 'cardwire-integrated-symbolic' },
        { id: 'hybrid', label: _('Hybrid'), icon: 'cardwire-hybrid-symbolic' },
        { id: 'smart', label: _('Smart'), icon: 'cardwire-smart-symbolic' },
        { id: 'manual', label: _('Manual'), icon: 'cardwire-manual-symbolic' },
    ];
}

/* Stock theme icon names used for the power profile entries of the tray menu
 * (resolved by St from the icon theme). */
const PROFILE_TRAY_ICONS = {
    'power-saver': 'power-profile-power-saver-symbolic',
    balanced: 'power-profile-balanced-symbolic',
    performance: 'power-profile-performance-symbolic',
};

function iconFilePath(extensionPath, iconBaseName) {
    return GLib.build_filenamev([extensionPath, 'icons', `${iconBaseName}.svg`]);
}

function makeCustomIcon(extensionPath, iconBaseName) {
    return Gio.FileIcon.new(Gio.File.new_for_path(iconFilePath(extensionPath, iconBaseName)));
}

/* ------------------------------------------------------------------ */
/* Cardwire GPU mode toggle (Quick Settings)                           */
/* ------------------------------------------------------------------ */

const CardwireToggle = GObject.registerClass(
class CardwireToggle extends QuickMenuToggle {
    _init(extensionPath, extensionObject, onModeChanged) {
        super._init({
            title: _('GPU Mode'),
            iconName: 'preferences-system-symbolic',
            toggleMode: false,
        });

        this._extensionPath = extensionPath;
        this._extensionObject = extensionObject;
        this._onModeChanged = onModeChanged ?? (() => {});
        this._currentMode = null;
        this._proxy = null;
        this._ownerChangedId = 0;
        this._propsChangedId = 0;
        this._inFlight = false;
        this._modeItems = new Map();
        this._availableModes = new Set();

        this._modeIcons = new Map();
        for (const m of getModes()) {
            if (m.icon)
                this._modeIcons.set(m.id, makeCustomIcon(extensionPath, m.icon));
            else if (m.stockIcon)
                this._modeIcons.set(m.id, new Gio.ThemedIcon({ name: m.stockIcon }));
        }

        this.menu.setHeader('video-display-symbolic', _('GPU Mode'));

        for (const m of getModes()) {
            const gicon = this._modeIcons.get(m.id);
            const item = new PopupMenu.PopupImageMenuItem(m.label, gicon);
            item.connect('activate', () => {
                this.menu.close();
                this._setMode(m.id);
            });
            this.menu.addMenuItem(item);
            this._modeItems.set(m.id, item);
            item.visible = false;
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const settingsItem = new PopupMenu.PopupImageMenuItem(
            _('Extension Settings…'), 'emblem-system-symbolic');
        settingsItem.connect('activate', () => {
            this.menu.close();
            Main.panel.statusArea.quickSettings.menu.close();
            this._extensionObject.openPreferences();
        });
        this.menu.addMenuItem(settingsItem);

        this.connect('clicked', () => {
            if (this._inFlight) return;
            const preferred = this._currentMode === 'integrated' ? 'hybrid' : 'integrated';
            const next = this._availableModes.has(preferred)
                ? preferred
                : this._availableModes.values().next().value;
            if (!next) return;
            this._setMode(next);
        });

        this._initProxy().catch(e => logError(e, 'power-gpu: initProxy failed'));
    }

    async _initProxy() {
        this._proxy = await new Promise((resolve, reject) => {
            Gio.DBusProxy.new(
                Gio.DBus.system,
                Gio.DBusProxyFlags.NONE,
                null,
                BUS_NAME, OBJECT_PATH, INTERFACE,
                null,
                (src, res) => {
                    try { resolve(Gio.DBusProxy.new_finish(res)); }
                    catch (e) { reject(e); }
                });
        });

        this._ownerChangedId = this._proxy.connect(
            'notify::g-name-owner', () => this._onOwnerChanged());

        this._propsChangedId = this._proxy.connect(
            'g-properties-changed', (proxy, changed, _invalidated) => {
                const v = changed.lookup_value('Mode', null);
                if (v) this._applyModeFromInt(v.unpack());
            });

        this._onOwnerChanged();
    }

    _onOwnerChanged() {
        const present = this._proxy.g_name_owner !== null;
        this.visible = present;

        if (present) {
            this._refresh();
            this._refreshAvailableModes();
        } else {
            this._currentMode = null;
            this._applyAvailableModes([]);
            this.subtitle = _('Daemon not running');
            this.menu.setHeader('video-display-symbolic', _('GPU Mode'));
            this._onModeChanged(null);
        }
    }

    _refresh() {
        if (!this._proxy || this._proxy.g_name_owner === null) return;

        const cached = this._proxy.get_cached_property('Mode');
        if (cached) {
            this._applyModeFromInt(cached.unpack());
            return;
        }

        this._proxy.call(
            'org.freedesktop.DBus.Properties.Get',
            new GLib.Variant('(ss)', [INTERFACE, 'Mode']),
            Gio.DBusCallFlags.NONE, -1, null,
            (proxy, res) => {
                try {
                    const reply = proxy.call_finish(res);
                    const [variant] = reply.deep_unpack();
                    this._applyModeFromInt(variant.deep_unpack());
                } catch (e) {
                    logError(e, 'power-gpu: initial Properties.Get failed');
                }
            });
    }

    _refreshAvailableModes() {
        if (!this._proxy || this._proxy.g_name_owner === null) return;

        this._proxy.call(
            'AvailableModes', null,
            Gio.DBusCallFlags.NONE, -1, null,
            (proxy, res) => {
                try {
                    const [modeInts] = proxy.call_finish(res).deep_unpack();
                    this._applyAvailableModes(modeInts);
                } catch (e) {
                    logError(e, 'power-gpu: AvailableModes failed');
                    this._applyAvailableModes([]);
                }
            });
    }

    _setMode(modeId) {
        if (modeId === this._currentMode || this._inFlight) return;
        if (!this._availableModes.has(modeId)) return;
        const intVal = MODE_INT_BY_ID[modeId];
        if (intVal === undefined) return;

        this._inFlight = true;

        this._proxy.call(
            'org.freedesktop.DBus.Properties.Set',
            new GLib.Variant('(ssv)', [
                INTERFACE,
                'Mode',
                new GLib.Variant('u', intVal),
            ]),
            Gio.DBusCallFlags.NONE, -1, null,
            (proxy, res) => {
                this._inFlight = false;
                try {
                    proxy.call_finish(res);
                    this._applyModeFromInt(intVal);
                } catch (e) {
                    Main.notifyError(_('Cardwire'),
                        _('Failed to set mode: %s').format(e.message));
                }
            });
    }

    _applyAvailableModes(modeInts) {
        this._availableModes = new Set(
            modeInts.map(intVal => MODE_ID_BY_INT[intVal]).filter(Boolean));

        for (const [id, item] of this._modeItems)
            item.visible = this._availableModes.has(id);
    }

    _applyModeFromInt(intVal) {
        const id = MODE_ID_BY_INT[intVal];
        if (!id) {
            log(`power-gpu: unknown mode int ${intVal}`);
            return;
        }
        this._applyMode(id);
    }

    _applyMode(mode) {
        if (mode === this._currentMode) return;
        this._currentMode = mode;

        const modeLabel = getModes().find(m => m.id === mode)?.label ?? mode;
        this.subtitle = modeLabel;
        this.checked = (mode === 'hybrid' || mode === 'smart');

        const gicon = this._modeIcons.get(mode);
        if (gicon) {
            this.gicon = gicon;
            // Header of the unfolded menu: icon of the active mode next to
            // the title (same layout as the native Power Mode tile).
            this.menu.setHeader(gicon, _('GPU Mode'));
        }

        for (const [id, item] of this._modeItems) {
            item.setOrnament(id === mode
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }

        this._onModeChanged(mode);
    }

    destroy() {
        if (this._propsChangedId && this._proxy) {
            this._proxy.disconnect(this._propsChangedId);
            this._propsChangedId = 0;
        }
        if (this._ownerChangedId && this._proxy) {
            this._proxy.disconnect(this._ownerChangedId);
            this._ownerChangedId = 0;
        }
        this._proxy = null;
        this._availableModes.clear();
        super.destroy();
    }
});

const CardwireIndicator = GObject.registerClass(
class CardwireIndicator extends SystemIndicator {
    _init(extensionPath, extensionObject, onModeChanged) {
        super._init();
        this._toggle = new CardwireToggle(extensionPath, extensionObject, onModeChanged);
        this.quickSettingsItems.push(this._toggle);
    }

    get toggle() {
        return this._toggle;
    }
});

/* ------------------------------------------------------------------ */
/* GPU state monitor (dGPU power state via cardwired D-Bus)            */
/* ------------------------------------------------------------------ */

const GpuStateMonitor = GObject.registerClass({
    Signals: {
        'state-changed': {},
    },
}, class GpuStateMonitor extends GObject.Object {
    _init() {
        super._init();
        this._dGpuPaths = new Set();
        this._dGpuStates = new Map();
        this._dgpuActive = false;
        this._cancellable = new Gio.Cancellable();
        this._signalId = 0;
        this._discovering = false;
        this._ownerWatchId = 0;

        this._signalId = Gio.DBus.system.signal_subscribe(
            BUS_NAME, GPU_INTERFACE, 'PowerStateChanged', null, null,
            Gio.DBusSignalFlags.NONE,
            (conn, sender, path, iface, signal, params) => this._onPowerStateChanged(path, params));

        this._ownerWatchId = Gio.DBus.system.signal_subscribe(
            'org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', 'org.freedesktop.DBus', Gio.DBusSignalFlags.NONE,
            (conn, sender, path, iface, signal, params) => {
                const [name, _oldOwner, newOwner] = params.deep_unpack();
                if (name !== BUS_NAME)
                    return;
                if (newOwner === '') {
                    this._dGpuPaths.clear();
                    this._dGpuStates.clear();
                    this._setActive(false);
                } else {
                    this._discover();
                }
            });

        this._discover();
    }

    _call(bus, path, iface, method, replyType, callback, onError) {
        Gio.DBus.system.call(
            bus, path, iface, method, null,
            new GLib.VariantType(replyType),
            Gio.DBusCallFlags.NONE, 3000, this._cancellable,
            (conn, res) => {
                try {
                    callback(conn.call_finish(res));
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                        if (onError)
                            onError(e);
                        else
                            logError(e, `power-gpu: ${method} failed`);
                    }
                }
            });
    }

    _discover() {
        if (this._discovering) return;
        this._discovering = true;
        this._call(BUS_NAME, OBJECT_PATH, OBJECT_MANAGER, 'GetManagedObjects',
            '(a{oa{sa{sv}}})', reply => {
                this._discovering = false;
                const [objects] = reply.deep_unpack();
                const gpuPaths = Object.keys(objects).filter(p => p.startsWith(GPU_PATH_PREFIX));
                this._dGpuPaths.clear();
                this._dGpuStates.clear();
                if (gpuPaths.length === 0) {
                    this._setActive(false);
                    return;
                }
                for (const path of gpuPaths)
                    this._queryDevice(path);
            }, () => {
                this._discovering = false;
            });
    }

    _queryDevice(path) {
        this._call(BUS_NAME, path, GPU_INTERFACE, 'GetDevice', '(ssuubbbbssbs)', reply => {
            const [name, pci, render, card, def, discrete, virtualGpu, available, vendor, driver, nvidia] =
                reply.deep_unpack();
            if (!discrete && !nvidia)
                return;
            this._dGpuPaths.add(path);
            this._call(BUS_NAME, path, GPU_INTERFACE, 'PowerState', '(s)', stateReply => {
                const [state] = stateReply.deep_unpack();
                this._dGpuStates.set(path, state.trim().toUpperCase());
                this._recomputeActive();
            });
        });
    }

    _onPowerStateChanged(path, params) {
        if (!this._dGpuPaths.has(path))
            return;
        const [state] = params.deep_unpack();
        this._dGpuStates.set(path, state.trim().toUpperCase());
        this._recomputeActive();
    }

    _recomputeActive() {
        let active = false;
        for (const state of this._dGpuStates.values()) {
            if (ACTIVE_POWER_STATES.has(state)) {
                active = true;
                break;
            }
        }
        this._setActive(active);
    }

    _setActive(active) {
        if (this._dgpuActive === active)
            return;
        this._dgpuActive = active;
        this.emit('state-changed');
    }

    get active() {
        return this._dgpuActive;
    }

    destroy() {
        if (this._signalId) {
            Gio.DBus.system.signal_unsubscribe(this._signalId);
            this._signalId = 0;
        }
        if (this._ownerWatchId) {
            Gio.DBus.system.signal_unsubscribe(this._ownerWatchId);
            this._ownerWatchId = 0;
        }
        this._cancellable.cancel();
        this._cancellable = null;
        this._dGpuPaths.clear();
        this._dGpuStates.clear();
    }
});

/* ------------------------------------------------------------------ */
/* GPU panel icon                                                      */
/* ------------------------------------------------------------------ */

const GpuPanelIndicator = GObject.registerClass(
class GpuPanelIndicator extends SystemIndicator {
    _init(extensionPath) {
        super._init();
        this._icon = this._addIndicator();
        this._icon.visible = false;
        this._extensionPath = extensionPath;
        this._iconStyle = null;
        this._iconSize = null;
        this._icon.gicon = this._makeIcon('rog');
    }

    _makeIcon(style) {
        return Gio.FileIcon.new(Gio.File.new_for_path(this.iconPathFor(style)));
    }

    static iconPathFor(extensionPath, style) {
        const files = {
            rog: 'rog-symbolic.svg',
            rogcc: 'rogcc-symbolic.svg',
            chip: 'chip-symbolic.svg',
            bunny: 'bunny-symbolic.svg',
            'baby-totoro': 'baby-totoro-symbolic.svg',
            'gpu-cartoon': 'gpu-cartoon-symbolic.svg',
            'gpu-cartoon-sleep': 'gpu-cartoon-sleep-symbolic.svg',
            'gpu-anime': 'gpu-anime-symbolic.svg',
            'gpu-robot': 'gpu-robot-symbolic.svg',
            'gpu-badge': 'gpu-badge-symbolic.svg',
            'gpu-star': 'gpu-star-symbolic.svg',
            'gpu-text': 'gpu-text-symbolic.svg',
        };
        return GLib.build_filenamev([extensionPath, 'icons', files[style] ?? files.rog]);
    }

    iconPathFor(style) {
        return GpuPanelIndicator.iconPathFor(this._extensionPath, style);
    }

    setIconStyle(style) {
        if (style === this._iconStyle)
            return;
        this._iconStyle = style;
        this._icon.gicon = this._makeIcon(style);
    }

    setIconSize(size) {
        if (size === this._iconSize)
            return;
        this._iconSize = size;
        this._icon.icon_size = size;
    }

    /* mode: 'integrated' | 'hybrid' | 'smart' | 'manual' | null
     * dgpuActive: true when the discrete GPU is powered on (D0) */
    setState(mode, dgpuActive, colors) {
        if (!mode) {
            this._icon.visible = false;
            this._icon.style = '';
            return;
        }
        this._icon.visible = true;

        let key = mode;
        if (mode === 'hybrid')
            key = dgpuActive ? 'hybrid-active' : 'hybrid-idle';
        else if (mode === 'smart')
            key = dgpuActive ? 'smart-active' : 'smart-idle';

        const color = colors[key] ?? DEFAULT_COLORS[key] ?? '';
        this._icon.style = color ? `color: ${color};` : '';
    }
});

/* ------------------------------------------------------------------ */
/* Extension                                                           */
/* ------------------------------------------------------------------ */

export default class PowerGpuExtension extends Extension {
    /* GSettings read helpers: tolerate a schema cached by an older session
     * (missing key) instead of crashing the shell. */
    _bool(key, fallback = true) {
        try {
            const schema = this._settings?.settings_schema;
            if (schema && !schema.has_key(key))
                return fallback;
            return this._settings.get_boolean(key);
        } catch (e) {
            return fallback;
        }
    }

    _int(key, fallback = 0) {
        try {
            const schema = this._settings?.settings_schema;
            if (schema && !schema.has_key(key))
                return fallback;
            return this._settings.get_int(key);
        } catch (e) {
            return fallback;
        }
    }

    _str(key, fallback = '') {
        try {
            const schema = this._settings?.settings_schema;
            if (schema && !schema.has_key(key))
                return fallback;
            return this._settings.get_string(key);
        } catch (e) {
            return fallback;
        }
    }

    _setProfile(profile) {
        if (this._toggle?._proxy)
            this._toggle._proxy.ActiveProfile = profile;
    }

    _updateColor() {
        if (!this._indicator)
            return;
        if (this._bool('power-native-behavior', false) ||
            !this._bool('power-colors-enabled', true)) {
            this._indicator.style = '';
            return;
        }
        const color = PROFILE_COLORS[this._indicator.icon_name];
        this._indicator.style = color ? `color: ${color};` : '';
    }

    /* Show/hide and color the native power profile icon in the panel
     * according to power-icon-enabled / power-colors-enabled /
     * power-native-behavior.
     * Native behavior: GNOME keeps control of visibility (hidden in Balanced
     * mode), color and size. */
    _applyPowerIconVisibility() {
        if (!this._indicator)
            return;
        const enabled = this._bool('power-icon-enabled', true);
        const native = this._bool('power-native-behavior', false);
        if (!enabled)
            this._indicator.visible = false;
        else if (native)
            this._indicator.visible = !!this._toggle?.checked;
        else
            this._indicator.visible = true;
        this._updateColor();
        this._applyPowerIconSize();
    }

    _onScroll(event) {
        const activeProfile = this._toggle?._proxy?.ActiveProfile;
        const availableProfiles = this._toggle?._proxy?.Profiles?.map(p => p.Profile.unpack()).reverse();
        if (!availableProfiles)
            return Clutter.EVENT_PROPAGATE;
        const activeProfileIndex = availableProfiles.indexOf(activeProfile);

        let newProfile = activeProfile;
        switch (event?.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
            newProfile = availableProfiles[Math.max(activeProfileIndex - 1, 0)];
            this._setProfile(newProfile);
            return Clutter.EVENT_STOP;
        case Clutter.ScrollDirection.DOWN:
            newProfile = availableProfiles[Math.min(activeProfileIndex + 1, availableProfiles.length - 1)];
            this._setProfile(newProfile);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _applyPowerPosition() {
        const qs = Main.panel.statusArea.quickSettings;
        const indicators = qs?._indicators;
        if (!indicators || !this._powerProfiles ||
            this._powerProfiles.get_parent() !== indicators)
            return;
        if (this._str('power-icon-position', 'right') === 'native') {
            const system = qs?._system;
            if (system && system.get_parent() === indicators)
                indicators.set_child_below_sibling(this._powerProfiles, system);
            else
                indicators.set_child_below_sibling(this._powerProfiles, null);
            this._powerMoved = false;
        } else {
            indicators.set_child_above_sibling(this._powerProfiles, null);
            this._powerMoved = true;
        }
    }

    _arrangeIndicators() {
        const qs = Main.panel.statusArea.quickSettings;
        const indicators = qs?._indicators;
        if (!indicators)
            return;

        this._applyPowerPosition();
        if (this._gpuPanelIndicator && this._gpuPanelIndicator.get_parent() === indicators)
            indicators.set_child_above_sibling(this._gpuPanelIndicator, null);
    }

    _tryAttachPower() {
        if (this._toggle)
            return true;

        const qs = Main.panel.statusArea.quickSettings;
        const powerProfiles = qs?._powerProfiles;
        const toggle = powerProfiles?._powerProfilesToggle;
        const indicator = powerProfiles?._indicator;
        if (!powerProfiles || !toggle || !indicator || !powerProfiles.get_parent())
            return false;

        this._quickSettings = qs;
        this._powerProfiles = powerProfiles;
        this._toggle = toggle;
        this._indicator = indicator;

        this._addPowerSettingsItem();
        this._indicator.reactive = true;
        this._applyPowerIconSize();
        this._toggle.connectObject('notify::checked', () => {
            this._applyPowerIconVisibility();
        }, this);
        this._indicator.connectObject('scroll-event',
            (actor, event) => this._onScroll(event), this);
        this._indicator.connectObject('notify::icon-name',
            () => this._updateColor(), this);
        // Keep the tray menu's power profile in sync with GNOME/tuned
        this._toggle.connectObject('notify::icon-name', () => this._refreshPowerProfile(), this);
        this._toggle.connectObject('notify::checked', () => this._refreshPowerProfile(), this);
        // Rebuild tray profiles when the list of available profiles changes
        if (this._toggle._proxy?.connectObject) {
            this._toggle._proxy.connectObject('g-properties-changed', (p, properties) => {
                if (properties.lookup_value('Profiles', null)) {
                    this._rebuildTrayProfiles();
                    this._refreshPowerProfile();
                }
            }, this);
        }
        this._applyPowerIconVisibility();
        this._refreshPowerProfile();
        this._rebuildTrayProfiles();
        this._applyQuickSettingsVisibility();
        this._arrangeIndicators();
        return true;
    }

    /* Add an "Extension settings…" entry to the native Power Mode tile menu. */
    _addPowerSettingsItem() {
        if (!this._toggle?.menu || this._powerSettingsItem)
            return;
        const item = new PopupMenu.PopupImageMenuItem(
            _('Extension Settings…'), 'emblem-system-symbolic');
        item.connect('activate', () => {
            this._toggle?.menu?.close();
            Main.panel.statusArea.quickSettings.menu.close();
            this.openPreferences();
        });
        this._toggle.menu.addMenuItem(item);
        this._powerSettingsItem = item;
    }

    _readColors() {
        return {
            integrated: this._str('color-integrated', '#8ff0a4'),
            'smart-idle': this._str('color-smart-idle', '#26a269'),
            'smart-active': this._str('color-smart-active', '#e01b24'),
            'hybrid-idle': this._str('color-hybrid-idle', '#3584e4'),
            'hybrid-active': this._str('color-hybrid-active', '#e01b24'),
            manual: this._str('color-manual', '#c061cb'),
        };
    }

    _colorKeyFor(mode, dgpuActive) {
        if (mode === 'hybrid')
            return dgpuActive ? 'hybrid-active' : 'hybrid-idle';
        if (mode === 'smart')
            return dgpuActive ? 'smart-active' : 'smart-idle';
        return mode;
    }

    _effectiveGpuColor() {
        if (!this._gpuMode)
            return '#ffffff';
        const key = this._colorKeyFor(this._gpuMode, this._gpuStateMonitor?.active ?? false);
        return this._readColors()[key] ?? DEFAULT_COLORS[key] ?? '#ffffff';
    }

    _updateTray() {
        if (!this._tray)
            return;
        this._tray.update({
            mode: this._gpuMode,
            dgpuActive: this._gpuStateMonitor?.active ?? false,
            color: this._effectiveGpuColor(),
            iconPath: GpuPanelIndicator.iconPathFor(this.path, this._str('icon-style', 'rog')),
            iconSize: this._int('icon-size', 20),
        });
    }

    _setModeFromTray(modeId) {
        const toggle = this._cardwireIndicator?.toggle;
        if (toggle?._setMode)
            toggle._setMode(modeId);
    }

    _startTray() {
        if (this._tray)
            return;
        this._tray = new GpuTray({
            title: _('GPU Mode'),
            iconPath: GpuPanelIndicator.iconPathFor(this.path, this._str('icon-style', 'rog')),
            color: this._effectiveGpuColor(),
            iconSize: this._int('icon-size', 20),
            onMode: modeId => this._setModeFromTray(modeId),
            onProfile: profileId => this._setProfile(profileId),
            onSettings: () => this.openPreferences(),
            settingsLabel: _('Extension Settings…'),
            getModes: () => getModes()
                .filter(m => m.id !== 'manual')
                .map(m => ({
                    id: m.id,
                    label: m.label,
                    iconFile: iconFilePath(this.path, m.icon),
                })),
            getProfiles: () => this._getProfileEntries(),
        });
        this._tray.enable();
        this._refreshPowerProfile();
        this._updateTray();
    }

    /* Power profile entries of the tray menu, in the same order as the
     * native GNOME Power Mode tile menu: GNOME lists Profiles reversed
     * (performance, balanced, power-saver). Falls back to the usual three
     * profiles when the PowerProfiles proxy is not ready yet. */
    _getProfileEntries() {
        const labels = {
            'power-saver': _('Power Saver'),
            balanced: _('Balanced'),
            performance: _('Performance'),
        };
        const proxy = this._toggle?._proxy;
        let ids = proxy?.Profiles?.map(p => p.Profile?.unpack?.() ?? p.Profile).reverse();
        if (!Array.isArray(ids) || ids.length === 0)
            ids = ['performance', 'balanced', 'power-saver'];
        return ids
            .filter(id => PROFILE_TRAY_ICONS[id] && labels[id])
            .map(id => ({ id, label: labels[id], iconName: PROFILE_TRAY_ICONS[id] }));
    }

    _refreshPowerProfile() {
        const profile = this._toggle?._proxy?.ActiveProfile ?? null;
        if (!profile)
            return;
        this._lastProfile = profile;
        this._tray?.update({ profile });
    }

    _rebuildTrayProfiles() {
        this._tray?.rebuildMenu();
    }

    /* Show/hide the Quick Settings tiles (the dropdown "system menu"):
     * - GPU Mode toggle (our own CardwireToggle)
     * - Power Mode toggle (native PowerProfilesToggle)
     * The top bar icons and the tray icon are not affected. */
    _applyQuickSettingsVisibility() {
        const gpuEnabled = this._bool('qs-gpu-toggle-enabled', true);
        const powerEnabled = this._bool('qs-power-toggle-enabled', true);

        const gpuToggle = this._cardwireIndicator?.toggle;
        if (gpuToggle) {
            this._gpuQsEnabled = gpuEnabled;
            const applyGpu = () => {
                if (!this._gpuQsEnabled) {
                    if (gpuToggle.visible)
                        gpuToggle.visible = false;
                } else if (gpuToggle._proxy?.g_name_owner && !gpuToggle.visible) {
                    gpuToggle.visible = true;
                }
            };
            if (!this._gpuQsSignalId)
                this._gpuQsSignalId = gpuToggle.connect('notify::visible', applyGpu);
            applyGpu();
        }

        const powerToggle = this._powerProfiles?._powerProfilesToggle;
        if (powerToggle) {
            this._powerQsEnabled = powerEnabled;
            const applyPower = () => {
                if (!this._powerQsEnabled) {
                    if (powerToggle.visible)
                        powerToggle.visible = false;
                } else if (powerToggle._proxy?.g_name_owner && !powerToggle.visible) {
                    powerToggle.visible = true;
                }
            };
            if (!this._powerQsSignalId)
                this._powerQsSignalId = powerToggle.connect('notify::visible', applyPower);
            applyPower();
        }
    }

    _stopTray() {
        if (this._tray) {
            this._tray.destroy();
            this._tray = null;
        }
    }

    /* Read the active/current power state of the discrete GPU via cardwired
     * D-Bus. The icon color is driven by the D-Bus signal PowerStateChanged
     * (see GpuStateMonitor); the extension also keeps the cached state in
     * sync when the mode changes. */
    /* Power profile icon size: 0 = theme default (leave untouched).
     * In native behavior the size is left to GNOME/theme. */
    _applyPowerIconSize() {
        if (!this._indicator)
            return;
        if (this._bool('power-native-behavior', false)) {
            this._indicator.icon_size = -1;
            return;
        }
        const size = this._int('power-icon-size', 0);
        this._indicator.icon_size = size > 0 ? size : -1;
    }

    _updateGpuIcon() {
        if (this._gpuPanelIndicator) {
            const showPanel = this._bool('panel-icon-enabled', true);
            if (showPanel)
                this._gpuPanelIndicator.setState(
                    this._gpuMode, this._gpuStateMonitor?.active ?? false, this._readColors());
            else
                this._gpuPanelIndicator.setState(null, false, {});
        }
        this._updateTray();
    }

    enable() {
        this._timeoutId = 0;
        this._powerMoved = false;
        this._gpuMode = null;
        this._lastProfile = null;
        this._tray = null;

        this._settings = this.getSettings();

        this._gpuPanelIndicator = new GpuPanelIndicator(this.path);
        this._gpuPanelIndicator.setIconStyle(this._str('icon-style', 'rog'));
        this._gpuPanelIndicator.setIconSize(this._int('icon-size', 20));
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._gpuPanelIndicator);

        this._gpuStateMonitor = new GpuStateMonitor();
        this._gpuStateMonitor.connectObject('state-changed',
            () => this._updateGpuIcon(), this);

        this._cardwireIndicator = new CardwireIndicator(this.path, this, mode => {
            this._gpuMode = mode;
            this._updateGpuIcon();
        });
        // Always add the indicator; visibility is handled by
        // _applyQuickSettingsVisibility() so the setting can be toggled at runtime.
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._cardwireIndicator);

        if (this._bool('tray-enabled', true))
            this._startTray();

        this._applyQuickSettingsVisibility();

        this._settings.connectObject(
            'changed::icon-style', () => {
                this._gpuPanelIndicator?.setIconStyle(this._str('icon-style', 'rog'));
                this._updateTray();
            },
            'changed::icon-size', () => {
                const size = this._int('icon-size', 20);
                this._gpuPanelIndicator?.setIconSize(size);
                this._tray?.update({ iconSize: size });
            },
            'changed::power-icon-size', () => this._applyPowerIconSize(),
            'changed::power-icon-enabled', () => this._applyPowerIconVisibility(),
            'changed::power-colors-enabled', () => this._updateColor(),
            'changed::power-icon-position', () => this._applyPowerPosition(),
            'changed::power-native-behavior', () => this._applyPowerIconVisibility(),
            'changed::tray-enabled', () => {
                if (this._bool('tray-enabled', true))
                    this._startTray();
                else
                    this._stopTray();
            },
            'changed::qs-gpu-toggle-enabled', () => this._applyQuickSettingsVisibility(),
            'changed::qs-power-toggle-enabled', () => this._applyQuickSettingsVisibility(),
            'changed::panel-icon-enabled', () => this._updateGpuIcon(),
            'changed::color-integrated', () => this._updateGpuIcon(),
            'changed::color-smart-idle', () => this._updateGpuIcon(),
            'changed::color-smart-active', () => this._updateGpuIcon(),
            'changed::color-hybrid-idle', () => this._updateGpuIcon(),
            'changed::color-hybrid-active', () => this._updateGpuIcon(),
            'changed::color-manual', () => this._updateGpuIcon(),
            this);

        this._tryAttachPower();
        if (!this._toggle) {
            this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_INTERVAL_MS, () => {
                if (this._tryAttachPower()) {
                    this._timeoutId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
        this._arrangeIndicators();
    }

    disable() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }

        // Restore the Quick Settings tiles we may have hidden
        const gpuToggle = this._cardwireIndicator?.toggle;
        if (gpuToggle) {
            if (this._gpuQsSignalId) {
                gpuToggle.disconnect(this._gpuQsSignalId);
                this._gpuQsSignalId = 0;
            }
            gpuToggle.visible = !!gpuToggle._proxy?.g_name_owner;
        }
        const powerToggle = this._powerProfiles?._powerProfilesToggle;
        if (powerToggle) {
            if (this._powerQsSignalId) {
                powerToggle.disconnect(this._powerQsSignalId);
                this._powerQsSignalId = 0;
            }
            powerToggle.visible = !!powerToggle._proxy?.g_name_owner;
        }

        if (this._settings)
            this._settings.disconnectObject(this);
        this._settings = null;

        if (this._toggle && this._indicator) {
            if (this._powerSettingsItem) {
                this._powerSettingsItem.destroy();
                this._powerSettingsItem = null;
            }
            this._toggle.disconnectObject(this);
            this._toggle._proxy?.disconnectObject?.(this);
            this._indicator.disconnectObject(this);
            this._indicator.reactive = false;
            this._indicator.style = '';
            this._indicator.icon_size = -1;
            this._indicator.visible = this._toggle.checked;

            if (this._powerMoved && this._powerProfiles) {
                const qs = this._quickSettings;
                const indicators = qs?._indicators;
                if (indicators && this._powerProfiles.get_parent() === indicators) {
                    const system = qs?._system;
                    if (system && system.get_parent() === indicators)
                        indicators.set_child_below_sibling(this._powerProfiles, system);
                    else
                        indicators.set_child_below_sibling(this._powerProfiles, null);
                }
            }
        }

        this._stopTray();
        if (this._gpuStateMonitor) {
            this._gpuStateMonitor.disconnectObject(this);
            this._gpuStateMonitor.destroy();
            this._gpuStateMonitor = null;
        }
        if (this._cardwireIndicator) {
            this._cardwireIndicator.quickSettingsItems.forEach(i => i.destroy());
            this._cardwireIndicator.destroy();
            this._cardwireIndicator = null;
        }
        if (this._gpuPanelIndicator) {
            this._gpuPanelIndicator.destroy();
            this._gpuPanelIndicator = null;
        }

        this._gpuMode = null;
        this._powerMoved = false;
        this._quickSettings = null;
        this._powerProfiles = null;
        this._toggle = null;
        this._indicator = null;
    }
}
