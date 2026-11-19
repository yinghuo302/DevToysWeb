/**
 * mount.js — 把任意 <div> 改造成 Markdown 即时渲染编辑器。
 *
 * 全部解析/渲染/重排逻辑均来自 Typora 原始 frame.js 的真实模块：
 *   - 模块 13  Node / NodeMap / TYPE         数据模型
 *   - 模块 19  MarkParser (parseInline/quickParse/renderHtmlWithBlockMeta)  解析器
 *   - 模块 14  Node.prototype.toHTML         块级渲染
 *   - 模块 2f  decorate()                    行内渲染（.md-meta 隐藏标记）
 *   - 模块 29  Brush                         200ms 增量重排调度器
 *   - 模块 43  class Editor                  编辑器总装
 *   - 模块 49  运行时胶水（window.$ / $.fn.rawText / window.editor / 键盘绑定）
 *
 * 本文件只做「宿主层」：环境准备、单实例生命周期、对外 API。
 * 不修改 frame.js 任何字节（frame-host.js 只改 2 处外层调用参数）。
 */
(function (global) {
  'use strict';

  // frame.js 是全局单例（window.editor / File.editor / #write 写死），
  // 因此本实现只支持一个活动实例。加载器结果缓存，避免重复 eval 1.57MB。
  var hostPromise = null;
  var activeInstance = null;

  /**
   * 初始化 API。
   * @param {HTMLElement|string} target 目标 div 或选择器
   * @param {object} [options]
   *   @param {string}  options.base       资源根路径（含 vendor/ css/ lib/），默认 './'
   *   @param {string}  options.markdown   初始 Markdown
   *   @param {function} options.onChange  (markdown, instance) 内容变化回调
   *   @param {function} options.onReady   (instance)
   * @returns {Promise<MarkdownLiveInstance>}
   */
  async function mount(target, options) {
    options = options || {};
    var div = typeof target === 'string' ? document.querySelector(target) : target;
    if (!div || div.nodeType !== 1) throw new Error('[MarkdownLive] 目标 div 不存在');
    if (activeInstance) {
      if (activeInstance.element === div) return activeInstance;
      throw new Error('[MarkdownLive] frame.js 是全局单例，当前实现仅支持一个实例；请先 destroy()');
    }

    var base = (options.base || '.').replace(/\/$/, '');

    // 1) 运行时桩（File.isNodeHtml=true 让模块 49 只装胶水、不自动 new Editor）
    global.MarkdownLiveEnv.installRuntime();

    // 2) DOM 骨架 + 样式（幂等）
    var htmlRes = await fetch(base + '/vendor/window.html');
    if (!htmlRes.ok) throw new Error('[MarkdownLive] 无法加载 window.html');
    global.MarkdownLiveEnv.installSkeleton(await htmlRes.text(), div);
    global.MarkdownLiveEnv.installStyles(base);

    // 3) 加载 frame.js 一次并缓存
    if (!hostPromise) {
      var hostOpts = global.__FRAME_EVAL__ ? { evalCode: global.__FRAME_EVAL__ } : undefined;
      hostPromise = global.MarkdownFrameHost.load(base + '/vendor/frame.js', hostOpts);
    }
    var host = await hostPromise;
    var moduleOf = host.moduleOf;
    global.MarkdownLiveEnv.installJQueryExtensions();

    // 隐藏依赖 Electron 主进程桥的上下文菜单项（点了不会有反应的死项）。
    // 用 CSS 规则实现，不改 frame.js 的菜单构建逻辑；可通过
    // options.hideBridgeMenuItems=false 关闭，或传 {keys, groups} 自定义。
    if (options.hideBridgeMenuItems !== false) {
      global.MarkdownLiveEnv.hideBridgeMenuItems(
        (options.hideBridgeMenuItems && typeof options.hideBridgeMenuItems === 'object')
          ? options.hideBridgeMenuItems : undefined);
    }

    var Editor = moduleOf('43');
    if (typeof Editor !== 'function') throw new Error('[MarkdownLive] 未取到真实的 class Editor（模块 43）');

    // 4) 复用模块 49 自动创建的真实 Editor。
    //    模块 49 末尾 `o.isNodeHtml || init()` 里 init() 会 `new a("#write", o)`
    //    并设置 window.editor / window.getMarkdown / File.editor。
    //    我们不能再 new 一个：两个 Editor 会各绑一套键盘/鼠标监听、各起一个
    //    Brush 定时器，且第二个的 Fences 实例 nodeMap 为空 → refreshEditor
    //    里 `getNode(cid)` 返回 undefined → `Cannot read ... reading 'id'`。
    var editor = global.editor;
    if (!editor || typeof editor.getMarkdown !== 'function') {
      // 兜底：模块 49 未自动创建时才手动 new（正常路径不会走到）
      editor = new Editor('#write', global.File);
      global.editor = editor;
      if (typeof global.getMarkdown !== 'function') {
        global.getMarkdown = function () { return editor.getMarkdown(); };
      }
    }
    // 保证 File.editor 与 window.editor 一致（模块 49 用的是模块 45 的 File 对象）
    if (global.File) {
      global.File.editor = editor;
      // 补上模块 a（被排除）在 $(document).ready 里设置的全局胶水：
      //   File.contextMenu / File.megaMenu —— 右键菜单分支
      //     `File.isNodeHtml && File.contextMenu.show(e)` 依赖它们，
      //     缺失时表格/图片的右键属性菜单永远弹不出来。
      //   File.isNodeHtml = true 让 frame.js 走浏览器键盘/右键绑定分支。
      global.File.contextMenu = editor.contextMenu;
      if (!global.File.megaMenu) global.File.megaMenu = { hide: function () {}, show: function () {} };
      global.File.isNodeHtml = true;
    }
    // frame.js 方向键处理器里有 `r.contextmenu.handleArrowKey(...)`（小写），
    // 但真实 Editor 只有 `contextMenu`（大写）；小写从未被赋值，属于 Typora
    // 在 WKWebView 下由宿主注入的遗留路径。补一个别名，避免那条分支抛错。
    editor.contextmenu = editor.contextMenu;

    // 修正全局 CodeMirror + 加载语言 modes：
    // 模块 18 的 `window.CodeMirror = i` 在本环境落成空对象，导致
    // lib/codemirror/mode.min.js 里 `CodeMirror.defineMode is not a function`
    // （代码块无语法高亮）。这里用模块 20 的真实导出覆盖，再加载一次
    // mode.min.js（environment.js 已把它的自动加载延成 deferred）。
    var realCM = moduleOf('20');
    if (realCM && typeof realCM.defineMode === 'function') {
      global.CodeMirror = realCM;
      var defer = global.__TYPE_CM_DEFER__;
      if (defer) {
        var s = document.createElement('script');
        s.src = defer.url;
        s.onload = function () { defer.resolve(); };
        s.onerror = function () { defer.reject(new Error('mode.min.js load failed')); };
        document.head.appendChild(s);
      }
    }

    // 5) 初始内容：复用真实 Editor.nodeMap（不能用临时 NodeMap，节点会游离）
    if (options.markdown != null) setMarkdownInternal(editor, options.markdown, moduleOf);

    // 5b) 加载公式/流程图引擎并开启二次排版（不阻塞 mount 返回）。
    //     MathJax3 与 mermaid 原本由 window.html 的 <script> 引入，被我们
    //     剥离骨架时去掉了；这里按原顺序补回（原字节，未改逻辑）。
    //     用 .then 而非 await：无头/jsdom 环境里大体积脚本可能永不 onload，
    //     await 会把 mount() 永久挂起；异步加载完成后再触发排版即可。
    var opt = global.File && global.File.option;
    if (opt) {
      opt.enableInlineMath = true;
      opt.enableDiagram = true;
      opt.enableHighlight = true;
    }
    global.MarkdownLiveEnv.installVendorScripts(base).then(function () {
      try {
        if (editor.diagrams && typeof editor.diagrams.lazyload === 'function') editor.diagrams.lazyload();
        if (typeof editor.refreshUnder === 'function') editor.refreshUnder();
        if (editor.fences && typeof editor.fences.refreshEditor === 'function') editor.fences.refreshEditor();
        scheduleSecondaryTypeset(editor);
      } catch (e) { console.warn('[MarkdownLive] 二次排版初始化:', e); }
    }).catch(function () { /* 资源不可用则跳过二次排版 */ });

    // 6) 变更通知（宿主层；渲染/重排仍由 frame.js 驱动）
    var notifyTimer = null;
    function notifyChange() {
      if (typeof options.onChange !== 'function') return;
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(function () {
        try { options.onChange(getMarkdownInternal(editor), api); } catch (e) { console.warn(e); }
      }, 260);
    }
    var originalSync = editor.syncChange;
    editor.syncChange = function (changes) {
      notifyChange();
      if (typeof originalSync === 'function') {
        try { return originalSync.call(editor, changes); } catch (e) { /* 无主进程 */ }
      }
    };
    var onInput = function () { notifyChange(); };
    div.addEventListener('input', onInput);

    var api = {
      editor: editor,
      moduleOf: moduleOf,
      patches: host.patches,
      element: div,
      setMarkdown: function (md) { return setMarkdownInternal(editor, md, moduleOf); },
      getMarkdown: function () { return getMarkdownInternal(editor); },
      getHTML: function () { return div.innerHTML; },
      refresh: function (cid) {
        if (cid) editor.brush.addToQueue(cid);
        else div.querySelectorAll('[cid]').forEach(function (el) {
          editor.brush.addToQueue(el.getAttribute('cid'));
        });
      },
      pause: function () { editor.brush.pause(); },
      resume: function () { editor.brush.resume(); },
      focus: function () { div.focus(); },

      /** 切换浅色/深色主题（宿主层切主题 CSS，不重写 frame.js 逻辑）。 */
      setTheme: function (mode) {
        // 不调用 ClientCommand.setTheme：它强绑主进程桥
        // （theme.setThemeSource / putSetting / setBackground），在浏览器里
        // 只会走 noop 并可能产生额外副作用；切 href 已足够让整站换肤。
        var m = global.MarkdownLiveEnv.setTheme(mode, base);
        api._theme = m;
        return m;
      },
      getTheme: function () { return api._theme || 'light'; },

      /**
       * 源码模式：直接复用真实的 SourceView（frame.js 模块 37）的 show()/hide()。
       * show() 会创建 CodeMirror(gfm) 并填入 editor.getMarkdown()；
       * hide() 会把源码同步回渲染视图。零重写。
       */
      toggleSourceMode: function () {
        // 直接用当前 editor 的 SourceView：ClientCommand.toggleSourceMode() 的
        // 闭包变量 b.editor 在本环境里可能不是 window.editor（实测调用了却没切换）。
        try {
          if (editor.sourceView.inSourceMode) editor.sourceView.hide();
          else editor.sourceView.show();
        } catch (e) { console.warn('[MarkdownLive] toggleSourceMode:', e); }
        return editor.sourceView.inSourceMode;
      },
      setSourceMode: function (on) {
        var cur = !!editor.sourceView.inSourceMode;
        if (cur === !!on) return cur;
        return api.toggleSourceMode();
      },
      isSourceMode: function () { return !!editor.sourceView.inSourceMode; },

      destroy: function () {
        // 彻底停掉 Brush 循环（clearAndPause 会清 queue + pause；pause 清 timerID）
        if (editor.brush) {
          editor.brush.clearAndPause();
          editor.brush.pause();
          clearTimeout(editor.brush.willExpandSoon);
        }
        clearTimeout(notifyTimer);
        div.removeEventListener('input', onInput);
        if (typeof originalSync === 'function') editor.syncChange = originalSync;
        if (global.File) global.File.editor = null;
        if (global.editor === editor) { try { delete global.editor; } catch (e) { global.editor = undefined; } }
        var hostNode = document.querySelector('#markdown-live-dom-host');
        if (hostNode) hostNode.remove();
        document.querySelectorAll('link[data-markdown-live]').forEach(function (l) { l.remove(); });
        document.querySelectorAll('[data-markdown-live-popup]').forEach(function (n) { n.remove(); });
        activeInstance = null;
      }
    };

    activeInstance = api;
    api._theme = 'light';
    if (options.theme === 'dark') api.setTheme('dark');
    if (typeof options.onReady === 'function') options.onReady(api);
    return api;
  }

  /**
   * 用真实 Node.parseFrom + toHTML 渲染整篇，并让 editor.nodeMap 持有节点。
   * 关键：必须复用 editor.nodeMap，否则节点的 in/attachTo 指向临时 map，
   * Brush/Editor.store/getNode 会找不到它们（真实浏览器里光标/重排失效）。
   */
  function setMarkdownInternal(editor, markdown, moduleOf) {
    var NodeDef = moduleOf('13');
    var nm = editor.nodeMap;

    // frame.js 的 reloadContent 路径：reset nodeMap → parseFrom(md, nodeMap) →
    // 把顶层块 attachTo 设回 nodeMap → 写 innerHTML。这里复刻同一条真实路径。
    if (typeof nm.reset === 'function') nm.reset();
    var res = NodeDef.Node.parseFrom(String(markdown == null ? '' : markdown), nm,
                                     { skips: { old_code: false } });
    var nodes = res[1] || [];
    if (typeof nodes.forEach === 'function') {
      nodes.forEach(function (n) { n.set('attachTo', nm); });
    }
    var area = editor.writingArea || document.querySelector('#write');
    area.innerHTML = res[0] || '';
    editor.focusCid = null;
    if (typeof editor.quickRefresh === 'function') {
      try { editor.quickRefresh(); } catch (e) { console.warn('[MarkdownLive] quickRefresh:', e); }
    }
    // 二次排版：innerHTML 灌入的是「未排版」DOM（.math-jax-preprocess、
    // 空的 .md-diagram-panel-preview、mock-cm 围栏）。frame.js 原本靠
    // reloadContent → runAllScript / refreshUnder 链触发，这里显式调用真实方法。
    scheduleSecondaryTypeset(editor);
    return res[0] || '';
  }

  /** 调用 frame.js 真实的二次排版入口（公式/流程图/代码块高亮）。 */
  function scheduleSecondaryTypeset(editor) {
    clearTimeout(editor.__markdownLiveTypesetTimer);
    editor.__markdownLiveTypesetTimer = setTimeout(function () {
      try { if (editor.mathBlock && typeof editor.mathBlock.forceRefresh === 'function') editor.mathBlock.forceRefresh(); } catch (e) {}
      try { if (typeof editor.refreshUnder === 'function') editor.refreshUnder(); } catch (e) {}
      try { if (editor.fences && typeof editor.fences.refreshEditor === 'function') editor.fences.refreshEditor(); } catch (e) {}
      try { if (editor.diagrams && typeof editor.diagrams.refreshDiagram === 'function') editor.diagrams.refreshDiagram(true); } catch (e) {}
      try { if (editor.mathInline && typeof editor.mathInline.renderAll === 'function') editor.mathInline.renderAll(); } catch (e) {}
    }, 350);
  }

  /**
   * 用真实 Editor.getMarkdown()（内部走 nodeMap.toMark + warpContentWithOption）
   * 反向序列化，而不是自己拼 blocks.toMark()。
   */
  function getMarkdownInternal(editor) {
    try {
      if (typeof editor.getMarkdown === 'function') {
        var md = editor.getMarkdown();
        if (typeof md === 'string') return md;
      }
    } catch (e) { /* 回退 */ }
    var area = editor.writingArea || document.querySelector('#write');
    if (!area) return '';
    return (area.innerText != null ? area.innerText : area.textContent) || '';
  }

  global.MarkdownLive = {
    mount: mount,
    isMounted: function () { return !!activeInstance; },
    getActive: function () { return activeInstance; }
  };
})(window);
