'use strict';
'require baseclass';
'require rpc';
'require ui';

/*
 * FileBrowser Quantum —— 公共前端模块
 *
 * 视觉体系移植自 luci-app-gately-plus（YunHair），前缀统一为 fbq-。
 *
 * 关键约束（血泪教训，勿改）：
 *  1) LuCI 的 require 要求模块返回「类构造函数」，必须 return baseclass.extend(...)，
 *     返回普通对象会触发 "factory yields invalid constructor"。
 *  2) baseclass.extend() 把方法挂在 prototype 上，静态访问 C.xxx 是 undefined。
 *     因此本模块在 return 前把全部方法同时挂到构造函数上，C.rpc() / C.T() 才可用。
 *  3) 侧边栏菜单已是唯一导航，页面内不再重复渲染 tab。
 *  4) 源码只含英文原文；中文由独立翻译包 luci-i18n-filebrowser-quantum-zh-cn 提供。
 */

// 由 Makefile / build_ipk.py 在打包期写入，用于确认 ipk 与静态资源是否配套
var FBQ_ASSET_VERSION = '1.1.1-r1';

var RPC_OBJECT = 'luci.filebrowser-quantum';
var UCI_CONFIG = 'filebrowser_quantum';
var UCI_SECTION = 'filebrowser';

// 翻译：走 LuCI 的 i18n 目录（由 luci-i18n-*-zh-cn 翻译包提供的 lmo），未命中回落原文
function T(s) {
	if (s == null || s === '') return '';
	try {
		if (typeof _ === 'function') {
			var r = _(s);
			if (r !== s) return r;
		}
	} catch (e) {}
	return s;
}

// 模板替换：fmt(T('已停止 %s 秒'), 5)
function fmt(tpl) {
	var list = Array.prototype.slice.call(arguments, 1);
	var i = 0;
	return String(tpl).replace(/%[sd]/g, function() {
		return i < list.length ? list[i++] : '';
	});
}

function rpcCall(method, params, object) {
	return rpc.declare({
		object: object || RPC_OBJECT,
		method: method,
		params: params || [],
		expect: { '': {} }
	});
}

function resolveDefault(promise, fallback) {
	return L.resolveDefault(promise, fallback);
}

/* ------------------------------------------------------------------ *
 *  主题（auto / light / dark）
 * ------------------------------------------------------------------ */
var themeMedia = (typeof window !== 'undefined' && window.matchMedia)
	? window.matchMedia('(prefers-color-scheme: dark)')
	: null;

function systemTheme() {
	return themeMedia && themeMedia.matches ? 'dark' : 'light';
}

var themeMode = 'auto';
var themeState = systemTheme();

try { document.documentElement.setAttribute('data-theme', themeState); } catch (e) {}

var themeGet  = rpcCall('get_theme');
var themeSave = rpcCall('set_theme', ['theme']);
var bgGet     = rpcCall('get_bg');
var bgSave    = rpcCall('set_bg', ['bg']);

function applyTheme(t) {
	try { document.documentElement.setAttribute('data-theme', t); } catch (e) {}
}

function themeLabel(mode) {
	return mode === 'light' ? T('Light') : (mode === 'dark' ? T('Dark') : T('Auto'));
}

var theme = {
	get: function() { return themeState; },
	mode: function() { return themeMode; },
	apply: applyTheme,
	set: function(mode) {
		if (mode !== 'auto' && mode !== 'light' && mode !== 'dark') return Promise.resolve({});
		themeMode = mode;
		themeState = (mode === 'auto') ? systemTheme() : mode;
		applyTheme(themeState);
		syncThemeBtn();
		try { localStorage.setItem('fbq-theme', mode); } catch (e) {}
		try { themeSave(mode); } catch (e) {}
		return Promise.resolve({});
	},
	toggle: function() {
		var next = themeMode === 'auto' ? 'light' : (themeMode === 'light' ? 'dark' : 'auto');
		return this.set(next);
	},
	load: function() {
		return resolveDefault(themeGet(), {}).then(function(res) {
			var mode = res && res.theme;
			if (mode !== 'auto' && mode !== 'light' && mode !== 'dark') return;
			themeMode = mode;
			themeState = (mode === 'auto') ? systemTheme() : mode;
			applyTheme(themeState);
			syncThemeBtn();
			try { localStorage.setItem('fbq-theme', mode); } catch (e) {}
		});
	}
};

function syncSystemTheme() {
	if (themeMode !== 'auto') return;
	var next = systemTheme();
	if (next === themeState) return;
	themeState = next;
	applyTheme(next);
	syncThemeBtn();
}

if (themeMedia) {
	if (themeMedia.addEventListener) themeMedia.addEventListener('change', syncSystemTheme);
	else if (themeMedia.addListener) themeMedia.addListener(syncSystemTheme);
}

