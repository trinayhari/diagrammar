/**
 * The official icon sets the editor's build may ship (@diagrammar/icons): Vite copies each JSON file into the build
 * and these are their URLs, so browser-only mode fetches a set only when a diagram uses it.
 *
 * Only Azure's and the Kubernetes icons: AWS's and Google Cloud's terms allow using their icons in diagrams but not
 * redistributing them, and this build is published inside the `diagrammar` npm package. Those come from the
 * Diagrammar server (`diagrammar serve`, which downloads them from the vendors on first use); without a server they
 * draw as placeholders with a note (SERVER_ONLY_SETS).
 */
import azureMeta from '@diagrammar/icons/sets/azure.meta.json?url';
import azureSet from '@diagrammar/icons/sets/azure.json?url';
import k8sMeta from '@diagrammar/icons/sets/k8s.meta.json?url';
import k8sSet from '@diagrammar/icons/sets/k8s.json?url';
import type { OfficialSetUrls } from './icons';

export const OFFICIAL_SET_URLS: Record<string, OfficialSetUrls> = {
  azure: { set: azureSet, meta: azureMeta },
  k8s: { set: k8sSet, meta: k8sMeta },
};

/** Official sets only the server has (downloaded from AWS and Google on first use), with what to say without one. */
export const SERVER_ONLY_SETS: Record<string, string> = {
  aws: 'AWS icons come from the Diagrammar server, which downloads them from AWS on first use (they can\'t be bundled): run "npx diagrammar serve" and open the editor it prints.',
  gcp: 'Google Cloud icons come from the Diagrammar server, which downloads them from Google on first use (they can\'t be bundled): run "npx diagrammar serve" and open the editor it prints.',
};
