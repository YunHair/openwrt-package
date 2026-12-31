'use strict';
'require view';
'require ui';
'require form';
'require uci';
'require tools.trackferryui as tf';

return view.extend({
	load: function() {
		return Promise.all([ uci.load('trackferry') ]);
	},

	render: function() {
		var m, s, o;
		tf.injectStyle();

		m = new form.Map('trackferry', _('TrackFerry · Settings'),
			_('Click "Save & Apply" to regenerate config.yaml, the /cache symlink and firewall rules, then restart the service.'));

		// 1. Basic settings
		s = m.section(form.NamedSection, 'main', 'main', _('Basic Settings'));

		o = s.option(form.Flag, 'enabled', _('Start on boot'));
		o.description = _('Start the TrackFerry service automatically at boot.');
		o.default = o.enabled;
		o.rmempty = false;

		o = s.option(form.Value, 'binary_path', _('Binary path'));
		o.description = _('Path to the official Linux binary; must be executable.');
		o.default = '/usr/bin/trackferry-bin';
		o.rmempty = false;

		o = s.option(form.Value, 'config_dir', _('Config directory'));
		o.description = _('Stores config.yaml and temporary download files (TRACKFERRY_CONFIG).');
		o.default = '/etc/trackferry/conf';
		o.rmempty = false;

		o = s.option(form.Value, 'data_dir', _('Data directory'));
		o.description = _('Stores database, credentials and app settings (data_dir in config.yaml).');
		o.default = '/etc/trackferry/data';
		o.rmempty = false;

		o = s.option(form.Value, 'cache_dir', _('Cache directory'));
		o.description = _('Creates a /cache symlink to this directory.');
		o.default = '/etc/trackferry/cache';
		o.rmempty = false;

		o = s.option(form.Value, 'listen', _('Web & speaker media port'));
		o.description = _('e.g. :18561; the TCP port is opened in the firewall automatically.');
		o.default = ':18561';
		o.rmempty = false;

		o = s.option(form.Value, 'tv_listen', _('TV port'));
		o.description = _('e.g. :18562; set to off to disable TV connections.');
		o.default = ':18562';
		o.rmempty = false;

		o = s.option(form.Value, 'public_base_url', _('Speaker media URL (optional)'));
		o.description = _('Address speakers use to fetch songs, e.g. http://192.168.1.1:18561. Leave empty to auto-fill with the local LAN IP and Web port.');
		o.default = '';

		o = s.option(form.Value, 'takeover_speakers', _('Speakers allowed for takeover'));
		o.description = _('Comma-separated name fragments; * means all, empty means none.');
		o.default = '*';

		o = s.option(form.Flag, 'cast', _('LAN casting (DLNA / Chromecast)'));
		o.default = o.enabled;

		// Optional official config.yaml fields
		o = s.option(form.Value, 'feiniu_url', _('Feiniu Music URL (optional)'));
		o.description = _('e.g. https://192.168.1.10:8443 for custom-port auto-discovery.');

		o = s.option(form.Value, 'music_dir', _('Music directory (optional)'));
		o.description = _('Maps to music_dir in config.yaml.');

		o = s.option(form.Value, 'mv_dir', _('MV directory (optional)'));
		o.description = _('Maps to mv_dir in config.yaml.');

		o = s.option(form.Value, 'ffmpeg', _('ffmpeg path (optional)'));
		o.description = _('Used for lossless-to-MP3 conversion; leave empty to use ffmpeg from PATH.');

		o = s.option(form.Value, 'holiday_url', _('Holiday calendar URL (optional)'));
		o.description = _('Fallback mirror for the holiday-cn calendar used by the music alarm; {year} is replaced with the current year.');

		// 2. Crash guard
		s = m.section(form.NamedSection, 'guard', 'guard', _('Crash Guard & Auto-Restart'));

		o = s.option(form.Flag, 'auto_restart', _('Auto-restart after crash'));
		o.description = _('When disabled, the process will not be relaunched after an abnormal exit.');
		o.default = o.enabled;

		o = s.option(form.Value, 'crash_threshold', _('Crash threshold (count)'));
		o.description = _('Stop auto-restarting after this many abnormal exits within the window.');
		o.datatype = 'uinteger';
		o.min = 1;
		o.default = '5';

		o = s.option(form.Value, 'crash_window', _('Crash statistics window (seconds)'));
		o.description = _('Only crashes within this period are counted.');
		o.datatype = 'uinteger';
		o.min = 10;
		o.default = '300';

		o = s.option(form.Value, 'restart_delay', _('Auto-restart delay (seconds)'));
		o.datatype = 'uinteger';
		o.min = 0;
		o.default = '3';

		o = s.option(form.Value, 'max_retries', _('Max consecutive restarts'));
		o.description = _('0 means unlimited (only bounded by the crash threshold).');
		o.datatype = 'uinteger';
		o.min = 0;
		o.default = '10';

		// 3. Firewall
		s = m.section(form.NamedSection, 'firewall', 'firewall', _('Firewall'));

		o = s.option(form.Flag, 'auto_open', _('Open ports automatically on apply'));
		o.description = _('Adds Web/TV TCP and 5353/1900 UDP rules to /etc/config/firewall.');
		o.default = o.enabled;

		o = s.option(form.Value, 'src_zone', _('Source zone'));
		o.description = _('Usually "lan"; use * for any zone.');
		o.default = 'lan';

		return m.render().then(function(mapNode) {
			return E('div', { 'class': 'tf-wrap' }, [ tf.hero(
				_('TrackFerry · Settings'),
				_('Configure paths, ports, TrackFerry options, crash protection and firewall rules.'),
				'CF'
			), mapNode ]);
		});
	},

	handleSave: function(ev) {
		return this.super('handleSave', [ev]);
	},

	handleSaveApply: function(ev) {
		var self = this;
		return this.super('handleSaveApply', [ev]).then(function() {
			return tf.callCtl(['apply']).then(function(res) {
				tf.notify(res.msg || _('Configuration generated and applied'));
			});
		}).catch(function(e) { tf.notify(e.message, true); });
	}
});
