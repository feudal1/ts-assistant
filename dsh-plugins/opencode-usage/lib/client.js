/**
 * dsh-opencode-usage — client 半（浏览器 bundle）。
 *
 * 在 DSH Web 侧栏底部（sidebar.footer.action，「更多」上方）显示 OpenCode Go
 * 剩余额度：5小时滚动 / 本周 / 本月。数据来自同源 GET /api/opencode-go-usage
 * （host 半注册），页面只拿百分比与重置时间，不接触 Key。
 *
 * 约束与 dsh-blender-plugin client.js 相同：无 import/export、无顶层 await，
 * 整个工厂只注册 `window.__ModuleLoader__.load({ id, factory })`；materialize
 * 时（factory 执行）才注入样式、组件里才发轮询请求。
 */
window.__ModuleLoader__.load({
  id: 'dsh-opencode-usage',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    var React = require('react');
    var primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    var FishLogo = primitives && primitives.FishLogo;
    var h = React.createElement;

    var API_URL = '/api/opencode-go-usage';
    var POLL_MS = 60 * 1000;
    var METER_KEYS = ['rolling', 'weekly', 'monthly'];
    var STYLE_ID = 'dsh-opencode-usage/style';

    function ensureStyle() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(STYLE_ID)) return;
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.dataset.plugin = 'dsh-opencode-usage';
      style.textContent = [
        '.ocu-card{margin:4px 2px 8px;padding:8px 8px 7px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.3));border-radius:10px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.45;box-sizing:border-box;min-width:0}',
        '.ocu-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;color:var(--dsw-alias-label-primary);font-weight:500}',
        '.ocu-title{display:inline-flex;align-items:center;gap:6px;min-width:0}',
        '.ocu-head small{font-weight:400;color:var(--dsw-alias-label-tertiary);font-size:11px}',
        '.ocu-row{display:flex;align-items:center;gap:6px;margin-top:3px}',
        '.ocu-label{flex:none;width:28px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
        '.ocu-track{flex:1;height:4px;border-radius:999px;background:var(--dsw-alias-border-l3,rgba(127,127,127,.25));overflow:hidden;min-width:24px}',
        '.ocu-fill{display:block;height:100%;border-radius:999px}',
        '.ocu-val{flex:none;width:34px;text-align:right;font-variant-numeric:tabular-nums}',
        '.ocu-val--limited{color:var(--dsw-alias-state-error-primary)}',
        '.ocu-note{color:var(--dsw-alias-label-tertiary);font-size:11px;overflow-wrap:anywhere}',
        '.ocu-err{color:var(--dsw-alias-state-error-primary);font-size:11px;overflow-wrap:anywhere}',
      ].join('');
      document.head.appendChild(style);
    }

    function fmtTime(ms) {
      if (!ms) return '—';
      try {
        return new Date(ms).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      } catch (e) {
        return '—';
      }
    }

    function meterColor(meter) {
      if (!meter) return 'var(--dsw-alias-label-tertiary)';
      if (meter.limited || meter.remainingPercent <= 10) {
        return 'var(--dsw-alias-state-error-primary)';
      }
      if (meter.remainingPercent <= 30) return 'var(--dsw-alias-state-warn-primary)';
      return 'var(--dsw-alias-state-success-primary)';
    }

    function tooltipOf(data) {
      var lines = [];
      for (var i = 0; i < METER_KEYS.length; i++) {
        var key = METER_KEYS[i];
        var meter = data && data.meters && data.meters[key];
        if (!meter) continue;
        lines.push(
          (meter.label || key) +
            '：已用 ' +
            meter.usedPercent +
            '%，剩余 ' +
            meter.remainingPercent +
            '%' +
            (meter.limited ? '（已限流）' : '') +
            '，重置于 ' +
            fmtTime(meter.resetsAt),
        );
      }
      return lines.join('\n');
    }

    function UsageCard(props) {
      var wide = props && props.wide;
      var stateResult = React.useState({ status: 'loading', data: null, error: '' });
      var state = stateResult[0];
      var setState = stateResult[1];

      React.useEffect(function () {
        var alive = true;
        function refresh() {
          fetch(API_URL, { cache: 'no-store' })
            .then(function (res) {
              return res
                .json()
                .catch(function () {
                  return {};
                })
                .then(function (body) {
                  if (!res.ok) {
                    throw new Error((body && body.error) || 'HTTP ' + res.status);
                  }
                  return body;
                });
            })
            .then(function (body) {
              if (!alive) return;
              if (body && body.ok) {
                setState({ status: 'ok', data: body, error: '' });
              } else {
                setState({
                  status: 'error',
                  data: null,
                  error: (body && body.error) || '未知错误',
                });
              }
            })
            .catch(function (error) {
              if (!alive) return;
              setState({
                status: 'error',
                data: null,
                error: error && error.message ? error.message : String(error),
              });
            });
        }
        refresh();
        var timer = window.setInterval(refresh, POLL_MS);
        function onVisible() {
          if (!document.hidden) refresh();
        }
        document.addEventListener('visibilitychange', onVisible);
        return function () {
          alive = false;
          window.clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, []);

      if (!wide) return null;

      var children = [
        h(
          'div',
          { className: 'ocu-head', key: 'head' },
          h(
            'span',
            { className: 'ocu-title' },
            FishLogo ? h(FishLogo, { size: 20 }) : null,
            'OpenCode Go 剩余',
          ),
          h('small', null, '5时 / 周 / 月'),
        ),
      ];

      if (state.status === 'loading') {
        children.push(h('div', { className: 'ocu-note', key: 'loading' }, '同步中…'));
      } else if (state.status === 'error') {
        children.push(
          h('div', { className: 'ocu-err', key: 'error' }, '用量不可用：' + (state.error || '未知错误')),
        );
      } else {
        for (var i = 0; i < METER_KEYS.length; i++) {
          var key = METER_KEYS[i];
          var meter = state.data.meters && state.data.meters[key];
          if (!meter) continue;
          var remaining = Math.max(0, Math.min(100, Number(meter.remainingPercent) || 0));
          children.push(
            h(
              'div',
              { className: 'ocu-row', key: key },
              h('span', { className: 'ocu-label' }, meter.label || key),
              h(
                'span',
                { className: 'ocu-track' },
                h('span', {
                  className: 'ocu-fill',
                  style: { width: remaining + '%', background: meterColor(meter) },
                }),
              ),
              h(
                'span',
                {
                  className:
                    'ocu-val' + (meter.limited || remaining <= 10 ? ' ocu-val--limited' : ''),
                },
                meter.limited ? '限流' : remaining + '%',
              ),
            ),
          );
        }
      }

      return h(
        'div',
        {
          className: 'ocu-card',
          title: state.status === 'ok' ? tooltipOf(state.data) : 'OpenCode Go 用量',
        },
        children,
      );
    }

    function apply(ctx) {
      ensureStyle();
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register(
          {
            name: 'sidebar.footer.action',
            id: 'opencode-usage',
            order: 90,
          },
          UsageCard,
        );
      });
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    return module.exports;
  },
});
