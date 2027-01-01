/* ============================================================
   MinePage 前端公共脚本（app.js）
   职责：图标库 / 统一顶栏 / 搜索下拉 / 站点卡片（含实时封面）/ 轻提示
   ------------------------------------------------------------
   所有数据都来自服务端 /api/*，这里不再有演示数据。
   页面脚本只按需调用 MP.*，不要把业务请求塞进这个文件。
   ============================================================ */

(function () {
  'use strict';

  /* ----------------------------------------------------------
     1. 图标库（内联 SVG，跟随 currentColor）
     ---------------------------------------------------------- */

  class IconRenderer {
    static ICONS = {
      logo: '<rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" stroke="none"/><path d="M10 8.2l6 3.8-6 3.8z" fill="#fff" stroke="none"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>',
      play: '<path d="M8 5.5l10 6.5-10 6.5z" fill="currentColor" stroke="none"/>',
      view: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/>',
      like: '<path d="M7 21V10l4.2-7.2c1.4.2 2 1.2 2 2.6V10h4.6a2 2 0 0 1 1.96 2.4l-1.15 6.2A2 2 0 0 1 16.65 21z"/><path d="M7 10H3.6v11H7"/>',
      fav: '<path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9 6.8 19.65l1-5.8-4.2-4.1 5.8-.85z"/>',
      comment: '<path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9.5L5 20v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
      bell: '<path d="M18 16.5v-5.5a6 6 0 1 0-12 0v5.5L4 18.5h16z"/><path d="M10 21h4"/>',
      message: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7.5l8.5 5.6 8.5-5.6"/>',
      folder: '<path d="M3 7.5a2 2 0 0 1 2-2h3.6l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>',
      upload: '<path d="M12 4.5v11"/><path d="M7.5 9L12 4.5 16.5 9"/><path d="M4.5 19.5h15"/>',
      user: '<circle cx="12" cy="8.2" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
      settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 2.6-1.5l2.4 1 2-3.4z"/>',
      logout: '<path d="M15 12H4.5"/><path d="M9 7.5L4.5 12 9 16.5"/><path d="M13.5 4h4.5a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1-1.5 1.5h-4.5"/>',
      home: '<path d="M4 11l8-6.8 8 6.8"/><path d="M6.2 10v10h11.6V10"/>',
      shield: '<path d="M12 3l7 2.6v5.6c0 4.3-2.9 8-7 9.8-4.1-1.8-7-5.5-7-9.8V5.6z"/>',
      fire: '<path d="M12 2.5s5 4.2 5 9a5 5 0 0 1-10 0c0-1.8.9-3 1.6-3.6.2 1.2.9 1.9 1.6 1.9 1.2 0 1.8-2.3 1.8-7.3z"/>',
      coin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9"/><path d="M9.2 12h5.6"/>',
      share: '<circle cx="6" cy="12" r="2.4"/><circle cx="18" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M8.1 10.9l7.8-3.7M8.1 13.1l7.8 3.7"/>',
      left: '<path d="M15 5.5L8.5 12 15 18.5"/>',
      right: '<path d="M9 5.5L15.5 12 9 18.5"/>',
      up: '<path d="M12 19V6"/><path d="M7 11l5-5 5 5"/>',
      down: '<path d="M12 5v13"/><path d="M7 13l5 5 5-5"/>',
      triUp: '<path d="M12 6.5l7.5 11h-15z" fill="currentColor" stroke="none"/>',
      expand: '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>',
      contract: '<path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M9 20v-5H4"/><path d="M15 20v-5h5"/>',
      external: '<path d="M14 4h6v6"/><path d="M20 4L11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
      refresh: '<path d="M20 12a8 8 0 1 1-2.35-5.65"/><path d="M20 4v4h-4"/>',
      plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
      grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
      list: '<path d="M8 6.5h12"/><path d="M8 12h12"/><path d="M8 17.5h12"/><path d="M4 6.5h.01M4 12h.01M4 17.5h.01"/>',
      edit: '<path d="M4 20h4l10-10-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
      trash: '<path d="M4.5 7h15"/><path d="M9.5 7V5h5v2"/><path d="M6.5 7l1 13h9l1-13"/>',
      check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
      star: '<path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9 6.8 19.65l1-5.8-4.2-4.1 5.8-.85z"/>',
    };

    /**
     * 生成图标 SVG 字符串。
     * @param {string} name 图标名
     * @param {string} [cls] 附加 class
     * @param {number} [size] 同时写入 width/height 属性（不依赖外部 CSS 也能有尺寸）
     */
    icon(name, cls, size) {
      const inner = IconRenderer.ICONS[name] || '';
      return '<svg viewBox="0 0 24 24"'
        + (size ? ' width="' + size + '" height="' + size + '"' : '')
        + ' fill="none" stroke="currentColor" stroke-width="1.8"'
        + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"'
        + (cls ? ' class="' + cls + '"' : '') + '>' + inner + '</svg>';
    }
  }

  /* ----------------------------------------------------------
     2. 工具函数与形态转换
     ---------------------------------------------------------- */

  class TextFormatter {
    /** 封面渐变：按站点名散列到固定色板，保证每次刷新颜色一致。 */
    static GRADS = [
      'linear-gradient(135deg,#fb7299,#ffb3c8)',
      'linear-gradient(135deg,#23ade5,#7fd6f5)',
      'linear-gradient(135deg,#7c5cff,#b7a6ff)',
      'linear-gradient(135deg,#ff8f3c,#ffc78a)',
      'linear-gradient(135deg,#2ac864,#8ce4ae)',
      'linear-gradient(135deg,#f0656f,#ffb0b0)',
      'linear-gradient(135deg,#00b7c3,#7fe3e9)',
      'linear-gradient(135deg,#8a6d3b,#d8c39a)',
    ];

    // 与后端 lib/sites.js 的 SITE_TAGS 保持一致（key 存库，label 给人看）。
    // 'hot' 是前端伪标签（服务端词表里没有），首页把它映射成 sort=views。
    static TAGS = [
      { key: '', label: '全部' },
      { key: 'hot', label: '热门' },
      { key: 'resume', label: '求职简历' },
      { key: 'portfolio', label: '作品集' },
      { key: 'social', label: '社交聚合页' },
      { key: 'blog', label: '技术博客' },
      { key: 'event', label: '活动落地页' },
      { key: 'opensource', label: '开源项目' },
      { key: 'docs', label: '学习笔记' },
      { key: 'other', label: '其他' },
    ];

    static pad2(n) {
      return String(n).padStart(2, '0');
    }

    /** HTML 转义，所有来自数据源的文本都要过这一层。 */
    esc(text) {
      return String(text == null ? '' : text).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
      })[c]);
    }

    /** 数字友好显示：12345 → 1.2万 */
    fmtNum(n) {
      const v = Number(n) || 0;
      if (v >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
      if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + '万';
      return String(v);
    }

    /** 取站点名首字，用于封面占位。 */
    initial(site) {
      const t = String(site.title || site.name || '?').trim();
      return t ? t[0] : '?';
    }

    /** 封面渐变：按站点名散列到固定色板，保证每次刷新颜色一致。 */
    grad(site) {
      const key = String(site.name || site.title || '');
      let h = 0;
      for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
      return TextFormatter.GRADS[h % TextFormatter.GRADS.length];
    }

    /**
     * 观看包装页地址：/view/<用户名>/<站名>。
     * 站名只在作者名下唯一，指向观看页的链接必须带用户名。
     */
    viewUrl(site) {
      return '/view/' + encodeURIComponent((site.author && site.author.username) || '')
        + '/' + encodeURIComponent(site.name);
    }

    /** 站点访问地址：/qwq/<用户名>/<站名>。 */
    siteUrl(site) {
      return '/qwq/' + encodeURIComponent((site.author && site.author.username) || '')
        + '/' + encodeURIComponent(site.name);
    }

    /** 站点接口地址：/api/sites/<用户名>/<站名><tail>。站名只在作者名下唯一。 */
    siteApi(site, tail) {
      return '/api/sites/' + encodeURIComponent((site.author && site.author.username) || '')
        + '/' + encodeURIComponent(site.name) + (tail || '');
    }

    /** 时间戳 / ISO 字符串 → Date；无效值返回 null。 */
    toDate(value) {
      if (value === null || value === undefined || value === '') return null;
      const d = value instanceof Date ? value : new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    }

    /** 相对时间：刚刚 / n 分钟前 / n 小时前 / n 天前 / 2026-10-06。 */
    timeAgo(value) {
      const d = this.toDate(value);
      if (!d) return '';
      const diff = (Date.now() - d.getTime()) / 1000;
      if (diff < 60) return '刚刚';
      if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
      if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
      if (diff < 86400 * 30) return Math.floor(diff / 86400) + ' 天前';
      return d.getFullYear() + '-' + TextFormatter.pad2(d.getMonth() + 1) + '-' + TextFormatter.pad2(d.getDate());
    }

    /** 绝对时间：10-06 20:31。 */
    fmtTime(value) {
      const d = this.toDate(value);
      if (!d) return '';
      return TextFormatter.pad2(d.getMonth() + 1) + '-' + TextFormatter.pad2(d.getDate())
        + ' ' + TextFormatter.pad2(d.getHours()) + ':' + TextFormatter.pad2(d.getMinutes());
    }

    tagLabel(key) {
      const t = TextFormatter.TAGS.find((x) => x.key === key);
      return t ? t.label : '';
    }
  }

  /* ----------------------------------------------------------
     2.1 接口
     ---------------------------------------------------------- */

  class ApiClient {
    /**
     * 调 JSON 接口：非 2xx 或 ok:false 一律抛错（message 用服务端文案）。
     * err.status 保留状态码，401 时调用方可以引导去登录。
     *
     * POST / PUT 即使没有参数也补一个 {}：服务端的 readBody 要解析 JSON，
     * 空请求体会被当成格式错误回 400。
     * @param {string} path
     * @param {{method?:string, body?:any}} [opt]
     */
    async api(path, opt) {
      const o = opt || {};
      const method = o.method || 'GET';
      const hasBody = o.body !== undefined || method === 'POST' || method === 'PUT';
      const body = hasBody ? (o.body === undefined ? {} : o.body) : undefined;

      const res = await fetch(path, {
        method,
        headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(body) : undefined,
      });

      let data = null;
      try { data = await res.json(); } catch { /* 204 或空响应 */ }

      if (!res.ok || (data && data.ok === false)) {
        const err = new Error((data && data.message) || '请求失败（' + res.status + '）');
        err.status = res.status;
        throw err;
      }
      return data || {};
    }
  }

  /* ----------------------------------------------------------
     3. 当前登录用户
     ---------------------------------------------------------- */

  class Session {
    constructor() {
      // 已拿到手的当前用户（未登录或还没拉到时为 null）；页面里请用 await MP.me()。
      this.ME = null;
      this.mePromise = null;
    }

    /** 服务端 user 对象 → 前端通用形状（name 用用户名，没有显示名这个概念）。 */
    normalizeMe(user, extra) {
      if (!user) return null;
      return {
        id: user.id,
        name: user.username || user.email,
        username: user.username,
        email: user.email,
        isAdmin: Boolean(user.isAdmin),
        bio: user.bio || '',
        coins: Number(user.coins ?? 0),
        createdAt: user.createdAt,
        unread: extra?.unread ?? 0,
        unreadMessages: extra?.unreadMessages ?? 0,
      };
    }

    /**
     * 当前登录用户（带 1 次缓存）。未登录返回 null。
     * opt.refresh=true 强制重新拉取（改名、封禁后需要）。
     */
    async me(opt) {
      if (this.mePromise && !(opt && opt.refresh)) return this.mePromise;

      this.mePromise = fetch('/api/me')
        .then((res) => res.json())
        .then((data) => {
          this.ME = this.normalizeMe(data.user, data);
          return this.ME;
        })
        .catch(() => {
          this.ME = null;
          return null;
        });
      return this.mePromise;
    }

    /** 同步取缓存里的当前用户（只在 MP.me() 已完成后有意义）。 */
    currentUser() {
      return this.ME;
    }

    /** 登录态失效时统一回登录页，并把原地址带回来。 */
    async requireLogin() {
      const me = await this.me();
      if (!me) {
        location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
        return null;
      }
      return me;
    }
  }

  /* ----------------------------------------------------------
     4. 搜索历史（localStorage）
     ---------------------------------------------------------- */

  class SearchHistory {
    static HIST_KEY = 'mp_search_hist';
    static HIST_MAX = 8;

    searchHist() {
      try {
        const raw = localStorage.getItem(SearchHistory.HIST_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.slice(0, SearchHistory.HIST_MAX) : [];
      } catch { return []; }
    }

    pushSearchHist(word) {
      const w = String(word || '').trim();
      if (!w) return;
      const list = this.searchHist().filter((x) => x !== w);
      list.unshift(w);
      try { localStorage.setItem(SearchHistory.HIST_KEY, JSON.stringify(list.slice(0, SearchHistory.HIST_MAX))); } catch { /* 忽略隐私模式报错 */ }
    }

    clearSearchHist() {
      try { localStorage.removeItem(SearchHistory.HIST_KEY); } catch { /* 同上 */ }
    }

    /** 统一搜索跳转：首页以 ?q= 呈现结果（不改 server 路由）。 */
    goSearch(word) {
      const w = String(word || '').trim();
      if (!w) return;
      this.pushSearchHist(w);
      location.href = '/?q=' + encodeURIComponent(w);
    }
  }

  /* ----------------------------------------------------------
     5. 顶栏与搜索下拉
     ---------------------------------------------------------- */

  // 左侧导航只剩排行榜：首页由 logo 承担，收藏 / 历史已在右侧图标组里
  const NAVS = [
    { key: 'rank', label: '排行榜', href: '/?sort=rank' },
  ];

  // 顶栏搜索下拉只有搜索历史和用户联想，不展示「热门搜索词」：
  // 那是把用户私下搜的词公示给所有人，隐私上站不住。

  class SearchDropdown {
    constructor(header, deps) {
      this.history = deps.history;
      this.api = deps.api;
      this.ts = header.querySelector('#ts');
      this.input = header.querySelector('#tsInput');
      this.histBox = header.querySelector('#tsHist');
      this.usersBox = header.querySelector('#tsUsers');
      this.searchTimer = null;
      this.searchSeq = 0;

      const params = new URLSearchParams(location.search);
      if (params.get('q')) this.input.value = params.get('q');

      this.input.addEventListener('input', () => this.handleInput());
      this.renderHist();
      header.querySelector('#tsClear').addEventListener('mousedown', (e) => this.handleClear(e));
      this.input.addEventListener('focus', () => this.handleFocus());
      this.input.addEventListener('blur', () => this.handleBlur());
      // 点击搜索区域任意空白处也能展开面板
      this.ts.addEventListener('click', (e) => this.handleTsClick(e));
      header.querySelector('#tsForm').addEventListener('submit', (e) => this.handleSubmit(e));
      document.addEventListener('click', (e) => this.handleDocumentClick(e));
    }

    renderHist() {
      const list = this.history.searchHist();
      if (!list.length) { this.histBox.innerHTML = '<span class="none">还没有搜索记录</span>'; return; }
      this.histBox.textContent = '';
      list.forEach((w) => {
        const el = document.createElement('span');
        el.className = 'chip';
        el.textContent = w;
        el.addEventListener('mousedown', (e) => { e.preventDefault(); this.history.goSearch(w); });
        this.histBox.appendChild(el);
      });
    }

    // 用户联想：输入非空时把「用户」分区插在历史下面，回车仍然按页面搜索
    renderUsers(list) {
      if (!list.length) { this.usersBox.hidden = true; this.usersBox.textContent = ''; return; }
      this.usersBox.hidden = false;
      this.usersBox.innerHTML = '<div class="tsSec"><span>用户</span></div>';
      const wrap = document.createElement('div');
      wrap.className = 'tsHist';
      list.forEach((u) => {
        const a = document.createElement('a');
        a.className = 'chip';
        a.href = '/qwq/' + encodeURIComponent(u.username);
        a.textContent = u.username;
        a.title = u.bio || u.username;
        wrap.appendChild(a);
      });
      this.usersBox.appendChild(wrap);
    }

    handleInput() {
      const kw = this.input.value.trim();
      clearTimeout(this.searchTimer);
      if (!kw) { this.renderUsers([]); return; }

      this.searchTimer = setTimeout(() => { this.searchUsers(kw); }, 220);
    }

    async searchUsers(kw) {
      const seq = ++this.searchSeq;
      try {
        const data = await this.api.api('/api/users/search?q=' + encodeURIComponent(kw));
        if (seq === this.searchSeq) this.renderUsers(data.users);
      } catch {
        if (seq === this.searchSeq) this.renderUsers([]);
      }
    }

    handleClear(e) {
      e.preventDefault();
      this.history.clearSearchHist();
      this.renderHist();
    }

    handleFocus() {
      this.renderHist();
      this.ts.classList.add('open');
    }

    handleBlur() {
      setTimeout(() => this.ts.classList.remove('open'), 120);
    }

    handleTsClick(e) {
      if (e.target.closest('.tsPanel')) return;
      this.input.focus();
      this.ts.classList.add('open');
    }

    handleSubmit(e) {
      e.preventDefault();
      this.history.goSearch(this.input.value);
    }

    handleDocumentClick(e) {
      if (!this.ts.contains(e.target)) this.ts.classList.remove('open');
    }
  }

  class Topbar {
    constructor(deps) {
      this.icons = deps.icons;
      this.formatter = deps.formatter;
      this.session = deps.session;
      this.history = deps.history;
      this.api = deps.api;
      this.searchDropdown = null;
    }

    /** 根据当前路径推断高亮的导航项。 */
    currentNav() {
      const p = location.pathname;
      const q = new URLSearchParams(location.search).get('q');
      if (p === '/' || p === '/index.html') {
        if (q) return 'search';
        if (new URLSearchParams(location.search).get('sort') === 'rank') return 'rank';
        return 'home';
      }
      if (p.startsWith('/notifications')) return 'dynamic';
      if (p.startsWith('/messages')) return 'messages';
      return '';
    }

    /** 顶栏用户区。me 为 null 时显示「未登录」入口。 */
    tuserHtml(me) {
      if (!me) {
        return '<a class="tlogin" href="/login">登录 / 注册</a>';
      }
      const initial = this.formatter.esc((me.name || '?').charAt(0));
      const dot = (n) => (n ? '<i class="dot">' + n + '</i>' : '');
      return ''
        + '<div class="tacts">' + [
          { key: 'messages', href: '/messages', ic: 'message', label: '消息', dot: me.unreadMessages },
          { key: 'dynamic', href: '/notifications', ic: 'bell', label: '动态', dot: me.unread },
          { key: 'favorites', href: '/favorites', ic: 'folder', label: '收藏' },
          { key: 'history', href: '/history', ic: 'history', label: '历史' },
          { key: 'create', href: '/sites', ic: 'grid', label: '创作' },
        ].map((a) => '<a class="tact" href="' + a.href + '" title="' + a.label + '">'
          + this.icons.icon(a.ic) + '<span>' + a.label + '</span>' + dot(a.dot) + '</a>').join('')
        + '</div>'
        + '<div class="tuser" id="tuser">'
        +   '<div class="avatar sm" title="' + this.formatter.esc(me.name) + '">' + initial + '</div>'
        +   '<div class="tmenu">'
        +     '<div class="who">' + this.formatter.esc(me.name) + '<small>' + this.formatter.esc(me.email) + '</small></div>'
        +     '<hr>'
        +     '<a href="/qwq/' + encodeURIComponent(me.username) + '">' + this.icons.icon('user') + '我的主页</a>'
        +     '<a href="/account">' + this.icons.icon('settings') + '账号设置</a>'
        +     '<a href="/account#coinSection">' + this.icons.icon('coin') + '硬币 ' + this.formatter.fmtNum(me.coins) + ' 枚</a>'
        +     '<a href="/sites">' + this.icons.icon('grid') + '创作</a>'
        +     (me.isAdmin ? '<a href="/admin">' + this.icons.icon('shield') + '管理后台</a>' : '')
        +     '<hr>'
        +     '<a href="/login" id="tLogout">' + this.icons.icon('logout') + '退出登录</a>'
        +   '</div>'
        + '</div>';
    }

    topbarHtml(active, me) {
      const nav = NAVS.map((n) => '<a href="' + n.href + '"'
        + (active === n.key ? ' class="on"' : '') + '>' + n.label + '</a>').join('');

      return ''
        + '<div class="tinner">'
        +   '<a class="tlogo" href="/" title="首页">' + this.icons.icon('logo') + '<span class="tname">MinePage</span></a>'
        +   '<nav class="tnav">' + nav + '</nav>'
        +   '<div class="tsearch" id="ts">'
        +     '<form class="tsForm" id="tsForm" autocomplete="off">'
        +       '<input id="tsInput" type="search" placeholder="搜索感兴趣的页面…" maxlength="50">'
        +       '<button type="submit" title="搜索">' + this.icons.icon('search') + '</button>'
        +     '</form>'
        +     '<div class="tsPanel">'
        +       '<div class="tsSec"><span>搜索历史</span><span class="clr" id="tsClear">清空</span></div>'
        +       '<div class="tsHist" id="tsHist"></div>'
        +       '<div id="tsUsers" hidden></div>'
        +     '</div>'
        +   '</div>'
        +   '<div id="tuserSlot">' + this.tuserHtml(me) + '</div>'
        + '</div>';
    }

    handleHeaderUserClick(e) {
      const tu = e.target.closest('#tuser');
      if (!tu) return;
      if (e.target.closest('#tLogout')) return;
      tu.classList.toggle('open');
    }

    handleDocumentUserClick(e, header) {
      const tu = header.querySelector('#tuser');
      if (tu && !tu.contains(e.target)) tu.classList.remove('open');
    }

    handleLogout(e) {
      if (!e.target.closest('#tLogout')) return;
      e.preventDefault();
      // 有真实会话时先清掉，再回登录页；无会话时该请求只是空操作
      fetch('/api/auth/logout', { method: 'POST' })
        .catch(() => { /* 忽略网络异常，直接跳转 */ })
        .finally(() => { location.href = '/login'; });
    }

    /**
     * 挂载顶栏：注入到 body 最前。用户区先按缓存渲染（未登录态），
     * /api/me 回来后原地替换，不阻塞页面其余部分的渲染。
     * @param {{active?:string}} [opt]
     */
    topbar(opt) {
      const o = opt || {};
      const active = o.active || this.currentNav();
      const header = document.createElement('header');
      header.className = 'topbar';
      header.innerHTML = this.topbarHtml(active, this.session.currentUser());
      document.body.insertBefore(header, document.body.firstChild);

      // 搜索下拉：聚焦展开、失焦收起、历史回填
      this.searchDropdown = new SearchDropdown(header, {
        history: this.history,
        api: this.api,
      });

      // 用户区：头像下拉、退出登录。用户区会随 /api/me 重绘，所以事件挂在 header 上做委托。
      header.addEventListener('click', (e) => this.handleHeaderUserClick(e));
      document.addEventListener('click', (e) => this.handleDocumentUserClick(e, header));
      header.addEventListener('click', (e) => this.handleLogout(e));

      // 拉到真实登录态后替换用户区
      this.session.me().then((me) => {
        const slot = header.querySelector('#tuserSlot');
        if (!slot) return;
        slot.innerHTML = this.tuserHtml(me);
      });

      return header;
    }
  }

  /* ----------------------------------------------------------
     5.1 本地布尔开关（观看页的底栏收起状态等）
     ---------------------------------------------------------- */

  class Preferences {
    /** 读取本地布尔开关（隐私模式下静默降级）。 */
    readFlag(key) {
      try { return localStorage.getItem(key) === '1'; } catch { return false; }
    }

    /** 写入本地布尔开关。 */
    writeFlag(key, on) {
      try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* 忽略 */ }
    }
  }

  /* ----------------------------------------------------------
     6. 站点卡片（首页 / 搜索结果 / 创作者主页共用）与封面
     ---------------------------------------------------------- */

  class CoverService {
    // 虚拟视口：封面 = 站点在桌面宽度下的首屏，再等比缩进封面框
    static VIEW = { w: 1280, h: 720 };
    static MAX = 3;         // 并发闸门：同时最多载入 3 张，其余按可见顺序排队
    static DWELL = 400;     // 进视口停留这么久才排队（快速滚过的不浪费流量）
    static TIMEOUT = 6000;  // 超时放行下一张，避免个别慢站卡住整条队列
    static HOVER_DELAY = 300;
    static PEEK_SPEED = 45; // 悬停下翻速度（屏幕像素/秒）

    constructor(deps) {
      this.formatter = deps.formatter;
      this.busy = 0;
      this.queue = [];
      // 服务端注入的滚动代理解析完会广播 mpReady：那时才揭幕，并补发悬停下翻速度
      window.addEventListener('message', (e) => this.onFrameMessage(e));
    }

    /* ---------------- 描述符：页面只认识这一种形状 ---------------- */

    /** 站点对象 → 封面描述符（页面不再自己拼 URL、不再自己判断 hasCover）。 */
    describe(site) {
      const owner = (site && ((site.author && site.author.username) || site.owner)) || '';
      const name = (site && site.name) || '';
      const linked = Boolean(owner && name);
      return {
        key: linked ? owner + '/' + name : '',
        url: linked ? '/qwq/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name) : '',
        coverUrl: linked && site.hasCover
          ? '/api/sites/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name) + '/cover'
          : '',
        initial: site ? this.formatter.initial(site) : '',
        grad: site ? this.formatter.grad(site) : '',
        title: (site && (site.title || site.name)) || '',
      };
    }

    /** 只有 URL 的场景（草稿卡 / 发布弹窗）。 */
    fromUrl(url) {
      return { key: String(url || ''), url: String(url || ''), coverUrl: '', initial: '', grad: '', title: '' };
    }

    /* ---------------- 占位与真图层（幂等，可重复调用） ---------------- */

    paint(el, desc, opt = {}) {
      if (!el || !desc) return el;
      el.classList.add('mpCover');
      if (opt.variant) el.classList.add('mpCover--' + opt.variant);
      if (desc.grad) el.style.background = desc.grad;

      let ch = el.querySelector(':scope > .mpCover__char');
      if (desc.initial) {
        if (!ch) {
          ch = document.createElement('span');
          ch.className = 'mpCover__char';
          el.insertBefore(ch, el.firstChild); // 首字在最底层，角标 / 标题压在上面
        }
        if (ch.textContent !== desc.initial) ch.textContent = desc.initial;
      } else if (ch) {
        ch.remove();
      }

      const img = el.querySelector(':scope > .mpCover__img');
      if (desc.coverUrl) {
        if (!img) {
          const i = document.createElement('img');
          i.className = 'mpCover__img';
          i.alt = '';
          i.loading = 'lazy';
          i.decoding = 'async';
          i.referrerPolicy = 'no-referrer';
          i.addEventListener('error', () => i.remove()); // 加载失败露出下层占位
          i.src = desc.coverUrl;
          el.appendChild(i);
        } else if (img.getAttribute('src') !== desc.coverUrl) {
          img.src = desc.coverUrl;
        }
      } else if (img) {
        img.remove();
      }
      return el;
    }

    /* ---------------- 入口 ---------------- */

    /**
     * 给一个封面框挂上封面（外壳 / 占位 / 真图 / 实时首屏都在这里决定）。
     * @param {HTMLElement} el 封面框（要有确定尺寸）
     * @param {object} desc describe(site) / fromUrl(url)
     * @param {{variant?:string, live?:'auto'|'hover'|'off', peek?:boolean, view?:{w,h}, onReady?:Function}} opt
     * @returns {HTMLIFrameElement|null}
     */
    mount(el, desc, opt = {}) {
      if (!el || !desc) return null;
      this.paint(el, desc, opt);
      const live = opt.live || 'auto';
      if (live === 'off' || !desc.url) return null;

      const frame = live === 'hover' ? null : this.ensureFrame(el, desc, opt);
      this.bindHover(el, desc, opt);
      return frame;
    }

    /** 悬停：需要时补建 iframe（hover 模式），并按需驱动内部下翻。 */
    bindHover(el, desc, opt = {}) {
      if (el.dataset.mpHover === '1') return;
      el.dataset.mpHover = '1';
      let timer = null;
      el.addEventListener('mouseenter', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.ensureFrame(el, desc, Object.assign({}, opt, { immediate: true }));
          if (opt.peek !== false) this.peekStart(el);
        }, CoverService.HOVER_DELAY);
      });
      el.addEventListener('mouseleave', () => {
        clearTimeout(timer);
        this.peekStop(el);
      });
    }

    /* ---------------- 实时首屏 iframe ---------------- */

    ensureFrame(el, desc, opt = {}) {
      if (!el || !desc || !desc.url) return null;
      const existing = el.querySelector(':scope > iframe.mpCover__frame');
      if (existing) return existing;

      const view = opt.view || CoverService.VIEW;
      const frame = document.createElement('iframe');
      frame.className = 'mpCover__frame';
      frame.referrerPolicy = 'no-referrer';
      // 只给脚本不给同源：站点 JS 照常跑，但摸不到父页面和 cookie
      frame.sandbox = 'allow-scripts';
      frame.setAttribute('scrolling', 'no');
      frame.mpEl = el;
      frame.mpView = view;
      el.appendChild(frame);

      const state = { armed: false, released: false, revealed: false };
      frame.mpState = state;
      frame.mpReveal = () => {
        if (state.revealed) return;
        state.revealed = true;
        frame.classList.add('is-ready');
        frame.dataset.loaded = '1';
        if (opt.onReady) opt.onReady(frame);
        if (el.dataset.mpPeekWanted === '1') this.peekStart(el);
      };

      const release = () => {
        if (state.released) return;
        state.released = true;
        this.busy = Math.max(0, this.busy - 1);
        this.pumpQueue();
      };

      const arm = () => {
        if (state.armed || !frame.isConnected || !el.clientWidth) return;
        state.armed = true;
        this.busy += 1;
        this.fit(frame, el, view);
        frame.addEventListener('load', () => { frame.mpReveal(); release(); }, { once: true });
        setTimeout(release, CoverService.TIMEOUT); // 一直不 load 也要归还并发槽
        if (typeof ResizeObserver !== 'undefined') {
          frame.mpResize = new ResizeObserver(() => this.fit(frame, el, view));
          frame.mpResize.observe(el);
        }
        frame.src = desc.url + '?mpcover=1';
      };
      frame.mpArm = arm;

      if (opt.immediate) arm();
      else this.observe(el, arm);
      return frame;
    }

    /* ---------------- 排期 / 缩放 / 下翻 ---------------- */

    pumpQueue() {
      while (this.busy < CoverService.MAX && this.queue.length) this.queue.shift()();
    }

    /** 滚进视口且停留一小会儿才真正载入；快速滚过的卡片不浪费流量。 */
    observe(el, arm) {
      if (typeof IntersectionObserver === 'undefined') {
        setTimeout(arm, CoverService.DWELL);
        return;
      }
      const io = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            if (el.mpDwell) continue;
            el.mpDwell = setTimeout(() => {
              io.disconnect();
              el.mpDwell = null;
              this.queue.push(arm);
              this.pumpQueue();
            }, CoverService.DWELL);
          } else if (el.mpDwell) {
            clearTimeout(el.mpDwell);
            el.mpDwell = null;
          }
        }
      }, { threshold: 0.02 });
      io.observe(el);
    }

    /** iframe 按容器宽度等比缩放，多出的高度由容器的 overflow:hidden 裁掉。 */
    fit(frame, el, view) {
      const w = el.clientWidth;
      if (!w) return false;
      frame.style.width = view.w + 'px';
      frame.style.height = view.h + 'px';
      frame.style.transformOrigin = '0 0';
      frame.style.transform = 'scale(' + (w / view.w) + ')';
      return true;
    }

    /** 容器尺寸变了（轮播切图 / 窗口缩放）重算缩放。 */
    refit(el) {
      const frame = el && el.querySelector(':scope > iframe.mpCover__frame');
      if (!frame) return false;
      return this.fit(frame, el, frame.mpView || CoverService.VIEW);
    }

    peekStart(el) {
      if (!el) return;
      el.dataset.mpPeekWanted = '1';
      const frame = el.querySelector(':scope > iframe.mpCover__frame');
      if (!frame || !frame.contentWindow) return;
      const view = frame.mpView || CoverService.VIEW;
      const scale = el.clientWidth / view.w;
      if (!scale) return;
      try {
        frame.contentWindow.postMessage({ mpPeekSpeed: Math.round(CoverService.PEEK_SPEED / scale) }, '*');
      } catch (e) { /* 代理还没跑起来，等 mpReady 补发 */ }
    }

    peekStop(el) {
      if (!el) return;
      el.dataset.mpPeekWanted = '';
      const frame = el.querySelector(':scope > iframe.mpCover__frame');
      if (!frame || !frame.contentWindow) return;
      try { frame.contentWindow.postMessage({ mpPeekStop: 1 }, '*'); } catch (e) { /* ignore */ }
    }

    /** 服务端注入的代理就绪广播：揭幕 + 补发下翻速度。 */
    onFrameMessage(e) {
      const data = e.data;
      if (!data || !data.mpReady) return;
      const frames = document.querySelectorAll('iframe.mpCover__frame');
      for (const frame of frames) {
        if (frame.contentWindow !== e.source) continue;
        if (frame.mpReveal) frame.mpReveal();
        return;
      }
    }

    /** 摘掉封面（轮播淘汰旧项、列表重绘时用）。 */
    destroy(el) {
      if (!el) return;
      const frame = el.querySelector(':scope > iframe.mpCover__frame');
      if (!frame) return;
      if (frame.mpResize) frame.mpResize.disconnect();
      const state = frame.mpState;
      if (state && state.armed && !state.released) {
        state.released = true;
        this.busy = Math.max(0, this.busy - 1);
        this.pumpQueue();
      }
      frame.remove();
    }
  }

  class SiteCardRenderer {
    constructor(deps) {
      this.icons = deps.icons;
      this.formatter = deps.formatter;
      this.api = deps.api;
      this.session = deps.session;
      this.toast = deps.toast;
      this.cover = deps.cover;
    }

    /**
     * 生成一张站点卡片。
     * @param {object} site 站点数据（发现流 / 创作者主页 / 收藏 / 历史同一形状）
     * @param {{peek?:boolean}} [opt]
     */
    vcard(site, opt) {
      const o = opt || {};
      const card = document.createElement('div');
      card.className = 'vcard';

      const cover = document.createElement('div');
      cover.className = 'vcover';
      cover.innerHTML = '<span class="vtag">'
        + this.formatter.esc(site.tagLabel || (site.tag ? this.formatter.tagLabel(site.tag) : '') || '页面') + '</span>'
        + '<span class="vviews">' + this.icons.icon('view') + this.formatter.fmtNum(site.views) + '</span>'
        + (site.fileCount > 1
          ? '<span class="vkind">' + site.fileCount + ' 个文件</span>'
          : '');
      // 封面统一走 CoverService：自定义封面图 > 站点实时首屏 > 渐变 + 首字。
      // 有自定义图时先只看图，悬停再拉实时首屏；没有图就直接挂实时首屏（懒加载 + 并发闸门）。
      const desc = this.cover.describe(site);
      this.cover.mount(cover, desc, {
        variant: 'card',
        live: desc.coverUrl ? 'hover' : 'auto',
        peek: o.peek !== false,
      });
      // 整块封面可点：卡片是 div，没有 href，不这么做用户点封面会以为卡片坏了。
      // 快捷赞/藏按钮在 .vops 里、不在封面上，所以不会被这里吃掉。
      const viewHref = this.formatter.viewUrl(site);
      cover.tabIndex = 0;
      cover.setAttribute('role', 'link');
      cover.setAttribute('aria-label', '观看 ' + (site.title || site.name));
      cover.addEventListener('click', () => { location.href = viewHref; });
      cover.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          location.href = viewHref;
        }
      });
      card.appendChild(cover);

      const body = document.createElement('div');
      body.className = 'vbody';

      const title = document.createElement('a');
      title.className = 'vtitle';
      title.href = this.formatter.viewUrl(site);
      title.textContent = site.title || site.name;
      body.appendChild(title);

      const meta = document.createElement('div');
      meta.className = 'vmeta';
      meta.innerHTML = '<span>' + this.icons.icon('like') + this.formatter.fmtNum(site.likes) + '</span>'
        + '<span>' + this.icons.icon('fav') + this.formatter.fmtNum(site.favorites) + '</span>'
        + '<span>' + this.icons.icon('comment') + this.formatter.fmtNum(site.comments) + '</span>';
      body.appendChild(meta);

      const author = document.createElement('div');
      author.className = 'vauthor';
      const a = document.createElement('a');
      a.href = '/qwq/' + encodeURIComponent(site.author.username);
      a.innerHTML = '<span class="avatar xs">' + this.formatter.esc(String(site.author.name || '?').charAt(0)) + '</span>';
      const nm = document.createElement('span');
      nm.className = 'aname';
      nm.textContent = site.author.name;
      a.appendChild(nm);
      author.appendChild(a);
      body.appendChild(author);

      card.appendChild(body);

      // 快捷赞 / 藏：直接打接口，成功后以服务端返回的数字为准
      const ops = document.createElement('div');
      ops.className = 'vops';
      const like = document.createElement('button');
      like.type = 'button';
      like.className = 'op' + (site.liked ? ' on' : '');
      like.innerHTML = this.icons.icon('like') + ' ' + this.formatter.fmtNum(site.likes);
      const fav = document.createElement('button');
      fav.type = 'button';
      fav.className = 'op' + (site.favorited ? ' on' : '');
      fav.innerHTML = this.icons.icon('fav') + ' ' + this.formatter.fmtNum(site.favorites);

      like.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const on = like.classList.contains('on');
        this.interact(like, this.formatter.siteApi(site, '/like'), on ? 'DELETE' : 'POST', 'likes', site, meta, o);
      });
      fav.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const on = fav.classList.contains('on');
        this.interact(fav, this.formatter.siteApi(site, '/favorite'), on ? 'DELETE' : 'POST', 'favorites', site, meta, o);
      });
      ops.appendChild(like);
      ops.appendChild(fav);
      card.appendChild(ops);

      // 自己主页的「作品」：卡片底部多一排管理按钮（编辑 / 删除）。
      // 访问入口就是封面和标题，不再单独放「访问」按钮。
      // 别人的主页不传 opt.manage，就看不到这一排。
      if (o.manage) {
        const manage = document.createElement('div');
        manage.className = 'vmanage';

        const edit = document.createElement('a');
        edit.href = '/edit/' + encodeURIComponent(site.name);
        edit.innerHTML = '<button type="button" class="ghost tiny">编辑</button>';
        manage.appendChild(edit);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'danger tiny';
        del.textContent = '删除';
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (!confirm('确定删除 ' + this.formatter.siteUrl(site) + ' 吗？删了就找不回来了。')) return;
          del.disabled = true;
          try {
            await this.api.api(this.formatter.siteApi(site), { method: 'DELETE' });
            this.toast.toast('已删除 ' + (site.title || site.name));
            if (o.onDelete) o.onDelete(site);
          } catch (err) {
            this.toast.toast(err.message);
          } finally {
            del.disabled = false;
          }
        });
        manage.appendChild(del);

        card.appendChild(manage);
      }

      return card;
    }

    /** 只在登录后允许互动；未登录引导去登录页。 */
    async interact(btn, apiPath, method, countKey, site, meta, opt) {
      if (!(await this.session.me())) {
        this.toast.toast('登录后才能互动');
        location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
        return;
      }
      btn.disabled = true;
      try {
        const data = await this.api.api(apiPath, { method });
        const isOn = data[countKey === 'favorites' ? 'favorited' : 'liked'];
        btn.classList.toggle('on', Boolean(isOn));
        btn.innerHTML = (countKey === 'favorites' ? this.icons.icon('fav') : this.icons.icon('like'))
          + ' ' + this.formatter.fmtNum(data[countKey]);
        site[countKey] = data[countKey];
        // 卡片下方那排数字跟着一起变，别出现「按钮 3、上面还写 2」
        const numbers = meta.querySelectorAll('span');
        if (countKey === 'likes') numbers[0].innerHTML = this.icons.icon('like') + this.formatter.fmtNum(data.likes);
        else numbers[1].innerHTML = this.icons.icon('fav') + this.formatter.fmtNum(data.favorites);
        // 收藏页靠这个回调重拉列表：取消收藏后当前收藏夹可能变空
        if (countKey === 'favorites' && opt.onFavoriteChange) opt.onFavoriteChange(site);
      } catch (err) {
        this.toast.toast(err.message);
      } finally {
        btn.disabled = false;
      }
    }

    /** 批量渲染卡片到容器。 */
    renderCards(box, sites, opt) {
      box.textContent = '';
      if (!sites.length) {
        box.innerHTML = '<div class="empty" style="grid-column:1/-1">没有找到相关页面，换个关键词试试。</div>';
        return;
      }
      sites.forEach((s) => box.appendChild(this.vcard(s, opt)));
    }

    /**
     * 列表行的小封面（历史这类 112px 缩略图）：和卡片封面同一套来源——
     * 自定义上传图 > 站点实时首屏 > 调用方先铺好的渐变+首字。
     * 加载策略用 live:'auto'：滚进视口后和卡片一样自动挂实时首屏（懒加载 + 并发闸门），
     * 不是等悬停才加载。行内缩略图太小，不挂悬停下翻（放大预览在这个尺寸上没有意义），
     * 只显示站点首屏静帧，观感与卡片未悬停时一致。
     */
    rowCover(thumb, site) {
      if (!thumb || !site) return;
      this.cover.mount(thumb, this.cover.describe(site), { variant: 'row', live: 'auto', peek: false });

    }
  }

  /* ----------------------------------------------------------
     7. 轻提示
     ---------------------------------------------------------- */

  class Toast {
    toast(msg) {
      let el = document.getElementById('mpToast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'mpToast';
        el.style.cssText = 'position:fixed;left:50%;top:76px;transform:translateX(-50%);z-index:999;'
          + 'background:rgba(24,25,28,.88);color:#fff;padding:8px 18px;border-radius:999px;'
          + 'font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none';
        document.body.appendChild(el);
      }
      el.textContent = msg;
      el.style.opacity = '1';
      clearTimeout(el._t);
      el._t = setTimeout(() => { el.style.opacity = '0'; }, 1800);
    }
  }

  /* ----------------------------------------------------------
     8. 组装 window.MP 对外 API（名称与签名保持不变）
     ---------------------------------------------------------- */

  const MP = {};
  window.MP = MP;

  const icons = new IconRenderer();
  const formatter = new TextFormatter();
  const api = new ApiClient();
  const session = new Session();
  const history = new SearchHistory();
  const preferences = new Preferences();
  const coverService = new CoverService({ formatter });
  const toast = new Toast();
  const siteCards = new SiteCardRenderer({ icons, formatter, api, session, toast, cover: coverService });
  const topbar = new Topbar({ icons, formatter, session, history, api });

  MP.icon = (name, cls, size) => icons.icon(name, cls, size);
  MP.esc = (text) => formatter.esc(text);
  MP.fmtNum = (n) => formatter.fmtNum(n);
  MP.initial = (site) => formatter.initial(site);
  MP.grad = (site) => formatter.grad(site);
  MP.viewUrl = (site) => formatter.viewUrl(site);
  MP.siteUrl = (site) => formatter.siteUrl(site);
  MP.api = (path, opt) => api.api(path, opt);
  MP.siteApi = (site, tail) => formatter.siteApi(site, tail);
  MP.toDate = (value) => formatter.toDate(value);
  MP.timeAgo = (value) => formatter.timeAgo(value);
  MP.fmtTime = (value) => formatter.fmtTime(value);
  MP.me = (opt) => session.me(opt);
  MP.currentUser = () => session.currentUser();
  MP.requireLogin = () => session.requireLogin();
  MP.TAGS = TextFormatter.TAGS;
  MP.tagLabel = (key) => formatter.tagLabel(key);
  MP.searchHist = () => history.searchHist();
  MP.pushSearchHist = (word) => history.pushSearchHist(word);
  MP.clearSearchHist = () => history.clearSearchHist();
  MP.goSearch = (word) => history.goSearch(word);
  MP.topbar = (opt) => topbar.topbar(opt);
  MP.readFlag = (key) => preferences.readFlag(key);
  MP.writeFlag = (key, on) => preferences.writeFlag(key, on);
  MP.vcard = (site, opt) => siteCards.vcard(site, opt);
  MP.rowCover = (thumb, site) => siteCards.rowCover(thumb, site);
  MP.cover = coverService;
  MP.renderCards = (box, sites, opt) => siteCards.renderCards(box, sites, opt);
  MP.toast = (msg) => toast.toast(msg);
})();
