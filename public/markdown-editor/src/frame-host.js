/**
 * frame-host.js — 加载 Typora 原始 frame.js，把它的 SystemJS 注册表暴露出来。
 *
 * 设计原则（用户要求：不重写 frame.js 里的逻辑，直接复用）：
 *  1. frame.js 的原始字节不做任何逻辑修改，只改最外层 IIFE 的「两个调用参数」：
 *     - 入口列表 ["a"] -> 渲染依赖闭包（不启动整个 App 的模块 "a"）
 *     - 在入口工厂开头插入一行捕获语句，把局部 $__System 暴露到 window
 *  2. 全部 82 个 registerDynamic 模块体逐字节不变；模块执行后即可按 id 取真实导出。
 *  3. 模块 "43" 导出的是真实的 class Editor，本工程直接 new 它，不另写编辑器逻辑。
 *
 * 入口闭包由 tools/compute-closure.js 依据 frame.js 的依赖表自动生成，
 * 硬编码在此避免运行时再解析（依赖表是静态的）。
 */
(function (global) {
  'use strict';

  // 由 frame.js registerDynamic 依赖表算出的拓扑顺序（deps 先于 dependents）。
  // 覆盖 Editor(43) 及其全部依赖，外加模块 49 及其 5 个依赖（b/c/d/f/10）。
  //
  // 为什么必须包含模块 49（原以为该排除）：
  //   模块 49 是 Typora 的「渲染进程启动模块」，它做的不是编辑器逻辑，而是运行时胶水：
  //     window.$ = e("e")                    真实 jQuery
  //     $.fn.rawText = e => this[0].rawText(e)   真实转发（不是简化桩！）
  //     $.fn.localize / $.fn.modal ...      jQuery 插件（模块 d/f 提供）
  //     window.editor = e / window.getMarkdown   全局引用（键盘/选区链路依赖）
  //   之前排除它改用手工 shim，结果 $.fn.rawText 被简化、window.editor 缺失，
  //   真实浏览器里方向键/回车/光标全部失效。改为执行模块 49 全部胶水。
  //
  // 同时把 File.isNodeHtml 设为 true（见 environment.js）：模块 49 末尾是
  //   `o.isNodeHtml || init()` —— isNodeHtml=true 让它「只装胶水、不自动 new Editor」，
  //   由 mount() 手动 new 一次，避免重复实例；并启用浏览器键盘绑定（KeyMaster）。
  // 入口 "a" 仍排除（它会连主进程 IPC）。
  var ENTRY_MODULES = [
    'e','58','2a','5a','11','13','26','28','31','16','20','15','1b','17','2f','46',
    '1d','1e','19','12','25','1c','1f','21','22','23','24','18','14','1a','27','4a',
    '2b','29','30','44','4f','4b','4c','4d','4e','2e','2c','2d','3d','52','53','54',
    '45','3f','32','33','34','55','56','57','47','35','36','37','38','39','48','3a',
    '3b','3c','3e','40','41','42','43',
    'b','c','d','f','10','49'
  ];

  // 原始 frame.js 里这两处字面量是唯一被改动的地方（都是外层调用参数/胶水，
  // 不触碰任何 registerDynamic 模块体）。用 includes 校验，防止版本不匹配时静默失败。
  var ENTRY_ANCHOR = '(["a"],[],!0,function($__System)';
  var FACTORY_ANCHOR = 'function($__System){var require=this.require,exports=this.exports,module=this.module,f,factory;';
  var CAPTURE_LINE = 'function($__System){window.__TYPE_SYS__=$__System;var require=this.require,exports=this.exports,module=this.module,f,factory;';

  /**
   * 把原始 frame.js 源码变换成「只注册模块、暴露注册表」的版本。
   * 返回 { code, patches }，patches 记录改动位置便于审计。
   */
  function transform(source) {
    var patches = [];

    if (source.indexOf(ENTRY_ANCHOR) === -1) {
      throw new Error('[frame-host] 找不到入口锚点；frame.js 版本可能不同，请检查 ENTRY_ANCHOR');
    }
    var newEntry = '(' + JSON.stringify(ENTRY_MODULES) + ',[],!1,function($__System)';
    source = source.replace(ENTRY_ANCHOR, newEntry);
    patches.push({ at: 'entry-list', from: '["a"],[],!0', to: JSON.stringify(ENTRY_MODULES) + ',[],!1' });

    if (source.indexOf(FACTORY_ANCHOR) === -1) {
      throw new Error('[frame-host] 找不到入口工厂锚点；frame.js 版本可能不同');
    }
    source = source.replace(FACTORY_ANCHOR, CAPTURE_LINE);
    patches.push({ at: 'factory-head', added: 'window.__TYPE_SYS__=$__System;' });

    return { code: source, patches: patches };
  }

  /**
   * 取一个已注册模块的真实导出。registerDynamic 的导出挂在 .default 上。
   * @param {object} sys 捕获到的 $__System
   * @param {string} id  模块 id，如 '13' / '19' / '43'
   */
  function moduleOf(sys, id) {
    if (!sys || !sys.registry || typeof sys.registry.get !== 'function') return null;
    var m;
    try { m = sys.registry.get(id); } catch (e) { return null; }
    if (!m) return null;
    return (m && m.default !== undefined) ? m.default : m;
  }

  /**
   * 加载并执行 frame.js（在当前 window 上下文），返回 SystemJS 句柄与模块访问器。
   * 调用前必须先由 environment.js 装好 DOM 骨架与运行时 shim。
   *
   * @param {string} frameUrl frame.js 的 URL（同源）
   * @param {object} [opts]   { evalCode: (code)=>void } 可注入自定义执行方式
   * @returns {Promise<{sys:object, moduleOf:Function, patches:Array}>}
   */
  async function load(frameUrl, opts) {
    opts = opts || {};
    var res = await fetch(frameUrl);
    if (!res.ok) throw new Error('[frame-host] 无法加载 ' + frameUrl + ' : HTTP ' + res.status);
    var source = await res.text();

    var t = transform(source);
    global.__TYPE_FRAME_PATCHES__ = t.patches;

    // 用 script 标签执行，保证 frame.js 里的 `this` / window / document 语义与
    // Typora 原本的渲染进程一致（eval 在严格模式下会改变顶层 this）。
    if (opts.evalCode) {
      opts.evalCode(t.code);
    } else {
      var s = document.createElement('script');
      s.textContent = t.code;
      document.head.appendChild(s);
      s.remove();
    }

    var sys = global.__TYPE_SYS__;
    if (!sys) throw new Error('[frame-host] 未捕获到 $__System，frame.js 可能未执行成功');

    // 修正全局 CodeMirror：模块 18 执行 `window.CodeMirror = i`，但 i 在本环境里
    // 落成了空对象，导致 lib/codemirror/mode.min.js 执行时
    // `CodeMirror.defineMode is not a function`，79 个语言 mode 全部注册失败
    // （代码块无语法高亮）。这里在 frame.js eval 结束、所有模块注册完成后，
    // 用模块 20 的真实导出覆盖它。mode.min.js 经 $.getScript 异步加载，
    // 其回调一定在本次 load() 返回之后执行，因此这个修正一定来得及。
    var realCM = moduleOf(sys, '20');
    if (realCM && typeof realCM.defineMode === 'function') {
      global.CodeMirror = realCM;
    }

    return {
      sys: sys,
      moduleOf: function (id) { return moduleOf(sys, id); },
      patches: t.patches
    };
  }

  global.MarkdownFrameHost = {
    load: load,
    transform: transform,
    moduleOf: moduleOf,
    ENTRY_MODULES: ENTRY_MODULES
  };
})(window);
