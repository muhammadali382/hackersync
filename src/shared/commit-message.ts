export const DEFAULT_COMMIT_TEMPLATE = '{action}: {title} [{language}]';
export const LEGACY_COMMIT_TEMPLATE = 'Add: {title} [{language}]';

export interface CommitMessageInput {
  readonly isUpdate: boolean;
  readonly title: string;
  readonly languageLabel: string;
  readonly slug?: string | undefined;
  readonly template?: string | undefined;
}

export function effectiveCommitTemplate(template?: string): string {
  const value = template?.trim();
  return value || DEFAULT_COMMIT_TEMPLATE;
}

export function formatCommitMessage(input: CommitMessageInput): string {
  const values = {
    action: input.isUpdate ? 'Update' : 'Add',
    title: input.title,
    language: input.languageLabel,
    slug: input.slug ?? '',
  };
  return (
    effectiveCommitTemplate(input.template)
      .replace(
        /\{(action|title|language|slug)\}/g,
        (_match, key: keyof typeof values) => values[key]
      )
      .replace(/\s+/g, ' ')
      .trim() || `${values.action}: HackerRank solution`
  );
}
