'use strict';
'require view';
'require filebrowserquantum/common as C';

var api = {
	settings:    C.rpc('get_settings'),
	info:        C.rpc('get_system_info'),
	check:       C.rpc('get_upstream_version', ['release_type', 'arch']),
	updStat:     C.rpc('get_update_status'),
	doUpdate:    C.rpc('do_update', ['tag', 'filename']),
	autoLog:     C.rpc('get_auto_update_log', ['type']),
	cleanUpdate: C.rpc('clean_update'),
	runAuto:     C.rpc('run_auto_update'),
	autoStat:    C.rpc('get_auto_run_status'),
	saveAll:     C.rpc('save_settings', [
		'release_type', 'github_mirror', 'arch',
		'auto_update', 'update_interval', 'update_time', 'update_cron'
	]),
	applyRun:    C.rpc('apply_runtime', ['changed'])
};

var $ = function(id) { return document.getElementById(id); };

var ctx = {};      // 当前页面用到的配置快照
var pollers = {};  // 各阶段轮询器

var ARCH_OPTIONS = [
	{ v: 'auto',    l: null },   // null = 渲染时取 C.T('Auto-detect')
	{ v: 'amd64',   l: 'amd64 (x86_64)' },
	{ v: 'arm64',   l: 'arm64 (aarch64)' },
	{ v: 'armv7',   l: 'armv7' },
	{ v: 'armv6',   l: 'armv6' },
	{ v: 'riscv64', l: 'riscv64' }
];

// 与 /etc/init.d/filebrowser-quantum 里的 cron 生成逻辑保持一致，用于界面预览
function cronSpec(iv, time) {
	var m = /^(\d{1,2}):(\d{1,2})$/.exec((time || '').replace(/^\s+|\s+$/g, ''));
	var h  = m ? parseInt(m[1], 10) : 3;
	var mi = m ? parseInt(m[2], 10) : 0;
	if (isNaN(h) || h > 23) h = 3;
	if (isNaN(mi) || mi > 59) mi = 0;

	var n = parseInt(iv, 10);
	if (isNaN(n) || n < 1) n = 7;
	if (n > 365) n = 365;

	// cron 的「日/步长」无法精确表达 > 28 天，改为每天触发，由脚本判定是否到期
	if (n === 1 || n > 28) return mi + ' ' + h + ' * * *';
	return mi + ' ' + h + ' */' + n + ' * *';
}