/* ------------------------------------------------------------------ *
 *  背景装饰开关
 * ------------------------------------------------------------------ */
var bgState = '1';

var bg = {
	get: function() { return bgState; },
	apply: function(v) {
		try { document.documentElement.setAttribute('data-bg', v === '0' ? 'off' : 'on'); } catch (e) {}
	},
	set: function(v) {
		if (v !== '0' && v !== '1') return Promise.resolve({});
		bgState = v;
		bg.apply(v);
		syncBgControl();
		try { localStorage.setItem('fbq-bg', v); } catch (e) {}
		try { bgSave(v); } catch (e) {}
		return Promise.resolve({});
	},
	toggle: function() { return this.set(bgState === '1' ? '0' : '1'); },
	load: function() {
		return resolveDefault(bgGet(), {}).then(function(res) {
			var v = (res && res.bg === '0') ? '0' : '1';
			bgState = v;
			bg.apply(v);
			syncBgControl();
			try { localStorage.setItem('fbq-bg', v); } catch (e) {}
		});
	}
};

function syncBgControl() {
	var el = document.getElementById('fbq-bg-toggle');
	if (el) el.checked = bgState === '1';
}

/* ------------------------------------------------------------------ *
 *  图标（内联 SVG，不依赖图标字体）
 * ------------------------------------------------------------------ */
var ICONS = {
	refresh:  ['M23 4v6h-6', 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10'],
	sun:      ['M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10z', 'M12 1v3', 'M12 20v3',
	           'M4.22 4.22l2.12 2.12', 'M17.66 17.66l2.12 2.12',
	           'M1 12h3', 'M20 12h3', 'M4.22 19.78l2.12-2.12', 'M17.66 6.34l2.12-2.12'],
	moon:     ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
	external: ['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'M15 3h6v6', 'M10 14L21 3'],
	trash:    ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
	           'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
	download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
	alert:    ['M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
	           'M12 9v4', 'M12 17h.01'],
	check:    ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'],
	close:    ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M15 9l-6 6', 'M9 9l6 6'],
	folder:   ['M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'],
	gear:     ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
	           'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z'],
	clock:    ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
	info:     ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
	link:     ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
	           'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
	globe:    ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M2 12h20',
	           'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z'],
	box:      ['M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
	           'M3.27 6.96L12 12.01l8.73-5.05', 'M12 22.08V12'],
	play:     ['M5 3l14 9-14 9V3z'],
	shield:   ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
	server:   ['M2 3h20v6H2z', 'M2 15h20v6H2z', 'M6 6h.01', 'M6 18h.01'],
	sliders:  ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
	image:    ['M3 3h18v18H3z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15l-5-5L5 21']
};

var SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(name, attrs) {
	var el = document.createElementNS(SVG_NS, name);
	for (var k in attrs) el.setAttribute(k, attrs[k]);
	return el;
}

function icon(key, size) {
	var svg = svgEl('svg', {
		'viewBox': '0 0 24 24',
		'fill': 'none',
		'stroke': 'currentColor',
		'stroke-width': '2',
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round',
		'width': size || 16,
		'height': size || 16,
		'class': 'fbq-icon',
		'aria-hidden': 'true'
	});
	(ICONS[key] || ICONS.info).forEach(function(d) {
		svg.appendChild(svgEl('path', { 'd': d }));
	});
	return svg;
}

// 自动主题图标（半明半暗的圆）
function autoThemeIcon(size) {
	var svg = svgEl('svg', {
		'viewBox': '0 0 24 24',
		'width': size || 16,
		'height': size || 16,
		'class': 'fbq-icon',
		'fill': 'currentColor',
		'stroke': 'none',
		'aria-hidden': 'true'
	});
	svg.appendChild(svgEl('path', {
		'd': 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zm0 2a7.5 7.5 0 0 1 0 15z'
	}));
	return svg;
}

/* ------------------------------------------------------------------ *
 *  样式表注入（带版本参数，避免浏览器缓存旧样式）
 * ------------------------------------------------------------------ */
function injectCSS() {
	if (document.getElementById('fbq-css')) return;
	var href = '/luci-static/resources/filebrowserquantum/filebrowserquantum.css';
	try {
		if (typeof L !== 'undefined' && L.resource) href = L.resource('filebrowserquantum/filebrowserquantum.css');
	} catch (e) {}
	var l = document.createElement('link');
	l.id = 'fbq-css';
	l.rel = 'stylesheet';
	l.type = 'text/css';
	l.href = href + '?v=' + encodeURIComponent(FBQ_ASSET_VERSION);
	document.head.appendChild(l);
}

