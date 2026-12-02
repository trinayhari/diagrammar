import { describe, expect, it } from 'vitest';
import { applyEdit, importDrawio, importTerraform, iconForAwsGroup, iconForAwsShape, iconForK8sShape, iconForTerraformType, iconForVendorImage, layoutDiagram, parse, renderSvg } from '../../src/index.js';
import { iconExists, icons } from './helpers.js';

describe('importer icons map to the official sets', () => {
  it('AWS Terraform types and draw.io aws4 shapes', () => {
    expect(iconForTerraformType('aws_lambda_function')).toBe('aws:lambda');
    expect(iconForTerraformType('aws_api_gateway_rest_api')).toBe('aws:api-gateway');
    expect(iconForTerraformType('aws_apigatewayv2_api')).toBe('aws:api-gateway');
    expect(iconForTerraformType('aws_dynamodb_table')).toBe('aws:dynamodb');
    expect(iconForTerraformType('aws_s3_bucket')).toBe('aws:s3');
    expect(iconForTerraformType('aws_secretsmanager_secret')).toBe('aws:secrets-manager');
    expect(iconForTerraformType('aws_ecr_repository')).toBe('aws:ecr');
    expect(iconForTerraformType('aws_lb')).toBe('aws:elb');
    expect(iconForTerraformType('aws_nat_gateway')).toBe('aws:vpc-nat-gateway');
    expect(iconForTerraformType('aws_kinesis_firehose_delivery_stream')).toBe('aws:data-firehose');
    expect(iconForTerraformType('aws_security_group')).toBeUndefined();
    expect(iconForAwsShape('mxgraph.aws4.lambda_function')).toBe('aws:lambda');
    expect(iconForAwsShape('mxgraph.aws4.simple_storage_service')).toBe('aws:s3');
    expect(iconForAwsShape('mxgraph.aws4.application_load_balancer')).toBe('aws:alb');
  });

  it('Azure, Google Cloud and Kubernetes Terraform types', () => {
    expect(iconForTerraformType('azurerm_linux_function_app')).toBe('azure:functions');
    expect(iconForTerraformType('azurerm_linux_web_app')).toBe('azure:app-service');
    expect(iconForTerraformType('azurerm_cosmosdb_account')).toBe('azure:cosmos-db');
    expect(iconForTerraformType('azurerm_postgresql_flexible_server')).toBe('azure:database-postgresql-server');
    expect(iconForTerraformType('azurerm_mssql_database')).toBe('azure:sql-database');
    expect(iconForTerraformType('azurerm_kubernetes_cluster')).toBe('azure:aks');
    expect(iconForTerraformType('azurerm_storage_account')).toBe('azure:storage-account');
    expect(iconForTerraformType('azurerm_something_new')).toBe('logos:microsoft-azure');
    expect(iconForTerraformType('google_cloud_run_v2_service')).toBe('gcp:cloud-run');
    expect(iconForTerraformType('google_bigquery_dataset')).toBe('gcp:bigquery');
    expect(iconForTerraformType('google_container_cluster')).toBe('gcp:gke');
    expect(iconForTerraformType('google_pubsub_topic')).toBe('gcp:pub-sub');
    expect(iconForTerraformType('google_sql_database_instance')).toBe('gcp:cloud-sql');
    expect(iconForTerraformType('google_storage_bucket')).toBe('gcp:cloud-storage');
    expect(iconForTerraformType('google_compute_instance')).toBe('gcp:compute-engine');
    expect(iconForTerraformType('google_something_new')).toBe('logos:google-cloud');
    expect(iconForTerraformType('kubernetes_deployment_v1')).toBe('k8s:deploy');
    expect(iconForTerraformType('kubernetes_service')).toBe('k8s:svc');
    expect(iconForTerraformType('kubernetes_service_account')).toBe('k8s:sa');
    expect(iconForTerraformType('kubernetes_manifest')).toBe('logos:kubernetes');
    for (const t of ['aws_rds_cluster', 'azurerm_redis_cache', 'google_redis_instance', 'kubernetes_config_map_v1']) expect(iconExists(iconForTerraformType(t)!), t).toBe(true);
  });

  it('draw.io groups, Kubernetes stencils, Azure images and Google Cloud shapes', () => {
    expect(iconForAwsGroup('mxgraph.aws4.group_vpc2')).toBe('aws:group-vpc');
    expect(iconForAwsGroup('mxgraph.aws4.group_aws_cloud_alt')).toBe('aws:group-cloud-logo');
    expect(iconForAwsGroup('mxgraph.aws4.group_security_group', '#7AA116')).toBe('aws:group-public-subnet');
    expect(iconForAwsGroup('mxgraph.aws4.group_security_group', '#00A4A6')).toBe('aws:group-private-subnet');
    expect(iconForAwsGroup('mxgraph.aws4.group_security_group', '#DD3522')).toBeUndefined();
    expect(iconForK8sShape('pod')).toBe('k8s:pod');
    expect(iconForK8sShape('c_role')).toBe('k8s:c-role');
    expect(iconForK8sShape('master')).toBe('k8s:control-plane');
    expect(iconForK8sShape('nope')).toBeUndefined();
    expect(iconForVendorImage('img/lib/azure2/compute/Function_Apps.svg')).toBe('azure:functions');
    expect(iconForVendorImage('img/lib/azure2/databases/Azure_Cosmos_DB.svg')).toBe('azure:cosmos-db');
    expect(iconForVendorImage('mxgraph.gcp2.cloud_run')).toBe('gcp:cloud-run');
    expect(iconForVendorImage('mxgraph.gcp2.bigquery')).toBe('gcp:bigquery');
  });

  it('imports draw.io AWS groups with their group icons and Kubernetes stencils as k8s icons', async () => {
    const xml = `<mxfile><diagram id="p" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="vpc" value="VPC" style="points=[];outlineConnect=0;html=1;shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_vpc2;strokeColor=#8C4FFF;fillColor=none;container=1;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="400" height="300" as="geometry"/></mxCell>
      <mxCell id="fn" value="Handler" style="shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.lambda;" vertex="1" parent="vpc"><mxGeometry x="40" y="60" width="48" height="48" as="geometry"/></mxCell>
      <mxCell id="pod" value="web" style="shape=mxgraph.kubernetes.icon;prIcon=pod;" vertex="1" parent="1"><mxGeometry x="500" y="60" width="48" height="48" as="geometry"/></mxCell>
      </root></mxGraphModel></diagram></mxfile>`;
    const { source } = await importDrawio(xml);
    const d = parse(source).diagram;
    expect(d.groups.find((g) => g.id === 'vpc')!.icon).toBe('aws:group-vpc');
    expect(d.nodes.find((n) => n.id === 'fn')).toMatchObject({ icon: 'aws:lambda', shape: 'icon' });
    expect(d.nodes.find((n) => n.id === 'pod')).toMatchObject({ icon: 'k8s:pod', shape: 'icon' });
  });

  it('gives Terraform VPCs and subnets their group icons', () => {
    const { source } = importTerraform(
      'resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }\nresource "aws_subnet" "a" {\n  vpc_id = aws_vpc.main.id\n  map_public_ip_on_launch = true\n}\nresource "aws_subnet" "b" { vpc_id = aws_vpc.main.id }\nresource "aws_instance" "x" { subnet_id = aws_subnet.b.id }\n',
    );
    const d = parse(source).diagram;
    const icon = (id: string) => d.groups.find((g) => g.id === id)?.icon;
    expect(icon('aws_vpc.main')).toBe('aws:group-vpc');
    expect(icon('aws_subnet.a')).toBe('aws:group-public-subnet');
    expect(icon('aws_subnet.b')).toBe('aws:group-private-subnet');
  });
});