/* ------------------- 卡片：程序更新（更新源 + 检查安装） ------------------- */
function buildUpdateCard(cfg, info) {
	var chkSel = E('select', { id: 'set_channel', 'class': 'fbq-select', style: 'min-width:150px;' }, [
		E('option', { value: 'stable' }, C.T('Stable (recommended)')),
		E('option', { value: 'beta' }, C.T('Beta (all versions)'))
	]);
	chkSel.value = (cfg.release_type === 'beta') ? 'beta' : 'stable';

	var mirrorInput = E('input', {
		type: 'text',
		id: 'set_mirror',
		'class': 'fbq-input',
		placeholder: C.T('e.g. https://ghfast.top/'),
		style: 'flex:1;min-width:200px;',
		value: cfg.github_mirror || ''
	});

	var archSel = E('select', { id: 'set_arch', 'class': 'fbq-select', style: 'min-width:180px;' },
		ARCH_OPTIONS.map(function(o) {
			return E('option', {
				value: o.v,
				selected: o.v === (cfg.arch || 'auto') ? 'selected' : null
			}, o.l || C.T('Auto-detect'));
		}));

	var sourceGroup = C.buildFormGroup(null, [
		C.buildFormRow('custom', 'set_channel', C.T('Release Channel'),
			null,
			C.T('Beta includes pre-release versions when checking upstream.'),
			chkSel),
		C.buildFormRow('custom', 'set_mirror', C.T('GitHub Acceleration Mirror'),
			null,
			E('span', {}, [
				C.T('If checking upstream times out, fill in a GitHub proxy prefix.'), E('br'),
				C.T('Common prefix ends with /, e.g. https://ghfast.top/ . Leave empty for direct access.')
			]),
			mirrorInput),
		C.buildFormRow('custom', 'set_arch', C.T('Architecture'),
			null,
			C.fmt(C.T('Leave "auto" to detect automatically (current: %s).'), info.arch || '—'),
			archSel)
	], { icon: 'sliders', first: true });

	var installGroup = C.buildFormGroup(null, [
		E('div', { 'class': 'fbq-banner-row' }, [
			E('button', {
				type: 'button',
				'class': 'fbq-btn fbq-btn-primary',
				id: 'upd_chk',
				click: function() { doCheck(); }
			}, [C.icon('refresh', 14), E('span', {}, C.T('Check Upstream'))]),
			E('span', { id: 'upd_stat', 'class': 'fbq-state' },
				C.T('Click Check Upstream to list releases for this architecture'))
		]),
		E('div', { id: 'upd_sels', 'class': 'fbq-sels', style: 'display:none;' }, [
			E('label', { 'class': 'fbq-inline-label' }, C.T('Version:')),
			E('select', { id: 'upd_tag', 'class': 'fbq-select fbq-select--tag', change: function() { selRelease(); } }),
			E('label', { 'class': 'fbq-inline-label' }, C.T('File:')),
			E('select', { id: 'upd_file', 'class': 'fbq-select fbq-select--file' }),
			E('button', {
				type: 'button',
				'class': 'fbq-btn fbq-btn-success',
				id: 'upd_do',
				click: function() { installSelected(); }
			}, [C.icon('download', 14), E('span', {}, C.T('Install Now'))])
		]),
		// 点击即安装，不再弹确认框；风险提示改在按钮下方常驻显示
		E('div', { 'class': 'fbq-form-desc', style: 'margin-top:8px;' },
			C.T('The binary will be replaced and the service restarted.')),
		E('div', { id: 'upd_bar_wrap', style: 'display:none;margin-top:10px;' }, [C.buildBar('upd_bar', 'progress')]),
		E('pre', { id: 'upd_log', 'class': 'fbq-log' })
	], { icon: 'download' });

	// 架构变化后，已列出的版本可能不适用，提示重新检查
	archSel.addEventListener('change', function() {
		if (this.value !== ctx.arch) {
			C.setVis('upd_sels', false);
			C.setState('upd_stat', C.T('Architecture changed, check upstream again'), 'idle');
		}
	});

	return C.buildCard(C.T('FileBrowser Core Update'), [sourceGroup, installGroup], { icon: 'box' });
}

/* -------------------------- 卡片：自动更新 ------------------------------ */
function buildAutoCard(cfg) {
	var runBtn = E('button', {
		type: 'button',
		id: 'auto_run_btn',
		'class': 'fbq-btn fbq-btn-success',
		click: function() { startAutoRun(); }
	}, [C.icon('play', 14), E('span', {}, C.T('Run Now'))]);

	var card = C.buildCard(C.T('Auto Update'), [
		C.buildFormRow('toggle', 'auto_update', C.T('Enable Auto Update'),
			cfg.auto_update || '0',
			C.T('Check upstream on schedule; download and install only when behind.')),
		C.buildFormRow('number', 'update_interval', C.T('Check Interval (days)'),
			cfg.update_interval || '7',
			C.T('Range: 1 – 365 days.'),
			{ style: 'width:80px;', min: '1', max: '365' }),
		C.buildFormRow('time', 'update_time', C.T('Daily Run Time'),
			cfg.update_time || '03:00',
			C.T('Time of day for the scheduled check (HH:MM).'),
			{ style: 'width:130px;' }),
		C.buildFormRow('custom', 'cron_preview', C.T('Effective Schedule'), null, null,
			E('div', { id: 'auto_cron_preview', 'class': 'fbq-form-desc' }, '…')),
		E('div', { 'class': 'fbq-banner-row', style: 'margin-top:4px;' }, [
			E('span', { id: 'auto_run_stat', 'class': 'fbq-state' }, C.T('Not running')),
			E('span', { style: 'flex:1;' }),
			runBtn
		]),
		// 点击即执行，不再弹确认框；说明改在按钮下方常驻显示
		E('div', { 'class': 'fbq-form-desc', style: 'margin-top:8px;' },
			C.T('It uses the current release channel and mirror settings. If a newer version is found it will be downloaded and installed, and the service will be restarted.')),
		E('pre', { id: 'auto_run_log', 'class': 'fbq-log' })
	], { icon: 'clock' });

	var ivIn = card.querySelector('#_f_update_interval');
	var tmIn = card.querySelector('#_f_update_time');

	function refreshPreview() {
		var el = card.querySelector('#auto_cron_preview');
		if (!el) return;
		var iv = ivIn ? ivIn.value : '7';
		var tm = tmIn ? tmIn.value : '03:00';
		var txt = C.fmt(C.T('Effective cron: %s'), cronSpec(iv, tm));
		if (parseInt(iv, 10) > 28)
			txt += ' ' + C.T('(triggers daily, the interval is enforced by the script)');
		el.textContent = txt;
	}

	[ivIn, tmIn].forEach(function(el) {
		if (!el) return;
		el.addEventListener('input', refreshPreview);
		el.addEventListener('change', refreshPreview);
	});
	refreshPreview();

	return card;
}

