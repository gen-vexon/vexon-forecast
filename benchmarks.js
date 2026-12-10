'use strict';

/**
 * サブスクリプション売上予測 公開統計・ベンチマークおよび暫定仮説定義
 *
 * 原則:
 * 1. 実在が確認された公開調査・学術文献のみを「外部統計」として登録する。
 * 2. 公開統計で直接裏付けられない転換率・補正係数は「暫定仮説」として明確に区別する。
 * 3. 分母が異なる指標（例: Web訪問数あたり・無料体験登録数あたり・商談数あたり）を混同しない。
 */
(function (global) {
  const BASIS_TYPES = {
    MEASURED: '実測値',
    SIMILAR: '類似実績',
    STATISTICS: '外部統計',
    STAT_ESTIMATE: '外部統計を参考にした推定値',
    USER_PLAN: 'ユーザー入力・計画値',
    HYPOTHESIS: '暫定仮説',
    INSUFFICIENT: '推定不能'
  };

  // ドル建てARPA帯を円建て月額料金へ対応付ける固定換算レート（外部API不使用）
  const USD_JPY_RATE = 150;
  const USD_JPY_BASIS_NOTE = '想定換算レート：1ドル＝150円（2026年時点の概算固定基準）';

  const CHARTMOGUL_CHURN_TIERS = {
    all: { key: 'all', maxUsd: Infinity, bandLabel: '全単価帯平均（2,620社）', n: 2620, p25: 2.5, median: 5.6, p75: 11.3 },
    lt25: { key: 'lt25', maxUsd: 25, bandLabel: 'ARPA $25未満（約3,750円未満・980社）', n: 980, p25: 3.0, median: 6.0, p75: 12.0 },
    '25_100': { key: '25_100', maxUsd: 100, bandLabel: 'ARPA $25〜$100（約3,750〜15,000円未満・800社）', n: 800, p25: 3.2, median: 7.1, p75: 13.0 },
    '100_250': { key: '100_250', maxUsd: 250, bandLabel: 'ARPA $100〜$250（約15,000〜37,500円未満・400社）', n: 400, p25: 2.0, median: 5.0, p75: 10.3 },
    '250_500': { key: '250_500', maxUsd: 500, bandLabel: 'ARPA $250〜$500（約37,500〜75,000円未満・230社）', n: 230, p25: 1.9, median: 4.0, p75: 6.8 },
    '500_1000': { key: '500_1000', maxUsd: 1000, bandLabel: 'ARPA $500〜$1,000（約75,000〜150,000円未満・130社）', n: 130, p25: 0.8, median: 3.5, p75: 8.1 },
    gt1000: { key: 'gt1000', maxUsd: Infinity, bandLabel: 'ARPA $1,000超（約150,000円以上・90社）', n: 90, p25: 0.7, median: 3.6, p75: 7.6 }
  };

  const BENCHMARKS = {
    chartmogul_arpa_churn: {
      id: 'chartmogul_arpa_churn',
      name: '顧客単価（ARPA）帯別のSaaS月間顧客解約率統計',
      valueOrRange: '全2,620社 月間顧客解約率：中央値 5.6%（第25百分位［低解約側］2.5% ／ 第75百分位［高解約側］11.3%）｜ARPA帯別中央値（p25〜p75）：$25未満(980社) 6.0%(3.0〜12.0%)、$25〜$100(800社) 7.1%(3.2〜13.0%)、$100〜$250(400社) 5.0%(2.0〜10.3%)、$250〜$500(230社) 4.0%(1.9〜6.8%)、$500〜$1,000(130社) 3.5%(0.8〜8.1%)、$1,000超(90社) 3.6%(0.7〜7.6%)',
      sourceName: 'ChartMogul「SaaS Benchmarks（Churn & Retention）」',
      sourceUrl: 'https://chartmogul.com/benchmarks/',
      surveyPeriod: '2026年11月実績（2026年12月2日更新）',
      surveyTarget: 'ChartMogul接続のSaaS企業 2,620社（うち63%がARR 30万ドル未満、BtoB・BtoCセルフサーブ混在）',
      definition: '前月末の有料契約顧客数を分母とし、当月末に有料契約を継続していない顧客数の割合（顧客数ベース月次解約率＝Monthly Customer Churn Rate。売上ベースGross MRR Churn中央値5.8%とは区別）。',
      notes: '課金データの直接集計ですが、対象の63%がARR 30万ドル未満の初期企業かつBtoC/プロシューマー向けセルフサーブも含まれるため、全体・低中単価帯の解約率はBtoB専業サービスより高めに表れます。顧客属性・顧客規模補正や円換算（1ドル＝150円固定基準）を加えた値は「外部統計を参考にした推定値」として区別します。',
      basisType: BASIS_TYPES.STATISTICS
    },

    chartmogul_conversion_2026: {
      id: 'chartmogul_conversion_2026',
      name: 'SaaS 無料体験から6か月以内の有料転換率・Web訪問→体験登録率',
      valueOrRange: '無料登録から6か月以内の有料転換率｜全体中央値 8% ／ 無料体験・カード事前登録不要（全体の80%）：標準水準 4〜6%・上位25%水準 10〜15% ／ 無料体験・カード事前登録必須：中央値 30%（標準水準 25〜35%・上位25%水準 50〜60%） ／ BtoB全般：6〜10%（上位25% 15〜20%） ／ BtoC・混合型：5〜7%（上位25% 8〜12%）｜Web訪問→無料体験登録率：カード不要 約4.5%・カード必須 約3.5%',
      sourceName: 'ChartMogul & ProductLed「The SaaS Conversion Report (2026)」',
      sourceUrl: 'https://chartmogul.com/reports/saas-conversion-report/',
      surveyPeriod: '2026年1月調査（2026年2月4日公開）',
      surveyTarget: 'ソフトウェア製品 200件（BtoB 78%・BtoCまたは混合 22%、回答中心帯はARR 100万〜1,000万ドル・月額単価$50〜$249）',
      definition: '無料体験（Free Trial）登録者を分母とし、登録から6か月以内に有料契約へ転換した顧客の割合（無期限無料のフリーミアム［セルフサーブ標準3〜5%］やWeb訪問数分母とは区別）。',
      notes: 'クレジットカード等の決済情報事前登録の有無で転換率水準が大きく異なります。また「登録後6か月以内の累計転換率」であるため、体験終了直後だけでなくフォローアップ期間を経た遅行転換を含みます（課金開始リードタイムに整合させて反映）。',
      basisType: BASIS_TYPES.STATISTICS
    },

    recurly_churn_b2b_b2c: {
      id: 'recurly_churn_b2b_b2c',
      name: 'サブスクリプション業種別解約率・自発的/非自発的解約構造（補助参考）',
      valueOrRange: '全業種平均解約率 3.60%（自発的解約 2.34% ＋ 決済失敗等の非自発的解約 1.25%）｜業種別（原典上「median annual churn rates」表記）：SaaS 3.22%（上位四分位 1.78%）、専門サービス 3.44%、デジタルメディア 4.14%、EC 4.25%、教育 4.99%',
      sourceName: 'Recurly Research「Churn Rate Benchmarks」',
      sourceUrl: 'https://recurly.com/research/churn-rate-benchmarks/',
      surveyPeriod: '2026年7月公開データ（対象社数nは原典非公開）',
      surveyTarget: 'Recurly利用のサブスクリプション事業者（SaaS、専門サービス、デジタルメディア、EC、教育等）',
      definition: 'サブスクリプション契約の解約率（自発的解約と非自発的解約の内訳を含む）。ただし原典ページ上では業種別中央値に年次（annual）表記があり、請求周期構成およびサンプル社数が非公開。',
      notes: '原典上で月次・年次の集計定義およびサンプル数を確認できないため、月間解約率の算出数値へは直接統合せず、「法人向け（SaaS・専門サービス）は消費者向け（メディア・EC・教育）より解約率が低い」という構造傾向の参考資料としてのみ扱います。',
      basisType: BASIS_TYPES.STATISTICS
    },

    saas_capital_retention: {
      id: 'saas_capital_retention',
      name: 'BtoB SaaS 年間総売上維持率（GRR：参考区分・算出不使用）',
      valueOrRange: '非上場BtoB SaaS 年間GRR中央値：90%〜91%（高単価エンタープライズ［ACV $250k超］は95%）',
      sourceName: 'SaaS Capital「B2B SaaS Retention Benchmarks」',
      sourceUrl: 'https://www.saas-capital.com/wp-content/uploads/2023/05/RB28WS1-2023-B2B-SaaS-Retention-Benchmarks.pdf',
      surveyPeriod: '2023年調査（非上場BtoB SaaS企業 1,500社超対象）',
      surveyTarget: '主に中小〜大企業向け非上場BtoB SaaS企業',
      definition: '年間総売上維持率（Gross Revenue Retention：既存顧客からの年間維持売上 ÷ 期首売上、アップセル除く）。売上ベースかつ年次指標。',
      notes: 'GRRは売上ベースかつ年間契約を多く含む年次指標であり、顧客数ベースの月間顧客解約率（Logo Churn）とは定義が異なるため、本ツールの月間解約率推定には使用しません。',
      basisType: BASIS_TYPES.STATISTICS
    },

    fpp3_new_product: {
      id: 'fpp3_new_product',
      name: '新規製品・サービスの需要予測原則（類似事例法・購入意向補正・シナリオ法）',
      valueOrRange: '統計モデルの直接適用不可領域（類似製品類推・購入意向割引・シナリオ予測を推奨）',
      sourceName: 'Rob J. Hyndman & George Athanasopoulos『Forecasting: Principles and Practice (3rd ed.)』Section 6.6',
      sourceUrl: 'https://otexts.com/fpp3/judgmental.html',
      surveyPeriod: '第3版（オンライン公開学術テキスト）',
      surveyTarget: '過去実績を持たない新規製品・新規サービスの需要予測全般',
      definition: '実績時系列が存在しない新サービスにおいて、類似実績からの類推（Forecasting by analogy）、顧客購入意向調査（表明意向と実購買の乖離補正）、複数シナリオ提示を行う予測原則。',
      notes: '「購入意向あり」と回答した見込客が全員契約するわけではないため、表明段階に応じた保守的な割引補正が必要です。また各シナリオは統計的信頼区間や発生確率ではありません。',
      basisType: BASIS_TYPES.STATISTICS
    },

    hypothesis_prelaunch_pipeline: {
      id: 'hypothesis_prelaunch_pipeline',
      name: 'リリース前の事前引合・意向顧客からの初期有料転換率（暫定仮説）',
      valueOrRange: 'テスト導入: 35%〜65%（標準50%） / 購入意向あり: 20%〜50%（標準35%） / 事前問い合わせ: 8%〜22%（標準15%）',
      sourceName: 'ツール内暫定仮説（購入意向と実購買の乖離を考慮した段階別仮定）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: '販売開始前に獲得済みのテスト導入客・購入意向表明客・事前問い合わせ客',
      definition: '各段階の見込顧客数を分母とし、販売開始後初期（主に1〜4か月目）に有料契約へ至る割合。',
      notes: '表明された購入意向と実際の契約決裁には乖離が生じるため100%とはしません。テスト導入客と購入意向客を重複入力している場合は実態に合わせて調整が必要です。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_existing_cross_sell: {
      id: 'hypothesis_existing_cross_sell',
      name: '既存の適合取引顧客に対する追加販売（クロスセル）累計導入率（暫定仮説）',
      valueOrRange: '適合既存顧客の 8%〜25%（標準15%、初動集中型で36か月以内に段階到達）',
      sourceName: 'ツール内暫定仮説（既存顧客基盤への告知・追加提案モデル）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: '既存取引があり、かつ新サービスの対象条件に適合する顧客層',
      definition: '対象サービスに適合する既存顧客数を分母とし、36か月間で累計契約に至る上限導入率。リリース直後の告知で初動集中し、未導入母数の減少に伴い新規獲得ペースは減衰する。',
      notes: '既存顧客との取引深さ・営業接触頻度・既存業務との親和性に強く依存するため、小規模ヒアリングまたは先行案内で早期に実測値へ置き換えることを推奨します。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_direct_sales_funnel: {
      id: 'hypothesis_direct_sales_funnel',
      name: '直接営業（電話・訪問）の商談化率および商談→契約率（暫定仮説）',
      valueOrRange: '営業アプローチ→商談化率: 5%〜13%（標準8%） / 商談→契約率: 12%〜28%（標準20%） / 担当者1名あたりアプローチ: 月40件仮定',
      sourceName: 'ツール内暫定仮説（アウトバウンド営業2段階ファネル仮定）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: '新規見込客リストに対する電話・訪問等のアウトバウンド営業活動',
      definition: '①商談化率＝有効商談数÷月間営業アプローチ件数、②商談契約率＝新規契約数÷有効商談数（アプローチ全体に対する通し成約率は標準で約1.6%相当）。',
      notes: 'コールドコール中心か紹介・既存接点リストかで商談化率は数倍変動します。1か月程度のテスト営業で商談化率を計測し手動調整することを推奨します。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_inbound_channels: {
      id: 'hypothesis_inbound_channels',
      name: '問い合わせ転換率・広告獲得単価・各チャネル獲得効率・活動推移率（暫定仮説）',
      valueOrRange: '問い合わせ契約率: 12〜28%（標準20%） / Web広告想定リード獲得単価(CPL): 標準 2,500〜45,000円（保守×1.35・積極×0.75） / 紹介発生率: 月0.15〜0.70% / 活動方針別推移: 拡大+18%・維持0%・縮小-20%（年率）',
      sourceName: 'ツール内暫定仮説（チャネル別簡易獲得モデル・年次推移仮定）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: 'Web問い合わせ、Web広告、メルマガ、セミナー、販売代理店、顧客紹介、活動方針別推移',
      definition: '各チャネルの活動量から月間新規獲得数を推定する暫定係数、および定性方針（拡大・維持・縮小等）への年間推移率割当ルール。Web広告は「月間広告予算 ÷ 想定リード獲得単価(CPL) × 問い合わせ・リード契約率」で算定（無料体験登録者を分母とする有料転換率とは区別）。営業とWeb/広告併用時は12%の重複接触控除を適用。',
      notes: '広告CPLや代理店稼働率、拡大方針時の年間増減率は個別事業の計画実態で大きく変動するため暫定仮説として扱います。根拠のない過大な口コミ連鎖は計上しません。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_service_traits_modifier: {
      id: 'hypothesis_service_traits_modifier',
      name: 'サービス特性・市場環境による解約率・転換率のヒューリスティック補正（暫定仮説）',
      valueOrRange: '基準値に対する相対補正幅：最大 ±25%〜30% 以内に制限',
      sourceName: 'ツール内暫定仮説（定性評価の過大変動防止キャップ付き補正）',
      sourceUrl: '',
      surveyPeriod: '—（実測データによる裏付けなし・ヒューリスティック仮説）',
      surveyTarget: '利用頻度・業務依存度・データ蓄積・乗換容易性・サポート有無・市場環境などの定性項目',
      definition: '外部統計または類似実績の基準値に対し、定着要因（毎日利用・業務必須・継続的データ蓄積・乗換困難等）や獲得阻害要因（導入困難・競合多数・高価格等）を小幅な乗数として反映する補正ルール。',
      notes: '主観的な定性評価によって予測値が極端に変動することを防ぐため、補正合計には上下限キャップを設けています。',
      basisType: BASIS_TYPES.HYPOTHESIS
    }
  };

  function resolveChartMogulArpaTier(monthlyPrice) {
    const hasPrice = typeof monthlyPrice === 'number' && Number.isFinite(monthlyPrice) && monthlyPrice >= 0;
    if (!hasPrice) {
      return { hasPrice: false, usdPrice: null, tier: CHARTMOGUL_CHURN_TIERS.all };
    }
    const usdPrice = monthlyPrice / USD_JPY_RATE;
    let tier = CHARTMOGUL_CHURN_TIERS.gt1000;
    if (usdPrice < 25) tier = CHARTMOGUL_CHURN_TIERS.lt25;
    else if (usdPrice < 100) tier = CHARTMOGUL_CHURN_TIERS['25_100'];
    else if (usdPrice < 250) tier = CHARTMOGUL_CHURN_TIERS['100_250'];
    else if (usdPrice < 500) tier = CHARTMOGUL_CHURN_TIERS['250_500'];
    else if (usdPrice < 1000) tier = CHARTMOGUL_CHURN_TIERS['500_1000'];
    return { hasPrice: true, usdPrice: round2(usdPrice), tier };
  }

  /**
   * 顧客属性・月額単価（円）・対象顧客規模から基準月間顧客解約率（%）と参照ベンチマークを返す
   * 根拠統計: ChartMogul「SaaS Benchmarks」（2026年11月実績・2,620社）
   */
  function getBaselineMonthlyChurn(customerType, monthlyPrice, customerScale) {
    const { hasPrice, usdPrice, tier: rawStat } = resolveChartMogulArpaTier(monthlyPrice);

    let standard = rawStat.median;
    let conservative = rawStat.p75;
    let aggressive = rawStat.p25;
    let priceTierLabel = rawStat.bandLabel;
    let isAdjusted = false;
    let isRawQuartiles = true;
    let segmentNote = '';
    const benchmarkIds = ['chartmogul_arpa_churn'];

    if (customerType === 'BtoB') {
      isAdjusted = true;
      isRawQuartiles = false;
      benchmarkIds.push('recurly_churn_b2b_b2c');
      // ChartMogul統計は63%がARR $300k未満かつBtoC/個人向けセルフサーブを含むため、BtoB向け推定水準を設定
      if (!hasPrice) {
        conservative = 5.5; standard = 3.6; aggressive = 2.0;
        priceTierLabel = 'BtoB 標準推定基準（単価未入力・ChartMogul全社中央値5.6%に対しBtoB水準を推定）';
      } else if (rawStat.key === 'lt25') {
        conservative = 6.8; standard = 4.5; aggressive = 2.6;
        priceTierLabel = `BtoB 低単価帯（3,750円未満 / ${rawStat.bandLabel}）`;
      } else if (rawStat.key === '25_100') {
        conservative = 6.4; standard = 4.2; aggressive = 2.4;
        priceTierLabel = `BtoB 小規模・標準単価帯（3,750〜15,000円未満 / ${rawStat.bandLabel}）`;
      } else if (rawStat.key === '100_250') {
        conservative = 5.0; standard = 3.3; aggressive = 1.9;
        priceTierLabel = `BtoB 中堅単価帯（15,000〜37,500円未満 / ${rawStat.bandLabel}）`;
      } else if (rawStat.key === '250_500') {
        conservative = 4.0; standard = 2.6; aggressive = 1.5;
        priceTierLabel = `BtoB 中高単価帯（37,500〜75,000円未満 / ${rawStat.bandLabel}）`;
      } else if (rawStat.key === '500_1000') {
        conservative = 3.4; standard = 2.2; aggressive = 1.1;
        priceTierLabel = `BtoB 高単価帯（75,000〜150,000円未満 / ${rawStat.bandLabel}）`;
      } else {
        conservative = 3.1; standard = 2.0; aggressive = 1.0;
        priceTierLabel = `BtoB 最上位単価帯（150,000円以上 / ${rawStat.bandLabel}）`;
      }
      segmentNote = `ChartMogul ${rawStat.bandLabel}（中央値${rawStat.median}%）には低ARR・個人向けも含まれるため、BtoB法人水準へ調整。`;
    } else if (customerType === 'BtoC') {
      isAdjusted = true;
      isRawQuartiles = false;
      benchmarkIds.push('recurly_churn_b2b_b2c');
      if (!hasPrice) {
        conservative = 9.5; standard = 6.0; aggressive = 3.2;
        priceTierLabel = 'BtoC 標準推定基準（単価未入力）';
      } else if (rawStat.key === 'lt25') {
        conservative = 9.8; standard = 6.2; aggressive = 3.2;
        priceTierLabel = `BtoC 低単価帯（3,750円未満 / ${rawStat.bandLabel}）`;
      } else if (rawStat.key === '25_100') {
        conservative = 10.8; standard = 6.8; aggressive = 3.5;
        priceTierLabel = `BtoC 標準単価帯（3,750〜15,000円未満 / ${rawStat.bandLabel}）`;
      } else {
        conservative = 8.0; standard = 5.0; aggressive = 2.5;
        priceTierLabel = `BtoC 高単価帯（15,000円以上 / ${rawStat.bandLabel}）`;
      }
      segmentNote = `ChartMogul ${rawStat.bandLabel}（中央値${rawStat.median}%）および消費者向け解約傾向を参照したBtoC推定値。`;
    } else {
      // 顧客属性未選択：ChartMogul公開統計の中央値・第25/第75百分位を基準に使用
      isAdjusted = hasPrice; // 単価入力時は円→ドル固定レート換算を含む
      isRawQuartiles = true;
      priceTierLabel = hasPrice
        ? `属性未選択・${rawStat.bandLabel}`
        : `属性・単価未選択（${rawStat.bandLabel}）`;
      segmentNote = hasPrice
        ? `月額料金を${USD_JPY_BASIS_NOTE}でARPA帯に対応付け、ChartMogulの実測中央値・四分位数を参照。`
        : 'ChartMogul 2026年11月全2,620社の月間顧客解約率（p25・中央値・p75）をそのまま参照。';
    }

    // 対象顧客規模による補正（大企業は低解約、中小企業は小幅低減、個人事業主はやや高解約）
    let scaleNote = '';
    if (customerScale === 'enterprise') {
      standard *= 0.78;
      conservative = isRawQuartiles ? Math.min(rawStat.p75, standard * 1.55) : conservative * 0.82;
      aggressive *= 0.75;
      isAdjusted = true;
      isRawQuartiles = false;
      scaleNote = '対象顧客規模（大企業・中堅以上）による低減補正を適用。';
    } else if (customerScale === 'smb') {
      standard *= 0.92;
      conservative = isRawQuartiles ? Math.min(rawStat.p75, standard * 1.58) : conservative * 0.95;
      aggressive *= 0.90;
      isAdjusted = true;
      isRawQuartiles = false;
      scaleNote = '対象顧客規模（中小企業）による小幅補正を適用。';
    } else if (customerScale === 'individual') {
      standard *= 1.15;
      conservative = isRawQuartiles ? Math.max(rawStat.p75, standard * 1.60) : conservative * 1.15;
      aggressive *= 1.10;
      isAdjusted = true;
      isRawQuartiles = false;
      scaleNote = '対象顧客規模（個人・個人事業主）による上振れ補正を適用。';
    }

    return {
      conservative: round2(conservative),
      standard: round2(standard),
      aggressive: round2(aggressive),
      priceTierLabel,
      rawStat,
      usdPrice,
      hasPrice,
      isAdjusted,
      isRawQuartiles,
      segmentNote: `${segmentNote}${scaleNote}`.trim(),
      usdJpyRate: USD_JPY_RATE,
      exchangeNote: USD_JPY_BASIS_NOTE,
      benchmarkIds
    };
  }

  /**
   * ChartMogul & ProductLed「SaaS Conversion Report (2026)」に基づく無料体験→有料転換率（6か月以内）基準値
   */
  function getBaselineTrialConversion(hasFreeTrial, freeTrialCardRequired, customerType) {
    let conservative = 4.5;
    let standard = 8.0;
    let aggressive = 15.0;
    let tierLabel = '無料体験・カード要否不明（2026年調査 全体中央値8%）';

    if (freeTrialCardRequired === 'required') {
      conservative = 20.0;
      standard = 30.0;
      aggressive = 50.0;
      tierLabel = '決済情報事前登録あり（2026年調査 中央値30%・標準25〜35%・上位25%水準50〜60%）';
    } else if (freeTrialCardRequired === 'not_required') {
      if (customerType === 'BtoB') {
        conservative = 4.0;
        standard = 6.0;
        aggressive = 13.0;
        tierLabel = '決済情報事前登録なし・BtoB（2026年調査 カード不要標準4〜6%・上位25%水準10〜15%）';
      } else if (customerType === 'BtoC') {
        conservative = 3.0;
        standard = 5.0;
        aggressive = 10.0;
        tierLabel = '決済情報事前登録なし・BtoC（2026年調査 カード不要標準4〜6%・BtoC上位8〜12%）';
      } else {
        conservative = 3.5;
        standard = 5.0;
        aggressive = 12.5;
        tierLabel = '決済情報事前登録なし（2026年調査 標準4〜6%・上位25%水準10〜15%）';
      }
    } else {
      if (customerType === 'BtoB') {
        conservative = 5.0;
        standard = 8.0;
        aggressive = 17.5;
        tierLabel = 'カード要否不明・BtoB（2026年調査 BtoB標準6〜10%・上位25%水準15〜20%）';
      } else if (customerType === 'BtoC') {
        conservative = 3.5;
        standard = 6.0;
        aggressive = 10.0;
        tierLabel = 'カード要否不明・BtoC（2026年調査 BtoC・混合標準5〜7%・上位25%水準8〜12%）';
      } else {
        conservative = 4.5;
        standard = 8.0;
        aggressive = 15.0;
        tierLabel = 'カード要否不明・属性未選択（2026年調査 全製品中央値8%）';
      }
    }

    return {
      conservative,
      standard,
      aggressive,
      tierLabel,
      hasFreeTrial: hasFreeTrial || 'unknown',
      benchmarkIds: ['chartmogul_conversion_2026']
    };
  }

  /**
   * Webサイト訪問者→無料体験登録率（ChartMogul 2026 Conversion Report ファネル基準）
   */
  function getVisitorToTrialRates(freeTrialCardRequired) {
    if (freeTrialCardRequired === 'required') {
      return { conservative: 0.023, standard: 0.035, aggressive: 0.048, label: '3.5%（カード事前登録必須時の参考値）' };
    }
    return { conservative: 0.030, standard: 0.045, aggressive: 0.060, label: '4.5%（カード不要・標準時の参考値）' };
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  global.VexonBenchmarks = {
    BASIS_TYPES,
    USD_JPY_RATE,
    USD_JPY_BASIS_NOTE,
    CHARTMOGUL_CHURN_TIERS,
    BENCHMARKS,
    getBaselineMonthlyChurn,
    getBaselineTrialConversion,
    getVisitorToTrialRates
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.VexonBenchmarks;
  }
})(typeof window !== 'undefined' ? window : globalThis);
