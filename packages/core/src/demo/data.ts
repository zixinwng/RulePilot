export interface DemoCluster {
  cluster_id: string;
  title: string;
  status: 'open' | 'attributed';
  signal_bucket: 'low_relevance' | 'zero_result' | 'category_mismatch';
  root_cause_category: 'synonym' | 'ranking' | 'recall';
  root_cause_summary: string;
  affected_pv: number;
  case_count: number;
  representative_queries: Array<{
    case_id: string;
    query: string;
    query_hash: string;
    affected_pv: number;
    symptom_tags: string[];
  }>;
  linked_ruleset_version: string | null;
  linked_experiment_id: string | null;
}

export const DEMO_CLUSTERS: DemoCluster[] = [
  {
    cluster_id: 'clu_demo_synonym',
    title: '品牌英文缩写与中文型号未互通导致召回不足',
    status: 'attributed',
    signal_bucket: 'low_relevance',
    root_cause_category: 'synonym',
    root_cause_summary: '用户搜 iphone16pro 时主词未扩展至苹果16 Pro，导致配件排前',
    affected_pv: 1820,
    case_count: 14,
    representative_queries: [
      {
        case_id: 'cas_demo_01',
        query: 'iphone16pro',
        query_hash: 'demo-synonym-01',
        affected_pv: 620,
        symptom_tags: ['category_mismatch'],
      },
      {
        case_id: 'cas_demo_02',
        query: '苹果16 pro',
        query_hash: 'demo-synonym-02',
        affected_pv: 410,
        symptom_tags: ['low_relevance'],
      },
      {
        case_id: 'cas_demo_03',
        query: 'iphone 16 pro 手机壳',
        query_hash: 'demo-synonym-03',
        affected_pv: 260,
        symptom_tags: ['accessory_ranked_first'],
      },
    ],
    linked_ruleset_version: null,
    linked_experiment_id: null,
  },
  {
    cluster_id: 'clu_demo_zero',
    title: '生僻型号零结果',
    status: 'open',
    signal_bucket: 'zero_result',
    root_cause_category: 'recall',
    root_cause_summary: '长尾型号没有召回，需要兜底推荐',
    affected_pv: 760,
    case_count: 8,
    representative_queries: [
      {
        case_id: 'cas_demo_11',
        query: 'iphone 16 pro max 1tb 沙漠金',
        query_hash: 'demo-zero-01',
        affected_pv: 320,
        symptom_tags: ['zero_result'],
      },
      {
        case_id: 'cas_demo_12',
        query: 'airpods pro 2 usb-c 充电盒',
        query_hash: 'demo-zero-02',
        affected_pv: 210,
        symptom_tags: ['zero_result'],
      },
    ],
    linked_ruleset_version: null,
    linked_experiment_id: null,
  },
  {
    cluster_id: 'clu_demo_ranking',
    title: '配件抢占主品排名',
    status: 'attributed',
    signal_bucket: 'category_mismatch',
    root_cause_category: 'ranking',
    root_cause_summary: '手机壳、充电器在手机主品之前展示',
    affected_pv: 540,
    case_count: 6,
    representative_queries: [
      {
        case_id: 'cas_demo_21',
        query: 'iphone 16',
        query_hash: 'demo-ranking-01',
        affected_pv: 300,
        symptom_tags: ['accessory_ranked_first'],
      },
      {
        case_id: 'cas_demo_22',
        query: 'iphone 16 pro 256g',
        query_hash: 'demo-ranking-02',
        affected_pv: 240,
        symptom_tags: ['category_mismatch'],
      },
    ],
    linked_ruleset_version: null,
    linked_experiment_id: null,
  },
];

export function demoClusterById(clusterId: string): DemoCluster | undefined {
  return DEMO_CLUSTERS.find((cluster) => cluster.cluster_id === clusterId);
}
