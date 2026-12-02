/**
 * Icon names used by the importers. Cloud services map to the vendors' official architecture icons
 * (`aws:*`, `azure:*`, `gcp:*`, `k8s:*` from @diagrammar/icons); container images and other products to
 * Iconify `logos:*`. Every name here exists in those sets (a test checks it), so imported diagrams render with
 * real icons.
 */
import { groupKind, kindIcon } from '../kinds.js';

/** Container images / service names → logo. Matched against the image's repository name. */
const IMAGE_ICONS: [RegExp, string][] = [
  [/(^|\/)nginx|openresty/, 'logos:nginx'],
  [/(^|\/)(postgres|postgis|timescale|pgvector)/, 'logos:postgresql'],
  [/(^|\/)(redis|valkey|keydb)/, 'logos:redis'],
  [/(^|\/)mysql/, 'logos:mysql-icon'],
  [/(^|\/)mariadb/, 'logos:mariadb-icon'],
  [/(^|\/)mongo/, 'logos:mongodb-icon'],
  [/(^|\/)rabbitmq/, 'logos:rabbitmq-icon'],
  [/(^|\/)(kafka|cp-kafka|redpanda)/, 'logos:kafka-icon'],
  [/(^|\/)zookeeper/, 'logos:apache'],
  [/(^|\/)(elasticsearch|opensearch)/, 'logos:elasticsearch'],
  [/(^|\/)kibana/, 'logos:kibana'],
  [/(^|\/)logstash/, 'logos:logstash'],
  [/(^|\/)grafana/, 'logos:grafana'],
  [/(^|\/)prometheus|alertmanager/, 'logos:prometheus'],
  [/(^|\/)memcached/, 'logos:memcached'],
  [/(^|\/)traefik/, 'logos:traefik-proxy-icon'],
  [/(^|\/)envoy/, 'logos:envoy-icon'],
  [/(^|\/)(httpd|apache)/, 'logos:apache'],
  [/(^|\/)tomcat/, 'logos:tomcat'],
  [/(^|\/)vault/, 'logos:vault-icon'],
  [/(^|\/)consul/, 'logos:consul'],
  [/(^|\/)etcd/, 'logos:etcd'],
  [/(^|\/)cassandra/, 'logos:cassandra'],
  [/(^|\/)couchdb/, 'logos:couchdb-icon'],
  [/(^|\/)couchbase/, 'logos:couchbase'],
  [/(^|\/)neo4j/, 'logos:neo4j'],
  [/(^|\/)clickhouse/, 'logos:clickhouse-icon'],
  [/(^|\/)influxdb/, 'logos:influxdb-icon'],
  [/(^|\/)nats/, 'logos:nats-icon'],
  [/(^|\/)(otel|opentelemetry)/, 'logos:opentelemetry-icon'],
  [/(^|\/)sentry/, 'logos:sentry-icon'],
  [/(^|\/)wordpress/, 'logos:wordpress-icon'],
  [/(^|\/)ghost/, 'logos:ghost'],
  [/(^|\/)gitlab/, 'logos:gitlab-icon'],
  [/(^|\/)jenkins/, 'logos:jenkins'],
  [/(^|\/)airflow/, 'logos:airflow-icon'],
  [/(^|\/)(spark|bitnami\/spark)/, 'logos:apache-spark'],
  [/(^|\/)kong/, 'logos:kong-icon'],
  [/(^|\/)(node|nodejs)(:|$)/, 'logos:nodejs-icon'],
  [/(^|\/)python(:|$)/, 'logos:python'],
  [/(^|\/)(golang|go)(:|$)/, 'logos:go'],
  [/(^|\/)(openjdk|eclipse-temurin|amazoncorretto|java)/, 'logos:java'],
  [/(^|\/)ruby(:|$)/, 'logos:ruby'],
  [/(^|\/)php/, 'logos:php'],
  [/(^|\/)rust(:|$)/, 'logos:rust'],
  [/(^|\/)(dotnet|mcr\.microsoft\.com\/dotnet)/, 'logos:dotnet'],
  [/(^|\/)deno/, 'logos:deno'],
  [/(^|\/)oven\/bun|(^|\/)bun(:|$)/, 'logos:bun'],
  [/(^|\/)supabase/, 'logos:supabase-icon'],
  [/(^|\/)datadog/, 'logos:datadog-icon'],
];

