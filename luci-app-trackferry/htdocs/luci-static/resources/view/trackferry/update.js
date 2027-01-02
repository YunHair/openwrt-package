'use strict';
'require view';
'require ui';
'require uci';
'require form';
'require poll';
'require dom';
'require tools.trackferryui as tf';

return view.extend({
	load: function() {
		return Promise.all([ uci.load('trackferry') ]);
	},

	render: function() {
		var self = this;
		tf.injectStyle();

		var m = new form.Map('trackferry', null, null);
		var s = m.section(form.NamedSection, 'update', 'update', null);
		var o;

		o = s.option(form.Flag, 'auto_update', _('Auto-update binary'));
		o.description = _('Periodically check GitHub for updates; downloads, verifies, installs and restarts when a new release is found. Temporary files are cleaned up automatically.');
		o.default = o.disabled;

		o = s.option(form.Value, 'check_days', _('Check interval (days)'));
		o.datatype = 'uinteger';
		o.min = 1;
		o.default = '1';
		o.depends('auto_update', '1');

		o = s.option(form.Value, 'check_time', _('Check time (HH:MM)'));
		o.description = _('24-hour daily time to perform the scheduled check, e.g. 03:00.');
		o.default = '03:00';
		o.depends('auto_update', '1');

		o = s.option(form.Value, 'gh_proxy', _('GitHub mirror prefix'));
		o.description = _('Mirror root ending with /, e.g. https://ghfast.top/ ; used for both API and release downloads.');

		var relSelect = E('select', { 'class': 'cbi-input-select', 'id': 'tf-release-select' }, [
			E('option', { 'value': '' }, [_('Select a release')])
		]);
		var archSelect = E('select', { 'class': 'cbi-input-select', 'id': 'tf-arch-select' }, [
			E('option', { 'value': 'auto' }, [_('Auto-detect')]),
			E('option', { 'value': 'amd64' }, ['amd64']),
			E('option', { 'value': 'arm64' }, ['arm64']),
			E('option', { 'value': 'armv7' }, ['armv7'])
		]);

		var body = E('div', { 'class': 'tf-wrap' }, [
			tf.hero(
				_('TrackFerry · Download & Update'),
				_('Download the official Linux binary from GitHub Releases with architecture detection, mirror acceleration and resumable transfers.'),
				'UP'
			),

			tf.panel(_('Installed Information'), [
				E('table', { 'class': 'table tf-table' }, [
					tf.row(_('Current Version'), E('span', { 'id': 'tf-cur-ver' }, ['-'])),
					tf.row(_('Architecture'), E('span', { 'id': 'tf-cur-arch' }, ['-'])),
					tf.row(_('Binary Path'), E('span', { 'id': 'tf-cur-bin' }, ['-']))
				])
			]),

			E('div', { 'id': 'tf-update-form' }),

			tf.panel(_('Download & Install'), [
				E('table', { 'class': 'table tf-table' }, [
					tf.row(_('Release version'), E('div', { 'class': 'tf-inline' }, [
						relSelect,
						E('span', { 'id': 'tf-rel-hint', 'class': 'tf-note', 'style': 'margin:0' }, ['-'])
					])),
					tf.row(_('Target Architecture'), archSelect)
				]),
				E('div', { 'class': 'tf-actions', 'style': 'margin-top:12px;margin-bottom:0' }, [
					tf.btn(_('Fetch Release List'), 'cbi-button-neutral', ui.createHandlerFn(this, function() { return self.loadReleases(true); })),
					tf.btn(_('Download & Install Selected'), 'cbi-button-positive', ui.createHandlerFn(this, function() { return self.startDownload(); })),
					tf.btn(_('Cancel Download'), 'cbi-button-negative', ui.createHandlerFn(this, function() { return self.cancelDownload(); })),
					E('a', {
						'class': 'cbi-button cbi-button-neutral',
						'href': 'https://github.com/madrays/trackferry/releases',
						'target': '_blank', 'rel': 'noopener'
					}, [_('Official Releases')])
				]),
				E('div', { 'class': 'tf-note', 'id': 'tf-dl-msg', 'style': 'margin:14px 0 8px' }, ['-']),
				E('div', { 'class': 'tf-bar-row' }, [
					E('span', { 'id': 'tf-dl-status' }, [_('Idle')]),
					E('span', { 'id': 'tf-dl-pct' }, ['0%'])
				]),
				E('div', { 'class': 'tf-progress' },
					E('div', { 'id': 'tf-dl-bar', 'class': 'tf-progress-bar' }, [])
				),
				E('div', { 'id': 'tf-dl-detail', 'class': 'tf-note' }, ['-']),
				E('p', { 'class': 'tf-note', 'style': 'margin:10px 0 0' }, [
					_('Download and update logs are shown on the Runtime Logs page.')
				])
			])
		]);

		this.node = body;
		this.relSelect = relSelect;
		this.archSelect = archSelect;
		archSelect.addEventListener('change', function() {
			self.persistArch(archSelect.value || 'auto');
		});
		this.refresh();
		this.refreshProgress();
		this.loadReleases(false);
		poll.add(function() {
			if (!tf.alive(self.node) || tf.authExpired()) return;
			return self.refreshProgress();
		}, 2);

		return m.render().then(function(mapNode) {
			var holder = body.querySelector('#tf-update-form');
			dom.content(holder, [
				tf.panel(_('Update Settings'), [ mapNode ])
			]);
			return body;
		});
	},

	handleSave: function(ev) {
		return this.super('handleSave', [ev]);
	},

	handleSaveApply: function(ev) {
		var self = this;
		// 保存并应用后调用 ctl apply：重新生成配置并把自动更新计划任务同步进 /etc/crontabs/root
		return this.super('handleSaveApply', [ev]).then(function() {
			return tf.callCtl(['apply']).then(function(res) {
				tf.notify(res.msg || _('Configuration generated and applied'));
			});
		}).catch(function(e) { tf.notify(e.message, true); });
	},

	setDlMsg: function(text) {
		var el = this.node && this.node.querySelector('#tf-dl-msg');
		if (el) el.textContent = text;
	},

	setRelHint: function(text) {
		var el = this.node && this.node.querySelector('#tf-rel-hint');
		if (el) el.textContent = text;
	},

	// 目标架构改动后立即写入 uci，避免保存/刷新页面后跳回「自动检测」
	persistArch: function(arch) {
		var self = this;
		arch = arch || 'auto';
		var prev = self._savedArch || 'auto';
		if (arch === prev) return Promise.resolve();
		self._savingArch = arch;
		self.archSelect.value = arch;
		try { uci.set('trackferry', 'update', 'arch', arch); } catch (e) { /* 忽略本地状态同步失败 */ }
		return tf.callCtl(['set-arch', arch]).then(function(res) {
			self._savingArch = null;
			if (res && res.ok === false) {
				self.archSelect.value = prev;
				try { uci.set('trackferry', 'update', 'arch', prev); } catch (e) { /* ignore */ }
				tf.notify(res.msg || _('Failed to save target architecture'), true);
				return;
			}
			self._savedArch = arch;
		}).catch(function(e) {
			self._savingArch = null;
			self.archSelect.value = prev;
			try { uci.set('trackferry', 'update', 'arch', prev); } catch (err) { /* ignore */ }
			if (tf.isAuthError(e)) return;
			tf.notify(_('Failed to save target architecture: ') + e.message, true);
		});
	},

	refresh: function() {
		var self = this;
		var rel = uci.get('trackferry', 'update', 'release_version') || '';
		var arch = uci.get('trackferry', 'update', 'arch') || 'auto';
		if (rel) self.relSelect.value = rel;
		self._savedArch = arch;
		// 正在保存目标架构时不回写，避免把刚选的架构又跳回旧值
		if (!self._savingArch) self.archSelect.value = arch;

		return tf.callCtl(['status']).then(function(s) {
			var n = self.node;
			if (!n) return;
			n.querySelector('#tf-cur-ver').textContent = s.version || _('Not installed');
			n.querySelector('#tf-cur-arch').textContent = s.arch;
			n.querySelector('#tf-cur-bin').textContent = s.binary;
		}).catch(function(e) {
			if (tf.isAuthError(e)) return;
			self.setDlMsg(e.message);
		});
	},

	applyReleases: function(res) {
		var self = this;
		var list = res.releases || [];
		var cur = self.relSelect.value || uci.get('trackferry', 'update', 'release_version') || '';
		var opts = [ E('option', { 'value': '' }, [_('Select a release')]) ];
		for (var i = 0; i < list.length; i++)
			opts.push(E('option', { 'value': list[i].tag }, [list[i].tag]));
		dom.content(self.relSelect, opts);
		for (var j = 0; j < list.length; j++) {
			if (list[j].tag === cur) { self.relSelect.value = cur; break; }
		}
		self.setRelHint(_('Fetched %d releases').replace('%d', list.length));
	},

	// 轮询后台拉取结果：只读本地缓存文件（cat），非常轻量，不会阻塞 rpcd
	pollReleases: function(before, seconds) {
		var self = this;
		var deadline = Date.now() + (seconds || 30) * 1000;
		function tick() {
			if (!tf.alive(self.node)) return Promise.resolve();
			return tf.callCtl(['releases']).then(function(res) {
				var rev = Number(res.rev) || 0;
				if (rev > before) {
					if (res.ok === false)
						self.setRelHint(res.msg || _('Failed to fetch releases'));
					else
						self.applyReleases(res);
					return;
				}
				if (Date.now() >= deadline) {
					self.setRelHint(_('Release list fetch timed out. Tap "Fetch Release List" to retry.'));
					return;
				}
				return new Promise(function(resolve) { window.setTimeout(resolve, 1500); }).then(tick);
			}).catch(function(e) {
				if (tf.isAuthError(e)) return;
				self.setRelHint(_('Failed to fetch releases: ') + e.message);
			});
		}
		return tick();
	},

	refreshReleases: function(before) {
		var self = this;
		self.setRelHint(_('Fetching release list…'));
		return tf.callCtl(['releases-refresh']).then(function(res) {
			if (res.ok === false) {
				self.setRelHint(res.msg || _('Failed to fetch releases'));
				return;
			}
			return self.pollReleases(before || 0, 40);
		}).catch(function(e) {
			if (tf.isAuthError(e)) return;
			self.setRelHint(_('Failed to fetch releases: ') + e.message);
		});
	},

	loadReleases: function(force) {
		var self = this;
		return tf.callCtl(['releases']).then(function(res) {
			var ts = Number(res.ts) || 0;
			var rev = Number(res.rev) || 0;
			if (res.releases && res.releases.length) {
				self.applyReleases(res);
				// 首次进入自动刷新过期缓存：后台静默更新，界面不等待
				if (!force && (Math.floor(Date.now() / 1000) - ts > 600) && !self._bgRefreshing) {
					self._bgRefreshing = true;
					self.refreshReleases(rev).then(function() { self._bgRefreshing = false; });
				}
				if (!force) return;
				return self.refreshReleases(rev);
			}
			if (!force && res.ok === false) {
				self.setRelHint(res.msg || _('Failed to fetch releases'));
				return;
			}
			return self.refreshReleases(rev);
		}).catch(function(e) {
			if (tf.isAuthError(e)) return;
			self.setRelHint(_('Failed to fetch releases: ') + e.message);
		});
	},

	startDownload: function() {
		var self = this;
		var ver = self.relSelect.value;
		if (!ver) {
			self.setDlMsg(_('Please select a release version first'));
			return Promise.resolve();
		}
		return tf.callCtl(['download', ver, '0', self.archSelect.value]).then(function(res) {
			self.setDlMsg(res.msg || _('Download started'));
			return self.refreshProgress();
		}).catch(function(e) {
			if (tf.isAuthError(e)) return;
			self.setDlMsg(e.message);
		});
	},

	cancelDownload: function() {
		var self = this;
		return tf.callCtl(['download-cancel']).then(function(res) {
			self.setDlMsg(res.msg);
			return self.refreshProgress();
		}).catch(function(e) { self.setDlMsg(e.message); });
	},

	refreshProgress: function() {
		var self = this;
		return tf.callCtl(['download-status']).then(function(d) {
			var n = self.node;
			if (!n) return;
			var pct = Number(d.percent) || 0;
			n.querySelector('#tf-dl-bar').style.width = pct + '%';
			n.querySelector('#tf-dl-pct').textContent = pct + '%';
			n.querySelector('#tf-dl-status').textContent =
				d.status === 'downloading' ? _('Downloading') :
				d.status === 'installing' ? _('Installing') :
				d.status === 'done' ? _('Done') :
				d.status === 'error' ? _('Failed') : _('Idle');
			n.querySelector('#tf-dl-detail').textContent =
				(d.version ? 'v' + d.version + ' · ' + d.arch + ' · ' : '') +
				tf.fmtBytes(d.downloaded) + ' / ' + (d.total ? tf.fmtBytes(d.total) : '?') +
				(d.speed ? ' · ' + d.speed : '');
			if (d.msg)
				self.setDlMsg(d.msg);
			if (d.status === 'done')
				self.refresh();
		}).catch(function() {});
	}
});
