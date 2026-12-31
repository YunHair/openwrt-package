'use strict';
'require baseclass';
'require fs';
'require ui';

var CTL = '/usr/bin/trackferry-ctl';

var CSS = [
	/* 浅色默认变量（挂在 .tf-wrap 上，弹窗内同样生效） */
	'.tf-wrap{max-width:1180px;margin:0 auto;padding:2px 0 28px;',
	' --tf-bg:#ffffff;--tf-head:#f8fafc;--tf-border:#e5e7eb;--tf-border-soft:#eef0f3;',
	' --tf-muted:#6b7280;--tf-progress:#e5e7eb;',
	' --tf-shadow:0 1px 4px rgba(0,0,0,.04);--tf-shadow-hover:0 6px 16px rgba(0,0,0,.08);',
	' --tf-hero-a:rgba(30,136,229,.12);--tf-hero-b:rgba(38,198,162,.09);',
	' --tf-ok:#2e9e5b;--tf-ok-bg:rgba(46,158,91,.15);--tf-err:#d9534f;--tf-err-bg:rgba(217,83,79,.15);',
	' --tf-warn:#c47f17;--tf-warn-bg:rgba(240,173,78,.2);--tf-info:#1e88e5;--tf-info-bg:rgba(30,136,229,.15);',
	' --tf-pre-bg:#101828;--tf-pre-fg:#dbe4f0;--tf-pre-border:#243044}',
	/* 暗黑模式：syncDark() 按页面实际背景亮度给 <html> 加 tf-dark 类（兼容主题自动/手动暗色） */
	'.tf-dark .tf-wrap{--tf-bg:#1b1f27;--tf-head:#232833;--tf-border:#363d4b;--tf-border-soft:#2b313d;',
	' --tf-muted:#9aa4b2;--tf-progress:#2d3440;',
	' --tf-shadow:0 1px 4px rgba(0,0,0,.35);--tf-shadow-hover:0 8px 20px rgba(0,0,0,.5);',
	' --tf-hero-a:rgba(30,136,229,.24);--tf-hero-b:rgba(38,198,162,.14);',
	' --tf-ok:#5fd08a;--tf-ok-bg:rgba(95,208,138,.16);--tf-err:#ff7b72;--tf-err-bg:rgba(255,123,114,.16);',
	' --tf-warn:#f5c451;--tf-warn-bg:rgba(245,196,81,.16);--tf-info:#6cb6ff;--tf-info-bg:rgba(108,182,255,.16);',
	' --tf-pre-bg:#0d1117;--tf-pre-fg:#dbe4f0;--tf-pre-border:#2b3342}',
	'.tf-hero{display:flex;align-items:center;gap:15px;padding:18px 22px;border-radius:14px;',
	' background:linear-gradient(120deg,var(--tf-hero-a),var(--tf-hero-b));',
	' border:1px solid var(--tf-border);margin-bottom:18px}',
	'.tf-hero-icon{width:46px;height:46px;flex:0 0 46px;border-radius:13px;',
	' background:linear-gradient(135deg,#1e88e5,#26c6a2);color:#fff;',
	' display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:700;',
	' box-shadow:0 5px 14px rgba(30,136,229,.28)}',
	'.tf-hero h2{margin:0;font-size:20px;font-weight:650;letter-spacing:.2px}',
	'.tf-hero p{margin:4px 0 0;font-size:13px;opacity:.75;line-height:1.5}',
	'.tf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;margin-bottom:18px}',
	'.tf-card{position:relative;overflow:hidden;padding:14px 16px;border-radius:12px;',
	' background:var(--tf-bg);border:1px solid var(--tf-border);',
	' box-shadow:var(--tf-shadow);transition:transform .15s,box-shadow .15s}',
	'.tf-card:hover{transform:translateY(-2px);box-shadow:var(--tf-shadow-hover)}',
	'.tf-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--tf-accent,#1e88e5)}',
	'.tf-card-label{font-size:12px;color:var(--tf-muted);display:flex;align-items:center;gap:6px}',
	'.tf-card-value{font-size:21px;font-weight:650;margin-top:7px;line-height:1.25;word-break:break-all}',
	'.tf-card-sub{font-size:11px;opacity:.65;margin-top:3px}',
	'.tf-panel{border:1px solid var(--tf-border);border-radius:12px;margin-bottom:16px;',
	' background:var(--tf-bg);overflow:hidden;box-shadow:var(--tf-shadow)}',
	'.tf-panel-head{padding:11px 16px;font-weight:600;font-size:14px;',
	' border-bottom:1px solid var(--tf-border);background:var(--tf-head);',
	' display:flex;align-items:center;justify-content:space-between;gap:10px}',
	'.tf-panel-title{display:flex;align-items:center;gap:9px}',
	'.tf-panel-title::before{content:"";width:4px;height:15px;border-radius:2px;background:#1e88e5}',
	'.tf-panel-body{padding:14px 16px}',
	'.tf-actions{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}',
	'.tf-actions .cbi-button{border-radius:8px;padding:6px 14px}',
	'.tf-table{width:100%;border-collapse:collapse}',
	'.tf-table td{padding:9px 8px;border-bottom:1px solid var(--tf-border-soft);font-size:13px;vertical-align:middle}',
	'.tf-table tr:last-child td{border-bottom:none}',
	'.tf-table td:first-child{width:195px;color:var(--tf-muted)}',
	'.tf-badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600}',
	'.tf-badge.ok{background:var(--tf-ok-bg);color:var(--tf-ok)}',
	'.tf-badge.err{background:var(--tf-err-bg);color:var(--tf-err)}',
	'.tf-badge.warn{background:var(--tf-warn-bg);color:var(--tf-warn)}',
	'.tf-badge.info{background:var(--tf-info-bg);color:var(--tf-info)}',
	'.tf-progress{height:10px;border-radius:999px;background:var(--tf-progress);overflow:hidden}',
	'.tf-progress-bar{height:100%;width:0;background:linear-gradient(90deg,#1e88e5,#26c6a2);transition:width .3s}',
	'.tf-log{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.65;',
	' background:var(--tf-pre-bg);color:var(--tf-pre-fg);padding:13px 15px;border-radius:10px;',
	' max-height:460px;overflow:auto;white-space:pre-wrap;word-break:break-word;',
	' border:1px solid var(--tf-pre-border);min-height:120px}',
	'.tf-log-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
	'.tf-log-tools .cbi-button{border-radius:8px;padding:5px 12px}',
	'.tf-log-tools select{border-radius:8px;padding:5px 8px}',
	'.tf-log-tools input.cbi-input-text{border-radius:8px;padding:5px 8px}',
	'.tf-log-line{white-space:pre-wrap;word-break:break-all;padding:1px 0}',
	'.tf-log-line.tf-lv-warn{color:#fbbf24}',
	'.tf-log-line.tf-lv-error{color:#f87171}',
	'.tf-log-line.tf-lv-debug{opacity:.65}',
	'.tf-note{font-size:12px;opacity:.72;line-height:1.6;margin:8px 0 0}',
	'.tf-note code,.tf-wrap code{word-break:break-all;overflow-wrap:anywhere;white-space:pre-wrap}',
	'.tf-inline{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
	'.tf-bar-row{display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px}',
	'/* 弹窗（尤其是移动端）：限制宽度并让长路径/长命令强制换行，避免撑破屏幕 */',
	'.modal .tf-wrap{max-width:100%;min-width:0;box-sizing:border-box;padding:0 0 6px;overflow-wrap:anywhere}',
	'.modal .tf-wrap .tf-log{max-width:100%;max-height:45vh}',
	'.modal .tf-wrap .tf-table td:first-child{width:auto}',
	'@media(max-width:720px){.tf-grid{grid-template-columns:repeat(2,1fr)}',
	' .tf-table td:first-child{width:125px}.tf-hero{padding:14px 16px}',
	' .modal,#modal_overlay .modal{max-width:calc(100vw - 16px)!important;box-sizing:border-box}',
	' .modal .modal-content{padding-left:12px;padding-right:12px}}'
].join('\n');

