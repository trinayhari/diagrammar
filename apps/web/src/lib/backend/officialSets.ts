/**
 * The official icon sets (@diagrammar/icons) as static assets of the editor's build: Vite copies each JSON file into
 * the build and these are their URLs, so browser-only mode fetches a set only when a diagram uses it.
 */
import awsMeta from '@diagrammar/icons/sets/aws.meta.json?url';
import awsSet from '@diagrammar/icons/sets/aws.json?url';
import azureMeta from '@diagrammar/icons/sets/azure.meta.json?url';
import azureSet from '@diagrammar/icons/sets/azure.json?url';
import gcpMeta from '@diagrammar/icons/sets/gcp.meta.json?url';
import gcpSet from '@diagrammar/icons/sets/gcp.json?url';
import k8sMeta from '@diagrammar/icons/sets/k8s.meta.json?url';
import k8sSet from '@diagrammar/icons/sets/k8s.json?url';
import type { OfficialSetUrls } from './icons';

export const OFFICIAL_SET_URLS: Record<string, OfficialSetUrls> = {
  aws: { set: awsSet, meta: awsMeta },
  azure: { set: azureSet, meta: azureMeta },
  gcp: { set: gcpSet, meta: gcpMeta },
  k8s: { set: k8sSet, meta: k8sMeta },
};
