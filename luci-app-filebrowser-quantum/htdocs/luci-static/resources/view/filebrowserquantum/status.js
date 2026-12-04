'use strict';
'require view';
'require poll';
'require dom';
'require filebrowserquantum/common as C';

var api = {
	status:   C.rpc('get_status'),
	settings: C.rpc('get_settings'),
	stats:    C.rpc('get_process_stats'),
	info:     C.rpc('get_system_info'),
	toggle:   C.rpc('toggle_service', ['action']),
	autoStat: C.rpc('get_auto_run_status'),
	runAuto:  C.rpc('run_auto_update')
};

function fmtUptime(sec) {
	return C.fmtDuration(sec);
}

// 二进制缺失时的引导卡片：一键下载（复用自动更新链路，自动匹配当前架构）
function buildMissingCard() {
	var logEl   = E('pre', { id: 'miss_log', 'class': 'fbq-log' });
	var barWrap = E('div', { style: 'display:none;' }, [C.buildBar('bar_missing', 'progress')]);
	var statEl  = E('span', { id: 'miss_stat', 'class': 'fbq-state' }, C.T('Not started'));
	var cardEl;

	var dlBtn = E('button', {
		type: 'button',
		'class': 'fbq-btn fbq-btn-primary',
		click: function() {
			dlBtn.disabled = true;
			barWrap.style.display = 'block';
			C.setBar('bar_missing', 0);
			C.setState('miss_stat', C.T('Starting download…'), 'busy');

			L.resolveDefault(api.runAuto(), {}).then(function(res) {
				if (!res || res.result !== 'ok') {
					dlBtn.disabled = false;
					barWrap.style.display = 'none';
					C.setState('miss_stat', C.taskMessage(res), 'err');
					return;
				}
				logEl.classList.add('is-open');
				var p = C.LogPoller({
					status:   function() { return api.autoStat(); },
					textEl:   'miss_log',
					bar:      'bar_missing',
					interval: 1500,
					terminal: function(s) {
						var code = s.code || s.state || s.status;
						return code === 'done' || code === 'error' || code === 'uptodate';
					},
					onTick: function(s) {
						var code = s.code || s.state || s.status;
						if (code === 'downloading') C.setState('miss_stat', C.T('Downloading…'), 'busy');
						else if (code === 'installing') C.setState('miss_stat', C.T('Installing…'), 'busy');
						else if (code === 'checking' || code === 'ready')
							C.setState('miss_stat', C.T('Checking upstream…'), 'busy');
					},
					onDone: function(s) {
						var code = s.code || s.state || s.status;
						if (code === 'done' || code === 'uptodate') {
							C.setBar('bar_missing', 100);
							C.setState('miss_stat', C.T('Download complete'), 'ok');
							var card = document.getElementById('missing_card');
							if (card) card.style.display = 'none';
							C.showToast({
								ok: true,
								msg: C.T('FileBrowser core downloaded successfully. Service is starting…'),
								timeout: 3000
							});
						} else {
							dlBtn.disabled = false;
							C.setState('miss_stat', C.taskMessage(s), 'err');
						}
					}
				});
				p.start();
			}).catch(function() {
				dlBtn.disabled = false;
				barWrap.style.display = 'none';
				C.setState('miss_stat', C.T('Request failed, please try again.'), 'err');
			});
		}
	}, [C.icon('download', 14), E('span', {}, C.T('Download FileBrowser Core'))]);

	cardEl = E('div', { id: 'missing_card', 'class': 'fbq-card fbq-card--warn' }, [
		E('div', { 'class': 'fbq-warn-head' }, [
			C.icon('alert', 18),
			E('span', { 'class': 'fbq-warn-title' }, C.T('FileBrowser core binary not found'))
		]),
		E('div', { 'class': 'fbq-form-desc', style: 'margin:0 0 12px;font-size:13px;' },
			C.T('The FileBrowser executable is missing. Download it to start the service, or set a custom path on the Basic Settings page.')),
		E('div', { 'class': 'fbq-banner-row' }, [dlBtn, statEl]),
		barWrap,
		logEl
	]);
	return cardEl;
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	_prevProc: 0,
	_prevTotal: 0,
	_startPending: false,
	_startPendingAt: 0,
	_startPendingUntil: 0,

	load: function() {
		this._startPending = false;
		this._startPendingAt = 0;
		this._startPendingUntil = 0;
		return Promise.all([
			L.resolveDefault(api.status(), {}),
			L.resolveDefault(api.settings(), {}),
			L.resolveDefault(api.stats(), {}),
			L.resolveDefault(api.info(), {})
		]);
	},

	render: function(data) {
		var self = this;
		var status = data[0] || {};
		var cfg = data[1] || {};
		var stats = data[2] || {};
		var info = data[3] || {};
		var initialRun = !!status.running;

		if (initialRun) {
			self._prevProc = stats.proc_ticks || 0;
			self._prevTotal = stats.total_ticks || 0;
		}

		function showStarting() {
			self._startPending = true;
			self._startPendingAt = Date.now();
			self._startPendingUntil = self._startPendingAt + 5000;

			var dotEl = document.getElementById('st_dot');
			if (dotEl) {
				dotEl.textContent = '◌ FileBrowser — ' + C.T('STARTING');
				dotEl.className = 'fbq-dot fbq-dot--starting fbq-pulse';
			}
			var uptimeEl = document.getElementById('st_uptime');
			if (uptimeEl) {
				uptimeEl.textContent = C.T('Please wait for FileBrowser to start…');
				uptimeEl.classList.remove('is-off');
				uptimeEl.classList.add('is-starting');
			}
		}

		function clearStarting() {
			self._startPending = false;
			self._startPendingAt = 0;
			self._startPendingUntil = 0;
		}

		var port = cfg.port || '8080';
		var url = window.location.protocol + '//' + window.location.hostname + ':' + port + '/';

		var restartBtn = null;
		var enabledState = cfg.enabled === '1';

		var toggleEl = C.buildToggle('st_enabled', enabledState, function() {
			var action = this.checked ? 'enable' : 'disable';
			enabledState = (action === 'enable');
			if (action === 'enable') {
				showStarting();
				if (restartBtn) restartBtn.disabled = false;
			} else {
				clearStarting();
				if (restartBtn) restartBtn.disabled = true;
			}
			L.resolveDefault(api.toggle(action), {}).then(function(res) {
				if (!res || res.result !== 'ok') {
					clearStarting();
					C.showToast({
						ok: false,
						title: C.T('Failed'),
						msg: C.saveMessage(res),
						timeout: 0
					});
				}
			});
		});

		restartBtn = C.buildIconBtn('refresh', C.T('Restart FileBrowser'), function() {
			if (!enabledState) return;
			this.disabled = true;
			this.classList.add('is-spinning');
			showStarting();
			L.resolveDefault(api.toggle('restart'), {}).then(function(res) {
				if (!res || res.result !== 'ok') {
					clearStarting();
					C.showToast({
						ok: false,
						title: C.T('Failed'),
						msg: C.saveMessage(res),
						timeout: 0
					});
				}
				window.setTimeout(function() {
					restartBtn.disabled = !enabledState;
					restartBtn.classList.remove('is-spinning');
				}, 3000);
			});
		});
		restartBtn.disabled = !enabledState;

		// 服务横幅：开关 + 状态点 + 运行时长 + 打开入口
		var bannerEl = E('div', { 'class': 'fbq-card' }, [
			E('div', { 'class': 'fbq-banner-row' }, [
				toggleEl,
				E('span', { 'class': 'fbq-banner-label' }, C.T('Enable FileBrowser')),
				E('span', { style: 'flex:1;' }),
				restartBtn
			]),
			E('div', { 'class': 'fbq-banner-status' }, [
				E('div', {}, [
					E('div', {
						id: 'st_dot',
						'class': 'fbq-dot ' + (initialRun ? 'fbq-dot--run fbq-pulse' : 'fbq-dot--stop')
					}, initialRun
						? '● FileBrowser — ' + C.T('RUNNING')
						: '○ FileBrowser — ' + C.T('NOT RUNNING')),
					E('div', {
						id: 'st_uptime',
						'class': 'fbq-uptime' + (initialRun ? '' : ' is-off')
					}, initialRun
						? C.T('Uptime:') + fmtUptime(stats.uptime_seconds)
						: '—')
				]),
				E('div', { id: 'st_btn' })
			])
		]);

		// 运行指标
		var metricsGrid = C.buildGrid(200, [
			E('div', { 'class': 'fbq-card' }, [
				E('div', { 'class': 'fbq-card-title' }, C.T('CPU Usage')),
				E('div', { id: 'st_cpu', 'class': 'fbq-metric-value' }, '—'),
				C.buildBar('bar_cpu', 'load'),
				E('div', { id: 'st_thr', 'class': 'fbq-metric-sub' }, '—')
			]),
			E('div', { 'class': 'fbq-card' }, [
				E('div', { 'class': 'fbq-card-title' }, C.T('Memory')),
				E('div', { id: 'st_mem', 'class': 'fbq-metric-value' }, '—'),
				C.buildBar('bar_mem', 'load'),
				E('div', { id: 'st_memp', 'class': 'fbq-metric-sub' }, '—')
			]),
			E('div', { 'class': 'fbq-card' }, [
				E('div', { 'class': 'fbq-card-title' }, C.T('Process')),
				E('div', { id: 'st_pid', 'class': 'fbq-metric-value' }, '—'),
				E('div', { id: 'st_thr2', 'class': 'fbq-metric-sub' }, '—')
			])
		]);

		// 版本信息（含原「下载与更新」页的当前安装信息）/ 访问信息
		var infoGrid = C.buildGrid(300, [
			C.buildCard(C.T('Current Version'), C.buildKVGrid([
				['FileBrowser',           'si_ver',   info.version || C.T('Not installed')],
				[C.T('Release Tag'),      'si_tag',   info.release_tag || '—'],
				[C.T('Architecture'),     'si_arch',  info.arch || '—'],
				[C.T('Plugin Version'),   'si_luci',  info.luci_version || '—'],
				[C.T('Binary Path'),      'si_bin',   info.binpath || '—'],
				[C.T('Config Directory'), 'si_cfg',   info.configdir || '—'],
				[C.T('Config File'),      'si_cfgok',
					info.config_file_exists ? C.T('present') : C.T('missing')],
				[C.T('Commit'),          'si_commit', info.commit || '—']
			]), { icon: 'info' }),
			C.buildCard(C.T('Access Info'), [
				C.buildKVGrid([
					[C.T('Port'),    'si_port', port],
					[C.T('Address'), 'si_url',  url]
				]),
				E('div', { 'class': 'fbq-form-desc', style: 'margin-top:10px;' },
					C.T('Open the address above to manage files. The port is set on the Basic Settings page.'))
			], { icon: 'globe' })
		]);
		// 两张卡片内容量不同，按内容高度对齐，避免右侧出现大片空白
		infoGrid.style.setProperty('align-items', 'start');

		// 相关链接
		var linkCard = C.buildCard(null,
			E('div', {
				style: 'display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:12px;'
			}, [
				C.buildLinkBtn(C.T('Official Website'), 'https://filebrowserquantum.com/', 'globe'),
				C.buildLinkBtn(C.T('Documentation'), 'https://filebrowserquantum.com/en/docs/', 'info'),
				C.buildLinkBtn(C.T('GitHub Releases'), 'https://github.com/gtsteffaniak/filebrowser/releases', 'box')
			]), { icon: null });

		var children = [E('h2', {}, C.T('Status'))];
		if (status.binary_missing) children.push(buildMissingCard());
		children.push(bannerEl, metricsGrid, infoGrid, linkCard);

		var mapEl = E('div', { 'class': 'cbi-map fbq-page' }, children);
		C.initThemeButton();

		// 周期性刷新：状态点 / 运行时长 / 指标
		poll.add(function() {
			return Promise.all([
				L.resolveDefault(api.status(), {}),
				L.resolveDefault(api.stats(), {})
			]).then(function(r) {
				var st = r[0] || {}, ps = r[1] || {};
				var run = !!st.running;

				var starting = self._startPending &&
					(!run || Date.now() < self._startPendingUntil);
				if (run && !starting) clearStarting();

				var dotEl = document.getElementById('st_dot');
				if (dotEl) {
					if (run) dotEl.textContent = '● FileBrowser — ' + C.T('RUNNING');
					else if (starting) dotEl.textContent = '◌ FileBrowser — ' + C.T('STARTING');
					else dotEl.textContent = '○ FileBrowser — ' + C.T('NOT RUNNING');

					dotEl.className = 'fbq-dot fbq-dot--' +
						(run ? 'run' : (starting ? 'starting' : 'stop')) +
						((run || starting) ? ' fbq-pulse' : '');
				}

				var uptEl = document.getElementById('st_uptime');
				if (uptEl) {
					var waited = self._startPendingAt ? (Date.now() - self._startPendingAt) : 0;
					uptEl.textContent = run
						? C.T('Uptime:') + fmtUptime(ps.uptime_seconds)
						: (starting
							? (waited > 30000
								? C.T('Still starting. Check the log if this takes much longer.')
								: C.T('Please wait for FileBrowser to start…'))
							: '—');
					uptEl.classList.toggle('is-off', !run && !starting);
					uptEl.classList.toggle('is-starting', starting);
				}

				var btnEl = document.getElementById('st_btn');
				if (btnEl) {
					if (run && !btnEl.hasChildNodes()) {
						dom.content(btnEl, E('button', {
							type: 'button',
							'class': 'fbq-btn fbq-btn-primary',
							click: function() { window.open(url, '_blank'); }
						}, [C.icon('external', 14), E('span', {}, C.T('Open Web UI'))]));
					} else if (!run && btnEl.hasChildNodes()) {
						dom.content(btnEl, []);
					}
				}

				// CPU：两次采样的 ticks 差值
				var cpu = 0;
				if (run && ps.proc_ticks !== undefined) {
					var pd = ps.proc_ticks - self._prevProc;
					var td = ps.total_ticks - self._prevTotal;
					if (td > 0 && self._prevTotal > 0) {
						cpu = Math.round(pd * (ps.cores || 1) * 1000 / td) / 10;
						cpu = Math.max(0, Math.min(100, cpu));
					}
					self._prevProc = ps.proc_ticks;
					self._prevTotal = ps.total_ticks;
				}

				C.setText('st_cpu', run ? cpu.toFixed(1) + '%' : '—');
				C.setBar('bar_cpu', cpu);
				C.setText('st_thr', (run && ps.cores) ? C.T('Cores:') + ps.cores : '—');

				var memp = run ? (ps.mem_percent || 0) : 0;
				C.setText('st_mem', run ? C.fmtBytes(ps.mem_rss) : '—');
				C.setText('st_memp', run ? memp.toFixed(1) + '%' : '—');
				C.setBar('bar_mem', memp);

				C.setText('st_pid', (run && ps.pid) ? String(ps.pid) : '—');
				C.setText('st_thr2', (run && ps.threads) ? C.T('Threads:') + ps.threads : '—');
			}).catch(function() {});
		}, 3);

		return mapEl;
	}
});
