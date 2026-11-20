/**
 * environment.js — 为 Typora 原始 frame.js 准备「宿主环境」。
 *
 * frame.js 原本运行在 Electron 渲染进程里，依赖：
 *   - window.html 提供的 DOM 骨架（#write、模板 script、菜单/侧栏等节点）
 *   - 主进程桥 JSBridge / bridge / reqnode
 *   - 全局 File / ClientCommand / Reporter / SystemJS / MathJax 等
 *   - jQuery 扩展（$.localize、$.fn.rawText 等）——注意 jQuery 本体由 frame.js
 *     的模块 "e" 内置并会在加载后覆盖 window.$，所以扩展必须在加载「之后」补。
 *
 * 本文件只提供「数据与桩」，不包含任何 Markdown 解析/渲染逻辑；
 * 所有渲染逻辑都来自 frame.js 的真实模块。
 */
(function (global) {
  'use strict';

  /** 从 window.html 提取 DOM 骨架：保留 x-template script（数据），去掉可执行 script。 */
  function extractSkeleton(windowHtml) {
    // 保留 type="text/x-template" / "text/x-custom-template" 的 script 节点，
    // 其余 <script>...</script> 全部移除（它们会引入 frame.js / MathJax 等，由我们控制加载）。
    var kept = windowHtml.replace(
      /<script(?![^>]*type=["']text\/x-(?:custom-)?template["'])[^>]*>[\s\S]*?<\/script>/gi,
      ''
    );
    // 去掉外部 link（样式由 installStyles 单独加载），保留 body 内的结构
    return kept;
  }

  /** 把 window.html 的骨架节点搬进当前文档（不覆盖已存在的 #write 容器）。 */
  function installSkeleton(windowHtml, targetDiv) {
    var skeleton = extractSkeleton(windowHtml);
    var doc = new DOMParser().parseFromString(skeleton, 'text/html');

    // 目标 div 改造成 Typora 认定的编辑区（真实 Editor 构造时写死 '#write'）
    targetDiv.id = 'write';
    targetDiv.setAttribute('contenteditable', 'true');
    targetDiv.classList.add('typora-node');

    // 把骨架里除 #write 之外的 body 子节点追加到一个隐藏的宿主容器里，
    // 供 frame.js 的模块按 id 查询（菜单、模板、侧栏、footer 等）。
    var host = document.createElement('div');
    host.id = 'markdown-live-dom-host';
    // 必须用 display:none：off-screen 定位仍会让 jQuery 认为 .context-menu 是
    // :visible，从而让 frame.js 的方向键处理器进入 `r.contextmenu.handleArrowKey`
    // 这条死分支（小写 contextmenu 在 frame.js 里从未赋值）并抛错中断光标移动。
    // display:none 不影响 querySelector('#id').text 读取模板内容。
    host.style.cssText = 'display:none';

    var srcWrite = doc.querySelector('#write');
    if (srcWrite) srcWrite.remove();

    // 弹出菜单 / 对话框必须挂在 body 直接子级：若留在 display:none 的隐藏容器里，
    // frame.js 的 contextMenu.show() / modal() 即使加了 .show 也永远不可见
    // （用户会看到「表格/图片旁边没有属性菜单」）。按 id 精确移出并强制初始隐藏，
    // 由 frame.js 自己的 show() 再打开。静止时它们都是隐藏的，不会让
    // `$(".context-menu:visible")` 命中方向键的死分支。
    var POPUP_IDS = [
      'context-menu', 'context-menu-for-source', 'block-style-menu', 'edit-menu',
      'zoom-img-menu', 'table-menu', 'math-menu', 'search-menu', 'insert-menu',
      'outline-menu', 'user-context-menu', 'table-insert-dialog',
      'md-searchpanel', 'md-notification', 'ty-tooltip', 'math-inline-preview',
      'spell-check-panel', 'common-dialog', 'about-dialog', 'ty-auto-suggest',
      // 源码模式的 CodeMirror 容器：它 position:fixed 铺满视口，若留在
      // display:none 的骨架容器里，getBoundingClientRect 为 0×0（逻辑跑通但看不见）。
      'typora-source'
    ];
    // 这些节点可能嵌套在骨架的其它容器里，用 querySelector 按 id 找
    POPUP_IDS.forEach(function (id) {
      var el = doc.getElementById(id);
      if (!el) return;
      if (el.parentNode) el.parentNode.removeChild(el);
      var imported = document.importNode(el, true);
      imported.setAttribute('data-markdown-live-popup', id);
      document.body.appendChild(imported);
    });
    Array.prototype.slice.call(doc.body.childNodes).forEach(function (n) {
      // x-template script 必须保留在文档里（frame.js 用 querySelector('#id').text 读取）
      host.appendChild(document.importNode(n, true));
    });
    document.body.insertBefore(host, document.body.firstChild);
    return host;
  }

  /**
   * 加载 Typora 原始 window.html 会引入、但被 extractSkeleton 剥离掉的 vendor 脚本。
   * 顺序必须与原页面一致：MathJax 配置 → MathJax3 引擎 → mermaid/流程图引擎。
   * 这些是「资源」而非逻辑改写：字节来自 vendor/ 与 lib/ 原样文件。
   */
  function installVendorScripts(base) {
    var scripts = [
      base + '/vendor/mathjax-config.js',
      base + '/lib/MathJax3/es5/tex-svg-full.js',
      base + '/lib/diagram/diagram.min.js'
    ];
    // 串行加载，保证 MathJax 配置先于引擎、mermaid 全局在 diagrams.lazyload 前就绪
    var chain = Promise.resolve();
    scripts.forEach(function (src) {
      chain = chain.then(function () {
        return new Promise(function (resolve) {
          var s = document.createElement('script');
          s.src = src;
          s.onload = resolve;
          s.onerror = resolve;   // 单个资源失败不阻塞后续
          document.head.appendChild(s);
        });
      });
    });
    return chain;
  }

  /** 安装 CSS（顺序与 window.html 一致；base-control.css 是源码/预览切换的关键）。 */
  function installStyles(base) {
    // 浏览器里 frame.js 的 File.isMac 有时为 true，setTheme() 会把主题 link 的
    // href 拼成 file:///...（Electron 才有）。在 DOM 原型上拦截一次：任何
    // <link> 被设置 file:// 的 href 时，主题改回本地相对路径、user css 置空。
    // 原型级拦截可覆盖「节点此刻还不存在、之后才创建」的情况。
    if (!global.__markdownLiveThemeHrefGuard) {
      global.__markdownLiveThemeHrefGuard = true;
      var proto = HTMLLinkElement && HTMLLinkElement.prototype;
      if (proto && !proto.__markdownLiveSetAttr) {
        var nativeSet = proto.setAttribute;
        proto.setAttribute = function (name, value) {
          if (name === 'href' && typeof value === 'string' && value.indexOf('file://') === 0) {
            var file = value.split('/').pop();
            value = /\.user\.css$/.test(file) ? '' : './css/theme.css';
          }
          return nativeSet.call(this, name, value);
        };
        proto.__markdownLiveSetAttr = true;
      }
    }

    // 图标字体不可少：表格工具条按钮里是 <span class="ty-icon">，
    // 缺 typora-icon/style.css 时按钮会塌缩成 12×4，看起来「没有菜单」。
    var css = [
      'bootstrap.css', 'mermaid.css',
      'font-awesome-4.1.0/css/font-awesome.min.css',
      'ionicons-2.0.1/css/ionicons.min.css',
      'typora-icon/style.css', 'typora-file-icon/style.css',
      'base.css', 'base-control.css', 'codemirror.css', 'window.css',
      'megamenu.css', 'theme.css'
    ];
    var seen = {};
    css.filter(function (c) { if (seen[c]) return false; seen[c] = 1; return true; })
      .forEach(function (name) {
        if (document.querySelector('link[data-markdown-live="' + name + '"]')) return; // 幂等
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = base + '/css/' + name;
        link.setAttribute('data-markdown-live', name);
        // 主题 link 保留 id，setTheme() 通过切 href 来切换浅色/深色
        if (name === 'theme.css') {
          link.id = 'theme_css';
          link.setAttribute('data-markdown-live-theme', 'light');
        }
        document.head.appendChild(link);
      });
  }

  /**
   * 切换浅色/深色主题（宿主层资源切换，不重写 frame.js 的渲染逻辑）。
   * light = css/theme.css（github 主题），dark = css/theme-dark.css（night 主题，
   * 原样拷贝自 Typora 的 style/themes/night.css + night/ 子资源）。
   * 只改 theme link 的 href；frame.js 的 setTheme() 强绑 Electron 主进程桥
   * （JSBridge.invoke("theme.setThemeSource") / putSetting），在浏览器里不可用。
   * @returns {string} 'light' | 'dark'
   */
  function setTheme(mode, base) {
    var link = document.getElementById('theme_css') ||
               document.querySelector('link[data-markdown-live="theme.css"]');
    if (!link) return 'light';
    var dark = (mode === 'dark');
    var b = (base || '.').replace(/\/$/, '');
    link.href = b + '/css/' + (dark ? 'theme-dark.css' : 'theme.css');
    link.setAttribute('data-markdown-live-theme', dark ? 'dark' : 'light');
    // 让依赖 prefers-color-scheme 的组件（如有）与代码块/mermaid 暗色样式对齐
    document.documentElement.setAttribute('data-markdown-live-theme', dark ? 'dark' : 'light');
    return dark ? 'dark' : 'light';
  }

  /**
   * 隐藏「依赖 Electron 主进程桥」的上下文菜单项。
   * 这些项在浏览器里点了不会有任何效果（JSBridge / ClientCommand 的对应
   * 实现都在主进程），留着只会误导用户。用一条 CSS 规则按 data-key / data-group
   * 隐藏，不改 frame.js 的菜单构建逻辑。
   * 保留：cut/copy/paste、table、math、block-style、insert、zoom-img（纯前端）。
   */
  function hideBridgeMenuItems(opts) {
    opts = opts || {};
    var keys = opts.keys || [
      'reveal-img-in-finder', 'reveal-img-in-browser', 'move-img-to-target',
      'select-img-target', 'upload-img', 'copy-img',
      'dev-tool', 'learn', 'unlearn', 'correct', 'jumpto'
    ];
    var groups = opts.groups || ['spell-check', 'dev-tool'];
    var id = 'markdown-live-bridge-hide';
    var style = document.getElementById(id);
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      style.setAttribute('data-markdown-live', 'bridge-hide');
      document.head.appendChild(style);
    }
    var rules = keys.map(function (k) {
      return '.context-menu [data-key="' + k + '"]{display:none !important}';
    }).concat(groups.map(function (g) {
      return '.context-menu [data-group="' + g + '"]{display:none !important}';
    })).concat([
      // #edit-menu（copy-as 子菜单）里同样依赖主进程的项
      '.context-menu [data-key="copy_as_markdown"], .context-menu [data-key="copy_as_html"],' +
      '.context-menu [data-key="copy_as_html_source"], .context-menu [data-key="paste_as_plain"]' +
      '{display:none !important}'
    ]);
    style.textContent = rules.join('\n');
    return { keys: keys, groups: groups };
  }

  /**
   * 安装全局运行时桩。都是「环境」而非「编辑器逻辑」。
   * 数值型 option 必须给数字，否则 frame.js 里 " ".repeat(option.indentSize) 会报错。
   */
  /**
   * 拦截 window.$ 的赋值：模块 49 执行 `window.$ = e("e")` 时立刻打补丁。
   *
   * frame.js 用 $.getScript 加载 lib/*.js。jQuery 的 dataType:'script' 会
   * globalEval 响应内容，带来两个问题：
   *   1) 同一 URL 被加载两次时顶层 const 重复声明
   *      ("Identifier 'COMMENT' has already been declared")；
   *   2) globalEval 里的 `CodeMirror` 标识符解析不到真实的 CodeMirror，
   *      导致 79 个语言 mode 注册失败（代码块无高亮）。
   *
   * 这里把 script 加载改成 <script src> 标签注入（浏览器原生执行 UMD，
   * 能正确看到全局 CodeMirror），并按 URL 去重。frame-host.js 会在
   * frame.js eval 结束后把 window.CodeMirror 修正为模块 20 的真实导出。
   *
   * 必须在 frame.js 执行「之前」安装，故用属性 setter 而非事后覆盖。
   */
  function installScriptDeduplicator() {
    var _$ = global.$;
    Object.defineProperty(global, '$', {
      configurable: true,
      get: function () { return _$; },
      set: function (v) {
        _$ = v;
        if (v && typeof v.getScript === 'function' && !v.__markdownLiveScriptOnce) {
          var cache = {};
          v.getScript = function (url, callback) {
            var href = String(url);
            var key = href.split('?')[0];
            if (cache[key]) {
              if (typeof callback === 'function') cache[key].then(callback, function () {});
              return cache[key];
            }
            // 两个 script 必须由宿主控制加载：
            //  - aws-sdk.min.js：Node 版 SDK，浏览器里 `require(...)`
            //    会抛 ReferenceError；且它内含 `var CodeMirror = require ? ... :
            //    window.CodeMirror`，一旦 window.require 存在就会把全局
            //    CodeMirror 覆盖成空对象，连锁破坏 mode 注册。直接跳过。
            //  - codemirror/mode.min.js：必须由 mount() 在修正
            //    window.CodeMirror 之后手动加载，否则 UMD 拿到空对象。
            // 两者都返回 deferred；mode 的 deferred 由 mount() resolve。
            if (key.indexOf('aws-sdk.min.js') !== -1) {
              var skip = new Promise(function () {});  // 永不 resolve，避免执行
              cache[key] = skip;
              return skip;
            }
            if (key.indexOf('codemirror/mode.min.js') !== -1) {
              var deferred = new Promise(function (resolve, reject) {
                global.__TYPE_CM_DEFER__ = { url: key, resolve: resolve, reject: reject };
              });
              cache[key] = deferred;
              if (typeof callback === 'function') deferred.then(callback, function () {});
              return deferred;
            }
            // 其它 script 用 <script src> 而非 jQuery globalEval
            cache[key] = new Promise(function (resolve, reject) {
              var s = document.createElement('script');
              s.src = href;
              s.onload = function () {
                if (typeof callback === 'function') { try { callback(); } catch (e) {} }
                resolve();
              };
              s.onerror = function () { reject(new Error('script load failed: ' + href)); };
              document.head.appendChild(s);
            });
            return cache[key];
          };
          v.__markdownLiveScriptOnce = cache;
        }
      }
    });
  }

  function installRuntime() {
    var noop = function () {};
    var resolvedPromise = function () { return Promise.resolve(); };
    installScriptDeduplicator();

    // 关键：把 window.require 显式设为 undefined（而不是不定义、也不是函数）。
    // lib/codemirror/mode.min.js 里有
    //   var CodeMirror = require ? require("codemirror/lib/codemirror.js") : window.CodeMirror
    // - 若 require 完全未声明 → 裸引用抛 "ReferenceError: require is not defined"
    // - 若 require 是函数（返回 {}）→ 顶层 var 把全局 CodeMirror 覆盖成空对象，
    //   79 个 mode 全部注册失败
    // - 设为 undefined → 三元走 window.CodeMirror（真实函数），且
    //   frame.js bootstrap 的 `"undefined" != typeof require` 仍为 false
    // aws-sdk.min.js 已由 installScriptDeduplicator 跳过加载，不需要真 require。
    if (typeof global.require !== 'undefined') {
      try { global.require = undefined; } catch (e) { /* 只读属性，忽略 */ }
    } else {
      global.require = undefined;
    }

    // 递归 Proxy：任意深度的属性访问都返回可调用的 noop 函数。
    // frame.js 会用 JSBridge.menu.update(...) / ClientCommand.undo(...) /
    // bridge.callSync(...) 等，单层 noop 会在 .menu.update 处抛 TypeError。
    // 对 Symbol / then 返回 undefined，避免被误当成 Promise 或触发隐式转换。
    function deepNoop() {
      var f = function () { return undefined; };
      return new Proxy(f, {
        get: function (t, k) {
          if (k === 'then' || typeof k === 'symbol') return undefined;
          if (k === 'callSync') return function () { return ''; };
          if (k === 'readText') return function () { return ''; };
          return deepNoop();
        },
        apply: function () { return undefined; }
      });
    }

    // bridge 用普通对象 + 显式方法，避免 Proxy 的 get 陷阱吞掉自定义赋值。
    // 关键：callHandler 必须「只对 clipboard.read 通道」调用 callback。
    // 模块 10 的 JSBridge.clipboard.read(e, n) 先从 event.clipboardData 填好 n，
    // 再 `bridge.callHandler("clipboard.read", {}, cb)`；cb 不调用则 Promise
    // 永不 resolve → pasteHandler 挂起 → 粘贴无反应。
    // 但「对所有通道都立即回调」会误触发 File.setup/loadInitData 里的其它
    // 初始化 handler，导致编辑器内容被 reloadContent('') 清空（实测 12 块→1 块）。
    // 浏览器里没有 Electron 主进程；外链由宿主 window.open 打开。
    // frame.js 走两条路径：JSBridge.showInBrowser(url) 与
    // bridge.callHandler("path.openURL", url)。只处理 http(s)，避免误开 file: 等。
    function openExternalUrl(url) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
      try {
        var target = window.top && window.top !== window ? window.top : window;
        target.open(url, '_blank', 'noopener,noreferrer');
      } catch (e) { console.warn('[MarkdownLive] open link:', e); }
    }

    var bridgeBase = {
      invoke: resolvedPromise,
      send: noop,
      on: noop,
      registerHandler: noop,
      callSync: function () { return ''; },
      callHandler: function (channel, data, callback) {
        if (channel === 'path.openURL') { openExternalUrl(data); return; }
        // 只对 clipboard.* 通道回调（粘贴链路需要 Promise resolve）。
        // 对其余通道（menu/window/...）不回调：全量回调会误触发
        // File.setup/loadInitData 的初始化 handler，把编辑器内容清空。
        if (typeof channel === 'string' && channel.indexOf('clipboard.') === 0 &&
            typeof callback === 'function') {
          setTimeout(function () {
            try { callback({ html: [], text: '', markhtml: '', files: [] }); }
            catch (e) { console.warn('[MarkdownLive] clipboard callback:', e); }
          }, 0);
        }
      },
      showInBrowser: openExternalUrl,
      putSetting: noop
    };
    var bridge = new Proxy(bridgeBase, {
      get: function (t, k) {
        if (k in t) return t[k];
        if (typeof k === 'symbol' || k === 'then') return undefined;
        return deepNoop();
      }
    });
    global.JSBridge = bridge;
    global.bridge = bridge;
    global.reqnode = undefined;         // 让 frame.js 走「非 Electron」分支
    global.ClientCommand = deepNoop();
    global.Reporter = new Proxy({
      record: noop, fullValidate: noop, sendError: noop, sendLog: noop,
      assert: noop, error: noop, warn: noop, captureException: noop
    }, { get: function (t, k) { return k in t ? t[k] : noop; } });

    // frame.js 模块 2a 会重新定义 console.sendError/sendLog，这里先给安全默认值
    global.console.sendError = global.console.sendError || noop;
    global.console.sendLog = global.console.sendLog || noop;

    global.SystemJS = { config: noop, import: resolvedPromise };
    global.CodeMirror = function () {};   // 会被 frame.js 模块 18 覆盖为真实 CodeMirror

    // 真实默认值（类型必须正确）：ulStyle/olStyle 是数组索引 0，不是字符串 '-'/'1.'
    // 见 frame.js 模块 13 `c[File.option.ulStyle]`（c=['-','+','*']）。
    var optionDefaults = {
      ulStyle: 0, olStyle: 0, codeIndentSize: 4, indentSize: 4, headingStyle: 0,
      wordsPerMinute: 382, prettyIndent: false, autoPairExtendSymbol: false,
      strictMarkdown: false, enableInlineMath: false, enableSubscript: false,
      enableSuperscript: false, enableHighlight: false, enableDiagram: false,
      expandSimpleBlock: false, indentByTab: false, spellcheckForCodeAndLink: false,
      showLineNumbersForFence: false, convertSmartOnRender: false,
      remapUnicodePunctuation: false, hideBrAndLineBreak: false, blockHTML: false,
      noLineWrapping: false, preferCRLF: false, preferFinalNewline: false,
      gitlabMath: false, smartDash: false, smartQuote: false,
      appVersion: '0.11.18', curTheme: 'github', locale: 'en-US',
      mathFormatOnCopy: 'LaTeX', defaultImageStorage: 'none', imageUploader: '',
      wordCountDelimiter: 0, maxFetchCountOnFileList: 500
    };
    var option = new Proxy(optionDefaults, {
      get: function (t, k) {
        if (k in t) return t[k];
        if (typeof k === 'string' && /^(enable|use|show|allow|auto|no|is|has|prefer|convert|remap|hide|indent|smart)/.test(k)) return false;
        return undefined;   // 字符串/数值型未知键保持 undefined，不猜 false
      }
    });

    // File 是 frame.js 的全局配置门面。
    // isNodeHtml=true 是 Typora 自带的「纯浏览器节点」模式：
    //   - 模块 49 末尾 `o.isNodeHtml || init()` → 不自动创建第二个 Editor
    //   - 启用 KeyMaster 的浏览器键盘绑定（方向键/回车/撤销等）
    //   - 走 ClientCommand 而非 IPC
    var fileFacade = {
      isNode: false, isMac: false, isWin: false, isLinux: true, isNodeHtml: true,
      isLocked: false, inBusyMode: false, activeWindow: true,
      editor: null, filePath: undefined, fileName: undefined,
      ChangeType: { NSChangeDone: 0, NSChangeUndone: 1, NSChangeCleared: 2,
        NSChangeReadOtherContents: 3, NSChangeAutosaved: 4, NSChangeRedone: 5 },
      ChangeCounter: 0,
      useCRLF: false, isTypeWriterMode: false, isFocusMode: false,
      _onInitTheme: false, option: option,

      setEditor: function (e) { this.editor = e; },
      readOption: noop, setTheme: noop, setup: noop, loadInitData: noop,
      bindMenu: noop, freshLock: noop, exitOversize: noop, freshMenu: noop,
      updateChangeCount: function () { this.ChangeCounter++; },
      isActiveWindow: function () { return true; },
      reloadContent: noop, setDocumentState: noop, restoreEditStateFromData: noop,
      needsUpdateSnap: noop, getMountFolder: function () { return ''; },
      shouldRemapPunctuation: function () { return false; },
      isDocumentEdited: function () { return false; },
      getContentFromBuffer: noop, detectEncodeByNode: noop,
      getFileNameFromPath: function (p) { return p; },
      getCurrentFilePath: function () { return ''; },
      getCurrentFileFolderPath: function () { return ''; },
      setItemInDB: noop, getItemInDB: noop,
      showExportDialog: noop, showSaveDialog: noop,
      sync: noop, backupDocumentSnap: noop
    };
    // 未列出的 File.* 方法一律 noop，避免交互路径 TypeError
    global.File = new Proxy(fileFacade, {
      get: function (t, k) {
        if (k in t) return t[k];
        if (typeof k === 'symbol' || k === 'then') return undefined;
        return noop;
      }
    });

    return { option: option, bridge: bridge };
  }

  /**
   * frame.js 加载「之后」的收尾。
   *
   * 重要：模块 49 现在在入口闭包里被执行，它已经设置了真实的
   *   window.$ / $.fn.rawText / $.fn.localize / $.fn.modal /
   *   window.editor / window.getMarkdown。
   * 所以这里**绝不能再覆盖 $.fn.rawText** —— 之前的手工简化桩正是导致
   * 方向键/回车/光标失效的根因（真实 rawText 会剥离 .md-emptyline 等占位、
   * 保留 Markdown 源标记，Brush/quickParse 强依赖它）。
   *
   * 只补模块 49 未覆盖、且本地化确实需要的最小兜底（用 ||= 不覆盖真实实现）。
   */
  function installJQueryExtensions() {
    var $ = global.$;
    if (typeof $ !== 'function') return false;
    if ($.localize && !$.localize.data) $.localize.data = {};
    if ($.localize && !$.localize.getString) $.localize.getString = function (s) { return s; };
    if ($.fn && !$.fn.localize) $.fn.localize = function () { return this; };
    return true;
  }

  global.MarkdownLiveEnv = {
    extractSkeleton: extractSkeleton,
    installSkeleton: installSkeleton,
    installStyles: installStyles,
    installVendorScripts: installVendorScripts,
    installRuntime: installRuntime,
    installJQueryExtensions: installJQueryExtensions,
    setTheme: setTheme,
    hideBridgeMenuItems: hideBridgeMenuItems
  };
})(window);