function autoResult(s) {
	if ((s.state || s.code) === 'error') return { text: C.taskMessage(s), kind: 'err' };
	if (s.state === 'done') return { text: C.fmt(C.T('Updated to %s'), s.version || ''), kind: 'ok' };
	if (s.state === 'uptodate') return { text: C.T('Already up to date') + (s.version ? ' (' + s.version + ')' : ''), kind: 'ok' };
	return { text: C.T('Not running'), kind: 'idle' };
}

function startAutoRun() {
	var btn = $('auto_run_btn');
	if (btn) btn.disabled = true;
	C.setState('auto_run_stat', C.T('Starting…'), 'busy');
	var lg = $('auto_run_log');
	if (lg) lg.classList.add('is-open');

	L.resolveDefault(api.runAuto(), {}).then(function(res) {
		if (!res || res.result !== 'ok') {
			if (btn) btn.disabled = false;
			C.setState('auto_run_stat', C.taskMessage(res), 'err');
			return;
		}
		pollAutoRun();
	}).catch(function() {
		if (btn) btn.disabled = false;
		C.setState('auto_run_stat', C.T('Failed to start the task'), 'err');
	});
}

function pollAutoRun() {
	if (pollers.auto) pollers.auto.stop();
	pollers.auto = C.LogPoller({
		status:   function() { return api.autoStat(); },
		textEl:   'auto_run_log',
		interval: 1500,
		maxMs:    900000,
		terminal: function(s) {
			var code = s.code || s.state || s.status;
			return code === 'done' || code === 'error' || code === 'uptodate';
		},
		onTick: function(s) {
			var code = s.code || s.state || s.status;
			if (code === 'checking' || code === 'ready' || code === 'idle')
				C.setState('auto_run_stat', C.T('Checking upstream…'), 'busy');
			else if (code === 'downloading')
				C.setState('auto_run_stat', C.T('Downloading…'), 'busy');
			else if (code === 'installing')
				C.setState('auto_run_stat', C.T('Installing…'), 'busy');
			else if (code === 'error')
				C.setState('auto_run_stat', C.taskMessage(s), 'err');
		},
		onDone: function(s) {
			var btn = $('auto_run_btn');
			if (btn) btn.disabled = false;
			var r = autoResult(s);
			C.setState('auto_run_stat', r.text, r.kind);
		}
	});
	pollers.auto.start();
}

// 页面打开时接续上一次 / 正在进行的自动更新
function loadAutoState() {
	L.resolveDefault(api.autoStat(), {}).then(function(s) {
		s = s || {};
		var code = s.code || s.state || s.status;
		if (!code || code === 'idle') return;
		if (code === 'checking' || code === 'downloading' || code === 'installing') {
			var btn = $('auto_run_btn');
			if (btn) btn.disabled = true;
			pollAutoRun();
			return;
		}
		var r = autoResult(s);
		C.setState('auto_run_stat', r.text, r.kind);
	});
}

