'use strict';

/**
 * サブスクリプション売上予測 予測条件提案・36か月月次予測・投資回収・感度分析エンジン
 * 外部API・乱数に依存しない純粋決定論ロジック（ブラウザ / Node検証の両対応）
 */
(function (global) {
  const BM_LIB = global.VexonBenchmarks || (typeof require === 'function' ? require('./benchmarks.js') : null);
  const BASIS_TYPES = BM_LIB ? BM_LIB.BASIS_TYPES : {
    MEASURED: '実測値',
    SIMILAR: '類似実績',
    STATISTICS: '外部統計',
    STAT_ESTIMATE: '外部統計を参考にした推定値',
    USER_PLAN: 'ユーザー入力・計画値',
    HYPOTHESIS: '暫定仮説',
    INSUFFICIENT: '推定不能'
  };
  const BENCHMARKS = BM_LIB ? BM_LIB.BENCHMARKS : {};

  const SCENARIO_KEYS = ['conservative', 'standard', 'aggressive'];
  const SCENARIO_META = {
    conservative: { key: 'conservative', label: '保守的', color: '#64748b' },
    standard: { key: 'standard', label: '標準的', color: '#2563eb' },
    aggressive: { key: 'aggressive', label: '積極的', color: '#0d9488' }
  };

  function getCurrentYearMonth() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }

  /**
   * 汎用初期状態（特定サービスや業界を前提としない白紙状態）
   */
  function getDefaultInputs() {
    return {
      // A. 基本情報
      serviceName: '',
      startMonth: getCurrentYearMonth(),
      monthlyPrice: null,
      initialContracts: 0,
      customerType: '',
      customerScale: '',
      billingUnit: '',
      hasFreeTrial: 'unknown',
      freeTrialPeriod: 'none',
      freeTrialCardRequired: 'unknown',
      minContractMonths: 0,

      // B. 市場環境
      totalMarketSize: null,
      targetMarketSize: null,
      marketGrowth: 'unknown',
      customerNeed: 'unknown',
      competitionLevel: 'unknown',
      priceComparison: 'unknown',
      switchingNeed: 'unknown',

      // C. 既存顧客・販売基盤（null = 不明・未入力、0 = 0件）
      existingCustomers: null,
      fitExistingCustomers: null,
      salesLeadListSize: null,
      preInquiries: null,
      purchaseIntentCount: null,
      pilotCount: null,
      brandAwareness: 'unknown',

      // D. 販売・マーケティング
      channels: [],
      salesReps: null,
      monthlySalesCalls: null,
      emailListCount: null,
      monthlyAdBudget: null,
      monthlyWebVisits: null,
      monthlyWebInquiries: null,
      monthlyFreeTrials: null,
      annualSeminars: null,
      seminarLeadsPerEvent: null,
      partnerCount: null,
      activityTrend: 'unknown',

      // E. サービス特性
      usageFrequency: 'unknown',
      businessDependency: 'unknown',
      usageScope: 'unknown',
      easeOfAdoption: 'unknown',
      easeOfSwitchingOut: 'unknown',
      dataAccumulation: 'unknown',
      demandContinuity: 'unknown',
      functionalAdvantage: 'unknown',
      clarityOfEffect: 'unknown',
      hasOnboardingSupport: 'unknown',

      // F. 類似サービスの実績（任意）
      simTargetCustomers: null,
      simFirstYearNew: null,
      simMonthlyNew: null,
      simChurnRate: null,
      simTrialConvRate: null,
      simExistingSalesRate: null,
      simExistingSalesCount: null,
      simSalesCloseRate: null,
      simSalesMonthlyWins: null,

      // G. 原価・投資回収目標（任意：売上予測とは完全分離）
      initialInvestment: null,
      monthlyFixedCost: null,
      monthlyVariableCost: null,
      monthlyMarketingCost: null,
      includeAdBudgetInCost: true,
      targetPaybackMonths: null,
      targetAnnualRevenue: null,

      // 情報不足時の暫定仮説採用フラグ
      adoptProvisionalFallback: false
    };
  }

  /**
   * 初期状態（白紙）を返す
   */
  function getBlankInputs() {
    return getDefaultInputs();
  }

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function formatYearMonth(startYm, offsetMonths) {
    const valid = /^\d{4}-\d{2}$/.test(String(startYm || '')) ? startYm : getCurrentYearMonth();
    const parts = valid.split('-').map(Number);
    const total = parts[0] * 12 + (parts[1] - 1) + offsetMonths;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    return y + '-' + String(m).padStart(2, '0');
  }

  function getConfirmedFreeTrialMonths(inputs) {
    const trialLagMap = { none: 0, '14d': 0.5, '1m': 1.0, '2m': 2.0, '3m': 3.0 };
    return inputs.hasFreeTrial === 'yes' ? (trialLagMap[inputs.freeTrialPeriod] ?? 1.0) : 0;
  }

  /**
   * 定性評価（市場環境・サービス特性）から制限付きの補正乗数を算出（過大変動を防止）
   */
  function computeQualitativeModifiers(inputs) {
    // 1. 解約率への補正（1.0が基準、低いほど定着しやすい。範囲 0.75 〜 1.30 にキャップ）
    let churnFactor = 1.0;
    const churnReasons = [];

    const freqMap = { daily: -0.10, weekly: -0.03, monthly: 0.05, irregular: 0.14 };
    if (freqMap[inputs.usageFrequency]) {
      churnFactor += freqMap[inputs.usageFrequency];
      churnReasons.push('利用頻度');
    }

    const depMap = { essential: -0.12, efficiency: -0.02, auxiliary: 0.10 };
    if (depMap[inputs.businessDependency]) {
      churnFactor += depMap[inputs.businessDependency];
      churnReasons.push('業務依存度');
    }

    const scopeMap = { individual: 0.04, multiple: -0.03, org: -0.08 };
    if (scopeMap[inputs.usageScope]) {
      churnFactor += scopeMap[inputs.usageScope];
      churnReasons.push('利用範囲');
    }

    const switchOutMap = { easy: 0.10, normal: 0, hard: -0.09 };
    if (switchOutMap[inputs.easeOfSwitchingOut]) {
      churnFactor += switchOutMap[inputs.easeOfSwitchingOut];
      churnReasons.push('他社乗換容易性');
    }

    const dataMap = { none: 0.06, partial: 0, continuous: -0.08 };
    if (dataMap[inputs.dataAccumulation]) {
      churnFactor += dataMap[inputs.dataAccumulation];
      churnReasons.push('データ蓄積');
    }

    if (inputs.demandContinuity === 'temporary') {
      churnFactor += 0.18;
      churnReasons.push('一時的需要');
    } else if (inputs.demandContinuity === 'continuous') {
      churnFactor -= 0.03;
    }

    if (inputs.hasOnboardingSupport === 'yes') {
      churnFactor -= 0.05;
      churnReasons.push('導入支援・サポートあり');
    } else if (inputs.hasOnboardingSupport === 'no' && inputs.easeOfAdoption === 'hard') {
      churnFactor += 0.07;
    }

    churnFactor = clamp(churnFactor, 0.75, 1.30);

    // 2. 獲得転換率への補正（1.0が基準、高いほど成約しやすい。範囲 0.75 〜 1.25 にキャップ）
    let convFactor = 1.0;
    const convReasons = [];

    const needMap = { low: -0.14, normal: 0, high: 0.10 };
    if (needMap[inputs.customerNeed]) {
      convFactor += needMap[inputs.customerNeed];
      convReasons.push('顧客ニーズ');
    }

    const compMap = { low: 0.08, normal: 0, high: -0.10 };
    if (compMap[inputs.competitionLevel]) {
      convFactor += compMap[inputs.competitionLevel];
      convReasons.push('競合状況');
    }

    const priceCmpMap = { cheaper: 0.08, same: 0, expensive: -0.10 };
    if (priceCmpMap[inputs.priceComparison]) {
      convFactor += priceCmpMap[inputs.priceComparison];
      convReasons.push('価格比較');
    }

    const switchInMap = { none: 0.05, partial: 0, required: -0.10 };
    if (switchInMap[inputs.switchingNeed]) {
      convFactor += switchInMap[inputs.switchingNeed];
      convReasons.push('既存からの乗換負荷');
    }

    const adoptMap = { easy: 0.07, normal: 0, hard: -0.10 };
    if (adoptMap[inputs.easeOfAdoption]) {
      convFactor += adoptMap[inputs.easeOfAdoption];
      convReasons.push('導入容易性');
    }

    const advMap = { low: -0.07, normal: 0, high: 0.07 };
    if (advMap[inputs.functionalAdvantage]) {
      convFactor += advMap[inputs.functionalAdvantage];
      convReasons.push('機能優位性');
    }

    const effMap = { low: -0.08, normal: 0, high: 0.07 };
    if (effMap[inputs.clarityOfEffect]) {
      convFactor += effMap[inputs.clarityOfEffect];
      convReasons.push('導入効果の明確さ');
    }

    const brandMap = { low: -0.07, normal: 0, high: 0.08 };
    if (brandMap[inputs.brandAwareness]) {
      convFactor += brandMap[inputs.brandAwareness];
      convReasons.push('市場認知度');
    }

    convFactor = clamp(convFactor, 0.75, 1.25);

    return {
      churnFactor: round2(churnFactor),
      churnReasons,
      convFactor: round2(convFactor),
      convReasons
    };
  }

  /**
   * 既存顧客の有効対象母数（適合顧客数を優先、取引顧客数を上限）
   */
  function resolveExistingCustomerPool(inputs) {
    const hasTotal = isNum(inputs.existingCustomers);
    const hasFit = isNum(inputs.fitExistingCustomers);
    if (hasFit && hasTotal) {
      return {
        pool: Math.min(inputs.fitExistingCustomers, inputs.existingCustomers),
        known: true,
        note: '適合既存顧客数（取引顧客数を上限）'
      };
    }
    if (hasFit) {
      return {
        pool: inputs.fitExistingCustomers,
        known: true,
        note: '適合既存顧客数'
      };
    }
    if (hasTotal) {
      // 適合数が未入力で既存取引顧客数のみある場合は暫定50%を適合とみなすが上限は取引顧客数
      return {
        pool: Math.round(inputs.existingCustomers * 0.5),
        rawCap: inputs.existingCustomers,
        known: true,
        estimatedFit: true,
        note: '既存取引顧客数のうち暫定50%を対象と仮定（適合顧客数未入力）'
      };
    }
    return { pool: null, known: false, note: '既存顧客数未入力' };
  }

  /**
   * 情報不足状態（推定不能）か、明示的な0件予測か、推定可能かを判定する
   */
  function evaluateDataSufficiency(inputs) {
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const exPool = resolveExistingCustomerPool(inputs);

    const hasPositivePrelaunch =
      (isNum(inputs.pilotCount) && inputs.pilotCount > 0) ||
      (isNum(inputs.purchaseIntentCount) && inputs.purchaseIntentCount > 0) ||
      (isNum(inputs.preInquiries) && inputs.preInquiries > 0);

    const hasPositiveInitial = isNum(inputs.initialContracts) && inputs.initialContracts > 0;

    const hasPositiveExisting =
      channels.includes('existing_upsell') && exPool.known && exPool.pool > 0;

    const activeDirectVal = isNum(inputs.monthlySalesCalls)
      ? inputs.monthlySalesCalls
      : (isNum(inputs.salesReps) ? inputs.salesReps : (isNum(inputs.simSalesMonthlyWins) ? inputs.simSalesMonthlyWins : null));

    const hasPositiveDirect =
      channels.includes('direct_sales') && isNum(activeDirectVal) && activeDirectVal > 0;

    const hasPositiveEmail =
      channels.includes('email') && isNum(inputs.emailListCount) && inputs.emailListCount > 0;

    const hasPositiveAds =
      channels.includes('web_ads') && isNum(inputs.monthlyAdBudget) && inputs.monthlyAdBudget > 0;

    const activeSeoVal = isNum(inputs.monthlyFreeTrials)
      ? inputs.monthlyFreeTrials
      : (isNum(inputs.monthlyWebInquiries) ? inputs.monthlyWebInquiries : (isNum(inputs.monthlyWebVisits) ? inputs.monthlyWebVisits : null));

    const hasPositiveSeo =
      channels.includes('seo_web') && isNum(activeSeoVal) && activeSeoVal > 0;

    const hasPositiveSeminar =
      channels.includes('seminar') &&
      isNum(inputs.annualSeminars) &&
      inputs.annualSeminars > 0 &&
      (!isNum(inputs.seminarLeadsPerEvent) || inputs.seminarLeadsPerEvent > 0);

    const hasPositivePartner =
      channels.includes('partner') && isNum(inputs.partnerCount) && inputs.partnerCount > 0;

    const hasEnteredExternalChannelInput =
      (channels.includes('direct_sales') && isNum(activeDirectVal)) ||
      (channels.includes('seo_web') && isNum(activeSeoVal)) ||
      (channels.includes('web_ads') && isNum(inputs.monthlyAdBudget)) ||
      (channels.includes('seminar') && isNum(inputs.annualSeminars)) ||
      (channels.includes('partner') && isNum(inputs.partnerCount)) ||
      (channels.includes('email') && isNum(inputs.emailListCount));

    const hasPositiveSimilarNew =
      !hasEnteredExternalChannelInput &&
      ((isNum(inputs.simMonthlyNew) && inputs.simMonthlyNew > 0) ||
        (isNum(inputs.simFirstYearNew) && inputs.simFirstYearNew > 0));

    const hasPrice = isNum(inputs.monthlyPrice);

    const hasAnyConcretePositiveSource =
      hasPositiveInitial ||
      hasPositivePrelaunch ||
      hasPositiveExisting ||
      hasPositiveDirect ||
      hasPositiveEmail ||
      hasPositiveAds ||
      hasPositiveSeo ||
      hasPositiveSeminar ||
      hasPositivePartner ||
      hasPositiveSimilarNew;

    if (!hasPrice) {
      return {
        status: 'insufficient_data',
        missingPrice: true,
        missingAcquisition: !hasAnyConcretePositiveSource,
        message: !hasAnyConcretePositiveSource
          ? '予測を開始するには、「月額利用料金」および顧客獲得の基礎情報（既存顧客数、販売チャネルの活動量、事前引合、または類似実績）を入力してください。'
          : '売上を試算するには、「A. 基本情報」の月額利用料金（税抜・円）を入力してください。'
      };
    }

    if (hasAnyConcretePositiveSource) {
      return {
        status: 'ready',
        missingPrice: false,
        missingAcquisition: false,
        message: '入力された事業基盤・販売活動情報から3シナリオを推定しました。'
      };
    }

    // 具体的な正の獲得源がない場合、「明示的に0が入力された0件予測」と「未入力（null）による情報不足」を厳密に区別する
    const explicitZeroChecks = [];
    let hasUnknownSelectedChannel = false;

    if (channels.includes('existing_upsell')) {
      if (exPool.known && exPool.pool === 0) explicitZeroChecks.push('既存顧客0件');
      else if (!exPool.known) hasUnknownSelectedChannel = true;
    }
    if (channels.includes('direct_sales')) {
      if (activeDirectVal === 0) {
        explicitZeroChecks.push('営業活動0件');
      } else {
        hasUnknownSelectedChannel = true;
      }
    }
    if (channels.includes('email')) {
      if (inputs.emailListCount === 0) explicitZeroChecks.push('メール配信先0件');
      else hasUnknownSelectedChannel = true;
    }
    if (channels.includes('web_ads')) {
      if (inputs.monthlyAdBudget === 0) explicitZeroChecks.push('広告予算0円');
      else hasUnknownSelectedChannel = true;
    }
    if (channels.includes('seo_web')) {
      if (activeSeoVal === 0) {
        explicitZeroChecks.push('Web流入0件');
      } else {
        hasUnknownSelectedChannel = true;
      }
    }
    if (channels.includes('seminar')) {
      if (inputs.annualSeminars === 0 || (isNum(inputs.annualSeminars) && inputs.seminarLeadsPerEvent === 0)) {
        explicitZeroChecks.push('セミナー見込0件');
      } else {
        hasUnknownSelectedChannel = true;
      }
    }
    if (channels.includes('partner')) {
      if (inputs.partnerCount === 0) explicitZeroChecks.push('代理店0社');
      else hasUnknownSelectedChannel = true;
    }

    const prelaunchAllExplicitZero =
      inputs.pilotCount === 0 &&
      inputs.purchaseIntentCount === 0 &&
      inputs.preInquiries === 0;
    const hasSimilarExplicitZero =
      inputs.simMonthlyNew === 0 ||
      inputs.simFirstYearNew === 0;

    if (
      !hasUnknownSelectedChannel &&
      (explicitZeroChecks.length > 0 ||
        (channels.length === 0 && ((prelaunchAllExplicitZero && exPool.known && exPool.pool === 0) || hasSimilarExplicitZero)))
    ) {
      return {
        status: 'zero_forecast',
        message: '顧客基盤・販売活動量または類似実績が「0」と入力されているため、新規獲得0件として計算しています。'
      };
    }

    if (inputs.adoptProvisionalFallback) {
      return {
        status: 'provisional_adopted',
        message: '顧客基盤・活動量が未入力のため、利用者が採用した参考条件（暫定仮説モデル）で試算しています。'
      };
    }

    return {
      status: 'insufficient_data',
      missingPrice: false,
      missingAcquisition: true,
      message: '新規契約数を推定するための基礎情報（既存顧客数、営業活動量、Web流入/体験数、広告予算、または類似実績）が未入力です。根拠のない売上確定を避けるため、該当項目を入力するか、参考条件（暫定仮説）を採用して試算してください。'
    };
  }

  /**
   * 事業情報から保守的・標準的・積極的の予測条件を自動提案する
   */
  function proposeConditions(inputs) {
    const qual = computeQualitativeModifiers(inputs);
    const sufficiency = evaluateDataSufficiency(inputs);
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const exPoolInfo = resolveExistingCustomerPool(inputs);

    // --------------------------------------------------
    // 1. 月間顧客解約率（%/月）の推定
    // 優先順位: 類似実績 > ChartMogul公開統計（属性・単価・規模・特性補正時は推定値区分）
    // --------------------------------------------------
    let churnProposal;
    if (isNum(inputs.simChurnRate) && inputs.simChurnRate >= 0) {
      if (inputs.simChurnRate === 0) {
        churnProposal = {
          key: 'monthlyChurnRate',
          label: '月間顧客解約率',
          unit: '%/月',
          step: 0.1,
          min: 0,
          max: 50,
          values: {
            conservative: 0.5,
            standard: 0,
            aggressive: 0
          },
          basisType: BASIS_TYPES.SIMILAR,
          reason: '類似サービスの平均月間解約率実績（0%）を最優先として標準・積極シナリオへそのまま反映し、保守シナリオのみ将来の解約発生余地として0.5%/月を設定しました。',
          benchmarkIds: [],
          formula: '標準・積極 = 類似実績 0% ／ 保守 = 将来解約発生リスク仮定 0.5%/月',
          assumptions: '類似実績0%が入力されたため0%扱いを維持しています（未入力とは区別）。将来的に解約が発生する可能性を見込む場合は保守側または手動調整をご利用ください。'
        };
      } else {
        const base = clamp(inputs.simChurnRate * qual.churnFactor, 0, 40);
        const hasTraitMod = Math.abs(qual.churnFactor - 1.0) >= 0.02;
        churnProposal = {
          key: 'monthlyChurnRate',
          label: '月間顧客解約率',
          unit: '%/月',
          step: 0.1,
          min: 0,
          max: 50,
          values: {
            conservative: round2(clamp(Math.max(base * 1.35, base + 0.6), 0.2, 50)),
            standard: round2(base),
            aggressive: round2(clamp(base * 0.72, 0.05, 50))
          },
          basisType: BASIS_TYPES.SIMILAR,
          secondaryBasis: hasTraitMod ? BASIS_TYPES.HYPOTHESIS : null,
          reason: `類似サービスの平均月間解約率実績（${inputs.simChurnRate}%）を最優先の基準とし${hasTraitMod ? `、対象サービス特性による補正（×${qual.churnFactor}）を反映` : ''}しました。`,
          benchmarkIds: hasTraitMod ? ['hypothesis_service_traits_modifier'] : [],
          formula: `標準解約率 = 類似実績 ${inputs.simChurnRate}% × サービス特性補正 ${qual.churnFactor}`,
          assumptions: '顧客数ベースの月次解約率（売上ベース解約率ではない）。保守は実績より悪化（×1.35程度）、積極は定着改善（×0.72）をシナリオ変動幅として仮定。'
        };
      }
    } else {
      const bmChurn = BM_LIB.getBaselineMonthlyChurn(inputs.customerType, inputs.monthlyPrice, inputs.customerScale);
      const hasTraitMod = Math.abs(qual.churnFactor - 1.0) >= 0.02;
      const usePureStat = !bmChurn.isAdjusted && !hasTraitMod;
      const std = usePureStat ? bmChurn.standard : clamp(bmChurn.standard * qual.churnFactor, 0.2, 35);
      const cons = (bmChurn.isRawQuartiles && !hasTraitMod)
        ? bmChurn.conservative
        : clamp(bmChurn.conservative * Math.max(1, qual.churnFactor), std + 0.4, 45);
      const agg = (bmChurn.isRawQuartiles && !hasTraitMod)
        ? bmChurn.aggressive
        : clamp(bmChurn.aggressive * Math.min(1, qual.churnFactor), 0.15, Math.max(0.15, std - 0.3));

      const rawStatSummary = `ChartMogul ${bmChurn.rawStat.bandLabel}：中央値 ${bmChurn.rawStat.median}% / 第25百分位 ${bmChurn.rawStat.p25}% / 第75百分位 ${bmChurn.rawStat.p75}%`;
      const fxNote = bmChurn.hasPrice ? `（${bmChurn.exchangeNote}）` : '（単価未入力）';
      const spreadNote = (bmChurn.isRawQuartiles && !hasTraitMod)
        ? '保守的は第75百分位（高解約側）、積極的は第25百分位（低解約側）の公開四分位値をそのまま使用しています。'
        : '保守的・積極的の数値はChartMogul統計の四分位水準や属性傾向を参考に設定したツール独自のシナリオ変動範囲です。';

      churnProposal = {
        key: 'monthlyChurnRate',
        label: '月間顧客解約率',
        unit: '%/月',
        step: 0.1,
        min: 0,
        max: 50,
        values: {
          conservative: round2(cons),
          standard: round2(std),
          aggressive: round2(agg)
        },
        basisType: usePureStat ? BASIS_TYPES.STATISTICS : BASIS_TYPES.STAT_ESTIMATE,
        secondaryBasis: hasTraitMod ? BASIS_TYPES.HYPOTHESIS : null,
        reason: `${rawStatSummary}${fxNote}を参照。${bmChurn.segmentNote}${hasTraitMod ? `さらにサービス特性（${qual.churnReasons.join('・')}）によるヒューリスティック補正（×${qual.churnFactor}）を反映しています。` : ''}`,
        benchmarkIds: hasTraitMod
          ? [...bmChurn.benchmarkIds, 'hypothesis_service_traits_modifier']
          : bmChurn.benchmarkIds,
        formula: usePureStat
          ? `ChartMogul 2026年11月 全2,620社統計（p75 ${cons}% / 中央値 ${std}% / p25 ${agg}%）`
          : `標準解約率 = 属性・ARPA帯推定基準 ${bmChurn.standard}% × 特性補正 ${qual.churnFactor}`,
        assumptions: `前月末の解約可能有効契約数（最低契約期間拘束中を除く）に対する顧客数ベースの月間解約率（年間総売上維持率GRRとは区別）。${spreadNote}${hasTraitMod ? '特性補正部分は実測裏付けのない暫定仮説です。' : ''}`
      };
    }

    // --------------------------------------------------
    // 2. 契約・課金開始までのリードタイム（か月）
    // --------------------------------------------------
    const trialMonths = getConfirmedFreeTrialMonths(inputs);
    let decisionLagStd = 0;
    if (inputs.customerType === 'BtoB') {
      if (inputs.customerScale === 'enterprise') decisionLagStd += 1.5;
      else if (inputs.customerScale === 'smb') decisionLagStd += 0.5;
    }
    if (inputs.easeOfAdoption === 'hard') decisionLagStd += 0.5;

    // 2026年Conversion Reportは「登録後6か月以内の転換率」であるため、カード事前登録不要・不明時は体験後の遅行転換(+0.5か月)を加味
    let postTrialFollowupLag = 0;
    if (inputs.hasFreeTrial === 'yes' && inputs.freeTrialCardRequired !== 'required') {
      postTrialFollowupLag = 0.5;
    }

    const totalExtraLag = decisionLagStd + postTrialFollowupLag;
    const leadStd = round1(clamp(trialMonths + totalExtraLag, trialMonths, 9));
    const leadCons = round1(clamp(leadStd + (inputs.customerType === 'BtoB' ? 1.0 : 0.5), Math.max(0.5, trialMonths), 12));
    const leadAgg = round1(clamp(Math.max(trialMonths, leadStd - 0.5), trialMonths, 9));

    const hasUserTrialSetting = inputs.hasFreeTrial === 'yes' || inputs.hasFreeTrial === 'no';
    const leadTimeProposal = {
      key: 'leadTimeMonths',
      label: '課金開始までのリードタイム',
      unit: 'か月',
      step: 0.5,
      min: 0,
      max: 12,
      values: {
        conservative: leadCons,
        standard: leadStd,
        aggressive: leadAgg
      },
      basisType: BASIS_TYPES.HYPOTHESIS,
      secondaryBasis: hasUserTrialSetting ? BASIS_TYPES.USER_PLAN : null,
      reason: `利用者が指定した無料体験期間（${trialMonths}か月相当）を確定下限としつつ、体験後フォローアップ遅行転換（+${postTrialFollowupLag}か月）および決裁・導入準備期間（+${decisionLagStd}か月）の暫定仮説を加味しました。`,
      benchmarkIds: inputs.hasFreeTrial === 'yes' ? ['chartmogul_conversion_2026', 'fpp3_new_product'] : ['fpp3_new_product'],
      formula: `標準リードタイム = 無料体験(${trialMonths}か月) + 体験後転換遅行(${postTrialFollowupLag}か月) + 決裁準備(${decisionLagStd}か月)（下限=${trialMonths}か月）`,
      assumptions: '見込客獲得から初回有料課金（MRR計上）までの月数ラグ（小数0.5か月等は当月と翌月に按分）。無料体験が「あり」の場合、全シナリオの自動推定下限は設定された無料体験期間を下回りません（手動上書き時は指定値を優先）。また事前引合・紹介における検討ラグ短縮も無料体験期間未満には短縮しません。2026年Conversion Reportの転換率は6か月以内の累計転換であるため、カード事前登録必須以外は+0.5か月の遅行を加味。'
    };

    // --------------------------------------------------
    // 3. 初期の事前引合・テスト導入からの契約獲得数（件）
    // --------------------------------------------------
    const pilots = isNum(inputs.pilotCount) ? inputs.pilotCount : 0;
    const intents = isNum(inputs.purchaseIntentCount) ? inputs.purchaseIntentCount : 0;
    const preInq = isNum(inputs.preInquiries) ? inputs.preInquiries : 0;
    const hasAnyPreInput = isNum(inputs.pilotCount) || isNum(inputs.purchaseIntentCount) || isNum(inputs.preInquiries);

    const preCons = round1(pilots * 0.35 + intents * 0.20 + preInq * 0.08);
    const preStd = round1(pilots * 0.50 + intents * 0.35 + preInq * 0.15);
    const preAgg = round1(pilots * 0.65 + intents * 0.50 + preInq * 0.22);

    const initialPipelineProposal = {
      key: 'initialPipelineWins',
      label: '事前引合・テスト導入からの初期獲得数',
      unit: '件（初期累計）',
      step: 0.5,
      min: 0,
      max: 1000000,
      values: {
        conservative: preCons,
        standard: preStd,
        aggressive: preAgg
      },
      basisType: hasAnyPreInput ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      secondaryBasis: hasAnyPreInput ? BASIS_TYPES.MEASURED : null,
      reason: hasAnyPreInput
        ? `販売前のテスト導入（${pilots}件）・購入意向（${intents}件）・事前問合せ（${preInq}件）に対し、表明意向と実契約の乖離を考慮した段階別転換率を適用しました。`
        : '事前問い合わせ・購入意向・テスト導入が未入力（または0件）のため0件としています。',
      benchmarkIds: ['fpp3_new_product', 'hypothesis_prelaunch_pipeline'],
      formula: 'テスト導入×50% + 購入意向×35% + 事前問合せ×15%（標準シナリオ）',
      assumptions: '販売開始後1〜4か月目（無料体験期間を下限としつつ検討ラグを半減したリードタイム適用後）に初動集中型で順次有料契約化する想定。事前3項目および既存顧客追加販売の対象母数に同一顧客を重複入力しない前提。'
    };

    // --------------------------------------------------
    // 4. 既存適合顧客への累計導入率（%）
    // --------------------------------------------------
    const existingActive = channels.includes('existing_upsell') && exPoolInfo.known && exPoolInfo.pool > 0;
    let exRateStd = 15.0 * qual.convFactor;
    let exRateCons = 8.0 * Math.min(1, qual.convFactor);
    let exRateAgg = 25.0 * Math.max(1, qual.convFactor);
    let exBasis = BASIS_TYPES.HYPOTHESIS;
    let exSecondaryBasis = null;
    let exReason = '';

    if (isNum(inputs.simExistingSalesRate) && inputs.simExistingSalesRate >= 0) {
      exBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simExistingSalesRate === 0) {
        exRateCons = 0;
        exRateStd = 0;
        exRateAgg = 2.0;
        exReason = '類似サービスの既存顧客導入率実績（0%）を優先適用しました（標準・保守0%、積極のみ改善余地2.0%を暫定設定）。';
      } else {
        exRateStd = clamp(inputs.simExistingSalesRate * qual.convFactor, 0.1, 95);
        exRateCons = clamp(exRateStd * 0.6, 0.1, 95);
        exRateAgg = clamp(exRateStd * 1.35, 0.2, 100);
        exSecondaryBasis = Math.abs(qual.convFactor - 1.0) >= 0.02 ? BASIS_TYPES.HYPOTHESIS : null;
        exReason = `類似サービスの既存顧客導入実績率（${inputs.simExistingSalesRate}%）を優先参照し、特性補正（×${qual.convFactor}）を反映しました。`;
      }
    } else if (isNum(inputs.simExistingSalesCount) && inputs.simExistingSalesCount >= 0 && isNum(inputs.simTargetCustomers) && inputs.simTargetCustomers > 0) {
      exBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simExistingSalesCount === 0) {
        exRateCons = 0;
        exRateStd = 0;
        exRateAgg = 2.0;
        exReason = `類似サービスの販売実績（0件÷対象${inputs.simTargetCustomers}件＝0%）を優先適用しました（標準・保守0%、積極のみ2.0%を暫定設定）。`;
      } else {
        const impliedRate = (inputs.simExistingSalesCount / inputs.simTargetCustomers) * 100;
        exRateStd = clamp(impliedRate * qual.convFactor, 0.1, 95);
        exRateCons = clamp(exRateStd * 0.6, 0.1, 95);
        exRateAgg = clamp(exRateStd * 1.35, 0.2, 100);
        exSecondaryBasis = Math.abs(qual.convFactor - 1.0) >= 0.02 ? BASIS_TYPES.HYPOTHESIS : null;
        exReason = `類似サービスの販売実績（${inputs.simExistingSalesCount}件÷対象${inputs.simTargetCustomers}件＝${round1(impliedRate)}%）を基準に設定しました。`;
      }
    } else if (!channels.includes('existing_upsell')) {
      exRateStd = 0;
      exRateCons = 0;
      exRateAgg = 0;
      exBasis = BASIS_TYPES.USER_PLAN;
      exReason = '販売チャネル「既存顧客への追加販売」が選択されていないため0%としています。';
    } else if (!exPoolInfo.known) {
      exBasis = BASIS_TYPES.INSUFFICIENT;
      exReason = '「既存顧客への追加販売」が選択されていますが、既存取引顧客数・適合顧客数が未入力のため獲得件数を確定できません。';
    } else if (exPoolInfo.pool === 0) {
      exRateStd = 0;
      exRateCons = 0;
      exRateAgg = 0;
      exBasis = BASIS_TYPES.USER_PLAN;
      exReason = '対象となる適合既存顧客数が0件と入力されているため0%としています。';
    } else {
      exReason = `${exPoolInfo.note}（${exPoolInfo.pool}件）に対する36か月累計クロスセル導入率の暫定仮説（基準15%×環境特性補正${qual.convFactor}）です。`;
    }

    const existingAdoptionProposal = {
      key: 'existingAdoptionRate',
      label: '既存適合顧客への累計導入率',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      values: {
        conservative: existingActive || exBasis === BASIS_TYPES.SIMILAR ? round1(clamp(exRateCons, 0, 100)) : 0,
        standard: existingActive || exBasis === BASIS_TYPES.SIMILAR ? round1(clamp(exRateStd, 0, 100)) : 0,
        aggressive: existingActive || exBasis === BASIS_TYPES.SIMILAR ? round1(clamp(exRateAgg, 0, 100)) : 0
      },
      basisType: exBasis,
      secondaryBasis: exSecondaryBasis,
      reason: exReason,
      benchmarkIds: exBasis === BASIS_TYPES.SIMILAR ? [] : ['hypothesis_existing_cross_sell'],
      formula: `既存顧客累計獲得目標 = 適合既存顧客数(${exPoolInfo.pool ?? '未入力'}件) × 累計導入率（上限は適合顧客数）`,
      assumptions: 'リリース直後の案内で初動3〜9か月に契約が集中し、未導入の残存顧客減少に伴い毎月減衰（既存顧客総数を絶対に超過しない構造）。'
    };

    // --------------------------------------------------
    // 5. 直接営業（電話・訪問）の商談化率（%）と商談契約率（%）
    // --------------------------------------------------
    const directSelected = channels.includes('direct_sales');
    let meetStd = clamp(8.0 * qual.convFactor, 1.0, 40);
    let meetCons = clamp(5.0 * Math.min(1, qual.convFactor), 0.5, 30);
    let meetAgg = clamp(13.0 * Math.max(1, qual.convFactor), 2.0, 55);

    let closeStd = clamp(20.0 * qual.convFactor, 2.0, 70);
    let closeCons = clamp(12.0 * Math.min(1, qual.convFactor), 1.0, 55);
    let closeAgg = clamp(28.0 * Math.max(1, qual.convFactor), 4.0, 80);
    let salesBasis = directSelected ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN;
    let salesSecondaryBasis = null;
    let salesCloseReason = directSelected
      ? `有効商談から契約に至る成約率の暫定仮説（基準20%×環境特性補正${qual.convFactor}）です。`
      : '「電話・訪問営業」チャネル未選択のため計算対象外です。';

    if (isNum(inputs.simSalesCloseRate) && inputs.simSalesCloseRate >= 0) {
      salesBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simSalesCloseRate === 0) {
        closeCons = 0;
        closeStd = 0;
        closeAgg = 3.0;
        salesCloseReason = '類似サービスの営業成約率実績（0%）を優先適用しました（標準・保守0%、積極のみ改善余地3.0%を暫定設定）。';
      } else {
        closeStd = clamp(inputs.simSalesCloseRate * qual.convFactor, 0.5, 85);
        closeCons = clamp(closeStd * 0.65, 0.2, 75);
        closeAgg = clamp(closeStd * 1.3, 1.0, 90);
        salesSecondaryBasis = Math.abs(qual.convFactor - 1.0) >= 0.02 ? BASIS_TYPES.HYPOTHESIS : null;
        salesCloseReason = `類似サービスの営業成約率実績（${inputs.simSalesCloseRate}%）を優先適用しました。`;
      }
    }

    const directMeetingProposal = {
      key: 'directMeetingRate',
      label: '直接営業の商談化率（対アプローチ数）',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      values: {
        conservative: round1(meetCons),
        standard: round1(meetStd),
        aggressive: round1(meetAgg)
      },
      basisType: directSelected ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      reason: directSelected
        ? `月間営業アプローチ件数から有効商談に至る割合の暫定仮説（基準8%×環境特性補正${qual.convFactor}）です。`
        : '「電話・訪問営業」チャネル未選択のため計算対象外です。',
      benchmarkIds: ['hypothesis_direct_sales_funnel'],
      formula: '月間商談数 = 月間営業件数 × 商談化率（分母：営業アプローチ件数）',
      assumptions: '営業件数が未入力で担当者数のみ入力されている場合は、1人あたり月40件のアプローチを暫定仮定。'
    };

    const directCloseProposal = {
      key: 'directCloseRate',
      label: '直接営業の商談→契約率（対商談数）',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      values: {
        conservative: round1(closeCons),
        standard: round1(closeStd),
        aggressive: round1(closeAgg)
      },
      basisType: salesBasis,
      secondaryBasis: salesSecondaryBasis,
      reason: salesCloseReason,
      benchmarkIds: salesBasis === BASIS_TYPES.SIMILAR ? [] : ['hypothesis_direct_sales_funnel'],
      formula: '直接営業月間獲得数 = 月間商談数 × 商談契約率（分母：有効商談数）',
      assumptions: 'アプローチ全体に対する通し契約率ではなく「商談化した案件」を分母とする第2段階転換率。'
    };

    // --------------------------------------------------
    // 6. 無料体験→有料転換率（%）
    // --------------------------------------------------
    const bmTrial = BM_LIB.getBaselineTrialConversion(inputs.hasFreeTrial, inputs.freeTrialCardRequired, inputs.customerType);
    const visitorRates = BM_LIB.getVisitorToTrialRates(inputs.freeTrialCardRequired);
    const hasTrialTraitMod = Math.abs(qual.convFactor - 1.0) >= 0.02;

    let trialConvStd = clamp(bmTrial.standard * qual.convFactor, 0.5, 80);
    let trialConvCons = clamp(bmTrial.conservative * Math.min(1, qual.convFactor), 0.3, 70);
    let trialConvAgg = clamp(bmTrial.aggressive * Math.max(1, qual.convFactor), 1.0, 85);
    let trialBasis = BASIS_TYPES.STAT_ESTIMATE;
    let trialSecondaryBasis = hasTrialTraitMod ? BASIS_TYPES.HYPOTHESIS : null;
    let trialBenchmarkIds = hasTrialTraitMod
      ? ['chartmogul_conversion_2026', 'hypothesis_service_traits_modifier']
      : ['chartmogul_conversion_2026'];
    let trialReason = `ChartMogul & ProductLed「The SaaS Conversion Report (2026)」（200製品・登録後6か月以内の有料転換率）の${bmTrial.tierLabel}を基準とし${hasTrialTraitMod ? `、定性特性補正（×${qual.convFactor}）を加味し` : ''}ました。`;
    let trialFormula = `標準有料転換率 = 調査基準値 ${bmTrial.standard}% × 特性補正 ${qual.convFactor}`;

    if (isNum(inputs.simTrialConvRate) && inputs.simTrialConvRate >= 0) {
      trialBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simTrialConvRate === 0) {
        trialConvCons = 0;
        trialConvStd = 0;
        trialConvAgg = 2.0;
        trialSecondaryBasis = null;
        trialBenchmarkIds = [];
        trialReason = '類似サービスの無料体験→有料転換率実績（0%）を外部統計より優先して適用しました（標準・保守0%、積極のみ改善余地2.0%を暫定設定）。';
        trialFormula = '標準・保守 = 類似実績 0% ／ 積極 = 改善余地仮定 2.0%';
      } else {
        trialConvStd = clamp(inputs.simTrialConvRate * qual.convFactor, 0.5, 85);
        trialConvCons = clamp(trialConvStd * 0.68, 0.2, 75);
        trialConvAgg = clamp(trialConvStd * 1.32, 1.0, 90);
        trialSecondaryBasis = hasTrialTraitMod ? BASIS_TYPES.HYPOTHESIS : null;
        trialBenchmarkIds = hasTrialTraitMod ? ['hypothesis_service_traits_modifier'] : [];
        trialReason = `類似サービスの無料体験→有料転換率実績（${inputs.simTrialConvRate}%）を外部統計より優先して適用しました。`;
        trialFormula = `標準有料転換率 = 類似実績 ${inputs.simTrialConvRate}% × 特性補正 ${qual.convFactor}`;
      }
    }

    const trialConversionProposal = {
      key: 'trialConversionRate',
      label: '無料体験からの有料転換率',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      values: {
        conservative: round1(trialConvCons),
        standard: round1(trialConvStd),
        aggressive: round1(trialConvAgg)
      },
      basisType: trialBasis,
      secondaryBasis: trialSecondaryBasis,
      reason: trialReason,
      benchmarkIds: trialBenchmarkIds,
      formula: trialFormula,
      assumptions: `分母は無料体験登録者数（2026年調査における「登録後6か月以内の有料転換率」）。積極は上位25%水準、保守は50%水準を下回るシナリオ範囲を参考設定。SEO・Webの「月間無料体験登録数」およびWeb訪問数からの体験登録（基準 ${visitorRates.label}）に適用し、Web広告等のリード数分母には適用しません。`
    };

    // --------------------------------------------------
    // 7. 問い合わせ・リードからの契約率（%）
    // --------------------------------------------------
    const inqStd = round1(clamp(20.0 * qual.convFactor, 3.0, 65));
    const inqCons = round1(clamp(12.0 * Math.min(1, qual.convFactor), 1.5, 50));
    const inqAgg = round1(clamp(28.0 * Math.max(1, qual.convFactor), 5.0, 75));

    const inquiryConversionProposal = {
      key: 'inquiryConversionRate',
      label: '問い合わせ・リードからの契約率',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      values: {
        conservative: inqCons,
        standard: inqStd,
        aggressive: inqAgg
      },
      basisType: BASIS_TYPES.HYPOTHESIS,
      reason: `資料請求・問い合わせ・広告獲得リード・展示会名刺・メール反応リードから契約に至る転換率の暫定仮説（基準20%×環境特性補正${qual.convFactor}）です。`,
      benchmarkIds: ['hypothesis_inbound_channels'],
      formula: 'リード経由契約数 = 月間獲得リード・問合せ数 × 問い合わせ・リード契約率（Web広告は 月間広告予算 ÷ 想定リード獲得単価CPL × 本契約率）',
      assumptions: '分母は顕在問い合わせ・獲得リード数（無料体験登録者数とは区別）。Web問い合わせ、Web広告（予算÷想定リード獲得単価CPL）、セミナー見込リード（×0.7補正）、メール反応リードに適用。SEO/Webでは「無料体験登録数＞問い合わせ数＞Web訪問数」の優先順で最も直接的な入力指標1つを使用し重複計上を防止。'
    };

    // --------------------------------------------------
    // 8. 紹介・口コミ月間発生率（対有効契約数 %/月）
    // --------------------------------------------------
    const referralSelected = channels.includes('referral');
    const refStd = referralSelected ? round2(0.35 * qual.convFactor) : 0;
    const refCons = referralSelected ? round2(0.15 * Math.min(1, qual.convFactor)) : 0;
    const refAgg = referralSelected ? round2(0.70 * Math.max(1, qual.convFactor)) : 0;

    const referralProposal = {
      key: 'referralMonthlyRate',
      label: '既存契約からの月間紹介発生率',
      unit: '%/月',
      step: 0.05,
      min: 0,
      max: 10,
      values: {
        conservative: refCons,
        standard: refStd,
        aggressive: refAgg
      },
      basisType: referralSelected ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      reason: referralSelected
        ? '「顧客紹介・口コミ」選択に伴い、前月末有効契約数に対する控えめな月次紹介成約率（標準0.35%/月：年間約4%相当）を暫定仮説として設定しました。'
        : '「顧客紹介・口コミ」チャネル未選択のため、根拠のない口コミ効果は0%としています。',
      benchmarkIds: ['hypothesis_inbound_channels'],
      formula: '当月紹介獲得数 = 前月末有効契約数 × 月間紹介発生率 × 市場未飽和係数',
      assumptions: '過大なバイラル成長を避けるため年数%相当に抑制。市場飽和に近づくにつれ自然減衰。'
    };

    // --------------------------------------------------
    // 9. 新規獲得活動の年間推移率（%/年）
    // --------------------------------------------------
    let trendBase = 0;
    if (inputs.activityTrend === 'expand') trendBase += 18;
    else if (inputs.activityTrend === 'shrink') trendBase -= 20;
    else if (inputs.activityTrend === 'maintain') trendBase += 0;

    if (inputs.marketGrowth === 'growing') trendBase += 6;
    else if (inputs.marketGrowth === 'shrinking') trendBase -= 10;

    const trendStd = round1(clamp(trendBase, -50, 60));
    const trendCons = round1(clamp(trendBase - 10, -60, 40));
    const trendAgg = round1(clamp(trendBase + 15, -40, 80));

    const trendProposal = {
      key: 'annualAcquisitionTrend',
      label: '新規顧客獲得ペースの年間推移率',
      unit: '%/年',
      step: 1,
      min: -80,
      max: 150,
      values: {
        conservative: trendCons,
        standard: trendStd,
        aggressive: trendAgg
      },
      basisType: BASIS_TYPES.HYPOTHESIS,
      reason: `利用者が選択した活動方針（${labelActivityTrend(inputs.activityTrend)}）および市場成長傾向（${labelMarketGrowth(inputs.marketGrowth)}）に対し、ツール内の年間推移率仮説（拡大+18%・維持0%・縮小-20%、市場成長+6%・縮小-10%）を割り当てた暫定仮説です。`,
      benchmarkIds: ['hypothesis_inbound_channels', 'fpp3_new_product'],
      formula: 'tか月目の活動推移係数 = max(0.2, 1 + (年間推移率/100) × (t/12)) ※指数爆発させない線形・飽和減衰モデル',
      assumptions: '利用者は定性方針のみ選択しており数値（+18%/年等）の統計的裏付けや計画入力値ではないため暫定仮説として分類。毎月の複利指数成長ではなく、年次の緩やかな体制変化と市場飽和上限を組み合わせて適用。'
    };

    const proposals = {
      initialPipelineWins: initialPipelineProposal,
      existingAdoptionRate: existingAdoptionProposal,
      directMeetingRate: directMeetingProposal,
      directCloseRate: directCloseProposal,
      trialConversionRate: trialConversionProposal,
      inquiryConversionRate: inquiryConversionProposal,
      referralMonthlyRate: referralProposal,
      annualAcquisitionTrend: trendProposal,
      monthlyChurnRate: churnProposal,
      leadTimeMonths: leadTimeProposal
    };

    return {
      sufficiency,
      qualitativeModifiers: qual,
      existingCustomerPool: exPoolInfo,
      proposals
    };
  }

  function labelActivityTrend(v) {
    return { shrink: '縮小', maintain: '維持', expand: '拡大', unknown: '不明' }[v] || '不明';
  }

  function labelMarketGrowth(v) {
    return { shrinking: '縮小', flat: '横ばい', growing: '成長', unknown: '不明' }[v] || '不明';
  }

  /**
   * 自動提案値と手動上書き値（manualOverrides）をマージして各シナリオの有効パラメータを確定する
   * manualOverrides 形式: { [paramKey]: { conservative?: number, standard?: number, aggressive?: number } }
   * さらに任意で baseExternalMonthlyNew（新規顧客からの月間基準獲得数の直接上書き）もサポート
   */
  function resolveEffectiveParameters(inputs, proposalBundle, manualOverrides) {
    const overrides = manualOverrides || {};
    const resolved = { conservative: {}, standard: {}, aggressive: {} };
    const overrideFlags = {};

    for (const key of Object.keys(proposalBundle.proposals)) {
      const prop = proposalBundle.proposals[key];
      overrideFlags[key] = { conservative: false, standard: false, aggressive: false };
      for (const sc of SCENARIO_KEYS) {
        const ov = overrides[key] && isNum(overrides[key][sc]) ? overrides[key][sc] : null;
        if (ov !== null) {
          resolved[sc][key] = clamp(ov, prop.min, prop.max);
          overrideFlags[key][sc] = true;
        } else {
          resolved[sc][key] = prop.values[sc];
        }
      }
    }

    // 新規顧客からの月間基準獲得数の直接上書き（任意）
    overrideFlags.baseExternalMonthlyNew = { conservative: false, standard: false, aggressive: false };
    for (const sc of SCENARIO_KEYS) {
      const ov = overrides.baseExternalMonthlyNew && isNum(overrides.baseExternalMonthlyNew[sc])
        ? Math.max(0, overrides.baseExternalMonthlyNew[sc])
        : null;
      resolved[sc].baseExternalMonthlyNewOverride = ov;
      if (ov !== null) overrideFlags.baseExternalMonthlyNew[sc] = true;
    }

    return { resolved, overrideFlags };
  }

  /**
   * チャネル入力値と転換率パラメータから、新規顧客（外部）の月間基準獲得数と内訳を計算する
   */
  function computeChannelMonthlyBase(inputs, scParams, scenarioKey, sufficiencyStatus) {
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];

    // 1. 直接営業（電話・訪問）
    let directMonthly = 0;
    let directCallsUsed = 0;
    let directSourceNote = '未選択';
    if (channels.includes('direct_sales')) {
      if (isNum(inputs.simSalesMonthlyWins) && inputs.simSalesMonthlyWins >= 0 && !isNum(inputs.monthlySalesCalls) && !isNum(inputs.salesReps)) {
        const mult = scenarioKey === 'conservative' ? 0.7 : scenarioKey === 'aggressive' ? 1.3 : 1.0;
        directMonthly = inputs.simSalesMonthlyWins * mult;
        directSourceNote = `類似サービスの営業月間獲得実績（${inputs.simSalesMonthlyWins}件/月）`;
      } else {
        if (isNum(inputs.monthlySalesCalls)) {
          directCallsUsed = inputs.monthlySalesCalls;
          directSourceNote = `月間営業件数 ${directCallsUsed}件`;
        } else if (isNum(inputs.salesReps) && inputs.salesReps >= 0) {
          directCallsUsed = inputs.salesReps * 40; // 1人月40件アプローチの暫定仮説
          directSourceNote = `営業担当者 ${inputs.salesReps}名（暫定40件/月・人）`;
        }
        const meetings = directCallsUsed * (scParams.directMeetingRate / 100);
        directMonthly = meetings * (scParams.directCloseRate / 100);
      }
    }

    // 2. SEO・Webサイト（最も直接的な入力1つのみ使用し二重計上しない）
    let seoMonthly = 0;
    let seoSourceNote = '未選択';
    if (channels.includes('seo_web')) {
      if (isNum(inputs.monthlyFreeTrials)) {
        seoMonthly = inputs.monthlyFreeTrials * (scParams.trialConversionRate / 100);
        seoSourceNote = `月間無料体験登録 ${inputs.monthlyFreeTrials}件 × 有料転換率 ${scParams.trialConversionRate}%`;
      } else if (isNum(inputs.monthlyWebInquiries)) {
        seoMonthly = inputs.monthlyWebInquiries * (scParams.inquiryConversionRate / 100);
        seoSourceNote = `月間Web問合せ ${inputs.monthlyWebInquiries}件 × 問合せ契約率 ${scParams.inquiryConversionRate}%`;
      } else if (isNum(inputs.monthlyWebVisits)) {
        const vRates = BM_LIB.getVisitorToTrialRates(inputs.freeTrialCardRequired);
        const visitToLeadRate = inputs.hasFreeTrial === 'yes'
          ? (vRates[scenarioKey] ?? vRates.standard)
          : (scenarioKey === 'conservative' ? 0.008 : scenarioKey === 'aggressive' ? 0.018 : 0.012);
        const convRate = inputs.hasFreeTrial === 'yes'
          ? (scParams.trialConversionRate / 100)
          : (scParams.inquiryConversionRate / 100);
        seoMonthly = inputs.monthlyWebVisits * visitToLeadRate * convRate;
        seoSourceNote = `月間Web訪問 ${inputs.monthlyWebVisits}件 × 登録/問合せ率 ${(visitToLeadRate * 100).toFixed(1)}% × 転換率`;
      } else {
        seoSourceNote = 'Web訪問数・問合せ数・体験登録数が未入力';
      }
    }

    // 3. Web広告（広告予算÷想定リード獲得単価CPL×問い合わせ・リード契約率）
    let adsMonthly = 0;
    let adsSourceNote = '未選択';
    if (channels.includes('web_ads')) {
      if (isNum(inputs.monthlyAdBudget) && inputs.monthlyAdBudget > 0) {
        const price = isNum(inputs.monthlyPrice) ? Math.max(0, inputs.monthlyPrice) : 5000;
        const baseCpl = inputs.customerType === 'BtoC'
          ? clamp(price * 1.2, 2500, 12000)
          : inputs.customerType === 'BtoB'
            ? clamp(Math.max(9000, price * 1.8), 9000, 45000)
            : clamp(Math.max(6000, price * 1.5), 6000, 35000);
        const cpl = scenarioKey === 'conservative' ? baseCpl * 1.35 : scenarioKey === 'aggressive' ? baseCpl * 0.75 : baseCpl;
        const estimatedLeads = inputs.monthlyAdBudget / cpl;
        const convRate = scParams.inquiryConversionRate / 100;
        adsMonthly = estimatedLeads * convRate;
        adsSourceNote = `月間広告予算 ${inputs.monthlyAdBudget.toLocaleString()}円 ÷ 想定リード単価 ${Math.round(cpl).toLocaleString()}円 × 問い合わせ・リード契約率 ${scParams.inquiryConversionRate}%`;
      } else if (inputs.monthlyAdBudget === 0) {
        adsSourceNote = '月間広告予算 0円';
      } else {
        adsSourceNote = '月間広告予算が未入力';
      }
    }

    // 4. セミナー・展示会
    let seminarMonthly = 0;
    if (channels.includes('seminar') && isNum(inputs.annualSeminars) && inputs.annualSeminars > 0) {
      const leadsPerEvent = isNum(inputs.seminarLeadsPerEvent) && inputs.seminarLeadsPerEvent >= 0
        ? inputs.seminarLeadsPerEvent
        : (inputs.customerType === 'BtoB' ? 15 : inputs.customerType === 'BtoC' ? 25 : 20);
      const monthlyLeads = (inputs.annualSeminars / 12) * leadsPerEvent;
      seminarMonthly = monthlyLeads * (scParams.inquiryConversionRate / 100) * 0.7; // 展示会名刺は能動問合せより温度感を0.7倍補正
    }

    // 5. 販売代理店
    let partnerMonthly = 0;
    if (channels.includes('partner') && isNum(inputs.partnerCount) && inputs.partnerCount > 0) {
      const winsPerPartner = scenarioKey === 'conservative' ? 0.25 : scenarioKey === 'aggressive' ? 0.85 : 0.50;
      partnerMonthly = inputs.partnerCount * winsPerPartner;
    }

    // 6. メール・メルマガ（配信リスト上限は月次ループ側でも管理）
    let emailMonthly = 0;
    if (channels.includes('email') && isNum(inputs.emailListCount) && inputs.emailListCount > 0) {
      // 月間クリック・反応率 1.2% × 問合せ・リード契約率
      const reactRate = scenarioKey === 'conservative' ? 0.007 : scenarioKey === 'aggressive' ? 0.018 : 0.012;
      emailMonthly = inputs.emailListCount * reactRate * (scParams.inquiryConversionRate / 100);
    }

    // 7. 類似サービスの月間新規実績のみ入力され、個別チャネル数値が未入力の場合の補完
    const hasEnteredExternalChannelInput =
      (channels.includes('direct_sales') && (isNum(inputs.monthlySalesCalls) || isNum(inputs.salesReps) || isNum(inputs.simSalesMonthlyWins))) ||
      (channels.includes('seo_web') && (isNum(inputs.monthlyFreeTrials) || isNum(inputs.monthlyWebInquiries) || isNum(inputs.monthlyWebVisits))) ||
      (channels.includes('web_ads') && isNum(inputs.monthlyAdBudget)) ||
      (channels.includes('seminar') && isNum(inputs.annualSeminars)) ||
      (channels.includes('partner') && isNum(inputs.partnerCount)) ||
      (channels.includes('email') && isNum(inputs.emailListCount));

    let similarFallbackMonthly = 0;
    const rawChannelSum = directMonthly + seoMonthly + adsMonthly + seminarMonthly + partnerMonthly + emailMonthly;
    if (!hasEnteredExternalChannelInput && rawChannelSum === 0) {
      if (isNum(inputs.simMonthlyNew) && inputs.simMonthlyNew >= 0) {
        const mult = scenarioKey === 'conservative' ? 0.7 : scenarioKey === 'aggressive' ? 1.3 : 1.0;
        similarFallbackMonthly = inputs.simMonthlyNew * mult;
      } else if (isNum(inputs.simFirstYearNew) && inputs.simFirstYearNew >= 0) {
        const mult = scenarioKey === 'conservative' ? 0.7 : scenarioKey === 'aggressive' ? 1.3 : 1.0;
        similarFallbackMonthly = (inputs.simFirstYearNew / 12) * mult;
      } else if (sufficiencyStatus === 'provisional_adopted') {
        // 情報不足時に利用者が明示的に「暫定仮説を採用して試算」を押した場合のみ参考値を使用
        const baseProv = inputs.customerType === 'BtoC' ? 15 : inputs.customerType === 'BtoB' ? 4 : 6;
        similarFallbackMonthly = scenarioKey === 'conservative' ? baseProv * 0.5 : scenarioKey === 'aggressive' ? baseProv * 1.6 : baseProv;
      }
    }

    // 営業（アウトバウンド）とWeb・広告（インバウンド）併用時の重複調整（同一見込客への二重計上防止）
    const outboundPart = directMonthly + emailMonthly;
    const inboundPart = seoMonthly + adsMonthly + seminarMonthly;
    let overlapDiscount = 0;
    if (outboundPart > 0 && inboundPart > 0) {
      overlapDiscount = Math.min(outboundPart, inboundPart) * 0.12; // 12%の重複接触控除
    }

    const autoExternalMonthly = Math.max(
      0,
      outboundPart + inboundPart + partnerMonthly + similarFallbackMonthly - overlapDiscount
    );

    const effectiveExternalMonthly = isNum(scParams.baseExternalMonthlyNewOverride)
      ? scParams.baseExternalMonthlyNewOverride
      : autoExternalMonthly;

    const overrideRatio = autoExternalMonthly > 0 && isNum(scParams.baseExternalMonthlyNewOverride)
      ? scParams.baseExternalMonthlyNewOverride / autoExternalMonthly
      : 1;

    return {
      directMonthly: directMonthly * overrideRatio,
      seoMonthly: seoMonthly * overrideRatio,
      adsMonthly: adsMonthly * overrideRatio,
      seminarMonthly: seminarMonthly * overrideRatio,
      partnerMonthly: partnerMonthly * overrideRatio,
      emailMonthly: emailMonthly * overrideRatio,
      similarFallbackMonthly: similarFallbackMonthly * overrideRatio,
      overlapDiscount: overlapDiscount * overrideRatio,
      autoExternalMonthly,
      effectiveExternalMonthly,
      notes: {
        directSourceNote,
        seoSourceNote,
        adsSourceNote,
        hasOverlapAdjustment: overlapDiscount > 0
      }
    };
  }

  /**
   * リードタイム（小数対応、例 0.5, 1.0, 1.5 か月）に応じて見込獲得配列を有料課金開始月へシフトする
   */
  function applyLeadTimeShift(rawMonthlyArray, leadTimeMonths) {
    const n = rawMonthlyArray.length;
    const out = new Array(n).fill(0);
    const L = Math.max(0, Number(leadTimeMonths) || 0);
    const whole = Math.floor(L);
    const frac = L - whole;

    for (let t = 0; t < n; t++) {
      const val = rawMonthlyArray[t];
      if (val <= 0) continue;
      if (t + whole < n) {
        out[t + whole] += val * (1 - frac);
      }
      if (frac > 0 && t + whole + 1 < n) {
        out[t + whole + 1] += val * frac;
      }
    }
    return out;
  }

  /**
   * 単一シナリオの36か月契約・売上シミュレーション（原価・目標には一切依存しない）
   */
  function simulateScenarioRevenue(inputs, scParams, scenarioKey, proposalBundle) {
    const sufficiency = proposalBundle.sufficiency;
    const hasPrice = isNum(inputs.monthlyPrice);
    const isInsufficient = !hasPrice || (
      sufficiency.status === 'insufficient_data' &&
      !isNum(scParams.baseExternalMonthlyNewOverride) &&
      scParams.initialPipelineWins === 0 &&
      scParams.existingAdoptionRate === 0
    );

    const price = Math.max(0, Number(inputs.monthlyPrice) || 0);

    // 市場規模上限と占有率分母（未入力 null と 0件を明確に区別）
    const totalMarket = isNum(inputs.totalMarketSize) ? Math.max(0, inputs.totalMarketSize) : null;
    const targetMarket = isNum(inputs.targetMarketSize) ? Math.max(0, inputs.targetMarketSize) : null;
    const marketCeiling = totalMarket !== null && targetMarket !== null
      ? Math.min(totalMarket, targetMarket)
      : (targetMarket ?? totalMarket ?? Infinity);
    const shareDenominator = totalMarket ?? targetMarket ?? null;
    const shareDenominatorType = totalMarket !== null ? '総市場比' : (targetMarket !== null ? '販売対象市場比' : null);

    // 既存顧客の上限母数
    const exPoolInfo = proposalBundle.existingCustomerPool;
    const existingHardCap = exPoolInfo.known
      ? (isNum(exPoolInfo.rawCap) ? exPoolInfo.rawCap : exPoolInfo.pool)
      : 0;
    const existingBasePool = exPoolInfo.known ? exPoolInfo.pool : 0;
    const targetExistingTotal = Math.min(
      existingHardCap,
      existingBasePool * (clamp(scParams.existingAdoptionRate, 0, 100) / 100)
    );

    // 初動集中型ウェイト（事前引合: 4か月集中、既存顧客追加販売: 初動集中＋残存母数減衰）
    const prelaunchWeights = [0.42, 0.30, 0.18, 0.10];
    const rawPrelaunch = new Array(36).fill(0);
    for (let i = 0; i < prelaunchWeights.length; i++) {
      rawPrelaunch[i] = Math.max(0, scParams.initialPipelineWins) * prelaunchWeights[i];
    }

    // 既存顧客への追加販売（初動1〜6か月に告知集中、累計がtargetExistingTotalおよびexistingHardCapを絶対超えない）
    const rawExisting = new Array(36).fill(0);
    let cumExistingPlanned = 0;
    // 36か月でtargetExistingTotalに到達する初動集中ハザード配列
    const rawExShape = Array.from({ length: 36 }, (_, t) => {
      if (t === 0) return 0.22;
      if (t === 1) return 0.20;
      if (t === 2) return 0.14;
      if (t < 6) return 0.07;
      if (t < 12) return 0.025;
      return 0.008 * Math.pow(0.94, t - 12);
    });
    const shapeSum = rawExShape.reduce((a, b) => a + b, 0);
    for (let t = 0; t < 36; t++) {
      const remaining = Math.max(0, existingHardCap - cumExistingPlanned);
      const planned = Math.min(remaining, targetExistingTotal * (rawExShape[t] / shapeSum));
      rawExisting[t] = planned;
      cumExistingPlanned += planned;
    }

    // リードタイムシフト（無料体験・導入審査期間）
    // テスト導入・事前引合は検討期間を半分として扱うが、無料体験期間が設定されている場合は体験期間未満に短縮しない
    const trialMonthsFloor = getConfirmedFreeTrialMonths(inputs);
    const leadMonths = Math.max(0, Number(scParams.leadTimeMonths) || 0);
    const shortenedLead = leadMonths >= trialMonthsFloor
      ? trialMonthsFloor + (leadMonths - trialMonthsFloor) * 0.5
      : leadMonths;
    const shiftedPrelaunch = applyLeadTimeShift(rawPrelaunch, shortenedLead);
    const shiftedExisting = applyLeadTimeShift(rawExisting, leadMonths);

    // 新規顧客（チャネル別基準値）
    const channelBase = computeChannelMonthlyBase(inputs, scParams, scenarioKey, sufficiency.status);

    // 営業リスト上限・メールリスト上限管理
    const salesListCap = isNum(inputs.salesLeadListSize) && inputs.salesLeadListSize >= 0 ? inputs.salesLeadListSize : Infinity;
    const emailListCap = isNum(inputs.emailListCount) && inputs.emailListCount >= 0 ? inputs.emailListCount : Infinity;
    let cumDirectWins = 0;
    let cumEmailWins = 0;

    // 外部新規獲得（月別の獲得発生 → リードタイムシフトは月次ループ内のパイプラインキューで処理し市場飽和と紹介を正確に反映）
    const leadWhole = Math.floor(leadMonths);
    const leadFrac = leadMonths - leadWhole;
    const pendingExternalPaid = new Array(48).fill(0);
    const pendingReferralPaid = new Array(48).fill(0);

    // コホート配列（最低契約期間の解約制約を正確に判定するため契約開始月別に保持）
    const minTerm = Math.max(0, Math.round(Number(inputs.minContractMonths) || 0));
    const monthlyChurnProb = clamp(scParams.monthlyChurnRate / 100, 0, 1);

    let initialCohort = Math.min(Math.max(0, Number(inputs.initialContracts) || 0), marketCeiling);
    const monthlyCohorts = new Array(36).fill(0); // monthlyCohorts[startMonthIdx] = 残存契約数

    let cumulativeRevenue = 0;
    let cumulativeExistingActual = 0;
    const months = [];

    for (let t = 0; t < 36; t++) {
      const prevActive = initialCohort + monthlyCohorts.reduce((a, b) => a + b, 0);

      // 1. 当月解約数の計算（最低契約期間考慮）
      let churn = 0;
      if (initialCohort > 0) {
        const c0 = Math.min(initialCohort, initialCohort * monthlyChurnProb);
        initialCohort = Math.max(0, initialCohort - c0);
        churn += c0;
      }

      for (let k = 0; k < t; k++) {
        const size = monthlyCohorts[k];
        if (size <= 0) continue;
        const elapsed = t - k; // 契約開始からの経過月数（1, 2, ...）
        let rate = 0;
        if (minTerm <= 1) {
          rate = monthlyChurnProb;
        } else if (elapsed < minTerm) {
          // 最低契約期間中は解約制約により0
          rate = 0;
        } else if (elapsed === minTerm) {
          // 最低契約期間満了直後月は滞留していた解約希望が一部顕在化
          rate = Math.min(0.45, monthlyChurnProb * (1 + 0.25 * Math.min(minTerm - 1, 6)));
        } else {
          rate = monthlyChurnProb;
        }
        const ck = Math.min(size, size * rate);
        monthlyCohorts[k] = Math.max(0, size - ck);
        churn += ck;
      }

      const survivingBeforeNew = Math.max(0, initialCohort + monthlyCohorts.reduce((a, b) => a + b, 0));

      // 2. 当月の外部チャネル見込客獲得発生 → リードタイム後に有料化キューへ登録
      // 立ち上がり（初月〜2か月目は営業・代理店の習熟で0.8〜0.9倍）＋ 年間推移率（線形、指数爆発なし）＋ 市場飽和減衰
      const rampFactor = t === 0 ? 0.85 : t === 1 ? 0.93 : 1.0;
      const trendFactor = clamp(1 + (scParams.annualAcquisitionTrend / 100) * (t / 12), 0.15, 3.0);
      const saturationRatio = marketCeiling < Infinity
        ? (marketCeiling > 0 ? clamp(prevActive / marketCeiling, 0, 1) : 1)
        : 0;
      const saturationDamping = marketCeiling < Infinity
        ? (marketCeiling > 0 ? Math.pow(Math.max(0, 1 - saturationRatio), 0.65) : 0)
        : 1.0;

      // リスト枯渇チェック（営業リスト・メールリスト）
      const remDirectList = Math.max(0, salesListCap - cumDirectWins);
      const thisDirectGen = Math.min(remDirectList, channelBase.directMonthly * rampFactor * trendFactor * saturationDamping);
      cumDirectWins += thisDirectGen;

      const remEmailList = Math.max(0, emailListCap - cumEmailWins);
      const thisEmailGen = Math.min(remEmailList, channelBase.emailMonthly * trendFactor * Math.pow(0.97, t));
      cumEmailWins += thisEmailGen;

      // 代理店は認知拡大型（3〜4か月かけて立ち上がる）
      const partnerRamp = t < 4 ? (0.35 + 0.2 * t) : 1.0;
      const thisPartnerGen = channelBase.partnerMonthly * partnerRamp * trendFactor * saturationDamping;

      const otherInboundGen =
        (channelBase.seoMonthly + channelBase.adsMonthly + channelBase.seminarMonthly + channelBase.similarFallbackMonthly) *
        trendFactor *
        saturationDamping;

      // 重複控除を同比率で反映
      const rawBeforeOverlap = channelBase.directMonthly + channelBase.emailMonthly + channelBase.partnerMonthly +
        channelBase.seoMonthly + channelBase.adsMonthly + channelBase.seminarMonthly + channelBase.similarFallbackMonthly;
      const overlapRatio = rawBeforeOverlap > 0 ? clamp(1 - channelBase.overlapDiscount / rawBeforeOverlap, 0.7, 1) : 1;

      const generatedExternal = Math.max(0, (thisDirectGen + thisEmailGen + thisPartnerGen + otherInboundGen) * overlapRatio);

      if (t + leadWhole < pendingExternalPaid.length) {
        pendingExternalPaid[t + leadWhole] += generatedExternal * (1 - leadFrac);
      }
      if (leadFrac > 0 && t + leadWhole + 1 < pendingExternalPaid.length) {
        pendingExternalPaid[t + leadWhole + 1] += generatedExternal * leadFrac;
      }

      // 紹介・口コミ（前月末有効契約数×月間紹介率×未飽和度、検討期間は半減するが無料体験期間未満には短縮しない）
      const generatedReferral = prevActive * (clamp(scParams.referralMonthlyRate, 0, 20) / 100) * saturationDamping;
      const refLead = shortenedLead;
      const refWhole = Math.floor(refLead);
      const refFrac = refLead - refWhole;
      if (t + refWhole < pendingReferralPaid.length) {
        pendingReferralPaid[t + refWhole] += generatedReferral * (1 - refFrac);
      }
      if (refFrac > 0 && t + refWhole + 1 < pendingReferralPaid.length) {
        pendingReferralPaid[t + refWhole + 1] += generatedReferral * refFrac;
      }

      // 3. 当月有料課金開始する新規契約（既存上限・市場規模上限の厳密キャップ）
      const candidatePrelaunch = shiftedPrelaunch[t];
      const candidateExisting = Math.min(
        shiftedExisting[t],
        Math.max(0, existingHardCap - cumulativeExistingActual)
      );
      const candidateExternal = pendingExternalPaid[t];
      const candidateReferral = pendingReferralPaid[t];

      const totalCandidateNew = candidatePrelaunch + candidateExisting + candidateExternal + candidateReferral;
      const availableMarketRoom = Math.max(0, marketCeiling - survivingBeforeNew);

      let scale = 1.0;
      if (totalCandidateNew > availableMarketRoom && totalCandidateNew > 0) {
        scale = availableMarketRoom / totalCandidateNew;
      }

      const paidPrelaunch = candidatePrelaunch * scale;
      const paidExisting = candidateExisting * scale;
      const paidExternal = candidateExternal * scale;
      const paidReferral = candidateReferral * scale;

      cumulativeExistingActual += paidExisting;

      const newCount = isInsufficient ? 0 : Math.max(0, paidPrelaunch + paidExisting + paidExternal + paidReferral);
      monthlyCohorts[t] = newCount;

      const active = Math.min(marketCeiling, Math.max(0, survivingBeforeNew + newCount));
      const net = newCount - churn;
      const mrr = active * price;
      const arr = mrr * 12;
      cumulativeRevenue += mrr;
      const share = shareDenominator !== null
        ? (shareDenominator > 0 ? clamp((active / shareDenominator) * 100, 0, 100) : 0)
        : null;

      months.push({
        index: t + 1,
        month: formatYearMonth(inputs.startMonth, t),
        newCount,
        newBreakdown: {
          prelaunch: isInsufficient ? 0 : paidPrelaunch,
          existing: isInsufficient ? 0 : paidExisting,
          external: isInsufficient ? 0 : paidExternal,
          referral: isInsufficient ? 0 : paidReferral
        },
        churn,
        net,
        active,
        mrr,
        arr,
        cumulativeRevenue,
        share
      });
    }

    // 獲得曲線パターンの説明ラベル自動生成
    const curvePatterns = [];
    if (scParams.initialPipelineWins > 0 || targetExistingTotal > 0) {
      curvePatterns.push('初動集中型（既存顧客・事前引合）');
    }
    if (channelBase.effectiveExternalMonthly > 0) {
      if (scParams.annualAcquisitionTrend > 5) curvePatterns.push('緩やかな成長型（営業・マーケ拡大）');
      else if (scParams.annualAcquisitionTrend < -5) curvePatterns.push('段階的縮小');
      else curvePatterns.push('安定獲得型（継続営業・Web）');
    }
    if (channelBase.partnerMonthly > 0 || scParams.referralMonthlyRate > 0) {
      curvePatterns.push('認知拡大型（代理店・紹介）');
    }
    if (marketCeiling < Infinity) {
      curvePatterns.push('市場飽和上限考慮');
    }

    return {
      scenarioKey,
      label: SCENARIO_META[scenarioKey].label,
      color: SCENARIO_META[scenarioKey].color,
      isInsufficient,
      marketCeiling: marketCeiling < Infinity ? marketCeiling : null,
      shareDenominator,
      shareDenominatorType,
      existingHardCap,
      targetExistingTotal,
      cumulativeExistingActual,
      channelBase,
      curveSummary: curvePatterns.length ? curvePatterns.join(' ＋ ') : '獲得活動未設定',
      months
    };
  }

  /**
   * 費用・収支・投資回収分析を付加する（売上予測値には一切影響を与えない後段処理）
   */
  function computeFinancialsAndPayback(inputs, scenarioRevenueResults) {
    // Web広告予算との二重計上防止：Web広告チャネルが選択されており、かつ「広告予算を費用に含める」がONのときのみ自動加算
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const hasLinkedAdBudget =
      channels.includes('web_ads') &&
      inputs.includeAdBudgetInCost !== false &&
      isNum(inputs.monthlyAdBudget);

    const hasCostInput =
      isNum(inputs.initialInvestment) ||
      isNum(inputs.monthlyFixedCost) ||
      isNum(inputs.monthlyVariableCost) ||
      isNum(inputs.monthlyMarketingCost) ||
      hasLinkedAdBudget;

    const initialInvestment = isNum(inputs.initialInvestment) ? Math.max(0, inputs.initialInvestment) : 0;
    const fixedCost = isNum(inputs.monthlyFixedCost) ? Math.max(0, inputs.monthlyFixedCost) : 0;
    const variableCost = isNum(inputs.monthlyVariableCost) ? Math.max(0, inputs.monthlyVariableCost) : 0;
    const otherMktCost = isNum(inputs.monthlyMarketingCost) ? Math.max(0, inputs.monthlyMarketingCost) : 0;

    const adBudget = hasLinkedAdBudget ? Math.max(0, inputs.monthlyAdBudget) : 0;
    const totalMonthlyMarketingCost = otherMktCost + adBudget;

    const hasPrice = isNum(inputs.monthlyPrice);
    const price = hasPrice ? Math.max(0, inputs.monthlyPrice) : null;
    const unitMargin = hasPrice ? (price - variableCost) : null;
    const monthlyFixedPlusMkt = fixedCost + totalMonthlyMarketingCost;

    const targetPaybackMonths = isNum(inputs.targetPaybackMonths) && inputs.targetPaybackMonths >= 1
      ? Math.round(inputs.targetPaybackMonths)
      : null;

    // 逆算指標（予測値とは明確に区別）
    const calcHorizon = targetPaybackMonths !== null ? targetPaybackMonths : 36;
    let monthlyBreakevenContracts = null;
    let requiredAvgContractsForPayback = null;
    let requiredCumulativeRevenueForPayback = null;
    let unrecoverableUnitEconomics = false;
    let priceMissingForPayback = false;

    if (hasCostInput) {
      if (!hasPrice) {
        priceMissingForPayback = true;
      } else if (unitMargin <= 0) {
        unrecoverableUnitEconomics = true;
      } else {
        monthlyBreakevenContracts = monthlyFixedPlusMkt / unitMargin;
        requiredAvgContractsForPayback =
          (initialInvestment + calcHorizon * monthlyFixedPlusMkt) / (calcHorizon * unitMargin);
        requiredCumulativeRevenueForPayback =
          requiredAvgContractsForPayback * calcHorizon * price;
      }
    }

    const scenarioPaybacks = {};

    for (const sc of SCENARIO_KEYS) {
      const scRes = scenarioRevenueResults[sc];
      let cumOperatingProfit = 0;
      let paybackMonthIndex = null; // 1..36 (累積収支 >= 0 に到達し維持する最初の月)

      for (let t = 0; t < scRes.months.length; t++) {
        const m = scRes.months[t];
        if (!hasCostInput || scRes.isInsufficient) {
          m.monthlyCost = null;
          m.monthlyProfit = null;
          m.cumulativeProfit = null;
        } else {
          const cost = fixedCost + totalMonthlyMarketingCost + m.active * variableCost;
          const profit = m.mrr - cost;
          cumOperatingProfit += profit;
          const cumBalance = cumOperatingProfit - initialInvestment;

          m.monthlyCost = cost;
          m.monthlyProfit = profit;
          m.cumulativeProfit = cumBalance;

          if (paybackMonthIndex === null && cumBalance >= 0) {
            paybackMonthIndex = t + 1;
          }
        }
      }

      if (hasCostInput && !scRes.isInsufficient) {
        const targetIdx = targetPaybackMonths !== null ? clamp(targetPaybackMonths, 1, 36) - 1 : null;
        const balanceAtTarget = targetIdx !== null ? scRes.months[targetIdx].cumulativeProfit : null;
        const balanceAt36 = scRes.months[35].cumulativeProfit;

        let diffFromTargetMonths = null;
        if (targetPaybackMonths !== null && paybackMonthIndex !== null) {
          diffFromTargetMonths = paybackMonthIndex - targetPaybackMonths; // 負なら目標より早い、正なら遅延
        }

        scenarioPaybacks[sc] = {
          paybackMonthIndex,
          paybackYearMonth: paybackMonthIndex !== null ? scRes.months[paybackMonthIndex - 1].month : null,
          diffFromTargetMonths,
          balanceAtTarget,
          targetBeyond36: targetPaybackMonths !== null && targetPaybackMonths > 36,
          balanceAt36
        };
      } else {
        scenarioPaybacks[sc] = null;
      }
    }

    return {
      hasCostInput,
      costBreakdown: {
        initialInvestment,
        fixedCost,
        variableCost,
        otherMktCost,
        linkedAdBudget: adBudget,
        totalMonthlyMarketingCost,
        monthlyFixedPlusMkt,
        unitMargin
      },
      targetPaybackMonths,
      targetAnnualRevenue: isNum(inputs.targetAnnualRevenue) ? inputs.targetAnnualRevenue : null,
      calcHorizon,
      unrecoverableUnitEconomics,
      priceMissingForPayback,
      monthlyBreakevenContracts,
      requiredAvgContractsForPayback,
      requiredCumulativeRevenueForPayback,
      scenarioPaybacks
    };
  }

  /**
   * 1年目・2年目・3年目の年次集計
   */
  function summarizeYears(scenarioResult, hasCostInput) {
    if (scenarioResult.isInsufficient) return [];
    const years = [];
    for (let y = 0; y < 3; y++) {
      const slice = scenarioResult.months.slice(y * 12, (y + 1) * 12);
      const endMonth = slice[slice.length - 1];
      const annualNew = slice.reduce((s, m) => s + m.newCount, 0);
      const annualChurn = slice.reduce((s, m) => s + m.churn, 0);
      const annualRevenue = slice.reduce((s, m) => s + m.mrr, 0);
      const annualCost = hasCostInput ? slice.reduce((s, m) => s + (m.monthlyCost || 0), 0) : null;
      const annualProfit = hasCostInput ? slice.reduce((s, m) => s + (m.monthlyProfit || 0), 0) : null;

      years.push({
        yearNumber: y + 1,
        label: `${y + 1}年目`,
        periodLabel: `${slice[0].month}〜${endMonth.month}`,
        annualNew,
        annualChurn,
        endActive: endMonth.active,
        annualRevenue,
        endMrr: endMonth.mrr,
        endArr: endMonth.arr,
        endShare: endMonth.share,
        annualCost,
        annualProfit,
        endCumulativeProfit: hasCostInput ? endMonth.cumulativeProfit : null
      });
    }
    return years;
  }

  /**
   * 標準シナリオに対する感度分析（各条件を個別に変化させ3年間累計売上を比較）
   */
  function runSensitivityAnalysis(inputs, proposalBundle, resolvedParams, baseStandardResult) {
    if (baseStandardResult.isInsufficient) {
      return { baseCumulative36: 0, items: [] };
    }

    const baseTotal = baseStandardResult.months[35].cumulativeRevenue;
    const std = resolvedParams.standard;
    const cons = resolvedParams.conservative;
    const agg = resolvedParams.aggressive;
    const props = proposalBundle.proposals;

    function evalVariant(modInputs, modParams) {
      const res = simulateScenarioRevenue(modInputs, modParams, 'standard', proposalBundle);
      return res.months[35].cumulativeRevenue;
    }

    const items = [];

    // 1. 新規顧客獲得率（営業・Web・体験等の転換率を個別に±30%相当または保守/積極水準で比較）
    {
      const lowParams = {
        ...std,
        directMeetingRate: std.directMeetingRate * 0.75,
        directCloseRate: std.directCloseRate * 0.85,
        trialConversionRate: std.trialConversionRate * 0.70,
        inquiryConversionRate: std.inquiryConversionRate * 0.70,
        baseExternalMonthlyNewOverride: isNum(std.baseExternalMonthlyNewOverride)
          ? std.baseExternalMonthlyNewOverride * 0.70
          : null
      };
      const highParams = {
        ...std,
        directMeetingRate: Math.min(100, std.directMeetingRate * 1.25),
        directCloseRate: Math.min(100, std.directCloseRate * 1.15),
        trialConversionRate: Math.min(100, std.trialConversionRate * 1.30),
        inquiryConversionRate: Math.min(100, std.inquiryConversionRate * 1.30),
        baseExternalMonthlyNewOverride: isNum(std.baseExternalMonthlyNewOverride)
          ? std.baseExternalMonthlyNewOverride * 1.30
          : null
      };
      items.push({
        id: 'new_acq_rate',
        name: '新規顧客獲得率（営業・Web転換率）',
        rangeNote: '転換率 -30%相当 〜 +30%相当（活動量は固定）',
        lowLabel: '下振れ（-30%相当）',
        highLabel: '上振れ（+30%相当）',
        lowRevenue: evalVariant(inputs, lowParams),
        highRevenue: evalVariant(inputs, highParams),
        basisType: props.directCloseRate.basisType === BASIS_TYPES.SIMILAR && props.trialConversionRate.basisType === BASIS_TYPES.SIMILAR
          ? BASIS_TYPES.SIMILAR
          : BASIS_TYPES.HYPOTHESIS,
        researchAction: '1〜2か月のテスト営業・LP公開による実際の「商談化率」「無料体験→有料転換率」の小規模計測'
      });
    }

    // 2. 既存顧客導入率
    {
      const lowRate = std.existingAdoptionRate > 0 ? Math.min(cons.existingAdoptionRate, std.existingAdoptionRate * 0.6) : 0;
      const highRate = std.existingAdoptionRate > 0 ? Math.max(agg.existingAdoptionRate, Math.min(100, std.existingAdoptionRate * 1.5)) : 0;
      items.push({
        id: 'existing_adoption',
        name: '既存顧客導入率（クロスセル）',
        rangeNote: std.existingAdoptionRate > 0
          ? `導入率 ${round1(lowRate)}% 〜 ${round1(highRate)}%（標準 ${round1(std.existingAdoptionRate)}%）`
          : '既存顧客追加販売が未設定（影響0円）',
        lowLabel: `下振れ（${round1(lowRate)}%）`,
        highLabel: `上振れ（${round1(highRate)}%）`,
        lowRevenue: evalVariant(inputs, { ...std, existingAdoptionRate: lowRate }),
        highRevenue: evalVariant(inputs, { ...std, existingAdoptionRate: highRate }),
        basisType: props.existingAdoptionRate.basisType,
        researchAction: '既存の適合取引顧客10〜20社への事前ヒアリング・先行案内による購入意向確認'
      });
    }

    // 3. 月間顧客解約率（解約率上昇＝売上減少がlowRevenue、解約率低下＝売上増加がhighRevenue）
    {
      const highChurn = Math.max(cons.monthlyChurnRate, round2(std.monthlyChurnRate * 1.5));
      const lowChurn = Math.min(agg.monthlyChurnRate, round2(Math.max(0.1, std.monthlyChurnRate * 0.6)));
      items.push({
        id: 'monthly_churn',
        name: '月間顧客解約率',
        rangeNote: `高解約 ${highChurn}%/月 〜 低解約 ${lowChurn}%/月（標準 ${std.monthlyChurnRate}%/月）`,
        lowLabel: `解約悪化（${highChurn}%/月）`,
        highLabel: `解約改善（${lowChurn}%/月）`,
        lowRevenue: evalVariant(inputs, { ...std, monthlyChurnRate: highChurn }),
        highRevenue: evalVariant(inputs, { ...std, monthlyChurnRate: lowChurn }),
        basisType: props.monthlyChurnRate.basisType,
        researchAction: '類似サービスの継続率確認、オンボーディング定着条件と最低契約期間・年払いプランの検討'
      });
    }

    // 4. 月額利用料金（±20%、転換率・解約率は固定した単価感度）
    {
      const basePrice = Math.max(0, Number(inputs.monthlyPrice) || 0);
      const lowPrice = Math.round(basePrice * 0.8);
      const highPrice = Math.round(basePrice * 1.2);
      items.push({
        id: 'monthly_price',
        name: '月額利用料金（単価±20%）',
        rangeNote: `${lowPrice.toLocaleString()}円 〜 ${highPrice.toLocaleString()}円（獲得率・解約率固定時の単純単価感度）`,
        lowLabel: `-20%（${lowPrice.toLocaleString()}円）`,
        highLabel: `+20%（${highPrice.toLocaleString()}円）`,
        lowRevenue: evalVariant({ ...inputs, monthlyPrice: lowPrice }, std),
        highRevenue: evalVariant({ ...inputs, monthlyPrice: highPrice }, std),
        basisType: BASIS_TYPES.USER_PLAN,
        researchAction: '競合料金プラン比較とターゲット顧客への支払許容額（WTP）ヒアリング'
      });
    }

    // 5. 販売開始・課金開始時期（リードタイム +2か月遅延 〜 -1か月短縮・無料体験期間を下限維持）
    {
      const trialFloor = getConfirmedFreeTrialMonths(inputs);
      const minLeadForSens = std.leadTimeMonths >= trialFloor ? trialFloor : 0;
      const delayedLead = round1(std.leadTimeMonths + 2.0);
      const fasterLead = round1(Math.max(minLeadForSens, std.leadTimeMonths - 1.0));
      items.push({
        id: 'lead_time',
        name: '課金開始時期（リードタイム変動）',
        rangeNote: `2か月遅延（${delayedLead}か月）〜 短縮（${fasterLead}か月）（標準 ${std.leadTimeMonths}か月）`,
        lowLabel: `2か月遅延（${delayedLead}か月）`,
        highLabel: `早期課金（${fasterLead}か月）`,
        lowRevenue: evalVariant(inputs, { ...std, leadTimeMonths: delayedLead }),
        highRevenue: evalVariant(inputs, { ...std, leadTimeMonths: fasterLead }),
        basisType: props.leadTimeMonths.basisType,
        researchAction: '導入作業・初期データ移行のボトルネック洗い出しと無料体験期間の最適化'
      });
    }

    // 影響度と優先調査フラグの付与
    for (const item of items) {
      item.lowDiff = item.lowRevenue - baseTotal;
      item.highDiff = item.highRevenue - baseTotal;
      item.lowPct = baseTotal > 0 ? (item.lowDiff / baseTotal) * 100 : 0;
      item.highPct = baseTotal > 0 ? (item.highDiff / baseTotal) * 100 : 0;
      item.swing = Math.abs(item.highRevenue - item.lowRevenue);
      const weakBasis = item.basisType === BASIS_TYPES.HYPOTHESIS || item.basisType === BASIS_TYPES.INSUFFICIENT;
      const highImpact = baseTotal > 0 && (item.swing / baseTotal) >= 0.12;
      item.isPriorityResearch = weakBasis && highImpact;
    }

    items.sort((a, b) => b.swing - a.swing);

    return {
      baseCumulative36: baseTotal,
      items
    };
  }

  /**
   * 予測精度の改善に有用な追加調査項目の提案リスト生成
   */
  function buildRecommendedResearch(inputs, proposalBundle, sensitivity) {
    const list = [];
    const seen = new Set();

    function add(title, reason, priority) {
      if (seen.has(title)) return;
      seen.add(title);
      list.push({ title, reason, priority });
    }

    if (proposalBundle.sufficiency.status === 'insufficient_data' || proposalBundle.sufficiency.status === 'provisional_adopted') {
      add(
        '月間アプローチ可能件数または見込客リスト数の確定',
        '新規契約数を根拠をもって積算するため、営業件数・既存顧客数・Web流入数のうち最低1つの実数把握が最優先です。',
        '最優先'
      );
    }

    // 感度分析で「影響大 かつ 暫定仮説」となった項目を優先追加
    for (const item of sensitivity.items) {
      if (item.isPriorityResearch) {
        add(
          item.researchAction,
          `「${item.name}」は現在【${item.basisType}】であり、3年累計売上への変動幅が約${Math.round(item.swing).toLocaleString()}円と大きいため優先確認が推奨されます。`,
          '高'
        );
      }
    }

    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    if (channels.includes('existing_upsell') && !isNum(inputs.simExistingSalesRate)) {
      add(
        '既存取引顧客への購入意向ヒアリング・先行テスト案内',
        '既存顧客からの初動導入率は初期キャッシュフローを大きく左右します。10〜20件への事前打診で導入率の仮説精度を高められます。',
        '高'
      );
    }

    if (!isNum(inputs.simChurnRate)) {
      add(
        '自社類似サービスの過去継続率・解約理由の集計',
        '類似顧客層への提供実績がある場合、一般的な海外SaaS統計よりも自社実績の解約率・初期離脱月を参照する方が実態に近づきます。',
        '中'
      );
    }

    if (inputs.hasFreeTrial === 'yes' && !isNum(inputs.simTrialConvRate)) {
      add(
        '無料体験中の初期設定完了率（アクティベーション）と有料転換率の計測設計',
        'カード事前登録の有無や導入サポート介入によって無料体験からの有料転換率は10%未満〜25%以上まで大きく変動します。',
        '中'
      );
    }

    if (inputs.competitionLevel === 'unknown' || inputs.switchingNeed === 'unknown') {
      add(
        'ターゲット顧客における競合・既存業務ツールの導入状況調査',
        '既に他社システムを利用中の場合、データ移行コストや契約更新時期によってリードタイムと成約率が変動します。',
        '中'
      );
    }

    return list.slice(0, 5);
  }

  /**
   * エンジン一括実行エントリポイント
   */
  function runFullForecast(rawInputs, manualOverrides) {
    const inputs = { ...getBlankInputs(), ...(rawInputs || {}) };
    const proposalBundle = proposeConditions(inputs);
    const { resolved, overrideFlags } = resolveEffectiveParameters(inputs, proposalBundle, manualOverrides);

    const scenarios = {};
    for (const sc of SCENARIO_KEYS) {
      scenarios[sc] = simulateScenarioRevenue(inputs, resolved[sc], sc, proposalBundle);
    }

    const financials = computeFinancialsAndPayback(inputs, scenarios);

    const annualSummaries = {};
    for (const sc of SCENARIO_KEYS) {
      annualSummaries[sc] = summarizeYears(scenarios[sc], financials.hasCostInput);
    }

    const sensitivity = runSensitivityAnalysis(inputs, proposalBundle, resolved, scenarios.standard);
    const recommendedResearch = buildRecommendedResearch(inputs, proposalBundle, sensitivity);

    return {
      inputs,
      proposalBundle,
      resolvedParams: resolved,
      overrideFlags,
      scenarios,
      annualSummaries,
      financials,
      sensitivity,
      recommendedResearch,
      benchmarks: BENCHMARKS,
      basisTypes: BASIS_TYPES,
      scenarioMeta: SCENARIO_META,
      scenarioKeys: SCENARIO_KEYS
    };
  }

  const api = {
    SCENARIO_KEYS,
    SCENARIO_META,
    BASIS_TYPES,
    getCurrentYearMonth,
    getDefaultInputs,
    getBlankInputs,
    proposeConditions,
    resolveEffectiveParameters,
    runFullForecast,
    formatYearMonth
  };

  global.VexonEngine = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