/* ------------------------------------------------------------------ *
 *  菜单工具条（主题 / 背景装饰）
 * ------------------------------------------------------------------ */
function syncThemeBtn() {
	var b = document.getElementById('fbq-theme-btn');
	if (!b) return;
	while (b.firstChild) b.removeChild(b.firstChild);
	if (themeMode === 'auto') b.appendChild(autoThemeIcon(16));
	else b.appendChild(icon(themeState === 'dark' ? 'sun' : 'moon', 16));
	b.title = themeMode === 'auto'
		? T('Theme: Auto (follow system)')
		: fmt(T('Theme: %s (click to switch)'), themeLabel(themeMode));
}

function makeToolButton(id, fn) {
	var b = E('button', { id: id, type: 'button', 'class': 'fbq-theme-btn' });
	b.addEventListener('click', function() {
		fn();
		var ic = b.querySelector('.fbq-icon');
		if (ic) {
			ic.classList.remove('fbq-flip');
			void ic.offsetWidth;
			ic.classList.add('fbq-flip');
		}
	});
	return b;
}

function hasFbqLink(el) {
	return !!el.querySelector('a[href*="filebrowser-quantum"]');
}

function markMenuItems() {
	['topmenu', 'mainmenu'].forEach(function(id) {
		var root = document.getElementById(id);
		if (!root) return;
		var lis = root.querySelectorAll('li');
		for (var i = 0; i < lis.length; i++) {
			var li = lis[i];
			if (!hasFbqLink(li)) continue;
			var kids = li.querySelectorAll('li'), deeper = false;
			for (var k = 0; k < kids.length; k++) {
				if (hasFbqLink(kids[k])) { deeper = true; break; }
			}
			if (deeper) continue;
			li.classList.add(li.querySelector('ul') ? 'fbq-menu-parent' : 'fbq-menu-item');
		}
	});
}

function mountField() {
	if (document.getElementById('fbq-field')) return;
	var f = E('div', { id: 'fbq-field', 'class': 'fbq-field' });
	document.body.insertBefore(f, document.body.firstChild);
}

function ensureMenuTools() {
	var bar = document.getElementById('fbq-menu-tools');
	if (bar) return bar;

	bar = E('div', { id: 'fbq-menu-tools', 'class': 'fbq-menu-tools' });
	bar.appendChild(makeToolButton('fbq-theme-btn', function() { return theme.toggle(); }));
	bar.appendChild(makeToolButton('fbq-bg-btn', function() { return bg.toggle(); }));

	var tabmenu = document.getElementById('tabmenu');
	var mainmenu = document.getElementById('mainmenu');
	if (tabmenu) {
		bar.classList.add('is-tabs');
		tabmenu.appendChild(bar);
	} else if (mainmenu) {
		bar.classList.add('is-side');
		mainmenu.insertBefore(bar, mainmenu.firstChild);
	} else {
		bar.classList.add('is-fallback');
		document.body.appendChild(bar);
	}
	mountField();
	markMenuItems();
	syncThemeBtn();

	var bgBtn = document.getElementById('fbq-bg-btn');
	if (bgBtn && !bgBtn.firstChild) bgBtn.appendChild(icon('image', 16));
	if (bgBtn) bgBtn.title = T('Toggle background decoration');
	return bar;
}

function initThemeButton() {
	ensureMenuTools();
	return document.getElementById('fbq-theme-btn');
}

/* ------------------------------------------------------------------ *
 *  组件：卡片 / 网格 / 表单 / 开关 / 进度条 / 徽章
 * ------------------------------------------------------------------ */
function buildCard(title, children, opts) {
	opts = opts || {};
	var card = E('div', {
		'class': 'fbq-card' + (opts.variant ? ' fbq-card--' + opts.variant : '')
	});
	if (title) {
		var t = E('h3', { 'class': 'fbq-card-title' });
		if (opts.icon) t.appendChild(icon(opts.icon, 15));
		t.appendChild(E('span', {}, title));
		card.appendChild(t);
	}
	var kids = Array.isArray(children) ? children : [children];
	kids.forEach(function(c) {
		if (c !== '' && c != null) card.appendChild(c);
	});
	return card;
}

function buildGrid(minW, cards) {
	var g = E('div', { 'class': 'fbq-grid' });
	if (minW) g.style.setProperty('--fbq-min', minW + 'px');
	(cards || []).forEach(function(c, i) {
		if (!c) return;
		c.style.animationDelay = (i * 60) + 'ms';
		g.appendChild(c);
	});
	return g;
}

function buildToggle(id, checked, onChange) {
	var input = E('input', {
		type: 'checkbox',
		id: id,
		checked: checked ? 'checked' : null
	});
	if (onChange) input.addEventListener('change', onChange);
	return E('label', { 'class': 'fbq-toggle', 'for': id }, [
		input,
		E('span', { 'class': 'fbq-toggle-slider' })
	]);
}

