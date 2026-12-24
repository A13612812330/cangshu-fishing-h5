// --- H5 文件系统：用 fetch 模拟 wx.getFileSystemManager ---
// 让 engine-adapter 的 fsUtils 在浏览器里读 assets/ 与 subpackages/ 下的文件。
(function () {
  if (!window.wx) return;
  var cache = {};

  function norm(p) {
    p = String(p || "").replace(/^\/+/, "").replace(/^usr\//, "");
    return p;
  }

  function fetchText(path, cb) {
    if (cache[path] !== undefined) return cb(null, cache[path]);
    fetch(norm(path))
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status + " " + path);
        return r.text();
      })
      .then(function (t) {
        cache[path] = t;
        cb(null, t);
      })
      .catch(function (e) {
        console.warn("[h5fs] read fail", path, e.message);
        cb(e, null);
      });
  }

  function fetchBin(path, cb) {
    fetch(norm(path))
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status + " " + path);
        return r.arrayBuffer();
      })
      .then(function (b) {
        cb(null, b);
      })
      .catch(function (e) {
        cb(e, null);
      });
  }

  var fs = {
    // 同时兼容 wx 风格 {filePath, encoding, success, fail} 与位置参数 (p, enc, cb)
    readFile: function (p, enc, cb) {
      if (p && typeof p === "object") {
        var opt = p;
        var path = opt.filePath;
        var encoding = opt.encoding;
        var ok = opt.success;
        var bad = opt.fail;
        var done = function (err, data) {
          if (err) {
            if (bad) bad({ errMsg: "readFile:fail " + (err.message || err) });
          } else if (ok) ok({ data: data });
        };
        if (encoding) fetchText(path, done);
        else fetchBin(path, done);
        return;
      }
      if (typeof enc === "function") {
        cb = enc;
        enc = undefined;
      }
      if (enc) fetchText(p, cb);
      else fetchBin(p, cb);
    },
    readFileSync: function (p, enc) {
      if (cache[p] !== undefined) return cache[p];
      // 同步 XHR 在大小游戏主线程里可能被浏览器拒绝（status=0），优先用预载表
      var pre = window.__FS_PRELOAD && window.__FS_PRELOAD[norm(p)];
      if (pre !== undefined) return pre;
      var xhr = new XMLHttpRequest();
      xhr.open("GET", norm(p), false);
      xhr.send();
      if (xhr.status >= 200 && xhr.status < 300) {
        cache[p] = enc ? xhr.responseText : xhr.response;
        return cache[p];
      }
      console.warn("[h5fs] readFileSync status", xhr.status, "path", p, "url", xhr.responseURL);
      throw new Error("readFileSync failed: " + p + " status=" + xhr.status + " url=" + xhr.responseURL);
    },
    writeFile: function (o) {
      if (o && o.success) o.success();
      if (o && o.complete) o.complete();
    },
    writeFileSync: function () {},
    access: function (o) {
      fetch(norm(o.path))
        .then(function (r) {
          if (r.ok) o.success && o.success();
          else o.fail && o.fail({ errMsg: "access:fail " + o.path });
        })
        .catch(function () {
          o.fail && o.fail({ errMsg: "access:fail " + o.path });
        });
    },
    mkdirSync: function () {},
    rmdirSync: function () {},
    mkdir: function (o) {
      o && o.success && o.success();
    },
    unlink: function (o) {
      o && o.success && o.success();
    },
    readdir: function (o) {
      o && o.success && o.success({ files: [] });
    },
    getFileInfo: function (o) {
      o && o.success && o.success({ size: 0 });
    },
    statSync: function () {
      return { size: 0 };
    },
    unzip: function (o) {
      o && o.fail && o.fail({ errMsg: "unzip not supported in H5" });
    },
  };

  window.wx.getFileSystemManager = function () {
    return fs;
  };
})();
