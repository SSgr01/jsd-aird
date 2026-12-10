export type AnswerCitation = { evidenceId: string; title: string; url: string };
type TextBlock = { kind: 'text'; text: string };

export function withVerifiedCitations(text: string, citations: AnswerCitation[], origin: string): string;
export function createCitedAnswer<RenderResult>(react: unknown): (props: {
  blocks: TextBlock[];
  origin: string;
  render: (blocks: TextBlock[]) => RenderResult;
  compact?: boolean;
  additionalSources?: Array<{ url: string; title: string }>;
}) => RenderResult;
