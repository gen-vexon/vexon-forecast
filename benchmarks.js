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
    USER_PLAN: 'ユーザー入力・計画値',
    HYPOTHESIS: '暫定仮説',
    INSUFFICIENT: '推定不能'
  };

  const BENCHMARKS = {
    recurly_churn_b2b_b2c: {
      id: 'recurly_churn_b2b_b2c',
      name: 'BtoB / BtoC サブスクリプション月間顧客解約率ベンチマーク',
      valueOrRange: 'BtoB SaaS: 月間 約3.1%〜3.5%（上位層は1.5%〜2.0%以下） / BtoC SaaS・デジタル: 月間 約4.1%〜6.7%',
      sourceName: 'Recurly Research「Churn Rate Benchmarks」',
      sourceUrl: 'https://recurly.com/resources/report/churn-benchmarks/',
      surveyPeriod: '継続更新（サブスクリプション決済ネットワーク統計）',
      surveyTarget: 'Recurlyを利用するグローバルのBtoB・BtoCサブスクリプション事業者',
      definition: '月間の顧客数ベース解約率（自発的解約 Voluntary Churn と決済失敗等の非自発的解約 Involuntary Churn の合計）。分母は前月末の有効契約顧客数。',
      notes: '売上ベース解約率（MRR Churn）ではなく顧客数ベースの解約率。単価・顧客規模・決済手段（請求書払い vs 個人カード）で大きく変動する。',
      basisType: BASIS_TYPES.STATISTICS
    },

    chartmogul_arpa_churn: {
      id: 'chartmogul_arpa_churn',
      name: '顧客単価（ARPA）帯別のSaaS月間顧客解約率・継続率傾向',
      valueOrRange: 'ARPA $25未満: 月間顧客解約率中央値 約6.1% / $100〜$250帯: 月間換算 約3.8% / $500以上: 月間中央値 約2.2%（上位四分位は月間約1.3%）',
      sourceName: 'ChartMogul「SaaS Retention Report」',
      sourceUrl: 'https://chartmogul.com/reports/saas-retention-report/',
      surveyPeriod: '2023年〜2025年シリーズ（約2,500〜3,500社のSaaS課金データ分析）',
      surveyTarget: 'ChartMogul接続のグローバルSaaS企業（月額単価帯・顧客規模別）',
      definition: '月額平均顧客単価（ARPA）別の顧客数ベース月次解約率（Logo Churn）および12か月顧客維持率。',
      notes: '単価が低いセルフサーブ型（月額数千円以下）はBtoBでも解約率が高くなりやすく、単価が高い法人向けほど導入審査と定着により解約率が低下する。',
      basisType: BASIS_TYPES.STATISTICS
    },

    saas_capital_retention: {
      id: 'saas_capital_retention',
      name: 'BtoB SaaS 年間総売上維持率（GRR）と契約規模の関係',
      valueOrRange: '非上場BtoB SaaS GRR中央値: 年間 90%〜91%（高単価エンタープライズは95%前後）',
      sourceName: 'SaaS Capital「B2B SaaS Retention Benchmarks」',
      sourceUrl: 'https://www.saas-capital.com/wp-content/uploads/2023/05/RB28WS1-2023-B2B-SaaS-Retention-Benchmarks.pdf',
      surveyPeriod: '2023年調査（非上場BtoB SaaS企業 1,500社超対象）',
      surveyTarget: '主に中小〜大企業向け非上場BtoB SaaS企業',
      definition: '年間総売上維持率（GRR: 既存顧客からの年間維持売上 ÷ 期首売上、アップセル除く）。年間GRR 90%は単純月次換算で約0.88%/月の売上減に相当。',
      notes: 'GRRは売上ベース指標であり、年間契約中心のBtoB企業が多く含まれる。月額契約かつ低単価のSMB向けサービスでは顧客数ベース解約率はこれより高くなる点に注意。',
      basisType: BASIS_TYPES.STATISTICS
    },

    openview_plg_trial: {
      id: 'openview_plg_trial',
      name: 'SaaS Web訪問→無料体験登録率・無料体験→有料転換率',
      valueOrRange: 'Web訪問→無料体験登録率 中央値: 約3%〜4% / 無料体験→有料契約転換率 中央値: 約14%〜17%（上位四分位 25%以上）',
      sourceName: 'OpenView Partners「Product Benchmarks Report」',
      sourceUrl: 'https://openviewpartners.com/',
      surveyPeriod: 'OpenView Product Benchmarks（SaaS PLG調査）',
      surveyTarget: '無料体験（Free Trial）またはフリーミアムを提供するBtoB中心のSaaS企業',
      definition: '①無料体験登録率＝無料体験申込数÷ユニークWebサイト訪問数、②有料転換率＝有料契約移行数÷無料体験登録数。',
      notes: 'クレジットカード事前登録の有無や営業フォローの有無で転換率が大きく異なる（カード登録不要のセルフサーブでは10%〜15%前後、営業支援ありでは20%〜30%超の例がある）。フリーミアム（無期限無料）の有料転換率（中央値5%〜7%）とは区別する。',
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
      notes: '「購入意向あり」と回答した見込客が全員契約するわけではないため、表明段階（テスト導入・購入意向・単なる問い合わせ）に応じた保守的な割引補正が必要。また各シナリオは統計的信頼区間や発生確率ではない。',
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
      notes: '表明された購入意向と実際の契約決裁には乖離が生じるため100%とはしない。テスト導入客と購入意向客を重複入力している場合は実態に合わせて調整が必要。',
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
      notes: '既存顧客との取引深さ・営業接触頻度・既存業務との親和性に強く依存するため、小規模ヒアリングまたは先行案内で早期に実測値へ置き換えることを推奨。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_direct_sales_funnel: {
      id: 'hypothesis_direct_sales_funnel',
      name: '直接営業（電話・訪問）の商談化率および商談→契約率（暫定仮説）',
      valueOrRange: '営業アプローチ→商談化率: 5%〜13%（標準8%） / 商談→契約率: 12%〜28%（標準20%）',
      sourceName: 'ツール内暫定仮説（アウトバウンド営業2段階ファネル仮定）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: '新規見込客リストに対する電話・訪問等のアウトバウンド営業活動',
      definition: '①商談化率＝有効商談数÷月間営業アプローチ件数、②商談契約率＝新規契約数÷有効商談数（アプローチ全体に対する通し成約率は標準で約1.6%相当）。',
      notes: 'コールドコール中心か紹介・既存接点リストかで商談化率は数倍変動する。1か月程度のテスト営業で商談化率を計測し手動上書きすることを推奨。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_inbound_channels: {
      id: 'hypothesis_inbound_channels',
      name: '問い合わせ転換率・Web広告獲得単価・メール/展示会/代理店/紹介効率（暫定仮説）',
      valueOrRange: '問い合わせ→契約率: 12%〜28%（標準20%） / Web広告1リード獲得単価: 月額単価と属性に応じ 8,000〜35,000円 / 紹介発生率: 有効契約数の月0.15%〜0.70%（選択時のみ）',
      sourceName: 'ツール内暫定仮説（チャネル別簡易獲得モデル）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: 'Web問い合わせ、Web広告、メルマガ配信リスト、セミナー・展示会、販売代理店、顧客紹介',
      definition: '各チャネルの活動量（問い合わせ数・広告予算・配信可能リスト数・開催回数・代理店数・前月有効契約数）から月間新規獲得数を推定する暫定係数。営業とWeb/広告を併用する場合は重複接触調整（標準10%控除）を適用。',
      notes: '広告CPAや代理店稼働率は商材・競合入札状況で大きく変動するため暫定仮説として扱う。根拠のない過大な口コミ連鎖は計上しない。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_service_traits_modifier: {
      id: 'hypothesis_service_traits_modifier',
      name: 'サービス特性・市場環境による解約率・転換率のヒューリスティック補正（暫定仮説）',
      valueOrRange: '基準ベンチマークに対する相対補正幅: 最大 ±25%〜30% 以内に制限',
      sourceName: 'ツール内暫定仮説（定性評価の過大変動防止キャップ付き補正）',
      sourceUrl: '',
      surveyPeriod: '—（実測データによる裏付けなし・ヒューリスティック仮説）',
      surveyTarget: '利用頻度・業務依存度・データ蓄積・乗換容易性・サポート有無・市場環境などの定性項目',
      definition: '外部統計または類似実績の基準値に対し、定着要因（毎日利用・業務必須・継続的データ蓄積・乗換困難等）や獲得阻害要因（導入困難・競合多数・高価格等）を小幅な乗数として反映する補正ルール。',
      notes: '主観的な定性評価によって予測値が極端に跳ね上がることを防ぐため、補正合計には上下限キャップを設けている。',
      basisType: BASIS_TYPES.HYPOTHESIS
    }
  };

  /**
   * 顧客属性と月額単価（円）から基準となる月間顧客解約率（%）と参照ベンチマークを返す
   * （ChartMogul ARPA帯別傾向 + Recurly BtoB/BtoC統計を統合）
   */
  function getBaselineMonthlyChurn(customerType, monthlyPrice, customerScale) {
    const hasPrice = typeof monthlyPrice === 'number' && Number.isFinite(monthlyPrice);
    const price = hasPrice ? monthlyPrice : 0;
    let standard = 3.5;
    let conservative = 5.2;
    let aggressive = 2.2;
    let priceTierLabel = 'サブスクリプション全般基準';

    if (customerType === 'BtoC') {
      if (!hasPrice) {
        standard = 5.6;
        conservative = 7.8;
        aggressive = 3.8;
        priceTierLabel = 'BtoC 標準基準（単価未入力）';
      } else if (price < 1500) {
        standard = 6.5;
        conservative = 9.0;
        aggressive = 4.5;
        priceTierLabel = 'BtoC 低単価帯（1,500円未満）';
      } else if (price < 5000) {
        standard = 5.6;
        conservative = 7.8;
        aggressive = 3.8;
        priceTierLabel = 'BtoC 標準単価帯（1,500〜5,000円未満）';
      } else {
        standard = 4.5;
        conservative = 6.5;
        aggressive = 3.0;
        priceTierLabel = 'BtoC 高単価帯（5,000円以上）';
      }
    } else if (customerType === 'BtoB') {
      if (!hasPrice) {
        standard = 3.2;
        conservative = 4.8;
        aggressive = 2.0;
        priceTierLabel = 'BtoB 標準基準（単価未入力）';
      } else if (price < 4000) {
        standard = 4.5;
        conservative = 6.5;
        aggressive = 3.0;
        priceTierLabel = 'BtoB 低単価セルフサーブ帯（4,000円未満 / ARPA $25未満相当）';
      } else if (price < 15000) {
        standard = 3.2;
        conservative = 4.8;
        aggressive = 2.0;
        priceTierLabel = 'BtoB 小規模・標準単価帯（4,000〜15,000円未満）';
      } else if (price < 75000) {
        standard = 2.4;
        conservative = 3.6;
        aggressive = 1.5;
        priceTierLabel = 'BtoB 中堅単価帯（15,000〜75,000円未満 / ARPA $100〜$500相当）';
      } else {
        standard = 1.5;
        conservative = 2.4;
        aggressive = 0.9;
        priceTierLabel = 'BtoB 高単価帯（75,000円以上 / ARPA $500以上相当）';
      }

      // 対象顧客規模による微調整（大企業は低解約、個人事業主はやや高解約）
      if (customerScale === 'enterprise') {
        standard *= 0.8;
        conservative *= 0.85;
        aggressive *= 0.75;
      } else if (customerScale === 'individual') {
        standard *= 1.15;
        conservative *= 1.15;
        aggressive *= 1.15;
      }
    } else {
      standard = 3.5;
      conservative = 5.2;
      aggressive = 2.2;
      priceTierLabel = hasPrice
        ? 'サブスクリプション全般基準（顧客属性未選択）'
        : 'サブスクリプション全般基準（顧客属性・単価未入力）';
    }

    return {
      conservative: round2(conservative),
      standard: round2(standard),
      aggressive: round2(aggressive),
      priceTierLabel,
      benchmarkIds: ['recurly_churn_b2b_b2c', 'chartmogul_arpa_churn', 'saas_capital_retention']
    };
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  global.VexonBenchmarks = {
    BASIS_TYPES,
    BENCHMARKS,
    getBaselineMonthlyChurn
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.VexonBenchmarks;
  }
})(typeof window !== 'undefined' ? window : globalThis);