function buildFormRow(type, id, label, value, desc, extra) {
	var elId = '_f_' + id, ctrl, labelFor = elId;

	if (type === 'toggle') {
		ctrl = buildToggle(elId, value === '1', null);
	} else if (type === 'select') {
		ctrl = E('select', { id: elId, 'class': 'fbq-select' },
			(extra || []).map(function(o) {
				return E('option', {
					value: o.v,
					selected: o.v === value ? 'selected' : null
				}, o.l);
			}));
	} else if (type === 'custom') {
		ctrl = extra;
		// 外部传入的控件：有 id 就沿用（保证 label 可点聚焦）；
		// 若传的是包装容器，则把 label 指向内部第一个输入控件，
		// 绝不能给容器补 id（否则与内部 input 撞 id，getElementById 会取到容器）。
		if (ctrl) {
			if (ctrl.id) {
				labelFor = ctrl.id;
			} else {
				var inner = ctrl.querySelector
					? (ctrl.querySelector('input') || ctrl.querySelector('select') || ctrl.querySelector('textarea'))
					: null;
				if (inner && inner.id) labelFor = inner.id;
				else ctrl.id = elId;
			}
		}
	} else {
		var attrs = (extra && typeof extra === 'object' && !Array.isArray(extra)) ? extra : {};
		var merged = { type: type, id: elId, value: value || '', 'class': 'fbq-input' };
		for (var k in attrs) merged[k] = attrs[k];
		ctrl = E('input', merged);
	}

	return E('div', { id: '_row_' + id, 'class': 'fbq-form-row' }, [
		E('label', { 'for': labelFor, 'class': 'fbq-form-label' }, label),
		E('div', { 'class': 'fbq-form-ctrl' }, [
			ctrl,
			desc ? E('div', { 'class': 'fbq-form-desc' }, desc) : ''
		])
	]);
}

function buildIconBtn(iconKey, title, onClick) {
	var b = E('button', {
		type: 'button',
		'class': 'fbq-iconbtn',
		title: title || ''
	}, [icon(iconKey, 15)]);
	b.addEventListener('click', onClick);
	return b;
}

function buildBar(id, semantic) {
	var cls = 'fbq-bar-fill' + (semantic === 'progress' ? ' is-progress' : '');
	return E('div', { 'class': 'fbq-bar' }, [E('div', { id: id, 'class': cls })]);
}

function setBar(id, pct) {
	var el = document.getElementById(id);
	if (!el) return;
	var p = Math.min(100, Math.max(0, pct || 0));
	el.style.width = p + '%';
	if (!el.classList.contains('is-progress')) {
		el.classList.toggle('is-warn', p >= 70 && p < 90);
		el.classList.toggle('is-danger', p >= 90);
	}
}

function buildLinkBtn(label, url, iconKey) {
	return E('a', {
		href: url,
		target: '_blank',
		rel: 'noopener',
		'class': 'fbq-link-btn'
	}, [icon(iconKey || 'external', 14), E('span', {}, label)]);
}

function buildKVGrid(rows) {
	var grid = E('div', { 'class': 'fbq-kv' });
	rows.forEach(function(r) {
		grid.appendChild(E('span', { 'class': 'fbq-kv-label' }, r[0]));
		grid.appendChild(E('span', { 'class': 'fbq-kv-value', id: r[1] },
			r[2] || T('Unknown')));
	});
	return grid;
}

function buildInfoTiles(items, minW, snap) {
	var grid = E('div', { 'class': 'fbq-tiles' + (snap ? ' fbq-tiles--snap' : '') });
	if (minW) grid.style.setProperty('--fbq-min', minW + 'px');
	items.forEach(function(it) {
		var val = it[2];
		grid.appendChild(E('div', { 'class': 'fbq-info-cell' }, [
			E('div', { 'class': 'fbq-info-label' }, it[0]),
			E('div', { 'class': 'fbq-info-value', id: it[1] },
				val ? val : E('em', { 'class': 'fbq-loading' }, T('Loading…')))
		]));
	});
	return grid;
}

function setState(id, text, kind) {
	var el = document.getElementById(id);
	if (!el) return;
	el.textContent = text;
	el.className = 'fbq-state fbq-state--' + (kind || 'idle');
}

function setText(id, t) {
	var e = document.getElementById(id);
	if (e) e.textContent = t;
}

function setVis(id, show, d) {
	var e = document.getElementById(id);
	if (e) e.style.display = show ? (d || 'block') : 'none';
}

