// H5 模块加载器：实现微信小游戏的 define/require 全局（WeChat 运行时自带，浏览器没有）
(function () {
  var registry = Object.create(null);
  var loaded = Object.create(null);
  var current = null;

  function norm(id) {
    return String(id)
      .replace(/^\.\//, "")
      .replace(/\.js$/, "") + ".js";
  }

  function makeRequire(base) {
    return function (id) {
      if (typeof id === "string") id = id.replace(/^\/+/, "");
      var full = norm(id);
      var resolved = full;
      if (id.startsWith("./") || id.startsWith("../")) {
        // 相对路径：按 base 目录解析
        var baseParts = (base || "").split("/").slice(0, -1);
        var parts = id.split("/");
        var stack = baseParts.slice();
        parts.forEach(function (p) {
          if (p === "." || p === "") return;
          if (p === "..") stack.pop();
          else stack.push(p);
        });
        resolved = norm(stack.join("/"));
      }
      if (loaded[resolved]) return loaded[resolved].exports;
      var m = registry[resolved];
      if (!m) {
        // 兼容 id 不带 .js 或带 @ 的
        if (registry[resolved.replace(/\.js$/, "")]) {
          resolved = resolved.replace(/\.js$/, "");
          m = registry[resolved];
        }
      }
      if (!m) {
        // 插件内部 require('@babel/runtime/helpers/x') 这类裸名，去插件包里找
        var alt = "__plugin__/wx0446ba2621dda60a/" + resolved;
        if (registry[alt]) {
          resolved = alt;
          m = registry[alt];
        }
      }
      if (!m) throw new Error("module not found: " + id + " (" + resolved + ")");
      var mod = { exports: {} };
      loaded[resolved] = mod;
      m.fn.call(mod.exports, makeRequire(resolved), mod, mod.exports);
      return mod.exports;
    };
  }

  window.define = function (id, fn) {
    registry[norm(id)] = { fn: fn };
  };
  window.require = makeRequire("");

  // requirePlugin('cocos/2d.js') → define("__plugin__/wx0446ba2621dda60a/2d.js")
  window.requirePlugin = window.requirePlugin || function (path) {
    var p = String(path || "");
    var slash = p.indexOf("/");
    var alias = slash >= 0 ? p.slice(0, slash) : p;
    var rest = slash >= 0 ? p.slice(slash + 1) : "";
    var appid = alias === "cocos" ? "wx0446ba2621dda60a" : alias;
    var id = "__plugin__/" + appid + (rest ? "/" + rest : "");
    return window.require(id);
  };
})();
