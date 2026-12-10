'use strict';

(function () {
  const STORAGE_KEY = 'vexon-forecast-v4';
  const PREV_V3_STORAGE_KEY = 'vexon-forecast-v3';
  const PREV_V2_STORAGE_KEY = 'vexon-forecast-v2';
  const LEGACY_V1_STORAGE_KEY = 'subscription-forecast-v1';
  const SHARE_HASH_PREFIX = '#s=';
  const VALID_CHANNEL_SET = new Set([
    'existing_upsell', 'email', 'direct_sales', 'web_ads', 'seo_web', 'seminar', 'partner', 'referral'
  ]);

  let isHashSharedSession = false;
  let toastTimer = null;

  const Engine = window.VexonEngine;
  const BenchmarksLib = window.VexonBenchmarks;

  const LEGACY_SAMPLE_NAME_HASH = 0x29c3e8cc;
  const LEGACY_SAMPLE_MARKET_HASH = 0x895a1fab;
  const LEGACY_SAMPLE_COMBO_HASH = 0xd2bf4dfc;
  const LEGACY_V2_FIELD_HASHES = new Set([
    0xa6275ec3, 0x6a1d6b5b, 0x550d7b08, 0x2f6274af, 0x7ce89df9, 0xa3938e15, 0x1452796, 0x192f85cf,
    0x89723ffd, 0xb3d26b8b, 0x40584b2d, 0x424c42f2, 0xb60c0ac4, 0xfa3e718, 0x2fa814, 0x38873a24,
    0xf708cdd9, 0x48b92f9, 0x6cc95845, 0x19e41ecc, 0x81d14af9, 0x642cb238, 0xa8b41b71, 0x8f3157d3,
    0x8afd09f, 0x226f91a9, 0xa7bf5cd0, 0xa7fd0b00, 0xd3e945e8, 0xb5285512, 0x6ecfdd35, 0xf120d1d5,
    0xcf540fb4, 0x4720e1f4, 0xdf93d4a, 0x171b2b29, 0x3b47e928, 0x270d271a, 0xd4d522a7, 0x5cdc4708,
    0xf4a502d0, 0x57bb3648, 0x461e9da6, 0xee40ed59, 0xbd623556, 0x1f616375, 0x54efad90, 0xe8d8f3ff,
    0xb3e1ca8d, 0x1a48599e, 0xbc167356, 0x7ac403f9, 0xdd0d809c, 0xe96d88e4, 0xaf6e9244, 0xcefbdd9c,
    0x15ebaec5, 0x21a54b, 0xda84a563, 0x12fac0, 0xace1d91c, 0x17778975, 0x9cff1975
  ]);

  function fnv1aHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  const state = {
    inputs: Engine.getDefaultInputs(),
    manualOverrides: {},
    expandedRationales: {},
    ui: {
      chartMetric: 'mrr',
      annualTab: 'all',
      monthlyTab: 'standard',
      conditionsOpen: false
    },
    lastResult: null
  };

  // ---------------------------------------------------------
  // ユーティリティ・フォーマット・アイコン
  // ---------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  function iconSvg(name, extraClass = '') {
    const cls = extraClass ? `icon ${extraClass}` : 'icon';
    return `<svg class="${cls}" aria-hidden="true"><use href="#ic-${name}"/></svg>`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function fmtInt(n) {
    if (!isNum(n)) return '—';
    return Math.round(n).toLocaleString('ja-JP');
  }

  function fmtDec1(n) {
    if (!isNum(n)) return '—';
    return (Math.round(n * 10) / 10).toLocaleString('ja-JP', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    });
  }

  function fmtMoney(n) {
    if (!isNum(n)) return '未設定';
    return Math.round(n).toLocaleString('ja-JP') + ' 円';
  }

  function fmtSignedMoney(n) {
    if (!isNum(n)) return '未設定';
    const r = Math.round(n);
    return (r > 0 ? '+' : '') + r.toLocaleString('ja-JP') + ' 円';
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  // ---------------------------------------------------------
  // 共通数値パーサ・フォーマッタ（カンマ区切り・全角半角・入力制御）
  // ---------------------------------------------------------
  function normalizeNumericRaw(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/[．｡]/g, '.')
      .replace(/[，、]/g, ',')
      .replace(/[－ー−―]/g, '-')
      .replace(/[,\s\u3000]/g, '');
  }

  function parseNumericString(rawStr, spec) {
    const opts = spec || {};
    const decimals = Number.isInteger(opts.decimals) ? opts.decimals : 0;
    const allowNegative = !!opts.allowNegative;
    const required = !!opts.required;
    const norm = normalizeNumericRaw(rawStr);

    if (norm === '') {
      return { kind: 'empty', value: required ? 0 : null };
    }

    if ((allowNegative && norm === '-') || (decimals > 0 && (norm === '.' || (allowNegative && norm === '-.')))) {
      return { kind: 'intermediate' };
    }

    // 小数入力途中（例: "12." / "0." / "-0."）
    if (decimals > 0 && /^-?\d+\.$/.test(norm)) {
      if (!allowNegative && norm.startsWith('-')) return { kind: 'invalid' };
      const partial = Number(norm.slice(0, -1));
      if (!Number.isFinite(partial)) return { kind: 'invalid' };

      if (!norm.startsWith('-')) {
        if (isNum(opts.max) && partial > opts.max) return { kind: 'invalid' };
        if (isNum(opts.min) && partial < opts.min) {
          if (partial + 1 <= opts.min) return { kind: 'invalid' };
          return { kind: 'intermediate' };
        }
      } else {
        if (isNum(opts.min) && partial < opts.min) return { kind: 'invalid' };
        if (isNum(opts.max) && partial > opts.max) {
          if (partial - 1 >= opts.max) return { kind: 'invalid' };
          return { kind: 'intermediate' };
        }
      }
      return { kind: 'valid', value: partial, keepRawWhileFocused: true };
    }

    const pattern = allowNegative
      ? (decimals > 0 ? /^-?\d+(\.\d+)?$/ : /^-?\d+$/)
      : (decimals > 0 ? /^\d+(\.\d+)?$/ : /^\d+$/);

    if (!pattern.test(norm)) {
      return { kind: 'invalid' };
    }

    const rawNum = Number(norm);
    if (!Number.isFinite(rawNum)) return { kind: 'invalid' };
    if (isNum(opts.min) && rawNum < opts.min) return { kind: 'invalid' };
    if (isNum(opts.max) && rawNum > opts.max) return { kind: 'invalid' };

    const factor = Math.pow(10, decimals);
    const num = decimals === 0 ? Math.round(rawNum) : Math.round(rawNum * factor) / factor;
    if (isNum(opts.min) && num < opts.min) return { kind: 'invalid' };
    if (isNum(opts.max) && num > opts.max) return { kind: 'invalid' };

    return { kind: 'valid', value: num };
  }

  function formatNumericForBlur(val, spec) {
    if (!isNum(val)) return '';
    const decimals = spec && Number.isInteger(spec.decimals) ? spec.decimals : 0;
    return val.toLocaleString('ja-JP', {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals
    });
  }

  function formatNumericForFocus(val) {
    if (!isNum(val)) return '';
    return String(val);
  }

  function readNumericSpec(el, overrides) {
    const o = overrides || {};
    const minAttr = el.getAttribute('data-min') ?? el.getAttribute('min');
    const maxAttr = el.getAttribute('data-max') ?? el.getAttribute('max');
    const decAttr = el.getAttribute('data-decimals');
    const negAttr = el.getAttribute('data-allow-negative');
    const modeAttr = el.getAttribute('data-num');

    const min = isNum(o.min) ? o.min : (minAttr !== null && minAttr !== '' && Number.isFinite(Number(minAttr)) ? Number(minAttr) : undefined);
    const max = isNum(o.max) ? o.max : (maxAttr !== null && maxAttr !== '' && Number.isFinite(Number(maxAttr)) ? Number(maxAttr) : undefined);
    const decimals = Number.isInteger(o.decimals)
      ? o.decimals
      : (decAttr !== null && decAttr !== '' && Number.isFinite(Number(decAttr)) ? Math.max(0, Number(decAttr)) : 0);
    const allowNegative = typeof o.allowNegative === 'boolean'
      ? o.allowNegative
      : (negAttr === 'true' || (isNum(min) && min < 0));
    const required = typeof o.required === 'boolean' ? o.required : (modeAttr === 'required');

    return { min, max, decimals, allowNegative, required };
  }

  function bindManagedNumericInput(el, spec, callbacks) {
    if (!el || el.dataset.numManaged === '1') return;
    el.dataset.numManaged = '1';

    const wrap = el.closest('.num-input-group');
    const clearErr = () => { if (wrap) wrap.classList.remove('has-input-error'); };
    const setErr = (flag) => { if (wrap) wrap.classList.toggle('has-input-error', flag); };

    el.addEventListener('focus', () => {
      clearErr();
      const cur = callbacks.getValue();
      if (isNum(cur) && el.value.includes(',')) {
        const prev = el.value;
        let caret = typeof el.selectionStart === 'number' ? el.selectionStart : prev.length;
        let rawPos = 0;
        for (let i = 0; i < Math.min(caret, prev.length); i++) {
          if (prev[i] !== ',') rawPos++;
        }
        const plain = formatNumericForFocus(cur);
        el.value = plain;
        if (typeof el.setSelectionRange === 'function') {
          const clampedPos = Math.min(rawPos, plain.length);
          el.setSelectionRange(clampedPos, clampedPos);
        }
      }
    });

    el.addEventListener('input', () => {
      const parsed = parseNumericString(el.value, spec);
      if (parsed.kind === 'empty') {
        setErr(false);
        callbacks.onEmpty('input');
      } else if (parsed.kind === 'valid') {
        setErr(false);
        callbacks.setValue(parsed.value, 'input');
      } else if (parsed.kind === 'intermediate') {
        setErr(false);
      } else {
        setErr(true);
      }
    });

    el.addEventListener('blur', () => {
      setErr(false);
      const parsed = parseNumericString(el.value, spec);
      if (parsed.kind === 'empty') {
        callbacks.onEmpty('blur');
        el.value = formatNumericForBlur(callbacks.getValue(), spec);
      } else if (parsed.kind === 'valid') {
        callbacks.setValue(parsed.value, 'blur');
        el.value = formatNumericForBlur(callbacks.getValue(), spec);
      } else {
        // 不正入力や未完了文字列は0へ強制変換せず、直前の有効値を復元する
        el.value = formatNumericForBlur(callbacks.getValue(), spec);
      }
    });
  }

  window.VexonNumeric = {
    normalizeNumericRaw,
    parseNumericString,
    formatNumericForBlur,
    formatNumericForFocus
  };

  function badgeHtml(basisType) {
    if (!basisType) return '';
    return `<span class="badge badge-${escapeHtml(basisType)}">${escapeHtml(basisType)}</span>`;
  }

  // ---------------------------------------------------------
  // 設定の保存・復元・旧バージョンからの安全な移行
  // ---------------------------------------------------------
  function sanitizeOverrides(rawOverrides) {
    if (!rawOverrides || typeof rawOverrides !== 'object') return {};
    const next = {};
    for (const [k, v] of Object.entries(rawOverrides)) {
      if (k === 'inquiryConversionRate') continue; // 旧一律20%仮説はチャネル別パラメータへ分離
      if (v && typeof v === 'object') {
        next[k] = { ...v };
      }
    }
    return next;
  }

  function loadStateFromStorage() {
    try {
      const rawV4 = localStorage.getItem(STORAGE_KEY);
      if (rawV4) {
        const parsed = JSON.parse(rawV4);
        if (parsed && parsed.version === 4 && typeof parsed.inputs === 'object' && parsed.inputs !== null) {
          const defaults = Engine.getDefaultInputs();
          const mergedInputs = { ...defaults };
          for (const k of Object.keys(defaults)) {
            if (Object.prototype.hasOwnProperty.call(parsed.inputs, k)) {
              mergedInputs[k] = parsed.inputs[k];
            }
          }
          if (!Array.isArray(mergedInputs.channels)) {
            mergedInputs.channels = defaults.channels;
          }
          state.inputs = mergedInputs;

          if (parsed.costSettings && typeof parsed.costSettings === 'object') {
            for (const ck of [
              'initialInvestment',
              'monthlyFixedCost',
              'monthlyVariableCost',
              'monthlyMarketingCost',
              'includeAdBudgetInCost',
              'targetPaybackMonths',
              'targetAnnualRevenue'
            ]) {
              if (Object.prototype.hasOwnProperty.call(parsed.costSettings, ck)) {
                state.inputs[ck] = parsed.costSettings[ck];
              }
            }
          }

          state.manualOverrides = sanitizeOverrides(parsed.manualOverrides);
          if (parsed.ui && typeof parsed.ui === 'object') {
            state.ui = { ...state.ui, ...parsed.ui };
          }
          return;
        }
      }

      // 旧 v3 データからの安全移行（emailListCountを適合ユニーク顧客数・月間接触数へ自動コピーしない）
      const rawV3 = localStorage.getItem(PREV_V3_STORAGE_KEY);
      if (rawV3) {
        const parsed = JSON.parse(rawV3);
        if (parsed && parsed.version === 3 && typeof parsed.inputs === 'object' && parsed.inputs !== null) {
          const defaults = Engine.getDefaultInputs();
          const mergedInputs = { ...defaults };
          for (const k of Object.keys(defaults)) {
            if (Object.prototype.hasOwnProperty.call(parsed.inputs, k)) {
              mergedInputs[k] = parsed.inputs[k];
            }
          }
          if (!Array.isArray(mergedInputs.channels)) {
            mergedInputs.channels = defaults.channels;
          }
          // 新規項目は未入力/不明のまま維持し、旧総リスト数を別定義項目へ自動コピーしない
          mergedInputs.emailFitUniqueCustomers = null;
          mergedInputs.emailMonthlyContactCount = null;
          mergedInputs.emailMonthlyNewAdditions = null;
          mergedInputs.emailRelationship = 'unknown';
          state.inputs = mergedInputs;

          if (parsed.costSettings && typeof parsed.costSettings === 'object') {
            for (const ck of [
              'initialInvestment',
              'monthlyFixedCost',
              'monthlyVariableCost',
              'monthlyMarketingCost',
              'includeAdBudgetInCost',
              'targetPaybackMonths',
              'targetAnnualRevenue'
            ]) {
              if (Object.prototype.hasOwnProperty.call(parsed.costSettings, ck)) {
                state.inputs[ck] = parsed.costSettings[ck];
              }
            }
          }

          state.manualOverrides = sanitizeOverrides(parsed.manualOverrides);
          if (parsed.ui && typeof parsed.ui === 'object') {
            state.ui = { ...state.ui, ...parsed.ui };
          }
          return;
        }
      }

      // 旧 v2 データが存在する場合：旧初期データは復元せず、利用者による変更内容のみ引き継ぐ
      const rawV2 = localStorage.getItem(PREV_V2_STORAGE_KEY);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        if (parsed && parsed.version === 2 && typeof parsed.inputs === 'object' && parsed.inputs !== null) {
          const inp = parsed.inputs;
          const nameH = fnv1aHash(String(inp.serviceName || '').trim());
          const mktH = fnv1aHash(String(inp.totalMarketSize ?? ''));
          const comboH = fnv1aHash([
            inp.monthlyPrice,
            inp.totalMarketSize,
            inp.targetMarketSize,
            inp.existingCustomers,
            inp.fitExistingCustomers,
            inp.salesLeadListSize,
            inp.preInquiries,
            inp.purchaseIntentCount,
            inp.pilotCount,
            inp.monthlySalesCalls,
            inp.monthlyWebVisits,
            inp.monthlyFreeTrials
          ].join('|'));

          const defaults = Engine.getDefaultInputs();
          const isLegacySampleNumbers = (comboH === LEGACY_SAMPLE_COMBO_HASH);
          const mergedInputs = { ...defaults };

          for (const k of Object.keys(defaults)) {
            if (!Object.prototype.hasOwnProperty.call(inp, k)) continue;
            if (isLegacySampleNumbers) {
              if (!LEGACY_V2_FIELD_HASHES.has(fnv1aHash(k + '=' + JSON.stringify(inp[k])))) {
                mergedInputs[k] = inp[k];
              }
            } else {
              mergedInputs[k] = inp[k];
            }
          }

          if (!Array.isArray(mergedInputs.channels)) {
            mergedInputs.channels = defaults.channels;
          }
          if (!isLegacySampleNumbers && nameH === LEGACY_SAMPLE_NAME_HASH) {
            mergedInputs.serviceName = '';
            if (mktH === LEGACY_SAMPLE_MARKET_HASH) {
              mergedInputs.totalMarketSize = null;
            }
          }
          state.inputs = mergedInputs;

          if (parsed.costSettings && typeof parsed.costSettings === 'object') {
            for (const ck of [
              'initialInvestment',
              'monthlyFixedCost',
              'monthlyVariableCost',
              'monthlyMarketingCost',
              'includeAdBudgetInCost',
              'targetPaybackMonths',
              'targetAnnualRevenue'
            ]) {
              if (!Object.prototype.hasOwnProperty.call(parsed.costSettings, ck)) continue;
              if (isLegacySampleNumbers && LEGACY_V2_FIELD_HASHES.has(fnv1aHash(ck + '=' + JSON.stringify(parsed.costSettings[ck])))) {
                continue;
              }
              state.inputs[ck] = parsed.costSettings[ck];
            }
          }
          if (parsed.manualOverrides && typeof parsed.manualOverrides === 'object') {
            state.manualOverrides = sanitizeOverrides(parsed.manualOverrides);
          }
          if (parsed.ui && typeof parsed.ui === 'object') {
            state.ui = { ...state.ui, ...parsed.ui };
          }
          return;
        }
      }

      // 旧 v1 データが存在する場合：旧初期値そのままは復元せず、利用者変更分のみ引き継ぐ
      const rawV1 = localStorage.getItem(LEGACY_V1_STORAGE_KEY);
      if (rawV1) {
        const old = JSON.parse(rawV1);
        if (old && typeof old === 'object') {
          const isUnmodifiedV1Default =
            !old.name &&
            String(old.price) === '6000' &&
            String(old.initial) === '0' &&
            String(old.market) === '20000';
          if (!isUnmodifiedV1Default) {
            const defaults = Engine.getDefaultInputs();
            if (typeof old.name === 'string' && old.name.trim() !== '') {
              defaults.serviceName = old.name.trim();
            }
            if (typeof old.start === 'string' && /^\d{4}-\d{2}$/.test(old.start)) {
              defaults.startMonth = old.start;
            }
            if (old.price !== undefined && Number.isFinite(Number(old.price)) && Number(old.price) >= 0) {
              defaults.monthlyPrice = Number(old.price);
            }
            if (old.initial !== undefined && Number.isFinite(Number(old.initial)) && Number(old.initial) >= 0) {
              defaults.initialContracts = Number(old.initial);
            }
            if (old.market !== undefined && old.market !== null && String(old.market).trim() !== '' && Number.isFinite(Number(old.market)) && Number(old.market) >= 0) {
              defaults.totalMarketSize = Number(old.market);
            }
            state.inputs = defaults;
          }
        }
      }
    } catch (_) {
      state.inputs = Engine.getDefaultInputs();
      state.manualOverrides = {};
    }
  }

  function saveStateToStorage(result) {
    if (isHashSharedSession) return;
    try {
      const autoEstimated = {};
      if (result && result.proposalBundle && result.proposalBundle.proposals) {
        for (const [k, prop] of Object.entries(result.proposalBundle.proposals)) {
          autoEstimated[k] = { ...prop.values, basisType: prop.basisType };
        }
      }
      const payload = {
        version: 4,
        savedAt: new Date().toISOString(),
        inputs: state.inputs,
        autoEstimatedConditions: autoEstimated,
        manualOverrides: state.manualOverrides,
        costSettings: {
          initialInvestment: state.inputs.initialInvestment,
          monthlyFixedCost: state.inputs.monthlyFixedCost,
          monthlyVariableCost: state.inputs.monthlyVariableCost,
          monthlyMarketingCost: state.inputs.monthlyMarketingCost,
          includeAdBudgetInCost: state.inputs.includeAdBudgetInCost,
          targetPaybackMonths: state.inputs.targetPaybackMonths,
          targetAnnualRevenue: state.inputs.targetAnnualRevenue
        },
        ui: state.ui
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // ストレージ制限時は無視
    }
  }

  // ---------------------------------------------------------
  // トースト通知 & 共有URLエンコード/デコード（ハッシュ完結・外部送信なし）
  // ---------------------------------------------------------
  function showToast(message, iconName = 'check_circle') {
    const el = $('app-toast');
    if (!el) return;
    el.innerHTML = `${iconSvg(iconName, 'icon-xs')} <span>${escapeHtml(message)}</span>`;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      toastTimer = null;
    }, 2800);
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(b64u) {
    const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
    const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function transformStreamBytes(bytes, StreamCtor) {
    const stream = new StreamCtor('deflate-raw');
    const writer = stream.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  function buildSharePayload() {
    const defaults = Engine.getDefaultInputs();
    const diffInputs = { startMonth: state.inputs.startMonth };

    for (const k of Object.keys(defaults)) {
      if (k === 'startMonth') continue;
      const cur = state.inputs[k];
      const def = defaults[k];
      if (Array.isArray(def)) {
        const curArr = Array.isArray(cur) ? cur : [];
        if (curArr.length !== def.length || curArr.some((v, idx) => v !== def[idx])) {
          diffInputs[k] = [...curArr];
        }
      } else if (cur !== def) {
        diffInputs[k] = cur;
      }
    }

    const cleanOverrides = sanitizeOverrides(state.manualOverrides);
    const payload = {
      v: 4,
      i: diffInputs,
      u: {
        chartMetric: state.ui.chartMetric,
        annualTab: state.ui.annualTab,
        monthlyTab: state.ui.monthlyTab,
        conditionsOpen: !!state.ui.conditionsOpen
      }
    };
    if (Object.keys(cleanOverrides).length > 0) {
      payload.o = cleanOverrides;
    }
    return payload;
  }

  async function encodeSharePayload(payload) {
    const rawBytes = new TextEncoder().encode(JSON.stringify(payload));
    if (typeof CompressionStream === 'function') {
      try {
        const compressed = await transformStreamBytes(rawBytes, CompressionStream);
        return 'z1.' + bytesToBase64Url(compressed);
      } catch (_) {
        // 非対応環境・失敗時は非圧縮フォーマットへフォールバック
      }
    }
    return 'u1.' + bytesToBase64Url(rawBytes);
  }

  async function decodeShareHash(hashStr) {
    try {
      if (typeof hashStr !== 'string' || !hashStr.startsWith(SHARE_HASH_PREFIX)) return null;
      const token = hashStr.slice(SHARE_HASH_PREFIX.length).trim();
      if (!token) return null;

      let jsonText = '';
      if (token.startsWith('z1.')) {
        if (typeof DecompressionStream !== 'function') return null;
        const compressedBytes = base64UrlToBytes(token.slice(3));
        const rawBytes = await transformStreamBytes(compressedBytes, DecompressionStream);
        jsonText = new TextDecoder().decode(rawBytes);
      } else if (token.startsWith('u1.')) {
        const rawBytes = base64UrlToBytes(token.slice(3));
        jsonText = new TextDecoder().decode(rawBytes);
      } else {
        return null;
      }

      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || parsed.v !== 4) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function applyDecodedSharePayload(parsed) {
    const defaults = Engine.getDefaultInputs();
    const mergedInputs = { ...defaults };
    const srcInputs = parsed.i && typeof parsed.i === 'object' ? parsed.i : {};

    for (const k of Object.keys(defaults)) {
      if (!Object.prototype.hasOwnProperty.call(srcInputs, k)) continue;
      const val = srcInputs[k];
      const def = defaults[k];

      if (k === 'channels') {
        if (Array.isArray(val)) {
          mergedInputs.channels = Array.from(new Set(val.filter((c) => typeof c === 'string' && VALID_CHANNEL_SET.has(c))));
        }
      } else if (k === 'startMonth') {
        if (typeof val === 'string' && /^\d{4}-\d{2}$/.test(val)) {
          mergedInputs.startMonth = val;
        }
      } else if (typeof def === 'boolean') {
        if (typeof val === 'boolean') mergedInputs[k] = val;
      } else if (def === null || typeof def === 'number') {
        if ((val === null && def === null) || (typeof val === 'number' && Number.isFinite(val))) {
          mergedInputs[k] = val;
        }
      } else if (typeof def === 'string') {
        if (typeof val === 'string') {
          mergedInputs[k] = k === 'serviceName' ? val.slice(0, 100) : val;
        }
      }
    }

    const sanitizedOv = sanitizeOverrides(parsed.o);
    const validOverrides = {};
    for (const [pKey, scMap] of Object.entries(sanitizedOv)) {
      const cleanMap = {};
      for (const sc of Engine.SCENARIO_KEYS) {
        if (typeof scMap[sc] === 'number' && Number.isFinite(scMap[sc])) {
          cleanMap[sc] = scMap[sc];
        }
      }
      if (Object.keys(cleanMap).length > 0) {
        validOverrides[pKey] = cleanMap;
      }
    }

    const nextUi = { chartMetric: 'mrr', annualTab: 'all', monthlyTab: 'standard', conditionsOpen: false };
    if (parsed.u && typeof parsed.u === 'object') {
      if (['mrr', 'arr', 'active', 'new', 'profit'].includes(parsed.u.chartMetric)) {
        nextUi.chartMetric = parsed.u.chartMetric;
      }
      if (['all', 'conservative', 'standard', 'aggressive'].includes(parsed.u.annualTab)) {
        nextUi.annualTab = parsed.u.annualTab;
      }
      if (['conservative', 'standard', 'aggressive'].includes(parsed.u.monthlyTab)) {
        nextUi.monthlyTab = parsed.u.monthlyTab;
      }
      if (typeof parsed.u.conditionsOpen === 'boolean') {
        nextUi.conditionsOpen = parsed.u.conditionsOpen;
      }
    }

    state.inputs = mergedInputs;
    state.manualOverrides = validOverrides;
    state.ui = nextUi;
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // 権限や非セキュアコンテキスト時はテキストエリア経由フォールバックへ
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  // ---------------------------------------------------------
  // フォーム同期・条件付きチャネル項目・動的優先度表示
  // ---------------------------------------------------------
  function syncFormFromState() {
    document.querySelectorAll('[data-field]').forEach((el) => {
      const key = el.getAttribute('data-field');
      const val = state.inputs[key];
      if (el.tagName === 'SELECT') {
        const strVal = val === null || val === undefined ? '' : String(val);
        const opts = Array.from(el.options);
        if (opts.some((o) => o.value === strVal)) {
          el.value = strVal;
        } else if (opts.some((o) => o.value === 'unknown')) {
          el.value = 'unknown';
        } else if (opts.length > 0) {
          el.value = opts[0].value;
        }
      } else if (el.getAttribute('data-num') === 'optional' || el.getAttribute('data-num') === 'required') {
        if (document.activeElement !== el) {
          const spec = readNumericSpec(el);
          const effectiveVal = el.getAttribute('data-num') === 'required' && !isNum(val) ? 0 : val;
          el.value = formatNumericForBlur(effectiveVal, spec);
        }
      } else {
        el.value = val ?? '';
      }
    });

    syncFreeTrialSelectState();
    syncActivityTrendState();

    const channels = Array.isArray(state.inputs.channels) ? state.inputs.channels : [];
    document.querySelectorAll('#channel-chips input[type="checkbox"]').forEach((cb) => {
      cb.checked = channels.includes(cb.value);
      cb.closest('.channel-chip').classList.toggle('checked', cb.checked);
    });

    const incCb = $('inp-includeAdBudgetInCost');
    if (incCb) incCb.checked = state.inputs.includeAdBudgetInCost !== false;

    renderChannelConditionalFields();
    updateDynamicFieldStates();
  }

  function syncFreeTrialSelectState() {
    const hasTrial = state.inputs.hasFreeTrial;
    const periodEl = $('inp-freeTrialPeriod');
    const cardWrap = $('wrap-freeTrialCardRequired');
    const cardEl = $('inp-freeTrialCardRequired');

    if (periodEl) {
      if (hasTrial === 'no') {
        periodEl.value = 'none';
        periodEl.disabled = true;
        state.inputs.freeTrialPeriod = 'none';
      } else {
        periodEl.disabled = false;
        if (hasTrial === 'yes' && state.inputs.freeTrialPeriod === 'none') {
          state.inputs.freeTrialPeriod = '1m';
          periodEl.value = '1m';
        }
      }
    }

    if (cardWrap) {
      cardWrap.hidden = hasTrial !== 'yes';
    }
    if (cardEl) {
      cardEl.disabled = hasTrial !== 'yes';
      cardEl.value = state.inputs.freeTrialCardRequired || 'unknown';
    }
  }

  function syncActivityTrendState() {
    const trend = state.inputs.activityTrend;
    const show = trend === 'expand' || trend === 'shrink';
    const wrap = $('wrap-customActivityGrowthRate');
    if (wrap) {
      wrap.hidden = !show;
      const inp = wrap.querySelector('input');
      if (inp) {
        inp.disabled = !show;
      }
    }
  }

  function renderChannelConditionalFields() {
    const container = $('channel-conditional-fields');
    if (!container) return;
    const ch = Array.isArray(state.inputs.channels) ? state.inputs.channels : [];
    if (ch.length === 0) {
      container.innerHTML = '';
      return;
    }

    const blocks = [];

    if (ch.includes('existing_upsell')) {
      const fit = state.inputs.fitExistingCustomers;
      const tot = state.inputs.existingCustomers;
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>既存顧客への追加販売</h4>
          <span class="field-hint">下欄の「対象適合顧客数」（現在: ${isNum(fit) ? fmtInt(fit) + '件' : isNum(tot) ? '取引顧客 ' + fmtInt(tot) + '件から推定' : '未入力'}）を対象とします。事前引合に計上済みの顧客は除いて入力してください。</span>
        </div>
      `);
    }

    if (ch.includes('direct_sales')) {
      const approachVal = state.inputs.directSalesApproachType || 'cold_prospect';
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>電話・訪問営業の活動量 <span class="field-hint" id="direct-priority-note"></span></h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">
                <span>営業アプローチの基準単位</span>
                <span class="info-tip" tabindex="0" title="架電コール数ベース（Belkins 2026: 約0.27%/コール）と、ユニーク営業先企業数・既接点提案では商談化率の分母が大きく異なります。">
                  <svg class="icon icon-xs" aria-hidden="true"><use href="#ic-help_outline"/></svg>
                </span>
              </span>
              <select data-cond-select="directSalesApproachType">
                <option value="cold_prospect"${approachVal === 'cold_prospect' ? ' selected' : ''}>新規ユニーク営業先数ベース（複数回接触平均）</option>
                <option value="cold_dial"${approachVal === 'cold_dial' ? ' selected' : ''}>新規架電コール数ベース（総架電数）</option>
                <option value="warm_contact"${approachVal === 'warm_contact' ? ' selected' : ''}>既接点・紹介・既存取引先への個別提案</option>
              </select>
            </label>
            <label class="field" id="wrap-monthlySalesCalls">
              <span class="field-label">
                <span>月間営業可能件数</span>
                <span class="field-priority-tag" id="tag-monthlySalesCalls"></span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlySalesCalls" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.monthlySalesCalls, { decimals: 0 })}">
                <span class="num-unit">件/月</span>
              </div>
            </label>
            <label class="field" id="wrap-salesReps">
              <span class="field-label">
                <span>営業担当者数</span>
                <span class="field-superseded-tag" id="tag-salesReps"></span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="decimal" autocomplete="off" spellcheck="false"
                  data-cond-field="salesReps" data-min="0" data-decimals="1" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.salesReps, { decimals: 1 })}">
                <span class="num-unit">名</span>
              </div>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('seo_web')) {
      const webInqType = state.inputs.webInquiryType || 'mixed';
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>SEO・Webサイトの集客指標 <span class="field-hint">（分かる項目のみ入力）</span></h4>
          <div class="field-grid">
            <label class="field" id="wrap-monthlyFreeTrials">
              <span class="field-label">
                <span>月間無料体験登録数</span>
                <span class="field-priority-tag" id="tag-monthlyFreeTrials"></span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlyFreeTrials" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.monthlyFreeTrials, { decimals: 0 })}">
                <span class="num-unit">件/月</span>
              </div>
            </label>
            <label class="field" id="wrap-monthlyWebInquiries">
              <span class="field-label">
                <span>月間Web問い合わせ数</span>
                <span class="field-priority-tag" id="tag-monthlyWebInquiries"></span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlyWebInquiries" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.monthlyWebInquiries, { decimals: 0 })}">
                <span class="num-unit">件/月</span>
              </div>
            </label>
            <label class="field" id="wrap-webInquiryType">
              <span class="field-label">
                <span>Web問い合わせの主な内容</span>
                <span class="field-priority-tag" id="tag-webInquiryType"></span>
              </span>
              <select data-cond-select="webInquiryType">
                <option value="mixed"${webInqType === 'mixed' ? ' selected' : ''}>一般問い合わせ・資料請求混在</option>
                <option value="content_download"${webInqType === 'content_download' ? ' selected' : ''}>資料ダウンロード・初期リード中心</option>
                <option value="contact_demo"${webInqType === 'contact_demo' ? ' selected' : ''}>導入相談・見積・デモ依頼中心</option>
              </select>
            </label>
            <label class="field" id="wrap-monthlyWebVisits">
              <span class="field-label">
                <span>月間Webサイト訪問数</span>
                <span class="field-priority-tag" id="tag-monthlyWebVisits"></span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlyWebVisits" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.monthlyWebVisits, { decimals: 0 })}">
                <span class="num-unit">UU/月</span>
              </div>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('web_ads')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>Web広告 <span class="field-hint" id="ad-link-badge"></span></h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">月間広告予算</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlyAdBudget" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.monthlyAdBudget, { decimals: 0 })}">
                <span class="num-unit">円/月</span>
              </div>
            </label>
            <label class="field">
              <span class="field-label">
                <span>想定リード獲得単価（CPL）</span>
                <span class="info-tip" tabindex="0" title="未入力時はLocaliQ/WordStream 2026の米国検索広告平均を参考設定します。国内媒体・SNS等の実測がある場合は入力してください。">
                  <svg class="icon icon-xs" aria-hidden="true"><use href="#ic-help_outline"/></svg>
                </span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="monthlyAdCpl" data-min="0" data-max="500000" data-decimals="0" placeholder="未入力（統計参考）"
                  value="${formatNumericForBlur(state.inputs.monthlyAdCpl, { decimals: 0 })}">
                <span class="num-unit">円/件</span>
              </div>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('email')) {
      const emailRel = state.inputs.emailRelationship || 'unknown';
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>メール・メルマガ <span class="field-hint">（保有リストのストック消化 ＋ 新規追加フロー）</span></h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">配信先との関係性</span>
              <select data-cond-select="emailRelationship">
                <option value="unknown"${emailRel === 'unknown' ? ' selected' : ''}>不明</option>
                <option value="existing"${emailRel === 'existing' ? ' selected' : ''}>既存取引関係あり</option>
                <option value="opt_in"${emailRel === 'opt_in' ? ' selected' : ''}>既接点あり（メルマガ登録・資料DL等）</option>
                <option value="cold"${emailRel === 'cold' ? ' selected' : ''}>未接点のリスト等（新規開拓メール）</option>
              </select>
            </label>
            <label class="field" id="wrap-emailFitUniqueCustomers">
              <span class="field-label">
                <span>販売対象に適合するユニーク顧客数</span>
                <span class="info-tip" tabindex="0" title="メールアドレス総数ではなく契約単位のユニーク数です。未入力の場合、保有配信総数だけでは通常試算に自動算入されません（暫定仮説採用時は50%仮定可）。">
                  <svg class="icon icon-xs" aria-hidden="true"><use href="#ic-help_outline"/></svg>
                </span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="emailFitUniqueCustomers" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.emailFitUniqueCustomers, { decimals: 0 })}">
                <span class="num-unit">件</span>
              </div>
            </label>
            <label class="field">
              <span class="field-label">保有メール配信可能総数（参考・上限）</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="emailListCount" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.emailListCount, { decimals: 0 })}">
                <span class="num-unit">件</span>
              </div>
            </label>
            <label class="field">
              <span class="field-label">
                <span>月間メール接触顧客数</span>
                <span class="info-tip" tabindex="0" title="1か月あたりに新規接触・案内するユニーク顧客数上限です。保有プールを毎月丸ごとではなくこの件数ペースで順次消化します。">
                  <svg class="icon icon-xs" aria-hidden="true"><use href="#ic-help_outline"/></svg>
                </span>
              </span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="emailMonthlyContactCount" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.emailMonthlyContactCount, { decimals: 0 })}">
                <span class="num-unit">件/月</span>
              </div>
            </label>
            <label class="field">
              <span class="field-label">月間新規配信先追加数</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="emailMonthlyNewAdditions" data-min="0" data-decimals="0" placeholder="未入力（0件扱い）"
                  value="${formatNumericForBlur(state.inputs.emailMonthlyNewAdditions, { decimals: 0 })}">
                <span class="num-unit">件/月</span>
              </div>
            </label>
          </div>
          <span class="field-hint" id="email-stock-status-note"></span>
        </div>
      `);
    }

    if (ch.includes('seminar')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>セミナー・展示会</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">年間開催・出展回数</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="annualSeminars" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.annualSeminars, { decimals: 0 })}">
                <span class="num-unit">回/年</span>
              </div>
            </label>
            <label class="field">
              <span class="field-label">1回あたり見込リード数</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="seminarLeadsPerEvent" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.seminarLeadsPerEvent, { decimals: 0 })}">
                <span class="num-unit">件/回</span>
              </div>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('partner')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>販売代理店</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">稼働予定の販売代理店数</span>
              <div class="num-input-group">
                <input type="text" class="num-input" inputmode="numeric" autocomplete="off" spellcheck="false"
                  data-cond-field="partnerCount" data-min="0" data-decimals="0" placeholder="未入力"
                  value="${formatNumericForBlur(state.inputs.partnerCount, { decimals: 0 })}">
                <span class="num-unit">社</span>
              </div>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('referral')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>顧客紹介・口コミ</h4>
          <span class="field-hint">追加の入力項目はありません（推定条件の紹介発生率から試算・手動調整可）。</span>
        </div>
      `);
    }

    container.innerHTML = blocks.join('');

    container.querySelectorAll('[data-cond-field]').forEach((inp) => {
      const key = inp.getAttribute('data-cond-field');
      const spec = readNumericSpec(inp);
      bindManagedNumericInput(inp, spec, {
        getValue: () => state.inputs[key],
        setValue: (num) => {
          state.inputs[key] = num;
          updateDynamicFieldStates();
          recalculateAndRender({ preserveCondInputs: false });
        },
        onEmpty: () => {
          state.inputs[key] = null;
          updateDynamicFieldStates();
          recalculateAndRender({ preserveCondInputs: false });
        }
      });
    });

    container.querySelectorAll('[data-cond-select]').forEach((sel) => {
      const key = sel.getAttribute('data-cond-select');
      const handler = () => {
        state.inputs[key] = sel.value;
        updateDynamicFieldStates();
        recalculateAndRender({ preserveCondInputs: false });
      };
      sel.addEventListener('change', handler);
    });

    updateDynamicFieldStates();
  }

  /**
   * 選択チャネルや入力状態に応じた動的ハイライト・優先順位表示（DOM再生成なし）
   */
  function updateDynamicFieldStates() {
    const inp = state.inputs;
    const ch = Array.isArray(inp.channels) ? inp.channels : [];

    const priceWrap = $('wrap-monthlyPrice');
    if (priceWrap) {
      priceWrap.classList.toggle('is-required-empty', !isNum(inp.monthlyPrice));
    }

    const freePeriodWrap = $('wrap-freeTrialPeriod');
    if (freePeriodWrap) {
      freePeriodWrap.classList.toggle('is-superseded', inp.hasFreeTrial === 'no');
    }

    const fitWrap = $('wrap-fitExistingCustomers');
    const exWrap = $('wrap-existingCustomers');
    const hasUpsell = ch.includes('existing_upsell');
    if (fitWrap) fitWrap.classList.toggle('is-channel-linked', hasUpsell);
    if (exWrap) exWrap.classList.toggle('is-channel-linked', hasUpsell && !isNum(inp.fitExistingCustomers));

    const leadListWrap = $('wrap-salesLeadListSize');
    if (leadListWrap) leadListWrap.classList.toggle('is-channel-linked', ch.includes('direct_sales'));

    // 直接営業の優先表示
    const callsWrap = $('wrap-monthlySalesCalls');
    const repsWrap = $('wrap-salesReps');
    const tagCalls = $('tag-monthlySalesCalls');
    const tagReps = $('tag-salesReps');
    if (callsWrap && repsWrap) {
      const hasCalls = isNum(inp.monthlySalesCalls);
      repsWrap.classList.toggle('is-superseded', hasCalls);
      if (tagCalls) tagCalls.textContent = hasCalls ? '優先適用中' : '';
      if (tagReps) tagReps.textContent = hasCalls ? '営業件数を優先中' : '';
    }

    // SEO・Webの優先表示
    const wTrial = $('wrap-monthlyFreeTrials');
    const wInq = $('wrap-monthlyWebInquiries');
    const wInqType = $('wrap-webInquiryType');
    const wVisit = $('wrap-monthlyWebVisits');
    const tTrial = $('tag-monthlyFreeTrials');
    const tInq = $('tag-monthlyWebInquiries');
    const tInqType = $('tag-webInquiryType');
    const tVisit = $('tag-monthlyWebVisits');
    if (wTrial && wInq && wVisit) {
      const hasTrial = isNum(inp.monthlyFreeTrials);
      const hasInq = isNum(inp.monthlyWebInquiries);
      const hasVisit = isNum(inp.monthlyWebVisits);

      wInq.classList.toggle('is-superseded', hasTrial);
      if (wInqType) wInqType.classList.toggle('is-superseded', hasTrial);
      wVisit.classList.toggle('is-superseded', hasTrial || hasInq);

      if (tTrial) tTrial.textContent = hasTrial ? '優先適用中' : '';
      if (tInq) tInq.textContent = hasTrial ? '補完不要' : (hasInq ? '優先適用中' : '');
      if (tInqType) tInqType.textContent = hasTrial ? '補完不要' : '';
      if (tVisit) tVisit.textContent = (hasTrial || hasInq) ? '補完不要' : (hasVisit ? '適用中' : '');
    }

    // メール・適合顧客・接触計画・重複・市場上限状態の補足表示（入力フォーカス維持のためDOM再構築せずテキストのみ更新）
    const emailFitWrap = $('wrap-emailFitUniqueCustomers');
    if (emailFitWrap) {
      const needsFit = ch.includes('email') &&
        !isNum(inp.emailFitUniqueCustomers) &&
        !(isNum(inp.emailMonthlyNewAdditions) && inp.emailMonthlyNewAdditions > 0) &&
        !inp.adoptProvisionalFallback &&
        inp.emailMonthlyContactCount !== 0 &&
        inp.emailListCount !== 0;
      emailFitWrap.classList.toggle('is-required-empty', needsFit);
    }
    const emailNoteEl = $('email-stock-status-note');
    if (emailNoteEl) {
      const hasTotalM = isNum(inp.totalMarketSize) && inp.totalMarketSize >= 0;
      const hasTargetM = isNum(inp.targetMarketSize) && inp.targetMarketSize >= 0;
      const mktCeil = hasTotalM && hasTargetM
        ? Math.min(inp.totalMarketSize, inp.targetMarketSize)
        : (hasTargetM ? inp.targetMarketSize : (hasTotalM ? inp.totalMarketSize : Infinity));
      const notes = [];
      const hasFitOrProv = (isNum(inp.emailFitUniqueCustomers) && inp.emailFitUniqueCustomers > 0) ||
        (inp.adoptProvisionalFallback && isNum(inp.emailListCount) && inp.emailListCount > 0);
      if (!isNum(inp.emailFitUniqueCustomers) && isNum(inp.emailListCount) && inp.emailListCount > 0) {
        if (inp.adoptProvisionalFallback) {
          notes.push('適合ユニーク顧客数未入力のため、暫定仮説（配信総数の50%・市場上限内）を明示採用して試算中');
        } else {
          notes.push('※「販売対象に適合するユニーク顧客数」が未入力のため、保有配信総数からの獲得は通常試算へ未算入（0件）です。適合数を入力するか暫定仮説で試算してください');
        }
      }
      if (hasFitOrProv && !isNum(inp.emailMonthlyContactCount)) {
        notes.push('月間接触数が未入力のため初期適合リストを3か月で順次接触する暫定仮説で試算中（確定計画ではありません）');
      }
      if (mktCeil < Infinity && (
        (isNum(inp.emailFitUniqueCustomers) && inp.emailFitUniqueCustomers > mktCeil) ||
        (inp.adoptProvisionalFallback && isNum(inp.emailListCount) && inp.emailListCount > mktCeil)
      )) {
        notes.push(`販売対象市場上限（${fmtInt(mktCeil)}件）でユニーク顧客プールを上限制御中`);
      }
      if (ch.includes('existing_upsell') && inp.emailRelationship === 'existing') {
        if (isNum(inp.existingCustomers) && isNum(inp.fitExistingCustomers) && isNum(inp.emailFitUniqueCustomers) &&
          (inp.fitExistingCustomers + inp.emailFitUniqueCustomers > inp.existingCustomers)) {
          notes.push('※適合既存顧客数とメール適合ユニーク数の合計が既存取引顧客総数を超えています（累計上限は既存取引顧客総数で制御）');
        } else {
          notes.push('「既存顧客への追加販売」の対象顧客と重複しないよう入力してください（同月並走時は重複接触12%控除を適用）');
        }
      }
      emailNoteEl.textContent = notes.join(' ／ ');
    }

    // Web広告と採算分析の連携状態
    const adBadge = $('ad-link-badge');
    if (adBadge) {
      if (isNum(inp.monthlyAdBudget)) {
        adBadge.textContent = inp.includeAdBudgetInCost !== false
          ? '（月次費用に算入）'
          : '（費用算入オフ）';
      } else {
        adBadge.textContent = '';
      }
    }
  }

  function updateCategorySummaryPills(result) {
    const inp = state.inputs;
    const metaA = $('meta-cat-a');
    if (metaA) {
      if (isNum(inp.monthlyPrice)) {
        metaA.className = 'group-status is-ok';
        metaA.innerHTML = `${iconSvg('check_circle', 'icon-xs')} 月額 ${fmtInt(inp.monthlyPrice)}円（${escapeHtml(inp.startMonth || '')}開始）`;
      } else {
        metaA.className = 'group-status is-missing';
        metaA.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} 月額利用料金を入力`;
      }
    }

    const exInfo = result.proposalBundle.existingCustomerPool;
    $('meta-cat-c').textContent = exInfo.known
      ? `適合既存顧客 ${fmtInt(exInfo.pool)}件`
      : '未入力';

    const chCount = Array.isArray(inp.channels) ? inp.channels.length : 0;
    $('meta-cat-d').textContent = chCount > 0 ? `${chCount}チャネル選択中` : '未選択';

    // 顧客獲得条件の充足表示（月額料金の入力状態とは独立して判定する）
    const suf = result.proposalBundle.sufficiency;
    const acqSuf = suf.missingPrice
      ? Engine.proposeConditions({ ...inp, monthlyPrice: 1 }).sufficiency
      : suf;
    const acqEl = $('acq-status-chip');
    if (acqEl) {
      if (acqSuf.status === 'ready') {
        acqEl.className = 'group-status is-ok';
        acqEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} 設定済`;
      } else if (acqSuf.status === 'zero_forecast') {
        acqEl.className = 'group-status is-ok';
        acqEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} 設定済（0件）`;
      } else if (acqSuf.status === 'provisional_adopted') {
        acqEl.className = 'group-status is-missing';
        acqEl.innerHTML = `${iconSvg('warning', 'icon-xs')} 暫定仮説を使用中`;
      } else {
        acqEl.className = 'group-status is-missing';
        acqEl.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} いずれかの獲得経路を入力`;
      }
    }

    // 精度向上アコーディオン各行の入力状況（内部ロジックや補正係数は出さず簡潔に表示）
    const simKeys = [
      inp.simChurnRate, inp.simTrialConvRate, inp.simMonthlyNew, inp.simFirstYearNew,
      inp.simExistingSalesRate, inp.simExistingSalesCount, inp.simTargetCustomers,
      inp.simSalesCloseRate, inp.simSalesMonthlyWins
    ];
    const simFilledCount = simKeys.filter(isNum).length;
    const simStatusEl = $('acc-status-sim');
    if (simStatusEl) {
      if (simFilledCount > 0) {
        simStatusEl.className = 'acc-status is-filled';
        simStatusEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} ${simFilledCount}項目入力済`;
      } else {
        simStatusEl.className = 'acc-status';
        simStatusEl.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} 未設定`;
      }
    }

    const marketQualKeys = [
      inp.brandAwareness, inp.marketGrowth, inp.customerNeed,
      inp.competitionLevel, inp.priceComparison, inp.switchingNeed
    ];
    const marketFilledCount =
      (inp.customerType ? 1 : 0) +
      (inp.customerScale ? 1 : 0) +
      (isNum(inp.totalMarketSize) ? 1 : 0) +
      (isNum(inp.targetMarketSize) ? 1 : 0) +
      marketQualKeys.filter((v) => v && v !== 'unknown').length;
    const marketStatusEl = $('acc-status-market');
    if (marketStatusEl) {
      if (marketFilledCount > 0) {
        const parts = [];
        if (inp.customerType) parts.push(inp.customerType);
        if (isNum(inp.totalMarketSize)) parts.push(`総市場 ${fmtInt(inp.totalMarketSize)}件`);
        else if (isNum(inp.targetMarketSize)) parts.push(`販売対象 ${fmtInt(inp.targetMarketSize)}件`);
        marketStatusEl.className = 'acc-status is-filled';
        marketStatusEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} ${parts.length > 0 ? parts.join('・') : `${marketFilledCount}項目入力済`}`;
      } else {
        marketStatusEl.className = 'acc-status';
        marketStatusEl.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} 未設定`;
      }
    }

    const traitsList = [
      inp.usageFrequency, inp.businessDependency, inp.usageScope, inp.easeOfAdoption,
      inp.easeOfSwitchingOut, inp.dataAccumulation, inp.demandContinuity,
      inp.functionalAdvantage, inp.clarityOfEffect, inp.hasOnboardingSupport
    ];
    const traitsFilled = traitsList.filter((v) => v && v !== 'unknown').length;
    const traitsStatusEl = $('acc-status-traits');
    if (traitsStatusEl) {
      if (traitsFilled > 0) {
        traitsStatusEl.className = 'acc-status is-filled';
        traitsStatusEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} ${traitsFilled}項目入力済`;
      } else {
        traitsStatusEl.className = 'acc-status';
        traitsStatusEl.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} 未設定`;
      }
    }

    const costStatusEl = $('acc-status-cost');
    if (costStatusEl) {
      const hasTargetsOnly = !result.financials.hasCostInput && (isNum(inp.targetPaybackMonths) || isNum(inp.targetAnnualRevenue));
      if (result.financials.hasCostInput) {
        costStatusEl.className = 'acc-status is-filled';
        costStatusEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} 初期投資 ${fmtInt(result.financials.costBreakdown.initialInvestment)}円 / 月次費用 ${fmtInt(result.financials.costBreakdown.monthlyFixedPlusMkt)}円`;
      } else if (hasTargetsOnly) {
        costStatusEl.className = 'acc-status is-filled';
        costStatusEl.innerHTML = `${iconSvg('check_circle', 'icon-xs')} 目標設定済`;
      } else {
        costStatusEl.className = 'acc-status';
        costStatusEl.innerHTML = `${iconSvg('radio_button_unchecked', 'icon-xs')} 未設定（任意）`;
      }
    }

    const adHint = $('ad-budget-cost-hint');
    if (adHint) {
      const ad = result.financials.costBreakdown.linkedAdBudget;
      adHint.textContent = ad > 0
        ? `Web広告予算 ${fmtInt(ad)}円/月 が自動加算されます`
        : '';
    }
  }

  // ---------------------------------------------------------
  // 予測可能ステータス表示（上部スティッキーバー＋推定セクションバナー）
  // ---------------------------------------------------------
  function renderGlobalStatus(result) {
    const el = $('global-status-indicator');
    if (!el) return;

    const suf = result.proposalBundle.sufficiency;
    const props = result.proposalBundle.proposals;
    const hasSimilar = Object.values(props).some((p) => p.basisType === Engine.BASIS_TYPES.SIMILAR);
    const hasHypothesis = Object.values(props).some((p) => p.basisType === Engine.BASIS_TYPES.HYPOTHESIS);

    if (suf.status === 'insufficient_data') {
      if (suf.missingPrice && suf.missingAcquisition) {
        el.innerHTML = `
          <span class="status-pill is-danger">${iconSvg('error_outline', 'icon-xs')} 未入力項目あり</span>
          <span class="status-detail">不足：月額利用料金・顧客獲得条件</span>
        `;
      } else if (suf.missingPrice) {
        el.innerHTML = `
          <span class="status-pill is-danger">${iconSvg('error_outline', 'icon-xs')} 基本情報を入力してください</span>
          <span class="status-detail">不足：月額利用料金</span>
        `;
      } else {
        el.innerHTML = `
          <span class="status-pill is-warn">${iconSvg('warning', 'icon-xs')} 顧客獲得条件を入力してください</span>
          <span class="status-detail">販売チャネル・活動量・既存顧客等</span>
        `;
      }
    } else if (suf.status === 'provisional_adopted') {
      el.innerHTML = `
        <span class="status-pill is-warn">${iconSvg('warning', 'icon-xs')} 予測可能（暫定仮説で補完）</span>
        <span class="status-detail">獲得条件は参考仮説を使用中</span>
      `;
    } else if (suf.status === 'zero_forecast') {
      el.innerHTML = `
        <span class="status-pill is-info">${iconSvg('info', 'icon-xs')} 予測可能（0件指定）</span>
        <span class="status-detail">活動量0件として試算中</span>
      `;
    } else {
      const supplementNote = hasSimilar
        ? '類似実績・事業条件を反映'
        : (hasHypothesis ? '一部条件は統計・仮説で補完' : '事業条件を反映');
      el.innerHTML = `
        <span class="status-pill is-ok">${iconSvg('check_circle', 'icon-xs')} 予測可能</span>
        <span class="status-detail">${supplementNote}</span>
      `;
    }
  }

  function renderSufficiencyBanner(result) {
    const suf = result.proposalBundle.sufficiency;
    const el = $('sufficiency-banner');
    if (!el) return;

    if (suf.status === 'insufficient_data') {
      if (suf.missingPrice) {
        el.innerHTML = `
          <div class="banner banner-info">
            <div class="banner-main">
              ${iconSvg('info')}
              <div><strong>予測を開始するには：</strong> ${escapeHtml(suf.message)}</div>
            </div>
          </div>
        `;
      } else {
        el.innerHTML = `
          <div class="banner banner-warn">
            <div class="banner-main">
              ${iconSvg('warning')}
              <div><strong>顧客獲得条件が未入力です：</strong> ${escapeHtml(suf.message)}</div>
            </div>
            <button type="button" class="btn-primary btn-sm" id="btn-adopt-provisional">参考条件（暫定仮説）で試算</button>
          </div>
        `;
        const btn = $('btn-adopt-provisional');
        if (btn) {
          btn.onclick = () => {
            state.inputs.adoptProvisionalFallback = true;
            recalculateAndRender({ preserveCondInputs: false });
          };
        }
      }
    } else if (suf.status === 'provisional_adopted') {
      el.innerHTML = `
        <div class="banner banner-warn">
          <div class="banner-main">
            ${iconSvg('warning')}
            <div><strong>暫定仮説による試算中：</strong> 獲得基礎情報が未入力のため、仮説値で補完しています。</div>
          </div>
          <button type="button" class="btn-secondary btn-sm" id="btn-cancel-provisional">暫定仮説を解除</button>
        </div>
      `;
      const btn = $('btn-cancel-provisional');
      if (btn) {
        btn.onclick = () => {
          state.inputs.adoptProvisionalFallback = false;
          recalculateAndRender({ preserveCondInputs: false });
        };
      }
    } else if (suf.status === 'zero_forecast') {
      el.innerHTML = `
        <div class="banner banner-info">
          <div class="banner-main">
            ${iconSvg('info')}
            <div><strong>0件予測：</strong> ${escapeHtml(suf.message)}</div>
          </div>
        </div>
      `;
    } else {
      const stdScen = result.scenarios.standard;
      const bannerParts = [];
      let bindAdopt = false;
      let bindCancel = false;

      if (suf.partialEmailMissingFit) {
        bannerParts.push(`
          <div class="banner banner-warn">
            <div class="banner-main">
              ${iconSvg('warning')}
              <div><strong>メール保有リスト未算入：</strong>「販売対象に適合するユニーク顧客数」が未入力のため、保有配信総数分は0件扱いとし他チャネルのみで試算しています。</div>
            </div>
            <button type="button" class="btn-secondary btn-sm" id="btn-adopt-provisional">メール保有リストも暫定仮説で試算</button>
          </div>
        `);
        bindAdopt = true;
      } else if (suf.usedProvisionalEmailFit) {
        bannerParts.push(`
          <div class="banner banner-warn">
            <div class="banner-main">
              ${iconSvg('warning')}
              <div><strong>メール保有リストに暫定仮説を適用中：</strong> 適合ユニーク顧客数未入力のため配信総数の50%を暫定仮定しています。</div>
            </div>
            <button type="button" class="btn-secondary btn-sm" id="btn-cancel-provisional">暫定仮説を解除</button>
          </div>
        `);
        bindCancel = true;
      }

      if (stdScen.totalOverlapDiscount36 > 0) {
        bannerParts.push(`
          <div class="banner">
            <div class="banner-main">
              ${iconSvg('info')}
              <div>複数チャネルが同月に並走する期間（${stdScen.activeOverlapMonths}か月間）について、月次活動量に基づく重複接触控除（最小側の12%・36か月累計 約 ${fmtDec1(stdScen.totalOverlapDiscount36)} 件）を適用しています。</div>
            </div>
          </div>
        `);
      }

      el.innerHTML = bannerParts.join('');
      if (bindAdopt) {
        const btn = $('btn-adopt-provisional');
        if (btn) {
          btn.onclick = () => {
            state.inputs.adoptProvisionalFallback = true;
            recalculateAndRender({ preserveCondInputs: false });
          };
        }
      }
      if (bindCancel) {
        const btn = $('btn-cancel-provisional');
        if (btn) {
          btn.onclick = () => {
            state.inputs.adoptProvisionalFallback = false;
            recalculateAndRender({ preserveCondInputs: false });
          };
        }
      }
    }
  }

  // ---------------------------------------------------------
  // セクション2：推定条件の確認・手動調整（根拠展開）
  // ---------------------------------------------------------
  function countActiveOverrides(overrideFlags) {
    let count = 0;
    for (const k of Object.keys(overrideFlags)) {
      for (const sc of Engine.SCENARIO_KEYS) {
        if (overrideFlags[k][sc]) count++;
      }
    }
    return count;
  }

  function renderConditionsStatusBar(result) {
    const bar = $('conditions-status-bar');
    const summaryEl = $('conditions-drawer-summary');
    const resetBtn = $('btn-reset-overrides');
    if (!result) return;

    const suf = result.proposalBundle.sufficiency;
    const props = result.proposalBundle.proposals;
    const ovCount = countActiveOverrides(result.overrideFlags);

    if (resetBtn) {
      resetBtn.disabled = ovCount === 0;
    }

    const hasHypothesis = Object.values(props).some(
      (p) => p.basisType === Engine.BASIS_TYPES.HYPOTHESIS || p.secondaryBasis === Engine.BASIS_TYPES.HYPOTHESIS
    );
    const hasStatEstimate = Object.values(props).some(
      (p) => p.basisType === Engine.BASIS_TYPES.STAT_ESTIMATE
    );

    if (bar) {
      let estChip = '';
      if (suf.status === 'insufficient_data') {
        estChip = `<span class="cond-chip is-warn">${iconSvg('warning', 'icon-xs')} 情報不足（未確定）</span>`;
      } else if (suf.status === 'provisional_adopted') {
        estChip = `<span class="cond-chip is-warn">${iconSvg('warning', 'icon-xs')} 自動推定済（暫定仮説補完）</span>`;
      } else {
        estChip = `<span class="cond-chip is-ok">${iconSvg('check_circle', 'icon-xs')} 自動推定済</span>`;
      }

      const ovChip = ovCount > 0
        ? `<span class="cond-chip is-edited">${iconSvg('edit', 'icon-xs')} 手動調整：${ovCount}項目を変更中</span>`
        : `<span class="cond-chip">${iconSvg('radio_button_unchecked', 'icon-xs')} 手動調整：なし（自動推定値を適用中）</span>`;

      let basisNoticeChip = '';
      if (hasHypothesis) {
        basisNoticeChip = `<span class="cond-chip is-warn">${iconSvg('info', 'icon-xs')} 予測根拠に暫定仮説を含む</span>`;
      } else if (hasStatEstimate) {
        basisNoticeChip = `<span class="cond-chip">${iconSvg('info', 'icon-xs')} 外部統計を参考にした推定値を含む</span>`;
      }

      bar.innerHTML = `${estChip}${ovChip}${basisNoticeChip}`;
    }

    if (summaryEl) {
      if (!result.scenarios.standard.isInsufficient) {
        const stdP = result.resolvedParams.standard;
        summaryEl.textContent = `標準 解約率 ${stdP.monthlyChurnRate}%/月・リードタイム ${stdP.leadTimeMonths}か月`;
        summaryEl.className = 'acc-status is-filled';
      } else {
        summaryEl.textContent = ovCount > 0 ? `${ovCount}項目調整中` : '詳細・根拠を確認';
        summaryEl.className = 'acc-status';
      }
    }
  }

  function renderConditionSection(result) {
    renderConditionsStatusBar(result);
    renderSufficiencyBanner(result);

    const drawer = $('conditions-detail-drawer');
    if (drawer) {
      drawer.open = !!state.ui.conditionsOpen;
    }

    // 3シナリオ獲得構造サマリー
    const cardsHtml = Engine.SCENARIO_KEYS.map((scKey) => {
      const scRes = result.scenarios[scKey];
      const scParam = result.resolvedParams[scKey];
      const isBaseOv = result.overrideFlags.baseExternalMonthlyNew[scKey];
      const baseAutoVal = round2(scRes.channelBase.autoExternalMonthly);
      const baseEffVal = round2(scRes.channelBase.effectiveExternalMonthly);
      const first3mNew = scRes.months.slice(0, 3).reduce((s, m) => s + m.newCount, 0);

      return `
        <div class="sc-card" style="--sc-color:${scRes.color}">
          <div class="sc-card-head">
            <h3 style="color:${scRes.color}">${escapeHtml(scRes.label)}</h3>
            <span class="status-text">月間解約率 ${scParam.monthlyChurnRate}%</span>
          </div>
          <div class="sc-metric-list">
            <div class="sc-metric-row">
              <span>初期3か月新規契約数</span>
              <strong>${scRes.isInsufficient ? '—' : fmtDec1(first3mNew) + ' 件'}</strong>
            </div>
            <div class="sc-metric-row">
              <span>既存顧客からの累計獲得</span>
              <strong>${scRes.isInsufficient ? '—' : fmtDec1(scRes.cumulativeExistingActual) + ' 件'}</strong>
            </div>
            ${(scRes.channelBase.emailInitialPool > 0 || (state.inputs.channels || []).includes('email')) ? `
            <div class="sc-metric-row">
              <span>メール保有リスト接触累計</span>
              <strong>${scRes.isInsufficient ? '—' : `${fmtDec1(scRes.cumEmailContacted)} 件（残 ${fmtInt(Math.round(scRes.remainingEmailStock))} 件）`}</strong>
            </div>` : ''}
            <div class="sc-metric-row" style="align-items:center;">
              <span>新規チャネル基準獲得</span>
              <span class="cond-input-wrap">
                <div class="num-input-group is-compact ${isBaseOv ? 'is-overridden' : ''}">
                  <input type="text" class="num-input cond-input" inputmode="decimal" autocomplete="off" spellcheck="false"
                    aria-label="${escapeHtml(scRes.label)} 新規チャネル基準獲得"
                    data-override-key="baseExternalMonthlyNew" data-override-sc="${scKey}"
                    data-min="0" data-max="1000000" data-decimals="2"
                    value="${formatNumericForBlur(baseEffVal, { decimals: 2 })}">
                  <span class="num-unit">件/月</span>
                </div>
                ${isBaseOv ? `<button type="button" class="btn-ghost" data-reset-key="baseExternalMonthlyNew" data-reset-sc="${scKey}" title="自動推定値（${formatNumericForBlur(baseAutoVal, { decimals: 2 })}）に戻す" aria-label="自動推定値に戻す">${iconSvg('undo', 'icon-xs')}</button>` : ''}
              </span>
            </div>
            <div class="sc-metric-row">
              <span>獲得推移</span>
              <span style="text-align:right;font-size:11.5px;color:var(--text-secondary);">${escapeHtml(scRes.curveSummary)}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    $('condition-scenario-cards').innerHTML = cardsHtml;

    // 予測条件一覧テーブル（選択チャネル・入力条件に関連する項目のみ表示し、詳細根拠は [根拠] ボタンで展開）
    const props = result.proposalBundle.proposals;
    const allPropKeys = Object.keys(props);
    const visiblePropKeys = allPropKeys.filter((pKey) => {
      const prop = props[pKey];
      const anyRowOv = Engine.SCENARIO_KEYS.some((sc) => result.overrideFlags[pKey][sc]);
      return prop.isRelevant || anyRowOv;
    });
    const hiddenPropCount = allPropKeys.length - visiblePropKeys.length;
    const filterNoteEl = $('conditions-filter-note');
    if (filterNoteEl) {
      filterNoteEl.textContent = hiddenPropCount > 0
        ? `選択中の販売チャネル・設定条件に関連する ${visiblePropKeys.length} 項目を表示しています（未選択チャネル等の ${hiddenPropCount} 項目は非表示）。`
        : `設定条件に該当する ${visiblePropKeys.length} 項目を表示しています。`;
    }

    const rowsHtml = visiblePropKeys.map((pKey) => {
      const prop = props[pKey];
      const anyRowOv = Engine.SCENARIO_KEYS.some((sc) => result.overrideFlags[pKey][sc]);
      const isExpanded = !!state.expandedRationales[pKey];
      const decimals = prop.step < 0.1 || prop.unit.includes('%') ? 2 : (prop.step < 1 ? 1 : 0);
      const allowNeg = prop.min < 0;

      const scCells = Engine.SCENARIO_KEYS.map((sc) => {
        const val = result.resolvedParams[sc][pKey];
        const autoVal = prop.values[sc];
        const isOv = result.overrideFlags[pKey][sc];
        return `
          <td>
            <div class="cond-input-wrap">
              <div class="num-input-group is-compact ${isOv ? 'is-overridden' : ''}">
                <input type="text" class="num-input cond-input" inputmode="decimal" autocomplete="off" spellcheck="false"
                  aria-label="${escapeHtml(prop.label)}（${Engine.SCENARIO_META[sc].label}）"
                  data-override-key="${pKey}" data-override-sc="${sc}"
                  data-min="${prop.min}" data-max="${prop.max}" data-decimals="${decimals}"
                  data-allow-negative="${allowNeg ? 'true' : 'false'}"
                  value="${formatNumericForBlur(val, { decimals })}">
                <span class="num-unit">${escapeHtml(prop.unit)}</span>
              </div>
            </div>
            ${isOv ? `<div class="auto-hint">自動推定値: ${formatNumericForBlur(autoVal, { decimals })} <button type="button" class="btn-ghost" data-reset-key="${pKey}" data-reset-sc="${sc}" title="自動推定値に戻す" aria-label="自動推定値に戻す">${iconSvg('undo', 'icon-xs')}</button></div>` : ''}
          </td>
        `;
      }).join('');

      const bmLinks = (prop.benchmarkIds || [])
        .map((id) => BenchmarksLib.BENCHMARKS[id])
        .filter(Boolean)
        .map((b) => b.sourceUrl
          ? `<a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceName)} ${iconSvg('open_in_new', 'icon-xs')}</a>（${escapeHtml(b.surveyPeriod)}）`
          : `${escapeHtml(b.sourceName)}`)
        .join(' ／ ');

      const detailRow = isExpanded ? `
        <tr class="rationale-row" data-rationale-detail="${pKey}">
          <td colspan="6">
            <div class="rationale-grid">
              <div><strong>推定理由：</strong>${escapeHtml(prop.reason)}</div>
              <div><strong>計算方法：</strong>${escapeHtml(prop.formula)}</div>
              <div><strong>前提条件：</strong>${escapeHtml(prop.assumptions)}</div>
              <div><strong>参考情報・出典：</strong>${bmLinks || '—'}</div>
            </div>
          </td>
        </tr>
      ` : '';

      return `
        <tr>
          <td>
            <div style="font-weight:600;">${escapeHtml(prop.label)}</div>
          </td>
          <td style="text-align:left;white-space:nowrap;">
            ${badgeHtml(prop.basisType)}
            ${prop.secondaryBasis ? ` ${badgeHtml(prop.secondaryBasis)}` : ''}
            ${anyRowOv ? ` <span class="badge badge-manual" title="手動調整あり">${iconSvg('edit', 'icon-xs')} 手動調整</span>` : ''}
          </td>
          ${scCells}
          <td style="text-align:center;white-space:nowrap;">
            <button type="button" class="btn-secondary btn-sm" data-toggle-rationale="${pKey}"
              aria-expanded="${isExpanded ? 'true' : 'false'}" aria-label="${escapeHtml(prop.label)}の根拠と計算式を表示">
              ${iconSvg('info', 'icon-xs')} ${isExpanded ? '閉じる' : '根拠'}
            </button>
          </td>
        </tr>
        ${detailRow}
      `;
    }).join('');

    $('conditions-table').innerHTML = `
      <thead>
        <tr>
          <th>予測条件</th>
          <th style="text-align:left;">根拠区分</th>
          <th style="color:var(--sc-cons);">保守的</th>
          <th style="color:var(--sc-std);">標準的</th>
          <th style="color:var(--sc-agg);">積極的</th>
          <th style="text-align:center;">詳細</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    `;

    bindConditionSectionEvents();
  }

  function bindConditionSectionEvents() {
    document.querySelectorAll('[data-override-key]').forEach((inp) => {
      const pKey = inp.getAttribute('data-override-key');
      const sc = inp.getAttribute('data-override-sc');
      const spec = readNumericSpec(inp);
      const wrap = inp.closest('.num-input-group');

      const getCurrentCondVal = () => {
        if (state.manualOverrides[pKey] && isNum(state.manualOverrides[pKey][sc])) {
          return state.manualOverrides[pKey][sc];
        }
        if (pKey === 'baseExternalMonthlyNew') {
          return round2(state.lastResult?.scenarios?.[sc]?.channelBase?.autoExternalMonthly ?? 0);
        }
        return state.lastResult?.proposalBundle?.proposals?.[pKey]?.values?.[sc] ?? 0;
      };

      bindManagedNumericInput(inp, spec, {
        getValue: getCurrentCondVal,
        setValue: (num, phase) => {
          if (!state.manualOverrides[pKey]) state.manualOverrides[pKey] = {};
          state.manualOverrides[pKey][sc] = num;
          if (wrap) wrap.classList.add('is-overridden');
          recalculateAndRender({ preserveCondInputs: phase === 'input' });
        },
        onEmpty: (phase) => {
          if (phase === 'blur') {
            if (state.manualOverrides[pKey]) {
              delete state.manualOverrides[pKey][sc];
              if (Object.keys(state.manualOverrides[pKey]).length === 0) {
                delete state.manualOverrides[pKey];
              }
            }
            if (wrap) wrap.classList.remove('is-overridden');
            recalculateAndRender({ preserveCondInputs: false });
          }
        }
      });
    });

    document.querySelectorAll('[data-reset-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pKey = btn.getAttribute('data-reset-key');
        const sc = btn.getAttribute('data-reset-sc');
        if (state.manualOverrides[pKey]) {
          delete state.manualOverrides[pKey][sc];
          if (Object.keys(state.manualOverrides[pKey]).length === 0) {
            delete state.manualOverrides[pKey];
          }
        }
        recalculateAndRender({ preserveCondInputs: false });
      });
    });

    document.querySelectorAll('[data-toggle-rationale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pKey = btn.getAttribute('data-toggle-rationale');
        state.expandedRationales[pKey] = !state.expandedRationales[pKey];
        renderConditionSection(state.lastResult);
      });
    });
  }

  function renderBenchmarksReference() {
    const container = $('benchmarks-reference-list');
    if (!container) return;
    const rows = Object.values(BenchmarksLib.BENCHMARKS).map((b) => `
      <tr>
        <td style="white-space:normal;min-width:170px;">
          <strong>${escapeHtml(b.name)}</strong>
          <div class="field-hint">${escapeHtml(b.definition)}</div>
        </td>
        <td style="text-align:left;">${badgeHtml(b.basisType)}</td>
        <td style="text-align:left;white-space:normal;min-width:180px;">${escapeHtml(b.valueOrRange)}</td>
        <td style="text-align:left;white-space:normal;min-width:190px;">
          ${b.sourceUrl ? `<a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceName)} ${iconSvg('open_in_new', 'icon-xs')}</a>` : escapeHtml(b.sourceName)}
          <div class="field-hint">${escapeHtml(b.surveyPeriod)} ／ ${escapeHtml(b.surveyTarget)}</div>
          <div class="field-hint">注：${escapeHtml(b.notes)}</div>
        </td>
      </tr>
    `).join('');

    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>指標名・定義</th>
              <th style="text-align:left;">区分</th>
              <th style="text-align:left;">数値・参考範囲</th>
              <th style="text-align:left;">出典・調査条件・注意事項</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  // ---------------------------------------------------------
  // セクション3：主要指標サマリー表・SVGグラフ・年次/月次表
  // ---------------------------------------------------------
  function renderExecutiveKpiTable(result) {
    const el = $('executive-kpi-table');
    if (!el) return;

    if (result.scenarios.standard.isInsufficient) {
      el.innerHTML = '';
      return;
    }

    const hasCost = result.financials.hasCostInput;
    const rows = Engine.SCENARIO_KEYS.map((sc) => {
      const meta = Engine.SCENARIO_META[sc];
      const ys = result.annualSummaries[sc];
      const scRes = result.scenarios[sc];
      const end36 = scRes.months[35];
      const pb = hasCost ? result.financials.scenarioPaybacks[sc] : null;
      const shareStr = isNum(end36.share) ? ` (${end36.share.toFixed(1)}%)` : '';

      let paybackCell = '';
      if (hasCost) {
        if (!pb) paybackCell = '<td>—</td>';
        else if (pb.paybackMonthIndex !== null) paybackCell = `<td><strong>${pb.paybackMonthIndex}か月目</strong> <span class="field-hint">(${pb.paybackYearMonth})</span></td>`;
        else paybackCell = `<td class="val-danger">36か月超</td>`;
      }

      return `
        <tr>
          <td><strong style="color:${meta.color}">${meta.label}</strong></td>
          <td>${fmtMoney(ys[0].annualRevenue)}</td>
          <td>${fmtMoney(ys[1].annualRevenue)}</td>
          <td>${fmtMoney(ys[2].annualRevenue)}</td>
          <td class="col-highlight">${fmtMoney(end36.cumulativeRevenue)}</td>
          <td><strong>${fmtDec1(end36.active)} 件</strong><span class="field-hint">${shareStr}</span></td>
          ${paybackCell}
        </tr>
      `;
    }).join('');

    el.innerHTML = `
      <div class="table-wrap">
        <table class="exec-kpi-table">
          <thead>
            <tr>
              <th>シナリオ</th>
              <th>1年目売上</th>
              <th>2年目売上</th>
              <th>3年目売上</th>
              <th>3年間累計売上</th>
              <th>36か月時点の有効契約数</th>
              ${hasCost ? '<th>投資回収時期</th>' : ''}
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function renderResultsSection(result) {
    const fin = result.financials;

    // 累積収支タブの制御
    const profitBtn = $('btn-chart-profit');
    if (profitBtn) {
      profitBtn.disabled = !fin.hasCostInput;
      profitBtn.title = fin.hasCostInput ? '' : '採算性・目標設定で費用を入力すると表示できます';
      if (!fin.hasCostInput && state.ui.chartMetric === 'cumulativeProfit') {
        state.ui.chartMetric = 'mrr';
      }
    }

    document.querySelectorAll('[data-chart-metric]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-chart-metric') === state.ui.chartMetric);
    });

    renderExecutiveKpiTable(result);

    // 目標年間売上との参考比較（予測値とは混同しない）
    const targetRevBox = $('target-revenue-comparison');
    if (targetRevBox) {
      if (isNum(fin.targetAnnualRevenue) && fin.targetAnnualRevenue >= 0 && !result.scenarios.standard.isInsufficient) {
        const stdYears = result.annualSummaries.standard;
        const y3Rev = stdYears[2] ? stdYears[2].annualRevenue : 0;
        const diff = y3Rev - fin.targetAnnualRevenue;
        targetRevBox.innerHTML = `
          <div class="banner" style="margin-bottom:14px;">
            <div class="banner-main">
              ${iconSvg('info')}
              <div>
                <strong>参考比較（目標年間売上 ${fmtMoney(fin.targetAnnualRevenue)}）：</strong>
                標準的シナリオ3年目売上は ${fmtMoney(y3Rev)}（対目標差額 ${fmtSignedMoney(diff)}）※目標値による予測補正は行っていません
              </div>
            </div>
          </div>
        `;
      } else {
        targetRevBox.innerHTML = '';
      }
    }

    drawForecastChart(result);
    renderAnnualSummaryTable(result);
    renderMonthlyDetailTable(result);
  }

  function drawForecastChart(result) {
    const svg = $('forecast-chart');
    const legend = $('chart-legend');
    const tooltip = $('chart-tooltip');
    if (!svg || !legend) return;

    const metric = state.ui.chartMetric;
    const isInsufficient = result.scenarios.standard.isInsufficient;

    if (isInsufficient) {
      legend.innerHTML = '';
      svg.innerHTML = `
        <rect x="0" y="0" width="1040" height="360" fill="#f8f9fb"/>
        <text x="520" y="180" text-anchor="middle" font-size="13.5" fill="#687385">
          月額利用料金および顧客獲得条件を入力すると、36か月推移グラフが表示されます。
        </text>
      `;
      svg.onmousemove = null;
      svg.onmouseleave = null;
      return;
    }

    // 凡例
    if (metric === 'newAndChurn') {
      legend.innerHTML = Engine.SCENARIO_KEYS.map((sc) => {
        const m = Engine.SCENARIO_META[sc];
        return `
          <span class="legend-item"><i class="legend-swatch" style="background:${m.color}"></i>${m.label}（新規）</span>
          <span class="legend-item" style="color:${m.color}"><i class="legend-swatch dashed"></i><span style="color:var(--text-secondary)">${m.label}（解約）</span></span>
        `;
      }).join('');
    } else {
      legend.innerHTML = Engine.SCENARIO_KEYS.map((sc) => {
        const m = Engine.SCENARIO_META[sc];
        return `<span class="legend-item"><i class="legend-swatch" style="background:${m.color}"></i>${m.label}</span>`;
      }).join('');
    }

    const padL = 104;
    const padR = 26;
    const padT = 26;
    const padB = 42;
    const W = 1040;
    const H = 360;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const allValues = [];
    for (const sc of Engine.SCENARIO_KEYS) {
      for (const m of result.scenarios[sc].months) {
        if (metric === 'newAndChurn') {
          allValues.push(m.newCount, m.churn);
        } else {
          allValues.push(m[metric] ?? 0);
        }
      }
    }

    let minVal = Math.min(0, ...allValues);
    let maxVal = Math.max(1, ...allValues);
    if (metric === 'cumulativeProfit') {
      minVal = Math.min(0, minVal * 1.08);
      maxVal = Math.max(1000, maxVal * 1.08);
      if (maxVal === 0 && minVal < 0) maxVal = Math.abs(minVal) * 0.2;
    } else {
      minVal = 0;
      maxVal = maxVal * 1.08;
    }
    const span = Math.max(1, maxVal - minVal);

    const xOf = (i) => padL + (i * plotW) / 35;
    const yOf = (v) => padT + plotH - ((v - minVal) / span) * plotH;

    const isMoneyMetric = metric === 'mrr' || metric === 'cumulativeRevenue' || metric === 'cumulativeProfit';
    const unitLabel = isMoneyMetric ? '単位：円' : '単位：件';

    let out = `<text x="${padL - 10}" y="14" text-anchor="end" font-size="11" fill="#687385">${unitLabel}</text>`;

    // 控えめな横補助線（5分割）
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      const v = minVal + (span * i) / steps;
      const y = yOf(v);
      out += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="#eef1f5" stroke-width="1"/>`;
      out += `<text x="${padL - 10}" y="${y + 4}" text-anchor="end" font-size="11" fill="#687385">${fmtInt(v)}</text>`;
    }

    // 累積収支グラフ時の「0円（損益分岐）基準線」および「目標回収時期ライン」
    if (metric === 'cumulativeProfit') {
      const yZero = yOf(0);
      out += `<line x1="${padL}" x2="${W - padR}" y1="${yZero}" y2="${yZero}" stroke="#334155" stroke-width="1.5"/>`;
      out += `<text x="${W - padR - 4}" y="${yZero - 5}" text-anchor="end" font-size="11" font-weight="600" fill="#334155">累積収支 0円</text>`;

      const targetM = result.financials.targetPaybackMonths;
      if (isNum(targetM) && targetM >= 1 && targetM <= 36) {
        const xt = xOf(targetM - 1);
        out += `<line x1="${xt}" x2="${xt}" y1="${padT}" y2="${padT + plotH}" stroke="#b45309" stroke-width="1.5" stroke-dasharray="5 4"/>`;
        out += `<text x="${xt + (targetM > 29 ? -6 : 6)}" y="${padT + 13}" text-anchor="${targetM > 29 ? 'end' : 'start'}" font-size="11" font-weight="600" fill="#b45309">目標回収 (${targetM}か月目)</text>`;
      }
    }

    // 有効契約数グラフで市場上限が表示スケールに近い場合は上限ラインを描画
    const ceiling = result.scenarios.standard.marketCeiling;
    if (metric === 'active' && isNum(ceiling) && ceiling <= maxVal * 1.25) {
      const yc = yOf(Math.min(maxVal, ceiling));
      out += `<line x1="${padL}" x2="${W - padR}" y1="${yc}" y2="${yc}" stroke="#b91c1c" stroke-width="1.2" stroke-dasharray="5 4"/>`;
      out += `<text x="${W - padR - 4}" y="${yc - 5}" text-anchor="end" font-size="11" fill="#b91c1c">販売対象上限 (${fmtInt(ceiling)}件)</text>`;
    }

    // X軸ラベル
    for (const idx of [0, 5, 11, 17, 23, 29, 35]) {
      const ym = result.scenarios.standard.months[idx].month;
      out += `<text x="${xOf(idx)}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#687385">${ym} (${idx + 1}M)</text>`;
    }

    // 折れ線描画
    for (const sc of Engine.SCENARIO_KEYS) {
      const scRes = result.scenarios[sc];
      if (metric === 'newAndChurn') {
        const ptsNew = scRes.months.map((m, i) => `${xOf(i).toFixed(1)},${yOf(m.newCount).toFixed(1)}`).join(' ');
        const ptsChurn = scRes.months.map((m, i) => `${xOf(i).toFixed(1)},${yOf(m.churn).toFixed(1)}`).join(' ');
        out += `<polyline points="${ptsNew}" fill="none" stroke="${scRes.color}" stroke-width="2.4" stroke-linejoin="round"/>`;
        out += `<polyline points="${ptsChurn}" fill="none" stroke="${scRes.color}" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.85" stroke-linejoin="round"/>`;
      } else {
        const pts = scRes.months.map((m, i) => `${xOf(i).toFixed(1)},${yOf(m[metric] ?? 0).toFixed(1)}`).join(' ');
        out += `<polyline points="${pts}" fill="none" stroke="${scRes.color}" stroke-width="2.5" stroke-linejoin="round"/>`;
      }
    }

    // ホバー用縦ガイド線とドットレイヤー
    out += `<line id="chart-hover-line" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>`;
    for (const sc of Engine.SCENARIO_KEYS) {
      out += `<circle id="chart-dot-${sc}" cx="0" cy="0" r="4.5" fill="${Engine.SCENARIO_META[sc].color}" stroke="#fff" stroke-width="1.5" visibility="hidden"/>`;
    }

    svg.innerHTML = out;

    const container = $('chart-container');
    function handlePointer(clientX) {
      const rect = svg.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * W;
      const idx = Math.max(0, Math.min(35, Math.round(((relX - padL) / plotW) * 35)));
      const cx = xOf(idx);

      const hLine = $('chart-hover-line');
      if (hLine) {
        hLine.setAttribute('x1', cx);
        hLine.setAttribute('x2', cx);
        hLine.setAttribute('visibility', 'visible');
      }

      const ym = result.scenarios.standard.months[idx].month;
      let tipRows = `<div style="font-weight:700;margin-bottom:4px;border-bottom:1px solid rgba(255,255,255,0.18);padding-bottom:3px;">${idx + 1}か月目（${ym}）</div>`;

      for (const sc of Engine.SCENARIO_KEYS) {
        const m = result.scenarios[sc].months[idx];
        const meta = Engine.SCENARIO_META[sc];
        const dot = $('chart-dot-' + sc);
        const primaryVal = metric === 'newAndChurn' ? m.newCount : (m[metric] ?? 0);
        if (dot) {
          dot.setAttribute('cx', cx);
          dot.setAttribute('cy', yOf(primaryVal));
          dot.setAttribute('visibility', 'visible');
        }

        let valText = '';
        if (isMoneyMetric) {
          valText = fmtMoney(primaryVal);
        } else if (metric === 'active') {
          valText = `${fmtDec1(m.active)} 件` + (isNum(m.share) ? ` (${m.share.toFixed(2)}%)` : '');
        } else if (metric === 'newAndChurn') {
          valText = `新規 ${fmtDec1(m.newCount)} / 解約 ${fmtDec1(m.churn)} 件`;
        }

        tipRows += `
          <div style="display:flex;justify-content:space-between;gap:14px;">
            <span style="display:inline-flex;align-items:center;gap:6px;"><span style="display:inline-block;width:8px;height:8px;background:${meta.color};border-radius:1px;"></span>${meta.label}</span>
            <strong>${valText}</strong>
          </div>
        `;
      }

      tooltip.innerHTML = tipRows;
      tooltip.style.display = 'block';

      const cRect = container.getBoundingClientRect();
      const pxX = ((cx / W) * rect.width) + (rect.left - cRect.left);
      const tipW = tooltip.offsetWidth || 210;
      const left = pxX + 16 + tipW > cRect.width ? Math.max(8, pxX - tipW - 16) : pxX + 14;
      tooltip.style.left = left + 'px';
      tooltip.style.top = '14px';
    }

    svg.onmousemove = (e) => handlePointer(e.clientX);
    svg.ontouchmove = (e) => {
      if (e.touches && e.touches[0]) handlePointer(e.touches[0].clientX);
    };
    svg.onmouseleave = () => {
      tooltip.style.display = 'none';
      const hLine = $('chart-hover-line');
      if (hLine) hLine.setAttribute('visibility', 'hidden');
      for (const sc of Engine.SCENARIO_KEYS) {
        const dot = $('chart-dot-' + sc);
        if (dot) dot.setAttribute('visibility', 'hidden');
      }
    };
  }

  function renderAnnualSummaryTable(result) {
    const tbl = $('annual-summary-table');
    if (!tbl) return;

    if (result.scenarios.standard.isInsufficient) {
      tbl.innerHTML = `<tbody><tr><td style="text-align:center;padding:18px;color:var(--text-muted);">月額利用料金および顧客獲得条件を入力すると、年次集計が表示されます。</td></tr></tbody>`;
      return;
    }

    const hasCost = result.financials.hasCostInput;
    const filterSc = state.ui.annualTab;
    const targetScenarios = filterSc === 'all' ? Engine.SCENARIO_KEYS : [filterSc];

    const headCols = [
      'シナリオ',
      '期間',
      '年間新規契約数',
      '年間解約数',
      '期末有効契約数',
      `<span title="対象12か月間の月次売上（MRR）合計">年間売上 ${iconSvg('help_outline', 'icon-xs')}</span>`,
      '期末MRR',
      `<span title="期末月の月次売上（MRR）×12。年間売上とは異なります">期末ARR ${iconSvg('help_outline', 'icon-xs')}</span>`,
      '期末市場占有率'
    ];
    if (hasCost) {
      headCols.push('年間収支', '期末累積収支');
    }

    const rows = [];
    for (const sc of targetScenarios) {
      const meta = Engine.SCENARIO_META[sc];
      const summaries = result.annualSummaries[sc];
      const total3yRev = result.scenarios[sc].months[35].cumulativeRevenue;

      for (const y of summaries) {
        const cols = [
          `<strong style="color:${meta.color}">${meta.label}</strong>`,
          `${y.label} <span class="field-hint">(${y.periodLabel})</span>`,
          `${fmtDec1(y.annualNew)} 件`,
          `${fmtDec1(y.annualChurn)} 件`,
          `<strong>${fmtDec1(y.endActive)} 件</strong>`,
          `<strong>${fmtMoney(y.annualRevenue)}</strong>`,
          fmtMoney(y.endMrr),
          fmtMoney(y.endArr),
          isNum(y.endShare) ? y.endShare.toFixed(2) + '%' : '未設定'
        ];
        if (hasCost) {
          cols.push(fmtSignedMoney(y.annualProfit), fmtSignedMoney(y.endCumulativeProfit));
        }
        rows.push(`<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`);
      }

      const totalNew3y = summaries.reduce((s, y) => s + y.annualNew, 0);
      const totalChurn3y = summaries.reduce((s, y) => s + y.annualChurn, 0);
      const totalProfit3y = hasCost ? summaries.reduce((s, y) => s + (y.annualProfit || 0), 0) : null;
      const end36 = summaries[2];
      const sumCols = [
        `<strong style="color:${meta.color}">${meta.label}（3年計）</strong>`,
        `36か月累計`,
        `${fmtDec1(totalNew3y)} 件`,
        `${fmtDec1(totalChurn3y)} 件`,
        `<strong>${fmtDec1(end36.endActive)} 件</strong>`,
        `<strong>${fmtMoney(total3yRev)}</strong>`,
        fmtMoney(end36.endMrr),
        fmtMoney(end36.endArr),
        isNum(end36.endShare) ? end36.endShare.toFixed(2) + '%' : '未設定'
      ];
      if (hasCost) {
        sumCols.push(fmtSignedMoney(totalProfit3y), `<strong>${fmtSignedMoney(end36.endCumulativeProfit)}</strong>`);
      }
      rows.push(`<tr class="row-summary-total">${sumCols.map((c) => `<td>${c}</td>`).join('')}</tr>`);
    }

    tbl.innerHTML = `
      <thead><tr>${headCols.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody>
    `;
  }

  function renderMonthlyDetailTable(result) {
    const tbl = $('monthly-detail-table');
    if (!tbl) return;

    const sc = state.ui.monthlyTab;
    const scRes = result.scenarios[sc];
    const hasCost = result.financials.hasCostInput;

    if (scRes.isInsufficient) {
      tbl.innerHTML = `<tbody><tr><td style="text-align:center;padding:18px;color:var(--text-muted);">月額利用料金および顧客獲得条件を入力すると、月次明細が表示されます。</td></tr></tbody>`;
      return;
    }

    const headCols = [
      '年月',
      '新規契約数',
      '（既存 / 新規他）',
      '解約数',
      '純増減数',
      '有効契約数',
      '月次売上（MRR）',
      '期末ARR',
      '累計売上',
      '市場占有率'
    ];
    if (hasCost) {
      headCols.push('月次費用', '月次収支', '累積収支');
    }

    const bodyRows = scRes.months.map((m) => {
      const exPlusPre = m.newBreakdown.existing + m.newBreakdown.prelaunch;
      const extPlusRef = m.newBreakdown.external + m.newBreakdown.referral;
      const isYearEnd = m.index % 12 === 0;
      const cols = [
        `${m.month} <span class="field-hint">(${m.index}M)</span>`,
        fmtDec1(m.newCount),
        `<span class="field-hint">${fmtDec1(exPlusPre)} / ${fmtDec1(extPlusRef)}</span>`,
        fmtDec1(m.churn),
        (m.net > 0 ? '+' : '') + fmtDec1(m.net),
        `<strong>${fmtDec1(m.active)}</strong>`,
        fmtMoney(m.mrr),
        fmtMoney(m.arr),
        fmtMoney(m.cumulativeRevenue),
        isNum(m.share) ? m.share.toFixed(2) + '%' : '未設定'
      ];
      if (hasCost) {
        cols.push(
          fmtMoney(m.monthlyCost),
          fmtSignedMoney(m.monthlyProfit),
          `<span class="${m.cumulativeProfit >= 0 ? 'val-ok' : 'val-danger'}">${fmtSignedMoney(m.cumulativeProfit)}</span>`
        );
      }
      return `<tr class="${isYearEnd ? 'row-year-end' : ''}">${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`;
    }).join('');

    tbl.innerHTML = `
      <thead><tr>${headCols.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${bodyRows}</tbody>
    `;
  }

  // ---------------------------------------------------------
  // セクション4：投資回収分析・感度分析・推奨調査
  // ---------------------------------------------------------
  function renderPaybackSection(result) {
    const container = $('payback-section-content');
    if (!container) return;

    const fin = result.financials;
    if (!fin.hasCostInput) {
      container.innerHTML = `
        <div class="banner">
          <div class="banner-main">
            ${iconSvg('account_balance_wallet')}
            <div>初期投資額や月次費用が未設定のため、収支・投資回収分析は非表示です。</div>
          </div>
          <button type="button" class="btn-secondary btn-sm" id="btn-open-cost-panel">費用を設定</button>
        </div>
      `;
      const btn = $('btn-open-cost-panel');
      if (btn) {
        btn.onclick = () => {
          const catG = $('cat-g');
          if (catG) {
            catG.open = true;
            catG.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        };
      }
      return;
    }

    const cb = fin.costBreakdown;
    const horizonLabel = fin.targetPaybackMonths !== null
      ? `目標回収期間（${fin.targetPaybackMonths}か月）`
      : '予測期間（36か月）';

    let unitWarningHtml = '';
    if (fin.priceMissingForPayback) {
      unitWarningHtml = `
        <div class="banner banner-info">
          <div class="banner-main">
            ${iconSvg('info')}
            <div>損益分岐契約数および投資回収時期を算出するには、基本設定の月額利用料金を入力してください。</div>
          </div>
        </div>
      `;
    } else if (fin.unrecoverableUnitEconomics) {
      unitWarningHtml = `
        <div class="banner banner-danger">
          <div class="banner-main">
            ${iconSvg('error_outline')}
            <div><strong>回収不能条件：</strong> 月額利用料金（${fmtMoney(state.inputs.monthlyPrice)}）が変動費（${fmtMoney(cb.variableCost)}）以下のため、投資回収できません。</div>
          </div>
        </div>
      `;
    }

    let scenarioTableHtml = '';
    if (result.scenarios.standard.isInsufficient) {
      scenarioTableHtml = `<div class="banner banner-warn"><div class="banner-main">${iconSvg('warning')} 売上予測が未確定のため、シナリオ別の投資回収時期は算出されていません。</div></div>`;
    } else {
      const rows = Engine.SCENARIO_KEYS.map((sc) => {
        const meta = Engine.SCENARIO_META[sc];
        const pb = fin.scenarioPaybacks[sc];
        if (!pb) return '';

        const paybackLabel = pb.paybackMonthIndex !== null
          ? `<strong>${pb.paybackMonthIndex}か月目</strong> <span class="field-hint">(${pb.paybackYearMonth})</span>`
          : `<span class="val-danger">36か月超（未回収）</span>`;

        let diffLabel = '目標未設定';
        if (fin.targetPaybackMonths !== null) {
          if (pb.paybackMonthIndex === null) {
            diffLabel = `<span class="val-danger">目標（${fin.targetPaybackMonths}か月）未達</span>`;
          } else if (pb.diffFromTargetMonths < 0) {
            diffLabel = `<span class="val-ok">${Math.abs(pb.diffFromTargetMonths)}か月早期達成</span>`;
          } else if (pb.diffFromTargetMonths === 0) {
            diffLabel = `<span class="val-ok">目標どおり</span>`;
          } else {
            diffLabel = `<span class="val-warn">+${pb.diffFromTargetMonths}か月遅延</span>`;
          }
        }

        const targetBalanceLabel = fin.targetPaybackMonths === null
          ? '—'
          : (pb.targetBeyond36
            ? `36か月超（36M時点: ${fmtSignedMoney(pb.balanceAt36)}）`
            : fmtSignedMoney(pb.balanceAtTarget));

        return `
          <tr>
            <td><strong style="color:${meta.color}">${meta.label}</strong></td>
            <td>${paybackLabel}</td>
            <td>${diffLabel}</td>
            <td>${targetBalanceLabel}</td>
            <td><strong class="${pb.balanceAt36 >= 0 ? 'val-ok' : 'val-danger'}">${fmtSignedMoney(pb.balanceAt36)}</strong></td>
          </tr>
        `;
      }).join('');

      scenarioTableHtml = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>シナリオ</th>
                <th>投資回収時期</th>
                <th>目標との差</th>
                <th>目標時点の累積収支</th>
                <th>36か月時点の累積収支</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    const calcReady = !fin.priceMissingForPayback && !fin.unrecoverableUnitEconomics;
    const kpiStrip = `
      <div class="kpi-strip">
        <div class="kpi-box">
          <div class="kpi-label">月次損益分岐契約数（単月黒字ライン）</div>
          <div class="kpi-val">${fin.priceMissingForPayback ? '単価未入力' : (fin.unrecoverableUnitEconomics ? '回収不能' : fmtDec1(fin.monthlyBreakevenContracts) + ' 件')}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">必要平均有効契約数（${horizonLabel}回収の逆算）</div>
          <div class="kpi-val">${!calcReady ? '—' : fmtDec1(fin.requiredAvgContractsForPayback) + ' 件/月'}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">必要累計売上（${horizonLabel}回収の逆算）</div>
          <div class="kpi-val">${!calcReady ? '—' : fmtMoney(fin.requiredCumulativeRevenueForPayback)}</div>
        </div>
      </div>
      <details class="inline-formula-details">
        <summary>${iconSvg('info', 'icon-xs')} 採算指標の計算内訳を確認</summary>
        <ul>
          <li>月次固定費・マーケ費計：${fmtMoney(cb.monthlyFixedPlusMkt)}（うち連携Web広告費 ${fmtMoney(cb.linkedAdBudget)}）</li>
          <li>1契約あたり限界利益：${isNum(cb.unitMargin) ? fmtMoney(cb.unitMargin) : '—'}（月額単価 − 月間変動費 ${fmtMoney(cb.variableCost)}）</li>
          <li>※必要契約数・必要累計売上は目標期間からの逆算値であり、予測契約数とは異なります。</li>
        </ul>
      </details>
    `;

    container.innerHTML = `${unitWarningHtml}${scenarioTableHtml}${kpiStrip}`;
  }

  function renderSensitivityAndResearch(result) {
    const sensEl = $('sensitivity-content');
    const resEl = $('research-recommendations');
    if (!sensEl || !resEl) return;

    const sens = result.sensitivity;
    if (result.scenarios.standard.isInsufficient || sens.items.length === 0) {
      sensEl.innerHTML = `<div class="banner"><div class="banner-main">${iconSvg('info')} 標準的シナリオの予測が確定すると感度分析が表示されます。</div></div>`;
    } else {
      const maxAbsDiff = Math.max(
        1,
        ...sens.items.map((it) => Math.max(Math.abs(it.lowDiff), Math.abs(it.highDiff)))
      );

      const rows = sens.items.map((it) => {
        const negWidth = it.lowDiff < 0 ? Math.min(49, (Math.abs(it.lowDiff) / maxAbsDiff) * 48) : 0;
        const posWidth = it.highDiff > 0 ? Math.min(49, (it.highDiff / maxAbsDiff) * 48) : 0;

        return `
          <tr>
            <td style="white-space:normal;">
              <div style="font-weight:600;">
                ${escapeHtml(it.name)}
                ${it.isPriorityResearch ? `<span class="badge badge-暫定仮説" style="margin-left:4px;">${iconSvg('warning', 'icon-xs')} 優先調査</span>` : ''}
              </div>
              <div class="field-hint">${escapeHtml(it.rangeNote)}（根拠: ${escapeHtml(it.basisType)}）</div>
            </td>
            <td>
              <div>${fmtSignedMoney(it.lowDiff)}</div>
              <div class="field-hint">${it.lowPct >= 0 ? '+' : ''}${it.lowPct.toFixed(1)}%</div>
            </td>
            <td class="sens-bar-cell">
              <div class="sens-track">
                <div class="sens-zero"></div>
                <div class="sens-neg" style="right:50%;width:${negWidth.toFixed(1)}%;"></div>
                <div class="sens-pos" style="left:50%;width:${posWidth.toFixed(1)}%;"></div>
              </div>
            </td>
            <td>
              <div style="color:var(--accent);font-weight:600;">${fmtSignedMoney(it.highDiff)}</div>
              <div class="field-hint">${it.highPct >= 0 ? '+' : ''}${it.highPct.toFixed(1)}%</div>
            </td>
          </tr>
        `;
      }).join('');

      sensEl.innerHTML = `
        <div class="field-hint" style="margin-bottom:8px;">基準：標準的シナリオ 36か月累計売上 <strong>${fmtMoney(sens.baseCumulative36)}</strong></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>変動条件</th>
                <th>下振れ差額</th>
                <th style="text-align:center;">影響幅</th>
                <th>上振れ差額</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    const recs = result.recommendedResearch;
    if (!recs || recs.length === 0) {
      resEl.innerHTML = `<div class="banner"><div class="banner-main">${iconSvg('check_circle')} 主要な実績・根拠が揃っています。</div></div>`;
    } else {
      resEl.innerHTML = `
        <ul class="research-list">
          ${recs.map((r) => `
            <li class="research-item">
              <div class="research-item-head">
                <span>${escapeHtml(r.title)}</span>
                <span class="badge ${r.priority === '最優先' || r.priority === '高' ? 'badge-暫定仮説' : 'badge-外部統計'}">優先度：${escapeHtml(r.priority)}</span>
              </div>
              <p>${escapeHtml(r.reason)}</p>
            </li>
          `).join('')}
        </ul>
      `;
    }
  }

  // ---------------------------------------------------------
  // CSVダウンロード（UTF-8 BOM付き・Excel数式インジェクション対策）
  // ---------------------------------------------------------
  function escapeCsvCell(v) {
    if (v === null || v === undefined) return '""';
    if (typeof v === 'number') {
      return Number.isFinite(v) ? String(v) : '""';
    }
    let text = String(v);
    if (/^[\s\t\r]*[=+\-@]/.test(text)) {
      text = "'" + text;
    }
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function triggerCsvDownload(filename, rows) {
    const csvBody = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadMonthlyCsv() {
    const res = state.lastResult;
    if (!res) return;

    const hasCost = res.financials.hasCostInput;
    const statusLabel = res.proposalBundle.sufficiency.status;
    const header = [
      'サービス名',
      '予測ステータス',
      'シナリオ',
      '経過月',
      '年月',
      '月額利用料金(円)',
      '新規契約数(件)',
      'うち事前引合初期獲得(件)',
      'うち既存顧客獲得(件)',
      'うち新規チャネル獲得計(件)',
      'うち新規メール獲得(件)',
      'うち新規継続チャネル獲得(件)',
      'うち紹介・口コミ獲得(件)',
      '解約数(件)',
      '純増減数(件)',
      '有効契約数(件)',
      '月次売上_MRR(円)',
      '年間経常収益_ARR(円)',
      '累計売上(円)',
      '市場占有率(%)',
      '月次費用(円)',
      '月次収支(円)',
      '累積収支(円)'
    ];

    const rows = [header];
    const round1Num = (x) => Math.round(x * 10) / 10;

    for (const sc of Engine.SCENARIO_KEYS) {
      const scRes = res.scenarios[sc];
      for (const m of scRes.months) {
        if (scRes.isInsufficient) {
          rows.push([
            res.inputs.serviceName || '未設定',
            '情報不足による推定不能',
            scRes.label,
            m.index,
            m.month,
            isNum(res.inputs.monthlyPrice) ? res.inputs.monthlyPrice : '未入力',
            '推定不能', '推定不能', '推定不能', '推定不能', '推定不能', '推定不能', '推定不能',
            '推定不能', '推定不能', '推定不能', '推定不能', '推定不能',
            '推定不能', '推定不能', '未設定', '未設定', '未設定'
          ]);
        } else {
          rows.push([
            res.inputs.serviceName || '未設定',
            statusLabel === 'provisional_adopted' ? '暫定仮説採用試算' : (statusLabel === 'zero_forecast' ? '0件予測' : '通常試算'),
            scRes.label,
            m.index,
            m.month,
            Number(res.inputs.monthlyPrice) || 0,
            round1Num(m.newCount),
            round1Num(m.newBreakdown.prelaunch),
            round1Num(m.newBreakdown.existing),
            round1Num(m.newBreakdown.external),
            round1Num(m.newBreakdown.email ?? 0),
            round1Num(m.newBreakdown.flowExternal ?? m.newBreakdown.external),
            round1Num(m.newBreakdown.referral),
            round1Num(m.churn),
            round1Num(m.net),
            round1Num(m.active),
            Math.round(m.mrr),
            Math.round(m.arr),
            Math.round(m.cumulativeRevenue),
            isNum(m.share) ? Number(m.share.toFixed(2)) : '未設定',
            hasCost && isNum(m.monthlyCost) ? Math.round(m.monthlyCost) : '未設定',
            hasCost && isNum(m.monthlyProfit) ? Math.round(m.monthlyProfit) : '未設定',
            hasCost && isNum(m.cumulativeProfit) ? Math.round(m.cumulativeProfit) : '未設定'
          ]);
        }
      }
    }

    triggerCsvDownload('subscription-forecast-monthly.csv', rows);
  }

  function downloadConditionsCsv() {
    const res = state.lastResult;
    if (!res) return;

    const inp = res.inputs;
    const optVal = (v, unit = '') => (isNum(v) ? `${v}${unit}` : '未入力（不明）');

    const rows = [[
      'セクション区分',
      '項目名',
      '入力値・設定状態',
      '自動推定値(保守的)',
      '自動推定値(標準的)',
      '自動推定値(積極的)',
      '最終適用値(保守的)',
      '最終適用値(標準的)',
      '最終適用値(積極的)',
      '手動調整の有無',
      '根拠区分',
      '推定理由・計算式',
      '参考情報・出典名',
      '出典URL'
    ]];

    const inputEntries = [
      ['A.基本情報', 'サービス名', inp.serviceName || '（未入力）'],
      ['A.基本情報', '販売開始年月', inp.startMonth],
      ['A.基本情報', '月額利用料金（税抜・円）', optVal(inp.monthlyPrice, '円')],
      ['A.基本情報', '初期有効契約数（件）', inp.initialContracts],
      ['A.基本情報', '顧客属性', inp.customerType || '未選択'],
      ['A.基本情報', '対象顧客規模', inp.customerScale || '未選択・不明'],
      ['A.基本情報', '課金単位', inp.billingUnit || '未選択'],
      ['A.基本情報', '無料体験の有無 / 期間 / 決済事前登録', `${inp.hasFreeTrial} / ${inp.freeTrialPeriod} / ${inp.hasFreeTrial === 'yes' ? inp.freeTrialCardRequired : '対象外'}`],
      ['A.基本情報', '最低契約期間（か月）', inp.minContractMonths],
      ['B.市場環境', '対象市場の総顧客数', optVal(inp.totalMarketSize, '件')],
      ['B.市場環境', '実際に販売対象となり得る顧客数', optVal(inp.targetMarketSize, '件')],
      ['B.市場環境', '市場の成長傾向 / ニーズ / 競合 / 価格比較 / 乗換必要性', `${inp.marketGrowth} / ${inp.customerNeed} / ${inp.competitionLevel} / ${inp.priceComparison} / ${inp.switchingNeed}`],
      ['C.既存顧客・販売基盤', '既存の取引顧客数', optVal(inp.existingCustomers, '件')],
      ['C.既存顧客・販売基盤', 'うち適合顧客数', optVal(inp.fitExistingCustomers, '件')],
      ['C.既存顧客・販売基盤', '営業可能な新規顧客リスト数', optVal(inp.salesLeadListSize, '件')],
      ['C.既存顧客・販売基盤', '事前問い合わせ / 購入意向 / テスト導入', `${optVal(inp.preInquiries, '件')} / ${optVal(inp.purchaseIntentCount, '件')} / ${optVal(inp.pilotCount, '件')}`],
      ['C.既存顧客・販売基盤', '市場認知度', inp.brandAwareness],
      ['D.販売・マーケティング', '選択販売チャネル', (inp.channels || []).join('・') || '未選択'],
      ['D.販売・マーケティング', '営業アプローチ基準 / 担当者数 / 月間営業件数', `${inp.directSalesApproachType || 'cold_prospect'} / ${optVal(inp.salesReps, '名')} / ${optVal(inp.monthlySalesCalls, '件')}`],
      ['D.販売・マーケティング', 'メール関係性 / 適合ユニーク顧客数 / 配信総数 / 月間接触数 / 月間追加数', `${inp.emailRelationship || 'unknown'} / ${optVal(inp.emailFitUniqueCustomers, '件')} / ${optVal(inp.emailListCount, '件')} / ${optVal(inp.emailMonthlyContactCount, '件')} / ${optVal(inp.emailMonthlyNewAdditions, '件')}`],
      ['D.販売・マーケティング', 'Web広告 月間予算 / 想定CPL（入力値）', `${optVal(inp.monthlyAdBudget, '円')} / ${optVal(inp.monthlyAdCpl, '円')}`],
      ['D.販売・マーケティング', 'Web訪問数 / 問い合わせ数・種別 / 無料体験登録数', `${optVal(inp.monthlyWebVisits, 'UU')} / ${optVal(inp.monthlyWebInquiries, '件')}（${inp.webInquiryType || 'mixed'}） / ${optVal(inp.monthlyFreeTrials, '件')}`],
      ['D.販売・マーケティング', '年間セミナー回数 / 1回見込リード数 / 販売代理店数 / 立ち上がり期間 / 活動方針・計画増減率', `${optVal(inp.annualSeminars, '回')} / ${optVal(inp.seminarLeadsPerEvent, '件')} / ${optVal(inp.partnerCount, '社')} / ${inp.rampUpMonths || 'unknown'} / ${inp.activityTrend}（${optVal(inp.customActivityGrowthRate, '%')}）`],
      ['E.サービス特性', '利用頻度 / 業務依存度 / 利用範囲 / 導入容易さ / 乗換容易さ', `${inp.usageFrequency} / ${inp.businessDependency} / ${inp.usageScope} / ${inp.easeOfAdoption} / ${inp.easeOfSwitchingOut}`],
      ['E.サービス特性', 'データ蓄積 / 需要継続性 / 機能優位性 / 効果明確さ / サポート', `${inp.dataAccumulation} / ${inp.demandContinuity} / ${inp.functionalAdvantage} / ${inp.clarityOfEffect} / ${inp.hasOnboardingSupport}`],
      ['F.類似サービス実績', '対象顧客数 / 初年度新規 / 月平均新規 / 解約率 / 体験転換率', `${optVal(inp.simTargetCustomers)} / ${optVal(inp.simFirstYearNew)} / ${optVal(inp.simMonthlyNew)} / ${optVal(inp.simChurnRate, '%')} / ${optVal(inp.simTrialConvRate, '%')}`],
      ['F.類似サービス実績', '既存販売率・件数 / 営業成約率・月獲得数', `${optVal(inp.simExistingSalesRate, '%')}・${optVal(inp.simExistingSalesCount, '件')} / ${optVal(inp.simSalesCloseRate, '%')}・${optVal(inp.simSalesMonthlyWins, '件')}`],
      ['G.原価・投資回収目標', '初期投資額 / 月固定費 / 月変動費 / その他月マーケ費', `${optVal(inp.initialInvestment, '円')} / ${optVal(inp.monthlyFixedCost, '円')} / ${optVal(inp.monthlyVariableCost, '円')} / ${optVal(inp.monthlyMarketingCost, '円')}`],
      ['G.原価・投資回収目標', '目標投資回収期間 / 目標年間売上', `${optVal(inp.targetPaybackMonths, 'か月')} / ${optVal(inp.targetAnnualRevenue, '円')}`]
    ];

    for (const [sec, name, val] of inputEntries) {
      rows.push([sec, name, val, '', '', '', '', '', '', '', 'ユーザー入力・計画値', '', '', '']);
    }

    for (const [pKey, prop] of Object.entries(res.proposalBundle.proposals)) {
      const ovFlags = res.overrideFlags[pKey];
      const hasOv = Engine.SCENARIO_KEYS.some((sc) => ovFlags[sc]);
      const ovText = hasOv
        ? '手動調整あり (' + Engine.SCENARIO_KEYS.filter((sc) => ovFlags[sc]).map((sc) => Engine.SCENARIO_META[sc].label).join('・') + ')'
        : '自動推定値のまま';

      const bms = (prop.benchmarkIds || []).map((id) => BenchmarksLib.BENCHMARKS[id]).filter(Boolean);
      const bmNames = bms.map((b) => b.sourceName).join(' / ');
      const bmUrls = bms.map((b) => b.sourceUrl).filter(Boolean).join(' ');

      rows.push([
        '予測条件（推定・適用）',
        `${prop.label} (${prop.unit})`,
        '',
        prop.values.conservative,
        prop.values.standard,
        prop.values.aggressive,
        res.resolvedParams.conservative[pKey],
        res.resolvedParams.standard[pKey],
        res.resolvedParams.aggressive[pKey],
        ovText,
        prop.basisType,
        `${prop.reason} ｜ 式: ${prop.formula}`,
        bmNames,
        bmUrls
      ]);
    }

    {
      const ovFlags = res.overrideFlags.baseExternalMonthlyNew;
      const hasOv = Engine.SCENARIO_KEYS.some((sc) => ovFlags[sc]);
      const stdNotes = res.scenarios.standard.channelBase.notes;
      const noteParts = [];
      if (stdNotes && stdNotes.directSourceNote && stdNotes.directSourceNote !== '未選択') noteParts.push(`直接営業: ${stdNotes.directSourceNote}`);
      if (stdNotes && stdNotes.seoSourceNote && stdNotes.seoSourceNote !== '未選択') noteParts.push(`SEO・Web: ${stdNotes.seoSourceNote}`);
      if (stdNotes && stdNotes.adsSourceNote && stdNotes.adsSourceNote !== '未選択') noteParts.push(`Web広告: ${stdNotes.adsSourceNote}`);
      rows.push([
        '予測条件（チャネル積算結果）',
        '新規顧客からの月間基準獲得数 (件/月)',
        '',
        round2(res.scenarios.conservative.channelBase.autoExternalMonthly),
        round2(res.scenarios.standard.channelBase.autoExternalMonthly),
        round2(res.scenarios.aggressive.channelBase.autoExternalMonthly),
        round2(res.scenarios.conservative.channelBase.effectiveExternalMonthly),
        round2(res.scenarios.standard.channelBase.effectiveExternalMonthly),
        round2(res.scenarios.aggressive.channelBase.effectiveExternalMonthly),
        hasOv ? '手動直接調整あり' : 'チャネル別転換率から自動積算',
        res.proposalBundle.sufficiency.status === 'insufficient_data' ? '推定不能' : '暫定仮説',
        `選択チャネルの活動量×各段階転換率－営業/Web重複調整${noteParts.length ? '（標準内訳: ' + noteParts.join(' / ') + '）' : ''}`,
        '',
        ''
      ]);
    }

    for (const b of Object.values(BenchmarksLib.BENCHMARKS)) {
      rows.push([
        '参照統計・仮説定義',
        b.name,
        b.valueOrRange,
        '', '', '', '', '', '', '',
        b.basisType,
        `定義: ${b.definition} / 注意: ${b.notes}`,
        `${b.sourceName} (${b.surveyPeriod})`,
        b.sourceUrl || ''
      ]);
    }

    triggerCsvDownload('subscription-forecast-conditions.csv', rows);
  }

  // ---------------------------------------------------------
  // 全体再計算＆画面更新メインループ
  // ---------------------------------------------------------
  function recalculateAndRender(opts) {
    const options = opts || {};
    const result = Engine.runFullForecast(state.inputs, state.manualOverrides);
    state.lastResult = result;

    updateCategorySummaryPills(result);
    renderGlobalStatus(result);

    if (!options.preserveCondInputs) {
      renderConditionSection(result);
    } else {
      renderConditionsStatusBar(result);
    }

    renderResultsSection(result);
    renderPaybackSection(result);
    renderSensitivityAndResearch(result);
    saveStateToStorage(result);
  }

  // ---------------------------------------------------------
  // イベントバインド初期化
  // ---------------------------------------------------------
  function bindStaticEvents() {
    document.querySelectorAll('[data-field]').forEach((el) => {
      const key = el.getAttribute('data-field');
      const numMode = el.getAttribute('data-num');

      if (numMode === 'optional' || numMode === 'required') {
        const spec = readNumericSpec(el);
        bindManagedNumericInput(el, spec, {
          getValue: () => state.inputs[key],
          setValue: (num) => {
            state.inputs[key] = num;
            if (key === 'existingCustomers' || key === 'fitExistingCustomers') {
              renderChannelConditionalFields();
            }
            updateDynamicFieldStates();
            recalculateAndRender({ preserveCondInputs: false });
          },
          onEmpty: () => {
            state.inputs[key] = numMode === 'required' ? 0 : null;
            if (key === 'existingCustomers' || key === 'fitExistingCustomers') {
              renderChannelConditionalFields();
            }
            updateDynamicFieldStates();
            recalculateAndRender({ preserveCondInputs: false });
          }
        });
        return;
      }

      const handler = () => {
        if (el.tagName === 'SELECT') {
          const opt = el.options[el.selectedIndex];
          if (opt && opt.getAttribute('data-type') === 'number') {
            state.inputs[key] = Number(el.value) || 0;
          } else {
            state.inputs[key] = el.value;
          }
        } else {
          state.inputs[key] = el.value;
        }

        if (key === 'hasFreeTrial') {
          syncFreeTrialSelectState();
        }
        if (key === 'activityTrend') {
          syncActivityTrendState();
        }
        if (key === 'existingCustomers' || key === 'fitExistingCustomers') {
          renderChannelConditionalFields();
        }

        updateDynamicFieldStates();
        recalculateAndRender({ preserveCondInputs: false });
      };

      el.addEventListener('input', handler);
      el.addEventListener('change', handler);
    });

    document.querySelectorAll('#channel-chips input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const selected = [];
        document.querySelectorAll('#channel-chips input[type="checkbox"]').forEach((box) => {
          box.closest('.channel-chip').classList.toggle('checked', box.checked);
          if (box.checked) selected.push(box.value);
        });
        state.inputs.channels = selected;
        renderChannelConditionalFields();
        recalculateAndRender({ preserveCondInputs: false });
      });
    });

    const incAdCb = $('inp-includeAdBudgetInCost');
    if (incAdCb) {
      incAdCb.addEventListener('change', () => {
        state.inputs.includeAdBudgetInCost = incAdCb.checked;
        updateDynamicFieldStates();
        recalculateAndRender({ preserveCondInputs: false });
      });
    }

    $('btn-clear-cost').onclick = () => {
      state.inputs.initialInvestment = null;
      state.inputs.monthlyFixedCost = null;
      state.inputs.monthlyVariableCost = null;
      state.inputs.monthlyMarketingCost = null;
      state.inputs.targetPaybackMonths = null;
      state.inputs.targetAnnualRevenue = null;
      syncFormFromState();
      recalculateAndRender({ preserveCondInputs: false });
    };

    const viewResultsBtn = $('btn-view-results');
    if (viewResultsBtn) {
      viewResultsBtn.onclick = () => {
        recalculateAndRender({ preserveCondInputs: false });
        const suf = state.lastResult && state.lastResult.proposalBundle && state.lastResult.proposalBundle.sufficiency;
        if (suf && suf.status === 'insufficient_data') {
          if (suf.missingPrice) {
            const priceWrap = $('wrap-monthlyPrice');
            if (priceWrap) priceWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const priceInp = priceWrap && priceWrap.querySelector('input');
            if (priceInp) priceInp.focus({ preventScroll: true });
            return;
          }
          const secCond = $('sec-conditions');
          if (secCond) secCond.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        const secRes = $('sec-results');
        if (secRes) secRes.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    }

    const jumpCondBtn = $('btn-jump-conditions');
    if (jumpCondBtn) {
      jumpCondBtn.onclick = () => {
        const drawer = $('conditions-detail-drawer');
        if (drawer) {
          drawer.open = true;
          state.ui.conditionsOpen = true;
          saveStateToStorage(state.lastResult);
        }
        const secCond = $('sec-conditions');
        if (secCond) secCond.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    }

    const condDrawer = $('conditions-detail-drawer');
    if (condDrawer) {
      condDrawer.addEventListener('toggle', () => {
        state.ui.conditionsOpen = condDrawer.open;
        saveStateToStorage(state.lastResult);
      });
    }

    $('btn-reset-overrides').onclick = () => {
      state.manualOverrides = {};
      recalculateAndRender({ preserveCondInputs: false });
    };

    $('btn-reset').onclick = () => {
      if (confirm('入力内容と手動調整をすべて初期状態（空欄）にリセットしますか？')) {
        state.inputs = Engine.getDefaultInputs();
        state.manualOverrides = {};
        syncFormFromState();
        recalculateAndRender({ preserveCondInputs: false });
      }
    };

    // セグメント型グラフタブ切替
    document.querySelectorAll('[data-chart-metric]').forEach((btn) => {
      btn.onclick = () => {
        if (btn.disabled) return;
        state.ui.chartMetric = btn.getAttribute('data-chart-metric');
        document.querySelectorAll('[data-chart-metric]').forEach((b) => b.classList.toggle('active', b === btn));
        drawForecastChart(state.lastResult);
        saveStateToStorage(state.lastResult);
      };
    });

    document.querySelectorAll('[data-annual-sc]').forEach((btn) => {
      btn.onclick = () => {
        state.ui.annualTab = btn.getAttribute('data-annual-sc');
        document.querySelectorAll('[data-annual-sc]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAnnualSummaryTable(state.lastResult);
        saveStateToStorage(state.lastResult);
      };
    });

    document.querySelectorAll('[data-monthly-sc]').forEach((btn) => {
      btn.onclick = () => {
        state.ui.monthlyTab = btn.getAttribute('data-monthly-sc');
        document.querySelectorAll('[data-monthly-sc]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMonthlyDetailTable(state.lastResult);
        saveStateToStorage(state.lastResult);
      };
    });

    $('btn-csv-monthly').onclick = downloadMonthlyCsv;
    $('btn-csv-monthly-2').onclick = downloadMonthlyCsv;
    $('btn-csv-conditions').onclick = downloadConditionsCsv;
    $('btn-csv-conditions-2').onclick = downloadConditionsCsv;

    const shareBtn = $('btn-share-url');
    if (shareBtn) {
      shareBtn.onclick = async () => {
        try {
          const encoded = await encodeSharePayload(buildSharePayload());
          const baseUrl = window.location.href.split('#')[0];
          const shareUrl = `${baseUrl}${SHARE_HASH_PREFIX}${encoded}`;
          const copied = await copyTextToClipboard(shareUrl);
          if (copied) {
            showToast('共有URLをコピーしました');
          } else {
            showToast('共有URLのコピーに失敗しました', 'error_outline');
          }
        } catch (_) {
          showToast('共有URLの生成に失敗しました', 'error_outline');
        }
      };
    }
  }

  function syncUiTabButtons() {
    document.querySelectorAll('[data-chart-metric]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-chart-metric') === (state.ui.chartMetric || 'mrr'));
    });
    document.querySelectorAll('[data-annual-sc]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-annual-sc') === state.ui.annualTab);
    });
    document.querySelectorAll('[data-monthly-sc]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-monthly-sc') === state.ui.monthlyTab);
    });
  }

  // ---------------------------------------------------------
  // 起動・ハッシュ共有復元
  // ---------------------------------------------------------
  async function loadInitialOrSharedState() {
    if (window.location.hash && window.location.hash.startsWith(SHARE_HASH_PREFIX)) {
      const decoded = await decodeShareHash(window.location.hash);
      if (decoded) {
        applyDecodedSharePayload(decoded);
        isHashSharedSession = true;
        return;
      }
    }
    isHashSharedSession = false;
    loadStateFromStorage();
  }

  async function initApp() {
    await loadInitialOrSharedState();
    syncFormFromState();
    renderBenchmarksReference();
    bindStaticEvents();
    syncUiTabButtons();
    recalculateAndRender({ preserveCondInputs: false });
  }

  window.addEventListener('hashchange', async () => {
    if (window.location.hash && window.location.hash.startsWith(SHARE_HASH_PREFIX)) {
      const decoded = await decodeShareHash(window.location.hash);
      if (decoded) {
        applyDecodedSharePayload(decoded);
        isHashSharedSession = true;
        syncFormFromState();
        syncUiTabButtons();
        recalculateAndRender({ preserveCondInputs: false });
      }
    } else {
      isHashSharedSession = false;
      loadStateFromStorage();
      syncFormFromState();
      syncUiTabButtons();
      recalculateAndRender({ preserveCondInputs: false });
    }
  });

  initApp();
})();
