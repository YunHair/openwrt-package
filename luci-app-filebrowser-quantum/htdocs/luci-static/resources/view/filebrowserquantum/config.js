'use strict';
'require view';
'require filebrowserquantum/common as C';

// 基本设置页负责的 UCI 键（架构与更新相关键在「下载更新」页）
var KEYS = [
	'port', 'source_path', 'binpath', 'configdir',
	'respawn_threshold', 'respawn_timeout', 'respawn_retry', 'delay'
];

var api = {
	settings:  C.rpc('get_settings'),
	save:      C.rpc('save_settings', KEYS),
	applyRun:  C.rpc('apply_runtime', ['changed']),
	setPwd:    C.rpc('set_admin_password', ['password'])
};

// 管理员密码输入框放在模块外会被复用，因此在 render 内创建
function buildPwdInput() {
	return E('input', {
		type: 'password',
		id: '_f_admin_password',
		'class': 'fbq-input fbq-input--pwd',
		autocomplete: 'new-password',
		placeholder: C.T('At least 8 chars')
	});
}

return view.extend({
	handleSave: function() { return this._save(); },
	handleSaveApply: null,
	handleReset: function() { location.reload(); },

	load: function() {
		return Promise.all([
			L.resolveDefault(api.settings(), {})
		]);
	},

	_save: function() {
		var self = this;
		var pwdEl = document.getElementById('_f_admin_password');
		var pwd = pwdEl ? (pwdEl.value || '').trim() : '';
		var before = self._cfg || {};

		var values = {};
		KEYS.forEach(function(k) { values[k] = String(C.fval(k)).trim(); });

		// 数字项去掉前导零/空白，避免后端规范化后回读值与提交值不一致
		['port', 'respawn_threshold', 'respawn_timeout', 'respawn_retry', 'delay'].forEach(function(k) {
			var n = parseInt(values[k], 10);
			values[k] = isNaN(n) ? values[k] : String(n);
		});

		function done(r) {
			if (!r || !r.ok) {
				C.showToast({
					ok: false,
					title: C.T('Save Failed'),
					msg: (r && r.msg) ? r.msg : C.T('Please check the input and try again.'),
					timeout: 0
				});
				return;
			}

			if (pwdEl) pwdEl.value = '';
			self._cfg = values;

			var warn = (r.warn === 'binary_missing');

			if (!pwd) {
				C.showToast({
					ok: true,
					title: C.T('Saved'),
					msg: warn
						? C.T('Saved. No binary at the new path yet — it will be downloaded when the service starts.')
						: C.T('Settings saved successfully.'),
					timeout: warn ? 0 : 2000
				});
				return;
			}

			// 密码非空时单独提交（后端会停服务 → 改密码 → 启服务）
			return api.setPwd(pwd).then(function(r2) {
				var pwdOk = r2 && r2.result === true;
				C.showToast({
					ok: pwdOk,
					title: pwdOk ? C.T('Saved') : C.T('Save Failed'),
					msg: pwdOk
						? C.T('Settings and admin password saved. The service restarted.')
						: C.saveMessage(r2),
					timeout: pwdOk ? 2200 : 0
				});
			});
		}

		return C.commitSettings({
			values: values,
			before: before,
			save: function(v) {
				return api.save.apply(null, KEYS.map(function(k) { return v[k]; }));
			},
			apply: function(changed) {
				return api.applyRun(changed.join(','));
			},
			read: function() { return L.resolveDefault(api.settings(), {}); }
		}).then(done).catch(function(e) {
			C.showToast({
				ok: false,
				title: C.T('Save Failed'),
				msg: (e && e.message) ? e.message : C.T('Request failed, please try again.'),
				timeout: 0
			});
		});
	},

	render: function(data) {
		var self = this;
		var cfg = data[0] || {};
		self._cfg = cfg;

		var descThreshold = E('span', {}, '');
		var descTimeout   = E('span', {}, '');
		var descRetry     = E('span', {}, '');

		function fmtThreshold(v) {
			var n = parseInt(v, 10) || 0;
			return n === 0
				? C.T('Uptime above 0s always resets the retry counter')
				: C.fmt(C.T('Retry counter resets when uptime exceeds %ss'), n);
		}
		function fmtTimeout(v) {
			return C.fmt(C.T('Wait %ss before restarting after a crash'), parseInt(v, 10) || 0);
		}
		function fmtRetry(v) {
			var n = parseInt(v, 10) || 0;
			return n === 0
				? C.T('Unlimited retries')
				: C.fmt(C.T('Stop after %s restart(s)'), n);
		}

		descThreshold.textContent = fmtThreshold(cfg.respawn_threshold || '3600');
		descTimeout.textContent   = fmtTimeout(cfg.respawn_timeout || '30');
		descRetry.textContent     = fmtRetry(cfg.respawn_retry || '5');

		// 初始密码提示：插件只在首次建库时把默认密码写进 config.yaml，
		// 建库完成后由 init 脚本移除，因此首次登录不需要先来这里设密码。
		var defPwd = String(cfg.default_password || 'admin888');
		var pwdDesc = E('span', {}, [
			E('b', {}, C.fmt(C.T('Initial password: %s'), defPwd)),
			' ',
			C.T('(fresh install only; log in with it directly - no need to set a password here. Ignore this if you have already changed it.)'),
			' ',
			C.T('Leave blank to keep the current password. Minimum 8 characters. The service restarts after saving.')
		]);

		// 密码框缩短，说明文字仍按普通表单行排在输入框下方
		var pwdRow = C.buildFormRow('custom', 'admin_password', C.T('Set New Password'),
			null,
			pwdDesc,
			buildPwdInput());
		pwdRow.classList.add('is-wide');

		// 两栏排布：短字段并排，长说明的密码项独占一行
		var grid = E('div', { 'class': 'fbq-form-grid' }, [
			C.buildFormRow('text', 'port', C.T('Web UI Port'),
				cfg.port || '8080',
				C.T('Listen port of the FileBrowser web interface. Takes effect after saving.'),
				{ inputmode: 'numeric' }),
			C.buildFormRow('text', 'source_path', C.T('Data Directory'),
				cfg.source_path || '/mnt',
				C.T('Root directory shared by FileBrowser (server.sources[].path).'),
				{ placeholder: '/mnt' }),
			C.buildFormRow('text', 'binpath', C.T('Binary Path'),
				cfg.binpath || '/usr/bin/filebrowser',
				C.T('Full path to the FileBrowser executable.'),
				{ placeholder: '/usr/bin/filebrowser' }),
			C.buildFormRow('text', 'configdir', C.T('Config Directory'),
				cfg.configdir || '/etc/filebrowser',
				C.T('Directory holding config.yaml and the database.'),
				{ placeholder: '/etc/filebrowser' }),
			pwdRow,
			C.buildFormRow('number', 'respawn_threshold', C.T('Crash Threshold (s)'),
				cfg.respawn_threshold || '3600', descThreshold,
				{ min: '0' }),
			C.buildFormRow('number', 'respawn_timeout', C.T('Respawn Delay (s)'),
				cfg.respawn_timeout || '30', descTimeout,
				{ min: '0' }),
			C.buildFormRow('number', 'respawn_retry', C.T('Max Retries'),
				cfg.respawn_retry || '5', descRetry,
				{ min: '0' }),
			C.buildFormRow('number', 'delay', C.T('Delayed Start (s)'),
				cfg.delay || '60',
				C.T('Delay before starting after boot (only when uptime < 120s).'),
				{ min: '0' })
		]);

		var mapEl = E('div', { 'class': 'cbi-map fbq-page' }, [
			E('h2', {}, C.T('Basic Settings')),
			C.buildCard(null, [grid])
		]);

		C.initThemeButton();

		// 阈值提示随输入实时更新
		window.setTimeout(function() {
			var bind = function(id, desc, fn) {
				var el = mapEl.querySelector('#' + id);
				if (!el) return;
				el.addEventListener('input', function() {
					desc.textContent = fn(this.value);
				});
			};
			bind('_f_respawn_threshold', descThreshold, fmtThreshold);
			bind('_f_respawn_timeout', descTimeout, fmtTimeout);
			bind('_f_respawn_retry', descRetry, fmtRetry);
		}, 0);

		return mapEl;
	}
});
