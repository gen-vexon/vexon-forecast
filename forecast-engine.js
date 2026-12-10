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
  const HYP = BM_LIB && BM_LIB.HYPOTHESIS_DEFAULTS ? BM_LIB.HYPOTHESIS_DEFAULTS : {
    prelaunchRates: {
      pilot: { conservative: 0.25, standard: 0.40, aggressive: 0.55 },
      intent: { conservative: 0.12, standard: 0.20, aggressive: 0.30 },
      preInquiry: { conservative: 0.04, standard: 0.08, aggressive: 0.13 }
    },
    existingCrossSellRate: { conservative: 8.0, standard: 15.0, aggressive: 25.0 },
    existingPoolFallbackRatio: 0.50,
    provisionalEmailListFitRatio: 0.50,
    emailDefaultRolloutMonths: 3,
    emailFollowupMonthlyWeights: [0.40, 0.28, 0.20, 0.12],
    partnerMonthlyWins: { conservative: 0.15, standard: 0.30, aggressive: 0.60 },
    referralMonthlyRate: { conservative: 0.10, standard: 0.25, aggressive: 0.50 },
    rampUpMonths: {
      BtoB: { conservative: 6, standard: 3, aggressive: 1 },
      default: { conservative: 5, standard: 2, aggressive: 1 }
    },
    activityTrend: {
      maintain: { conservative: 0, standard: 0, aggressive: 0 },
      expand: { conservative: 0, standard: 0, aggressive: 10 },
      shrink: { conservative: -20, standard: -10, aggressive: 0 },
      unknown: { conservative: -10, standard: 0, aggressive: 5 }
    },
    salesRepMonthlyActivity: { cold_dial: 400, cold_prospect: 40, warm_contact: 40 },
    seminarLeadsPerEvent: { BtoB: 15, BtoC: 25, default: 20 },
    webVisitToInquiryRate: { conservative: 0.008, standard: 0.012, aggressive: 0.018 },
    channelOverlapDiscountRate: 0.12,
    provisionalFallbackMonthlyWins: {
      BtoB: 4, BtoC: 15, default: 6,
      conservativeMult: 0.5, standardMult: 1.0, aggressiveMult: 1.6
    },
    leadTime: {
      enterpriseLag: 1.5, smbLag: 0.5, hardAdoptionLag: 0.5,
      postTrialNoCardLag: 0.5, consExtraBtoB: 1.0, consExtraOther: 0.5, aggReduction: 0.5
    }
  };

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
      directSalesApproachType: 'cold_prospect',
      emailListCount: null,
      emailFitUniqueCustomers: null,
      emailMonthlyContactCount: null,
      emailRelationship: 'unknown',
      emailMonthlyNewAdditions: null,
      monthlyAdBudget: null,
      monthlyAdCpl: null,
      monthlyWebVisits: null,
      monthlyWebInquiries: null,
      webInquiryType: 'mixed',
      monthlyFreeTrials: null,
      annualSeminars: null,
      seminarLeadsPerEvent: null,
      partnerCount: null,
      activityTrend: 'unknown',
      rampUpMonths: 'unknown',
      customActivityGrowthRate: null,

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

  function resolveMarketCeiling(inputs) {
    const totalMarket = isNum(inputs.totalMarketSize) ? Math.max(0, inputs.totalMarketSize) : null;
    const targetMarket = isNum(inputs.targetMarketSize) ? Math.max(0, inputs.targetMarketSize) : null;
    const marketCeiling = totalMarket !== null && targetMarket !== null
      ? Math.min(totalMarket, targetMarket)
      : (targetMarket ?? totalMarket ?? Infinity);
    const shareDenominator = totalMarket ?? targetMarket ?? null;
    const shareDenominatorType = totalMarket !== null ? '総市場比' : (targetMarket !== null ? '販売対象市場比' : null);
    return { totalMarket, targetMarket, marketCeiling, shareDenominator, shareDenominatorType };
  }

  /**
   * 定性評価（市場環境・サービス特性）は標準予測値を歪めないよう標準=1.00を維持し、
   * 保守・積極のシナリオ変動幅のみ小幅に補助反映する（±10%キャップ）
   */
  function computeQualitativeModifiers(inputs) {
    let churnScore = 0;
    const churnReasons = [];

    const freqMap = { daily: -0.04, weekly: -0.01, monthly: 0.02, irregular: 0.05 };
    if (freqMap[inputs.usageFrequency]) {
      churnScore += freqMap[inputs.usageFrequency];
      churnReasons.push('利用頻度');
    }
    const depMap = { essential: -0.05, efficiency: -0.01, auxiliary: 0.04 };
    if (depMap[inputs.businessDependency]) {
      churnScore += depMap[inputs.businessDependency];
      churnReasons.push('業務依存度');
    }
    const scopeMap = { individual: 0.02, multiple: -0.01, org: -0.03 };
    if (scopeMap[inputs.usageScope]) {
      churnScore += scopeMap[inputs.usageScope];
      churnReasons.push('利用範囲');
    }
    const switchOutMap = { easy: 0.04, normal: 0, hard: -0.04 };
    if (switchOutMap[inputs.easeOfSwitchingOut]) {
      churnScore += switchOutMap[inputs.easeOfSwitchingOut];
      churnReasons.push('他社乗換容易性');
    }
    const dataMap = { none: 0.03, partial: 0, continuous: -0.03 };
    if (dataMap[inputs.dataAccumulation]) {
      churnScore += dataMap[inputs.dataAccumulation];
      churnReasons.push('データ蓄積');
    }
    if (inputs.demandContinuity === 'temporary') {
      churnScore += 0.06;
      churnReasons.push('一時的需要');
    } else if (inputs.demandContinuity === 'continuous') {
      churnScore -= 0.01;
    }
    if (inputs.hasOnboardingSupport === 'yes') {
      churnScore -= 0.02;
      churnReasons.push('導入支援・サポートあり');
    } else if (inputs.hasOnboardingSupport === 'no' && inputs.easeOfAdoption === 'hard') {
      churnScore += 0.03;
    }

    const consChurnFactor = round2(clamp(1.0 + Math.max(0, churnScore), 1.0, 1.10));
    const aggChurnFactor = round2(clamp(1.0 + Math.min(0, churnScore), 0.90, 1.0));

    let convScore = 0;
    const convReasons = [];
    const needMap = { low: -0.05, normal: 0, high: 0.04 };
    if (needMap[inputs.customerNeed]) {
      convScore += needMap[inputs.customerNeed];
      convReasons.push('顧客ニーズ');
    }
    const compMap = { low: 0.03, normal: 0, high: -0.04 };
    if (compMap[inputs.competitionLevel]) {
      convScore += compMap[inputs.competitionLevel];
      convReasons.push('競合状況');
    }
    const priceCmpMap = { cheaper: 0.03, same: 0, expensive: -0.04 };
    if (priceCmpMap[inputs.priceComparison]) {
      convScore += priceCmpMap[inputs.priceComparison];
      convReasons.push('価格比較');
    }
    const switchInMap = { none: 0.02, partial: 0, required: -0.04 };
    if (switchInMap[inputs.switchingNeed]) {
      convScore += switchInMap[inputs.switchingNeed];
      convReasons.push('既存からの乗換負荷');
    }
    const adoptMap = { easy: 0.03, normal: 0, hard: -0.04 };
    if (adoptMap[inputs.easeOfAdoption]) {
      convScore += adoptMap[inputs.easeOfAdoption];
      convReasons.push('導入容易性');
    }
    const advMap = { low: -0.03, normal: 0, high: 0.03 };
    if (advMap[inputs.functionalAdvantage]) {
      convScore += advMap[inputs.functionalAdvantage];
      convReasons.push('機能優位性');
    }
    const effMap = { low: -0.03, normal: 0, high: 0.03 };
    if (effMap[inputs.clarityOfEffect]) {
      convScore += effMap[inputs.clarityOfEffect];
      convReasons.push('導入効果の明確さ');
    }
    const brandMap = { low: -0.03, normal: 0, high: 0.03 };
    if (brandMap[inputs.brandAwareness]) {
      convScore += brandMap[inputs.brandAwareness];
      convReasons.push('市場認知度');
    }

    const consConvFactor = round2(clamp(1.0 + Math.min(0, convScore), 0.90, 1.0));
    const aggConvFactor = round2(clamp(1.0 + Math.max(0, convScore), 1.0, 1.10));

    return {
      churnFactor: 1.0,
      convFactor: 1.0,
      consChurnFactor,
      aggChurnFactor,
      consConvFactor,
      aggConvFactor,
      churnReasons,
      convReasons
    };
  }

  /**
   * 既存顧客の有効対象母数（適合顧客数を優先、取引顧客数および市場規模上限でキャップ）
   */
  function resolveExistingCustomerPool(inputs, marketCeiling) {
    const ceiling = isNum(marketCeiling) ? marketCeiling : resolveMarketCeiling(inputs).marketCeiling;
    const hasTotal = isNum(inputs.existingCustomers);
    const hasFit = isNum(inputs.fitExistingCustomers);
    if (hasFit && hasTotal) {
      const rawPool = Math.min(inputs.fitExistingCustomers, inputs.existingCustomers);
      return {
        pool: Math.min(rawPool, ceiling),
        rawPool,
        rawCap: Math.min(inputs.existingCustomers, ceiling),
        known: true,
        exceedsMarket: rawPool > ceiling,
        note: '適合既存顧客数（取引顧客数・市場上限で制御）'
      };
    }
    if (hasFit) {
      return {
        pool: Math.min(inputs.fitExistingCustomers, ceiling),
        rawPool: inputs.fitExistingCustomers,
        rawCap: Math.min(inputs.fitExistingCustomers, ceiling),
        known: true,
        exceedsMarket: inputs.fitExistingCustomers > ceiling,
        note: '適合既存顧客数'
      };
    }
    if (hasTotal) {
      const rawPool = Math.round(inputs.existingCustomers * HYP.existingPoolFallbackRatio);
      return {
        pool: Math.min(rawPool, ceiling),
        rawPool,
        rawCap: Math.min(inputs.existingCustomers, ceiling),
        known: true,
        estimatedFit: true,
        exceedsMarket: inputs.existingCustomers > ceiling,
        note: `既存取引顧客数のうち暫定${Math.round(HYP.existingPoolFallbackRatio * 100)}%を対象と仮定（適合顧客数未入力）`
      };
    }
    return { pool: null, rawPool: null, known: false, exceedsMarket: false, note: '既存顧客数未入力' };
  }

  /**
   * メール配信先の対象適合ユニーク顧客母数（配信総数と契約単位の適合顧客数を分離・市場上限整合）
   * ※適合ユニーク顧客数が未入力かつ配信総数のみ入力されている場合、通常試算では推定不能扱いとし、
   *   利用者が明示的に暫定仮説を採用した場合のみ暫定50%仮定を使用する。
   */
  function resolveEmailCustomerPool(inputs, marketCeiling) {
    const ceiling = isNum(marketCeiling) ? marketCeiling : resolveMarketCeiling(inputs).marketCeiling;
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const hasList = isNum(inputs.emailListCount);
    const hasFit = isNum(inputs.emailFitUniqueCustomers);

    if (!hasList && !hasFit) {
      return {
        known: false,
        pool: null,
        rawUnique: null,
        rawListCount: null,
        missingFitFromListOnly: false,
        usedProvisionalFromList: false,
        exceedsMarket: false,
        hasExistingChannelCoexistence: false,
        exceedsTotalExistingSum: false,
        note: 'メール配信先数未入力'
      };
    }

    let rawUnique = 0;
    let usedProvisionalFromList = false;
    let baseNote = '';

    if (hasFit) {
      rawUnique = hasList ? Math.min(inputs.emailFitUniqueCustomers, inputs.emailListCount) : inputs.emailFitUniqueCustomers;
      baseNote = 'メール対象適合ユニーク顧客数';
    } else if (hasList) {
      if (inputs.emailListCount === 0) {
        rawUnique = 0;
        baseNote = 'メール配信リスト0件';
      } else if (inputs.adoptProvisionalFallback) {
        rawUnique = Math.round(inputs.emailListCount * HYP.provisionalEmailListFitRatio);
        usedProvisionalFromList = true;
        baseNote = `メール配信総数 ${inputs.emailListCount}件の暫定${Math.round(HYP.provisionalEmailListFitRatio * 100)}%（適合ユニーク数未入力のため暫定仮説を採用）`;
      } else {
        return {
          known: false,
          pool: 0,
          rawUnique: null,
          rawListCount: inputs.emailListCount,
          missingFitFromListOnly: true,
          usedProvisionalFromList: false,
          exceedsMarket: inputs.emailListCount > ceiling,
          hasExistingChannelCoexistence: channels.includes('existing_upsell') && inputs.emailRelationship === 'existing',
          exceedsTotalExistingSum: false,
          note: '適合ユニーク顧客数未入力（配信総数のみでは通常試算の対象母数を確定不可）'
        };
      }
    }

    const rawExceedsMarket = (hasList && inputs.emailListCount > ceiling) || rawUnique > ceiling;
    const marketCapped = Math.min(rawUnique, ceiling);

    let effectivePool = marketCapped;
    if (inputs.emailRelationship === 'existing' && isNum(inputs.existingCustomers) && inputs.existingCustomers >= 0) {
      effectivePool = Math.min(marketCapped, inputs.existingCustomers);
    }

    const hasExistingChannelCoexistence = channels.includes('existing_upsell') && inputs.emailRelationship === 'existing';
    const exceedsTotalExistingSum = hasExistingChannelCoexistence &&
      isNum(inputs.existingCustomers) &&
      isNum(inputs.fitExistingCustomers) &&
      (inputs.fitExistingCustomers + rawUnique > inputs.existingCustomers);

    return {
      known: true,
      pool: effectivePool,
      marketCappedPool: marketCapped,
      rawUnique,
      rawListCount: hasList ? inputs.emailListCount : null,
      missingFitFromListOnly: false,
      usedProvisionalFromList,
      exceedsMarket: rawExceedsMarket,
      hasExistingChannelCoexistence,
      exceedsTotalExistingSum,
      note: baseNote
    };
  }

  /**
   * 情報不足状態（推定不能）か、明示的な0件予測か、推定可能かを判定する
   */
  function evaluateDataSufficiency(inputs) {
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const { marketCeiling } = resolveMarketCeiling(inputs);
    const exPool = resolveExistingCustomerPool(inputs, marketCeiling);
    const emailPool = resolveEmailCustomerPool(inputs, marketCeiling);

    const hasPositivePrelaunch =
      (isNum(inputs.pilotCount) && inputs.pilotCount > 0) ||
      (isNum(inputs.purchaseIntentCount) && inputs.purchaseIntentCount > 0) ||
      (isNum(inputs.preInquiries) && inputs.preInquiries > 0);

    const hasPositiveInitial = isNum(inputs.initialContracts) && inputs.initialContracts > 0 && marketCeiling > 0;

    const hasPositiveExisting =
      channels.includes('existing_upsell') && exPool.known && exPool.pool > 0;

    const activeDirectVal = isNum(inputs.monthlySalesCalls)
      ? inputs.monthlySalesCalls
      : (isNum(inputs.salesReps) ? inputs.salesReps : (isNum(inputs.simSalesMonthlyWins) ? inputs.simSalesMonthlyWins : null));

    const hasPositiveDirect =
      channels.includes('direct_sales') && isNum(activeDirectVal) && activeDirectVal > 0;

    const emailContactBlocked = channels.includes('email') && inputs.emailMonthlyContactCount === 0;
    const emailHasAdditions = isNum(inputs.emailMonthlyNewAdditions) && inputs.emailMonthlyNewAdditions > 0;
    const partialEmailMissingFit = channels.includes('email') && emailPool.missingFitFromListOnly && !emailContactBlocked;

    const hasPositiveEmailFromConfirmedPool =
      channels.includes('email') &&
      !emailContactBlocked &&
      ((emailPool.known && !emailPool.usedProvisionalFromList && emailPool.pool > 0) || emailHasAdditions);

    const hasPositiveEmailFromProvisionalPool =
      channels.includes('email') &&
      !emailContactBlocked &&
      emailPool.known &&
      emailPool.usedProvisionalFromList &&
      emailPool.pool > 0;

    const hasPositiveAds =
      channels.includes('web_ads') &&
      isNum(inputs.monthlyAdBudget) &&
      inputs.monthlyAdBudget > 0 &&
      (!isNum(inputs.monthlyAdCpl) || inputs.monthlyAdCpl > 0);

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
      (channels.includes('email') && (emailPool.known || isNum(inputs.emailMonthlyContactCount) || emailHasAdditions));

    const hasPositiveSimilarNew =
      !hasEnteredExternalChannelInput &&
      ((isNum(inputs.simMonthlyNew) && inputs.simMonthlyNew > 0) ||
        (isNum(inputs.simFirstYearNew) && inputs.simFirstYearNew > 0));

    const hasPrice = isNum(inputs.monthlyPrice);

    const hasAnyNonProvisionalSource =
      hasPositiveInitial ||
      hasPositivePrelaunch ||
      hasPositiveExisting ||
      hasPositiveDirect ||
      hasPositiveEmailFromConfirmedPool ||
      hasPositiveAds ||
      hasPositiveSeo ||
      hasPositiveSeminar ||
      hasPositivePartner ||
      hasPositiveSimilarNew;

    if (!hasPrice) {
      return {
        status: 'insufficient_data',
        missingPrice: true,
        missingAcquisition: !hasAnyNonProvisionalSource && !hasPositiveEmailFromProvisionalPool,
        partialEmailMissingFit,
        usedProvisionalEmailFit: Boolean(emailPool.usedProvisionalFromList),
        message: !hasAnyNonProvisionalSource
          ? '予測を開始するには、「月額利用料金」および顧客獲得の基礎情報（既存顧客数、販売チャネルの活動量、事前引合、または類似実績）を入力してください。'
          : '売上を試算するには、「A. 基本情報」の月額利用料金（税抜・円）を入力してください。'
      };
    }

    if (hasAnyNonProvisionalSource) {
      return {
        status: 'ready',
        missingPrice: false,
        missingAcquisition: false,
        partialEmailMissingFit,
        usedProvisionalEmailFit: Boolean(emailPool.usedProvisionalFromList),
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
      if (
        emailContactBlocked ||
        (emailPool.known && emailPool.pool === 0 && (!isNum(inputs.emailMonthlyNewAdditions) || inputs.emailMonthlyNewAdditions === 0))
      ) {
        explicitZeroChecks.push('メール対象・接触0件');
      } else if (!hasPositiveEmailFromProvisionalPool) {
        hasUnknownSelectedChannel = true;
      }
    }
    if (channels.includes('web_ads')) {
      if (inputs.monthlyAdBudget === 0 || inputs.monthlyAdCpl === 0) explicitZeroChecks.push('広告獲得0件');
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
      marketCeiling === 0 ||
      (!hasUnknownSelectedChannel &&
        (explicitZeroChecks.length > 0 ||
          (channels.length === 0 && ((prelaunchAllExplicitZero && exPool.known && exPool.pool === 0) || hasSimilarExplicitZero))))
    ) {
      return {
        status: 'zero_forecast',
        partialEmailMissingFit: false,
        usedProvisionalEmailFit: false,
        message: '対象市場または販売活動量・類似実績が「0」として指定されているため、新規獲得0件で計算しています。'
      };
    }

    if (inputs.adoptProvisionalFallback) {
      return {
        status: 'provisional_adopted',
        partialEmailMissingFit: false,
        usedProvisionalEmailFit: Boolean(emailPool.usedProvisionalFromList),
        message: emailPool.usedProvisionalFromList
          ? `保有メール配信総数（${inputs.emailListCount.toLocaleString()}件）に暫定適合率${Math.round(HYP.provisionalEmailListFitRatio * 100)}%を適用した暫定仮説モデルで試算しています。`
          : '顧客基盤・活動量が未入力のため、利用者が採用した参考条件（暫定仮説モデル）で試算しています。'
      };
    }

    return {
      status: 'insufficient_data',
      missingPrice: false,
      missingAcquisition: true,
      partialEmailMissingFit,
      usedProvisionalEmailFit: false,
      message: partialEmailMissingFit
        ? '「メール・メルマガ」の保有配信総数だけでは契約単位の適合ユニーク顧客数を確定できません。「販売対象に適合するユニーク顧客数」を入力するか、「参考条件（暫定仮説）で試算」を選択してください。'
        : '新規契約数を推定するための基礎情報（既存顧客数、営業活動量、Web流入/体験数、広告予算、メール適合ユニーク顧客、または類似実績）が未入力です。根拠のない売上確定を避けるため、該当項目を入力するか、参考条件（暫定仮説）を採用して試算してください。'
    };
  }

  /**
   * 事業情報から保守的・標準的・積極的の予測条件を自動提案する
   */
  function proposeConditions(inputs) {
    const qual = computeQualitativeModifiers(inputs);
    const sufficiency = evaluateDataSufficiency(inputs);
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const { marketCeiling } = resolveMarketCeiling(inputs);
    const exPoolInfo = resolveExistingCustomerPool(inputs, marketCeiling);
    const emailPoolInfo = resolveEmailCustomerPool(inputs, marketCeiling);
    const hasTraitChurnMod = (qual.consChurnFactor > 1.01 || qual.aggChurnFactor < 0.99) && qual.churnReasons.length > 0;
    const hasTraitConvMod = (qual.consConvFactor < 0.99 || qual.aggConvFactor > 1.01) && qual.convReasons.length > 0;

    // --------------------------------------------------
    // 1. 月間顧客解約率（%/月）の推定
    // 優先順位: 類似実績 > ChartMogul公開統計（標準シナリオは統計基準値から定性補正で歪めない）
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
          isRelevant: true,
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
        const std = round2(clamp(inputs.simChurnRate, 0, 40));
        const cons = round2(clamp(Math.max(std * 1.35 * qual.consChurnFactor, std + 0.6), 0.2, 50));
        const agg = round2(clamp(std * 0.72 * qual.aggChurnFactor, 0.05, 50));
        churnProposal = {
          key: 'monthlyChurnRate',
          label: '月間顧客解約率',
          unit: '%/月',
          step: 0.1,
          min: 0,
          max: 50,
          isRelevant: true,
          values: {
            conservative: cons,
            standard: std,
            aggressive: agg
          },
          basisType: BASIS_TYPES.SIMILAR,
          secondaryBasis: hasTraitChurnMod ? BASIS_TYPES.HYPOTHESIS : null,
          reason: `類似サービスの平均月間解約率実績（${inputs.simChurnRate}%）を標準シナリオへそのまま反映しました${hasTraitChurnMod ? `（保守・積極の幅にサービス特性 ${qual.churnReasons.join('・')} を±10%以内で反映）` : ''}。`,
          benchmarkIds: hasTraitChurnMod ? ['hypothesis_service_traits_modifier'] : [],
          formula: `標準解約率 = 類似実績 ${inputs.simChurnRate}%（定性補正倍率 ×1.00）`,
          assumptions: '顧客数ベースの月次解約率（売上ベース解約率ではない）。標準値は類似実績を歪めずそのまま採用し、保守・積極のシナリオ変動幅にのみ補助特性を反映。'
        };
      }
    } else {
      const bmChurn = BM_LIB.getBaselineMonthlyChurn(inputs.customerType, inputs.monthlyPrice, inputs.customerScale);
      const usePureStat = !bmChurn.isAdjusted && !hasTraitChurnMod;
      const std = bmChurn.standard;
      const cons = (bmChurn.isRawQuartiles && !hasTraitChurnMod)
        ? bmChurn.conservative
        : clamp(bmChurn.conservative * qual.consChurnFactor, std + 0.4, 45);
      const agg = (bmChurn.isRawQuartiles && !hasTraitChurnMod)
        ? bmChurn.aggressive
        : clamp(bmChurn.aggressive * qual.aggChurnFactor, 0.15, Math.max(0.15, std - 0.3));

      const rawStatSummary = `ChartMogul ${bmChurn.rawStat.bandLabel}：中央値 ${bmChurn.rawStat.median}% / 第25百分位 ${bmChurn.rawStat.p25}% / 第75百分位 ${bmChurn.rawStat.p75}%`;
      const fxNote = bmChurn.hasPrice ? `（${bmChurn.exchangeNote}）` : '（単価未入力）';
      const spreadNote = (bmChurn.isRawQuartiles && !hasTraitChurnMod)
        ? '保守的は第75百分位（高解約側）、積極的は第25百分位（低解約側）の公開四分位値をそのまま使用しています。'
        : '保守的・積極的の数値はChartMogul統計の四分位水準や属性傾向に加え、サービス特性（±10%上限）をシナリオ変動範囲として設定した推定値です。';

      churnProposal = {
        key: 'monthlyChurnRate',
        label: '月間顧客解約率',
        unit: '%/月',
        step: 0.1,
        min: 0,
        max: 50,
        isRelevant: true,
        values: {
          conservative: round2(cons),
          standard: round2(std),
          aggressive: round2(agg)
        },
        basisType: usePureStat ? BASIS_TYPES.STATISTICS : BASIS_TYPES.STAT_ESTIMATE,
        secondaryBasis: hasTraitChurnMod ? BASIS_TYPES.HYPOTHESIS : null,
        reason: `${rawStatSummary}${fxNote}を参照。${bmChurn.segmentNote}${hasTraitChurnMod ? `標準値は統計基準を維持し、保守・積極のシナリオ幅にのみサービス特性（${qual.churnReasons.join('・')}）を反映しています。` : ''}`,
        benchmarkIds: hasTraitChurnMod
          ? [...bmChurn.benchmarkIds, 'hypothesis_service_traits_modifier']
          : bmChurn.benchmarkIds,
        formula: usePureStat
          ? `ChartMogul 2026年11月 全2,620社統計（p75 ${round2(cons)}% / 中央値 ${round2(std)}% / p25 ${round2(agg)}%）`
          : `標準解約率 = 属性・ARPA帯推定基準 ${bmChurn.standard}%（標準定性補正 ×1.00）`,
        assumptions: `前月末の解約可能有効契約数（最低契約期間拘束中を除く）に対する顧客数ベースの月間解約率（年間総売上維持率GRRとは区別）。${spreadNote}${hasTraitChurnMod ? '特性補正部分は実測裏付けのない暫定仮説です。' : ''}`
      };
    }

    // --------------------------------------------------
    // 2. 契約・課金開始までのリードタイム（か月）
    // --------------------------------------------------
    const trialMonths = getConfirmedFreeTrialMonths(inputs);
    let decisionLagStd = 0;
    if (inputs.customerType === 'BtoB') {
      if (inputs.customerScale === 'enterprise') decisionLagStd += HYP.leadTime.enterpriseLag;
      else if (inputs.customerScale === 'smb') decisionLagStd += HYP.leadTime.smbLag;
    }
    if (inputs.easeOfAdoption === 'hard') decisionLagStd += HYP.leadTime.hardAdoptionLag;

    let postTrialFollowupLag = 0;
    if (inputs.hasFreeTrial === 'yes' && inputs.freeTrialCardRequired !== 'required') {
      postTrialFollowupLag = HYP.leadTime.postTrialNoCardLag;
    }

    const totalExtraLag = decisionLagStd + postTrialFollowupLag;
    const leadStd = round1(clamp(trialMonths + totalExtraLag, trialMonths, 9));
    const leadConsExtra = inputs.customerType === 'BtoB' ? HYP.leadTime.consExtraBtoB : HYP.leadTime.consExtraOther;
    const leadCons = round1(clamp(leadStd + leadConsExtra, Math.max(0.5, trialMonths), 12));
    const leadAgg = round1(clamp(Math.max(trialMonths, leadStd - HYP.leadTime.aggReduction), trialMonths, 9));
    const hasUserTrialSetting = inputs.hasFreeTrial === 'yes' || inputs.hasFreeTrial === 'no';

    const leadTimeProposal = {
      key: 'leadTimeMonths',
      label: '課金開始までのリードタイム',
      unit: 'か月',
      step: 0.5,
      min: 0,
      max: 12,
      isRelevant: true,
      values: {
        conservative: leadCons,
        standard: leadStd,
        aggressive: leadAgg
      },
      basisType: BASIS_TYPES.HYPOTHESIS,
      secondaryBasis: hasUserTrialSetting ? BASIS_TYPES.USER_PLAN : null,
      reason: `利用者が指定した無料体験期間（${trialMonths}か月相当）を確定下限としつつ、体験後フォローアップ遅行転換（+${postTrialFollowupLag}か月）および決裁・導入準備期間（+${decisionLagStd}か月）の暫定仮説を加味しました。`,
      benchmarkIds: inputs.hasFreeTrial === 'yes'
        ? ['chartmogul_conversion_2026', 'chartmogul_gtm_2025', 'hypothesis_inbound_channels']
        : ['chartmogul_gtm_2025', 'hypothesis_inbound_channels'],
      formula: `標準リードタイム = 無料体験(${trialMonths}か月) + 体験後転換遅行(${postTrialFollowupLag}か月) + 決裁準備(${decisionLagStd}か月)（下限=${trialMonths}か月）`,
      assumptions: '見込客獲得から初回有料課金（MRR計上）までの月数ラグ。無料体験が「あり」の場合、全シナリオの下限は設定された無料体験期間を下回りません。事前引合・紹介における検討ラグ短縮も無料体験期間未満には短縮しません。'
    };

    // --------------------------------------------------
    // 3. 販売活動の立ち上がり期間（か月）
    // --------------------------------------------------
    const hasExternalChannels = channels.some((c) => ['direct_sales', 'seo_web', 'web_ads', 'seminar', 'partner', 'email'].includes(c));
    const hasUserRampPlan = inputs.rampUpMonths !== undefined && inputs.rampUpMonths !== null && inputs.rampUpMonths !== '' && inputs.rampUpMonths !== 'unknown';
    let rampCons, rampStd, rampAgg, rampBasis, rampReason;
    if (hasUserRampPlan) {
      const val = Math.round(clamp(Number(inputs.rampUpMonths) || 0, 0, 12));
      rampCons = val;
      rampStd = val;
      rampAgg = val;
      rampBasis = BASIS_TYPES.USER_PLAN;
      rampReason = `利用者が指定した販売活動立ち上がり期間（${val}か月）を計画値として全シナリオ（代理店含む全フローチャネル共通）へ適用しました。`;
    } else {
      const rDef = inputs.customerType === 'BtoB' ? HYP.rampUpMonths.BtoB : HYP.rampUpMonths.default;
      rampStd = rDef.standard;
      rampCons = rDef.conservative;
      rampAgg = rDef.aggressive;
      rampBasis = BASIS_TYPES.HYPOTHESIS;
      rampReason = `販売活動の立ち上がり期間が「不明」のため、初期の認知・体制構築に伴う緩やかな立ち上がり（標準${rampStd}か月・保守${rampCons}か月・積極${rampAgg}か月）を暫定仮説として設定しました。`;
    }

    const rampUpProposal = {
      key: 'rampUpMonths',
      label: '販売活動の立ち上がり期間',
      unit: 'か月',
      step: 1,
      min: 0,
      max: 12,
      isRelevant: hasExternalChannels,
      values: {
        conservative: rampCons,
        standard: rampStd,
        aggressive: rampAgg
      },
      basisType: rampBasis,
      secondaryBasis: rampBasis === BASIS_TYPES.HYPOTHESIS ? BASIS_TYPES.STAT_ESTIMATE : null,
      reason: rampReason,
      benchmarkIds: ['hypothesis_inbound_channels', 'chartmogul_gtm_2025'],
      formula: '立ち上がり係数 = 0か月時 1.00 ／ kか月立ち上がり時は初月 max(0.15, 1/(k+1)) から (k+1)か月目で 1.00 へ線形到達（代理店含む全フロー型活動に共通適用）',
      assumptions: 'ChartMogul Go-To-Market Report (2025) では初期SaaSが軌道に乗るまで一定の立ち上がり期間を要する実態が示されています。具体的な係数は実測ではなくツール上の暫定線形補間であり、0か月指定時は代理店を含め初月から100%稼働します。'
    };

    // --------------------------------------------------
    // 4. 販売・マーケティング活動量の年間増減率（%/年）
    //    市場成長による自動加算や、定性選択「拡大」への勝手な+18%加算は廃止
    // --------------------------------------------------
    let trendCons = 0;
    let trendStd = 0;
    let trendAgg = 0;
    let trendBasis = BASIS_TYPES.HYPOTHESIS;
    let trendSecondary = null;
    let trendReason = '';

    if ((inputs.activityTrend === 'expand' || inputs.activityTrend === 'shrink') && isNum(inputs.customActivityGrowthRate)) {
      const uRate = round1(clamp(inputs.customActivityGrowthRate, -80, 200));
      trendCons = uRate;
      trendStd = uRate;
      trendAgg = uRate;
      trendBasis = BASIS_TYPES.USER_PLAN;
      trendReason = `利用者が入力した活動量の年間増減率計画（${uRate >= 0 ? '+' : ''}${uRate}%/年）を計画値として全シナリオ共通で適用しました。`;
    } else if (inputs.activityTrend === 'maintain') {
      const tDef = HYP.activityTrend.maintain;
      trendCons = tDef.conservative;
      trendStd = tDef.standard;
      trendAgg = tDef.aggressive;
      trendBasis = BASIS_TYPES.USER_PLAN;
      trendReason = '販売活動方針「維持」に基づき、活動量の年間増減率を 0%/年 としました。';
    } else if (inputs.activityTrend === 'expand') {
      const tDef = HYP.activityTrend.expand;
      trendCons = tDef.conservative;
      trendStd = tDef.standard;
      trendAgg = tDef.aggressive;
      trendBasis = BASIS_TYPES.HYPOTHESIS;
      trendSecondary = BASIS_TYPES.USER_PLAN;
      trendReason = `「拡大」方針が選択されていますが具体的な年間拡大率が未入力のため、標準は根拠のない上振れを避けて ${trendStd}%/年 とし、積極シナリオのみ暫定仮説 +${trendAgg}%/年 を設定しました（計画値を入力すると標準へ反映されます）。`;
    } else if (inputs.activityTrend === 'shrink') {
      const tDef = HYP.activityTrend.shrink;
      trendCons = tDef.conservative;
      trendStd = tDef.standard;
      trendAgg = tDef.aggressive;
      trendBasis = BASIS_TYPES.HYPOTHESIS;
      trendSecondary = BASIS_TYPES.USER_PLAN;
      trendReason = `「縮小」方針が選択されていますが具体的な縮小率が未入力のため、標準 ${trendStd}%/年・保守 ${trendCons}%/年・積極 ${trendAgg}%/年 の暫定仮説を設定しました。`;
    } else {
      const tDef = HYP.activityTrend.unknown;
      trendCons = tDef.conservative;
      trendStd = tDef.standard;
      trendAgg = tDef.aggressive;
      trendBasis = BASIS_TYPES.HYPOTHESIS;
      trendReason = `今後の方針が「不明」のため、ChartMogul Go-To-Market Report (2025)（ARR 1Mドル未満では縮小企業も多い実態）を踏まえ、標準は中立 ${trendStd}%/年（保守 ${trendCons}%・積極 +${trendAgg}%）の暫定仮説としています。`;
    }

    const trendProposal = {
      key: 'annualAcquisitionTrend',
      label: '販売活動量の年間増減率',
      unit: '%/年',
      step: 1,
      min: -80,
      max: 200,
      isRelevant: hasExternalChannels,
      values: {
        conservative: trendCons,
        standard: trendStd,
        aggressive: trendAgg
      },
      basisType: trendBasis,
      secondaryBasis: trendSecondary,
      reason: trendReason,
      benchmarkIds: ['hypothesis_inbound_channels', 'chartmogul_gtm_2025', 'fpp3_new_product'],
      formula: 'tか月目の活動量係数 = max(0.15, 1 + (年間増減率/100) × (t/12)) ※フロー型チャネルに適用（ストック型有限リストには自動適用しない）',
      assumptions: '市場成長傾向の定性評価による自動加算は行いません（市場上限と需要は飽和制御・利用上限で表現）。継続的な営業・広告・Web・代理店等のフロー型獲得活動量にのみ年次線形推移を適用し、指数爆発を防ぎます。'
    };

    // --------------------------------------------------
    // 5. 初期の事前引合・テスト導入からの契約獲得数（件）
    // --------------------------------------------------
    const pilots = isNum(inputs.pilotCount) ? inputs.pilotCount : 0;
    const intents = isNum(inputs.purchaseIntentCount) ? inputs.purchaseIntentCount : 0;
    const preInq = isNum(inputs.preInquiries) ? inputs.preInquiries : 0;
    const hasAnyPreInput = isNum(inputs.pilotCount) || isNum(inputs.purchaseIntentCount) || isNum(inputs.preInquiries);
    const prRates = HYP.prelaunchRates;

    const initialPipelineProposal = {
      key: 'initialPipelineWins',
      label: '事前引合・テスト導入からの初期獲得数',
      unit: '件（初期累計）',
      step: 0.5,
      min: 0,
      max: 1000000,
      isRelevant: hasAnyPreInput,
      values: {
        conservative: round1(pilots * prRates.pilot.conservative + intents * prRates.intent.conservative + preInq * prRates.preInquiry.conservative),
        standard: round1(pilots * prRates.pilot.standard + intents * prRates.intent.standard + preInq * prRates.preInquiry.standard),
        aggressive: round1(pilots * prRates.pilot.aggressive + intents * prRates.intent.aggressive + preInq * prRates.preInquiry.aggressive)
      },
      basisType: hasAnyPreInput ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      secondaryBasis: hasAnyPreInput ? BASIS_TYPES.MEASURED : null,
      reason: hasAnyPreInput
        ? `販売前のテスト導入（${pilots}件）・購入意向（${intents}件）・事前問合せ（${preInq}件）に対し、表明意向と実購買の乖離（FPP3）および段階水準を参考にした暫定仮説転換率を適用しました。`
        : '事前問い合わせ・購入意向・テスト導入が未入力（または0件）のため0件としています。',
      benchmarkIds: ['hypothesis_prelaunch_pipeline', 'fpp3_new_product'],
      formula: `テスト導入×${Math.round(prRates.pilot.standard * 100)}% + 購入意向×${Math.round(prRates.intent.standard * 100)}% + 事前問合せ×${Math.round(prRates.preInquiry.standard * 100)}%（標準シナリオ・各段階の重複なし前提）`,
      assumptions: '販売開始後1〜4か月目（無料体験期間を下限としつつ検討ラグを半減したリードタイム適用後）に初動集中型で順次有料契約化するストック資産。事前3項目および既存顧客追加販売に同一顧客を重複入力しない前提。'
    };

    // --------------------------------------------------
    // 6. 既存適合顧客への累計導入率（%）
    // --------------------------------------------------
    const existingActive = channels.includes('existing_upsell') && exPoolInfo.known && exPoolInfo.pool > 0;
    let exRateStd = HYP.existingCrossSellRate.standard;
    let exRateCons = round1(HYP.existingCrossSellRate.conservative * qual.consConvFactor);
    let exRateAgg = round1(HYP.existingCrossSellRate.aggressive * qual.aggConvFactor);
    let exBasis = BASIS_TYPES.HYPOTHESIS;
    let exSecondaryBasis = null;
    let exReason = '';

    if (isNum(inputs.simExistingSalesRate) && inputs.simExistingSalesRate >= 0) {
      exBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simExistingSalesRate === 0) {
        exRateCons = 0; exRateStd = 0; exRateAgg = 2.0;
        exReason = '類似サービスの既存顧客導入率実績（0%）を優先適用しました（標準・保守0%、積極のみ改善余地2.0%を暫定設定）。';
      } else {
        exRateStd = clamp(inputs.simExistingSalesRate, 0.1, 95);
        exRateCons = clamp(exRateStd * 0.6 * qual.consConvFactor, 0.1, 95);
        exRateAgg = clamp(exRateStd * 1.35 * qual.aggConvFactor, 0.2, 100);
        exSecondaryBasis = hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null;
        exReason = `類似サービスの既存顧客導入実績率（${inputs.simExistingSalesRate}%）を標準シナリオへ適用しました。`;
      }
    } else if (isNum(inputs.simExistingSalesCount) && inputs.simExistingSalesCount >= 0 && isNum(inputs.simTargetCustomers) && inputs.simTargetCustomers > 0) {
      exBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simExistingSalesCount === 0) {
        exRateCons = 0; exRateStd = 0; exRateAgg = 2.0;
        exReason = `類似サービスの販売実績（0件÷対象${inputs.simTargetCustomers}件＝0%）を優先適用しました（標準・保守0%、積極のみ2.0%を暫定設定）。`;
      } else {
        const impliedRate = (inputs.simExistingSalesCount / inputs.simTargetCustomers) * 100;
        exRateStd = clamp(impliedRate, 0.1, 95);
        exRateCons = clamp(exRateStd * 0.6 * qual.consConvFactor, 0.1, 95);
        exRateAgg = clamp(exRateStd * 1.35 * qual.aggConvFactor, 0.2, 100);
        exSecondaryBasis = hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null;
        exReason = `類似サービスの販売実績（${inputs.simExistingSalesCount}件÷対象${inputs.simTargetCustomers}件＝${round1(impliedRate)}%）を基準に設定しました。`;
      }
    } else if (!channels.includes('existing_upsell')) {
      exRateStd = 0; exRateCons = 0; exRateAgg = 0;
      exBasis = BASIS_TYPES.USER_PLAN;
      exReason = '販売チャネル「既存顧客への追加販売」が選択されていないため0%としています。';
    } else if (!exPoolInfo.known) {
      exBasis = BASIS_TYPES.INSUFFICIENT;
      exReason = '「既存顧客への追加販売」が選択されていますが、既存取引顧客数・適合顧客数が未入力のため獲得件数を確定できません。';
    } else if (exPoolInfo.pool === 0) {
      exRateStd = 0; exRateCons = 0; exRateAgg = 0;
      exBasis = BASIS_TYPES.USER_PLAN;
      exReason = '対象となる適合既存顧客数が0件と入力されているため0%としています。';
    } else {
      exReason = `${exPoolInfo.note}（${exPoolInfo.pool}件）に対する36か月累計クロスセル導入率の暫定仮説（標準15%）です。`;
    }

    const existingAdoptionProposal = {
      key: 'existingAdoptionRate',
      label: '既存適合顧客への累計導入率',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      isRelevant: channels.includes('existing_upsell') || isNum(inputs.simExistingSalesRate) || isNum(inputs.simExistingSalesCount),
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
      assumptions: 'ストック型の有限顧客資産として、リリース直後の案内で初動に契約が集中し未導入残存顧客の減少に伴い自然減衰します（既存顧客総数を超過しません）。'
    };

    // --------------------------------------------------
    // 7. メール・メルマガ接触顧客からの契約転換率（% / 接触ユニーク顧客数あたり）
    // --------------------------------------------------
    const emailSelected = channels.includes('email');
    const emailHasAdds = isNum(inputs.emailMonthlyNewAdditions) && inputs.emailMonthlyNewAdditions > 0;
    const emailNeedsFitInput = emailSelected && emailPoolInfo.missingFitFromListOnly && !emailHasAdds;
    const bmEmail = BM_LIB.getBaselineEmailConversion(inputs.emailRelationship);
    const emStd = round2(bmEmail.standard);
    const emCons = round2(clamp(bmEmail.conservative * qual.consConvFactor, 0.01, emStd));
    const emAgg = round2(clamp(bmEmail.aggressive * qual.aggConvFactor, emStd, 25));

    let emailBasis = bmEmail.basisType;
    let emailSecBasis = bmEmail.secondaryBasis || (hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null);
    let emailReason = '「メール・メルマガ」チャネル未選択のため計算対象外です。';
    if (emailSelected) {
      if (emailNeedsFitInput) {
        emailBasis = BASIS_TYPES.INSUFFICIENT;
        emailSecBasis = BASIS_TYPES.HYPOTHESIS;
        emailReason = `保有配信総数（${(inputs.emailListCount || 0).toLocaleString()}件）が入力されていますが、「販売対象に適合するユニーク顧客数」が未入力のため保有リストからの獲得は通常試算へ自動算入していません（0件扱い）。適合ユニーク顧客数を入力するか、暫定仮説（配信総数の${Math.round(HYP.provisionalEmailListFitRatio * 100)}%）を採用してください。なお、転換率の参考仮説は${bmEmail.tierLabel}です。`;
      } else {
        emailReason = `${bmEmail.tierLabel}。`;
        if (emailPoolInfo.usedProvisionalFromList) {
          emailReason += `※適合ユニーク顧客数未入力につき、利用者の暫定仮説採用に基づき配信総数の${Math.round(HYP.provisionalEmailListFitRatio * 100)}%を適合母数と仮定しています。`;
        }
        if (!isNum(inputs.emailMonthlyContactCount) && emailPoolInfo.known && emailPoolInfo.pool > 0) {
          emailReason += ` 月間接触数が未入力のため、初期リストを${HYP.emailDefaultRolloutMonths}か月で順次接触する暫定仮説を使用しています（確定計画ではありません）。`;
        }
      }
    }

    const emailStockProposal = {
      key: 'emailStockConversionRate',
      label: 'メール接触ユニーク顧客からの契約率',
      unit: '%',
      step: 0.05,
      min: 0,
      max: 50,
      isRelevant: emailSelected,
      values: {
        conservative: emCons,
        standard: emStd,
        aggressive: emAgg
      },
      basisType: emailBasis,
      secondaryBasis: emailSecBasis,
      reason: emailReason,
      benchmarkIds: bmEmail.benchmarkIds,
      formula: `当月メール獲得 = (当月新規接触ユニーク顧客数 + 新規追加配信先接触) × メール契約転換率 ※接触から${HYP.emailFollowupMonthlyWeights.length}か月にわたる暫定仮説配分（${HYP.emailFollowupMonthlyWeights.map((w) => Math.round(w * 100) + '%').join('・')}）で計上`,
      assumptions: '外部調査のCTR（Mailchimp/GetResponse）や送信数あたり返信率（Belkins）と、獲得リード分母の成約率（First Page Sage）は分母が異なるため、本指標の通算契約率は暫定仮説として分類しています。Apple MPP影響を受ける開封率は不使用。また4か月分散配分および月間接触数未入力時の初期リスト3か月順次接触も暫定仮説であり、Belkins統計が示すステップ別返信割合を月次契約割合へそのまま代用したものではありません。'
    };

    // --------------------------------------------------
    // 8. 直接営業（電話・訪問）の商談化率・商談成約率
    // --------------------------------------------------
    const directSelected = channels.includes('direct_sales');
    const bmSales = BM_LIB.getBaselineDirectSalesRates(inputs.directSalesApproachType, inputs.customerScale);
    const meetStd = round2(bmSales.meeting.standard);
    const meetCons = round2(clamp(bmSales.meeting.conservative * qual.consConvFactor, 0.05, meetStd));
    const meetAgg = round2(clamp(bmSales.meeting.aggressive * qual.aggConvFactor, meetStd, 60));

    const repFallbackUnit = HYP.salesRepMonthlyActivity[inputs.directSalesApproachType || 'cold_prospect'] || 40;
    const directMeetingProposal = {
      key: 'directMeetingRate',
      label: '直接営業の商談化率（対アプローチ数）',
      unit: '%',
      step: 0.05,
      min: 0,
      max: 100,
      isRelevant: directSelected,
      values: {
        conservative: meetCons,
        standard: meetStd,
        aggressive: meetAgg
      },
      basisType: bmSales.meeting.basisType,
      secondaryBasis: bmSales.meeting.secondaryBasis || (hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null),
      reason: directSelected
        ? `${bmSales.meeting.tierLabel}を基準に設定しました。`
        : '「電話・訪問営業」チャネル未選択のため計算対象外です。',
      benchmarkIds: bmSales.meeting.benchmarkIds,
      formula: '月間商談数 = 月間アプローチ件数 × 商談化率（新規営業リスト残存数で上限管理）',
      assumptions: `アプローチ種別（新規架電コール数／新規ユニーク営業先／既接点個別提案）の分母に一致する基準を設定。営業件数が未入力で担当者数のみの場合は、選択アプローチ種別に応じた暫定仮説（1人月${repFallbackUnit}件）を使用。`
    };

    let closeStd = round1(bmSales.close.standard);
    let closeCons = round1(clamp(bmSales.close.conservative * qual.consConvFactor, 0.5, closeStd));
    let closeAgg = round1(clamp(bmSales.close.aggressive * qual.aggConvFactor, closeStd, 85));
    let closeBasis = bmSales.close.basisType;
    let closeSecondary = hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null;
    let closeBenchIds = bmSales.close.benchmarkIds;
    let closeReason = directSelected
      ? `${bmSales.close.tierLabel}を基準に設定しました。`
      : '「電話・訪問営業」チャネル未選択のため計算対象外です。';

    if (isNum(inputs.simSalesCloseRate) && inputs.simSalesCloseRate >= 0) {
      closeBasis = BASIS_TYPES.SIMILAR;
      closeBenchIds = [];
      if (inputs.simSalesCloseRate === 0) {
        closeCons = 0; closeStd = 0; closeAgg = 3.0;
        closeSecondary = null;
        closeReason = '類似サービスの営業成約率実績（0%）を優先適用しました（標準・保守0%、積極のみ改善余地3.0%を暫定設定）。';
      } else {
        closeStd = round1(clamp(inputs.simSalesCloseRate, 0.5, 85));
        closeCons = round1(clamp(closeStd * 0.65 * qual.consConvFactor, 0.2, 75));
        closeAgg = round1(clamp(closeStd * 1.3 * qual.aggConvFactor, 1.0, 90));
        closeReason = `類似サービスの営業成約率実績（${inputs.simSalesCloseRate}%）を標準シナリオへ優先適用しました。`;
      }
    }

    const directCloseProposal = {
      key: 'directCloseRate',
      label: '直接営業の商談→成約率（対商談数）',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      isRelevant: directSelected,
      values: {
        conservative: closeCons,
        standard: closeStd,
        aggressive: closeAgg
      },
      basisType: closeBasis,
      secondaryBasis: closeSecondary,
      reason: closeReason,
      benchmarkIds: closeBenchIds,
      formula: '直接営業月間獲得数 = 月間商談数 × 商談成約率（分母：有効商談数）',
      assumptions: 'B2B SaaSのSQL→Opportunity→Closedの乗算参考値（企業規模別）。アプローチ全体への通し率と区別した第2段階転換率です。'
    };

    // --------------------------------------------------
    // 9. 無料体験→有料転換率（%）
    // --------------------------------------------------
    const bmTrial = BM_LIB.getBaselineTrialConversion(inputs.hasFreeTrial, inputs.freeTrialCardRequired, inputs.customerType);
    const visitorRates = BM_LIB.getVisitorToTrialRates(inputs.freeTrialCardRequired);
    let trialConvStd = round1(bmTrial.standard);
    let trialConvCons = round1(clamp(bmTrial.conservative * qual.consConvFactor, 0.3, 70));
    let trialConvAgg = round1(clamp(bmTrial.aggressive * qual.aggConvFactor, 1.0, 85));
    let trialBasis = BASIS_TYPES.STAT_ESTIMATE;
    let trialSecondaryBasis = hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null;
    let trialBenchmarkIds = hasTraitConvMod
      ? ['chartmogul_conversion_2026', 'hypothesis_service_traits_modifier']
      : ['chartmogul_conversion_2026'];
    let trialReason = `ChartMogul & ProductLed「The SaaS Conversion Report (2026)」（200製品・登録後6か月以内の有料転換率）の${bmTrial.tierLabel}を標準シナリオへ適用しました。`;
    let trialFormula = `標準有料転換率 = 調査基準値 ${bmTrial.standard}%（定性補正倍率 ×1.00）`;

    if (isNum(inputs.simTrialConvRate) && inputs.simTrialConvRate >= 0) {
      trialBasis = BASIS_TYPES.SIMILAR;
      if (inputs.simTrialConvRate === 0) {
        trialConvCons = 0; trialConvStd = 0; trialConvAgg = 2.0;
        trialSecondaryBasis = null;
        trialBenchmarkIds = [];
        trialReason = '類似サービスの無料体験→有料転換率実績（0%）を外部統計より優先して適用しました（標準・保守0%、積極のみ改善余地2.0%を暫定設定）。';
        trialFormula = '標準・保守 = 類似実績 0% ／ 積極 = 改善余地仮定 2.0%';
      } else {
        trialConvStd = round1(clamp(inputs.simTrialConvRate, 0.5, 85));
        trialConvCons = round1(clamp(trialConvStd * 0.68 * qual.consConvFactor, 0.2, 75));
        trialConvAgg = round1(clamp(trialConvStd * 1.32 * qual.aggConvFactor, 1.0, 90));
        trialSecondaryBasis = hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null;
        trialBenchmarkIds = hasTraitConvMod ? ['hypothesis_service_traits_modifier'] : [];
        trialReason = `類似サービスの無料体験→有料転換率実績（${inputs.simTrialConvRate}%）を外部統計より優先して適用しました。`;
        trialFormula = `標準有料転換率 = 類似実績 ${inputs.simTrialConvRate}%`;
      }
    }

    const trialConversionProposal = {
      key: 'trialConversionRate',
      label: '無料体験からの有料転換率',
      unit: '%',
      step: 0.5,
      min: 0,
      max: 100,
      isRelevant: (channels.includes('seo_web') && (isNum(inputs.monthlyFreeTrials) || inputs.hasFreeTrial === 'yes')) || isNum(inputs.simTrialConvRate),
      values: {
        conservative: trialConvCons,
        standard: trialConvStd,
        aggressive: trialConvAgg
      },
      basisType: trialBasis,
      secondaryBasis: trialSecondaryBasis,
      reason: trialReason,
      benchmarkIds: trialBenchmarkIds,
      formula: trialFormula,
      assumptions: `分母は無料体験登録者数（2026年調査における「登録後6か月以内の有料転換率」）。SEO・Webの無料体験登録数およびWeb訪問数からの体験登録（${visitorRates.label}）に適用し、Web広告リードやメール配信には適用しません。`
    };

    // --------------------------------------------------
    // 10. SEO・Webサイト問い合わせ・資料請求からの契約率（%）
    // --------------------------------------------------
    const seoSelected = channels.includes('seo_web');
    const bmWebInq = BM_LIB.getBaselineWebInquiryConversion(inputs.webInquiryType);
    const webInqStd = round1(bmWebInq.standard);
    const webInqCons = round1(clamp(bmWebInq.conservative * qual.consConvFactor, 0.3, webInqStd));
    const webInqAgg = round1(clamp(bmWebInq.aggressive * qual.aggConvFactor, webInqStd, 50));

    const webInquiryProposal = {
      key: 'webInquiryConversionRate',
      label: 'Web問い合わせからの契約率',
      unit: '%',
      step: 0.1,
      min: 0,
      max: 100,
      isRelevant: seoSelected && !isNum(inputs.monthlyFreeTrials),
      values: {
        conservative: webInqCons,
        standard: webInqStd,
        aggressive: webInqAgg
      },
      basisType: bmWebInq.basisType,
      secondaryBasis: hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null,
      reason: seoSelected
        ? `${bmWebInq.tierLabel}を基準に設定しました。`
        : '「SEO・Webサイト」チャネル未選択のため計算対象外です。',
      benchmarkIds: bmWebInq.benchmarkIds,
      formula: 'Web経由月間契約数 = 月間問い合わせ数 × Web問い合わせ契約率（無料体験登録数が入力されている場合は体験側を優先）',
      assumptions: '旧版の一律20%仮説を廃止し、First Page Sage「B2B SaaS Funnel Benchmarks」のSEOチャネル段階別転換率を参考に、問い合わせ種別（資料DL / 導入相談・見積 / 混在）に応じて設定。'
    };

    // --------------------------------------------------
    // 11. Web広告：想定リード獲得単価（CPL）と広告リード契約率（%）
    // --------------------------------------------------
    const adsSelected = channels.includes('web_ads');
    const bmAds = BM_LIB.getBaselineAdCplAndConversion(inputs.customerType);
    const hasUserCpl = isNum(inputs.monthlyAdCpl) && inputs.monthlyAdCpl >= 0;

    const adCplProposal = {
      key: 'adCpl',
      label: 'Web広告 想定リード獲得単価（CPL）',
      unit: '円/件',
      step: 500,
      min: 0,
      max: 500000,
      isRelevant: adsSelected,
      values: hasUserCpl
        ? {
            conservative: Math.round(inputs.monthlyAdCpl),
            standard: Math.round(inputs.monthlyAdCpl),
            aggressive: Math.round(inputs.monthlyAdCpl)
          }
        : {
            conservative: bmAds.cpl.conservative,
            standard: bmAds.cpl.standard,
            aggressive: bmAds.cpl.aggressive
          },
      basisType: hasUserCpl ? BASIS_TYPES.USER_PLAN : bmAds.cpl.basisType,
      secondaryBasis: null,
      reason: !adsSelected
        ? '「Web広告」チャネル未選択のため計算対象外です。'
        : hasUserCpl
          ? `利用者が指定した想定リード獲得単価（${Math.round(inputs.monthlyAdCpl).toLocaleString()}円/件）をそのまま使用します。`
          : `${bmAds.cpl.tierLabel}を基準に、地域・媒体差の幅を含めた想定CPLを設定しました。`,
      benchmarkIds: hasUserCpl ? [] : bmAds.cpl.benchmarkIds,
      formula: '月間広告リード数 = 月間広告予算 ÷ 想定リード獲得単価（CPLが0の場合は獲得0件）',
      assumptions: '米国中心の検索広告ベンチマーク（1ドル=150円換算）を参考とした推定値であり、国内単価や出稿媒体（検索/SNS）と差が生じるため、実測CPLがある場合は入力値を優先します。'
    };

    const adConvStd = round1(bmAds.leadConv.standard);
    const adConvCons = round1(clamp(bmAds.leadConv.conservative * qual.consConvFactor, 0.2, adConvStd));
    const adConvAgg = round1(clamp(bmAds.leadConv.aggressive * qual.aggConvFactor, adConvStd, 30));

    const adLeadConvProposal = {
      key: 'adLeadConversionRate',
      label: 'Web広告リードからの契約率',
      unit: '%',
      step: 0.1,
      min: 0,
      max: 100,
      isRelevant: adsSelected,
      values: {
        conservative: adConvCons,
        standard: adConvStd,
        aggressive: adConvAgg
      },
      basisType: bmAds.leadConv.basisType,
      secondaryBasis: bmAds.leadConv.secondaryBasis || (hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null),
      reason: adsSelected
        ? `${bmAds.leadConv.tierLabel}を基準に設定しました。`
        : '「Web広告」チャネル未選択のため計算対象外です。',
      benchmarkIds: bmAds.leadConv.benchmarkIds,
      formula: 'Web広告月間獲得数 = (月間広告予算 ÷ 想定CPL) × 広告リード契約率',
      assumptions: 'First Page Sageの有料検索（PPC）Lead→成約 1.24%〜MQL→成約 3.46%を参考とした推定値。資料請求等を含む広告リード分母の通し率であり、個別商談成約率とは異なります。'
    };

    // --------------------------------------------------
    // 12. セミナー・展示会リードからの契約率（%）
    // --------------------------------------------------
    const seminarSelected = channels.includes('seminar');
    const bmSem = BM_LIB.getBaselineSeminarConversion();
    const semStd = round1(bmSem.standard);
    const semCons = round1(clamp(bmSem.conservative * qual.consConvFactor, 0.2, semStd));
    const semAgg = round1(clamp(bmSem.aggressive * qual.aggConvFactor, semStd, 30));

    const seminarConvProposal = {
      key: 'seminarLeadConversionRate',
      label: 'セミナー・展示会リードからの契約率',
      unit: '%',
      step: 0.1,
      min: 0,
      max: 100,
      isRelevant: seminarSelected,
      values: {
        conservative: semCons,
        standard: semStd,
        aggressive: semAgg
      },
      basisType: bmSem.basisType,
      secondaryBasis: hasTraitConvMod ? BASIS_TYPES.HYPOTHESIS : null,
      reason: seminarSelected
        ? `${bmSem.tierLabel}を基準に設定しました。`
        : '「セミナー・展示会」チャネル未選択のため計算対象外です。',
      benchmarkIds: bmSem.benchmarkIds,
      formula: '月間セミナー獲得数 = (年間開催回数 ÷ 12) × 1回あたり見込客数 × 本契約率',
      assumptions: 'ウェビナーリードの通し成約率（2.88%）を参考にした推定値。リアル展示会名刺等はより低い場合があるため実績に応じて調整してください。'
    };

    // --------------------------------------------------
    // 13. 販売代理店 1社あたり月間契約獲得数（件/月・社）
    // --------------------------------------------------
    const partnerSelected = channels.includes('partner');
    const ptDef = HYP.partnerMonthlyWins;
    const partnerProposal = {
      key: 'partnerMonthlyWins',
      label: '代理店1社あたり月間獲得数',
      unit: '件/月・社',
      step: 0.05,
      min: 0,
      max: 50,
      isRelevant: partnerSelected,
      values: {
        conservative: ptDef.conservative,
        standard: ptDef.standard,
        aggressive: ptDef.aggressive
      },
      basisType: partnerSelected ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      secondaryBasis: null,
      reason: partnerSelected
        ? `販売代理店1社あたり月間新規契約獲得数（標準 ${ptDef.standard.toFixed(2)}件/月＝年${round1(ptDef.standard * 12)}件）の暫定仮説を設定しました。`
        : '「販売代理店」チャネル未選択のため計算対象外です。',
      benchmarkIds: ['hypothesis_inbound_channels'],
      formula: '代理店月間獲得数 = 販売代理店数 × 1社あたり月間獲得数 × 立ち上がり係数（他チャネルと共通の立ち上がり計画を使用）',
      assumptions: '公開統計での一律標準が存在しないため暫定仮説として分類。立ち上がり期間には独立係数を置かず、利用者の「販売活動の立ち上がり期間」設定をそのまま反映します。'
    };

    // --------------------------------------------------
    // 14. 紹介・口コミ月間発生率（対有効契約数 %/月）
    // --------------------------------------------------
    const referralSelected = channels.includes('referral');
    const rfDef = HYP.referralMonthlyRate;
    const refStd = referralSelected ? rfDef.standard : 0;
    const refCons = referralSelected ? round2(rfDef.conservative * qual.consConvFactor) : 0;
    const refAgg = referralSelected ? round2(rfDef.aggressive * qual.aggConvFactor) : 0;

    const referralProposal = {
      key: 'referralMonthlyRate',
      label: '既存契約からの月間紹介発生率',
      unit: '%/月',
      step: 0.05,
      min: 0,
      max: 10,
      isRelevant: referralSelected,
      values: {
        conservative: refCons,
        standard: refStd,
        aggressive: refAgg
      },
      basisType: referralSelected ? BASIS_TYPES.HYPOTHESIS : BASIS_TYPES.USER_PLAN,
      reason: referralSelected
        ? `「顧客紹介・口コミ」選択に伴い、前月末有効契約数に対する控えめな月次紹介成約率（標準${rfDef.standard}%/月：年間約${round1(rfDef.standard * 12)}%相当）を暫定仮説として設定しました。`
        : '「顧客紹介・口コミ」チャネル未選択のため、根拠のない口コミ効果は0%としています。',
      benchmarkIds: ['hypothesis_inbound_channels'],
      formula: '当月紹介獲得数 = 前月末有効契約数 × 月間紹介発生率 × 市場未飽和係数',
      assumptions: '過大なバイラル成長を避けるため年数%相当に抑制。有効契約数の増加に応じて拡大し、市場飽和に近づくにつれ自然減衰します。'
    };

    const proposals = {
      initialPipelineWins: initialPipelineProposal,
      existingAdoptionRate: existingAdoptionProposal,
      emailStockConversionRate: emailStockProposal,
      directMeetingRate: directMeetingProposal,
      directCloseRate: directCloseProposal,
      trialConversionRate: trialConversionProposal,
      webInquiryConversionRate: webInquiryProposal,
      adCpl: adCplProposal,
      adLeadConversionRate: adLeadConvProposal,
      seminarLeadConversionRate: seminarConvProposal,
      partnerMonthlyWins: partnerProposal,
      referralMonthlyRate: referralProposal,
      rampUpMonths: rampUpProposal,
      annualAcquisitionTrend: trendProposal,
      monthlyChurnRate: churnProposal,
      leadTimeMonths: leadTimeProposal
    };

    return {
      sufficiency,
      qualitativeModifiers: qual,
      existingCustomerPool: exPoolInfo,
      emailCustomerPool: emailPoolInfo,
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
   * チャネル入力値と転換率パラメータから、新規顧客（外部）の月間基準獲得数とストック・フロー基盤を計算する
   */
  function computeChannelMonthlyBase(inputs, scParams, scenarioKey, sufficiencyStatus, proposalBundle) {
    const channels = Array.isArray(inputs.channels) ? inputs.channels : [];
    const { marketCeiling } = resolveMarketCeiling(inputs);
    const emailPoolInfo = proposalBundle && proposalBundle.emailCustomerPool
      ? proposalBundle.emailCustomerPool
      : resolveEmailCustomerPool(inputs, marketCeiling);

    // 1. 直接営業（電話・訪問：フロー活動量 × 段階別転換率、営業リスト保有時はストック上限を併用）
    let directMonthly = 0;
    let directCallsUsed = 0;
    let directUsesListCap = false;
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
          directUsesListCap = true;
        } else if (isNum(inputs.salesReps) && inputs.salesReps >= 0) {
          const repUnit = HYP.salesRepMonthlyActivity[inputs.directSalesApproachType || 'cold_prospect'] || 40;
          directCallsUsed = inputs.salesReps * repUnit;
          directSourceNote = `営業担当者 ${inputs.salesReps}名（暫定${repUnit}件/月・人）`;
          directUsesListCap = true;
        } else {
          directSourceNote = '月間営業件数・営業担当者数が未入力';
        }
        const meetings = directCallsUsed * (scParams.directMeetingRate / 100);
        directMonthly = meetings * (scParams.directCloseRate / 100);
      }
    }

    // 2. SEO・Webサイト（フロー型：最も直接的な入力1つのみ使用し二重計上しない）
    let seoMonthly = 0;
    let seoSourceNote = '未選択';
    if (channels.includes('seo_web')) {
      if (isNum(inputs.monthlyFreeTrials)) {
        seoMonthly = inputs.monthlyFreeTrials * (scParams.trialConversionRate / 100);
        seoSourceNote = `月間無料体験登録 ${inputs.monthlyFreeTrials}件 × 有料転換率 ${scParams.trialConversionRate}%`;
      } else if (isNum(inputs.monthlyWebInquiries)) {
        seoMonthly = inputs.monthlyWebInquiries * (scParams.webInquiryConversionRate / 100);
        seoSourceNote = `月間Web問合せ ${inputs.monthlyWebInquiries}件 × Web問合せ契約率 ${scParams.webInquiryConversionRate}%`;
      } else if (isNum(inputs.monthlyWebVisits)) {
        const vRates = BM_LIB.getVisitorToTrialRates(inputs.freeTrialCardRequired);
        const visitToLeadRate = inputs.hasFreeTrial === 'yes'
          ? (vRates[scenarioKey] ?? vRates.standard)
          : (HYP.webVisitToInquiryRate[scenarioKey] ?? HYP.webVisitToInquiryRate.standard);
        const convRate = inputs.hasFreeTrial === 'yes'
          ? (scParams.trialConversionRate / 100)
          : (scParams.webInquiryConversionRate / 100);
        seoMonthly = inputs.monthlyWebVisits * visitToLeadRate * convRate;
        seoSourceNote = `月間Web訪問 ${inputs.monthlyWebVisits}件 × 登録/問合せ率 ${(visitToLeadRate * 100).toFixed(1)}% × 転換率`;
      } else {
        seoSourceNote = 'Web訪問数・問合せ数・体験登録数が未入力';
      }
    }

    // 3. Web広告（フロー型：広告予算 ÷ 想定リード獲得単価CPL × 広告リード契約率）
    let adsMonthly = 0;
    let adsSourceNote = '未選択';
    if (channels.includes('web_ads')) {
      if (isNum(inputs.monthlyAdBudget) && inputs.monthlyAdBudget > 0) {
        const cpl = Math.max(0, Number(scParams.adCpl) || 0);
        if (cpl > 0) {
          const estimatedLeads = inputs.monthlyAdBudget / cpl;
          const convRate = scParams.adLeadConversionRate / 100;
          adsMonthly = estimatedLeads * convRate;
          adsSourceNote = `月間広告予算 ${inputs.monthlyAdBudget.toLocaleString()}円 ÷ 想定CPL ${Math.round(cpl).toLocaleString()}円 × 広告リード契約率 ${scParams.adLeadConversionRate}%`;
        } else {
          adsSourceNote = '想定リード獲得単価（CPL）が0円のため計算不可';
        }
      } else if (inputs.monthlyAdBudget === 0) {
        adsSourceNote = '月間広告予算 0円';
      } else {
        adsSourceNote = '月間広告予算が未入力';
      }
    }

    // 4. セミナー・展示会（フロー型）
    let seminarMonthly = 0;
    if (channels.includes('seminar') && isNum(inputs.annualSeminars) && inputs.annualSeminars > 0) {
      const fallbackLeads = HYP.seminarLeadsPerEvent[inputs.customerType] || HYP.seminarLeadsPerEvent.default;
      const leadsPerEvent = isNum(inputs.seminarLeadsPerEvent) && inputs.seminarLeadsPerEvent >= 0
        ? inputs.seminarLeadsPerEvent
        : fallbackLeads;
      const monthlyLeads = (inputs.annualSeminars / 12) * leadsPerEvent;
      seminarMonthly = monthlyLeads * (scParams.seminarLeadConversionRate / 100);
    }

    // 5. 販売代理店（フロー型・立ち上がり期間と連動）
    let partnerMonthly = 0;
    if (channels.includes('partner') && isNum(inputs.partnerCount) && inputs.partnerCount > 0) {
      partnerMonthly = inputs.partnerCount * Math.max(0, Number(scParams.partnerMonthlyWins) || 0);
    }

    // 6. メール・メルマガ（ストック型保有リスト ＋ フロー型新規追加配信先の明確な分離）
    let emailInitialPool = 0;
    let emailMonthlyContactCap = 0;
    let emailMonthlyNewAdditions = 0;
    let emailMonthlyRef = 0;
    let emailContactPlanIsHypothesis = false;
    let emailSourceNote = '未選択';
    const emailConvRate = clamp(Number(scParams.emailStockConversionRate) || 0, 0, 100) / 100;
    const emailHasUserContactCap = isNum(inputs.emailMonthlyContactCount);

    if (channels.includes('email')) {
      emailInitialPool = emailPoolInfo.known ? Math.max(0, emailPoolInfo.pool) : 0;
      emailMonthlyNewAdditions = isNum(inputs.emailMonthlyNewAdditions) && inputs.emailMonthlyNewAdditions > 0
        ? inputs.emailMonthlyNewAdditions
        : 0;

      if (inputs.emailMonthlyContactCount === 0) {
        emailMonthlyContactCap = 0;
        emailMonthlyRef = 0;
        emailSourceNote = '月間メール接触計画 0件（ユーザー指定）のため獲得 0件';
      } else if (emailHasUserContactCap && inputs.emailMonthlyContactCount > 0) {
        emailMonthlyContactCap = inputs.emailMonthlyContactCount;
        const steadyFlow = Math.min(emailMonthlyContactCap, emailMonthlyNewAdditions);
        const firstMonthSample = emailInitialPool > 0
          ? Math.min(emailInitialPool + emailMonthlyNewAdditions, emailMonthlyContactCap)
          : Math.min(emailMonthlyNewAdditions, emailMonthlyContactCap);
        emailMonthlyRef = firstMonthSample * emailConvRate;
        emailSourceNote = emailInitialPool > 0
          ? `適合プール ${Math.round(emailInitialPool).toLocaleString()}件をユーザー計画上限 ${Math.round(emailMonthlyContactCap).toLocaleString()}件/月で消化（新規追加 ${Math.round(emailMonthlyNewAdditions).toLocaleString()}件/月・追加消化 ${steadyFlow.toFixed(1)}件/月継続）`
          : (emailMonthlyNewAdditions > 0
            ? `月間新規配信追加 ${Math.round(emailMonthlyNewAdditions).toLocaleString()}件/月（接触上限 ${Math.round(emailMonthlyContactCap).toLocaleString()}件/月）`
            : '適合ユニーク顧客数が未入力（保有リスト分は未算入）');
      } else {
        // 月間接触数未入力時は、初期リストを仮説期間（3か月）で一巡接触する暫定仮説を明示（確定配信計画ではない）
        emailContactPlanIsHypothesis = emailInitialPool > 0;
        emailMonthlyContactCap = emailInitialPool > 0 ? Math.ceil(emailInitialPool / HYP.emailDefaultRolloutMonths) : 0;
        const activeSample = emailInitialPool > 0
          ? Math.min(emailInitialPool, emailMonthlyContactCap) + emailMonthlyNewAdditions
          : emailMonthlyNewAdditions;
        emailMonthlyRef = activeSample * emailConvRate;
        emailSourceNote = emailInitialPool > 0
          ? `月間接触数未入力のため適合プール ${Math.round(emailInitialPool).toLocaleString()}件を${HYP.emailDefaultRolloutMonths}か月で順次接触する暫定仮説を適用（確定配信計画ではありません・新規追加 ${Math.round(emailMonthlyNewAdditions).toLocaleString()}件/月）`
          : (emailMonthlyNewAdditions > 0
            ? `月間新規配信追加 ${Math.round(emailMonthlyNewAdditions).toLocaleString()}件/月 × 契約率 ${scParams.emailStockConversionRate}%`
            : (emailPoolInfo.missingFitFromListOnly
              ? '適合ユニーク顧客数未入力のため保有リストからの獲得は0件（適合数を入力するか暫定仮説を採用してください）'
              : 'メール配信先数・新規追加数が未入力'));
      }
    }

    // 7. 類似サービスの月間新規実績のみ入力され、個別チャネル数値が未入力の場合の補完
    const hasEnteredExternalChannelInput =
      (channels.includes('direct_sales') && (isNum(inputs.monthlySalesCalls) || isNum(inputs.salesReps) || isNum(inputs.simSalesMonthlyWins))) ||
      (channels.includes('seo_web') && (isNum(inputs.monthlyFreeTrials) || isNum(inputs.monthlyWebInquiries) || isNum(inputs.monthlyWebVisits))) ||
      (channels.includes('web_ads') && isNum(inputs.monthlyAdBudget)) ||
      (channels.includes('seminar') && isNum(inputs.annualSeminars)) ||
      (channels.includes('partner') && isNum(inputs.partnerCount)) ||
      (channels.includes('email') && ((emailPoolInfo.known && (emailPoolInfo.pool > 0 || emailPoolInfo.rawUnique === 0)) || emailMonthlyNewAdditions > 0));

    let similarFallbackMonthly = 0;
    const rawChannelSum = directMonthly + seoMonthly + adsMonthly + seminarMonthly + partnerMonthly + emailMonthlyRef;
    if (!hasEnteredExternalChannelInput && rawChannelSum === 0) {
      if (isNum(inputs.simMonthlyNew) && inputs.simMonthlyNew >= 0) {
        const mult = scenarioKey === 'conservative' ? 0.7 : scenarioKey === 'aggressive' ? 1.3 : 1.0;
        similarFallbackMonthly = inputs.simMonthlyNew * mult;
      } else if (isNum(inputs.simFirstYearNew) && inputs.simFirstYearNew >= 0) {
        const mult = scenarioKey === 'conservative' ? 0.7 : scenarioKey === 'aggressive' ? 1.3 : 1.0;
        similarFallbackMonthly = (inputs.simFirstYearNew / 12) * mult;
      } else if (sufficiencyStatus === 'provisional_adopted') {
        const provDef = HYP.provisionalFallbackMonthlyWins;
        const baseProv = inputs.customerType === 'BtoC' ? provDef.BtoC : inputs.customerType === 'BtoB' ? provDef.BtoB : provDef.default;
        const pMult = scenarioKey === 'conservative' ? provDef.conservativeMult : scenarioKey === 'aggressive' ? provDef.aggressiveMult : provDef.standardMult;
        similarFallbackMonthly = baseProv * pMult;
      }
    }

    // 参考用の初月基準サマリー（実際の月次重複調整は simulateScenarioRevenue 内で月ごとの稼働活動量に応じて動的に実施）
    const outboundPartRef = directMonthly + emailMonthlyRef;
    const inboundPartRef = seoMonthly + adsMonthly + seminarMonthly;
    const overlapDiscountRef = (outboundPartRef > 0 && inboundPartRef > 0)
      ? Math.min(outboundPartRef, inboundPartRef) * HYP.channelOverlapDiscountRate
      : 0;
    const rawBeforeOverlapRef = outboundPartRef + inboundPartRef + partnerMonthly + similarFallbackMonthly;
    const autoExternalMonthly = Math.max(0, rawBeforeOverlapRef - overlapDiscountRef);
    const effectiveExternalMonthly = isNum(scParams.baseExternalMonthlyNewOverride)
      ? scParams.baseExternalMonthlyNewOverride
      : autoExternalMonthly;

    const overrideRatio = autoExternalMonthly > 0 && isNum(scParams.baseExternalMonthlyNewOverride)
      ? scParams.baseExternalMonthlyNewOverride / autoExternalMonthly
      : 1;

    return {
      directMonthly: directMonthly * overrideRatio,
      directCallsUsed,
      directUsesListCap,
      seoMonthly: seoMonthly * overrideRatio,
      adsMonthly: adsMonthly * overrideRatio,
      seminarMonthly: seminarMonthly * overrideRatio,
      partnerMonthly: partnerMonthly * overrideRatio,
      emailMonthly: emailMonthlyRef * overrideRatio,
      emailInitialPool,
      emailMonthlyContactCap,
      emailMonthlyNewAdditions,
      emailHasUserContactCap,
      emailContactPlanIsHypothesis,
      emailConvRate,
      emailExpectedStockTotal: emailInitialPool * emailConvRate,
      similarFallbackMonthly: similarFallbackMonthly * overrideRatio,
      overlapDiscount: overlapDiscountRef * overrideRatio,
      autoExternalMonthly,
      effectiveExternalMonthly,
      hasDirectOverride: isNum(scParams.baseExternalMonthlyNewOverride),
      notes: {
        directSourceNote,
        seoSourceNote,
        adsSourceNote,
        emailSourceNote,
        hasOverlapAdjustment: overlapDiscountRef > 0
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
    const { totalMarket, targetMarket, marketCeiling } = resolveMarketCeiling(inputs);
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

    // ストック資産1：事前引合・テスト導入（初動1〜4か月集中）
    const prelaunchWeights = [0.42, 0.30, 0.18, 0.10];
    const rawPrelaunch = new Array(36).fill(0);
    for (let i = 0; i < prelaunchWeights.length; i++) {
      rawPrelaunch[i] = Math.max(0, scParams.initialPipelineWins) * prelaunchWeights[i];
    }

    // ストック資産2：既存顧客への追加販売（初動集中＋未導入残存母数減衰、既存上限超過不可）
    const rawExisting = new Array(36).fill(0);
    let cumExistingPlanned = 0;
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

    // リードタイムシフト（無料体験期間を下限維持）
    const trialMonthsFloor = getConfirmedFreeTrialMonths(inputs);
    const leadMonths = Math.max(0, Number(scParams.leadTimeMonths) || 0);
    const shortenedLead = leadMonths >= trialMonthsFloor
      ? trialMonthsFloor + (leadMonths - trialMonthsFloor) * 0.5
      : leadMonths;
    const shiftedPrelaunch = applyLeadTimeShift(rawPrelaunch, shortenedLead);
    const shiftedExisting = applyLeadTimeShift(rawExisting, leadMonths);

    // チャネル別基準値（ストック・フロー分離モデル）
    const channelBase = computeChannelMonthlyBase(inputs, scParams, scenarioKey, sufficiency.status, proposalBundle);

    // 営業リスト在庫管理（新規営業可能顧客リスト上限）
    const rawSalesListCap = isNum(inputs.salesLeadListSize) && inputs.salesLeadListSize >= 0
      ? Math.min(inputs.salesLeadListSize, marketCeiling)
      : Infinity;
    const dialMultiplier = inputs.directSalesApproachType === 'cold_dial' ? 5 : 1;
    const salesApproachCap = rawSalesListCap < Infinity ? rawSalesListCap * dialMultiplier : Infinity;
    let cumDirectApproaches = 0;
    let cumDirectWins = 0;

    // メール在庫・追加フロー管理（ストック型保有リスト ＋ フロー型新規増加、3%一律減衰なし）
    let uncontactedEmailStock = channelBase.emailInitialPool;
    let cumEmailContacted = 0;
    const emailFollowupWeights = HYP.emailFollowupMonthlyWeights; // 接触開始月からの暫定仮説配分（4か月分散）
    const stagedEmailFromSend = new Array(52).fill(0);

    // 既存顧客追加販売と既存関係メールの並走時の合計上限制御・月次重複計数
    const channelsList = Array.isArray(inputs.channels) ? inputs.channels : [];
    const hasExistingEmailCoexist = channelsList.includes('existing_upsell') && inputs.emailRelationship === 'existing';
    const combinedExistingHardCap = (inputs.emailRelationship === 'existing' && isNum(inputs.existingCustomers))
      ? Math.min(Math.max(0, inputs.existingCustomers), marketCeiling)
      : marketCeiling;
    let cumulativeEmailActual = 0;
    let totalOverlapDiscount36 = 0;
    let activeOverlapMonths = 0;

    // 外部・紹介の有料化キュー（リードタイム対応）
    const leadWhole = Math.floor(leadMonths);
    const leadFrac = leadMonths - leadWhole;
    const pendingEmailPaid = new Array(56).fill(0);
    const pendingFlowExternalPaid = new Array(56).fill(0);
    const pendingReferralPaid = new Array(56).fill(0);

    // コホート配列（最低契約期間制約対応）
    const minTerm = Math.max(0, Math.round(Number(inputs.minContractMonths) || 0));
    const monthlyChurnProb = clamp(scParams.monthlyChurnRate / 100, 0, 1);
    const rampMonths = Math.max(0, Math.round(Number(scParams.rampUpMonths) || 0));

    let initialCohort = Math.min(Math.max(0, Number(inputs.initialContracts) || 0), marketCeiling);
    const monthlyCohorts = new Array(36).fill(0);

    let cumulativeRevenue = 0;
    let cumulativeExistingActual = 0;
    const months = [];

    for (let t = 0; t < 36; t++) {
      const prevActive = initialCohort + monthlyCohorts.reduce((a, b) => a + b, 0);

      // 1. 当月解約数（最低契約期間考慮）
      let churn = 0;
      if (initialCohort > 0) {
        const c0 = Math.min(initialCohort, initialCohort * monthlyChurnProb);
        initialCohort = Math.max(0, initialCohort - c0);
        churn += c0;
      }

      for (let k = 0; k < t; k++) {
        const size = monthlyCohorts[k];
        if (size <= 0) continue;
        const elapsed = t - k;
        let rate = 0;
        if (minTerm <= 1) {
          rate = monthlyChurnProb;
        } else if (elapsed < minTerm) {
          rate = 0;
        } else if (elapsed === minTerm) {
          rate = Math.min(0.45, monthlyChurnProb * (1 + 0.25 * Math.min(minTerm - 1, 6)));
        } else {
          rate = monthlyChurnProb;
        }
        const ck = Math.min(size, size * rate);
        monthlyCohorts[k] = Math.max(0, size - ck);
        churn += ck;
      }

      const survivingBeforeNew = Math.max(0, initialCohort + monthlyCohorts.reduce((a, b) => a + b, 0));

      // 2. フロー型活動の立ち上がり・年間増減・市場未飽和度
      const rampFactor = rampMonths > 0 ? clamp((t + 1) / (rampMonths + 1), 0.15, 1.0) : 1.0;
      const trendFactor = clamp(1 + (scParams.annualAcquisitionTrend / 100) * (t / 12), 0.15, 3.0);
      const saturationRatio = marketCeiling < Infinity
        ? (marketCeiling > 0 ? clamp(prevActive / marketCeiling, 0, 1) : 1)
        : 0;
      const saturationDamping = marketCeiling < Infinity
        ? (marketCeiling > 0 ? Math.pow(Math.max(0, 1 - saturationRatio), 0.65) : 0)
        : 1.0;

      let thisEmailGen = 0;
      let thisFlowExternalGen = 0;
      let monthExtOverlap = 0;

      if (channelBase.hasDirectOverride) {
        // セクション2で月間新規基準獲得数を手動上書きしている場合は直接数値を使用
        thisFlowExternalGen = scParams.baseExternalMonthlyNewOverride * rampFactor * trendFactor * saturationDamping;
      } else {
        // 2a. 直接営業（営業リスト上限管理）
        let rawDirectGen = 0;
        if (channelBase.directMonthly > 0) {
          if (channelBase.directUsesListCap && channelBase.directCallsUsed > 0 && salesApproachCap < Infinity) {
            const remApproaches = Math.max(0, salesApproachCap - cumDirectApproaches);
            const plannedApproaches = channelBase.directCallsUsed * rampFactor * trendFactor * saturationDamping;
            const actualApproaches = Math.min(remApproaches, plannedApproaches);
            cumDirectApproaches += actualApproaches;
            const approachRatio = plannedApproaches > 0 ? actualApproaches / plannedApproaches : 0;
            rawDirectGen = channelBase.directMonthly * rampFactor * trendFactor * saturationDamping * approachRatio;
          } else {
            const remWins = Math.max(0, rawSalesListCap - cumDirectWins);
            rawDirectGen = Math.min(remWins, channelBase.directMonthly * rampFactor * trendFactor * saturationDamping);
          }
          cumDirectWins += rawDirectGen;
        }

        // 2b. 販売代理店（固有の立ち上がり係数は廃し、全フロー共通の立ち上がり計画 rampFactor を使用）
        const thisPartnerGen = channelBase.partnerMonthly * rampFactor * trendFactor * saturationDamping;

        // 2c. インバウンド系（Web・広告・セミナー）および類似補完フロー
        const rawInboundGen =
          (channelBase.seoMonthly + channelBase.adsMonthly + channelBase.seminarMonthly) *
          rampFactor *
          trendFactor *
          saturationDamping;
        const thisSimilarGen =
          channelBase.similarFallbackMonthly *
          rampFactor *
          trendFactor *
          saturationDamping;

        // 2d. メール（ストック保有リスト＋フロー新規追加：未接触プール消費＋月間追加分の継続接触）
        const emailFlowIn = channelBase.emailMonthlyNewAdditions * rampFactor * trendFactor * saturationDamping;
        let contactedThisMonth = 0;
        if (channelBase.emailHasUserContactCap) {
          if (channelBase.emailMonthlyContactCap > 0) {
            uncontactedEmailStock += emailFlowIn;
            contactedThisMonth = Math.min(uncontactedEmailStock, channelBase.emailMonthlyContactCap);
          } else {
            contactedThisMonth = 0;
          }
        } else {
          uncontactedEmailStock += emailFlowIn;
          const stockRolloutCap = channelBase.emailInitialPool > 0
            ? Math.ceil(channelBase.emailInitialPool / HYP.emailDefaultRolloutMonths)
            : 0;
          const contactCap = Math.max(stockRolloutCap, emailFlowIn);
          contactedThisMonth = contactCap > 0 ? Math.min(uncontactedEmailStock, contactCap) : 0;
        }
        uncontactedEmailStock = Math.max(0, uncontactedEmailStock - contactedThisMonth);
        cumEmailContacted += contactedThisMonth;

        const winsFromContact = contactedThisMonth * channelBase.emailConvRate * saturationDamping;
        if (winsFromContact > 0) {
          for (let w = 0; w < emailFollowupWeights.length; w++) {
            stagedEmailFromSend[t + w] += winsFromContact * emailFollowupWeights[w];
          }
        }
        const rawEmailGen = stagedEmailFromSend[t];

        // 2e. 月ごとの稼働獲得活動量に基づく動的重複控除（メール終了後等に不要な控除を残さない）
        const rawOutboundGen = rawDirectGen + rawEmailGen;
        if (rawOutboundGen > 0 && rawInboundGen > 0) {
          monthExtOverlap = Math.min(rawOutboundGen, rawInboundGen) * HYP.channelOverlapDiscountRate;
        }
        const extOverlapPool = rawOutboundGen + rawInboundGen;
        const extOverlapScale = extOverlapPool > 0 ? clamp(1 - monthExtOverlap / extOverlapPool, 0.7, 1) : 1;

        thisEmailGen = rawEmailGen * extOverlapScale;
        thisFlowExternalGen = (rawDirectGen + rawInboundGen) * extOverlapScale + thisPartnerGen + thisSimilarGen;
      }

      if (t + leadWhole < pendingEmailPaid.length) {
        pendingEmailPaid[t + leadWhole] += thisEmailGen * (1 - leadFrac);
      }
      if (leadFrac > 0 && t + leadWhole + 1 < pendingEmailPaid.length) {
        pendingEmailPaid[t + leadWhole + 1] += thisEmailGen * leadFrac;
      }

      if (t + leadWhole < pendingFlowExternalPaid.length) {
        pendingFlowExternalPaid[t + leadWhole] += thisFlowExternalGen * (1 - leadFrac);
      }
      if (leadFrac > 0 && t + leadWhole + 1 < pendingFlowExternalPaid.length) {
        pendingFlowExternalPaid[t + leadWhole + 1] += thisFlowExternalGen * leadFrac;
      }

      // 紹介・口コミ（前月末有効契約数×月間紹介率×市場未飽和度）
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

      // 3. 当月有料課金開始する新規契約（既存上限・既存並走重複・市場規模上限の制御）
      const candidatePrelaunch = shiftedPrelaunch[t];
      let candidateExisting = Math.min(
        shiftedExisting[t],
        Math.max(0, existingHardCap - cumulativeExistingActual)
      );
      let candidateEmail = pendingEmailPaid[t];

      let existingEmailCoexistDiscount = 0;
      if (hasExistingEmailCoexist && candidateExisting > 0 && candidateEmail > 0) {
        existingEmailCoexistDiscount = Math.min(candidateExisting, candidateEmail) * HYP.channelOverlapDiscountRate;
        const sumExEm = candidateExisting + candidateEmail;
        const exEmScale = sumExEm > 0 ? clamp(1 - existingEmailCoexistDiscount / sumExEm, 0.7, 1) : 1;
        candidateExisting *= exEmScale;
        candidateEmail *= exEmScale;
      }
      if (inputs.emailRelationship === 'existing' && isNum(inputs.existingCustomers)) {
        const remCombinedExisting = Math.max(0, combinedExistingHardCap - (cumulativeExistingActual + cumulativeEmailActual));
        if (candidateExisting + candidateEmail > remCombinedExisting && (candidateExisting + candidateEmail) > 0) {
          const capScale = remCombinedExisting / (candidateExisting + candidateEmail);
          candidateExisting *= capScale;
          candidateEmail *= capScale;
        }
      }

      const monthOverlapTotal = monthExtOverlap + existingEmailCoexistDiscount;
      if (monthOverlapTotal > 0) {
        totalOverlapDiscount36 += monthOverlapTotal;
        activeOverlapMonths += 1;
      }

      const candidateFlowExternal = pendingFlowExternalPaid[t];
      const candidateReferral = pendingReferralPaid[t];

      const totalCandidateNew = candidatePrelaunch + candidateExisting + candidateEmail + candidateFlowExternal + candidateReferral;
      const availableMarketRoom = Math.max(0, marketCeiling - survivingBeforeNew);

      let scale = 1.0;
      if (totalCandidateNew > availableMarketRoom && totalCandidateNew > 0) {
        scale = availableMarketRoom / totalCandidateNew;
      }

      const paidPrelaunch = candidatePrelaunch * scale;
      const paidExisting = candidateExisting * scale;
      const paidEmail = candidateEmail * scale;
      const paidFlowExternal = candidateFlowExternal * scale;
      const paidExternal = paidEmail + paidFlowExternal;
      const paidReferral = candidateReferral * scale;

      cumulativeExistingActual += paidExisting;
      cumulativeEmailActual += paidEmail;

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
          email: isInsufficient ? 0 : paidEmail,
          flowExternal: isInsufficient ? 0 : paidFlowExternal,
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
    if (scParams.initialPipelineWins > 0 || targetExistingTotal > 0 || channelBase.emailInitialPool > 0) {
      curvePatterns.push('ストック消化・初動集中型（既存顧客・事前引合・保有リスト）');
    }
    const hasFlowActivity = channelBase.directMonthly > 0 || channelBase.seoMonthly > 0 || channelBase.adsMonthly > 0 ||
      channelBase.seminarMonthly > 0 || channelBase.partnerMonthly > 0 || channelBase.emailMonthlyNewAdditions > 0 ||
      channelBase.similarFallbackMonthly > 0 || channelBase.hasDirectOverride;
    if (hasFlowActivity) {
      if (scParams.rampUpMonths > 0) curvePatterns.push('立ち上がり漸増型');
      if (scParams.annualAcquisitionTrend > 5) curvePatterns.push('拡大計画型（活動量増加）');
      else if (scParams.annualAcquisitionTrend < -5) curvePatterns.push('段階的縮小');
      else curvePatterns.push('安定獲得型（継続フロー活動）');
    }
    if (scParams.referralMonthlyRate > 0) {
      curvePatterns.push('認知拡大型（既存契約からの紹介）');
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
      cumEmailContacted,
      remainingEmailStock: Math.max(0, uncontactedEmailStock),
      totalOverlapDiscount36,
      activeOverlapMonths,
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

    // 1. 新規顧客獲得率（営業・Web・メール・広告・体験・代理店等の転換率を個別に±30%相当で比較）
    {
      const lowParams = {
        ...std,
        emailStockConversionRate: std.emailStockConversionRate * 0.70,
        directMeetingRate: std.directMeetingRate * 0.75,
        directCloseRate: std.directCloseRate * 0.85,
        trialConversionRate: std.trialConversionRate * 0.70,
        webInquiryConversionRate: std.webInquiryConversionRate * 0.70,
        adLeadConversionRate: std.adLeadConversionRate * 0.70,
        seminarLeadConversionRate: std.seminarLeadConversionRate * 0.70,
        partnerMonthlyWins: std.partnerMonthlyWins * 0.70,
        baseExternalMonthlyNewOverride: isNum(std.baseExternalMonthlyNewOverride)
          ? std.baseExternalMonthlyNewOverride * 0.70
          : null
      };
      const highParams = {
        ...std,
        emailStockConversionRate: Math.min(50, std.emailStockConversionRate * 1.30),
        directMeetingRate: Math.min(100, std.directMeetingRate * 1.25),
        directCloseRate: Math.min(100, std.directCloseRate * 1.15),
        trialConversionRate: Math.min(100, std.trialConversionRate * 1.30),
        webInquiryConversionRate: Math.min(100, std.webInquiryConversionRate * 1.30),
        adLeadConversionRate: Math.min(100, std.adLeadConversionRate * 1.30),
        seminarLeadConversionRate: Math.min(100, std.seminarLeadConversionRate * 1.30),
        partnerMonthlyWins: Math.min(50, std.partnerMonthlyWins * 1.30),
        baseExternalMonthlyNewOverride: isNum(std.baseExternalMonthlyNewOverride)
          ? std.baseExternalMonthlyNewOverride * 1.30
          : null
      };
      items.push({
        id: 'new_acq_rate',
        name: '新規顧客獲得率（営業・Web・メール等転換率）',
        rangeNote: '転換率 -30%相当 〜 +30%相当（活動量は固定）',
        lowLabel: '下振れ（-30%相当）',
        highLabel: '上振れ（+30%相当）',
        lowRevenue: evalVariant(inputs, lowParams),
        highRevenue: evalVariant(inputs, highParams),
        basisType: props.directCloseRate.basisType === BASIS_TYPES.SIMILAR && props.trialConversionRate.basisType === BASIS_TYPES.SIMILAR
          ? BASIS_TYPES.SIMILAR
          : BASIS_TYPES.HYPOTHESIS,
        researchAction: '1〜2か月のテスト営業・メール・LP配信による実際の「反応率・商談化率・有料転換率」の小規模計測'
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
    if (channels.includes('email') && !isNum(inputs.emailFitUniqueCustomers)) {
      add(
        'メール配信先の適合ユニーク顧客数・重複有無の整理',
        '保有メールアドレス数と契約単位の適合顧客数は異なる場合が多く、重複顧客や既存取引先を除くユニーク母数を確認することで予測の過大評価を防げます。',
        '高'
      );
    }

    if (channels.includes('web_ads') && !isNum(inputs.monthlyAdCpl)) {
      add(
        '自社媒体での小額テスト出稿による実測リード獲得単価（CPL）の把握',
        'Web広告は海外検索広告平均を参考値として使用していますが、国内単価や出稿媒体（検索・SNS）によって数倍異なるため初期テスト出稿での計測が有効です。',
        '高'
      );
    }

    if (channels.some((c) => ['direct_sales', 'seo_web', 'web_ads', 'seminar', 'partner', 'email'].includes(c)) && (!inputs.rampUpMonths || inputs.rampUpMonths === 'unknown')) {
      add(
        '販売・マーケティング体制の立ち上がり期間の見積もり',
        '立ち上がり期間が未指定のため暫定仮説を設定しています。採用・制作・代理店教育等に要する期間を反映すると初年度の推移が現実に近づきます。',
        '中'
      );
    }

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