function fval(id) {
	var e = document.getElementById('_f_' + id);
	if (!e) return '';
	if (e.type === 'checkbox') return e.checked ? '1' : '0';
	return e.value || '';
}

function rowVis(id, show) {
	var e = document.getElementById('_row_' + id);
	if (e) e.style.display = show ? '' : 'none';
}

/* ------------------------------------------------------------------ *
 *  组件：卡片内的分组小节（一个卡片里放多组配置）
 * ------------------------------------------------------------------ */
function buildFormGroup(title, rows, opts) {
	opts = opts || {};
	var head = null;
	if (title) {
		head = E('div', { 'class': 'fbq-group-head' }, [
			opts.icon ? icon(opts.icon, 14) : '',
			E('span', {}, title)
		]);
	}
	var box = E('div', { 'class': 'fbq-group' + (opts.first ? ' is-first' : '') }, [head || '']);
	(rows || []).forEach(function(r) {
		if (r !== '' && r != null) box.appendChild(r);
	});
	return box;
}

/* ------------------------------------------------------------------ *
 *  保存流程：写入 -> 回读校验 -> 必要时走 rpcd 原生 uci 接口兜底
 *
 *  为什么不认「返回值」而认「回读值」：
 *  自写的 ucode 写入层在某些固件上会给出错误的成功/失败信号（shell 退出码、
 *  uci 模块缺失等），导致「其实已经写进去了却提示保存失败」。这里统一以
 *  「写完再读一遍」的结果作为唯一判据，只有真的没写进去才报错，并把
 *  具体是哪些项失败一并显示出来，便于定位。
 * ------------------------------------------------------------------ */
var uciLoadRpc  = rpcCall('get',   ['config'], 'uci');
var uciSetRpc   = rpcCall('set',   ['config', 'section', 'values'], 'uci');
var uciCommitRpc = rpcCall('commit', ['config'], 'uci');

function cmpVal(v) {
	return (v === null || v === undefined) ? '' : String(v);
}

/*
 * 用 rpcd 原生 uci 接口读回整个配置文件。
 * 这条通道就是 LuCI 自带表单用的那条，不经过插件自己的 ucode 代码，
 * 因此可以用它独立校验「值到底有没有落盘」，也能在后端接口异常时兜底。
 * 返回 { key: 'value' }，读不到返回 null。
 */
function nativeUciRead() {
	return Promise.resolve(uciLoadRpc(UCI_CONFIG))
		.then(function(rv) {
			var values = rv && rv.values;
			if (!values || typeof values !== 'object') return null;

			var sec = values[UCI_SECTION];
			if (!sec || typeof sec !== 'object') {
				// 旧配置可能用了别的 section 名，取第一个含选项的 section
				var names = Object.keys(values);
				for (var i = 0; i < names.length; i++) {
					var cand = values[names[i]];
					if (cand && typeof cand === 'object' && !Array.isArray(cand)) {
						sec = cand;
						break;
					}
				}
			}
			if (!sec || typeof sec !== 'object') return null;

			var out = {};
			Object.keys(sec).forEach(function(k) {
				var v = sec[k];
				if (v === null || v === undefined) v = '';
				else if (Array.isArray(v)) v = v.join(' ');
				else if (typeof v === 'object') return;
				out[k] = String(v);
			});
			return Object.keys(out).length ? out : null;
		})
		.catch(function() { return null; });
}

// 兜底写入：直接用 rpcd 的 uci 接口写入并提交（LuCI 自带表单走的就是这条路）。
// 注意用 commit 而不是 apply：apply 依赖会话与超时回滚，失败时会留下未落盘的
// 会话内改动，出现「提示保存成功、刷新后还原」。commit 是确定性的落盘动作。
function nativeUciWrite(values) {
	return Promise.resolve()
		.then(function() { return uciSetRpc(UCI_CONFIG, UCI_SECTION, values); })
		.then(function() { return uciCommitRpc(UCI_CONFIG); })
		.catch(function(e) {
			// 返回码不参与成败判定，一律以回读结果为准
			console.warn('fbq: native uci write failed', e);
		});
}

/*
 * commitSettings({
 *   values : { key: 'value', ... }        要写入的 UCI 选项
 *   before : { key: 'value', ... }        页面载入时的旧值（用于算变更项）
 *   save   : function(values) -> Promise  后端保存（含重建 config / 重启）
 *   apply  : function(changed) -> Promise 兜底路径写入成功后的副作用
 *   read   : function() -> Promise<cfg>   回读当前配置
 * })
 * 返回 { ok, warn, changed, msg, failed, native }
 */
