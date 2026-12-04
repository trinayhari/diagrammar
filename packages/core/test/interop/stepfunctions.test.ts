import { describe, expect, it } from 'vitest';
import { importStepFunctions, looksLikeStepFunctions } from '../../src/index.js';
import { ruleText } from '../../src/interop/stepfunctions.js';
import { fixture, iconExists, parseClean } from './helpers.js';

function load(text: string) {
  const res = importStepFunctions(text);
  const d = parseClean(res.source);
  const node = (id: string) => d.nodes.find((n) => n.id === id)!;
  const group = (id: string) => d.groups.find((g) => g.id === id)!;
  const edge = (from: string, to: string) => d.edges.find((e) => e.from === from && e.to === to);
  return { ...res, d, node, group, edge };
}

const asl = (states: Record<string, unknown>, startAt = Object.keys(states)[0], extra: Record<string, unknown> = {}) => JSON.stringify({ StartAt: startAt, States: states, ...extra });

describe('importStepFunctions: the order-processing fixture', () => {
  const r = load(fixture('stepfunctions/order-processing.asl.json'));

  it('is a kind state diagram drawn top down, titled from the Comment, with no warnings', () => {
    expect(r.warnings).toEqual([]);
    expect(r.d.kind).toBe('state');
    expect(r.d.direction).toBe('down');
    expect(r.d.title).toBe('Order processing');
  });

  it('makes a state per ASL state, with snake_case ids and the names as labels', () => {
    expect(r.node('validate_order').label).toBe('ValidateOrder');
    expect(r.node('check_amount').shape).toBe('choice');
    expect(r.node('check_amount').label).toBe('CheckAmount');
    expect(r.node('order_complete').sublabel).toBe('succeed');
    expect(r.node('reject_order').sublabel).toBe('pass');
  });

  it('starts at StartAt and ends Succeed and Fail states', () => {
    expect(r.edge('_start', 'validate_order')).toBeTruthy();
    expect(r.edge('order_complete', '_end')).toBeTruthy();
    expect(r.edge('order_failed', '_end')).toBeTruthy();
    expect(r.node('_start').shape).toBe('start');
    expect(r.node('_end').shape).toBe('final');
  });

  it('gives tasks their service icon and a sublabel, with retries noted', () => {
    const v = r.node('validate_order');
    expect(v.icon).toBe('aws:lambda');
    expect(v.sublabel).toBe('Lambda: validate-order · retry\u00a0×3');
    expect(r.node('manual_review').icon).toBe('aws:sqs');
    expect(r.node('manual_review').sublabel).toBe('SQS: sendMessage (callback)');
    expect(r.node('reserve_inventory').sublabel).toBe('DynamoDB updateItem: Inventory');
    expect(r.node('reserve_inventory').icon).toBe('aws:dynamodb');
    expect(r.node('notify_customer').icon).toBe('aws:sns');
    // MaxAttempts defaults to 3.
    expect(r.node('create_shipment').sublabel).toBe('Lambda: create-shipment · retry\u00a0×3');
    expect(r.node('charge_payment').sublabel).toBe('Lambda: charge-payment · retry\u00a0×2');
    for (const n of r.d.nodes) if (n.icon) expect(iconExists(n.icon), n.icon).toBe(true);
  });

  it('labels Choice lines with readable guards and the default', () => {
    expect(r.edge('check_amount', 'manual_review')!.label).toBe('[$.total > 1000 and $.customer.verified == false]');
    expect(r.edge('check_amount', 'reject_order')!.label).toBe('[$.fraudScore >= 80]');
    expect(r.edge('check_amount', 'fulfill_order')!.label).toBe('default');
  });

  it('draws Catch as dashed lines labelled with the errors', () => {
    const c = r.edge('validate_order', 'reject_order')!;
    expect(c.style).toBe('dashed');
    expect(c.label).toBe('ValidationError');
    expect(r.edge('manual_review', 'reject_order')!.label).toBe('States.Timeout');
    expect(r.edge('fulfill_order', 'refund_payment')!.label).toBe('any error');
  });

  it('draws Parallel as a composite state with a region per branch, each with its own start and end', () => {
    expect(r.group('fulfill_order').label).toBe('FulfillOrder');
    expect(r.group('fulfill_order_b1').parent).toBe('fulfill_order');
    expect(r.group('fulfill_order_b2').label).toBe('Branch 2');
    expect(r.node('reserve_inventory').parent).toBe('fulfill_order_b1');
    expect(r.edge('fulfill_order_b1._start', 'reserve_inventory')).toBeTruthy();
    expect(r.edge('charge_payment', 'fulfill_order_b2._end')).toBeTruthy();
    expect(r.edge('fulfill_order', 'ship_items')).toBeTruthy();
    expect(r.edge('manual_review', 'fulfill_order')).toBeTruthy();
  });

  it('draws Map as a composite state holding its item processor', () => {
    expect(r.group('ship_items').label).toBe('ShipItems (map, max 10)');
    expect(r.node('create_shipment').parent).toBe('ship_items');
    expect(r.node('wait_for_pickup').sublabel).toBe('wait 1h');
    expect(r.edge('ship_items._start', 'create_shipment')).toBeTruthy();
    expect(r.edge('notify_customer', 'ship_items._end')).toBeTruthy();
  });

  it('colours Fail states red, with the cause when the error repeats the name', () => {
    expect(r.node('order_failed').color).toBe('red');
    expect(r.node('order_failed').sublabel).toBe('The order could not be completed');
  });
});

