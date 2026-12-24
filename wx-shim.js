/* Minimal WeChat mini-game runtime shim for running the Cocos build in a browser (H5).
 * Provides: wx.* (系统信息/画布/图片/触摸/存储/文件系统/音频/生命周期/分包),
 *           window.fsUtils, window.__globalAdapter, GameGlobal.
 * 由 index.html 在任何游戏脚本之前加载。
 */
(function () {
  var G = (window.GameGlobal = window.GameGlobal || window);

  // web-adapter 在 devtools 平台会把它的「window 模块」全部属性 defineProperty 到 window，
  // 其中包括假的 DOM 类（HTMLElement/Element/Image/Audio...）。这会造成两类问题：
  //   1) window.HTMLElement 变成引擎自己的假类 → 引擎模块从全局取到它 → 继承自身无限递归
  //   2) 假 location (href='game.js')、假 document 等会覆盖原生
  // 办法：在 adapter 运行前把这些原生全局锁成 configurable:false（adapter 的循环会跳过不可配置的属性）。
  function lock(name) {
    try {
      var v = G[name];
      if (typeof v === "undefined") return;
      Object.defineProperty(G, name, {
        configurable: false,
        enumerable: true,
        writable: true,
        value: v,
      });
    } catch (e) {}
  }
  [
    "HTMLElement",
    "Element",
    "Node",
    "EventTarget",
    "HTMLImageElement",
    "HTMLCanvasElement",
    "HTMLMediaElement",
    "HTMLAudioElement",
    "HTMLVideoElement",
    "HTMLDivElement",
    "Image",
    "Audio",
    "ImageBitmap",
    "XMLHttpRequest",
    "WebSocket",
    "FileReader",
    "TouchEvent",
    "MouseEvent",
    "DeviceMotionEvent",
    "WebGLRenderingContext",
    "WebGL2RenderingContext",
    "canvas",
  ].forEach(lock);

  // index.html 里需要 readonly 引用
  if (!window.__setBoot) {
    window.__setBoot = function () {};
  }

  // 原生 WebAssembly 会被引擎的 window 模块覆盖成 undefined，先锁成不可写不可配置
  try {
    if (typeof WebAssembly !== "undefined") {
      var WA = WebAssembly;
      Object.defineProperty(G, "WebAssembly", {
        configurable: false,
        enumerable: true,
        writable: false,
        value: WA,
      });
    }
  } catch (e) {}
  // web-adapter 会把 window.document 换成它自己的轻量 DOM，这里锁住真实 DOM
  var REAL_DOC = window.__realDoc || document;
  if (!window.__realDoc) window.__realDoc = REAL_DOC;
  // 锁定原生 DOM 工厂（后续 window.document 可能被引擎替换成轻量垫片）
  var nativeCreateElement = Document.prototype.createElement.bind(REAL_DOC);
  var nativeGetElementById = Document.prototype.getElementById.bind(REAL_DOC);
  // adapter 会把真实 document 上的 getElementById 换成假实现（只认 canvas）；
  // 页面里的 DOM 操作要拿到原生版本，这里暴露给 index.html 使用。
  window.__nativeGetById = nativeGetElementById;

  var canvas = nativeGetElementById("GameCanvas");
  if (canvas) {
    canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1);
    canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1);
  }
  window.canvas = canvas;
  window.__mainCanvas = canvas;

  function noop() {}

  var _storage = {};
  try {
    var raw = localStorage.getItem("__wx_storage__");
    if (raw) _storage = JSON.parse(raw) || {};
  } catch (e) {}
  function persistStorage() {
    try {
      localStorage.setItem("__wx_storage__", JSON.stringify(_storage));
    } catch (e) {}
  }

  function makeFS() {
    return {
      readFileSync: function () {},
      writeFileSync: function () {},
      readFile: noop,
      writeFile: noop,
      unlink: noop,
      mkdir: noop,
      readdir: noop,
      getFileInfo: noop,
      statSync: function () {
        return { size: 0 };
      },
    };
  }

  var touchHandlers = { start: [], move: [], end: [], cancel: [] };
  function touchPointOf(ev) {
    // 原生 TouchEvent 没有 clientX/clientY，坐标在 touches/changedTouches 里；
    // 鼠标事件（mousedown/mousemove/mouseup）才有 ev.clientX。
    var src = ev;
    if (ev.changedTouches && ev.changedTouches.length) src = ev.changedTouches[0];
    else if (ev.touches && ev.touches.length) src = ev.touches[0];
    var x = src.clientX;
    if (typeof x !== "number") x = src.pageX;
    var y = src.clientY;
    if (typeof y !== "number") y = src.pageY;
    // 桌面“手机盒”模式：把真实视口坐标平移到虚拟竖屏坐标
    var dv = window.__DESKTOP_VIEW;
    if (dv) {
      x = x - dv.offsetX;
      y = y - dv.offsetY;
      if (x < 0) x = 0; else if (x > dv.w) x = dv.w;
      if (y < 0) y = 0; else if (y > dv.h) y = dv.h;
    }
    return { x: x || 0, y: y || 0 };
  }
  function bindTouch(type, key) {
    // 锁定原生 addEventListener（adapter 会覆盖 canvas.addEventListener）
    EventTarget.prototype.addEventListener.call(
      canvas,
      type,
      function (ev) {
        ev.preventDefault();
        var pt = touchPointOf(ev);
        var t = {
          identifier: 1,
          pageX: pt.x,
          pageY: pt.y,
          clientX: pt.x,
          clientY: pt.y,
          screenX: pt.x,
          screenY: pt.y,
          force: 1,
        };
        var evt = { touches: [t], changedTouches: [t], timeStamp: performance.now ? performance.now() : Date.now() };
        touchHandlers[key].forEach(function (h) {
          try {
            h(evt);
          } catch (e) {
            console.error(e);
          }
        });
      },
      { passive: false }
    );
  }
  if (canvas) {
    bindTouch("mousedown", "start");
    bindTouch("mousemove", "move");
    bindTouch("mouseup", "end");
    bindTouch("touchstart", "start");
    bindTouch("touchmove", "move");
    bindTouch("touchend", "end");
    bindTouch("touchcancel", "cancel");
  }

  var audioCtxs = [];
  function makeAudio() {
    var a = new Audio();
    a.src = "";
    var hCanplay = null,
      hEnded = null,
      hError = null,
      hTimeUpdate = null;
    var wrap = {
      _el: a,
      autoplay: false,
      loop: false,
      volume: 1,
      // wx InnerAudioContext 事件 API 是方法（onCanplay(fn) 等），不是属性
      onCanplay: function (fn) {
        hCanplay = fn;
        return wrap;
      },
      offCanplay: function () {
        hCanplay = null;
        return wrap;
      },
      onEnded: function (fn) {
        hEnded = fn;
        return wrap;
      },
      offEnded: function () {
        hEnded = null;
        return wrap;
      },
      onError: function (fn) {
        hError = fn;
        return wrap;
      },
      offError: function () {
        hError = null;
        return wrap;
      },
      onTimeUpdate: function (fn) {
        hTimeUpdate = fn;
        return wrap;
      },
      offTimeUpdate: function () {
        hTimeUpdate = null;
        return wrap;
      },
      onPlay: function () {
        return wrap;
      },
      offPlay: function () {
        return wrap;
      },
      onPause: function () {
        return wrap;
      },
      offPause: function () {
        return wrap;
      },
      onStop: function () {
        return wrap;
      },
      offStop: function () {
        return wrap;
      },
      onWaiting: function () {
        return wrap;
      },
      offWaiting: function () {
        return wrap;
      },
      onSeeked: function () {
        return wrap;
      },
      offSeeked: function () {
        return wrap;
      },
      onSeeking: function () {
        return wrap;
      },
      offSeeking: function () {
        return wrap;
      },
      play: function () {
        try {
          var p = a.play();
          if (p && p.catch) p.catch(function () {});
        } catch (e) {}
      },
      pause: function () {
        a.pause();
      },
      stop: function () {
        a.pause();
        a.currentTime = 0;
      },
      seek: function (t) {
        a.currentTime = t;
      },
      destroy: function () {
        a.pause();
      },
      src: "",
      duration: 0,
      currentTime: 0,
    };
    Object.defineProperty(wrap, "src", {
      get: function () {
        return a.src;
      },
      set: function (v) {
        a.src = v;
        // 加载成功时模拟 wx 的 canplay 事件
        a.onloadeddata = function () {
          if (hCanplay) {
            try {
              hCanplay();
            } catch (e) {}
          }
        };
      },
    });
    a.onended = function () {
      if (hEnded) {
        try {
          hEnded();
        } catch (e) {}
      }
    };
    a.onerror = function (e) {
      if (hError) {
        try {
          hError(e);
        } catch (e2) {}
      }
    };
    a.ontimeupdate = function () {
      wrap.currentTime = a.currentTime;
      if (hTimeUpdate) {
        try {
          hTimeUpdate();
        } catch (e) {}
      }
    };
    audioCtxs.push(wrap);
    return wrap;
  }

  var wx = {
    getSystemInfoSync: function () {
      // 桌面/横屏时，index.html 已把 window.innerWidth/innerHeight 收敛成竖屏“手机盒”，
      // 这里读到的就是竖屏尺寸，Cocos 会按 9:16 正常适配。
      var winW = window.innerWidth, winH = window.innerHeight;
      var dpr = window.devicePixelRatio || 1;
      return {
        brand: "PC",
        model: "Chrome",
        pixelRatio: dpr,
        screenWidth: winW,
        screenHeight: winH,
        windowWidth: winW,
        windowHeight: winH,
        statusBarHeight: 0,
        language: "zh_CN",
        version: "8.0.0",
        system: "Windows 11",
        platform: "devtools",
        fontSizeSetting: 16,
        SDKVersion: "3.18.3",
        safeArea: { left: 0, top: 0, right: winW, bottom: winH, width: winW, height: winH },
      };
    },
    getWindowInfo: function () {
      return wx.getSystemInfoSync();
    },
    onWindowResize: noop,
    offWindowResize: noop,
    createCanvas: function () {
      // 第一次创建：返回页面上可见的 #GameCanvas（与微信里 wx.createCanvas 返回主画布一致）
      if (!window.__mainCanvasUsed && window.__mainCanvas) {
        window.__mainCanvasUsed = true;
        return window.__mainCanvas;
      }
      return nativeCreateElement("canvas");
    },
    createImage: function () {
      return nativeCreateElement("img");
    },
    getFileSystemManager: makeFS,
    getStorageSync: function (k) {
      return _storage[k];
    },
    setStorageSync: function (k, v) {
      _storage[k] = v;
      persistStorage();
    },
    removeStorageSync: function (k) {
      delete _storage[k];
      persistStorage();
    },
    clearStorageSync: function () {
      _storage = {};
      persistStorage();
    },
    getStorageInfoSync: function () {
      return { keys: Object.keys(_storage), currentSize: 0, limitSize: 10240 };
    },
    onTouchStart: function (h) {
      touchHandlers.start.push(h);
    },
    onTouchMove: function (h) {
      touchHandlers.move.push(h);
    },
    onTouchEnd: function (h) {
      touchHandlers.end.push(h);
    },
    onTouchCancel: function (h) {
      touchHandlers.cancel.push(h);
    },
    createInnerAudioContext: makeAudio,
    createVideo: noop,
    createRewardedVideoAd: function () {
      return { show: noop, load: noop, onClose: noop, offClose: noop, onError: noop, onLoad: noop, destroy: noop };
    },
    createInterstitialAd: function () {
      return { show: noop, load: noop, onClose: noop, offClose: noop, onError: noop, onLoad: noop, destroy: noop };
    },
    createCustomAd: function () {
      return { show: noop, hide: noop, onClose: noop, onError: noop, onLoad: noop, destroy: noop };
    },
    showModal: function (o) {
      try {
        if (o && o.success) o.success({ confirm: true, cancel: false });
      } catch (e) {}
    },
    showToast: noop,
    hideToast: noop,
    showLoading: noop,
    hideLoading: noop,
    vibrateShort: noop,
    vibrateLong: noop,
    onShow: noop,
    onHide: noop,
    offShow: noop,
    offHide: noop,
    onAppShow: noop,
    onAppHide: noop,
    onError: noop,
    offError: noop,
    onMemoryWarning: noop,
    triggerGC: noop,
    getUpdateManager: function () {
      return { onCheckForUpdate: noop, onUpdateReady: noop, onUpdateFailed: noop, applyUpdate: noop };
    },
    loadSubpackage: function (o) {
      if (o && o.success) o.success({});
      if (o && o.complete) o.complete({});
    },
    getOpenDataContext: function () {
      return { canvas: nativeCreateElement("canvas"), postMessage: noop, onMessage: noop };
    },
    getSharedCanvas: function () {
      return nativeCreateElement("canvas");
    },
    setUserCloudStorage: noop,
    getUserCloudStorage: noop,
    getFriendCloudStorage: noop,
    onShareAppMessage: noop,
    onShareTimeline: noop,
    showShareMenu: noop,
    shareAppMessage: noop,
    requirePrivacyAuthorize: noop,
    getMenuButtonBoundingClientRect: function () {
      return { top: 0, bottom: 32, left: 0, right: 87, width: 87, height: 32 };
    },
    getLaunchOptionsSync: function () {
      return { query: {}, scene: 1001 };
    },
    getEnterOptionsSync: function () {
      return { query: {}, scene: 1001 };
    },
    onNetworkStatusChange: noop,
    getNetworkType: function (o) {
      if (o && o.success) o.success({ networkType: "wifi" });
    },
    onDeviceOrientationChange: noop,
    startAccelerometer: noop,
    onAccelerometerChange: noop,
    stopAccelerometer: noop,
    request: noop,
    downloadFile: noop,
    saveFile: noop,
    connectSocket: noop,
    env: { USER_DATA_PATH: "usr" },
    onAudioInterruptionEnd: noop,
    onAudioInterruptionBegin: noop,
    setPreferredFramesPerSecond: noop,
    showKeyboard: noop,
    hideKeyboard: noop,
    updateKeyboard: noop,
    onKeyboardInput: noop,
    onKeyboardConfirm: noop,
    onKeyboardComplete: noop,
    offKeyboardInput: noop,
    offKeyboardConfirm: noop,
    offKeyboardComplete: noop,
    onMessage: noop,
    getAccountInfoSync: function () {
      return { miniProgram: { appId: "touristappid", envVersion: "develop", version: "0.0.0" } };
    },
  };
  window.wx = G.wx = wx;

  // 微信运行时提供的 wasm 帮助对象（Cocos 的 wasm-minigame 模块会用到）
  // 注意：web-adapter 会用 defineProperty 把 window 上的同名属性覆盖成 undefined，
  // 所以这里用 configurable:false 让 adapter 的覆盖跳过（它只覆盖 configurable===true 的）。
  if (!G.CCWebAssembly) {
    try {
      Object.defineProperty(G, "CCWebAssembly", {
        configurable: false,
        enumerable: true,
        writable: false,
        value: {
          instantiate: function (buf, imports) {
            return WebAssembly.instantiate(buf, imports || {});
          },
          compile: function (buf) {
            return WebAssembly.compile(buf);
          },
          Module: WebAssembly.Module,
          Instance: WebAssembly.Instance,
        },
      });
    } catch (e) {
      G.CCWebAssembly = {
        instantiate: function (buf, imports) {
          return WebAssembly.instantiate(buf, imports || {});
        },
      };
    }
  }
})();