function commitSettings(opts) {
	opts = opts || {};
	var values = opts.values || {};
	var before = opts.before || {};
	var keys = Object.keys(values);
	var changed = keys.filter(function(k) { return cmpVal(before[k]) !== cmpVal(values[k]); });

	var firstErr = null, warn = null, usedNative = false, lastCfg = null;

	// 回读优先级：插件后端（直接读 UCI 文件）> rpcd 原生 uci 接口。
	// 两者只要有一边确认全部落盘就算成功：某些固件的 rpcd uci 会话缓存
	// 会让两条通道看到不同的值，不能因为一条通道读不到就误判失败。
	function diff(cfg) {
		cfg = cfg || {};
		return keys.filter(function(k) { return cmpVal(cfg[k]) !== cmpVal(values[k]); });
	}

	function readBackend() {
		return Promise.resolve(opts.read ? opts.read() : {})
			.catch(function() { return {}; });
	}

	function verify() {
		return readBackend().then(function(cfg) {
			cfg = cfg || {};
			lastCfg = cfg;
			var bad = diff(cfg);
			if (!bad.length) return [];
			return nativeUciRead().then(function(nv) {
				if (!nv) return bad;
				return diff(nv).length ? bad : [];
			}).catch(function() { return bad; });
		});
	}

	return Promise.resolve()
		.then(function() { return opts.save ? opts.save(values) : null; })
		.then(function(res) {
			if (res && res.result === 'ok') warn = res.warn || null;
			else firstErr = res || { msg: 'empty_reply' };
		})
		.catch(function(e) { firstErr = { msg: (e && e.message) || 'rpc_failed' }; })
		.then(verify)
		.then(function(bad) {
			if (!bad.length) {
				// 后端报了错（或直接抛异常），但值确实已经落盘：
				// 补一次副作用（重建 config.yaml / 重启服务），再按成功返回，
				// 避免出现「提示失败其实已保存」或「保存了但服务没生效」。
				if (firstErr && opts.apply) {
					return Promise.resolve(opts.apply(changed))
						.catch(function() {})
						.then(function() {
							return { ok: true, warn: warn, changed: changed, recovered: true };
						});
				}
				return { ok: true, warn: warn, changed: changed };
			}
			// 后端写入没落地：改走 rpcd 原生 uci 接口
			usedNative = true;
			return nativeUciWrite(values)
				.then(function() {
					return opts.apply ? opts.apply(changed) : null;
				})
				.catch(function() {})
				.then(verify)
				.then(function(bad2) {
					if (!bad2.length) return { ok: true, warn: warn, changed: changed, native: true };
					if (window.console && console.warn)
						console.warn('fbq: save verify failed', {
							expect: values, actual: lastCfg, failed: bad2, backend: firstErr
						});
					return {
						ok: false,
						warn: warn,
						changed: changed,
						failed: bad2,
						native: true,
						msg: (bad2.length ? T('These items were not saved') + '：' + bad2.join('、') + '。' : '')
							+ (firstErr ? ' ' + saveMessage(firstErr) : '')
					};
				});
		});
}

/* ------------------------------------------------------------------ *
 *  Toast 提示
 * ------------------------------------------------------------------ */
function showToast(opts) {
	opts = opts || {};
	var ok      = opts.ok !== false;
	var title   = opts.title || (ok ? T('Success') : T('Failed'));
	var msg     = opts.msg || '';
	var timeout = opts.timeout != null ? opts.timeout : (ok ? 2000 : 0);

	var overlay = E('div', { 'class': 'fbq-toast-overlay' });
	var toast = E('div', { 'class': 'fbq-toast' }, [
		E('div', { 'class': 'fbq-toast-icon ' + (ok ? 'is-ok' : 'is-err') },
			[icon(ok ? 'check' : 'close', 40)]),
		E('div', { 'class': 'fbq-toast-title ' + (ok ? 'is-ok' : 'is-err') }, title),
		msg ? E('div', { 'class': 'fbq-toast-msg' }, msg) : ''
	]);

	function close() {
		overlay.classList.remove('is-show');
		toast.classList.remove('is-show');
		window.setTimeout(function() {
			if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
			if (toast.parentNode) toast.parentNode.removeChild(toast);
		}, 240);
	}

	if (!ok || timeout === 0) {
		toast.appendChild(E('button', {
			type: 'button',
			'class': 'fbq-btn fbq-btn-primary',
			style: 'margin-top:18px;min-width:84px;',
			click: close
		}, T('OK')));
	}
	overlay.addEventListener('click', function() {
		if (!ok || timeout === 0) close();
	});

	document.body.appendChild(overlay);
	document.body.appendChild(toast);
	window.setTimeout(function() {
		overlay.classList.add('is-show');
		toast.classList.add('is-show');
	}, 10);
	if (ok && timeout > 0) window.setTimeout(close, timeout);
	return close;
}

