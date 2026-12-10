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

  // 主要な暫定仮説係数の単一参照定義（benchmarks.js と forecast-engine.js の一致を保証）
  const HYPOTHESIS_DEFAULTS = {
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
    salesRepMonthlyActivity: {
      cold_dial: 400,
      cold_prospect: 40,
      warm_contact: 40
    },
    seminarLeadsPerEvent: { BtoB: 15, BtoC: 25, default: 20 },
    webVisitToInquiryRate: { conservative: 0.008, standard: 0.012, aggressive: 0.018 },
    channelOverlapDiscountRate: 0.12,
    provisionalFallbackMonthlyWins: {
      BtoB: 4,
      BtoC: 15,
      default: 6,
      conservativeMult: 0.5,
      standardMult: 1.0,
      aggressiveMult: 1.6
    },
    leadTime: {
      enterpriseLag: 1.5,
      smbLag: 0.5,
      hardAdoptionLag: 0.5,
      postTrialNoCardLag: 0.5,
      consExtraBtoB: 1.0,
      consExtraOther: 0.5,
      aggReduction: 0.5
    }
  };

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

    firstpagesage_b2b_saas_funnel: {
      id: 'firstpagesage_b2b_saas_funnel',
      name: 'BtoB SaaS チャネル別・検討段階別ファネル転換率ベンチマーク',
      valueOrRange: 'BtoB SaaS全体段階別平均：Lead→MQL 39% / MQL→SQL 38% / SQL→Opportunity(見積・契約書提示) 42% / Opportunity→Closed(成約) 37%（段階乗算の参考通算：Lead→成約 2.30%、MQL→成約 5.89%、SQL→成約 15.54%）｜チャネル別段階乗算Lead→成約：SEO 3.69%（訪問→Lead 2.1%、MQL→成約 9.00%）、PPC(検索広告) 1.24%（訪問→Lead 0.7%、MQL→成約 3.46%）、メール 3.04%（MQL→成約 7.07%）、ウェビナー 2.88%｜規模別 Opportunity→成約：小規模 46%・中小 39%・中堅 35%・大企業 31%',
      sourceName: 'First Page Sage「B2B SaaS Funnel Conversion Benchmarks」／「Sales Funnel Conversion Rate Benchmarks: 2026 Report」',
      sourceUrl: 'https://firstpagesage.com/seo-blog/b2b-saas-funnel-conversion-benchmarks-fc/',
      surveyPeriod: '2025年6月11日更新（10年間データ）および2026年8月10日更新（2017〜2025年データ）',
      surveyTarget: '主に年商1,000万〜1億ドルのBtoB SaaS企業 50社超（2026年全業種版はBtoB 65%・BtoC 20%・混合 15%）',
      definition: 'Lead＝連絡先を送信した非スパム見込客（資料DL・メルマガ登録等を含む初期段階）、MQL＝ターゲット適合かつ購買関心を示した見込客、SQL＝価格・仕様を確認し営業担当と商談中の見込客、Opportunity＝契約書・見積提示済案件。',
      notes: 'マーケティング支援会社の顧客実績に基づく平均値であり、一定の組織規模・運用体制が前提です。また各段階の平均転換率を乗算した通算値は直接観測された中央値ではないため、本ツールで乗算値や検討段階別補正値を用いる際は「外部統計を参考にした推定値」として区別します。',
      basisType: BASIS_TYPES.STATISTICS
    },

    mailchimp_getresponse_email: {
      id: 'mailchimp_getresponse_email',
      name: 'オプトインメール配信の平均クリック率（CTR）統計',
      valueOrRange: 'Mailchimp全業種平均クリック率：2.62%（Business & Finance 2.78%、Education 3.02%、Ecommerce 1.74%、購読解除率 0.22%）／ GetResponse全業種平均CTR：3.25%（ニュースレター 3.84%、自動トリガーメール 5.02%）',
      sourceName: 'Mailchimp「Email Marketing Benchmarks」／ GetResponse「Email Marketing Benchmarks (2024 Report)」',
      sourceUrl: 'https://mailchimp.com/resources/email-marketing-benchmarks/',
      surveyPeriod: 'Mailchimp公開ベンチマーク（1,000件以上配信）／ GetResponse 2023年通年（44億通超・500件以上アクティブ配信者）',
      surveyTarget: '配信許諾（オプトイン）済みの購読者・顧客リストに対する一斉キャンペーン・メルマガ配信',
      definition: '配信到達メール数を分母とするクリック率（CTR）。開封率（約35〜40%）はApple Mail Privacy Protection等の自動開封による影響を受けるため予測には不使用。',
      notes: 'メールのクリックはWebページ閲覧（訪問）であり、導入相談や商談（SQL）そのものではありません。クリック後の問い合わせ・リード化、およびその後の契約転換率を区別して適用します。',
      basisType: BASIS_TYPES.STATISTICS
    },

    belkins_cold_email_2026: {
      id: 'belkins_cold_email_2026',
      name: 'BtoB 新規開拓（コールド）メール返信率・フォローアップ回数別統計',
      valueOrRange: '総送信数あたり平均返信率：0.45%（経営者・オーナー宛 0.57%、従業員11〜50名規模 0.49%、1万名超企業 0.22%）｜ステップ別：初回返信率 0.59%（全返信の41.4%）、2〜6回目合計で全返信の58.6%（商談予約率は1〜2通目 約0.1%/通、3〜5通目 約0.2%/通、6通目以降は急減）',
      sourceName: 'Belkins「B2B Cold Email Response Rates (2026 Study)」／「Sales Follow-Up Statistics in B2B (2026 Study)」',
      sourceUrl: 'https://belkins.io/blog/cold-email-response-rates',
      surveyPeriod: '2025年1月〜12月実績（2026年6月26日更新）',
      surveyTarget: 'Belkins顧客キャンペーンのBtoB新規開拓コールドメール 7,530,489通（有効返信 34,393件）',
      definition: '総送信メール数を分母とし、自動返信・バウンスを除いたユニーク返信数の割合（開封率トラッキングは無効化）。',
      notes: '未接点リストへの新規開拓メールの実測値であり、既存取引先やオプトイン購読者への配信とは区別します。また同一リストへの送信反応は数回のフォローアップ（概ね3〜5ステップ）で一巡するため、同一顧客資産から毎月無期限に同率の新規獲得が続く前提とはしません。',
      basisType: BASIS_TYPES.STATISTICS
    },

    belkins_cold_calling_2026: {
      id: 'belkins_cold_calling_2026',
      name: 'BtoB 電話営業（コールドコール）接続率・会話率・商談化率統計',
      valueOrRange: '1発信あたり接続率：9.9%（ユニーク見込客1社あたり複数回架電時：24.5%）｜接続→会話率：58%｜会話→商談予約率：4.6%（上半期 6.8%・夏場 3.0%）｜発信回数あたり通し商談化率：約0.26〜0.27%（約370コールで1商談）',
      sourceName: 'Belkins「B2B Cold Calling Benchmarks 2026」',
      sourceUrl: 'https://belkins.io/blog/cold-calling-benchmarks',
      surveyPeriod: '2025年1月〜12月実績（2026年6月26日公開）',
      surveyTarget: 'BtoBアウトバウンドSDR架電 175,000コール超（NooksダイヤラーおよびHubSpotキャンペーン実績）',
      definition: '発信回数（Dial）分母とユニーク見込客（Prospect）分母を区別して集計したBtoB新規架電ファネル。',
      notes: '接点のない企業への新規架電統計であり、既存顧客や資料請求済リードへの個別提案とは商談化率が大きく異なります。',
      basisType: BASIS_TYPES.STATISTICS
    },

    localiq_wordstream_ads_2026: {
      id: 'localiq_wordstream_ads_2026',
      name: '検索連動型広告の業種別リード獲得単価（CPL）・コンバージョン率統計',
      valueOrRange: '全業種平均CPL：$66.69（150円換算 約10,000円、CPC $5.42・CVR 8.18%）｜法人関連：Business Services $93.69（約14,050円・CVR 4.85%）、Industrial & Commercial $75.19（約11,280円）、Education $77.48（約11,620円）｜消費者関連：Personal Services $54.60（約8,190円）、Shopping $49.40（約7,410円）、Arts & Entertainment $26.84（約4,030円）',
      sourceName: 'LocaliQ / WordStream「Search Advertising Benchmarks for Every Industry [2026 Data]」',
      sourceUrl: 'https://localiq.com/blog/search-advertising-benchmarks/',
      surveyPeriod: '2026年版（Google Ads・Microsoft Ads 23業種キャンペーン実績）',
      surveyTarget: '北米中心の検索広告運用キャンペーン（23業種）',
      definition: '広告クリック後にフォーム送信・電話・チャット・メール等で連絡（リード化）に至った1件あたり広告費（CPL＝広告費÷獲得リード数）。有料契約獲得単価（CAC）ではない。',
      notes: '米国中心の検索広告統計を1ドル＝150円固定基準で円換算した参考値です。日本国内の入札競合度、SNS・ディスプレイ等の媒体差、ターゲット業種により実態CPLは変動するため、自社実績CPLがある場合は直接入力を優先します。',
      basisType: BASIS_TYPES.STATISTICS
    },

    chartmogul_gtm_2025: {
      id: 'chartmogul_gtm_2025',
      name: 'SaaS企業の顧客獲得ペース・新規ARR成長率・販売サイクル統計',
      valueOrRange: '累計1,000契約到達期間：BtoB中央値 2年間（上位10%層は3か月未満、上位層11か月）／ 創業10年後にARR 1,000万ドル到達率：13% ／ 初期SaaS（ARR 100万ドル未満）の新規ビジネスARR前年比中央値：-24%（規模拡大後は中央値 +2%で安定）／ 販売サイクル：単価$25未満の約半数は7日以内、$250〜$500の約半数は30日超',
      sourceName: 'ChartMogul「The SaaS Go-To-Market Report」',
      sourceUrl: 'https://chartmogul.com/reports/saas-go-to-market-report/',
      surveyPeriod: '2025年6月11日公開（2024年Q1〜2025年Q1課金・CRMデータ）',
      surveyTarget: 'ChartMogul利用のBtoB・BtoC SaaS企業 2,500社（単価帯別はARR 30万ドル以上対象）',
      definition: '課金実績に基づく顧客数マイルストーン到達期間、新規獲得MRRの前年同期比、およびリード作成から初回課金までの販売サイクル日数中央値。',
      notes: '初期段階の企業でも新規ビジネス獲得の年間成長率が自動的にプラスになるとは限らないことを示しています。販売活動の拡大計画が入力されない限り、根拠のない年間プラス成長率や市場成長率の機械的加算は行いません。',
      basisType: BASIS_TYPES.STATISTICS
    },

    hypothesis_prelaunch_pipeline: {
      id: 'hypothesis_prelaunch_pipeline',
      name: 'リリース前の事前引合・意向顧客からの初期有料転換率（暫定仮説）',
      valueOrRange: 'テスト導入: 25〜55%（標準40%） / 購入意向あり: 12〜30%（標準20%） / 事前問い合わせ: 4〜13%（標準8%）',
      sourceName: 'ツール内暫定仮説（購入意向と実購買の乖離およびFirst Page Sage成約段階水準を参考にした段階別仮定）',
      sourceUrl: '',
      surveyPeriod: '—（直接の統計根拠なし・暫定仮説）',
      surveyTarget: '販売開始前に獲得済みのテスト導入客・購入意向表明客・事前問い合わせ客',
      definition: '各段階のユニーク見込顧客数を分母とし、販売開始後初期（主に1〜4か月目）に有料契約へ至る割合。',
      notes: '表明された購入意向と実際の契約決裁には乖離が生じるため控えめな転換率としています。テスト導入・購入意向・事前問い合わせおよび既存顧客追加販売の間で同一顧客を重複入力しない前提です。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_existing_cross_sell: {
      id: 'hypothesis_existing_cross_sell',
      name: '既存の適合取引顧客に対する追加販売累計導入率（暫定仮説）',
      valueOrRange: '直接提案等（既存顧客追加販売）累計導入率: 8%〜25%（標準15%） ／ 適合既存顧客数未入力時は取引顧客総数の暫定50%を対象と仮定',
      sourceName: 'ツール内暫定仮説（既存顧客基盤への告知・追加提案モデル）',
      sourceUrl: '',
      surveyPeriod: '—（直接の統計根拠なし・暫定仮説）',
      surveyTarget: '既存取引があり、かつ新サービスの対象条件に適合するユニーク顧客層',
      definition: '対象サービスに適合する既存顧客数を分母とし、36か月間に累計契約に至る割合。未導入残存母数の減少に伴い獲得ペースは自然に減衰し、対象顧客総数を超過しません。',
      notes: '既存顧客との取引深さ・商材の関連性に強く依存するため、一部顧客へのヒアリング等で実測値へ置き換えることを推奨します。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_email_conversion: {
      id: 'hypothesis_email_conversion',
      name: 'メール接触ユニーク顧客からの通算契約転換率・接触消化モデル（暫定仮説）',
      valueOrRange: '接触ユニーク顧客あたり通算契約率｜既存取引先: 0.80〜4.00%（標準2.00%） ／ 既接点（メルマガ・資料DL等）: 0.25〜1.20%（標準0.60%） ／ 新規開拓（未接点）: 0.03〜0.18%（標準0.08%） ／ 関係性不明: 0.12〜0.75%（標準0.35%）｜リスト適合数未入力かつ暫定仮説採用時: 総数の50% ／ 接触上限未入力時の初期消化: 3か月分割 ／ 成約計上時期分散: 4か月（40%・28%・20%・12%）',
      sourceName: 'ツール内暫定仮説（外部メール統計の分母差異を踏まえた架橋仮定）',
      sourceUrl: '',
      surveyPeriod: '—（直接の統計根拠なし・暫定仮説）',
      surveyTarget: 'メール配信先のうちサービス適合が確認されたユニーク顧客、および配信活動計画未指定時の補助仮定',
      definition: 'Mailchimp/GetResponseの平均CTR（2.62〜3.25%・分母：到達メール数）、Belkins新規開拓返信率（0.45%・分母：送信数）、First Page SageメールLead→成約（3.04%・MQL→成約 7.07%・分母：獲得リード/MQL）は分母が異なるため、ユニーク接触顧客あたりの通算成約率を直接導出できません。中間段階（クリック・返信から検討リード化・SQL化に至る割合）をツール側で仮置きした通算契約率を暫定仮説として設定しています。',
      notes: 'また、Belkins統計が示す「1通目 41.4%・2〜6通目 58.6%」は送信ステップ別の返信割合であり月別の契約割合ではないため、当ツールの4か月計上分散（40%・28%・20%・12%）および月間接触数未入力時の初期リスト3か月一巡消化もすべて暫定仮説として扱います。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_direct_sales_funnel: {
      id: 'hypothesis_direct_sales_funnel',
      name: '既接点営業の商談化率・営業担当者あたり月間活動量仮定（暫定仮説）',
      valueOrRange: '既接点・既存取引先提案→商談化率: 8〜25%（標準15%） / 担当者1名あたり月間活動仮定: 個別訪問・詳細提案 40件/月、架電コール数 400件/月',
      sourceName: 'ツール内暫定仮説（担当者数のみ入力時の活動量補完・既接点提案仮定）',
      sourceUrl: '',
      surveyPeriod: '—（統計根拠なし・暫定仮説）',
      surveyTarget: '月間営業件数が未入力で担当者数のみ入力された場合、および既接点・既存取引先向けの営業提案',
      definition: '月間営業件数が明示されていない場合にのみ担当者数から活動量を仮置きする暫定係数、および非コールド（既接点）営業の商談化率仮説。新規開拓営業の商談化率・成約率はBelkinsおよびFirst Page Sage統計を参照して区別します。',
      notes: '営業担当者あたりの活動件数は商材・移動有無・ツール活用で大きく変わるため、月間営業アプローチ件数を直接入力することを推奨します。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_inbound_channels: {
      id: 'hypothesis_inbound_channels',
      name: '販売代理店・顧客紹介・立ち上がり・活動推移・重複接触控除モデル（暫定仮説）',
      valueOrRange: '販売代理店1社あたり月間獲得数: 0.15〜0.60件（標準0.30件） ／ 既存契約からの月間紹介発生率: 0.10〜0.50%（標準0.25%） ／ 販売活動立ち上がり期間（不明時）: BtoB 保守6・標準3・積極1か月、その他 保守5・標準2・積極1か月（計画指定時は全シナリオ共通で指定値、代理店固有の別係数なし） ／ 販売活動量の年間増減率（計画率未入力時）: 維持 0%・拡大 保守0%/標準0%/積極+10%・縮小 保守-20%/標準-10%/積極0%・不明 保守-10%/標準0%/積極+5% ／ セミナー1回見込客未入力時: BtoB 15件・BtoC 25件・その他 20件 ／ Web訪問→問合せ率（体験なし時）: 0.8〜1.8%（標準1.2%） ／ チャネル間月次重複接触控除: 同月並走分の最小側12%',
      sourceName: 'ツール内暫定仮説（フロー獲得補助係数・活動方針仮定）',
      sourceUrl: '',
      surveyPeriod: '—（直接の統計根拠なし・暫定仮説）',
      surveyTarget: '販売代理店、自然発生的な顧客紹介、立ち上がり・変化率未指定時の活動計画',
      definition: '公開統計が直接存在しないチャネル獲得効率や未入力時の活動方針仮定。市場成長率は自社顧客獲得数へ機械的加算せず、活動量の増減計画または不明時0%成長仮定として扱います。',
      notes: '販売代理店効率・口コミ紹介率は個別契約条件に依存するため、実績や計画値がある場合は手動調整してください。',
      basisType: BASIS_TYPES.HYPOTHESIS
    },

    hypothesis_service_traits_modifier: {
      id: 'hypothesis_service_traits_modifier',
      name: 'サービス特性・市場環境による保守・積極シナリオ幅の補助調整（暫定仮説）',
      valueOrRange: '標準シナリオは基準統計・計画値を原則そのまま維持（×1.00）、保守・積極の幅のみ最大 ±10% 以内で補助反映',
      sourceName: 'ツール内暫定仮説（定性評価の過大変動防止モデル）',
      sourceUrl: '',
      surveyPeriod: '—（実測データによる裏付けなし・ヒューリスティック仮説）',
      surveyTarget: '利用頻度・業務依存度・データ蓄積・導入難易度・競合状況・認知度などの定性項目',
      definition: '定性的な自己評価の重ね掛けによって標準シナリオの数値が根拠なく上下に振れるのを防ぐため、標準値は基準データそのまま（×1.00）を維持し、定性リスク要因は保守/積極シナリオの変動幅と優先確認項目の提示に反映します。',
      notes: '定性評価は予測解釈・優先調査項目の選定材料として活用し、標準予測の統計基準や類似実績を歪めない方針としています。',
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

  /**
   * 配信先との関係性に基づくメール接触顧客あたりの契約転換率（%）
   */
  function getBaselineEmailConversion(relationship) {
    if (relationship === 'cold') {
      return {
        conservative: 0.03,
        standard: 0.08,
        aggressive: 0.18,
        basisType: BASIS_TYPES.HYPOTHESIS,
        secondaryBasis: BASIS_TYPES.STAT_ESTIMATE,
        benchmarkIds: ['hypothesis_email_conversion', 'belkins_cold_email_2026', 'firstpagesage_b2b_saas_funnel'],
        tierLabel: '新規開拓（コールド）メール（暫定仮説：Belkins平均返信率0.45%/通とFPS SQL→成約15.5%を参考にユニーク接触先→SQL化率 約0.5%を仮置き）'
      };
    }
    if (relationship === 'opt_in') {
      return {
        conservative: 0.25,
        standard: 0.60,
        aggressive: 1.20,
        basisType: BASIS_TYPES.HYPOTHESIS,
        secondaryBasis: BASIS_TYPES.STAT_ESTIMATE,
        benchmarkIds: ['hypothesis_email_conversion', 'mailchimp_getresponse_email', 'firstpagesage_b2b_saas_funnel', 'belkins_cold_email_2026'],
        tierLabel: '既接点・メルマガ購読者リスト（暫定仮説：Mailchimp/GetResponse CTR 2.6〜3.3%とFPSメール経由MQL→成約 7.07%/Lead→成約 3.04%の分母差を中間仮定で接続）'
      };
    }
    if (relationship === 'existing') {
      return {
        conservative: 0.80,
        standard: 2.00,
        aggressive: 4.00,
        basisType: BASIS_TYPES.HYPOTHESIS,
        secondaryBasis: null,
        benchmarkIds: ['hypothesis_email_conversion', 'hypothesis_existing_cross_sell', 'mailchimp_getresponse_email'],
        tierLabel: '既存取引先へのメール案内（統計直接裏付けなし・暫定仮説）'
      };
    }
    return {
      conservative: 0.12,
      standard: 0.35,
      aggressive: 0.75,
      basisType: BASIS_TYPES.HYPOTHESIS,
      secondaryBasis: BASIS_TYPES.STAT_ESTIMATE,
      benchmarkIds: ['hypothesis_email_conversion', 'mailchimp_getresponse_email', 'belkins_cold_email_2026', 'firstpagesage_b2b_saas_funnel'],
      tierLabel: '関係性不明リスト（暫定仮説：既接点メール仮説0.60%と新規開拓メール仮説0.08%の中間仮定）'
    };
  }

  /**
   * Web問い合わせ種別に基づく契約率（%）
   */
  function getBaselineWebInquiryConversion(inquiryType) {
    if (inquiryType === 'content_download') {
      return {
        conservative: 2.0,
        standard: 3.7,
        aggressive: 6.0,
        basisType: BASIS_TYPES.STAT_ESTIMATE,
        secondaryBasis: null,
        benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
        tierLabel: '資料ダウンロード・初期リード中心（First Page Sage SEO Lead→成約 3.69%参考）'
      };
    }
    if (inquiryType === 'contact_demo') {
      return {
        conservative: 7.0,
        standard: 12.0,
        aggressive: 18.0,
        basisType: BASIS_TYPES.STAT_ESTIMATE,
        secondaryBasis: null,
        benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
        tierLabel: '導入相談・見積・デモ依頼中心（First Page Sage SEO MQL→成約 9.0%〜SQL→成約 17.6%参考）'
      };
    }
    return {
      conservative: 3.5,
      standard: 6.0,
      aggressive: 10.0,
      basisType: BASIS_TYPES.STAT_ESTIMATE,
      secondaryBasis: null,
      benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
      tierLabel: '一般問い合わせ・資料請求混在（First Page Sage SEO Lead→成約 3.69%〜MQL→成約 9.00%参考）'
    };
  }

  /**
   * 直接営業のアプローチ種別・対象顧客規模に基づく商談化率と商談成約率（%）
   */
  function getBaselineDirectSalesRates(approachType, customerScale) {
    let meeting;
    if (approachType === 'cold_dial') {
      meeting = {
        conservative: 0.15,
        standard: 0.27,
        aggressive: 0.55,
        basisType: BASIS_TYPES.STAT_ESTIMATE,
        benchmarkIds: ['belkins_cold_calling_2026'],
        tierLabel: '新規架電コール数分母（Belkins 2026：接続9.9%×会話58%×商談4.6% ≒ 0.27%/コール）'
      };
    } else if (approachType === 'warm_contact') {
      meeting = {
        conservative: 8.0,
        standard: 15.0,
        aggressive: 25.0,
        basisType: BASIS_TYPES.HYPOTHESIS,
        benchmarkIds: ['hypothesis_direct_sales_funnel'],
        tierLabel: '既接点・紹介・既存取引先への個別提案分母（暫定仮説）'
      };
    } else {
      meeting = {
        conservative: 0.7,
        standard: 1.8,
        aggressive: 3.5,
        basisType: BASIS_TYPES.HYPOTHESIS,
        secondaryBasis: BASIS_TYPES.STAT_ESTIMATE,
        benchmarkIds: ['belkins_cold_calling_2026', 'hypothesis_direct_sales_funnel'],
        tierLabel: '新規ユニーク営業先顧客数分母（暫定仮説：Belkins複数回架電時接続24.5%×会話58%×商談4.6%≒0.65%を保守参考とし標準以上は複数手段併用を仮定）'
      };
    }

    let close;
    if (customerScale === 'enterprise') {
      close = {
        conservative: 7.5,
        standard: 11.5,
        aggressive: 16.5,
        tierLabel: '大企業向け SQL→成約（First Page Sage SQL→Opp 36% × Opp→成約 31% ＝ 11.2%参考）'
      };
    } else if (customerScale === 'small' || customerScale === 'individual') {
      close = {
        conservative: 12.0,
        standard: 18.0,
        aggressive: 25.0,
        tierLabel: '小規模事業者向け SQL→成約（First Page Sage SQL→Opp 40% × Opp→成約 46% ＝ 18.4%参考）'
      };
    } else {
      close = {
        conservative: 10.0,
        standard: 15.5,
        aggressive: 22.0,
        tierLabel: 'BtoB標準 SQL→成約（First Page Sage全体 SQL→Opp 42% × Opp→成約 37% ＝ 15.54%参考）'
      };
    }
    close.basisType = BASIS_TYPES.STAT_ESTIMATE;
    close.benchmarkIds = ['firstpagesage_b2b_saas_funnel'];

    return { meeting, close };
  }

  /**
   * LocaliQ / WordStream 2026 および First Page Sage に基づくWeb広告CPL・リード契約率基準
   */
  function getBaselineAdCplAndConversion(customerType) {
    let cpl;
    if (customerType === 'BtoB') {
      cpl = {
        conservative: 21000,
        standard: 14000,
        aggressive: 10000,
        rawUsd: 93.69,
        tierLabel: '法人関連検索広告（LocaliQ/WordStream 2026 Business Services $93.69・150円換算 約14,050円）'
      };
    } else if (customerType === 'BtoC') {
      cpl = {
        conservative: 13000,
        standard: 8000,
        aggressive: 5000,
        rawUsd: 54.60,
        tierLabel: '消費者向け検索広告（LocaliQ/WordStream 2026 Personal Services $54.60・Shopping $49.40 150円換算 約7,400〜8,200円）'
      };
    } else {
      cpl = {
        conservative: 16000,
        standard: 10000,
        aggressive: 7000,
        rawUsd: 66.69,
        tierLabel: '全業種検索広告平均（LocaliQ/WordStream 2026 全業種平均 $66.69・150円換算 約10,000円）'
      };
    }
    cpl.basisType = BASIS_TYPES.STAT_ESTIMATE;
    cpl.benchmarkIds = ['localiq_wordstream_ads_2026'];

    const leadConv = customerType === 'BtoC'
      ? {
          conservative: 1.2,
          standard: 2.5,
          aggressive: 4.5,
          basisType: BASIS_TYPES.STAT_ESTIMATE,
          secondaryBasis: BASIS_TYPES.HYPOTHESIS,
          benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
          tierLabel: '広告リードからの契約率（BtoB PPC 1.24%〜3.46%参考＋BtoC短期決裁傾向）'
        }
      : {
          conservative: 0.8,
          standard: 1.5,
          aggressive: 3.0,
          basisType: BASIS_TYPES.STAT_ESTIMATE,
          secondaryBasis: null,
          benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
          tierLabel: '広告リードからの契約率（First Page Sage PPC Lead→成約 1.24%〜MQL→成約 3.46%参考）'
        };

    return { cpl, leadConv };
  }

  /**
   * セミナー・展示会見込客からの契約率（%）
   */
  function getBaselineSeminarConversion() {
    return {
      conservative: 1.5,
      standard: 2.9,
      aggressive: 5.0,
      basisType: BASIS_TYPES.STAT_ESTIMATE,
      benchmarkIds: ['firstpagesage_b2b_saas_funnel'],
      tierLabel: 'First Page Sage ウェビナー Lead→成約（2.88%）参考'
    };
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  global.VexonBenchmarks = {
    BASIS_TYPES,
    USD_JPY_RATE,
    USD_JPY_BASIS_NOTE,
    HYPOTHESIS_DEFAULTS,
    CHARTMOGUL_CHURN_TIERS,
    BENCHMARKS,
    getBaselineMonthlyChurn,
    getBaselineTrialConversion,
    getVisitorToTrialRates,
    getBaselineEmailConversion,
    getBaselineWebInquiryConversion,
    getBaselineDirectSalesRates,
    getBaselineAdCplAndConversion,
    getBaselineSeminarConversion
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.VexonBenchmarks;
  }
})(typeof window !== 'undefined' ? window : globalThis);
