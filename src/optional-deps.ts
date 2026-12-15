export const MOBILE_OPTIONAL_PACKAGES = ['@e2e-dev/mobile', 'agent-device'] as const;
export const AGENT_OPTIONAL_PACKAGES = ['ai', '@ai-sdk/openai-compatible'] as const;

export const MOBILE_INSTALL_COMMAND = 'npm install @e2e-dev/mobile@0.12.5 agent-device@0.21.35';
export const AGENT_INSTALL_COMMAND = 'npm install ai @ai-sdk/openai-compatible';

export const MOBILE_PACKAGES_MISSING =
  `Mobile runtime packages (@e2e-dev/mobile, agent-device) are optional and not installed. Install them with: ${MOBILE_INSTALL_COMMAND}`;

export const AGENT_PACKAGES_MISSING =
  `AI agent runtime packages (ai, @ai-sdk/openai-compatible) are optional and not installed. Install them with: ${AGENT_INSTALL_COMMAND}`;

export class OptionalDependencyError extends Error {
  readonly packages: readonly string[];
  readonly installCommand: string;
  constructor(message: string, packages: readonly string[], installCommand: string) {
    super(message);
    this.name = 'OptionalDependencyError';
    this.packages = packages;
    this.installCommand = installCommand;
  }
}

export function isModuleNotFoundError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND';
}

export function isOptionalPackageInstalled(specifier: string): boolean {
  try {
    import.meta.resolve(specifier);
    return true;
  } catch {
    return false;
  }
}

export function resolveOptionalPackage(specifier: string, kind: 'mobile' | 'agent'): string {
  try {
    return import.meta.resolve(specifier);
  } catch (error) {
    if (isModuleNotFoundError(error)) {
      throw new OptionalDependencyError(
        kind === 'mobile' ? MOBILE_PACKAGES_MISSING : AGENT_PACKAGES_MISSING,
        kind === 'mobile' ? MOBILE_OPTIONAL_PACKAGES : AGENT_OPTIONAL_PACKAGES,
        kind === 'mobile' ? MOBILE_INSTALL_COMMAND : AGENT_INSTALL_COMMAND,
      );
    }
    throw error;
  }
}

export function assertOptionalDependency(kind: 'mobile' | 'agent'): void {
  const packages = kind === 'mobile' ? MOBILE_OPTIONAL_PACKAGES : AGENT_OPTIONAL_PACKAGES;
  const missing = packages.filter((pkg) => !isOptionalPackageInstalled(pkg));
  if (missing.length > 0) {
    throw new OptionalDependencyError(
      kind === 'mobile' ? MOBILE_PACKAGES_MISSING : AGENT_PACKAGES_MISSING,
      missing,
      kind === 'mobile' ? MOBILE_INSTALL_COMMAND : AGENT_INSTALL_COMMAND,
    );
  }
}

export function isOptionalDependencyMessage(message: string | undefined): message is string {
  return message === MOBILE_PACKAGES_MISSING || message === AGENT_PACKAGES_MISSING;
}