describe('importStepFunctions: templates and wrappers', () => {
  it('reads a SAM template in YAML (short-form intrinsics included)', () => {
    const r = load(fixture('stepfunctions/sam-template.yaml'));
    expect(r.warnings).toEqual([]);
    expect(r.d.title).toBe('Build and publish the nightly report');
    expect(r.node('gather_data').icon).toBe('aws:athena');
    expect(r.node('gather_data').sublabel).toBe('Athena: startQueryExecution (sync)');
    // ${ReportFunctionArn} → the function's name
    expect(r.node('build_report').sublabel).toBe('Lambda: ReportFunction · retry\u00a0×2');
    expect(r.edge('is_empty', 'nothing_to_send')!.label).toBe('[$.rows == 0]');
    expect(r.edge('publish', '_end')).toBeTruthy();
  });

  it('reads CloudFormation JSON with a DefinitionString (Fn::Sub string and [string, vars] forms)', () => {
    const def = asl({ Hello: { Type: 'Task', Resource: '${HelloFn}', End: true } });
    const tpl = {
      Resources: {
        A: { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'first', DefinitionString: { 'Fn::Sub': def } } },
        B: { Type: 'AWS::StepFunctions::StateMachine', Properties: { DefinitionString: { 'Fn::Sub': [asl({ Bye: { Type: 'Pass', End: true } }), { X: 1 }] } } },
        Fn: { Type: 'AWS::Lambda::Function' },
      },
    };
    const r = load(JSON.stringify(tpl));
    expect(r.warnings).toEqual([]);
    // Two machines: a group each.
    expect(r.d.groups.map((g) => [g.id, g.label])).toEqual([
      ['first', 'first'],
      ['B', 'B'],
    ]);
    expect(r.node('hello').parent).toBe('first');
    expect(r.node('hello').icon).toBe('aws:lambda');
    expect(r.edge('first._start', 'hello')).toBeTruthy();
    expect(r.edge('bye', 'B._end')).toBeTruthy();
  });

  it('reads a Fn::Join DefinitionString and YAML !Sub', () => {
    const yaml = `Resources:\n  M:\n    Type: AWS::StepFunctions::StateMachine\n    Properties:\n      DefinitionString: !Sub |\n        {"StartAt": "Go", "States": {"Go": {"Type": "Succeed"}}}\n`;
    expect(load(yaml).edge('go', '_end')).toBeTruthy();
    const join = { Resources: { M: { Type: 'AWS::StepFunctions::StateMachine', Properties: { DefinitionString: { 'Fn::Join': ['', ['{"StartAt":"Go","States":{"Go":', '{"Type":"Succeed"}}}']] } } } } };
    expect(load(JSON.stringify(join)).node('go')).toBeTruthy();
  });

  it('reads a definition wrapper (describe-state-machine output, with the definition as a string)', () => {
    const r = load(JSON.stringify({ name: 'orders', definition: asl({ A: { Type: 'Pass', End: true } }) }));
    expect(r.d.title).toBe('orders');
    expect(r.node('a')).toBeTruthy();
  });

  it('skips machines defined in another file, saying so', () => {
    const res = importStepFunctions(JSON.stringify({ Resources: { M: { Type: 'AWS::Serverless::StateMachine', Properties: { DefinitionUri: 'statemachine/order.asl.json' } } } }));
    expect(res.source).toBe('');
    expect(res.warnings.join(' ')).toMatch(/DefinitionUri/);
  });
});

