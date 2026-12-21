import { formatCaseTitle } from './case-title.ts';
import { suiteSchema, type Case, type Locator, type Step, type Suite, type Target } from './schema.ts';

const literal = (value: string | boolean): string => JSON.stringify(value);

function locatorCode(locator: Locator): string {
  if (locator.by === 'role') {
    return locator.name === undefined
      ? `screen.getByRole(${literal(locator.value)})`
      : `screen.getByRole(${literal(locator.value)}, ${literal(locator.name)})`;
  }
  const method = { text: 'getByText', label: 'getByLabel', testId: 'getByTestId' }[locator.by];
  return `screen.${method}(${literal(locator.value)})`;
}

function stepCode(step: Step, launchApp: string): string {
  switch (step.type) {
    case 'open': return `await app.open(${literal(step.path)});`;
    case 'launchApp': return launchApp;
    case 'back': return 'await app.back();';
    case 'swipe': return `await screen.swipe({ direction: ${literal(step.direction)} });`;
    case 'act': return `await agent.act(${literal(step.instruction)});`;
    case 'click': return `await ${locatorCode(step.locator)}.tap();`;
    case 'fill': return `await ${locatorCode(step.locator)}.fill(${literal(step.value)});`;
    case 'assertVisible': return `await expect(${locatorCode(step.locator)})${step.visible ? '' : '.not'}.toBeVisible();`;
    case 'assertText': return `await expect(${locatorCode(step.locator)}).${step.match === 'contains' ? 'toContainText' : 'toHaveText'}(${literal(step.expected)});`;
    case 'assertUrl': return `await expect(browser).toHaveURL(${literal(step.expected)});`;
    case 'assertAgent': return `await agent.assert(${literal(step.instruction)});`;
  }
}

function stepApis(step: Step, settings: boolean): string[] {
  switch (step.type) {
    case 'open': return ['app.open'];
    case 'launchApp': return settings ? ['device.home', 'device.openApp', 'device.foregroundApp'] : ['app.open'];
    case 'back': return ['app.back'];
    case 'swipe': return ['screen.swipe'];
    case 'act': return ['agent.act'];
    case 'click': return ['locator.tap'];
    case 'fill': return ['locator.fill'];
    case 'assertVisible': return [step.visible ? 'expect.toBeVisible' : 'expect.not.toBeVisible'];
    case 'assertText': return [step.match === 'contains' ? 'expect.toContainText' : 'expect.toHaveText'];
    case 'assertUrl': return ['expect.toHaveURL'];
    case 'assertAgent': return ['agent.assert'];
  }
}

export function expectedChecks(testCase: Case): string[] {
  return testCase.steps.flatMap((step) => {
    switch (step.type) {
      case 'assertVisible': return [`${step.visible ? 'Visible' : 'Hidden'}: ${JSON.stringify(step.locator)}`];
      case 'assertText': return [`Text ${step.match}: ${JSON.stringify(step.locator)} → ${step.expected}`];
      case 'assertUrl': return [`URL: ${step.expected}`];
      case 'assertAgent': return [`Agent assertion: ${step.instruction}`];
      default: return [];
    }
  });
}

export function needsAgent(suite: Suite): boolean {
  return suite.cases.some((testCase) => !testCase.questions.length && testCase.steps.some((step) => step.type === 'act' || step.type === 'assertAgent'));
}

export interface CompiledStepMap {
  schemaVersion: 'flow-qa/step-map-1';
  cases: Record<string, {
    setupLines: number[];
    stepLines: number[][];
    setupApis?: string[];
    stepApis?: string[][];
  }>;
}

/** Generated source lines and expected engine APIs bridge engine calls to authored steps. */
export function compileSuiteWithStepMap(suite: Suite, target?: Target): { source: string; stepMap: CompiledStepMap } {
  const parsed = suiteSchema.parse(suite);
  const mobile = parsed.platform === 'mobile';
  // Android Settings may keep a system process alive after force-stop. The
  // mobile SDK's app.open() requires that process to disappear, so use its
  // supported foreground launch for this one built-in app.
  const settings = mobile && target?.kind === 'mobile' && target.platform === 'android' && target.bundleId === 'com.android.settings';
  const launchApp = settings
    ? 'await device.home();\n  await device.openApp("com.android.settings");\n  if ((await device.foregroundApp()).bundleId !== "com.android.settings") throw new Error("Android Settings did not reach the foreground.");'
    : 'await app.open();';
  const launchApis = settings ? ['device.home', 'device.openApp', 'device.foregroundApp'] : ['app.open'];
  const lines: string[] = [];
  const cases = Object.create(null) as CompiledStepMap['cases'];
  let nextLine = 1;
  const append = (code: string): number[] => {
    const first = nextLine;
    const count = code.split('\n').length;
    lines.push(code);
    nextLine += count;
    return Array.from({ length: count }, (_, index) => first + index);
  };
  append(`import { test } from '${mobile ? '@e2e-dev/mobile' : '@e2e-dev/web'}';`);
  append("import { expect } from 'e2e';");
  append('');
  for (const testCase of parsed.cases) {
    const title = literal(formatCaseTitle(testCase.id, testCase.title));
    const locations = {
      setupLines: [] as number[],
      stepLines: [] as number[][],
      setupApis: [] as string[],
      stepApis: [] as string[][],
    };
    cases[testCase.id] = locations;
    if (testCase.questions.length) {
      append(`test.skip(${title}, async () => {});`);
      continue;
    }
    const fixtures = ['app'];
    if (settings) fixtures.push('device');
    if (testCase.steps.some((step) => 'locator' in step || step.type === 'swipe')) fixtures.push('screen');
    if (testCase.steps.some((step) => step.type === 'assertUrl')) fixtures.push('browser');
    if (testCase.steps.some((step) => step.type === 'act' || step.type === 'assertAgent')) fixtures.push('agent');
    append(`test(${title}, async ({ ${fixtures.join(', ')} }) => {`);
    if (mobile) {
      if (testCase.steps[0]?.type !== 'launchApp') {
        locations.setupLines.push(...append(`  ${launchApp}`));
        locations.setupApis.push(...launchApis);
      }
    } else if (testCase.steps[0]?.type !== 'open') {
      locations.setupLines.push(...append("  await app.open('/');"));
      locations.setupApis.push('app.open');
    }
    for (const step of testCase.steps) {
      locations.stepLines.push(append(`  ${stepCode(step, launchApp)}`));
      locations.stepApis.push(stepApis(step, settings));
    }
    append('});');
  }
  return { source: `${lines.join('\n')}\n`, stepMap: { schemaVersion: 'flow-qa/step-map-1', cases } };
}

export function compileSuite(suite: Suite, target?: Target): string {
  return compileSuiteWithStepMap(suite, target).source;
}