/* ------------------------------ 检查 / 安装 ---------------------------- */
var releasesCache = [];

function doCheck() {
	var btn = $('upd_chk');
	if (btn) btn.disabled = true;
	C.setVis('upd_sels', false);
	C.setVis('upd_bar_wrap', false);
	C.setBar('upd_bar', 0);
	var lg = $('upd_log');
	if (lg) { lg.textContent = ''; lg.classList.add('is-open'); }
	C.setState('upd_stat', C.T('Checking upstream…'), 'busy');

	L.resolveDefault(api.check(ctx.release_type || 'stable', ctx.arch || 'auto'), {}).then(function(res) {
		if (!res || res.result !== 'ok') {
			if (btn) btn.disabled = false;
			C.setState('upd_stat', C.taskMessage(res), 'err');
			return;
		}
		pollUpdate('chk');
	}).catch(function() {
		if (btn) btn.disabled = false;
		C.setState('upd_stat', C.T('Failed to start the task'), 'err');
	});
}

function pollUpdate(phase) {
	if (pollers.upd) pollers.upd.stop();
	pollers.upd = C.LogPoller({
		status:   function() { return api.updStat(); },
		textEl:   'upd_log',
		bar:      (phase === 'do') ? 'upd_bar' : null,
		interval: 1200,
		// 检查：GitHub 直连失败时脚本会重试，最多约 2 分钟；
		// 下载：大文件慢速网络放宽到 15 分钟。超时后必须给出结论。
		maxMs:    (phase === 'chk') ? 150000 : 900000,
		terminal: (phase === 'chk')
			? function(s) {
				var code = s.code || s.state || s.status;
				return code === 'ready' || code === 'error';
			}
			: function(s) {
				var code = s.code || s.state || s.status;
				return code === 'done' || code === 'error' || code === 'uptodate';
			},
		onTick: function(s) {
			var code = s.code || s.state || s.status;
			if (phase === 'chk') {
				if (code === 'checking' || code === 'idle')
					C.setState('upd_stat', C.T('Checking upstream…'), 'busy');
				else if (code === 'ready')
					C.setState('upd_stat', C.fmt(C.T('Found %d version(s)'), s.count || 0), 'ok');
				else if (code === 'error')
					C.setState('upd_stat', C.taskMessage(s), 'err');
			} else {
				if (code === 'downloading' || code === 'idle')
					C.setState('upd_stat', C.T('Downloading…'), 'busy');
				else if (code === 'installing')
					C.setState('upd_stat', C.T('Installing…'), 'busy');
				else if (code === 'done')
					C.setState('upd_stat', C.fmt(C.T('Installation complete: %s'), s.version || ''), 'ok');
				else if (code === 'uptodate')
					C.setState('upd_stat', C.T('Already up to date'), 'ok');
				else if (code === 'error')
					C.setState('upd_stat', C.taskMessage(s), 'err');
			}
		},
		onDone: function(s) {
			var code = s.code || s.state || s.status;
			['upd_chk', 'upd_do'].forEach(function(id) {
				var e = $(id);
				if (e) e.disabled = false;
			});

			if (phase === 'chk') {
				if (code === 'ready') {
					releasesCache = C.parseReleases(s.releases);
					var ts = $('upd_tag');
					if (ts) {
						ts.innerHTML = '';
						releasesCache.forEach(function(r) {
							ts.appendChild(E('option', { value: r.tag }, r.tag));
						});
					}
					selRelease();
					C.setVis('upd_sels', true, 'flex');
				}
			} else if (code === 'done') {
				C.setBar('upd_bar', 100);
			}
		}
	});
	pollers.upd.start();
}

