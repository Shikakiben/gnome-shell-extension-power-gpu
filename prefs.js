/* prefs.js — Power Profile & GPU Mode preferences
 *
 * Copyright (C) 2026 Shikakiben and contributors
 * Based on cardwire-toggle by chrispouliot (GPL-2.0).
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
 * Native GNOME preferences window (libadwaita) talking directly to the
 * cardwired daemon over D-Bus (no privileged write to
 * /etc/cardwire/cardwire.toml needed).
 *
 * cardwired Config interface (org.opengamingcollective.cardwire.Config):
 *   AutoApplyGpuState         (bool, property, read/write)
 *   BatteryAutoSwitch         (bool, property, read/write)
 *   BatteryAutoSwitchMode     (u32, property,  read/write)
 *   ExperimentalNvidiaBlock   (bool, property, read/write)
 *   ExternalDisplayAutoSwitch (bool, property, read/write)
 *
 * Mode enum used for BatteryAutoSwitchMode (matches the main Mode property):
 *   0 = Integrated   1 = Hybrid   2 = Manual   3 = Smart
 *
 * Changes apply immediately and are persisted by the property setters.
 */

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences, gettext as _ }
    from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const BUS_NAME     = 'org.opengamingcollective.cardwire';
const OBJECT_PATH  = '/org/opengamingcollective/cardwire';
const CONFIG_IFACE = 'org.opengamingcollective.cardwire.Config';
const MODE_IFACE   = 'org.opengamingcollective.cardwire.Mode';
const SMART_IFACE  = 'org.opengamingcollective.cardwire.SmartPolicy';

function getIconStyles() {
    return [
        { id: 'rog',         label: _('ROG (full logo)') },
        { id: 'rogcc',       label: _('ROG Control Center (eye)') },
        { id: 'chip',        label: _('Chip') },
        { id: 'gpu-cartoon', label: _('GPU (cartoon, smiling)') },
        { id: 'gpu-cartoon-sleep', label: _('GPU (cartoon, sleeping)') },
        { id: 'gpu-anime', label: _('GPU (anime)') },
        { id: 'gpu-robot', label: _('GPU (robot)') },
        { id: 'gpu-badge', label: _('GPU (hex badge)') },
        { id: 'gpu-star', label: _('GPU (star)') },
        { id: 'gpu-text', label: _('GPU (text)') },
        { id: 'bunny',       label: _('Bunny (clipart)') },
        { id: 'baby-totoro', label: _('Baby Totoro') },
    ];
}

function getColorKeys() {
    return [
        { key: 'color-integrated',     title: _('Integrated mode'),                     subtitle: _('Fixed color (dGPU blocked).') },
        { key: 'color-hybrid-idle',    title: _('Hybrid mode — iGPU in use'),           subtitle: _('dGPU idle (D3Cold).') },
        { key: 'color-hybrid-active',  title: _('Hybrid mode — NVIDIA in use'),         subtitle: _('dGPU active (D0).') },
        { key: 'color-smart-idle',     title: _('Smart mode — iGPU in use'),            subtitle: _('dGPU idle (D3Cold).') },
        { key: 'color-smart-active',   title: _('Smart mode — NVIDIA in use'),          subtitle: _('dGPU active (D0).') },
        { key: 'color-manual',         title: _('Manual mode'),                         subtitle: _('Fixed color (not available on this laptop).') },
    ];
}

function rgbaToHex(rgba) {
    const c = v => Math.round(Math.max(0, Math.min(1, v)) * 255)
        .toString(16).padStart(2, '0');
    return `#${c(rgba.red)}${c(rgba.green)}${c(rgba.blue)}`;
}

/* Mode enum — must match the values used by extension.js / cardwired */
const MODE_INTEGRATED = 0;
const MODE_HYBRID     = 1;
const MODE_MANUAL     = 2;
const MODE_SMART      = 3;

/* Display order for the battery-mode dropdown. Index in this array is the
 * Gtk.StringList position; .value is the underlying u32 sent to D-Bus.
 *
 * Returned by a function (not a const) because gettext (`_`) can only be
 * called from inside extension methods, not at module load time. */
function getBatteryModeChoices() {
    return [
        { value: MODE_INTEGRATED, label: _('Integrated') },
        { value: MODE_HYBRID,     label: _('Hybrid')     },
        { value: MODE_SMART,      label: _('Smart')      },
        { value: MODE_MANUAL,     label: _('Manual')     },
    ];
}

