/**
 * Icon names (Iconify `logos:*`) used by the importers. Every name here exists in
 * `@iconify-json/logos` (a test checks it), so imported diagrams render with real logos.
 */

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

/** AWS service keyword (from a Terraform type or a draw.io aws4 shape) → logo. Order matters: first match wins. */
const AWS_ICONS: [RegExp, string][] = [
  [/api_?gateway|apigateway/, 'logos:aws-api-gateway'],
  [/lambda/, 'logos:aws-lambda'],
  [/rds_cluster|aurora/, 'logos:aws-aurora'],
  [/db_instance|db_subnet|(^|_)rds/, 'logos:aws-rds'],
  [/dynamodb/, 'logos:aws-dynamodb'],
  [/elasticache/, 'logos:aws-elasticache'],
  [/s3/, 'logos:aws-s3'],
  [/sqs/, 'logos:aws-sqs'],
  [/sns/, 'logos:aws-sns'],
  [/cloudfront/, 'logos:aws-cloudfront'],
  [/route_?53/, 'logos:aws-route53'],
  [/(^|_)(lb|alb|elb|nlb)(_|$)|load_?balancer/, 'logos:aws-elb'],
  [/eks/, 'logos:aws-eks'],
  [/ecs/, 'logos:aws-ecs'],
  [/fargate/, 'logos:aws-fargate'],
  [/ecr/, 'logos:aws-ecs'],
  [/(^|_)(instance|ec2|launch_template|autoscaling)/, 'logos:aws-ec2'],
  [/(^|_)vpc|subnet|internet_gateway|nat_gateway/, 'logos:aws-vpc'],
  [/iam/, 'logos:aws-iam'],
  [/cognito/, 'logos:aws-cognito'],
  [/kms/, 'logos:aws-kms'],
  [/secretsmanager|secrets_?manager/, 'logos:aws-secrets-manager'],
  [/cloudwatch/, 'logos:aws-cloudwatch'],
  [/cloudtrail/, 'logos:aws-cloudtrail'],
  [/kinesis|firehose/, 'logos:aws-kinesis'],
  [/msk/, 'logos:aws-msk'],
  [/(^|_)mq_|amazon_?mq/, 'logos:aws-mq'],
  [/sfn|step_?functions/, 'logos:aws-step-functions'],
  [/eventbridge|cloudwatch_event/, 'logos:aws-eventbridge'],
  [/glue/, 'logos:aws-glue'],
  [/athena/, 'logos:aws-athena'],
  [/redshift/, 'logos:aws-redshift'],
  [/opensearch|elasticsearch/, 'logos:aws-open-search'],
  [/neptune/, 'logos:aws-neptune'],
  [/docdb|documentdb/, 'logos:aws-documentdb'],
  [/appsync/, 'logos:aws-appsync'],
  [/amplify/, 'logos:aws-amplify'],
  [/wafv?2?/, 'logos:aws-waf'],
  [/shield/, 'logos:aws-shield'],
  [/(^|_)acm(_|$)|certificate/, 'logos:aws-certificate-manager'],
  [/(^|_)sesv?2?(_|$)/, 'logos:aws-ses'],
  [/(^|_)ssm|systems_?manager/, 'logos:aws-systems-manager'],
  [/backup/, 'logos:aws-backup'],
  [/batch/, 'logos:aws-batch'],
  [/glacier/, 'logos:aws-glacier'],
  [/codebuild/, 'logos:aws-codebuild'],
  [/codepipeline/, 'logos:aws-codepipeline'],
  [/codecommit/, 'logos:aws-codecommit'],
  [/codedeploy/, 'logos:aws-codedeploy'],
  [/cloudformation/, 'logos:aws-cloudformation'],
  [/elastic_beanstalk/, 'logos:aws-elastic-beanstalk'],
  [/lightsail/, 'logos:aws-lightsail'],
  [/bedrock/, 'logos:aws-bedrock'],
  [/xray/, 'logos:aws-xray'],
];

/** Terraform resource type → logo, for the common AWS, Google Cloud and Azure types. */
export function iconForTerraformType(type: string): string | undefined {
  if (type.startsWith('aws_')) {
    const rest = type.slice(4);
    if (/security_group/.test(rest)) return undefined;
    for (const [re, icon] of AWS_ICONS) if (re.test(rest)) return icon;
    return undefined;
  }
  if (type.startsWith('google_')) {
    if (/cloudfunctions/.test(type)) return 'logos:google-cloud-functions';
    if (/cloud_run/.test(type)) return 'logos:google-cloud-run';
    return 'logos:google-cloud';
  }
  if (type.startsWith('azurerm_') || type.startsWith('azuread_')) return 'logos:microsoft-azure';
  if (type.startsWith('kubernetes_')) return 'logos:kubernetes';
  if (type.startsWith('helm_')) return 'logos:helm';
  if (type.startsWith('docker_')) return 'logos:docker-icon';
  if (type.startsWith('cloudflare_')) return undefined;
  if (type.startsWith('vault_')) return 'logos:vault-icon';
  if (type.startsWith('datadog_')) return 'logos:datadog-icon';
  return undefined;
}

/** draw.io aws4 shape or resIcon name (e.g. `mxgraph.aws4.lambda_function`) → logo. */
export function iconForAwsShape(shape: string): string | undefined {
  const m = /mxgraph\.aws[34]\.([a-z0-9_]+)/i.exec(shape);
  if (!m) return undefined;
  const name = m[1].toLowerCase();
  if (/^(resourceicon|productIcon|group|group_center)$/i.test(name)) return undefined;
  for (const [re, icon] of AWS_ICONS) if (re.test(name)) return icon;
  return undefined;
}

/** Provider-wide logos: drawn small beside the label rather than as the node itself. */
export const GENERIC_ICONS = new Set(['logos:aws', 'logos:google-cloud', 'logos:microsoft-azure', 'logos:kubernetes', 'logos:helm', 'logos:docker-icon', 'logos:terraform-icon', 'logos:vault-icon', 'logos:datadog-icon']);

/** Every icon name the importers can emit (for tests and docs). */
export function knownImportIcons(): string[] {
  const set = new Set<string>([...IMAGE_ICONS.map(([, i]) => i), ...AWS_ICONS.map(([, i]) => i)]);
  for (const i of [
    'logos:aws',
    'logos:google-cloud',
    'logos:google-cloud-functions',
    'logos:google-cloud-run',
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
