'use strict';

(function () {
  const STORAGE_KEY = 'vexon-forecast-v3';
  const PREV_V2_STORAGE_KEY = 'vexon-forecast-v2';
  const LEGACY_V1_STORAGE_KEY = 'subscription-forecast-v1';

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
      monthlyTab: 'standard'
    },
    lastResult: null
  };

  // ---------------------------------------------------------
  // ユーティリティ・フォーマット
  // ---------------------------------------------------------
  const $ = (id) => document.getElementById(id);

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

  function badgeHtml(basisType) {
    if (!basisType) return '';
    return `<span class="badge badge-${escapeHtml(basisType)}">${escapeHtml(basisType)}</span>`;
  }

  // ---------------------------------------------------------
  // localStorage 保存・復元・旧バージョンからの安全な移行
  // ---------------------------------------------------------
  function loadStateFromStorage() {
    try {
      const rawV3 = localStorage.getItem(STORAGE_KEY);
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

          if (parsed.manualOverrides && typeof parsed.manualOverrides === 'object') {
            state.manualOverrides = parsed.manualOverrides;
          }
          if (parsed.ui && typeof parsed.ui === 'object') {
            state.ui = { ...state.ui, ...parsed.ui };
          }
          return;
        }
      }

      // 旧 v2 データが存在する場合：旧デフォルトサンプルは復元せず、利用者自身の入力のみ安全に引き継ぐ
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
              // 主要12数値が旧サンプルのままでも、サービス特性・類似実績・独自名等の変更項目は引き継ぐ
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
            state.manualOverrides = parsed.manualOverrides;
          }
          if (parsed.ui && typeof parsed.ui === 'object') {
            state.ui = { ...state.ui, ...parsed.ui };
          }
          return;
        }
      }

      // 旧 v1 データが存在する場合：旧デフォルトそのままは復元せず、利用者変更分のみ引き継ぐ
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
            if (old.market !== undefined && Number.isFinite(Number(old.market)) && Number(old.market) > 0) {
              defaults.totalMarketSize = Number(old.market);
            }
            state.inputs = defaults;
          }
        }
      }
    } catch (_) {
      // 破損データ時は安全にデフォルト初期化
      state.inputs = Engine.getDefaultInputs();
      state.manualOverrides = {};
    }
  }

  function saveStateToStorage(result) {
    try {
      const autoEstimated = {};
      if (result && result.proposalBundle && result.proposalBundle.proposals) {
        for (const [k, prop] of Object.entries(result.proposalBundle.proposals)) {
          autoEstimated[k] = { ...prop.values, basisType: prop.basisType };
        }
      }
      const payload = {
        version: 3,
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
  // フォーム同期・条件付きチャネル項目レンダリング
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
      } else if (el.getAttribute('data-num') === 'optional') {
        el.value = isNum(val) ? String(val) : '';
      } else if (el.getAttribute('data-num') === 'required') {
        el.value = isNum(val) ? String(val) : '0';
      } else {
        el.value = val ?? '';
      }
    });

    // 無料体験有無に応じた期間セレクト制御
    syncFreeTrialSelectState();

    // チャネルチップ
    const channels = Array.isArray(state.inputs.channels) ? state.inputs.channels : [];
    document.querySelectorAll('#channel-chips input[type="checkbox"]').forEach((cb) => {
      cb.checked = channels.includes(cb.value);
      cb.closest('.channel-chip').classList.toggle('checked', cb.checked);
    });

    // 広告予算費用算入チェック
    const incCb = $('inp-includeAdBudgetInCost');
    if (incCb) incCb.checked = state.inputs.includeAdBudgetInCost !== false;

    renderChannelConditionalFields();
  }

  function syncFreeTrialSelectState() {
    const hasTrial = state.inputs.hasFreeTrial;
    const periodEl = $('inp-freeTrialPeriod');
    if (!periodEl) return;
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

  function renderChannelConditionalFields() {
    const container = $('channel-conditional-fields');
    if (!container) return;
    const ch = Array.isArray(state.inputs.channels) ? state.inputs.channels : [];
    if (ch.length === 0) {
      container.innerHTML = `<div class="conditional-subpanel"><span class="field-hint">販売チャネルが未選択です。実施予定のチャネルを1つ以上選択すると、関連する活動量の入力欄が表示されます。</span></div>`;
      return;
    }

    const blocks = [];

    if (ch.includes('existing_upsell')) {
      const fit = state.inputs.fitExistingCustomers;
      const tot = state.inputs.existingCustomers;
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>既存顧客への追加販売</h4>
          <span class="field-hint">カテゴリCの「適合既存顧客数（現在: ${isNum(fit) ? fmtInt(fit) + '件' : isNum(tot) ? '未入力・取引顧客' + fmtInt(tot) + '件から推定' : '未入力'}）」を対象母数として、リリース初期に集中する導入曲線で計算します（事前問い合わせ・購入意向・テスト導入に計上済みの顧客は除いて入力してください）。</span>
        </div>
      `);
    }

    if (ch.includes('direct_sales')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>電話・訪問営業の活動量（分かる項目のみ）</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">営業担当者数（名）</span>
              <input type="number" data-cond-field="salesReps" min="0" step="0.5" placeholder="未入力" value="${isNum(state.inputs.salesReps) ? state.inputs.salesReps : ''}">
            </label>
            <label class="field">
              <span class="field-label">月間営業可能件数（合計アプローチ件数/月）</span>
              <input type="number" data-cond-field="monthlySalesCalls" min="0" step="1" placeholder="未入力（担当者数から暫定40件/人）" value="${isNum(state.inputs.monthlySalesCalls) ? state.inputs.monthlySalesCalls : ''}">
              <span class="field-hint">入力時は担当者数よりこちらの件数を優先使用します</span>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('email')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>メール・メルマガ</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">メール配信可能顧客数（新規見込リスト件数）</span>
              <input type="number" data-cond-field="emailListCount" min="0" step="1" placeholder="未入力" value="${isNum(state.inputs.emailListCount) ? state.inputs.emailListCount : ''}">
              <span class="field-hint">既存取引顧客（追加販売）とは別のメルマガ・ハウスリスト数を入力</span>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('web_ads')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>Web広告</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">月間広告予算（円/月）</span>
              <input type="number" data-cond-field="monthlyAdBudget" min="0" step="10000" placeholder="未入力" value="${isNum(state.inputs.monthlyAdBudget) ? state.inputs.monthlyAdBudget : ''}">
              <span class="field-hint">顧客獲得数の推定に使用します（G.費用設定時は重複計上防止で自動連携）</span>
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('seo_web')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>SEO・Webサイト（最も直接的な指標1つを優先使用し重複計上しません）</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">月間無料体験登録数（件/月）【優先1】</span>
              <input type="number" data-cond-field="monthlyFreeTrials" min="0" step="1" placeholder="未入力" value="${isNum(state.inputs.monthlyFreeTrials) ? state.inputs.monthlyFreeTrials : ''}">
            </label>
            <label class="field">
              <span class="field-label">月間Web問い合わせ件数（件/月）【優先2】</span>
              <input type="number" data-cond-field="monthlyWebInquiries" min="0" step="1" placeholder="未入力" value="${isNum(state.inputs.monthlyWebInquiries) ? state.inputs.monthlyWebInquiries : ''}">
            </label>
            <label class="field">
              <span class="field-label">月間Webサイト訪問数（UU/月）【優先3】</span>
              <input type="number" data-cond-field="monthlyWebVisits" min="0" step="10" placeholder="未入力" value="${isNum(state.inputs.monthlyWebVisits) ? state.inputs.monthlyWebVisits : ''}">
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('seminar')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>セミナー・展示会</h4>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">年間開催・出展回数（回/年）</span>
              <input type="number" data-cond-field="annualSeminars" min="0" step="1" placeholder="未入力" value="${isNum(state.inputs.annualSeminars) ? state.inputs.annualSeminars : ''}">
            </label>
            <label class="field">
              <span class="field-label">1回あたり獲得見込リード・名刺数（件/回・任意）</span>
              <input type="number" data-cond-field="seminarLeadsPerEvent" min="0" step="1" placeholder="未入力時は標準15〜25件" value="${isNum(state.inputs.seminarLeadsPerEvent) ? state.inputs.seminarLeadsPerEvent : ''}">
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
              <span class="field-label">稼働予定の販売代理店数（社）</span>
              <input type="number" data-cond-field="partnerCount" min="0" step="1" placeholder="未入力" value="${isNum(state.inputs.partnerCount) ? state.inputs.partnerCount : ''}">
            </label>
          </div>
        </div>
      `);
    }

    if (ch.includes('referral')) {
      blocks.push(`
        <div class="conditional-subpanel">
          <h4>顧客紹介・口コミ</h4>
          <span class="field-hint">各月の有効契約顧客数を母数として、控えめな月間紹介発生率（標準0.35%/月・手動調整可）を乗じて追加獲得を試算します。</span>
        </div>
      `);
    }

    container.innerHTML = blocks.join('');

    container.querySelectorAll('[data-cond-field]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const key = inp.getAttribute('data-cond-field');
        const raw = inp.value.trim();
        state.inputs[key] = raw === '' ? null : Math.max(0, Number(raw) || 0);
        recalculateAndRender({ preserveCondInputs: false });
      });
    });
  }

  function updateCategorySummaryPills(result) {
    const inp = state.inputs;
    const priceMeta = isNum(inp.monthlyPrice) ? `月額 ${fmtInt(inp.monthlyPrice)}円` : '月額料金未入力';
    const typeMeta = inp.customerType ? inp.customerType : '顧客属性未選択';
    $('meta-cat-a').textContent = `— ${priceMeta} / ${typeMeta}`;
    $('meta-cat-b').textContent = isNum(inp.totalMarketSize)
      ? `— 総市場 ${fmtInt(inp.totalMarketSize)}件${isNum(inp.targetMarketSize) ? `（販売対象 ${fmtInt(inp.targetMarketSize)}件）` : ''}`
      : (isNum(inp.targetMarketSize) ? `— 販売対象 ${fmtInt(inp.targetMarketSize)}件` : '— 市場規模未設定');

    const exInfo = result.proposalBundle.existingCustomerPool;
    $('meta-cat-c').textContent = exInfo.known
      ? `— 適合既存顧客 ${fmtInt(exInfo.pool)}件`
      : '— 既存顧客未入力';

    const chCount = Array.isArray(inp.channels) ? inp.channels.length : 0;
    $('meta-cat-d').textContent = `— 選択チャネル ${chCount}種`;

    const q = result.proposalBundle.qualitativeModifiers;
    $('meta-cat-e').textContent = `— 解約率補正 ×${q.churnFactor} / 転換率補正 ×${q.convFactor}`;

    const hasSim = [
      inp.simTargetCustomers,
      inp.simFirstYearNew,
      inp.simMonthlyNew,
      inp.simChurnRate,
      inp.simTrialConvRate,
      inp.simExistingSalesRate,
      inp.simExistingSalesCount,
      inp.simSalesCloseRate,
      inp.simSalesMonthlyWins
    ].some(isNum);
    $('meta-cat-f').textContent = hasSim ? '— 類似実績入力あり（優先適用中）' : '— 未入力（任意）';

    $('meta-cat-g').textContent = result.financials.hasCostInput
      ? `— 初期投資 ${fmtInt(result.financials.costBreakdown.initialInvestment)}円 / 月固定費等 ${fmtInt(result.financials.costBreakdown.monthlyFixedPlusMkt)}円`
      : '— 未入力（収支・回収分析は任意）';

    const adHint = $('ad-budget-cost-hint');
    if (adHint) {
      const ad = result.financials.costBreakdown.linkedAdBudget;
      adHint.textContent = ad > 0
        ? `Web広告予算 ${fmtInt(ad)}円/月 が別途自動加算されます`
        : 'Web広告予算を設定した場合は自動連携可能';
    }
  }

  // ---------------------------------------------------------
  // セクション2：自動推定条件・根拠・手動上書きレンダリング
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

  function renderSufficiencyBanner(result) {
    const suf = result.proposalBundle.sufficiency;
    const el = $('sufficiency-banner');
    if (!el) return;

    if (suf.status === 'insufficient_data') {
      if (suf.missingPrice) {
        el.innerHTML = `
          <div class="banner banner-info">
            <div>
              <strong>【予測を開始するには】</strong> ${escapeHtml(suf.message)}
            </div>
          </div>
        `;
      } else {
        el.innerHTML = `
          <div class="banner banner-warn">
            <div>
              <strong>【情報不足による推定不能】</strong> ${escapeHtml(suf.message)}
            </div>
            <button type="button" class="btn-primary btn-sm" id="btn-adopt-provisional">参考条件（暫定仮説）を採用して試算する</button>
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
          <div>
            <strong>【暫定仮説モデルで試算中】</strong> ${escapeHtml(suf.message)}
          </div>
          <button type="button" class="btn-sm" id="btn-cancel-provisional">暫定仮説を解除する</button>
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
          <div><strong>【0件の予測】</strong> ${escapeHtml(suf.message)}</div>
        </div>
      `;
    } else {
      // 重複調整が働いている場合は控えめに通知
      const stdBase = result.scenarios.standard.channelBase;
      if (stdBase.notes.hasOverlapAdjustment) {
        el.innerHTML = `
          <div class="banner">
            <div>営業チャネルとWeb・広告チャネルが併用されているため、同一見込客の重複計上を防ぐ簡易重複調整（月あたり約 ${fmtDec1(stdBase.overlapDiscount)} 件控除）を適用しています。</div>
          </div>
        `;
      } else {
        el.innerHTML = '';
      }
    }
  }

  function renderConditionSection(result) {
    renderSufficiencyBanner(result);

    const ovCount = countActiveOverrides(result.overrideFlags);
    $('override-count-label').textContent = ovCount > 0 ? `手動変更中: ${ovCount}箇所` : 'すべて自動推定値を適用中';
    $('btn-reset-overrides').disabled = ovCount === 0;

    // 3シナリオの獲得構造サマリーカード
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
            <h3 style="color:${scRes.color}">${escapeHtml(scRes.label)}シナリオ</h3>
            <span style="font-size:12px;color:var(--text-muted);">解約率 ${scParam.monthlyChurnRate}%/月</span>
          </div>
          <div class="sc-metric-list">
            <div class="sc-metric-row">
              <span>初期3か月新規獲得合計</span>
              <strong>${scRes.isInsufficient ? '推定不能' : fmtDec1(first3mNew) + ' 件'}</strong>
            </div>
            <div class="sc-metric-row">
              <span>既存顧客からの累計獲得</span>
              <strong>${scRes.isInsufficient ? '推定不能' : fmtDec1(scRes.cumulativeExistingActual) + ' 件'}</strong>
            </div>
            <div class="sc-metric-row" style="align-items:center;">
              <span>新規チャネル月間基準獲得</span>
              <span>
                <input type="number" class="cond-input ${isBaseOv ? 'is-overridden' : ''}"
                  data-override-key="baseExternalMonthlyNew" data-override-sc="${scKey}"
                  min="0" max="1000000" step="0.1" value="${baseEffVal}">
                <span style="font-size:12px;">件/月</span>
                ${isBaseOv ? `<button type="button" class="btn-ghost btn-sm" data-reset-key="baseExternalMonthlyNew" data-reset-sc="${scKey}" title="自動推定値(${baseAutoVal})に戻す">戻す</button>` : ''}
              </span>
            </div>
            <div class="sc-metric-row">
              <span>うち直接営業 / Web・他</span>
              <span>${fmtDec1(scRes.channelBase.directMonthly)} / ${fmtDec1(scRes.channelBase.seoMonthly + scRes.channelBase.adsMonthly + scRes.channelBase.seminarMonthly + scRes.channelBase.partnerMonthly + scRes.channelBase.emailMonthly)} 件</span>
            </div>
            <div class="sc-metric-row" style="border-bottom:none;padding-bottom:0;">
              <span>獲得推移モデル</span>
              <span style="text-align:right;font-size:11.5px;color:var(--text-secondary);">${escapeHtml(scRes.curveSummary)}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    $('condition-scenario-cards').innerHTML = cardsHtml;

    // 予測条件一覧テーブル
    const props = result.proposalBundle.proposals;
    const rowsHtml = Object.keys(props).map((pKey) => {
      const prop = props[pKey];
      const anyRowOv = Engine.SCENARIO_KEYS.some((sc) => result.overrideFlags[pKey][sc]);
      const isExpanded = !!state.expandedRationales[pKey];

      const scCells = Engine.SCENARIO_KEYS.map((sc) => {
        const val = result.resolvedParams[sc][pKey];
        const autoVal = prop.values[sc];
        const isOv = result.overrideFlags[pKey][sc];
        return `
          <td>
            <div class="cond-input-wrap">
              <input type="number" class="cond-input ${isOv ? 'is-overridden' : ''}"
                data-override-key="${pKey}" data-override-sc="${sc}"
                min="${prop.min}" max="${prop.max}" step="${prop.step}" value="${val}">
              <span style="font-size:11.5px;color:var(--text-muted);min-width:34px;text-align:left;">${escapeHtml(prop.unit)}</span>
            </div>
            ${isOv ? `<span class="auto-hint">自動値: ${autoVal} <button type="button" class="btn-ghost btn-sm" style="padding:0 4px;font-size:11px;" data-reset-key="${pKey}" data-reset-sc="${sc}">戻す</button></span>` : ''}
          </td>
        `;
      }).join('');

      const bmLinks = (prop.benchmarkIds || [])
        .map((id) => BenchmarksLib.BENCHMARKS[id])
        .filter(Boolean)
        .map((b) => b.sourceUrl
          ? `<a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceName)}</a>（${escapeHtml(b.surveyPeriod)}）`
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
            <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">${escapeHtml(prop.reason)}</div>
          </td>
          <td style="text-align:left;white-space:nowrap;">
            ${badgeHtml(prop.basisType)}
            ${prop.secondaryBasis ? `<div style="margin-top:3px;">${badgeHtml(prop.secondaryBasis)}</div>` : ''}
            ${anyRowOv ? `<div style="margin-top:3px;"><span class="badge badge-manual">手動変更あり</span></div>` : ''}
          </td>
          ${scCells}
          <td style="text-align:center;white-space:nowrap;">
            <button type="button" class="btn-sm" data-toggle-rationale="${pKey}">${isExpanded ? '閉じる' : '根拠・式'}</button>
          </td>
        </tr>
        ${detailRow}
      `;
    }).join('');

    $('conditions-table').innerHTML = `
      <thead>
        <tr>
          <th>予測条件項目・概要</th>
          <th style="text-align:left;">根拠区分</th>
          <th style="color:var(--sc-cons);">保守的</th>
          <th style="color:var(--sc-std);">標準的</th>
          <th style="color:var(--sc-agg);">積極的</th>
          <th style="text-align:center;">詳細根拠</th>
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

      inp.addEventListener('input', () => {
        const raw = inp.value.trim();
        if (raw === '' || !Number.isFinite(Number(raw))) return;
        if (!state.manualOverrides[pKey]) state.manualOverrides[pKey] = {};
        state.manualOverrides[pKey][sc] = Number(raw);
        inp.classList.add('is-overridden');
        // 入力中はフォーカスを維持するためセクション2のDOM再構築をスキップし、結果・グラフを即時更新
        recalculateAndRender({ preserveCondInputs: true });
      });

      inp.addEventListener('change', () => {
        const raw = inp.value.trim();
        if (raw === '' || !Number.isFinite(Number(raw))) {
          if (state.manualOverrides[pKey]) {
            delete state.manualOverrides[pKey][sc];
          }
        } else {
          if (!state.manualOverrides[pKey]) state.manualOverrides[pKey] = {};
          state.manualOverrides[pKey][sc] = Number(raw);
        }
        recalculateAndRender({ preserveCondInputs: false });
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
        <td style="white-space:normal;min-width:170px;"><strong>${escapeHtml(b.name)}</strong></td>
        <td style="text-align:left;">${badgeHtml(b.basisType)}</td>
        <td style="text-align:left;white-space:normal;min-width:190px;">${escapeHtml(b.valueOrRange)}</td>
        <td style="text-align:left;white-space:normal;min-width:190px;">
          ${b.sourceUrl ? `<a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceName)}</a>` : escapeHtml(b.sourceName)}
          <div class="field-hint">調査時期: ${escapeHtml(b.surveyPeriod)} / 対象: ${escapeHtml(b.surveyTarget)}</div>
        </td>
        <td style="text-align:left;white-space:normal;min-width:220px;">
          <div>${escapeHtml(b.definition)}</div>
          <div class="field-hint" style="margin-top:3px;">注意: ${escapeHtml(b.notes)}</div>
        </td>
      </tr>
    `).join('');

    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>指標名</th>
              <th style="text-align:left;">区分</th>
              <th style="text-align:left;">数値・参考範囲</th>
              <th style="text-align:left;">出典・調査時期・対象</th>
              <th style="text-align:left;">指標の定義（分母）と注意事項</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  // ---------------------------------------------------------
  // セクション3：予測結果・インタラクティブSVGチャート・年次/月次表
  // ---------------------------------------------------------
  function renderResultsSection(result) {
    const fin = result.financials;

    // 累積収支グラフ選択肢の制御
    const profitOpt = $('opt-chart-profit');
    if (profitOpt) {
      profitOpt.disabled = !fin.hasCostInput;
      profitOpt.textContent = fin.hasCostInput ? '累積収支（円）' : '累積収支（原価・費用設定時に表示）';
      if (!fin.hasCostInput && state.ui.chartMetric === 'cumulativeProfit') {
        state.ui.chartMetric = 'mrr';
        $('chart-metric').value = 'mrr';
      }
    }

    // 目標年間売上が入力されている場合のみ「予測値 vs 目標値」を混同せず参考比較表示
    const targetRevBox = $('target-revenue-comparison');
    if (targetRevBox) {
      if (isNum(fin.targetAnnualRevenue) && fin.targetAnnualRevenue > 0 && !result.scenarios.standard.isInsufficient) {
        const stdYears = result.annualSummaries.standard;
        const y3Rev = stdYears[2] ? stdYears[2].annualRevenue : 0;
        const diff = y3Rev - fin.targetAnnualRevenue;
        targetRevBox.innerHTML = `
          <div class="banner" style="margin-bottom:14px;">
            <div>
              <strong>参考：目標年間売上（${fmtMoney(fin.targetAnnualRevenue)}）との比較</strong> —
              標準シナリオの1年目売上: <strong>${fmtMoney(stdYears[0].annualRevenue)}</strong> ／
              2年目売上: <strong>${fmtMoney(stdYears[1].annualRevenue)}</strong> ／
              3年目売上: <strong>${fmtMoney(y3Rev)}</strong>（3年目時点の対目標差額: ${fmtSignedMoney(diff)}）
              <span class="field-hint" style="display:block;">※目標年間売上によって予測値を引き上げる補正は行っていません。</span>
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
        <rect x="0" y="0" width="1040" height="350" fill="#f8fafc"/>
        <text x="520" y="175" text-anchor="middle" font-size="14" fill="#64748b">
          月額利用料金および顧客獲得に関する事業情報を入力すると、予測結果が表示されます。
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

    const padL = 105;
    const padR = 28;
    const padT = 22;
    const padB = 42;
    const W = 1040;
    const H = 350;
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

    let out = '';

    // 横グリッド線（5分割）
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      const v = minVal + (span * i) / steps;
      const y = yOf(v);
      out += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="#ebeff5" stroke-width="1"/>`;
      out += `<text x="${padL - 10}" y="${y + 4}" text-anchor="end" font-size="11" fill="#667085">${fmtInt(v)}</text>`;
    }

    // 累積収支グラフ時の「0円基準線」および「目標回収時期ライン」
    if (metric === 'cumulativeProfit') {
      const yZero = yOf(0);
      out += `<line x1="${padL}" x2="${W - padR}" y1="${yZero}" y2="${yZero}" stroke="#334155" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      out += `<text x="${W - padR - 4}" y="${yZero - 5}" text-anchor="end" font-size="11" font-weight="600" fill="#334155">収支 0円基準線</text>`;

      const targetM = result.financials.targetPaybackMonths;
      if (isNum(targetM) && targetM >= 1 && targetM <= 36) {
        const xt = xOf(targetM - 1);
        out += `<line x1="${xt}" x2="${xt}" y1="${padT}" y2="${padT + plotH}" stroke="#d97706" stroke-width="1.5" stroke-dasharray="5 4"/>`;
        out += `<text x="${xt + (targetM > 30 ? -6 : 6)}" y="${padT + 13}" text-anchor="${targetM > 30 ? 'end' : 'start'}" font-size="11" font-weight="600" fill="#b45309">目標回収時期 (${targetM}か月目)</text>`;
      }
    }

    // 有効契約数グラフで市場上限が表示スケールに近い場合は上限ラインを描画
    const ceiling = result.scenarios.standard.marketCeiling;
    if (metric === 'active' && isNum(ceiling) && ceiling <= maxVal * 1.25) {
      const yc = yOf(Math.min(maxVal, ceiling));
      out += `<line x1="${padL}" x2="${W - padR}" y1="${yc}" y2="${yc}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="5 4"/>`;
      out += `<text x="${W - padR - 4}" y="${yc - 5}" text-anchor="end" font-size="11" fill="#b91c1c">販売対象上限 (${fmtInt(ceiling)}件)</text>`;
    }

    // X軸ラベル
    for (const idx of [0, 5, 11, 17, 23, 29, 35]) {
      const ym = result.scenarios.standard.months[idx].month;
      out += `<text x="${xOf(idx)}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#667085">${ym} (${idx + 1}M)</text>`;
    }

    // 折れ線描画
    for (const sc of Engine.SCENARIO_KEYS) {
      const scRes = result.scenarios[sc];
      if (metric === 'newAndChurn') {
        const ptsNew = scRes.months.map((m, i) => `${xOf(i).toFixed(1)},${yOf(m.newCount).toFixed(1)}`).join(' ');
        const ptsChurn = scRes.months.map((m, i) => `${xOf(i).toFixed(1)},${yOf(m.churn).toFixed(1)}`).join(' ');
        out += `<polyline points="${ptsNew}" fill="none" stroke="${scRes.color}" stroke-width="2.3" stroke-linejoin="round"/>`;
        out += `<polyline points="${ptsChurn}" fill="none" stroke="${scRes.color}" stroke-width="1.7" stroke-dasharray="5 4" opacity="0.85" stroke-linejoin="round"/>`;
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

    // マウス・タッチホバーで数値確認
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
        if (metric === 'mrr' || metric === 'cumulativeRevenue' || metric === 'cumulativeProfit') {
          valText = fmtMoney(primaryVal);
        } else if (metric === 'active') {
          valText = `${fmtDec1(m.active)} 件` + (isNum(m.share) ? ` (${m.share.toFixed(2)}%)` : '');
        } else if (metric === 'newAndChurn') {
          valText = `新規 ${fmtDec1(m.newCount)} / 解約 ${fmtDec1(m.churn)} 件`;
        }

        tipRows += `
          <div style="display:flex;justify-content:space-between;gap:14px;">
            <span><span style="color:${meta.color};">●</span> ${meta.label}</span>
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
      tooltip.style.top = '18px';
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
      tbl.innerHTML = `<tbody><tr><td style="text-align:center;padding:18px;color:var(--text-muted);">月額利用料金および顧客獲得に関する事業情報を入力すると、年次集計が表示されます。</td></tr></tbody>`;
      return;
    }

    const hasCost = result.financials.hasCostInput;
    const filterSc = state.ui.annualTab;
    const targetScenarios = filterSc === 'all' ? Engine.SCENARIO_KEYS : [filterSc];

    const headCols = [
      'シナリオ',
      '期間区分',
      '年間新規契約数',
      '年間解約数',
      '期末有効契約数',
      '年間売上（12か月計）',
      '期末MRR',
      '期末ARR（MRR×12）',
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

      // 3か年累計サマリー行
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
      rows.push(`<tr style="background:#f8fafc;">${sumCols.map((c) => `<td>${c}</td>`).join('')}</tr>`);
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
      tbl.innerHTML = `<tbody><tr><td style="text-align:center;padding:18px;color:var(--text-muted);">月額利用料金および顧客獲得に関する事業情報を入力すると、月次明細が表示されます。</td></tr></tbody>`;
      return;
    }

    const headCols = [
      '月目 / 年月',
      '新規契約',
      '（うち既存/新規他）',
      '解約数',
      '純増減',
      '有効契約数',
      '月次売上（MRR）',
      'ARR',
      '累計売上',
      '市場占有率'
    ];
    if (hasCost) {
      headCols.push('月次費用', '月次収支', '累積収支');
    }

    const bodyRows = scRes.months.map((m) => {
      const exPlusPre = m.newBreakdown.existing + m.newBreakdown.prelaunch;
      const extPlusRef = m.newBreakdown.external + m.newBreakdown.referral;
      const cols = [
        `${m.index}M（${m.month}）`,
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
          `<span style="color:${m.cumulativeProfit >= 0 ? 'var(--ok-text)' : 'var(--danger-text)'};font-weight:600;">${fmtSignedMoney(m.cumulativeProfit)}</span>`
        );
      }
      return `<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`;
    }).join('');

    tbl.innerHTML = `
      <thead><tr>${headCols.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${bodyRows}</tbody>
    `;
  }

  // ---------------------------------------------------------
  // セクション4：投資回収分析・感度分析・推奨追加調査
  // ---------------------------------------------------------
  function renderPaybackSection(result) {
    const container = $('payback-section-content');
    if (!container) return;

    const fin = result.financials;
    if (!fin.hasCostInput) {
      container.innerHTML = `
        <div class="banner">
          <div>原価・初期投資額が未入力のため、収支および投資回収時期は未設定です。採算性を確認する場合は「G. 原価・投資回収目標」を入力してください。</div>
          <button type="button" class="btn-sm" id="btn-open-cost-panel">原価・投資回収目標を入力する</button>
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
          <div>損益分岐契約数および投資回収時期を算出するには、「A. 基本情報」の月額利用料金を入力してください。</div>
        </div>
      `;
    } else if (fin.unrecoverableUnitEconomics) {
      unitWarningHtml = `
        <div class="banner banner-danger">
          <div>
            <strong>【回収不能条件の検出】</strong>
            月額利用料金（${fmtMoney(state.inputs.monthlyPrice)}）が1契約あたり月間変動費（${fmtMoney(cb.variableCost)}）以下のため、1契約あたり限界利益が ${fmtMoney(cb.unitMargin)} となり、契約数が増加しても固定費・初期投資を回収できません。価格または変動費の見直しが必要です。
          </div>
        </div>
      `;
    }

    const calcReady = !fin.priceMissingForPayback && !fin.unrecoverableUnitEconomics;
    const kpiBoxes = `
      <div class="kpi-box-grid">
        <div class="kpi-box">
          <div class="kpi-label">月次損益分岐契約数（単月黒字ライン）</div>
          <div class="kpi-val">${fin.priceMissingForPayback ? '単価未入力' : (fin.unrecoverableUnitEconomics ? '回収不能（単価≦変動費）' : fmtDec1(fin.monthlyBreakevenContracts) + ' 件')}</div>
          <div class="kpi-sub">${fin.priceMissingForPayback ? '月額利用料金の入力後に算出されます' : `月固定費・マーケ費計 ${fmtMoney(cb.monthlyFixedPlusMkt)} ÷ 1契約粗利 ${fmtMoney(cb.unitMargin)}`}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">【逆算】投資回収に必要な平均有効契約数</div>
          <div class="kpi-val">${!calcReady ? '算出不可' : fmtDec1(fin.requiredAvgContractsForPayback) + ' 件/月'}</div>
          <div class="kpi-sub">${horizonLabel}で初期投資 ${fmtMoney(cb.initialInvestment)} を回収する逆算値（※予測値ではありません）</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">【逆算】投資回収に必要な累計売上</div>
          <div class="kpi-val">${!calcReady ? '算出不可' : fmtMoney(fin.requiredCumulativeRevenueForPayback)}</div>
          <div class="kpi-sub">${horizonLabel}での必要累計売上高（逆算値）</div>
        </div>
      </div>
    `;

    let scenarioTableHtml = '';
    if (result.scenarios.standard.isInsufficient) {
      scenarioTableHtml = `<div class="banner banner-warn">事業情報が不足（推定不能状態）のため、シナリオ別の回収時期は算出していません（上記の逆算損益分岐点のみ表示）。</div>`;
    } else {
      const rows = Engine.SCENARIO_KEYS.map((sc) => {
        const meta = Engine.SCENARIO_META[sc];
        const pb = fin.scenarioPaybacks[sc];
        if (!pb) return '';

        const paybackLabel = pb.paybackMonthIndex !== null
          ? `<strong>${pb.paybackMonthIndex}か月目（${pb.paybackYearMonth}）</strong>`
          : `<span style="color:var(--danger-text);font-weight:600;">36か月以内に投資回収不可</span>`;

        let diffLabel = '目標期間未設定';
        if (fin.targetPaybackMonths !== null) {
          if (pb.paybackMonthIndex === null) {
            diffLabel = `<span style="color:var(--danger-text);">目標（${fin.targetPaybackMonths}か月）未達・36か月超</span>`;
          } else if (pb.diffFromTargetMonths < 0) {
            diffLabel = `<span style="color:var(--ok-text);">目標より ${Math.abs(pb.diffFromTargetMonths)}か月早期達成</span>`;
          } else if (pb.diffFromTargetMonths === 0) {
            diffLabel = `<span style="color:var(--ok-text);">目標どおり（${fin.targetPaybackMonths}か月目）</span>`;
          } else {
            diffLabel = `<span style="color:var(--warn-text);">目標より +${pb.diffFromTargetMonths}か月遅延</span>`;
          }
        }

        const targetBalanceLabel = fin.targetPaybackMonths === null
          ? '目標未設定'
          : (pb.targetBeyond36
            ? `期間外（36M時点: ${fmtSignedMoney(pb.balanceAt36)}）`
            : fmtSignedMoney(pb.balanceAtTarget));

        return `
          <tr>
            <td><strong style="color:${meta.color}">${meta.label}</strong></td>
            <td>${paybackLabel}</td>
            <td>${diffLabel}</td>
            <td>${targetBalanceLabel}</td>
            <td><strong style="color:${pb.balanceAt36 >= 0 ? 'var(--ok-text)' : 'var(--danger-text)'}">${fmtSignedMoney(pb.balanceAt36)}</strong></td>
          </tr>
        `;
      }).join('');

      scenarioTableHtml = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>シナリオ</th>
                <th>予測投資回収時期（累積収支≧0到達月）</th>
                <th>目標回収期間との差異</th>
                <th>目標時点の累積収支</th>
                <th>36か月時点の累積収支</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    container.innerHTML = `
      ${unitWarningHtml}
      ${kpiBoxes}
      ${scenarioTableHtml}
      <p class="footnote">※税金・割引現在価値（NPV）・実際の入金サイト（売掛回収ラグ）は考慮しない簡易的な投資回収分析です。また「逆算」と記載された必要契約数・必要売上は目標条件からの逆算値であり、事業実態から推定した予測契約数とは明確に区別しています。</p>
    `;
  }

  function renderSensitivityAndResearch(result) {
    const sensEl = $('sensitivity-content');
    const resEl = $('research-recommendations');
    if (!sensEl || !resEl) return;

    const sens = result.sensitivity;
    if (result.scenarios.standard.isInsufficient || sens.items.length === 0) {
      sensEl.innerHTML = `<div class="banner">標準シナリオの売上予測が確定した後に感度分析が表示されます。</div>`;
    } else {
      const maxAbsDiff = Math.max(
        1,
        ...sens.items.map((it) => Math.max(Math.abs(it.lowDiff), Math.abs(it.highDiff)))
      );

      const rows = sens.items.map((it) => {
        // 下振れ(負)・上振れ(正)を中央50%基準でバー描画
        const negWidth = it.lowDiff < 0 ? Math.min(49, (Math.abs(it.lowDiff) / maxAbsDiff) * 48) : 0;
        const posWidth = it.highDiff > 0 ? Math.min(49, (it.highDiff / maxAbsDiff) * 48) : 0;

        return `
          <tr>
            <td style="white-space:normal;">
              <div style="font-weight:600;">
                ${escapeHtml(it.name)}
                ${it.isPriorityResearch ? '<span class="badge badge-暫定仮説" style="margin-left:4px;">影響大・優先調査</span>' : ''}
              </div>
              <div class="field-hint">${escapeHtml(it.rangeNote)} ／ 現在の根拠: ${escapeHtml(it.basisType)}</div>
            </td>
            <td>
              <div>${fmtSignedMoney(it.lowDiff)}</div>
              <div class="field-hint">${escapeHtml(it.lowLabel)} (${it.lowPct >= 0 ? '+' : ''}${it.lowPct.toFixed(1)}%)</div>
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
              <div class="field-hint">${escapeHtml(it.highLabel)} (${it.highPct >= 0 ? '+' : ''}${it.highPct.toFixed(1)}%)</div>
            </td>
          </tr>
        `;
      }).join('');

      sensEl.innerHTML = `
        <div class="field-hint" style="margin-bottom:8px;">標準シナリオ 36か月累計売上基準値：<strong>${fmtMoney(sens.baseCumulative36)}</strong></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>変動させる予測条件</th>
                <th>下振れ時の差額</th>
                <th style="text-align:center;">変動幅（中央＝基準）</th>
                <th>上振れ時の差額</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    const recs = result.recommendedResearch;
    if (!recs || recs.length === 0) {
      resEl.innerHTML = `<div class="banner">現在の入力条件で主要な実績・根拠が揃っています。</div>`;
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
    // 自由入力テキスト等が =, +, -, @, タブ, 改行 で始まる場合は数式評価を防止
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
      'うち新規チャネル獲得(件)',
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
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '推定不能',
            '未設定',
            '未設定',
            '未設定'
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
      '自動推定値(保守)',
      '自動推定値(標準)',
      '自動推定値(積極)',
      '最終適用値(保守)',
      '最終適用値(標準)',
      '最終適用値(積極)',
      '手動変更の有無',
      '根拠区分',
      '推定理由・計算式',
      '参考情報・出典名',
      '出典URL'
    ]];

    // 1. 基本情報・事業情報
    const inputEntries = [
      ['A.基本情報', 'サービス名', inp.serviceName || '（未入力）'],
      ['A.基本情報', '販売開始年月', inp.startMonth],
      ['A.基本情報', '月額利用料金（税抜・円）', optVal(inp.monthlyPrice, '円')],
      ['A.基本情報', '初期有効契約数（件）', inp.initialContracts],
      ['A.基本情報', '顧客属性', inp.customerType || '未選択'],
      ['A.基本情報', '対象顧客規模', inp.customerScale || '未選択・不明'],
      ['A.基本情報', '課金単位', inp.billingUnit || '未選択'],
      ['A.基本情報', '無料体験の有無 / 期間', `${inp.hasFreeTrial} / ${inp.freeTrialPeriod}`],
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
      ['D.販売・マーケティング', '営業担当者数 / 月間営業件数', `${optVal(inp.salesReps, '名')} / ${optVal(inp.monthlySalesCalls, '件')}`],
      ['D.販売・マーケティング', 'メール配信可能数 / 月間広告予算', `${optVal(inp.emailListCount, '件')} / ${optVal(inp.monthlyAdBudget, '円')}`],
      ['D.販売・マーケティング', 'Web訪問数 / 問い合わせ数 / 無料体験登録数', `${optVal(inp.monthlyWebVisits, 'UU')} / ${optVal(inp.monthlyWebInquiries, '件')} / ${optVal(inp.monthlyFreeTrials, '件')}`],
      ['D.販売・マーケティング', '年間セミナー回数 / 販売代理店数 / 今後の方針', `${optVal(inp.annualSeminars, '回')} / ${optVal(inp.partnerCount, '社')} / ${inp.activityTrend}`],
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

    // 2. 自動推定条件と手動変更状況
    for (const [pKey, prop] of Object.entries(res.proposalBundle.proposals)) {
      const ovFlags = res.overrideFlags[pKey];
      const hasOv = Engine.SCENARIO_KEYS.some((sc) => ovFlags[sc]);
      const ovText = hasOv
        ? '手動変更あり (' + Engine.SCENARIO_KEYS.filter((sc) => ovFlags[sc]).map((sc) => Engine.SCENARIO_META[sc].label).join('・') + ')'
        : '自動推定値のまま';

      const bms = (prop.benchmarkIds || []).map((id) => BenchmarksLib.BENCHMARKS[id]).filter(Boolean);
      const bmNames = bms.map((b) => b.sourceName).join(' / ');
      const bmUrls = bms.map((b) => b.sourceUrl).filter(Boolean).join(' ');

      rows.push([
        '予測条件（提案・適用）',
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

    // 新規チャネル月間基準獲得数
    {
      const ovFlags = res.overrideFlags.baseExternalMonthlyNew;
      const hasOv = Engine.SCENARIO_KEYS.some((sc) => ovFlags[sc]);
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
        hasOv ? '手動直接変更あり' : 'チャネル別転換率から自動積算',
        res.proposalBundle.sufficiency.status === 'insufficient_data' ? '推定不能' : '暫定仮説',
        '選択チャネルの活動量×各段階転換率－営業/Web重複調整',
        '',
        ''
      ]);
    }

    // 3. 参照統計・ベンチマーク出典一覧
    for (const b of Object.values(BenchmarksLib.BENCHMARKS)) {
      rows.push([
        '参照統計・仮説定義',
        b.name,
        b.valueOrRange,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        b.basisType,
        `定義: ${b.definition} / 注意: ${b.notes}`,
        `${b.sourceName} (${b.surveyPeriod})`,
        b.sourceUrl || ''
      ]);
    }

    triggerCsvDownload('subscription-forecast-conditions.csv', rows);
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  // ---------------------------------------------------------
  // 全体再計算＆画面更新メインループ
  // ---------------------------------------------------------
  function recalculateAndRender(opts) {
    const options = opts || {};
    const result = Engine.runFullForecast(state.inputs, state.manualOverrides);
    state.lastResult = result;

    updateCategorySummaryPills(result);

    if (!options.preserveCondInputs) {
      renderConditionSection(result);
    } else {
      const ovCount = countActiveOverrides(result.overrideFlags);
      $('override-count-label').textContent = ovCount > 0 ? `手動変更中: ${ovCount}箇所` : 'すべて自動推定値を適用中';
      $('btn-reset-overrides').disabled = ovCount === 0;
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
    // 事業情報フィールドの変更
    document.querySelectorAll('[data-field]').forEach((el) => {
      const handler = () => {
        const key = el.getAttribute('data-field');
        const numMode = el.getAttribute('data-num');

        if (el.tagName === 'SELECT') {
          const opt = el.options[el.selectedIndex];
          if (opt && opt.getAttribute('data-type') === 'number') {
            state.inputs[key] = Number(el.value) || 0;
          } else {
            state.inputs[key] = el.value;
          }
        } else if (numMode === 'optional') {
          const raw = el.value.trim();
          state.inputs[key] = raw === '' ? null : Math.max(0, Number(raw) || 0);
        } else if (numMode === 'required') {
          const n = Number(el.value);
          state.inputs[key] = Number.isFinite(n) ? Math.max(0, n) : 0;
        } else {
          state.inputs[key] = el.value;
        }

        if (key === 'hasFreeTrial') {
          syncFreeTrialSelectState();
        }
        if (key === 'existingCustomers' || key === 'fitExistingCustomers') {
          renderChannelConditionalFields();
        }

        recalculateAndRender({ preserveCondInputs: false });
      };

      el.addEventListener('input', handler);
      el.addEventListener('change', handler);
    });

    // 販売チャネル複数選択チェックボックス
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

    // Web広告予算の費用算入トグル
    const incAdCb = $('inp-includeAdBudgetInCost');
    if (incAdCb) {
      incAdCb.addEventListener('change', () => {
        state.inputs.includeAdBudgetInCost = incAdCb.checked;
        recalculateAndRender({ preserveCondInputs: false });
      });
    }

    // 費用クリアボタン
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

    // 予測条件を自動提案・確認へ移動ボタン（手動変更済み数値は意図せず上書きしない）
    $('btn-propose').onclick = () => {
      recalculateAndRender({ preserveCondInputs: false });
      const sec = $('sec-conditions');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // 手動変更のリセット
    $('btn-reset-overrides').onclick = () => {
      state.manualOverrides = {};
      recalculateAndRender({ preserveCondInputs: false });
    };

    // 入力の初期化
    $('btn-reset').onclick = () => {
      if (confirm('入力内容と手動調整をすべて初期状態（空欄）にリセットしますか？')) {
        state.inputs = Engine.getDefaultInputs();
        state.manualOverrides = {};
        syncFormFromState();
        recalculateAndRender({ preserveCondInputs: false });
      }
    };

    // グラフ切替
    $('chart-metric').onchange = (e) => {
      state.ui.chartMetric = e.target.value;
      drawForecastChart(state.lastResult);
      saveStateToStorage(state.lastResult);
    };

    // 年次集計タブ
    document.querySelectorAll('[data-annual-sc]').forEach((btn) => {
      btn.onclick = () => {
        state.ui.annualTab = btn.getAttribute('data-annual-sc');
        document.querySelectorAll('[data-annual-sc]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAnnualSummaryTable(state.lastResult);
        saveStateToStorage(state.lastResult);
      };
    });

    // 月次明細タブ
    document.querySelectorAll('[data-monthly-sc]').forEach((btn) => {
      btn.onclick = () => {
        state.ui.monthlyTab = btn.getAttribute('data-monthly-sc');
        document.querySelectorAll('[data-monthly-sc]').forEach((b) => b.classList.toggle('active', b === btn));
        renderMonthlyDetailTable(state.lastResult);
        saveStateToStorage(state.lastResult);
      };
    });

    // CSV出力ボタン
    $('btn-csv-monthly').onclick = downloadMonthlyCsv;
    $('btn-csv-monthly-2').onclick = downloadMonthlyCsv;
    $('btn-csv-conditions').onclick = downloadConditionsCsv;
    $('btn-csv-conditions-2').onclick = downloadConditionsCsv;
  }

  // ---------------------------------------------------------
  // 起動
  // ---------------------------------------------------------
  loadStateFromStorage();
  syncFormFromState();
  renderBenchmarksReference();
  bindStaticEvents();

  // UI選択状態の復元
  if ($('chart-metric')) $('chart-metric').value = state.ui.chartMetric || 'mrr';
  document.querySelectorAll('[data-annual-sc]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-annual-sc') === state.ui.annualTab);
  });
  document.querySelectorAll('[data-monthly-sc]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-monthly-sc') === state.ui.monthlyTab);
  });

  recalculateAndRender({ preserveCondInputs: false });
})();