/** Logo for a container image reference such as `nginx:1.27`, `bitnami/redis`, `ghcr.io/x/postgres:16`. */
export function iconForImage(image: string | undefined): string | undefined {
  if (!image) return undefined;
  const ref = image.toLowerCase().replace(/@sha256:.*$/, '');
  // drop the registry host, keep "org/repo:tag"
  const path = ref.replace(/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?\//, '').replace(/^localhost(:\d+)?\//, '');
  for (const [re, icon] of IMAGE_ICONS) if (re.test(path)) return icon;
  return undefined;
}

/**
 * AWS service keyword (from a Terraform type or a draw.io aws4 shape, snake_case) → official AWS icon.
 * Order matters: first match wins.
 */
const AWS_ICONS: [RegExp, string][] = [
  [/api_?gateway|apigateway/, 'aws:api-gateway'],
  [/lambda/, 'aws:lambda'],
  [/secretsmanager|secrets_?manager/, 'aws:secrets-manager'],
  [/rds_cluster|aurora/, 'aws:aurora'],
  [/db_instance|db_subnet|(^|_)rds|relational_database/, 'aws:rds'],
  [/dynamodb/, 'aws:dynamodb'],
  [/elasticache|elastic_cache/, 'aws:elasticache'],
  [/glacier/, 'aws:s3-glacier'],
  [/(^|_)s3|simple_storage_service/, 'aws:s3'],
  [/sqs|simple_queue_service/, 'aws:sqs'],
  [/sns|simple_notification_service/, 'aws:sns'],
  [/cloudfront/, 'aws:cloudfront'],
  [/route_?53/, 'aws:route-53'],
  [/(^|_)alb(_|$)|application_load_balancer/, 'aws:alb'],
  [/(^|_)nlb(_|$)|network_load_balancer/, 'aws:nlb'],
  [/(^|_)(lb|elb)(_|$)|load_?balanc/, 'aws:elb'],
  [/eks|elastic_kubernetes_service/, 'aws:eks'],
  [/ecs|elastic_container_service/, 'aws:ecs'],
  [/fargate/, 'aws:fargate'],
  [/ecr|elastic_container_registry/, 'aws:ecr'],
  [/apprunner|app_runner/, 'aws:app-runner'],
  [/autoscaling|auto_scaling/, 'aws:ec2-auto-scaling'],
  [/(^|_)(instance|ec2|launch_template)/, 'aws:ec2'],
  [/internet_gateway/, 'aws:vpc-internet-gateway'],
  [/nat_gateway/, 'aws:vpc-nat-gateway'],
  [/(^|_)vpc|subnet|virtual_private_cloud/, 'aws:vpc'],
  [/(^|_)iam|identity_and_access_management/, 'aws:iam'],
  [/cognito/, 'aws:cognito'],
  [/kms|key_management_service/, 'aws:kms'],
  [/eventbridge|cloudwatch_event/, 'aws:eventbridge'],
  [/cloudwatch/, 'aws:cloudwatch'],
  [/cloudtrail/, 'aws:cloudtrail'],
  [/firehose/, 'aws:data-firehose'],
  [/kinesis/, 'aws:kinesis'],
  [/msk|managed_streaming_for_kafka/, 'aws:msk'],
  [/(^|_)mq(_|$)|amazon_?mq/, 'aws:mq'],
  [/sfn|step_?functions/, 'aws:step-functions'],
  [/glue/, 'aws:glue'],
  [/athena/, 'aws:athena'],
  [/redshift/, 'aws:redshift'],
  [/opensearch|elasticsearch/, 'aws:opensearch'],
  [/neptune/, 'aws:neptune'],
  [/docdb|documentdb/, 'aws:documentdb'],
  [/appsync/, 'aws:appsync'],
  [/amplify/, 'aws:amplify'],
  [/wafv?2?/, 'aws:waf'],
  [/shield/, 'aws:shield'],
  [/(^|_)acm(_|$)|certificate/, 'aws:certificate-manager'],
  [/(^|_)sesv?2?(_|$)|simple_email_service/, 'aws:ses'],
  [/(^|_)ssm|systems_?manager/, 'aws:systems-manager'],
  [/backup/, 'aws:backup'],
  [/batch/, 'aws:batch'],
  [/(^|_)efs|elastic_file_system/, 'aws:efs'],
  [/ebs|elastic_block_store/, 'aws:ebs'],
  [/codebuild/, 'aws:codebuild'],
  [/codepipeline/, 'aws:codepipeline'],
  [/codecommit/, 'aws:codecommit'],
  [/codedeploy/, 'aws:codedeploy'],
  [/cloudformation/, 'aws:cloudformation'],
  [/elastic_beanstalk/, 'aws:elastic-beanstalk'],
  [/lightsail/, 'aws:lightsail'],
  [/bedrock/, 'aws:bedrock'],
  [/sagemaker/, 'aws:sagemaker-ai'],
  [/xray|x_ray/, 'aws:x-ray'],
];

/** Azure service keyword (an `azurerm_` type without the prefix, or a draw.io image name, snake_case) → official icon. */
const AZURE_ICONS: [RegExp, string][] = [
  [/function_app|(^|_)functions?(_|$)/, 'azure:functions'],
  [/service_plan/, 'azure:app-service-plan'],
  [/(linux|windows)_web_app|app_services?|web_app/, 'azure:app-service'],
  [/static_(site|web_app)/, 'azure:static-app'],
  [/cosmos/, 'azure:cosmos-db'],
  [/postgresql/, 'azure:database-postgresql-server'],
  [/mysql/, 'azure:database-mysql-server'],
  [/mariadb/, 'azure:database-mariadb-server'],
  [/mssql_server|sql_server/, 'azure:sql-server'],
  [/mssql|sql_database|sql_db/, 'azure:sql-database'],
  [/redis/, 'azure:cache-redis'],
  [/storage_(container|blob)/, 'azure:storage-container'],
  [/storage_queue/, 'azure:storage-queue'],
  [/storage_share|file_share/, 'azure:storage-azure-files'],
  [/storage/, 'azure:storage-account'],
  [/kubernetes|(^|_)aks(_|$)/, 'azure:aks'],
  [/container_registry/, 'azure:container-registry'],
  [/container_app/, 'azure:container-apps-environment'],
  [/container_(group|instance)/, 'azure:container-instance'],
  [/key_vault/, 'azure:key-vault'],
  [/virtual_network_gateway|vpn_gateway/, 'azure:virtual-network-gateway'],
  [/virtual_network|vnet/, 'azure:virtual-network'],
  [/subnet/, 'azure:subnet'],
  [/network_security_group|(^|_)nsg/, 'azure:network-security-group'],
  [/network_interface/, 'azure:network-interface'],
  [/public_ip/, 'azure:public-ip-address'],
  [/application_gateway/, 'azure:application-gateway'],
  [/frontdoor|front_door|(^|_)cdn/, 'azure:front-door'],
  [/traffic_manager/, 'azure:traffic-manager-profile'],
  [/(^|_)lb(_|$)|load_balancer/, 'azure:load-balancer'],
  [/dns/, 'azure:dns-zone'],
  [/private_endpoint/, 'azure:private-endpoint'],
  [/nat_gateway/, 'azure:nat'],
  [/bastion/, 'azure:bastion'],
  [/firewall/, 'azure:firewall'],
  [/servicebus|service_bus/, 'azure:service-bus'],
  [/eventhub|event_hub/, 'azure:event-hub'],
  [/eventgrid|event_grid/, 'azure:event-grid-topic'],
  [/api_management/, 'azure:api-management'],
  [/log_analytics/, 'azure:log-analytics-workspace'],
  [/application_insights/, 'azure:application-insights'],
  [/monitor/, 'azure:monitor'],
  [/scale_set/, 'azure:vm-scale-set'],
  [/virtual_machine/, 'azure:virtual-machine'],
  [/managed_disk|(^|_)disks?(_|$)/, 'azure:disk'],
  [/resource_group/, 'azure:resource-group'],
  [/user_assigned_identity|managed_identit/, 'azure:entra-managed-identity'],
  [/openai/, 'azure:openai'],
  [/cognitive/, 'azure:cognitive-services'],
  [/search_service|cognitive_search/, 'azure:cognitive-search'],
  [/data_factory/, 'azure:data-factory'],
  [/databricks/, 'azure:databricks'],
  [/synapse/, 'azure:synapse-analytics'],
  [/signalr/, 'azure:signalr'],
  [/logic_app/, 'azure:logic-app'],
  [/spring_(cloud|apps?)/, 'azure:spring-apps'],
  [/iothub|iot_hub/, 'azure:iot-hub'],
];

/** Google Cloud keyword (a `google_` type without the prefix, or a draw.io gcp shape, snake_case) → official icon. */
const GCP_ICONS: [RegExp, string][] = [
  [/cloud_?run/, 'gcp:cloud-run'],
  [/cloudfunctions|cloud_functions/, 'gcp:cloud-functions'],
  [/container_(cluster|node_pool)|(^|_)gke|kubernetes_engine/, 'gcp:gke'],
  [/compute_disk|hyperdisk|persistent_disk/, 'gcp:hyperdisk'],
  [/compute_(firewall|security_policy)|cloud_armor/, 'gcp:cloud-armor'],
  [/compute_(router_nat|nat)|cloud_nat/, 'gcp:cloud-nat'],
  [/compute_((global_)?forwarding_rule|backend_service|url_map|target_https?_proxy|health_check)|load_balanc/, 'gcp:cloud-load-balancing'],
  [/compute_(network|subnetwork|router|route)|(^|_)vpc|virtual_private_cloud/, 'gcp:virtual-private-cloud'],
  [/compute_engine|compute_(instance|region_instance)/, 'gcp:compute-engine'],
  [/storage_bucket|cloud_storage|(^|_)storage(_|$)/, 'gcp:cloud-storage'],
  [/alloydb/, 'gcp:alloydb'],
  [/spanner/, 'gcp:spanner'],
  [/bigquery/, 'gcp:bigquery'],
  [/bigtable/, 'gcp:bigtable'],
  [/firestore/, 'gcp:firestore'],
  [/(^|_)sql(_|$)|cloud_sql/, 'gcp:cloud-sql'],
  [/redis|memcache|memorystore/, 'gcp:memorystore'],
  [/pubsub|pub_sub/, 'gcp:pub-sub'],
  [/dataflow/, 'gcp:dataflow'],
  [/dataproc/, 'gcp:dataproc'],
  [/composer/, 'gcp:cloud-composer'],
  [/dns/, 'gcp:cloud-dns'],
  [/kms|key_management/, 'gcp:key-management-service'],
  [/secret_manager/, 'gcp:secret-manager'],
  [/artifact_registry/, 'gcp:artifact-registry'],
  [/cloudbuild|cloud_build/, 'gcp:cloud-build'],
  [/cloud_scheduler/, 'gcp:cloud-scheduler'],
  [/cloud_tasks/, 'gcp:cloud-tasks'],
  [/app_engine/, 'gcp:app-engine'],
  [/apigee/, 'gcp:apigee'],
  [/api_gateway/, 'gcp:cloud-api-gateway'],
  [/eventarc/, 'gcp:eventarc'],
  [/workflows/, 'gcp:workflows'],
  [/vertex_ai|ml_engine/, 'gcp:vertex-ai'],
  [/logging/, 'gcp:cloud-logging'],
  [/monitoring/, 'gcp:cloud-monitoring'],
  [/filestore/, 'gcp:filestore'],
  [/service_account|(^|_)iam/, 'gcp:identity-and-access-management'],
];

/** Kubernetes kind → the community icon (k8s:*). */
export const K8S_KIND_ICONS: Record<string, string> = {
  Deployment: 'k8s:deploy',
  StatefulSet: 'k8s:sts',
  DaemonSet: 'k8s:ds',
  ReplicaSet: 'k8s:rs',
  ReplicationController: 'k8s:rs',
  Pod: 'k8s:pod',
  Job: 'k8s:job',
  CronJob: 'k8s:cronjob',
  Service: 'k8s:svc',
  Ingress: 'k8s:ing',
  IngressClass: 'k8s:ing',
  Gateway: 'k8s:ing',
  HTTPRoute: 'k8s:ing',
  ConfigMap: 'k8s:cm',
  Secret: 'k8s:secret',
  PersistentVolumeClaim: 'k8s:pvc',
  PersistentVolume: 'k8s:pv',
  StorageClass: 'k8s:sc',
  HorizontalPodAutoscaler: 'k8s:hpa',
  VerticalPodAutoscaler: 'k8s:vpa',
  NetworkPolicy: 'k8s:netpol',
  ServiceAccount: 'k8s:sa',
  Role: 'k8s:role',
  ClusterRole: 'k8s:c-role',
  RoleBinding: 'k8s:rb',
  ClusterRoleBinding: 'k8s:crb',
  Namespace: 'k8s:ns',
  CustomResourceDefinition: 'k8s:crd',
  Endpoints: 'k8s:ep',
  EndpointSlice: 'k8s:ep',
  LimitRange: 'k8s:limits',
  ResourceQuota: 'k8s:quota',
  Node: 'k8s:node',
  PodSecurityPolicy: 'k8s:psp',
};

/** `kubernetes_*` Terraform types (snake_case, `_v1` suffix optional) → k8s icon. */
const K8S_TYPES: [RegExp, string][] = [
  [/deployment/, 'k8s:deploy'],
  [/stateful_set/, 'k8s:sts'],
  [/daemon_?set/, 'k8s:ds'],
  [/cron_job/, 'k8s:cronjob'],
  [/(^|_)job/, 'k8s:job'],
  [/(^|_)pod(_v\d+)?$/, 'k8s:pod'],
  [/horizontal_pod_autoscaler/, 'k8s:hpa'],
  [/service_account/, 'k8s:sa'],
  [/(^|_)service(_v\d+)?$/, 'k8s:svc'],
  [/ingress/, 'k8s:ing'],
  [/config_map/, 'k8s:cm'],
  [/secret/, 'k8s:secret'],
  [/persistent_volume_claim/, 'k8s:pvc'],
  [/persistent_volume/, 'k8s:pv'],
  [/storage_class/, 'k8s:sc'],
  [/network_policy/, 'k8s:netpol'],
  [/cluster_role_binding/, 'k8s:crb'],
  [/role_binding/, 'k8s:rb'],
  [/cluster_role/, 'k8s:c-role'],
  [/(^|_)role/, 'k8s:role'],
  [/namespace/, 'k8s:ns'],
  [/limit_range/, 'k8s:limits'],
  [/resource_quota/, 'k8s:quota'],
];

const first = (table: [RegExp, string][], s: string) => table.find(([re]) => re.test(s))?.[1];

/** Terraform resource type → icon, for the common AWS, Google Cloud, Azure and Kubernetes types. */
export function iconForTerraformType(type: string): string | undefined {
  if (type.startsWith('aws_')) {
    const rest = type.slice(4);
    if (/security_group/.test(rest)) return undefined;
    return first(AWS_ICONS, rest);
  }
  if (type.startsWith('google_')) return first(GCP_ICONS, type.slice(7)) ?? 'logos:google-cloud';
  if (type.startsWith('azurerm_')) return first(AZURE_ICONS, type.slice(8)) ?? 'logos:microsoft-azure';
  if (type.startsWith('azuread_')) return 'logos:microsoft-azure';
  if (type.startsWith('kubernetes_')) return first(K8S_TYPES, type.slice(11)) ?? 'logos:kubernetes';
  if (type.startsWith('helm_')) return 'logos:helm';
  if (type.startsWith('docker_')) return 'logos:docker-icon';
  if (type.startsWith('cloudflare_')) return undefined;
  if (type.startsWith('vault_')) return 'logos:vault-icon';
  if (type.startsWith('datadog_')) return 'logos:datadog-icon';
  return undefined;
}

/** The official group icon for a Terraform network container (VPC, subnet, virtual network…), drawn in its header. */
export function groupIconForTerraformType(type: string, publicHint: boolean): string | undefined {
  if (type === 'aws_vpc') return 'aws:group-vpc';
  if (type === 'aws_subnet') return publicHint ? 'aws:group-public-subnet' : 'aws:group-private-subnet';
  if (type === 'azurerm_virtual_network') return 'azure:virtual-network';
  if (type === 'azurerm_subnet') return 'azure:subnet';
  if (type === 'azurerm_resource_group') return 'azure:resource-group';
  if (type === 'google_compute_network') return 'gcp:virtual-private-cloud';
  return undefined;
}

/**
 * The group kind a group icon stands for (`aws:group-vpc` → `vpc`), so importers write `[kind: vpc]`, which draws
 * the whole boundary in the vendor's style; `icon` is only kept beside it when it isn't the kind's own.
 */
export function groupKindAttrs(icon: string | undefined): { kind?: string; icon?: string } {
  if (!icon) return {};
  const kind = groupKind({ icon });
  if (!kind) return { icon };
  return kindIcon(kind) === icon || (kind === 'namespace' && icon === 'k8s:ns') || (kind === 'azure-rg' && icon === 'azure:resource-group') ? { kind } : { kind, icon };
}

/** draw.io aws4 shape or resIcon name (e.g. `mxgraph.aws4.lambda_function`) → official AWS icon. */
export function iconForAwsShape(shape: string): string | undefined {
  const m = /mxgraph\.aws[34]\.([a-z0-9_]+)/i.exec(shape);
  if (!m) return undefined;
  const name = m[1].toLowerCase();
  if (/^(resourceicon|producticon|group|group_center)$/i.test(name)) return undefined;
  return first(AWS_ICONS, name);
}

/** draw.io aws4 group (`grIcon=mxgraph.aws4.group_vpc`) → official AWS group icon; subnets go by their color. */
export function iconForAwsGroup(grIcon: string | undefined, stroke?: string): string | undefined {
  const m = /mxgraph\.aws4\.(group_[a-z0-9_]+)/i.exec(grIcon ?? '');
  if (!m) return undefined;
  const g = m[1].toLowerCase();
  if (/group_vpc/.test(g)) return 'aws:group-vpc';
  if (/group_aws_cloud_alt/.test(g)) return 'aws:group-cloud-logo';
  if (/group_aws_cloud/.test(g)) return 'aws:group-cloud';
  if (/group_region/.test(g)) return 'aws:group-region';
  if (/group_account/.test(g)) return 'aws:group-account';
  if (/group_auto_scaling/.test(g)) return 'aws:group-auto-scaling';
  if (/group_corporate_data_center|group_on_premise/.test(g)) return 'aws:group-corporate-data-center';
  if (/group_ec2_instance_contents/.test(g)) return 'aws:group-ec2-instance-contents';
  if (/group_spot_fleet/.test(g)) return 'aws:group-spot-fleet';
  if (/group_iot_greengrass/.test(g)) return 'aws:group-iot-greengrass-deployment';
  if (/group_security_group|group_subnet/.test(g)) {
    const c = (stroke ?? '').toUpperCase();
    if (c === '#7AA116' || c === '#248814') return 'aws:group-public-subnet';
    if (c === '#00A4A6' || c === '#147EBA') return 'aws:group-private-subnet';
  }
  return undefined;
}

/** draw.io Kubernetes stencil (`mxgraph.kubernetes.icon;prIcon=deploy`) → the community icon. */
export function iconForK8sShape(prIcon: string | undefined): string | undefined {
  const k = (prIcon ?? '').toLowerCase().replace(/_/g, '-');
  const names = new Set(Object.values(K8S_KIND_ICONS).map((i) => i.slice(4)));
  for (const n of ['api', 'c-c-m', 'c-m', 'k-proxy', 'kubelet', 'sched', 'etcd', 'control-plane', 'user', 'group', 'vol']) names.add(n);
  if (k === 'master') return 'k8s:control-plane';
  return names.has(k) ? `k8s:${k}` : undefined;
}

/** A draw.io Azure image (`img/lib/azure2/compute/Function_Apps.svg`) or GCP shape (`mxgraph.gcp2.cloud_run`) → icon. */
export function iconForVendorImage(ref: string): string | undefined {
  const azure = /img\/lib\/(?:azure2|mscae)\/(?:[^/]+\/)*([^/]+)\.svg$/i.exec(ref);
  if (azure) return first(AZURE_ICONS, snake(azure[1].replace(/^\d+-icon-service-/i, '')));
  const gcp = /mxgraph\.gcp2?\.([a-z0-9_]+)/i.exec(ref);
  if (gcp) return first(GCP_ICONS, gcp[1].toLowerCase());
  return undefined;
}

const snake = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Provider-wide logos: drawn small beside the label rather than as the node itself. */
export const GENERIC_ICONS = new Set(['logos:aws', 'logos:google-cloud', 'logos:microsoft-azure', 'logos:kubernetes', 'logos:helm', 'logos:docker-icon', 'logos:terraform-icon', 'logos:vault-icon', 'logos:datadog-icon']);

/** Every icon name the importers can emit (for tests and docs). */
export function knownImportIcons(): string[] {
  const set = new Set<string>([
    ...IMAGE_ICONS.map(([, i]) => i),
    ...AWS_ICONS.map(([, i]) => i),
    ...AZURE_ICONS.map(([, i]) => i),
    ...GCP_ICONS.map(([, i]) => i),
    ...K8S_TYPES.map(([, i]) => i),
    ...Object.values(K8S_KIND_ICONS),
  ]);
  for (const t of ['aws_vpc', 'aws_subnet', 'azurerm_virtual_network', 'azurerm_subnet', 'azurerm_resource_group', 'google_compute_network'])
    for (const pub of [true, false]) set.add(groupIconForTerraformType(t, pub)!);
  for (const g of ['group_vpc', 'group_aws_cloud_alt', 'group_aws_cloud', 'group_region', 'group_account', 'group_auto_scaling_group', 'group_corporate_data_center', 'group_ec2_instance_contents', 'group_spot_fleet', 'group_iot_greengrass'])
    set.add(iconForAwsGroup(`mxgraph.aws4.${g}`)!);
  set.add('aws:group-public-subnet');
  set.add('aws:group-private-subnet');
  for (const k of ['api', 'c_c_m', 'c_m', 'k_proxy', 'kubelet', 'sched', 'etcd', 'master', 'user', 'group', 'vol']) set.add(iconForK8sShape(k)!);
  for (const i of [
    'logos:aws',
    'logos:google-cloud',
    'logos:microsoft-azure',
    'logos:kubernetes',
    'logos:helm',
    'logos:docker-icon',
    'logos:vault-icon',
    'logos:datadog-icon',
    'logos:terraform-icon',
  ])
    set.add(i);
  return [...set].sort();
}