/* Boolean properties shown as switches. Function for the same reason
 * as above — _() must be called after the extension is instantiated.
 * `group` controls which Adw.PreferencesGroup the row is added to. */
function getConfigSwitches() {
    return [
        {
            property: 'AutoApplyGpuState',
            group:    'general',
            title:    _('Auto-apply GPU state'),
            subtitle: _('Apply the saved GPU mode automatically when the daemon starts.'),
        },
        {
            property: 'ExperimentalNvidiaBlock',
            group:    'general',
            title:    _('Experimental Nvidia block'),
            subtitle: _('Enable extra blocking paths for Nvidia GPUs. May affect stability.'),
        },
        {
            property: 'ExternalDisplayAutoSwitch',
            group:    'general',
            title:    _('External display auto-switch'),
            subtitle: _('Keep the dedicated GPU available when an external display requires it.'),
        },
        {
            property: 'BatteryAutoSwitch',
            group:    'battery',
            title:    _('Auto-switch GPU mode'),
            subtitle: _('Switch to Integrated on battery, and to the mode below on AC power.'),
        },
    ];
}

export default class PowerGpuPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._settings = this.getSettings();
        this._window = window;

        this._buildGpuPage(window);
        this._buildSmartPage(window);
        this._buildPowerPage(window);
        this._buildDaemonPage(window);

        window.connect('close-request', () => {
            this._teardown();
            this._settings = null;
            this._window = null;
            return false;
        });
    }

    _buildGpuPage(window) {
        const page = new Adw.PreferencesPage({
            title: _('GPU'),
            iconName: 'video-display-symbolic',
        });
        window.add(page);
        this._gpuPage = page;

        const displayGroup = new Adw.PreferencesGroup({
            title: _('Display'),
            description: _('Where to show the GPU indicator.'),
        });
        page.add(displayGroup);

        // Tray (native panel button + menu) toggle
        const trayRow = new Adw.SwitchRow({
            title: _('Icon in the panel (menu)'),
            subtitle: _('Shows the GPU icon in the top bar with its menu (GPU modes, power profiles, settings).'),
            active: this._settings.get_boolean('tray-enabled'),
        });
        trayRow.connect('notify::active', () => {
            this._settings.set_boolean('tray-enabled', trayRow.get_active());
        });
        displayGroup.add(trayRow);

        // Direct panel icon toggle
        const panelRow = new Adw.SwitchRow({
            title: _('Icon in the top bar'),
            subtitle: _('Direct colored icon in the bar (in addition to the menu icon and the Quick Settings button).'),
            active: this._settings.get_boolean('panel-icon-enabled'),
        });
        panelRow.connect('notify::active', () => {
            this._settings.set_boolean('panel-icon-enabled', panelRow.get_active());
        });
        displayGroup.add(panelRow);

        const qsGpuRow = new Adw.SwitchRow({
            title: _('GPU Mode tile (Quick Settings)'),
            subtitle: _('GPU Mode button (Integrated/Hybrid/Smart) in the GNOME system menu.'),
            active: this._settings.get_boolean('qs-gpu-toggle-enabled'),
        });
        qsGpuRow.connect('notify::active', () => {
            this._settings.set_boolean('qs-gpu-toggle-enabled', qsGpuRow.get_active());
        });
        displayGroup.add(qsGpuRow);

        const iconGroup = new Adw.PreferencesGroup({
            title: _('GPU icon'),
            description: _('Icon and colors of the GPU indicator in the top bar.'),
        });
        page.add(iconGroup);

        // Icon style dropdown
        const styleModel = new Gtk.StringList();
        for (const s of getIconStyles())
            styleModel.append(s.label);
        const styleRow = new Adw.ComboRow({
            title: _('Icon'),
            model: styleModel,
        });
        const currentStyle = this._settings.get_string('icon-style');
        styleRow.set_selected(Math.max(0, getIconStyles().findIndex(s => s.id === currentStyle)));
        styleRow.connect('notify::selected', () => {
            const choice = getIconStyles()[styleRow.get_selected()];
            if (choice)
                this._settings.set_string('icon-style', choice.id);
        });
        iconGroup.add(styleRow);

        // GPU icon size
        const sizeAdjustment = new Gtk.Adjustment({
            value: this._settings.get_int('icon-size'),
            lower: 14,
            upper: 30,
            step_increment: 1,
            page_increment: 2,
        });
        const sizeRow = new Adw.SpinRow({
            title: _('GPU icon size'),
            subtitle: _('Height in pixels of the GPU icon (16 = default bar size)'),
            adjustment: sizeAdjustment,
            numeric: true,
        });
        sizeRow.set_value(this._settings.get_int('icon-size'));
        sizeRow.connect('notify::value', () => {
            this._settings.set_int('icon-size', Math.round(sizeRow.get_value()));
        });
        iconGroup.add(sizeRow);

        // Colors
        for (const def of getColorKeys()) {
            const rgba = new Gdk.RGBA();
            if (!rgba.parse(this._settings.get_string(def.key)))
                rgba.parse('#ffffff');
            const button = new Gtk.ColorDialogButton({
                dialog: new Gtk.ColorDialog({ with_alpha: false }),
                valign: Gtk.Align.CENTER,
            });
            button.set_rgba(rgba);
            button.connect('notify::rgba', () => {
                this._settings.set_string(def.key, rgbaToHex(button.get_rgba()));
            });
            const row = new Adw.ActionRow({
                title: def.title,
                subtitle: def.subtitle,
            });
            row.add_suffix(button);
            row.set_activatable_widget(button);
            iconGroup.add(row);
        }

        // Link to the Smart Policies page (Smart is a GPU mode)
        const smartGroup = new Adw.PreferencesGroup();
        page.add(smartGroup);
        const smartRow = new Adw.ActionRow({
            title: _('Smart Policies…'),
            subtitle: _('Per-application policies of Smart mode (dGPU allowed or blocked).'),
            activatable: true,
        });
        smartRow.add_suffix(new Gtk.Image({
            icon_name: 'go-next-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        smartRow.connect('activated', () => {
            if (this._window && this._smartPage)
                this._window.set_visible_page(this._smartPage);
        });
        smartGroup.add(smartRow);
    }

    _buildPowerPage(window) {
        const page = new Adw.PreferencesPage({
            title: _('Power Profile'),
            iconName: 'power-profile-balanced-symbolic',
        });
        window.add(page);
        this._powerPage = page;

        const displayGroup = new Adw.PreferencesGroup({
            title: _('Display'),
            description: _('Power profile indicator in the top bar.'),
        });
        page.add(displayGroup);

        const powerIconRow = new Adw.SwitchRow({
            title: _('Show icon in the panel'),
            subtitle: _('Disabled: the power profile icon is hidden in the panel (the Power Mode tile and the GPU menu remain available).'),
            active: this._settings.get_boolean('power-icon-enabled'),
        });
        powerIconRow.connect('notify::active', () => {
            this._settings.set_boolean('power-icon-enabled', powerIconRow.get_active());
        });
        displayGroup.add(powerIconRow);

        // Position of the power profile icon in the top bar
        const positionChoices = [
            { id: 'native', label: _('GNOME native (before battery)') },
            { id: 'right', label: _('Far right (after battery)') },
        ];
        const positionModel = new Gtk.StringList();
        for (const c of positionChoices)
            positionModel.append(c.label);
        const positionRow = new Adw.ComboRow({
            title: _('Position in the panel'),
            subtitle: _('Where the power profile icon is placed in the top bar.'),
            model: positionModel,
        });
        const currentPosition = this._settings.get_string('power-icon-position');
        positionRow.set_selected(Math.max(0, positionChoices.findIndex(c => c.id === currentPosition)));
        positionRow.connect('notify::selected', () => {
            const choice = positionChoices[positionRow.get_selected()];
            if (choice)
                this._settings.set_string('power-icon-position', choice.id);
        });
        displayGroup.add(positionRow);

        // Native GNOME behavior: visibility, color and size left to GNOME
        const nativeRow = new Adw.SwitchRow({
            title: _('Native GNOME behavior'),
            subtitle: _('Let GNOME manage the icon: hidden in Balanced mode, default color and size.'),
            active: this._settings.get_boolean('power-native-behavior'),
        });
        displayGroup.add(nativeRow);

        const powerColorRow = new Adw.SwitchRow({
            title: _('Color the icon according to the profile'),
            subtitle: _('Green for Power Saver, red for Performance, theme color for Balanced.'),
            active: this._settings.get_boolean('power-colors-enabled'),
        });
        powerColorRow.connect('notify::active', () => {
            this._settings.set_boolean('power-colors-enabled', powerColorRow.get_active());
        });
        displayGroup.add(powerColorRow);

        const qsPowerRow = new Adw.SwitchRow({
            title: _('Power Mode tile (Quick Settings)'),
            subtitle: _('Native Power Mode button (power profiles) in the GNOME system menu.'),
            active: this._settings.get_boolean('qs-power-toggle-enabled'),
        });
        qsPowerRow.connect('notify::active', () => {
            this._settings.set_boolean('qs-power-toggle-enabled', qsPowerRow.get_active());
        });
        displayGroup.add(qsPowerRow);

        const powerGroup = new Adw.PreferencesGroup({
            title: _('Icon size'),
            description: _('Separate setting for the power profile icon (independent from the GPU icon).'),
        });
        page.add(powerGroup);

        const powerSizeAdjustment = new Gtk.Adjustment({
            value: this._settings.get_int('power-icon-size'),
            lower: 0,
            upper: 30,
            step_increment: 1,
            page_increment: 2,
        });
        const powerSizeRow = new Adw.SpinRow({
            title: _('Power profile icon size'),
            subtitle: _('Height in pixels (0 = default theme size, untouched)'),
            adjustment: powerSizeAdjustment,
            numeric: true,
        });
        powerSizeRow.set_value(this._settings.get_int('power-icon-size'));
        powerSizeRow.connect('notify::value', () => {
            this._settings.set_int('power-icon-size', Math.round(powerSizeRow.get_value()));
        });
        powerGroup.add(powerSizeRow);

        const syncNativeSensitive = () => {
            const native = nativeRow.get_active();
            powerColorRow.sensitive = !native;
            powerSizeRow.sensitive = !native;
        };
        nativeRow.connect('notify::active', () => {
            syncNativeSensitive();
            this._settings.set_boolean('power-native-behavior', nativeRow.get_active());
        });
        syncNativeSensitive();
    }

    _buildDaemonPage(window) {
        const page = new Adw.PreferencesPage({
            title:    _('Daemon'),
            iconName: 'preferences-system-symbolic',
        });
        window.add(page);

        // Status banner shown while loading or when daemon is absent
        this._statusPage = new Adw.StatusPage({
            iconName:    'preferences-system-symbolic',
            title:       _('Connecting to cardwire'),
            description: _('Reading current configuration from the daemon…'),
        });

        this._statusGroup = new Adw.PreferencesGroup();
        this._statusGroup.add(this._statusPage);
        page.add(this._statusGroup);

        // Two grouped sections: general daemon settings and battery behavior.
        // Each has its own header so the relationship between
        // "Auto-switch on battery" and "Battery mode" is visually explicit.
        this._generalGroup = new Adw.PreferencesGroup({
            title:   _('General'),
            visible: false,
        });
        page.add(this._generalGroup);

        this._batteryGroup = new Adw.PreferencesGroup({
            title:   _('Battery'),
            visible: false,
        });
        page.add(this._batteryGroup);

        this._switchRows     = new Map();
        this._batteryModeRow = null;
        this._proxy          = null;
        this._modeProxy      = null;
        this._propsChangedId = 0;
        this._ownerChangedId = 0;
        this._modeOwnerChangedId = 0;
        this._batteryModeChoices = [];
        this._batteryModeValue = null;
        this._suppressWrite  = false; // guard against echo loops

        // Build boolean rows, routing each to its declared group
        for (const def of getConfigSwitches()) {
            const row = new Adw.SwitchRow({
                title:    def.title,
                subtitle: def.subtitle,
                active:   false,
                sensitive: false,
            });

            row.connect('notify::active', () => {
                if (this._suppressWrite) return;
                this._writeBoolProperty(def.property, row.get_active());
            });

            const targetGroup = (def.group === 'battery')
                ? this._batteryGroup
                : this._generalGroup;
            targetGroup.add(row);
            this._switchRows.set(def.property, row);
        }

        // Build battery-mode dropdown, added to the Battery group right after
        // the BatteryAutoSwitch row so the relationship is visually clear
        this._modeList = new Gtk.StringList();

        this._batteryModeRow = new Adw.ComboRow({
            title:     _('Mode on AC power'),
            subtitle:  _('Mode to switch to when AC power returns, if auto-switch is enabled.'),
            model:     this._modeList,
            selected:  Gtk.INVALID_LIST_POSITION,
            sensitive: false,
        });

        this._batteryModeRow.connect('notify::selected', () => {
            if (this._suppressWrite) return;
            const idx = this._batteryModeRow.get_selected();
            const choice = this._batteryModeChoices[idx];
            if (choice) this._writeUintProperty('BatteryAutoSwitchMode', choice.value);
        });

        this._batteryGroup.add(this._batteryModeRow);

        this._initProxies().catch(e => logError(e, 'cardwire prefs: initProxies failed'));
    }

    /* ---- Smart Mode Policies page ---- */

    _buildSmartPage(window) {
        const page = new Adw.PreferencesPage({
            title: _('Smart Policies (GPU)'),
            iconName: 'applications-system-symbolic',
        });
        window.add(page);

        this._smartPage = page;
        this._smartApps = new Map();   // app_id -> { display_name, gpu_policy }
        this._smartRows = new Map();   // app_id -> Adw.SwitchRow
        this._smartProxy = null;
        this._smartOwnerChangedId = 0;
        this._smartNewAppId = 0;
        this._smartModeProxy = null;
        this._smartModeChangedId = 0;

        this._smartBanner = new Adw.Banner({
            title: _('Smart mode is not active: these policies are only enforced in Smart mode.'),
        });
        this._smartBanner.visible = false;
        page.banner = this._smartBanner;

        const searchGroup = new Adw.PreferencesGroup();
        const searchRow = new Adw.ActionRow({
            title: _('Search'),
            subtitle: _('Filter by name or process id'),
        });
        this._smartSearchEntry = new Gtk.SearchEntry({
            valign: Gtk.Align.CENTER,
            placeholder_text: _('Name or id…'),
        });
        this._smartSearchEntry.connect('search-changed', () => this._filterSmartApps());
        searchRow.add_suffix(this._smartSearchEntry);
        searchRow.set_activatable_widget(this._smartSearchEntry);
        searchGroup.add(searchRow);
        page.add(searchGroup);

        this._smartListGroup = new Adw.PreferencesGroup({
            title: _('Per-application policies'),
            description: _('Enabled = Allowed (dGPU allowed), disabled = Blocked (iGPU only).'),
        });
        page.add(this._smartListGroup);

        this._smartStatusRow = new Adw.ActionRow({
            title: _('Loading applications…'),
        });
        this._smartListGroup.add(this._smartStatusRow);

        const refreshGroup = new Adw.PreferencesGroup();
        const refreshButton = new Gtk.Button({
            label: _('Refresh list'),
            halign: Gtk.Align.CENTER,
        });
        refreshButton.connect('clicked', () => this._refreshSmartPolicies());
        refreshGroup.add(refreshButton);
        page.add(refreshGroup);

        this._initSmartProxies().catch(e => logError(e, 'power-gpu prefs: smart init failed'));
    }

    async _initSmartProxies() {
        try {
            [this._smartProxy, this._smartModeProxy] = await Promise.all([
                this._newProxy(SMART_IFACE),
                this._newProxy(MODE_IFACE),
            ]);
        } catch (e) {
            this._setSmartStatus(_('Unable to contact cardwired: %s').format(e.message));
            return;
        }

        this._smartOwnerChangedId = this._smartProxy.connect('notify::g-name-owner', () => {
            this._onSmartOwnerChanged();
        });
        this._smartModeChangedId = this._smartModeProxy.connect('notify::g-name-owner', () => {
            this._updateSmartBanner();
        });
        this._smartModeProxy.connect('g-properties-changed', (p, changed) => {
            if (changed.lookup_value('Mode', null))
                this._updateSmartBanner();
        });

        // Cardwire emits NewAppAdded when it discovers a new application
        this._smartNewAppId = this._smartProxy.connect('g-signal', (proxy, sender, signal, params) => {
            if (signal !== 'NewAppAdded')
                return;
            const [appId, meta] = params.deep_unpack();
            this._smartApps.set(appId, this._unpackSmartMeta(appId, meta));
            this._renderSmartApps();
        });

        this._onSmartOwnerChanged();
        this._updateSmartBanner();
    }

    _onSmartOwnerChanged() {
        if (!this._smartProxy || this._smartProxy.g_name_owner === null) {
            this._setSmartStatus(_('cardwired is not running.'));
            return;
        }
        this._refreshSmartPolicies();
    }

    async _refreshSmartPolicies() {
        if (!this._smartProxy || this._smartProxy.g_name_owner === null)
            return;
        try {
            const reply = await new Promise((resolve, reject) => {
                this._smartProxy.call('GetAppPolicies', null, Gio.DBusCallFlags.NONE,
                    -1, null, (p, res) => {
                        try { resolve(p.call_finish(res)); }
                        catch (e) { reject(e); }
                    });
            });
            const [dict] = reply.deep_unpack();
            this._smartApps.clear();
            for (const [appId, meta] of Object.entries(dict))
                this._smartApps.set(appId, this._unpackSmartMeta(appId, meta));
            this._renderSmartApps();
        } catch (e) {
            this._setSmartStatus(_('Failed to read policies: %s').format(e.message));
        }
    }

    _unpackSmartMeta(appId, meta) {
        // a{s(sasasu)} -> [display_name, desktop_file_ids, icon_names, gpu_policy]
        return {
            app_id: appId,
            display_name: meta[0] || appId,
            gpu_policy: meta[3] ?? 0,
        };
    }

    _setSmartStatus(text) {
        this._smartStatusRow.set_title(text);
        this._smartStatusRow.set_visible(true);
    }

    _renderSmartApps() {
        const existing = new Set(this._smartRows.keys());
        const entries = [...this._smartApps.values()]
            .sort((a, b) => a.display_name.localeCompare(b.display_name));

        if (entries.length === 0) {
            this._setSmartStatus(_('No application in the database. Launch an application so it gets discovered.'));
            return;
        }

        for (const entry of entries) {
            if (existing.has(entry.app_id)) {
                existing.delete(entry.app_id);
                continue;
            }
            const row = new Adw.SwitchRow({
                title: entry.display_name,
                subtitle: entry.app_id,
                active: entry.gpu_policy === 1,
            });
            row.connect('notify::active', () => {
                if (row._updating)
                    return;
                this._setSmartPolicy(entry.app_id, row.get_active() ? 1 : 0, row);
            });
            this._smartRows.set(entry.app_id, row);
            this._smartListGroup.add(row);
        }

        // Remove rows for apps that no longer exist
        for (const appId of existing) {
            const row = this._smartRows.get(appId);
            if (row)
                this._smartListGroup.remove(row);
            this._smartRows.delete(appId);
        }

        this._smartStatusRow.set_visible(false);
        this._filterSmartApps();
    }

    _filterSmartApps() {
        const query = (this._smartSearchEntry.get_text() || '').toLowerCase();
        for (const [appId, row] of this._smartRows) {
            const app = this._smartApps.get(appId);
            const name = (app?.display_name || '').toLowerCase();
            row.visible = !query || appId.toLowerCase().includes(query) || name.includes(query);
        }
    }

    _setSmartPolicy(appId, policy, row) {
        if (!this._smartProxy || this._smartProxy.g_name_owner === null)
            return;
        this._smartProxy.call('SetAppPolicy', new GLib.Variant('(si)', [appId, policy]),
            Gio.DBusCallFlags.NONE, -1, null, (p, res) => {
                try {
                    p.call_finish(res);
                } catch (e) {
                    logError(e, `power-gpu prefs: SetAppPolicy ${appId} failed`);
                    // Revert the switch to the last known value
                    const app = this._smartApps.get(appId);
                    row._updating = true;
                    try { row.set_active((app?.gpu_policy ?? 0) === 1); }
                    finally { row._updating = false; }
                    return;
                }
                const app = this._smartApps.get(appId);
                if (app)
                    app.gpu_policy = policy;
            });
    }

    _updateSmartBanner() {
        if (!this._smartBanner || !this._smartModeProxy)
            return;
        const mode = this._smartModeProxy.g_name_owner !== null
            ? this._smartModeProxy.get_cached_property('Mode')?.unpack()
            : undefined;
        this._smartBanner.visible = mode !== MODE_SMART;
    }

    _newProxy(interfaceName) {
        return new Promise((resolve, reject) => {
            Gio.DBusProxy.new(
                Gio.DBus.system,
                Gio.DBusProxyFlags.NONE,
                null,
                BUS_NAME, OBJECT_PATH, interfaceName,
                null,
                (src, res) => {
                    try { resolve(Gio.DBusProxy.new_finish(res)); }
                    catch (e) { reject(e); }
                });
        });
    }

    async _initProxies() {
        try {
            [this._proxy, this._modeProxy] = await Promise.all([
                this._newProxy(CONFIG_IFACE),
                this._newProxy(MODE_IFACE),
            ]);
        } catch (e) {
            this._showError(_('Failed to connect to cardwire daemon: %s').format(e.message));
            return;
        }

        this._ownerChangedId = this._proxy.connect(
            'notify::g-name-owner', () => this._onOwnerChanged());
        this._modeOwnerChangedId = this._modeProxy.connect(
            'notify::g-name-owner', () => this._onModeOwnerChanged());

        // Reflect external changes (e.g. from `cardwire config ...` cli)
        this._propsChangedId = this._proxy.connect(
            'g-properties-changed', (proxy, changed, _invalidated) => {
                for (const def of getConfigSwitches()) {
                    const v = changed.lookup_value(def.property, null);
                    if (v) this._applyBool(def.property, v.unpack());
                }
                const m = changed.lookup_value('BatteryAutoSwitchMode', null);
                if (m) this._applyBatteryMode(m.unpack());
            });

        this._onOwnerChanged();
        this._onModeOwnerChanged();
    }

    _onModeOwnerChanged() {
        if (this._modeProxy.g_name_owner === null) {
            this._setAvailableModes([]);
            return;
        }

        this._readAvailableModes().catch(e => {
            logError(e, 'cardwire prefs: AvailableModes failed');
            this._setAvailableModes([]);
        });
    }

    async _readAvailableModes() {
        const reply = await new Promise((resolve, reject) => {
            this._modeProxy.call(
                'AvailableModes', null,
                Gio.DBusCallFlags.NONE, -1, null,
                (proxy, res) => {
                    try { resolve(proxy.call_finish(res)); }
                    catch (e) { reject(e); }
                });
        });

        const [modeInts] = reply.deep_unpack();
        this._setAvailableModes(modeInts);
    }

    _setAvailableModes(modeInts) {
        const available = new Set(modeInts);
        this._batteryModeChoices = getBatteryModeChoices()
            .filter(choice => available.has(choice.value));
        // Refilling the model makes Adw.ComboRow auto-select item 0 and emit
        // notify::selected; suppress it so we don't write that to the daemon.
        this._suppressWrite = true;
        try {
            this._modeList.splice(
                0,
                this._modeList.get_n_items(),
                this._batteryModeChoices.map(choice => choice.label));
        } finally {
            this._suppressWrite = false;
        }

        if (this._batteryModeValue !== null)
            this._applyBatteryMode(this._batteryModeValue);
    }

    _onOwnerChanged() {
        const present = this._proxy.g_name_owner !== null;
        if (!present) {
            this._showError(_('cardwired is not running.'));
            return;
        }

        // Populate from cache; if empty, do an explicit GetAll
        let anyCached = false;
        for (const def of getConfigSwitches()) {
            const cached = this._proxy.get_cached_property(def.property);
            if (cached) {
                this._applyBool(def.property, cached.unpack());
                anyCached = true;
            }
        }
        const cachedMode = this._proxy.get_cached_property('BatteryAutoSwitchMode');
        if (cachedMode) {
            this._applyBatteryMode(cachedMode.unpack());
            anyCached = true;
        }

        if (anyCached) {
            this._showSwitches();
        } else {
            this._readAllExplicit().catch(e => {
                logError(e, 'cardwire prefs: explicit read failed');
                this._showError(_('Could not read daemon configuration.'));
            });
        }
    }

    async _readAllExplicit() {
        const reply = await new Promise((resolve, reject) => {
            this._proxy.call(
                'org.freedesktop.DBus.Properties.GetAll',
                new GLib.Variant('(s)', [CONFIG_IFACE]),
                Gio.DBusCallFlags.NONE, -1, null,
                (proxy, res) => {
                    try { resolve(proxy.call_finish(res)); }
                    catch (e) { reject(e); }
                });
        });

        const [dict] = reply.deep_unpack();
        for (const def of getConfigSwitches()) {
            const v = dict[def.property];
            if (v !== undefined) this._applyBool(def.property, v.deep_unpack());
        }
        const modeVariant = dict['BatteryAutoSwitchMode'];
        if (modeVariant !== undefined) {
            this._applyBatteryMode(modeVariant.deep_unpack());
        }

        this._showSwitches();
    }

    /* ---- Writes ---- */

    _writeBoolProperty(name, value) {
        this._writeProperty(name, new GLib.Variant('b', value));
    }

    _writeUintProperty(name, value) {
        this._writeProperty(name, new GLib.Variant('u', value));
    }

    _writeProperty(name, valueVariant) {
        if (!this._proxy || this._proxy.g_name_owner === null) return;

        this._proxy.call(
            'org.freedesktop.DBus.Properties.Set',
            new GLib.Variant('(ssv)', [CONFIG_IFACE, name, valueVariant]),
            Gio.DBusCallFlags.NONE, -1, null,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                } catch (e) {
                    logError(e, `cardwire prefs: Set ${name} failed`);
                    // Revert the widget to whatever the daemon actually has
                    const cached = this._proxy.get_cached_property(name);
                    if (!cached) return;
                    if (valueVariant.get_type_string() === 'b') {
                        this._applyBool(name, cached.unpack());
                    } else {
                        this._applyBatteryMode(cached.unpack());
                    }
                }
            });
    }

    /* ---- UI sync ---- */

    _applyBool(property, value) {
        const row = this._switchRows.get(property);
        if (!row) return;

        this._suppressWrite = true;
        try {
            row.set_active(Boolean(value));
            row.set_sensitive(true);
        } finally {
            this._suppressWrite = false;
        }
    }

    _applyBatteryMode(intVal) {
        if (!this._batteryModeRow) return;
        this._batteryModeValue = intVal;

        const idx = this._batteryModeChoices.findIndex(c => c.value === intVal);
        if (idx < 0) {
            this._suppressWrite = true;
            try {
                this._batteryModeRow.set_selected(Gtk.INVALID_LIST_POSITION);
                this._batteryModeRow.set_sensitive(this._batteryModeChoices.length > 0);
            } finally {
                this._suppressWrite = false;
            }
            return;
        }

        this._suppressWrite = true;
        try {
            this._batteryModeRow.set_selected(idx);
            this._batteryModeRow.set_sensitive(true);
        } finally {
            this._suppressWrite = false;
        }
    }

    _showSwitches() {
        this._statusGroup.visible  = false;
        this._generalGroup.visible = true;
        this._batteryGroup.visible = true;
    }

    _showError(message) {
        this._statusPage.set_icon_name('dialog-error-symbolic');
        this._statusPage.set_title(_('Configuration unavailable'));
        this._statusPage.set_description(message);
        this._statusGroup.visible  = true;
        this._generalGroup.visible = false;
        this._batteryGroup.visible = false;
    }

    _teardown() {
        if (this._propsChangedId && this._proxy) {
            this._proxy.disconnect(this._propsChangedId);
            this._propsChangedId = 0;
        }
        if (this._ownerChangedId && this._proxy) {
            this._proxy.disconnect(this._ownerChangedId);
            this._ownerChangedId = 0;
        }
        if (this._modeOwnerChangedId && this._modeProxy) {
            this._modeProxy.disconnect(this._modeOwnerChangedId);
            this._modeOwnerChangedId = 0;
        }
        if (this._smartNewAppId && this._smartProxy) {
            this._smartProxy.disconnect(this._smartNewAppId);
            this._smartNewAppId = 0;
        }
        if (this._smartOwnerChangedId && this._smartProxy) {
            this._smartProxy.disconnect(this._smartOwnerChangedId);
            this._smartOwnerChangedId = 0;
        }
        if (this._smartModeChangedId && this._smartModeProxy) {
            this._smartModeProxy.disconnect(this._smartModeChangedId);
            this._smartModeChangedId = 0;
        }
        this._smartProxy = null;
        this._smartModeProxy = null;
        this._smartApps?.clear();
        this._smartRows?.clear();
        this._proxy = null;
        this._modeProxy = null;
        this._batteryModeChoices = [];
        this._batteryModeValue = null;
    }
}