describe('group icon attribute', () => {
  it('parses, renders at the header and is edited like any attribute', async () => {
    const src = 'group vpc "Production VPC" [icon: aws:group-vpc] {\n  fn: Lambda [icon: aws:lambda]\n}\n';
    const { diagram } = parse(src);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.groups[0].icon).toBe('aws:group-vpc');
    const layout = await layoutDiagram(diagram);
    const svg = renderSvg(diagram, layout, { icons });
    const group = svg.slice(svg.indexOf('data-fd-kind="group"'), svg.indexOf('class="fd-edges"'));
    expect(group).toContain('viewBox="0 0 40 40"'); // the VPC group icon, before the label
    expect(group.indexOf('<svg')).toBeLessThan(group.indexOf('Production VPC'));
    const missing: string[] = [];
    renderSvg(parse(src.replace('group-vpc', 'group-nope')).diagram, layout, { icons, onMissingIcon: (n, id) => missing.push(`${id}:${n}`) });
    expect(missing).toContain('vpc:aws:group-nope');
    const changed = applyEdit(src, { op: 'update_group', id: 'vpc', attrs: { icon: 'aws:group-region' } });
    expect(changed).toContain('group vpc "Production VPC" [icon: aws:group-region] {');
    expect(applyEdit(changed, { op: 'update_group', id: 'vpc', attrs: { icon: null } })).toContain('group vpc "Production VPC" {');
  });
});