function selRelease() {
	var tv = ($('upd_tag') || {}).value;
	var fs = $('upd_file');
	if (!tv || !fs) return;
	var rel = releasesCache.filter(function(x) { return x.tag === tv; })[0];
	fs.innerHTML = '';
	fs.disabled = false;
	if (!rel || !rel.files) return;

	var best = 0;
	rel.files.forEach(function(f, i) {
		fs.appendChild(E('option', { value: f.name }, f.name));
		if (f.name === rel.best) best = i;
	});
	fs.selectedIndex = best;
}

// 「立即安装」直接执行，不再弹二次确认框
function installSelected() {
	var tag = ($('upd_tag') || {}).value;
	var fn  = ($('upd_file') || {}).value;
	if (!tag || !fn) {
		C.setState('upd_stat', C.T('Please select a version and a file first'), 'err');
		return;
	}
	installNow(tag, fn);
}

function installNow(tag, fn) {
	var btn = $('upd_do');
	if (btn) btn.disabled = true;
	C.setVis('upd_bar_wrap', true);
	C.setBar('upd_bar', 0);
	var lg = $('upd_log');
	if (lg) { lg.textContent = ''; lg.classList.add('is-open'); }
	C.setState('upd_stat', C.T('Starting…'), 'busy');

	L.resolveDefault(api.doUpdate(tag, fn), {}).then(function(res) {
		if (!res || res.result !== 'ok') {
			if (btn) btn.disabled = false;
			C.setState('upd_stat', C.taskMessage(res), 'err');
			return;
		}
		pollUpdate('do');
	}).catch(function() {
		if (btn) btn.disabled = false;
		C.setState('upd_stat', C.T('Failed to start the task'), 'err');
	});
}

/* ----------------------------- 卡片：日志 ------------------------------ */
function buildLogCard() {
	return C.buildCard(C.T('Logs'), [
		E('div', { 'class': 'fbq-banner-row' }, [
			E('button', {
				type: 'button',
				'class': 'fbq-btn fbq-btn-primary',
				click: function() { showLog(''); }
			}, [C.icon('clock', 14), E('span', {}, C.T('Auto Update Log'))]),
			E('button', {
				type: 'button',
				'class': 'fbq-btn fbq-btn-primary',
				click: function() { showLog('run'); }
			}, [C.icon('server', 14), E('span', {}, C.T('Runtime Log'))]),
			E('button', {
				type: 'button',
				'class': 'fbq-btn fbq-btn-danger',
				click: function() { confirmClean(); }
			}, [C.icon('trash', 14), E('span', {}, C.T('Clear Cache'))])
		]),
		E('pre', { id: 'auto_log', 'class': 'fbq-log' })
	], { icon: 'clock' });
}

function showLog(type) {
	L.resolveDefault(api.autoLog(type), {}).then(function(res) {
		var el = $('auto_log');
		if (!el) return;
		el.textContent = (res && res.log) ? res.log : C.T('(No log)');
		el.classList.add('is-open');
		el.scrollTop = el.scrollHeight;
	});
}

function confirmClean() {
	var doClean = function() {
		L.hideModal();
		L.resolveDefault(api.cleanUpdate(), {}).then(function(res) {
			var ok = res && res.result === 'ok';
			['upd_log', 'auto_log', 'auto_run_log'].forEach(function(id) {
				var e = $(id);
				if (e) { e.textContent = ''; e.classList.remove('is-open'); }
			});
			C.setState('auto_run_stat', C.T('Not running'), 'idle');
			C.showToast({
				ok: ok,
				title: ok ? C.T('Done') : C.T('Failed'),
				msg: ok ? C.T('Cache cleared.') : C.T('Failed to clear the cache.'),
				timeout: ok ? 2000 : 0
			});
		});
	};

	var cancelBtn = E('button', {
		type: 'button',
		'class': 'fbq-btn',
		click: function() { L.hideModal(); }
	}, [E('span', {}, C.T('Cancel'))]);

	var okBtn = E('button', {
		type: 'button',
		'class': 'fbq-btn fbq-btn-danger',
		click: doClean
	}, [C.icon('trash', 14), E('span', {}, C.T('Clear'))]);

	L.showModal(C.T('Clear Cache'), [
		E('div', { 'class': 'fbq-modal' }, [
			E('div', { 'class': 'fbq-modal-head fbq-modal-head--danger' }, [
				C.icon('trash', 20),
				E('span', {}, C.T('Clear all update cache and logs?'))
			]),
			E('p', { 'class': 'fbq-modal-note' },
				C.T('This only clears cached downloads and logs, it does not affect the current binary or configuration.')),
			E('div', { 'class': 'fbq-modal-actions' }, [cancelBtn, okBtn])
		])
	]);
}