describe('importStepFunctions: states', () => {
  it('maps task resources to services', () => {
    const r = load(
      asl({
        A: { Type: 'Task', Resource: 'arn:aws:states:::ecs:runTask.sync', Next: 'B' },
        B: { Type: 'Task', Resource: 'arn:aws:states:::glue:startJobRun.sync', Parameters: { JobName: 'etl' }, Next: 'C' },
        C: { Type: 'Task', Resource: 'arn:aws:states:::states:startExecution.sync:2', Parameters: { StateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:child' }, Next: 'D' },
        D: { Type: 'Task', Resource: 'arn:aws:states:::events:putEvents', Next: 'E' },
        E: { Type: 'Task', Resource: 'arn:aws:states:::aws-sdk:s3:getObject', Next: 'F' },
        F: { Type: 'Task', Resource: 'arn:aws:states:::http:invoke', Next: 'G' },
        G: { Type: 'Task', Resource: 'arn:aws:states:us-east-1:1:activity:approve', Next: 'H' },
        H: { Type: 'Task', Resource: 'arn:aws:states:::batch:submitJob.sync', End: true },
      }),
    );
    const sub = (id: string) => [r.node(id).icon, r.node(id).sublabel];
    expect(sub('a')).toEqual(['aws:ecs', 'ECS: runTask (sync)']);
    expect(sub('b')).toEqual(['aws:glue', 'Glue: etl (sync)']);
    expect(sub('c')).toEqual(['aws:step-functions', 'Step Functions: child (sync)']);
    expect(sub('d')).toEqual(['aws:eventbridge', 'EventBridge: putEvents']);
    expect(sub('e')).toEqual(['aws:s3', 'S3: getObject']);
    expect(sub('f')).toEqual([undefined, 'HTTP: invoke']);
    expect(sub('g')).toEqual(['aws:step-functions', 'Activity: approve']);
    expect(sub('h')).toEqual(['aws:batch', 'Batch: submitJob (sync)']);
    for (const n of r.d.nodes) if (n.icon) expect(iconExists(n.icon), n.icon).toBe(true);
  });

  it('describes waits', () => {
    const r = load(
      asl({
        A: { Type: 'Wait', Seconds: 90, Next: 'B' },
        B: { Type: 'Wait', SecondsPath: '$.delay', Next: 'C' },
        C: { Type: 'Wait', TimestampPath: '$.at', Next: 'D' },
        D: { Type: 'Wait', Timestamp: '2026-01-01T00:00:00Z', Next: 'E' },
        E: { Type: 'Wait', Seconds: 300, End: true },
      }),
    );
    expect(['a', 'b', 'c', 'd', 'e'].map((id) => r.node(id).sublabel)).toEqual(['wait 90s', 'wait $.delay s', 'until $.at', 'until 2026-01-01T00:00:00Z', 'wait 5min']);
  });

  it('reads Choice rules of every kind', () => {
    expect(ruleText({ Variable: '$.s', StringEquals: 'ok' })).toBe('$.s == "ok"');
    expect(ruleText({ Variable: '$.a', NumericLessThanPath: '$.b' })).toBe('$.a < $.b');
    expect(ruleText({ Variable: '$.t', TimestampLessThan: '2026-01-01T00:00:00Z' })).toBe('$.t < "2026-01-01T00:00:00Z"');
    expect(ruleText({ Variable: '$.f', StringMatches: '*.log' })).toBe('$.f matches "*.log"');
    expect(ruleText({ Variable: '$.x', IsPresent: false })).toBe('$.x is missing');
    expect(ruleText({ Variable: '$.x', IsNull: true })).toBe('$.x is null');
    expect(ruleText({ Variable: '$.x', IsNumeric: true })).toBe('$.x is numeric');
    expect(ruleText({ Not: { Variable: '$.ok', BooleanEquals: true } })).toBe('not $.ok == true');
    expect(ruleText({ Or: [{ Variable: '$.a', NumericEquals: 1 }, { And: [{ Variable: '$.b', NumericLessThanEquals: 2 }, { Variable: '$.c', IsString: true }] }] })).toBe(
      '$.a == 1 or ($.b <= 2 and $.c is string)',
    );
    // JSONata
    expect(ruleText({ Condition: '{% $states.input.total > 100 %}' })).toBe('$states.input.total > 100');
  });

  it('labels a Choice node and its lines in a diagram that parses', () => {
    const r = load(
      asl({
        Pick: { Type: 'Choice', Choices: [{ Variable: '$.kind', StringEquals: 'a "quoted" kind', Next: 'A' }], Default: 'B' },
        A: { Type: 'Succeed' },
        B: { Type: 'Fail', Error: 'Unknown' },
      }),
    );
    expect(r.edge('pick', 'a')!.label).toBe('[$.kind == "a \\"quoted\\" kind"]');
    expect(r.node('b').sublabel).toBe('Unknown');
  });

  it('draws a Parallel or Map that ends the machine into the final state, and Catch from it', () => {
    const r = load(
      asl({
        P: { Type: 'Parallel', Branches: [asl0('X'), asl0('Y')], Retry: [{ ErrorEquals: ['States.ALL'], MaxAttempts: 1 }], Next: 'M' },
        M: { Type: 'Map', Iterator: { StartAt: 'Z', States: { Z: { Type: 'Pass', End: true } } }, Catch: [{ ErrorEquals: ['States.ALL'], Next: 'F' }], End: true },
        F: { Type: 'Fail' },
      }),
    );
    expect(r.group('p').label).toBe('P (retry\u00a0×1)');
    expect(r.group('m').label).toBe('M (map)');
    expect(r.edge('m', '_end')).toBeTruthy();
    expect(r.edge('m', 'f')!.label).toBe('any error');
    expect(r.node('z').parent).toBe('m');
  });

  it('keeps names that collide after slugging apart', () => {
    const r = load(asl({ 'Do it': { Type: 'Pass', Next: 'do-it' }, 'do-it': { Type: 'Pass', End: true } }));
    expect(r.d.nodes.filter((n) => !n.id.startsWith('_')).map((n) => n.label).sort()).toEqual(['Do it', 'do-it']);
    expect(r.d.edges.length).toBe(3);
  });
});

function asl0(name: string) {
  return { StartAt: name, States: { [name]: { Type: 'Pass', End: true } } };
}

describe('importStepFunctions: bad input', () => {
  it('warns rather than throwing', () => {
    for (const text of ['', '{', '[1,2]', 'just: yaml', '{"StartAt": "A"}', 'Resources: [', 'null']) {
      const res = importStepFunctions(text);
      expect(res.source).toBe('');
      expect(res.warnings.length).toBeGreaterThan(0);
    }
  });

  it('notes missing targets, unknown types and states without Next or End', () => {
    const res = importStepFunctions(asl({ A: { Type: 'Task', Resource: 'x', Next: 'Nope' }, B: { Type: 'Weird', Next: 'A' }, C: { Type: 'Pass' } }));
    expect(res.warnings.join('\n')).toMatch(/"A" goes to "Nope"/);
    expect(res.warnings.join('\n')).toMatch(/unknown Type "Weird"/);
    expect(res.warnings.join('\n')).toMatch(/"C" has neither Next nor End/);
    parseClean(res.source);
  });

  it('says when a machine has no states', () => {
    const res = importStepFunctions(JSON.stringify({ StartAt: 'A', States: {} }));
    expect(res.warnings.join(' ')).toMatch(/no states/);
  });

  it('a template without state machines names what it looks for', () => {
    const res = importStepFunctions('Resources:\n  Fn:\n    Type: AWS::Lambda::Function\n');
    expect(res.warnings[0]).toMatch(/AWS::StepFunctions::StateMachine/);
  });

  it('sniffs Step Functions input', () => {
    expect(looksLikeStepFunctions(fixture('stepfunctions/order-processing.asl.json'))).toBe(true);
    expect(looksLikeStepFunctions(fixture('stepfunctions/sam-template.yaml'))).toBe(true);
    expect(looksLikeStepFunctions('services:\n  web:\n    image: nginx\n')).toBe(false);
  });
});
