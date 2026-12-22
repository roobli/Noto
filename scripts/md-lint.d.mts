export interface MdLintIssue {
  readonly line: number;
  readonly rule: string;
  readonly fixable: boolean;
  readonly message: string;
}

export interface MdLintResult {
  readonly issues: readonly MdLintIssue[];
  readonly fixedText: string;
  readonly changed: boolean;
}

export function fixXyChartSource(source: string): string;
export function fixTimelineSource(source: string): string;
export function fixSequenceSemicolons(source: string): string;
export function lintMarkdown(
  text: string,
  options?: { readonly only?: 'all' | 'mermaid' | 'svg' },
): Promise<MdLintResult>;
