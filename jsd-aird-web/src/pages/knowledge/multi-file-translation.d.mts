import type * as React from 'react';
import type { Select } from 'antd';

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
export function createMultiFileTranslation(react: typeof React, select?: typeof Select): React.ComponentType<{
  sources: TranslationSource[];
  base?: string;
  initialSourceLanguage?: string;
  initialTargetLanguage?: string;
  initialRange?: {firstPage: number; lastPage: number};
  renderConversationResults?: (links: Array<[query: string, name: string]>) => React.ReactNode;
  onSubmitSettled?: (allAccepted: boolean) => void;
  autoSubmit?: boolean;
  retainedSession?: ReturnType<typeof createTranslationSession>;
}>;
