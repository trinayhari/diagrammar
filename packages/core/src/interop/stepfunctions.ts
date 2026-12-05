/**
 * AWS Step Functions import: a state machine in Amazon States Language (ASL JSON), or the machines defined in a
 * SAM / CloudFormation template (JSON or YAML: `AWS::StepFunctions::StateMachine`, `AWS::Serverless::StateMachine`),
 * as a `kind state` diagram.
 *
 * Each state is a state node (its name the label); `StartAt` is `[*] -> first`, `End` and Succeed/Fail states end
 * in `[*]`. Tasks get their service's icon and a sublabel (`Lambda: charge-card`); Choice states are `[choice]`
 * nodes whose rules are readable guards on the lines out (`[$.total > 100]`); Parallel states are composite states
 * with one region per branch, Map states composites holding the item processor; Retry is noted on the sublabel
 * (`retry ×3`), Catch is a dashed line to the handler labelled with the errors it catches.
 */
import { YAMLMap, YAMLSeq, parse as parseYaml } from 'yaml';
import type { Direction } from '../types.js';
import { SourceBuilder, YAML_OPTIONS, safely, type ImportResult } from './common.js';
import { iconForTerraformType } from './icons.js';

export interface StepFunctionsImportOptions {
  title?: string;
  /** Default down, as the Step Functions console draws a workflow. */
  direction?: Direction;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** Attributes without the ones left undefined. */
const defined = (a: Record<string, string | undefined>): Record<string, string> => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as Record<string, string>;

const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a parsed value is a state machine definition (has StartAt and States). */
const isAsl = (v: unknown): v is Record<string, Json> => isObj(v) && typeof v.StartAt === 'string' && isObj(v.States);

const MACHINE_TYPES = ['AWS::StepFunctions::StateMachine', 'AWS::Serverless::StateMachine'];

/** Whether text looks like Step Functions input: ASL (`"StartAt"` and `"States"`) or a template defining a machine. */
export function looksLikeStepFunctions(text: string): boolean {
  return (/["']?StartAt["']?\s*:/.test(text) && /["']?States["']?\s*:/.test(text)) || MACHINE_TYPES.some((t) => text.includes(t));
}

/** CloudFormation's short-form intrinsic functions (`!Sub`, `!GetAtt`…) as their long forms, so YAML templates parse. */
const CFN_TAGS = ['Ref', 'Condition', 'Sub', 'GetAtt', 'Join', 'Select', 'Split', 'If', 'Equals', 'And', 'Or', 'Not', 'FindInMap', 'Base64', 'Cidr', 'ImportValue', 'GetAZs', 'Transform', 'ToJsonString', 'Length'].flatMap((n) => {
  const key = n === 'Ref' || n === 'Condition' ? n : `Fn::${n}`;
  const wrap = (v: unknown) => {
    const m = new YAMLMap();
    m.set(key, v);
    return m;
  };
  return [
    { tag: `!${n}`, resolve: (v: string) => ({ [key]: v }) },
    { tag: `!${n}`, collection: 'seq' as const, nodeClass: YAMLSeq, resolve: wrap },
    { tag: `!${n}`, collection: 'map' as const, nodeClass: YAMLMap, resolve: wrap },
  ];
});

/** A string from a DefinitionString: plain, `Fn::Sub` (string or [string, vars]) or `Fn::Join` of strings. */
function definitionText(v: Json): string | undefined {
  if (typeof v === 'string') return v;
  if (!isObj(v)) return undefined;
  const sub = v['Fn::Sub'];
  if (typeof sub === 'string') return sub;
  if (Array.isArray(sub) && typeof sub[0] === 'string') return sub[0];
  const join = v['Fn::Join'];
  if (Array.isArray(join) && Array.isArray(join[1])) {
    const sep = typeof join[0] === 'string' ? join[0] : '';
    return join[1].map((p: Json) => (typeof p === 'string' ? p : isObj(p) && typeof p.Ref === 'string' ? `\${${p.Ref}}` : '${…}')).join(sep);
  }
  return undefined;
}

interface Machine {
  name?: string;
  def: Record<string, Json>;
}

function findMachines(doc: Json, warnings: string[]): Machine[] {
  if (isAsl(doc)) return [{ def: doc }];
  if (!isObj(doc)) return [];
  // An object holding a definition: a describe-state-machine response, a Terraform/CDK-style wrapper.
  for (const k of ['definition', 'Definition']) {
    if (isAsl(doc[k])) return [{ name: typeof doc.name === 'string' ? doc.name : undefined, def: doc[k] }];
    if (typeof doc[k] === 'string') {
      const d = parseDefinitionString(doc[k], 'definition', warnings);
      if (d) return [{ name: typeof doc.name === 'string' ? doc.name : undefined, def: d }];
    }
  }
  for (const k of ['DefinitionString', 'definitionString']) {
    const t = definitionText(doc[k]);
    if (t) {
      const d = parseDefinitionString(t, k, warnings);
      if (d) return [{ def: d }];
    }
  }
  const out: Machine[] = [];
  if (isObj(doc.Resources)) {
    for (const [logical, res] of Object.entries(doc.Resources)) {
      if (!isObj(res) || !MACHINE_TYPES.includes(res.Type)) continue;
      const p = isObj(res.Properties) ? res.Properties : {};
      const name = typeof p.StateMachineName === 'string' ? p.StateMachineName : typeof p.Name === 'string' ? p.Name : logical;
      if (isAsl(p.Definition)) out.push({ name, def: p.Definition });
      else if (p.DefinitionString !== undefined) {
        const t = definitionText(p.DefinitionString);
        const d = t ? parseDefinitionString(t, `${logical}'s DefinitionString`, warnings) : undefined;
        if (d) out.push({ name, def: d });
        else if (!t) warnings.push(`Skipped ${logical}: its DefinitionString isn't a string (or Fn::Sub / Fn::Join of strings).`);
      } else if (p.DefinitionUri !== undefined || p.DefinitionS3Location !== undefined)
        warnings.push(`Skipped ${logical}: its definition is in a separate file (DefinitionUri / DefinitionS3Location). Import that .asl.json file instead.`);
      else warnings.push(`Skipped ${logical}: it has no inline Definition.`);
    }
  }
  return out;
}

function parseDefinitionString(text: string, what: string, warnings: string[]): Record<string, Json> | undefined {
  try {
    const d = JSON.parse(text);
    if (isAsl(d)) return d;
    warnings.push(`${what} isn't a state machine definition (no StartAt and States).`);
  } catch (e) {
    warnings.push(`Could not parse ${what} as JSON: ${(e as Error).message}`);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const SERVICE_NAMES: Record<string, string> = {
  lambda: 'Lambda',
  sqs: 'SQS',
  sns: 'SNS',
  dynamodb: 'DynamoDB',
  ecs: 'ECS',
  eks: 'EKS',
  glue: 'Glue',
  batch: 'Batch',
  states: 'Step Functions',
  events: 'EventBridge',
  eventbridge: 'EventBridge',
  s3: 'S3',
  athena: 'Athena',
  sagemaker: 'SageMaker',
  bedrock: 'Bedrock',
  apigateway: 'API Gateway',
  codebuild: 'CodeBuild',
  elasticmapreduce: 'EMR',
  emr: 'EMR',
  'emr-serverless': 'EMR Serverless',
  ses: 'SES',
  sesv2: 'SES',
  secretsmanager: 'Secrets Manager',
  ssm: 'Systems Manager',
  kinesis: 'Kinesis',
  firehose: 'Data Firehose',
  rds: 'RDS',
  redshift: 'Redshift',
  http: 'HTTP',
};

/** Service keyword (from an ARN) → the keyword icons.ts maps to an official AWS icon. */
const ICON_KEYWORDS: Record<string, string> = { states: 'sfn', events: 'eventbridge', elasticmapreduce: 'emr', 'emr-serverless': 'emr', sesv2: 'ses' };

/** A function's name from FunctionName: a name, an ARN (with alias/version), or `${ChargeFunctionArn}`. */
function functionName(v: Json): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const sub = /^\$\{([^}]+)\}$/.exec(v.trim());
  if (sub) return sub[1].replace(/\.Arn$/, '').replace(/Arn$/, '') || sub[1];
  const arn = /:function:([^:]+)/.exec(v);
  if (arn) return arn[1];
  return v.replace(/^\{%\s*|\s*%\}$/g, '');
}

function taskInfo(state: Record<string, Json>): { icon?: string; sub?: string } {
  const res = typeof state.Resource === 'string' ? state.Resource : '';
  const args = isObj(state.Parameters) ? state.Parameters : isObj(state.Arguments) ? state.Arguments : {};
  if (!res) return {};
  // arn:aws:lambda:region:acct:function:name — a function called directly.
  const fn = /^arn:[^:]+:lambda:[^:]*:[^:]*:function:([^:]+)/.exec(res);
  if (fn) return { icon: iconFor('lambda'), sub: `Lambda: ${fn[1]}` };
  const activity = /^arn:[^:]+:states:[^:]*:[^:]*:activity:(.+)$/.exec(res);
  if (activity) return { icon: iconFor('states'), sub: `Activity: ${activity[1]}` };
  // arn:aws:states:::service:action[.sync|.sync:2|.waitForTaskToken], and arn:aws:states:::aws-sdk:service:action
  const m = /^arn:[^:]+:states:[^:]*:[^:]*:(?:aws-sdk:)?([A-Za-z0-9-]+):([A-Za-z0-9]+)(?:\.(sync(?::\d+)?|waitForTaskToken))?$/.exec(res);
  if (!m) {
    if (/^\$\{[^}]+\}$/.test(res)) {
      // A template substitution (`${ChargeFunctionArn}`): most often a Lambda function.
      const name = functionName(res);
      return /function|fn|lambda/i.test(res) ? { icon: iconFor('lambda'), sub: `Lambda: ${name}` } : { sub: name };
    }
    return { sub: res.length > 40 ? `…${res.slice(-38)}` : res };
  }
  const svc = m[1].toLowerCase();
  const action = m[2];
  const mode = m[3] ? (m[3].startsWith('sync') ? ' (sync)' : ' (callback)') : '';
  const pretty = SERVICE_NAMES[svc] ?? m[1];
  let sub: string;
  if (svc === 'lambda' && /^invoke$/i.test(action)) {
    const name = functionName(args.FunctionName ?? args['FunctionName.$']);
    sub = `Lambda: ${name ?? 'invoke'}${mode}`;
  } else if (svc === 'dynamodb' && typeof args.TableName === 'string') sub = `DynamoDB ${action}: ${args.TableName}${mode}`;
  else if (svc === 'states' && /^startExecution$/i.test(action) && typeof args.StateMachineArn === 'string')
    sub = `Step Functions: ${/stateMachine:([^:]+)/.exec(args.StateMachineArn)?.[1] ?? functionName(args.StateMachineArn) ?? action}${mode}`;
  else if (svc === 'glue' && typeof args.JobName === 'string') sub = `Glue: ${args.JobName}${mode}`;
  else sub = `${pretty}: ${action}${mode}`;
  return { icon: iconFor(svc), sub };
}

function iconFor(svc: string): string | undefined {
  if (svc === 'http') return undefined;
  return iconForTerraformType(`aws_${ICON_KEYWORDS[svc] ?? svc}`);
}

// ---------------------------------------------------------------------------
// Choice rules
// ---------------------------------------------------------------------------

const COMPARATORS: [RegExp, string][] = [
  [/GreaterThanEquals$/, '>='],
  [/LessThanEquals$/, '<='],
  [/GreaterThan$/, '>'],
  [/LessThan$/, '<'],
  [/Equals$/, '=='],
];

function literal(v: Json): string {
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
}

/** A Choice rule's condition as readable text: `$.total > 100 and $.fraud == false`. */
export function ruleText(rule: Json, depth = 0): string {
  if (!isObj(rule) || depth > 20) return '?';
  if (typeof rule.Condition === 'string') return rule.Condition.replace(/^\{%\s*|\s*%\}$/g, '').trim();
  const group = (r: Json) => {
    const t = ruleText(r, depth + 1);
    return isObj(r) && (Array.isArray(r.And) || Array.isArray(r.Or)) ? `(${t})` : t;
  };
  if (Array.isArray(rule.And)) return rule.And.map(group).join(' and ');
  if (Array.isArray(rule.Or)) return rule.Or.map(group).join(' or ');
  if (rule.Not !== undefined) return `not ${group(rule.Not)}`;
  const v = typeof rule.Variable === 'string' ? rule.Variable : '?';
  for (const [k, val] of Object.entries(rule)) {
    if (k === 'Variable' || k === 'Next' || k === 'Comment' || k === 'Assign' || k === 'Output') continue;
    const path = k.endsWith('Path');
    const op = k.replace(/Path$/, '');
    const rhs = path ? String(val) : literal(val);
    if (op === 'IsPresent') return val ? `${v} exists` : `${v} is missing`;
    if (op === 'IsNull') return val ? `${v} is null` : `${v} is not null`;
    const is = /^Is(String|Numeric|Boolean|Timestamp)$/.exec(op);
    if (is) return `${v} is ${val ? '' : 'not '}${is[1].toLowerCase()}`;
    if (op === 'StringMatches') return `${v} matches ${rhs}`;
    if (op === 'BooleanEquals') return `${v} == ${rhs}`;
    const cmp = COMPARATORS.find(([re]) => re.test(op));
    if (cmp && /^(String|Numeric|Timestamp)/.test(op)) return `${v} ${cmp[1]} ${rhs}`;
  }
  return v;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const snake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();

function seconds(n: number): string {
  if (n >= 86400 && n % 86400 === 0) return `${n / 86400}d`;
  if (n >= 3600 && n % 3600 === 0) return `${n / 3600}h`;
  if (n >= 60 && n % 60 === 0) return `${n / 60}min`;
  return `${n}s`;
}

const errorsText = (errs: Json): string => {
  const list: string[] = Array.isArray(errs) ? errs.filter((e: Json) => typeof e === 'string') : [];
  if (!list.length || list.includes('States.ALL')) return 'any error';
  return list.join(', ');
};

/** Import Step Functions input (ASL JSON, or a SAM / CloudFormation template in JSON or YAML) as `kind state` source. */
export function importStepFunctions(text: string, opts: StepFunctionsImportOptions = {}): ImportResult {
  return safely('Step Functions', () => importUnsafe(text, opts));
}

function importUnsafe(text: string, opts: StepFunctionsImportOptions): ImportResult {
  const warnings: string[] = [];
  let doc: Json;
  const trimmed = text.trim();
  if (!trimmed) return { source: '', warnings: ['The input is empty: pass a state machine definition (Amazon States Language JSON) or a SAM / CloudFormation template.'] };
  try {
    doc = JSON.parse(trimmed);
  } catch (jsonErr) {
    if (/^[[{]/.test(trimmed)) return { source: '', warnings: [`Could not parse the JSON: ${(jsonErr as Error).message}`] };
    try {
      doc = parseYaml(trimmed, { ...YAML_OPTIONS, customTags: CFN_TAGS, logLevel: 'silent', uniqueKeys: false });
    } catch (e) {
      return { source: '', warnings: [`Could not parse the input as JSON or YAML: ${(e as Error).message}`] };
    }
  }
  const machines = findMachines(doc, warnings);
  if (!machines.length) {
    warnings.push(
      'No Step Functions state machine found: expected Amazon States Language (an object with "StartAt" and "States"), or a SAM / CloudFormation template with an AWS::StepFunctions::StateMachine or AWS::Serverless::StateMachine resource.',
    );
    return { source: '', warnings };
  }

  const b = new SourceBuilder();
  b.kind = 'state';
  b.omitBareNodes = false;
  b.direction = opts.direction ?? 'down';
  const single = machines.length === 1;
  if (opts.title) b.title = opts.title;
  else if (single && typeof machines[0].def.Comment === 'string' && machines[0].def.Comment.trim()) b.title = machines[0].def.Comment.trim();
  else if (single && machines[0].name) b.title = machines[0].name;

  /**
   * Draw the states of one scope (a machine, a Parallel branch, a Map's item processor) inside `parent`.
   * Returns nothing: edges are written in `parent`'s scope, so its `[*]` is that scope's start and end.
   */
  const drawScope = (def: Record<string, Json>, parent: string | null, where: string) => {
    const states = isObj(def.States) ? def.States : {};
    const names = Object.keys(states);
    if (!names.length) {
      warnings.push(`${where} has no states.`);
      return;
    }
    const scope = parent ?? undefined;
    const ids = new Map<string, string>();
    const kinds = new Map<string, string>();
    for (const name of names) {
      const st = states[name];
      const type = isObj(st) && typeof st.Type === 'string' ? st.Type : 'Pass';
      kinds.set(name, type);
      // snake_case ids (`check_amount`), so the state's own name is its label, drawn even under a choice diamond.
      const id = b.uniqueId(snake(name), 'state');
      ids.set(name, id);
      if (!isObj(st)) {
        warnings.push(`${where}: state "${name}" isn't an object; drawn as a plain state.`);
        b.node(id, name, {}, parent);
        continue;
      }
      const retries = Array.isArray(st.Retry) ? st.Retry.reduce((n: number, r: Json) => n + (isObj(r) && typeof r.MaxAttempts === 'number' ? r.MaxAttempts : 3), 0) : 0;
      // A no-break space keeps "retry ×3" together when the sublabel wraps.
      const retry = retries > 0 ? `retry\u00a0×${retries}` : '';
      const subs = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ') || undefined;
      const note = typeof st.Comment === 'string' ? st.Comment : undefined;
      switch (type) {
        case 'Task': {
          const t = taskInfo(st);
          b.node(id, name, defined({ icon: t.icon, sublabel: subs(t.sub, retry), note }), parent);
          break;
        }
        case 'Choice':
          b.node(id, name, defined({ choice: 'true', note }), parent);
          break;
        case 'Wait': {
          const w =
            typeof st.Seconds === 'number'
              ? `wait ${seconds(st.Seconds)}`
              : typeof st.Seconds === 'string'
                ? `wait ${st.Seconds.replace(/^\{%\s*|\s*%\}$/g, '')} s`
                : typeof st.SecondsPath === 'string'
                  ? `wait ${st.SecondsPath} s`
                  : typeof st.Timestamp === 'string'
                    ? `until ${st.Timestamp.replace(/^\{%\s*|\s*%\}$/g, '')}`
                    : typeof st.TimestampPath === 'string'
                      ? `until ${st.TimestampPath}`
                      : 'wait';
          b.node(id, name, defined({ sublabel: w, note }), parent);
          break;
        }
        case 'Pass':
          b.node(id, name, defined({ sublabel: 'pass', note }), parent);
          break;
        case 'Succeed':
          b.node(id, name, defined({ sublabel: 'succeed', note }), parent);
          break;
        case 'Fail': {
          const err = typeof st.Error === 'string' && st.Error !== name ? st.Error : typeof st.Cause === 'string' ? st.Cause : typeof st.Error === 'string' ? st.Error : undefined;
          b.node(id, name, defined({ color: 'red', sublabel: err ? err.replace(/^\{%\s*|\s*%\}$/g, '') : 'fail', note }), parent);
          break;
        }
        case 'Parallel': {
          const branches: Json[] = Array.isArray(st.Branches) ? st.Branches : [];
          b.group(id, retry ? `${name} (${retry})` : name, {}, parent);
          branches.forEach((br, i) => {
            const bid = b.uniqueId(`${id}_b${i + 1}`, 'branch');
            const label = isObj(br) && typeof br.Comment === 'string' && br.Comment.trim() ? br.Comment.trim() : `Branch ${i + 1}`;
            b.group(bid, label, {}, id);
            if (isAsl(br)) drawScope(br, bid, `${where} › ${name} › branch ${i + 1}`);
            else warnings.push(`${where} › ${name}: branch ${i + 1} has no StartAt and States; left empty.`);
          });
          if (!branches.length) warnings.push(`${where} › ${name}: a Parallel state with no Branches.`);
          break;
        }
        case 'Map': {
          const proc = isAsl(st.ItemProcessor) ? st.ItemProcessor : isAsl(st.Iterator) ? st.Iterator : undefined;
          const max = typeof st.MaxConcurrency === 'number' && st.MaxConcurrency > 0 ? `, max ${st.MaxConcurrency}` : '';
          const dist = isObj(st.ItemProcessor) && isObj(st.ItemProcessor.ProcessorConfig) && st.ItemProcessor.ProcessorConfig.Mode === 'DISTRIBUTED' ? 'distributed map' : 'map';
          b.group(id, `${name} (${dist}${max}${retry ? `, ${retry}` : ''})`, {}, parent);
          if (proc) drawScope(proc, id, `${where} › ${name}`);
          else warnings.push(`${where} › ${name}: a Map state without ItemProcessor (or Iterator); left empty.`);
          break;
        }
        default:
          warnings.push(`${where}: state "${name}" has an unknown Type "${type}"; drawn as a plain state.`);
          b.node(id, name, defined({ note }), parent);
      }
    }

    const target = (name: Json, from: string): string | undefined => {
      if (typeof name !== 'string') return undefined;
      const id = ids.get(name);
      if (!id) warnings.push(`${where}: "${from}" goes to "${name}", which isn't a state here; that line is left out.`);
      return id;
    };
    if (typeof def.StartAt === 'string') {
      const first = target(def.StartAt, 'StartAt');
      if (first) b.edge('[*]', first, { scope });
    }
    for (const name of names) {
      const st = states[name];
      if (!isObj(st)) continue;
      const id = ids.get(name)!;
      const type = kinds.get(name);
      if (type === 'Choice') {
        const choices: Json[] = Array.isArray(st.Choices) ? st.Choices : [];
        for (const rule of choices) {
          const to = isObj(rule) ? target(rule.Next, name) : undefined;
          if (to) b.edge(id, to, { label: `[${ruleText(rule)}]`, scope });
        }
        if (st.Default !== undefined) {
          const to = target(st.Default, name);
          if (to) b.edge(id, to, { label: 'default', scope });
        }
        if (!choices.length && st.Default === undefined) warnings.push(`${where}: Choice state "${name}" has no Choices.`);
      } else if (type === 'Succeed' || type === 'Fail') b.edge(id, '[*]', { scope });
      else if (st.End === true) b.edge(id, '[*]', { scope });
      else if (st.Next !== undefined) {
        const to = target(st.Next, name);
        if (to) b.edge(id, to, { scope });
      } else warnings.push(`${where}: state "${name}" has neither Next nor End.`);
      if (Array.isArray(st.Catch))
        for (const c of st.Catch) {
          const to = isObj(c) ? target(c.Next, `${name}'s Catch`) : undefined;
          if (to) b.edge(id, to, { label: errorsText(c.ErrorEquals), attrs: { style: 'dashed' }, scope });
        }
    }
  };

  machines.forEach((m, i) => {
    if (single) drawScope(m.def, null, m.name ?? 'The state machine');
    else {
      const gid = b.uniqueId(m.name ?? `machine_${i + 1}`, 'machine');
      const label = m.name ?? `State machine ${i + 1}`;
      b.group(gid, typeof m.def.Comment === 'string' && m.def.Comment.trim() ? `${label}: ${m.def.Comment.trim()}` : label, {}, null);
      drawScope(m.def, gid, label);
    }
  });
  return { source: b.toString(), warnings };
}
