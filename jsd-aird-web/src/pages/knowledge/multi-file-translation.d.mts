import type * as React from 'react';

export type TranslationSource = {
  name: string;
  pdf: boolean;
  documentId?: string;
  versionId?: string;
  file?: File;
  selected?: boolean;
  issue?: string;
};

export function translationQuery(values: Record<string, string | number | boolean | undefined | null>): string;
export function createTranslationSession(): object;
export function createMultiFileTranslation(react: typeof React): React.ComponentType<{
  sources: TranslationSource[];
  base?: string;
  initialSourceLanguage?: string;
  initialTargetLanguage?: string;
  initialRange?: {firstPage: number; lastPage: number};
  resultPath?: string;
  onOpenResult?: (query: string) => void;
  inConversation?: boolean;
  autoSubmit?: boolean;
  retainedSession?: ReturnType<typeof createTranslationSession>;
}>;