return baseclass.extend({
	CTL: CTL,

	// 页面切换后旧节点已脱离文档，轮询回调据此停止发请求，避免离开页面后仍持续调用 ctl
	alive: function(node) {
		return !!(node && document.body && document.body.contains(node));
	},

	// 按当前 LuCI 主题实际背景亮度判断明暗，给 <html> 打 tf-dark 类，供样式切换深浅色变量
	syncDark: function() {
		if (typeof document === 'undefined' || !document.documentElement)
			return;
		var els = [
			document.body,
			document.documentElement,
			document.getElementById('maincontent'),
			document.querySelector('.main-container'),
			document.querySelector('.content')
		];
		var lum = null;
		for (var i = 0; i < els.length && lum === null; i++) {
			if (!els[i]) continue;
			var bg = '';
			try { bg = getComputedStyle(els[i]).backgroundColor || ''; } catch (e) { continue; }
			var m = bg.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s\/]+([\d.]+))?\s*\)/);
			if (!m) continue;
			var a = (m[4] === undefined || m[4] === '') ? 1 : parseFloat(m[4]);
			if (a < 0.1) continue;
			lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
		}
		if (lum === null) return;
		document.documentElement.classList.toggle('tf-dark', lum < 128);
	},

	injectStyle: function() {
		var self = this;
		self.syncDark();
		// 主题切换（手动切换暗色/跟随系统变化）后重新判断；全局只留一个定时器
		if (window.__tfDarkTimer === undefined) {
			window.__tfDarkTimer = setInterval(function() { self.syncDark(); }, 1200);
		}
		if (document.getElementById('tf-ui-style'))
			return;
		document.head.appendChild(E('style', { 'id': 'tf-ui-style' }, [CSS]));
	},

	// 会话过期/无权限：轮询应停止并只提示一次，避免每次轮询都弹错误通知
	isAuthError: function(e) {
		if (!e) return false;
		if (e.auth) return true;
		if (e.status === 401 || e.status === 403) return true;
		var m = String(e.message || e).toLowerCase();
		return /access denied|permission denied|forbidden|unauthorized|not logged in|please log in|login required|session (?:expired|timeout|invalid)|invalid session|\b401\b|\b403\b/.test(m);
	},

	markAuthExpired: function() {
		if (this._authExpired) return false;
		this._authExpired = true;
		this.notify(_('Login session expired. Please refresh the page and log in again.'), true);
		return true;
	},

	authExpired: function() {
		return !!this._authExpired;
	},

	flagError: function(e) {
		var err = (e && e.message !== undefined) ? e : new Error(String(e));
		if (this.isAuthError(err)) {
			err.auth = true;
			this.markAuthExpired();
		}
		return err;
	},

	callCtl: function(args) {
		var self = this;
		return fs.exec(CTL, args).then(function(res) {
			var txt = String(res.stdout || '').trim();
			var data = null;
			try { data = JSON.parse(txt); }
			catch (e) { /* handled below */ }
			if (res.code !== 0) {
				var err = new Error((data && data.msg) || String(res.stderr || '').trim() || (_('Command failed, exit code ') + res.code));
				err.code = res.code;
				throw err;
			}
			if (!data)
				throw new Error(_('Invalid response: ') + txt.slice(0, 200));
			return data;
		}).catch(function(e) {
			throw self.flagError(e);
		});
	},

	notify: function(msg, isError) {
		ui.addNotification(null, E('p', {}, [msg]), isError ? 'error' : 'info');
	},

	btn: function(label, cls, fn, id) {
		return E('button', {
			'id': id || null,
			'class': 'cbi-button ' + (cls || 'cbi-button-neutral'),
			'click': fn
		}, [label]);
	},

	hero: function(title, desc, icon) {
		return E('div', { 'class': 'tf-hero' }, [
			E('div', { 'class': 'tf-hero-icon' }, [icon || 'TF']),
			E('div', {}, [
				E('h2', {}, [title]),
				E('p', {}, [desc])
			])
		]);
	},

	card: function(title, value, id, accent, sub) {
		return E('div', { 'class': 'tf-card', 'style': accent ? '--tf-accent:' + accent : null }, [
			E('div', { 'class': 'tf-card-label' }, [title]),
			E('div', { 'class': 'tf-card-value', 'id': id }, [value || '-']),
			E('div', { 'class': 'tf-card-sub' }, [sub || ''])
		]);
	},

	panel: function(title, bodyNodes, extraHead) {
		return E('div', { 'class': 'tf-panel' }, [
			E('div', { 'class': 'tf-panel-head' }, [
				E('div', { 'class': 'tf-panel-title' }, [title]),
				extraHead || ''
			]),
			E('div', { 'class': 'tf-panel-body' }, bodyNodes)
		]);
	},

	row: function(k, v) {
		return E('tr', {}, [
			E('td', {}, [k]),
			E('td', {}, [v])
		]);
	},

	badge: function(text, kind) {
		return E('span', { 'class': 'tf-badge ' + (kind || 'info') }, [text]);
	},

	fmtBytes: function(n) {
		n = Number(n) || 0;
		if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
		if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
		return n + ' B';
	},

	fmtMem: function(rssKb) {
		rssKb = Number(rssKb) || 0;
		if (rssKb >= 1024) return (rssKb / 1024).toFixed(1) + ' MB';
		return rssKb + ' KB';
	}
});