/* ------------------------------------------------------------------ *
 *  任务 / 保存结果文案映射
 * ------------------------------------------------------------------ */
function taskMessage(s) {
	s = s || {};
	var code = s.code || s.state || s.status || s.msg || 'error';
	var map = {
		checking:           T('Checking upstream…'),
		downloading:        T('Downloading…'),
		installing:         T('Installing…'),
		ready:              T('Ready'),
		done:               T('Complete'),
		uptodate:           T('Already up to date'),
		download_failed:    T('Download failed'),
		download_empty:     T('Downloaded file is empty'),
		checksum_failed:    T('Verification failed'),
		url_not_found:      T('Download URL not found'),
		extract_failed:      T('Extract failed'),
		unsupported_format: T('Unsupported format'),
		binary_not_found:   T('Binary not found in archive'),
		install_failed:     T('Installation failed'),
		no_releases:        T('No releases found'),
		check_failed:       T('Check failed'),
		busy:               T('An update task is already running'),
		timeout:            T('Check timed out. If github.com is unreachable, set a GitHub mirror below and retry.'),
		rpc_unreachable:    T('The background service did not respond. Restart rpcd (or the router) and retry.'),
		spawn_failed:       T('Failed to start the task'),
		error:              T('Error'),
		idle:               T('Not running')
	};
	// 检查失败最常见的原因是连不上 github.com，直接给出可操作提示，
	// 而不是只显示“检查失败”。（必须在通用 error 映射之前判断）
	if (code === 'check_failed' || s.version === 'check_failed')
		return T('Cannot reach github.com. Set a GitHub mirror above (e.g. https://ghfast.top/), then retry.');
	if (map[code]) return map[code];
	if (code === 'error' && s.version) return s.version;
	return T('Error');
}

function saveMessage(s) {
	s = s || {};
	var code = s.msg || s.code || '';
	var map = {
		uci_set_failed:        T('Failed to write configuration, please try again.'),
		uci_commit_failed:     T('Failed to save configuration, please try again.'),
		uci_write_failed:      T('Failed to write configuration, please try again.'),
		uci_apply_failed:      T('Failed to save configuration, please try again.'),
		rpc_failed:            T('Request failed, please try again.'),
		service_action_failed: T('Settings saved, but the service failed to restart.'),
		binpath_invalid:       T('Binary path must be a non-empty absolute path'),
		configdir_invalid:     T('Config directory must be a non-empty absolute path'),
		source_path_invalid:   T('Data directory must be a non-empty absolute path'),
		port_invalid:          T('Port must be a number between 1 and 65535'),
		mirror_invalid:        T('Mirror must start with http:// or https://'),
		invalid_number:        T('Numeric fields cannot be negative'),
		regen_failed:          T('Failed to regenerate config.yaml'),
		too_short:             T('Password must be at least 8 characters'),
		no_binary:             T('Binary not found, please install it first'),
		no_config:             T('config.yaml not found, please save the configuration first'),
		invalid_theme:         T('Invalid theme'),
		invalid_bg:            T('Invalid background setting'),
		no_data:               T('Nothing to save was received. Please reload the page and try again.')
	};
	if (map[code]) return map[code];
	// 未识别的错误：把后端原始标志一并显示，便于定位问题
	if (code) return T('Please check the input and try again.') + ' (' + code + ')';
	return T('Please check the input and try again.');
}

/* ------------------------------------------------------------------ *
 *  日志轮询器（可停止、防重入、防旧回调）
 * ------------------------------------------------------------------ */
function LogPoller(opts) {
	var timer = null, active = false, inFlight = false, generation = 0;
	var startedAt = 0, fails = 0;

	function tick() {
		if (!active || inFlight) return;
		inFlight = true;
		var cur = generation;

		Promise.resolve().then(function() {
			return opts.status();
		}).then(function(s) {
			if (!active || cur !== generation) return;
			fails = 0;
			s = s || {};
			var code = s.code || s.state || s.status;

			// 整体超时：后端没有任何响应时必须给出明确结果，
			// 不能让按钮一直停在“正在检查上游…”。
			if (opts.maxMs && startedAt && (Date.now() - startedAt > opts.maxMs)) {
				stop();
				if (opts.onDone) opts.onDone({ state: 'error', code: 'timeout' });
				return;
			}

			if (opts.textEl) {
				var el = typeof opts.textEl === 'string' ? document.getElementById(opts.textEl) : opts.textEl;
				if (el && s.log) {
					var atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 12;
					if (el.textContent !== s.log) el.textContent = s.log;
					if (atBottom) el.scrollTop = el.scrollHeight;
				}
			}

			if (opts.bar && code === 'downloading' && s.progress != null) setBar(opts.bar, s.progress);
			if (opts.onTick) opts.onTick(s);

			var done = opts.terminal ? opts.terminal(s) : (code === 'done' || code === 'error');
			if (done) {
				stop();
				if (opts.onDone) opts.onDone(s);
			}
		}).catch(function() {
			// 连续多次调用失败（RPC 未注册 / 后端崩溃）时停止轮询并报错，
			// 否则界面会永远停在“进行中”。
			if (!active || cur !== generation) return;
			fails++;
			if (fails >= (opts.maxFails || 6)) {
				stop();
				if (opts.onDone) opts.onDone({ state: 'error', code: 'rpc_unreachable' });
			}
		}).then(function() {
			if (cur === generation) inFlight = false;
		});
	}

	function start(interval) {
		stop();
		active = true;
		startedAt = Date.now();
		fails = 0;
		timer = window.setInterval(tick, interval || opts.interval || 1500);
		tick();
	}

	function stop() {
		active = false;
		generation++;
		inFlight = false;
		if (timer) { window.clearInterval(timer); timer = null; }
	}

	return { start: start, stop: stop };
}

