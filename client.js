// dsh-stock-watch — browser half.
//
// The card lives in `sidebar.footer.action`: the left column's foot, stacked
// directly above the Settings row. It draws today's intraday line the way a task
// manager draws CPU or memory: one thin line that grows through the session, a
// soft area fill toward the previous close, a faint baseline and a dot at the
// latest price.
//
// Direction never rides on hue: up versus down is carried by the signed
// percentage and by the area filling above or below the previous close, and the
// price and the percentage share one type style.
//
// What the hue does carry is how far the day has run: up to +3 % the card wears
// 青瓷 (celadon), and above it 霾蓝 (haze blue). Both skins have a light and a
// dark depth, so the accent keeps its contrast on either sidebar.
//
// The card is driven by the conversation: the Host half watches the user's own
// messages, so 「盯盘 …」 brings this card out and 「休市」 puts it away. When a
// requested name is ambiguous the card becomes a short candidate list; picking
// one posts back to the Host and the card returns to the chart.
//
// All quotes come from this package's Host half, so the page issues one
// same-origin request and never talks to the provider.
window.__ModuleLoader__.load({
  id: 'dsh-stock-watch',
  factory(require) {
    var React = require('react');
    var h = React.createElement;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useState = React.useState;

    var NS = 'stockWatch';
    var ROUTE = '/api/stock-watch';
    var SELECT_ROUTE = '/api/stock-watch/select';
    /** Session width of the drawing, in viewBox units: 241 slots, 0..240. */
    var SLOT_SPAN = 240;
    /** Poll cadence before the Host has answered, and after a failure. */
    var IDLE_DELAY = 3000;

    /**
     * The card wears one of two skins, chosen by how far the watched symbol has
     * moved on the day: 青瓷 (celadon) up to +3 %, 霾蓝 (haze blue) once it is
     * above. Each skin has a light and a dark depth, so the accent keeps its
     * contrast on either sidebar and the card keeps a faint tint of its own.
     */
    var SKINS = {
      celadon: {
        light: { accent: '#2e7d68', surface: '#eef6f1', border: '#d6e7dc' },
        dark: { accent: '#74c9ae', surface: '#172320', border: '#293a34' },
      },
      haze: {
        light: { accent: '#3c6b8f', surface: '#edf3f9', border: '#d5e0ec' },
        dark: { accent: '#93b9dc', surface: '#151c24', border: '#26313c' },
      },
    };
    /** Above this daily change the card switches to 霾蓝. */
    var HAZE_THRESHOLD_PCT = 3;

    var ZH = {
      'phase.pre': '未开盘',
      'phase.auction': '集合竞价',
      'phase.open': '交易中',
      'phase.lunch': '午间休市',
      'phase.closed': '已收盘',
      'state.loading': '读取行情',
      'state.error': '行情不可用',
      'hint.switch': '点击切换到下一个标的',
      'choose.title': '选择标的',
      'choose.busy': '正在切换',
      'miss.title': '没找到',
      'handle.show': '双击展开',
      'hint.double': '双击收起',
    };

    var EN = {
      'phase.pre': 'pre-open',
      'phase.auction': 'auction',
      'phase.open': 'open',
      'phase.lunch': 'lunch break',
      'phase.closed': 'closed',
      'state.loading': 'loading quotes',
      'state.error': 'quotes unavailable',
      'hint.switch': 'Click to switch to the next symbol',
      'choose.title': 'Pick a symbol',
      'choose.busy': 'switching',
      'miss.title': 'not found',
      'handle.show': 'Double-click to show',
      'hint.double': 'Double-click to hide',
    };

    var CSS = [
      '.dsw-sw{box-sizing:border-box;width:100%;padding:6px 7px 4px;border:.5px solid var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-primary);transition:background-color .18s ease,border-color .18s ease;overflow:hidden}',
      '.dsw-sw-click{cursor:pointer}',
      '.dsw-sw-click:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsw-sw-click:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
      '.dsw-sw-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;margin-bottom:4px}',
      // Price and change share this one rule, at the small size the change has
      // always used: the price comes down to it, not the other way round.
      '.dsw-sw-num{font-size:10.5px;line-height:14px;font-weight:600;letter-spacing:0;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dsw-sw-rail{width:34px;padding:2px;border-radius:8px}',
      '.dsw-sw-rail:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsw-sw-pulse{animation:dsw-sw-pulse 2.6s ease-in-out infinite}',
      '@keyframes dsw-sw-pulse{0%,100%{opacity:.4}50%{opacity:.02}}',
      '@media (prefers-reduced-motion:reduce){.dsw-sw-pulse{animation:none;opacity:.2}}',
      '.dsw-sw-choose{padding:6px 6px 4px}',
      '.dsw-sw-choose-head{font-size:10px;line-height:13px;color:var(--dsw-alias-label-tertiary);margin:0 2px 3px}',
      '.dsw-sw-choice{display:flex;align-items:baseline;gap:6px;width:100%;box-sizing:border-box;padding:2px 4px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:16px;text-align:left;cursor:pointer}',
      '.dsw-sw-choice:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsw-sw-choice:disabled{opacity:.5;cursor:default}',
      '.dsw-sw-choice:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
      '.dsw-sw-choice-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsw-sw-choice-code{flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.dsw-sw-miss{display:flex;align-items:baseline;gap:6px;min-width:0;padding:2px 1px 3px;font-size:11px;line-height:15px}',
      '.dsw-sw-miss-label{flex:none;color:var(--dsw-alias-label-tertiary)}',
      '.dsw-sw-miss-query{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.dsw-sw-handle{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:100%;height:12px;border-radius:6px;cursor:default;color:var(--dsw-alias-label-tertiary)}',
      '.dsw-sw-handle:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsw-sw-handle:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
      '.dsw-sw-handle-grip{width:22px;height:2px;border-radius:1px;background:currentColor;opacity:.45}',
      '.dsw-sw-handle:hover .dsw-sw-handle-grip{opacity:.85}',
    ].join('\n');

    /** Two-digit clock text of one timestamp. */
    function clockText(value) {
      var date = new Date(value);
      if (isNaN(date.getTime())) return '';
      function pad(number) { return String(number).padStart(2, '0'); }
      return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    }

    /** Price text using the provider's own precision. */
    function priceText(item) {
      var decimals = Number(item.decimal);
      if (!Number.isFinite(decimals) || decimals < 0 || decimals > 6) decimals = 2;
      var price = Number(item.price);
      if (!Number.isFinite(price)) return '—';
      return price.toFixed(decimals);
    }

    /** Plain signed percentage: the sign is the only textual direction cue. */
    function percentText(value) {
      var number = Number(value);
      if (!Number.isFinite(number)) return '';
      return (number > 0 ? '+' : '') + number.toFixed(2) + '%';
    }

    /** Parse a CSS colour into sRGB channels, or null when it is not one. */
    function channelsOf(value) {
      var text = String(value === null || value === undefined ? '' : value).trim();
      if (text === '') return null;
      var hex = /^#([0-9a-f]{3,8})$/i.exec(text);
      if (hex !== null) {
        var digits = hex[1];
        if (digits.length === 3 || digits.length === 4) {
          var short = [];
          for (var index = 0; index < 3; index += 1) short.push(parseInt(digits[index] + digits[index], 16));
          return short;
        }
        if (digits.length === 6 || digits.length === 8) {
          var long = [];
          for (var step = 0; step < 3; step += 1) long.push(parseInt(digits.slice(step * 2, step * 2 + 2), 16));
          return long;
        }
        return null;
      }
      var rgb = /^rgba?\(([^)]+)\)$/i.exec(text);
      if (rgb !== null) {
        var parts = rgb[1].split(/[,\s/]+/).filter(function (part) { return part !== ''; });
        if (parts.length < 3) return null;
        var parsed = [];
        for (var slot = 0; slot < 3; slot += 1) {
          var channel = parts[slot];
          var number = channel.indexOf('%') >= 0 ? parseFloat(channel) * 2.55 : parseFloat(channel);
          if (!Number.isFinite(number)) return null;
          parsed.push(Math.max(0, Math.min(255, Math.round(number))));
        }
        return parsed;
      }
      return null;
    }

    /** Relative luminance of a colour, 0 (black) to 1 (white). */
    function luminanceOf(value) {
      var channels = channelsOf(value);
      if (channels === null) return null;
      var linear = channels.map(function (channel) {
        var unit = channel / 255;
        return unit <= 0.03928 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    }

    /**
     * Whether the surface this card sits on is dark. The sidebar's own theme
     * token is read from the card's resolved cascade, so the palette follows the
     * active theme instead of guessing from the operating system.
     */
    function surfaceIsDark(node) {
      if (node === null || node === undefined || typeof window === 'undefined') return false;
      if (typeof window.getComputedStyle !== 'function') return false;
      try {
        var style = window.getComputedStyle(node);
        var token = luminanceOf(style.getPropertyValue('--dsw-specific-sidebar-fill'));
        if (token === null) token = luminanceOf(style.getPropertyValue('--dsw-alias-bg-base'));
        if (token !== null) return token < 0.4;
      } catch (error) {
        // A detached node or an unparsable token keeps the light palette.
      }
      try {
        return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
      } catch (error) {
        return false;
      }
    }

    /** Follow the resolved surface brightness while the card is mounted. */
    function useDarkSurface(ref) {
      var [dark, setDark] = useState(false);
      useEffect(function () {
        var node = ref.current;
        var read = function () { setDark(surfaceIsDark(node)); };
        read();
        var media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
        if (media !== null && typeof media.addEventListener === 'function') media.addEventListener('change', read);
        var observer = null;
        if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement !== null) {
          observer = new MutationObserver(read);
          observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme', 'data-appearance'],
          });
        }
        return function () {
          if (media !== null && typeof media.removeEventListener === 'function') media.removeEventListener('change', read);
          if (observer !== null) observer.disconnect();
        };
      }, [ref]);
      return dark;
    }

    /**
     * Geometry of one intraday series in a 240 x height viewBox.
     * The vertical scale stays symmetric around the previous close, so a flat
     * morning keeps the line in the middle instead of magnifying noise.
     */
    function geometryOf(item, height) {
      var empty = { width: SLOT_SPAN, height: height, middle: height / 2, area: null, line: null, head: null };
      if (!item || !Array.isArray(item.series) || item.series.length < 2) return empty;
      var preClose = Number(item.preClose);
      if (!Number.isFinite(preClose) || preClose <= 0) return empty;
      var middle = height / 2;
      var half = Math.max(4, height / 2 - 2.5);
      var scale = 0;
      for (var index = 0; index < item.series.length; index += 1) {
        var delta = Math.abs(Number(item.series[index][1]) - preClose);
        if (Number.isFinite(delta) && delta > scale) scale = delta;
      }
      // A dead-flat line would divide by zero; give it a hair of range instead.
      if (scale < preClose * 0.0015) scale = preClose * 0.0015;
      var xOf = function (slot) {
        return Math.max(0, Math.min(SLOT_SPAN, Number(slot)));
      };
      var yOf = function (price) {
        return middle - ((price - preClose) / scale) * half;
      };
      var line = '';
      var head = null;
      for (var point = 0; point < item.series.length; point += 1) {
        var pair = item.series[point];
        var x = xOf(pair[0]);
        var y = yOf(Number(pair[1]));
        if (!Number.isFinite(y)) return empty;
        line += (point === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2);
        head = { x: x, y: y };
      }
      var firstX = xOf(item.series[0][0]);
      var lastX = xOf(item.series[item.series.length - 1][0]);
      var area = 'M' + firstX.toFixed(2) + ' ' + middle.toFixed(2)
        + line.replace(/^M/, 'L')
        + 'L' + lastX.toFixed(2) + ' ' + middle.toFixed(2) + 'Z';
      return { width: SLOT_SPAN, height: height, middle: middle, area: area, line: line, head: head };
    }

    /** The sparkline itself: baseline, area fill, glowing line, live dot. */
    function StockChart(props) {
      var geometry = geometryOf(props.item, props.height);
      var children = [
        h('defs', { key: 'defs' },
          h('linearGradient', { id: props.gradientId, x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0', stopColor: props.tone, stopOpacity: 0.3 }),
            h('stop', { offset: '1', stopColor: props.tone, stopOpacity: 0.02 }))),
        h('line', {
          key: 'baseline', x1: 0, y1: geometry.middle, x2: geometry.width, y2: geometry.middle,
          stroke: 'currentColor', strokeOpacity: 0.2, strokeDasharray: '4 4', vectorEffect: 'non-scaling-stroke',
        }),
        h('line', {
          key: 'top', x1: 0, y1: 2.5, x2: geometry.width, y2: 2.5,
          stroke: 'currentColor', strokeOpacity: 0.06, vectorEffect: 'non-scaling-stroke',
        }),
        h('line', {
          key: 'bottom', x1: 0, y1: props.height - 2.5, x2: geometry.width, y2: props.height - 2.5,
          stroke: 'currentColor', strokeOpacity: 0.06, vectorEffect: 'non-scaling-stroke',
        }),
      ];
      if (geometry.line !== null) {
        children.push(h('path', { key: 'area', d: geometry.area, fill: 'url(#' + props.gradientId + ')' }));
        children.push(h('path', {
          key: 'glow', d: geometry.line, fill: 'none', stroke: props.tone, strokeOpacity: 0.18,
          strokeWidth: 4.5, strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke',
        }));
        children.push(h('path', {
          key: 'line', d: geometry.line, fill: 'none', stroke: props.tone,
          strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke',
        }));
        if (props.live) {
          children.push(h('circle', {
            key: 'pulse', className: 'dsw-sw-pulse', cx: geometry.head.x, cy: geometry.head.y,
            r: 3.4, fill: props.tone,
          }));
        }
        children.push(h('circle', { key: 'head', cx: geometry.head.x, cy: geometry.head.y, r: 1.7, fill: props.tone }));
      }
      return h('svg', {
        viewBox: '0 0 ' + geometry.width + ' ' + geometry.height,
        preserveAspectRatio: 'none',
        width: '100%',
        height: props.height,
        'aria-hidden': 'true',
        style: { display: 'block', color: 'var(--dsw-alias-label-tertiary)' },
      }, children);
    }

    /** The sidebar-foot card: chart, candidate list, or nothing while it is off. */
    function StockWatch(props) {
      var wide = props.wide !== false;
      var t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      var root = useRef(null);
      var gradientId = useRef('dsw-sw-g-' + Math.random().toString(36).slice(2, 9));
      var refreshRef = useRef(null);
      var clickTimer = useRef(null);
      var modeRef = useRef('off');
      var dark = useDarkSurface(root);
      var [board, setBoard] = useState(null);
      var [cursor, setCursor] = useState(0);
      var [picking, setPicking] = useState(false);
      var [collapsed, setCollapsed] = useState(false);
      var [autoFolded, setAutoFolded] = useState(false);
      var tradingRef = useRef(null);
      var revisionRef = useRef(null);

      useEffect(function () {
        return function () {
          if (clickTimer.current !== null) {
            window.clearTimeout(clickTimer.current);
            clickTimer.current = null;
          }
        };
      }, []);

      useEffect(function () {
        var stopped = false;
        var timer;
        var controller;
        var delay = IDLE_DELAY;
        var clearTimer = function () {
          if (timer !== undefined) {
            window.clearTimeout(timer);
            timer = undefined;
          }
        };
        var tick = function () {
          if (stopped) return;
          clearTimer();
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            timer = window.setTimeout(tick, 30000);
            return;
          }
          controller = new AbortController();
          var current = controller;
          fetch(ROUTE, { cache: 'no-store', signal: current.signal })
            .then(function (response) {
              if (!response.ok && response.status !== 503) throw new Error('HTTP ' + response.status);
              return response.json();
            })
            .then(function (body) {
              if (stopped) return;
              if (body === null || typeof body !== 'object') return;
              // A fresh command (or a picked candidate) always brings the card
              // back open, even if it was double-clicked away before.
              if (body.mode === 'on' && modeRef.current !== 'on') setCollapsed(false);
              modeRef.current = typeof body.mode === 'string' ? body.mode : 'off';
              // Fold away on the close, unfold on the open: only the boundary
              // counts, so an unfolded card stays unfolded until the next one.
              var trading = body.trading === true;
              if (tradingRef.current === null) {
                tradingRef.current = trading;
                if (!trading) setAutoFolded(true);
              } else if (trading !== tradingRef.current) {
                tradingRef.current = trading;
                setAutoFolded(!trading);
              }
              // An explicit command outranks the clock: if you ask for the card
              // after the close, it opens and stays open until the next boundary.
              var revision = Number(body.revision);
              if (Number.isFinite(revision)) {
                if (revisionRef.current === null) revisionRef.current = revision;
                else if (revision !== revisionRef.current) {
                  revisionRef.current = revision;
                  setAutoFolded(false);
                }
              }
              setBoard(body);
              var next = Number(body.intervalMs);
              if (Number.isFinite(next) && next >= 1000) delay = next;
              // Wake up exactly when the session phase flips, not up to five
              // minutes later on the closed-hours cadence.
              var recheck = Number(body.recheckAt);
              if (Number.isFinite(recheck)) {
                var untilBoundary = recheck - Date.now() + 1000;
                if (untilBoundary > 0 && untilBoundary < delay) delay = untilBoundary;
              }
            })
            .catch(function (error) {
              if (stopped || (error && error.name === 'AbortError')) return;
              // Keep the last board on screen; the next poll decides again.
              delay = IDLE_DELAY;
            })
            .then(function () {
              if (stopped) return;
              timer = window.setTimeout(tick, Math.max(1000, delay));
            });
        };
        refreshRef.current = tick;
        tick();
        var onVisibility = function () {
          if (document.visibilityState !== 'visible') return;
          tick();
        };
        document.addEventListener('visibilitychange', onVisibility);
        return function () {
          stopped = true;
          refreshRef.current = null;
          clearTimer();
          if (controller !== undefined) controller.abort();
          document.removeEventListener('visibilitychange', onVisibility);
        };
      }, []);

      var mode = board !== null && typeof board.mode === 'string' ? board.mode : 'off';
      var items = board && Array.isArray(board.items) ? board.items : [];
      var candidates = board && Array.isArray(board.candidates) ? board.candidates : [];
      var item = items.length > 0 ? items[Math.min(cursor, items.length - 1)] : null;
      var change = item === null ? 0 : Number(item.changePct);
      var haze = Number.isFinite(change) && change > HAZE_THRESHOLD_PCT;
      var skin = (haze ? SKINS.haze : SKINS.celadon)[dark ? 'dark' : 'light'];
      var accent = skin.accent;
      var phase = board && typeof board.phase === 'string' ? board.phase : 'closed';
      var canSwitch = items.length > 1;
      var activate = canSwitch
        ? function () { setCursor(function (value) { return (value + 1) % items.length; }); }
        : undefined;

      /** Post the picked candidate back to the Host, then refresh at once. */
      var choose = function (candidate) {
        if (picking) return;
        setPicking(true);
        fetch(SELECT_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ secid: candidate.secid }),
        })
          .catch(function () {})
          .then(function () {
            setPicking(false);
            if (typeof refreshRef.current === 'function') refreshRef.current();
          });
      };

      /** One click cycles symbols; a quick second click folds the card away. */
      var handleClick = function () {
        if (mode === 'off') return;
        if (clickTimer.current !== null) {
          window.clearTimeout(clickTimer.current);
          clickTimer.current = null;
          setCollapsed(true);
          return;
        }
        clickTimer.current = window.setTimeout(function () {
          clickTimer.current = null;
          if (typeof activate === 'function') activate();
        }, 240);
      };

      var parts = [];
      if (item !== null) {
        parts.push(item.name, priceText(item), percentText(item.changePct));
      } else if (mode === 'on' && board && board.message) {
        parts.push(t('state.error'), String(board.message));
      }
      parts.push(t('phase.' + phase));
      if (board && board.updatedAt) parts.push(clockText(board.updatedAt));
      if (canSwitch) parts.push(t('hint.switch'));
      parts.push(t('hint.double'));

      // Folded away by a double click, or automatically outside the trading
      // session: only a thin grip stays, and a double click on it brings the
      // card back (until the next session boundary).
      var folded = collapsed || (autoFolded && mode === 'on');
      if (folded && mode !== 'off') {
        var restore = function () {
          setCollapsed(false);
          setAutoFolded(false);
        };
        return h('div', {
          className: 'dsw-sw-handle' + (wide ? '' : ' dsw-sw-rail'),
          style: { color: accent },
          title: t('handle.show') + (autoFolded ? ' · ' + t('phase.' + phase) : ''),
          role: 'button',
          tabIndex: 0,
          onDoubleClick: restore,
          onKeyDown: function (event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            restore();
          },
        },
        h('style', null, CSS),
        h('span', { className: 'dsw-sw-handle-grip' }));
      }

      var hidden = mode === 'off' || ((mode === 'choose' || mode === 'miss') && !wide);
      var content;
      if (mode === 'miss') {
        content = h('div', { className: 'dsw-sw-miss' },
          h('span', { className: 'dsw-sw-miss-label' }, t('miss.title')),
          h('span', { className: 'dsw-sw-miss-query' }, String(board.query || '')));
      } else if (mode === 'choose') {
        content = h('div', { className: 'dsw-sw-choose' },
          h('div', { className: 'dsw-sw-choose-head' }, t('choose.title')),
          candidates.map(function (candidate) {
            return h('button', {
              key: candidate.secid,
              type: 'button',
              className: 'dsw-sw-choice',
              disabled: picking,
              title: candidate.name + ' ' + candidate.code,
              onClick: function (event) { event.stopPropagation(); choose(candidate); },
            },
            h('span', { className: 'dsw-sw-choice-name' }, candidate.name),
            h('span', { className: 'dsw-sw-choice-code' }, candidate.code));
          }));
      } else {
        var head = h('div', { key: 'head', className: 'dsw-sw-head' },
          h('span', { className: 'dsw-sw-num' }, item !== null ? priceText(item) : '—'),
          h('span', { className: 'dsw-sw-num' }, item !== null ? percentText(item.changePct) : ''));
        content = [
          wide ? head : null,
          h(StockChart, {
            key: 'chart',
            item: item,
            height: wide ? 40 : 30,
            tone: accent,
            live: mode === 'on' && (phase === 'open' || phase === 'auction'),
            gradientId: gradientId.current,
          }),
        ];
      }

      return h('div', {
        ref: root,
        className: 'dsw-sw' + (wide ? '' : ' dsw-sw-rail') + (mode === 'off' ? '' : ' dsw-sw-click'),
        title: hidden ? undefined : parts.filter(function (part) { return typeof part === 'string' && part !== ''; }).join(' · '),
        style: hidden ? { display: 'none' } : { backgroundColor: skin.surface, borderColor: skin.border },
        role: mode === 'off' ? undefined : 'button',
        tabIndex: mode === 'off' ? undefined : 0,
        onClick: mode === 'off' ? undefined : handleClick,
        onKeyDown: mode === 'off'
          ? undefined
          : function (event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if (typeof activate === 'function') activate();
          },
      },
      h('style', null, CSS),
      content);
    }

    /** Register the locale dictionaries and the footer card. */
    function apply(ctx) {
      var locale = ctx.get('locale');
      if (locale && typeof locale.register === 'function') {
        ctx.effect(function () {
          return locale.register(NS, { zh: ZH, en: EN });
        }, 'stock-watch: dictionaries');
      }
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'stock-watch',
          order: 10,
          locale: NS,
        }, StockWatch);
      });
    }

    return { inject: ['slots'], apply: apply };
  },
});
