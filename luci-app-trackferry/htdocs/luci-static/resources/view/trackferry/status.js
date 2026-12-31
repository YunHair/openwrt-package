'use strict';
'require view';
'require fs';
'require ui';
'require poll';
'require dom';
'require tools.trackferryui as tf';

return view.extend({
	render: function() {
		var self = this;
		tf.injectStyle();

		var body = E('div', { 'class': 'tf-wrap' }, [
			tf.hero(
				_('TrackFerry · Status'),
				_('LuCI frontend + official Linux binary mode; live process states and resources.'),
				'TF'
			),

			E('div', { 'class': 'tf-grid' }, [
				tf.card(_('Current State'), '-', 'tf-state', '#1e88e5', _('PID')),
				tf.card(_('CPU Usage'), '-', 'tf-cpu', '#7c4dff'),
				tf.card(_('Memory Usage'), '-', 'tf-mem', '#26c6a2', _('of RAM')),
				tf.card(_('Processes / Threads'), '-', 'tf-proc', '#f59e0b'),
				tf.card(_('Uptime'), '-', 'tf-uptime', '#14b8a6'),
				tf.card(_('Current Version'), '-', 'tf-version', '#3b82f6', _('installed'))
			]),

			E('div', { 'class': 'tf-actions' }, [
				tf.btn(_('Start'), 'cbi-button-positive', ui.createHandlerFn(this, function() { return self.action('start'); })),
				tf.btn(_('Stop'), 'cbi-button-negative', ui.createHandlerFn(this, function() { return self.action('stop'); })),
				tf.btn(_('Restart'), 'cbi-button-action', ui.createHandlerFn(this, function() { return self.action('restart'); })),
				tf.btn(_('Show Setup Code'), 'cbi-button-neutral', ui.createHandlerFn(this, function() { return self.showSetupCode(); })),
				tf.btn(_('Refresh Now'), 'cbi-button-neutral', ui.createHandlerFn(this, function() { return self.refresh(); }))
			]),

			tf.panel(_('Runtime Information'), [
				E('table', { 'class': 'table tf-table' }, [
					tf.row(_('Web Admin URL'), E('span', { 'id': 'tf-weburl' }, ['-'])),
					tf.row(_('Port / TV Port'), E('span', { 'id': 'tf-ports' }, ['-'])),
					tf.row(_('Speaker Media URL'), E('span', { 'id': 'tf-publicurl' }, ['-'])),
					tf.row(_('Detected Architecture'), E('span', { 'id': 'tf-arch' }, ['-'])),
				tf.row(_('Binary Path'), E('span', { 'id': 'tf-binpath' }, ['-'])),
				tf.row(_('Config Directory'), E('span', { 'id': 'tf-cfgdir' }, ['-'])),
				tf.row(_('Data Directory'), E('span', { 'id': 'tf-datadir' }, ['-'])),
				tf.row(_('Cache Directory'), E('span', { 'id': 'tf-cachedir' }, ['-']))
				])
			])
		]);

		this.node = body;
		this.refresh();
		poll.add(function() {
			if (!tf.alive(self.node) || tf.authExpired()) return;
			return self.refresh();
		}, 5);
		return body;
	},

	action: function(act) {
		var self = this;
		return tf.callCtl([act]).then(function(res) {
			tf.notify(res.msg || act, res.ok === false);
			return self.refresh();
		}).catch(function(e) { tf.notify(e.message, true); });
	},

	refresh: function() {
		var self = this;
		return Promise.all([ tf.callCtl(['status']), tf.callCtl(['ports']) ]).then(function(r) {
			var s = r[0], p = r[1], n = self.node;
			if (!n) return;
			var stateText = s.running ? _('Running') : (s.state === 'crashed' ? _('Crash Guard Triggered') : _('Stopped'));
			var stateKind = s.running ? 'ok' : (s.state === 'crashed' ? 'err' : 'warn');
			var stateEl = n.querySelector('#tf-state');
			dom.content(stateEl, [ tf.badge(stateText, stateKind) ]);
			if (stateEl.nextSibling)
				stateEl.nextSibling.textContent = (s.pid ? _('PID') + ' ' + s.pid : '');

			n.querySelector('#tf-cpu').textContent = Number(s.cpu).toFixed(1) + '%';
			var memEl = n.querySelector('#tf-mem');
			memEl.textContent = tf.fmtMem(s.rss_kb);
			if (memEl.nextSibling)
				memEl.nextSibling.textContent = (s.mem_pct || '0') + '% ' + _('of RAM');
			n.querySelector('#tf-proc').textContent = s.processes + ' / ' + s.threads;
			n.querySelector('#tf-uptime').textContent = s.uptime;
			n.querySelector('#tf-version').textContent = s.version || _('Not installed');

			var url = 'http://' + location.hostname + ':' + p.web_port;
			dom.content(n.querySelector('#tf-weburl'), [
				E('a', { 'href': url, 'target': '_blank', 'rel': 'noopener' }, [url]),
				' ', E('small', {}, ['(' + p.src_zone + ' ' + _('open') + ')'])
			]);
			n.querySelector('#tf-ports').textContent = s.listen + ' / ' + s.tv_listen;
			n.querySelector('#tf-publicurl').textContent = s.public_base_url || _('Not set');
			n.querySelector('#tf-arch').textContent = s.arch + ((s.release_version && s.release_version !== 'latest') ? ' · ' + s.release_version : '');
			n.querySelector('#tf-binpath').textContent = s.binary || '-';
			n.querySelector('#tf-cfgdir').textContent = s.config_dir || '-';
			n.querySelector('#tf-datadir').textContent = s.data_dir || '-';
			n.querySelector('#tf-cachedir').textContent = s.cache_dir || '-';

		}).catch(function(e) {
			if (tf.isAuthError(e)) {
				tf.markAuthExpired();
				return;
			}
			var el = self.node && self.node.querySelector('#tf-state');
			if (el) el.textContent = _('Failed to fetch status:') + e.message;
		});
	},

	showSetupCode: function() {
		return tf.callCtl(['setup-code']).then(function(res) {
			var nodes = [
				E('p', {}, [_('Open the admin URL and enter this code to set the admin password; it becomes invalid afterwards.')]),
				E('pre', { 'class': 'tf-log' }, [res.output || _('No output; make sure the service is running.')])
			];
			if (res.reset_cmd) {
				nodes.push(E('p', { 'class': 'tf-note' }, [
					_('If the admin password is already set, log in directly. To reset it in binary mode, run:'),
					E('br'),
					E('code', {}, [res.reset_cmd])
				]));
			}
			nodes.push(E('div', { 'class': 'right', 'style': 'margin-top:12px' }, [
				tf.btn(_('Close'), 'cbi-button-neutral', ui.hideModal)
			]));
			ui.showModal(_('First-Time Setup Code'), [E('div', { 'class': 'tf-wrap' }, nodes)]);
		}).catch(function(e) { tf.notify(e.message, true); });
	}
});