return view.extend({
	handleSave: function() { return this._save(); },
	handleSaveApply: null,
	handleReset: function() { location.reload(); },

	load: function() {
		return Promise.all([
			L.resolveDefault(api.settings(), {}),
			L.resolveDefault(api.info(), {})
		]);
	},

	_save: function() {
		var ch = $('set_channel');
		var mi = $('set_mirror');
		var ar = $('set_arch');
		var au = $('_f_auto_update');
		var iv = $('_f_update_interval');
		var tm = $('_f_update_time');

		var newArch = ar ? ar.value : 'auto';
		var archChanged = (newArch !== ctx.arch);

		var values = {
			release_type:    ch ? ch.value : 'stable',
			github_mirror:   mi ? mi.value.trim() : '',
			arch:            newArch,
			auto_update:     (au && au.checked) ? '1' : '0',
			update_interval: iv ? iv.value : '7',
			update_time:     tm ? tm.value : '03:00',
			update_cron:     ''   // 自定义 cron 已下线，保存时清空旧值
		};

		var ivN = parseInt(values.update_interval, 10);
		values.update_interval = isNaN(ivN) ? values.update_interval : String(ivN);

		var before = ctx.before || {};

		return C.commitSettings({
			values: values,
			before: before,
			save: function(v) {
				return api.saveAll(
					v.release_type, v.github_mirror, v.arch,
					v.auto_update, v.update_interval, v.update_time, v.update_cron
				);
			},
			apply: function(changed) {
				return api.applyRun(changed.join(','));
			},
			read: function() { return L.resolveDefault(api.settings(), {}); }
		}).then(function(r) {
			if (!r || !r.ok) {
				C.showToast({
					ok: false,
					title: C.T('Save Failed'),
					msg: (r && r.msg) ? r.msg : C.T('Please check the input and try again.'),
					timeout: 0
				});
				return;
			}

			ctx.release_type = values.release_type;
			ctx.github_mirror = values.github_mirror;
			ctx.arch = newArch;
			ctx.before = values;

			if (archChanged) {
				C.setVis('upd_sels', false);
				C.setState('upd_stat', C.T('Architecture changed, check upstream again'), 'idle');
			}

			C.showToast({
				ok: true,
				title: C.T('Saved'),
				msg: C.T('Update settings saved.'),
				timeout: 2000
			});
		}).catch(function(e) {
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
		var info = data[1] || {};

		ctx.release_type = cfg.release_type || 'stable';
		ctx.github_mirror = cfg.github_mirror || '';
		ctx.arch = cfg.arch || 'auto';
		ctx.before = {
			release_type:    ctx.release_type,
			github_mirror:   ctx.github_mirror,
			arch:            ctx.arch,
			auto_update:     cfg.auto_update || '0',
			update_interval: cfg.update_interval || '7',
			update_time:     cfg.update_time || '03:00',
			update_cron:     cfg.update_cron || ''
		};

		// 两栏：程序更新 | 自动更新，日志整行
		var cols = E('div', { 'class': 'fbq-cols' }, [
			buildUpdateCard(cfg, info),
			buildAutoCard(cfg)
		]);

		var logCard = buildLogCard();
		logCard.classList.add('is-wide');

		var mapEl = E('div', { 'class': 'cbi-map fbq-page' }, [
			E('h2', {}, C.T('Update')),
			cols,
			logCard
		]);

		C.initThemeButton();
		loadAutoState();
		return mapEl;
	}
});
