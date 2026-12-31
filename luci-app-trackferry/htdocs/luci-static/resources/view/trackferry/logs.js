'use strict';
'require view';
'require ui';
'require poll';
'require dom';
'require tools.trackferryui as tf';

return view.extend({
	render: function() {
		var self = this;
		tf.injectStyle();

		var linesSelect = E('select', { 'class': 'cbi-input-select', 'id': 'tf-log-lines' }, [
			E('option', { 'value': '200' }, ['200']),
			E('option', { 'value': '500', 'selected': 'selected' }, ['500']),
			E('option', { 'value': '1000' }, ['1000']),
			E('option', { 'value': '2000' }, ['2000'])
		]);

		// 来源默认只看程序运行日志；各来源分别向后端读取，避免大量服务事件挤掉运行日志
		var srcSelect = E('select', { 'class': 'cbi-input-select', 'id': 'tf-log-src' }, [
			E('option', { 'value': 'runtime', 'selected': 'selected' }, [_('Runtime')]),
			E('option', { 'value': 'service' }, [_('Service events')]),
			E('option', { 'value': 'control' }, [_('LuCI actions')]),
			E('option', { 'value': 'update' }, [_('Update & download')]),
			E('option', { 'value': '' }, [_('All sources')])
		]);
		srcSelect.addEventListener('change', function() { self.refreshLogs(); });

		var levelSelect = E('select', { 'class': 'cbi-input-select', 'id': 'tf-log-level' }, [
			E('option', { 'value': '' }, [_('All levels')]),
			E('option', { 'value': 'debug' }, [_('Debug')]),
			E('option', { 'value': 'info' }, [_('Info')]),
			E('option', { 'value': 'warn' }, [_('Warn')]),
			E('option', { 'value': 'error' }, [_('Error')])
		]);
		levelSelect.addEventListener('change', function() { self.renderLog(); });

		var searchInput = E('input', {
			'class': 'cbi-input-text',
			'id': 'tf-log-q',
			'type': 'search',
			'placeholder': _('Search keyword'),
			'style': 'max-width:170px'
		});
		searchInput.addEventListener('input', function() { self.renderLog(); });

		var autoToggle = E('label', { 'style': 'display:inline-flex;align-items:center;gap:5px;font-size:13px' }, [
			E('input', { 'type': 'checkbox', 'id': 'tf-log-auto', 'checked': 'checked' }, []),
			_('Auto-refresh')
		]);

		var body = E('div', { 'class': 'tf-wrap' }, [
			tf.hero(
				_('TrackFerry · Runtime Logs'),
				_('TrackFerry logs are loaded one source at a time: program runtime log, daemon events, LuCI actions and download/update records.'),
				'LOG'
			),

			tf.panel(_('Crash Guard & Auto-Restart'), [
				E('table', { 'class': 'table tf-table' }, [
					tf.row(_('Crashes in Window'), E('span', { 'id': 'tf-crashes' }, ['-'])),
					tf.row(_('Window / Threshold'), E('span', { 'id': 'tf-window' }, ['-'])),
					tf.row(_('Restart Delay / Max Retries'), E('span', { 'id': 'tf-restart' }, ['-'])),
					tf.row(_('Consecutive Restarts / Auto-Restart'), E('span', { 'id': 'tf-consec' }, ['-'])),
					E('tr', {}, [ E('td', {}, []), E('td', {}, [
						tf.btn(_('Reset Crash Stats'), 'cbi-button-neutral', ui.createHandlerFn(this, function() { return self.resetCrash(); }))
					]) ])
				])
			]),

			tf.panel(_('Logs'), [
				E('div', { 'class': 'tf-log-tools', 'style': 'margin-bottom:10px' }, [
					E('span', { 'style': 'font-size:13px' }, [_('Source')]),
					srcSelect,
					E('span', { 'style': 'font-size:13px' }, [_('Level')]),
					levelSelect,
					searchInput,
					E('span', { 'style': 'font-size:13px' }, [_('Lines')]),
					linesSelect,
					autoToggle,
					tf.btn(_('Refresh'), 'cbi-button-neutral', ui.createHandlerFn(this, function() { return self.refreshLogs(true); })),
					tf.btn(_('Clear Logs'), 'cbi-button-negative', ui.createHandlerFn(this, function() { return self.clearLogs(); }))
				]),
				E('pre', { 'class': 'tf-log', 'id': 'tf-logs' }, [_('Loading…')]),
				E('div', { 'class': 'tf-note', 'id': 'tf-log-stat', 'style': 'margin:6px 0 0' }, ['-']),
				E('div', { 'class': 'tf-note', 'id': 'tf-log-srcinfo', 'style': 'margin:2px 0 0' }, ['']),
				E('p', { 'class': 'tf-note' }, [
					_('Pick one source to load only its log (keeps the page light); “All sources” merges them by time. Filter by level or keyword within the loaded source.')
				])
			])
		]);

		this.node = body;
		this.linesSelect = linesSelect;
		this.srcSelect = srcSelect;
		this.levelSelect = levelSelect;
		this.searchInput = searchInput;
		this.autoToggle = autoToggle;
		this.entries = null;
		this.meta = null;
		linesSelect.addEventListener('change', function() { self.refreshLogs(); });
		this.refreshLogs();
		poll.add(function() {
			if (!tf.alive(self.node) || tf.authExpired()) return;
			if (self.autoToggle && self.autoToggle.checked)
				return self.refreshLogs();
		}, 5);
		return body;
	},

	refreshLogs: function(manual) {
		var self = this;
		if (self._refreshing) return Promise.resolve();
		self._refreshing = true;
		var lines = (self.linesSelect && self.linesSelect.value) || '500';
		var srcSel = (self.srcSelect && self.srcSelect.value) || '';
		return Promise.all([
			tf.callCtl(['logs', lines, srcSel || 'all']),
			tf.callCtl(['status']).catch(function() { return null; })
		]).then(function(r) {
			var res = r[0];
			if (!tf.alive(self.node)) return;
			if (r[1]) self.applyCrash(r[1]);
			self.meta = {
				events_file: res.events_file || '',
				console_file: res.console_file || '',
				service_file: res.service_file || '',
				control_file: res.control_file || '',
				update_file: res.update_file || '',
				console_included: !!res.console_included,
				truncated: !!res.truncated,
				source: res.source || srcSel || 'all'
			};
			var raw = res.log || '';
			var rows = raw.split('\n');
			var arr = [];
			if (res.format === 'jsonl') {
				for (var i = 0; i < rows.length; i++) {
					var ln = rows[i].trim();
					if (!ln) continue;
					try { arr.push(JSON.parse(ln)); } catch (e) { /* 忽略损坏行 */ }
				}
			} else {
				for (var j = 0; j < rows.length; j++) {
					if (rows[j]) arr.push({ time: '', level: '', topic: '', message: rows[j] });
				}
			}
			self.entries = arr;
			self.renderLog();
		}).catch(function(e) {
			// 会话过期：只提示一次并停止自动刷新，避免每 5 秒弹一次错误通知
			if (tf.isAuthError(e)) {
				if (self.autoToggle) self.autoToggle.checked = false;
				if (manual && !tf.markAuthExpired()) tf.notify(e.message, true);
				return;
			}
			var now = Date.now();
			if (!manual && self._lastErrAt && now - self._lastErrAt < 30000 && e.message === self._lastErrMsg) return;
			self._lastErrAt = now;
			self._lastErrMsg = e.message;
			tf.notify(e.message, true);
		}).then(function() { self._refreshing = false; });
	},

	fmtTime: function(t) {
		var m = String(t || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2}:\d{2})/);
		return m ? m[2] + '-' + m[3] + ' ' + m[4] : (t || '');
	},

	levelLabel: function(lv) {
		switch (lv) {
			case 'debug': return _('Debug');
			case 'info': return _('Info');
			case 'warn': return _('Warn');
			case 'error': return _('Error');
		}
		return lv || '';
	},

	lineNode: function(e) {
		var lv = e.level ? this.levelLabel(e.level) : '';
		var parts = [];
		if (e.time) parts.push(this.fmtTime(e.time));
		if (lv) parts.push(lv);
		if (e.message) parts.push(e.message);
		if (e.attrs) {
			for (var k in e.attrs)
				parts.push(k + '=' + e.attrs[k]);
		}
		var cls = 'tf-log-line' + (e.level ? ' tf-lv-' + e.level : '');
		return E('div', { 'class': cls }, [ parts.join('  ') ]);
	},

	// 日志来源分类：控制=LuCI 操作，服务=守护进程事件，更新=下载/更新记录，其余均为程序运行日志
	srcOf: function(e) {
		var t = (e && e.topic) || '';
		if (t === '更新') return 'update';
		if (t === '控制') return 'control';
		if (t === '服务') return 'service';
		return 'runtime';
	},

	// 来源统计：便于确认各来源是否真的读到内容
	updateStat: function(entries, shown) {
		var n = this.node;
		if (!n) return;
		var el = n.querySelector('#tf-log-stat');
		if (!el) return;
		var c = { runtime: 0, service: 0, control: 0, update: 0 };
		for (var i = 0; i < entries.length; i++) {
			var k = this.srcOf(entries[i]);
			c[k] = (c[k] || 0) + 1;
		}
		var txt = _('Total %d').replace('%d', entries.length) +
			(shown !== entries.length ? ' · ' + _('Showing %d').replace('%d', shown) : '');
		// 合并视图才显示各来源条数；单选来源时只显示该来源的条数
		if (!((this.srcSelect && this.srcSelect.value) || '')) {
			txt += ' · ' + _('Runtime') + ' ' + c.runtime +
				' · ' + _('Service events') + ' ' + c.service +
				' · ' + _('LuCI actions') + ' ' + c.control +
				' · ' + _('Update & download') + ' ' + c.update;
		}
		el.textContent = txt;
	},

	// 日志来源信息：告诉用户在读哪个文件，便于确认程序内部日志是否已接入
	updateSrcInfo: function() {
		var n = this.node;
		if (!n) return;
		var el = n.querySelector('#tf-log-srcinfo');
		if (!el) return;
		var m = this.meta || {};
		var src = m.source || '';
		var parts = [];
		if (src === 'service') {
			if (m.service_file) parts.push(_('Daemon events: ') + m.service_file);
		} else if (src === 'control') {
			if (m.control_file) parts.push(_('LuCI actions log: ') + m.control_file);
		} else if (src === 'update') {
			if (m.update_file) parts.push(_('Update log: ') + m.update_file);
		} else {
			if (m.events_file)
				parts.push(_('Program log: ') + m.events_file);
			else
				parts.push(_('events.jsonl not found; showing program console output only.'));
			if (m.console_included && m.console_file)
				parts.push(_('Console output: ') + m.console_file);
		}
		if (m.truncated)
			parts.push(_('Log is large; only the latest entries are shown.'));
		el.textContent = parts.join('  ·  ');
	},

	renderLog: function() {
		var self = this, n = self.node;
		if (!n) return;
		var pre = n.querySelector('#tf-logs');
		if (!pre) return;
		var entries = self.entries || [];
		var src = (self.srcSelect && self.srcSelect.value) || '';
		var level = (self.levelSelect && self.levelSelect.value) || '';
		var q = ((self.searchInput && self.searchInput.value) || '').trim().toLowerCase();
		var out = [];
		for (var i = 0; i < entries.length; i++) {
			var e = entries[i];
			if (src && self.srcOf(e) !== src) continue;
			if (level && e.level !== level) continue;
			if (q) {
				var hay = ((e.message || '') + ' ' + (e.topic || '') + ' ' + JSON.stringify(e.attrs || {})).toLowerCase();
				if (hay.indexOf(q) < 0) continue;
			}
			out.push(e);
		}
		self.updateStat(entries, out.length);
		self.updateSrcInfo();
		if (!out.length) {
			dom.content(pre, [ E('span', { 'class': 'tf-note' }, [
				entries.length ? _('No matching log entries') : _('No logs yet. Start the service first.')
			]) ]);
			return;
		}
		var nearBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;
		dom.content(pre, out.map(function(e) { return self.lineNode(e); }));
		if (nearBottom || !self._scrolled) {
			pre.scrollTop = pre.scrollHeight;
			self._scrolled = true;
		}
	},

	applyCrash: function(s) {
		var n = this.node;
		if (!n || !s) return;
		var e, reason = s.halt_reason || '';
		// 仅把 “(已达上限)” 标在真正触发的保护条件上：
		// reasons: window=窗口内崩溃超阈值, retries=达到最大连续重启次数
		if ((e = n.querySelector('#tf-crashes')))
			e.textContent = s.crashes + ' / ' + s.crash_threshold + (reason === 'window' ? ' ' + _('(limit reached)') : '');
		if ((e = n.querySelector('#tf-window')))
			e.textContent = s.crash_window + 's / ' + s.crash_threshold + ' ' + _('times');
		if ((e = n.querySelector('#tf-restart')))
			e.textContent = s.restart_delay + 's / ' + (s.max_retries || _('unlimited'));
		if ((e = n.querySelector('#tf-consec')))
			e.textContent = s.consecutive_restarts + ' / ' + (s.auto_restart ? _('On') : _('Off')) +
				(reason === 'retries' ? ' ' + _('(limit reached)') : '');
	},

	resetCrash: function() {
		var self = this;
		return tf.callCtl(['reset-crash']).then(function(res) {
			tf.notify(res.msg, res.ok === false);
			return self.refreshLogs();
		}).catch(function(e) { tf.notify(e.message, true); });
	},

	clearLogs: function() {
		var self = this;
		return tf.callCtl(['clear-logs']).then(function(res) {
			tf.notify(res.msg, res.ok === false);
			return self.refreshLogs();
		}).catch(function(e) { tf.notify(e.message, true); });
	}
});