/* ------------------------------------------------------------------ *
 *  小工具
 * ------------------------------------------------------------------ */
function fmtBytes(kb) {
	if (!kb) return '—';
	var n = Number(kb);
	if (isNaN(n) || n <= 0) return '—';
	if (n >= 1024) return (n / 1024).toFixed(1) + ' MB';
	return Math.round(n) + ' KB';
}

function fmtDuration(sec) {
	var s = Number(sec);
	if (!s || s < 0 || isNaN(s)) return '—';
	var d = Math.floor(s / 86400),
	    h = Math.floor((s % 86400) / 3600),
	    m = Math.floor((s % 3600) / 60),
	    x = Math.floor(s % 60);
	var out = '';
	if (d) out += d + T('d') + ' ';
	if (d || h) out += h + T('h') + ' ';
	if (d || h || m) out += m + T('m') + ' ';
	out += x + T('s');
	return out;
}

// 后端 releases 是 JSON 字符串，这里统一解析成数组
function parseReleases(raw) {
	if (!raw) return [];
	if (typeof raw === 'object') return Array.isArray(raw) ? raw : [];
	try {
		var v = JSON.parse(raw);
		return Array.isArray(v) ? v : [];
	} catch (e) {
		return [];
	}
}

/* ------------------------------------------------------------------ *
 *  初始化
 * ------------------------------------------------------------------ */
try {
	var _ct = localStorage.getItem('fbq-theme');
	if (_ct === 'auto' || _ct === 'dark' || _ct === 'light') {
		themeMode = _ct;
		themeState = _ct === 'auto' ? systemTheme() : _ct;
		applyTheme(themeState);
	}
} catch (e) {}
try {
	var _cb = localStorage.getItem('fbq-bg');
	if (_cb === '0' || _cb === '1') {
		bgState = _cb;
		bg.apply(_cb);
	}
} catch (e) {}

injectCSS();
try { theme.load(); } catch (e) {}
try { bg.load(); } catch (e) {}

/* ------------------------------------------------------------------ *
 *  导出：构造函数 + 静态方法
 * ------------------------------------------------------------------ */
var _exports = {
	__name: 'filebrowserQuantumCommon',
	FBQ_ASSET_VERSION: FBQ_ASSET_VERSION,
	T: T,
	fmt: fmt,
	rpc: rpcCall,
	resolveDefault: resolveDefault,
	fval: fval,
	icon: icon,
	theme: theme,
	bg: bg,
	initThemeButton: initThemeButton,
	buildCard: buildCard,
	buildGrid: buildGrid,
	buildFormRow: buildFormRow,
	buildFormGroup: buildFormGroup,
	commitSettings: commitSettings,
	UCI_CONFIG: UCI_CONFIG,
	UCI_SECTION: UCI_SECTION,
	buildToggle: buildToggle,
	buildIconBtn: buildIconBtn,
	buildBar: buildBar,
	setBar: setBar,
	buildLinkBtn: buildLinkBtn,
	buildKVGrid: buildKVGrid,
	buildInfoTiles: buildInfoTiles,
	setState: setState,
	setText: setText,
	setVis: setVis,
	rowVis: rowVis,
	showToast: showToast,
	taskMessage: taskMessage,
	saveMessage: saveMessage,
	LogPoller: LogPoller,
	fmtBytes: fmtBytes,
	fmtDuration: fmtDuration,
	parseReleases: parseReleases
};

var _class = baseclass.extend(_exports);

// 关键：把方法同时挂到构造函数（静态），C.rpc() / C.T() 才不是 undefined
for (var _k in _exports) {
	_class[_k] = _exports[_k];
}

return _class;
